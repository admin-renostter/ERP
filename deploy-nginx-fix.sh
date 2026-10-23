#!/bin/bash

# Script para fazer upload da configuração NGINX corrigida para o VPS
# Executa remotamente via Docker

REMOTE_HOST="184.107.156.130"
REMOTE_USER="root"

echo "📦 Preparando deploy da configuração NGINX..."

# 1. Ler configuração local
NGINX_CONF=$(cat ./nginx/conf.d/default.conf | base64 -w 0)

# 2. Ler arquivos do portal
echo "📁 Compactando arquivos do portal..."
tar -czf /tmp/portal.tar.gz portal/ 2>/dev/null
PORTAL_B64=$(cat /tmp/portal.tar.gz | base64 -w 0)

# 3. Criar script remoto que será executado
cat > /tmp/remote-deploy.sh << 'REMOTE_SCRIPT'
#!/bin/bash
NGINX_CONF_B64="$1"
PORTAL_B64="$2"

# Decodificar e copiar configuração NGINX
echo "$NGINX_CONF_B64" | base64 -d > /tmp/default.conf
cp /tmp/default.conf /opt/renostter-erp/nginx/conf.d/default.conf

# Decodificar e extrair portal
echo "$PORTAL_B64" | base64 -d > /tmp/portal.tar.gz
cd /opt/renostter-erp
tar -xzf /tmp/portal.tar.gz

# Recarregar NGINX no Docker
docker exec renostter-nginx nginx -t 2>/dev/null && docker exec renostter-nginx nginx -s reload

echo "✅ Deploy concluído!"
REMOTE_SCRIPT

chmod +x /tmp/remote-deploy.sh

# 3. Enviar para VPS (simulando, pois não temos SSH direto)
echo ""
echo "⚠️  Não é possível fazer SSH direto do cloud container."
echo "📋 Instruções para deploy manual:"
echo ""
echo "1. Copie o arquivo de configuração:"
cat ./nginx/conf.d/default.conf
echo ""
echo "2. No VPS (184.107.156.130), execute:"
echo "   sudo cp /caminho/do/default.conf /opt/renostter-erp/nginx/conf.d/default.conf"
echo "   docker restart renostter-nginx"
echo ""

