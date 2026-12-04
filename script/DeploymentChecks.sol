// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

library DeploymentChecks {
    error WrongChain(uint256 expected, uint256 actual);
    error MissingCode(address target);
    error AddressMismatch(address expected, address actual);
    error ZeroBalanceFloor();
    error ThresholdsDoNotMatch(uint256 origin, uint256 reactive, uint256 destination);
    error CallbackGasHasInsufficientHeadroom(uint256 configured, uint256 minimumRequired);
    error UnsupportedPreflightChain(uint256 actual);

    uint256 internal constant LOCAL_CALLBACK_TARGET_GAS = 50_696;
    uint256 internal constant CALLBACK_GAS_MARGIN = 25_000;

    function requireChain(uint256 actual_, uint256 expected_) internal pure {
        if (actual_ != expected_) revert WrongChain(expected_, actual_);
    }

    function requireCode(address target_) internal view {
        if (target_.code.length == 0) revert MissingCode(target_);
    }

    function requireAddress(address actual_, address expected_) internal pure {
        if (actual_ != expected_) revert AddressMismatch(expected_, actual_);
    }

    function requirePositiveBalanceFloor(uint256 minimum_) internal pure {
        if (minimum_ == 0) revert ZeroBalanceFloor();
    }

    function requireSupportedPreflightChain(uint256 actual_) internal pure {
        if (actual_ != 84_532 && actual_ != 5_318_007 && actual_ != 1_301) {
            revert UnsupportedPreflightChain(actual_);
        }
    }

    function requireMatchingThresholds(uint256 origin_, uint256 reactive_, uint256 destination_) internal pure {
        if (origin_ != reactive_ || reactive_ != destination_) {
            revert ThresholdsDoNotMatch(origin_, reactive_, destination_);
        }
    }

    function requireCallbackGasHeadroom(uint64 configured_, uint256 extraGas_, uint256 maxChargeGas_) internal pure {
        uint256 minimumRequired = extraGas_ + maxChargeGas_ + LOCAL_CALLBACK_TARGET_GAS + CALLBACK_GAS_MARGIN;
        if (configured_ < minimumRequired) {
            revert CallbackGasHasInsufficientHeadroom(configured_, minimumRequired);
        }
    }
}
