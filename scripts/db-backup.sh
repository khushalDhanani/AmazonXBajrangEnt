#!/usr/bin/env bash
# Backs up the app database from the Docker Postgres container into ~/AmazonXBaj-backups
# (custom format, one file per run) and deletes backups older than 14 days.
set -euo pipefail
cd "$(dirname "$0")/.."

BACKUP_DIR="$HOME/AmazonXBaj-backups"
RETENTION_DAYS=14

mkdir -p "$BACKUP_DIR"
file="$BACKUP_DIR/seller_dashboard-$(date -u +%Y%m%dT%H%M%SZ).dump"
# A failed dump never leaves a file under the final name.
trap 'rm -f "$file.tmp"' EXIT

# pg_dump runs inside the container, which holds the database user and name: no password here.
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$file.tmp"
mv "$file.tmp" "$file"

# Only after a successful dump, so a failing backup never deletes the last good one.
find "$BACKUP_DIR" -name 'seller_dashboard-*.dump' -mtime +"$RETENTION_DAYS" -delete

echo "Backup written: $file ($(du -h "$file" | cut -f1))"
