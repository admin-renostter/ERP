'use strict';
/**
 * Barramento de eventos internos, em memoria (Fase 2.1 do plano de melhoria continua).
 *
 * Para que serve: hoje um dominio chama o outro direto (o chamado resolvido "sabe" do relatorio de PMOC, da
 * pesquisa de satisfacao, da cobranca). Com o barramento, quem muda o fato so o publica
 * (`publicar(db, 'chamado.resolvido', { ... })`) e cada interessado se registra uma vez, no seu proprio dominio
 * (`ouvir('chamado.resolvido', fn, { id: 'pmoc.relatorio' })`). Os dominios deixam de se importar.
 *
 * Regras (decididas no plano):
 *  - Sincrono e DEPOIS da gravacao: quem publica ja gravou e confirmou; os ouvintes rodam em seguida, um por vez,
 *    na ordem em que se registraram. Publicar nunca vai antes do commit e nunca desfaz o que ja foi gravado.
 *  - Um ouvinte com erro nao derruba os outros nem quem publicou: o erro vai para a auditoria
 *    (acao `erro_ouvinte_evento`, com o nome do ouvinte e do evento) e para o resultado de publicar().
 *  - Em memoria: se o processo cair no meio, os ouvintes que faltavam nao rodam. Quando um ouvinte precisar de
 *    garantia de entrega (cobranca, por exemplo), ele ganha uma tabela de eventos pendentes (padrao outbox) so
 *    para ele; o barramento continua simples para os demais.
 *  - O ouvinte recebe uma copia rasa congelada do conteudo: nao da para um ouvinte alterar o que o proximo le.
 *
 * Servico puro: nao importa o banco. `publicar` recebe o `db` (para gravar a auditoria) como argumento.
 */
const Auditoria = require('./auditoria');

// dominio.fato, em minusculas: chamado.resolvido, contrato.assinado, pagamento.confirmado, reuniao.encerrada
const NOME_EVENTO = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const ACAO_ERRO = 'erro_ouvinte_evento';
const MAX_MENSAGEM = 300;

const ouvintes = new Map(); // evento -> [{ id, fn }]

function conferirEvento(evento) {
    if (typeof evento !== 'string' || !NOME_EVENTO.test(evento)) {
        throw new TypeError(`eventos: nome de evento invalido "${evento}" (use dominio.fato, em minusculas)`);
    }
}

/**
 * Registra um ouvinte. O `id` identifica o ouvinte na auditoria e impede registro em dobro (um modulo carregado
 * duas vezes dispararia o efeito duas vezes). Sem `opcoes.id`, usa o nome da funcao; funcao anonima precisa de id.
 * Devolve a funcao que remove o ouvinte.
 */
function ouvir(evento, fn, opcoes = {}) {
    conferirEvento(evento);
    if (typeof fn !== 'function') throw new TypeError('eventos.ouvir: o ouvinte precisa ser uma funcao');
    const id = opcoes.id || fn.name;
    if (!id) throw new TypeError('eventos.ouvir: informe { id } (a funcao e anonima)');
    const lista = ouvintes.get(evento) || [];
    if (lista.some((o) => o.id === id)) throw new TypeError(`eventos.ouvir: "${id}" ja ouve "${evento}"`);
    lista.push({ id, fn });
    ouvintes.set(evento, lista);
    return function desregistrar() {
        const atual = ouvintes.get(evento) || [];
        const resto = atual.filter((o) => o.id !== id);
        if (resto.length) ouvintes.set(evento, resto); else ouvintes.delete(evento);
    };
}

function mensagem(e) {
    return String((e && e.message) || e).slice(0, MAX_MENSAGEM);
}

/**
 * Publica um fato ja gravado. Roda os ouvintes em ordem e SEMPRE devolve, sem lancar erro de ouvinte
 * (so um nome de evento invalido e erro de quem chama).
 *
 * @param db       objeto com dbRun (para a auditoria do erro); pode ser null (testes e rotinas sem banco)
 * @param evento   'dominio.fato'
 * @param conteudo dados do fato (copiados e congelados para os ouvintes)
 * @returns        { evento, entregues, falhas: [{ ouvinte, erro }] }
 */
async function publicar(db, evento, conteudo = {}) {
    conferirEvento(evento);
    const fato = Object.freeze({ ...conteudo });
    const lista = [...(ouvintes.get(evento) || [])]; // copia: registrar/remover durante a entrega nao muda esta rodada
    const falhas = [];
    let entregues = 0;
    for (const o of lista) {
        try {
            await o.fn(fato, { db, evento });
            entregues++;
        } catch (e) {
            const erro = mensagem(e);
            falhas.push({ ouvinte: o.id, erro });
            console.warn(`[eventos] ouvinte "${o.id}" falhou em "${evento}": ${erro}`);
            if (db) {
                // auditar nunca derruba a entrega dos proximos ouvintes (registrar ja engole a falha do banco)
                await Auditoria.registrar(db, {
                    acao: ACAO_ERRO,
                    entidade: 'evento',
                    entidadeId: evento,
                    detalhes: { ouvinte: o.id, evento, erro },
                });
            }
        }
    }
    return { evento, entregues, falhas };
}

/** Ids dos ouvintes de um evento, na ordem de entrega (usado em testes e no painel de saude). */
function ouvintesDe(evento) {
    return (ouvintes.get(evento) || []).map((o) => o.id);
}

/** Remove todos os ouvintes (so para testes). */
function limpar() {
    ouvintes.clear();
}

module.exports = { ouvir, publicar, ouvintesDe, limpar, ACAO_ERRO, NOME_EVENTO };
