#!/bin/bash
set -euo pipefail
D=/home/sellbird/sellbird/data; LISTA=$D/nao-contatar.txt; FEITO=$D/nao-contatar.aplicado.txt
FREE='gmail\.com|hotmail\.com(\.br)?|outlook\.com(\.br)?|live\.com(\.br)?|msn\.com|yahoo\.com(\.br)?|icloud\.com|me\.com|aol\.com|uol\.com\.br|bol\.com\.br|terra\.com\.br|ig\.com\.br|globo\.com|globomail\.com|protonmail\.com|proton\.me|zoho\.com'
touch "$FEITO"; chown sellbird:sellbird "$FEITO"; chmod 600 "$FEITO"
VALORES=$(grep -E '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' "$LISTA" | while read -r e; do d=${e#*@}; if echo "$d" | grep -Eq "^($FREE)$"; then echo "$e"; else echo "$d"; fi; done | sort -u)
n=0; f=0
for v in $(comm -23 <(echo "$VALORES" | sed '/^$/d') <(sort -u "$FEITO")); do
  if runuser -u sellbird -- env HOME=/home/sellbird bash -c 'cd ~/sellbird && SELLBIRD_UID=$(id -u) SELLBIRD_GID=$(id -g) docker compose run --rm -T sellbird suppressions add "$1" >/dev/null 2>&1' _ "$v"
  then echo "$v" >> "$FEITO"; n=$((n+1)); else f=$((f+1)); fi
done
echo "$(date '+%d/%m %H:%M') novos bloqueios: $n | falhas: $f | total aplicado: $(wc -l < "$FEITO")"
