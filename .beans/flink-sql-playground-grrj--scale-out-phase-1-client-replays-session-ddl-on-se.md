---
# flink-sql-playground-grrj
title: 'Scale-out phase 1: client replays session DDL on SESSION_NOT_FOUND'
status: draft
type: task
created_at: 2026-12-06T06:42:19Z
updated_at: 2026-12-06T06:42:19Z
parent: flink-sql-playground-yz6o
---

Phase 1 of docs/design/horizontal-scale.md (ADR 0011).

- [ ] Per-session journal of successful catalog statements (CREATE/DROP/ALTER/USE/SET/RESET), capped
- [ ] On SESSION_NOT_FOUND (or 502/503/network failure from the session's worker after one retry): new session, replay in order, retry the call once
- [ ] Embed: replace 'Press Run to start a new one' with automatic replay; still no session before Run (ADR 0008, #98)
- [ ] Playwright test with a stubbed API answering SESSION_NOT_FOUND mid-run; smoke test deleting a session between two preset runs

## Acceptance
- A deleted or expired session is restored without a reload, tables intact.
