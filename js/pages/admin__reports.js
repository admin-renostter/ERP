/* Extraido de admin/reports.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('$', function () { return typeof $ !== 'undefined' ? $ : undefined; }, function (v) { $ = v; });
  def('auditCurrentPage', function () { return typeof auditCurrentPage !== 'undefined' ? auditCurrentPage : undefined; }, function (v) { auditCurrentPage = v; });
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('deleteDoc', function () { return typeof deleteDoc !== 'undefined' ? deleteDoc : undefined; }, function (v) { deleteDoc = v; });
  def('exportAll', function () { return typeof exportAll !== 'undefined' ? exportAll : undefined; }, function (v) { exportAll = v; });
  def('exportAudit', function () { return typeof exportAudit !== 'undefined' ? exportAudit : undefined; }, function (v) { exportAudit = v; });
  def('exportDocHistory', function () { return typeof exportDocHistory !== 'undefined' ? exportDocHistory : undefined; }, function (v) { exportDocHistory = v; });
  def('exportMasterInventory', function () { return typeof exportMasterInventory !== 'undefined' ? exportMasterInventory : undefined; }, function (v) { exportMasterInventory = v; });
  def('exportTechPerf', function () { return typeof exportTechPerf !== 'undefined' ? exportTechPerf : undefined; }, function (v) { exportTechPerf = v; });
  def('loadDocs', function () { return typeof loadDocs !== 'undefined' ? loadDocs : undefined; }, function (v) { loadDocs = v; });
  def('loadInventoryReport', function () { return typeof loadInventoryReport !== 'undefined' ? loadInventoryReport : undefined; }, function (v) { loadInventoryReport = v; });
  def('openMovimentarEstoqueModal', function () { return typeof openMovimentarEstoqueModal !== 'undefined' ? openMovimentarEstoqueModal : undefined; }, function (v) { openMovimentarEstoqueModal = v; });
  def('openTechFeedbacks', function () { return typeof openTechFeedbacks !== 'undefined' ? openTechFeedbacks : undefined; }, function (v) { openTechFeedbacks = v; });
  def('openUploadDocModal', function () { return typeof openUploadDocModal !== 'undefined' ? openUploadDocModal : undefined; }, function (v) { openUploadDocModal = v; });
  def('renderAudit', function () { return typeof renderAudit !== 'undefined' ? renderAudit : undefined; }, function (v) { renderAudit = v; });
  def('renderTechPerf', function () { return typeof renderTechPerf !== 'undefined' ? renderTechPerf : undefined; }, function (v) { renderTechPerf = v; });
  def('submitMovimentarEstoque', function () { return typeof submitMovimentarEstoque !== 'undefined' ? submitMovimentarEstoque : undefined; }, function (v) { submitMovimentarEstoque = v; });
  def('submitUploadDoc', function () { return typeof submitUploadDoc !== 'undefined' ? submitUploadDoc : undefined; }, function (v) { submitUploadDoc = v; });
  def('switchTab', function () { return typeof switchTab !== 'undefined' ? switchTab : undefined; }, function (v) { switchTab = v; });
  def('totalPages', function () { return typeof totalPages !== 'undefined' ? totalPages : undefined; }, function (v) { totalPages = v; });
})();
/* ── fim do bloco gerado ── */

        const session = auth.protect(['admin', 'superadmin']);
        const isSuperadmin = session.role === 'superadmin';
        if (isSuperadmin) document.getElementById('auditTabBtn').style.display = '';

        // ─── Tab switcher ───
        let activeTab = 'dashboard';
        let chartsInit = {};

        const tabNames = {
            'dashboard': 'Dashboard Principal',
            'kpi': 'KPIs',
            'tech-perf': 'Desempenho Técnicos',
            'clients': 'Clientes',
            'transfers': 'Transferências',
            'docs': 'Documentação',
            'inventory': 'Estoque',
            'audit': 'Auditoria'
        };

        function switchTab(tab) {
            if (tab === 'dashboard') {
                window.location.href = 'dashboard.html';
                return;
            }
            document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
            document.querySelectorAll('.rtab').forEach(b => b.classList.remove('active'));
            
            const pane = document.getElementById('tab-' + tab);
            if (pane) pane.classList.add('active');
            
            document.querySelectorAll('.rtab').forEach(b => { 
                if (b.getAttribute('data-on-click').includes(`'${tab}'`)) b.classList.add('active'); 
            });
            
            // Dynamic page title
            const titleEl = document.getElementById('pageTitleText');
            if (titleEl) {
                titleEl.textContent = `Relatórios & Analytics — ${tabNames[tab] || 'Métricas'}`;
            }

            activeTab = tab;
            if (!chartsInit[tab]) { chartsInit[tab] = true; initTab(tab); }
        }

        function initTab(tab) {
            if (tab === 'kpi') loadKPI();
            if (tab === 'tech-perf') loadTechPerf();
            if (tab === 'clients') loadClients();
            if (tab === 'transfers') loadTransfers();
            if (tab === 'audit') { populateAuditUsers(); renderAudit(); }
            if (tab === 'docs') loadDocs();
            if (tab === 'inventory') loadInventoryReport();
        }

        // ─── Inventory tab ───
        function loadInventoryReport() {
            const products = db.get('inventory');
            const movements = db.get('stock_movements');
            const importLogs = db.get('import_logs') || [];

            const totalItems = products.length;
            const totalValue = products.reduce((s, p) => s + (p.currentStock * (p.costPrice || 0)), 0);
            const critical = products.filter(p => p.currentStock <= p.minStock).length;
            const recentMovements = movements.filter(m => new Date(m.createdAt) > new Date(Date.now() - 30 * 86400000)).length;

            document.getElementById('invKpis').innerHTML = [
                { label: 'Itens no Catálogo', value: totalItems, icon: '📦', cls: 'blue' },
                { label: 'Valor Total em Estoque', value: fmt.currency(totalValue), icon: '💰', cls: 'green' },
                { label: 'Itens c/ Estoque Crítico', value: critical, icon: '⚠️', cls: 'red' },
                { label: 'Movimentações (30 dias)', value: recentMovements, icon: '🔄', cls: 'orange' },
            ].map(k => `<div class="kpi-card">
      <div class="kpi-info"><div class="kpi-label">${k.label}</div><div class="kpi-value" style="font-size:1.4rem">${k.value}</div></div>
      <div class="kpi-icon ${k.cls}" style="font-size:1.3rem">${k.icon}</div></div>`).join('');

            // Chart: Curva ABC (Top 10 por Valor em Estoque)
            const abcData = [...products].map(p => ({ name: p.name, val: p.currentStock * (p.costPrice || 0) }))
                .sort((a, b) => b.val - a.val).slice(0, 10);
            mkBarChart('chartABC', abcData.map(x => x.name), abcData.map(x => x.val), ['rgba(0,174,239,.6)'], { indexAxis: 'y' });

            // Chart: Movimentação Mensal
            const months = {};
            movements.forEach(m => {
                const mo = (m.createdAt || '').slice(0, 7);
                if (!months[mo]) months[mo] = { in: 0, out: 0 };
                if (m.quantity > 0) months[mo].in += m.quantity;
                else months[mo].out += Math.abs(m.quantity);
            });
            const mLabels = Object.keys(months).sort().slice(-6);
            new Chart(document.getElementById('chartInvMovements'), {
                type: 'line',
                data: {
                    labels: mLabels,
                    datasets: [
                        { label: 'Entradas', data: mLabels.map(l => months[l].in), borderColor: '#2EA043', backgroundColor: 'rgba(46,160,67,.1)', fill: true, tension: 0.4 },
                        { label: 'Saídas', data: mLabels.map(l => months[l].out), borderColor: '#DA3633', backgroundColor: 'rgba(218,54,51,.1)', fill: true, tension: 0.4 }
                    ]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: '#8B949E' } } }, scales: { y: { beginAtZero: true, ticks: { color: '#8B949E' } }, x: { ticks: { color: '#8B949E' } } } }
            });

            // Populate Filter dropdowns
            let catSet = new Set(), locSet = new Set();
            products.forEach(p => { 
                if(p.category) catSet.add(p.category); 
                if(p.location) locSet.add(p.location); 
            });
            const selCat = document.getElementById('invCatFilter');
            const selLoc = document.getElementById('invLocFilter');
            if (selCat.options.length <= 1) {
                selCat.innerHTML = '<option value="">Todas</option>' + [...catSet].sort().map(c => `<option value="${c}">${esc(c)}</option>`).join('');
            }
            if (selLoc.options.length <= 1) {
                selLoc.innerHTML = '<option value="">Todas</option>' + [...locSet].sort().map(c => `<option value="${c}">${esc(c)}</option>`).join('');
            }

            // ─── Filter Master Table ───
            const search = document.getElementById('invSearch').value.toLowerCase();
            const fStatus = document.getElementById('invStatusFilter').value;
            const fCat = document.getElementById('invCatFilter').value;
            const fLoc = document.getElementById('invLocFilter').value;

            let fProds = [...products];
            if (fStatus === 'critical') fProds = fProds.filter(p => p.currentStock <= p.minStock);
            else if (fStatus === 'ok') fProds = fProds.filter(p => p.currentStock > p.minStock);
            
            if (fCat) fProds = fProds.filter(p => p.category === fCat);
            if (fLoc) fProds = fProds.filter(p => p.location === fLoc);
            if (search) fProds = fProds.filter(p => (p.name||'').toLowerCase().includes(search) || (p.sku||'').toLowerCase().includes(search));

            document.getElementById('inventoryMasterTable').innerHTML = fProds.length ? fProds.map(p => {
                const isCrit = p.currentStock <= p.minStock;
                const lastMov = movements.filter(m => m.productId === p.id).sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt))[0];
                return `<tr>
                    <td data-label="Cód. (SKU)"><div style="font-weight:600;font-size:0.8rem">${esc(p.sku || p.id.slice(0,8))}</div></td>
                    <td data-label="Descrição | Nome"><div style="font-weight:500;color:var(--text-primary)">${esc(p.name)}</div>
                        <div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px">${esc(p.category || 'Sem Categoria')}</div>
                    </td>
                    <td data-label="Qtd. Atual" style="text-align:right;font-weight:600;color:${isCrit ? 'var(--danger)' : 'var(--text-primary)'}">
                        ${p.currentStock} ${isCrit ? '<span title="Estoque Crítico">⚠️</span>' : ''}
                    </td>
                    <td data-label="Qtd. Mínima" style="text-align:right" class="td-muted">${p.minStock}</td>
                    <td data-label="Localização"><span class="badge badge-gray">${esc(p.location || 'N/A')}</span></td>
                    <td data-label="Última Movimentação" class="td-muted" style="font-size:0.8rem">${lastMov ? fmt.date(lastMov.createdAt) : '—'}</td>
                    <td data-label="Ações" style="text-align:right" class="td-actions">
                       <button class="btn btn-ghost btn-sm btn-icon" title="Editar" data-on-click="window.location.href='inventory.html'"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
                       <button class="btn btn-ghost btn-sm btn-icon" title="Ajuste Rápido" data-on-click="openMovimentarEstoqueModal('${p.id}')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="1 4 1 10 7 10"></polyline><polyline points="23 20 23 14 17 14"></polyline><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15"></path></svg></button>
                    </td>
                </tr>`;
            }).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:32px">Nenhum item de estoque encontrado nos filtros atuais.</td></tr>';
        }

        function openMovimentarEstoqueModal(preselectId = '') {
            const products = db.get('inventory').sort((a,b) => a.name.localeCompare(b.name));
            const sel = document.getElementById('movProduct');
            sel.innerHTML = '<option value="">Selecione um produto...</option>' + products.map(p => 
                `<option value="${p.id}">${esc(p.sku || p.id.slice(0,6))} - ${esc(p.name)} (Qtd: ${p.currentStock})</option>`
            ).join('');
            if(preselectId) sel.value = preselectId;
            
            document.getElementById('movQty').value = 1;
            document.getElementById('movObs').value = '';
            document.getElementById('movType').value = 'in';
            
            openModal('modalMovimentarEstoque');
        }

        function submitMovimentarEstoque() {
            if (!isSuperadmin && session.role !== 'admin') return toast('Erro', 'Apenas gestores podem movimentar estoque logístico.', 'error');
            
            const prodId = document.getElementById('movProduct').value;
            const type = document.getElementById('movType').value;
            const qtyStr = document.getElementById('movQty').value;
            const obs = document.getElementById('movObs').value.trim();

            if (!prodId) return toast('Erro', 'Selecione um produto para movimentar.', 'error');
            const qty = parseInt(qtyStr, 10);
            if (isNaN(qty) || qty <= 0) return toast('Erro', 'A quantidade deve ser maior que zero.', 'error');

            let inv = db.get('inventory');
            const prodIdx = inv.findIndex(p => p.id === prodId);
            if(prodIdx === -1) return toast('Erro', 'Produto não encontrado.', 'error');

            const prod = inv[prodIdx];
            if (type === 'out' && prod.currentStock < qty) {
                return toast('Estoque Insuficiente', `Saldo atual de ${prod.currentStock}. Impossível remover ${qty}.`, 'error');
            }

            const change = type === 'in' ? qty : -qty;
            inv[prodIdx].currentStock += change;
            db.set('inventory', inv);

            // Register Stock Movement Log
            const movs = db.get('stock_movements');
            movs.push({
                id: utils.generateId(),
                productId: prod.id,
                quantity: change, // (+) for in, (-) for out
                type: 'manual',
                status: 'aprovado',
                reason: obs || (type === 'in' ? 'Entrada Avulsa' : 'Saída Avulsa'),
                createdAt: new Date().toISOString(),
                createdBy: session.userId,
                userName: session.name
            });
            db.set('stock_movements', movs);

            // Register Audit
            logAudit('inventory_move', `Mestre: Movimentou [${type==='in'?'+':'-'}${qty}] em ${prod.name}`);
            
            closeModal('modalMovimentarEstoque');
            toast('Movimentação Registrada', `O saldo do produto ${prod.name} foi atualizado.`, 'success');
            loadInventoryReport();
        }

        function exportMasterInventory() {
            const search = document.getElementById('invSearch').value.toLowerCase();
            const fStatus = document.getElementById('invStatusFilter').value;
            const fCat = document.getElementById('invCatFilter').value;
            const fLoc = document.getElementById('invLocFilter').value;
            
            let fProds = db.get('inventory');
            if (fStatus === 'critical') fProds = fProds.filter(p => p.currentStock <= p.minStock);
            else if (fStatus === 'ok') fProds = fProds.filter(p => p.currentStock > p.minStock);
            if (fCat) fProds = fProds.filter(p => p.category === fCat);
            if (fLoc) fProds = fProds.filter(p => p.location === fLoc);
            if (search) fProds = fProds.filter(p => (p.name||'').toLowerCase().includes(search) || (p.sku||'').toLowerCase().includes(search));

            const data = fProds.map(p => ({ sku: p.sku||'N/A', nome: p.name, estoqueAtual: p.currentStock, estoqueMinimo: p.minStock, status: p.currentStock <= p.minStock ? 'CRITICO' : 'OK', precoCusto: p.costPrice||0, totalCusto: (p.currentStock * (p.costPrice||0)), categoria: p.category||'', localizacao: p.location||'' }));
            exportCSV(data, 'relatorio-almoxarifado-renostter.csv');
            toast('Mestre Estoque', 'O inventário filtrado foi exportado.', 'success');
        }

