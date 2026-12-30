/* Extraido de admin/tenants.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
// ════════════════════════════════════════════════════════════════
// ESTADO & AUTH
// ════════════════════════════════════════════════════════════════
const API_BASE = (() => {
  // Detecta se está rodando no mesmo host (porta 8080) ou em outro
  return ''; // mesma origem (/api/...)
})();
let authToken = localStorage.getItem('jwt') || '';
let currentUser = null;
let currentTenant = null;

function showToast(msg, type = 'success') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast show ${type}`;
  setTimeout(() => t.classList.remove('show'), 3000);
}

async function api(path, opts = {}) {
  // O token legado (localStorage "jwt") continua valendo quando existe; sem ele o Http usa a sessao.
  const cabecalhos = Object.assign({}, opts.headers || {}, authToken ? { Authorization: `Bearer ${authToken}` } : {});
  try {
    return await Http.requisitar(opts.method || 'GET', `${API_BASE}${path}`, opts.body, { cabecalhos });
  } catch (e) {
    e.data = e.corpo || {};
    throw e;
  }
}

// ════════════════════════════════════════════════════════════════
// AUTH BOOT
// ════════════════════════════════════════════════════════════════
async function boot() {
  // Token legado (fallback dev) — o ideal é JWT
  if (!authToken) {
    const legacyUser = localStorage.getItem('user_data');
    if (legacyUser) {
      try { currentUser = JSON.parse(legacyUser); } catch (_) {}
    }
  }
  try {
    const me = await api('/api/auth/me');
    currentUser = me.user;
    document.getElementById('authBadge').textContent =
      `${currentUser.role || 'user'} · ${currentUser.name || ''}`;
    // Listar tenants do user como fallback
    if (!document.getElementById('tenantRows').dataset.loaded) {
      loadTenants();
    }
  } catch (e) {
    // Modo dev: usa headers legados via query ?userId=...
    if (e.status === 401) {
      document.getElementById('authBadge').textContent = 'Não autenticado';
      showToast('Faça login para acessar. Em dev, ?token=JWT funciona.', 'error');
    }
  }
}

// ════════════════════════════════════════════════════════════════
// LISTAGEM
// ════════════════════════════════════════════════════════════════
async function loadTenants() {
  const rows = document.getElementById('tenantRows');
  rows.innerHTML = '<div class="loading">Carregando tenants...</div>';
  const status = document.getElementById('filterStatus').value;
  const plano = document.getElementById('filterPlano').value;
  const search = document.getElementById('searchInput').value.trim();
  const qs = new URLSearchParams();
  if (status) qs.set('status', status);
  if (plano) qs.set('plano', plano);
  if (search) qs.set('search', search);

  try {
    const data = await api(`/api/tenants?${qs.toString()}`);
    rows.dataset.loaded = '1';
    if (!data.data || data.data.length === 0) {
      rows.innerHTML = '<div class="empty">Nenhum tenant encontrado.</div>';
      return;
    }
    rows.innerHTML = '';
    for (const t of data.data) {
      const created = t.created_at ? new Date(t.created_at).toLocaleDateString('pt-BR') : '—';
      const usersCount = t.total_usuarios || 0;
      const row = document.createElement('div');
      row.className = 'tenant-row';
      row.innerHTML = `
        <div>
          <div class="name">${escapeHtml(t.nome)}</div>
          <div class="slug">${escapeHtml(t.slug)}${t.documento ? ' · ' + escapeHtml(t.documento) : ''}</div>
        </div>
        <div><span class="plano-tag plano-${t.plano}">${t.plano}</span></div>
        <div><span class="status-tag status-${t.status}">${t.status}</span></div>
        <div>${usersCount}</div>
        <div style="font-size: .85rem; color: var(--text-secondary);">${created}</div>
        <div><button class="btn btn-sm btn-secondary" data-id="${t.id}">Ver</button></div>
      `;
      row.querySelector('button').addEventListener('click', (e) => {
        e.stopPropagation();
        openDrawer(t.id);
      });
      row.addEventListener('click', () => openDrawer(t.id));
      rows.appendChild(row);
    }
  } catch (e) {
    rows.innerHTML = `<div class="empty">Erro ao carregar: ${escapeHtml(e.message)}<br/><small>Verifique se você tem permissão de superadmin.</small></div>`;
  }
}

// Filtros (debounce)
let searchDebounce = null;
document.getElementById('searchInput').addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(loadTenants, 300);
});
document.getElementById('filterStatus').addEventListener('change', loadTenants);
document.getElementById('filterPlano').addEventListener('change', loadTenants);

// ════════════════════════════════════════════════════════════════
// DRAWER
// ════════════════════════════════════════════════════════════════
async function openDrawer(tenantId) {
  const drawer = document.getElementById('tenantDrawer');
  drawer.classList.add('active');
  document.getElementById('drawerTitle').textContent = 'Carregando...';
  try {
    const t = await api(`/api/tenants/${tenantId}`);
    currentTenant = t.data;
    document.getElementById('drawerTitle').innerHTML = `
      ${escapeHtml(currentTenant.nome)}
      <span class="plano-tag plano-${currentTenant.plano}" style="margin-left: 8px; font-size: .65rem;">${currentTenant.plano}</span>
      <span class="status-tag status-${currentTenant.status}" style="margin-left: 4px; font-size: .65rem;">${currentTenant.status}</span>
    `;
    renderOverview();
    loadUsers();
    loadInvites();
    fillSettings();
    // Mostrar/esconder botões de admin
    const isDefault = currentTenant.id === 'tnt_default';
    document.getElementById('btnCancelTenant').style.display = isDefault ? 'none' : (currentTenant.status === 'ativo' ? '' : 'none');
    document.getElementById('btnCancelTenantForce').style.display = isDefault ? 'none' : (currentTenant.status === 'cancelado' ? 'none' : '');
    document.getElementById('btnReactivateTenant').style.display = (currentTenant.status === 'suspenso' || currentTenant.status === 'cancelado') ? '' : 'none';
  } catch (e) {
    document.getElementById('drawerTitle').textContent = 'Erro: ' + e.message;
  }
}

function closeDrawer() {
  document.getElementById('tenantDrawer').classList.remove('active');
  currentTenant = null;
}
document.getElementById('btnCloseDrawer').addEventListener('click', closeDrawer);

// Tabs
document.querySelectorAll('.tabs button').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// ════════════════════════════════════════════════════════════════
// OVERVIEW
// ════════════════════════════════════════════════════════════════
async function renderOverview() {
  const el = document.getElementById('overviewContent');
  el.innerHTML = '<div class="loading">Carregando...</div>';
  try {
    const stats = await api(`/api/tenants/${currentTenant.id}/stats`);
    const expira = stats.data.tenant.data_expiracao
      ? new Date(stats.data.tenant.data_expiracao).toLocaleDateString('pt-BR')
      : '—';
    el.innerHTML = `
      <div class="stat-grid">
        <div class="stat-card">
          <div class="label">Usuários Ativos</div>
          <div class="value">${stats.data.usuarios.ativos} / ${stats.data.usuarios.limite}</div>
        </div>
        <div class="stat-card">
          <div class="label">Plano</div>
          <div class="value" style="font-size: 1rem;">${stats.data.tenant.plano}</div>
        </div>
        <div class="stat-card">
          <div class="label">Status</div>
          <div class="value" style="font-size: 1rem;">${stats.data.tenant.status}</div>
        </div>
        <div class="stat-card">
          <div class="label">Expira em</div>
          <div class="value" style="font-size: 1rem;">${expira}</div>
        </div>
      </div>
      <div class="info-grid">
        <div class="label">ID:</div>           <div class="value">${escapeHtml(currentTenant.id)}</div>
        <div class="label">Slug:</div>         <div class="value" style="font-family: monospace;">${escapeHtml(currentTenant.slug)}</div>
        <div class="label">Nome:</div>         <div class="value">${escapeHtml(currentTenant.nome)}</div>
        <div class="label">Email:</div>        <div class="value">${escapeHtml(currentTenant.email || '—')}</div>
        <div class="label">Telefone:</div>     <div class="value">${escapeHtml(currentTenant.telefone || '—')}</div>
        <div class="label">CNPJ/CPF:</div>     <div class="value">${escapeHtml(currentTenant.documento || '—')}</div>
        <div class="label">Criado em:</div>    <div class="value">${new Date(currentTenant.created_at).toLocaleString('pt-BR')}</div>
      </div>
    `;
  } catch (e) {
    el.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`;
  }
}

