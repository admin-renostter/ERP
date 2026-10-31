# Módulo de RH — Fase 2: integração com o site de Carreiras (adendo à especificação)

**Data:** 31/10/2026 · **Status:** em revisão pelo responsável
**Altera:** `2026-10-31-modulo-rh-design.md`, seções 1 (arquitetura), 3A/3B (vagas e candidaturas) e 6 (migração).
**Sistemas:** ERP (`cora-api`) e site de Carreiras (Django 5.2, `admin-renostter/Site-Renostter`, pasta `django-trabalhe-conosco`, containers `renostter-web` e `renostter-worker`).

## 0. Decisões do responsável (31/10/2026)
| Tema | Decisão |
|---|---|
| Vagas entre ERP e site | **Fonte única no ERP, edição pelos dois painéis**: a vaga existe só no banco do ERP; o site exibe as vagas do ERP e o "Painel RH" do site cria/edita/aprova gravando direto no ERP. (Substitui o "desligar o Painel RH do site" da spec original.) |
| Identidade de quem age pelo Painel RH do site | **Pelo e-mail**: o usuário do Painel RH precisa ter usuário ativo no ERP com o mesmo e-mail; o ERP aplica as permissões dele. Sem conta no ERP: só consulta. |

**Sucesso significa:**
1. Vaga criada, editada, aprovada, pausada ou encerrada em qualquer um dos dois painéis aparece igual no outro em até 1 minuto (normalmente na hora).
2. O "Trabalhe Conosco" público mostra exatamente as vagas **abertas e não vencidas** do ERP.
3. Candidatura feita no site aparece no quadro de etapas do ERP (etapa "Recebido", origem "Site", com currículo e consentimento) e o site não guarda cópia depois de confirmada.
4. Regras de permissão e auditoria são as mesmas pelos dois caminhos (ex.: perfil RH não aprova a própria vaga; a auditoria registra o usuário real e "via site").
5. Se o ERP estiver fora do ar: o site público mostra a última lista conhecida de vagas e aceita candidaturas, que são entregues ao ERP quando ele voltar.

## 1. Arquitetura
```
Visitante ─► carreiras.renostter.com (Django)
               ├─ lista de vagas  ◄──── GET  /api/rh/integracao/vagas/publicas      (cache local 60 s)
               ├─ candidatura ────────► POST /api/rh/integracao/candidaturas        (worker django-q, com retentativa)
Recrutador ─► Painel RH do site
               ├─ listar/criar/editar ► GET|POST|PATCH /api/rh/integracao/vagas       (X-RH-Ator: e-mail)
               └─ ações ──────────────► POST /api/rh/integracao/vagas/:id/acao
ERP ──(vaga mudou)──► POST http://renostter-web:8000/integracao/erp/vagas-mudaram   (limpa o cache do site)
```
- Tudo pela rede Docker interna `renostter_renostter-net` (`http://erp-app:3000`); nada passa pela internet.
- **nginx do ERP devolve 404** para `/api/rh/integracao/` vindo de fora; o site não expõe `/integracao/erp/` publicamente (nginx/cloudflared do site bloqueia o caminho).
- **Autenticação servidor→servidor** (os dois sentidos): `X-RH-Timestamp` (Unix s), `X-RH-Signature` = HMAC-SHA256(`RH_INTEGRATION_SECRET`, `timestamp\nMÉTODO\ncaminho?query\nsha256(corpo)`), tolerância de 5 min; `X-Idempotency-Key` (UUID) obrigatório em POST de candidatura. Segredo de 64 hex no `.env` dos dois sistemas.
- **Ator:** cabeçalho `X-RH-Ator` com o e-mail do usuário logado no Painel RH. O ERP resolve para `usuarios` (ativo, não excluído); sem correspondência → só leitura (`GET`), escrita → 403 `RH_ATOR_SEM_CONTA`. As rotas de integração montam `req.auditInfo` com esse usuário e reutilizam **as mesmas funções de regra** da Fase 1 (`validarDadosVaga`, `transicaoVaga`, `podeVerVaga`, `podeAprovarVaga`). Auditoria grava o usuário real e `detalhes_json.via = "site"`.

## 2. Contrato da API de integração (ERP)
| Rota | Corpo/resposta | Regras |
|---|---|---|
| `GET /api/rh/integracao/vagas/publicas` | lista de vagas `aberta` e não vencidas: `id, titulo, descricao, requisitos, beneficios, area, local, modalidade, tipo_contrato, salario_tipo, salario_valor, expira_em, publicada_em` | sem ator; nunca devolve gestor, motivos ou contagens |
| `GET /api/rh/integracao/vagas` | igual ao `GET /api/rh/vagas` da Fase 1 (com `permissoes`) | filtrado pelas permissões do ator |
| `POST /api/rh/integracao/vagas`, `PATCH .../:id`, `POST .../:id/acao`, `POST .../:id/duplicar` | iguais às rotas da Fase 1 | ator obrigatório e com permissão |
| `POST /api/rh/integracao/candidaturas` | multipart: `dados` (JSON: `vaga_id, nome, email, telefone, cidade, linkedin, mensagem, banco_talentos, consentimento_versao, curriculo_texto, origem_ref`) + `curriculo` | vaga aberta (senão 409 `RH_VAGA_FECHADA`; com consentimento, entra como banco de talentos — Fase 5); idempotente por `X-Idempotency-Key` (repetição devolve o mesmo `{id}` com 200); arquivo validado antes de gravar; e-mail "Recebemos sua candidatura" sai do ERP |

**Mapeamento de campos** (site → ERP): `title→titulo`, `description→descricao`, `requirements→requisitos`, `benefits→beneficios`, `location→local`, `modality` (`Presencial/Remoto/Hibrido` → minúsculas), `contract_type` (igual), `compensation_type` (`a_combinar→a_combinar`, `valor_salarial→valor`, `pretensao_salarial→pretensao` **— novo valor aceito pelo ERP**), `compensation_value→salario_valor`, `area`, `expires_at→expira_em`. Situações do ERP aparecem no painel do site com os rótulos atuais do site (rascunho, em aprovação, ajustes, publicada/aberta, pausada, preenchida, rejeitada, arquivada/encerrada).

## 3. Mudanças no site de Carreiras
1. `careers/services/erp_client.py`: cliente HTTP assinado (timeouts 5 s; erros traduzidos para mensagens do painel).
2. **Lista pública e formulário** (`JobListView`, `ApplicationCreateView`): leem as vagas de `GET /vagas/publicas` com cache de 60 s; cache "última lista conhecida" usado se o ERP não responder. Filtros de busca/área/modalidade/contrato aplicados sobre a lista.
3. **Candidatura:** o formulário ganha a caixa opcional de banco de talentos e o texto de finalidade/prazo (link para a política de privacidade). A candidatura é gravada localmente como hoje e uma tarefa `django-q` envia ao ERP (retentativas 1, 5, 15, 60 min, depois de 6 em 6 h por 3 dias; falha final → e-mail ao responsável). Confirmado o recebimento: currículo local apagado (Supabase/`private_media`) e linha anonimizada. E-mails de candidatura do site deixam de ser enviados (o ERP envia).
4. **Painel RH do site** (`admin/vagas`, aprovações): as telas passam a chamar a API do ERP com `X-RH-Ator`; o modelo `Job` local deixa de ser usado. A tela "Candidaturas" do site passa a mostrar só o status de entrega ao ERP, com link para o quadro no ERP.
5. Endpoint interno `POST /integracao/erp/vagas-mudaram` (assinado) que limpa o cache.
6. Comando `exportar_para_erp` (simulação por padrão; `--apply` para gravar): envia as vagas locais não arquivadas e as candidaturas dentro do prazo (com currículo). Vagas guardam `origem_ref = "site:<id>"` no ERP para não duplicar se rodar de novo.

## 4. Mudanças no ERP
- `routes/rh-integracao.js` montado em `/api/rh/integracao` (fora do `authMiddleware` de JWT, em `CUSTOM_AUTH_PATHS`, com middleware próprio de assinatura + ator).
- `services/rh/integracao.js`: verificação HMAC, resolução do ator, serialização pública da vaga.
- `services/rh/vagas.js`: `SALARIO_TIPOS` aceita `pretensao`.
- Notificação "vaga mudou" ao site após toda criação/edição/ação (falha não bloqueia; o cache de 60 s cobre).
- nginx: `location ^~ /api/rh/integracao/ { return 404; }`.
- Candidatura via integração reaproveita `upsertCandidato`/`criarCandidatura`/`salvarArquivo` com a mesma proteção contra gravação pela metade.

## 5. Segurança e falhas
| Situação | Comportamento |
|---|---|
| Assinatura inválida, carimbo velho, sem ator para escrita | 401 / 401 / 403, sem efeito; registro em log |
| ERP fora do ar | site público usa a última lista; candidaturas ficam na fila; painel do site mostra "ERP indisponível, tente em instantes" |
| Mesmo envio repetido (rede instável) | idempotente: não duplica candidatura |
| Vaga fechou entre a listagem e o envio | 409; o site mostra mensagem amigável e mantém a candidatura no banco de talentos se houver consentimento (senão, descarta e avisa) |
| Usuário do painel sem conta no ERP | consulta liberada; criar/editar/aprovar bloqueado com aviso "peça ao administrador para criar seu acesso no ERP com este e-mail" |

## 6. Pré-requisitos e riscos
- **Versão do site na VPS = GitHub?** O último commit no GitHub é de 10/09/2026; conferir antes de alterar o código (diferenças viram o ponto de partida).
- Usuários do Painel RH do site com e-mail igual ao do ERP (lista a conferir).
- Deploy do site: hoje é manual na VPS (`/opt/renostter/deploy`); o plano inclui o passo a passo.

## 7. Testes
- ERP: assinatura (válida, adulterada, carimbo velho), ator (com e sem conta, perfil sem permissão), paridade das regras com as rotas da Fase 1, idempotência da candidatura, vaga fechada, arquivo inválido, lista pública só com abertas/não vencidas — em PostgreSQL real.
- Site: testes Django do cliente assinado, do cache com ERP fora do ar, da tarefa de retentativa e do comando de exportação (ERP simulado).
- Roteiro no navegador: criar no ERP → aparece no site; criar no Painel RH do site → aparece no ERP; aprovar de um lado → aparece do outro; candidatar-se no site → cai no quadro do ERP.
