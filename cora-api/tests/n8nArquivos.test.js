// RH Fase 3b — arquivos do n8n: JSON válido, sem credenciais, imagem fixa, só rede interna.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const RAIZ = path.join(__dirname, '..', '..');
const DIR = path.join(RAIZ, 'n8n', 'workflows');

test('fluxos: gerados pelo gerador, JSON válido, ids fixos, assinatura conferida, sem segredos', () => {
    const antes = Object.fromEntries(fs.readdirSync(DIR).map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]));
    execFileSync(process.execPath, [path.join(RAIZ, 'n8n', 'gerar-fluxos.js')], { stdio: 'pipe' });
    for (const [f, txt] of Object.entries(antes)) assert.equal(fs.readFileSync(path.join(DIR, f), 'utf8'), txt, `${f} desatualizado: rode node n8n/gerar-fluxos.js`);
    const caminhos = [];
    for (const f of Object.keys(antes)) {
        const w = JSON.parse(antes[f]);
        assert.match(w.id, /^[A-Za-z0-9]{16}$/);
        assert.ok(w.nodes.every((n) => !('credentials' in n)), 'sem credenciais');
        assert.ok(!/segredo-|[0-9a-f]{64}/.test(antes[f]), 'sem segredo embutido');
        assert.ok(w.nodes.some((n) => n.name === 'Conferir assinatura do ERP'));
        for (const n of w.nodes) {
            if (n.type === 'n8n-nodes-base.webhook') caminhos.push(n.parameters.path);
            if (n.type === 'n8n-nodes-base.httpRequest') assert.equal(n.parameters.url, '={{ $json.url }}');
        }
        for (const de of Object.keys(w.connections)) assert.ok(w.nodes.some((n) => n.name === de), de);
    }
    const Ev = require('../services/rh/eventos');
    assert.deepEqual(caminhos.sort(), Ev.TIPOS.map((t) => 'rh/' + Ev.caminhoDoTipo(t)).sort(), 'um webhook por tipo de evento');
});

test('compose do n8n: versão fixa, porta só local, rede interna, segredos fora do Git', () => {
    const y = fs.readFileSync(path.join(RAIZ, 'docker-compose.n8n.yml'), 'utf8');
    assert.match(y, /image: docker\.n8n\.io\/n8nio\/n8n:\d+\.\d+\.\d+\n/);
    assert.match(y, /"127\.0\.0\.1:5678:5678"/);
    assert.ok(!/^\s*-\s*"?5678:5678/m.test(y));
    assert.match(y, /name: erp-net\n\s+external: true/);
    assert.ok(!/RH_EVENTS_SECRET:\s*\S/.test(y) && !/N8N_ENCRYPTION_KEY:\s*\S/.test(y), 'segredos só no n8n/.env');
    assert.match(fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8'), /^\.env$/m);
});
