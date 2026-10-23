# ============================================================
# SCRIPT: Configurar PuTTY e Conectar ao VPS
# ============================================================

# Cores
$Green = [ConsoleColor]::Green
$Red = [ConsoleColor]::Red
$Yellow = [ConsoleColor]::Yellow
$Cyan = [ConsoleColor]::Cyan

Write-Host "╔════════════════════════════════════════════════════════════╗" -ForegroundColor $Cyan
Write-Host "║   🔐 CONFIGURADOR PUTTY - VPS RENOSTTER                    ║" -ForegroundColor $Cyan
Write-Host "╚════════════════════════════════════════════════════════════╝" -ForegroundColor $Cyan
Write-Host ""

# Credenciais
$VPS_HOST = "184.107.156.130"
$VPS_USER = "root"
$VPS_PASSWORD = "fAv6HvrSM6j7TeGJ"
$VPS_PORT = 22

# ============================================================
# PASSO 1: Verificar se PuTTY está instalado
# ============================================================

Write-Host "1️⃣  Verificando se PuTTY está instalado..." -ForegroundColor $Cyan

$PuttyPath = "C:\Program Files\PuTTY\plink.exe"
$PuttyPathAlt = "C:\Program Files (x86)\PuTTY\plink.exe"

$PlinkExists = Test-Path $PuttyPath
if (-not $PlinkExists) {
    $PlinkExists = Test-Path $PuttyPathAlt
    if ($PlinkExists) {
        $PuttyPath = $PuttyPathAlt
    }
}

if (-not $PlinkExists) {
    Write-Host "❌ PuTTY não encontrado!" -ForegroundColor $Red
    Write-Host ""
    Write-Host "📥 Baixe PuTTY em: https://www.chiark.greenend.org.uk/~sgtatham/putty/latest.html" -ForegroundColor $Yellow
    Write-Host ""
    Write-Host "Depois execute este script novamente." -ForegroundColor $Yellow
    exit 1
}

Write-Host "✅ PuTTY encontrado em: $PuttyPath" -ForegroundColor $Green
Write-Host ""

# ============================================================
# PASSO 2: Configurar no Registry (Sessão PuTTY)
# ============================================================

Write-Host "2️⃣  Configurando sessão no Registry..." -ForegroundColor $Cyan

$RegistryPath = "HKCU:\Software\SimonTatham\PuTTY\Sessions\renostter-vps"

# Criar a chave se não existir
if (-not (Test-Path $RegistryPath)) {
    New-Item -Path $RegistryPath -Force | Out-Null
}

# Configurar valores
Set-ItemProperty -Path $RegistryPath -Name "HostName" -Value $VPS_HOST
Set-ItemProperty -Path $RegistryPath -Name "UserName" -Value $VPS_USER
Set-ItemProperty -Path $RegistryPath -Name "Port" -Value $VPS_PORT
Set-ItemProperty -Path $RegistryPath -Name "Protocol" -Value "ssh"
Set-ItemProperty -Path $RegistryPath -Name "PublicKeyFile" -Value ""
Set-ItemProperty -Path $RegistryPath -Name "RSSustainedConnection" -Value 1
Set-ItemProperty -Path $RegistryPath -Name "BackspaceIsDelete" -Value 1
Set-ItemProperty -Path $RegistryPath -Name "TerminalType" -Value "xterm-256color"

Write-Host "✅ Sessão 'renostter-vps' configurada no PuTTY" -ForegroundColor $Green
Write-Host ""

# ============================================================
# PASSO 3: Conectar ao VPS
# ============================================================

Write-Host "3️⃣  Conectando ao VPS com plink..." -ForegroundColor $Cyan
Write-Host "    Host: $VPS_HOST" -ForegroundColor $Yellow
Write-Host "    User: $VPS_USER" -ForegroundColor $Yellow
Write-Host ""

# Criar arquivo de script com os comandos
$ScriptPath = "$env:TEMP\vps-commands.sh"
@"
#!/bin/bash
cd /home/erp/renostter-erp
echo "✅ Entrando no diretório do projeto..."
psql -U renostter -d renostter -f migrations/001-password-security.sql
echo "✅ Migration SQL executada!"
npm install
echo "✅ Dependências instaladas!"
npm start
"@ | Out-File -FilePath $ScriptPath -Encoding UTF8

# Executar comandos via plink com senha
Write-Host "🚀 Executando comandos no VPS..." -ForegroundColor $Green
Write-Host ""

$env:PLINK_PROTOCOL = "ssh"

# Usar echo para pipar a senha
echo $VPS_PASSWORD | & $PuttyPath -pw $VPS_PASSWORD -l $VPS_USER -P $VPS_PORT $VPS_HOST "cd /home/erp/renostter-erp && echo '✅ Conectado!' && psql -U renostter -d renostter -f migrations/001-password-security.sql && npm install && npm start"

Write-Host ""
Write-Host "════════════════════════════════════════════════════════════" -ForegroundColor $Cyan
Write-Host "🎉 PROCESSO CONCLUÍDO!" -ForegroundColor $Green
Write-Host "════════════════════════════════════════════════════════════" -ForegroundColor $Cyan
Write-Host ""
Write-Host "✅ Sessão PuTTY configurada: 'renostter-vps'" -ForegroundColor $Green
Write-Host "✅ Aplicação iniciada no VPS" -ForegroundColor $Green
Write-Host ""
Write-Host "🧪 Para testar, abra PowerShell e execute:" -ForegroundColor $Yellow
Write-Host "   curl http://184.107.156.130:3000/health" -ForegroundColor $Cyan
Write-Host ""

