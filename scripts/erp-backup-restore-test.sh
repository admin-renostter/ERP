#!/usr/bin/env bash
# Renostter ERP - teste de restauracao do ultimo backup.
# Restaura num Postgres TEMPORARIO e isolado (sem rede), confere as tabelas e apaga.
# Producao nao e tocada.   Uso: erp-backup-restore-test [arquivo.tar]
set -Eeuo pipefail

DEST=${ERP_BACKUP_DIR:-/var/backups/erp}
PG=${ERP_PG_CONTAINER:-erp-postgres}
FILE=${1:-$(ls -1t "$DEST"/daily/erp-*.tar 2>/dev/null | head -1)}
[ -n "$FILE" ] && [ -f "$FILE" ] || { echo "ERRO: nenhum backup encontrado em $DEST/daily"; exit 1; }

NAME=erp-restore-test-$$
TMP=$(mktemp -d)
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

echo "=== Teste de restauracao: $(basename "$FILE")"
tar -xf "$FILE" -C "$TMP"
( cd "$TMP" && sha256sum -c --quiet SHA256SUMS ) && echo "soma de verificacao: ok"

IMG=$(docker inspect -f '{{.Config.Image}}' "$PG")
docker run -d --rm --name "$NAME" --network none -e POSTGRES_PASSWORD=restoretest -e POSTGRES_DB=restore "$IMG" >/dev/null
for _ in $(seq 1 30); do docker exec "$NAME" pg_isready -U postgres -d restore >/dev/null 2>&1 && break; sleep 1; done
sleep 2

docker exec -i "$NAME" pg_restore -U postgres -d restore --no-owner --no-privileges < "$TMP/db.dump" 2> "$TMP/restore.err" || true
ERRS=$(grep -c "ERROR" "$TMP/restore.err" || true)

q() { docker exec "$1" sh -c "psql -U \"\${POSTGRES_USER:-postgres}\" -d \"\${POSTGRES_DB:-restore}\" -Atc \"$2\""; }
T_RESTORE=$(q "$NAME" "select count(*) from information_schema.tables where table_schema='public'")
U_RESTORE=$(q "$NAME" "select count(*) from usuarios")
T_PROD=$(q "$PG" "select count(*) from information_schema.tables where table_schema='public'")

echo "tabelas: restauradas=$T_RESTORE producao=$T_PROD | usuarios restaurados=$U_RESTORE | erros do pg_restore=$ERRS"
[ "$ERRS" -eq 0 ] || { echo "Erros:"; grep ERROR "$TMP/restore.err" | head -5; }
if [ "$T_RESTORE" -gt 0 ] && [ "$T_RESTORE" -eq "$T_PROD" ] && [ "$U_RESTORE" -gt 0 ] && [ "$ERRS" -eq 0 ]; then
    echo "=== RESTAURACAO OK"
else
    echo "=== RESTAURACAO COM PROBLEMA - revise acima"; exit 1
fi
