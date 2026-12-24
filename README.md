# GPS Tracking Platform (Bangladesh)

Monorepo for the vehicle & asset tracking platform approved in Phase 0.

## Status
- **Phase 0**: Approved architecture, ERD, API contract, risks, estimate.
- **Phase 1 (current)**: Monorepo scaffold, `DeviceProtocol` interface, simulator-only protocol (`sim-v1`) + TCP simulator, standalone TCP device gateway, Redis Streams ingest worker, PostgreSQL + PostGIS + TimescaleDB schema & migration runner.

> **Important**: `sim-v1` is a **simulator-only** protocol (`isSimulator = true`). It is **blocked** in `NODE_ENV=production` and requires `GATEWAY_ALLOW_SIMULATOR=true` in dev. Replace/add real vendor `DeviceProtocol` implementations once device protocol docs and packet captures arrive.

## Workspace Layout
- `packages/shared-types` — Zod telemetry/command schemas, `DeviceProtocol` interface, `ProtocolRegistry`, stream/key constants, IMEI/geo/UTC validation.
- `packages/protocol-sim` — Simulator-only framed binary protocol (`sim-v1`, CRC-16/CCITT-FALSE), `SimulatedDevice`, CLI simulator.
- `apps/gateway` — Standalone TCP gateway: framing buffer cap, auth/idle timeouts, per-second rate limiter, IMEI allowlist, presence store, command downlink + serial ACK correlation, `/health` & Prometheus `/metrics`.
- `apps/ingest` — `0001_init.sql` (PostGIS + TimescaleDB hypertable, compression, retention, RLS, immutable audit log trigger), migration runner, `TelemetryProcessor` (dedup, out-of-order, ignition-off drift suppression, impossible-jump anomaly flag), Redis Streams consumer group worker with DLQ, batched `UNNEST` Postgres repository.
- `scripts/phase1-demo.mjs` — Runnable Phase 1 demo using real TCP sockets + in-memory Redis/PG test doubles.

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
```

With Docker (Postgres+PostGIS+TimescaleDB & Redis):
```bash
cp .env.example .env
docker compose up -d
npm run migrate
GATEWAY_ALLOW_SIMULATOR=true GATEWAY_ALLOWLIST_MODE=open-dev-only npm run start --workspace=@gps/gateway
npm run start --workspace=@gps/ingest
npm run sim
```

## Known Gaps (Phase 1)
1. **No real hardware protocol yet**: Pending vendor model/firmware/protocol doc, raw hex captures, and test device.
2. **Live DB/Redis integration test not executed on this host**: Docker/PostgreSQL/Redis are not installed locally; SQL migration DDL and `PostgresPositionRepository` query contracts are unit-tested, while live container execution awaits a Docker-enabled host.
3. **UDP transport not yet wired**: `TcpGatewayServer` covers TCP; add UDP adapter only if the real device uses UDP.
4. **No REST API / Auth / Command Orchestrator / Mobile / Admin yet**: Scheduled for Phases 2–5.
5. **Cross-restart dedup**: `TelemetryProcessor` holds latest prior snapshot in memory; Postgres `ON CONFLICT (device_id, device_time) DO NOTHING` and monotonic `vehicle_latest_state` upsert guarantee correctness across restarts.
6. **Load test (10k @ 10 s)**: Deferred to Phase 6.
