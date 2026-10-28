#!/usr/bin/env bash
# Instala/atualiza o backup automatico no VPS. Rodar como root:
#   bash /opt/renostter-erp/scripts/install-backup.sh
set -euo pipefail
SRC=$(cd "$(dirname "$0")" && pwd)
install -m 0750 -o root -g root "$SRC/erp-backup.sh" /usr/local/sbin/erp-backup
install -m 0750 -o root -g root "$SRC/erp-backup-restore-test.sh" /usr/local/sbin/erp-backup-restore-test
for u in erp-backup.service erp-backup.timer erp-backup-test.service erp-backup-test.timer; do
    install -m 0644 "$SRC/systemd/$u" "/etc/systemd/system/$u"
done
install -d -m 0700 /var/backups/erp

# Remove o agendamento antigo e quebrado (guarda copia do crontab antes)
if crontab -l 2>/dev/null | grep -q 'renostter/deploy/scripts/backup.sh'; then
    crontab -l > "/root/crontab.antes-backup-$(date +%Y%m%d-%H%M)"
    crontab -l | grep -v 'renostter/deploy/scripts/backup.sh' | crontab -
    echo "agendamento antigo de backup removido (copia em /root/crontab.antes-backup-*)"
fi

systemctl daemon-reload
systemctl enable --now erp-backup.timer erp-backup-test.timer
echo "--- primeiro backup agora:"
/usr/local/sbin/erp-backup
echo "--- teste de restauracao agora:"
/usr/local/sbin/erp-backup-restore-test
systemctl list-timers erp-backup.timer erp-backup-test.timer --no-pager
echo "OK - backup automatico ativo. Logs: journalctl -u erp-backup -n 50"
