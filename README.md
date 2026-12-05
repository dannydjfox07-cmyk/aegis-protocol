# ReactiveGuard

A Reactive Omni demo of cross-chain emergency protection. DemoPositionController emits a risk event on Base Sepolia; ReactiveGuard evaluates it on Lasna and requests a callback to pause a simulated vault on Unichain Sepolia.

This is not a production lending integration. The destination vault records simulated borrow/withdraw actions; it holds no assets.

## Contracts and tooling

- src/DemoPositionController.sol — permissionless simulated source position and threshold event.
- src/ReactiveGuard.sol — Lasna reactive contract, route enforcement, event replay guard, bounded callback retries.
- src/ProtectionVault.sol — authenticated callback destination with idempotent protection.
- script/DeployDemoPositionController.s.sol — Base Sepolia deploy.
- script/DeployReactiveGuard.s.sol — Reactive Lasna deploy.
- script/DeployProtectionVault.s.sol — Unichain Sepolia deploy.
- script/ConfigureReactiveGuard.s.sol — owner-only destination configuration and subscription activation.
- script/PreflightWallets.s.sol — read-only per-network chain, proxy, gas configuration, and deployer balance checks; invoke it once per RPC.
- script/PreflightTestnet.s.sol — read-only per-network contract, threshold, callback authentication, gas headroom, debt, and reserve checks; invoke it once per RPC.
- script/sync_deployments.py — copies confirmed Foundry broadcast metadata to deployments/testnet.json; never broadcasts.
- .env.example — public endpoints, public addresses, demo parameters, and operator-set balance floors. It contains no private-key field.

## Networks

| Role | Network | Chain ID | RPC |
|---|---|---:|---|
| Origin | Base Sepolia | 84532 | https://sepolia.base.org |
| Reactive | Lasna | 5318007 | https://lasna-rpc.rnk.dev/ |
| Destination | Unichain Sepolia | 1301 | https://sepolia.unichain.org |

Lasna system contract: 0x8888888888888888888888888888888888888888
Unichain Sepolia callback proxy: 0x775c9B990ADe401060B78D0e98684eEf8d2466C1

The RPC endpoints and addresses are listed in .env.example and foundry.toml. Recheck the callback proxy gas parameters before use; these values can change.

## Local development and checks

Requires Foundry and Solidity 0.8.29. Dependency revisions are pinned in foundry.lock.

    forge build
    forge test -vv
    forge fmt --check
    python3 script/test_sync_deployments.py

Slither command used for application-owned code:

    slither . --compile-force-framework foundry --exclude-dependencies

The Foundry suite uses mocks and a single local EVM. It does not prove live cross-chain delivery or fee sufficiency.

## Testnet deployment workflow

1. Copy .env.example to .env. Fill RPC endpoints, the local Foundry keystore account name, deployer address, nonzero wallet balance floors, and operator-chosen minimum contract reserve floors. Do not put a private key or seed phrase in .env. Keep the account in the local Foundry keystore.
2. Export the non-secret settings in the terminal and build/test:

       set -a
       source .env
       set +a
       forge build
       forge test
       forge fmt --check

3. Run the read-only wallet/network preflight before any deployment:

       forge script script/PreflightWallets.s.sol:PreflightWallets --rpc-url "$BASE_SEPOLIA_RPC_URL" --sender "$DEPLOYER_ADDRESS"
       forge script script/PreflightWallets.s.sol:PreflightWallets --rpc-url "$REACTIVE_RPC_URL" --sender "$DEPLOYER_ADDRESS"
       forge script script/PreflightWallets.s.sol:PreflightWallets --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --sender "$DEPLOYER_ADDRESS"

   Run once per RPC: each invocation checks its chain ID and deployer balance floor; Lasna also checks system-contract bytecode, and Unichain checks the callback proxy and live callback gas headroom. Keep the invocations separate because Foundry cannot change between Base and Unichain EVM fork types inside one script process.

4. Deploy in constructor dependency order. First simulate without --broadcast. Only add --broadcast after the team explicitly approves the testnet transactions. Use the local keystore account:

       forge script script/DeployDemoPositionController.s.sol:DeployDemoPositionController --rpc-url "$BASE_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" --sender "$DEPLOYER_ADDRESS"
       forge script script/DeployDemoPositionController.s.sol:DeployDemoPositionController --rpc-url "$BASE_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" --sender "$DEPLOYER_ADDRESS" --broadcast

   Record the controller address from the Foundry output, put it in ORIGIN_CONTROLLER_ADDRESS, and run the manifest updater:

       python3 script/sync_deployments.py --kind controller

5. Deploy ReactiveGuard on Lasna with the source address and same RISK_THRESHOLD_BPS. Run the same command once without --broadcast, then with it only after approval:

       forge script script/DeployReactiveGuard.s.sol:DeployReactiveGuard --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" --sender "$DEPLOYER_ADDRESS"
       forge script script/DeployReactiveGuard.s.sol:DeployReactiveGuard --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" --sender "$DEPLOYER_ADDRESS" --broadcast
       python3 script/sync_deployments.py --kind guard

6. Deploy ProtectionVault on Unichain Sepolia with the guard address and same threshold:

       forge script script/DeployProtectionVault.s.sol:DeployProtectionVault --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" --sender "$DEPLOYER_ADDRESS"
       forge script script/DeployProtectionVault.s.sol:DeployProtectionVault --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" --sender "$DEPLOYER_ADDRESS" --broadcast
       python3 script/sync_deployments.py --kind vault

7. Fund the Lasna guard through the Lasna system contract depositTo(guardAddress) in testnet lREACT, and fund the Unichain vault through the callback proxy depositTo(vaultAddress) in Unichain ETH. Choose amounts based on live gas/fee estimates and planned callback count; no fixed amount is assumed. Check reserves and debt after funding.
8. Read all three riskThresholdBps values and the Unichain vault _CALLBACK_SENDER, _SERVICE_PROVIDER, and threshold. Enter those observed values into the CONFIRMED_* fields in .env. Lasna cannot read Unichain state.
9. Run read-only deployed-contract preflight once per RPC. Together the invocations check source code and threshold on Base; Guard route, owner, system provider, threshold, callback gas, debt and reserve on Lasna; and vault, proxy, sender, threshold, debt, reserve and live gas headroom on Unichain. No single invocation changes forks between chain families:

       forge script script/PreflightTestnet.s.sol:PreflightTestnet --rpc-url "$BASE_SEPOLIA_RPC_URL" --sender "$DEPLOYER_ADDRESS"
       forge script script/PreflightTestnet.s.sol:PreflightTestnet --rpc-url "$REACTIVE_RPC_URL" --sender "$DEPLOYER_ADDRESS"
       forge script script/PreflightTestnet.s.sol:PreflightTestnet --rpc-url "$UNICHAIN_SEPOLIA_RPC_URL" --sender "$DEPLOYER_ADDRESS"

10. Activate the subscription on Lasna. Simulate without --broadcast first. Only broadcast after explicit approval:

        forge script script/ConfigureReactiveGuard.s.sol:ConfigureReactiveGuard --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" --sender "$DEPLOYER_ADDRESS"
        forge script script/ConfigureReactiveGuard.s.sol:ConfigureReactiveGuard --rpc-url "$REACTIVE_RPC_URL" --account "$FOUNDRY_KEYSTORE_ACCOUNT" --sender "$DEPLOYER_ADDRESS" --broadcast
        python3 script/sync_deployments.py --kind configure

11. Confirm the subscription is active in Reactscan before triggering any source risk event. Create a healthy Base position, lower its health factor below threshold, then follow the origin transaction through the Lasna reactive transaction and the Unichain callback. Verify the destination ProtectionTriggered event and borrow/withdraw behavior.

Foundry writes broadcast records under broadcast/<script>/<chain-id>/run-latest.json only when broadcasting. The manifest updater reads only those records and whitelists addresses, chain IDs, constructor arguments, and transaction hashes; it does not copy raw transactions or signing data. It keeps the latest address in deployments and appends superseded deployment/configuration records to history. Re-running the updater for the same transaction is idempotent.

Never use a mainnet-funded account for this testnet flow. Deployment, faucet funding, reserve funding, configuration, and source trigger calls are transactions and are not performed by the read-only preflight commands.

## Read-only dashboard

The React + TypeScript dashboard in `frontend/` monitors the deployed Base Sepolia → Reactive Lasna → Unichain Sepolia route using Viem public clients. It reads contract configuration, reserves, debt, the Lasna subscription filter, position state, and recent risk/callback events. It does not connect a wallet or submit transactions.

From `frontend/`, run `npm install`, then `npm run dev` to start the local dashboard. `npm run build` performs the TypeScript check and creates the production bundle in `frontend/dist/`. The chain endpoints and deployed addresses are public testnet configuration in `frontend/src/config.ts`.
