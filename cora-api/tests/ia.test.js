// IA do ERP: máscara de dados pessoais, leitura de JSON e a porta única para o roteador.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const { criarMascara } = require('../services/ia/mascara');
const IA = require('../services/ia/cliente');

test('máscara: nome, CNPJ, CPF, e-mail, telefone, CEP e endereço não saem; voltam na resposta', () => {
    const m = criarMascara({ nomes: ['Padaria Pão Dourado'], enderecos: ['Rua das Flores, 120'] });
    const original = 'Padaria Pão Dourado (CNPJ 11.222.333/0001-81, resp. CPF 529.982.247-25) — padaria@exemplo.com, '
        + '(11) 98888-7777, Rua das Flores, 120, CEP 03601-000. Higienizar 3 splits de 12.000 BTU por R$ 450,00.';
    const s = m.mascarar(original);
    for (const dado of ['Padaria', '11.222.333/0001-81', '529.982.247-25', 'padaria@exemplo.com', '98888-7777', 'Rua das Flores', '03601-000']) {
        assert.ok(!s.includes(dado), `vazou: ${dado} em ${s}`);
    }
    assert.ok(s.includes('12.000 BTU') && s.includes('R$ 450,00'), 'dado técnico e valor continuam');
    assert.equal(m.restaurar(s), original);
    assert.equal(m.restaurar('Ligar para [TELEFONE_1] e falar com [CLIENTE_1].'), 'Ligar para (11) 98888-7777 e falar com Padaria Pão Dourado.');
    assert.deepEqual(m.restaurarTudo({ a: ['[CLIENTE_1]'], b: 2 }), { a: ['Padaria Pão Dourado'], b: 2 });
    assert.equal(m.restaurar('[CLIENTE_9] fica como está'), '[CLIENTE_9] fica como está');
});

test('JSON: aceita cercas, texto em volta e bloco de raciocínio', () => {
    assert.deepEqual(IA.extrairJson('```json\n{"a":1}\n```'), { a: 1 });
    assert.deepEqual(IA.extrairJson('<think>hmm {x}</think>Aqui: {"b":[1,2]} pronto'), { b: [1, 2] });
    assert.equal(IA.extrairJson('sem json'), null);
});

const T = disponivel ? test : test.skip;
let banco, db;
const pedidos = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
});
after(async () => {
    IA._usarTransporte(null);
    for (const k of ['IA_ATIVA', 'IA_API_KEY', 'IA_LIMITE_HORA']) delete process.env[k];
    if (banco) await banco.descartar();
});

function roteadorFalso(resposta, status = 200) {
    IA._usarTransporte(async (url, opts) => {
        pedidos.push({ url, corpo: JSON.parse(opts.body), auth: opts.headers.Authorization });
        return { ok: status < 300, status, json: async () => resposta };
    });
}

T('desligada por padrão; ligada, mascara na ida, restaura na volta e registra o uso sem o texto', async () => {
    await assert.rejects(IA.perguntar(db, { tarefa: 't', texto: 'oi' }), { code: 'IA_DESLIGADA' });
    process.env.IA_ATIVA = 'true';
    await assert.rejects(IA.perguntar(db, { tarefa: 't', texto: 'oi' }), { code: 'IA_SEM_CHAVE' });
    process.env.IA_API_KEY = 'chave-de-teste';

    roteadorFalso({ model: 'groq/qwen', usage: { prompt_tokens: 40, completion_tokens: 12 },
        choices: [{ message: { content: '```json\n{"resumo":"[CLIENTE_1] pede higienização","contato":"[TELEFONE_1]"}\n```' } }] });
    const r = await IA.perguntar(db, { tarefa: 'chamado.resumo', usuario: { id: 'usr_1' }, json: true,
        texto: 'Padaria Boa ligou do (11) 98888-7777 pedindo higienização', mascara: { nomes: ['Padaria Boa'] } });
    const enviado = JSON.stringify(pedidos.at(-1).corpo);
    assert.ok(!enviado.includes('Padaria Boa') && !enviado.includes('98888'), 'dados pessoais não saem');
    assert.equal(pedidos.at(-1).auth, 'Bearer chave-de-teste');
    assert.deepEqual(r.json, { resumo: 'Padaria Boa pede higienização', contato: '(11) 98888-7777' });
    assert.equal(r.modelo, 'groq/qwen');

    const uso = await db.dbGet(`SELECT * FROM ia_uso WHERE tarefa = 'chamado.resumo'`);
    assert.equal(Number(uso.ok), 1);
    assert.equal(Number(uso.tokens_entrada), 40);
    assert.ok(Number(uso.mascarados) >= 2);
    assert.ok(!JSON.stringify(uso).includes('Padaria'), 'o registro não guarda o texto');
});

T('falha do roteador e resposta fora do formato viram erro claro e ficam registradas', async () => {
    roteadorFalso({ error: { message: 'all providers failed' } }, 503);
    await assert.rejects(IA.perguntar(db, { tarefa: 'x.falha', texto: 'oi', usuario: { id: 'usr_2' } }), { code: 'IA_INDISPONIVEL' });
    roteadorFalso({ choices: [{ message: { content: 'não sei' } }] });
    await assert.rejects(IA.perguntar(db, { tarefa: 'x.formato', texto: 'oi', json: true, usuario: { id: 'usr_2' } }), { code: 'IA_RESPOSTA_INVALIDA' });
    const s = await IA.situacao(db);
    assert.equal(s.ultimas24h.total, 3);
    assert.equal(s.ultimas24h.ok, 1);
});

T('limite por usuário por hora', async () => {
    process.env.IA_LIMITE_HORA = '2';
    roteadorFalso({ choices: [{ message: { content: 'ok' } }] });
    await IA.perguntar(db, { tarefa: 'x.limite', texto: 'a', usuario: { id: 'usr_3' } });
    await IA.perguntar(db, { tarefa: 'x.limite', texto: 'b', usuario: { id: 'usr_3' } });
    await assert.rejects(IA.perguntar(db, { tarefa: 'x.limite', texto: 'c', usuario: { id: 'usr_3' } }), { code: 'IA_LIMITE', status: 429 });
    assert.equal((await IA.perguntar(db, { tarefa: 'x.limite', texto: 'd', usuario: { id: 'usr_4' } })).texto, 'ok', 'outro usuário segue');
});
