# Routing report

Generated 2026-12-24 by `bsc-quiet-watch report` on Node.js 26.13.0.

## Outbound flows

| Flow | Destination | Path | Why |
| --- | --- | --- | --- |
| Wallet scan | bsc-dataseed.bnbchain.org | mixnet | App traffic |
| New approvals | rpc-bsc.48.club | mixnet | App traffic |
| Block number | bsc-dataseed.bnbchain.org | mixnet | App traffic |
| Source IP check | api.ipify.org | mixnet | Only in `report` |
| Network topology | validator.nymtech.net | clearnet | The client needs it before it can build a mixnet packet |
| Entry gateway | one Nym gateway, changes per run | clearnet | Carries the encrypted mixnet packets |
| Direct baseline | the same hosts | clearnet | Only in `report`, to compare IP and latency |

## Source IP

PASS: api.ipify.org saw a different address through the mixnet than on the direct path. Addresses are left out on purpose.

## Bypass check

PASS: no connection left the process outside the tunnel hosts while the app ran.

Tunnel hosts seen during setup: validator.nymtech.net, node-01.privacymeow.fyi.

In `watch` mode the same check runs all the time and stops the agent on the first bypass. It sees TCP connections from this process. It does not see UDP or operating-system DNS lookups.

## Latency

Tunnel setup took 8697 ms. Median of 3 rounds, after one warm-up request.

| Flow | Mixnet | Direct |
| --- | --- | --- |
| Wallet scan | 4444 ms | 107 ms |
| New approvals | 1125 ms | 131 ms |
| Block number | 874 ms | 99 ms |
