#!/usr/bin/env bash
# Restores the newest backup (or the file given as $1) into a scratch database, checks it against
# the live database, writes restore-check-<UTC time>.log next to the backups and drops the scratch
# database. Exits non-zero when any check fails.
set -euo pipefail
cd "$(dirname "$0")/.."

BACKUP_DIR="$HOME/AmazonXBaj-backups"
SCRATCH_DB=seller_dashboard_restore_check

file="${1:-$(ls -t "$BACKUP_DIR"/seller_dashboard-*.dump 2>/dev/null | head -1 || true)}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "No backup file found in $BACKUP_DIR" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
log="$BACKUP_DIR/restore-check-$(date -u +%Y%m%dT%H%M%SZ).log"
exec > >(tee "$log") 2>&1

# Runs SQL in a database inside the container; "live" means the app database.
sql() {
  docker compose exec -T -e Q="$2" postgres sh -c \
    'd="$0"; [ "$d" = live ] && d="$POSTGRES_DB"; psql -U "$POSTGRES_USER" -d "$d" -v ON_ERROR_STOP=1 -Atc "$Q"' "$1"
}

result=FAIL
finish() {
  sql postgres "DROP DATABASE IF EXISTS $SCRATCH_DB" >/dev/null || echo "Could not drop $SCRATCH_DB"
  echo "RESULT: $result"
}
trap finish EXIT

TABLES="select schemaname || '.' || tablename from pg_tables
  where schemaname not in ('pg_catalog', 'information_schema') order by 1"
MIGRATIONS="select count(*) from drizzle.__drizzle_migrations"

echo "Restore check of $file"
echo "Started: $(date -u +%Y-%m-%dT%H:%M:%SZ)"

sql postgres "DROP DATABASE IF EXISTS $SCRATCH_DB" >/dev/null
sql postgres "CREATE DATABASE $SCRATCH_DB" >/dev/null
docker compose exec -T postgres sh -c \
  'pg_restore -U "$POSTGRES_USER" -d "$0" --exit-on-error' "$SCRATCH_DB" <"$file"
echo "pg_restore: no errors"

live_tables="$(sql live "$TABLES")"
restored_tables="$(sql "$SCRATCH_DB" "$TABLES")"
missing="$(comm -23 <(echo "$live_tables") <(echo "$restored_tables"))"
if [ -n "$missing" ]; then
  echo "Tables missing from the restore:"
  echo "$missing"
  exit 1
fi
echo "Tables: all $(echo "$live_tables" | wc -l | tr -d ' ') live tables restored"

live_migrations="$(sql live "$MIGRATIONS")"
restored_migrations="$(sql "$SCRATCH_DB" "$MIGRATIONS")"
if [ "$live_migrations" != "$restored_migrations" ]; then
  echo "Migrations differ: live $live_migrations, restored $restored_migrations"
  exit 1
fi
echo "Migrations: $restored_migrations applied in both"

# Information only: the worker keeps syncing, so live counts can move after the backup.
echo "Row counts (restored / live now):"
for table in $restored_tables; do
  printf '  %-45s %10s / %s\n' "$table" \
    "$(sql "$SCRATCH_DB" "select count(*) from $table")" "$(sql live "select count(*) from $table")"
done

result=PASS
