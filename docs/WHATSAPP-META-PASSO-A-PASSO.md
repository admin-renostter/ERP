# WhatsApp oficial (Meta Cloud API) — passo a passo

O ERP manda pelo WhatsApp: visita agendada, lembrete da visita (dia anterior, 17h05), cobrança
emitida e convite de avaliação (NPS). Só para clientes com **autorização de WhatsApp** marcada no
cadastro (LGPD + regra da Meta). Quem responde **SAIR** deixa de receber automaticamente.
Enquanto o WhatsApp estiver desligado, essas mensagens continuam indo por e-mail.

Você faz o cadastro e os logins; os tokens você digita só no script da VPS (nunca no chat).

## 1. Conta e número (Meta Business)

1. Acesse **business.facebook.com** com a conta da empresa e confirme os dados da Renostter
   (Configurações do negócio → Informações). A verificação do negócio libera limites maiores de envio.
2. Em **developers.facebook.com → Meus apps → Criar app**, escolha o tipo **Empresa (Business)**,
   ligue ao portfólio da Renostter e adicione o produto **WhatsApp**.
3. Em **WhatsApp → Configuração da API**, adicione o número da empresa. Ele **não pode** estar
   em uso no aplicativo WhatsApp/WhatsApp Business do celular (se estiver, apague a conta do app antes).
4. Anote o **ID do número de telefone** (*Phone number ID*, só dígitos).

## 2. Token permanente (usuário do sistema)

1. **Configurações do negócio → Usuários → Usuários do sistema → Adicionar** (função: Admin).
2. **Atribuir ativos**: o app criado (controle total) e a conta do WhatsApp.
3. **Gerar token**: app = o seu; validade = **Nunca expira**; permissões
   `whatsapp_business_messaging` e `whatsapp_business_management`.
4. Copie o token para um gerenciador de senhas (ele só aparece uma vez).
5. No app: **Configurações do app → Básico → Chave secreta do app** (*App Secret*): copie também.

## 3. Os 4 modelos de mensagem

**WhatsApp Manager → Ferramentas da conta → Modelos de mensagem → Criar modelo.**
Para cada um: categoria **Utilidade**, idioma **Português (BR)**, nome exatamente como abaixo.
Os números `{{1}}`, `{{2}}`… precisam ficar nesta ordem (é a ordem que o ERP envia).
Rodapé sugerido em todos: `Responda SAIR para não receber mais mensagens.`

### `renostter_visita_agendada`
> Olá, {{1}}! Agendamos seu atendimento para {{2}} com o técnico {{3}} (chamado {{4}}). Se precisar remarcar, responda esta mensagem.

Exemplos para a Meta: {{1}} `Padaria Pão Quente` · {{2}} `10/12/2026 às 09:00` · {{3}} `Carlos Lima` · {{4}} `4101`

### `renostter_lembrete_visita`
> Olá, {{1}}! Lembrete: amanhã, {{2}}, o técnico {{3}} vai até você. Qualquer imprevisto, responda esta mensagem.

Exemplos: {{1}} `Padaria Pão Quente` · {{2}} `10/12 às 09:00` · {{3}} `Carlos Lima`

### `renostter_cobranca`
> Olá, {{1}}! Sua cobrança de {{2}} vence em {{3}}. Para pagar, acesse: {{4}} Obrigado pela confiança!

Exemplos: {{1}} `Padaria Pão Quente` · {{2}} `R$ 900,00` · {{3}} `10/12/2026` · {{4}} `https://www.asaas.com/i/exemplo`

### `renostter_avaliacao`
> Olá, {{1}}! Concluímos o chamado {{2}}. Leva 1 minuto nos avaliar: {{3}} Sua opinião nos ajuda a melhorar.

Exemplos: {{1}} `Padaria Pão Quente` · {{2}} `4101` · {{3}} `https://erp.renostter.com/crm/avaliar.html#t=exemplo`

A aprovação costuma sair em minutos ou algumas horas. Se algum nome tiver que ser diferente,
dá para apontar no `.env` (`WHATSAPP_MODELO_VISITA_AGENDADA=...`, `..._LEMBRETE_VISITA`,
`..._COBRANCA_EMITIDA`, `..._NPS_CONVITE`).

## 4. Gravar no ERP

**Pela tela (recomendado):** entre como Super Admin → menu **Configurações do sistema** → grupo
**WhatsApp oficial (Meta)**:
- cole o *Phone number ID*, o token permanente e o *App Secret* e clique **Salvar**
  (os tokens ficam criptografados e não aparecem de novo);
- clique **Gerar token de verificação** e copie o valor mostrado (passo 5);
- clique **Testar conexão com a Meta** — deve aparecer o nome e o número da empresa;
- só depois de os 4 modelos estarem aprovados, mude **Enviar mensagens pelo WhatsApp** para **Ligado** e salve.

Vale na hora, sem reiniciar. Alternativa pelo servidor: `sudo bash /opt/renostter-erp/scripts/configurar-erp.sh`
(grava no .env; o que estiver salvo na tela tem prioridade).

## 5. Webhook (respostas e "SAIR")

No app: **WhatsApp → Configuração → Webhook → Editar**
- URL de callback: `https://erp.renostter.com/api/webhooks/whatsapp`
- Token de verificação: o que a tela (ou o script) mostrou
- Depois de verificar, **assine o campo `messages`**.

## 6. Autorizar os clientes e testar

1. No ERP, em **Clientes**, abra o cadastro, confira o celular e marque **Autoriza WhatsApp**
   (só com o consentimento do cliente).
2. Teste com o seu próprio número cadastrado como cliente: agende um chamado na **Agenda**
   — a mensagem "visita agendada" chega em até 1 minuto.
3. Acompanhe no **Painel executivo**, quadro **Mensagens** (WhatsApp ligado/desligado, enviadas, falhas).
