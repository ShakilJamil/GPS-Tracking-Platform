# GPS Tracking Platform (Bangladesh)

Monorepo for the vehicle & asset tracking platform approved in Phase 0.

## Status
- **Phase 0**: Approved architecture, ERD, API contract, risks, estimate.
- **Phase 1**: Monorepo scaffold, `DeviceProtocol` interface, simulator-only protocol (`sim-v1`) + TCP simulator, standalone TCP device gateway, Redis Streams ingest worker, PostgreSQL + PostGIS + TimescaleDB schema & migration runner.
- **Phase 2**: NestJS Core API (`apps/api`) — email+password auth (Argon2id), lockout, rotating refresh tokens w/ reuse detection, step-up tokens, admin-issued one-time password resets, in-app account deletion, RBAC + Postgres RLS cross-tenant guards, device claim/SIM/vehicle CRUD + swap history, live/history/trips endpoints with open `geo:`/`openstreetmap.org` links, `/ws/v1` WebSocket server (first-frame JWT auth, tenant/vehicle scope, throttling), multi-target `Dockerfile` + Compose `full` profile.
- **Phase 3**: Flutter mobile app (`apps/mobile`) — email+password login + biometric unlock (`local_auth`), single-flight refresh interceptor, `/ws/v1` first-frame auth WS client, QR IMEI claim (`mobile_scanner`), **MapLibre + OpenFreeMap + visible OSM attribution** live map with grid clustering & "Open in maps app" links (`geo:`/OSM), trip history + animated playback, `en`/`bn` ARB localization, in-app account deletion, and local Android signed-APK Gradle config + `keytool` script.
- **Phase 4**: Safety-critical **Commands & Engine Cut-off Orchestrator** (`CommandOrchestrator`, `CommandController`, `PostgresCommandStore`, `RedisCommandTransport`, `InMemoryCommandStore`) with double safety gate (request + TOCTOU pre-write), step-up token binding, strict owner/`can_cutoff`/`can_restore` RBAC, idempotency + active cut-off conflict guard, no blind retries, ACK-only success, ACK timeout → `expired` + `relay_state = unknown`, restore preemption, immutable audit log, exhaustive failure-path suite (`command.test.ts`), Flutter `CommandSheet` + `en`/`bn` strings, and `scripts/phase4-demo.mjs`.
- **Phase 5**: Geofences (circle + polygon evaluator + CRUD), Alerts engine (overspeed, ignition, power cut, low battery, geofence enter/exit — buffered points ignored) + inbox/ack, Admin subscriptions CRUD, real **Excel (`.xlsx`)** via `exceljs` + **Bangla-safe UTF-8 print-to-PDF HTML** exports (stored locally, path-traversal safe, zero cloud S3), and **React + Vite + MapLibre/OpenFreeMap Admin Web SPA** (`apps/admin`) with `en`/`bn` toggle.
- **Phase 6**: Hardening & release readiness — gateway TCP listen backlog tuned to `4096` (verified 1,000/1,000 concurrent loopback connects with 0 errors), TCP load-test harness (`scripts/load-test-tcp.mjs`), Grafana `k6` API load script (`infra/load/api-k6.js`), Postgres backup & restore-drill scripts (`infra/backup/`), Prometheus + alert rules (`infra/monitoring/`), Caddy TLS reverse proxy (`infra/caddy/Caddyfile`), GitHub Actions CI (`.github/workflows/ci.yml`), security/compliance guide (`docs/security-and-compliance.md`), and `en`/`bn` Privacy Policy + Android Data-Safety checklist (`docs/privacy-policy-en-bn.md`).
- **Post-MVP Expansion**: Multi-replica Redis plumbing (`RedisSlidingWindowLimiter`, `RedisWsFanoutBridge`, `CommandEventStreamConsumer` wired in `apps/api/main()`), migration `0002_phase2_post_mvp.sql`, expiring public share-location links, parking mode tamper evaluator, maintenance/document reminders, deterministic driver behaviour scorer, `PaymentProviderPort` + manual payment ledger (live bKash/Nagad intentionally awaiting merchant API docs/credentials), protocol onboarding template + `scripts/replay-hex.mjs`, and Admin SPA upgrades (live `/ws/v1` markers, interactive polygon geofence drawing, SIM/device CRUD, Maintenance & Payments tabs).

> **Important**: `sim-v1` is a **simulator-only** protocol (`isSimulator = true`). It is **blocked** in `NODE_ENV=production` and requires `GATEWAY_ALLOW_SIMULATOR=true` in dev. Replace/add real vendor `DeviceProtocol` implementations once device protocol docs and packet captures arrive.

## Workspace Layout
- `packages/shared-types` — Zod telemetry/command schemas, `DeviceProtocol` interface, `ProtocolRegistry`, stream/key constants, IMEI/geo/UTC validation.
- `packages/protocol-gt06n` — Production Concox/Jimi IoT **GT06N** binary `DeviceProtocol` (`0x78 0x78`/`0x79 0x79`, CRC-16/X.25 ITU, `0x01` Login, `0x12`/`0x22` Location, `0x13` Heartbeat, `0x16`/`0x26` Alarm, `0x80` Online Command, `0x15` Command Response). Configurable `GT06N_CUTOFF_CMD` (`DYD,000000#` vs `RELAY,1#`).
- `packages/protocol-sim` — Simulator-only framed binary protocol (`sim-v1`, CRC-16/CCITT-FALSE), `SimulatedDevice`, CLI simulator.
- `apps/gateway` — Standalone TCP gateway: framing buffer cap, auth/idle timeouts, per-second rate limiter, IMEI allowlist, presence store, command downlink + serial ACK correlation, `/health` & Prometheus `/metrics`.
- `apps/ingest` — `0001_init.sql` (PostGIS + TimescaleDB hypertable, compression, retention, RLS, immutable audit log trigger), migration runner, `TelemetryProcessor` (dedup, out-of-order, ignition-off drift suppression, impossible-jump anomaly flag), Redis Streams consumer group worker with DLQ, batched `UNNEST` Postgres repository.
- `apps/api` — NestJS Core API + `/ws/v1` WebSocket server (email/password Argon2id, refresh rotation, step-up auth, tenant/RBAC guards + RLS wrapper, device/vehicle/SIM CRUD, live/history/trips with open map links, cut-off orchestrator, geofences/alerts/reports/subscriptions).
- `apps/admin` — React + Vite + MapLibre/OpenFreeMap admin web SPA (customers, devices/SIMs, subscriptions, geofences, alerts, Bangla/English reports, audit log).
- `apps/mobile` — Flutter Android/iOS client (MapLibre + OpenFreeMap, email/password + biometric unlock, QR IMEI claim, clustering, history/playback, `en`/`bn`, signed APK config).
- `scripts/generate-android-keystore.ps1` — PowerShell helper using JDK `keytool` to create a local release keystore.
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
npm run demo:phase4 # Runs Phase 4 cut-off safety demo (real TCP + gateway + orchestrator)
npm run demo:phase5 # Runs Phase 5 geofence/alert/XLSX/Bangla report demo
```

With Docker (Postgres+PostGIS+TimescaleDB & Redis):
```bash
cp .env.example .env
docker compose up -d                    # DB + Redis only
docker compose --profile full up --build # DB + Redis + gateway + ingest + api
npm run migrate
```

### Android Signed APK Build (requires Flutter SDK + Android SDK)
```powershell
powershell -File scripts/generate-android-keystore.ps1
Copy-Item apps/mobile/android/key.properties.example apps/mobile/android/key.properties
# Edit key.properties with your keystore passwords (gitignored)
Set-Location apps/mobile
flutter pub get
flutter gen-l10n
flutter test
$env:REQUIRE_RELEASE_SIGNING="true"
flutter build apk --release `
  --dart-define=API_BASE_URL=https://api.example.com/api/v1 `
  --dart-define=WS_URL=wss://api.example.com/ws/v1 `
  --dart-define=MAP_STYLE_URL=https://tiles.openfreemap.org/styles/liberty
```

## Measured Local TCP Benchmark (Windows Host, In-Memory Sink)
Command: `node scripts/load-test-tcp.mjs --self-test --devices 1000 --interval-ms 1000 --duration-s 5`
- **Connected**: `1000 / 1000` (`connectErrors: 0`, `455 ms`) after setting `server.listen(..., 4096)` (previously `488 / 1000` at Node's default `backlog = 511`).
- **Throughput**: **`934.4 pkt/s`** (`4,955` positions published, `5,955` frames decoded, `0` malformed/dropped).
- **Latency (encode → gateway publish)**: `p50 = 2 ms`, `p95 = 4 ms`, `p99 = 6 ms`.
- **Memory (gateway + 1,000 client sockets combined)**: heap `15.1 → 18.2 MB`, RSS `84.5 MB`.
- *Note*: Target steady-state for 10,000 devices @ 10 s is `1,000 pkt/s`. Re-run with `--host <staging-ip> --devices 10000 --interval-ms 10000 --duration-s 60` against a Linux host with `ulimit -n 65536`, live Redis Streams, and TimescaleDB/PostGIS before go-live.

## Go-Live Gaps (Must Close Before Production Vehicles)
1. **GT06N firmware verification & relay bench test**: `packages/protocol-gt06n` implements the standard Concox GT06N spec. Before live vehicles, replay raw hex captures from your exact firmware with `node scripts/replay-hex.mjs --protocol gt06n --hex "<capture>"` to confirm `0x12` vs `0x22`, `DYD,000000#` vs `RELAY,1#`, `0x15` response wording, and relay wiring (NC vs NO, power/GSM loss, manual bypass, SMS fallback).
2. **Staging container run**: Run `docker compose --profile full up --build`, `npm run migrate`, `infra/backup/restore-drill.sh`, `k6`, and full 10,000-socket Linux load test on a Docker/Linux host (local build host lacks `docker`/`psql`/`redis-server`).
3. **Cross-service Redis wiring**: Attach `cmd.event` Streams consumer + Redis PubSub WS broadcast + Redis rate limiter when running multiple API replicas.
4. **Flutter & signed APK build**: Flutter 3.50.4 verified locally (**0 errors, 0 warnings**, `9/9` tests passing) with full Android Gradle wrapper + `FlutterFragmentActivity` (`com.pathiktrack.app`). GitHub Actions job `android-apk` builds and uploads the release APK artifact automatically (configure `ANDROID_KEYSTORE_BASE64`, `ANDROID_STORE_PASSWORD`, `ANDROID_KEY_PASSWORD`, `ANDROID_KEY_ALIAS` secrets for release signing). *(Note: `dl.google.com:443` was blocked from the local Windows build host, preventing local Android SDK download.)*
5. **Legal & client branding**: Replace placeholder `Pathik Track` branding/domains/contacts, confirm BTRC VTS server location compliance, and finalize client sign-off on non-TLS tracker residual spoofing risk.
