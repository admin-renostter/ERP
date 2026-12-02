#!/usr/bin/env bash
# Renostter ERP - configuração guiada (rodar como root na VPS, uma vez):
#   sudo bash /opt/renostter-erp/scripts/configurar-erp.sh
#
# Pergunta e grava no .env, com backup antes:
#   1) margem do painel executivo e capacidade da agenda (CUSTO_HORA_TECNICO, AGENDA_HORAS_*)
#   2) e-mail que recebe os alertas (ALERTAS_EMAIL) e domínios do certificado (CERT_DOMINIOS)
#   3) WhatsApp oficial da Meta (tokens digitados escondidos; o verify token é gerado aqui)
#   4) teste de restauração do backup e conferência dos timers (backup, certbot, deploy)
# Cada parte é opcional (Enter pula). Segredos não aparecem na tela nem no resumo.
# Depois de gravar, recria só o container do app e espera ele ficar saudável.
set -Eeuo pipefail

REPO=${ERP_REPO:-/opt/renostter-erp}
ENVF=${ERP_ENV_FILE:-$REPO/.env}
LOCK=${ERP_DEPLOY_LOCK:-/var/lib/erp-deploy/lock}

[ "$(id -u)" = "0" ] || { echo "Rode como root: sudo bash $0"; exit 1; }
[ -f "$ENVF" ] || { echo "ERRO: não achei $ENVF"; exit 1; }
cd "$REPO"

BACKUP="$ENVF.antes-config-$(date +%Y%m%d-%H%M%S)"
cp -p "$ENVF" "$BACKUP" && chmod 600 "$BACKUP"
MUDOU=0

valor() { grep -E "^$1=" "$ENVF" | tail -1 | cut -d= -f2- || true; }
mascara() { local v; v=$(valor "$1"); [ -n "$v" ] && echo "definido (${#v} caracteres)" || echo "vazio"; }
# Grava CHAVE=valor (troca a linha existente ou acrescenta). awk lê o valor do ambiente: sem problema com / & etc.
definir() {
    local tmp; tmp=$(mktemp "$ENVF.XXXXXX")
    CHAVE="$1" VALOR="$2" awk 'BEGIN { k = ENVIRON["CHAVE"]; v = ENVIRON["VALOR"]; feito = 0 }
        index($0, k "=") == 1 { if (!feito) print k "=" v; feito = 1; next }
        { print }
        END { if (!feito) print k "=" v }' "$ENVF" > "$tmp"
    chmod --reference="$ENVF" "$tmp" 2>/dev/null || chmod 600 "$tmp"
    mv "$tmp" "$ENVF"; MUDOU=1
}
pergunta() { local r; read -r -p "$1" r; echo "$r"; }
segredo() { local r; read -r -s -p "$1" r; echo >&2; echo "$r"; }
sim() { local r; read -r -p "$1 [s/N] " r; [[ "$r" =~ ^[sS] ]]; }

echo "=== Configuração do ERP  (.env: $ENVF  | backup: $BACKUP)"

# ── 1) Margem e agenda ─────────────────────────────────────────────────────────
echo
echo "--- 1) Painel executivo e agenda"
echo "Custo/hora do técnico (salário + encargos + benefícios + carro, dividido pelas horas do mês)."
echo "Atual: CUSTO_HORA_TECNICO=$(valor CUSTO_HORA_TECNICO)"
v=$(pergunta "Custo por hora em R\$ (ex.: 55 ou 62.50; Enter mantém): ")
if [ -n "$v" ]; then
    v=${v/,/.}
    [[ "$v" =~ ^[0-9]+(\.[0-9]{1,2})?$ ]] && definir CUSTO_HORA_TECNICO "$v" || echo "  valor inválido, mantido"
fi
v=$(pergunta "Horas de trabalho por dia, seg-sex (padrão 8; Enter mantém $(valor AGENDA_HORAS_DIA)): ")
[[ "$v" =~ ^[0-9]{1,2}$ ]] && definir AGENDA_HORAS_DIA "$v"
v=$(pergunta "Horas no sábado (padrão 4, 0 = não trabalha; Enter mantém $(valor AGENDA_HORAS_SABADO)): ")
[[ "$v" =~ ^[0-9]{1,2}$ ]] && definir AGENDA_HORAS_SABADO "$v"

# ── 2) Alertas ─────────────────────────────────────────────────────────────────
echo
echo "--- 2) Alertas por e-mail (rotina que falhou, certificado vencendo, app caiu)"
echo "Atual: ALERTAS_EMAIL=$(valor ALERTAS_EMAIL)   CERT_DOMINIOS=$(valor CERT_DOMINIOS)"
v=$(pergunta "E-mail(s) para alertas, separados por vírgula (Enter mantém): ")
[ -n "$v" ] && definir ALERTAS_EMAIL "$v"
if [ -z "$(valor CERT_DOMINIOS)" ] && sim "Vigiar o certificado de erp.renostter.com e crm.renostter.com?"; then
    definir CERT_DOMINIOS "erp.renostter.com,crm.renostter.com"
fi

# ── 3) WhatsApp (Meta Cloud API) ───────────────────────────────────────────────
echo
echo "--- 3) WhatsApp oficial da Meta  (passo a passo: docs/WHATSAPP-META-PASSO-A-PASSO.md)"
echo "Atual: WHATSAPP_ATIVO=$(valor WHATSAPP_ATIVO)  PHONE_NUMBER_ID=$(valor WHATSAPP_PHONE_NUMBER_ID)  TOKEN: $(mascara WHATSAPP_TOKEN)  APP_SECRET: $(mascara WHATSAPP_APP_SECRET)"
if sim "Configurar o WhatsApp agora?"; then
    if [ -z "$(valor WHATSAPP_VERIFY_TOKEN)" ]; then
        definir WHATSAPP_VERIFY_TOKEN "renostter-$(openssl rand -hex 16)"
    fi
    echo
    echo "  No app da Meta (WhatsApp > Configuração > Webhook), use:"
    echo "    URL de callback:  https://erp.renostter.com/api/webhooks/whatsapp"
    echo "    Token de verificação:  $(valor WHATSAPP_VERIFY_TOKEN)"
    echo "    Campo assinado: messages"
    echo
    v=$(pergunta "ID do número de telefone (Phone number ID, só dígitos; Enter mantém): ")
    if [ -n "$v" ]; then [[ "$v" =~ ^[0-9]{6,25}$ ]] && definir WHATSAPP_PHONE_NUMBER_ID "$v" || echo "  ID inválido, mantido"; fi
    v=$(segredo "Token permanente do usuário do sistema (não aparece; Enter mantém): ")
    [ -n "$v" ] && definir WHATSAPP_TOKEN "$v"
    v=$(segredo "Chave secreta do app / App Secret (não aparece; Enter mantém): ")
    [ -n "$v" ] && definir WHATSAPP_APP_SECRET "$v"
    [ -z "$(valor WHATSAPP_API_VERSION)" ] && definir WHATSAPP_API_VERSION "v21.0"
    [ -z "$(valor WHATSAPP_IDIOMA)" ] && definir WHATSAPP_IDIOMA "pt_BR"
    echo "  Ligar o envio só depois que os 4 modelos estiverem APROVADOS no WhatsApp Manager."
    if sim "Os 4 modelos já estão aprovados? Ligar o envio (WHATSAPP_ATIVO=true)?"; then
        definir WHATSAPP_ATIVO true
    else
        [ -z "$(valor WHATSAPP_ATIVO)" ] && definir WHATSAPP_ATIVO false
        echo "  Envio desligado por enquanto. Quando aprovarem, rode este script de novo e responda 's'."
    fi
fi

# ── Aplicar ────────────────────────────────────────────────────────────────────
if [ "$MUDOU" = 1 ]; then
    echo
    echo "--- Aplicando: recriando só o container do app (espera um deploy em andamento terminar)"
    mkdir -p "$(dirname "$LOCK")"
    flock "$LOCK" docker compose up -d --no-deps --force-recreate app
    s=none
    for _ in $(seq 1 45); do
        s=$(docker inspect -f '{{.State.Health.Status}}' erp-app 2>/dev/null || echo none)
        [ "$s" = healthy ] && break; sleep 2
    done
    if [ "$s" = healthy ]; then
        echo "App saudável."
    else
        echo "!!! App não ficou saudável ($s). Voltando o .env anterior."
        cp -p "$BACKUP" "$ENVF"
        flock "$LOCK" docker compose up -d --no-deps --force-recreate app
        docker logs --tail 40 erp-app || true
        exit 1
    fi
else
    echo; echo "Nada mudou no .env."
    rm -f "$BACKUP"
fi

# ── 4) Backup e timers ─────────────────────────────────────────────────────────
echo
echo "--- 4) Backup e rotinas do servidor"
if sim "Rodar agora o teste de restauração do último backup (banco temporário isolado, ~1 min)?"; then
    if command -v erp-backup-restore-test >/dev/null; then erp-backup-restore-test || true
    else bash "$REPO/scripts/erp-backup-restore-test.sh" || true; fi
fi
if command -v rclone >/dev/null && rclone listremotes 2>/dev/null | grep -qx 'erp-gdrive-crypt:'; then
    echo "Cópia no Google Drive (mais recentes):"
    rclone lsl erp-gdrive-crypt:daily/ 2>/dev/null | sort -k2,3 | tail -3 || echo "  não consegui listar o Google Drive"
else
    echo "AVISO: cópia fora do servidor (rclone erp-gdrive-crypt) não está configurada - ver docs/RECUPERACAO-DESASTRE.md"
fi
echo "Timers:"
systemctl list-timers --all --no-pager 2>/dev/null | grep -E "erp-backup|erp-deploy|certbot" || echo "  nenhum timer erp-*/certbot encontrado"

echo
echo "=== Resumo (sem segredos)"
for k in CUSTO_HORA_TECNICO AGENDA_HORAS_DIA AGENDA_HORAS_SABADO ALERTAS_EMAIL CERT_DOMINIOS WHATSAPP_ATIVO WHATSAPP_PHONE_NUMBER_ID WHATSAPP_API_VERSION; do
    printf '  %-26s %s\n' "$k" "$(valor "$k")"
done
for k in WHATSAPP_TOKEN WHATSAPP_APP_SECRET WHATSAPP_VERIFY_TOKEN; do printf '  %-26s %s\n' "$k" "$(mascara "$k")"; done
[ "$MUDOU" = 1 ] && echo "Backup do .env anterior: $BACKUP (apague quando estiver tudo certo)"
