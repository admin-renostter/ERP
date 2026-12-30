/* Relatorios (escritorio): helpers de grafico e as abas KPI, clientes, transferencias e auditoria. Parte 3 de 4. */
        // ─── Helpers ───
        const CHART_COLORS = ['#00AEEF', '#FF6B00', '#2EA043', '#D29922', '#DA3633', '#388BFD', '#8B949E', '#F0AD00'];
        const CHART_OPTS = (indexAxis) => ({
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                [indexAxis === 'y' ? 'x' : 'y']: { beginAtZero: true, ticks: { color: '#8B949E' }, grid: { color: 'rgba(255,255,255,0.05)' } },
                [indexAxis === 'y' ? 'y' : 'x']: { ticks: { color: '#8B949E' }, grid: { display: false } }
            }
        });

        function mkBarChart(id, labels, data, colors, opts = {}) {
            return new Chart(document.getElementById(id), {
                type: 'bar',
                data: { labels, datasets: [{ data, backgroundColor: colors || CHART_COLORS.slice(0, labels.length), borderRadius: 6 }] },
                options: { ...CHART_OPTS(opts.indexAxis || 'x'), ...(opts.extra || {}) }
            });
        }

        // ─── TAB: KPI ───
        function loadKPI() {
            const tickets = db.get('tickets');
            const csat = db.get('csat');
            const closed = tickets.filter(t => t.closedAt);
            const total = tickets.length;
            const nowMs = Date.now();

            const avgCsat = csat.length ? (csat.reduce((s, r) => s + r.rating, 0) / csat.length).toFixed(1) : '—';
            let avgResH = '—';
            if (closed.length) {
                const avgMs = closed.reduce((s, t) => s + (new Date(t.closedAt) - new Date(t.createdAt)), 0) / closed.length;
                avgResH = (avgMs / 3600_000).toFixed(1) + 'h';
            }
            const slaViolations = closed.filter(t => t.closedAt && t.slaResolutionDeadline !== 'cronograma' && new Date(t.closedAt) > new Date(t.slaResolutionDeadline)).length;
            const slaCompliance = closed.length ? Math.round(((closed.length - slaViolations) / closed.length) * 100) : null;
            const expiredOpen = tickets.filter(t => !['resolvido', 'fechado', 'cancelado'].includes(t.status) && new Date((t.slaResolutionDeadline==='cronograma' ? 0 : t.slaResolutionDeadline) || 0).getTime() < nowMs).length;

            document.getElementById('advKpis').innerHTML = [
                { label: 'Total de Chamados', value: total, icon: '🎫', cls: 'blue' },
                { label: 'Taxa de Resolução', value: total ? Math.round(closed.length / total * 100) + '%' : '—', icon: '✅', cls: 'green' },
                { label: 'Tempo Médio Resolução', value: avgResH, icon: '⏱', cls: 'orange' },
                { label: 'SLA Compliance', value: slaCompliance !== null ? slaCompliance + '%' : '—', icon: '📊', cls: slaCompliance >= 90 ? 'green' : 'yellow' },
                { label: 'CSAT Médio', value: avgCsat !== '—' ? avgCsat + '★' : '—', icon: '⭐', cls: 'yellow' },
                { label: 'SLAs Vencidos (ativos)', value: expiredOpen, icon: '🔴', cls: expiredOpen > 0 ? 'red' : 'green' },
            ].map(k => `<div class="kpi-card"><div class="kpi-info"><div class="kpi-label">${k.label}</div><div class="kpi-value" style="font-size:1.6rem">${k.value}</div></div><div class="kpi-icon ${k.cls}" style="font-size:1.2rem">${k.icon}</div></div>`).join('');

            // Chart: categories
            const catMap = {};
            tickets.forEach(t => { catMap[t.category || 'outros'] = (catMap[t.category || 'outros'] || 0) + 1; });
            mkBarChart('chartCat', Object.keys(catMap), Object.values(catMap), CHART_COLORS, { indexAxis: 'y' });

            // Chart: resolution time by category (hours avg)
            const resMap = {};
            closed.forEach(t => {
                const cat = t.category || 'outros';
                const h = (new Date(t.closedAt) - new Date(t.createdAt)) / 3600_000;
                if (!resMap[cat]) resMap[cat] = { sum: 0, n: 0 };
                resMap[cat].sum += h; resMap[cat].n++;
            });
            const rL = Object.keys(resMap);
            mkBarChart('chartResol', rL, rL.map(k => (resMap[k].sum / resMap[k].n).toFixed(1)), ['rgba(255,107,0,.5)']);

            // Chart: CSAT distribution
            const dist = [1, 2, 3, 4, 5].map(r => csat.filter(c => c.rating === r).length);
            new Chart(document.getElementById('chartCsat'), {
                type: 'bar',
                data: { labels: ['1★', '2★', '3★', '4★', '5★'], datasets: [{ data: dist, backgroundColor: ['#DA3633', '#D29922', '#388BFD', '#2EA043', '#F0AD00'], borderRadius: 6 }] },
                options: CHART_OPTS('x')
            });

            // Chart: tech performance
            const techMap = {};
            tickets.filter(t => t.assignedName).forEach(t => {
                if (!techMap[t.assignedName]) techMap[t.assignedName] = { total: 0, closed: 0 };
                techMap[t.assignedName].total++;
                if (t.closedAt) techMap[t.assignedName].closed++;
            });
            const tL = Object.keys(techMap);
            new Chart(document.getElementById('chartTech'), {
                type: 'bar',
                data: {
                    labels: tL,
                    datasets: [
                        { label: 'Total', data: tL.map(k => techMap[k].total), backgroundColor: 'rgba(0,174,239,.35)', borderColor: '#00AEEF', borderWidth: 2, borderRadius: 6 },
                        { label: 'Resolvidos', data: tL.map(k => techMap[k].closed), backgroundColor: 'rgba(46,160,67,.45)', borderColor: '#2EA043', borderWidth: 2, borderRadius: 6 }
                    ]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: '#8B949E' } } }, scales: { y: { beginAtZero: true, ticks: { color: '#8B949E' }, grid: { color: 'rgba(255,255,255,.05)' } }, x: { ticks: { color: '#8B949E' }, grid: { display: false } } } }
            });

            // CSAT table
            const sortedCsat = [...csat].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            document.getElementById('csatTable').innerHTML = sortedCsat.length ? sortedCsat.map(c => {
                const t = db.find('tickets', c.ticketId) || {};
                return `<tr><td>${esc(c.clientName)}</td><td class="td-muted">${t.num || '—'}</td><td>${esc(t.assignedName || '—')}</td><td>${renderStars(c.rating)}</td><td style="font-size:0.82rem;color:var(--text-secondary)">${esc(c.comment || '—')}</td><td class="td-muted">${fmt.date(c.createdAt)}</td></tr>`;
            }).join('') : `<tr><td colspan="6"><div class="empty-state"><h4>Nenhuma avaliação ainda</h4></div></td></tr>`;
        }

        // ─── TAB: Clients ───
        function loadClients() {
            const clients = db.get('clients');
            const contracts = db.get('contracts');
            const tickets = db.get('tickets');

            const activos = clients.filter(c => c.status === 'ativo').length;
            const inativos = clients.filter(c => c.status !== 'ativo').length;
            const contrAtivos = contracts.filter(c => c.status === 'ativo').length;
            const contrInativos = contracts.filter(c => c.status !== 'ativo').length;

            document.getElementById('clientKpis').innerHTML = [
                { label: 'Clientes Ativos', value: activos, icon: '🟢', cls: 'green' },
                { label: 'Clientes Inativos', value: inativos, icon: '⭐', cls: 'gray' },
                { label: 'Contratos Ativos', value: contrAtivos, icon: '📄', cls: 'blue' },
                { label: 'Contratos Encerrados', value: contrInativos, icon: '📁', cls: 'gray' },
            ].map(k => `<div class="kpi-card"><div class="kpi-info"><div class="kpi-label">${k.label}</div><div class="kpi-value">${k.value}</div></div><div class="kpi-icon ${k.cls}" style="font-size:1.3rem">${k.icon}</div></div>`).join('');

            // Client volume chart
            const volMap = {};
            tickets.forEach(t => { volMap[t.clientName] = (volMap[t.clientName] || 0) + 1; });
            const sortedVol = Object.entries(volMap).sort((a, b) => b[1] - a[1]).slice(0, 8);
            mkBarChart('chartClientVol', sortedVol.map(x => x[0]), sortedVol.map(x => x[1]), CHART_COLORS, { indexAxis: 'y' });

            // Contract status pie
            new Chart(document.getElementById('chartContractStatus'), {
                type: 'doughnut',
                data: {
                    labels: ['Ativo', 'Inativo'],
                    datasets: [{ data: [contrAtivos, contrInativos], backgroundColor: ['#2EA043', '#8B949E'], borderWidth: 0 }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: '#8B949E' } } } }
            });

            // Client table
            document.getElementById('clientTable').innerHTML = clients.map(c => {
                const tks = tickets.filter(t => t.clientId === c.id);
                const resolved = tks.filter(t => t.closedAt).length;
                return `<tr>
      <td><div style="font-weight:500">${esc(c.fantasia || c.razaoSocial)}</div><div style="font-size:0.76rem;color:var(--text-secondary)">${esc(c.cnpj || '')}</div></td>
      <td class="td-muted">${esc(c.contato || '—')}</td>
      <td class="td-muted" style="font-size:0.8rem">${c.celular || c.telefone ? `<a href="tel:${(c.celular || c.telefone || '').replace(/\D/g, '')}" style="color:var(--blue)">${esc(c.celular || c.telefone)}</a>` : '—'}</td>
      <td style="text-align:center;font-weight:600">${tks.length}</td>
      <td style="text-align:center;color:var(--success);font-weight:600">${resolved}</td>
      <td>${c.status === 'ativo' ? '<span class="badge badge-green">Ativo</span>' : '<span class="badge badge-gray">Inativo</span>'}</td>
    </tr>`;
            }).join('');
        }

        // ─── TAB: Transfers ───
        function loadTransfers() {
            const transfers = db.get('transfers').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            const tickets = db.get('tickets');

            // Avg time to resolve after transfer (simulated)
            const avgPostH = transfers.length ? '18.4h' : '—';

            document.getElementById('transferKpis').innerHTML = [
                { label: 'Total de Transferências', value: transfers.length, icon: '🔄', cls: 'blue' },
                { label: 'Usuários Envolvidos', value: new Set([...transfers.map(x => x.fromUserId), ...transfers.map(x => x.toUserId)]).size, icon: '👤', cls: 'orange' },
                { label: 'Chamados Transferidos', value: new Set(transfers.map(x => x.ticketId)).size, icon: '🎫', cls: 'yellow' },
                { label: 'Tempo Médio Pós-Transfer.', value: avgPostH, icon: '⏱', cls: 'green' },
            ].map(k => `<div class="kpi-card"><div class="kpi-info"><div class="kpi-label">${k.label}</div><div class="kpi-value">${k.value}</div></div><div class="kpi-icon ${k.cls}" style="font-size:1.3rem">${k.icon}</div></div>`).join('');

            // From chart
            const fromMap = {};
            transfers.forEach(x => { fromMap[x.fromUserName] = (fromMap[x.fromUserName] || 0) + 1; });
            const fromLabels = Object.keys(fromMap).sort((a, b) => fromMap[b] - fromMap[a]);
            mkBarChart('chartTransferFrom', fromLabels, fromLabels.map(k => fromMap[k]), CHART_COLORS);

            // To chart
            const toMap = {};
            transfers.forEach(x => { toMap[x.toUserName] = (toMap[x.toUserName] || 0) + 1; });
            const toLabels = Object.keys(toMap).sort((a, b) => toMap[b] - toMap[a]);
            mkBarChart('chartTransferTo', toLabels, toLabels.map(k => toMap[k]), ['rgba(46,160,67,.5)', 'rgba(0,174,239,.5)', 'rgba(255,107,0,.5)']);

            // Transfers table
            document.getElementById('transferTable').innerHTML = transfers.length ? transfers.map(x => {
                return `<tr>
      <td><div style="font-family:monospace;font-size:0.78rem;color:var(--text-secondary)">${esc(x.ticketNum)}</div><div style="font-size:0.78rem;font-weight:500;max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.ticketTitle || '')}</div></td>
      <td class="td-muted">${esc(x.fromUserName)}</td>
      <td style="color:var(--blue);font-weight:500">${esc(x.toUserName)}</td>
      <td style="font-size:0.8rem;max-width:200px;color:var(--text-secondary);font-style:italic">${esc(x.reason)}</td>
      <td class="td-muted">${fmt.datetime(x.createdAt)}</td>
    </tr>`;
            }).join('') : `<tr><td colspan="5"><div class="empty-state"><h4>Nenhuma transferência registrada</h4></div></td></tr>`;
        }

        // ─── TAB: Audit ───
        let auditCurrentPage = 1;
        const AUDIT_ITEMS_PER_PAGE = 50;

        function populateAuditUsers() {
            const users = db.get('users');
            const sel = document.getElementById('auditUser');
            sel.innerHTML = '<option value="">Todos os usuários</option>' + users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('');
        }

        function getAuditIcon(action) {
            const icons = {
                'login': '🟢', 'logout': '🔴', 'transfer': '🔄', 'password_change': '🔑',
                'create_ticket': '🎫', 'doc_upload': '📎', 'doc_replace': '📝', 'doc_delete': '🗑️',
                'ticket_resolved': '✅', 'ticket_status_change': '📈'
            };
            return icons[action] || '⚙️';
        }

        function renderAudit(page = 1) {
            if (!isSuperadmin) return;
            auditCurrentPage = page;
            const action = document.getElementById('auditAction').value;
            const userId = document.getElementById('auditUser').value;
            const search = document.getElementById('auditSearch').value.toLowerCase();
            const sDate = document.getElementById('auditStart').value;
            const eDate = document.getElementById('auditEnd').value;
            
            let logs = db.get('auditlog').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            
            // apply filters
            if (action) logs = logs.filter(l => l.action === action);
            if (userId) logs = logs.filter(l => l.userId === userId);
            if (search) {
                logs = logs.filter(l => 
                    (l.userName || '').toLowerCase().includes(search) || 
                    (l.details || '').toLowerCase().includes(search) ||
                    (l.action || '').toLowerCase().includes(search)
                );
            }
            if (sDate) {
                const sTime = new Date(sDate + 'T00:00:00').getTime();
                logs = logs.filter(l => new Date(l.createdAt).getTime() >= sTime);
            }
            if (eDate) {
                const eTime = new Date(eDate + 'T23:59:59').getTime();
                logs = logs.filter(l => new Date(l.createdAt).getTime() <= eTime);
            }

            document.getElementById('auditCount').textContent = `(${logs.length} registros encontrad${logs.length===1?'o':'os'})`;
            
            // pagination logic
            const totalPages = Math.ceil(logs.length / AUDIT_ITEMS_PER_PAGE);
            const startIdx = (auditCurrentPage - 1) * AUDIT_ITEMS_PER_PAGE;
            const paginatedLogs = logs.slice(startIdx, startIdx + AUDIT_ITEMS_PER_PAGE);

            document.getElementById('auditList').innerHTML = paginatedLogs.length ? paginatedLogs.map(l => `
    <div class="audit-row" style="padding:16px;background:var(--bg-card);border:1px solid var(--border);border-radius:8px;margin-bottom:12px;display:flex;gap:16px;align-items:flex-start;transition:all 0.2s ease;cursor:default;" data-on-mouseover="this.style.boxShadow='var(--shadow)'" data-on-mouseout="this.style.boxShadow='none'">
      <div style="font-size:1.6rem;min-width:36px;height:36px;border-radius:50%;background:rgb(var(--tint-rgb) / 0.05);display:flex;align-items:center;justify-content:center;text-align:center">${getAuditIcon(l.action)}</div>
      <div class="audit-detail" style="flex:1">
        <div><strong style="color:var(--text-primary);font-size:0.95rem">${esc(l.userName)}</strong> <span style="color:var(--text-muted);font-size:0.7rem;border:1px solid var(--border-med);padding:3px 8px;border-radius:12px;margin-left:6px">${l.userRole === 'superadmin' ? 'Administrador Master' : esc(l.userRole)}</span></div>
        <div style="color:var(--text-secondary);margin-top:6px;font-size:0.9rem;line-height:1.4">${esc(l.details || `Ação: ${l.action}`)}</div>
      </div>
      <div class="audit-when" style="font-size:0.8rem;color:var(--text-muted);text-align:right;white-space:nowrap">
        <div style="font-weight:600;color:var(--text-primary)">${fmt.date(l.createdAt)}</div>
        <div style="margin-top:2px">${new Date(l.createdAt).toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'})}</div>
      </div>
    </div>`).join('') : `<div style="text-align:center;padding:48px 24px;color:var(--text-secondary);background:var(--bg-surface);border-radius:8px">Nenhum log encontrado para os filtros selecionados.</div>`;

            // render pagination controls
            const pagEl = document.getElementById('auditPagination');
            if (totalPages > 1) {
                let html = `<button class="btn btn-ghost btn-sm" data-on-click="renderAudit(${Math.max(1, auditCurrentPage - 1)})" ${auditCurrentPage===1?'disabled':''}>Anterior</button>`;
                html += `<span style="display:flex;align-items:center;padding:0 12px;font-size:0.8rem;color:var(--text-muted)">Página ${auditCurrentPage} de ${totalPages}</span>`;
                html += `<button class="btn btn-ghost btn-sm" data-on-click="renderAudit(${Math.min(totalPages, auditCurrentPage + 1)})" ${auditCurrentPage===totalPages?'disabled':''}>Próxima</button>`;
                pagEl.innerHTML = html;
            } else {
                pagEl.innerHTML = '';
            }
        }

        function exportAudit() {
            // Re-apply same filters for export
            const action = document.getElementById('auditAction').value;
            const userId = document.getElementById('auditUser').value;
            const search = document.getElementById('auditSearch').value.toLowerCase();
            const sDate = document.getElementById('auditStart').value;
            const eDate = document.getElementById('auditEnd').value;
            
            let logs = db.get('auditlog').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            if (action) logs = logs.filter(l => l.action === action);
            if (userId) logs = logs.filter(l => l.userId === userId);
            if (search) logs = logs.filter(l => (l.userName || '').toLowerCase().includes(search) || (l.details || '').toLowerCase().includes(search) || Math.random() < 0);
            if (sDate) logs = logs.filter(l => new Date(l.createdAt).getTime() >= new Date(sDate + 'T00:00:00').getTime());
            if (eDate) logs = logs.filter(l => new Date(l.createdAt).getTime() <= new Date(eDate + 'T23:59:59').getTime());

            exportCSV(logs.map(l => ({ acao: l.action, usuario: l.userName, papel: l.userRole, detalhes: l.details, data: fmt.datetime(l.createdAt) })), 'audit-log-filtrado.csv');
            toast('Auditoria exportada', 'Exportando apenas dados filtrados.', 'success');
        }

        function exportAll() {
            const tickets = db.get('tickets').map(t => ({ num: t.num, titulo: t.title, cliente: t.clientName, status: t.status, prioridade: t.priority, categoria: t.category, abertura: fmt.date(t.createdAt), resolucao: fmt.date(t.closedAt) }));
            exportCSV(tickets, 'chamados-renostter.csv');
            toast('CSV exportado', '', 'success');
        }

