'use strict';
// Fase 4 (area rh, PR 4.4): o SQL dos colaboradores e dos documentos deles mora em services/rh/colaboradoresDados.js.
// Banco falso que guarda SQL e parametros.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/colaboradoresDados');
const VagasDados = require('../services/rh/vagasDados');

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

test('buscarColaborador: pelo id e pela empresa, com gestor e situacao do acesso', async () => {
    const db = bancoFalso({ get: { id: 'c1' } });
    assert.deepEqual(await Dados.buscarColaborador(db, { id: 'c1', tenantId: 't1' }), { id: 'c1' });
    const c = db.chamadas[0];
    assert.equal(c.via, 'dbGet');
    assert.match(c.sql, /^SELECT c\.\*, COALESCE\(g\.name, g\.nome\) AS gestor_nome, COALESCE\(u\.ativo, 1\) AS usuario_ativo FROM rh_colaboradores c LEFT JOIN usuarios g ON g\.id = c\.gestor_id LEFT JOIN usuarios u ON u\.id = c\.usuario_id WHERE c\.id = \? AND c\.tenant_id = \?$/);
    assert.deepEqual(c.params, ['c1', 't1']);
});

test('listarColaboradores: sempre filtra a empresa; gestor, situacao e busca so quando informados, nessa ordem', async () => {
    let db = bancoFalso();
    await Dados.listarColaboradores(db, { tenantId: 't1', gestorId: null, situacao: null, busca: '' });
    assert.match(db.chamadas[0].sql, / WHERE c\.tenant_id = \? ORDER BY c\.nome LIMIT 1000$/);
    assert.deepEqual(db.chamadas[0].params, ['t1']);

    db = bancoFalso();
    await Dados.listarColaboradores(db, { tenantId: 't1', gestorId: 'g1', situacao: 'ativo', busca: 'ana' });
    assert.match(db.chamadas[0].sql, / WHERE c\.tenant_id = \? AND c\.gestor_id = \? AND c\.situacao = \? AND LOWER\(c\.nome \|\| ' ' \|\| COALESCE\(c\.cargo, ''\) \|\| ' ' \|\| COALESCE\(c\.area, ''\)\) LIKE \? ORDER BY c\.nome LIMIT 1000$/);
    assert.deepEqual(db.chamadas[0].params, ['t1', 'g1', 'ativo', '%ana%']);

    db = bancoFalso();
    await Dados.listarColaboradores(db, { tenantId: 't1', gestorId: null, situacao: 'ferias', busca: '' });
    assert.match(db.chamadas[0].sql, / WHERE c\.tenant_id = \? AND c\.situacao = \? ORDER BY/);
    assert.deepEqual(db.chamadas[0].params, ['t1', 'ferias']);
});

test('gestor sem id ("") continua filtrando (nao ve todos): so null ou undefined tira o filtro', async () => {
    let db = bancoFalso();
    await Dados.listarColaboradores(db, { tenantId: 't1', gestorId: '', situacao: null, busca: '' });
    assert.match(db.chamadas[0].sql, /c\.gestor_id = \?/);
    assert.deepEqual(db.chamadas[0].params, ['t1', '']);

    db = bancoFalso();
    await Dados.listarColaboradores(db, { tenantId: 't1', situacao: null, busca: '' });
    assert.doesNotMatch(db.chamadas[0].sql, /c\.gestor_id = \?/);

    db = bancoFalso();
    await VagasDados.listarVagas(db, { tenantId: 't1', gestorId: '', situacao: null });
    assert.match(db.chamadas[0].sql, /v\.gestor_id = \?/);
    assert.deepEqual(db.chamadas[0].params, ['t1', '']);

    db = bancoFalso();
    await VagasDados.listarVagas(db, { tenantId: 't1', gestorId: null, situacao: null });
    assert.doesNotMatch(db.chamadas[0].sql, /v\.gestor_id = \?/);
});

test('arquivosDoColaborador: so os documentos do colaborador que nao foram removidos, mais novos primeiro', async () => {
    const db = bancoFalso({ all: [{ id: 'a1' }] });
    assert.deepEqual(await Dados.arquivosDoColaborador(db, 'c1'), [{ id: 'a1' }]);
    assert.equal(db.chamadas[0].sql, "SELECT id, categoria, nome_original, mime, tamanho, enviado_por, created_at FROM rh_arquivos WHERE dono_tipo = 'colaborador' AND dono_id = ? AND removido_em IS NULL ORDER BY created_at DESC");
    assert.deepEqual(db.chamadas[0].params, ['c1']);
    assert.ok(!/caminho/.test(db.chamadas[0].sql), 'nunca devolve o caminho no disco');
});

test('ultimosAcessosAosArquivos: sem ids nao consulta; com ids busca as 20 aberturas mais recentes', async () => {
    let db = bancoFalso();
    assert.deepEqual(await Dados.ultimosAcessosAosArquivos(db, []), []);
    assert.equal(db.chamadas.length, 0);

    db = bancoFalso({ all: [{ user_name: 'Ana' }] });
    assert.deepEqual(await Dados.ultimosAcessosAosArquivos(db, ['a1', 'a2']), [{ user_name: 'Ana' }]);
    assert.match(db.chamadas[0].sql, /WHERE l\.acao = 'RH_ARQUIVO_ABERTO' AND l\.entidade_id IN \(\?,\?\) ORDER BY l\.created_at DESC LIMIT 20$/);
    assert.deepEqual(db.chamadas[0].params, ['a1', 'a2']);
});

test('usuarioPorId, perfilDoUsuario e contratoEmAndamento: consultas curtas com o parametro certo', async () => {
    let db = bancoFalso({ get: { id: 'u1' } });
    await Dados.usuarioPorId(db, 'u1');
    assert.equal(db.chamadas[0].sql, 'SELECT id FROM usuarios WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['u1']);

    db = bancoFalso({ get: { role: 'admin' } });
    assert.deepEqual(await Dados.perfilDoUsuario(db, 'u2'), { role: 'admin' });
    assert.equal(db.chamadas[0].sql, 'SELECT role FROM usuarios WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['u2']);

    db = bancoFalso({ get: { id: 'k1' } });
    await Dados.contratoEmAndamento(db, 'c1');
    assert.equal(db.chamadas[0].sql, "SELECT * FROM rh_contratos WHERE colaborador_id = ? AND situacao IN ('rascunho', 'aguardando_aprovacao', 'enviando', 'enviado') ORDER BY created_at DESC LIMIT 1");
    assert.deepEqual(db.chamadas[0].params, ['c1']);
});

test('atualizarColaborador: grava so os campos enviados, por id; pendencias e situacao com o parametro certo', async () => {
    let db = bancoFalso();
    await Dados.atualizarColaborador(db, { id: 'c1', campos: { cargo: 'Tecnico', area: 'Campo' } });
    assert.equal(db.chamadas[0].sql, 'UPDATE rh_colaboradores SET cargo = ?, area = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['Tecnico', 'Campo', 'c1']);

    db = bancoFalso();
    await Dados.gravarPendenciasDoContrato(db, { id: 'c1', pendencias: 'cargo' });
    assert.equal(db.chamadas[0].sql, 'UPDATE rh_colaboradores SET contrato_pendencias = ? WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['cargo', 'c1']);

    db = bancoFalso();
    await Dados.mudarSituacaoDoColaborador(db, { id: 'c1', para: 'ferias' });
    assert.equal(db.chamadas[0].sql, 'UPDATE rh_colaboradores SET situacao = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['ferias', 'c1']);
});

test('desligamento: desativa o usuario e marca a ficha como desligada com data e motivo, na ordem dos parametros', async () => {
    let db = bancoFalso();
    await Dados.desativarUsuario(db, 'u1');
    assert.equal(db.chamadas[0].sql, 'UPDATE usuarios SET ativo = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['u1']);

    db = bancoFalso();
    await Dados.registrarDesligamento(db, { id: 'c1', data: '2026-12-28', motivo: 'pedido' });
    assert.equal(db.chamadas[0].sql, "UPDATE rh_colaboradores SET situacao = 'desligado', desligamento = ?, motivo_desligamento = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
    assert.deepEqual(db.chamadas[0].params, ['2026-12-28', 'pedido', 'c1']);
});

test('documentos: busca so da empresa e sem removidos; remover marca a data sem apagar; publico nunca traz o caminho', async () => {
    let db = bancoFalso({ get: { id: 'a1' } });
    await Dados.buscarArquivoDaEmpresa(db, { id: 'a1', tenantId: 't1' });
    assert.equal(db.chamadas[0].sql, 'SELECT id, dono_tipo, dono_id, caminho, categoria FROM rh_arquivos WHERE id = ? AND tenant_id = ? AND removido_em IS NULL');
    assert.deepEqual(db.chamadas[0].params, ['a1', 't1']);

    db = bancoFalso();
    await Dados.marcarArquivoRemovido(db, 'a1');
    assert.equal(db.chamadas[0].sql, 'UPDATE rh_arquivos SET removido_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['a1']);
    assert.ok(!/DELETE/.test(db.chamadas[0].sql), 'o arquivo fica guardado pelo prazo legal');

    db = bancoFalso({ get: { id: 'a1' } });
    await Dados.arquivoPublico(db, 'a1');
    assert.equal(db.chamadas[0].sql, 'SELECT id, categoria, nome_original, mime, tamanho, enviado_por, created_at FROM rh_arquivos WHERE id = ?');
    assert.ok(!/caminho/.test(db.chamadas[0].sql));
});

test('routes/rh.js nao escreve SQL de colaborador nem de documento de colaborador: usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.ok(!/SQL_COLAB|COLS_ARQ/.test(src), 'rh.js ainda guarda o SQL de colaborador');
    assert.ok(!/UPDATE rh_colaboradores SET (\$\{|situacao|contrato_pendencias = \?)/.test(src), 'rh.js ainda grava em rh_colaboradores');
    assert.ok(!/UPDATE rh_arquivos|UPDATE usuarios SET ativo/.test(src), 'rh.js ainda grava em rh_arquivos ou usuarios');
    for (const fn of ['buscarColaborador', 'listarColaboradores', 'arquivosDoColaborador', 'ultimosAcessosAosArquivos', 'usuarioPorId', 'perfilDoUsuario',
        'contratoEmAndamento', 'atualizarColaborador', 'gravarPendenciasDoContrato', 'mudarSituacaoDoColaborador', 'desativarUsuario',
        'registrarDesligamento', 'buscarArquivoDaEmpresa', 'arquivoPublico', 'marcarArquivoRemovido']) {
        assert.ok(new RegExp(`ColabDados\\.${fn}\\(`).test(src), `rh.js nao chama ColabDados.${fn}`);
    }
    // as duas listas (vagas e colaboradores) filtram por gestor com userId || '': sem id, nao enxergam tudo
    assert.equal((src.match(/\(req\.auditInfo\.userId \|\| ''\)/g) || []).length, 2, 'o filtro por gestor das duas listas deve usar userId || ""');
});
