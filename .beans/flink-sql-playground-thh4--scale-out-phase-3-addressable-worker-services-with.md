---
# flink-sql-playground-thh4
title: 'Scale-out phase 3: addressable worker services with spill-over placement'
status: draft
type: task
priority: normal
created_at: 2026-12-06T06:42:19Z
updated_at: 2026-12-06T06:46:04Z
parent: flink-sql-playground-yz6o
---

Phase 3 of docs/design/horizontal-scale.md (ADR 0011).

- [ ] Spike first: two Railway services in a staging environment; confirm w2.railway.internal resolves and wakes a sleeping w2, measure the forward wait, and see how a CORS preflight to a waking worker fails (502 without CORS headers)
- [ ] IaC: services w2..wN (one replica, app sleep, own domain, no pre-deploy Flyway)
- [ ] Session id names its worker; w1 places locally then forwards over the private network; pre-wake next worker at 75%
- [ ] /internal/sessions guarded by token and private host; forwarded client IP
- [ ] apiBase in SessionResponse; per-session api() base with an origin allowlist
- [ ] CSP connect-src for worker origins in application.properties and scripts/build-static-site.js (index and embed)
- [ ] End-to-end test: two workers (9090, 9091), w1 at max-sessions=1 spills to w2, batch and streaming presets on both, kill w2, client rebuilds via w1
- [ ] Railway staging run with two services before production

## Acceptance
- Two replicas serve sessions end to end (yz6o acceptance).
- Rollback: drop workers from the w1 worker list variable, then from IaC.
