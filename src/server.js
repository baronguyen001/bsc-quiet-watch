import { createServer } from 'node:http';
import { describe, formatAmount, level } from './alerts.js';

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function renderPage({ scans, log, status }) {
  const wallets = scans.map((s) => `<section><h2>${esc(s.wallet)}</h2><p>Block ${s.block}</p>
<table><tr><th>Asset</th><th>Balance</th></tr>${s.balances.map((b) => `<tr><td>${esc(b.symbol)}</td><td>${esc(formatAmount(b.amount, b.decimals))}</td></tr>`).join('')}</table>
<h3>Open approvals</h3>${s.approvals.length ? `<ul>${s.approvals.map((a) => `<li class="${level(a)}"><b>${level(a)}</b> ${esc(describe(a))}</li>`).join('')}</ul>` : '<p>None found among the contracts checked.</p>'}
${s.unread.length ? `<p class="medium">Could not read: ${esc(s.unread.join(', '))}</p>` : ''}</section>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="30"><title>bsc-quiet-watch</title>
<style>body{font:16px/1.5 system-ui;max-width:760px;margin:2rem auto;padding:0 1rem;color:#1c1c1c;background:#fff}h2{font-size:1rem;overflow-wrap:anywhere}td,th{text-align:left;padding:.2rem 1.5rem .2rem 0}.high b{color:#b00020}.medium b,.medium{color:#8a5300}li{margin:.3rem 0}</style>
<h1>bsc-quiet-watch</h1><p>${esc(status)}</p>${wallets}<h2>Alerts</h2><ul>${log.map((a) => `<li class="${a.level}"><b>${a.level}</b> ${esc(a.time)} ${esc(a.text)}</li>`).join('') || '<li>None yet.</li>'}</ul></html>`;
}

/** Local page only. The Host check stops other websites from reading it through DNS rebinding. */
export function startServer(getState, port) {
  const server = createServer((request, response) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host ?? '')) return response.writeHead(403).end();
    if (request.method !== 'GET' || request.url !== '/') return response.writeHead(404).end();
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      'cache-control': 'no-store',
    }).end(renderPage(getState()));
  });
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', () => resolve(server)));
}
