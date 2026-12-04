// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Script, console2} from "forge-std/Script.sol";
import {IPayable} from "@reactive/interfaces/IPayable.sol";
import {DemoPositionController} from "../src/DemoPositionController.sol";
import {ReactiveGuard} from "../src/ReactiveGuard.sol";
import {ProtectionVault} from "../src/ProtectionVault.sol";
import {DeploymentChecks} from "./DeploymentChecks.sol";

interface IDeploymentFeeConfig {
    function reserves(address account_) external view returns (uint256);
    function _extraGas() external view returns (uint256);
    function _maxChargeGas() external view returns (uint256);
    function _gasPriceCoeffPer1000() external view returns (uint256);
}

contract PreflightTestnet is Script {
    uint256 internal constant BASE_SEPOLIA_CHAIN_ID = 84_532;
    uint256 internal constant LASNA_CHAIN_ID = 5_318_007;
    uint256 internal constant UNICHAIN_SEPOLIA_CHAIN_ID = 1_301;
    address internal constant REACTIVE_SYSTEM = 0x8888888888888888888888888888888888888888;
    address internal constant EXPECTED_CALLBACK_PROXY = 0x775c9B990ADe401060B78D0e98684eEf8d2466C1;

    function run() external view {
        uint256 chainId = vm.getChainId();
        DeploymentChecks.requireSupportedPreflightChain(chainId);
        address controller = vm.envAddress("ORIGIN_CONTROLLER_ADDRESS");
        address guard = vm.envAddress("REACTIVE_GUARD_ADDRESS");
        address vault = vm.envAddress("PROTECTION_VAULT_ADDRESS");

        if (chainId == BASE_SEPOLIA_CHAIN_ID) {
            _checkOrigin(controller);
        } else if (chainId == LASNA_CHAIN_ID) {
            _checkReactive(controller, guard, vault);
        } else {
            _checkDestination(guard, vault);
        }
    }

    function _checkOrigin(address controllerAddress_) private view {
        DeploymentChecks.requireCode(controllerAddress_);
        uint256 threshold = DemoPositionController(controllerAddress_).riskThresholdBps();
        DeploymentChecks.requireMatchingThresholds(
            threshold,
            vm.envUint("CONFIRMED_ORIGIN_RISK_THRESHOLD_BPS"),
            vm.envUint("CONFIRMED_DESTINATION_RISK_THRESHOLD_BPS")
        );
        console2.log("Base Sepolia source controller:", controllerAddress_);
        console2.log("Base Sepolia risk threshold:", threshold);
        console2.log("Read-only Base Sepolia deployment preflight passed.");
    }

    function _checkReactive(address controllerAddress_, address guardAddress_, address vaultAddress_) private view {
        require(vm.envAddress("REACTIVE_SYSTEM_ADDRESS") == REACTIVE_SYSTEM, "unexpected Reactive system address");
        DeploymentChecks.requireCode(REACTIVE_SYSTEM);
        DeploymentChecks.requireCode(guardAddress_);

        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        ReactiveGuard guard = ReactiveGuard(payable(guardAddress_));
        DeploymentChecks.requireAddress(address(guard._SERVICE_PROVIDER()), REACTIVE_SYSTEM);
        require(guard.owner() == deployer, "deployer is not guard owner");
        require(guard.originChainId() == BASE_SEPOLIA_CHAIN_ID, "guard origin mismatch");
        require(guard.originController() == controllerAddress_, "guard controller mismatch");
        require(guard.destinationChainId() == UNICHAIN_SEPOLIA_CHAIN_ID, "guard destination mismatch");
        address configuredVault = guard.protectionVault();
        require(configuredVault == address(0) || configuredVault == vaultAddress_, "guard vault mismatch");

        uint256 threshold = guard.riskThresholdBps();
        uint256 confirmedOrigin = vm.envUint("CONFIRMED_ORIGIN_RISK_THRESHOLD_BPS");
        uint256 confirmedDestination = vm.envUint("CONFIRMED_DESTINATION_RISK_THRESHOLD_BPS");
        DeploymentChecks.requireMatchingThresholds(confirmedOrigin, threshold, confirmedDestination);
        require(
            vm.envAddress("CONFIRMED_DESTINATION_CALLBACK_SENDER") == guardAddress_,
            "destination callback sender confirmation mismatch"
        );

        uint256 expectedGasLimit = vm.envOr("CALLBACK_GAS_LIMIT", uint256(300_000));
        require(guard.callbackGasLimit() == expectedGasLimit, "Guard callback gas differs from configured value");

        IDeploymentFeeConfig fees = IDeploymentFeeConfig(REACTIVE_SYSTEM);
        IPayable payer = IPayable(payable(REACTIVE_SYSTEM));
        require(payer.debt(guardAddress_) == 0, "ReactiveGuard has debt");
        uint256 minimumReserve = vm.envUint("MIN_GUARD_REACT_RESERVE_WEI");
        DeploymentChecks.requirePositiveBalanceFloor(minimumReserve);
        uint256 reserve = fees.reserves(guardAddress_);
        require(reserve >= minimumReserve, "ReactiveGuard reserves below configured floor");

        console2.log("ReactiveGuard:", guardAddress_);
        console2.log("Lasna Guard lREACT reserve:", reserve);
        console2.log("Lasna system _extraGas:", fees._extraGas());
        console2.log("Lasna system _maxChargeGas:", fees._maxChargeGas());
        console2.log("Lasna system gas coefficient:", fees._gasPriceCoeffPer1000());
        console2.log("Read-only Reactive Lasna deployment preflight passed.");
    }

    function _checkDestination(address guardAddress_, address vaultAddress_) private view {
        address proxyAddress = vm.envAddress("UNICHAIN_CALLBACK_PROXY_ADDRESS");
        require(proxyAddress == EXPECTED_CALLBACK_PROXY, "unexpected Unichain callback proxy");
        require(
            vm.envAddress("CONFIRMED_CALLBACK_PROXY_ADDRESS") == proxyAddress, "callback proxy confirmation mismatch"
        );
        DeploymentChecks.requireCode(proxyAddress);
        DeploymentChecks.requireCode(vaultAddress_);

        ProtectionVault vault = ProtectionVault(payable(vaultAddress_));
        DeploymentChecks.requireAddress(address(vault._SERVICE_PROVIDER()), proxyAddress);
        DeploymentChecks.requireAddress(vault._CALLBACK_SENDER(), guardAddress_);
        uint256 originThreshold = vm.envUint("CONFIRMED_ORIGIN_RISK_THRESHOLD_BPS");
        uint256 destinationThreshold = vm.envUint("CONFIRMED_DESTINATION_RISK_THRESHOLD_BPS");
        DeploymentChecks.requireMatchingThresholds(originThreshold, destinationThreshold, vault.riskThresholdBps());
        require(
            vm.envAddress("CONFIRMED_DESTINATION_CALLBACK_SENDER") == guardAddress_,
            "destination callback sender confirmation mismatch"
        );

        IDeploymentFeeConfig fees = IDeploymentFeeConfig(proxyAddress);
        IPayable payer = IPayable(payable(proxyAddress));
        require(payer.debt(vaultAddress_) == 0, "vault has callback debt");
        uint256 minimumReserve = vm.envUint("MIN_VAULT_CALLBACK_RESERVE_WEI");
        DeploymentChecks.requirePositiveBalanceFloor(minimumReserve);
        uint256 reserve = fees.reserves(vaultAddress_);
        require(reserve >= minimumReserve, "vault reserves below configured floor");
        uint256 callbackGasLimit = vm.envOr("CALLBACK_GAS_LIMIT", uint256(300_000));
        require(callbackGasLimit <= type(uint64).max, "callback gas exceeds uint64");
        DeploymentChecks.requireCallbackGasHeadroom(uint64(callbackGasLimit), fees._extraGas(), fees._maxChargeGas());

        console2.log("Unichain proxy _extraGas:", fees._extraGas());
        console2.log("Unichain proxy _maxChargeGas:", fees._maxChargeGas());
        console2.log("Unichain proxy gas coefficient:", fees._gasPriceCoeffPer1000());
        console2.log("ProtectionVault callback ETH reserve:", reserve);
        console2.log("Callback gas limit:", callbackGasLimit);
        console2.log("Read-only Unichain Sepolia deployment preflight passed.");
    }
}
