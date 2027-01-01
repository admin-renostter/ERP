/**
 * js/http.js — camada unica de chamadas a API do sistema (Fase 5.3 do plano de melhoria continua).
 *
 * Antes, cada tela fazia o seu proprio fetch: 74 arquivos, 143 chamadas, so 13 tratavam sessao vencida (401) e 18 nunca
 * olhavam se a resposta deu certo. Quem tinha token vencido via tela vazia ou botao "que nao faz nada".
 *
 * O que esta camada faz, igual para todas as telas:
 *   - manda o token da sessao (auth.authHeader) e o corpo em JSON (FormData passa direto);
 *   - corta chamadas que demoram demais (padrao 20 s) em vez de deixar a tela esperando;
 *   - devolve sempre o corpo ja lido, ou rejeita com um ErroHttp que diz o que aconteceu (status, code, message);
 *   - trata 200 com { success: false } como erro, porque as rotas do servidor respondem assim;
 *   - sessao vencida (401 com token enviado): limpa a sessao e volta para o login, uma unica vez.
 *     O 401 do proprio login (senha errada, sem token) NAO derruba nada: chega como ErroHttp normal.
 *
 * Uso nas telas:
 *   Http.get('/api/rotinas').then(function (j) { ... }).catch(function (e) { mostrar(e.message); });
 *   Http.post('/api/x', { a: 1 });  Http.patch(url, corpo);  Http.put(url, corpo);  Http.del(url);
 *   Http.baixar(url) = GET de arquivo (PDF, CSV): devolve { blob, cabecalho(nome) } e trata sessao, tempo e erro igual aos demais.
 *   Opcoes (ultimo argumento): { consulta: {q: 1}, cabecalhos: {}, tempoMs: 5000, semSessao: true }.
 *   semSessao: true = nao envia token e nao trata 401 como sessao vencida (telas publicas e login).
 */
(function (root) {
    'use strict';

    var TEMPO_PADRAO_MS = 20000;
    var CHAVE_SESSAO = 'rcrm_session';

    function ErroHttp(mensagem, status, code, corpo) {
        var e = new Error(mensagem);
        e.name = 'ErroHttp';
        e.status = status;   // 0 quando nem chegou ao servidor
        e.code = code;       // codigo do servidor ou FALHA_REDE / TEMPO_ESGOTADO / SESSAO / SEM_PERMISSAO / ERRO
        e.corpo = corpo;     // corpo JSON da resposta, quando houve
        return e;
    }

    function sessaoAtiva() {
        try { return !!(root.sessionStorage && root.sessionStorage.getItem(CHAVE_SESSAO)); } catch (_) { return false; }
    }

    // Padrao: some com a sessao e volta ao login. Telas e testes podem trocar com Http.aoExpirar = fn.
    function sairPorSessaoVencida() {
        try { root.sessionStorage.removeItem(CHAVE_SESSAO); } catch (_) { /* sem storage */ }
        try {
            var caminho = String((root.location && root.location.pathname) || '').replace(/\\/g, '/');
            var arq = caminho.split('/').pop() || '';
            var naRaiz = ['index.html', 'forgot-password.html', 'trocar-senha.html', ''].indexOf(arq) >= 0;
            if (arq === 'index.html') return; // ja esta no login
            root.location.href = (naRaiz ? './' : '../') + 'index.html';
        } catch (_) { /* sem navegador */ }
    }

    var avisouSessao = false;

    // Sessao que so vence por falta de uso: com refresh token e uso nos ultimos 30 min, o Http renova sozinho o
    // token de acesso (15 min) quando o servidor responde 401, e repete a chamada uma vez.
    var OCIOSO_MAX_MS = 30 * 60 * 1000;
    var renovando = null;

    function lerSessao() {
        try { return JSON.parse(root.sessionStorage.getItem(CHAVE_SESSAO) || 'null'); } catch (_) { return null; }
    }
    function gravarSessao(s) {
        try { root.sessionStorage.setItem(CHAVE_SESSAO, JSON.stringify(s)); } catch (_) { /* sem storage */ }
    }
    function marcarAtividade() {
        var s = lerSessao();
        if (s && s.accessToken) { s.ultimaAtividade = Date.now(); gravarSessao(s); }
    }

    function renovarSessao() {
        if (renovando) return renovando;
        var s = lerSessao();
        if (!s || !s.refreshToken) return Promise.resolve(false);
        if (s.ultimaAtividade && Date.now() - s.ultimaAtividade > OCIOSO_MAX_MS) return Promise.resolve(false);
        renovando = root.fetch('/api/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ refreshToken: s.refreshToken })
        }).then(function (resp) {
            return resp.text().then(function (texto) {
                var j = null;
                try { j = JSON.parse(texto); } catch (_) { j = null; }
                if (!resp.ok || !j || !j.accessToken) return false;
                var atual = lerSessao() || s;
                atual.accessToken = j.accessToken;
                if (j.refreshToken) atual.refreshToken = j.refreshToken;
                atual.expiresAt = Date.now() + 14 * 60 * 1000;
                atual.ultimaAtividade = Date.now();
                gravarSessao(atual);
                return true;
            });
        }).then(function (ok) { renovando = null; return ok; }, function () { renovando = null; return false; });
        return renovando;
    }

    function mensagemPadrao(status) {
        if (status === 401) return 'Sua sessão expirou. Entre de novo.';
        if (status === 403) return 'Seu usuário não tem permissão para isso.';
        if (status === 404) return 'Não encontrado.';
        if (status >= 500) return 'O servidor teve um problema. Tente de novo em instantes.';
        return 'Erro ' + status + ' na chamada.';
    }

    function montarUrl(url, consulta) {
        if (!consulta) return url;
        var partes = [];
        Object.keys(consulta).forEach(function (k) {
            var v = consulta[k];
            if (v === undefined || v === null || v === '') return;
            partes.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
        });
        if (!partes.length) return url;
        return url + (url.indexOf('?') >= 0 ? '&' : '?') + partes.join('&');
    }

    // Token da sessao: pelo auth (telas que carregam js/auth.js) ou direto da sessao guardada (telas que so
    // carregam js/api-auth.js, como Cotacoes e Despacho). Assim o Http funciona nas duas e trata o 401 nas duas.
    function cabecalhoDeSessao() {
        try {
            var h = root.auth && root.auth.authHeader && root.auth.authHeader();
            if (h && h.Authorization) return h;
        } catch (_) { /* segue para a sessao guardada */ }
        try {
            var s = JSON.parse(root.sessionStorage.getItem(CHAVE_SESSAO) || 'null');
            if (s && s.accessToken) return { Authorization: 'Bearer ' + s.accessToken };
        } catch (_) { /* sem sessao */ }
        return {};
    }

    function requisitar(metodo, url, corpo, opcoes) {
        opcoes = opcoes || {};
        var binario = !!opcoes.binario;
        var cabecalhos = { Accept: binario ? '*/*' : 'application/json' };
        var enviouToken = false;
        if (!opcoes.semSessao) {
            var h = cabecalhoDeSessao();
            Object.keys(h).forEach(function (k) { cabecalhos[k] = h[k]; });
            enviouToken = !!h.Authorization;
        }
        Object.keys(opcoes.cabecalhos || {}).forEach(function (k) { cabecalhos[k] = opcoes.cabecalhos[k]; });

        var init = { method: metodo, headers: cabecalhos };
        var ehForm = typeof root.FormData !== 'undefined' && corpo instanceof root.FormData;
        if (corpo !== undefined && corpo !== null && metodo !== 'GET') {
            if (ehForm) init.body = corpo;
            else { cabecalhos['Content-Type'] = 'application/json'; init.body = typeof corpo === 'string' ? corpo : JSON.stringify(corpo); }
        }

        var ctrl = typeof root.AbortController !== 'undefined' ? new root.AbortController() : null;
        if (ctrl) init.signal = ctrl.signal;
        var tempoMs = opcoes.tempoMs || TEMPO_PADRAO_MS;
        var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, tempoMs) : null;

        return root.fetch(montarUrl(url, opcoes.consulta), init).then(function (resp) {
            if (timer) clearTimeout(timer);
            // arquivo (PDF, CSV): so lido como blob quando deu certo; o erro continua vindo em JSON/texto
            if (binario && resp.ok) return resp.blob().then(function (blob) { return { resp: resp, json: null, blob: blob }; });
            return resp.text().then(function (texto) {
                var json = null;
                if (texto) { try { json = JSON.parse(texto); } catch (_) { json = null; } }
                return { resp: resp, json: json };
            });
        }, function (err) {
            if (timer) clearTimeout(timer);
            var tempo = err && err.name === 'AbortError';
            throw ErroHttp(tempo ? 'A chamada demorou demais. Tente de novo.' : 'Sem conexão com o servidor.', 0, tempo ? 'TEMPO_ESGOTADO' : 'FALHA_REDE', null);
        }).then(function (r) {
            var status = r.resp.status;
            var j = r.json;
            if (binario && r.resp.ok) return { blob: r.blob, cabecalho: function (nome) { return r.resp.headers ? r.resp.headers.get(nome) : null; } };
            if (r.resp.ok && !(j && j.success === false)) {
                if (enviouToken && !opcoes.semSessao) marcarAtividade();
                return j;
            }

            var code = (j && j.code) || (status === 401 ? 'SESSAO' : status === 403 ? 'SEM_PERMISSAO' : 'ERRO');
            var msg = (j && (j.error || j.message)) || mensagemPadrao(status);
            if (status === 401 && enviouToken && !opcoes.semSessao) {
                // sessao vencida: avisa uma vez so, mesmo que varias chamadas falhem juntas
                var vencer = function () {
                    if (!avisouSessao) {
                        avisouSessao = true;
                        try { api.aoExpirar(); } catch (_) { /* tela sem redirecionamento */ }
                    }
                    throw ErroHttp(msg, status, 'SESSAO', j);
                };
                if (opcoes._renovou) return vencer();
                // primeiro tenta renovar com o refresh token; so sai para o login se nao houver como renovar
                return renovarSessao().then(function (ok) {
                    if (!ok) return vencer();
                    var o = {};
                    Object.keys(opcoes).forEach(function (k) { o[k] = opcoes[k]; });
                    o._renovou = true;
                    return requisitar(metodo, url, corpo, o);
                });
            }
            throw ErroHttp(msg, status, code, j);
        });
    }

    var api = {
        ErroHttp: ErroHttp,
        TEMPO_PADRAO_MS: TEMPO_PADRAO_MS,
        aoExpirar: sairPorSessaoVencida,
        sessaoAtiva: sessaoAtiva,
        requisitar: requisitar,
        get: function (url, opcoes) { return requisitar('GET', url, null, opcoes); },
        post: function (url, corpo, opcoes) { return requisitar('POST', url, corpo === undefined ? {} : corpo, opcoes); },
        put: function (url, corpo, opcoes) { return requisitar('PUT', url, corpo === undefined ? {} : corpo, opcoes); },
        patch: function (url, corpo, opcoes) { return requisitar('PATCH', url, corpo === undefined ? {} : corpo, opcoes); },
        del: function (url, opcoes) { return requisitar('DELETE', url, null, opcoes); },
        baixar: function (url, opcoes) {
            var o = {};
            Object.keys(opcoes || {}).forEach(function (k) { o[k] = opcoes[k]; });
            o.binario = true;
            return requisitar('GET', url, null, o);
        },
        _reiniciar: function () { avisouSessao = false; }
    };

    root.Http = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
