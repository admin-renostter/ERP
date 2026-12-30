/* Extraido de admin/pmoc.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('$', function () { return typeof $ !== 'undefined' ? $ : undefined; }, function (v) { $ = v; });
  def('calcKw', function () { return typeof calcKw !== 'undefined' ? calcKw : undefined; }, function (v) { calcKw = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('deleteChecklistItem', function () { return typeof deleteChecklistItem !== 'undefined' ? deleteChecklistItem : undefined; }, function (v) { deleteChecklistItem = v; });
  def('deleteEquip', function () { return typeof deleteEquip !== 'undefined' ? deleteEquip : undefined; }, function (v) { deleteEquip = v; });
  def('editEquip', function () { return typeof editEquip !== 'undefined' ? editEquip : undefined; }, function (v) { editEquip = v; });
  def('executarManutencao', function () { return typeof executarManutencao !== 'undefined' ? executarManutencao : undefined; }, function (v) { executarManutencao = v; });
  def('gerarRelatorio', function () { return typeof gerarRelatorio !== 'undefined' ? gerarRelatorio : undefined; }, function (v) { gerarRelatorio = v; });
  def('i', function () { return typeof i !== 'undefined' ? i : undefined; }, function (v) { i = v; });
  def('loadAgenda', function () { return typeof loadAgenda !== 'undefined' ? loadAgenda : undefined; }, function (v) { loadAgenda = v; });
  def('loadChecklist', function () { return typeof loadChecklist !== 'undefined' ? loadChecklist : undefined; }, function (v) { loadChecklist = v; });
  def('loadEquipamentos', function () { return typeof loadEquipamentos !== 'undefined' ? loadEquipamentos : undefined; }, function (v) { loadEquipamentos = v; });
  def('onClienteChange', function () { return typeof onClienteChange !== 'undefined' ? onClienteChange : undefined; }, function (v) { onClienteChange = v; });
  def('openChecklistItemModal', function () { return typeof openChecklistItemModal !== 'undefined' ? openChecklistItemModal : undefined; }, function (v) { openChecklistItemModal = v; });
  def('openEquipModal', function () { return typeof openEquipModal !== 'undefined' ? openEquipModal : undefined; }, function (v) { openEquipModal = v; });
  def('openExecModal', function () { return typeof openExecModal !== 'undefined' ? openExecModal : undefined; }, function (v) { openExecModal = v; });
  def('reagendar', function () { return typeof reagendar !== 'undefined' ? reagendar : undefined; }, function (v) { reagendar = v; });
  def('saveChecklistItem', function () { return typeof saveChecklistItem !== 'undefined' ? saveChecklistItem : undefined; }, function (v) { saveChecklistItem = v; });
  def('saveConfigs', function () { return typeof saveConfigs !== 'undefined' ? saveConfigs : undefined; }, function (v) { saveConfigs = v; });
  def('saveEquipamento', function () { return typeof saveEquipamento !== 'undefined' ? saveEquipamento : undefined; }, function (v) { saveEquipamento = v; });
  def('setClResult', function () { return typeof setClResult !== 'undefined' ? setClResult : undefined; }, function (v) { setClResult = v; });
  def('switchTab', function () { return typeof switchTab !== 'undefined' ? switchTab : undefined; }, function (v) { switchTab = v; });
  def('viewEquip', function () { return typeof viewEquip !== 'undefined' ? viewEquip : undefined; }, function (v) { viewEquip = v; });
})();
/* ── fim do bloco gerado ── */

// ─── State ───
let currentTab = 'equipamentos';
let equipPage = 0;
let clientesCache = [];

// ─── Init ───
document.addEventListener('DOMContentLoaded', () => {
  loadKpis();
  loadClientesForFilter();
  loadEquipamentos();
  loadAgenda();
  loadChecklist();
  loadConfigs();
  loadRelClientes();
  setInterval(loadKpis, 60000);
  document.getElementById('lastRefresh').textContent = 'Atualizado: ' + new Date().toLocaleTimeString('pt-BR');
});

// ─── Tab switching ───
function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  document.querySelector(`.tab-btn[data-on-click="switchTab('${tab}')"]`).classList.add('active');
  document.getElementById('tab-' + tab).classList.add('active');
}

// ─── API helpers ───
async function api(url, opts = {}) {
  return Http.requisitar(opts.method || 'GET', url, opts.body);
}

// ─── KPIs ───
async function loadKpis() {
  try {
    const d = await api('/api/pmoc/kpis');
    const k = d.data;
    document.getElementById('kpiTotal').textContent = k.totalEquipamentos;
    document.getElementById('kpiPmoc').textContent = k.precisaPmoc;
    document.getElementById('kpiPendentes').textContent = k.pendentes;
    document.getElementById('kpiUpcoming').textContent = k.upcoming;
    document.getElementById('kpiVencidas').textContent = k.vencidas;
    document.getElementById('kpiEmDia').textContent = k.emDia;

    const alertBanner = document.getElementById('alertBanner');
    if (k.vencidas > 0) {
      alertBanner.className = 'alert-banner danger';
      alertBanner.style.display = 'flex';
      document.getElementById('alertText').textContent = `⚠️ ${k.vencidas} manutenção(ões) PMOC vencida(s)! A norma ABNT NBR 16020 exige conformidade.`;
    } else if (k.upcoming > 0) {
      alertBanner.className = 'alert-banner warning';
      alertBanner.style.display = 'flex';
      document.getElementById('alertText').textContent = `📅 ${k.upcoming} manutenção(ões) nos próximos ${k.diasAlerta} dias.`;
    } else {
      alertBanner.style.display = 'none';
    }

    document.getElementById('lastRefresh').textContent = 'Atualizado: ' + new Date().toLocaleTimeString('pt-BR');
  } catch(e) { console.error('KPIs error:', e); }
}

// ─── Clientes (shared) ───
async function loadClientesForFilter() {
  try {
    const d = await api('/api/clientes');
    clientesCache = d.data || [];
    const opts = '<option value="">Todos os clientes</option>' + clientesCache.map(c => `<option value="${c.id}">${escHtml(c.nome)}</option>`).join('');
    document.getElementById('filterCliente').innerHTML = opts;
    document.getElementById('filterAgendaCliente').innerHTML = opts.replace('Todos os clientes', 'Todos clientes');

    const eqOpts = '<option value="">Selecione…</option>' + clientesCache.map(c => `<option value="${c.id}">${escHtml(c.nome)}</option>`).join('');
    document.getElementById('eqCliente').innerHTML = eqOpts;
  } catch(e) { console.error('loadClientes error:', e); }
}

function loadRelClientes() {
  const el = document.getElementById('relCliente');
  if (!el) return;
  el.innerHTML = '<option value="">Selecione o cliente…</option>' + clientesCache.map(c => `<option value="${c.id}">${escHtml(c.nome)}</option>`).join('');
}

// ─── Equipamentos ───
async function loadEquipamentos() {
  const search = document.getElementById('searchEquip')?.value || '';
  const clienteId = document.getElementById('filterCliente')?.value || '';
  const pmocFilter = document.getElementById('filterPmoc')?.value || '';

  try {
    const params = new URLSearchParams({ page: equipPage, size: 20 });
    if (clienteId) params.set('clienteId', clienteId);
    const d = await api(`/api/pmoc/equipamentos?${params}`);

    let rows = d.data || [];
    if (pmocFilter === 'sim') rows = rows.filter(r => r.potencia_btu >= 75000);
    if (pmocFilter === 'nao') rows = rows.filter(r => r.potencia_btu < 75000);
    if (search) {
      const q = search.toLowerCase();
      rows = rows.filter(r =>
        (r.local_instalacao || '').toLowerCase().includes(q) ||
        (r.marca || '').toLowerCase().includes(q) ||
        (r.modelo || '').toLowerCase().includes(q) ||
        (r.cliente_nome || '').toLowerCase().includes(q)
      );
    }

    renderEquipamentos(rows);
  } catch(e) {
    document.getElementById('tblEquipamentosBody').innerHTML = `<tr><td colspan="9" class="empty-state"><div class="icon">⚠️</div><p>Erro ao carregar: ${escHtml(e.message)}</p></td></tr>`;
  }
}

function renderEquipamentos(rows) {
  const tbody = document.getElementById('tblEquipamentosBody');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty-state"><div class="icon">❄️</div><p>Nenhum equipamento encontrado.</p></td></tr>';
    return;
  }
  tbody.innerHTML = rows.map(eq => {
    const btus = eq.potencia_btu ? Number(eq.potencia_btu).toLocaleString('pt-BR') : '–';
    const pmocOk = eq.potencia_btu >= 75000;
    const nextDate = eq.proxima_manut ? fmtDate(eq.proxima_manut) : '–';
    const statusEq = eq.status_equipamento || 'Ativo';
    const statusBadge = statusEq === 'Ativo' ? '<span class="badge bg-green">Ativo</span>'
      : statusEq === 'Inativo' ? '<span class="badge bg-gray">Inativo</span>'
      : `<span class="badge bg-blue">${escHtml(statusEq)}</span>`;

    return `<tr>
      <td><div style="font-weight:600">${escHtml(eq.local_instalacao || '–')}</div><div style="font-size:.72rem;color:var(--text-muted)">${escHtml(eq.cliente_nome || '')}</div></td>
      <td><div>${escHtml(eq.marca || '–')}</div><div style="font-size:.72rem;color:var(--text-secondary)">${escHtml(eq.modelo || '')}</div></td>
      <td><span style="font-size:.78rem;color:var(--text-secondary)">${escHtml(eq.numero_serie || '–')}</span></td>
      <td><div>${btus} <span style="font-size:.7rem;color:var(--text-muted)">BTU</span></div>${eq.potencia_kw ? `<div style="font-size:.7rem;color:var(--text-muted)">${Number(eq.potencia_kw).toFixed(2)} kW</div>` : ''}</td>
      <td><span class="badge bg-gray">${escHtml(eq.tipo_equipamento || 'Split')}</span></td>
      <td><span class="btuflag ${pmocOk ? 'yes' : 'no'}">${pmocOk ? '🔴 Sim' : 'Não'}</span></td>
      <td><span style="font-size:.78rem">${nextDate}</span></td>
      <td>${statusBadge}</td>
      <td class="actions">
        <button class="btn-sm" data-on-click="viewEquip('${eq.id}')" title="Ver detalhe">🔍</button>
        <button class="btn-sm" data-on-click="window.open('equipamento-historico.html?id=${eq.id}', '_blank')" title="Histórico completo">📅</button>
        <button class="btn-sm" data-on-click="editEquip('${eq.id}')" title="Editar">✏️</button>
        ${pmocOk && eq.manut_pendentes > 0 ? `<button class="btn-sm success" data-on-click="openExecModal('${eq.id}')" title="Executar PMOC">▶️</button>` : ''}
        <button class="btn-sm danger" data-on-click="deleteEquip('${eq.id}')" title="Excluir">🗑️</button>
      </td>
    </tr>`;
  }).join('');
}

// ─── Equip CRUD ───
async function openEquipModal(id = null) {
  document.getElementById('eqId').value = '';
  document.getElementById('eqCliente').value = '';
  document.getElementById('eqContrato').innerHTML = '<option value="">Nenhum</option>';
  document.getElementById('eqMarca').value = '';
  document.getElementById('eqModelo').value = '';
  document.getElementById('eqSerie').value = '';
  document.getElementById('eqTipo').value = 'Split';
  document.getElementById('eqBtu').value = '';
  document.getElementById('eqKw').value = '';
  document.getElementById('eqLocal').value = '';
  document.getElementById('eqRegime').value = 'HVAC';
  document.getElementById('eqRefrigerante').value = '';
  document.getElementById('eqDataInst').value = '';
  document.getElementById('eqObs').value = '';
  document.getElementById('eqBtuHint').textContent = '';
  document.getElementById('modalEquipTitle').textContent = 'Novo Equipamento';
  document.getElementById('btnSaveEquip').textContent = 'Salvar Equipamento';
  openModal('modalEquip');
}

async function editEquip(id) {
  try {
    const d = await api(`/api/pmoc/equipamentos/${id}`);
    const eq = d.data;
    document.getElementById('eqId').value = eq.id;
    document.getElementById('eqCliente').value = eq.cliente_id || '';
    document.getElementById('eqMarca').value = eq.marca || '';
    document.getElementById('eqModelo').value = eq.modelo || '';
    document.getElementById('eqSerie').value = eq.numero_serie || '';
    document.getElementById('eqTipo').value = eq.tipo_equipamento || 'Split';
    document.getElementById('eqBtu').value = eq.potencia_btu || '';
    document.getElementById('eqKw').value = eq.potencia_kw || '';
    document.getElementById('eqLocal').value = eq.local_instalacao || '';
    document.getElementById('eqRegime').value = eq.regime_servico || 'HVAC';
    document.getElementById('eqRefrigerante').value = eq.refrigerante || '';
    document.getElementById('eqDataInst').value = eq.data_instalacao ? eq.data_instalacao.split('T')[0] : '';
    document.getElementById('eqObs').value = eq.observacoes || '';
    document.getElementById('eqBtuHint').textContent = eq.potencia_btu >= 75000 ? '🔴 PMOC obrigatório (≥ 75.000 BTU)' : '';
    document.getElementById('modalEquipTitle').textContent = 'Editar Equipamento';
    document.getElementById('btnSaveEquip').textContent = 'Salvar Alterações';
    openModal('modalEquip');
  } catch(e) { toast('error', 'Erro: ' + e.message); }
}

async function saveEquipamento() {
  const clienteId = document.getElementById('eqCliente').value;
  const potenciaBtu = parseFloat(document.getElementById('eqBtu').value);
  const local = document.getElementById('eqLocal').value.trim();
  if (!clienteId || !potenciaBtu || !local) { toast('error', 'Preencha cliente, potência e local.'); return; }

  const body = {
    clienteId, potenciaBtu,
    localInstalacao: local,
    marca: document.getElementById('eqMarca').value.trim(),
    modelo: document.getElementById('eqModelo').value.trim(),
    numeroSerie: document.getElementById('eqSerie').value.trim(),
    tipoEquipamento: document.getElementById('eqTipo').value,
    potenciaKw: parseFloat(document.getElementById('eqKw').value) || null,
    refrigerante: document.getElementById('eqRefrigerante').value.trim(),
    regimeServico: document.getElementById('eqRegime').value,
    dataInstalacao: document.getElementById('eqDataInst').value || null,
    observacoes: document.getElementById('eqObs').value.trim()
  };

  const id = document.getElementById('eqId').value;
  const btn = document.getElementById('btnSaveEquip');
  btn.disabled = true; btn.textContent = 'Salvando…';

  try {
    if (id) {
      await api(`/api/pmoc/equipamentos/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      toast('success', 'Equipamento atualizado!');
    } else {
      await api('/api/pmoc/equipamentos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      toast('success', 'Equipamento criado!' + (potenciaBtu >= 75000 ? ' Agenda PMOC gerada automaticamente.' : ''));
    }
    closeModal('modalEquip');
    loadKpis();
    loadEquipamentos();
  } catch(e) { toast('error', e.message); }
  finally { btn.disabled = false; btn.textContent = id ? 'Salvar Alterações' : 'Salvar Equipamento'; }
}

async function deleteEquip(id) {
  if (!confirm('Excluir este equipamento e toda a sua agenda PMOC?')) return;
  try {
    await api(`/api/pmoc/equipamentos/${id}`, { method: 'DELETE' });
    toast('success', 'Equipamento excluído.');
    loadKpis();
    loadEquipamentos();
  } catch(e) { toast('error', e.message); }
}

async function viewEquip(id) {
  try {
    const d = await api(`/api/pmoc/equipamentos/${id}`);
    const eq = d.data;
    const agenda = eq.agenda_pmoc || [];

    let agendaHtml = agenda.length
      ? agenda.map(m => {
          const dias = Math.round((new Date(m.proxima_data) - new Date()) / 86400000);
          const overdue = dias < 0;
          return `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border);font-size:.82rem">
            <span><span class="badge ${m.status === 'Concluida' ? 'bg-green' : 'bg-orange'}">${m.tipo_manutencao}</span></span>
            <span>${fmtDate(m.proxima_data)}</span>
            <span style="color:${overdue ? 'var(--red)' : 'var(--green)'}">${overdue ? `${Math.abs(dias)}d atrasado` : `${dias}d`}</span>
          </div>`;
        }).join('')
      : '<div style="color:var(--text-muted);font-size:.82rem">Sem agenda PMOC (potência &lt; 75k BTU)</div>';

    alert(`🏢 ${eq.marca || ''} ${eq.modelo || ''}\n${eq.local_instalacao}\n${eq.potencia_btu ? Number(eq.potencia_btu).toLocaleString('pt-BR') + ' BTU' : ''}\n${eq.refrigerante ? ' | ' + eq.refrigerante : ''}\n\n📅 Agenda PMOC:\n${agenda.length ? '' : 'N/A'}`);
  } catch(e) { toast('error', e.message); }
}

function calcKw() {
  const btu = parseFloat(document.getElementById('eqBtu').value);
  const hint = document.getElementById('eqBtuHint');
  if (btu) {
    const kw = (btu / 3412.14).toFixed(2);
    document.getElementById('eqKw').value = kw;
    hint.textContent = btu >= 75000 ? `🔴 PMOC obrigatório — ${kw} kW` : `${kw} kW — PMOC não obrigatório`;
    hint.style.color = btu >= 75000 ? 'var(--red)' : 'var(--text-muted)';
  } else {
    hint.textContent = '';
  }
}

