#!/usr/bin/env bash
# Copia local de los JSONs de estado de PanBot (sin .env ni node_modules).
# Pensado para cron diario: 0 4 * * * /opt/panbot/azure/backup-state.sh
set -euo pipefail

SRC="${SRC:-/opt/panbot}"
DEST="${DEST:-/var/backups/panbot}"
KEEP_DAYS="${KEEP_DAYS:-14}"

mkdir -p "$DEST"
STAMP="$(date +%Y%m%d-%H%M%S)"

# Solo estado; los secretos y las dependencias no se copian.
# Sin `|| true`: si tar falla (por ejemplo, permisos), el cron debe avisar.
tar -C "$SRC" -czf "$DEST/state-$STAMP.tgz" \
  --exclude='node_modules' \
  --exclude='.env' \
  --exclude='*.log' \
  .
chmod 600 "$DEST/state-$STAMP.tgz"

find "$DEST" -type f -name 'state-*.tgz' -mtime +"$KEEP_DAYS" -delete
echo "backup: $DEST/state-$STAMP.tgz"
