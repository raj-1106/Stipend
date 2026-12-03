// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {LeashVault} from "../src/LeashVault.sol";
import {PolicyNetlist} from "../src/PolicyNetlist.sol";
import {IFactory, ITransistors, ICircuits as ITapeCircuits, IERC20Min} from "./PolicyCircuit.t.sol";

/// End to end against the live TapeOut contracts on X Layer (pinned block): tape out the real
/// policy circuit, point a vault at it, and drive the full agent and owner flow.
contract LeashVaultForkTest is Test {
    uint256 constant FORK_BLOCK = 76_054_360;
    IFactory constant FACTORY = IFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);

    ITapeCircuits circuits;
    uint256 circuitId;
    LeashVault vault;

    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");

    function setUp() public {
        vm.createSelectFork("https://rpc.xlayer.tech", FORK_BLOCK);
        vm.deal(address(this), 100 ether);

        address bem = FACTORY.bem();
        deal(bem, address(this), 10e8);
        IERC20Min(bem).approve(address(FACTORY), FACTORY.deployFee());
        (address t, address c) = FACTORY.createCPU("Leash Policy", "LSHP", "Leash spend policy chips", 10_000, 0);
        circuits = ITapeCircuits(c);
        IERC20Min(bem).approve(t, type(uint256).max);
        ITransistors(t).mint(0, PolicyNetlist.GATES);
        circuitId = circuits.tapeout{value: circuits.TAPEOUT_FEE()}(
            PolicyNetlist.build(), PolicyNetlist.N_IN, PolicyNetlist.N_OUT
        );

        address[] memory recs = new address[](1);
        recs[0] = bob;
        vault = new LeashVault{value: 10 ether}(
            LeashVault.Params({
                owner: owner,
                agent: agent,
                period: 1 days,
                timelock: 1 hours,
                floor: 0.1 ether,
                perTxCap: 1 ether,
                periodCap: 3 ether,
                largeThreshold: 0.5 ether,
                circuits: c,
                circuitId: circuitId
            }),
            recs
        );
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return 0xf23a6e61;
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return 0x150b7a02;
    }

    function _spend(address to, uint256 amount) internal returns (LeashVault.Verdict v, uint256 gasUsed) {
        vm.prank(agent);
        uint256 g = gasleft();
        v = vault.spend(to, amount, "");
        gasUsed = g - gasleft();
    }

    function test_fullFlowWithRealCircuit() public {
        // 1. First payment to a new recipient is held by the circuit's escalate output.
        (LeashVault.Verdict v,) = _spend(bob, 0.1 ether);
        assertEq(uint8(v), uint8(LeashVault.Verdict.Escalate));
        assertEq(bob.balance, 0);

        // 2. Owner approves. The vault re-runs the circuit with the pre-approval bit and pays.
        vm.prank(owner);
        vault.approve(0);
        assertEq(bob.balance, 0.1 ether);

        // 3. A small spend to a now-seen recipient is allowed outright.
        uint256 gasUsed;
        (v, gasUsed) = _spend(bob, 0.2 ether);
        assertEq(uint8(v), uint8(LeashVault.Verdict.Allow));
        emit log_named_uint("gas for an allowed spend incl. circuit eval", gasUsed);
        assertLt(gasUsed, 350_000);

        // 4. A large spend escalates again.
        (v,) = _spend(bob, 0.8 ether);
        assertEq(uint8(v), uint8(LeashVault.Verdict.Escalate));

        // 5. Non-allowlisted recipient and over-cap spends are denied.
        (v,) = _spend(carol, 0.1 ether);
        assertEq(uint8(v), uint8(LeashVault.Verdict.Deny));
        (v,) = _spend(bob, 1.5 ether);
        assertEq(uint8(v), uint8(LeashVault.Verdict.Deny));
    }

    /// The vault's verdict must equal the Solidity model for every one of the 128 input rows.
    function test_previewMatchesModelForEveryInputRow() public view {
        // Exercise the circuit through the same staticcall path the vault uses, for all rows.
        for (uint256 i; i < 128; i++) {
            bytes memory out = circuits.eval(circuitId, abi.encodePacked(uint8(i)));
            assertEq(uint8(out[0]) & 3, PolicyNetlist.model(uint8(i)));
        }
    }

    function test_policyGasIsWellInsideTheCap() public view {
        uint256 g = gasleft();
        circuits.eval(circuitId, hex"7f");
        assertLt(g - gasleft(), vault.POLICY_GAS() / 4);
    }

    function test_constructorRejectsUnknownCircuit() public {
        address[] memory none = new address[](0);
        LeashVault.Params memory p = LeashVault.Params({
            owner: owner,
            agent: agent,
            period: 1 days,
            timelock: 1 hours,
            floor: 0,
            perTxCap: 1 ether,
            periodCap: 3 ether,
            largeThreshold: 0.5 ether,
            circuits: address(circuits),
            circuitId: circuitId + 10_000
        });
        vm.expectRevert(); // circuitInfo reverts "no circuit"
        new LeashVault(p, none);
    }

    function test_ownerCanSwapToAnotherCircuitOfTheSameShape() public {
        // Tape out a second copy and swap to it under the timelock.
        // The existing processor is reused, so mint more transistors from it.
        ITransistors tr = ITransistors(circuits_transistors());
        IERC20Min(FACTORY.bem()).approve(address(tr), type(uint256).max);
        tr.mint(0, PolicyNetlist.GATES);
        uint256 second = circuits.tapeout{value: circuits.TAPEOUT_FEE()}(
            PolicyNetlist.build(), PolicyNetlist.N_IN, PolicyNetlist.N_OUT
        );
        vm.prank(owner);
        vault.request(LeashVault.Kind.SetPolicy, second, 0, 0, address(circuits));
        vm.warp(block.timestamp + 1 hours);
        vm.prank(owner);
        vault.execute();
        assertEq(vault.circuitId(), second);
        (LeashVault.Verdict v,) = _spend(bob, 0.1 ether);
        assertEq(uint8(v), uint8(LeashVault.Verdict.Escalate));
    }

    function circuits_transistors() internal view returns (address) {
        (bool ok, bytes memory ret) = address(circuits).staticcall(abi.encodeWithSignature("transistors()"));
        require(ok, "transistors()");
        return abi.decode(ret, (address));
    }
}
