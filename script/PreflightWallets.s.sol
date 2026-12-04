// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Script, console2} from "forge-std/Script.sol";
import {DeploymentChecks} from "./DeploymentChecks.sol";

interface IReadOnlyFeeConfig {
    function _extraGas() external view returns (uint256);
    function _maxChargeGas() external view returns (uint256);
    function _gasPriceCoeffPer1000() external view returns (uint256);
}

contract PreflightWallets is Script {
    uint256 internal constant BASE_SEPOLIA_CHAIN_ID = 84_532;
    uint256 internal constant LASNA_CHAIN_ID = 5_318_007;
    uint256 internal constant UNICHAIN_SEPOLIA_CHAIN_ID = 1_301;
    address internal constant REACTIVE_SYSTEM = 0x8888888888888888888888888888888888888888;
    address internal constant EXPECTED_CALLBACK_PROXY = 0x775c9B990ADe401060B78D0e98684eEf8d2466C1;

    function run() external view {
        uint256 chainId = vm.getChainId();
        DeploymentChecks.requireSupportedPreflightChain(chainId);

        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(vm.envAddress("REACTIVE_SYSTEM_ADDRESS") == REACTIVE_SYSTEM, "unexpected Reactive system address");
        uint256 callbackGasLimit = vm.envOr("CALLBACK_GAS_LIMIT", uint256(300_000));
        require(callbackGasLimit <= type(uint64).max, "callback gas exceeds uint64");

        if (chainId == BASE_SEPOLIA_CHAIN_ID) {
            _checkWalletBalance(deployer, vm.envUint("MIN_BASE_SEPOLIA_WALLET_BALANCE_WEI"));
            console2.log("Base Sepolia deployer balance:", deployer.balance);
            console2.log("Read-only Base Sepolia wallet preflight passed.");
        } else if (chainId == LASNA_CHAIN_ID) {
            _checkLasna(deployer);
        } else {
            _checkUnichain(deployer, uint64(callbackGasLimit));
        }
    }

    function _checkLasna(address deployer_) private view {
        DeploymentChecks.requireCode(REACTIVE_SYSTEM);
        _checkWalletBalance(deployer_, vm.envUint("MIN_LASNA_WALLET_BALANCE_WEI"));
        IReadOnlyFeeConfig fees = IReadOnlyFeeConfig(REACTIVE_SYSTEM);
        console2.log("Lasna deployer lREACT balance:", deployer_.balance);
        console2.log("Lasna system _extraGas:", fees._extraGas());
        console2.log("Lasna system _maxChargeGas:", fees._maxChargeGas());
        console2.log("Lasna system gas coefficient:", fees._gasPriceCoeffPer1000());
        console2.log("Read-only Reactive Lasna wallet preflight passed.");
    }

    function _checkUnichain(address deployer_, uint64 callbackGasLimit_) private view {
        address proxy = vm.envAddress("UNICHAIN_CALLBACK_PROXY_ADDRESS");
        require(proxy == EXPECTED_CALLBACK_PROXY, "unexpected Unichain callback proxy");
        DeploymentChecks.requireCode(proxy);
        _checkWalletBalance(deployer_, vm.envUint("MIN_UNICHAIN_SEPOLIA_WALLET_BALANCE_WEI"));

        IReadOnlyFeeConfig fees = IReadOnlyFeeConfig(proxy);
        DeploymentChecks.requireCallbackGasHeadroom(callbackGasLimit_, fees._extraGas(), fees._maxChargeGas());
        console2.log("Unichain Sepolia deployer ETH balance:", deployer_.balance);
        console2.log("Unichain callback proxy _extraGas:", fees._extraGas());
        console2.log("Unichain callback proxy _maxChargeGas:", fees._maxChargeGas());
        console2.log("Unichain callback proxy gas coefficient:", fees._gasPriceCoeffPer1000());
        console2.log("Read-only Unichain Sepolia wallet preflight passed.");
    }

    function _checkWalletBalance(address account_, uint256 minimum_) private view {
        DeploymentChecks.requirePositiveBalanceFloor(minimum_);
        require(account_.balance >= minimum_, "deployer balance below configured floor");
    }
}
