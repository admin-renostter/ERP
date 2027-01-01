'use strict';
// Fase 5: o front fala com o servidor pela camada unica (js/http.js). Esta trava lista os UNICOS lugares que ainda chamam
// fetch() direto e por que cada um fica de fora. Um fetch novo em qualquer tela ou script quebra o teste: ou vira Http.*,
// ou entra aqui com a justificativa.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..', '..');

// arquivo (relativo a raiz, com /) -> quantos fetch( ele tem e o motivo de nao usar o Http
const PERMITIDOS = {
    'js/http.js': { n: 2, motivo: 'e a propria camada: o fetch do navegador (root.fetch) e a renovacao da sessao com o refresh token' },
    'js/auth.js': {
        n: 3,
        motivo: 'login, troca de senha do primeiro acesso e logout rodam antes/fora da sessao: um 401 de senha errada nao pode redirecionar para o login, '
            + 'a troca usa um token temporario e o logout revoga o token sem bloquear a saida',
    },
    'nginx/conf.d/paginas/atualizando.html': { n: 1, motivo: 'pagina estatica de manutencao: confere /api/v1/health e precisa funcionar com o app fora do ar' },
    'sw-tecnico.js': { n: 1, motivo: 'service worker do app do tecnico (offline): roda fora da pagina, sem window nem sessionStorage, entao nao existe Http nele' },
    'tecnico/service-worker.js': { n: 3, motivo: 'service worker do tecnico (cache e fila de envio): roda fora da pagina, sem window nem sessionStorage, entao nao existe Http nele' },
    'worker-reset/worker.js': { n: 2, motivo: 'Cloudflare Worker (servidor, nao e tela): o metodo fetch(request, env) do worker e a chamada a API de e-mail' },
    'arquivos-seguranca-erp/change-password.js': { n: 1, motivo: 'copia de trabalho do primeiro acesso (22/10), nao e carregada por nenhuma pagina; a tela real usa js/auth.js' },
};

const PASTAS_IGNORADAS = new Set(['node_modules', 'BACKUPS', 'playwright-report', '.git', 'cora-api', 'app-tecnico', 'docs', 'renostter-erp', 'tests-e2e']);

function arquivos(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
            if (PASTAS_IGNORADAS.has(e.name)) continue;
            arquivos(path.join(dir, e.name), out);
        } else if (/\.(js|html)$/.test(e.name)) {
            out.push(path.join(dir, e.name));
        }
    }
    return out;
}

// conta fetch( em linhas de codigo (ignora comentarios de linha e de bloco)
function contarFetch(texto) {
    let n = 0;
    let emBloco = false;
    for (const linha of texto.split(/\r?\n/)) {
        const t = linha.trim();
        if (emBloco) { if (t.includes('*/')) emBloco = false; continue; }
        if (t.startsWith('/*')) { if (!t.includes('*/')) emBloco = true; continue; }
        if (t.startsWith('//') || t.startsWith('*') || t.startsWith('<!--')) continue;
        n += (t.match(/\bfetch\(/g) || []).length;
    }
    return n;
}

test('front: so os arquivos da lista chamam fetch() direto, cada um com a quantidade esperada', () => {
    const achados = {};
    for (const f of arquivos(RAIZ)) {
        const n = contarFetch(fs.readFileSync(f, 'utf8'));
        if (n > 0) achados[path.relative(RAIZ, f).split(path.sep).join('/')] = n;
    }
    const esperado = Object.fromEntries(Object.entries(PERMITIDOS).map(([k, v]) => [k, v.n]));
    assert.deepEqual(achados, esperado, 'fetch() direto fora da lista: use Http.get/post/put/patch/del (js/http.js) ou justifique em PERMITIDOS');
});

test('front: nenhuma tela de js/pages chama fetch() direto', () => {
    const dir = path.join(RAIZ, 'js', 'pages');
    const telas = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
    assert.ok(telas.length >= 100, 'esperava achar as telas em js/pages (achei ' + telas.length + ')');
    for (const f of telas) assert.equal(contarFetch(fs.readFileSync(path.join(dir, f), 'utf8')), 0, f + ' chama fetch() direto');
});

test('front: cada excecao da lista tem motivo e o arquivo existe', () => {
    for (const [f, v] of Object.entries(PERMITIDOS)) {
        assert.ok(fs.existsSync(path.join(RAIZ, f)), f + ' saiu do repositorio: tire da lista');
        assert.ok(v.motivo && v.motivo.length > 20, f + ' sem motivo');
    }
});

test('front: a copia de trabalho do primeiro acesso nao e carregada por nenhuma pagina', () => {
    for (const f of arquivos(RAIZ).filter((x) => x.endsWith('.html') && !x.split(path.sep).includes('arquivos-seguranca-erp'))) {
        assert.ok(!/arquivos-seguranca-erp|change-password\.js/.test(fs.readFileSync(f, 'utf8')), path.relative(RAIZ, f) + ' carrega a copia de trabalho de seguranca');
    }
});

test('front: o contador ignora comentarios e conta chamadas de verdade', () => {
    assert.equal(contarFetch('// fetch(x)\n/* fetch(y)\n fetch(z) */\n * fetch(w)\nconst a = await fetch(u);\nx.fetch(v)'), 2);
    assert.equal(contarFetch('fetchData(x); prefetch(y); const fetchy = 1;'), 0);
});
