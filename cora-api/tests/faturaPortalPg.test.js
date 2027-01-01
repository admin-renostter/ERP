'use strict';
// Fatura do chamado em PostgreSQL de verdade: proposta do técnico (peças aprovadas + mão de obra), aprovação do cliente no portal
// e escolha Pix/boleto/cartão com cobrança separada (cliente avulso ou com contrato). A operadora é simulada.
// Sem TEST_DATABASE_URL os testes são pulados.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Faturas, Operadoras;
const tenant = 'tnt_default';
const tecnico = { tenantId: tenant, usuarioId: 'u_fat1', nome: 'Tec Fatura', papel: 'tecnico' };
const clienteCtx = (id = 'cli_fat1') => ({ tenantId: tenant, clienteId: id, usuarioId: 'pu_' + id, nome: 'Cliente ' + id, papel: 'cliente' });
const criadas = [];
const canceladas = [];
let seq = 0;

const gatewayFalso = { cancelInvoice: async (id) => { canceladas.push(id); } };
const gerenteFalso = {
    emitirCobranca: async (gw, p) => {
        const id = 'cob_fat' + (++seq);
        await db.dbRun(
            `INSERT INTO cobrancas (id, contract_id, client_id, gateway_provider, gateway_charge_id, valor, data_vencimento, status, link_pagamento, pix_qrcode)
             VALUES (?, ?, ?, 'asaas', ?, ?, ?, 'PENDING', ?, ?)`,
            [id, p.contractId, p.clientId, 'pay_' + id, p.value, p.dueDate, 'https://sandbox.exemplo.test/' + id, p.billingType === 'PIX' ? '00020126-copia-e-cola' : null]);
        criadas.push(p);
        return { success: true, cobrancaId: id };
    },
};
const deps = { gateway: gatewayFalso, gerente: gerenteFalso, agora: new Date('2027-01-02T12:00:00Z') };

let n = 7000;
async function chamado(clienteId = 'cli_fat1') {
    const id = 'ch_fat' + (++n);
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero, tenant_id, deleted) VALUES (?, ?, 'u_fat1', 'Ar sem gelar', 'Em Andamento', ?, ?, 0)`, [id, clienteId, String(n), tenant]);
    return id;
}
async function peca(chamadoId, { nome, qtd, preco, status = 'aprovado', estornado = false }) {
    const id = 'mv_fat' + (++n);
    await db.dbRun(
        `INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por) VALUES (?, 'stock_movements', ?, ?::jsonb, 'u_fat1', 'u_fat1')`,
        [tenant, id, JSON.stringify({ ticketId: chamadoId, type: 'saida', status, estornado, quantity: -qtd, productName: nome, unitPrice: preco })]);
}
const fatura = (id) => db.dbGet(`SELECT * FROM faturas WHERE id = ?`, [id]);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Faturas = require('../services/faturas/faturas');
    Operadoras = require('../services/pagamentos/operadoras');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco, cnpj_cpf, email) VALUES ('cli_fat1', 'Cliente Avulso', 'Avulso', 'Rua A, 1', '52998224725', 'avulso@exemplo.test')`);
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco, cnpj_cpf, email) VALUES ('cli_fat2', 'Cliente Contrato', 'Contrato', 'Rua B, 2', '11222333000181', 'contrato@exemplo.test')`);
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco, email) VALUES ('cli_fat3', 'Cliente Sem Documento', 'Sem doc', 'Rua C, 3', 'semdoc@exemplo.test')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, status) VALUES ('ct_fat2', 'cli_fat2', 'Manutenção mensal', 'Ativo')`);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, role, ativo) VALUES ('u_fat1', 'Tec Fatura', 'Tec Fatura', 'tech', 1)`);
});
after(async () => { if (banco) await banco.descartar(); });

T('fatura: a proposta soma só as peças aprovadas e a mão de obra, e o servidor calcula o total', async () => {
    const ch = await chamado();
    await peca(ch, { nome: 'Capacitor 35uF', qtd: 2, preco: 45.5 });
    await peca(ch, { nome: 'Gás R410A', qtd: 1, preco: 120 });
    await peca(ch, { nome: 'Peça pendente', qtd: 1, preco: 999, status: 'pendente' });
    await peca(ch, { nome: 'Peça estornada', qtd: 1, preco: 888, estornado: true });
    const f = await Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 80.25, observacoes: 'Troca do capacitor' });
    assert.equal(f.status, 'AGUARDANDO_AUTORIZACAO');
    assert.match(f.numero, /^FAT-\d{4}-\d{4}$/);
    assert.equal(f.valorTotal, 291.25); // 2 x 45,50 + 120 + 80,25
    assert.deepEqual(f.itens.map((i) => i.descricao), ['Capacitor 35uF', 'Gás R410A', 'Mão de obra']);
    assert.equal(f.contratoId, null, 'cliente avulso não tem contrato');
    assert.deepEqual(f.opcoesDePagamento.formas.map((x) => x.id), ['pix', 'boleto', 'cartao']);
});

T('fatura: o técnico pode ajustar os itens, mas valores inválidos são recusados', async () => {
    const ch = await chamado();
    const f = await Faturas.propor(db, tecnico, { chamadoId: ch, itens: [{ descricao: 'Serviço extra', quantidade: 2, valorUnitario: 50, tipo: 'servico' }] });
    assert.equal(f.valorTotal, 100);
    await assert.rejects(() => Faturas.propor(db, tecnico, { chamadoId: ch, itens: [{ descricao: 'Ruim', quantidade: 0, valorUnitario: 10 }] }), (e) => e.code === 'ITEM_QUANTIDADE');
    await assert.rejects(() => Faturas.propor(db, tecnico, { chamadoId: ch, itens: [{ descricao: 'Ruim', quantidade: 1, valorUnitario: -5 }] }), (e) => e.code === 'ITEM_VALOR');
    const vazio = await chamado();
    await assert.rejects(() => Faturas.propor(db, tecnico, { chamadoId: vazio }), (e) => e.code === 'NADA_A_COBRAR');
});

T('fatura: nova proposta cancela a anterior que o cliente ainda não respondeu; cliente não monta fatura', async () => {
    const ch = await chamado();
    const a = await Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 100 });
    const b = await Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 150 });
    assert.equal((await fatura(a.id)).status, 'CANCELADA');
    assert.equal(b.valorTotal, 150);
    await assert.rejects(() => Faturas.propor(db, clienteCtx(), { chamadoId: ch, maoDeObra: 1 }), (e) => e.status === 403);
    const lista = await Faturas.doCliente(db, clienteCtx());
    assert.equal(lista.some((f) => f.id === a.id), false, 'proposta cancelada não aparece no portal');
    assert.equal(lista.some((f) => f.id === b.id), true);
});

T('fatura: cliente com contrato ativo tem a fatura ligada ao contrato', async () => {
    const ch = await chamado('cli_fat2');
    const f = await Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 200 });
    assert.equal(f.contratoId, 'ct_fat2');
});

T('fatura: só o dono vê; aprovar é repetível; recusar pede motivo e não vale depois de aprovar', async () => {
    const ch = await chamado();
    const f = await Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 100 });
    await assert.rejects(() => Faturas.obterDoCliente(db, clienteCtx('cli_fat2'), f.id), (e) => e.status === 404, 'outro cliente não enxerga');
    await assert.rejects(() => Faturas.aprovar(db, clienteCtx('cli_fat2'), f.id), (e) => e.status === 404);
    const ap = await Faturas.aprovar(db, clienteCtx(), f.id);
    assert.equal(ap.status, 'APROVADA');
    assert.ok(ap.aprovadoEm);
    assert.equal((await Faturas.aprovar(db, clienteCtx(), f.id)).status, 'APROVADA', 'aprovar de novo não quebra');
    await assert.rejects(() => Faturas.recusar(db, clienteCtx(), f.id, 'mudei de ideia'), (e) => e.code === 'FATURA_JA_RESPONDIDA');
    await assert.rejects(() => Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 5 }), (e) => e.code === 'FATURA_APROVADA');
    const ch2 = await chamado();
    const g = await Faturas.propor(db, tecnico, { chamadoId: ch2, maoDeObra: 100 });
    await assert.rejects(() => Faturas.recusar(db, clienteCtx(), g.id, ''), (e) => e.code === 'MOTIVO_OBRIGATORIO');
    const rec = await Faturas.recusar(db, clienteCtx(), g.id, 'Valor acima do combinado');
    assert.equal(rec.status, 'REPROVADA');
    assert.equal(rec.motivoRecusa, 'Valor acima do combinado');
});

T('fatura: pagar exige aprovação, valida forma e parcelas e emite uma cobrança separada por fatura', async () => {
    const ch = await chamado();
    const f = await Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 300 });
    await assert.rejects(() => Faturas.pagar(db, clienteCtx(), f.id, { forma: 'pix' }, deps), (e) => e.code === 'FATURA_NAO_APROVADA');
    await Faturas.aprovar(db, clienteCtx(), f.id);
    await assert.rejects(() => Faturas.pagar(db, clienteCtx(), f.id, { forma: 'dinheiro' }, deps), (e) => e.code === 'FORMA_INVALIDA');
    await assert.rejects(() => Faturas.pagar(db, clienteCtx(), f.id, { forma: 'cartao', parcelas: 13 }, deps), (e) => e.code === 'PARCELAS_INVALIDAS');
    const antes = criadas.length;
    const pix = await Faturas.pagar(db, clienteCtx(), f.id, { forma: 'pix' }, deps);
    assert.equal(criadas.length, antes + 1);
    const p = criadas[criadas.length - 1];
    assert.equal(p.contractId, f.id, 'a cobrança é da fatura, não do contrato');
    assert.equal(p.billingType, 'PIX');
    assert.equal(p.value, 300);
    assert.equal(p.dueDate, '2027-01-05');
    assert.equal(pix.formaPagamento, 'pix');
    assert.equal(pix.cobranca.status, 'PENDING');
    assert.equal(pix.cobranca.pixCopiaECola, '00020126-copia-e-cola');
    const cob = await db.dbGet(`SELECT fatura_id, chamado_id_meta FROM cobrancas WHERE id = ?`, [pix.cobranca.id]);
    assert.equal(cob.fatura_id, f.id);
    assert.equal(cob.chamado_id_meta, ch);

    const repetido = await Faturas.pagar(db, clienteCtx(), f.id, { forma: 'pix' }, deps);
    assert.equal(criadas.length, antes + 1, 'mesma escolha não emite outra cobrança');
    assert.equal(repetido.cobranca.id, pix.cobranca.id);

    const cartao = await Faturas.pagar(db, clienteCtx(), f.id, { forma: 'cartao', parcelas: 3 }, deps);
    assert.equal(criadas.length, antes + 2, 'trocar a forma emite outra cobrança');
    assert.equal(criadas[criadas.length - 1].billingType, 'CREDIT_CARD');
    assert.equal(criadas[criadas.length - 1].installments, 3);
    assert.notEqual(cartao.cobranca.id, pix.cobranca.id);
    assert.equal(cartao.parcelas, 3);
    assert.equal((await db.dbGet(`SELECT status FROM cobrancas WHERE id = ?`, [pix.cobranca.id])).status, 'CANCELLED', 'a cobrança antiga é cancelada');
    assert.ok(canceladas.includes('pay_' + pix.cobranca.id), 'e cancelada na operadora');
});

T('fatura: fatura de cliente com contrato gera cobrança própria, sem tocar no contrato', async () => {
    const ch = await chamado('cli_fat2');
    const f = await Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 90 });
    await Faturas.aprovar(db, clienteCtx('cli_fat2'), f.id);
    const r = await Faturas.pagar(db, clienteCtx('cli_fat2'), f.id, { forma: 'boleto' }, deps);
    assert.equal(r.contratoId, 'ct_fat2');
    assert.equal(r.cobranca.forma, 'boleto');
    assert.equal(criadas[criadas.length - 1].billingType, 'BOLETO');
    assert.equal(criadas[criadas.length - 1].contractId, f.id);
    const doContrato = await db.dbAll(`SELECT id FROM cobrancas WHERE contract_id = 'ct_fat2'`);
    assert.equal(doContrato.length, 0, 'nada entra na cobrança do contrato');
});

T('fatura: cliente sem CPF/CNPJ e operadora ainda não integrada são recusados com explicação', async () => {
    const ch = await chamado('cli_fat3');
    const f = await Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 50 });
    await Faturas.aprovar(db, clienteCtx('cli_fat3'), f.id);
    await assert.rejects(() => Faturas.pagar(db, clienteCtx('cli_fat3'), f.id, { forma: 'pix' }, deps), (e) => e.code === 'SEM_DOCUMENTO');
    const ch2 = await chamado();
    const g = await Faturas.propor(db, tecnico, { chamadoId: ch2, maoDeObra: 50 });
    await Faturas.aprovar(db, clienteCtx(), g.id);
    await db.dbRun(`UPDATE faturas SET operadora = 'mercado_pago' WHERE id = ?`, [g.id]);
    await assert.rejects(() => Faturas.pagar(db, clienteCtx(), g.id, { forma: 'pix' }, deps), (e) => e.code === 'OPERADORA_INATIVA');
});

T('fatura: o aviso de pagamento da operadora marca a fatura como paga e trava nova escolha', async () => {
    const ch = await chamado();
    const f = await Faturas.propor(db, tecnico, { chamadoId: ch, maoDeObra: 75 });
    await Faturas.aprovar(db, clienteCtx(), f.id);
    const r = await Faturas.pagar(db, clienteCtx(), f.id, { forma: 'pix' }, deps);
    assert.equal(r.paga, false);
    assert.equal(await Faturas.marcarPagaPorCobranca(db, r.cobranca.id), f.id);
    assert.equal(await Faturas.marcarPagaPorCobranca(db, r.cobranca.id), null, 'segunda vez não repete');
    const depois = await Faturas.obterDoCliente(db, clienteCtx(), f.id);
    assert.equal(depois.paga, true);
    assert.ok(depois.pagoEm);
    await assert.rejects(() => Faturas.pagar(db, clienteCtx(), f.id, { forma: 'boleto' }, deps), (e) => e.code === 'FATURA_JA_PAGA');
    const auditoria = await db.dbAll(`SELECT acao FROM logs_auditoria WHERE entidade = 'fatura' AND entidade_id = ?`, [f.id]);
    for (const acao of ['fatura_proposta', 'fatura_aprovada', 'fatura_forma_pagamento', 'fatura_paga']) {
        assert.ok(auditoria.some((a) => a.acao === acao), 'auditou ' + acao);
    }
});

test('operadoras: Asaas ativo e as demais com configuração pronta, sem vazar credencial', () => {
    const { listar, opcoesDePagamento, obter } = require('../services/pagamentos/operadoras');
    const lista = listar();
    assert.deepEqual(lista.map((o) => o.id), ['asaas', 'mercado_pago', 'picpay', 'payoneer']);
    assert.equal(lista.find((o) => o.id === 'asaas').implementada, true);
    for (const o of lista.filter((x) => x.id !== 'asaas')) {
        assert.equal(o.implementada, false);
        assert.ok(o.credenciais.length >= 2 && o.webhook.startsWith('/api/webhooks/'), o.id + ' traz campos e webhook');
    }
    assert.equal(JSON.stringify(lista).includes('sk_'), false);
    assert.equal(opcoesDePagamento('asaas').formas.find((f) => f.id === 'cartao').parcelasMax, 12);
    assert.equal(opcoesDePagamento('asaas').formas.find((f) => f.id === 'pix').parcelasMax, 1);
    assert.equal(obter('inexistente'), null);
});
