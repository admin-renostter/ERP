/* Recrutamento — lista de vagas (RH, Admin, Super Admin; gestor vê só as vagas dele). */
/* ── nomes liberados para os data-on-* desta página (CSP sem unsafe-inline) ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('openModal', function () { return typeof openModal !== 'undefined' ? openModal : undefined; }, function (v) { openModal = v; });
  def('abrirNovaVaga', function () { return typeof abrirNovaVaga !== 'undefined' ? abrirNovaVaga : undefined; }, function (v) { abrirNovaVaga = v; });
  def('abrirEdicao', function () { return typeof abrirEdicao !== 'undefined' ? abrirEdicao : undefined; }, function (v) { abrirEdicao = v; });
  def('salvarVaga', function () { return typeof salvarVaga !== 'undefined' ? salvarVaga : undefined; }, function (v) { salvarVaga = v; });
  def('acaoVaga', function () { return typeof acaoVaga !== 'undefined' ? acaoVaga : undefined; }, function (v) { acaoVaga = v; });
  def('excluirVaga', function () { return typeof excluirVaga !== 'undefined' ? excluirVaga : undefined; }, function (v) { excluirVaga = v; });
  def('pedirMotivo', function () { return typeof pedirMotivo !== 'undefined' ? pedirMotivo : undefined; }, function (v) { pedirMotivo = v; });
  def('confirmarMotivo', function () { return typeof confirmarMotivo !== 'undefined' ? confirmarMotivo : undefined; }, function (v) { confirmarMotivo = v; });
  def('duplicarVaga', function () { return typeof duplicarVaga !== 'undefined' ? duplicarVaga : undefined; }, function (v) { duplicarVaga = v; });
  def('abrirQuadro', function () { return typeof abrirQuadro !== 'undefined' ? abrirQuadro : undefined; }, function (v) { abrirQuadro = v; });
  def('renderVagas', function () { return typeof renderVagas !== 'undefined' ? renderVagas : undefined; }, function (v) { renderVagas = v; });
  def('toggleSalario', function () { return typeof toggleSalario !== 'undefined' ? toggleSalario : undefined; }, function (v) { toggleSalario = v; });
})();
/* ── fim do bloco de escopo ── */

const session = auth.protect(['superadmin', 'admin', 'rh', 'tecnico', 'tech', 'financeiro']);
if (!session) throw new Error('Acesso negado');
const STAFF = ['superadmin', 'admin', 'rh'].includes(session.role);

const SITUACAO = {
    rascunho: ['Rascunho', 'badge-gray'], em_aprovacao: ['Em aprovação', 'badge-yellow'],
    ajustes_solicitados: ['Ajustes solicitados', 'badge-orange'], aberta: ['Aberta', 'badge-green'],
    pausada: ['Pausada', 'badge-gray'], preenchida: ['Preenchida', 'badge-blue'],
    encerrada: ['Encerrada', 'badge-gray'], rejeitada: ['Rejeitada', 'badge-red'],
};
const ETAPA_ROTULO = { recebido: 'Recebidos', triagem: 'Triagem', entrevista: 'Entrevista', teste_tecnico: 'Teste', proposta: 'Proposta', contratado: 'Contratados', reprovado: 'Reprovados', desistiu: 'Desistiram', excluido: 'Excluídos' };
const TIPO = { CLT: 'CLT', PJ: 'PJ', Estagio: 'Estágio', Freelancer: 'Freelancer' };
const MODALIDADE = { presencial: 'Presencial', hibrido: 'Híbrido', remoto: 'Remoto' };

let vagas = [];
let motivoPendente = null;

async function api(method, url, body) {
    const res = await fetch('/api/rh' + url, {
        method,
        headers: Object.assign({ 'Content-Type': 'application/json' }, auth.authHeader()),
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { toast('Sessão expirada', 'Entre de novo.', 'error'); throw new Error('401'); }
    if (!res.ok || data.success === false) throw new Error(data.error || ('Erro ' + res.status));
    return data.data;
}

function fmtData(d) {
    if (!d) return '';
    const s = String(d).slice(0, 10).split('-');
    return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : '';
}

async function carregar() {
    try {
        vagas = await api('GET', '/vagas');
        renderVagas();
    } catch (e) {
        if (e.message !== '401') document.getElementById('vagas').innerHTML =
            `<div class="empty-state" style="grid-column:1/-1">Não foi possível carregar as vagas: ${esc(e.message)}</div>`;
    }
}

function botoes(v) {
    const b = [];
    const p = v.permissoes || {};
    b.push(`<button class="btn btn-primary btn-sm" data-on-click="abrirQuadro('${v.id}')">Candidatos</button>`);
    if (p.editar) b.push(`<button class="btn btn-ghost btn-sm" data-on-click="abrirEdicao('${v.id}')">Editar</button>`);
    if (p.enviar) b.push(`<button class="btn btn-ghost btn-sm" data-on-click="acaoVaga('${v.id}','enviar')">Enviar para aprovação</button>`);
    if (p.aprovar) {
        b.push(`<button class="btn btn-success btn-sm" data-on-click="acaoVaga('${v.id}','aprovar')">Aprovar e publicar</button>`);
        b.push(`<button class="btn btn-ghost btn-sm" data-on-click="pedirMotivo('${v.id}','pedir_ajustes')">Pedir ajustes</button>`);
        b.push(`<button class="btn btn-danger btn-sm" data-on-click="pedirMotivo('${v.id}','rejeitar')">Rejeitar</button>`);
    }
    if (p.gerir) {
        if (v.situacao === 'aberta') b.push(`<button class="btn btn-ghost btn-sm" data-on-click="acaoVaga('${v.id}','pausar')">Pausar</button>`);
        if (v.situacao === 'pausada') b.push(`<button class="btn btn-ghost btn-sm" data-on-click="acaoVaga('${v.id}','reabrir')">Reabrir</button>`);
        if (['aberta', 'pausada'].includes(v.situacao)) {
            b.push(`<button class="btn btn-ghost btn-sm" data-on-click="acaoVaga('${v.id}','marcar_preenchida')">Marcar preenchida</button>`);
            b.push(`<button class="btn btn-ghost btn-sm" data-on-click="acaoVaga('${v.id}','encerrar')">Encerrar</button>`);
        }
        b.push(`<button class="btn btn-ghost btn-sm" data-on-click="duplicarVaga('${v.id}')">Duplicar</button>`);
    }
    if (p.reativar) b.push(`<button class="btn btn-success btn-sm" data-on-click="acaoVaga('${v.id}','reativar')">Reativar</button>`);
    if (p.excluir) b.push(`<button class="btn btn-danger btn-sm" data-on-click="excluirVaga('${v.id}')">Excluir</button>`);
    return b.join('');
}

function renderVagas() {
    const termo = (document.getElementById('busca').value || '').trim().toLowerCase();
    const sit = document.getElementById('filtroSituacao').value;
    const lista = vagas.filter((v) => (!sit || v.situacao === sit)
        && (!termo || (v.titulo + ' ' + (v.area || '')).toLowerCase().includes(termo)));
    const el = document.getElementById('vagas');
    if (!lista.length) {
        el.innerHTML = `<div class="empty-state" style="grid-column:1/-1">${vagas.length
            ? 'Nenhuma vaga com esses filtros.'
            : (STAFF ? 'Nenhuma vaga ainda. Clique em “+ Nova vaga” para começar.' : 'Nenhuma vaga sob sua gestão.')}</div>`;
        return;
    }
    el.innerHTML = lista.map((v) => {
        const [rot, cls] = SITUACAO[v.situacao] || [v.situacao, 'badge-gray'];
        const etapas = Object.entries(v.contagens || {}).map(([k, n]) => `<span>${esc(ETAPA_ROTULO[k] || k)}: ${n}</span>`).join('');
        const aviso = v.situacao === 'ajustes_solicitados' || v.situacao === 'rejeitada'
            ? `<div class="vaga-aviso">${esc(v.situacao === 'rejeitada' ? 'Rejeitada: ' : 'Ajustes pedidos: ')}${esc(v.motivo_ajuste || '')}</div>` : '';
        return `<div class="card vaga-card">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
                <h3>${esc(v.titulo)}</h3><span class="badge ${cls}">${esc(rot)}</span>
            </div>
            <div class="vaga-meta">
                <span>${esc(TIPO[v.tipo_contrato] || v.tipo_contrato)} · ${esc(MODALIDADE[v.modalidade] || v.modalidade || '')}</span>
                ${v.area ? `<span>${esc(v.area)}</span>` : ''}
                ${v.local ? `<span>${esc(v.local)}</span>` : ''}
                <span>${v.quantidade} vaga(s)</span>
                ${v.gestor_nome ? `<span>Gestor: ${esc(v.gestor_nome)}</span>` : ''}
                ${v.expira_em ? `<span>Expira ${fmtData(v.expira_em)}</span>` : ''}
            </div>
            ${aviso}
            <div class="vaga-etapas">${etapas || '<span>Sem candidatos</span>'}</div>
            <div class="vaga-acoes">${botoes(v)}</div>
        </div>`;
    }).join('');
}

async function carregarGestores(selecionado) {
    const sel = document.getElementById('vGestor');
    try {
        const res = await fetch('/api/rh/equipe', { headers: auth.authHeader() });
        const data = await res.json();
        const equipe = (data.data || []).filter((u) => u.role !== 'cliente');
        sel.innerHTML = '<option value="">— Sem gestor —</option>' +
            equipe.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
    } catch (e) { /* mantém só "sem gestor" */ }
    if (selecionado && !sel.querySelector(`option[value="${CSS.escape(selecionado)}"]`)) {
        const v = vagas.find((x) => x.gestor_id === selecionado);
        sel.insertAdjacentHTML('beforeend', `<option value="${esc(selecionado)}">${esc((v && v.gestor_nome) || 'Gestor atual')}</option>`);
    }
    sel.value = selecionado || '';
}

function toggleSalario() {
    document.getElementById('grupoSalario').style.display = document.getElementById('vSalarioTipo').value === 'valor' ? '' : 'none';
}

function preencher(v) {
    const val = (id, x) => { document.getElementById(id).value = x == null ? '' : x; };
    val('vagaId', v.id); val('vTitulo', v.titulo); val('vTipo', v.tipo_contrato || 'CLT'); val('vModalidade', v.modalidade || 'presencial');
    val('vArea', v.area); val('vLocal', v.local); val('vSalarioTipo', v.salario_tipo || 'a_combinar'); val('vSalario', v.salario_valor);
    val('vQuantidade', v.quantidade || 1); val('vExpira', v.expira_em ? String(v.expira_em).slice(0, 10) : '');
    val('vDescricao', v.descricao); val('vRequisitos', v.requisitos); val('vBeneficios', v.beneficios);
    toggleSalario();
}

async function abrirNovaVaga() {
    preencher({});
    document.getElementById('modalVagaTitulo').textContent = 'Nova vaga';
    document.getElementById('btnSalvarVaga').textContent = 'Salvar rascunho';
    document.getElementById('vGestor').disabled = false;
    await carregarGestores('');
    openModal('modalVaga');
    document.getElementById('vTitulo').focus();
}

async function abrirEdicao(id) {
    const v = vagas.find((x) => x.id === id);
    if (!v) return;
    preencher(v);
    document.getElementById('modalVagaTitulo').textContent = 'Editar vaga';
    document.getElementById('btnSalvarVaga').textContent = 'Salvar';
    await carregarGestores(v.gestor_id);
    document.getElementById('vGestor').disabled = !STAFF;
    openModal('modalVaga');
}

async function salvarVaga() {
    const id = document.getElementById('vagaId').value;
    const g = (k) => document.getElementById(k).value;
    const corpo = {
        titulo: g('vTitulo').trim(), tipo_contrato: g('vTipo'), modalidade: g('vModalidade'), area: g('vArea'), local: g('vLocal'),
        salario_tipo: g('vSalarioTipo'), salario_valor: g('vSalarioTipo') === 'valor' ? g('vSalario') : '',
        quantidade: Number(g('vQuantidade') || 1), expira_em: g('vExpira'),
        descricao: g('vDescricao').trim(), requisitos: g('vRequisitos'), beneficios: g('vBeneficios'),
    };
    if (STAFF) corpo.gestor_id = g('vGestor');
    if (!corpo.titulo || !corpo.descricao) return toast('Campos obrigatórios', 'Preencha título e descrição.', 'warning');
    const btn = document.getElementById('btnSalvarVaga');
    btn.disabled = true;
    try {
        await api(id ? 'PATCH' : 'POST', id ? `/vagas/${id}` : '/vagas', corpo);
        toast(id ? 'Vaga atualizada' : 'Rascunho criado', id ? '' : 'Quando estiver pronta, envie para aprovação.', 'success');
        closeModal('modalVaga');
        await carregar();
    } catch (e) {
        if (e.message !== '401') toast('Não foi possível salvar', e.message, 'error');
    } finally { btn.disabled = false; }
}

const MSG_ACAO = {
    enviar: 'Vaga enviada para aprovação', aprovar: 'Vaga aprovada e publicada', pedir_ajustes: 'Ajustes solicitados',
    rejeitar: 'Vaga rejeitada', pausar: 'Vaga pausada', reabrir: 'Vaga reaberta', encerrar: 'Vaga encerrada', marcar_preenchida: 'Vaga marcada como preenchida',
    reativar: 'Vaga reativada e publicada',
};

async function excluirVaga(id) {
    const v = vagas.find((x) => x.id === id);
    if (!v) return;
    const n = Object.values(v.contagens || {}).reduce((a, b) => a + Number(b), 0);
    const aviso = `Excluir definitivamente a vaga "${v.titulo}"?` +
        (n ? `\n\nIsso também apaga ${n} candidatura(s), o histórico e os currículos dela.` : '') +
        '\n\nEsta ação não pode ser desfeita.';
    if (!window.confirm(aviso)) return;
    try {
        await api('DELETE', `/vagas/${id}`);
        toast('Vaga excluída', '', 'success');
        await carregar();
    } catch (e) { if (e.message !== '401') toast('Não foi possível excluir', e.message, 'error'); }
}

async function acaoVaga(id, acao, motivo) {
    if (['encerrar', 'marcar_preenchida'].includes(acao) && !window.confirm('Confirmar? A vaga deixa de receber candidaturas.')) return;
    try {
        await api('POST', `/vagas/${id}/acao`, { acao, motivo });
        toast(MSG_ACAO[acao] || 'Pronto', '', 'success');
        await carregar();
    } catch (e) {
        if (e.message !== '401') toast('Não foi possível concluir', e.message, 'error');
        await carregar();
    }
}

function pedirMotivo(id, acao) {
    motivoPendente = { id, acao };
    document.getElementById('modalMotivoTitulo').textContent = acao === 'rejeitar' ? 'Rejeitar vaga' : 'Pedir ajustes';
    document.getElementById('btnConfirmarMotivo').textContent = acao === 'rejeitar' ? 'Rejeitar' : 'Pedir ajustes';
    document.getElementById('motivoTexto').value = '';
    openModal('modalMotivo');
    document.getElementById('motivoTexto').focus();
}

async function confirmarMotivo() {
    const motivo = document.getElementById('motivoTexto').value.trim();
    if (!motivo) return toast('Informe o motivo', '', 'warning');
    const p = motivoPendente;
    closeModal('modalMotivo');
    if (p) await acaoVaga(p.id, p.acao, motivo);
}

async function duplicarVaga(id) {
    try {
        await api('POST', `/vagas/${id}/duplicar`);
        toast('Vaga duplicada', 'Um novo rascunho foi criado.', 'success');
        await carregar();
    } catch (e) { if (e.message !== '401') toast('Não foi possível duplicar', e.message, 'error'); }
}

function abrirQuadro(id) { window.location.href = 'rh-vaga.html?id=' + encodeURIComponent(id); }

/* Init */
if (STAFF) document.getElementById('btnNovaVaga').style.display = '';
if (!['superadmin', 'admin'].includes(session.role)) document.querySelectorAll('[data-so-admin]').forEach((el) => el.remove());
initSidebar();
carregar();
