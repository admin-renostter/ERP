// Comercial integrado — Fase D: leitura das propostas comerciais do CRM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../services/crm/propostasCrm');

test('paraContrato: instalação é pagamento único; PMOC é mensal; desconto vai para o preço unitário', () => {
    const inst = P.paraContrato({ numero: 3, ano: 2026, versao: 1, template_slug: 'empresa_instalacao_de_ar_condicionado', total_cents: 520000, itens: [
        { descricao: 'Instalação split 12k', quantidade: 2, preco_unitario_cents: 180000, desconto_cents: 20000 }, { descricao: 'Tubulação extra', quantidade: 1, preco_unitario_cents: 180000 }] });
    assert.equal(inst.frequencia_cobranca, 'unique');
    assert.equal(inst.valor_mensal, 0);
    assert.equal(inst.tipo, 'instalacao');
    assert.equal(inst.total, 5200);
    assert.deepEqual(inst.itens.map((i) => i.preco_unitario), [1700, 1800]);
    assert.match(inst.observacoes, /^Proposta 3\/2026 aceita no CRM/);
    const pmoc = P.paraContrato({ template_slug: 'empresa_contrato_de_manutencao_pmoc', total_cents: 150000, itens: [{ descricao: 'PMOC', quantidade: 1, preco_unitario_cents: 150000 }] });
    assert.equal(pmoc.frequencia_cobranca, 'monthly');
    assert.equal(pmoc.valor_mensal, 1500);
    assert.equal(pmoc.tipo, 'pmoc');
    assert.equal(P.rotulo({ status: 'rascunho' }), 'Proposta', 'rascunho ainda não tem número');
});

test('sem token do CRM: nenhuma chamada e nenhuma proposta', async () => {
    delete process.env.CRM_API_TOKEN;
    let chamou = false;
    P._usarFetch(async () => { chamou = true; return { ok: true, status: 200, text: async () => '{}' }; });
    assert.deepEqual(await P.doNegocio('lead_1'), []);
    assert.equal(await P.aceitaDoNegocio('lead_1'), null);
    assert.equal(chamou, false);
    P._usarFetch(null);
});
