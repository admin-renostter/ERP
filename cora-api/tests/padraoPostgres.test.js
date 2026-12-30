'use strict';
// Fases 5.10 e 5.11: o padrao e postgres em todo lugar. O .env.example, o catalogo, o runbook de cutover e
// agora o proprio codigo (database.js, envValidator.js e server.js) assumem postgres quando DB_DRIVER falta.
// O driver SQLite foi removido na Fase 5: qualquer outro valor recusa o boot.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8').replace(/\r\n/g, '\n');
const linhasAtivas = (texto) => texto.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));

test('.env.example: a linha DB_DRIVER ativa e postgres e nao ha nenhuma ativa com sqlite', () => {
    const ativas = linhasAtivas(ler('cora-api/.env.example')).filter((l) => /^DB_DRIVER\s*=/.test(l.trim()));
    assert.equal(ativas.length, 1, 'deve haver exatamente uma linha DB_DRIVER ativa');
    assert.match(ativas[0], /^DB_DRIVER\s*=\s*postgres\s*(#.*)?$/);
});

test('.env.example: DATABASE_URL de exemplo continua comentada (o dev precisa preencher) e nao sobrou rastro do SQLite como opcao', () => {
    const texto = ler('cora-api/.env.example');
    assert.match(texto, /^# DATABASE_URL=postgres(ql)?:\/\//m);
    assert.equal(linhasAtivas(texto).some((l) => /^DATABASE_URL\s*=/.test(l.trim())), false);
    assert.doesNotMatch(texto, /^#?\s*DB_DRIVER=sqlite/m);
    assert.doesNotMatch(texto, /DB_PATH|cora\.sqlite/);
    assert.match(texto, /driver SQLite foi removido/);
});

test('catalogo de configuracao: a descricao do DB_DRIVER diz que so existe postgres e que o SQLite foi removido', () => {
    const texto = ler('cora-api/config/index.js');
    const linha = texto.split('\n').find((l) => l.includes('DB_DRIVER:') && l.includes('descricao'));
    assert.ok(linha, 'entrada DB_DRIVER do catalogo nao encontrada');
    assert.match(linha, /só postgres/);
    assert.match(linha, /SQLite foi removido/);
    assert.doesNotMatch(linha, /\(vazio usa sqlite\)/);
    assert.match(linha, /vazio usa postgres/);
});

test('runbook de cutover: nao manda mais manter DB_DRIVER=sqlite como rollback e explica a recusa do boot', () => {
    const texto = ler('docs/CUTOVER-POSTGRES.md');
    assert.doesNotMatch(texto, /Manter DB_DRIVER=sqlite como rollback/);
    assert.doesNotMatch(texto, /Volta pro SQLite/);
    assert.match(texto, /Nunca definir DB_DRIVER=sqlite no \.env de produção/);
    assert.match(texto, /recusa o boot/);
});

test('roadmap antigo: a estrategia do rollback instantaneo ganha o aviso de que ficou no passado', () => {
    const texto = ler('docs/MIGRACAO-POSTGRES-ROADMAP.md');
    assert.match(texto, /esta estratégia ficou no passado/);
});

test('o codigo assume postgres quando DB_DRIVER falta, em database.js, no validador e no server.js, e o guard de producao segue ativo', () => {
    const banco = ler('cora-api/database.js');
    assert.ok(banco.includes("(Config.texto('DB_DRIVER') || 'postgres').toLowerCase()"));
    assert.ok(!banco.includes("|| 'sqlite'"), 'database.js ainda tem padrao sqlite');
    const validador = ler('cora-api/envValidator.js');
    assert.ok(validador.includes("(process.env.DB_DRIVER || 'postgres').toLowerCase()"));
    assert.ok(!validador.includes("|| 'sqlite'"), 'envValidator.js ainda tem padrao sqlite');
    assert.ok(validador.includes("if (dbDriver === 'sqlite')"), 'o validador precisa recusar o SQLite em qualquer ambiente');
    assert.ok(banco.includes("if (DB_DRIVER !== 'postgres')"), 'database.js precisa recusar qualquer driver que nao seja postgres');
    const servidor = ler('cora-api/server.js');
    assert.ok(servidor.includes("(Config.texto('DB_DRIVER') || 'postgres').toLowerCase() === 'postgres'"));
    assert.ok(!servidor.includes("DB_DRIVER') || 'sqlite'"), 'server.js ainda tem padrao sqlite');
});

test('CI: o job de testes roda a suite inteira no Postgres (o SQLite deixou de ser usado)', () => {
    const ci = ler('.github/workflows/ci.yml');
    const backend = ci.slice(ci.indexOf('  backend:'), ci.indexOf('  frontend:'));
    assert.match(backend, /DB_DRIVER: postgres\n/);
    assert.match(backend, /DATABASE_URL: postgresql:\/\/postgres:ci@localhost:5432\/erp_suite\n/);
    assert.match(backend, /CREATE DATABASE erp_suite/, 'o banco da suite precisa ser criado antes dos testes');
    assert.doesNotMatch(backend, /DB_DRIVER: sqlite/, 'o job de testes nao pede mais o SQLite');
    assert.match(ci, /-e DB_DRIVER=postgres/, 'o smoke continua pedindo postgres');
});
