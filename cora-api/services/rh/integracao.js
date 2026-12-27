/**
 * Integração servidor→servidor com o site de Carreiras (Fase 2).
 * Assinatura: X-RH-Timestamp + X-RH-Signature = HMAC-SHA256(RH_INTEGRATION_SECRET,
 *   `${ts}\n${MÉTODO}\n${caminho com query}\n${hashCorpo}\n${ator}\n${chave}`), tolerância de 300 s.
 *   ator = X-RH-Ator em minúsculas (ou ""), chave = X-Idempotency-Key (ou ""): trocar qualquer um invalida a assinatura.
 *   Escritas (não-GET) só valem uma vez: a mesma assinatura repetida é recusada (RH_ASSINATURA_REPETIDA).
 * Ator: X-RH-Ator (e-mail) resolvido para um usuário ativo do ERP.
 */
const crypto = require('crypto');
const Config = require('../../config');
const { RhError } = require('./errors');

const TOLERANCIA_SEG = 300;

const sha256hex = (dado) => crypto.createHash('sha256').update(dado == null ? '' : dado).digest('hex');

function assinar({ segredo, ts, metodo, caminho, hashCorpo, ator = '', chave = '' }) {
    const base = `${ts}\n${String(metodo).toUpperCase()}\n${caminho}\n${hashCorpo}\n${String(ator || '').trim().toLowerCase()}\n${chave || ''}`;
    return crypto.createHmac('sha256', segredo).update(base).digest('hex');
}

// Assinaturas de escrita já usadas (janela de 300 s). Um só processo do app na VPS; reinício limpa, e
// o carimbo de tempo continua limitando a repetição a 5 minutos.
const usadas = new Map();
function marcarUsada(sig, agoraSeg) {
    for (const [k, exp] of usadas) { if (exp < agoraSeg) usadas.delete(k); else break; }
    if (usadas.has(sig)) return false;
    usadas.set(sig, agoraSeg + TOLERANCIA_SEG * 2);
    return true;
}

/** Só confere formato e prazo (barato; roda antes de ler o upload). */
function conferirCabecalhos(req, agoraSeg = Math.floor(Date.now() / 1000), segredo = Config.bruto('RH_INTEGRATION_SECRET')) {
    if (!segredo) throw new RhError('RH_INTEGRACAO_DESATIVADA', 503, 'Integração não configurada.');
    const ts = Number(req.headers['x-rh-timestamp']);
    const sig = String(req.headers['x-rh-signature'] || '');
    if (!Number.isInteger(ts) || !/^[0-9a-f]{64}$/.test(sig)) throw new RhError('RH_ASSINATURA_INVALIDA', 401, 'Assinatura inválida.');
    if (Math.abs(agoraSeg - ts) > TOLERANCIA_SEG) throw new RhError('RH_ASSINATURA_EXPIRADA', 401, 'Assinatura expirada.');
    return { ts, sig };
}

/** segredo: RH_INTEGRATION_SECRET (site) por padrão; o n8n usa RH_EVENTS_SECRET. */
function verificarAssinatura(req, hashCorpo, agoraSeg = Math.floor(Date.now() / 1000), segredo = Config.bruto('RH_INTEGRATION_SECRET'), { marcarAoResponder = null } = {}) {
    const { ts, sig } = conferirCabecalhos(req, agoraSeg, segredo);
    const esperado = assinar({
        segredo, ts, metodo: req.method, caminho: req.originalUrl, hashCorpo,
        ator: req.headers['x-rh-ator'], chave: req.headers['x-idempotency-key'],
    });
    const a = Buffer.from(esperado, 'hex');
    const b = Buffer.from(sig, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new RhError('RH_ASSINATURA_INVALIDA', 401, 'Assinatura inválida.');
    if (req.method === 'GET') return;
    if (marcarAoResponder) {
        // só conta como usada se a resposta não foi erro do servidor: a retentativa do n8n (mesma assinatura) passa
        if (usadas.has(sig)) throw new RhError('RH_ASSINATURA_REPETIDA', 401, 'Pedido repetido.');
        marcarAoResponder.on('finish', () => { if (marcarAoResponder.statusCode < 500) marcarUsada(sig, Math.floor(Date.now() / 1000)); });
        return;
    }
    if (!marcarUsada(sig, agoraSeg)) throw new RhError('RH_ASSINATURA_REPETIDA', 401, 'Pedido repetido.');
}

/** Usuário ativo (não excluído) do ERP com este e-mail, ou null (também se houver mais de um). */
async function resolverAtor(db, email) {
    const e = String(email || '').trim().toLowerCase();
    if (!e) return null;
    let rows;
    try {
        rows = await db.dbAll(`SELECT id, role, COALESCE(name, nome) AS nome, ativo FROM usuarios
            WHERE LOWER(TRIM(email)) = ? AND excluido_em IS NULL AND COALESCE(ativo, 1) = 1 LIMIT 2`, [e]);
    } catch (_) { // bancos antigos sem excluido_em
        rows = await db.dbAll(`SELECT id, role, COALESCE(name, nome) AS nome, ativo FROM usuarios
            WHERE LOWER(TRIM(email)) = ? AND COALESCE(ativo, 1) = 1 LIMIT 2`, [e]);
    }
    if (!rows || rows.length !== 1 || rows[0].role === 'cliente') return null;
    return rows[0];
}

const CAMPOS_PUBLICOS = ['id', 'titulo', 'descricao', 'requisitos', 'beneficios', 'area', 'local', 'modalidade', 'tipo_contrato',
    'salario_tipo', 'salario_valor', 'expira_em', 'publicada_em'];

function vagaPublica(v) {
    const out = {};
    for (const k of CAMPOS_PUBLICOS) out[k] = v[k] === undefined ? null : v[k];
    return out;
}

module.exports = { TOLERANCIA_SEG, sha256hex, assinar, conferirCabecalhos, verificarAssinatura, resolverAtor, vagaPublica };
