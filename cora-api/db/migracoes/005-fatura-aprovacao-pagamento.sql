-- 005: fatura do chamado aprovada pelo cliente no portal, com escolha da forma de pagamento.
-- O técnico monta a proposta (peças + mão de obra); o cliente aprova ou recusa; ao aprovar escolhe Pix, boleto ou cartão
-- e o ERP emite uma cobrança SEPARADA (cliente avulso ou com contrato), sem mexer na mensalidade do contrato.
-- Os status do enum fatura_status continuam os mesmos (AGUARDANDO_AUTORIZACAO, APROVADA, REPROVADA, CANCELADA):
-- "paga" é derivado de pago_em. Nada aqui apaga ou reescreve dado existente.
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS tenant_id TEXT DEFAULT 'tnt_default';
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS contrato_id TEXT;
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS mao_de_obra NUMERIC(12, 2) DEFAULT 0;
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS observacoes TEXT;
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS forma_pagamento TEXT;
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS parcelas INTEGER DEFAULT 1;
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS operadora TEXT;
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS aprovado_por TEXT;
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS aprovado_por_nome TEXT;
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS pago_em TIMESTAMPTZ;
ALTER TABLE faturas ADD COLUMN IF NOT EXISTS emitido_por_nome TEXT;
CREATE INDEX IF NOT EXISTS idx_faturas_cliente ON faturas(cliente_id);
CREATE INDEX IF NOT EXISTS idx_faturas_chamado ON faturas(chamado_id);
CREATE INDEX IF NOT EXISTS idx_faturas_cobranca ON faturas(cobranca_id);
