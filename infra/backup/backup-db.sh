#!/usr/bin/env bash
# Daily PostgreSQL/PostGIS/TimescaleDB backup with SHA-256 verification and retention.
# Schedule via cron: 0 2 * * * DATABASE_URL=... BACKUP_DIR=/backups /app/infra/backup/backup-db.sh
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BACKUP_DIR/gps_platform_${TS}.dump"

echo "[backup] Dumping database to $OUT"
pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" > "$OUT"
sha256sum "$OUT" > "${OUT}.sha256"

echo "[backup] Pruning backups older than ${RETENTION_DAYS} days"
find "$BACKUP_DIR" -name "gps_platform_*.dump*" -mtime +"$RETENTION_DAYS" -delete
echo "[backup] Done: $(du -h "$OUT" | cut -f1)"
