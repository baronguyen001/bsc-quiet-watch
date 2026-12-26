import { SELECTOR, asUint, decodeAggregate3, encodeAggregate3, encodeCall, normalizeAddress } from './abi.js';
import { MAINNET, MULTICALL3 } from './registry.js';

const APPROVAL_TOPIC = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
const MAX_LOG_RANGE = 200; // the events RPC serves only the latest 250 blocks, about two minutes

/** JSON-RPC over the fetch it is given. There is no fallback to another transport. */
export function createRpc(fetchFn, url, { timeoutMs = 45_000 } = {}) {
  return async (method, params) => {
    const send = () => fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    // The first request after an idle minute can fail on a connection the server has closed. Reads are safe to repeat, and a signed
    // transaction has a fixed nonce and hash, so sending it twice cannot run it twice.
    const response = await send().catch((error) => {
      if (error?.name === 'TimeoutError') throw error;
      return send();
    });
    if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
    const body = await response.json();
    if (body.error || body.result === undefined) throw Object.assign(new Error(`${method}: ${body.error?.message ?? 'no result'}`), { code: body.error?.code });
    return body.result;
  };
}

/** One wallet per request, so the RPC provider is not handed a list of related wallets. */
export async function scanWallet(rpc, wallet, extraSpenders = [], { tokens, spenders: listed } = MAINNET) {
  const owner = normalizeAddress(wallet);
  const known = new Map(listed.map((s) => [s.address, s.name]));
  const spenders = [...new Set([...known.keys(), ...extraSpenders.map(normalizeAddress)])];
  const calls = [
    { target: MULTICALL3, data: encodeCall(SELECTOR.getBlockNumber) },
    { target: MULTICALL3, data: encodeCall(SELECTOR.getEthBalance, owner) },
  ];
  for (const token of tokens) {
    calls.push({ target: token.address, data: encodeCall(SELECTOR.balanceOf, owner) });
    calls.push({ target: token.address, data: encodeCall(SELECTOR.totalSupply) });
    for (const spender of spenders) calls.push({ target: token.address, data: encodeCall(SELECTOR.allowance, owner, spender) });
  }
  const raw = await rpc('eth_call', [{ to: MULTICALL3, data: encodeAggregate3(calls) }, 'latest']);
  const results = decodeAggregate3(raw).map(asUint);
  if (results.length !== calls.length || results[0] === null) throw new Error('Unexpected Multicall3 response.');

  let i = 2;
  const balances = [{ symbol: 'BNB', decimals: 18, amount: results[1] }];
  const approvals = [];
  const unread = results[1] === null ? ['BNB balance'] : [];
  for (const token of tokens) {
    const balance = results[i++];
    const supply = results[i++];
    balances.push({ symbol: token.symbol, decimals: token.decimals, amount: balance });
    if (balance === null) unread.push(`${token.symbol} balance`);
    if (supply === null) unread.push(`${token.symbol} supply`);
    for (const spender of spenders) {
      const amount = results[i++];
      if (amount === null) unread.push(`${token.symbol} allowance`);
      else if (amount > 0n) {
        // More than every token in existence is unlimited in practice, whatever constant the app used.
        const unlimited = supply === null ? null : amount >= supply;
        approvals.push({
          token: token.symbol, decimals: token.decimals, spender, name: known.get(spender) ?? null,
          amount, unlimited, atRisk: unlimited === false || balance === null ? null : balance,
        });
      }
    }
  }
  return {
    wallet: owner, block: Number(results[0]), balances, approvals, unread: [...new Set(unread)],
  };
}

/** Spenders the wallet approved between two blocks. Finds spenders that are not in the registry. */
export async function newSpenders(rpc, wallet, fromBlock, { tokens } = MAINNET) {
  const owner = normalizeAddress(wallet);
  const head = Number(await rpc('eth_blockNumber', []));
  const wanted = Math.min(fromBlock ?? head, head);
  const start = Math.max(wanted, head - MAX_LOG_RANGE);
  const logs = await rpc('eth_getLogs', [{
    fromBlock: `0x${start.toString(16)}`,
    toBlock: `0x${head.toString(16)}`,
    address: tokens.map((t) => t.address),
    topics: [APPROVAL_TOPIC, `0x${owner.slice(2).padStart(64, '0')}`],
  }]);
  return { spenders: [...new Set(logs.map((log) => `0x${log.topics[2].slice(26)}`.toLowerCase()))], next: head + 1, missed: start - wanted };
}
