#!/usr/bin/env python3

import paramiko
import sys

# Credenciais do VPS
HOST = '184.107.156.130'
USER = 'root'
PASSWORD = 'fAv6HvrSM6j7TeGJ'
PORT = 22

# Comandos a executar
COMMANDS = [
    'cd /home/erp/renostter-erp',
    'echo "✅ Entrando no diretório do projeto..."',
    'psql -U renostter -d renostter -f migrations/001-password-security.sql',
    'echo "✅ Migration executada!"',
    'npm install',
    'echo "✅ Dependências instaladas!"',
    'npm start'
]

try:
    print('🔌 Conectando ao VPS...')
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(HOST, port=PORT, username=USER, password=PASSWORD, timeout=10)
    
    print('✅ Conectado com sucesso!')
    print('🚀 Executando comandos...\n')
    
    for cmd in COMMANDS:
        print(f'> {cmd}')
        stdin, stdout, stderr = ssh.exec_command(cmd)
        output = stdout.read().decode('utf-8')
        if output:
            print(output)
        error = stderr.read().decode('utf-8')
        if error:
            print(f'[ERROR] {error}')
    
    print('\n🎉 SUCESSO! Aplicação rodando no VPS!')
    ssh.close()
    
except Exception as e:
    print(f'❌ Erro: {e}')
    sys.exit(1)

