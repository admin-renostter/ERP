# n8n do RH (Fase 3b)

O n8n cuida de **quando** avisar; o ERP decide **para quem e o quê** e envia os e-mails pelo SMTP dele.
O n8n não guarda credencial de e-mail nem acessa o banco: só recebe eventos assinados do ERP e chama
rotas internas do ERP assinadas com o mesmo segredo (`RH_EVENTS_SECRET`).

| Fluxo (arquivo) | Disparo | O que faz |
|---|---|---|
| `rh-contratacao.json` | `rh.contratacao.confirmada` | Gera o PDF do contrato e avisa o RH para revisar |
| `rh-contrato-enviado.json` | `rh.contrato.enviado` | E-mail com o link de assinatura → 2 dias: lembrete → +3 dias: lembrete e aviso ao RH (cada passo só sai se o contrato ainda estiver "enviado") |
| `rh-contrato-assinado.json` | `rh.contrato.assinado` | Boas-vindas, aviso ao gestor e checklist de admissão ao RH |
| `rh-contrato-encerrado.json` | `rh.contrato.recusado` / `rh.contrato.expirado` | Avisa o RH que a contratação foi desfeita |

Todos começam conferindo a assinatura do ERP (`X-RH-Timestamp` + `X-RH-Signature`, 10 min de tolerância).
Os JSON são gerados por `node n8n/gerar-fluxos.js` — edite o gerador, não os JSON.

## Instalação na VPS (uma vez)
```bash
cd /opt/renostter-erp
# segredos gerados na própria VPS (não aparecem na tela)
umask 077
[ -f n8n/.env ] || { printf 'N8N_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" > n8n/.env; }
grep -q '^RH_EVENTS_SECRET=' n8n/.env || grep '^RH_EVENTS_SECRET=' .env >> n8n/.env
docker compose -f docker-compose.n8n.yml -p erp-n8n up -d
docker exec erp-n8n n8n import:workflow --separate --input=/fluxos
for id in rhContratacao001 rhContratoEnvi01 rhContratoAssi01 rhContratoEnce01; do docker exec erp-n8n n8n publish:workflow --id=$id; done
docker restart erp-n8n
```
No `.env` do ERP: `N8N_WEBHOOK_URL=http://erp-n8n:5678/webhook/rh` e o mesmo `RH_EVENTS_SECRET`.

## Atualizar os fluxos
Depois de um deploy que mudou `n8n/workflows/`, rode de novo as linhas `import:workflow`, `publish:workflow` e `docker restart erp-n8n`.

## Ver a tela (opcional)
`ssh -L 5678:127.0.0.1:5678 root@<vps>` e abra http://localhost:5678 (no primeiro acesso o n8n pede para criar a conta de dono).
Em **Executions** aparecem as esperas de lembrete e eventuais erros.

## Sem n8n
O ERP funciona igual: os eventos ficam na fila (`rh_eventos_saida`) e o RH gera, envia e acompanha o contrato pela ficha.
