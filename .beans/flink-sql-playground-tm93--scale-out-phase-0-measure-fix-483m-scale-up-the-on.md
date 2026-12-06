---
# flink-sql-playground-tm93
title: 'Scale-out phase 0: measure, fix 483m, scale up the one service'
status: todo
type: task
priority: normal
created_at: 2026-12-06T06:42:18Z
updated_at: 2026-12-06T07:02:49Z
parent: flink-sql-playground-yz6o
---

Phase 0 of docs/design/horizontal-scale.md (ADR 0011, accepted). Starts now.

- [ ] Fix flink-sql-playground-483m (batch after stream hangs) and land flink-sql-playground-zd23 (load-test gate)
- [ ] Add an unbounded-stream profile and NMT/heap sampling (-XX:NativeMemoryTracking=summary, jcmd VM.native_memory, GC.heap_info) to scripts/load-test.mjs runs
- [ ] Measure on 8 vCPU / 8 GB with -Xmx4g and the AOT cache: p95 batch, CPU per running stream, RSS and native memory at 10/30/50 sessions
- [ ] Record the numbers in DEPLOY.md; add Flink managed memory (MiB per slot, outside the heap) to its memory budget, in MiB/GiB
- [ ] Choose FLINK_MAX_SESSIONS, managed memory per slot (16 MiB unless NMT shows 32 MiB fits) and flink.cluster-network-memory from the numbers
- [ ] Forward order: 1) raise limitOverride in .railway/railway.ts and railway config apply; 2) merge the image change (-Xmx in Dockerfile ENTRYPOINT and the AOT training run, kept equal); 3) raise FLINK_MAX_SESSIONS
- [ ] Write the rollback below into DEPLOY.md next to the change

## Rollback (ordered; never shrink the container under a bigger heap)
1. Lower FLINK_MAX_SESSIONS back to 30 and restore managed/network memory settings (restarts the service: do it in a quiet window; sessions drop and users reload until phase 1 ships).
2. Revert the image commit (-Xmx back to 2048m in ENTRYPOINT and AOT training); wait for a healthy deploy and check the startup log shows the old heap.
3. Only then apply the previous .railway/railway.ts limits (4 vCPU / 4,000,000,000 B) with railway config apply.

## Acceptance
- zd23 gate passes at the new cap with 0 timeouts; NMT peak stays under the container limit.
- The rollback is written down and its order checked against the change.

Note: Retry-After on SESSION_LIMIT_EXCEEDED moved to phase 2 (flink-sql-playground-57aq), so the capacity error contract changes in one place.
