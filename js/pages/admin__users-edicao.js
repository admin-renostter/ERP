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

        // Le e valida o formulario de novo usuario. Devolve os dados ou null (o aviso ja foi dado).
        function lerNovoUsuario() {
            const name = document.getElementById('newName').value.trim();
            const email = document.getElementById('newEmail').value.trim().toLowerCase();
            const role = document.getElementById('newRole').value;
            const twofa = document.getElementById('new2FA').checked;
            const clientId = document.getElementById('newClientId').value || null;
            const photo = currentPhotos.new;

            if (role === 'superadmin' && session.role !== 'superadmin') {
                toast('Permissão Negada', 'Você não tem permissão para criar usuários do tipo superadmin', 'error');
                return null;
            }
            if (!name || !email) { toast('Campo obrigatório', 'Preencha nome e e-mail.', 'warning'); return null; }
            if (!validateEmail(email)) { toast('E-mail inválido', '', 'warning'); return null; }
            if (db.get('users').find(u => u.email === email)) { toast('E-mail já cadastrado', email, 'error'); return null; }
            return { name, email, role, twofa, clientId, photo };
        }

        // Grava o usuario (e, se vier `novoCliente`, o cliente junto, no mesmo pedido ao servidor). Devolve false se o servidor recusou.
        function inserirUsuario(d, novoCliente) {
            try {
                db.insert('users', { name: d.name, email: d.email, role: d.role, twofa: d.twofa, clientId: d.clientId, novoCliente: novoCliente || undefined, deactivated: false, photo: d.photo, pendingFirstAccess: true, createdAt: new Date().toISOString() });
            } catch (e) { return false; } // db-remote ja mostrou o erro do servidor
            avisoConvite('Usuário criado!', d.name, d.email, (db.ultimaResposta || {}).conviteEmail);
            avisoPortal(d.name, d.email, db.ultimaResposta || {});
            return true;
        }

        function limparNovoUsuario() {
            document.getElementById('newName').value = '';
            document.getElementById('newRole').value = 'tecnico'; // volta ao perfil de menor acesso
            toggleClientField();
            document.getElementById('newEmail').value = '';
            removePhoto('new');
        }

        function createUser() {
            const d = lerNovoUsuario();
            if (!d) return;
            // Perfil Cliente sem cliente escolhido: abre o cadastro do cliente, e os dois nascem ligados.
            if (d.role === 'cliente' && !d.clientId) return abrirNovoCliente();
            if (!inserirUsuario(d)) return;
            closeModal('modalNewUser');
            limparNovoUsuario();
            renderTable();
        }

        /* ─── Cadastrar cliente junto com o usuario (perfil Cliente) ─── */
        function abrirNovoCliente() {
            const d = lerNovoUsuario();
            if (!d) return;
            if (d.role !== 'cliente') return toast('Perfil Cliente', 'O cadastro do cliente vale para o perfil Cliente.', 'warning');
            if (d.clientId) return toast('Cliente já escolhido', 'Deixe "— Selecione —" para cadastrar um novo cliente.', 'warning');
            const nome = document.getElementById('ncNome');
            if (!nome.value.trim()) nome.value = d.name;
            document.getElementById('ncResumo').textContent = 'Usuário: ' + d.name + ' (' + d.email + '). O e-mail e o responsável do cliente seguem o cadastro do usuário, e o contrário também.';
            closeModal('modalNewUser');
            openModal('modalNewClient');
        }

        function voltarNovoUsuario() {
            closeModal('modalNewClient');
            openModal('modalNewUser');
        }

        function confirmNewClient() {
            const d = lerNovoUsuario();
            if (!d) return voltarNovoUsuario();
            const v = (id) => document.getElementById(id).value.trim();
            const nome = v('ncNome');
            const doc = v('ncDoc');
            if (!nome) return toast('Campo obrigatório', 'Informe o nome ou a razão social do cliente.', 'warning');
            const digitos = doc.replace(/\D/g, '');
            if (digitos.length !== 11 && digitos.length !== 14) return toast('CPF/CNPJ inválido', 'Informe 11 dígitos (CPF) ou 14 (CNPJ).', 'warning');
            const novoCliente = { nome, fantasia: v('ncFantasia'), cnpj_cpf: doc, telefone: v('ncTelefone'), celular: v('ncCelular'), cidade: v('ncCidade'), estado: v('ncUf') };
            if (!inserirUsuario(d, novoCliente)) return; // o servidor valida o documento e recusa repetido; o pop-up fica aberto
            closeModal('modalNewClient');
            for (const id of ['ncNome', 'ncFantasia', 'ncDoc', 'ncTelefone', 'ncCelular', 'ncCidade', 'ncUf']) document.getElementById(id).value = '';
            limparNovoUsuario();
            if (window.dbRemote) window.dbRemote.recarregar(); // traz o cliente novo para a lista da tela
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
        // Perfil Cliente: o portal tem cadastro proprio; o servidor cria o acesso junto e diz o que aconteceu.
        function avisoPortal(nome, email, r) {
            if (!r.portal || r.portal === 'nao_se_aplica') return;
            if (r.portal === 'criado' || r.portal === 'convite_reenviado') {
                if (r.portalEmailEnviado) toast('Acesso ao portal criado', `${nome} recebeu em ${email} o link para criar a senha do Portal do Cliente.`, 'success');
                else toast('Acesso ao portal criado (e-mail não enviado)', `${nome} pode usar "Esqueci minha senha" em /crm/portal/ para criar a senha.`, 'warning');
            } else if (r.portal === 'ja_existia') {
                toast('Portal: acesso já existia', `${nome} já entra no portal com ${email}.`, 'info');
            } else if (r.portal === 'email_em_uso') {
                toast('Portal: e-mail em uso', `${email} já dá acesso ao portal de outro cliente. Crie o acesso em Clientes com outro e-mail.`, 'warning');
            } else {
                toast('Acesso ao portal não criado', 'Crie em Clientes, no detalhe do cliente, em Acesso ao Portal do Cliente.', 'warning');
            }
        }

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

