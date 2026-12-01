# Recuperação de desastre — ERP Renostter

Objetivo: reconstruir o ERP em outro servidor a partir do zero.
**Perda máxima de dados (RPO):** 24 h (backup diário 03:30). **Tempo de volta (RTO):** ~2 h com este roteiro.

## O que existe de cópia

| Cópia | Onde | Retenção |
|---|---|---|
| Banco (`pg_dump -Fc`) + `/app/uploads` | VPS: `/var/backups/erp` (`scripts/erp-backup.sh`) | 14 diárias, 8 semanais, 6 mensais |
| Mesmo pacote, criptografado | Google Drive, remoto rclone `erp-gdrive-crypt:` (`scripts/erp-backup-offsite.sh`) | 30 / 90 / 400 dias |
| `.env` + certificados (Cora, mTLS) | Google Drive `erp-gdrive-crypt:config/` | 30 dias |
| Código | GitHub, branch `producao` | — |

Cada cópia é verificada ao ser feita (`pg_restore --list`, `gzip -t`, `rclone cryptcheck`).
**Teste mensal:** `erp-backup-restore-test` restaura o último backup num Postgres isolado e confere as tabelas — rodar no
dia 1 de cada mês e anotar o resultado.

## Cenários

- **Só o app caiu:** `docker compose up -d erp-app` (o `vigiarProcesso` manda e-mail em `ALERTAS_EMAIL`).
- **Banco corrompido, VPS ok:** restaurar o último `daily/erp-*.tar` local (passo 5 abaixo) no próprio servidor.
- **VPS perdida:** roteiro completo.

## Roteiro completo (VPS perdida)

1. **Servidor novo** (Ubuntu LTS, 4 GB+), Docker + compose, `git clone` do repositório em `/opt/renostter-erp`, branch `producao`.
2. **rclone:** recriar os remotos `erp-gdrive` (Google Drive, escopo `drive.file`) e `erp-gdrive-crypt` com **a mesma senha
   e salt do crypt** — guardados fora do servidor (gerenciador de senhas). Sem elas o backup do Drive não abre.
3. **Configuração:** `rclone copy erp-gdrive-crypt:config/<mais recente> /root/restore-config` → copiar `.env` e os
   certificados para os lugares de sempre (você faz isto; não colar o conteúdo em chat).
4. **Subir a infraestrutura vazia:** `docker compose up -d erp-postgres` (e redis).
5. **Restaurar o banco:**
   ```bash
   rclone copy erp-gdrive-crypt:daily/<erp-AAAAMMDD-...>.tar /root/restore/
   tar -xf /root/restore/erp-*.tar -C /root/restore && (cd /root/restore && sha256sum -c SHA256SUMS)
   docker exec -i erp-postgres pg_restore -U <usuario> -d <banco> --clean --if-exists < /root/restore/<dump>.dump
   docker cp /root/restore/uploads/. erp-app:/app/uploads/   # depois de subir o app
   ```
6. **Subir o ERP:** `docker compose up -d` — o `ensureSchema` confere o schema na partida.
7. **DNS** de `erp.renostter.com` para o IP novo (Cloudflare, registro A; não mexer no Email Routing). Certificado: certbot (webroot).
8. **Reinstalar as rotinas do host:** `scripts/install-backup.sh`, `scripts/install-backup-offsite.sh`, `scripts/install-auto-deploy.sh`.
9. **Conferir:** login com 2FA, um chamado, Financeiro → Conciliação, Auditoria → Rotinas (as diárias perdidas rodam sozinhas
   pela recuperação), webhooks Asaas/Cora/WhatsApp chegando (as URLs públicas não mudam).

## Fora do servidor, guardar sempre

- Senha + salt do rclone crypt; acesso à conta Google do backup.
- Acesso ao Cloudflare, GitHub, Asaas, Cora e Meta (WhatsApp).
- Este documento impresso ou no gerenciador de senhas.
