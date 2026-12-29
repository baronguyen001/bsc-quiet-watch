# 48-hour run of `watch`

`watch` ran on one wallet for 48 hours, from 09:06 on 27 December to 09:06 on 29 December 2026 (UTC+7), one round every 60 seconds, with all RPC calls going through the Nym mixnet. A small supervisor script restarted the process whenever it exited.

The run used the code from before `--state` was added (see [Coverage gaps](#coverage-gaps)).

## Results

| Measure | Value |
|---|---|
| Rounds logged | 2,193 |
| Rounds that read the wallet | 2,104 (95.9%) |
| Failed rounds | 89 (4.1%) |
| Time of a successful round | median 15.5 s, p95 24.5 s |
| Longest time between two log lines | 175 s |
| Process restarts | 17 |
| Time without a successful read | about 3.9 hours (8.2%), in 28 stretches |

## Why the process restarted

- 14 times: five failed rounds in a row, which makes `watch` exit with code 1. Most failures were timeouts, some were tunnel errors.
- 3 times: a panic inside the Nym wasm client (`attempt to add with overflow` in `PacketStatistics`).

## Coverage gaps

The logs RPC serves only the latest 250 blocks, so blocks that pass while `watch` is stopped or failing are not searched for new approvals.

- `watch` itself reported 4,119 unsearched blocks (about 1.1%).
- After each restart it forgot where it had stopped and skipped the blocks in between without saying so. We estimate at most 30,646 blocks (8.0%).

This run therefore does not show continuous coverage. It shows that the agent keeps working for two days if something restarts it.

`watch --state state.json` was added after the run. It saves the position to disk, so the next start reports how many blocks were skipped. It does not search them. We tested it on a short live run through Nym, not over 48 hours.
