#!/usr/bin/env bash
# Instala/atualiza o deploy automatico no VPS. Rodar como root:
#   bash /opt/renostter-erp/scripts/install-auto-deploy.sh
# O script e copiado para /usr/local/sbin: um push no repositorio NAO altera a
# logica do deploy sozinho (reinstale para aplicar mudancas neste script).
set -euo pipefail
SRC=$(cd "$(dirname "$0")" && pwd)
install -m 0750 -o root -g root "$SRC/vps-auto-deploy.sh" /usr/local/sbin/erp-auto-deploy
install -m 0644 "$SRC/systemd/erp-deploy.service" /etc/systemd/system/erp-deploy.service
install -m 0644 "$SRC/systemd/erp-deploy.timer" /etc/systemd/system/erp-deploy.timer
mkdir -p /var/lib/erp-deploy
git -C /opt/renostter-erp rev-parse HEAD > /var/lib/erp-deploy/last-deployed
systemctl daemon-reload
systemctl enable --now erp-deploy.timer
systemctl list-timers erp-deploy.timer --no-pager
echo "OK - deploy automatico ativo. Logs: journalctl -u erp-deploy -n 50"
