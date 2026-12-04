# Reactive Network Hackathon — Research & Architecture

**Status:** Planning only. No application code, deployment, or transactions.
**Research date:** 2026-11-30
**Repository state:** Empty at the start of this assignment.

## 1. Scope and confidence

This document records current platform facts from Reactive Network primary documentation and separates them from project decisions. No hackathon brief, judging rubric, target use case, or team deadline was supplied. Therefore the application concept and timeline below are working assumptions, not hackathon requirements.

### Verified platform facts

- Reactive contracts are ordinary Solidity contracts that subscribe to origin-chain logs. Reactive Network invokes their react(LogRecord) entry point when a subscription matches; the contract can then request destination callbacks. See [Reactive Contracts](https://dev.reactive.network/reactive-contracts).
- Reactive Mainnet is chain ID **1597**, RPC **https://mainnet-rpc.rnk.dev/**. Lasna is chain ID **5318007**, RPC **https://lasna-rpc.rnk.dev/**. Their system contract address is **0x8888888888888888888888888888888888888888**. See [Reactive Mainnet / Lasna Testnet](https://dev.reactive.network/reactive-mainnet).
- An origin and destination pair must use matching environments: testnet-to-testnet or mainnet-to-mainnet. Supported routes and callback proxies are listed in [Origins & Destinations](https://dev.reactive.network/origins-and-destinations).
- Reactive callbacks are delivered through the destination chain's callback proxy. The callback target must authenticate both the proxy (onlyServiceProvider) and the injected reactive sender (onlyCallbackSender). Callback execution is paid in the destination chain's native token. See [Callback Contracts](https://dev.reactive.network/callback-contracts).
- Reactive executions are paid in REACT (lREACT on Lasna); callback recipients need destination native-token reserves. A contract with any outstanding debt stops receiving execution/callbacks. Failed execution still incurs charges. See [Economy & System Interactions](https://dev.reactive.network/economy).
- The current docs describe an **Omni** model: a single Reactive Network EVM execution context, no RVM-side deployment, react() system calls, and CometBFT with instant finality/roughly one-second blocks. The legacy docs describe dual deployment to Reactive Network and ReactVM. Treat legacy patterns such as vmOnly, RVM injection, and the old 0x000…fffff service-address flow as generation-specific; do not copy them into a new build without confirming the target network/runtime. See [Getting Started / ReactVM transition notes](https://dev.reactive.network/education/module-1/react-vm).
- Reactive provides [Reactive Test Lib](https://dev.reactive.network/testing) for Foundry lifecycle tests, with mock system contract, event simulator, and callback proxy. It documents forge install Reactive-Network/reactive-test-lib and local simulation of subscriptions, react(), callbacks, cron, and multi-step flows. Pin a compatible library commit/version during implementation because the current testing page still uses some legacy terminology while current runtime docs describe Omni.
- The Reactive Network’s public [hackathon repository](https://github.com/Reactive-Network/hackathon) is described as participant boilerplate and points to TECH.md and demos. Its presence is not evidence of judging, submission, deployment, or feature requirements for this particular event.

### Not verified / assumptions

- **Unknown:** this event's judging criteria, mandatory use of Reactive, deadline, submission format, chain/token requirements, team size, and acceptable demo environment.
- **Working product assumption:** build a narrow event-driven use case with one origin event, one condition, and one destination callback; do not add a bridge, token, or complex workflow unless the brief requires it.
- **Working demo assumption:** use Lasna and one supported testnet pair (for example Sepolia → Lasna → Sepolia), subject to current route availability and faucet access.
- **Working stack decision:** Solidity/Foundry contracts plus a TypeScript/React frontend using Viem. The frontend is a configuration and observability UI; on-chain event processing remains in Solidity.
- **Runtime decision required before implementation:** target the current Omni docs/runtime unless the event starter kit explicitly pins legacy Reactive. Keep dependencies and deployment scripts aligned to one model.

## 2. Reactive Network architecture

Origin EVM chain
  └─ source/application contract emits event
       ↓ subscribed log (chain + emitter + topic filters)
Reactive Network (Lasna for demo)
  └─ ReactiveApplication.react(LogRecord)
       ├─ validates event/condition and deduplicates
       └─ SYSTEM.requestCallbackV_1_0(...)
            ↓ callback request
Destination EVM chain
  └─ callback proxy invokes CallbackExecutor
       ├─ verifies proxy and authorized ReactiveApplication
       └─ performs the narrowly scoped action

The app should use a tightly scoped event subscription (known chain, emitter address, event topic, and indexed filters where useful). A Reactive contract should be small and deterministic: decode event fields, check the business condition, prevent duplicate/replay actions, and request the callback. The destination callback contract should be independently safe if called directly or more than once.

## 3. Proposed project layout

Planning target (not created yet):

contracts/
  src/
    ReactiveApplication.sol
    CallbackExecutor.sol
    interfaces/                 # only if app-specific interfaces are needed
  test/
    ReactiveApplication.t.sol
    CallbackExecutor.t.sol
    ReactiveFlow.t.sol
  script/
    DeployOrigin.s.sol
    DeployReactive.s.sol
    DeployCallback.s.sol
    ConfigureAndVerify.s.sol
  foundry.toml
  remappings.txt
web/
  src/
    app/                         # routes and shell
    components/                  # wallet, configuration, event, callback status
    hooks/                       # Viem reads, writes, log watchers
    chains/                      # explicit chain definitions
    contracts/                   # ABIs and deployment addresses
    lib/                          # clients, formatting, errors

Keep ABIs and per-chain deployment metadata generated/exported from the Foundry build rather than hand-maintained where practical. Keep RPC URLs and deployer keys out of browser bundles; browser users should connect wallets for user-authorized writes.

## 4. Smart contracts and frontend

### Contracts

1. **Origin/source contract (only if needed):** a small demo emitter users can call to create a deterministic event. In a real protocol integration, subscribe to an existing supported contract and omit this.
2. **ReactiveApplication:** subscribes to a specific event; validates source fields and condition; tracks processed event identity; requests a callback with a bounded gas limit and correct payload layout (first argument reserved as the injected reactive contract address).
3. **CallbackExecutor:** inherits the supported callback base, authenticates proxy plus authorized reactive sender, validates payload and app state, and performs one idempotent, bounded action. It should expose a minimal configuration surface.
4. **Deployment/configuration scripts:** deploy in dependency-safe order, write addresses and chain IDs to a manifest, configure the callback target after both addresses exist, and verify source/configuration. Deployment is a later phase and is not authorized by this planning assignment.

### React/TypeScript UI

- **Wallet/network panel:** connect via Viem-compatible wallet, show required chain and whether the connected chain matches.
- **Setup/configuration view:** present source chain/address/event/condition and destination/action; validate addresses and supported origin/destination pairing before user-authorized writes.
- **Reactive status view:** show configured subscription parameters and funding/active status using documented contract reads/Reactscan links where available.
- **Event/callback activity view:** show source logs and callback request/delivery status, clearly distinguishing observed origin events from confirmed destination execution.
- **Funding/diagnostics view:** explain REACT/lREACT for Reactive execution versus destination native token for callback delivery; show balances/debt/reserves where public reads permit.
- **Error and transaction states:** chain mismatch, rejected wallet request, stale deployment manifest, insufficient funds, failed callback, and pending/unconfirmed origin or destination transaction.

Avoid implying a callback is complete merely because an origin event was observed. The UI should surface each leg's independent transaction hash/status.

## 5. Developer tools, test environments, and deployment prerequisites

### Tools

- **Foundry:** forge, cast, and anvil for Solidity build/test, RPC calls, and local EVMs. Official hackathon boilerplate documents Foundry setup and forge compile.
- **Reactive Test Lib:** recommended local integration simulator for the subscription → react() → callback pipeline.
- **Solidity dependencies:** current docs use Reactive base contracts/interfaces from @reactive. Resolve exact repository/package and pin a commit before coding; avoid floating dependencies.
- **Frontend:** React + TypeScript + Viem for wallet clients, chain definitions, contract reads/writes, and log subscriptions. This is the team's preference, not a Reactive-specific requirement.
- **Exploration:** Reactscan for Reactive transactions, origin triggers, subscriptions/callbacks, and contract status; standard destination explorers for callback transactions.
- **Optional local chain:** Anvil for source/destination contract tests; use the Reactive Test Lib simulator for Reactive system behavior that Anvil alone does not model.

### Environments and deployment facts

- **Lasna:** chain ID 5318007, RPC https://lasna-rpc.rnk.dev/, native currency lREACT, explorer https://lasna.reactscan.net/.
- **Reactive Mainnet:** chain ID 1597, RPC https://mainnet-rpc.rnk.dev/, native currency REACT, explorer https://reactscan.net/.
- **System contract:** 0x8888888888888888888888888888888888888888 on Reactive Mainnet and Lasna.
- **Destination chain:** choose from current origin/destination table; for testing, pair Lasna with an origin/destination testnet. Obtain destination callback proxy address from that table, never from stale legacy snippets.
- **Funding:** Lasna lREACT faucet currently documented via sending Sepolia or Base Sepolia ETH to designated faucet contracts; this involves external transactions and is outside this assignment. Callback contract needs the destination chain's native token or proxy reserves.
- **Verification:** current main docs should be consulted for explorer/source verification workflow before deployment. Legacy docs mention Sourcify but don't assume the same exact workflow for Omni.
- **Key management:** deployment private keys belong in local ignored environment/secrets, not source control or frontend env variables.

## 6. Requirement ledger

| Item | Classification | Evidence / status |
|---|---|---|
| No implementation in this assignment | Explicit user instruction | Current task |
| No deployment or external transactions | Explicit user instruction | Current task |
| Solidity, Foundry, TypeScript, React, Viem, EVM networks | User technology preferences | Current task |
| Must use a Reactive contract / Reactive feature | Unverified event requirement | Likely central to platform hackathon, but no rubric supplied |
| Must use Lasna, particular origin chain, or testnet | Assumption | Suggested for safe demo; confirm event rules |
| Mandatory UI or specific flow | Unverified | No product brief supplied |
| Submission format/deadline/judging | Unverified | Must obtain hackathon brief |
