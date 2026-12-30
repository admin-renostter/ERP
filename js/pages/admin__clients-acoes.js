/* Clientes: salvar, documentos do cliente, acesso ao portal, detalhe, status, exclusao e exportacao. Parte 2 de 3; carregado depois de admin__clients.js, no mesmo escopo global. */
        /* ─── Save Client ─── */
        function saveClient() {
            const razao = document.getElementById('fRazao').value.trim();
            const email = document.getElementById('fEmail').value.trim();
            const cnpj = document.getElementById('fCnpj').value.trim();
            const contato = document.getElementById('fContato').value.trim();
            if (!razao || !email || !cnpj || !contato) { toast('Campos obrigatórios', 'Preencha Razão Social, CNPJ, E-mail e Contato.', 'error'); return; }

            // Check if any files are still reading
            if (pendingDocs.some(p => p.base64 === null)) { toast('Aguarde', 'Arquivos ainda sendo processados...', 'warning'); return; }

            const servicos = [...document.querySelectorAll('.svc-check:checked')].map(cb => cb.value);
            const data = {
                razaoSocial: razao, fantasia: document.getElementById('fFantasia').value.trim(),
                cnpj, email, telefone: document.getElementById('fTelefone').value.trim(),
                celular: document.getElementById('fCelular').value.trim(), contato, cargo: document.getElementById('fCargo').value.trim(),
                situacaoCadastral: document.getElementById('fSituacao').value.trim(),
                status: document.getElementById('fStatus').value, cep: document.getElementById('fCep').value.trim(),
                logradouro: document.getElementById('fLogradouro').value.trim(), numero: document.getElementById('fNumero').value.trim(),
                complemento: document.getElementById('fCompl').value.trim(), bairro: document.getElementById('fBairro').value.trim(),
                cidade: document.getElementById('fCidade').value.trim(), uf: document.getElementById('fUf').value,
                observacoes: document.getElementById('fObs').value.trim(), servicos,
                nascimento: cnpj.replace(/\D/g, '').length === 11 ? (document.getElementById('fNascimento').value || null) : null,
                genero: cnpj.replace(/\D/g, '').length === 11 ? (document.getElementById('fGenero').value || null) : null
            };

            let clientId;
            if (editingId) {
                db.update('clients', editingId, data);
                clientId = editingId;
                toast('Cliente atualizado', 'Dados salvos com sucesso.', 'success');
            } else {
                const inserted = db.insert('clients', data);
                clientId = inserted.id;
                toast('Cliente cadastrado', 'Novo cliente adicionado.', 'success');
            }

            // Save pending documents
            pendingDocs.forEach(p => {
                const clientName = data.fantasia || data.razaoSocial;
                db.insert('documents', {
                    clientId, clientName,
                    name: p.name,
                    description: p.description.trim(),
                    type: p.file.type,
                    sizeBytes: p.file.size,
                    data: p.base64,
                    uploadedBy: session.userId,
                    uploadedByName: session.name,
                    updatedAt: new Date().toISOString()
                });
                logAudit('doc_upload', `Upload de "${p.name}" para cliente "${clientName}" (${clientId})`);
            });

            if (pendingDocs.length > 0) {
                toast(`${pendingDocs.length} documento${pendingDocs.length > 1 ? 's' : ''} salvo${pendingDocs.length > 1 ? 's' : ''}`, '', 'success');
            }

            pendingDocs = [];
            closeModal('modalClient');
            loadKpis(); renderTable(); editingId = null;
        }

        /* ─── Download doc ─── */
        function downloadDoc(docId) {
            const d = db.find('documents', docId);
            if (!d || !d.data) { toast('Sem arquivo', 'Este documento demo não possui arquivo real para download.', 'warning'); return; }
            const a = document.createElement('a');
            a.href = d.data;
            a.download = d.name;
            a.click();
            logAudit('doc_download', `Download de "${d.name}" do cliente "${d.clientName}"`);
        }

        /* ─── Replace doc ─── */
        let replacingDocId = null, replacingClientId = null;
        function startReplaceDoc(docId, clientId) {
            replacingDocId = docId;
            replacingClientId = clientId;
            document.getElementById('replaceFileInput').click();
        }
        document.getElementById('replaceFileInput').addEventListener('change', function () {
            const file = this.files[0];
            if (!file) return;
            if (!ALLOWED_TYPES.includes(file.type)) { toast('Tipo não permitido', 'Use PDF, DOC, DOCX, ODT, JPG ou PNG.', 'error'); return; }
            if (file.size > MAX_FILE_BYTES) { toast('Arquivo muito grande', 'Máximo de 5MB.', 'error'); return; }
            const d = db.find('documents', replacingDocId);
            const reader = new FileReader();
            reader.onload = (e) => {
                db.update('documents', replacingDocId, {
                    name: file.name, type: file.type, sizeBytes: file.size,
                    data: e.target.result, uploadedBy: session.userId,
                    uploadedByName: session.name,
                    updatedAt: new Date().toISOString()
                });
                logAudit('doc_replace', `Substituiu "${d?.name}" por "${file.name}" no cliente "${d?.clientName}"`);
                toast('Documento substituído', file.name, 'success');
                renderSavedDocsInModal(replacingClientId);
                loadKpis(); renderTable();
            };
            reader.readAsDataURL(file);
            this.value = '';
        });

        /* ─── Delete saved doc ─── */
        function deleteDoc(docId, clientId) {
            const d = db.find('documents', docId);
            document.getElementById('confirmIcon').textContent = '🗑';
            document.getElementById('confirmTitle').textContent = 'Excluir Documento?';
            document.getElementById('confirmText').textContent = `"${d?.name}" será excluído permanentemente. Esta ação não pode ser desfeita.`;
            document.getElementById('confirmBtn').textContent = 'Excluir';
            document.getElementById('confirmBtn').onclick = () => {
                db.delete('documents', docId);
                logAudit('doc_delete', `Excluiu "${d?.name}" do cliente "${d?.clientName}"`);
                toast('Documento excluído', '', 'success');
                closeModal('modalConfirm');
                renderSavedDocsInModal(clientId);
                loadKpis(); renderTable();
            };
            openModal('modalConfirm');
        }

        /* ─── View Client Detail ─── */
        // Acesso do cliente ao portal (/crm/portal/): o cliente acompanha ali os
        // chamados abertos pela equipe e abre novos. A senha temporaria e gerada
        // pelo servidor e mostrada uma unica vez para o admin repassar.
        async function carregarAcessoPortal(id) {
            const box = document.getElementById('paResult'); if (!box) return;
            try {
                const j = await Http.get('/api/portal/admin/users');
                const ativos = (j.data || []).filter(u => u.cliente_id === id);
                box.textContent = ativos.length
                    ? 'Já tem acesso: ' + ativos.map(u => u.email + (u.ativo ? '' : ' (desativado)')).join(', ')
                    : 'Este cliente ainda não tem acesso ao portal.';
            } catch (e) { box.textContent = 'Não foi possível verificar o acesso ao portal: ' + e.message; }
        }
        async function criarAcessoPortal(id) {
            const email = (document.getElementById('paEmail').value || '').trim();
            const box = document.getElementById('paResult');
            const btn = document.getElementById('paBtn');
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('E-mail inválido', 'Informe o e-mail que o cliente vai usar para entrar.', 'error'); return; }
            btn.disabled = true;
            try {
                const j = await Http.post('/api/portal/admin/users', { clienteId: id, email });
                box.innerHTML = 'Acesso criado para <b>' + esc(email) + '</b>. Senha temporária: <code style="user-select:all">' + esc(j.data.tempPassword) + '</code><br>Envie ao cliente junto com o endereço ' + esc(location.origin + '/crm/portal/') + ' e peça para trocar a senha no primeiro acesso. Ela não será mostrada de novo.';
                toast('Acesso criado', 'O cliente já pode entrar no portal.', 'success');
            } catch (e) {
                toast('Não foi possível criar o acesso', e.message, 'error');
                box.textContent = 'Erro: ' + e.message;
            } finally { btn.disabled = false; }
        }
        function viewDetail(id) {
            const c = db.find('clients', id); if (!c) return;
            const contracts = db.findBy('contracts', 'clientId', id);
            const tickets = db.findBy('tickets', 'clientId', id);
            const docs = db.get('documents').filter(d => d.clientId === id);

            document.getElementById('detailTitle').textContent = c.fantasia || c.razaoSocial;
            document.getElementById('detailBody').innerHTML = `
    <div class="tabs">
      <button class="tab-btn active" data-on-click="switchTab('dtInfo',this)">Informações</button>
      <button class="tab-btn" data-on-click="switchTab('dtContratos',this)">Contratos (${contracts.length})</button>
      <button class="tab-btn" data-on-click="switchTab('dtChamados',this)">Chamados (${tickets.length})</button>
      <button class="tab-btn" data-on-click="switchTab('dtFinanceiro',this)">Financeiro</button>
      <button class="tab-btn" data-on-click="switchTab('dtDocs',this)">📎 Documentos (${docs.length})</button>
    </div>
    <div class="tab-panel active" id="dtInfo">
      <div class="form-grid" style="margin-top:8px">
        ${[['Razão Social', c.razaoSocial], ['Situação Cadastral', c.situacaoCadastral || '—'], ['CNPJ/CPF', c.cnpj], ['E-mail', c.email], ['Telefone', c.telefone || '—'], ['Celular', c.celular || '—'], ['Contato', c.contato], ['Cargo', c.cargo || '—'], ['Endereço', [c.logradouro, c.numero, c.bairro, c.cidade, c.uf].filter(Boolean).join(', ') || '—'], ['Serviços', (c.servicos || []).join(', ') || '—'], ['Observações', c.observacoes || '—']].map(([l, v]) => `
          <div class="form-group"><label class="form-label">${l}</label><div style="font-size:0.875rem;padding:8px 0;border-bottom:1px solid var(--border)">${esc(v)}</div></div>`).join('')}
      </div>
      <div style="display:flex;gap:8px;margin-top:16px">
        <button class="btn btn-ghost btn-sm" data-on-click="closeModal('modalDetail');editClient('${id}')">✏️ Editar</button>
        <button class="btn btn-ghost btn-sm" data-on-click="closeModal('modalDetail');toggleStatus('${id}','${c.status}')">${c.status === 'ativo' ? '⏸ Inativar' : '▶️ Reativar'}</button>
      </div>
      <div style="margin-top:20px;padding-top:14px;border-top:1px solid var(--border)">
        <label class="form-label" for="paEmail">Acesso ao Portal do Cliente</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <input class="form-input" id="paEmail" type="email" style="flex:1;min-width:200px" value="${esc(c.email || '')}" placeholder="email do cliente" />
          <button class="btn btn-primary btn-sm" id="paBtn" data-on-click="criarAcessoPortal('${id}')">Criar acesso</button>
        </div>
        <div id="paResult" style="font-size:0.8rem;margin-top:8px;color:var(--text-secondary)">Verificando acesso…</div>
      </div>
    </div>
    <div class="tab-panel" id="dtContratos">
      ${contracts.length ? contracts.map(ct => `
        <div class="alert-row" style="margin-top:10px">
          <div class="alert-info">
            <div class="alert-id">${ct.type?.toUpperCase()} · SLA ${ct.slaH}h</div>
            <div class="alert-name">${ct.description || 'Contrato'}</div>
            <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:4px">${fmt.date(ct.startDate)} → ${fmt.date(ct.endDate)} · ${fmt.currency(ct.value)}/ano</div>
          </div>
          ${badgeContractType(ct.type)}
        </div>`).join('') : '<p style="color:var(--text-secondary);padding:20px 0">Nenhum contrato vinculado.</p>'}
    </div>
    <div class="tab-panel" id="dtChamados">
      ${tickets.length ? tickets.map(t => `
        <div class="alert-row" style="margin-top:10px;cursor:pointer" data-on-click="location.href='tickets.html'">
          <div class="alert-info">
            <div class="alert-id">${t.num}</div>
            <div class="alert-name">${esc(t.title)}</div>
            <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:4px">${fmt.relative(t.createdAt)}</div>
          </div>
          ${badgeTicketStatus(t.status)}
        </div>`).join('') : '<p style="color:var(--text-secondary);padding:20px 0">Nenhum chamado registrado.</p>'}
    </div>
    <div class="tab-panel" id="dtFinanceiro">
      <div style="margin-top:10px">
        ${(function () {
                    const trans = db.get('financial_transactions').filter(t => t.clientId === id);
                    if (!trans.length) return '<p style="color:var(--text-secondary);padding:20px 0">Nenhuma movimentação financeira.</p>';
                    return `
            <div class="table-wrapper">
              <table style="font-size:0.85rem">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Descrição</th>
                    <th>Status</th>
                    <th style="text-align:right">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  ${trans.map(t => `
                    <tr>
                      <td class="td-muted">${fmt.date(t.payDate || t.dueDate)}</td>
                      <td>${esc(t.description)}</td>
                      <td><span class="badge ${t.status === 'pago' ? 'badge-green' : (t.status === 'vencido' ? 'badge-red' : 'badge-yellow')}">${t.status}</span></td>
                      <td style="text-align:right; font-weight:600; color:${t.type === 'receita' ? 'var(--green)' : 'var(--red)'}">
                        ${t.type === 'receita' ? '+' : '-'} ${fmt.currency(t.value)}
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
              <div style="margin-top:10px; text-align:right">
                <a href="financeiro.html" class="btn btn-ghost btn-sm">Ir para Financeiro →</a>
              </div>
            </div>`;
                })()}
      </div>
    </div>
    <div class="tab-panel" id="dtDocs">
      <div style="display:flex;justify-content:space-between;align-items:center;margin:12px 0 16px">
        <span style="font-size:0.82rem;color:var(--text-secondary)">${docs.length} documento${docs.length !== 1 ? 's' : ''} anexado${docs.length !== 1 ? 's' : ''}</span>
        <button class="btn btn-primary btn-sm" data-on-click="closeModal('modalDetail');editClient('${id}');setTimeout(()=>document.querySelector('[data-on-click*=tabDocs]')?.click(),200)">+ Adicionar Documento</button>
      </div>
      ${docs.length ? `<div class="doc-saved-list">${docs.map(d => `
        <div class="doc-saved-item">
          <div class="doc-icon">${fileIcon(d.type)}</div>
          <div class="doc-meta">
            <div class="doc-filename" title="${esc(d.name)}">${esc(d.name)}</div>
            <div class="doc-desc-label">${esc(d.description || '—')}</div>
            <div class="doc-sub">${fmtSize(d.sizeBytes)} · ${fmt.datetime(d.createdAt)} · por ${esc(d.uploadedByName || '—')}</div>
            ${!d.data ? '<div class="doc-seed-notice">📌 Documento demo — sem arquivo real</div>' : ''}
          </div>
          <div class="doc-saved-actions">
            ${d.data ? `<button class="btn btn-ghost btn-sm" data-on-click="downloadDoc('${d.id}')" title="Download">⬇️ Baixar</button>` : ''}
            <button class="btn btn-danger btn-sm" data-on-click="deleteDoc('${d.id}','${id}')" title="Excluir">🗑</button>
          </div>
        </div>`).join('')}
      </div>` : '<div class="doc-empty"><div class="doc-empty-icon">📂</div><p>Nenhum documento anexado.</p><p style="font-size:0.78rem;color:var(--text-muted);margin-top:4px">Clique em "+ Adicionar Documento" para salvar o contrato digitalizado.</p></div>'}
    </div>`;
            openModal('modalDetail');
            carregarAcessoPortal(id);
        }

        /* ─── Toggle Status ─── */
        function toggleStatus(id, current) {
            const newStatus = current === 'ativo' ? 'inativo' : 'ativo';
            const client = db.find('clients', id);
            document.getElementById('confirmIcon').textContent = newStatus === 'inativo' ? '⏸' : '▶️';
            document.getElementById('confirmTitle').textContent = newStatus === 'inativo' ? 'Inativar Cliente' : 'Reativar Cliente';
            document.getElementById('confirmText').textContent = `Deseja ${newStatus === 'inativo' ? 'inativar' : 'reativar'} "${client?.fantasia || client?.razaoSocial}"? Os dados e documentos serão preservados.`;
            document.getElementById('confirmBtn').textContent = newStatus === 'inativo' ? 'Inativar' : 'Reativar';
            document.getElementById('confirmBtn').onclick = () => {
                db.update('clients', id, { status: newStatus });
                toast(newStatus === 'inativo' ? 'Cliente inativado' : 'Cliente reativado', '', 'success');
                closeModal('modalConfirm'); loadKpis(); renderTable();
            };
            openModal('modalConfirm');
        }

        /* ─── Delete Client ─── */
        function deleteClient(id) {
            const c = db.find('clients', id);
            const docCount = db.get('documents').filter(d => d.clientId === id).length;
            document.getElementById('confirmIcon').textContent = '🗑';
            document.getElementById('confirmTitle').textContent = 'Excluir Cliente';
            document.getElementById('confirmText').textContent = `Tem certeza que deseja excluir "${c?.fantasia || c?.razaoSocial}"?${docCount ? ` ${docCount} documento(s) serão também excluídos.` : ''} Esta ação não pode ser desfeita.`;
            document.getElementById('confirmBtn').textContent = 'Excluir permanentemente';
            document.getElementById('confirmBtn').onclick = () => {
                // Remove attached docs
                db.get('documents').filter(d => d.clientId === id).forEach(d => db.delete('documents', d.id));
                db.delete('clients', id);
                logAudit('client_delete', `Excluiu cliente "${c?.fantasia || c?.razaoSocial}" e ${docCount} documento(s).`);
                toast('Cliente excluído', '', 'success');
                closeModal('modalConfirm'); loadKpis(); renderTable();
            };
            openModal('modalConfirm');
        }

        /* ─── Export CSV ─── */
        function exportClients() {
            const docs = db.get('documents');
            const clientsWithDoc = new Set(docs.map(d => d.clientId));
            const data = getFiltered().map(c => ({
                razaoSocial: c.razaoSocial, fantasia: c.fantasia || '', cnpj: c.cnpj,
                email: c.email, contato: c.contato, status: c.status,
                cidade: c.cidade || '', cadastro: fmt.date(c.createdAt),
                documentos: clientsWithDoc.has(c.id) ? 'Sim' : 'Não'
            }));
            exportCSV(data, 'clientes-renostter.csv');
            toast('CSV exportado', 'Arquivo salvo na pasta de downloads.', 'success');
        }

        /* ─── Tab switching ─── */
        function switchTab(panelId, btn) {
            const parent = btn?.parentElement;
            parent?.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            btn?.classList.add('active');
            const container = document.getElementById(panelId)?.parentElement;
            container?.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
            document.getElementById(panelId)?.classList.add('active');
        }

