@echo off
REM ============================================
REM DEPLOY NGINX FIX - Renostter ERP
REM Execute this file by double-clicking
REM ============================================

setlocal enabledelayedexpansion

set VPS_IP=184.107.156.130
set VPS_USER=root

echo.
echo ╔════════════════════════════════════════════╗
echo ║   RENOSTTER ERP - NGINX Configuration      ║
echo ║          Deploy Automático                 ║
echo ╚════════════════════════════════════════════╝
echo.
echo VPS: %VPS_IP%
echo.

REM Check if SSH is available
where ssh >nul 2>&1
if %errorlevel% neq 0 (
    echo ❌ SSH nao encontrado no PATH
    echo.
    echo Instalacao necessaria:
    echo - Git Bash (includes SSH)
    echo - OpenSSH (Windows 10+)
    echo.
    pause
    exit /b 1
)

echo 1️⃣  Testando conectividade...
ssh -o ConnectTimeout=5 %VPS_USER%@%VPS_IP% "echo OK" >nul 2>&1

if %errorlevel% neq 0 (
    echo ❌ Nao conseguiu conectar ao VPS
    echo.
    echo Abra manualmente:
    echo - Putty ou Terminal
    echo - Conecte: ssh root@184.107.156.130
    echo - Cole o comando do arquivo MANUAL
    echo.
    pause
    exit /b 1
)

echo ✅ Conectado!
echo.
echo 2️⃣  Criando configuracao NGINX...

REM Create temporary config file
(
echo # Renostter ERP - NGINX Configuration
echo server {
echo     listen 80;
echo     listen [::]:80;
echo     server_name _;
echo     root /opt/renostter-erp/portal;
echo     gzip on;
echo     gzip_types text/plain text/css text/javascript application/json application/javascript;
echo     add_header X-Frame-Options "SAMEORIGIN" always;
echo     add_header X-Content-Type-Options "nosniff" always;
echo     add_header X-XSS-Protection "1; mode=block" always;
echo     location ~ ^/api/ {
echo         proxy_pass http://app:3000;
echo         proxy_http_version 1.1;
echo         proxy_set_header Upgrade $http_upgrade;
echo         proxy_set_header Connection 'upgrade';
echo         proxy_set_header Host $host;
echo         proxy_set_header X-Real-IP $remote_addr;
echo         proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
echo         proxy_set_header X-Forwarded-Proto $scheme;
echo         proxy_cache_bypass $http_upgrade;
echo         proxy_connect_timeout 60s;
echo         proxy_send_timeout 60s;
echo         proxy_read_timeout 60s;
echo     }
echo     location ~ ^/webhooks/ {
echo         proxy_pass http://webhook:5000;
echo         proxy_set_header Host $host;
echo         proxy_set_header X-Real-IP $remote_addr;
echo         proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
echo     }
echo     location ~ \.(js^|css^|png^|jpg^|jpeg^|gif^|ico^|svg^|woff^|woff2^|ttf^|eot)$ {
echo         expires 30d;
echo         add_header Cache-Control "public, immutable";
echo     }
echo     location ~ \.html$ {
echo         expires -1;
echo         add_header Cache-Control "no-cache, no-store, must-revalidate";
echo     }
echo     location / {
echo         try_files $uri $uri/ /index.html;
echo         expires -1;
echo         add_header Cache-Control "no-cache, no-store, must-revalidate";
echo     }
echo     location ~ /\. {
echo         deny all;
echo     }
echo }
) > "%temp%\default.conf"

echo ✅ Configuracao criada
echo.
echo 3️⃣  Fazendo upload via SCP...

scp -o StrictHostKeyChecking=no -o UserKnownHostsFile=nul "%temp%\default.conf" "%VPS_USER%@%VPS_IP%:/tmp/default.conf" >nul 2>&1

if %errorlevel% neq 0 (
    echo ❌ Erro no upload SCP
    pause
    exit /b 1
)

echo ✅ Upload OK
echo.
echo 4️⃣  Testando sintaxe e recarregando...

ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=nul %VPS_USER%@%VPS_IP% "cp /tmp/default.conf /opt/renostter-erp/nginx/conf.d/default.conf && docker exec renostter-nginx nginx -t && docker exec renostter-nginx nginx -s reload" >nul 2>&1

if %errorlevel% neq 0 (
    echo ❌ Erro ao recarregar NGINX
    echo.
    echo Verifique os logs:
    echo ssh root@184.107.156.130 "docker logs renostter-nginx"
    pause
    exit /b 1
)

echo ✅ NGINX recarregado
echo.
echo Aguardando 3 segundos...
timeout /t 3 /nobreak >nul

echo.
echo 5️⃣  Testando resposta HTTP...

ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=nul %VPS_USER%@%VPS_IP% "curl -s http://localhost/ | head -10" > "%temp%\response.txt"

findstr /r "DOCTYPE html" "%temp%\response.txt" >nul

if %errorlevel% equ 0 (
    echo ✅ HTML sendo servido!
    echo.
    echo ╔════════════════════════════════════════════╗
    echo ║          ^!^!^! SUCESSO ^!^!^!                    ║
    echo ║                                            ║
    echo ║  Acesse: http://184.107.156.130            ║
    echo ║                                            ║
    echo ║  Email: joaopaulo_pmartins@outlook.com    ║
    echo ║  Senha: Grazi@17                           ║
    echo ╚════════════════════════════════════════════╝
) else (
    echo ⚠️  Resposta nao eh HTML
    echo.
    echo Verifique manualmente:
    echo http://184.107.156.130
)

echo.
pause
