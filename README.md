# GPS Tracking Platform (Bangladesh)

Monorepo for the vehicle & asset tracking platform approved in Phase 0.

## Status
- **Phase 0**: Approved architecture, ERD, API contract, risks, estimate.
- **Phase 1**: Monorepo scaffold, `DeviceProtocol` interface, simulator-only protocol (`sim-v1`) + TCP simulator, standalone TCP device gateway, Redis Streams ingest worker, PostgreSQL + PostGIS + TimescaleDB schema & migration runner.
- **Phase 2 (current)**: NestJS Core API (`apps/api`) — email+password auth (Argon2id), lockout, rotating refresh tokens w/ reuse detection, step-up tokens, admin-issued one-time password resets, in-app account deletion, RBAC + Postgres RLS cross-tenant guards, device claim/SIM/vehicle CRUD + swap history, live/history/trips endpoints with open `geo:`/`openstreetmap.org` links, `/ws/v1` WebSocket server (first-frame JWT auth, tenant/vehicle scope, throttling), multi-target `Dockerfile` + Compose `full` profile.

> **Important**: `sim-v1` is a **simulator-only** protocol (`isSimulator = true`). It is **blocked** in `NODE_ENV=production` and requires `GATEWAY_ALLOW_SIMULATOR=true` in dev. Replace/add real vendor `DeviceProtocol` implementations once device protocol docs and packet captures arrive.

## Workspace Layout
- `packages/shared-types` — Zod telemetry/command schemas, `DeviceProtocol` interface, `ProtocolRegistry`, stream/key constants, IMEI/geo/UTC validation.
- `packages/protocol-sim` — Simulator-only framed binary protocol (`sim-v1`, CRC-16/CCITT-FALSE), `SimulatedDevice`, CLI simulator.
- `apps/gateway` — Standalone TCP gateway: framing buffer cap, auth/idle timeouts, per-second rate limiter, IMEI allowlist, presence store, command downlink + serial ACK correlation, `/health` & Prometheus `/metrics`.
- `apps/ingest` — `0001_init.sql` (PostGIS + TimescaleDB hypertable, compression, retention, RLS, immutable audit log trigger), migration runner, `TelemetryProcessor` (dedup, out-of-order, ignition-off drift suppression, impossible-jump anomaly flag), Redis Streams consumer group worker with DLQ, batched `UNNEST` Postgres repository.
- `apps/api` — NestJS Core API + `/ws/v1` WebSocket server (email/password Argon2id, refresh rotation, step-up auth, tenant/RBAC guards + RLS wrapper, device/vehicle/SIM CRUD, live/history/trips with open map links).
- `scripts/phase1-demo.mjs` — Runnable Phase 1 demo using real TCP sockets + in-memory Redis/PG test doubles.
- `scripts/phase2-demo.mjs` — Runnable Phase 2 demo using real HTTP + WebSocket against NestJS API + in-memory store.

## Free & Open-Source Overrides
- **Maps**: MapLibre (`maplibre_gl` / `maplibre-gl`, BSD-3) + OpenFreeMap tiles (`MAP_STYLE_URL`, configurable for self-hosting) with `© OpenStreetMap contributors` attribution. No Google Maps.
- **No geocoding API**: Coordinates displayed directly with "Open in maps app" links (`geo:<lat>,<lng>?q=<lat>,<lng>` / `https://www.openstreetmap.org/?mlat=<lat>&mlon=<lng>#map=16/<lat>/<lng>`).
- **Auth**: Email + password (Argon2id) + rotating refresh tokens + step-up re-auth. No SMS OTP. Password resets use admin-issued one-time tokens (no paid email API).
- **Push**: In-app WebSocket alerts by default; no FCM/APNs. Generic `notification_endpoints` table reserved for optional self-hosted `ntfy` / UnifiedPush / Web Push.
- **Exports & Release**: Local Docker volume for PDF/XLSX exports. Android ships as a locally signed APK (no Play Store account required).
- **TimescaleDB license note**: `timescale/timescaledb-ha:pg16` is free self-hosted (compression/retention policies use Timescale License / TSL, source-available). Switch to `postgis/postgis:16-3.4` with native PG partitioning if strict OSI-only licensing is later required.

## Host Environment Note
`pnpm` and `docker` were not installed on the build host; this repo uses **npm workspaces** (Node v22.17.1, npm 11.4.2) to avoid extra global installs. `docker-compose.yml` is provided for environments with Docker (`timescale/timescaledb-ha:pg16` + `redis:7-alpine`).

## Commands
```bash
npm install
npm run build
npm run typecheck
npm test
npm run demo       # Runs Phase 1 demo (in-memory Redis/PG doubles; real TCP sockets)
npm run demo:phase2 # Runs Phase 2 demo (real HTTP + /ws/v1; in-memory store)
```

With Docker (Postgres+PostGIS+TimescaleDB & Redis):
```bash
cp .env.example .env
docker compose up -d                    # DB + Redis only
docker compose --profile full up --build # DB + Redis + gateway + ingest + api
npm run migrate
```

## Known Gaps (Phase 2)
1. **No real hardware protocol yet**: Pending vendor model/firmware/protocol doc, raw hex captures, and test device.
2. **Live Docker/PG/Redis execution not run on this host**: `docker`, `psql`, and `redis-server` are not installed locally; SQL DDL, RLS transaction helper, and repository contracts are unit-tested, while live container execution awaits a Docker-enabled host.
3. **WS broadcast & rate limiter are single-replica in-memory**: Phase 2 `LiveWebSocketServer` and `SlidingWindowLimiter` need Redis PubSub / Redis rate-limit adapter when horizontally scaling `apps/api`.
4. **No Flutter mobile app / React admin / Command Orchestrator / Geofences / Alerts / Reports yet**: Scheduled for Phases 3–5.
5. **Load test (10k @ 10 s)**: Deferred to Phase 6.
