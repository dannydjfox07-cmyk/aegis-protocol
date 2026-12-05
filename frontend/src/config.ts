import { createPublicClient, defineChain, http, parseAbi } from 'viem'
import { baseSepolia } from 'viem/chains'

export const addresses = {
  controller: '0xc127310808c4af4298a186776538759c69dce4de' as const,
  guard: '0xc127310808c4af4298a186776538759c69dce4de' as const,
  vault: '0xc127310808c4af4298a186776538759c69dce4de' as const,
  system: '0x8888888888888888888888888888888888888888' as const,
  callbackProxy: '0x775c9B990ADe401060B78D0e98684eEf8d2466C1' as const,
}

// Keep the dashboard's existing recent-event lookback while paging each provider's RPC limits.
export const ACTIVITY_LOOKBACK_BLOCKS = 1_200n
export const ACTIVITY_CHUNK_BLOCKS = {
  base: 200n,
  lasna: 1_000n,
  unichain: 1_000n,
} as const

export const lasna = defineChain({ id: 5_318_007, name: 'Reactive Lasna', nativeCurrency: { name: 'Reactive Testnet Token', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } }, testnet: true })
export const unichainSepolia = defineChain({ id: 1_301, name: 'Unichain Sepolia', nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia.unichain.org'] } }, blockExplorers: { default: { name: 'Uniscan Sepolia', url: 'https://sepolia.uniscan.xyz' } }, testnet: true })

export const clients = {
  base: createPublicClient({ chain: baseSepolia, transport: http() }),
  lasna: createPublicClient({ chain: lasna, transport: http() }),
  unichain: createPublicClient({ chain: unichainSepolia, transport: http() }),
}

export const controllerAbi = parseAbi([
  'function riskThresholdBps() view returns (uint256)',
  'function positions(uint256) view returns (uint256 vaultId, uint256 healthFactorBps, bool exists)',
  'event PositionCreated(uint256 indexed positionId, uint256 indexed vaultId, uint256 healthFactorBps)',
  'event HealthFactorUpdated(uint256 indexed positionId, uint256 indexed vaultId, uint256 healthFactorBps)',
  'event RiskThresholdCrossed(uint256 indexed positionId, uint256 indexed vaultId, uint256 healthFactorBps, uint256 thresholdBps)',
])
export const guardAbi = parseAbi([
  'function originChainId() view returns (uint256)', 'function originController() view returns (address)',
  'function destinationChainId() view returns (uint256)', 'function protectionVault() view returns (address)',
  'function riskThresholdBps() view returns (uint256)', 'function callbackGasLimit() view returns (uint64)',
  'event ProtectionVaultConfigured(address indexed protectionVault)',
  'event ProtectionCallbackAttempted(bytes32 indexed eventId, uint256 indexed positionId, uint256 indexed vaultId, uint256 healthFactorBps, uint8 attempt, uint64 gasLimit)',
  'event CallbackRequestFailed(bytes32 indexed eventId, uint8 attempt, bytes reason)',
])
export const vaultAbi = parseAbi([
  'function riskThresholdBps() view returns (uint256)', 'function protectionActive(uint256 vaultId) view returns (bool paused)',
  'function borrow(uint256 vaultId_, uint256 amount_)', 'function withdraw(uint256 vaultId_, uint256 amount_)',
  'error VaultProtected(uint256 vaultId)',
  'function _CALLBACK_SENDER() view returns (address)', 'function _SERVICE_PROVIDER() view returns (address)',
  'event ProtectionTriggered(bytes32 indexed eventId, uint256 indexed vaultId, uint256 indexed positionId, uint256 healthFactorBps, address reactiveSender)',
])
export const providerAbi = parseAbi(['function reserves(address) view returns (uint256)', 'function debt(address) view returns (uint256)'])
