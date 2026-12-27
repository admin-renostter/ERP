'use strict';
// Lint de arquitetura das rotas (Fase 0.3): avisa sobre violacao NOVA, nunca pune o legado congelado
// e nao falha a CI enquanto estiver em modo aviso.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'arquitetura-lint.js');
const LIMPA = "const express = require('express');\nmodule.exports = express.Router();\n";
const COM_DB = "const { dbGet } = require('../database');\nmodule.exports = {};\n";
const COM_AUDITORIA = "db.run(\"INSERT INTO logs_auditoria (acao) VALUES ('x')\");\n";

// Monta <tmp>/cora-api/routes/*.js (mesma estrutura do repositorio) e a lista do legado.
function cenario(rotas, legado, env = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'arq-lint-'));
  const dir = path.join(raiz, 'cora-api', 'routes');
  fs.mkdirSync(path.join(dir, 'legado'), { recursive: true });
  for (const [nome, texto] of Object.entries(rotas)) fs.writeFileSync(path.join(dir, nome), texto);
  const arq = path.join(raiz, 'docs', 'arquitetura-lint-legado.json');
  if (legado) {
    fs.mkdirSync(path.dirname(arq), { recursive: true });
    fs.writeFileSync(arq, JSON.stringify({ arquivos: legado }));
  }
  const rodar = (...extra) => {
    const r = spawnSync(process.execPath, [SCRIPT, `--rotas=${dir}`, `--legado=${arq}`, ...extra], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_ACTIONS: '', ...env },
    });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return { rodar, arq };
}

test('lint: rota nova limpa nao gera aviso', () => {
  const { rodar } = cenario({ 'nova.js': LIMPA }, {});
  const r = rodar();
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.out, /AVISO/);
  assert.match(r.out, /violacoes novas:\s+0/);
});

test('lint: rota nova que importa database.js e avisada, mas em modo aviso nao falha', () => {
  const { rodar } = cenario({ 'nova.js': COM_DB }, {});
  const r = rodar();
  assert.equal(r.code, 0);
  assert.match(r.out, /AVISO cora-api\/routes\/nova\.js \[importa-database\]/);
});

test('lint: --estrito falha com violacao nova', () => {
  const { rodar } = cenario({ 'nova.js': COM_DB }, {});
  assert.equal(rodar('--estrito').code, 1);
});

test('lint: copia do INSERT de auditoria em rota nova e avisada, inclusive em subpasta', () => {
  const { rodar } = cenario({ 'legado/outra.js': COM_AUDITORIA }, {});
  const r = rodar();
  assert.match(r.out, /AVISO cora-api\/routes\/legado\/outra\.js \[insert-auditoria\]/);
});

test('lint: o legado congelado nao e punido, nem em modo estrito', () => {
  const { rodar } = cenario({ 'antiga.js': COM_DB }, { 'cora-api/routes/antiga.js': ['importa-database'] });
  const r = rodar('--estrito');
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.out, /AVISO/);
  assert.match(r.out, /legado congelado:\s+1 violacoes em 1 arquivos/);
});

test('lint: rota antiga que ganha uma violacao que nao tinha e avisada', () => {
  const { rodar } = cenario({ 'antiga.js': COM_DB + COM_AUDITORIA }, { 'cora-api/routes/antiga.js': ['importa-database'] });
  const r = rodar();
  assert.match(r.out, /AVISO cora-api\/routes\/antiga\.js \[insert-auditoria\]/);
  assert.doesNotMatch(r.out, /antiga\.js \[importa-database\]/);
});

test('lint: na CI a violacao vira anotacao ::warning do GitHub', () => {
  const { rodar } = cenario({ 'nova.js': COM_DB }, {}, { GITHUB_ACTIONS: 'true' });
  const r = rodar();
  assert.equal(r.code, 0);
  assert.match(r.out, /^::warning file=cora-api\/routes\/nova\.js,title=Arquitetura \(importa-database\)::/m);
});

test('lint: o que foi corrigido e apontado e --atualizar tira da lista sem nunca acrescentar', () => {
  const { rodar, arq } = cenario(
    { 'corrigida.js': LIMPA, 'ainda.js': COM_DB, 'nova.js': COM_DB },
    { 'cora-api/routes/corrigida.js': ['importa-database'], 'cora-api/routes/ainda.js': ['importa-database'] },
  );
  const antes = rodar();
  assert.match(antes.out, /Ja corrigidas, podem sair da lista \(cora-api\/routes\/corrigida\.js \[importa-database\]\)/);

  rodar('--atualizar');
  const lista = JSON.parse(fs.readFileSync(arq, 'utf8')).arquivos;
  assert.deepEqual(lista, { 'cora-api/routes/ainda.js': ['importa-database'] });
  // nova.js violava, mas nao estava na lista: a catraca nao a perdoa.
  assert.match(rodar().out, /AVISO cora-api\/routes\/nova\.js/);
});

test('lint: sem lista do legado, so orienta a congelar (nao quebra)', () => {
  const { rodar } = cenario({ 'nova.js': COM_DB }, null);
  const r = rodar();
  assert.equal(r.code, 0);
  assert.match(r.out, /Sem lista do legado ainda/);
});

test('lint: a lista do repositorio existe, e valida e so cita regras conhecidas', () => {
  const arq = path.join(__dirname, '..', '..', 'docs', 'arquitetura-lint-legado.json');
  const lista = JSON.parse(fs.readFileSync(arq, 'utf8'));
  assert.ok(lista.arquivos && typeof lista.arquivos === 'object');
  for (const [arquivo, regras] of Object.entries(lista.arquivos)) {
    assert.match(arquivo, /^cora-api\/routes\/.+\.js$/, arquivo);
    assert.ok(regras.length > 0, arquivo);
    for (const r of regras) assert.ok(['importa-database', 'insert-auditoria'].includes(r), `${arquivo}: ${r}`);
  }
});
