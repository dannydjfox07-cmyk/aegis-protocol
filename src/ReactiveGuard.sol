// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractReactive} from "@reactive/base/AbstractReactive.sol";
import {IReactive} from "@reactive/interfaces/IReactive.sol";
import {ISystemContract} from "@reactive/interfaces/ISystemContract.sol";

/// @notice Omni reactive contract for the fixed Base Sepolia -> Lasna -> Unichain Sepolia demo route.
contract ReactiveGuard is AbstractReactive {
    error InvalidConfiguration();
    error InvalidRoute(uint256 originChainId, uint256 destinationChainId);
    error AlreadyConfigured();
    error NotOwner();
    error UnknownCallbackEvent(bytes32 eventId);
    error CallbackRetryLimitReached(bytes32 eventId);

    uint256 public constant ORIGIN_CHAIN_ID = 84_532;
    uint256 public constant DESTINATION_CHAIN_ID = 1_301;
    uint64 public constant MIN_CALLBACK_GAS_LIMIT = 100_000;
    uint64 public constant MAX_CALLBACK_GAS_LIMIT = 1_000_000;
    uint8 public constant MAX_CALLBACK_ATTEMPTS = 3; // Initial request plus at most two owner-triggered retries.

    uint256 public immutable originChainId;
    address public immutable originController;
    uint256 public immutable destinationChainId;
    uint256 public immutable riskThresholdBps;
    address public immutable owner;

    uint64 public callbackGasLimit;
    address public protectionVault;
    mapping(bytes32 eventId => bool processed) public processedOriginEvents;
    mapping(bytes32 eventId => uint8 attempts) public callbackAttempts;

    struct CallbackIntent {
        uint256 vaultId;
        uint256 positionId;
        uint256 healthFactorBps;
        bool exists;
    }
    mapping(bytes32 eventId => CallbackIntent) public callbackIntents;

    uint256 private constant RISK_EVENT_TOPIC =
        uint256(keccak256("RiskThresholdCrossed(uint256,uint256,uint256,uint256)"));

    event ProtectionVaultConfigured(address indexed protectionVault);
    event CallbackGasLimitUpdated(uint64 previousLimit, uint64 newLimit);
    event CallbackRequestFailed(bytes32 indexed eventId, uint8 attempt, bytes reason);
    event ProtectionCallbackAttempted(
        bytes32 indexed eventId,
        uint256 indexed positionId,
        uint256 indexed vaultId,
        uint256 healthFactorBps,
        uint8 attempt,
        uint64 gasLimit
    );

    constructor(
        uint256 originChainId_,
        address originController_,
        uint256 destinationChainId_,
        uint256 riskThresholdBps_,
        uint64 callbackGasLimit_
    ) {
        if (originChainId_ != ORIGIN_CHAIN_ID || destinationChainId_ != DESTINATION_CHAIN_ID) {
            revert InvalidRoute(originChainId_, destinationChainId_);
        }
        if (originController_ == address(0) || riskThresholdBps_ == 0) revert InvalidConfiguration();
        _validateCallbackGasLimit(callbackGasLimit_);

        originChainId = originChainId_;
        originController = originController_;
        destinationChainId = destinationChainId_;
        riskThresholdBps = riskThresholdBps_;
        callbackGasLimit = callbackGasLimit_;
        owner = msg.sender;
    }

    /// @notice Configures the remote destination and starts monitoring after operator-side verification.
    function configureProtectionVault(address protectionVault_) external {
        if (msg.sender != owner) revert NotOwner();
        if (protectionVault != address(0)) revert AlreadyConfigured();
        // The target lives on Unichain; Lasna cannot inspect its code or storage.
        if (protectionVault_ == address(0)) revert InvalidConfiguration();

        protectionVault = protectionVault_;
        SYSTEM.subscribe(
            originChainId, originController, RISK_EVENT_TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
        );
        emit ProtectionVaultConfigured(protectionVault_);
    }

    /// @notice Adjusts the callback gas limit after inspecting destination callback failures.
    function setCallbackGasLimit(uint64 newLimit_) external {
        if (msg.sender != owner) revert NotOwner();
        _validateCallbackGasLimit(newLimit_);
        uint64 previousLimit = callbackGasLimit;
        callbackGasLimit = newLimit_;
        emit CallbackGasLimitUpdated(previousLimit, newLimit_);
    }

    /// @notice Re-requests a failed callback. Inspect the recorded delivery result first; successful duplicates still cost fees.
    function retryCallback(bytes32 eventId_) external {
        if (msg.sender != owner) revert NotOwner();
        CallbackIntent memory intent = callbackIntents[eventId_];
        if (!processedOriginEvents[eventId_] || !intent.exists) revert UnknownCallbackEvent(eventId_);
        _requestCallback(eventId_, intent);
    }

    /// @inheritdoc IReactive
    function react(LogRecord calldata log_) external override onlySystem {
        if (
            log_.chainId != originChainId || log_.contractAddress != originController || log_.topic0 != RISK_EVENT_TOPIC
                || log_.opCode != 3 || log_.topic3 != 0 || log_.data.length != 64 || protectionVault == address(0)
        ) return;

        (uint256 healthFactorBps, uint256 emittedThresholdBps) = abi.decode(log_.data, (uint256, uint256));
        if (healthFactorBps >= riskThresholdBps || emittedThresholdBps != riskThresholdBps) return;

        bytes32 eventId = keccak256(abi.encode(log_.chainId, log_.blockHash, log_.txHash, log_.logIndex));
        if (processedOriginEvents[eventId]) return;

        processedOriginEvents[eventId] = true;
        CallbackIntent memory intent = CallbackIntent({
            vaultId: log_.topic2, positionId: log_.topic1, healthFactorBps: healthFactorBps, exists: true
        });
        callbackIntents[eventId] = intent;
        _requestCallback(eventId, intent);
    }

    function _requestCallback(bytes32 eventId_, CallbackIntent memory intent_) private {
        uint8 nextAttempt = callbackAttempts[eventId_] + 1;
        if (nextAttempt > MAX_CALLBACK_ATTEMPTS) revert CallbackRetryLimitReached(eventId_);
        callbackAttempts[eventId_] = nextAttempt;

        bytes memory payload = abi.encodeWithSignature(
            "onRiskThresholdCrossed(address,uint256,uint256,uint256,bytes32)",
            address(0),
            intent_.vaultId,
            intent_.positionId,
            intent_.healthFactorBps,
            eventId_
        );
        emit ProtectionCallbackAttempted(
            eventId_, intent_.positionId, intent_.vaultId, intent_.healthFactorBps, nextAttempt, callbackGasLimit
        );
        try SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: destinationChainId, recipient: protectionVault, gasLimit: callbackGasLimit, payload: payload
            })
        ) {
        // Delivery is asynchronous; inspect the Reactive transaction's callback record for its outcome.
        }
        catch (bytes memory reason) {
            // Preserve the intent so an owner can retry after correcting a transient/configuration issue.
            emit CallbackRequestFailed(eventId_, nextAttempt, reason);
        }
    }

    function _validateCallbackGasLimit(uint64 gasLimit_) private pure {
        if (gasLimit_ < MIN_CALLBACK_GAS_LIMIT || gasLimit_ > MAX_CALLBACK_GAS_LIMIT) {
            revert InvalidConfiguration();
        }
    }
}
