#!/usr/bin/env bash
# Turnkey production go-live script for a fresh Linux server with Docker installed.
#
# Steps performed:
#   1. Validates .env.production (blocks dev/weak secrets & simulator flags)
#   2. Builds & starts Postgres (PostGIS+TimescaleDB), Redis, Gateway, Ingest, API
#   3. Applies DB migrations (0001_init.sql + 0002_phase2_post_mvp.sql)
#   4. Bootstraps initial super_admin user (Argon2id, idempotent)
#   5. Runs health checks on API (:3000) and Gateway (:9101)
set -euo pipefail

ENV_FILE="${1:-.env.production}"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "[go-live] ERROR: $ENV_FILE not found. Copy infra/env.production.example to $ENV_FILE and fill it in."
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

echo "[go-live] Validating production safety guards..."
[[ "${NODE_ENV:-}" == "production" ]] || { echo "ERROR: NODE_ENV must be production"; exit 1; }
[[ "${GATEWAY_ALLOW_SIMULATOR:-false}" == "false" ]] || { echo "ERROR: GATEWAY_ALLOW_SIMULATOR must be false"; exit 1; }
[[ "${GATEWAY_ALLOWLIST_MODE:-}" == "redis" ]] || { echo "ERROR: GATEWAY_ALLOWLIST_MODE must be redis"; exit 1; }
[[ "${#JWT_ACCESS_SECRET}" -ge 32 ]] || { echo "ERROR: JWT_ACCESS_SECRET must be >= 32 chars"; exit 1; }
[[ "${#JWT_STEP_UP_SECRET}" -ge 32 ]] || { echo "ERROR: JWT_STEP_UP_SECRET must be >= 32 chars"; exit 1; }
[[ "$JWT_ACCESS_SECRET" != "$JWT_STEP_UP_SECRET" ]] || { echo "ERROR: JWT secrets must be distinct"; exit 1; }
[[ "$JWT_ACCESS_SECRET" != *"CHANGE_ME"* ]] || { echo "ERROR: Replace CHANGE_ME placeholders in $ENV_FILE"; exit 1; }
[[ "$POSTGRES_PASSWORD" != *"CHANGE_ME"* ]] || { echo "ERROR: Replace POSTGRES_PASSWORD in $ENV_FILE"; exit 1; }

echo "[go-live] Starting Docker Compose stack..."
docker compose --env-file "$ENV_FILE" --profile full up --build -d

echo "[go-live] Waiting for Postgres health..."
for i in $(seq 1 30); do
  if docker compose --env-file "$ENV_FILE" exec -T postgres pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

echo "[go-live] Running SQL migrations (0001 + 0002)..."
docker compose --env-file "$ENV_FILE" exec -T api node apps/ingest/dist/migrate.js

if [[ -n "${SUPER_ADMIN_EMAIL:-}" && -n "${SUPER_ADMIN_PASSWORD:-}" ]]; then
  echo "[go-live] Bootstrapping super_admin account..."
  docker compose --env-file "$ENV_FILE" exec -T \
    -e DATABASE_URL="$DATABASE_URL" \
    -e SUPER_ADMIN_EMAIL="$SUPER_ADMIN_EMAIL" \
    -e SUPER_ADMIN_PASSWORD="$SUPER_ADMIN_PASSWORD" \
    -e SUPER_ADMIN_NAME="${SUPER_ADMIN_NAME:-Super Admin}" \
    api node infra/scripts/create-super-admin.mjs
fi

echo "[go-live] Checking service health..."
sleep 2
curl -fsS "http://127.0.0.1:${API_PORT:-3000}/api/v1/health" && echo ""
curl -fsS "http://127.0.0.1:${GATEWAY_HEALTH_PORT:-9101}/health" && echo ""

echo "[go-live] DONE. Remember to:"
echo "  - Point Caddy (infra/caddy/Caddyfile) at your DuckDNS/custom domain for free HTTPS"
echo "  - Restrict firewall to TCP 80, 443, and ${GATEWAY_TCP_PORT:-5023} ONLY"
echo "  - Add daily cron for infra/backup/offsite-backup.sh and test infra/backup/restore-drill.sh"
