' ============================================================
' Script: Deploy Primeiro Acesso com Troca de Senha
' Tipo: VBScript (menos bloqueado pelo Windows)
' ============================================================

Set objShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

' Configurações
vpsHost = "184.107.156.130"
vpsUser = "root"
vpsPassword = "fAv6HvrSM6j7TeGJ"
vpsPort = "22"

' Procurar plink
plinkPath = ""
possiblePaths = Array( _
    "C:\Program Files\PuTTY\plink.exe", _
    "C:\Program Files (x86)\PuTTY\plink.exe" _
)

For Each path In possiblePaths
    If fso.FileExists(path) Then
        plinkPath = path
        Exit For
    End If
Next

If plinkPath = "" Then
    MsgBox "❌ ERRO: PuTTY (plink.exe) não encontrado!" & vbCrLf & vbCrLf & _
           "Instale PuTTY em: C:\Program Files\PuTTY\" & vbCrLf & vbCrLf & _
           "Baixe em: https://www.chiark.greenend.org.uk/~sgtatham/putty/latest.html", _
           vbCritical, "Deploy VPS - ERRO"
    WScript.Quit 1
End If

' Criar script bash
tempDir = objShell.ExpandEnvironmentStrings("%TEMP%")
scriptPath = tempDir & "\deploy.sh"
batchPath = tempDir & "\deploy.bat"

' Conteúdo do script bash
bashScript = "#!/bin/bash" & vbCrLf & _
    "set -e" & vbCrLf & _
    "" & vbCrLf & _
    "echo '════════════════════════════════════════════════════════════'" & vbCrLf & _
    "echo '🚀 DEPLOY RENOSTTER - PRIMEIRO ACESSO COM TROCA DE SENHA'" & vbCrLf & _
    "echo '════════════════════════════════════════════════════════════'" & vbCrLf & _
    "echo ''" & vbCrLf & _
    "" & vbCrLf & _
    "cd /home/erp/renostter-erp" & vbCrLf & _
    "echo '📁 Diretório: /home/erp/renostter-erp'" & vbCrLf & _
    "pwd" & vbCrLf & _
    "echo ''" & vbCrLf & _
    "" & vbCrLf & _
    "echo '🔄 Passo 1: Executando Migration SQL...'" & vbCrLf & _
    "psql -U renostter -d renostter -f migrations/001-password-security.sql" & vbCrLf & _
    "echo '✅ Migration concluída!'" & vbCrLf & _
    "echo ''" & vbCrLf & _
    "" & vbCrLf & _
    "echo '📦 Passo 2: Instalando dependências npm...'" & vbCrLf & _
    "npm install" & vbCrLf & _
    "echo '✅ Dependências instaladas!'" & vbCrLf & _
    "echo ''" & vbCrLf & _
    "" & vbCrLf & _
    "echo '🚀 Passo 3: Iniciando aplicação...'" & vbCrLf & _
    "npm start" & vbCrLf & _
    "echo ''" & vbCrLf & _
    "echo '════════════════════════════════════════════════════════════'" & vbCrLf & _
    "echo '✅ DEPLOY CONCLUÍDO!'" & vbCrLf & _
    "echo '════════════════════════════════════════════════════════════'"

' Salvar script bash
Set file = fso.CreateTextFile(scriptPath, True)
file.WriteLine bashScript
file.Close

' Criar arquivo batch que executa plink
batchContent = "@echo off" & vbCrLf & _
    "cls" & vbCrLf & _
    "echo." & vbCrLf & _
    "echo Conectando ao VPS e executando deploy..." & vbCrLf & _
    "echo." & vbCrLf & _
    "type """ & scriptPath & """ | """ & plinkPath & """ -batch -l " & vpsUser & " -pw " & vpsPassword & " -P " & vpsPort & " " & vpsHost & "" & vbCrLf & _
    "echo." & vbCrLf & _
    "echo Pressione ENTER para sair..." & vbCrLf & _
    "pause" & vbCrLf & _
    "del """ & scriptPath & """ 2>nul"

' Salvar batch
Set file = fso.CreateTextFile(batchPath, True)
file.WriteLine batchContent
file.Close

' Executar como admin
objShell.Run batchPath, 1, False

WScript.Quit 0
