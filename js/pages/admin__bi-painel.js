/* BI: carga do painel, KPIs, funil, estoque, top clientes, tecnicos e tabela de RMR. Parte 2 de 3; carregado depois de admin__bi.js, no mesmo escopo global. */
async function loadAll() {
  try {
    const d = await api('/bi/overview?period=' + currentPeriod);
    renderAll(d);
    const lu = document.getElementById('lastUpdated');
    lu.textContent = 'Atualizado: ' + new Date().toLocaleTimeString('pt-BR');
    lu.classList.remove('error');
  } catch(e) {
    console.error('BI load error:', e);
    const el = document.getElementById('lastUpdated');
    el.textContent = 'Erro ao carregar. Tente novamente.';
    el.classList.add('error');
  }
}

function renderAll(d) {
  // Labels com período dinâmico
  const periodLabel = { '7d':'7 dias', '30d':'30 dias', '90d':'90 dias', '12m':'12 meses' }[d.period] || '12 meses';
  document.getElementById('lblReceita').textContent = `Receita Recebida (${periodLabel})`;
  document.getElementById('lblCotacoes').textContent = `Pipeline Cotações (${periodLabel})`;
  document.getElementById('lblLeads').textContent = `Leads Captados (${periodLabel})`;

  // ── KPIs ──
  const c = d.cobrancas;
  document.getElementById('kpiReceita').textContent = fmtCurrency(c.totalRecebido);
  document.getElementById('kpiVencido').textContent = fmtCurrency(c.totalVencido);

  // Deltas (▲ verde / ▼ vermelho / = cinza)
  const deltas = d.deltas || {};
  const setDelta = (id, v) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (v == null || v === 0) { el.textContent = '–'; el.className = 'delta delta-neutral'; return; }
    const up = v > 0;
    el.textContent = (up ? '▲ +' : '▼ ') + v + '%';
    el.className = 'delta ' + (up ? 'delta-up' : 'delta-down');
  };
  setDelta('deltaReceita', deltas.receita);
  setDelta('deltaChamados', deltas.chamados);
  setDelta('deltaCotacoes', deltas.cotacoes);
  setDelta('deltaLeads', deltas.leads);

  const rmr = d.rmr || {};
  document.getElementById('kpiMr').textContent = fmtCurrency(rmr.mrr || 0);

  const pmoc = d.pmoc || {};
  document.getElementById('kpiPmocPct').textContent = (pmoc.taxaConformidade || 0) + '%';

  const tickets = d.tickets || {};
  document.getElementById('kpiSla').textContent = (tickets.taxaResolucao || 0) + '%';
  document.getElementById('kpiContratos').textContent = rmr.contratosAtivos || 0;

  // PMOC details
  document.getElementById('pmocTotal').textContent = pmoc.total || 0;
  document.getElementById('pmocConcluidas').textContent = pmoc.concluidas || 0;
  document.getElementById('pmocVencidas').textContent = pmoc.vencidas || 0;
  document.getElementById('pmocPendentes').textContent = pmoc.pendentes || 0;

  // PMOC progress bar
  const pct = pmoc.total > 0 ? Math.round((pmoc.concluidas / pmoc.total) * 100) : 100;
  const color = pct >= 80 ? 'var(--green)' : pct >= 50 ? 'var(--orange)' : 'var(--red)';
  document.getElementById('pmocBar').innerHTML = `
    <div style="padding:12px 16px">
      <div style="display:flex;justify-content:space-between;font-size:.8rem;margin-bottom:6px">
        <span style="color:var(--text-secondary)">Conformidade Geral</span>
        <span style="font-weight:700;color:${color}">${pct}%</span>
      </div>
      <div class="progress-bar"><div class="progress-fill" style="width:${pct}%;background:${color}"></div></div>
    </div>`;

  // ── Charts ──
  renderReceitaChart(d.monthlyRevenue || []);
  renderCotacoesChart(d.cotacoesTrend || []);
  renderTicketsChart(d.ticketsTrend || []);
  renderCobrancaDonut(c);
  renderTicketStatusDonut(tickets);
  renderLeadsOrigemChart(d.leadsPorOrigem || []);

  // ── KPIs ROW 2 — Cotações / Leads / Estoque ──
  const cot = d.cotacoes || {};
  const leads = d.leads || {};
  const est = d.estoque || {};
  document.getElementById('kpiCotacoesValor').textContent = fmtCurrency(cot.valorTotal || 0);
  document.getElementById('kpiTicketMedioCot').textContent = fmtCurrency(cot.ticketMedio || 0);
  document.getElementById('kpiTaxaConvCot').textContent = (cot.taxaConversao || 0) + '%';
  document.getElementById('kpiLeads').textContent = leads.total || 0;
  document.getElementById('kpiLeadsScore').textContent = (leads.scoreMedio || 0) + ' pts';
  document.getElementById('kpiEstoque').textContent = fmtCurrency(est.valorVenda || 0);

  // ── Funil de Vendas ──
  document.getElementById('funilLeads').textContent = leads.total || 0;
  document.getElementById('funilQualificados').textContent = leads.qualificados || 0;
  document.getElementById('funilCotacoes').textContent = cot.total || 0;
  document.getElementById('funilAprovadas').textContent = (cot.aprovadas || 0) + (cot.convertidas || 0);
  document.getElementById('funilReceita').textContent = fmtCurrency(cot.valorTotal || 0);

  // ── Estoque detalhado ──
  document.getElementById('estItens').textContent = est.totalItens || 0;
  document.getElementById('estEquipamentos').textContent = est.totalEquipamentos || 0;
  document.getElementById('estBaixo').textContent = est.baixoEstoque || 0;
  const margem = (est.valorCusto || 0) > 0 ? Math.round(((est.valorVenda - est.valorCusto) / est.valorCusto) * 100) : 0;
  document.getElementById('estMargem').textContent = margem + '%';

  // ── Mix Equipamentos ──
  renderMixEquipamentos(d.mixEquipamentos || []);

  // ── Top Clientes ──
  renderTopClientes(d.topClientes || []);

  // ── Performance Técnicos ──
  renderTecnicos(d.tecnicoPerformance || []);

  // ── Monthly table ──
  renderMonthlyTable(d.monthlyRevenue || []);

  // ── RMR table ──
  loadRmrTable();
}

function renderTopClientes(rows) {
  const tbody = document.getElementById('tblTopClientes');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:32px;color:var(--text-secondary);opacity:.6">Nenhum cliente com receita no período.</td></tr>'; return; }
  const maxReceita = Math.max(...rows.map(r => r.receita_paga || 0), 1);
  tbody.innerHTML = rows.map((r, i) => {
    const pct = Math.round(((r.receita_paga || 0) / maxReceita) * 100);
    const status = (r.valor_vencido || 0) > 0
      ? '<span class="badge bg-red">⚠ ' + r.valor_vencido.toLocaleString('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:0}) + '</span>'
      : '<span class="badge bg-green">Em dia</span>';
    const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : '<span style="color:var(--text-muted)">' + (i+1) + '</span>';
    return `<tr>
      <td style="font-size:1.1rem;text-align:center">${medal}</td>
      <td><strong>${esc(r.nome || '—')}</strong></td>
      <td>${r.qtd_cobrancas || 0}</td>
      <td><strong style="color:var(--green)">${fmtCurrency(r.receita_paga || 0)}</strong></td>
      <td style="color:${(r.valor_vencido||0)>0?'var(--red)':'var(--text-muted)'}">${fmtCurrency(r.valor_vencido || 0)}</td>
      <td>${r.qtd_chamados || 0}</td>
      <td>${status}</td>
    </tr>`;
  }).join('');
}

function renderTecnicos(rows) {
  const tbody = document.getElementById('tblTecnicos');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:32px;color:var(--text-secondary);opacity:.6">Nenhum técnico ativo.</td></tr>'; return; }
  tbody.innerHTML = rows.map((r, i) => {
    const total = r.total_chamados || 0;
    const resolv = r.resolvidos || 0;
    const taxa = total > 0 ? Math.round((resolv / total) * 100) : 0;
    const corBarra = taxa >= 80 ? 'var(--green)' : taxa >= 50 ? 'var(--orange)' : 'var(--red)';
    return `<tr>
      <td style="text-align:center;color:var(--text-muted)">${i+1}</td>
      <td><strong>${esc(r.nome || '—')}</strong></td>
      <td><span class="badge bg-blue">${total}</span></td>
      <td><span class="badge bg-green">${resolv}</span></td>
      <td><span class="badge bg-orange">${r.em_aberto || 0}</span></td>
      <td><strong style="color:${corBarra}">${taxa}%</strong></td>
      <td><div style="display:flex;align-items:center;gap:6px"><div style="flex:1;height:5px;background:var(--bg-base);border-radius:3px;min-width:60px"><div style="height:100%;width:${taxa}%;background:${corBarra};border-radius:3px"></div></div></div></td>
    </tr>`;
  }).join('');
}

async function loadRmrTable() {
  try {
    const [porPlano, rmr] = await Promise.all([api('/contratos/rmr/por-plano'), api('/contratos/rmr')]);
    const rows = porPlano || [];
    const totalMrr = rmr?.mrr || 0;
    document.getElementById('tblRmrBody').innerHTML = rows.length ? rows.map(p => {
      const pct = totalMrr > 0 ? ((p.mrr / totalMrr) * 100).toFixed(1) : 0;
      const tipoLabel = { basico:'Básico', empresarial:'Empresarial', premium:'Premium', pmoc:'PMOC', emergencial:'Emergencial' }[p.tipo_contrato] || p.tipo_contrato;
      const color = { basico:'var(--text-secondary)', empresarial:'var(--blue)', premium:'var(--purple)', pmoc:'var(--green)', emergencial:'var(--orange)' }[p.tipo_contrato] || 'var(--text2)';
      return `<tr>
        <td><span class="badge" style="background:${color}22;color:${color}">${tipoLabel}</span></td>
        <td>${p.quantidade}</td>
        <td><strong style="color:var(--green)">${fmtCurrency(p.mrr)}</strong></td>
        <td>${fmtCurrency(p.ticket_medio)}</td>
        <td><div style="display:flex;align-items:center;gap:8px"><div style="flex:1;height:5px;background:var(--bg-base);border-radius:3px"><div style="height:100%;width:${pct}%;background:${color};border-radius:3px"></div></div><span style="font-size:.78rem;color:var(--text-muted)">${pct}%</span></div></td>
        <td><span class="badge bg-gray">${(p.mrr / (p.quantidade || 1)).toFixed(0)}x</span></td>
      </tr>`;
    }).join('') : '<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text-secondary)"><span style="opacity:.5">Nenhum contrato registrado.</span></td></tr>';
  } catch(e) {
    document.getElementById('tblRmrBody').innerHTML = '<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--red)">Erro ao carregar RMR.</td></tr>';
  }
}

