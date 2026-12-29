-- 002: espera por peça do chamado (PR F1 da demanda "falta de peça com data de retorno").
-- Cada vez que o chamado passa para "Aguardando Peça" o técnico informa a data prevista de retorno da peça;
-- a linha fica aberta (encerrada_em nulo) até o chamado sair desse status. Trocar a data enquanto espera
-- altera a linha aberta e fica na auditoria (acao retorno_peca_chamado). Só uma espera aberta por chamado.
CREATE TABLE IF NOT EXISTS chamado_espera_peca (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
    chamado_id TEXT NOT NULL,
    peca TEXT,
    retorno_previsto DATE NOT NULL,
    informado_por TEXT,
    informado_por_nome TEXT,
    origem TEXT,
    informado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    encerrada_em TIMESTAMPTZ,
    FOREIGN KEY (chamado_id) REFERENCES chamados(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_espera_peca_chamado ON chamado_espera_peca(chamado_id, informado_em);
CREATE INDEX IF NOT EXISTS idx_espera_peca_aberta ON chamado_espera_peca(retorno_previsto) WHERE encerrada_em IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_espera_peca_aberta ON chamado_espera_peca(chamado_id) WHERE encerrada_em IS NULL;
