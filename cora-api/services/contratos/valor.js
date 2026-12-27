/**
 * Como ler o valor do contrato (coluna contratos.valor_mensal, nome antigo).
 *
 * CONTRATOS_VALOR_POR=periodo (padrão, "opção A"): o valor é o de CADA COBRANÇA.
 *   Trimestral de R$ 1.690 → o contrato diz "R$ 1.690 por trimestre"; no MRR entra R$ 563,33/mês.
 * CONTRATOS_VALOR_POR=mes ("opção B"): o valor é MENSAL; a cobrança trimestral junta 3 meses.
 *
 * Pagamento único nunca entra no MRR (não é receita recorrente).
 */
const Config = require('../../config');
const MESES = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
const PERIODO = { monthly: 'por mês', quarterly: 'por trimestre', semiannual: 'por semestre', annual: 'por ano', unique: 'em pagamento único' };
const FREQ = { monthly: 'mensal', quarterly: 'trimestral', semiannual: 'semestral', annual: 'anual', unique: 'em pagamento único' };
const arred = (n) => Math.round(n * 100) / 100;

const modo = () => (String(Config.texto('CONTRATOS_VALOR_POR')).trim().toLowerCase() === 'mes' ? 'mes' : 'periodo');

/** Quanto o contrato vale por mês (MRR). */
function mensal(valor, freq) {
    const v = Number(valor) || 0;
    if (freq === 'unique') return 0;
    if (modo() === 'mes') return arred(v);
    return arred(v / (MESES[freq] || 1));
}

/** Valor anual (recorrente) ou o total do pagamento único. */
function anual(valor, freq) {
    if (freq === 'unique') return arred(Number(valor) || 0);
    return arred(mensal(valor, freq) * 12);
}

/** Quanto sai em cada boleto/Pix. */
function porCobranca(valor, freq) {
    const v = Number(valor) || 0;
    if (freq === 'unique' || modo() === 'periodo') return arred(v);
    return arred(v * (MESES[freq] || 1));
}

/** Texto do contrato depois do valor: "por trimestre" (opção A) ou "por mês, com cobrança trimestral" (opção B). */
function periodoTexto(freq) {
    if (freq === 'unique') return PERIODO.unique;
    if (modo() === 'mes') return freq === 'monthly' || !freq ? 'por mês' : `por mês, com cobrança ${FREQ[freq] || freq}`;
    return PERIODO[freq] || 'por mês';
}

/** Mesma conta do mensal(), em SQL, para somas do MRR. */
function sqlMensal(col = 'valor_mensal', freqCol = 'frequencia_cobranca') {
    if (modo() === 'mes') return `(CASE WHEN ${freqCol} = 'unique' THEN 0 ELSE COALESCE(${col}, 0) END)`;
    return `(CASE ${freqCol} WHEN 'unique' THEN 0 WHEN 'quarterly' THEN COALESCE(${col}, 0) / 3.0 `
        + `WHEN 'semiannual' THEN COALESCE(${col}, 0) / 6.0 WHEN 'annual' THEN COALESCE(${col}, 0) / 12.0 ELSE COALESCE(${col}, 0) END)`;
}

module.exports = { MESES, modo, mensal, anual, porCobranca, periodoTexto, sqlMensal };
