#!/usr/bin/env bash
# Daily PostgreSQL backup for the Kaksha ERP cloud VPS.
#
# Install (as the app user or root):
#   sudo install -m 755 deploy/backup.sh /opt/kaksha-erp/deploy/backup.sh
#   sudo -u kaksha /opt/kaksha-erp/deploy/backup.sh
# Cron example (02:30 every day):
#   30 2 * * * kaksha /opt/kaksha-erp/deploy/backup.sh >> /var/log/kaksha-backup.log 2>&1
#
# Copy the resulting *.dump files off the VPS as well; a backup on the same disk does
# not protect against losing the server. Restore steps are in deploy/README.md.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/kaksha-erp}"
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups/postgres}"
KEEP_DAYS="${KEEP_DAYS:-14}"

env_value() {
  local key="$1" file="$APP_DIR/.env"
  [ -f "$file" ] || return 0
  grep -E "^${key}=" "$file" | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

DATABASE_URL="${DATABASE_URL:-$(env_value DATABASE_URL)}"
if [ -z "$DATABASE_URL" ]; then
  echo "DATABASE_URL is not set. Add it to $APP_DIR/.env or the environment." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" 2>/dev/null || true
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/kaksha-erp-$stamp.dump"

# Custom format is compressed, restorable with pg_restore, and does not need the app stopped.
pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$file"
chmod 600 "$file"
find "$BACKUP_DIR" -type f -name 'kaksha-erp-*.dump' -mtime +"$KEEP_DAYS" -delete 2>/dev/null || true
echo "Backup written: $file"
