/**
 * Pop-up da data prevista de retorno da peça (PR F2 da demanda "falta de peça com data de retorno").
 *
 * Quando o técnico (ou o escritório) coloca o chamado em "Aguardando Peça", a tela abre este pop-up e só segue com a
 * data prevista de retorno (obrigatória) e, se quiser, o nome da peça. O servidor confere tudo de novo
 * (services/chamados/esperaPeca.js): aqui a conferência só evita a ida e volta e explica o erro no próprio pop-up.
 * As regras são as mesmas do servidor: AAAA-MM-DD, dia de Brasília, não anterior a hoje, no máximo 365 dias.
 *
 * Sem dependências: monta o próprio DOM e o próprio estilo (funciona em qualquer tela, inclusive no modo campo).
 */
(function (root) {
    'use strict';

    var LIMITE_DIAS = 365;
    var ESTILO_ID = 'epEstilo';
    var CSS = [
        '.ep-overlay{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.55)}',
        '.ep-modal{width:100%;max-width:420px;max-height:100%;overflow:auto;box-sizing:border-box;padding:20px;border-radius:12px;background:var(--bg-surface,#fff);color:var(--text-primary,#1b1f24);border:1px solid var(--border,#d0d7de);box-shadow:0 12px 40px rgba(0,0,0,.35);font-family:inherit}',
        '.ep-modal h3{margin:0 0 6px;font-size:1.05rem}',
        '.ep-modal p{margin:0 0 14px;font-size:.85rem;line-height:1.4;color:var(--text-secondary,#57606a)}',
        '.ep-modal label{display:block;margin:10px 0 4px;font-size:.8rem;font-weight:600}',
        '.ep-modal input{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;font:inherit;font-size:1rem;border:1px solid var(--border,#d0d7de);background:var(--bg-input,var(--bg-surface,#fff));color:inherit}',
        '.ep-modal input:focus-visible,.ep-modal button:focus-visible{outline:2px solid var(--orange,#ff6b00);outline-offset:2px}',
        '.ep-erro{min-height:1.2em;margin:8px 0 0;font-size:.8rem;color:var(--red,#cf222e)}',
        '.ep-acoes{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}',
        '.ep-acoes button{min-height:40px;padding:0 16px;border-radius:8px;font:inherit;font-weight:600;cursor:pointer;border:1px solid var(--border,#d0d7de);background:transparent;color:inherit}',
        '.ep-acoes .ep-ok{border-color:var(--orange,#ff6b00);background:var(--orange,#ff6b00);color:#fff}',
        '.ep-cartao{margin:10px 0;padding:10px 12px;border-radius:8px;font-size:.85rem;background:rgba(255,107,0,.1);border:1px solid rgba(255,107,0,.35)}',
        '.ep-cartao button{margin-left:8px;padding:2px 8px;border-radius:6px;font:inherit;font-size:.8rem;cursor:pointer;border:1px solid var(--border,#d0d7de);background:transparent;color:inherit}'
    ].join('');

    function hojeSP(agora) {
        return new Date(agora == null ? Date.now() : agora).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    }

    function somarDias(dia, n) {
        var d = new Date(dia + 'T12:00:00Z');
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
    }

    /** "2026-12-31" -> "31/12/2026"; qualquer outra coisa vira texto vazio. */
    function formatarDia(dia) {
        var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia == null ? '' : dia));
        return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
    }

    /** Mesmas regras do servidor. Devolve { ok: true, dia } ou { ok: false, erro }. */
    function validarDia(valor, agora) {
        var s = String(valor == null ? '' : valor).trim();
        if (!s) return { ok: false, erro: 'Informe a data prevista de retorno da peça.' };
        var invalida = { ok: false, erro: 'Data prevista de retorno inválida. Use o formato dd/mm/aaaa.' };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return invalida;
        var d = new Date(s + 'T12:00:00Z');
        if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return invalida;
        var hoje = hojeSP(agora);
        if (s < hoje) return { ok: false, erro: 'A data prevista de retorno não pode ser anterior a hoje.' };
        if (s > somarDias(hoje, LIMITE_DIAS)) return { ok: false, erro: 'A data prevista de retorno está longe demais (máximo de ' + LIMITE_DIAS + ' dias).' };
        return { ok: true, dia: s };
    }

    function esc(t) {
        return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
    }

    /** Texto curto da espera em aberto: "Peça prevista para 05/01/2027 · Placa". Vazio se não houver espera. */
    function resumo(espera) {
        if (!espera || !espera.retorno_previsto) return '';
        var t = 'Peça prevista para ' + formatarDia(espera.retorno_previsto);
        return espera.peca ? t + ' · ' + espera.peca : t;
    }

    /** HTML (já escapado) do cartão da espera, com o botão "Alterar data" quando `podeAlterar`. '' sem espera. */
    function cartaoHtml(espera, podeAlterar) {
        var t = resumo(espera);
        if (!t) return '';
        return '<div class="ep-cartao" data-ep-cartao>📦 <strong>' + esc(t) + '</strong>' +
            (podeAlterar ? '<button type="button" data-ep-alterar>Alterar data</button>' : '') + '</div>';
    }

    function garantirEstilo(doc) {
        if (!doc || !doc.head || (doc.getElementById && doc.getElementById(ESTILO_ID))) return;
        var s = doc.createElement('style');
        s.id = ESTILO_ID;
        s.textContent = CSS;
        doc.head.appendChild(s);
    }

    /**
     * Abre o pop-up e devolve uma Promise com { retornoPrevisto: 'AAAA-MM-DD', peca: texto|'' } ao confirmar, ou null
     * se a pessoa cancelar (botão, Esc ou clique fora). opts: { titulo, texto, dataAtual, pecaAtual, rotuloOk, agora }.
     */
    function pedir(opts) {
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
            var hoje = hojeSP(opts.agora);
            var inputData = el('input', { type: 'date', id: 'epData', min: hoje, max: somarDias(hoje, LIMITE_DIAS), required: 'required', 'aria-describedby': 'epErro' });
            inputData.value = opts.dataAtual || '';
            var inputPeca = el('input', { type: 'text', id: 'epPeca', maxlength: '200', placeholder: 'Ex.: placa eletrônica (opcional)', autocomplete: 'off' });
            inputPeca.value = opts.pecaAtual || '';
            var erro = el('div', { classe: 'ep-erro', id: 'epErro', role: 'alert', 'aria-live': 'polite' });
            var btnCancelar = el('button', { type: 'button', texto: 'Cancelar' });
            var btnOk = el('button', { type: 'button', classe: 'ep-ok', texto: opts.rotuloOk || 'Confirmar' });
            var modal = el('div', { classe: 'ep-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'epTitulo' }, [
                el('h3', { id: 'epTitulo', texto: opts.titulo || 'Falta de peça' }),
                el('p', { texto: opts.texto || 'Informe quando a peça deve chegar para fazer a troca e finalizar o chamado.' }),
                el('label', { for: 'epData', texto: 'Data prevista de retorno *' }), inputData,
                el('label', { for: 'epPeca', texto: 'Peça (opcional)' }), inputPeca,
                erro,
                el('div', { classe: 'ep-acoes' }, [btnCancelar, btnOk])
            ]);
            var overlay = el('div', { classe: 'ep-overlay' }, [modal]);

            function fechar(valor) {
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                if (anterior && anterior.focus) { try { anterior.focus(); } catch (_) { /* tela mudou */ } }
                resolve(valor);
            }
            function confirmar() {
                var v = validarDia(inputData.value, opts.agora);
                if (!v.ok) { erro.textContent = v.erro; if (inputData.focus) inputData.focus(); return; }
                fechar({ retornoPrevisto: v.dia, peca: String(inputPeca.value || '').trim().slice(0, 200) });
            }
            btnOk.addEventListener('click', confirmar);
            btnCancelar.addEventListener('click', function () { fechar(null); });
            overlay.addEventListener('click', function (e) { if (e.target === overlay) fechar(null); });
            overlay.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') { e.preventDefault(); fechar(null); }
                else if (e.key === 'Enter') { e.preventDefault(); confirmar(); }
            });
            inputData.addEventListener('input', function () { erro.textContent = ''; });
            doc.body.appendChild(overlay);
            if (inputData.focus) inputData.focus();
        });
    }

    function aviso(opts, titulo, texto, tipo) {
        var f = (opts && opts.aviso) || root.toast;
        if (typeof f === 'function') f(titulo, texto, tipo);
    }

    /**
     * Mostra, dentro de `container`, o cartão "Peça prevista para dd/mm/aaaa" do chamado (some se ele não aguarda peça)
     * e, com opts.podeAlterar !== false, o botão que reabre o pop-up para trocar a data. Nunca lança.
     * opts: { podeAlterar, aviso(titulo, texto, tipo) }. Se outro chamado for aberto no mesmo container enquanto a
     * resposta do servidor não chega, a resposta antiga é descartada.
     */
    function montarCartao(container, chamadoId, opts) {
        opts = opts || {};
        var api = root.ChamadosApi;
        if (!container || !api || typeof api.esperaPeca !== 'function') return Promise.resolve(null);
        var id = String(chamadoId);
        container._epId = id;
        container.innerHTML = '';
        return api.esperaPeca(id).then(function (r) {
            if (container._epId !== id) return null;
            var espera = r && r.ok ? r.aberta : null;
            container.innerHTML = cartaoHtml(espera, opts.podeAlterar !== false);
            var botao = container.querySelector ? container.querySelector('[data-ep-alterar]') : null;
            if (botao) botao.addEventListener('click', function () { alterar(container, id, espera, opts); });
            return espera;
        }).catch(function () { return null; });
    }

    function alterar(container, id, espera, opts) {
        return pedir({
            titulo: 'Alterar a data de retorno da peça',
            dataAtual: espera && espera.retorno_previsto,
            pecaAtual: espera && espera.peca,
            rotuloOk: 'Salvar data'
        }).then(function (r) {
            if (!r) return null;
            return root.ChamadosApi.trocarRetornoPeca(id, r.retornoPrevisto, r.peca).then(function (x) {
                if (x.ok) {
                    aviso(opts, 'Data atualizada', 'Peça prevista para ' + formatarDia(r.retornoPrevisto), 'success');
                    return montarCartao(container, id, opts);
                }
                aviso(opts, 'Data não alterada', x.mensagem || 'Não foi possível salvar agora. Tente de novo.', 'error');
                return null;
            });
        });
    }

    // A tela mapeia "Aprovação de orçamento" e "Aprovação de peças" para o mesmo status do banco que "Aguardando": nelas
    // não há peça a esperar, então o servidor dispensa a data (motivoEspera = 'aprovacao').
    var STATUS_APROVACAO = { aguardando_aprovacao: 1, aguardando_aprovacao_pecas: 1 };

    /**
     * O que mandar ao servidor ao trocar o status pela tela. statusUi e statusUiAtual são as chaves do seletor
     * ('aguardando', 'andamento', ...). Entrando em 'aguardando' abre o pop-up da data. Devolve uma Promise com
     * { cancelado: true } se a pessoa desistiu, ou { cancelado: false, extra } onde extra é { retornoPrevisto, peca },
     * { motivoEspera: 'aprovacao' } ou null (nada a acrescentar).
     */
    function extraDoStatus(statusUi, statusUiAtual, opts) {
        if (statusUi === 'aguardando' && statusUiAtual !== 'aguardando') {
            return pedir(opts).then(function (r) { return r ? { cancelado: false, extra: r } : { cancelado: true, extra: null }; });
        }
        if (STATUS_APROVACAO[statusUi]) return Promise.resolve({ cancelado: false, extra: { motivoEspera: 'aprovacao' } });
        return Promise.resolve({ cancelado: false, extra: null });
    }

    var api = { pedir: pedir, extraDoStatus: extraDoStatus, montarCartao: montarCartao, validarDia: validarDia, formatarDia: formatarDia, hojeSP: hojeSP, somarDias: somarDias, resumo: resumo, cartaoHtml: cartaoHtml, LIMITE_DIAS: LIMITE_DIAS, _css: CSS };
    root.EsperaPecaUi = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
