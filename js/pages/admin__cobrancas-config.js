/* Cobrancas: abas, configuracao dos gateways, sincronizacao, exportacao, resumo gerencial e webhooks. Parte 3 de 3; precisa ser a ultima (executa initSidebar ao fim). */
        // ── Tab Navigation ──
        function switchTab(tab) {
            document.getElementById('section-cobrancas').style.display = tab === 'cobrancas' ? 'block' : 'none';
            document.getElementById('section-config').style.display = tab === 'config' ? 'block' : 'none';
            
            document.getElementById('tabBtn-cobrancas').classList.toggle('active', tab === 'cobrancas');
            document.getElementById('tabBtn-config').classList.toggle('active', tab === 'config');

            if (tab === 'config') {
                loadProviders();
                loadAuditoria();
            }
        }

        // ── Gateway Config Logic ──
        let currentConfigs = [];

        async function loadProviders() {
            const list = document.getElementById('providersList');
            list.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-secondary)">⏳ Buscando provedores ativos...</div>';
            
            try {
                const res = await api('GET', '/api/configuracoes');
                if (res.success) {
                    currentConfigs = res.data;
                    if (currentConfigs.length === 0) {
                        list.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-secondary)">Nenhum banco configurado. <br><a href="gateway-config.html" style="color:var(--blue);font-weight:700">Configurar AGORA</a></div>';
                        return;
                    }

                    list.innerHTML = currentConfigs.map(p => {
                        const icon = p.provider === 'itau' ? '🟠' : (p.provider === 'cora' ? '🏦' : '💳');
                        const status = p.ativo ? '<span style="color:var(--green)">● Conectado</span>' : '<span style="color:var(--text-secondary)">○ Inativo</span>';
                        return `
                            <div class="provider-item" data-on-click="editProvider(${p.id})" style="display:flex;align-items:center;justify-content:space-between;padding:12px;background:var(--bg-secondary);border-radius:8px;cursor:pointer;border:1px solid var(--border-color);transition:0.2s;margin-bottom:8px">
                                <div style="display:flex;align-items:center;gap:12px">
                                    <span style="font-size:1.4rem">${icon}</span>
                                    <div>
                                        <div style="font-weight:600">${p.nome_exibicao}</div>
                                        <div style="font-size:0.7rem">${status} | ${p.ambiente.toUpperCase()}</div>
                                    </div>
                                </div>
                                <span style="font-size:0.8rem">Configurar →</span>
                            </div>
                        `;
                    }).join('');
                } else {
                    list.innerHTML = `<div style="text-align:center;padding:20px;color:var(--red)">${res.error}</div>`;
                }
            } catch (e) { list.innerHTML = '<div style="text-align:center;padding:20px;color:var(--red)">Falha de conexão com o servidor.</div>'; }
        }

        function editProvider(id) {
            const conf = currentConfigs.find(c => c.id === id);
            if (!conf) return;
            
            document.getElementById('formConfig').style.display = 'block';
            
            document.getElementById('confProvider').value = conf.provider;
            document.getElementById('confAmbiente').value = conf.ambiente;
            document.getElementById('confClientId').value = conf.client_id_encrypted || '';
            document.getElementById('confAtivo').value = conf.ativo ? "1" : "0";
            
            // Add Test Link
            const testBtnId = 'btnTestInTab';
            if (!document.getElementById(testBtnId)) {
                const btn = document.createElement('button');
                btn.id = testBtnId;
                btn.type = 'button';
                btn.className = 'btn btn-ghost w-full';
                btn.style.marginTop = '8px';
                btn.innerHTML = '⚡ Testar Conexão em Tempo Real';
                btn.onclick = testTabConnection;
                document.getElementById('formConfig').appendChild(btn);
            }
        }

        async function testTabConnection() {
            const provider = document.getElementById('confProvider').value;
            const btn = document.getElementById('btnTestInTab');
            const originalText = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '⏳ Testando...';

            try {
                const res = await api('POST', '/api/bancos/testar', {
                    provider: provider,
                    client_id: document.getElementById('confClientId').value,
                    ambiente: document.getElementById('confAmbiente').value
                });
                if (res.success) {
                    toast('Sucesso!', 'Conexão validada com o banco.', 'success');
                    btn.innerHTML = '✅ Conexão OK!';
                } else {
                    toast('Falha', res.error, 'error');
                    btn.innerHTML = '❌ Falha no teste';
                }
            } catch (e) { toast('Erro', 'Servidor offline', 'error'); }
            
            setTimeout(() => {
                btn.disabled = false;
                btn.innerHTML = originalText;
            }, 3000);
        }

        async function saveConfig(e) {
            e.preventDefault();
            const payload = {
                provider: document.getElementById('confProvider').value,
                ambiente: document.getElementById('confAmbiente').value,
                clientId: document.getElementById('confClientId').value,
                ativo: parseInt(document.getElementById('confAtivo').value),
                userId: session.userId,
                userName: session.userName
            };

            const btn = document.querySelector('#formConfig button[type="submit"]');
            const originalText = btn.innerHTML;
            btn.disabled = true;
            btn.textContent = '⏳ Salvando...';

            try {
                const res = await api('POST', '/api/configuracoes', payload);
                if (res.success) {
                    toast('Segurança Ativa', 'Credenciais criptografadas via AES-256-GCM.', 'success');
                    await loadProviders();
                } else {
                    toast('Erro', res.error, 'error');
                }
            } catch (e) { toast('Erro', 'Falha na conexão', 'error'); }
            
            btn.disabled = false;
            btn.textContent = originalText;
        }

        async function loadAuditoria() {
            const tbody = document.getElementById('auditTable');
            try {
                const res = await api('GET', '/api/cobrancas/auditoria');
                if (res.success) {
                    const configLogs = res.data.filter(l => l.entidade === 'configuracao').slice(0, 10);
                    tbody.innerHTML = configLogs.map(l => `
                        <tr>
                            <td>${new Date(l.created_at).toLocaleString('pt-BR')}</td>
                            <td>${l.user_name}</td>
                            <td>${l.acao}</td>
                            <td>${l.entidade_id}</td>
                            <td class="td-muted">${l.detalhes_json}</td>
                        </tr>
                    `).join('') || '<tr><td colspan="5" style="text-align:center;padding:20px">Nenhum log de configuração.</td></tr>';
                }
            } catch (e) {}
        }

        // ── Sync ──
        async function syncCobrancas() {
            document.getElementById('btnSync').textContent = '⏳ Sincronizando...';
            await loadKPIs();
            await loadCobrancas();
            document.getElementById('btnSync').textContent = '🔄 Sincronizar';
            toast('Sincronizado', 'Dados atualizados com sucesso', 'success');
        }

        // ── Copiar ──
        function copiar(text) {
            navigator.clipboard.writeText(text);
            toast('Copiado!', 'Linha digitável copiada para a área de transferência.', 'success');
        }

        // ── Export CSV ──
        function exportCSV() {
            const header = 'ID,Contrato,Cliente,Valor,Vencimento,Status,Gateway,Barcode\n';
            const rows = cobrancas.map(c => `${c.id},${c.contract_id},${getClientName(c.client_id)},${c.valor},${c.data_vencimento},${c.status},${c.gateway_provider},${c.barcode || ''}`).join('\n');
            const blob = new Blob([header + rows], { type: 'text/csv' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `cobrancas_${new Date().toISOString().split('T')[0]}.csv`;
            a.click();
        }

        // ── Modal ──
        function openModal(id) { document.getElementById(id).classList.add('open'); }
        function closeModal(id) { document.getElementById(id).classList.remove('open'); }

        // ── Resumo Gerencial ──
        async function openExecutiveSummary() {
            openModal('modalSummary');
            const body = document.getElementById('summaryBody');
            body.innerHTML = '<div style="text-align:center;padding:40px">Consolidando dados financeiros...</div>';
            
            try {
                const res = await api('GET', '/api/cobrancas/summary');
                if (res.success) {
                    const { kpis, aging, generated_at } = res.data;
                    const fmtVal = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                    const today = new Date(generated_at).toLocaleDateString('pt-BR');
                    
                    body.innerHTML = `
                        <div style="border-bottom:2px solid #333; padding-bottom:16px; margin-bottom:24px; text-align:center">
                            <h1 style="margin:0; font-size:1.8rem">Relatório Executivo de Cobrança</h1>
                            <p style="color:#666; margin:4px 0">Posição em ${today}</p>
                        </div>
                        
                        <div class="grid grid-cols-2 gap-24" style="margin-bottom:32px">
                            <div style="border:1px solid #ddd; padding:16px; border-radius:8px">
                                <h4 style="margin:0 0 8px 0; color:#444">Faturamento Total</h4>
                                <strong style="font-size:1.4rem">${fmtVal(kpis.totalEmitido.valor)}</strong>
                                <p style="font-size:0.75rem; color:#666">${kpis.totalEmitido.qtd} títulos emitidos</p>
                            </div>
                            <div style="border:1px solid #ddd; padding:16px; border-radius:8px">
                                <h4 style="margin:0 0 8px 0; color:#444">Taxa de Recebimento</h4>
                                <strong style="font-size:1.4rem; color:var(--green)">${((kpis.pago.valor / kpis.totalEmitido.valor) * 100 || 0).toFixed(1)}%</strong>
                                <p style="font-size:0.75rem; color:#666">${fmtVal(kpis.pago.valor)} liquidados</p>
                            </div>
                        </div>

                        <h3 style="border-bottom:1px solid #eee; padding-bottom:8px">Inadimplência por Faixa (Aging)</h3>
                        <table style="width:100%; margin-top:12px; border-collapse:collapse">
                            <thead>
                                <tr style="text-align:left; background:#f9f9f9">
                                    <th style="padding:12px">Tempo de Atraso</th>
                                    <th style="padding:12px; text-align:right">Montante</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${aging.map(a => `
                                    <tr>
                                        <td style="padding:10px 12px; border-bottom:1px solid #eee">${a.bucket}</td>
                                        <td style="padding:10px 12px; text-align:right; border-bottom:1px solid #eee; font-weight:700; color:#d32f2f">${fmtVal(a.total)}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>

                        <div style="margin-top:40px; font-size:0.8rem; color:#666">
                            <p><strong>Notas:</strong> Este documento foi gerado automaticamente pelo módulo de cobrança Renostter. 
                            Os valores representam a soma consolidada de todos os gateways ativos (Cora e Itaú).</p>
                        </div>
                    `;
                }
            } catch (e) { body.innerHTML = 'Erro ao gerar relatório.'; }
        }

        // ── Config Sub-Tabs ──
        function switchConfigTab(sub) {
            const subs = ['sub-gateways', 'sub-auditoria', 'sub-webhooks'];
            subs.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.style.display = id === `sub-${sub}` ? 'block' : 'none';
            });
            
            const tabs = ['tabBtn-gateways', 'tabBtn-auditoria', 'tabBtn-webhooks'];
            tabs.forEach(id => {
                const el = document.getElementById(id);
                if (el) {
                    el.classList.toggle('active', id === `tabBtn-${sub}`);
                    el.style.borderBottom = id === `tabBtn-${sub}` ? '2px solid var(--primary-color)' : '2px solid transparent';
                    el.style.color = id === `tabBtn-${sub}` ? 'var(--primary-color)' : 'var(--text-secondary)';
                }
            });

            if (sub === 'auditoria') loadAuditoria();
            if (sub === 'webhooks') loadWebhooks();
        }

        async function loadWebhooks() {
            const tbody = document.getElementById('webhooksTable');
            tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;padding:20px">Buscando webhooks...</td></tr>';
            try {
                const res = await api('GET', '/api/cobrancas/webhooks');
                if (res.success) {
                    tbody.innerHTML = res.data.map(w => `
                        <tr style="border-bottom:1px solid var(--border-color)">
                            <td style="padding:10px 8px">${new Date(w.received_at).toLocaleString('pt-BR')}</td>
                            <td style="padding:10px 8px"><strong>${w.provider.toUpperCase()}</strong></td>
                            <td style="padding:10px 8px"><span style="font-size:0.65rem;padding:2px 6px;background:var(--bg-secondary);border-radius:4px;border:1px solid var(--border-color)">${w.event_type}</span></td>
                            <td style="padding:10px 8px"><code title='${w.raw_payload}' style="font-size:0.65rem;display:block;max-width:350px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${w.raw_payload}</code></td>
                        </tr>
                    `).join('') || '<tr><td colspan="4" style="text-align:center;padding:20px">Nenhum evento registrado.</td></tr>';
                }
            } catch (e) { tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--red)">Falha ao carregar.</td></tr>'; }
        }

        initSidebar();
    
