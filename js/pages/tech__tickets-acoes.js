/* Chamados do tecnico: evidencia, mudanca de status, comentario, novo chamado, transferencia e pecas. Parte 2 de 3; carregado depois de tech__tickets.js, no mesmo escopo global. */
        let isInternal = false;
        let pendingAttachment = null;

        function attachEvidence(input) {
            const file = input.files[0];
            if (!file) return;
            if (!/^image\//.test(file.type)) { toast('Erro', 'Por favor, selecione apenas imagens.', 'error'); return; }
            if (file.size > 2 * 1024 * 1024) { toast('Erro', 'A imagem deve ter no máximo 2MB.', 'error'); return; }

            const reader = new FileReader();
            reader.onload = (e) => {
                // Foto reduzida (max 1280px, JPEG) antes de ir para o banco.
                const reduzir = (window.dbRemote && dbRemote.reduzirImagem) || ((u, cb) => cb(u));
                reduzir(e.target.result, (url) => {
                    pendingAttachment = url;
                    const info = document.getElementById('attachInfo');
                    info.innerHTML = `📎 ${file.name} <button class="btn btn-ghost btn-sm btn-icon" style="color:var(--danger);padding:0 4px" data-on-click="clearAttachment(event)">✕</button>`;
                    info.style.display = 'block';
                });
            };
            reader.readAsDataURL(file);
        }

        function clearAttachment(e) {
            if (e) e.preventDefault();
            pendingAttachment = null;
            document.getElementById('attachInfo').innerHTML = '';
            document.getElementById('attachInfo').style.display = 'none';
        }

        function setInt(v) {
            isInternal = v;
            const pub = document.getElementById('tPub');
            const pri = document.getElementById('tInt');
            const hint = document.getElementById('internalHint');
            if (pub) pub.classList.toggle('active', !v);
            if (pri) pri.classList.toggle('active', v);
            if (hint) hint.style.display = v ? 'block' : 'none';
        }
        async function changeStatus() {
            const newStatus = document.getElementById('detailStatusSelect').value;
            const update = { status: newStatus };
            const t = db.find('tickets', currentDetailId);
            // Falta de peça: o pop-up pede a data prevista de retorno; o servidor grava e audita a espera (cancelar não deixa rastro).
            const pedidoPeca = window.EsperaPecaUi && t ? await EsperaPecaUi.extraDoStatus(newStatus, t.status) : { cancelado: false, extra: null };
            if (pedidoPeca.cancelado) { document.getElementById('detailStatusSelect').value = t.status; return; }
            if (t && pedidoPeca.extra && pedidoPeca.extra.retornoPrevisto && window.ChamadosApi) {
                const rP = await ChamadosApi.mudarStatus(t.id, 'Aguardando Peça', null, pedidoPeca.extra);
                if (rP.bloqueado) { toast('Status não alterado', rP.mensagem, 'error'); document.getElementById('detailStatusSelect').value = t.status; return; }
            }
            if (['resolvido', 'fechado'].includes(newStatus)) {
                if (t && !t.closedAt) update.closedAt = new Date().toISOString();
                // Fire CSAT notification to client (only once)
                if (t && !t.csatNotified && !t.csatRating) {
                    update.csatNotified = true;
                    update.awaitingCsat = true;
                    if (t.clientId) {
                        const clientUser = db.get('users').find(u => u.clientId === t.clientId && u.role === 'cliente');
                        db.insert('notifications', {
                            type: 'csat_request',
                            title: '⭐ Como foi o seu atendimento?',
                            text: `O chamado ${t.num} — "${t.title}" foi resolvido. Avalie o atendimento do técnico!`,
                            ticketId: t.id,
                            targetUserId: clientUser?.id || null,
                            targetClientId: t.clientId,
                            read: false
                        });
                    }
                    logAudit('ticket_resolved', `Chamado ${t.num} marcado como ${newStatus} por ${session.name}`);
                }
            }
            const fechando = ['resolvido', 'fechado'].includes(newStatus) && t && !['resolvido', 'fechado'].includes(t.status);
            if (fechando && window.EstoqueChamado && !(await EstoqueChamado.fechar(db, t, session, confirm))) {
                document.getElementById('detailStatusSelect').value = t.status; return;
            }
            db.update('tickets', currentDetailId, update);
            if (fechando && window.EstoqueChamado) EstoqueChamado.registrarConsumo(db, db.find('tickets', currentDetailId), session);
            toast('Status atualizado', '', 'success'); renderTable();
            // relê o detalhe inteiro: selo de status, espera de peça, reagendamento e histórico
            if (t) viewTicket(t.id);
        }
        async function addComment() {
            const text = document.getElementById('commentText').value.trim();
            if (!text) { toast('Erro', 'Escreva uma mensagem.', 'error'); return; }
            const status = document.getElementById('detailStatusSelect').value;
            const t = db.find('tickets', currentDetailId);
            // Falta de peça pelo formulário de resposta: mesma regra do seletor de status (data prevista obrigatória)
            const pedidoPeca = window.EsperaPecaUi && t ? await EsperaPecaUi.extraDoStatus(status, t.status) : { cancelado: false, extra: null };
            if (pedidoPeca.cancelado) return;
            if (t && pedidoPeca.extra && pedidoPeca.extra.retornoPrevisto && window.ChamadosApi) {
                const rC = await ChamadosApi.mudarStatus(t.id, 'Aguardando Peça', null, pedidoPeca.extra);
                if (rC.bloqueado) { toast('Status não alterado', rC.mensagem, 'error'); return; }
            }
            const update = { status };
            const fechandoC = ['resolvido', 'fechado'].includes(status) && t && !['resolvido', 'fechado'].includes(t.status);
            if (fechandoC && window.EstoqueChamado && !(await EstoqueChamado.fechar(db, t, session, confirm))) return;
            if (['resolvido', 'fechado'].includes(status)) {
                if (t && !t.closedAt) update.closedAt = new Date().toISOString();
                // Fire CSAT notification to client (only once)
                if (t && !t.csatNotified && !t.csatRating) {
                    update.csatNotified = true;
                    update.awaitingCsat = true;
                    if (t.clientId) {
                        const clientUser = db.get('users').find(u => u.clientId === t.clientId && u.role === 'cliente');
                        db.insert('notifications', {
                            type: 'csat_request',
                            title: '⭐ Como foi o seu atendimento?',
                            text: `O chamado ${t.num} — "${t.title}" foi resolvido. Avalie o atendimento do técnico!`,
                            ticketId: t.id,
                            targetUserId: clientUser?.id || null,
                            targetClientId: t.clientId,
                            read: false
                        });
                    }
                    logAudit('ticket_resolved', `Chamado ${t.num} marcado como ${status} por ${session.name}`);
                }
            }
            db.update('tickets', currentDetailId, update);
            db.insert('comments', { ticketId: currentDetailId, authorId: session.userId, authorName: session.name, authorRole: session.role, text, internal: isInternal, attachment: pendingAttachment });
            if (fechandoC && window.EstoqueChamado) EstoqueChamado.registrarConsumo(db, db.find('tickets', currentDetailId), session);
            toast('Resposta adicionada', '', 'success');
            document.getElementById('commentText').value = '';
            clearAttachment();
            viewTicket(currentDetailId); renderTable();
        }

        function changePriority(val, semTela) {
            db.update('tickets', currentDetailId, { priority: val });
            db.insert('comments', { ticketId: currentDetailId, authorId: session.userId, authorName: session.name, authorRole: session.role, text: `⚠️ Prioridade do chamado alterada para: ${val.toUpperCase()}. Prazos de SLA foram recalculados in loco.`, internal: true });
            if (semTela) return; // vindo do botao Salvar: quem chamou mostra o aviso e relê a tela uma vez so
            toast('Prioridade e SLA atualizados!', '', 'success'); viewTicket(currentDetailId); renderTable();
        }

        function changeCategory(val, semTela) {
            db.update('tickets', currentDetailId, { category: val });
            db.insert('comments', { ticketId: currentDetailId, authorId: session.userId, authorName: session.name, authorRole: session.role, text: `🏷 Categoria do chamado alterada para: ${val.toUpperCase()}. Prazos de SLA foram recalculados.`, internal: true });
            if (semTela) return;
            toast('Categoria e SLA atualizados!', '', 'success'); viewTicket(currentDetailId); renderTable();
        }

        // ─── Salvar alterações do chamado ───
        // Status, prioridade e categoria só gravam quando o técnico clica em "Salvar"
        // (antes cada seletor gravava sozinho ao ser trocado, sem chance de conferir).
        let estadoChamado = null, salvandoChamado = false;

        function lerCamposChamado() {
            const v = (id) => { const el = document.getElementById(id); return el ? el.value : null; };
            return { status: v('detailStatusSelect'), priority: v('detailPriority'), category: v('detailCategory') };
        }
        function camposAlterados() {
            if (!estadoChamado) return [];
            const agora = lerCamposChamado();
            return ['status', 'priority', 'category'].filter((k) => agora[k] !== null && agora[k] !== estadoChamado[k]);
        }
        function marcarAlterado() {
            const b = document.getElementById('btnSalvarChamado'); if (!b) return;
            const n = camposAlterados().length;
            b.disabled = salvandoChamado || n === 0;
            b.textContent = salvandoChamado ? 'Salvando…' : (n ? '💾 Salvar (' + n + ')' : '💾 Salvar');
        }
        function capturarEstadoChamado() { estadoChamado = lerCamposChamado(); marcarAlterado(); }

        async function salvarAlteracoes() {
            if (salvandoChamado) return;
            const id = currentDetailId;
            if (!db.find('tickets', id)) return;
            const mudou = camposAlterados();
            if (!mudou.length) { toast('Nada para salvar', 'Nenhum campo foi alterado.', 'info'); return; }
            const novo = lerCamposChamado();
            salvandoChamado = true; marcarAlterado();
            const falhas = [];
            try {
                if (mudou.includes('priority')) changePriority(novo.priority, true);
                if (mudou.includes('category')) changeCategory(novo.category, true);
                // o status vai por último: pode pedir data de peça ou baixa de estoque e o servidor pode recusar
                if (mudou.includes('status')) {
                    await changeStatus();
                    const atual = db.find('tickets', id);
                    if (!atual || atual.status !== novo.status) falhas.push('status');
                }
            } finally {
                salvandoChamado = false;
                viewTicket(id); renderTable();
            }
            if (falhas.length) toast('Salvo em parte', 'Não foi possível alterar: ' + falhas.join(', ') + '. O restante foi salvo.', 'warning');
            else toast('Alterações salvas', mudou.length + (mudou.length === 1 ? ' campo atualizado.' : ' campos atualizados.'), 'success');
        }

        // ─── Create Ticket ───
        function openNewTicket() {
            const clients = db.get('clients').filter(c => c.status === 'ativo');
            document.getElementById('ntClientId').innerHTML =
                clients.map(c => `<option value="${c.id}">${esc(c.fantasia || c.razaoSocial)}</option>`).join('');
            const staff = db.get('users').filter(u => ['tecnico', 'admin', 'superadmin'].includes(u.role) && !u.deactivated);
            document.getElementById('ntAssignTo').innerHTML =
                `<option value="${session.userId}|${esc(session.name)}" selected>${esc(session.name)} (você)</option>` +
                staff.filter(u => u.id !== session.userId).map(u => `<option value="${u.id}|${esc(u.name)}">${esc(u.name)}</option>`).join('');
            document.getElementById('ntTitle').value = '';
            document.getElementById('ntDesc').value = '';
            document.getElementById('ntPriority').value = 'media';
            document.getElementById('ntStatus').value = 'aberto';
            document.getElementById('ntCategory').value = 'corretiva';
            onNtClientChange();
            openModal('modalNewTicket');
        }

        function onNtClientChange() {
            const clientId = document.getElementById('ntClientId').value;
            const contracts = clientId ? db.findBy('contracts', 'clientId', clientId).filter(c => c.status === 'ativo') : [];
            document.getElementById('ntContractId').innerHTML =
                '<option value="">Sem contrato</option>' +
                contracts.map(c => `<option value="${c.id}">${SLA_CONFIG[c.type]?.label || c.type} — SLA ${c.slaH}h</option>`).join('');
        }

        function createTicket() {
            const clientId = document.getElementById('ntClientId').value;
            const title = document.getElementById('ntTitle').value.trim();
            if (!clientId || !title) { toast('Obrigatório', 'Selecione o cliente e informe o título.', 'error'); return; }
            const client = db.find('clients', clientId);
            const contractId = document.getElementById('ntContractId').value;
            const contract = contractId ? db.find('contracts', contractId) : null;
            const assignVal = document.getElementById('ntAssignTo').value;
            const [assignId, assignName] = assignVal ? assignVal.split('|') : [session.userId, session.name];
            const ticket = db.insert('tickets', {
                num: nextTicketNum(),
                clientId, clientName: client?.fantasia || client?.razaoSocial || clientId,
                contractId: contractId || null, contractType: contract?.type || 'basico',
                title,
                category: document.getElementById('ntCategory').value,
                priority: document.getElementById('ntPriority').value,
                status: document.getElementById('ntStatus').value,
                assignedTo: assignId || null,
                assignedName: assignName || null,
                description: document.getElementById('ntDesc').value.trim()
            });
            logAudit('create_ticket', `Criou chamado ${ticket.num} para ${client?.fantasia || clientId} (via portal técnico).`);
            toast('Chamado criado!', ticket.num, 'success');
            closeModal('modalNewTicket'); renderTable();
        }

        // ─── Transfer ───
        function openTransferModal() {
            const t = db.find('tickets', currentDetailId); if (!t) return;
            document.getElementById('transferTicketLabel').textContent = `${t.num} — ${t.title}`;
            document.getElementById('transferReason').value = '';
            const staff = db.get('users').filter(u => ['admin', 'superadmin', 'tecnico'].includes(u.role) && !u.deactivated && u.id !== session.userId);
            document.getElementById('transferToSelect').innerHTML = '<option value="">— Selecione —</option>' + staff.map(u => `<option value="${u.id}|${esc(u.name)}">${esc(u.name)} (${u.role})</option>`).join('');
            openModal('modalTransfer');
        }

        function confirmTransfer() {
            const val = document.getElementById('transferToSelect').value;
            const reason = document.getElementById('transferReason').value.trim();
            if (!val) return toast('Selecione o destinatário', '', 'warning');
            if (!reason) return toast('Motivo obrigatório', '', 'warning');
            const [toId, toName] = val.split('|');
            const t = db.find('tickets', currentDetailId); if (!t) return;
            db.insert('transfers', { ticketId: t.id, ticketNum: t.num, ticketTitle: t.title, fromUserId: session.userId, fromUserName: session.name, toUserId: toId, toUserName: toName, reason });
            db.update('tickets', t.id, { assignedTo: toId, assignedName: toName });
            db.insert('comments', { ticketId: t.id, authorId: session.userId, authorName: session.name, authorRole: session.role, text: `🔄 Chamado transferido para ${toName}. Motivo: ${reason}`, internal: true });
            db.insert('notifications', { type: 'transfer', title: '🔄 Chamado transferido para você', text: `${t.num} foi transferido por ${session.name}.`, ticketId: t.id, targetUserId: toId, read: false });
            logAudit('transfer', `Transferiu ${t.num} de ${session.name} → ${toName}. Motivo: ${reason}`);
            toast('Chamado transferido!', `Para: ${toName}`, 'success');
            closeModal('modalTransfer'); viewTicket(currentDetailId); renderTable();
        }

        // ─── Part Requests ───
        function openAddParts() {
            document.getElementById('partSearch').value = '';
            renderPartList();
            openModal('modalAddParts');
        }

        function renderPartList() {
            const q = document.getElementById('partSearch').value.toLowerCase();
            const items = db.get('inventory').filter(p => (p.status || '').toLowerCase() === 'ativo' && ((p.name || '').toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q)));
            document.getElementById('partList').innerHTML = items.map(p => `
                <div style="display:flex;align-items:center;justify-content:space-between;padding:10px;border-bottom:1px solid var(--border)">
                    <div>
                        <div style="font-size:.85rem;font-weight:600">${esc(p.name)}</div>
                        <div style="font-size:.75rem;color:var(--text-secondary)">SKU: ${esc(p.sku)} · Saldo: ${p.currentStock}</div>
                    </div>
                    <div style="display:flex;gap:4px;align-items:center">
                        <div style="display:flex;flex-direction:column;gap:4px">
                            <label style="font-size:0.65rem;color:var(--text-secondary)">Qtd</label>
                            <input type="number" id="qty_${p.id}" value="1" min="1" max="${p.currentStock}" style="width:45px;height:28px;font-size:.8rem;padding:0 4px;border-radius:4px;border:1px solid var(--border);background:var(--bg-hover);color:var(--text-primary)">
                        </div>
                        <div style="display:flex;flex-direction:column;gap:4px">
                            <label style="font-size:0.65rem;color:var(--text-secondary)">Vlr Unit. (R$)</label>
                            <input type="number" id="price_${p.id}" value="${p.salePrice || 0}" step="0.01" style="width:70px;height:28px;font-size:.8rem;padding:0 4px;border-radius:4px;border:1px solid var(--border);background:var(--bg-hover);color:var(--text-primary)">
                        </div>
                        <button class="btn btn-primary btn-sm" style="align-self: flex-end" data-on-click="addPart('${p.id}')" ${p.currentStock <= 0 ? 'disabled' : ''}>Add</button>
                    </div>
                </div>
            `).join('') || '<p style="padding:20px;text-align:center;color:var(--text-secondary)">Nenhum produto encontrado.</p>';
        }

        function addPart(pid) {
            const p = db.find('inventory', pid);
            const qty = parseInt(document.getElementById('qty_' + pid).value) || 0;
            const price = parseFloat(document.getElementById('price_' + pid).value) || 0;
            if (qty <= 0) return toast('Erro', 'Quantidade inválida', 'error');
            if (qty > p.currentStock) return toast('Erro', 'Saldo insuficiente no estoque', 'error');

            const t = db.find('tickets', currentDetailId);

            // Lança o movimento já aprovado, dando baixa
            db.insert('stock_movements', {
                productId: pid, productName: p.name, productSku: p.sku,
                type: 'saida', quantity: -qty, status: 'pendente',
                unitPrice: price || p.salePrice || p.sellPrice || 0,
                ticketId: t.id, ticketNum: t.num,
                technicianId: session.userId, technicianName: session.name,
                notes: `Adicionado via técnico no chamado ${t.num}`
            });

            // Promove o abatimento no inventário
            db.update('inventory', pid, { currentStock: p.currentStock - qty });

            // Injeta o log no ticket notificando a ação
            db.insert('comments', {
                ticketId: t.id, authorId: session.userId, authorName: session.name, authorRole: session.role,
                text: `📦 Insumo Adicionado: ${qty}x ${p.name} (SKU: ${p.sku}).`, internal: true
            });

            toast('Adicionada!', `Peça vinculada ao chamado: ${p.name}`, 'success');
            renderPartList();
            viewTicket(currentDetailId);
            checkProposalEnabled();
        }

        function confirmRemovePart(mid) {
            if (!confirm('Deseja realmente remover esta peça do chamado?')) return false;

            const m = db.find('stock_movements', mid);
            if (!m) return false;

            // Como as peças inseridas pelos técnicos afetam o estoque automaticamente (status 'aprovado'),
            // o estorno precisa repor essa quantia fisicamente na base.
            if (window.EstoqueChamado) EstoqueChamado.devolverNaRemocao(db, m);
            else if (m.status === 'aprovado' || m.status === 'pendente') {
                const p = db.find('inventory', m.productId);
                if (p) {
                    db.update('inventory', p.id, { currentStock: p.currentStock + Math.abs(m.quantity) });
                }
            }

            const t = db.find('tickets', currentDetailId);
            db.insert('comments', {
                ticketId: t.id, authorId: session.userId, authorName: session.name, authorRole: session.role,
                text: `🗑️ Peça Removida: ${Math.abs(m.quantity)}x ${m.productName} (SKU: ${m.productSku}).\nSaldo de inventário re-estornado à prateleira.`, internal: true
            });

            toast('Peça Removida', m.productName, 'success');
            db.delete('stock_movements', mid);
            viewTicket(currentDetailId);
            checkProposalEnabled();
            return true;
        }

