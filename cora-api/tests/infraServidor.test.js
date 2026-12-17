'use strict';
// Protege infra/servidor: scripts com sintaxe valida e nenhum segredo colado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DIR = path.join(__dirname, '..', '..', 'infra', 'servidor');
const arquivos = [];
(function varrer(d) {
  for (const n of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, n.name);
    if (n.isDirectory()) varrer(p); else arquivos.push(p);
  }
})(DIR);

test('infra/servidor: scripts shell e python com sintaxe valida', () => {
  const scripts = arquivos.filter((f) => !/\.(md)$/.test(f) && !f.includes(`${path.sep}cron.d${path.sep}`));
  assert.ok(scripts.length >= 8, 'esperava os scripts do servidor');
  for (const f of scripts) {
    const primeira = fs.readFileSync(f, 'utf8').split('\n')[0];
    const r = /python/.test(primeira)
      ? spawnSync('python3', ['-c', 'import ast,sys;ast.parse(open(sys.argv[1]).read())', f], { encoding: 'utf8' })
      : spawnSync('bash', ['-n', f], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `${path.basename(f)}: ${r.stderr}`);
  }
});

test('infra/servidor: nenhuma chave ou token gravado nos arquivos', () => {
  const padroes = [/sk-ant-[A-Za-z0-9_-]{20,}/, /dsk_[A-Za-z0-9]{20,}/, /AKIA[0-9A-Z]{16}/, /Bearer\s+[A-Za-z0-9._-]{30,}/];
  for (const f of arquivos) {
    const txt = fs.readFileSync(f, 'utf8');
    for (const p of padroes) assert.ok(!p.test(txt), `${path.basename(f)} parece conter um segredo (${p})`);
  }
});

test('infra/servidor: cada cron aponta para um script que existe aqui', () => {
  for (const c of arquivos.filter((f) => f.includes(`${path.sep}cron.d${path.sep}`))) {
    const alvos = fs.readFileSync(c, 'utf8').match(/\/usr\/local\/sbin\/[\w.-]+/g) || [];
    for (const a of alvos) assert.ok(fs.existsSync(path.join(DIR, path.basename(a))), `${path.basename(c)} usa ${a}, que nao esta em infra/servidor`);
  }
});
