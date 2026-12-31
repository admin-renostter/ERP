'use strict';
/**
 * Ciclo de vida do chamado no servidor (Fase 3, PR 3.2 do plano de melhoria continua).
 *
 * Os chamados ja ficam na tabela `chamados` (a tela grava em /api/crm/chamados), mas as regras do ciclo estavam espalhadas:
 * a tela aceitava qualquer mudanca de status, a regra da garantia existia em tres copias (ChamadoManager, CampoService e
 * routes/crm.js) e o fato `chamado.resolvido` so era publicado pelo legado e pelo app do tecnico: resolver pela tela nao
 * fechava a visita do contrato nem gerava o relatorio PMOC. Aqui ficam, num lugar so:
 *
 *   - quais mudancas de status sao validas (e quais so o admin pode fazer);
 *   - o inicio da garantia na primeira resolucao;
 *   - a publicacao de `chamado.resolvido` depois de gravar;
 *   - a transferencia entre tecnicos, com comentario interno no chamado;
 *   - o historico do chamado (status, transferencias, reabertura), lido da auditoria. *   - a troca de cliente do chamado (so o escritorio, com motivo);
 *   - o chamado de retorno: um chamado novo ligado a um resolvido/fechado, sem mexer no original.
 *
 * O servico recebe o banco como argumento e nao conhece Express. A troca de status usa um UPDATE condicionado ao status
 * visto (se outra pessoa mexeu antes, volta 409 em vez de sobrescrever).
 */
const crypto = require('crypto');
const Auditoria = require('../auditoria');
const Eventos = require('../eventos');
const EsperaPeca = require('./esperaPeca');

const STATUS = ['Aberto', 'Em Andamento', 'Aguardando Peça', 'Resolvido', 'Fechado', 'Cancelado', 'Reaberto', 'Em Garantia'];
const FINAIS = ['Fechado', 'Cancelado'];
const TRANSICOES = {
    'Aberto': ['Em Andamento', 'Aguardando Peça', 'Resolvido', 'Cancelado'],
    'Em Andamento': ['Aberto', 'Aguardando Peça', 'Resolvido', 'Cancelado'],
    'Aguardando Peça': ['Aberto', 'Em Andamento', 'Resolvido', 'Cancelado'],
    'Resolvido': ['Fechado', 'Em Andamento', 'Reaberto'],
    'Fechado': ['Reaberto'],
    'Cancelado': ['Aberto'],
    'Reaberto': ['Em Andamento', 'Aguardando Peça', 'Resolvido', 'Cancelado'],
    'Em Garantia': ['Em Andamento', 'Resolvido', 'Cancelado'],
};
// voltar atras em chamado concluido ou cancelado e decisao do escritorio, nao do tecnico
const SO_ADMIN = new Set(['Resolvido>Reaberto', 'Fechado>Reaberto', 'Cancelado>Aberto']);
const ADMINS = ['superadmin', 'admin'];
const EQUIPE = [...ADMINS, 'financeiro', 'tech'];
const ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
const ACOES_HISTORICO = ['trocar_cliente_chamado', 'criar_chamado', 'status_chamado', 'transferir_chamado', 'reabrir_garantia', 'retorno_chamado', 'excluir_chamado', 'retorno_peca_chamado'];
const RETORNAVEL = ['Resolvido', 'Fechado'];
const ESPERA = 'Aguardando Peça';
// A tela mapeia "Aprovação de orçamento" e "Aprovação de peças" para o mesmo status do banco; nelas não há peça a esperar.
const MOTIVO_APROVACAO = 'aprovacao';

function erro(status, mensagem, codigo, extra) {
    return Object.assign(new Error(mensagem), { status, code: codigo }, extra || {});
}
const papelDe = (ctx) => (ctx && (ctx.papel === 'tecnico' ? 'tech' : ctx.papel)) || '';
const ehAdmin = (ctx) => ADMINS.includes(papelDe(ctx));
const tenantDe = (ctx) => (ctx && ctx.tenantId) || 'tnt_default';
const json = (s) => { try { return s ? (typeof s === 'object' ? s : JSON.parse(s)) : {}; } catch (_) { return {}; } };

async function carregar(db, ctx, id) {
    if (!ID_RE.test(String(id || ''))) throw erro(400, 'Chamado inválido.', 'CHAMADO_INVALIDO');
    const ch = await db.dbGet(`SELECT * FROM chamados WHERE id = ? AND tenant_id = ? AND COALESCE(deleted, 0) = 0`, [id, tenantDe(ctx)]);
    if (!ch) throw erro(404, 'Chamado não encontrado.', 'CHAMADO_NAO_ENCONTRADO');
    return ch;
}

/** Tecnico so mexe no chamado dele; o escritorio (admin) mexe em qualquer um. */
function exigirDono(ctx, ch) {
    if (ehAdmin(ctx)) return;
    if (papelDe(ctx) === 'tech' && ch.tecnico_id && ch.tecnico_id === ctx.usuarioId) return;
    throw erro(403, 'Você só pode alterar chamados atribuídos a você.', 'SEM_PERMISSAO');
}

/** A garantia comeca na primeira vez que o chamado e resolvido. Uma regra so, usada por todos os caminhos. */
async function garantiaDaResolucao(db, agora = new Date()) {
    let dias = 90;
    try {
        const r = await db.dbGet(`SELECT valor FROM configuracoes_garantia WHERE nome = 'dias_padrao_garantia'`);
        dias = parseInt(r && r.valor, 10) || 90;
    } catch (_) { /* tabela ainda nao existe: usa o padrao */ }
    return {
        data_conclusao: agora.toISOString(),
        data_garantia_fim: new Date(agora.getTime() + dias * 86400000).toISOString(),
        dias_garantia: dias,
    };
}

/**
 * Publica o fato da resolucao. Quem resolve (tela, app, legado, esta API) chama o mesmo ponto.
 * Nunca lanca: um ouvinte com erro vai para a auditoria e nao desfaz a resolucao.
 */
async function publicarResolvido(db, ctx, ch, { origem, em }) {
    await Eventos.publicar(db, 'chamado.resolvido', {
        chamadoId: ch.id, tenantId: ch.tenant_id || tenantDe(ctx), tecnicoId: ch.tecnico_id || null,
        usuarioId: ctx.usuarioId || null, origem, em,
    });
}

/**
 * Muda o status de um chamado seguindo a tabela de transicoes.
 * p = { id, para, statusVisto?, origem?, retornoPrevisto?, peca? }. Devolve { chamado, de, para, semMudanca, sla, espera? }.
 * Para "Aguardando Peça" a data prevista de retorno da peça (retornoPrevisto) é obrigatória: sem ela, 400 e nada muda.
 * Exceção: motivoEspera = 'aprovacao' (aguardando aprovação de orçamento ou de peças, não falta de peça) dispensa a data
 * e não abre espera por peça.
 * Já aguardando peça, mandar o mesmo status com uma nova retornoPrevisto troca a data (fica na auditoria).
 */
async function mudarStatus(db, ctx, p) {
    const para = String((p && p.para) || '');
    if (!STATUS.includes(para)) throw erro(400, `Status inválido. Use: ${STATUS.join(', ')}.`, 'STATUS_INVALIDO');
    const ch = await carregar(db, ctx, p.id);
    exigirDono(ctx, ch);
    const de = ch.status;
    if (p.statusVisto && p.statusVisto !== de) {
        throw erro(409, `O chamado já está em "${de}": alguém o alterou antes de você.`, 'CONFLITO', { statusAtual: de });
    }
    if (para === de && para === ESPERA && p.retornoPrevisto) {
        const espera = await EsperaPeca.atualizar(db, ctx, ch, { peca: p.peca, retornoPrevisto: p.retornoPrevisto, origem: (p && p.origem) || 'api' });
        return { chamado: await db.dbGet(`SELECT * FROM chamados WHERE id = ?`, [ch.id]), de, para, semMudanca: false, espera, sla: await slaDe(db, ctx, ch.id) };
    }
    if (para === de) return { chamado: ch, de, para, semMudanca: true };
    if (!(TRANSICOES[de] || []).includes(para)) {
        throw erro(409, `Não é possível passar de "${de}" para "${para}". Permitido: ${(TRANSICOES[de] || []).join(', ') || 'nenhum'}.`, 'TRANSICAO_INVALIDA', { statusAtual: de });
    }
    if (SO_ADMIN.has(`${de}>${para}`) && !ehAdmin(ctx)) {
        throw erro(403, `Só o escritório pode passar um chamado de "${de}" para "${para}".`, 'SEM_PERMISSAO');
    }

    // a data da peça é conferida antes de gravar qualquer coisa: sem ela o chamado não vai para "Aguardando Peça"
    const semData = para === ESPERA && p.motivoEspera === MOTIVO_APROVACAO;
    const retornoPeca = para === ESPERA && !semData ? EsperaPeca.validarRetorno(p.retornoPrevisto) : null;
    const agora = new Date();
    const sets = ['status = ?', 'updated_at = CURRENT_TIMESTAMP'];
    const params = [para];
    const primeiraResolucao = para === 'Resolvido' && !ch.data_conclusao;
    if (primeiraResolucao) {
        const g = await garantiaDaResolucao(db, agora);
        sets.push('data_conclusao = ?', 'data_garantia_fim = ?', 'dias_garantia = ?');
        params.push(g.data_conclusao, g.data_garantia_fim, g.dias_garantia);
    }
    if (para === 'Resolvido') {
        const dados = json(ch.dados_json);
        if (!dados.closedAt) dados.closedAt = agora.toISOString();
        dados.status = 'resolvido';
        sets.push('dados_json = ?'); params.push(JSON.stringify(dados));
    }
    const r = await db.dbRun(`UPDATE chamados SET ${sets.join(', ')} WHERE id = ? AND tenant_id = ? AND status = ?`, [...params, ch.id, tenantDe(ctx), de]);
    if (!r || !r.changes) throw erro(409, 'O chamado foi alterado por outra pessoa. Atualize a tela e tente de novo.', 'CONFLITO');

    let espera = null;
    if (para === ESPERA && !semData) {
        try {
            espera = await EsperaPeca.abrir(db, ctx, ch, { peca: p.peca, retornoPrevisto: retornoPeca, origem: (p && p.origem) || 'api' });
        } catch (e) {
            // sem a data da peça gravada o chamado não pode ficar em "Aguardando Peça": volta ao status de antes
            await db.dbRun(`UPDATE chamados SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ? AND status = ?`, [de, ch.id, tenantDe(ctx), para]);
            throw e;
        }
    } else if (de === ESPERA) {
        await EsperaPeca.encerrar(db, tenantDe(ctx), ch.id);
    }

    // o relógio da solução para (ou volta) na hora: sem isso o prazo só mudava na rotina de 15 min e a tela mostrava prazo corrido
    try {
        const fresco = await db.dbGet('SELECT * FROM chamados WHERE id = ? AND tenant_id = ?', [ch.id, tenantDe(ctx)]);
        if (fresco) await require('./sla').ajustarPausa(db, fresco, agora);
    } catch (e) { console.error('[sla] pausa na hora da mudança de status', ch.id, e && e.message); }

    const origem = (p && p.origem) || 'api';
    await Auditoria.registrar(db, {
        acao: 'status_chamado', usuarioId: ctx.usuarioId, usuarioNome: ctx.nome || '',
        entidade: 'chamado', entidadeId: ch.id, detalhes: { de, para, origem },
    });
    if (para === 'Resolvido') await publicarResolvido(db, ctx, ch, { origem, em: agora.toISOString() });

    const chamado = await db.dbGet(`SELECT * FROM chamados WHERE id = ?`, [ch.id]);
    return { chamado, de, para, semMudanca: false, ...(espera ? { espera } : {}), sla: await slaDe(db, ctx, ch.id) };
}

/** Troca a data prevista (e a peça) de um chamado que já está aguardando peça. p = { id, retornoPrevisto, peca?, origem? }. */
async function atualizarRetornoPeca(db, ctx, p) {
    const ch = await carregar(db, ctx, p && p.id);
    exigirDono(ctx, ch);
    if (ch.status !== ESPERA) throw erro(409, 'O chamado não está aguardando peça.', 'NAO_AGUARDA_PECA', { statusAtual: ch.status });
    const espera = await EsperaPeca.atualizar(db, ctx, ch, { peca: p.peca, retornoPrevisto: p.retornoPrevisto, origem: (p && p.origem) || 'api' });
    return { chamado: ch, espera };
}

/** A espera por peça em aberto do chamado e o histórico das esperas. Técnico só vê as dos chamados dele. */
async function esperaDoChamado(db, ctx, id) {
    const ch = await carregar(db, ctx, id);
    if (!EQUIPE.includes(papelDe(ctx))) throw erro(403, 'Seu perfil não pode ver a espera por peça do chamado.', 'SEM_PERMISSAO');
    if (papelDe(ctx) === 'tech' && ch.tecnico_id !== ctx.usuarioId) throw erro(403, 'Você só vê os seus chamados.', 'SEM_PERMISSAO');
    const tenant = tenantDe(ctx);
    return { aberta: await EsperaPeca.aberta(db, tenant, ch.id), historico: await EsperaPeca.historico(db, tenant, ch.id) };
}

/** Situacao do prazo (SLA) do chamado; nunca derruba a resposta principal. */
async function slaDe(db, ctx, id) {
    try { return await require('./sla').doChamado(db, tenantDe(ctx), id); } catch (_) { return null; }
}

/**
 * Passa o chamado para outro tecnico. p = { id, paraTecnicoId, motivo }.
 * O motivo e obrigatorio, vira comentario interno no chamado e vai para o historico.
 */
async function transferir(db, ctx, p) {
    const paraId = String((p && p.paraTecnicoId) || '');
    if (!ID_RE.test(paraId)) throw erro(400, 'Informe para quem transferir.', 'DESTINO_INVALIDO');
    const motivo = String((p && p.motivo) || '').trim().slice(0, 500);
    if (motivo.length < 3) throw erro(400, 'Informe o motivo da transferência.', 'MOTIVO_OBRIGATORIO');
    const ch = await carregar(db, ctx, p.id);
    exigirDono(ctx, ch);
    if (FINAIS.includes(ch.status)) throw erro(409, `Chamado ${ch.status.toLowerCase()} não pode ser transferido.`, 'CHAMADO_ENCERRADO');
    if (ch.tecnico_id === paraId) throw erro(400, 'O chamado já está com esse técnico.', 'MESMO_TECNICO');

    const alvo = await db.dbGet(`SELECT id, name, nome, role, ativo FROM usuarios WHERE id = ?`, [paraId]);
    const ativo = alvo && !(alvo.ativo === 0 || alvo.ativo === false || alvo.ativo === '0');
    if (!alvo || !ativo || !['tech', 'tecnico', 'admin', 'superadmin'].includes(alvo.role)) {
        throw erro(400, 'Esse usuário não pode receber chamados (inexistente, inativo ou sem perfil de técnico).', 'DESTINO_INVALIDO');
    }
    const nomeAlvo = alvo.name || alvo.nome || alvo.id;

    const r = await db.dbRun(
        `UPDATE chamados SET tecnico_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ? AND COALESCE(tecnico_id, '') = ?`,
        [paraId, ch.id, tenantDe(ctx), ch.tecnico_id || '']);
    if (!r || !r.changes) throw erro(409, 'O chamado foi alterado por outra pessoa. Atualize a tela e tente de novo.', 'CONFLITO');

    const de = ch.tecnico_id || null;
    const cid = 'cm_' + crypto.createHash('sha256').update(`${ch.id}:${paraId}:${Date.now()}:${Math.random()}`).digest('hex').slice(0, 14);
    await db.dbRun(
        `INSERT INTO chamado_comentarios (id, chamado_id, autor_id, autor_nome, autor_papel, texto, interno, dados_json, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [cid, ch.id, ctx.usuarioId || '', ctx.nome || '', ctx.papel || '',
            `Chamado transferido para ${nomeAlvo}. Motivo: ${motivo}`, JSON.stringify({ tipo: 'transferencia', de, para: paraId }), tenantDe(ctx)]);
    await Auditoria.registrar(db, {
        acao: 'transferir_chamado', usuarioId: ctx.usuarioId, usuarioNome: ctx.nome || '',
        entidade: 'chamado', entidadeId: ch.id, detalhes: { de, para: paraId, motivo },
    });
    require('../PushService').avisarSemErro(db, paraId, {
        titulo: 'Chamado transferido para você', texto: [ch.numero, ch.titulo].filter(Boolean).join(' · ').slice(0, 160),
        url: 'tech/tickets.html', tag: 'chamado-' + ch.id,
    });
    return { chamado: await db.dbGet(`SELECT * FROM chamados WHERE id = ?`, [ch.id]), de, para: paraId, paraNome: nomeAlvo };
}

/**
 * Passa o chamado para outro cliente (cadastro errado na abertura). So o escritorio, com motivo, e so enquanto o chamado
 * esta ativo (Fechado e Cancelado nao mudam). p = { id, clienteId, motivo }.
 * O contrato do cliente anterior nao vale para o novo: sai do chamado e o prazo de SLA e recalculado pela regra do novo
 * cliente. O pedido de reagendamento pendente foi feito para o cliente antigo, entao e cancelado. A visita, o tecnico e o
 * restante do chamado ficam como estao. O UPDATE confere o cliente visto: se outra pessoa trocou antes, volta 409.
 */
async function trocarCliente(db, ctx, p) {
    if (!ehAdmin(ctx)) throw erro(403, 'Só o escritório troca o cliente do chamado.', 'SEM_PERMISSAO');
    const novoId = String((p && p.clienteId) || '');
    if (!ID_RE.test(novoId)) throw erro(400, 'Informe o novo cliente.', 'CLIENTE_INVALIDO');
    const motivo = String((p && p.motivo) || '').trim().slice(0, 500);
    if (motivo.length < 3) throw erro(400, 'Informe o motivo da troca de cliente.', 'MOTIVO_OBRIGATORIO');
    const ch = await carregar(db, ctx, p.id);
    if (FINAIS.includes(ch.status)) throw erro(409, `Chamado ${ch.status.toLowerCase()} não pode mudar de cliente.`, 'CHAMADO_ENCERRADO');
    if (ch.cliente_id === novoId) throw erro(400, 'O chamado já é desse cliente.', 'MESMO_CLIENTE');

    const tenant = tenantDe(ctx);
    const alvo = await db.dbGet(`SELECT id, nome, fantasia FROM clientes WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [novoId, tenant]);
    if (!alvo) throw erro(404, 'Cliente não encontrado.', 'CLIENTE_NAO_ENCONTRADO');
    const antigo = await db.dbGet(`SELECT id, nome, fantasia FROM clientes WHERE id = ?`, [ch.cliente_id]);
    const nomeDe = (c, id) => (c && (c.fantasia || c.nome)) || id;

    const dados = json(ch.dados_json);
    const tinhaContrato = !!(dados.contractId || dados.contractType || ch.sla_contrato_id);
    delete dados.contractId; delete dados.contractType;
    // o chamado guarda uma copia do nome do cliente; sem atualizar, a lista continua mostrando o nome do cliente anterior
    dados.clientName = nomeDe(alvo, novoId);
    const sets = ['cliente_id = ?', 'dados_json = ?', 'updated_at = CURRENT_TIMESTAMP'];
    const params = [novoId, JSON.stringify(dados)];
    if (tinhaContrato) {
        sets.push('sla_contrato_id = NULL', 'sla_resposta_horas = NULL', 'sla_solucao_horas = NULL', 'sla_resposta_ate = NULL', 'sla_solucao_ate = NULL', 'sla_tolerancia_horas = NULL');
    }
    const r = await db.dbRun(`UPDATE chamados SET ${sets.join(', ')} WHERE id = ? AND tenant_id = ? AND cliente_id = ?`,
        [...params, ch.id, tenant, ch.cliente_id]);
    if (!r || !r.changes) throw erro(409, 'O chamado foi alterado por outra pessoa. Atualize a tela e tente de novo.', 'CONFLITO');

    let pedidoCancelado = false;
    try {
        const c = await db.dbRun(
            `UPDATE chamado_reagendamentos SET status = 'cancelado', resposta_motivo = ?, atualizado_em = ? WHERE chamado_id = ? AND status = 'pendente'`,
            ['O cliente do chamado foi trocado.', new Date(), ch.id]);
        pedidoCancelado = !!(c && c.changes);
    } catch (e) { console.error('[chamados-troca-cliente] pedido de reagendamento', e && e.message); }

    const de = { id: ch.cliente_id, nome: nomeDe(antigo, ch.cliente_id) };
    const para = { id: novoId, nome: nomeDe(alvo, novoId) };
    try {
        await comentarInterno(db, ctx, ch.id, `Cliente trocado de ${de.nome} para ${para.nome}. Motivo: ${motivo}`, { tipo: 'troca_cliente', de: de.id, para: para.id });
    } catch (e) { console.error('[chamados-troca-cliente] comentario', e && e.message); }
    await Auditoria.registrar(db, {
        acao: 'trocar_cliente_chamado', usuarioId: ctx.usuarioId, usuarioNome: ctx.nome || '',
        entidade: 'chamado', entidadeId: ch.id, detalhes: { de: de.id, deNome: de.nome, para: para.id, paraNome: para.nome, motivo, contratoRemovido: tinhaContrato, pedidoCancelado },
    });
    return { chamado: await db.dbGet(`SELECT * FROM chamados WHERE id = ?`, [ch.id]), de, para, contratoRemovido: tinhaContrato, pedidoCancelado };
}

/** Proximo numero no formato da tela (#00001): o maior do tenant mais um. A tela gera o numero no navegador; o retorno nasce aqui. */
async function proximoNumero(db, tenantId) {
    const linhas = await db.dbAll(`SELECT numero FROM chamados WHERE tenant_id = ? AND numero IS NOT NULL`, [tenantId]);
    let maior = 0;
    for (const l of linhas || []) {
        const m = /^#(\d{1,9})$/.exec(String(l.numero || '').trim());
        if (m) maior = Math.max(maior, parseInt(m[1], 10));
    }
    return '#' + String(maior + 1).padStart(5, '0');
}

async function comentarInterno(db, ctx, chamadoId, texto, dados) {
    const cid = 'cm_' + crypto.createHash('sha256').update(`${chamadoId}:${texto}:${Date.now()}:${Math.random()}`).digest('hex').slice(0, 14);
    await db.dbRun(
        `INSERT INTO chamado_comentarios (id, chamado_id, autor_id, autor_nome, autor_papel, texto, interno, dados_json, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [cid, chamadoId, ctx.usuarioId || '', ctx.nome || '', ctx.papel || '', texto, JSON.stringify(dados || {}), tenantDe(ctx)]);
}

/**
 * Chamado de retorno: o tecnico precisa voltar num chamado ja resolvido ou fechado e a garantia nao serve (sem data de
 * garantia, fora do prazo ou mais de 3 reaberturas). Abre um chamado NOVO ligado ao original (chamado_original_id), com o
 * mesmo cliente, categoria e prioridade, sem tecnico (o escritorio escolhe) e com SLA limpo. O original nao muda, e o
 * qtd_reaberturas tambem nao: retorno nao e reabertura de garantia e nao entra na conta dela.
 * So o escritorio abre. Se ja ha um chamado ligado ao original ainda em aberto, recusa (evita o duplo clique).
 */
async function abrirRetorno(db, ctx, p) {
    if (!ehAdmin(ctx)) throw erro(403, 'Só o escritório abre chamado de retorno.', 'SEM_PERMISSAO');
    const motivo = String((p && p.motivo) || '').trim().slice(0, 500);
    if (motivo.length < 3) throw erro(400, 'Informe o motivo do retorno.', 'MOTIVO_OBRIGATORIO');
    const ch = await carregar(db, ctx, p.id);
    if (!RETORNAVEL.includes(ch.status)) {
        throw erro(409, 'O retorno só se abre em chamado resolvido ou fechado.', 'RETORNO_NAO_PERMITIDO', { statusAtual: ch.status });
    }
    const tenant = tenantDe(ctx);
    const aberto = await db.dbGet(
        `SELECT id, numero FROM chamados WHERE chamado_original_id = ? AND tenant_id = ? AND COALESCE(deleted, 0) = 0
         AND status NOT IN ('Resolvido', 'Fechado', 'Cancelado') LIMIT 1`, [ch.id, tenant]);
    if (aberto) throw erro(409, `Já existe o chamado ${aberto.numero || aberto.id} em aberto ligado a este.`, 'RETORNO_JA_ABERTO', { retornoId: aberto.id });

    const id = 'ch_' + crypto.randomBytes(8).toString('hex');
    const numero = await proximoNumero(db, tenant);
    const origem = json(ch.dados_json);
    const dados = { retornoDe: ch.id, retornoDeNumero: ch.numero || null, retornoMotivo: motivo };
    for (const k of ['contractId', 'contractType']) if (origem[k]) dados[k] = origem[k];
    const titulo = ('[RETORNO] ' + String(ch.titulo || '').replace(/^\[RETORNO\]\s*/i, '')).slice(0, 300);
    const descricao = `Retorno do chamado ${ch.numero || ch.id}. Motivo: ${motivo}`;

    await db.dbRun(
        `INSERT INTO chamados (id, numero, cliente_id, tecnico_id, titulo, descricao, categoria, prioridade, status, dados_json, chamado_original_id, tenant_id)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'Aberto', ?, ?, ?)`,
        [id, numero, ch.cliente_id, titulo, descricao, ch.categoria || 'Manutenção Corretiva', ch.prioridade || 'Média',
            JSON.stringify(dados), ch.id, tenant]);

    // Os dois lados da ligacao ficam no historico. Comentario que falha nao desfaz o chamado: a tela mostra o retorno de qualquer jeito.
    try {
        await comentarInterno(db, ctx, ch.id, `Chamado de retorno ${numero} aberto. Motivo: ${motivo}`, { tipo: 'retorno', retornoId: id });
        await comentarInterno(db, ctx, id, `Retorno do chamado ${ch.numero || ch.id}. Motivo: ${motivo}`, { tipo: 'retorno', origemId: ch.id });
    } catch (e) { console.error('[chamados-retorno] comentario', e && e.message); }
    await Auditoria.registrar(db, {
        acao: 'criar_chamado', usuarioId: ctx.usuarioId, usuarioNome: ctx.nome || '',
        entidade: 'chamado', entidadeId: id, detalhes: { titulo, clienteId: ch.cliente_id, origem: 'retorno', original: ch.id, motivo },
    });
    await Auditoria.registrar(db, {
        acao: 'retorno_chamado', usuarioId: ctx.usuarioId, usuarioNome: ctx.nome || '',
        entidade: 'chamado', entidadeId: ch.id, detalhes: { retorno: id, numero, motivo },
    });
    return { chamado: await db.dbGet(`SELECT * FROM chamados WHERE id = ?`, [id]), original: ch.id, numero };
}

/** Linha do tempo do chamado (criacao, status, transferencias, reabertura), da mais antiga para a mais nova. *//** Linha do tempo do chamado (criacao, status, transferencias, reabertura), da mais antiga para a mais nova. */
async function historico(db, ctx, id) {
    const ch = await carregar(db, ctx, id);
    if (!EQUIPE.includes(papelDe(ctx))) throw erro(403, 'Seu perfil não pode ver o histórico do chamado.', 'SEM_PERMISSAO');
    if (papelDe(ctx) === 'tech' && ch.tecnico_id !== ctx.usuarioId) throw erro(403, 'Você só vê o histórico dos seus chamados.', 'SEM_PERMISSAO');
    const linhas = await db.dbAll(
        `SELECT user_id, user_name, acao, detalhes_json, created_at FROM logs_auditoria
         WHERE entidade = 'chamado' AND entidade_id = ? AND acao IN (${ACOES_HISTORICO.map(() => '?').join(', ')})
         ORDER BY created_at ASC, id ASC LIMIT 500`, [ch.id, ...ACOES_HISTORICO]);
    return linhas.map((l) => ({ em: l.created_at, acao: l.acao, usuarioId: l.user_id, usuarioNome: l.user_name, detalhes: json(l.detalhes_json) }));
}

module.exports = { MOTIVO_APROVACAO, mudarStatus, atualizarRetornoPeca, esperaDoChamado, transferir, trocarCliente, abrirRetorno, historico, garantiaDaResolucao, publicarResolvido, slaDe, STATUS, TRANSICOES, FINAIS, SO_ADMIN };
