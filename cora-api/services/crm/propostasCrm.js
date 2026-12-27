/**
 * Comercial integrado — Fase D: propostas comerciais feitas no CRM (módulo Propostas do DeskcommCRM).
 *
 * A proposta mora no negócio do CRM (modelos, numeração, itens, aceite do cliente). O ERP só LÊ, com o token de
 * servidor (mcp:read):
 *   GET /api/v1/proposals?lead_id=&status=   lista do negócio (sem os itens)
 *   GET /api/v1/proposals/{id}               a proposta com os itens (crm_proposal_items)
 * Usos:
 *   - negócio ganho → o rascunho do contrato nasce com os itens e o total da proposta ACEITA (não do valor do card);
 *   - ficha do cliente → cada proposta entra na linha do tempo, com número, situação e total.
 * A IA do CRM pode rascunhar a proposta, mas preço é da tabela de itens: o ERP copia o que a pessoa aprovou.
 */
const Config = require('../../config');
let enviar = (url, opts) => fetch(url, opts);
function _usarFetch(f) { enviar = f || ((url, opts) => fetch(url, opts)); }

const base = () => String(Config.texto('CRM_API_URL')).replace(/\/+$/, '');
const configurado = () => !!Config.texto('CRM_API_TOKEN');

const SITUACAO = {
    rascunho: 'em rascunho', enviando: 'sendo enviada', enviada: 'enviada', aceita: 'aceita', recusada: 'recusada',
    vencida: 'vencida', cancelada: 'cancelada', substituida: 'substituída por nova versão',
};

async function get(caminho) {
    const r = await enviar(`${base()}${caminho}`, { method: 'GET', headers: { Authorization: `Bearer ${Config.bruto('CRM_API_TOKEN')}`, Accept: 'application/json' } });
    const corpo = await r.text().catch(() => '');
    if (!r.ok) throw Object.assign(new Error(`CRM respondeu ${r.status}`), { status: r.status });
    let j = null; try { j = JSON.parse(corpo); } catch (_) { j = null; }
    return j && j.data !== undefined ? j.data : j;
}

/** "Proposta 12/2026 v2" (sem número enquanto é rascunho). */
function rotulo(p) {
    if (!p) return 'Proposta';
    const n = p.numero != null && p.ano != null ? ` ${p.numero}/${p.ano}` : '';
    const v = Number(p.versao) > 1 ? ` v${p.versao}` : '';
    return `Proposta${n}${v}`;
}

/** Propostas do negócio (mais nova primeiro). Sem token: []. */
async function doNegocio(leadId, { status } = {}) {
    if (!configurado() || !leadId) return [];
    const qs = `lead_id=${encodeURIComponent(leadId)}${status ? `&status=${encodeURIComponent(status)}` : ''}`;
    const lista = await get(`/api/v1/proposals?${qs}`);
    return (Array.isArray(lista) ? lista : []).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
}

/** A proposta aceita mais nova do negócio, com os itens; null se não houver. */
async function aceitaDoNegocio(leadId) {
    const aceitas = await doNegocio(leadId, { status: 'aceita' });
    if (!aceitas.length) return null;
    return get(`/api/v1/proposals/${encodeURIComponent(aceitas[0].id)}`);
}

/**
 * Itens e dados do contrato a partir da proposta aceita.
 * Preço unitário = (quantidade × preço − desconto do item) ÷ quantidade, em reais. PMOC/manutenção = mensal;
 * instalação e corretiva = pagamento único.
 */
function paraContrato(p) {
    const itens = (Array.isArray(p && p.itens) ? p.itens : []).map((it) => {
        const q = Number(it.quantidade) > 0 ? Number(it.quantidade) : 1;
        const bruto = q * (Number(it.preco_unitario_cents) || 0) - (Number(it.desconto_cents) || 0);
        return { servico: null, nome: String(it.descricao || 'Item da proposta').slice(0, 160), unidade: 'unidade', quantidade: q, preco_unitario: Math.max(0, Math.round(bruto / q)) / 100 };
    });
    const total = Number(p && p.total_cents) > 0 ? Number(p.total_cents) / 100 : itens.reduce((s, i) => s + i.quantidade * i.preco_unitario, 0);
    const modelo = String((p && p.template_slug) || '');
    const unico = /instala|corretiv|visita/i.test(modelo);
    const tipo = /pmoc/i.test(modelo) ? 'pmoc' : /instala/i.test(modelo) ? 'instalacao' : /corretiv|visita/i.test(modelo) ? 'manutencao_corretiva' : null;
    const quando = p && p.decided_at ? new Date(p.decided_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : null;
    const obs = [
        `${rotulo(p)} aceita${quando ? ` em ${quando}` : ''} no CRM (${p && p.titulo ? String(p.titulo).slice(0, 120) : 'sem título'}).`,
        p && p.pagamento ? `Pagamento combinado: ${String(p.pagamento).slice(0, 300)}` : null,
        p && p.prazo_dias_uteis ? `Prazo: ${p.prazo_dias_uteis} dias úteis.` : null,
        p && p.condicoes ? `Condições da proposta: ${String(p.condicoes).slice(0, 800)}` : null,
    ].filter(Boolean).join('\n');
    return { itens, total, tipo, frequencia_cobranca: unico ? 'unique' : 'monthly', valor_mensal: unico ? 0 : total, observacoes: obs, proposta_id: p && p.id };
}

module.exports = { doNegocio, aceitaDoNegocio, paraContrato, rotulo, SITUACAO, configurado, _usarFetch };
