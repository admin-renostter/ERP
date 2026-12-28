'use strict';
// Fase 4 (area rh, PR 4.9): o SQL do banco de talentos mora em services/rh/bancoTalentosDados.js. Banco falso que guarda SQL e parametros.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/bancoTalentosDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ get, all, run } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: limpo(sql), params }); return get; },
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return all !== undefined ? all : []; },
        dbRun: async (sql, params) => { chamadas.push({ via: 'dbRun', sql: limpo(sql), params }); return run !== undefined ? run : { changes: 1 }; },
    };
}
const BANCO = 'FROM rh_candidatos p WHERE p.tenant_id = ? AND p.banco_talentos = 1 AND p.consentimento_em IS NOT NULL '
    + 'AND p.anonimizado_em IS NULL AND (p.reter_ate IS NULL OR p.reter_ate >= ?)';
const COLUNAS = 'SELECT p.id, p.nome, p.email, p.cidade, p.consentimento_em, p.reter_ate, '
    + "(SELECT STRING_AGG(DISTINCT v.titulo, ', ') FROM rh_candidaturas c JOIN rh_vagas v ON v.id = c.vaga_id WHERE c.candidato_id = p.id) AS vagas ";
const FIM = 'ORDER BY p.consentimento_em DESC LIMIT 100';
const FILTRO_BUSCA = " AND (LOWER(p.nome) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM rh_candidaturas c WHERE c.candidato_id = p.id "
    + "AND LOWER(COALESCE(c.curriculo_texto, '')) LIKE ? ESCAPE '\\'))";
const FILTRO_AREA = " AND EXISTS (SELECT 1 FROM rh_candidaturas c JOIN rh_vagas v ON v.id = c.vaga_id WHERE c.candidato_id = p.id "
    + "AND LOWER(COALESCE(v.area, '')) = ?)";

test('SQL_BANCO: so quem consentiu, dentro do prazo e nao anonimizado, da empresa', () => {
    assert.equal(limpo(Dados.SQL_BANCO), BANCO);
});

test('listar sem filtro: da empresa, ordem do consentimento mais recente e limite de 100', async () => {
    const db = bancoFalso({ all: [{ id: 'p1' }] });
    assert.deepEqual(await Dados.listar(db, { tenantId: 't1', hoje: '2026-12-28', termo: null, area: '' }), [{ id: 'p1' }]);
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].via, 'dbAll');
    assert.equal(db.chamadas[0].sql, `${COLUNAS}${BANCO} ${FIM}`);
    assert.deepEqual(db.chamadas[0].params, ['t1', '2026-12-28']);
});

test('listar com busca: nome ou curriculo, os dois com ESCAPE, e o termo entra duas vezes nos parametros', async () => {
    const db = bancoFalso();
    await Dados.listar(db, { tenantId: 't1', hoje: '2026-12-28', termo: '%ana%', area: '' });
    assert.equal(db.chamadas[0].sql, `${COLUNAS}${BANCO}${FILTRO_BUSCA} ${FIM}`);
    assert.deepEqual(db.chamadas[0].params, ['t1', '2026-12-28', '%ana%', '%ana%']);
});

test('listar com area: so vagas da area pedida, em minusculas, depois do filtro de busca', async () => {
    let db = bancoFalso();
    await Dados.listar(db, { tenantId: 't1', hoje: '2026-12-28', termo: null, area: 'tecnica' });
    assert.equal(db.chamadas[0].sql, `${COLUNAS}${BANCO}${FILTRO_AREA} ${FIM}`);
    assert.deepEqual(db.chamadas[0].params, ['t1', '2026-12-28', 'tecnica']);

    db = bancoFalso();
    await Dados.listar(db, { tenantId: 't1', hoje: '2026-12-28', termo: '%ana%', area: 'tecnica' });
    assert.equal(db.chamadas[0].sql, `${COLUNAS}${BANCO}${FILTRO_BUSCA}${FILTRO_AREA} ${FIM}`);
    assert.deepEqual(db.chamadas[0].params, ['t1', '2026-12-28', '%ana%', '%ana%', 'tecnica']);
});

test('participacoes: sem ids nao consulta o banco; com ids, um marcador por id', async () => {
    let db = bancoFalso();
    assert.deepEqual(await Dados.participacoes(db, []), []);
    assert.equal(db.chamadas.length, 0);

    db = bancoFalso({ all: [{ candidato_id: 'p1', vaga_id: 'v1', etapa: 'triagem' }] });
    assert.deepEqual(await Dados.participacoes(db, ['p1', 'p2']), [{ candidato_id: 'p1', vaga_id: 'v1', etapa: 'triagem' }]);
    assert.equal(db.chamadas[0].sql, 'SELECT candidato_id, vaga_id, etapa FROM rh_candidaturas WHERE candidato_id IN (?,?)');
    assert.deepEqual(db.chamadas[0].params, ['p1', 'p2']);
});

test('candidatoDoBanco: so quem esta no banco, parametros: empresa, hoje e depois o id', async () => {
    const db = bancoFalso({ get: { id: 'p1' } });
    assert.deepEqual(await Dados.candidatoDoBanco(db, { tenantId: 't1', hoje: '2026-12-28', id: 'p1' }), { id: 'p1' });
    assert.equal(db.chamadas[0].via, 'dbGet');
    assert.equal(db.chamadas[0].sql, `SELECT p.* ${BANCO} AND p.id = ?`);
    assert.deepEqual(db.chamadas[0].params, ['t1', '2026-12-28', 'p1']);
});

test('candidaturaNaVaga: pela vaga e pelo candidato', async () => {
    const db = bancoFalso({ get: { id: 'k1', etapa: 'triagem' } });
    assert.deepEqual(await Dados.candidaturaNaVaga(db, { vagaId: 'v1', candidatoId: 'p1' }), { id: 'k1', etapa: 'triagem' });
    assert.equal(db.chamadas[0].sql, 'SELECT id, etapa FROM rh_candidaturas WHERE vaga_id = ? AND candidato_id = ?');
    assert.deepEqual(db.chamadas[0].params, ['v1', 'p1']);
});

test('reativarCandidatura: volta para "recebido", limpa o motivo e so vale se a etapa ainda for a que a tela viu', async () => {
    const db = bancoFalso({ run: { changes: 0 } });
    assert.deepEqual(await Dados.reativarCandidatura(db, { id: 'k1', etapaAtual: 'reprovado' }), { changes: 0 });
    assert.equal(db.chamadas[0].via, 'dbRun');
    assert.equal(db.chamadas[0].sql,
        "UPDATE rh_candidaturas SET etapa = 'recebido', etapa_desde = CURRENT_TIMESTAMP, motivo_reprovacao = NULL, updated_at = CURRENT_TIMESTAMP "
        + 'WHERE id = ? AND etapa = ?');
    assert.deepEqual(db.chamadas[0].params, ['k1', 'reprovado']);
});

test('ultimaCandidaturaComCurriculo: da pessoa, a que tem arquivo primeiro e a mais recente', async () => {
    const db = bancoFalso({ get: { curriculo_arquivo_id: 'a1' } });
    assert.deepEqual(await Dados.ultimaCandidaturaComCurriculo(db, 'p1'), { curriculo_arquivo_id: 'a1' });
    assert.equal(db.chamadas[0].sql,
        'SELECT curriculo_arquivo_id, curriculo_texto FROM rh_candidaturas WHERE candidato_id = ? '
        + 'ORDER BY (curriculo_arquivo_id IS NULL), created_at DESC LIMIT 1');
    assert.deepEqual(db.chamadas[0].params, ['p1']);
});

test('rotas do banco de talentos: o SQL saiu de routes/rh.js e cada rota chama o servico de dados', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.match(src, /require\('\.\.\/services\/rh\/bancoTalentosDados'\)/);
    assert.doesNotMatch(src, /SQL_BANCO/, 'a constante do banco voltou para a rota');
    assert.doesNotMatch(src, /STRING_AGG/, 'SELECT da lista voltou para a rota');
    assert.doesNotMatch(src, /FROM rh_candidaturas WHERE candidato_id IN/, 'SELECT das participacoes voltou para a rota');
    assert.doesNotMatch(src, /UPDATE rh_candidaturas SET etapa = 'recebido'/, 'UPDATE da reativacao voltou para a rota');
    assert.doesNotMatch(src, /SELECT id, etapa FROM rh_candidaturas WHERE vaga_id/, 'SELECT da candidatura voltou para a rota');
    assert.doesNotMatch(src, /SELECT curriculo_arquivo_id, curriculo_texto/, 'SELECT do curriculo voltou para a rota');
    for (const chamada of [
        "BancoDados.listar(db, { tenantId: tenantOf(req), hoje: Cert.hojeBrasil(), termo: busca ? termoLike(busca) : null, area })",
        'BancoDados.participacoes(db, ids)',
        'BancoDados.candidatoDoBanco(db, { tenantId: tenantOf(req), hoje: Cert.hojeBrasil(), id: req.params.candidatoId })',
        'BancoDados.candidaturaNaVaga(db, { vagaId: vaga.id, candidatoId: p.id })',
        'BancoDados.reativarCandidatura(db, { id: ja.id, etapaAtual: ja.etapa })',
        'BancoDados.ultimaCandidaturaComCurriculo(db, p.id)',
    ]) assert.ok(src.includes(chamada), 'rota perdeu a chamada: ' + chamada);
});

test('rotas do banco de talentos: as regras de convite continuam na rota', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.match(src, /router\.get\('\/banco-talentos', soStaff,/);
    assert.match(src, /router\.post\('\/banco-talentos\/:candidatoId\/convidar', soStaff,/);
    // o e-mail da lista sai mascarado
    assert.match(src, /email: mascararEmail\(r\.email\), reter_ate: Cert\.isoData\(r\.reter_ate\),\s+participacoes:/);
    // so vaga aberta recebe convite
    assert.match(src, /if \(vaga\.situacao !== 'aberta'\) throw new RhError\('RH_VAGA_FECHADA', 409,/);
    // candidatura encerrada e reativada; em andamento ou contratada avisa
    assert.match(src, /\['reprovado', 'desistiu', 'excluido'\]\.includes\(ja\.etapa\)/);
    // o erro de duplicada vem logo depois da tabela de rotulos, sem retorno antes dele
    assert.match(src, /teste_tecnico: 'Teste técnico', proposta: 'Proposta', contratado: 'Contratado' \};\r?\n\s+throw new RhError\('RH_CANDIDATURA_DUPLICADA', 409,/);
    // reativacao que perdeu a corrida (changes = 0) nao segue
    assert.match(src, /if \(!u\.changes\) throw new RhError\('RH_TRANSICAO_INVALIDA', 409,/);
    // convite e auditado nos dois caminhos (reativada e nova)
    assert.equal(src.split("await auditar(req, 'RH_BANCO_TALENTOS_CONVITE'").length - 1, 2);
    assert.match(src, /origem: 'banco_talentos'/);
});
