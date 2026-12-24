# bsc-quiet-watch

**Watch your BNB Chain wallet without telling your RPC provider who you are.**

Every time a wallet or bot asks for a balance, the RPC provider sees the wallet address and your IP address together. This read-only agent sends all of its RPC calls through the [Nym mixnet](https://nym.com/docs/developers/mix-fetch), so the provider sees a Nym exit instead of you.

It reads balances and token approvals, and tells you when:

- a contract can spend an unlimited amount of a token you hold
- a new contract gets an approval, even one it has never seen
- a balance goes down

It never asks for a key and cannot sign anything.

## Run it

Node.js 22.17+ or 24.2+.

```bash
npm install --ignore-scripts
node src/cli.js check  0xYourAddress
node src/cli.js watch  0xYourAddress --every 60 --port 8790
node src/cli.js report 0xYourAddress --out docs/routing-report.md
```

`watch` shows a local page at `http://127.0.0.1:8790`. Opening the tunnel takes about 10 seconds, then a scan takes a few seconds.

## Does the traffic really use the mixnet?

See the [routing report](docs/routing-report.md): every outbound flow, the source IP check, the bypass check and latency. You can generate your own with `report`.

There is no direct fallback. If the tunnel fails, scans fail. In `check` and `watch`, a TCP connection to any host the tunnel did not use during setup stops the process.

## How it reads approvals

The official BNB Chain RPC does not serve `eth_getLogs`, so old approvals are not searched. Instead, one Multicall3 request reads the current allowance of six tokens for six well-known spenders. A second RPC serves the latest 250 blocks of logs, which is how `watch` finds approvals to other contracts.

## Limits

- Nym hides your IP address, not the wallet address. The RPC provider still sees which address is asked about.
- Several wallets are sent as separate requests, but they leave through the same tunnel at about the same time, so a provider may still link them.
- `check` covers only the tokens and spenders in `src/registry.js`. An approval to another contract made before `watch` started is not found.
- Permit2 (Uniswap and PancakeSwap each have one) keeps its own list of permissions. This tool shows that Permit2 can spend a token, not who Permit2 has allowed.
- "Known contract" means the address is in the list. It is not a safety rating.
- Alerts are kept in memory and are lost on restart.

## Tests

```bash
npm test              # offline
node test/live.mjs    # checks the address list against BNB Chain, on a direct connection
```

MIT
