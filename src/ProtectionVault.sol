// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractCallback} from "@reactive/base/AbstractCallback.sol";
import {IPayable} from "@reactive/interfaces/IPayable.sol";

/// @notice Controlled destination-chain demo vault that blocks new borrowing and withdrawals after a risk callback.
contract ProtectionVault is AbstractCallback {
    error InvalidConfiguration();
    error InvalidEventId();
    error RiskNotBelowThreshold(uint256 healthFactorBps, uint256 thresholdBps);
    error VaultProtected(uint256 vaultId);

    address public constant EXPECTED_CALLBACK_PROXY = 0x775c9B990ADe401060B78D0e98684eEf8d2466C1;

    uint256 public immutable riskThresholdBps;
    mapping(uint256 vaultId => bool paused) public protectionActive;
    mapping(bytes32 eventId => bool processed) public processedRiskEvents;
    mapping(uint256 vaultId => uint256 amount) public totalBorrowed;
    mapping(uint256 vaultId => uint256 amount) public totalWithdrawn;

    event ProtectionTriggered(
        bytes32 indexed eventId,
        uint256 indexed vaultId,
        uint256 indexed positionId,
        uint256 healthFactorBps,
        address reactiveSender
    );
    event BorrowRecorded(uint256 indexed vaultId, uint256 amount);
    event WithdrawalRecorded(uint256 indexed vaultId, uint256 amount);

    constructor(IPayable callbackProxy_, address reactiveGuard_, uint256 riskThresholdBps_)
        AbstractCallback(callbackProxy_, reactiveGuard_)
    {
        if (
            address(callbackProxy_) != EXPECTED_CALLBACK_PROXY || reactiveGuard_ == address(0) || riskThresholdBps_ == 0
        ) revert InvalidConfiguration();
        riskThresholdBps = riskThresholdBps_;
    }

    /// @notice Callback entry point. The proxy authenticates transport; the injected first argument authenticates ReactiveGuard.
    function onRiskThresholdCrossed(
        address reactiveSender_,
        uint256 vaultId_,
        uint256 positionId_,
        uint256 healthFactorBps_,
        bytes32 eventId_
    ) external onlyServiceProvider onlyCallbackSender(reactiveSender_) {
        if (eventId_ == bytes32(0)) revert InvalidEventId();
        if (healthFactorBps_ >= riskThresholdBps) {
            revert RiskNotBelowThreshold(healthFactorBps_, riskThresholdBps);
        }
        if (processedRiskEvents[eventId_]) return;

        processedRiskEvents[eventId_] = true;
        if (!protectionActive[vaultId_]) {
            protectionActive[vaultId_] = true;
            emit ProtectionTriggered(eventId_, vaultId_, positionId_, healthFactorBps_, reactiveSender_);
        }
    }

    /// @notice Records a simulated borrow; no assets are transferred by this demo contract.
    function borrow(uint256 vaultId_, uint256 amount_) external {
        if (protectionActive[vaultId_]) revert VaultProtected(vaultId_);
        totalBorrowed[vaultId_] += amount_;
        emit BorrowRecorded(vaultId_, amount_);
    }

    /// @notice Records a simulated withdrawal; no assets are transferred by this demo contract.
    function withdraw(uint256 vaultId_, uint256 amount_) external {
        if (protectionActive[vaultId_]) revert VaultProtected(vaultId_);
        totalWithdrawn[vaultId_] += amount_;
        emit WithdrawalRecorded(vaultId_, amount_);
    }
}
