# Monitor externo (uptime)

O ERP já se vigia por dentro (Onda 0: `vigiarProcesso`, rotinas com alerta por e-mail). Mas se a VPS inteira cair,
ninguém de dentro avisa. Um monitor **de fora** resolve isso.

## Sugestão: UptimeRobot (plano grátis, checagem a cada 5 min) ou Better Stack

Crie os monitores (você faz o cadastro e o login; nenhum token do ERP é necessário):

| Nome | Tipo | URL | Esperado |
|---|---|---|---|
| ERP — app e banco | HTTP(s) / keyword | `https://erp.renostter.com/health/ready` | status 200 |
| ERP — tela de login | HTTP(s) / keyword | `https://erp.renostter.com/crm/` | status 200 |
| Portal do cliente | HTTP(s) | `https://erp.renostter.com/portal/` | status 200 |
| CRM | HTTP(s) | `https://crm.renostter.com` | status 200 |
| Certificado | SSL expiry | `erp.renostter.com` | aviso 14 dias antes |

- `/health/ready` responde 503 quando o banco não responde — o monitor pega "app no ar mas banco fora".
- O `/health` tem limite de 60 req/min por IP: checagem a cada 1–5 min está folgada.
- Alertas: e-mail + app no celular (Telegram/WhatsApp se o serviço oferecer).
- Opcional: página de status pública (ex.: `status.renostter.com` por CNAME) para clientes.

## Depois de criar

Derrube de propósito por 1 min num horário calmo (`docker stop erp-app` e `docker start erp-app`) e confira que o alerta chegou.
