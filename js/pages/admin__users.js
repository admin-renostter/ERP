/* Extraido de admin/users.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('checkEditPwdMatch', function () { return typeof checkEditPwdMatch !== 'undefined' ? checkEditPwdMatch : undefined; }, function (v) { checkEditPwdMatch = v; });
  def('checkSetPwdMatch', function () { return typeof checkSetPwdMatch !== 'undefined' ? checkSetPwdMatch : undefined; }, function (v) { checkSetPwdMatch = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('confirmDeactivate', function () { return typeof confirmDeactivate !== 'undefined' ? confirmDeactivate : undefined; }, function (v) { confirmDeactivate = v; });
  def('confirmSetPassword', function () { return typeof confirmSetPassword !== 'undefined' ? confirmSetPassword : undefined; }, function (v) { confirmSetPassword = v; });
  def('createUser', function () { return typeof createUser !== 'undefined' ? createUser : undefined; }, function (v) { createUser = v; });
  def('openLixeira', function () { return typeof openLixeira !== 'undefined' ? openLixeira : undefined; }, function (v) { openLixeira = v; });
  def('restoreUser', function () { return typeof restoreUser !== 'undefined' ? restoreUser : undefined; }, function (v) { restoreUser = v; });
  def('purgeUser', function () { return typeof purgeUser !== 'undefined' ? purgeUser : undefined; }, function (v) { purgeUser = v; });
  def('deleteUser', function () { return typeof deleteUser !== 'undefined' ? deleteUser : undefined; }, function (v) { deleteUser = v; });
  def('exportUsers', function () { return typeof exportUsers !== 'undefined' ? exportUsers : undefined; }, function (v) { exportUsers = v; });
  def('g', function () { return typeof g !== 'undefined' ? g : undefined; }, function (v) { g = v; });
  def('handlePhotoSelect', function () { return typeof handlePhotoSelect !== 'undefined' ? handlePhotoSelect : undefined; }, function (v) { handlePhotoSelect = v; });
  def('openEdit', function () { return typeof openEdit !== 'undefined' ? openEdit : undefined; }, function (v) { openEdit = v; });
  def('openModal', function () { return typeof openModal !== 'undefined' ? openModal : undefined; }, function (v) { openModal = v; });
  def('openSetPassword', function () { return typeof openSetPassword !== 'undefined' ? openSetPassword : undefined; }, function (v) { openSetPassword = v; });
  def('promptDeactivate', function () { return typeof promptDeactivate !== 'undefined' ? promptDeactivate : undefined; }, function (v) { promptDeactivate = v; });
  def('reactivate', function () { return typeof reactivate !== 'undefined' ? reactivate : undefined; }, function (v) { reactivate = v; });
  def('removePhoto', function () { return typeof removePhoto !== 'undefined' ? removePhoto : undefined; }, function (v) { removePhoto = v; });
  def('renderTable', function () { return typeof renderTable !== 'undefined' ? renderTable : undefined; }, function (v) { renderTable = v; });
  def('saveEditUser', function () { return typeof saveEditUser !== 'undefined' ? saveEditUser : undefined; }, function (v) { saveEditUser = v; });
  def('toggleClientField', function () { return typeof toggleClientField !== 'undefined' ? toggleClientField : undefined; }, function (v) { toggleClientField = v; });
})();
/* ── fim do bloco gerado ── */

        const session = auth.protect(['admin', 'superadmin']);
        if (!session) throw new Error('Access denied');

        document.addEventListener('DOMContentLoaded', () => {
            if (session.role !== 'superadmin') {
                const superBar = document.querySelector('.superadmin-bar');
                if (superBar) superBar.style.display = 'none';

                document.querySelectorAll('#newRole option[value="superadmin"], #editRole option[value="superadmin"], #filterRole option[value="superadmin"]').forEach(opt => opt.remove());
            }
        });

        initSidebar();

        let deactivatingId = null;

        /* ─── Role badge HTML ─── */
        function badgeRole(role) {
            const map = {
                superadmin: '<span class="badge role-badge-superadmin">👑 Super Admin</span>',
                admin: '<span class="badge badge-blue">Admin</span>',
                tecnico: '<span class="badge badge-orange">Técnico</span>',
                financeiro: '<span class="badge badge-gray">Financeiro</span>',
                rh: '<span class="badge badge-blue">RH</span>',
                cliente: '<span class="badge badge-green">Cliente</span>',
            };
            return map[role] || `<span class="badge badge-gray">${role}</span>`;
        }

        /* ─── Photo Handling ─── */
        let currentPhotos = { new: null, edit: null };

        function handlePhotoSelect(event, type) {
            const file = event.target.files[0];
            if (!file) return;

            if (!file.type.startsWith('image/')) {
                toast('Erro de arquivo', 'Por favor, selecione uma imagem.', 'error');
                return;
            }

            if (file.size > 2 * 1024 * 1024) {
                toast('Arquivo muito grande', 'A imagem deve ter no máximo 2MB.', 'warning');
                return;
            }

            const reader = new FileReader();
            reader.onload = (e) => {
                const base64 = e.target.result;
                currentPhotos[type] = base64;
                document.getElementById(`${type}PhotoPreview`).src = base64;
                document.getElementById(`btnRemove${type.charAt(0).toUpperCase() + type.slice(1)}Photo`).style.display = 'flex';
            };
            reader.readAsDataURL(file);
        }

        function removePhoto(type) {
            currentPhotos[type] = null;
            document.getElementById(`${type}PhotoPreview`).src = '../assets/avatar-default.png';
            document.getElementById(`btnRemove${type.charAt(0).toUpperCase() + type.slice(1)}Photo`).style.display = 'none';
            document.getElementById(`${type}PhotoInput`).value = '';
        }

        /* ─── Render table ─── */
        function renderTable() {
            const search = document.getElementById('searchInput').value.toLowerCase();
            const roleF = document.getElementById('filterRole').value;
            const statusF = document.getElementById('filterStatus').value;

            let users = db.get('users').filter(u => {
                const matchSearch = !search || u.name.toLowerCase().includes(search) || u.email.toLowerCase().includes(search);
                const matchRole = !roleF || u.role === roleF;
                const matchStatus = !statusF || (statusF === 'ativo' ? !u.deactivated : u.deactivated);
                return matchSearch && matchRole && matchStatus;
            });

            // Sort: superadmin first, then admin, tecnico, cliente
            const order = { superadmin: 0, admin: 1, tecnico: 2, cliente: 3 };
            users.sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9));

            const tbody = document.getElementById('usersBody');
            if (!users.length) {
                tbody.innerHTML = '<tr><td colspan="7" class="td-muted" style="text-align:center;padding:32px">Nenhum usuário encontrado.</td></tr>';
                return;
            }

            tbody.innerHTML = users.map(u => {
                const isSelf = u.id === session.userId;
                const statusBadge = u.deactivated
                    ? '<span class="badge badge-gray"><span class="status-dot" style="background:#484F58"></span>Inativo</span>'
                    : u.pendingFirstAccess
                        ? '<span class="badge badge-orange" title="Ainda não trocou a senha inicial 12345678"><span class="status-dot" style="background:#D29922"></span>1º acesso pendente</span>'
                        : '<span class="badge badge-green"><span class="status-dot" style="background:#2EA043"></span>Ativo</span>';

                // Photo or Initial
                const avatarThumb = u.photo
                    ? `<img src="${u.photo}" class="avatar-sm" style="object-fit:cover">`
                    : `<div class="avatar-sm">${u.name.charAt(0).toUpperCase()}</div>`;

                const isTargetSuperAdmin = u.role === 'superadmin';
                const canEdit = session.role === 'superadmin' || !isTargetSuperAdmin;

                let actionsHtml = '';
                if (isSelf) {
                    actionsHtml = '<span class="lock-icon" title="Conta própria — use as configurações de perfil">🔒</span>';
                } else if (!canEdit) {
                    actionsHtml = '<span class="lock-icon" title="Apenas o Super Admin pode gerenciar este usuário">🔒</span>';
                } else {
                    actionsHtml = `<button class="btn btn-ghost btn-sm btn-icon" title="Editar dados" data-on-click="openEdit('${u.id}')">✏️</button>
                       <button class="btn btn-ghost btn-sm btn-icon" title="Resetar senha para 12345678" data-on-click="openSetPassword('${u.id}')">🔑</button>
                       ${!u.deactivated
                            ? `<button class="btn btn-danger btn-sm" title="Desativar" data-on-click="promptDeactivate('${u.id}','${u.name.replace(/'/g, "\\'")}')">Desativar</button>`
                            : `<button class="btn btn-success btn-sm" title="Reativar" data-on-click="reactivate('${u.id}')">Reativar</button>`
                        }
                       ${session.role === 'superadmin'
                            ? `<button class="btn btn-ghost btn-sm btn-icon" title="Excluir (vai para Usuários excluídos)" aria-label="Excluir usuário" data-on-click="deleteUser('${u.id}')">🗑️</button>`
                            : ''}`;
                }

                return `<tr class="${u.deactivated ? 'opacity:0.5' : ''}">
                    <td>
                        <div class="user-row-info">
                            ${avatarThumb}
                            <div>
                                <div style="font-weight:600;font-size:0.875rem">${esc(u.name)} ${isSelf ? '<span style="font-size:0.7rem;color:var(--text-muted)">(você)</span>' : ''}</div>
                                <div class="td-muted">${u.clientId ? 'ID: ' + esc(u.clientId) : ''}</div>
                            </div>
                        </div>
                    </td>
                    <td>${badgeRole(u.role)}</td>
                    <td class="td-muted">${esc(u.email)}</td>
                    <td style="text-align:center">${u.twofa ? '<span title="2FA ativo">🔐</span>' : '<span title="Sem 2FA" style="color:var(--text-muted)">—</span>'}</td>
                    <td>${statusBadge}</td>
                    <td class="td-muted">${fmt.date(u.createdAt)}</td>
                    <td>
                        <div class="td-actions">
                            ${actionsHtml}
                        </div>
                    </td>
                </tr>`;
            }).join('');
        }

        /* ─── Create User ─── */
        function toggleClientField() {
            const role = document.getElementById('newRole').value;
            const group = document.getElementById('clientFieldGroup');
            group.style.display = role === 'cliente' ? 'block' : 'none';
            if (role === 'cliente') {
                const sel = document.getElementById('newClientId');
                sel.innerHTML = '<option value="">— Selecione —</option>' +
                    db.get('clients').map(c => `<option value="${c.id}">${c.fantasia}</option>`).join('');
            }
        }

        function createUser() {
            const name = document.getElementById('newName').value.trim();
            const email = document.getElementById('newEmail').value.trim().toLowerCase();
            const role = document.getElementById('newRole').value;
            const twofa = document.getElementById('new2FA').checked;
            const clientId = document.getElementById('newClientId').value || null;
            const photo = currentPhotos.new;

            if (role === 'superadmin' && session.role !== 'superadmin') {
                return toast('Permissão Negada', 'Você não tem permissão para criar usuários do tipo superadmin', 'error');
            }
            if (!name || !email) return toast('Campo obrigatório', 'Preencha nome e e-mail.', 'warning');
            if (!validateEmail(email)) return toast('E-mail inválido', '', 'warning');
            if (db.get('users').find(u => u.email === email)) return toast('E-mail já cadastrado', email, 'error');

            try {
                db.insert('users', { name, email, role, twofa, clientId, deactivated: false, photo, pendingFirstAccess: true, createdAt: new Date().toISOString() });
            } catch (e) { return; } // db-remote ja mostrou o erro do servidor
            avisoConvite('Usuário criado!', name, email, (db.ultimaResposta || {}).conviteEmail);
            closeModal('modalNewUser');

            // Reset fields
            document.getElementById('newName').value = '';
            document.getElementById('newRole').value = 'tecnico'; // volta ao perfil de menor acesso
            toggleClientField();
            document.getElementById('newEmail').value = '';
            removePhoto('new');

            renderTable();
        }

        /* ─── Edit User ─── */
        function openEdit(id) {
            const u = db.find('users', id);
            if (!u) return;
            document.getElementById('editUserId').value = id;
            document.getElementById('editName').value = u.name;
            document.getElementById('editEmail').value = u.email;
            document.getElementById('editPassword').value = '';
            document.getElementById('editRole').value = u.role;
            document.getElementById('edit2FA').checked = !!u.twofa;

            // Photo
            currentPhotos.edit = u.photo || null;
            document.getElementById('editPhotoPreview').src = u.photo || '../assets/avatar-default.png';
            document.getElementById('btnRemoveEditPhoto').style.display = u.photo ? 'flex' : 'none';

            openModal('modalEditUser');
        }

        function saveEditUser() {
            const id = document.getElementById('editUserId').value;
            const name = document.getElementById('editName').value.trim();
            const email = document.getElementById('editEmail').value.trim().toLowerCase();
            const pass = document.getElementById('editPassword').value;
            const passConfirm = document.getElementById('editPasswordConfirm').value;
            const role = document.getElementById('editRole').value;
            const twofa = document.getElementById('edit2FA').checked;
            const photo = currentPhotos.edit;

            if (role === 'superadmin' && session.role !== 'superadmin') {
                return toast('Permissão Negada', 'Você não tem permissão para conceder permissões de superadmin.', 'error');
            }
            const existingU = db.find('users', id);
            if (existingU && existingU.role === 'superadmin' && session.role !== 'superadmin') {
                return toast('Permissão Negada', 'Você não pode editar um Super Admin.', 'error');
            }

            if (!name || !email) return toast('Nome e e-mail são obrigatórios.', '', 'warning');
            if (!validateEmail(email)) return toast('E-mail inválido', '', 'warning');

            // Check email uniqueness (excluding self)
            const conflict = db.get('users').find(u => u.email === email && u.id !== id);
            if (conflict) return toast('E-mail já em uso', email, 'error');

            const updates = { name, email, role, twofa, photo };
            if (pass || passConfirm) {
                return toast('Senha não é alterada aqui', 'Use o botão 🔑 para resetar a senha para 12345678.', 'warning');
            }

            try { db.update('users', id, updates); } catch (e) { return; }
            toast('Usuário atualizado!', name, 'success');
            closeModal('modalEditUser');
            renderTable();
        }

        /* ─── Quick Set Password ─── */
        // 🔑 Reseta para a senha inicial (12345678) e obriga a troca no próximo login.
        // O admin não define senhas: cada pessoa cria a sua no primeiro acesso.
        async function openSetPassword(id) {
            const u = db.find('users', id);
            if (!u) return;
            if (!window.confirm(`Resetar a senha de ${u.name} para 12345678?\n\nNo próximo login a pessoa será obrigada a criar uma nova senha.`)) return;
            try {
                const res = await fetch('/api/crm/equipe/' + encodeURIComponent(id) + '/reset-senha', {
                    method: 'POST',
                    headers: Object.assign({ 'Content-Type': 'application/json' }, auth.authHeader()),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.success) return toast('Não foi possível resetar', data.error || ('Erro ' + res.status), 'error');
                const all = db.get('users'); const i = all.findIndex(x => x.id === id);
                if (i >= 0) { all[i].pendingFirstAccess = true; db.set('users', all); }
                avisoConvite('Senha resetada', u.name, u.email, data.conviteEmail);
                renderTable();
            } catch (e) {
                toast('Sem conexão com o servidor', '', 'error');
            }
        }

        // Aviso ao admin conforme o resultado do e-mail de acesso
        function avisoConvite(titulo, nome, email, modo) {
            if (modo === 'smtp') {
                toast(titulo, `E-mail de acesso enviado para ${email}. ${nome} cria a própria senha pelo link (válido por 72h).`, 'success');
            } else if (modo === 'falhou') {
                toast(titulo + ' (e-mail não enviado)', `Falha no envio para ${email}. ${nome} pode entrar com 12345678 e criar a senha.`, 'warning');
            } else {
                toast(titulo + ' (sem envio de e-mail)', `O e-mail do sistema ainda não está configurado. ${nome} entra com 12345678 e cria a senha.`, 'warning');
            }
        }

        function openSetPasswordLegacyModal(id) {
            const u = db.find('users', id);
            if (!u) return;
            document.getElementById('setPwdUserId').value = id;
            document.getElementById('setPwdUserLabel').textContent = `Definindo nova senha para: ${u.name} (${u.email})`;
            document.getElementById('setPwdNew').value = '';
            document.getElementById('setPwdConfirm').value = '';
            document.getElementById('setPwdMatchMsg').textContent = '';
            document.getElementById('setPwdBtn').disabled = false;
            openModal('modalSetPassword');
        }

        function checkSetPwdMatch() {
            const p1 = document.getElementById('setPwdNew').value;
            const p2 = document.getElementById('setPwdConfirm').value;
            const msg = document.getElementById('setPwdMatchMsg');
            const btn = document.getElementById('setPwdBtn');
            if (!p2) { msg.textContent = ''; btn.disabled = false; return; }
            const ok = p1 === p2;
            msg.textContent = ok ? '✅ Senhas coincidem' : '❌ Senhas não coincidem';
            msg.style.color = ok ? '#2EA043' : '#DA3633';
            btn.disabled = !ok;
        }

        function checkEditPwdMatch() {
            const p1 = document.getElementById('editPassword').value;
            const group = document.getElementById('editConfirmGroup');
            group.style.display = p1 ? 'block' : 'none';
            if (!p1) return;
            const p2 = document.getElementById('editPasswordConfirm').value;
            const msg = document.getElementById('editPwdMatchMsg');
            if (!p2) { msg.textContent = ''; return; }
            const ok = p1 === p2;
            msg.textContent = ok ? '✅ Senhas coincidem' : '❌ Senhas não coincidem';
            msg.style.color = ok ? '#2EA043' : '#DA3633';
        }

        function confirmSetPassword() {
            const id = document.getElementById('setPwdUserId').value;
            const pass = document.getElementById('setPwdNew').value;
            const passConfirm = document.getElementById('setPwdConfirm').value;

            if (!pass) return toast('Informe a nova senha.', '', 'warning');
            if (pass.length < 8) return toast('Senha muito curta', 'Mínimo 8 caracteres.', 'warning');
            if (pass !== passConfirm) return toast('Senhas não coincidem', 'Confirme a nova senha.', 'error');

            const u = db.find('users', id);
            if (!u) return;
            db.update('users', id, { password: pass });
            toast('Senha atualizada!', u.name, 'success');
            closeModal('modalSetPassword');
            renderTable();
        }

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
            const res = await fetch('/api/crm/equipe' + path, {
                method,
                headers: Object.assign({ 'Content-Type': 'application/json' }, auth.authHeader()),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.success === false) throw new Error(data.error || ('Erro ' + res.status));
            return data;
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
    
