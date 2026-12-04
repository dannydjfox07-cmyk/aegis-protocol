// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Script} from "forge-std/Script.sol";
import {DemoPositionController} from "../src/DemoPositionController.sol";
import {DeploymentChecks} from "./DeploymentChecks.sol";

contract DeployDemoPositionController is Script {
    uint256 internal constant BASE_SEPOLIA_CHAIN_ID = 84_532;

    function run() external returns (DemoPositionController controller) {
        DeploymentChecks.requireChain(block.chainid, BASE_SEPOLIA_CHAIN_ID);
        uint256 threshold = vm.envOr("RISK_THRESHOLD_BPS", uint256(12_000));
        require(threshold > 0, "threshold must be positive");

        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        uint256 minimumBalance = vm.envUint("MIN_BASE_SEPOLIA_WALLET_BALANCE_WEI");
        DeploymentChecks.requirePositiveBalanceFloor(minimumBalance);
        require(deployer.balance >= minimumBalance, "deployer balance below floor");
        vm.startBroadcast(deployer);
        controller = new DemoPositionController(threshold);
        vm.stopBroadcast();
    }
}
