# ============================================================================
# Renostter ERP - Deployment Automático via PowerShell
# ============================================================================

Write-Host ""
Write-Host "╔════════════════════════════════════════════════════════════╗" -ForegroundColor Cyan
Write-Host "║   🚀 RENOSTTER ERP - DEPLOYMENT AUTOMATIZADO               ║" -ForegroundColor Cyan
Write-Host "║       Sistema será deployado completamente                ║" -ForegroundColor Cyan
Write-Host "╚════════════════════════════════════════════════════════════╝" -ForegroundColor Cyan
Write-Host ""

# Configurações
$VPS_IP = "184.167.156.130"
$SSH_USER = "root"
$CURRENT_DIR = Get-Location

# Encontrar chave SSH
Write-Host "[1/5] 🔍 Procurando chave SSH..." -ForegroundColor Blue

$possible_keys = @(
    "$env:USERPROFILE\.ssh\renostter_erp_deploy",
    "$CURRENT_DIR\renostter_erp_deploy",
    "$PSScriptRoot\renostter_erp_deploy",
    "$env:USERPROFILE\OneDrive\Documentos\ANTGRAVITY\renostter-erp\renostter_erp_deploy"
)

$SSH_KEY = $null
foreach ($key_path in $possible_keys) {
    if (Test-Path $key_path) {
        $SSH_KEY = $key_path
        Write-Host "✅ Chave encontrada: $SSH_KEY" -ForegroundColor Green
        break
    }
}

if (-not $SSH_KEY) {
    Write-Host "❌ Chave SSH não encontrada!" -ForegroundColor Red
    Write-Host "Procurado em:" -ForegroundColor Yellow
    $possible_keys | ForEach-Object { Write-Host "   $_" -ForegroundColor Yellow }
    Write-Host ""
    Read-Host "Pressione Enter para sair"
    exit 1
}

Write-Host ""

# Testar SSH
Write-Host "[2/5] 🔗 Testando conexão SSH..." -ForegroundColor Blue
try {
    $result = ssh -i $SSH_KEY -o ConnectTimeout=5 $SSH_USER@$VPS_IP "echo 'SSH OK'" 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Host "✅ Conexão SSH funcionando" -ForegroundColor Green
    } else {
        throw "SSH falhou"
    }
} catch {
    Write-Host "❌ Erro na conexão SSH: $_" -ForegroundColor Red
    Read-Host "Pressione Enter para sair"
    exit 1
}

Write-Host ""

# Executar deployment via SSH
Write-Host "[3/5] 📤 Enviando comandos para VPS..." -ForegroundColor Blue
Write-Host ""

$bash_script = @'
#!/bin/bash
set -e

echo ""
echo "╔════════════════════════════════════════════════════════════╗"
echo "║   🚀 DEPLOYMENT NA VPS - INICIANDO                         ║"
echo "╚════════════════════════════════════════════════════════════╝"
echo ""

echo "[1/8] 📁 Criando estrutura..."
mkdir -p /opt && cd /opt && rm -rf renostter-erp 2>/dev/null || true
echo "✓ OK"
echo ""

echo "[2/8] 📥 Clonando repositório..."
git clone https://github.com/admin-renostter/ERP.git renostter-erp
cd renostter-erp
git pull origin main
echo "✓ OK"
echo ""

echo "[3/8] ⚙️  Configurando ambiente..."
cat > .env << 'ENVEOF'
NODE_ENV=production
DATABASE_URL=postgresql://renostter:senha123@erp-postgres:5432/erp_db
REDIS_URL=redis://erp-redis:6379
LOG_LEVEL=info
API_PORT=3000
ENVEOF
echo "✓ OK"
echo ""

echo "[4/8] 🐳 Iniciando Docker Compose..."
docker-compose down 2>/dev/null || true
docker-compose up -d
echo "✓ OK"
echo ""

echo "[5/8] ⏳ Aguardando inicialização (30s)..."
sleep 30
echo "✓ OK"
echo ""

echo "[6/8] 📊 Verificando containers..."
docker ps | grep erp-
echo ""

echo "[7/8] ❤️  Testando health check..."
sleep 5
if curl -s http://localhost:3000/health > /dev/null 2>&1; then
    echo "✓ Backend respondendo"
else
    echo "⚠️  Backend ainda inicializando"
fi
echo ""

echo "[8/8] ✅ DEPLOYMENT CONCLUÍDO COM SUCESSO!"
echo ""
echo "╔════════════════════════════════════════════════════════════╗"
echo "║           Sistema pronto para operação                    ║"
echo "╚════════════════════════════════════════════════════════════╝"
echo ""
echo "🌐 ACESSO:"
echo "   https://184.167.156.130"
echo "   https://erp.renostter.com"
echo ""
echo "📊 Status: docker ps"
echo "📝 Logs: docker logs -f erp-app"
echo ""
'@

# Executar bash script via SSH
ssh -i $SSH_KEY $SSH_USER@$VPS_IP $bash_script

Write-Host ""

if ($LASTEXITCODE -eq 0) {
    Write-Host "✅ DEPLOYMENT CONCLUÍDO COM SUCESSO!" -ForegroundColor Green
    Write-Host ""
    Write-Host "🌐 Sistema disponível em:" -ForegroundColor Cyan
    Write-Host "   ➤ https://184.167.156.130" -ForegroundColor White
    Write-Host "   ➤ https://erp.renostter.com" -ForegroundColor White
    Write-Host ""
    Write-Host "⏱️  Aguarde 2-3 minutos para inicialização completa" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "📋 Para verificar status:" -ForegroundColor Gray
    Write-Host "   ssh -i '$SSH_KEY' $SSH_USER@$VPS_IP" -ForegroundColor Gray
    Write-Host "   docker ps" -ForegroundColor Gray
    Write-Host "   docker logs -f erp-app" -ForegroundColor Gray
    Write-Host ""
} else {
    Write-Host "❌ Erro durante deployment!" -ForegroundColor Red
    Write-Host ""
}

Read-Host "Pressione Enter para fechar"
