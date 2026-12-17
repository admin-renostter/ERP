#!/usr/bin/env python3
# Retencao de 90 dias do Sellbird (LGPD). Uso: --teste (padrao) ou --aplicar
import sqlite3, sys, datetime
DB = '/home/sellbird/sellbird/data/sellbird.db'; DIAS = 90
aplicar = '--aplicar' in sys.argv
corte = (datetime.datetime.utcnow() - datetime.timedelta(days=DIAS)).strftime('%Y-%m-%d %H:%M:%S')
MANTER = ('replied', 'interested', 'accepted_offer', 'meeting', 'won')
c = sqlite3.connect(DB, timeout=60); c.row_factory = sqlite3.Row
q = lambda sql, *a: c.execute(sql, a).fetchall()
am = q("select created_at from companies where created_at is not null limit 1")
if am and not (isinstance(am[0][0], str) and am[0][0][:2] == '20'):
    sys.exit("ABORTADO: formato de data inesperado: %r" % (am[0][0],))
supp = {v.strip().lower() for r in q("select * from suppressions") for v in tuple(r) if isinstance(v, str)}
ph = ",".join("?" * len(MANTER))
cand = q(f"""select id, lower(coalesce(email,'')) email, status from prospects
  where coalesce(status,'') not in ({ph}) and datetime(coalesce(updated_at, created_at)) < datetime(?)
    and id not in (select prospect_id from meetings where prospect_id is not null)
    and id not in (select prospect_id from leads where prospect_id is not null)""", *MANTER, corte)
apagar, mantidos = [], 0
for p in cand:
    dom = p['email'].split('@')[-1] if '@' in p['email'] else ''
    if p['status'] == 'opted_out' and p['email'] not in supp and dom not in supp:
        mantidos += 1; continue
    apagar.append(p['id'])
pc = {}
for r in q("select id, company_id from prospects where company_id is not null"):
    pc.setdefault(r[1], set()).add(r[0])
ap = set(apagar)
emp = [e for e in q("select id, domain from companies where datetime(coalesce(updated_at, created_at)) < datetime(?)", corte)
       if not (pc.get(e['id'], set()) - ap)]
print(f"corte {corte} UTC | pessoas a apagar: {len(apagar)} | descadastros sem bloqueio (mantidos): {mantidos} | empresas a apagar: {len(emp)}")
if not aplicar:
    print("modo TESTE: nada foi apagado"); sys.exit(0)
with c:
    for pid in apagar:
        for t in ('outbox', 'stage_events', 'observations', 'conversations'):
            c.execute(f"delete from {t} where prospect_id = ?", (pid,))
        c.execute("delete from prospects where id = ?", (pid,))
    for e in emp:
        c.execute("delete from observations where company_id = ?", (e['id'],))
        c.execute("delete from companies where id = ?", (e['id'],))
        if e['domain']:
            c.execute("delete from email_patterns where domain = ?", (e['domain'],))
print("aplicado.")
