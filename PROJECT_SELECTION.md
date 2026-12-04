# Reactive Omni Buildathon — Project Selection

**Prepared:** 2026-11-30
**Planning only:** No implementation, environment initialization, deployment, or transactions were performed.

## Verified event requirements

The official [Reactive Omni Buildathon announcement](https://blog.reactive.network/reactive-omni-buildathon-thirty-days-to-find-out-what-one-second-buys/) says the event runs November 5 through **December 5, 2026**. It gives the date, but not an exact cutoff hour or timezone. The live DoraHacks page is the submission portal, but its exact deadline time could not be independently retrieved during this review; verify the displayed time there before planning the final hours.

The official track descriptions and requirements are:

- **Every Second Counts:** latency-sensitive DeFi. Build on Unichain Sepolia and/or Base Sepolia with Reactive Lasna in the middle. Measure the complete event-to-callback loop; the strongest projects show full-loop latency.
- **Set It and Forget It:** useful personal automation on any chain Reactive supports. Speed is less important than something users would leave running.
- **Reactive Meets AI:** a neural network must participate in the running system (e.g. interpret events, choose a next action, or be triggered by an event). AI used only as a coding tool does not qualify.
- Entries are scored equally on execution, integration, usefulness, and craft (each 1–5). The announcement says entries without on-chain reactive transactions and callbacks are not scored further.
- Submission must include a public repository, deployed contract addresses, transaction hashes that demonstrate the full origin-event-to-callback loop, and a demo video under three minutes. The repository must be public/open-source by submission. Work should be built during the event; prior work may be used as a dependency.
- Every Second Counts must use Lasna testnet. The other two tracks may use Reactive mainnet or Lasna. On Base Sepolia, use timestamps rather than block counts for timers/cooldowns/deadlines because blocks can arrive every 200ms.

The user’s stated deadline is December 5. The official announcement confirms that date. Exact timezone/hour remains **unverified**.

## Decision criteria and assumptions

**Assumptions:** approximately five calendar days remain; the existing repo contains only the two planning docs and is not initialized; team size and available hours are unknown. The comparison assumes one engineer implementing the core contracts and a thin demo UI.

Ratings are relative: High / Medium / Low. “Time” estimates are focused implementation hours, not including waiting for faucet funds, chain issues, reviews, or presentation.

| Candidate | Track fit | Feasibility | MVP time | Security complexity | Demo potential |
|---|---|---:|---:|---:|---:|
| ReactiveGuard: cross-chain emergency circuit breaker | Every Second Counts | Medium–High if scoped to a controlled demo protocol | 22–30h | Medium–High | High |
| Cross-chain price-gap executor | Every Second Counts | Medium | 30–40h | High | Very high |
| Personal position-risk sentinel and auto-pause | Set It and Forget It | High | 18–26h | Medium | High |
| Event-triggered AI risk triage with bounded action | Reactive Meets AI | Medium–Low | 32–45h | High | High, if reliable |

## Candidate concepts

### 1. ReactiveGuard — cross-chain DeFi protection (recommended)

**Problem:** A risky position can become liquidatable while an operator or keeper reacts too slowly. ReactiveGuard watches a risk signal on one supported chain and triggers an emergency control on a protected destination-chain contract.

**Reactive’s central role:** A Lasna Reactive contract subscribes to a specific source event, evaluates the threshold in Solidity, and requests a callback. The callback contract independently authenticates the Reactive sender and applies a one-way, idempotent emergency action. This is the core product path, not an alerting add-on.

**Minimum viable implementation (controlled demo):**
- One narrowly scoped mock/demo position controller on Unichain Sepolia or Base Sepolia emits RiskThresholdCrossed(positionId, healthFactor, ...).
- ReactiveGuard on Lasna subscribes to that exact contract/event and reacts only below a configured health threshold.
- A callback on the other supported testnet (or an explicitly supported destination) pauses new borrowing/withdrawals for the corresponding controlled demo vault. Avoid claiming it protects arbitrary lending protocols.
- Show the source event, Reactive transaction, callback transaction, paused state, and measured end-to-end latency in one simple UI.
- Include a safe reset path only for the demo and do not make the emergency action reversible by an untrusted caller.

**Feasibility:** Moderate. The user-facing problem is clear, but the source signal and destination action need to be implementable and demonstrable on the track’s specified chains. If no suitable live protocol event is available, use a purpose-built demo controller and label the integration accurately. Do not let “cross-chain DeFi protection” imply production protection of third-party positions.

**Risk/security complexity:** Medium–high. Correct event decoding, replay protection, callback authentication, idempotence, gas/funding, fail-safe semantics, and avoiding false claims about a mock protocol all matter. Bound action to one pause operation.

**Demo:** Strong and visual: position goes from healthy to risky; Lasna reacts; destination vault switches to protected. Capture hashes and full-loop latency.

### 2. Cross-chain price-gap executor

Monitor two price/reserve events and initiate a bounded swap when a gap crosses a threshold.

**MVP:** subscribe to a single known pool’s reserve/price event, compare against a second on-chain reference event or a deliberately simplified fixed reference, and call a capped swap/execute method on a testnet contract. Record source-to-callback latency and outcome.

**Assessment:** Highest visual “fast DeFi” fit and potentially excellent demo. However, true arbitrage needs reliable comparable prices, executable liquidity, slippage bounds, token approvals, capital, and often multiple pool integrations. Profitability is not guaranteed, and mainnet-grade MEV/security concerns exceed the five-day budget. Keep only if the team already has pool/DEX integration ready; otherwise it is less feasible than ReactiveGuard.

### 3. Personal position-risk sentinel and auto-pause

A user configures one position/threshold; Reactive watches an event and automatically pauses a controlled strategy or triggers a bounded action when risk is reached.

**MVP:** one tracked position, one event source, one threshold, one callback that pauses a controlled vault or closes a demo strategy, plus a small setup/status dashboard.

**Assessment:** Best fit for Set It and Forget It and relatively feasible. It sacrifices the explicit latency story of Every Second Counts. To be useful beyond a demo, the team needs a real supported position/event integration and must explain what action is safe. Strong fallback if the cross-chain protected action proves infeasible early.

### 4. Event-triggered AI risk triage

A neural network interprets event context and recommends or selects a bounded response; Reactive remains the event trigger and on-chain executor.

**MVP:** reactive contract observes a preselected risk event and emits/requests an off-chain inference step; a narrowly permissioned AI service returns one of a small allowlisted set of decisions; a callback executes only if on-chain bounds and authorization checks pass. Demonstrate the model participating at runtime, not just in code generation.

**Assessment:** Track compliant if the model is truly in the live decision path, but this adds off-chain availability, model determinism/explainability, authorization, oracle/API, latency, and prompt/input manipulation risks. A neural network cannot be assumed to run inside an ordinary Solidity contract. With five days and no existing inference service, this is the riskiest candidate. Do not select merely to attach “AI” to the project.

## Comparative selection

- **ReactiveGuard:** best balance of clear user problem, direct Reactive integration, and compelling complete-loop demo. Keep the product claim narrow and the action deterministic.
- **Price-gap executor:** potentially the flashiest fit, but requires more market integration and capital/MEV reasoning than the current time allows.
- **Position-risk sentinel:** most feasible fallback, with less differentiated speed messaging and slightly less track-specific appeal.
- **AI triage:** weakest risk-adjusted option absent an already working inference integration.

## Recommendation

Choose **ReactiveGuard for Every Second Counts**, constrained to a single monitored risk event and one destination-side emergency pause. Build the happy-path full loop first; do not implement generalized cross-protocol liquidation, repayment, or multi-chain position management.

This is the strongest candidate for five days because it visibly demonstrates the event → Lasna Reactive contract → callback → destination action loop required by the track, while the destination action can stay small enough to test thoroughly. Measure full-loop latency, but do not promise a particular time before collecting real testnet measurements. Use Base Sepolia or Unichain Sepolia as specified by the official track and confirm current route support and callback proxy before committing to the exact direction.

### Fallback decision gate

Timebox a feasibility spike before committing the full UI: can a testnet source event be emitted, observed by Lasna, and cause the callback to pause the target demo contract with observable transaction hashes? If not, pivot promptly to the same scoped sentinel under Set It and Forget It, using a supported route, rather than spending the remaining time on a more complex DeFi integration.

## Five-day execution outline

1. **Day 1:** confirm exact DoraHacks cutoff time and route; select source/destination; prove one Reactive callback; measure the path.
2. **Day 2:** implement source demo controller, ReactiveGuard, callback pause; write and run Foundry unit/lifecycle tests.
3. **Day 3:** testnet deployment and funded end-to-end validation; capture hashes, failures, and latency.
4. **Day 4:** thin React/Viem dashboard for state and per-chain transaction status; harden callback auth, replay handling, and funding diagnostics.
5. **Day 5:** regression/security review, public README and architecture, reproducible demo, record <3-minute video, submit well before the confirmed cutoff.

This schedule is an estimate, not an event requirement. Reduce UI scope before reducing contract testing or end-to-end evidence.

## Sources

- [Official Reactive Omni Buildathon announcement — tracks, scoring, dates, submission requirements](https://blog.reactive.network/reactive-omni-buildathon-thirty-days-to-find-out-what-one-second-buys/)
- [Reactive Network documentation — supported origin and destination chains](https://dev.reactive.network/origins-and-destinations)
- [Reactive Network documentation — Reactive contract and callback patterns](https://dev.reactive.network/reactive-contracts)
- [Reactive Network documentation — callback authentication and payment](https://dev.reactive.network/callback-contracts)
- [Reactive Network documentation — Lasna and Reactive chain details](https://dev.reactive.network/reactive-mainnet)
