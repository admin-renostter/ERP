# Módulo de RH — Fase 2 (Integração com o site de Carreiras) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Vagas com fonte única no ERP, editáveis pelos dois painéis (ERP e Painel RH do site), lista pública do site lendo o ERP e candidaturas do site entregues ao quadro do ERP.

**Architecture:** ERP ganha `/api/rh/integracao/*` (rede interna, HMAC + ator por e-mail) que reutiliza as rotas de vaga da Fase 1 com `req.auditInfo` montado a partir do ator; o site (Django) troca o modelo `Job` local por um cliente HTTP assinado (`careers/services/erp_client.py`) com cache, e entrega candidaturas por tarefa `django-q` com retentativa.

**Tech Stack:** ERP: Node 20/Express 5, PostgreSQL 16, `node:test`. Site: Django 5.2, django-q2, `requests`, testes Django.

**Spec:** `docs/superpowers/specs/2026-10-31-rh-fase2-integracao-carreiras-design.md` (adendo) + `2026-10-31-modulo-rh-design.md`.

## Global Constraints
- Segredo compartilhado `RH_INTEGRATION_SECRET` (64 hex) nos `.env` dos dois sistemas; URL do ERP no site `ERP_INTERNAL_URL=http://erp-app:3000`; URL do site no ERP `CARREIRAS_INTERNAL_URL=http://renostter-web:8000`.
- Assinatura: `X-RH-Timestamp` (Unix s, tolerância 300 s) e `X-RH-Signature` = hex HMAC-SHA256(segredo, `${ts}\n${MÉTODO}\n${caminho com query}\n${hashCorpo}`).
  - JSON/sem corpo: `hashCorpo = sha256hex(corpo bruto)` (vazio → sha256 de "").
  - multipart de candidatura: `hashCorpo = sha256hex(dados + "\n" + sha256hex(arquivo ou ""))`, onde `dados` é a string JSON do campo `dados`.
- Ator: `X-RH-Ator: <email>`; resolvido em `usuarios` (minúsculo, `ativo=1`, sem `excluido_em`). Rotas de painel sem ator ou ator sem conta → 403 `RH_ATOR_SEM_CONTA`.
- Paths: ERP `/api/rh/integracao/vagas/publicas` (GET, sem ator), `/api/rh/integracao/vagas[...]` (mesmos contratos de `/api/rh/vagas[...]`, só vagas — sem candidaturas/arquivos/equipe), `/api/rh/integracao/candidaturas` (POST multipart). Site `/integracao/erp/vagas-mudaram` (POST assinado, corpo vazio).
- nginx do ERP: `location ^~ /api/rh/integracao/ { return 404; }`.
- `salario_tipo` aceita `a_combinar | valor | pretensao`.

## Review Focus
1. Requisição de fora da rede (via nginx) para `/api/rh/integracao/...` → 404.
2. Corpo adulterado com assinatura antiga / repetição após 5 min → 401, sem efeito.
3. Candidatura reenviada 3 vezes (rede instável) → uma candidatura; as 3 respostas com o mesmo `id`.
4. Usuário do painel do site sem conta no ERP tentando aprovar → 403 com mensagem clara no site.
5. ERP fora do ar → site público mostra última lista; candidatura é aceita e entregue depois.

---

## ERP

### Task 1: Assinatura, ator e vaga pública (`services/rh/integracao.js`)
**Produces:** `assinar({segredo, ts, metodo, caminho, hashCorpo}) -> hex`; `sha256hex(buf|str) -> hex`; `verificarAssinatura(req, hashCorpo, agoraSeg?) -> void` (lança `RhError('RH_ASSINATURA_INVALIDA',401)` / `('RH_ASSINATURA_EXPIRADA',401)`; compara com `crypto.timingSafeEqual`); `resolverAtor(db, email) -> usuario|null`; `vagaPublica(v) -> {id,titulo,descricao,requisitos,beneficios,area,local,modalidade,tipo_contrato,salario_tipo,salario_valor,expira_em,publicada_em}`. `vagas.js`: `SALARIO_TIPOS` + `pretensao`.
- [ ] Testes `tests/rhIntegracao.test.js`: assinatura correta passa; corpo diferente → `RH_ASSINATURA_INVALIDA`; ts 301 s atrás → `RH_ASSINATURA_EXPIRADA`; segredo ausente → 503 `RH_INTEGRACAO_DESATIVADA`; `vagaPublica` não contém `gestor_id`, `motivo_ajuste`, `criada_por`; `validarDadosVaga({..., salario_tipo:'pretensao'})` aceita. RED → implementar → GREEN → commit.

### Task 2: Rotas de vagas da integração (`routes/rh-integracao.js`)
**Consumes:** Task 1; router de `routes/rh.js`. **Produces:** montagem em `server.js` antes de `/api/rh`; `authJWT.CUSTOM_AUTH_PATHS` + `'/api/rh/integracao'`; `auditar` grava `detalhes_json.via = req.auditInfo.via` quando houver.
- Middleware: segredo/assinatura (JSON usa `req.rawBody`), ator → `req.auditInfo = { userId, role, userName, tenantId:'tnt_default', via:'site', ip:req.ip }`; só repassa ao router da Fase 1 caminhos `^/vagas(/[^/]+(/acao|/duplicar)?)?$`; demais → 404.
- `GET /vagas/publicas`: abertas e `expira_em IS NULL OR expira_em >= CURRENT_DATE`, ordem `publicada_em DESC`.
- [ ] Testes em PG real (`tests/rhRotasIntegracao.test.js`): sem assinatura → 401; assinatura válida sem ator em `/vagas` → 403 `RH_ATOR_SEM_CONTA`; ator rh cria vaga (201) e a auditoria tem `"via":"site"`; ator rh não aprova a própria (403); ator admin aprova (200) e ela aparece em `/vagas/publicas`; vaga vencida ou pausada não aparece; `/candidaturas/x` pela integração (GET) → 404. nginx: `location` acrescentado e validado pelo CI (`nginx -t`).

### Task 3: Candidatura via integração
**Produces:** `POST /api/rh/integracao/candidaturas` (multipart `dados` + `curriculo`, `X-Idempotency-Key` obrigatório → 400 `RH_IDEMPOTENCIA_AUSENTE`).
- Repetição com a mesma chave → 200 com o mesmo `id` (consulta `rh_candidaturas.idempotency_key`). Vaga não aberta → 409 `RH_VAGA_FECHADA`. Arquivo validado antes de gravar; falha no arquivo desfaz (mesma lógica da Fase 1, extraída para `services/rh/candidaturas.js#criarComCurriculo`). Origem `site`, `origem_ref`, consentimento (`banco_talentos`, `consentimento_versao`), `curriculo_texto` (nota de aderência). E-mail "Recebemos sua candidatura" enviado pelo ERP. Auditoria `RH_CANDIDATO_CRIADO` com `via:"site"` e ator nulo (`user_id` = 'site-carreiras').
- [ ] Testes: 3 envios iguais → 1 candidatura, mesmo id; vaga pausada → 409; `.exe` → 400 sem registros; dados sem e-mail → 400; candidatura aparece em `GET /api/rh/vagas/:id/candidaturas` (Fase 1) com origem `site`.

### Task 4: Aviso "vaga mudou" ao site
**Produces:** `services/rh/notificarSite.js#avisarVagasMudaram() -> Promise<void>` (POST assinado para `${CARREIRAS_INTERNAL_URL}/integracao/erp/vagas-mudaram`, timeout 3 s, nunca lança; sem `CARREIRAS_INTERNAL_URL` não faz nada). Chamado (sem `await` bloqueante) após criar/editar/ação/duplicar nas duas APIs de vaga.
- [ ] Teste com servidor HTTP local fazendo papel do site: recebe 1 POST com assinatura válida após uma ação; site fora do ar não altera a resposta da ação.

## Site de Carreiras (repositório `Site-Renostter`, pasta `django-trabalhe-conosco`)

### Task 5: Cliente do ERP (`careers/services/erp_client.py`)
**Produces:** `ErpClient(base_url, secret)`: `vagas_publicas() -> list[dict]` (cache Django 60 s em `erp:vagas_publicas` + cópia sem expiração em `erp:vagas_publicas:ultima`), `listar_vagas(ator)`, `obter_vaga(id, ator)`, `criar_vaga(dados, ator)`, `editar_vaga(id, dados, ator)`, `acao_vaga(id, acao, ator, motivo=None)`, `duplicar_vaga(id, ator)`, `enviar_candidatura(dados: dict, arquivo: bytes|None, nome: str, chave: str) -> str(id)`; `ErpIndisponivel`, `ErpErro(code, mensagem, status)`. Conversões `job_para_erp(dict)`/`erp_para_job(dict)` com o mapeamento da spec §2. Settings: `ERP_INTERNAL_URL`, `RH_INTEGRATION_SECRET`.
- [ ] Testes Django (`careers/tests_erp.py`) com servidor simulado (`responses`/`unittest.mock`): assinatura idêntica à do ERP (vetor de teste fixo compartilhado com `rhIntegracao.test.js`); cache e "última lista" quando o ERP cai; erros 4xx viram `ErpErro` com a mensagem do ERP.

### Task 6: Lista pública e candidatura
- `JobListView`/`ApplicationCreateView` usam `vagas_publicas()` (filtros em memória). Formulário: caixa "Aceito ficar no banco de talentos da Renostter por 6 meses" + texto de finalidade/prazo + link `https://erp.renostter.com/crm/privacidade.html`.
- `form_valid`: grava localmente (como hoje) com `erp_vaga_id`, `banco_talentos`, `erp_status='pendente'`, `erp_chave=uuid4`, e agenda `careers.tasks.entregar_ao_erp(pk)`; não envia mais e-mails próprios.
- `entregar_ao_erp`: envia; sucesso → `erp_status='entregue'`, `erp_id`, apaga currículo local/Supabase e anonimiza; 409 vaga fechada → `erp_status='recusada'` (e-mail ao candidato informando); falha de rede → reagenda (1, 5, 15, 60 min, depois 6 h até 3 dias) e, no fim, `erp_status='falhou'` + e-mail ao responsável.
- Migração Django: campos `erp_vaga_id`, `erp_status`, `erp_id`, `erp_chave`, `erp_tentativas`, `banco_talentos`; `job` passa a ser opcional.
- [ ] Testes: lista com ERP simulado; candidatura cria registro pendente e agenda a tarefa; tarefa entregue apaga arquivo; 409 marca recusada; falha reagenda.

### Task 7: Painel RH do site via ERP
- Telas `admin/vagas` (listar, nova, editar, duplicar, enviar, aprovar, pedir ajustes, rejeitar, encerrar/preencher) chamam o ERP com `ator=request.user.email`; `ErpErro` vira `messages.error` com o texto do ERP; `RH_ATOR_SEM_CONTA` mostra "Peça ao administrador para criar seu acesso no ERP com este e-mail". Tela "Candidaturas" mostra o status de entrega (`erp_status`) e link para `https://erp.renostter.com/crm/admin/rh-vaga.html?id=<erp_vaga_id>`.
- [ ] Testes de view com cliente simulado: criar chama `criar_vaga` com o ator; erro do ERP aparece como mensagem.

### Task 8: Aviso de mudança, migração e publicação
- `POST /integracao/erp/vagas-mudaram` (csrf_exempt, assinatura obrigatória, apaga `erp:vagas_publicas`).
- Comando `exportar_para_erp` (simulação padrão; `--apply`): vagas locais não arquivadas → `criar_vaga` + ações até a situação equivalente (ator = master informado por `--ator`), com `origem_ref="site:<id>"` (ERP ignora duplicata pela `origem_ref` — acrescentar verificação na Task 2: POST com `origem_ref` já existente devolve a vaga existente, 200); candidaturas dentro do prazo → `entregar_ao_erp`.
- [ ] Testes do endpoint (assinatura) e do comando (simulação não chama escrita).

### Task 9: Produção e verificação
- Doc `docs/RH-FASE-2.md` (ERP) com: geração do segredo (`openssl rand -hex 32`), variáveis nos dois `.env`, ordem de deploy (ERP primeiro, depois site), migração (simulação → `--apply`), roteiro no navegador da spec §7, reversão (site volta à imagem anterior).
