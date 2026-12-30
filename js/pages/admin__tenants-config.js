/* Extraido de admin__tenants.js (Fase 5): configuracoes, novo tenant, utilitarios e partida da tela. Parte 3 de 3; carregada depois da anterior, no mesmo escopo global. */
// ════════════════════════════════════════════════════════════════
// SETTINGS
// ════════════════════════════════════════════════════════════════
function fillSettings() {
  document.getElementById('editNome').value = currentTenant.nome || '';
  document.getElementById('editEmail').value = currentTenant.email || '';
  document.getElementById('editTelefone').value = currentTenant.telefone || '';
  document.getElementById('editDocumento').value = currentTenant.documento || '';
}

document.getElementById('btnSaveSettings').addEventListener('click', async () => {
  try {
    const data = await api(`/api/tenants/${currentTenant.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        nome: document.getElementById('editNome').value,
        email: document.getElementById('editEmail').value,
        telefone: document.getElementById('editTelefone').value,
        documento: document.getElementById('editDocumento').value,
      }),
    });
    showToast('Configurações salvas');
    currentTenant = data.data;
    openDrawer(currentTenant.id);
  } catch (e) { showToast(e.message, 'error'); }
});

document.getElementById('btnCancelTenant').addEventListener('click', async () => {
  if (!confirm('Suspender este tenant? Usários não conseguirão acessar.')) return;
  try {
    await api(`/api/tenants/${currentTenant.id}/suspend`, { method: 'POST' });
    showToast('Tenant suspenso');
    openDrawer(currentTenant.id);
    loadTenants();
  } catch (e) { showToast(e.message, 'error'); }
});

document.getElementById('btnReactivateTenant').addEventListener('click', async () => {
  try {
    await api(`/api/tenants/${currentTenant.id}/reactivate`, { method: 'POST' });
    showToast('Tenant reativado');
    openDrawer(currentTenant.id);
    loadTenants();
  } catch (e) { showToast(e.message, 'error'); }
});

document.getElementById('btnCancelTenantForce').addEventListener('click', async () => {
  if (!confirm('CANCELAR tenant? Esta ação é definitiva (soft delete).')) return;
  try {
    await api(`/api/tenants/${currentTenant.id}/cancel`, { method: 'POST' });
    showToast('Tenant cancelado');
    openDrawer(currentTenant.id);
    loadTenants();
  } catch (e) { showToast(e.message, 'error'); }
});

// ════════════════════════════════════════════════════════════════
// NEW TENANT
// ════════════════════════════════════════════════════════════════
document.getElementById('btnNewTenant').addEventListener('click', () => {
  document.getElementById('newSlug').value = '';
  document.getElementById('newNome').value = '';
  document.getElementById('newDocumento').value = '';
  document.getElementById('newEmail').value = '';
  document.getElementById('newTelefone').value = '';
  document.getElementById('newPlano').value = 'trial';
  document.getElementById('newLimiteUsuarios').value = '5';
  document.getElementById('newLimiteContratos').value = '50';
  document.getElementById('newTenantModal').classList.add('active');
});
document.getElementById('btnCancelNew').addEventListener('click', () => {
  document.getElementById('newTenantModal').classList.remove('active');
});
document.getElementById('btnCreateTenant').addEventListener('click', async () => {
  const slug = document.getElementById('newSlug').value.trim().toLowerCase();
  const nome = document.getElementById('newNome').value.trim();
  if (!slug || !nome) { showToast('Slug e nome são obrigatórios', 'error'); return; }
  try {
    await api('/api/tenants', {
      method: 'POST',
      body: JSON.stringify({
        slug,
        nome,
        documento: document.getElementById('newDocumento').value.trim(),
        email: document.getElementById('newEmail').value.trim(),
        telefone: document.getElementById('newTelefone').value.trim(),
        plano: document.getElementById('newPlano').value,
        limite_usuarios: parseInt(document.getElementById('newLimiteUsuarios').value) || 5,
        limite_contratos: parseInt(document.getElementById('newLimiteContratos').value) || 50,
        ownerUserId: currentUser?.id, // atual user vira owner
      }),
    });
    showToast('Tenant criado!');
    document.getElementById('newTenantModal').classList.remove('active');
    loadTenants();
  } catch (e) { showToast(e.message, 'error'); }
});

// ════════════════════════════════════════════════════════════════
// UTILS
// ════════════════════════════════════════════════════════════════
function escapeHtml(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

boot();
