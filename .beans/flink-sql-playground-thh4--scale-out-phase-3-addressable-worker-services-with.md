---
# flink-sql-playground-thh4
title: 'Scale-out phase 3: addressable worker services with spill-over placement'
status: draft
type: task
priority: normal
created_at: 2026-12-06T06:42:19Z
updated_at: 2026-12-06T07:12:25Z
parent: flink-sql-playground-yz6o
---

Phase 3 of docs/design/horizontal-scale.md (ADR 0011: planned direction, gated by the spike below). Draft until the spike passes.

- [ ] Spike first: two Railway services in a staging environment; confirm w2.railway.internal resolves and wakes a sleeping w2, measure the forward wait, and see how a CORS preflight to a waking worker fails (502 without CORS headers)
- [ ] IaC: services w2..wN plus one spare (one replica, app sleep, custom domain wN.sql.selectstar.stream as fixed by phase 2's CSP and allowlist, no pre-deploy Flyway)
- [ ] Worker role (app.worker.role=front|worker): on workers, public POST /api/sessions answers 403 CREATE_ON_FRONT_ONLY and creates nothing; /api/fiddles answers 404 NOT_ON_WORKER
- [ ] /internal/sessions: shared token (constant-time compare) AND private *.railway.internal Host; X-Playground-Client trusted only there
- [ ] Workers without a database: QUARKUS_FLYWAY_MIGRATE_AT_START=false, QUARKUS_HIBERNATE_ORM_SCHEMA_MANAGEMENT_STRATEGY=none, placeholder SUPABASE_DB_URL=jdbc:postgresql://127.0.0.1:1/worker-no-db with placeholder user/password, QUARKUS_DATASOURCE_HEALTH_ENABLED=false
- [ ] Session id names its worker; w1 places locally then forwards over the private network; pre-wake next worker at 75%
- [ ] Old client is never placed remotely: w1 forwards only creates that carry placement=remote; others get a local seat or 429 SESSION_LIMIT_EXCEEDED with Retry-After, never apiBase and never 503 CAPACITY_WAKING
- [ ] apiBase in SessionResponse (client side already shipped in phase 2, flink-sql-playground-57aq)
- [ ] CORS exposed-headers Retry-After on every worker (CSP connect-src for worker origins already shipped in phase 2)
- [ ] Test: public create on a worker gives 403 and allocates nothing; internal create with no/wrong token or public Host gives 403; spoofed client header on a public path ignored; valid internal create gives 201
- [ ] Test (JVM): on a full w1 with a free w2, a create without placement=remote gets 429 SESSION_LIMIT_EXCEEDED with Retry-After, w1 never calls /internal/sessions, w2 holds 0 sessions; the same create with placement=remote gets 201 with apiBase
- [ ] Test (browser, old client through spill-over): serve today's index.html, embed.html and js/ from the last pre-phase-2 commit (git show at setup); 9090 front at max-sessions=1 with its seat taken by a new client, 9091 worker free; old SPA create gets 429 and shows "Session limit reached - try later"; old embed Run shows its limit message; no request to w2's origin, no SESSION_NOT_FOUND (network log), w2 holds no session; after freeing w1's seat the old page's next create gets a local 201 and its query returns rows
- [ ] Test: a worker boots with the no-database variables, runs batch and streaming presets, logs no Agroal or Flyway connection attempt; /api/build-info passes
- [ ] Test (yz6o acceptance): 9090 front + 9091 worker, each max-sessions=1; second session lands on w2 with apiBase; presets run on both; kill w2; rebuild through w1 gets 429 SESSION_LIMIT_EXCEEDED with Retry-After, waiting state shows, journal kept; then DELETE w1's session (or restart w2) and the retry succeeds, journal replays, original query returns rows. Second run with a spare w3: the rebuild lands there at once
- [ ] Real browsers (Chromium, WebKit), SPA and embed, each served by w1 and by the Pages build: preflight to w2, JSON execute, incremental NDJSON from w2, readable Retry-After from w1 and w2, bounded retry after a CORS-less 502
- [ ] Railway staging run with two services via load-test.mjs with apiBase and placement=remote support before production

## Acceptance
- Two workers serve sessions end to end, including recovery at capacity (yz6o acceptance).
- Rollback: drop workers from the w1 worker list variable, then from IaC.
