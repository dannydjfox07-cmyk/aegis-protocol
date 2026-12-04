// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Test} from "forge-std/Test.sol";
import {DeploymentChecks} from "../script/DeploymentChecks.sol";

contract DeploymentChecksHarness {
    function requireChain(uint256 actual_, uint256 expected_) external pure {
        DeploymentChecks.requireChain(actual_, expected_);
    }

    function requireMatchingThresholds(uint256 origin_, uint256 reactive_, uint256 destination_) external pure {
        DeploymentChecks.requireMatchingThresholds(origin_, reactive_, destination_);
    }

    function requireAddress(address actual_, address expected_) external pure {
        DeploymentChecks.requireAddress(actual_, expected_);
    }

    function requirePositiveBalanceFloor(uint256 minimum_) external pure {
        DeploymentChecks.requirePositiveBalanceFloor(minimum_);
    }

    function requireSupportedPreflightChain(uint256 actual_) external pure {
        DeploymentChecks.requireSupportedPreflightChain(actual_);
    }

    function requireCallbackGasHeadroom(uint64 configured_, uint256 extraGas_, uint256 maxChargeGas_) external pure {
        DeploymentChecks.requireCallbackGasHeadroom(configured_, extraGas_, maxChargeGas_);
    }
}

contract DeploymentChecksTest is Test {
    DeploymentChecksHarness private harness;

    function setUp() public {
        harness = new DeploymentChecksHarness();
    }

    function testExpectedChainPasses() public view {
        harness.requireChain(84_532, 84_532);
    }

    function testWrongChainIsRejected() public {
        vm.expectRevert(abi.encodeWithSelector(DeploymentChecks.WrongChain.selector, 84_532, 1));
        harness.requireChain(1, 84_532);
    }

    function testUnexpectedServiceProviderAddressIsRejected() public {
        address expected = address(0x8888);
        address actual = address(0x9999);
        vm.expectRevert(abi.encodeWithSelector(DeploymentChecks.AddressMismatch.selector, expected, actual));
        harness.requireAddress(actual, expected);
        harness.requireAddress(expected, expected);
    }

    function testZeroDeploymentBalanceFloorIsRejected() public {
        vm.expectRevert(DeploymentChecks.ZeroBalanceFloor.selector);
        harness.requirePositiveBalanceFloor(0);
        harness.requirePositiveBalanceFloor(1);
    }

    function testPreflightAcceptsOnlyTheThreeConfiguredNetworks() public view {
        harness.requireSupportedPreflightChain(84_532);
        harness.requireSupportedPreflightChain(5_318_007);
        harness.requireSupportedPreflightChain(1_301);
    }

    function testPreflightRejectsUnsupportedChain() public {
        vm.expectRevert(abi.encodeWithSelector(DeploymentChecks.UnsupportedPreflightChain.selector, 1));
        harness.requireSupportedPreflightChain(1);
    }

    function testThreeThresholdsMustMatch() public {
        harness.requireMatchingThresholds(12_000, 12_000, 12_000);
        vm.expectRevert(abi.encodeWithSelector(DeploymentChecks.ThresholdsDoNotMatch.selector, 12_000, 12_000, 11_000));
        harness.requireMatchingThresholds(12_000, 12_000, 11_000);
    }

    function testGasHeadroomAcceptsCurrent300kTrialSetting() public view {
        harness.requireCallbackGasHeadroom(300_000, 80_000, 50_000);
    }

    function testGasHeadroomRejectsThe100kProtocolFloorForCurrentProxy() public {
        vm.expectRevert(
            abi.encodeWithSelector(DeploymentChecks.CallbackGasHasInsufficientHeadroom.selector, 100_000, 205_696)
        );
        harness.requireCallbackGasHeadroom(100_000, 80_000, 50_000);
    }
}
