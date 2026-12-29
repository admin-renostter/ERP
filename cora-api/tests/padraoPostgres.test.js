'use strict';
// Fase 5.10: o padrao entregue a quem monta um ambiente novo e postgres. O codigo ainda cai em sqlite
// quando DB_DRIVER falta (os testes dependem disso), mas o .env.example, o catalogo e o runbook de
// cutover precisam dizer a verdade: producao so Postgres, sem rollback para SQLite.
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

test('.env.example: DATABASE_URL de exemplo continua comentada (o dev precisa preencher) e sqlite fica como opcao comentada', () => {
    const texto = ler('cora-api/.env.example');
    assert.match(texto, /^# DATABASE_URL=postgres(ql)?:\/\//m);
    assert.equal(linhasAtivas(texto).some((l) => /^DATABASE_URL\s*=/.test(l.trim())), false);
    assert.match(texto, /^# DB_DRIVER=sqlite$/m);
    assert.match(texto, /nunca em producao/);
});

test('catalogo de configuracao: a descricao do DB_DRIVER diz que producao so aceita postgres', () => {
    const texto = ler('cora-api/config/index.js');
    const linha = texto.split('\n').find((l) => l.includes('DB_DRIVER:') && l.includes('descricao'));
    assert.ok(linha, 'entrada DB_DRIVER do catalogo nao encontrada');
    assert.match(linha, /Produção só aceita postgres/);
    assert.doesNotMatch(linha, /\(vazio usa sqlite\)/);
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

test('o codigo continua com o padrao sqlite quando DB_DRIVER falta (os testes locais dependem disso) e o guard de producao segue ativo', () => {
    const banco = ler('cora-api/database.js');
    assert.ok(banco.includes("(Config.texto('DB_DRIVER') || 'sqlite').toLowerCase()"));
    const validador = ler('cora-api/envValidator.js');
    assert.ok(validador.includes("if (isProd && dbDriver === 'sqlite')"));
});
