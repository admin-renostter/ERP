# Renostter ERP — Login, primeiro acesso, IP real e segurança da infraestrutura

**Período:** 24 a 28/10/2026 · **Ambiente:** produção (`https://erp.renostter.com`, VPS `vps11226`, IP `184.107.156.130`)
**Repositório:** `admin-renostter/ERP` (privado desde 27/10/2026)

> Este documento registra o que foi implementado, por quê, como opera hoje e como reverter cada parte.
> Não contém senhas, tokens nem chaves — só nomes de arquivos, caminhos e impressões digitais públicas.

---

## 1. Resumo

| Antes | Agora |
|---|---|
| Usuário criado no painel ficava só no navegador de quem criou (não ia para o banco) | Usuário gravado no banco com senha inicial `12345678` e troca obrigatória no 1º acesso |
| Não existia troca obrigatória de senha | Login com senha inicial não libera sessão; só um token de 15 min para a tela "Defina sua senha" |
| Todo visitante chegava ao servidor com o mesmo IP (socat) | IP real de cada visitante preservado (portas publicadas pelo Docker) |
| IP lido do cabeçalho `X-Forwarded-For` cru (falsificável pelo navegador) | Express com `trust proxy = 1`: só vale o IP repassado pelo nginx |
| 5 senhas erradas de qualquer pessoa bloqueavam o login de todo mundo por 15 min | Bloqueio por IP, por conta+IP e por conta (ataque distribuído), com dispositivo confiável |
| Tokens do portal do cliente aceitos como token da equipe | Só o token de acesso da equipe (`aud = renostter-api`) é aceito |
| Log de acesso do nginx corrompido (sem IP nem URL) | Log com IP, requisição, status e tempos |
| Uploads acima de 1 MB recusados pelo nginx (app aceita 50 MB) | Até 50 MB em `/api/uploads/` |
| Site também em HTTP puro | HTTP → HTTPS (exceto webhooks de pagamento) |
| Configuração real do nginx só no VPS | Configuração no repositório, idêntica ao servidor |
| Deploy via GitHub Actions + SSH que nunca conectava (porta 22 fechada ao GitHub) | Deploy "pull": o VPS busca a `main` a cada 2 min, valida, aplica e reverte sozinho se algo falhar — sem abrir portas |
| Repositório público com senha do root, chave SSH e chave TLS | Repositório privado; segredos removidos dos commits novos; senha do root trocada |
| Webhook de deploy exposto em `0.0.0.0:5000` (HTTP, sem uso) | Desligado |

---

## 2. Arquitetura atual

```
Internet ──► Docker (DNAT, preserva IP)  :80 / :443
              │
              ▼
         erp-nginx  (nginx:1.27-alpine)
           • HTTP → 301 HTTPS (webhooks de pagamento seguem em HTTP)
           • TLS com nginx/certs/*-le.pem (fora do git)
           • X-Forwarded-For / X-Real-IP / X-Forwarded-Proto / Host
           • limit_req em /api/auth/login e /api/auth/set-password
           • client_max_body_size 2m (51m em /api/uploads/)
              │
              ▼
         erp-app  (Node/Express, porta 3000)  — trust proxy = 1
           • /crm/*  → frontend estático (public/)
           • /api/auth/*  → login, set-password, refresh...
           • /api/crm/equipe  → usuários (CRUD + reset de senha)
           • LoginGuard (contadores no Redis)
              │
     ┌────────┴────────┐
 erp-postgres       erp-redis
```

- **Socat desativado:** `socat-https.service`, `nginx-proxy.service` e `socat-proxy.service` estão `disabled`. As unidades continuam em `/etc/systemd/system/` (usadas apenas na reversão).
- **Portas:** vêm do `docker-compose.yml` (`80:80`, `443:443`). O `docker-compose.override.yml` não tem mais `ports: !reset []`.
- **Outro sistema no mesmo VPS:** `renostter-nginx` / `renostter-web` usam só `127.0.0.1:8080` e não interferem.

---

## 3. Primeiro acesso com troca obrigatória

### Fluxo
1. **Admin cria o usuário** em *Usuários → Novo usuário* (`admin/users.html`). O formulário não pede senha.
   → `POST /api/crm/equipe` grava em `usuarios` com senha `12345678` (bcrypt) e `must_change_password = 1`. Na lista aparece **"1º acesso pendente"**.
2. **Usuário entra com `12345678`** em `/crm/` (login real, `js/auth.js` + `js/login.js`).
   → `POST /api/auth/login` **não** entrega sessão: responde `{ mustChangePassword: true, changeToken }`.
3. **Tela "Defina sua senha"** (`/crm/trocar-senha.html` + `js/trocar-senha.js`).
   → `POST /api/auth/set-password { changeToken, newPassword }` valida, grava, zera a flag e entrega a sessão normal; o usuário cai no painel do seu perfil.
4. **Botão 🔑 no painel de usuários:** reseta para `12345678` e liga a troca obrigatória de novo (`POST /api/crm/equipe/:id/reset-senha`). O admin nunca define a senha de ninguém.

Atalhos: `/` e `/login` redirecionam para `/crm/`; `/change-password` → `/crm/trocar-senha.html`.

### Regras da senha (`cora-api/services/PasswordPolicy.js`)
- Mínimo 8 caracteres, maiúscula, minúscula, número e caractere especial; máximo 128.
- Não pode ser `12345678` nem igual à atual ou às **5 últimas** (`password_history`).
- `changeToken`: JWT de 15 min, audience `renostter-pwd-change`, **uso único** (carrega impressão do hash atual; após a troca deixa de valer). Recusado em qualquer outra rota.
- Qualquer usuário que entrar com `12345678` é obrigado a trocar, mesmo sem a flag ligada.
- Senha inicial configurável por `DEFAULT_FIRST_PASSWORD` (padrão `12345678`).

### Banco (aplicado automaticamente por `cora-api/db/ensureSchema.js` ao subir o app)
- `usuarios.must_change_password INTEGER DEFAULT 0`
- `usuarios.password_changed_at TIMESTAMP`
- tabela `password_history (id, usuario_id, password_hash, created_at)` + índice
- Usuários existentes ficam com `0` (não precisam trocar, exceto quem usa `12345678`).

### Endpoints
| Método | Rota | Acesso | Função |
|---|---|---|---|
| POST | `/api/auth/login` | público | login (ou `mustChangePassword`) |
| POST | `/api/auth/set-password` | público (valida o `changeToken`) | troca do 1º acesso |
| GET | `/api/crm/equipe?todos=1` | equipe | lista inclusive inativos e pendência de 1º acesso |
| POST | `/api/crm/equipe` | admin/superadmin | cria usuário com senha inicial |
| PATCH | `/api/crm/equipe/:id` | admin/superadmin | nome, e-mail, perfil, ativo, cliente |
| POST | `/api/crm/equipe/:id/reset-senha` | admin/superadmin | reseta para a senha inicial |

Regras: só superadmin cria/altera/reseta superadmin; ninguém desativa ou reseta a própria conta por essas rotas. Perfil "Técnico" é gravado como `tech`.

---

## 4. Proteção do login (`cora-api/services/LoginGuard.js`)

Modelo baseado no OWASP Authentication Cheat Sheet, NIST SP 800-63B §5.2.2 e no "smart lockout" de provedores de identidade.

| Camada | Padrão | Efeito |
|---|---|---|
| Por IP | 30 falhas / 15 min | Só aquele IP espera (barra quem testa muitas contas) |
| Por conta + IP | 5 falhas / 15 min | Só aquele visitante, naquela conta; o dono em outro lugar entra |
| Por conta (todos os IPs) | 15 falhas / 15 min | Conta bloqueada 15 min, dobrando a cada repetição em 24 h (30 min, 1 h… até 4 h) |
| Dispositivo confiável | 90 dias | Navegador onde o dono já entrou não é barrado pelo bloqueio da conta (evita trancar o dono por ataque) |
| Borda (nginx) | 30 req/min, rajada 20 | Corta inundação em `/api/auth/login` e `/api/auth/set-password` com 429 |

Outros cuidados:
- Mesma resposta e mesmo tempo para "conta não existe" e "senha errada" (sem descoberta de e-mails).
- Resposta 429 com cabeçalho `Retry-After` e mensagem com os minutos restantes.
- Contadores no **Redis** (sobrevivem a restart); sem Redis, caem para memória do processo. E-mails entram nas chaves como hash SHA-256.
- Eventos `login_failed`, `account_locked`, `login_success` no `SecurityLogger`, com IP real e navegador.
- `deviceToken` (assinado com HMAC sobre a chave do JWT) é emitido em todo login bem-sucedido e guardado em `localStorage` (`rcrm_device`).

Variáveis de ambiente (opcionais): `LOGIN_WINDOW_SEC`, `LOGIN_IP_MAX`, `LOGIN_ACCOUNT_IP_MAX`, `LOGIN_ACCOUNT_MAX`, `LOGIN_LOCK_BASE_SEC`, `LOGIN_LOCK_MAX_SEC`, `LOGIN_DEVICE_TTL_DAYS`.

---

## 5. IP real do visitante

- **Docker publica 80/443** no `erp-nginx` (DNAT preserva o IP de origem). O socat abria uma conexão nova e todo visitante virava o IP do host.
- **nginx** repassa `X-Real-IP $remote_addr` e `X-Forwarded-For $proxy_add_x_forwarded_for`.
- **Express** usa `app.set('trust proxy', 1)`: pega a entrada adicionada pelo nginx e ignora o que o cliente mandar. Configurável por `TRUST_PROXY` (número de saltos ou lista de IPs/CIDRs — necessário se um dia houver Cloudflare/proxy na frente).
- **13 pontos** que liam `x-forwarded-for` cru passaram a usar `req.ip`: `routes/auth.js`, `middleware/authJWT.js`, `errorHandler.js`, `portalAuth.js`, `bruteForce.js`, `rateLimiter.js`, `routes/lgpd.js`, `mobile.js`, `portal.js`, `server.js`.
- **Confirmado em produção (27/10):** o log registrou IP externo real (`185.12.59.118`, robô de varredura recebendo 401) em vez de `172.x.x.x`.

---

## 6. nginx (`nginx/nginx.conf` e `nginx/conf.d/default.conf`)

- `server_tokens off`; gzip; `log_format` corrigido: `$remote_addr … "$request" $status … rt=$request_time urt=$upstream_response_time`.
- Porta 80: webhooks `^/api/(webhooks/|cobrancas/webhook|cora/webhook)` seguem em HTTP; `/.well-known/acme-challenge/` reservado; resto → `301 https://`.
- Porta 443: TLS 1.2/1.3, cache de sessão, sem session tickets, HTTP/2.
- `client_max_body_size 2m` (51m em `/api/uploads/`, com `proxy_request_buffering off` e timeout de 300 s).
- **Certificados** `fullchain-le.pem` / `privkey-le.pem` ficam só em `/opt/renostter-erp/nginx/certs/` (fora do git).
- **Logs:** a imagem oficial manda o `access.log` para a saída do container → use `docker logs erp-nginx --tail 50`.

### ⚠️ Armadilha: `nginx.conf` é montado como arquivo único
O `git pull` substitui o arquivo e o container continua vendo o antigo. Mudança em `nginx.conf` exige **restart** do container; mudança em `conf.d/` basta **reload**. O deploy automático já trata isso.

Validação manual antes de aplicar (container temporário, não afeta o site):
```bash
cd /opt/renostter-erp
docker run --rm --add-host erp-app:127.0.0.1 -v $PWD/nginx/nginx.conf:/etc/nginx/nginx.conf:ro \
  -v $PWD/nginx/conf.d:/etc/nginx/conf.d:ro -v $PWD/nginx/certs:/etc/nginx/certs:ro nginx:1.27-alpine nginx -t
```

---

## 7. Deploy

### Automático — modelo "pull" (GitOps): o VPS busca as atualizações
Push na `main` → site atualizado em até ~2 minutos. **Nenhuma porta é aberta e o GitHub não guarda chave de acesso ao servidor.**

> Por que não GitHub Actions + SSH: os servidores do GitHub não alcançam a porta 22 do VPS (`dial tcp …:22: i/o timeout`, 28/10). As 24 execuções do antigo `deploy.yml` falharam nesse ponto. Abrir a porta 22 para as faixas de IP do GitHub foi descartado por segurança.

Peças:
- `scripts/vps-auto-deploy.sh` → instalado em `/usr/local/sbin/erp-auto-deploy` (cópia: um push não altera a lógica do deploy sozinho).
- `scripts/systemd/erp-deploy.service` (oneshot, root) e `erp-deploy.timer` (a cada 2 min, 3 min após o boot).
- `scripts/install-auto-deploy.sh` → instala/atualiza tudo: `bash /opt/renostter-erp/scripts/install-auto-deploy.sh`.
- Estado em `/var/lib/erp-deploy/` (`last-deployed`, `failed-commit`, `lock`).

Cada ciclo:
1. `git fetch` (deploy key somente leitura). Sem commit novo → sai sem fazer nada.
2. Só aceita avanço linear (fast-forward). Histórico divergente → não aplica e registra o erro.
3. Guarda a imagem atual do app como `renostter-erp-app:antes-<data>` (mantém as 5 últimas).
4. `docker compose build app` + `up -d --no-deps app`, espera `healthy` (até 90 s).
5. Valida o nginx em container temporário; `restart` se o `nginx.conf` mudou, senão `reload`.
6. Confere `https://erp.renostter.com/crm/` (precisa responder 200).
7. **Qualquer falha** → volta código, imagem do app e nginx ao estado anterior, marca o commit em `failed-commit` (não tenta de novo a cada 2 min) e registra no journal. O próximo commit é tentado normalmente.

Operação:
```bash
journalctl -u erp-deploy -n 100 --no-pager      # histórico dos deploys
systemctl list-timers erp-deploy.timer --no-pager
systemctl start erp-deploy                       # forçar um ciclo agora
rm -f /var/lib/erp-deploy/failed-commit          # tentar de novo um commit que falhou
systemctl disable --now erp-deploy.timer         # pausar o deploy automático
```

Testado em simulação (26/26): sem commit novo, deploy ok, `nginx.conf` alterado (restart), app sem `healthy` (reversão), commit falho não repetido, commit seguinte ok, nginx inválido, site 502 (reversão), histórico divergente, dois deploys simultâneos.

Os workflows `deploy.yml` e `deploy-webhook.yml` estão renomeados para `.desativado`. O secret `VPS_SSH_KEY` do GitHub não é mais usado e pode ser apagado.

### Acesso do VPS ao GitHub
- Deploy key **somente leitura** `VPS vps11226 - somente leitura` (`/root/.ssh/erp_github_deploy`, host `github-erp` em `/root/.ssh/config`).
- Remote: `git@github-erp:admin-renostter/ERP.git`.

### Manual (equivalente)
```bash
cd /opt/renostter-erp
git pull --ff-only origin main && git log --oneline -1
docker compose build app && docker compose up -d --no-deps app
# validar nginx (seção 6) e então: docker exec erp-nginx nginx -s reload   (ou docker restart erp-nginx se nginx.conf mudou)
```

---

## 8. Segurança — exposição de segredos no repositório público

**Descoberta (27/10):** o repositório era público e continha:

| Item | Avaliação | Ação | Status |
|---|---|---|---|
| Senha do root do VPS (5 scripts) | O SSH já não aceitava senha (`00-renostter.conf`); 0 tentativas de senha em 30 dias | Senha trocada no painel ICP | ✅ |
| Chave SSH privada `renostter_erp_deploy` (`SHA256:c7u3L1JYh9LkBzIdNs0xuohGZWE+snae46KDQ76AyYI`) | Não está em nenhum `authorized_keys` do VPS | Removida do repositório | ✅ VPS · ⏳ conferir GitHub (Deploy keys e SSH keys da conta) |
| Chave TLS `nginx/certs/privkey.pem` | RSA; a de produção é outra (EC, `privkey-le.pem`) | Removida do repositório | ✅ |
| Contas de demonstração em `js/storage.js` | Teste inconclusivo (bloqueio coletivo da época) | Retestar | ⏳ |
| Webhook `erp-webhook` em `:5000` | Token de 64 caracteres (não o padrão); sem chamadas registradas; sem uso | Parado, sem reinício automático | ✅ |
| Repositório público | Acesso anônimo agora devolve 404 (inclusive em commits antigos) | Privado | ✅ |

Logins SSH dos últimos 30 dias: todos por chave autorizada — `root@icp` (painel, `184.107.156.130`) e `renostter-vps` (`170.81.155.242`, último em 06/10, antes do vazamento).

Os arquivos removidos foram guardados localmente em `_segredos-fora-do-git/` (ignorado pelo git) no computador do usuário. **Eles continuam no histórico do git** — por isso a rotação (senha trocada, repositório privado) é o que resolve, não a remoção.

Configuração do SSH em vigor (`/etc/ssh/sshd_config.d/00-renostter.conf`): sem senha, root só com chave, `MaxAuthTries 3`.

---

## 9. Operação — comandos úteis

```bash
# Acessos recentes com IP real
docker logs erp-nginx --tail 50 2>/dev/null | cut -c1-160

# Eventos de segurança e erros do app
docker logs erp-app --tail 100 2>&1 | grep -iE "bloquead|erro|error|ensureSchema"

# Desbloquear uma conta antes do prazo (contadores do LoginGuard no Redis).
# O Redis exige a senha definida em REDIS_PASSWORD no .env do projeto.
H=$(echo -n "email@renostter.com" | sha256sum | cut -c1-32)
docker exec -it erp-redis redis-cli -a "<REDIS_PASSWORD>" --no-auth-warning --scan --pattern "*loginguard:*$H*"
#   apague as chaves listadas com: ... redis-cli -a "<REDIS_PASSWORD>" --no-auth-warning DEL <chave>

# Teste rápido de saúde
for p in / /crm/ /crm/trocar-senha.html; do curl -s -o /dev/null -w "$p %{http_code}\n" https://erp.renostter.com$p; done
curl -s -X POST -H "Content-Type: application/json" -d '{}' https://erp.renostter.com/api/auth/set-password; echo   # esperado MISSING_FIELDS
```

Esperado: `/` 302, `/crm/` 200, `/crm/trocar-senha.html` 200, `http://` → 301.

---

## 10. Reversão

| O quê | Como |
|---|---|
| Imagem do app | `docker tag renostter-erp-app:antes-<TS> renostter-erp-app && docker compose up -d --no-deps app` (tags `antes-*` criadas a cada deploy manual) |
| Voltar ao socat (emergência) | `B=/root/backup-realip-20261027-1054`; `cp -a $B/docker-compose.override.yml . && docker compose up -d --no-deps nginx`; reapontar IP do `erp-nginx` nas unidades copiadas de `$B` (`sed -E "s#TCP:[0-9.]*:(80\|443)\$#TCP:<IP>:\1#"`), `systemctl daemon-reload && systemctl enable --now socat-https.service nginx-proxy.service` |
| Config do nginx anterior | `/root/backup-nginx-20261027-1845/nginx/` → copiar de volta, validar e `docker restart erp-nginx` |
| Webhook | `docker start erp-webhook` |

Backups no VPS: `/root/backup-deploy-20261024-1843`, `/root/backup-realip-20261027-1054`, `/root/backup-nginx-20261027-1845`, `/root/server.js.antes-fix`.

---

## 11. Pendências

1. ⏳ Instalar o deploy automático "pull" no VPS (`install-auto-deploy.sh`) e apagar o secret `VPS_SSH_KEY` do GitHub. Workflows `Playwright Tests` e `QA & Tests Pipeline` falham a cada push (não afetam o site) — analisar.
2. ⏳ Conferir no GitHub se a chave `SHA256:c7u3L1JY…` está em *Settings → Deploy keys* (repositório) ou *SSH and GPG keys* (conta) e apagar se estiver.
3. ⏳ Retestar as contas de demonstração de `js/storage.js` (`administrator@`, `admin@`, `tecnico@`, `financeiro@renostter.com`); se alguma entrar, desativar/resetar.
4. ⏳ Testar no navegador o fluxo completo do 1º acesso com um usuário de teste.
5. 🟡 O 2FA marcado no cadastro continua salvo só no navegador (não implementado no servidor).
6. 🟡 Limpeza: páginas paralelas `client/login.html`, `client/index.html`, `client/change-password.html`; pastas `src/` e `arquivos-seguranca-erp/` (não usadas); `nginx/erp.conf` solto no VPS; stash `nginx-vps-20261024-1843` no VPS.
7. 🟡 Aviso antigo do `ensureSchema`: tabela `tenant_users` não existe no Postgres de produção.
8. 🟡 Certificado Let's Encrypt (`*-le.pem`, de 01/10) vence por volta de 30/12/2026 — confirmar como é renovado.

---

## 12. Commits

| Commit | Conteúdo |
|---|---|
| `ac81a17` | Correção do erro 500 nas rotas públicas |
| `925924c` | Primeiro acesso: `PasswordPolicy`, `set-password`, CRUD de usuários, tela "Defina sua senha", correção de audience do JWT |
| `2576352` | IP real + `LoginGuard` + remoção dos segredos do repositório + portas pelo Docker |
| `f8c5482` | Configuração do nginx no repositório, deploy automático novo, webhook desativado |
| `da0a34a` | `deploy.yml`: restart do nginx quando `nginx.conf` muda (workflow depois desativado: GitHub não alcança o SSH) |
| (pendente) | Deploy automático "pull" (`scripts/vps-auto-deploy.sh` + timer systemd) e este documento |

Testes executados antes de cada envio: 9/9 fluxo do 1º acesso, 10/10 regras de senha, 10/10 proteção do login (múltiplos visitantes simulados, IP forjado, ataque distribuído, dispositivo confiável, spraying, sem enumeração), 6/6 token de dispositivo, 8/8 nginx (cabeçalhos, IP forjado, limites, uploads, rajada).
