#!/usr/bin/env bash
# Automated restore drill: verifies backup checksum, restores to a scratch DB,
# checks core table counts + immutable audit_logs trigger, then drops scratch DB.
set -euo pipefail

DUMP_FILE="${1:?Usage: restore-drill.sh <path-to-dump>}"
: "${PG_ADMIN_URL:?PG_ADMIN_URL is required (postgres://... pointing to postgres DB)}"
SCRATCH_DB="gps_restore_drill_$(date -u +%s)"

echo "[drill] Verifying SHA-256 checksum"
sha256sum -c "${DUMP_FILE}.sha256"

echo "[drill] Creating scratch DB $SCRATCH_DB"
psql "$PG_ADMIN_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$SCRATCH_DB\";"
cleanup() {
  psql "$PG_ADMIN_URL" -c "DROP DATABASE IF EXISTS \"$SCRATCH_DB\";" >/dev/null 2>&1 || true
}
trap cleanup EXIT

SCRATCH_URL="${PG_ADMIN_URL%/*}/${SCRATCH_DB}"
echo "[drill] Restoring dump into $SCRATCH_DB"
pg_restore --no-owner --no-acl --exit-on-error -d "$SCRATCH_URL" "$DUMP_FILE"

echo "[drill] Running sanity checks"
psql "$SCRATCH_URL" -v ON_ERROR_STOP=1 -c "SELECT count(*) AS tenants FROM tenants;"
psql "$SCRATCH_URL" -v ON_ERROR_STOP=1 -c "SELECT count(*) AS devices FROM devices;"
psql "$SCRATCH_URL" -v ON_ERROR_STOP=1 -c "SELECT count(*) AS commands FROM commands;"
psql "$SCRATCH_URL" -v ON_ERROR_STOP=1 -c "SELECT tgname FROM pg_trigger WHERE tgname = 'trg_audit_logs_immutable';" | grep -q trg_audit_logs_immutable

echo "[drill] PASS — restore drill succeeded and audit_logs immutability trigger is intact."
