// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LeashVault} from "./LeashVault.sol";

/// @notice Deploys one LeashVault per agent and keeps a list the console can read without event logs.
/// @dev Revenue model: a flat fee, fixed at deployment, is paid to `feeRecipient` when a vault is created.
///      The rest of the value sent becomes the vault's first deposit. The fee never touches vault funds later.
contract LeashFactory {
    address public immutable feeRecipient;
    uint256 public immutable creationFee;

    address[] private _all;
    mapping(address => address[]) private _byOwner;

    event VaultCreated(address indexed owner, address indexed agent, address vault);
    event FeePaid(address indexed vault, address indexed recipient, uint256 amount);

    error FeeTooLow();
    error FeeTransferFailed();
    error BadFeeConfig();

    constructor(address feeRecipient_, uint256 creationFee_) {
        if (creationFee_ > 0 && feeRecipient_ == address(0)) revert BadFeeConfig();
        feeRecipient = feeRecipient_;
        creationFee = creationFee_;
    }

    function createVault(LeashVault.Params calldata p, address[] calldata recipients)
        external
        payable
        returns (address vault)
    {
        if (msg.value < creationFee) revert FeeTooLow();
        LeashVault.Params memory q = p;
        q.owner = msg.sender; // the caller always becomes the owner
        vault = address(new LeashVault{value: msg.value - creationFee}(q, recipients));
        _all.push(vault);
        _byOwner[msg.sender].push(vault);
        emit VaultCreated(msg.sender, p.agent, vault);

        if (creationFee > 0) {
            emit FeePaid(vault, feeRecipient, creationFee);
            (bool ok,) = feeRecipient.call{value: creationFee}("");
            if (!ok) revert FeeTransferFailed();
        }
    }

    function vaultCount() external view returns (uint256) {
        return _all.length;
    }

    function vaultAt(uint256 i) external view returns (address) {
        return _all[i];
    }

    function vaultsOf(address owner) external view returns (address[] memory) {
        return _byOwner[owner];
    }
}
