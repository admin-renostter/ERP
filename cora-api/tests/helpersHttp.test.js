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
    // lote 20
    'js/approval-banner.js': [
        /if \(typeof Http === 'undefined'\) return null;/, /Http\.get\(buildUrl\('\/api\/approvals\/count'\), \{/, /cabecalhos: \{/,
        /return json && json\.success \? json\.count : null;/,
    ],
    'js/approval-flow.js': [
        /if \(typeof Http === 'undefined'\) return null;/, /Http\.get\(url, \{ cabecalhos: buildHeaders\(\) \}\)/,
        /if \(typeof Http === 'undefined'\) throw new Error\('Camada Http indisponível'\);/, /Http\.post\(`\$\{getApiBase\(\)\}\/api\/approvals`, \{/,
        /\}, \{ cabecalhos: buildHeaders\(\) \}\);/, /!json \|\| !json\.success \|\| !Array\.isArray\(json\.data\)/,
    ],
    'js/cora_integration.js': [
        /Http\.requisitar\(method, `\$\{CORA_API_URL\}\$\{path\}`, body, \{ cabecalhos \}\)/, /error\.code = corpo\.code;/, /error\.errors = corpo\.errors \|\| \[\];/,
        /error\.status === 0/, /Camada Http indisponível \(js\/http\.js não carregado\)/,
    ],
    'js/assinatura-popup.js': [
        /Http\.requisitar\(metodo, '\/api\/assinaturas' \+ caminho, corpo === undefined \? null : corpo\)/, /return j \? j\.data : undefined;/,
        /Http\.baixar\('\/api\/assinaturas\/' \+ encodeURIComponent\(id\) \+ '\/pdf'\)/, /Http\.baixar\('\/api\/assinaturas\/' \+ encodeURIComponent\(id\) \+ '\/contrato'\)/,
        /if \(aba\) aba\.close\(\); throw e;/, /abrirContrato: abrirContrato/,
    ],
    'js/assinatura-aviso.js': [
        /if \(typeof Http === 'undefined'\) return Promise\.resolve\(\[\]\);/, /Http\.get\('\/api\/assinaturas\/pendentes'\)/, /carregarJs\(base \+ 'assinatura-popup\.js\?v=20261230'\)/,
    ],
    // lote 21
    'js/api.js': [
        /Http\.requisitar\('GET', url, null, \{/, /tempoMs: this\.TIMEOUT_MS,/, /semSessao: true,/, /cabecalhos: this\._cabecalhos\(\),/,
        /status = err && err\.status;/, /err\.code === 'TEMPO_ESGOTADO'/, /if \(status < 300 && corpo && corpo\.success\)/,
        /_cabecalhos\(\) \{/, /A consulta demorou demais\. Tente de novo\./,
    ],
    'js/utils.js': [
        /if \(typeof Http === 'undefined'\) return;/, /Http\.get\('\/api\/rh\/vagas\?minhas=1', \{ cabecalhos: auth\.authHeader\(\), semSessao: true \}\)/,
        /Http\.get\(`\/api\/pmoc\/relatorio\/\$\{cId\}`\)/, /if \(!j \|\| !j\.success\) throw new Error\(\(j && j\.error\) \|\| 'Erro desconhecido'\);/,
    ],
    'js/push-tecnico.js': [
        /Http\.requisitar\(metodo, '\/api\/push' \+ caminho, corpo \|\| null\)/, /return j \? j\.data : undefined;/,
        /e && e\.corpo && e\.corpo\.error\) \|\| 'Falha ao falar com o servidor\.'/, /if \(typeof Http === 'undefined'\) return Promise\.reject/,
    ],
};
// carregado por outro script (js/ia-menu.js), nao por tag nas paginas
const SEM_TAG = new Set(['js/assinatura-aviso.js']);
// versao da tag (?v=) que as paginas devem usar; quem mudou depois do lote usa a sua (o navegador nao pode servir o arquivo velho)
const VERSAO_DA_TAG = { 'js/chamados-api.js': '20261231' };
// passam o token na mao de proposito: a tela trata a sessao vencida (semSessao), entao o Http nao leva ao login
const COM_TOKEN_EXPLICITO = new Set(['js/api.js', 'js/utils.js']);

for (const [rel, travas] of Object.entries(MIGRADOS)) {
    test(`${rel}: sem fetch direto, tudo pelo Http`, () => {
        const src = ler(rel);
        assert.ok(!/\bfetch\s*\(/.test(src), `${rel} ainda chama fetch direto`);
        if (!COM_TOKEN_EXPLICITO.has(rel)) assert.ok(!/authHeader/.test(src), `${rel} ainda monta o token a mao (o Http leva o token da sessao)`);
        for (const re of travas) assert.ok(re.test(src), `${rel} perdeu: ${re}`);
    });

    test(`${rel}: toda pagina que carrega o helper carrega o js/http.js`, { skip: SEM_TAG.has(rel) && 'carregado pelo js/ia-menu.js' }, () => {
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
            const v = VERSAO_DA_TAG[rel] || '20261230';
            assert.ok(new RegExp('js/' + nome.replace('.', '\\.') + '\\?v=' + v + '"').test(html), `${path.relative(RAIZ, p)}: a tag de ${nome} precisa de ?v=${v} (cache do navegador)`);
        }
    });
}

// js/assinatura-aviso.js entra nas paginas pelo js/ia-menu.js: o menu injeta o script com ?v e toda pagina com o menu tem o Http
test('js/ia-menu.js injeta o assinatura-aviso.js com ?v=20261230', () => {
    assert.ok(/\+ 'assinatura-aviso\.js\?v=20261230';/.test(ler('js/ia-menu.js')), 'ia-menu.js perdeu o ?v=20261230 do aviso de assinatura');
});

test('toda pagina que carrega o js/ia-menu.js carrega tambem o js/http.js (o aviso de assinatura depende dele)', () => {
    const pastas = ['.', 'admin', 'tech', 'tecnico', 'portal', 'client'];
    const comMenu = [];
    for (const pasta of pastas) {
        const dir = path.join(RAIZ, pasta);
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) {
            if (!f.endsWith('.html')) continue;
            const html = fs.readFileSync(path.join(dir, f), 'utf8');
            if (/js\/ia-menu\.js/.test(html)) comMenu.push([path.join(pasta, f), html]);
        }
    }
    assert.ok(comMenu.length >= 1, 'nenhuma pagina carrega o ia-menu.js');
    for (const [rel, html] of comMenu) assert.ok(/js\/http\.js/.test(html), `${rel} carrega o ia-menu.js mas nao o js/http.js`);
});