/**
 * Onda 3 — mensagens ao cliente por e-mail e WhatsApp (API oficial da Meta, WhatsApp Cloud API).
 *
 * - Fila mensagens_saida (uma linha por canal), idempotente por (referencia, canal): repetir não reenvia.
 * - E-mail sai na hora (Mailer). WhatsApp sai pela rotina mensagens.whatsapp (1 min) com novas tentativas
 *   (1, 5, 15, 60 min; depois erro definitivo) e status pelo webhook (enviado, entregue, lido, falhou).
 * - WhatsApp só para cliente com autorização (clientes.whatsapp_autorizado = 1, LGPD + regra da Meta).
 *   Cliente que responde SAIR/PARAR perde a autorização na hora.
 * - Fora da janela de 24 h a Meta só aceita MODELOS aprovados: cada modelo abaixo tem o nome do template
 *   (WHATSAPP_MODELO_<NOME>) e a ordem dos parâmetros {{1}}, {{2}}… a cadastrar no WhatsApp Manager.
 *
 * .env: WHATSAPP_ATIVO=true, WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN,
 *       WHATSAPP_API_VERSION (v21.0), WHATSAPP_IDIOMA (pt_BR).
 */
const crypto = require('crypto');
const Config = require('../config');

const MODELOS = {
    visita_agendada: {
        template: 'renostter_visita_agendada', parametros: ['cliente', 'data', 'tecnico', 'chamado'],
        assunto: (d) => `Atendimento agendado: ${d.data}`,
        texto: (d) => `Olá, ${d.cliente}! Agendamos o atendimento do chamado ${d.chamado} para ${d.data}${d.tecnico ? ` com o técnico ${d.tecnico}` : ''}. Se precisar remarcar, responda esta mensagem.`,
    },
    lembrete_visita: {
        template: 'renostter_lembrete_visita', parametros: ['cliente', 'data', 'tecnico'],
        assunto: (d) => `Lembrete: atendimento amanhã (${d.data})`,
        texto: (d) => `Olá, ${d.cliente}! Lembrete: amanhã, ${d.data}, ${d.tecnico ? `o técnico ${d.tecnico}` : 'nossa equipe'} vai até você.`,
    },
    cobranca_emitida: {
        template: 'renostter_cobranca', parametros: ['cliente', 'valor', 'vencimento', 'link'],
        assunto: (d) => `Cobrança de ${d.valor} — vence ${d.vencimento}`,
        texto: (d) => `Olá, ${d.cliente}! Sua cobrança de ${d.valor} vence em ${d.vencimento}. Pague por aqui: ${d.link}`,
    },
    nps_convite: {
        template: 'renostter_avaliacao', parametros: ['cliente', 'chamado', 'link'],
        assunto: () => 'Como foi o nosso atendimento?',
        texto: (d) => `Olá, ${d.cliente}! Concluímos o chamado ${d.chamado}. Leva 1 minuto avaliar: ${d.link}`,
    },
    reagendamento_proposta: {
        template: 'renostter_reagendamento_proposta', parametros: ['cliente', 'chamado', 'quem', 'data'],
        assunto: (d) => `Pedido de reagendamento do chamado ${d.chamado}`,
        texto: (d) => `Olá, ${d.cliente}! ${d.quem} pediu para remarcar o atendimento do chamado ${d.chamado} para ${d.data}. Responda pelo portal do cliente, no chamado.`,
    },
    reagendamento_resposta: {
        template: 'renostter_reagendamento_resposta', parametros: ['cliente', 'chamado', 'resultado', 'data'],
        assunto: (d) => `Reagendamento do chamado ${d.chamado}: ${d.resultado}`,
        texto: (d) => `Olá, ${d.cliente}! O pedido de reagendamento do chamado ${d.chamado} foi ${d.resultado}. Atendimento: ${d.data}.`,
    },
};
const ESPERAS_MIN = [1, 5, 15, 60];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function telefoneE164(v) {
    let d = String(v || '').replace(/\D/g, '');
    if (!d) return null;
    if (d.startsWith('0')) d = d.replace(/^0+/, '');
    if (d.length === 10 || d.length === 11) d = '55' + d; // DDD + número brasileiro
    return d.length >= 12 && d.length <= 13 && d.startsWith('55') ? d : null;
}
function whatsappAtivo() { return Config.texto('WHATSAPP_ATIVO') === 'true' && !!Config.texto('WHATSAPP_TOKEN') && !!Config.texto('WHATSAPP_PHONE_NUMBER_ID'); }
function nomeTemplate(modelo) {
    const variavel = `WHATSAPP_MODELO_${modelo.toUpperCase()}`; // uma por modelo, todas declaradas no catálogo
    return Config.texto(variavel) || MODELOS[modelo].template;
}

let carteiro = (m) => require('./Mailer').enviarEmail(m);
let http = (...a) => fetch(...a);
function _usar({ mailer, fetch: f } = {}) { if (mailer !== undefined) carteiro = mailer || ((m) => require('./Mailer').enviarEmail(m)); if (f !== undefined) http = f || ((...a) => fetch(...a)); }

/**
 * Enfileira/envia uma mensagem.
 * @param {object} p { modelo, cliente_id?, cliente?: {nome,email,telefone}, dados, referencia, canais?: ['email','whatsapp'] }
 */
async function enviar(db, { modelo, cliente_id = null, cliente = null, dados = {}, referencia, canais = ['email', 'whatsapp'] } = {}, { agora = new Date() } = {}) {
    const m = MODELOS[modelo];
    if (!m) throw new Error(`Modelo de mensagem desconhecido: ${modelo}`);
    if (!referencia) throw new Error('referencia é obrigatória (evita mensagem repetida).');
    let cli = cliente || {};
    let autorizado = false;
    if (cliente_id) {
        const r = await db.dbGet(`SELECT id, nome, email, telefone, celular, whatsapp_autorizado, tenant_id FROM clientes WHERE id = ?`, [cliente_id]);
        if (r) { cli = { nome: r.nome, email: r.email, telefone: r.celular || r.telefone, tenant_id: r.tenant_id }; autorizado = Number(r.whatsapp_autorizado) === 1; }
    }
    const out = { email: null, whatsapp: null };
    const texto = m.texto(dados);
    if (canais.includes('email') && cli.email && /@/.test(cli.email)) {
        const id = 'msg_' + crypto.randomBytes(8).toString('hex');
        const ins = await db.dbRun(`INSERT INTO mensagens_saida (id, tenant_id, cliente_id, canal, modelo, destino, referencia, conteudo, status, criado_em)
            VALUES (?, ?, ?, 'email', ?, ?, ?, ?, 'pendente', ?) ON CONFLICT (referencia, canal) DO NOTHING`,
        [id, cli.tenant_id || 'tnt_default', cliente_id, modelo, cli.email, referencia, texto, agora]);
        if (ins && ins.changes) {
            try {
                await carteiro({ to: cli.email, subject: m.assunto(dados), text: texto,
                    html: `<div style="font-family:system-ui,Arial,sans-serif;max-width:560px;color:#12303f"><p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p><p>${esc(texto).replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</p></div>` });
                await db.dbRun(`UPDATE mensagens_saida SET status = 'enviado', enviado_em = ? WHERE id = ?`, [agora, id]);
                out.email = 'enviado';
            } catch (e) {
                await db.dbRun(`UPDATE mensagens_saida SET status = 'erro', erro = ? WHERE id = ?`, [String(e.message).slice(0, 300), id]);
                out.email = 'erro';
            }
        } else out.email = 'repetido';
    }
    const fone = telefoneE164(cli.telefone);
    if (canais.includes('whatsapp') && fone && (autorizado || !cliente_id && cliente && cliente.whatsapp_autorizado)) {
        const params = m.parametros.map((k) => String(dados[k] == null ? '' : dados[k]).slice(0, 900));
        const id = 'msg_' + crypto.randomBytes(8).toString('hex');
        const ins = await db.dbRun(`INSERT INTO mensagens_saida (id, tenant_id, cliente_id, canal, modelo, destino, referencia, conteudo, parametros_json, status, proxima_em, criado_em)
            VALUES (?, ?, ?, 'whatsapp', ?, ?, ?, ?, ?, 'pendente', ?, ?) ON CONFLICT (referencia, canal) DO NOTHING`,
        [id, cli.tenant_id || 'tnt_default', cliente_id, modelo, fone, referencia, texto, JSON.stringify(params), agora, agora]);
        out.whatsapp = ins && ins.changes ? 'na_fila' : 'repetido';
    } else if (canais.includes('whatsapp')) out.whatsapp = !fone ? 'sem_telefone' : 'sem_autorizacao';
    return out;
}

async function enviarWhatsapp(msg) {
    const v = Config.texto('WHATSAPP_API_VERSION');
    const params = JSON.parse(msg.parametros_json || '[]');
    const corpo = {
        messaging_product: 'whatsapp', to: msg.destino, type: 'template',
        template: { name: nomeTemplate(msg.modelo), language: { code: Config.texto('WHATSAPP_IDIOMA') },
            components: params.length ? [{ type: 'body', parameters: params.map((t) => ({ type: 'text', text: t || '-' })) }] : [] },
    };
    const r = await http(`https://graph.facebook.com/${v}/${Config.bruto('WHATSAPP_PHONE_NUMBER_ID')}/messages`, {
        method: 'POST', headers: { Authorization: `Bearer ${Config.bruto('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
        const e = new Error((j.error && (j.error.error_user_msg || j.error.message)) || `Meta respondeu ${r.status}`);
        e.definitivo = r.status >= 400 && r.status < 500 && r.status !== 429;
        throw e;
    }
    return (j.messages && j.messages[0] && j.messages[0].id) || null;
}

/** Rotina: entrega o WhatsApp pendente (com novas tentativas). */
async function entregarWhatsapp(db, { agora = new Date() } = {}) {
    if (!whatsappAtivo()) return { desligado: true };
    const fila = await db.dbAll(`SELECT * FROM mensagens_saida WHERE canal = 'whatsapp' AND status = 'pendente' AND (proxima_em IS NULL OR proxima_em <= ?) ORDER BY criado_em LIMIT 50`, [agora]);
    let enviados = 0, falhas = 0;
    for (const m of fila) {
        try {
            const wid = await enviarWhatsapp(m);
            await db.dbRun(`UPDATE mensagens_saida SET status = 'enviado', externo_id = ?, enviado_em = ?, erro = NULL WHERE id = ?`, [wid, agora, m.id]);
            enviados++;
        } catch (e) {
            falhas++;
            const t = (Number(m.tentativas) || 0) + 1;
            const fim = e.definitivo || t > ESPERAS_MIN.length;
            await db.dbRun(`UPDATE mensagens_saida SET tentativas = ?, erro = ?, status = ?, proxima_em = ? WHERE id = ?`,
                [t, String(e.message).slice(0, 300), fim ? 'erro' : 'pendente', fim ? null : new Date(agora.getTime() + ESPERAS_MIN[t - 1] * 60000), m.id]);
        }
    }
    return { enviados, falhas };
}

const PALAVRAS_SAIR = /^\s*(sair|parar|pare|stop|cancelar|descadastrar)\s*$/i;

/** Webhook da Meta: verificação (GET) e eventos (POST, assinado com WHATSAPP_APP_SECRET). */
function verificarAssinatura(rawBody, assinatura) {
    const segredo = Config.bruto('WHATSAPP_APP_SECRET');
    if (!segredo || !assinatura || !rawBody) return false;
    const esperado = 'sha256=' + crypto.createHmac('sha256', segredo).update(rawBody).digest('hex');
    const a = Buffer.from(String(assinatura)), b = Buffer.from(esperado);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function processarWebhook(db, body = {}, { agora = new Date() } = {}) {
    let status = 0, saidas = 0;
    for (const entry of body.entry || []) {
        for (const ch of entry.changes || []) {
            const v = ch.value || {};
            for (const s of v.statuses || []) {
                const mapa = { sent: 'enviado', delivered: 'entregue', read: 'lido', failed: 'erro' };
                if (!mapa[s.status]) continue;
                const erroTxt = s.errors && s.errors[0] ? (s.errors[0].title || s.errors[0].message || '').slice(0, 300) : null;
                await db.dbRun(`UPDATE mensagens_saida SET status = ?, erro = COALESCE(?, erro), atualizado_em = ? WHERE externo_id = ? AND canal = 'whatsapp'`, [mapa[s.status], erroTxt, agora, s.id]);
                status++;
            }
            for (const m of v.messages || []) {
                const texto = m.text && m.text.body;
                if (texto && PALAVRAS_SAIR.test(texto)) {
                    const fone = telefoneE164(m.from);
                    const alvo = fone ? fone.slice(-8) : null;
                    if (alvo) {
                        const r = await db.dbRun(`UPDATE clientes SET whatsapp_autorizado = 0 WHERE whatsapp_autorizado = 1 AND RIGHT(REGEXP_REPLACE(COALESCE(celular, telefone, ''), '\\D', '', 'g'), 8) = ?`, [alvo]);
                        saidas += (r && r.changes) || 0;
                    }
                }
            }
        }
    }
    return { status, saidas };
}

/** Autorizacao de WhatsApp de um cliente do tenant (LGPD). Status 404 se o cliente nao for do tenant. */
async function autorizacaoDoCliente(db, tenant, id) {
    const c = await db.dbGet(`SELECT id, nome, celular, telefone, whatsapp_autorizado, whatsapp_autorizado_em, whatsapp_autorizado_por FROM clientes WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [id, tenant]);
    if (!c) throw Object.assign(new Error('Cliente não encontrado.'), { status: 404 });
    return { cliente_id: c.id, autorizado: Number(c.whatsapp_autorizado) === 1, em: c.whatsapp_autorizado_em, por: c.whatsapp_autorizado_por,
        telefone_valido: !!telefoneE164(c.celular || c.telefone) };
}

/** Grava quem autorizou (ou revogou) o WhatsApp do cliente e quando. A rota confere o tenant antes, com autorizacaoDoCliente. */
function registrarAutorizacao(db, id, autorizado, por) {
    return db.dbRun(`UPDATE clientes SET whatsapp_autorizado = ?, whatsapp_autorizado_em = CURRENT_TIMESTAMP, whatsapp_autorizado_por = ? WHERE id = ?`, [autorizado ? 1 : 0, por, id]);
}

/** Painel: situação do canal e números do mês. */
async function situacao(db, tenant) {
    const r = await db.dbAll(`SELECT canal, status, COUNT(*) AS n FROM mensagens_saida WHERE COALESCE(tenant_id, 'tnt_default') = ? AND criado_em >= date_trunc('month', NOW()) GROUP BY canal, status`, [tenant]);
    const aut = await db.dbGet(`SELECT COUNT(*) FILTER (WHERE whatsapp_autorizado = 1) AS sim, COUNT(*) AS total FROM clientes WHERE COALESCE(tenant_id, 'tnt_default') = ?`, [tenant]);
    return { whatsapp_ativo: whatsappAtivo(), modelos: Object.fromEntries(Object.keys(MODELOS).map((k) => [k, { template: nomeTemplate(k), parametros: MODELOS[k].parametros }])),
        mes: r.map((x) => ({ canal: x.canal, status: x.status, n: Number(x.n) })), clientes_autorizados: Number(aut && aut.sim) || 0, clientes: Number(aut && aut.total) || 0 };
}

module.exports = { MODELOS, enviar, entregarWhatsapp, processarWebhook, verificarAssinatura, situacao, autorizacaoDoCliente, registrarAutorizacao, telefoneE164, whatsappAtivo, _usar };
