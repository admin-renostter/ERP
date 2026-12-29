'use strict';
// PR 4.30: ContractAutomation chamava ContratoManager.buscar(...) no modulo, mas o modulo exporta { ContratoManager, ... }
// e buscar e metodo de instancia. Resultado: sendForSignature lancava TypeError (500) e, no webhook da Autentique, o erro
// ficava escondido no try/catch (o e-mail de "contrato assinado" nunca saia). Agora o servico usa uma instancia.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const buscadas = [];
let contratoDoBanco = null;
class ContratoManagerFalso {
    async buscar(id) { buscadas.push(id); return contratoDoBanco; }
}
const auditorias = [];
const emails = [];
let envelope = { signers_history: [] };
stub('database', {
    dbGet: async () => null,
    dbAll: async (sql) => (/FROM contratos WHERE observacoes LIKE/.test(sql) ? [{ id: 'ct_7' }] : []),
    dbRun: async (sql, p) => { if (/logs_auditoria/.test(sql)) auditorias.push(p); return { changes: 1 }; },
});
stub('services/PdfGenerator', { renderContract: async () => Buffer.from('pdf') });
stub('infra/signature', {
    isSignatureAvailable: () => true,
    getDocument: async () => envelope,
    createDocument: async () => { throw new Error('nao deveria chegar aqui'); },
});
stub('infra/email', {
    isEmailAvailable: () => true,
    sendContractSigned: async (m) => { emails.push(m); },
});
stub('services/contratos/ContratoManager', { ContratoManager: ContratoManagerFalso });

const Automation = load('services/ContractAutomation');
const acoes = () => auditorias.map((p) => p[2]);
const reset = () => { buscadas.length = 0; auditorias.length = 0; emails.length = 0; contratoDoBanco = null; };

test('contractAutomation: sendForSignature busca o contrato por uma instancia do ContratoManager', async () => {
    reset();
    const r = await Automation.sendForSignature('ct_1', { signers: [{ name: 'Ana', email: 'ana@x.com' }] });
    assert.deepEqual(buscadas, ['ct_1']);
    assert.deepEqual(r, { success: false, error: 'Contrato não encontrado' });
});

test('contractAutomation: sendForSignature sem signatarios recusa depois de achar o contrato', async () => {
    reset();
    contratoDoBanco = { id: 'ct_1', titulo: 'PMOC', cliente_nome: 'ACME' };
    const r = await Automation.sendForSignature('ct_1', { signers: [] });
    assert.deepEqual(buscadas, ['ct_1']);
    assert.deepEqual(r, { success: false, error: 'Nenhum signatário fornecido' });
});

test('contractAutomation: webhook com todos assinados busca o contrato e manda o e-mail de contrato assinado', async () => {
    reset();
    contratoDoBanco = { id: 'ct_7', titulo: 'Contrato PMOC' };
    envelope = { signers_history: [{ user: { name: 'Ana', email: 'ana@x.com', archived_at: '2026-12-29' } }] };
    const r = await Automation.processWebhook('abc123', {});
    assert.deepEqual(r, { success: true, contractId: 'ct_7', status: 'ATIVO', allSigned: true });
    assert.deepEqual(buscadas, ['ct_7']);
    assert.equal(emails.length, 1);
    assert.equal(emails[0].to, 'ana@x.com');
    assert.equal(emails[0].clientName, 'Ana');
    assert.equal(emails[0].contractTitle, 'Contrato PMOC');
    assert.ok(!acoes().includes('POST_SIGN_EMAIL_FAILED'), 'o erro nao pode mais ficar escondido no catch');
    assert.ok(acoes().includes('CONTRACT_FULLY_SIGNED'));
});

test('contractAutomation: webhook sem contrato no banco nao manda e-mail nem falha', async () => {
    reset();
    contratoDoBanco = null;
    envelope = { signers_history: [{ user: { name: 'Ana', email: 'ana@x.com', archived_at: '2026-12-29' } }] };
    const r = await Automation.processWebhook('abc123', {});
    assert.equal(r.success, true);
    assert.equal(emails.length, 0);
    assert.ok(!acoes().includes('POST_SIGN_EMAIL_FAILED'));
});

test('contractAutomation: webhook com assinatura pendente nao busca contrato', async () => {
    reset();
    envelope = { signers_history: [{ user: { email: 'a@x.com', archived_at: '2026-12-29' } }, { user: { email: 'b@x.com' } }] };
    const r = await Automation.processWebhook('abc123', {});
    assert.deepEqual(r, { success: true, contractId: 'ct_7', status: 'AGUARDANDO', allSigned: false });
    assert.deepEqual(buscadas, []);
    assert.equal(emails.length, 0);
});

test('contractAutomation: o modulo e o script de isolamento usam instancia, nunca o modulo', () => {
    for (const rel of ['services/ContractAutomation.js', 'scripts/test-tenant-isolation-round2.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        assert.match(src, /const \{ ContratoManager \} = require\(['"][^'"]*contratos\/ContratoManager['"]\)/, rel);
        assert.match(src, /new ContratoManager\(\)/, rel);
        assert.doesNotMatch(src, /await ContratoManager\.buscar\(/, rel);
    }
});
