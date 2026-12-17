#!/bin/bash
set -uo pipefail
MODO=${1:---teste}; DB=/home/sellbird/sellbird/data/sellbird.db; DEST=/root/backups/sellbird; D=$(date +%F)
if [ "$MODO" = "--aplicar" ]; then
  install -d -m 700 "$DEST"
  python3 -c "import sqlite3,sys; s=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close()" "$DB" "$DEST/pre-retencao-$D.db" || { echo "$(date '+%d/%m %H:%M') ERRO na copia do banco; nada apagado"; exit 1; }
  chmod 600 "$DEST/pre-retencao-$D.db"
  find "$DEST" -name 'pre-retencao-*.db' -mtime +14 -delete
  find /home/sellbird/sellbird/data/exports -name '*.csv' -mtime +90 -delete
fi
echo "$(date '+%d/%m %H:%M') $(runuser -u sellbird -- python3 /usr/local/sbin/sellbird-retencao.py "$MODO" 2>&1 | tr '\n' ' ')"
