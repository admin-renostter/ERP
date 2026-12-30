/* Relatorios (escritorio): aba de documentos (cobertura por cliente, envio, historico e exportacao). Parte 2 de 4; carregado depois de admin__reports.js, no mesmo escopo global. */
        // ─── Docs tab ───
        function fmtSize(bytes) {
            if (!bytes) return '—';
            if (bytes < 1024) return bytes + ' B';
            if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
            return (bytes / 1048576).toFixed(1) + ' MB';
        }

        let docClientsPopulated = false;
        function populateDocClients(clients) {
            if(docClientsPopulated) return;
            const selF = document.getElementById('docClientFilter');
            const selU = document.getElementById('updClient');
            const opts = clients.map(c => `<option value="${c.id}">${esc(c.fantasia || c.razaoSocial)}</option>`).join('');
            selF.innerHTML = '<option value="">Todos os clientes</option>' + opts;
            selU.innerHTML = '<option value="">Sem vínculo</option>' + opts;
            docClientsPopulated = true;
        }

        function loadDocs() {
            const allClients = db.get('clients');
            populateDocClients(allClients); // load dropdowns
            const activeClients = allClients.filter(c => c.status === 'ativo');
            const allDocs = db.get('documents');
            const clientsWithDoc = new Set(allDocs.map(d => d.clientId));
            const withDoc = activeClients.filter(c => clientsWithDoc.has(c.id)).length;
            const withoutDoc = activeClients.filter(c => !clientsWithDoc.has(c.id));
            const coverage = activeClients.length ? Math.round(withDoc / activeClients.length * 100) : 0;

            // KPIs
            document.getElementById('docKpis').innerHTML = [
                { label: 'Total de Documentos', value: allDocs.length, icon: '📎', cls: 'blue' },
                { label: 'Clientes c/ Documento', value: withDoc, icon: '✅', cls: 'green' },
                { label: 'Cobertura Digital', value: coverage + '%', icon: '📊', cls: coverage >= 80 ? 'green' : coverage >= 50 ? 'yellow' : 'red' },
                { label: 'Sem Documento', value: withoutDoc.length, icon: '⚠️', cls: 'red', title: 'Clientes ativos sem nenhum documento' },
            ].map(k => `<div class="kpi-card" ${k.title ? `title="${k.title}"` : ''}>
      <div class="kpi-info"><div class="kpi-label">${k.label}</div><div class="kpi-value">${k.value}</div></div>
      <div class="kpi-icon ${k.cls}" style="font-size:1.3rem">${k.icon}</div></div>`).join('');

            // Pending clients list
            const pendingEl = document.getElementById('docPendingList');
            document.getElementById('docPendingCount').textContent = `(${withoutDoc.length})`;
            pendingEl.innerHTML = withoutDoc.length ? withoutDoc.map(c => `
      <div class="rank-row">
        <div style="flex:1">
          <div style="font-weight:600;font-size:0.84rem">${esc(c.fantasia || c.razaoSocial)}</div>
          <div style="font-size:0.73rem;color:var(--text-muted)">${esc(c.contato || '')} · ${esc(c.email || '')}</div>
        </div>
        <a href="clients.html" class="btn btn-ghost btn-sm" style="font-size:0.75rem">Ver cliente →</a>
      </div>`).join('') : '<p style="color:var(--text-secondary);padding:16px 0;font-size:0.85rem;text-align:center">✅ Todos têm documentos!</p>';

            // Uploads chart — group by month
            const monthCounts = {};
            allDocs.forEach(d => {
                const m = d.createdAt ? d.createdAt.slice(0, 7) : 'Desconhecido';
                monthCounts[m] = (monthCounts[m] || 0) + 1;
            });
            const monthLabels = Object.keys(monthCounts).sort().slice(-6);
            const monthData = monthLabels.map(m => monthCounts[m]);
            if (window.chartDocUpInst) window.chartDocUpInst.destroy();
            const ctx = document.getElementById('chartDocUploads').getContext('2d');
            window.chartDocUpInst = new Chart(ctx, {
                type: 'bar',
                data: {
                    labels: monthLabels.map(m => { const [y, mo] = m.split('-'); return new Date(+y, +mo - 1).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }); }),
                    datasets: [{ data: monthData, backgroundColor: '#00AEEF', borderRadius: 6 }]
                },
                options: { ...CHART_OPTS('x'), plugins: { legend: { display: false } } }
            });

            // ─── Filtered Table ───
            const search = document.getElementById('docSearch').value.toLowerCase();
            const fClient = document.getElementById('docClientFilter').value;
            const fCat = document.getElementById('docCatFilter').value;
            const sDate = document.getElementById('docStart').value;
            const eDate = document.getElementById('docEnd').value;
            
            let filteredDocs = allDocs.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
            if (fClient) filteredDocs = filteredDocs.filter(d => d.clientId === fClient);
            if (fCat) filteredDocs = filteredDocs.filter(d => d.category === fCat);
            if (search) filteredDocs = filteredDocs.filter(d => 
                (d.name||'').toLowerCase().includes(search) || 
                (d.description||'').toLowerCase().includes(search)
            );
            if (sDate) {
                const sT = new Date(sDate + 'T00:00:00').getTime();
                filteredDocs = filteredDocs.filter(d => new Date(d.createdAt).getTime() >= sT);
            }
            if (eDate) {
                const eT = new Date(eDate + 'T23:59:59').getTime();
                filteredDocs = filteredDocs.filter(d => new Date(d.createdAt).getTime() <= eT);
            }

            const catColors = { 'contrato': 'blue', 'aditivo': 'orange', 'projeto': 'yellow', 'termo_aceite': 'green', 'diversos': 'gray' };

            document.getElementById('docHistoryTable').innerHTML = filteredDocs.length ? filteredDocs.map(d => `
      <tr>
        <td data-label="Arquivo">
          <div style="font-weight:600;font-size:0.85rem;color:var(--text-primary)">${esc(d.name)}</div>
          <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:2px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(d.description||'')}">${esc(d.description || '—')}</div>
        </td>
        <td data-label="Cliente" style="font-size:0.82rem;font-weight:500">${esc(d.clientName || '—')}</td>
        <td data-label="Categoria"><span class="badge badge-${catColors[d.category||'diversos']||'gray'}" style="text-transform:uppercase">${esc(d.category || 'DIVERSOS')}</span></td>
        <td data-label="Tamanho" class="td-muted">${fmtSize(d.sizeBytes)}</td>
        <td data-label="Enviado por" class="td-muted" style="font-size:0.78rem">${esc(d.uploadedByName || '—')}</td>
        <td data-label="Data / Hora" class="td-muted" style="font-size:0.8rem">
           <div>${fmt.date(d.createdAt)}</div>
           <div style="font-size:0.7rem">${new Date(d.createdAt).toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'})}</div>
        </td>
        <td data-label="Ações" style="text-align:right" class="td-actions">
           <button class="btn btn-ghost btn-sm btn-icon" title="Baixar" data-on-click="alert('Funcionalidade de Download. Arquivo Base64 indisponível no mock.')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg></button>
           ${isSuperadmin ? `<button class="btn btn-ghost btn-sm btn-icon" style="color:var(--danger)" data-on-click="deleteDoc('${d.id}')" title="Excluir"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>` : ''}
        </td>
      </tr>`).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:32px">Nenhum documento encontrado nos filtros selecionados.</td></tr>';
        }

        function openUploadDocModal() {
            document.getElementById('updFile').value = '';
            document.getElementById('updDesc').value = '';
            openModal('modalUploadDoc');
        }

        function submitUploadDoc() {
            const fileInput = document.getElementById('updFile');
            const desc = document.getElementById('updDesc').value.trim();
            const clientId = document.getElementById('updClient').value;
            const category = document.getElementById('updCat').value;

            if (!fileInput.files.length) return toast('Erro', 'Selecione um arquivo.', 'error');
            const file = fileInput.files[0];

            let clientName = '';
            if (clientId) {
                const c = db.get('clients').find(x => x.id === clientId);
                if (c) clientName = c.fantasia || c.razaoSocial;
            }

            const docObj = {
                id: utils.generateId(),
                name: file.name,
                description: desc,
                clientId: clientId || null,
                clientName: clientName || null,
                category: category || 'diversos',
                sizeBytes: file.size,
                uploadedByName: session.name || 'Admin',
                createdAt: new Date().toISOString()
            };

            const docs = db.get('documents');
            docs.push(docObj);
            db.set('documents', docs);

            // Audit
            logAudit('doc_upload', `Documento: ${file.name} (Cliente: ${clientName || 'Nenhum'})`);
            
            closeModal('modalUploadDoc');
            toast('Sucesso', 'Documento adicionado à base.', 'success');
            loadDocs();
        }

        function deleteDoc(id) {
            if (!isSuperadmin) return toast('Erro', 'Acesso negado', 'error');
            if (!confirm('Deseja realmente excluir este documento permanentemente?')) return;
            
            let docs = db.get('documents');
            const doc = docs.find(d => d.id === id);
            docs = docs.filter(d => d.id !== id);
            db.set('documents', docs);
            
            logAudit('doc_delete', `Excluiu doc: ${doc ? doc.name : id}`);
            toast('Excluído', 'Documento removido.', 'success');
            loadDocs();
        }

        function exportDocHistory() {
            // Respect current filters
            const search = document.getElementById('docSearch').value.toLowerCase();
            const fClient = document.getElementById('docClientFilter').value;
            const fCat = document.getElementById('docCatFilter').value;
            const sDate = document.getElementById('docStart').value;
            const eDate = document.getElementById('docEnd').value;
            
            let filteredDocs = db.get('documents').sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
            if (fClient) filteredDocs = filteredDocs.filter(d => d.clientId === fClient);
            if (fCat) filteredDocs = filteredDocs.filter(d => d.category === fCat);
            if (search) filteredDocs = filteredDocs.filter(d => (d.name||'').toLowerCase().includes(search) || (d.description||'').toLowerCase().includes(search));
            if (sDate) filteredDocs = filteredDocs.filter(d => new Date(d.createdAt).getTime() >= new Date(sDate + 'T00:00:00').getTime());
            if (eDate) filteredDocs = filteredDocs.filter(d => new Date(d.createdAt).getTime() <= new Date(eDate + 'T23:59:59').getTime());

            const data = filteredDocs.map(d => ({ arquivo: d.name, descricao: d.description || '', cliente: d.clientName || '', categoria: d.category || 'diversos', tamanho: fmtSize(d.sizeBytes), enviadoPor: d.uploadedByName || '', data: fmt.datetime(d.createdAt) }));
            exportCSV(data, 'documentos-filtrados-renostter.csv');
            toast('CSV exportado', 'Apenas os resultados visíveis foram baixados.', 'success');
        }


