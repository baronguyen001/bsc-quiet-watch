// A local RPC endpoint for the user's own wallet. The wallet signs; this only passes requests on through the mixnet.
const SEND = 'eth_sendRawTransaction';
const ALLOWED = new Set([
  SEND, 'eth_blockNumber', 'eth_call', 'eth_estimateGas', 'eth_feeHistory', 'eth_gasPrice', 'eth_getBalance',
  'eth_getBlockByHash', 'eth_getBlockByNumber', 'eth_getCode', 'eth_getStorageAt', 'eth_getTransactionByHash',
  'eth_getTransactionCount', 'eth_getTransactionReceipt', 'eth_maxPriorityFeePerGas',
]);
const MAX_BATCH = 50;

/** `upstream(method, params)` returns a result or throws. `sent` holds the hashes of transactions passed on here. */
export function createRelay(upstream, chainId) {
  const sent = new Set();
  const answer = async (request) => {
    const id = request?.id ?? null;
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    const { method, params = [] } = request ?? {};
    // Wallets ask for these all the time and the answer never changes.
    if (method === 'eth_chainId') return { jsonrpc: '2.0', id, result: `0x${chainId.toString(16)}` };
    if (method === 'net_version') return { jsonrpc: '2.0', id, result: String(chainId) };
    if (!ALLOWED.has(method)) return fail(-32601, 'This method is not passed on.');
    try {
      const result = await upstream(method, params);
      if (method === SEND) sent.add(String(result).toLowerCase());
      return { jsonrpc: '2.0', id, result };
    } catch (error) {
      return fail(error.code ?? -32000, error.message);
    }
  };
  return {
    sent,
    async handle(text) {
      let body;
      try { body = JSON.parse(text); } catch { return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON.' } }; }
      if (!Array.isArray(body)) return answer(body);
      if (!body.length || body.length > MAX_BATCH) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: `Send 1 to ${MAX_BATCH} requests.` } };
      return Promise.all(body.map(answer));
    },
  };
}
