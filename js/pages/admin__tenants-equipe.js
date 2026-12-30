/* Extraido de admin__tenants.js (Fase 5): usuarios e convites do tenant. Parte 2 de 3; carregada depois da anterior, no mesmo escopo global. */
// ════════════════════════════════════════════════════════════════
// USERS
// ════════════════════════════════════════════════════════════════
async function loadUsers() {
  const list = document.getElementById('userList');
  list.innerHTML = '<div class="loading">Carregando usuários...</div>';
  try {
    const data = await api(`/api/tenants/${currentTenant.id}/users`);
    if (!data.data || data.data.length === 0) {
      list.innerHTML = '<div class="empty">Nenhum usuário vinculado.</div>';
      return;
    }
    list.innerHTML = '';
    for (const u of data.data) {
      const row = document.createElement('div');
      row.className = 'user-row';
      const ativoClass = u.ativo ? '' : 'opacity: .5;';
      row.style.cssText = ativoClass;
      row.innerHTML = `
        <div class="info">
          <div class="name">${escapeHtml(u.nome || u.username || '—')}</div>
          <div class="email">${escapeHtml(u.email || '')}</div>
        </div>
        <div><span class="role-tag role-${u.role}">${u.role}</span></div>
        <div class="actions">
          <button class="btn btn-sm btn-secondary" data-action="role" data-user="${u.usuario_id}">Alterar Role</button>
          <button class="btn btn-sm btn-danger" data-action="remove" data-user="${u.usuario_id}">Remover</button>
        </div>
      `;
      row.querySelector('[data-action="role"]').addEventListener('click', () => changeUserRole(u));
      row.querySelector('[data-action="remove"]').addEventListener('click', () => removeUser(u));
      list.appendChild(row);
    }
  } catch (e) {
    list.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`;
  }
}

async function changeUserRole(user) {
  const newRole = prompt(`Nova role para ${user.nome || user.email || user.usuario_id}:\n(owner | admin | user | viewer)`, user.role);
  if (!newRole || !['owner','admin','user','viewer'].includes(newRole)) return;
  try {
    await api(`/api/tenants/${currentTenant.id}/users/${user.usuario_id}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: newRole }),
    });
    showToast(`Role atualizada para ${newRole}`);
    loadUsers();
  } catch (e) { showToast(e.message, 'error'); }
}

async function removeUser(user) {
  if (!confirm(`Remover ${user.nome || user.email} do tenant?`)) return;
  try {
    await api(`/api/tenants/${currentTenant.id}/users/${user.usuario_id}`, { method: 'DELETE' });
    showToast('Usuário removido');
    loadUsers();
    renderOverview();
  } catch (e) { showToast(e.message, 'error'); }
}

// Add user
document.getElementById('btnAddUser').addEventListener('click', () => {
  document.getElementById('addUserId').value = '';
  document.getElementById('addUserRole').value = 'user';
  document.getElementById('addUserModal').classList.add('active');
});
document.getElementById('btnCancelAddUser').addEventListener('click', () => {
  document.getElementById('addUserModal').classList.remove('active');
});
document.getElementById('btnConfirmAddUser').addEventListener('click', async () => {
  const userId = document.getElementById('addUserId').value.trim();
  const role = document.getElementById('addUserRole').value;
  if (!userId) { showToast('Informe o User ID', 'error'); return; }
  try {
    await api(`/api/tenants/${currentTenant.id}/users`, {
      method: 'POST',
      body: JSON.stringify({ userId, role }),
    });
    showToast('Usuário adicionado');
    document.getElementById('addUserModal').classList.remove('active');
    loadUsers();
    renderOverview();
  } catch (e) { showToast(e.message, 'error'); }
});

// ════════════════════════════════════════════════════════════════
// INVITES
// ════════════════════════════════════════════════════════════════
async function loadInvites() {
  const list = document.getElementById('inviteList');
  list.innerHTML = '<div class="loading">Carregando convites...</div>';
  try {
    const data = await api(`/api/tenants/${currentTenant.id}/invites`);
    if (!data.data || data.data.length === 0) {
      list.innerHTML = '<div class="empty">Nenhum convite pendente.</div>';
      return;
    }
    list.innerHTML = '';
    for (const inv of data.data) {
      const expira = new Date(inv.expira_em);
      const expiraStr = expira.toLocaleString('pt-BR');
      const expirado = expira < new Date();
      const row = document.createElement('div');
      row.className = 'invite-row';
      row.style.cssText = expirado ? 'opacity: .5;' : '';
      row.innerHTML = `
        <div>
          <div>${escapeHtml(inv.email)}</div>
          <div class="invite-link">Token: ${escapeHtml(inv.token.substring(0, 16))}...</div>
        </div>
        <div><span class="role-tag role-${inv.role}">${inv.role}</span></div>
        <div style="font-size: .8rem; color: var(--text-muted);">${expirado ? '❌ Expirado' : '⏰'} ${expiraStr}</div>
        <div><button class="btn btn-sm btn-secondary" data-token="${inv.token}">📋 Copiar Link</button></div>
      `;
      row.querySelector('button').addEventListener('click', () => copyInviteLink(inv));
      list.appendChild(row);
    }
  } catch (e) {
    list.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`;
  }
}

function copyInviteLink(invite) {
  const link = `${window.location.origin}${API_BASE}/api/tenants/accept-invite?token=${invite.token}`;
  navigator.clipboard.writeText(link).then(() => {
    showToast('Link copiado! Compartilhe com o convidado.');
  }).catch(() => {
    prompt('Copie o link:', link);
  });
}

document.getElementById('btnNewInvite').addEventListener('click', () => {
  document.getElementById('inviteEmail').value = '';
  document.getElementById('inviteRole').value = 'user';
  document.getElementById('inviteTTL').value = '72';
  document.getElementById('inviteModal').classList.add('active');
});
document.getElementById('btnCancelInvite').addEventListener('click', () => {
  document.getElementById('inviteModal').classList.remove('active');
});
document.getElementById('btnConfirmInvite').addEventListener('click', async () => {
  const email = document.getElementById('inviteEmail').value.trim();
  const role = document.getElementById('inviteRole').value;
  const ttlHours = parseInt(document.getElementById('inviteTTL').value) || 72;
  if (!email) { showToast('Informe o email', 'error'); return; }
  try {
    const r = await api(`/api/tenants/${currentTenant.id}/invites`, {
      method: 'POST',
      body: JSON.stringify({ email, role, ttlHours }),
    });
    showToast('Convite criado! Token: ' + r.data.token.substring(0, 16) + '...');
    document.getElementById('inviteModal').classList.remove('active');
    loadInvites();
  } catch (e) { showToast(e.message, 'error'); }
});

