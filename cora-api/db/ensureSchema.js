/**
 * db/ensureSchema.js — ajustes de schema que o servidor aplica sozinho ao subir.
 *
 * Por que existe: no modo Postgres o database.js nao cria nem altera tabelas
 * (so o modo SQLite fazia isso). Estes ajustes sao pequenos, idempotentes
 * (IF NOT EXISTS) e necessarios para as telas de Clientes e Chamados usarem o
 * banco. Rodar de novo nao muda nada; nenhum dado e apagado.
 */
const STATEMENTS = [
    // Clientes: colunas que o codigo ja usa (busca, cotacoes, equipamentos) e
    // que a tabela de producao nao tinha, mais os dados extras da tela.
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS fantasia TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cnpj_cpf TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS celular TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'ativo'`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS dados_json TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`,
    // Endereco: o portal do cliente (middleware/portalAuth.js) ja le estas colunas.
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS endereco TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cidade TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS estado TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cep TEXT`,
    // Chamados: dados extras da tela (SLA, checklists, apontamentos...) e a
    // coluna "deleted" que o app mobile do tecnico ja consulta.
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS dados_json TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS numero TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS deleted INTEGER DEFAULT 0`,
    // Comentarios dos chamados (antes ficavam so no navegador).
    `CREATE TABLE IF NOT EXISTS chamado_comentarios (
        id TEXT PRIMARY KEY,
        chamado_id TEXT NOT NULL,
        autor_id TEXT,
        autor_nome TEXT,
        autor_papel TEXT,
        texto TEXT,
        interno INTEGER DEFAULT 0,
        dados_json TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        tenant_id TEXT DEFAULT 'tnt_default'
    )`,
    `CREATE INDEX IF NOT EXISTS idx_chamado_comentarios_chamado ON chamado_comentarios(chamado_id)`,
    // Primeiro acesso / politica de senha: troca obrigatoria e historico
    // (impede reutilizar as 5 ultimas senhas). Usuarios existentes ficam com 0.
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS must_change_password INTEGER DEFAULT 0`,
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMP`,
    // Lixeira de usuários: exclusão reversível (área "Usuários excluídos", só Super Admin)
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS excluido_em TIMESTAMP`,
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS excluido_por TEXT`,
    `CREATE TABLE IF NOT EXISTS password_history (
        id SERIAL PRIMARY KEY,
        usuario_id TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_password_history_usuario ON password_history(usuario_id, created_at)`,
    // E-mails/login salvos com espaço ou maiúscula impediam o login ("usuário não encontrado").
    // Normaliza, exceto se isso criar duplicidade com outro usuário.
    `UPDATE usuarios SET email = LOWER(TRIM(email)), username = LOWER(TRIM(COALESCE(username, email)))
        WHERE email IS NOT NULL
          AND (email <> LOWER(TRIM(email)) OR username IS NULL OR username <> LOWER(TRIM(username)))
          AND NOT EXISTS (SELECT 1 FROM usuarios o WHERE o.id <> usuarios.id AND LOWER(TRIM(o.email)) = LOWER(TRIM(usuarios.email)))`,
    // Empresa padrao. Sem esta linha o tenantContext responde
    // "Tenant não encontrado: tnt_default" (404) para TODA rota autenticada da
    // API. O modo SQLite ja criava esta linha no database.js; o Postgres nao.
    `INSERT INTO tenants (id, slug, nome, plano, status)
        VALUES ('tnt_default', 'default', 'Renostter (Padrão)', 'enterprise', 'ativo')
        ON CONFLICT DO NOTHING`,
    // Multiempresa (item 10): tabela de vínculo usuário ↔ empresa. Sem ela o login
    // avisa "relation tenant_users does not exist" e o vínculo abaixo falha.
    `CREATE TABLE IF NOT EXISTS tenant_users (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        role TEXT DEFAULT 'user',
        ativo INTEGER DEFAULT 1,
        convidado_por TEXT,
        convidado_em TIMESTAMP,
        aceito_em TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (tenant_id, usuario_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_tenant_users_user ON tenant_users(usuario_id, ativo)`,
    // Coluna tenant_id nas tabelas filtradas por empresa (infra/tenantAwareDb.js →
    // KNOWN_TENANT_TABLES). Sem ela: "column tenant_id does not exist" (500) em
    // clientes, cobranças, aprovações... Registros existentes ficam na empresa padrão.
    `DO $$
    DECLARE t text;
    BEGIN
        FOREACH t IN ARRAY ARRAY['clientes','contratos','cobrancas','cobrancas_recorrentes','equipamentos',
            'manutencoes_preventivas','checklist_registros','faturas','itens_fatura','leads','cotacoes',
            'cotacao_itens','chamados','avaliacoes','pending_approvals','inventory','logs_auditoria',
            'logs_notificacoes','webhooks_recebidos','contratos_gerados']
        LOOP
            IF to_regclass('public.' || t) IS NOT NULL THEN
                EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS tenant_id TEXT DEFAULT %L', t, 'tnt_default');
                EXECUTE format('UPDATE %I SET tenant_id = %L WHERE tenant_id IS NULL', t, 'tnt_default');
                EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (tenant_id)', 'idx_' || t || '_tenant_id', t);
            END IF;
        END LOOP;
    END $$`,
    // Vincula os usuarios ativos a empresa padrao (mesma regra do modo SQLite).
    `INSERT INTO tenant_users (id, tenant_id, usuario_id, role, ativo, convidado_por, convidado_em, aceito_em)
        SELECT 'tu_' || u.id, 'tnt_default', u.id,
               CASE WHEN u.role IN ('superadmin', 'admin') THEN 'owner' ELSE 'user' END,
               1, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        FROM usuarios u
        WHERE COALESCE(u.ativo, 1) = 1
          AND NOT EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.usuario_id = u.id AND tu.tenant_id = 'tnt_default')
        ON CONFLICT DO NOTHING`,
];

async function ensureSchema(dbRun) {
    let ok = 0;
    for (const sql of STATEMENTS) {
        try { await dbRun(sql); ok++; }
        catch (e) { console.warn('[ensureSchema] falhou:', sql.split('\n')[0].slice(0, 80), '-', e.message); }
    }
    console.log(`[ensureSchema] ${ok}/${STATEMENTS.length} ajustes de schema conferidos.`);
    return ok;
}

module.exports = { ensureSchema, STATEMENTS };
