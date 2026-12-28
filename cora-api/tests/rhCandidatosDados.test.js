'use strict';
// Fase 4 (area rh, PR 4.7): o SQL de candidatos e LGPD mora em services/rh/candidatosDados.js. Banco falso que guarda SQL e parametros.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/candidatosDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ get, all } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: limpo(sql), params }); return get; },
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return all !== undefined ? all : []; },
    };
}

test('buscarPorTexto: da empresa, sem anonimizados, por nome ou e-mail, ordem por nome e limite de 50', async () => {
    const db = bancoFalso({ all: [{ id: 'p1' }] });
    assert.deepEqual(await Dados.buscarPorTexto(db, { tenantId: 't1', termo: '%ana%' }), [{ id: 'p1' }]);
    assert.equal(db.chamadas[0].via, 'dbAll');
    assert.equal(db.chamadas[0].sql,
        'SELECT p.id, p.nome, p.email, p.banco_talentos, p.reter_ate, p.anonimizado_em, p.created_at, '
        + '(SELECT COUNT(*) FROM rh_candidaturas c WHERE c.candidato_id = p.id) AS candidaturas '
        + "FROM rh_candidatos p WHERE p.tenant_id = ? AND p.anonimizado_em IS NULL AND (LOWER(p.nome) LIKE ? ESCAPE '\\' OR LOWER(p.email) LIKE ? ESCAPE '\\') "
        + 'ORDER BY p.nome LIMIT 50');
    assert.deepEqual(db.chamadas[0].params, ['t1', '%ana%', '%ana%']);
});

test('dadosDoTitular: pelo id e pela empresa, nunca de anonimizado, com as colunas do pedido LGPD', async () => {
    const db = bancoFalso({ get: { id: 'p1' } });
    assert.deepEqual(await Dados.dadosDoTitular(db, { id: 'p1', tenantId: 't1' }), { id: 'p1' });
    assert.equal(db.chamadas[0].via, 'dbGet');
    assert.equal(db.chamadas[0].sql,
        'SELECT id, nome, email, telefone, cidade, linkedin, banco_talentos, consentimento_em, consentimento_versao, reter_ate, created_at '
        + 'FROM rh_candidatos WHERE id = ? AND tenant_id = ? AND anonimizado_em IS NULL');
    assert.deepEqual(db.chamadas[0].params, ['p1', 't1']);
});

test('candidaturasDoTitular: so as do candidato, com o titulo da vaga, em ordem de criacao', async () => {
    const db = bancoFalso({ all: [{ id: 'k1' }] });
    assert.deepEqual(await Dados.candidaturasDoTitular(db, 'p1'), [{ id: 'k1' }]);
    assert.equal(db.chamadas[0].sql,
        'SELECT c.id, v.titulo AS vaga, c.etapa, c.origem, c.origem_ref, c.mensagem, c.curriculo_texto, c.motivo_reprovacao, '
        + 'c.nota_aderencia, c.created_at, c.etapa_desde '
        + 'FROM rh_candidaturas c JOIN rh_vagas v ON v.id = c.vaga_id WHERE c.candidato_id = ? ORDER BY c.created_at');
    assert.deepEqual(db.chamadas[0].params, ['p1']);
});

test('eventosDaCandidatura: historico da candidatura em ordem de criacao', async () => {
    const db = bancoFalso({ all: [{ tipo: 'etapa' }] });
    assert.deepEqual(await Dados.eventosDaCandidatura(db, 'k1'), [{ tipo: 'etapa' }]);
    assert.equal(db.chamadas[0].sql,
        'SELECT tipo, etapa_de, etapa_para, texto, nota, entrevista_em, entrevista_local, created_at FROM rh_eventos WHERE candidatura_id = ? ORDER BY created_at');
    assert.deepEqual(db.chamadas[0].params, ['k1']);
});

test('arquivosDaCandidatura: so metadados, so da candidatura e sem os removidos', async () => {
    const db = bancoFalso({ all: [{ categoria: 'curriculo' }] });
    assert.deepEqual(await Dados.arquivosDaCandidatura(db, 'k1'), [{ categoria: 'curriculo' }]);
    assert.equal(db.chamadas[0].sql,
        "SELECT categoria, nome_original, mime, tamanho, created_at FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id = ? AND removido_em IS NULL");
    assert.doesNotMatch(db.chamadas[0].sql, /conteudo|caminho|storage/i);
    assert.deepEqual(db.chamadas[0].params, ['k1']);
});

test('candidatoDaEmpresa: pelo id e pela empresa (anonimizado tambem conta, para o pedido de exclusao)', async () => {
    const db = bancoFalso({ get: { id: 'p1' } });
    assert.deepEqual(await Dados.candidatoDaEmpresa(db, { id: 'p1', tenantId: 't1' }), { id: 'p1' });
    assert.equal(db.chamadas[0].sql, 'SELECT id FROM rh_candidatos WHERE id = ? AND tenant_id = ?');
    assert.doesNotMatch(db.chamadas[0].sql, /anonimizado_em/);
    assert.deepEqual(db.chamadas[0].params, ['p1', 't1']);
});

test('nomesDosCandidatos: da empresa, um marcador por id, parametros: empresa e depois os ids', async () => {
    const db = bancoFalso({ all: [{ id: 'p1', nome: 'Ana' }] });
    assert.deepEqual(await Dados.nomesDosCandidatos(db, { tenantId: 't1', ids: ['p1', 'p2', 'p3'] }), [{ id: 'p1', nome: 'Ana' }]);
    assert.equal(db.chamadas[0].sql, 'SELECT id, nome FROM rh_candidatos WHERE tenant_id = ? AND id IN (?,?,?)');
    assert.deepEqual(db.chamadas[0].params, ['t1', 'p1', 'p2', 'p3']);
});

test('rotas de candidatos e LGPD: o SQL saiu de routes/rh.js e cada rota chama o servico de dados', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.match(src, /require\('\.\.\/services\/rh\/candidatosDados'\)/);
    assert.doesNotMatch(src, /FROM rh_candidatos WHERE id = \? AND tenant_id = \?/, 'SELECT por id voltou para a rota');
    assert.doesNotMatch(src, /SELECT id, nome FROM rh_candidatos/, 'SELECT de nomes voltou para a rota');
    assert.doesNotMatch(src, /FROM rh_eventos WHERE candidatura_id/, 'SELECT de eventos voltou para a rota');
    assert.doesNotMatch(src, /WHERE c\.candidato_id = \? ORDER BY c\.created_at/, 'SELECT das candidaturas voltou para a rota');
    assert.doesNotMatch(src, /p\.anonimizado_em IS NULL AND \(LOWER/, 'SELECT da busca voltou para a rota');
    for (const chamada of [
        'CandDados.buscarPorTexto(db, { tenantId: tenantOf(req), termo: termoLike(busca) })',
        'CandDados.dadosDoTitular(db, { id: req.params.id, tenantId: tenantOf(req) })',
        'CandDados.candidaturasDoTitular(db, p.id)',
        'CandDados.eventosDaCandidatura(db, c.id)',
        'CandDados.arquivosDaCandidatura(db, c.id)',
        'CandDados.candidatoDaEmpresa(db, { id: req.params.id, tenantId: tenantOf(req) })',
        'CandDados.nomesDosCandidatos(db, { tenantId: tenantOf(req), ids })',
    ]) assert.ok(src.includes(chamada), 'rota perdeu a chamada: ' + chamada);
});

test('rotas de candidatos e LGPD: as regras de acesso e de busca continuam na rota', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.match(src, /router\.get\('\/candidatos', soStaff,/);
    assert.match(src, /router\.get\('\/candidatos\/:id\/exportar', soStaff,/);
    assert.match(src, /router\.post\('\/candidatos\/:id\/anonimizar', soAdmin,/);
    assert.match(src, /router\.get\('\/lgpd\/retencao', soAdmin,/);
    assert.match(src, /router\.post\('\/lgpd\/retencao\/rodar', soSuper,/);
    // busca com menos de 2 letras nao consulta o banco
    assert.match(src, /if \(busca\.length < 2\) return res\.json\(\{ success: true, data: \[\] \}\);/);
    // o titular so recebe a copia se o candidato existir e nao estiver anonimizado
    assert.match(src, /if \(!p\) throw new RhError\('RH_CANDIDATO_NAO_ENCONTRADO', 404, 'Candidato n/);
    // a exportacao e auditada
    assert.match(src, /\n\s+await auditar\(req, 'RH_CANDIDATO_EXPORTADO', 'rh_candidatos', p\.id,/);
});
