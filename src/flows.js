import { MAINNET, TESTNET } from './registry.js';
import { createRpc, newSpenders, scanWallet } from './scan.js';

const host = (url) => new URL(url).host;

// `report` sends the same requests on a direct connection to compare latency, so it must never use the reader's wallet.
export const REPORT_WALLET = '0x0000000000000000000000000000000000000000';

/** The requests `report` runs and times, first through the mixnet and then on a direct connection. */
export const TIMED_FLOWS = [
  { name: 'Wallet scan', host: host(MAINNET.stateRpc), run: (f) => scanWallet(createRpc(f, MAINNET.stateRpc), REPORT_WALLET) },
  { name: 'New approvals', host: host(MAINNET.eventsRpc), run: (f) => newSpenders(createRpc(f, MAINNET.eventsRpc), REPORT_WALLET) },
  { name: 'Block number', host: host(MAINNET.stateRpc), run: (f) => createRpc(f, MAINNET.stateRpc)('eth_blockNumber', []) },
];

/** Every outbound flow of the agent. `run` says whether this report exercised it. */
export function listFlows(echo, otherEchoes) {
  const simulated = 'no, tested with a simulated wallet';
  return [
    ...TIMED_FLOWS.map((f) => ({ name: f.name, host: f.host, path: 'mixnet', run: 'yes', why: 'App traffic of `check` and `watch`' })),
    { name: 'Requests from your wallet', host: host(MAINNET.stateRpc), path: 'mixnet', run: simulated, why: 'Only if your wallet uses the local RPC of `watch --port`' },
    { name: 'Signed revoke transaction', host: host(MAINNET.stateRpc), path: 'mixnet', run: simulated, why: 'Your wallet signs it and sends it to the local RPC' },
    { name: 'Revoke status', host: host(MAINNET.stateRpc), path: 'mixnet', run: simulated, why: 'Reads the receipt and the allowance until it is 0' },
    { name: 'The same flows on testnet', host: `${host(TESTNET.stateRpc)}, ${host(TESTNET.eventsRpc)}`, path: 'mixnet', run: 'no', why: 'Only with `watch --testnet`' },
    { name: 'Source IP check', host: echo, path: 'mixnet, then clearnet', run: 'yes', why: 'Only in `report` and `verify`, to compare the two addresses' },
    { name: 'Source IP check, fallback', host: otherEchoes.join(', '), path: 'mixnet, then clearnet', run: 'no', why: 'Only if the service above does not answer' },
    { name: 'Network topology', host: 'validator.nymtech.net', path: 'clearnet', run: 'yes', why: 'The client needs it before it can build a mixnet packet' },
    { name: 'Entry gateway', host: 'one Nym gateway, changes per run', path: 'clearnet', run: 'yes', why: 'Carries the encrypted mixnet packets' },
    { name: 'Direct baseline', host: [...new Set(TIMED_FLOWS.map((f) => f.host))].join(', '), path: 'clearnet', run: 'yes', why: 'Only in `report`, to compare latency. Asks about the zero address, never about your wallet' },
    { name: 'Guard test', host: host(MAINNET.eventsRpc), path: 'clearnet', run: 'no', why: 'Only in `verify`: one block number request, sent directly on purpose' },
  ];
}
