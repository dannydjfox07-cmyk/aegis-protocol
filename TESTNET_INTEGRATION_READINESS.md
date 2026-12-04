# ReactiveGuard Testnet Integration Readiness

Review date: 2026-12-01. Scope: source, Foundry configuration, dependencies, deployment documentation, official network docs and read-only RPC checks. No deployment or external transaction was performed.

## Executive assessment

Supported and code-enforced route: Base Sepolia (84532) → Reactive Lasna (5318007) → Unichain Sepolia (1301). The Unichain callback proxy code and current reserve parameters were checked by read-only RPC. Its gas reserve is 80,000 for proxy accounting plus up to 50,000 for payment settlement; therefore the 100,000 callback minimum is too low for this proxy. The project's 300,000 starting setting leaves nominally 170,000 before additional execution overhead and is a reasonable first trial, not a guarantee. A separate blocking issue was found and fixed: Lasna guard configuration previously tried to call getters and inspect code at a Unichain vault address, which cannot work cross-chain.

A documentation defect is corrected: ReactiveGuard requires the origin controller address at construction, so the Base controller deploys first. Repeatable deploy/configure scripts, read-only preflights, an environment template, and broadcast-manifest tracking are now implemented. Live delivery remains untested.

## Verified network configuration

| Role | Network | Chain ID | Endpoint/configuration | Verification |
|---|---|---:|---|---|
| Origin | Base Sepolia | 84532 | https://sepolia.base.org; deploy DemoPositionController | Official Base documentation; read-only eth_chainId returned 84532 |
| Reactive | Reactive Lasna | 5318007 | https://lasna-rpc.rnk.dev/; system 0x8888888888888888888888888888888888888888 | Official Reactive registry; read-only system calls |
| Destination | Unichain Sepolia | 1301 | https://sepolia.unichain.org; proxy 0x775c9B990ADe401060B78D0e98684eEf8d2466C1 | Official chain docs; RPC returned chain ID 1301 and deployed proxy bytecode |

Reactive lists Base Sepolia and Unichain Sepolia as supported testnet origin/destination chains. Do not mix testnet and mainnet. Base callback proxy 0x476F44b11F5C942c58f4c8E3d0300E5710743585 is not used in this route.

## Live gas parameters

Read-only eth_call results collected 2026-12-01:

| Contract | Parameter | Value | Meaning |
|---|---|---:|---|
| Unichain Sepolia callback proxy | _extraGas() | 80,000 | Proxy accounting gas withheld |
| Unichain Sepolia callback proxy | _maxChargeGas() | 50,000 | Maximum payment-settlement reserve |
| Unichain Sepolia callback proxy | _gasPriceCoeffPer1000() | 1,100 | Fee coefficient |
| Lasna system | _extraGas() | 100,000 | Reactive execution fee surcharge |
| Lasna system | _maxChargeGas() | 50,000 | Reactive-side payment gas budget |
| Lasna system | _gasPriceCoeffPer1000() | 1,000 | Fee coefficient |

These are mutable settings; re-read them on deployment day. Unichain's first two reserves total 130,000 gas, so 100,000 cannot reach the target. Local tests measured approximately 50,696 gas around the vault target call. At 300,000, nominal headroom is 170,000 before additional call/EVM overhead. This is a starting point; inspect the first live callback result.

The callback recipient pays in destination native token (Unichain Sepolia ETH), and debt blocks delivery. After vault deployment, fund via proxy depositTo(vaultAddress). ReactiveGuard execution is charged in testnet REACT on Lasna; fund via system depositTo(guardAddress). Sending funds to the proxy/system without depositTo does not credit the target.

Reactive's published testnet faucet accepts ETH on Base Sepolia or Ethereum Sepolia and issues testnet REACT. Maximum is 5 ETH per request for up to 500 REACT; this is a cap, not a required balance. Keep Base Sepolia ETH separately for deploy and source-user calls. Unichain Sepolia ETH is available from listed testnet faucets or its Sepolia bridge route.

## Implementation/documentation consistency

| Area | Finding | Status |
|---|---|---|
| Deployment sequence | Previous architecture listed guard first although its constructor requires origin controller address. | Corrected to controller → guard → vault → configure subscription. |
| Callback gas | 300,000 was provisional without current proxy reserve values. | Architecture now records current RPC values and warns 100,000 is insufficient. |
| Thresholds | Guard checks vault threshold but cannot read source controller across chains. | Operator must compare all three riskThresholdBps getters before subscribing; Lasna cannot call the Unichain getter. |
| Planning docs | Research/selection docs are planning records and include earlier assumptions. | Current README, architecture and this report are implementation truth. |
| Deployment tooling | Separate Foundry deploy/configure scripts, read-only wallet and full-contract preflights, .env.example, and a broadcast-manifest updater now exist. | Implemented in script/, deployments/testnet.json and README.md; no broadcast was performed. |
| Compiler/dependencies | Solidity 0.8.29 and foundry.lock commits match current source/imports. | Consistent. |
| Event/payload | Indexed IDs, two event-data words, injected sender slot, and Omni APIs align. | Consistent locally; live route untested. |

## Forge lint warnings

Both warnings are reentrancy-events heuristics about logs after calls to the canonical Reactive system contract.

- configureProtectionVault sets one-time vault state before SYSTEM.subscribe and emits ProtectionVaultConfigured after subscription succeeds. The target is the pinned System contract, not user-controlled. Revert rolls back the full transaction and logs atomically.
- _requestCallback writes attempt count and intent before requestCallbackV_1_0, and emits ProtectionCallbackAttempted before the call. CallbackRequestFailed follows only a caught synchronous revert so it can report failure. Only System can enter react, and only owner can retry; destination delivery is asynchronous.

Conclusion: generic log-ordering warnings are real, but no exploitable state-reentrancy path is indicated under the canonical System trust model and current effects-before-call order. Keeping the error event after the call is necessary. No architecture or contract change is recommended. Reassess if System address/trust assumptions change.

## Slither

Slither 0.11.6 installed into temporary /tmp/reactive-slither-review and ran with:

slither . --compile-force-framework foundry --exclude-dependencies

On the current source it analyzed 11 contracts and returned exit code 1 because it reports three findings: the same two reentrancy-events warnings and mixed exact 0.8.29 app pragma with upstream library ^0.8.29. The pragma warning is expected from the pinned upstream library. No high/critical app detector was reported. Including dependencies also reports arbitrary-send-eth and low-level-calls in pinned upstream AbstractPayer._pay, not project-owned transfer logic. forge lint has exactly the two warnings above. After correcting the cross-chain configuration check, the full suite passed 28 tests; forge fmt --check is also required before any deployment.

## Testnet deployment checklist

### Wallets and account handling

- Use a testnet-only Foundry keystore account for deploys and ReactiveGuard owner operations. One EOA can be reused across chains if separately funded.
- Use a second test-user account to exercise the permissionless demo controller and vault.
- Use Foundry --account alias or another local signer. Do not store private keys in .env, shell history, source control, browser configuration, or this report. Never use a mainnet-funded key.

### Required balances

- Base Sepolia: ETH for controller deploy and source transactions; additional ETH only if using the REACT faucet.
- Lasna: testnet REACT for guard deploy, subscription/configuration, and reactive execution reserves.
- Unichain Sepolia: ETH for vault deploy, callback proxy reserves and user/owner transactions.
- No fixed protocol minimum verified. Budget using live fees and expected calls; check balances, debt(address) and reserves(address) before/after.

### Non-secret configuration

Keep these in ignored local .env or deployment manifest. Put signing material only in local keystore:

- BASE_SEPOLIA_RPC_URL=https://sepolia.base.org or trusted provider
- REACTIVE_RPC_URL=https://lasna-rpc.rnk.dev/
- UNICHAIN_SEPOLIA_RPC_URL=https://sepolia.unichain.org or trusted provider
- BASE_SEPOLIA_CHAIN_ID=84532; REACTIVE_CHAIN_ID=5318007; UNICHAIN_SEPOLIA_CHAIN_ID=1301
- REACTIVE_SYSTEM_ADDRESS=0x8888888888888888888888888888888888888888
- UNICHAIN_CALLBACK_PROXY_ADDRESS=0x775c9B990ADe401060B78D0e98684eEf8d2466C1
- RISK_THRESHOLD_BPS=12000 (demo; all three contracts must match)
- CALLBACK_GAS_LIMIT=300000 (trial; recalibrate against fresh reserves)
- Record outputs: ORIGIN_CONTROLLER_ADDRESS, REACTIVE_GUARD_ADDRESS, PROTECTION_VAULT_ADDRESS, DEPLOYER_ADDRESS
- Optional Sourcify verification settings; no secret unless a provider requires it

### Ordered deployment and verification

1. Before broadcast, run forge build, forge test, forge fmt --check and Slither. Record git commit, compiler, dependency revisions and constructor arguments.
2. Query eth_chainId on all RPCs; require 84532, 5318007, 1301. Check code at Lasna system and destination proxy.
3. Re-read Unichain proxy and Lasna System _extraGas(), _maxChargeGas() and _gasPriceCoeffPer1000(). Confirm selected callback gas covers reserve deductions, target gas and margin.
4. Deploy DemoPositionController on Base Sepolia with chosen threshold. Confirm receipt, code and riskThresholdBps().
5. Deploy ReactiveGuard on Lasna with Base chain ID, exact controller address, destination 1301, same threshold and chosen gas. Confirm getters and owner; no subscription exists yet.
6. Fund guard through Lasna SYSTEM depositTo(guardAddress) in testnet REACT. Check reserves(guardAddress), debt(guardAddress)==0 and active status in Reactscan.
7. Deploy ProtectionVault on Unichain Sepolia with canonical proxy, guard address and threshold. Confirm code, _SERVICE_PROVIDER(), _CALLBACK_SENDER() and riskThresholdBps().
8. Fund callback reserves with Unichain ETH via proxy depositTo(vaultAddress). Check reserves(vaultAddress) and debt(vaultAddress)==0.
9. As ReactiveGuard owner, call configureProtectionVault(vaultAddress) on Lasna. Confirm event, stored vault, and active subscription matching Base chain, source emitter and event topic. Compare all three thresholds. Trigger no risk event before this passes.
10. Create one healthy source position. Confirm IDs and starting health factor.
11. Trigger one healthy-to-below-threshold update. Verify source event topics/data. Find origin transaction in Reactscan; confirm react succeeded and requested destination, recipient, gas.
12. Follow callback to destination inclusion/result. Confirm successful Unichain receipt, ProtectionTriggered, protectionActive(vaultId)==true, and borrow/withdraw revert. Confirm another vault remains usable.
13. Check Reactive/callback debt and reserves. Record gas, fee, result and elapsed time for demo evidence.
14. Test one negative (healthy/non-crossing) update and ensure no callback. Do not intentionally create live out-of-gas/auth failures in first run.
15. On failure inspect Reactscan and getCallbacks before retry. Check destination error/debt/reserves; top up or raise gas as indicated, then use owner-only retryCallback within three total attempts.

## Go/no-go gates

- Base-first order and constructor arguments reviewed.
- Deployment addresses, chain IDs and bytecode confirmed.
- Three thresholds match; guard owner signer available.
- Fresh proxy reserves read; callback gas provides target margin.
- Guard/vault adequately funded, zero debt, active service and subscription.
- Callback sender and service provider getters exactly match guard/proxy.
- One healthy position and destination protection action demonstrated.
- Testnet accounts/RPCs selected; no secrets in repo or mainnet transaction path.
- Team explicitly authorizes live deployment/funding/test transactions. This report does not authorize them.

## Current blockers

1. Environment values and actual public RPC endpoint availability still need to be selected and confirmed.
2. Testnet balances and callback reserve funding have not been confirmed; nonzero operator floors must be chosen.
3. Contracts are not deployed; the read-only full preflight therefore cannot yet validate populated addresses or live state.
4. Threshold and callback sender/provider values still require cross-chain verification before subscription activation.
5. Subscription activation and successful end-to-end callback remain untested on live testnets.

## References

- Reactive Origins & Destinations: https://dev.reactive.network/origins-and-destinations
- Reactive Economy & System Interactions: https://dev.reactive.network/economy
- Reactive Callback Contracts: https://dev.reactive.network/callback-contracts
- Reactive Debugging: https://dev.reactive.network/debugging
- Reactive Reactscan: https://dev.reactive.network/reactscan
- Unichain Network Information: https://developers.uniswap.org/docs/unichain/technical-information/network-information
- Unichain Testnet Faucets: https://developers.uniswap.org/docs/unichain/tools/faucets
- Base eth_chainId: https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_chainId





## Deployment tooling completion update (2026-12-01)

Deployment tooling has now been added; the earlier blocker claiming scripts and an environment template were missing is superseded. The repository contains network-specific deployment scripts, a Lasna subscription configuration script, read-only wallet and deployed-contract preflights, an artifact-to-manifest helper, `.env.example`, and a deployment workflow in README.md. The current contracts have not been deployed and the preflights have not been run against populated live deployments.

Validation performed locally:

- `forge build`: passed with Solidity 0.8.29.
- `forge test -vv`: 34 passed, 0 failed.
- `forge fmt --check`: passed.
- `python3 script/test_sync_deployments.py`: 3 passed.
- `forge lint`: completed with two `reentrancy-events` warnings on ReactiveGuard (the configuration subscription and caught callback-request failure events occur after external calls; state and access protections remain as reviewed).
- Slither 0.11.6 against application contracts: 3 findings, consisting of those same two event-order findings and mixed strict (`0.8.29`) vs compatible (`^0.8.29`) pragma declarations in upstream Reactive library contracts. No deployment scripts were included in that Slither invocation.

A cross-chain constructor correction was also made: ProtectionVault no longer requires local bytecode at the supplied ReactiveGuard address, because that guard is deployed on Lasna and its address has no code on Unichain. The vault still rejects a zero guard and pins the callback proxy. A regression test covers the remote-address/no-local-code case. This corrects an invalid same-chain assumption; it does not alter route or callback architecture.

Remaining readiness blockers are actual public RPC endpoint availability, operator-chosen nonzero wallet and callback reserve floors, funded testnet accounts, three deployed addresses, successful read-only preflight against those addresses, manual threshold/sender/provider confirmation, subscription activation, and a successful live end-to-end callback. No transaction was broadcast and no balance is assumed.