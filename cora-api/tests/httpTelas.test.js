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

// Telas ja migradas (5.3 piloto + 5.4 lote 1) e a forma esperada de cada chamada. A lista so cresce.
const MIGRADAS = {
    'rotinas-painel.js': [/Http\.post\(API \+ '\/rotinas\/'/, /Http\.get\(API \+ '\/rotinas'\)/],
    'clientes-whatsapp.js': [/Http\.get\('\/api\/mensagens\/clientes\/'/, /Http\.patch\('\/api\/mensagens\/clientes\/'/],
    'usuarios-2fa.js': [/Http\.get\('\/api\/auth\/2fa\/equipe'\)/, /Http\.post\('\/api\/auth\/2fa\/redefinir\/'/],
    'nps-painel.js': [/Http\.get\('\/api\/nps\/resumo\?dias=90'\)/],
    'sla-chamados.js': [/Http\.get\('\/api\/sla\/resumo\?dias=30'\)/],
    'executivo.js': [/Http\.get\(url\)/],
    'executivo-comercial.js': [/Http\.get\('\/api\/executivo\/comercial'/],
    'sistema.js': [/Http\.requisitar\(metodo \|\| 'GET', url, corpo\)/],
};

test('http telas: as telas migradas usam Http e nao chamam fetch direto', () => {
    for (const [f, formas] of Object.entries(MIGRADAS)) {
        const src = ler('js/pages/' + f);
        assert.ok(USA_HTTP.test(src), f + ' deveria usar Http');
        assert.ok(!/\bfetch\(/.test(src), f + ' ainda chama fetch direto');
        for (const re of formas) assert.match(src, re, f + ' perdeu a chamada ' + re);
        assert.ok(usam.includes(f), f + ' nao aparece entre as telas que usam Http');
    }
});

test('http telas: nenhuma tela migrada le a resposta na mao (o Http ja faz)', () => {
    for (const f of Object.keys(MIGRADAS)) {
        const src = ler('js/pages/' + f);
        assert.ok(!/return r\.json\(\)/.test(src), f + ' ainda le a resposta na mao');
    }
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
    // cada tela migrada e carregada por pelo menos uma pagina (tickets.html carrega duas)
    assert.ok(achou >= Object.keys(MIGRADAS).length, `esperava achar a pagina de cada tela migrada (achei ${achou})`);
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
