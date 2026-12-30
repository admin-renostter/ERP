'use strict';
// Chamado de retorno ligado ao fechado: servico (services/chamados/ciclo.js), rota, cliente da API e tela do admin.
// Banco falso em memoria, fetch e DOM falsos: roda sem Postgres e sem navegador.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { lerTelaTickets } = require('./_telaTickets');
require('./_stubs');
const Ciclo = require('../services/chamados/ciclo');
const Api = require('../../js/chamados-api.js');
require('../../js/http.js'); // o cliente passa pelo Http de verdade; so o fetch e falso

const raiz = path.join(__dirname, '..', '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

const T = 'tnt_a';
const admin = { tenantId: T, usuarioId: 'u_admin', nome: 'Ana Admin', papel: 'admin' };
const superadmin = { tenantId: T, usuarioId: 'u_super', nome: 'Sol Super', papel: 'superadmin' };
const tecnico = { tenantId: T, usuarioId: 'u_tec', nome: 'Tiago Tecnico', papel: 'tecnico' };
const financeiro = { tenantId: T, usuarioId: 'u_fin', nome: 'Fabio Fin', papel: 'financeiro' };
const cliente = { tenantId: T, usuarioId: 'u_cli', nome: 'Cliente', papel: 'cliente' };

const base = (extra) => ({
    id: 'ch_o1', tenant_id: T, deleted: 0, numero: '#00005', cliente_id: 'cli_1', tecnico_id: 'u_tec', titulo: 'Ar sem gelar',
    descricao: 'cliente reclama', categoria: 'Manutenção Preventiva', prioridade: 'Alta', status: 'Fechado', qtd_reaberturas: 0,
    chamado_original_id: null, dados_json: JSON.stringify({ contractId: 'ct_9', contractType: 'pmoc', segredo: 'nao copia' }), ...extra,
});

function bancoFalso(linhas = [base()], { falharComentario = false } = {}) {
    const est = { chamados: new Map(linhas.map((r) => [r.id, { ...r }])), comentarios: [], auditoria: [], inseridos: [] };
    const colunasDe = (s) => s.match(/\(([^)]*)\) VALUES/)[1].split(',').map((x) => x.trim());
    function exec(sql, p) {
        const s = sql.replace(/\s+/g, ' ').trim();
        if (/^INSERT INTO logs_auditoria/.test(s)) {
            const o = {}; colunasDe(s).forEach((c, i) => { o[c] = p[i]; });
            o.created_at = '2026-12-28T10:0' + est.auditoria.length + ':00Z'; o.id = est.auditoria.length + 1;
            est.auditoria.push(o); return { changes: 1 };
        }
        if (/FROM logs_auditoria/.test(s)) {
            const acoes = p.slice(1);
            return { rows: est.auditoria.filter((a) => a.entidade === 'chamado' && a.entidade_id === p[0] && acoes.includes(a.acao)) };
        }
        if (/^SELECT \* FROM chamados WHERE id = \? AND tenant_id = \? AND COALESCE\(deleted, 0\) = 0$/.test(s)) {
            const r = est.chamados.get(p[0]);
            return { row: r && r.tenant_id === p[1] && !r.deleted ? { ...r } : undefined };
        }
        if (/^SELECT numero FROM chamados WHERE tenant_id = \? AND numero IS NOT NULL$/.test(s)) {
            return { rows: [...est.chamados.values()].filter((r) => r.tenant_id === p[0] && r.numero != null).map((r) => ({ numero: r.numero })) };
        }
        if (/^SELECT id, numero FROM chamados WHERE chamado_original_id = \? AND tenant_id = \? AND COALESCE\(deleted, 0\) = 0 AND status NOT IN \('Resolvido', 'Fechado', 'Cancelado'\) LIMIT 1$/.test(s)) {
            const r = [...est.chamados.values()].find((x) => x.chamado_original_id === p[0] && x.tenant_id === p[1] && !x.deleted
                && !['Resolvido', 'Fechado', 'Cancelado'].includes(x.status));
            return { row: r ? { id: r.id, numero: r.numero } : undefined };
        }
        if (/^INSERT INTO chamados \(/.test(s)) {
            const cols = colunasDe(s);
            const vals = s.match(/VALUES \((.*)\)$/)[1].split(', ');
            let i = 0; const o = { deleted: 0 };
            cols.forEach((c, k) => { const v = vals[k]; o[c] = v === '?' ? p[i++] : (v === 'NULL' ? null : v.replace(/^'|'$/g, '')); });
            est.chamados.set(o.id, o); est.inseridos.push(o); return { changes: 1 };
        }
        if (/^SELECT \* FROM chamados WHERE id = \?$/.test(s)) return { row: { ...est.chamados.get(p[0]) } };
        if (/^INSERT INTO chamado_comentarios/.test(s)) {
            if (falharComentario) throw new Error('banco recusou o comentario');
            const vals = s.match(/VALUES \((.*)\)$/)[1].split(', ');
            const interno = Number(vals[6] === '?' ? NaN : vals[6]); // "interno" e literal no SQL: 1 = so a equipe ve
            est.comentarios.push({ chamado_id: p[1], autor_id: p[2], texto: p[5], interno, dados: JSON.parse(p[6]), tenant_id: p[7] }); return { changes: 1 };
        }
        throw new Error('SQL nao previsto no banco falso: ' + s.slice(0, 100));
    }
    return {
        est,
        dbGet: async (sql, p = []) => exec(sql, p).row,
        dbAll: async (sql, p = []) => exec(sql, p).rows || [],
        dbRun: async (sql, p = []) => exec(sql, p),
    };
}
const rejeita = (promessa, status, codigo) => assert.rejects(promessa, (e) => { assert.equal(e.status, status, e.message); assert.equal(e.code, codigo); return true; });
const detalhesDe = (est, acao, entidadeId) => {
    const a = est.auditoria.find((x) => x.acao === acao && x.entidade_id === entidadeId);
    return a ? JSON.parse(a.detalhes_json) : null;
};

// ---------- servico ----------

test('retorno: o escritorio abre um chamado novo ligado ao fechado, com cliente, categoria e prioridade copiados e sem tecnico', async () => {
    const db = bancoFalso();
    const r = await Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: '  voltou a pingar depois da limpeza  ' });
    assert.equal(db.est.inseridos.length, 1);
    const n = db.est.inseridos[0];
    assert.match(n.id, /^ch_[0-9a-f]{16}$/);
    assert.equal(n.numero, '#00006');
    assert.equal(n.titulo, '[RETORNO] Ar sem gelar');
    assert.equal(n.cliente_id, 'cli_1');
    assert.equal(n.categoria, 'Manutenção Preventiva');
    assert.equal(n.prioridade, 'Alta');
    assert.equal(n.status, 'Aberto');
    assert.equal(n.tecnico_id, null);
    assert.equal(n.chamado_original_id, 'ch_o1');
    assert.equal(n.tenant_id, T);
    assert.match(n.descricao, /Retorno do chamado #00005\. Motivo: voltou a pingar depois da limpeza$/);
    assert.deepEqual(JSON.parse(n.dados_json), { retornoDe: 'ch_o1', retornoDeNumero: '#00005', retornoMotivo: 'voltou a pingar depois da limpeza', contractId: 'ct_9', contractType: 'pmoc' });
    assert.equal(r.numero, '#00006');
    assert.equal(r.original, 'ch_o1');
    assert.equal(r.chamado.id, n.id);
});

test('retorno: o original nao muda (status, tecnico, contador de reaberturas da garantia) e o superadmin tambem pode', async () => {
    const db = bancoFalso([base({ status: 'Resolvido', qtd_reaberturas: 2 })]);
    await Ciclo.abrirRetorno(db, superadmin, { id: 'ch_o1', motivo: 'peça defeituosa' });
    const o = db.est.chamados.get('ch_o1');
    assert.equal(o.status, 'Resolvido');
    assert.equal(o.tecnico_id, 'u_tec');
    assert.equal(o.qtd_reaberturas, 2);
    assert.equal(o.chamado_original_id, null);
    assert.equal(db.est.inseridos[0].qtd_reaberturas, undefined, 'o retorno nao entra na conta de reaberturas da garantia');
});

test('retorno: comentario interno nos dois chamados e auditoria dos dois lados', async () => {
    const db = bancoFalso();
    const r = await Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: 'voltou a pingar' });
    const novo = r.chamado.id;
    assert.equal(db.est.comentarios.length, 2);
    const noOriginal = db.est.comentarios.find((c) => c.chamado_id === 'ch_o1');
    const noNovo = db.est.comentarios.find((c) => c.chamado_id === novo);
    assert.match(noOriginal.texto, /Chamado de retorno #00006 aberto\. Motivo: voltou a pingar/);
    assert.deepEqual(noOriginal.dados, { tipo: 'retorno', retornoId: novo });
    assert.match(noNovo.texto, /Retorno do chamado #00005\. Motivo: voltou a pingar/);
    assert.deepEqual(noNovo.dados, { tipo: 'retorno', origemId: 'ch_o1' });
    assert.equal(noOriginal.autor_id, 'u_admin');
    assert.ok(db.est.comentarios.every((c) => c.interno === 1 && c.tenant_id === T), 'comentario do retorno e interno e do tenant');
    const criado = detalhesDe(db.est, 'criar_chamado', novo);
    assert.equal(criado.origem, 'retorno');
    assert.equal(criado.original, 'ch_o1');
    assert.equal(criado.motivo, 'voltou a pingar');
    assert.equal(criado.clienteId, 'cli_1');
    const ligado = detalhesDe(db.est, 'retorno_chamado', 'ch_o1');
    assert.deepEqual(ligado, { retorno: novo, numero: '#00006', motivo: 'voltou a pingar' });
});

test('retorno: o historico do original mostra a abertura do retorno', async () => {
    const db = bancoFalso();
    const r = await Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: 'voltou a pingar' });
    const h = await Ciclo.historico(db, admin, 'ch_o1');
    const linha = h.find((x) => x.acao === 'retorno_chamado');
    assert.ok(linha, 'retorno_chamado precisa estar nas acoes do historico');
    assert.equal(linha.detalhes.retorno, r.chamado.id);
    const hNovo = await Ciclo.historico(db, admin, r.chamado.id);
    assert.ok(hNovo.some((x) => x.acao === 'criar_chamado' && x.detalhes.origem === 'retorno'));
});

test('retorno: so em Resolvido ou Fechado; nos outros status recusa 409 e nao cria nada', async () => {
    for (const status of ['Aberto', 'Em Andamento', 'Aguardando Peça', 'Cancelado', 'Reaberto', 'Em Garantia']) {
        const db = bancoFalso([base({ status })]);
        await assert.rejects(Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: 'voltou' }), (e) => {
            assert.equal(e.status, 409, status);
            assert.equal(e.code, 'RETORNO_NAO_PERMITIDO');
            assert.equal(e.statusAtual, status);
            return true;
        });
        assert.equal(db.est.inseridos.length, 0, status);
        assert.equal(db.est.auditoria.length, 0, status);
    }
    for (const status of ['Resolvido', 'Fechado']) {
        const db = bancoFalso([base({ status })]);
        await Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: 'voltou' });
        assert.equal(db.est.inseridos.length, 1, status);
    }
});

test('retorno: tecnico, financeiro e cliente nao abrem (403), mesmo sendo o tecnico do chamado', async () => {
    for (const ctx of [tecnico, financeiro, cliente, undefined, {}]) {
        const db = bancoFalso();
        await rejeita(Ciclo.abrirRetorno(db, ctx, { id: 'ch_o1', motivo: 'voltou' }), 403, 'SEM_PERMISSAO');
        assert.equal(db.est.inseridos.length, 0);
    }
});

test('retorno: motivo obrigatorio (3 letras ou mais depois de aparar) e chamado de outro tenant ou inexistente da 404', async () => {
    for (const motivo of [undefined, null, '', '  ', 'ab', ' a ']) {
        const db = bancoFalso();
        await rejeita(Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo }), 400, 'MOTIVO_OBRIGATORIO');
        assert.equal(db.est.inseridos.length, 0);
    }
    const db = bancoFalso([base({ tenant_id: 'tnt_b' })]);
    await rejeita(Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: 'voltou' }), 404, 'CHAMADO_NAO_ENCONTRADO');
    await rejeita(Ciclo.abrirRetorno(db, admin, { id: 'ch_nao_existe', motivo: 'voltou' }), 404, 'CHAMADO_NAO_ENCONTRADO');
    await rejeita(Ciclo.abrirRetorno(db, admin, { id: 'id invalido!', motivo: 'voltou' }), 400, 'CHAMADO_INVALIDO');
    assert.equal(db.est.inseridos.length, 0);
});

test('retorno: se ja ha um chamado ligado em aberto, recusa 409 e diz qual (evita o duplo clique); retornos ja encerrados nao impedem', async () => {
    const db = bancoFalso([base(), base({ id: 'ch_r1', numero: '#00006', status: 'Em Andamento', chamado_original_id: 'ch_o1' })]);
    await assert.rejects(Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: 'voltou' }), (e) => {
        assert.equal(e.status, 409);
        assert.equal(e.code, 'RETORNO_JA_ABERTO');
        assert.equal(e.retornoId, 'ch_r1');
        assert.match(e.message, /#00006/);
        return true;
    });
    assert.equal(db.est.inseridos.length, 0);

    for (const status of ['Resolvido', 'Fechado', 'Cancelado']) {
        const ok = bancoFalso([base(), base({ id: 'ch_r1', numero: '#00006', status, chamado_original_id: 'ch_o1' })]);
        const r = await Ciclo.abrirRetorno(ok, admin, { id: 'ch_o1', motivo: 'voltou de novo' });
        assert.equal(r.numero, '#00007', status);
    }
    // um retorno em aberto de OUTRO chamado nao atrapalha
    const outro = bancoFalso([base(), base({ id: 'ch_x', numero: '#00006', status: 'Aberto', chamado_original_id: 'ch_outro' })]);
    await Ciclo.abrirRetorno(outro, admin, { id: 'ch_o1', motivo: 'voltou' });
    assert.equal(outro.est.inseridos.length, 1);
});

test('retorno: o numero e o maior #NNNNN do proprio tenant mais um; formatos estranhos e numeros de outro tenant sao ignorados', async () => {
    const db = bancoFalso([
        base({ numero: '#00005' }),
        base({ id: 'ch_a', numero: '#00012' }), base({ id: 'ch_b', numero: '1001' }), base({ id: 'ch_c', numero: 'abc' }),
        base({ id: 'ch_d', numero: null }), base({ id: 'ch_e', numero: '#99999', tenant_id: 'tnt_b' }), base({ id: 'ch_f', numero: '#12x' }),
        base({ id: 'ch_g', numero: 'X#00200' }), base({ id: 'ch_h', numero: '#00300x' }), base({ id: 'ch_i', numero: '#1234567890' }),
    ]);
    const r = await Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: 'voltou' });
    assert.equal(r.numero, '#00013');
    const vazio = bancoFalso([base({ numero: null })]);
    assert.equal((await Ciclo.abrirRetorno(vazio, admin, { id: 'ch_o1', motivo: 'voltou' })).numero, '#00001');
});

test('retorno: nao repete o prefixo [RETORNO] e corta titulo longo; contrato so e copiado quando existe', async () => {
    const db = bancoFalso([base({ titulo: '[retorno] Ar sem gelar', dados_json: null })]);
    await Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: 'voltou' });
    const n = db.est.inseridos[0];
    assert.equal(n.titulo, '[RETORNO] Ar sem gelar');
    assert.deepEqual(JSON.parse(n.dados_json), { retornoDe: 'ch_o1', retornoDeNumero: '#00005', retornoMotivo: 'voltou' });
    const longo = bancoFalso([base({ titulo: 'x'.repeat(400), categoria: null, prioridade: null })]);
    await Ciclo.abrirRetorno(longo, admin, { id: 'ch_o1', motivo: 'voltou' });
    assert.equal(longo.est.inseridos[0].titulo.length, 300);
    assert.equal(longo.est.inseridos[0].categoria, 'Manutenção Corretiva');
    assert.equal(longo.est.inseridos[0].prioridade, 'Média');
});

test('retorno: comentario que falha nao desfaz o chamado novo (a tela mostra o retorno de qualquer jeito) e a auditoria sai', async () => {
    const db = bancoFalso([base()], { falharComentario: true });
    const erros = console.error; console.error = () => {};
    let r;
    try { r = await Ciclo.abrirRetorno(db, admin, { id: 'ch_o1', motivo: 'voltou' }); } finally { console.error = erros; }
    assert.equal(db.est.inseridos.length, 1);
    assert.equal(r.numero, '#00006');
    assert.ok(detalhesDe(db.est, 'retorno_chamado', 'ch_o1'));
    assert.ok(detalhesDe(db.est, 'criar_chamado', r.chamado.id));
});

// ---------- rota ----------

test('rota: POST /:id/retorno so para admin e superadmin (tecnico e financeiro ficam de fora) e passa so o motivo', () => {
    const fonte = ler('cora-api/routes/chamadosCiclo.js');
    const m = fonte.match(/router\.post\('\/:id\/retorno', ([^,]+(?:\([^)]*\))?), rota\(/);
    assert.ok(m, 'rota /:id/retorno precisa existir');
    assert.equal(m[1], "requireRole('admin', 'superadmin')");
    assert.match(fonte, /Ciclo\.abrirRetorno\(db, ctx, \{ id: req\.params\.id, motivo: b\.motivo \}\)/);
});

test('schema: o Postgres garante a coluna chamado_original_id', () => {
    assert.match(ler('cora-api/db/ensureSchema.js'), /ALTER TABLE chamados ADD COLUMN IF NOT EXISTS chamado_original_id TEXT/);
});

// ---------- cliente da API ----------

const fetchOriginal = globalThis.fetch;
const authOriginal = globalThis.auth;
test.beforeEach(() => { Api._limparCache(); globalThis.auth = { authHeader: () => ({ Authorization: 'Bearer tk' }) }; });
test.afterEach(() => { globalThis.fetch = fetchOriginal; globalThis.auth = authOriginal; });
const resp = (http, corpo) => ({ ok: http >= 200 && http < 300, status: http, json: async () => { if (corpo === undefined) throw new Error('sem corpo'); return corpo; }, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) });

test('abrirRetorno: POST com token e so o motivo; id codificado; devolve o numero novo', async () => {
    let visto;
    globalThis.fetch = async (url, opts) => { visto = { url, opts }; return resp(200, { success: true, data: { numero: '#00006', original: 'ch/1', chamado: { id: 'ch_n' } } }); };
    const r = await Api.abrirRetorno('ch/1', 'voltou a pingar');
    assert.equal(visto.url, '/api/chamados/ch%2F1/retorno');
    assert.equal(visto.opts.method, 'POST');
    assert.equal(visto.opts.headers.Authorization, 'Bearer tk');
    assert.deepEqual(JSON.parse(visto.opts.body), { motivo: 'voltou a pingar' });
    assert.equal(r.ok, true);
    assert.equal(r.dados.numero, '#00006');
});

test('abrirRetorno: recusa do servidor (400, 403, 409 com codigo) bloqueia e leva a mensagem; o resto nao e recusa', async () => {
    for (const [http, corpo] of [
        [409, { success: false, error: 'O retorno só se abre em chamado resolvido ou fechado.', code: 'RETORNO_NAO_PERMITIDO' }],
        [409, { success: false, error: 'Já existe o chamado #00006 em aberto ligado a este.', code: 'RETORNO_JA_ABERTO' }],
        [403, { success: false, error: 'Só o escritório abre chamado de retorno.', code: 'SEM_PERMISSAO' }],
        [400, { success: false, error: 'Informe o motivo do retorno.', code: 'MOTIVO_OBRIGATORIO' }],
    ]) {
        globalThis.fetch = async () => resp(http, corpo);
        const r = await Api.abrirRetorno('ch_1', 'voltou');
        assert.equal(r.ok, false);
        assert.equal(r.bloqueado, true, corpo.code);
        assert.equal(r.codigo, corpo.code);
        assert.equal(r.mensagem, corpo.error);
    }
    for (const f of [
        () => resp(401, { success: false, error: 'Autenticação necessária.', code: 'NO_AUTH' }),
        () => resp(404, { success: false, error: 'Chamado não encontrado.', code: 'CHAMADO_NAO_ENCONTRADO' }),
        () => resp(500, { success: false, error: 'Erro interno no chamado.' }),
        () => resp(502, undefined),
        () => resp(400, { success: false, error: 'pedido ruim vindo de um proxy' }),
        () => resp(200, null),
        () => { throw new Error('sem rede'); },
    ]) {
        globalThis.fetch = async () => f();
        const r = await Api.abrirRetorno('ch_1', 'voltou');
        assert.equal(r.ok, false);
        assert.equal(r.bloqueado, false);
    }
});

// ---------- tela: o codigo real de js/pages/admin__tickets.js ----------

const fonteTela = lerTelaTickets();
const iniTela = fonteTela.indexOf('let abrindoRetorno = false;');
const fimTela = fonteTela.indexOf('// ─── Transfer ───');
const trecho = iniTela >= 0 && fimTela > iniTela ? fonteTela.slice(iniTela, fimTela) : '';

function montarTela({ ticket = { id: 'ch_o1', num: '#00005', title: 'Ar sem gelar' }, motivo = 'voltou a pingar', api, semRemote = false }) {
    const reg = { toasts: [], fechados: [], abertos: [], recarregou: 0, kpis: 0, tabela: 0, chamadasApi: [] };
    const els = { retornoTicketLabel: { textContent: '' }, retornoMotivo: { value: motivo } };
    const documento = { getElementById: (id) => els[id] };
    const db = { find: (_c, id) => (ticket && id === ticket.id ? ticket : undefined) };
    const ChamadosApi = { abrirRetorno: (id, m) => { reg.chamadasApi.push([id, m]); return api(id, m); } };
    const win = semRemote ? {} : { dbRemote: { recarregar: () => { reg.recarregou++; } } };
    const fabrica = new Function('db', 'document', 'openModal', 'closeModal', 'toast', 'ChamadosApi', 'window', 'loadKpis', 'renderTable', 'currentDetailId',
        trecho + '\nreturn { openRetornoModal, confirmRetorno };');
    const tela = fabrica(db, documento, (id) => reg.abertos.push(id), (id) => reg.fechados.push(id),
        (t, m, tipo) => reg.toasts.push({ t, m, tipo }), ChamadosApi, win, () => { reg.kpis++; }, () => { reg.tabela++; }, ticket && ticket.id);
    return { tela, reg, els };
}

test('tela: o trecho do retorno existe no arquivo da tela e as funcoes estao registradas para os botoes', () => {
    assert.ok(trecho.includes('async function confirmRetorno()') && trecho.includes('function openRetornoModal()'));
    assert.match(fonteTela, /def\('openRetornoModal'/);
    assert.match(fonteTela, /def\('confirmRetorno'/);
});

test('tela: abrir o modal limpa o motivo, mostra o chamado de origem e abre modalRetorno', () => {
    const { tela, reg, els } = montarTela({ api: async () => ({ ok: true, dados: {} }) });
    els.retornoMotivo.value = 'sobra de antes';
    tela.openRetornoModal();
    assert.equal(els.retornoMotivo.value, '');
    assert.equal(els.retornoTicketLabel.textContent, 'Chamado de origem: #00005 — Ar sem gelar');
    assert.deepEqual(reg.abertos, ['modalRetorno']);
});

test('tela: motivo vazio ou curto nao chama o servidor e avisa', async () => {
    for (const motivo of ['', '   ', 'ab']) {
        const { tela, reg } = montarTela({ motivo, api: async () => ({ ok: true, dados: {} }) });
        await tela.confirmRetorno();
        assert.equal(reg.chamadasApi.length, 0);
        assert.equal(reg.toasts.length, 1);
        assert.equal(reg.toasts[0].tipo, 'warning');
        assert.equal(reg.fechados.length, 0);
    }
});

test('tela: sucesso manda o motivo aparado, recarrega do servidor, fecha os dois modais, atualiza a lista e avisa com o numero novo', async () => {
    const { tela, reg } = montarTela({ motivo: '  voltou a pingar  ', api: async () => ({ ok: true, dados: { numero: '#00006', original: 'ch_o1' } }) });
    await tela.confirmRetorno();
    assert.deepEqual(reg.chamadasApi, [['ch_o1', 'voltou a pingar']]);
    assert.equal(reg.recarregou, 1);
    assert.deepEqual(reg.fechados, ['modalRetorno', 'modalDetail']);
    assert.equal(reg.kpis, 1);
    assert.equal(reg.tabela, 1);
    assert.equal(reg.toasts.length, 1);
    assert.equal(reg.toasts[0].tipo, 'success');
    assert.match(reg.toasts[0].m, /#00006 ligado a #00005/);
});

test('tela: recusa do servidor mostra a mensagem dele, deixa o modal aberto e nao recarrega', async () => {
    const { tela, reg } = montarTela({ api: async () => ({ ok: false, bloqueado: true, codigo: 'RETORNO_JA_ABERTO', mensagem: 'Já existe o chamado #00006 em aberto ligado a este.' }) });
    await tela.confirmRetorno();
    assert.equal(reg.toasts.length, 1);
    assert.equal(reg.toasts[0].tipo, 'error');
    assert.equal(reg.toasts[0].m, 'Já existe o chamado #00006 em aberto ligado a este.');
    assert.equal(reg.fechados.length, 0);
    assert.equal(reg.recarregou, 0);
    assert.equal(reg.tabela, 0);
});

test('tela: sem conexao nao cria nada e diz para tentar de novo (retorno nao tem caminho offline)', async () => {
    const { tela, reg } = montarTela({ api: async () => ({ ok: false, bloqueado: false, motivo: 'sem conexão' }) });
    await tela.confirmRetorno();
    assert.equal(reg.toasts[0].tipo, 'error');
    assert.match(reg.toasts[0].m, /Tente de novo/);
    assert.equal(reg.fechados.length, 0);
    assert.equal(reg.recarregou, 0);
});

test('tela: sem dbRemote ainda fecha e atualiza; chamado que a tela nao conhece nao faz nada', async () => {
    const a = montarTela({ semRemote: true, api: async () => ({ ok: true, dados: { numero: '#00006' } }) });
    await a.tela.confirmRetorno();
    assert.deepEqual(a.reg.fechados, ['modalRetorno', 'modalDetail']);
    const b = montarTela({ ticket: null, api: async () => ({ ok: true, dados: {} }) });
    await b.tela.confirmRetorno();
    b.tela.openRetornoModal();
    assert.equal(b.reg.chamadasApi.length, 0);
    assert.equal(b.reg.abertos.length, 0);
});

test('tela: duplo clique manda uma chamada so; depois de terminar (ou de falhar) da para tentar de novo', async () => {
    let solta;
    const espera = new Promise((res) => { solta = res; });
    const { tela, reg } = montarTela({ api: () => espera });
    const p1 = tela.confirmRetorno();
    const p2 = tela.confirmRetorno();
    // sem a guarda o segundo clique ficaria esperando a mesma resposta: a corrida evita pendurar o teste
    await Promise.race([p2, new Promise((res) => setTimeout(res, 30))]);
    assert.equal(reg.chamadasApi.length, 1, 'o segundo clique enquanto o primeiro voa nao chama');
    solta({ ok: false, bloqueado: false, motivo: 'sem conexão' });
    await p1;
    await tela.confirmRetorno();
    assert.equal(reg.chamadasApi.length, 2, 'depois de falhar, o botao volta a funcionar');
});

test('tela: o botao Abrir retorno so aparece para admin e superadmin em chamado resolvido ou fechado', () => {
    const m = fonteTela.match(/document\.getElementById\('btnRetorno'\)\.style\.display = (\([\s\S]*?\)) \? '' : 'none';/);
    assert.ok(m, 'viewTicket precisa controlar o botao btnRetorno');
    const aparece = new Function('session', 't', 'return ' + m[1] + ';');
    for (const role of ['admin', 'superadmin']) {
        for (const status of ['resolvido', 'fechado']) assert.equal(aparece({ role }, { status }), true, role + ' ' + status);
        for (const status of ['aberto', 'andamento', 'aguardando', 'cancelado']) assert.equal(aparece({ role }, { status }), false, role + ' ' + status);
    }
    for (const role of ['tecnico', 'financeiro', 'cliente']) {
        for (const status of ['resolvido', 'fechado']) assert.equal(aparece({ role }, { status }), false, role + ' ' + status);
    }
});

test('html: botao e modal do retorno ligados aos nomes que a tela usa', () => {
    const html = ler('admin/tickets.html');
    assert.match(html, /id="btnRetorno"[^>]*data-on-click="openRetornoModal\(\)"|data-on-click="openRetornoModal\(\)"[^>]*id="btnRetorno"/);
    assert.match(html, /<div class="modal-overlay" id="modalRetorno">/);
    assert.match(html, /id="retornoTicketLabel"/);
    assert.match(html, /<textarea[^>]*id="retornoMotivo"/);
    assert.match(html, /data-on-click="confirmRetorno\(\)"/);
    assert.match(html, /data-on-click="closeModal\('modalRetorno'\)"/);
    // o botao nasce escondido: so a tela decide mostrar
    assert.match(html, /id="btnRetorno"[\s\S]{0,160}style="display:none"/);
});
