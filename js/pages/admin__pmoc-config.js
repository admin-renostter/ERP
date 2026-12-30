/* PMOC: configuracoes, relatorio e utilitarios (modal, toast). Parte 3 de 3; precisa ser a ultima (registra os ouvintes de modal e do menu no fim). */
// ─── Configs ───
async function loadConfigs() {
  try {
    const d = await api('/api/pmoc/configs');
    const cfg = d.data || {};
    document.getElementById('cfgDiasAlerta').value = cfg['dias_alerta_vencimento'] || '30';
    document.getElementById('cfgResponsavel').value = cfg['nome_responsavel_tecnico'] || '';
    document.getElementById('cfgCrea').value = cfg['crea_responsavel'] || '';
    document.getElementById('cfgEmail').value = cfg['email_responsavel'] || '';
    document.getElementById('cfgEmpresa').value = cfg['nome_empresa'] || '';
    document.getElementById('cfgCnpj').value = cfg['cnpj_empresa'] || '';
  } catch(e) { console.error('Configs error:', e); }
}

async function saveConfigs() {
  const cfgMap = [
    ['dias_alerta_vencimento', 'cfgDiasAlerta'],
    ['nome_responsavel_tecnico', 'cfgResponsavel'],
    ['crea_responsavel', 'cfgCrea'],
    ['email_responsavel', 'cfgEmail'],
    ['nome_empresa', 'cfgEmpresa'],
    ['cnpj_empresa', 'cfgCnpj']
  ];
  try {
    for (const [nome, elId] of cfgMap) {
      await api('/api/pmoc/configs', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome, valor: document.getElementById(elId).value })
      });
    }
    toast('success', 'Configurações salvas!');
    loadKpis();
  } catch(e) { toast('error', e.message); }
}

// ─── Relatório ───
async function gerarRelatorio() {
  const clienteId = document.getElementById('relCliente').value;
  if (!clienteId) { toast('error', 'Selecione um cliente.'); return; }
  const clienteNome = document.getElementById('relCliente').selectedOptions[0]?.text || '';

  const btn = document.getElementById('btnRelatorio');
  btn.disabled = true; btn.textContent = 'Gerando…';

  try {
    const d = await api(`/api/pmoc/relatorio/${clienteId}`);
    const rel = d.data;
    renderRelatorioPreview(rel, clienteNome);
    toast('success', 'Relatório gerado!');
  } catch(e) { toast('error', 'Erro: ' + e.message); }
  finally { btn.disabled = false; btn.textContent = 'Gerar Relatório PMOC'; }
}

function renderRelatorioPreview(rel, clienteNome) {
  const el = document.getElementById('relatorioPreview');
  el.style.display = 'block';

  const hoje = new Date().toLocaleDateString('pt-BR');
  const eqs = rel.equipamentos || [];
  let totalItensOk = 0, totalItensNok = 0;

  const eqRows = eqs.map(({ equipamento, manutencoes }) => {
    const okCount = manutencoes.filter(m => m.resultado === 'OK').length;
    const nokCount = manutencoes.filter(m => m.resultado === 'NOK').length;
    totalItensOk += okCount; totalItensNok += nokCount;
    return `
      <tr>
        <td><strong>${escHtml(equipamento.marca)} ${escHtml(equipamento.modelo)}</strong><br><span style="font-size:.72rem;color:var(--text-muted)">${escHtml(equipamento.local_instalacao)}</span></td>
        <td>${equipamento.potencia_btu ? Number(equipamento.potencia_btu).toLocaleString('pt-BR') : '–'} BTU</td>
        <td>${manutencoes.length}</td>
        <td><span style="color:var(--green)">${okCount}</span></td>
        <td><span style="color:var(--red)">${nokCount}</span></td>
        <td><span class="badge bg-green">${nokCount === 0 ? 'Conforme' : 'Com ressalvas'}</span></td>
      </tr>`;
  }).join('');

  el.innerHTML = `
    <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:14px;padding:24px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:20px;flex-wrap:wrap;gap:12px">
        <div>
          <h2 style="font-size:1.1rem;font-weight:800;margin-bottom:4px">📋 Relatório PMOC — ${escHtml(clienteNome)}</h2>
          <p style="font-size:.78rem;color:var(--text-secondary)">Emitido em ${hoje} · Ref.: ABNT NBR 16020 · Responsável: ${escHtml(rel.responsavelTecnico || '–')} · CREA: ${escHtml(rel.crea || '–')}</p>
        </div>
        <button class="btn-sm primary" data-on-click="window.print()">🖨️ Imprimir / Salvar PDF</button>
      </div>
      <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr);margin-bottom:20px">
        <div class="kpi-card neutral"><div class="number">${eqs.length}</div><div class="label">Equipamentos</div></div>
        <div class="kpi-card green"><div class="number">${totalItensOk}</div><div class="label">Itens OK</div></div>
        <div class="kpi-card ${totalItensNok > 0 ? 'red' : 'green'}"><div class="number">${totalItensNok}</div><div class="label">Itens NOK</div></div>
      </div>
      ${eqRows ? `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Equipamento</th><th>Potência</th><th>Manutenções</th><th>✅ OK</th><th>❌ NOK</th><th>Status</th></tr></thead>
          <tbody>${eqRows}</tbody>
        </table>
      </div>` : '<p style="color:var(--text-muted)">Nenhum equipamento com PMOC obrigatório para este cliente.</p>'}
      <div style="margin-top:20px;padding:16px;background:var(--bg-base);border-radius:10px;font-size:.78rem;color:var(--text-secondary)">
        <strong>Declaração:</strong> O presente relatório atesta que as manutenções preventivas descritas foram executadas conforme o Plano de Manutenção, Operação e Controle previsto na norma ABNT NBR 16020. O responsável técnico declara, sob as penas da lei, que as informações aqui contidas são verídicas.
      </div>
    </div>`;
}

// ─── Utilities ───
function escHtml(s) {
  if (!s) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function fmtDate(d) {
  if (!d) return '–';
  const dt = new Date(d);
  return dt.toLocaleDateString('pt-BR');
}

function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

function toast(type, msg) {
  const t = document.getElementById('toast');
  t.className = 'toast ' + type;
  document.getElementById('toastMsg').textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 4000);
}

// Close modal on backdrop click
document.querySelectorAll('.modal-overlay').forEach(el => {
  el.addEventListener('click', e => { if (e.target === el) el.classList.add('hidden'); });
});

// Hamburger toggle
document.getElementById('hamburger')?.addEventListener('click', () => {
  document.getElementById('sidebar')?.classList.toggle('collapsed');
});
