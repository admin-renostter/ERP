# 🔧 GUIA RÁPIDO - Corrigir NGINX do Renostter ERP

## Problema
A página de login não está carregando. O NGINX está roteando todas as requisições para a API em vez de servir a interface web.

## Solução (3 passos)

### 1️⃣ SSH para o VPS
```bash
ssh root@184.107.156.130
```

### 2️⃣ Copiar a configuração NGINX corrigida
Execute este comando no VPS para criar a configuração corrigida:

```bash
cat > /opt/renostter-erp/nginx/conf.d/default.conf << 'NGINX_CONFIG'
# Renostter ERP - NGINX Configuration
# Serves static files from /opt/renostter-erp/portal and proxies API to Node.js backend

server {
    listen 80;
    listen [::]:80;
    server_name _;
    
    # Serve static files from portal directory
    root /opt/renostter-erp/portal;
    
    # Enable gzip compression
    gzip on;
    gzip_types text/plain text/css text/javascript application/json application/javascript;
    
    # Security headers
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-XSS-Protection "1; mode=block" always;
    
    # API routes - proxy to Node.js backend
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
    
    # Webhook routes - proxy to webhook service
    location ~ ^/webhooks/ {
        proxy_pass http://webhook:5000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
    
    # Static assets - cache for longer
    location ~ \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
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
    }
}
NGINX_CONFIG
```

### 3️⃣ Recarregar NGINX
```bash
docker exec renostter-nginx nginx -s reload
echo "✅ NGINX recarregado com sucesso!"
```

### 4️⃣ Testar
Abra no navegador:
```
http://184.107.156.130
```

## ✅ Esperado
Você deve ver a página de login do Renostter ERP.

---

## 🔍 Se ainda não funcionar

Verifique os logs:
```bash
docker logs renostter-nginx | tail -50
docker logs renostter-app | tail -50
```

Certifique-se que os containers estão rodando:
```bash
docker ps | grep -E "renostter|app|nginx"
```
