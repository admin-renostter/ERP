# Plano — tirar o CRM (DeskcommCRM) da VPS do ERP

**Situação hoje:** o CRM roda na mesma VPS, atrás do `erp-nginx` (`nginx/conf.d/crm.conf`), com o Supabase dele
(rede `deskcommcrm_supabase`) e o app em `172.31.250.10` na rede `crm-edge`. Os dois disputam CPU, memória e disco;
uma atualização ou pico de um afeta o outro.

**Decisão (Onda 3):** só preparar. O ERP já está pronto para falar com um CRM em outro servidor; a migração
é feita por você quando quiser, seguindo os passos abaixo. Nada muda até lá.

## O que liga os dois (tudo por HTTPS e configuração)

| Sentido | Como | Onde se configura |
|---|---|---|
| CRM → ERP (venda ganha) | `POST https://erp.renostter.com/api/webhooks/crm`, assinado (HMAC) | no CRM: URL do webhook; no ERP: `CRM_WEBHOOK_SECRET`, `CRM_WEBHOOK_TENANT` |
| ERP → CRM (avisos de status) | `PATCH {CRM_API_URL}/api/v1/leads/{id}` com token | ERP: `CRM_API_URL`, `CRM_API_TOKEN`, `CRM_ETAPA_*`, `CRM_CAMPO_ERP` |
| Navegador do CRM → API do ERP | CORS | ERP: `CRM_FRONTEND_URL` (lista de origens) |
| Tema Renostter no CRM | pacote servido pelo nginx em `crm.conf` | mover o bloco junto com o CRM |

Nenhuma parte do ERP depende de rede interna do CRM: como `CRM_API_URL` é um endereço público, trocar de servidor
não exige mudar código — só o DNS (ou a variável, se o endereço mudar).

## Passo a passo (quando decidir migrar)

1. **Novo servidor** (2 vCPU / 4 GB já atende o CRM + Supabase). Instalar Docker e o instalador do DeskcommCRM
   no modo com Caddy próprio (lá ele mesmo publica o HTTPS).
2. **Copiar os dados do CRM** — no servidor atual, com o CRM em manutenção (`crm-atualizando.inc` já mostra a página):
   - `pg_dump` do Postgres do Supabase do CRM (formato custom) e cópia do volume de storage;
   - restaurar no novo servidor e subir o CRM na mesma versão (`update.sh --to <tag atual>`).
3. **Testar pelo IP/hosts** do novo servidor: login, um lead, mover etapa.
4. **Virar o DNS** de `crm.renostter.com` para o novo IP no Cloudflare (registro A; não mexer no Email Routing do apex).
   TTL curto antes (5 min) para voltar rápido se precisar.
5. **No ERP** (`.env` da VPS do ERP), conferir — normalmente nada muda:
   - `CRM_API_URL=https://crm.renostter.com` (já é o padrão);
   - `CRM_FRONTEND_URL` continua com `https://crm.renostter.com`;
   - reiniciar `erp-app` só se alguma variável mudou.
6. **No CRM novo**, o webhook continua apontando para `https://erp.renostter.com/api/webhooks/crm` com o mesmo segredo.
7. **Teste ponta a ponta:** ganhar um lead de teste → cliente aparece no ERP; mudar chamado no ERP → etapa muda no CRM
   (Auditoria → Rotinas: `crm.avisos` sem falhas).
8. **Limpar a VPS do ERP** (depois de 7 dias estável): remover `nginx/conf.d/crm.conf` e `crm-atualizando.inc` do repositório,
   parar e remover os containers/volumes/redes do CRM (`crm-edge`, `deskcommcrm_supabase`), apagar `crm-*.pem` de `nginx/certs`.

## Volta atrás

Até o passo 8, o CRM antigo continua intacto: basta voltar o DNS para o IP da VPS do ERP.
