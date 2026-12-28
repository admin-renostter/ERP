/**
 * Cliente da API de chamados do servidor (Fase 3, PR 3.3 do plano de melhoria continua).
 *
 * A lista de chamados mostrava uma barra de SLA calculada no navegador (relogio corrido, sem contrato, sem pausa em
 * "Aguardando Peca"). O servidor ja tem a conta de verdade (prazo do contrato, horario comercial, pausa). Aqui a lista
 * pede essa situacao em lote (uma chamada por pagina, ate 100 ids) e troca so a barra de cada linha.
 *
 * A conta antiga continua na tela como reserva: se a rede falhar, se o usuario nao tiver permissao ou se o chamado
 * ainda nao tiver prazo calculado pelo servidor, a linha fica exatamente como estava.
 */
(function (root) {
    'use strict';

    var LOTE = 100;          // ids por chamada (o servidor aceita ate 200)
    var VALIDADE_MS = 30000; // o servidor recalcula a cada 15 min; 30 s evita repetir a chamada ao paginar e filtrar
    var cache = Object.create(null);

    var ROTULOS = { no_prazo: 'No prazo', em_risco: 'Em risco', estourado: 'Estourado', cumprido: 'Cumprido', pausado: 'Pausado' };
    var CLASSES = { no_prazo: 'ok', em_risco: 'warning', estourado: 'danger', cumprido: 'ok', pausado: 'warning' };

    function cabecalhos() {
        try { return (root.auth && root.auth.authHeader && root.auth.authHeader()) || {}; } catch (_) { return {}; }
    }

    /** SLA do servidor para uma lista de ids: { [id]: situacao }. Nunca lanca; o que falhar fica de fora. */
    function slaDe(ids) {
        var unicos = [];
        var vistos = Object.create(null);
        (ids || []).forEach(function (i) { i = String(i); if (!vistos[i]) { vistos[i] = true; unicos.push(i); } });
        var agora = Date.now();
        var out = {};
        var pedir = [];
        unicos.forEach(function (id) {
            var c = cache[id];
            if (c && agora - c.em < VALIDADE_MS) out[id] = c.sla; else pedir.push(id);
        });
        var fatias = [];
        for (var i = 0; i < pedir.length; i += LOTE) fatias.push(pedir.slice(i, i + LOTE));
        return fatias.reduce(function (cadeia, fatia) {
            return cadeia.then(function () {
                return root.fetch('/api/sla/chamados?ids=' + encodeURIComponent(fatia.join(',')), { headers: cabecalhos() })
                    .then(function (r) { return r.ok ? r.json() : null; })
                    .then(function (j) {
                        var dados = (j && j.data) || {};
                        fatia.forEach(function (id) {
                            if (dados[id]) { cache[id] = { em: Date.now(), sla: dados[id] }; out[id] = dados[id]; }
                        });
                    })
                    .catch(function () { /* sem rede ou sem permissao: a linha fica com a conta local */ });
            });
        }, Promise.resolve()).then(function () { return out; });
    }

    function quando(iso) {
        var d = new Date(iso);
        if (isNaN(d)) return '';
        return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    }

    function barra(rotulo, classe, pct, dica) {
        return '<div class="sla-bar-wrap"' + (dica ? ' title="' + dica + '"' : '') + '>' +
            '<div class="sla-label"><span>' + rotulo + '</span><span>' + (pct == null ? '' : pct + '%') + '</span></div>' +
            '<div class="sla-bar"><div class="sla-fill ' + classe + '" style="width:' + Math.min(100, pct || 0) + '%"></div></div></div>';
    }

    /** HTML da barra para a situacao que veio do servidor; null quando nao ha o que mostrar (a tela usa a conta local). */
    function barraSla(sla) {
        if (!sla) return null;
        if (sla.aplica === false) return barra('Conforme Cronograma', 'ok', null, '');
        if (!sla.calculado) return null;
        var s = sla.solucao;
        if (!s || !ROTULOS[s.estado]) return null;
        var pct = Math.max(0, Math.min(999, Math.round(Number(s.pct) || 0)));
        var dica = s.feito_em ? 'Resolvido em ' + quando(s.feito_em) : ('Solução até ' + quando(s.ate) + (s.pausado ? ' (relógio pausado)' : ''));
        return barra(ROTULOS[s.estado], CLASSES[s.estado], pct, dica);
    }

    /** Troca a barra de cada celula [data-sla-id] dentro de `raiz` pela do servidor. Devolve quantas trocou. */
    function aplicarNaLista(raiz) {
        if (!raiz || !raiz.querySelectorAll) return Promise.resolve(0);
        var ids = Array.prototype.map.call(raiz.querySelectorAll('[data-sla-id]'), function (td) { return td.getAttribute('data-sla-id'); });
        if (!ids.length) return Promise.resolve(0);
        return slaDe(ids).then(function (mapa) {
            var n = 0;
            // relê a tela: se a pagina mudou enquanto a resposta vinha, so troca o que ainda esta la
            Array.prototype.forEach.call(raiz.querySelectorAll('[data-sla-id]'), function (td) {
                var html = barraSla(mapa[td.getAttribute('data-sla-id')]);
                if (html) { td.innerHTML = html; td.setAttribute('data-sla-origem', 'servidor'); n++; }
            });
            return n;
        });
    }

    function _limparCache() { cache = Object.create(null); }

    var api = { slaDe: slaDe, barraSla: barraSla, aplicarNaLista: aplicarNaLista, _limparCache: _limparCache };
    root.ChamadosApi = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
