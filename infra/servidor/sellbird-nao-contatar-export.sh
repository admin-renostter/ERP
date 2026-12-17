#!/bin/bash
set -euo pipefail
DEST=/home/sellbird/sellbird/data/nao-contatar.txt
TMP=$(mktemp)
docker exec -i erp-postgres sh -c 'psql -U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}" -At -v ON_ERROR_STOP=1' >>"$TMP" <<'SQL'
select lower(trim(email)) from clientes where nullif(trim(email),'') is not null;
SQL
docker exec -i deskcommcrm-supabase-db-1 psql -U postgres -d postgres -At -v ON_ERROR_STOP=1 >>"$TMP" <<'SQL'
select lower(trim(coalesce(c.email_normalized,c.email))) from contacts c where nullif(trim(coalesce(c.email_normalized,c.email)),'') is not null and not (exists (select 1 from crm_leads l join webhook_sources w on w.id=l.webhook_source_id where l.contact_id=c.id and w.name ilike '%sellbird%') and not exists (select 1 from crm_leads l left join webhook_sources w on w.id=l.webhook_source_id where l.contact_id=c.id and coalesce(w.name,'') not ilike '%sellbird%'));
SQL
grep -E '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' "$TMP" | sort -u > "$TMP.ok" || true
install -m 600 -o sellbird -g sellbird "$TMP.ok" "$DEST"
rm -f "$TMP" "$TMP.ok"
echo "$(date '+%d/%m %H:%M') exportados: $(wc -l < "$DEST") e-mails"
