import dc from 'node:diagnostics_channel';

/** Records every TCP client connection, so a request that skips the mixnet is caught. Start before the tunnel. */
export function watchSockets(onBypass = () => {}) {
  let phase = 'setup';
  const hosts = { setup: new Set(), app: new Set(), baseline: new Set() };
  const bypass = new Set();
  const listener = ({ socket }) => {
    const openedIn = phase;
    let name;
    let recorded = false;
    socket.once('lookup', (_error, _address, _family, host) => { name = host; });
    socket.on('connectionAttempt', (ip) => {
      if (recorded) return;
      recorded = true;
      const host = name ?? ip;
      hosts[openedIn].add(host);
      if (openedIn === 'app' && !hosts.setup.has(host)) {
        bypass.add(host);
        onBypass(host);
      }
    });
  };
  dc.subscribe('net.client.socket', listener);
  return { hosts, bypass, setPhase: (next) => { phase = next; }, stop: () => dc.unsubscribe('net.client.socket', listener) };
}

export async function sourceIp(fetchFn, url) {
  const response = await fetchFn(url, { signal: AbortSignal.timeout(30_000) });
  const ip = (await response.text()).trim();
  if (!response.ok || !/^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f:.]+)$/i.test(ip)) throw new Error(`echo service returned HTTP ${response.status}`);
  return ip;
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

export function renderReport(r) {
  const verdict = (ok) => (ok ? 'PASS' : 'FAIL');
  return `# Routing report

Generated ${r.date} by \`bsc-quiet-watch report\` on Node.js ${r.node}.

## Outbound flows

| Flow | Destination | Path | Why |
| --- | --- | --- | --- |
${r.flows.map((f) => `| ${f.name} | ${f.host} | ${f.path} | ${f.why} |`).join('\n')}

## Source IP

${verdict(r.ipDiffers)}: ${r.echo} saw a different address through the mixnet than on the direct path. Addresses are left out on purpose.

## Bypass check

${verdict(r.bypass.length === 0)}: ${r.bypass.length ? `direct connections to ${r.bypass.join(', ')}` : 'no connection left the process outside the tunnel hosts while the app ran'}.

Tunnel hosts seen during setup: ${r.setupHosts.join(', ')}.

In \`watch\` mode the same check runs all the time and stops the agent on the first bypass. It sees TCP connections from this process. It does not see UDP or operating-system DNS lookups.

## Latency

Tunnel setup took ${r.setupMs} ms. Median of ${r.rounds} rounds, after one warm-up request.

| Flow | Mixnet | Direct |
| --- | --- | --- |
${r.latency.map((l) => `| ${l.name} | ${median(l.mix)} ms | ${median(l.direct)} ms |`).join('\n')}
`;
}
