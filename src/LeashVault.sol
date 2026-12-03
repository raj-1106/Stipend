// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ICircuits {
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory);
    function circuitInfo(uint256 id) external view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);
}

/// @title LeashVault
/// @notice An agent-spending vault. The agent key can only call `spend`. A TapeOut circuit maps
///         seven policy bits to a verdict (allow / escalate / deny). Solidity re-enforces the hard
///         conditions itself, so a faulty or upgraded circuit can never allow more than the caps.
/// @dev Policy bit layout (LSB first), matching PolicyNetlist:
///      0 perTxOk, 1 periodOk, 2 recipientAllowed, 3 floorOk, 4 isLargeSpend, 5 ownerPreApproved,
///      6 recipientIsNew. Circuit output bit0 = allow, bit1 = escalate.
contract LeashVault is ReentrancyGuard {
    enum Verdict {
        Deny,
        Allow,
        Escalate
    }

    enum Kind {
        Loosen, // a = perTxCap, b = periodCap, c = largeThreshold
        Withdraw, // addr = destination, a = amount
        SetPolicy, // addr = circuits contract, a = circuit id
        AddRecipient, // addr = recipient
        Unpause
    }

    struct Params {
        address owner;
        address agent;
        uint256 period; // sliding window length in seconds
        uint256 timelock; // delay for loosening actions in seconds
        uint256 floor; // balance the agent can never spend below
        uint256 perTxCap;
        uint256 periodCap;
        uint256 largeThreshold; // spends above this need owner approval
        address circuits;
        uint256 circuitId;
    }

    struct Bucket {
        uint64 id;
        uint192 amt;
    }

    struct Held {
        address to;
        uint256 amount;
        uint64 created;
        bytes memo;
    }

    /// @dev One row of the on-chain activity buffer. The console reads this instead of event logs,
    ///      because public X Layer RPCs do not reliably serve eth_getLogs.
    struct Activity {
        address to;
        uint64 time;
        Verdict verdict;
        uint8 bits; // the seven policy input bits the circuit saw
        uint256 amount;
    }

    struct Pending {
        bool set;
        Kind kind;
        uint64 readyAt;
        uint256 a;
        uint256 b;
        uint256 c;
        address addr;
    }

    uint256 public constant BUCKETS = 24;
    uint256 public constant MIN_PERIOD = 24 minutes;
    uint256 public constant MIN_TIMELOCK = 1 minutes;
    uint256 public constant MAX_TIMELOCK = 30 days;
    uint256 public constant HELD_TTL = 1 days;
    uint256 public constant MAX_MEMO = 256;
    uint256 public constant MAX_CAP = type(uint128).max;
    uint256 public constant POLICY_GAS = 500_000;
    uint256 public constant ACTIVITY_SLOTS = 32;
    uint256 public constant MAX_RECIPIENTS = 64;

    address public immutable owner;
    address public immutable agent;
    uint256 public immutable period;
    uint256 public immutable timelock;
    uint256 public immutable floor;
    uint256 private immutable bucketSize;
    /// @notice Block the vault was created in, so the console knows where to start reading events.
    uint256 public immutable createdBlock = block.number;

    uint256 public perTxCap;
    uint256 public periodCap;
    uint256 public largeThreshold;
    bool public paused;
    ICircuits public circuits;
    uint256 public circuitId;

    mapping(address => bool) public allowed;
    mapping(address => bool) public seen;
    address[] private _recipientList;
    mapping(address => bool) private _listed;
    Activity[32] private _activity;
    uint256 public activityCount;
    Bucket[24] private buckets;
    uint256 public nextHeldId;
    mapping(uint256 => Held) public held;
    Pending public pending;

    event Deposited(address indexed from, uint256 amount);
    event Spent(address indexed to, uint256 amount, bytes memo);
    event SpendHeld(uint256 indexed id, address indexed to, uint256 amount, bytes memo);
    event SpendDenied(address indexed to, uint256 amount, uint8 inputBits);
    event HeldRejected(uint256 indexed id);
    event Paused();
    event Tightened(uint256 perTxCap, uint256 periodCap, uint256 largeThreshold);
    event RecipientAdded(address indexed recipient);
    event RecipientRemoved(address indexed recipient);
    event Requested(Kind indexed kind, uint64 readyAt);
    event Executed(Kind indexed kind);
    event Cancelled(Kind indexed kind);

    error NotOwner();
    error NotAgent();
    error IsPaused();
    error ZeroAmount();
    error MemoTooLong();
    error PolicyUnavailable();
    error BadParams();
    error NoSuchHeld();
    error HeldExpired();
    error NotAllowedNow();
    error TransferFailed();
    error NothingPending();
    error AlreadyPending();
    error TooEarly();
    error NotPaused();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(Params memory p, address[] memory recipients) payable {
        if (p.owner == address(0) || p.agent == address(0) || p.owner == p.agent) revert BadParams();
        if (p.period < MIN_PERIOD || p.timelock < MIN_TIMELOCK || p.timelock > MAX_TIMELOCK) revert BadParams();
        if (!_capsValid(p.perTxCap, p.periodCap, p.largeThreshold)) revert BadParams();
        owner = p.owner;
        agent = p.agent;
        period = p.period;
        timelock = p.timelock;
        floor = p.floor;
        bucketSize = p.period / BUCKETS;
        perTxCap = p.perTxCap;
        periodCap = p.periodCap;
        largeThreshold = p.largeThreshold;
        _setPolicy(p.circuits, p.circuitId);
        for (uint256 i; i < recipients.length; i++) {
            if (recipients[i] == address(0)) revert BadParams();
            _addRecipient(recipients[i]);
        }
        if (msg.value > 0) emit Deposited(msg.sender, msg.value);
    }

    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    // ------------------------------------------------------------------ agent

    /// @notice Agent spend. Policy outcomes never revert: a denial is logged and returned so the
    ///         console has an auditable feed. An unavailable or malformed circuit reverts (fail closed).
    function spend(address to, uint256 amount, bytes calldata memo) external nonReentrant returns (Verdict v) {
        if (msg.sender != agent) revert NotAgent();
        if (paused) revert IsPaused();
        if (amount == 0) revert ZeroAmount();
        if (memo.length > MAX_MEMO) revert MemoTooLong();

        uint8 bits;
        (v, bits) = _evaluate(to, amount, false);
        _logActivity(to, amount, v, bits);
        if (v == Verdict.Allow) {
            _execute(to, amount, memo);
        } else if (v == Verdict.Escalate) {
            uint256 id = nextHeldId++;
            held[id] = Held(to, amount, uint64(block.timestamp), memo);
            emit SpendHeld(id, to, amount, memo);
        } else {
            emit SpendDenied(to, amount, bits);
        }
    }

    // ------------------------------------------------------------------ owner: instant

    function pause() external onlyOwner {
        paused = true;
        emit Paused();
    }

    /// @notice Lower any cap immediately. Raising needs the timelock.
    function tighten(uint256 newPerTx, uint256 newPeriodCap, uint256 newLarge) external onlyOwner {
        if (newPerTx > perTxCap || newPeriodCap > periodCap || newLarge > largeThreshold) revert BadParams();
        if (!_capsValid(newPerTx, newPeriodCap, newLarge)) revert BadParams();
        perTxCap = newPerTx;
        periodCap = newPeriodCap;
        largeThreshold = newLarge;
        emit Tightened(newPerTx, newPeriodCap, newLarge);
    }

    function removeRecipient(address recipient) external onlyOwner {
        allowed[recipient] = false;
        emit RecipientRemoved(recipient);
    }

    /// @notice Approve a held spend. Re-evaluates with the owner pre-approval bit set and re-checks every cap.
    function approve(uint256 id) external onlyOwner nonReentrant {
        if (paused) revert IsPaused();
        Held memory h = held[id];
        if (h.to == address(0)) revert NoSuchHeld();
        delete held[id];
        if (block.timestamp > uint256(h.created) + HELD_TTL) revert HeldExpired();
        (Verdict v, uint8 bits) = _evaluate(h.to, h.amount, true);
        if (v != Verdict.Allow) revert NotAllowedNow();
        _logActivity(h.to, h.amount, v, bits);
        _execute(h.to, h.amount, h.memo);
    }

    function reject(uint256 id) external onlyOwner {
        if (held[id].to == address(0)) revert NoSuchHeld();
        delete held[id];
        emit HeldRejected(id);
    }

    // ------------------------------------------------------------------ owner: timelocked

    function request(Kind kind, uint256 a, uint256 b, uint256 c, address addr) external onlyOwner {
        if (pending.set) revert AlreadyPending();
        _validate(kind, a, b, c, addr);
        uint64 readyAt = uint64(block.timestamp + timelock);
        pending = Pending(true, kind, readyAt, a, b, c, addr);
        emit Requested(kind, readyAt);
    }

    function cancel() external onlyOwner {
        if (!pending.set) revert NothingPending();
        Kind k = pending.kind;
        delete pending;
        emit Cancelled(k);
    }

    function execute() external onlyOwner nonReentrant {
        Pending memory p = pending;
        if (!p.set) revert NothingPending();
        if (block.timestamp < p.readyAt) revert TooEarly();
        delete pending; // take before acting
        _validate(p.kind, p.a, p.b, p.c, p.addr); // state may have changed since the request

        if (p.kind == Kind.Loosen) {
            perTxCap = p.a;
            periodCap = p.b;
            largeThreshold = p.c;
        } else if (p.kind == Kind.Withdraw) {
            (bool ok,) = p.addr.call{value: p.a}("");
            if (!ok) revert TransferFailed();
        } else if (p.kind == Kind.SetPolicy) {
            _setPolicy(p.addr, p.a);
        } else if (p.kind == Kind.AddRecipient) {
            _addRecipient(p.addr);
        } else {
            paused = false;
        }
        emit Executed(p.kind);
    }

    // ------------------------------------------------------------------ views

    /// @notice Sum spent across the last 24 buckets (effective window is at least period - period/24, so across one full period at most about 2x periodCap can leave).
    function windowSpent() public view returns (uint256 sum) {
        uint256 nowIdx = block.timestamp / bucketSize;
        for (uint256 i; i < BUCKETS; i++) {
            Bucket memory b = buckets[i];
            if (b.id != 0 && b.id <= nowIdx && uint256(b.id) + BUCKETS > nowIdx) sum += b.amt;
        }
    }

    /// @notice Every recipient ever added, including removed ones (check `allowed` for the current state).
    function recipients() external view returns (address[] memory) {
        return _recipientList;
    }

    /// @notice Most recent spend decisions, newest first, up to `max` (the buffer keeps the last 32).
    function recentActivity(uint256 max) external view returns (Activity[] memory out) {
        uint256 n = activityCount < ACTIVITY_SLOTS ? activityCount : ACTIVITY_SLOTS;
        if (max < n) n = max;
        out = new Activity[](n);
        for (uint256 i; i < n; i++) {
            out[i] = _activity[(activityCount - 1 - i) % ACTIVITY_SLOTS];
        }
    }

    /// @notice Preview the verdict and input bits for a spend without changing state.
    function preview(address to, uint256 amount, bool preApproved) external view returns (Verdict v, uint8 bits) {
        return _evaluate(to, amount, preApproved);
    }

    // ------------------------------------------------------------------ internals

    function _addRecipient(address r) private {
        if (!_listed[r]) {
            if (_recipientList.length >= MAX_RECIPIENTS) revert BadParams();
            _listed[r] = true;
            _recipientList.push(r);
        }
        allowed[r] = true;
        emit RecipientAdded(r);
    }

    function _logActivity(address to, uint256 amount, Verdict v, uint8 bits) private {
        _activity[activityCount % ACTIVITY_SLOTS] = Activity(to, uint64(block.timestamp), v, bits, amount);
        activityCount++;
    }

    function _capsValid(uint256 perTx, uint256 periodC, uint256 large) private pure returns (bool) {
        return perTx > 0 && perTx <= periodC && large <= perTx && periodC <= MAX_CAP;
    }

    function _validate(Kind kind, uint256 a, uint256 b, uint256 c, address addr) private view {
        if (kind == Kind.Loosen) {
            if (a < perTxCap || b < periodCap || c < largeThreshold || !_capsValid(a, b, c)) revert BadParams();
        } else if (kind == Kind.Withdraw) {
            if (addr == address(0) || a == 0) revert BadParams();
        } else if (kind == Kind.SetPolicy) {
            _checkShape(addr, a);
        } else if (kind == Kind.AddRecipient) {
            if (addr == address(0)) revert BadParams();
        } else if (!paused) {
            revert NotPaused();
        }
    }

    function _checkShape(address circuitsAddr, uint256 id) private view {
        if (circuitsAddr.code.length == 0) revert BadParams();
        (uint32 nIn, uint32 nOut, uint32 nState,) = ICircuits(circuitsAddr).circuitInfo(id);
        if (nIn != 7 || nOut != 2 || nState != 0) revert BadParams();
    }

    function _setPolicy(address circuitsAddr, uint256 id) private {
        _checkShape(circuitsAddr, id);
        circuits = ICircuits(circuitsAddr);
        circuitId = id;
    }

    function _evaluate(address to, uint256 amount, bool pre) private view returns (Verdict v, uint8 bits) {
        bool perTxOk = amount <= perTxCap;
        bool periodOk = amount <= periodCap && windowSpent() <= periodCap - amount;
        bool allowedTo = allowed[to];
        uint256 bal = address(this).balance;
        bool floorOk = amount <= bal && bal - amount >= floor;

        if (perTxOk) bits |= 1;
        if (periodOk) bits |= 2;
        if (allowedTo) bits |= 4;
        if (floorOk) bits |= 8;
        if (amount > largeThreshold) bits |= 16;
        if (pre) bits |= 32;
        if (!seen[to]) bits |= 64;

        uint8 out = _eval(bits);
        if (out == 1) v = Verdict.Allow;
        else if (out == 2) v = Verdict.Escalate;
        else if (out == 3) revert PolicyUnavailable(); // impossible for a sound circuit

        // Defense in depth: the circuit can never allow or escalate past the hard conditions.
        if (v != Verdict.Deny && bits & 15 != 15) v = Verdict.Deny;
        // Same for the owner-approval holds: a large spend or a first payment to a recipient is never
        // allowed without the owner (bit 32), whatever the circuit says.
        if (v == Verdict.Allow && bits & 32 == 0 && bits & 80 != 0) v = Verdict.Escalate;
    }

    function _eval(uint8 bits) private view returns (uint8) {
        (bool ok, bytes memory ret) =
            address(circuits).staticcall{gas: POLICY_GAS}(abi.encodeCall(ICircuits.eval, (circuitId, abi.encodePacked(bits))));
        // Expect abi.encode(bytes): offset 0x20, length >= 1, at least one data word.
        if (!ok || ret.length < 96) revert PolicyUnavailable();
        uint256 offset;
        uint256 len;
        bytes32 first;
        assembly {
            offset := mload(add(ret, 32))
            len := mload(add(ret, 64))
            first := mload(add(ret, 96))
        }
        if (offset != 32 || len != 1) revert PolicyUnavailable();
        return uint8(uint256(first) >> 248) & 3;
    }

    function _execute(address to, uint256 amount, bytes memory memo) private {
        _record(amount);
        seen[to] = true;
        emit Spent(to, amount, memo);
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _record(uint256 amount) private {
        uint256 idx = block.timestamp / bucketSize;
        Bucket storage b = buckets[idx % BUCKETS];
        if (b.id != idx) {
            b.id = uint64(idx);
            b.amt = 0;
        }
        b.amt += uint192(amount); // amount <= perTxCap <= MAX_CAP (uint128), cannot overflow uint192 in practice
    }
}
