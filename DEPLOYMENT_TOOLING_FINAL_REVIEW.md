# ReactiveGuard Deployment Tooling — Adversarial Review

Review date: 2026-12-01 (Asia/Bangkok)

Scope: Foundry deploy/configure scripts, environment configuration, chain/RPC checks, manifest handling, read-only preflights, dependency ordering and network funding. No contracts were deployed, no transaction was broadcast, no subscription was activated, and no key material was accessed.

## Verdict

**NO-GO for deployment today.** The tooling and route pass local review, but environment values and wallet balances are unset, contracts are not deployed, funding is not established, and the full deployed-contract preflight plus live subscription check have not been completed. This is a readiness gate, not an architecture blocker. Proceed only after the checklist below passes.

## Prioritized findings

### Blockers before first deployment

1. **Wallets and balances are unconfirmed.** `.env.example` intentionally leaves deployer addresses and balance floors empty. Confirm the Foundry keystore account's derived address matches `DEPLOYER_ADDRESS`; fund that wallet on each required network. Scripts do not prove that the command-line `--account` matches the configured address. A mismatch should fail signing, but the operator must check it before broadcast.
2. **RPC values and live gas conditions need a fresh check.** The three current public RPCs responded with chain IDs Base Sepolia `84532`, Lasna `5318007`, and Unichain Sepolia `1301`; their rate limits and fee parameters can change. The preflight scripts check chain IDs and required code, but have not been run with final environment values and funded wallets.
3. **Funding must precede a successful demo.** Deploying the ReactiveGuard does not fund it; deploying the vault does not fund callback execution. Use the Lasna system contract and Unichain callback proxy `depositTo(address)` mechanisms, and confirm reserves and zero debt.
4. **Cross-chain values require an explicit operator gate.** Lasna cannot read the destination vault's Unichain bytecode or storage. Run `PreflightTestnet` against all three deployed contracts, then verify callback proxy, injected ReactiveGuard sender and all three risk thresholds independently before configuring the subscription.
5. **Subscription activation is not validated by the current preflight.** `PreflightTestnet` intentionally accepts an unconfigured guard or the expected configured vault, allowing it to run before activation. After configuration, independently confirm the matching active filter in Reactscan or `rnk_getFilters`; no live subscription has been tested.

### Warnings and disposition

- **Manifest overwrite risk — fixed in this review.** Previously, syncing a later deployment silently replaced the prior manifest record. The updater now stores the latest record and appends superseded deployment/configuration records to history. Re-syncing the same transaction is idempotent. It rejects ambiguous multiple CREATEs and verifies artifact chain IDs. Tests cover prior-record preservation and idempotent repeat sync.
- **Balance floors are operator inputs, not estimates.** The deploy scripts compare balance to a configured floor; they do not calculate expected total deployment gas. `PreflightWallets` rejects zero floors, but an operator can bypass that script. The funding amounts below are explicit estimates with conservative operational recommendations.
- **Subscription/configuration script depends on the prescribed preflight.** It validates operator-supplied destination confirmations, guard ownership, threshold equality and unconfigured state, but cannot prove the remote vault values from Lasna. Do not treat successful simulation of `ConfigureReactiveGuard` as proof of destination readiness.
- **Preflight doesn't prove delivery economics or service health.** It checks configured reserves against operator-selected floors, proxy overhead and callback gas headroom. It cannot guarantee future gas prices, validator delivery, or that the selected reserve will last for the planned demo.
- **Public RPCs may throttle.** Base and Unichain document their public RPCs as rate-limited/not for production. Use a stable provider if the public endpoints fail during preflight or submission.
- **Static analysis warnings remain.** `forge lint` reports two `reentrancy-events` warnings in `ReactiveGuard`; Slither also reports the same findings and an exact-vs-compatible pragma mix involving upstream Reactive library files. The state guards are written before the external operations; these are event-order/pragma findings, not proof of a state-reentrancy exploit.

## Script-by-script review

| Script | Checks and behavior | Adversarial assessment |
|---|---|---|
| `DeployDemoPositionController.s.sol` | Requires Base Sepolia chain ID; positive threshold; deployer balance floor; deploys controller with `RISK_THRESHOLD_BPS`. | Correct origin deployment and constructor argument. It cannot prove later Guard/Vault thresholds; full preflight does. Zero floor is not explicitly rejected in this script, so always run `PreflightWallets` first. |
| `DeployReactiveGuard.s.sol` | Requires Lasna chain ID; nonzero Base controller address; fixed Base→Unichain chain route; threshold and callback gas; deployer balance floor. | Correct route and order after source controller. Cannot inspect source code on Base from Lasna; the later Base fork preflight must verify controller bytecode and address. Gas is initialized to 300,000. |
| `DeployProtectionVault.s.sol` | Requires Unichain Sepolia; exact callback proxy plus proxy bytecode; nonzero Lasna guard address; threshold; deployer floor. | Correct destination-side proxy and remote sender handling. Does not/should not require local code for the Lasna guard. Lasna address correctness is confirmed through the post-deployment preflight. |
| `ConfigureReactiveGuard.s.sol` | Requires Lasna, deployed guard code, owner signer, balance floor, guard unconfigured, fixed proxy confirmation, sender confirmation equal to guard, matching origin/guard/destination thresholds; then calls one-time configuration. | Fail-closed for missing/incorrect confirmation values, but confirmations are operator-supplied and not proof of remote state. Run `PreflightTestnet` immediately before this script. This script is the irreversible subscription activation transaction and was not run. |

The route constants are fixed to Base Sepolia → Reactive Lasna → Unichain Sepolia. Official Reactive docs list each as supported and specify the Unichain Sepolia callback proxy used by the scripts. Base Sepolia is only the event origin, so no Base callback proxy is required.

## Environment and manifest review

- All `vm.env*` variables referenced by Solidity scripts exist in `.env.example` (no missing variables). `FOUNDRY_KEYSTORE_ACCOUNT` is used by the README command line rather than Solidity, so it is expected to appear unused in a Solidity-only scan.
- No private key or mnemonic variable is present. Keep signing material in Foundry's local keystore, outside `.env` and source control.
- RPC values exist both in `.env.example` and `[rpc_endpoints]` in `foundry.toml`; the scripts use `.env` RPC strings for multi-fork checks and CLI `--rpc-url`. Keep the duplicate endpoint values synchronized.
- The updater reads Foundry `broadcast/.../run-latest.json` artifacts only after actual broadcasts. It does not sign, broadcast, or copy raw transaction/signing fields. The latest record remains the default deployment; prior records are retained in `deploymentHistory` and `configurationHistory`.
- The script checks expected chain ID and exactly one target creation record. Actual broadcast artifacts were unavailable in this review, so their produced schema could not be validated against a real deployment artifact. Synthetic tests cover the expected fields and hex/decimal chain IDs.

## Read-only preflight coverage

`PreflightWallets.s.sol` verifies the three forked RPC chain IDs, a configured Lasna system address/code, exact Unichain callback proxy and code, live callback overhead parameters, 300,000 callback gas headroom, and user-set nonzero balance floors. It prints current wallet balances and live fee reserve parameters. It does not check deployer keystore identity, deployed app contracts, subscription state, or user-set reserve floors (those are later checks).

`PreflightTestnet.s.sol` checks source, guard, vault and system/proxy bytecode on the correct chain forks; the fixed route; guard owner/controller; matching source, guard and vault thresholds; vault provider/sender; gas headroom; debt-free status; and nonzero operator-set guard/vault reserve floors. It permits the guard's destination to be zero or the selected vault so it can run either before or after configuration. It does not query subscription activation state; verify that separately after the activation transaction.

## Funding estimates

Read-only RPC sampling on 2026-12-01 returned gas prices of Base Sepolia `6,000,000 wei` (0.006 gwei), Lasna `100,000,000,000 wei` (100 gwei), and Unichain Sepolia `1,500,000 wei` (0.0015 gwei). Reactive system values were `_extraGas=100,000`, `_maxChargeGas=50,000`, coefficient `1000`; Unichain proxy values were `_extraGas=80,000`, `_maxChargeGas=50,000`, coefficient `1100`. These are a snapshot, not a forward guarantee.

Foundry local gas reporting (Solidity 0.8.29, optimizer 200) measured deployment execution costs of 260,504 gas for the controller, 1,010,478 for ReactiveGuard, and 501,562 for ProtectionVault. Adding an estimated one-time Lasna subscription transaction (~187,000 gas from the local test trace) gives about 1.22 million Lasna wallet gas units before transaction intrinsic gas and price volatility. Gas schedules and estimates can differ on each live chain, so simulate and read actual fee data before broadcasting.

| Network / token | Gas-only estimate at sampled price | Minimum operational wallet balance | Recommended wallet balance | Separate contract execution reserve |
|---|---:|---:|---:|---:|
| Base Sepolia ETH | Controller deployment ~0.0000016 ETH; deployment plus two demo calls remains well below 0.00001 ETH at sampled price. | 0.001 ETH, assuming a conservative up-to-1-gwei fee budget and ~2x headroom. | 0.01 ETH for deployment and demo transactions. If this wallet also sources REACT, use ~0.02 ETH to cover the faucet input for 1.5 REACT. | None for this flow. |
| Reactive Lasna REACT | Guard deploy + subscription ~0.124 REACT at sampled 100 gwei, including approximate transaction overhead. | 0.16 REACT for deploy/configuration wallet at the sampled price plus ~25% margin. Recompute if gas price rises. | 0.5 REACT in the deployer wallet. | Start with **1 REACT** deposited to the guard's system reserve for a short demo and retries. At 100 gwei, a conservative ~200,000 gas-equivalent reaction is about 0.02 REACT; monitor actual charges and top up. |
| Unichain Sepolia ETH | Vault deployment ~0.0000008 ETH at sampled price. Callback charges are separate. | 0.001 ETH in the deployer wallet, assuming up to 1-gwei gas and ~2x headroom. | 0.01 ETH in the deployer wallet. | At least **0.01 ETH** callback reserve for a small demo; **0.05 ETH** recommended for retries and fee variation. At 1 gwei, a conservative 380,000 gas-equivalent callback charge at coefficient 1.1 is ~0.000418 ETH, so 0.01 ETH covers about 20 such callbacks before other charges. |

Funding mechanism matters: use `depositTo(guard)` on the Lasna system contract in REACT and `depositTo(vault)` on the Unichain callback proxy in Unichain ETH. Do not send funds to the system/proxy without the target argument. Destination callback fees are paid by the vault's destination-chain reserve, not by the ReactiveGuard. Reactive fees are paid by the guard's REACT reserve. Reactive docs state testnet REACT is obtained by sending ETH on Base Sepolia or Ethereum Sepolia to the listed faucet; the published maximum is 5 ETH → 500 REACT. The table's 1.5 REACT total corresponds to ~0.015 Base Sepolia ETH at that stated conversion, subject to the faucet's current operation.

The `MIN_*_WEI` environment values are floors, not computed transaction limits. Set wallet floors to at least the operational minimum above, and set reserve floors to match the intended callback/event count. Re-read `_extraGas`, `_maxChargeGas`, `_gasPriceCoeffPer1000`, `eth_gasPrice`, `reserves`, and `debt` just before use.

## Precise deployment checklist

1. Confirm Foundry's account address matches `DEPLOYER_ADDRESS`; never place the key in `.env`. Use a separate testnet-only keystore account.
2. Fill public RPC URLs and every nonempty value in `.env.example`; set all wallet floors and both reserve floors to nonzero amounts. Keep `.env` local and ignored by Git.
3. Read `eth_chainId` from each RPC and verify 84532 / 5318007 / 1301. Check code at the Lasna system address and Unichain callback proxy; confirm addresses against current Reactive docs.
4. Read the three gas prices and current Lasna/proxy fee values. Estimate actual deployment/configuration costs. Confirm the wallet balances exceed the chosen floors and the separate contract reserve budgets.
5. Run `forge fmt --check`, `forge build`, and `forge test`; simulate each deploy script without `--broadcast` on its intended RPC.
6. Deploy DemoPositionController on Base Sepolia. Record its address and verify its deployed bytecode and threshold.
7. Deploy ReactiveGuard on Lasna with the exact Base controller address, threshold and 300,000 initial callback gas. Record address and constructor arguments.
8. Deploy ProtectionVault on Unichain Sepolia with the canonical proxy, exact ReactiveGuard address, and same threshold. Record address and verify `_SERVICE_PROVIDER`, `_CALLBACK_SENDER`, and threshold.
9. Deposit REACT to the guard through Lasna system `depositTo(guard)`; deposit Unichain ETH to the vault through proxy `depositTo(vault)`. Read back reserves and confirm zero debt.
10. Populate confirmed cross-chain values in `.env`. Run `PreflightTestnet` over the three RPC forks and resolve every failure. Confirm guard owner matches deployment signer and thresholds match exactly.
11. Simulate `ConfigureReactiveGuard` without `--broadcast`. After explicit human authorization for the activation transaction, broadcast once; do not activate twice.
12. Read guard destination state and verify the subscription filter is active and exact (chain 84532, source controller, `RiskThresholdCrossed` topic) in Reactscan or `rnk_getFilters`.
13. Create a healthy position, trigger one threshold crossing, and follow the source event → Lasna reaction → callback result → destination protection state. Check callback error data, debt and reserves before any retry.
14. Sync each Foundry broadcast artifact into the manifest. Confirm latest records and retained history; verify constructor arguments and hashes against explorers.

## Verified facts and unverified assumptions

Verified by official docs/current RPC read-only checks: supported chain IDs and route; Lasna system and Unichain proxy addresses; public RPC chain IDs; system/proxy bytecode present; sampled gas-price and proxy overhead getters; Reactive `depositTo` on the system and destination proxy funding pattern; destination callback gas deductions and fee formulas. References: [Reactive origins and destinations](https://dev.reactive.network/origins-and-destinations), [Reactive economy](https://dev.reactive.network/economy), [Reactive debugging and faucet guidance](https://dev.reactive.network/debugging), [Unichain Sepolia network data](https://developers.uniswap.org/docs/unichain/technical-information/network-information), and [Base Sepolia network data](https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_chainId).

Not verified: availability of the team's final RPC provider, keystore/account identity, wallet balances, faucet success, deployed broadcast artifact schema, future gas prices, sufficient funding over the actual demo duration, Lasna subscription activation, validator delivery, or end-to-end callback success. No external transactions were made.

## Validation results

- `forge fmt --check`: passed.
- `forge build`: passed with Solidity 0.8.29.
- `forge test -vv`: 34 passed, 0 failed.
- `python3 script/test_sync_deployments.py`: 5 passed, 0 failed.
- Environment scan: no Solidity `vm.env*` variables missing from `.env.example`; the keystore account variable is intentionally consumed by the README's CLI argument.
- `forge lint`: two `reentrancy-events` warnings in `ReactiveGuard`.
- Slither 0.11.6 (application contracts): three findings—the two event-order warnings and mixed strict/compatible pragma styles from upstream dependencies. Slither exits nonzero when it reports findings.
- No deployment, broadcast, subscription activation or private-key operation was performed.
