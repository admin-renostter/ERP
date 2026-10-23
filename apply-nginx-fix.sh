#!/bin/bash

echo "🔧 Aplicando NGINX Fix ao VPS..."
echo "Conectando a: root@184.107.156.130"

ssh -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new root@184.107.156.130 << 'SSHCMD'

# Aplicar configuração NGINX
cat > /opt/renostter-erp/nginx/conf.d/default.conf << 'NGINX_CONFIG'
# Renostter ERP - NGINX Configuration
# Serves static files from /opt/renostter-erp/portal and proxies API to Node.js backend

upstream app {
    server app:3000;
}

upstream webhook {
    server webhook:5000;
}

# Rate limiting zones
limit_req_zone $binary_remote_addr zone=general:10m rate=10r/s;
limit_req_zone $binary_remote_addr zone=api:10m rate=30r/s;

server {
    listen 80;
    listen [::]:80;
    server_name _;
    
    # Serve static files from portal directory
    root /opt/renostter-erp/portal;
    
    # Enable gzip compression
    gzip on;
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 6;
    gzip_types text/plain text/css text/xml text/javascript application/json application/javascript application/xml+rss application/rss+xml;
    gzip_disable "msie6";
    
    # Security headers
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-XSS-Protection "1; mode=block" always;
    add_header Referrer-Policy "no-referrer-when-downgrade" always;
    add_header Permissions-Policy "geolocation=(), microphone=(), camera=()" always;
    
    # CORS headers
    add_header Access-Control-Allow-Origin "*" always;
    add_header Access-Control-Allow-Methods "GET, POST, PUT, DELETE, OPTIONS" always;
    add_header Access-Control-Allow-Headers "DNT, User-Agent, X-Requested-With, If-Modified-Since, Cache-Control, Content-Type, Range, Authorization" always;
    
    # Client max upload size
    client_max_body_size 50M;
    
    # Proxy buffering
    proxy_buffering on;
    proxy_buffer_size 4k;
    proxy_buffers 8 4k;
    proxy_busy_buffers_size 8k;
    
    # API routes - proxy to Node.js backend
    location ~ ^/api/ {
        limit_req zone=api burst=10 nodelay;
        
        proxy_pass http://app;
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
    
    # Health check endpoint
    location = /health {
        access_log off;
        proxy_pass http://app;
        proxy_set_header Host $host;
    }
    
    # Webhook routes - proxy to webhook service
    location ~ ^/webhooks/ {
        limit_req zone=general burst=5 nodelay;
        
        proxy_pass http://webhook;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
    
    # Static assets - cache for longer
    location ~ \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
        access_log off;
    }
    
    # HTML files - no cache (for SPA routing)
    location ~ \.html$ {
        expires -1;
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }
    
    # SPA fallback - all unmatched routes go to index.html
    location / {
        try_files $uri $uri/ /index.html;
        expires -1;
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }
    
    # Deny access to sensitive files
    location ~ /\. {
        deny all;
        access_log off;
    }
}
NGINX_CONFIG

echo "✅ Configuração NGINX atualizada"

# Verificar sintaxe
echo "🔍 Verificando sintaxe..."
docker exec renostter-nginx nginx -t

# Recarregar NGINX
echo "🔄 Recarregando NGINX..."
docker exec renostter-nginx nginx -s reload
echo "✅ NGINX recarregado com sucesso"

# Testar resposta
echo "🧪 Testando resposta..."
sleep 2
RESPONSE=$(curl -s -w "\n%{http_code}" http://localhost/)
HTTP_CODE=$(echo "$RESPONSE" | tail -1)
HTML=$(echo "$RESPONSE" | head -1)

if [[ "$HTTP_CODE" == "200" ]]; then
    echo "✅ Status HTTP: 200 OK"
    if [[ "$HTML" == *"html"* ]] || [[ "$HTML" == *"<!DOCTYPE"* ]]; then
        echo "✅ Retorna HTML (não JSON)"
    else
        echo "⚠️  Resposta não parece ser HTML completo"
    fi
else
    echo "❌ Status HTTP: $HTTP_CODE"
fi

echo "✅ NGINX Fix aplicado com sucesso!"

SSHCMD

echo "✅ Execução completa!"
