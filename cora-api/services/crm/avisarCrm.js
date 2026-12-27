/**
 * Fase 5b — ERP avisa o CRM (DeskcommCRM) sobre o contrato do negócio ganho.
 *
 * Contrato que nasceu de um negócio do CRM (contratos.origem = 'crm', origem_id = id do negócio):
 *   assinado            → negócio fica na etapa CRM_ETAPA_FECHOU_ID (e o campo CRM_CAMPO_ERP recebe "Contrato CT-… assinado em …")
 *   recusado / expirado → negócio volta para CRM_ETAPA_NEGOCIANDO_ID (campo com o motivo)
 * Chamada: PATCH {CRM_API_URL}/api/v1/leads/{id} com Authorization: Bearer {CRM_API_TOKEN} (token de API do CRM, papel manager).
 * Fila com novas tentativas (crm_saida): o CRM fora do ar não atrasa nada no ERP. Sem CRM_API_TOKEN, nada é enviado.
 */
const crypto = require('crypto');
const Config = require('../../config');

let enviar = (url, opts) => fetch(url, opts);
function _usarFetch(f) { enviar = f || ((url, opts) => fetch(url, opts)); }

const configurado = () => !!Config.texto('CRM_API_TOKEN');
const base = () => String(Config.texto('CRM_API_URL')).replace(/\/+$/, '');
const MAX_TENTATIVAS = 8;
const dataBr = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

function corpoDo(evento, contrato, agora) {
    const corpo = {};
    const fechou = evento === 'assinado';
    const etapa = fechou ? Config.texto('CRM_ETAPA_FECHOU_ID') : Config.texto('CRM_ETAPA_NEGOCIANDO_ID');
    if (etapa) corpo.stage_id = etapa;
    if (Config.texto('CRM_CAMPO_ERP')) {
        const texto = fechou ? `Contrato ${contrato.id} assinado em ${dataBr(agora)} (ERP)`
            : `Contrato ${contrato.id} ${evento === 'recusado' ? 'recusado pelo cliente' : 'sem assinatura no prazo'} em ${dataBr(agora)} (ERP)`;
        corpo.custom_fields = { [Config.texto('CRM_CAMPO_ERP')]: texto };
    }
    return corpo;
}

/** Põe o aviso na fila (só para contrato vindo do CRM). Não lança erro. */
async function enfileirar(db, { contrato, evento, agora = new Date() }) {
    try {
        if (!contrato || contrato.origem !== 'crm' || !contrato.origem_id) return { resultado: 'nao_e_do_crm' };
        if (!configurado()) return { resultado: 'crm_nao_configurado' };
        const corpo = corpoDo(evento, contrato, agora);
        if (!Object.keys(corpo).length) return { resultado: 'nada_a_enviar' };
        await db.dbRun(`INSERT INTO crm_saida (id, tenant_id, contrato_id, lead_id, evento, corpo_json, status, tentativas, criado_em)
            VALUES (?, ?, ?, ?, ?, ?, 'pendente', 0, ?)`, [`crs_${crypto.randomBytes(8).toString('hex')}`, contrato.tenant_id || 'tnt_default', contrato.id, String(contrato.origem_id), evento, JSON.stringify(corpo), agora]);
        return { resultado: 'na_fila' };
    } catch (e) {
        console.warn('[crm] aviso não enfileirado:', e.message);
        return { resultado: 'falhou', erro: e.message };
    }
}

/** Rotina (a cada 10 min): envia a fila. 4xx (menos 408/429) não repete. */
async function enviarPendentes(db, { agora = new Date() } = {}) {
    if (!configurado()) return { enviados: 0, motivo: 'crm_nao_configurado' };
    const fila = await db.dbAll(`SELECT * FROM crm_saida WHERE status = 'pendente' AND (proxima_em IS NULL OR proxima_em <= ?) ORDER BY criado_em LIMIT 30`, [agora]);
    const out = { enviados: 0, falhas: 0 };
    for (const item of fila) {
        let status = null, erro = null;
        try {
            const r = await enviar(`${base()}/api/v1/leads/${encodeURIComponent(item.lead_id)}`, {
                method: 'PATCH', headers: { Authorization: `Bearer ${Config.bruto('CRM_API_TOKEN')}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: item.corpo_json,
            });
            status = r.status;
            if (!r.ok) erro = `CRM respondeu ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`;
        } catch (e) { erro = `CRM inacessível: ${e.message}`; }
        const tentativas = Number(item.tentativas || 0) + 1;
        if (!erro) {
            await db.dbRun(`UPDATE crm_saida SET status = 'enviado', tentativas = ?, enviado_em = ?, erro = NULL WHERE id = ?`, [tentativas, agora, item.id]);
            await require('../contratos/esteira').registrarEvento(db, item.tenant_id, item.contrato_id, 'crm_avisado', { usuario: { nome: 'Integração CRM' },
                nota: item.evento === 'assinado' ? 'Negócio no CRM atualizado: contrato assinado (Fechou).' : `Negócio no CRM devolvido para negociação (${item.evento}).` }).catch(() => {});
            out.enviados++;
            continue;
        }
        const definitivo = status && status >= 400 && status < 500 && ![408, 429].includes(status);
        const desiste = definitivo || tentativas >= MAX_TENTATIVAS;
        const espera = Math.min(2 ** tentativas, 360) * 60000; // 2, 4, 8 … até 6 h
        await db.dbRun(`UPDATE crm_saida SET status = ?, tentativas = ?, erro = ?, proxima_em = ? WHERE id = ?`,
            [desiste ? 'falhou' : 'pendente', tentativas, erro.slice(0, 500), new Date(agora.getTime() + espera), item.id]);
        if (desiste) {
            await require('../contratos/esteira').registrarEvento(db, item.tenant_id, item.contrato_id, 'crm_falhou', { usuario: { nome: 'Integração CRM' },
                nota: `Não foi possível atualizar o negócio no CRM: ${erro.slice(0, 300)}` }).catch(() => {});
        }
        out.falhas++;
    }
    return out;
}

module.exports = { enfileirar, enviarPendentes, configurado, corpoDo, _usarFetch };
