# CRM comercial (DeskcommCRM) → ERP

O CRM cuida de leads, funil e atendimento. Quando um negócio é **ganho** no CRM, ele avisa o ERP e o cliente é criado (ou atualizado) no cadastro de Clientes.

## Endpoint

`POST https://erp.renostter.com/api/webhooks/crm`

- Sem login: a autenticação é a assinatura do CRM (`X-Webhook-Signature: t=<seg>,v1=<hex>`, HMAC-SHA256 de `"<t>.<X-Webhook-Delivery>.<corpo cru>"` com `CRM_WEBHOOK_SECRET`). O cabeçalho legado `X-Deskcomm-Signature` não é aceito.
- Janela de 5 minutos (relógio por NTP nos dois servidores).
- Deduplicação persistente por `X-Webhook-Delivery` (tabela `crm_webhook_entregas`): retentativa e "Reenviar" não duplicam cliente; entrega que falhou pode ser reenviada.
- Respostas: `200` (`criado`, `atualizado`, `duplicado`, `ignorado`), `401` assinatura, `422` negócio sem nome, `503` integração não configurada.

## O que acontece com `lead.won`

1. Procura cliente existente, nesta ordem: mesmo contato do CRM (`clientes.crm_contato_id`) → e-mail → CPF/CNPJ (campo personalizado `cnpj`, `cpf`, `cnpj_cpf` ou `documento` do negócio) → telefone (sem o 55).
2. **Existe:** só completa o que está vazio (e-mail, celular, CPF/CNPJ, vínculo com o CRM); nunca sobrescreve o cadastro feito no ERP. Cliente excluído/inativo volta a ativo.
3. **Não existe:** cria com status `ativo`.
4. Em `dados_json.crm` ficam: id do negócio e do contato, título, valor (centavos), moeda, motivo do ganho, origem, data de fechamento e etiquetas.
5. Auditoria: `CRM_VENDA_GANHA_CLIENTE_CRIADO` / `CRM_VENDA_GANHA_CLIENTE_ATUALIZADO`.

Outros eventos chegam como `ignorado` (200) — ficam registrados para quando forem tratados.

## Configuração

**ERP (VPS do ERP):** gerar o segredo sem exibir e gravar no `.env`, depois recriar o app:

```bash
cd /opt/renostter-erp
grep -q '^CRM_WEBHOOK_SECRET=' .env || echo "CRM_WEBHOOK_SECRET=$(openssl rand -hex 32)" >> .env
docker compose ps --services          # confira o nome do serviço do app
docker compose up -d --force-recreate <serviço-do-app>
```

**CRM:** Automações → nova regra → gatilho **Negócio ganho** → ação **Avisar outro sistema (webhook)**:
- URL: `https://erp.renostter.com/api/webhooks/crm`
- Segredo: o valor de `CRM_WEBHOOK_SECRET` (copiar direto no servidor para o campo; não enviar por chat/e-mail).

## CRM na mesma VPS do ERP (atrás do erp-nginx)

O `erp-nginx` continua sendo a única entrada (80/443) e publica também `crm.renostter.com` (`nginx/conf.d/crm.conf`):

| Caminho | Destino |
|---|---|
| `/auth/v1`, `/rest/v1`, `/realtime/v1`, `/storage/v1`, `/functions/v1`, `/graphql/v1` | `supabase-envoy:8000` (rede `deskcommcrm_supabase`) |
| `/api/v1/webhooks/waha` | 403 (só pela rede interna) |
| todo o resto | app do CRM, `172.31.250.10:3000` (rede `crm-edge`) |

O CRM é instalado em `/opt/deskcommcrm` (o nome da pasta define a rede `deskcommcrm_supabase`) no modo `REVERSE_PROXY=npm`, com `PROXY_NETWORK_NAME=crm-edge` e `PROXY_NETWORK_APP_IP=172.31.250.10`.

### Ordem (uma vez)

1. **Host:** criar as redes `crm-edge` (172.31.250.0/24) e `deskcommcrm_supabase`, a pasta `/var/www/certbot` e um certificado provisório `nginx/certs/crm-*.pem` — antes do push que traz `crm.conf` (o deploy valida o nginx com a pasta de certificados).
2. **Push** deste commit; depois recriar só o nginx para ele entrar nas redes novas: `docker compose up -d --no-deps nginx` (o deploy automático só recria o app).
3. **Certificado real:** `certbot certonly --webroot -w /var/www/certbot -d crm.renostter.com` com `--deploy-hook` que copia para `nginx/certs/crm-*.pem` e recarrega o nginx (a renovação usa o mesmo gancho).
4. **Instalar o CRM** (`install-single-server.sh`).
5. Configurar o webhook de negócio ganho (seção "Configuração").
