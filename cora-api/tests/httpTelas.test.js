'use strict';
// Fase 5.3: telas que ja usam a camada unica (js/http.js). A trava vale para as migradas daqui em diante:
// se uma tela chama Http.*, todo HTML que a carrega precisa carregar js/http.js antes dela.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..', '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const USA_HTTP = /\bHttp\.(get|post|put|patch|del|requisitar)\(/;

const telas = fs.readdirSync(path.join(RAIZ, 'js', 'pages')).filter((f) => f.endsWith('.js'));
const usam = telas.filter((f) => USA_HTTP.test(ler('js/pages/' + f)));

function paginas() {
    const out = [];
    for (const d of ['admin', 'tech', 'tecnico', 'portal', 'client']) {
        const dir = path.join(RAIZ, d);
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) if (f.endsWith('.html')) out.push(d + '/' + f);
    }
    return out;
}

test('http telas: as telas piloto da 5.3 usam Http e nao chamam fetch direto', () => {
    for (const f of ['rotinas-painel.js', 'clientes-whatsapp.js']) {
        const src = ler('js/pages/' + f);
        assert.ok(USA_HTTP.test(src), f + ' deveria usar Http');
        assert.ok(!/\bfetch\(/.test(src), f + ' ainda chama fetch direto');
    }
    assert.ok(usam.includes('rotinas-painel.js') && usam.includes('clientes-whatsapp.js'));
});

test('http telas: todo HTML que carrega uma tela com Http carrega js/http.js antes dela', () => {
    let achou = 0;
    for (const pg of paginas()) {
        const html = ler(pg);
        for (const tela of usam) {
            const iTela = html.indexOf('js/pages/' + tela);
            if (iTela < 0) continue;
            achou++;
            const iHttp = html.indexOf('js/http.js');
            assert.ok(iHttp >= 0 && iHttp < iTela, `${pg} carrega ${tela} sem carregar js/http.js antes`);
        }
    }
    assert.ok(achou >= 2, 'esperava achar as paginas das telas piloto (auditoria e clients)');
});

test('http telas: http.js vem depois de auth.js (usa auth.authHeader) e e carregado uma vez por pagina', () => {
    for (const pg of paginas()) {
        const html = ler(pg);
        const n = html.split('js/http.js').length - 1;
        if (n === 0) continue;
        assert.equal(n, 1, pg + ' carrega js/http.js mais de uma vez');
        assert.ok(html.indexOf('js/auth.js') >= 0 && html.indexOf('js/auth.js') < html.indexOf('js/http.js'), pg + ': http.js deve vir depois de auth.js');
    }
});

test('http telas: o medidor de arquitetura conta as telas que usam Http', () => {
    const medir = ler('cora-api/scripts/arquitetura-medir.js');
    assert.match(medir, /telasQueUsamHttp:\s*telas\.filter/);
});
