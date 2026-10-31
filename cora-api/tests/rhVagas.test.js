// RH — permissões e máquina de estados da vaga.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./_stubs');

const { transicaoVaga, validarDadosVaga } = load('services/rh/vagas');
const { podeVerVaga, podeAprovarVaga, isRhStaff } = load('services/rh/permissoes');

const rh = { userId: 'u_rh', role: 'rh' };
const admin = { userId: 'u_adm', role: 'admin' };
const tec = { userId: 'u_tec', role: 'tecnico' };
const erroCom = (code, status) => (e) => e.code === code && (status === undefined || e.status === status);

test('enviar rascunho para aprovação', () => {
    assert.equal(transicaoVaga({ situacao: 'rascunho', criada_por: 'u_rh' }, 'enviar', rh).situacao, 'em_aprovacao');
});

test('RH não aprova a vaga que ele mesmo criou; admin aprova', () => {
    const vaga = { situacao: 'em_aprovacao', criada_por: 'u_rh' };
    assert.throws(() => transicaoVaga(vaga, 'aprovar', rh), erroCom('RH_SEM_PERMISSAO', 403));
    const r = transicaoVaga(vaga, 'aprovar', admin);
    assert.equal(r.situacao, 'aberta');
    assert.equal(r.campos.aprovada_por, 'u_adm');
    assert.ok(r.campos.aprovada_em && r.campos.publicada_em);
});

test('aprovar vaga já aberta é recusado (dois cliques)', () => {
    assert.throws(() => transicaoVaga({ situacao: 'aberta', criada_por: 'x' }, 'aprovar', admin), erroCom('RH_TRANSICAO_INVALIDA', 409));
});

test('pedir ajustes exige motivo', () => {
    const vaga = { situacao: 'em_aprovacao', criada_por: 'x' };
    assert.throws(() => transicaoVaga(vaga, 'pedir_ajustes', admin, {}), erroCom('RH_VAGA_INVALIDA', 400));
    const r = transicaoVaga(vaga, 'pedir_ajustes', admin, { motivo: 'Incluir faixa salarial' });
    assert.equal(r.situacao, 'ajustes_solicitados');
    assert.equal(r.campos.motivo_ajuste, 'Incluir faixa salarial');
});

test('gestor envia a própria vaga, mas não pausa', () => {
    const vaga = { situacao: 'rascunho', criada_por: 'u_rh', gestor_id: 'u_tec' };
    assert.equal(transicaoVaga(vaga, 'enviar', tec).situacao, 'em_aprovacao');
    assert.throws(() => transicaoVaga({ ...vaga, situacao: 'aberta' }, 'pausar', tec), erroCom('RH_SEM_PERMISSAO', 403));
});

test('encerrar e marcar preenchida registram data', () => {
    assert.ok(transicaoVaga({ situacao: 'aberta' }, 'encerrar', rh).campos.encerrada_em);
    assert.equal(transicaoVaga({ situacao: 'pausada' }, 'marcar_preenchida', rh).situacao, 'preenchida');
    assert.equal(transicaoVaga({ situacao: 'pausada' }, 'reabrir', rh).situacao, 'aberta');
});

test('ação desconhecida é recusada', () => {
    assert.throws(() => transicaoVaga({ situacao: 'aberta' }, 'apagar', admin), erroCom('RH_TRANSICAO_INVALIDA', 409));
});

test('quem pode ver a vaga', () => {
    assert.equal(podeVerVaga(tec, { gestor_id: 'u_tec' }), true);
    assert.equal(podeVerVaga(tec, { gestor_id: 'u_outro' }), false);
    assert.equal(podeVerVaga(rh, { gestor_id: 'u_outro' }), true);
    assert.equal(podeVerVaga({ userId: 'f', role: 'financeiro' }, { gestor_id: null }), false);
    assert.equal(isRhStaff({ role: 'superadmin' }), true);
    assert.equal(podeAprovarVaga({ userId: 'u_sa', role: 'superadmin' }, { criada_por: 'u_sa' }), true);
});

test('validação dos dados da vaga', () => {
    const ok = { titulo: 'Técnico de refrigeração', descricao: 'Instalação e manutenção', tipo_contrato: 'CLT', quantidade: 2 };
    assert.equal(validarDadosVaga(ok).campos.titulo, 'Técnico de refrigeração');
    assert.throws(() => validarDadosVaga({ ...ok, titulo: '' }), erroCom('RH_VAGA_INVALIDA', 400));
    assert.throws(() => validarDadosVaga({ ...ok, titulo: 'x'.repeat(151) }), erroCom('RH_VAGA_INVALIDA'));
    assert.throws(() => validarDadosVaga({ ...ok, tipo_contrato: 'Temporario' }), erroCom('RH_VAGA_INVALIDA'));
    assert.throws(() => validarDadosVaga({ ...ok, quantidade: 0 }), erroCom('RH_VAGA_INVALIDA'));
    assert.throws(() => validarDadosVaga({ ...ok, expira_em: '2020-01-01' }), erroCom('RH_VAGA_INVALIDA'));
    assert.throws(() => validarDadosVaga({ ...ok, modalidade: 'lua' }), erroCom('RH_VAGA_INVALIDA'));
});
