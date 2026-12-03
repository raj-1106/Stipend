// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {LeashVault} from "../src/LeashVault.sol";
import {PolicyNetlist} from "../src/PolicyNetlist.sol";
import {MockCircuits} from "./mocks/MockCircuits.sol";

contract LeashVaultFuzzTest is Test {
    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");

    LeashVault vault;

    function setUp() public {
        vm.warp(1_700_000_000);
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
                circuits: address(new MockCircuits()),
                circuitId: 1
            }),
            recs
        );
    }

    /// Any amount over the whole uint256 range: a spend never pays more than the caps, and payment
    /// only happens on an Allow verdict.
    function testFuzz_amountNeverBypassesPerTxCap(uint256 amount) public {
        amount = bound(amount, 1, type(uint256).max);
        uint256 before_ = bob.balance;
        vm.prank(agent);
        LeashVault.Verdict v = vault.spend(bob, amount, "");
        if (v == LeashVault.Verdict.Allow) {
            assertLe(amount, vault.perTxCap());
            assertEq(bob.balance - before_, amount);
        } else {
            assertEq(bob.balance, before_);
        }
    }

    /// Eight spends at random times: the sliding window never exceeds the period cap.
    function testFuzz_slidingWindowNeverExceedsCap(uint256[8] memory amounts, uint256[8] memory gaps) public {
        uint256[8] memory ts;
        uint256[8] memory paidAt;
        uint256 n;
        uint256 span = 1 days - (1 days) / 24; // span the bucketed window is guaranteed to cover
        for (uint256 i; i < 8; i++) {
            vm.warp(block.timestamp + bound(gaps[i], 0, 6 hours));
            uint256 before_ = bob.balance;
            vm.prank(agent);
            try vault.spend(bob, bound(amounts[i], 1, 1 ether), "") {} catch {}
            uint256 heldId = vault.nextHeldId();
            if (heldId > 0) {
                vm.prank(owner);
                try vault.approve(heldId - 1) {} catch {}
            }
            uint256 paid = bob.balance - before_;
            if (paid > 0) {
                ts[n] = block.timestamp;
                paidAt[n] = paid;
                n++;
            }
            // Ground truth recomputed from actual payments, independent of the vault's ledger.
            uint256 sum;
            for (uint256 j; j < n; j++) {
                if (ts[j] + span > block.timestamp) sum += paidAt[j];
            }
            assertLe(sum, vault.periodCap());
            assertLe(vault.windowSpent(), vault.periodCap());
        }
    }

    /// Tightening never raises a cap and never produces an invalid cap set.
    function testFuzz_tightenNeverRaises(uint256 a, uint256 b, uint256 c) public {
        vm.prank(owner);
        try vault.tighten(a, b, c) {
            assertLe(vault.perTxCap(), 1 ether);
            assertLe(vault.periodCap(), 3 ether);
            assertLe(vault.largeThreshold(), 0.5 ether);
            assertLe(vault.perTxCap(), vault.periodCap());
            assertLe(vault.largeThreshold(), vault.perTxCap());
        } catch {}
    }

    /// Whatever the 7 input bits, an Allow or Escalate verdict implies every hard condition holds.
    function testFuzz_verdictImpliesHardConditions(uint8 bits) public pure {
        bits = bits & 0x7f;
        uint8 out = PolicyNetlist.model(bits);
        if (out != 0) assertEq(bits & 15, 15);
        assertTrue(out != 3, "allow and escalate are exclusive");
    }

    /// Deny and non-allowlisted recipients: no payment ever reaches a stranger, for any amount.
    function testFuzz_strangerNeverPaid(uint256 amount) public {
        amount = bound(amount, 1, 100 ether);
        vm.prank(agent);
        vault.spend(carol, amount, "");
        assertEq(carol.balance, 0);
    }
}
