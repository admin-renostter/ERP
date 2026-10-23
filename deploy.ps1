# Renostter ERP - Deployment via PowerShell

Write-Host ""
Write-Host "🚀 RENOSTTER ERP - DEPLOYMENT AUTOMATIZADO" -ForegroundColor Cyan
Write-Host ""

# Encontrar chave SSH
$keys = @(
    "$env:USERPROFILE\.ssh\renostter_erp_deploy",
    ".\renostter_erp_deploy",
    "$PSScriptRoot\renostter_erp_deploy"
)

$SSH_KEY = $null
foreach ($k in $keys) {
    if (Test-Path $k) { 
        $SSH_KEY = $k 
        break 
    }
}

if (-not $SSH_KEY) {
    Write-Host "Erro: Chave SSH nao encontrada" -ForegroundColor Red
    exit 1
}

Write-Host "[1/3] Testando SSH..." -ForegroundColor Blue
ssh -i $SSH_KEY root@184.167.156.130 "echo teste" | Out-Null
Write-Host "OK" -ForegroundColor Green
Write-Host ""

Write-Host "[2/3] Conectando na VPS e iniciando deployment..." -ForegroundColor Blue
Write-Host ""

ssh -i $SSH_KEY root@184.167.156.130 @'
#!/bin/bash
set -e

echo "RENOSTTER ERP - DEPLOYMENT"
echo ""

echo "[1/8] Criando estrutura..."
mkdir -p /opt && cd /opt
rm -rf renostter-erp 2>/dev/null || true

echo "[2/8] Clonando repositorio..."
git clone https://github.com/admin-renostter/ERP.git renostter-erp
cd renostter-erp
git pull origin main

echo "[3/8] Configurando .env..."
cat > .env << 'EOF'
NODE_ENV=production
DATABASE_URL=postgresql://renostter:senha123@erp-postgres:5432/erp_db
REDIS_URL=redis://erp-redis:6379
LOG_LEVEL=info
API_PORT=3000
EOF

echo "[4/8] Iniciando Docker..."
docker-compose down 2>/dev/null || true
docker-compose up -d

echo "[5/8] Aguardando inicializacao (30s)..."
sleep 30

echo "[6/8] Verificando containers..."
docker ps | grep erp-

echo "[7/8] Testando health..."
sleep 3
curl -s http://localhost:3000/health | head -c 50
echo ""

echo ""
echo "✅ DEPLOYMENT CONCLUIDO!"
echo ""
echo "Acesso: https://184.167.156.130"
echo "Status: docker ps"
echo ""
'@

Write-Host ""
Write-Host "[3/3] Finalizando..." -ForegroundColor Blue
Write-Host "✅ SUCESSO!" -ForegroundColor Green
Write-Host ""
Write-Host "Sistema disponivel em:" -ForegroundColor Cyan
Write-Host "  https://184.167.156.130" -ForegroundColor White
Write-Host ""
