/**
 * Database Layer — Módulo de Cobrança
 *
 * O ERP roda só em Postgres (Supabase/RDS/Neon ou o container do compose). O driver SQLite foi
 * removido na Fase 5 do plano de melhoria contínua: DB_DRIVER vazio ou "postgres" é o único valor válido.
 *
 * A API pública é `dbRun`, `dbGet` e `dbAll` (o SQL ainda é escrito no dialeto antigo e o adaptador de
 * db/postgres.js traduz). Os serviços devem pedir o banco por db/provedor.js.
 *
 * Configuração via .env do cora-api:
 *   DB_DRIVER=postgres                     # opcional: é o padrão
 *   DATABASE_URL=postgres://user:pass@...  # obrigatório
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

const DB_DRIVER = (Config.texto('DB_DRIVER') || 'postgres').toLowerCase();

if (DB_DRIVER !== 'postgres') {
    // Recusa em vez de cair em outro banco em silencio: um driver errado abriria um banco vazio.
    throw new Error(`DB_DRIVER="${DB_DRIVER}" não é suportado: o ERP roda só Postgres (o SQLite foi removido na Fase 5). Use DB_DRIVER=postgres e a DATABASE_URL.`);
}

console.log('[DB] Driver: POSTGRES');
// Schema e criado/mantido fora (Supabase Dashboard ou script init)
module.exports = require('./db/postgres');
console.log('[DB] ✅ Pool Postgres inicializado. Schema deve existir no banco (rode schema-postgres.sql).');
