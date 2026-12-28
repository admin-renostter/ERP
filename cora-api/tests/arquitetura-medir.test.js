'use strict';
// Trava o contrato do comando de medicao (Fase 0 do plano de melhoria continua).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'arquitetura-medir.js');
const BASE = path.join(__dirname, '..', '..', 'docs', 'arquitetura-baseline.json');

test('--json devolve os indicadores numericos esperados', () => {
  const saida = JSON.parse(execFileSync(process.execPath, [SCRIPT, '--json'], { encoding: 'utf8' }));
  for (const nome of [
    'sqlNasRotas', 'arquivosQueImportamDatabase', 'copiasDoInsertDeAuditoria',
    'servicosQueLeemProcessEnv', 'arquivosQueLeemProcessEnv', 'rotasAcima300Linhas', 'telasComFetchDireto',
  ]) {
    assert.strictEqual(typeof saida.indicadores[nome], 'number', nome);
    assert.ok(saida.indicadores[nome] >= 0, nome);
  }
});

test('a base fixa existe e tem os mesmos indicadores do comando', () => {
  const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
  const agora = JSON.parse(execFileSync(process.execPath, [SCRIPT, '--json'], { encoding: 'utf8' }));
  assert.deepStrictEqual(Object.keys(base.indicadores).sort(), Object.keys(agora.indicadores).sort());
});

test('--verificar sai com codigo 1 quando um indicador passa do teto', () => {
  // Base temporaria com tetos impossiveis de cumprir (-1); a base real nao e tocada.
  const tmp = path.join(require('os').tmpdir(), `arq-base-${process.pid}.json`);
  const apertada = JSON.parse(fs.readFileSync(BASE, 'utf8'));
  for (const k of Object.keys(apertada.indicadores)) apertada.indicadores[k] = -1;
  fs.writeFileSync(tmp, JSON.stringify(apertada));
  try {
    const env = { ...process.env, ARQUITETURA_BASELINE: tmp };
    const r = spawnSync(process.execPath, [SCRIPT, '--verificar'], { encoding: 'utf8', env });
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
});
