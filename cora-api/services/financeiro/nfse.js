/**
 * Onda 2 — NFS-e automática pelo Asaas.
 *
 * Quando uma cobrança do Asaas é paga, o ERP agenda e emite a nota fiscal de serviço pelo próprio Asaas
 * (POST /invoices + /authorize), guarda número, PDF e XML em notas_fiscais e acompanha pelo webhook
 * (INVOICE_AUTHORIZED, INVOICE_ERROR, INVOICE_CANCELED...). Também dá para emitir na mão pela tela Financeiro.
 *
 * Pré-requisitos (fora do ERP): informações fiscais cadastradas na conta Asaas (inscrição municipal,
 * certificado/senha da prefeitura) e o evento "Notas fiscais" ligado no webhook do Asaas.
 *
 * Configuração (.env):
 *   NFSE_ATIVO=true                       emite sozinho ao pagar (sem isso, só manual)
 *   NFSE_SERVICO_ID=... ou NFSE_SERVICO_CODIGO=14.01   serviço municipal (lista em /api/financeiro/nfse/servicos)
 *   NFSE_SERVICO_NOME="Manutenção de ar-condicionado"
 *   NFSE_DESCRICAO="Manutenção preventiva e corretiva de climatização — contrato {contrato}"
 *   NFSE_ISS=3   NFSE_RETER_ISS=false   NFSE_PIS / NFSE_COFINS / NFSE_CSLL / NFSE_INSS / NFSE_IR (padrão 0)
 *   Reforma tributária (se a prefeitura exigir): NFSE_NBS, NFSE_SITUACAO_TRIBUTARIA, NFSE_CLASSIFICACAO_TRIBUTARIA, NFSE_INDICADOR_OPERACAO
 */
const crypto = require('crypto');
const Alertas = require('../alertas');
const Config = require('../../config');

const FINAIS = ['AUTHORIZED', 'CANCELED'];
const ROTULO = { SCHEDULED: 'Agendada', SYNCHRONIZED: 'Enviada à prefeitura', AUTHORIZED: 'Emitida', PROCESSING_CANCELLATION: 'Cancelando',
    CANCELED: 'Cancelada', CANCELLATION_DENIED: 'Cancelamento negado', ERROR: 'Erro' };

function erro(status, msg, code) { return Object.assign(new Error(msg), { status, code }); }
const num = (v, p = 0) => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : p; };
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

function config() {
    return {
        automatico: Config.texto('NFSE_ATIVO') === 'true',
        servicoId: Config.texto('NFSE_SERVICO_ID') || null,
        servicoCodigo: Config.texto('NFSE_SERVICO_CODIGO') || null,
        servicoNome: Config.texto('NFSE_SERVICO_NOME') || null,
        descricao: Config.texto('NFSE_DESCRICAO'),
        observacoes: Config.texto('NFSE_OBSERVACOES'),
        impostos: { retainIss: Config.texto('NFSE_RETER_ISS') === 'true', iss: num(Config.bruto('NFSE_ISS')), cofins: num(Config.bruto('NFSE_COFINS')), csll: num(Config.bruto('NFSE_CSLL')), inss: num(Config.bruto('NFSE_INSS')), ir: num(Config.bruto('NFSE_IR')), pis: num(Config.bruto('NFSE_PIS')) },
        reforma: { nbsCode: Config.texto('NFSE_NBS') || null, taxSituationCode: Config.texto('NFSE_SITUACAO_TRIBUTARIA') || null, taxClassificationCode: Config.texto('NFSE_CLASSIFICACAO_TRIBUTARIA') || null, operationIndicatorCode: Config.texto('NFSE_INDICADOR_OPERACAO') || null },
    };
}
function configurada(c = config()) { return !!(c.servicoId || c.servicoCodigo); }

let gatewayDe = async () => require('../pagamentos/gateways').obter('asaas');
function _usarGateway(f) { gatewayDe = f || (async () => require('../pagamentos/gateways').obter('asaas')); }

async function notaDaCobranca(db, cobrancaId) {
    return db.dbGet(`SELECT * FROM notas_fiscais WHERE cobranca_id = ? ORDER BY criado_em DESC LIMIT 1`, [cobrancaId]);
}

function paraTela(n) {
    if (!n) return null;
    return { id: n.id, status: n.status, rotulo: ROTULO[n.status] || n.status, numero: n.numero || null, pdf: n.pdf_url || null, xml: n.xml_url || null, erro: n.erro || null, emitida_em: n.emitida_em || null };
}

/** Agenda e emite a NFS-e da cobrança (idempotente: não duplica nota válida). */
async function emitir(db, cobrancaId, { usuario = null, agora = new Date() } = {}) {
    const c = config();
    if (!configurada(c)) throw erro(400, 'Configure o serviço municipal da NFS-e (NFSE_SERVICO_ID ou NFSE_SERVICO_CODIGO) antes de emitir.', 'NFSE_SEM_SERVICO');
    const cob = await db.dbGet(`SELECT * FROM cobrancas WHERE id = ?`, [cobrancaId]);
    if (!cob) throw erro(404, 'Cobrança não encontrada.', 'COBRANCA_NAO_ENCONTRADA');
    if (cob.gateway_provider !== 'asaas' || !cob.gateway_invoice_id || Number(cob.mock) === 1 && Config.emProducao()) {
        throw erro(400, 'A NFS-e automática é emitida para cobranças do Asaas.', 'NFSE_SO_ASAAS');
    }
    if (cob.status === 'CANCELLED') throw erro(409, 'Cobrança cancelada não gera nota.', 'COBRANCA_CANCELADA');
    const ja = await notaDaCobranca(db, cobrancaId);
    if (ja && !['ERROR', 'CANCELED'].includes(ja.status)) return paraTela(ja);

    const cli = cob.client_id ? await db.dbGet(`SELECT nome FROM clientes WHERE id = ?`, [cob.client_id]) : null;
    const taxes = { ...c.impostos };
    for (const [k, v] of Object.entries(c.reforma)) if (v) taxes[k] = v;
    const ehParcelado = String(cob.gateway_invoice_id).startsWith('ins_');
    const corpo = {
        [ehParcelado ? 'installment' : 'payment']: cob.gateway_invoice_id,
        serviceDescription: c.descricao.replace('{contrato}', cob.contract_id ? ` — contrato ${cob.contract_id}` : '').replace('{cliente}', cli ? cli.nome : ''),
        observations: c.observacoes || `Cobrança ${cob.id}`,
        externalReference: cob.id,
        value: Number(cob.valor),
        deductions: 0,
        effectiveDate: hojeSP(),
        municipalServiceName: c.servicoNome || c.servicoCodigo || 'Serviço',
        taxes,
    };
    if (c.servicoId) corpo.municipalServiceId = c.servicoId; else corpo.municipalServiceCode = c.servicoCodigo;

    const id = 'nf_' + crypto.randomBytes(8).toString('hex');
    await db.dbRun(`INSERT INTO notas_fiscais (id, tenant_id, cobranca_id, contrato_id, cliente_id, valor, status, criado_por, criado_em, atualizado_em)
        VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE', ?, ?, ?)`,
    [id, cob.tenant_id || 'tnt_default', cob.id, cob.contract_id || null, cob.client_id || null, Number(cob.valor), (usuario && (usuario.userName || usuario.nome)) || 'automático', agora, agora]);
    try {
        const gw = await gatewayDe();
        const ag = await gw.agendarNotaFiscal(corpo);
        await db.dbRun(`UPDATE notas_fiscais SET asaas_invoice_id = ?, status = ?, atualizado_em = ? WHERE id = ?`, [ag.id, ag.status || 'SCHEDULED', agora, id]);
        const em = await gw.emitirNotaFiscal(ag.id);
        await db.dbRun(`UPDATE notas_fiscais SET status = ?, numero = ?, pdf_url = ?, xml_url = ?, emitida_em = ?, atualizado_em = ? WHERE id = ?`,
            [em.status || 'SYNCHRONIZED', em.number || null, em.pdfUrl || null, em.xmlUrl || null, em.status === 'AUTHORIZED' ? agora : null, agora, id]);
    } catch (e) {
        const msg = String(e.message || e).slice(0, 500);
        await db.dbRun(`UPDATE notas_fiscais SET status = 'ERROR', erro = ?, atualizado_em = ? WHERE id = ?`, [msg, agora, id]);
        await Alertas.alertar(`nfse:${cob.id}`, `NFS-e não emitida (cobrança ${cob.id})`, `${msg}\n\nConfira as informações fiscais da conta no Asaas e o serviço municipal (NFSE_SERVICO_*). Dá para tentar de novo pela tela Financeiro.`);
        throw erro(e.status === 503 ? 503 : 422, `O Asaas não emitiu a nota: ${msg}`, 'NFSE_ERRO');
    }
    return paraTela(await db.dbGet(`SELECT * FROM notas_fiscais WHERE id = ?`, [id]));
}

/** Rotina: emite as notas das cobranças do Asaas pagas nos últimos 30 dias (só com NFSE_ATIVO=true). */
async function emitirPendentes(db, { agora = new Date() } = {}) {
    const c = config();
    if (!c.automatico) return { desligado: true };
    if (!configurada(c)) return { sem_servico: true };
    const desde = new Date(agora.getTime() - 30 * 86400000);
    const rows = await db.dbAll(
        `SELECT c.id FROM cobrancas c
         WHERE c.gateway_provider = 'asaas' AND c.status = 'PAID' AND c.gateway_invoice_id IS NOT NULL AND c.data_pagamento >= ?
           AND NOT EXISTS (SELECT 1 FROM notas_fiscais n WHERE n.cobranca_id = c.id AND (n.status <> 'ERROR' OR n.tentativa_auto = 1))
         ORDER BY c.data_pagamento LIMIT 50`, [desde]);
    let emitidas = 0, erros = 0;
    for (const r of rows) {
        try { await emitir(db, r.id, { agora }); emitidas++; }
        catch (e) {
            erros++;
            // automático tenta uma vez; depois só manual (evita repetir erro fiscal a cada 15 min)
            await db.dbRun(`UPDATE notas_fiscais SET tentativa_auto = 1 WHERE cobranca_id = ? AND status = 'ERROR'`, [r.id]).catch(() => {});
        }
    }
    return { verificadas: rows.length, emitidas, erros };
}

/** Webhook do Asaas para notas (INVOICE_*). */
async function processarWebhook(db, body = {}, { agora = new Date() } = {}) {
    const inv = body.invoice || {};
    if (!inv.id) return { ignorado: true };
    const n = await db.dbGet(`SELECT * FROM notas_fiscais WHERE asaas_invoice_id = ?`, [inv.id]);
    if (!n) return { ignorado: true, motivo: 'nota não emitida pelo ERP' };
    const status = inv.status || n.status;
    await db.dbRun(`UPDATE notas_fiscais SET status = ?, numero = COALESCE(?, numero), pdf_url = COALESCE(?, pdf_url), xml_url = COALESCE(?, xml_url),
            erro = ?, emitida_em = CASE WHEN ? = 'AUTHORIZED' AND emitida_em IS NULL THEN ? ELSE emitida_em END, atualizado_em = ? WHERE id = ?`,
    [status, inv.number || null, inv.pdfUrl || null, inv.xmlUrl || null, status === 'ERROR' || status === 'CANCELLATION_DENIED' ? String(inv.statusDescription || 'Erro na prefeitura').slice(0, 500) : null,
        status, agora, agora, n.id]);
    if (status === 'ERROR') await Alertas.alertar(`nfse:${n.cobranca_id}`, `NFS-e recusada (cobrança ${n.cobranca_id})`, String(inv.statusDescription || 'A prefeitura recusou a nota.'));
    return { nota: n.id, status };
}

async function cancelar(db, tenant, notaId) {
    const n = await db.dbGet(`SELECT * FROM notas_fiscais WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [notaId, tenant]);
    if (!n) throw erro(404, 'Nota não encontrada.', 'NOTA_NAO_ENCONTRADA');
    if (!n.asaas_invoice_id || ['CANCELED', 'ERROR'].includes(n.status)) throw erro(409, 'Esta nota não pode ser cancelada.', 'NOTA_ESTADO');
    const r = await (await gatewayDe()).cancelarNotaFiscal(n.asaas_invoice_id);
    await db.dbRun(`UPDATE notas_fiscais SET status = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ?`, [r.status || 'PROCESSING_CANCELLATION', n.id]);
    return paraTela(await db.dbGet(`SELECT * FROM notas_fiscais WHERE id = ?`, [n.id]));
}

/** So o id da cobranca, e apenas se for do tenant: serve para dizer 404 a quem pede cobranca de outro tenant. */
function cobrancaDoTenant(db, tenant, cobrancaId) {
    return db.dbGet(`SELECT id FROM cobrancas WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [cobrancaId, tenant]);
}

/** Situação para a tela (configuração + contagem do mês). */
async function situacao(db, tenant) {
    const c = config();
    const m = await db.dbGet(`SELECT COUNT(*) FILTER (WHERE status = 'AUTHORIZED') AS emitidas, COUNT(*) FILTER (WHERE status = 'ERROR') AS erros
        FROM notas_fiscais WHERE COALESCE(tenant_id, 'tnt_default') = ? AND criado_em >= date_trunc('month', NOW())`, [tenant]);
    return { automatico: c.automatico, configurada: configurada(c), servico: c.servicoId || c.servicoCodigo || null, mes: { emitidas: Number(m && m.emitidas) || 0, erros: Number(m && m.erros) || 0 } };
}

async function porCobrancas(db, ids) {
    if (!ids.length) return {};
    const rows = await db.dbAll(`SELECT DISTINCT ON (cobranca_id) * FROM notas_fiscais WHERE cobranca_id = ANY(?::text[]) ORDER BY cobranca_id, criado_em DESC`, [ids]);
    const out = {};
    rows.forEach((r) => { out[r.cobranca_id] = paraTela(r); });
    return out;
}

module.exports = { emitir, emitirPendentes, processarWebhook, cancelar, situacao, cobrancaDoTenant, porCobrancas, notaDaCobranca, paraTela, config, configurada, ROTULO, FINAIS, _usarGateway };
