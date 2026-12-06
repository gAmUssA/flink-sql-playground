# Horizontal scale for the Flink SQL Playground

Status: proposed (see [ADR 0011](../adr/0011-scale-out-with-addressable-workers.md)). Date: 2026-12-06.
Bean: `flink-sql-playground-yz6o`. Every platform or price fact links its source; all sources were read
on 2026-12-06 unless a line says otherwise.

Goal: serve a conference room or a tutorial (50 concurrent sessions comfortably, a path to 200) and stay
close to free when nobody is using it. The operator pays the bill, so cost per idle hour matters as much
as capacity.

## TL;DR

1. Today's service is bigger than the brief assumed. Production already allows about **30 sessions**,
   not 8, and wakes from sleep in **about 3.7 s**, not 40 s (see "Facts checked"). In the log sample it
   carried at most 4 sessions at once, so CPU per session is not measured yet.
2. **Phase 0: scale up first.** Fix the batch hang (bean `483m`), turn the load test into a gate (bean
   `zd23`), measure, then raise the one service to 8 vCPU / 8 GB. Railway bills used CPU and memory, not
   the limit, so a bigger limit costs nothing while idle. That probably covers 50 sessions on one
   replica. "Probably" rests on an estimate of 0.1 vCPU per active session that phase 0 measures.
3. **Phase 1: make sessions rebuildable.** The client keeps a journal of the DDL it ran and replays it
   when the server answers `SESSION_NOT_FOUND`. This helps the single replica today: deploys, sleep and
   idle expiry stop losing the user's tables. It is the recovery layer under any placement scheme.
4. **Phase 2: admission control.** At capacity the server says when to come back (`Retry-After`), and
   the SPA and the embed show a waiting state that retries by itself.
5. **Phase 3: addressable workers on Railway.** Run N copies of the app as N separate Railway services
   (`w1` to `wN`), each with one replica, its own domain and its own app sleep. `w1` serves the page and
   creates sessions. When `w1` is full it forwards the create call over Railway's private network to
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
| 200 | $0.738 | $1.467 | $0.0037 |

All loaded rows rest on the estimates in "Cost". A 2-hour, 50-person workshop costs about $0.40 of
Railway usage, which is inside the plan's included usage credit.

## Facts checked (brief versus code versus production)

| Brief | What the code says | What production shows | Source |
|---|---|---|---|
| One replica, `us-west1`, 4 vCPU / 4 GB, app sleep on | Same (`.railway/railway.ts`) | `multiRegionConfig: us-west1: 1`, limits 4 vCPU / 4,000,000,000 B, `sleepApplication: true`. The live deployment reports region **`us-west2`**. | Railway MCP `describe-service`, `list-deployments` |
| Heap `-Xmx2048m` | Same (`Dockerfile` ENTRYPOINT and AOT training) | n/a | `Dockerfile` |
| Cold start about 40 s | Not in `docs/STARTUP.md`. 40 s is the embed's wake **retry budget**: 8 attempts of up to 10 s with 5 s pauses (`app.js` `WAKE_ATTEMPTS`). Locally, process start to first result takes 2.37 s (STARTUP.md). | Edge-measured wake from sleep: **3.7 s typical, 2.6 to 4.8 s** over 25 wakes in an HTTP log sample (60 slowest requests, Dec 2 to Dec 6). The edge retries `connection refused` 6 to 7 times while the JVM boots. Quarkus `started in` 2.0 to 2.9 s; MiniCluster up in 0.7 to 1.2 s; first execute after wake 2.36 s. | Railway HTTP logs (`upstreamErrors`, `totalDuration`), deploy logs |
| `flink.max-sessions=8`, idle timeout 3 m | The values in `application.properties` (`FlinkProperties` falls back to 3 and 15 m only when unset; `app.js` comments still say "15 idle minutes") | The MiniCluster starts with **`slots=60`**. Slots default to 2 × `maxSessions`, and no cluster-slots variable is set, so `FLINK_MAX_SESSIONS` is very likely **30**. `FLINK_SESSION_IDLE_TIMEOUT` is also overridden, value not read. Variable values were not read on purpose: `list-variables` also returns the database password. | deploy log line `Shared MiniCluster started … [slots=60, network=64m, managed/slot=32m]`; variable names from `describe-service` |
| 32 sessions locally peaked at 1.29 GB resident | DEPLOY.md, same | 7-day memory max 1.35 GB. In a deploy-log sample capped at 200 lines (Nov 30 21:33 to Dec 6 04:57): 59 JVM boots (2 to 18 a day), 83 sessions created, at most **4** active at once. | Railway metrics; deploy logs (`started in`, `Created session … (N active)`) |
| Rate limits are per-JVM Bucket4j | Same (ADR 0010). No production endpoint is annotated yet. | n/a | `ratelimit/` |

Two findings matter for capacity:

- **Managed memory is outside the heap and outside DEPLOY.md's budget.** `SharedMiniCluster` sets the
  TaskManager's managed memory to 32 MB × slots: 1.92 GB at 60 slots. Flink's `MemoryManager` hands it
  out on demand, to operators that use managed memory (batch sorts and hash aggregates), so it is a
  ceiling, not a reservation. At 30 sessions each running one batch job, that is 0.96 GB native on top
  of the heap. Worst case at the current 4 GB limit: 2.0 heap + 0.38 metaspace + 0.2 AOT cache mapping
  + 0.96 managed + 0.064 network + ~0.2 threads and OS ≈ 3.8 GB. That is too close to an OOM kill.
  (Estimate. Phase 0 checks it with Native Memory Tracking under load.)
- **At the proposed 8 GB / `-Xmx4g` with a cap of 50 sessions** (100 slots): the managed ceiling is
  32 MB × 100 = 3.2 GB. With one batch job per session: 4.0 heap + 0.38 + 0.2 + 1.6 managed + 0.13
  network + ~0.3 ≈ 6.6 GB, which fits. With both slots of every session using managed memory: ≈ 8.2 GB,
  which does not. Phase 0 either caps managed memory at 16 MB per slot (batch sorts spill earlier) or
  sets the cap from the NMT measurement. (Estimate.)
- **Network buffers are fixed at 64 MB for all slots.** That is 2,048 segments of 32 KB. A job with one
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
| **Native memory** (managed and network, see above) | ~1 GB at 30 sessions all running batch | Estimate | `-XX:NativeMemoryTracking=summary`, `jcmd VM.native_memory` during the load test |
| **Heap** | 2 GB. Base RSS after warm-up is 0.77 to 1.1 GB (prod metrics, STARTUP.md). 32 sessions locally peaked at 1.29 GB RSS, which implies about 10 to 15 MB per light session. `FlinkSession`'s comment claims ~50 MB per environment. | The RSS figure is measured, but with tiny queries. The per-session heap for real presets is **estimated at 10 to 50 MB**. | `jcmd GC.heap_info` and `GC.class_histogram` at N = 10, 30 and 50 sessions running presets |
| **Slots** | 60, two per session | Config | cheap: slots are threads |
| **Planner threads** | 30 platform threads | Config | not a limit at this scale |

### Sessions per replica

- **At 4 vCPU / 4 GB:** 30 configured. Memory is near the edge at 30 if every session runs batch at
  once. Latency for a room that presses Run together is CPU-bound.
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
| **A. Scale up one replica** | One bigger JVM | All sessions lost; client rebuilds (phase 1) | All lost; rebuild | All lost (expired anyway: idle 3 m < sleep 5 to 10 m) | n/a | Phase 0. Enough for 50 if measurements agree. No path to 200 within plan limits, and a single failure domain. |
| **B. Sticky routing at the edge** | Cookie or IP hash | — | — | — | — | **Not available on Railway.** On Cloud Run it is a best-effort cookie. Cookies also fail for the embed on third-party blogs and for the Pages SPA on another site (third-party cookie blocking). |
| **C. Replica in the session id + edge routing** | `sessionId = <replica>.<uuid>`; an edge rule routes by path | Rebuild | Rebuild | Rebuild | Sessions on the removed replica are lost | Railway edge rules can match a path or header but only block, allow, redirect or set caching; they cannot pick a replica ([edge rules](https://docs.railway.com/networking/edge-rules)). It works on **Fly.io** (`fly-replay: instance=`), see section 6. |
| **D. Rebuildable sessions only** | Client replays its DDL on every `SESSION_NOT_FOUND` | Fine | Fine | Fine | Fine | With random balancing, misses are (N−1)/N of calls, so every query pays a replay. Use it as the **recovery layer** (phase 1), not as placement. |
| **E. Router service in front of replicas** | A small proxy service resolves `w.railway.internal` (one AAAA record per replica) and routes by the replica id in the session | Rebuild | Replica IPs change on deploy; router re-resolves | Unclear: the router's private traffic keeps replicas awake. Railway applies app sleep "across all replicas", and per-replica sleep is undocumented. | Railway drains removed replicas; their sessions are lost | Feasible. Private DNS does return every replica's IP ([Railway staff answer](https://station.railway.com/questions/monitoring-replica-instances-89ab96a4); [launch-week post](https://blog.railway.com/p/launch-week-01-horizontal-scaling)). But it adds a third tier that must proxy NDJSON streams and stay awake, plus code we own. |
| **F. Addressable worker services (recommended)** | N services, one replica each, own domain, own app sleep; `w1` places sessions and returns `apiBase` | That worker's sessions → `SESSION_NOT_FOUND` or 502 → client rebuilds through `w1` | Each worker restarts; its sessions rebuild | Workers sleep only after 5 to 10 min without outbound traffic. **Invariant to keep:** the session idle timeout stays below ~5 min (3 m in `application.properties`; the production override is unread), so a session expires before its worker sleeps. If it does not, replay covers it. | No forced scale-in: unused workers fall asleep, and capacity shrinks by itself | **Recommended.** Uses only documented Railway features: services, private networking that wakes a sleeping service, per-service app sleep. |
| **G. Stateless API tier + session workers** | API service stateless; Flink in workers behind a queue | Rebuild | Rebuild | — | — | Same routing problem as E plus an RPC protocol for streaming results. Too much for the gain. Revisit only if Flink moves out of process (an SQL Gateway). |

### Option F in detail

```mermaid
sequenceDiagram
  participant B as Browser (SPA, Pages or embed)
  participant W1 as w1 (sql.selectstar.stream)
  participant W2 as w2 (w2.sql.selectstar.stream)
  B->>W1: POST /api/sessions
  alt w1 has a free seat
    W1-->>B: 201 sessionId w1.uuid, no apiBase (same origin)
  else w1 full
    W1->>W2: POST /internal/sessions over the private network (wakes w2)
    W2-->>W1: 201 sessionId w2.uuid
    W1-->>B: 201 sessionId w2.uuid, apiBase https://w2.sql.selectstar.stream
  else every worker full or not ready in time
    W1-->>B: 503 CAPACITY_FULL, Retry-After 15
  end
  B->>W2: POST /api/sessions/w2.uuid/execute/stream (direct, CORS)
  W2-->>B: NDJSON rows
```

- **Placement.** `w1` fills itself first, then tries the next worker in a configured list (`w2`, `w3`,
  …). Filling in order keeps the high-numbered workers asleep. Each worker only knows its own load, so
  no registry, heartbeat or shared store is needed, and heartbeats would keep workers awake anyway.
- **Pre-wake.** When `w1` passes ~75% of its cap it sends `GET /api/build-info` to the next worker over
  the private network. A request over the private network wakes a sleeping service
  ([serverless docs](https://docs.railway.com/deployments/serverless#waking-a-service-up)), so the next
  spill does not pay the ~4 s wake.
- **Internal create.** `/internal/sessions` must not be reachable from the internet. Each worker listens
  on one port for both public and private traffic, so the endpoint requires a shared token from a
  Railway variable, and the private `Host` (`*.railway.internal`). `w1` passes the client address in a
  header that workers trust only on this path.
- **Client.** `api()` takes a per-session base. Fiddles, build info and the page stay on `w1`. Session
  calls go to `apiBase`. The client accepts `apiBase` only if it matches a configured worker origin
  pattern.
- **CSP.** The backend's `connect-src 'self'` and the Pages build's `connect-src 'self' <api origin>`
  must allow the worker origins, for `index.html` and `embed.html`: `https://*.sql.selectstar.stream`,
  or a list. `frame-ancestors` is unchanged, and framing stays limited to `/embed.html` (ADR 0008).
- **Embed (#98).** No session before Run is unchanged. The first Run calls `POST /api/sessions` on the
  embed's origin, gets `apiBase` and reuses the session for later Runs.
- **Database.** Only `w1` serves fiddles and runs Flyway (pre-deploy). Workers keep the profile, but
  their pool has `min-size=0` and is never used, so they open no Supabase connections.
- **Deploys.** Every worker service builds from the same repo and branch, so a merge restarts all of
  them, and all sessions rebuild once. That is no worse than today, where a deploy drops every session.

## 3. Shared state without a new vendor

| State | Needed for option F? | Design |
|---|---|---|
| Sessions | No shared store: placement is explicit, and recovery is client replay | — |
| Session registry | No. The session id carries its worker; a worker answers for its own sessions only | — |
| Rate limits | **No, for the planned limits.** All session creates enter through `w1`, so a create-session limit there (bean `on62`) is global. Per-session planning limits (bean `weay`) live where the session lives. A client with sessions on two workers gets twice the per-IP execute limit, which is acceptable. | Keep Bucket4j in memory (ADR 0010). Forwarded creates carry the client IP, so `w2` does not bucket every forwarded call under `w1`'s address. |
| Rate limits, if they must ever be global per IP | Optional | Bucket4j's PostgreSQL integration: `Bucket4jPostgreSQL.selectForUpdateBasedBuilder(dataSource)` or `.advisoryLockBasedBuilder(dataSource)` ([Bucket4j 8.14.0 reference](https://bucket4j.com/8.14.0/toc.html)). Both lock inside one transaction (`SELECT … FOR UPDATE`, `pg_advisory_xact_lock`), so they work through Supabase's **transaction-mode pooler** on 6543, which the app already uses with `prepareThreshold=0`. Keys are `BIGINT`, so `tier:ip` needs a 64-bit hash. Costs: one database round trip per limited call, and database traffic that briefly blocks app sleep. The artifact name (`bucket4j_jdk17-postgresql`) is inferred from the naming pattern; confirm it in a spike. |
| Fiddles | Already in Supabase Postgres | Unchanged; only `w1` connects |

**Supabase limits at N workers.** The Nano/free and Micro computes allow **200 pooler clients** and
**60 direct connections**, with a default pool size of 15
([compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk)). The app's pool is at
most 3 connections per JVM (`application-supabase.properties`). Under option F only `w1` connects, so
the count stays at 3. Under option E with a Postgres rate-limit store, it is 3 × N clients: 20 replicas
would use 60 of 200. Transaction mode does not support prepared statements; the app already disables
them ([Supabase connecting](https://supabase.com/docs/guides/database/connecting-to-postgres)).

**Railway Redis or Postgres** would cost little: they bill like any service, at the usage rates in
section 7. But they never sleep unless configured to, and an open connection keeps the app awake
([serverless docs](https://docs.railway.com/deployments/serverless#inactive-service-detection)). Not
recommended while nothing needs them.

## 4. Admission control at capacity

The server today: `SESSION_LIMIT_EXCEEDED` is HTTP 429 with **no `Retry-After`**
(`GlobalExceptionHandler`). The full SPA shows "Session limit reached — try later" and stops. The embed
treats 429 as final.

Design:

- **Server.** "No seat" becomes `503` with code `CAPACITY_FULL` and `Retry-After` (bounded 5 to 30 s,
  with jitter). It is a 503, not a 429, because the client did nothing wrong; 429 stays `RATE_LIMITED`.
  During phase 2, `SESSION_LIMIT_EXCEEDED` keeps its 429 code for old clients and gains `Retry-After`.
  When `w1` forwards to a worker that is still waking and the wait passes ~8 s, it answers `503
  CAPACITY_WAKING` with `Retry-After: 3`.
- **Waiting room in the client, with no server queue.** The SPA keeps the editor usable and shows
  "The playground is full right now. Trying again in 12 s…" with a Cancel button. It retries after
  `Retry-After` plus jitter, for up to ~3 minutes, then offers a Retry button. There is no position
  number: a server-side queue needs shared state and keeps workers awake. Jitter and the 3 m idle
  timeout give a fair-enough rotation at a workshop.
- **Embed.** It reuses its cold-start state: "Waking up the Flink cluster…" for `CAPACITY_WAKING`, and
  "Every seat is taken. Trying again in 12 s" for `CAPACITY_FULL`, inside the existing retry loop.
  Still no session before Run.
- **Cold-starting capacity.** With pre-wake, a new worker is usually awake before it is needed. If not,
  the client sees `CAPACITY_WAKING` for about 4 s.
- **Events.** Keep the idle timeout at 3 m or shorter (check the production override first). With replay (phase 1), losing an idle session
  costs the user one replay, not their tables.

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
Pro. Each worker uses its Railway domain or one custom domain.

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

**Railway, option F**

| Sessions | Workers | Memory GB | vCPU | Memory $ | CPU $ | $/hour | $/session-hour |
|---|---|---|---|---|---|---|---|
| 8 | 1 | 1.0 + 8 × 0.04 = 1.32 | 0.02 + 0.8 = 0.82 | 0.0183 | 0.0228 | **0.041** | 0.0051 |
| 50 | 2 | 2.0 + 2.0 = 4.0 | 0.04 + 5.0 = 5.04 | 0.0554 | 0.1400 | **0.195** | 0.0039 |
| 200 | 5 | 5.0 + 8.0 = 13.0 | 0.10 + 20.0 = 20.1 | 0.1802 | 0.5584 | **0.738** | 0.0037 |

**Fly.io, one app, fly-replay**

| Sessions | Machines started | $/hour | $/session-hour |
|---|---|---|---|
| 8 | 1 | 0.183 | 0.0229 |
| 50 | 2 | 0.367 | 0.0073 |
| 200 | 8 | 1.467 | 0.0073 |

### Per month

Sustained means that load held for every hour of a 730-hour month: the comparable figure. Real use is
event-shaped, so the event rows follow.

| Load | Railway, option F | Fly.io |
|---|---|---|
| Idle (today's traffic: 59 boots in 5.3 days ≈ 11 wakes/day × ~20 min ≈ 110 awake hours) | 110 h × (1.0 × 0.01386 + 0.02 × 0.02778) = **$1.59** usage, inside the plan credit; plus the plan fee ($5 Hobby / $20 Pro, each including the same amount of usage) | 110 h × $0.1833 = $20.16, plus stopped rootfs ~1.5 GB × 8 Machines × $0.15 = $1.80 → **$21.96** |
| 8 sustained | 730 × $0.041 = **$30** | 730 × $0.183 = **$134** |
| 50 sustained | 730 × $0.195 = **$142** | 730 × $0.367 = **$268** |
| 200 sustained | 730 × $0.738 = **$539** | 730 × $1.467 = **$1,071** |
| Event: four 2-hour workshops at 50 people | 8 h × $0.195 = $1.56 | 8 h × $0.367 = $2.94 |
| Event: one 2-hour talk at 200 people | 2 h × $0.738 = $1.48 | 2 h × $1.467 = $2.93 |

A realistic month (idle plus a few events) stays inside Railway's included usage. On Railway the money
that matters is the **awake idle hours**: 1 GB × 730 h = $10/month if a worker never sleeps. Anything
that keeps a worker awake (open database connections, heartbeats, a warm standby) costs about that much
per worker.

Sensitivity: if streams average 0.2 vCPU instead of 0.1, the Railway loaded rows roughly double on CPU
(50 sessions: $0.335/h). Fly needs twice the Machines, which also roughly doubles its cost. The ranking
does not change.

## 8. Cold-start reduction

Measured: a sleeping service answers after 3.7 s (4.8 s max), and the first query then takes ~2.4 s.
The SPA hides both with warm-on-load; the embed shows a waiting state. Under option F, a new worker is a
woken sleeping service, so it also starts in ~4 s, not a fresh image pull. Under a deploy, a fresh
container's start time (image pull, health check) is **not measured**, and nobody waits on it because
the old deployment serves until the new one is healthy.

| Option | Gain | Cost | Verdict |
|---|---|---|---|
| Trained AOT cache (ADR 0002) | Already in place: start to first result 3.5 s → 2.4 s locally | ~200 MB more RSS while awake (≈ $0.003 per awake hour) | Keep |
| **Pre-wake the next worker at 75%** (option F) | Removes the 4 s from the first spill | One extra ~10-minute wake per event: ≈ $0.003 | **Do it** (phase 3) |
| Warm standby (`w1` never sleeps) | Removes the 4 s for the first visitor | ~$10.5/month (1 GB and 0.02 vCPU × 730 h) | No: 4 s is masked already. Turn it on by hand for an event day only. |
| JEP 516, AOT object caching with any GC (JDK 26) | Lets the AOT cache hold heap objects in a GC-neutral form ([JEP 516](https://openjdk.org/jeps/516)); small gain on G1, which could already map them | A JDK 26 move (non-LTS) | Revisit with the next LTS |
| CRaC (checkpoint after warm-up) | Could cut boot plus first query to well under a second | Needs a CRaC JDK, quiescing the MiniCluster's Netty/Pekko sockets, and checkpoint privileges that Railway containers likely lack (unverified); STARTUP.md already calls it experimental with Flink | No: ≤ 6 s total to win, high risk |
| Smaller heap per worker | None for start time (no `-Xms`, G1 grows on demand) | — | No; size the heap for sessions |
| Fly `suspend` | Resume from a memory snapshot, likely sub-second | Fly-only; size caveats unverified | A point for Fly if the operator moves |

## 9. Recommendation and phased migration

Stay on Railway. Scale up first, add the recovery layer, then scale out with addressable workers.
Fly.io is the alternative if the operator prefers one hostname and native per-Machine routing and
accepts roughly twice the cost. Each phase has its own bean under `yz6o`.

### Phase 0: measure, fix what distorts numbers, scale up

- Fix bean `483m` (batch after streaming hangs) and land bean `zd23` (load test as a gate), with an
  added unbounded-stream profile and NMT/heap sampling.
- Measure on a production-shaped container (8 vCPU / 8 GB, `-Xmx4g`, AOT cache): p95 batch, CPU per
  running stream, RSS at 10 / 30 / 50 sessions. Record the results in DEPLOY.md.
- Set `FLINK_MAX_SESSIONS` and `flink.cluster-network-memory` from the measurements. Raise
  `limitOverride` in `.railway/railway.ts` and `-Xmx` in the Dockerfile and the AOT training together.
- Add `Retry-After` to `SESSION_LIMIT_EXCEEDED`.
- Test: `zd23`'s gate at the new cap, with 0 timeouts. Roll back: revert the IaC limits and the variable
  (`railway config apply` of the previous file).

### Phase 1: rebuildable sessions (client replay)

- The client keeps a per-session journal of statements that changed the catalog and succeeded (CREATE,
  DROP, ALTER, USE, SET, RESET; temporary views and functions), with their mode. It is capped (e.g. 200
  statements / 256 KB). INSERTs and queries are not journaled.
- On `SESSION_NOT_FOUND` (or a 502/503 or network failure from a session's worker, after one retry), the
  client creates a new session, replays the journal in order, stopping at the first failure and showing
  it, then retries the original call once. Status line: "Session restored (12 statements)". The embed
  replaces its "Press Run to start a new one" with the same automatic path, still with no session before
  Run.
- Test: a Playwright test with a stubbed API that answers `SESSION_NOT_FOUND` mid-run and checks the
  replay order and the retried call. A smoke test that deletes the session server-side between two runs
  of a preset. Roll back: a flag in `app.js` (`window.SESSION_REPLAY=false`), or revert.

### Phase 2: admission control and waiting room

- Server: `503 CAPACITY_FULL` and `CAPACITY_WAKING` with `Retry-After` (ADR update to the error
  contract). Client: a waiting state with auto-retry in the SPA and the embed.
- Test: a JVM test with `max-sessions=1` (the second create gets 503 and `Retry-After`); Playwright for
  both pages; `contrast.js` for the new state. Roll back: revert. Old clients still see a 429-family
  error.

### Phase 3: addressable workers (option F)

- IaC: services `w2` … `wN` in `.railway/railway.ts` (same source, Dockerfile, health check; one replica;
  app sleep on; no pre-deploy Flyway), domains `wN.sql.selectstar.stream` or Railway domains. Variables:
  the worker list and the internal token on `w1`; a worker index on each.
- App: session id prefix; `w1` spill and forward with a timeout; pre-wake at 75%; `/internal/sessions`
  guarded by token and private host; forwarded client IP; `apiBase` in `SessionResponse`. Frontend:
  per-session `api()` base with an origin allowlist; CSP `connect-src` in `application.properties` and
  `build-static-site.js`.
- Test (yz6o acceptance): an **end-to-end test with two workers serving sessions**. Locally: two app
  processes (ports 9090 and 9091) with `w1` configured to spill to `w2` at `max-sessions=1`. The test
  creates two sessions, checks that the second carries `apiBase` for `w2`, runs a batch and a streaming
  preset on each, kills `w2`, and checks that the client rebuilds through `w1`. Then on Railway: a
  staging environment with two services, and the same script via `load-test.mjs` with `apiBase`
  support. Roll back: remove `w2…wN` from the worker list variable (instant; no new sessions are placed
  there), then remove the services from IaC.

### Later options (not a phase yet)

- Bucket4j on Supabase Postgres (section 3) if abuse shows that per-worker per-IP limits are not enough.
- A worker in a second region for European events: an `eu` worker list on a second front, or a region
  hint in the create call.

## Open questions and unverified claims

- CPU per running stream, heap per real session, and native memory under load: estimates until phase 0.
- Whether Railway sleeps replicas of one service independently (matters only for option E).
- Whether `fly-replay instance=` starts a stopped Machine (matters only if moving to Fly).
- The idle billing of a sleeping Railway service: the metric reads as stale while asleep; check the
  invoice.
- Option F's own mechanism is read from docs, not tried: whether `w2.railway.internal` resolves and
  wakes a sleeping service, and how long the forward waits. The first task of phase 3 is a two-service
  spike.
- How a browser preflight (CORS `OPTIONS`) to a waking worker behaves when the edge answers 502 without
  CORS headers. The client must treat that as "waking" and retry, as the embed already does.
- The production value of `FLINK_SESSION_IDLE_TIMEOUT`, and `FLINK_MAX_SESSIONS` beyond the inference
  from 60 slots.
- The Railway plan (Hobby or Pro).
