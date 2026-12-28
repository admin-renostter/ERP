'use strict';
// Fase 4 (area rh, PR 4.11): o SQL das candidaturas mora em services/rh/candidaturasDados.js.
// Com este PR, routes/rh.js nao tem mais nenhuma consulta direta ao banco.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/candidaturasDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ get, all } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: limpo(sql), params }); return get; },
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return all !== undefined ? all : []; },
    };
}

test('candidaturaDaEmpresa: pela chave e pela empresa, nessa ordem', async () => {
    const db = bancoFalso({ get: { id: 'k1' } });
    assert.deepEqual(await Dados.candidaturaDaEmpresa(db, { id: 'k1', tenantId: 't1' }), { id: 'k1' });
    assert.equal(db.chamadas[0].via, 'dbGet');
    assert.equal(db.chamadas[0].sql, 'SELECT * FROM rh_candidaturas WHERE id = ? AND tenant_id = ?');
    assert.deepEqual(db.chamadas[0].params, ['k1', 't1']);
});

test('listarDaVaga: da vaga e da empresa, sem anonimizados, mais novas primeiro', async () => {
    const db = bancoFalso({ all: [{ id: 'k1' }] });
    assert.deepEqual(await Dados.listarDaVaga(db, { vagaId: 'v1', tenantId: 't1' }), [{ id: 'k1' }]);
    assert.equal(db.chamadas[0].via, 'dbAll');
    assert.equal(db.chamadas[0].sql,
        'SELECT c.id, c.etapa, c.etapa_desde, c.nota_aderencia, c.origem, c.created_at, '
        + 'p.id AS candidato_id, p.nome, p.email, p.telefone, p.cidade '
        + 'FROM rh_candidaturas c JOIN rh_candidatos p ON p.id = c.candidato_id '
        + 'WHERE c.vaga_id = ? AND c.tenant_id = ? AND p.anonimizado_em IS NULL ORDER BY c.created_at DESC');
    assert.deepEqual(db.chamadas[0].params, ['v1', 't1']);
});

test('candidatoDoDetalhe: so os campos do detalhe (sem curriculo nem anonimizacao)', async () => {
    const db = bancoFalso({ get: { id: 'p1' } });
    assert.deepEqual(await Dados.candidatoDoDetalhe(db, 'p1'), { id: 'p1' });
    assert.equal(db.chamadas[0].sql, 'SELECT id, nome, email, telefone, cidade, linkedin, banco_talentos FROM rh_candidatos WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['p1']);
});

test('eventosComNomes: linha do tempo em ordem, com autor e entrevistador', async () => {
    const db = bancoFalso({ all: [{ id: 'e1' }] });
    assert.deepEqual(await Dados.eventosComNomes(db, 'k1'), [{ id: 'e1' }]);
    assert.equal(db.chamadas[0].sql,
        'SELECT e.*, COALESCE(u.name, u.nome) AS autor_nome, COALESCE(i.name, i.nome) AS entrevistador_nome '
        + 'FROM rh_eventos e LEFT JOIN usuarios u ON u.id = e.autor_id LEFT JOIN usuarios i ON i.id = e.entrevistador_id '
        + 'WHERE e.candidatura_id = ? ORDER BY e.created_at, e.id');
    assert.deepEqual(db.chamadas[0].params, ['k1']);
});

test('arquivosDaCandidatura: so os da candidatura e nao removidos', async () => {
    const db = bancoFalso({ all: [{ id: 'a1' }] });
    assert.deepEqual(await Dados.arquivosDaCandidatura(db, 'k1'), [{ id: 'a1' }]);
    assert.equal(db.chamadas[0].sql,
        'SELECT id, categoria, nome_original, mime, tamanho, created_at FROM rh_arquivos '
        + "WHERE dono_tipo = 'candidatura' AND dono_id = ? AND removido_em IS NULL ORDER BY created_at");
    assert.deepEqual(db.chamadas[0].params, ['k1']);
});

test('contatoDoCandidato, tituloDaVaga, vagaPorId e candidatoParaContratar: um campo de cada, pela chave', async () => {
    const db = bancoFalso({ get: { ok: 1 } });
    await Dados.contatoDoCandidato(db, 'p1');
    await Dados.tituloDaVaga(db, 'v1');
    await Dados.vagaPorId(db, 'v2');
    await Dados.candidatoParaContratar(db, 'p2');
    assert.deepEqual(db.chamadas.map((c) => c.sql), [
        'SELECT nome, email FROM rh_candidatos WHERE id = ?',
        'SELECT titulo FROM rh_vagas WHERE id = ?',
        'SELECT * FROM rh_vagas WHERE id = ?',
        'SELECT nome, email, telefone FROM rh_candidatos WHERE id = ?',
    ]);
    assert.deepEqual(db.chamadas.map((c) => c.params), [['p1'], ['v1'], ['v2'], ['p2']]);
    assert.ok(db.chamadas.every((c) => c.via === 'dbGet'));
});

test('donoDoArquivo: pela chave e pela empresa, ignorando arquivo removido', async () => {
    const db = bancoFalso({ get: { dono_tipo: 'candidatura', dono_id: 'k1' } });
    assert.deepEqual(await Dados.donoDoArquivo(db, { id: 'a1', tenantId: 't1' }), { dono_tipo: 'candidatura', dono_id: 'k1' });
    assert.equal(db.chamadas[0].sql, 'SELECT dono_tipo, dono_id FROM rh_arquivos WHERE id = ? AND tenant_id = ? AND removido_em IS NULL');
    assert.deepEqual(db.chamadas[0].params, ['a1', 't1']);
});

const src = () => fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');

test('routes/rh.js: nenhuma consulta direta ao banco sobrou (so a auditoria usa dbRun)', () => {
    const s = src();
    assert.match(s, /require\('\.\.\/services\/rh\/candidaturasDados'\)/);
    assert.doesNotMatch(s, /\bdbGet\b/, 'dbGet voltou para a rota');
    assert.doesNotMatch(s, /\bdbAll\b/, 'dbAll voltou para a rota');
    assert.doesNotMatch(s, /\bdbRun\(\s*`/, 'um dbRun com SQL voltou para a rota');
    assert.doesNotMatch(s, /\b(SELECT|INSERT INTO|UPDATE|DELETE FROM)\b[^;\n]*\brh_[a-z_]+/, 'SQL de tabela rh_ voltou para a rota');
});

test('routes/rh.js: cada ponto chama o servico de dados da candidatura', () => {
    const s = src();
    for (const chamada of [
        'CandidaturasDados.candidaturaDaEmpresa(db, { id, tenantId: tenantOf(req) })',
        'CandidaturasDados.listarDaVaga(db, { vagaId: v.id, tenantId: tenantOf(req) })',
        'CandidaturasDados.candidatoDoDetalhe(db, c.candidato_id)',
        'CandidaturasDados.eventosComNomes(db, c.id)',
        'CandidaturasDados.arquivosDaCandidatura(db, c.id)',
        'CandidaturasDados.contatoDoCandidato(db, c.candidato_id)',
        'CandidaturasDados.tituloDaVaga(db, c.vaga_id)',
        'CandidaturasDados.vagaPorId(db, c.vaga_id)',
        'CandidaturasDados.candidatoParaContratar(db, c.candidato_id)',
        'CandidaturasDados.donoDoArquivo(db, { id: req.params.id, tenantId: tenantOf(req) })',
    ]) assert.ok(s.includes(chamada), 'rota perdeu a chamada: ' + chamada);
});

test('routes/rh.js: as regras de acesso das candidaturas continuam na rota', () => {
    const s = src();
    // candidatura de vaga que o usuario nao ve some como 404
    assert.match(s, /if \(!c\) throw new RhError\('RH_CANDIDATURA_NAO_ENCONTRADA', 404, 'Candidatura não encontrada\.'\);\r?\n\s+try \{ await carregarVaga\(req, c\.vaga_id\); \} catch/);
    // contratar so para a equipe do RH
    assert.match(s, /router\.post\('\/candidaturas\/:id\/contratar', soStaff,/);
    // reprovar so envia retorno quando a tela pede
    assert.match(s, /if \(b\.para === 'reprovado' && b\.enviarRetorno === true\) \{/);
    // o texto do curriculo nunca vai para a tela (detalhe e mudanca de etapa)
    assert.equal(s.split('const { curriculo_texto, ...resto } = ').length - 1, 2);
    // lista da vaga mascara e-mail e telefone
    assert.match(s, /email: mascararEmail\(r\.email\), telefone: mascararTelefone\(r\.telefone\)/);
    // download de arquivo: dono desconhecido e 404, documento de colaborador so para quem ve dado sensivel
    assert.match(s, /\} else throw naoAchou\(\);/);
    assert.match(s, /if \(!Colab\.podeVerSensivel\(req\.auditInfo\)\) throw naoAchou\(\);/);
    // abrir arquivo e auditado
    assert.match(s, /await auditar\(req, 'RH_ARQUIVO_ABERTO', 'rh_arquivos', arquivo\.id,/);
    // mudanca de etapa e contratacao sao auditadas
    assert.match(s, /await auditar\(req, 'RH_ETAPA_MOVIDA', 'rh_candidaturas', c\.id,/);
    assert.match(s, /await auditar\(req, 'RH_CONTRATADO', 'rh_colaboradores', colaborador\.id,/);
});
