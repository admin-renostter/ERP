-- 003: aviso na véspera da data prevista de retorno da peça (PR F3 da demanda "falta de peça com data de retorno").
-- A rotina diária avisa o técnico e o escritório um dia antes e grava aqui quando avisou, para não repetir.
-- No dia previsto o chamado volta para "Em andamento" (a espera é encerrada), então não precisa de marca para o aviso do dia.
ALTER TABLE chamado_espera_peca ADD COLUMN IF NOT EXISTS avisado_vespera_em TIMESTAMPTZ;
