/* Extraido de portal/index.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('closeNewTicketModal', function () { return typeof closeNewTicketModal !== 'undefined' ? closeNewTicketModal : undefined; }, function (v) { closeNewTicketModal = v; });
  def('closeTicketReagendamento', function () { return typeof closeTicketReagendamento !== 'undefined' ? closeTicketReagendamento : undefined; }, function (v) { closeTicketReagendamento = v; });
  def('closeTicketLocationModal', function () { return typeof closeTicketLocationModal !== 'undefined' ? closeTicketLocationModal : undefined; }, function (v) { closeTicketLocationModal = v; });
  def('filterBills', function () { return typeof filterBills !== 'undefined' ? filterBills : undefined; }, function (v) { filterBills = v; });
  def('logout', function () { return typeof logout !== 'undefined' ? logout : undefined; }, function (v) { logout = v; });
  def('openNewTicketModal', function () { return typeof openNewTicketModal !== 'undefined' ? openNewTicketModal : undefined; }, function (v) { openNewTicketModal = v; });
  def('openTicketReagendamento', function () { return typeof openTicketReagendamento !== 'undefined' ? openTicketReagendamento : undefined; }, function (v) { openTicketReagendamento = v; });
  def('openTicketLocation', function () { return typeof openTicketLocation !== 'undefined' ? openTicketLocation : undefined; }, function (v) { openTicketLocation = v; });
  def('showForgot', function () { return typeof showForgot !== 'undefined' ? showForgot : undefined; }, function (v) { showForgot = v; });
  def('showLogin', function () { return typeof showLogin !== 'undefined' ? showLogin : undefined; }, function (v) { showLogin = v; });
  def('showTab', function () { return typeof showTab !== 'undefined' ? showTab : undefined; }, function (v) { showTab = v; });
})();
/* ── fim do bloco gerado ── */

const API = '/api/portal';
let authToken = localStorage.getItem('portal_token') || null;
let portalUser = JSON.parse(localStorage.getItem('portal_user') || 'null');
let cliente = JSON.parse(localStorage.getItem('portal_cliente') || 'null');
let currentBillsFilter = '';

function showNotification(msg, type = 'info') {
  const n = document.getElementById('notification');
  n.textContent = msg;
  n.className = `notification show ${type}`;
  setTimeout(() => n.classList.remove('show'), 3500);
}

function showError(elId, msg) {
  const el = document.getElementById(elId);
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 5000);
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
  const res = await fetch(`${API}${path}`, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && authToken && !path.startsWith('/auth/')) {
    sairSemAviso();
    showNotification('Sua sessão expirou. Entre de novo.', 'info');
    throw new Error('Sessão expirada');
  }
  if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.code = data.code; throw e; }
  return data;
}

function sairSemAviso() {
  authToken = null; portalUser = null; cliente = null;
  ['portal_token', 'portal_user', 'portal_cliente'].forEach((k) => localStorage.removeItem(k));
  showLogin();
}

function tokenDoLink() {
  const m = /[#&]redefinir=([a-f0-9]{20,})/i.exec(location.hash || '');
  return m ? m[1] : null;
}

window.addEventListener('hashchange', () => { if (tokenDoLink()) showReset(); });

function boot() {
  if (tokenDoLink()) { showReset(); return; }
  if (authToken) {
    showApp();
  } else {
    showLogin();
  }
}

function showLogin() {
  document.getElementById('resetPage').style.display = 'none';
  document.getElementById('loginPage').style.display = 'flex';
  document.getElementById('forgotPage').style.display = 'none';
  document.getElementById('appPage').classList.remove('active');
}
function showReset() {
  document.getElementById('loginPage').style.display = 'none';
  document.getElementById('forgotPage').style.display = 'none';
  document.getElementById('resetPage').style.display = 'flex';
  document.getElementById('appPage').classList.remove('active');
}
function showForgot() {
  document.getElementById('resetPage').style.display = 'none';
  document.getElementById('loginPage').style.display = 'none';
  document.getElementById('forgotPage').style.display = 'flex';
  document.getElementById('appPage').classList.remove('active');
}
function showApp() {
  document.getElementById('resetPage').style.display = 'none';
  document.getElementById('loginPage').style.display = 'none';
  document.getElementById('forgotPage').style.display = 'none';
  document.getElementById('appPage').classList.add('active');
  document.getElementById('userName').textContent = portalUser?.nome || portalUser?.email || '--';
  loadAllTabs();
}

// Login
document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value;
  const password = document.getElementById('loginPassword').value;
  const btn = document.getElementById('loginBtn');
  btn.disabled = true;
  btn.textContent = 'Entrando…';
  try {
    const r = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    authToken = r.accessToken;
    portalUser = r.portalUser;
    cliente = r.cliente;
    localStorage.setItem('portal_token', authToken);
    localStorage.setItem('portal_user', JSON.stringify(portalUser));
    localStorage.setItem('portal_cliente', JSON.stringify(cliente));
    showApp();
  } catch (err) {
    showError('loginError', err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar';
  }
});

document.getElementById('forgotForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('forgotEmail').value;
  const successEl = document.getElementById('forgotSuccess');
  successEl.style.display = 'none';
  try {
    const r = await api('/auth/forgot', { method: 'POST', body: JSON.stringify({ email }) });
    successEl.textContent = r.message;
    successEl.style.display = 'block';
  } catch (err) {
    showError('forgotError', err.message);
  }
});

async function logout() {
  try { await api('/auth/logout', { method: 'POST' }); } catch (_) {}
  authToken = null; portalUser = null; cliente = null;
  localStorage.removeItem('portal_token');
  localStorage.removeItem('portal_user');
  localStorage.removeItem('portal_cliente');
  showLogin();
}

// Tabs
function showTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  document.getElementById(`tab-${tab}`).classList.add('active');
}

function fmtCurrency(v) { return 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtDate(d) { if (!d) return '—'; const s = String(d); return new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T12:00:00' : s).toLocaleDateString('pt-BR'); }
function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function statusBadge(status) {
  const map = { PAID: 'green', PAGO: 'green', OVERDUE: 'red', VENCIDO: 'red', PENDING: 'orange', PENDENTE: 'orange', OPEN: 'orange', Aberto: 'blue', 'Resolvido': 'green', Fechado: 'gray', Cancelado: 'gray', Ativo: 'green', Inativo: 'gray', Enviado: 'orange', 'Em assinatura': 'blue' };
  const cls = map[status] || 'gray';
  return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
}

// Carrega todas as abas
async function loadAllTabs() {
  loadDashboard();
  loadContracts().then(() => { if (contratos.some((c) => c.status === 'Enviado')) showTab('contracts'); });
  loadBills();
  loadTickets();
  loadEquipment();
  loadProfile();
}

// Dashboard
async function loadDashboard() {
  try {
    const [bills, tickets, contracts] = await Promise.all([
      api('/bills?limit=5'),
      api('/tickets?limit=5'),
      api('/contracts'),
    ]);
    const pendentes = bills.data.filter(b => ['PENDING', 'OPEN', 'OVERDUE'].includes(b.status));
    const totalPendente = pendentes.reduce((s, b) => s + (b.valor || 0), 0);
    const totalPago = bills.data.filter(b => b.status === 'PAID').reduce((s, b) => s + (b.valor || 0), 0);
    const contratosAtivos = contracts.data.filter(c => c.status === 'Ativo').length;
    const ticketsAbertos = tickets.data.filter(t => !['Resolvido', 'Fechado', 'Cancelado'].includes(t.status)).length;

    document.getElementById('statGrid').innerHTML = `
      <div class="stat-card">
        <div class="label">A pagar</div>
        <div class="value ${totalPendente > 0 ? 'orange' : 'green'}">${fmtCurrency(totalPendente)}</div>
        <div class="sub">${pendentes.length} cobrança(s) pendente(s)</div>
      </div>
      <div class="stat-card">
        <div class="label">Pago no total</div>
        <div class="value green">${fmtCurrency(totalPago)}</div>
      </div>
      <div class="stat-card">
        <div class="label">Contratos ativos</div>
        <div class="value primary">${contratosAtivos}</div>
      </div>
      <div class="stat-card">
        <div class="label">Chamados abertos</div>
        <div class="value ${ticketsAbertos > 0 ? 'orange' : 'green'}">${ticketsAbertos}</div>
      </div>
    `;
    document.getElementById('dashBills').innerHTML = renderBillsTable(bills.data.slice(0, 5));
    document.getElementById('dashTickets').innerHTML = renderTicketsTable(tickets.data.slice(0, 5), false);
  } catch (e) {
    document.getElementById('statGrid').innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`;
  }
}

function renderBillsTable(bills) {
  if (!bills.length) return '<div class="empty">Nenhuma cobrança encontrada.</div>';
  const FORMA = { PIX: 'Pix', BOLETO: 'boleto', CREDIT_CARD: 'cartão', DEBIT_CARD: 'débito' };
  const ROTULO = { PAID: 'Pago', PENDING: 'Em aberto', OPEN: 'Em aberto', OVERDUE: 'Vencido', CANCELLED: 'Cancelado' };
  const pagar = (b) => {
    const nota = b.nota_fiscal_url ? ` <a class="btn btn-sm btn-secondary" href="${escapeHtml(b.nota_fiscal_url)}" target="_blank" rel="noopener">Nota fiscal</a>` : '';
    if (!['PENDING', 'OPEN', 'OVERDUE'].includes(b.status)) return (b.status === 'PAID' && b.metodo_pagamento ? `<span style="color:var(--text-secondary);font-size:.8rem">por ${escapeHtml(FORMA[b.metodo_pagamento] || b.metodo_pagamento)}</span>` : '') + nota;
    if (b.link_pagamento) return `<a class="btn btn-sm" href="${escapeHtml(b.link_pagamento)}" target="_blank" rel="noopener">Pagar${b.forma_pagamento === 'UNDEFINED' ? ' (boleto, Pix ou cartão)' : ''}</a>`;
    if (b.pdf_url) return `<a class="btn btn-sm btn-secondary" href="${escapeHtml(b.pdf_url)}" target="_blank" rel="noopener">Boleto</a>`;
    return '';
  };
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Valor</th><th>Vencimento</th><th>Status</th><th></th></tr></thead><tbody>${
    bills.map(b => `<tr>
      <td><strong>${fmtCurrency(b.valor)}</strong>${Number(b.parcelas) > 1 ? ` <span style="color:var(--text-secondary);font-size:.8rem">em ${b.parcelas}x</span>` : ''}</td>
      <td>${fmtDate(b.data_vencimento)}</td>
      <td>${statusBadge(b.status).replace('>' + escapeHtml(b.status) + '<', '>' + escapeHtml(ROTULO[b.status] || b.status) + '<')}</td>
      <td>${pagar(b)}</td>
    </tr>`).join('')
  }</tbody></table></div>`;
}

function renderTicketsTable(tickets, withActions = true) {
  if (!tickets.length) return '<div class="empty">Nenhum chamado encontrado.</div>';
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Título</th><th>Status</th><th>Data</th>${withActions ? '<th></th>' : ''}</tr></thead><tbody>${
    tickets.map(t => `<tr>
      <td>${escapeHtml(t.titulo)}</td>
      <td>${statusBadge(t.status)}</td>
      <td>${fmtDate(t.data_abertura)}</td>
      ${withActions ? `<td>${t.status === 'Em Andamento' ? `<button class="btn btn-sm btn-secondary" data-on-click="openTicketLocation('${t.id}')">📍 Técnico</button>` : ''}${['Resolvido', 'Fechado', 'Cancelado'].includes(t.status) ? '' : `<button class="btn btn-sm btn-secondary" data-on-click="openTicketReagendamento('${t.id}')">🔁 Reagendar</button>`}</td>` : ''}
    </tr>`).join('')
  }</tbody></table></div>`;
}

// Localização do técnico designado ao chamado (Fase 1.2 do plano de ativação)
async function openTicketLocation(ticketId) {
  const body = document.getElementById('ticketLocationBody');
  body.innerHTML = '<div class="empty">Carregando…</div>';
  document.getElementById('ticketLocationModal').classList.add('active');
  try {
    const r = await api(`/tickets/${ticketId}/location`);
    const d = r.data;
    if (!d.available) {
      const msgs = {
        NOT_IN_PROGRESS: 'Este chamado não está em andamento no momento.',
        NO_TECHNICIAN: 'Ainda não há um técnico designado para este chamado.',
        NO_LOCATION_YET: 'O técnico ainda não enviou a localização.',
        STALE: 'A última localização do técnico é antiga — provavelmente ele está sem sinal.',
        NOT_FOUND: 'Chamado não encontrado.',
      };
      body.innerHTML = `<div class="empty">${escapeHtml(msgs[d.reason] || 'Localização indisponível no momento.')}</div>`;
      return;
    }
    const mapsUrl = `https://www.google.com/maps?q=${d.latitude},${d.longitude}`;
    const minutesAgo = Math.max(0, Math.round((Date.now() - new Date(d.recorded_at).getTime()) / 60000));
    body.innerHTML = `
      <p style="margin:0 0 16px;color:var(--text-secondary);font-size:.88rem">Última posição registrada ${minutesAgo <= 1 ? 'agora mesmo' : `há ${minutesAgo} min`}${d.precisao ? ` (precisão ~${Math.round(d.precisao)}m)` : ''}.</p>
      <a class="btn" href="${mapsUrl}" target="_blank" rel="noopener">Abrir no Google Maps</a>
    `;
  } catch (e) {
    body.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`;
  }
}
function closeTicketLocationModal() { document.getElementById('ticketLocationModal').classList.remove('active'); }

// Reagendamento da visita: o cliente propõe uma nova data ou responde ao pedido do técnico (js/reagendamento-ui.js; a regra fica no servidor)
const apiReagendamento = window.ReagendamentoUi ? ReagendamentoUi.criarApi({
  chamadoUrl: (id) => `${API}/tickets/${encodeURIComponent(id)}/reagendamento`,
  pedidoUrl: (pid, acao) => `${API}/reagendamentos/${encodeURIComponent(pid)}/${acao}`,
  cabecalhos: () => (authToken ? { Authorization: `Bearer ${authToken}` } : {}),
}) : null;
function openTicketReagendamento(ticketId) {
  const body = document.getElementById('ticketReagendamentoBody');
  document.getElementById('ticketReagendamentoModal').classList.add('active');
  if (!apiReagendamento) { body.innerHTML = '<div class="empty">Reagendamento indisponível no momento.</div>'; return; }
  body.innerHTML = '<div class="empty">Carregando…</div>';
  ReagendamentoUi.montarCartao(body, ticketId, {
    papel: 'cliente',
    api: apiReagendamento,
    textoVazio: 'Este chamado não tem visita agendada para reagendar.',
    textoFalha: 'Não foi possível carregar o reagendamento agora. Feche e tente de novo.',
    aviso: (titulo, texto, tipo) => showNotification(texto ? `${titulo}: ${texto}` : titulo, tipo === 'error' ? 'error' : 'success'),
  });
}
function closeTicketReagendamento() { document.getElementById('ticketReagendamentoModal').classList.remove('active'); }

const ROTULO_STATUS = { Enviado: 'Aguardando seu aceite', 'Em assinatura': 'Em assinatura' };
const propriaPendenteDoCliente = (c) => c.status === 'Em assinatura' && c.assinatura_modo === 'propria' && !Number(c.cliente_assinou);
const propriaAguardandoRenostter = (c) => c.status === 'Em assinatura' && c.assinatura_modo === 'propria' && Number(c.cliente_assinou);
const rotuloStatus = (c) => (propriaAguardandoRenostter(c) ? 'Aguardando a Renostter assinar' : ROTULO_STATUS[c.status] || c.status);
let contratos = [];

function acoesDoContrato(c) {
  const id = escapeHtml(c.id);
  if (c.status === 'Enviado') return `<button class="btn btn-sm" data-ct="abrir" data-id="${id}">Conferir e assinar</button>`;
  if (propriaPendenteDoCliente(c)) return `<button class="btn btn-sm" data-ct="continuar" data-id="${id}">Assinar contrato</button><button class="btn btn-sm btn-secondary" data-ct="ver" data-id="${id}">Ver PDF</button>`;
  if (c.status === 'Em assinatura') return `${c.link_assinatura ? `<a class="btn btn-sm" href="${escapeHtml(c.link_assinatura)}" target="_blank" rel="noopener">Assinar na Autentique</a>` : ''}<button class="btn btn-sm btn-secondary" data-ct="ver" data-id="${id}">Ver PDF</button>`;
  if (Number(c.tem_assinado)) return `<button class="btn btn-sm btn-secondary" data-ct="ver" data-id="${id}">Ver</button><button class="btn btn-sm btn-secondary" data-ct="baixar" data-id="${id}">Baixar assinado</button>`;
  return '';
}

function renderAvisoAssinar() {
  const el = document.getElementById('avisoAssinar');
  const pendentes = contratos.filter((c) => c.status === 'Enviado' || propriaPendenteDoCliente(c) || (c.status === 'Em assinatura' && c.link_assinatura));
  el.innerHTML = pendentes.map((c) => `<div class="assinar-aviso"><p><strong>Contrato ${escapeHtml(c.id)} ${c.status === 'Enviado' ? 'aguardando o seu aceite' : 'aguardando a sua assinatura'}</strong>${escapeHtml(c.titulo || c.tipo_contrato || '')}${c.valor_mensal ? ' · ' + fmtCurrency(c.valor_mensal) : ''}</p>
    ${c.status === 'Enviado' ? `<button class="btn" data-ct="abrir" data-id="${escapeHtml(c.id)}">Conferir e assinar</button>` : propriaPendenteDoCliente(c) ? `<button class="btn" data-ct="continuar" data-id="${escapeHtml(c.id)}">Assinar contrato</button>` : `<a class="btn" href="${escapeHtml(c.link_assinatura)}" target="_blank" rel="noopener">Assinar na Autentique</a>`}</div>`).join('');
}

async function loadContracts() {
  const el = document.getElementById('contractsContent');
  try {
    const r = await api('/contracts');
    contratos = r.data || [];
    renderAvisoAssinar();
    if (!contratos.length) { el.innerHTML = '<div class="empty">Você ainda não tem contratos.</div>'; return; }
    el.innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Contrato</th><th>Status</th><th>Valor</th><th>Início</th><th>Fim</th><th></th></tr></thead><tbody>${
      contratos.map(c => `<tr>
        <td><strong>${escapeHtml(c.id)}</strong><br><span style="color:var(--text-secondary);font-size:.82rem">${escapeHtml(c.titulo || c.tipo_contrato || '—')}</span></td>
        <td>${statusBadge(c.status).replace(escapeHtml(c.status), escapeHtml(rotuloStatus(c)))}${c.assinado_em ? `<br><span style="color:var(--text-secondary);font-size:.78rem">assinado em ${fmtDate(c.assinado_em)}</span>` : ''}</td>
        <td class="num-ct"><strong>${fmtCurrency(c.valor_mensal)}</strong></td>
        <td class="num-ct">${fmtDate(c.data_inicio)}</td>
        <td class="num-ct">${fmtDate(c.data_fim)}</td>
        <td><div class="acoes-ct">${acoesDoContrato(c)}</div></td>
      </tr>`).join('')
    }</tbody></table></div>`;
  } catch (e) { el.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`; }
}

/* ---------- PDF, aceite e assinatura (contratos fase 3) ---------- */
async function abrirPdfContrato(id, baixar) {
  const aba = baixar ? null : window.open('', '_blank');
  try {
    const res = await fetch(`${API}/contracts/${encodeURIComponent(id)}/pdf${baixar ? '?baixar=1' : ''}`, { headers: { Authorization: `Bearer ${authToken}` } });
    if (res.status === 401) { if (aba) aba.close(); sairSemAviso(); showNotification('Sua sessão expirou. Entre de novo.', 'info'); return; }
    if (!res.ok) { let m = `HTTP ${res.status}`; try { m = (await res.json()).error || m; } catch (_) {} throw new Error(m); }
    const url = URL.createObjectURL(await res.blob());
    if (baixar) {
      const a = document.createElement('a'); a.href = url; a.download = `contrato-${id}-assinado.pdf`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } else if (aba) aba.location.href = url; else window.open(url, '_blank');
  } catch (e) { if (aba) aba.close(); showNotification('Não foi possível abrir o contrato: ' + e.message, 'error'); }
}

let contratoEmAceite = null;
function abrirAceite(id) {
  const c = contratos.find((x) => x.id === id);
  if (!c) return;
  contratoEmAceite = c;
  const freq = { monthly: 'Mensal', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual', unique: 'Pagamento único' }[c.periodicidade] || c.periodicidade || '—';
  document.getElementById('aceiteResumo').innerHTML = [
    ['Contrato', escapeHtml(c.id)], ['Valor', fmtCurrency(c.valor_mensal)], ['Cobrança', escapeHtml(freq)],
    ['Vigência', `${fmtDate(c.data_inicio)} a ${fmtDate(c.data_fim)}`],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  // IA-2: resumo em linguagem simples, só quando a Renostter aprovou
  const boxIA = document.getElementById('aceiteResumoIA');
  boxIA.hidden = true; boxIA.innerHTML = '';
  api(`/contracts/${encodeURIComponent(c.id)}/resumo`).then((r) => {
    const d = r && r.data;
    if (!d || !d.pontos || !d.pontos.length || contratoEmAceite !== c) return;
    boxIA.innerHTML = '<strong style="display:block;margin-bottom:6px">Entenda o contrato em poucas linhas</strong>'
      + d.pontos.map((p) => `<div style="margin-top:6px"><strong>${escapeHtml(p.titulo)}</strong><div>${escapeHtml(p.texto)}</div></div>`).join('')
      + '<p style="margin:10px 0 0;font-size:.78rem;color:var(--text-secondary)">Este resumo ajuda a ler o contrato, mas não o substitui: vale o que está escrito no PDF.</p>';
    boxIA.hidden = false;
  }).catch(() => { /* sem resumo: segue só com o PDF */ });
  document.getElementById('aceiteConcordo').checked = false;
  document.getElementById('aceiteBtn').disabled = true;
  document.getElementById('aceiteErro').style.display = 'none';
  mostrarPassoAceite(1);
  const propria = !!c.assinatura_propria;
  document.getElementById('aceitePassos').innerHTML = propria
    ? '<li>Ao continuar, enviamos um código de 6 dígitos para o seu e-mail. Você digita o código aqui mesmo para assinar.</li><li>Depois, a Renostter também assina. Quando os dois lados assinarem, o contrato fica ativo.</li><li>O PDF assinado aparece aqui, na aba Contratos, para baixar quando quiser.</li>'
    : '<li>Ao continuar, você vai para a Autentique, onde assina o documento.</li><li>A Renostter também assina. Quando todos assinarem, o contrato fica ativo.</li><li>O PDF assinado aparece aqui, na aba Contratos, para baixar quando quiser.</li>';
  document.getElementById('aceiteBtn').textContent = propria ? 'Aceitar e continuar' : 'Aceitar e assinar';
  document.getElementById('aceiteModal').classList.add('active');
  document.getElementById('aceiteLer').focus();
}
function mostrarPassoAceite(n) {
  document.getElementById('aceitePasso1').hidden = n !== 1;
  document.getElementById('aceitePasso2').hidden = n !== 2;
  document.getElementById('aceiteErro').style.display = 'none';
}
/** Passo 2 da assinatura própria: pede o código por e-mail e mostra os campos. */
async function abrirAssinaturaPropria(c) {
  contratoEmAceite = c;
  document.getElementById('aceiteResumo').innerHTML = [['Contrato', escapeHtml(c.id)], ['Valor', fmtCurrency(c.valor_mensal)]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  document.getElementById('aceiteResumoIA').hidden = true;
  document.getElementById('aceiteCodigo').value = '';
  document.getElementById('aceiteNome').value = '';
  document.getElementById('aceiteMotivo').value = '';
  document.getElementById('aceiteRecusa').hidden = true;
  mostrarPassoAceite(2);
  document.getElementById('aceiteModal').classList.add('active');
  await pedirCodigoContrato(true);
  document.getElementById('aceiteCodigo').focus();
}
async function pedirCodigoContrato(silencioso) {
  if (!contratoEmAceite) return;
  const erroEl = document.getElementById('aceiteErro');
  const btn = document.getElementById('aceiteNovoCodigo');
  btn.disabled = true;
  try {
    const r = await api(`/contracts/${encodeURIComponent(contratoEmAceite.id)}/assinatura/codigo`, { method: 'POST', body: '{}' });
    document.getElementById('aceiteEmailMascara').textContent = (r.data && r.data.enviado_para) || 'o seu e-mail';
    erroEl.style.display = 'none';
    if (!silencioso) showNotification('Enviamos um novo código para o seu e-mail.', 'success');
  } catch (e) { erroEl.textContent = e.message; erroEl.style.display = 'block'; }
  finally { setTimeout(() => { btn.disabled = false; }, 60000); }
}
async function assinarContratoPropria(btn) {
  if (!contratoEmAceite) return;
  const erroEl = document.getElementById('aceiteErro');
  const codigo = document.getElementById('aceiteCodigo').value.trim();
  const nome = document.getElementById('aceiteNome').value.trim();
  if (!/^\d{6}$/.test(codigo)) { erroEl.textContent = 'Digite os 6 dígitos do código que enviamos por e-mail.'; erroEl.style.display = 'block'; return; }
  if (nome.length < 3) { erroEl.textContent = 'Digite o seu nome completo.'; erroEl.style.display = 'block'; return; }
  btn.disabled = true; btn.textContent = 'Assinando…'; erroEl.style.display = 'none';
  try {
    await api(`/contracts/${encodeURIComponent(contratoEmAceite.id)}/assinatura/assinar`, { method: 'POST', body: JSON.stringify({ codigo, nome, concordo: true }) });
    fecharAceite();
    showNotification('Contrato assinado por você. Agora a Renostter assina e o contrato fica ativo.', 'success');
    loadContracts();
  } catch (e) { erroEl.textContent = e.message; erroEl.style.display = 'block'; }
  finally { btn.textContent = 'Assinar contrato'; btn.disabled = false; }
}
async function recusarContratoPropria(btn) {
  if (!contratoEmAceite) return;
  const erroEl = document.getElementById('aceiteErro');
  const motivo = document.getElementById('aceiteMotivo').value.trim();
  if (motivo.length < 5) { erroEl.textContent = 'Conte o motivo da recusa (mínimo de 5 letras).'; erroEl.style.display = 'block'; return; }
  btn.disabled = true; erroEl.style.display = 'none';
  try {
    await api(`/contracts/${encodeURIComponent(contratoEmAceite.id)}/assinatura/recusar`, { method: 'POST', body: JSON.stringify({ motivo }) });
    fecharAceite();
    showNotification('Recusa registrada. A Renostter vai entrar em contato para ajustar o contrato.', 'success');
    loadContracts();
  } catch (e) { erroEl.textContent = e.message; erroEl.style.display = 'block'; }
  finally { btn.disabled = false; }
}
function fecharAceite() { document.getElementById('aceiteModal').classList.remove('active'); contratoEmAceite = null; }

async function aceitarContrato(btn) {
  if (!contratoEmAceite || !document.getElementById('aceiteConcordo').checked) return;
  if (contratoEmAceite.assinatura_propria) {
    const c = contratoEmAceite;
    btn.disabled = true; btn.textContent = 'Preparando a assinatura…';
    try {
      await api(`/contracts/${encodeURIComponent(c.id)}/aceitar`, { method: 'POST', body: JSON.stringify({ concordo: true }) });
      loadContracts();
      await abrirAssinaturaPropria(c);
    } catch (e) { const el = document.getElementById('aceiteErro'); el.textContent = e.message; el.style.display = 'block'; }
    finally { btn.textContent = 'Aceitar e continuar'; btn.disabled = !document.getElementById('aceiteConcordo').checked; }
    return;
  }
  // a aba abre ja no clique (bloqueador de pop-up); recebe o link da Autentique em seguida
  const aba = window.open('', '_blank');
  btn.disabled = true; btn.textContent = 'Preparando a assinatura…';
  const erroEl = document.getElementById('aceiteErro');
  erroEl.style.display = 'none';
  try {
    const r = await api(`/contracts/${encodeURIComponent(contratoEmAceite.id)}/aceitar`, { method: 'POST', body: JSON.stringify({ concordo: true }) });
    const link = r.data && r.data.link;
    fecharAceite();
    if (link) {
      if (aba) aba.location.href = link; else window.location.href = link;
      showNotification('Aceite registrado. Assine na Autentique; depois o contrato assinado aparece aqui.', 'success');
    } else {
      if (aba) aba.close();
      showNotification('Aceite registrado. Você vai receber o link de assinatura por e-mail da Autentique.', 'success');
    }
    loadContracts();
  } catch (e) {
    if (aba) aba.close();
    erroEl.textContent = e.message; erroEl.style.display = 'block';
  } finally { btn.textContent = 'Aceitar e assinar'; btn.disabled = !document.getElementById('aceiteConcordo').checked; }
}

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-ct]');
  if (!b || b.disabled) return;
  const id = b.dataset.id;
  if (b.dataset.ct === 'abrir') { showTab('contracts'); abrirAceite(id); }
  if (b.dataset.ct === 'ver') abrirPdfContrato(id, false);
  if (b.dataset.ct === 'baixar') abrirPdfContrato(id, true);
  if (b.dataset.ct === 'ler' && contratoEmAceite) abrirPdfContrato(contratoEmAceite.id, false);
  if (b.dataset.ct === 'fechar') fecharAceite();
  if (b.dataset.ct === 'aceitar') aceitarContrato(b);
  if (b.dataset.ct === 'continuar') { const c = contratos.find((x) => x.id === id); if (c) { showTab('contracts'); abrirAssinaturaPropria(c); } }
  if (b.dataset.ct === 'codigo') pedirCodigoContrato(false);
  if (b.dataset.ct === 'assinar') assinarContratoPropria(b);
  if (b.dataset.ct === 'recusar-abrir') { document.getElementById('aceiteRecusa').hidden = false; document.getElementById('aceiteMotivo').focus(); }
  if (b.dataset.ct === 'recusar-voltar') document.getElementById('aceiteRecusa').hidden = true;
  if (b.dataset.ct === 'recusar') recusarContratoPropria(b);
});
document.getElementById('aceiteConcordo').addEventListener('change', (ev) => { document.getElementById('aceiteBtn').disabled = !ev.target.checked; });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && contratoEmAceite) fecharAceite(); });
// voltou da Autentique para esta aba: atualiza a lista
document.addEventListener('visibilitychange', () => { if (!document.hidden && authToken && document.getElementById('appPage').classList.contains('active')) loadContracts(); });

document.getElementById('resetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const s1 = document.getElementById('resetSenha').value, s2 = document.getElementById('resetSenha2').value;
  if (s1.length < 8) { showError('resetError', 'Use pelo menos 8 caracteres.'); return; }
  if (s1 !== s2) { showError('resetError', 'As duas senhas não são iguais.'); return; }
  const btn = document.getElementById('resetBtn');
  btn.disabled = true;
  try {
    await api('/auth/reset', { method: 'POST', body: JSON.stringify({ token: tokenDoLink(), newPassword: s1 }) });
    history.replaceState(null, '', location.pathname + location.search);
    showLogin();
    showNotification('Senha criada. Entre com o seu e-mail e a nova senha.', 'success');
  } catch (err) {
    showError('resetError', /expirad|inv[aá]lid/i.test(err.message) ? 'Este link venceu ou já foi usado. Use "Esqueci a senha" na tela de login para receber outro.' : err.message);
  } finally { btn.disabled = false; }
});

async function loadBills() {
  const el = document.getElementById('billsContent');
  try {
    const qs = currentBillsFilter ? `?status=${currentBillsFilter}` : '';
    const r = await api(`/bills${qs}`);
    el.innerHTML = renderBillsTable(r.data);
  } catch (e) { el.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`; }
}

function filterBills(status) {
  currentBillsFilter = status;
  loadBills();
}

async function loadTickets() {
  const el = document.getElementById('ticketsContent');
  try {
    const r = await api('/tickets');
    el.innerHTML = renderTicketsTable(r.data);
  } catch (e) { el.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`; }
}

async function loadEquipment() {
  const el = document.getElementById('equipmentContent');
  try {
    const r = await api('/equipment');
    if (!r.data.length) { el.innerHTML = '<div class="empty">Nenhum equipamento cadastrado.</div>'; return; }
    el.innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Local</th><th>Marca / Modelo</th><th>BTU</th><th>Status</th></tr></thead><tbody>${
      r.data.map(eq => `<tr>
        <td>${escapeHtml(eq.local_instalacao || '—')}</td>
        <td>${escapeHtml((eq.marca || '') + ' ' + (eq.modelo || ''))}</td>
        <td>${eq.potencia_btu ? eq.potencia_btu.toLocaleString('pt-BR') : '—'}</td>
        <td>${escapeHtml(eq.status_equipamento || '—')}</td>
      </tr>`).join('')
    }</tbody></table></div>`;
  } catch (e) { el.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`; }
}

async function loadProfile() {
  try {
    const r = await api('/me');
    document.getElementById('profileNome').value = r.portalUser.nome || '';
    document.getElementById('profileEmail').value = r.portalUser.email || '';
    document.getElementById('profileTelefone').value = r.portalUser.telefone || '';
  } catch (e) { /* silent */ }
}

document.getElementById('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/profile', { method: 'PUT', body: JSON.stringify({
      nome: document.getElementById('profileNome').value,
      email: document.getElementById('profileEmail').value,
      telefone: document.getElementById('profileTelefone').value,
    }) });
    showNotification('Perfil atualizado!', 'success');
  } catch (err) { showNotification(err.message, 'error'); }
});

// Novo chamado
function openNewTicketModal() { document.getElementById('newTicketModal').classList.add('active'); }
function closeNewTicketModal() { document.getElementById('newTicketModal').classList.remove('active'); document.getElementById('newTicketForm').reset(); }

document.getElementById('newTicketForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/tickets', { method: 'POST', body: JSON.stringify({
      titulo: document.getElementById('newTicketTitulo').value,
      descricao: document.getElementById('newTicketDescricao').value,
      categoria: document.getElementById('newTicketCategoria').value,
      prioridade: document.getElementById('newTicketPrioridade').value,
    }) });
    closeNewTicketModal();
    showNotification('Chamado aberto com sucesso!', 'success');
    loadTickets();
    loadDashboard();
  } catch (err) { showNotification(err.message, 'error'); }
});

boot();
