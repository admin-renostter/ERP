/* Extraido de admin/cobrancas.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('$', function () { return typeof $ !== 'undefined' ? $ : undefined; }, function (v) { $ = v; });
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('cancelar', function () { return typeof cancelar !== 'undefined' ? cancelar : undefined; }, function (v) { cancelar = v; });
  def('clearAdvFilters', function () { return typeof clearAdvFilters !== 'undefined' ? clearAdvFilters : undefined; }, function (v) { clearAdvFilters = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('copiar', function () { return typeof copiar !== 'undefined' ? copiar : undefined; }, function (v) { copiar = v; });
  def('editProvider', function () { return typeof editProvider !== 'undefined' ? editProvider : undefined; }, function (v) { editProvider = v; });
  def('emitirCobranca', function () { return typeof emitirCobranca !== 'undefined' ? emitirCobranca : undefined; }, function (v) { emitirCobranca = v; });
  def('enviarEmailManual', function () { return typeof enviarEmailManual !== 'undefined' ? enviarEmailManual : undefined; }, function (v) { enviarEmailManual = v; });
  def('exportCSV', function () { return typeof exportCSV !== 'undefined' ? exportCSV : undefined; }, function (v) { exportCSV = v; });
  def('goPage', function () { return typeof goPage !== 'undefined' ? goPage : undefined; }, function (v) { goPage = v; });
  def('i', function () { return typeof i !== 'undefined' ? i : undefined; }, function (v) { i = v; });
  def('openAgingReport', function () { return typeof openAgingReport !== 'undefined' ? openAgingReport : undefined; }, function (v) { openAgingReport = v; });
  def('openExecutiveSummary', function () { return typeof openExecutiveSummary !== 'undefined' ? openExecutiveSummary : undefined; }, function (v) { openExecutiveSummary = v; });
  def('openExtrato', function () { return typeof openExtrato !== 'undefined' ? openExtrato : undefined; }, function (v) { openExtrato = v; });
  def('openModal', function () { return typeof openModal !== 'undefined' ? openModal : undefined; }, function (v) { openModal = v; });
  def('p', function () { return typeof p !== 'undefined' ? p : undefined; }, function (v) { p = v; });
  def('renderTable', function () { return typeof renderTable !== 'undefined' ? renderTable : undefined; }, function (v) { renderTable = v; });
  def('reprintInvoice', function () { return typeof reprintInvoice !== 'undefined' ? reprintInvoice : undefined; }, function (v) { reprintInvoice = v; });
  def('saveConfig', function () { return typeof saveConfig !== 'undefined' ? saveConfig : undefined; }, function (v) { saveConfig = v; });
  def('switchConfigTab', function () { return typeof switchConfigTab !== 'undefined' ? switchConfigTab : undefined; }, function (v) { switchConfigTab = v; });
  def('switchTab', function () { return typeof switchTab !== 'undefined' ? switchTab : undefined; }, function (v) { switchTab = v; });
  def('syncCobrancas', function () { return typeof syncCobrancas !== 'undefined' ? syncCobrancas : undefined; }, function (v) { syncCobrancas = v; });
  def('toggleSelectAll', function () { return typeof toggleSelectAll !== 'undefined' ? toggleSelectAll : undefined; }, function (v) { toggleSelectAll = v; });
  def('updateBatchUI', function () { return typeof updateBatchUI !== 'undefined' ? updateBatchUI : undefined; }, function (v) { updateBatchUI = v; });
  def('validateEmitForm', function () { return typeof validateEmitForm !== 'undefined' ? validateEmitForm : undefined; }, function (v) { validateEmitForm = v; });
  def('verDetalhe', function () { return typeof verDetalhe !== 'undefined' ? verDetalhe : undefined; }, function (v) { verDetalhe = v; });
})();
/* ── fim do bloco gerado ── */

        const session = auth.protect(['admin', 'superadmin', 'financeiro']);
        const CORA_API = ''; // mesma origem (/api/...)

        let cobrancas = [];
        let currentPage = 1;
        const perPage = 15;

        // ── Init ──
        async function init() {
            await loadKPIs();
            await loadCobrancas();
            await renderCharts();
            populateContratos();
            populateBancos();
            setDefaultDueDate();

            // Auto-open modal if contractId is in URL (Semana 4)
            const params = new URLSearchParams(window.location.search);
            const contractId = params.get('contractId');
            if (contractId) {
                const sel = document.getElementById('emContratoId');
                sel.value = contractId;
                sel.dispatchEvent(new Event('change'));
                openModal('modalEmitir');
                // Clean URL
                window.history.replaceState({}, document.title, window.location.pathname);
            }
        }
        init();

        let chartVolume, chartStatus;
        async function renderCharts() {
            try {
                const res = await api('GET', '/api/cobrancas/stats');
                if (!res.success) return;
                const { volumeMensal, statusDist } = res.data;

                // Gráfico de Volume (Linha)
                const ctxVol = document.getElementById('chartVolume').getContext('2d');
                if (chartVolume) chartVolume.destroy();
                chartVolume = new Chart(ctxVol, {
                    type: 'line',
                    data: {
                        labels: volumeMensal.map(m => m.mes),
                        datasets: [{
                            label: 'Total (R$)',
                            data: volumeMensal.map(m => m.total),
                            borderColor: '#3b82f6',
                            backgroundColor: 'rgba(59, 130, 246, 0.1)',
                            fill: true,
                            tension: 0.4
                        }]
                    },
                    options: { 
                        responsive: true, 
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: { y: { beginAtZero: true, grid: { color: 'rgba(0,0,0,0.05)' } }, x: { grid: { display: false } } }
                    }
                });

                // Gráfico de Status (Rosca)
                const ctxStatus = document.getElementById('chartStatus').getContext('2d');
                if (chartStatus) chartStatus.destroy();
                
                const statusColors = { 
                    PAID: '#10b981', PENDING: '#f59e0b', OPEN: '#3b82f6', 
                    OVERDUE: '#ef4444', CANCELLED: '#94a3b8' 
                };
                
                chartStatus = new Chart(ctxStatus, {
                    type: 'doughnut',
                    data: {
                        labels: statusDist.map(s => s.status),
                        datasets: [{
                            data: statusDist.map(s => s.qtd),
                            backgroundColor: statusDist.map(s => statusColors[s.status] || '#cbd5e1'),
                            borderWidth: 0,
                            weight: 1
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        cutout: '70%',
                        plugins: { 
                            legend: { position: 'right', labels: { boxWidth: 12, font: { size: 11 } } }
                        }
                    }
                });
            } catch (e) { console.error('Error rendering charts:', e); }
        }

        // ── Fetch helpers ──
        async function api(method, path, body) {
            const opts = { 
                method, 
                headers: { 
                    'Content-Type': 'application/json',
                    ...(typeof auth !== 'undefined' && auth.current() ? {
                        'x-user-id': auth.current().userId,
                        'x-user-name': auth.current().name,
                        'x-user-role': auth.current().role
                    } : {})
                } 
            };
            // o Http manda o token, trata sessao vencida e tempo limite; o corpo de erro do servidor volta como antes (quem chama olha .success)
            try {
                return await Http.requisitar(method, `${CORA_API}${path}`, body, { cabecalhos: opts.headers });
            } catch (e) { if (e.corpo) return e.corpo; throw e; }
        }

        // ── KPIs ──
        async function loadKPIs() {
            // Show skeletons
            const sk = '<span class="skeleton skeleton-value"></span>';
            const skSub = '<span class="skeleton skeleton-text" style="width:40%"></span>';
            document.getElementById('kpiTotal').innerHTML = sk;
            document.getElementById('kpiTotalQtd').innerHTML = skSub;
            document.getElementById('kpiPendente').innerHTML = sk;
            document.getElementById('kpiPendenteQtd').innerHTML = skSub;
            document.getElementById('kpiPago').innerHTML = sk;
            document.getElementById('kpiPagoQtd').innerHTML = skSub;
            document.getElementById('kpiVencido').innerHTML = sk;
            document.getElementById('kpiVencidoQtd').innerHTML = skSub;

            try {
                const res = await api('GET', '/api/cobrancas/kpis');
                if (!res.success) return;
                const d = res.data;
                const fmtV = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                document.getElementById('kpiTotal').textContent = fmtV(d.totalEmitido.valor);
                document.getElementById('kpiTotalQtd').textContent = `${d.totalEmitido.qtd} cobrança(s)`;
                document.getElementById('kpiPendente').textContent = fmtV(d.pendente.valor);
                document.getElementById('kpiPendenteQtd').textContent = `${d.pendente.qtd} aguardando`;
                document.getElementById('kpiPago').textContent = fmtV(d.pago.valor);
                document.getElementById('kpiPagoQtd').textContent = `${d.pago.qtd} recebido(s)`;
                document.getElementById('kpiVencido').textContent = fmtV(d.vencido.valor);
                document.getElementById('kpiVencidoQtd').textContent = `${d.vencido.qtd} inadimplente(s)`;

                // Breakdown por Provedor (opcional: console ou UI compacta)
                if (d.breakdown) {
                    console.log('[KPIs] Breakdown:', d.breakdown);
                }
            } catch (e) { console.error('[KPIs]', e); }
        }

        // ── Listar ──
        async function loadCobrancas() {
            const tbody = document.getElementById('tbodyCobrancas');
            if (tbody) {
                tbody.innerHTML = Array(5).fill(0).map(() => `
                    <tr>
                        <td colspan="7"><div class="skeleton" style="height:20px;margin:4px 0"></div></td>
                    </tr>
                `).join('');
            }

            try {
                const res = await api('GET', '/api/cobrancas');
                cobrancas = res.success ? res.data : [];
                renderTable();
            } catch { cobrancas = []; renderTable(); }
        }

        function clearAdvFilters() {
            document.getElementById('filterGateway').value = '';
            document.getElementById('filterDateFrom').value = '';
            document.getElementById('filterDateTo').value = '';
            renderTable();
        }

        // ── Render table ──
        function renderTable() {
            const search = document.getElementById('searchInput').value.toLowerCase();
            const filterSt = document.getElementById('filterStatus').value;
            const filterGw = document.getElementById('filterGateway').value;
            const filterFrom = document.getElementById('filterDateFrom').value;
            const filterTo = document.getElementById('filterDateTo').value;

            let filtered = cobrancas.filter(c => {
                if (filterSt && c.status !== filterSt) return false;
                if (filterGw && c.gateway_provider !== filterGw) return false;
                if (filterFrom && c.data_vencimento < filterFrom) return false;
                if (filterTo && c.data_vencimento > filterTo) return false;
                
                if (search) {
                    const clientName = getClientName(c.client_id);
                    if (!clientName.toLowerCase().includes(search) && !c.contract_id.toLowerCase().includes(search)) return false;
                }
                return true;
            });

            const totalPages = Math.ceil(filtered.length / perPage) || 1;
            if (currentPage > totalPages) currentPage = totalPages;
            const start = (currentPage - 1) * perPage;
            const page = filtered.slice(start, start + perPage);

            const tbody = document.getElementById('cobTable');
            tbody.innerHTML = page.length ? page.map(c => {
                const clientName = getClientName(c.client_id);
                const fmtDate = d => d ? new Date(d).toLocaleDateString('pt-BR') : '—';
                const fmtVal = v => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                const mockTag = c.mock ? '<span class="mock-badge">MOCK</span>' : '';
                return `<tr>
                    <td><input type="checkbox" class="cob-check" value="${c.id}" data-on-change="updateBatchUI()"></td>
                    <td><strong>${clientName}</strong><br><span style="font-size:.75rem;color:var(--text-secondary)">${c.contract_id}</span></td>
                    <td><strong>${fmtVal(c.valor)}</strong></td>
                    <td>${fmtDate(c.data_vencimento)}</td>
                    <td><span class="status-badge status-${c.status}">${c.status}</span>${mockTag}</td>
                    <td style="font-size:.78rem;text-transform:capitalize">${c.gateway_provider || 'cora'}</td>
                    <td><div class="cob-actions">
                        <button class="btn btn-ghost btn-sm" data-on-click="verDetalhe('${c.id}')" title="Detalhes">🔍</button>
                        ${c.pdf_url ? `<a class="btn btn-ghost btn-sm" href="${c.pdf_url}" target="_blank" title="PDF">📄</a>` : ''}
                        ${c.linha_digitavel ? `<button class="btn btn-ghost btn-sm" data-on-click="copiar('${c.linha_digitavel}')" title="Copiar Digitável">📋</button>` : ''}
                        <button class="btn btn-ghost btn-sm" data-on-click="reprintInvoice('${c.id}')" title="Reimprimir / Link">🖨️</button>
                        ${['PENDING','OPEN','OVERDUE'].includes(c.status) ? `<button class="btn btn-ghost btn-sm" data-on-click="enviarEmailManual('${c.id}')" title="Reenviar E-mail de Cobrança">📩</button>` : ''}
                        ${['PENDING','OPEN'].includes(c.status) ? `<button class="btn btn-ghost btn-sm" data-on-click="cancelar('${c.id}')" title="Cancelar" style="color:var(--red)">✕</button>` : ''}
                    </div></td>
                </tr>`;
            }).join('') : '<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--text-secondary)">Nenhuma cobrança encontrada</td></tr>';

            document.getElementById('paginInfo').textContent = `${filtered.length} cobrança(s) · Página ${currentPage}/${totalPages}`;
            document.getElementById('paginBtns').innerHTML = Array.from({ length: totalPages }, (_, i) =>
                `<button class="btn btn-ghost btn-sm${i + 1 === currentPage ? ' active' : ''}" data-on-click="goPage(${i + 1})">${i + 1}</button>`
            ).join('');
        }

        function goPage(p) { 
            currentPage = p; 
            renderTable(); 
            document.getElementById('checkAll').checked = false;
            updateBatchUI();
        }

        // ── Seleção em Lote ──
        function toggleSelectAll(checked) {
            const checks = document.querySelectorAll('.cob-check');
            checks.forEach(c => c.checked = checked);
            updateBatchUI();
        }

        function updateBatchUI() {
            const selected = document.querySelectorAll('.cob-check:checked');
            const btn = document.getElementById('btnBatch');
            const count = document.getElementById('batchCount');
            
            if (selected.length > 0) {
                btn.style.display = 'flex';
                count.textContent = selected.length;
            } else {
                btn.style.display = 'none';
            }
        }

        async function batchDownload() {
            const selected = Array.from(document.querySelectorAll('.cob-check:checked')).map(c => c.value);
            const items = cobrancas.filter(c => selected.includes(c.id));
            const pdfs = items.filter(i => i.pdf_url).map(i => i.pdf_url);

            if (pdfs.length === 0) return toast('Atenção', 'Nenhuma das cobranças selecionadas possui PDF disponível.', 'warning');

            toast('Processando', `Iniciando download de ${pdfs.length} boletos...`, 'info');
            
            // Simular download em lote (abrir abas ou disparar downloads)
            pdfs.forEach((url, i) => {
            });
        }

        async function reprintInvoice(id) {
            try {
                const res = await api('GET', `/api/cobrancas/${id}/reprint`);
                if (!res.success) return toast('Erro', res.error || 'Falha ao recuperar dados da cobrança.', 'error');
                
                const { pdf_url, linha_digitavel } = res.data;
                if (pdf_url) {
                    window.open(pdf_url, '_blank');
                } else if (linha_digitavel) {
                    await navigator.clipboard.writeText(linha_digitavel);
                    toast('Copiado', 'Link indisponível. Linha digitável copiada para a área de transferência.', 'info');
                } else {
                    toast('Aviso', 'Nenhum dado de impressão disponível para esta cobrança.', 'warning');
                }
            } catch (e) {
                console.error('[Reprint]', e);
                toast('Erro', 'Falha na comunicação com o servidor.', 'error');
            }
        }

        // ── Helpers ──
        function getClientName(clientId) {
            const c = db.find('clients', clientId);
            return c ? (c.fantasia || c.razaoSocial || c.name || clientId) : clientId;
        }

        function getContractLabel(contract) {
            const c = db.find('clients', contract.clientId);
            const name = c ? (c.fantasia || c.razaoSocial || '').substring(0, 30) : 'Sem cliente';
            return `${name} — R$ ${(contract.value || 0).toLocaleString('pt-BR')}`;
        }

        function populateContratos() {
            const contracts = db.get('contracts').filter(c => c.status === 'ativo');
            const sel = document.getElementById('emContratoId');
            sel.innerHTML = '<option value="">Selecione um contrato...</option>' +
                contracts.map(c => `<option value="${c.id}" data-value="${c.value}" data-client="${c.clientId}" data-bank="${c.bankId || 1}">${getContractLabel(c)}</option>`).join('');
            
            sel.onchange = function () {
                const opt = sel.options[sel.selectedIndex];
                if (!opt || !opt.value) {
                    document.getElementById('emValor').value = '';
                    validateEmitForm();
                    return;
                }
                
                if (opt.dataset.value) document.getElementById('emValor').value = opt.dataset.value;
                
                // Auto-select provider based on contract's bankId
                if (opt.dataset.bank) {
                    const bankIdMap = { 1: 'cora', 2: 'itau' }; // Simple mapping for now
                    const provider = bankIdMap[opt.dataset.bank] || 'cora';
                    document.getElementById('emProvider').value = provider;
                }
                validateEmitForm();
            };
        }

        async function populateBancos() {
            try {
                const res = await api('GET', '/api/configuracoes');
                if (res.success) {
                    const sel = document.getElementById('emProvider');
                    const activeOnly = res.data.filter(b => b.ativo === 1);
                    if (activeOnly.length > 0) {
                        sel.innerHTML = activeOnly.map(b => `<option value="${b.provider}">${b.nome_exibicao} ${b.is_primary ? '(Principal)' : ''}</option>`).join('');
                    } else {
                        sel.innerHTML = '<option value="cora">Cora Bank (Fallback)</option>';
                    }
                    atualizarFormaAsaas();
                }
            } catch (e) { console.error('Error loading banks for select:', e); }
        }

        // Asaas: forma de pagamento e parcelas (parcelas só no cartão)
        function atualizarFormaAsaas() {
            const asaas = document.getElementById('emProvider').value === 'asaas';
            document.getElementById('emFormaGrupo').hidden = !asaas;
            document.getElementById('emParcelasGrupo').hidden = !asaas || document.getElementById('emForma').value !== 'CREDIT_CARD';
        }
        document.getElementById('emProvider').addEventListener('change', atualizarFormaAsaas);
        document.getElementById('emForma').addEventListener('change', atualizarFormaAsaas);

        function setDefaultDueDate() {
            const d = new Date();
            d.setDate(d.getDate() + 15);
            document.getElementById('emVencimento').value = d.toISOString().split('T')[0];
        }

