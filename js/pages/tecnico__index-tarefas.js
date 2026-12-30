/* App do tecnico: tarefas, agenda, historico, modal de execucao e envio da manutencao. Parte 2 de 3; carregado depois de tecnico__index.js, no mesmo escopo global. */
// ─── Load Tarefas ───
async function loadTarefas() {
  const tid = localStorage.getItem('tecnicoId');
  try {
    const [pendentesRes, todasRes] = await Promise.all([
      api('/api/pmoc/pendentes'),
      api('/api/pmoc/manutencoes?status=Pendente&size=50')
    ]);

    const pendentes = pendentesRes.data || [];
    const todas = todasRes.data || [];

    const kpiPmoc = pendentes.filter(p => isToday(p.proxima_data)).length;
    const kpiPend = pendentes.length;
    document.getElementById('kpiPmoc').textContent = kpiPmoc || pendentes.slice(0,1).length;
    document.getElementById('kpiPendentes').textContent = kpiPend;
    document.getElementById('kpiConcluidas').textContent = '–';

    // PMOC List
    if (!todas.length) {
      document.getElementById('pmocList').innerHTML = '<div class="empty-state"><div class="icon">🎉</div><p>Nenhuma manutenção pendente. Bom trabalho!</p></div>';
    } else {
      document.getElementById('pmocList').innerHTML = todas.map(m => {
        const dias = Math.round((new Date(m.proxima_data) - new Date()) / 86400000);
        const overdue = dias < 0;
        const color = overdue ? 'var(--red)' : dias <= 3 ? 'var(--orange)' : 'var(--text2)';
        return `<div class="card" data-on-click="openExecModal('${m.id}')">
          <div class="card-header">
            <div class="card-title">${escHtml(m.marca || '')} ${escHtml(m.modelo || '')}</div>
            <span class="badge ${overdue ? 'bg-red' : dias <= 3 ? 'bg-orange' : 'bg-blue'}">${m.tipo_manutencao}</span>
          </div>
          <div class="card-meta">
            <span>${escHtml(m.local_instalacao || '–')}</span>
            <span style="color:${color}">${overdue ? Math.abs(dias)+'d atrasada' : dias+'d'}</span>
          </div>
          <div class="card-footer">
            <span style="font-size:.72rem;color:var(--text2)">${fmtDate(m.proxima_data)}</span>
            <span class="badge bg-green">▶ Executar</span>
          </div>
        </div>`;
      }).join('');
    }

    // Tickets (placeholder — from local storage)
    const myTickets = JSON.parse(localStorage.getItem('tecnico_tickets') || '[]');
    document.getElementById('ticketsList').innerHTML = myTickets.length
      ? myTickets.map(t => `<div class="card">
          <div class="card-header">
            <div class="card-title">${escHtml(t.title || t.num || '')}</div>
            <span class="badge bg-orange">${escHtml(t.status || 'Aberto')}</span>
          </div>
          <div class="card-meta"><span>${escHtml(t.cliente || '')}</span></div>
        </div>`).join('')
      : '<div class="empty-state"><div class="icon">🎫</div><p>Use o admin para criar chamados.</p></div>';

  } catch(e) {
    console.warn('Load error (offline?):', e.message);
    document.getElementById('pmocList').innerHTML = '<div class="empty-state"><div class="icon">📵</div><p>Sem conexão. Carregue a página online ao menos uma vez.</p></div>';
    document.getElementById('ticketsList').innerHTML = '<div class="empty-state"><div class="icon">📵</div><p>Sem conexão.</p></div>';
  }
}

// ─── Load Agenda ───
async function loadAgenda() {
  try {
    const d = await api('/api/pmoc/manutencoes?status=Pendente&size=30');
    const rows = d.data || [];
    if (!rows.length) { document.getElementById('agendaList').innerHTML = '<div class="empty-state"><div class="icon">📅</div><p>Nada agendado.</p></div>'; return; }
    document.getElementById('agendaList').innerHTML = rows.map(m => {
      const dt = new Date(m.proxima_data);
      const dia = dt.toLocaleDateString('pt-BR', { weekday:'short', day:'numeric', month:'short' });
      return `<div class="card" data-on-click="openExecModal('${m.id}')">
        <div class="card-header">
          <div class="card-title">${escHtml(m.marca || '')} ${escHtml(m.modelo || '')} — ${m.tipo_manutencao}</div>
        </div>
        <div class="card-meta"><span>${dia}</span><span>${escHtml(m.local_instalacao || '')}</span></div>
        <div class="card-footer"><span class="badge bg-orange">⏰ Pendente</span><span class="badge bg-green">▶</span></div>
      </div>`;
    }).join('');
  } catch(e) {
    document.getElementById('agendaList').innerHTML = '<div class="empty-state"><div class="icon">📵</div><p>Sem conexão.</p></div>';
  }
}

// ─── Load Histórico ───
async function loadHistorico() {
  try {
    const tid = localStorage.getItem('tecnicoId');
    // Load from IndexedDB first
    const localDone = await loadLocalExecucoes();
    if (localDone.length) {
      document.getElementById('historicoList').innerHTML = localDone.map(m => `
        <div class="card">
          <div class="card-header">
            <div class="card-title">${escHtml(m.marca || '')} ${escHtml(m.modelo || '')}</div>
            <span class="badge ${m.synced ? 'bg-green' : 'bg-orange'}">${m.synced ? '✅ Sincronizado' : '⏳ Pendente'}</span>
          </div>
          <div class="card-meta"><span>${escHtml(m.tipo_manutencao || '')}</span><span>${fmtDate(m.executedAt)}</span></div>
        </div>`).join('');
      return;
    }
    document.getElementById('historicoList').innerHTML = '<div class="empty-state"><div class="icon">✅</div><p>Nenhuma manutenção concluída ainda.</p></div>';
  } catch(e) {
    document.getElementById('historicoList').innerHTML = '<div class="empty-state"><div class="icon">📵</div><p>Sem conexão.</p></div>';
  }
}

// ─── Execute Modal ───
async function openExecModal(manutId) {
  currentManut = manutId;
  document.getElementById('execObs').value = '';
  document.getElementById('execCustoMO').value = '';
  document.getElementById('execCustoPecas').value = '';
  document.getElementById('execChecklist').innerHTML = '<div class="empty-state"><div class="icon">⏳</div><p>Carregando checklist…</p></div>';

  try {
    const d = await api('/api/pmoc/manutencoes/' + manutId);
    const m = d.data;

    document.getElementById('execInfo').innerHTML = `
      <strong>${escHtml(m.marca)} ${escHtml(m.modelo)}</strong><br>
      <span style="color:var(--text2)">${escHtml(m.local_instalacao)}</span><br>
      <span class="badge bg-blue" style="margin-top:4px;display:inline-block">${m.tipo_manutencao}</span>
    `;

    const itens = m.itens || [];
    document.getElementById('execChecklist').innerHTML = `<div class="section-title" style="margin-bottom:10px">Checklist — ${m.tipo_manutencao}</div>` +
      (itens.length ? itens.map((item, i) => `
        <div class="cl-item">
          <div class="cl-body">
            <div class="cl-desc">${escHtml(item.item_descricao || item.descricao || '')}</div>
            <div class="cl-cat">${item.obrigatorio ? '🔴 Obrigatório' : 'Optional'} · ${escHtml(item.item_categoria || '')}</div>
            <input type="hidden" id="cl-res-${i}" value="">
            <div class="cl-btns">
              <button class="cl-btn ok" data-on-click="setClResult(${i},'OK')" id="cl-ok-${i}">✅ OK</button>
              <button class="cl-btn nok" data-on-click="setClResult(${i},'NOK')" id="cl-nok-${i}">❌ NOK</button>
              <button class="cl-btn na" data-on-click="setClResult(${i},'N/A')" id="cl-na-${i}">N/A</button>
            </div>
            <input type="text" class="obs-input" id="cl-obs-${i}" placeholder="Observação (opcional)">
          </div>
        </div>`).join('') : '<p style="color:var(--text2);font-size:.82rem">Nenhum item no checklist.</p>');

    // Store items for submission
    window._execItens = itens;

  } catch(e) {
    document.getElementById('execChecklist').innerHTML = '<div class="empty-state"><div class="icon">📵</div><p>Sem conexão. Checklist não disponível offline.</p></div>';
  }

  openModal('modalExec');
}

function setClResult(idx, result) {
  document.getElementById('cl-res-' + idx).value = result;
  ['ok','nok','na'].forEach(t => document.getElementById('cl-' + t + '-' + idx)?.classList.remove('active'));
  document.getElementById('cl-' + result.toLowerCase() + '-' + idx)?.classList.add('active');
}

// ─── Submit Execution ───
async function submitExec() {
  if (!currentManut || !window._execItens) return;

  const tid = localStorage.getItem('tecnicoId');
  const itensExec = [];
  let valid = true;

  window._execItens.forEach((item, i) => {
    const result = document.getElementById('cl-res-' + i)?.value;
    if (item.obrigatorio && !result) valid = false;
    if (result) {
      itensExec.push({
        itemId: item.id,
        resultado: result,
        observacao: document.getElementById('cl-obs-' + i)?.value || ''
      });
    }
  });

  if (!valid) { toast('error', 'Marque todos os itens obrigatórios.'); return; }
  if (!itensExec.length) { toast('error', 'Marque ao menos um item.'); return; }

  const payload = {
    itens: itensExec,
    tecnicoId: tid,
    observacoesGerais: document.getElementById('execObs').value,
    custoMaoObra: parseFloat(document.getElementById('execCustoMO').value) || null,
    custoPecas: parseFloat(document.getElementById('execCustoPecas').value) || null
  };

  if (isOnline) {
    try {
      await api(`/api/pmoc/manutencoes/${currentManut}/executar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      toast('success', 'Manutenção registrada!');
      closeModal('modalExec');
      loadTarefas();
      loadHistorico();
      return;
    } catch(e) {
      console.warn('Online submit failed, queuing offline:', e);
    }
  }

  // Offline: save to IndexedDB
  await saveOfflineExecucao(currentManut, payload);
  toast('success', 'Salvo offline! Será sincronizado quando online.');
  closeModal('modalExec');
  loadTarefas();
  loadHistorico();
  updatePendingCount();
}

