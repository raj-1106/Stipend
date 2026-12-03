// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PolicyNetlist} from "../src/PolicyNetlist.sol";

interface IERC20Min {
    function approve(address, uint256) external returns (bool);
    function decimals() external view returns (uint8);
}

interface IFactory {
    function createCPU(string calldata, string calldata, string calldata, uint256, uint256)
        external
        returns (address transistors, address circuits);
    function deployFee() external view returns (uint256);
    function protocolFee() external view returns (uint256);
    function isCPU(address circuits) external view returns (bool);
    function bem() external view returns (address);
}

interface ITransistors {
    function mint(uint256 id, uint256 amount) external;
    function protocolFee() external view returns (uint256);
    function balanceOf(address, uint256) external view returns (uint256);
}

interface ICircuits {
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256 id);
    function TAPEOUT_FEE() external view returns (uint256);
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory);
    function circuitInfo(uint256 id) external view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);
    function netlist(uint256 id) external view returns (bytes memory);
    function ownerOf(uint256 id) external view returns (address);
}

/// Fork test against the live TapeOut factory on X Layer (chain 196), pinned block.
/// Checks the community-published ABI/fee spec against the real contracts and proves
/// the policy circuit matches a Solidity reference on all 128 input rows.
contract PolicyCircuitForkTest is Test {
    uint256 constant FORK_BLOCK = 76_054_360;
    IFactory constant FACTORY = IFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);

    ITransistors transistors;
    ICircuits circuits;
    uint256 circuitId;

    function setUp() public {
        vm.createSelectFork("https://rpc.xlayer.tech", FORK_BLOCK);
        vm.deal(address(this), 10 ether);

        // Live factory (verified at the pinned block) charges the deploy fee in BEM via allowance,
        // and caps mintPrice at MAX_MINT_PRICE (1e12 wei). The community spec said native OKB, no cap.
        uint256 deployFee = FACTORY.deployFee();
        address bem = FACTORY.bem();
        deal(bem, address(this), 10e8);
        IERC20Min(bem).approve(address(FACTORY), deployFee);
        uint256 mintPrice = 0;
        (address t, address c) = FACTORY.createCPU("Leash Policy", "LSHP", "Leash spend policy chips", 10_000, mintPrice);
        transistors = ITransistors(t);
        circuits = ICircuits(c);

        // Mint is non-payable on new CPUs: the per-call protocol fee is pulled in BEM.
        IERC20Min(bem).approve(address(transistors), type(uint256).max);
        transistors.mint(0, PolicyNetlist.GATES);
        circuitId = circuits.tapeout{value: circuits.TAPEOUT_FEE()}(
            PolicyNetlist.build(), PolicyNetlist.N_IN, PolicyNetlist.N_OUT
        );
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return 0xf23a6e61;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return 0xbc197c81;
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return 0x150b7a02;
    }

    /// Pins what the live contracts actually do at FORK_BLOCK, so drift is caught on re-run.
    function test_observedLiveFees() public view {
        assertEq(FACTORY.deployFee(), 1e7); // 0.1 BEM, 8 decimals
        assertEq(IERC20Min(FACTORY.bem()).decimals(), 8);
        assertEq(circuits.TAPEOUT_FEE(), 0.0013 ether); // native OKB, exact
        assertTrue(FACTORY.isCPU(address(circuits)));
    }

    function test_circuitRegisteredWithExpectedShape() public view {
        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) = circuits.circuitInfo(circuitId);
        assertEq(nIn, 7);
        assertEq(nOut, 2);
        assertEq(nState, 0);
        assertEq(gates, 15);
        assertEq(circuits.ownerOf(circuitId), address(this));
        assertEq(keccak256(circuits.netlist(circuitId)), keccak256(PolicyNetlist.build()));
    }

    function test_allGatesBurned() public view {
        assertEq(transistors.balanceOf(address(this), 0), 0);
    }

    /// Exhaustive: every one of the 128 input rows agrees with the reference model.
    function test_exhaustiveTruthTable() public {
        uint256 g = gasleft();
        for (uint256 i = 0; i < 128; i++) {
            bytes memory out = circuits.eval(circuitId, abi.encodePacked(uint8(i)));
            assertEq(out.length, 1, "output length");
            assertEq(uint8(out[0]), PolicyNetlist.model(uint8(i)), "row mismatch");
        }
        emit log_named_uint("avg gas per eval", (g - gasleft()) / 128);
    }

    function test_unknownCircuitReverts() public {
        vm.expectRevert();
        circuits.eval(circuitId + 1000, hex"00");
    }
}
