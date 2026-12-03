// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ICircuits} from "../../src/LeashVault.sol";
import {PolicyNetlist} from "../../src/PolicyNetlist.sol";

/// @dev Stand-in for the TapeOut circuits contract. Mode.Model behaves like the real policy circuit;
///      every other mode is a way a third-party, upgradeable contract could misbehave.
contract MockCircuits is ICircuits {
    enum Mode {
        Model,
        Revert,
        Short,
        Both,
        Empty,
        LongOut,
        Garbage,
        AlwaysAllow,
        AlwaysEscalate
    }

    Mode public mode;
    uint32 public nIn = 7;
    uint32 public nOut = 2;
    uint32 public nState = 0;

    function setMode(Mode m) external {
        mode = m;
    }

    function setShape(uint32 a, uint32 b, uint32 c) external {
        nIn = a;
        nOut = b;
        nState = c;
    }

    function circuitInfo(uint256) external view returns (uint32, uint32, uint32, uint32) {
        return (nIn, nOut, nState, 15);
    }

    function eval(uint256, bytes calldata inputs) external view returns (bytes memory) {
        if (mode == Mode.Revert) revert("boom");
        if (mode == Mode.Both) return hex"03";
        if (mode == Mode.Empty) return "";
        if (mode == Mode.LongOut) return hex"0101";
        if (mode == Mode.AlwaysAllow) return hex"01";
        if (mode == Mode.AlwaysEscalate) return hex"02";
        if (mode == Mode.Short) {
            assembly {
                return(0, 10)
            }
        }
        if (mode == Mode.Garbage) {
            assembly {
                mstore(0, 7)
                return(0, 128)
            }
        }
        return abi.encodePacked(PolicyNetlist.model(uint8(inputs[0])));
    }
}
