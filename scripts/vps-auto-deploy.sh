#!/usr/bin/env bash
# Renostter ERP - deploy automatico "pull" (GitOps).
#
# Roda no VPS a cada 2 minutos (erp-deploy.timer). Aplica o branch "producao", que o CI
# (.github/workflows/ci.yml, job "promover") so atualiza quando os testes passam. Enquanto o
# branch nao existir, usa a main como antes. ERP_DEPLOY_BRANCH forca outro branch.
# Se o branch tem commit novo, aplica: pull (so fast-forward) -> rebuild do app -> espera
# healthy -> valida e aplica o nginx -> confere o site.
# Nenhuma porta e aberta: o VPS busca no GitHub com a deploy key SOMENTE LEITURA.
#
# Falhou? Volta o codigo e a imagem do app ao estado anterior, marca o commit
# como falho (nao tenta de novo a cada 2 min) e registra tudo no journal:
#   journalctl -u erp-deploy -n 100
# Para tentar de novo o mesmo commit: rm -f /var/lib/erp-deploy/failed-commit
set -Eeuo pipefail

REPO=${ERP_REPO:-/opt/renostter-erp}
STATE=${ERP_STATE_DIR:-/var/lib/erp-deploy}
SITE=${ERP_SITE_URL:-https://erp.renostter.com/crm/}
APP_IMAGE=renostter-erp-app
KEEP_IMAGES=5

mkdir -p "$STATE"
exec 9>"$STATE/lock"
flock -n 9 || { echo "outro deploy em andamento; saindo"; exit 0; }

cd "$REPO"
BRANCH=${ERP_DEPLOY_BRANCH:-}
if [ -z "$BRANCH" ]; then
    if git ls-remote --exit-code --heads origin producao >/dev/null 2>&1; then BRANCH=producao; else BRANCH=main; fi
fi
git fetch --quiet origin "$BRANCH"
LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse "origin/$BRANCH")
[ "$LOCAL" = "$REMOTE" ] && exit 0

if [ -f "$STATE/failed-commit" ] && [ "$(cat "$STATE/failed-commit")" = "$REMOTE" ]; then
    exit 0   # este commit ja falhou; aguarda commit novo (ou remocao do marcador)
fi
if ! git merge-base --is-ancestor "$LOCAL" "$REMOTE"; then
    echo "ERRO: historico divergente (o servidor tem commit que nao esta na main). Nada aplicado."
    echo "$REMOTE" > "$STATE/failed-commit"; exit 1
fi

TS=$(date +%Y%m%d-%H%M%S)
echo "=== Deploy ${LOCAL:0:7} -> ${REMOTE:0:7} [$BRANCH] ($(git log -1 --format=%s "$REMOTE"))"
docker image inspect "$APP_IMAGE" >/dev/null 2>&1 && docker tag "$APP_IMAGE" "$APP_IMAGE:antes-$TS"

rollback() {
    echo "!!! Falha em: $1 - revertendo para ${LOCAL:0:7}"
    git reset --quiet --keep "$LOCAL" || echo "aviso: git reset --keep falhou; revise $REPO manualmente"
    # nginx volta a ler a configuracao anterior (se ela mudou neste deploy)
    if ! git diff --quiet "$LOCAL" "$REMOTE" -- nginx/; then
        if git diff --quiet "$LOCAL" "$REMOTE" -- nginx/nginx.conf; then
            docker exec erp-nginx nginx -s reload || true
        else
            docker restart erp-nginx >/dev/null || true
        fi
    fi
    if docker image inspect "$APP_IMAGE:antes-$TS" >/dev/null 2>&1; then
        docker tag "$APP_IMAGE:antes-$TS" "$APP_IMAGE"
        docker compose up -d --no-deps app || true
    fi
    echo "$REMOTE" > "$STATE/failed-commit"
    exit 1
}

git merge --ff-only --quiet "$REMOTE" || rollback "git merge"

# 1) App
docker compose build app || rollback "build do app"
docker compose up -d --no-deps app || rollback "subir o app"
s=none
for _ in $(seq 1 45); do
    s=$(docker inspect -f '{{.State.Health.Status}}' erp-app 2>/dev/null || echo none)
    [ "$s" = "healthy" ] && break
    sleep 2
done
echo "erp-app: $s"
[ "$s" = "healthy" ] || rollback "app nao ficou healthy"

# 2) nginx: valida em container temporario ANTES de aplicar.
#    nginx.conf e montado como arquivo unico -> mudou? restart. conf.d -> reload.
docker run --rm --add-host erp-app:127.0.0.1 \
    -v "$REPO/nginx/nginx.conf:/etc/nginx/nginx.conf:ro" \
    -v "$REPO/nginx/conf.d:/etc/nginx/conf.d:ro" \
    -v "$REPO/nginx/certs:/etc/nginx/certs:ro" \
    nginx:1.27-alpine nginx -t -q || rollback "configuracao do nginx invalida"
if git diff --quiet "$LOCAL" HEAD -- nginx/nginx.conf; then
    docker exec erp-nginx nginx -s reload || rollback "reload do nginx"
    echo "nginx: reload"
else
    docker restart erp-nginx >/dev/null || rollback "restart do nginx"
    sleep 3
    echo "nginx: restart (nginx.conf mudou)"
fi

# 3) Conferencia final. Logo apos o reload o nginx pode responder 502 por
#    alguns segundos (workers novos ainda resolvendo o IP do app recriado):
#    tenta ate 6 vezes, com 5 s de intervalo, antes de reverter.
code=000
for i in 1 2 3 4 5 6; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$SITE" || true)
    [ "$code" = "200" ] && break
    echo "site: HTTP $code (tentativa $i/6)"
    sleep 5
done
echo "site: HTTP $code"
[ "$code" = "200" ] || rollback "site respondeu HTTP $code"

rm -f "$STATE/failed-commit"
echo "$REMOTE" > "$STATE/last-deployed"

# Guarda so as ultimas imagens de reversao
docker images --format '{{.Tag}}' "$APP_IMAGE" | grep '^antes-' | sort -r | tail -n +$((KEEP_IMAGES + 1)) \
    | while read -r t; do docker rmi "$APP_IMAGE:$t" >/dev/null 2>&1 || true; done || true

echo "=== Deploy concluido: $(git log --oneline -1)"
