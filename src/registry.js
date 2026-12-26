// Addresses on BNB Smart Chain mainnet. test/live.mjs checks them against the chain.
export const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';

export const TOKENS = [
  { symbol: 'USDT', address: '0x55d398326f99059ff775485246999027b3197955', decimals: 18 },
  { symbol: 'USDC', address: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', decimals: 18 },
  { symbol: 'WBNB', address: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', decimals: 18 },
  { symbol: 'BTCB', address: '0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c', decimals: 18 },
  { symbol: 'ETH', address: '0x2170ed0880ac9a755fd29b2688956bd959f933f8', decimals: 18 },
  { symbol: 'Cake', address: '0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82', decimals: 18 },
];

export const SPENDERS = [
  { name: 'PancakeSwap V2 router', address: '0x10ed43c718714eb63d5aa57b78b54704e256024e' },
  { name: 'PancakeSwap smart router', address: '0x13f4ea83d0bd40e75c8222255bc855a974568dd4' },
  // Uniswap and PancakeSwap each deployed their own Permit2 on BNB Chain.
  { name: 'Uniswap Permit2', address: '0x000000000022d473030f116ddee9f6b43ac78ba3' },
  { name: 'PancakeSwap Permit2', address: '0x31c2f6fcff4f8759b3bd5bf0e1084a055615c768' },
  { name: '1inch router v5', address: '0x1111111254eeb25477b68fb85ed929f73a960582' },
  { name: '1inch router v6', address: '0x111111125421ca6dc452d289314280a0f8842a65' },
];

export const MAINNET = {
  id: 56, name: 'BNB Smart Chain', stateRpc: 'https://bsc-dataseed.bnbchain.org', eventsRpc: 'https://rpc-bsc.48.club', tokens: TOKENS, spenders: SPENDERS,
};

// For trying the revoke flow with coins that have no value. Multicall3 has the same address there.
export const TESTNET = {
  id: 97,
  name: 'BNB Smart Chain Testnet',
  stateRpc: 'https://bsc-testnet-dataseed.bnbchain.org',
  eventsRpc: 'https://bsc-testnet-rpc.publicnode.com',
  tokens: [
    { symbol: 'WBNB', address: '0xae13d989dac2f0debff460ac112a837c89baa7cd', decimals: 18 },
    { symbol: 'USDT', address: '0x337610d27c682e347c9cd60bd4b3b107c9d34ddd', decimals: 18 },
  ],
  spenders: [{ name: 'Uniswap Permit2', address: '0x000000000022d473030f116ddee9f6b43ac78ba3' }],
};
