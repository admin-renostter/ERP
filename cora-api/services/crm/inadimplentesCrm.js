/**
 * Comercial integrado — Fase 1: o ERP põe a etiqueta "inadimplente" no contato do CRM (DeskcommCRM)
 * e tira quando o cliente acerta, para o comercial não vender de novo a quem deve sem saber.
 *
 * Inadimplente = mesma regra do resumo diário (services/financeiro/caixa.js, INADIMPLENCIA_DIAS, padrão 5).
 * O contato é achado pelo e-mail do cliente no ERP (cliente sem e-mail fica de fora e é contado).
 * API do CRM (token de integração com mcp:read e mcp:write, papel agent ou acima):
 *   GET   /api/v1/contacts?search=<e-mail>   → acha o contato
 *   GET   /api/v1/contacts/<id>              → etiquetas atuais
 *   PATCH /api/v1/contacts/<id> { tags }     → a lista inteira (o PATCH substitui; por isso lê antes)
 * Estado em crm_inadimplencia: quem já está marcado, para desmarcar depois e não repetir chamadas.
 * Rotina de hora em hora; sem CRM_API_TOKEN, não faz nada.
 */
const Config = require('../../config');
let enviar = (url, opts) => fetch(url, opts);
function _usarFetch(f) { enviar = f || ((url, opts) => fetch(url, opts)); }

const configurado = () => !!Config.texto('CRM_API_TOKEN');
const base = () => String(Config.texto('CRM_API_URL')).replace(/\/+$/, '');
const etiqueta = () => String(Config.texto('CRM_ETIQUETA_INADIMPLENTE')).trim().toLowerCase().slice(0, 40);
const chave = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const LIMITE_POR_RODADA = 40;

async function chamar(metodo, caminho, corpo) {
    const r = await enviar(`${base()}${caminho}`, {
        method: metodo,
        headers: { Authorization: `Bearer ${Config.bruto('CRM_API_TOKEN')}`, Accept: 'application/json', ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
        body: corpo ? JSON.stringify(corpo) : undefined,
    });
    const txt = await r.text().catch(() => '');
    let json = null; try { json = txt ? JSON.parse(txt) : null; } catch (_) { json = null; }
    if (!r.ok) throw Object.assign(new Error(`CRM respondeu ${r.status}${json && json.error && json.error.message ? `: ${json.error.message}` : ''}`), { status: r.status });
    return json;
}
const dadosDe = (j) => (j && j.data !== undefined ? j.data : j);
function lista(j) {
    const d = dadosDe(j);
    if (Array.isArray(d)) return d;
    if (d && Array.isArray(d.items)) return d.items;
    if (d && Array.isArray(d.contacts)) return d.contacts;
    return [];
}

async function acharContato(email) {
    const alvo = chave(email);
    const j = await chamar('GET', `/api/v1/contacts?search=${encodeURIComponent(email)}&limit=10`);
    const c = lista(j).find((x) => [x.email, x.email_normalized].some((e) => chave(e) === alvo));
    return c ? String(c.id) : null;
}

async function etiquetasDo(contatoId) {
    const d = dadosDe(await chamar('GET', `/api/v1/contacts/${encodeURIComponent(contatoId)}`)) || {};
    return Array.isArray(d.tags) ? d.tags.map(String) : [];
}

async function marcar(contatoId, ligar) {
    const atuais = await etiquetasDo(contatoId);
    const tem = atuais.some((t) => chave(t) === chave(etiqueta()));
    if (ligar === tem) return 'sem_mudanca';
    const tags = ligar ? [...atuais, etiqueta()] : atuais.filter((t) => chave(t) !== chave(etiqueta()));
    await chamar('PATCH', `/api/v1/contacts/${encodeURIComponent(contatoId)}`, { tags });
    return ligar ? 'marcado' : 'desmarcado';
}

async function gravar(db, tenant, clienteId, campos) {
    const ex = await db.dbGet(`SELECT cliente_id FROM crm_inadimplencia WHERE tenant_id = ? AND cliente_id = ?`, [tenant, clienteId]);
    if (!ex) {
        await db.dbRun(`INSERT INTO crm_inadimplencia (tenant_id, cliente_id, email, contato_id, marcado, erro, atualizado_em, marcado_em, desmarcado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [tenant, clienteId, campos.email || null, campos.contato_id || null, campos.marcado ? 1 : 0, campos.erro || null,
            campos.agora, campos.marcado ? campos.agora : null, null]);
        return;
    }
    await db.dbRun(`UPDATE crm_inadimplencia SET email = COALESCE(?, email), contato_id = COALESCE(?, contato_id), marcado = ?, erro = ?, atualizado_em = ?,
        marcado_em = CASE WHEN ? = 1 AND marcado = 0 THEN ? ELSE marcado_em END,
        desmarcado_em = CASE WHEN ? = 0 AND marcado = 1 THEN ? ELSE desmarcado_em END
        WHERE tenant_id = ? AND cliente_id = ?`, [campos.email || null, campos.contato_id || null, campos.marcado ? 1 : 0, campos.erro || null, campos.agora,
        campos.marcado ? 1 : 0, campos.agora, campos.marcado ? 1 : 0, campos.agora, tenant, clienteId]);
}

/** Rotina: marca os inadimplentes e desmarca quem acertou. Nunca lança erro por causa do CRM. */
async function sincronizar(db, { tenant = 'tnt_default', agora = new Date() } = {}) {
    if (!configurado()) return { motivo: 'crm_nao_configurado' };
    const devedores = await require('../financeiro/caixa').inadimplentes(db, { tenant, agora });
    const atuais = new Map(devedores.map((d) => [d.cliente_id, d]));
    const estado = await db.dbAll(`SELECT * FROM crm_inadimplencia WHERE tenant_id = ?`, [tenant]);
    const marcados = new Map(estado.map((e) => [e.cliente_id, e]));
    const out = { marcados: 0, desmarcados: 0, sem_email: 0, sem_contato: 0, falhas: 0, ja_em_dia: 0 };
    let chamadas = 0;

    for (const d of devedores) {
        const e = marcados.get(d.cliente_id);
        if (e && Number(e.marcado) === 1) { out.ja_em_dia++; continue; }
        if (!d.email) { out.sem_email++; continue; }
        if (chamadas++ >= LIMITE_POR_RODADA) break;
        try {
            const contato = (e && e.contato_id) || await acharContato(d.email);
            if (!contato) { out.sem_contato++; await gravar(db, tenant, d.cliente_id, { email: d.email, marcado: false, erro: 'Contato com este e-mail não encontrado no CRM.', agora }); continue; }
            await marcar(contato, true);
            await gravar(db, tenant, d.cliente_id, { email: d.email, contato_id: contato, marcado: true, agora });
            out.marcados++;
        } catch (err) {
            out.falhas++;
            await gravar(db, tenant, d.cliente_id, { email: d.email, marcado: false, erro: String(err.message).slice(0, 300), agora }).catch(() => {});
        }
    }
    for (const e of estado) {
        if (Number(e.marcado) !== 1 || atuais.has(e.cliente_id)) continue;
        if (chamadas++ >= LIMITE_POR_RODADA) break;
        try {
            if (e.contato_id) await marcar(e.contato_id, false);
            await gravar(db, tenant, e.cliente_id, { marcado: false, agora });
            out.desmarcados++;
        } catch (err) {
            out.falhas++;
            await db.dbRun(`UPDATE crm_inadimplencia SET erro = ?, atualizado_em = ? WHERE tenant_id = ? AND cliente_id = ?`, [String(err.message).slice(0, 300), agora, tenant, e.cliente_id]).catch(() => {});
        }
    }
    return out;
}

module.exports = { sincronizar, etiqueta, _usarFetch };
