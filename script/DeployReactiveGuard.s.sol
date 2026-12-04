// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Script} from "forge-std/Script.sol";
import {ReactiveGuard} from "../src/ReactiveGuard.sol";
import {DeploymentChecks} from "./DeploymentChecks.sol";

contract DeployReactiveGuard is Script {
    uint256 internal constant BASE_SEPOLIA_CHAIN_ID = 84_532;
    uint256 internal constant LASNA_CHAIN_ID = 5_318_007;
    uint256 internal constant UNICHAIN_SEPOLIA_CHAIN_ID = 1_301;
    uint256 internal constant INITIAL_CALLBACK_GAS = 300_000;
    address internal constant REACTIVE_SYSTEM = 0x8888888888888888888888888888888888888888;

    function run() external returns (ReactiveGuard guard) {
        DeploymentChecks.requireChain(block.chainid, LASNA_CHAIN_ID);
        DeploymentChecks.requireCode(REACTIVE_SYSTEM);
        address controller = vm.envAddress("ORIGIN_CONTROLLER_ADDRESS");
        require(controller != address(0), "origin controller required");

        uint256 threshold = vm.envOr("RISK_THRESHOLD_BPS", uint256(12_000));
        uint256 gasLimit = vm.envOr("CALLBACK_GAS_LIMIT", INITIAL_CALLBACK_GAS);
        require(gasLimit <= type(uint64).max, "callback gas exceeds uint64");

        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        uint256 minimumBalance = vm.envUint("MIN_LASNA_WALLET_BALANCE_WEI");
        DeploymentChecks.requirePositiveBalanceFloor(minimumBalance);
        require(deployer.balance >= minimumBalance, "deployer balance below floor");
        vm.startBroadcast(deployer);
        guard = new ReactiveGuard(
            BASE_SEPOLIA_CHAIN_ID, controller, UNICHAIN_SEPOLIA_CHAIN_ID, threshold, uint64(gasLimit)
        );
        vm.stopBroadcast();
    }
}
