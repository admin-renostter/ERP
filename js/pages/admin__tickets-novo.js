/* Chamados (escritorio): transferencia, novo chamado, exclusao e exportacao. Parte 3 de 4. */
        // ─── Transfer ───
        function openTransferModal() {
            const t = db.find('tickets', currentDetailId); if (!t) return;
            document.getElementById('transferTicketLabel').textContent = `Chamado: ${t.num} — ${t.title}`;
            document.getElementById('transferReason').value = '';

            const staff = db.get('users').filter(u =>
                ['admin', 'superadmin', 'tecnico'].includes(u.role) &&
                !u.deactivated &&
                u.id !== session.userId
            );
            document.getElementById('transferToSelect').innerHTML =
                '<option value="">— Selecione o responsável —</option>' +
                staff.map(u => `<option value="${u.id}|${esc(u.name)}">${esc(u.name)} (${u.role})</option>`).join('');

            openModal('modalTransfer');
        }

        async function confirmTransfer() {
            const val = document.getElementById('transferToSelect').value;
            const reason = document.getElementById('transferReason').value.trim();
            if (!val) return toast('Selecione o destinatário', '', 'warning');
            if (!reason) return toast('Motivo obrigatório', 'Informe o motivo da transferência.', 'warning');

            const [toId, toName] = val.split('|');
            const t = db.find('tickets', currentDetailId); if (!t) return;
            if (atribuindo) return;
            atribuindo = true;
            let nr;
            try { nr = await confirmarNrAntesDeAtribuir(toId); } finally { atribuindo = false; }
            if (!nr.ok) return;
            registrarAtribuicaoNr(t.id, toId, nr.justificativa);

            // Save transfer record
            db.insert('transfers', {
                ticketId: t.id,
                ticketNum: t.num,
                ticketTitle: t.title,
                fromUserId: session.userId,
                fromUserName: session.name,
                toUserId: toId,
                toUserName: toName,
                reason,
            });

            // Update ticket assignment
            db.update('tickets', t.id, { assignedTo: toId, assignedName: toName });

            // Add timeline comment
            db.insert('comments', {
                ticketId: t.id,
                authorId: session.userId,
                authorName: session.name,
                authorRole: session.role,
                text: `🔄 Chamado transferido para ${toName}. Motivo: ${reason}`,
                internal: true,
            });

            // Notify recipient
            db.insert('notifications', {
                type: 'transfer',
                title: '🔄 Chamado transferido para você',
                text: `${t.num} — "${t.title}" foi transferido por ${session.name}.`,
                ticketId: t.id,
                targetUserId: toId,
                read: false,
            });

            // Audit log
            logAudit('transfer', `Transferiu ${t.num} de ${session.name} → ${toName}. Motivo: ${reason}`);

            toast('Chamado transferido!', `Atribuído a ${toName}`, 'success');
            closeModal('modalTransfer');
            viewTicket(currentDetailId);
            loadKpis(); renderTable();
        }

        // ─── Create Ticket ───
        function openNewTicket() {
            document.getElementById('ntClientId').value = '';
            document.getElementById('ntClientSearch').value = '';
            const staff = db.get('users').filter(u => ['tecnico', 'admin'].includes(u.role) && !u.deactivated);
            document.getElementById('ntAssignTo').innerHTML = '<option value="">Sem atribuição</option>' + staff.map(u => `<option value="${u.id}|${esc(u.name)}">${esc(u.name)}</option>`).join('');
            document.getElementById('ntTitle').value = ''; document.getElementById('ntDesc').value = '';
            document.getElementById('ntPriority').value = 'media'; document.getElementById('ntStatus').value = 'aberto';
            onClientChange();
            openModal('modalNewTicket');
        }

        function searchClients(q) {
            const resEl = document.getElementById('ntClientResults');
            if (!q || q.trim().length === 0) {
                resEl.style.display = 'none';
                document.getElementById('ntClientId').value = '';
                onClientChange();
                return;
            }
            const qLower = q.toLowerCase();
            const matches = db.get('clients').filter(c =>
                (c.fantasia?.toLowerCase().includes(qLower) || c.razaoSocial?.toLowerCase().includes(qLower) || c.doc?.replace(/\D/g, '').includes(q.replace(/\D/g, '')) || c.email?.toLowerCase().includes(qLower)) && c.status === 'ativo'
            );

            if (matches.length === 0) {
                resEl.innerHTML = '<div style="padding:10px; color:var(--text-muted); text-align:center; font-size:0.85rem">Nenhum cliente encontrado</div>';
                resEl.style.display = 'block';
                return;
            }

            resEl.innerHTML = matches.map(c => {
                const title = c.fantasia || c.razaoSocial;
                const sub = c.doc ? ` (${c.doc})` : '';
                return `<div class="autocomplete-item" style="padding:10px; cursor:pointer; border-bottom:1px solid var(--border); font-size:0.9rem" data-on-mousedown="selectClient('${c.id}', '${esc(title)}')">
                    <strong>${esc(title)}</strong><span style="color:var(--text-muted); font-size:0.8rem">${esc(sub)}</span>
                </div>`;
            }).join('');
            resEl.style.display = 'block';
        }

        function selectClient(id, name) {
            document.getElementById('ntClientId').value = id;
            document.getElementById('ntClientSearch').value = name;
            document.getElementById('ntClientResults').style.display = 'none';
            onClientChange();
        }

        document.addEventListener('mousedown', (e) => {
            const searchEl = document.getElementById('ntClientSearch');
            const resEl = document.getElementById('ntClientResults');
            if (searchEl && resEl && e.target !== searchEl && !resEl.contains(e.target)) {
                resEl.style.display = 'none';
            }
        });

        function onClientChange() {
            const clientId = document.getElementById('ntClientId').value;
            const contracts = db.findBy('contracts', 'clientId', clientId).filter(c => c.status === 'ativo');
            document.getElementById('ntContractId').innerHTML = '<option value="">Sem contrato</option>' + contracts.map(c => `<option value="${c.id}">${c.type}</option>`).join('');
        }

        async function createTicket() {
            const clientId = document.getElementById('ntClientId').value;
            const title = document.getElementById('ntTitle').value.trim();
            if (!clientId || !title) { toast('Obrigatório', 'Selecione o cliente e informe o título.', 'error'); return; }
            if (atribuindo) return;
            const [preAssignId] = document.getElementById('ntAssignTo').value.split('|');
            atribuindo = true;
            let nr;
            try { nr = await confirmarNrAntesDeAtribuir(preAssignId); } finally { atribuindo = false; }
            if (!nr.ok) return;
            const client = db.find('clients', clientId);
            const contractId = document.getElementById('ntContractId').value;
            const contract = contractId ? db.find('contracts', contractId) : null;
            const assignVal = document.getElementById('ntAssignTo').value;
            const [assignId, assignName] = assignVal.split('|');

            const ticket = db.insert('tickets', {
                num: nextTicketNum(), clientId, clientName: client?.fantasia || client?.razaoSocial || clientId,
                contractId: contractId || null, contractType: contract?.type || 'basico',
                title, category: document.getElementById('ntCategory').value,
                priority: document.getElementById('ntPriority').value,
                status: document.getElementById('ntStatus').value,
                assignedTo: assignId || null, assignedName: assignName || null,
                description: document.getElementById('ntDesc').value.trim()
            });
            registrarAtribuicaoNr(ticket.id, assignId, nr.justificativa);
            logAudit('create_ticket', `Criou chamado ${ticket.num} para ${client?.fantasia || clientId}.`);
            toast('Chamado criado', ticket.num, 'success');
            closeModal('modalNewTicket'); loadKpis(); renderTable();
            if (window.updateTicketBadge) window.updateTicketBadge();
        }

        function delTicket(id, e) {
            e.stopPropagation();
            if (!confirm('Excluir este chamado?')) return;
            db.delete('tickets', id); toast('Chamado excluído', '', 'success'); loadKpis(); renderTable();
            if (window.updateTicketBadge) window.updateTicketBadge();
        }

        function exportTickets() {
            const data = getFiltered().map(t => {
                const cli = db.find('clients', t.clientId) || {};
                return { num: t.num, titulo: t.title, cliente: t.clientName, endereco: clientAddr(cli), telefone: clientPhone(cli), status: t.status, prioridade: t.priority, tecnico: t.assignedName || '', abertura: fmt.date(t.createdAt) };
            });
            exportCSV(data, 'chamados-renostter.csv');
            toast('CSV exportado', '', 'success');
        }

        function clientAddr(client) {
            if (!client) return '';
            return [client.logradouro, client.numero, client.bairro, client.cidade].filter(Boolean).join(', ');
        }
        function clientPhone(client) {
            if (!client) return '';
            return client.celular || client.telefone || '';
        }

