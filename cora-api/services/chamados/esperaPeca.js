'use strict';
/**
 * Espera por peça do chamado (PR F1).
 *
 * Quando o chamado passa para "Aguardando Peça" o técnico informa a data prevista de retorno da peça (e, se quiser,
 * qual peça). Fica uma linha aberta em chamado_espera_peca até o chamado sair desse status; trocar a data enquanto
 * espera altera a linha aberta e vai para a auditoria (acao retorno_peca_chamado). O serviço recebe o banco como
 * argumento e não conhece Express. A regra de status continua em ciclo.js, que chama estas funções.
 */
const crypto = require('crypto');
const Auditoria = require('../auditoria');

const LIMITE_DIAS = 365;
const ACAO = 'retorno_peca_chamado';
const COLUNAS = `id, chamado_id, peca, to_char(retorno_previsto, 'YYYY-MM-DD') AS retorno_previsto,
    informado_por, informado_por_nome, origem, informado_em, atualizado_em, encerrada_em`;

function erro(status, mensagem, codigo) {
    return Object.assign(new Error(mensagem), { status, code: codigo });
}
const tenantDe = (ctx) => (ctx && ctx.tenantId) || 'tnt_default';
const diaSP = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
function somarDias(dia, n) {
    const d = new Date(`${dia}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}
const textoPeca = (v) => String(v == null ? '' : v).trim().slice(0, 200) || null;

/**
 * Confere a data prevista e devolve o dia em AAAA-MM-DD. Aceita "AAAA-MM-DD" ou um instante ISO (vira o dia de Brasília).
 * Não aceita data vazia, inexistente, anterior a hoje nem a mais de 365 dias. `agora` existe para os testes.
 */
function validarRetorno(valor, agora = new Date()) {
    const s = String(valor == null ? '' : valor).trim();
    if (!s) throw erro(400, 'Informe a data prevista de retorno da peça.', 'RETORNO_PECA_OBRIGATORIO');
    const invalida = () => erro(400, 'Data prevista de retorno inválida. Use o formato dd/mm/aaaa.', 'RETORNO_PECA_INVALIDO');
    let dia;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const d = new Date(`${s}T12:00:00Z`);
        if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw invalida();
        dia = s;
    } else if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
        const d = new Date(s);
        if (Number.isNaN(d.getTime())) throw invalida();
        dia = diaSP(d);
    } else {
        throw invalida();
    }
    const hoje = diaSP(agora);
    if (dia < hoje) throw erro(400, 'A data prevista de retorno não pode ser anterior a hoje.', 'RETORNO_PECA_PASSADO');
    if (dia > somarDias(hoje, LIMITE_DIAS)) throw erro(400, `A data prevista de retorno está longe demais (máximo de ${LIMITE_DIAS} dias).`, 'RETORNO_PECA_LONGE');
    return dia;
}

/** A espera em aberto do chamado, ou null. */
async function aberta(db, tenant, chamadoId) {
    return (await db.dbGet(
        `SELECT ${COLUNAS} FROM chamado_espera_peca WHERE chamado_id = ? AND tenant_id = ? AND encerrada_em IS NULL`,
        [chamadoId, tenant])) || null;
}

/** Todas as esperas do chamado, da mais nova para a mais antiga. */
async function historico(db, tenant, chamadoId) {
    return db.dbAll(
        `SELECT ${COLUNAS} FROM chamado_espera_peca WHERE chamado_id = ? AND tenant_id = ? ORDER BY informado_em DESC, id DESC LIMIT 20`,
        [chamadoId, tenant]);
}

/** Encerra a espera aberta (o chamado saiu de "Aguardando Peça"). Não derruba a mudança de status se falhar. */
async function encerrar(db, tenant, chamadoId) {
    try {
        await db.dbRun(
            `UPDATE chamado_espera_peca SET encerrada_em = CURRENT_TIMESTAMP, atualizado_em = CURRENT_TIMESTAMP
             WHERE chamado_id = ? AND tenant_id = ? AND encerrada_em IS NULL`, [chamadoId, tenant]);
    } catch (e) {
        console.error('[espera-peca] não encerrou a espera do chamado', chamadoId, e && e.message);
    }
}

/** Abre a espera do chamado com a data já validada. Qualquer espera aberta antes é encerrada (não deveria haver). */
async function abrir(db, ctx, ch, { peca, retornoPrevisto, origem }) {
    const tenant = tenantDe(ctx);
    await encerrar(db, tenant, ch.id);
    const id = 'ep_' + crypto.randomBytes(8).toString('hex');
    await db.dbRun(
        `INSERT INTO chamado_espera_peca (id, tenant_id, chamado_id, peca, retorno_previsto, informado_por, informado_por_nome, origem)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, tenant, ch.id, textoPeca(peca), retornoPrevisto, ctx.usuarioId || null, ctx.nome || null, origem || 'api']);
    await Auditoria.registrar(db, {
        acao: ACAO, usuarioId: ctx.usuarioId, usuarioNome: ctx.nome || '', entidade: 'chamado', entidadeId: ch.id,
        detalhes: { evento: 'informado', de: null, para: retornoPrevisto, peca: textoPeca(peca), origem: origem || 'api' },
    });
    return aberta(db, tenant, ch.id);
}

/**
 * Troca a data (e a peça, se vier) da espera aberta. Sem espera aberta, abre uma. `retornoPrevisto` vem bruto e é validado aqui.
 */
async function atualizar(db, ctx, ch, { peca, retornoPrevisto, origem, agora }) {
    const tenant = tenantDe(ctx);
    const dia = validarRetorno(retornoPrevisto, agora);
    const atual = await aberta(db, tenant, ch.id);
    if (!atual) return abrir(db, ctx, ch, { peca, retornoPrevisto: dia, origem });
    const novaPeca = peca === undefined ? atual.peca : textoPeca(peca);
    await db.dbRun(
        `UPDATE chamado_espera_peca SET retorno_previsto = ?, peca = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ?`,
        [dia, novaPeca, atual.id, tenant]);
    await Auditoria.registrar(db, {
        acao: ACAO, usuarioId: ctx.usuarioId, usuarioNome: ctx.nome || '', entidade: 'chamado', entidadeId: ch.id,
        detalhes: { evento: 'alterado', de: atual.retorno_previsto, para: dia, peca: novaPeca, origem: origem || 'api' },
    });
    return aberta(db, tenant, ch.id);
}

module.exports = { validarRetorno, aberta, historico, abrir, atualizar, encerrar, textoPeca, LIMITE_DIAS, ACAO };
