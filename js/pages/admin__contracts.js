/* Extraido de admin/contracts.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('ativarContrato', function () { return typeof ativarContrato !== 'undefined' ? ativarContrato : undefined; }, function (v) { ativarContrato = v; });
  def('atualizarServicos', function () { return typeof atualizarServicos !== 'undefined' ? atualizarServicos : undefined; }, function (v) { atualizarServicos = v; });
  def('calcAnual', function () { return typeof calcAnual !== 'undefined' ? calcAnual : undefined; }, function (v) { calcAnual = v; });
  def('cancelarContrato', function () { return typeof cancelarContrato !== 'undefined' ? cancelarContrato : undefined; }, function (v) { cancelarContrato = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('editContrato', function () { return typeof editContrato !== 'undefined' ? editContrato : undefined; }, function (v) { editContrato = v; });
  def('hideClienteDropdown', function () { return typeof hideClienteDropdown !== 'undefined' ? hideClienteDropdown : undefined; }, function (v) { hideClienteDropdown = v; });
  def('loadContratos', function () { return typeof loadContratos !== 'undefined' ? loadContratos : undefined; }, function (v) { loadContratos = v; });
  def('onClienteSearch', function () { return typeof onClienteSearch !== 'undefined' ? onClienteSearch : undefined; }, function (v) { onClienteSearch = v; });
  def('onTipoChange', function () { return typeof onTipoChange !== 'undefined' ? onTipoChange : undefined; }, function (v) { onTipoChange = v; });
  def('openContratoModal', function () { return typeof openContratoModal !== 'undefined' ? openContratoModal : undefined; }, function (v) { openContratoModal = v; });
  def('saveContrato', function () { return typeof saveContrato !== 'undefined' ? saveContrato : undefined; }, function (v) { saveContrato = v; });
  def('selecionarCliente', function () { return typeof selecionarCliente !== 'undefined' ? selecionarCliente : undefined; }, function (v) { selecionarCliente = v; });
  def('showClienteDropdown', function () { return typeof showClienteDropdown !== 'undefined' ? showClienteDropdown : undefined; }, function (v) { showClienteDropdown = v; });
  def('switchTab', function () { return typeof switchTab !== 'undefined' ? switchTab : undefined; }, function (v) { switchTab = v; });
  def('toggleRenovacao', function () { return typeof toggleRenovacao !== 'undefined' ? toggleRenovacao : undefined; }, function (v) { toggleRenovacao = v; });
  def('validarVigencia', function () { return typeof validarVigencia !== 'undefined' ? validarVigencia : undefined; }, function (v) { validarVigencia = v; });
})();
/* ── fim do bloco gerado ── */

const TIPOS = { basico: {label:'Básico', slaResposta:48, slaResolucao:120},
                empresarial: {label:'Empresarial', slaResposta:24, slaResolucao:72},
                premium: {label:'Premium', slaResposta:8, slaResolucao:24},
                pmoc: {label:'PMOC', slaResposta:24, slaResolucao:48},
                emergencial: {label:'Emergencial', slaResposta:2, slaResolucao:8} };
let currentTab = 'contratos';
let ctPage = 0;
let clientesCache = [];
let rmrData = null;
let chartPlano = null;
let chartMov = null;

document.addEventListener('DOMContentLoaded', () => {
  if (typeof initSidebar === 'function') initSidebar(); // a página não carrega utils.js
  loadRmrKpis();
  loadClientesForFilter();
  loadContratos();
  loadVencendo();
  setInterval(loadRmrKpis, 120000);
  document.getElementById('lastRefresh').textContent = 'Atualizado: ' + new Date().toLocaleTimeString('pt-BR');
});

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  document.querySelector(`.tab-btn[data-on-click="switchTab('${tab}')"]`).classList.add('active');
  document.getElementById('tab-' + tab).classList.add('active');
  if (tab === 'rmr' && !chartPlano) setTimeout(loadRmrCharts, 100);
}

// O Http manda o token da sessao, corta a chamada no limite de tempo e devolve o erro do servidor.
// A renovacao silenciosa do token (refresh) continua aqui: o Http nao manda para o login no primeiro 401;
// quem decide e a tela, que mostra o aviso no alto sem perder o que esta aberto.
Http.aoExpirar = function () {};
const LIMITE_MS = 20000;

// O Http troca o codigo por 'SESSAO' quando manda token; o codigo do servidor fica no corpo.
function tokenVencido(e) {
  return !!(e && e.status === 401 && e.corpo && (e.corpo.code === 'TOKEN_EXPIRED' || e.corpo.code === 'INVALID_TOKEN'));
}

function traduzirErro(e) {
  if (e && e.code === 'TEMPO_ESGOTADO') return new Error('O servidor demorou mais de 20 segundos para responder. Tente de novo.');
  if (e && e.code === 'FALHA_REDE') return new Error('Sem conexão com o servidor. Verifique a internet e tente de novo.');
  return e;
}

// Sem sessao do login, o 'jwt' antigo do localStorage e so reserva (igual a antes).
function opcoesDaChamada() {
  const o = { tempoMs: LIMITE_MS };
  let temSessao = false;
  try { temSessao = !!(JSON.parse(sessionStorage.getItem('rcrm_session') || 'null') || {}).accessToken; } catch (_) {}
  const reserva = localStorage.getItem('jwt');
  if (!temSessao && reserva) o.cabecalhos = { Authorization: 'Bearer ' + reserva };
  return o;
}

async function api(url, opts = {}) {
  await ensureLoggedIn();
  const metodo = opts.method || 'GET';
  const corpo = opts.body || null;
  try {
    try {
      return await Http.requisitar(metodo, url, corpo, opcoesDaChamada());
    } catch (e) {
      // token vencido: renova e tenta de novo uma vez (o token novo ja esta na sessao guardada)
      if (!tokenVencido(e) || !(await refreshAccessToken())) throw e;
      return await Http.requisitar(metodo, url, corpo, opcoesDaChamada());
    }
  } catch (e) {
    if (e && e.status === 401) {
      avisarSessaoExpirada();
      throw new Error('Sua sessão expirou. Entre de novo para ver os contratos.');
    }
    throw traduzirErro(e);
  }
}

function avisarSessaoExpirada() {
  if (window._avisoSessao) return;
  window._avisoSessao = true;
  const area = document.getElementById('alertsArea');
  if (!area) return;
  const div = document.createElement('div');
  div.className = 'alert-bar red';
  div.append('Sua sessão expirou. ');
  const a = document.createElement('a');
  a.href = '/crm/';
  a.textContent = 'Entrar de novo';
  a.style.color = 'inherit';
  a.style.fontWeight = '700';
  div.append(a);
  area.prepend(div);
}

async function ensureLoggedIn() {
  // Usa a sessao do login real (js/auth.js grava em sessionStorage 'rcrm_session').
  // NUNCA faz login automatico nem guarda senha no navegador.
  try { localStorage.removeItem('user_password'); } catch (_) {}
  try {
    const s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null');
    if (s && s.accessToken) {
      localStorage.setItem('jwt', s.accessToken);
      if (s.refreshToken) localStorage.setItem('refresh', s.refreshToken);
      return s.accessToken;
    }
  } catch (_) {}
  console.warn('[Auth] Sem sessao - abra /crm/ para fazer login');
  return null;
}

async function refreshAccessToken() {
  const refresh = localStorage.getItem('refresh');
  if (!refresh) return null;
  try {
    const j = await Http.post('/api/auth/refresh', { refreshToken: refresh }, { semSessao: true, tempoMs: LIMITE_MS });
    if (j && j.accessToken) {
      localStorage.setItem('jwt', j.accessToken);
      try {
        const s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null');
        if (s) { s.accessToken = j.accessToken; sessionStorage.setItem('rcrm_session', JSON.stringify(s)); }
      } catch (_) {}
      return j.accessToken;
    }
  } catch (_) {}
  return null;
}

// ─── KPIs RMR ───
async function loadRmrKpis() {
  try {
    const d = await api('/api/contratos/rmr');
    const m = d.data;
    rmrData = m;
    document.getElementById('kpiMrr').textContent = fmtCurrency(m.mrr);
    document.getElementById('kpiArr').textContent = fmtCurrency(m.arr);
    document.getElementById('kpiNrr').textContent = m.nrr + '%';
    document.getElementById('kpiChurn').textContent = m.churnRate + '%';
    document.getElementById('kpiAtivos').textContent = m.contratosAtivos;
    document.getElementById('kpiVencem').textContent = m.vencemEm30Dias;

    // Alert banners
    const alerts = document.getElementById('alertsArea');
    let html = '';
    if (m.vencemEm30Dias > 0)
      html += `<div class="alert-bar orange">⚠️ ${m.vencemEm30Dias} contrato(s) vencem em até 30 dias. Revise as renovações.</div>`;
    if (m.churnRate > 5)
      html += `<div class="alert-bar red">⚠️ Taxa de churn elevada: ${m.churnRate}%. Analise os cancelamentos.</div>`;
    alerts.innerHTML = html;

    document.getElementById('lastRefresh').textContent = 'Atualizado: ' + new Date().toLocaleTimeString('pt-BR');
  } catch(e) { console.error('RMR error:', e); }
}

// ─── Contratos ───
async function loadClientesForFilter() {
  try {
    const d = await api('/api/clientes');
    clientesCache = d.data || [];
    const opts = '<option value="">Todos clientes</option>' + clientesCache.map(c => `<option value="${c.id}">${escHtml(c.nome)}</option>`).join('');
    document.getElementById('filtroCliente').innerHTML = opts;
    document.getElementById('ctCliente').innerHTML = '<option value="">Selecione…</option>' + clientesCache.map(c => `<option value="${c.id}">${escHtml(c.nome)}</option>`).join('');
  } catch(e) { console.error('Clientes error:', e); }
}

async function loadContratos() {
  const search = document.getElementById('searchContrato')?.value || '';
  const status = document.getElementById('filtroStatus')?.value || '';
  const tipo = document.getElementById('filtroTipo')?.value || '';
  const clienteId = document.getElementById('filtroCliente')?.value || '';
  try {
    const params = new URLSearchParams({ page: ctPage, size: 20 });
    if (status) params.set('status', status);
    if (tipo) params.set('tipo', tipo);
    if (clienteId) params.set('clienteId', clienteId);
    const d = await api(`/api/contratos?${params}`);
    let rows = d.data || [];
    if (search) {
      const q = search.toLowerCase();
      rows = rows.filter(r =>
        (r.titulo || '').toLowerCase().includes(q) ||
        (r.cliente_nome || '').toLowerCase().includes(q)
      );
    }
    renderContratos(rows);
  } catch(e) { document.getElementById('tblContratosBody').innerHTML = `<tr><td colspan="8" class="empty-state"><div class="icon">⚠️</div><p>${escHtml(e.message)}</p></td></tr>`; }
}

function renderContratos(rows) {
  const tbody = document.getElementById('tblContratosBody');
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="8">
      <div class="empty-state" style="padding:56px 24px">
        <div class="icon">📋</div>
        <p style="margin-bottom:16px">Nenhum contrato criado ainda.</p>
        <button class="btn btn-primary btn-sm" data-on-click="openContratoModal()" style="font-size:.88rem;padding:10px 20px">+ Criar primeiro contrato</button>
      </div>
    </td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map(c => {
    const tipo = TIPOS[c.tipo_contrato] || { label: c.tipo_contrato };
    const tipoBadge = { basico:'bg-gray', empresarial:'bg-blue', premium:'bg-purple', pmoc:'bg-green', emergencial:'bg-orange' }[c.tipo_contrato] || 'bg-gray';
    const statusBadge = { Ativo:'bg-green', Pendente:'bg-orange', Cancelado:'bg-red', 'Aguardando aprovação':'bg-orange', 'Pronto para envio':'bg-blue', Enviado:'bg-blue', 'Em assinatura':'bg-orange', Rascunho:'bg-gray' }[c.status] || 'bg-gray';
    const naEsteira = ['Rascunho', 'Aguardando aprovação', 'Pronto para envio', 'Enviado', 'Em assinatura'].includes(c.status);
    const freq = { monthly:'Mensal', quarterly:'Trimestral', semiannual:'Semestral', annual:'Anual' }[c.frequencia_cobranca] || c.frequencia_cobranca;
    const vigencia = c.data_inicio ? `${fmtDate(c.data_inicio)} → ${fmtDate(c.data_fim) || '–'}` : '–';
    const renovIcon = c.renovacao_automatica ? '🔄' : '';
    return `<tr>
      <td><div style="font-weight:600;max-width:200px" class="ellipsis">${escHtml(c.titulo || '–')}</div><div style="font-size:.72rem;color:var(--text-muted)">${escHtml(c.cliente_nome || '–')}</div></td>
      <td><span class="badge ${tipoBadge}">${tipo.label}</span> ${renovIcon ? '<span style="font-size:.75rem">'+renovIcon+'</span>' : ''}</td>
      <td><strong style="color:var(--green)">${fmtCurrency(c.valor_mensal)}</strong></td>
      <td><span style="font-size:.78rem;color:var(--text-secondary)">${freq}</span></td>
      <td><span style="font-size:.78rem">${vigencia}</span></td>
      <td><span style="font-size:.72rem;color:var(--text-muted)">${c.sla_resposta_horas}h / ${c.sla_resolucao_horas}h</span></td>
      <td><span class="badge ${statusBadge}">${c.status}</span></td>
      <td class="actions">
        <button class="btn-sm" data-pdf="${escHtml(c.id)}" title="Ver o contrato em PDF">PDF</button>
        <a class="btn-sm" href="contrato.html?id=${encodeURIComponent(c.id)}" title="Abrir o contrato" style="text-decoration:none">Abrir</a>
        ${naEsteira ? '' : `<button class="btn-sm" data-on-click="editContrato('${c.id}')" title="Editar">✏️</button>` }
        ${naEsteira ? '' : c.status === 'Ativo' ? `<button class="btn-sm orange" data-on-click="cancelarContrato('${c.id}')" title="Cancelar">✕</button>` : `<button class="btn-sm success" data-on-click="ativarContrato('${c.id}')" title="Ativar">✓</button>`}
      </td>
    </tr>`;
  }).join('');
}

