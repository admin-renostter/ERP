'use strict';
/**
 * Fatura do chamado: o técnico monta a proposta (peças aprovadas + mão de obra), o cliente aprova ou recusa no portal e,
 * ao aprovar, escolhe Pix, boleto ou cartão. Cada fatura gera a PRÓPRIA cobrança (cliente avulso ou com contrato), sem
 * mexer na mensalidade do contrato. O cartão é pago na página segura da operadora: o ERP nunca recebe número de cartão.
 *
 * Estados (enum fatura_status, sem mudança): AGUARDANDO_AUTORIZACAO -> APROVADA (ou REPROVADA / CANCELADA).
 * "Paga" é derivado de pago_em, gravado quando o webhook da operadora confirma a cobrança.
 *
 * O servidor recalcula todos os valores: o que vem da tela (preço, total) só vale como sugestão.
 */
const crypto = require('crypto');
const Auditoria = require('../auditoria');
const Operadoras = require('../pagamentos/operadoras');

const GESTAO = ['superadmin', 'admin', 'financeiro'];
const STAFF = [...GESTAO, 'tech'];
const ID_RE = /^[A-Za-z0-9_.:-]{2,80}$/;
const MAX_ITENS = 50;
const DIAS_VENCIMENTO = 3;

function erro(status, mensagem, codigo) {
    return Object.assign(new Error(mensagem), { status, code: codigo });
}
const papelDe = (p) => (p === 'tecnico' ? 'tech' : p || '');
const arred = (n) => Math.round((Number(n) || 0) * 100) / 100;
const texto = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const vencimentoPadrao = (agora = new Date()) => new Date(agora.getTime() + DIAS_VENCIMENTO * 86400000).toISOString().slice(0, 10);

function exigirStaff(ctx) {
    if (!STAFF.includes(papelDe(ctx && ctx.papel))) throw erro(403, 'Seu perfil não pode montar a fatura do chamado.', 'SEM_PERMISSAO');
}
function exigirCliente(ctx) {
    if (!ctx || !ctx.clienteId) throw erro(403, 'Acesso restrito ao cliente.', 'SEM_PERMISSAO');
}

/** Peças aprovadas do chamado (saídas de estoque aprovadas e não estornadas), com o preço de cada uma. */
async function pecasDoChamado(db, tenant, chamadoId) {
    const linhas = await db.dbAll(
        `SELECT id, dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'stock_movements' AND excluido_em IS NULL
           AND dados->>'ticketId' = ? AND dados->>'type' = 'saida' AND dados->>'status' = 'aprovado'
           AND COALESCE(dados->>'estornado', 'false') <> 'true' ORDER BY criado_em, id`, [tenant, chamadoId]);
    return linhas.map((l) => {
        const m = l.dados || {};
        return {
            descricao: texto(m.productName || m.productSku || 'Peça', 200), quantidade: Math.abs(Number(m.quantity) || 0),
            valorUnitario: arred(m.unitPrice), tipo: 'peca',
        };
    }).filter((i) => i.quantidade > 0);
}

/** Valida os itens que vieram da tela (ajuste do técnico) e devolve a lista limpa. */
function limparItens(itens) {
    if (!Array.isArray(itens)) throw erro(400, 'Itens inválidos.', 'ITENS_INVALIDOS');
    if (itens.length > MAX_ITENS) throw erro(400, `No máximo ${MAX_ITENS} itens por fatura.`, 'ITENS_DEMAIS');
    return itens.map((i, n) => {
        const descricao = texto(i && i.descricao, 200);
        const quantidade = Number(i && i.quantidade);
        const valorUnitario = Number(i && i.valorUnitario);
        if (!descricao) throw erro(400, `Item ${n + 1}: informe a descrição.`, 'ITEM_SEM_DESCRICAO');
        if (!(quantidade > 0) || quantidade > 100000) throw erro(400, `Item ${n + 1}: quantidade inválida.`, 'ITEM_QUANTIDADE');
        if (!(valorUnitario >= 0) || valorUnitario > 10000000) throw erro(400, `Item ${n + 1}: valor inválido.`, 'ITEM_VALOR');
        return { descricao, quantidade: Math.round(quantidade * 1000) / 1000, valorUnitario: arred(valorUnitario), tipo: i.tipo === 'servico' ? 'servico' : 'peca' };
    });
}

async function proximoNumero(db) {
    const ano = new Date().getFullYear();
    const ultima = await db.dbGet(`SELECT numero_fatura FROM faturas WHERE numero_fatura LIKE ? ORDER BY numero_fatura DESC LIMIT 1`, [`FAT-${ano}-%`]);
    const seq = ultima ? (parseInt(String(ultima.numero_fatura).split('-')[2], 10) || 0) + 1 : 1;
    return `FAT-${ano}-${String(seq).padStart(4, '0')}`;
}

async function itensDe(db, faturaId) {
    return db.dbAll(`SELECT descricao, quantidade, valor_unitario, valor_total, tipo FROM itens_fatura WHERE fatura_id = ? ORDER BY id`, [faturaId]);
}

/** A fatura com itens, cobrança atual e as formas de pagamento que o cliente pode escolher. */
async function montar(db, f) {
    if (!f) return null;
    const cobranca = f.cobranca_id ? await db.dbGet(
        `SELECT id, status, forma_pagamento, parcelas, valor, data_vencimento, link_pagamento, pix_qrcode, barcode, linha_digitavel, pdf_url, mock
           FROM cobrancas WHERE id = ?`, [f.cobranca_id]) : null;
    const paga = !!f.pago_em || (cobranca && cobranca.status === 'PAID');
    return {
        id: f.id, numero: f.numero_fatura, chamadoId: f.chamado_id, clienteId: f.cliente_id, contratoId: f.contrato_id || null,
        status: f.status, paga: !!paga, valorTotal: arred(f.valor_total), maoDeObra: arred(f.mao_de_obra), observacoes: f.observacoes || '',
        emitidoEm: f.data_emissao || f.created_at, aprovadoEm: f.data_aprovacao || null, pagoEm: f.pago_em || null,
        motivoRecusa: f.justificativa_reprovacao || null, formaPagamento: f.forma_pagamento || null, parcelas: f.parcelas || 1,
        itens: (await itensDe(db, f.id)).map((i) => ({ descricao: i.descricao, quantidade: Number(i.quantidade), valorUnitario: arred(i.valor_unitario), valorTotal: arred(i.valor_total), tipo: i.tipo })),
        cobranca: cobranca ? {
            id: cobranca.id, status: cobranca.status, forma: cobranca.forma_pagamento, parcelas: cobranca.parcelas, valor: arred(cobranca.valor),
            vencimento: cobranca.data_vencimento, linkPagamento: cobranca.link_pagamento || null, pixCopiaECola: cobranca.pix_qrcode || null,
            linhaDigitavel: cobranca.linha_digitavel || null, codigoBarras: cobranca.barcode || null, pdfUrl: cobranca.pdf_url || null, simulada: !!cobranca.mock,
        } : null,
        opcoesDePagamento: Operadoras.opcoesDePagamento(f.operadora || Operadoras.PADRAO),
    };
}

/** Técnico/escritório: monta a proposta de fatura do chamado. Uma proposta aberta por chamado: a anterior é cancelada. */
async function propor(db, ctx, { chamadoId, maoDeObra = 0, observacoes = '', itens } = {}) {
    exigirStaff(ctx);
    const tenant = ctx.tenantId || 'tnt_default';
    if (!ID_RE.test(String(chamadoId || ''))) throw erro(400, 'Informe o chamado.', 'CHAMADO_OBRIGATORIO');
    const ch = await db.dbGet(`SELECT id, numero, titulo, cliente_id FROM chamados WHERE id = ? AND tenant_id = ? AND COALESCE(deleted, 0) = 0`, [chamadoId, tenant]);
    if (!ch) throw erro(404, 'Chamado não encontrado.', 'CHAMADO_NAO_ENCONTRADO');
    if (!ch.cliente_id) throw erro(422, 'O chamado não tem cliente vinculado.', 'SEM_CLIENTE');
    const mao = arred(maoDeObra);
    if (mao < 0 || mao > 10000000) throw erro(400, 'Valor da mão de obra inválido.', 'MAO_DE_OBRA_INVALIDA');

    const existentes = await db.dbAll(`SELECT id, status, pago_em FROM faturas WHERE chamado_id = ? AND tenant_id = ?`, [chamadoId, tenant]);
    if (existentes.some((f) => f.status === 'APROVADA')) throw erro(409, 'Este chamado já tem uma fatura aprovada pelo cliente.', 'FATURA_APROVADA');

    const base = itens === undefined ? await pecasDoChamado(db, tenant, chamadoId) : limparItens(itens);
    const lista = [...base];
    if (mao > 0) lista.push({ descricao: 'Mão de obra', quantidade: 1, valorUnitario: mao, tipo: 'mao_de_obra' });
    if (!lista.length) throw erro(422, 'Não há peças aprovadas nem mão de obra para cobrar neste chamado.', 'NADA_A_COBRAR');
    const total = arred(lista.reduce((s, i) => s + i.quantidade * i.valorUnitario, 0));
    if (!(total > 0)) throw erro(422, 'O total da fatura precisa ser maior que zero.', 'TOTAL_ZERO');

    const contrato = await db.dbGet(`SELECT id FROM contratos WHERE cliente_id = ? AND LOWER(status) = 'ativo' ORDER BY created_at DESC LIMIT 1`, [ch.cliente_id]);
    const quem = ctx.usuarioId || 'desconhecido';
    const substituidas = existentes.filter((f) => f.status === 'AGUARDANDO_AUTORIZACAO').map((f) => f.id);
    for (const antigaId of substituidas) {
        await db.dbRun(`UPDATE faturas SET status = 'CANCELADA', updated_at = NOW() WHERE id = ? AND status = 'AGUARDANDO_AUTORIZACAO'`, [antigaId]);
    }

    let id = null;
    let numero = null;
    for (let tentativa = 0; tentativa < 4 && !id; tentativa++) {
        const novoId = 'fat_' + crypto.randomBytes(5).toString('hex');
        const novoNumero = await proximoNumero(db);
        try {
            await db.dbRun(
                `INSERT INTO faturas (id, chamado_id, cliente_id, numero_fatura, valor_total, status, emitido_por, emitido_por_nome, tenant_id,
                                      contrato_id, mao_de_obra, observacoes, operadora)
                 VALUES (?, ?, ?, ?, ?, 'AGUARDANDO_AUTORIZACAO', ?, ?, ?, ?, ?, ?, ?)`,
                [novoId, chamadoId, ch.cliente_id, novoNumero, total, quem, ctx.nome || '', tenant, contrato ? contrato.id : null, mao, texto(observacoes, 1000), Operadoras.PADRAO]);
            id = novoId;
            numero = novoNumero;
        } catch (e) {
            if (!(e && e.code === '23505') || tentativa === 3) throw e;
        }
    }
    for (const i of lista) {
        await db.dbRun(
            `INSERT INTO itens_fatura (fatura_id, descricao, quantidade, valor_unitario, valor_total, tipo) VALUES (?, ?, ?, ?, ?, ?)`,
            [id, i.descricao, i.quantidade, i.valorUnitario, arred(i.quantidade * i.valorUnitario), i.tipo]);
    }
    await Auditoria.registrar(db, {
        acao: 'fatura_proposta', usuarioId: quem, usuarioNome: ctx.nome || '', entidade: 'fatura', entidadeId: id,
        detalhes: { chamadoId, numero, total, itens: lista.length, contratoId: contrato ? contrato.id : null, substituidas },
    });
    return montar(db, await db.dbGet(`SELECT * FROM faturas WHERE id = ?`, [id]));
}

/** Escritório/técnico: o que entraria na fatura agora (peças aprovadas do chamado) e as faturas que já existem. */
async function previa(db, ctx, chamadoId) {
    exigirStaff(ctx);
    const tenant = ctx.tenantId || 'tnt_default';
    if (!ID_RE.test(String(chamadoId || ''))) throw erro(400, 'Informe o chamado.', 'CHAMADO_OBRIGATORIO');
    const ch = await db.dbGet(`SELECT id, numero, titulo, cliente_id FROM chamados WHERE id = ? AND tenant_id = ? AND COALESCE(deleted, 0) = 0`, [chamadoId, tenant]);
    if (!ch) throw erro(404, 'Chamado não encontrado.', 'CHAMADO_NAO_ENCONTRADO');
    const pecas = await pecasDoChamado(db, tenant, chamadoId);
    const contrato = ch.cliente_id ? await db.dbGet(`SELECT id FROM contratos WHERE cliente_id = ? AND LOWER(status) = 'ativo' ORDER BY created_at DESC LIMIT 1`, [ch.cliente_id]) : null;
    const existentes = await db.dbAll(`SELECT * FROM faturas WHERE chamado_id = ? AND tenant_id = ? AND status <> 'CANCELADA' ORDER BY created_at DESC`, [chamadoId, tenant]);
    return {
        chamadoId: ch.id, titulo: ch.titulo, temCliente: !!ch.cliente_id, contratoId: contrato ? contrato.id : null,
        pecas: pecas.map((p) => ({ ...p, valorTotal: arred(p.quantidade * p.valorUnitario) })),
        totalPecas: arred(pecas.reduce((s, p) => s + p.quantidade * p.valorUnitario, 0)),
        faturas: await Promise.all(existentes.map((f) => montar(db, f))),
    };
}

/** Escritório/técnico: faturas do chamado (mais recente primeiro). */
async function doChamado(db, ctx, chamadoId) {
    exigirStaff(ctx);
    const tenant = ctx.tenantId || 'tnt_default';
    if (!ID_RE.test(String(chamadoId || ''))) throw erro(400, 'Informe o chamado.', 'CHAMADO_OBRIGATORIO');
    const linhas = await db.dbAll(`SELECT * FROM faturas WHERE chamado_id = ? AND tenant_id = ? ORDER BY created_at DESC`, [chamadoId, tenant]);
    return Promise.all(linhas.map((f) => montar(db, f)));
}

/** Escritório/técnico: cancela uma proposta que o cliente ainda não respondeu. */
async function cancelar(db, ctx, faturaId) {
    exigirStaff(ctx);
    const tenant = ctx.tenantId || 'tnt_default';
    const f = await db.dbGet(`SELECT * FROM faturas WHERE id = ? AND tenant_id = ?`, [faturaId, tenant]);
    if (!f) throw erro(404, 'Fatura não encontrada.', 'FATURA_NAO_ENCONTRADA');
    if (f.status !== 'AGUARDANDO_AUTORIZACAO') throw erro(409, 'Só dá para cancelar a proposta que o cliente ainda não respondeu.', 'FATURA_JA_RESPONDIDA');
    await db.dbRun(`UPDATE faturas SET status = 'CANCELADA', updated_at = NOW() WHERE id = ? AND status = 'AGUARDANDO_AUTORIZACAO'`, [faturaId]);
    await Auditoria.registrar(db, { acao: 'fatura_cancelada', usuarioId: ctx.usuarioId || 'desconhecido', usuarioNome: ctx.nome || '', entidade: 'fatura', entidadeId: faturaId, detalhes: { numero: f.numero_fatura } });
    return montar(db, await db.dbGet(`SELECT * FROM faturas WHERE id = ?`, [faturaId]));
}

/** Portal: faturas do cliente logado (propostas canceladas não aparecem). */
async function doCliente(db, ctx) {
    exigirCliente(ctx);
    const tenant = ctx.tenantId || 'tnt_default';
    const linhas = await db.dbAll(`SELECT * FROM faturas WHERE cliente_id = ? AND tenant_id = ? AND status <> 'CANCELADA' ORDER BY created_at DESC LIMIT 100`, [ctx.clienteId, tenant]);
    return Promise.all(linhas.map((f) => montar(db, f)));
}

async function daqueleCliente(db, ctx, faturaId) {
    exigirCliente(ctx);
    const f = await db.dbGet(`SELECT * FROM faturas WHERE id = ? AND cliente_id = ? AND tenant_id = ?`, [String(faturaId || ''), ctx.clienteId, ctx.tenantId || 'tnt_default']);
    if (!f || f.status === 'CANCELADA') throw erro(404, 'Fatura não encontrada.', 'FATURA_NAO_ENCONTRADA');
    return f;
}

async function obterDoCliente(db, ctx, faturaId) {
    return montar(db, await daqueleCliente(db, ctx, faturaId));
}

/** Portal: o cliente aprova a fatura. Ainda não gera cobrança: isso acontece quando ele escolhe como pagar. */
async function aprovar(db, ctx, faturaId) {
    const f = await daqueleCliente(db, ctx, faturaId);
    if (f.status === 'APROVADA') return montar(db, f);
    if (f.status !== 'AGUARDANDO_AUTORIZACAO') throw erro(409, 'Esta fatura não está mais aguardando a sua resposta.', 'FATURA_JA_RESPONDIDA');
    await db.dbRun(
        `UPDATE faturas SET status = 'APROVADA', data_aprovacao = NOW(), aprovado_por = ?, aprovado_por_nome = ?, updated_at = NOW()
          WHERE id = ? AND status = 'AGUARDANDO_AUTORIZACAO'`, [ctx.usuarioId || null, ctx.nome || '', f.id]);
    await Auditoria.registrar(db, { acao: 'fatura_aprovada', usuarioId: ctx.usuarioId || 'cliente', usuarioNome: ctx.nome || '', entidade: 'fatura', entidadeId: f.id, detalhes: { numero: f.numero_fatura, total: arred(f.valor_total), origem: 'portal' } });
    return montar(db, await db.dbGet(`SELECT * FROM faturas WHERE id = ?`, [f.id]));
}

/** Portal: o cliente recusa a fatura (com motivo). */
async function recusar(db, ctx, faturaId, motivo) {
    const f = await daqueleCliente(db, ctx, faturaId);
    if (f.status !== 'AGUARDANDO_AUTORIZACAO') throw erro(409, 'Esta fatura não está mais aguardando a sua resposta.', 'FATURA_JA_RESPONDIDA');
    const m = texto(motivo, 500);
    if (m.length < 3) throw erro(400, 'Conte rapidamente o motivo da recusa.', 'MOTIVO_OBRIGATORIO');
    await db.dbRun(
        `UPDATE faturas SET status = 'REPROVADA', data_reprovacao = NOW(), justificativa_reprovacao = ?, updated_at = NOW()
          WHERE id = ? AND status = 'AGUARDANDO_AUTORIZACAO'`, [m, f.id]);
    await Auditoria.registrar(db, { acao: 'fatura_recusada', usuarioId: ctx.usuarioId || 'cliente', usuarioNome: ctx.nome || '', entidade: 'fatura', entidadeId: f.id, detalhes: { numero: f.numero_fatura, motivo: m, origem: 'portal' } });
    return montar(db, await db.dbGet(`SELECT * FROM faturas WHERE id = ?`, [f.id]));
}

/**
 * Portal: o cliente escolhe como pagar a fatura aprovada. Emite a cobrança na operadora (uma por fatura; trocar a forma
 * cancela a anterior e emite outra). Dependências injetáveis para teste: deps.gateway, deps.gerente, deps.cliente.
 */
async function pagar(db, ctx, faturaId, { forma, parcelas = 1 } = {}, deps = {}) {
    const f = await daqueleCliente(db, ctx, faturaId);
    if (f.status !== 'APROVADA') throw erro(409, 'Aprove a fatura antes de escolher como pagar.', 'FATURA_NAO_APROVADA');
    if (f.pago_em) throw erro(409, 'Esta fatura já foi paga.', 'FATURA_JA_PAGA');

    const operadora = Operadoras.obter(f.operadora || Operadoras.PADRAO);
    if (!operadora || operadora.situacao !== 'ativa') throw erro(422, 'Esta operadora ainda não está integrada. Use outra forma de pagamento.', 'OPERADORA_INATIVA');
    const fm = Operadoras.forma(forma);
    if (!fm || !operadora.formas.includes(fm.id)) throw erro(400, `Forma de pagamento inválida. Use: ${operadora.formas.join(', ')}.`, 'FORMA_INVALIDA');
    const n = fm.id === 'cartao' ? Math.floor(Number(parcelas) || 1) : 1;
    if (n < 1 || n > operadora.parcelasMax) throw erro(400, `Parcelas de 1 a ${operadora.parcelasMax}.`, 'PARCELAS_INVALIDAS');

    const atual = f.cobranca_id ? await db.dbGet(`SELECT id, status, forma_pagamento, parcelas, gateway_charge_id FROM cobrancas WHERE id = ?`, [f.cobranca_id]) : null;
    if (atual && atual.status === 'PAID') throw erro(409, 'Esta fatura já foi paga.', 'FATURA_JA_PAGA');
    if (atual && ['PENDING', 'OPEN'].includes(atual.status) && atual.forma_pagamento === fm.id && Number(atual.parcelas || 1) === n) {
        return montar(db, f); // mesma escolha de antes: devolve a cobrança que já existe
    }

    const gateway = deps.gateway || await require('../pagamentos/gateways').obter(operadora.id);
    const gerente = deps.gerente || new (require('../pagamentos/CobrancaManager'))();
    const clienteParaCobranca = deps.cliente || require('../contratos/cobranca').clienteParaCobranca;
    const customer = await clienteParaCobranca(db, f.cliente_id);
    if (![11, 14].includes(String((customer.document && customer.document.identity) || '').length)) {
        throw erro(422, 'O cadastro do cliente está sem CPF/CNPJ. Peça ao escritório para completar antes do pagamento.', 'SEM_DOCUMENTO');
    }

    if (atual && ['PENDING', 'OPEN'].includes(atual.status)) {
        try { if (atual.gateway_charge_id && typeof gateway.cancelInvoice === 'function') await gateway.cancelInvoice(atual.gateway_charge_id); }
        catch (e) { console.warn('[faturas] cancelar cobrança anterior na operadora:', e.message); }
        await db.dbRun(`UPDATE cobrancas SET status = 'CANCELLED' WHERE id = ?`, [atual.id]);
    }

    const total = arred(f.valor_total);
    const r = await gerente.emitirCobranca(gateway, {
        contractId: f.id, clientId: f.cliente_id, value: total, dueDate: vencimentoPadrao(deps.agora),
        services: [{ name: `Fatura ${f.numero_fatura}`, amount: Math.round(total * 100) }], customerPayload: customer,
        billingType: fm.billing, installments: n, description: `Fatura ${f.numero_fatura} — chamado ${f.chamado_id}`, userId: ctx.usuarioId || 'cliente',
    });
    await db.dbRun(`UPDATE cobrancas SET fatura_id = ?, chamado_id_meta = ?, forma_pagamento = ?, parcelas = ? WHERE id = ?`, [f.id, f.chamado_id, fm.id, n, r.cobrancaId]);
    await db.dbRun(`UPDATE faturas SET cobranca_id = ?, forma_pagamento = ?, parcelas = ?, updated_at = NOW() WHERE id = ?`, [r.cobrancaId, fm.id, n, f.id]);
    await Auditoria.registrar(db, {
        acao: 'fatura_forma_pagamento', usuarioId: ctx.usuarioId || 'cliente', usuarioNome: ctx.nome || '', entidade: 'fatura', entidadeId: f.id,
        detalhes: { numero: f.numero_fatura, forma: fm.id, parcelas: n, cobrancaId: r.cobrancaId, operadora: operadora.id, contratoId: f.contrato_id || null },
    });
    return montar(db, await db.dbGet(`SELECT * FROM faturas WHERE id = ?`, [f.id]));
}

/** Chamado pelo webhook da operadora quando a cobrança é confirmada: marca a fatura ligada a ela como paga. */
async function marcarPagaPorCobranca(db, cobrancaId) {
    const f = await db.dbGet(`SELECT id, numero_fatura, chamado_id, pago_em FROM faturas WHERE cobranca_id = ?`, [String(cobrancaId || '')]);
    if (!f || f.pago_em) return null;
    await db.dbRun(`UPDATE faturas SET pago_em = NOW(), updated_at = NOW() WHERE id = ? AND pago_em IS NULL`, [f.id]);
    await Auditoria.registrar(db, { acao: 'fatura_paga', usuarioId: 'webhook', usuarioNome: 'Operadora', entidade: 'fatura', entidadeId: f.id, detalhes: { numero: f.numero_fatura, chamadoId: f.chamado_id, cobrancaId } });
    return f.id;
}

module.exports = { propor, previa, doChamado, cancelar, doCliente, obterDoCliente, aprovar, recusar, pagar, marcarPagaPorCobranca, pecasDoChamado, limparItens, vencimentoPadrao };
