'use strict';
// Fase 5.6: agenda do tecnico e fila offline passam a usar a camada unica Http (js/http.js).
// Roda js/offline-tecnico.js e js/pages/tech-agenda.js de verdade, num ambiente de navegador falso.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.resolve(__dirname, '..', '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));

function erroHttp(status, corpo, msg) {
    const e = new Error(msg || (corpo && corpo.error) || 'erro');
    e.status = status; e.corpo = corpo || null; e.code = status === 401 ? 'SESSAO' : status === 0 ? 'FALHA_REDE' : 'ERRO';
    return e;
}

function memoria() {
    const m = {};
    return { m, getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } };
}

// ---------- fila offline ----------
function ambienteFila({ online = true, http } = {}) {
    const ls = memoria();
    const eventos = [];
    const sb = {
        localStorage: ls,
        navigator: { onLine: online },
        location: { pathname: '/crm/tech/agenda.html' },
        CustomEvent: class { constructor(tipo, init) { this.type = tipo; this.detail = init && init.detail; } },
        setTimeout: () => 0,
        Object, JSON, Promise, Date, Array,
        Http: { requisitar: http },
    };
    sb.window = sb;
    sb.addEventListener = () => {};
    sb.dispatchEvent = (ev) => { eventos.push(ev); return true; };
    vm.runInNewContext(ler('js/offline-tecnico.js'), sb);
    return { sb, ls, eventos, fila: () => JSON.parse(ls.m.rcrm_fila_offline || '[]') };
}

test('fila offline: online e com sucesso devolve o dado e nao guarda nada', async () => {
    const chamadas = [];
    const a = ambienteFila({ http: async (met, url, corpo) => { chamadas.push([met, url, corpo]); return { success: true, data: { id: 7 } }; } });
    const r = await a.sb.filaOffline.enviar('/api/agenda/7/checkin', 'POST', {});
    assert.equal(JSON.stringify(r), '{"id":7}');
    assert.equal(chamadas[0][0], 'POST');
    assert.equal(chamadas[0][1], '/api/agenda/7/checkin');
    assert.ok(chamadas[0][2].em, 'a acao leva o horario real (em)');
    assert.equal(a.fila().length, 0);
});

test('fila offline: sem internet guarda na fila e nem chama o servidor', async () => {
    let chamou = 0;
    const a = ambienteFila({ online: false, http: async () => { chamou++; return {}; } });
    const r = await a.sb.filaOffline.enviar('/api/agenda/7/checkin', 'POST', {});
    assert.equal(JSON.stringify(r), '{"offline":true}');
    assert.equal(chamou, 0);
    assert.equal(a.fila().length, 1);
    assert.equal(a.sb.filaOffline.pendentes(), 1);
});

for (const [nome, status] of [['falha de rede', 0], ['erro 503 do servidor', 503], ['sessao vencida (401)', 401]]) {
    test(`fila offline: ${nome} guarda a acao para tentar de novo`, async () => {
        const a = ambienteFila({ http: async () => { throw erroHttp(status, null, 'falhou'); } });
        const r = await a.sb.filaOffline.enviar('/api/agenda/7/checkout', 'POST', {});
        assert.equal(JSON.stringify(r), '{"offline":true}');
        assert.equal(a.fila().length, 1);
        assert.equal(a.eventos.at(-1).detail.pendentes, 1);
    });
}

test('fila offline: recusa do servidor (4xx) vira erro com a mensagem e nao fica na fila', async () => {
    const a = ambienteFila({ http: async () => { throw erroHttp(409, { success: false, error: 'Check-in já feito' }); } });
    await assert.rejects(a.sb.filaOffline.enviar('/api/agenda/7/checkin', 'POST', {}), /Check-in já feito/);
    assert.equal(a.fila().length, 0);
});

test('fila offline: a mensagem do corpo do servidor vence a mensagem generica do erro', async () => {
    const a = ambienteFila({ http: async () => { throw erroHttp(422, { success: false, error: 'Horário fora do bloco' }, 'Erro generico'); } });
    await assert.rejects(a.sb.filaOffline.enviar('/api/agenda/7/checkout', 'POST', {}), (e) => e.message === 'Horário fora do bloco');
});

test('fila offline: resposta 200 com success:false tambem e recusa, nao fila', async () => {
    const a = ambienteFila({ http: async () => { throw erroHttp(200, { success: false, error: 'Bloco não é seu' }); } });
    await assert.rejects(a.sb.filaOffline.enviar('/api/agenda/7/checkin', 'POST', {}), /Bloco não é seu/);
    assert.equal(a.fila().length, 0);
});

test('fila offline: esvaziar descarta o que o servidor recusou e mantem rede, 5xx e 401', async () => {
    const respostas = { '/a': () => ({ success: true }), '/b': () => { throw erroHttp(409, { error: 'ja feito' }); }, '/c': () => { throw erroHttp(503, null); }, '/d': () => { throw erroHttp(401, null); }, '/e': () => { throw erroHttp(0, null); } };
    const a = ambienteFila({ http: async (met, url) => respostas[url]() });
    a.ls.setItem('rcrm_fila_offline', JSON.stringify(['/a', '/b', '/c', '/d', '/e'].map((u) => ({ url: u, metodo: 'POST', corpo: { em: 'x' }, criado: 1 }))));
    await a.sb.filaOffline.esvaziar();
    assert.deepEqual(a.fila().map((i) => i.url), ['/c', '/d', '/e']);
});

test('fila offline: esvaziar sem internet nao mexe na fila', async () => {
    let chamou = 0;
    const a = ambienteFila({ online: false, http: async () => { chamou++; return {}; } });
    a.ls.setItem('rcrm_fila_offline', JSON.stringify([{ url: '/a', metodo: 'POST', corpo: {}, criado: 1 }]));
    await a.sb.filaOffline.esvaziar();
    assert.equal(chamou, 0);
    assert.equal(a.fila().length, 1);
});

test('fila offline: nao usa fetch direto', () => {
    assert.ok(!/\bfetch\(/.test(ler('js/offline-tecnico.js')));
});

// ---------- agenda ----------
function ambienteAgenda({ http, cache }) {
    const els = {};
    const el = (id) => (els[id] = els[id] || { id, hidden: undefined, innerHTML: '', className: '', textContent: '' });
    const ss = memoria(); ss.setItem('rcrm_session', JSON.stringify({ accessToken: 'tok' }));
    const ls = memoria(); if (cache) ls.setItem('rcrm_minha_agenda', JSON.stringify(cache));
    const sb = {
        document: { getElementById: el, addEventListener: () => {} },
        sessionStorage: ss, localStorage: ls,
        location: { href: '' }, navigator: { onLine: true },
        Http: { get: http },
        Date, JSON, Object, String, Array, Promise, encodeURIComponent, setTimeout: () => 0,
    };
    sb.window = sb;
    sb.addEventListener = () => {};
    vm.runInNewContext(ler('js/pages/tech-agenda.js'), sb);
    return { els, ls };
}

const amanha = new Date(Date.now() + 3600e3);
const bloco = { id: '1', inicio: amanha.toISOString(), fim: new Date(amanha.getTime() + 3600e3).toISOString(), titulo: 'Visita de teste', status: 'agendado', tipo: 'visita' };

test('agenda: com internet mostra a agenda, guarda copia e esconde o aviso offline', async () => {
    const a = ambienteAgenda({ http: async (url) => { assert.equal(url, '/api/agenda/minha'); return { success: true, data: { blocos: [bloco] } }; } });
    await tick(); await tick();
    assert.match(a.els.maLista.innerHTML, /Visita de teste/);
    assert.equal(a.els.maOff.hidden, true);
    assert.ok(JSON.parse(a.ls.m.rcrm_minha_agenda).blocos.length === 1);
});

for (const [nome, status] of [['sem rede', 0], ['servidor fora (503)', 503]]) {
    test(`agenda: ${nome} abre a ultima agenda guardada e avisa que esta offline`, async () => {
        const a = ambienteAgenda({ http: async () => { throw erroHttp(status, null); }, cache: { blocos: [bloco] } });
        await tick(); await tick();
        assert.match(a.els.maLista.innerHTML, /Visita de teste/);
        assert.equal(a.els.maOff.hidden, false);
    });
}

test('agenda: sem rede e sem copia guardada pede para abrir uma vez com internet', async () => {
    const a = ambienteAgenda({ http: async () => { throw erroHttp(0, null); } });
    await tick(); await tick();
    assert.match(a.els.maLista.innerHTML, /Sem internet e sem agenda guardada/);
});

test('agenda: sessao vencida (401) nao mostra agenda velha (o Http leva ao login)', async () => {
    const a = ambienteAgenda({ http: async () => { throw erroHttp(401, null); }, cache: { blocos: [bloco] } });
    await tick(); await tick();
    assert.ok(!a.els.maLista || a.els.maLista.innerHTML === '', 'nao mostra agenda');
    assert.ok(!a.els.maOff || a.els.maOff.hidden !== false, 'nao liga o aviso offline');
});

// ---------- arquivos ----------
test('agenda: a tela nao chama fetch direto e usa a rota da agenda pelo Http', () => {
    const src = ler('js/pages/tech-agenda.js');
    assert.ok(!/\bfetch\(/.test(src));
    assert.match(src, /Http\.get\('\/api\/agenda\/minha'\)/);
    assert.match(src, /code === 'SESSAO'/);
});

test('paginas do tecnico: http.js vem depois de auth.js/api-auth.js e antes de offline-tecnico.js, uma vez', () => {
    const dir = path.join(RAIZ, 'tech');
    let achou = 0;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.html'))) {
        const html = fs.readFileSync(path.join(dir, f), 'utf8');
        if (!html.includes('js/offline-tecnico.js')) continue;
        achou++;
        assert.equal(html.split('js/http.js').length - 1, 1, f + ' deve carregar js/http.js uma vez');
        const iHttp = html.indexOf('js/http.js');
        assert.ok(iHttp < html.indexOf('js/offline-tecnico.js'), f + ': http.js antes de offline-tecnico.js');
        for (const antes of ['js/auth.js', 'js/api-auth.js']) {
            const i = html.indexOf(antes);
            if (i >= 0) assert.ok(i < iHttp, `${f}: http.js depois de ${antes}`);
        }
    }
    assert.ok(achou >= 7, 'esperava 7 paginas com a fila offline (achei ' + achou + ')');
});

test('service worker: http.js entra no cache para a agenda abrir sem internet e a versao subiu', () => {
    const sw = ler('sw-tecnico.js');
    assert.match(sw, /BASICOS = \[[^\]]*'js\/http\.js'/);
    assert.ok(!/VERSAO = 'tecnico-v7'/.test(sw), 'a versao do cache precisa mudar para o novo http.js entrar');
});
