// Chamado (técnico): status, prioridade e categoria só gravam no botão "Salvar".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8').replace(/\r\n/g, '\n');
const ACOES = ler('js/pages/tech__tickets-acoes.js');
const TELA = ler('js/pages/tech__tickets.js');
const HTML = ler('tech/tickets.html');

test('tela do técnico: os seletores só marcam a alteração; quem grava é o botão Salvar', () => {
    assert.match(HTML, /id="btnSalvarChamado" data-on-click="salvarAlteracoes\(\)" disabled/);
    assert.match(HTML, /id="detailStatusSelect" data-on-change="marcarAlterado\(\)"/);
    assert.doesNotMatch(HTML, /data-on-change="changeStatus\(\)"/);
    assert.match(TELA, /id="detailPriority"[^>]*data-on-change="marcarAlterado\(\)"/);
    assert.match(TELA, /id="detailCategory"[^>]*data-on-change="marcarAlterado\(\)"/);
    assert.doesNotMatch(TELA, /changePriority\(this\.value\)|changeCategory\(this\.value\)/);
    assert.match(TELA, /capturarEstadoChamado\(\);\s*openModal\('modalDetail'\)/);
    assert.match(TELA, /def\('salvarAlteracoes'/);
    assert.match(TELA, /def\('marcarAlterado'/);
    assert.match(ACOES, /function changePriority\(val, semTela\)[\s\S]*?if \(semTela\) return;/);
    assert.match(ACOES, /function changeCategory\(val, semTela\)[\s\S]*?if \(semTela\) return;/);
});

const ini = ACOES.indexOf('// ─── Salvar alterações do chamado ───');
const fim = ACOES.indexOf('// ─── Create Ticket ───');
const CORPO = ini >= 0 && fim > ini ? ACOES.slice(ini, fim) : '';

function montar({ gravado, campos, statusGrava = true, segurar = null }) {
    const reg = { chamadas: [], toasts: [], detalhes: 0, botao: { disabled: true, textContent: '' } };
    const t = { id: 'ch_1', ...gravado };
    const dom = {
        detailStatusSelect: { value: campos.status }, detailPriority: { value: campos.priority }, detailCategory: { value: campos.category },
    };
    const document = { getElementById: (id) => (id === 'btnSalvarChamado' ? reg.botao : dom[id] || null) };
    const db = { find: (col, id) => (col === 'tickets' && id === 'ch_1' ? t : null) };
    const fabrica = new Function('document', 'db', 'toast', 'currentDetailId', 'changeStatus', 'changePriority', 'changeCategory', 'viewTicket', 'renderTable',
        CORPO + '\nreturn { salvarAlteracoes, marcarAlterado, capturarEstadoChamado };');
    const api = fabrica(document, db, (a, b, c) => reg.toasts.push([a, b, c]), 'ch_1',
        async () => { reg.chamadas.push('status:' + dom.detailStatusSelect.value); if (segurar) await segurar; if (statusGrava) t.status = dom.detailStatusSelect.value; },
        (v, semTela) => { reg.chamadas.push('prioridade:' + v + ':' + semTela); t.priority = v; },
        (v, semTela) => { reg.chamadas.push('categoria:' + v + ':' + semTela); t.category = v; },
        () => { reg.detalhes++; }, () => {});
    return { api, reg, dom, t };
}

test('extrai o salvarAlteracoes real do técnico (se isto falhar, os testes abaixo não valem)', () => {
    assert.ok(CORPO.length > 800, 'bloco de salvar não encontrado em tech__tickets-acoes.js');
});

const BASE = { status: 'aberto', priority: 'media', category: 'corretiva' };
const CAMPOS = { status: 'aberto', priority: 'media', category: 'corretiva' };

test('sem mudança o botão fica apagado; trocar um seletor só acende, não grava', async () => {
    const m = montar({ gravado: BASE, campos: { ...CAMPOS } });
    m.api.capturarEstadoChamado();
    assert.equal(m.reg.botao.disabled, true);
    m.dom.detailPriority.value = 'alta';
    m.api.marcarAlterado();
    assert.equal(m.reg.botao.disabled, false);
    assert.equal(m.reg.botao.textContent, '💾 Salvar (1)');
    assert.deepEqual(m.reg.chamadas, [], 'trocar o seletor não grava');
    m.dom.detailPriority.value = 'media';
    m.api.marcarAlterado();
    assert.equal(m.reg.botao.disabled, true);
    await m.api.salvarAlteracoes();
    assert.equal(m.reg.toasts.at(-1)[0], 'Nada para salvar');
});

test('Salvar grava prioridade e categoria sem reler a tela e o status por último, com um aviso só', async () => {
    const m = montar({ gravado: BASE, campos: { ...CAMPOS } });
    m.api.capturarEstadoChamado();
    m.dom.detailStatusSelect.value = 'andamento';
    m.dom.detailPriority.value = 'alta';
    m.dom.detailCategory.value = 'instalacao';
    await m.api.salvarAlteracoes();
    assert.deepEqual(m.reg.chamadas, ['prioridade:alta:true', 'categoria:instalacao:true', 'status:andamento']);
    assert.equal(m.reg.detalhes, 1);
    assert.deepEqual(m.reg.toasts.at(-1).slice(0, 2), ['Alterações salvas', '3 campos atualizados.']);
});

test('status recusado: o restante fica salvo e o aviso diz o que não foi', async () => {
    const m = montar({ gravado: BASE, campos: { ...CAMPOS }, statusGrava: false });
    m.api.capturarEstadoChamado();
    m.dom.detailStatusSelect.value = 'resolvido';
    m.dom.detailCategory.value = 'preventiva';
    await m.api.salvarAlteracoes();
    assert.deepEqual(m.reg.chamadas, ['categoria:preventiva:true', 'status:resolvido']);
    assert.equal(m.reg.toasts.at(-1)[0], 'Salvo em parte');
    assert.match(m.reg.toasts.at(-1)[1], /status/);
    assert.equal(m.t.category, 'preventiva');
});

test('clique duplo enquanto salva não grava duas vezes', async () => {
    let solta;
    const segurar = new Promise((r) => { solta = r; });
    const m = montar({ gravado: BASE, campos: { ...CAMPOS }, segurar });
    m.api.capturarEstadoChamado();
    m.dom.detailStatusSelect.value = 'andamento';
    const a = m.api.salvarAlteracoes();
    await m.api.salvarAlteracoes();
    assert.equal(m.reg.chamadas.filter((c) => c.startsWith('status')).length, 1, 'o segundo clique é ignorado enquanto o primeiro salva');
    assert.equal(m.reg.botao.textContent, 'Salvando…');
    solta(); await a;
    assert.equal(m.reg.toasts.at(-1)[0], 'Alterações salvas');
});

test('técnico: o botão Salvar fica no rodapé do chamado, depois do corpo, e não no cabeçalho', () => {
    const modal = HTML.split('id="modalDetail"')[1].split('<!-- MODAL')[0];
    const iCabecalho = modal.indexOf('class="modal-header"');
    const iCorpo = modal.indexOf('class="modal-body"');
    const iRodape = modal.indexOf('id="detailSalvarRodape"');
    const iBotao = modal.indexOf('id="btnSalvarChamado"');
    assert.ok(iCabecalho >= 0 && iCorpo > iCabecalho && iRodape > iCorpo, 'rodapé vem depois do corpo');
    assert.ok(iBotao > iRodape, 'o botão está dentro do rodapé');
    assert.equal(modal.slice(iCabecalho, iCorpo).includes('btnSalvarChamado'), false, 'o cabeçalho não tem mais o botão');
    assert.match(modal.slice(iRodape, iRodape + 260), /position:sticky;bottom:0/, 'rodapé fixo no fim da janela');
    assert.equal((modal.match(/id="btnSalvarChamado"/g) || []).length, 1, 'um único botão Salvar');
});
