# Módulo de RH — Especificação (design)

**Data:** 31/10/2026 · **Status:** em revisão pelo responsável
**Sistemas:** Renostter ERP (`erp.renostter.com`, Node/Express + PostgreSQL) e site de Carreiras (`carreiras.renostter.com`, Django 5.2 — `admin-renostter/Site-Renostter`, pasta `django-trabalhe-conosco`)
**Escopo desta especificação:** Recrutamento + Colaboradores (1ª entrega do RH), integração com o site de Carreiras e contrato automatizado via n8n.
**Fora do escopo (etapas futuras do RH):** férias, ponto, folha de pagamento, avaliações periódicas de desempenho com formulário, treinamentos.

---

## 0. Objetivo e critérios de sucesso

**Objetivo:** levar o RH para dentro do ERP, aproveitando o que já existe (usuários, convite por e-mail, auditoria, LGPD, multiempresa, chamados e avaliações), para que a contratação de uma pessoa e o desempenho dela na operação fiquem ligados num só sistema.

**Decisões do responsável (31/10/2026):**
| Tema | Decisão |
|---|---|
| Primeira entrega | Recrutamento **e** Colaboradores juntos |
| Divisão entre sistemas | **ERP central**; Carreiras vira só a vitrine pública |
| Retenção de quem não foi contratado | **Banco de talentos 6 meses** com consentimento; sem consentimento, 30 dias após encerrar |
| Acesso | **Novo perfil "RH"**; gestor de área só vê as vagas dele |
| Colaboradores | Ficha + vínculo com usuário, certificações com vencimento, documentos privados, painel de desempenho |
| Contratos | Fluxo automatizado com **n8n** (orquestração) + Autentique (assinatura), n8n **na própria VPS** |

**Sucesso significa:**
1. Toda candidatura feita no site aparece no ERP em até 1 minuto (ou assim que o ERP voltar, se estiver fora), sem duplicar e sem o Carreiras guardar cópia depois de confirmada.
2. O RH conduz a vaga do rascunho à contratação no ERP, com histórico completo e sem usar o painel antigo do Carreiras.
3. Contratar gera colaborador "em admissão", contrato enviado para assinatura e, após assinado, colaborador ativo + usuário do ERP com e-mail de acesso — sem digitação repetida.
4. Certificação vencida de técnico gera alerta antes do vencimento e aparece no despacho de chamados.
5. A ficha do técnico mostra desempenho calculado só com dados que o ERP registra, com acesso ao detalhe.
6. Dados de candidatos não contratados são anonimizados automaticamente nos prazos definidos.

---

## 1. Arquitetura e integração

```
 Candidato ──► carreiras.renostter.com  (Django, vitrine pública)
                 │ 1. lista vagas abertas   ◄── GET  /api/rh/publico/vagas         (ERP)
                 │ 2. recebe candidatura + currículo
                 └ 3. repassa ao ERP ──────► POST /api/rh/publico/candidaturas   (ERP)
                      servidor → servidor pela rede interna do Docker, chave + HMAC

 Equipe (RH, Admin, Super Admin, Gestor de área) ──► erp.renostter.com/crm/admin/rh-*.html

 ERP ──eventos assinados──► n8n (VPS, rede interna) ──chamadas com usuário de serviço──► ERP
 ERP ──► Autentique (assinatura)  ──webhook "assinado"──► ERP
```

- **Rede:** `erp-app`, `erp-nginx` e os containers do Carreiras já compartilham a rede Docker `renostter_renostter-net`. O Carreiras chama `http://erp-app:3000/api/rh/publico/...` diretamente; o n8n entra na mesma rede. Nenhuma dessas chamadas passa pela internet e nenhuma origem nova é liberada no CORS.
- **Bloqueio externo:** o nginx do ERP responde **404** para `/api/rh/publico/` e `/api/rh/integracao/` vindos da internet (essas rotas só existem para a rede interna).
- **Autenticação servidor → servidor (`/api/rh/publico/*`):**
  - Cabeçalhos: `X-RH-Key-Id`, `X-RH-Timestamp` (Unix, segundos), `X-RH-Signature` = HMAC-SHA256(`RH_INTEGRATION_SECRET`, `timestamp + "\n" + método + "\n" + caminho + "\n" + sha256(corpo)`), `X-Idempotency-Key` (UUID por candidatura).
  - Recusa: assinatura inválida (401), carimbo com mais de 5 min de diferença (401), corpo acima do limite (413). Repetição com a mesma `X-Idempotency-Key` devolve o mesmo resultado sem duplicar (200).
  - Segredo no `.env` dos dois sistemas (`RH_INTEGRATION_SECRET`, 64 caracteres hex); nunca em código ou log.
- **Armazenamento de arquivos:** volume privado do ERP `erp-uploads`, subpasta `/app/uploads/rh/<tenant>/<aaaa>/<mm>/<uuid>.<ext>` (nome aleatório; nome original só no banco). Já coberto pelo backup diário e pela cópia criptografada no Google Drive. O S3/B2 do ERP não está configurado; a camada de arquivos do RH fica isolada num serviço (`RhStorage`) para trocar de destino no futuro sem mexer no resto.
- **Padrões do ERP mantidos:** rotas em `cora-api/routes/rh.js` e `cora-api/routes/rh-publico.js`, regras em `cora-api/services/rh/*.js`, tabelas com `tenant_id` criadas pelo `db/ensureSchema.js`, auditoria em `logs_auditoria`, telas em `admin/rh-*.html` + `js/pages/admin__rh-*.js` (CSP sem `unsafe-inline`, eventos por `data-on-*`).

---

## 2. Modelo de dados

Todas as tabelas: `id TEXT PRIMARY KEY` (prefixos `vag_`, `cnd_`, `cdt_`, `evt_`, `col_`, `cer_`, `arq_`), `tenant_id TEXT NOT NULL DEFAULT 'tnt_default'`, `created_at`, `updated_at`. Índices em `tenant_id` e nas chaves de busca.

### `rh_vagas`
`titulo`, `descricao`, `requisitos`, `beneficios`, `area`, `local`, `modalidade` (presencial/remoto/hibrido), `tipo_contrato` (CLT/PJ/Estagio/Freelancer), `salario_tipo` (a_combinar/valor), `salario_valor`, `quantidade` (padrão 1), `gestor_id` → `usuarios.id`, `situacao` (rascunho, em_aprovacao, ajustes_solicitados, aberta, pausada, preenchida, encerrada, rejeitada), `motivo_ajuste`, `aprovada_por`, `aprovada_em`, `publicada_em`, `encerrada_em`, `expira_em` (DATE), `criada_por`, `origem_ref` (id da vaga no Carreiras, na migração).

### `rh_candidatos` (a pessoa)
`nome`, `email` (único por `tenant_id`, minúsculo), `telefone`, `cidade`, `linkedin`, `banco_talentos` (0/1), `consentimento_em`, `consentimento_versao`, `reter_ate` (TIMESTAMP), `anonimizado_em`.

### `rh_candidaturas`
`vaga_id`, `candidato_id`, `etapa` (recebido, triagem, entrevista, teste_tecnico, proposta, contratado, reprovado, desistiu), `etapa_desde`, `nota_aderencia` (0–100), `mensagem`, `curriculo_arquivo_id`, `curriculo_texto` (texto extraído, para busca e nota), `origem` (site, manual, indicacao, banco_talentos), `origem_ref` (id da candidatura no Carreiras), `idempotency_key` (único), `motivo_reprovacao`. Única por (`vaga_id`, `candidato_id`).

### `rh_eventos` (histórico da candidatura)
`candidatura_id`, `tipo` (etapa, anotacao, entrevista_agendada, entrevista_realizada, avaliacao, email_enviado, contrato), `etapa_de`, `etapa_para`, `texto`, `nota` (1–5), `entrevista_em`, `entrevista_local`, `entrevistador_id`, `autor_id`.

### `rh_colaboradores`
`nome`, `cpf_cifrado` (AES-256-GCM via `crypto.js`, mesma `DB_ENCRYPTION_KEY`), `cpf_final` (últimos 2 dígitos, para exibição mascarada), `email`, `telefone`, `cargo`, `area`, `tipo_contrato`, `admissao`, `desligamento`, `motivo_desligamento`, `gestor_id`, `situacao` (em_admissao, ativo, afastado, ferias, desligado), `usuario_id` → `usuarios.id` (único, opcional), `perfil_erp` (perfil a criar após assinatura: tech, financeiro, rh, admin ou nenhum), `candidatura_id`, `salario_cifrado` (opcional, cifrado).

### `rh_certificacoes`
`colaborador_id`, `tipo` (NR10, NR35, NR12, NR06, ASO, CNH, PMOC_ART, OUTRO), `nome_outro`, `numero`, `emitida_em`, `valida_ate` (DATE), `arquivo_id`, `alerta_30_em`, `alerta_7_em`, `alerta_0_em`.

### `rh_arquivos`
`dono_tipo` (candidatura, colaborador, certificacao, contrato), `dono_id`, `categoria` (curriculo, contrato, contrato_assinado, aso, documento_identidade, comprovante, certificado, outro), `nome_original`, `caminho`, `mime`, `tamanho`, `sha256`, `enviado_por`, `removido_em`.

### `rh_contratos`
`colaborador_id`, `candidatura_id`, `template_id` (→ modelos de contrato já existentes), `tipo` (clt, pj), `situacao` (rascunho, aguardando_aprovacao, enviado, assinado, recusado, expirado, cancelado), `pdf_arquivo_id`, `assinado_arquivo_id`, `autentique_id`, `enviado_em`, `assinado_em`, `aprovado_por`, `ultimo_lembrete_em`.

### `rh_eventos_saida` (fila de eventos para o n8n)
`tipo` (rh.contratacao.confirmada, rh.contrato.enviado, rh.contrato.assinado, rh.contrato.recusado, rh.certificacao.vencendo), `payload_json` (só IDs e o mínimo), `tentativas`, `proxima_tentativa_em`, `entregue_em`, `erro`.

### Alterações em tabelas existentes
- `usuarios.role`: novo valor `rh`; novo usuário de serviço `integracao-n8n` com perfil `integracao`.
- Script `rotate-db-encryption-key.js`: incluir `rh_colaboradores.cpf_cifrado` e `salario_cifrado`.
- Desempenho e acessos a arquivos não criam tabela: vêm de `chamados`, `avaliacoes` e `logs_auditoria`.

---

## 3. Fluxos

### 3A. Vaga
1. RH ou gestor cria a vaga (**rascunho**) e envia para aprovação (**em_aprovacao**).
2. Admin/Super Admin **aprova** (→ aberta), **pede ajustes** (→ ajustes_solicitados, com motivo) ou **rejeita**.
3. Vaga **aberta** e não vencida aparece em `GET /api/rh/publico/vagas`; o Carreiras consulta a cada 5 minutos (cache local). Pausada, preenchida, encerrada ou vencida sai do site no ciclo seguinte.
4. Duplicar vaga cria um rascunho com os mesmos dados.

### 3B. Candidatura (site → ERP)
1. Formulário do site como hoje + caixa opcional "Aceito ficar no banco de talentos da Renostter por 6 meses" + texto de finalidade/prazo com link para a política de privacidade.
2. Carreiras valida (PDF/DOC/DOCX, até 5 MB, limite de envios por IP já existente) e envia ao ERP: `multipart/form-data` com `dados` (JSON: vaga, nome, e-mail, telefone, cidade, LinkedIn, mensagem, consentimento, versão do texto, texto extraído do currículo, id de origem) + `curriculo` (arquivo).
3. ERP valida a assinatura e o tipo real do arquivo (assinatura de bytes, não só a extensão); acha ou cria o candidato pelo e-mail; cria a candidatura em **recebido**; grava o arquivo; calcula a nota de aderência (termos dos requisitos encontrados no texto — mesma lógica atual do Carreiras); define `reter_ate` provisório; envia ao candidato "Recebemos sua candidatura" (Brevo); avisa o RH no painel.
4. Resposta `201 {id}`. O worker do Carreiras (`django-q`) tenta de novo em caso de falha (1, 5, 15, 60 min, depois a cada 6 h por 3 dias, com alerta ao responsável). Confirmado o recebimento, o Carreiras apaga o arquivo e anonimiza a linha local.

### 3C. Triagem
- Quadro por vaga com colunas por etapa; mover grava `rh_eventos` (autor, de/para, data).
- Reprovar exige motivo; e-mail de retorno opcional com modelo.
- Entrevista: data/hora, local ou link, entrevistador; depois avaliação 1–5 e comentário.
- Cadastro manual de candidato (indicação), com upload do currículo.
- Banco de talentos: busca por texto e área entre candidatos com consentimento válido; "convidar para a vaga X" cria nova candidatura (origem banco_talentos).

### 3D. Contratação
1. RH move para **contratado** → formulário: cargo, área, tipo de contrato, data de admissão, gestor, salário/valor, CPF, perfil do ERP a criar (ou nenhum), modelo de contrato.
2. Numa transação: cria `rh_colaboradores` em **em_admissao**, cria `rh_contratos` em **rascunho**, grava evento e enfileira `rh.contratacao.confirmada`.
3. Se a quantidade de contratados atingiu `quantidade`, a vaga vira **preenchida**; candidaturas restantes recebem aviso opcional de encerramento.
4. O usuário do ERP **só é criado após o contrato assinado** (3F).

### 3E. Desligamento
RH informa data e motivo → colaborador **desligado**; usuário do ERP desativado na hora e sessões revogadas (mecanismo existente); ficha mantida pelo prazo legal (seção 5).

### 3F. Contrato automatizado (n8n + Autentique)
```
rh.contratacao.confirmada ─► n8n
  1. n8n → ERP: POST /api/rh/integracao/contratos/:id/gerar   (modelo CLT ou PJ preenchido → PDF)
  2. ERP: contrato "aguardando_aprovacao" → RH revisa o PDF e clica "Aprovar e enviar"
  3. ERP → Autentique (signatários: colaborador + representante); contrato "enviado"; evento rh.contrato.enviado
  4. n8n: avisa o candidato (e-mail e WhatsApp, se configurado) com o link
  5. n8n: 2 dias sem assinar → lembrete; 5 dias → lembrete + aviso ao RH; 10 dias → ERP marca "expirado"
Autentique ─► ERP (webhook existente, assinatura verificada)
  6. ERP: baixa o PDF assinado → rh_arquivos (contrato_assinado); contrato "assinado";
          colaborador "ativo"; se perfil_erp ≠ nenhum, cria usuário + e-mail de acesso; evento rh.contrato.assinado
rh.contrato.assinado ─► n8n
  7. boas-vindas ao colaborador, aviso ao gestor, checklist de admissão ao RH (ASO, EPI, eSocial/contabilidade)
Recusado ou expirado → candidatura volta para "proposta"; aviso ao RH.
```
- **ERP é dono** do modelo, do PDF, da chave do Autentique e dos dados; **n8n orquestra** prazos e notificações (editáveis pelo RH no editor do n8n).
- Modelos usam o módulo de modelos de contrato existente (`contract-templates`), com dois modelos novos: "Contrato de Trabalho (CLT)" e "Contrato de Prestação de Serviços (PJ)". **Textos devem ser revisados por advogado/contador antes do uso.**
- Pré-requisito: conta Autentique ativa (hoje o serviço está em modo de teste no ERP).

---

## 4. Colaboradores: certificações, documentos e desempenho

### 4A. Certificações
- Situação calculada: **válida**, **vence em até 30 dias**, **vencida**.
- Rotina diária (cron já existente das 07:00): alertas por e-mail ao RH e ao gestor em 30 dias, 7 dias e no dia; um alerta por marco (`alerta_*_em`); evento `rh.certificacao.vencendo` para o n8n.
- Despacho/atribuição de chamados: técnico com NR-10 ou NR-35 vencida aparece com aviso vermelho; atribuir mesmo assim exige justificativa, registrada em `logs_auditoria` (`RH_ATRIBUICAO_COM_NR_VENCIDA`). Sem bloqueio rígido.
- O técnico vê as próprias certificações no painel dele (somente leitura).

### 4B. Documentos
- Categorias: contrato, contrato assinado, ASO, documento de identidade, comprovante, certificado, outro. PDF/JPG/PNG, até 10 MB.
- Download só por `GET /api/rh/arquivos/:id` com perfil RH/Admin/Super Admin; confere SHA-256 antes de entregar; `Content-Disposition: attachment`; `Cache-Control: no-store`.
- Cada abertura → `logs_auditoria` (`RH_ARQUIVO_ABERTO`, IP real); a ficha mostra os últimos acessos.
- Gestor de área não vê documentos nem CPF.

### 4C. Painel de desempenho
Na ficha de colaborador vinculado a usuário técnico, por período (mês, trimestre, 12 meses):
| Indicador | Fonte |
|---|---|
| Chamados atendidos / concluídos | `chamados.tecnico_id` |
| SLA cumprido (%) e tempo médio | prazos registrados nos chamados |
| CSAT médio e quantidade | `avaliacoes` |
| Reaberturas em garantia (%) | chamados reabertos na garantia |
| Certificações em dia | `rh_certificacoes` |

Visão comparativa da equipe (SLA, CSAT) para RH e gestores. Todo número leva à lista de chamados que o compõe.

---

## 5. Segurança e LGPD

### Perfis
| Perfil | Acesso no RH |
|---|---|
| Super Admin, Admin | Tudo, incluindo aprovar vagas |
| RH | Tudo do módulo, exceto aprovar vagas criadas por ele mesmo |
| Gestor de área (usuário marcado como `gestor_id` da vaga) | Só candidaturas das vagas dele: etapas, entrevistas, avaliações; sem documentos, CPF, salário |
| Técnico | Só as próprias certificações |
| Financeiro, Cliente | Nada |
| `integracao` (usuário de serviço do n8n) | Só `/api/rh/integracao/*` |

- Telefone e e-mail mascarados em listas; CPF e salário cifrados.
- Auditoria: abrir arquivo, mudar etapa, contratar, desligar, exportar, anonimizar, aprovar contrato.

### Retenção (titular = candidato)
| Situação | Guarda até | Depois |
|---|---|---|
| Em andamento | Enquanto a vaga estiver aberta | — |
| Não contratado, sem banco de talentos | 30 dias após encerrar a vaga ou reprovar | Anonimização: nome, e-mail, telefone, LinkedIn e texto do currículo apagados; arquivo excluído; ficam etapa, datas e área para estatística |
| Não contratado, com banco de talentos | 6 meses após o encerramento (renovável com novo aceite) | Mesma anonimização |
| Contratado | Segue o prazo trabalhista do colaborador | — |
| Colaborador desligado | Prazo legal (a definir com a contabilidade; padrão 5 anos) | Anonimização manual após o prazo |

- Rotina diária `rh-retencao` (substitui `purge_expired_applications` do Carreiras).
- Exportar (JSON) e excluir a pedido do titular, integrados ao fluxo de LGPD existente.
- Política de privacidade (`privacidade.html`) recebe seção de recrutamento.

---

## 6. Migração do Carreiras
1. Comando Django `exportar_para_erp` (no Carreiras): lê vagas abertas e candidaturas dentro do prazo (`deleted_at IS NULL`), com currículo do Supabase ou de `private_media`, e envia pelas mesmas rotas de integração. Modo simulação (só contagens) antes do real.
2. Conferência no ERP (contagens e amostra).
3. Carreiras passa a ler vagas do ERP e a enviar candidaturas ao ERP (código novo no Carreiras: cliente HTTP assinado + tarefa `django-q`).
4. Só depois da confirmação do responsável: painel de recrutadores do Carreiras desativado (rotas `/admin/vagas`, `/admin/candidaturas`, `/admin/usuarios` removidas ou redirecionadas ao ERP); rotina de limpeza local mantida apenas para apagar cópias já confirmadas.

---

## 7. n8n na VPS
- Container `erp-n8n` (imagem oficial `n8nio/n8n`, versão fixa), rede `renostter_renostter-net`, banco próprio no `erp-postgres` (database `n8n`, usuário próprio), dados em volume `erp-n8n-data` incluído no backup.
- Painel em `n8n.renostter.com` pelo túnel/nginx existente, com acesso restrito (login do n8n + restrição de acesso na borda); webhooks do n8n só na rede interna.
- Recursos: VPS com 15 GB de RAM (13 GB livres), 6 CPUs, 177 GB livres em disco (verificado em 31/10/2026); limite do container 1 GB.
- Credenciais do n8n: chave de API do usuário `integracao-n8n` no ERP e SMTP do Brevo; segredo HMAC dos eventos (`RH_EVENTS_SECRET`) no `.env` dos dois.
- Fluxos versionados no repositório (`n8n/workflows/*.json`, sem credenciais).

---

## 8. Entrega em fases
| Fase | Entrega | Pronto quando |
|---|---|---|
| 1 | Perfil RH, tabelas, vagas com aprovação, quadro de etapas, entrevistas, cadastro manual, e-mails | RH conduz uma vaga de teste até "proposta" no ERP |
| 2 | Rotas públicas protegidas, integração do Carreiras (vagas + candidaturas com retentativa), consentimento, migração, desligamento do painel antigo | Candidatura feita no site aparece no ERP; Carreiras não guarda cópia |
| 3 | Contratação → colaborador (em admissão), ficha, desligamento, documentos privados | Contratar cria colaborador; documentos com auditoria de acesso |
| 3b | n8n na VPS, contratos CLT/PJ, Autentique, eventos, lembretes, ativação + usuário após assinatura | Contrato de teste assinado gera colaborador ativo e e-mail de acesso |
| 4 | Certificações com alertas, aviso no despacho, painel de desempenho | Certificação vencendo gera alerta; ficha mostra indicadores |
| 5 | Rotina de retenção, exportar/excluir a pedido, textos do formulário e da política | Candidato de teste é anonimizado no prazo |

Cada fase vai para produção pelo deploy automático, com testes passando e roteiro de verificação no navegador.

---

## 9. Tratamento de erros
- Integração: respostas padronizadas `{success, error, code}`; códigos `RH_SIGNATURE_INVALID`, `RH_TIMESTAMP_EXPIRED`, `RH_PAYLOAD_TOO_LARGE`, `RH_FILE_TYPE_INVALID`, `RH_VAGA_FECHADA`. Vaga fechada entre a listagem e o envio: candidatura aceita como "banco de talentos" se houver consentimento; senão, recusada com mensagem amigável no site.
- Eventos para o n8n: fila `rh_eventos_saida` com retentativa (1, 5, 15, 60 min, depois de hora em hora por 24 h); falha definitiva gera aviso ao RH no painel. O ERP nunca depende do n8n para concluir uma ação do usuário.
- Autentique fora do ar: contrato fica "aguardando_aprovacao" com aviso; botão "tentar de novo".
- E-mail: falha no envio não desfaz a ação; registra `email_enviado` com status.

## 10. Testes
- Unitários e de rota (`node --test`): permissões por perfil (incluindo gestor restrito à vaga), assinatura/carimbo/idempotência da integração, validação de tipo real do arquivo, movimentos de etapa e histórico, contratação transacional, criação do usuário só após assinatura, cálculo de situação das certificações e marcos de alerta, regras de retenção e anonimização, fila de eventos com retentativa.
- Consultas e `ensureSchema` validados em PostgreSQL 16 real antes de cada deploy.
- Carreiras: testes Django para o cliente HTTP assinado e a tarefa de retentativa (ERP simulado).
- Roteiro manual por fase no navegador.

## 11. Riscos e pré-requisitos
| Item | Tratamento |
|---|---|
| Textos de contrato CLT/PJ | Revisão por advogado/contador antes da fase 3b |
| Conta Autentique | Ativar antes da fase 3b |
| Versão do Carreiras na VPS diferente do GitHub (último commit 10/09/2026) | Comparar antes da fase 2 |
| Prazo de guarda de dados de ex-colaboradores | Confirmar com a contabilidade (padrão 5 anos) |
| WhatsApp nas notificações | Opcional; exige conta/API (fora do escopo se não houver) |
| eSocial | Continua com a contabilidade; o checklist só lembra |
