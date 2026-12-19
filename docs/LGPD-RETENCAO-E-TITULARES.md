# LGPD: retenção de registros e pedidos de titulares

Documento operacional. Prazos e textos marcados como **proposta** dependem de revisão jurídica e da decisão sobre o encarregado de dados.

## 1. Retenção (rotina `lgpd.retencao_relatorio`)

Toda segunda às 07:50 o ERP **conta** quantos registros já passaram do prazo proposto. Ele **não apaga nada**. O resultado fica em `rotinas_execucoes` (tela Saúde do sistema, bloco de rotinas).

| Registro | Prazo proposto | Variável para ajustar |
|---|---|---|
| `logs_auditoria` (quem fez o quê) | 365 dias | `RETENCAO_LOGS_AUDITORIA_DIAS` |
| `security_events` (logins, bloqueios, IP) | 365 dias | `RETENCAO_SECURITY_EVENTS_DIAS` |
| `logs_integracao_cora` | 180 dias | `RETENCAO_LOGS_INTEGRACAO_CORA_DIAS` |
| `webhooks_recebidos` | 90 dias | `RETENCAO_WEBHOOKS_RECEBIDOS_DIAS` |
| `logs_notificacoes` | 180 dias | `RETENCAO_LOGS_NOTIFICACOES_DIAS` |

Já tratados por rotinas próprias: candidatos (30 dias, ou 6 meses com banco de talentos) e reuniões (áudio 7 dias, transcrição 365 dias).

**Ainda sem rotina:** clientes, contratos e cobranças. O prazo depende de obrigação fiscal e contratual (a proposta de 5 anos após o fim da relação precisa de confirmação jurídica) e de uma definição de "fim da relação". Não apagar nada até isso estar decidido.

**Para virar exclusão automática:** confirmar o prazo de cada linha, implementar a exclusão com teste e registrar a decisão neste documento.

## 2. Pedido de titular que não é cliente

Quem escreve para `privacidade@renostter.com.br` pode ser visitante do site, candidato ou contato de prospecção. Roteiro:

1. **Registrar** o pedido (data, nome, e-mail, o que pede). Prazo de resposta: 15 dias.
2. **Confirmar a identidade** respondendo ao mesmo e-mail e, se o pedido for de acesso ou exclusão, pedindo um dado que só a pessoa teria. Nunca enviar dados para um e-mail diferente do cadastrado.
3. **Procurar a pessoa** nestes lugares: CRM (contatos e negócios), ERP (clientes, chamados, reuniões), Sellbird (`data/exports` e lista de não contatar), caixa de e-mail comercial, Carreiras (candidatos) e conversas do WhatsApp.
4. **Responder** com o que existe, a finalidade e com quem foi compartilhado (acesso), ou corrigir/excluir (correção e exclusão). Exclusão de quem pediu para não ser contatado: manter apenas o e-mail na lista de "não contatar", para não escrever de novo.
5. **Guardar** a resposta e a data.

Cliente com portal: o autoatendimento já existe em `/lgpd/*` (exportar e pedir exclusão).

## 3. Operadores e transferência internacional (proposta)

Lista publicada na política de privacidade do ERP. Pendente: confirmar com o jurídico o mecanismo de transferência (cláusulas padrão ou decisão de adequação) para Anthropic, OpenAI, Google, Cloudflare e Brevo.

## 4. WhatsApp

Os provedores não oficiais (UAZAPI e Z-API) ficam **bloqueados** no ERP e só funcionam com `WHATSAPP_PERMITIR_NAO_OFICIAL=1`. Hoje o ERP não envia WhatsApp (provedor vazio e sem token). O caminho definido para o CRM é a API oficial da Meta.
