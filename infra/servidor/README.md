# Scripts do servidor (VPS)

Estes arquivos rodam **no servidor** (`/usr/local/sbin` e `/etc/cron.d`) e antes existiam só lá.
Agora estão versionados aqui: se a VPS for refeita, `sudo ./instalar.sh` coloca tudo de volta.

**Nada aqui guarda senha, token ou chave.** Os segredos ficam em `/opt/renostter-erp/.env`
(ERP) e no `.env` do Sellbird, fora do repositório. O teste `tests/infraServidor.test.js`
falha se alguém colar uma chave nestes arquivos.

| Arquivo | Para que serve | Quando roda |
| --- | --- | --- |
| `erp-segredo` | Grava `ANTHROPIC_API_KEY` ou `CRM_API_TOKEN` no `.env` do ERP sem mostrar na tela, recria o app e testa | Manual, por quem administra |
| `erp-segredo-teste` | Testa as credenciais do ERP sem gastar nada nem criar dados | Manual (chamado também pelo `erp-segredo`) |
| `erp-sinais.sh` | Informa à tela "Saúde do sistema" o estado dos backups (ERP, Google Drive, Sellbird) e do deploy; grava FALHA se o último sucesso passou de 36 h | Cron a cada 30 min |
| `sellbird-backup.sh` | Cópia diária do banco do Sellbird e dos arquivos de configuração | Cron 03:30 |
| `sellbird-retencao.sh` + `.py` | Retenção de 90 dias do Sellbird (LGPD); `--teste` só mostra, `--aplicar` apaga | Cron 04:00 (`--aplicar`) |
| `sellbird-nao-contatar-export.sh` + `-aplicar.sh` | Exporta e-mails de clientes do ERP e contatos do CRM e bloqueia no Sellbird | Cron 07:00 |
| `sellbird-metricas-erp.sh` | Copia as contagens do Sellbird (sem dados pessoais) para o painel Comercial do ERP | Cron 07:05 e 19:05 |
| `cron.d/*` | Agendamento de cada rotina acima | — |

Os scripts do ERP (`erp-backup`, `erp-backup-offsite`, `erp-auto-deploy` etc.) continuam em
`scripts/`, instalados pelos `scripts/install-*.sh`.

## Instalar ou atualizar

```bash
cd /opt/renostter-erp/infra/servidor
sudo ./instalar.sh --ver    # mostra o que mudaria, sem copiar
sudo ./instalar.sh          # copia e ajusta permissões (guarda cópia .bak-AAAAMMDD do que existia)
```

O Sellbird roda em `/home/sellbird/sellbird`; os scripts `sellbird-*` assumem esse caminho.
