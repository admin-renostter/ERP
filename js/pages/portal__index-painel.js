/* Portal do cliente: abas, painel, listas de cobrancas e chamados, localizacao do tecnico, reagendamento e lista de contratos. Parte 2 de 3; carregado depois de portal__index.js, no mesmo escopo global. */
// Tabs
function showTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  document.getElementById(`tab-${tab}`).classList.add('active');
}

function fmtCurrency(v) { return 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtDate(d) { if (!d) return '—'; const s = String(d); return new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T12:00:00' : s).toLocaleDateString('pt-BR'); }
function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function statusBadge(status) {
  const map = { PAID: 'green', PAGO: 'green', OVERDUE: 'red', VENCIDO: 'red', PENDING: 'orange', PENDENTE: 'orange', OPEN: 'orange', Aberto: 'blue', 'Resolvido': 'green', Fechado: 'gray', Cancelado: 'gray', Ativo: 'green', Inativo: 'gray', Enviado: 'orange', 'Em assinatura': 'blue' };
  const cls = map[status] || 'gray';
  return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
}

// Carrega todas as abas
async function loadAllTabs() {
  loadDashboard();
  loadContracts().then(() => { if (contratos.some((c) => c.status === 'Enviado')) showTab('contracts'); });
  loadBills();
  loadTickets();
  loadEquipment();
  loadProfile();
}

// Dashboard
async function loadDashboard() {
  try {
    const [bills, tickets, contracts] = await Promise.all([
      api('/bills?limit=5'),
      api('/tickets?limit=5'),
      api('/contracts'),
    ]);
    const pendentes = bills.data.filter(b => ['PENDING', 'OPEN', 'OVERDUE'].includes(b.status));
    const totalPendente = pendentes.reduce((s, b) => s + (b.valor || 0), 0);
    const totalPago = bills.data.filter(b => b.status === 'PAID').reduce((s, b) => s + (b.valor || 0), 0);
    const contratosAtivos = contracts.data.filter(c => c.status === 'Ativo').length;
    const ticketsAbertos = tickets.data.filter(t => !['Resolvido', 'Fechado', 'Cancelado'].includes(t.status)).length;

    document.getElementById('statGrid').innerHTML = `
      <div class="stat-card">
        <div class="label">A pagar</div>
        <div class="value ${totalPendente > 0 ? 'orange' : 'green'}">${fmtCurrency(totalPendente)}</div>
        <div class="sub">${pendentes.length} cobrança(s) pendente(s)</div>
      </div>
      <div class="stat-card">
        <div class="label">Pago no total</div>
        <div class="value green">${fmtCurrency(totalPago)}</div>
      </div>
      <div class="stat-card">
        <div class="label">Contratos ativos</div>
        <div class="value primary">${contratosAtivos}</div>
      </div>
      <div class="stat-card">
        <div class="label">Chamados abertos</div>
        <div class="value ${ticketsAbertos > 0 ? 'orange' : 'green'}">${ticketsAbertos}</div>
      </div>
    `;
    document.getElementById('dashBills').innerHTML = renderBillsTable(bills.data.slice(0, 5));
    document.getElementById('dashTickets').innerHTML = renderTicketsTable(tickets.data.slice(0, 5), false);
  } catch (e) {
    document.getElementById('statGrid').innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`;
  }
}

function renderBillsTable(bills) {
  if (!bills.length) return '<div class="empty">Nenhuma cobrança encontrada.</div>';
  const FORMA = { PIX: 'Pix', BOLETO: 'boleto', CREDIT_CARD: 'cartão', DEBIT_CARD: 'débito' };
  const ROTULO = { PAID: 'Pago', PENDING: 'Em aberto', OPEN: 'Em aberto', OVERDUE: 'Vencido', CANCELLED: 'Cancelado' };
  const pagar = (b) => {
    const nota = b.nota_fiscal_url ? ` <a class="btn btn-sm btn-secondary" href="${escapeHtml(b.nota_fiscal_url)}" target="_blank" rel="noopener">Nota fiscal</a>` : '';
    if (!['PENDING', 'OPEN', 'OVERDUE'].includes(b.status)) return (b.status === 'PAID' && b.metodo_pagamento ? `<span style="color:var(--text-secondary);font-size:.8rem">por ${escapeHtml(FORMA[b.metodo_pagamento] || b.metodo_pagamento)}</span>` : '') + nota;
    if (b.link_pagamento) return `<a class="btn btn-sm" href="${escapeHtml(b.link_pagamento)}" target="_blank" rel="noopener">Pagar${b.forma_pagamento === 'UNDEFINED' ? ' (boleto, Pix ou cartão)' : ''}</a>`;
    if (b.pdf_url) return `<a class="btn btn-sm btn-secondary" href="${escapeHtml(b.pdf_url)}" target="_blank" rel="noopener">Boleto</a>`;
    return '';
  };
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Valor</th><th>Vencimento</th><th>Status</th><th></th></tr></thead><tbody>${
    bills.map(b => `<tr>
      <td><strong>${fmtCurrency(b.valor)}</strong>${Number(b.parcelas) > 1 ? ` <span style="color:var(--text-secondary);font-size:.8rem">em ${b.parcelas}x</span>` : ''}</td>
      <td>${fmtDate(b.data_vencimento)}</td>
      <td>${statusBadge(b.status).replace('>' + escapeHtml(b.status) + '<', '>' + escapeHtml(ROTULO[b.status] || b.status) + '<')}</td>
      <td>${pagar(b)}</td>
    </tr>`).join('')
  }</tbody></table></div>`;
}

function renderTicketsTable(tickets, withActions = true) {
  if (!tickets.length) return '<div class="empty">Nenhum chamado encontrado.</div>';
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Título</th><th>Status</th><th>Data</th>${withActions ? '<th></th>' : ''}</tr></thead><tbody>${
    tickets.map(t => `<tr>
      <td>${escapeHtml(t.titulo)}</td>
      <td>${statusBadge(t.status)}${t.retorno_previsto ? `<div style="font-size:.78rem;color:var(--text-secondary);margin-top:3px">Peça${t.peca_prevista ? ' (' + escapeHtml(t.peca_prevista) + ')' : ''} prevista para ${fmtDate(t.retorno_previsto)}</div>` : ''}</td>
      <td>${fmtDate(t.data_abertura)}</td>
      ${withActions ? `<td>${t.status === 'Em Andamento' ? `<button class="btn btn-sm btn-secondary" data-on-click="openTicketLocation('${t.id}')">📍 Técnico</button>` : ''}${['Resolvido', 'Fechado', 'Cancelado'].includes(t.status) ? '' : `<button class="btn btn-sm btn-secondary" data-on-click="openTicketReagendamento('${t.id}')">🔁 Reagendar</button>`}</td>` : ''}
    </tr>`).join('')
  }</tbody></table></div>`;
}

// Localização do técnico designado ao chamado (Fase 1.2 do plano de ativação)
async function openTicketLocation(ticketId) {
  const body = document.getElementById('ticketLocationBody');
  body.innerHTML = '<div class="empty">Carregando…</div>';
  document.getElementById('ticketLocationModal').classList.add('active');
  try {
    const r = await api(`/tickets/${ticketId}/location`);
    const d = r.data;
    if (!d.available) {
      const msgs = {
        NOT_IN_PROGRESS: 'Este chamado não está em andamento no momento.',
        NO_TECHNICIAN: 'Ainda não há um técnico designado para este chamado.',
        NO_LOCATION_YET: 'O técnico ainda não enviou a localização.',
        STALE: 'A última localização do técnico é antiga — provavelmente ele está sem sinal.',
        NOT_FOUND: 'Chamado não encontrado.',
      };
      body.innerHTML = `<div class="empty">${escapeHtml(msgs[d.reason] || 'Localização indisponível no momento.')}</div>`;
      return;
    }
    const mapsUrl = `https://www.google.com/maps?q=${d.latitude},${d.longitude}`;
    const minutesAgo = Math.max(0, Math.round((Date.now() - new Date(d.recorded_at).getTime()) / 60000));
    body.innerHTML = `
      <p style="margin:0 0 16px;color:var(--text-secondary);font-size:.88rem">Última posição registrada ${minutesAgo <= 1 ? 'agora mesmo' : `há ${minutesAgo} min`}${d.precisao ? ` (precisão ~${Math.round(d.precisao)}m)` : ''}.</p>
      <a class="btn" href="${mapsUrl}" target="_blank" rel="noopener">Abrir no Google Maps</a>
    `;
  } catch (e) {
    body.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`;
  }
}
function closeTicketLocationModal() { document.getElementById('ticketLocationModal').classList.remove('active'); }

// Reagendamento da visita: o cliente propõe uma nova data ou responde ao pedido do técnico (js/reagendamento-ui.js; a regra fica no servidor)
const apiReagendamento = window.ReagendamentoUi ? ReagendamentoUi.criarApi({
  chamadoUrl: (id) => `${API}/tickets/${encodeURIComponent(id)}/reagendamento`,
  pedidoUrl: (pid, acao) => `${API}/reagendamentos/${encodeURIComponent(pid)}/${acao}`,
  cabecalhos: () => (authToken ? { Authorization: `Bearer ${authToken}` } : {}),
}) : null;
function openTicketReagendamento(ticketId) {
  const body = document.getElementById('ticketReagendamentoBody');
  document.getElementById('ticketReagendamentoModal').classList.add('active');
  if (!apiReagendamento) { body.innerHTML = '<div class="empty">Reagendamento indisponível no momento.</div>'; return; }
  body.innerHTML = '<div class="empty">Carregando…</div>';
  ReagendamentoUi.montarCartao(body, ticketId, {
    papel: 'cliente',
    api: apiReagendamento,
    textoVazio: 'Este chamado não tem visita agendada para reagendar.',
    textoFalha: 'Não foi possível carregar o reagendamento agora. Feche e tente de novo.',
    aviso: (titulo, texto, tipo) => showNotification(texto ? `${titulo}: ${texto}` : titulo, tipo === 'error' ? 'error' : 'success'),
  });
}
function closeTicketReagendamento() { document.getElementById('ticketReagendamentoModal').classList.remove('active'); }

const ROTULO_STATUS = { Enviado: 'Aguardando seu aceite', 'Em assinatura': 'Em assinatura' };
const propriaPendenteDoCliente = (c) => c.status === 'Em assinatura' && c.assinatura_modo === 'propria' && !Number(c.cliente_assinou);
const propriaAguardandoRenostter = (c) => c.status === 'Em assinatura' && c.assinatura_modo === 'propria' && Number(c.cliente_assinou);
const rotuloStatus = (c) => (propriaAguardandoRenostter(c) ? 'Aguardando a Renostter assinar' : ROTULO_STATUS[c.status] || c.status);
let contratos = [];

function acoesDoContrato(c) {
  const id = escapeHtml(c.id);
  if (c.status === 'Enviado') return `<button class="btn btn-sm" data-ct="abrir" data-id="${id}">Conferir e assinar</button>`;
  if (propriaPendenteDoCliente(c)) return `<button class="btn btn-sm" data-ct="continuar" data-id="${id}">Assinar contrato</button><button class="btn btn-sm btn-secondary" data-ct="ver" data-id="${id}">Ver PDF</button>`;
  if (c.status === 'Em assinatura') return `${c.link_assinatura ? `<a class="btn btn-sm" href="${escapeHtml(c.link_assinatura)}" target="_blank" rel="noopener">Assinar na Autentique</a>` : ''}<button class="btn btn-sm btn-secondary" data-ct="ver" data-id="${id}">Ver PDF</button>`;
  if (Number(c.tem_assinado)) return `<button class="btn btn-sm btn-secondary" data-ct="ver" data-id="${id}">Ver</button><button class="btn btn-sm btn-secondary" data-ct="baixar" data-id="${id}">Baixar assinado</button>`;
  return '';
}

function renderAvisoAssinar() {
  const el = document.getElementById('avisoAssinar');
  const pendentes = contratos.filter((c) => c.status === 'Enviado' || propriaPendenteDoCliente(c) || (c.status === 'Em assinatura' && c.link_assinatura));
  el.innerHTML = pendentes.map((c) => `<div class="assinar-aviso"><p><strong>Contrato ${escapeHtml(c.id)} ${c.status === 'Enviado' ? 'aguardando o seu aceite' : 'aguardando a sua assinatura'}</strong>${escapeHtml(c.titulo || c.tipo_contrato || '')}${c.valor_mensal ? ' · ' + fmtCurrency(c.valor_mensal) : ''}</p>
    ${c.status === 'Enviado' ? `<button class="btn" data-ct="abrir" data-id="${escapeHtml(c.id)}">Conferir e assinar</button>` : propriaPendenteDoCliente(c) ? `<button class="btn" data-ct="continuar" data-id="${escapeHtml(c.id)}">Assinar contrato</button>` : `<a class="btn" href="${escapeHtml(c.link_assinatura)}" target="_blank" rel="noopener">Assinar na Autentique</a>`}</div>`).join('');
}

async function loadContracts() {
  const el = document.getElementById('contractsContent');
  try {
    const r = await api('/contracts');
    contratos = r.data || [];
    renderAvisoAssinar();
    if (!contratos.length) { el.innerHTML = '<div class="empty">Você ainda não tem contratos.</div>'; return; }
    el.innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Contrato</th><th>Status</th><th>Valor</th><th>Início</th><th>Fim</th><th></th></tr></thead><tbody>${
      contratos.map(c => `<tr>
        <td><strong>${escapeHtml(c.id)}</strong><br><span style="color:var(--text-secondary);font-size:.82rem">${escapeHtml(c.titulo || c.tipo_contrato || '—')}</span></td>
        <td>${statusBadge(c.status).replace(escapeHtml(c.status), escapeHtml(rotuloStatus(c)))}${c.assinado_em ? `<br><span style="color:var(--text-secondary);font-size:.78rem">assinado em ${fmtDate(c.assinado_em)}</span>` : ''}</td>
        <td class="num-ct"><strong>${fmtCurrency(c.valor_mensal)}</strong></td>
        <td class="num-ct">${fmtDate(c.data_inicio)}</td>
        <td class="num-ct">${fmtDate(c.data_fim)}</td>
        <td><div class="acoes-ct">${acoesDoContrato(c)}</div></td>
      </tr>`).join('')
    }</tbody></table></div>`;
  } catch (e) { el.innerHTML = `<div class="empty">Erro: ${escapeHtml(e.message)}</div>`; }
}

