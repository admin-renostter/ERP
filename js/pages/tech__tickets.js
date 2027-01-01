/* Extraido de tech/tickets.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('addChecklistItem', function () { return typeof addChecklistItem !== 'undefined' ? addChecklistItem : undefined; }, function (v) { addChecklistItem = v; });
  def('addComment', function () { return typeof addComment !== 'undefined' ? addComment : undefined; }, function (v) { addComment = v; });
  def('addPart', function () { return typeof addPart !== 'undefined' ? addPart : undefined; }, function (v) { addPart = v; });
  def('addTimeLog', function () { return typeof addTimeLog !== 'undefined' ? addTimeLog : undefined; }, function (v) { addTimeLog = v; });
  def('attachEvidence', function () { return typeof attachEvidence !== 'undefined' ? attachEvidence : undefined; }, function (v) { attachEvidence = v; });
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('changeCategory', function () { return typeof changeCategory !== 'undefined' ? changeCategory : undefined; }, function (v) { changeCategory = v; });
  def('changePriority', function () { return typeof changePriority !== 'undefined' ? changePriority : undefined; }, function (v) { changePriority = v; });
  def('marcarAlterado', function () { return typeof marcarAlterado !== 'undefined' ? marcarAlterado : undefined; }, function (v) { marcarAlterado = v; });
  def('salvarAlteracoes', function () { return typeof salvarAlteracoes !== 'undefined' ? salvarAlteracoes : undefined; }, function (v) { salvarAlteracoes = v; });
  def('changeStatus', function () { return typeof changeStatus !== 'undefined' ? changeStatus : undefined; }, function (v) { changeStatus = v; });
  def('clearAttachment', function () { return typeof clearAttachment !== 'undefined' ? clearAttachment : undefined; }, function (v) { clearAttachment = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('confirmRemovePart', function () { return typeof confirmRemovePart !== 'undefined' ? confirmRemovePart : undefined; }, function (v) { confirmRemovePart = v; });
  def('confirmTransfer', function () { return typeof confirmTransfer !== 'undefined' ? confirmTransfer : undefined; }, function (v) { confirmTransfer = v; });
  def('createTicket', function () { return typeof createTicket !== 'undefined' ? createTicket : undefined; }, function (v) { createTicket = v; });
  def('delCheckItem', function () { return typeof delCheckItem !== 'undefined' ? delCheckItem : undefined; }, function (v) { delCheckItem = v; });
  def('delTimeLog', function () { return typeof delTimeLog !== 'undefined' ? delTimeLog : undefined; }, function (v) { delTimeLog = v; });
  def('gerarFaturaProposta', function () { return typeof gerarFaturaProposta !== 'undefined' ? gerarFaturaProposta : undefined; }, function (v) { gerarFaturaProposta = v; });
  def('onNtClientChange', function () { return typeof onNtClientChange !== 'undefined' ? onNtClientChange : undefined; }, function (v) { onNtClientChange = v; });
  def('openAddParts', function () { return typeof openAddParts !== 'undefined' ? openAddParts : undefined; }, function (v) { openAddParts = v; });
  def('openChecklistModal', function () { return typeof openChecklistModal !== 'undefined' ? openChecklistModal : undefined; }, function (v) { openChecklistModal = v; });
  def('openNewTicket', function () { return typeof openNewTicket !== 'undefined' ? openNewTicket : undefined; }, function (v) { openNewTicket = v; });
  def('openTimeLogModal', function () { return typeof openTimeLogModal !== 'undefined' ? openTimeLogModal : undefined; }, function (v) { openTimeLogModal = v; });
  def('openTransferModal', function () { return typeof openTransferModal !== 'undefined' ? openTransferModal : undefined; }, function (v) { openTransferModal = v; });
  def('p', function () { return typeof p !== 'undefined' ? p : undefined; }, function (v) { p = v; });
  def('renderPartList', function () { return typeof renderPartList !== 'undefined' ? renderPartList : undefined; }, function (v) { renderPartList = v; });
  def('renderTable', function () { return typeof renderTable !== 'undefined' ? renderTable : undefined; }, function (v) { renderTable = v; });
  def('setInt', function () { return typeof setInt !== 'undefined' ? setInt : undefined; }, function (v) { setInt = v; });
  def('setView', function () { return typeof setView !== 'undefined' ? setView : undefined; }, function (v) { setView = v; });
  def('stopTimer', function () { return typeof stopTimer !== 'undefined' ? stopTimer : undefined; }, function (v) { stopTimer = v; });
  def('submitProposal', function () { return typeof submitProposal !== 'undefined' ? submitProposal : undefined; }, function (v) { submitProposal = v; });
  def('switchDetailTab', function () { return typeof switchDetailTab !== 'undefined' ? switchDetailTab : undefined; }, function (v) { switchDetailTab = v; });
  def('toggleCheckItem', function () { return typeof toggleCheckItem !== 'undefined' ? toggleCheckItem : undefined; }, function (v) { toggleCheckItem = v; });
  def('toggleTimer', function () { return typeof toggleTimer !== 'undefined' ? toggleTimer : undefined; }, function (v) { toggleTimer = v; });
  def('updatePartStatus', function () { return typeof updatePartStatus !== 'undefined' ? updatePartStatus : undefined; }, function (v) { updatePartStatus = v; });
  def('viewTicket', function () { return typeof viewTicket !== 'undefined' ? viewTicket : undefined; }, function (v) { viewTicket = v; });
})();
/* ── fim do bloco gerado ── */

        const session = auth.protect(['tecnico']);
        let currentDetailId = null, currentView = 'mine';

        function setView(v) {
            currentView = v;
            ['mine', 'transferred'].forEach(id => document.getElementById('pill-' + id).classList.toggle('active', id === v));
            renderTable();
        }

        function updateCounts() {
            const all = db.get('tickets');
            const mine = all.filter(t => t.assignedTo === session.userId);
            const xferIds = db.findBy('transfers', 'toUserId', session.userId).map(x => x.ticketId);
            document.getElementById('cnt-mine').textContent = mine.length;
            document.getElementById('cnt-transferred').textContent = all.filter(t => xferIds.includes(t.id)).length;
        }

        function getVisible() {
            const q = document.getElementById('searchInput').value.toLowerCase();
            const st = document.getElementById('fStatus').value;
            let base = db.get('tickets');

            if (currentView === 'mine') {
                base = base.filter(t => t.assignedTo === session.userId || t.assignedName === session.name);
            } else {
                const xferIds = db.findBy('transfers', 'toUserId', session.userId).map(x => x.ticketId);
                base = base.filter(t => xferIds.includes(t.id));
            }

            return base.filter(t => {
                const mQ = !q || t.title?.toLowerCase().includes(q) || t.clientName?.toLowerCase().includes(q) || t.num?.includes(q);
                const mS = !st || t.status === st;
                return mQ && mS;
            }).sort((a, b) => { const p = { critica: 4, alta: 3, media: 2, baixa: 1 }; return (p[b.priority] || 0) - (p[a.priority] || 0); });
        }

        function clientAddr(client) { if (!client) return '—'; return [client.logradouro, client.numero, client.bairro, client.cidade].filter(Boolean).join(', ') || '—'; }
        function clientPhone(client) { if (!client) return '—'; return client.celular || client.telefone || '—'; }

        function renderTable() {
            const data = getVisible();
            const clients = {};
            db.get('clients').forEach(c => { clients[c.id] = c; });
            document.getElementById('ticketsTable').innerHTML = data.length ? data.map(t => {
                const cli = clients[t.clientId] || null;
                const addr = clientAddr(cli);
                const phone = clientPhone(cli);
                return `<tr style="cursor:pointer" data-on-click="viewTicket('${t.id}')">
      <td style="font-family:monospace;font-size:0.78rem;color:var(--text-secondary)">${t.num}</td>
      <td style="max-width:200px"><div style="font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.title)}</div></td>
      <td class="td-muted">${esc(t.clientName)}</td>
      <td class="col-addr td-muted" style="font-size:0.78rem;max-width:160px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(addr)}">${esc(addr)}</td>
      <td class="col-phone td-muted" style="font-size:0.8rem;white-space:nowrap">${phone !== '—' ? `<a href="tel:${phone.replace(/\D/g, '')}" data-on-click="event.stopPropagation()" style="color:var(--blue);text-decoration:none">${esc(phone)}</a>` : '—'}</td>
      <td>${badgeTicketStatus(t.status)}</td>
      <td>${badgePriority(t.priority)}</td>
      <td>${renderSLABar(t)}</td>
      <td class="td-muted">${fmt.relative(t.createdAt)}</td>
      <td><button class="btn btn-primary btn-sm" data-on-click="event.stopPropagation();viewTicket('${t.id}')">Abrir</button></td>
    </tr>`;
            }).join('') : `<tr><td colspan="10"><div class="empty-state"><h4>Nenhum chamado</h4><p>Quando um chamado for atribuído a você, aparecerá aqui.</p></div></td></tr>`;
            updateCounts();
        }

        function viewTicket(id) {
            currentDetailId = id;
            const t = db.find('tickets', id); if (!t) return;
            document.getElementById('detailTitle').textContent = t.title;
            document.getElementById('detailNum').textContent = `${t.num} · ${t.clientName}`;
            const sel = document.getElementById('detailStatusSelect');
            // So oferece o que o servidor aceita a partir do status atual (ele continua conferindo na hora de gravar)
            const permitidos = window.ChamadosApi && ChamadosApi.statusPermitidos ? ChamadosApi.statusPermitidos(t.status, session.role) : null;
            sel.innerHTML = Object.entries(TICKET_STATUS).filter(([k]) => !permitidos || permitidos.includes(k)).map(([k, v]) => `<option value="${k}" ${t.status === k ? 'selected' : ''}>${v.label}</option>`).join('');

            const comments = db.findBy('comments', 'ticketId', id).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
            const transfers = db.findBy('transfers', 'ticketId', id).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
            const client = db.find('clients', t.clientId) || {};

            const tlItems = [
                ...comments.map(c => ({ type: 'comment', date: c.createdAt, data: c })),
                ...transfers.map(x => ({ type: 'transfer', date: x.createdAt, data: x })),
            ].sort((a, b) => new Date(a.date) - new Date(b.date));

            // V3: Check for expiration before rendering
            try {
                if (Proposals.checkExpiration(t)) {
                    return viewTicket(id); // Reload
                }
            } catch(e) { /* skip if proposals module errors */ }

            const parts = db.get('stock_movements').filter(m => m.ticketId === id);

            // Pre-render parts with status dropdowns to avoid nested template literal issues
            const _pStMap = {
                pendente: { lbl: '⏳ Pendente', color: '#D29922', bg: 'rgba(210,153,34,.15)' },
                aprovado: { lbl: '✅ Aprovado', color: '#2EA043', bg: 'rgba(46,160,67,.15)' },
                reprovado: { lbl: '❌ Reprovado', color: '#DA3633', bg: 'rgba(218,54,51,.15)' },
                expirado: { lbl: '⚠️ Expirado', color: '#8B949E', bg: 'rgba(139,148,158,.15)' }
            };
            const _pCanEdit = !['resolvido', 'fechado', 'cancelado'].includes(t.status);
            const _pIsLocked = t.status === 'aguardando_aprovacao_pecas';
            let partsHtml = '';
            if (parts.length) {
                parts.forEach(function(p) {
                    const st = _pStMap[p.status] || _pStMap.pendente;
                    const statusCtrl = _pCanEdit
                        ? '<select class="form-select" style="font-size:0.72rem;padding:2px 6px;max-width:135px" data-on-change="updatePartStatus(\'' + p.id + '\', this.value)">'
                          + '<option value="pendente"' + (p.status === 'pendente' ? ' selected' : '') + '>⏳ Pendente</option>'
                          + '<option value="aprovado"' + (p.status === 'aprovado' ? ' selected' : '') + '>✅ Aprovado</option>'
                          + '<option value="reprovado"' + (p.status === 'reprovado' ? ' selected' : '') + '>❌ Reprovado</option>'
                          + '<option value="expirado"' + (p.status === 'expirado' ? ' selected' : '') + '>⚠️ Expirado</option>'
                          + '</select>'
                        : '<span class="part-status" style="background:' + st.bg + ';color:' + st.color + ';font-size:0.7rem;padding:2px 6px;border-radius:4px;font-weight:600">' + st.lbl + '</span>';
                    const deleteBtn = (_pCanEdit && !_pIsLocked)
                        ? '<button class="btn btn-danger btn-sm btn-icon" title="Excluir peça" data-on-click="confirmRemovePart(\'' + p.id + '\')" style="height:24px;width:24px;padding:0;min-height:24px"><span style="font-size:.8rem">🗑</span></button>'
                        : '';
                    partsHtml += '<div class="part-item">'
                        + '<span style="flex:1"><strong>' + Math.abs(p.quantity) + 'x</strong> ' + esc(p.productName) + '</span>'
                        + '<div style="display:flex;align-items:center;gap:8px">' + statusCtrl + deleteBtn + '</div>'
                        + '</div>';
                });
            } else {
                partsHtml = '<p style="font-size:0.8rem;color:var(--text-secondary)">Nenhuma peça adicionada para este chamado.</p>';
            }

            document.getElementById('detailGrid').innerHTML = `
    <div>
      <div style="margin-bottom:16px"><h4 style="font-size:.8rem;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">Descrição</h4>
        <p style="font-size:0.875rem;line-height:1.7;color:var(--text-secondary)">${t.description ? esc(t.description) : '—'}</p></div>
      
      <div style="margin-bottom:16px">
        <h4 style="font-size:.8rem;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">Peças e Insumos</h4>
        ${t.status === 'aguardando_aprovacao_pecas' ? '<div style="font-size:0.75rem;color:var(--orange);background:rgba(255,107,0,0.1);padding:8px;border-radius:6px;margin-bottom:10px">⏳ Aguardando aprovação do cliente. Você pode alterar o status de cada item abaixo.</div>' : ''}
        <div id="ticketPartsList">${partsHtml}</div>
        ${_pCanEdit && !_pIsLocked ? '<button class="btn btn-ghost btn-sm" style="margin-top:8px" data-on-click="openAddParts()">+ Adicionar Peça</button>' : ''}
      </div>


      <div class="detail-section" style="margin-bottom:20px; border:1px solid var(--blue); border-radius:12px; padding:16px; background:var(--blue-dim)">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px">
              <h4 style="margin:0; color:var(--blue)">⏱️ Cronômetro de Atendimento</h4>
              <div id="timerDisplay" style="font-family:monospace; font-size:1.5rem; font-weight:700; color:var(--text-primary)">00:00:00</div>
          </div>
          <div style="display:flex; gap:8px">
              <button id="btnStartTimer" class="btn btn-primary btn-sm" data-on-click="toggleTimer()">▶️ Iniciar</button>
              <button id="btnStopTimer" class="btn btn-danger btn-sm" data-on-click="stopTimer()" disabled>⏹️ Finalizar</button>
          </div>
          <div id="timerStatus" style="font-size:0.75rem; color:var(--text-secondary); margin-top:8px">Pausado</div>
      </div>

      <div class="detail-tabs">
        <div class="tab-link active" data-on-click="switchDetailTab('history')">Histórico</div>
        <div class="tab-link" data-on-click="switchDetailTab('checklist')">Checklist (${(t.checklists || []).filter(c => c.done).length}/${t.checklists?.length || 0})</div>
        <div class="tab-link" data-on-click="switchDetailTab('timetracker')">Histórico de Tempo</div>
      </div>

      <div id="tab-history" class="tab-content active">
        <div class="detail-section">
          <h4 style="font-size:.8rem;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">Histórico & Interações</h4>
          <div class="timeline">
            ${tlItems.map(item => {
                  if (item.type === 'transfer') {
                      const x = item.data;
                      return `<div class="timeline-item"><div class="timeline-dot" style="background:rgba(0,174,239,.15);color:var(--blue);font-size:.7rem">🔄</div><div class="timeline-content"><div class="timeline-meta">Transferência · ${fmt.datetime(item.date)}</div><div class="transfer-event"><div class="from-to">De: <strong>${esc(x.fromUserName)}</strong> → Para: <strong>${esc(x.toUserName)}</strong></div><div class="reason">Motivo: ${esc(x.reason)}</div></div></div></div>`;
                  }
                  const c = item.data;
                  const attachHtml = c.attachment ? `<div style="margin-top:8px"><img src="${c.attachment}" style="max-width:100%;max-height:300px;border-radius:8px;border:1px solid var(--border);cursor:pointer" data-on-click="window.open('${c.attachment}')"></div>` : '';
                  return `<div class="timeline-item"><div class="timeline-dot" style="background:${c.internal ? 'var(--warning-dim)' : 'var(--bg-surface)'}">${c.authorRole === 'tecnico' ? '🔧' : '👤'}</div><div class="timeline-content"><div class="timeline-meta">${esc(c.authorName)} · ${fmt.datetime(c.createdAt)}${c.internal ? ' · <span style="color:var(--warning)">🔒</span>' : ''}</div><div class="timeline-text ${c.internal ? 'internal' : ''}">${esc(c.text)}${attachHtml}</div></div></div>`;
              }).join('')}
            ${tlItems.length === 0 ? '<p style="font-size:0.82rem;color:var(--text-secondary)">Ainda sem respostas.</p>' : ''}
          </div>
        </div>
        <div class="comment-form" style="margin-top:16px">
          <h4 style="font-size:.8rem;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">Adicionar Resposta</h4>
          <div style="display:flex;gap:8px;margin-bottom:8px">
            <button class="toggle-btn active" id="tPub" data-on-click="setInt(false)">💬 Pública</button>
            <button class="toggle-btn" id="tInt" data-on-click="setInt(true)">🔒 Interna</button>
          </div>
          <div id="internalHint" style="display:none;font-size:0.75rem;color:var(--warning);margin-bottom:8px;padding:4px 8px;background:var(--warning-dim);border-radius:4px">⚠️ Esta nota será visível apenas para a equipe interna.</div>
          <textarea class="form-textarea" id="commentText" placeholder="Laudo técnico, peças utilizadas, próximo passo..." rows="3"></textarea>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
            <div>
              <label class="btn btn-ghost btn-sm" style="cursor:pointer;color:var(--blue);display:flex;align-items:center;gap:4px">
                📷 Anexar Evidência <input type="file" accept="image/*" style="display:none" data-on-change="attachEvidence(this)">
              </label>
              <div id="attachInfo" style="font-size:0.75rem;color:var(--text-secondary);margin-top:4px;display:none"></div>
            </div>
            <button class="btn btn-primary" data-on-click="addComment()">Enviar</button>
          </div>
        </div>
        <div style="margin-top:16px; padding-top:12px; border-top:1px solid rgb(var(--tint-rgb) / 0.05); display:flex; justify-content:flex-end">
          <button id="btnSubmitProposal" class="btn btn-primary" data-on-click="submitProposal()" disabled title="Adicione peças ou observações para enviar para aprovação">
            🚀 Enviar para Aprovação
          </button>
        </div>
      </div>

      <div id="tab-checklist" class="tab-content" style="display:none">
          <div class="detail-section">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
                <h4 style="margin:0">Checklist de Tarefas</h4>
                <button class="btn btn-ghost btn-sm" data-on-click="openChecklistModal()">+ Adicionar Item</button>
            </div>
            <div id="checklistItems">
                ${(t.checklists || []).map(i => `
                    <div class="checklist-item ${i.done ? 'done' : ''}">
                        <input type="checkbox" ${i.done ? 'checked' : ''} data-on-change="toggleCheckItem('${i.id}')">
                        <span style="flex:1">${esc(i.text)}</span>
                        <button class="btn btn-ghost btn-sm" data-on-click="delCheckItem('${i.id}')">🗑</button>
                    </div>
                `).join('') || '<p style="text-align:center;padding:20px;color:var(--text-muted)">Nenhum item adicionado.</p>'}
            </div>
          </div>
      </div>

      <div id="tab-timetracker" class="tab-content" style="display:none">
          <div class="detail-section">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
                <h4 style="margin:0">Registro de Atividade</h4>
                <button class="btn btn-primary btn-sm" data-on-click="openTimeLogModal()">⏱ Adicionar Tempo</button>
            </div>
            <div style="margin-bottom:16px;font-size:0.9rem;font-weight:600;color:var(--text-secondary)">
                Total lançado: <span style="color:var(--text-primary)">${(t.timeLogs || []).reduce((acc,l)=>acc+(parseFloat(l.hours)||0),0).toFixed(1)}h</span>
            </div>
            <div id="timeLogsList">
                ${(t.timeLogs || []).sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt)).map(l => `
                    <div style="display:flex;flex-direction:column;padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:var(--bg-inset);font-size:0.85rem">
                        <div style="display:flex;justify-content:space-between;font-weight:600;margin-bottom:4px">
                            <span>${esc(l.type)} (${parseFloat(l.hours).toFixed(1)}h)</span>
                            <div style="display:flex;gap:8px;align-items:center">
                                <span style="color:var(--text-muted);font-weight:normal;font-size:0.75rem">${fmt.date(l.date)}</span>
                                <button class="btn btn-ghost btn-sm btn-icon" style="color:var(--danger);padding:0;height:auto;min-height:0" data-on-click="delTimeLog('${l.id}')">✕</button>
                            </div>
                        </div>
                        <div style="color:var(--text-secondary);margin-bottom:4px">${esc(l.obs || '')}</div>
                        <div style="color:var(--text-muted);font-size:0.75rem">Registrado por ${esc(l.userName)} em ${fmt.datetime(l.createdAt)}</div>
                    </div>
                `).join('') || '<p style="text-align:center;padding:20px;color:var(--text-muted)">Nenhum registro de tempo ainda.</p>'}
            </div>
          </div>
      </div>
    </div>
    <div>
      <div style="margin-bottom:16px">
        <h4 style="font-size:.8rem;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">Detalhes</h4>
        ${[['Abertura', fmt.datetime(t.createdAt)], ['Contrato', badgeContractType(t.contractType)]].map(([l, v]) => `<div class="meta-item"><span class="meta-label">${l}</span><span class="meta-value">${v}</span></div>`).join('')}
        <div class="meta-item"><span class="meta-label">Prioridade</span><select id="detailPriority" class="form-select" style="max-width:130px;padding:2px 6px;font-size:0.75rem" data-on-change="marcarAlterado()">
            <option value="baixa" ${t.priority === 'baixa' ? 'selected' : ''}>🟢 Baixa</option><option value="media" ${t.priority === 'media' ? 'selected' : ''}>🔵 Média</option><option value="alta" ${t.priority === 'alta' ? 'selected' : ''}>🟡 Alta</option><option value="critica" ${t.priority === 'critica' ? 'selected' : ''}>🔴 Crítica</option>
          </select></div>
        <div class="meta-item"><span class="meta-label">Categoria</span><select id="detailCategory" class="form-select" style="max-width:130px;padding:2px 6px;font-size:0.75rem" data-on-change="marcarAlterado()">
             <option value="corretiva" ${t.category === 'corretiva' ? 'selected' : ''}>Manutenção Corretiva</option><option value="preventiva" ${t.category === 'preventiva' ? 'selected' : ''}>Manutenção Preventiva</option><option value="instalacao" ${t.category === 'instalacao' ? 'selected' : ''}>Instalação</option><option value="higienizacao" ${t.category === 'higienizacao' ? 'selected' : ''}>Higienização</option><option value="gas" ${t.category === 'gas' ? 'selected' : ''}>Suspeita de falta de gás</option><option value="pmoc" ${t.category === 'pmoc' ? 'selected' : ''}>PMOC</option><option value="outros" ${t.category === 'outros' ? 'selected' : ''}>Outros</option>
        </select></div>
      </div>
      <div style="margin-bottom:16px">
        <h4 style="font-size:.8rem;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">SLA In Loco (Resposta)</h4>
        <div style="padding:12px;background:var(--bg-surface);border:1px solid var(--border);border-radius:var(--radius-sm);margin-bottom:12px">
          ${renderSLABar(t, 'response')}
          <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:8px">Prazo Máximo: ${t.slaResponseDeadline === 'cronograma' ? '<span style="color:var(--blue)">Conforme Cronograma</span>' : fmt.datetime(t.slaResponseDeadline)}</div>
        </div>
        <h4 style="font-size:.8rem;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">SLA Fix (Solução)</h4>
        <div style="padding:12px;background:var(--bg-surface);border:1px solid var(--border);border-radius:var(--radius-sm)">
          ${renderSLABar(t, 'resolution')}
          <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:8px">Prazo Máximo: ${t.slaResolutionDeadline === 'cronograma' ? '<span style="color:var(--blue)">Conforme Cronograma</span>' : fmt.datetime(t.slaResolutionDeadline)}</div>
        </div>
      </div>
      <div>
        <h4 style="font-size:.8rem;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">Cliente</h4>
        ${[['Nome', client.fantasia || client.razaoSocial || t.clientName], ['Contato', client.contato || '—'], ['Telefone', client.celular || client.telefone ? `<a href="tel:${(client.celular || client.telefone || '').replace(/\D/g, '')}" style="color:var(--blue)">${esc(client.celular || client.telefone)}</a>` : '—'], ['Endereço', clientAddr(client)]].map(([l, v]) => `<div class="meta-item"><span class="meta-label">${l}</span><span class="meta-value">${v}</span></div>`).join('')}
      </div>
    </div>`;
            
            updateTotalPrevisto(t, parts);
            document.getElementById('detailFooter').style.display = 'flex';
            checkProposalEnabled(t, parts);
            initTimer(t);
            // o que esta nos campos agora e o que esta gravado: o botao Salvar so acende quando algo mudar
            if (typeof capturarEstadoChamado === 'function') capturarEstadoChamado();
            openModal('modalDetail');
            if (window.EsperaPecaUi) EsperaPecaUi.montarCartao(document.getElementById('detailPeca'), id, { podeAlterar: true });
    if (window.ReagendamentoUi) ReagendamentoUi.montarCartao(document.getElementById('detailReagendamento'), id, { papel: 'tecnico' });
            if (window.HistoricoChamadoUi) HistoricoChamadoUi.montar(document.getElementById('detailHistorico'), id);
        }

        function updateTotalPrevisto(t, parts) {
            const total = parts.reduce((sum, p) => sum + (Math.abs(p.quantity) * (p.unitPrice || 0)), 0);
            document.getElementById('detailTotalPrevisto').textContent = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        }


        function checkProposalEnabled(t, parts) {
            if (!t) t = db.find('tickets', currentDetailId);
            if (!parts) parts = db.get('stock_movements').filter(m => m.ticketId === currentDetailId);
            
            const btn = document.getElementById('btnSubmitProposal');
            if (btn) {
                const pendingItems = parts.filter(p => !p.status || p.status === 'reprovado' || p.status === 'expirado');
                const isWaiting = t.status === 'aguardando_aprovacao_pecas';
                
                btn.disabled = pendingItems.length === 0 || isWaiting;
                
                if (isWaiting) {
                    btn.textContent = '⏳ Aguardando Aprovação';
                    btn.className = 'btn btn-ghost btn-sm';
                } else {
                    btn.textContent = '🚀 Enviar para Aprovação';
                    btn.className = 'btn btn-primary btn-sm';
                }
            }
        }

        function submitProposal() {
            if (!confirm('Deseja enviar as peças pendentes para aprovação do cliente (validade de 10 dias)?')) return;
            Proposals.sendForApproval(currentDetailId, session);
        }

        function updatePartStatus(partId, newStatus) {
            const item = db.find('stock_movements', partId);
            if (!item) return;
            const labels = { pendente: 'Pendente', aprovado: 'Aprovado', reprovado: 'Reprovado', expirado: 'Expirado' };
            const oldStatus = item.status || 'pendente';
            db.update('stock_movements', partId, {
                status: newStatus,
                updatedBy: session.userId,
                updatedAt: new Date().toISOString()
            });
            db.insert('comments', {
                ticketId: currentDetailId,
                authorId: session.userId,
                authorName: session.name,
                authorRole: session.role,
                text: '🔄 Status de "' + item.productName + '" alterado de "' + (labels[oldStatus] || oldStatus) + '" para "' + (labels[newStatus] || newStatus) + '".',
                internal: false
            });
            if (newStatus === 'aprovado') {
                const updated = db.find('stock_movements', partId);
                try { Proposals.syncFinancial(updated, session); } catch(e) {}
            }
            const t = db.find('tickets', currentDetailId);
            const allParts = db.get('stock_movements').filter(m => m.ticketId === currentDetailId);
            updateTotalPrevisto(t, allParts);
            checkProposalEnabled(t, allParts);
            toast('Status atualizado!', '', 'success');
            viewTicket(currentDetailId);
        }

