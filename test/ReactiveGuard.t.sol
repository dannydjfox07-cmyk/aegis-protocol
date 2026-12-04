// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Test, Vm} from "forge-std/Test.sol";
import {IReactive} from "@reactive/interfaces/IReactive.sol";
import {ISystemContract} from "@reactive/interfaces/ISystemContract.sol";
import {IPayable} from "@reactive/interfaces/IPayable.sol";
import {AbstractCallback} from "@reactive/base/AbstractCallback.sol";
import {AbstractPayer} from "@reactive/base/AbstractPayer.sol";
import {DemoPositionController} from "../src/DemoPositionController.sol";
import {ReactiveGuard} from "../src/ReactiveGuard.sol";
import {ProtectionVault} from "../src/ProtectionVault.sol";

contract MockReactiveSystem is ISystemContract {
    uint256 private constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;

    struct Subscription {
        uint256 chainId;
        address origin;
        uint256 topic0;
        uint256 topic1;
        uint256 topic2;
        uint256 topic3;
        bool active;
    }
    mapping(address subscriber => Subscription) private _subscriptions;
    uint256 public callbackRequests;
    bool public failCallbackRequests;
    address public lastRequester;
    ISystemContract.CallbackConfiguration_V_1_0 private _lastCallback;

    function subscribe(
        uint256 chainId_,
        address contract_,
        uint256 topic0_,
        uint256 topic1_,
        uint256 topic2_,
        uint256 topic3_
    ) external override {
        _subscriptions[msg.sender] = Subscription(chainId_, contract_, topic0_, topic1_, topic2_, topic3_, true);
    }

    function unsubscribe(uint256, address, uint256, uint256, uint256, uint256) external override {
        _subscriptions[msg.sender].active = false;
    }

    function requestCallback(CallbackVersion, bytes calldata) external pure override {
        revert("unused callback version");
    }

    function setCallbackRequestFailure(bool fail_) external {
        failCallbackRequests = fail_;
    }

    function requestCallbackV_1_0(CallbackConfiguration_V_1_0 calldata config_) external override {
        if (failCallbackRequests) revert("mock request failure");
        callbackRequests += 1;
        lastRequester = msg.sender;
        _lastCallback = config_;
    }

    function debt(address) external pure override returns (uint256) {
        return 0;
    }

    function subscriptionOf(address subscriber_) external view returns (Subscription memory) {
        return _subscriptions[subscriber_];
    }

    function lastCallback() external view returns (CallbackConfiguration_V_1_0 memory) {
        return _lastCallback;
    }

    function deliverLog(address subscriber_, IReactive.LogRecord calldata log_) external returns (bool) {
        Subscription memory sub = _subscriptions[subscriber_];
        if (!sub.active || (sub.chainId != 0 && sub.chainId != log_.chainId)) return false;
        if (sub.origin != address(0) && sub.origin != log_.contractAddress) return false;
        if (sub.topic0 != IGNORE && sub.topic0 != log_.topic0) return false;
        if (sub.topic1 != IGNORE && sub.topic1 != log_.topic1) return false;
        if (sub.topic2 != IGNORE && sub.topic2 != log_.topic2) return false;
        if (sub.topic3 != IGNORE && sub.topic3 != log_.topic3) return false;
        IReactive(payable(subscriber_)).react(log_);
        return true;
    }

    receive() external payable {}
}

contract MockCallbackProxy is IPayable {
    uint256 public lastTargetCallGasUsed;

    function debt(address) external pure override returns (uint256) {
        return 0;
    }

    /// @dev Mirrors Omni callback sender injection into the first ABI address argument.
    function deliver(address target_, address reactiveSender_, bytes calldata payload_) external {
        bytes memory payload = payload_;
        require(payload.length >= 36, "payload too short");
        assembly {
            mstore(add(payload, 36), and(reactiveSender_, 0xffffffffffffffffffffffffffffffffffffffff))
        }
        uint256 gasBeforeCall = gasleft();
        (bool ok, bytes memory result) = target_.call(payload);
        lastTargetCallGasUsed = gasBeforeCall - gasleft();
        if (!ok) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }

    receive() external payable {}
}

contract ReactiveGuardTest is Test {
    address private constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address private constant CALLBACK_PROXY = 0x775c9B990ADe401060B78D0e98684eEf8d2466C1;
    uint256 private constant BASE_SEPOLIA = 84_532;
    uint256 private constant UNICHAIN_SEPOLIA = 1_301;
    uint256 private constant THRESHOLD = 12_000;
    uint256 private constant VAULT_ID = 77;
    uint256 private constant POSITION_ID = 9;
    uint64 private constant CALLBACK_GAS = 300_000;
    uint256 private constant RISK_TOPIC = uint256(keccak256("RiskThresholdCrossed(uint256,uint256,uint256,uint256)"));

    DemoPositionController private controller;
    ReactiveGuard private guard;
    ProtectionVault private vault;
    MockReactiveSystem private system;
    MockCallbackProxy private callbackProxy;

    function setUp() public {
        MockReactiveSystem systemImplementation = new MockReactiveSystem();
        vm.etch(SYSTEM, address(systemImplementation).code);
        system = MockReactiveSystem(payable(SYSTEM));

        MockCallbackProxy callbackProxyImplementation = new MockCallbackProxy();
        vm.etch(CALLBACK_PROXY, address(callbackProxyImplementation).code);
        callbackProxy = MockCallbackProxy(payable(CALLBACK_PROXY));
        controller = new DemoPositionController(THRESHOLD);
        guard = new ReactiveGuard(BASE_SEPOLIA, address(controller), UNICHAIN_SEPOLIA, THRESHOLD, CALLBACK_GAS);
        vault = new ProtectionVault(IPayable(payable(address(callbackProxy))), address(guard), THRESHOLD);
        guard.configureProtectionVault(address(vault));
    }

    function testConfiguredGuardRegistersNarrowOriginSubscription() public view {
        MockReactiveSystem.Subscription memory sub = system.subscriptionOf(address(guard));
        assertTrue(sub.active);
        assertEq(sub.chainId, BASE_SEPOLIA);
        assertEq(sub.origin, address(controller));
        assertEq(sub.topic0, RISK_TOPIC);
        uint256 ignore = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;
        assertEq(sub.topic1, ignore);
        assertEq(sub.topic2, ignore);
        assertEq(sub.topic3, ignore);
    }

    function testRiskEventRequestsAndExecutesDestinationCallback() public {
        controller.createPosition(POSITION_ID, VAULT_ID, 20_000);
        IReactive.LogRecord memory log = _recordRiskTransition(11_500, 101, 3);

        assertTrue(system.deliverLog(address(guard), log));
        assertEq(system.callbackRequests(), 1);
        assertEq(system.lastRequester(), address(guard));

        ISystemContract.CallbackConfiguration_V_1_0 memory request = system.lastCallback();
        assertEq(request.chainId, UNICHAIN_SEPOLIA);
        assertEq(request.recipient, address(vault));
        assertEq(request.gasLimit, CALLBACK_GAS);
        assertEq(
            bytes4(request.payload),
            bytes4(keccak256("onRiskThresholdCrossed(address,uint256,uint256,uint256,bytes32)"))
        );

        callbackProxy.deliver(address(vault), address(guard), request.payload);
        assertTrue(vault.protectionActive(VAULT_ID));
        assertEq(vault.totalBorrowed(VAULT_ID), 0);
        assertEq(vault.totalWithdrawn(VAULT_ID), 0);
    }

    function testRiskEventBlocksBothVaultOperationsAfterCallback() public {
        controller.createPosition(POSITION_ID, VAULT_ID, 20_000);
        system.deliverLog(address(guard), _recordRiskTransition(11_000, 102, 1));
        ISystemContract.CallbackConfiguration_V_1_0 memory request = system.lastCallback();
        callbackProxy.deliver(address(vault), address(guard), request.payload);

        vm.expectRevert(abi.encodeWithSelector(ProtectionVault.VaultProtected.selector, VAULT_ID));
        vault.borrow(VAULT_ID, 1 ether);
        vm.expectRevert(abi.encodeWithSelector(ProtectionVault.VaultProtected.selector, VAULT_ID));
        vault.withdraw(VAULT_ID, 1 ether);
    }

    function testBorrowAndWithdrawWorkBeforeProtection() public {
        vault.borrow(VAULT_ID, 2 ether);
        vault.withdraw(VAULT_ID, 0.5 ether);
        assertEq(vault.totalBorrowed(VAULT_ID), 2 ether);
        assertEq(vault.totalWithdrawn(VAULT_ID), 0.5 ether);
    }

    function testDuplicateOriginLogRequestsOnlyOneCallback() public {
        controller.createPosition(POSITION_ID, VAULT_ID, 20_000);
        IReactive.LogRecord memory log = _recordRiskTransition(11_000, 103, 4);
        system.deliverLog(address(guard), log);
        system.deliverLog(address(guard), log);
        assertEq(system.callbackRequests(), 1);
    }

    function testHealthyOrAtThresholdEventDoesNotRequestCallback() public {
        system.deliverLog(address(guard), _makeLog(THRESHOLD + 1, 103, 1));
        system.deliverLog(address(guard), _makeLog(THRESHOLD, 104, 1));
        assertEq(system.callbackRequests(), 0);
    }

    function testMismatchedThresholdInEventIsIgnored() public {
        IReactive.LogRecord memory log = _makeLog(10_000, 106, 1);
        log.data = abi.encode(uint256(10_000), THRESHOLD + 1);
        system.deliverLog(address(guard), log);
        assertEq(system.callbackRequests(), 0);
    }

    function testMalformedDataIsIgnoredWithoutReverting() public {
        IReactive.LogRecord memory log = _makeLog(10_000, 107, 1);
        log.data = abi.encode(uint256(10_000));
        system.deliverLog(address(guard), log);
        assertEq(system.callbackRequests(), 0);
    }

    function testWrongOriginChainOrEmitterDoesNotMatchSubscription() public {
        IReactive.LogRecord memory log = _makeLog(10_000, 108, 1);
        log.chainId = UNICHAIN_SEPOLIA;
        assertFalse(system.deliverLog(address(guard), log));
        log.chainId = BASE_SEPOLIA;
        log.contractAddress = address(0xBEEF);
        assertFalse(system.deliverLog(address(guard), log));
        assertEq(system.callbackRequests(), 0);
    }

    function testWrongTopicDoesNotMatchSubscription() public {
        IReactive.LogRecord memory log = _makeLog(10_000, 109, 1);
        log.topic0 = uint256(keccak256("OtherEvent()"));
        assertFalse(system.deliverLog(address(guard), log));
        assertEq(system.callbackRequests(), 0);
    }

    function testReactRejectsDirectCallers() public {
        IReactive.LogRecord memory log = _makeLog(10_000, 110, 1);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM));
        guard.react(log);
    }

    function testProtectionVaultRejectsDirectCallsEvenWithForgedSender() public {
        vm.expectRevert(
            abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), address(callbackProxy))
        );
        vault.onRiskThresholdCrossed(address(guard), VAULT_ID, POSITION_ID, 10_000, bytes32(uint256(1)));
    }

    function testProtectionVaultRejectsUnapprovedReactiveSenderThroughProxy() public {
        bytes memory payload = abi.encodeWithSignature(
            "onRiskThresholdCrossed(address,uint256,uint256,uint256,bytes32)",
            address(0),
            VAULT_ID,
            POSITION_ID,
            uint256(10_000),
            bytes32(uint256(2))
        );
        address attacker = address(0xBAD);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, attacker, address(guard))
        );
        callbackProxy.deliver(address(vault), attacker, payload);
    }

    function testProtectionVaultIndependentlyChecksRiskThreshold() public {
        bytes memory payload = abi.encodeWithSignature(
            "onRiskThresholdCrossed(address,uint256,uint256,uint256,bytes32)",
            address(0),
            VAULT_ID,
            POSITION_ID,
            THRESHOLD,
            bytes32(uint256(3))
        );
        vm.expectRevert(abi.encodeWithSelector(ProtectionVault.RiskNotBelowThreshold.selector, THRESHOLD, THRESHOLD));
        callbackProxy.deliver(address(vault), address(guard), payload);
    }

    function testRepeatedCallbackIsIdempotent() public {
        bytes memory payload = abi.encodeWithSignature(
            "onRiskThresholdCrossed(address,uint256,uint256,uint256,bytes32)",
            address(0),
            VAULT_ID,
            POSITION_ID,
            uint256(10_000),
            bytes32(uint256(4))
        );
        callbackProxy.deliver(address(vault), address(guard), payload);
        callbackProxy.deliver(address(vault), address(guard), payload);
        assertTrue(vault.protectionActive(VAULT_ID));
        assertTrue(vault.processedRiskEvents(bytes32(uint256(4))));
    }

    function testDestinationConfigurationIsOwnerOnlyAndOneTime() public {
        vm.expectRevert(ReactiveGuard.AlreadyConfigured.selector);
        guard.configureProtectionVault(address(0xBEEF));
        vm.prank(address(0xBAD));
        vm.expectRevert(ReactiveGuard.NotOwner.selector);
        guard.configureProtectionVault(address(0xCAFE));
    }

    function testGuardRejectsUnsupportedOrSameOriginDestinationChain() public {
        vm.expectRevert(abi.encodeWithSelector(ReactiveGuard.InvalidRoute.selector, uint256(8453), UNICHAIN_SEPOLIA));
        new ReactiveGuard(8453, address(controller), UNICHAIN_SEPOLIA, THRESHOLD, CALLBACK_GAS);

        vm.expectRevert(abi.encodeWithSelector(ReactiveGuard.InvalidRoute.selector, BASE_SEPOLIA, BASE_SEPOLIA));
        new ReactiveGuard(BASE_SEPOLIA, address(controller), BASE_SEPOLIA, THRESHOLD, CALLBACK_GAS);

        vm.expectRevert(abi.encodeWithSelector(ReactiveGuard.InvalidRoute.selector, UNICHAIN_SEPOLIA, BASE_SEPOLIA));
        new ReactiveGuard(UNICHAIN_SEPOLIA, address(controller), BASE_SEPOLIA, THRESHOLD, CALLBACK_GAS);
    }

    function testControllerEmitsOnlyOnHealthyToRiskyCrossing() public {
        controller.createPosition(POSITION_ID, VAULT_ID, 20_000);
        vm.recordLogs();
        controller.updateHealthFactor(POSITION_ID, THRESHOLD);
        Vm.Log[] memory atThresholdLogs = vm.getRecordedLogs();
        assertFalse(_containsRiskEvent(atThresholdLogs));

        vm.recordLogs();
        controller.updateHealthFactor(POSITION_ID, THRESHOLD - 1);
        Vm.Log[] memory belowThresholdLogs = vm.getRecordedLogs();
        assertTrue(_containsRiskEvent(belowThresholdLogs));

        vm.recordLogs();
        controller.updateHealthFactor(POSITION_ID, THRESHOLD - 2);
        Vm.Log[] memory stillRiskyLogs = vm.getRecordedLogs();
        assertFalse(_containsRiskEvent(stillRiskyLogs));
    }

    function testControllerRequiresExistingPositionAndHealthyInitialState() public {
        vm.expectRevert(abi.encodeWithSelector(DemoPositionController.PositionNotFound.selector, POSITION_ID));
        controller.updateHealthFactor(POSITION_ID, 10_000);
        vm.expectRevert(DemoPositionController.InitialHealthFactorBelowThreshold.selector);
        controller.createPosition(POSITION_ID, VAULT_ID, THRESHOLD - 1);
    }

    function testGuardSubscribesOnlyAfterVaultIsConfigured() public {
        ReactiveGuard delayedGuard =
            new ReactiveGuard(BASE_SEPOLIA, address(controller), UNICHAIN_SEPOLIA, THRESHOLD, CALLBACK_GAS);
        assertFalse(system.subscriptionOf(address(delayedGuard)).active);

        ProtectionVault delayedVault =
            new ProtectionVault(IPayable(payable(address(callbackProxy))), address(delayedGuard), THRESHOLD);
        delayedGuard.configureProtectionVault(address(delayedVault));
        assertTrue(system.subscriptionOf(address(delayedGuard)).active);
    }

    function testRetryRecoversFailedDestinationDeliveryAndUsesUpdatedGasLimit() public {
        controller.createPosition(POSITION_ID, VAULT_ID, 20_000);
        IReactive.LogRecord memory log = _recordRiskTransition(11_500, 121, 5);
        system.deliverLog(address(guard), log);
        bytes32 eventId = _originEventId(log);
        ISystemContract.CallbackConfiguration_V_1_0 memory firstRequest = system.lastCallback();

        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, address(0xBAD), address(guard))
        );
        callbackProxy.deliver(address(vault), address(0xBAD), firstRequest.payload);
        assertTrue(guard.processedOriginEvents(eventId));
        assertFalse(vault.protectionActive(VAULT_ID));

        // Replaying the source log does not enqueue another callback. Recovery is explicit and owner-authorized.
        system.deliverLog(address(guard), log);
        assertEq(system.callbackRequests(), 1);
        vm.prank(address(0xBAD));
        vm.expectRevert(ReactiveGuard.NotOwner.selector);
        guard.retryCallback(eventId);

        guard.setCallbackGasLimit(400_000);
        guard.retryCallback(eventId);
        assertEq(system.callbackRequests(), 2);
        assertEq(guard.callbackAttempts(eventId), 2);

        ISystemContract.CallbackConfiguration_V_1_0 memory retryRequest = system.lastCallback();
        assertEq(retryRequest.gasLimit, 400_000);
        callbackProxy.deliver(address(vault), address(guard), retryRequest.payload);
        assertTrue(vault.protectionActive(VAULT_ID));
        assertTrue(vault.processedRiskEvents(eventId));

        uint256 callbackGas = callbackProxy.lastTargetCallGasUsed();
        emit log_named_uint("ProtectionVault callback target-call gas", callbackGas);
        assertLt(callbackGas, 100_000);
    }

    function testSystemRequestRevertPreservesEventForOwnerRetry() public {
        controller.createPosition(POSITION_ID, VAULT_ID, 20_000);
        IReactive.LogRecord memory log = _recordRiskTransition(11_000, 124, 7);
        bytes32 eventId = _originEventId(log);

        system.setCallbackRequestFailure(true);
        system.deliverLog(address(guard), log);
        assertTrue(guard.processedOriginEvents(eventId));
        assertEq(guard.callbackAttempts(eventId), 1);
        assertEq(system.callbackRequests(), 0);

        system.setCallbackRequestFailure(false);
        system.deliverLog(address(guard), log);
        assertEq(system.callbackRequests(), 0);
        guard.retryCallback(eventId);
        assertEq(system.callbackRequests(), 1);
        assertEq(guard.callbackAttempts(eventId), 2);
    }

    function testRetryAttemptsAreBoundedAndUnknownIdsCannotBeRetried() public {
        vm.expectRevert(abi.encodeWithSelector(ReactiveGuard.UnknownCallbackEvent.selector, bytes32(uint256(9))));
        guard.retryCallback(bytes32(uint256(9)));

        controller.createPosition(POSITION_ID, VAULT_ID, 20_000);
        IReactive.LogRecord memory log = _recordRiskTransition(11_000, 122, 6);
        system.deliverLog(address(guard), log);
        bytes32 eventId = _originEventId(log);
        guard.retryCallback(eventId);
        guard.retryCallback(eventId);
        assertEq(system.callbackRequests(), 3);
        assertEq(guard.callbackAttempts(eventId), 3);

        vm.expectRevert(abi.encodeWithSelector(ReactiveGuard.CallbackRetryLimitReached.selector, eventId));
        guard.retryCallback(eventId);
    }

    function testCallbackGasLimitOwnerAndBounds() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(ReactiveGuard.NotOwner.selector);
        guard.setCallbackGasLimit(400_000);

        uint64 minimumGas = guard.MIN_CALLBACK_GAS_LIMIT();
        uint64 maximumGas = guard.MAX_CALLBACK_GAS_LIMIT();
        vm.expectRevert(ReactiveGuard.InvalidConfiguration.selector);
        guard.setCallbackGasLimit(minimumGas - 1);
        vm.expectRevert(ReactiveGuard.InvalidConfiguration.selector);
        guard.setCallbackGasLimit(maximumGas + 1);

        guard.setCallbackGasLimit(350_000);
        assertEq(guard.callbackGasLimit(), 350_000);
    }

    function testProtectionVaultAcceptsRemoteReactiveGuardWithoutLocalCode() public {
        address remoteGuard = address(0xABCD);
        assertEq(remoteGuard.code.length, 0);

        ProtectionVault remoteVault =
            new ProtectionVault(IPayable(payable(address(callbackProxy))), remoteGuard, THRESHOLD);

        assertEq(remoteVault._CALLBACK_SENDER(), remoteGuard);
    }

    function testProtectionVaultRejectsNonCanonicalCallbackProxy() public {
        MockCallbackProxy otherProxy = new MockCallbackProxy();
        vm.expectRevert(ProtectionVault.InvalidConfiguration.selector);
        new ProtectionVault(IPayable(payable(address(otherProxy))), address(guard), THRESHOLD);
    }

    function testReactiveGuardRejectsMalformedTopicCount() public {
        IReactive.LogRecord memory log = _makeLog(10_000, 123, 1);
        log.opCode = 4;
        log.topic3 = 1;
        system.deliverLog(address(guard), log);
        assertEq(system.callbackRequests(), 0);
    }

    function _originEventId(IReactive.LogRecord memory log_) private pure returns (bytes32) {
        return keccak256(abi.encode(log_.chainId, log_.blockHash, log_.txHash, log_.logIndex));
    }

    function _recordRiskTransition(uint256 healthFactorBps_, uint256 txHash_, uint256 logIndex_)
        private
        returns (IReactive.LogRecord memory)
    {
        vm.recordLogs();
        controller.updateHealthFactor(POSITION_ID, healthFactorBps_);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (uint256(logs[i].topics[0]) == RISK_TOPIC) {
                return IReactive.LogRecord({
                    chainId: BASE_SEPOLIA,
                    contractAddress: logs[i].emitter,
                    topic0: uint256(logs[i].topics[0]),
                    topic1: uint256(logs[i].topics[1]),
                    topic2: uint256(logs[i].topics[2]),
                    topic3: 0,
                    data: logs[i].data,
                    blockNumber: block.number,
                    opCode: logs[i].topics.length,
                    blockHash: uint256(blockhash(block.number - 1)),
                    txHash: txHash_,
                    logIndex: logIndex_
                });
            }
        }
        revert("risk event not found");
    }

    function _makeLog(uint256 healthFactorBps_, uint256 txHash_, uint256 logIndex_)
        private
        view
        returns (IReactive.LogRecord memory)
    {
        return IReactive.LogRecord({
            chainId: BASE_SEPOLIA,
            contractAddress: address(controller),
            topic0: RISK_TOPIC,
            topic1: POSITION_ID,
            topic2: VAULT_ID,
            topic3: 0,
            data: abi.encode(healthFactorBps_, THRESHOLD),
            blockNumber: block.number,
            opCode: 3,
            blockHash: uint256(blockhash(block.number - 1)),
            txHash: txHash_,
            logIndex: logIndex_
        });
    }

    function _containsRiskEvent(Vm.Log[] memory logs_) private pure returns (bool) {
        for (uint256 i; i < logs_.length; ++i) {
            if (logs_[i].topics.length > 0 && uint256(logs_[i].topics[0]) == RISK_TOPIC) return true;
        }
        return false;
    }

    function testGuardRejectsZeroDestinationAddress() public {
        ReactiveGuard unconfiguredGuard =
            new ReactiveGuard(BASE_SEPOLIA, address(controller), UNICHAIN_SEPOLIA, THRESHOLD, CALLBACK_GAS);
        vm.expectRevert(ReactiveGuard.InvalidConfiguration.selector);
        unconfiguredGuard.configureProtectionVault(address(0));
        assertFalse(system.subscriptionOf(address(unconfiguredGuard)).active);
    }

    function testGuardCanConfigureRemoteVaultAddressWithoutLocalCode() public {
        ReactiveGuard remoteGuard =
            new ReactiveGuard(BASE_SEPOLIA, address(controller), UNICHAIN_SEPOLIA, THRESHOLD, CALLBACK_GAS);
        address remoteVault = address(0xBEEF);
        assertEq(remoteVault.code.length, 0);

        remoteGuard.configureProtectionVault(remoteVault);

        assertEq(remoteGuard.protectionVault(), remoteVault);
        assertTrue(system.subscriptionOf(address(remoteGuard)).active);
    }
}
