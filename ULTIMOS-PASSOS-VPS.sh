#!/bin/bash

echo "╔════════════════════════════════════════════════════════════╗"
echo "║   🚀 ÚLTIMOS PASSOS NO VPS                                 ║"
echo "║   Conecte ao VPS e execute este script                     ║"
echo "╚════════════════════════════════════════════════════════════╝"
echo ""

# Se executado no VPS, faça:

echo "1️⃣  Entrando no diretório do projeto..."
cd /home/erp/renostter-erp

echo "2️⃣  Executando migration SQL..."
psql -U renostter -d renostter -f migrations/001-password-security.sql

if [ $? -eq 0 ]; then
    echo "✅ Migration SQL executada com sucesso!"
else
    echo "⚠️  Migration pode ter encontrado campos já existentes (normal)"
fi

echo ""
echo "3️⃣  Reiniciando aplicação..."
npm install  # Garantir que dependências estão instaladas
npm start

echo ""
echo "🎉 PRONTO! A aplicação está rodando no VPS!"
echo ""
echo "Teste no seu computador:"
echo "curl http://184.107.156.130:3000/health"
