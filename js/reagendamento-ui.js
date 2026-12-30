/**
 * Reagendamento da visita dentro do chamado (R3 da demanda "reagendamento com aprovação de ambos").
 *
 * O técnico responsável ou o cliente propõe nova data e hora com um motivo; a outra parte aceita ou recusa (a recusa pode
 * sugerir outra data). Só com o aceite a visita muda de verdade. O escritório acompanha e pode cancelar o pedido.
 * A regra fica no servidor (services/chamados/reagendamento.js); aqui a conferência só evita a ida e volta e explica o erro
 * no próprio pop-up. As regras de data são as mesmas: no mínimo 2 horas à frente, no máximo 90 dias, fuso de Brasília.
 *
 * Sem dependências: monta o próprio DOM e o próprio estilo. Serve às telas do escritório e do técnico (rotas /api/chamados)
 * e ao portal do cliente (rotas /api/portal), que passam a sua própria `api` em criarApi({ chamadoUrl, pedidoUrl, cabecalhos }).
 */
(function (root) {
    'use strict';

    var FUSO = 'America/Sao_Paulo';
    var OFFSET = '-03:00'; // Brasília não tem horário de verão desde 2019
    var ANTECEDENCIA_H = 2;
    var HORIZONTE_DIAS = 90;
    var ESTILO_ID = 'rgEstilo';
    var CSS = [
        '.rg-overlay{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.55)}',
        '.rg-modal{width:100%;max-width:440px;max-height:100%;overflow:auto;box-sizing:border-box;padding:20px;border-radius:12px;background:var(--bg-surface,#fff);color:var(--text-primary,#1f2328);box-shadow:0 8px 32px rgba(0,0,0,.3)}',
        '.rg-modal h3{margin:0 0 6px;font-size:1.05rem}',
        '.rg-modal p{margin:0 0 14px;font-size:.85rem;line-height:1.4;color:var(--text-secondary,#57606a)}',
        '.rg-modal label{display:block;margin:10px 0 4px;font-size:.8rem;font-weight:600}',
        '.rg-modal input{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;font:inherit;font-size:1rem;border:1px solid var(--border,#d0d7de);background:var(--bg-surface,#fff);color:inherit}',
        '.rg-modal input:focus-visible,.rg-modal button:focus-visible{outline:2px solid var(--orange,#ff6b00);outline-offset:2px}',
        '.rg-erro{min-height:1.2em;margin:8px 0 0;font-size:.8rem;color:var(--red,#cf222e)}',
        '.rg-acoes{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}',
        '.rg-acoes button,.rg-cartao button{min-height:36px;padding:0 14px;border-radius:8px;font:inherit;font-weight:600;cursor:pointer;border:1px solid var(--border,#d0d7de);background:transparent;color:inherit}',
        '.rg-acoes .rg-ok,.rg-cartao .rg-primario{border-color:var(--orange,#ff6b00);background:var(--orange,#ff6b00);color:#fff}',
        '.rg-cartao{margin:10px 0;padding:10px 12px;border-radius:8px;font-size:.85rem;line-height:1.45;background:rgba(9,105,218,.08);border:1px solid rgba(9,105,218,.3)}',
        '.rg-cartao .rg-pedido{margin-top:8px;padding-top:8px;border-top:1px dashed var(--border,#d0d7de)}',
        '.rg-cartao .rg-botoes{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}',
        '.rg-cartao small{display:block;margin-top:4px;color:var(--text-secondary,#57606a)}'
    ].join('');

    function esc(t) {
        return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
    }

    // ---------- datas (sempre no fuso de Brasília) ----------

    function partesSP(valor) {
        var d = valor instanceof Date ? valor : new Date(valor);
        if (!valor || isNaN(d.getTime())) return null;
        var p = {};
        new Intl.DateTimeFormat('en-GB', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
            .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
        return p;
    }

    /** "2026-12-30T13:00:00Z" -> "30/12/2026 10:00"; qualquer outra coisa vira texto vazio. */
    function formatarDataHora(valor) {
        var p = partesSP(valor);
        return p ? p.day + '/' + p.month + '/' + p.year + ' ' + p.hour + ':' + p.minute : '';
    }

    /** "30/12/2026 10:00 às 12:00" (ou com as duas datas quando a visita atravessa a meia-noite). */
    function formatarJanela(inicio, fim) {
        var a = formatarDataHora(inicio);
        var b = formatarDataHora(fim);
        if (!a) return '';
        if (!b) return a;
        return a.slice(0, 10) === b.slice(0, 10) ? a + ' às ' + b.slice(11) : a + ' até ' + b;
    }

    /** Valor para <input type="datetime-local"> no horário de Brasília: "2026-12-30T10:00". */
    function paraCampo(valor) {
        var p = partesSP(valor);
        return p ? p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute : '';
    }

    /** Do campo ("2026-12-30T10:00", horário de Brasília) para o instante que o servidor entende; null se inválido. */
    function doCampo(texto) {
        var s = String(texto == null ? '' : texto).trim();
        var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s);
        if (!m) return null;
        var iso = m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':00' + OFFSET;
        var d = new Date(iso);
        if (isNaN(d.getTime()) || paraCampo(d) !== s) return null; // 31/02, 25h...
        return iso;
    }

    /**
     * Mesmas regras e mesmas mensagens do servidor. campos: { inicio, fim?, motivo, motivoObrigatorio? } (inicio e fim no
     * formato do campo). Devolve { ok: true, inicio, fim|null, motivo } ou { ok: false, erro }.
     */
    function validarProposta(campos, agora) {
        var c = campos || {};
        var base = agora == null ? Date.now() : new Date(agora).getTime();
        var ini = doCampo(c.inicio);
        if (!ini) return { ok: false, erro: 'Informe a nova data e hora de início.' };
        var tIni = new Date(ini).getTime();
        if (tIni < base + ANTECEDENCIA_H * 3600000) return { ok: false, erro: 'A nova data precisa ser daqui a pelo menos ' + ANTECEDENCIA_H + ' horas.' };
        if (tIni > base + HORIZONTE_DIAS * 86400000) return { ok: false, erro: 'A nova data pode ser no máximo daqui a ' + HORIZONTE_DIAS + ' dias.' };
        var fim = null;
        if (String(c.fim == null ? '' : c.fim).trim()) {
            fim = doCampo(c.fim);
            if (!fim) return { ok: false, erro: 'Informe o fim da visita com data e hora válidas.' };
            if (new Date(fim).getTime() <= tIni) return { ok: false, erro: 'O fim da visita precisa ser depois do início.' };
        }
        var motivo = String(c.motivo == null ? '' : c.motivo).trim().slice(0, 300);
        if (c.motivoObrigatorio !== false && motivo.length < 3) return { ok: false, erro: 'Conte o motivo do reagendamento.' };
        return { ok: true, inicio: ini, fim: fim, motivo: motivo };
    }

    // ---------- cliente da API ----------



    /**
     * cfg: { chamadoUrl(id), pedidoUrl(pedidoId, acao), cabecalhos() }. Nunca lança. Cada chamada devolve
     *   { ok: true, dados }                              o servidor fez
     *   { ok: false, bloqueado: true, codigo, mensagem } o servidor recusou e explicou
     *   { ok: false, bloqueado: false, motivo }          sem rede, sem sessão ou erro do servidor
     */
    function criarApi(cfg) {
        function chamar(metodo, url, corpo) {
            if (!root.Http) return Promise.resolve({ ok: false, bloqueado: false, motivo: 'sem conexão' });
            // Portal do cliente (e quem mais trouxer o proprio token): vai so com o cabecalho dele, sem tocar na sessao do
            // escritorio. A equipe nao passa cabecalhos: o Http usa a sessao e leva ao login se ela venceu.
            var proprio = cfg.cabecalhos ? cfg.cabecalhos() : null;
            var op = proprio ? { cabecalhos: proprio, semSessao: true } : undefined;
            var req = metodo === 'GET' ? root.Http.get(url, op) : root.Http.post(url, corpo === undefined ? {} : corpo, op);
            return req
                .then(function (j) {
                    if (!j) return { ok: false, bloqueado: false, motivo: 'HTTP 200' };
                    return { ok: true, dados: j.data };
                }, function (e) {
                    var st = e && e.status;
                    if (!st) return { ok: false, bloqueado: false, motivo: 'sem conexão' };
                    var j = (e && e.corpo) || {};
                    if (st >= 400 && st < 500 && st !== 401 && j.error) return { ok: false, bloqueado: true, codigo: j.code || null, mensagem: j.error };
                    return { ok: false, bloqueado: false, motivo: st === 401 ? 'sem sessão' : 'HTTP ' + st };
                })
                .catch(function () { return { ok: false, bloqueado: false, motivo: 'sem conexão' }; });
        }
        return {
            estado: function (id) {
                return chamar('GET', cfg.chamadoUrl(id)).then(function (r) { return r.ok && r.dados ? { ok: true, estado: r.dados } : { ok: false }; });
            },
            propor: function (id, corpo) { return chamar('POST', cfg.chamadoUrl(id), corpo); },
            responder: function (pedidoId, corpo) { return chamar('POST', cfg.pedidoUrl(pedidoId, 'responder'), corpo); },
            cancelar: function (pedidoId, motivo) { return chamar('POST', cfg.pedidoUrl(pedidoId, 'cancelar'), { motivo: motivo || '' }); }
        };
    }

    function apiStaff() {
        return criarApi({
            chamadoUrl: function (id) { return '/api/chamados/' + encodeURIComponent(id) + '/reagendamento'; },
            pedidoUrl: function (pid, acao) { return '/api/chamados/reagendamentos/' + encodeURIComponent(pid) + '/' + acao; }
        });
    }

    // ---------- cartão ----------

    var QUEM = { tecnico: 'o técnico', cliente: 'o cliente', escritorio: 'o escritório' };

    function textoPedido(p, papel) {
        var quem = p.propostoPorPapel === papel ? 'Você propôs' : esc(QUEM[p.propostoPorPapel] || 'Alguém') + (p.propostoPorNome ? ' (' + esc(p.propostoPorNome) + ')' : '') + ' propõe';
        return quem + ' remarcar a visita para <strong>' + esc(formatarJanela(p.novoInicio, p.novoFim)) + '</strong>.' +
            (p.motivo ? ' Motivo: ' + esc(p.motivo) : '');
    }

    function textoUltimo(h) {
        if (!h || h.status === 'pendente') return '';
        var rot = { aceito: 'aceito', recusado: 'recusado', cancelado: 'cancelado', expirado: 'venceu sem resposta' }[h.status];
        if (!rot) return '';
        return 'Último pedido de reagendamento: ' + rot + (h.respondidoEm ? ' em ' + esc(formatarDataHora(h.respondidoEm)) : '') + '.' +
            (h.respostaMotivo ? ' ' + esc(h.respostaMotivo) : '');
    }

    /** HTML (já escapado) do cartão do reagendamento; '' quando não há visita, pedido nem histórico para mostrar. */
    function cartaoHtml(estado, papel) {
        if (!estado) return '';
        var visita = estado.visita;
        var pend = estado.pendente;
        var ultimo = !pend && estado.historico && estado.historico.length ? textoUltimo(estado.historico[0]) : '';
        if (!visita && !pend && !ultimo) return '';
        var h = '<div class="rg-cartao" data-rg-cartao>';
        if (visita) h += '<div>📅 Visita: <strong>' + esc(formatarJanela(visita.inicio, visita.fim)) + '</strong></div>';
        if (pend) {
            h += '<div class="rg-pedido">🔁 ' + textoPedido(pend, papel);
            if (pend.expiraEm) h += '<small>Responder até ' + esc(formatarDataHora(pend.expiraEm)) + '</small>';
            h += '</div>';
        } else if (ultimo) {
            h += '<small>' + ultimo + '</small>';
        }
        var botoes = '';
        if (estado.podeResponder) botoes += '<button type="button" class="rg-primario" data-rg-aceitar>Aceitar nova data</button><button type="button" data-rg-recusar>Recusar</button>';
        if (estado.podeSolicitar) botoes += '<button type="button" data-rg-propor>Reagendar visita</button>';
        if (estado.podeCancelar) botoes += '<button type="button" data-rg-cancelar>Cancelar pedido</button>';
        if (botoes) h += '<div class="rg-botoes">' + botoes + '</div>';
        return h + '</div>';
    }

    // ---------- pop-ups ----------

    function garantirEstilo(doc) {
        if (!doc || !doc.head || (doc.getElementById && doc.getElementById(ESTILO_ID))) return;
        var s = doc.createElement('style');
        s.id = ESTILO_ID;
        s.textContent = CSS;
        doc.head.appendChild(s);
    }

    /**
     * Pop-up genérico. opts: { titulo, texto, rotuloOk, campos: [{ id, rotulo, tipo: 'datetime-local'|'text', min, max, valor,
     * placeholder }], validar(valores) -> { ok: true, ... } | { ok: false, erro } }. Devolve uma Promise com o que `validar`
     * devolveu (ou com os valores, sem `validar`) ao confirmar, ou null se a pessoa cancelar (botão, Esc ou clique fora).
     */
    function abrirModal(opts) {
        opts = opts || {};
        var doc = root.document;
        if (!doc || !doc.body) return Promise.resolve(null);
        garantirEstilo(doc);
        var anterior = doc.activeElement;

        function el(tag, props, filhos) {
            var e = doc.createElement(tag);
            Object.keys(props || {}).forEach(function (k) {
                if (k === 'texto') e.textContent = props[k]; else if (k === 'classe') e.className = props[k]; else e.setAttribute(k, props[k]);
            });
            (filhos || []).forEach(function (f) { e.appendChild(f); });
            return e;
        }

        return new Promise(function (resolve) {
            var entradas = {};
            var corpo = [el('h3', { id: 'rgTitulo', texto: opts.titulo || 'Reagendar visita' })];
            if (opts.texto) corpo.push(el('p', { texto: opts.texto }));
            (opts.campos || []).forEach(function (c) {
                var props = { type: c.tipo || 'text', id: 'rg_' + c.id, autocomplete: 'off', 'aria-describedby': 'rgErro' };
                if (c.min) props.min = c.min;
                if (c.max) props.max = c.max;
                if (c.placeholder) props.placeholder = c.placeholder;
                if (c.tipo !== 'datetime-local') props.maxlength = '300';
                var input = el('input', props);
                input.value = c.valor || '';
                entradas[c.id] = input;
                corpo.push(el('label', { 'for': 'rg_' + c.id, texto: c.rotulo }), input);
            });
            var erro = el('div', { classe: 'rg-erro', id: 'rgErro', role: 'alert', 'aria-live': 'polite' });
            var btnCancelar = el('button', { type: 'button', texto: opts.rotuloCancelar || 'Cancelar' });
            var btnOk = el('button', { type: 'button', classe: 'rg-ok', texto: opts.rotuloOk || 'Confirmar' });
            corpo.push(erro, el('div', { classe: 'rg-acoes' }, [btnCancelar, btnOk]));
            var modal = el('div', { classe: 'rg-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'rgTitulo' }, corpo);
            var overlay = el('div', { classe: 'rg-overlay' }, [modal]);

            function fechar(valor) {
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                if (anterior && anterior.focus) { try { anterior.focus(); } catch (_) { /* tela mudou */ } }
                resolve(valor);
            }
            function confirmar() {
                var valores = {};
                Object.keys(entradas).forEach(function (k) { valores[k] = entradas[k].value; });
                var r = opts.validar ? opts.validar(valores) : { ok: true, valores: valores };
                if (!r.ok) { erro.textContent = r.erro; return; }
                fechar(r);
            }
            btnOk.addEventListener('click', confirmar);
            btnCancelar.addEventListener('click', function () { fechar(null); });
            overlay.addEventListener('click', function (e) { if (e.target === overlay) fechar(null); });
            overlay.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') { e.preventDefault(); fechar(null); }
                else if (e.key === 'Enter') { e.preventDefault(); confirmar(); }
            });
            Object.keys(entradas).forEach(function (k) { entradas[k].addEventListener('input', function () { erro.textContent = ''; }); });
            doc.body.appendChild(overlay);
            var primeiro = entradas[Object.keys(entradas)[0]];
            if (primeiro && primeiro.focus) primeiro.focus(); else if (btnOk.focus) btnOk.focus();
        });
    }

    function limites(agora) {
        var base = agora == null ? Date.now() : new Date(agora).getTime();
        return { min: paraCampo(new Date(base + ANTECEDENCIA_H * 3600000)), max: paraCampo(new Date(base + HORIZONTE_DIAS * 86400000)) };
    }

    /** Pede a nova data (início, fim opcional) e o motivo. Devolve { inicio, fim, motivo } ou null. */
    function pedirProposta(opts) {
        opts = opts || {};
        var lim = limites(opts.agora);
        return abrirModal({
            titulo: opts.titulo || 'Reagendar visita',
            texto: opts.texto || 'Informe a nova data e hora e o motivo. A outra parte precisa aceitar para a visita mudar.',
            rotuloOk: 'Enviar pedido',
            campos: [
                { id: 'inicio', rotulo: 'Nova data e hora de início *', tipo: 'datetime-local', min: lim.min, max: lim.max },
                { id: 'fim', rotulo: 'Fim da visita (opcional; sem isso mantém a duração atual)', tipo: 'datetime-local', min: lim.min },
                { id: 'motivo', rotulo: 'Motivo *', tipo: 'text', placeholder: 'Ex.: a peça só chega depois' }
            ],
            validar: function (v) { return validarProposta({ inicio: v.inicio, fim: v.fim, motivo: v.motivo }, opts.agora); }
        });
    }

    /** Recusa com motivo opcional e, se quiser, outra data sugerida. Devolve { motivo, contraproposta|null } ou null. */
    function pedirRecusa(opts) {
        opts = opts || {};
        var lim = limites(opts.agora);
        return abrirModal({
            titulo: 'Recusar a nova data',
            texto: 'Se quiser, sugira outra data e hora: ela vira um novo pedido para a outra parte responder.',
            rotuloOk: 'Recusar',
            rotuloCancelar: 'Voltar',
            campos: [
                { id: 'motivo', rotulo: 'Motivo (opcional)', tipo: 'text' },
                { id: 'inicio', rotulo: 'Sugerir outra data e hora (opcional)', tipo: 'datetime-local', min: lim.min, max: lim.max },
                { id: 'fim', rotulo: 'Fim sugerido (opcional)', tipo: 'datetime-local', min: lim.min }
            ],
            validar: function (v) {
                var motivo = String(v.motivo || '').trim().slice(0, 300);
                if (!String(v.inicio || '').trim()) return { ok: true, motivo: motivo, contraproposta: null };
                var p = validarProposta({ inicio: v.inicio, fim: v.fim, motivo: motivo, motivoObrigatorio: false }, opts.agora);
                if (!p.ok) return p;
                return { ok: true, motivo: motivo, contraproposta: { inicio: p.inicio, fim: p.fim || undefined, motivo: motivo || undefined } };
            }
        });
    }

    function confirmar(opts) {
        return abrirModal({ titulo: opts.titulo, texto: opts.texto, rotuloOk: opts.rotuloOk, rotuloCancelar: 'Voltar', campos: [] });
    }

    // ---------- ligação com a tela ----------

    function aviso(opts, titulo, texto, tipo) {
        var f = (opts && opts.aviso) || root.toast;
        if (typeof f === 'function') f(titulo, texto, tipo);
    }

    var FALHA = 'Não foi possível concluir agora. Tente de novo.';
    var mensagemDe = function (x) { return x && x.mensagem ? x.mensagem : FALHA; };

    /**
     * Mostra, dentro de `container`, a visita do chamado, o pedido de reagendamento em aberto e os botões que a pessoa pode
     * usar (o servidor diz quais). opts: { papel: 'escritorio'|'tecnico'|'cliente', api, aviso(titulo, texto, tipo),
     * aoMudar(), textoVazio (mostrado se nao ha visita nem pedido), textoFalha (mostrado se o carregamento falhar) }. Nunca lança. Se outro chamado for aberto no mesmo container enquanto a resposta do servidor não chega, a
     * resposta antiga é descartada.
     */
    function montarCartao(container, chamadoId, opts) {
        opts = opts || {};
        var api = opts.api || apiStaff();
        if (!container) return Promise.resolve(null);
        var id = String(chamadoId);
        container._rgId = id;
        container.innerHTML = '';
        return api.estado(id).then(function (r) {
            if (container._rgId !== id) return null;
            var estado = r && r.ok ? r.estado : null;
            var html = cartaoHtml(estado, opts.papel);
            var aviso0 = estado ? opts.textoVazio : opts.textoFalha;
            if (!html && aviso0) html = '<div class="rg-cartao" data-rg-aviso><small>' + esc(aviso0) + '</small></div>';
            container.innerHTML = html;
            ligar(container, id, estado, opts, api);
            return estado;
        }).catch(function () { return null; });
    }

    function ligar(container, id, estado, opts, api) {
        if (!estado || !container.querySelector) return;
        function ao(sel, fn) { var b = container.querySelector(sel); if (b) b.addEventListener('click', fn); }
        function depois(x, titulo, texto) {
            if (x.ok) aviso(opts, titulo, texto, 'success'); else aviso(opts, 'Não concluído', mensagemDe(x), 'error');
            if (x.ok && typeof opts.aoMudar === 'function') { try { opts.aoMudar(); } catch (_) { /* a tela cuida de si */ } }
            return montarCartao(container, id, opts);
        }
        var pend = estado.pendente;
        ao('[data-rg-propor]', function () {
            pedirProposta().then(function (r) {
                if (!r) return null;
                return api.propor(id, { inicio: r.inicio, fim: r.fim || undefined, motivo: r.motivo }).then(function (x) {
                    return depois(x, 'Pedido enviado', 'A outra parte precisa aceitar a nova data.');
                });
            });
        });
        ao('[data-rg-aceitar]', function () {
            if (!pend) return;
            confirmar({ titulo: 'Aceitar a nova data?', texto: 'A visita passa para ' + formatarJanela(pend.novoInicio, pend.novoFim) + '.', rotuloOk: 'Aceitar' }).then(function (r) {
                if (!r) return null;
                return api.responder(pend.id, { aceitar: true }).then(function (x) {
                    return depois(x, 'Reagendamento aceito', 'Visita remarcada para ' + formatarJanela(pend.novoInicio, pend.novoFim) + '.');
                });
            });
        });
        ao('[data-rg-recusar]', function () {
            if (!pend) return;
            pedirRecusa().then(function (r) {
                if (!r) return null;
                var corpo = { aceitar: false, motivo: r.motivo || undefined };
                if (r.contraproposta) corpo.contraproposta = r.contraproposta;
                return api.responder(pend.id, corpo).then(function (x) {
                    return depois(x, r.contraproposta ? 'Recusado, com nova data sugerida' : 'Pedido recusado', r.contraproposta ? 'A outra parte vai responder à sua sugestão.' : 'A visita continua como estava.');
                });
            });
        });
        ao('[data-rg-cancelar]', function () {
            if (!pend) return;
            confirmar({ titulo: 'Cancelar o pedido?', texto: 'A visita continua na data atual.', rotuloOk: 'Cancelar pedido' }).then(function (r) {
                if (!r) return null;
                return api.cancelar(pend.id, '').then(function (x) { return depois(x, 'Pedido cancelado', 'A visita continua na data atual.'); });
            });
        });
    }

    var api = {
        montarCartao: montarCartao, cartaoHtml: cartaoHtml, criarApi: criarApi, apiStaff: apiStaff, pedirProposta: pedirProposta, pedirRecusa: pedirRecusa,
        validarProposta: validarProposta, formatarDataHora: formatarDataHora, formatarJanela: formatarJanela, paraCampo: paraCampo, doCampo: doCampo
    };
    root.ReagendamentoUi = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
