---
# flink-sql-playground-zd23
title: Repeatable load test with a pass/fail threshold
status: completed
type: task
priority: normal
created_at: 2026-11-25T08:22:46Z
updated_at: 2026-12-06T07:56:35Z
---

`scripts/load-test.mjs` (added with the talk-capacity PR) creates N sessions and runs DDL, batch and stream queries, printing p50/p95/max per request kind and error codes. Make it a documented check: a Gradle or npm task, a threshold (no timeouts, p95 batch under a limit at the production session cap), and a line in AGENTS.md. Depends on the hang bug being fixed.

## Acceptance
- [x] One command runs it against a local build and exits non-zero over the threshold.
- [x] Documented in AGENTS.md.

- [x] Opt-in profile that holds one unbounded stream per user and reports CPU per stream; `--pid` reports the server's resident memory.
- [x] Capacity notes in DEPLOY.md.
- [x] A `node --test` test feeds the threshold check a passing and a failing run.

## Summary of Changes

- `scripts/load-test.mjs` rewritten readable, same traffic as before: `npm run load-test -- <url> <users> [rounds] [--pid=<pid>] [--hold-streams=<s>]`. Thresholds at the top (`THRESHOLDS`): 0 failed requests, batch p95 at most 5000 ms. Exit 0 pass, 1 breach (listed on stderr), 2 usage error. Prints one JSON line with `breaches` and `pass`; session deletes are now checked too.
- `--pid` samples the server with `ps`: `serverRssMb` start, peak, end. `--hold-streams=N` (1-90 s; the server's 1000-row cap ends a stream after about 100 s at 5 rows/s) holds one unbounded faker stream per user, then cancels it; with `--pid` it reports idle cores, held cores and cores per stream.
- `src/test/js/load-test.test.js`: `evaluate` accepts a real clean 32-user run and rejects a real run of the unfixed build (6 timeouts, p95 36 s), a slow p95 alone, and a run with no batch success; also `parseCpuTime`, `parseArgs`, `latencyStats`. With `evaluate` made to accept everything, 3 of 8 fail.
- Through the CLI: the fixed build passed 8, 20 and 32 users x 3 (exit 0); the unfixed build at common-pool parallelism 2 failed 3 of 3 runs at 32 x 3 (exit 1); an unreachable server exits 1; a bad URL exits 2.
- Measured with it (fixed jar, macOS, 4 CPUs emulated, -Xmx2048m): RSS 337 MB idle, 1.16 GB after 8 users, 1.62 GB after 20, 2.36 GB peak at 32; one held stream at 5 rows/s about 0.02 cores.
- Documented in AGENTS.md (Build and test) and DEPLOY.md (Memory Budget, Measuring capacity).
