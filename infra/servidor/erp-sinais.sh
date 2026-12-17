#!/bin/bash
# Avisa a tela "Saúde do sistema" do ERP sobre o que só o servidor enxerga: backups e deploy.
# Grava em saude_sinais (mesmo caminho do sellbird-metricas-erp.sh). Roda a cada 30 minutos.
# Regra: se o arquivo-sinal do backup tem mais de 36 h (ou não existe), grava FALHA; assim um
# backup parado nunca aparece como "em dia" só porque este script rodou agora.
set -uo pipefail
AGORA=$(date +%s)
LIMITE=$((36 * 3600))
SQL=""

sinal() { # nome estado detalhe
  local d=${3//\'/\'\'}
  SQL+="INSERT INTO saude_sinais (nome, estado, detalhe, atualizado_em) VALUES ('$1', '$2', '$d', $(date +%s%3N))
        ON CONFLICT (nome) DO UPDATE SET estado = EXCLUDED.estado, detalhe = EXCLUDED.detalhe, atualizado_em = EXCLUDED.atualizado_em;"$'\n'
}
idade_h() { echo $(( ($AGORA - $1) / 3600 )); }

arquivo() { # nome arquivo rotulo
  local f=$2
  if [ ! -s "$f" ]; then sinal "$1" falha "$3: nenhum registro de sucesso em $f"; return; fi
  local m; m=$(stat -c %Y "$f")
  if [ $((AGORA - m)) -gt $LIMITE ]; then sinal "$1" falha "$3: último sucesso há $(idade_h "$m") h"
  else sinal "$1" ok "$3: último sucesso há $(idade_h "$m") h"; fi
}

arquivo backup_erp /var/backups/erp/last-success "Backup do ERP"
arquivo backup_erp_offsite /var/backups/erp/last-offsite-success "Envio ao Google Drive"

ULT=$(ls -t /root/backups/sellbird/sellbird-*.tar.gz 2>/dev/null | head -1)
if [ -n "$ULT" ]; then arquivo backup_sellbird "$ULT" "Backup do Sellbird"
else sinal backup_sellbird falha "Backup do Sellbird: nenhum arquivo em /root/backups/sellbird"; fi

if [ -s /var/lib/erp-deploy/failed-commit ]; then
  sinal deploy falha "Deploy do commit $(cut -c1-7 /var/lib/erp-deploy/failed-commit) falhou; a versão anterior segue no ar"
elif [ -s /var/lib/erp-deploy/last-deployed ]; then
  sinal deploy ok "Última versão no ar: $(cut -c1-7 /var/lib/erp-deploy/last-deployed)"
else
  sinal deploy falha "Sem registro de deploy em /var/lib/erp-deploy"
fi

printf '%s' "$SQL" | docker exec -i erp-postgres sh -c 'psql -U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}" -v ON_ERROR_STOP=1 -q' \
  && echo "$(date '+%d/%m %H:%M') sinais gravados" || { echo "$(date '+%d/%m %H:%M') ERRO ao gravar sinais" >&2; exit 1; }
