# 0011. Scale on Railway: scale up, rebuildable sessions, admission control, then addressable workers

## Status

accepted (2026-12-06, operator decision) for staying on Railway and for phases 0 to 2. Phase 3
(addressable workers) is the planned direction, not yet accepted: it is gated by the spike in bean
`flink-sql-playground-thh4`.

## Date

2026-12-06

## Context

One Railway service: one replica, 4 vCPU / 4 GB, app sleep on. From production logs: about 30 sessions
allowed (inferred from 60 MiniCluster slots), a 1 min idle timeout, wake from sleep in about 3.7 s, and
at most 4 concurrent sessions in the sampled logs. The target is 50 sessions comfortably, a path to 200,
and near-zero idle cost. A session is live JVM state (ADR 0001) and cannot be serialised. Railway
balances replicas randomly, without sticky sessions or horizontal autoscaling.
[The design](../design/horizontal-scale.md) compares the placement options and Fly.io and Cloud Run.

## Decision

- Stay on Railway. Fly.io (`fly-replay` to a Machine) is the evaluated alternative: about twice the cost
  under load.
- Phase 0: fix bean `483m`, gate the load test, measure, then scale the one service up (8 vCPU / 8 GB).
- Phase 1: the client journals its DDL and replays it into a new session on `SESSION_NOT_FOUND`.
- Phase 2: the session cap becomes atomic. "Full" stays `429 SESSION_LIMIT_EXCEEDED` and gains an
  exposed `Retry-After`. The SPA and the embed wait and retry. The client side of remote placement ships
  here, inert: `apiBase || controlApiBase`, the worker allowlist and CSP, and `placement=remote` on
  create.
- Phase 3 (planned): single-replica worker services `w1…wN`, each with its own domain and app sleep.
  `w1` is the only public create path and places sessions; workers create only on an authenticated
  internal call and have no database. `w1` places a session remotely only for a create that carries
  `placement=remote`.

## Consequences

- Capacity grows by adding a worker service, at no cost while it sleeps. Replay ends the lost-tables
  problem on deploys, sleep and idle expiry.
- The "full" error keeps its status and code, and pages loaded before phase 2 are never placed on
  another worker, so they get no new status or body. Their one cost: in phase 3 they use only `w1`'s
  seats until reloaded.
- Phase 2 widens `connect-src` to `https://*.sql.selectstar.stream` (our own subdomains) before any
  worker exists, since a loaded page cannot change its CSP. With phase 3, every worker restarts on
  merge.
- Later work must honour: a worker serves only its own sessions and never creates on a public call; no
  session is placed remotely for a create without `placement=remote`.
  Framing stays limited to `/embed.html`, and the embed opens no session before Run. The idle timeout
  stays below Railway's ~5 min sleep threshold. Nothing keeps an idle worker awake.
- Memory budgets count Flink managed memory (MiB per slot, outside the heap). Capacity figures stay
  estimates until phase 0 measures them.
