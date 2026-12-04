// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Script} from "forge-std/Script.sol";
import {IPayable} from "@reactive/interfaces/IPayable.sol";
import {ProtectionVault} from "../src/ProtectionVault.sol";
import {DeploymentChecks} from "./DeploymentChecks.sol";

contract DeployProtectionVault is Script {
    uint256 internal constant UNICHAIN_SEPOLIA_CHAIN_ID = 1_301;
    address internal constant EXPECTED_CALLBACK_PROXY = 0x775c9B990ADe401060B78D0e98684eEf8d2466C1;

    function run() external returns (ProtectionVault vault) {
        DeploymentChecks.requireChain(block.chainid, UNICHAIN_SEPOLIA_CHAIN_ID);
        address configuredProxy = vm.envAddress("UNICHAIN_CALLBACK_PROXY_ADDRESS");
        require(configuredProxy == EXPECTED_CALLBACK_PROXY, "unexpected callback proxy");
        DeploymentChecks.requireCode(configuredProxy);

        address guard = vm.envAddress("REACTIVE_GUARD_ADDRESS");
        require(guard != address(0), "ReactiveGuard address required");
        uint256 threshold = vm.envOr("RISK_THRESHOLD_BPS", uint256(12_000));

        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        uint256 minimumBalance = vm.envUint("MIN_UNICHAIN_SEPOLIA_WALLET_BALANCE_WEI");
        DeploymentChecks.requirePositiveBalanceFloor(minimumBalance);
        require(deployer.balance >= minimumBalance, "deployer balance below floor");
        vm.startBroadcast(deployer);
        vault = new ProtectionVault(IPayable(payable(configuredProxy)), guard, threshold);
        vm.stopBroadcast();
    }
}
