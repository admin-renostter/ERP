'use strict';
// Fase 5 (lote 19): os helpers compartilhados do navegador falam com a API so pelo Http (js/http.js), nunca por fetch direto.
// Aqui fica a trava: sem fetch no helper, o Http de onde ele precisa e toda pagina que carrega o helper carrega tambem o js/http.js
// (o helper chama o Http na hora do uso, entao a ordem das tags nao importa, mas a presenca sim).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

// helper -> o que tem que continuar valendo no arquivo
const MIGRADOS = {
    'js/chamados-api.js': [
        /root\.Http\.get\(url\)/, /root\.Http\.post\(url, corpo\)/,
        /function recusa\(e, mensagemPadrao, comStatusAtual\)/, /var st = e && e\.status;/, /\[400, 403, 409\]\.indexOf\(st\) >= 0 && j\.code/,
        /var j = \(e && e\.corpo\) \|\| \{\};/, /return \{ ok: false, bloqueado: false, motivo: 'HTTP ' \+ st \};/, /motivo: 'sem conexão'/,
        /if \(e && e\.status\) delete cache\[String\(id\)\];/,
    ],
    'js/reagendamento-ui.js': [
        /cabecalhos: proprio, semSessao: true/, /root\.Http\.get\(url, op\)/, /root\.Http\.post\(url, corpo === undefined \? \{\} : corpo, op\)/,
        /st >= 400 && st < 500 && st !== 401 && j\.error/, /motivo: st === 401 \? 'sem sessão' : 'HTTP ' \+ st/, /apiStaff: apiStaff/,
    ],
};

for (const [rel, travas] of Object.entries(MIGRADOS)) {
    test(`${rel}: sem fetch direto, tudo pelo Http`, () => {
        const src = ler(rel);
        assert.ok(!/\bfetch\s*\(/.test(src), `${rel} ainda chama fetch direto`);
        assert.ok(!/authHeader/.test(src), `${rel} ainda monta o token a mao (o Http leva o token da sessao)`);
        for (const re of travas) assert.ok(re.test(src), `${rel} perdeu: ${re}`);
    });

    test(`${rel}: toda pagina que carrega o helper carrega o js/http.js`, () => {
        const nome = path.basename(rel);
        const pastas = ['.', 'admin', 'tech', 'tecnico', 'portal', 'client'];
        const paginas = [];
        for (const pasta of pastas) {
            const dir = path.join(RAIZ, pasta);
            if (!fs.existsSync(dir)) continue;
            for (const f of fs.readdirSync(dir)) if (f.endsWith('.html')) paginas.push(path.join(dir, f));
        }
        const comHelper = paginas.filter((p) => new RegExp('js/' + nome.replace('.', '\\.')).test(fs.readFileSync(p, 'utf8')));
        assert.ok(comHelper.length >= 1, `nenhuma pagina carrega ${nome}`);
        for (const p of comHelper) {
            const html = fs.readFileSync(p, 'utf8');
            assert.ok(/js\/http\.js/.test(html), `${path.relative(RAIZ, p)} carrega ${nome} mas nao js/http.js`);
            assert.ok(new RegExp('js/' + nome.replace('.', '\\.') + '\\?v=20261230"').test(html), `${path.relative(RAIZ, p)}: a tag de ${nome} precisa de ?v=20261230 (cache do navegador)`);
        }
    });
}
