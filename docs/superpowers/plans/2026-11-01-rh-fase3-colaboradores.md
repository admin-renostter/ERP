# Módulo de RH — Fase 3 (Contratação, Colaboradores, Desligamento, Documentos) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mover um candidato para "contratado" cria o colaborador "em admissão"; o RH mantém a ficha, ativa (criando o usuário do ERP com convite), desliga (desativando o usuário e revogando sessões) e guarda documentos privados com auditoria de cada acesso.

**Architecture:** Nova tabela `rh_colaboradores` (CPF e salário cifrados com `crypto.js`), regras em `cora-api/services/rh/colaboradores.js`, rotas novas no mesmo `routes/rh.js` (padrão da Fase 1), criação de usuário extraída de `routes/crm.js` para `services/UsuarioService.js` e reutilizada. Telas `admin/rh-colaboradores.html` e `admin/rh-colaborador.html` + modal "Contratar" no quadro da vaga.

**Tech Stack:** Node 20 / Express 5, PostgreSQL 16, `node:test` com PG real (`TEST_DATABASE_URL`), multer 2, frontend CSP-safe (`data-on-*` + `window.__cspScope`).

**Spec:** `docs/superpowers/specs/2026-10-31-modulo-rh-design.md` — seções 2 (`rh_colaboradores`, `rh_arquivos`), 3D, 3E, 4B, 5 (perfis), 8 (Fase 3).

## Global Constraints
- Prefixo de id `col_`; `tenant_id TEXT NOT NULL DEFAULT 'tnt_default'`; tabela criada em `db/ensureSchema.js` (idempotente).
- `rh_colaboradores`: `nome`, `cpf_cifrado`, `cpf_final` (2 últimos dígitos), `email`, `telefone`, `cargo`, `area`, `tipo_contrato` (CLT/PJ/Estagio/Freelancer), `admissao` (DATE), `desligamento` (DATE), `motivo_desligamento`, `gestor_id`, `situacao` (em_admissao, ativo, afastado, ferias, desligado), `usuario_id` (UNIQUE, opcional), `perfil_erp` (tecnico, financeiro, rh, admin, nenhum), `candidatura_id` (UNIQUE, opcional), `salario_cifrado`, `created_at`, `updated_at`.
- CPF e salário: AES-256-GCM via `cora-api/crypto.js` (`encrypt`/`decrypt`, `DB_ENCRYPTION_KEY`); nunca em log, auditoria ou lista. Exibição mascarada `***.***.***-NN`.
- Documentos do colaborador: categorias `contrato, contrato_assinado, aso, documento_identidade, comprovante, certificado, outro`; PDF/JPG/PNG; até **10 MB**; download só RH/Admin/Super Admin com `Cache-Control: no-store`, `Content-Disposition: attachment`; cada abertura → `logs_auditoria` `RH_ARQUIVO_ABERTO`.
- Gestor de área (= `gestor_id` do colaborador) vê a ficha **sem** CPF, salário e documentos. Técnico/financeiro/cliente: nada.
- O usuário do ERP **não** é criado na contratação. Nesta fase, o RH conclui a admissão com "Ativar" (que cria o usuário e envia o convite); a Fase 3b automatiza isso após o contrato assinado.
- Contrato (`rh_contratos`), fila do n8n e Autentique ficam para a Fase 3b. O aviso opcional às demais candidaturas quando a vaga é preenchida também fica para depois.

## Review Focus
1. Contratar duas vezes a mesma candidatura (duplo clique) → um colaborador; a segunda resposta 409 `RH_JA_CONTRATADO`.
2. Ativar colaborador cujo e-mail já é de um usuário do ERP → vincula ao usuário existente (sem duplicar); e-mail de usuário na lixeira → 409 com a mensagem da tela de usuários.
3. Desligar colaborador vinculado → `usuarios.ativo = 0` e o token atual dele passa a receber 401.
4. CPF inválido (dígitos verificadores) ou já usado por outro colaborador ativo → 400/409, nada gravado.
5. Gestor de área abrindo a ficha via API → sem `cpf`, `salario`, `arquivos`; `GET /api/rh/arquivos/:id` de documento → 404.

---

### Task 1: Tabela e regras do colaborador

**Files:**
- Modify: `cora-api/db/ensureSchema.js` (tabela + índices `idx_rh_colab_situacao (tenant_id, situacao)`, `UNIQUE(usuario_id)`, `UNIQUE(candidatura_id)`)
- Create: `cora-api/services/rh/colaboradores.js`
- Modify: `cora-api/services/rh/storage.js` (`TIPOS_POR_CATEGORIA` + 7 categorias de documento → `[pdf, png, jpg]`; `LIMITE_DOCUMENTO = 10 MB`; `uploadDocumento` = multer `.single('arquivo')`, 10 MB)
- Modify: `cora-api/scripts/rotate-db-encryption-key.js` (incluir `rh_colaboradores.cpf_cifrado` e `salario_cifrado`)
- Test: `cora-api/tests/rhColaboradores.test.js`

**Interfaces — Produces:**
- `SITUACOES_COLAB`, `PERFIS_ERP = ['tecnico','financeiro','rh','admin','nenhum']`, `CATEGORIAS_DOC`
- `validarCpf(cpf: string) -> string` (só dígitos; lança `RH_CPF_INVALIDO` 400)
- `validarDadosColaborador(body, {parcial}) -> {campos}` (campos em claro; `cpf` → `cpf_cifrado` + `cpf_final`; `salario` → `salario_cifrado`)
- `colaboradorPublico(row, {verSensivel: bool}) -> object` (sem `*_cifrado`; `cpf_mascarado`; `salario` só se `verSensivel`)
- `podeVerColaborador(auditInfo, col)`, `podeVerSensivel(auditInfo)` (= staff RH)

- [ ] **Step 1: Testes** — `validarCpf('529.982.247-25')` → `'52998224725'`; `'111.111.111-11'` e `'123'` → `RH_CPF_INVALIDO`; `validarDadosColaborador({nome:'A', cpf:'52998224725', salario:'3500', tipo_contrato:'CLT', admissao:'2026-11-10', perfil_erp:'tecnico'})` devolve `cpf_final:'25'` e `cpf_cifrado` ≠ CPF e `decrypt(cpf_cifrado) === '52998224725'`; `perfil_erp:'x'` → 400; `colaboradorPublico(row,{verSensivel:false})` não tem `salario`, `cpf_cifrado`, `salario_cifrado` e tem `cpf_mascarado:'***.***.***-25'`; gestor (`gestor_id` = userId) pode ver, técnico qualquer não; `validarArquivo(PNG, 'aso', LIMITE_DOCUMENTO)` aceita e `validarArquivo(DOCX,'aso')` recusa; ensureSchema em PG cria a tabela (consulta `information_schema.columns`).
- [ ] **Step 2:** rodar `node --test tests/rhColaboradores.test.js` → FAIL.
- [ ] **Step 3:** implementar (CPF: algoritmo padrão dos dois dígitos verificadores; recusa 11 dígitos iguais).
- [ ] **Step 4:** PASS + suíte completa (`/tmp/rhtest.sh`).
- [ ] **Step 5:** commit `feat(rh): colaboradores — tabela, CPF/salário cifrados, categorias de documento`.

### Task 2: Contratação (candidatura → colaborador em admissão)

**Files:**
- Modify: `cora-api/services/rh/candidaturas.js` (`moverEtapa` para `contratado` → 409 `RH_USE_CONTRATAR` "Use o botão Contratar"; remove `RH_ETAPA_FASE3`; ajustar testes antigos que esperavam `RH_ETAPA_FASE3`)
- Modify: `cora-api/services/rh/colaboradores.js` (`contratar`)
- Modify: `cora-api/routes/rh.js` (`POST /candidaturas/:id/contratar`, `soStaff`)
- Test: `cora-api/tests/rhContratacao.test.js`

**Interfaces — Produces:** `contratar(db, {candidatura, vaga, candidato, dados, autorId, tenantId}) -> {colaborador, vagaPreenchida: bool}`.
- Pré-condição: candidatura em `proposta` (ou `entrevista`/`teste_tecnico`); final → 409 `RH_TRANSICAO_INVALIDA`.
- Sem transação no adaptador: insere o colaborador (UNIQUE `candidatura_id` → 409 `RH_JA_CONTRATADO`), depois `UPDATE rh_candidaturas SET etapa='contratado' ... WHERE id=? AND etapa=?`; se não mudou, apaga o colaborador e 409 `RH_TRANSICAO_INVALIDA`.
- Nome/e-mail/telefone vêm do candidato (o corpo pode corrigir); evento `etapa` com texto `Contratado — colaborador <col_id>`; auditoria `RH_CONTRATADO` (sem CPF/salário).
- Contratados da vaga ≥ `quantidade` → vaga `preenchida` + `encerrada_em` + `avisarVagasMudaram()`.

- [ ] **Step 1: Testes (PG real):** contratar de `proposta` → 201, colaborador `em_admissao`, `perfil_erp` gravado, candidatura `contratado`, nenhum usuário novo em `usuarios`; segunda chamada → 409 `RH_JA_CONTRATADO` e 1 colaborador; vaga `quantidade=1` vira `preenchida`, com `quantidade=2` continua `aberta`; candidatura `reprovado` → 409; CPF inválido → 400 e nada gravado; financeiro → 403; `POST /etapa {para:'contratado'}` → 409 `RH_USE_CONTRATAR`; auditoria não contém o CPF (`detalhes_json` não inclui os dígitos).
- [ ] **Step 2–4:** FAIL → implementar → PASS + suíte.
- [ ] **Step 5:** commit `feat(rh): contratar cria colaborador em admissão`.

### Task 3: Ficha, ativação e desligamento

**Files:**
- Create: `cora-api/services/UsuarioService.js` (extraído de `POST /equipe` em `routes/crm.js`, que passa a usá-lo)
- Modify: `cora-api/routes/crm.js`, `cora-api/routes/rh.js`, `cora-api/services/rh/colaboradores.js`
- Test: `cora-api/tests/rhColaboradoresRotas.test.js`

**Interfaces — Produces:**
- `UsuarioService.criarComConvite({ name, email, role, tenantId, criadoPor, clientId? }) -> { usuario, conviteEmail }` (lança `{status:409, message}` igual às mensagens atuais de e-mail duplicado/lixeira; mantém `tenant_users` e o convite `novo`).
- Rotas (`/api/rh`): `GET /colaboradores?situacao=&busca=` (staff: todos; gestor: só os dele), `GET /colaboradores/:id` (ficha + `ultimosAcessos` aos documentos para staff), `PATCH /colaboradores/:id` (staff; campos de `validarDadosColaborador` parcial; não muda `situacao` para `desligado`), `POST /colaboradores/:id/ativar` (staff; `em_admissao` → `ativo`; `perfil_erp ≠ nenhum` e sem `usuario_id`: usuário existente ativo com o e-mail → vincula; senão `criarComConvite` com role = `perfil_erp`), `POST /colaboradores/:id/situacao {situacao: ativo|afastado|ferias}`, `POST /colaboradores/:id/desligar {data, motivo}` (motivo obrigatório; `usuarios.ativo=0` + `JWTBlacklistService.revokeAllForUser(usuario_id,'desligamento',autor)`), `POST /colaboradores/:id/cpf` (staff; devolve o CPF completo; auditoria `RH_CPF_VISUALIZADO`).
- Auditoria: `RH_COLABORADOR_EDITADO`, `RH_COLABORADOR_ATIVADO`, `RH_DESLIGADO`.

- [ ] **Step 1: Testes:** lista do RH mostra `cpf_mascarado` e nunca `cpf_cifrado`; gestor vê só o dele e sem `salario`; técnico → 403; ativar com `perfil_erp:'tecnico'` cria usuário `tecnico` com `must_change_password=1` e e-mail em modo log; ativar com e-mail de usuário existente vincula sem criar; e-mail de usuário excluído → 409; desligar sem motivo → 400; desligar vinculado → `usuarios.ativo=0` e chamada com o token antigo do usuário em `/api/rh/vagas` → 401 (usar `checkRevokedToken` no app de teste); `POST /cpf` devolve os dígitos e grava `RH_CPF_VISUALIZADO`; `POST /equipe` do CRM continua passando nos testes existentes.
- [ ] **Step 2–4:** FAIL → implementar → PASS + suíte.
- [ ] **Step 5:** commit `feat(rh): ficha do colaborador, ativação com usuário e desligamento`.

### Task 4: Documentos privados

**Files:** Modify `cora-api/routes/rh.js`; Test `cora-api/tests/rhDocumentos.test.js`

**Interfaces — Produces:** `POST /colaboradores/:id/arquivos` (staff; multipart `arquivo` + `categoria`), `GET /colaboradores/:id/arquivos` (staff; lista sem `caminho`), `DELETE /arquivos/:id` (staff; `removido_em`, arquivo apagado do disco; `RH_ARQUIVO_REMOVIDO`), `GET /arquivos/:id` estendido: `dono_tipo='colaborador'` exige staff (gestor → 404).

- [ ] **Step 1: Testes:** PDF 1 KB categoria `aso` → 201; `.exe` → 400; 10 MB + 1 → 413; categoria inválida → 400; download pelo RH → 200 com `no-store`/`attachment` e grava `RH_ARQUIVO_ABERTO`; gestor → 404; após `DELETE`, download → 404; `GET /colaboradores/:id` traz `ultimosAcessos` com o acesso feito.
- [ ] **Step 2–4:** FAIL → implementar → PASS + suíte.
- [ ] **Step 5:** commit `feat(rh): documentos privados do colaborador com auditoria`.

### Task 5: Telas

**Files:**
- Create: `admin/rh-colaboradores.html`, `js/pages/admin__rh-colaboradores.js` (lista com busca/filtro por situação; cards com cargo, área, situação, admissão)
- Create: `admin/rh-colaborador.html`, `js/pages/admin__rh-colaborador.js` (ficha: dados + editar; "Ver CPF"; situação; Ativar; Desligar com modal de data/motivo; documentos com upload/baixar/remover; últimos acessos)
- Modify: `admin/rh-vaga.html`, `js/pages/admin__rh-vaga.js` (mover para "Contratado" abre modal Contratar: cargo, área, tipo, admissão, gestor, salário, CPF, perfil do ERP; sucesso → link para a ficha)
- Modify: `js/utils.js#injetarLinkRh` (link "Colaboradores" para staff RH)
- Test: `cora-api/tests/rhTelas.test.js` (novas páginas na lista; todo `data-on-*` tem `def` no escopo CSP; sem `onclick=`/`<script>` inline)

- [ ] **Step 1:** acrescentar as páginas ao teste de telas → FAIL.
- [ ] **Step 2:** implementar no padrão visual de `admin/rh-vagas.html` (mesmos componentes `card`, `badge`, `modal`).
- [ ] **Step 3:** PASS + suíte; abrir as telas num navegador headless (Playwright) com a API de teste e conferir que carregam sem erro de console.
- [ ] **Step 4:** commit `feat(rh): telas de colaboradores e contratação`.

### Task 6: Documentação e publicação
- [ ] `docs/RH-FASE-3.md` (o que muda, perfis, roteiro de teste: contratar → ficha → ativar → login do novo usuário → documento → desligar → login recusado) + doc do projeto `claude/RH-FASE-3.md`.
- [ ] Revisão final (subagente) sobre `git diff <base>..HEAD`; corrigir críticos/importantes.
- [ ] Patch para a pasta do usuário, commit/push pelo GitHub Desktop, conferir em produção.
- [ ] **Lembrar o responsável:** atualizar o repositório `Site-Renostter` no GitHub com o código da Fase 2 (hoje só na VPS).
