/* BI: graficos (Chart.js), tabela mensal, mix de equipamentos e utilitarios. Parte 3 de 3; precisa ser a ultima. */
function renderReceitaChart(data) {
  const ctx = document.getElementById('chartReceita');
  if (chartReceita) chartReceita.destroy();
  chartReceita = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: data.map(d => d.mes),
      datasets: [
        { label: 'Receita Paga', data: data.map(d => d.receita), backgroundColor: '#22c55e', borderRadius: 4 },
        { label: 'Vencido', data: data.map(d => d.vencido), backgroundColor: '#ef4444', borderRadius: 4 }
      ]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { labels: { color: '#8B949E', font: { size: 12 } } },
        tooltip: { callbacks: { label: ctx => ctx.dataset.label + ': R$ ' + (ctx.parsed.y || 0).toLocaleString('pt-BR') } }
      },
      scales: {
        x: { ticks: { color: '#8B949E', font: { size: 11 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: {
          ticks: { color: '#8B949E', font: { size: 11 }, callback: v => 'R$ ' + (v/1000).toFixed(0) + 'k' },
          grid: { color: 'rgba(255,255,255,0.04)' }
        }
      }
    }
  });
}

function renderTicketsChart(data) {
  const ctx = document.getElementById('chartTickets');
  if (chartTickets) chartTickets.destroy();
  chartTickets = new Chart(ctx, {
    type: 'line',
    data: {
      labels: data.map(d => d.mes),
      datasets: [
        { label: 'Criados', data: data.map(d => d.criados), borderColor: '#00AEEF', backgroundColor: 'rgba(0,174,239,.1)', fill: true, tension: .4 },
        { label: 'Resolvidos', data: data.map(d => d.resolvidos), borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,.1)', fill: true, tension: .4 }
      ]
    },
    options: {
      responsive: true,
      plugins: { legend: { labels: { color: '#8B949E', font: { size: 12 } } } },
      scales: {
        x: { ticks: { color: '#8B949E', font: { size: 11 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { ticks: { color: '#8B949E', font: { size: 11 } }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    }
  });
}

function renderCobrancaDonut(c) {
  const ctx = document.getElementById('chartCobranca');
  if (chartCobranca) chartCobranca.destroy();
  chartCobranca = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Recebido', 'Vencido', 'Pendente'],
      datasets: [{
        data: [c.totalRecebido || 0, c.totalVencido || 0, c.totalPendente || 0],
        backgroundColor: ['#22c55e', '#ef4444', '#f59e0b'],
        borderWidth: 0,
      }]
    },
    options: {
      responsive: true,
      cutout: '65%',
      plugins: {
        legend: { position: 'bottom', labels: { color: '#8B949E', padding: 14, font: { size: 12 } } },
        tooltip: { callbacks: { label: ctx => ctx.label + ': R$ ' + (ctx.parsed || 0).toLocaleString('pt-BR') } }
      }
    }
  });
}

function renderTicketStatusDonut(t) {
  const ctx = document.getElementById('chartTicketStatus');
  if (chartTicketStatus) chartTicketStatus.destroy();
  chartTicketStatus = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Em Aberto', 'Fechados'],
      datasets: [{
        data: [t.emAberto || 0, t.fechados || 0],
        backgroundColor: ['#f59e0b', '#22c55e'],
        borderWidth: 0,
      }]
    },
    options: {
      responsive: true,
      cutout: '65%',
      plugins: {
        legend: { position: 'bottom', labels: { color: '#8B949E', padding: 14, font: { size: 12 } } }
      }
    }
  });
}

function renderMonthlyTable(data) {
  const tbody = document.getElementById('tblMonthly');
  tbody.innerHTML = data.length ? data.map(d => {
    const taxa = d.qtd > 0 ? Math.round((d.receita / (d.receita + d.vencido || 1)) * 100) : 0;
    const cor = taxa >= 80 ? 'var(--green)' : taxa >= 50 ? 'var(--orange)' : 'var(--red)';
    return `<tr>
      <td><strong>${d.mes}</strong></td>
      <td>${d.qtd}</td>
      <td><strong style="color:var(--green)">${fmtCurrency(d.receita)}</strong></td>
      <td><span style="color:${d.vencido > 0 ? 'var(--red)' : 'var(--text-muted)'}">${fmtCurrency(d.vencido)}</span></td>
      <td><div style="display:flex;align-items:center;gap:8px"><div style="flex:1;height:5px;background:var(--bg-base);border-radius:3px"><div style="height:100%;width:${taxa}%;background:${cor};border-radius:3px"></div></div><span style="font-size:.78rem;color:${cor}">${taxa}%</span></div></td>
    </tr>`;
  }).join('') : '<tr><td colspan="5" style="text-align:center;padding:32px;color:var(--text-secondary)"><span style="opacity:.5">Nenhum dado disponível.</span></td></tr>';
}

function fmtCurrency(v) { return 'R$ ' + (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function renderCotacoesChart(data) {
  const ctx = document.getElementById('chartCotacoes');
  if (!ctx) return;
  if (chartCotacoes) chartCotacoes.destroy();
  chartCotacoes = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: data.map(d => d.mes),
      datasets: [
        { label: 'Criadas', data: data.map(d => d.criadas), backgroundColor: '#00AEEF', borderRadius: 4 },
        { label: 'Convertidas', data: data.map(d => d.convertidas), backgroundColor: '#22c55e', borderRadius: 4 }
      ]
    },
    options: {
      responsive: true,
      plugins: { legend: { labels: { color: '#8B949E', font: { size: 12 } } } },
      scales: {
        x: { ticks: { color: '#8B949E', font: { size: 11 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { ticks: { color: '#8B949E', font: { size: 11 } }, grid: { color: 'rgba(255,255,255,0.04)' }, beginAtZero: true }
      }
    }
  });
}

function renderLeadsOrigemChart(origens) {
  const ctx = document.getElementById('chartLeadsOrigem');
  if (!ctx) return;
  if (chartLeadsOrigem) chartLeadsOrigem.destroy();
  const colors = ['#00AEEF', '#22c55e', '#8b5cf6', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#6b7280'];
  chartLeadsOrigem = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: origens.map(o => o.origem || 'outros'),
      datasets: [
        { label: 'Total', data: origens.map(o => o.total), backgroundColor: '#00AEEF', borderRadius: 4 },
        { label: 'Convertidos', data: origens.map(o => o.convertidos), backgroundColor: '#22c55e', borderRadius: 4 }
      ]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      plugins: { legend: { labels: { color: '#8B949E', font: { size: 12 } } } },
      scales: {
        x: { ticks: { color: '#8B949E', font: { size: 11 } }, grid: { color: 'rgba(255,255,255,0.04)' }, beginAtZero: true },
        y: { ticks: { color: '#8B949E', font: { size: 11 } }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    }
  });
}

function renderMixEquipamentos(items) {
  const tbody = document.getElementById('tblMixEquip');
  const valorTotal = items.reduce((s, i) => s + (i.valor_total || 0), 0);
  tbody.innerHTML = items.length ? items.map((i, idx) => {
    const pct = valorTotal > 0 ? ((i.valor_total / valorTotal) * 100).toFixed(1) : 0;
    const color = idx === 0 ? 'var(--green)' : idx < 3 ? 'var(--blue)' : 'var(--text-secondary)';
    return `<tr>
      <td><code style="background:var(--bg-surface);padding:2px 6px;border-radius:4px;font-size:.78rem">${esc(i.sku)}</code></td>
      <td>${esc(i.descricao)}</td>
      <td><strong>${i.vezes_cotado}x</strong></td>
      <td>${i.qtd_total || 0}</td>
      <td><strong style="color:var(--green)">${fmtCurrency(i.valor_total)}</strong></td>
      <td><div style="display:flex;align-items:center;gap:8px"><div style="flex:1;height:5px;background:var(--bg-base);border-radius:3px"><div style="height:100%;width:${pct}%;background:${color};border-radius:3px"></div></div><span style="font-size:.78rem;color:${color}">${pct}%</span></div></td>
    </tr>`;
  }).join('') : '<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text-secondary)"><span style="opacity:.5">Nenhuma cotação com equipamento registrada.</span></td></tr>';
}

function esc(s) { return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
