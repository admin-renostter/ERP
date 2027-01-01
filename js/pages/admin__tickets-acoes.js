/* Chamados (escritorio): acoes dentro do chamado (status, comentario, prioridade, atribuicao, checklist, tempo, retorno). Parte 2 de 4; carregado depois de admin__tickets.js, no mesmo escopo global. */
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

        function setInternal(v) {
            isInternal = v;
            const pub = document.getElementById('togglePublic');
            const pri = document.getElementById('toggleInternal');
            const hint = document.getElementById('internalHint');
            if (pub) pub.classList.toggle('active', !v);
            if (pri) pri.classList.toggle('active', v);
            if (hint) hint.style.display = v ? 'block' : 'none';
        }

        async function changeStatus() {
            const t = db.find('tickets', currentDetailId); if (!t) return;
            const seletor = document.getElementById('detailStatusSelect');
            const newStatus = seletor.value;
            // Falta de peça: o pop-up pede a data prevista de retorno antes de qualquer gravação (cancelar não deixa rastro).
            const pedidoPeca = window.EsperaPecaUi ? await EsperaPecaUi.extraDoStatus(newStatus, t.status) : { cancelado: false, extra: null };
            if (pedidoPeca.cancelado) { seletor.value = t.status; return; }
            const extraPeca = pedidoPeca.extra;
            const fechando = ['resolvido', 'fechado'].includes(newStatus) && !['resolvido', 'fechado'].includes(t.status);
            // Fase 3.4: a pergunta do estoque vem antes de qualquer gravacao; cancelar nao pode deixar rastro (aviso ao cliente, status).
            if (fechando && window.EstoqueChamado && !(await EstoqueChamado.fechar(db, t, session, confirm))) {
                seletor.value = t.status; return;
            }
            // Fase 3.4: o servidor confere a tabela de transicoes, avisa se alguem mexeu antes, audita e publica "chamado resolvido".
            // Se ele recusar, nada muda aqui. Se nao responder (sem rede, sem sessao), a tela segue pelo caminho de sempre.
            const mapa = window.dbRemote && window.dbRemote.map;
            const de = mapa && mapa.statusUiParaDb ? mapa.statusUiParaDb(t.status) : null;
            const para = mapa && mapa.statusUiParaDb ? mapa.statusUiParaDb(newStatus) : null;
            if (window.ChamadosApi && de && para && (de !== para || (extraPeca && extraPeca.retornoPrevisto))) {
                const r = await ChamadosApi.mudarStatus(t.id, para, ChamadosApi.vistoSeguro(de), extraPeca);
                if (r.bloqueado) {
                    toast('Status não alterado', r.mensagem, 'error');
                    seletor.value = t.status;
                    if (r.codigo === 'CONFLITO' && window.dbRemote && window.dbRemote.recarregar) { window.dbRemote.recarregar(); loadKpis(); renderTable(); }
                    return;
                }
            }
            const update = { status: newStatus };
            if (['resolvido', 'fechado'].includes(newStatus) && !t.closedAt) update.closedAt = new Date().toISOString();
            // Fire CSAT notification to client (only once)
            if (['resolvido', 'fechado'].includes(newStatus) && !t.csatNotified && !t.csatRating && t.clientId) {
                update.csatNotified = true;
                update.awaitingCsat = true;
                const clientUser = db.get('users').find(u => u.clientId === t.clientId && u.role === 'cliente');
                db.insert('notifications', {
                    type: 'csat_request',
                    title: '⭐ Como foi o seu atendimento?',
                    text: `O chamado ${t.num} — "${t.title}" foi resolvido. Avalie o atendimento!`,
                    ticketId: t.id,
                    targetUserId: clientUser?.id || null,
                    targetClientId: t.clientId,
                    read: false
                });
                logAudit('ticket_resolved', `Chamado ${t.num} marcado como ${newStatus} por ${session.name}`);
            }
            try { db.update('tickets', t.id, update); } catch (e) {
                // o aviso de erro ja foi dado; se o servidor chegou a mudar o status, a tela volta a refletir o que ele tem
                if (window.dbRemote && window.dbRemote.recarregar) window.dbRemote.recarregar();
                loadKpis(); renderTable(); return;
            }
            if (fechando && window.EstoqueChamado) EstoqueChamado.registrarConsumo(db, db.find('tickets', t.id), session);
            toast('Status atualizado', TICKET_STATUS[newStatus]?.label, 'success');
            // relê o detalhe inteiro: selo de status, "última atualização", espera de peça, reagendamento e histórico
            viewTicket(t.id);
            loadKpis(); renderTable();
            if (window.updateTicketBadge) window.updateTicketBadge();
        }

        function updatePartStatus(partId, newStatus) {
            const item = db.find('stock_movements', partId);
            if (!item) return;
            const labels = { pendente: 'Pendente', aprovado: 'Aprovado', reprovado: 'Reprovado', expirado: 'Expirado' };
            const oldStatus = item.status || 'pendente';
            const extraPeca = { updatedBy: session.userId, updatedAt: new Date().toISOString() };
            if (window.EstoqueChamado) {
                const r = EstoqueChamado.mudar(db, partId, newStatus, extraPeca);
                if (!r.ok) { toast('Saldo', r.erro, 'error'); viewTicket(currentDetailId); return; }
            } else {
                db.update('stock_movements', partId, Object.assign({ status: newStatus }, extraPeca));
            }
            db.insert('comments', {
                ticketId: currentDetailId,
                authorId: session.userId,
                authorName: session.name,
                authorRole: session.role,
                text: '🔄 Status de "' + item.productName + '" alterado de "' + (labels[oldStatus] || oldStatus) + '" para "' + (labels[newStatus] || newStatus) + '".',
                internal: false
            });
            if (newStatus === 'aprovado') {
                const updated = db.find('stock_movements', partId);
                try { Proposals.syncFinancial(updated, session); } catch(e) {}
            }
            // Check if all items resolved → revert ticket status
            const pending = db.get('stock_movements').filter(m => m.ticketId === currentDetailId && m.status === 'pendente');
            if (pending.length === 0) {
                const tk = db.find('tickets', currentDetailId);
                if (tk && tk.status === 'aguardando_aprovacao_pecas') {
                    db.update('tickets', currentDetailId, { status: 'andamento' });
                }
            }
            logAudit('part_status_change', 'Status de "' + item.productName + '" alterado para "' + newStatus + '" no chamado ' + currentDetailId);
            toast('Status atualizado!', '', 'success');
            viewTicket(currentDetailId);
        }

        async function addComment() {
            const text = document.getElementById('commentText').value.trim();
            if (!text) { toast('Erro', 'Escreva uma mensagem.', 'error'); return; }
            const status = document.getElementById('commentStatus').value;
            const t = db.find('tickets', currentDetailId);
            // Falta de peça pelo formulário de resposta: mesma regra do seletor de status (data prevista obrigatória)
            const pedidoPeca = window.EsperaPecaUi && t ? await EsperaPecaUi.extraDoStatus(status, t.status) : { cancelado: false, extra: null };
            if (pedidoPeca.cancelado) return;
            if (t && pedidoPeca.extra && pedidoPeca.extra.retornoPrevisto && window.ChamadosApi) {
                const mapaC = window.dbRemote && window.dbRemote.map;
                const deC = mapaC && mapaC.statusUiParaDb ? mapaC.statusUiParaDb(t.status) : null;
                const rC = await ChamadosApi.mudarStatus(t.id, 'Aguardando Peça', deC ? ChamadosApi.vistoSeguro(deC) : null, pedidoPeca.extra);
                if (rC.bloqueado) { toast('Status não alterado', rC.mensagem, 'error'); return; }
            }
            const update = { status };
            const fechandoC = ['resolvido', 'fechado'].includes(status) && t && !['resolvido', 'fechado'].includes(t.status);
            if (fechandoC && window.EstoqueChamado && !(await EstoqueChamado.fechar(db, t, session, confirm))) return;

            // Check for @mentions
            const mentions = text.match(/@(\w+)/g);
            if (mentions) {
                mentions.forEach(m => {
                    const userName = m.substring(1);
                    const targetUser = db.get('users').find(u => u.name.toLowerCase().replace(/\s/g, '') === userName.toLowerCase());
                    if (targetUser) {
                        db.insert('notifications', {
                            type: 'mention',
                            title: '🔔 Você foi mencionado!',
                            text: `${session.name} mencionou você no chamado ${t.num}`,
                            ticketId: t.id,
                            targetUserId: targetUser.id,
                            read: false
                        });
                        toast('Menção enviada', `Notificação enviada para ${targetUser.name}`, 'info');
                    }
                });
            }

            if (['resolvido', 'fechado'].includes(status)) {
                if (t && !t.closedAt) update.closedAt = new Date().toISOString();
                // Fire CSAT notification (only once)
                if (t && !t.csatNotified && !t.csatRating && t.clientId) {
                    update.csatNotified = true;
                    update.awaitingCsat = true;
                    const clientUser = db.get('users').find(u => u.clientId === t.clientId && u.role === 'cliente');
                    db.insert('notifications', {
                        type: 'csat_request',
                        title: '⭐ Como foi o seu atendimento?',
                        text: `O chamado ${t.num} — "${t.title}" foi resolvido. Avalie o atendimento!`,
                        ticketId: t.id,
                        targetUserId: clientUser?.id || null,
                        targetClientId: t.clientId,
                        read: false
                    });
                    logAudit('ticket_resolved', `Chamado ${t.num} marcado como ${status} por ${session.name}`);
                }
            }
            db.update('tickets', currentDetailId, update);
            db.insert('comments', { ticketId: currentDetailId, authorId: session.userId, authorName: session.name, authorRole: session.role, text, internal: isInternal, attachment: pendingAttachment });
            if (fechandoC && window.EstoqueChamado) EstoqueChamado.registrarConsumo(db, db.find('tickets', currentDetailId), session);
            toast('Resposta adicionada', '', 'success');
            document.getElementById('commentText').value = '';
            clearAttachment();
            viewTicket(currentDetailId); loadKpis(); renderTable();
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

        // RH Fase 4: técnico com NR-10/NR-35 vencida → aviso e justificativa (registrada na auditoria). Sem bloqueio rígido.
        let atribuindo = false; // evita clique duplo enquanto a consulta de NR está em andamento
        async function confirmarNrAntesDeAtribuir(uid) {
            if (!uid) return { ok: true, justificativa: null };
            try {
                const j = await Http.get('/api/rh/tecnicos/' + encodeURIComponent(uid) + '/nr-vencidas'); // erro cai no catch: nao trava a atribuicao
                const vencidas = ((j || {}).data || {}).vencidas || [];
                if (!vencidas.length) return { ok: true, justificativa: null };
                const lista = vencidas.map((v) => `${v.tipo === 'NR10' ? 'NR-10' : 'NR-35'} (venceu em ${String(v.valida_ate).split('-').reverse().join('/')})`).join(', ');
                const just = window.prompt(`⚠ Este técnico está com ${lista}.\n\nPara atribuir mesmo assim, explique o motivo (fica registrado):`);
                if (just === null) return { ok: false };
                if (just.trim().length < 10) { toast('Justificativa obrigatória', 'Explique em pelo menos 10 caracteres.', 'warning'); return { ok: false }; }
                return { ok: true, justificativa: just.trim() };
            } catch (e) { return { ok: true, justificativa: null }; }
        }
        function registrarAtribuicaoNr(chamadoId, uid, justificativa) {
            if (!justificativa) return;
            Http.post('/api/rh/atribuicoes-nr-vencida', { chamado_id: chamadoId, tecnico_id: uid, justificativa }).catch(() => {});
        }

        async function reassign() {
            if (atribuindo) return false;
            const ticketId = currentDetailId;
            const val = document.getElementById('assignSelect').value;
            const [uid, uname] = val.split('|');
            atribuindo = true;
            let nr;
            try { nr = await confirmarNrAntesDeAtribuir(uid); } finally { atribuindo = false; }
            if (!nr.ok) { viewTicket(ticketId); return false; }
            db.update('tickets', ticketId, { assignedTo: uid || null, assignedName: uname || null });
            registrarAtribuicaoNr(ticketId, uid, nr.justificativa);
            toast('Técnico atualizado', '', 'success'); renderTable();
            return true;
        }

        // ─── Salvar alterações do chamado ───
        // Status, prioridade, categoria e técnico só gravam quando o escritório clica em "Salvar"
        // (antes cada seletor gravava sozinho ao ser trocado, sem chance de conferir).
        let estadoChamado = null, salvandoChamado = false;

        function lerCamposChamado() {
            const v = (id) => { const el = document.getElementById(id); return el ? el.value : null; };
            const atrib = v('assignSelect');
            return { status: v('detailStatusSelect'), priority: v('detailPriority'), category: v('detailCategory'), tecnico: atrib === null ? null : (atrib.split('|')[0] || '') };
        }
        function camposAlterados() {
            if (!estadoChamado) return [];
            const agora = lerCamposChamado();
            return ['status', 'priority', 'category', 'tecnico'].filter((k) => agora[k] !== null && agora[k] !== estadoChamado[k]);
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
            let abortou = false; const falhas = [];
            try {
                // o técnico vem primeiro: pode pedir justificativa de NR vencida e, se o escritório cancelar, nada mais é gravado
                if (mudou.includes('tecnico') && !(await reassign())) { abortou = true; }
                if (!abortou && mudou.includes('priority')) changePriority(novo.priority, true);
                if (!abortou && mudou.includes('category')) changeCategory(novo.category, true);
                // o status vai por último: pode pedir data de peça ou baixa de estoque e o servidor pode recusar
                if (!abortou && mudou.includes('status')) {
                    await changeStatus();
                    const atual = db.find('tickets', id);
                    if (!atual || atual.status !== novo.status) falhas.push('status');
                }
            } finally {
                salvandoChamado = false;
                viewTicket(id); loadKpis(); renderTable();
            }
            if (abortou) toast('Nada foi salvo', 'A atribuição do técnico foi cancelada.', 'info');
            else if (falhas.length) toast('Salvo em parte', 'Não foi possível alterar: ' + falhas.join(', ') + '. O restante foi salvo.', 'warning');
            else toast('Alterações salvas', mudou.length + (mudou.length === 1 ? ' campo atualizado.' : ' campos atualizados.'), 'success');
        }

        function sendCSATRequest(id) {
            const t = db.find('tickets', id); if (!t) return;
            if (t.csatNotified) { toast('Já enviado', 'Uma solicitação já foi enviada a este cliente.', 'warning'); return; }
            const clientUser = db.get('users').find(u => u.clientId === t.clientId && u.role === 'cliente');
            db.insert('notifications', {
                type: 'csat_request',
                title: '⭐ Como foi o seu atendimento?',
                text: `O chamado ${t.num} — "${t.title}" foi resolvido. Avalie o atendimento!`,
                ticketId: t.id,
                targetUserId: clientUser?.id || null,
                targetClientId: t.clientId,
                read: false
            });
            db.update('tickets', id, { csatNotified: true, awaitingCsat: true });
            logAudit('csat_request_sent', `Solicitação CSAT enviada para cliente do chamado ${t.num}`);
            toast('Solicitação enviada!', 'O cliente será notificado para avaliar o atendimento.', 'success');
            viewTicket(id);
        }

        // ─── Tabs & Advanced Features ───
        function switchDetailTab(tab) {
            document.querySelectorAll('.tab-link').forEach(l => l.classList.toggle('active', l.getAttribute('data-on-click').includes(tab)));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.toggle('active', c.id === 'tab-' + tab));
        }

        // ─── CHECKLIST ───
        function openChecklistModal() {
            document.getElementById('ckText').value = '';
            openModal('modalChecklist');
        }

        function addChecklistItem() {
            const text = document.getElementById('ckText').value.trim();
            if (!text) return toast('Erro', 'A descrição da tarefa não pode ser vazia.', 'warning');
            
            const t = db.find('tickets', currentDetailId);
            const checklists = t.checklists || [];
            checklists.push({ id: 'ck' + Date.now(), text, done: false });
            
            db.insert('comments', {
                ticketId: t.id, authorId: session.userId, authorName: session.name, authorRole: session.role,
                text: `✅ Tarefa Adicionada ao Checklist: "${text}"`, internal: true
            });
            
            db.update('tickets', currentDetailId, { checklists });
            toast('Sucesso', 'Tarefa adicionada ao checklist.', 'success');
            closeModal('modalChecklist');
            
            viewTicket(currentDetailId);
            setTimeout(() => switchDetailTab('checklist'), 10);
        }

        function toggleCheckItem(id) {
            const t = db.find('tickets', currentDetailId);
            const item = t.checklists.find(i => i.id === id);
            if (!item) return;
            const newState = !item.done;
            const checklists = t.checklists.map(i => i.id === id ? { ...i, done: newState } : i);
            
            db.insert('comments', {
                ticketId: t.id, authorId: session.userId, authorName: session.name, authorRole: session.role,
                text: `✅ Tarefa do Checklist marcada como ${newState ? 'Concluída' : 'Pendente'}: "${item.text}"`, internal: true
            });

            db.update('tickets', currentDetailId, { checklists });
            renderChecklist(checklists);
        }

        function delCheckItem(id) {
            if (!confirm('Excluir este item?')) return;
            const t = db.find('tickets', currentDetailId);
            const item = t.checklists.find(i => i.id === id);
            const checklists = t.checklists.filter(i => i.id !== id);
            
            if (item) {
                db.insert('comments', {
                    ticketId: t.id, authorId: session.userId, authorName: session.name, authorRole: session.role,
                    text: `🗑️ Tarefa do Checklist excluída: "${item.text}"`, internal: true
                });
            }

            db.update('tickets', currentDetailId, { checklists });
            viewTicket(currentDetailId);
            setTimeout(() => switchDetailTab('checklist'), 10);
        }

        function renderChecklist(items) {
            document.getElementById('checklistItems').innerHTML = items.map(i => `
                <div class="checklist-item ${i.done ? 'done' : ''}">
                    <input type="checkbox" ${i.done ? 'checked' : ''} data-on-change="toggleCheckItem('${i.id}')">
                    <span style="flex:1">${esc(i.text)}</span>
                    <button class="btn btn-ghost btn-sm" data-on-click="delCheckItem('${i.id}')">🗑</button>
                </div>
            `).join('') || '<p style="text-align:center;padding:20px;color:var(--text-muted)">Nenhum item adicionado.</p>';
        }

        function openTimeLogModal() {
            document.getElementById('tlDate').value = new Date().toISOString().split('T')[0];
            document.getElementById('tlType').value = 'Deslocamento';
            document.getElementById('tlHours').value = '';
            document.getElementById('tlObs').value = '';
            openModal('modalTimeLog');
        }

        function addTimeLog() {
            const date = document.getElementById('tlDate').value;
            const type = document.getElementById('tlType').value;
            const hours = parseFloat(document.getElementById('tlHours').value);
            const obs = document.getElementById('tlObs').value.trim();

            if (!date || !type || isNaN(hours) || hours <= 0) {
                return toast('Erro', 'Preencha a data, tipo e uma quantidade válida de horas.', 'error');
            }

            const t = db.find('tickets', currentDetailId);
            const timeLogs = t.timeLogs || [];
            timeLogs.push({
                id: 'tl' + Date.now(),
                date,
                type,
                hours,
                obs,
                userId: session.userId,
                userName: session.name,
                createdAt: new Date().toISOString()
            });

            // Adiciona history comment para registro do tempo
            db.insert('comments', {
                ticketId: t.id, authorId: session.userId, authorName: session.name, authorRole: session.role,
                text: `⏱ Tempo Registrado: ${hours.toFixed(1)}h em ${type}. (${obs || 'Sem observação'})`, internal: true
            });

            db.update('tickets', currentDetailId, { timeLogs });
            toast('Tempo Lançado', `${hours}h de ${type} registradas com sucesso.`, 'success');
            
            closeModal('modalTimeLog');
            viewTicket(currentDetailId);
            setTimeout(() => switchDetailTab('timetracker'), 10);
        }

        function delTimeLog(logId) {
            if (!confirm('Tem certeza que deseja apagar este registro de horas?')) return;
            const t = db.find('tickets', currentDetailId);
            const timeLogs = (t.timeLogs || []).filter(l => l.id !== logId);
            db.update('tickets', currentDetailId, { timeLogs });
            viewTicket(currentDetailId);
            setTimeout(() => switchDetailTab('timetracker'), 10);
        }

        // ─── Chamado de retorno ───
        // Abre um chamado NOVO ligado ao resolvido/fechado. O original nao muda; o numero nasce no servidor e o SLA recomeca limpo.
        let abrindoRetorno = false;
        function openRetornoModal() {
            const t = db.find('tickets', currentDetailId); if (!t) return;
            document.getElementById('retornoTicketLabel').textContent = `Chamado de origem: ${t.num} — ${t.title}`;
            document.getElementById('retornoMotivo').value = '';
            openModal('modalRetorno');
        }

        async function confirmRetorno() {
            if (abrindoRetorno) return;
            const t = db.find('tickets', currentDetailId); if (!t) return;
            const motivo = document.getElementById('retornoMotivo').value.trim();
            if (motivo.length < 3) return toast('Motivo obrigatório', 'Informe por que o técnico precisa voltar.', 'warning');
            abrindoRetorno = true;
            try {
                const r = await ChamadosApi.abrirRetorno(t.id, motivo);
                if (!r.ok) {
                    return toast('Retorno não aberto', r.bloqueado ? r.mensagem : 'Não foi possível falar com o servidor. Tente de novo.', 'error');
                }
                if (window.dbRemote && window.dbRemote.recarregar) window.dbRemote.recarregar();
                closeModal('modalRetorno');
                closeModal('modalDetail');
                loadKpis(); renderTable();
                toast('Chamado de retorno aberto', `${r.dados.numero || 'Novo chamado'} ligado a ${t.num}.`, 'success');
            } finally { abrindoRetorno = false; }
        }

        // ─── Troca de cliente do chamado ───
        // So o escritorio, com motivo; o servidor tira o contrato do cliente anterior, recalcula o SLA e cancela pedido de reagendamento pendente.
        let trocandoCliente = false;
        function openTrocarClienteModal() {
            const t = db.find('tickets', currentDetailId); if (!t) return;
            document.getElementById('trocarClienteLabel').textContent = `Chamado ${t.num} — ${t.title}. Cliente atual: ${t.clientName || '—'}`;
            const sel = document.getElementById('trocarClienteSelect');
            const nomeDe = (c) => c.fantasia || c.razaoSocial || c.id;
            const lista = db.get('clients').filter(c => c.id !== t.clientId).sort((a, b) => nomeDe(a).localeCompare(nomeDe(b), 'pt-BR'));
            sel.innerHTML = '<option value="">— Selecione o novo cliente —</option>' + lista.map(c => `<option value="${esc(c.id)}">${esc(nomeDe(c))}${c.doc ? ' (' + esc(c.doc) + ')' : ''}</option>`).join('');
            document.getElementById('trocarClienteMotivo').value = '';
            openModal('modalTrocarCliente');
        }

        async function confirmTrocarCliente() {
            if (trocandoCliente) return;
            const t = db.find('tickets', currentDetailId); if (!t) return;
            const clienteId = document.getElementById('trocarClienteSelect').value;
            const motivo = document.getElementById('trocarClienteMotivo').value.trim();
            if (!clienteId) return toast('Cliente obrigatório', 'Escolha o novo cliente do chamado.', 'warning');
            if (motivo.length < 3) return toast('Motivo obrigatório', 'Informe por que o cliente está sendo trocado.', 'warning');
            trocandoCliente = true;
            try {
                const r = await ChamadosApi.trocarCliente(t.id, clienteId, motivo);
                if (!r.ok) {
                    return toast('Cliente não trocado', r.bloqueado ? r.mensagem : 'Não foi possível falar com o servidor. Tente de novo.', 'error');
                }
                if (window.dbRemote && window.dbRemote.recarregar) window.dbRemote.recarregar();
                closeModal('modalTrocarCliente');
                closeModal('modalDetail');
                loadKpis(); renderTable();
                const para = (r.dados.para && r.dados.para.nome) || 'o novo cliente';
                toast('Cliente trocado', `${t.num} agora é de ${para}.`, 'success');
            } finally { trocandoCliente = false; }
        }

