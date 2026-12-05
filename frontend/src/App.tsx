import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { BaseError, ContractFunctionRevertedError, decodeErrorResult, formatEther, HttpRequestError, parseAbiItem, RpcRequestError, SocketClosedError, TimeoutError, toEventSelector } from 'viem'
import { ACTIVITY_CHUNK_BLOCKS, ACTIVITY_LOOKBACK_BLOCKS, addresses, clients, controllerAbi, guardAbi, providerAbi, vaultAbi } from './config'

type Status = 'checking' | 'online' | 'offline'
type ChainStatus = { status: Status; block?: bigint; detail?: string }
type RouteCheckStatus = 'checking' | 'pass' | 'fail' | 'unavailable'
type RouteCheck = { status: RouteCheckStatus; detail: string }
type FilterField = { value: unknown; type: string }
type SubscriptionFilterDiagnostic = {
  chainId: FilterField; contract: FilterField; topic0: FilterField
  configs: Array<{ contract: FilterField; rvmId: FilterField; active: FilterField }>
  matches: { chainId: boolean; contract: boolean; topic0: boolean; activeGuard: boolean }
}
type SubscriptionDiagnostic = {
  check: RouteCheck; httpStatus?: number; topLevelKeys?: string[]; resultKeys?: string[]
  responseVersion?: FilterField; filtersSeen?: number; candidates?: SubscriptionFilterDiagnostic[]
}
type Snapshot = {
  base: ChainStatus; lasna: ChainStatus; unichain: ChainStatus
  baseThreshold?: bigint; guardThreshold?: bigint; vaultThreshold?: bigint
  guardVault?: string; callbackSender?: string; serviceProvider?: string
  guardReserve?: bigint; guardDebt?: bigint; vaultReserve?: bigint; vaultDebt?: bigint; callbackGas?: bigint
  subscription: boolean | null; configMatch: boolean | null; thresholdMatch: boolean | null
  routeChecks: { base: RouteCheck; lasna: RouteCheck; unichain: RouteCheck; wiring: RouteCheck; thresholds: RouteCheck }
  subscriptionDiagnostic: SubscriptionDiagnostic
}
type Position = { vaultId: bigint; healthFactor: bigint; exists: boolean; protected?: boolean }
type FeedItem = { key: string; network: string; tone: string; title: string; detail: string; hash: string; href: string; block: bigint }
type ActivityFailure = { network: string; fromBlock?: bigint; toBlock?: bigint; detail: string }
type ActivityStatus = 'checking' | 'complete' | 'partial' | 'unavailable' | 'empty'
type ActivityResult = { items: FeedItem[]; failures: ActivityFailure[]; status: Exclude<ActivityStatus, 'checking'> }
type ChunkedLogs<TLog> = { logs: TLog[]; failures: ActivityFailure[]; attempted: number; succeeded: number }
type SimulatorVaultId = 9001n | 9002n
type SimulatorOperation = 'borrow' | 'withdraw'
type ProtectionStatus = { status: 'checking' | 'active' | 'inactive' | 'unavailable'; detail?: string }
type SimulationResult = { operation: SimulatorOperation; vaultId: SimulatorVaultId; status: 'allowed' | 'blocked' | 'revert' | 'rpc-error' | 'unexpected'; title: string; explanation: string; technical: string }

const baseUrl = 'https://sepolia.basescan.org'
const lasnaUrl = 'https://lasna.reactscan.net'
const uniUrl = 'https://sepolia.uniscan.xyz'
const riskEvent = parseAbiItem('event RiskThresholdCrossed(uint256 indexed positionId, uint256 indexed vaultId, uint256 healthFactorBps, uint256 thresholdBps)')
const attemptedEvent = parseAbiItem('event ProtectionCallbackAttempted(bytes32 indexed eventId, uint256 indexed positionId, uint256 indexed vaultId, uint256 healthFactorBps, uint8 attempt, uint64 gasLimit)')
const requestFailedEvent = parseAbiItem('event CallbackRequestFailed(bytes32 indexed eventId, uint8 attempt, bytes reason)')
const protectedEvent = parseAbiItem('event ProtectionTriggered(bytes32 indexed eventId, uint256 indexed vaultId, uint256 indexed positionId, uint256 healthFactorBps, address reactiveSender)')
const riskTopic = toEventSelector('RiskThresholdCrossed(uint256,uint256,uint256,uint256)')

const initial: Snapshot = {
  base: { status: 'checking' }, lasna: { status: 'checking' }, unichain: { status: 'checking' },
  subscription: null, configMatch: null, thresholdMatch: null,
  routeChecks: {
    base: { status: 'checking', detail: 'Waiting for Base Sepolia RPC.' },
    lasna: { status: 'checking', detail: 'Waiting for Reactive Lasna RPC.' },
    unichain: { status: 'checking', detail: 'Waiting for Unichain Sepolia RPC.' },
    wiring: { status: 'checking', detail: 'Reading cross-chain contract configuration.' },
    thresholds: { status: 'checking', detail: 'Reading thresholds from all three contracts.' },
  },
  subscriptionDiagnostic: { check: { status: 'checking', detail: 'Querying rnk_getFilters.' } },
}

function shortAddress(value?: string) { return value ? `${value.slice(0, 6)}…${value.slice(-4)}` : '—' }
function formatBlock(value?: bigint) { return value === undefined ? '—' : `#${value.toLocaleString()}` }
function formatToken(value?: bigint, digits = 4) {
  if (value === undefined) return '—'
  const whole = formatEther(value)
  const [a, b = ''] = whole.split('.')
  return `${a}.${b.slice(0, digits).padEnd(Math.min(digits, b.length), '0')}`
}
function errorText(error: unknown) { return error instanceof Error ? error.message : 'RPC unavailable' }
function decodeViemContractRevert(error: unknown) {
  const nested = error instanceof BaseError ? error.walk((cause) => cause instanceof ContractFunctionRevertedError) : null
  const reverted = error instanceof ContractFunctionRevertedError
    ? error
    : nested instanceof ContractFunctionRevertedError ? nested : undefined
  if (!reverted) return undefined
  try {
    const decoded = reverted.data ?? (reverted.raw ? decodeErrorResult({ abi: vaultAbi, data: reverted.raw }) : undefined)
    return { reverted, decoded }
  } catch {
    return { reverted, decoded: undefined }
  }
}
function simulationErrorMessage(error: unknown) {
  const message = error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : 'Unknown RPC error'
  return message.length > 240 ? `${message.slice(0, 240)}…` : message
}
function isRpcFailure(error: unknown) {
  if (!(error instanceof BaseError)) return false
  return error.walk((cause) => cause instanceof HttpRequestError || cause instanceof RpcRequestError || cause instanceof SocketClosedError || cause instanceof TimeoutError) !== null
}
function hasBytecode(code: string | undefined) { return code !== undefined && code !== '0x' }
function activityFailureText(failure: ActivityFailure) {
  const range = failure.fromBlock === undefined || failure.toBlock === undefined
    ? ''
    : ` blocks ${failure.fromBlock.toLocaleString()}–${failure.toBlock.toLocaleString()}`
  const detail = failure.detail.length > 180 ? `${failure.detail.slice(0, 180)}…` : failure.detail
  return `${failure.network}${range}: ${detail}`
}

async function getLogsInChunks<TLog>(
  network: string,
  startBlock: bigint,
  latestBlock: bigint,
  maxBlocks: bigint,
  readRange: (fromBlock: bigint, toBlock: bigint) => Promise<readonly TLog[]>,
): Promise<ChunkedLogs<TLog>> {
  const result: ChunkedLogs<TLog> = { logs: [], failures: [], attempted: 0, succeeded: 0 }
  for (let fromBlock = startBlock; fromBlock <= latestBlock; fromBlock += maxBlocks) {
    const toBlock = fromBlock + maxBlocks - 1n < latestBlock ? fromBlock + maxBlocks - 1n : latestBlock
    result.attempted += 1
    try {
      result.logs.push(...await readRange(fromBlock, toBlock))
      result.succeeded += 1
    } catch (error) {
      result.failures.push({ network, fromBlock, toBlock, detail: errorText(error) })
    }
  }
  return result
}

function activityRange(latestBlock: bigint) {
  return latestBlock > ACTIVITY_LOOKBACK_BLOCKS ? latestBlock - ACTIVITY_LOOKBACK_BLOCKS : 0n
}

function summarizeSubscriptionFilter(value: unknown): SubscriptionFilterDiagnostic | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const filter = value as Record<string, unknown>
  const configs = Array.isArray(filter.Configs) ? filter.Configs as unknown[] : []
  const topics = Array.isArray(filter.Topics) ? filter.Topics : []
  const chainId = filter.ChainId
  const contract = filter.Contract
  const topic0 = topics[0]
  const configRows = configs.filter((config): config is Record<string, unknown> => Boolean(config) && typeof config === 'object' && !Array.isArray(config))
  const chainMatches = chainId === 84532
  const contractMatches = typeof contract === 'string' && contract.toLowerCase() === addresses.controller.toLowerCase()
  const topicMatches = typeof topic0 === 'string' && topic0.toLowerCase() === riskTopic.toLowerCase()
  const activeGuardConfig = configRows.some((config) => typeof config.Contract === 'string' && config.Contract.toLowerCase() === addresses.guard.toLowerCase() && config.Active)
  if (!contractMatches && !topicMatches && !configRows.some((config) => typeof config.Contract === 'string' && config.Contract.toLowerCase() === addresses.guard.toLowerCase())) return undefined
  const describe = (entry: unknown): FilterField => ({ value: entry ?? null, type: entry === null ? 'null' : typeof entry })
  return {
    chainId: describe(chainId), contract: describe(contract), topic0: describe(topic0),
    configs: configRows.slice(0, 4).map((config) => ({ contract: describe(config.Contract), rvmId: describe(config.RvmId), active: describe(config.Active) })),
    matches: { chainId: chainMatches, contract: contractMatches, topic0: topicMatches, activeGuard: activeGuardConfig },
  }
}

async function readSubscription(): Promise<SubscriptionDiagnostic> {
  let response: Response
  try {
    response = await fetch('https://lasna-rpc.rnk.dev/', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'rnk_getFilters', params: [] }),
    })
  } catch (error) {
    return { check: { status: 'unavailable', detail: `RPC request failed: ${errorText(error)}` } }
  }
  if (!response.ok) return { httpStatus: response.status, check: { status: 'unavailable', detail: `Lasna RPC returned HTTP ${response.status}.` } }

  let body: unknown
  try { body = await response.json() } catch (error) {
    return { httpStatus: response.status, check: { status: 'unavailable', detail: `RPC response was not valid JSON: ${errorText(error)}` } }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { httpStatus: response.status, check: { status: 'unavailable', detail: 'RPC response shape mismatch: expected a JSON object.' } }
  }
  const rpcBody = body as { error?: { code?: number; message?: string }; result?: unknown }
  const topLevelKeys = Object.keys(rpcBody)
  if (rpcBody.error) {
    return { httpStatus: response.status, topLevelKeys, check: { status: 'unavailable', detail: `RPC error ${rpcBody.error.code ?? ''}: ${rpcBody.error.message ?? 'request rejected'}` } }
  }
  if (!rpcBody.result || typeof rpcBody.result !== 'object' || Array.isArray(rpcBody.result)) {
    return { httpStatus: response.status, topLevelKeys, check: { status: 'unavailable', detail: 'RPC response shape mismatch: result is missing or is not an object.' } }
  }
  const rpcResult = rpcBody.result as Record<string, unknown>
  const resultKeys = Object.keys(rpcResult)
  const hasPascalFilters = Object.hasOwn(rpcResult, 'TopicFilters')
  const hasCamelFilters = Object.hasOwn(rpcResult, 'topicFilters')
  if (hasPascalFilters && hasCamelFilters && (!Array.isArray(rpcResult.TopicFilters) || !Array.isArray(rpcResult.topicFilters) || JSON.stringify(rpcResult.TopicFilters) !== JSON.stringify(rpcResult.topicFilters))) {
    return { httpStatus: response.status, topLevelKeys, resultKeys, check: { status: 'unavailable', detail: 'RPC schema mismatch: TopicFilters and topicFilters are both present but are invalid or differ.' } }
  }
  const rawTopicFilters = hasPascalFilters ? rpcResult.TopicFilters : rpcResult.topicFilters
  const version = hasPascalFilters ? rpcResult.Version : rpcResult.version
  const responseVersion: FilterField | undefined = version === undefined ? undefined : { value: version, type: typeof version }
  if (!Array.isArray(rawTopicFilters)) {
    return { httpStatus: response.status, topLevelKeys, resultKeys, responseVersion, check: { status: 'unavailable', detail: 'RPC response shape mismatch: result.TopicFilters/result.topicFilters is missing or is not an array.' } }
  }

  const rawFilters = rawTopicFilters as unknown[]
  if (rawFilters.some((filter) => !filter || typeof filter !== 'object' || Array.isArray(filter))) {
    return { httpStatus: response.status, topLevelKeys, resultKeys, responseVersion, filtersSeen: rawFilters.length, candidates: rawFilters.map(summarizeSubscriptionFilter).filter((item): item is SubscriptionFilterDiagnostic => Boolean(item)).slice(0, 4), check: { status: 'unavailable', detail: 'RPC schema mismatch: TopicFilters contains a non-object entry.' } }
  }
  const filters = rawFilters as Array<Record<string, unknown>>
  const candidates: SubscriptionFilterDiagnostic[] = []
  let matchingFilter = false
  for (const filter of filters) {
    if (typeof filter.ChainId !== 'number' || !(typeof filter.Contract === 'string' || filter.Contract === null) || !Array.isArray(filter.Topics) || !Array.isArray(filter.Configs)) {
      return { httpStatus: response.status, topLevelKeys, resultKeys, responseVersion, filtersSeen: filters.length, candidates: filters.map(summarizeSubscriptionFilter).filter((item): item is SubscriptionFilterDiagnostic => Boolean(item)).slice(0, 4), check: { status: 'unavailable', detail: 'RPC schema mismatch in filter fields: expected numeric ChainId, string/null Contract, Topics array, and Configs array.' } }
    }
    const configs = filter.Configs as unknown[]
    if (configs.some((config) => !config || typeof config !== 'object' || Array.isArray(config))) {
      return { httpStatus: response.status, topLevelKeys, resultKeys, responseVersion, filtersSeen: filters.length, candidates: filters.map(summarizeSubscriptionFilter).filter((item): item is SubscriptionFilterDiagnostic => Boolean(item)).slice(0, 4), check: { status: 'unavailable', detail: 'RPC schema mismatch: Configs contains a non-object entry.' } }
    }
    const filterConfigs = configs as Array<Record<string, unknown>>
    if (filterConfigs.some((config) => typeof config.Contract !== 'string' || typeof config.Active !== 'boolean')) {
      return { httpStatus: response.status, topLevelKeys, resultKeys, responseVersion, filtersSeen: filters.length, candidates: filters.map(summarizeSubscriptionFilter).filter((item): item is SubscriptionFilterDiagnostic => Boolean(item)).slice(0, 4), check: { status: 'unavailable', detail: 'RPC schema mismatch in Configs: expected string Contract and boolean Active.' } }
    }
    const topics = filter.Topics as unknown[]
    if (topics.some((topic) => typeof topic !== 'string' && topic !== null)) {
      return { httpStatus: response.status, topLevelKeys, resultKeys, responseVersion, filtersSeen: filters.length, candidates: filters.map(summarizeSubscriptionFilter).filter((item): item is SubscriptionFilterDiagnostic => Boolean(item)).slice(0, 4), check: { status: 'unavailable', detail: 'RPC schema mismatch in Topics: expected string or null topic values.' } }
    }
    const chainId = filter.ChainId
    const contract = filter.Contract
    const topic0 = topics[0]
    const chainMatches = chainId === 84532
    const contractMatches = typeof contract === 'string' && contract.toLowerCase() === addresses.controller.toLowerCase()
    const topicMatches = typeof topic0 === 'string' && topic0.toLowerCase() === riskTopic.toLowerCase()
    const activeGuardConfig = filterConfigs.some((config) => typeof config.Contract === 'string' && config.Contract.toLowerCase() === addresses.guard.toLowerCase() && config.Active)
    if (chainMatches && contractMatches && topicMatches && activeGuardConfig) matchingFilter = true

    const related = contractMatches || topicMatches || filterConfigs.some((config) => typeof config.Contract === 'string' && config.Contract.toLowerCase() === addresses.guard.toLowerCase())
    if (related && candidates.length < 4) {
      candidates.push({
        chainId: { value: chainId ?? null, type: chainId === null ? 'null' : typeof chainId },
        contract: { value: contract ?? null, type: contract === null ? 'null' : typeof contract },
        topic0: { value: topic0 ?? null, type: topic0 === null ? 'null' : typeof topic0 },
        configs: filterConfigs.slice(0, 4).map((config) => ({
          contract: { value: config.Contract ?? null, type: config.Contract === null ? 'null' : typeof config.Contract },
          rvmId: { value: config.RvmId ?? null, type: config.RvmId === null ? 'null' : typeof config.RvmId },
          active: { value: config.Active ?? null, type: config.Active === null ? 'null' : typeof config.Active },
        })),
        matches: { chainId: chainMatches, contract: contractMatches, topic0: topicMatches, activeGuard: activeGuardConfig },
      })
    }
  }
  const check: RouteCheck = matchingFilter
    ? { status: 'pass', detail: 'Active subscription matches origin chain, controller, event topic, and ReactiveGuard.' }
    : {
      status: 'fail',
      detail: filters.length === 0
        ? 'RPC succeeded, but returned no active filters.'
        : candidates.some((candidate) => candidate.matches.chainId && candidate.matches.contract && candidate.matches.topic0 && !candidate.matches.activeGuard)
          ? 'Event filter matches chain, controller, and topic, but has no active configuration for ReactiveGuard.'
          : candidates.length > 0
            ? 'RPC returned a related filter, but one or more required chain, controller, topic, or active Guard fields differ.'
            : `RPC succeeded with ${filters.length} filter(s), but none matched the expected controller, topic, or Guard.`
    }
  return { httpStatus: response.status, topLevelKeys, resultKeys, responseVersion, filtersSeen: filters.length, candidates, check }
}

async function loadSnapshot(): Promise<Snapshot> {
  const result: Snapshot = {
    ...initial,
    routeChecks: { ...initial.routeChecks },
    subscriptionDiagnostic: { ...initial.subscriptionDiagnostic },
  }
  const [baseResult, reactiveResult, uniResult, filterResult] = await Promise.allSettled([
    Promise.all([clients.base.getChainId(), clients.base.getBlockNumber(), clients.base.getCode({ address: addresses.controller }), clients.base.readContract({ address: addresses.controller, abi: controllerAbi, functionName: 'riskThresholdBps' })]),
    Promise.all([clients.lasna.getChainId(), clients.lasna.getBlockNumber(), clients.lasna.getCode({ address: addresses.guard }), clients.lasna.readContract({ address: addresses.guard, abi: guardAbi, functionName: 'originChainId' }), clients.lasna.readContract({ address: addresses.guard, abi: guardAbi, functionName: 'originController' }), clients.lasna.readContract({ address: addresses.guard, abi: guardAbi, functionName: 'destinationChainId' }), clients.lasna.readContract({ address: addresses.guard, abi: guardAbi, functionName: 'protectionVault' }), clients.lasna.readContract({ address: addresses.guard, abi: guardAbi, functionName: 'riskThresholdBps' }), clients.lasna.readContract({ address: addresses.guard, abi: guardAbi, functionName: 'callbackGasLimit' }), clients.lasna.readContract({ address: addresses.system, abi: providerAbi, functionName: 'reserves', args: [addresses.guard] }), clients.lasna.readContract({ address: addresses.system, abi: providerAbi, functionName: 'debt', args: [addresses.guard] })]),
    Promise.all([clients.unichain.getChainId(), clients.unichain.getBlockNumber(), clients.unichain.getCode({ address: addresses.vault }), clients.unichain.readContract({ address: addresses.vault, abi: vaultAbi, functionName: 'riskThresholdBps' }), clients.unichain.readContract({ address: addresses.vault, abi: vaultAbi, functionName: '_CALLBACK_SENDER' }), clients.unichain.readContract({ address: addresses.vault, abi: vaultAbi, functionName: '_SERVICE_PROVIDER' }), clients.unichain.readContract({ address: addresses.callbackProxy, abi: providerAbi, functionName: 'reserves', args: [addresses.vault] }), clients.unichain.readContract({ address: addresses.callbackProxy, abi: providerAbi, functionName: 'debt', args: [addresses.vault] })]),
    readSubscription(),
  ])
  if (baseResult.status === 'fulfilled') {
    const [id, block, code, threshold] = baseResult.value
    result.base = id === 84532 && hasBytecode(code) ? { status: 'online', block } : { status: 'offline', block, detail: 'Unexpected chain or missing bytecode' }
    result.routeChecks.base = id === 84532 && hasBytecode(code)
      ? { status: 'pass', detail: `Chain ID ${id}; controller bytecode present.` }
      : { status: 'fail', detail: `Expected chain ID 84532 and controller bytecode; got chain ID ${id}, bytecode ${hasBytecode(code) ? 'present' : 'missing'}.` }
    result.baseThreshold = threshold
  } else {
    result.base = { status: 'offline', detail: errorText(baseResult.reason) }
    result.routeChecks.base = { status: 'unavailable', detail: `Base Sepolia RPC read failed: ${errorText(baseResult.reason)}` }
  }
  if (reactiveResult.status === 'fulfilled') {
    const [id, block, code, originChainId, originController, destinationChainId, vault, threshold, gas, reserve, debt] = reactiveResult.value
    result.lasna = id === 5_318_007 && hasBytecode(code) ? { status: 'online', block } : { status: 'offline', block, detail: 'Unexpected chain or missing bytecode' }
    result.routeChecks.lasna = id === 5_318_007 && hasBytecode(code)
      ? { status: 'pass', detail: `Chain ID ${id}; ReactiveGuard bytecode present.` }
      : { status: 'fail', detail: `Expected chain ID 5318007 and ReactiveGuard bytecode; got chain ID ${id}, bytecode ${hasBytecode(code) ? 'present' : 'missing'}.` }
    result.guardVault = vault; result.guardThreshold = threshold; result.callbackGas = gas; result.guardReserve = reserve; result.guardDebt = debt
    const routeMatches = originChainId === 84_532n
      && originController.toLowerCase() === addresses.controller.toLowerCase()
      && destinationChainId === 1_301n
    result.configMatch = routeMatches && vault.toLowerCase() === addresses.vault.toLowerCase()
    result.routeChecks.wiring = result.configMatch
      ? { status: 'pass', detail: 'Guard origin, destination, and ProtectionVault address match the configured route.' }
      : { status: 'fail', detail: `Guard route returned origin ${originChainId} / ${originController}, destination ${destinationChainId}, vault ${vault}.` }
  } else {
    result.lasna = { status: 'offline', detail: errorText(reactiveResult.reason) }
    result.routeChecks.lasna = { status: 'unavailable', detail: `Reactive Lasna RPC read failed: ${errorText(reactiveResult.reason)}` }
    result.routeChecks.wiring = { status: 'unavailable', detail: `Could not read ReactiveGuard route configuration: ${errorText(reactiveResult.reason)}` }
  }
  if (uniResult.status === 'fulfilled') {
    const [id, block, code, threshold, sender, provider, reserve, debt] = uniResult.value
    result.unichain = id === 1301 && hasBytecode(code) ? { status: 'online', block } : { status: 'offline', block, detail: 'Unexpected chain or missing bytecode' }
    result.routeChecks.unichain = id === 1301 && hasBytecode(code)
      ? { status: 'pass', detail: `Chain ID ${id}; ProtectionVault bytecode present.` }
      : { status: 'fail', detail: `Expected chain ID 1301 and ProtectionVault bytecode; got chain ID ${id}, bytecode ${hasBytecode(code) ? 'present' : 'missing'}.` }
    result.vaultThreshold = threshold; result.callbackSender = sender; result.serviceProvider = provider; result.vaultReserve = reserve; result.vaultDebt = debt
    const vaultWiringMatches = sender.toLowerCase() === addresses.guard.toLowerCase() && provider.toLowerCase() === addresses.callbackProxy.toLowerCase()
    if (reactiveResult.status === 'fulfilled') {
      result.configMatch = result.configMatch === true && vaultWiringMatches
      if (!vaultWiringMatches) result.routeChecks.wiring = { status: 'fail', detail: `Vault callback sender ${sender}; service provider ${provider}.` }
      else if (result.routeChecks.wiring.status !== 'pass') result.routeChecks.wiring = { status: 'fail', detail: result.routeChecks.wiring.detail }
    }
  } else {
    result.unichain = { status: 'offline', detail: errorText(uniResult.reason) }
    result.routeChecks.unichain = { status: 'unavailable', detail: `Unichain Sepolia RPC read failed: ${errorText(uniResult.reason)}` }
    if (result.routeChecks.wiring.status !== 'fail') result.routeChecks.wiring = { status: 'unavailable', detail: `Could not read ProtectionVault callback configuration: ${errorText(uniResult.reason)}` }
  }
  result.subscriptionDiagnostic = filterResult.status === 'fulfilled'
    ? filterResult.value
    : { check: { status: 'unavailable', detail: `Subscription RPC query failed: ${errorText(filterResult.reason)}` } }
  result.subscription = result.subscriptionDiagnostic.check.status === 'pass' ? true : result.subscriptionDiagnostic.check.status === 'fail' ? false : null
  result.thresholdMatch = result.baseThreshold !== undefined && result.guardThreshold !== undefined && result.vaultThreshold !== undefined
    ? result.baseThreshold === result.guardThreshold && result.guardThreshold === result.vaultThreshold
    : null
  result.routeChecks.thresholds = result.thresholdMatch === true
    ? { status: 'pass', detail: `Base ${result.baseThreshold}; Guard ${result.guardThreshold}; Vault ${result.vaultThreshold} BPS.` }
    : result.thresholdMatch === false
      ? { status: 'fail', detail: `Threshold mismatch: Base ${result.baseThreshold}; Guard ${result.guardThreshold}; Vault ${result.vaultThreshold} BPS.` }
      : { status: 'unavailable', detail: 'Could not read all three on-chain risk thresholds.' }
  return result
}

async function loadActivity(): Promise<ActivityResult> {
  const entries: FeedItem[] = []
  const reads = await Promise.allSettled([
    (async () => {
      const latest = await clients.base.getBlockNumber()
      const from = activityRange(latest)
      return getLogsInChunks('Base Sepolia', from, latest, ACTIVITY_CHUNK_BLOCKS.base,
        (fromBlock, toBlock) => clients.base.getLogs({ address: addresses.controller, event: riskEvent, fromBlock, toBlock }))
    })(),
    (async () => {
      const latest = await clients.lasna.getBlockNumber()
      const from = activityRange(latest)
      const attempts = await getLogsInChunks('Reactive Lasna · callback requests', from, latest, ACTIVITY_CHUNK_BLOCKS.lasna,
        (fromBlock, toBlock) => clients.lasna.getLogs({ address: addresses.guard, event: attemptedEvent, fromBlock, toBlock }))
      const failures = await getLogsInChunks('Reactive Lasna · request failures', from, latest, ACTIVITY_CHUNK_BLOCKS.lasna,
        (fromBlock, toBlock) => clients.lasna.getLogs({ address: addresses.guard, event: requestFailedEvent, fromBlock, toBlock }))
      return { attempts, failures }
    })(),
    (async () => {
      const latest = await clients.unichain.getBlockNumber()
      const from = activityRange(latest)
      return getLogsInChunks('Unichain Sepolia', from, latest, ACTIVITY_CHUNK_BLOCKS.unichain,
        (fromBlock, toBlock) => clients.unichain.getLogs({ address: addresses.vault, event: protectedEvent, fromBlock, toBlock }))
    })(),
  ])
  const failures: ActivityFailure[] = []
  let successfulChunks = 0
  const collect = <TLog extends { transactionHash: string | null; logIndex: number | null; blockNumber: bigint | null }>(
    result: ChunkedLogs<TLog>, network: string, tone: string, title: string, href: string,
    detail: (log: TLog) => string,
  ) => {
    successfulChunks += result.succeeded
    failures.push(...result.failures)
    for (const log of result.logs) {
      const transactionHash = log.transactionHash ?? ''
      const logIndex = log.logIndex ?? -1
      entries.push({
        key: `${network}:${transactionHash.toLowerCase()}:${logIndex}`,
        network, tone, title, detail: detail(log), hash: transactionHash, href,
        block: log.blockNumber ?? 0n,
      })
    }
  }
  const queryFailure = (network: string, error: unknown) => failures.push({ network, detail: errorText(error) })

  if (reads[0].status === 'fulfilled') {
    collect(reads[0].value, 'BASE SEPOLIA', 'risk', 'Risk threshold crossed', baseUrl,
      (log) => `Position ${log.args.positionId?.toString() ?? '—'} · HF ${log.args.healthFactorBps?.toString() ?? '—'} bps`)
  } else queryFailure('Base Sepolia', reads[0].reason)
  if (reads[1].status === 'fulfilled') {
    collect(reads[1].value.attempts, 'REACTIVE LASNA', 'signal', 'Protection callback requested', lasnaUrl,
      (log) => `Position ${log.args.positionId?.toString() ?? '—'} · attempt ${log.args.attempt ?? '—'}`)
    collect(reads[1].value.failures, 'REACTIVE LASNA', 'warning', 'Callback request failed', lasnaUrl,
      (log) => `Attempt ${log.args.attempt ?? '—'} · inspect failure data`)
  } else queryFailure('Reactive Lasna', reads[1].reason)
  if (reads[2].status === 'fulfilled') {
    collect(reads[2].value, 'UNICHAIN SEPOLIA', 'safe', 'Protection activated', uniUrl,
      (log) => `Vault ${log.args.vaultId?.toString() ?? '—'} · position ${log.args.positionId?.toString() ?? '—'}`)
  } else queryFailure('Unichain Sepolia', reads[2].reason)

  const uniqueEvents = new Map<string, FeedItem>()
  for (const entry of entries) uniqueEvents.set(entry.key, entry)
  const networkOrder: Record<string, number> = { 'BASE SEPOLIA': 0, 'REACTIVE LASNA': 1, 'UNICHAIN SEPOLIA': 2 }
  const items = [...uniqueEvents.values()].sort((a, b) => (networkOrder[a.network] - networkOrder[b.network]) || Number(b.block - a.block))
  const status: ActivityResult['status'] = failures.length === 0
    ? items.length > 0 ? 'complete' : 'empty'
    : successfulChunks > 0 ? 'partial' : 'unavailable'
  return { items, failures, status }
}

function Icon({ name, size = 18 }: { name: 'grid' | 'nodes' | 'activity' | 'arrow' | 'refresh' | 'external' | 'shield' | 'pulse' | 'chevron'; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  const paths: Record<string, ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
    nodes: <><circle cx="5" cy="12" r="2.3"/><circle cx="19" cy="5" r="2.3"/><circle cx="19" cy="19" r="2.3"/><path d="m7.2 11 9.5-5M7.2 13l9.5 5"/></>,
    activity: <path d="M3 12h4l2.2-6 4.2 12 2.3-6H21"/>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6"/></>, refresh: <><path d="M20 7v5h-5"/><path d="M4.9 9a7.5 7.5 0 0 1 12.4-2L20 12M4 17v-5h5"/><path d="M19.1 15a7.5 7.5 0 0 1-12.4 2L4 12"/></>,
    external: <><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/></>,
    shield: <><path d="M12 3 20 6v6.5c0 4.8-3 7.3-8 9.5-5-2.2-8-4.7-8-9.5V6l8-3Z"/><path d="M7.5 12h2l1.5-3 2.2 6 1.4-3h2"/></>,
    pulse: <><path d="M3 12h4l2-5 4 10 2-5h6"/></>,
    chevron: <path d="m9 18 6-6-6-6"/>,
  }
  return <svg {...common} aria-hidden="true">{paths[name]}</svg>
}

function StatusDot({ status }: { status: Status | boolean | null }) {
  const className = status === true || status === 'online' ? 'dot dot-green' : status === false || status === 'offline' ? 'dot dot-red' : 'dot dot-amber'
  return <span className={className} />
}

function CheckDot({ status }: { status: RouteCheckStatus }) {
  return <span className={`dot ${status === 'pass' ? 'dot-green' : status === 'fail' ? 'dot-red' : 'dot-amber'}`} />
}

function fieldSummary(field: FilterField) {
  const value = typeof field.value === 'string' ? field.value : String(field.value)
  return `${value} (${field.type})`
}

function App() {
  const [snapshot, setSnapshot] = useState(initial)
  const [activity, setActivity] = useState<FeedItem[]>([])
  const [activityFailures, setActivityFailures] = useState<ActivityFailure[]>([])
  const [activityStatus, setActivityStatus] = useState<ActivityStatus>('checking')
  const [positionId, setPositionId] = useState('')
  const [position, setPosition] = useState<Position | null>(null)
  const [positionLoading, setPositionLoading] = useState(false)
  const [positionError, setPositionError] = useState('')
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [activeNav, setActiveNav] = useState('Overview')
  const [simulatorVaultId, setSimulatorVaultId] = useState<SimulatorVaultId>(9001n)
  const [vaultProtection, setVaultProtection] = useState<Record<'9001' | '9002', ProtectionStatus>>({
    '9001': { status: 'checking' }, '9002': { status: 'checking' },
  })
  const [simulationInProgress, setSimulationInProgress] = useState<SimulatorOperation | null>(null)
  const [simulationResult, setSimulationResult] = useState<SimulationResult | null>(null)

  useEffect(() => {
    let cancelled = false
    setVaultProtection({ '9001': { status: 'checking' }, '9002': { status: 'checking' } })
    const readProtection = async (vaultId: SimulatorVaultId): Promise<ProtectionStatus> => {
      try {
        const active = await clients.unichain.readContract({
          address: addresses.vault, abi: vaultAbi, functionName: 'protectionActive', args: [vaultId],
        })
        return { status: active ? 'active' : 'inactive' }
      } catch (error) {
        return { status: 'unavailable', detail: simulationErrorMessage(error) }
      }
    }
    void Promise.all([readProtection(9001n), readProtection(9002n)]).then(([protectedVault, comparisonVault]) => {
      if (!cancelled) setVaultProtection({ '9001': protectedVault, '9002': comparisonVault })
    })
    return () => { cancelled = true }
  }, [simulatorVaultId])

  const chooseSimulatorVault = (vaultId: SimulatorVaultId) => {
    setSimulatorVaultId(vaultId)
    setSimulationResult(null)
  }

  const simulateVaultOperation = async (operation: SimulatorOperation) => {
    const vaultId = simulatorVaultId
    setSimulationInProgress(operation)
    setSimulationResult(null)
    try {
      await clients.unichain.simulateContract({
        address: addresses.vault,
        abi: vaultAbi,
        functionName: operation,
        args: [vaultId, 1n],
      })
      try {
        const protectionActive = await clients.unichain.readContract({
          address: addresses.vault, abi: vaultAbi, functionName: 'protectionActive', args: [vaultId],
        })
        const key = vaultId.toString() as '9001' | '9002'
        setVaultProtection((current) => ({ ...current, [key]: { status: protectionActive ? 'active' : 'inactive' } }))
        setSimulationResult(protectionActive
          ? {
            operation, vaultId, status: 'unexpected', title: 'UNEXPECTED: CALL ALLOWED',
            explanation: `The call completed without reverting, although the on-chain protection read reports vault ${vaultId} as protected. This result needs review.`,
            technical: `Contract call completed without reverting; protectionActive(${vaultId}) returned true.`,
          }
          : {
            operation, vaultId, status: 'allowed', title: 'ALLOWED — NOT PROTECTED',
            explanation: 'No protection has been activated for this vault. The operation is allowed to proceed.',
            technical: 'The contract call completed without reverting.',
          })
      } catch (error) {
        setSimulationResult({
          operation, vaultId, status: 'rpc-error', title: 'STATUS CHECK UNAVAILABLE',
          explanation: 'The contract simulation completed, but the on-chain protection status could not be confirmed.',
          technical: `The contract call completed without reverting. protectionActive read failed: ${simulationErrorMessage(error)}`,
        })
      }
    } catch (error) {
      const decodedRevert = decodeViemContractRevert(error)
      const errorName = decodedRevert?.decoded?.errorName
      const errorArgs = decodedRevert?.decoded?.args ?? []
      let protectedVaultId: bigint | undefined
      if (errorName === 'VaultProtected' && errorArgs[0] !== undefined) {
        try { protectedVaultId = BigInt(String(errorArgs[0])) } catch { protectedVaultId = undefined }
      }
      if (errorName === 'VaultProtected' && protectedVaultId === vaultId) {
        setSimulationResult({
          operation, vaultId, status: 'blocked', title: 'BLOCKED BY AEGIS',
          explanation: `Aegis activated protection for vault ${vaultId} after detecting the risk condition. Borrow and withdraw operations are now rejected.`,
          technical: `ProtectionVault reverted with VaultProtected(${protectedVaultId}).`,
        })
      } else if (decodedRevert) {
        const argsText = errorArgs.length > 0 ? `(${errorArgs.map((value) => String(value)).join(', ')})` : ''
        setSimulationResult({
          operation, vaultId, status: 'revert', title: 'UNEXPECTED CONTRACT REVERT',
          explanation: 'The call reverted, but not with VaultProtected for the selected vault. This is not classified as an Aegis protection block.',
          technical: `${errorName ?? 'Undecoded contract error'}${argsText}. ${simulationErrorMessage(error)}`,
        })
      } else if (isRpcFailure(error)) {
        setSimulationResult({
          operation, vaultId, status: 'rpc-error', title: 'RPC SIMULATION ERROR',
          explanation: 'The RPC could not complete the read-only simulation, so no contract outcome was verified.',
          technical: simulationErrorMessage(error),
        })
      } else {
        setSimulationResult({
          operation, vaultId, status: 'unexpected', title: 'UNEXPECTED SIMULATION ERROR',
          explanation: 'The simulation failed unexpectedly and was not identified as an Aegis protection rejection.',
          technical: simulationErrorMessage(error),
        })
      }
    } finally {
      setSimulationInProgress(null)
    }
  }

  const refresh = useCallback(async () => {
    setRefreshing(true)
    setActivityStatus('checking')
    try {
      const [next, nextActivity] = await Promise.all([loadSnapshot(), loadActivity()])
      setSnapshot(next); setActivity(nextActivity.items); setActivityFailures(nextActivity.failures); setActivityStatus(nextActivity.status); setLastUpdated(new Date())
    } finally { setRefreshing(false) }
  }, [])
  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 25_000); return () => window.clearInterval(timer) }, [refresh])

  const trackPosition = useCallback(async () => {
    if (!/^\d+$/.test(positionId)) { setPositionError('Enter a numeric position ID.'); setPosition(null); return }
    setPositionLoading(true); setPositionError('')
    try {
      const row = await clients.base.readContract({ address: addresses.controller, abi: controllerAbi, functionName: 'positions', args: [BigInt(positionId)] }) as readonly [bigint, bigint, boolean]
      if (!row[2]) { setPosition(null); setPositionError('No position found for this ID on Base Sepolia.') }
      else {
        const protectedState = await clients.unichain.readContract({ address: addresses.vault, abi: vaultAbi, functionName: 'protectionActive', args: [row[0]] })
        setPosition({ vaultId: row[0], healthFactor: row[1], exists: row[2], protected: protectedState })
      }
    } catch (error) { setPosition(null); setPositionError(errorText(error)) }
    finally { setPositionLoading(false) }
  }, [positionId])

  const routeCheckRows: Array<[string, RouteCheck]> = [
    ['Base Sepolia', snapshot.routeChecks.base],
    ['Reactive Lasna', snapshot.routeChecks.lasna],
    ['Unichain Sepolia', snapshot.routeChecks.unichain],
    ['Cross-chain wiring', snapshot.routeChecks.wiring],
    ['Threshold consistency', snapshot.routeChecks.thresholds],
    ['Active subscription', snapshot.subscriptionDiagnostic.check],
  ]
  const routeReady = routeCheckRows.every(([, check]) => check.status === 'pass')
  const routeHasFailure = routeCheckRows.some(([, check]) => check.status === 'fail')
  const routeUnavailable = routeCheckRows.some(([, check]) => check.status === 'unavailable')
  const routeLabel = routeReady ? 'READY' : routeHasFailure ? 'ROUTE BLOCKED' : routeUnavailable ? 'CHECK UNAVAILABLE' : 'CHECKING ROUTE'
  const routeExplanation = routeCheckRows.find(([, check]) => check.status === 'fail')?.[1].detail
    ?? routeCheckRows.find(([, check]) => check.status === 'unavailable')?.[1].detail
    ?? routeCheckRows.find(([, check]) => check.status === 'checking')?.[1].detail
  const currentHealth = position ? Number(position.healthFactor) / 10_000 : null
  const threshold = snapshot.baseThreshold ? Number(snapshot.baseThreshold) / 10_000 : 1.2
  const thresholdBps = snapshot.baseThreshold?.toLocaleString() ?? '—'
  const thresholdPosition = snapshot.baseThreshold === undefined ? 66.67 : Math.min(100, Number(snapshot.baseThreshold) / 18_000 * 100)
  const healthPercent = currentHealth === null ? 0 : Math.max(4, Math.min(100, currentHealth / 1.8 * 100))
  const chains = [
    { name: 'Base Sepolia', role: 'ORIGIN · RISK SIGNAL', id: '84532', data: snapshot.base, threshold: snapshot.baseThreshold, address: addresses.controller, color: 'mint' },
    { name: 'Reactive Lasna', role: 'REACTIVE · DECISION', id: '5318007', data: snapshot.lasna, threshold: snapshot.guardThreshold, address: addresses.guard, color: 'blue' },
    { name: 'Unichain Sepolia', role: 'DESTINATION · PROTECTION', id: '1301', data: snapshot.unichain, threshold: snapshot.vaultThreshold, address: addresses.vault, color: 'violet' },
  ]

  return <div className="app-shell">
    <aside className="sidebar">
      <a href="#overview" className="brand" onClick={() => setActiveNav('Overview')}><img src="/aegis-horizontal.svg" alt="Aegis Protocol" /></a>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="side-nav" aria-label="Main navigation">
        {[['Overview', 'grid'], ['Network route', 'nodes'], ['Activity', 'activity']].map(([label, icon]) => <a key={label} href={`#${label.toLowerCase().replace(' ', '-')}`} className={activeNav === label ? 'nav-item active' : 'nav-item'} onClick={() => setActiveNav(label)}><Icon name={icon as 'grid' | 'nodes' | 'activity'} />{label}{label === 'Activity' && activity.length > 0 && <span className="nav-count">{activity.length}</span>}</a>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="sidebar-protocol"><span className="tiny-shield"><Icon name="shield" size={15} /></span><div><strong>Reactive protection</strong><span>Testnet deployment</span></div><StatusDot status={routeReady} /></div>
        <div className="version-tag">AEGIS <span>·</span> TESTNET BUILD</div>
      </div>
    </aside>

    <main className="main-panel" id="overview">
      <header className="topbar">
        <a href="#overview" className="mobile-brand" aria-label="Aegis Protocol home"><img src="/aegis-mark.svg" alt="" /></a>
        <div className="breadcrumb"><span>Workspace</span><Icon name="chevron" size={14} /><strong>Overview</strong></div>
        <div className="top-actions"><div className="testnet-badge"><span className="badge-dot" /> TESTNET ENVIRONMENT</div><span className="top-divider" /><button className="icon-button refresh-button" onClick={() => void refresh()} aria-label="Refresh dashboard" title="Refresh dashboard"><Icon name="refresh" size={16} /></button><span className="updated-label">{lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Connecting…'}</span></div>
      </header>

      <div className="content-wrap">
        <section className="welcome-row">
          <div><div className="eyebrow"><span className="eyebrow-line" /> CROSS-CHAIN RISK INTELLIGENCE</div><h1>Protection, <span>in motion.</span></h1><p className="welcome-sub">Detect. React. Protect. Monitor your deployed safety route across three testnets.</p></div>
          <button className="refresh-cta" onClick={() => void refresh()} disabled={refreshing}><Icon name="refresh" size={15} />{refreshing ? 'Syncing…' : 'Sync network'}</button>
        </section>

        <section className="summary-grid" aria-label="Protection summary">
          <article className="summary-card hero-status-card">
            <div className="card-topline"><span className="card-label">PROTECTION ROUTE</span><span className={`route-state ${routeReady ? 'state-good' : routeHasFailure ? 'state-fail' : 'state-warn'}`}><StatusDot status={routeReady ? true : routeHasFailure ? false : null} />{routeLabel}</span></div>
            <div className="route-graphic" aria-label="Base Sepolia to Reactive Lasna to Unichain Sepolia">
              <div className="route-node"><span className="route-icon mint-icon"><Icon name="pulse" size={19} /></span><span className="route-copy"><b>Detect</b><small>Base Sepolia</small></span><StatusDot status={snapshot.base.status} /></div>
              <span className={`route-connector ${snapshot.subscription ? 'lit' : ''}`}><i /></span>
              <div className="route-node"><span className="route-icon blue-icon"><img src="/aegis-mark.svg" alt="" /></span><span className="route-copy"><b>React</b><small>Reactive Lasna</small></span><StatusDot status={snapshot.subscription} /></div>
              <span className={`route-connector ${snapshot.configMatch ? 'lit' : ''}`}><i /></span>
              <div className="route-node"><span className="route-icon violet-icon"><Icon name="shield" size={19} /></span><span className="route-copy"><b>Protect</b><small>Unichain Sepolia</small></span><StatusDot status={snapshot.unichain.status} /></div>
            </div>
            <div className={`card-footnote ${routeReady ? '' : routeHasFailure ? 'route-explanation-fail' : ''}`}><span className="pulse-ring"><i /></span>{routeReady ? 'All required route checks passed. The protection route is ready.' : routeExplanation}</div>
            <div className="route-check-list" aria-label="Route readiness checks">
              {routeCheckRows.map(([name, check]) => <div className="route-check-row" key={name}>
                <div className="route-check-heading"><CheckDot status={check.status} /><b>{name}</b><span className={`route-check-status check-${check.status}`}>{check.status.toUpperCase()}</span></div>
                <small>{check.detail}</small>
                {name === 'Active subscription' && <div className="subscription-evidence">
                  <small>rnk_getFilters{snapshot.subscriptionDiagnostic.httpStatus !== undefined ? ` · HTTP ${snapshot.subscriptionDiagnostic.httpStatus}` : ''}{snapshot.subscriptionDiagnostic.topLevelKeys ? ` · response: ${snapshot.subscriptionDiagnostic.topLevelKeys.join(', ') || 'none'}` : ''}{snapshot.subscriptionDiagnostic.resultKeys ? ` · result: ${snapshot.subscriptionDiagnostic.resultKeys.join(', ') || 'none'}` : ''}{snapshot.subscriptionDiagnostic.responseVersion ? ` · Version ${fieldSummary(snapshot.subscriptionDiagnostic.responseVersion)}` : ''}{snapshot.subscriptionDiagnostic.filtersSeen !== undefined ? ` · ${snapshot.subscriptionDiagnostic.filtersSeen} filter(s)` : ''}</small>
                  {snapshot.subscriptionDiagnostic.candidates?.map((candidate, index) => <small className="subscription-candidate" key={`candidate-${index}`}>
                    Candidate {index + 1}: ChainId {fieldSummary(candidate.chainId)}; Contract {fieldSummary(candidate.contract)}; Topic0 {fieldSummary(candidate.topic0)}; Configs {candidate.configs.map((config) => `${fieldSummary(config.contract)} RvmId ${fieldSummary(config.rvmId)} Active ${fieldSummary(config.active)}`).join(' | ') || 'none'}.
                  </small>)}
                </div>}
              </div>)}
            </div>
          </article>

          <article className="summary-card threshold-card">
            <div className="card-topline"><span className="card-label">RISK THRESHOLD</span><span className="live-label"><i /> ON-CHAIN</span></div>
            <div className="threshold-value">{thresholdBps}<small>bps</small></div>
            <div className="threshold-scale"><span>BASE SEPOLIA HEALTH FACTOR</span><div className="scale-track"><i style={{ left: `${thresholdPosition}%` }} /><b style={{ left: `${thresholdPosition}%` }}>TRIGGER &lt; {thresholdBps}</b></div><div className="scale-ends"><span>0</span><span>18,000 bps</span></div></div>
            <div className="threshold-bottom"><span>Three-chain threshold consistency</span><span className="match-indicator"><StatusDot status={snapshot.thresholdMatch} /> {snapshot.thresholdMatch === true ? 'MATCH' : snapshot.thresholdMatch === false ? 'MISMATCH' : 'CHECKING'}</span></div>
          </article>
        </section>

        <section className="section-block" id="network-route">
          <div className="section-heading"><div><div className="section-kicker">INFRASTRUCTURE</div><h2>Network route</h2></div><span className="section-caption">3 chains <span className="section-dot">·</span> 3 contracts</span></div>
          <div className="chain-grid">
            {chains.map((chain, index) => <article className={`chain-card ${chain.color}`} key={chain.id}>
              <div className="chain-card-head"><div className={`chain-mark ${chain.color}`}><Icon name={index === 0 ? 'pulse' : index === 1 ? 'nodes' : 'shield'} size={17} /></div><div className="chain-title"><h3>{chain.name}</h3><span>{chain.role}</span></div><span className="chain-live"><StatusDot status={chain.data.status} />{chain.data.status === 'online' ? 'LIVE' : chain.data.status === 'offline' ? 'OFFLINE' : '…'}</span></div>
              <div className="contract-row"><span>CONTRACT</span><a href={`${index === 0 ? baseUrl : index === 1 ? lasnaUrl : uniUrl}/address/${chain.address}`} target="_blank" rel="noreferrer">{shortAddress(chain.address)} <Icon name="external" size={12} /></a></div>
              <div className="chain-metrics"><div><span>CHAIN ID</span><b>{chain.id}</b></div><div><span>BLOCK HEIGHT</span><b>{formatBlock(chain.data.block)}</b></div><div><span>RISK THRESHOLD</span><b>{chain.threshold?.toLocaleString() ?? '—'} <small>BPS</small></b></div></div>
              <div className="chain-progress"><i /></div>
            </article>)}
          </div>
        </section>

        <section className="lower-grid">
          <article className="panel position-panel">
            <div className="section-heading compact"><div><div className="section-kicker">POSITION WATCH</div><h2>Risk monitor</h2></div><span className="read-only-tag"><span /> READ ONLY</span></div>
            <p className="panel-description">Look up a simulated position on Base Sepolia and check its protection state on Unichain.</p>
            <form className="position-search" onSubmit={(event) => { event.preventDefault(); void trackPosition() }}><label htmlFor="position-id">POSITION ID</label><div className="search-row"><div className="input-wrap"><span>#</span><input id="position-id" inputMode="numeric" value={positionId} onChange={(event) => setPositionId(event.target.value)} placeholder="Enter position ID" /></div><button type="submit" disabled={positionLoading}>{positionLoading ? 'Reading…' : 'Track position'}<Icon name="arrow" size={15} /></button></div></form>
            {positionError && <div className="inline-error">{positionError}</div>}
            {position ? <div className="position-result">
              <div className="position-result-head"><div><span className="result-caption">POSITION #{positionId}</span><h3>Vault {position.vaultId.toString()}</h3></div><span className={`protection-pill ${position.protected ? 'protected' : currentHealth !== null && currentHealth < threshold ? 'risk' : 'clear'}`}><StatusDot status={position.protected ? true : currentHealth !== null && currentHealth < threshold ? false : true} />{position.protected ? 'PROTECTED' : currentHealth !== null && currentHealth < threshold ? 'AT RISK' : 'HEALTHY'}</span></div>
              <div className="health-row"><div><span>HEALTH FACTOR</span><b>{currentHealth?.toFixed(2)}<small>x</small></b></div><div className="health-number">{position.healthFactor.toLocaleString()} <small>BPS</small></div></div><div className={`health-track ${currentHealth !== null && currentHealth < threshold ? 'danger' : ''}`}><i style={{ width: `${healthPercent}%` }} /><span style={{ left: `${threshold / 1.8 * 100}%` }} /></div><div className="health-legend"><span>0</span><span className="legend-threshold">Threshold {threshold.toFixed(2)}x</span><span>1.8x+</span></div>
              <div className="result-foot"><span>Origin state <b>Base Sepolia</b></span><span>Protection <b>{position.protected ? 'Active' : 'Not triggered'}</b></span></div>
            </div> : !positionError && <div className="position-empty"><div className="empty-visual"><div className="empty-ring ring-a"/><div className="empty-ring ring-b"/><span><Icon name="pulse" size={22} /></span></div><strong>Awaiting a position</strong><p>Enter a position ID to inspect its health factor and destination protection state.</p></div>}
          </article>

          <article className="panel reserve-panel">
            <div className="section-heading compact"><div><div className="section-kicker">CALLBACK RESERVES</div><h2>Reserve balances</h2></div><span className="reserve-indicator"><StatusDot status={(snapshot.guardDebt === 0n && snapshot.vaultDebt === 0n) ? true : null} />{snapshot.guardDebt === 0n && snapshot.vaultDebt === 0n ? 'NO DEBT' : 'VERIFYING'}</span></div>
            <p className="panel-description">Native-token reserves available to pay for reactive execution and delivery.</p>
            <div className="reserve-line"><div className="reserve-token react-token"><span>R</span></div><div className="reserve-info"><strong>Reactive reserve</strong><small>ReactiveGuard · lREACT</small></div><div className="reserve-value">{formatToken(snapshot.guardReserve)}<small>lREACT</small></div></div>
            <div className="reserve-line"><div className="reserve-token eth-token"><span>Ξ</span></div><div className="reserve-info"><strong>Callback reserve</strong><small>ProtectionVault · ETH</small></div><div className="reserve-value">{formatToken(snapshot.vaultReserve)}<small>ETH</small></div></div>
            <div className="gas-limit-row"><span>CALLBACK GAS LIMIT</span><b>{snapshot.callbackGas?.toLocaleString() ?? '—'} <small>GAS</small></b></div>
            <div className="reserve-divider" />
            <div className="reserve-bottom"><span><StatusDot status={snapshot.guardDebt === 0n && snapshot.vaultDebt === 0n ? true : null} /> Provider debt</span><strong>{formatToken(snapshot.guardDebt, 6)} <small>lREACT</small><i> / </i>{formatToken(snapshot.vaultDebt, 6)} <small>ETH</small></strong></div>
            <div className="reserve-hint"><Icon name="shield" size={14} /><span>Balances and debt are shown as reported by each provider. Callback fee sufficiency depends on future execution costs.</span></div>
          </article>
        </section>

        <section className="panel simulator-panel" aria-labelledby="protection-simulator-title">
          <div className="section-heading compact simulator-heading">
            <div><div className="section-kicker">SAFE CONTRACT PREVIEW</div><h2 id="protection-simulator-title">Protection Simulator</h2></div>
            <span className="simulator-readonly-badge"><span /> READ-ONLY SIMULATION</span>
          </div>
          <p className="panel-description simulator-subtitle">Test how Aegis protects vault operations.</p>
          <p className="simulator-explanation">Each attempt uses <code>eth_call</code> on Unichain Sepolia. No transaction is signed or broadcast, and no on-chain state changes. <code>borrow()</code> and <code>withdraw()</code> are demo accounting methods—not real lending operations or asset transfers.</p>

          <div className="simulator-mechanism">
            <h3>What this demonstrates</h3>
            <p>Aegis monitors demo position health factors on Base Sepolia. When a position crosses the configured risk threshold, ReactiveGuard detects the event and requests a cross-chain callback. ProtectionVault activates protection for the corresponding Unichain vault, rejecting borrow and withdraw calls while unaffected vaults remain operational. This demo does not protect real lending positions or prevent liquidations.</p>
            <div className="simulator-flow" aria-label="Risk detected, cross-chain callback, protection activated, operations blocked">
              <span className="simulator-flow-step">Risk detected</span><span className="simulator-flow-arrow" aria-hidden="true">→</span>
              <span className="simulator-flow-step">Cross-chain callback</span><span className="simulator-flow-arrow" aria-hidden="true">→</span>
              <span className="simulator-flow-step">Protection activated</span><span className="simulator-flow-arrow" aria-hidden="true">→</span>
              <span className="simulator-flow-step">Operations blocked</span>
            </div>
          </div>

          <div className="simulator-vaults" role="group" aria-label="Select a demo vault">
            {([9001n, 9002n] as const).map((vaultId) => {
              const key = vaultId.toString() as '9001' | '9002'
              const status = vaultProtection[key]
              const label = status.status === 'active' ? 'ACTIVE' : status.status === 'inactive' ? 'INACTIVE' : status.status === 'unavailable' ? 'UNAVAILABLE' : 'CHECKING'
              return <button
                type="button"
                className={`simulator-vault-option ${simulatorVaultId === vaultId ? 'selected' : ''}`}
                key={key}
                aria-pressed={simulatorVaultId === vaultId}
                disabled={simulationInProgress !== null}
                onClick={() => chooseSimulatorVault(vaultId)}
              >
                <span className="simulator-vault-top"><strong>Vault {key}</strong><span className={`simulator-protection-state protection-${status.status}`}>{label}</span></span>
                <span className="simulator-vault-description">{vaultId === 9001n ? 'Protected by Aegis.' : 'Unprotected comparison vault.'}</span>
                {status.detail && <span className="simulator-vault-error">{status.detail}</span>}
              </button>
            })}
          </div>

          <div className="simulator-action-row">
            <div className="simulator-call-summary"><span>SELECTED VAULT</span><strong>{simulatorVaultId.toString()}</strong><i>·</i><span>AMOUNT</span><strong>1</strong><small>demo unit</small></div>
            <div className="simulator-actions">
              <button type="button" className="simulator-button" disabled={simulationInProgress !== null} onClick={() => void simulateVaultOperation('borrow')}>
                {simulationInProgress === 'borrow' ? 'Simulating…' : 'Try Borrow'}
              </button>
              <button type="button" className="simulator-button secondary" disabled={simulationInProgress !== null} onClick={() => void simulateVaultOperation('withdraw')}>
                {simulationInProgress === 'withdraw' ? 'Simulating…' : 'Try Withdraw'}
              </button>
            </div>
          </div>

          {simulationInProgress && <div className="simulator-pending" role="status">Running {simulationInProgress} simulation for vault {simulatorVaultId.toString()}…</div>}
          {simulationResult && <div className={`simulator-result result-${simulationResult.status}`} role="status" aria-live="polite">
            <div className="simulator-result-heading"><span className="simulator-result-dot" /><strong>{simulationResult.title}</strong><span>{simulationResult.operation.toUpperCase()} · VAULT {simulationResult.vaultId.toString()}</span></div>
            <p className="simulator-result-explanation">{simulationResult.explanation}</p>
            <p className="simulator-result-technical"><b>Technical detail</b>{simulationResult.technical}</p>
          </div>}
        </section>

        <section className="panel activity-panel" id="activity">
          <div className="section-heading compact"><div><div className="section-kicker">ON-CHAIN TRACE</div><h2>Recent activity</h2></div><div className="activity-right"><span className={`activity-status ${activityStatus}`}><i />{activityStatus === 'empty' ? 'NO EVENTS' : activityStatus.toUpperCase()}</span><span className="auto-refresh"><i /> AUTO-REFRESH · 25S</span><button className="text-button" onClick={() => void refresh()}>View latest <Icon name="arrow" size={14} /></button></div></div>
          <div className="activity-table-head"><span>EVENT</span><span>NETWORK</span><span>BLOCK</span><span>TRANSACTION</span></div>
          {activityFailures.length > 0 && <div className={`activity-query-warning ${activityStatus}`} role="status"><strong>{activityStatus === 'partial' ? 'Partial activity results.' : 'Activity unavailable.'}</strong> {activityFailures.map(activityFailureText).join(' · ')}</div>}
          {activity.length > 0 ? <div className="activity-list">{activity.map((item) => <a className="activity-row" href={`${item.href}/tx/${item.hash}`} target="_blank" rel="noreferrer" key={item.key}><span className="event-cell"><i className={`event-marker ${item.tone}`} /><span><b>{item.title}</b><small>{item.detail}</small></span></span><span className="network-cell">{item.network}</span><span className="block-cell">{formatBlock(item.block)}</span><span className="hash-cell">{shortAddress(item.hash)} <Icon name="external" size={12} /></span></a>)}</div>
            : activityStatus === 'checking' ? <div className="activity-empty"><span className="activity-empty-icon"><Icon name="activity" size={18} /></span><div><strong>Checking recent events…</strong><p>Querying the configured block window in provider-safe chunks.</p></div></div>
            : activityStatus === 'unavailable' ? <div className="activity-empty"><span className="activity-empty-icon"><Icon name="activity" size={18} /></span><div><strong>Recent activity unavailable</strong><p>No event-query chunks succeeded. Retry the dashboard sync before treating the event window as empty.</p></div></div>
            : activityStatus === 'partial' ? <div className="activity-empty"><span className="activity-empty-icon"><Icon name="activity" size={18} /></span><div><strong>Partial activity results</strong><p>Some chunks succeeded, but failed ranges are listed above; this is not a complete event window.</p></div></div>
            : <div className="activity-empty"><span className="activity-empty-icon"><Icon name="activity" size={18} /></span><div><strong>No risk events in the configured window</strong><p>Every chunk queried successfully across all three networks.</p></div><span className="watching-tag"><i /> WATCHING</span></div>}
        </section>

        <footer className="footer"><span>© 2026 Aegis Protocol <i>·</i> Reactive Network hackathon</span><span><Icon name="shield" size={13} /> DEMO ENVIRONMENT — NO REAL ASSETS</span></footer>
      </div>
    </main>
  </div>
}

export default App
