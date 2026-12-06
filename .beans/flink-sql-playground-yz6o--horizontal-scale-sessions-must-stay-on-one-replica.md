---
# flink-sql-playground-yz6o
title: 'Horizontal scale: sessions must stay on one replica (pinning or stateless sessions)'
status: todo
type: feature
priority: low
created_at: 2026-11-25T08:22:46Z
updated_at: 2026-12-06T07:03:12Z
---

Today the service runs one replica (`.railway/railway.ts`, `replicas: 1`). Sessions (Caffeine, planner thread per session), the shared MiniCluster and the rate-limit buckets (ADR 0010) are per JVM, so a second replica answers `SESSION_NOT_FOUND` for sessions it did not create.

Options to decide in an ADR:
1. Pin a session to a replica: encode the replica in the session id and route at the edge. Check whether Railway offers sticky routing before choosing this.
2. Stateless sessions: the SPA recreates the session on a 404 and replays its DDL. Only DDL state is lost, and jobs are short.
3. Shared rate limits (Redis or similar) once more than one replica runs.

Until then scale up: raise `FLINK_MAX_SESSIONS`, heap and the container limit.

## Acceptance
- ADR with the chosen option and its failure modes.
- Two replicas serve a session end to end in a test.

## Design (2026-12-06)

- Design: docs/design/horizontal-scale.md
- ADR: docs/adr/0011-scale-out-with-addressable-workers.md (accepted 2026-12-06: stay on Railway, phases 0 to 2; phase 3 planned, gated by the spike in thh4)
- Production facts: about 30 sessions allowed (inferred from 60 MiniCluster slots), idle timeout 1 min (StartupLogger), wake from sleep ~3.7 s, at most 4 concurrent sessions in the sampled logs (Nov 30 - Dec 6).
- Railway has no sticky sessions and balances replicas randomly, so option 1 (pinning) is done with separate worker services that the client addresses via apiBase; option 2 (replay) is the recovery layer; option 3 (shared rate limits) is not needed once workers reject public session creates, so that every create enters through w1 (design section 2, worker role).

## Phases (children)
- flink-sql-playground-tm93 phase 0: measure, fix 483m, scale up (todo)
- flink-sql-playground-grrj phase 1: client DDL replay (draft)
- flink-sql-playground-57aq phase 2: admission control (todo)
- flink-sql-playground-thh4 phase 3: addressable workers (draft, gated by its spike)
