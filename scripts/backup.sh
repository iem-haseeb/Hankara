#!/usr/bin/env bash
# Takes one backup of the local database into ./backups.
# A file ending in .part is an unfinished backup and must not be used.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p backups
file="backups/hankra-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose exec -T db pg_dump -U hankra_owner -Fc hankra > "$file.part"
mv "$file.part" "$file"
echo "$file"
