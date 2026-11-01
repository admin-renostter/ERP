# Módulo de RH — Fase 3b (Contratos automáticos: Autentique + n8n) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Contratar gera o contrato (CLT ou PJ) a partir de um modelo; o RH revisa o PDF e envia para assinatura na Autentique; assinado, o PDF assinado vai para a ficha, o colaborador fica ativo e recebe o acesso ao ERP; recusado ou vencido (10 dias), a contratação é desfeita. O n8n recebe os eventos e cuida de avisos e lembretes.

**Architecture:** ERP é dono do modelo, do PDF, da chave da Autentique e dos dados (`services/rh/contratos.js`, `services/rh/contratoPdf.js`, rotas em `routes/rh.js`, webhook existente `routes/autentique-webhook.js` estendido). Eventos para o n8n numa fila (`rh_eventos_saida`) com entrega assinada e retentativa (`services/rh/eventos.js`). n8n roda na VPS (`docker-compose.n8n.yml`) com três fluxos versionados em `n8n/workflows/`.

**Tech Stack:** Node 20/Express 5, PostgreSQL 16, pdf-lib (já instalado), Autentique GraphQL v2, n8n (container oficial, versão fixa), `node:test` com PG real.

**Spec:** `docs/superpowers/specs/2026-10-31-modulo-rh-design.md` — 2 (`rh_contratos`, `rh_eventos_saida`), 3D, 3F, 7, 9.

## Global Constraints
- `rh_contratos`: `id` (`ctr_`), `tenant_id`, `colaborador_id`, `candidatura_id`, `template_slug`, `tipo` (clt|pj), `situacao` (rascunho, aguardando_aprovacao, enviado, assinado, recusado, expirado, cancelado), `pdf_arquivo_id`, `assinado_arquivo_id`, `autentique_id`, `autentique_link`, `enviado_em`, `assinado_em`, `aprovado_por`, `ultimo_lembrete_em`, `erro`, `created_at`, `updated_at`. Contrato só para `tipo_contrato` CLT (→ clt) ou PJ/Freelancer (→ pj); Estágio fica sem contrato automático.
- Modelos: slugs `rh-contrato-clt` e `rh-contrato-pj` em `contract_templates` (categoria `rh`), criados se não existirem; texto-base marcado "MODELO — revisar com advogado/contador antes de usar"; editáveis na tela de modelos existente. Variáveis: `colaborador.*` (nome, cpf_fmt, email, cargo, area, admissao_fmt, salario), `empresa.*` (COMPANY_* do .env), `hoje_extenso`.
- PDF: pdf-lib, A4, várias páginas, títulos e parágrafos a partir do HTML do modelo; caracteres fora do WinAnsi trocados. Arquivo `rh_arquivos` categoria `contrato` (gerado) e `contrato_assinado` (assinado), dono o colaborador.
- Envio: signatários = colaborador (e-mail obrigatório) + representante (`RH_REPRESENTANTE_NOME`/`RH_REPRESENTANTE_EMAIL`; sem eles, quem aprova). Perfil de acesso Admin/RH exige aprovação de Admin/Super Admin.
- Webhook Autentique: HMAC-SHA256 do **corpo bruto** com `AUTENTIQUE_WEBHOOK_SECRET`, cabeçalho `x-autentique-signature`, comparação em tempo constante; aceita `event.type` (`document.finished`, `signature.accepted`, `signature.rejected`, …) e o formato antigo. Documento de RH: `document.finished` (ou todas as assinaturas aceitas) → baixa `files.signed` (GraphQL + token) → assinado → ativa o colaborador (mesma regra do botão "Ativar") → evento `rh.contrato.assinado`. `signature.rejected` → recusado.
- Recusado ou expirado (10 dias sem assinar, rotina diária 06:00): contratação desfeita — candidatura volta para `proposta`; colaborador `em_admissao` sem documentos é apagado, com documentos fica `desligado` e solto da candidatura; evento `rh.contrato.recusado`/`rh.contrato.expirado`.
- Eventos (`rh_eventos_saida`: `tipo`, `payload_json` só com ids, `tentativas`, `proxima_tentativa_em`, `entregue_em`, `erro`): `rh.contratacao.confirmada`, `rh.contrato.enviado`, `rh.contrato.assinado`, `rh.contrato.recusado`, `rh.contrato.expirado`. Entrega: POST `N8N_WEBHOOK_URL` com `X-RH-Timestamp` e `X-RH-Signature` = HMAC-SHA256(`RH_EVENTS_SECRET`, `${ts}\n${corpo}`); retentativa 1, 5, 15, 60 min e depois de hora em hora até 24 h; sem `N8N_WEBHOOK_URL` os eventos ficam na fila. O ERP nunca depende do n8n para concluir uma ação.
- Rotas para o n8n (rede interna, mesma assinatura da integração com chave `RH_EVENTS_SECRET`): `GET /api/rh/integracao/n8n/contratos/:id` (situação, link, nome/e-mail do colaborador, e-mails do gestor e do RH), `POST /api/rh/integracao/n8n/contratos/:id/lembrete` (registra `ultimo_lembrete_em`).

## Review Focus
1. Webhook repetido (Autentique reenvia) → assinatura processada uma vez; nada duplicado.
2. Webhook de documento que não é de RH → segue o fluxo antigo de `contratos_gerados`.
3. Colaborador sem e-mail → "Aprovar e enviar" recusa com mensagem clara.
4. Autentique fora do ar ao enviar → contrato continua "aguardando aprovação" com o erro; botão tenta de novo.
5. Contrato recusado de quem já tem documentos → colaborador fica desligado (não some), candidatura volta para proposta.

---

### Task 1: Contratos — tabela, modelos, PDF, gerar
**Files:** `cora-api/db/ensureSchema.js`; Create `cora-api/services/rh/contratos.js`, `cora-api/services/rh/contratoPdf.js`, `cora-api/services/rh/modelosContrato.js`; `cora-api/services/rh/colaboradores.js` (contratar cria contrato rascunho + evento); `cora-api/routes/rh.js`; Test `cora-api/tests/rhContratos.test.js`.
**Produces:** `htmlParaPdf(html, {titulo}) -> Buffer`; `garantirModelos(db)`; `criarRascunho(db, {colaborador, candidaturaId, tenantId})`; `gerarPdf(db, {contrato, autorId}) -> contrato`; rotas `GET /colaboradores/:id/contrato`, `POST /contratos/:id/gerar` (staff).
- [ ] Testes: PDF válido (`%PDF`) com 2+ páginas para texto longo e acentos; contratar CLT cria contrato `rascunho` e evento `rh.contratacao.confirmada`; Estágio não cria; gerar → `aguardando_aprovacao`, arquivo `contrato` na ficha com nome e CPF formatado no texto (extraído do PDF); modelos criados uma vez.
- [ ] FAIL → implementar → PASS + suíte → commit.

### Task 2: Envio, webhook e desfazer
**Files:** `cora-api/services/AutentiqueService.js` (`getDocumentFiles`, `baixarArquivo`), `cora-api/services/rh/contratos.js`, `cora-api/routes/autentique-webhook.js`, `cora-api/routes/rh.js`, `cora-api/server.js` (expiração 06:00); refatorar ativação para `Colab.ativarColaborador(db, {colaborador, autor, tenantId, permitirPrivilegiado})`; Test `cora-api/tests/rhContratosAssinatura.test.js` (Autentique simulado).
- [ ] Testes: enviar sem e-mail → 400; enviar → `enviado`, `autentique_id`, signatários colaborador + representante; Autentique com erro → continua `aguardando_aprovacao` com `erro`; webhook com assinatura errada → 401; `document.finished` → PDF assinado salvo, contrato `assinado`, colaborador `ativo`, usuário criado; mesmo webhook de novo → sem duplicar; `signature.rejected` → recusado, candidatura `proposta`, colaborador apagado (ou desligado se tiver documento); expiração de enviado há 11 dias; webhook de documento comum continua atualizando `contratos_gerados`.
- [ ] FAIL → implementar → PASS + suíte → commit.

### Task 3: Fila de eventos e rotas do n8n
**Files:** Create `cora-api/services/rh/eventos.js`; `cora-api/routes/rh-integracao.js`; `cora-api/server.js` (entregador a cada minuto); Test `cora-api/tests/rhEventos.test.js`.
- [ ] Testes: entrega assinada a um servidor local; falha → reagenda 1 min, depois 5…; 24 h sem sucesso → `erro` definitivo; sem `N8N_WEBHOOK_URL` nada sai; rotas do n8n exigem assinatura com `RH_EVENTS_SECRET`.
- [ ] FAIL → implementar → PASS + suíte → commit.

### Task 4: Telas
**Files:** `admin/rh-colaborador.html` + JS (seção Contrato: situação, Gerar/Gerar de novo, Baixar PDF, Aprovar e enviar, link de assinatura, contrato assinado); `cora-api/tests/rhTelas.test.js`.
- [ ] Teste de telas → FAIL → implementar → PASS; conferência headless → commit.

### Task 5: n8n
**Files:** Create `docker-compose.n8n.yml`, `n8n/workflows/rh-contratacao.json`, `rh-contrato-enviado.json`, `rh-contrato-assinado.json`, `n8n/README.md`; Test `cora-api/tests/n8nArquivos.test.js` (JSON válido, sem credenciais, versão fixa da imagem, rede interna).
- [ ] Fluxos: (1) contratação confirmada → pede ao ERP gerar o PDF; (2) contrato enviado → e-mail ao colaborador com o link, espera 2 dias → se ainda enviado, lembrete; 5 dias → lembrete + aviso ao RH; (3) assinado → boas-vindas, aviso ao gestor, checklist de admissão ao RH. Todos verificam a assinatura do ERP antes de agir.
- [ ] Commit.

### Task 6: Revisão, documentação e publicação
- [ ] Revisão final por subagente; correções.
- [ ] `docs/RH-FASE-3B.md` (variáveis: `AUTENTIQUE_TOKEN`, `AUTENTIQUE_WEBHOOK_SECRET`, `RH_REPRESENTANTE_NOME/EMAIL`, `RH_EVENTS_SECRET`, `N8N_WEBHOOK_URL`; webhook no painel da Autentique; instalação do n8n; importação dos fluxos) + `claude/RH-FASE-3B.md`; patch; commit; push; comandos na VPS.
- [ ] Lembrar: atualizar `Site-Renostter` no GitHub (fim das etapas do RH).
