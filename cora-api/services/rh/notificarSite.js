/**
 * Avisa o site de Carreiras que as vagas mudaram (o site limpa o cache da lista pública).
 * Nunca lança nem atrasa a resposta: se o site estiver fora, o cache de 60 s dele cobre.
 */
const Config = require('../../config');
const { assinar, sha256hex } = require('./integracao');

const CAMINHO = '/integracao/erp/vagas-mudaram';

async function avisarVagasMudaram() {
    const base = Config.texto('CARREIRAS_INTERNAL_URL').replace(/\/+$/, '');
    const segredo = Config.bruto('RH_INTEGRATION_SECRET');
    if (!base || !segredo) return;
    const ts = Math.floor(Date.now() / 1000);
    try {
        const r = await fetch(base + CAMINHO, {
            method: 'POST',
            headers: {
                'X-RH-Timestamp': String(ts),
                'X-RH-Signature': assinar({ segredo, ts, metodo: 'POST', caminho: CAMINHO, hashCorpo: sha256hex('') }),
            },
            signal: AbortSignal.timeout(3000),
        });
        if (!r.ok) console.warn(`[rh] site respondeu ${r.status} ao aviso de vagas`);
    } catch (e) {
        console.warn('[rh] aviso de vagas ao site falhou:', e.message);
    }
}

module.exports = { avisarVagasMudaram, CAMINHO };
