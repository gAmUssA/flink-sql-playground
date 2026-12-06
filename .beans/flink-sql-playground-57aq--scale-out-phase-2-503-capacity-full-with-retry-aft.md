---
# flink-sql-playground-57aq
title: 'Scale-out phase 2: atomic session cap, Retry-After and a waiting room'
status: completed
type: task
priority: normal
created_at: 2026-12-06T06:42:19Z
updated_at: 2026-12-06T10:09:09Z
parent: flink-sql-playground-yz6o
---

Phase 2 of docs/design/horizontal-scale.md, section 4 (ADR 0011, accepted). Starts now.

- [x] Atomic admission in SessionManager: reserve a seat (Semaphore with maxSessions permits, or CAS) before creating; release exactly once per session (idle expiry, delete, close, failed create); drop Caffeine size-based eviction so an admitted session is never evicted for size
- [x] Burst test: 50 concurrent creates released together on a latch against max-sessions=10 give exactly 10 created and 40 x 429 SESSION_LIMIT_EXCEEDED with Retry-After; every accepted session runs SELECT 1; after delete/expiry (fake ticker) 10 new creates succeed. At SessionManager level and at REST level
- [x] Error contract (status/code matrix below): full stays 429 SESSION_LIMIT_EXCEEDED and gains Retry-After (5-30 s with jitter, at least 1); body stays {error, code}; RATE_LIMITED unchanged; 503 CAPACITY_WAKING reserved for phase 3. Note it in ADR 0010's error contract
- [x] CORS: quarkus.http.cors.exposed-headers=Retry-After (Pages SPA reading w1's delay; Retry-After is not CORS-safelisted)
- [x] Inert client side of remote placement (design section 2): sessionApiBase = apiBase || controlApiBase (window.API_BASE, never location.origin) for every session call; worker origin allowlist ^https://w[0-9]+\.sql\.selectstar\.stream$ (anything else fails the create); CSP connect-src https://*.sql.selectstar.stream in application.properties and scripts/build-static-site.js, index and embed; every create sends POST /api/sessions?placement=remote. A phase 2 server ignores the parameter and never sends apiBase
- [x] UX design step, before any frontend code: a UI specialist designs the waiting state for the SPA and the embed: states (waking, full, rate-limited, gave up), copy, motion (reduced-motion safe), accessibility (live region, focus), text contrast >= 4.5:1
- [x] Frontend: SPA waiting state with auto-retry after Retry-After plus jitter for up to ~3 min, editor stays usable, Cancel and Retry; embed: same state inside its retry loop, still no session before Run; default delay when Retry-After is missing
- [x] Tests: JVM contract test of the 429 body and bounded Retry-After; Playwright for both pages on both hosts (backend-served, and Pages with API_BASE cross-origin) reading Retry-After, waiting, then succeeding; a stub without Retry-After (today's server) uses the default delay (new client against old server); every create carries placement=remote; a stubbed allowlisted apiBase routes later session calls there, a non-allowlisted one fails the create, none uses controlApiBase on both hosts; contrast.js on the new state

## Status/code matrix
| Situation | Status | code | Retry-After | Old SPA | Old embed | New SPA and embed |
|---|---|---|---|---|---|---|
| Seat free on w1 | 201, no apiBase | - | - | works | works | works |
| Phase 3: w1 full, another worker free | new: 201 + apiBase; old: 429 | old: SESSION_LIMIT_EXCEEDED | old: yes | unchanged: "Session limit reached - try later" (never placed remotely) | unchanged: stops (never placed remotely) | works on the remote worker |
| No free seat anywhere | 429 | SESSION_LIMIT_EXCEEDED | new, 5-30 s | unchanged: "Session limit reached - try later" | unchanged: stops | waiting room, retries |
| Rate limited | 429 | RATE_LIMITED | yes | error | stops | "Slow down", retries |
| Phase 3: worker waking | 503 (new clients only) | CAPACITY_WAKING | 3 | never sent: old pages are not forwarded | never sent | waking state, retries |

Old = a page loaded before phase 2 (never sends placement=remote); new = phase 2 or later (always does). "Full" keeps its status and code; switching to 503 was rejected (old SPA would show "Failed to create session", old embed would retry blindly for up to 115 s). Old pages get no new status or body; their one cost is that in phase 3 they use only w1's seats until reloaded.

## Acceptance
- The burst test never admits more than the cap, and every admitted session is usable.
- At capacity both pages wait and recover by themselves, on both hosts.
- Rollback: revert; old clients see today's 429 behaviour plus an unused header.

## Summary of Changes

- Atomic admission: `SessionManager` takes a seat from a `Semaphore(max-sessions)` before creating, refuses with 429 when none is left, and releases it exactly once (removal listener on expiry, delete or shutdown; at once on a failed create). `cleanUp()` runs first; Caffeine has no size bound any more.
- Burst tests: `SessionAdmissionTest` (fast, 20 rounds of 50 vs 10), `SessionAdmissionSmokeTest` (SELECT 1 in every admitted session on the shared MiniCluster) and `SessionAdmissionResourceTest` (REST, SELECT 1 over HTTP). They fail on the old manager (11 or 12 admitted) and pass now.
- Error contract: 429 `SESSION_LIMIT_EXCEEDED` keeps its body and gains `Retry-After` (uniform 5-30 s, at least 1); `quarkus.http.cors.exposed-headers=Retry-After`; ADR 0010 carries a dated note.
- Inert remote placement: every create is `POST /api/sessions?placement=remote` (accepted and ignored by the server); session calls go to `sessionApiBase = apiBase || controlApiBase`; `apiBase` only from `^https://w[0-9]+\.sql\.selectstar\.stream$`; CSP `connect-src 'self' https://*.sql.selectstar.stream` in `application.properties` and the Pages build, both pages.
- Waiting room (docs/design/admission-ux.md): `js/admission.js` holds the decisions (event by body code, Retry-After clamp and jitter, 180 s budget, 90 s waking-only budget); `js/app.js` runs one wait for the SPA and the embed, with Waking, Full, Rate limited, Gave up and Seat found cards, Run as Cancel, Stop trying and Try again, one announcement per state. The embed still opens no session before Run. CSS from the prototype is in `css/style.css`.
- Tests: `admission.test.js` (node), `admission.spec.js` (Playwright, both pages on the backend-served host and the Pages build with a cross-origin API_BASE, Chromium and WebKit).

## Review round 2 (Codex code review, UI design QA of acbabb3)

- [x] Codex 2: admission browser tests on a paused page clock, each state held while asserted
- [x] Codex 1: a create whose 201 body read fails (abort, network) retries; invalid complete JSON still fails
- [x] B1: one "Still waiting for a seat." a minute, no repeated state sentence after it
- [x] B2: focus in the card follows the wait's end (seat: Run; give-up: Try again) and a Full to Rate limited redraw
- [x] B3: the embed keeps focus on Try again after a give-up
- [x] B4: the icon tile is still under prefers-reduced-motion in every state
- [x] B5: aria-disabled on Run while a press is ignored
- [x] Advisories 1, 3, 4, 5: card copy for a pending build and an idle rate limit, title on #tb-status, short-pane hint, "rate limited" badge
- [x] Spec and prototype corrections in docs/design/admission-ux.md and admission-ux/prototype.html

### Summary of round 2

- A create whose 201 body read is aborted or broken is a miss the wait retries; only a complete non-JSON body fails (`admAttempt`). Test: a real server that sends 201 headers and stalls.
- Admission browser tests run on a paused page clock and step it one delay at a time.
- One "Still waiting for a seat." a minute, never followed by the state sentence again.
- Focus that was in the waiting card survives every redraw: same button, else Try again after a give-up, else Run (SPA and embed).
- Reduced motion stills the icon tile in Waking, Full, Rate limited and Seat found (selector specificity, style.css and the prototype).
- Run Query carries `aria-disabled` while it ignores a press.
- Advisories: card copy for a pending Build Schema and an idle rate limit, `title` on `#tb-status`, "rate limited" badge, hint hidden under 120 px.
- docs/design/admission-ux.md: waking-only budget 1:30, DOM focus order, new copy rows, badge, reduced-motion note, answers to its open questions.

- Prototype (docs/design/admission-ux/prototype.html): waking-only meta "stops after 1:30", and states for a pending Build Schema, an idle rate limit and the rate-limit give-up ("rate limited" badge).
- `SessionAdmissionSmokeTest` waits for its SELECT 1 runs on its own pool, not the common ForkJoinPool: PR #100 sets the smoke JVM's common-pool parallelism to 2, and the waits starved the MiniCluster's start (bean 483m).
- embed.spec.js: the two tests that read the Waking card hold the create that ends the wait on a promise.
