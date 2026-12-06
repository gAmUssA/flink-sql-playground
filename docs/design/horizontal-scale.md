# Horizontal scale for the Flink SQL Playground

Status: the operator chose Railway on 2026-12-06. Phases 0 to 2 are accepted; phase 3 (option F) is the
planned direction, gated by the spike in bean `thh4`. See
[ADR 0011](../adr/0011-scale-out-with-addressable-workers.md). Date: 2026-12-06.
Bean: `flink-sql-playground-yz6o`. Every platform or price fact links its source; all sources were read
on 2026-12-06 unless a line says otherwise.

Goal: serve a conference room or a tutorial (50 concurrent sessions comfortably, a path to 200) and stay
close to free when nobody is using it. The operator pays the bill, so cost per idle hour matters as much
as capacity.

## TL;DR

1. Today's service is bigger than the brief assumed. Production allows about **30 sessions** (inferred
   from 60 MiniCluster slots), not 8, expires idle sessions after **1 minute**, and wakes from sleep in
   **about 3.7 s**, not 40 s (see "Facts checked"). In the sampled logs it carried at most 4 sessions at
   once, so CPU per session is not measured yet.
2. **Phase 0: scale up first.** Fix the batch hang (bean `483m`), turn the load test into a gate (bean
   `zd23`), measure, then raise the one service to 8 vCPU / 8 GB. Railway bills used CPU and memory, not
   the limit, so a bigger limit costs nothing while idle. That probably covers 50 sessions on one
   replica. "Probably" rests on an estimate of 0.1 vCPU per active session that phase 0 measures.
3. **Phase 1: make sessions rebuildable.** The client keeps a journal of the DDL it ran and replays it
   when the server answers `SESSION_NOT_FOUND`. This helps the single replica today: deploys, sleep and
   idle expiry stop losing the user's tables. It is the recovery layer under any placement scheme.
4. **Phase 2: admission control.** The session cap becomes atomic. At capacity the server keeps its
   `429 SESSION_LIMIT_EXCEEDED` answer and adds `Retry-After` (exposed to cross-origin pages), and the
   SPA and the embed show a waiting state that retries by itself.
5. **Phase 3: addressable workers on Railway.** Run N copies of the app as N separate Railway services
   (`w1` to `wN`), each with one replica, its own domain and its own app sleep. `w1` serves the page and
   is the only public way to create a session; the other workers create only on an authenticated
   internal call from `w1`. When `w1` is full it forwards the create call over Railway's private network to
   `w2`, and so on. The answer carries `apiBase`, and the client sends that session's calls straight to
   its worker. Idle workers sleep on their own, so unused capacity costs nothing. No sticky sessions, no
   shared session store and no new vendor are needed.
6. **Best alternative: Fly.io.** One app with N Machines. `fly-replay: instance=<id>` routes a request to
   the Machine that owns the session, behind one hostname. Routing is cleaner there, but Fly bills each
   running Machine for its full size: about twice Railway's usage billing under load, and far more at
   idle (cost table below). Cloud Run is not a fit: its affinity is a best-effort cookie, and it
   cannot address one instance.

| Concurrent sessions | Railway, recommended (per hour) | Fly.io (per hour) | Railway, per session-hour |
|---|---|---|---|
| idle (asleep) | $0 compute | ~$0.0025 (stopped rootfs, $1.80/month) | n/a |
| 8 | $0.041 | $0.183 | $0.0051 |
| 50 | $0.195 | $0.367 | $0.0039 |
| 200 | $0.739 | $1.466 | $0.0037 |

All loaded rows rest on the estimates in "Cost"; every figure comes from one script (Appendix A). A
2-hour, 50-person workshop costs about $0.39 of Railway usage, which is inside the plan's included usage credit.

## Facts checked (brief versus code versus production)

| Brief | What the code says | What production shows | Source |
|---|---|---|---|
| One replica, `us-west1`, 4 vCPU / 4 GB, app sleep on | Same (`.railway/railway.ts`) | `multiRegionConfig: us-west1: 1`, limits 4 vCPU / 4,000,000,000 B, `sleepApplication: true`. The live deployment reports region **`us-west2`**. | Railway MCP `describe-service`, `list-deployments` |
| Heap `-Xmx2048m` | Same (`Dockerfile` ENTRYPOINT and AOT training) | n/a | `Dockerfile` |
| Cold start about 40 s | Not in `docs/STARTUP.md`. 40 s is roughly the embed's wake **retry window** when attempts fail fast (7 pauses × 5 s = 35 s plus request time); if every attempt runs to its 10 s timeout the bound is 8 × 10 + 7 × 5 = **115 s** (`app.js` `WAKE_ATTEMPTS`, `WAKE_ATTEMPT_MS`, `WAKE_PAUSE_MS`). Locally, process start to first result takes 2.37 s (STARTUP.md). | Edge-measured wake from sleep: **3.7 s typical, 2.6 to 4.8 s** over 25 wakes in an HTTP log sample (60 slowest requests, Dec 2 to Dec 6). The edge retries `connection refused` 6 to 7 times while the JVM boots. Quarkus `started in` 2.0 to 2.9 s; MiniCluster up in 0.7 to 1.2 s; first execute after wake 2.36 s. | Railway HTTP logs (`upstreamErrors`, `totalDuration`), deploy logs |
| `flink.max-sessions=8`, idle timeout 3 m | The values in `application.properties` (`FlinkProperties` falls back to 3 and 15 m only when unset; `app.js` comments still say "15 idle minutes") | The MiniCluster starts with **`slots=60`**. Slots default to 2 × `maxSessions`, and no cluster-slots variable is set, so `FLINK_MAX_SESSIONS` is very likely **30** (an inference, not a read value). The idle timeout is **1 min**: `StartupLogger` prints `sessionIdleTimeout=1 min` at every boot. Variable values were not read on purpose: `list-variables` also returns the database password. | deploy log lines `Shared MiniCluster started … [slots=60, network=64m, managed/slot=32m]` and `Flink SQL Fiddle started [… sessionIdleTimeout=1 min]`; variable names from `describe-service` |
| 32 sessions locally peaked at 1.29 GB resident | DEPLOY.md, same | 7-day memory max 1.35 GB. In a deploy-log sample capped at 200 lines (Nov 30 21:33 to Dec 6 04:57): 59 JVM boots (2 to 18 a day), 83 sessions created, at most **4** active at once. | Railway metrics; deploy logs (`started in`, `Created session … (N active)`) |
| Rate limits are per-JVM Bucket4j | Same (ADR 0010). No production endpoint is annotated yet. | n/a | `ratelimit/` |

Two findings matter for capacity:

Units: Flink's `32m` is 32 MiB (1,048,576 bytes per MiB) and the JVM's `-Xmx2048m` / `-Xmx4g` are 2 and
4 GiB, while Railway's limit is decimal (4,000,000,000 bytes). Everything below is converted to decimal GB
by the calculation script in Appendix A.

- **Managed memory is outside the heap and outside DEPLOY.md's budget.** `SharedMiniCluster` sets the
  TaskManager's managed memory to 32 MiB × slots: a **2.013 GB** ceiling at 60 slots. Flink's
  `MemoryManager` hands it out on demand, to operators that use managed memory (batch sorts and hash
  aggregates), so it is a ceiling, not a reservation. Worst case at today's 4 GB limit with 30 sessions
  each running one batch job: 2.147 heap + 0.403 metaspace + 0.200 AOT cache mapping + 1.007 managed +
  0.067 network + ~0.200 threads and OS = **4.024 GB, over the 4.000 GB limit**. Production at 30
  sessions can therefore be OOM-killed by a room that runs batch queries together. (Estimate: it assumes
  the heap and metaspace fill to their maxima. Phase 0 checks it with Native Memory Tracking under load.)
- **At the proposed 8 GB / `-Xmx4g` with a cap of 50 sessions** (100 slots): the managed ceiling is
  32 MiB × 100 = 3.355 GB. With one batch job per session: 4.295 heap + 0.403 + 0.200 + 1.678 managed +
  0.134 network (128 MiB) + ~0.300 = **7.010 GB**, which fits. With both slots of every session using
  managed memory: **8.687 GB**, which does not. Phase 0 therefore sets managed memory to 16 MiB per slot
  (batch sorts spill earlier), which brings the 100-slot ceiling back to 7.010 GB, or sets the cap from
  the NMT measurement. (Estimate.)
- **Network buffers are fixed at 64 MiB for all slots.** That is 2,048 segments of 32 KiB. A job with one
  exchange needs roughly 10 to 20 segments, so about 100 concurrent shuffling jobs fit before Flink
  fails with "Insufficient number of network buffers". (Estimate; raise `flink.cluster-network-memory`
  along with slots.)

The 7-day memory metric averages 0.94 GB while the deployment status is `SLEEPING`, and its "current"
value stays at 0.946 GB while asleep. That metric seems to carry its last value forward. Every wake in
the logs is a fresh JVM (Quarkus boot, new MiniCluster), so nothing runs while asleep, and Railway
documents app sleep as stopping the service. This design therefore counts an asleep service as $0
compute. **Unverified against the invoice**: the operator should check the Usage page.

## 1. Current-state capacity model

### What a session holds

- A `FlinkSession`: two lazily created `TableEnvironment`s (batch, streaming), one planner thread
  (Calcite needs one thread per session), and the set of views that exist only in streaming.
- Two task slots on the shared MiniCluster (ADR 0001). A running job holds one slot. A streaming query
  holds its slot until it is stopped or `execution.stream-timeout` (3 m) ends it.
- No disk, no external state. Its catalog (temporary tables and views) lives in the two environments.

### Per-replica limits, in the order they are likely to bind

| Resource | Today at 4 vCPU / 4 GB | Measured or estimated | How to measure |
|---|---|---|---|
| **CPU in bursts.** Planning and Janino code generation take 0.35 to 0.5 s of one core per query (warm). Streaming jobs use CPU for as long as they run. | 4 vCPU. When 30 people press Run together: 30 × ~0.5 CPU-s spread over 4 cores ≈ 4 s of queueing. Background streaming jobs at an estimated ~0.1 vCPU each: 30 × 0.1 = 3 vCPU. **Likely the first limit.** | Warm query time is measured (STARTUP.md: 0.35 to 0.55 s, Apple Silicon). CPU per running stream is **estimated**. | `load-test.mjs` with an unbounded faker stream profile; watch Railway `CPU_USAGE` and p95 of `batch` |
| **Native memory** (managed and network, see above) | ~1.07 GB at 30 sessions all running batch (1.007 managed + 0.067 network) | Estimate | `-XX:NativeMemoryTracking=summary`, `jcmd VM.native_memory` during the load test |
| **Heap** | 2 GB. Base RSS after warm-up is 0.77 to 1.1 GB (prod metrics, STARTUP.md). 32 sessions locally peaked at 1.29 GB RSS, which implies about 10 to 15 MB per light session. `FlinkSession`'s comment claims ~50 MB per environment. | The RSS figure is measured, but with tiny queries. The per-session heap for real presets is **estimated at 10 to 50 MB**. | `jcmd GC.heap_info` and `GC.class_histogram` at N = 10, 30 and 50 sessions running presets |
| **Slots** | 60, two per session | Config | cheap: slots are threads |
| **Planner threads** | 30 platform threads | Config | not a limit at this scale |

### Sessions per replica

- **At 4 vCPU / 4 GB:** 30 configured. Memory goes over the limit at 30 if every session runs batch at
  once (4.024 GB estimate above). Latency for a room that presses Run together is CPU-bound.
- **At 8 vCPU / 8 GB with `-Xmx4g`:** an estimated 40 to 50 active sessions, as long as streaming jobs
  average ≤ 0.1 vCPU each and p95 batch latency stays under ~3 s. This is the phase 0 target, and a
  measurement must confirm it.

### Does bean 483m block trustworthy numbers?

Yes, for latency and timeouts. Batch queries submitted after a streaming query on the same session hit
the 30 s timeout. The count does not depend on load (3 to 4 per run from 8 to 40 users), so a capacity
run cannot tell "out of CPU" from "stuck waiting on a slot". RSS and CPU figures are still usable.
`483m` must be fixed before `zd23` sets a threshold and before anyone picks a production session cap.

## 2. Session placement across replicas

A session is live JVM state, so placement is the core problem. Railway's public edge balances replicas
**randomly** and **does not support sticky sessions**
([scaling docs](https://docs.railway.com/deployments/scaling#sticky-sessions);
[optimize performance](https://docs.railway.com/deployments/optimize-performance#load-balancing-between-replicas)).
With N replicas behind one domain, each call for an existing session reaches the wrong JVM with
probability (N−1)/N. Replay alone would therefore rebuild sessions on nearly every call; it is a
recovery layer, not a placement scheme. The options:

| Option | How | Replica dies | Deploy rolls | Replica sleeps | Scale-in with live sessions | Verdict |
|---|---|---|---|---|---|---|
| **A. Scale up one replica** | One bigger JVM | All sessions lost; client rebuilds (phase 1) | All lost; rebuild | All lost (expired anyway: idle 1 m in production < sleep 5 to 10 m) | n/a | Phase 0. Enough for 50 if measurements agree. No path to 200 within plan limits, and a single failure domain. |
| **B. Sticky routing at the edge** | Cookie or IP hash | — | — | — | — | **Not available on Railway.** On Cloud Run it is a best-effort cookie. Cookies also fail for the embed on third-party blogs and for the Pages SPA on another site (third-party cookie blocking). |
| **C. Replica in the session id + edge routing** | `sessionId = <replica>.<uuid>`; an edge rule routes by path | Rebuild | Rebuild | Rebuild | Sessions on the removed replica are lost | Railway edge rules can match a path or header but only block, allow, redirect or set caching; they cannot pick a replica ([edge rules](https://docs.railway.com/networking/edge-rules)). It works on **Fly.io** (`fly-replay: instance=`), see section 6. |
| **D. Rebuildable sessions only** | Client replays its DDL on every `SESSION_NOT_FOUND` | Fine | Fine | Fine | Fine | With random balancing, misses are (N−1)/N of calls, so every query pays a replay. Use it as the **recovery layer** (phase 1), not as placement. |
| **E. Router service in front of replicas** | A small proxy service resolves `w.railway.internal` (one AAAA record per replica) and routes by the replica id in the session | Rebuild | Replica IPs change on deploy; router re-resolves | Unclear: the router's private traffic keeps replicas awake. Railway applies app sleep "across all replicas", and per-replica sleep is undocumented. | Railway drains removed replicas; their sessions are lost | Feasible. Private DNS does return every replica's IP ([Railway staff answer](https://station.railway.com/questions/monitoring-replica-instances-89ab96a4); [launch-week post](https://blog.railway.com/p/launch-week-01-horizontal-scaling)). But it adds a third tier that must proxy NDJSON streams and stay awake, plus code we own. |
| **F. Addressable worker services (recommended)** | N services, one replica each, own domain, own app sleep; `w1` is the only public session-create path, places sessions and returns `apiBase` | That worker's sessions → `SESSION_NOT_FOUND` or 502 → client rebuilds through `w1` | Each worker restarts; its sessions rebuild | Workers sleep only after 5 to 10 min without outbound traffic. **Invariant to keep:** the session idle timeout stays below ~5 min (1 min in production per `StartupLogger`; 3 m in `application.properties`), so a session expires before its worker sleeps. If it does not, replay covers it. | No forced scale-in: unused workers fall asleep, and capacity shrinks by itself | **Recommended.** Uses only documented Railway features: services, private networking that wakes a sleeping service, per-service app sleep. |
| **G. Stateless API tier + session workers** | API service stateless; Flink in workers behind a queue | Rebuild | Rebuild | — | — | Same routing problem as E plus an RPC protocol for streaming results. Too much for the gain. Revisit only if Flink moves out of process (an SQL Gateway). |

### Option F in detail

```mermaid
sequenceDiagram
  participant B as Browser (SPA or embed, served by w1 or Pages)
  participant W1 as w1, the control API (window.API_BASE, or same origin)
  participant W2 as w2 (w2.sql.selectstar.stream)
  B->>W1: POST controlApiBase/api/sessions?placement=remote (phase 2+ client)
  alt w1 has a free seat
    W1-->>B: 201 sessionId w1.uuid, no apiBase (client uses controlApiBase)
  else w1 full and the create lacks placement=remote (pre-phase-2 page)
    W1-->>B: 429 SESSION_LIMIT_EXCEEDED, Retry-After 15 (never placed remotely)
  else w1 full, placement=remote
    W1->>W2: POST /internal/sessions over the private network (wakes w2)
    W2-->>W1: 201 sessionId w2.uuid
    W1-->>B: 201 sessionId w2.uuid, apiBase https://w2.sql.selectstar.stream
  else every worker full
    W1-->>B: 429 SESSION_LIMIT_EXCEEDED, Retry-After 15
  else next worker not ready in time
    W1-->>B: 503 CAPACITY_WAKING, Retry-After 3
  end
  B->>W2: POST /api/sessions/w2.uuid/execute/stream (direct, CORS)
  W2-->>B: NDJSON rows
```

- **Remote placement only for clients that can use it.** A page loaded before phase 2 reads only
  `sessionId` from the create answer and sends every session call to `controlApiBase`. Given a session
  on `w2`, it would call `w1` with `w2`'s id and get `SESSION_NOT_FOUND`, though the create succeeded.
  Its loaded JavaScript and CSP cannot change until a reload. So remote placement is opt-in per request:
  - A client that can use a remote session says so on create with the query parameter
    `placement=remote` (`POST /api/sessions?placement=remote`). A query parameter, not a header, keeps
    the create a CORS simple request (no preflight to a possibly sleeping `w1`).
  - `w1` places a create on another worker only when it carries `placement=remote`. Without it, `w1`
    creates locally if it has a seat, or answers `429 SESSION_LIMIT_EXCEEDED` with `Retry-After`, even
    when other workers have seats. An old page is never given an `apiBase`, never forwarded, and so
    never sees `503 CAPACITY_WAKING`.
  - Phase 2 ships the whole client side, inert until phase 3: `sessionApiBase = apiBase ||
    controlApiBase` for every session call, the worker origin allowlist, the CSP `connect-src` for
    `https://*.sql.selectstar.stream` (backend and Pages build, both pages), and `placement=remote` on
    every create. A phase 2 server ignores the parameter and never sends `apiBase`. Workers therefore use
    the fixed domains `wN.sql.selectstar.stream`, which the phase 2 CSP and allowlist already name.
  - The signal is per request, so phase 3 needs no waiting period: pages loaded before phase 2 simply
    stay on `w1`'s seats until reloaded.
- **Placement.** `w1` fills itself first, then tries the next worker in a configured list (`w2`, `w3`,
  …). Filling in order keeps the high-numbered workers asleep. Each worker only knows its own load, so
  no registry, heartbeat or shared store is needed, and heartbeats would keep workers awake anyway.
- **Pre-wake.** When `w1` passes ~75% of its cap it sends `GET /api/build-info` to the next worker over
  the private network. A request over the private network wakes a sleeping service
  ([serverless docs](https://docs.railway.com/deployments/serverless#waking-a-service-up)), so the next
  spill does not pay the ~4 s wake.
- **One public create path (worker role).** Every worker runs the same app, and today
  `SessionResource` creates a session on any `POST /api/sessions`. A caller could address `w2`'s public
  domain directly, skip `w1`'s admission and create-session rate limit, and fill every worker. So each
  service gets a role (`app.worker.role=front|worker`, a Railway variable):
  - `front` (`w1`): `POST /api/sessions` admits, creates locally or forwards. It is the only public
    create path, so `w1`'s in-memory create limit (bean `on62`) is the single, global admission point.
  - `worker` (`w2…wN`): `POST /api/sessions` answers `403` with code `CREATE_ON_FRONT_ONLY` and creates
    nothing. Sessions are created only by `POST /internal/sessions`, which requires both a shared token
    from a Railway variable (compared in constant time) and a private `Host` (`*.railway.internal`).
    Missing either answers `403` and allocates nothing.
  - `w1` passes the client address in `X-Playground-Client`, which a worker reads only on an
    authenticated internal call. On public paths it is ignored, like any other client header.
  - Tests: direct public create on a `worker` gives 403 and the session count stays 0; internal create
    with no token, a wrong token, or a valid token but a public `Host` gives 403; a spoofed
    `X-Playground-Client` on a public path is ignored by the rate limiter; a valid internal call gives
    201. Per-worker execution limits (bean `weay`) stay per worker, as accepted in section 3.
- **Client.** `controlApiBase` is today's `window.API_BASE` (empty means the page's own origin when `w1`
  serves the page; the Pages build sets it to `w1`'s origin). Each session gets
  `sessionApiBase = response.apiBase || controlApiBase`. A missing `apiBase` never means
  `location.origin`: on Pages that origin is a static host. Fiddles and build info stay on
  `controlApiBase`. The client accepts `apiBase` only if it matches the worker origin allowlist
  (`^https://w[0-9]+\.sql\.selectstar\.stream$`); any other value fails the create. Shipped in phase 2,
  inert until phase 3 (previous bullet).
- **CORS.** Cross-origin calls already work: `quarkus.http.cors.origins` defaults to any origin. But
  `Retry-After` is not a CORS-safelisted response header, so a Pages page (calling `w1`) or any page
  calling `w2` cannot read it. Every worker sets `quarkus.http.cors.exposed-headers=Retry-After`
  ([Quarkus CORS](https://quarkus.io/guides/security-cors);
  [MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Expose-Headers)).
  If `CORS_ORIGINS` is ever restricted, it must list the origins of the documents that call: the Pages
  origin and `sql.selectstar.stream`. The embed's iframe document makes the calls, so the framing
  blog's origin is not needed.
- **CSP.** The backend's `connect-src 'self'` and the Pages build's `connect-src 'self' <api origin>`
  must allow the worker origins, for `index.html` and `embed.html`: `https://*.sql.selectstar.stream`.
  This ships in phase 2, because CSP is fixed when a page loads. `frame-ancestors` is unchanged, and framing stays limited to `/embed.html` (ADR 0008).
- **Embed (#98).** No session before Run is unchanged. The first Run calls
  `POST /api/sessions?placement=remote` on `controlApiBase` (`w1`; on Pages, the configured `API_BASE`), takes `apiBase || controlApiBase` and
  reuses the session for later Runs.
- **Database: workers have none.** The image is built with the `supabase` profile (it fixes the JDBC
  driver at build time), and that profile, `application.properties` and the code would touch the
  database on a worker unless switched off. Railway services do not share runtime variables, so each
  worker service sets its own:
  - `QUARKUS_FLYWAY_MIGRATE_AT_START=false` and
    `QUARKUS_HIBERNATE_ORM_SCHEMA_MANAGEMENT_STRATEGY=none` (both default to on in
    `application.properties`; DEPLOY.md sets them on `w1` for the same reason).
  - `SUPABASE_DB_URL=jdbc:postgresql://127.0.0.1:1/worker-no-db` with placeholder user and password,
    the same trick the Dockerfile's AOT training uses. No credentials reach a worker, and any accidental
    database call fails at once instead of opening a pooler connection.
  - `QUARKUS_DATASOURCE_HEALTH_ENABLED=false`, so no health probe dials the placeholder.
  - Role `worker`: `/api/fiddles` answers `404` with code `NOT_ON_WORKER`. The client already sends
    fiddle calls to `controlApiBase`; this makes the boundary hold on the server too.
  - Validation (phase 3): boot a worker with exactly these variables, create a session through
    `/internal/sessions`, run a batch and a streaming preset, and check that it booted, ran, and logged
    no Agroal or Flyway connection attempt. The health check (`/api/build-info`) must pass without a
    database.
  `w1` keeps the real Supabase settings, the pre-deploy Flyway command and the fiddle endpoints.
- **Deploys.** Every worker service builds from the same repo and branch, so a merge restarts all of
  them, and all sessions rebuild once. That is no worse than today, where a deploy drops every session.
- **A worker fails during a full event.** Its users' clients get `SESSION_NOT_FOUND` or a 502, then ask
  `w1` for a new session. If no worker has a free seat, `w1` answers `429 SESSION_LIMIT_EXCEEDED` with
  `Retry-After`. The client keeps its DDL journal and shows the waiting state (phase 2); when a seat
  frees (an idle session expires after 1 min, a user leaves, or the failed worker comes back), the next
  retry succeeds, the journal replays and the query runs. To make this rare, the worker list always
  holds **one spare worker** beyond the expected load: it sleeps, costs nothing until used, and takes
  the rebuilds of a failed worker at once.

## 3. Shared state without a new vendor

| State | Needed for option F? | Design |
|---|---|---|
| Sessions | No shared store: placement is explicit, and recovery is client replay | — |
| Session registry | No. The session id carries its worker; a worker answers for its own sessions only | — |
| Rate limits | **No, for the planned limits, once the worker role is enforced** (section 2: workers reject public creates). Then all session creates enter through `w1`, so a create-session limit there (bean `on62`) is global. Per-session planning limits (bean `weay`) live where the session lives. A client with sessions on two workers gets twice the per-IP execute limit, which is acceptable. | Keep Bucket4j in memory (ADR 0010). Forwarded creates carry the client IP, so `w2` does not bucket every forwarded call under `w1`'s address. |
| Rate limits, if they must ever be global per IP | Optional | Bucket4j's PostgreSQL integration: `Bucket4jPostgreSQL.selectForUpdateBasedBuilder(dataSource)` or `.advisoryLockBasedBuilder(dataSource)` ([Bucket4j 8.14.0 reference](https://bucket4j.com/8.14.0/toc.html)). Both lock inside one transaction (`SELECT … FOR UPDATE`, `pg_advisory_xact_lock`), so they work through Supabase's **transaction-mode pooler** on 6543, which the app already uses with `prepareThreshold=0`. Keys are `BIGINT`, so `tier:ip` needs a 64-bit hash. Costs: one database round trip per limited call, and database traffic that briefly blocks app sleep. The artifact name (`bucket4j_jdk17-postgresql`) is inferred from the naming pattern; confirm it in a spike. |
| Fiddles | Already in Supabase Postgres | Unchanged; only `w1` connects. Workers run with a placeholder database URL and reject `/api/fiddles` (section 2). |

**Supabase limits at N workers.** The Nano/free and Micro computes allow **200 pooler clients** and
**60 direct connections**, with a default pool size of 15
([compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk)). The app's pool is at
most 3 connections per JVM (`application-supabase.properties`). Under option F only `w1` connects (workers have
no database settings, section 2), so the count stays at 3. Under option E with a Postgres rate-limit store, it is 3 × N clients: 20 replicas
would use 60 of 200. Transaction mode does not support prepared statements; the app already disables
them ([Supabase connecting](https://supabase.com/docs/guides/database/connecting-to-postgres)).

**Railway Redis or Postgres** would cost little: they bill like any service, at the usage rates in
section 7. But they never sleep unless configured to, and an open connection keeps the app awake
([serverless docs](https://docs.railway.com/deployments/serverless#inactive-service-detection)). Not
recommended while nothing needs them.

## 4. Admission control at capacity

The server today: `SESSION_LIMIT_EXCEEDED` is HTTP 429 with **no `Retry-After`**
(`GlobalExceptionHandler`). The full SPA's `createSession()` shows "Session limit reached — try later" and
stops. The embed's quiet path treats 429 as final and retries only 502, 503, 504 and network errors.

### The cap must be atomic first

`SessionManager.createSession()` checks `estimatedSize()` and inserts later, with no reservation. N
concurrent creates can all see a free seat. Caffeine's `maximumSize(maxSessions + 1)` then evicts an
already admitted session to make room, instead of refusing the newcomer. That is the 50-people-press-Run
case, and spill-over placement depends on "full" being exact. Phase 2 therefore:

- reserves a seat atomically before creating (a `Semaphore` with `maxSessions` permits, or a CAS on a
  counter), and refuses when none is left;
- releases the seat exactly once per session: in the removal listener for idle expiry, explicit delete
  and close, and on a failed create;
- drops Caffeine's size-based eviction, so the cache never evicts an admitted session for size.
- Test: a create burst of 50 concurrent calls (started together on a latch) against `max-sessions=10`.
  Exactly 10 succeed and 40 get `429 SESSION_LIMIT_EXCEEDED` with `Retry-After`; each accepted session
  then runs `SELECT 1`; after deleting or expiring them (fake ticker), 10 new creates succeed. Run it at
  unit level (`SessionManager`) and at REST level.

### Error contract: compatible, no new status for "full"

The server cannot tell an old page from a new one by status handling, so "full" keeps today's status
and code and only gains information. The one signal it does get is `placement=remote` on create
(section 2), and it uses that only to decide whether remote placement is allowed. The rejected
alternative, switching "full" to `503 CAPACITY_FULL`, would make an old full SPA show "Failed to create
session" and an old embed retry blindly for up to 115 s, for no gain.

"Old" means a page loaded before phase 2 (today's `app.js`); it never sends `placement=remote`. "New"
means a phase 2 or later page; it always does.

| Situation | Status | `code` | `Retry-After` | Old SPA | Old embed | New SPA and embed |
|---|---|---|---|---|---|---|
| Seat free on `w1` | 201, no `apiBase` | — | — | works | works | works |
| Phase 3: `w1` full, another worker has a seat | new: 201 with `apiBase`; old: **429** | old: `SESSION_LIMIT_EXCEEDED` | old: yes | unchanged: "Session limit reached — try later" (never placed remotely) | unchanged: stops (never placed remotely) | works on the remote worker |
| No free seat anywhere (any phase) | **429** | `SESSION_LIMIT_EXCEEDED` (unchanged) | **new**: 5 to 30 s with jitter, at least 1 | unchanged: "Session limit reached — try later" | unchanged: stops | waiting room, retries after `Retry-After` |
| Client over its rate limit | 429 | `RATE_LIMITED` (ADR 0010) | yes | error | stops | "Slow down", retries after `Retry-After` |
| Phase 3: next worker still waking past ~8 s | 503 (new clients only) | `CAPACITY_WAKING` | 3 | never sent: old pages are not forwarded | never sent | waking state, retries |

- The body shape stays `{error, code}`. The client tells "full" from "slow down" by `code`, not by status.
- `Retry-After` is readable cross-origin only with `quarkus.http.cors.exposed-headers=Retry-After`.
  Phase 2 needs it already, for the Pages SPA reading `w1`.
- **Old clients get no new status or body.** Their one cost: in phase 3 they use only `w1`'s seats, so
  they can see today's "full" answer while other workers still have seats. A reload loads the new page.
- Tests:
  - Old client against a new server: a JVM contract test asserts that the full answer is still 429 /
    `SESSION_LIMIT_EXCEEDED` with the ADR 0010 body plus a bounded `Retry-After`. In phase 3, the
    old-client spill-over test (section 9) runs today's `app.js` through a create on a full `w1` with a
    free `w2`.
  - New client against an old server: a stub serving today's 429 without `Retry-After`; the new client
    falls back to a default delay.
  - New client against a new server: Playwright with a stubbed API, both pages, both hosts. The client
    waits and then succeeds; every create carries `placement=remote`; a stubbed `apiBase` on the
    allowlist routes later session calls there; one off the allowlist fails the create.

### Waiting room

- **No server queue.** A server-side queue needs shared state and keeps workers awake. There is no
  position number. Jitter plus the 1 min production idle timeout give a fair-enough rotation at a
  workshop.
- **SPA.** The editor stays usable. A waiting state retries after `Retry-After` plus jitter, for up to
  ~3 minutes, then offers a Retry button; Cancel stops it.
- **Embed.** The same state inside the results area, in the existing retry loop. Still no session before
  Run.
- **Design first.** A UI specialist designs the waiting state for both pages before the frontend is
  built: states (waking, full, rate-limited, gave up), copy, motion (reduced-motion safe),
  accessibility (live region, focus), and text contrast ≥ 4.5:1 (`src/test/e2e/contrast.js`).
- **Cold-starting capacity (phase 3).** With pre-wake, a new worker is usually awake before it is
  needed. If not, the client sees `CAPACITY_WAKING` for about 4 s.
- **Events.** Keep the idle timeout short (1 min in production today). With replay (phase 1), losing an
  idle session costs the user one replay, not their tables.

## 5. Autoscaling and scale-to-zero on Railway (verified 2026-12-06)

| Capability | Railway today | Source |
|---|---|---|
| Horizontal autoscaling | **None.** The replica count is set by hand (dashboard, `railway scale`, API). Changing it applies as a staged change without a redeploy; removed replicas are drained. Vertical scaling within the limits is automatic. | [Scaling](https://docs.railway.com/deployments/scaling), [compare to Render](https://docs.railway.com/platform/compare-to-render#how-do-railway-and-render-scale-applications) |
| Load balancing | Random among the replicas of a region; nearest region first | [Scaling](https://docs.railway.com/deployments/scaling#load-balancing-between-replicas) |
| Sticky sessions | **Not supported** | same |
| Per-replica public addressing | Not supported by the public proxy. The private DNS name returns one AAAA record per replica. | [Railway staff, Central Station](https://station.railway.com/questions/monitoring-replica-instances-89ab96a4) (secondary) |
| App sleep ("Serverless") | Sleeps after 5 to 10 min without **outbound** packets. Woken by public traffic or private-network traffic. The first request may get a 502. Applies to all replicas of a service. Takes effect on the next deploy. | [Serverless](https://docs.railway.com/deployments/serverless) |
| Replica id | `RAILWAY_REPLICA_ID`, `RAILWAY_REPLICA_REGION` env vars | [Optimize performance](https://docs.railway.com/deployments/optimize-performance#replica-id-environment-variable) |
| Private networking | `<service>.railway.internal`, WireGuard, no egress charge, works across regions | [Private networking](https://docs.railway.com/networking/private-networking), [how it works](https://docs.railway.com/networking/private-networking/how-it-works) |
| Edge rules | Match IP, host, path, header; block, allow, challenge, redirect, cache. No routing to a replica. | [Edge rules](https://docs.railway.com/networking/edge-rules) |
| Plan limits | Hobby: 6 replicas, 48 vCPU / 48 GB total including replicas, 50 services per project, 2 custom domains per service. Pro: 42 replicas, 1,000 vCPU / 1 TB; up to 24 vCPU / 24 GB per replica. | [Plans](https://docs.railway.com/pricing/plans), [Free plan](https://docs.railway.com/pricing/free-plan#free-vs-trial), [domains](https://docs.railway.com/networking/domains/working-with-domains#important-considerations), [optimize performance](https://docs.railway.com/deployments/optimize-performance#configure-horizontal-scaling) |
| Pricing | RAM $10 / GB / month ($0.000231 / GB / min); CPU $20 / vCPU / month ($0.000463 / vCPU / min); egress $0.05 / GB. Billed per minute **for what the container uses**, not its limit. Hobby $5/month includes $5 of usage; Pro $20 includes $20. | [Plans](https://docs.railway.com/pricing/plans), [understanding your bill](https://docs.railway.com/pricing/understanding-your-bill), [compare to Northflank](https://docs.railway.com/platform/compare-to-northflank#railway-2) |

The workspace is a "team" workspace (Railway MCP `list-workspaces`), which suggests Pro, but the plan
was not confirmed. Option F needs at most 4 to 6 services with one replica each, which fits Hobby and
Pro. Each worker uses one custom domain, `wN.sql.selectstar.stream` (fixed in phase 2's CSP and
allowlist; section 2).

What option F gets from these pieces is effectively **autoscaling with scale-to-zero**: workers wake on
the first private-network request from `w1`, and they sleep when quiet. The ceiling is the number of
worker services defined in IaC, which costs nothing while they sleep.

## 6. Alternative platforms

### Fly.io: the best alternative

- **Routing to a named Machine.** Yes. The app answers `fly-replay: instance=<machine id>`, or the
  client sends `fly-force-instance-id: <id>`, and Fly Proxy delivers the request to that Machine.
  `prefer_instance` falls back to another Machine
  ([dynamic request routing](https://fly.io/docs/networking/dynamic-request-routing/)). The session id
  can carry the Machine id (`FLY_MACHINE_ID`,
  [runtime environment](https://fly.io/docs/machines/runtime-environment/)). Any Machine that receives a call for another Machine's
  session replays it. A full Machine answers `fly-replay: elsewhere=true` to a create. One hostname: no
  CSP change and no per-worker domains.
- **Scale to zero.** `auto_stop_machines` / `auto_start_machines`. Fly Proxy starts a stopped Machine
  when a request arrives, and decides "excess capacity" from per-Machine concurrency limits
  ([autostop/autostart](https://docs.fly.io/launch/autostop-autostart),
  [Fly Proxy](https://docs.fly.io/reference/fly-proxy)). `suspend` resumes faster than `stop`, with
  caveats to check for a 4 to 8 GB Machine. **Unverified:** whether a replay to a specific *stopped*
  Machine starts it. A community thread shows the proxy starting stopped Machines on request
  ([community](https://community.fly.io/t/stopped-machine-with-autostart-false-and-cordoned-is-started-by-fly-proxy/28720)),
  but the docs do not say it for `instance=`. Other community reports warn that a replay storm can form
  when no Machine has room ([community](https://community.fly.io/t/queue-worker-architecture-with-autostop-autostart-machines/22157)).
- **Pricing.** A Machine bills its full preset per second while started, whatever it uses.
  performance-2x · 4 GB $0.0917/h; performance-4x · 8 GB $0.1833/h; a stopped Machine pays $0.15 per GB
  of rootfs per month. These are Ashburn prices; `sjc` may differ
  ([Fly pricing](https://fly.io/pricing), [resource pricing](https://fly.io/docs/about/pricing/)). Shared
  CPUs are guaranteed 1/16 of a core and are a poor fit for Janino code generation bursts
  ([Fly on shared CPU](https://fly.io/learn/paas-pricing-compared)).
- **Migration price.** DEPLOY.md already documents Fly. Work: `fly.toml` (services, concurrency,
  autostop, `release_command` for Flyway in place of Railway's pre-deploy), secrets, the custom domain
  and its certificate, a GitHub Actions deploy job with `flyctl` (a CI change), the session-id
  replay/forward code (about the size of option F's dispatcher, minus the CSP and domain work), and
  rewriting AGENTS.md and DEPLOY.md's deploy story. Estimate: 2 to 3 days of work plus one week running
  in parallel. Supabase stays. Railway is retired.

### Google Cloud Run: not a fit

- **Session affinity** is a best-effort cookie with a 30-day TTL. It breaks when an instance stops,
  reaches max concurrency, or reaches its CPU limit
  ([session affinity](https://cloud.google.com/run/docs/configuring/session-affinity)), which is exactly
  under load. Cookies are also third-party for the embed and the Pages SPA. It cannot address an
  instance, so it is option D (replay every miss) at scale.
- **Background work.** Streaming jobs and the MiniCluster run between requests. Request-based billing
  throttles CPU outside requests, so the service would need instance-based billing (CPU always
  allocated).
- **Pricing** (us-central1, Tier 1): request-based $0.000024 / vCPU-s and $0.0000025 / GiB-s while
  active, idle min-instance $0.0000025 ([Cloud Run pricing](https://cloud.google.com/run/pricing),
  official). Instance-based $0.000018 / vCPU-s and $0.000002 / GiB-s
  ([secondary](https://dev.to/abhijais1/google-cloud-run-pricing-explained-request-vs-instance-billing-in-2026-2jpe)).
  `min-instances` defaults to 0 ([min instances](https://cloud.google.com/run/docs/configuring/min-instances)),
  and maximum concurrent requests per instance is configurable
  ([concurrency](https://cloud.google.com/run/docs/about-concurrency)). Concurrency counts requests,
  not sessions, so it cannot cap sessions per instance.
- Verdict: no. Its cost would be comparable to Fly's, and placement would still have to be built.

### Others considered

- **Render**: horizontal autoscaling on CPU and memory with fixed instance sizes, per
  [Railway's comparison](https://docs.railway.com/platform/compare-to-render) (secondary; Render's own
  docs, per-instance routing and paid-tier scale-to-zero were not checked). Same placement problem as
  Railway.
- **A Hetzner VPS** (DEPLOY.md): cheapest for always-on capacity, but no scale-to-zero, and someone
  operates it. A fallback for a fixed event, not the default.

## 7. Cost

### Assumptions (estimates until phase 0 measures them)

- Awake, idle worker: 1.0 GB RSS (prod metrics 0.77 to 1.35 GB) and 0.02 vCPU (prod 7-day CPU average
  while awake is lower still).
- Each **active** session adds 40 MB and averages **0.1 vCPU** (planning bursts plus a running stream).
  This is the one number that decides everything below.
- Worker size 8 vCPU / 8 GB, session cap 40 per worker for "comfortable" (so 50 sessions use 2 workers
  and 200 use 5).
- Railway: $0.01386 per GB-hour and $0.02778 per vCPU-hour ($0.000231 and $0.000463 per minute × 60).
  Fly: performance-4x · 8 GB at $0.1833/h, one Machine per 25 sessions (4 dedicated cores at 0.1 vCPU
  each, with headroom).

### Per hour, sustained load

Every figure in this section, the TL;DR and section 8 is computed by one script from unrounded inputs
and rounded only for display (the script in Appendix A). Railway columns are $/hour; `$/session-hour` divides the unrounded total.

**Railway, option F**

| Sessions | Workers | Memory GB | vCPU | Memory $ | CPU $ | $/hour | $/session-hour |
|---|---|---|---|---|---|---|---|
| 8 | 1 | 1.0 + 8 × 0.04 = 1.32 | 0.02 + 0.8 = 0.82 | 0.018295 | 0.022780 | **0.041** | 0.0051 |
| 50 | 2 | 2.0 + 2.0 = 4.0 | 0.04 + 5.0 = 5.04 | 0.055440 | 0.140011 | **0.195** | 0.0039 |
| 200 | 5 | 5.0 + 8.0 = 13.0 | 0.10 + 20.0 = 20.1 | 0.180180 | 0.558378 | **0.739** | 0.0037 |

**Fly.io, one app, fly-replay**

| Sessions | Machines started | $/hour | $/session-hour |
|---|---|---|---|
| 8 | 1 | 0.183 | 0.0229 |
| 50 | 2 | 0.367 | 0.0073 |
| 200 | 8 | 1.466 | 0.0073 |

### Per month

Sustained means that load held for every hour of a 730-hour month: the comparable figure. Real use is
event-shaped, so the event rows follow.

| Load | Railway, option F | Fly.io |
|---|---|---|
| Idle (today's traffic: 59 boots in 5.3 days ≈ 11 wakes/day × ~20 min ≈ 110 awake hours) | 110 h × (1.0 × 0.01386 + 0.02 × 0.02778) = **$1.59** usage, inside the plan credit; plus the plan fee ($5 Hobby / $20 Pro, each including the same amount of usage) | 110 h × $0.1833 = $20.16, plus stopped rootfs ~1.5 GB × 8 Machines × $0.15 = $1.80 → **$21.96** |
| 8 sustained | 730 × 0.041075 = **$30** | 730 × 0.1833 = **$134** |
| 50 sustained | 730 × 0.195451 = **$143** | 730 × 0.3666 = **$268** |
| 200 sustained | 730 × 0.738558 = **$539** | 730 × 1.4664 = **$1,070** |
| Event: four 2-hour workshops at 50 people | 8 h × 0.195451 = $1.56 | 8 h × 0.3666 = $2.93 |
| Event: one 2-hour talk at 200 people | 2 h × 0.738558 = $1.48 | 2 h × 1.4664 = $2.93 |

A realistic month (idle plus a few events) stays inside Railway's included usage. On Railway the money
that matters is the **awake idle hours**: 1 GB × 730 h = $10.12/month if a worker never sleeps. Anything
that keeps a worker awake (open database connections, heartbeats, a warm standby) costs about that much
per worker.

Sensitivity: if streams average 0.2 vCPU instead of 0.1, the Railway loaded rows roughly double on CPU
(50 sessions: $0.334/h). Fly needs twice the Machines, which also roughly doubles its cost. The ranking
does not change.

## 8. Cold-start reduction

Measured: a sleeping service answers after 3.7 s (4.8 s max), and the first query then takes ~2.4 s.
The SPA hides both with warm-on-load; the embed shows a waiting state. Under option F, a new worker is a
woken sleeping service, so it also starts in ~4 s, not a fresh image pull. Under a deploy, a fresh
container's start time (image pull, health check) is **not measured**, and nobody waits on it because
the old deployment serves until the new one is healthy.

| Option | Gain | Cost | Verdict |
|---|---|---|---|
| Trained AOT cache (ADR 0002) | Already in place: start to first result 3.5 s → 2.4 s locally | ~200 MB more RSS while awake ($0.0028 per awake hour) | Keep |
| **Pre-wake the next worker at 75%** (option F) | Removes the 4 s from the first spill | One extra ~10-minute wake per event: ≈ $0.0024 | **Do it** (phase 3) |
| Warm standby (`w1` never sleeps) | Removes the 4 s for the first visitor | $10.52/month (1 GB and 0.02 vCPU × 730 h) | No: 4 s is masked already. Turn it on by hand for an event day only. |
| JEP 516, AOT object caching with any GC (JDK 26) | Lets the AOT cache hold heap objects in a GC-neutral form ([JEP 516](https://openjdk.org/jeps/516)); small gain on G1, which could already map them | A JDK 26 move (non-LTS) | Revisit with the next LTS |
| CRaC (checkpoint after warm-up) | Could cut boot plus first query to well under a second | Needs a CRaC JDK, quiescing the MiniCluster's Netty/Pekko sockets, and checkpoint privileges that Railway containers likely lack (unverified); STARTUP.md already calls it experimental with Flink | No: ≤ 6 s total to win, high risk |
| Smaller heap per worker | None for start time (no `-Xms`, G1 grows on demand) | — | No; size the heap for sessions |
| Fly `suspend` | Resume from a memory snapshot, likely sub-second | Fly-only; size caveats unverified | A point for Fly if the operator moves |

## 9. Recommendation and phased migration

The operator chose Railway on 2026-12-06 (ADR 0011). Scale up first, add the recovery layer and
admission control, then scale out with addressable workers once the spike in bean `thh4` confirms
option F. Fly.io stays the evaluated alternative. Each phase has its own bean under `yz6o`.

### Phase 0: measure, fix what distorts numbers, scale up (bean `tm93`, todo)

- Fix bean `483m` (batch after streaming hangs) and land bean `zd23` (load test as a gate), with an
  added unbounded-stream profile and NMT/heap sampling.
- Measure on a production-shaped container (8 vCPU / 8 GB, `-Xmx4g`, AOT cache): p95 batch, CPU per
  running stream, RSS and native memory at 10 / 30 / 50 sessions. Record the results in DEPLOY.md, with
  managed memory in its budget, in MiB/GiB.
- Set `FLINK_MAX_SESSIONS`, managed memory per slot (16 MiB unless NMT shows 32 MiB fits) and
  `flink.cluster-network-memory` from the measurements.
- **Forward order:** raise `limitOverride` in `.railway/railway.ts` (`railway config apply`) first, then
  merge the image change (`-Xmx` in the Dockerfile ENTRYPOINT and the AOT training run, which must match),
  then raise `FLINK_MAX_SESSIONS`.
- Test: `zd23`'s gate at the new cap, with 0 timeouts; NMT peak under the container limit.
- **Rollback, in this order** (the reverse; never shrink the container under a bigger heap):
  1. Lower `FLINK_MAX_SESSIONS` back to 30 and restore managed and network memory settings. This
     restarts the service, so do it in a quiet window. Sessions drop: until phase 1 ships, users reload.
  2. Revert the image commit (the `-Xmx` in ENTRYPOINT and AOT training back to 2048m). Wait for the
     deploy to be healthy, and check the startup log shows the old heap.
  3. Only then apply the previous `.railway/railway.ts` limits (4 vCPU / 4,000,000,000 B) with
     `railway config apply`.

### Phase 1: rebuildable sessions (client replay) (bean `grrj`, draft)

- The client keeps a per-session journal of statements that changed the catalog and succeeded (CREATE,
  DROP, ALTER, USE, SET, RESET; temporary views and functions), with their mode. It is capped (e.g. 200
  statements / 256 KB). INSERTs and queries are not journaled.
- On `SESSION_NOT_FOUND` (or a 502/503 or network failure from a session's worker, after one retry), the
  client creates a new session, replays the journal in order, stopping at the first failure and showing
  it, then retries the original call once. If the new create gets `429 SESSION_LIMIT_EXCEEDED`, the
  journal is kept and the waiting state (phase 2) takes over. Status line: "Session restored (12
  statements)". The embed replaces its "Press Run to start a new one" with the same automatic path,
  still with no session before Run.
- Test: a Playwright test with a stubbed API that answers `SESSION_NOT_FOUND` mid-run and checks the
  replay order and the retried call. A smoke test that deletes the session server-side between two runs
  of a preset. Roll back: a flag in `app.js` (`window.SESSION_REPLAY=false`), or revert.

### Phase 2: admission control and waiting room (bean `57aq`, todo)

- Atomic seat reservation and release, with the concurrent create-burst test (section 4).
- The section 4 status/code matrix: "full" stays `429 SESSION_LIMIT_EXCEEDED` and gains `Retry-After`;
  `RATE_LIMITED` unchanged; `CAPACITY_WAKING` reserved for phase 3. Update ADR 0010's error contract note.
- `quarkus.http.cors.exposed-headers=Retry-After`.
- The inert client side of remote placement (section 2): `sessionApiBase = apiBase || controlApiBase`
  for every session call, the worker origin allowlist, CSP `connect-src` for
  `https://*.sql.selectstar.stream` (backend and Pages build, both pages), and `placement=remote` on
  every create.
- UX design step: a UI specialist designs the waiting state for the SPA and the embed (states, copy,
  motion, accessibility, contrast ≥ 4.5:1) before the frontend is built. Then the frontend.
- Tests: the burst test; a JVM contract test of the 429 body and header; Playwright for both pages on
  both hosts (backend-served, and Pages with `API_BASE` cross-origin) reading `Retry-After`, waiting,
  then succeeding; a stub without `Retry-After` (today's server) falls back to a default delay;
  every create carries `placement=remote`; a stubbed `apiBase` routes session calls there (allowlisted)
  or fails the create (not allowlisted); no `apiBase` uses `controlApiBase` on both hosts;
  `contrast.js` for the new state.
- Roll back: revert. Old clients see exactly today's 429 behaviour, plus an unused header.

### Phase 3: addressable workers (option F) (bean `thh4`, draft, gated by its spike)

- Spike first: two Railway services in a staging environment. Does `w2.railway.internal` resolve and
  wake a sleeping `w2`, how long does the forward wait, and how does a CORS preflight fail against a
  waking worker (a 502 without CORS headers)?
- IaC: services `w2` … `wN` plus one spare in `.railway/railway.ts` (same source, Dockerfile, health
  check; one replica; app sleep on; no pre-deploy Flyway), domains `wN.sql.selectstar.stream` (fixed:
  the phase 2 CSP and allowlist name them). Variables per worker: role `worker`, index, internal token, and the no-database set (section
  2). On `w1`: role `front`, the worker list, the token.
- App: session id prefix; `w1` spill and forward with a timeout, **only for creates that carry
  `placement=remote`** (others get a local seat or 429); pre-wake at 75%; worker role (public
  create refused on workers, `/api/fiddles` refused on workers); `/internal/sessions` guarded by token
  and private host; forwarded client IP; `apiBase` in `SessionResponse`. Frontend: nothing new; the
  client side shipped in phase 2.
- Tests:
  - Role boundary (section 2): public create on a worker gives 403; spoofed internal calls give 403; a
    spoofed client header on a public path is ignored.
  - No database on a worker (section 2): boot with the placeholder URL, run presets, no connection
    attempts.
  - Old client is never placed remotely. JVM level: on a full `w1` with a free `w2`, a create without
    `placement=remote` gets 429 `SESSION_LIMIT_EXCEEDED` with `Retry-After`, `w1` never calls
    `/internal/sessions`, and `w2`'s session count stays 0. The same create with `placement=remote` gets
    201 with `apiBase`.
  - **Old client through spill-over, in a browser.** The test writes today's `index.html`, `embed.html`
    and `js/` from the last pre-phase-2 commit (`git show <sha>:<path>` at setup) and serves them.
    Setup: 9090 `front` at `max-sessions=1` with its seat taken by a new client, and 9091 `worker` with a
    free seat. The old SPA's create gets 429 and shows "Session limit reached — try later". The old
    embed's Run shows its limit message. Neither page sends a request to `w2`'s origin or gets
    `SESSION_NOT_FOUND` (Playwright network log), and `w2` holds no session. After the test frees
    `w1`'s seat, the old page's next create gets a local 201 and its query returns rows.
  - **Two-worker end to end (yz6o acceptance).** Locally: two app processes (9090 `front`, 9091
    `worker`), each at `max-sessions=1`, `w1` spilling to `w2`. Create two sessions. The second carries
    `apiBase` for `w2`. Run a batch and a streaming preset on each, then kill `w2`. The client's rebuild
    through `w1` gets `429 SESSION_LIMIT_EXCEEDED` with `Retry-After` (no free seat), and the test checks
    that the waiting state shows and the journal is kept. Then the test releases a seat explicitly
    (`DELETE` of `w1`'s session) or restarts `w2`, and checks that the next retry succeeds, the journal
    replays and the original query returns rows. A second run adds a spare `w3` and checks that the
    rebuild lands there at once.
  - Real browsers (Chromium and WebKit), for the SPA and the embed, each served by `w1` and by the Pages
    build: preflight to `w2`, JSON execute, incremental NDJSON rows from `w2`, a readable `Retry-After`
    from `w1` and `w2`, and a bounded retry after a CORS-less 502 from a waking worker.
  - On Railway: the staging environment from the spike, running the same script via `load-test.mjs`
    with `apiBase` and `placement=remote` support.
- Roll back: remove `w2…wN` from the worker list variable (instant; no new sessions are placed there),
  then remove the services from IaC.

### Later options (not a phase yet)

- Bucket4j on Supabase Postgres (section 3) if abuse shows that per-worker per-IP limits are not enough.
- A worker in a second region for European events: an `eu` worker list on a second front, or a region
  hint in the create call.

## Open questions and unverified claims

- CPU per running stream, heap per real session, and native memory under load: estimates until phase 0.
- Whether Railway sleeps replicas of one service independently (matters only for option E).
- Whether `fly-replay instance=` starts a stopped Machine (matters only for the Fly alternative).
- The idle billing of a sleeping Railway service: the metric reads as stale while asleep; check the
  invoice.
- Option F's own mechanism is read from docs, not tried: whether `w2.railway.internal` resolves and
  wakes a sleeping service, and how long the forward waits. Phase 3 starts with a two-service spike.
- How a browser preflight (CORS `OPTIONS`) to a waking worker behaves when the edge answers 502 without
  CORS headers. The client must treat that as "waking" and retry, as the embed already does.
- `FLINK_MAX_SESSIONS` = 30 is inferred from 60 slots, not read.
- The Railway plan (Hobby or Pro).

## Appendix A: calculation script

Run with `python3 -I calc.py`. Every cost and memory figure in this document is its output, rounded for
display only.

```python
#!/usr/bin/env python3
"""Recompute every cost and memory row of docs/design/horizontal-scale.md from one basis.

Unrounded inputs; rounding happens only in the printed display.
"""

MIB = 1_048_576
GIB = 1_073_741_824
GB = 1_000_000_000

# Railway per-minute list prices (docs.railway.com/pricing/plans, read 2026-12-06)
RW_GB_MIN = 0.000231
RW_CPU_MIN = 0.000463
RW_GB_H = RW_GB_MIN * 60
RW_CPU_H = RW_CPU_MIN * 60
# Fly performance-4x 8 GB, Ashburn, per hour (fly.io/pricing)
FLY_H = 0.1833
FLY_ROOTFS_GB_MONTH = 0.15
HOURS_MONTH = 730

# Model assumptions (estimates)
BASE_GB, BASE_CPU = 1.0, 0.02
SESS_GB, SESS_CPU = 0.04, 0.1
CAP_RAILWAY, CAP_FLY = 40, 25


def ceil_div(a, b):
    return -(-a // b)


def railway(n):
    w = ceil_div(n, CAP_RAILWAY)
    mem = w * BASE_GB + n * SESS_GB
    cpu = w * BASE_CPU + n * SESS_CPU
    return w, mem, cpu, mem * RW_GB_H, cpu * RW_CPU_H, mem * RW_GB_H + cpu * RW_CPU_H


def fly(n):
    m = ceil_div(n, CAP_FLY)
    return m, m * FLY_H


def main():
    print(f"Railway rates: {RW_GB_H:.5f} $/GB-h, {RW_CPU_H:.5f} $/vCPU-h")
    print("\nRailway per hour")
    hourly = {}
    for n in (8, 50, 200):
        w, mem, cpu, mc, cc, tot = railway(n)
        hourly[n] = tot
        print(f"  {n:>3}: workers={w} mem={mem:.2f}GB cpu={cpu:.2f} mem$={mc:.6f} cpu$={cc:.6f} "
              f"total={tot:.6f} (${tot:.3f}) per-session-h={tot / n:.6f} (${tot / n:.4f})")
    print("\nFly per hour")
    fhourly = {}
    for n in (8, 50, 200):
        m, tot = fly(n)
        fhourly[n] = tot
        print(f"  {n:>3}: machines={m} total={tot:.6f} (${tot:.3f}) per-session-h={tot / n:.6f} (${tot / n:.4f})")

    print("\nMonthly")
    awake_h = 110
    idle_rw = awake_h * (BASE_GB * RW_GB_H + BASE_CPU * RW_CPU_H)
    rootfs = 1.5 * 8 * FLY_ROOTFS_GB_MONTH
    idle_fly = awake_h * FLY_H + rootfs
    print(f"  idle: railway={idle_rw:.4f} (${idle_rw:.2f}) fly={idle_fly:.4f} (${idle_fly:.2f}) "
          f"[rootfs {rootfs:.2f}, per hour {rootfs / HOURS_MONTH:.5f}]")
    for n in (8, 50, 200):
        print(f"  {n:>3} sustained: railway={hourly[n] * HOURS_MONTH:.4f} (${hourly[n] * HOURS_MONTH:,.0f}) "
              f"fly={fhourly[n] * HOURS_MONTH:.4f} (${fhourly[n] * HOURS_MONTH:,.0f})")
    print(f"  4x2h at 50: railway={8 * hourly[50]:.4f} (${8 * hourly[50]:.2f}) fly={8 * fhourly[50]:.4f} (${8 * fhourly[50]:.2f})")
    print(f"  1x2h at 200: railway={2 * hourly[200]:.4f} (${2 * hourly[200]:.2f}) fly={2 * fhourly[200]:.4f} (${2 * fhourly[200]:.2f})")
    print(f"  1x2h at 50 (workshop): railway={2 * hourly[50]:.4f} (${2 * hourly[50]:.2f})")
    standby = HOURS_MONTH * (BASE_GB * RW_GB_H + BASE_CPU * RW_CPU_H)
    print(f"  warm standby w1 all month: {standby:.4f} (${standby:.2f})")
    print(f"  1 GB awake all month: {HOURS_MONTH * RW_GB_H:.4f}")
    _, mem, cpu, _, _, _ = railway(50)
    s2 = mem * RW_GB_H + (2 * BASE_CPU + 50 * 0.2) * RW_CPU_H
    print(f"  sensitivity 50 sessions at 0.2 vCPU: {s2:.6f} (${s2:.3f})")
    aot = 0.2 * RW_GB_H
    print(f"  AOT cache 0.2 GB per awake hour: {aot:.6f} (${aot:.4f})")

    print("\nMemory budgets (decimal GB; Flink m = MiB, JVM g = GiB)")
    def budget(label, heap, meta, aot_gb, managed_slots, managed_per_slot_mib, network_mib, os_gb, limit_gb):
        parts = {
            "heap": heap / GB,
            "metaspace": meta / GB,
            "aot": aot_gb,
            "managed": managed_slots * managed_per_slot_mib * MIB / GB,
            "network": network_mib * MIB / GB,
            "threads/os": os_gb,
        }
        tot = sum(parts.values())
        detail = " + ".join(f"{k} {v:.3f}" for k, v in parts.items())
        print(f"  {label}: {detail} = {tot:.3f} GB vs limit {limit_gb:.3f} GB ({'OVER' if tot > limit_gb else 'fits'})")
    print(f"  managed ceiling at 60 slots x 32 MiB: {60 * 32 * MIB / GB:.4f} GB")
    print(f"  managed ceiling at 100 slots x 32 MiB: {100 * 32 * MIB / GB:.4f} GB")
    budget("today, 30 batch jobs", 2048 * MIB, 384 * MIB, 0.2, 30, 32, 64, 0.2, 4.0)
    budget("8 GB, 50 batch jobs", 4 * GIB, 384 * MIB, 0.2, 50, 32, 128, 0.3, 8.0)
    budget("8 GB, all 100 slots", 4 * GIB, 384 * MIB, 0.2, 100, 32, 128, 0.3, 8.0)
    budget("8 GB, all 100 slots at 16 MiB", 4 * GIB, 384 * MIB, 0.2, 100, 16, 128, 0.3, 8.0)
    print(f"  network 64 MiB / 32 KiB segments = {64 * MIB // (32 * 1024)} segments")

    print("\nEmbed wake retry bound (app.js): 8 attempts x 10 s + 7 pauses x 5 s =",
          8 * 10 + 7 * 5, "s worst; fast failures: 7 x 5 =", 7 * 5, "s plus request time")


if __name__ == "__main__":
    main()
```
