/* Cobrancas: emissao, detalhe, cancelamento, aging, e-mail manual e extrato. Parte 2 de 3; carregado depois de admin__cobrancas.js, no mesmo escopo global. */
        // ── Emitir ──
        function validateEmitForm() {
            const contractId = document.getElementById('emContratoId').value;
            const dueDateStr = document.getElementById('emVencimento').value;
            const valueStr = document.getElementById('emValor').value;
            
            let isValid = true;
            
            if (!contractId) {
                document.getElementById('errContrato').style.display = 'block';
                isValid = false;
            } else {
                document.getElementById('errContrato').style.display = 'none';
            }
            
            if (!dueDateStr) {
                document.getElementById('errVencimento').style.display = 'block';
                document.getElementById('errVencimento').textContent = 'Data não pode ser vazia.';
                isValid = false;
            } else {
                const parts = dueDateStr.split('-');
                const dueDate = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
                const today = new Date();
                today.setHours(0,0,0,0);
                if (dueDate <= today) {
                    document.getElementById('errVencimento').style.display = 'block';
                    document.getElementById('errVencimento').textContent = 'Data não pode ser retroativa ou igual a hoje.';
                    isValid = false;
                } else {
                    document.getElementById('errVencimento').style.display = 'none';
                }
            }
            
            const value = parseFloat(valueStr);
            if (isNaN(value) || value <= 0) {
                document.getElementById('errValor').style.display = 'block';
                isValid = false;
            } else {
                document.getElementById('errValor').style.display = 'none';
            }
            
            document.getElementById('btnEmitir').disabled = !isValid;
            return isValid;
        }

        async function emitirCobranca() {
            if (!validateEmitForm()) {
                toast('Erro de validação', 'Verifique os campos obrigatórios e as regras de negócio.', 'warning');
                return;
            }

            const sel = document.getElementById('emContratoId');
            const opt = sel.options[sel.selectedIndex];
            const contractId = sel.value;
            const clientId = opt?.dataset?.client;
            const value = parseFloat(document.getElementById('emValor').value);
            const dueDate = document.getElementById('emVencimento').value;
            const servico = document.getElementById('emServico').value || 'Serviço Financeiro';
            const observacoes = document.getElementById('emObs').value || '';

            const client = db.find('clients', clientId) || {};
            const cleanDoc = (client.cnpj || client.cpf || '00000000000').replace(/[^\d]/g, '');

            const btn = document.getElementById('btnEmitir');
            const btnText = document.getElementById('btnEmitirText');
            const btnLoader = document.getElementById('btnEmitirLoader');

            btn.disabled = true;
            btnText.textContent = 'Emitindo...';
            btnLoader.style.display = 'inline-block';

            try {
                const res = await api('POST', '/api/cobrancas/emitir', {
                    provider: document.getElementById('emProvider').value,
                    billingType: document.getElementById('emProvider').value === 'asaas' ? document.getElementById('emForma').value : undefined,
                    installments: document.getElementById('emProvider').value === 'asaas' && document.getElementById('emForma').value === 'CREDIT_CARD' ? Number(document.getElementById('emParcelas').value) : undefined,
                    contractId, clientId, value, dueDate,
                    services: [servico],
                    observacoes: observacoes,
                    customerPayload: {
                        name: client.razaoSocial || client.fantasia || 'Cliente CRM',
                        email: client.email || '',
                        document: { identity: cleanDoc, type: cleanDoc.length > 11 ? 'CNPJ' : 'CPF' },
                        address: {
                            street: client.endereco || 'Rua Principal',
                            number: client.numero || '123',
                            district: client.bairro || 'Centro',
                            city: client.cidade || 'Sede',
                            state: client.uf || 'SP',
                            zip_code: (client.cep || '01001000').replace(/\D/g, '')
                        }
                    },
                    fineSettings: {
                        juros: parseFloat(document.getElementById('emJuros').value) || 0,
                        multa: parseFloat(document.getElementById('emMulta').value) || 0
                    },
                    userId: session.userId
                });

                if (res.success) {
                    toast('✅ Cobrança emitida!', res.duplicate ? 'Atenção: Boleto já existente detectado.' : (res.linkPagamento ? `Link de pagamento enviado ao cliente. ID: ${res.cobrancaId}` : `Operação realizada com sucesso. ID: ${res.cobrancaId}`), 'success');
                    closeModal('modalEmitir');
                    await loadKPIs();
                    await loadCobrancas();
                } else {
                    toast('Falha na emissão', res.error || 'Acesso negado ou erro no gateway.', 'error');
                }
            } catch (e) {
                toast('Erro Crítico', 'Não foi possível contatar o servidor. Tente novamente mais tarde.', 'error');
            } finally {
                btn.disabled = false;
                btnText.textContent = '🏦 Emitir Cobrança';
                btnLoader.style.display = 'none';
            }
        }

        // ── Detalhe ──
        async function verDetalhe(id) {
            const cob = cobrancas.find(c => c.id === id);
            if (!cob) return;
            const fmtDate = d => d ? new Date(d).toLocaleDateString('pt-BR') : '—';
            const fmtVal = v => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            const clientName = getClientName(cob.client_id);

            document.getElementById('detalheTitle').textContent = `📋 ${clientName} — ${fmtVal(cob.valor)}`;
            // ── Buscar Histórico de Notificações ──
            let notifHistory = '';
            try {
                const nRes = await api('GET', `/api/cobrancas/${id}/notificacoes`);
                if (nRes.success && nRes.data.length) {
                    notifHistory = `
                        <div style="margin-top:16px;border-top:1px solid var(--border-color);padding-top:12px">
                            <h4 style="font-size:.75rem;text-transform:uppercase;color:var(--text-secondary);margin-bottom:8px">Histórico de Notificações</h4>
                            <div class="notif-log" style="font-size:.7rem;max-height:120px;overflow-y:auto">
                                ${nRes.data.map(n => `
                                    <div style="display:flex;justify-content:space-between;margin-bottom:4px">
                                        <span>${n.channel === 'email' ? '📧' : '💬'} ${n.type}</span>
                                        <span style="color:var(--text-secondary)">${fmtDate(n.created_at)}</span>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                    `;
                }
            } catch (e) {}

            document.getElementById('detalheBody').innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
                    <div><span class="status-badge status-${cob.status}" style="font-size:.85rem;padding:5px 14px">${cob.status}</span>
                    ${cob.mock ? '<span class="mock-badge" style="font-size:.75rem">MOCK</span>' : ''}</div>
                    <div style="font-size:.8rem;color:var(--text-secondary)">ID: ${cob.id}</div>
                </div>
                <div class="detail-grid">
                    <div class="detail-item"><div class="dl">Contrato</div><div class="dv">${cob.contract_id}</div></div>
                    <div class="detail-item"><div class="dl">Cliente</div><div class="dv">${clientName}</div></div>
                    <div class="detail-item"><div class="dl">Valor</div><div class="dv" style="color:var(--blue);font-weight:700;font-size:1.1rem">${fmtVal(cob.valor)}</div></div>
                    <div class="detail-item"><div class="dl">Vencimento</div><div class="dv">${fmtDate(cob.data_vencimento)}</div></div>
                    <div class="detail-item"><div class="dl">Gateway</div><div class="dv" style="text-transform:capitalize">${cob.gateway_provider}</div></div>
                    <div class="detail-item"><div class="dl">Gateway ID</div><div class="dv mono">${cob.gateway_charge_id || '—'}</div></div>
                    ${cob.barcode ? `<div class="detail-item full"><div class="dl">Código de Barras</div><div class="dv mono">${cob.barcode}</div></div>` : ''}
                    ${cob.linha_digitavel ? `<div class="detail-item full"><div class="dl">Linha Digitável</div><div class="dv mono">${cob.linha_digitavel}</div></div>` : ''}
                    ${cob.pix_qrcode ? `<div class="detail-item full"><div class="dl">Pix QR Code</div><div class="dv mono" style="font-size:.7rem">${cob.pix_qrcode}</div></div>` : ''}
                    <div class="detail-item"><div class="dl">Emitido em</div><div class="dv">${fmtDate(cob.created_at)}</div></div>
                    <div class="detail-item"><div class="dl">Atualizado</div><div class="dv">${fmtDate(cob.updated_at)}</div></div>
                </div>
                ${notifHistory}
                ${cob.pdf_url ? `<div style="margin-top:16px;text-align:center"><a class="btn btn-primary btn-sm" href="${cob.pdf_url}" target="_blank">📄 Baixar PDF do Boleto</a></div>` : ''}
            `;
            openModal('modalDetalhe');
        }

        // ── Cancelar ──
        async function cancelar(id) {
            if (!confirm('Tem certeza que deseja cancelar esta cobrança?')) return;
            const res = await api('DELETE', `/api/cobrancas/${id}`, { userId: session.userId });
            if (res.success) {
                toast('Cobrança cancelada', '', 'success');
                await loadKPIs();
                await loadCobrancas();
            } else {
                toast('Erro', res.error, 'error');
            }
        }

        // ── Aging Report ──
        async function openAgingReport() {
            openModal('modalAging');
            const body = document.getElementById('agingBody');
            body.innerHTML = '<div style="text-align:center;padding:20px">Calculando inadimplência...</div>';
            
            try {
                const res = await api('GET', '/api/cobrancas/aging');
                if (res.success) {
                    const fmtVal = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                    const totalGeral = res.data.reduce((acc, current) => acc + (current.total || 0), 0);
                    
                    body.innerHTML = `
                        <div style="margin-bottom:20px;padding:12px;background:var(--red-dim);border-radius:8px;text-align:center">
                            <span style="font-size:0.75rem;color:var(--text-secondary);display:block">Total Inadimplente</span>
                            <strong style="font-size:1.4rem;color:var(--red)">${fmtVal(totalGeral)}</strong>
                        </div>
                        <table style="width:100%;border-collapse:collapse">
                            <thead>
                                <tr style="text-align:left;font-size:0.7rem;text-transform:uppercase;color:var(--text-secondary);border-bottom:1px solid var(--border-color)">
                                    <th style="padding:8px">FAIXA DE ATRASO</th>
                                    <th style="padding:8px;text-align:right">QTD</th>
                                    <th style="padding:8px;text-align:right">VALOR</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${res.data.map(row => `
                                    <tr style="border-bottom:1px solid var(--border-color)">
                                        <td style="padding:10px 8px;font-weight:600">${row.bucket}</td>
                                        <td style="padding:10px 8px;text-align:right">${row.qtd}</td>
                                        <td style="padding:10px 8px;text-align:right;color:var(--red);font-weight:700">${fmtVal(row.total)}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                        <p style="font-size:0.65rem;color:var(--text-secondary);margin-top:16px;text-align:center">
                            * Considera apenas cobranças PENDENTES ou em ABERTO com data de vencimento anterior a hoje.
                        </p>
                    `;
                } else {
                    body.innerHTML = `<div style="color:var(--red)">Erro: ${res.error}</div>`;
                }
            } catch (e) { body.innerHTML = '<div style="color:var(--red)">Erro de conexão</div>'; }
        }
        
        async function enviarEmailManual(id) {
            const cob = cobrancas.find(c => c.id === id);
            if (!cob) return;
            const client = db.find('clients', cob.client_id) || {};
            const email = client.email || prompt('Digite o e-mail do cliente:');
            if (!email) return;

            toast('⏳ Enviando...', 'Preparando e-mail de cobrança', 'info');
            try {
                const res = await api('POST', '/api/cobrancas/email', { cobrancaId: id, email });
                if (res.success) {
                    toast('✅ E-mail enviado!', `Enviado para ${email}`, 'success');
                } else {
                    toast('Erro no envio', res.error, 'error');
                }
            } catch (e) { toast('Erro de conexão', 'Middleware indisponível', 'error'); }
        }

        async function openExtrato() {
            openModal('modalExtrato');
            const container = document.getElementById('extratoContent');
            const balanceEl = document.getElementById('extratoBalance');
            container.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-secondary)">⏳ Buscando dados bancários...</div>';
            
            try {
                const res = await api('GET', '/api/cobrancas/extrato');
                if (res.success && res.data) {
                    balanceEl.textContent = `Saldo Atual: ${res.data.balance.toLocaleString('pt-BR', {style:'currency', currency:'BRL'})}`;
                    
                    if (!res.data.items || res.data.items.length === 0) {
                        container.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-secondary)">Nenhuma transação recente encontrada.</div>';
                        return;
                    }

                    container.innerHTML = `
                        <table style="width:100%;font-size:.85rem;border-collapse:separate;border-spacing:0 8px;">
                            <thead>
                                <tr style="text-align:left;color:var(--text-secondary);font-size:.7rem;text-transform:uppercase;">
                                    <th style="padding-bottom:8px">Data</th>
                                    <th style="padding-bottom:8px">Descrição</th>
                                    <th style="padding-bottom:8px;text-align:right">Valor</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${res.data.items.map(it => {
                                    const amount = it.amount || 0;
                                    const color = amount < 0 ? 'var(--red)' : 'var(--green)';
                                    return `<tr>
                                        <td style="padding:8px 0;border-bottom:1px solid var(--border-color);">${new Date(it.date).toLocaleDateString('pt-BR')}</td>
                                        <td style="padding:8px 0;border-bottom:1px solid var(--border-color);">${it.description}</td>
                                        <td style="padding:8px 0;border-bottom:1px solid var(--border-color);text-align:right;font-weight:700;color:${color}">${amount.toLocaleString('pt-BR', {style:'currency', currency:'BRL'})}</td>
                                    </tr>`;
                                }).join('')}
                            </tbody>
                        </table>
                    `;
                } else {
                    container.innerHTML = `<div style="text-align:center;padding:40px;color:var(--red)">${res.error || 'Erro ao carregar extrato.'}</div>`;
                }
            } catch (e) {
                container.innerHTML = '<div style="text-align:center;padding:40px;color:var(--red)">Erro de conexão com o servidor.</div>';
            }
        }

