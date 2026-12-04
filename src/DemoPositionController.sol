// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

/// @notice Test-only position state that emits a cross-chain risk signal.
/// @dev Health factors use basis points: 10_000 == 1.0x.
contract DemoPositionController {
    error InvalidThreshold();
    error PositionAlreadyExists(uint256 positionId);
    error PositionNotFound(uint256 positionId);
    error InitialHealthFactorBelowThreshold();

    struct Position {
        uint256 vaultId;
        uint256 healthFactorBps;
        bool exists;
    }

    uint256 public immutable riskThresholdBps;
    mapping(uint256 positionId => Position) public positions;

    event PositionCreated(uint256 indexed positionId, uint256 indexed vaultId, uint256 healthFactorBps);
    event HealthFactorUpdated(uint256 indexed positionId, uint256 indexed vaultId, uint256 healthFactorBps);
    event RiskThresholdCrossed(
        uint256 indexed positionId, uint256 indexed vaultId, uint256 healthFactorBps, uint256 thresholdBps
    );

    constructor(uint256 riskThresholdBps_) {
        if (riskThresholdBps_ == 0) revert InvalidThreshold();
        riskThresholdBps = riskThresholdBps_;
    }

    /// @notice Creates a healthy simulated position. Permissionless by design for the demo harness.
    function createPosition(uint256 positionId_, uint256 vaultId_, uint256 initialHealthFactorBps_) external {
        if (positions[positionId_].exists) revert PositionAlreadyExists(positionId_);
        if (initialHealthFactorBps_ < riskThresholdBps) revert InitialHealthFactorBelowThreshold();

        positions[positionId_] = Position({vaultId: vaultId_, healthFactorBps: initialHealthFactorBps_, exists: true});
        emit PositionCreated(positionId_, vaultId_, initialHealthFactorBps_);
    }

    /// @notice Updates the simulated health factor and emits once on each healthy-to-risky transition.
    function updateHealthFactor(uint256 positionId_, uint256 newHealthFactorBps_) external {
        Position storage position = positions[positionId_];
        if (!position.exists) revert PositionNotFound(positionId_);

        uint256 previousHealthFactorBps = position.healthFactorBps;
        position.healthFactorBps = newHealthFactorBps_;
        emit HealthFactorUpdated(positionId_, position.vaultId, newHealthFactorBps_);

        if (previousHealthFactorBps >= riskThresholdBps && newHealthFactorBps_ < riskThresholdBps) {
            emit RiskThresholdCrossed(positionId_, position.vaultId, newHealthFactorBps_, riskThresholdBps);
        }
    }
}
