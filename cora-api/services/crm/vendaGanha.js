/**
 * Ponte CRM comercial (DeskcommCRM) → ERP.
 *
 * O CRM cuida de leads e funil; o ERP é a fonte da verdade de clientes, contratos, chamados e cobranças.
 * Quando um negócio é GANHO no CRM, a automação "Avisar outro sistema (webhook)" chama
 * POST /api/webhooks/crm e este módulo cria ou atualiza o cliente no ERP.
 *
 * Contrato do CRM (docs/integracao/webhooks-de-saida.md do DeskcommCRM):
 *   corpo   { event, occurred_at, happened_at, delivery_id, data: { lead, contact, ... } }
 *   X-Webhook-Delivery   id da entrega (igual nas retentativas e no Reenviar) → deduplicação
 *   X-Webhook-Signature  t=<seg unix>,v1=<hex>, v1 = HMAC-SHA256(segredo, "<t>.<delivery>.<corpo cru>")
 */
const crypto = require('crypto');

const JANELA_SEGUNDOS = 300;
const EVENTOS_TRATADOS = ['lead.won'];

/** Confere a assinatura do CRM. Devolve null se ok, ou o motivo da recusa. */
function verificarAssinatura({ segredo, cabecalhos, corpoCru, agoraSeg = Math.floor(Date.now() / 1000) }) {
    if (!segredo) return 'integração não configurada';
    const entrega = cabecalhos['x-webhook-delivery'];
    const assinatura = cabecalhos['x-webhook-signature'];
    // o cabeçalho legado (X-Deskcomm-Signature) não é aceito: só cobre o corpo e vale para sempre
    if (typeof entrega !== 'string' || !entrega || typeof assinatura !== 'string') return 'assinatura ausente';
    const partes = {};
    for (const par of assinatura.split(',')) {
        const i = par.indexOf('=');
        if (i > 0) partes[par.slice(0, i).trim()] = par.slice(i + 1).trim();
    }
    if (!/^\d+$/.test(partes.t || '') || !/^[0-9a-f]{64}$/.test(partes.v1 || '')) return 'assinatura malformada';
    if (Math.abs(agoraSeg - Number(partes.t)) > JANELA_SEGUNDOS) return 'assinatura fora da janela de 5 minutos';
    const esperado = crypto.createHmac('sha256', segredo).update(`${partes.t}.${entrega}.`).update(corpoCru).digest();
    const recebido = Buffer.from(partes.v1, 'hex');
    return esperado.length === recebido.length && crypto.timingSafeEqual(esperado, recebido) ? null : 'assinatura inválida';
}

const texto = (v, max) => {
    if (v == null) return null;
    const s = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    return s ? s.slice(0, max) : null;
};
const digitos = (v) => String(v || '').replace(/\D/g, '');
/** Telefone para comparar: só dígitos, sem o 55 do Brasil na frente. */
const telefoneComparavel = (v) => {
    let d = digitos(v);
    if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
    return d.length >= 10 ? d : null;
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** CPF/CNPJ que o vendedor preencheu num campo personalizado do negócio (cnpj, cpf, cnpj_cpf, documento). */
function documentoDoLead(lead) {
    const cf = lead && lead.custom_fields && typeof lead.custom_fields === 'object' ? lead.custom_fields : {};
    for (const [k, v] of Object.entries(cf)) {
        if (!/^(cnpj|cpf|cnpj_cpf|cpf_cnpj|documento)$/i.test(k)) continue;
        const d = digitos(v);
        if (d.length === 11 || d.length === 14) return d;
    }
    return null;
}

/** O que o CRM manda, já limpo, no formato do cadastro de clientes do ERP. */
function clienteDoEvento(data) {
    const lead = (data && data.lead) || {};
    const contato = (data && data.contact) || {};
    const email = texto(contato.email, 200);
    return {
        nome: texto(contato.display_name, 200) || texto(contato.name, 200) || texto(lead.title, 200),
        email: email && EMAIL_RE.test(email) ? email.toLowerCase() : null,
        celular: texto(contato.phone_number, 50),
        documento: documentoDoLead(lead),
        crmContatoId: texto(contato.id, 100),
        crm: {
            lead_id: texto(lead.id, 100), contato_id: texto(contato.id, 100), titulo: texto(lead.title, 200),
            valor_cents: Number.isFinite(Number(lead.value_cents)) ? Number(lead.value_cents) : null,
            moeda: texto(lead.currency, 10), motivo_ganho: texto(lead.won_reason, 300), origem: texto(lead.source, 100),
            fechado_em: texto(lead.closed_at, 40), tags: Array.isArray(lead.tags) ? lead.tags.slice(0, 30).map((t) => texto(t, 60)).filter(Boolean) : [],
        },
    };
}

const lerJson = (v) => { try { const o = v ? JSON.parse(v) : {}; return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; } };

/** Cliente já existente: mesmo contato do CRM, depois e-mail, depois CPF/CNPJ, depois telefone. */
async function acharCliente(db, tenantId, c) {
    if (c.crmContatoId) {
        const r = await db.dbGet(`SELECT * FROM clientes WHERE tenant_id = ? AND crm_contato_id = ?`, [tenantId, c.crmContatoId]);
        if (r) return { cliente: r, por: 'crm' };
    }
    if (c.email) {
        const r = await db.dbGet(`SELECT * FROM clientes WHERE tenant_id = ? AND LOWER(email) = ? ORDER BY created_at LIMIT 1`, [tenantId, c.email]);
        if (r) return { cliente: r, por: 'email' };
    }
    if (c.documento) {
        const linhas = await db.dbAll(`SELECT * FROM clientes WHERE tenant_id = ? AND (cnpj_cpf IS NOT NULL OR cnpj IS NOT NULL) ORDER BY created_at LIMIT 5000`, [tenantId]);
        const r = linhas.find((x) => digitos(x.cnpj_cpf || x.cnpj) === c.documento);
        if (r) return { cliente: r, por: 'documento' };
    }
    const tel = telefoneComparavel(c.celular);
    if (tel) {
        const linhas = await db.dbAll(`SELECT * FROM clientes WHERE tenant_id = ? AND (telefone IS NOT NULL OR celular IS NOT NULL) ORDER BY created_at LIMIT 5000`, [tenantId]);
        const r = linhas.find((x) => [x.celular, x.telefone].some((t) => telefoneComparavel(t) === tel));
        if (r) return { cliente: r, por: 'telefone' };
    }
    return null;
}

async function auditar(db, { acao, clienteId, detalhes }) {
    try {
        await db.dbRun(`INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES ('crm', 'CRM comercial', ?, 'cliente', ?, ?, NULL)`,
            [acao, clienteId, JSON.stringify(detalhes || {})]);
    } catch (e) { console.warn('[crm] auditoria falhou:', e.message); }
}

/**
 * Negócio ganho → cliente no ERP. Existente: só completa o que está vazio (nunca sobrescreve
 * o cadastro feito no ERP) e guarda o vínculo com o CRM. Novo: cria com status "ativo".
 */
async function registrarVendaGanha(db, { data, tenantId, deliveryId }) {
    const c = clienteDoEvento(data);
    if (!c.nome) {
        const e = new Error('O negócio ganho chegou sem nome do contato nem título.');
        e.status = 422;
        throw e;
    }
    const achado = await acharCliente(db, tenantId, c);
    if (achado) {
        const atual = achado.cliente;
        const sets = [];
        const vals = [];
        const completar = (col, valor) => { if (valor && !atual[col]) { sets.push(`${col} = ?`); vals.push(valor); } };
        completar('email', c.email);
        if (c.celular && !atual.celular && !atual.telefone) completar('celular', c.celular);
        if (c.documento && !atual.cnpj_cpf && !atual.cnpj) { sets.push('cnpj_cpf = ?', 'cnpj = ?'); vals.push(c.documento, c.documento); }
        completar('crm_contato_id', c.crmContatoId);
        const reativado = atual.status === 'excluido' || atual.status === 'inativo';
        if (reativado) sets.push(`status = 'ativo'`);
        const dados = lerJson(atual.dados_json);
        dados.crm = { ...(dados.crm || {}), ...c.crm, atualizado_em: new Date().toISOString() };
        sets.push('dados_json = ?', 'updated_at = CURRENT_TIMESTAMP');
        vals.push(JSON.stringify(dados));
        await db.dbRun(`UPDATE clientes SET ${sets.join(', ')} WHERE id = ? AND tenant_id = ?`, [...vals, atual.id, tenantId]);
        await auditar(db, { acao: 'CRM_VENDA_GANHA_CLIENTE_ATUALIZADO', clienteId: atual.id,
            detalhes: { entrega: deliveryId, lead: c.crm.lead_id, encontrado_por: achado.por, reativado, valor_cents: c.crm.valor_cents } });
        return { resultado: 'atualizado', cliente_id: atual.id, encontrado_por: achado.por, reativado };
    }
    const id = 'cli_' + crypto.randomBytes(6).toString('hex');
    await db.dbRun(`INSERT INTO clientes (id, nome, email, celular, cnpj, cnpj_cpf, status, dados_json, crm_contato_id, tenant_id)
        VALUES (?, ?, ?, ?, ?, ?, 'ativo', ?, ?, ?)`,
    [id, c.nome, c.email, c.celular, c.documento, c.documento, JSON.stringify({ crm: { ...c.crm, criado_em: new Date().toISOString() } }), c.crmContatoId, tenantId]);
    await auditar(db, { acao: 'CRM_VENDA_GANHA_CLIENTE_CRIADO', clienteId: id, detalhes: { entrega: deliveryId, lead: c.crm.lead_id, valor_cents: c.crm.valor_cents } });
    return { resultado: 'criado', cliente_id: id };
}

/**
 * Processa uma entrega já autenticada. A entrega é gravada ANTES do efeito (chave única no
 * delivery_id): retentativa e Reenviar do CRM chegam com o mesmo id e não duplicam o cliente.
 */
async function processarEntrega(db, { corpo, deliveryId, tenantId }) {
    const evento = String((corpo && corpo.event) || '');
    const reserva = await db.dbRun(`INSERT INTO crm_webhook_entregas (delivery_id, evento, tenant_id, resultado) VALUES (?, ?, ?, 'processando')
        ON CONFLICT (delivery_id) DO NOTHING`, [deliveryId, evento.slice(0, 80), tenantId]);
    if (!reserva.changes) {
        const anterior = await db.dbGet(`SELECT resultado, cliente_id FROM crm_webhook_entregas WHERE delivery_id = ?`, [deliveryId]);
        // falhou antes (ex.: banco fora no meio): o Reenviar tenta de novo
        if (!anterior || anterior.resultado !== 'falhou') return { resultado: 'duplicado', cliente_id: anterior ? anterior.cliente_id : null };
        await db.dbRun(`UPDATE crm_webhook_entregas SET resultado = 'processando', erro = NULL WHERE delivery_id = ?`, [deliveryId]);
    }
    try {
        let r;
        if (!EVENTOS_TRATADOS.includes(evento)) r = { resultado: 'ignorado', evento };
        else {
            r = await registrarVendaGanha(db, { data: corpo.data || {}, tenantId, deliveryId });
            // Contratos, fase 2: negocio ganho tambem abre um rascunho de contrato (um por negocio).
            // Falha aqui nao desfaz o cliente: fica no log e o contrato pode ser criado a mao.
            try {
                const Esteira = require('../contratos/esteira');
                await require('../contratos/catalogo').garantirCatalogo(db, tenantId, require('../contratos/modelos').CLAUSULAS_INICIAIS);
                const rasc = await Esteira.rascunhoDoCrm(db, tenantId, { clienteId: r.cliente_id, lead: (corpo.data && corpo.data.lead) || {} });
                if (rasc) r.contrato_id = rasc.id;
            } catch (e) {
                console.error('[crm] rascunho de contrato não criado:', e.message);
            }
            // Comercial integrado, fase C: o negócio ganho fica ligado ao cliente (ficha do cliente)
            try {
                const d = corpo.data || {};
                await require('../clientes/ficha').vincularNegocio(db, { tenant: tenantId, clienteId: r.cliente_id, leadId: d.lead && d.lead.id,
                    contatoId: (d.contact && d.contact.id) || (d.lead && d.lead.contact_id) || null, titulo: d.lead && d.lead.title });
            } catch (e) {
                console.error('[crm] vínculo cliente-negócio não gravado:', e.message);
            }
        }
        await db.dbRun(`UPDATE crm_webhook_entregas SET resultado = ?, cliente_id = ?, processado_em = CURRENT_TIMESTAMP WHERE delivery_id = ?`,
            [r.resultado, r.cliente_id || null, deliveryId]);
        return r;
    } catch (e) {
        await db.dbRun(`UPDATE crm_webhook_entregas SET resultado = 'falhou', erro = ? WHERE delivery_id = ?`, [String(e.message).slice(0, 500), deliveryId]);
        throw e;
    }
}

module.exports = { verificarAssinatura, clienteDoEvento, registrarVendaGanha, processarEntrega, telefoneComparavel, JANELA_SEGUNDOS, EVENTOS_TRATADOS };
