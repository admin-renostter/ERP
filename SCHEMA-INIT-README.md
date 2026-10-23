# 🗄️ Inicialização de Schema PostgreSQL - Renostter ERP

## Resumo

Este documento explica como inicializar o banco de dados PostgreSQL com o schema completo do ERP.

## Status Atual

- ✅ **Webhook deployment:** Operacional (sistema CI/CD via HTTP funcionando)
- ✅ **Containers Docker:** Todos rodando (PostgreSQL, Redis, Node.js, NGINX)
- ✅ **Arquivo de schema:** Localizado em `/opt/renostter-erp/cora-api/schema-postgres.sql`
- ❌ **Tabelas do banco:** NÃO INICIALIZADAS (próximo passo)

## Arquivos Criados

- `init-schema.sh` - Script simples para inicializar schema
- `/cora-api/schema-postgres.sql` - Schema SQL completo (375 linhas)
- `/schema-postgres.sql` - Cópia do schema na raiz

## Como Inicializar

### Método 1: Script Bash (Recomendado)

```bash
cd /opt/renostter-erp
bash init-schema.sh
```

### Método 2: Comando Direto

```bash
docker exec erp-postgres psql -U renostter -d erp_db -f /opt/renostter-erp/cora-api/schema-postgres.sql
```

### Método 3: Via docker-compose

```bash
cd /opt/renostter-erp
docker-compose exec postgres psql -U renostter -d erp_db -f /opt/renostter-erp/cora-api/schema-postgres.sql
```

## O que Será Criado

O schema inicializa:
- **12+ tabelas** principais (cobrancas, faturas, clientes, etc.)
- **20+ índices** para performance
- **5+ triggers** para auditoria e atualização automática
- **Tipos ENUM** para status (cobranca_status, fatura_status, etc.)
- **Extensões PostgreSQL** (uuid-ossp, pg_trgm)

## Verificar se Funcionou

```bash
# Contar tabelas criadas
docker exec erp-postgres psql -U renostter -d erp_db -c \
  "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public';"

# Listar todas as tabelas
docker exec erp-postgres psql -U renostter -d erp_db -c "\dt"

# Contar linhas em uma tabela específica
docker exec erp-postgres psql -U renostter -d erp_db -c \
  "SELECT COUNT(*) FROM cobrancas;"
```

## Depois de Inicializar

1. **Reiniciar o backend:**
   ```bash
   docker-compose restart erp-app
   ```

2. **Aguardar 10 segundos** para o backend reconhecer as tabelas

3. **Verificar saúde da aplicação:**
   ```bash
   curl https://erp.renostter.com/health
   ```

4. **Acessar a aplicação:**
   - https://erp.renostter.com/crm

## Solução de Problemas

### Erro: "relation does not exist"
```
[ensureSchema] falhou: ALTER TABLE clientes... - relation "clientes" does not exist
```
**Solução:** Execute o schema novamente usando os comandos acima.

### Erro: "psql: command not found"
```
bash: psql: command not found
```
**Solução:** Use `docker exec` conforme mostrado nos exemplos.

### Backend retorna 503
**Solução:** O backend está inicializando. Aguarde 10 segundos e recarregue:
```bash
docker-compose restart erp-app
sleep 10
curl https://erp.renostter.com/health
```

## Arquivo de Schema

- **Localização:** `/opt/renostter-erp/cora-api/schema-postgres.sql`
- **Tamanho:** 13 KB
- **Linhas:** 375
- **Idempotente:** Sim (pode rodar múltiplas vezes sem erro)

## Histórico de Criação

```
commit 4564b43: fix: adicionar schema-postgres.sql ao repositório
commit bf46407: feat: melhorar webhook-deploy com suporte a inicialização de schema
commit ff3e2ad: Simplify NGINX config to minimal working state
```

## Contato

Se encontrar problemas, verifique:
1. Logs do PostgreSQL: `docker logs erp-postgres`
2. Logs do backend: `docker logs erp-app`
3. Status dos containers: `docker ps`

