// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Netlist for the Leash policy circuit (TAP-02 NAND encoding: 0x00 | a:u24 | b:u24).
/// Signals: 0 and 1 are constants, inputs are 2..8, each NAND appends one signal.
/// Inputs (bit i = signal 2+i): perTxOk, periodOk, recipientAllowed, floorOk,
///                              isLargeSpend, ownerPreApproved, recipientIsNew.
/// Outputs (last two signals): bit0 = allow, bit1 = escalate.
library PolicyNetlist {
    uint32 internal constant N_IN = 7;
    uint32 internal constant N_OUT = 2;
    uint256 internal constant GATES = 15;

    /// @dev Operand pairs, one per NAND. Gate k produces signal 9+k.
    ///  9 = !(perTx & period)        10 = perTx & period
    /// 11 = !(allowed & floor)       12 = allowed & floor
    /// 13 = !base                    14 = base
    /// 15 = !preApproved             16 = !(large & !pre)     17 = !(new & !pre)
    /// 18 = !cond                    19 = cond
    /// 20 = !(base & cond)           21 = !(base & !cond)
    /// 22 = allow                    23 = escalate
    function _pairs() private pure returns (uint8[30] memory p) {
        p = [2, 3, 9, 9, 4, 5, 11, 11, 10, 12, 13, 13, 7, 7, 6, 15, 8, 15, 16, 17, 18, 18, 14, 19, 14, 18, 20, 20, 21, 21];
    }

    function build() internal pure returns (bytes memory nl) {
        uint8[30] memory p = _pairs();
        for (uint256 k = 0; k < GATES; k++) {
            nl = bytes.concat(nl, abi.encodePacked(uint8(0), uint24(p[2 * k]), uint24(p[2 * k + 1])));
        }
    }

    /// @notice Reference model in plain Solidity. The circuit must agree on every input.
    function model(uint8 inputs) internal pure returns (uint8 out) {
        bool perTx = inputs & 1 != 0;
        bool period = inputs & 2 != 0;
        bool allowed = inputs & 4 != 0;
        bool floorOk = inputs & 8 != 0;
        bool large = inputs & 16 != 0;
        bool pre = inputs & 32 != 0;
        bool isNew = inputs & 64 != 0;
        bool base = perTx && period && allowed && floorOk;
        bool cond = (!large || pre) && (!isNew || pre);
        if (base && cond) out |= 1;
        if (base && !cond) out |= 2;
    }
}
