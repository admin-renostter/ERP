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

    // A tela guarda "aberto" para Aberto e Reaberto, e "andamento" para Em Andamento e Em Garantia. So os status abaixo
    // identificam o do banco sem duvida; para os outros a tela nao diz o que viu, e o servidor decide pela tabela de
    // transicoes (o UPDATE ainda confere o status na hora de gravar, entao dois cliques ao mesmo tempo nao se atropelam).
    var VISTO_SEGURO = { 'Aguardando Peça': 1, 'Resolvido': 1, 'Fechado': 1, 'Cancelado': 1 };
    function vistoSeguro(statusDb) { return VISTO_SEGURO[statusDb] ? statusDb : null; }

    /**
     * Pede ao servidor para mudar o status do chamado (PR 3.4). Ele confere a tabela de transicoes, avisa se alguem mexeu
     * antes (statusVisto), registra a auditoria e publica o fato "chamado resolvido". extra = { retornoPrevisto, peca }
     * vale para "Aguardando Peça" (a data e obrigatoria no servidor). Nunca lanca. Devolve:
     *   { ok: true, semMudanca, dados }                                   o servidor mudou (ou o chamado ja estava la)
     *   { ok: false, bloqueado: true, codigo, mensagem, statusAtual }     o servidor recusou: a tela nao muda nada
     *   { ok: false, bloqueado: false, motivo }                           sem rede, sem sessao, chamado so local ou erro
     *                                                                     do servidor: a tela segue pelo caminho antigo
     */
    function mudarStatus(id, para, statusVisto, extra) {
        var corpo = { status: para };
        if (statusVisto) corpo.statusVisto = statusVisto;
        // "Aguardando Peça": o servidor exige a data prevista de retorno da peça (e aceita o nome da peça)
        if (extra && extra.retornoPrevisto) corpo.retornoPrevisto = extra.retornoPrevisto;
        if (extra && extra.peca) corpo.peca = extra.peca;
        if (extra && extra.motivoEspera) corpo.motivoEspera = extra.motivoEspera; // aprovacao de orcamento/pecas: sem data de peca
        var cab = Object.assign({ 'Content-Type': 'application/json' }, cabecalhos());
        return root.fetch('/api/chamados/' + encodeURIComponent(id) + '/status', { method: 'POST', headers: cab, body: JSON.stringify(corpo) })
            .then(function (r) {
                return r.json().catch(function () { return null; }).then(function (j) { return { http: r.status, j: j }; });
            })
            .then(function (x) {
                delete cache[String(id)]; // o SLA do chamado muda junto com o status
                if (x.http >= 200 && x.http < 300 && x.j && x.j.success !== false) {
                    var d = x.j.data || {};
                    return { ok: true, semMudanca: !!d.semMudanca, dados: d };
                }
                var j = x.j || {};
                if ([400, 403, 409].indexOf(x.http) >= 0 && j.code) {
                    return { ok: false, bloqueado: true, codigo: j.code, mensagem: j.error || 'O servidor recusou a mudança de status.', statusAtual: j.statusAtual || null };
                }
                return { ok: false, bloqueado: false, motivo: 'HTTP ' + x.http };
            })
            .catch(function () { return { ok: false, bloqueado: false, motivo: 'sem conexão' }; });
    }

    /**
     * Abre o chamado de retorno de um resolvido/fechado (so o escritorio; o servidor confere). Nunca lanca. Devolve:
     *   { ok: true, dados: { chamado, original, numero } }
     *   { ok: false, bloqueado: true, codigo, mensagem }      o servidor recusou (motivo, status, ja ha retorno aberto)
     *   { ok: false, bloqueado: false, motivo }               sem rede, sem sessao ou erro do servidor: nada foi criado
     */
    function abrirRetorno(id, motivo) {
        var cab = Object.assign({ 'Content-Type': 'application/json' }, cabecalhos());
        return root.fetch('/api/chamados/' + encodeURIComponent(id) + '/retorno', { method: 'POST', headers: cab, body: JSON.stringify({ motivo: motivo }) })
            .then(function (r) {
                return r.json().catch(function () { return null; }).then(function (j) { return { http: r.status, j: j }; });
            })
            .then(function (x) {
                if (x.http >= 200 && x.http < 300 && x.j && x.j.success !== false) return { ok: true, dados: x.j.data || {} };
                var j = x.j || {};
                if ([400, 403, 409].indexOf(x.http) >= 0 && j.code) {
                    return { ok: false, bloqueado: true, codigo: j.code, mensagem: j.error || 'O servidor recusou o retorno.' };
                }
                return { ok: false, bloqueado: false, motivo: 'HTTP ' + x.http };
            })
            .catch(function () { return { ok: false, bloqueado: false, motivo: 'sem conexão' }; });
    }

    /**
     * Ao fechar um chamado com pecas sem aprovacao, pede ao servidor para devolver o saldo delas ao estoque (PR 3.5).
     * Uma transacao so no servidor; repetir e inofensivo. Nunca lanca. Devolve:
     *   { ok: true, dados: { chamadoId, devolvidas, total } }
     *   { ok: false, bloqueado: true, codigo, mensagem }      o servidor recusou: nada foi devolvido, o chamado nao fecha
     *   { ok: false, bloqueado: false, motivo }               sem rede, sem sessao, chamado so local ou erro do servidor:
     *                                                         nada foi devolvido por ele, a tela segue pelo caminho antigo
     */
    function devolverPecasPendentes(id, motivo) {
        var cab = Object.assign({ 'Content-Type': 'application/json' }, cabecalhos());
        return root.fetch('/api/estoque/chamados/' + encodeURIComponent(id) + '/devolver-pendentes', { method: 'POST', headers: cab, body: JSON.stringify({ motivo: motivo }) })
            .then(function (r) {
                return r.json().catch(function () { return null; }).then(function (j) { return { http: r.status, j: j }; });
            })
            .then(function (x) {
                if (x.http >= 200 && x.http < 300 && x.j && x.j.success !== false) return { ok: true, dados: x.j.data || {} };
                var j = x.j || {};
                if ([400, 403, 409].indexOf(x.http) >= 0 && j.code) {
                    return { ok: false, bloqueado: true, codigo: j.code, mensagem: j.error || 'O servidor recusou a devolução das peças ao estoque.' };
                }
                return { ok: false, bloqueado: false, motivo: 'HTTP ' + x.http };
            })
            .catch(function () { return { ok: false, bloqueado: false, motivo: 'sem conexão' }; });
    }

    /**
     * Espera por peca do chamado (PR F2): a data prevista de retorno em aberto e o historico. Nunca lanca. Devolve:
     *   { ok: true, aberta, historico }   aberta e null quando o chamado nao aguarda peca
     *   { ok: false }                     sem rede, sem permissao ou erro: a tela simplesmente nao mostra o cartao
     */
    function esperaPeca(id) {
        return root.fetch('/api/chamados/' + encodeURIComponent(id) + '/peca', { headers: cabecalhos() })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (j) {
                if (!j || j.success === false || !j.data) return { ok: false };
                return { ok: true, aberta: j.data.aberta || null, historico: j.data.historico || [] };
            })
            .catch(function () { return { ok: false }; });
    }

    /**
     * Troca a data prevista de retorno (e a peca) de um chamado que ja aguarda peca. Nunca lanca. Devolve:
     *   { ok: true, espera }                                          o servidor gravou e auditou
     *   { ok: false, bloqueado: true, codigo, mensagem, statusAtual } o servidor recusou (data invalida, nao aguarda peca...)
     *   { ok: false, bloqueado: false, motivo }                       sem rede, sem sessao ou erro do servidor
     */
    function trocarRetornoPeca(id, retornoPrevisto, peca) {
        var corpo = { retornoPrevisto: retornoPrevisto };
        if (peca) corpo.peca = peca;
        var cab = Object.assign({ 'Content-Type': 'application/json' }, cabecalhos());
        return root.fetch('/api/chamados/' + encodeURIComponent(id) + '/peca', { method: 'POST', headers: cab, body: JSON.stringify(corpo) })
            .then(function (r) {
                return r.json().catch(function () { return null; }).then(function (j) { return { http: r.status, j: j }; });
            })
            .then(function (x) {
                if (x.http >= 200 && x.http < 300 && x.j && x.j.success !== false) return { ok: true, espera: (x.j.data || {}).espera || null };
                var j = x.j || {};
                if ([400, 403, 409].indexOf(x.http) >= 0 && j.code) {
                    return { ok: false, bloqueado: true, codigo: j.code, mensagem: j.error || 'O servidor recusou a nova data.', statusAtual: j.statusAtual || null };
                }
                return { ok: false, bloqueado: false, motivo: 'HTTP ' + x.http };
            })
            .catch(function () { return { ok: false, bloqueado: false, motivo: 'sem conexão' }; });
    }

    function _limparCache() { cache = Object.create(null); }

    var api = { slaDe: slaDe, barraSla: barraSla, aplicarNaLista: aplicarNaLista, mudarStatus: mudarStatus, esperaPeca: esperaPeca, trocarRetornoPeca: trocarRetornoPeca, abrirRetorno: abrirRetorno, devolverPecasPendentes: devolverPecasPendentes, vistoSeguro: vistoSeguro, _limparCache: _limparCache };
    root.ChamadosApi = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
