// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";

interface ITapeProcessor {
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory);
}

// Spike: can a contract staticcall a live TapeOut circuit on X Layer with a gas cap?
// Circuit #1 on TapeGuard's processor is a 4-input AND: only 0x0f -> 0x01.
contract EvalForkTest is Test {
    address constant PROCESSOR = 0x9de448A1CE9537d24199B3b5355239d73aA6F591;
    uint256 constant FORK_BLOCK = 76_054_360;

    function _eval(bytes memory inputs) internal view returns (bool ok, bytes memory out, uint256 gasUsed) {
        uint256 g = gasleft();
        (ok, out) = PROCESSOR.staticcall{gas: 300_000}(abi.encodeCall(ITapeProcessor.eval, (1, inputs)));
        gasUsed = g - gasleft();
    }

    function test_allOnesPasses() public {
        vm.createSelectFork("https://rpc.xlayer.tech", FORK_BLOCK);
        (bool ok, bytes memory out, uint256 gasUsed) = _eval(hex"0f");
        assertTrue(ok);
        assertEq(abi.decode(out, (bytes)), hex"01");
        emit log_named_uint("gas for eval(0x0f)", gasUsed);
    }

    function test_anyZeroFails() public {
        vm.createSelectFork("https://rpc.xlayer.tech", FORK_BLOCK);
        (bool ok, bytes memory out,) = _eval(hex"07");
        assertTrue(ok);
        assertEq(abi.decode(out, (bytes)), hex"00");
    }
}
