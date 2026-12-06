---
# flink-sql-playground-tm93
title: 'Scale-out phase 0: measure, fix 483m, scale up the one service'
status: draft
type: task
created_at: 2026-12-06T06:42:18Z
updated_at: 2026-12-06T06:42:18Z
parent: flink-sql-playground-yz6o
---

Phase 0 of docs/design/horizontal-scale.md (ADR 0011).

- [ ] Fix flink-sql-playground-483m (batch after stream hangs) and land flink-sql-playground-zd23 (load-test gate)
- [ ] Add an unbounded-stream profile and NMT/heap sampling to scripts/load-test.mjs
- [ ] Measure at 8 vCPU / 8 GB, -Xmx4g: p95 batch, CPU per running stream, RSS and native memory at 10/30/50 sessions; record in DEPLOY.md
- [ ] Set FLINK_MAX_SESSIONS and flink.cluster-network-memory from the numbers; raise limitOverride in .railway/railway.ts and -Xmx (ENTRYPOINT and AOT training) together
- [ ] Retry-After on SESSION_LIMIT_EXCEEDED

## Acceptance
- zd23 gate passes at the new cap with 0 timeouts.
- Rollback: previous railway.ts applied with railway config apply, variable restored.
