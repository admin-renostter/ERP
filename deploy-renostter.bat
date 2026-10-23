@echo off
REM Renostter ERP - Deployment Automático via SSH

setlocal enabledelayedexpansion

echo.
echo RENOSTTER ERP - DEPLOYMENT AUTOMATIZADO
echo.

set SSH_KEY=%USERPROFILE%\.ssh\renostter_erp_deploy

if not exist "!SSH_KEY!" (
    echo Erro: Chave SSH nao encontrada
    echo Procurado em: !SSH_KEY!
    pause
    exit /b 1
)

echo Conectando na VPS (184.167.156.130)...
echo.

ssh -i "!SSH_KEY!" root@184.167.156.130 << 'EOFSH'
#!/bin/bash
set -e

echo "Criando estrutura de diretorios..."
mkdir -p /opt
cd /opt

echo "Removendo deployment antigo..."
rm -rf renostter-erp 2>/dev/null || true

echo "Clonando repositorio..."
git clone https://github.com/admin-renostter/ERP.git renostter-erp
cd renostter-erp

echo "Atualizando repositorio..."
git pull origin main

echo "Criando .env..."
cat > .env << EOF
NODE_ENV=production
DATABASE_URL=postgresql://renostter:senha123@erp-postgres:5432/erp_db
REDIS_URL=redis://erp-redis:6379
LOG_LEVEL=info
API_PORT=3000
EOF

echo "Iniciando Docker Compose..."
docker-compose down 2>/dev/null || true
docker-compose up -d

echo ""
echo "Aguardando inicializacao (30 segundos)..."
for i in {1..30}; do
    echo -ne "\rTempo: ${i}s"
    sleep 1
done
echo ""
echo ""

echo "Verificando status..."
docker ps | grep erp-

echo ""
echo "✅ DEPLOYMENT CONCLUIDO COM SUCESSO!"
echo ""
echo "Acesso:"
echo "  HTTP:  http://184.167.156.130"
echo "  HTTPS: https://erp.renostter.com"
echo "  Health: http://localhost:3000/health"
echo ""

EOFSH

if %ERRORLEVEL% EQU 0 (
    echo.
    echo ===================================================
    echo SUCESSO! Sistema deployado na VPS
    echo ===================================================
    echo.
    echo Acesse em: https://184.167.156.130
    echo.
) else (
    echo.
    echo Erro durante o deployment
    echo.
)

pause
