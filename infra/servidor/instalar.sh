#!/bin/bash
# Instala os scripts deste diretório no servidor. Uso: sudo ./instalar.sh [--ver]
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
VER=0; [ "${1:-}" = "--ver" ] && VER=1
[ "$VER" = 1 ] || [ "$(id -u)" = 0 ] || { echo "Rode com sudo."; exit 1; }
DIA=$(date +%Y%m%d)
instalar() { # origem destino modo
  local o="$1" d="$2" m="$3"
  if [ -f "$d" ] && cmp -s "$o" "$d"; then echo "igual     $d"; return; fi
  if [ "$VER" = 1 ]; then echo "mudaria   $d"; return; fi
  [ -f "$d" ] && cp -p "$d" "$d.bak-$DIA"
  install -m "$m" "$o" "$d"; echo "instalado $d"
}
for f in erp-segredo erp-segredo-teste erp-sinais.sh sellbird-backup.sh sellbird-retencao.sh sellbird-retencao.py \
         sellbird-nao-contatar-export.sh sellbird-nao-contatar-aplicar.sh sellbird-metricas-erp.sh; do
  instalar "$AQUI/$f" "/usr/local/sbin/$f" 755
done
for c in "$AQUI"/cron.d/*; do instalar "$c" "/etc/cron.d/$(basename "$c")" 644; done
