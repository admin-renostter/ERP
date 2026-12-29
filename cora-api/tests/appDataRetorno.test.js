'use strict';
// F2b: o app do tecnico pede a data de retorno da peca. As regras da data ficam em app-tecnico/src/lib/data-retorno.ts (sem
// React Native, para testar aqui) e tem que ser identicas as do servidor (services/chamados/esperaPeca.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const EsperaPeca = require('../services/chamados/esperaPeca');

const raiz = path.join(__dirname, '..', '..');
const arqApp = (...p) => path.join(raiz, 'app-tecnico', 'src', ...p);
let App;
test.before(async () => { App = await import(pathToFileURL(arqApp('lib', 'data-retorno.ts')).href); });

// 29/12/2026 02:30 UTC ainda e 28/12 em Brasilia (UTC-3)
const AGORA = new Date('2026-12-29T02:30:00Z');
const servidor = (v) => { try { return { ok: true, dia: EsperaPeca.validarRetorno(v, AGORA) }; } catch (e) { return { ok: false, erro: e.message }; } };

test('app: validarDia da o mesmo resultado e a mesma mensagem que o servidor', () => {
    const casos = ['', '   ', null, undefined, 'amanha', '29/12/2026', '2026-02-30', '2026-13-01', '2026-12-27', '2026-12-28', '2026-12-29',
        '2027-12-28', '2027-12-29', '2028-01-30'];
    // (o servidor tambem aceita um instante ISO, como 2026-12-28T10:00:00Z; o app so manda AAAA-MM-DD, entao nao entra aqui)
    for (const v of casos) {
        const a = App.validarDia(v, AGORA);
        const b = servidor(v);
        if (b.ok) assert.deepEqual(a, { ok: true, dia: b.dia }, `valor ${JSON.stringify(v)}`);
        else assert.deepEqual(a, { ok: false, erro: b.erro }, `valor ${JSON.stringify(v)}`);
    }
});

test('app: o dia e o de Brasilia, nao o de Greenwich', () => {
    assert.equal(App.hojeSP(new Date('2026-12-29T02:59:59Z')), '2026-12-28');
    assert.equal(App.hojeSP(new Date('2026-12-29T03:00:00Z')), '2026-12-29');
    assert.equal(App.hojeSP(Date.parse('2026-12-29T02:59:59Z')), '2026-12-28', 'aceita milissegundos');
    assert.equal(App.validarDia('2026-12-28', AGORA).ok, true, 'hoje em Brasilia vale');
    assert.equal(App.validarDia('2026-12-27', AGORA).ok, false, 'ontem nao');
});

test('app: limite de 365 dias', () => {
    assert.equal(App.LIMITE_DIAS, 365);
    assert.equal(App.validarDia('2027-12-28', AGORA).ok, true);
    const r = App.validarDia('2027-12-29', AGORA);
    assert.equal(r.ok, false);
    assert.match(r.erro, /longe demais \(máximo de 365 dias\)/);
});

test('app: mascaraData digita dd/mm/aaaa e ignora o resto', () => {
    assert.equal(App.mascaraData(''), '');
    assert.equal(App.mascaraData('3'), '3');
    assert.equal(App.mascaraData('31'), '31');
    assert.equal(App.mascaraData('311'), '31/1');
    assert.equal(App.mascaraData('3112'), '31/12');
    assert.equal(App.mascaraData('31122'), '31/12/2');
    assert.equal(App.mascaraData('31122026'), '31/12/2026');
    assert.equal(App.mascaraData('311220269999'), '31/12/2026', 'no maximo 8 digitos');
    assert.equal(App.mascaraData('31/12/2026'), '31/12/2026', 'ja mascarado continua igual');
    assert.equal(App.mascaraData('3a1b2c'), '31/2', 'tira o que nao e digito');
    assert.equal(App.mascaraData(null), '');
});

test('app: lerDataBR so aceita dia que existe no calendario', () => {
    assert.equal(App.lerDataBR('31/12/2026'), '2026-12-31');
    assert.equal(App.lerDataBR(' 05/01/2027 '), '2027-01-05');
    assert.equal(App.lerDataBR('29/02/2028'), '2028-02-29', 'ano bissexto');
    for (const v of ['29/02/2027', '30/02/2026', '31/04/2026', '32/01/2026', '00/01/2026', '01/13/2026', '2026-12-31', '1/1/2026', 'amanha', '', null]) {
        assert.equal(App.lerDataBR(v), null, `valor ${JSON.stringify(v)}`);
    }
});

test('app: validarDataDigitada junta leitura e regras, com as mensagens do servidor', () => {
    assert.deepEqual(App.validarDataDigitada('28/12/2026', AGORA), { ok: true, dia: '2026-12-28' });
    assert.deepEqual(App.validarDataDigitada('', AGORA), { ok: false, erro: 'Informe a data prevista de retorno da peça.' });
    assert.deepEqual(App.validarDataDigitada('   ', AGORA), { ok: false, erro: 'Informe a data prevista de retorno da peça.' });
    assert.deepEqual(App.validarDataDigitada('31/02/2027', AGORA), { ok: false, erro: 'Data prevista de retorno inválida. Use o formato dd/mm/aaaa.' });
    assert.deepEqual(App.validarDataDigitada('12/26', AGORA), { ok: false, erro: 'Data prevista de retorno inválida. Use o formato dd/mm/aaaa.' });
    assert.deepEqual(App.validarDataDigitada('27/12/2026', AGORA), { ok: false, erro: 'A data prevista de retorno não pode ser anterior a hoje.' });
});

test('app: atalhos (amanha, 3 dias, 1 semana, 15 dias) contam a partir do dia de Brasilia e sempre sao validos', () => {
    const a = App.atalhos(AGORA);
    assert.deepEqual(a.map((x) => x.rotulo), ['Amanhã', '3 dias', '1 semana', '15 dias']);
    assert.deepEqual(a.map((x) => x.dia), ['2026-12-29', '2026-12-31', '2027-01-04', '2027-01-12']);
    for (const x of a) assert.equal(App.validarDia(x.dia, AGORA).ok, true, x.rotulo);
});

test('app: formatarDia e textoPeca', () => {
    assert.equal(App.formatarDia('2026-12-31'), '31/12/2026');
    assert.equal(App.formatarDia('2026-12-31T10:00:00Z'), '31/12/2026');
    for (const v of ['', null, undefined, 'x', '31/12/2026']) assert.equal(App.formatarDia(v), '');
    assert.equal(App.textoPeca('  Placa  '), 'Placa');
    assert.equal(App.textoPeca('x'.repeat(300)).length, 200);
    assert.equal(App.textoPeca(null), '');
});

test('travas no codigo do app: pop-up antes da fila, data na acao, campos no tipo', () => {
    const ler = (...p) => fs.readFileSync(arqApp(...p), 'utf8').replace(/\r\n/g, '\n');
    const tela = ler('app', 'chamado', '[id].tsx');
    assert.match(tela, /if \(novo === 'Aguardando Peça'\) \{\n\s+setPedindoPeca\(true\);[^\n]*\n\s+return;\n\s+\}\n\s+await enfileirar\(\{ tipo: 'status', chamadoId: c!\.id, statusVisto, statusNovo: novo \}\);/,
        'Aguardando Peça abre o pop-up e nao entra na fila direto');
    assert.match(tela, /statusNovo: 'Aguardando Peça',\n\s+retornoPrevisto: p\.retornoPrevisto,\n\s+\.\.\.\(p\.peca \? \{ peca: p\.peca \} : \{\}\),/);
    assert.match(tela, /<PedirDataPeca visivel=\{pedindoPeca\} onConfirmar=\{confirmarPeca\} onCancelar=\{\(\) => setPedindoPeca\(false\)\} \/>/);
    assert.match(tela, /c\.status === 'Aguardando Peça' \? \(\n\s+<Botao titulo="Alterar data de retorno da peça"/);
    const campo = ler('lib', 'campo.tsx');
    assert.match(campo, /retornoPrevisto\?: string;/);
    assert.match(campo, /peca\?: string;/);
    const pop = ler('components', 'pedir-data-peca.tsx');
    assert.match(pop, /const v = validarDataDigitada\(data\);\n\s+if \(!v\.ok\) \{\n\s+setErro\(v\.erro\);\n\s+return;\n\s+\}/, 'sem data valida nao confirma');
    assert.match(pop, /onConfirmar\(\{ retornoPrevisto: v\.dia, peca: textoPeca\(peca\) \}\);/);
    assert.match(pop, /onRequestClose=\{onCancelar\}/, 'o botao voltar do Android cancela');
});

test('o servidor aceita o que o app manda: acao de status com retornoPrevisto e peca (fonte do CampoService)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'campo', 'CampoService.js'), 'utf8');
    assert.match(src, /EsperaPeca\.validarRetorno\(a\.retornoPrevisto/);
    assert.match(src, /peca: a\.peca/);
});
