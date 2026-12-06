---
# flink-sql-playground-zd23
title: Repeatable load test with a pass/fail threshold
status: completed
type: task
priority: normal
created_at: 2026-11-25T08:22:46Z
updated_at: 2026-12-06T08:40:02Z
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

## Review round 2

- Percentile (finding 2): `percentile` took `floor(n * p)` as a zero-based index, which picks the value after the percentile whenever `n * p` is whole: 19 fast batch queries and 1 slow one reported the slow one as p95 and failed the gate. It now takes rank `ceil(n * p)`. Unit tests cover integral and non-integral ranks and the 19-fast/1-slow acceptance; three of them fail on the old formula.
- Hold setup (finding 1): the hold's CREATE TABLE went out without the abort signal, so a server that never answered it left the CLI waiting with no verdict, no exit code and no session cleanup. Every hold request now carries the signal and its body is read; a hold that does not start in time is a breach (`hold.started: false`), skips the measurement and is aborted before the sessions are deleted. `LOAD_TEST_HOLD_START_MS` shortens the 60 s start bound for tests.
- CLI tests (finding 4): `src/test/js/load-test-cli.test.js` runs the gate as a process against a local HTTP fixture, once through `npm run load-test`: a clean run, a clean hold, an HTTP 408, a stream error frame, a usage error and an unanswered hold setup. Each checks the exit code, one JSON line on stdout, the verdict on stderr and that every session is deleted. The unanswered-hold case timed out (no output in 20 s) on the previous script and passes in about 1 s now. With the verdict ignored or the exit code forced to 0, the three reject cases fail.
- Docs: memory is reported in MiB (`serverRssMiB`; `ps` gives KiB), the users are described as starting together and drifting apart, not moving in step, and DEPLOY.md keeps the new 2360 MiB peak, with its conditions, next to the older 1.29 GB line.
- Live check: `npm run load-test -- http://localhost:9090 8 2 --hold-streams=5 --pid=<pid>` on the fixed jar exited 0 with `serverRssMiB` and `hold.started: true`; the 8 held jobs were cancelled within 1 s.
