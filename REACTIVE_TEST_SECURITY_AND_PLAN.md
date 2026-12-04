# Reactive Network Hackathon — Test, Security & Delivery Plan

**Status:** Planning only. No code or tests run.
**Research date:** 2026-11-30

## 1. Testing strategy

The core invariant is: a valid, subscribed origin event causes at most one authorized destination action; invalid, unrelated, replayed, or unauthorized inputs cause none.

### A. Solidity unit tests (Foundry)

**ReactiveApplication**
- Constructor/configuration validation: nonzero addresses, supported chain IDs, event topic, threshold/parameters.
- Event decoding: correct topic count and indexed/non-indexed fields; malformed data must not trigger unsafe behavior.
- Predicate boundary tests: just below, equal to, and just above threshold.
- Subscription configuration: exact chain, emitter and topic; expected wildcard use only.
- Replay/idempotency: same source event cannot request duplicate callbacks; test event identity fields (origin chain, block/tx hash, log index as appropriate).
- Unauthorized react() caller rejected; unrelated matching-shaped log ignored.
- Callback payload encoding and reserved first address argument; gas limit bounds.

**CallbackExecutor**
- Only documented callback proxy accepted.
- Injected reactive sender must equal the configured authorized contract.
- Direct EOA call, alternate reactive sender, malformed calldata, and wrong selector rejected.
- Action is idempotent and effects are bounded; repeated legitimate callback cannot repeat a one-shot action.
- Pause/owner controls (if included) cannot bypass authorization or strand funds.

### B. Reactive lifecycle tests

Use the official Reactive Test Lib with pinned dependency:
- Deploy mock origin, reactive contract, callback target, and simulator.
- Trigger event and assert full route: matching subscription → react() → callback request → destination callback success.
- Negative cases: wrong emitter, wrong chain, wrong topic, wrong indexed field, below-threshold condition, malformed payload.
- Callback revert/failure reporting and no false-success UI assumptions.
- Insufficient reserve/debt behavior if supported by simulator.
- Duplicate event delivery and multiple matching subscriptions.
- Multi-step workflows only if the chosen product genuinely needs them.

The docs say chain IDs are logical in this test harness and all execution occurs on one EVM; do not mistake this for testing real chain consensus, RPC behavior, token economics, or production routing.

### C. Frontend and integration checks

- Unit tests for event decoding, chain selection, address validation, status mapping, and formatting.
- Component tests for wallet disconnected/connected, wrong chain, rejected signature, pending/success/reverted transactions, and empty/error activity states.
- Integration test against local Anvil + mocked/simulated Reactive flow where feasible.
- Manual Lasna testnet acceptance run only after implementation and explicit go-ahead for transactions: one successful trigger, one negative trigger, observed callback on destination, Reactscan/explorer evidence, and documented spend.
- Verify UI distinguishes source confirmation, Reactive processing, callback request, and destination confirmation.

### D. Release gates

Before any live test deployment:
1. Tests pass locally and deployment manifest/chain IDs are reviewed.
2. Confirm target runtime (Omni vs legacy) and dependency versions.
3. Confirm supported route, callback proxy, gas limit, and required funding from current docs/on-chain reads.
4. Use testnet-only keys and funds; obtain explicit user approval before transactions.
5. Verify deployed source/configuration and run the end-to-end checklist.
6. Do not deploy to mainnet as part of hackathon MVP unless explicitly requested and approved.

## 2. Security risks and controls

| Risk | Impact | Planned control |
|---|---|---|
| Confusing legacy ReactVM and current Omni behavior | Wrong constructor/runtime assumptions; broken subscriptions or callbacks | Select one runtime generation first; pin compatible libraries; prototype minimal lifecycle locally |
| Forged callback or unauthorized reactive sender | Arbitrary destination action | Require both proxy/service-provider authentication and injected sender authentication on every callback |
| Callback payload omits injected first address argument | Decode failure or unsafe sender attribution | ABI encode the expected address first (placeholder zero); test exact bytes and end-to-end |
| Broad/wildcard subscription | Spam-triggered execution and cost drain | Bind to explicit origin chain, known emitter and topic; wildcard only where needed |
| Event data/topic decoding error | Wrong threshold/recipient/action | Validate topic count/opcode and ABI shape; boundary and malformed-data tests |
| Replay or duplicate trigger | Duplicate callback/action | Derive stable event key and enforce idempotency on Reactive and destination side |
| Callback gas limit too low or expensive call | Revert and charged fees; action stops | Keep action bounded; benchmark test cases; account for proxy overhead; monitor failures |
| Reactive contract runs out of REACT/reserves or accrues debt | Reactive execution halts | Establish funding runway, monitor status/reserves/debt, document recovery path |
| Callback contract lacks destination native-token reserves | Callback stops | Fund callback reserve separately; monitor debt and balance on destination |
| Reverting react() or callback still costs fees | Budget drain | Avoid revert for nonmatching logs; validate before side effects; ensure defensive failure path |
| Reentrancy/external-call behavior in destination action | State corruption or repeated action | Checks-effects-interactions; reentrancy guard where relevant; tightly scoped target |
| Unsafe owner/configuration controls | Attacker changes source, target, or thresholds | Minimal owner role, two-step ownership if justified, explicit events and bounds; avoid public setters |
| Frontend key/RPC leakage or wrong-chain transaction | Key compromise or unintended spend | Never put private keys in browser; wallet confirmation; chain/address guardrails; separate public RPC config |
| Misleading activity status | Users infer action happened when callback failed/pending | Show per-chain transaction lifecycle and source of each status; explorer links and stale-state handling |
| Dependency/supply-chain drift | Unexpected contract semantics | Pin Reactive library/test-lib commits and compiler; record bytecode/config; review changes |

## 3. Phased implementation plan (short hackathon schedule)

This is a relative plan because no deadline or team availability was given. For a 2–3 day build, treat each phase as a timebox and cut optional scope before cutting validation.

### Phase 0 — Brief and runtime lock (2–3 hours)
- Obtain rubric, deadline, use-case constraints, allowed networks, demo expectations.
- Decide current Omni vs legacy based on event starter kit/runtime.
- Select one event, one predicate, one destination action, one origin/destination testnet pair.
- Pin base contracts and Reactive Test Lib versions; record acceptance criteria.

**Exit:** one-page product flow and confirmed chain/runtime matrix.

### Phase 1 — Minimal contract prototype (4–6 hours)
- Define callback ABI/event fields and threat model.
- Implement origin mock only if no existing event is suitable.
- Build ReactiveApplication and CallbackExecutor with exact subscription/authentication/funding patterns.
- Write Foundry unit and lifecycle tests before frontend work.

**Exit:** a passing local test demonstrates one successful and one rejected event path.

### Phase 2 — End-to-end testnet spike (2–4 hours; requires transaction authorization)
- Deploy only to Lasna and a supported testnet destination.
- Configure subscription/recipient and fund required sides.
- Trigger an event and capture both Reactive and destination transactions.
- Resolve runtime, gas, faucet, explorer, and latency problems early.

**Exit:** repeatable end-to-end test and actual resource budget.

### Phase 3 — Thin React/Viem demo (4–6 hours)
- Add connect/network guard, configuration/read-only status, trigger action if needed, activity tracking, explorer links.
- Use a static deployment manifest at first; avoid building a generic contract factory or complex account system.
- Ensure the UI distinguishes event observation from callback success.

**Exit:** clean happy path plus useful wrong-chain/error states.

### Phase 4 — Hardening and presentation (3–5 hours)
- Run regression, boundary, unauthorized, replay, failure, and funding checks.
- Remove unnecessary features; rehearse demo from a fresh wallet/session.
- Prepare architecture diagram, short explanation of why Reactive matters, and evidence links.

**Exit:** deterministic demo script, source links, known limitations and spend documented.

## 4. Fastest viable implementation recommendation

Use **one existing, easy-to-observe event on a single testnet**, one Reactive contract with a narrow subscription and deterministic predicate, and one callback contract on a supported testnet destination. Use the current Omni architecture unless the supplied event starter kit explicitly requires legacy semantics. Start with the official Reactive Test Lib lifecycle harness, prove the complete route in Solidity, then build a very small React/Viem screen that shows configuration and the separate origin/Reactive/destination statuses.

Skip tokenomics, generic workflow builders, dynamic subscriptions, bridging, multi-step confirmations, and broad admin controls unless they directly satisfy the rubric. This minimizes contract surface, testing time, and funding uncertainty while visibly demonstrating the network's event-triggered execution.

## 5. Open questions to resolve before implementation

1. What exact hackathon brief, judging rubric, deadline, and submission format apply?
2. Is there an assigned use case or event starter kit, and does it target Omni or legacy?
3. Which origin and destination testnets are permitted/expected, and what demo funding is available?
4. Does the app need user-created workflows, or is one preconfigured workflow acceptable?
5. Is any mainnet deployment required? Assume no until explicitly confirmed.
