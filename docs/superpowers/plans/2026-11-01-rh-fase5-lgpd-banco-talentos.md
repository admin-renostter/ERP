# Módulo de RH — Fase 5 (LGPD dos candidatos e banco de talentos) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dados de candidatos não contratados são anonimizados automaticamente nos prazos da spec; o RH busca no banco de talentos (só quem consentiu) e convida para vagas; o titular pode pedir exportação ou exclusão; a política de privacidade passa a falar de recrutamento. Junto: pendências menores das Fases 1–2.

**Architecture:** `services/rh/retencao.js` calcula `reter_ate` por candidato e anonimiza (rotina diária 03:30 BRT + simulação manual); rotas novas em `routes/rh.js` (candidatos, banco de talentos, exportar, anonimizar, retenção); tela nova `admin/rh-candidatos.html` (busca, banco de talentos, pedidos do titular, prévia da retenção).

**Tech Stack:** Node 20/Express 5, PostgreSQL 16, node-cron, `node:test` com PG real, frontend CSP-safe.

**Spec:** `docs/superpowers/specs/2026-10-31-modulo-rh-design.md` — 3C (banco de talentos), 5 (Retenção, exportar/excluir, política), 8 (Fase 5).

## Global Constraints
- Regras de guarda por **candidato** (titular), avaliadas na data de hoje (Brasília):
  - tem candidatura **contratado** → fora da rotina (vale o prazo do colaborador);
  - tem candidatura **em andamento** (etapa não final) numa vaga `rascunho/em_aprovacao/ajustes_solicitados/aberta/pausada` → guarda (sem prazo);
  - senão, data-base = a mais recente entre: `etapa_desde` das candidaturas `reprovado/desistiu` e `encerrada_em` das vagas `encerrada/preenchida/rejeitada` (e, para candidatura não final em vaga fechada, o `encerrada_em` da vaga);
  - `reter_ate` = data-base + **30 dias** sem banco de talentos; + **6 meses** com `banco_talentos = 1` e consentimento.
- Anonimização: `rh_candidatos` → `nome = 'Candidato removido'`, `email = 'anon+<id>@lgpd.invalid'`, `telefone/cidade/linkedin = NULL`, `banco_talentos = 0`, `anonimizado_em`; `rh_candidaturas` → `mensagem/curriculo_texto = NULL`; currículos (`rh_arquivos` dono candidatura) → `removido_em` + arquivo apagado do disco; `rh_eventos.texto` das candidaturas dele → `NULL`. Ficam etapa, datas, origem, vaga (estatística). Auditoria `RH_CANDIDATO_ANONIMIZADO` (sem dados pessoais; `motivo`: `retencao` | `pedido_titular`).
- Rotina diária 03:30 `America/Sao_Paulo`, desligável com `RH_RETENCAO_CRON_ENABLED=false`; limite 500 por execução.
- Banco de talentos: candidatos com `banco_talentos = 1`, `anonimizado_em IS NULL`, `reter_ate` nulo ou futuro; busca por texto (nome + `curriculo_texto` das candidaturas) e área (das vagas). "Convidar para a vaga X" cria candidatura `origem = 'banco_talentos'` em vaga **aberta** (duplicata → 409), reaproveitando o currículo da candidatura mais recente.
- Pedido do titular (RH/Admin): exportar JSON (candidato + candidaturas + eventos + metadados de arquivos; auditoria `RH_CANDIDATO_EXPORTADO`); anonimizar já (Admin/Super Admin; recusa se contratado).
- Pendências: `gestor_id` (vaga) e `entrevistador_id` (evento) precisam existir em `usuarios` (400); `/api/rh/equipe` filtrado pela empresa (mesma regra de `tenant_users` dos alertas).

## Review Focus
1. Candidato com uma candidatura reprovada e outra em andamento → não é anonimizado.
2. Rodar a rotina duas vezes → a segunda não faz nada (anonimizado não volta à lista).
3. Contratado nunca é anonimizado pela rotina nem pelo pedido.
4. Busca do banco de talentos nunca devolve quem não consentiu ou já foi anonimizado.
5. Convidar candidato que já está na vaga → 409, sem duplicar.

---

### Task 1: Regras de retenção e anonimização
**Files:** Create `cora-api/services/rh/retencao.js`; Test `cora-api/tests/rhRetencao.test.js`.
**Produces:** `calcularRetencao(db, {hoje}) -> [{candidato_id, reter_ate: 'AAAA-MM-DD'|null, motivo: 'contratado'|'em_andamento'|'prazo'}]`; `anonimizarCandidato(db, {candidatoId, motivo, autorId, auditar}) -> {arquivos: n}`; `rodarRetencao(db, {hoje, simular, limite = 500, autorId}) -> {avaliados, vencidos: [{candidato_id, reter_ate}], anonimizados}` (grava `reter_ate` calculado em todos).
- [ ] Testes: reprovado há 31 dias sem consentimento → anonimiza; há 29 → não; com banco de talentos reprovado há 40 dias → não (vence em +6 meses); vaga encerrada há 31 dias com candidatura em triagem → anonimiza; reprovado + outra em andamento → não; contratado → nunca; segunda execução → 0; `simular` não altera nada; arquivo do currículo apagado do disco e `removido_em`; auditoria sem nome/e-mail.
- [ ] FAIL → implementar → PASS + suíte → commit `feat(rh): retenção e anonimização de candidatos`.

### Task 2: Rotas — retenção, pedido do titular, busca de candidatos
**Files:** `cora-api/routes/rh.js`, `cora-api/server.js` (cron); Test `cora-api/tests/rhLgpdRotas.test.js`.
**Produces:** `GET /candidatos?busca=` (staff; nome/e-mail; máx. 50; e-mail mascarado), `GET /candidatos/:id/exportar` (staff; JSON com `Content-Disposition: attachment`), `POST /candidatos/:id/anonimizar` (admin/superadmin; motivo `pedido_titular`), `GET /lgpd/retencao` (admin/superadmin; simulação: quem vence hoje e próximos 30 dias), `POST /lgpd/retencao/rodar` (superadmin).
- [ ] Testes: exportar contém candidaturas e eventos e grava auditoria; RH não anonimiza (403), admin sim; contratado → 409; simulação não altera; rodar anonimiza só vencidos; técnico → 403 em tudo.
- [ ] FAIL → implementar → PASS + suíte → commit `feat(rh): pedidos do titular e rotina de retenção`.

### Task 3: Banco de talentos
**Files:** `cora-api/routes/rh.js`; Test `cora-api/tests/rhBancoTalentos.test.js`.
**Produces:** `GET /banco-talentos?busca=&area=` (staff), `POST /banco-talentos/:candidatoId/convidar {vaga_id}` (staff; auditoria `RH_BANCO_TALENTOS_CONVITE`).
- [ ] Testes: só consentidos e não anonimizados; busca acha termo do currículo; área filtra; convite cria candidatura `banco_talentos` em `recebido` com o currículo anterior; vaga fechada → 409; duplicata → 409.
- [ ] FAIL → implementar → PASS + suíte → commit `feat(rh): banco de talentos com convite para vaga`.

### Task 4: Pendências das fases anteriores
**Files:** `cora-api/routes/rh.js`, `cora-api/services/rh/candidaturas.js`; Test `cora-api/tests/rhPendencias.test.js`.
- [ ] Testes: criar/editar vaga com `gestor_id` inexistente → 400; evento com `entrevistadorId` inexistente → 400; `/equipe` não lista usuário vinculado só a outra empresa.
- [ ] FAIL → implementar → PASS + suíte → commit `fix(rh): valida gestor/entrevistador e filtra equipe pela empresa`.

### Task 5: Telas e textos
**Files:** Create `admin/rh-candidatos.html`, `js/pages/admin__rh-candidatos.js` (abas: Buscar candidato [exportar / anonimizar], Banco de talentos [busca + convidar], Retenção [prévia, só Admin]); `js/utils.js` (link "Candidatos" no menu RH, CRLF preservado); `privacidade.html` (seção "Candidatos a vagas": finalidade, prazos 30 dias / 6 meses, direitos); `cora-api/tests/rhTelas.test.js`.
- [ ] Teste de telas → FAIL → implementar → PASS; conferência headless.
- [ ] Commit `feat(rh): tela de candidatos, banco de talentos e LGPD`.

### Task 6: Revisão, documentação e publicação
- [ ] Revisão final por subagente; corrigir críticos/importantes.
- [ ] `docs/RH-FASE-5.md` + `claude/RH-FASE-5.md`; patch na pasta do usuário; commit; push pelo usuário; conferir em produção.
- [ ] Lembrar: atualizar `Site-Renostter` no GitHub ao fim das etapas do RH.
