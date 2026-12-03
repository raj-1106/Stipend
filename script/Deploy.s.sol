// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {LeashFactory} from "../src/LeashFactory.sol";
import {PolicyNetlist} from "../src/PolicyNetlist.sol";

interface IERC20Approve {
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

interface ITapeFactory {
    function createCPU(string calldata name, string calldata symbol, string calldata story, uint256 supply, uint256 mintPrice)
        external
        returns (address transistors, address circuits);
    function deployFee() external view returns (uint256);
    function bem() external view returns (address);
}

interface ITapeTransistors {
    function mint(uint256 id, uint256 amount) external;
    function protocolFee() external view returns (uint256);
}

interface ITapeCircuits {
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256 id);
    function TAPEOUT_FEE() external view returns (uint256);
    function circuitInfo(uint256 id) external view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);
}

/// @notice Creates a TapeOut processor, tapes out the Leash policy circuit, and deploys LeashFactory.
/// @dev No key is read here. Pass the signer on the command line, for example
///      `--account leash-deployer` (encrypted keystore) or `--unlocked --sender <addr>` on a local fork.
///      Costs real funds on mainnet: 0.1 BEM for the processor, 0.01 BEM per mint call, 0.0013 OKB to
///      tape out, plus gas. Re-check the factory address on the target chain before broadcasting.
contract Deploy is Script {
    // TapeOut factory proxy on X Layer. Identity is checked below via deployFee() and bem().
    address constant TAPE_FACTORY = 0x1f09DAeFA827f02CBb40967cc91b259763760761;

    function run() external {
        ITapeFactory tape = ITapeFactory(TAPE_FACTORY);
        require(TAPE_FACTORY.code.length > 0, "TapeOut factory has no code on this chain");

        address bem = tape.bem();
        uint256 deployFee = tape.deployFee();
        console2.log("chain id", block.chainid);
        console2.log("TapeOut factory", TAPE_FACTORY);
        console2.log("BEM token", bem);
        console2.log("deploy fee (BEM base units)", deployFee);
        console2.log("deployer BEM balance", IERC20Approve(bem).balanceOf(msg.sender));

        vm.startBroadcast();

        IERC20Approve(bem).approve(TAPE_FACTORY, deployFee);
        (address transistors, address circuits) = tape.createCPU("Leash Policy", "LSHP", "Leash spend policy chips", 10_000, 0);

        uint256 mintFee = ITapeTransistors(transistors).protocolFee();
        IERC20Approve(bem).approve(transistors, mintFee);
        ITapeTransistors(transistors).mint(0, PolicyNetlist.GATES);

        uint256 circuitId = ITapeCircuits(circuits).tapeout{value: ITapeCircuits(circuits).TAPEOUT_FEE()}(
            PolicyNetlist.build(), PolicyNetlist.N_IN, PolicyNetlist.N_OUT
        );

        // Flat creation fee paid to the deployer. Override with LEASH_FEE_WEI (a public number, not a secret).
        uint256 creationFee = vm.envOr("LEASH_FEE_WEI", uint256(0.001 ether));
        LeashFactory factory = new LeashFactory(msg.sender, creationFee);
        console2.log("creation fee (wei)", creationFee);

        vm.stopBroadcast();

        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) = ITapeCircuits(circuits).circuitInfo(circuitId);
        require(nIn == 7 && nOut == 2 && nState == 0 && gates == PolicyNetlist.GATES, "circuit shape mismatch");

        console2.log("processor (circuits)", circuits);
        console2.log("transistors", transistors);
        console2.log("circuit id", circuitId);
        console2.log("LeashFactory", address(factory));

        string memory j = "deploy";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeAddress(j, "tapeFactory", TAPE_FACTORY);
        vm.serializeAddress(j, "processor", circuits);
        vm.serializeAddress(j, "transistors", transistors);
        vm.serializeUint(j, "circuitId", circuitId);
        string memory out = vm.serializeAddress(j, "leashFactory", address(factory));
        vm.writeJson(out, string.concat("deployments/", vm.toString(block.chainid), ".json"));
    }
}
