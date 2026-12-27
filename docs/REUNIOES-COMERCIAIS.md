# Reuniões comerciais: gravação, ata pela IA e tarefas no CRM

Comercial integrado — Fase 2. Tela: **admin/reunioes.html** (menu "Reuniões comerciais", Admin e Super Admin).

## Como funciona

1. **Registrar a reunião** na tela, de três jeitos:
   - **Gravar agora** (navegador do computador ou do celular). Presencial grava o microfone. Online grava a **aba da chamada** (Meet, Zoom no navegador, Jitsi) junto com o microfone; só no Chrome ou Edge do computador.
   - **Enviar um áudio gravado** (gravador do celular, gravação local do Zoom): webm, ogg, m4a, mp3 ou wav, até 120 MB.
   - **Sem gravação: anotações** escritas à mão.
2. **Consentimento**: a gravação só é aceita com a caixa "O cliente concordou" marcada, depois de ler o texto em voz alta. O ERP guarda quem confirmou e quando. Sem consentimento, só anotações.
3. **Transcrição no próprio servidor** (Whisper, `docker-compose.transcricao.yml`). O áudio é **apagado logo depois** de virar texto.
4. **A IA escreve a ata** (Claude, chave própria do ERP): resumo, participantes, decisões, plano de ações (o quê, de quem, responsável, prazo), próximos passos, objeções, pedido de proposta e levantamento. Regra: só o que foi dito, sem inventar preço, prazo ou compromisso.
5. **Revisão**: o responsável recebe um e-mail, corrige a ata na tela e aprova.
6. **CRM**: cada ação da Renostter vira uma **tarefa no negócio** do CRM, com prazo e o link da ata. Ações do cliente ficam só na ata. Repetir o envio não duplica (chave de idempotência).

Situações: Na fila para transcrever → Escrevendo a ata → Aguardando sua revisão → Enviando ao CRM → Concluída (ou Erro, com "Tentar de novo").

## Guarda dos dados (LGPD)

| Dado | Onde | Por quanto tempo |
|---|---|---|
| Áudio | `uploads/reunioes` no servidor (600) | Apagado ao virar texto; sobra (falha) some em 7 dias (`REUNIOES_AUDIO_MAX_DIAS`) |
| Transcrição e anotações | tabela `reunioes` | 365 dias (`REUNIOES_TRANSCRICAO_DIAS`) |
| Ata aprovada | tabela `reunioes` | Enquanto existir; "Apagar reunião" remove tudo |
| Texto enviado à IA | Anthropic (API comercial) | Conforme os termos comerciais da Anthropic |

Rotinas: `reunioes.processar` (a cada 2 min) e `reunioes.retencao` (04:40).

## Ligação com o CRM comercial (Fase B, 17/12/2026)

- **Menu:** seção "CRM comercial" com "Funil" (abre o CRM) e "Reuniões comerciais".
- **Escolher o negócio:** busca pelo nome, e-mail ou telefone do contato (`GET /api/reunioes/crm/negocios`). O ERP consulta o CRM com o token de servidor (`/api/v1/contacts?search=` e `/api/v1/contacts/{id}/crm-summary`) e mostra os negócios de cada contato, abertos primeiro. Um único negócio aberto já vem escolhido. Colar o link do negócio também funciona.
- **Abrir pelo CRM:** o card do negócio (funil Orçamentos) tem o atalho "Gravar reunião (ERP)", que abre esta tela com `?email=&telefone=&nome=` do contato e faz a busca sozinho.
- **Depois da aprovação:** uma tarefa por ação da Renostter; se o cliente pediu proposta e nenhuma ação fala dela, a tarefa "Enviar proposta" (3 dias úteis depois da reunião). O negócio recebe o resumo no campo "Última reunião (ERP)" (`ultima_reuniao`); o CRM mescla `custom_fields` campo a campo, os outros campos ficam como estão. Campo recusado pelo CRM não desfaz as tarefas: a reunião conclui com aviso.
- **Limites desta versão do CRM:** sem notas pela API e sem leitura de um negócio isolado pelo token (`GET /leads/{id}` pede sessão de navegador).

## Ficha do cliente (Fase C, 17/12/2026)

- Tela `admin/cliente.html` (menu "CRM comercial" → "Ficha do cliente"); API `GET /api/ficha/busca` e `GET /api/ficha/:clienteId` (Admin e Super Admin).
- **Entrada:** busca por nome, CPF/CNPJ ou e-mail; `?id=`; ou o atalho "Ficha no ERP" do card do CRM (`?email=&documento=&nome=`).
- **Resumo do topo:** etapa no CRM (e tarefas abertas/atrasadas), contrato vigente, próxima visita, situação financeira (aberto, vencido, maior atraso) e última reunião.
- **Linha do tempo:** ERP (cadastro, negócio ganho, reuniões, contratos e eventos, cobranças, pagamentos, inadimplência, chamados, visitas, avaliações) + CRM lido na hora (negócios do contato, mudanças de etapa, demandas, tarefas concluídas). Registros automáticos do CRM ("esfriou", "reativação expirou") ficam de fora. Filtros: Comercial, Contrato, Financeiro, Atendimento.
- **`cliente_negocios`:** liga o cliente a todos os negócios do CRM; preenchida pelo negócio ganho e a cada abertura da ficha. Com o CRM fora do ar, a ficha sai só com o ERP e avisa.
- Código: `services/clientes/ficha.js`, `routes/ficha.js`, `js/pages/admin__cliente.js`; testes em `tests/fichaCliente.test.js`.

## Propostas comerciais no CRM (Fase D, 17/12/2026)

- CRM atualizado de 1.125.0 para **1.153.0** (17/12, 03h, `hostgator-setup-kit/update.sh --to v1.153.0`; backup completo em `/root/backups/crm/antes-1.153-*`; imagem 1.125.0 mantida para voltar).
- Módulo **Propostas comerciais** ligado na instalação (`/admin/sistema`) e na Renostter (Configurações › Propostas; validade padrão 15 dias).
- Modelos da Renostter: **Contrato de manutenção (PMOC)**, **Instalação de ar-condicionado** e **Manutenção corretiva e visita técnica**. Os `{{campos}}` (quantidade e tipo de aparelhos, local, frequência, prazos, forma de pagamento) são perguntados pela IA ou preenchidos pela pessoa; preço só na tabela de itens.
- **ERP lê a proposta aceita** (`services/crm/propostasCrm.js`, token `mcp:read`): no negócio ganho, o rascunho do contrato nasce dos itens e do total dela (PMOC = mensal; instalação/corretiva = pagamento único), com número, data do aceite, pagamento e condições nas observações. Sem proposta aceita ou CRM fora do ar: valor do negócio, como antes (com aviso).
- **Ficha do cliente:** propostas na linha do tempo e no quadro "Proposta" do topo.
- **Reuniões:** a tarefa "Enviar proposta" orienta a montar a proposta no próprio negócio.

## Colocar no ar

1. **Transcrição** (uma vez), na VPS:
   ```bash
   cd /opt/renostter-erp
   docker compose -f docker-compose.transcricao.yml -p erp-transcricao up -d
   docker logs --tail 30 erp-transcricao
   ```
   Na primeira transcrição o modelo (~500 MB) é baixado. Se uma versão nova do speaches responder 404 para o modelo, baixe-o antes:
   `docker exec erp-app wget -qO- --post-data='' http://erp-transcricao:8000/v1/models/Systran/faster-whisper-small`
2. **IA das atas** — escolha uma (a ata tem dados de clientes: nunca a IA gratuita de terceiros, decisão de 23/11):
   - **Local, sem custo (em uso desde 16/12/2026)**: modelo aberto na própria VPS; o texto não sai do servidor.
     ```bash
     docker compose -f docker-compose.ia-local.yml -p erp-ia-local up -d
     docker exec erp-ia-local ollama pull qwen2.5:7b-instruct     # ~4,7 GB, uma vez
     ```
     e no `.env` do ERP: `ATA_IA_PROVEDOR=local`. Mais lenta (minutos por ata) e menos precisa: a revisão antes de aprovar é ainda mais importante.
   - **Anthropic (paga)**: chave em console.anthropic.com (espaço só do ERP, com limite mensal), gravada com `erp-segredo ANTHROPIC_API_KEY`, e `ATA_IA_PROVEDOR=anthropic` (ou apague a linha). Depois disso o container `erp-ia-local` pode ser parado. Ao trocar, ajuste o texto de consentimento lido ao cliente (o texto passa a ir para a Anthropic).
3. **CRM**: o token em `CRM_API_TOKEN` precisa poder **criar tarefas** (escopo de escrita de integração, papel agent ou acima).
4. Deploy do ERP e do nginx (a rota `/api/reunioes` aceita até 121 MB e 10 min de envio).

## Variáveis

| Variável | Padrão | Para quê |
|---|---|---|
| `TRANSCRICAO_URL` | `http://erp-transcricao:8000` | Servidor Whisper |
| `TRANSCRICAO_MODELO` | `Systran/faster-whisper-small` | `medium` erra menos e é ~3x mais lento |
| `TRANSCRICAO_TIMEOUT_MIN` | 45 | Tempo máximo de uma transcrição |
| `ATA_IA_PROVEDOR` | `anthropic` | `local` (Ollama na VPS) ou `anthropic` |
| `ATA_IA_LOCAL_URL` | `http://erp-ia-local:11434` | IA local |
| `ATA_IA_LOCAL_MODELO` | `qwen2.5:7b-instruct` | Modelo local |
| `ATA_IA_LOCAL_CONTEXTO` | 32768 | Tokens que o modelo local lê de uma vez (~2 h de conversa) |
| `ATA_IA_LOCAL_TIMEOUT_MIN` | 60 | Tempo máximo de uma ata local |
| `ANTHROPIC_API_KEY` | — | IA das atas pela Anthropic (sem ela e sem `local`, as reuniões esperam) |
| `ATA_IA_MODELO` | `claude-sonnet-5-5` | Modelo da ata na Anthropic |
| `CRM_CAMPO_REUNIAO` | `ultima_reuniao` | Campo do negócio que recebe o resumo da reunião |
| `REUNIOES_AUDIO_MAX_MB` | 120 | Tamanho máximo do áudio |
| `REUNIOES_DIR` | `uploads/reunioes` | Pasta dos áudios |

## Fase E — implantação do cliente (onboarding)

Na ativação do contrato (assinatura digital ou em papel) o ERP cria 7 passos em `onboarding_passos`, com prazo em dias depois da assinatura:

| # | Passo | Quem | Prazo | Conclui sozinho quando |
|---|---|---|---|---|
| 1 | E-mail de boas-vindas | automático | dia 0 | o e-mail sai (SMTP) |
| 2 | Acesso ao portal do cliente | automático | dia 0 | convite criado e enviado no e-mail de boas-vindas (link de criar senha, 7 dias) |
| 3 | Cobrança automática ligada | automático | dia 0 | `contratos.cobranca_status = 'ativa'` |
| 4 | Equipamentos cadastrados | técnico da 1ª visita | 5 dias | há equipamento do cliente/contrato |
| 5 | Vistoria ou instalação com laudo | técnico da 1ª visita | 10 dias | um chamado do cliente aberto depois da assinatura é concluído |
| 6 | PMOC com RT e ART | responsável técnico | 15 dias | contrato com `pmoc_rt_nome` e `pmoc_art_numero` (só PMOC) |
| 7 | Primeira visita preventiva | automático | 30 dias | visita do contrato realizada (só contratos com visitas) |

- Prazos em Configurações do sistema › Implantação do cliente (`ONBOARDING_DIAS_*`). `ONBOARDING_ATIVO=false` desliga.
- Responsável: técnico do 1º chamado do cliente depois da assinatura (prefere o chamado da visita do contrato); sem técnico, "Administrador". O PMOC fica com o RT do contrato quando preenchido.
- Rotina `contratos.implantacao` (minuto 23 de cada hora) confere os fatos. Na Ficha do cliente: quadro "Implantação" no topo e lista de passos com Concluir / Não se aplica (motivo obrigatório) / Reabrir (`POST /api/ficha/implantacao/:passoId`). Cada passo vira evento do contrato na linha do tempo.
- Atrasados entram no resumo diário das 07:30 (seção "Implantação atrasada").
- E-mail que não sai (SMTP desligado ou erro) deixa boas-vindas e portal como pendência, com o motivo.

## Painel comercial (aba "Comercial" do Painel executivo)

`GET /api/executivo/comercial?de=&ate=&funil=` (admin, superadmin, financeiro) — `services/comercial/painel.js`. Cinco blocos:

1. **Prospecção** (Sellbird): empresas achadas, e-mails enviados, respostas, respostas positivas, descadastros e se os envios estão pausados. O servidor grava os números acumulados em `prospeccao_diaria` às 07:05 e 19:05 (`/usr/local/sbin/sellbird-metricas-erp.sh`, cron `/etc/cron.d/sellbird-metricas-erp`; só contagens).
2. **Funil** (CRM): negócios novos por origem, conversão por etapa, tempo em cada etapa, parados agora, ganhos e motivos de perda. O CRM só guarda a etapa atual; por isso a rotina `crm.espelho_funil` (minuto 17 de cada hora) lê funis, etapas e negócios pelo MCP do CRM (`crm_list_pipelines`, `crm_list_stages`, `crm_list_leads`, token atual, só leitura) e anota cada entrada e saída de etapa em `crm_funil_historico`. Espelho em `crm_funil_espelho`.
3. **Reuniões** (ERP): reuniões, atas aprovadas, ações da Renostter abertas e vencidas por responsável (situação lida das tarefas do CRM).
4. **Propostas** (CRM): enviadas, valor, aceite, tempo da reunião à proposta.
5. **Resultado** (ERP): contratos assinados, receita recorrente nova, ticket médio, inadimplência dos clientes novos.

Taxas e médias só aparecem com 5 casos ou mais; abaixo disso o painel mostra a contagem e "sem dado suficiente".

## Fase 3 — e-mail de resumo e proposta em rascunho

- **Proposta em rascunho:** ao aprovar uma ata com "O cliente pediu proposta", o ERP cria a proposta no negócio do CRM (`POST /api/v1/proposals`) com os itens do levantamento (ou as linhas do pedido) e **preço em branco**. As condições padrão vêm do CRM. O modelo (PMOC, instalação, corretiva) e os preços ficam com a equipe, no CRM (escolher modelo pela API exige token de gerente). Se o negócio já tem um rascunho aberto, nada é criado. A tarefa "Enviar proposta" avisa que o rascunho já está lá.
- **E-mail de resumo:** na aprovação, o ERP monta o rascunho (sem IA, a partir da ata aprovada): cumprimento ao cliente, resumo, o que ficou combinado, próximos passos da Renostter e do cliente com prazo, prazo da proposta, próximo contato e assinatura. O destinatário vem do e-mail do contato no CRM. Fica na tela da reunião; a equipe edita e clica em "Enviar e-mail ao cliente" (`POST /api/reunioes/:id/email`). Sai pelo SMTP do ERP; se o SMTP não estiver configurado, nada é marcado como enviado. O envio é registrado no campo "Última reunião (ERP)" do negócio (data, destinatários e assunto). Um envio por reunião.
- Colunas novas em `reunioes`: `email_json`, `email_enviado_em`, `email_enviado_para`, `email_enviado_por`.

## Reuniões em vídeo com Google Meet - Fase 1: agendar (27/12/2026)

Na tela Reuniões comerciais, o modo **Agendar no Google Meet** cria o evento no Google Agenda com link do Meet, convida o cliente (e quem mais você indicar) e registra a reunião como **Agendada**. Na lista, "Entrar no Meet" abre a chamada e "Cancelar" remove o evento e avisa os convidados. Reuniões agendadas ou canceladas não entram na fila de transcrição nem na contagem de reuniões feitas do painel comercial.

Esta fase **só agenda**. A gravação automática do Meet, a busca do vídeo e a ata automática são a fase 2 (plano "Reuniões comerciais em vídeo"). Enquanto isso, a ata sai de "Enviar um áudio gravado" ou "Sem gravação: anotações".

Endpoints (Admin e Super Admin): `GET /api/reunioes/google/status`, `POST /api/reunioes/agendar`, `POST /api/reunioes/:id/cancelar-agendamento`.

### Ligar o ERP ao Google (uma vez, feito por você)

1. No [Google Cloud Console](https://console.cloud.google.com/), crie um projeto (ex.: "Renostter ERP") e ative a **Google Calendar API**.
2. Em "Tela de consentimento OAuth", configure o app. Conta Google Workspace: tipo *Interno*. Conta Gmail comum: tipo *Externo* em modo teste, com a sua conta como usuário de teste (a autorização vence a cada 7 dias nesse modo, então prefira Workspace).
3. Em "Credenciais", crie um **ID do cliente OAuth** do tipo *App para computador*. Anote o ID e a chave secreta.
4. No seu computador, na pasta `cora-api`: `GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node scripts/google-autorizar.js`. Abra o endereço mostrado, entre com a conta que vai organizar as reuniões e aceite. O terminal mostra o **refresh token** uma única vez.
5. Na VPS, grave os três valores com `erp-segredo` (nunca em chat, e-mail ou repositório) e reinicie o ERP:
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`. Opcional: `GOOGLE_CALENDAR_ID` (padrão `primary`, a agenda da conta autorizada).
6. A tela passa a liberar o modo Agendar. Se a autorização for revogada ou vencer, o ERP avisa na tela; rode o passo 4 de novo.

O convite sai em nome da conta autorizada. Use uma conta da empresa (ex.: comercial@), não uma pessoal.
