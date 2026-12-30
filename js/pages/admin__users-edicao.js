/* Usuarios: criacao, edicao e definicao rapida de senha (reset). Parte 2 de 3; carregado depois de admin__users.js, no mesmo escopo global. */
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
                let data;
                try { data = await Http.post('/api/crm/equipe/' + encodeURIComponent(id) + '/reset-senha'); }
                catch (err) {
                    if (!err || !err.status) throw err; // sem resposta do servidor: cai no aviso de conexao abaixo
                    return toast('Não foi possível resetar', err.message || ('Erro ' + err.status), 'error');
                }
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

