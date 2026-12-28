'use strict';
// Fase 2.1: barramento de eventos em memoria. Cada teste trava uma regra do plano (ver o cabecalho de services/eventos.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const Eventos = require('../services/eventos');

function bancoFalso() {
    const gravados = [];
    return {
        gravados,
        dbRun: async (sql, p) => { gravados.push({ sql, acao: p[2], entidade: p[3], entidadeId: p[4], detalhes: JSON.parse(p[5]) }); },
    };
}

test.beforeEach(() => Eventos.limpar());

test('entrega na ordem em que os ouvintes se registraram, com o conteudo e o contexto', async () => {
    const db = bancoFalso();
    const visto = [];
    Eventos.ouvir('chamado.resolvido', async (fato, ctx) => { visto.push(['a', fato.chamadoId, ctx.evento, ctx.db === db]); }, { id: 'a' });
    Eventos.ouvir('chamado.resolvido', (fato) => { visto.push(['b', fato.chamadoId]); }, { id: 'b' });
    Eventos.ouvir('chamado.resolvido', function c(fato) { visto.push(['c', fato.chamadoId]); });
    const r = await Eventos.publicar(db, 'chamado.resolvido', { chamadoId: 'CH-1' });
    assert.deepEqual(visto, [['a', 'CH-1', 'chamado.resolvido', true], ['b', 'CH-1'], ['c', 'CH-1']]);
    assert.deepEqual(r, { evento: 'chamado.resolvido', entregues: 3, falhas: [] });
    assert.deepEqual(Eventos.ouvintesDe('chamado.resolvido'), ['a', 'b', 'c']);
});

test('ouvinte com erro nao derruba os outros: o erro vai para a auditoria e para o resultado', async () => {
    const db = bancoFalso();
    const rodou = [];
    Eventos.ouvir('contrato.assinado', () => { rodou.push('antes'); }, { id: 'antes' });
    Eventos.ouvir('contrato.assinado', async () => { throw new Error('cobranca fora do ar'); }, { id: 'cobranca.criar' });
    Eventos.ouvir('contrato.assinado', () => { rodou.push('depois'); }, { id: 'depois' });
    const r = await Eventos.publicar(db, 'contrato.assinado', { contratoId: 'CT-9' });
    assert.deepEqual(rodou, ['antes', 'depois'], 'o ouvinte depois do que falhou tambem precisa rodar');
    assert.equal(r.entregues, 2);
    assert.deepEqual(r.falhas, [{ ouvinte: 'cobranca.criar', erro: 'cobranca fora do ar' }]);
    assert.equal(db.gravados.length, 1);
    assert.equal(db.gravados[0].acao, Eventos.ACAO_ERRO);
    assert.equal(db.gravados[0].entidade, 'evento');
    assert.equal(db.gravados[0].entidadeId, 'contrato.assinado');
    assert.deepEqual(db.gravados[0].detalhes, { ouvinte: 'cobranca.criar', evento: 'contrato.assinado', erro: 'cobranca fora do ar' });
});

test('erro sincrono do ouvinte e tratado do mesmo jeito', async () => {
    const db = bancoFalso();
    Eventos.ouvir('pagamento.confirmado', () => { throw new RangeError('valor invalido'); }, { id: 'conciliar' });
    const r = await Eventos.publicar(db, 'pagamento.confirmado', { id: 1 });
    assert.deepEqual(r.falhas, [{ ouvinte: 'conciliar', erro: 'valor invalido' }]);
    assert.equal(db.gravados.length, 1);
});

test('se a propria auditoria falhar, publicar continua entregando aos proximos', async () => {
    const db = { dbRun: async () => { throw new Error('banco recusou'); } };
    const rodou = [];
    Eventos.ouvir('reuniao.encerrada', () => { throw new Error('x'); }, { id: 'ruim' });
    Eventos.ouvir('reuniao.encerrada', () => { rodou.push('bom'); }, { id: 'bom' });
    const r = await Eventos.publicar(db, 'reuniao.encerrada', { reuniaoId: 'R-1' });
    assert.deepEqual(rodou, ['bom']);
    assert.equal(r.entregues, 1);
    assert.equal(r.falhas.length, 1);
});

test('o ouvinte recebe uma copia congelada: nao altera o que o proximo le nem o objeto de quem publicou', async () => {
    const original = { chamadoId: 'CH-2', pecas: 3 };
    const lidos = [];
    Eventos.ouvir('chamado.resolvido', (fato) => { fato.pecas = 99; }, { id: 'mexe' });
    Eventos.ouvir('chamado.resolvido', (fato) => { lidos.push(fato.pecas); }, { id: 'le' });
    const r = await Eventos.publicar(null, 'chamado.resolvido', original);
    assert.deepEqual(lidos, [3]);
    assert.equal(original.pecas, 3);
    assert.equal(r.falhas.length, 1);
    assert.equal(r.falhas[0].ouvinte, 'mexe');
});

test('sem banco (db nulo) e sem ouvintes: publicar nao quebra e nao grava nada', async () => {
    assert.deepEqual(await Eventos.publicar(null, 'chamado.resolvido', {}), { evento: 'chamado.resolvido', entregues: 0, falhas: [] });
    Eventos.ouvir('chamado.resolvido', () => { throw new Error('sem db'); }, { id: 'sem-db' });
    const r = await Eventos.publicar(null, 'chamado.resolvido', {});
    assert.equal(r.falhas.length, 1);
});

test('nome de evento invalido, ouvinte repetido ou sem identificacao sao erro de quem chama', async () => {
    for (const ruim of ['', 'chamado', 'Chamado.Resolvido', 'chamado.resolvido.agora', 'chamado.', 7, null]) {
        assert.throws(() => Eventos.ouvir(ruim, () => {}, { id: 'x' }), TypeError, `ouvir aceitou ${ruim}`);
        await assert.rejects(Eventos.publicar(null, ruim, {}), TypeError, `publicar aceitou ${ruim}`);
    }
    Eventos.ouvir('chamado.resolvido', () => {}, { id: 'um' });
    assert.throws(() => Eventos.ouvir('chamado.resolvido', () => {}, { id: 'um' }), /ja ouve/);
    assert.throws(() => Eventos.ouvir('chamado.resolvido', () => {}), /informe \{ id \}/);
    assert.throws(() => Eventos.ouvir('chamado.resolvido', 'nao e funcao', { id: 'y' }), TypeError);
    Eventos.ouvir('contrato.assinado', () => {}, { id: 'um' }); // o mesmo id em outro evento e permitido
});

test('a funcao devolvida por ouvir() remove so aquele ouvinte', async () => {
    const rodou = [];
    const sair = Eventos.ouvir('chamado.resolvido', () => { rodou.push('a'); }, { id: 'a' });
    Eventos.ouvir('chamado.resolvido', () => { rodou.push('b'); }, { id: 'b' });
    sair();
    await Eventos.publicar(null, 'chamado.resolvido', {});
    assert.deepEqual(rodou, ['b']);
    assert.deepEqual(Eventos.ouvintesDe('chamado.resolvido'), ['b']);
    sair(); // remover duas vezes nao quebra
});

test('registrar ou remover durante a entrega nao muda a rodada em curso', async () => {
    const rodou = [];
    Eventos.ouvir('chamado.resolvido', () => { rodou.push('a'); Eventos.ouvir('chamado.resolvido', () => { rodou.push('tardio'); }, { id: 'tardio' }); }, { id: 'a' });
    await Eventos.publicar(null, 'chamado.resolvido', {});
    assert.deepEqual(rodou, ['a']);
    await Eventos.publicar(null, 'chamado.resolvido', {});
    // na 2a rodada o 'a' tenta registrar o 'tardio' de novo (erro de repeticao, tratado como falha do 'a') e o 'tardio' ja entra
    assert.deepEqual(rodou, ['a', 'a', 'tardio']);
});

test('mensagem de erro muito longa e cortada na auditoria', async () => {
    const db = bancoFalso();
    Eventos.ouvir('chamado.resolvido', () => { throw new Error('x'.repeat(5000)); }, { id: 'longo' });
    const r = await Eventos.publicar(db, 'chamado.resolvido', {});
    assert.equal(r.falhas[0].erro.length, 300);
    assert.equal(db.gravados[0].detalhes.erro.length, 300);
});

test('o barramento e puro: nao importa o banco (nem database.js nem o provedor)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'eventos.js'), 'utf8');
    assert.ok(!/require\((['"`])[^'"`]*(database|db\/provedor)\1\)/.test(src), 'eventos.js importa o banco');
    assert.ok(/require\('\.\/auditoria'\)/.test(src), 'eventos.js precisa gravar o erro pelo servico unico de auditoria');
});
