/* Contratos: renovacoes, graficos de RMR, PDF do contrato e utilitarios (modal, toast). Parte 3 de 3; precisa ser a ultima (registra os ouvintes de clique no fim). */
// ─── Renovações ───
async function loadVencendo() {
  try {
    const d = await api('/api/contratos/vencendo');
    const rows = d.data || [];
    const tbody = document.getElementById('tblVencendo');
    if (!rows.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty-state"><div class="icon">🎉</div><p>Nenhum contrato vencendo nos próximos 60 dias.</p></td></tr>'; return; }
    tbody.innerHTML = rows.map(c => {
      const dias = c.dias_restantes;
      const color = dias < 0 ? 'var(--red)' : dias <= 7 ? 'var(--orange)' : 'var(--text-primary)';
      const renovBadge = c.renovacao_automatica ? '<span class="badge bg-green">🔄 Sim</span>' : '<span class="badge bg-gray">Não</span>';
      return `<tr>
        <td><div style="font-weight:600">${escHtml(c.titulo || '–')}</div><div style="font-size:.72rem;color:var(--text-muted)">${escHtml(c.cliente_nome || '–')}</div></td>
        <td>${escHtml(c.cliente_nome || '–')}</td>
        <td><strong style="color:var(--green)">${fmtCurrency(c.valor_mensal)}</strong></td>
        <td>${fmtDate(c.data_fim)}</td>
        <td><span style="font-weight:700;color:${color}">${dias < 0 ? 'Vencido há ' + Math.abs(dias) + 'd' : dias + 'd'}</span></td>
        <td>${renovBadge}</td>
        <td class="actions">
          <button class="btn-sm" data-on-click="editContrato('${c.id}')">✏️ Renovar</button>
        </td>
      </tr>`;
    }).join('');
  } catch(e) { document.getElementById('tblVencendo').innerHTML = `<tr><td colspan="7" class="empty-state"><div class="icon">⚠️</div><p>Erro: ${escHtml(e.message)}</p></td></tr>`; }
}

// ─── RMR Charts ───
async function loadRmrCharts() {
  if (!rmrData) await loadRmrKpis();
  try {
    const [porPlano, historico] = await Promise.all([
      api('/api/contratos/rmr/por-plano'),
      api('/api/contratos/rmr/historico')
    ]);

    // Por Plano chart
    const planos = porPlano.data || [];
    if (chartPlano) chartPlano.destroy();
    chartPlano = new Chart(document.getElementById('chartPorPlano'), {
      type: 'doughnut',
      data: {
        labels: planos.map(p => TIPOS[p.tipo_contrato]?.label || p.tipo_contrato),
        datasets: [{
          data: planos.map(p => p.mrr || 0),
          backgroundColor: ['#8B949E','#00AEEF','#8b5cf6','#22c55e','#f59e0b'],
          borderWidth: 0,
        }]
      },
      options: { responsive: true, plugins: { legend: { position: 'bottom', labels: { color: '#8B949E', padding: 16, font: { size: 12 } } }, tooltip: { callbacks: { label: ctx => ctx.label + ': R$ ' + ctx.parsed.toLocaleString('pt-BR') } } } }
    });

    // Movimentação chart
    const hist = historico.data || [];
    if (chartMov) chartMov.destroy();
    chartMov = new Chart(document.getElementById('chartMovimentacao'), {
      type: 'bar',
      data: {
        labels: hist.map(h => h.mes),
        datasets: [
          { label: 'Novos Contratos', data: hist.map(h => h.novos_contratos), backgroundColor: '#22c55e' },
          { label: 'MRR Novo', data: hist.map(h => h.mrr_novo), backgroundColor: '#00AEEF', yAxisID: 'y1' }
        ]
      },
      options: { responsive: true, plugins: { legend: { labels: { color: '#8B949E', font: { size: 12 } } } }, scales: { x: { ticks: { color: '#8B949E' }, grid: { color: 'rgba(255,255,255,0.05)' } }, y: { ticks: { color: '#8B949E' }, grid: { color: 'rgba(255,255,255,0.05)' } }, y1: { position: 'right', ticks: { color: '#00AEEF' }, grid: { display: false } } } }
    });

    // Update summary stats
    const mrr = rmrData?.mrr || 0;
    document.getElementById('rmrMrr').textContent = fmtCurrency(mrr);
    document.getElementById('rmrArr').textContent = fmtCurrency(mrr * 12);
    document.getElementById('rmrNovo').textContent = fmtCurrency(rmrData?.novoMes || 0);
    document.getElementById('rmrChurn').textContent = fmtCurrency(rmrData?.churnedMes || 0);
    document.getElementById('rmrNrr').textContent = (rmrData?.nrr || 100) + '%';
    const ticket = planos.length ? (mrr / planos.reduce((s, p) => s + p.quantidade, 0)).toFixed(2) : '–';
    document.getElementById('rmrTicket').textContent = 'R$ ' + (typeof ticket === 'number' ? ticket.toLocaleString('pt-BR') : ticket);

    // Por plano table
    const totalMrr = planos.reduce((s, p) => s + (p.mrr || 0), 0);
    document.getElementById('tblPorPlano').innerHTML = planos.map(p => {
      const pct = totalMrr > 0 ? ((p.mrr / totalMrr) * 100).toFixed(1) : '0';
      return `<tr>
        <td><span class="badge bg-blue">${TIPOS[p.tipo_contrato]?.label || p.tipo_contrato}</span></td>
        <td>${p.quantidade}</td>
        <td><strong style="color:var(--green)">${fmtCurrency(p.mrr)}</strong></td>
        <td>${fmtCurrency(p.ticket_medio)}</td>
        <td><div style="display:flex;align-items:center;gap:8px"><div style="flex:1;height:5px;background:var(--border);border-radius:3px"><div style="height:100%;width:${pct}%;background:var(--blue);border-radius:3px"></div></div><span style="font-size:.78rem;color:var(--text-muted)">${pct}%</span></div></td>
      </tr>`;
    }).join('');
  } catch(e) { console.error('Charts error:', e); }
}

// ─── Helpers ───
function toggleRenovacao() {
  const el = document.getElementById('toggleRenovacao');
  const val = document.getElementById('ctRenovacaoAuto');
  const isOn = el.classList.toggle('on');
  val.value = isOn ? '1' : '0';
}

function onTipoChange() {
  const tipo = document.getElementById('ctTipo').value;
  const cfg = TIPOS[tipo] || {};
  if (!document.getElementById('ctSlaResposta').value)
    document.getElementById('ctSlaResposta').value = cfg.slaResposta || 24;
  if (!document.getElementById('ctSlaResolucao').value)
    document.getElementById('ctSlaResolucao').value = cfg.slaResolucao || 72;
}

function calcAnual() {
  const v = parseFloat(document.getElementById('ctValor').value);
  document.getElementById('ctValorAnual').value = v ? (v * 12).toFixed(2) : '';
}

// PDF do contrato (modelo do tipo + clausulas do catalogo). Abre em outra aba.
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-pdf]');
  if (!b) return;
  ev.preventDefault();
  const aba = window.open('', '_blank');
  try {
    await ensureLoggedIn();
    const rota = '/api/contratos/' + encodeURIComponent(b.dataset.pdf) + '/pdf';
    let arq;
    try {
      arq = await Http.baixar(rota, opcoesDaChamada());
    } catch (e) {
      if (!(e && e.status === 401 && (await refreshAccessToken()))) throw traduzirErro(e);
      arq = await Http.baixar(rota, opcoesDaChamada());
    }
    const faltando = arq.cabecalho('X-Campos-Sem-Valor');
    const url = URL.createObjectURL(arq.blob);
    if (aba) aba.location.href = url; else window.open(url, '_blank');
    if (faltando) toast('error', 'Campos sem valor no contrato: ' + faltando.replace(/,/g, ', '));
  } catch (e) {
    if (aba) aba.close();
    toast('error', 'Não foi possível gerar o PDF: ' + e.message);
  }
});

function escHtml(s) { return s ? String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;') : ''; }
function fmtCurrency(v) { return 'R$ ' + (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtDate(d) { if (!d) return '–'; try { return new Date(d).toLocaleDateString('pt-BR'); } catch { return '–'; } }
function openModal(id) {
  const el = document.getElementById(id);
  if (!el) { console.error('Modal não encontrado:', id); return; }
  el.classList.remove('hidden');
  el.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}
function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('hidden');
  el.style.display = '';
  document.body.style.overflow = '';
}
function toast(type, msg) { const t = document.getElementById('toast'); t.className = 'toast ' + type; document.getElementById('toastMsg').textContent = msg; t.classList.remove('hidden'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.add('hidden'), 4000); }
document.querySelectorAll('.modal-overlay').forEach(el => el.addEventListener('click', e => { if (e.target === el) el.classList.add('hidden'); }));
document.getElementById('hamburger')?.addEventListener('click', () => document.getElementById('sidebar')?.classList.toggle('collapsed'));
