// Checks the registry against BNB Chain. Uses a direct connection: npm test does not run it, and the only address it scans is the zero address.
import { TOKENS, SPENDERS, MULTICALL3 } from '../src/registry.js';
import { SELECTOR } from '../src/abi.js';
import { createRpc, scanWallet } from '../src/scan.js';

const rpc = createRpc(fetch, 'https://bsc-dataseed.bnbchain.org');
const call = (to, selector) => rpc('eth_call', [{ to, data: `0x${selector}` }, 'latest']);
let bad = 0;
for (const t of TOKENS) {
  const symbol = Buffer.from((await call(t.address, '95d89b41')).slice(130), 'hex').toString().replace(/\0/g, '');
  const decimals = Number(await call(t.address, SELECTOR.decimals));
  const ok = symbol === t.symbol && decimals === t.decimals;
  bad += !ok;
  console.log(ok ? 'ok ' : 'BAD', t.symbol, symbol, decimals);
}
for (const s of [...SPENDERS, { name: 'Multicall3', address: MULTICALL3 }]) {
  const size = ((await rpc('eth_getCode', [s.address, 'latest'])).length - 2) / 2;
  bad += size === 0;
  console.log(size ? 'ok ' : 'BAD', s.name, size, 'bytes');
}
const scan = await scanWallet(rpc, '0x0000000000000000000000000000000000000000');
bad += scan.unread.length;
console.log(scan.unread.length ? 'BAD' : 'ok ', 'full scan of the zero address', scan.unread.join(', '));
process.exitCode = bad ? 1 : 0;
