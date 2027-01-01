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

// Sessao que so vence por falta de uso: o 401 tenta renovar com o refresh token (uso nos ultimos 30 min) e repete a chamada uma vez.
let renovandoPortal = null;
function renovarPortal() {
  if (renovandoPortal) return renovandoPortal;
  const usado = localStorage.getItem('portal_refresh');
  const ativ = Number(localStorage.getItem('portal_ativ') || 0);
  if (!usado || (ativ && Date.now() - ativ > 30 * 60 * 1000)) return Promise.resolve(false);
  renovandoPortal = Http.requisitar('POST', `${API}/auth/refresh`, JSON.stringify({ refreshToken: usado }), { semSessao: true })
    .then((r) => {
      if (!r || !r.accessToken) return false;
      authToken = r.accessToken;
      localStorage.setItem('portal_token', authToken);
      if (r.refreshToken) localStorage.setItem('portal_refresh', r.refreshToken);
      return true;
    })
    .catch(() => {
      // outra aba do portal pode ter renovado antes: usa o token que ela guardou
      const novo = localStorage.getItem('portal_token');
      if (novo && novo !== authToken) { authToken = novo; return true; }
      return false;
    })
    .then((ok) => { renovandoPortal = null; return ok; });
  return renovandoPortal;
}

async function api(path, opts = {}, jaRenovou = false) {
  const cabecalhos = Object.assign({}, authToken ? { Authorization: `Bearer ${authToken}` } : {}, opts.headers || {});
  try {
    const resp = await Http.requisitar(opts.method || 'GET', `${API}${path}`, opts.body, { semSessao: true, cabecalhos });
    if (authToken && !path.startsWith('/auth/')) localStorage.setItem('portal_ativ', String(Date.now()));
    return resp;
  } catch (e) {
    if (e.status === 401 && authToken && !path.startsWith('/auth/')) {
      if (!jaRenovou && await renovarPortal()) return api(path, opts, true);
      sairSemAviso();
      showNotification('Sua sessão expirou. Entre de novo.', 'info');
      throw new Error('Sessão expirada');
    }
    throw e;
  }
}

function sairSemAviso() {
  authToken = null; portalUser = null; cliente = null;
  ['portal_token', 'portal_refresh', 'portal_ativ', 'portal_user', 'portal_cliente'].forEach((k) => localStorage.removeItem(k));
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
    if (r.refreshToken) localStorage.setItem('portal_refresh', r.refreshToken);
    localStorage.setItem('portal_ativ', String(Date.now()));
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
  localStorage.removeItem('portal_refresh');
  localStorage.removeItem('portal_ativ');
  localStorage.removeItem('portal_user');
  localStorage.removeItem('portal_cliente');
  showLogin();
}

