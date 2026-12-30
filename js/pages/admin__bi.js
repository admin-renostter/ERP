/* Extraido de admin/bi.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('closeDrillModal', function () { return typeof closeDrillModal !== 'undefined' ? closeDrillModal : undefined; }, function (v) { closeDrillModal = v; });
  def('exportDrillCSV', function () { return typeof exportDrillCSV !== 'undefined' ? exportDrillCSV : undefined; }, function (v) { exportDrillCSV = v; });
  def('loadAll', function () { return typeof loadAll !== 'undefined' ? loadAll : undefined; }, function (v) { loadAll = v; });
  def('setPeriod', function () { return typeof setPeriod !== 'undefined' ? setPeriod : undefined; }, function (v) { setPeriod = v; });
})();
/* ── fim do bloco gerado ── */

const BASE = '/api';
let currentPeriod = '12m';
let chartReceita, chartTickets, chartCobranca, chartTicketStatus, chartCotacoes, chartLeadsOrigem;

document.addEventListener('DOMContentLoaded', () => { initSidebar(); loadAll(); setupDrillClickHandlers(); loadAnomalies(); loadCohort(); setInterval(() => { loadAll(); loadAnomalies(); }, 300000); });

function setPeriod(p) {
  currentPeriod = p;
  document.querySelectorAll('.period-btn').forEach(b => b.classList.toggle('active', b.dataset.p === p));
  loadAll();
}

function initSidebar() {
  const hamburger = document.getElementById('hamburger');
  const sidebar = document.getElementById('sidebar');
  hamburger?.addEventListener('click', () => sidebar?.classList.toggle('collapsed'));
  // Active nav
  const path = location.pathname.split('/').pop();
  document.querySelectorAll('.nav-item[href]').forEach(a => { if (a.getAttribute('href').includes(path)) a.classList.add('active'); });
}

async function api(path) {
  const j = await Http.get(BASE + path);
  return j.data;
}

// ════════════════════════════════════════════════════════════════
// Sprint 14.8 — Drill-down, Export, Cohort, Anomalias
// ════════════════════════════════════════════════════════════════

let currentDrillMetric = null;
let currentDrillStatus = null;

function setupDrillClickHandlers() {
  document.querySelectorAll('[data-metric]').forEach(el => {
    el.addEventListener('click', () => {
      const metric = el.getAttribute('data-metric');
      const status = el.getAttribute('data-status') || null;
      openDrillModal(metric, status);
    });
  });
}

async function openDrillModal(metric, status) {
  currentDrillMetric = metric;
  currentDrillStatus = status;
  document.getElementById('drillTitle').textContent = `Drill-down: ${metric}${status ? ' (' + status + ')' : ''}`;
  document.getElementById('drillContent').innerHTML = '<div class="skeleton" style="height:200px"></div>';
  document.getElementById('drillModal').style.display = 'flex';
  try {
    let qs = `?period=${currentPeriod}&limit=100`;
    if (status) qs += `&status=${status}`;
    const data = await api(`/bi/drill/${metric}${qs}`);
    renderDrillTable(data);
  } catch (e) {
    document.getElementById('drillContent').innerHTML = `<div class="empty">Erro: ${esc(e.message)}</div>`;
  }
}

function closeDrillModal() {
  document.getElementById('drillModal').style.display = 'none';
}

function renderDrillTable(data) {
  if (!data.data || data.data.length === 0) {
    document.getElementById('drillContent').innerHTML = '<div class="empty">Nenhum registro encontrado para o período.</div>';
    return;
  }
  const headers = Object.keys(data.data[0]);
  let html = `<div style="margin-bottom:12px;color:var(--text-secondary);font-size:.85rem">Total: <strong style="color:var(--blue)">${data.total}</strong> registros (limit: ${data.limit})</div>`;
  html += '<div class="tbl-wrap"><table class="data-table"><thead><tr>';
  headers.forEach(h => { html += `<th>${esc(h)}</th>`; });
  html += '</tr></thead><tbody>';
  data.data.forEach(row => {
    html += '<tr>';
    headers.forEach(h => {
      const v = row[h];
      const s = v == null ? '' : String(v).substring(0, 80);
      html += `<td style="font-size:.78rem">${esc(s)}</td>`;
    });
    html += '</tr>';
  });
  html += '</tbody></table></div>';
  document.getElementById('drillContent').innerHTML = html;
}

function exportDrillCSV() {
  if (!currentDrillMetric) return;
  const qs = `?period=${currentPeriod}&limit=10000`;
  Http.baixar(`${BASE}/bi/export/${currentDrillMetric}${qs}`)
    .then(r => r.blob)
    .then(blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `renostter_${currentDrillMetric}_${new Date().toISOString().substring(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }).catch(e => console.error('Exportar CSV do BI:', e.message));
}

async function loadAnomalies() {
  const el = document.getElementById('anomaliesContent');
  const section = document.getElementById('anomaliesSection');
  try {
    const data = await api('/bi/anomalies');
    if (!data.anomalies || data.anomalies.length === 0) {
      section.style.display = 'none';
      return;
    }
    section.style.display = 'block';
    let html = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px">';
    data.anomalies.forEach(a => {
      const sevColor = a.severity === 'high' ? 'var(--red)' : a.severity === 'medium' ? 'var(--orange)' : 'var(--blue)';
      const arrow = a.direction === 'up' ? '▲' : '▼';
      html += `<div style="background:var(--bg-card);border:1px solid var(--border);border-left:3px solid ${sevColor};border-radius:8px;padding:12px">
        <div style="font-size:.7rem;color:var(--text-muted);text-transform:uppercase">${esc(a.metric)} · ${esc(a.mes)}</div>
        <div style="font-size:1.2rem;font-weight:700;margin:4px 0">${arrow} ${esc(a.name)}</div>
        <div style="font-size:.85rem;color:var(--text-secondary)">Atual: <strong style="color:var(--text-primary)">${a.valor_atual}</strong> · Média: ${a.media_historica}</div>
        <div style="font-size:.78rem;color:${sevColor};margin-top:4px">z-score: ${a.z_score} (${a.severity})</div>
      </div>`;
    });
    html += '</div>';
    el.innerHTML = html;
  } catch (e) {
    el.innerHTML = `<div class="empty">Erro: ${esc(e.message)}</div>`;
  }
}

async function loadCohort() {
  const el = document.getElementById('cohortContent');
  try {
    const data = await api('/bi/cohort?meses=6');
    if (!data.cohorts || data.cohorts.length === 0) {
      el.innerHTML = '<div class="empty">Sem dados de coorte ainda.</div>';
      return;
    }
    const summary = data.summary || {};
    let html = `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:16px">
      <div class="stat-card"><div class="label">Retenção M1</div><div class="value">${summary.retencao_media_m1 ?? '–'}${summary.retencao_media_m1 != null ? '%' : ''}</div></div>
      <div class="stat-card"><div class="label">Retenção M3</div><div class="value">${summary.retencao_media_m3 ?? '–'}${summary.retencao_media_m3 != null ? '%' : ''}</div></div>
      <div class="stat-card"><div class="label">Retenção M6</div><div class="value">${summary.retencao_media_m6 ?? '–'}${summary.retencao_media_m6 != null ? '%' : ''}</div></div>
    </div>`;
    html += '<div class="tbl-wrap"><table class="data-table"><thead><tr><th>Coorte</th><th>Clientes</th><th>M0</th><th>M1</th><th>M2</th><th>M3</th><th>M4</th><th>M5</th></tr></thead><tbody>';
    data.cohorts.forEach(c => {
      html += `<tr><td>${esc(c.mes)}</td><td>${c.total}</td>`;
      for (let i = 0; i < 6; i++) {
        const r = c.retencao[i];
        const pct = r == null ? '–' : r + '%';
        const color = r == null ? 'var(--text-muted)' : r >= 80 ? 'var(--green)' : r >= 50 ? 'var(--orange)' : 'var(--red)';
        html += `<td style="color:${color}">${pct}</td>`;
      }
      html += '</tr>';
    });
    html += '</tbody></table></div>';
    el.innerHTML = html;
  } catch (e) {
    el.innerHTML = `<div class="empty">Erro: ${esc(e.message)}</div>`;
  }
}

