// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {console2} from "forge-std/console2.sol";
import {LeashVault} from "../src/LeashVault.sol";
import {MockCircuits} from "./mocks/MockCircuits.sol";

/// Drives random but valid sequences against the vault. Every vault call is wrapped in try/catch so
/// that expected policy reverts do not abort a run, while real accounting bugs still break invariants.
contract VaultHandler is Test {
    LeashVault public vault;
    address public owner;
    address public agent;
    address[] public allowedRecipients;
    address public stranger;

    uint256 public totalDeposited;
    uint256 public totalWithdrawn;
    uint256 public maxSinglePaid;
    address public withdrawSink;
    uint256 public spendCalls;
    uint256 public approveCalls;

    constructor(LeashVault v, address owner_, address agent_, address[] memory recs, address stranger_, uint256 initial) {
        vault = v;
        owner = owner_;
        agent = agent_;
        allowedRecipients = recs;
        stranger = stranger_;
        totalDeposited = initial;
        withdrawSink = makeAddr("sink");
    }

    struct Payment {
        uint256 ts;
        uint256 amount;
    }

    Payment[] public payments;

    function paymentCount() external view returns (uint256) {
        return payments.length;
    }

    function _log(uint256 paid) internal {
        if (paid > maxSinglePaid) maxSinglePaid = paid;
        if (paid > 0) payments.push(Payment(block.timestamp, paid));
    }

    /// Independent ground truth: total actually paid out in the last (period - period/24) seconds.
    /// The vault's bucketed window is guaranteed to cover at least this span.
    function paidInGuaranteedWindow() public view returns (uint256 sum) {
        uint256 span = vault.period() - vault.period() / 24;
        for (uint256 i; i < payments.length; i++) {
            if (payments[i].ts + span > block.timestamp) sum += payments[i].amount;
        }
    }

    function recipientsPaid() public view returns (uint256 sum) {
        for (uint256 i; i < allowedRecipients.length; i++) {
            sum += allowedRecipients[i].balance;
        }
    }

    function spend(uint256 toSeed, uint256 amount) external {
        address to = toSeed % 3 == 2 ? stranger : allowedRecipients[toSeed % allowedRecipients.length];
        amount = bound(amount, 0.05 ether, 1.2 ether);
        uint256 before_ = to.balance;
        vm.prank(agent);
        try vault.spend(to, amount, "") {
            spendCalls++;
            _log(to.balance - before_);
        } catch {}
    }

    /// Directed action: a rapid run of spends to one recipient, the shape of a drain attempt.
    /// Random single calls almost never stack enough payouts inside one window to test the cap.
    function burst(uint256 amount, uint256 count) external {
        count = bound(count, 2, 12);
        amount = bound(amount, 0.1 ether, 0.5 ether);
        address to = allowedRecipients[0];
        for (uint256 i; i < count; i++) {
            uint256 before_ = to.balance;
            vm.prank(agent);
            try vault.spend(to, amount, "") {
                _log(to.balance - before_);
            } catch {}
            uint256 n = vault.nextHeldId();
            if (n > 0) {
                (address hto,,,) = vault.held(n - 1);
                if (hto == to) {
                    before_ = to.balance;
                    vm.prank(owner);
                    try vault.approve(n - 1) {
                        _log(to.balance - before_);
                    } catch {}
                }
            }
        }
    }

    function approveHeld(uint256 idSeed) external {
        uint256 n = vault.nextHeldId();
        if (n == 0) return;
        uint256 id = bound(idSeed, 0, n - 1);
        address to = allowedRecipients[0];
        (address hto,,,) = vault.held(id);
        if (hto != address(0)) to = hto;
        uint256 before_ = to.balance;
        vm.prank(owner);
        try vault.approve(id) {
            approveCalls++;
            _log(to.balance - before_);
        } catch {}
    }

    function deposit(uint256 amount) external {
        amount = bound(amount, 0, 2 ether);
        vm.deal(address(this), amount);
        (bool ok,) = address(vault).call{value: amount}("");
        require(ok, "deposit failed");
        totalDeposited += amount;
    }

    function warp(uint256 dt) external {
        // Mostly small steps so payouts cluster inside one window; occasionally a long jump to roll it.
        uint256 step = dt % 10 == 0 ? bound(dt, 0, 2 days) : bound(dt, 0, 20 minutes);
        vm.warp(block.timestamp + step);
    }

    /// Lowers per-tx and large caps only, so the period cap stays fixed for the window invariant.
    function tighten(uint256 perTx, uint256 large) external {
        perTx = bound(perTx, 0.1 ether, vault.perTxCap());
        large = bound(large, 0, perTx);
        vm.prank(owner);
        try vault.tighten(perTx, vault.periodCap(), large) {} catch {}
    }

    function withdrawFlow(uint256 amount) external {
        amount = bound(amount, 1, 0.5 ether);
        if (address(vault).balance < amount) return;
        (bool set,,,,,,) = vault.pending();
        if (set) {
            vm.prank(owner);
            vault.cancel();
        }
        vm.prank(owner);
        vault.request(LeashVault.Kind.Withdraw, amount, 0, 0, withdrawSink);
        vm.warp(block.timestamp + vault.timelock());
        vm.prank(owner);
        vault.execute();
        totalWithdrawn += amount;
    }
}

contract LeashVaultInvariantTest is StdInvariant, Test {
    uint256 constant INITIAL = 10 ether;

    LeashVault vault;
    VaultHandler handler;
    address stranger = makeAddr("stranger");

    function setUp() public {
        vm.warp(1_700_000_000);
        address owner = makeAddr("owner");
        address agent = makeAddr("agent");
        address[] memory recs = new address[](2);
        recs[0] = makeAddr("bob");
        recs[1] = makeAddr("dave");

        MockCircuits circuits = new MockCircuits();
        vault = new LeashVault{value: INITIAL}(
            LeashVault.Params({
                owner: owner,
                agent: agent,
                period: 1 days,
                timelock: 1 hours,
                floor: 0.1 ether,
                perTxCap: 1 ether,
                periodCap: 3 ether,
                largeThreshold: 0.5 ether,
                circuits: address(circuits),
                circuitId: 1
            }),
            recs
        );
        handler = new VaultHandler(vault, owner, agent, recs, stranger, INITIAL);
        targetContract(address(handler));
    }

    /// Conservation: every wei is in the vault, with an allowlisted recipient, or withdrawn by the owner.
    function invariant_valueIsConserved() public view {
        assertEq(
            address(vault).balance + handler.recipientsPaid() + handler.withdrawSink().balance,
            handler.totalDeposited()
        );
    }

    function invariant_windowNeverExceedsPeriodCap() public view {
        assertLe(vault.windowSpent(), vault.periodCap());
    }

    /// The real guarantee, checked against payments the handler observed, not the vault's own ledger.
    function invariant_actualPayoutsInWindowWithinCap() public view {
        assertLe(handler.paidInGuaranteedWindow(), vault.periodCap());
    }

    function invariant_noSinglePaymentOverOriginalPerTxCap() public view {
        assertLe(handler.maxSinglePaid(), 1 ether);
    }

    function invariant_nonAllowlistedNeverPaid() public view {
        assertEq(stranger.balance, 0);
    }

    function invariant_floorHoldsUntilOwnerWithdraws() public view {
        if (handler.totalWithdrawn() == 0) assertGe(address(vault).balance, vault.floor());
    }

    function invariant_withdrawnMatchesSink() public view {
        assertEq(handler.withdrawSink().balance, handler.totalWithdrawn());
    }

    /// Sanity: the handler must reach real states, otherwise the invariants prove nothing.
    function afterInvariant() public view {
        console2.log("spend ok / approve ok / payments:", handler.spendCalls(), handler.approveCalls(), handler.paymentCount());
    }
}
