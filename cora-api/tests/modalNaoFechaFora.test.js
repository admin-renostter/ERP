'use strict';
// Janela pop-up (modal) so fecha em Cancelar/X ou Esc. Clicar fora dela nao fecha, para ninguem perder o que digitou.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const PASTAS = ['js', 'admin', 'tech', 'tecnico', 'portal', 'client', '.'];
function arquivos() {
    const achados = [];
    const varrer = (dir, fundo) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) { if (fundo && !/^(node_modules|BACKUPS)$/.test(e.name)) varrer(p, true); }
            else if (/\.(js|html)$/.test(e.name)) achados.push(p);
        }
    };
    for (const d of PASTAS) { const p = path.join(RAIZ, d); if (fs.existsSync(p)) varrer(p, d !== '.'); }
    return achados;
}

test('nenhuma tela do front fecha janela pop-up ao clicar no fundo', () => {
    const ruins = [];
    const PADROES = [
        /classList\.contains\(\s*['"]modal-overlay['"]\s*\)/,
        /\.modal-overlay['"]\)\.forEach\([^)]*addEventListener\(\s*['"]click['"]/,
        /overlay\.addEventListener\(\s*['"]click['"][^\n]*e\.target\s*===?\s*overlay/,
        /modal-overlay[^>]*\sdata-on-click=/,
        /modal-overlay[^>]*\sonclick=/,
    ];
    for (const f of arquivos()) {
        const src = fs.readFileSync(f, 'utf8');
        for (const re of PADROES) if (re.test(src)) ruins.push(path.relative(RAIZ, f) + ' :: ' + re);
    }
    assert.deepEqual(ruins, []);
});

test('utils.js: Esc continua fechando e nao ha ouvinte de clique no fundo', () => {
    const src = fs.readFileSync(path.join(RAIZ, 'js', 'utils.js'), 'utf8');
    assert.match(src, /e\.key === 'Escape'/);
    const ini = src.indexOf('Modal helpers');
    const fim = src.indexOf('/* ───', ini + 20);
    const trecho = src.slice(ini, fim < 0 ? undefined : fim);
    assert.ok(trecho.includes('openModal') && trecho.includes('closeModal'), 'trecho dos helpers de modal achado');
    assert.doesNotMatch(trecho, /addEventListener\(\s*'click'/);
});
