---
# flink-sql-playground-57aq
title: 'Scale-out phase 2: 503 CAPACITY_FULL with Retry-After and a waiting room'
status: draft
type: task
created_at: 2026-12-06T06:42:19Z
updated_at: 2026-12-06T06:42:19Z
parent: flink-sql-playground-yz6o
---

Phase 2 of docs/design/horizontal-scale.md (ADR 0011).

- [ ] Server: 503 CAPACITY_FULL and CAPACITY_WAKING with Retry-After (5-30 s, jitter); update the error contract
- [ ] SPA: waiting state with auto-retry up to ~3 min, editor stays usable, Cancel
- [ ] Embed: same inside the existing wake-retry loop
- [ ] Tests: JVM test at max-sessions=1, Playwright for both pages, contrast check

## Acceptance
- At capacity both pages wait and recover by themselves.
