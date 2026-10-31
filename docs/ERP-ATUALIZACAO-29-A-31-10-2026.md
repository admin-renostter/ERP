# Renostter ERP — Atualização de 29 a 31/10/2026

**Continuação de:** `SEGURANCA-LOGIN-PRIMEIRO-ACESSO-E-INFRA.md` (24 a 28/10).
**Ambiente:** produção (`https://erp.renostter.com`, VPS `vps11226`) · **Repositório:** `admin-renostter/ERP` (privado)

> Registra o que mudou, por quê, como operar e como reverter. **Não contém senhas, tokens nem chaves.**

---

## 1. Resumo

| Antes | Agora |
|---|---|
| Rotina diária, alerta de garantia e relatórios de contratos falhavam no Postgres (`function date(unknown, unknown)`, `julianday`) | Tradução SQLite → Postgres completa em `db/postgres.js`; consultas validadas num PostgreSQL 16 real |
| Login, cadastro e logout não gravavam auditoria (colunas erradas em `logs_auditoria`) | Auditoria com usuário, ação e **IP real** (`ip_address`) |
| **Logout não revogava o token** (comando SQLite falhava em silêncio no Postgres) | Token revogado na hora (`jwt_revoked`), inclusive "sair de todos os dispositivos" |
| Rotas `clientes`, `approvals/count`, `cobrancas/kpis` com erro 500 (`column "tenant_id" does not exist`) | `tenant_id` em 20 tabelas e tabela `tenant_users` criadas automaticamente (`ensureSchema` 27/27) |
| Tela de Usuários, com falha na carga, "salvava" só no navegador (usuários fantasmas) | Sem carga do servidor a tela fica vazia e **recusa gravar**, com aviso |
| Sem envio de e-mail (SMTP não configurado) | Brevo (SMTP) com domínio `renostter.com` autenticado (DKIM + DMARC) |
| Usuário novo dependia de receber a senha `12345678` por fora | E-mail **"Seu acesso foi liberado"** com link de uso único (72 h) para criar a senha |
| "Esqueci minha senha" era de demonstração (mostrava o código na tela) | Link de uso único (1 h) por e-mail; resposta igual exista ou não a conta |
| Excluir usuário não existia | Lixeira (só Super Admin): excluir → restaurar ou apagar de vez |
| Cadastro vinha com perfil **Admin** marcado; sem opção Financeiro | Padrão **Técnico** (menor acesso); Financeiro disponível |
| Login exibia "credenciais de demo" com senhas públicas | Removido |
| Senhas do `.env` fracas e expostas no chat | `JWT_SECRET`, Postgres, Redis, `DB_ENCRYPTION_KEY` e `WEBHOOK_WEBHOOK_SECRET` trocados |
| Deploy revertia por um 502 de poucos segundos após o reload do nginx | Conferência final com 6 tentativas (5 s) antes de reverter |

---

## 2. Banco de dados

### 2.1 Tradução SQLite → Postgres (`cora-api/db/postgres.js`, função `adaptSqliteToPostgres`)
Aplicada em toda consulta quando `DB_DRIVER=postgres` (o modo SQLite não é afetado).

| SQLite | Postgres |
|---|---|
| `julianday(x)`, `julianday('now')`, `julianday('now','+7 days')` | `EXTRACT(EPOCH FROM ...)/86400.0` (dias; diferenças e comparações funcionam) |
| `date('now','+30 days')`, `date('now','-6 months')` | `CAST(CURRENT_DATE ± INTERVAL '...' AS DATE)` |
| `date('now','start of month')` | `CAST(date_trunc('month', CURRENT_DATE) AS DATE)` |
| `date(coluna)` | `CAST(NULLIF(CAST(coluna AS TEXT),'') AS DATE)` (texto vazio vira NULL) |
| `datetime('now', ±N)`, `strftime(...)` | `NOW() ± INTERVAL`, `TO_CHAR(...)` |
| `INSERT OR IGNORE` | `INSERT ... ON CONFLICT DO NOTHING` |
| `INSERT OR REPLACE` | `ON CONFLICT (id) DO UPDATE` |

`dbRun` repete sem `RETURNING id` quando a tabela não tem coluna `id` (ex.: `jwt_revoked`).
`ChamadoManager.js`: campos `diasRestantes` / `emGarantia` com nome preservado (antes chegavam em minúsculas).
`JWTBlacklistService.js`: `ON CONFLICT (jti)` (sintaxe aceita pelos dois bancos).

### 2.2 Ajustes automáticos (`cora-api/db/ensureSchema.js`, roda a cada subida do app — hoje 27 itens)
- `tenant_users` (vínculo usuário ↔ empresa) + índice; usuários ativos vinculados a `tnt_default`.
- `tenant_id TEXT DEFAULT 'tnt_default'` + índice em: clientes, contratos, cobranças, cobranças recorrentes, equipamentos, manutenções preventivas, checklist, faturas, itens de fatura, leads, cotações, itens de cotação, chamados, avaliações, aprovações pendentes, inventário, auditoria, notificações, webhooks recebidos, contratos gerados. Registros existentes ficam na empresa padrão.
- `usuarios.excluido_em`, `usuarios.excluido_por` (lixeira).
- Normalização de e-mail/login (minúsculas, sem espaços), exceto se criar duplicidade.

---

## 3. Usuários

### 3.1 Criação com e-mail de acesso
1. Admin cria o usuário em *Usuários → Novo usuário* (perfil padrão **Técnico**).
2. O servidor grava com senha inicial e troca obrigatória e envia o e-mail **"Seu acesso ao Renostter ERP foi liberado"** (`services/AccessInviteService.js`).
3. O e-mail **não leva senha**: leva o botão **Criar minha senha** → `/crm/trocar-senha.html#convite=<token>`.
   - Token = mesmo JWT da troca do 1º acesso (`aud renostter-pwd-change`), validade `INVITE_TOKEN_TTL` (padrão **72 h**).
   - **Uso único:** carrega a impressão do hash da senha atual; vale até a senha mudar (ou um novo reset).
   - O token fica depois do `#`: não aparece em log de servidor nem em `Referer`; a página o remove da barra de endereços.
4. Sem e-mail configurado ou com falha no envio, a tela avisa o admin e a pessoa ainda pode entrar com a senha inicial.
5. O ícone 🔑 (reset) envia "Sua senha foi redefinida" — serve para **reenviar o acesso**.

### 3.2 "Esqueci minha senha" (`POST /api/auth/forgot-password`, `forgot-password.html`)
- Envia "Redefinição de senha do Renostter ERP" com link de uso único válido por **1 h** (`FORGOT_TOKEN_TTL`).
- Resposta sempre igual (não revela se o e-mail existe); envio em segundo plano.
- Limites: 5 pedidos / 15 min por IP (app) + nginx `limit_req`; 1 envio a cada 2 min por conta.
- Contas inativas ou excluídas não recebem. A senha atual vale até a nova ser criada. Auditoria: `SENHA_ESQUECIDA_LINK_ENVIADO`.

### 3.3 Lixeira de usuários (só Super Admin)

| Ação | Rota | Efeito |
|---|---|---|
| Excluir (🗑️ na linha) | `DELETE /api/crm/equipe/:id` | Bloqueia o acesso, derruba as sessões, move para "Usuários excluídos" |
| Listar excluídos | `GET /api/crm/equipe?excluidos=1` | Nome, e-mail, perfil, data e quem excluiu |
| Restaurar | `POST /api/crm/equipe/:id/restaurar` | Volta ativo com senha inicial + troca obrigatória; envia "Seu acesso foi restaurado" |
| Apagar de vez | `DELETE /api/crm/equipe/:id/definitivo` | Remove o cadastro (exige digitar o e-mail); histórico de chamados e auditoria ficam |

Travas: ninguém exclui a própria conta nem o último Super Admin; excluído não pode ser editado/resetado antes de restaurar; criar com e-mail de um excluído orienta a restaurar. Auditoria: `USUARIO_EXCLUIDO`, `USUARIO_RESTAURADO`, `USUARIO_EXCLUIDO_DEFINITIVO`.

### 3.4 Outros
- Conta `joaopaulo_pmartins@outlook.com` promovida a **superadmin** (31/10).
- `tecnico@renostter.com` (demonstração, senha antes exibida no login) **desativado**; `admin@renostter.com` segue inativo.
- Lucas (`contato@renostter.com`) criado como **Admin** (decisão do responsável) e já com senha própria.
- Login ignora espaços/maiúsculas salvos no e-mail.

---

## 4. E-mail (Brevo)

- Conta Brevo: `adminrenostter@gmail.com`; SMTP liberado em 31/10.
- Domínio `renostter.com` **autenticado** e com marca (`email.renostter.com`): TXT `brevo-code`, DKIM `brevo1/brevo2._domainkey` (CNAME). DMARC existente mantido (`p=quarantine`, mais rígido que o sugerido). SPF do Zoho mantido (não é necessário para o Brevo: o DMARC passa pelo DKIM).
- Caixas `@renostter.com` continuam no **Zoho**.
- Remetente: `Renostter ERP <acesso@renostter.com>` (verificado). O remetente `adminrenostter@gmail.com` gera aviso de conformidade e não deve ser usado.
- Chave SMTP `erp-vps` (variante padrão), **vence em 31/10/2027**; também expira após 90 dias sem uso. Renovar: gerar chave nova no Brevo → trocar `SMTP_PASS` no `.env` → `docker compose up -d --force-recreate app`.
- Variáveis no `.env` do VPS: `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `APP_PUBLIC_URL=https://erp.renostter.com`.

```bash
docker logs erp-app 2>&1 | grep -E "SMTP configurado|\[Convite\]"     # envio e convites
```

---

## 5. Segredos trocados (31/10)

| Segredo | Como foi trocado | Efeito |
|---|---|---|
| `JWT_SECRET` | `openssl rand -hex 48` direto no `.env` | Todos precisaram entrar de novo |
| Senha do Postgres | `ALTER USER renostter ...` + `POSTGRES_PASSWORD` e `DATABASE_URL` | Sem interrupção perceptível |
| Senha do Redis | `REDIS_PASSWORD` e `REDIS_URL` + recriar `redis` e `app` | Contadores do login zerados |
| `DB_ENCRYPTION_KEY` | Nova chave de 40 caracteres; simulação mostrou **0** segredos criptografados | Nenhum dado a recriptografar |
| `WEBHOOK_WEBHOOK_SECRET` | `openssl rand -hex 32` | Integração Cora ainda não ativa |

- Verificado: só o `erp-nginx` (80/443) está exposto; Postgres e Redis apenas na rede interna do Docker; Adminer não roda; Portainer só em `127.0.0.1`.
- Os valores nunca foram exibidos na tela (gerados e gravados por `sed`/`printf`).
- ⏳ Apagar os `.env.bak-*` antigos (guardam valores já inválidos): `ls -1t .env.bak-* | tail -n +2 | xargs -r rm -f`.

### Script de troca da chave de criptografia (`cora-api/scripts/rotate-db-encryption-key.js`)
Dados criptografados hoje: `bancos_cadastrados.client_secret_encrypted` e `webhook_secret_encrypted`.
```bash
docker exec erp-app node scripts/rotate-db-encryption-key.js                       # simulação (não grava)
# chave nova em DB_ENCRYPTION_KEY_NEW no .env, então:
docker exec -e DB_ENCRYPTION_KEY_NEW="$(grep -m1 '^DB_ENCRYPTION_KEY_NEW=' .env | cut -d= -f2-)" \
  erp-app node scripts/rotate-db-encryption-key.js --apply                        # transação única
# depois: DB_ENCRYPTION_KEY = nova, apagar a linha _NEW e recriar o app
```
Aborta sem gravar se qualquer valor não abrir com a chave atual; confere cada valor novo antes do COMMIT; nunca imprime chaves nem segredos. Testado (3 segredos, chave errada recusada, recriptografia conferida).

---

## 6. Deploy

- `scripts/vps-auto-deploy.sh`: a conferência final (`site: HTTP 200`) passou a tentar **6 vezes com 5 s** antes de reverter. Em 31/10 o commit `82e2fbf` foi revertido por um 502 passageiro logo após o reload do nginx.
- O script instalado (`/usr/local/sbin/erp-auto-deploy`) é cópia: depois de mudar o arquivo no repositório, reinstalar:
```bash
cd /opt/renostter-erp && git fetch -q origin main && git show origin/main:scripts/vps-auto-deploy.sh > /tmp/erp-deploy.new \
  && bash -n /tmp/erp-deploy.new && install -m 0750 /tmp/erp-deploy.new /usr/local/sbin/erp-auto-deploy
```
- Commit marcado como falho não é tentado de novo **e não aparece no log**: conferir `cat /var/lib/erp-deploy/failed-commit` e `journalctl -u erp-deploy.service --since today | grep -E "Deploy|Falha"`; liberar com `rm -f /var/lib/erp-deploy/failed-commit`.

---

## 7. Lições operacionais

- **Console da ICP:** colar um bloco com `read` (pedir valor) junto com outros comandos faz o `read` consumir a linha seguinte. Colar em partes; "Entrada em lote" desligada.
- **Logs zeram** quando o container é recriado: coletar a mensagem de erro antes de recriar, ou reproduzir chamando a rota de dentro do container.
- **Nunca colar o `.env` no chat** (aconteceu em 31/10 → todos os segredos foram trocados).
- Diagnóstico de rota com erro, sem expor nada (token temporário gerado dentro do container):
```bash
docker exec erp-app node -e "
const {signAccessToken}=require('./middleware/authJWT');
const tk=signAccessToken({userId:'diag',role:'superadmin',name:'diag',tenantId:'tnt_default'});
(async()=>{for(const u of ['/api/crm/clientes','/api/approvals/count']){const r=await fetch('http://localhost:3000'+u,{headers:{Authorization:'Bearer '+tk}});console.log(r.status,u,(await r.text()).slice(0,200))}process.exit(0)})()"
```

---

## 8. Pendências

1. ✅ Deploy tolera 502 passageiro — script reinstalado no VPS (31/10, laço de 6 tentativas na linha 96).
2. ⏳ **Item 6 — Cora:** certificados reais (`CORA_CERT_PATH`/`CORA_KEY_PATH` ainda `dummy`) e `CORA_CLIENT_ID`; `/api/cobrancas/extrato` responde "Cora Authentication Failed" até lá. Plano: arquivos em `/opt/renostter-erp/secrets/cora/` (só root, fora do git), montados só leitura no app.
3. ⏳ Apagar `.env.bak-*` antigos no VPS (lembrete agendado para 03/11/2026).
4. ✅ Limpeza (31/10): removidos o container `erp-webhook` e 9 volumes abandonados (`renostter-backups/logs/uploads/postgres-data/redis-data`, `renostter-erp_erp-nginx-logs/redis-data/postgres-data`, `renostter-nginx-logs`) — todos sem uso; o único com banco (`renostter-erp_erp-postgres-data`, PG 15) foi inspecionado numa cópia isolada: **0 tabelas**. Volumes `renostter_*` (com sublinhado) são do outro sistema da VPS (Django/Carreiras, Portainer, Uptime Kuma) — não mexer. 🟡 Ainda restam páginas e pastas antigas listadas no documento anterior.
5. ✅ CORS (31/10): `CRM_FRONTEND_URL=https://erp.renostter.com,https://carreiras.renostter.com` (sem `localhost`); `CORS_ORIGIN` removido do `.env` (não era usado pelo código). Chamada de outra origem é recusada. Confirmar se `carreiras.renostter.com` realmente usa a API; se não, retirar.
6. 🟡 2FA continua só no navegador (não implementado no servidor).
7. 🟡 Certificado Let's Encrypt vence ~30/12/2026 — confirmar renovação.
8. 🟡 Lembrete: renovar a chave SMTP do Brevo antes de 31/10/2027.

Pendências do documento anterior **resolvidas** nesta etapa: contas de demonstração (desativadas e removidas do login), fluxo completo do 1º acesso testado no navegador (Lucas), aviso `tenant_users` (tabela criada).

---

## 9. Commits

| Commit | Conteúdo |
|---|---|
| `2dd4102` | SQL Postgres (garantia/cron/contratos) + auditoria do login |
| `1598e13` | Logout revoga o token no Postgres + `INSERT OR IGNORE` |
| `c5d7bc1` | E-mail de acesso ao criar/resetar usuário + login ignora espaços no e-mail |
| `cc1672e` | Tela não grava só no navegador quando o servidor falha |
| (31/10) | Super Admin exclui usuários → lixeira (excluir, restaurar, apagar de vez) |
| `dce5882` | `tenant_id` nas tabelas e tabela `tenant_users` (rotas 500) |
| `48cbc97` | Perfil padrão Técnico, opção Financeiro, demo removido do login, "Esqueci minha senha" por e-mail |
| `82e2fbf` | Script seguro de troca da `DB_ENCRYPTION_KEY` |
| (pendente) | Deploy tolera 502 passageiro + este documento |

Testes automáticos (`node --test cora-api/tests/*.test.js`): **18/18** — política de senha, proteção do login, 1º acesso, tradução SQL, convite por e-mail, exclusão/lixeira, esqueci minha senha. Consultas SQL e ajustes de schema validados em PostgreSQL 16 real.
