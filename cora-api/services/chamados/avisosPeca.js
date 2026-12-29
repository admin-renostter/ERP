'use strict';
/**
 * Avisos da espera por peça (PR F3 da demanda "falta de peça com data de retorno").
 *
 * Rotina diária (07:05 Brasília) sobre as esperas abertas dos chamados em "Aguardando Peça":
 *  - véspera da data prevista: avisa o técnico (push) e o escritório (e-mail), uma vez só (avisado_vespera_em);
 *  - dia previsto (ou depois, se a rotina ficou parada): o chamado volta para "Em andamento" para a troca e o
 *    fechamento, a espera é encerrada pelo ciclo (com auditoria em nome do sistema) e técnico e escritório são avisados.
 *    Se a peça ainda não chegou, o técnico põe "Aguardando Peça" de novo e informa a nova data.
 * "Aguardando aprovação" (orçamento ou peças) não tem espera por peça e fica fora daqui.
 */
const Config = require('../../config');
const Ciclo = require('./ciclo');

let carteiro = (m) => require('../Mailer').enviarEmail(m);
function _usarMailer(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }

const ESPERA = 'Aguardando Peça';

const FORMATO_SP = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Dia (AAAA-MM-DD) no fuso de Brasília. Monta pelas partes: o texto pronto do formato local muda conforme o ICU do Node. */
const diaSP = (d) => {
    const p = Object.fromEntries(FORMATO_SP.formatToParts(new Date(d)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
};
/**
 * Dia civil de uma coluna DATE. O driver do Postgres entrega DATE como Date à meia-noite do fuso do processo
 * (no servidor, UTC); por isso o dia vem das partes locais, nunca convertido para Brasília, que daria o dia anterior.
 */
const dois = (n) => String(n).padStart(2, '0');
const diaDe = (v) => (v instanceof Date
    ? `${v.getFullYear()}-${dois(v.getMonth() + 1)}-${dois(v.getDate())}`
    : String(v).slice(0, 10));
const diasEntre = (de, ate) => Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 86400000);
const br = (dia) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const esc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function avisarEquipe(linhas) {
    const para = String(Config.texto('CHAMADOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_REPRESENTANTE_EMAIL'))
        .split(/[,;\s]+/).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
    if (!para.length || !linhas.length) return { mode: 'sem_destinatario' };
    const url = `${String(Config.texto('APP_PUBLIC_URL')).replace(/\/+$/, '')}/crm/admin/tickets.html`;
    const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:600px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p>
<h2 style="margin:4px 0 12px">Peças dos chamados</h2><ul>${linhas.map((l) => `<li style="margin-bottom:6px">${l}</li>`).join('')}</ul>
<p><a href="${url}">Abrir os chamados</a></p></div>`;
    try { return (await carteiro({ to: para.join(','), subject: `Peças: ${linhas.length} chamado(s) com retorno previsto`, html, text: linhas.map((l) => '- ' + l.replace(/<[^>]+>/g, '')).join('\n') })) || { mode: 'log' }; }
    catch (e) { console.warn('[avisosPeca] e-mail falhou:', e.message); return { mode: 'falhou' }; }
}

async function avisarTecnico(db, e, titulo, texto) {
    if (!e.tecnico_id) return;
    await require('../PushService').avisarSemErro(db, e.tecnico_id, { titulo, texto, url: 'tech/tickets.html', tag: 'peca-' + e.chamado_id });
}

async function rotina(db, { agora = new Date() } = {}) {
    const out = { vesperas: 0, chegadas: 0, erros: 0 };
    const hoje = diaSP(agora);
    const lista = await db.dbAll(`SELECT e.id AS espera_id, e.tenant_id, e.chamado_id, e.peca, e.retorno_previsto, e.avisado_vespera_em,
            ch.numero, ch.titulo, ch.tecnico_id, c.nome AS cliente_nome
        FROM chamado_espera_peca e
        JOIN chamados ch ON ch.id = e.chamado_id AND ch.tenant_id = e.tenant_id
        LEFT JOIN clientes c ON c.id = ch.cliente_id
        WHERE e.encerrada_em IS NULL AND ch.status = ? AND COALESCE(ch.deleted, 0) = 0
        ORDER BY e.retorno_previsto, e.id LIMIT 2000`, [ESPERA]);
    const linhas = [];
    for (const e of lista) {
        try {
            const data = diaDe(e.retorno_previsto);
            const faltam = diasEntre(hoje, data);
            const nome = `<b>${esc(e.numero || e.chamado_id)}</b> ${esc(String(e.titulo || '').slice(0, 60))} (${esc(e.cliente_nome || 'sem cliente')})`;
            const resumo = `${e.numero || e.chamado_id} · ${String(e.titulo || '').slice(0, 60)} (${e.cliente_nome || 'sem cliente'})`;
            const peca = e.peca ? ` "${e.peca}"` : '';
            if (faltam <= 0) {
                const sistema = { tenantId: e.tenant_id, usuarioId: 'sistema', nome: 'Sistema (aviso de peça)', papel: 'admin' };
                await Ciclo.mudarStatus(db, sistema, { id: e.chamado_id, para: 'Em Andamento', origem: 'rotina-peca' });
                await avisarTecnico(db, e, 'Chegou o dia da peça', `${resumo}. Faça a troca; se a peça não chegou, informe a nova data.`);
                linhas.push(`${nome}: chegou o dia previsto da peça${esc(peca)} (${br(data)}). O chamado voltou para <b>Em andamento</b>; se a peça não chegou, o técnico informa a nova data.`);
                out.chegadas++;
            } else if (faltam === 1 && !e.avisado_vespera_em) {
                const r = await db.dbRun(`UPDATE chamado_espera_peca SET avisado_vespera_em = CURRENT_TIMESTAMP
                    WHERE id = ? AND tenant_id = ? AND avisado_vespera_em IS NULL AND encerrada_em IS NULL`, [e.espera_id, e.tenant_id]);
                if (r && r.changes) {
                    await avisarTecnico(db, e, 'A peça chega amanhã', `${resumo}${peca ? ' · peça' + peca : ''}. Organize a visita para a troca.`);
                    linhas.push(`${nome}: a peça${esc(peca)} está prevista para <b>amanhã</b> (${br(data)}).`);
                    out.vesperas++;
                }
            }
        } catch (err) {
            out.erros++;
            console.warn('[avisosPeca] chamado', e.chamado_id, 'falhou:', err.message);
        }
    }
    if (linhas.length) await avisarEquipe(linhas);
    return out;
}

module.exports = { rotina, _usarMailer };
