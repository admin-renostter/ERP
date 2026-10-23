# ============================================
# DEPLOY NGINX FIX - Renostter ERP
# Execute este script no PowerShell como Admin
# ============================================

param(
    [string]$VPS_IP = "184.107.156.130",
    [string]$VPS_USER = "root"
)

Write-Host "
╔════════════════════════════════════════════╗
║   RENOSTTER ERP - NGINX Configuration      ║
║          Deploy Automático                 ║
╚════════════════════════════════════════════╝
" -ForegroundColor Cyan

Write-Host "VPS: $VPS_IP`n" -ForegroundColor Yellow

# Função para executar comando SSH
function Invoke-SSH {
    param([string]$Command)
    
    $process = Start-Process -FilePath "ssh" `
        -ArgumentList "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=nul", `
                      "$VPS_USER@$VPS_IP", $Command `
        -NoNewWindow -Wait -PassThru -RedirectStandardOutput "$env:TEMP\ssh_output.txt"
    
    Get-Content "$env:TEMP\ssh_output.txt" -Raw
    Remove-Item "$env:TEMP\ssh_output.txt" -Force -ErrorAction SilentlyContinue
}

try {
    Write-Host "1️⃣  Criando configuração NGINX corrigida..." -ForegroundColor Cyan
    
    $nginx_config = @'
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
'@
    
    # Salvar em arquivo temporário
    $temp_file = "$env:TEMP\default.conf"
    Set-Content -Path $temp_file -Value $nginx_config -Encoding UTF8
    
    # Copiar via SCP
    Write-Host "2️⃣  Fazendo upload da configuração via SCP..." -ForegroundColor Cyan
    $scp_result = & scp -o StrictHostKeyChecking=no -o UserKnownHostsFile=nul `
        $temp_file "${VPS_USER}@${VPS_IP}:/tmp/default.conf" 2>&1
    
    if ($LASTEXITCODE -eq 0) {
        Write-Host "   ✅ Upload OK" -ForegroundColor Green
    } else {
        Write-Host "   ❌ Erro no upload: $scp_result" -ForegroundColor Red
        exit 1
    }
    
    # Testar configuração
    Write-Host "3️⃣  Testando sintaxe NGINX..." -ForegroundColor Cyan
    $test_result = & ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=nul `
        "$VPS_USER@$VPS_IP" `
        "docker exec renostter-nginx nginx -t" 2>&1
    
    Write-Host "   Output: $test_result" -ForegroundColor Gray
    
    if ($test_result -match "successful|test passed") {
        Write-Host "   ✅ Sintaxe OK" -ForegroundColor Green
    } else {
        Write-Host "   ⚠️  Verifique o erro acima" -ForegroundColor Yellow
    }
    
    # Copiar arquivo final
    Write-Host "4️⃣  Instalando configuração no VPS..." -ForegroundColor Cyan
    $install_result = & ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=nul `
        "$VPS_USER@$VPS_IP" `
        "cp /tmp/default.conf /opt/renostter-erp/nginx/conf.d/default.conf && echo OK" 2>&1
    
    if ($install_result -match "OK") {
        Write-Host "   ✅ Arquivo instalado" -ForegroundColor Green
    } else {
        Write-Host "   ❌ Erro: $install_result" -ForegroundColor Red
        exit 1
    }
    
    # Recarregar NGINX
    Write-Host "5️⃣  Recarregando NGINX..." -ForegroundColor Cyan
    $reload_result = & ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=nul `
        "$VPS_USER@$VPS_IP" `
        "docker exec renostter-nginx nginx -s reload && echo RELOADED" 2>&1
    
    if ($reload_result -match "RELOADED") {
        Write-Host "   ✅ NGINX recarregado" -ForegroundColor Green
    } else {
        Write-Host "   ⚠️  Verifique: $reload_result" -ForegroundColor Yellow
    }
    
    # Aguardar
    Start-Sleep -Seconds 3
    
    # Testar resposta
    Write-Host "6️⃣  Testando resposta HTTP..." -ForegroundColor Cyan
    $http_result = & curl -s "http://$VPS_IP/" 2>&1
    
    if ($http_result -match "<!DOCTYPE|<html") {
        Write-Host "   ✅ HTML sendo servido!" -ForegroundColor Green
        Write-Host ""
        Write-Host "╔════════════════════════════════════════════╗" -ForegroundColor Green
        Write-Host "║          🎉 SUCESSO!                       ║" -ForegroundColor Green
        Write-Host "║                                            ║" -ForegroundColor Green
        Write-Host "║  Acesse: http://$VPS_IP" -ForegroundColor Green
        Write-Host "║                                            ║" -ForegroundColor Green
        Write-Host "║  Email: joaopaulo_pmartins@outlook.com    ║" -ForegroundColor Green
        Write-Host "║  Senha: Grazi@17                           ║" -ForegroundColor Green
        Write-Host "╚════════════════════════════════════════════╝" -ForegroundColor Green
    } else {
        Write-Host "   ⚠️  Resposta não é HTML:" -ForegroundColor Yellow
        Write-Host $http_result
    }
    
} catch {
    Write-Host "❌ Erro: $_" -ForegroundColor Red
    exit 1
}

Write-Host "`n✨ Deploy concluído!" -ForegroundColor Cyan
