/**
 * Comercial integrado, fase 3 — formalização depois da reunião.
 *
 *  - E-mail de resumo ao cliente: montado a partir da ata APROVADA (sem IA: o texto é o que você revisou),
 *    fica como rascunho na tela da reunião; você edita e clica em "Enviar". Sai pelo e-mail do ERP (SMTP)
 *    e o envio fica registrado no negócio do CRM, no campo "Última reunião (ERP)" (data, destinatário e assunto).
 *  - Proposta em rascunho: quando a ata marca pedido de proposta, o ERP cria a proposta no negócio do CRM com os
 *    itens levantados e o PREÇO EM BRANCO. O modelo e os preços ficam com você, no CRM.
 */
let carteiro = (m) => require('../Mailer').enviarEmail(m);
function _usarCarteiro(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }

const crmBase = () => String(process.env.CRM_API_URL || 'https://crm.renostter.com').replace(/\/+$/, '');
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const dataBr = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
const ddmm = (s) => dataBr(s).slice(0, 5);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function erro(codigo, msg, status = 400) { return Object.assign(new Error(msg), { code: codigo, status }); }
const isoDe = (v) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

/** Mesmo canal do resto das reuniões (services/reunioes/index.js), para um só ponto de teste e de token. */
const crm = (caminho, opts = {}) => require('./index').chamarCrm(`${crmBase()}${caminho}`, opts);

/* ---------- e-mail de resumo ---------- */

function primeiroNome(ata, r) {
    const p = (ata.participantes || []).find((x) => x && x.nome && !/renostter/i.test(`${x.empresa || ''} ${x.nome}`));
    if (p) return String(p.nome).trim().split(/\s+/).filter((w) => !/^(dr|dra|sr|sra|srta|eng|prof|profa)\.?$/i.test(w))[0] || String(p.nome).trim();
    return r.cliente ? String(r.cliente).trim() : '';
}

/** Monta o rascunho (para, assunto, corpo em texto) a partir da ata aprovada. */
function montar(r, ata, { para = '', prazoProposta = null } = {}) {
    const data = isoDe(r.data_reuniao);
    const nome = primeiroNome(ata, r);
    const nossas = (ata.acoes || []).filter((a) => a.lado !== 'cliente');
    const doCliente = (ata.acoes || []).filter((a) => a.lado === 'cliente');
    const comPrazo = (a) => `- ${a.descricao}${a.prazo ? ` (até ${ddmm(a.prazo)})` : ''}`;
    const datas = nossas.map((a) => a.prazo).filter(Boolean).sort();
    const proximo = datas[0] ? `Próximo contato: até ${dataBr(datas[0])}${nossas.find((a) => a.prazo === datas[0]) ? `, para ${nossas.find((a) => a.prazo === datas[0]).descricao.replace(/^./, (c) => c.toLowerCase())}` : ''}.`
        : (ata.proximos_passos || [])[0] ? `Próximo passo: ${ata.proximos_passos[0]}` : null;
    const blocos = [
        `Olá${nome ? `, ${nome}` : ''},`,
        `Obrigado pela reunião${data ? ` de ${dataBr(data)}` : ''}. Segue o resumo do que conversamos.`,
        ata.resumo ? `Resumo\n${ata.resumo}` : null,
        (ata.decisoes || []).length ? `O que ficou combinado\n${ata.decisoes.map((d) => `- ${d}`).join('\n')}` : null,
        nossas.length ? `Próximos passos da Renostter\n${nossas.map(comPrazo).join('\n')}` : null,
        doCliente.length ? `Do seu lado\n${doCliente.map(comPrazo).join('\n')}` : null,
        ata.pedido_proposta && ata.pedido_proposta.pedido ? `Vamos enviar a proposta${prazoProposta ? ` até ${dataBr(prazoProposta)}` : ' nos próximos dias'}.` : null,
        proximo,
        'Se algo neste resumo não ficou como combinamos, é só responder este e-mail.',
        [r.responsavel_nome || null, 'Renostter Climatização', 'WhatsApp (11) 95273-0593'].filter(Boolean).join('\n'),
    ].filter(Boolean);
    return {
        para: para || '',
        assunto: `Resumo da nossa reunião${data ? ` de ${ddmm(data)}` : ''} — Renostter Climatização`,
        corpo: blocos.join('\n\n'),
    };
}

/** Texto → HTML simples: parágrafos, listas com "- " e a primeira linha de cada bloco de lista em negrito. */
function paraHtml(texto) {
    const blocos = String(texto).replace(/\r/g, '').split(/\n{2,}/);
    const html = blocos.map((b) => {
        const ls = b.split('\n');
        const itens = ls.filter((l) => /^\s*-\s+/.test(l));
        if (itens.length && itens.length >= ls.length - 1) {
            const titulo = ls.length > itens.length ? `<p style="margin:0 0 4px"><b>${esc(ls[0])}</b></p>` : '';
            return `${titulo}<ul style="margin:0 0 14px;padding-left:20px">${itens.map((l) => `<li>${esc(l.replace(/^\s*-\s+/, ''))}</li>`).join('')}</ul>`;
        }
        if (ls.length > 1 && /^(Resumo)$/.test(ls[0])) return `<p style="margin:0 0 4px"><b>${esc(ls[0])}</b></p><p style="margin:0 0 14px">${esc(ls.slice(1).join(' '))}</p>`;
        return `<p style="margin:0 0 14px">${ls.map(esc).join('<br>')}</p>`;
    }).join('');
    return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2937;max-width:640px">${html}</div>`;
}

async function emailDoContato(contatoId) {
    if (!contatoId || !process.env.CRM_API_TOKEN) return '';
    try {
        const c = await crm(`/api/v1/contacts/${encodeURIComponent(contatoId)}`);
        const e = c && (c.email || (c.contact && c.contact.email));
        return e && EMAIL.test(e) ? String(e).toLowerCase() : '';
    } catch (_) { return ''; }
}

/** Na aprovação: guarda o rascunho na reunião (não envia nada). */
async function prepararRascunho(db, { tenant = 'tnt_default', id, prazoProposta = null }) {
    const r = await db.dbGet('SELECT * FROM reunioes WHERE tenant_id = ? AND id = ?', [tenant, id]);
    if (!r || r.email_enviado_em) return null;
    let ata; try { ata = JSON.parse(r.ata_revisada_json); } catch (_) { return null; }
    const para = await emailDoContato(r.crm_contato_id);
    const rasc = montar(r, ata, { para, prazoProposta });
    await db.dbRun('UPDATE reunioes SET email_json = ? WHERE id = ?', [JSON.stringify(rasc), id]);
    return rasc;
}

/** Envia o e-mail revisado e registra no negócio do CRM. */
async function enviar(db, { tenant = 'tnt_default', id, para, assunto, corpo, usuario = {}, agora = new Date(), campoReuniao = 'ultima_reuniao' }) {
    const r = await db.dbGet('SELECT * FROM reunioes WHERE tenant_id = ? AND id = ?', [tenant, id]);
    if (!r) throw erro('REUNIAO_NAO_ENCONTRADA', 'Reunião não encontrada.', 404);
    if (!['aprovada', 'enviada_crm'].includes(r.status)) throw erro('REUNIAO_STATUS', 'Aprove a ata antes de enviar o resumo ao cliente.', 409);
    if (r.email_enviado_em) throw erro('EMAIL_JA_ENVIADO', `O resumo já foi enviado em ${dataBr(isoDe(r.email_enviado_em))} para ${r.email_enviado_para}.`, 409);
    const dest = String(para || '').split(/[,;]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!dest.length || dest.length > 5 || !dest.every((e) => EMAIL.test(e))) throw erro('EMAIL_INVALIDO', 'Informe o e-mail do cliente (até 5, separados por vírgula).');
    const a = String(assunto || '').trim().slice(0, 180), c = String(corpo || '').trim();
    if (!a || !c) throw erro('EMAIL_VAZIO', 'Assunto e texto do e-mail são obrigatórios.');
    if (c.length > 20000) throw erro('EMAIL_LONGO', 'O texto passou de 20.000 caracteres.');
    const res = await carteiro({ to: dest.join(','), subject: a, text: c, html: paraHtml(c) });
    if (res && res.mode && res.mode !== 'smtp') {
        throw erro('EMAIL_NAO_SAIU', res.mode === 'log' ? 'O envio de e-mail (SMTP) não está configurado no ERP; nada foi enviado.' : `O e-mail não saiu: ${res.error || 'falha no envio'}.`, 502);
    }
    await db.dbRun('UPDATE reunioes SET email_json = ?, email_enviado_em = ?, email_enviado_para = ?, email_enviado_por = ?, atualizado_em = ? WHERE id = ?',
        [JSON.stringify({ para: dest.join(', '), assunto: a, corpo: c }), agora, dest.join(', '), usuario.nome || usuario.id || null, agora, id]);
    // registro no negócio do CRM: a linha entra no campo "Última reunião (ERP)", que o CRM mescla por chave
    let registro = 'sem negócio do CRM';
    if (r.crm_lead_id && process.env.CRM_API_TOKEN) {
        try {
            const Reun = require('./index');
            let ata = {}; try { ata = JSON.parse(r.ata_revisada_json) || {}; } catch (_) { ata = {}; }
            const app = String(process.env.APP_PUBLIC_URL || 'https://erp.renostter.com').replace(/\/+$/, '');
            const base = Reun.resumoParaCrm(r, ata, `${app}/admin/reunioes.html?id=${encodeURIComponent(id)}`);
            const linha = `E-mail de resumo enviado em ${dataBr(agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }))} para ${dest.join(', ')}: "${a}".`;
            await crm(`/api/v1/leads/${encodeURIComponent(r.crm_lead_id)}`, { method: 'PATCH', body: JSON.stringify({ custom_fields: { [campoReuniao]: `${linha}\n${base}`.slice(0, 2000) } }) });
            registro = 'registrado no negócio do CRM';
        } catch (e) { registro = `não registrado no CRM (${e.message})`.slice(0, 200); }
    }
    return { enviado: true, para: dest.join(', '), registro };
}

/* ---------- proposta em rascunho no CRM ---------- */

function itensDaAta(ata) {
    const lv = ata.levantamento || {};
    const eq = (lv.equipamentos || []).filter((e) => e && e.tipo);
    if (eq.length) {
        return eq.slice(0, 40).map((e, i) => ({ product_id: null, descricao: [e.tipo, e.observacao].filter(Boolean).join(' — ').slice(0, 500),
            quantidade: Number(e.quantidade) > 0 ? Number(e.quantidade) : 1, preco_unitario_cents: null, desconto_cents: 0, position: i }));
    }
    return ((ata.pedido_proposta && ata.pedido_proposta.itens) || []).filter(Boolean).slice(0, 40).map((t, i) => {
        const m = String(t).trim().match(/^(\d+(?:[.,]\d+)?)\s*(?:x|×|un\.?|unid(?:ades)?\.?)?\s+(.+)$/i);
        return { product_id: null, descricao: (m ? m[2] : String(t)).slice(0, 500), quantidade: m ? Number(m[1].replace(',', '.')) || 1 : 1, preco_unitario_cents: null, desconto_cents: 0, position: i };
    });
}

/**
 * Cria o rascunho da proposta (itens sem preço). Devolve { id } ou { existente: id } quando o negócio já tem
 * um rascunho aberto, ou { erro }. Nunca lança: a proposta não segura as tarefas da ata.
 */
async function criarProposta(r, ata) {
    const pp = ata.pedido_proposta || {};
    if (!pp.pedido || pp.crm_proposta_id || !r.crm_lead_id || !process.env.CRM_API_TOKEN) return null;
    const itens = itensDaAta(ata);
    const lv = ata.levantamento || {};
    const titulo = `Proposta${r.cliente ? ` — ${r.cliente}` : ''}${lv.local ? ` (${lv.local})` : ''}`.slice(0, 200);
    try {
        const d = await crm('/api/v1/proposals', { method: 'POST', body: JSON.stringify({ lead_id: r.crm_lead_id, titulo, itens }) });
        return { id: String((d && d.id) || 'criada'), itens: itens.length };
    } catch (e) {
        if (e.status === 409) {
            let j = null; try { j = JSON.parse(e.corpo || '{}'); } catch (_) { j = null; }
            const ex = j && j.error && j.error.details && j.error.details.rascunho_aberto_id;
            return { existente: ex || 'sim' };
        }
        return { erro: e.message.slice(0, 200) };
    }
}

module.exports = { montar, paraHtml, prepararRascunho, enviar, criarProposta, itensDaAta, _usarCarteiro };
