#!/usr/bin/env bash
# Ativa a copia do backup para o Google Drive (fase 2). Rodar como root, DEPOIS de
# configurar os remotos rclone "erp-gdrive" (Google Drive) e "erp-gdrive-crypt" (crypt).
#   bash /opt/renostter-erp/scripts/install-backup-offsite.sh
set -euo pipefail
SRC=$(cd "$(dirname "$0")" && pwd)
command -v rclone >/dev/null || { echo "ERRO: rclone nao instalado"; exit 1; }
rclone listremotes | grep -qx 'erp-gdrive-crypt:' || { echo "ERRO: remoto erp-gdrive-crypt nao configurado"; exit 1; }
rclone lsd erp-gdrive-crypt: >/dev/null 2>&1 || rclone mkdir erp-gdrive-crypt:daily
install -m 0750 -o root -g root "$SRC/erp-backup-offsite.sh" /usr/local/sbin/erp-backup-offsite
install -m 0750 -o root -g root "$SRC/erp-backup.sh" /usr/local/sbin/erp-backup
echo "--- backup completo agora (local + Google Drive):"
/usr/local/sbin/erp-backup
echo "--- o que esta no Google Drive (nomes reais, descriptografados aqui no VPS):"
rclone lsl erp-gdrive-crypt: --max-depth 2
echo "OK - copia externa ativa. Proximos backups (03:30) ja vao para o Google Drive."
