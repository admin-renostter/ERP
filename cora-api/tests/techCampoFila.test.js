'use strict';
// Fase 5 (lote 16): a fila offline do modo campo do tecnico (js/pages/tech-campo.js) conversa com o servidor so pelo Http.
// Roda a propria tela num navegador falso (sem rede e sem DOM de verdade) e confere o que acontece com a fila guardada no aparelho.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'pages', 'tech-campo.js'), 'utf8');
const K_FILA = 'rcrm_campo_fila_u1';
const K_AVISOS = 'rcrm_campo_avisos_u1';
const K_CACHE = 'rcrm_campo_cache_u1';

function erroHttp(status, corpo, mensagem) {
    const e = new Error(mensagem || 'erro');
    e.name = 'ErroHttp'; e.status = status; e.corpo = corpo || null;
    return e;
}
function acao(n, extra) { return Object.assign({ uid: 'a' + n, tipo: 'comentario', chamadoId: 'c1', texto: 't' + n, em: '2026-12-30T10:00:00Z' }, extra || {}); }

// Abre a tela com a fila dada; "responder(metodo, url, corpo, n)" devolve o corpo (sucesso) ou lanca um ErroHttp.
async function abrir({ fila = [], online = true, responder }) {
    const store = { [K_FILA]: JSON.stringify(fila) };
    const chamadas = [];
    const els = {};
    const el = (id) => els[id] || (els[id] = { id, textContent: '', className: '', innerHTML: '', hidden: false, value: '', addEventListener() {}, getAttribute() { return null; } });
    const sandbox = {
        document: { getElementById: el, addEventListener() {} },
        window: { crypto: { getRandomValues(a) { for (let i = 0; i < a.length; i++) a[i] = (i * 7 + 1) & 255; return a; } }, scrollTo() {}, addEventListener() {} },
        navigator: { onLine: online },
        location: { href: '', hash: '', search: '' },
        sessionStorage: { getItem: (k) => (k === 'rcrm_session' ? JSON.stringify({ accessToken: 'tok', userId: 'u1' }) : null) },
        localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
        Http: {
            requisitar(metodo, url, corpo, opcoes) {
                chamadas.push({ metodo, url, corpo, opcoes });
                return Promise.resolve().then(() => responder(metodo, url, corpo, chamadas.length));
            },
        },
        console,
    };
    vm.runInNewContext(SRC, sandbox);
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    return {
        chamadas, els, sandbox,
        fila: () => JSON.parse(store[K_FILA] || '[]'),
        filaTexto: () => store[K_FILA],
        avisos: () => JSON.parse(store[K_AVISOS] || '[]'),
        cache: () => JSON.parse(store[K_CACHE] || 'null'),
    };
}

const MEUS = { success: true, data: { geradoEm: '2026-12-30T12:00:00Z', chamados: [{ id: 'c1', numero: 'CH-1', titulo: 'Ar parado', status: 'Em Andamento', comentarios: [] }] } };

test('campo: lote enviado com sucesso esvazia a fila e baixa os chamados de novo', async () => {
    const amb = await abrir({
        fila: [acao(1), acao(2)],
        responder: (metodo, url) => (metodo === 'POST' ? { success: true, data: { resultados: [{ uid: 'a1', ok: true }, { uid: 'a2', ok: true }] } } : MEUS),
    });
    assert.deepEqual(amb.fila(), []);
    const post = amb.chamadas.find((c) => c.metodo === 'POST');
    assert.equal(post.url, '/api/campo/sincronizar');
    assert.equal(JSON.stringify(post.corpo.acoes.map((a) => a.uid)), JSON.stringify(['a1', 'a2']));
    assert.equal(post.opcoes.tempoMs, 120000, 'o lote com fotos tem 2 min antes de desistir');
    const get = amb.chamadas.find((c) => c.metodo === 'GET');
    assert.equal(get.url, '/api/campo/meus');
    assert.equal(get.opcoes.tempoMs, 60000);
    assert.equal(amb.cache().chamados[0].numero, 'CH-1');
    assert.equal(amb.avisos().length, 0);
});

test('campo: sem rede de verdade (status 0 ou tempo esgotado) mantem a fila inteira e nao cria aviso', async () => {
    for (const falha of [erroHttp(0, null, 'Sem conexão com o servidor.'), erroHttp(0, null, 'A chamada demorou demais. Tente de novo.')]) {
        const amb = await abrir({ fila: [acao(1), acao(2)], responder: () => { throw falha; } });
        assert.equal(amb.fila().length, 2, 'a fila continua guardada no aparelho');
        assert.equal(amb.avisos().length, 0);
    }
});

test('campo: servidor recusa o lote (4xx) descarta o lote e avisa o motivo', async () => {
    const amb = await abrir({
        fila: [acao(1)],
        responder: (metodo) => { if (metodo === 'POST') throw erroHttp(400, { success: false, error: 'Lote invalido.' }); return MEUS; },
    });
    assert.deepEqual(amb.fila(), []);
    assert.equal(amb.filaTexto(), '[]', 'a fila guardada no aparelho tambem esvazia (antes o lote recusado voltava no proximo carregamento)');
    assert.ok(amb.avisos().some((a) => a.erro && /servidor recusou o lote: Lote invalido\./.test(a.texto)));
});

test('campo: erro 5xx do servidor mantem a fila e nao avisa recusa', async () => {
    const amb = await abrir({
        fila: [acao(1)],
        responder: (metodo) => { if (metodo === 'POST') throw erroHttp(503, null, 'O servidor teve um problema.'); return MEUS; },
    });
    assert.equal(amb.fila().length, 1);
    assert.ok(!amb.avisos().some((a) => /recusou/.test(a.texto)));
});

test('campo: sessao vencida (401) mantem a fila guardada e avisa para entrar de novo', async () => {
    const amb = await abrir({
        fila: [acao(1)],
        responder: (metodo) => { throw erroHttp(401, { success: false, error: 'Token vencido' }); },
    });
    assert.equal(amb.fila().length, 1);
    assert.ok(amb.avisos().some((a) => a.erro && /sessão expirou/.test(a.texto) && /continuam guardadas/.test(a.texto)));
});

test('campo: resposta 200 com success false conta como recusa (igual a antes)', async () => {
    const amb = await abrir({
        fila: [acao(1)],
        responder: (metodo) => { if (metodo === 'POST') throw erroHttp(200, { success: false, error: 'Falhou.' }); return MEUS; },
    });
    assert.deepEqual(amb.fila(), []);
    assert.ok(amb.avisos().some((a) => /recusou o lote: Falhou\./.test(a.texto)));
});

test('campo: resultado por acao: aceita some, recusa permanente avisa e some, recusa passageira fica na fila', async () => {
    const amb = await abrir({
        fila: [acao(1), acao(2, { tipo: 'status', statusNovo: 'Resolvido' }), acao(3)],
        responder: (metodo) => (metodo === 'POST'
            ? { success: true, data: { resultados: [
                { uid: 'a1', ok: true },
                { uid: 'a2', ok: false, permanente: true, erro: 'Chamado fechado.' },
                { uid: 'a3', ok: false, permanente: false, erro: 'Tente depois.' },
            ] } }
            : MEUS),
    });
    assert.deepEqual(amb.fila().map((a) => a.uid), ['a3']);
    assert.ok(amb.avisos().some((a) => /Ação recusada \(status Resolvido\): Chamado fechado\./.test(a.texto)));
});

test('campo: conflito de status aceito avisa que o chamado ja tinha mudado', async () => {
    const amb = await abrir({
        fila: [acao(1, { tipo: 'status', statusNovo: 'Resolvido' })],
        responder: (metodo) => (metodo === 'POST' ? { success: true, data: { resultados: [{ uid: 'a1', ok: true, conflito: true, statusAtual: 'Cancelado' }] } } : MEUS),
    });
    assert.deepEqual(amb.fila(), []);
    assert.ok(amb.avisos().some((a) => /já tinha mudado para "Cancelado"/.test(a.texto)));
});

test('campo: fila maior que 20 sobe em lotes de 20 ate acabar', async () => {
    const fila = Array.from({ length: 25 }, (_, i) => acao(i + 1));
    const amb = await abrir({
        fila,
        responder: (metodo, url, corpo) => (metodo === 'POST'
            ? { success: true, data: { resultados: corpo.acoes.map((a) => ({ uid: a.uid, ok: true })) } }
            : MEUS),
    });
    const posts = amb.chamadas.filter((c) => c.metodo === 'POST');
    assert.deepEqual(posts.map((p) => p.corpo.acoes.length), [20, 5]);
    assert.deepEqual(amb.fila(), []);
});

test('campo: sem internet nao chama o servidor e a fila fica como esta', async () => {
    const amb = await abrir({ fila: [acao(1)], online: false, responder: () => { throw new Error('nao devia chamar'); } });
    assert.equal(amb.chamadas.length, 0);
    assert.equal(amb.fila().length, 1);
});

test('campo: a tela nao chama fetch direto (so Http) e a pagina carrega http.js antes dela', () => {
    assert.ok(!/\bfetch\(/.test(SRC), 'tech-campo.js ainda chama fetch direto');
    assert.match(SRC, /Http\.requisitar\(metodo, url, corpo \|\| null, \{ tempoMs: tempoMs \|\| 60000 \}\)/);
    assert.match(SRC, /api\('POST', '\/api\/campo\/sincronizar', \{ acoes: lote \}, 120000\)/);
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'tech', 'campo.html'), 'utf8');
    assert.ok(html.indexOf('js/http.js') > 0 && html.indexOf('js/http.js') < html.indexOf('pages/tech-campo.js'));
    assert.match(html, /pages\/tech-campo\.js\?v=\d+/);
});
