/* ── bloco de escopo (CSP: handlers data-on-* resolvidos por window.__cspScope) ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('openModal', function () { return typeof openModal !== 'undefined' ? openModal : undefined; }, function (v) { openModal = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('mostrarAba', function () { return typeof mostrarAba !== 'undefined' ? mostrarAba : undefined; }, function (v) { mostrarAba = v; });
  def('buscarBanco', function () { return typeof buscarBanco !== 'undefined' ? buscarBanco : undefined; }, function (v) { buscarBanco = v; });
  def('buscarTitular', function () { return typeof buscarTitular !== 'undefined' ? buscarTitular : undefined; }, function (v) { buscarTitular = v; });
  def('abrirConvite', function () { return typeof abrirConvite !== 'undefined' ? abrirConvite : undefined; }, function (v) { abrirConvite = v; });
  def('confirmarConvite', function () { return typeof confirmarConvite !== 'undefined' ? confirmarConvite : undefined; }, function (v) { confirmarConvite = v; });
  def('exportar', function () { return typeof exportar !== 'undefined' ? exportar : undefined; }, function (v) { exportar = v; });
  def('anonimizar', function () { return typeof anonimizar !== 'undefined' ? anonimizar : undefined; }, function (v) { anonimizar = v; });
  def('rodarRetencao', function () { return typeof rodarRetencao !== 'undefined' ? rodarRetencao : undefined; }, function (v) { rodarRetencao = v; });
})();
/* ── fim do bloco de escopo ── */

const session = auth.protect(['superadmin', 'admin', 'rh']);
if (!session) throw new Error('Acesso negado');
const ADMIN = ['superadmin', 'admin'].includes(session.role);
let bancoLista = [];
let convidando = null;
let temporizador = null;

async function api(method, url, body) {
    const headers = Object.assign({}, auth.authHeader());
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch('/api/rh' + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { toast('Sessão expirada', 'Entre de novo.', 'error'); throw new Error('401'); }
    if (!res.ok || data.success === false) throw new Error(data.error || ('Erro ' + res.status));
    return data.data;
}
const avisarErro = (titulo) => (e) => { if (e.message !== '401') toast(titulo, e.message, 'error'); };
const fmtData = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—');
const adiar = (fn) => { clearTimeout(temporizador); temporizador = setTimeout(fn, 300); };

function mostrarAba(qual) {
    for (const [k, aba, painel] of [['banco', 'abaBanco', 'painelBanco'], ['buscar', 'abaBuscar', 'painelBuscar'], ['retencao', 'abaRetencao', 'painelRetencao']]) {
        const a = document.getElementById(aba); if (!a) continue;
        a.setAttribute('aria-selected', String(k === qual));
        document.getElementById(painel).hidden = k !== qual;
    }
    if (qual === 'retencao') carregarRetencao();
}

function buscarBanco() { adiar(carregarBanco); }
async function carregarBanco() {
    const q = new URLSearchParams({ busca: document.getElementById('bancoBusca').value.trim(), area: document.getElementById('bancoArea').value.trim() });
    const ul = document.getElementById('banco');
    try {
        bancoLista = await api('GET', '/banco-talentos?' + q.toString());
        ul.innerHTML = bancoLista.length ? bancoLista.map((c) => `<li><div><strong>${esc(c.nome)}</strong><small>${esc(c.email || '')}${c.cidade ? ' · ' + esc(c.cidade) : ''} · candidatou-se a: ${esc(c.vagas || '—')} · ${c.reter_ate ? 'no banco até ' + fmtData(c.reter_ate) : 'em processo seletivo (o prazo de 6 meses conta depois que o processo terminar)'}</small></div>
            <span class="acoes-linha"><button class="btn btn-primary btn-sm" data-on-click="abrirConvite('${c.id}')">Convidar para vaga</button></span></li>`).join('')
            : '<li class="td-muted">Ninguém no banco de talentos com esses filtros.</li>';
    } catch (e) { ul.innerHTML = `<li class="td-muted">${esc(e.message)}</li>`; }
}

async function abrirConvite(id) {
    convidando = bancoLista.find((c) => c.id === id); if (!convidando) return;
    document.getElementById('conviteNome').textContent = convidando.nome;
    const sel = document.getElementById('conviteVaga');
    sel.innerHTML = '<option value="">Carregando…</option>';
    openModal('modalConvite');
    try {
        const vagas = (await api('GET', '/vagas?situacao=aberta')) || [];
        const ROT = { recebido: 'Recebido', triagem: 'Triagem', entrevista: 'Entrevista', teste_tecnico: 'Teste técnico', proposta: 'Proposta',
            contratado: 'Contratado', reprovado: 'Reprovado', desistiu: 'Desistiu', excluido: 'Excluído' };
        const etapaEm = Object.fromEntries((convidando.participacoes || []).map((x) => [x.vaga_id, x.etapa]));
        const opcoes = vagas.map((v) => {
            const e = etapaEm[v.id];
            if (!e) return `<option value="${esc(v.id)}">${esc(v.titulo)}</option>`;
            if (['reprovado', 'desistiu', 'excluido'].includes(e)) return `<option value="${esc(v.id)}">${esc(v.titulo)} — reativar (estava em ${esc(ROT[e])})</option>`;
            return `<option value="${esc(v.id)}" disabled>${esc(v.titulo)} — já participa (${esc(ROT[e] || e)})</option>`;
        });
        sel.innerHTML = opcoes.length ? '<option value="">Escolha a vaga…</option>' + opcoes.join('') : '<option value="">Nenhuma vaga aberta</option>';
    } catch (e) { sel.innerHTML = '<option value="">Não foi possível carregar</option>'; }
}

async function confirmarConvite() {
    const vaga = document.getElementById('conviteVaga').value;
    if (!vaga || !convidando) return toast('Escolha a vaga', '', 'warning');
    const btn = document.getElementById('btnConvidar'); btn.disabled = true;
    try {
        const r = await api('POST', `/banco-talentos/${encodeURIComponent(convidando.id)}/convidar`, { vaga_id: vaga });
        closeModal('modalConvite');
        toast(r && r.reativada ? 'Candidatura reativada' : 'Candidatura criada', `${convidando.nome} está em "Recebido" no quadro da vaga.`, 'success');
        carregarBanco();
    } catch (e) { avisarErro('Não foi possível convidar')(e); } finally { btn.disabled = false; }
}

function buscarTitular() { adiar(carregarTitulares); }
async function carregarTitulares() {
    const termo = document.getElementById('titularBusca').value.trim();
    const ul = document.getElementById('titulares');
    if (termo.length < 2) { ul.innerHTML = '<li class="td-muted">Digite pelo menos 2 letras.</li>'; return; }
    try {
        const rows = await api('GET', '/candidatos?busca=' + encodeURIComponent(termo));
        ul.innerHTML = rows.length ? rows.map((c) => `<li><div><strong>${esc(c.nome)}</strong><small>${esc(c.email || '')} · ${c.candidaturas} candidatura(s)${c.banco_talentos ? ' · banco de talentos' : ''}${c.reter_ate ? ' · dados até ' + fmtData(c.reter_ate) : ''}</small></div>
            <span class="acoes-linha"><button class="btn btn-ghost btn-sm" data-on-click="exportar('${c.id}')">Exportar dados</button>
            ${ADMIN ? `<button class="btn btn-danger btn-sm" data-on-click="anonimizar('${c.id}')">Excluir dados</button>` : ''}</span></li>`).join('')
            : '<li class="td-muted">Nenhum candidato encontrado.</li>';
    } catch (e) { ul.innerHTML = `<li class="td-muted">${esc(e.message)}</li>`; }
}

async function exportar(id) {
    try {
        const res = await fetch('/api/rh/candidatos/' + encodeURIComponent(id) + '/exportar', { headers: auth.authHeader() });
        if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || ('Erro ' + res.status)); }
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a'); a.href = url; a.download = `dados-candidato-${id}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        toast('Arquivo gerado', 'Envie ao candidato pelo canal em que ele fez o pedido.', 'success');
    } catch (e) { toast('Não foi possível exportar', e.message, 'error'); }
}

async function anonimizar(id) {
    if (!window.confirm('Excluir os dados pessoais deste candidato? Nome, contatos, currículo e anotações são apagados de vez. Esta ação não pode ser desfeita.')) return;
    try { await api('POST', `/candidatos/${encodeURIComponent(id)}/anonimizar`); toast('Dados excluídos', '', 'success'); carregarTitulares(); }
    catch (e) { avisarErro('Não foi possível excluir')(e); }
}

async function carregarRetencao() {
    const r = document.getElementById('resumoRetencao');
    try {
        const d = await api('GET', '/lgpd/retencao');
        r.innerHTML = `<div><strong>${d.avaliados}</strong><span>candidatos avaliados</span></div>
            <div><strong>${d.vencidos.length}</strong><span>já passaram do prazo</span></div>
            <div><strong>${(d.proximos || []).length}</strong><span>vencem em 30 dias</span></div>`;
        document.getElementById('proximos').innerHTML = (d.proximos || []).length
            ? d.proximos.map((x) => `<li><span>${esc(x.nome || x.candidato_id)}</span><small>até ${fmtData(x.reter_ate)}</small></li>`).join('')
            : '<li class="td-muted">Ninguém vence nos próximos 30 dias.</li>';
        document.getElementById('btnRodar').style.display = session.role === 'superadmin' && d.vencidos.length ? '' : 'none';
    } catch (e) { r.innerHTML = `<span class="td-muted">${esc(e.message)}</span>`; }
}

async function rodarRetencao() {
    if (!window.confirm('Anonimizar agora todos os candidatos que já passaram do prazo? (A rotina faz isso sozinha todo dia às 03:30.)')) return;
    try { const d = await api('POST', '/lgpd/retencao/rodar'); toast('Retenção executada', `${d.anonimizados} candidato(s) anonimizado(s).`, 'success'); carregarRetencao(); }
    catch (e) { avisarErro('Não foi possível executar')(e); }
}

/* Init */
if (!ADMIN) document.querySelectorAll('[data-so-admin]').forEach((el) => el.remove());
initSidebar();
carregarBanco();
