-- 004: reagendamento da visita do chamado, com aceite da outra parte (R1 da demanda de reagendamento).
-- Quem propõe (técnico responsável ou cliente) informa nova data e motivo; só a outra parte aceita ou recusa
-- (a recusa pode trazer contraproposta, que vira um novo pedido ligado a este por contra_de).
-- A visita só muda de verdade no aceite. O escritório recebe aviso e pode cancelar um pedido parado, mas não decide.
CREATE TABLE IF NOT EXISTS chamado_reagendamentos (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
    chamado_id TEXT NOT NULL REFERENCES chamados(id) ON DELETE CASCADE,
    agenda_id TEXT NOT NULL,
    tecnico_id TEXT,
    inicio_atual TIMESTAMPTZ NOT NULL,
    fim_atual TIMESTAMPTZ NOT NULL,
    novo_inicio TIMESTAMPTZ NOT NULL,
    novo_fim TIMESTAMPTZ NOT NULL,
    motivo TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente'
        CHECK (status IN ('pendente', 'aceito', 'recusado', 'cancelado', 'expirado')),
    proposto_por_papel TEXT NOT NULL CHECK (proposto_por_papel IN ('tecnico', 'cliente')),
    proposto_por_id TEXT,
    proposto_por_nome TEXT,
    resposta_por_id TEXT,
    resposta_por_nome TEXT,
    resposta_motivo TEXT,
    respondido_em TIMESTAMPTZ,
    contra_de TEXT,
    expira_em TIMESTAMPTZ NOT NULL,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- no máximo um pedido pendente por chamado
CREATE UNIQUE INDEX IF NOT EXISTS ux_reagendamento_pendente ON chamado_reagendamentos (chamado_id) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS idx_reagendamento_chamado ON chamado_reagendamentos (chamado_id, criado_em);
CREATE INDEX IF NOT EXISTS idx_reagendamento_expira ON chamado_reagendamentos (expira_em) WHERE status = 'pendente';
