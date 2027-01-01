// Chamado (escritório): status, prioridade, categoria e técnico só gravam no botão "Salvar".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8').replace(/\r\n/g, '\n');
const ACOES = ler('js/pages/admin__tickets-acoes.js');
const TELA = ler('js/pages/admin__tickets.js');
const HTML = ler('admin/tickets.html');

test('tela: os seletores só marcam a alteração; quem grava é o botão Salvar', () => {
    assert.match(HTML, /id="btnSalvarChamado" data-on-click="salvarAlteracoes\(\)" disabled/);
    assert.match(HTML, /id="detailStatusSelect" data-on-change="marcarAlterado\(\)"/);
    assert.doesNotMatch(HTML, /data-on-change="changeStatus\(\)"/, 'status não grava mais ao trocar');
    assert.match(TELA, /id="detailPriority"[^>]*data-on-change="marcarAlterado\(\)"/);
    assert.match(TELA, /id="detailCategory"[^>]*data-on-change="marcarAlterado\(\)"/);
    assert.match(TELA, /id="assignSelect" data-on-change="marcarAlterado\(\)"/);
    assert.doesNotMatch(TELA, /changePriority\(this\.value\)|changeCategory\(this\.value\)|data-on-click="reassign\(\)"/);
    assert.match(TELA, /capturarEstadoChamado\(\);\s*openModal\('modalDetail'\)/, 'o estado gravado é lido a cada abertura do chamado');
    assert.match(TELA, /def\('salvarAlteracoes'/);
    assert.match(TELA, /def\('marcarAlterado'/);
});

// ---------- o código real de salvarAlteracoes, com a tela de mentira ----------
const ini = ACOES.indexOf('// ─── Salvar alterações do chamado ───');
const fim = ACOES.indexOf('function sendCSATRequest(');
const CORPO = ini >= 0 && fim > ini ? ACOES.slice(ini, fim) : '';

function montar({ gravado, campos, reassign = async () => true, statusGrava = true }) {
    const reg = { chamadas: [], toasts: [], detalhes: 0, botao: { disabled: true, textContent: '' } };
    const t = { id: 'ch_1', ...gravado };
    const el = (valor) => ({ value: valor });
    const dom = { detailStatusSelect: el(campos.status), detailPriority: el(campos.priority), detailCategory: el(campos.category), assignSelect: el(campos.assign) };
    const document = { getElementById: (id) => (id === 'btnSalvarChamado' ? reg.botao : dom[id] || null) };
    const db = { find: (col, id) => (col === 'tickets' && id === 'ch_1' ? t : null) };
    const fabrica = new Function('document', 'db', 'toast', 'currentDetailId', 'changeStatus', 'changePriority', 'changeCategory', 'reassign', 'viewTicket', 'loadKpis', 'renderTable',
        CORPO + '\nreturn { salvarAlteracoes, marcarAlterado, capturarEstadoChamado, camposAlterados };');
    const api = fabrica(document, db, (a, b, c) => reg.toasts.push([a, b, c]), 'ch_1',
        async () => { reg.chamadas.push('status:' + dom.detailStatusSelect.value); if (statusGrava) t.status = dom.detailStatusSelect.value; },
        (v, semTela) => { reg.chamadas.push('prioridade:' + v + ':' + semTela); t.priority = v; },
        (v, semTela) => { reg.chamadas.push('categoria:' + v + ':' + semTela); t.category = v; },
        async () => { reg.chamadas.push('tecnico:' + dom.assignSelect.value); return reassign(); },
        () => { reg.detalhes++; }, () => {}, () => {});
    return { api, reg, dom, t };
}

test('tela: extrai o salvarAlteracoes real (se isto falhar, os testes abaixo não valem)', () => {
    assert.ok(CORPO.length > 800, 'bloco de salvar não encontrado em admin__tickets-acoes.js');
});

const BASE = { status: 'aberto', priority: 'media', category: 'corretiva' };
const CAMPOS = { status: 'aberto', priority: 'media', category: 'corretiva', assign: '' };

test('sem mudança o botão fica apagado e Salvar não grava nada', async () => {
    const m = montar({ gravado: BASE, campos: { ...CAMPOS } });
    m.api.capturarEstadoChamado();
    assert.equal(m.reg.botao.disabled, true);
    await m.api.salvarAlteracoes();
    assert.deepEqual(m.reg.chamadas, []);
    assert.equal(m.reg.toasts[0][0], 'Nada para salvar');
});

test('trocar o seletor só acende o botão; nada é gravado até clicar', () => {
    const m = montar({ gravado: BASE, campos: { ...CAMPOS } });
    m.api.capturarEstadoChamado();
    m.dom.detailPriority.value = 'alta';
    m.dom.assignSelect.value = 'u_1|Keven';
    m.api.marcarAlterado();
    assert.equal(m.reg.botao.disabled, false);
    assert.equal(m.reg.botao.textContent, '💾 Salvar (2)');
    assert.deepEqual(m.reg.chamadas, [], 'trocar o seletor não grava');
    m.dom.detailPriority.value = 'media';
    m.dom.assignSelect.value = '';
    m.api.marcarAlterado();
    assert.equal(m.reg.botao.disabled, true, 'voltar ao valor gravado apaga o botão');
});

test('Salvar grava tudo: técnico, prioridade e categoria sem reler a tela, status por último, um aviso só', async () => {
    const m = montar({ gravado: BASE, campos: { ...CAMPOS } });
    m.api.capturarEstadoChamado();
    Object.assign(m.dom.detailStatusSelect, { value: 'andamento' });
    m.dom.detailPriority.value = 'alta';
    m.dom.detailCategory.value = 'instalacao';
    m.dom.assignSelect.value = 'u_1|Keven';
    await m.api.salvarAlteracoes();
    assert.deepEqual(m.reg.chamadas, ['tecnico:u_1|Keven', 'prioridade:alta:true', 'categoria:instalacao:true', 'status:andamento']);
    assert.equal(m.reg.detalhes, 1, 'a tela é relida uma vez no fim');
    assert.deepEqual(m.reg.toasts.at(-1).slice(0, 2), ['Alterações salvas', '4 campos atualizados.']);
});

test('só o que mudou é gravado', async () => {
    const m = montar({ gravado: BASE, campos: { ...CAMPOS } });
    m.api.capturarEstadoChamado();
    m.dom.detailCategory.value = 'preventiva';
    await m.api.salvarAlteracoes();
    assert.deepEqual(m.reg.chamadas, ['categoria:preventiva:true']);
    assert.equal(m.reg.toasts.at(-1)[1], '1 campo atualizado.');
});

test('técnico cancelado (justificativa de NR): nada mais é gravado', async () => {
    const m = montar({ gravado: BASE, campos: { ...CAMPOS }, reassign: async () => false });
    m.api.capturarEstadoChamado();
    m.dom.assignSelect.value = 'u_1|Keven';
    m.dom.detailPriority.value = 'alta';
    await m.api.salvarAlteracoes();
    assert.deepEqual(m.reg.chamadas, ['tecnico:u_1|Keven'], 'prioridade não foi gravada');
    assert.equal(m.reg.toasts.at(-1)[0], 'Nada foi salvo');
});

test('status recusado: o resto fica salvo e o aviso diz o que não foi', async () => {
    const m = montar({ gravado: BASE, campos: { ...CAMPOS }, statusGrava: false });
    m.api.capturarEstadoChamado();
    m.dom.detailStatusSelect.value = 'resolvido';
    m.dom.detailPriority.value = 'critica';
    await m.api.salvarAlteracoes();
    assert.deepEqual(m.reg.chamadas, ['prioridade:critica:true', 'status:resolvido']);
    assert.equal(m.reg.toasts.at(-1)[0], 'Salvo em parte');
    assert.match(m.reg.toasts.at(-1)[1], /status/);
    assert.equal(m.t.priority, 'critica');
});

test('clique duplo enquanto salva não grava duas vezes', async () => {
    let solta;
    const m = montar({ gravado: BASE, campos: { ...CAMPOS }, reassign: () => new Promise((r) => { solta = r; }) });
    m.api.capturarEstadoChamado();
    m.dom.assignSelect.value = 'u_1|Keven';
    const a = m.api.salvarAlteracoes();
    await m.api.salvarAlteracoes();
    assert.equal(m.reg.chamadas.filter((c) => c.startsWith('tecnico')).length, 1);
    solta(true); await a;
});

test('prioridade e categoria têm modo silencioso e reassign devolve se gravou', () => {
    assert.match(ACOES, /function changePriority\(val, semTela\)[\s\S]*?if \(semTela\) return;/);
    assert.match(ACOES, /function changeCategory\(val, semTela\)[\s\S]*?if \(semTela\) return;/);
    assert.match(ACOES, /async function reassign\(\) \{\s*if \(atribuindo\) return false;/);
    assert.match(ACOES, /viewTicket\(ticketId\); return false; \}/);
    assert.match(ACOES, /toast\('T.cnico atualizado', '', 'success'\); renderTable\(\);\s*return true;/);
});

test('escritório: o botão Salvar fica no rodapé do chamado, depois do corpo, e não no cabeçalho', () => {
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
