/**
 * Estoque x chamado: regra única de saldo das peças lançadas num chamado.
 *
 * O saldo já é baixado quando a peça é lançada no chamado (reserva). Esta regra
 * garante que ele volte quando a peça deixa de valer (reprovada, expirada,
 * rejeitada, removida) e saia de novo se a peça voltar a valer, sem baixar
 * duas vezes. Ao fechar o chamado, registra o consumo (custo e venda).
 */
(function (root) {
    'use strict';

    const INATIVOS = ['reprovado', 'expirado', 'rejeitado'];
    const FECHADOS = ['resolvido', 'fechado'];

    // Peça "viva" = pendente, aprovada ou sem status: o saldo dela está baixado.
    function ativa(m) { return !!m && INATIVOS.indexOf(m.status) === -1 && !m.estornado; }
    function viva(status) { return INATIVOS.indexOf(status) === -1; }
    function qtd(m) { return Math.abs(Number(m.quantity) || 0); }
    function agora() { return new Date().toISOString(); }

    /** Muda o status de uma peça do chamado e acerta o saldo do estoque. */
    function mudar(db, partId, novoStatus, extra) {
        const m = db.find('stock_movements', partId);
        if (!m) return { ok: false, erro: 'Peça não encontrada.' };
        const eraViva = ativa(m);
        const seraViva = viva(novoStatus);
        const p = m.productId ? db.find('inventory', m.productId) : null;
        const n = qtd(m);
        const patch = Object.assign({ status: novoStatus }, extra || {});

        if (eraViva && !seraViva) {
            if (p) db.update('inventory', p.id, { currentStock: (Number(p.currentStock) || 0) + n });
            patch.estornado = true;
            patch.estornadoEm = agora();
        } else if (!eraViva && seraViva) {
            if (p) {
                if ((Number(p.currentStock) || 0) < n) {
                    return { ok: false, erro: 'Saldo insuficiente de ' + (p.name || 'peça') + ' para reativar (saldo ' + (Number(p.currentStock) || 0) + ', preciso de ' + n + ').' };
                }
                db.update('inventory', p.id, { currentStock: (Number(p.currentStock) || 0) - n });
            }
            patch.estornado = false;
            patch.estornadoEm = null;
        }
        db.update('stock_movements', partId, patch);
        return { ok: true, devolvido: eraViva && !seraViva ? n : 0, baixado: !eraViva && seraViva ? n : 0 };
    }

    /** Remoção da peça: devolve o saldo se ela ainda estava baixada. */
    function devolverNaRemocao(db, m) {
        if (!ativa(m)) return 0;
        const p = m.productId ? db.find('inventory', m.productId) : null;
        if (!p) return 0;
        const n = qtd(m);
        db.update('inventory', p.id, { currentStock: (Number(p.currentStock) || 0) + n });
        return n;
    }

    /** Peças vivas do chamado, com custo (preço de custo do estoque) e venda. */
    function resumo(db, ticketId) {
        const partes = db.get('stock_movements').filter(function (m) { return m.ticketId === ticketId && m.type === 'saida'; });
        const vivas = partes.filter(ativa);
        let custo = 0, venda = 0, itens = 0;
        vivas.forEach(function (m) {
            const p = m.productId ? db.find('inventory', m.productId) : null;
            custo += qtd(m) * (Number(m.costPrice) || (p ? Number(p.costPrice) || 0 : 0));
            venda += qtd(m) * (Number(m.unitPrice) || 0);
            itens += qtd(m);
        });
        return {
            vivas: vivas, itens: itens,
            pendentes: vivas.filter(function (m) { return m.status === 'pendente'; }),
            custo: Math.round(custo * 100) / 100, venda: Math.round(venda * 100) / 100,
        };
    }

    const emCurso = Object.create(null); // chamados com o fechamento em andamento (toque duplo no botao)

    function nomesDe(pendentes) { return pendentes.map(function (m) { return qtd(m) + 'x ' + m.productName; }).join(', '); }
    function perguntaDe(pendentes, nomes) {
        return pendentes.length + ' peça(s) ainda sem aprovação do cliente: ' + nomes + '.\nFechar o chamado devolve essas peças ao estoque. Continuar?';
    }
    function comentarDevolucao(db, ticket, session, nomes) {
        db.insert('comments', {
            ticketId: ticket.id, authorId: session && session.userId, authorName: session && session.name,
            authorRole: session && session.role, internal: true,
            text: '↩️ Chamado fechado com peças sem aprovação: ' + nomes + '. Saldo devolvido ao estoque.',
        });
    }
    // Caminho antigo (reserva): o navegador soma o saldo e grava de volta.
    function expirarLocal(db, ticket, session, pendentes, nomes) {
        pendentes.forEach(function (m) { mudar(db, m.id, 'expirado', { motivo: 'Chamado ' + (ticket.num || '') + ' fechado sem aprovação' }); });
        comentarDevolucao(db, ticket, session, nomes);
    }

    /**
     * Chamado indo para resolvido/fechado. Peças ainda pendentes (sem decisão do
     * cliente) precisam de confirmação: se confirmadas, voltam ao estoque como
     * expiradas. Devolve false se o usuário desistiu de fechar.
     * (Versão do navegador, síncrona: a tela usa fechar(); esta fica de reserva.)
     */
    function aoFechar(db, ticket, session, confirmar) {
        if (!ticket) return true;
        const r = resumo(db, ticket.id);
        if (r.pendentes.length) {
            const nomes = nomesDe(r.pendentes);
            if (!confirmar(perguntaDe(r.pendentes, nomes))) return false;
            expirarLocal(db, ticket, session, r.pendentes, nomes);
        }
        return true;
    }

    /**
     * Fase 3.5: o mesmo fechamento, mas quem devolve o saldo é o servidor (uma transação, sem somar no navegador).
     *  - desistiu na pergunta: false, nada muda;
     *  - o servidor devolveu: relê estoque e movimentações dele (gravar daqui sobrescreveria o saldo novo), comenta e segue;
     *  - o servidor recusou (permissão, chamado inválido): avisa e false, nada muda;
     *  - sem rede, sem sessão ou chamado só local: cai no caminho antigo, como antes.
     * Um segundo toque enquanto o primeiro espera o servidor é ignorado (false).
     */
    async function fechar(db, ticket, session, confirmar, cliente) {
        if (!ticket) return true;
        if (emCurso[ticket.id]) return false;
        const r = resumo(db, ticket.id);
        if (!r.pendentes.length) return true;
        const nomes = nomesDe(r.pendentes);
        if (!confirmar(perguntaDe(r.pendentes, nomes))) return false;
        const api = cliente || root.ChamadosApi;
        emCurso[ticket.id] = true;
        try {
            const res = api && typeof api.devolverPecasPendentes === 'function'
                ? await api.devolverPecasPendentes(ticket.id, 'Chamado ' + (ticket.num || '') + ' fechado sem aprovação')
                : null;
            if (res && res.ok) {
                const colecoes = root.dbColecoes;
                if (colecoes && typeof colecoes.recarregar === 'function') colecoes.recarregar(['inventory', 'stock_movements']);
                comentarDevolucao(db, ticket, session, nomes);
                return true;
            }
            if (res && res.bloqueado) {
                if (typeof root.toast === 'function') root.toast('Chamado não fechado', res.mensagem, 'error');
                return false;
            }
            expirarLocal(db, ticket, session, r.pendentes, nomes);
            return true;
        } finally {
            delete emCurso[ticket.id];
        }
    }

    /** Depois de fechar: grava o consumo de peças no chamado (uma vez por fechamento). */
    function registrarConsumo(db, ticket, session) {
        if (!ticket) return null;
        const r = resumo(db, ticket.id);
        if (!r.vivas.length) return null;
        db.update('tickets', ticket.id, { partsCost: r.custo, partsTotal: r.venda, partsItems: r.itens, partsConsumedAt: agora() });
        const linhas = r.vivas.map(function (m) { return qtd(m) + 'x ' + m.productName; }).join(', ');
        db.insert('comments', {
            ticketId: ticket.id, authorId: session && session.userId, authorName: session && session.name,
            authorRole: session && session.role, internal: true,
            text: '📦 Peças consumidas no chamado: ' + linhas + '. Custo R$ ' + r.custo.toFixed(2).replace('.', ',') + ' · Venda R$ ' + r.venda.toFixed(2).replace('.', ',') + '.',
        });
        return r;
    }

    const api = { mudar: mudar, devolverNaRemocao: devolverNaRemocao, resumo: resumo, aoFechar: aoFechar, fechar: fechar, registrarConsumo: registrarConsumo, ativa: ativa, FECHADOS: FECHADOS };
    root.EstoqueChamado = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
