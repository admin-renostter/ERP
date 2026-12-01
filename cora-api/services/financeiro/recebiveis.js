/**
 * Onda 2 — recebível único e caixa realizado.
 *
 * Antes havia três lugares para "dinheiro a receber/pagar" que não conversavam:
 *   - cobrancas (boletos/Pix/cartão emitidos no Cora/Asaas);
 *   - fin_contas (contas a pagar/receber do servidor, usadas pela IA);
 *   - financial_transactions (tela Financeiro, só no navegador).
 * Agora fin_contas é o livro único:
 *   - toda cobrança vira (e mantém atualizada) uma conta a receber com origem 'cobranca';
 *   - os lançamentos da tela Financeiro são contas com origem 'manual';
 *   - quando uma conta é paga, nasce a entrada/saída REALIZADA em fin_fluxo_caixa
 *     (ligada por conta_id); se o pagamento é desfeito, o caixa é estornado.
 */
const STATUS_COB = { PAID: 'pago', CANCELLED: 'cancelado', OVERDUE: 'atrasado' };
const CATEGORIA_COBRANCA = 'fcat_cob';

function erro(status, msg) { return Object.assign(new Error(msg), { status }); }
const dia = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const hoje = () => new Date().toISOString().slice(0, 10);
const num = (v) => (v == null || v === '' ? null : Number(v));
const quem = (u) => (u && (u.userName || u.nome || u.userId)) || 'sistema';

// ───────────────────────── caixa realizado ─────────────────────────
async function lancarCaixa(db, conta) {
    const ja = await db.dbGet(`SELECT id FROM fin_fluxo_caixa WHERE conta_id = ?`, [conta.id]);
    if (ja) return;
    const valor = num(conta.valor_pago) != null ? num(conta.valor_pago) : num(conta.valor_inicial);
    const data = dia(conta.data_pagamento) || hoje();
    await db.dbRun(
        `INSERT INTO fin_fluxo_caixa (tipo, categoria, descricao, valor, data, data_realizado, status, periodo, cliente_id, fornecedor, tenant_id, conta_id, origem)
         VALUES (?, ?, ?, ?, ?, ?, 'realizado', 'mensal', ?, ?, ?, ?, ?)`,
        [conta.tipo === 'pagar' ? 'saida' : 'entrada', conta.categoria || 'geral', conta.descricao, valor, data, data,
            conta.cliente_id || null, conta.fornecedor || null, conta.tenant_id || 'tnt_default', conta.id, conta.origem || 'manual']);
}
async function estornarCaixa(db, contaId) {
    await db.dbRun(`DELETE FROM fin_fluxo_caixa WHERE conta_id = ?`, [contaId]);
}
/** Aplica o efeito no caixa conforme a conta passou (ou deixou de estar) paga. */
async function efeitoNoCaixa(db, antes, depois) {
    const pagoAntes = antes && antes.status === 'pago';
    const pagoAgora = depois && depois.status === 'pago';
    if (pagoAgora && !pagoAntes) await lancarCaixa(db, depois);
    else if (!pagoAgora && pagoAntes) await estornarCaixa(db, depois.id);
    else if (pagoAgora && pagoAntes && (num(antes.valor_pago) !== num(depois.valor_pago) || dia(antes.data_pagamento) !== dia(depois.data_pagamento))) {
        await estornarCaixa(db, depois.id);
        await lancarCaixa(db, depois);
    }
}

// ───────────────────────── cobranças → contas a receber ─────────────────────────
/** Cria/atualiza a conta a receber de uma cobrança. Nunca lança erro para quem chamou. */
async function sincronizarCobranca(db, cobrancaId) {
    try {
        const cob = await db.dbGet(`SELECT * FROM cobrancas WHERE id = ?`, [cobrancaId]);
        if (!cob) return null;
        const status = STATUS_COB[cob.status] || 'aberto';
        const antes = await db.dbGet(`SELECT * FROM fin_contas WHERE cobranca_id = ?`, [cob.id]);
        if (!antes && status === 'cancelado') return null;
        const cli = cob.client_id ? await db.dbGet(`SELECT nome FROM clientes WHERE id = ?`, [cob.client_id]) : null;
        const parc = Number(cob.parcelas) > 1 ? ` em ${cob.parcelas}x` : '';
        const descricao = `Cobrança ${cli && cli.nome ? cli.nome : ''}${cob.contract_id ? ` — contrato ${cob.contract_id}` : ''}${parc}`.replace(/\s+/g, ' ').trim();
        const pago = status === 'pago';
        const valorPago = pago ? (num(cob.valor_liquido) != null ? num(cob.valor_liquido) : num(cob.valor)) : null;
        const dados = {
            valor_inicial: num(cob.valor), data_vencimento: dia(cob.data_vencimento), status,
            data_pagamento: pago ? (dia(cob.data_pagamento) || hoje()) : null, valor_pago: valorPago,
            forma_pagamento: cob.metodo_pagamento || cob.forma_pagamento || null,
        };
        if (!antes) {
            await db.dbRun(
                `INSERT INTO fin_contas (tipo, descricao, cliente_id, valor_inicial, valor_final, data_vencimento, data_pagamento, status, categoria, tenant_id,
                    origem, cobranca_id, contrato_id, chamado_id, valor_pago, forma_pagamento, atualizado_em, criado_por, atualizado_por)
                 VALUES ('receber', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cobranca', ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, 'cobrança', 'cobrança')`,
                [descricao, cob.client_id || null, dados.valor_inicial, dados.valor_inicial, dados.data_vencimento, dados.data_pagamento, status,
                    CATEGORIA_COBRANCA, cob.tenant_id || 'tnt_default', cob.id, cob.contract_id || null, cob.chamado_id_meta || null, valorPago, dados.forma_pagamento]);
        } else {
            await db.dbRun(
                `UPDATE fin_contas SET valor_inicial = ?, valor_final = ?, data_vencimento = ?, data_pagamento = ?, status = ?, valor_pago = ?,
                    forma_pagamento = COALESCE(?, forma_pagamento), descricao = ?, atualizado_em = CURRENT_TIMESTAMP, atualizado_por = 'cobrança' WHERE id = ?`,
                [dados.valor_inicial, dados.valor_inicial, dados.data_vencimento, dados.data_pagamento, status, valorPago, dados.forma_pagamento, descricao, antes.id]);
        }
        const depois = await db.dbGet(`SELECT * FROM fin_contas WHERE cobranca_id = ?`, [cob.id]);
        await efeitoNoCaixa(db, antes, depois);
        return depois;
    } catch (e) {
        console.warn('[recebiveis] cobrança', cobrancaId, 'não sincronizou:', e.message);
        return null;
    }
}

/** Rede de segurança: cobranças sem conta ou alteradas depois da última sincronização. */
async function sincronizarPendentes(db, limite = 500) {
    const rows = await db.dbAll(
        `SELECT c.id FROM cobrancas c LEFT JOIN fin_contas f ON f.cobranca_id = c.id
         WHERE (f.id IS NULL AND c.status <> 'CANCELLED') OR (f.id IS NOT NULL AND c.updated_at > f.atualizado_em)
         ORDER BY c.updated_at LIMIT ${Number(limite)}`);
    let ok = 0;
    for (const r of rows) if (await sincronizarCobranca(db, r.id)) ok++;
    return { verificadas: rows.length, sincronizadas: ok };
}

// ───────────────────────── tela Financeiro (lançamentos) ─────────────────────────
function paraLancamento(r) {
    const vencida = r.status !== 'pago' && r.data_vencimento && dia(r.data_vencimento) < hoje();
    return {
        id: r.ref_externa || ('fc_' + r.id),
        contaId: r.id,
        type: r.tipo === 'pagar' ? 'despesa' : 'receita',
        description: r.descricao,
        value: Number(r.valor_inicial),
        valuePaid: r.valor_pago != null ? Number(r.valor_pago) : null,
        dueDate: dia(r.data_vencimento),
        payDate: dia(r.data_pagamento),
        status: r.status === 'pago' ? 'pago' : (vencida ? 'vencido' : 'pendente'),
        clientId: r.cliente_id || null,
        supplierId: r.fornecedor_id || null,
        supplierName: r.fornecedor || null,
        categoryId: r.categoria || null,
        formaPagamento: r.forma_pagamento || null,
        contractId: r.contrato_id || null,
        ticketId: r.chamado_id || null,
        cobrancaId: r.cobranca_id || null,
        origem: r.origem || 'manual',
        somenteLeitura: r.origem === 'cobranca',
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
    };
}

async function listar(db, tenant) {
    const rows = await db.dbAll(
        `SELECT * FROM fin_contas WHERE COALESCE(tenant_id, 'tnt_default') = ? AND status <> 'cancelado' ORDER BY data_vencimento, id`, [tenant]);
    const lista = rows.map(paraLancamento);
    // Onda 2: situação da NFS-e das cobranças
    const ids = lista.filter((l) => l.cobrancaId).map((l) => l.cobrancaId);
    if (ids.length) {
        const notas = await require('./nfse').porCobrancas(db, ids).catch(() => ({}));
        lista.forEach((l) => { if (l.cobrancaId) l.nfse = notas[l.cobrancaId] || null; });
    }
    return lista;
}

async function acharPorRef(db, tenant, ref) {
    const m = /^fc_(\d+)$/.exec(String(ref));
    if (m) return db.dbGet(`SELECT * FROM fin_contas WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [Number(m[1]), tenant]);
    return db.dbGet(`SELECT * FROM fin_contas WHERE ref_externa = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [String(ref), tenant]);
}

function validar(t) {
    if (!t || typeof t !== 'object' || !t.id) throw erro(400, 'Lançamento sem id.');
    const v = Number(t.value);
    if (!Number.isFinite(v) || v <= 0) throw erro(400, 'O valor do lançamento deve ser maior que zero.');
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(t.dueDate || ''))) throw erro(400, 'Informe a data de vencimento.');
    if (!['receita', 'despesa'].includes(t.type)) throw erro(400, 'Tipo do lançamento inválido.');
    if (!String(t.description || '').trim()) throw erro(400, 'Informe a descrição.');
}

async function nomeFornecedor(db, tenant, id) {
    if (!id) return null;
    const r = await db.dbGet(`SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'suppliers' AND id = ?`, [tenant, id]).catch(() => null);
    const d = r && (typeof r.dados === 'string' ? JSON.parse(r.dados) : r.dados);
    return d ? (d.name || d.razaoSocial || null) : null;
}

/** Grava a diferença enviada pela tela Financeiro. `importar` = só inclui o que não existe. */
async function gravarLote(db, tenant, usuario, { upserts = [], deletes = [], importar = false } = {}) {
    if (!Array.isArray(upserts) || !Array.isArray(deletes)) throw erro(400, 'Lote inválido.');
    if (upserts.length + deletes.length > 2000) throw erro(413, 'Lote grande demais.');
    const por = quem(usuario);
    let incluidos = 0, alterados = 0, cancelados = 0, ignorados = 0;
    for (const t of upserts) {
        if (importar && /^ft\d{1,3}$/.test(String(t && t.id))) { ignorados++; continue; } // demonstração
        validar(t);
        const antes = await acharPorRef(db, tenant, t.id);
        if (antes && importar) { ignorados++; continue; }
        const status = t.status === 'pago' ? 'pago' : 'aberto';
        const payDate = status === 'pago' ? (dia(t.payDate) || hoje()) : null;
        if (antes && antes.origem === 'cobranca') {
            const mudou = Number(antes.valor_inicial) !== Number(t.value) || dia(antes.data_vencimento) !== dia(t.dueDate) ||
                (antes.status === 'pago') !== (status === 'pago') || String(antes.descricao) !== String(t.description);
            if (mudou) throw erro(403, 'Este lançamento vem de uma cobrança: valor, vencimento e baixa são controlados pela tela Cobranças (o pagamento chega pelo banco).');
            if ((t.categoryId || null) !== (antes.categoria || null)) {
                await db.dbRun(`UPDATE fin_contas SET categoria = ?, atualizado_em = CURRENT_TIMESTAMP, atualizado_por = ? WHERE id = ?`, [t.categoryId || null, por, antes.id]);
                alterados++;
            }
            continue;
        }
        const tipo = t.type === 'despesa' ? 'pagar' : 'receber';
        const fornecedor = t.supplierName || await nomeFornecedor(db, tenant, t.supplierId);
        const valorPago = status === 'pago' ? (num(t.valuePaid) || Number(t.value)) : null;
        if (!antes) {
            const ins = await db.dbRun(
                `INSERT INTO fin_contas (tipo, descricao, cliente_id, fornecedor, fornecedor_id, valor_inicial, valor_final, data_vencimento, data_pagamento, status,
                    categoria, tenant_id, origem, ref_externa, contrato_id, chamado_id, valor_pago, forma_pagamento, atualizado_em, criado_por, atualizado_por)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?)`,
                [tipo, String(t.description).trim(), t.clientId || null, fornecedor, t.supplierId || null, Number(t.value), Number(t.value), dia(t.dueDate), payDate, status,
                    t.categoryId || null, tenant, String(t.id), t.contractId || null, t.ticketId || null, valorPago, t.formaPagamento || null, por, por]);
            const depois = await db.dbGet(`SELECT * FROM fin_contas WHERE id = ?`, [ins.lastID]);
            await efeitoNoCaixa(db, null, depois);
            incluidos++;
        } else {
            await db.dbRun(
                `UPDATE fin_contas SET tipo = ?, descricao = ?, cliente_id = ?, fornecedor = ?, fornecedor_id = ?, valor_inicial = ?, valor_final = ?, data_vencimento = ?,
                    data_pagamento = ?, status = ?, categoria = ?, contrato_id = ?, chamado_id = ?, valor_pago = ?, forma_pagamento = ?,
                    atualizado_em = CURRENT_TIMESTAMP, atualizado_por = ? WHERE id = ?`,
                [tipo, String(t.description).trim(), t.clientId || null, fornecedor, t.supplierId || null, Number(t.value), Number(t.value), dia(t.dueDate),
                    payDate, status, t.categoryId || null, t.contractId || null, t.ticketId || null, valorPago, t.formaPagamento || null, por, antes.id]);
            const depois = await db.dbGet(`SELECT * FROM fin_contas WHERE id = ?`, [antes.id]);
            await efeitoNoCaixa(db, antes, depois);
            alterados++;
        }
    }
    for (const ref of deletes) {
        const antes = await acharPorRef(db, tenant, ref);
        if (!antes) continue;
        if (antes.origem === 'cobranca') throw erro(403, 'Este lançamento vem de uma cobrança: cancele a cobrança na tela Cobranças.');
        await db.dbRun(`UPDATE fin_contas SET status = 'cancelado', atualizado_em = CURRENT_TIMESTAMP, atualizado_por = ? WHERE id = ?`, [por, antes.id]);
        await estornarCaixa(db, antes.id);
        cancelados++;
    }
    return { incluidos, alterados, cancelados, ignorados };
}

// ───────────────────────── conciliação ─────────────────────────
/**
 * Confere se banco (cobranças), contas e caixa batem no período.
 * Diferenças apontam o que precisa de atenção (e o que é taxa do banco).
 */
async function conciliacao(db, tenant, { inicio, fim } = {}) {
    const ini = dia(inicio) || `${hoje().slice(0, 8)}01`;
    const fi = dia(fim) || hoje();
    const T = [tenant];
    const pagasBanco = await db.dbAll(
        `SELECT c.id, c.valor, c.valor_liquido, c.data_pagamento, c.gateway_provider, f.id AS conta_id, f.status AS conta_status
         FROM cobrancas c LEFT JOIN fin_contas f ON f.cobranca_id = c.id
         WHERE COALESCE(c.tenant_id, 'tnt_default') = ? AND c.status = 'PAID' AND CAST(c.data_pagamento AS DATE) BETWEEN ? AND ?`, [...T, ini, fi]);
    const semBaixa = pagasBanco.filter(r => !r.conta_id || r.conta_status !== 'pago');
    const baixaSemBanco = await db.dbAll(
        `SELECT f.id, f.descricao, f.valor_pago, f.data_pagamento, c.status AS cobranca_status FROM fin_contas f JOIN cobrancas c ON c.id = f.cobranca_id
         WHERE COALESCE(f.tenant_id, 'tnt_default') = ? AND f.status = 'pago' AND c.status <> 'PAID'`, T);
    const pagasSemCaixa = await db.dbAll(
        `SELECT f.id, f.descricao, f.tipo, f.valor_pago, f.data_pagamento FROM fin_contas f LEFT JOIN fin_fluxo_caixa x ON x.conta_id = f.id
         WHERE COALESCE(f.tenant_id, 'tnt_default') = ? AND f.status = 'pago' AND x.id IS NULL AND f.data_pagamento BETWEEN ? AND ?`, [...T, ini, fi]);
    const caixa = await db.dbGet(
        `SELECT COALESCE(SUM(CASE WHEN tipo = 'entrada' THEN valor ELSE 0 END), 0) AS entradas,
                COALESCE(SUM(CASE WHEN tipo = 'saida' THEN valor ELSE 0 END), 0) AS saidas
         FROM fin_fluxo_caixa WHERE COALESCE(tenant_id, 'tnt_default') = ? AND status = 'realizado' AND data_realizado BETWEEN ? AND ?`, [...T, ini, fi]);
    const bruto = pagasBanco.reduce((s, r) => s + Number(r.valor || 0), 0);
    const liquido = pagasBanco.reduce((s, r) => s + Number(r.valor_liquido != null ? r.valor_liquido : r.valor || 0), 0);
    const arred = (v) => Math.round(Number(v) * 100) / 100;
    return {
        periodo: { inicio: ini, fim: fi },
        banco: { cobrancas_pagas: pagasBanco.length, valor_bruto: arred(bruto), valor_liquido: arred(liquido), taxas: arred(bruto - liquido) },
        caixa: { entradas: arred(caixa.entradas), saidas: arred(caixa.saidas), saldo: arred(caixa.entradas - caixa.saidas) },
        divergencias: {
            pagas_no_banco_sem_baixa: semBaixa.map(r => ({ cobranca: r.id, valor: Number(r.valor), pago_em: dia(r.data_pagamento) })),
            baixadas_sem_pagamento_no_banco: baixaSemBanco.map(r => ({ conta: r.id, descricao: r.descricao, cobranca_status: r.cobranca_status })),
            pagas_sem_caixa: pagasSemCaixa.map(r => ({ conta: r.id, descricao: r.descricao, valor: Number(r.valor_pago), pago_em: dia(r.data_pagamento) })),
        },
        ok: !semBaixa.length && !baixaSemBanco.length && !pagasSemCaixa.length,
    };
}

/** Corrige o que a conciliação aponta e tem correção automática (sincroniza cobranças e lança caixa faltante). */
async function corrigir(db, tenant) {
    const s = await sincronizarPendentes(db);
    const faltam = await db.dbAll(
        `SELECT f.* FROM fin_contas f LEFT JOIN fin_fluxo_caixa x ON x.conta_id = f.id
         WHERE COALESCE(f.tenant_id, 'tnt_default') = ? AND f.status = 'pago' AND x.id IS NULL`, [tenant]);
    for (const f of faltam) await lancarCaixa(db, f);
    return { ...s, caixa_lancado: faltam.length };
}

module.exports = { sincronizarCobranca, sincronizarPendentes, listar, gravarLote, conciliacao, corrigir, paraLancamento, CATEGORIA_COBRANCA };
