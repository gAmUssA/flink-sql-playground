---
# flink-sql-playground-57aq
title: 'Scale-out phase 2: atomic session cap, Retry-After and a waiting room'
status: todo
type: task
priority: normal
created_at: 2026-12-06T06:42:19Z
updated_at: 2026-12-06T07:03:39Z
parent: flink-sql-playground-yz6o
---

Phase 2 of docs/design/horizontal-scale.md, section 4 (ADR 0011, accepted). Starts now.

- [ ] Atomic admission in SessionManager: reserve a seat (Semaphore with maxSessions permits, or CAS) before creating; release exactly once per session (idle expiry, delete, close, failed create); drop Caffeine size-based eviction so an admitted session is never evicted for size
- [ ] Burst test: 50 concurrent creates released together on a latch against max-sessions=10 give exactly 10 created and 40 x 429 SESSION_LIMIT_EXCEEDED with Retry-After; every accepted session runs SELECT 1; after delete/expiry (fake ticker) 10 new creates succeed. At SessionManager level and at REST level
- [ ] Error contract (status/code matrix below): full stays 429 SESSION_LIMIT_EXCEEDED and gains Retry-After (5-30 s with jitter, at least 1); body stays {error, code}; RATE_LIMITED unchanged; 503 CAPACITY_WAKING reserved for phase 3. Note it in ADR 0010's error contract
- [ ] CORS: quarkus.http.cors.exposed-headers=Retry-After (Pages SPA reading w1's delay; Retry-After is not CORS-safelisted)
- [ ] UX design step, before any frontend code: a UI specialist designs the waiting state for the SPA and the embed: states (waking, full, rate-limited, gave up), copy, motion (reduced-motion safe), accessibility (live region, focus), text contrast >= 4.5:1
- [ ] Frontend: SPA waiting state with auto-retry after Retry-After plus jitter for up to ~3 min, editor stays usable, Cancel and Retry; embed: same state inside its retry loop, still no session before Run; default delay when Retry-After is missing
- [ ] Tests: JVM contract test of the 429 body and bounded Retry-After; Playwright for both pages on both hosts (backend-served, and Pages with API_BASE cross-origin) reading Retry-After, waiting, then succeeding; a stub without Retry-After (today's server) uses the default delay; contrast.js on the new state

## Status/code matrix
| Situation | Status | code | Retry-After | Old SPA | Old embed | New SPA and embed |
|---|---|---|---|---|---|---|
| Seat free | 201 | - | - | works | works | works |
| No free seat | 429 | SESSION_LIMIT_EXCEEDED | new, 5-30 s | unchanged: "Session limit reached - try later" | unchanged: stops | waiting room, retries |
| Rate limited | 429 | RATE_LIMITED | yes | error | stops | "Slow down", retries |
| Phase 3 only: worker waking | 503 | CAPACITY_WAKING | 3 | "Failed to create session" (recovers on reload) | retries | waking state, retries |

Old and new clients cannot be told apart, so "full" keeps its status and code; switching to 503 was rejected (old SPA would show "Failed to create session", old embed would retry blindly for up to 115 s).

## Acceptance
- The burst test never admits more than the cap, and every admitted session is usable.
- At capacity both pages wait and recover by themselves, on both hosts.
- Rollback: revert; old clients see today's 429 behaviour plus an unused header.
