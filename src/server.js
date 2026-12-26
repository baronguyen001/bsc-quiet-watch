import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { encodeApprove, normalizeAddress } from './abi.js';
import { describe, formatAmount, level } from './alerts.js';

const CLIENT = readFileSync(new URL('./revoke-client.js', import.meta.url), 'utf8');
const MAX_BODY = 1_000_000;
const STYLE = 'body{font:16px/1.5 system-ui;max-width:760px;margin:2rem auto;padding:0 1rem;color:#1c1c1c;background:#fff}h2{font-size:1rem;overflow-wrap:anywhere}td,th{text-align:left;padding:.2rem 1.5rem .2rem 0;overflow-wrap:anywhere}.high b{color:#b00020}.medium b,.medium{color:#8a5300}li{margin:.3rem 0}button{font:inherit;padding:.6rem 1.2rem}#state{overflow-wrap:anywhere;min-height:3em}code{overflow-wrap:anywhere}';
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title, body, refresh = '') => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${refresh}<title>${title}</title><style>${STYLE}</style>${body}</html>`;

export function renderPage({ scans, log, status, chain, port }) {
  const revoke = (s, a) => (chain ? ` <a href="/revoke?${esc(new URLSearchParams({ owner: s.wallet, token: a.token, spender: a.spender }))}">Revoke</a>` : '');
  const wallets = scans.map((s) => `<section><h2>${esc(s.wallet)}</h2><p>Block ${s.block}</p>
<table><tr><th>Asset</th><th>Balance</th></tr>${s.balances.map((b) => `<tr><td>${esc(b.symbol)}</td><td>${esc(formatAmount(b.amount, b.decimals))}</td></tr>`).join('')}</table>
<h3>Open approvals</h3>${s.approvals.length ? `<ul>${s.approvals.map((a) => `<li class="${level(a)}"><b>${level(a)}</b> ${esc(describe(a))}${revoke(s, a)}</li>`).join('')}</ul>` : '<p>None found among the contracts checked.</p>'}
${s.unread.length ? `<p class="medium">Could not read: ${esc(s.unread.join(', '))}</p>` : ''}</section>`).join('');
  const relay = chain ? `<h2>Send your wallet's own requests through the mixnet</h2><p>In your wallet, set the RPC URL of ${esc(chain.name)} (chain ${chain.id}) to <code>http://127.0.0.1:${port}/rpc</code></p>` : '';
  return page('bsc-quiet-watch', `<h1>bsc-quiet-watch</h1><p>${esc(status)}</p>${wallets}<h2>Alerts</h2><ul>${log.map((a) => `<li class="${a.level}"><b>${a.level}</b> ${esc(a.time)} ${esc(a.text)}</li>`).join('') || '<li>None yet.</li>'}</ul>${relay}`, '<meta http-equiv="refresh" content="30">');
}

export function renderRevoke({ owner, token, spender, name, chain, port }) {
  const row = (label, value) => `<tr><th>${label}</th><td>${esc(value)}</td></tr>`;
  return page('Revoke an approval', `<h1>Revoke an approval</h1>
<p>This sets what the contract may spend to 0. Your wallet shows the transaction and signs it. This page never sees your key.</p>
<table>${row('Network', `${chain.name} (chain ${chain.id})`)}${row('Your wallet', owner)}${row('Token', `${token.symbol} ${token.address}`)}${row('Contract', `${name ?? 'Unknown'} ${spender}`)}${row('Transaction', `approve(${spender}, 0)`)}${row('Coins sent', '0, plus the network fee')}</table>
<p>To send it through the mixnet, the RPC URL of this network in your wallet must be <code>http://127.0.0.1:${port}/rpc</code></p>
<div id="revoke" data-owner="${esc(owner)}" data-token="${esc(token.address)}" data-spender="${esc(spender)}" data-chain="${chain.id}" data-call="${esc(encodeApprove(spender, 0n))}"><button id="go" type="button">Revoke in my wallet</button></div>
<p id="state" role="status"></p><p><a href="/">Back</a></p><script src="/revoke-client.js"></script>`);
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('Request too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Wallet extensions and programs may use the relay. Other websites open in the browser may not. */
const mayRelay = (origin, host) => origin === undefined || origin === `http://${host}` || /^(chrome|moz|safari-web)-extension:\/\//.test(origin);

/**
 * Local page only. The Host check stops other websites from reading it through DNS rebinding.
 * With `actions` ({ chain, relay, status }) it also serves the revoke page and the wallet RPC endpoint.
 */
export function startServer(getState, port, actions) {
  let actual = port;
  const send = (response, code, type, body, csp = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'") => response.writeHead(code, {
    'content-type': `${type}; charset=utf-8`, 'content-security-policy': csp, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  }).end(body);
  const approvalFrom = (query) => {
    const token = actions.chain.tokens.find((t) => t.symbol === query.get('token') || t.address === query.get('token'));
    if (!token) throw new Error('Unknown token.');
    return { token, owner: normalizeAddress(query.get('owner')), spender: normalizeAddress(query.get('spender')) };
  };
  const route = async (request, response) => {
    const { host = '', origin } = request.headers;
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return response.writeHead(403).end();
    const url = new URL(request.url, `http://${host}`);
    const get = request.method === 'GET';
    if (get && url.pathname === '/') return send(response, 200, 'text/html', renderPage({ ...getState(), chain: actions?.chain, port: actual }));
    if (actions && request.method === 'POST' && url.pathname === '/rpc') {
      if (!mayRelay(origin, host)) return response.writeHead(403).end();
      return send(response, 200, 'application/json', JSON.stringify(await actions.relay.handle(await readBody(request))));
    }
    if (actions && get && url.pathname === '/revoke-client.js') return send(response, 200, 'text/javascript', CLIENT);
    if (actions && get && url.pathname === '/revoke') {
      const a = approvalFrom(url.searchParams);
      const name = actions.chain.spenders.find((s) => s.address === a.spender)?.name;
      return send(response, 200, 'text/html', renderRevoke({ ...a, name, chain: actions.chain, port: actual }), "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    }
    if (actions && get && url.pathname === '/status') {
      const hash = url.searchParams.get('hash') ?? '';
      if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error('Bad hash.');
      return send(response, 200, 'application/json', JSON.stringify(await actions.status({ ...approvalFrom(url.searchParams), hash: hash.toLowerCase() })));
    }
    return response.writeHead(404).end();
  };
  const server = createServer((request, response) => {
    route(request, response).catch((error) => {
      if (!response.headersSent) send(response, 400, 'text/plain', error.message);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject).listen(port, '127.0.0.1', () => {
      actual = server.address().port;
      resolve(server);
    });
  });
}
