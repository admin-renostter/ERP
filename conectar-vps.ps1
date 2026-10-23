# ============================================================
# SCRIPT: Conectar ao VPS Renostter e Executar Deploy
# ============================================================

$VPS_HOST = "184.107.156.130"
$VPS_USER = "root"
$VPS_PASSWORD = "fAv6HvrSM6j7TeGJ"
$VPS_PORT = 22

# Cores
$Green = [ConsoleColor]::Green
$Yellow = [ConsoleColor]::Yellow
$Cyan = [ConsoleColor]::Cyan
$Red = [ConsoleColor]::Red

Write-Host ""
Write-Host "╔════════════════════════════════════════════════════════════╗" -ForegroundColor $Cyan
Write-Host "║   🚀 DEPLOY: Conectando ao VPS Renostter                  ║" -ForegroundColor $Cyan
Write-Host "╚════════════════════════════════════════════════════════════╝" -ForegroundColor $Cyan
Write-Host ""

# Tentar encontrar plink (PuTTY)
$PlinkPath = @(
    "C:\Program Files\PuTTY\plink.exe",
    "C:\Program Files (x86)\PuTTY\plink.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $PlinkPath) {
    # Tentar achar no PATH
    try {
        $PlinkPath = & where.exe plink.exe 2>$null
    } catch {
        $PlinkPath = $null
    }
}

if (-not $PlinkPath) {
    Write-Host "❌ ERRO: PuTTY (plink.exe) não encontrado!" -ForegroundColor $Red
    Write-Host ""
    Write-Host "📥 Solução:" -ForegroundColor $Yellow
    Write-Host "   1. Baixe PuTTY em: https://www.chiark.greenend.org.uk/~sgtatham/putty/latest.html" -ForegroundColor $Cyan
    Write-Host "   2. Instale em C:\Program Files\PuTTY\" -ForegroundColor $Cyan
    Write-Host "   3. Execute este script novamente" -ForegroundColor $Cyan
    Write-Host ""
    Read-Host "Pressione ENTER para sair"
    exit 1
}

Write-Host "✅ Localizado: $PlinkPath" -ForegroundColor $Green
Write-Host ""

# ============================================================
# Testar conexão
# ============================================================
Write-Host "🔌 Testando conexão com VPS..." -ForegroundColor $Cyan

try {
    $TestOutput = & cmd /c "echo y | `"$PlinkPath`" -batch -l $VPS_USER -pw $VPS_PASSWORD -P $VPS_PORT $VPS_HOST `"whoami`"" 2>&1

    if ($TestOutput -match "root|root" -or $LASTEXITCODE -eq 0) {
        Write-Host "✅ Conexão OK!" -ForegroundColor $Green
    } else {
        throw "Falha na autenticação"
    }
} catch {
    Write-Host "❌ Não consegui conectar ao VPS!" -ForegroundColor $Red
    Write-Host "Erro: $_" -ForegroundColor $Yellow
    Read-Host "Pressione ENTER para sair"
    exit 1
}

Write-Host ""
Write-Host "╔════════════════════════════════════════════════════════════╗" -ForegroundColor $Cyan
Write-Host "║   📦 EXECUTANDO DEPLOY                                    ║" -ForegroundColor $Cyan
Write-Host "╚════════════════════════════════════════════════════════════╝" -ForegroundColor $Cyan
Write-Host ""

# ============================================================
# Executar comandos no VPS
# ============================================================
$DeployCommands = @"
#!/bin/bash
set -e

echo "════════════════════════════════════════════════════════════"
echo "🚀 DEPLOY RENOSTTER - PRIMEIRO ACESSO COM TROCA DE SENHA"
echo "════════════════════════════════════════════════════════════"
echo ""

# Entrar no diretório
cd /home/erp/renostter-erp
echo "📁 Diretório: /home/erp/renostter-erp"
pwd
echo ""

# Executar migration SQL
echo "🔄 Passo 1: Executando Migration SQL..."
psql -U renostter -d renostter -f migrations/001-password-security.sql
echo "✅ Migration concluída!"
echo ""

# Instalar dependências
echo "📦 Passo 2: Instalando dependências npm..."
npm install
echo "✅ Dependências instaladas!"
echo ""

# Iniciar aplicação
echo "🚀 Passo 3: Iniciando aplicação..."
npm start &
SERVER_PID=\$!
sleep 5

echo ""
echo "════════════════════════════════════════════════════════════"
echo "✅ DEPLOY CONCLUÍDO!"
echo "════════════════════════════════════════════════════════════"
echo ""
echo "🌐 Servidor rodando em: http://184.107.156.130:3000"
echo "🧪 Teste com: curl http://184.107.156.130:3000/health"
echo ""

wait \$SERVER_PID
"@

# Salvar script em arquivo temporário
$ScriptFile = "$env:TEMP\deploy.sh"
$DeployCommands | Out-File -FilePath $ScriptFile -Encoding UTF8 -NoNewline

Write-Host "🔄 Enviando e executando comandos..." -ForegroundColor $Yellow
Write-Host ""

# Executar via plink
& cmd /c "type `"$ScriptFile`" | `"$PlinkPath`" -batch -l $VPS_USER -pw $VPS_PASSWORD -P $VPS_PORT $VPS_HOST 2>&1"

Write-Host ""
Write-Host "════════════════════════════════════════════════════════════" -ForegroundColor $Cyan
Write-Host "✅ PROCESSO FINALIZADO!" -ForegroundColor $Green
Write-Host "════════════════════════════════════════════════════════════" -ForegroundColor $Cyan
Write-Host ""
Write-Host "📝 Próximos Passos:" -ForegroundColor $Yellow
Write-Host "   1. Acesse o painel em: http://184.107.156.130:3000" -ForegroundColor $Cyan
Write-Host "   2. Crie um novo usuário no painel de admin" -ForegroundColor $Cyan
Write-Host "   3. Senha padrão: 12345678" -ForegroundColor $Cyan
Write-Host "   4. Ao primeiro login, o usuário será forçado a trocar a senha" -ForegroundColor $Cyan
Write-Host ""

Read-Host "Pressione ENTER para sair"
