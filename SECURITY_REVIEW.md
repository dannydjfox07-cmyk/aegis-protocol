# ReactiveGuard Second-Pass Security Review

Date: 2026-12-01
Scope: local smart contract review of the Reactive Omni implementation as of the review date. See TESTNET_INTEGRATION_READINESS.md for a follow-up correction discovered during cross-chain deployment review. No contracts were deployed and no external transactions were performed.

## Follow-up integration correction (2026-12-01)

The initial review text incorrectly stated that Lasna guard configuration read the Unichain vault code and getters. EVM calls cannot inspect state on a different chain. This was corrected in ReactiveGuard: one-time owner configuration now validates only a nonzero destination address, then subscribes. The destination vault still enforces its immutable proxy/sender authentication and threshold. Before configuring, the operator must read the Unichain vault getters and manually confirm its callback sender equals the Lasna ReactiveGuard and that all three thresholds match. Regression tests reject a zero address and configure a nonzero address with no local code to model this chain boundary.
## Executive summary

The main recovery flaw in the first implementation was that an origin event was permanently marked processed while there was no supported owner retry path for asynchronous delivery failures. The event key still prevents duplicate reactive processing, but the stored callback intent now supports explicit, bounded retries. Destination protection is idempotent, so retries do not repeat state changes. They may still incur network fees.

The direction is enforced as Base Sepolia (84532) → Reactive Lasna (5318007) → Unichain Sepolia (1301). The minimum callback gas value is not a target execution allowance: the callback proxy retains gas for internal bookkeeping and payment. A local mock measured 50,696 gas for the target call alone. Use 300,000 as an initial testnet setting, then inspect actual proxy reserves and delivery results and tune upward if necessary. This is an estimate, not a live-network guarantee.

## Findings and disposition

| Severity | Finding | Disposition |
|---|---|---|
| High (availability) | A successful callback request followed by asynchronous destination failure was not recoverable through the original event because its processed marker blocked duplicate handling and no retry function existed. | Fixed: persist callback intent separately, keep event deduplication, expose owner-only retry, cap total attempts at three, and make destination processing idempotent. Operator must inspect callback records before retrying. |
| Medium | The configured 100,000 floor could be mistaken for target gas. Real proxy overhead means this may leave too little gas for the target. | Fixed operationally: gas is owner-adjustable from 100,000 to 1,000,000; local measured target call is ~50,696; recommended initial testnet configuration is 300,000 pending proxy reserve inspection and live test. |
| Medium | Constructor-provided chain IDs allowed an accidental reversed or unsupported route. | Fixed: constructor rejects any route other than Base Sepolia → Unichain Sepolia; source log chain and emitter are checked again in react. |
| Medium | Subscribing before the destination vault was known could consume risk events before a valid callback recipient was configured. | Fixed: no constructor subscription; owner configures and validates vault first, then exact subscription begins. |
| Medium | A wrong destination proxy or ReactiveGuard sender causes callbacks to fail; the addresses are immutable. | Fixed in destination: canonical Unichain proxy is pinned. Guard cannot inspect destination bytecode or storage across chains, so operator must verify vault sender/threshold on Unichain before enabling the Lasna subscription. |
| Low | Malformed or mismatched event records could be decoded or acted on unexpectedly. | Fixed/covered: verify chain, emitter, topic0, opcode, indexed-topic shape, exact 64-byte data, strict health-factor breach, and emitted threshold match before decoding/dispatch. |
| Low | Duplicate or replayed callback could apply protection repeatedly. | Fixed: source event key uses chain/block/tx/log index; destination tracks processed event IDs and active vault protection; duplicate transition is idempotent. |
| Informational | Source controller is a permissionless simulator and destination vault is a demonstration counter contract with no custody or lending integration. | Accepted scope: this validates the Reactive path, not production credit-risk protection. |

## Recovery behavior

`processedOriginEvents` records that the source event has been accepted and its intent persisted. It does not mean destination execution succeeded. `retryCallback(eventId)` is owner-only, requires a known stored intent, and permits at most three total requests (initial plus two retries). A synchronous `requestCallbackV_1_0` revert is caught and logged; because its attempt is counted, an operator may retry within the cap. For an asynchronous destination revert, inspect Reactive callback records using the Reactive transaction hash and destination result before retrying. The guard cannot query remote delivery state itself. A retry after a successful but unobserved callback can result in a duplicate request and additional charge; the vault prevents duplicate state effects.

Lost owner access, exhausted attempts, or incorrect immutable deployment addresses require redeployment or governance/operator intervention outside this minimal demo. The current owner is a single EOA address; production deployment should use an operationally secured multisig.

## Gas assessment

The Reactive documentation describes 100,000 as the minimum accepted callback gas setting. The destination proxy reserves `_extraGas` and `_maxChargeGas` for its own work, so that minimum is not the target method's available gas. The local test proxy measured approximately 50,696 gas around the target call for `ProtectionVault.onRiskThresholdCrossed`, including the mock's call boundary but excluding real proxy reserve overhead. Constructor default and test recommendation: 300,000. This provides roughly six times the measured target-call amount before real proxy reserves, but remains provisional. Before testnet use, read the live Unichain Sepolia proxy reserve configuration, confirm resulting target allowance, and inspect the first callback result. If delivery fails for out-of-gas, raise the mutable guard setting and explicitly retry.

The 1,000,000 maximum is this project's safety bound; it is not claimed to be a protocol-wide maximum.

## Authentication, direction, and deployment checks

- ReactiveGuard `react` inherits `onlySystem`, restricting execution to the configured Reactive system contract.
- ReactiveGuard validates exact Base Sepolia source chain and source controller, event topic/opcode/shape, and accepts only the fixed Base Sepolia → Unichain Sepolia route.
- ProtectionVault uses the official Omni `AbstractCallback` checks for both `onlyServiceProvider` (proxy caller) and `onlyCallbackSender` (injected sender address).
- ProtectionVault pins the canonical Unichain Sepolia proxy address and rejects zero guard sender or threshold.
- Guard one-time configuration accepts a nonzero destination address and subscribes. Destination bytecode, immutable callback sender, and threshold are verified by the deployment operator through Unichain RPC before configuration, because Lasna cannot read remote-chain state.
- Deployment sequence: deploy guard (not subscribed), deploy vault with guard and canonical proxy, deploy source controller with matching threshold, then call guard configuration to begin subscription. Verify all chain IDs and addresses from deployment receipts before enabling the route.

## Remaining attack surface and limitations

- Callback retry is operator-driven. There is no automatic retry, delivery oracle, or alerting service in these contracts.
- Callback fees/funding and Reactive execution reserves can be exhausted; no contract-level guarantee can force delivery while underfunded.
- A compromised guard owner can alter callback gas and spend callback fees through retries. Owner key loss blocks recovery and gas changes.
- Addresses, route and threshold are intentionally fixed after deployment. A configuration mistake generally requires redeployment.
- Before `configureProtectionVault`, no subscription exists; events in that interval are not monitored. Enable only after all three deployments and parameters are verified.
- The mock tests cannot prove current live proxy gas reserves, successful Lasna consensus delivery, callback timing, or testnet fees.
- The demo controller does not model a real lending protocol's health factor, and the destination does not protect real funds.

## Test and static-analysis results

- `forge test -vv`: 27 passed, 0 failed (including retry after async callback rejection, retry after synchronous request failure, retry cap, owner authorization, gas bounds/update, malformed event rejection, route rejection and proxy configuration checks).
- `forge lint`: completed with two `reentrancy-events` warnings in ReactiveGuard. They concern logs emitted after external calls during vault configuration and a caught callback request. The system address is the canonical Reactive system contract and the event ordering is intentional; the retry state is written before the request. Review these warnings again if external-call behavior or trust assumptions change.
- `forge fmt --check`: passed.
- Slither: not installed in the environment, so no Slither result is claimed.
- No network-backed test or deployment was performed.

## References

- [Reactive Origins & Destinations](https://dev.reactive.network/origins-and-destinations)
- [Reactive Callback Contracts](https://dev.reactive.network/callback-contracts)
- [Reactive Economy & System Interactions](https://dev.reactive.network/economy)
- [Reactive Debugging](https://dev.reactive.network/debugging)




## Deployment-tooling follow-up (2026-12-01)

Review found `ProtectionVault` required `reactiveGuard_.code.length != 0` in its constructor. Since the guard is deployed on Reactive Lasna while the vault is deployed on Unichain Sepolia, that address should not have Unichain bytecode. This would make the intended deployment fail. The check was removed; zero-address rejection, canonical callback-proxy pinning, `AbstractCallback` proxy authentication and injected sender authentication remain. The cross-chain address is confirmed in the read-only Unichain preflight after deployment. Regression test: `testProtectionVaultAcceptsRemoteReactiveGuardWithoutLocalCode`.

Validation after the correction: `forge build` passed; `forge test -vv` passed 34/34; `forge fmt --check` passed; deployment-manifest Python tests passed 3/3. `forge lint` and Slither report the two existing event-after-external-call findings in ReactiveGuard. Slither also reports mixed strict/compatible pragmas between application contracts and upstream Reactive library dependencies. These findings were reviewed: they do not represent an observed state reentrancy flaw because `configureProtectionVault` is owner-only and one-time, and `_requestCallback` records bounded retry state before the external request; the post-call event is only emitted on caught failure. They remain as visibility/ordering warnings and should be revisited if the external-call model or consumers relying on event ordering change.

No network deployment, broadcast, funding or live chain preflight was performed.