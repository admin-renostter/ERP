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

## Colocar no ar

1. **Transcrição** (uma vez), na VPS:
   ```bash
   cd /opt/renostter-erp
   docker compose -f docker-compose.transcricao.yml -p erp-transcricao up -d
   docker logs --tail 30 erp-transcricao
   ```
   Na primeira transcrição o modelo (~500 MB) é baixado. Se uma versão nova do speaches responder 404 para o modelo, baixe-o antes:
   `docker exec erp-app wget -qO- --post-data='' http://erp-transcricao:8000/v1/models/Systran/faster-whisper-small`
2. **Chave da IA das atas**: gere uma chave em console.anthropic.com (projeto só do ERP, com limite de gasto mensal) e grave no `.env` do ERP: `ANTHROPIC_API_KEY=...`. Opcional: `ATA_IA_MODELO` (padrão `claude-sonnet-5-5`).
3. **CRM**: o token em `CRM_API_TOKEN` precisa poder **criar tarefas** (escopo de escrita de integração, papel agent ou acima).
4. Deploy do ERP e do nginx (a rota `/api/reunioes` aceita até 121 MB e 10 min de envio).

## Variáveis

| Variável | Padrão | Para quê |
|---|---|---|
| `TRANSCRICAO_URL` | `http://erp-transcricao:8000` | Servidor Whisper |
| `TRANSCRICAO_MODELO` | `Systran/faster-whisper-small` | `medium` erra menos e é ~3x mais lento |
| `TRANSCRICAO_TIMEOUT_MIN` | 45 | Tempo máximo de uma transcrição |
| `ANTHROPIC_API_KEY` | — | IA das atas (sem ela, as reuniões esperam) |
| `ATA_IA_MODELO` | `claude-sonnet-5-5` | Modelo da ata |
| `REUNIOES_AUDIO_MAX_MB` | 120 | Tamanho máximo do áudio |
| `REUNIOES_DIR` | `uploads/reunioes` | Pasta dos áudios |
