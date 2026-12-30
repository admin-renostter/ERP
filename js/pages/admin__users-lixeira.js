/* Usuarios: desativar/reativar, exclusao, lixeira, exportacao e inicio da tela (renderTable). Parte 3 de 3; precisa ser a ultima. */
        /* ─── Deactivate / Reactivate ─── */
        function promptDeactivate(id, name) {
            deactivatingId = id;
            document.getElementById('confirmDeleteText').textContent = `Desativar "${name}"? O usuário não poderá mais fazer login.`;
            openModal('modalConfirmDelete');
        }

        function confirmDeactivate() {
            if (!deactivatingId) return;
            try { db.update('users', deactivatingId, { deactivated: true }); } catch (e) { return; }
            toast('Usuário desativado', '', 'warning');
            closeModal('modalConfirmDelete');
            deactivatingId = null;
            renderTable();
        }

        // ── Exclusão (lixeira) — só Super Admin; o servidor também confere ──
        function deleteUser(id) {
            if (session.role !== 'superadmin') return toast('Permissão negada', 'Só o Super Admin pode excluir usuários.', 'error');
            const u = db.find('users', id);
            if (!u) return;
            if (!window.confirm(`Excluir "${u.name}" (${u.email})?\n\nO acesso é bloqueado na hora. Você pode restaurar depois em "Usuários excluídos".`)) return;
            try { db.delete('users', id); } catch (e) { return; } // db-remote já mostrou o erro do servidor
            toast('Usuário excluído', `${u.name} foi para "Usuários excluídos". Dá para restaurar quando quiser.`, 'success');
            renderTable();
            atualizarContagemLixeira();
        }

        let lixeira = [];
        async function apiLixeira(method, path) {
            return Http.requisitar(method, '/api/crm/equipe' + path);
        }
        async function atualizarContagemLixeira() {
            if (session.role !== 'superadmin') return;
            try {
                lixeira = (await apiLixeira('GET', '?excluidos=1')).data || [];
                const el = document.getElementById('lixeiraCount');
                if (el) el.textContent = String(lixeira.length);
            } catch (e) { /* silencioso: o botão continua funcionando */ }
        }
        function renderLixeira() {
            const body = document.getElementById('lixeiraBody');
            if (!lixeira.length) {
                body.innerHTML = '<tr><td colspan="6" class="td-muted" style="text-align:center;padding:24px">Nenhum usuário excluído.</td></tr>';
                return;
            }
            const fmt = (d) => d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
            body.innerHTML = lixeira.map(u => `<tr>
                    <td style="font-weight:600">${esc(u.name)}</td>
                    <td>${esc(u.role)}</td>
                    <td>${esc(u.email)}</td>
                    <td>${fmt(u.excluidoEm)}</td>
                    <td>${esc(u.excluidoPor || '—')}</td>
                    <td style="white-space:nowrap">
                        <button class="btn btn-success btn-sm" data-on-click="restoreUser('${u.id}')">Restaurar</button>
                        <button class="btn btn-danger btn-sm" data-on-click="purgeUser('${u.id}')">Apagar de vez</button>
                    </td>
                </tr>`).join('');
        }
        async function openLixeira() {
            if (session.role !== 'superadmin') return toast('Permissão negada', 'Só o Super Admin pode ver os usuários excluídos.', 'error');
            openModal('modalLixeira');
            document.getElementById('lixeiraBody').innerHTML = '<tr><td colspan="6" class="td-muted" style="text-align:center;padding:24px">Carregando…</td></tr>';
            try {
                lixeira = (await apiLixeira('GET', '?excluidos=1')).data || [];
                document.getElementById('lixeiraCount').textContent = String(lixeira.length);
                renderLixeira();
            } catch (e) {
                document.getElementById('lixeiraBody').innerHTML = `<tr><td colspan="6" class="td-muted" style="text-align:center;padding:24px">Não foi possível carregar: ${esc(e.message)}</td></tr>`;
            }
        }
        async function restoreUser(id) {
            const u = lixeira.find(x => x.id === id); if (!u) return;
            if (!window.confirm(`Restaurar "${u.name}" (${u.email})?\n\nO usuário volta ativo, com a senha inicial e troca obrigatória no próximo login.`)) return;
            try {
                const r = await apiLixeira('POST', '/' + encodeURIComponent(id) + '/restaurar');
                avisoConvite('Usuário restaurado', u.name, u.email, r.conviteEmail);
                lixeira = lixeira.filter(x => x.id !== id);
                document.getElementById('lixeiraCount').textContent = String(lixeira.length);
                renderLixeira();
                if (window.dbRemote && window.dbRemote.recarregar) window.dbRemote.recarregar();
                renderTable();
            } catch (e) { toast('Não foi possível restaurar', e.message, 'error'); }
        }
        async function purgeUser(id) {
            const u = lixeira.find(x => x.id === id); if (!u) return;
            const digitado = window.prompt(`Apagar "${u.name}" DE VEZ?\n\nIsso não pode ser desfeito. Para confirmar, digite o e-mail: ${u.email}`);
            if (digitado === null) return;
            if (digitado.trim().toLowerCase() !== String(u.email).toLowerCase()) return toast('Cancelado', 'O e-mail digitado não confere.', 'warning');
            try {
                await apiLixeira('DELETE', '/' + encodeURIComponent(id) + '/definitivo');
                toast('Usuário apagado', `${u.name} foi removido definitivamente.`, 'success');
                lixeira = lixeira.filter(x => x.id !== id);
                document.getElementById('lixeiraCount').textContent = String(lixeira.length);
                renderLixeira();
            } catch (e) { toast('Não foi possível apagar', e.message, 'error'); }
        }
        if (session && session.role === 'superadmin') {
            const btn = document.getElementById('btnLixeira');
            if (btn) btn.style.display = '';
            atualizarContagemLixeira();
        }

        function reactivate(id) {
            try { db.update('users', id, { deactivated: false }); } catch (e) { return; }
            toast('Usuário reativado!', '', 'success');
            renderTable();
        }

        /* ─── Export ─── */
        function exportUsers() {
            const rows = db.get('users').map(u => ({
                Nome: u.name,
                Email: u.email,
                Perfil: u.role,
                '2FA': u.twofa ? 'Sim' : 'Não',
                Status: u.deactivated ? 'Inativo' : 'Ativo',
                Criado: fmt.date(u.createdAt),
            }));
            exportCSV(rows, 'usuarios-renostter.csv');
        }

        /* Init */
        renderTable();
    
