# 0011. Scale out with addressable worker services and client session replay

## Status

proposed

## Date

2026-12-06

## Context

The playground runs as one Railway service: one replica, 4 vCPU / 4 GB, app sleep on. Production
already allows about 30 sessions (the MiniCluster starts with 60 slots), wakes from sleep in about
3.7 s, and has peaked at 4 concurrent sessions. The target is 50 sessions comfortably and a path to 200,
at close to zero cost while idle.

A session is live JVM state: two `TableEnvironment`s, a planner thread and slots on the per-JVM
MiniCluster (ADR 0001). It cannot be stored in Redis or Postgres. Railway balances replicas randomly
and has no sticky sessions, so a second replica behind the same domain misses most calls for an
existing session. Railway has no horizontal autoscaling, but it does sleep idle services, and a request
over the private network wakes one.

Options weighed in [the design](../design/horizontal-scale.md): scale up only; sticky routing (not
offered); the replica id in the session plus edge routing (Railway edge rules cannot pick a replica);
replay-only rebuildable sessions (with random balancing, a miss on most calls); a router service over
the private DNS of replicas; N addressable worker services; a stateless API tier with workers; and
moving to Fly.io (`fly-replay` to a Machine) or Cloud Run (best-effort cookie affinity).

## Decision

Recommended, pending the operator's choice:

1. **Phase 0:** fix bean `483m`, make the load test a gate (bean `zd23`), measure, then scale the
   single service up to 8 vCPU / 8 GB. Railway bills usage, not limits.
2. **Phase 1:** the client journals the DDL it ran and replays it on `SESSION_NOT_FOUND`. This is the
   recovery layer under any placement.
3. **Phase 2:** at capacity the server answers `503 CAPACITY_FULL` / `CAPACITY_WAKING` with
   `Retry-After`, and the SPA and the embed wait and retry.
4. **Phase 3:** run workers `w1…wN` as separate one-replica Railway services, each with its own domain
   and app sleep. `w1` places sessions: itself first, then forward over the private network. The create
   response carries `apiBase`, and the client talks to that worker directly. Idle workers sleep on their
   own. No shared session store, registry or new vendor.

Stay on Railway. Fly.io is the documented alternative: native per-Machine routing behind one hostname,
at about twice the cost under load and more at idle.

## Consequences

- Easier: capacity grows by adding a worker service to IaC, at no cost while it sleeps. Deploys, sleep
  and idle expiry stop losing a user's tables once replay lands. Rate limits stay in memory: every
  session create enters through `w1`.
- Harder: worker origins must be allowed in `connect-src` (backend CSP and the Pages build, both pages).
  `/internal/sessions` must be guarded (token and private host). Every merge restarts all workers, and
  their sessions rebuild once.
- Later work must honour: the session id names its worker, and a worker serves only its own sessions.
  Framing stays limited to `/embed.html` (ADR 0008), and the embed still opens no session before Run.
  Only `w1` connects to Supabase and runs Flyway. Nothing may keep a worker awake while it has no
  sessions (no heartbeats, no idle database connections).
- Capacity figures per worker are estimates until phase 0 measures them; the cost table depends on
  them.
