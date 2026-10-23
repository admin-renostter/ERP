# PowerShell Script para fazer deploy da configuração NGINX no VPS
# Executa no Windows - use: powershell -ExecutionPolicy Bypass -File DEPLOY-NGINX-FIX.ps1

$VPS_IP = "184.107.156.130"
$VPS_USER = "root"
$LOCAL_NGINX_CONF = ".\nginx\conf.d\default.conf"

Write-Host "🔧 Deploy da configuração NGINX - Renostter ERP" -ForegroundColor Cyan
Write-Host "VPS: $VPS_IP`n" -ForegroundColor Yellow

# 1. Verificar se arquivo existe
if (-not (Test-Path $LOCAL_NGINX_CONF)) {
    Write-Host "❌ Arquivo não encontrado: $LOCAL_NGINX_CONF" -ForegroundColor Red
    exit 1
}

# 2. Usar SCP para fazer upload
Write-Host "📤 Fazendo upload da configuração NGINX..."
try {
    # Tenta usar scp (OpenSSH)
    scp -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null `
        $LOCAL_NGINX_CONF "${VPS_USER}@${VPS_IP}:/opt/renostter-erp/nginx/conf.d/default.conf"
    
    Write-Host "✅ Upload concluído!" -ForegroundColor Green
    
    # 3. Recarregar NGINX via SSH
    Write-Host "`n🔄 Recarregando NGINX no VPS..." -ForegroundColor Cyan
    ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null `
        "${VPS_USER}@${VPS_IP}" "docker exec renostter-nginx nginx -s reload && echo '✅ NGINX recarregado com sucesso!'"
    
}
catch {
    Write-Host "❌ Erro ao fazer deploy: $_" -ForegroundColor Red
    exit 1
}

Write-Host "`n✨ Deploy concluído! Teste em: http://184.107.156.130" -ForegroundColor Green
