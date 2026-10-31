#!/usr/bin/env bash
# Renostter ERP - envia o backup para FORA do servidor (Google Drive), criptografado.
# Chamado pelo erp-backup com o caminho do pacote do dia.
#
#   Remoto rclone: erp-gdrive-crypt  (camada "crypt" sobre "erp-gdrive", escopo drive.file)
#   Conteudo e nomes criptografados ANTES de sair do VPS.
#   daily/  -> 30 dias | weekly/ (domingo) -> 90 dias | monthly/ (dia 1) -> 400 dias
#   config/ -> .env + certificados (necessarios para reconstruir o servidor) -> 30 dias
set -Eeuo pipefail

FILE=${1:?uso: erp-backup-offsite <pacote.tar>}
REMOTE=${ERP_OFFSITE_REMOTE:-erp-gdrive-crypt:}
REPO=${ERP_REPO:-/opt/renostter-erp}
NAME=$(basename "$FILE")
TS=$(date +%Y%m%d-%H%M%S)
RC=(rclone --config /root/.config/rclone/rclone.conf --retries 3 --low-level-retries 10 --stats 0)

echo "--- fora do servidor: enviando $NAME"
"${RC[@]}" copy "$FILE" "${REMOTE}daily/"
# Verifica o que chegou (compara o conteudo criptografado com o arquivo local)
"${RC[@]}" cryptcheck "$(dirname "$FILE")" "${REMOTE}daily/" --include "$NAME" --one-way
echo "Google Drive: $NAME enviado e verificado"

[ "$(date +%u)" = "7" ]  && "${RC[@]}" copy "$FILE" "${REMOTE}weekly/"  && echo "Google Drive: copia semanal"
[ "$(date +%d)" = "01" ] && "${RC[@]}" copy "$FILE" "${REMOTE}monthly/" && echo "Google Drive: copia mensal"

# Configuracoes para reconstruir o servidor (segredos: so saem criptografados)
tar -czf - -C "$REPO" .env nginx/certs 2>/dev/null | "${RC[@]}" rcat "${REMOTE}config/erp-config-$TS.tar.gz"
echo "Google Drive: configuracoes (.env + certificados) enviadas"

# Retencao no Drive (pula pastas que ainda nao existem: weekly/monthly nascem no 1o domingo / dia 1)
prune() {
    "${RC[@]}" lsf "${REMOTE}$1/" >/dev/null 2>&1 || return 0
    "${RC[@]}" delete "${REMOTE}$1/" --min-age "$2" || echo "aviso: falha ao limpar $1/ no Drive"
}
prune daily 30d; prune weekly 90d; prune monthly 400d; prune config 30d

date -Iseconds > /var/backups/erp/last-offsite-success
