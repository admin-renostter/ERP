// RH Fase 2 — assinatura da integração, ator e vaga pública.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./_stubs');

const SEGREDO = 'a'.repeat(64);
process.env.RH_INTEGRATION_SECRET = SEGREDO;
const I = load('services/rh/integracao');
const { validarDadosVaga } = load('services/rh/vagas');

// Vetor fixo: o cliente do site (Python) usa exatamente este caso no teste dele.
test('vetor de assinatura compartilhado com o site', () => {
    const hashCorpo = I.sha256hex('{"a":1}');
    assert.equal(hashCorpo, '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862');
    const sig = I.assinar({ segredo: SEGREDO, ts: 1793500000, metodo: 'POST', caminho: '/api/rh/integracao/vagas', hashCorpo });
    assert.equal(sig, '8db6a77accd9b7373257c271177a5c8d171b428fa0746d9a292119d4d0affe1b');
    assert.equal(I.assinar({ segredo: SEGREDO, ts: 1793500000, metodo: 'POST', caminho: '/api/rh/integracao/vagas', hashCorpo, ator: ' Ana@Renostter.com ', chave: 'k-1' }),
        '23f6cdf9c1f4dd46e01ebeae0f82b0121459e1bb235f008637e5ace2c0d9e3f4', 'ator (normalizado) e chave entram na assinatura');
    assert.equal(sig, I.assinar({ segredo: SEGREDO, ts: 1793500000, metodo: 'post', caminho: '/api/rh/integracao/vagas', hashCorpo }), 'método normalizado');
});

function req({ ts, sig, metodo = 'POST', caminho = '/api/rh/integracao/vagas' }) {
    return { method: metodo, originalUrl: caminho, headers: { 'x-rh-timestamp': String(ts), 'x-rh-signature': sig } };
}

test('assinatura válida passa; corpo diferente ou carimbo velho falham', () => {
    const agora = 1793500000;
    const hash = I.sha256hex('{"a":1}');
    const sig = I.assinar({ segredo: SEGREDO, ts: agora, metodo: 'POST', caminho: '/api/rh/integracao/vagas', hashCorpo: hash });
    I.verificarAssinatura(req({ ts: agora, sig }), hash, agora + 10);
    assert.throws(() => I.verificarAssinatura(req({ ts: agora, sig }), I.sha256hex('{"a":2}'), agora), (e) => e.code === 'RH_ASSINATURA_INVALIDA' && e.status === 401);
    assert.throws(() => I.verificarAssinatura(req({ ts: agora, sig }), hash, agora + 301), (e) => e.code === 'RH_ASSINATURA_EXPIRADA' && e.status === 401);
    assert.throws(() => I.verificarAssinatura(req({ ts: agora, sig: 'xyz' }), hash, agora), (e) => e.code === 'RH_ASSINATURA_INVALIDA');
    assert.throws(() => I.verificarAssinatura(req({ ts: 'abc', sig }), hash, agora), (e) => e.code === 'RH_ASSINATURA_INVALIDA');
});

test('sem segredo configurado: integração desativada (503)', () => {
    const salvo = process.env.RH_INTEGRATION_SECRET;
    delete process.env.RH_INTEGRATION_SECRET;
    try {
        assert.throws(() => I.verificarAssinatura(req({ ts: 1, sig: 'x' }), '', 1), (e) => e.code === 'RH_INTEGRACAO_DESATIVADA' && e.status === 503);
    } finally { process.env.RH_INTEGRATION_SECRET = salvo; }
});

test('vaga pública não expõe dados internos', () => {
    const p = I.vagaPublica({ id: 'vag_1', titulo: 'T', descricao: 'D', gestor_id: 'u', motivo_ajuste: 'x', criada_por: 'u', aprovada_por: 'a', situacao: 'aberta', expira_em: '2026-12-01', publicada_em: 'x', salario_tipo: 'valor', salario_valor: 'R$ 1' });
    assert.equal(p.id, 'vag_1');
    for (const k of ['gestor_id', 'motivo_ajuste', 'criada_por', 'aprovada_por', 'situacao']) assert.equal(p[k], undefined, k);
});

test('pretensão salarial é aceita', () => {
    const r = validarDadosVaga({ titulo: 'X', descricao: 'Y', tipo_contrato: 'PJ', salario_tipo: 'pretensao' });
    assert.equal(r.campos.salario_tipo, 'pretensao');
});
