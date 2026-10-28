#!/usr/bin/env bash
# Renostter ERP - backup diario (banco + arquivos enviados).
#
#   * Banco: pg_dump formato custom (-Fc), feito DENTRO do container (mesma versao do Postgres).
#   * Arquivos enviados: /app/uploads do container erp-app.
#   * Cada copia e VERIFICADA (pg_restore --list + gzip -t) antes de ser guardada.
#   * Retencao: 14 diarias, 8 semanais (domingo), 6 mensais (dia 1).
#   * Fase 2 (fora do servidor): se existir /usr/local/sbin/erp-backup-offsite, e chamado com o arquivo.
#
# Logs: journalctl -u erp-backup -n 50      Copias: /var/backups/erp
set -Eeuo pipefail

DEST=${ERP_BACKUP_DIR:-/var/backups/erp}
PG=${ERP_PG_CONTAINER:-erp-postgres}
APP=${ERP_APP_CONTAINER:-erp-app}
KEEP_DAILY=14; KEEP_WEEKLY=8; KEEP_MONTHLY=6

umask 077
mkdir -p "$DEST"/daily "$DEST"/weekly "$DEST"/monthly
exec 9>"$DEST/.lock"
flock -n 9 || { echo "outro backup em andamento; saindo"; exit 0; }

TS=$(date +%Y%m%d-%H%M%S)
NAME="erp-$TS"
TMP=$(mktemp -d "$DEST/.tmp-XXXXXX")
trap 'rm -rf "$TMP"' EXIT

echo "=== Backup $NAME"

# 1) Banco
docker exec "$PG" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z 6' > "$TMP/db.dump"
docker exec -i "$PG" pg_restore --list < "$TMP/db.dump" > "$TMP/db.list"
TABLES=$(grep -c " TABLE DATA " "$TMP/db.list" || true)
[ "${TABLES:-0}" -gt 0 ] || { echo "ERRO: copia do banco sem tabelas"; exit 1; }
echo "banco: $(du -h "$TMP/db.dump" | cut -f1), $TABLES tabelas com dados (verificado)"

# 2) Arquivos enviados
docker exec "$APP" sh -c 'cd /app && tar -czf - uploads' > "$TMP/uploads.tar.gz"
gzip -t "$TMP/uploads.tar.gz"
echo "uploads: $(du -h "$TMP/uploads.tar.gz" | cut -f1) (verificado)"

# 3) Pacote final + soma de verificacao
( cd "$TMP" && sha256sum db.dump uploads.tar.gz > SHA256SUMS && tar -cf "$DEST/daily/$NAME.tar" db.dump uploads.tar.gz SHA256SUMS db.list )
echo "pacote: $DEST/daily/$NAME.tar ($(du -h "$DEST/daily/$NAME.tar" | cut -f1))"

# 4) Copias semanal (domingo) e mensal (dia 1) - hardlink, sem ocupar espaco extra
[ "$(date +%u)" = "7" ]  && ln -f "$DEST/daily/$NAME.tar" "$DEST/weekly/$NAME.tar"  && echo "guardado tambem como semanal"
[ "$(date +%d)" = "01" ] && ln -f "$DEST/daily/$NAME.tar" "$DEST/monthly/$NAME.tar" && echo "guardado tambem como mensal"

# 5) Retencao
prune() { { ls -1t "$DEST/$1"/erp-*.tar 2>/dev/null || true; } | tail -n +$(( $2 + 1 )) | while read -r f; do rm -f "$f"; done; }
prune daily "$KEEP_DAILY"; prune weekly "$KEEP_WEEKLY"; prune monthly "$KEEP_MONTHLY"

date -Iseconds > "$DEST/last-success"
echo "=== Backup local concluido: $(ls "$DEST"/daily | wc -l) diarias, $(ls "$DEST"/weekly | wc -l) semanais, $(ls "$DEST"/monthly | wc -l) mensais"

# 6) Fora do servidor (fase 2). Se falhar, o servico fica "failed" no journal,
#    mas a copia local acima ja esta garantida.
if [ -x /usr/local/sbin/erp-backup-offsite ]; then
    /usr/local/sbin/erp-backup-offsite "$DEST/daily/$NAME.tar"
fi
