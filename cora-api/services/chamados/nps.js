/**
 * Onda 2 — NPS ao encerrar o chamado.
 *
 * Quando um chamado vai para Resolvido/Fechado, o cliente recebe por e-mail um link de uso único
 * (avaliar.html#t=...) com duas perguntas: "de 0 a 10, recomendaria a Renostter?" (NPS) e a nota do
 * atendimento (1 a 5, alimenta o CSAT do técnico no RH). Detrator (0–6) gera aviso à equipe na hora.
 * O token só existe no e-mail: no banco fica o hash (sha256). Vale NPS_VALIDADE_DIAS (30).
 */
const crypto = require('crypto');

const H = 3600000;
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const base = () => String(process.env.APP_PUBLIC_URL || 'https://erp.renostter.com').replace(/\/+$/, '');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';
function erro(status, msg, code) { return Object.assign(new Error(msg), { status, code }); }

let carteiro = (m) => require('../Mailer').enviarEmail(m);
function _usarMailer(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }

function emailEquipe() {
    return String(process.env.CHAMADOS_AVISOS_EMAIL || process.env.CONTRATOS_AVISOS_EMAIL || '').split(/[,;\s]+/).filter(emailOk);
}

function corpoConvite({ cliente, chamado, tecnico, link }) {
    const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p>
<h2 style="margin:4px 0 12px">Como foi o nosso atendimento?</h2>
<p>Olá${cliente ? `, ${esc(cliente)}` : ''}! Concluímos o chamado <b>${esc(chamado)}</b>${tecnico ? ` com o técnico ${esc(tecnico)}` : ''}.</p>
<p>Leva menos de um minuto: são duas perguntas e um espaço para comentário.</p>
<p style="margin:22px 0"><a href="${link}" style="background:#0088cc;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600">Avaliar o atendimento</a></p>
<p style="font-size:12px;color:#5b7083">O link é pessoal e vale por ${Number(process.env.NPS_VALIDADE_DIAS) || 30} dias.</p></div>`;
    return { html, text: `Como foi o nosso atendimento no chamado ${chamado}? Avalie em: ${link}` };
}

/** Rotina: convida os clientes dos chamados encerrados recentemente (uma vez por chamado). */
async function convidarEncerrados(db, { agora = new Date() } = {}) {
    if (process.env.NPS_ATIVO === 'false') return { convidados: 0, desligado: true };
    const janela = new Date(agora.getTime() - (Number(process.env.NPS_JANELA_HORAS) || 72) * H);
    const lista = await db.dbAll(
        `SELECT ch.id, ch.numero, ch.titulo, ch.cliente_id, ch.tecnico_id, ch.tenant_id, c.nome AS cliente_nome, c.email AS cliente_email,
                COALESCE(u.name, u.nome) AS tecnico_nome
         FROM chamados ch
         JOIN clientes c ON c.id = ch.cliente_id
         LEFT JOIN usuarios u ON u.id = ch.tecnico_id
         LEFT JOIN avaliacao_convites v ON v.chamado_id = ch.id
         WHERE ch.status IN ('Resolvido', 'Fechado') AND COALESCE(ch.deleted, 0) = 0 AND v.id IS NULL
           AND COALESCE(ch.data_conclusao, ch.updated_at) >= ?
         ORDER BY ch.updated_at LIMIT 200`, [janela]);
    let convidados = 0, sem_email = 0;
    const validade = (Number(process.env.NPS_VALIDADE_DIAS) || 30) * 86400000;
    for (const ch of lista) {
        const id = 'nps_' + crypto.randomBytes(8).toString('hex');
        if (!emailOk(ch.cliente_email)) {
            await db.dbRun(`INSERT INTO avaliacao_convites (id, chamado_id, cliente_id, tecnico_id, tenant_id, status, criado_em) VALUES (?, ?, ?, ?, ?, 'sem_email', ?)`,
                [id, ch.id, ch.cliente_id, ch.tecnico_id, ch.tenant_id || 'tnt_default', agora]);
            sem_email++;
            continue;
        }
        const token = crypto.randomBytes(24).toString('base64url');
        await db.dbRun(
            `INSERT INTO avaliacao_convites (id, chamado_id, cliente_id, tecnico_id, tenant_id, token_hash, email, status, criado_em, expira_em)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'enviado', ?, ?)`,
            [id, ch.id, ch.cliente_id, ch.tecnico_id, ch.tenant_id || 'tnt_default', hash(token), ch.cliente_email, agora, new Date(agora.getTime() + validade)]);
        const link = `${base()}/crm/avaliar.html#t=${token}`;
        const corpo = corpoConvite({ cliente: ch.cliente_nome, chamado: `${ch.numero || ch.id} — ${String(ch.titulo || '').slice(0, 80)}`, tecnico: primeiroNome(ch.tecnico_nome), link });
        try { await carteiro({ to: ch.cliente_email, subject: 'Como foi o nosso atendimento? (1 minuto)', ...corpo }); convidados++; }
        catch (e) { await db.dbRun(`UPDATE avaliacao_convites SET status = 'falhou' WHERE id = ?`, [id]); console.warn('[nps] e-mail falhou:', e.message); }
        // Onda 3: o mesmo convite por WhatsApp para quem autorizou (o e-mail já saiu acima)
        await require('../mensagens').enviar(db, { modelo: 'nps_convite', cliente_id: ch.cliente_id, canais: ['whatsapp'],
            dados: { cliente: primeiroNome(ch.cliente_nome) || ch.cliente_nome, chamado: ch.numero || ch.id, link }, referencia: `nps:${ch.id}` }).catch(() => null);
    }
    return { convidados, sem_email };
}

async function convitePorToken(db, token) {
    if (!token || String(token).length < 20) throw erro(404, 'Link de avaliação inválido.', 'TOKEN_INVALIDO');
    const v = await db.dbGet(`SELECT * FROM avaliacao_convites WHERE token_hash = ?`, [hash(token)]);
    if (!v) throw erro(404, 'Link de avaliação inválido.', 'TOKEN_INVALIDO');
    return v;
}

/** Dados mínimos para a página pública (sem nada sensível). */
async function dadosPublicos(db, token, { agora = new Date() } = {}) {
    const v = await convitePorToken(db, token);
    const ch = await db.dbGet(
        `SELECT ch.numero, ch.titulo, ch.data_conclusao, ch.updated_at, c.nome AS cliente, COALESCE(u.name, u.nome) AS tecnico
         FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id LEFT JOIN usuarios u ON u.id = ch.tecnico_id WHERE ch.id = ?`, [v.chamado_id]);
    return {
        chamado: ch ? `${ch.numero || ''}`.trim() : '',
        titulo: ch ? String(ch.titulo || '').slice(0, 120) : '',
        cliente: ch ? ch.cliente : '',
        tecnico: ch ? primeiroNome(ch.tecnico) : '',
        respondido: v.status === 'respondido',
        expirado: v.status !== 'respondido' && v.expira_em && new Date(v.expira_em) < agora,
    };
}

/** Grava a resposta (uma vez). */
async function responder(db, token, { nps, nota, comentario } = {}, { agora = new Date() } = {}) {
    const v = await convitePorToken(db, token);
    if (v.status === 'respondido') throw erro(409, 'Esta avaliação já foi enviada. Obrigado!', 'JA_RESPONDIDO');
    if (v.expira_em && new Date(v.expira_em) < agora) throw erro(410, 'Este link de avaliação expirou.', 'EXPIRADO');
    const n = Number(nps);
    if (!Number.isInteger(n) || n < 0 || n > 10) throw erro(400, 'Escolha uma nota de 0 a 10.', 'NPS_INVALIDO');
    let estrelas = nota == null || nota === '' ? null : Number(nota);
    if (estrelas != null && (!Number.isInteger(estrelas) || estrelas < 1 || estrelas > 5)) throw erro(400, 'A nota do atendimento vai de 1 a 5.', 'NOTA_INVALIDA');
    if (estrelas == null) estrelas = Math.max(1, Math.min(5, Math.round(n / 2))); // CSAT derivado do NPS
    const texto = String(comentario || '').trim().slice(0, 2000) || null;
    const id = crypto.randomUUID();
    await db.dbRun(
        `INSERT INTO avaliacoes (id, chamado_id, cliente_id, tecnico_id, nota, nps, comentario, recomendaria, origem, convite_id, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'email', ?, ?)`,
        [id, v.chamado_id, v.cliente_id, v.tecnico_id, estrelas, n, texto, n >= 9 ? 1 : 0, v.id, v.tenant_id || 'tnt_default']);
    await db.dbRun(`UPDATE avaliacao_convites SET status = 'respondido', respondido_em = ? WHERE id = ?`, [agora, v.id]);
    if (n <= 6) {
        const para = emailEquipe();
        if (para.length) {
            const ch = await db.dbGet(`SELECT ch.numero, ch.titulo, c.nome AS cliente FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id WHERE ch.id = ?`, [v.chamado_id]);
            const nome = ch ? `${ch.numero || v.chamado_id} — ${ch.titulo || ''} (${ch.cliente || 'cliente'})` : v.chamado_id;
            carteiro({
                to: para.join(','), subject: `NPS ${n}: cliente insatisfeito no chamado ${ch && ch.numero ? ch.numero : ''}`.trim(),
                html: `<div style="font-family:system-ui,Arial,sans-serif;color:#12303f"><h3 style="margin:0 0 8px">Cliente deu nota ${n} de 10</h3><p>${esc(nome)}</p>${texto ? `<blockquote style="border-left:3px solid #da3633;margin:0;padding:6px 12px">${esc(texto)}</blockquote>` : '<p>(sem comentário)</p>'}<p>Vale um contato hoje para entender e resolver.</p></div>`,
                text: `Cliente deu nota ${n} de 10 — ${nome}\n${texto || '(sem comentário)'}`,
            }).catch((e) => console.warn('[nps] aviso de detrator falhou:', e.message));
        }
    }
    return { ok: true, nps: n, nota: estrelas };
}

/** Painel: NPS do período, taxa de resposta, por técnico e comentários recentes. */
async function resumo(db, tenant, { dias = 90, agora = new Date() } = {}) {
    const d = Math.min(Math.max(Number(dias) || 90, 1), 730);
    const desde = new Date(agora.getTime() - d * 86400000);
    const resp = await db.dbAll(
        `SELECT a.nps, a.nota, a.comentario, a.created_at, a.tecnico_id, COALESCE(u.name, u.nome) AS tecnico, c.nome AS cliente, ch.numero
         FROM avaliacoes a LEFT JOIN usuarios u ON u.id = a.tecnico_id LEFT JOIN clientes c ON c.id = a.cliente_id LEFT JOIN chamados ch ON ch.id = a.chamado_id
         WHERE a.nps IS NOT NULL AND COALESCE(a.tenant_id, 'tnt_default') = ? AND CAST(a.created_at AS TIMESTAMP) >= ?
         ORDER BY a.created_at DESC`, [tenant, desde]);
    const conv = await db.dbGet(
        `SELECT COUNT(*) FILTER (WHERE status IN ('enviado', 'respondido')) AS enviados, COUNT(*) FILTER (WHERE status = 'respondido') AS respondidos
         FROM avaliacao_convites WHERE COALESCE(tenant_id, 'tnt_default') = ? AND criado_em >= ?`, [tenant, desde]);
    const calc = (l) => {
        if (!l.length) return { respostas: 0, nps: null, promotores: 0, neutros: 0, detratores: 0 };
        const p = l.filter((r) => r.nps >= 9).length, dt = l.filter((r) => r.nps <= 6).length;
        return { respostas: l.length, nps: Math.round(((p - dt) / l.length) * 100), promotores: p, neutros: l.length - p - dt, detratores: dt };
    };
    const porTec = new Map();
    for (const r of resp) {
        const k = r.tecnico || '—';
        if (!porTec.has(k)) porTec.set(k, []);
        porTec.get(k).push(r);
    }
    const enviados = Number(conv && conv.enviados) || 0;
    return {
        periodo_dias: d,
        ...calc(resp),
        taxa_resposta: enviados ? Math.round((Number(conv.respondidos) / enviados) * 100) : null,
        convites: enviados,
        por_tecnico: [...porTec.entries()].map(([tecnico, l]) => ({ tecnico, ...calc(l) })).sort((a, b) => b.respostas - a.respostas).slice(0, 15),
        comentarios: resp.filter((r) => r.comentario).slice(0, 10).map((r) => ({ nps: r.nps, comentario: r.comentario, cliente: r.cliente, chamado: r.numero, tecnico: primeiroNome(r.tecnico), em: r.created_at })),
    };
}

module.exports = { convidarEncerrados, dadosPublicos, responder, resumo, _usarMailer, hash };
