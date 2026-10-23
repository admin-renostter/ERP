#!/bin/bash
# Script para corrigir o NGINX remotamente
# Compatível com Windows (via WSL, Git Bash ou PowerShell)

set -e

VPS_IP="184.107.156.130"
VPS_USER="root"

echo "🔧 Renostter ERP - NGINX Configuration Fix"
echo "VPS: $VPS_IP"
echo ""

# Verificar se pode conectar
if ! timeout 3 bash -c "echo > /dev/tcp/$VPS_IP/22" 2>/dev/null; then
    echo "❌ Não é possível conectar ao VPS na porta 22"
    echo "   Você pode estar atrás de um firewall."
    echo ""
    echo "📋 Alternativa: Execute manualmente no seu VPS (via terminal/putty):"
    echo ""
    echo "   ssh root@$VPS_IP"
    echo ""
    echo "   Depois copie e execute o comando do arquivo FIX-NGINX-MANUAL.md"
    exit 1
fi

echo "✅ Conectividade OK"
echo ""
echo "📤 Fazendo deploy da configuração NGINX..."

# Enviar comando via SSH
ssh -o ConnectTimeout=5 -o StrictHostKeyChecking=no "${VPS_USER}@${VPS_IP}" << 'REMOTE_COMMANDS'

# Criar nova configuração
cat > /opt/renostter-erp/nginx/conf.d/default.conf << 'NGINX_CONFIG'
# Renostter ERP - NGINX Configuration
server {
    listen 80;
    listen [::]:80;
    server_name _;
    
    root /opt/renostter-erp/portal;
    
    gzip on;
    gzip_types text/plain text/css text/javascript application/json application/javascript;
    
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-XSS-Protection "1; mode=block" always;
    
    location ~ ^/api/ {
        proxy_pass http://app:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        proxy_connect_timeout 60s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
    }
    
    location ~ ^/webhooks/ {
        proxy_pass http://webhook:5000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
    
    location ~ \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
    }
    
    location ~ \.html$ {
        expires -1;
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }
    
    location / {
        try_files $uri $uri/ /index.html;
        expires -1;
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }
    
    location ~ /\. {
        deny all;
    }
}
NGINX_CONFIG

echo "✅ Configuração atualizada"

# Recarregar NGINX
docker exec renostter-nginx nginx -t && docker exec renostter-nginx nginx -s reload
echo "✅ NGINX recarregado com sucesso!"

REMOTE_COMMANDS

echo ""
echo "🎉 Deploy concluído!"
echo "   Acesse: http://184.107.156.130"

