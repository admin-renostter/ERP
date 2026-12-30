/* Chamados do tecnico: abas do detalhe, checklist e cronometro de atendimento. Parte 3 de 3; precisa ser a ultima (executa initSidebar e renderTable ao fim). */
        // ─── TABS ───
        function switchDetailTab(tabId) {
            document.querySelectorAll('#modalDetail .tab-link').forEach(el => el.classList.remove('active'));
            document.querySelectorAll('#modalDetail .tab-content').forEach(el => el.style.display = 'none');
            const targetContent = document.getElementById('tab-' + tabId);
            if (targetContent) {
                targetContent.style.display = 'block';
                // Find matching link dynamically since we re-render the HTML string completely
                const tabLinks = document.querySelectorAll('#modalDetail .tab-link');
                tabLinks.forEach(link => {
                    if (link.getAttribute('data-on-click').includes(tabId)) {
                        link.classList.add('active');
                    }
                });
            }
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
            viewTicket(currentDetailId);
            setTimeout(() => switchDetailTab('checklist'), 10);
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

        // ─── TIME TRACKER ───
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
            updateTotalPrevisto();
            checkProposalEnabled();
        }

        let timerInterval = null;
        let timerData = { running: false, startTime: 0, elapsed: 0 };

        function initTimer(t) {
            if (timerInterval) clearInterval(timerInterval);
            timerData = {
                running: !!t.timerRunning,
                startTime: t.timerStart || 0,
                elapsed: t.timerElapsed || 0
            };
            if (timerData.running) {
                timerInterval = setInterval(updateTimerDisplay, 1000);
            }
            updateTimerDisplay();
        }

        function toggleTimer() {
            const t = db.find('tickets', currentDetailId);
            if (!timerData.running) {
                // Iniciar/Retomar
                timerData.running = true;
                timerData.startTime = Date.now();
                db.update('tickets', currentDetailId, {
                    timerRunning: true,
                    timerStart: timerData.startTime
                });
                timerInterval = setInterval(updateTimerDisplay, 1000);
                toast('Cronômetro', 'Atendimento iniciado/retomado.', 'info');
            } else {
                // Pausar
                timerData.running = false;
                clearInterval(timerInterval);
                const sessionElapsed = Date.now() - timerData.startTime;
                timerData.elapsed += sessionElapsed;
                db.update('tickets', currentDetailId, {
                    timerRunning: false,
                    timerElapsed: timerData.elapsed,
                    timerStart: 0
                });
                toast('Cronômetro', 'Atendimento pausado.', 'warning');
            }
            updateTimerDisplay();
        }

        function stopTimer() {
            if (!confirm('Deseja finalizar o cronômetro e registrar o tempo no chamado?')) return;
            
            clearInterval(timerInterval);
            let totalMs = timerData.elapsed;
            if (timerData.running) {
                totalMs += (Date.now() - timerData.startTime);
            }
            
            const hours = totalMs / (1000 * 60 * 60);
            
            // Resetar estado no banco
            db.update('tickets', currentDetailId, {
                timerRunning: false,
                timerStart: 0,
                timerElapsed: 0
            });
            timerData = { running: false, startTime: 0, elapsed: 0 };
            
            // Abrir modal de log preenchido
            openTimeLogModal();
            document.getElementById('tlHours').value = hours.toFixed(2);
            document.getElementById('tlType').value = 'Atendimento In Loco';
            document.getElementById('tlObs').value = 'Tempo registrado via cronômetro.';
            
            updateTimerDisplay();
        }

        function updateTimerDisplay() {
            let totalMs = timerData.elapsed;
            if (timerData.running) {
                totalMs += (Date.now() - timerData.startTime);
            }
            
            const s = Math.floor(totalMs / 1000) % 60;
            const m = Math.floor(totalMs / (1000 * 60)) % 60;
            const h = Math.floor(totalMs / (1000 * 60 * 60));
            
            const display = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
            const displayEl = document.getElementById('timerDisplay');
            if (displayEl) displayEl.textContent = display;
            
            const btnStart = document.getElementById('btnStartTimer');
            if (btnStart) {
                btnStart.innerHTML = timerData.running ? '⏸️ Pausar' : '▶️ Iniciar / Retomar';
                btnStart.className = timerData.running ? 'btn btn-warning btn-sm' : 'btn btn-primary btn-sm';
            }
            
            const btnStop = document.getElementById('btnStopTimer');
            if (btnStop) btnStop.disabled = (totalMs === 0 && !timerData.running);
            
            const statusEl = document.getElementById('timerStatus');
            if (statusEl) statusEl.textContent = timerData.running ? '🔴 Atendimento em andamento...' : '⏸️ Pausado';
        }

        initSidebar(); renderTable();
    
