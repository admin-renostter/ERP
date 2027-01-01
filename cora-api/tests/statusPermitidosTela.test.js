'use strict';
// O seletor de status da tela so oferece o que o servidor aceita a partir do status atual (antes listava todos
// e o usuario so descobria o erro 409 depois de escolher). Sem rede e sem navegador.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Api = require('../../js/chamados-api.js');
const Ciclo = require('../services/chamados/ciclo');

const raiz = path.join(__dirname, '..', '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

// Como a tela (js/db-remote.js) traduz o status da tela para o do banco
const DB_DA_TELA = {
    aberto: 'Aberto', andamento: 'Em Andamento', aguardando: 'Aguardando Peça', aguardando_aprovacao: 'Aguardando Peça',
    aguardando_aprovacao_pecas: 'Aguardando Peça', resolvido: 'Resolvido', fechado: 'Fechado', cancelado: 'Cancelado'
};

test('o mapa da tela usado neste teste e o mesmo de js/db-remote.js', () => {
    const src = ler('js/db-remote.js');
    for (const [ui, db] of Object.entries(DB_DA_TELA)) {
        assert.ok(src.includes(ui + ": '" + db + "'"), ui + ' -> ' + db + ' nao bate com db-remote.js');
    }
});

test('o status atual sempre esta na lista e o resto vem da tabela do servidor', () => {
    for (const atual of Object.keys(DB_DA_TELA)) {
        const lista = Api.statusPermitidos(atual, 'superadmin');
        assert.equal(lista[0], atual, atual + ': o atual vem primeiro');
        const bancoAtual = DB_DA_TELA[atual];
        const aceitos = Ciclo.TRANSICOES[bancoAtual] || [];
        for (const alvo of lista.slice(1)) {
            assert.ok(aceitos.includes(DB_DA_TELA[alvo]), `${atual} -> ${alvo} seria recusado pelo servidor (${bancoAtual} -> ${DB_DA_TELA[alvo]})`);
        }
        // e nada que o servidor aceita e a tela sabe pedir fica de fora
        for (const alvo of Object.keys(DB_DA_TELA)) {
            if (DB_DA_TELA[alvo] === bancoAtual) continue; // mesmo status do banco (ex.: aguardando -> aprovacao) nao e transicao
            if (aceitos.includes(DB_DA_TELA[alvo])) assert.ok(lista.includes(alvo), `${atual} -> ${alvo} e aceito e nao foi oferecido`);
        }
    }
});

test('chamado fechado nao oferece troca nenhuma (so o proprio status)', () => {
    assert.deepEqual(Api.statusPermitidos('fechado', 'superadmin'), ['fechado']);
    assert.deepEqual(Api.statusPermitidos('fechado', 'tecnico'), ['fechado']);
});

test('resolvido so vai para andamento ou fechado', () => {
    assert.deepEqual(Api.statusPermitidos('resolvido', 'admin'), ['resolvido', 'andamento', 'fechado']);
});

test('em andamento oferece as tres formas de aguardar, mas nao oferece a si mesmo duas vezes', () => {
    const l = Api.statusPermitidos('andamento', 'tecnico');
    assert.equal(l.filter((s) => s === 'andamento').length, 1);
    for (const s of ['aguardando', 'aguardando_aprovacao', 'aguardando_aprovacao_pecas', 'resolvido', 'aberto', 'cancelado']) assert.ok(l.includes(s), s);
    assert.ok(!l.includes('fechado'), 'andamento nao vai direto para fechado');
});

test('so o escritorio tira um chamado do cancelado (regra SO_ADMIN do servidor)', () => {
    assert.ok(Ciclo.SO_ADMIN.has('Cancelado>Aberto'));
    assert.deepEqual(Api.statusPermitidos('cancelado', 'admin'), ['cancelado', 'aberto']);
    assert.deepEqual(Api.statusPermitidos('cancelado', 'superadmin'), ['cancelado', 'aberto']);
    assert.deepEqual(Api.statusPermitidos('cancelado', 'tecnico'), ['cancelado']);
});

test('status ou papel desconhecido: devolve null e a tela oferece todos como antes', () => {
    assert.equal(Api.statusPermitidos('agendado', 'admin'), null);
    assert.equal(Api.statusPermitidos(undefined, 'admin'), null);
    assert.equal(Api.statusPermitidos('aberto', undefined), null);
});

test('as duas telas montam o seletor com statusPermitidos e mantem o atual marcado', () => {
    for (const arq of ['js/pages/admin__tickets.js', 'js/pages/tech__tickets.js']) {
        const src = ler(arq);
        assert.ok(/ChamadosApi\.statusPermitidos\(t\.status, session\.role\)/.test(src), arq + ': chama statusPermitidos');
        assert.ok(/filter\(\(\[k\]\) => !permitidos \|\| permitidos\.includes\(k\)\)/.test(src), arq + ': filtra as opcoes');
        assert.ok(src.includes("${t.status === k ? 'selected' : ''}"), arq + ': o status atual continua selecionado');
    }
});
