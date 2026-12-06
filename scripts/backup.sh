#!/bin/sh
# Back up NHL Tonight's data folder (settings, managed state, team-history overrides, logo).
#   scripts/backup.sh <data-dir> <backup-dir> [keep-days]
# Example cron (nightly 03:30, keep 30 days):
#   30 3 * * * /mnt/sport-nhl-highlight/scripts/backup.sh /mnt/sport-nhl-highlight/data /mnt/backups/nhl-tonight 30
set -e
SRC="${1:?data dir}"; DEST="${2:?backup dir}"; KEEP="${3:-30}"
mkdir -p "$DEST"
STAMP=$(date +%Y%m%d-%H%M%S)
tar -czf "$DEST/nhl-tonight-data-$STAMP.tar.gz" -C "$SRC" --exclude='mode-log.txt' .
find "$DEST" -name 'nhl-tonight-data-*.tar.gz' -mtime +"$KEEP" -delete
echo "backup written: $DEST/nhl-tonight-data-$STAMP.tar.gz"
