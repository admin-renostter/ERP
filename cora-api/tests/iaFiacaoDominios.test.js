'use strict';
// Fase 4 (PR 4.31, fatia 1): a IA de chamados e de contratos busca os dados pelos servicos de dados dos dominios.
// Estes testes rodam sem Postgres (banco falso + transporte da IA simulado) e provam a fiacao de ponta a ponta:
// o cliente chega a mascara (o nome real nao sai do ERP), os comentarios entram no texto, o tenant e os ids
// chegam certos nas consultas e as gravacoes do resumo levam os parametros certos.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const IA = require('../services/ia/cliente');
const IAChamados = require('../services/ia/chamados');
const IAContratos = require('../services/ia/contratos');
const Modelos = require('../services/contratos/modelos');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const TN = 'tnt_a';
const USUARIO = { id: 'usr_ana', nome: 'Ana' };

/** Banco falso: `rotas` decide o que cada consulta devolve, olhando o SQL e os parametros. */
function bancoFalso({ get = () => null, all = () => [] } = {}) {
    const reg = { gets: [], alls: [], runs: [] };
    return {
        reg,
        async dbGet(sql, params) {
            const s = norm(sql); reg.gets.push({ s, params });
            if (/FROM ia_uso/.test(s)) return { n: 0 };
            return get(s, params);
        },
        async dbAll(sql, params) { const s = norm(sql); reg.alls.push({ s, params }); return all(s, params); },
        async dbRun(sql, params) { reg.runs.push({ s: norm(sql), params }); return { changes: 1 }; },
    };
}

let enviados;
function respondeCom(conteudo) {
    enviados = [];
    IA._usarTransporte(async (url, opts) => {
        enviados.push(JSON.parse(opts.body));
        return { ok: true, status: 200, json: async () => ({ model: 'teste/modelo', choices: [{ message: { content: JSON.stringify(conteudo) } }] }) };
    });
}
const textoEnviado = () => enviados.map((b) => b.messages.map((m) => m.content).join('\n')).join('\n');

const contratoParaHtmlOriginal = Modelos.contratoParaHtml;
const HTML = '<p>Contrato de manutencao com Restaurante Sabor Caseiro. Mensalidade de 500 reais.</p>';
before(() => {
    process.env.IA_ATIVA = 'true';
    process.env.IA_API_KEY = 'teste';
    Modelos.contratoParaHtml = async () => ({ html: HTML });
});
after(() => {
    IA._usarTransporte(null);
    Modelos.contratoParaHtml = contratoParaHtmlOriginal;
    delete process.env.IA_ATIVA; delete process.env.IA_API_KEY;
});

/* ---------- chamados ---------- */

const CHAMADO = {
    id: 'ch_1', numero: 7, cliente_id: 'cli_1', titulo: 'Ar nao gela', categoria: 'outros', prioridade: 'media', status: 'Aberto',
    descricao: 'O split do Mercado Bom Preco parou de gelar. Ligar para (11) 97777-6666.', observacoes_garantia: null, dados_json: null,
};
const CLIENTE_CH = { nome: 'Mercado Bom Preco', fantasia: 'Bom Preco Ltda', endereco: 'Av. Teste, 100', cidade: 'Sao Paulo', telefone: '(11) 97777-6666', celular: null, email: 'mb@x.com' };

function bancoChamado() {
    return bancoFalso({
        get: (s) => (/FROM chamados WHERE id = \?/.test(s) ? CHAMADO : /FROM clientes WHERE id = \?/.test(s) ? CLIENTE_CH : null),
        all: (s) => (/FROM chamado_comentarios/.test(s)
            ? [{ autor_papel: 'tech', texto: 'Limpeza de filtros e serpentina; dreno desentupido.', interno: 1, created_at: '2026-12-01' }] : []),
    });
}

test('IA de chamados: busca chamado, cliente e comentarios pelos servicos de dados, no tenant certo', async () => {
    respondeCom({ resumo_cliente: 'Limpamos os filtros e o dreno.', registro_tecnico: { servicos_executados: ['Limpeza'] } });
    const db = bancoChamado();
    const r = await IAChamados.resumir(db, { chamadoId: 'ch_1', usuario: USUARIO, tenant: TN });
    assert.equal(r.resumo_cliente, 'Limpamos os filtros e o dreno.');
    const ch = db.reg.gets.find((g) => /FROM chamados WHERE/.test(g.s));
    assert.deepEqual(ch.params, ['ch_1', TN, TN]);
    const cli = db.reg.gets.find((g) => /FROM clientes WHERE/.test(g.s));
    assert.deepEqual(cli.params, ['cli_1']);
    const com = db.reg.alls.find((a) => /FROM chamado_comentarios/.test(a.s));
    assert.deepEqual(com.params, ['ch_1']);
    // os comentarios entram no texto que vai para a IA
    assert.match(textoEnviado(), /Limpeza de filtros e serpentina/);
});

test('IA de chamados: o contato do cliente vira mascara, o nome real nao sai do ERP', async () => {
    respondeCom({ categoria: 'corretiva', prioridade: 'alta', motivo: 'parado', equipamento: {}, perguntas: [], confianca: 0.9 });
    const db = bancoChamado();
    await IAChamados.classificar(db, { chamadoId: 'ch_1', usuario: USUARIO, tenant: TN });
    const saida = textoEnviado();
    assert.ok(saida.length > 0);
    assert.ok(!/Mercado Bom Preco/.test(saida), 'o nome do cliente foi para a IA sem mascara');
    assert.ok(!/97777-6666/.test(saida), 'o telefone do cliente foi para a IA sem mascara');
    // a sugestao e guardada no tenant do pedido
    const ins = db.reg.runs.find((x) => /INSERT INTO ia_sugestoes/.test(x.s));
    assert.ok(ins, 'a sugestao nao foi guardada');
    assert.equal(ins.params[1], TN);
});

test('IA de chamados: chamado de outro tenant ou inexistente vira 404', async () => {
    const db = bancoFalso({ get: () => null });
    await assert.rejects(IAChamados.classificar(db, { chamadoId: 'ch_x', usuario: USUARIO, tenant: TN }), { code: 'NAO_ENCONTRADO', status: 404 });
});

/* ---------- contratos ---------- */

const CONTRATO = {
    id: 'ct_1', cliente_id: 'cli_2', tenant_id: TN, status: 'Rascunho', valor_mensal: 500, frequencia_cobranca: 'monthly',
    itens_json: '[]', renovacao_automatica: 0, resumo_cliente_json: null, resumo_aprovado_em: null, resumo_aprovado_por: null,
};
const CLIENTE_CT = { nome: 'Restaurante Sabor Caseiro', fantasia: null, endereco: 'Rua B, 20', telefone: '(11) 94444-3333', celular: null, email: 'rs@x.com' };
const comResumo = (extra = {}) => ({
    ...CONTRATO,
    resumo_cliente_json: JSON.stringify({ pontos: [{ titulo: 'Cobranca', texto: 'Mensalidade de 500.' }, { titulo: 'Prazo', texto: 'Atendimento rapido.' }], fonte_sha: IAContratos.digital(HTML), gerado_em: '2026-12-01' }),
    ...extra,
});

function bancoContrato(contrato = CONTRATO, portal = null) {
    return bancoFalso({
        get: (s, p) => {
            if (/FROM contratos WHERE id = \? AND COALESCE/.test(s)) return contrato;
            if (/FROM contratos WHERE id = \? AND cliente_id = \?/.test(s)) return (p[0] === 'ct_1' && p[1] === 'cli_2') ? portal : null;
            if (/FROM clientes WHERE id = \?/.test(s)) return CLIENTE_CT;
            return null;
        },
    });
}

test('IA de contratos: gerar o resumo usa contrato e cliente do dominio, mascara o cliente e grava o resumo', async () => {
    respondeCom({ pontos: [{ titulo: 'Cobranca', texto: 'Mensalidade de 500.' }, { titulo: 'Prazo', texto: 'Atendimento rapido.' }] });
    const db = bancoContrato();
    const r = await IAContratos.gerarResumo(db, { contratoId: 'ct_1', usuario: USUARIO, tenant: TN });
    assert.equal(r.pontos.length, 2);
    const ct = db.reg.gets.find((g) => /FROM contratos WHERE id = \? AND COALESCE/.test(g.s));
    assert.deepEqual(ct.params, ['ct_1', TN, TN]);
    const cli = db.reg.gets.find((g) => /FROM clientes WHERE id = \?/.test(g.s));
    assert.deepEqual(cli.params, ['cli_2']);
    assert.ok(!/Restaurante Sabor Caseiro/.test(textoEnviado()), 'o nome do cliente foi para a IA sem mascara');
    const up = db.reg.runs.find((x) => /^UPDATE contratos SET resumo_cliente_json/.test(x.s));
    assert.ok(up, 'o resumo nao foi gravado');
    assert.equal(up.params[1], 'ct_1');
    const gravado = JSON.parse(up.params[0]);
    assert.deepEqual(gravado.pontos.map((p) => p.titulo), ['Cobranca', 'Prazo']);
    assert.match(up.s, /resumo_aprovado_em = NULL, resumo_aprovado_por = NULL/);
});

test('IA de contratos: aprovar grava quando e quem aprovou, nesse contrato, depois de conferir o tenant', async () => {
    const db = bancoContrato(comResumo());
    await IAContratos.aprovarResumo(db, { contratoId: 'ct_1', usuario: USUARIO, tenant: TN });
    const up = db.reg.runs.find((x) => /^UPDATE contratos SET resumo_aprovado_em/.test(x.s));
    assert.ok(up, 'a aprovacao nao foi gravada');
    assert.ok(up.params[0] instanceof Date);
    assert.equal(up.params[1], 'Ana');
    assert.equal(up.params[2], 'ct_1');
    const ct = db.reg.gets.find((g) => /FROM contratos WHERE id = \? AND COALESCE/.test(g.s));
    assert.deepEqual(ct.params, ['ct_1', TN, TN]);
});

test('IA de contratos: aprovar contrato de outro tenant ou inexistente vira 404', async () => {
    const db = bancoFalso({ get: () => null });
    await assert.rejects(IAContratos.aprovarResumo(db, { contratoId: 'ct_x', usuario: USUARIO, tenant: TN }), { code: 'NAO_ENCONTRADO', status: 404 });
});

test('IA de contratos: o portal so recebe o resumo aprovado do proprio cliente', async () => {
    const aprovado = comResumo({ resumo_aprovado_em: new Date('2026-12-02'), resumo_aprovado_por: 'Ana' });
    const db = bancoContrato(CONTRATO, aprovado);
    const certo = await IAContratos.resumoParaPortal(db, { clienteId: 'cli_2', contratoId: 'ct_1' });
    assert.ok(certo, 'o cliente dono do contrato nao recebeu o resumo');
    assert.equal(certo.pontos.length, 2);
    const g = db.reg.gets.find((x) => /FROM contratos WHERE id = \? AND cliente_id = \?/.test(x.s));
    assert.deepEqual(g.params, ['ct_1', 'cli_2']);
    // outro cliente nao recebe
    assert.equal(await IAContratos.resumoParaPortal(db, { clienteId: 'cli_outro', contratoId: 'ct_1' }), null);
});

test('IA de contratos: resumo ainda nao aprovado nao aparece no portal', async () => {
    const db = bancoContrato(CONTRATO, comResumo());
    assert.equal(await IAContratos.resumoParaPortal(db, { clienteId: 'cli_2', contratoId: 'ct_1' }), null);
});
