// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Script} from "forge-std/Script.sol";
import {ReactiveGuard} from "../src/ReactiveGuard.sol";
import {DeploymentChecks} from "./DeploymentChecks.sol";

contract ConfigureReactiveGuard is Script {
    uint256 internal constant LASNA_CHAIN_ID = 5_318_007;
    address internal constant EXPECTED_CALLBACK_PROXY = 0x775c9B990ADe401060B78D0e98684eEf8d2466C1;
    address internal constant REACTIVE_SYSTEM = 0x8888888888888888888888888888888888888888;

    function run() external {
        DeploymentChecks.requireChain(block.chainid, LASNA_CHAIN_ID);
        DeploymentChecks.requireCode(REACTIVE_SYSTEM);
        address guardAddress = vm.envAddress("REACTIVE_GUARD_ADDRESS");
        DeploymentChecks.requireCode(guardAddress);
        ReactiveGuard guard = ReactiveGuard(payable(guardAddress));

        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(guard.owner() == deployer, "deployer is not guard owner");
        uint256 minimumBalance = vm.envUint("MIN_LASNA_WALLET_BALANCE_WEI");
        DeploymentChecks.requirePositiveBalanceFloor(minimumBalance);
        require(deployer.balance >= minimumBalance, "deployer balance below floor");
        require(guard.protectionVault() == address(0), "guard already configured");

        address vault = vm.envAddress("PROTECTION_VAULT_ADDRESS");
        address proxyConfirmation = vm.envAddress("CONFIRMED_CALLBACK_PROXY_ADDRESS");
        address senderConfirmation = vm.envAddress("CONFIRMED_DESTINATION_CALLBACK_SENDER");
        uint256 originThreshold = vm.envUint("CONFIRMED_ORIGIN_RISK_THRESHOLD_BPS");
        uint256 destinationThreshold = vm.envUint("CONFIRMED_DESTINATION_RISK_THRESHOLD_BPS");

        require(vault != address(0), "destination vault required");
        require(proxyConfirmation == EXPECTED_CALLBACK_PROXY, "confirmed proxy mismatch");
        require(senderConfirmation == guardAddress, "destination sender confirmation mismatch");
        DeploymentChecks.requireMatchingThresholds(originThreshold, guard.riskThresholdBps(), destinationThreshold);

        // These confirmations are operator-supplied reads: Lasna cannot query Unichain state.
        vm.startBroadcast(deployer);
        guard.configureProtectionVault(vault);
        vm.stopBroadcast();
    }
}
