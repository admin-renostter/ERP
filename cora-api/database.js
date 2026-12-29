/**
 * Database Layer — Módulo de Cobrança
 *
 * Suporta DOIS drivers via feature flag `DB_DRIVER`:
 *   - `sqlite` (default): arquivo local `cora.sqlite`, ideal para dev/single-server
 *   - `postgres`: Supabase/RDS/Neon, recomendado para produção multi-tenant
 *
 * A API pública (`dbRun`, `dbGet`, `dbAll`) é **idêntica** nos dois drivers.
 * O código de aplicação não precisa saber qual está ativo.
 *
 * Configuração via .env do cora-api:
 *   DB_DRIVER=sqlite                       # ou 'postgres'
 *   DATABASE_URL=postgres://user:pass@...  # obrigatório se DB_DRIVER=postgres
 *
 * Tabelas (criadas pelo initDb):
 *   cobrancas           — Cobranças emitidas (migração de cora_boletos)
 *   cobrancas_recorrentes — Controle de recorrência (migração de cora_recorrencia)
 *   webhooks_recebidos  — Eventos recebidos dos provedores
 *   logs_auditoria      — Ações de usuário (emitir, cancelar, etc.)
 *   configuracoes_integracao — Credenciais e configs por provedor
 *   cora_logs           — Logs legados de requisições HTTP (mantido por compatibilidade)
 *   pending_approvals   — Fila de aprovação financeira (admin/superadmin)
 *   bancos_referencia   — Catálogo BACEN
 *   bancos_cadastrados  — Credenciais de gateways configurados
 *   logs_notificacoes   — Histórico de envio de notificações
 *   faturas + itens_fatura — Faturas vinculadas a chamados
 *   tokens_integracao   — Cache de tokens OAuth de provedores
 */

const Config = require('./config');

const DB_DRIVER = (Config.texto('DB_DRIVER') || 'sqlite').toLowerCase();

if (DB_DRIVER === 'postgres') {
    console.log('[DB] Driver: POSTGRES');
    // Schema e criado/mantido fora (Supabase Dashboard ou script init)
    module.exports = require('./db/postgres');
    console.log('[DB] ✅ Pool Postgres inicializado. Schema deve existir no banco (rode schema-postgres.sql).');
} else {
    // Adaptador SQLite (db/sqlite.js) + esquema (db/sqliteSchema.js)
    module.exports = require('./db/sqlite');
}
