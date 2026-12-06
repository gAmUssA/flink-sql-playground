---
# flink-sql-playground-483m
title: Batch query hangs to the 30s timeout after a streaming query on the same session
status: completed
type: bug
priority: high
created_at: 2026-11-25T08:22:46Z
updated_at: 2026-12-06T08:38:52Z
---

Found by `scripts/load-test.mjs` (2026-11-25, local prod build, 4 CPUs emulated, -Xmx1536m). With 8 to 40 concurrent users doing DDL, batch, stream three times each, 3 to 4 batch queries per run hit `408 EXECUTION_TIMEOUT` (30s). The count stays about the same from 8 to 40 users, so it is not capacity. One-round runs at 4 and 8 users are clean, and so is 1 user with 3 rounds.

Re-checked after the load-test script started rejecting stream error frames and a missing end frame (PR 97 review): no stream failures, only batch timeouts (4 at 32 users with -Xmx2048m; 0 at 8 users in that run, so it is intermittent).

Suspect: a batch job submitted after a streaming job on the same session waits for task slots the streaming job still holds. Not confirmed.

## Acceptance
- [x] Reproduce with `node scripts/load-test.mjs http://localhost:9090 8 3` against a local build.
- [x] Find the cause (slot release after a bounded stream ends, cancel on client disconnect, or planner thread).
- [x] Fix, then the same run shows 0 timeouts at 8, 20 and 32 users.
- [x] Test at smoke level.

## Cause

Not slots, not the streaming job, not the planner thread. It is starvation of the JVM's common ForkJoinPool during a burst of job submissions.

- `SharedClusterExecutor` waited for each job's initialization with `ClientUtils.waitUntilJobInitializationFinished` inside `thenApplyAsync(...)` with no executor: on the common pool. The wait sleeps in a loop until its job leaves INITIALIZING.
- Flink creates each JobMaster on a `jobmanager-io` thread that holds `PekkoRpcService`'s lock and blocks in `SupervisorActor.startRpcActor(...).join()`. That future is scala-java8-compat's `CF`, whose `thenApply` is `thenApplyAsync` on the common pool: the JobMaster needs one common-pool task to finish.
- When a burst (every user's batch query of a round, submitted in the same ~40 ms) fills the common pool with sleeping waits, the JobMaster's task queues behind them. The waits wait for the JobMasters, the JobMasters for the pool. The three other `jobmanager-io` threads queue on the RPC lock, so no other job initializes either.
- The common pool has CPUs-1 workers (3 on a 4-vCPU box), which is why the count did not follow the user count.

Evidence (local prod jar, `-XX:ActiveProcessorCount=4 -Xmx2048m`, `FLINK_MAX_SESSIONS=40`):

- `node scripts/load-test.mjs` 3 rounds: 8 users 0 timeouts (twice); 20 users 5 and 3; 32 users 8 and 7. Every timed-out wave was a round's batch wave: 20-30 batch jobs started within 40 ms, all took 30-34 s; the timed-out ones ended CANCELED, the rest FINISHED at 31.9-34 s. Slots were free all along (80 total, 74-80 available).
- Thread dumps mid-stall (`jcmd <pid> Thread.print`): no task threads at all; `jobmanager-io-thread-N` in `SupervisorActor.startRpcActor -> CompletableFuture.join` holding the RPC lock, the other three BLOCKED on it; 7-23 `commonPool-worker` threads sleeping in `waitUntilJobInitializationFinished`. The same dumps show parked common-pool workers beside the sleeping waits: the pool did not wake them for the queued JobMaster task (inference: it counts the sleeping waits as active workers). The parallelism check below carries the causal claim.
- DEBUG log of `org.apache.flink.runtime.rpc.pekko`: the supervisor logged `Starting FencedPekkoRpcActor with name jobmanager_73` at 02:15:37.125 (it had replied), and the waiting thread logged `Starting RPC endpoint ... jobmanager_73` only at 02:16:08.377.
- Bytecode of the bundled `scala.concurrent.java8.FuturesConvertersImpl$CF`: `thenApply` calls `thenApplyAsync`.
- Same unfixed jar, 32 users x 1 round: `-Djava.util.concurrent.ForkJoinPool.common.parallelism=64` 0 of 6 bursts stalled; `=2` 5 of 6 stalled.
- Worse than a timeout: one 32x3 run at the default pool wedged the cluster for good. Streams hung to the 3 min stream timeout, sessions expired, the TaskManager's fatal-error handler then blocked on the same RPC lock, and the server needed a restart (it also ignored SIGTERM). With a 10 s execution timeout, two of four bursts on one server stalled for minutes (streams to the 3 min stream timeout, one batch wave past the client's 300 s fetch timeout); the next two bursts on that server passed, so those stalls cleared.
- Not established: what ends a 30 s stall. It is not our timeout's cancel: with a 10 s execution timeout one burst still stalled 32 s with no cancellations.
- The title's "after a streaming query" was a guess: the batch query is the first job each user submits in step each round; in the wedged run the stream burst stalled the same way.

## Summary of Changes

- `SharedClusterExecutor` runs the initialization wait on its own virtual-thread executor, never on the common pool.
- `SubmissionBurstSmokeTest` (tag `smoke`): 16 sessions on one shared MiniCluster run DDL, then 3 rounds of a bounded streaming query and a batch query, each phase submitted by all sessions at the same moment. Every batch must return within 10 s and every phase within 45 s. The `smokeTest` task pins `java.util.concurrent.ForkJoinPool.common.parallelism=2` (a 3-vCPU box), which the test asserts.
  - Fix reverted: failed 5 of 5 runs (4x a batch hit the 30 s `ExecutionTimeoutException` in round 1, 1x all 16 streams of round 2 got no answer in 45 s).
  - Fix in: passed 10 of 10 runs, slowest batch per round 0.3-1.0 s.
- After the fix, 8/20/32 users x 3 rounds, three times each at the default pool (parallelism 3): 0 timeouts, 0 errors, batch p95 0.9-3.0 s. Twice each at parallelism 2: 0 errors. Mid-burst dumps show the waits on virtual threads, none on the common pool.

## Review round 2

The smoke test asserted a 10 s latency bound, an elapsed-time check with no product deadline behind it (testing-standards Determinism). It now asserts the outcome the bug produced: every batch of every round returns rows, untruncated, and none fails with `ExecutionTimeoutException` (the product's 30 s execution deadline) or anything else. The only time bound is a harness watchdog of 4 x 30 s + 30 s = 150 s per phase, so a hung burst fails the test instead of hanging CI. Latency stays with the load test's gate.

Found while doing it: the batch queries that did answer during a stall came back truncated to 1 row, because they first returned rows after the 15 s collection limit. The test asserts that too.

- Fix reverted (`SharedClusterExecutor` at `27e1cd4`), pool pinned to 2: failed 5 of 5. Three runs failed in round 1 with 1 to 3 of 16 batch queries on `ExecutionTimeoutException` and the rest `1 rows (truncated)`; two runs failed with all 16 streams of round 2 hung past the 150 s harness bound.
- Fix in: passed 10 of 10 (5.8 to 11.9 s per run), every batch 199 or 200 rows, none truncated.
