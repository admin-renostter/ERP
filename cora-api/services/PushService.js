/**
 * Notificações push no navegador (Web Push, chaves VAPID).
 *
 * Fica desligado até as variáveis VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY existirem no servidor;
 * VAPID_SUBJECT (mailto: ou https:) identifica a Renostter ao serviço de push do navegador.
 * Um aviso nunca derruba a operação que o gerou: toda falha de envio é registrada e engolida.
 * Inscrição que o navegador recusa (404/410) é apagada; falhas seguidas apagam depois de 5.
 */
const crypto = require('crypto');

const MAX_FALHAS = 5;
let remetente = null; // injetável nos testes: (inscricao, texto) => Promise

function chaves() {
    return {
        publica: String(process.env.VAPID_PUBLIC_KEY || '').trim(),
        privada: String(process.env.VAPID_PRIVATE_KEY || '').trim(),
        assunto: String(process.env.VAPID_SUBJECT || 'mailto:contato@renostter.com.br').trim(),
    };
}
function configurado() { const k = chaves(); return !!(k.publica && k.privada); }

function enviarReal(inscricao, texto) {
    const wp = require('web-push');
    const k = chaves();
    wp.setVapidDetails(k.assunto, k.publica, k.privada);
    return wp.sendNotification(
        { endpoint: inscricao.endpoint, keys: { p256dh: inscricao.p256dh, auth: inscricao.auth } },
        texto, { TTL: 6 * 3600, urgency: 'high' });
}
function _usarRemetente(f) { remetente = f || null; }

const limpa = (s, n) => String(s == null ? '' : s).slice(0, n);

/** Guarda (ou renova) a inscrição de um aparelho do usuário. */
async function inscrever(db, { tenantId, usuarioId, inscricao, userAgent }) {
    const e = limpa(inscricao && inscricao.endpoint, 1000);
    const k = (inscricao && inscricao.keys) || {};
    if (!/^https:\/\//.test(e) || !k.p256dh || !k.auth) { const err = new Error('Inscrição de push inválida.'); err.status = 400; throw err; }
    if (!usuarioId) { const err = new Error('Usuário não identificado.'); err.status = 401; throw err; }
    const id = 'push_' + crypto.createHash('sha256').update(e).digest('hex').slice(0, 24);
    const ja = await db.dbGet('SELECT id FROM push_inscricoes WHERE id = ?', [id]);
    if (ja) {
        await db.dbRun('UPDATE push_inscricoes SET usuario_id = ?, tenant_id = ?, p256dh = ?, auth = ?, user_agent = ?, falhas = 0 WHERE id = ?',
            [usuarioId, tenantId || 'tnt_default', limpa(k.p256dh, 200), limpa(k.auth, 100), limpa(userAgent, 300), id]);
    } else {
        await db.dbRun('INSERT INTO push_inscricoes (id, tenant_id, usuario_id, endpoint, p256dh, auth, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [id, tenantId || 'tnt_default', usuarioId, e, limpa(k.p256dh, 200), limpa(k.auth, 100), limpa(userAgent, 300)]);
    }
    return { id };
}

/** O usuário só remove aparelhos dele. */
async function cancelar(db, { usuarioId, endpoint }) {
    const e = limpa(endpoint, 1000);
    const r = await db.dbRun('DELETE FROM push_inscricoes WHERE usuario_id = ? AND endpoint = ?', [usuarioId, e]);
    return { removidas: (r && (r.changes || r.rowCount)) || 0 };
}

async function minhas(db, usuarioId) {
    return db.dbAll('SELECT endpoint FROM push_inscricoes WHERE usuario_id = ?', [usuarioId]);
}

/** Envia para todos os aparelhos de um usuário. Devolve { enviados, removidos, falhas }. */
async function avisarUsuario(db, usuarioId, { titulo, texto, url, tag } = {}) {
    const out = { enviados: 0, removidos: 0, falhas: 0 };
    if (!usuarioId || (!remetente && !configurado())) return out;
    let lista;
    try { lista = await db.dbAll('SELECT * FROM push_inscricoes WHERE usuario_id = ?', [usuarioId]); }
    catch (e) { console.warn('[push] não leu inscrições:', e.message); return out; }
    const corpo = JSON.stringify({ titulo: limpa(titulo || 'Renostter', 80), texto: limpa(texto, 180), url: limpa(url, 300), tag: limpa(tag, 60) });
    for (const ins of lista) {
        try {
            await (remetente || enviarReal)(ins, corpo);
            out.enviados++;
            await db.dbRun('UPDATE push_inscricoes SET ultimo_envio_em = CURRENT_TIMESTAMP, falhas = 0 WHERE id = ?', [ins.id]).catch(() => {});
        } catch (e) {
            const gone = e && (e.statusCode === 404 || e.statusCode === 410);
            const falhas = (Number(ins.falhas) || 0) + 1;
            if (gone || falhas >= MAX_FALHAS) { await db.dbRun('DELETE FROM push_inscricoes WHERE id = ?', [ins.id]).catch(() => {}); out.removidos++; }
            else { await db.dbRun('UPDATE push_inscricoes SET falhas = ? WHERE id = ?', [falhas, ins.id]).catch(() => {}); out.falhas++; }
            if (!gone) console.warn('[push] envio falhou:', e && e.statusCode, e && e.message);
        }
    }
    return out;
}

/** Atalho que nunca lança: para chamar de dentro de rotas e rotinas. */
function avisarSemErro(db, usuarioId, msg) {
    return avisarUsuario(db, usuarioId, msg).catch((e) => { console.warn('[push]', e.message); return { enviados: 0, removidos: 0, falhas: 0 }; });
}

module.exports = { configurado, chaves, inscrever, cancelar, minhas, avisarUsuario, avisarSemErro, _usarRemetente };
