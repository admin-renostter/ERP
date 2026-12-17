#!/bin/bash
# Painel comercial do ERP: grava os nÃºmeros acumulados do Sellbird (sÃ³ contagens, nenhum dado pessoal)
# na tabela prospeccao_diaria do ERP, uma linha por dia (atualiza a do dia).
set -euo pipefail
python3 - <<'PY' | docker exec -i erp-postgres sh -c 'psql -U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}" -v ON_ERROR_STOP=1 -q'
import sqlite3, datetime, zoneinfo
c = sqlite3.connect('file:/home/sellbird/sellbird/data/sellbird.db?mode=ro', uri=True)
def n(sql):
    try: return int(c.execute(sql).fetchone()[0] or 0)
    except Exception: return 0
pausa = c.execute("select value from settings where key='sending_paused'").fetchone()
status = ('pausado: ' + str(pausa[0]))[:120] if pausa and pausa[0] else 'ativo'
dia = datetime.datetime.now(zoneinfo.ZoneInfo('America/Sao_Paulo')).date().isoformat()
v = dict(
    empresas=n("select count(*) from companies"),
    prospects=n("select count(*) from prospects"),
    emails_enviados=n("select count(*) from outbox where sent_at is not null and sent_at <> ''"),
    respostas=n("select count(*) from processed_replies"),
    respostas_positivas=n("select count(*) from conversations where intent in ('interested','accepted_offer')"),
    descadastros=n("select count(*) from suppressions where source not in ('cli','manual') or lower(coalesce(reason,'')) like '%unsub%' or lower(coalesce(reason,'')) like '%descadastr%'"),
)
cols = ', '.join(v)
vals = ', '.join(str(x) for x in v.values())
upd = ', '.join(f"{k} = EXCLUDED.{k}" for k in v)
st = status.replace("'", "''")
print(f"INSERT INTO prospeccao_diaria (tenant_id, dia, {cols}, envio_status, atualizado_em) VALUES ('tnt_default', '{dia}', {vals}, '{st}', NOW()) "
      f"ON CONFLICT (tenant_id, dia) DO UPDATE SET {upd}, envio_status = EXCLUDED.envio_status, atualizado_em = NOW();")
PY
echo "$(date '+%d/%m %H:%M') nÃºmeros do Sellbird gravados no ERP"
