# ReactiveGuard Architecture and Testnet Configuration

## Runtime and pinned toolchain

- Target current Reactive Omni only; this project does not use legacy ReactVM patterns.
- Solidity compiler: 0.8.29, exact pragma in application contracts.
- Foundry: forge 1.10.1 was installed and used in the WSL development environment.
- Reactive contract library: Reactive-Network/reactive-lib-omni at commit 3ade0dcf1d27e67e5783ef807e73a1b9e0c0cce8.
- Test dependency: forge-std v1.16.1. Local tests mock current ISystemContract and callback-proxy behavior.

## Fixed route

| Role | Network | Chain ID | Configuration |
|---|---|---:|---|
| Origin | Base Sepolia | 84532 | DemoPositionController |
| Reactive | Reactive Lasna | 5318007 | System contract 0x8888888888888888888888888888888888888888 |
| Destination | Unichain Sepolia | 1301 | Callback proxy 0x775c9B990ADe401060B78D0e98684eEf8d2466C1; ProtectionVault |

The contract constructor accepts only Base Sepolia as origin and Unichain Sepolia as destination. The intended direction cannot be reversed through deployment parameters. Official docs list the three testnet networks as supported. Route availability is documentation-verified; an end-to-end route has not yet been tested.

Health factors are represented as basis points, with 10,000 equal to 1.0x. Threshold is a deployment parameter; local tests use 12,000 (1.2x).

## Event-to-callback flow

1. Deploy DemoPositionController on Base Sepolia and create a simulated position at or above its immutable risk threshold.
2. Updating position health factor from at/above threshold to strictly below emits RiskThresholdCrossed. Position ID and vault ID are indexed; health factor and threshold are in event data.
3. Deploy ReactiveGuard on Lasna with Base Sepolia chain ID, controller address, Unichain Sepolia destination chain ID, threshold, and callback gas limit. The constructor does not subscribe yet.
4. Deploy ProtectionVault on Unichain Sepolia with the canonical callback proxy, ReactiveGuard address, and the same threshold.
5. Call ReactiveGuard.configureProtectionVault as the guard owner. It accepts the destination address and subscribes to the exact origin chain, controller address, and event topic. Lasna cannot inspect Unichain bytecode or getters; verify the vault's callback proxy, callback sender, and threshold through Unichain reads before configuring.
6. Reactive Network calls react with the subscribed log. onlySystem authenticates the invocation. The guard checks route, emitter, topic, topic count, encoded data length, matching threshold, and strict breach condition.
7. The guard derives an event key from origin chain ID, block hash, transaction hash and log index, stores the callback intent, then requests a destination callback. Marking the origin event processed prevents duplicate initial requests; it does not erase the intent.
8. If requestCallback itself reverts, the guard catches the error and keeps the intent. If asynchronous destination delivery fails, the intent also remains. An owner can inspect the Reactive callback record and call retryCallback, at most twice after the initial request. Retries can incur fees even if the original delivery succeeded, so inspect delivery status before retrying.
9. AbstractCallback checks both the canonical destination proxy (onlyServiceProvider) and injected ReactiveGuard sender (onlyCallbackSender). ProtectionVault independently checks strict threshold breach and event replay key, then activates protection for the event's vault ID.
10. Borrow and withdraw calls for an active protected vault revert. Demo methods only update counters; no assets are held or transferred.

## Callback gas and recovery operations

Reactive's documented 100,000 callback minimum is a protocol floor, not the amount forwarded to the target. On 2026-12-01, read-only RPC calls to the Unichain Sepolia proxy returned _extraGas=80,000, _maxChargeGas=50,000, and _gasPriceCoeffPer1000=1,100. These values are proxy configuration and can change; read them again immediately before use. The current first two reserve values sum to 130,000 gas, making a 100,000 callback request insufficient for this proxy.

The local mock measured approximately 50,696 gas for the target call. The Foundry fixtures use 300,000 gas for testnet-bound examples. With the currently observed 130,000 reserved, this leaves roughly 170,000 gas before other execution overhead; this is a reasonable starting point, not a guarantee. Inspect the real callback result and increase the owner-adjustable gas limit if required. The project guardrail permits 100,000–1,000,000, but the minimum bound is not a recommendation for this destination.

Use Reactive's callback records to determine whether the destination transaction succeeded before retrying. Recovery is operator-driven; the guard cannot query asynchronous destination delivery state. The vault's per-event and per-vault idempotence makes a duplicate successful callback harmless to vault state, but not necessarily free.

## Deployment order (no deployment performed)

The ReactiveGuard constructor requires the Base Sepolia controller address, so the origin controller must be deployed first. Destination-chain getters are not callable from Lasna; verify destination parameters independently via Unichain RPC.

1. Deploy DemoPositionController on Base Sepolia. Record its address and verify its immutable riskThresholdBps.
2. Deploy ReactiveGuard on Lasna using the controller address, fixed chain IDs, the same threshold, and 300,000 initial callback gas. The constructor does not subscribe. Fund its Lasna REACT reserve through the Lasna system contract.
3. Deploy ProtectionVault on Unichain Sepolia with the canonical proxy address, ReactiveGuard address, and same threshold. Fund its callback reserve through the proxy in Unichain Sepolia ETH.
4. As the ReactiveGuard owner, call configureProtectionVault on Lasna. Verify the vault address, callback sender and threshold before this call; confirm the subscription is active afterward.
5. Create a healthy position on Base Sepolia, then trigger a healthy-to-risky threshold transition. Inspect the source event, Lasna reactive transaction, callback record, destination transaction and vault state.

No deployment or external transaction was made. On first live testing, separately verify the source controller threshold equals both destination/Reactive thresholds; the constructor cannot read the controller deployed on another chain.

## Testing boundary

Foundry tests locally simulate subscription matching, system-contract invocation, callback requests and callback-proxy sender injection. They validate contract behavior and access control, but run in one local EVM. They do not simulate chain consensus, validator delivery, fee economics, funding/debt behavior, or network timing.


## Deployment and read-only preflight tooling

Foundry scripts live in script/:

- DeployDemoPositionController.s.sol deploys the Base source controller.
- DeployReactiveGuard.s.sol deploys the Lasna guard after the source address is known.
- DeployProtectionVault.s.sol deploys the Unichain callback vault after the guard address is known.
- ConfigureReactiveGuard.s.sol validates operator-confirmed cross-chain values and performs the owner configuration that activates the Lasna subscription.
- PreflightWallets.s.sol is read-only and checks all three RPC chain IDs, required system/proxy code, live callback gas parameters, configured gas headroom, and user-defined wallet balance floors before deployment.
- PreflightTestnet.s.sol is read-only and checks deployed code, exact route, threshold equality, callback proxy/sender, zero debt, and explicit reserve floors before subscription activation.
- script/sync_deployments.py reads Foundry broadcast artifacts and records deployment addresses, chain IDs, constructor arguments and transaction hashes in deployments/testnet.json. It does not sign or broadcast transactions.

Copy .env.example to .env and keep only public endpoints, addresses, demo values, and operator-chosen minimum funding floors there. Private keys stay in a local Foundry keystore, selected with --account. Deployment commands should be simulated without --broadcast first; broadcasting remains a separately authorized action. The manifest updater only has truthful deployment data after Foundry has written a broadcast artifact.

## Cross-chain constructor invariant

ProtectionVault is deployed on Unichain Sepolia and receives the ReactiveGuard address from Reactive Lasna. The remote guard address is not expected to have bytecode on Unichain; constructor validation must not use a local `code.length` check for it. The vault rejects a zero sender address and authenticates callbacks through the canonical proxy plus the configured sender. Preflight reads the deployed vault sender and compares it with the Lasna guard address across separate RPC forks.