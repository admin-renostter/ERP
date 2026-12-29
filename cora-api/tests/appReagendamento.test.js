'use strict';
// R3c: reagendamento da visita no app do tecnico. As regras ficam em app-tecnico/src/lib/reagendamento.ts (sem React Native,
// para testar aqui) e tem que ser identicas as do servidor (services/chamados/reagendamento.js) e as da tela web (js/reagendamento-ui.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const Ui = require('../../js/reagendamento-ui.js');

const raiz = path.join(__dirname, '..', '..');
const arqApp = (...p) => path.join(raiz, 'app-tecnico', 'src', ...p);
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');
const servidor = ler('cora-api/services/chamados/reagendamento.js');
let App;
test.before(async () => { App = await import(pathToFileURL(arqApp('lib', 'reagendamento.ts')).href); });

// 29/12/2026 15:00 em Brasilia
const AGORA = new Date('2026-12-29T15:00:00-03:00');

test('app: mesmos limites e mesmas mensagens que o servidor e que a tela web', () => {
    assert.match(servidor, /const ANTECEDENCIA_MIN_H = 2;/);
    assert.match(servidor, /const VALIDADE_H = 48;/);
    assert.equal(App.ANTECEDENCIA_H, 2);
    assert.match(servidor, /const HORIZONTE_DIAS = 90;/);
    assert.equal(App.HORIZONTE_DIAS, 90);
    assert.equal(App.MAX_MOTIVO, 300);
    const web = ler('js/reagendamento-ui.js');
    for (const msg of ['Informe a nova data e hora de início.', 'Informe o fim da visita com data e hora válidas.', 'O fim da visita precisa ser depois do início.', 'Conte o motivo do reagendamento.']) {
        assert.ok(web.includes(msg), 'a tela web nao tem: ' + msg);
        assert.ok(ler('app-tecnico/src/lib/reagendamento.ts').includes(msg), 'o app nao tem: ' + msg);
    }
    for (const msg of ['A nova data precisa ser daqui a pelo menos', 'A nova data pode ser no máximo daqui a', 'Conte o motivo do reagendamento.']) assert.ok(servidor.includes(msg), 'o servidor nao tem: ' + msg);
});

test('app: mascaraHora so aceita digitos e monta hh:mm', () => {
    assert.equal(App.mascaraHora('1'), '1');
    assert.equal(App.mascaraHora('14'), '14');
    assert.equal(App.mascaraHora('143'), '14:3');
    assert.equal(App.mascaraHora('1430'), '14:30');
    assert.equal(App.mascaraHora('14:30'), '14:30');
    assert.equal(App.mascaraHora('14h30min99'), '14:30');
    assert.equal(App.mascaraHora('abc'), '');
    assert.equal(App.mascaraHora(null), '');
});

test('app: lerDataHoraBR devolve o instante de Brasilia e recusa o que nao existe', () => {
    assert.equal(App.lerDataHoraBR('31/12/2026', '14:30'), '2026-12-31T14:30:00-03:00');
    assert.equal(new Date(App.lerDataHoraBR('31/12/2026', '14:30')).toISOString(), '2026-12-31T17:30:00.000Z');
    assert.equal(App.lerDataHoraBR('01/01/2027', '00:00'), '2027-01-01T00:00:00-03:00');
    assert.equal(App.lerDataHoraBR('29/02/2028', '23:59'), '2028-02-29T23:59:00-03:00', 'bissexto');
    for (const [d, h] of [['', ''], ['31/12/2026', ''], ['', '10:00'], ['30/02/2026', '10:00'], ['29/02/2027', '10:00'], ['31/04/2026', '10:00'], ['32/12/2026', '10:00'], ['31/13/2026', '10:00'],
        ['31/12/2026', '24:00'], ['31/12/2026', '25:00'], ['31/12/2026', '10:60'], ['31/12/2026', '1030'], ['31/12/2026', '1:30'], ['2026-12-31', '10:00'], [null, undefined]]) {
        assert.equal(App.lerDataHoraBR(d, h), null, `${d} ${h}`);
    }
});

test('app: formatarDataHora e formatarJanela dao o mesmo texto que a tela web (horario de Brasilia)', () => {
    const casos = ['2026-12-30T13:00:00Z', '2026-12-30T02:30:00Z', '2026-12-30T03:00:00Z', '2027-01-01T02:59:00Z', '2026-12-31T23:59:00-03:00'];
    for (const c of casos) assert.equal(App.formatarDataHora(c), Ui.formatarDataHora(c), c);
    assert.equal(App.formatarDataHora(new Date('2026-12-30T13:00:00Z')), '30/12/2026 10:00');
    for (const ruim of [null, undefined, '', 'amanha', 'x']) assert.equal(App.formatarDataHora(ruim), '');
    const pares = [['2026-12-30T13:00:00Z', '2026-12-30T15:00:00Z'], ['2026-12-30T13:00:00Z', null], ['2026-12-30T23:00:00Z', '2026-12-31T04:00:00Z'], [null, null], ['2026-12-30T13:00:00Z', 'x']];
    for (const [a, b] of pares) assert.equal(App.formatarJanela(a, b), Ui.formatarJanela(a, b), `${a} ${b}`);
    assert.equal(App.formatarJanela('2026-12-30T13:00:00Z', '2026-12-30T15:00:00Z'), '30/12/2026 10:00 às 12:00');
    assert.equal(App.formatarJanela('2026-12-30T23:00:00Z', '2026-12-31T04:00:00Z'), '30/12/2026 20:00 até 31/12/2026 01:00');
});

// app: data dd/mm/aaaa + hora hh:mm  ->  web: "AAAA-MM-DDThh:mm"
const paraWeb = (data, hora) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(data || '')); return m ? `${m[3]}-${m[2]}-${m[1]}T${hora}` : 'x'; };

test('app: validarProposta decide igual a tela web em todos os casos de borda', () => {
    const casos = [
        ['31/12/2026', '10:00', '', 'Peca nao chegou'],
        ['', '', '', 'Peca'],
        ['31/12/2026', '', '', 'Peca'],
        ['', '10:00', '', 'Peca'],
        ['29/12/2026', '14:00', '', 'Peca'],
        ['29/12/2026', '16:59', '', 'Peca'],
        ['29/12/2026', '17:00', '', 'Peca'],
        ['29/03/2027', '15:00', '', 'Peca'],
        ['29/03/2027', '15:01', '', 'Peca'],
        ['30/03/2027', '10:00', '', 'Peca'],
        ['31/12/2026', '10:00', '10:00', 'Peca'],
        ['31/12/2026', '10:00', '09:59', 'Peca'],
        ['31/12/2026', '10:00', '10:01', 'Peca'],
        ['31/12/2026', '10:00', '12:30', 'Peca'],
        ['31/12/2026', '10:00', 'xx', 'Peca'],
        ['31/12/2026', '10:00', '25:00', 'Peca'],
        ['31/12/2026', '10:00', '', 'ab'],
        ['31/12/2026', '10:00', '', '  abc  '],
        ['31/12/2026', '10:00', '', ''],
        ['31/12/2026', '10:00', '', ' x'.repeat(400)],
        ['30/02/2026', '10:00', '', 'Peca'],
        ['31/12/2026', '25:00', '', 'Peca'],
    ];
    for (const [data, hora, fimHora, motivo] of casos) {
        const a = App.validarProposta({ data, hora, fimHora, motivo }, AGORA);
        const w = Ui.validarProposta({ inicio: paraWeb(data, hora), fim: fimHora ? paraWeb(data, fimHora) : '', motivo }, AGORA);
        const rotulo = JSON.stringify([data, hora, fimHora, motivo.length > 20 ? 'longo' : motivo]);
        assert.equal(a.ok, w.ok, rotulo);
        if (w.ok) {
            assert.equal(a.proposta.inicio, w.inicio, rotulo);
            assert.equal(a.proposta.fim ?? null, w.fim, rotulo);
            assert.equal(a.proposta.motivo, w.motivo, rotulo);
        } else {
            assert.equal(a.erro, w.erro, rotulo);
        }
    }
    const bom = App.validarProposta({ data: '31/12/2026', hora: '10:00', motivo: ' Peca nao chegou ' }, AGORA);
    assert.deepEqual(bom, { ok: true, proposta: { inicio: '2026-12-31T10:00:00-03:00', motivo: 'Peca nao chegou' } });
    assert.deepEqual(App.validarProposta({ data: '31/12/2026', hora: '10:00', fimHora: '12:00', motivo: 'Viagem' }, AGORA).proposta, { inicio: '2026-12-31T10:00:00-03:00', fim: '2026-12-31T12:00:00-03:00', motivo: 'Viagem' });
    assert.equal('fim' in bom.proposta, false, 'sem fim, o corpo nem leva a chave');
    assert.equal(App.validarProposta({ data: '31/12/2026', hora: '10:00', motivo: '' , motivoObrigatorio: false }, AGORA).ok, true);
    assert.equal(App.validarProposta({ data: '31/12/2026', hora: '10:00', motivo: 'ab', motivoObrigatorio: true }, AGORA).ok, false);
});

test('app: montarRecusa so vira contraproposta se houver outra data; a data passa nas mesmas regras', () => {
    assert.deepEqual(App.montarRecusa({ data: '', hora: '', motivo: '' }, AGORA), { ok: true, motivo: '', contraproposta: null });
    assert.deepEqual(App.montarRecusa({ data: '', hora: '', fimHora: '', motivo: ' Nao posso ' }, AGORA), { ok: true, motivo: 'Nao posso', contraproposta: null });
    assert.deepEqual(App.montarRecusa({ data: '02/01/2027', hora: '08:00', motivo: ' Nao posso ' }, AGORA),
        { ok: true, motivo: 'Nao posso', contraproposta: { inicio: '2027-01-02T08:00:00-03:00', motivo: 'Nao posso' } });
    assert.deepEqual(App.montarRecusa({ data: '02/01/2027', hora: '08:00', fimHora: '09:30', motivo: '' }, AGORA),
        { ok: true, motivo: '', contraproposta: { inicio: '2027-01-02T08:00:00-03:00', fim: '2027-01-02T09:30:00-03:00' } });
    assert.equal(App.montarRecusa({ data: '29/12/2026', hora: '16:00', motivo: '' }, AGORA).erro, 'A nova data precisa ser daqui a pelo menos 2 horas.');
    assert.equal(App.montarRecusa({ data: '02/01/2027', hora: '', motivo: '' }, AGORA).erro, 'Informe a nova data e hora de início.', 'data sem hora nao some em silencio');
    assert.equal(App.montarRecusa({ data: '', hora: '08:00', motivo: '' }, AGORA).erro, 'Informe a nova data e hora de início.');
    assert.equal(App.montarRecusa({ data: '', hora: '', fimHora: '09:00', motivo: '' }, AGORA).ok, false, 'so o fim preenchido tambem avisa');
    assert.equal(App.montarRecusa({ data: '02/01/2027', hora: '08:00', fimHora: '07:00', motivo: '' }, AGORA).erro, 'O fim da visita precisa ser depois do início.');
    assert.equal(App.montarRecusa({ data: '', hora: '', motivo: 'x'.repeat(400) }, AGORA).motivo.length, 300);
});

const pedido = { id: 'p1', status: 'pendente', propostoPorPapel: 'cliente', propostoPorNome: 'Maria', motivo: 'Viagem', novoInicio: '2026-12-31T13:00:00Z', novoFim: '2026-12-31T15:00:00Z', expiraEm: '2026-12-30T12:00:00Z' };

test('app: textoPedido diz quem propos, a nova janela e o motivo', () => {
    assert.equal(App.textoPedido(pedido, 'tecnico'), 'O cliente (Maria) propõe remarcar a visita para 31/12/2026 10:00 às 12:00. Motivo: Viagem');
    assert.equal(App.textoPedido({ ...pedido, propostoPorNome: null, motivo: '' }, 'tecnico'), 'O cliente propõe remarcar a visita para 31/12/2026 10:00 às 12:00.');
    assert.equal(App.textoPedido({ ...pedido, propostoPorPapel: 'tecnico', propostoPorNome: 'Tiago' }, 'tecnico'), 'Você propôs remarcar a visita para 31/12/2026 10:00 às 12:00. Motivo: Viagem');
    assert.equal(App.textoPedido({ ...pedido, propostoPorPapel: 'escritorio', propostoPorNome: 'Ana' }, 'tecnico'), 'O escritório (Ana) propõe remarcar a visita para 31/12/2026 10:00 às 12:00. Motivo: Viagem');
    assert.equal(App.textoPedido({ ...pedido, propostoPorPapel: 'tecnico', propostoPorNome: 'Tiago' }, 'cliente'), 'O técnico (Tiago) propõe remarcar a visita para 31/12/2026 10:00 às 12:00. Motivo: Viagem');
    assert.match(App.textoPedido({ ...pedido, novoFim: null }, 'tecnico'), /para 31\/12\/2026 10:00\./);
});

test('app: textoUltimo mostra o resultado do ultimo pedido ja encerrado', () => {
    const h = (status, extra) => App.textoUltimo({ ...pedido, status, respondidoEm: '2026-12-28T13:00:00Z', respostaMotivo: 'Nao posso', ...extra });
    assert.equal(h('aceito'), 'Último pedido de reagendamento: aceito em 28/12/2026 10:00. Nao posso');
    assert.equal(h('recusado'), 'Último pedido de reagendamento: recusado em 28/12/2026 10:00. Nao posso');
    assert.equal(h('cancelado', { respostaMotivo: '' }), 'Último pedido de reagendamento: cancelado em 28/12/2026 10:00.');
    assert.equal(h('expirado', { respondidoEm: null, respostaMotivo: null }), 'Último pedido de reagendamento: venceu sem resposta.');
    assert.equal(h('pendente'), '');
    assert.equal(h('outro'), '');
    assert.equal(App.textoUltimo(null), '');
    assert.equal(App.textoUltimo(undefined), '');
});

test('app: chamadoEncerrado e as urls batem com as rotas do servidor', () => {
    for (const st of ['Resolvido', 'Fechado', 'Cancelado']) assert.equal(App.chamadoEncerrado(st), true, st);
    for (const st of ['Aberto', 'Em Andamento', 'Aguardando Peça', 'Agendado', '', null, undefined]) assert.equal(App.chamadoEncerrado(st), false, String(st));
    assert.equal(App.urlReagendamento('ch 1/a'), '/api/chamados/ch%201%2Fa/reagendamento');
    assert.equal(App.urlPedido('p 1', 'responder'), '/api/chamados/reagendamentos/p%201/responder');
    assert.equal(App.urlPedido('p1', 'cancelar'), '/api/chamados/reagendamentos/p1/cancelar');
    const rotas = ler('cora-api/routes/chamadosCiclo.js');
    assert.match(rotas, /router\.get\('\/:id\/reagendamento'/);
    assert.match(rotas, /router\.post\('\/:id\/reagendamento'/);
    assert.match(rotas, /router\.post\('\/reagendamentos\/:pid\/responder'/);
    assert.match(rotas, /router\.post\('\/reagendamentos\/:pid\/cancelar'/);
    assert.match(ler('cora-api/server.js'), /app\.use\('\/api\/chamados', .*chamadosCiclo/);
});

test('app: a tela do chamado mostra o cartao (so em chamado de pe) e o cartao usa as rotas e os corpos certos', () => {
    const tela = ler('app-tecnico/src/app/chamado/[id].tsx');
    assert.match(tela, /import \{ ReagendarVisita \} from '@\/components\/reagendar-visita';/);
    assert.match(tela, /import \{ chamadoEncerrado \} from '@\/lib\/reagendamento';/);
    assert.match(tela, /\{chamadoEncerrado\(c\.status\) \? null : <ReagendarVisita chamadoId=\{c\.id\} \/>\}/);
    const comp = ler('app-tecnico/src/components/reagendar-visita.tsx');
    assert.match(comp, /api<\{ data: Estado \}>\(urlReagendamento\(chamadoId\)\)/);
    assert.match(comp, /api\(urlReagendamento\(chamadoId\), \{ metodo: 'POST', corpo: \{ \.\.\.e\.proposta \} \}\)/);
    assert.match(comp, /api\(urlPedido\(pend\.id, 'responder'\), \{ metodo: 'POST', corpo: \{ aceitar: true \} \}\)/);
    assert.match(comp, /corpo: \{ aceitar: false, motivo: e\.motivo \|\| undefined, \.\.\.\(e\.contraproposta \? \{ contraproposta: e\.contraproposta \} : \{\}\) \}/);
    assert.match(comp, /api\(urlPedido\(pend\.id, 'cancelar'\), \{ metodo: 'POST', corpo: \{ motivo: '' \} \}\)/);
    assert.match(comp, /textoPedido\(estado\.pendente, 'tecnico'\)/);
    assert.match(comp, /estado\?\.podeResponder/);
    assert.match(comp, /estado\?\.podeSolicitar/);
    assert.match(comp, /estado\?\.podeCancelar/);
    assert.match(comp, /Alert\.alert\('Aceitar a nova data\?'/);
    assert.match(comp, /Alert\.alert\('Cancelar o pedido\?'/);
    assert.match(comp, /\}, \[chamadoId, online\]\);/, 'recarrega quando a internet volta');
    // sem internet (ou com uma chamada em andamento) nenhum dos quatro botoes de acao pode estar liberado
    assert.equal(comp.split('desabilitado={!online || ocupado}').length - 1, 4, 'os quatro botoes de acao ficam travados sem internet');
    ['Aceitar nova data', 'Recusar', 'Reagendar visita', 'Cancelar pedido'].forEach(function (titulo) {
        const i = comp.indexOf('<Botao titulo="' + titulo + '"');
        assert.ok(i >= 0, 'botao ' + titulo + ' existe');
        const fim = comp.indexOf('/>', i);
        assert.ok(comp.slice(i, fim).includes('desabilitado={!online || ocupado}'), 'botao ' + titulo + ' trava sem internet');
    });
});
