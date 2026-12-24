#!/usr/bin/env bash
# Proves a backup can be restored. It loads the backup into a separate, empty database
# inside one transaction, counts what arrived, and rolls back. The real database is not touched.
# Usage: scripts/verify-backup.sh [file]   (default: the newest backup)
set -euo pipefail
cd "$(dirname "$0")/.."
file="${1:-$(ls -1t backups/hankra-*.dump 2>/dev/null | head -1)}"
if [ -z "$file" ]; then echo "No backup found. Run: npm run backup"; exit 1; fi

check="hankra_restore_check"
psql_in() { docker compose exec -T db psql -U hankra_owner -d "$1" -v ON_ERROR_STOP=1 -qAt; }

exists=$(echo "SELECT count(*) FROM pg_database WHERE datname = '$check'" | psql_in hankra)
if [ "$exists" = "0" ]; then echo "CREATE DATABASE $check" | psql_in hankra; fi

result=$({
  echo 'BEGIN;'
  docker compose exec -T db pg_restore -f - < "$file"
  echo "SELECT 'RESULT ' || (SELECT count(*) FROM public.\"User\") || ' ' || (SELECT count(*) FROM public.\"School\") || ' ' || (SELECT count(*) FROM pg_policies WHERE schemaname = 'public');"
  echo 'ROLLBACK;'
} | psql_in "$check" | grep '^RESULT ')

read -r _ people schools policies <<< "$result"
if [ "$people" -eq 0 ] || [ "$policies" -eq 0 ]; then
  echo "RESTORE CHECK FAILED: $people people, $policies security policies"
  exit 1
fi
echo "Restore works: $file ($people people, $schools schools, $policies security policies)"
