'use strict';
/**
 * Estoque no servidor (Fase 3, PR 3.1 do plano de melhoria continua).
 *
 * Antes, o saldo (`currentStock`) era alterado no navegador e gravado em /api/colecoes: nada impedia saldo negativo,
 * duas pessoas baixando a mesma peca ao mesmo tempo, nem uma movimentacao sem origem. Aqui as regras ficam num lugar so:
 *
 *   - o saldo nunca fica negativo (saida maior que o saldo e recusada com 409);
 *   - toda movimentacao tem tipo, quantidade, origem, quem fez e o saldo antes/depois;
 *   - cada pedido leva um `uid`: repetir o mesmo pedido (rede lenta, toque duplo) nao baixa duas vezes;
 *   - cada tipo de movimentacao exige um papel (entrada e saida fora de chamado so a gestao; ajuste so o admin).
 *
 * A linha do produto e travada (SELECT ... FOR UPDATE) dentro de uma transacao: pedidos simultaneos da mesma peca
 * entram em fila, um de cada vez. Por isso so roda em PostgreSQL (db.transacao). A auditoria e gravada DEPOIS do COMMIT,
 * porque uma falha dentro da transacao a derrubaria inteira.
 *
 * Os dados continuam em erp_colecoes (colecoes inventory e stock_movements) ate a migracao do PR 3.6; o formato do
 * registro e o mesmo que as telas e o app do tecnico ja leem.
 */
const crypto = require('crypto');
const Auditoria = require('./auditoria');

const GESTAO = ['superadmin', 'admin', 'financeiro'];
const STAFF = [...GESTAO, 'tech'];
const ADMIN = ['superadmin', 'admin'];

const TIPOS = {
    saida: { origens: ['chamado', 'perda', 'uso_interno', 'devolucao_fornecedor'], sinal: -1 },
    entrada: { origens: ['compra', 'devolucao_cliente', 'saldo_inicial', 'inventario'], sinal: 1 },
    ajuste: { origens: ['inventario', 'correcao'], sinal: 0 },
};
const ID_RE = /^[A-Za-z0-9_.:-]{2,80}$/;
const UID_RE = /^[A-Za-z0-9_.:-]{8,80}$/;
const LIMITE = 1000000;

function erro(status, mensagem, codigo) {
    return Object.assign(new Error(mensagem), { status, code: codigo });
}
const papelDe = (u) => (u && (u.role === 'tecnico' ? 'tech' : u.role)) || '';
const arredondar = (n) => Math.round(n * 1000) / 1000;

/** Quem pode fazer o que: chamado = equipe (inclui tecnico); saida fora de chamado e entrada = gestao; ajuste = admin. */
function exigirPapel(tipo, origemTipo, usuario) {
    const papel = papelDe(usuario);
    const permitidos = tipo === 'ajuste' ? ADMIN : (tipo === 'saida' && origemTipo === 'chamado') ? STAFF : GESTAO;
    if (!permitidos.includes(papel)) throw erro(403, 'Seu perfil não tem permissão para esta movimentação de estoque.', 'SEM_PERMISSAO');
}

function validar(p) {
    if (!p || typeof p !== 'object') throw erro(400, 'Pedido inválido.', 'PEDIDO_INVALIDO');
    const tipo = String(p.tipo || '');
    if (!TIPOS[tipo]) throw erro(400, 'Tipo de movimentação inválido (use entrada, saida ou ajuste).', 'TIPO_INVALIDO');
    if (!ID_RE.test(String(p.produtoId || ''))) throw erro(400, 'Informe a peça (produtoId).', 'PRODUTO_INVALIDO');
    if (!UID_RE.test(String(p.uid || ''))) throw erro(400, 'Informe um identificador único do pedido (uid, de 8 a 80 caracteres).', 'UID_INVALIDO');
    const origem = p.origem || {};
    const origemTipo = String(origem.tipo || '');
    if (!TIPOS[tipo].origens.includes(origemTipo)) {
        throw erro(400, `Origem inválida para ${tipo}. Use: ${TIPOS[tipo].origens.join(', ')}.`, 'ORIGEM_INVALIDA');
    }
    const origemId = origem.id == null ? '' : String(origem.id);
    if (origemTipo === 'chamado' && !ID_RE.test(origemId)) throw erro(400, 'Informe o chamado da saída (origem.id).', 'CHAMADO_OBRIGATORIO');
    const q = Number(p.quantidade);
    if (!Number.isFinite(q) || q === 0 || Math.abs(q) > LIMITE) throw erro(400, 'Quantidade inválida.', 'QUANTIDADE_INVALIDA');
    if (Math.abs(q * 1000 - Math.round(q * 1000)) > 1e-6) throw erro(400, 'A quantidade aceita no máximo 3 casas decimais.', 'QUANTIDADE_INVALIDA');
    if (tipo !== 'ajuste' && q < 0) throw erro(400, 'Em entrada e saída a quantidade é positiva; o sentido vem do tipo.', 'QUANTIDADE_INVALIDA');
    const motivo = String(p.motivo || '').trim().slice(0, 500);
    if (tipo === 'ajuste' && motivo.length < 3) throw erro(400, 'Todo ajuste de estoque precisa de um motivo.', 'MOTIVO_OBRIGATORIO');
    return { tipo, origemTipo, origemId, quantidade: arredondar(q), motivo };
}

// Campos que quem chama pode acrescentar ao registro (o app do tecnico, por exemplo). O resto do registro
// (id, peca, tipo, quantidade, saldos, data e autor) e sempre do servico e nao se sobrescreve.
const EXTRAS_PERMITIDOS = ['origem', 'ticketNum', 'technicianId', 'technicianName', 'supplierName', 'purchaseOrderId'];
function extrasPermitidos(extras) {
    const o = {};
    if (extras && typeof extras === 'object') {
        for (const k of EXTRAS_PERMITIDOS) if (extras[k] !== undefined) o[k] = extras[k];
    }
    return o;
}

const idDaMovimentacao = (tenant, usuarioId, uid) =>
    'sm_' + crypto.createHash('sha256').update(`${tenant}:${usuarioId}:${uid}`).digest('hex').slice(0, 24);

/**
 * Movimenta o estoque de uma peca. `ctx` = { tenantId, usuarioId, nome, papel }.
 * Devolve { movimentacao, saldoAntes, saldoDepois, repetido }.
 *
 * Opcoes extras do pedido (todas opcionais):
 *   - precoUnitario: preco gravado na saida de chamado (padrao: o custo da peca);
 *   - extras: campos a mais no registro, so os de EXTRAS_PERMITIDOS;
 *   - antesDeGravar(tx): roda DENTRO da transacao, depois das validacoes e antes de gravar o saldo. Serve para uma
 *     regra de quem chama valer junto (ex.: dar baixa no pedido de compra). Se lancar erro, nada fica gravado; num
 *     pedido repetido ela nao roda de novo.
 */
async function movimentar(db, ctx, pedido) {
    if (!db || typeof db.transacao !== 'function') throw erro(503, 'O estoque no servidor exige o banco PostgreSQL.', 'SEM_TRANSACAO');
    const v = validar(pedido);
    const usuario = { role: ctx.papel };
    exigirPapel(v.tipo, v.origemTipo, usuario);
    const tenant = ctx.tenantId || 'tnt_default';
    const quem = ctx.usuarioId || 'desconhecido';
    const movId = idDaMovimentacao(tenant, quem, pedido.uid);

    const feito = await db.transacao(async (tx) => {
        // 1) trava a peca: quem chegar depois espera aqui ate esta transacao terminar
        const produto = await tx.dbGet(
            `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'inventory' AND id = ? AND excluido_em IS NULL FOR UPDATE`,
            [tenant, String(pedido.produtoId)]);
        if (!produto) throw erro(404, 'Peça não encontrada.', 'PRODUTO_NAO_ENCONTRADO');

        // 2) mesmo pedido repetido: devolve o resultado anterior, sem mexer no saldo
        const anterior = await tx.dbGet(
            `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'stock_movements' AND id = ?`, [tenant, movId]);
        if (anterior) {
            const m = anterior.dados;
            return { movimentacao: m, saldoAntes: m.balanceBefore, saldoDepois: m.balanceAfter, repetido: true };
        }

        // 3) chamado precisa existir (e ser deste tenant) para receber uma saida
        if (v.origemTipo === 'chamado') {
            const ch = await tx.dbGet(
                `SELECT id FROM chamados WHERE id = ? AND tenant_id = ? AND COALESCE(deleted, 0) = 0`, [v.origemId, tenant]);
            if (!ch) throw erro(404, 'Chamado não encontrado.', 'CHAMADO_NAO_ENCONTRADO');
        }

        // 4) regra principal: o saldo nunca fica negativo
        const p = produto.dados;
        const antes = Number(p.currentStock) || 0;
        const delta = v.tipo === 'ajuste' ? v.quantidade : v.quantidade * TIPOS[v.tipo].sinal;
        const depois = arredondar(antes + delta);
        if (depois < 0) {
            throw erro(409, `Saldo insuficiente de ${p.name || p.sku || pedido.produtoId}: há ${antes} e a saída pede ${Math.abs(delta)}.`, 'SALDO_INSUFICIENTE');
        }

        const agora = new Date().toISOString();
        const mov = {
            id: movId,
            productId: String(pedido.produtoId),
            productName: p.name || '',
            productSku: p.sku || '',
            type: v.tipo,
            quantity: delta,
            balanceBefore: antes,
            balanceAfter: depois,
            origem: v.origemTipo,
            origemId: v.origemId,
            notes: v.motivo,
            createdAt: agora,
            createdBy: quem,
            createdByName: ctx.nome || '',
        };
        if (v.origemTipo === 'chamado') { mov.ticketId = v.origemId; mov.status = 'pendente'; mov.unitPrice = Number(p.costPrice) || 0; }
        if (v.origemTipo === 'chamado' && pedido.precoUnitario != null && Number.isFinite(Number(pedido.precoUnitario))) mov.unitPrice = Number(pedido.precoUnitario);
        if (v.tipo === 'entrada') {
            if (pedido.fornecedorId) mov.supplierId = String(pedido.fornecedorId).slice(0, 80);
            if (pedido.notaFiscal) mov.invoiceNumber = String(pedido.notaFiscal).slice(0, 60);
            if (Number.isFinite(Number(pedido.custoUnitario))) mov.unitCost = Number(pedido.custoUnitario);
        }
        Object.assign(mov, extrasPermitidos(pedido.extras));

        // 4b) regra de quem chama que precisa valer na mesma transacao (ex.: baixa no pedido de compra)
        if (typeof pedido.antesDeGravar === 'function') await pedido.antesDeGravar(tx);

        // 5) grava saldo e historico na mesma transacao: ou os dois, ou nenhum
        await tx.dbRun(
            `UPDATE erp_colecoes SET dados = jsonb_set(dados, '{currentStock}', to_jsonb(?::numeric)), atualizado_por = ?, atualizado_em = NOW()
             WHERE tenant_id = ? AND colecao = 'inventory' AND id = ?`,
            [depois, quem, tenant, String(pedido.produtoId)]);
        await tx.dbRun(
            `INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por, criado_em, atualizado_em)
             VALUES (?, 'stock_movements', ?, ?::jsonb, ?, ?, NOW(), NOW())`,
            [tenant, movId, JSON.stringify(mov), quem, quem]);
        return { movimentacao: mov, saldoAntes: antes, saldoDepois: depois, repetido: false };
    });

    // auditoria depois do COMMIT (best-effort: o servico de auditoria engole a propria falha)
    if (!feito.repetido) {
        await Auditoria.registrar(db, {
            acao: 'estoque_movimentacao', usuarioId: quem, usuarioNome: ctx.nome || '',
            entidade: 'produto', entidadeId: String(pedido.produtoId),
            detalhes: { tipo: v.tipo, quantidade: v.quantidade, origem: v.origemTipo, origemId: v.origemId, saldoAntes: feito.saldoAntes, saldoDepois: feito.saldoDepois, movimentacaoId: movId },
        });
    }
    return feito;
}

/**
 * Fase 3.5: ao fechar o chamado, as pecas que ficaram PENDENTES (o cliente nao decidiu) voltam ao estoque.
 * Antes o navegador somava o saldo de cada peca e gravava de volta; agora o servidor faz tudo numa transacao so:
 * trava as pecas (sempre na mesma ordem, para duas pessoas nao se travarem), devolve o saldo e marca a movimentacao
 * como expirada. Repetir a chamada e inofensivo: o que ja foi devolvido nao e pendente e nao e devolvido de novo.
 * Devolve { chamadoId, devolvidas: [{ movimentacaoId, produtoId, produtoNome, quantidade, saldoAntes, saldoDepois }], total }.
 */
async function devolverPendentes(db, ctx, chamadoId, opcoes = {}) {
    if (!db || typeof db.transacao !== 'function') throw erro(503, 'O estoque no servidor exige o banco PostgreSQL.', 'SEM_TRANSACAO');
    const id = String(chamadoId || '');
    if (!ID_RE.test(id)) throw erro(400, 'Informe o chamado.', 'CHAMADO_OBRIGATORIO');
    if (!STAFF.includes(papelDe({ role: ctx.papel }))) throw erro(403, 'Seu perfil não tem permissão para mexer no estoque do chamado.', 'SEM_PERMISSAO');
    const tenant = ctx.tenantId || 'tnt_default';
    const quem = ctx.usuarioId || 'desconhecido';
    const motivo = String((opcoes && opcoes.motivo) || '').trim().slice(0, 200) || 'Chamado fechado sem aprovação';

    const feito = await db.transacao(async (tx) => {
        const ch = await tx.dbGet(
            `SELECT id FROM chamados WHERE id = ? AND tenant_id = ? AND COALESCE(deleted, 0) = 0`, [id, tenant]);
        if (!ch) throw erro(404, 'Chamado não encontrado.', 'CHAMADO_NAO_ENCONTRADO');

        const pendentes = await tx.dbAll(
            `SELECT id, dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'stock_movements' AND excluido_em IS NULL
               AND dados->>'ticketId' = ? AND dados->>'type' = 'saida' AND dados->>'status' = 'pendente'
               AND COALESCE(dados->>'estornado', 'false') <> 'true'
             ORDER BY dados->>'productId', id FOR UPDATE`, [tenant, id]);

        const agora = new Date().toISOString();
        const devolvidas = [];
        for (const linha of pendentes) {
            const m = linha.dados || {};
            const n = arredondar(Math.abs(Number(m.quantity) || 0));
            let antes = null;
            let depois = null;
            const produto = m.productId
                ? await tx.dbGet(
                    `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'inventory' AND id = ? AND excluido_em IS NULL FOR UPDATE`,
                    [tenant, String(m.productId)])
                : null;
            if (produto) {
                antes = Number(produto.dados.currentStock) || 0;
                depois = arredondar(antes + n);
                await tx.dbRun(
                    `UPDATE erp_colecoes SET dados = jsonb_set(dados, '{currentStock}', to_jsonb(?::numeric)), atualizado_por = ?, atualizado_em = NOW()
                     WHERE tenant_id = ? AND colecao = 'inventory' AND id = ?`,
                    [depois, quem, tenant, String(m.productId)]);
            }
            await tx.dbRun(
                `UPDATE erp_colecoes SET dados = dados || ?::jsonb, atualizado_por = ?, atualizado_em = NOW()
                 WHERE tenant_id = ? AND colecao = 'stock_movements' AND id = ?`,
                [JSON.stringify({ status: 'expirado', estornado: true, estornadoEm: agora, motivo }), quem, tenant, String(linha.id)]);
            devolvidas.push({
                movimentacaoId: String(linha.id), produtoId: m.productId ? String(m.productId) : null, produtoNome: m.productName || '',
                quantidade: n, saldoAntes: antes, saldoDepois: depois,
            });
        }
        return { chamadoId: id, devolvidas, total: devolvidas.length };
    });

    if (feito.total) {
        await Auditoria.registrar(db, {
            acao: 'estoque_devolucao_chamado', usuarioId: quem, usuarioNome: ctx.nome || '',
            entidade: 'chamado', entidadeId: id,
            detalhes: { motivo, itens: feito.devolvidas },
        });
    }
    return feito;
}

/** Resumo da peca e as ultimas movimentacoes dela (mais recentes primeiro). */
async function historico(db, ctx, produtoId, { limite = 50 } = {}) {
    if (!ID_RE.test(String(produtoId || ''))) throw erro(400, 'Peça inválida.', 'PRODUTO_INVALIDO');
    if (!STAFF.includes(papelDe({ role: ctx.papel }))) throw erro(403, 'Seu perfil não pode ver o estoque.', 'SEM_PERMISSAO');
    const tenant = ctx.tenantId || 'tnt_default';
    const p = await db.dbGet(
        `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'inventory' AND id = ? AND excluido_em IS NULL`, [tenant, String(produtoId)]);
    if (!p) throw erro(404, 'Peça não encontrada.', 'PRODUTO_NAO_ENCONTRADO');
    const n = Math.min(Math.max(parseInt(limite, 10) || 50, 1), 200);
    const movs = await db.dbAll(
        `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'stock_movements' AND excluido_em IS NULL AND dados->>'productId' = ?
         ORDER BY dados->>'createdAt' DESC LIMIT ?`, [tenant, String(produtoId), n]);
    const d = p.dados;
    return {
        produto: { id: String(produtoId), nome: d.name || '', sku: d.sku || '', saldo: Number(d.currentStock) || 0, minimo: Number(d.minStock) || 0 },
        movimentacoes: movs.map((m) => m.dados),
    };
}

module.exports = { movimentar, historico, devolverPendentes, validar, exigirPapel, idDaMovimentacao, extrasPermitidos, TIPOS };
