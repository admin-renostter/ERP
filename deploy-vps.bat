@echo off
REM ============================================================
REM Script Batch: Deploy Primeiro Acesso com Troca de Senha
REM ============================================================

setlocal enabledelayedexpansion

cls
echo.
echo ╔════════════════════════════════════════════════════════════╗
echo ║   🚀 DEPLOY: Conectando ao VPS Renostter                  ║
echo ╚════════════════════════════════════════════════════════════╝
echo.

REM Configurações
set VPS_HOST=184.107.156.130
set VPS_USER=root
set VPS_PASSWORD=fAv6HvrSM6j7TeGJ
set VPS_PORT=22

REM Procurar plink (PuTTY)
set PLINK_PATH=
for %%p in ("C:\Program Files\PuTTY\plink.exe" "C:\Program Files (x86)\PuTTY\plink.exe") do (
    if exist %%p (
        set "PLINK_PATH=%%p"
        goto found_plink
    )
)

:found_plink
if "!PLINK_PATH!"=="" (
    echo ❌ ERRO: PuTTY (plink.exe) não encontrado!
    echo.
    echo 📥 Solução:
    echo    1. Baixe em: https://www.chiark.greenend.org.uk/~sgtatham/putty/latest.html
    echo    2. Instale em C:\Program Files\PuTTY\
    echo    3. Execute este arquivo novamente
    echo.
    pause
    exit /b 1
)

echo ✅ Localizado: !PLINK_PATH!
echo.

REM ============================================================
REM Testar conexão
REM ============================================================
echo 🔌 Testando conexão com VPS...
echo.

echo y | "!PLINK_PATH!" -batch -l !VPS_USER! -pw !VPS_PASSWORD! -P !VPS_PORT! !VPS_HOST! "whoami" > %temp%\test.txt 2>&1
if errorlevel 1 (
    echo ❌ ERRO: Não consegui conectar ao VPS!
    type %temp%\test.txt
    echo.
    pause
    exit /b 1
)

findstr /i "root" %temp%\test.txt > nul
if errorlevel 1 (
    echo ❌ ERRO: Autenticação falhou!
    type %temp%\test.txt
    echo.
    pause
    exit /b 1
)

echo ✅ Conexão OK!
echo.

REM ============================================================
REM Executar deploy
REM ============================================================
cls
echo.
echo ╔════════════════════════════════════════════════════════════╗
echo ║   📦 EXECUTANDO DEPLOY                                    ║
echo ╚════════════════════════════════════════════════════════════╝
echo.

(
    echo #!/bin/bash
    echo set -e
    echo.
    echo echo "════════════════════════════════════════════════════════════"
    echo echo "🚀 DEPLOY RENOSTTER - PRIMEIRO ACESSO COM TROCA DE SENHA"
    echo echo "════════════════════════════════════════════════════════════"
    echo echo ""
    echo.
    echo cd /home/erp/renostter-erp
    echo echo "📁 Diretório: /home/erp/renostter-erp"
    echo pwd
    echo echo ""
    echo.
    echo echo "🔄 Passo 1: Executando Migration SQL..."
    echo psql -U renostter -d renostter -f migrations/001-password-security.sql
    echo echo "✅ Migration concluída!"
    echo echo ""
    echo.
    echo echo "📦 Passo 2: Instalando dependências npm..."
    echo npm install
    echo echo "✅ Dependências instaladas!"
    echo echo ""
    echo.
    echo echo "🚀 Passo 3: Iniciando aplicação..."
    echo npm start
    echo echo ""
    echo echo "════════════════════════════════════════════════════════════"
    echo echo "✅ DEPLOY CONCLUÍDO!"
    echo echo "════════════════════════════════════════════════════════════"
) > %temp%\deploy.sh

echo 🔄 Enviando e executando comandos...
echo.

type %temp%\deploy.sh | "!PLINK_PATH!" -batch -l !VPS_USER! -pw !VPS_PASSWORD! -P !VPS_PORT! !VPS_HOST!

REM Limpeza
del %temp%\test.txt 2>nul
del %temp%\deploy.sh 2>nul

echo.
echo ════════════════════════════════════════════════════════════
echo ✅ PROCESSO FINALIZADO!
echo ════════════════════════════════════════════════════════════
echo.
echo 📝 Próximos Passos:
echo    1. Acesse o painel em: http://184.107.156.130:3000
echo    2. Crie um novo usuário no painel de admin
echo    3. Senha padrão: 12345678
echo    4. Ao primeiro login, o usuário será forçado a trocar a senha
echo.
pause
