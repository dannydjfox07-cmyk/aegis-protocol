# ReactiveGuard — Final Deployment Readiness

Review date: 2026-12-04 (Asia/Bangkok)

## Verdict: ProtectionVault deployment verified; NO-GO for subscription activation and the complete live cross-chain test

The December 3 read-only preflight confirmed the configured deployer alias, all three testnet chain IDs, wallet balance floors, Lasna system code and Unichain callback proxy/gas headroom. The user has since deployed DemoPositionController on Base Sepolia, ReactiveGuard on Lasna, and ProtectionVault on Unichain; all three deployments have been verified read-only. The complete cross-chain demo is not yet ready: `.env` still lacks `PROTECTION_VAULT_ADDRESS`, both callback reserves are empty, and the Guard destination/subscription has not been configured or verified. No deployment, broadcast, funding, wallet unlock, or subscription change was performed by the agent.

The `.env` was inspected through an allowlist of configuration names and nonsecret values only. RPC URLs were not printed. No private key, mnemonic, wallet file contents, or keystore password was read or displayed. The `deployer` keystore alias is listed in the existing Foundry keystore directory without unlocking it.

## Latest read-only preflight (2026-12-03)

- Process context: WSL Ubuntu, user `danny`, `HOME=/home/danny`, `FOUNDRY_DIR` unset; default keystore directory is `/home/danny/.foundry/keystores`. It contains the `alice` and `deployer` aliases. `FOUNDRY_KEYSTORE_ACCOUNT=deployer`; `DEPLOYER_ADDRESS` is a valid address matching the public address previously confirmed by the user. No signer was unlocked.
- RPC chain IDs: Base Sepolia `84532`, Reactive Lasna `5318007`, and Unichain Sepolia `1301` all matched. Each was queried read-only using the configured RPC endpoint.
- Deployer balances: Base Sepolia `0.01995 ETH` (configured floor `0.001 ETH`), Lasna `2.2 lREACT` (floor `0.2 lREACT`), and Unichain Sepolia `0.0125 ETH` (floor `0.001 ETH`); all configured floors pass. These floors do not guarantee transaction affordability under changed gas prices.
- Read-only `PreflightWallets` passed separately on all three configured networks. Lasna system getters: `_extraGas=100000`, `_maxChargeGas=50000`, coefficient `1000`. Unichain proxy getters: `_extraGas=80000`, `_maxChargeGas=50000`, coefficient `1100`; the configured `300000` callback gas setting passes the preflight headroom check.
- `PreflightTestnet` was attempted read-only on all three networks and correctly stopped at the unset `ORIGIN_CONTROLLER_ADDRESS`. This is expected before deployment; it does not mean the wallet/network preflight failed.
- `forge build` passed; `forge test -vv` passed all 38 tests; `forge fmt --check` passed after formatting the read-only scripts and restricting their `run()` entry points to `view`; `forge lint` completed with the two existing `reentrancy-events` warnings noted below; `python3 script/test_sync_deployments.py` passed all 5 tests. Slither is not installed in the WSL environment, so no Slither result is claimed.
- All three contract build artifacts were present. No testnet transaction or state change was sent.

## ReactiveGuard deployment #2 preflight (2026-12-04)

- `ORIGIN_CONTROLLER_ADDRESS` matches the Base Sepolia controller record in `deployments/testnet.json`; the recorded controller is on chain `84532` with constructor threshold `12000`, matching `RISK_THRESHOLD_BPS`.
- Removed one empty duplicate `ORIGIN_CONTROLLER_ADDRESS=` line from the local `.env`. The remaining assignment matches the controller record. This was required because Foundry selected the empty duplicate and the first no-broadcast script simulation failed to parse it.
- The Lasna RPC returned chain ID `5318007`; the canonical Reactive system contract `0x8888888888888888888888888888888888888888` has bytecode and matches both `.env` and `DeployReactiveGuard.s.sol`.
- Foundry lists the `deployer` keystore alias. `DEPLOYER_ADDRESS` matches the public address previously confirmed by the user. The keystore was not unlocked and no key material was accessed.
- Current Lasna wallet balance was `2.2 lREACT`, above the configured `0.2 lREACT` floor. A no-broadcast Foundry simulation estimated 1,313,621 script gas and a maximum fee of `0.262724200001313621` native testnet token at its displayed fee cap. The balance exceeds this estimate with margin; live fees may change.
- `CALLBACK_GAS_LIMIT=300000`. The deployment script's constructor arguments are `(84532, origin controller, 1301, 12000, 300000)`, matching the fixed Base Sepolia → Reactive Lasna → Unichain Sepolia route and existing controller threshold.
- The manifest updater updates only the `ReactiveGuard` entry and its history, leaving the existing controller record intact. The manifest preservation/idempotence tests passed (5/5).
- The no-broadcast simulation completed successfully. It did not deploy; its predicted address is not a deployed address and must not be recorded as one. No contract deployment or subscription activation was broadcast.

## ReactiveGuard post-deployment verification (2026-12-04)

- The Guard address in `.env` and `deployments/testnet.json` matches. The Lasna RPC returned chain ID `5318007`; deployed bytecode is present (4,305 bytes), the deployment receipt succeeded, and its contract address and sender match the manifest and configured deployer.
- The creation transaction input matches the local ReactiveGuard initcode and its five constructor arguments: origin chain `84532`, the verified Base controller, destination chain `1301`, risk threshold `12000`, callback gas `300000`.
- Live getters match: origin controller, route IDs, threshold, callback gas, owner equals configured deployer, and `_SERVICE_PROVIDER()` equals the canonical Reactive system contract. `protectionVault()` is still zero, as expected before destination configuration.
- The configured `deployer` alias is listed; it was not unlocked. Current Lasna deployer balance remains above its configured floor.
- Reactive system reserve for the Guard was zero at the time checked and Guard debt was zero. Fund the Guard reserve before activating the subscription; deployment success alone does not fund callback processing. The Vault is now deployed; its reserve status is recorded in the following audit.
- All verification was read-only; no transaction was submitted by the agent.

## Changes made during this review

1. Added a read-only preflight check that ReactiveGuard's inherited `_SERVICE_PROVIDER()` equals the canonical Lasna system contract. ReactiveGuard deployment and subscription configuration now also fail if that system address has no code. Added an address-mismatch regression test.
2. Added a positive balance-floor requirement to all three deployment scripts and the subscription configuration script. An explicit zero wallet floor now fails closed; Foundry's `PreflightWallets` already required nonzero floors.
3. The previous review's manifest correction remains: deployment/configuration history is retained when a newer broadcast artifact is synced, and syncing the same transaction again is idempotent.

No contract architecture or protocol behavior was changed.

## Prioritized findings

### Remaining before the complete cross-chain demo

1. **Continue passing both the verified Foundry account alias and public sender to broadcasts.** This preflight confirmed the `deployer` alias exists and its configured address matches the public address previously verified by the user; Solidity cannot enforce which CLI keystore alias signs.
2. **Set `PROTECTION_VAULT_ADDRESS` in `.env` to the mined address** recorded in `deployments/testnet.json`. The manifest is populated, but `.env` is currently unset.
3. **Fund the Guard's Lasna reserve and Vault's Unichain callback reserve** using each chain's provider contract. Both reserves were zero at the latest checks. Deployer wallet funds and contract reserves are separate budgets.
4. **Run the deployed-contract preflights before activation.** The Base controller, Guard and Vault have code and matching thresholds; the configured Vault address and reserve floors must be populated/funded first. The full preflight checks route, service providers, sender, fee headroom, debt and reserves.
5. **Manually confirm remote vault state and subscription activation.** Lasna cannot read Unichain vault bytecode/storage. The activation script checks operator-entered confirmations but cannot independently prove them. After activation, verify the active exact filter using Reactscan or `rnk_getFilters`.

### Warnings and limitations

- `PreflightTestnet` allows the Guard's destination to be unset or equal to the configured vault, so it can be run before activation. It does not assert that the subscription is active. The post-activation check is manual/read-only.
- `ConfigureReactiveGuard` is one-time and activates the subscription. Simulating it is not a substitute for the remote-chain preflight. Once confirmed mined, do not execute it again; the contract rejects a second configuration.
- `MIN_*_WEI` floors are checks, not gas estimators. Their values must be set from current fee conditions. Deployment can still fail if the balance exceeds an incorrectly low floor but cannot cover the actual transaction.
- Public RPCs can throttle. Retry read-only checks or switch to a reliable provider if an endpoint times out; recheck chain IDs when changing endpoints.
- Reactive retry is bounded: three attempts total (initial request plus two owner retries). A callback may have succeeded while an observer is delayed. Inspect the Reactive callback record before retrying to avoid an unnecessary billed duplicate.
- The demo controller and destination vault only simulate position/vault state; they do not custody assets or integrate with a lending protocol.

## Script and prerequisite audit

| Script | Chain / dependencies | Gate behavior |
|---|---|---|
| `DeployDemoPositionController.s.sol` | Base Sepolia; threshold from `RISK_THRESHOLD_BPS` | Chain ID, positive threshold, positive wallet floor, sufficient configured deployer balance. |
| `DeployReactiveGuard.s.sol` | Reactive Lasna; requires already-deployed Base controller address | Lasna chain ID and system-contract bytecode, nonzero origin address, route constants fixed Base Sepolia → Unichain Sepolia, threshold, callback gas range enforced by constructor, positive wallet floor and balance. The script cannot verify remote Base code; the read-only full preflight does. |
| `DeployProtectionVault.s.sol` | Unichain Sepolia; requires Lasna Guard address | Chain ID, exact callback proxy and proxy code, nonzero remote Guard address, positive wallet floor and balance. It correctly does not require local bytecode at the remote Guard address. |
| `ConfigureReactiveGuard.s.sol` | Lasna; requires deployed Guard and destination vault | Chain ID, Lasna system bytecode, Guard bytecode, owner equals configured deployer, positive wallet floor/balance, Guard unconfigured, confirmed proxy equals canonical Unichain proxy, confirmed callback sender equals Guard, and origin/Guard/destination threshold confirmation equality. Remote state remains a manual confirmation, so run `PreflightTestnet` first. |

`PreflightWallets.s.sol` is run separately against each RPC. A single Foundry process cannot switch between the Base and Unichain EVM fork types; the former multi-fork preflight reverted at `vm.createSelectFork` when switching from Base to Unichain. Each invocation now checks the current chain ID and wallet floor; the Lasna invocation checks system bytecode and current fee values, while the Unichain invocation checks proxy address/code and callback gas headroom. It does not inspect the keystore alias or check deployed app contracts.

`PreflightTestnet.s.sol` is also run separately on each RPC. Base checks source code and threshold against operator-confirmed values; Lasna checks Guard code, fixed route, owner/controller, system service provider, thresholds, configured destination consistency, callback gas value, debt and Guard reserve; Unichain checks vault/proxy code, callback provider/sender, thresholds, debt/reserve and live callback gas headroom. It allows the Guard to be configured or unconfigured as described above. It cannot verify filter activation.

The wallet preflight initially failed in a real read-only run because Foundry rejected switching an EVM instantiated for Base to the Unichain Optimism fork type. This was a tooling defect, not a chain ID or RPC failure. Both preflight scripts were changed to branch on the current RPC chain and must be invoked three times. A supported-chain regression test covers Base Sepolia, Lasna and Unichain Sepolia, and rejects unsupported IDs.

The environment scan found no Solidity `vm.env*` variable missing from `.env.example`. `FOUNDRY_KEYSTORE_ACCOUNT` is intentionally consumed by Foundry CLI commands, not Solidity. The RPC URLs are repeated in `.env.example` and `foundry.toml`; when changing a URL, update both or rely explicitly on the `.env` RPC variables as the runbook does.

Deployment dependency order is mandatory:

1. Base controller first (Guard constructor needs its address).
2. Lasna Guard second (Vault constructor needs its address).
3. Unichain Vault third (Guard's destination is configured afterward).
4. Fund both execution reserves and pass full preflight.
5. Configure Guard once to activate the subscription.

## Fee and funding assumptions

Read-only RPC calls on 2026-12-02 returned chain IDs Base Sepolia `84532`, Lasna `5318007`, Unichain Sepolia `1301`; bytecode exists at the Lasna system and Unichain callback proxy. Sampled `eth_gasPrice`: Base `6,001,947 wei` (~0.006 gwei), Lasna `100,000,000,000 wei` (100 gwei), Unichain `1,500,000 wei` (0.0015 gwei). Reactive system getters: `_extraGas=100,000`, `_maxChargeGas=50,000`, coefficient `1000`. Unichain proxy getters: `_extraGas=80,000`, `_maxChargeGas=50,000`, coefficient `1100`. Re-read these immediately before deployment/testing; they can change.

Local Foundry gas report measured constructor/deployment costs of 260,504 gas for DemoPositionController, 1,010,478 for ReactiveGuard, and 501,562 for ProtectionVault. The Lasna configure call used about 187,000 gas in local tests. Estimated Lasna deployment + configuration, including approximate transaction intrinsic gas, is about 0.124 lREACT at the sampled price. This is a local execution estimate; network execution, gas price, and fees may differ.

| Chain and wallet purpose | Estimated gas-only minimum | Operational minimum | Recommended wallet balance | Separate target contract reserve |
|---|---:|---:|---:|---:|
| Base Sepolia ETH deployer | Controller creation about 0.0000016 ETH at sampled price; deploy plus two demo calls is under 0.00001 ETH at that price. | 0.001 ETH (roughly 2x coverage for about 0.5m gas at up to 1 gwei). | 0.01 ETH for deployment and demo calls. If the same Base wallet requests 1.5 lREACT, use about 0.02 ETH total. | No Reactive execution reserve on Base for this route. |
| Reactive Lasna lREACT deployer | Guard deployment plus one subscription configuration about 0.124 lREACT at sampled 100 gwei. | 0.16 lREACT at current sampled fee assumptions; raise this if Lasna gas price rises. | 0.5 lREACT for deployer transaction fees and margin. | Start with **1 lREACT** deposited to the Guard's Lasna system reserve for a short demo/retry budget. |
| Unichain Sepolia ETH deployer | Vault creation about 0.0000008 ETH at sampled price; callback delivery is billed separately. | 0.001 ETH (roughly 2x for about 0.52m gas at up to 1 gwei). | 0.01 ETH for deployment and demo interactions. | **0.01 ETH minimum** for a small demo; **0.05 ETH recommended** for retries and fee variation. |

The 1 lREACT initial reserve is a conservative demo budget, not a protocol requirement. With the sampled 100 gwei Lasna price, 100,000 surcharge gas plus roughly 100,000 execution gas is ~0.02 lREACT per reaction; actual charged gas must be read from live transactions. Callback charges are separate and paid by the destination vault in Unichain ETH. With 300,000 requested callback gas, proxy reserves of 80,000 + 50,000 leave about 170,000 gas to the target; the local target call measured 50,696 gas, but real callback cost must be observed.

Official Reactive faucet guidance says Base Sepolia can request Lasna testnet lREACT using `request(address)` at `0x2afaFD298b23b62760711756088F75B7409f5967`, at 1 ETH → 100 lREACT, capped at 5 ETH per request. Do not use the full cap for this demo. Callback funding uses `depositTo(vault)` on the Unichain proxy, in Unichain ETH. Reactive funding uses `depositTo(guard)` on the Lasna system, in lREACT. Funding the EOA, sending to the provider without the `depositTo` target, or sending to the Reactive Guard in Unichain ETH does not create the intended fee reserves.

## Exact runbook

These are instructions for the team to execute later. They are not commands run during this review. Replace no addresses with simulated deployment addresses. Use Bash from the project root.

### 0. Set up safely

Do not overwrite `.env` or `deployments/testnet.json`. The latest review inspected allowlisted nonsecret settings; RPC values were not displayed and unrelated values were not read. Before sourcing the file, ensure it contains no private key or mnemonic. Populate only the required public values and preserve existing deployment records.

Confirm from your wallet/keystore interface that the public address for the account alias equals `DEPLOYER_ADDRESS`; do not display or paste the private key. The scripts use the same address for all network balance checks and Guard ownership. The command examples pass both `--account "$FOUNDRY_KEYSTORE_ACCOUNT"` and `--sender "$DEPLOYER_ADDRESS"` so the intended sender is explicit.

Load only after confirming the file is secret-free:

```bash
cd /home/danny/reactive-hackathon
set -a
source .env
set +a
```

Check these public chain IDs before any script:

```bash
cast chain-id --rpc-url "$BASE_SEPOLIA_RPC_URL"       # expected 84532
cast chain-id --rpc-url "$REACTIVE_RPC_URL"           # expected 5318007
cast chain-id --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL"   # expected 1301
```

Each command should print its expected numeric ID. If not, stop and correct the RPC; do not pass an overriding chain ID to force a match.

Run local checks:

```bash
forge fmt --check
forge build
forge test -vv
python3 script/test_sync_deployments.py
forge lint
```

Expected: build succeeds, Foundry suite passes, Python suite passes. `forge lint` currently emits two reviewed `reentrancy-events` warnings.

### 1. Read-only wallet/network preflight

```bash
forge script script/PreflightWallets.s.sol:PreflightWallets \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --sender "$DEPLOYER_ADDRESS"
forge script script/PreflightWallets.s.sol:PreflightWallets \
  --rpc-url "$REACTIVE_RPC_URL" --sender "$DEPLOYER_ADDRESS"
forge script script/PreflightWallets.s.sol:PreflightWallets \
  --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --sender "$DEPLOYER_ADDRESS"
```

Each invocation should print a network-specific `Read-only ... wallet preflight passed.` line, its balance and relevant fee parameters. A nonzero exit is a hard stop. These scripts do not sign or broadcast.

### 2. Deploy controller on Base Sepolia

Simulate first:

```bash
forge script script/DeployDemoPositionController.s.sol:DeployDemoPositionController \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --sender "$DEPLOYER_ADDRESS"
```

Expected: script simulation succeeds and prints a predicted CREATE address. Do not record that as deployed. Review constructor threshold and gas estimate. Only after the team chooses to broadcast:

```bash
forge script script/DeployDemoPositionController.s.sol:DeployDemoPositionController \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --sender "$DEPLOYER_ADDRESS" --broadcast
```

Expected: transaction receipt/status success and deployed contract address. Verify on Base Sepolia: `cast code` is nonempty and `riskThresholdBps()` equals `RISK_THRESHOLD_BPS`. Set the mined address in `.env` as `ORIGIN_CONTROLLER_ADDRESS`, then:

```bash
python3 script/sync_deployments.py --kind controller
```

### 3. Deploy ReactiveGuard on Lasna

Simulate:

```bash
forge script script/DeployReactiveGuard.s.sol:DeployReactiveGuard \
  --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --sender "$DEPLOYER_ADDRESS"
```

Expected: Lasna chain/system code checks pass; constructor uses origin ID `84532`, destination ID `1301`, source controller from `.env`, matching risk threshold, and callback gas default `300000`. Review simulation output. After approval, broadcast:

```bash
forge script script/DeployReactiveGuard.s.sol:DeployReactiveGuard \
  --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --sender "$DEPLOYER_ADDRESS" --broadcast
```

Verify Lasna code, owner, `_SERVICE_PROVIDER()` equals `REACTIVE_SYSTEM_ADDRESS`, origin/destination IDs and threshold. Set `REACTIVE_GUARD_ADDRESS`, then:

```bash
python3 script/sync_deployments.py --kind guard
```

### 4. Deploy ProtectionVault on Unichain Sepolia

Simulate:

```bash
forge script script/DeployProtectionVault.s.sol:DeployProtectionVault \
  --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --sender "$DEPLOYER_ADDRESS"
```

Expected: Unichain chain ID, exact proxy address and proxy code checks pass. Constructor arguments are the canonical Unichain proxy, remote Guard address and same risk threshold. After approval, broadcast:

```bash
forge script script/DeployProtectionVault.s.sol:DeployProtectionVault \
  --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --sender "$DEPLOYER_ADDRESS" --broadcast
```

Verify Unichain code, threshold, `_SERVICE_PROVIDER()` equals the canonical callback proxy, and `_CALLBACK_SENDER()` equals the Lasna Guard. Set `PROTECTION_VAULT_ADDRESS`, then:

```bash
python3 script/sync_deployments.py --kind vault
```

### 5. Fund execution reserves

First request lREACT from the official Base Sepolia faucet (the example requests 1.5 lREACT; check current faucet instructions and your planned run budget):

```bash
cast send 0x2afaFD298b23b62760711756088F75B7409f5967 \
  "request(address)" "$DEPLOYER_ADDRESS" --value 0.015ether \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --from "$DEPLOYER_ADDRESS"
```

Expected: Base Sepolia receipt success and subsequent lREACT balance increase on Lasna. Faucet issuance is not guaranteed; stop if no lREACT arrives. Then fund the **Guard reserve**, not just its wallet:

```bash
cast send "$REACTIVE_SYSTEM_ADDRESS" "depositTo(address)" "$REACTIVE_GUARD_ADDRESS" \
  --value 1ether --rpc-url "$REACTIVE_RPC_URL" \
  --account "$FOUNDRY_KEYSTORE_ACCOUNT" --from "$DEPLOYER_ADDRESS"
```

Fund the **vault callback reserve** in Unichain ETH:

```bash
cast send "$UNICHAIN_CALLBACK_PROXY_ADDRESS" "depositTo(address)" "$PROTECTION_VAULT_ADDRESS" \
  --value 0.05ether --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" \
  --account "$FOUNDRY_KEYSTORE_ACCOUNT" --from "$DEPLOYER_ADDRESS"
```

Expected: successful receipts. Use read-only calls to `reserves(address)` and `debt(address)` on the Lasna system and Unichain proxy. Both debts must be zero and reserves must meet the chosen floors. Reactive docs specify these separate funding paths; do not replace them with direct transfers.

### 6. Run full read-only deployment preflight

First read actual values:

```bash
cast call "$ORIGIN_CONTROLLER_ADDRESS" "riskThresholdBps()(uint256)" --rpc-url "$BASE_SEPOLIA_RPC_URL"
cast call "$REACTIVE_GUARD_ADDRESS" "riskThresholdBps()(uint256)" --rpc-url "$REACTIVE_RPC_URL"
cast call "$PROTECTION_VAULT_ADDRESS" "riskThresholdBps()(uint256)" --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL"
cast call "$PROTECTION_VAULT_ADDRESS" "_CALLBACK_SENDER()(address)" --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL"
cast call "$PROTECTION_VAULT_ADDRESS" "_SERVICE_PROVIDER()(address)" --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL"
```

Populate the `CONFIRMED_*` fields with those observations and the canonical proxy. Then run:

```bash
forge script script/PreflightTestnet.s.sol:PreflightTestnet \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --sender "$DEPLOYER_ADDRESS"
forge script script/PreflightTestnet.s.sol:PreflightTestnet \
  --rpc-url "$REACTIVE_RPC_URL" --sender "$DEPLOYER_ADDRESS"
forge script script/PreflightTestnet.s.sol:PreflightTestnet \
  --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --sender "$DEPLOYER_ADDRESS"
```

Each invocation should print the network-specific read-only deployment preflight success line. Stop on any mismatch. Together these three invocations are the automated gate immediately before subscription activation.

### 7. Activate the subscription once

Simulate first:

```bash
forge script script/ConfigureReactiveGuard.s.sol:ConfigureReactiveGuard \
  --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --sender "$DEPLOYER_ADDRESS"
```

Expected: simulation succeeds; Guard is currently unconfigured, owner matches, and confirmed proxy/sender/threshold values pass. This does not activate the subscription. After explicit team approval for this one-time transaction:

```bash
forge script script/ConfigureReactiveGuard.s.sol:ConfigureReactiveGuard \
  --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --sender "$DEPLOYER_ADDRESS" --broadcast
```

Expected: successful Lasna receipt and `ProtectionVaultConfigured` event. Immediately check:

```bash
cast call "$REACTIVE_GUARD_ADDRESS" "protectionVault()(address)" --rpc-url "$REACTIVE_RPC_URL"
cast rpc rnk_getFilters --rpc-url "$REACTIVE_RPC_URL"
```

Confirm a filter config for this Guard is active and has origin chain `84532`, source controller address, and topic0 equal to:

```bash
cast keccak "RiskThresholdCrossed(uint256,uint256,uint256,uint256)"
```

Then sync configuration metadata:

```bash
python3 script/sync_deployments.py --kind configure
```

### 8. End-to-end cross-chain demo

Choose unused IDs, for example position `7001`, vault `9001`. Threshold is expected to be `12000` bps. First create a healthy position:

```bash
cast send "$ORIGIN_CONTROLLER_ADDRESS" \
  "createPosition(uint256,uint256,uint256)" 7001 9001 15000 \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --from "$DEPLOYER_ADDRESS"
```

Expected: receipt success and `PositionCreated`. Then cross below threshold:

```bash
cast send "$ORIGIN_CONTROLLER_ADDRESS" \
  "updateHealthFactor(uint256,uint256)" 7001 11000 \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --from "$DEPLOYER_ADDRESS"
```

Expected on Base: `HealthFactorUpdated` and `RiskThresholdCrossed(positionId=7001,vaultId=9001,healthFactorBps=11000,thresholdBps=12000)`.

Follow the Base transaction in Reactscan or the Reactive explorer. Confirm the subscribed event caused a successful Lasna reactive execution and that it requested a callback to the Unichain vault with gas limit `300000`. Check the Reactive transaction's callback record:

```bash
cast call "$REACTIVE_SYSTEM_ADDRESS" \
  "getCallbacks(uint256)((uint256,address,uint256,uint256,uint256,bytes)[])" \
  "$REACTIVE_TX_HASH" --rpc-url "$REACTIVE_RPC_URL"
```

Expected: callback destination chain `1301`, recipient equals `PROTECTION_VAULT_ADDRESS`, and after delivery an empty error field/successful destination transaction hash. Wait for validator delivery; an empty callback record can mean pending, not failed.

Verify Unichain state:

```bash
cast call "$PROTECTION_VAULT_ADDRESS" "protectionActive(uint256)(bool)" 9001 \
  --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL"
```

Expected: `true`, and explorer logs include `ProtectionTriggered`. Verify borrow and withdrawal are blocked using read-only calls (they must revert with `VaultProtected`):

```bash
cast call "$PROTECTION_VAULT_ADDRESS" "borrow(uint256,uint256)" 9001 1 \
  --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --from "$DEPLOYER_ADDRESS"
cast call "$PROTECTION_VAULT_ADDRESS" "withdraw(uint256,uint256)" 9001 1 \
  --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --from "$DEPLOYER_ADDRESS"
```

These `cast call` checks simulate and do not send transactions. An unrelated vault ID should remain unprotected.

## Failure recovery

### Simulation/preflight fails

No on-chain change occurred. Correct the RPC, chain ID, nonzero floor, address, bytecode, threshold, fee headroom, reserve or debt problem reported by the revert. Rerun the failed read-only preflight and simulation. Do not add `--broadcast` to make a simulation pass.

### Broadcast is pending, times out, or partially mines

Do not rerun the deployment with a new script run or `--start-fresh`. Inspect Foundry's `broadcast/<script>/<chain-id>/run-latest.json`, transaction receipts, and the relevant explorer. For an interrupted Foundry broadcast whose operations are not all mined/reverted, resume the exact script/chain/account run. Foundry's `--resume` does not simulate again and expects nonces to remain unchanged. Example for an interrupted Guard deployment:

```bash
forge script script/DeployReactiveGuard.s.sol:DeployReactiveGuard \
  --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --sender "$DEPLOYER_ADDRESS" --resume
```

Use the same script path/RPC/account/sender for the interrupted step, replacing only the example Guard script with the interrupted controller, vault, or configuration script as appropriate. If a deployment transaction already mined, verify its address and constructor state, update `.env`, sync the artifact, and continue from the next dependency. Do not deploy a duplicate to replace an uncertain receipt.

### Manifest sync fails or reports ambiguity

Do not edit a deployment address based on simulation output. Confirm the mined receipt and Foundry artifact. If the artifact contains multiple CREATE records for the target, preserve the current manifest and resolve the correct mined address/hash manually before syncing. The sync script rejects ambiguous CREATEs. It writes the latest record and archives the prior record in history; review the JSON diff before committing.

### Subscription configuration fails

If the Lasna transaction reverted, read `protectionVault()`; it should remain zero because the operation is atomic. Correct the failed check or funding, rerun `PreflightTestnet`, simulate again, and only then make the explicitly approved one-time call. If the transaction mined but the CLI timed out, read `protectionVault()` and inspect `rnk_getFilters` before any retry. If the Guard already points to the vault, do not call configuration again.

### Reactive execution/callback fails

1. In Reactscan, identify whether the failure occurred on the Base source log, Lasna `react()`, callback request, or destination delivery.
2. Read Guard and vault `debt(address)` and `reserves(address)` from the proper provider; any positive debt stops future execution/delivery.
3. For Guard debt/reserve shortage, fund via Lasna system `depositTo(guard)`. For callback debt/reserve shortage, fund via Unichain proxy `depositTo(vault)`. A deposit settles debt before increasing reserves.
4. If destination callback failed due gas, inspect actual callback error and gas. Only the Guard owner can call `setCallbackGasLimit`; it is bounded by contract limits. Run a new read-only preflight after a change.
5. Retry an event only after confirming delivery did not succeed. Use its recorded `eventId` from Guard logs:

```bash
cast send "$REACTIVE_GUARD_ADDRESS" "retryCallback(bytes32)" "$EVENT_ID" \
  --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" \
  --from "$DEPLOYER_ADDRESS"
```

Only two retries are permitted after the initial attempt. A successful duplicate may still incur callback fees even though destination state is idempotent. Do not retry just because the destination receipt is not immediately visible.

## Automated checks versus manual verification

**Automated:** Solidity chain ID guards; fixed route constants; bytecode presence; positive floors; Lasna system and Unichain proxy addresses; deployed route addresses; Guard owner/controller; service provider addresses; three thresholds; callback gas headroom against live proxy parameters; debt and configured reserve floors; manifest chain/hash/address metadata and history behavior; local contract/unit tests.

**Manual:** public address for keystore alias equals `DEPLOYER_ADDRESS`; current wallet funds and sufficient gas budgets; selection/reliability of RPC provider; source controller address entered in Guard deployment; remote vault sender/proxy/threshold review before Lasna configuration; active subscription filter confirmation after activation; faucet issuance; actual Reactive/Unichain callback success, gas/fee consumption and Reactscan trace. The scripts cannot prove any future validator delivery or fee sufficiency.

## Final validation results

- `forge fmt --check`: passed.
- `forge build`: passed, Solidity 0.8.29.
- `forge test -vv`: **38 passed, 0 failed** (latest run 2026-12-04).
- `python3 script/test_sync_deployments.py`: **5 passed, 0 failed**.
- `forge lint`: completed with two `reentrancy-events` warnings in `ReactiveGuard`.
- Prior Slither 0.11.6 review analyzed 11 application contracts and reported three findings; Slither was not installed in the current WSL environment during the latest checks, so it was not rerun.
- Read-only RPC checks on 2026-12-04 verified Base/Lasna/Unichain chain IDs, deployed controller and Guard state, callback proxy bytecode, and configured deployer balances. Guard reserve is zero; no reserve funding was performed.
- Deployment and subscription transactions were not performed by the agent. The user deployed the controller and Guard; the ProtectionVault has not yet been deployed.

## ProtectionVault pre-deployment audit (2026-12-04)

- Configured Unichain Sepolia RPC returned chain ID `1301`. The canonical callback proxy `0x775c9B990ADe401060B78D0e98684eEf8d2466C1` matches `.env` and the deployment script and has live bytecode.
- `PROTECTION_VAULT_ADDRESS` is unset and the manifest Vault record is null, as expected before deployment.
- `REACTIVE_GUARD_ADDRESS` matches the manifest. The Lasna RPC returned `5318007`; the Guard has bytecode and a successful receipt, with its manifest address matching the receipt. Its on-chain risk threshold is `12000`.
- The Vault script constructs `ProtectionVault(IPayable(configuredProxy), guard, threshold)`. The proxy, Guard and `12000` BPS threshold match the intended route/configuration.
- `deployer` is present in the keystore listing; `DEPLOYER_ADDRESS` matches the public address previously confirmed by the user. The keystore was not unlocked.
- Current Unichain deployer balance is `0.0125 ETH`, above the configured `0.001 ETH` floor. At the sampled gas price of `1,500,000 wei`, the prior local deployment estimate of 501,562 gas is about `0.000000752343 ETH`; fees can change.
- `DeployProtectionVault.s.sol` does not write the manifest. `sync_deployments.py --kind vault` updates only the Vault entry and its history while preserving controller and Guard records. The deployment-manifest tests pass.
- `forge build`, `forge test -vv` (38/38), `forge fmt --check` and the manifest tests (5/5) passed. Existing `ReactiveGuard` lint warnings remain; they are unrelated to the Vault deployment gate.
- Read-only audit only. No deployment command was executed.

## ProtectionVault post-deployment verification (2026-12-04)

- The manifest records a Unichain chain `1301` Vault deployment with a successful receipt and deployed bytecode. The receipt contract address matches the manifest; the transaction sender matches the configured deployer.
- The creation transaction matches the local initcode and constructor arguments: canonical Unichain callback proxy, verified Lasna Guard, and threshold `12000`.
- Live Vault getters confirm `_SERVICE_PROVIDER()` equals the callback proxy, `_CALLBACK_SENDER()` equals the Guard, and `riskThresholdBps()` equals `12000`.
- The Guard's live `protectionVault()` is still unset; the destination has not yet been configured. `.env` also still has an unset `PROTECTION_VAULT_ADDRESS`, so update it from the manifest before the configuration preflight.
- The deployer balance after deployment is approximately `0.012448 ETH`, above the configured `0.001 ETH` floor. The Vault callback reserve is zero and debt is zero; the Lasna Guard reserve is also zero.
- The `deployer` alias remains listed and was not unlocked. No funding, subscription change, or other transaction was performed by the agent.

## References

- [Reactive origins and destinations](https://dev.reactive.network/origins-and-destinations)
- [Reactive economy and funding](https://dev.reactive.network/economy)
- [Reactive Lasna and testnet faucet](https://dev.reactive.network/reactive-mainnet)
- [Reactive debugging and callback records](https://dev.reactive.network/debugging)
- [Unichain network information](https://developers.uniswap.org/docs/unichain/technical-information/network-information)
- [Base network information](https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_chainId)
- [Foundry script CLI](https://getfoundry.sh/forge/script)
