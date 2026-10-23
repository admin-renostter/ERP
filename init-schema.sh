#!/bin/bash
echo "🗄️  Inicializando schema PostgreSQL..."
docker exec erp-postgres psql -U renostter -d erp_db -f /opt/renostter-erp/cora-api/schema-postgres.sql
echo "✅ Schema executado!"
echo ""
echo "🔄 Reiniciando backend..."
docker-compose restart erp-app
echo "✅ Concluído!"
