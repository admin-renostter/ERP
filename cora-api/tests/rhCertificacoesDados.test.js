'use strict';
// Fase 4 (area rh, PR 4.5): o SQL das certificacoes mora em services/rh/certificacoesDados.js. Banco falso que guarda SQL e parametros.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/certificacoesDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ get, all, run } = {}) {
    const chamadas = [];
    const resp = (v, padrao, sql, params) => (typeof v === 'function' ? v(sql, params) : (v !== undefined ? v : padrao));
    return {
        chamadas,
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: limpo(sql), params }); return resp(get, undefined, sql, params); },
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return resp(all, [], sql, params); },
        dbRun: async (sql, params) => { chamadas.push({ via: 'dbRun', sql: limpo(sql), params }); return resp(run, { changes: 1 }, sql, params); },
    };
}
const COLUNAS = 'id, colaborador_id, tipo, nome_outro, numero, emitida_em, valida_ate, arquivo_id, created_at, updated_at';

test('buscarCertificacao: pelo id e pela empresa; buscarPorId so pelo id', async () => {
    let db = bancoFalso({ get: { id: 'k1' } });
    assert.deepEqual(await Dados.buscarCertificacao(db, { id: 'k1', tenantId: 't1' }), { id: 'k1' });
    assert.equal(db.chamadas[0].sql, `SELECT ${COLUNAS} FROM rh_certificacoes WHERE id = ? AND tenant_id = ?`);
    assert.deepEqual(db.chamadas[0].params, ['k1', 't1']);

    db = bancoFalso({ get: { id: 'k1' } });
    await Dados.buscarPorId(db, 'k1');
    assert.equal(db.chamadas[0].sql, `SELECT ${COLUNAS} FROM rh_certificacoes WHERE id = ?`);
    assert.deepEqual(db.chamadas[0].params, ['k1']);
});

test('listarDoColaborador: so do colaborador, vencimento mais proximo primeiro e sem validade por ultimo', async () => {
    const db = bancoFalso({ all: [{ id: 'k1' }] });
    assert.deepEqual(await Dados.listarDoColaborador(db, 'c1'), [{ id: 'k1' }]);
    assert.equal(db.chamadas[0].sql, `SELECT ${COLUNAS} FROM rh_certificacoes WHERE colaborador_id = ? ORDER BY valida_ate NULLS LAST, tipo`);
    assert.deepEqual(db.chamadas[0].params, ['c1']);
});

test('arquivoDoColaborador: o arquivo precisa ser documento deste colaborador e nao estar removido', async () => {
    const db = bancoFalso({ get: { id: 'a1' } });
    assert.deepEqual(await Dados.arquivoDoColaborador(db, { arquivoId: 'a1', colaboradorId: 'c1' }), { id: 'a1' });
    assert.equal(db.chamadas[0].sql, "SELECT id FROM rh_arquivos WHERE id = ? AND dono_tipo = 'colaborador' AND dono_id = ? AND removido_em IS NULL");
    assert.deepEqual(db.chamadas[0].params, ['a1', 'c1']);
});

test('inserirCertificacao: colunas na ordem dos campos, valores na mesma ordem, empresa e colaborador antes', async () => {
    const db = bancoFalso();
    await Dados.inserirCertificacao(db, { id: 'cer_1', tenantId: 't1', colaboradorId: 'c1', campos: { tipo: 'NR10', numero: '123', valida_ate: '2027-05-01' } });
    assert.equal(db.chamadas[0].via, 'dbRun');
    assert.equal(db.chamadas[0].sql, 'INSERT INTO rh_certificacoes (id, tenant_id, colaborador_id, tipo, numero, valida_ate) VALUES (?, ?, ?, ?, ?, ?)');
    assert.deepEqual(db.chamadas[0].params, ['cer_1', 't1', 'c1', 'NR10', '123', '2027-05-01']);
});

test('atualizarCertificacao: grava so os campos enviados; com validade nova, tambem zera os tres alertas', async () => {
    let db = bancoFalso();
    await Dados.atualizarCertificacao(db, { id: 'k1', campos: { numero: '999' }, zerarAlertas: false });
    assert.equal(db.chamadas[0].sql, 'UPDATE rh_certificacoes SET numero = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['999', 'k1']);

    db = bancoFalso();
    await Dados.atualizarCertificacao(db, { id: 'k1', campos: { valida_ate: '2028-01-01', numero: '5' }, zerarAlertas: true });
    assert.equal(db.chamadas[0].sql, 'UPDATE rh_certificacoes SET valida_ate = ?, numero = ?, alerta_30_em = NULL, alerta_7_em = NULL, alerta_0_em = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['2028-01-01', '5', 'k1']);
});

test('removerCertificacao: apaga so a certificacao do id', async () => {
    const db = bancoFalso();
    await Dados.removerCertificacao(db, 'k1');
    assert.equal(db.chamadas[0].sql, 'DELETE FROM rh_certificacoes WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['k1']);
});

test('nrDoTecnico: so NR-10 e NR-35 de quem nao foi desligado, na empresa certa', async () => {
    const db = bancoFalso({ all: [{ tipo: 'NR10', valida_ate: '2026-01-01' }] });
    assert.deepEqual(await Dados.nrDoTecnico(db, { usuarioId: 'u1', tenantId: 't1' }), [{ tipo: 'NR10', valida_ate: '2026-01-01' }]);
    assert.equal(db.chamadas[0].sql, "SELECT ce.tipo, ce.valida_ate FROM rh_certificacoes ce JOIN rh_colaboradores co ON co.id = ce.colaborador_id WHERE co.usuario_id = ? AND co.tenant_id = ? AND co.situacao <> 'desligado' AND ce.tipo IN ('NR10', 'NR35')");
    assert.deepEqual(db.chamadas[0].params, ['u1', 't1']);
});

test('minhasCertificacoes: do proprio usuario, sem desligado e sem o arquivo', async () => {
    const db = bancoFalso({ all: [] });
    await Dados.minhasCertificacoes(db, { usuarioId: 'u1', tenantId: 't1' });
    assert.equal(db.chamadas[0].sql, "SELECT ce.id, ce.colaborador_id, ce.tipo, ce.nome_outro, ce.numero, ce.emitida_em, ce.valida_ate, ce.created_at, ce.updated_at FROM rh_certificacoes ce JOIN rh_colaboradores co ON co.id = ce.colaborador_id WHERE co.usuario_id = ? AND co.tenant_id = ? AND co.situacao <> 'desligado' ORDER BY ce.valida_ate NULLS LAST");
    assert.deepEqual(db.chamadas[0].params, ['u1', 't1']);
    assert.ok(!/arquivo_id/.test(db.chamadas[0].sql), 'o tecnico nao ve o arquivo');
});

test('routes/rh.js nao escreve SQL de rh_certificacoes: usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.ok(!/SQL_CERT\b/.test(src), 'rh.js ainda guarda o SQL de certificacoes');
    assert.ok(!/(FROM|INTO|UPDATE) rh_certificacoes/.test(src), 'rh.js ainda escreve SQL de rh_certificacoes');
    for (const fn of ['buscarCertificacao', 'buscarPorId', 'listarDoColaborador', 'arquivoDoColaborador', 'inserirCertificacao',
        'atualizarCertificacao', 'removerCertificacao', 'nrDoTecnico', 'minhasCertificacoes']) {
        assert.ok(new RegExp(`CertDados\\.${fn}\\(`).test(src), `rh.js nao chama CertDados.${fn}`);
    }
    // a validade nova zera os alertas: a rota precisa decidir isso
    assert.ok(/zerarAlertas = campos\.valida_ate !== undefined && \(campos\.valida_ate \|\| null\) !== Cert\.isoData\(atual\.valida_ate\)/.test(src), 'a regra dos alertas mudou');
});
