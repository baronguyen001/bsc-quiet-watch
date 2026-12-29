#!/usr/bin/env node
import { appendFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { SELECTOR, encodeCall, normalizeAddress } from './abi.js';
import { compare, formatAmount } from './alerts.js';
import { MAINNET, TESTNET } from './registry.js';
import { createRelay } from './relay.js';
import { renderReport, renderVerify, sourceIp, watchSockets } from './route.js';
import { createRpc, newSpenders, scanWallet } from './scan.js';
import { startServer } from './server.js';
import { loadState, saveState } from './state.js';

const { stateRpc: STATE_RPC, eventsRpc: EVENTS_RPC } = MAINNET;
const ECHOES = ['https://api.ipify.org', 'https://icanhazip.com', 'https://checkip.amazonaws.com'];
const USAGE = `Usage:
  bsc-quiet-watch verify [--show-ip]                      self-check without a wallet, about one minute
  bsc-quiet-watch check  <address...>                     one scan
  bsc-quiet-watch watch  <address...> [--every 60] [--port 8790] [--spender 0x...] [--testnet] [--log rounds.jsonl] [--state state.json]
                                                          --port also opens the revoke page and a private RPC for your wallet
                                                          --log appends one line per round
                                                          --state remembers the last block read, so a restart reports what it skipped
  bsc-quiet-watch report <address> [--out docs/routing-report.md]`;

const host = (url) => new URL(url).host;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const print = (a) => console.log(`[${a.level}] ${a.text}`);

async function openTunnel(sockets) {
  const { setupMixTunnel, mixFetch } = await import('@nymproject/mix-fetch');
  const start = performance.now();
  await setupMixTunnel();
  sockets.setPhase('app');
  return { mixFetch, setupMs: Math.round(performance.now() - start) };
}

async function check(wallets) {
  const { mixFetch } = await openTunnel(watchSockets(stopOnBypass));
  const rpc = createRpc(mixFetch, STATE_RPC);
  for (const wallet of wallets) {
    const scan = await scanWallet(rpc, wallet);
    console.log(`\n${scan.wallet} at block ${scan.block}`);
    for (const b of scan.balances) console.log(`  ${b.symbol}: ${formatAmount(b.amount, b.decimals)}`);
    const alerts = compare(null, scan);
    if (alerts.length) alerts.forEach(print);
    else console.log('No open approvals among the contracts checked.');
  }
}

async function watch(wallets, { every, port, spenders, chain, logFile, stateFile }) {
  // Read the file first: a bad one should fail before the tunnel is opened.
  const saved = stateFile ? await loadState(stateFile, chain.id) : new Map();
  const { mixFetch } = await openTunnel(watchSockets(stopOnBypass));
  const stateRpc = createRpc(mixFetch, chain.stateRpc);
  const eventsRpc = createRpc(mixFetch, chain.eventsRpc);
  const tracked = new Map(wallets.map((wallet) => [wallet, {
    spenders: new Set([...spenders, ...(saved.get(wallet)?.spenders ?? [])]), scan: null, next: saved.get(wallet)?.next, eventsDown: false,
  }]));
  const log = [];
  let status = 'Starting.';
  let deadRounds = 0;
  const alert = (wallet, a) => {
    const entry = { ...a, time: new Date().toISOString(), text: `${wallet.slice(0, 8)}…: ${a.text}` };
    log.unshift(entry);
    log.length = Math.min(log.length, 200);
    print(entry);
  };
  if (port) {
    const relay = createRelay(stateRpc, chain.id);
    const revokeStatus = async ({ owner, token, spender, hash }) => {
      const receipt = await stateRpc('eth_getTransactionReceipt', [hash]);
      const allowance = await stateRpc('eth_call', [{ to: token.address, data: encodeCall(SELECTOR.allowance, owner, spender) }, 'latest']);
      return { relayed: relay.sent.has(hash), mined: receipt && receipt.status === '0x1', allowance: BigInt(allowance).toString() };
    };
    const state = () => ({ scans: [...tracked.values()].map((t) => t.scan).filter(Boolean), log, status });
    await startServer(state, port, { chain, relay, status: revokeStatus });
    console.log(`Page: http://127.0.0.1:${port}`);
  }
  for (;;) {
    let failed = 0;
    const roundStart = performance.now();
    for (const [wallet, t] of tracked) {
      try {
        const events = await newSpenders(eventsRpc, wallet, t.next, chain);
        events.spenders.forEach((s) => t.spenders.add(s));
        t.next = events.next;
        if (events.missed) alert(wallet, { level: 'medium', text: `${events.missed} blocks were not checked for new contracts` });
        t.eventsDown = false;
      } catch (error) {
        // The scan still covers known contracts; say once that new ones may be missed.
        if (!t.eventsDown) alert(wallet, { level: 'medium', text: `New contracts not checked: ${error.message}` });
        t.eventsDown = true;
      }
      try {
        const scan = await scanWallet(stateRpc, wallet, [...t.spenders], chain);
        compare(t.scan, scan).forEach((a) => alert(wallet, a));
        t.scan = scan;
      } catch (error) {
        failed += 1;
        console.error(`Scan failed: ${error.message}`);
      }
    }
    if (stateFile) await saveState(stateFile, chain.id, tracked);
    status = `Last round ${new Date().toISOString()}. ${failed ? `${failed} of ${tracked.size} wallets could not be read.` : 'All wallets read through the mixnet.'}`;
    // The tunnel cannot be reopened in the same process, so let a supervisor restart us.
    deadRounds = failed === tracked.size ? deadRounds + 1 : 0;
    if (logFile) {
      const blocks = [...tracked.values()].map((t) => t.scan?.block).filter((b) => b !== undefined && b !== null);
      const line = { time: new Date().toISOString(), wallets: tracked.size, failed, block: blocks.length ? String(blocks.at(-1)) : null, ms: Math.round(performance.now() - roundStart) };
      await appendFile(logFile, `${JSON.stringify(line)}\n`);
    }
    if (deadRounds === 5) throw new Error('No wallet could be read for 5 rounds. Restart the agent.');
    await sleep(every * 1000);
  }
}

async function report(wallet, out) {
  const rounds = 3;
  const sockets = watchSockets();
  const { mixFetch, setupMs } = await openTunnel(sockets);
  const state = (f) => createRpc(f, STATE_RPC);
  const events = (f) => createRpc(f, EVENTS_RPC);
  const flows = [
    { name: 'Wallet scan', host: host(STATE_RPC), run: (f) => scanWallet(state(f), wallet) },
    { name: 'New approvals', host: host(EVENTS_RPC), run: (f) => newSpenders(events(f), wallet) },
    { name: 'Block number', host: host(STATE_RPC), run: (f) => state(f)('eth_blockNumber', []) },
  ];
  const measure = async (fetchFn) => {
    const times = flows.map(() => []);
    for (const flow of flows) await flow.run(fetchFn);
    for (let round = 0; round < rounds; round += 1) {
      for (const [i, flow] of flows.entries()) {
        const start = performance.now();
        await flow.run(fetchFn);
        times[i].push(Math.round(performance.now() - start));
        console.error(`${flow.name}: ${times[i].at(-1)} ms`);
      }
    }
    return times;
  };
  const mix = await measure(mixFetch);
  let echo;
  let viaMix;
  for (const url of ECHOES) {
    try {
      viaMix = await sourceIp(mixFetch, url);
      echo = url;
      break;
    } catch { /* try the next echo service */ }
  }
  if (!echo) throw new Error('No echo service answered through the mixnet.');
  // Direct requests come last, so a reused socket cannot hide a bypass.
  sockets.setPhase('baseline');
  const direct = await measure(fetch);
  const directIp = await sourceIp(fetch, echo);
  const result = {
    date: new Date().toISOString().slice(0, 10), node: process.versions.node, rounds, setupMs, echo: host(echo),
    ipDiffers: viaMix !== directIp, bypass: [...sockets.bypass], setupHosts: [...sockets.hosts.setup],
    latency: flows.map((f, i) => ({ name: f.name, mix: mix[i], direct: direct[i] })),
    flows: [
      ...flows.map((f) => ({ name: f.name, host: f.host, path: 'mixnet', why: 'App traffic' })),
      { name: 'Source IP check', host: host(echo), path: 'mixnet', why: 'Only in `report`' },
      { name: 'Network topology', host: 'validator.nymtech.net', path: 'clearnet', why: 'The client needs it before it can build a mixnet packet' },
      { name: 'Entry gateway', host: 'one Nym gateway, changes per run', path: 'clearnet', why: 'Carries the encrypted mixnet packets' },
      { name: 'Direct baseline', host: 'the same hosts', path: 'clearnet', why: 'Only in `report`, to compare IP and latency' },
    ],
  };
  const text = renderReport(result);
  if (out) await writeFile(out, text);
  console.log(text);
  return result.ipDiffers && result.bypass.length === 0 ? 0 : 1;
}

/** Shows, without a wallet, that requests leave through the mixnet and that a direct request is noticed. */
async function verify(showIp) {
  const start = performance.now();
  const sockets = watchSockets();
  const { mixFetch, setupMs } = await openTunnel(sockets);
  const blockStart = performance.now();
  const block = await createRpc(mixFetch, STATE_RPC)('eth_blockNumber', []);
  const blockMs = Math.round(performance.now() - blockStart);
  let echo;
  let mixIp;
  for (const url of ECHOES) {
    try {
      mixIp = await sourceIp(mixFetch, url);
      echo = url;
      break;
    } catch { /* try the next echo service */ }
  }
  if (!echo) throw new Error('No echo service answered through the mixnet.');
  const bypass = [...sockets.bypass];
  // A direct request on purpose: the guard has to notice it, or the check above proves nothing.
  const canaryHost = host(EVENTS_RPC);
  await createRpc(fetch, EVENTS_RPC)('eth_blockNumber', []).catch(() => {});
  const canaryCaught = sockets.bypass.has(canaryHost);
  sockets.setPhase('baseline');
  const directIp = await sourceIp(fetch, echo);
  const result = renderVerify({
    setupMs, setupHosts: [...sockets.hosts.setup], block, blockMs, rpcHost: host(STATE_RPC), echo: host(echo), mixIp, directIp, showIp,
    bypass, canaryHost, canaryCaught, totalMs: performance.now() - start,
  });
  console.log(result.text);
  return result.ok ? 0 : 1;
}

function stopOnBypass(name) {
  console.error(`Stopped: a connection to ${name} went around the mixnet.`);
  process.exit(4);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      every: { type: 'string', default: '60' }, port: { type: 'string' }, out: { type: 'string' },
      spender: { type: 'string', multiple: true, default: [] }, testnet: { type: 'boolean', default: false },
      log: { type: 'string' }, state: { type: 'string' }, 'show-ip': { type: 'boolean', default: false },
    },
  });
  const [command, ...rest] = positionals;
  const wallets = [...new Set(rest.map(normalizeAddress))];
  const every = Number(values.every);
  const port = values.port === undefined ? undefined : Number(values.port);
  if (command === 'verify' && !wallets.length) return verify(values['show-ip']);
  if (!['check', 'watch', 'report'].includes(command) || !wallets.length) throw new Error(USAGE);
  if (!(every >= 15)) throw new Error('--every must be 15 seconds or more.');
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65_536)) throw new Error('--port must be 1 to 65535.');
  if (values.testnet && command !== 'watch') throw new Error('--testnet works with watch only.');
  if (command === 'check') await check(wallets);
  if (command === 'watch') await watch(wallets, { every, port, spenders: values.spender.map(normalizeAddress), chain: values.testnet ? TESTNET : MAINNET, logFile: values.log, stateFile: values.state });
  return command === 'report' ? report(wallets[0], values.out) : 0;
}

// The Nym tunnel keeps timers pending, so exit explicitly.
main().then((code) => process.exit(code), (error) => {
  console.error(error.message);
  process.exit(1);
});
