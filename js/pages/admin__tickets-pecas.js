/* Chamados (escritorio): pecas, aprovacao de proposta e a carga inicial da tela. Parte 4 de 4; precisa ser a ultima (executa initSidebar e loadAllTickets ao fim). */
        // ─── Part Management ───
        function openAdminAddPart() {
            document.getElementById('adminPartSearch').value = '';
            renderAdminPartList();
            openModal('modalAdminAddPart');
        }

        function renderAdminPartList() {
            const q = document.getElementById('adminPartSearch').value.toLowerCase();
            const items = db.get('inventory').filter(p =>
                (p.status || '').toLowerCase() === 'ativo' &&
                ((p.name || '').toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q))
            );
            document.getElementById('adminPartList').innerHTML = items.map(p => `
                <div style="display:flex;align-items:center;justify-content:space-between;padding:12px;border-bottom:1px solid var(--border)">
                    <div>
                        <div style="font-size:.85rem;font-weight:600">${esc(p.name)}</div>
                        <div style="font-size:.75rem;color:var(--text-secondary)">SKU: ${esc(p.sku)} · Saldo: ${p.currentStock}</div>
                    </div>
                    <div style="display:flex;gap:4px">
                        <input type="number" id="aqty_${p.id}" value="1" min="1" max="${p.currentStock}" style="width:50px;height:30px;font-size:.8rem;padding:0 4px;border-radius:4px;border:1px solid var(--border);background:var(--bg-hover);color:var(--text-primary)">
                        <button class="btn btn-primary btn-sm" data-on-click="adminAddPart('${p.id}')" ${p.currentStock <= 0 ? 'disabled' : ''}>Adicionar</button>
                    </div>
                </div>
            `).join('') || '<p style="padding:20px;text-align:center;color:var(--text-secondary)">Nenhum produto encontrado.</p>';
        }

        function adminAddPart(pid) {
            const p = db.find('inventory', pid);
            const qty = parseInt(document.getElementById('aqty_' + pid).value) || 0;
            if (qty <= 0) return toast('Erro', 'Quantidade inválida', 'error');
            if (qty > p.currentStock) return toast('Erro', 'Saldo insuficiente', 'error');

            const t = db.find('tickets', currentDetailId);

            if (swapMovementId) {
                const oldM = db.find('stock_movements', swapMovementId);
                const oldProductName = oldM ? oldM.productName : 'Peça desconhecida';
                const oldProductSku = oldM ? oldM.productSku : '';

                // Exclusão silenciosa (estorno) antes de alocar a nova
                confirmRemovePart(swapMovementId, true);

                // Registra auditoria/comentário sobre a troca
                db.insert('comments', {
                    ticketId: t.id, authorId: session.userId, authorName: session.name, authorRole: session.role,
                    text: `🔄 Troca de Insumo: [${oldProductName} - SKU: ${oldProductSku}] foi substituído por [${qty}x ${p.name} - SKU: ${p.sku}].`, internal: true
                });

                swapMovementId = null;
                closeModal('modalAdminAddPart');
            }

            const mov = db.insert('stock_movements', {
                productId: pid, productName: p.name, productSku: p.sku,
                unitPrice: p.sellPrice || 0,
                type: 'saida', quantity: -qty, status: 'aprovado',
                ticketId: t.id, ticketNum: t.num,
                technicianId: session.userId, technicianName: session.name,
                notes: `Adicionado manualmente via admin no chamado ${t.num}`
            });

            db.update('inventory', pid, { currentStock: p.currentStock - qty });
            toast('Peça vinculada!', p.name, 'success');
            viewTicket(currentDetailId);
        }

        function approvePart(mid) {
            const m = db.find('stock_movements', mid);
            const r = EstoqueChamado.mudar(db, mid, 'aprovado');
            if (!r.ok) return toast('Erro', r.erro, 'error');
            toast('Aprovado!', 'O saldo da peça já estava reservado no chamado.', 'success');
            viewTicket(currentDetailId);
        }

        function rejectPart(mid) {
            EstoqueChamado.mudar(db, mid, 'rejeitado');
            toast('Rejeitado', 'A solicitação foi cancelada e o saldo voltou ao estoque.', 'info');
            viewTicket(currentDetailId);
        }

        let swapMovementId = null;

        function openSwapPart(mid) {
            swapMovementId = mid;
            document.querySelector('#modalAdminAddPart .modal-title').textContent = '🔄 Selecionar nova peça (Troca)';
            document.getElementById('adminPartSearch').value = '';
            renderAdminPartList();
            openModal('modalAdminAddPart');
        }

        function confirmRemovePart(mid, isSilentSwap = false) {
            if (!isSilentSwap && !confirm('Deseja realmente remover esta peça do chamado?')) return false;

            const m = db.find('stock_movements', mid);
            if (!m) return false;

            // Se a peça ainda está baixada do estoque (pendente ou aprovada), devolve o saldo
            EstoqueChamado.devolverNaRemocao(db, m);

            // Registrar log no ticket
            if (!isSilentSwap) {
                const t = db.find('tickets', currentDetailId);
                db.insert('comments', {
                    ticketId: t.id, authorId: session.userId, authorName: session.name, authorRole: session.role,
                    text: `🗑️ Peça removida: ${Math.abs(m.quantity)}x ${m.productName} (SKU: ${m.productSku}).`, internal: true
                });
                toast('Peça removida', m.productName, 'success');
            }

            db.delete('stock_movements', mid);
            if (!isSilentSwap) viewTicket(currentDetailId);
            return true;
        }

        function updateTotalPrevisto(t, parts) {
            const total = parts.reduce((sum, p) => sum + (Math.abs(p.quantity) * (p.unitPrice || 0)), 0);
            const el = document.getElementById('detailTotalPrevisto');
            if (el) el.textContent = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        }


        // ─── Proposal Approval (Admin) ───
        function renderProposalApproval(t) {
            const pendingParts = db.get('stock_movements').filter(m => m.ticketId === t.id && m.status === 'pendente');
            
            // New "Send" button for admin if there are pending items to send
            if (t.status !== 'aguardando_aprovacao_pecas' && pendingParts.length > 0) {
                 return `
                <div style="margin-top:16px; padding:16px; background:var(--bg-inset); border:1px solid var(--blue); border-radius:12px">
                    <button class="btn btn-primary" style="width:100%" data-on-click="Proposals.sendForApproval('${t.id}', session)">🚀 Enviar Peças para Aprovação Cliente</button>
                </div>`;
            }

            if (t.status !== 'aguardando_aprovacao_pecas') return '';

            return `
            <div style="margin-top:16px; padding:16px; background:var(--bg-inset); border:1px solid var(--orange); border-radius:12px; animation: fadeInUp 0.3s ease">
                <div style="display:flex; align-items:center; gap:8px; margin-bottom:12px">
                    <span style="font-size:1.2rem">📄</span>
                    <h4 style="margin:0; font-size:0.9rem; color:var(--orange)">Aprovação Pendente (Cliente)</h4>
                </div>
                
                <div style="font-size:0.8rem; color:var(--text-secondary); margin-bottom:12px">
                    Esta proposta aguarda ação do cliente. Você pode aprovar em lote se necessário.
                </div>

                <div style="display:flex; gap:8px">
                    <button class="btn btn-primary btn-sm" style="flex:1" data-on-click="Proposals.approveAll('${t.id}', session)">Aprovar Todos (Admin)</button>
                    <button class="btn btn-ghost btn-sm" style="flex:1; border-color:var(--danger); color:var(--danger)" data-on-click="rejectBatchPrompt('${t.id}')">Reprovar Todos</button>
                </div>
            </div>`;
        }

        function rejectBatchPrompt(id) {
            const reason = prompt('Informe o motivo da reprovação em lote:');
            if (reason === null) return;
            const parts = db.get('stock_movements').filter(m => m.ticketId === id && m.status === 'pendente');
            parts.forEach(p => Proposals.rejectItem(p.id, session, reason));
        }

        // ─── Refresh all ───
        function loadAllTickets() {
            try {
                loadKpis();
                renderTable();
                const lu = document.getElementById('lastUpdated');
                if (lu) {
                    lu.textContent = 'Atualizado: ' + new Date().toLocaleTimeString('pt-BR');
                    lu.classList.remove('error');
                }
            } catch(e) {
                console.error('Tickets refresh error:', e);
                const lu = document.getElementById('lastUpdated');
                if (lu) {
                    lu.textContent = 'Erro ao carregar. Tente novamente.';
                    lu.classList.add('error');
                }
            }
        }

        initSidebar();
        loadAllTickets();
        setInterval(loadAllTickets, 300000); // auto-refresh a cada 5 min
    
