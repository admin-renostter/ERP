'use strict';
// Fase 3.2: ciclo de vida do chamado no servidor (services/chamados/ciclo.js). Banco falso em memoria: roda sem Postgres.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
require('./_stubs');
const Ciclo = require('../services/chamados/ciclo');
const Eventos = require('../services/eventos');
const Push = require('../services/PushService');

const T = 'tnt_a';
const admin = { tenantId: T, usuarioId: 'u_admin', nome: 'Ana Admin', papel: 'admin' };
const tecnico = { tenantId: T, usuarioId: 'u_tec', nome: 'Tiago Tecnico', papel: 'tecnico' };
const outroTec = { tenantId: T, usuarioId: 'u_tec2', nome: 'Rita Tecnica', papel: 'tecnico' };
const financeiro = { tenantId: T, usuarioId: 'u_fin', nome: 'Fabio Fin', papel: 'financeiro' };
const cliente = { tenantId: T, usuarioId: 'u_cli', nome: 'Cliente', papel: 'cliente' };

function bancoFalso({ status = 'Aberto', tecnico = 'u_tec', conclusao = null, diasGarantia = 30 } = {}) {
    const est = {
        chamados: new Map([['ch1', { id: 'ch1', tenant_id: T, status, tecnico_id: tecnico, numero: '1001', titulo: 'Ar sem gelar', data_conclusao: conclusao, dados_json: '{"prioridade":"alta"}', deleted: 0 }]]),
        usuarios: new Map([
            ['u_tec', { id: 'u_tec', name: 'Tiago Tecnico', role: 'tech', ativo: 1 }],
            ['u_tec2', { id: 'u_tec2', name: 'Rita Tecnica', role: 'tech', ativo: 1 }],
            ['u_off', { id: 'u_off', name: 'Inativo', role: 'tech', ativo: 0 }],
            ['u_fin', { id: 'u_fin', name: 'Fabio Fin', role: 'financeiro', ativo: 1 }],
        ]),
        comentarios: [], auditoria: [], ordem: [], updates: [], aposCarregar: null,
    };
    const colunasDe = (s) => s.match(/\(([^)]*)\) VALUES/)[1].split(',').map((x) => x.trim());
    function exec(sql, p) {
        const s = sql.replace(/\s+/g, ' ').trim();
        if (/^INSERT INTO logs_auditoria/.test(s)) {
            const o = {}; colunasDe(s).forEach((c, i) => { o[c] = p[i]; });
            o.created_at = '2026-12-28T10:0' + est.auditoria.length + ':00Z'; o.id = est.auditoria.length + 1;
            est.auditoria.push(o); est.ordem.push('auditoria:' + o.acao); return { changes: 1 };
        }
        if (/FROM logs_auditoria/.test(s)) {
            const acoes = p.slice(1);
            return { rows: est.auditoria.filter((a) => a.entidade === 'chamado' && a.entidade_id === p[0] && acoes.includes(a.acao)) };
        }
        if (/FROM chamados WHERE id = \? AND tenant_id = \? AND COALESCE\(deleted, 0\) = 0/.test(s)) {
            const r = est.chamados.get(p[0]);
            const visto = r && r.tenant_id === p[1] && !r.deleted ? { ...r } : undefined;
            if (est.aposCarregar) { const f = est.aposCarregar; est.aposCarregar = null; f(est); }
            return { row: visto };
        }
        if (/FROM chamados WHERE id = \? AND COALESCE\(tenant_id, \?\) = \?/.test(s)) return { row: est.chamados.get(p[0]) };
        if (/^SELECT \* FROM chamados WHERE id = \?$/.test(s)) return { row: { ...est.chamados.get(p[0]) } };
        if (/FROM configuracoes_garantia/.test(s)) return { row: { valor: String(diasGarantia) } };
        if (/FROM usuarios WHERE id = \?/.test(s)) return { row: est.usuarios.get(p[0]) };
        if (/^UPDATE chamados SET/.test(s)) {
            const m = s.match(/^UPDATE chamados SET (.*) WHERE id = \? AND tenant_id = \? AND (status|COALESCE\(tecnico_id, ''\)) = \?$/);
            if (!m) throw new Error('UPDATE nao previsto: ' + s);
            const [id, tenant, guarda] = p.slice(-3);
            const r = est.chamados.get(id);
            if (!r || r.tenant_id !== tenant) return { changes: 0 };
            const atual = m[2] === 'status' ? r.status : (r.tecnico_id || '');
            if (atual !== guarda) return { changes: 0 };
            let i = 0; const campos = {};
            for (const parte of m[1].split(', ')) { const [col, val] = parte.split(' = '); if (val === '?') campos[col] = p[i++]; }
            Object.assign(r, campos);
            est.updates.push(campos); est.ordem.push('update'); return { changes: 1 };
        }
        if (/^INSERT INTO chamado_comentarios/.test(s)) {
            est.comentarios.push({ id: p[0], chamado_id: p[1], autor_id: p[2], texto: p[5], dados: JSON.parse(p[6]), tenant_id: p[7] }); return { changes: 1 };
        }
        if (/FROM push_inscricoes/.test(s)) return { rows: p[0] === 'u_tec2' ? [{ id: 1, endpoint: 'https://push/x', falhas: 0 }] : [] };
        if (/UPDATE push_inscricoes/.test(s)) return { changes: 1 };
        throw new Error('SQL nao previsto no banco falso: ' + s.slice(0, 90));
    }
    return {
        est,
        dbGet: async (sql, p = []) => exec(sql, p).row,
        dbAll: async (sql, p = []) => exec(sql, p).rows || [],
        dbRun: async (sql, p = []) => exec(sql, p),
    };
}
const linha = (db, id = 'ch1') => db.est.chamados.get(id);
const capturar = () => {
    const fatos = [];
    Eventos.ouvir('chamado.resolvido', (f) => { fatos.push(f); }, { id: 'teste.captura' });
    return fatos;
};
test.beforeEach(() => { Eventos.limpar(); Push._usarRemetente(null); });
test.afterEach(() => { Eventos.limpar(); Push._usarRemetente(null); });

test('ciclo: Aberto para Em Andamento grava, audita de/para/origem e nao publica fato', async () => {
    const db = bancoFalso();
    const fatos = capturar();
    const r = await Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para: 'Em Andamento' });
    assert.equal(r.de, 'Aberto'); assert.equal(r.para, 'Em Andamento'); assert.equal(r.semMudanca, false);
    assert.equal(linha(db).status, 'Em Andamento');
    assert.equal(r.chamado.status, 'Em Andamento');
    const a = db.est.auditoria[0];
    assert.equal(a.acao, 'status_chamado'); assert.equal(a.user_id, 'u_tec'); assert.equal(a.entidade_id, 'ch1');
    assert.deepEqual(JSON.parse(a.detalhes_json), { de: 'Aberto', para: 'Em Andamento', origem: 'api' });
    assert.equal(fatos.length, 0);
    assert.deepEqual(r.sla, { aplica: true, calculado: false });
});

test('ciclo: primeira resolucao inicia a garantia, fecha o dados_json e publica chamado.resolvido DEPOIS do UPDATE', async () => {
    const db = bancoFalso({ status: 'Em Andamento', diasGarantia: 30 });
    const fatos = [];
    Eventos.ouvir('chamado.resolvido', (f) => { db.est.ordem.push('evento'); fatos.push(f); }, { id: 'teste.captura' });
    const r = await Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para: 'Resolvido', origem: 'tela' });
    const up = db.est.updates[0];
    assert.equal(up.status, 'Resolvido');
    assert.ok(up.data_conclusao); assert.equal(up.dias_garantia, 30);
    const dias = (new Date(up.data_garantia_fim) - new Date(up.data_conclusao)) / 86400000;
    assert.equal(Math.round(dias), 30);
    const dados = JSON.parse(up.dados_json);
    assert.equal(dados.status, 'resolvido'); assert.ok(dados.closedAt); assert.equal(dados.prioridade, 'alta');
    assert.equal(fatos.length, 1);
    assert.deepEqual([fatos[0].chamadoId, fatos[0].tenantId, fatos[0].tecnicoId, fatos[0].usuarioId, fatos[0].origem], ['ch1', T, 'u_tec', 'u_tec', 'tela']);
    assert.ok(fatos[0].em);
    assert.ok(db.est.ordem.indexOf('update') < db.est.ordem.indexOf('evento'), 'o fato so pode sair depois de gravar: ' + db.est.ordem);
    assert.equal(r.chamado.status, 'Resolvido');
});

test('ciclo: resolver de novo nao reinicia a garantia, mas o fato continua saindo', async () => {
    const db = bancoFalso({ status: 'Em Andamento', conclusao: '2026-11-01T10:00:00.000Z' });
    const fatos = capturar();
    await Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para: 'Resolvido' });
    const up = db.est.updates[0];
    assert.equal(up.data_conclusao, undefined); assert.equal(up.data_garantia_fim, undefined);
    assert.equal(linha(db).data_conclusao, '2026-11-01T10:00:00.000Z');
    assert.equal(fatos.length, 1);
});

test('ciclo: a garantia usa os dias da configuracao e cai em 90 quando nao ha configuracao', async () => {
    const g = await Ciclo.garantiaDaResolucao({ dbGet: async () => ({ valor: '45' }) }, new Date('2026-12-01T00:00:00.000Z'));
    assert.equal(g.dias_garantia, 45); assert.equal(g.data_conclusao, '2026-12-01T00:00:00.000Z'); assert.equal(g.data_garantia_fim, '2027-01-15T00:00:00.000Z');
    const padrao = await Ciclo.garantiaDaResolucao({ dbGet: async () => { throw new Error('sem tabela'); } }, new Date('2026-12-01T00:00:00.000Z'));
    assert.equal(padrao.dias_garantia, 90);
    const lixo = await Ciclo.garantiaDaResolucao({ dbGet: async () => ({ valor: 'abc' }) });
    assert.equal(lixo.dias_garantia, 90);
});

test('ciclo: transicao invalida volta 409 com o status atual e nada muda', async () => {
    const db = bancoFalso({ status: 'Fechado' });
    const fatos = capturar();
    await assert.rejects(Ciclo.mudarStatus(db, admin, { id: 'ch1', para: 'Em Andamento' }),
        (e) => e.status === 409 && e.code === 'TRANSICAO_INVALIDA' && e.statusAtual === 'Fechado' && /Permitido: Reaberto/.test(e.message));
    assert.equal(linha(db).status, 'Fechado');
    assert.equal(db.est.updates.length, 0); assert.equal(db.est.auditoria.length, 0); assert.equal(fatos.length, 0);
});

test('ciclo: quem pode a cada passo: voltar de concluido ou cancelado e so do escritorio', async () => {
    for (const [de, para] of [['Resolvido', 'Reaberto'], ['Fechado', 'Reaberto'], ['Cancelado', 'Aberto']]) {
        const db = bancoFalso({ status: de });
        await assert.rejects(Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para }), (e) => e.status === 403 && e.code === 'SEM_PERMISSAO', `${de}>${para}`);
        assert.equal(linha(db).status, de);
        await Ciclo.mudarStatus(db, admin, { id: 'ch1', para });
        assert.equal(linha(db).status, para);
    }
    const db = bancoFalso({ status: 'Resolvido' });
    await Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para: 'Fechado' });
    assert.equal(linha(db).status, 'Fechado');
});

test('ciclo: tecnico so mexe no chamado dele; financeiro e cliente nao mudam status', async () => {
    const db = bancoFalso();
    await assert.rejects(Ciclo.mudarStatus(db, outroTec, { id: 'ch1', para: 'Em Andamento' }), (e) => e.status === 403);
    await assert.rejects(Ciclo.mudarStatus(db, financeiro, { id: 'ch1', para: 'Em Andamento' }), (e) => e.status === 403);
    await assert.rejects(Ciclo.mudarStatus(db, cliente, { id: 'ch1', para: 'Em Andamento' }), (e) => e.status === 403);
    const semDono = bancoFalso({ tecnico: null });
    await assert.rejects(Ciclo.mudarStatus(semDono, tecnico, { id: 'ch1', para: 'Em Andamento' }), (e) => e.status === 403);
    await Ciclo.mudarStatus(semDono, admin, { id: 'ch1', para: 'Em Andamento' });
    assert.equal(linha(semDono).status, 'Em Andamento');
    assert.equal(linha(db).status, 'Aberto');
});

test('ciclo: se a pessoa viu um status e o chamado ja mudou, volta 409 CONFLITO com o status atual', async () => {
    const db = bancoFalso({ status: 'Em Andamento' });
    await assert.rejects(Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para: 'Resolvido', statusVisto: 'Aberto' }),
        (e) => e.status === 409 && e.code === 'CONFLITO' && e.statusAtual === 'Em Andamento');
    assert.equal(linha(db).status, 'Em Andamento');
    await Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para: 'Resolvido', statusVisto: 'Em Andamento' });
    assert.equal(linha(db).status, 'Resolvido');
});

test('ciclo: alguem muda o chamado entre a leitura e a gravacao: 409, sem auditoria nem fato', async () => {
    const db = bancoFalso({ status: 'Aberto' });
    const fatos = capturar();
    db.est.aposCarregar = (est) => { est.chamados.get('ch1').status = 'Aguardando Peça'; };
    await assert.rejects(Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para: 'Resolvido' }), (e) => e.status === 409 && e.code === 'CONFLITO');
    assert.equal(linha(db).status, 'Aguardando Peça');
    assert.equal(db.est.auditoria.length, 0); assert.equal(fatos.length, 0);
});

test('ciclo: pedir o status que ja esta nao grava, nao audita e nao publica', async () => {
    const db = bancoFalso({ status: 'Resolvido', conclusao: '2026-11-01T00:00:00Z' });
    const fatos = capturar();
    const r = await Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para: 'Resolvido' });
    assert.equal(r.semMudanca, true);
    assert.equal(db.est.updates.length, 0); assert.equal(db.est.auditoria.length, 0); assert.equal(fatos.length, 0);
});

test('ciclo: pedidos invalidos e chamado de outra empresa ou excluido', async () => {
    const db = bancoFalso();
    await assert.rejects(Ciclo.mudarStatus(db, admin, { id: 'ch1', para: 'Sumiu' }), (e) => e.status === 400 && e.code === 'STATUS_INVALIDO');
    await assert.rejects(Ciclo.mudarStatus(db, admin, { id: 'x', para: 'Resolvido' }), (e) => e.status === 400 && e.code === 'CHAMADO_INVALIDO');
    await assert.rejects(Ciclo.mudarStatus(db, admin, { id: "ch1'; DROP", para: 'Resolvido' }), (e) => e.code === 'CHAMADO_INVALIDO');
    await assert.rejects(Ciclo.mudarStatus(db, admin, { id: 'ch_fantasma', para: 'Resolvido' }), (e) => e.status === 404);
    await assert.rejects(Ciclo.mudarStatus(db, { ...admin, tenantId: 'tnt_b' }, { id: 'ch1', para: 'Resolvido' }), (e) => e.status === 404 && e.code === 'CHAMADO_NAO_ENCONTRADO');
    linha(db).deleted = 1;
    await assert.rejects(Ciclo.mudarStatus(db, admin, { id: 'ch1', para: 'Resolvido' }), (e) => e.status === 404);
    assert.equal(db.est.updates.length, 0);
});

test('ciclo: transferir muda o tecnico, deixa comentario interno, audita e avisa o novo tecnico', async () => {
    const db = bancoFalso();
    const avisos = [];
    Push._usarRemetente(async (ins, corpo) => { avisos.push(JSON.parse(corpo)); });
    const r = await Ciclo.transferir(db, tecnico, { id: 'ch1', paraTecnicoId: 'u_tec2', motivo: 'Vou viajar amanhã' });
    assert.equal(linha(db).tecnico_id, 'u_tec2');
    assert.equal(r.de, 'u_tec'); assert.equal(r.para, 'u_tec2'); assert.equal(r.paraNome, 'Rita Tecnica');
    assert.equal(db.est.comentarios.length, 1);
    const c = db.est.comentarios[0];
    assert.match(c.texto, /transferido para Rita Tecnica\. Motivo: Vou viajar amanhã/);
    assert.deepEqual(c.dados, { tipo: 'transferencia', de: 'u_tec', para: 'u_tec2' });
    assert.equal(c.tenant_id, T);
    const a = db.est.auditoria.find((x) => x.acao === 'transferir_chamado');
    assert.deepEqual(JSON.parse(a.detalhes_json), { de: 'u_tec', para: 'u_tec2', motivo: 'Vou viajar amanhã' });
    await new Promise((res) => setImmediate(res));
    assert.equal(avisos.length, 1);
    assert.match(avisos[0].titulo, /transferido para você/); assert.match(avisos[0].texto, /1001/);
});

test('ciclo: o escritorio transfere qualquer chamado; tecnico de outro chamado nao', async () => {
    const db = bancoFalso();
    await assert.rejects(Ciclo.transferir(db, outroTec, { id: 'ch1', paraTecnicoId: 'u_tec2', motivo: 'quero esse' }), (e) => e.status === 403);
    await assert.rejects(Ciclo.transferir(db, financeiro, { id: 'ch1', paraTecnicoId: 'u_tec2', motivo: 'quero esse' }), (e) => e.status === 403);
    assert.equal(linha(db).tecnico_id, 'u_tec');
    await Ciclo.transferir(db, admin, { id: 'ch1', paraTecnicoId: 'u_tec2', motivo: 'redistribuição' });
    assert.equal(linha(db).tecnico_id, 'u_tec2');
    const semDono = bancoFalso({ tecnico: null });
    await Ciclo.transferir(semDono, admin, { id: 'ch1', paraTecnicoId: 'u_tec2', motivo: 'primeira atribuição' });
    assert.equal(linha(semDono).tecnico_id, 'u_tec2');
});

test('ciclo: transferir recusa motivo curto, mesmo tecnico, destino invalido e chamado encerrado', async () => {
    const db = bancoFalso();
    await assert.rejects(Ciclo.transferir(db, admin, { id: 'ch1', paraTecnicoId: 'u_tec2', motivo: 'a' }), (e) => e.code === 'MOTIVO_OBRIGATORIO');
    await assert.rejects(Ciclo.transferir(db, admin, { id: 'ch1', paraTecnicoId: 'u_tec2' }), (e) => e.code === 'MOTIVO_OBRIGATORIO');
    await assert.rejects(Ciclo.transferir(db, admin, { id: 'ch1', paraTecnicoId: 'u_tec', motivo: 'sem sentido' }), (e) => e.status === 400 && e.code === 'MESMO_TECNICO');
    await assert.rejects(Ciclo.transferir(db, admin, { id: 'ch1', paraTecnicoId: '', motivo: 'para ninguém' }), (e) => e.code === 'DESTINO_INVALIDO');
    for (const alvo of ['u_off', 'u_fin', 'u_fantasma']) {
        await assert.rejects(Ciclo.transferir(db, admin, { id: 'ch1', paraTecnicoId: alvo, motivo: 'tentativa' }), (e) => e.status === 400 && e.code === 'DESTINO_INVALIDO', alvo);
    }
    for (const status of ['Fechado', 'Cancelado']) {
        const enc = bancoFalso({ status });
        await assert.rejects(Ciclo.transferir(enc, admin, { id: 'ch1', paraTecnicoId: 'u_tec2', motivo: 'tarde demais' }), (e) => e.status === 409 && e.code === 'CHAMADO_ENCERRADO');
    }
    assert.equal(linha(db).tecnico_id, 'u_tec');
    assert.equal(db.est.comentarios.length, 0); assert.equal(db.est.auditoria.length, 0);
});

test('ciclo: se o tecnico mudou entre a leitura e a gravacao, a transferencia volta 409 e nao deixa rastro', async () => {
    const db = bancoFalso();
    db.est.aposCarregar = (est) => { est.chamados.get('ch1').tecnico_id = 'u_tec2'; };
    await assert.rejects(Ciclo.transferir(db, admin, { id: 'ch1', paraTecnicoId: 'u_tec2', motivo: 'corrida' }), (e) => e.status === 409 && e.code === 'CONFLITO');
    assert.equal(db.est.comentarios.length, 0); assert.equal(db.est.auditoria.length, 0);
});

test('ciclo: historico mostra criacao, status e transferencia em ordem, e respeita o perfil', async () => {
    const db = bancoFalso();
    for (const a of [
        { acao: 'criar_chamado', entidade: 'chamado', entidade_id: 'ch1', user_id: 'u_admin', user_name: 'Ana Admin', detalhes_json: '{"titulo":"Ar sem gelar"}' },
        { acao: 'login', entidade: 'chamado', entidade_id: 'ch1', user_id: 'x', user_name: 'x', detalhes_json: '{}' },
        { acao: 'status_chamado', entidade: 'chamado', entidade_id: 'ch_outro', user_id: 'u', user_name: 'u', detalhes_json: '{}' },
    ]) db.est.auditoria.push({ ...a, created_at: '2026-12-28T09:00:00Z', id: db.est.auditoria.length + 1 });
    await Ciclo.mudarStatus(db, tecnico, { id: 'ch1', para: 'Em Andamento' });
    await Ciclo.transferir(db, admin, { id: 'ch1', paraTecnicoId: 'u_tec2', motivo: 'redistribuição' });
    const h = await Ciclo.historico(db, admin, 'ch1');
    assert.deepEqual(h.map((x) => x.acao), ['criar_chamado', 'status_chamado', 'transferir_chamado']);
    assert.deepEqual(h[1].detalhes, { de: 'Aberto', para: 'Em Andamento', origem: 'api' });
    assert.equal(h[1].usuarioNome, 'Tiago Tecnico');
    assert.equal((await Ciclo.historico(db, financeiro, 'ch1')).length, 3);
    assert.equal((await Ciclo.historico(db, outroTec, 'ch1')).length, 3);
    await assert.rejects(Ciclo.historico(db, tecnico, 'ch1'), (e) => e.status === 403);
    await assert.rejects(Ciclo.historico(db, cliente, 'ch1'), (e) => e.status === 403);
    await assert.rejects(Ciclo.historico(db, { ...admin, tenantId: 'tnt_b' }, 'ch1'), (e) => e.status === 404);
});

test('ciclo: as rotas estao ligadas no server.js, sem importar database.js, e a tela, o app e o ciclo usam a mesma regra', () => {
    const raiz = path.join(__dirname, '..');
    const ler = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8');
    assert.match(ler('server.js'), /app\.use\('\/api\/chamados', require\('\.\/routes\/chamadosCiclo'\)\)/);
    const rota = ler('routes/chamadosCiclo.js');
    assert.doesNotMatch(rota, /require\(['"]\.\.\/database['"]\)/);
    for (const f of ['mudarStatus', 'transferir', 'historico']) assert.match(rota, new RegExp(`Ciclo\\.${f}\\(`));
    // a tela (PATCH legado) entrega o status ao ciclo; o app do tecnico usa as funcoes do ciclo direto
    assert.match(ler('routes/crm.js'), /Ciclo\.mudarStatus\(/, 'routes/crm.js deve mudar o status pelo ciclo');
    assert.doesNotMatch(ler('routes/crm.js'), /configuracoes_garantia/, 'routes/crm.js nao pode ter copia da regra da garantia');
    {
        const src = ler('services/campo/CampoService.js');
        assert.match(src, /Ciclo\.garantiaDaResolucao\(/, 'CampoService deve usar a regra unica da garantia');
        assert.match(src, /Ciclo\.publicarResolvido\(/, 'CampoService deve publicar pelo ponto unico');
        assert.doesNotMatch(src, /configuracoes_garantia/, 'CampoService nao pode ter copia da regra da garantia');
    }
    assert.doesNotMatch(ler('services/campo/CampoService.js'), /Eventos\.publicar/);
    assert.match(ler('services/chamados/ChamadoManager.js'), /Eventos\.publicar\(\{ dbRun, dbGet, dbAll \}, 'chamado\.resolvido'/);
});
