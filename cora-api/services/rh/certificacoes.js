/**
 * Certificações do colaborador (Fase 4) — spec 2 (rh_certificacoes) e 4A.
 * Situação: valida | vencendo (até 30 dias) | vencida (vence hoje ou antes). Sem validade = válida.
 */
const { RhError } = require('./errors');

const TIPOS_CERT = ['NR10', 'NR35', 'NR12', 'NR06', 'ASO', 'CNH', 'PMOC_ART', 'OUTRO'];
const ROTULO_TIPO = { NR10: 'NR-10', NR35: 'NR-35', NR12: 'NR-12', NR06: 'NR-06', ASO: 'ASO', CNH: 'CNH', PMOC_ART: 'PMOC/ART', OUTRO: 'Outro' };
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 86400000;

/** Data de hoje no Brasil (AAAA-MM-DD). */
function hojeBrasil(agora = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}

/** DATE do PostgreSQL chega como Date à meia-noite local (node-pg): usa os campos locais, não UTC. */
function isoData(v) {
    if (!v) return null;
    if (v instanceof Date) {
        const p = (n) => String(n).padStart(2, '0');
        return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
    }
    return String(v).slice(0, 10);
}
const diaUtc = (d) => Date.parse(isoData(d) + 'T00:00:00Z');

function situacaoCertificacao(validaAte, hoje = hojeBrasil()) {
    if (!validaAte) return { situacao: 'valida', dias: null };
    const dias = Math.round((diaUtc(validaAte) - diaUtc(hoje)) / DIA_MS);
    return { situacao: dias <= 0 ? 'vencida' : (dias <= 30 ? 'vencendo' : 'valida'), dias };
}

function validarCertificacao(body, { parcial = false } = {}) {
    const b = body || {};
    const tem = (k) => Object.prototype.hasOwnProperty.call(b, k);
    const erro = (m) => { throw new RhError('RH_CERTIFICACAO_INVALIDA', 400, m); };
    const txt = (v, max) => { const s = String(v == null ? '' : v).trim(); return s ? s.slice(0, max) : null; };
    const data = (v, nome) => {
        const s = String(v || '').trim();
        if (!s) return null;
        // Date.parse aceita 2026-02-31; a data só vale se voltar igual
        if (!DATA_RE.test(s) || isNaN(Date.parse(s)) || new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) !== s) erro(`${nome} inválida (use AAAA-MM-DD).`);
        return s;
    };
    const c = {};
    if (!parcial || tem('tipo')) { if (!TIPOS_CERT.includes(b.tipo)) erro('Tipo de certificação inválido.'); c.tipo = b.tipo; }
    if (tem('nome_outro') || c.tipo === 'OUTRO') c.nome_outro = txt(b.nome_outro, 100);
    if (c.tipo === 'OUTRO' && !c.nome_outro) erro('Informe o nome da certificação.');
    if (tem('numero')) c.numero = txt(b.numero, 60);
    if (tem('emitida_em')) c.emitida_em = data(b.emitida_em, 'Data de emissão');
    if (tem('valida_ate')) c.valida_ate = data(b.valida_ate, 'Validade');
    if (tem('arquivo_id')) c.arquivo_id = txt(b.arquivo_id, 64);
    return { campos: c };
}

function certificacaoPublica(row, hoje = hojeBrasil()) {
    const { situacao, dias } = situacaoCertificacao(row.valida_ate, hoje);
    return { ...row, valida_ate: isoData(row.valida_ate), emitida_em: isoData(row.emitida_em), situacao, dias, rotulo: row.tipo === 'OUTRO' ? (row.nome_outro || 'Outro') : (ROTULO_TIPO[row.tipo] || row.tipo) };
}

module.exports = { TIPOS_CERT, ROTULO_TIPO, isoData, hojeBrasil, situacaoCertificacao, validarCertificacao, certificacaoPublica };
