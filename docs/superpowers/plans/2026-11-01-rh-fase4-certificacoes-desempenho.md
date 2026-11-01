# Módulo de RH — Fase 4 (Certificações e Desempenho) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Certificações do colaborador com vencimento e alertas (30/7/0 dias), aviso ao atribuir chamado a técnico com NR-10/NR-35 vencida (com justificativa auditada) e painel de desempenho do técnico calculado só com dados do ERP.

**Architecture:** Tabela `rh_certificacoes` + `services/rh/certificacoes.js` (situação e marcos), `services/rh/alertasCertificacoes.js` (rotina diária às 07:00 BRT via `node-cron`, idempotente por `alerta_*_em`), `services/rh/desempenho.js` (indicadores por período a partir de `chamados`, `avaliacoes`, `contratos`, `rh_certificacoes`). Rotas no `routes/rh.js`; telas na ficha do colaborador, na lista (comparativo da equipe), no painel do técnico e no aviso de atribuição em `admin__tickets.js`.

**Tech Stack:** Node 20/Express 5, PostgreSQL 16, node-cron, `node:test` com PG real, frontend CSP-safe.

**Spec:** `docs/superpowers/specs/2026-10-31-modulo-rh-design.md` — 2 (`rh_certificacoes`), 4A, 4C, 5, 8 (Fase 4).

## Global Constraints
- `rh_certificacoes`: `id` (`cer_`), `tenant_id`, `colaborador_id`, `tipo` (NR10, NR35, NR12, NR06, ASO, CNH, PMOC_ART, OUTRO), `nome_outro`, `numero`, `emitida_em` (DATE), `valida_ate` (DATE, opcional = não vence), `arquivo_id` (→ `rh_arquivos`, dono colaborador, categoria `certificado`), `alerta_30_em`, `alerta_7_em`, `alerta_0_em`, `created_at`, `updated_at`.
- Situação calculada (data de hoje em America/Sao_Paulo): `valida` | `vencendo` (0 < dias ≤ 30) | `vencida` (dias ≤ 0, ou seja vence hoje ou antes). Sem `valida_ate` → `valida`.
- Alertas: um e-mail por marco (30, 7, 0) por certificação, para os usuários ativos com perfil `rh`/`admin` e para o gestor do colaborador; marca `alerta_X_em`; alterar `valida_ate` zera os três marcos. Rotina diária 07:00 `America/Sao_Paulo`, desligável com `RH_ALERTAS_CRON_ENABLED=false`. Colaborador desligado não gera alerta. (Evento para o n8n fica para a 3b.)
- Atribuição de chamado: técnico com NR10 ou NR35 `vencida` → aviso vermelho e justificativa obrigatória; registro `RH_ATRIBUICAO_COM_NR_VENCIDA` em `logs_auditoria` (chamado, técnico, tipos, justificativa). Sem bloqueio rígido.
- Desempenho (períodos `mes` = 30 dias, `trimestre` = 90, `12m` = 365, terminando hoje), para o usuário vinculado ao colaborador (`usuario_id`):
  - atendidos = chamados com `tecnico_id` e `data_abertura` no período (sem `deleted = 1`);
  - concluídos = `data_conclusao` no período;
  - tempo médio (h) = média de `data_conclusao - data_abertura` dos concluídos;
  - SLA % = concluídos com duração ≤ `sla_resolucao_horas` do contrato **Ativo** do cliente (o mais recente); sem contrato, 72 h;
  - CSAT = média e quantidade de `avaliacoes.nota` do técnico no período;
  - reaberturas % = concluídos no período com `qtd_reaberturas > 0` ÷ concluídos;
  - certificações em dia = válidas+vencendo ÷ total.
  - Cada número devolve os `ids` de chamados que o compõem (detalhe).
- Acesso: RH/Admin/Super Admin tudo; gestor do colaborador vê certificações e desempenho (sem documentos); técnico vê só as próprias certificações (`GET /api/rh/minhas-certificacoes`).

## Review Focus
1. Certificação sem `valida_ate` nunca vira vencida nem gera alerta.
2. Rodar a rotina duas vezes no mesmo dia → um e-mail por marco.
3. Certificação já vencida quando cadastrada → só o alerta de "vencida" (não manda 30 e 7 atrasados).
4. Técnico sem colaborador vinculado ou colaborador sem `usuario_id` → desempenho vazio (zeros), sem erro.
5. Período sem chamados → percentuais `null` (não 0% nem divisão por zero).

---

### Task 1: Certificações (tabela, regras, API)
**Files:** `cora-api/db/ensureSchema.js`; Create `cora-api/services/rh/certificacoes.js`; `cora-api/routes/rh.js`; Test `cora-api/tests/rhCertificacoes.test.js`.
**Produces:** `TIPOS_CERT`; `situacaoCertificacao(validaAte: string|null, hoje: string 'AAAA-MM-DD') -> {situacao, dias}`; `validarCertificacao(body, {parcial}) -> {campos}`; `hojeBrasil() -> 'AAAA-MM-DD'`. Rotas: `GET/POST /colaboradores/:id/certificacoes`, `PATCH/DELETE /certificacoes/:id` (staff; gestor só GET), `GET /minhas-certificacoes` (colaborador com `usuario_id` = usuário logado). `arquivo_id` só aceito se for documento do mesmo colaborador. Auditoria `RH_CERTIFICACAO_CRIADA/EDITADA/REMOVIDA`.
- [ ] Testes: situação para `valida_ate` = hoje+31 (valida), hoje+30 (vencendo), hoje (vencida), null (valida); tipo inválido 400; `OUTRO` exige `nome_outro`; gestor GET 200 / POST 403; técnico vinculado vê as próprias em `/minhas-certificacoes`, outro técnico não vê as dele; PATCH de `valida_ate` zera `alerta_*_em`; `arquivo_id` de outro colaborador → 400.
- [ ] FAIL → implementar → PASS + suíte → commit `feat(rh): certificações do colaborador`.

### Task 2: Alertas de vencimento
**Files:** Create `cora-api/services/rh/alertasCertificacoes.js`; `cora-api/server.js` (cron); Test `cora-api/tests/rhAlertas.test.js`.
**Produces:** `rodarAlertas(db, {hoje, enviar = Mailer.enviarEmail}) -> {enviados: number, porMarco: {30, 7, 0}}`. Marco devido = o menor marco ≥ dias restantes ainda sem `alerta_X_em`; marca também os marcos maiores já ultrapassados (não envia atrasados). Assunto `Certificação vencendo: <tipo> — <nome>` / `Certificação vencida: …`.
- [ ] Testes (com `enviar` simulado): +25 dias → 1 envio marco 30, segunda rodada 0; vencida ao cadastrar → só marco 0 e os três marcados; sem `valida_ate` ou colaborador desligado → nada; destinatários = rh/admin ativos + gestor, sem duplicar e-mail.
- [ ] FAIL → implementar → PASS + suíte → commit `feat(rh): alertas de vencimento de certificações`.

### Task 3: Aviso de NR vencida na atribuição
**Files:** `cora-api/routes/rh.js`; `js/pages/admin__tickets.js` (os 3 pontos que mudam `assignedTo`); Test `cora-api/tests/rhAtribuicaoNr.test.js`.
**Produces:** `GET /api/rh/tecnicos/:usuarioId/nr-vencidas` (admin/superadmin/rh/tech) → `{ vencidas: [{tipo, valida_ate}] }`; `POST /api/rh/atribuicoes-nr-vencida {chamado_id, tecnico_id, justificativa}` (justificativa ≥ 10 caracteres) → audita. Front: helper `confirmarNrAntesDeAtribuir(uid) -> Promise<boolean>` (pede justificativa com `prompt`; cancelar não atribui).
- [ ] Testes: técnico com NR35 vencida → lista; com NR10 válida → vazia; ASO vencido não entra; justificativa curta 400; POST grava `RH_ATRIBUICAO_COM_NR_VENCIDA` com os tipos.
- [ ] FAIL → implementar → PASS + suíte → commit `feat(rh): aviso de NR vencida ao atribuir chamado`.

### Task 4: Indicadores de desempenho
**Files:** Create `cora-api/services/rh/desempenho.js`; `cora-api/routes/rh.js`; Test `cora-api/tests/rhDesempenho.test.js`.
**Produces:** `indicadores(db, {usuarioId, colaboradorId, dias, hoje}) -> {periodo:{de,ate}, atendidos:{n, ids}, concluidos:{n, ids}, tempoMedioHoras, sla:{pct, dentro, ids}, csat:{media, n}, reaberturas:{pct, n, ids}, certificacoes:{emDia, total}}`. Rotas: `GET /colaboradores/:id/desempenho?periodo=mes|trimestre|12m` (staff + gestor), `GET /desempenho/equipe?periodo=` (staff; colaboradores ativos com `usuario_id`: nome, concluídos, SLA %, CSAT).
- [ ] Testes com chamados fixos: 3 concluídos (2 dentro do SLA de 72 h, 1 com contrato de 24 h estourado) → SLA 33%; tempo médio correto; avaliações 5 e 3 → CSAT 4; 1 com `qtd_reaberturas=1` → 33%; chamado `deleted=1` ignorado; período sem dados → `pct: null`; colaborador sem usuário → zeros; equipe ordena por nome.
- [ ] FAIL → implementar → PASS + suíte → commit `feat(rh): painel de desempenho do técnico`.

### Task 5: Telas
**Files:** `admin/rh-colaborador.html` + `js/pages/admin__rh-colaborador.js` (seções Certificações e Desempenho com seletor de período e lista de chamados ao clicar no número); `admin/rh-colaboradores.html` + JS (aba "Desempenho da equipe"); painel do técnico (`tech/dashboard.html` + `js/pages/tech__dashboard.js`: card "Minhas certificações"); `js/pages/admin__tickets.js` (Task 3); `cora-api/tests/rhTelas.test.js`.
- [ ] Teste de telas (CSP + handlers) → FAIL → implementar → PASS; conferência num navegador headless com dados de teste.
- [ ] Commit `feat(rh): telas de certificações e desempenho`.

### Task 6: Revisão, documentação e publicação
- [ ] Revisão final por subagente; corrigir críticos/importantes.
- [ ] `docs/RH-FASE-4.md` + `claude/RH-FASE-4.md`; patch na pasta do usuário, commit e push.
- [ ] Lembrar: repositório `Site-Renostter` no GitHub desatualizado (código da Fase 2 só na VPS).
