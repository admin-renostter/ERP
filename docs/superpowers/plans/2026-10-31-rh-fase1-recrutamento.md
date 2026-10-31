# Módulo de RH — Fase 1 (Base + Recrutamento no ERP) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O RH conduz uma vaga do rascunho até "proposta" dentro do ERP: perfil `rh`, vagas com aprovação, quadro de etapas, entrevistas, cadastro manual de candidatos com currículo e e-mails.

**Architecture:** Regras de negócio em `cora-api/services/rh/*.js` (funções puras ou com `db` injetado, testáveis sem banco), rotas finas em `cora-api/routes/rh.js` montadas em `/api/rh`, tabelas criadas pelo `db/ensureSchema.js`, arquivos no volume privado `erp-uploads` (`/app/uploads/rh`). Telas `admin/rh-vagas.html` e `admin/rh-vaga.html` no padrão CSP do projeto (`data-on-*`, scripts externos, bloco `__cspScope`).

**Tech Stack:** Node 20 + Express 5, PostgreSQL 16 (via `database.js`/`db/postgres.js` com tradução SQLite→PG), `node:test`, `multer@2.0.2` (novo), Nodemailer/Brevo, HTML + JS puro.

**Spec:** `docs/superpowers/specs/2026-10-31-modulo-rh-design.md` (seções 1, 2, 3A, 3B-manual, 3C, 5-perfis, 9, 10)

**Fases seguintes** (planos próprios, escritos após a Fase 1 ir para produção): 2 Integração Carreiras · 3 Contratação + Colaboradores · 3b n8n + contratos · 4 Certificações + desempenho · 5 LGPD automática.

## Global Constraints

- IDs `TEXT` com prefixos: `vag_`, `cnd_`, `cdt_`, `evt_`, `arq_` (gerar com `prefixo + '_' + crypto.randomBytes(6).toString('hex')`, mesmo padrão de `newId` em `routes/crm.js`).
- Toda tabela RH tem `tenant_id TEXT NOT NULL DEFAULT 'tnt_default'`; toda consulta filtra por `tenant_id = tenantOf(req)` (`req.tenantId || req.auditInfo.tenantId || 'tnt_default'`).
- SQL escrito em forma aceita pelo Postgres e traduzível pelo adaptador (`CURRENT_TIMESTAMP`, `?` como placeholder); nada de `julianday`, `INSERT OR ...`, `datetime(` em código novo.
- Situações de vaga: `rascunho, em_aprovacao, ajustes_solicitados, aberta, pausada, preenchida, encerrada, rejeitada`.
- Etapas: `recebido, triagem, entrevista, teste_tecnico, proposta, contratado, reprovado, desistiu`. **Na Fase 1, mover para `contratado` é recusado** (`RH_ETAPA_FASE3`, 409) — a contratação chega na Fase 3.
- Tipos de contrato: `CLT, PJ, Estagio, Freelancer`; modalidade: `presencial, remoto, hibrido`; salário: `a_combinar | valor`.
- Currículo/arquivo manual: PDF, DOC, DOCX, até **5 MB**; tipo conferido pelos bytes iniciais, não pela extensão.
- Perfil novo `rh`. Acesso ao módulo: `superadmin`, `admin`, `rh` (tudo); **gestor de área** = qualquer usuário que é `gestor_id` da vaga: vê, move etapas, anota, agenda/avalia entrevistas e baixa currículos **só das candidaturas dessa vaga**; não cria vagas nem candidaturas; documentos/CPF só existem na Fase 3. RH **não aprova vaga criada por ele mesmo**; Admin/Super Admin aprovam qualquer uma.
- Auditoria em `logs_auditoria` (colunas `user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address`) para: `RH_VAGA_<ACAO>`, `RH_ETAPA_MOVIDA`, `RH_CANDIDATO_CRIADO`, `RH_ARQUIVO_ABERTO`.
- Respostas de erro `{ success:false, error, code }`; erros de regra lançam `RhError(code, status, mensagem)`.
- Telefone e e-mail mascarados em listas (`j***@dominio.com`, `(11) *****-1234`); completos só no detalhe.
- Testes: `cd cora-api && node --test tests/*.test.js` deve continuar 100% verde (hoje 18/18).

## Review Focus

1. **Gestor tentando ver outra vaga** (trocar o ID na URL) — esperado 404, nunca os dados. → teste em Task 7.
2. **Arquivo renomeado** (`.exe` chamado `cv.pdf`, ou PDF de 6 MB) — esperado 400 `RH_ARQUIVO_INVALIDO` / 413, nada gravado em disco. → testes em Task 5.
3. **Mesmo e-mail com maiúsculas/espaços em duas candidaturas** — esperado um só candidato, candidaturas separadas; mesma pessoa na mesma vaga duas vezes → 409 `RH_CANDIDATURA_DUPLICADA`. → testes em Task 6.
4. **Dois cliques em "mover etapa"/aprovar vaga** (ação repetida ou transição inválida) — esperado 409 com a situação atual, sem evento duplicado. → testes em Tasks 3 e 6.
5. **Arquivo alterado no disco** (SHA-256 não confere) ou ausente — esperado 410 `RH_ARQUIVO_CORROMPIDO`, sem entregar o conteúdo, com log de erro. → teste em Task 5.

---

## File Structure

| Arquivo | Responsabilidade |
|---|---|
| `cora-api/db/ensureSchema.js` (mod.) | Tabelas `rh_vagas`, `rh_candidatos`, `rh_candidaturas`, `rh_eventos`, `rh_arquivos` + índices |
| `cora-api/services/rh/errors.js` | `RhError` |
| `cora-api/services/rh/permissoes.js` | Quem pode ver/editar/aprovar vaga e candidatura |
| `cora-api/services/rh/vagas.js` | Máquina de estados da vaga + validação dos campos |
| `cora-api/services/rh/candidaturas.js` | Candidato (upsert por e-mail), candidatura, etapas, eventos, nota de aderência |
| `cora-api/services/rh/storage.js` | Detecção de tipo, gravação com SHA-256, leitura conferida |
| `cora-api/services/Mailer.js` (novo) | Transporte SMTP único (extraído do `AccessInviteService`) |
| `cora-api/services/rh/emails.js` | E-mails "candidatura recebida" e "retorno" |
| `cora-api/routes/rh.js` | Endpoints `/api/rh/*` |
| `cora-api/server.js` (mod.) | `app.use('/api/rh', require('./routes/rh'))` |
| `cora-api/routes/crm.js` (mod.) | `PAPEIS` inclui `rh` |
| `cora-api/package.json` (mod.) | `multer@2.0.2` |
| `cora-api/tests/rh*.test.js` | Testes unitários e de rota (banco simulado) |
| `cora-api/tests/rhSql.pg.test.js` | Mesmas consultas num PostgreSQL real (pula sem `TEST_DATABASE_URL`) |
| `admin/rh-vagas.html` + `js/pages/admin__rh-vagas.js` | Lista, filtro, criação/edição, aprovação |
| `admin/rh-vaga.html` + `js/pages/admin__rh-vaga.js` | Quadro de etapas, ficha da candidatura, entrevistas, cadastro manual |
| `js/utils.js`, `js/auth.js`, `admin/users.html`, `js/pages/admin__users.js` (mod.) | Link "RH" no menu, redirecionamento do perfil `rh`, opção de perfil RH |

---

### Task 1: Tabelas do RH e harness de teste em PostgreSQL real

**Files:**
- Modify: `cora-api/db/ensureSchema.js` (adicionar ao array `STATEMENTS`, antes do bloco `DO $$ ... tenant_id`)
- Create: `cora-api/tests/rhSql.pg.test.js`

**Interfaces:**
- Produces: tabelas abaixo (nomes e colunas usados por todas as tasks seguintes).

Colunas (todas com `tenant_id TEXT NOT NULL DEFAULT 'tnt_default'`, `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`, `updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`):
- `rh_vagas(id TEXT PK, titulo TEXT NOT NULL, descricao TEXT NOT NULL, requisitos TEXT, beneficios TEXT, area TEXT, local TEXT, modalidade TEXT DEFAULT 'presencial', tipo_contrato TEXT NOT NULL, salario_tipo TEXT DEFAULT 'a_combinar', salario_valor TEXT, quantidade INTEGER DEFAULT 1, gestor_id TEXT, situacao TEXT NOT NULL DEFAULT 'rascunho', motivo_ajuste TEXT, aprovada_por TEXT, aprovada_em TIMESTAMP, publicada_em TIMESTAMP, encerrada_em TIMESTAMP, expira_em DATE, criada_por TEXT, origem_ref TEXT)`; índices `(tenant_id, situacao)`, `(gestor_id)`.
- `rh_candidatos(id TEXT PK, nome TEXT NOT NULL, email TEXT NOT NULL, telefone TEXT, cidade TEXT, linkedin TEXT, banco_talentos INTEGER DEFAULT 0, consentimento_em TIMESTAMP, consentimento_versao TEXT, reter_ate TIMESTAMP, anonimizado_em TIMESTAMP, UNIQUE(tenant_id, email))`.
- `rh_candidaturas(id TEXT PK, vaga_id TEXT NOT NULL REFERENCES rh_vagas(id) ON DELETE CASCADE, candidato_id TEXT NOT NULL REFERENCES rh_candidatos(id) ON DELETE CASCADE, etapa TEXT NOT NULL DEFAULT 'recebido', etapa_desde TIMESTAMP DEFAULT CURRENT_TIMESTAMP, nota_aderencia REAL, mensagem TEXT, curriculo_arquivo_id TEXT, curriculo_texto TEXT, origem TEXT DEFAULT 'manual', origem_ref TEXT, idempotency_key TEXT UNIQUE, motivo_reprovacao TEXT, UNIQUE(vaga_id, candidato_id))`; índice `(vaga_id, etapa)`.
- `rh_eventos(id TEXT PK, candidatura_id TEXT NOT NULL REFERENCES rh_candidaturas(id) ON DELETE CASCADE, tipo TEXT NOT NULL, etapa_de TEXT, etapa_para TEXT, texto TEXT, nota INTEGER, entrevista_em TIMESTAMP, entrevista_local TEXT, entrevistador_id TEXT, autor_id TEXT)`; índice `(candidatura_id, created_at)`.
- `rh_arquivos(id TEXT PK, dono_tipo TEXT NOT NULL, dono_id TEXT NOT NULL, categoria TEXT NOT NULL, nome_original TEXT, caminho TEXT NOT NULL, mime TEXT NOT NULL, tamanho INTEGER NOT NULL, sha256 TEXT NOT NULL, enviado_por TEXT, removido_em TIMESTAMP)`; índice `(dono_tipo, dono_id)`.
- Acrescentar `'rh_vagas','rh_candidatos','rh_candidaturas'` ao array do bloco `DO $$` de `tenant_id` **não** é necessário (já nascem com a coluna).

- [ ] **Step 1: Write the failing test** — `rhSql.pg.test.js`: pula (`test.skip`) se `!process.env.TEST_DATABASE_URL`; senão roda `STATEMENTS` (via `adaptSqliteToPostgres(convertPlaceholders(sql))`) num banco limpo **duas vezes** e afirma: `ok === STATEMENTS.length` nas duas execuções (idempotente); as 5 tabelas existem (`to_regclass`); `INSERT` de candidato com `email` repetido no mesmo tenant falha com código `23505`.
- [ ] **Step 2: Run to verify it fails** — `TEST_DATABASE_URL=postgresql://postgres@localhost/rhtest?host=/tmp/pgt\&port=5544 node --test tests/rhSql.pg.test.js` → FAIL (tabelas inexistentes).
- [ ] **Step 3: Implement** — adicionar os `CREATE TABLE IF NOT EXISTS` e `CREATE INDEX IF NOT EXISTS` ao `STATEMENTS`.
- [ ] **Step 4: Run to verify it passes** — mesmo comando → PASS; `node --test tests/*.test.js` → todos verdes (o teste PG aparece como skipped sem a variável).
- [ ] **Step 5: Commit** — `git add cora-api/db/ensureSchema.js cora-api/tests/rhSql.pg.test.js && git commit -m "feat(rh): tabelas do recrutamento"`

---

### Task 2: Mailer compartilhado

**Files:**
- Create: `cora-api/services/Mailer.js`
- Modify: `cora-api/services/AccessInviteService.js` (usar o Mailer; remover `getTransporter`/`smtpConfigurado` locais)
- Test: `cora-api/tests/mailer.test.js`

**Interfaces:**
- Produces: `enviarEmail({ to, subject, html, text }) -> Promise<{ mode: 'smtp'|'log'|'falhou', messageId?, error? }>` (nunca lança); `smtpConfigurado() -> boolean`; `mascararEmail(email) -> string` (`'c***@renostter.com'`).

- [ ] **Step 1: Write the failing test** — sem `SMTP_HOST`: `enviarEmail({to:'a@b.com',subject:'x',html:'<p>x</p>',text:'x'})` resolve `{mode:'log'}`; `mascararEmail('contato@renostter.com') === 'c***@renostter.com'`; `accessInvite.test.js` continua passando.
- [ ] **Step 2: Run** — `node --test tests/mailer.test.js` → FAIL (módulo não existe).
- [ ] **Step 3: Implement** — mover transporte (porta 465 → `secure`, `SMTP_SECURE=true`) e máscara do `AccessInviteService` para `Mailer.js`; o log de modo LOG nunca imprime corpo nem links.
- [ ] **Step 4: Run** — `node --test tests/*.test.js` → todos verdes.
- [ ] **Step 5: Commit** — `git commit -m "refactor: Mailer compartilhado (convites e RH)"`

---

### Task 3: Permissões e máquina de estados da vaga

**Files:**
- Create: `cora-api/services/rh/errors.js`, `cora-api/services/rh/permissoes.js`, `cora-api/services/rh/vagas.js`
- Test: `cora-api/tests/rhVagas.test.js`

**Interfaces:**
- Produces:
  - `class RhError extends Error { constructor(code, status, message) }`
  - `isRhStaff(auditInfo) -> boolean` (role ∈ `superadmin, admin, rh`)
  - `podeVerVaga(auditInfo, vaga) -> boolean` (staff, ou `vaga.gestor_id === auditInfo.userId`)
  - `podeAprovarVaga(auditInfo, vaga) -> boolean` (`superadmin|admin`, ou `rh` com `vaga.criada_por !== auditInfo.userId`)
  - `validarDadosVaga(body) -> { campos }` (lança `RhError('RH_VAGA_INVALIDA', 400, ...)`; obrigatórios `titulo` (≤150), `descricao`, `tipo_contrato` ∈ lista; `quantidade` inteiro 1–50; `expira_em` data ISO futura ou vazio)
  - `ACOES_VAGA = { enviar, aprovar, pedir_ajustes, rejeitar, pausar, reabrir, encerrar, marcar_preenchida }`
  - `transicaoVaga(vaga, acao, auditInfo, { motivo }) -> { situacao, campos }` — campos extras: `aprovar` → `aprovada_por, aprovada_em, publicada_em`; `pedir_ajustes`/`rejeitar` exigem `motivo` → `motivo_ajuste`; `encerrar`/`marcar_preenchida` → `encerrada_em`.

Transições válidas (qualquer outra → `RhError('RH_TRANSICAO_INVALIDA', 409, 'Vaga está "<situação>"')`):
| De | Ação | Para | Quem |
|---|---|---|---|
| rascunho, ajustes_solicitados | enviar | em_aprovacao | staff ou gestor da vaga |
| em_aprovacao | aprovar | aberta | `podeAprovarVaga` |
| em_aprovacao | pedir_ajustes | ajustes_solicitados | `podeAprovarVaga` |
| em_aprovacao | rejeitar | rejeitada | `podeAprovarVaga` |
| aberta | pausar | pausada | staff |
| pausada | reabrir | aberta | staff |
| aberta, pausada | encerrar | encerrada | staff |
| aberta, pausada | marcar_preenchida | preenchida | staff |

- [ ] **Step 1: Write the failing tests** —
  - `transicaoVaga({situacao:'rascunho'}, 'enviar', rh).situacao === 'em_aprovacao'`
  - rh que criou a vaga: `aprovar` lança `code === 'RH_SEM_PERMISSAO'` (403); admin aprova → `situacao 'aberta'` e `campos.aprovada_por === admin.userId`
  - `aprovar` numa vaga já `aberta` lança `RH_TRANSICAO_INVALIDA` com status 409 (dois cliques)
  - `pedir_ajustes` sem motivo lança `RH_VAGA_INVALIDA`
  - `podeVerVaga({role:'tecnico',userId:'u2'}, {gestor_id:'u2'}) === true`; com `gestor_id:'u3'` → `false`
  - `validarDadosVaga({titulo:'', ...})` lança `RH_VAGA_INVALIDA`; `quantidade: 0` lança
- [ ] **Step 2: Run** — `node --test tests/rhVagas.test.js` → FAIL.
- [ ] **Step 3: Implement** os três módulos (tabela de transições como objeto `{ [acao]: { de:[...], para, quem } }`).
- [ ] **Step 4: Run** → PASS; suíte completa verde.
- [ ] **Step 5: Commit** — `git commit -m "feat(rh): regras de vaga e permissões"`

---

### Task 4: Rotas de vagas e perfil `rh`

**Files:**
- Create: `cora-api/routes/rh.js`
- Modify: `cora-api/server.js` (montar após `/api/crm`), `cora-api/routes/crm.js` (`PAPEIS` + `'rh'`)
- Test: `cora-api/tests/rhRotasVagas.test.js` (app Express com `authMiddleware`, `database` simulado em memória — mesmo padrão de `tests/_stubs.js`)

**Interfaces:**
- Consumes: Task 3.
- Produces (todas exigem login; `403` se nem staff nem gestor; respostas `{success, data}`):
  - `GET /api/rh/vagas?situacao=&minhas=1` → staff: todas do tenant; outros: só `gestor_id = userId` (com `minhas=1` filtra para todos). Cada item inclui `contagens: { [etapa]: n }`.
  - `POST /api/rh/vagas` → só staff; cria `rascunho`, `criada_por = userId`.
  - `GET /api/rh/vagas/:id` → `podeVerVaga` senão **404**.
  - `PATCH /api/rh/vagas/:id` → só em `rascunho|ajustes_solicitados`, staff ou gestor; senão 409.
  - `POST /api/rh/vagas/:id/acao` body `{ acao, motivo? }` → `transicaoVaga`; grava; audita `RH_VAGA_<ACAO maiúsculo>`.
  - `POST /api/rh/vagas/:id/duplicar` → novo rascunho (staff).
  - Helper exportado para as próximas tasks: `router.carregarVaga(req) -> vaga | null` (aplica tenant e `podeVerVaga`).

- [ ] **Step 1: Write the failing tests** — com tokens de `admin`, `rh`, `tecnico` (gestor) e `financeiro`:
  - rh cria vaga → 201, `situacao 'rascunho'`; financeiro cria → 403
  - rh envia, rh tenta aprovar a própria → 403 `RH_SEM_PERMISSAO`; admin aprova → 200 `aberta`; admin aprova de novo → 409
  - tecnico gestor de outra vaga: `GET /api/rh/vagas/<id>` → **404**; lista com só as vagas dele
  - `PATCH` em vaga `aberta` → 409
  - auditoria chamada com `acao === 'RH_VAGA_APROVAR'`
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `routes/rh.js` (vagas) usando `dbGet/dbAll/dbRun` de `../database`, `tenantOf`, `RhError` → `res.status(e.status).json({success:false,error:e.message,code:e.code})`; demais erros → 500 com `console.error('[rh]', ...)`. Montar em `server.js`; `PAPEIS` com `rh`.
- [ ] **Step 4: Run** → PASS; suíte verde; `TEST_DATABASE_URL=... node --test tests/rhSql.pg.test.js` acrescido de um teste que executa as consultas de listagem e transição num PG real → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(rh): API de vagas e perfil rh"`

---

### Task 5: Armazenamento privado de arquivos

**Files:**
- Create: `cora-api/services/rh/storage.js`
- Modify: `cora-api/package.json` (`"multer": "2.0.2"`; `npm install` atualiza o lock)
- Test: `cora-api/tests/rhStorage.test.js` (diretório temporário via `RH_UPLOAD_DIR`)

**Interfaces:**
- Produces:
  - `detectarTipo(buffer) -> 'application/pdf' | 'application/msword' | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' | 'image/png' | 'image/jpeg' | null` — por bytes: `%PDF-`; `D0 CF 11 E0`; `PK\x03\x04` **e** contém `word/` nos primeiros 4 KB; PNG `89 50 4E 47`; JPEG `FF D8 FF`.
  - `TIPOS_POR_CATEGORIA = { curriculo: [pdf, doc, docx] }` (Fase 3 acrescenta documentos).
  - `salvarArquivo(db, { buffer, nomeOriginal, categoria, donoTipo, donoId, tenantId, enviadoPor, limiteBytes = 5*1024*1024 }) -> Promise<arquivo>` — valida tamanho (`RhError('RH_ARQUIVO_GRANDE', 413)`) e tipo (`RhError('RH_ARQUIVO_INVALIDO', 400)`) **antes** de gravar; grava em `${RH_UPLOAD_DIR||'/app/uploads/rh'}/<tenant>/<aaaa>/<mm>/<uuid>.<ext>` com permissão `0o640`; insere `rh_arquivos` com SHA-256.
  - `lerArquivo(db, { id, tenantId }) -> Promise<{ buffer, arquivo }>` — 404 `RH_ARQUIVO_NAO_ENCONTRADO`; SHA-256 diferente ou arquivo ausente → `RhError('RH_ARQUIVO_CORROMPIDO', 410)` + `console.error`.
  - Upload HTTP (para Task 7): `uploadCurriculo = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5*1024*1024, files: 1 } }).single('curriculo')`.

- [ ] **Step 1: Write the failing tests** —
  - PDF mínimo (`Buffer.from('%PDF-1.4\n...')`) salvo → arquivo existe no diretório, `sha256` de 64 hex, `mime 'application/pdf'`
  - `Buffer.from('MZ...')` com nome `cv.pdf` → `RH_ARQUIVO_INVALIDO` e **nenhum arquivo novo** no diretório
  - buffer de 5 MB + 1 byte → `RH_ARQUIVO_GRANDE` (413)
  - `lerArquivo` depois de alterar um byte no disco → `RH_ARQUIVO_CORROMPIDO` (410); com arquivo apagado → 410
  - ZIP comum (sem `word/`) → `null` em `detectarTipo`
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `storage.js`.
- [ ] **Step 4: Run** → PASS; suíte verde.
- [ ] **Step 5: Commit** — `git commit -m "feat(rh): armazenamento privado com conferência de integridade"`

---

### Task 6: Candidatos, candidaturas, etapas e e-mails

**Files:**
- Create: `cora-api/services/rh/candidaturas.js`, `cora-api/services/rh/emails.js`
- Test: `cora-api/tests/rhCandidaturas.test.js`

**Interfaces:**
- Consumes: Task 2 (`enviarEmail`), Task 5 (`salvarArquivo`), Task 3 (`RhError`).
- Produces:
  - `ETAPAS` (ordem da Global Constraints); `ETAPAS_FINAIS = ['contratado','reprovado','desistiu']`.
  - `normalizarEmail(email) -> string` (trim + minúsculas; inválido → `RhError('RH_CANDIDATO_INVALIDO', 400)`).
  - `notaAderencia(requisitos, texto) -> number|null` — até 5 primeiras linhas não vazias de `requisitos` (sem `- * ` iniciais), +20 por termo encontrado (sem diferenciar maiúsculas) em `texto`; máximo 100; `null` se `texto` vazio. (Mesma regra do Carreiras.)
  - `upsertCandidato(db, tenantId, { nome, email, telefone, cidade, linkedin, bancoTalentos }) -> candidato` — procura por `(tenant_id, email normalizado)`; atualiza `telefone/cidade/linkedin` se vierem; consentimento só liga (não desliga) e grava `consentimento_em`.
  - `criarCandidatura(db, { tenantId, vaga, candidato, mensagem, origem, curriculoArquivoId, curriculoTexto, autorId }) -> candidatura` — vaga precisa estar `aberta` (`RH_VAGA_FECHADA`, 409); duplicata `(vaga, candidato)` → `RH_CANDIDATURA_DUPLICADA` (409); grava evento `tipo 'etapa'`, `etapa_para 'recebido'`.
  - `moverEtapa(db, { candidatura, para, motivo, autorId }) -> candidatura` — `para` precisa estar em `ETAPAS`; `para === 'contratado'` → `RhError('RH_ETAPA_FASE3', 409, 'A contratação estará disponível na próxima fase')`; `para === candidatura.etapa` → `RH_TRANSICAO_INVALIDA` (409); `reprovado` exige `motivo` (grava `motivo_reprovacao`); sair de etapa final só para `triagem` (reabrir). Grava `etapa_desde` e evento `{tipo:'etapa', etapa_de, etapa_para, texto: motivo}`.
  - `registrarEvento(db, { candidaturaId, tipo, texto, nota, entrevistaEm, entrevistaLocal, entrevistadorId, autorId }) -> evento` — `tipo` ∈ `anotacao, entrevista_agendada, entrevista_realizada, avaliacao`; `nota` inteiro 1–5 quando `avaliacao`/`entrevista_realizada`; `entrevista_agendada` exige `entrevistaEm`.
  - `emails.candidaturaRecebida(candidato, vaga) -> Promise<{mode}>` (assunto "Recebemos sua candidatura — <título>"); `emails.retornoCandidato(candidato, vaga) -> Promise<{mode}>` (assunto "Sua candidatura para <título>", texto cordial de não seguimento, sem citar o motivo interno). Textos escapam HTML do nome/título.

- [ ] **Step 1: Write the failing tests** (db simulado em memória) —
  - `upsertCandidato` com `' Ana@X.com '` e depois `'ana@x.com'` → mesmo `id`
  - mesma pessoa na mesma vaga → `RH_CANDIDATURA_DUPLICADA`; em outra vaga → nova candidatura
  - vaga `pausada` → `RH_VAGA_FECHADA`
  - `moverEtapa` para `contratado` → `RH_ETAPA_FASE3`; para a etapa atual → 409 e **nenhum evento novo**; `reprovado` sem motivo → `RH_CANDIDATURA_INVALIDA`
  - `notaAderencia('- NR-10\n- Refrigeração\n- CNH B', 'Tenho NR-10 e CNH B') === 40`; texto vazio → `null`
  - `emails.retornoCandidato` com nome `<b>x</b>` → html não contém `<b>x</b>`; não contém o `motivo_reprovacao`
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** os dois módulos.
- [ ] **Step 4: Run** → PASS; suíte verde.
- [ ] **Step 5: Commit** — `git commit -m "feat(rh): candidatos, candidaturas e etapas"`

---

### Task 7: Rotas de candidaturas, eventos e arquivos

**Files:**
- Modify: `cora-api/routes/rh.js`
- Test: `cora-api/tests/rhRotasCandidaturas.test.js`

**Interfaces:**
- Consumes: Tasks 4–6 (`carregarVaga`, `salvarArquivo`, `lerArquivo`, `uploadCurriculo`, funções de candidatura, `emails`).
- Produces:
  - `GET /api/rh/vagas/:id/candidaturas` → lista com `candidato` (e-mail/telefone mascarados), `etapa`, `etapa_desde`, `nota_aderencia`, `origem`.
  - `POST /api/rh/vagas/:id/candidaturas` (multipart: campos `nome, email, telefone, cidade, linkedin, mensagem, origem ('manual'|'indicacao'), enviarEmail ('1'|'0')` + arquivo `curriculo` opcional) → só staff; cria candidato/candidatura; salva currículo (`dono_tipo 'candidatura'`, `categoria 'curriculo'`); `enviarEmail==='1'` → `emails.candidaturaRecebida`; audita `RH_CANDIDATO_CRIADO`. Se o arquivo for inválido, **nada** é criado (validar arquivo antes de inserir).
  - `GET /api/rh/candidaturas/:id` → detalhe completo (contatos sem máscara) + `eventos` em ordem cronológica + `arquivos` (metadados). 404 se a vaga não for visível.
  - `POST /api/rh/candidaturas/:id/etapa` `{ para, motivo, enviarRetorno }` → `moverEtapa`; se `para==='reprovado' && enviarRetorno` → `emails.retornoCandidato` e evento `email_enviado`; audita `RH_ETAPA_MOVIDA`. Staff **e** gestor da vaga.
  - `POST /api/rh/candidaturas/:id/eventos` `{ tipo, texto, nota, entrevistaEm, entrevistaLocal, entrevistadorId }` → staff e gestor.
  - `GET /api/rh/arquivos/:id` → resolve o dono (candidatura → vaga) e exige `podeVerVaga`; entrega com `Content-Type` do banco, `Content-Disposition: attachment; filename*=UTF-8''<nome>`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`; audita `RH_ARQUIVO_ABERTO` com IP (`req.ip`).

- [ ] **Step 1: Write the failing tests** —
  - rh cria candidatura manual com PDF → 201; `GET` do arquivo → 200, corpo igual ao enviado, cabeçalho `cache-control: no-store`, auditoria `RH_ARQUIVO_ABERTO`
  - envio com `.exe` renomeado → 400 `RH_ARQUIVO_INVALIDO` e **nenhum** candidato/candidatura no banco simulado
  - gestor da vaga A: `GET /api/rh/candidaturas/<de B>` → 404; `GET /api/rh/arquivos/<currículo de B>` → 404; move etapa na vaga A → 200
  - financeiro em qualquer rota de candidatura → 403
  - reprovar com `enviarRetorno: true` → evento `email_enviado` gravado (Mailer em modo log)
  - lista mascara e-mail (`a***@x.com`)
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** as rotas.
- [ ] **Step 4: Run** → PASS; suíte verde; consultas novas acrescentadas ao `rhSql.pg.test.js` → PASS em PG real.
- [ ] **Step 5: Commit** — `git commit -m "feat(rh): API de candidaturas, entrevistas e currículos"`

---

### Task 8: Tela de vagas, menu e perfil RH

**Files:**
- Create: `admin/rh-vagas.html`, `js/pages/admin__rh-vagas.js`
- Modify: `js/utils.js` (`initSidebar`), `js/auth.js` (`redirectToDashboard`), `admin/users.html` + `js/pages/admin__users.js` (opção/etiqueta "RH")

**Interfaces:**
- Consumes: Task 4 (API de vagas).
- Produces: página `admin/rh-vagas.html` (links para `rh-vaga.html?id=<vag_...>`).

Requisitos da tela (estrutura e estilos copiados de `admin/users.html`: sidebar, `topbar`, `card`, `modal-overlay`, `badge`; scripts `api-auth.js`, `csp-events.js`, `storage.js`, `auth.js`, `utils.js`, página; bloco `__cspScope` com os nomes usados em `data-on-*`):
- `auth.protect(['superadmin','admin','rh','tecnico','tech','financeiro'])`; quem não é staff vê só "Minhas vagas" (a API já filtra) e não vê o botão "Nova vaga".
- Filtros por situação; cartões/tabela com título, área, tipo, situação (etiqueta colorida), contagens por etapa, gestor, expira em.
- Modal criar/editar (campos da `rh_vagas`); ações por situação conforme a tabela da Task 3, com `motivo` obrigatório em "Pedir ajustes"/"Rejeitar"; botão "Aprovar" só aparece se `podeAprovar` vier `true` no item (a API devolve `permissoes: { editar, aprovar, gerir }` por vaga — acrescentar ao `GET /api/rh/vagas` da Task 4).
- Erros da API exibidos com `toast(titulo, error, 'error')`, sem alert().
- `initSidebar`: seção "RH" com link "Recrutamento" (`id="navRh"`, `href` relativo a `admin/rh-vagas.html`) para `superadmin|admin|rh`; para outros perfis, só se `GET /api/rh/vagas?minhas=1` devolver ao menos uma vaga. `roleLabels` ganha `rh: 'RH'` e `financeiro: 'Financeiro'`. Corrige a duplicação de "Sistema/Usuários": só injeta se não existir `a[href$="users.html"]`.
- `redirectToDashboard`: `role === 'rh'` → `admin/rh-vagas.html`.
- Usuários: opção `<option value="rh">RH</option>` nos selects de cadastro/edição/filtro e etiqueta `rh: '<span class="badge badge-blue">RH</span>'`.

- [ ] **Step 1: Write the failing check** — `node --check` dos JS novos/alterados e teste de CSP: `tests/rhTelas.test.js` lê `admin/rh-vagas.html` e afirma que **não** há `<script>` inline nem atributos `onclick=`, e que todo nome em `data-on-click="nome(` existe no bloco `__cspScope` do JS da página.
- [ ] **Step 2: Run** — `node --test tests/rhTelas.test.js` → FAIL (arquivos não existem).
- [ ] **Step 3: Implement** a tela e as alterações.
- [ ] **Step 4: Run** → PASS; suíte verde.
- [ ] **Step 5: Commit** — `git commit -m "feat(rh): tela de vagas, menu RH e perfil RH"`

---

### Task 9: Quadro de etapas da vaga

**Files:**
- Create: `admin/rh-vaga.html`, `js/pages/admin__rh-vaga.js`
- Modify: `cora-api/tests/rhTelas.test.js` (mesmas verificações para `rh-vaga.html`)

**Interfaces:**
- Consumes: Task 7 (API de candidaturas/eventos/arquivos).

Requisitos:
- Cabeçalho com dados da vaga e situação; colunas na ordem das etapas (sem "contratado" acionável na Fase 1: coluna visível, mas mover para ela mostra o aviso da API); cartões com nome, nota de aderência, dias na etapa, origem.
- Mover por menu "Mover para…" no cartão (sem arrastar na Fase 1); "Reprovado" abre modal com motivo obrigatório e caixa "Enviar e-mail de retorno ao candidato".
- Painel lateral da candidatura: contatos, mensagem, botão "Baixar currículo" (faz `fetch` com o token e baixa via `Blob`, pois a rota exige `Authorization`), linha do tempo de eventos, formulários "Anotação", "Agendar entrevista" (data/hora, local/link, entrevistador = lista de `/api/crm/equipe`), "Avaliar" (1–5 + comentário).
- Modal "Adicionar candidato" (só staff): campos da Task 7 + arquivo + "Enviar e-mail de confirmação"; envio com `FormData`.
- Página funciona com a vaga em qualquer situação; ações de criar candidatura só com vaga `aberta`.

- [ ] **Step 1: Write the failing check** — acrescentar `rh-vaga.html` às verificações de `rhTelas.test.js`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** a página.
- [ ] **Step 4: Run** → PASS; suíte verde.
- [ ] **Step 5: Commit** — `git commit -m "feat(rh): quadro de etapas e ficha da candidatura"`

---

### Task 10: Produção e verificação

**Files:**
- Modify: `docs/ERP-ATUALIZACAO-29-A-31-10-2026.md` → criar `docs/RH-FASE-1.md` (operação, endpoints, perfis, roteiro de teste) e copiar para o projeto (`claude/RH-FASE-1.md`)

- [ ] **Step 1: Validar em PG real** — `TEST_DATABASE_URL=... node --test tests/rhSql.pg.test.js` → PASS.
- [ ] **Step 2: Commit e push** (usuário, via GitHub Desktop) — todos os arquivos das Tasks 1–9 + doc.
- [ ] **Step 3: Conferir deploy** — VPS: `journalctl -u erp-deploy.service --since "-10min" | grep -E "Deploy|Falha|site:"` → `Deploy concluido`; `docker logs erp-app --since 5m | grep "ensureSchema\]"` → `N/N` sem `falhou`.
- [ ] **Step 4: Fumaça da API** — dentro do container, com token temporário (padrão de diagnóstico já documentado): `GET /api/rh/vagas` → 200; `POST /api/rh/vagas` sem token → 401.
- [ ] **Step 5: Roteiro no navegador** (usuário): criar um usuário de teste com perfil RH (recebe e-mail de acesso) → entrar → "Recrutamento" → criar vaga → enviar → (como Super Admin) aprovar → adicionar candidato com PDF → mover até "Proposta" → agendar e avaliar entrevista → baixar currículo → reprovar outro candidato com e-mail de retorno → conferir `logs_auditoria` (`RH_%`).
- [ ] **Step 6: Commit do doc** — `git commit -m "docs(rh): Fase 1 em produção"`

---

## Self-review (feito)

- **Cobertura da spec (Fase 1):** 3A vagas/aprovação → Tasks 3, 4, 8; 3C quadro/entrevistas/reprovação/manual → Tasks 6, 7, 9; perfis (5) → Tasks 3, 4, 7, 8; arquivos privados (1, 4B parcial) → Tasks 5, 7; e-mails → Tasks 2, 6; erros (9) → `RhError` em todas; testes PG real (10) → Tasks 1, 4, 7, 10. Banco de talentos (busca/convite) depende do consentimento vindo do site → **Fase 2**; vaga preenchida automática na contratação → **Fase 3**.
- **Nomes consistentes:** `podeVerVaga`, `podeAprovarVaga`, `transicaoVaga`, `salvarArquivo`, `lerArquivo`, `moverEtapa`, `registrarEvento`, `enviarEmail` usados com as mesmas assinaturas nas tasks consumidoras.
- **Ponto decidido aqui (não estava na spec):** gestor de área **pode baixar o currículo** das candidaturas das vagas dele (precisa avaliar), mas não cria candidaturas nem vê documentos/CPF (Fase 3).
