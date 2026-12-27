/**
 * Fila de eventos do RH para o n8n (Fase 3b, spec 2 e 9). O ERP nunca depende do n8n:
 * grava o evento junto com a ação e o entregador (a cada minuto) tenta enviar depois.
 *
 * Entrega: POST `${N8N_WEBHOOK_URL}/${caminhoDoTipo}` (ex.: …/webhook/rh/contrato-enviado), corpo { id, tipo, criado_em, dados } (só ids),
 *   X-RH-Timestamp + X-RH-Signature = HMAC-SHA256(RH_EVENTS_SECRET, `${ts}\n${corpo}`), X-RH-Evento = id.
 * Falha: nova tentativa em 1, 5, 15 e 60 min e depois de hora em hora, até completar 24 h; então erro definitivo.
 * Sem N8N_WEBHOOK_URL os eventos ficam na fila (saem quando o n8n for configurado).
 */
const crypto = require('crypto');
const Config = require('../../config');

const TIPOS = ['rh.contratacao.confirmada', 'rh.contrato.enviado', 'rh.contrato.assinado', 'rh.contrato.recusado', 'rh.contrato.expirado'];
const ESPERAS_MIN = [1, 5, 15, 60];
const LIMITE_MIN = 24 * 60;

/** Minutos até a próxima tentativa depois de `tentativas` falhas, ou null quando as 24 h acabaram. */
function proximaEspera(tentativas) {
    const espera = (n) => ESPERAS_MIN[n - 1] || 60;
    let total = 0;
    for (let n = 1; n <= tentativas; n++) total += espera(n);
    return total >= LIMITE_MIN ? null : espera(tentativas);
}

async function enfileirar(db, { tipo, payload, tenantId = 'tnt_default' }) {
    if (!TIPOS.includes(tipo)) throw new Error('tipo de evento desconhecido: ' + tipo);
    const id = 'evs_' + crypto.randomBytes(6).toString('hex');
    await db.dbRun(`INSERT INTO rh_eventos_saida (id, tenant_id, tipo, payload_json, proxima_tentativa_em) VALUES (?, ?, ?, ?, ?)`,
        [id, tenantId, tipo, JSON.stringify(payload || {}), new Date()]);
    return id;
}

/** rh.contrato.enviado → contrato-enviado (um fluxo do n8n por caminho). */
const caminhoDoTipo = (tipo) => tipo.replace(/^rh\./, '').replace(/\./g, '-');

function assinar(segredo, ts, corpo) {
    return crypto.createHmac('sha256', segredo).update(`${ts}\n${corpo}`).digest('hex');
}

let rodando = false;
/** Entrega os eventos vencidos. Devolve { enviados, falhas, desistidos }. */
async function entregar(db, { agora = new Date(), fetchImpl = fetch, limite = 50 } = {}) {
    const url = Config.bruto('N8N_WEBHOOK_URL');
    const segredo = Config.bruto('RH_EVENTS_SECRET');
    const out = { enviados: 0, falhas: 0, desistidos: 0 };
    if (!url || !segredo || rodando) return out;
    rodando = true;
    try {
        const lista = await db.dbAll(`SELECT * FROM rh_eventos_saida WHERE entregue_em IS NULL AND proxima_tentativa_em IS NOT NULL
            AND proxima_tentativa_em <= ? ORDER BY proxima_tentativa_em LIMIT ${Number(limite) | 0}`, [agora]);
        for (const ev of lista) {
            const corpo = JSON.stringify({ id: ev.id, tipo: ev.tipo, criado_em: ev.created_at, dados: JSON.parse(ev.payload_json || '{}') });
            const ts = Math.floor(agora.getTime() / 1000);
            let erro = null;
            try {
                const r = await fetchImpl(`${url.replace(/\/+$/, '')}/${caminhoDoTipo(ev.tipo)}`, { method: 'POST', body: corpo, signal: AbortSignal.timeout(10000), headers: {
                    'Content-Type': 'application/json', 'X-RH-Timestamp': String(ts), 'X-RH-Signature': assinar(segredo, ts, corpo), 'X-RH-Evento': ev.id } });
                if (!r.ok) erro = `HTTP ${r.status}`;
            } catch (e) { erro = String(e.message || e); }
            if (!erro) {
                await db.dbRun(`UPDATE rh_eventos_saida SET entregue_em = ?, erro = NULL, tentativas = tentativas + 1 WHERE id = ?`, [agora, ev.id]);
                out.enviados++;
                continue;
            }
            const tentativas = Number(ev.tentativas || 0) + 1;
            const espera = proximaEspera(tentativas);
            const proxima = espera == null ? null : new Date(agora.getTime() + espera * 60000);
            await db.dbRun(`UPDATE rh_eventos_saida SET tentativas = ?, proxima_tentativa_em = ?, erro = ? WHERE id = ?`,
                [tentativas, proxima, (espera == null ? 'desistiu após 24 h: ' : '') + erro.slice(0, 300), ev.id]);
            if (espera == null) out.desistidos++; else out.falhas++;
        }
    } finally { rodando = false; }
    return out;
}

module.exports = { TIPOS, ESPERAS_MIN, proximaEspera, caminhoDoTipo, enfileirar, assinar, entregar };
