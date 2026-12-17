#!/bin/bash
set -euo pipefail
SRC=/home/sellbird/sellbird; DEST=/root/backups/sellbird; DIA=$(date +%Y-%m-%d_%H%M); TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
install -d -m 700 "$DEST"
python3 - "$SRC/data/sellbird.db" "$TMP/sellbird.db" <<'PY'
import sqlite3, sys
s = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True); d = sqlite3.connect(sys.argv[2]); s.backup(d); d.close(); s.close()
PY
cd "$SRC"
tar -czf "$DEST/sellbird-$DIA.tar.gz" --ignore-failed-read --exclude='data/sellbird.db' --exclude='data/sellbird.lock' \
  .env sellbird.yaml sellbird.yaml.bak* skills data sellbird/agents/scout.py sellbird/agents/scout.py.bak-original \
  Dockerfile.renostter docker-compose.override.yml \
  -C "$TMP" sellbird.db \
  -C / usr/local/sbin/sellbird-nao-contatar-export.sh usr/local/sbin/sellbird-nao-contatar-aplicar.sh usr/local/sbin/sellbird-backup.sh usr/local/sbin/sellbird-retencao.sh usr/local/sbin/sellbird-metricas-erp.sh etc/cron.d/sellbird-metricas-erp usr/local/sbin/sellbird-retencao.py \
  etc/cron.d/sellbird-nao-contatar etc/cron.d/sellbird-backup etc/cron.d/sellbird-retencao home/sellbird/.ssh/authorized_keys
chmod 600 "$DEST/sellbird-$DIA.tar.gz"
find "$DEST" -name 'sellbird-*.tar.gz' -mtime +14 -delete
echo "$(date '+%d/%m %H:%M') backup ok: sellbird-$DIA.tar.gz ($(du -h "$DEST/sellbird-$DIA.tar.gz" | cut -f1)) | guardados: $(ls "$DEST"/sellbird-*.tar.gz | wc -l)"
