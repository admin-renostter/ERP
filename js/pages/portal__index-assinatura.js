/* Portal do cliente: PDF, aceite e assinatura do contrato, ouvintes, cobrancas, chamados, equipamentos, perfil e novo chamado. Parte 3 de 3; precisa ser a ultima (a ultima linha, boot(), inicia a tela). */
/* ---------- PDF, aceite e assinatura (contratos fase 3) ---------- */
async function abrirPdfContrato(id, baixar) {
  const aba = baixar ? null : window.open('', '_blank');
  try {
    let res;
    try {
      // o portal tem token proprio: nao usa a sessao do escritorio
      res = await Http.baixar(`${API}/contracts/${encodeURIComponent(id)}/pdf${baixar ? '?baixar=1' : ''}`, { semSessao: true, cabecalhos: { Authorization: `Bearer ${authToken}` } });
    } catch (e) {
      if (e.status === 401) { if (aba) aba.close(); sairSemAviso(); showNotification('Sua sessão expirou. Entre de novo.', 'info'); return; }
      throw e;
    }
    const url = URL.createObjectURL(res.blob);
    if (baixar) {
      const a = document.createElement('a'); a.href = url; a.download = `contrato-${id}-assinado.pdf`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } else if (aba) aba.location.href = url; else window.open(url, '_blank');
  } catch (e) { if (aba) aba.close(); showNotification('Não foi possível abrir o contrato: ' + e.message, 'error'); }
}

let contratoEmAceite = null;
function abrirAceite(id) {
  const c = contratos.find((x) => x.id === id);
  if (!c) return;
  contratoEmAceite = c;
  const freq = { monthly: 'Mensal', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual', unique: 'Pagamento único' }[c.periodicidade] || c.periodicidade || '—';
  document.getElementById('aceiteResumo').innerHTML = [
    ['Contrato', escapeHtml(c.id)], ['Valor', fmtCurrency(c.valor_mensal)], ['Cobrança', escapeHtml(freq)],
    ['Vigência', `${fmtDate(c.data_inicio)} a ${fmtDate(c.data_fim)}`],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  // IA-2: resumo em linguagem simples, só quando a Renostter aprovou
  const boxIA = document.getElementById('aceiteResumoIA');
  boxIA.hidden = true; boxIA.innerHTML = '';
  api(`/contracts/${encodeURIComponent(c.id)}/resumo`).then((r) => {
    const d = r && r.data;
    if (!d || !d.pontos || !d.pontos.length || contratoEmAceite !== c) return;
    boxIA.innerHTML = '<strong style="display:block;margin-bottom:6px">Entenda o contrato em poucas linhas</strong>'
      + d.pontos.map((p) => `<div style="margin-top:6px"><strong>${escapeHtml(p.titulo)}</strong><div>${escapeHtml(p.texto)}</div></div>`).join('')
      + '<p style="margin:10px 0 0;font-size:.78rem;color:var(--text-secondary)">Este resumo ajuda a ler o contrato, mas não o substitui: vale o que está escrito no PDF.</p>';
    boxIA.hidden = false;
  }).catch(() => { /* sem resumo: segue só com o PDF */ });
  document.getElementById('aceiteConcordo').checked = false;
  document.getElementById('aceiteBtn').disabled = true;
  document.getElementById('aceiteErro').style.display = 'none';
  mostrarPassoAceite(1);
  const propria = !!c.assinatura_propria;
  document.getElementById('aceitePassos').innerHTML = propria
    ? '<li>Ao continuar, enviamos um código de 6 dígitos para o seu e-mail. Você digita o código aqui mesmo para assinar.</li><li>Depois, a Renostter também assina. Quando os dois lados assinarem, o contrato fica ativo.</li><li>O PDF assinado aparece aqui, na aba Contratos, para baixar quando quiser.</li>'
    : '<li>Ao continuar, você vai para a Autentique, onde assina o documento.</li><li>A Renostter também assina. Quando todos assinarem, o contrato fica ativo.</li><li>O PDF assinado aparece aqui, na aba Contratos, para baixar quando quiser.</li>';
  document.getElementById('aceiteBtn').textContent = propria ? 'Aceitar e continuar' : 'Aceitar e assinar';
  document.getElementById('aceiteModal').classList.add('active');
  document.getElementById('aceiteLer').focus();
}
function mostrarPassoAceite(n) {
  document.getElementById('aceitePasso1').hidden = n !== 1;
  document.getElementById('aceitePasso2').hidden = n !== 2;
  document.getElementById('aceiteErro').style.display = 'none';
}
/** Passo 2 da assinatura própria: pede o código por e-mail e mostra os campos. */
async function abrirAssinaturaPropria(c) {
  contratoEmAceite = c;
  document.getElementById('aceiteResumo').innerHTML = [['Contrato', escapeHtml(c.id)], ['Valor', fmtCurrency(c.valor_mensal)]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  document.getElementById('aceiteResumoIA').hidden = true;
  document.getElementById('aceiteCodigo').value = '';
  document.getElementById('aceiteNome').value = '';
  document.getElementById('aceiteMotivo').value = '';
  document.getElementById('aceiteRecusa').hidden = true;
  mostrarPassoAceite(2);
  document.getElementById('aceiteModal').classList.add('active');
  await pedirCodigoContrato(true);
  document.getElementById('aceiteCodigo').focus();
}
async function pedirCodigoContrato(silencioso) {
  if (!contratoEmAceite) return;
  const erroEl = document.getElementById('aceiteErro');
  const btn = document.getElementById('aceiteNovoCodigo');
  btn.disabled = true;
  try {
    const r = await api(`/contracts/${encodeURIComponent(contratoEmAceite.id)}/assinatura/codigo`, { method: 'POST', body: '{}' });
    document.getElementById('aceiteEmailMascara').textContent = (r.data && r.data.enviado_para) || 'o seu e-mail';
    erroEl.style.display = 'none';
    if (!silencioso) showNotification('Enviamos um novo código para o seu e-mail.', 'success');
  } catch (e) { erroEl.textContent = e.message; erroEl.style.display = 'block'; }
  finally { setTimeout(() => { btn.disabled = false; }, 60000); }
}
async function assinarContratoPropria(btn) {
  if (!contratoEmAceite) return;
  const erroEl = document.getElementById('aceiteErro');
  const codigo = document.getElementById('aceiteCodigo').value.trim();
  const nome = document.getElementById('aceiteNome').value.trim();
  if (!/^\d{6}$/.test(codigo)) { erroEl.textContent = 'Digite os 6 dígitos do código que enviamos por e-mail.'; erroEl.style.display = 'block'; return; }
  if (nome.length < 3) { erroEl.textContent = 'Digite o seu nome completo.'; erroEl.style.display = 'block'; return; }
  btn.disabled = true; btn.textContent = 'Assinando…'; erroEl.style.display = 'none';
  try {
    await api(`/contracts/${encodeURIComponent(contratoEmAceite.id)}/assinatura/assinar`, { method: 'POST', body: JSON.stringify({ codigo, nome, concordo: true }) });
    fecharAceite();
    showNotification('Contrato assinado por você. Agora a Renostter assina e o contrato fica ativo.', 'success');
    loadContracts();
  } catch (e) { erroEl.textContent = e.message; erroEl.style.display = 'block'; }
  finally { btn.textContent = 'Assinar contrato'; btn.disabled = false; }
}
async function recusarContratoPropria(btn) {
  if (!contratoEmAceite) return;
  const erroEl = document.getElementById('aceiteErro');
  const motivo = document.getElementById('aceiteMotivo').value.trim();
  if (motivo.length < 5) { erroEl.textContent = 'Conte o motivo da recusa (mínimo de 5 letras).'; erroEl.style.display = 'block'; return; }
  btn.disabled = true; erroEl.style.display = 'none';
  try {
    await api(`/contracts/${encodeURIComponent(contratoEmAceite.id)}/assinatura/recusar`, { method: 'POST', body: JSON.stringify({ motivo }) });
    fecharAceite();
    showNotification('Recusa registrada. A Renostter vai entrar em contato para ajustar o contrato.', 'success');
    loadContracts();
  } catch (e) { erroEl.textContent = e.message; erroEl.style.display = 'block'; }
  finally { btn.disabled = false; }
}
function fecharAceite() { document.getElementById('aceiteModal').classList.remove('active'); contratoEmAceite = null; }

async function aceitarContrato(btn) {
  if (!contratoEmAceite || !document.getElementById('aceiteConcordo').checked) return;
  if (contratoEmAceite.assinatura_propria) {
    const c = contratoEmAceite;
    btn.disabled = true; btn.textContent = 'Preparando a assinatura…';
    try {
      await api(`/contracts/${encodeURIComponent(c.id)}/aceitar`, { method: 'POST', body: JSON.stringify({ concordo: true }) });
      loadContracts();
      await abrirAssinaturaPropria(c);
    } catch (e) { const el = document.getElementById('aceiteErro'); el.textContent = e.message; el.style.display = 'block'; }
    finally { btn.textContent = 'Aceitar e continuar'; btn.disabled = !document.getElementById('aceiteConcordo').checked; }
    return;
  }
  // a aba abre ja no clique (bloqueador de pop-up); recebe o link da Autentique em seguida
  const aba = window.open('', '_blank');
  btn.disabled = true; btn.textContent = 'Preparando a assinatura…';
  const erroEl = document.getElementById('aceiteErro');
  erroEl.style.display = 'none';
  try {
    const r = await api(`/contracts/${encodeURIComponent(contratoEmAceite.id)}/aceitar`, { method: 'POST', body: JSON.stringify({ concordo: true }) });
    const link = r.data && r.data.link;
    fecharAceite();
    if (link) {
      if (aba) aba.location.href = link; else window.location.href = link;
      showNotification('Aceite registrado. Assine na Autentique; depois o contrato assinado aparece aqui.', 'success');
    } else {
      if (aba) aba.close();
      showNotification('Aceite registrado. Você vai receber o link de assinatura por e-mail da Autentique.', 'success');
    }
    loadContracts();
  } catch (e) {
    if (aba) aba.close();
    erroEl.textContent = e.message; erroEl.style.display = 'block';
  } finally { btn.textContent = 'Aceitar e assinar'; btn.disabled = !document.getElementById('aceiteConcordo').checked; }
}

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-ct]');
  if (!b || b.disabled) return;
  const id = b.dataset.id;
  if (b.dataset.ct === 'abrir') { showTab('contracts'); abrirAceite(id); }
  if (b.dataset.ct === 'ver') abrirPdfContrato(id, false);
  if (b.dataset.ct === 'baixar') abrirPdfContrato(id, true);
  if (b.dataset.ct === 'ler' && contratoEmAceite) abrirPdfContrato(contratoEmAceite.id, false);
  if (b.dataset.ct === 'fechar') fecharAceite();
  if (b.dataset.ct === 'aceitar') aceitarContrato(b);
  if (b.dataset.ct === 'continuar') { const c = contratos.find((x) => x.id === id); if (c) { showTab('contracts'); abrirAssinaturaPropria(c); } }
  if (b.dataset.ct === 'codigo') pedirCodigoContrato(false);
  if (b.dataset.ct === 'assinar') assinarContratoPropria(b);
  if (b.dataset.ct === 'recusar-abrir') { document.getElementById('aceiteRecusa').hidden = false; document.getElementById('aceiteMotivo').focus(); }
  if (b.dataset.ct === 'recusar-voltar') document.getElementById('aceiteRecusa').hidden = true;
  if (b.dataset.ct === 'recusar') recusarContratoPropria(b);
});
document.getElementById('aceiteConcordo').addEventListener('change', (ev) => { document.getElementById('aceiteBtn').disabled = !ev.target.checked; });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && contratoEmAceite) fecharAceite(); });
// voltou da Autentique para esta aba: atualiza a lista
document.addEventListener('visibilitychange', () => { if (!document.hidden && authToken && document.getElementById('appPage').classList.contains('active')) loadContracts(); });

document.getElementById('resetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const s1 = document.getElementById('resetSenha').value, s2 = document.getElementById('resetSenha2').value;
  if (s1.length < 8) { showError('resetError', 'Use pelo menos 8 caracteres.'); return; }
  if (s1 !== s2) { showError('resetError', 'As duas senhas não são iguais.'); return; }
  const btn = document.getElementById('resetBtn');
  btn.disabled = true;
  try {
    await api('/auth/reset', { method: 'POST', body: JSON.stringify({ token: tokenDoLink(), newPassword: s1 }) });
    history.replaceState(null, '', location.pathname + location.search);
    showLogin();
    showNotification('Senha criada. Entre com o seu e-mail e a nova senha.', 'success');
  } catch (err) {
    showError('resetError', /expirad|inv[aá]lid/i.test(err.message) ? 'Este link venceu ou já foi usado. Use "Esqueci a senha" na tela de login para receber outro.' : err.message);
  } finally { btn.disabled = false; }
});

async function loadBills() {
  const el = document.getElementById('billsContent');
  try {
    const qs = currentBillsFilter ? `?status=${currentBillsFilter}` : '';
    const r = await api(`/bills${qs}`);
    el.innerHTML = renderBillsTable(r.data);
  } catch (e) { el.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`; }
}

function filterBills(status) {
  currentBillsFilter = status;
  loadBills();
}

async function loadTickets() {
  const el = document.getElementById('ticketsContent');
  try {
    const r = await api('/tickets');
    el.innerHTML = renderTicketsTable(r.data);
  } catch (e) { el.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`; }
}

async function loadEquipment() {
  const el = document.getElementById('equipmentContent');
  try {
    const r = await api('/equipment');
    if (!r.data.length) { el.innerHTML = '<div class="empty">Nenhum equipamento cadastrado.</div>'; return; }
    el.innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Local</th><th>Marca / Modelo</th><th>BTU</th><th>Status</th></tr></thead><tbody>${
      r.data.map(eq => `<tr>
        <td>${escapeHtml(eq.local_instalacao || '—')}</td>
        <td>${escapeHtml((eq.marca || '') + ' ' + (eq.modelo || ''))}</td>
        <td>${eq.potencia_btu ? eq.potencia_btu.toLocaleString('pt-BR') : '—'}</td>
        <td>${escapeHtml(eq.status_equipamento || '—')}</td>
      </tr>`).join('')
    }</tbody></table></div>`;
  } catch (e) { el.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`; }
}

async function loadProfile() {
  try {
    const r = await api('/me');
    document.getElementById('profileNome').value = r.portalUser.nome || '';
    document.getElementById('profileEmail').value = r.portalUser.email || '';
    document.getElementById('profileTelefone').value = r.portalUser.telefone || '';
  } catch (e) { /* silent */ }
}

document.getElementById('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/profile', { method: 'PUT', body: JSON.stringify({
      nome: document.getElementById('profileNome').value,
      email: document.getElementById('profileEmail').value,
      telefone: document.getElementById('profileTelefone').value,
    }) });
    showNotification('Perfil atualizado!', 'success');
  } catch (err) { showNotification(err.message, 'error'); }
});

// Novo chamado
function openNewTicketModal() { document.getElementById('newTicketModal').classList.add('active'); }
function closeNewTicketModal() { document.getElementById('newTicketModal').classList.remove('active'); document.getElementById('newTicketForm').reset(); }

document.getElementById('newTicketForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/tickets', { method: 'POST', body: JSON.stringify({
      titulo: document.getElementById('newTicketTitulo').value,
      descricao: document.getElementById('newTicketDescricao').value,
      categoria: document.getElementById('newTicketCategoria').value,
      prioridade: document.getElementById('newTicketPrioridade').value,
    }) });
    closeNewTicketModal();
    showNotification('Chamado aberto com sucesso!', 'success');
    loadTickets();
    loadDashboard();
  } catch (err) { showNotification(err.message, 'error'); }
});

boot();
