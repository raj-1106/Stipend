// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {LeashVault} from "../src/LeashVault.sol";
import {LeashFactory} from "../src/LeashFactory.sol";
import {MockCircuits} from "./mocks/MockCircuits.sol";

/// Agent that is also an allowlisted recipient and tries to re-enter spend() from receive().
contract ReentrantAgent {
    LeashVault public vault;
    bool public reentered;

    function setVault(LeashVault v) external {
        vault = v;
    }

    function go(uint256 amount) external returns (LeashVault.Verdict) {
        return vault.spend(address(this), amount, "");
    }

    receive() external payable {
        reentered = true;
        vault.spend(address(this), 1, "");
    }
}

contract LeashVaultTest is Test {
    uint256 constant START = 1_700_000_000;
    uint256 constant PERIOD = 1 days;
    uint256 constant TIMELOCK = 1 hours;

    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address bob = makeAddr("bob"); // allowlisted
    address carol = makeAddr("carol"); // not allowlisted

    MockCircuits circuits;
    LeashVault vault;

    function setUp() public {
        vm.warp(START);
        vm.deal(address(this), 100 ether);
        circuits = new MockCircuits();
        address[] memory recs = new address[](1);
        recs[0] = bob;
        vault = new LeashVault{value: 10 ether}(_params(), recs);
    }

    function _params() internal view returns (LeashVault.Params memory p) {
        p = LeashVault.Params({
            owner: owner,
            agent: agent,
            period: PERIOD,
            timelock: TIMELOCK,
            floor: 0.1 ether,
            perTxCap: 1 ether,
            periodCap: 3 ether,
            largeThreshold: 0.5 ether,
            circuits: address(circuits),
            circuitId: 1
        });
    }

    function _spend(address to, uint256 amount) internal returns (LeashVault.Verdict v) {
        vm.prank(agent);
        v = vault.spend(to, amount, "");
    }

    /// First payment to any recipient is held. Approve it so the recipient counts as seen.
    function _makeSeen(address to) internal {
        assertEq(uint8(_spend(to, 0.01 ether)), uint8(LeashVault.Verdict.Escalate));
        uint256 id = vault.nextHeldId() - 1; // read before pranking, the prank covers only the next call
        vm.prank(owner);
        vault.approve(id);
        assertTrue(vault.seen(to));
    }

    // ---------------------------------------------------------------- verdicts

    function test_firstPaymentToNewRecipientIsHeld() public {
        assertEq(uint8(_spend(bob, 0.1 ether)), uint8(LeashVault.Verdict.Escalate));
        (address to, uint256 amount,,) = vault.held(0);
        assertEq(to, bob);
        assertEq(amount, 0.1 ether);
        assertEq(bob.balance, 0, "held spend must not move funds");
    }

    function test_approveHeldSpendPaysAndMarksSeen() public {
        _spend(bob, 0.1 ether);
        vm.prank(owner);
        vault.approve(0);
        assertEq(bob.balance, 0.1 ether);
        assertTrue(vault.seen(bob));
        (address to,,,) = vault.held(0);
        assertEq(to, address(0), "held entry consumed");
    }

    function test_smallSpendToSeenRecipientAllowed() public {
        _makeSeen(bob);
        uint256 before_ = bob.balance;
        assertEq(uint8(_spend(bob, 0.2 ether)), uint8(LeashVault.Verdict.Allow));
        assertEq(bob.balance - before_, 0.2 ether);
    }

    function test_largeSpendEscalatesEvenForSeenRecipient() public {
        _makeSeen(bob);
        assertEq(uint8(_spend(bob, 0.8 ether)), uint8(LeashVault.Verdict.Escalate));
    }

    function test_nonAllowlistedRecipientDenied() public {
        assertEq(uint8(_spend(carol, 0.1 ether)), uint8(LeashVault.Verdict.Deny));
        assertEq(carol.balance, 0);
    }

    function test_overPerTxCapDenied() public {
        _makeSeen(bob);
        assertEq(uint8(_spend(bob, 1.01 ether)), uint8(LeashVault.Verdict.Deny));
    }

    function test_periodCapDeniedThenWindowRolls() public {
        _makeSeen(bob); // 0.01 in the window
        // 0.5 is not above the large threshold (0.5), so seen-recipient spends of 0.5 are allowed directly.
        for (uint256 i; i < 5; i++) {
            assertEq(uint8(_spend(bob, 0.5 ether)), uint8(LeashVault.Verdict.Allow));
        }
        assertEq(vault.windowSpent(), 2.51 ether);
        assertEq(uint8(_spend(bob, 0.5 ether)), uint8(LeashVault.Verdict.Deny)); // 2.51 + 0.5 > 3

        // After the full period plus one bucket, the window is clear.
        vm.warp(START + PERIOD + PERIOD / 24);
        assertEq(vault.windowSpent(), 0);
        assertEq(uint8(_spend(bob, 0.2 ether)), uint8(LeashVault.Verdict.Allow));
    }

    function test_windowKeepsSpendJustInsidePeriod() public {
        _makeSeen(bob);
        _spend(bob, 0.2 ether);
        vm.warp(START + PERIOD - PERIOD / 24);
        assertEq(vault.windowSpent(), 0.21 ether, "still counted inside the window");
    }

    function test_floorDenied() public {
        _makeSeen(bob);
        // Balance is 9.99. Tighten nothing; lower balance by withdrawing is timelocked, so use many spends instead.
        // Make floor binding with a fresh vault whose balance is barely above the floor.
        address[] memory recs = new address[](1);
        recs[0] = bob;
        LeashVault thin = new LeashVault{value: 0.15 ether}(_params(), recs);
        vm.prank(agent);
        LeashVault.Verdict v = thin.spend(bob, 0.1 ether, ""); // 0.15 - 0.1 = 0.05 < floor 0.1
        assertEq(uint8(v), uint8(LeashVault.Verdict.Deny));
    }

    // ---------------------------------------------------------------- hard guards

    function test_onlyAgentCanSpend() public {
        vm.expectRevert(LeashVault.NotAgent.selector);
        vault.spend(bob, 1, "");
        vm.prank(owner);
        vm.expectRevert(LeashVault.NotAgent.selector);
        vault.spend(bob, 1, "");
    }

    function test_zeroAmountAndLongMemoRevert() public {
        vm.startPrank(agent);
        vm.expectRevert(LeashVault.ZeroAmount.selector);
        vault.spend(bob, 0, "");
        vm.expectRevert(LeashVault.MemoTooLong.selector);
        vault.spend(bob, 1, new bytes(257));
        vault.spend(bob, 1, new bytes(256)); // boundary is allowed
        vm.stopPrank();
    }

    function test_pausedBlocksSpendAndApprove() public {
        _spend(bob, 0.1 ether);
        vm.prank(owner);
        vault.pause();
        vm.prank(agent);
        vm.expectRevert(LeashVault.IsPaused.selector);
        vault.spend(bob, 1, "");
        vm.prank(owner);
        vm.expectRevert(LeashVault.IsPaused.selector);
        vault.approve(0);
    }

    // ---------------------------------------------------------------- circuit failure (fail closed)

    function _expectUnavailable(MockCircuits.Mode m) internal {
        circuits.setMode(m);
        vm.prank(agent);
        vm.expectRevert(LeashVault.PolicyUnavailable.selector);
        vault.spend(bob, 0.1 ether, "");
    }

    function test_failsClosedOnEveryCircuitFailure() public {
        _expectUnavailable(MockCircuits.Mode.Revert);
        _expectUnavailable(MockCircuits.Mode.Short);
        _expectUnavailable(MockCircuits.Mode.Both);
        _expectUnavailable(MockCircuits.Mode.Empty);
        _expectUnavailable(MockCircuits.Mode.LongOut);
        _expectUnavailable(MockCircuits.Mode.Garbage);
        assertEq(bob.balance, 0);
        assertEq(vault.nextHeldId(), 0, "no state change on failure");
    }

    function test_circuitCannotAllowPastHardConditions() public {
        circuits.setMode(MockCircuits.Mode.AlwaysAllow);
        assertEq(uint8(_spend(carol, 0.1 ether)), uint8(LeashVault.Verdict.Deny), "not allowlisted");
        assertEq(uint8(_spend(bob, 5 ether)), uint8(LeashVault.Verdict.Deny), "over per-tx cap");
        _makeSeen(bob);
        assertEq(uint8(_spend(bob, 0.2 ether)), uint8(LeashVault.Verdict.Allow), "a legitimate spend still passes");
    }

    function test_circuitCannotSkipOwnerApprovalHolds() public {
        circuits.setMode(MockCircuits.Mode.AlwaysAllow);
        assertEq(uint8(_spend(bob, 0.1 ether)), uint8(LeashVault.Verdict.Escalate), "first payment to a recipient");
        assertEq(bob.balance, 0);
        uint256 id = vault.nextHeldId() - 1;
        vm.prank(owner);
        vault.approve(id);
        assertEq(uint8(_spend(bob, 0.8 ether)), uint8(LeashVault.Verdict.Escalate), "large spend");
        assertEq(uint8(_spend(bob, 0.2 ether)), uint8(LeashVault.Verdict.Allow), "small spend to a seen recipient");
    }

    function test_circuitCannotEscalatePastHardConditions() public {
        circuits.setMode(MockCircuits.Mode.AlwaysEscalate);
        assertEq(uint8(_spend(carol, 0.1 ether)), uint8(LeashVault.Verdict.Deny));
        assertEq(vault.nextHeldId(), 0);
    }

    // ---------------------------------------------------------------- owner: instant

    function test_tightenOnlyLowers() public {
        vm.prank(owner);
        vault.tighten(0.5 ether, 2 ether, 0.2 ether);
        assertEq(vault.perTxCap(), 0.5 ether);
        vm.prank(owner);
        vm.expectRevert(LeashVault.BadParams.selector);
        vault.tighten(0.6 ether, 2 ether, 0.2 ether); // raising per-tx is not tightening
        vm.prank(owner);
        vm.expectRevert(LeashVault.BadParams.selector);
        vault.tighten(0.5 ether, 0.4 ether, 0.2 ether); // perTx > period
    }

    function test_ownerOnlyFunctions() public {
        vm.startPrank(agent);
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.pause();
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.tighten(1, 1, 1);
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.removeRecipient(bob);
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.approve(0);
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.reject(0);
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.request(LeashVault.Kind.Unpause, 0, 0, 0, address(0));
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.cancel();
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.execute();
        vm.stopPrank();
    }

    function test_recipientEventsAndCreatedBlock() public {
        assertEq(vault.createdBlock(), block.number);
        _request(LeashVault.Kind.AddRecipient, 0, 0, 0, carol);
        vm.warp(block.timestamp + TIMELOCK);
        vm.expectEmit(true, false, false, false);
        emit LeashVault.RecipientAdded(carol);
        vm.prank(owner);
        vault.execute();

        address[] memory recs = new address[](2);
        recs[0] = bob;
        recs[1] = carol;
        vm.expectEmit(true, false, false, false);
        emit LeashVault.RecipientAdded(bob);
        vm.expectEmit(true, false, false, false);
        emit LeashVault.RecipientAdded(carol);
        new LeashVault(_params(), recs);
    }

    function test_activityBufferRecordsEveryVerdictNewestFirst() public {
        _spend(carol, 0.1 ether); // deny: not allowlisted
        _spend(bob, 0.1 ether); // escalate: new recipient
        vm.prank(owner);
        vault.approve(0); // allow via approval
        _spend(bob, 0.2 ether); // allow

        assertEq(vault.activityCount(), 4);
        LeashVault.Activity[] memory a = vault.recentActivity(10);
        assertEq(a.length, 4);
        // newest first
        assertEq(uint8(a[0].verdict), uint8(LeashVault.Verdict.Allow));
        assertEq(a[0].amount, 0.2 ether);
        assertEq(uint8(a[1].verdict), uint8(LeashVault.Verdict.Allow));
        assertTrue(a[1].bits & 32 != 0, "approval records the pre-approved bit");
        assertEq(uint8(a[2].verdict), uint8(LeashVault.Verdict.Escalate));
        assertEq(a[2].to, bob);
        assertEq(uint8(a[3].verdict), uint8(LeashVault.Verdict.Deny));
        assertEq(a[3].to, carol);
        assertEq(a[3].bits & 4, 0, "deny shows the recipient-allowed bit was off");
        assertEq(vault.recentActivity(2).length, 2);
    }

    function test_activityBufferWrapsKeepingLast32() public {
        for (uint256 i; i < 40; i++) {
            _spend(carol, i + 1); // 40 denies with distinct amounts
        }
        assertEq(vault.activityCount(), 40);
        LeashVault.Activity[] memory a = vault.recentActivity(100);
        assertEq(a.length, 32);
        assertEq(a[0].amount, 40);
        assertEq(a[31].amount, 9);
    }

    function test_recipientListIsEnumerableAndBounded() public {
        address[] memory list = vault.recipients();
        assertEq(list.length, 1);
        assertEq(list[0], bob);

        vm.prank(owner);
        vault.removeRecipient(bob);
        assertEq(vault.recipients().length, 1, "removed recipients stay listed, allowed() is the truth");
        assertFalse(vault.allowed(bob));

        _request(LeashVault.Kind.AddRecipient, 0, 0, 0, bob);
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(owner);
        vault.execute();
        assertEq(vault.recipients().length, 1, "re-adding does not duplicate");
        assertTrue(vault.allowed(bob));

        address[] memory many = new address[](65);
        for (uint256 i; i < 65; i++) {
            many[i] = address(uint160(0x1000 + i));
        }
        vm.expectRevert(LeashVault.BadParams.selector);
        new LeashVault(_params(), many);
    }

    function test_heldSpendKeepsItsMemo() public {
        vm.prank(agent);
        vault.spend(bob, 0.1 ether, "rebalance pool fee");
        (,,, bytes memory memo) = vault.held(0);
        assertEq(string(memo), "rebalance pool fee");
    }

    function test_removeRecipientIsInstant() public {
        vm.prank(owner);
        vault.removeRecipient(bob);
        assertEq(uint8(_spend(bob, 0.1 ether)), uint8(LeashVault.Verdict.Deny));
    }

    function test_rejectDropsHeldSpend() public {
        _spend(bob, 0.1 ether);
        vm.prank(owner);
        vault.reject(0);
        vm.prank(owner);
        vm.expectRevert(LeashVault.NoSuchHeld.selector);
        vault.approve(0);
    }

    function test_approveExpiredHeldReverts() public {
        _spend(bob, 0.1 ether);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(owner);
        vm.expectRevert(LeashVault.HeldExpired.selector);
        vault.approve(0);
    }

    function test_approveReChecksCapsAtApprovalTime() public {
        _spend(bob, 0.4 ether);
        vm.prank(owner);
        vault.tighten(0.3 ether, 3 ether, 0.2 ether);
        vm.prank(owner);
        vm.expectRevert(LeashVault.NotAllowedNow.selector);
        vault.approve(0);
    }

    function test_approveUnknownIdReverts() public {
        vm.prank(owner);
        vm.expectRevert(LeashVault.NoSuchHeld.selector);
        vault.approve(42);
    }

    // ---------------------------------------------------------------- owner: timelocked

    function _request(LeashVault.Kind k, uint256 a, uint256 b, uint256 c, address addr) internal {
        vm.prank(owner);
        vault.request(k, a, b, c, addr);
    }

    function test_loosenNeedsTimelock() public {
        _request(LeashVault.Kind.Loosen, 2 ether, 6 ether, 1 ether, address(0));
        vm.prank(owner);
        vm.expectRevert(LeashVault.TooEarly.selector);
        vault.execute();
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(owner);
        vault.execute();
        assertEq(vault.perTxCap(), 2 ether);
        assertEq(vault.periodCap(), 6 ether);
        (bool set,,,,,,) = vault.pending();
        assertFalse(set);
    }

    function test_loosenCannotLower() public {
        vm.prank(owner);
        vm.expectRevert(LeashVault.BadParams.selector);
        vault.request(LeashVault.Kind.Loosen, 0.5 ether, 3 ether, 0.5 ether, address(0));
    }

    function test_onlyOnePendingAndCancel() public {
        _request(LeashVault.Kind.AddRecipient, 0, 0, 0, carol);
        vm.prank(owner);
        vm.expectRevert(LeashVault.AlreadyPending.selector);
        vault.request(LeashVault.Kind.AddRecipient, 0, 0, 0, carol);
        vm.prank(owner);
        vault.cancel();
        vm.prank(owner);
        vm.expectRevert(LeashVault.NothingPending.selector);
        vault.execute();
    }

    function test_executeTakesPendingSoItCannotRunTwice() public {
        _request(LeashVault.Kind.AddRecipient, 0, 0, 0, carol);
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(owner);
        vault.execute();
        assertTrue(vault.allowed(carol));
        vm.prank(owner);
        vm.expectRevert(LeashVault.NothingPending.selector);
        vault.execute();
    }

    function test_withdrawAfterTimelock() public {
        address payable dest = payable(makeAddr("dest"));
        _request(LeashVault.Kind.Withdraw, 4 ether, 0, 0, dest);
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(owner);
        vault.execute();
        assertEq(dest.balance, 4 ether);
        assertEq(address(vault).balance, 6 ether);
    }

    function test_withdrawMoreThanBalanceFailsAndClearsPending() public {
        _request(LeashVault.Kind.Withdraw, 100 ether, 0, 0, makeAddr("dest"));
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(owner);
        vm.expectRevert(LeashVault.TransferFailed.selector);
        vault.execute();
        // revert rolled the delete back, so the owner can cancel it
        vm.prank(owner);
        vault.cancel();
    }

    function test_unpauseNeedsPausedAndTimelock() public {
        vm.prank(owner);
        vm.expectRevert(LeashVault.NotPaused.selector);
        vault.request(LeashVault.Kind.Unpause, 0, 0, 0, address(0));
        vm.prank(owner);
        vault.pause();
        _request(LeashVault.Kind.Unpause, 0, 0, 0, address(0));
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(owner);
        vault.execute();
        assertFalse(vault.paused());
    }

    function test_setPolicyChecksShape() public {
        MockCircuits other = new MockCircuits();
        _request(LeashVault.Kind.SetPolicy, 7, 0, 0, address(other));
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(owner);
        vault.execute();
        assertEq(address(vault.circuits()), address(other));
        assertEq(vault.circuitId(), 7);

        MockCircuits bad = new MockCircuits();
        bad.setShape(6, 2, 0);
        vm.prank(owner);
        vm.expectRevert(LeashVault.BadParams.selector);
        vault.request(LeashVault.Kind.SetPolicy, 1, 0, 0, address(bad));
        bad.setShape(7, 2, 1); // has latch state
        vm.prank(owner);
        vm.expectRevert(LeashVault.BadParams.selector);
        vault.request(LeashVault.Kind.SetPolicy, 1, 0, 0, address(bad));
        vm.prank(owner);
        vm.expectRevert(LeashVault.BadParams.selector);
        vault.request(LeashVault.Kind.SetPolicy, 1, 0, 0, makeAddr("eoa")); // no code
    }

    function test_pendingRevalidatedAtExecute() public {
        MockCircuits other = new MockCircuits();
        _request(LeashVault.Kind.SetPolicy, 1, 0, 0, address(other));
        other.setShape(3, 3, 3); // circuit changes shape during the timelock
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(owner);
        vm.expectRevert(LeashVault.BadParams.selector);
        vault.execute();
    }

    // ---------------------------------------------------------------- reentrancy

    function test_reentrantRecipientCannotReenterSpend() public {
        ReentrantAgent ra = new ReentrantAgent();
        address[] memory recs = new address[](1);
        recs[0] = address(ra);
        LeashVault.Params memory p = _params();
        p.agent = address(ra);
        LeashVault v = new LeashVault{value: 5 ether}(p, recs);
        ra.setVault(v);
        ra.go(0.01 ether); // new recipient, so it is held
        // Approving pays the agent contract. Its receive() re-enters spend(); the guard reverts that,
        // so the payment fails and the whole approval reverts. Nothing moves.
        vm.prank(owner);
        vm.expectRevert(LeashVault.TransferFailed.selector);
        v.approve(0);
        assertEq(address(v).balance, 5 ether);
        assertFalse(v.seen(address(ra)));
    }

    // ---------------------------------------------------------------- constructor + factory

    function test_constructorRejectsBadParams() public {
        address[] memory none = new address[](0);
        LeashVault.Params memory p = _params();
        p.agent = p.owner;
        vm.expectRevert(LeashVault.BadParams.selector);
        new LeashVault(p, none);

        p = _params();
        p.period = 10 minutes;
        vm.expectRevert(LeashVault.BadParams.selector);
        new LeashVault(p, none);

        p = _params();
        p.timelock = 30 seconds;
        vm.expectRevert(LeashVault.BadParams.selector);
        new LeashVault(p, none);

        p = _params();
        p.perTxCap = 4 ether; // > periodCap
        vm.expectRevert(LeashVault.BadParams.selector);
        new LeashVault(p, none);

        p = _params();
        p.circuits = address(0);
        vm.expectRevert(LeashVault.BadParams.selector);
        new LeashVault(p, none);
    }

    function test_factoryMakesCallerTheOwner() public {
        LeashFactory f = new LeashFactory(address(0), 0);
        address[] memory recs = new address[](1);
        recs[0] = bob;
        LeashVault.Params memory p = _params();
        p.owner = address(0xdead); // must be overridden
        vm.prank(carol);
        address v = f.createVault(p, recs);
        assertEq(LeashVault(payable(v)).owner(), carol);
        assertEq(f.vaultCount(), 1);
        assertEq(f.vaultsOf(carol)[0], v);
    }

    function test_factoryTakesFlatFeeAndDepositsTheRest() public {
        address treasury = makeAddr("treasury");
        LeashFactory f = new LeashFactory(treasury, 0.01 ether);
        address[] memory recs = new address[](1);
        recs[0] = bob;
        vm.deal(carol, 5 ether);
        vm.prank(carol);
        address v = f.createVault{value: 2 ether}(_params(), recs);
        assertEq(treasury.balance, 0.01 ether, "fee paid once");
        assertEq(v.balance, 1.99 ether, "rest is the first deposit");
        assertEq(address(f).balance, 0, "factory never holds funds");
    }

    function test_factoryRejectsUnderpaidFeeAndBadConfig() public {
        address treasury = makeAddr("treasury");
        LeashFactory f = new LeashFactory(treasury, 0.01 ether);
        address[] memory recs = new address[](1);
        recs[0] = bob;
        vm.expectRevert(LeashFactory.FeeTooLow.selector);
        f.createVault{value: 0.009 ether}(_params(), recs);
        f.createVault{value: 0.01 ether}(_params(), recs); // exactly the fee: vault starts empty, still valid
        vm.expectRevert(LeashFactory.BadFeeConfig.selector);
        new LeashFactory(address(0), 1);
    }

    function test_factoryFeeToRejectingRecipientRevertsWholeCreate() public {
        LeashFactory f = new LeashFactory(address(this), 0.01 ether); // this test contract has no receive()
        address[] memory recs = new address[](1);
        recs[0] = bob;
        vm.expectRevert(LeashFactory.FeeTransferFailed.selector);
        f.createVault{value: 1 ether}(_params(), recs);
        assertEq(f.vaultCount(), 0, "nothing is left half-created");
    }

    function testFuzz_factoryFeeSplitIsExact(uint96 sent, uint96 fee) public {
        fee = uint96(bound(fee, 0, 1 ether));
        sent = uint96(bound(sent, fee, 100 ether));
        address treasury = makeAddr("treasury");
        LeashFactory f = new LeashFactory(treasury, fee);
        address[] memory recs = new address[](1);
        recs[0] = bob;
        vm.deal(carol, sent);
        vm.prank(carol);
        address v = f.createVault{value: sent}(_params(), recs);
        assertEq(treasury.balance, fee);
        assertEq(v.balance, uint256(sent) - fee);
    }
}
