# Routing report

Generated 2026-12-29 by `bsc-quiet-watch report` on Node.js 26.13.0.

## Outbound flows

| Flow | Destination | Path | Used in this run | Why |
| --- | --- | --- | --- | --- |
| Wallet scan | bsc-dataseed.bnbchain.org | mixnet | yes | App traffic of `check` and `watch` |
| New approvals | rpc-bsc.48.club | mixnet | yes | App traffic of `check` and `watch` |
| Block number | bsc-dataseed.bnbchain.org | mixnet | yes | App traffic of `check` and `watch` |
| Requests from your wallet | bsc-dataseed.bnbchain.org | mixnet | no, tested with a simulated wallet | Only if your wallet uses the local RPC of `watch --port` |
| Signed revoke transaction | bsc-dataseed.bnbchain.org | mixnet | no, tested with a simulated wallet | Your wallet signs it and sends it to the local RPC |
| Revoke status | bsc-dataseed.bnbchain.org | mixnet | no, tested with a simulated wallet | Reads the receipt and the allowance until it is 0 |
| The same flows on testnet | bsc-testnet-dataseed.bnbchain.org, bsc-testnet-rpc.publicnode.com | mixnet | no | Only with `watch --testnet` |
| Source IP check | api.ipify.org | mixnet, then clearnet | yes | Only in `report` and `verify`, to compare the two addresses |
| Source IP check, fallback | icanhazip.com, checkip.amazonaws.com | mixnet, then clearnet | no | Only if the service above does not answer |
| Network topology | validator.nymtech.net | clearnet | yes | The client needs it before it can build a mixnet packet |
| Entry gateway | one Nym gateway, changes per run | clearnet | yes | Carries the encrypted mixnet packets |
| Direct baseline | bsc-dataseed.bnbchain.org, rpc-bsc.48.club | clearnet | yes | Only in `report`, to compare latency. Asks about the zero address, never about your wallet |
| Guard test | rpc-bsc.48.club | clearnet | no | Only in `verify`: one block number request, sent directly on purpose |

## Source IP

PASS: api.ipify.org saw a different address through the mixnet than on the direct path. Addresses are left out on purpose.

## Bypass check

PASS: no connection left the process outside the tunnel hosts while the app ran.

Tunnel hosts seen during setup: validator.nymtech.net, us1.oceanus-nym-vpn-exit.ch.

In `watch` mode the same check runs all the time and stops the agent on the first bypass. It sees TCP connections from this process. It does not see UDP or operating-system DNS lookups.

## Latency

Tunnel setup took 14298 ms. Median of 3 rounds, after one warm-up request. Both columns ask about the zero address, so no real wallet is sent on the direct connection.

| Flow | Mixnet | Direct |
| --- | --- | --- |
| Wallet scan | 9042 ms | 160 ms |
| New approvals | 1932 ms | 150 ms |
| Block number | 980 ms | 204 ms |
