/* Relatorios (escritorio): aba de desempenho dos tecnicos e a carga inicial da pagina. Parte 4 de 4; precisa ser a ultima (executa initSidebar e loadKPI ao fim). */
        // ─── TAB: Tech Perf ───
        function loadTechPerf() {
            const users = db.get('users').filter(u => ['tecnico', 'admin', 'superadmin'].includes(u.role));
            document.getElementById('tpTech').innerHTML = '<option value="">Todos os Técnicos</option>' + users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('');
            renderTechPerf();
        }

        let tpChartBar, tpChartLine;

        function renderTechPerf() {
            const csat = db.get('csat');
            const tickets = db.get('tickets');
            
            // Filters
            const period = document.getElementById('tpDate').value;
            const startEl = document.getElementById('tpCustomDate');
            if (period === 'custom') startEl.style.display = 'flex';
            else startEl.style.display = 'none';

            const sDate = document.getElementById('tpStart').value;
            const eDate = document.getElementById('tpEnd').value;
            const techId = document.getElementById('tpTech').value;
            const cat = document.getElementById('tpCat').value;

            const now = new Date();
            let minDate = 0, maxDate = Infinity;

            if (period === 'today') {
                minDate = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
            } else if (period === '7d') {
                minDate = now.getTime() - 7 * 86400000;
            } else if (period === '30d') {
                minDate = now.getTime() - 30 * 86400000;
            } else if (period === 'this_month') {
                minDate = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
            } else if (period === 'custom') {
                if (sDate) minDate = new Date(sDate + 'T00:00:00').getTime();
                if (eDate) maxDate = new Date(eDate + 'T23:59:59').getTime();
            }

            // Join CSAT with ticket info and apply filters
            let fCsat = [];
            let fClosedTicks = []; // to calculate response rate

            tickets.filter(t => t.closedAt).forEach(t => {
                const cTime = new Date(t.closedAt).getTime();
                if (cTime >= minDate && cTime <= maxDate) {
                    if (techId && t.assignedTo !== techId) return;
                    if (cat && t.category !== cat) return;
                    fClosedTicks.push(t);
                }
            });

            csat.forEach(c => {
                const cTime = new Date(c.createdAt).getTime();
                if (cTime >= minDate && cTime <= maxDate) {
                    const t = db.find('tickets', c.ticketId) || {};
                    if (techId && t.assignedTo !== techId) return;
                    if (cat && t.category !== cat) return;
                    fCsat.push({ ...c, ticket: t });
                }
            });

            const totalEvals = fCsat.length;
            let avgScore = '—', responseRate = '—', posRate = '—';
            if (totalEvals > 0) {
                const sum = fCsat.reduce((acc, c) => acc + c.rating, 0);
                avgScore = (sum / totalEvals).toFixed(1);
                const positives = fCsat.filter(c => c.rating >= 4).length;
                posRate = Math.round((positives / totalEvals) * 100) + '%';
            }
            if (fClosedTicks.length > 0) {
                responseRate = Math.round((totalEvals / fClosedTicks.length) * 100) + '%';
            }

            document.getElementById('tpKpis').innerHTML = [
                { label: 'Total Avaliações', value: totalEvals, icon: '⭐', cls: 'blue' },
                { label: 'Média de Nota', value: avgScore !== '—' ? avgScore + '★' : '—', icon: '📈', cls: 'orange' },
                { label: 'Taxa de Resposta', value: responseRate, icon: '📩', cls: 'green' },
                { label: '% Positivas (4-5★)', value: posRate, icon: '👍', cls: 'yellow' },
            ].map(k => `<div class="kpi-card"><div class="kpi-info"><div class="kpi-label">${k.label}</div><div class="kpi-value" style="font-size:1.6rem">${k.value}</div></div><div class="kpi-icon ${k.cls}" style="font-size:1.3rem">${k.icon}</div></div>`).join('');

            const techStats = {};
            fCsat.forEach(c => {
                const tId = c.ticket.assignedTo || 'sem-tecnico';
                const tName = c.ticket.assignedName || 'Não Atribuído';
                if (!techStats[tId]) techStats[tId] = { name: tName, total: 0, sum: 0, positives: 0, closedCount: 0 };
                techStats[tId].total++;
                techStats[tId].sum += c.rating;
                if (c.rating >= 4) techStats[tId].positives++;
            });
            fClosedTicks.forEach(t => {
                const tId = t.assignedTo || 'sem-tecnico';
                if (techStats[tId]) techStats[tId].closedCount++;
            });

            const sortedTechs = Object.values(techStats).sort((a,b) => (b.sum/b.total || 0) - (a.sum/a.total || 0));

            const barLabels = sortedTechs.map(x => x.name.split(' ')[0]);
            const barData = sortedTechs.map(x => (x.sum / x.total).toFixed(2));
            if (tpChartBar) tpChartBar.destroy();
            tpChartBar = new Chart(document.getElementById('chartTpBar'), {
                type: 'bar',
                data: { labels: barLabels, datasets: [{ data: barData, backgroundColor: CHART_COLORS.slice(0, barLabels.length), borderRadius: 4 }] },
                options: { ...CHART_OPTS('x'), scales: { y: { min: 0, max: 5 } } }
            });

            const dateMap = {};
            fCsat.forEach(c => {
                const dStr = c.createdAt.slice(0, 10);
                if (!dateMap[dStr]) dateMap[dStr] = { sum:0, total:0 };
                dateMap[dStr].sum += c.rating;
                dateMap[dStr].total++;
            });
            const sortedDates = Object.keys(dateMap).sort();
            const lineData = sortedDates.map(d => (dateMap[d].sum / dateMap[d].total).toFixed(2));
            const lineLabels = sortedDates.map(d => {
                const parts = d.split('-'); return `${parts[2]}/${parts[1]}`;
            });

            if (tpChartLine) tpChartLine.destroy();
            tpChartLine = new Chart(document.getElementById('chartTpLine'), {
                type: 'line',
                data: { labels: lineLabels, datasets: [{ label: 'Média', data: lineData, borderColor: '#00AEEF', tension: 0.2, fill: true, backgroundColor: 'rgba(0,174,239,.1)' }] },
                options: { ...CHART_OPTS('x'), scales: { y: { min: 0, max: 5 } } }
            });

            document.getElementById('tpTable').innerHTML = sortedTechs.length ? sortedTechs.map(x => {
                const avg = (x.sum / x.total).toFixed(1);
                const pRate = Math.round((x.positives / x.total) * 100) + '%';
                const rRate = x.closedCount ? Math.round((x.total / x.closedCount) * 100) + '%' : '—';
                return `<tr>
                    <td style="font-weight:500">${esc(x.name)}</td>
                    <td style="text-align:center">${x.total}</td>
                    <td style="text-align:center;font-weight:600;color:var(--text-primary)">${avg}★</td>
                    <td style="text-align:center" class="td-muted">${rRate}</td>
                    <td style="text-align:center;color:${x.positives/x.total >= 0.8 ? 'var(--success)' : 'var(--text-muted)'}">${pRate}</td>
                    <td><button class="btn btn-ghost btn-sm" data-on-click="openTechFeedbacks('${esc(x.name)}')">📄 Ver</button></td>
                </tr>`;
            }).join('') : `<tr><td colspan="6"><div class="empty-state">Sem dados no período</div></td></tr>`;
        }

        function openTechFeedbacks(techName) {
            const csat = db.get('csat');
            const period = document.getElementById('tpDate').value;
            const sDate = document.getElementById('tpStart').value;
            const eDate = document.getElementById('tpEnd').value;
            const cat = document.getElementById('tpCat').value;
            const now = new Date(); let minDate = 0, maxDate = Infinity;
            if (period === 'today') minDate = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
            else if (period === '7d') minDate = now.getTime() - 7 * 86400000;
            else if (period === '30d') minDate = now.getTime() - 30 * 86400000;
            else if (period === 'this_month') minDate = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
            else if (period === 'custom') {
                if (sDate) minDate = new Date(sDate + 'T00:00:00').getTime();
                if (eDate) maxDate = new Date(eDate + 'T23:59:59').getTime();
            }
            
            let fCsat = [];
            csat.forEach(c => {
                const cTime = new Date(c.createdAt).getTime();
                if (cTime >= minDate && cTime <= maxDate) {
                    const t = db.find('tickets', c.ticketId) || {};
                    if ((t.assignedName || 'Não Atribuído') !== techName) return;
                    if (cat && t.category !== cat) return;
                    fCsat.push({ ...c, ticket: t });
                }
            });

            fCsat.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
            document.getElementById('tpModalTitle').textContent = `💬 Feedbacks: ${techName}`;
            document.getElementById('tpModalBody').innerHTML = fCsat.length ? fCsat.map(c => `
                <div style="padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:10px;background:var(--bg-surface)">
                    <div style="display:flex;justify-content:space-between;margin-bottom:6px">
                        <strong style="font-size:0.85rem">${esc(c.clientName)}</strong>
                        <span>${renderStars(c.rating)}</span>
                    </div>
                    <div style="font-size:0.8rem;color:var(--text-secondary);margin-bottom:6px">${c.comment ? esc(c.comment) : '<em>Sem comentário</em>'}</div>
                    <div style="font-size:0.75rem;color:var(--text-muted);display:flex;justify-content:space-between">
                        <span>Chamado #${c.ticket.num}</span>
                        <span>${fmt.date(c.createdAt)}</span>
                    </div>
                </div>
            `).join('') : '<p style="color:var(--text-secondary);text-align:center">Nenhum feedback associado.</p>';
            openModal('modalTpFeedbacks');
        }

        function exportTechPerf() {
            const csat = db.get('csat');
            const period = document.getElementById('tpDate').value;
            const sDate = document.getElementById('tpStart').value;
            const eDate = document.getElementById('tpEnd').value;
            const techId = document.getElementById('tpTech').value;
            const cat = document.getElementById('tpCat').value;
            const now = new Date(); let minDate = 0, maxDate = Infinity;
            if (period === 'today') minDate = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
            else if (period === '7d') minDate = now.getTime() - 7 * 86400000;
            else if (period === '30d') minDate = now.getTime() - 30 * 86400000;
            else if (period === 'this_month') minDate = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
            else if (period === 'custom') {
                if (sDate) minDate = new Date(sDate + 'T00:00:00').getTime();
                if (eDate) maxDate = new Date(eDate + 'T23:59:59').getTime();
            }
            
            let rows = [];
            csat.forEach(c => {
                const cTime = new Date(c.createdAt).getTime();
                if (cTime >= minDate && cTime <= maxDate) {
                    const t = db.find('tickets', c.ticketId) || {};
                    if (techId && t.assignedTo !== techId) return;
                    if (cat && t.category !== cat) return;
                    rows.push({
                        Data: fmt.datetime(c.createdAt),
                        Cliente: c.clientName,
                        Chamado: t.num || '',
                        Categoria: t.category || '',
                        Tecnico: t.assignedName || 'Não Atribuído',
                        Estrelas: c.rating,
                        Comentario: c.comment || ''
                    });
                }
            });

            if (rows.length) {
                exportCSV(rows, 'csat-desempenho-tecnicos.csv');
                toast('Dados Exportados', '', 'success');
            } else {
                toast('Sem dados', 'Nenhum resultado para exportar.', 'warning');
            }
        }

        // Init
        initSidebar();
        chartsInit['kpi'] = true;
        loadKPI();
    
