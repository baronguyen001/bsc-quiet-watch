import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadState, saveState } from '../src/state.js';
import { asUint, decodeAggregate3, encodeAggregate3, encodeCall, normalizeAddress, SELECTOR } from '../src/abi.js';
import { compare, formatAmount, level } from '../src/alerts.js';
import { SPENDERS, TOKENS } from '../src/registry.js';
import { TESTNET } from '../src/registry.js';
import { REPORT_WALLET, TIMED_FLOWS, listFlows } from '../src/flows.js';
import { createRelay } from '../src/relay.js';
import { maskIp, renderReport, renderVerify, watchSockets } from '../src/route.js';
import { createRpc, newSpenders, scanWallet } from '../src/scan.js';
import { renderPage, startServer } from '../src/server.js';

const WALLET = `0x${'ab'.repeat(20)}`;
const STRANGER = `0x${'cd'.repeat(20)}`;
const w = (v) => BigInt(v).toString(16).padStart(64, '0');

function encodeResults(items) {
  const tuples = items.map((v) => (v === null ? w(0) + w(64) + w(0) : w(1) + w(64) + w(32) + w(v)));
  let offset = items.length * 32;
  const offsets = tuples.map((t) => { const o = w(offset); offset += t.length / 2; return o; });
  return `0x${w(32)}${w(items.length)}${offsets.join('')}${tuples.join('')}`;
}

// A small chain: answers the calls found in the request, so encoding is tested too.
function fakeChain({ allowances = {}, balances = {}, fail = [] } = {}) {
  return async (method, params) => {
    assert.equal(method, 'eth_call');
    const hex = params[0].data.slice(10);
    const at = (byte) => Number(BigInt(`0x${hex.slice(byte * 2, byte * 2 + 64)}`));
    const count = at(32);
    return encodeResults(Array.from({ length: count }, (_, i) => {
      const tuple = 64 + at(64 + i * 32);
      const target = `0x${hex.slice(tuple * 2 + 24, tuple * 2 + 64)}`;
      const size = at(tuple + 96);
      const data = hex.slice((tuple + 128) * 2, (tuple + 128 + size) * 2);
      const symbol = TOKENS.find((t) => t.address === target)?.symbol;
      const selector = data.slice(0, 8);
      if (selector === SELECTOR.getBlockNumber) return 123;
      if (selector === SELECTOR.getEthBalance) return balances.BNB ?? 0;
      if (selector === SELECTOR.totalSupply) return 1_000_000;
      if (selector === SELECTOR.balanceOf) return balances[symbol] ?? 0;
      assert.equal(selector, SELECTOR.allowance);
      if (fail.includes(symbol)) return null;
      return allowances[`${symbol}:0x${data.slice(-40)}`] ?? 0;
    }));
  };
}

test('address input is checked and never echoed', () => {
  assert.equal(normalizeAddress(` ${WALLET.toUpperCase().replace('0X', '0x')} `), WALLET);
  const long = `0x${'9'.repeat(64)}`;
  assert.throws(() => normalizeAddress(long), (e) => !e.message.includes('999'));
});

test('multicall encoding matches the ABI layout', () => {
  const data = encodeAggregate3([{ target: WALLET, data: encodeCall(SELECTOR.totalSupply) }]);
  assert.equal(data, `0x82ad56cb${w(32)}${w(1)}${w(32)}${w(WALLET)}${w(1)}${w(96)}${w(4)}18160ddd${'0'.repeat(56)}`);
  assert.deepEqual(decodeAggregate3(encodeResults([7, null])).map(asUint), [7n, null]);
  assert.throws(() => decodeAggregate3('0x'), /Truncated/);
});

test('scan finds unlimited and limited approvals', async () => {
  const pancake = SPENDERS[0].address;
  const scan = await scanWallet(fakeChain({
    allowances: { [`USDT:${pancake}`]: 2n ** 256n - 1n, [`Cake:${STRANGER}`]: 50 }, balances: { USDT: 900, BNB: 5 },
  }), WALLET, [STRANGER]);
  assert.equal(scan.block, 123);
  assert.equal(scan.balances[0].amount, 5n);
  assert.deepEqual(scan.approvals.map((a) => [a.token, a.name, a.unlimited, level(a)]), [
    ['USDT', 'PancakeSwap V2 router', true, 'high'], ['Cake', null, false, 'high'],
  ]);
});

test('a failed read is reported, not taken for a revoke', async () => {
  const allowances = { [`USDT:${SPENDERS[0].address}`]: 10 };
  const before = await scanWallet(fakeChain({ allowances }), WALLET);
  const broken = compare(before, await scanWallet(fakeChain({ allowances, fail: ['USDT'] }), WALLET));
  assert.deepEqual(broken.map((a) => a.text), ['Could not read: USDT allowance']);
  const still = await scanWallet(fakeChain({ allowances, fail: ['USDT'] }), WALLET);
  assert.deepEqual(compare(still, still), []);
  const closed = compare(before, await scanWallet(fakeChain(), WALLET));
  assert.match(closed[0].text, /^Approval closed/);
});

test('alerts on changes only', async () => {
  const one = await scanWallet(fakeChain({ balances: { USDT: 10n ** 18n } }), WALLET);
  assert.deepEqual(compare(one, one), []);
  const two = await scanWallet(fakeChain({ allowances: { [`USDT:${STRANGER}`]: 1 } }), WALLET, [STRANGER]);
  assert.deepEqual(compare(one, two).map((a) => a.level), ['high', 'medium']);
  assert.equal(formatAmount(15n * 10n ** 17n, 18), '1.5');
  assert.equal(formatAmount(1n, 18), '<0.0001');
});

test('new spenders come from logs, and gaps are counted', async () => {
  let filter;
  const rpc = async (method, params) => {
    if (method === 'eth_blockNumber') return '0x2710';
    [filter] = params;
    return [{ topics: ['0x', '0x', `0x${STRANGER.slice(2).padStart(64, '0')}`] }];
  };
  assert.deepEqual(await newSpenders(rpc, WALLET, 1000), { spenders: [STRANGER], next: 10_001, missed: 8800 });
  assert.deepEqual([Number(filter.fromBlock), Number(filter.toBlock)], [9800, 10_000]);
  assert.deepEqual(await newSpenders(rpc, WALLET, 10_001), { spenders: [STRANGER], next: 10_001, missed: 0 });
});

test('rpc failure never falls back to the direct path', async (t) => {
  const direct = t.mock.method(globalThis, 'fetch', async () => { throw new Error('must not be called'); });
  await assert.rejects(createRpc(async () => { throw new Error('tunnel down'); }, 'https://rpc.invalid')('eth_blockNumber', []), /tunnel down/);
  await assert.rejects(createRpc(async () => Response.json({ error: { message: 'limit' } }), 'https://rpc.invalid')('x', []), /limit/);
  assert.equal(direct.mock.callCount(), 0);
});

test('a direct connection is caught as a bypass', async () => {
  const target = net.createServer((s) => s.end()).listen(0, '127.0.0.1');
  await new Promise((r) => { target.once('listening', r); });
  const seen = [];
  const sockets = watchSockets((h) => seen.push(h));
  sockets.setPhase('app');
  await fetch(`http://127.0.0.1:${target.address().port}`).catch(() => {});
  sockets.stop();
  target.close();
  assert.deepEqual(seen, ['127.0.0.1']);
  const report = renderReport({ date: 'd', node: 'n', flows: [], ipDiffers: true, echo: 'e', bypass: [...sockets.bypass], setupHosts: [], setupMs: 1, rounds: 1, latency: [] });
  assert.match(report, /FAIL: direct connections to 127\.0\.0\.1/);
});

test('page is local only and escapes text', async () => {
  const page = renderPage({ scans: [], log: [{ level: 'low', time: 't', text: '<script>' }], status: 'ok' });
  assert.ok(!page.includes('<script>'));
  const server = await startServer(() => ({ scans: [], log: [], status: 'ok' }), 0);
  const { port } = server.address();
  const http = await import('node:http');
  const get = (host) => new Promise((resolve) => { http.get({ port, host: '127.0.0.1', headers: { host } }, (r) => { r.resume(); resolve(r.statusCode); }); });
  assert.deepEqual([await get(`127.0.0.1:${port}`), await get('evil.example')], [200, 403]);
  server.close();
});

test('relay passes on wallet requests, remembers what it sent and refuses the rest', async () => {
  const seen = [];
  const relay = createRelay(async (method) => {
    seen.push(method);
    if (method === 'eth_call') throw Object.assign(new Error('reverted'), { code: 3 });
    return method === 'eth_sendRawTransaction' ? '0xABC' : '0x1';
  }, 97);
  const ask = (method, id = 1) => relay.handle(JSON.stringify({ jsonrpc: '2.0', id, method, params: [] }));
  assert.equal((await ask('eth_chainId')).result, '0x61');
  for (const method of ['eth_accounts', 'eth_sign', 'eth_sendTransaction', 'personal_sign', 'debug_traceCall', 'constructor']) {
    assert.equal((await ask(method)).error.code, -32601, method);
  }
  assert.deepEqual(seen, []);
  assert.deepEqual(await ask('eth_call', 7), { jsonrpc: '2.0', id: 7, error: { code: 3, message: 'reverted' } });
  assert.equal(relay.sent.size, 0);
  assert.equal((await ask('eth_sendRawTransaction')).result, '0xABC');
  assert.ok(relay.sent.has('0xabc'));
  const batch = await relay.handle(JSON.stringify([{ id: 1, method: 'net_version' }, null, { id: 2, method: 'eth_blockNumber' }]));
  assert.deepEqual(batch.map((r) => r.result ?? r.error.code), ['97', -32601, '0x1']);
  assert.equal((await relay.handle('{')).error.code, -32700);
  assert.equal((await relay.handle('[]')).error.code, -32600);
});

test('revoke page sets the allowance to 0, and other websites cannot use the relay', async () => {
  const server = await startServer(() => ({ scans: [], log: [], status: 'ok' }), 0, {
    chain: TESTNET, relay: createRelay(async () => '0x1', 97), status: async ({ hash, token }) => ({ hash, token: token.symbol }),
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const query = new URLSearchParams({ owner: WALLET, token: 'WBNB', spender: STRANGER });
  const html = await (await fetch(`${base}/revoke?${query}`)).text();
  assert.ok(html.includes(`data-call="0x095ea7b3${w(STRANGER)}${w(0)}"`));
  assert.ok(html.includes(`data-token="${TESTNET.tokens[0].address}"`) && html.includes('data-chain="97"'));
  assert.ok(html.includes(`${base}/rpc`));
  const bad = await fetch(`${base}/revoke?${new URLSearchParams({ owner: '"><script>', token: 'WBNB', spender: STRANGER })}`);
  assert.equal(bad.status, 400);
  assert.ok(!(await bad.text()).includes('<script>'));
  assert.equal((await fetch(`${base}/revoke?owner=${WALLET}&token=NOPE&spender=${STRANGER}`)).status, 400);
  const post = (headers) => fetch(`${base}/rpc`, { method: 'POST', headers, body: '{"id":1,"method":"eth_blockNumber"}' });
  assert.equal((await post({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ origin: 'null' })).status, 403);
  assert.equal((await (await post({ origin: 'chrome-extension://abc' })).json()).result, '0x1');
  assert.equal((await (await post({})).json()).result, '0x1');
  const status = await fetch(`${base}/status?${query}&hash=0x${'A'.repeat(64)}`);
  assert.deepEqual(await status.json(), { hash: `0x${'a'.repeat(64)}`, token: 'WBNB' });
  assert.equal((await fetch(`${base}/status?${query}&hash=1`)).status, 400);
  server.close();
});

test('a dropped connection is retried once, a timeout and an RPC error are not', async () => {
  const rpcWith = (...steps) => {
    let calls = 0;
    const rpc = createRpc(async () => {
      const step = steps[calls];
      calls += 1;
      if (step instanceof Error) throw step;
      return { ok: true, json: async () => step };
    }, 'https://rpc.example');
    return { rpc, count: () => calls };
  };
  const dropped = new Error('hyper error: operation was canceled');
  const once = rpcWith(dropped, { result: '0x1' });
  assert.equal(await once.rpc('eth_blockNumber', []), '0x1');
  assert.equal(once.count(), 2);

  const twice = rpcWith(dropped, dropped, { result: '0x1' });
  await assert.rejects(twice.rpc('eth_blockNumber', []), /canceled/);

  const slow = rpcWith(new DOMException('too slow', 'TimeoutError'), { result: '0x1' });
  await assert.rejects(slow.rpc('eth_blockNumber', []), /too slow/);
  assert.equal(slow.count(), 1);

  const refused = rpcWith({ error: { message: 'limit' } }, { result: '0x1' });
  await assert.rejects(refused.rpc('eth_getLogs', []), /limit/);
  assert.equal(refused.count(), 1);
});

test('verify passes only when the address differs, nothing bypassed and the guard caught the direct request', () => {
  const good = { setupMs: 9000, setupHosts: ['validator.nymtech.net'], block: '0x10', blockMs: 800, rpcHost: 'rpc.example', echo: 'echo.example',
    mixIp: '185.1.2.3', directIp: '203.0.113.7', showIp: false, bypass: [], canaryHost: 'events.example', canaryCaught: true, totalMs: 25_000 };
  const pass = renderVerify(good);
  assert.equal(pass.ok, true);
  assert.match(pass.text, /RESULT: PASS \(4\/4\) in 25 s/);
  assert.match(pass.text, /Block 16 read/);
  assert.ok(pass.text.includes('185.1.2.3'), 'the mixnet exit is shown');
  assert.ok(!pass.text.includes('203.0.113.7'), 'the direct address is masked');
  assert.ok(pass.text.includes('203.0.*.*'));
  assert.ok(renderVerify({ ...good, showIp: true }).text.includes('203.0.113.7'));
  assert.equal(renderVerify({ ...good, mixIp: good.directIp }).ok, false, 'same address on both paths');
  assert.equal(renderVerify({ ...good, bypass: ['leak.example'] }).ok, false, 'a connection outside the tunnel');
  assert.equal(renderVerify({ ...good, canaryCaught: false }).ok, false, 'guard missed the direct request');
  assert.equal(renderVerify({ ...good, block: undefined }).ok, false, 'no block read');
  assert.equal(maskIp('2001:db8:1:2::3'), '2001:db8:…');
});

test('a restart reports the blocks it skipped and keeps the contracts found earlier', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'quiet-watch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');
  assert.deepEqual(await loadState(file, 56), new Map());
  await saveState(file, 56, new Map([[WALLET, { next: 1000, spenders: new Set([STRANGER]) }]]));
  // A wallet that has not been read yet must not overwrite what was saved, and chains stay apart.
  await saveState(file, 56, new Map([[WALLET, { next: undefined, spenders: new Set() }]]));
  await saveState(file, 97, new Map([[WALLET, { next: 5, spenders: new Set() }]]));
  const saved = (await loadState(file, 56)).get(WALLET);
  assert.deepEqual(saved, { next: 1000, spenders: [STRANGER] });
  const rpc = async (method) => (method === 'eth_blockNumber' ? '0x2710' : []);
  assert.equal((await newSpenders(rpc, WALLET, saved.next)).missed, 8800);
  await writeFile(file, '{ half');
  await assert.rejects(loadState(file, 56), /Cannot read/);
});

test('report refuses a wallet, because part of it runs on a direct connection', () => {
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const run = spawnSync(process.execPath, [cli, 'report', WALLET], { encoding: 'utf8', timeout: 5000 });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /report takes no address/);
});

test('the requests timed on the direct connection name no wallet but the zero address', async () => {
  const bodies = [];
  const fake = async (_url, options) => { bodies.push(options.body); throw new Error('offline'); };
  for (const flow of TIMED_FLOWS) await flow.run(fake).catch(() => {});
  assert.ok(bodies.length >= TIMED_FLOWS.length);
  assert.match(REPORT_WALLET, /^0x0{40}$/);
  // newSpenders reads the head first, so let that answer and look at the log query itself.
  const logs = [];
  const answer = async (_url, options) => {
    const request = JSON.parse(options.body);
    logs.push(request);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: request.method === 'eth_blockNumber' ? '0x64' : [] }));
  };
  await TIMED_FLOWS.find((f) => f.name === 'New approvals').run(answer);
  assert.equal(logs.find((r) => r.method === 'eth_getLogs').params[0].topics[1], `0x${'0'.repeat(64)}`);
});

test('the flow table lists the wallet relay, the revoke transaction and every host', () => {
  const flows = listFlows('api.ipify.org', ['icanhazip.com']);
  const text = renderReport({ date: 'd', node: 'n', flows, ipDiffers: true, echo: 'e', bypass: [], setupHosts: [], setupMs: 1, rounds: 1, latency: [] });
  for (const part of ['Requests from your wallet', 'Signed revoke transaction', 'Revoke status', 'bsc-testnet-dataseed.bnbchain.org', 'icanhazip.com', 'Guard test']) assert.ok(text.includes(part), part);
  for (const f of flows) assert.ok(f.name && f.host && f.path && f.run && f.why, f.name);
});
