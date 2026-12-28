'use strict';
// Fase 4, PR 4.15: o SQL de routes/contratos.js foi para services/contratos/contratosDados.js sem mudar o texto.
// O banco falso separa as variantes por empresa (dbGetTenant etc.) do dbGet/dbRun puros, porque a diferenca importa:
// o contador de numeracao e global e as escritas so rodam depois de uma leitura por empresa.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/contratos/contratosDados');

function bancoFalso(respostas = {}) {
    const chamadas = [];
    const reg = (via) => async (sql, params) => {
        chamadas.push({ via, sql: sql.replace(/\s+/g, ' ').trim(), params });
        if (via in respostas) return respostas[via];
        return via === 'dbAllTenant' ? [] : null;
    };
    return {
        chamadas,
        dbGet: reg('dbGet'), dbRun: reg('dbRun'),
        dbGetTenant: reg('dbGetTenant'), dbAllTenant: reg('dbAllTenant'),
    };
}

const SELECT_LISTA = 'SELECT c.*, cl.nome as cliente_nome, cl.cnpj as cnpj_cpf, cl.email as cliente_email, cl.telefone as cliente_telefone FROM contratos c LEFT JOIN clientes cl ON cl.id = c.cliente_id';

test('listar sem filtros: por empresa, sem WHERE, pagina em 100 e 0', async () => {
    const db = bancoFalso();
    const r = await Dados.listar(db, {});
    assert.deepEqual(r, []);
    assert.deepEqual(db.chamadas, [{
        via: 'dbAllTenant',
        sql: `${SELECT_LISTA} ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
        params: [100, 0],
    }]);
});

test('listar com todos os filtros: WHERE na ordem, parametros na ordem e limit/offset viram inteiros', async () => {
    const db = bancoFalso();
    await Dados.listar(db, { cliente_id: 'cli-1', status: 'Ativo', tipo: 'pmoc', dataInicio: '2026-01-01', dataFim: '2026-12-31', limit: '10', offset: '5' });
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].via, 'dbAllTenant');
    assert.equal(db.chamadas[0].sql,
        `${SELECT_LISTA} WHERE c.cliente_id = ? AND c.status = ? AND c.tipo_contrato = ? AND c.data_inicio >= ? AND c.data_fim <= ? ORDER BY c.created_at DESC LIMIT ? OFFSET ?`);
    assert.deepEqual(db.chamadas[0].params, ['cli-1', 'Ativo', 'pmoc', '2026-01-01', '2026-12-31', 10, 5]);
});

test('listar com um filtro so: so ele entra no WHERE', async () => {
    const db = bancoFalso();
    await Dados.listar(db, { status: 'Rascunho' });
    assert.ok(db.chamadas[0].sql.includes(' WHERE c.status = ? ORDER BY'), db.chamadas[0].sql);
    assert.deepEqual(db.chamadas[0].params, ['Rascunho', 100, 0]);
});

test('listar: toda coluna de filtro leva o prefixo c. (o JOIN com clientes tem coluna status no Postgres)', async () => {
    const db = bancoFalso();
    await Dados.listar(db, { cliente_id: 'cli-1', status: 'Ativo', tipo: 'pmoc', dataInicio: '2026-01-01', dataFim: '2026-12-31' });
    const where = db.chamadas[0].sql.match(/ WHERE (.+) ORDER BY /)[1];
    const condicoes = where.split(' AND ');
    assert.equal(condicoes.length, 5);
    for (const c of condicoes) assert.match(c, /^c\.[a-z_]+ (=|>=|<=) \?$/, `filtro sem prefixo: ${c}`);
});

test('ultimoNumeroDoAno: dbGet PURO (contador global), com o inicio do sequencial e o prefixo', async () => {
    const db = bancoFalso({ dbGet: { last_num: 41 } });
    assert.equal(await Dados.ultimoNumeroDoAno(db, 'CT-2026-'), 41);
    assert.deepEqual(db.chamadas, [{
        via: 'dbGet',
        sql: 'SELECT MAX(CAST(SUBSTR(id, ?) AS INTEGER)) AS last_num FROM contratos WHERE id LIKE ?',
        params: [9, 'CT-2026-%'],
    }]);
});

test('ultimoNumeroDoAno: sem contrato no ano (ou MAX nulo) devolve 0', async () => {
    assert.equal(await Dados.ultimoNumeroDoAno(bancoFalso({ dbGet: null }), 'CT-2027-'), 0);
    assert.equal(await Dados.ultimoNumeroDoAno(bancoFalso({ dbGet: { last_num: null } }), 'CT-2027-'), 0);
});

const LEITURAS = [
    ['statusDoContrato', ['CT-1'], 'dbGetTenant', 'SELECT status FROM contratos WHERE id = ?', ['CT-1']],
    ['contratosDoCliente', ['cli-1'], 'dbAllTenant', 'SELECT * FROM contratos WHERE cliente_id = ? ORDER BY data_inicio DESC', ['cli-1']],
    ['clienteDaEmpresa', ['cli-1'], 'dbGetTenant', 'SELECT * FROM clientes WHERE id = ?', ['cli-1']],
    ['historicoDeContratos', ['cli-1'], 'dbAllTenant',
        'SELECT id, tipo_contrato, valor_mensal, valor_anual, data_inicio, data_fim, status, observacoes FROM contratos WHERE cliente_id = ? ORDER BY data_inicio DESC', ['cli-1']],
    ['ticketMedioDoCliente', ['cli-1'], 'dbGetTenant',
        "SELECT COUNT(*) as total, AVG(valor) as ticket_medio FROM chamados WHERE cliente_id = ? AND status IN ('Resolvido', 'Fechado')", ['cli-1']],
    ['contratoComCliente', ['CT-1'], 'dbGetTenant',
        'SELECT c.*, cl.nome as cliente_nome, cl.cnpj as cnpj_cpf, cl.email as cliente_email FROM contratos c LEFT JOIN clientes cl ON cl.id = c.cliente_id WHERE c.id = ?', ['CT-1']],
    ['clienteResumo', ['cli-1'], 'dbGetTenant', 'SELECT id, nome FROM clientes WHERE id = ?', ['cli-1']],
    ['contratoAtivoDoCliente', ['cli-1', '2026-03-01'], 'dbGetTenant',
        "SELECT id FROM contratos WHERE cliente_id = ? AND status = 'Ativo' AND data_fim >= ? LIMIT 1", ['cli-1', '2026-03-01']],
    ['contratoDaEmpresa', ['CT-1'], 'dbGetTenant', 'SELECT * FROM contratos WHERE id = ?', ['CT-1']],
    ['idEStatusDoContrato', ['CT-1'], 'dbGetTenant', 'SELECT id, status FROM contratos WHERE id = ?', ['CT-1']],
];

for (const [nome, args, via, sql, params] of LEITURAS) {
    test(`${nome}: leitura ${via === 'dbGetTenant' ? 'por empresa (um registro)' : 'por empresa (lista)'}, SQL e parametros`, async () => {
        const db = bancoFalso();
        await Dados[nome](db, ...args);
        assert.deepEqual(db.chamadas, [{ via, sql, params }]);
    });
}

test('as leituras devolvem o que o banco devolveu', async () => {
    const linha = { id: 'CT-1', status: 'Ativo' };
    assert.equal(await Dados.contratoDaEmpresa(bancoFalso({ dbGetTenant: linha }), 'CT-1'), linha);
    const lista = [{ id: 'CT-1' }];
    assert.equal(await Dados.contratosDoCliente(bancoFalso({ dbAllTenant: lista }), 'cli-1'), lista);
});

test('CAMPOS_EDITAVEIS: a lista do PATCH nao muda sem querer', () => {
    assert.deepEqual(Dados.CAMPOS_EDITAVEIS, ['titulo', 'valor_mensal', 'valor_anual', 'frequencia_cobranca', 'tipo_contrato',
        'renovacao_automatica', 'qtd_equipamentos_inclusos', 'percentual_desconto',
        'sla_resposta_horas', 'sla_resolucao_horas', 'status', 'data_inicio', 'data_fim', 'observacoes']);
});

test('atualizar: dbRun PURO, campos na ordem da lista (nao na do corpo), updated_at e o id por ultimo', async () => {
    const db = bancoFalso();
    const n = await Dados.atualizar(db, 'CT-9', { observacoes: 'nova', valor_mensal: 1500, titulo: 'PMOC' });
    assert.equal(n, 3);
    assert.deepEqual(db.chamadas, [{
        via: 'dbRun',
        sql: 'UPDATE contratos SET titulo = ?, valor_mensal = ?, observacoes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        params: ['PMOC', 1500, 'nova', 'CT-9'],
    }]);
});

test('atualizar: boolean vira 0 ou 1, null e zero sao gravados e undefined e ignorado', async () => {
    const db = bancoFalso();
    await Dados.atualizar(db, 'CT-9', { renovacao_automatica: true, percentual_desconto: 0, observacoes: null, valor_anual: undefined });
    assert.equal(db.chamadas[0].sql,
        'UPDATE contratos SET renovacao_automatica = ?, percentual_desconto = ?, observacoes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, [1, 0, null, 'CT-9']);
    const db2 = bancoFalso();
    await Dados.atualizar(db2, 'CT-9', { renovacao_automatica: false });
    assert.deepEqual(db2.chamadas[0].params, [0, 'CT-9']);
});

test('atualizar: campo fora da lista e ignorado; sem nenhum campo valido nao toca no banco e devolve 0', async () => {
    const db = bancoFalso();
    assert.equal(await Dados.atualizar(db, 'CT-9', { id: 'OUTRO', tenant_id: 'x', cliente_id: 'y', foo: 1 }), 0);
    assert.equal(await Dados.atualizar(db, 'CT-9', {}), 0);
    assert.deepEqual(db.chamadas, []);
});

test('cancelar: dbRun PURO, so o status e o updated_at, pelo id', async () => {
    const db = bancoFalso();
    await Dados.cancelar(db, 'CT-9');
    assert.deepEqual(db.chamadas, [{
        via: 'dbRun',
        sql: "UPDATE contratos SET status = 'Cancelado', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        params: ['CT-9'],
    }]);
});

test('o servico nunca usa dbRunTenant (desalinharia os parametros dos SET)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'contratos', 'contratosDados.js'), 'utf8');
    assert.ok(!/db\.dbRunTenant\s*\(/.test(src));
    assert.ok(!/require\(/.test(src), 'o servico recebe o banco, nao o importa');
});

// ---- a rota: usa o provedor e o servico, sem SQL proprio ----
const rota = fs.readFileSync(path.join(__dirname, '..', 'routes', 'contratos.js'), 'utf8');

test('rota: nao importa database.js, usa o provedor e nao tem consulta propria', () => {
    assert.ok(!/require\(['"]\.\.\/database['"]\)/.test(rota));
    assert.ok(rota.includes("const db = require('../db/provedor');"));
    assert.ok(rota.includes("const Dados = require('../services/contratos/contratosDados');"));
    assert.ok(!/\bdb(Get|All|Run)(Tenant)?\s*\(/.test(rota), 'a rota nao chama o banco direto');
    assert.ok(!/\b(SELECT|INSERT INTO|DELETE FROM)\b|UPDATE\s+\w+\s+SET/.test(rota.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'a rota nao escreve SQL');
});

test('rota: o banco do servico leva dbGet/dbRun puros e so as leituras por empresa (sem dbRunTenant)', () => {
    assert.ok(rota.includes('const dados = { dbGet: db.dbGet, dbRun: db.dbRun, dbGetTenant, dbAllTenant };'));
    assert.ok(rota.includes("const { dbGetTenant, dbAllTenant } = require('../infra/tenantAwareDb');"));
});

test('rota: cada passo chama o servico certo, e o catalogo, os modelos e a esteira continuam recebendo o provedor', () => {
    for (const trecho of [
        'Dados.listar(dados, req.query)',
        'Dados.ultimoNumeroDoAno(dados, prefix)) + 1',
        'Dados.statusDoContrato(dados, req.params.id)',
        'Dados.contratosDoCliente(dados, req.params.id)',
        'Dados.clienteDaEmpresa(dados, clienteId)',
        'Dados.historicoDeContratos(dados, clienteId)',
        'Dados.ticketMedioDoCliente(dados, clienteId)',
        'Dados.contratoComCliente(dados, req.params.id)',
        'Dados.clienteResumo(dados, cliente_id)',
        'Dados.contratoAtivoDoCliente(dados, cliente_id, data_inicio)',
        'Dados.contratoDaEmpresa(dados, req.params.id)',
        'Dados.atualizar(dados, req.params.id, req.body)',
        'Dados.idEStatusDoContrato(dados, req.params.id)',
        'Dados.cancelar(dados, req.params.id)',
        'Catalogo.garantirCatalogo(db, tenant, Modelos.CLAUSULAS_INICIAIS)',
        'Esteira.criarRascunho(db, tenant,',
        'Esteira.ativarAssinadoEmPapel(db, tenant, req.params.id,',
    ]) assert.ok(rota.includes(trecho), 'faltou: ' + trecho);
});

test('rota: PATCH e DELETE leem por empresa ANTES de escrever, e o DELETE respeita a esteira antes de cancelar', () => {
    const patch = rota.slice(rota.indexOf("router.patch('/:id'"), rota.indexOf("router.delete('/:id'"));
    assert.ok(patch.indexOf('Dados.contratoDaEmpresa') < patch.indexOf('Dados.atualizar'));
    assert.ok(patch.includes("if (!existing) return res.status(404)"));
    assert.ok(patch.includes("if (!alterados) return res.json({ success: true, message: 'Nada para atualizar' });"));
    const del = rota.slice(rota.indexOf("router.delete('/:id'"));
    assert.ok(del.indexOf('Dados.idEStatusDoContrato') < del.indexOf('Dados.cancelar'));
    assert.ok(del.indexOf("code: 'ESTEIRA'") < del.indexOf('Dados.cancelar'), 'contrato enviado ao cliente nao pode ser cancelado por aqui');
});
