#!/usr/bin/env bash
# Encrypted off-host backup wrapper using free open-source `rclone` + optional `gpg`.
# Supports ANY free destination: Google Drive (15 GB free), MEGA (20 GB free),
# SFTP/SSH to a second PC/NAS, or any S3-compatible bucket.
#
# Required env:
#   DATABASE_URL      postgres://...
# Optional env:
#   BACKUP_DIR        default ./backups
#   RETENTION_DAYS    default 14
#   BACKUP_PASSPHRASE encrypt dump with AES-256 via gpg before upload
#   RCLONE_REMOTE     e.g. "gdrive:gps-backups" or "mybackup:/var/backups/gps"
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
export BACKUP_DIR

bash "$SCRIPT_DIR/backup-db.sh"

LATEST_DUMP="$(ls -1t "$BACKUP_DIR"/gps_platform_*.dump | head -n 1)"
UPLOAD_FILE="$LATEST_DUMP"

if [[ -n "${BACKUP_PASSPHRASE:-}" ]]; then
  command -v gpg >/dev/null 2>&1 || { echo "[offsite] ERROR: gpg not installed"; exit 1; }
  echo "[offsite] Encrypting $LATEST_DUMP with AES-256"
  gpg --batch --yes --symmetric --cipher-algo AES256 \
    --passphrase "$BACKUP_PASSPHRASE" \
    --output "${LATEST_DUMP}.gpg" \
    "$LATEST_DUMP"
  sha256sum "${LATEST_DUMP}.gpg" > "${LATEST_DUMP}.gpg.sha256"
  UPLOAD_FILE="${LATEST_DUMP}.gpg"
fi

if [[ -n "${RCLONE_REMOTE:-}" ]]; then
  command -v rclone >/dev/null 2>&1 || { echo "[offsite] ERROR: rclone not installed (https://rclone.org/install/)"; exit 1; }
  echo "[offsite] Uploading $(basename "$UPLOAD_FILE") -> $RCLONE_REMOTE"
  rclone copy "$UPLOAD_FILE" "$RCLONE_REMOTE"
  rclone copy "${UPLOAD_FILE}.sha256" "$RCLONE_REMOTE"
  echo "[offsite] Off-host backup complete."
else
  echo "[offsite] RCLONE_REMOTE not set — backup kept locally at $UPLOAD_FILE ONLY."
  echo "[offsite] WARNING: Set RCLONE_REMOTE so backups survive a dead server disk."
fi
