# Monitor externo (uptime)

O ERP se vigia por dentro (rotinas com alerta por e-mail em `ALERTAS_EMAIL`). Se a VPS inteira cair,
ninguém de dentro avisa — por isso há dois vigias **de fora**:

## 1. GitHub Actions (já ativo, sem conta nova)

`.github/workflows/monitor.yml` roda a cada 10 minutos e confere:
- `https://erp.renostter.com/health/ready` (app + banco + Redis; 3 tentativas antes de alarmar);
- tela de login (`/crm/`) e portal do cliente (`/crm/portal/`);
- `https://crm.renostter.com/`;
- certificados HTTPS de erp. e crm. (alarma com menos de 14 dias).

Falhou → o GitHub manda **e-mail** ao dono do repositório. Confira em
GitHub → Settings (do seu perfil) → Notifications → **Actions**: marcado "Email" e
"Send notifications for failed workflows only". Rodar na hora: Actions → Monitor externo → Run workflow.
Os horários do GitHub podem atrasar alguns minutos; o GitHub pausa agendamentos em repositório sem
commits por 60 dias (reativar em Actions).

## 2. UptimeRobot (alerta no celular, a cada 5 min)

1. Crie a conta em uptimerobot.com (plano grátis) e instale o app no celular.
2. **+ New monitor** para cada linha (tipo *HTTP(s)*, intervalo 5 min):

| Nome | URL | Observação |
|---|---|---|
| ERP — app e banco | `https://erp.renostter.com/health/ready` | 503 = banco ou Redis fora |
| ERP — login | `https://erp.renostter.com/crm/` | |
| Portal do cliente | `https://erp.renostter.com/crm/portal/` | |
| CRM | `https://crm.renostter.com` | |

3. Em cada monitor: **Alert contacts** → e-mail + app (push). Em *Advanced*, ligue o aviso de
   **SSL expiry** no monitor do login.
4. Opcional: **Status page** pública (ex.: `status.renostter.com` por CNAME no Cloudflare).

O `/health` aceita 60 consultas/min por IP — os dois vigias juntos usam bem menos.

## Depois de criar

Num horário calmo, pare o app por 1 minuto na VPS (`docker stop erp-app && sleep 60 && docker start erp-app`)
e confira que os dois avisos chegaram.
