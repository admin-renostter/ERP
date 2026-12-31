/**
 * Linha do tempo do chamado na tela de detalhe (escritório e técnico).
 *
 * O servidor já grava na auditoria cada passo do chamado (abertura, mudança de status, data prevista da peça,
 * transferência, troca de cliente, retorno, garantia) e devolve tudo em GET /api/chamados/:id/historico, mas nenhuma
 * tela lia essa rota: quem abria o detalhe não via o que tinha acontecido. Aqui o cartão "Histórico do chamado" lê a
 * rota pelo ChamadosApi e mostra os passos, do mais novo para o mais antigo.
 *
 * Só monta o DOM com textContent (nada de innerHTML: nomes de peça e de usuário vêm de gente). Se a rota falhar
 * (sem rede, sem permissão), o cartão simplesmente não aparece. Sem dependências além do ChamadosApi.
 */
(function (root) {
    'use strict';

    var ESTILO_ID = 'hcEstilo';
    var CSS = [
        '.hc-caixa{margin:10px 0;border:1px solid var(--border,#d0d7de);border-radius:8px;background:var(--bg-surface,#fff);font-size:.85rem}',
        '.hc-caixa summary{cursor:pointer;padding:10px 12px;font-weight:600}',
        '.hc-lista{list-style:none;margin:0;padding:0 12px 10px}',
        '.hc-item{padding:8px 0;border-top:1px solid var(--border,#d0d7de)}',
        '.hc-texto{font-weight:600}',
        '.hc-meta{margin-top:2px;font-size:.75rem;color:var(--text-muted,#57606a)}'
    ].join('');

    /** "2026-12-31" -> "31/12/2026"; qualquer outra coisa vira texto vazio. */
    function formatarDia(dia) {
        var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia == null ? '' : dia));
        return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
    }

    /** Instante do servidor (ISO com fuso, ou "AAAA-MM-DD HH:MM:SS" em UTC) em dd/mm/aaaa hh:mm de Brasília. */
    function formatarQuando(v) {
        if (!v) return '';
        var s = String(v).trim();
        var d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
        if (isNaN(d.getTime())) return '';
        return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    }

    /** Frase de um passo do histórico. Só afirma o que a auditoria guarda; o resto vira o nome genérico do passo. */
    function descrever(linha) {
        var d = (linha && linha.detalhes) || {};
        switch (linha && linha.acao) {
            case 'criar_chamado': return 'Chamado aberto';
            case 'status_chamado': return 'Status: ' + (d.de || '?') + ' → ' + (d.para || '?');
            case 'retorno_peca_chamado': {
                var peca = d.peca ? ' (' + d.peca + ')' : '';
                if (d.evento === 'alterado') {
                    return 'Data de retorno da peça alterada de ' + (formatarDia(d.de) || '?') + ' para ' + (formatarDia(d.para) || '?') + peca;
                }
                return 'Peça prevista para ' + (formatarDia(d.para) || '?') + peca;
            }
            case 'transferir_chamado': return 'Chamado transferido para outro técnico';
            case 'trocar_cliente_chamado': return 'Cliente do chamado trocado';
            case 'reabrir_garantia': return 'Chamado reaberto pela garantia';
            case 'retorno_chamado': return 'Chamado de retorno';
            case 'excluir_chamado': return 'Chamado excluído';
            default: return String((linha && linha.acao) || 'Atualização');
        }
    }

    function garantirEstilo(doc) {
        if (!doc || !doc.head || (doc.getElementById && doc.getElementById(ESTILO_ID))) return;
        var st = doc.createElement('style');
        st.setAttribute('id', ESTILO_ID);
        st.textContent = CSS;
        doc.head.appendChild(st);
    }

    function filho(doc, pai, tag, classe, texto) {
        var el = doc.createElement(tag);
        if (classe) el.className = classe;
        if (texto != null) el.textContent = texto;
        pai.appendChild(el);
        return el;
    }

    function limpar(el) {
        while (el.children && el.children.length) el.removeChild(el.children[0]);
        el.textContent = '';
    }

    /**
     * Monta (ou refaz) o cartão dentro de `el` para o chamado `id`. Devolve uma promessa que nunca rejeita.
     * Sem passos no histórico, ou com a rota indisponível, deixa `el` vazio.
     */
    function montar(el, id) {
        var doc = root.document;
        if (!el || !doc || !root.ChamadosApi || typeof root.ChamadosApi.historico !== 'function') return Promise.resolve();
        return root.ChamadosApi.historico(id).then(function (r) {
            limpar(el);
            if (!r || !r.ok || !r.linhas.length) return;
            garantirEstilo(doc);
            var caixa = filho(doc, el, 'details', 'hc-caixa');
            filho(doc, caixa, 'summary', '', 'Histórico do chamado (' + r.linhas.length + ')');
            var lista = filho(doc, caixa, 'ol', 'hc-lista');
            r.linhas.slice().reverse().forEach(function (l) {
                var item = filho(doc, lista, 'li', 'hc-item');
                filho(doc, item, 'div', 'hc-texto', descrever(l));
                var quem = l.usuarioNome ? ' · ' + l.usuarioNome : '';
                filho(doc, item, 'div', 'hc-meta', formatarQuando(l.em) + quem);
            });
        }, function () { /* sem histórico: a tela segue sem o cartão */ });
    }

    var api = { montar: montar, descrever: descrever, formatarQuando: formatarQuando, formatarDia: formatarDia };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.HistoricoChamadoUi = api;
})(typeof window !== 'undefined' ? window : globalThis);
