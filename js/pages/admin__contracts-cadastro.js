/* Contratos: cadastro e edicao (pop-up com busca de cliente), salvar, cancelar e ativar. Parte 2 de 3; carregado depois de admin__contracts.js, no mesmo escopo global. */
// ─── Contrato CRUD (Sprint 20 — Pop-up com busca autocomplete) ───
let _contratoOptionsCache = null;   // tipos, frequencias, servicos
let _clienteSelecionado = null;     // {id, nome, cnpj_cpf, ...}
let _clienteSearchTimer = null;
let _clienteSearchResults = [];
let _servicosMarcados = new Set();

async function openContratoModal() {
  try {
    // 1. Buscar opções (tipos, frequências, serviços) do backend
    if (!_contratoOptionsCache) {
      _contratoOptionsCache = await api('/api/contratos/options/tipos');
    }
    const opts = _contratoOptionsCache.data;

    // Popular dropdown de tipos
    const tipoSel = document.getElementById('ctTipo');
    tipoSel.innerHTML = '<option value="">Selecione…</option>' +
      opts.tipos.map(t => `<option value="${t.value}" data-sla-resp="${t.slaPadrao.resposta}" data-sla-sol="${t.slaPadrao.resolucao}" data-valor="${t.valorPadrao}">${t.label}</option>`).join('');

    // Popular checklist de serviços
    const srvList = document.getElementById('ctServicosList');
    srvList.innerHTML = opts.servicos.map(s => `
      <label style="display:flex; align-items:center; gap:6px; font-size:.82rem; cursor:pointer">
        <input type="checkbox" value="${s.id}" data-srv data-on-change="atualizarServicos()">
        <span>${s.label}</span>
      </label>
    `).join('');

    // 2. Resetar campos
    const fields = {
      'ctId': '', 'ctCliente': '', 'ctClienteSearch': '', 'ctTitulo': '',
      'ctValor': '', 'ctValorAnual': '', 'ctEquipamentos': '0',
      'ctDataInicio': '', 'ctDataFim': '', 'ctDesconto': '0', 'ctObs': '',
    };
    Object.entries(fields).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    });
    _clienteSelecionado = null;
    _servicosMarcados = new Set();
    document.getElementById('ctClienteSelecionado').style.display = 'none';
    document.getElementById('clienteDropdown').style.display = 'none';
    document.getElementById('ctAlertaConflito').style.display = 'none';
    document.getElementById('ctErroVigencia').style.display = 'none';
    document.getElementById('ctTipoHint').textContent = 'Sugerido com base no histórico';
    document.getElementById('ctValorHint').textContent = 'Sugerido com base na média histórica';

    // Defaults
    document.getElementById('ctFrequencia').value = 'monthly';
    document.getElementById('ctSlaResposta').value = '8';
    document.getElementById('ctSlaResolucao').value = '48';
    document.getElementById('ctRenovacaoAuto').value = '0';
    document.getElementById('toggleRenovacao').classList.remove('on');

    // 3. Gerar próximo número de contrato
    try {
      const nxt = await api('/api/contratos/next-numero');
      document.getElementById('ctNumero').textContent = nxt.data.numero;
    } catch (_) {}

    document.getElementById('modalContratoTitle').textContent = '✚ Novo Contrato';
    document.getElementById('btnSaveCt').textContent = '💾 Salvar Contrato';
    openModal('modalContrato');
    setTimeout(() => document.getElementById('ctClienteSearch').focus(), 100);
  } catch (e) {
    console.error('Erro ao abrir modal de contrato:', e);
    toast('error', 'Erro ao abrir formulário: ' + e.message);
  }
}
window.openContratoModal = openContratoModal;

// ─── Autocomplete de cliente ───
function onClienteSearch(query) {
  clearTimeout(_clienteSearchTimer);
  if (!query || query.length < 2) {
    document.getElementById('clienteDropdown').style.display = 'none';
    return;
  }
  _clienteSearchTimer = setTimeout(async () => {
    try {
      // Tenta endpoint específico de busca (se houver) ou filtra cache
      let results = [];
      try {
        const d = await api(`/api/clientes?search=${encodeURIComponent(query)}`);
        results = d.data || [];
      } catch (_) {
        results = (clientesCache || []).filter(c =>
          (c.nome || '').toLowerCase().includes(query.toLowerCase()) ||
          (c.cnpj_cpf || '').includes(query) ||
          (c.email || '').toLowerCase().includes(query.toLowerCase())
        );
      }
      _clienteSearchResults = results.slice(0, 8);
      renderClienteDropdown(_clienteSearchResults);
    } catch (e) {
      console.error('Cliente search error:', e);
    }
  }, 200);
}

function showClienteDropdown() {
  const q = document.getElementById('ctClienteSearch').value;
  if (q && q.length >= 2 && _clienteSearchResults.length > 0) {
    document.getElementById('clienteDropdown').style.display = 'block';
  }
}

function hideClienteDropdown() {
  document.getElementById('clienteDropdown').style.display = 'none';
}

function renderClienteDropdown(clientes) {
  const dd = document.getElementById('clienteDropdown');
  if (!clientes || clientes.length === 0) {
    dd.innerHTML = '<div class="autocomplete-empty">Nenhum cliente encontrado. <a href="clients.html" style="color:var(--blue)">Cadastrar novo</a></div>';
    dd.style.display = 'block';
    return;
  }
  dd.innerHTML = clientes.map(c => `
    <div class="autocomplete-item" data-on-mousedown="selecionarCliente('${c.id}')">
      <div style="flex:1">
        <div class="nome">${escHtml(c.nome)}</div>
        <div class="email">${escHtml(c.email || '')}</div>
      </div>
      <div class="doc">${escHtml(c.cnpj_cpf || '')}</div>
    </div>
  `).join('');
  dd.style.display = 'block';
}

async function selecionarCliente(clienteId) {
  hideClienteDropdown();
  try {
    // Buscar dados + histórico via endpoint dedicado
    const d = await api(`/api/contratos/cliente/${clienteId}/historico`);
    const { cliente, contratos, contrato_ativo, estatisticas, sugestoes } = d.data;

    _clienteSelecionado = cliente;
    document.getElementById('ctCliente').value = cliente.id;
    document.getElementById('ctClienteSearch').value = cliente.nome;

    // Mostrar card
    document.getElementById('ctClienteSelecionado').style.display = 'block';
    document.getElementById('ctCliNome').textContent = cliente.nome || '';
    document.getElementById('ctCliDoc').textContent = cliente.cnpj_cpf || '—';
    document.getElementById('ctCliStatus').textContent = (cliente.ativo === 0 || cliente.ativo === false) ? 'INATIVO' : 'ATIVO';
    document.getElementById('ctCliTel').textContent = cliente.telefone || cliente.celular || '—';
    document.getElementById('ctCliEmail').textContent = cliente.email || '—';
    document.getElementById('ctCliEnd').textContent = (cliente.logradouro || '') + (cliente.cidade ? `, ${cliente.cidade}` : '');

    // Histórico
    const hist = [];
    if (contratos.length > 0) {
      const ultimo = contratos[0];
      hist.push(`<strong>Último contrato:</strong> ${escHtml(ultimo.tipo_contrato || '')} - R$ ${parseFloat(ultimo.valor_mensal || 0).toFixed(2)} (${ultimo.status || 'N/A'})`);
      if (contratos.length > 1) {
        hist.push(`<strong>Total de contratos:</strong> ${contratos.length}`);
      }
      if (estatisticas.tipo_mais_comum) {
        hist.push(`<strong>Tipo mais comum:</strong> ${estatisticas.tipo_mais_comum}`);
      }
    } else {
      hist.push('<em>Sem histórico de contratos — este será o primeiro.</em>');
    }
    document.getElementById('ctCliHistorico').innerHTML = hist.join(' • ');

    // Alerta de contrato ativo
    const alerta = document.getElementById('ctAlertaConflito');
    if (contrato_ativo) {
      alerta.innerHTML = `⚠️ <strong>Cliente já possui contrato ativo</strong> (${escHtml(contrato_ativo.id)}) até ${contrato_ativo.data_fim}. Considere encerrar o anterior antes de criar um novo.`;
      alerta.style.display = 'flex';
    } else {
      alerta.style.display = 'none';
    }

    // Aplicar sugestões inteligentes
    if (sugestoes.tipo_contrato) {
      const tipoOpt = Array.from(document.getElementById('ctTipo').options).find(o => o.value === sugestoes.tipo_contrato);
      if (tipoOpt) {
        document.getElementById('ctTipo').value = sugestoes.tipo_contrato;
        document.getElementById('ctTipoHint').textContent = `✨ Sugerido: ${tipoOpt.textContent} (mais comum no histórico)`;
      }
    }
    if (sugestoes.valor_mensal) {
      document.getElementById('ctValor').value = sugestoes.valor_mensal;
      document.getElementById('ctValorHint').textContent = `✨ Sugerido: R$ ${parseFloat(sugestoes.valor_mensal).toFixed(2)} (baseado na média dos contratos anteriores)`;
    }
    if (sugestoes.sla_resposta_horas) document.getElementById('ctSlaResposta').value = String(sugestoes.sla_resposta_horas);
    if (sugestoes.sla_resolucao_horas) document.getElementById('ctSlaResolucao').value = String(sugestoes.sla_resolucao_horas);
    if (sugestoes.servicos_recomendados) {
      _servicosMarcados = new Set(sugestoes.servicos_recomendados);
      document.querySelectorAll('input[data-srv]').forEach(cb => {
        cb.checked = _servicosMarcados.has(cb.value);
      });
    }

    // Auto-título
    if (!document.getElementById('ctTitulo').value) {
      const tipoLabel = tipoOpt ? tipoOpt.textContent : 'Contrato';
      document.getElementById('ctTitulo').value = `${tipoLabel} - ${cliente.nome}`;
    }

    // Datas padrão se vazias: hoje + 1 ano
    if (!document.getElementById('ctDataInicio').value) {
      const hoje = new Date();
      document.getElementById('ctDataInicio').value = hoje.toISOString().split('T')[0];
      const fim = new Date(hoje);
      fim.setFullYear(fim.getFullYear() + 1);
      document.getElementById('ctDataFim').value = fim.toISOString().split('T')[0];
    }
    calcAnual();
  } catch (e) {
    toast('error', 'Erro ao carregar cliente: ' + e.message);
  }
}

function atualizarServicos() {
  _servicosMarcados = new Set();
  document.querySelectorAll('input[data-srv]:checked').forEach(cb => _servicosMarcados.add(cb.value));
}

function onTipoChange() {
  const opt = document.getElementById('ctTipo').selectedOptions[0];
  if (opt && opt.dataset.slaResp) {
    document.getElementById('ctSlaResposta').value = opt.dataset.slaResp;
    document.getElementById('ctSlaResolucao').value = opt.dataset.slaSol;
    if (!document.getElementById('ctValor').value) {
      document.getElementById('ctValor').value = opt.dataset.valor;
      calcAnual();
    }
  }
  const cli = _clienteSelecionado;
  if (cli && !document.getElementById('ctTitulo').value.match(cli.nome)) {
    const tipoLabel = opt ? opt.textContent : 'Contrato';
    document.getElementById('ctTitulo').value = `${tipoLabel} - ${cli.nome}`;
  }
}

function calcAnual() {
  const valor = parseFloat(document.getElementById('ctValor').value) || 0;
  const desconto = parseFloat(document.getElementById('ctDesconto').value) || 0;
  const freq = document.getElementById('ctFrequencia').value;
  const mult = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1, unique: 1 }[freq] || 12;
  const anual = valor * mult * (1 - desconto / 100);
  document.getElementById('ctValorAnual').value = anual.toFixed(2);
}

function validarVigencia() {
  const ini = document.getElementById('ctDataInicio').value;
  const fim = document.getElementById('ctDataFim').value;
  const err = document.getElementById('ctErroVigencia');
  if (ini && fim && new Date(fim) <= new Date(ini)) {
    err.style.display = 'block';
    return false;
  }
  err.style.display = 'none';
  return true;
}

function toggleRenovacao() {
  const t = document.getElementById('toggleRenovacao');
  const hidden = document.getElementById('ctRenovacaoAuto');
  t.classList.toggle('on');
  hidden.value = t.classList.contains('on') ? '1' : '0';
}

async function saveContrato() {
  // Validações
  if (!_clienteSelecionado || !document.getElementById('ctCliente').value) {
    toast('error', 'Selecione um cliente antes de salvar.');
    document.getElementById('ctClienteSearch').focus();
    return;
  }
  if (!validarVigencia()) {
    toast('error', 'Data de término deve ser posterior à data de início.');
    return;
  }
  const valor = parseFloat(document.getElementById('ctValor').value);
  if (!valor || valor <= 0) {
    toast('error', 'Valor mensal deve ser maior que zero.');
    return;
  }
  if (!document.getElementById('ctDataInicio').value || !document.getElementById('ctDataFim').value) {
    toast('error', 'Informe as datas de início e término.');
    return;
  }
  if (!document.getElementById('ctTipo').value) {
    toast('error', 'Selecione o tipo de contrato.');
    return;
  }

  // Montar body
  const body = {
    cliente_id: _clienteSelecionado.id,
    titulo: document.getElementById('ctTitulo').value.trim() || null,
    tipo_contrato: document.getElementById('ctTipo').value,
    valor_mensal: valor,
    valor_anual: parseFloat(document.getElementById('ctValorAnual').value) || null,
    frequencia_cobranca: document.getElementById('ctFrequencia').value,
    data_inicio: document.getElementById('ctDataInicio').value,
    data_fim: document.getElementById('ctDataFim').value,
    sla_resposta_horas: parseInt(document.getElementById('ctSlaResposta').value) || 24,
    sla_resolucao_horas: parseInt(document.getElementById('ctSlaResolucao').value) || 72,
    qtd_equipamentos_inclusos: parseInt(document.getElementById('ctEquipamentos').value) || 0,
    percentual_desconto: parseFloat(document.getElementById('ctDesconto').value) || 0,
    renovacao_automatica: document.getElementById('ctRenovacaoAuto').value === '1',
    observacoes: document.getElementById('ctObs').value.trim() || null,
    servicos: Array.from(_servicosMarcados),
    notificar_time: true,
  };

  const btn = document.getElementById('btnSaveCt');
  btn.disabled = true; btn.textContent = 'Salvando…';
  try {
    // criar avisa o time por e-mail: 60 s antes de desistir
    const j = await Http.post('/api/contratos', body, { tempoMs: 60000 });
    toast('success', `Rascunho ${j.id} criado. Abrindo o contrato para conferir os serviços…`);
    if (j.proximo) { setTimeout(() => { window.location.href = j.proximo.replace(/^\/admin\//, ''); }, 700); }
    if (j.aviso_contrato_ativo) {
      setTimeout(() => toast('error', j.aviso_contrato_ativo), 500);
    }
    closeModal('modalContrato');
    loadRmrKpis();
    loadContratos();
    loadVencendo();
  } catch(e) { toast('error', e.message); }
  finally { btn.disabled = false; btn.textContent = '💾 Salvar Contrato'; }
}

async function editContrato(id) {
  try {
    const d = await api(`/api/contratos/${id}`);
    const c = d.data;
    document.getElementById('ctId').value = c.id;
    document.getElementById('ctCliente').value = c.cliente_id || '';
    document.getElementById('ctClienteSearch').value = c.cliente_nome || '';
    _clienteSelecionado = { id: c.cliente_id, nome: c.cliente_nome, cnpj_cpf: c.cnpj_cpf, email: c.cliente_email };
    document.getElementById('ctClienteSelecionado').style.display = 'block';
    document.getElementById('ctCliNome').textContent = c.cliente_nome || '';
    document.getElementById('ctCliDoc').textContent = c.cnpj_cpf || '—';
    document.getElementById('ctCliTel').textContent = c.cliente_telefone || '—';
    document.getElementById('ctCliEmail').textContent = c.cliente_email || '—';
    document.getElementById('ctCliEnd').textContent = '';
    document.getElementById('ctTitulo').value = c.titulo || '';
    document.getElementById('ctTipo').value = c.tipo_contrato || 'empresarial';
    document.getElementById('ctValor').value = c.valor_mensal || '';
    document.getElementById('ctValorAnual').value = c.valor_anual || '';
    document.getElementById('ctFrequencia').value = c.frequencia_cobranca || 'monthly';
    document.getElementById('ctEquipamentos').value = c.qtd_equipamentos_inclusos || '';
    document.getElementById('ctDataInicio').value = c.data_inicio ? c.data_inicio.split('T')[0] : '';
    document.getElementById('ctDataFim').value = c.data_fim ? c.data_fim.split('T')[0] : '';
    document.getElementById('ctSlaResposta').value = c.sla_resposta_horas || '8';
    document.getElementById('ctSlaResolucao').value = c.sla_resolucao_horas || '48';
    document.getElementById('ctDesconto').value = c.percentual_desconto || '';
    document.getElementById('ctRenovacaoAuto').value = c.renovacao_automatica ? '1' : '0';
    document.getElementById('toggleRenovacao').classList.toggle('on', !!c.renovacao_automatica);
    document.getElementById('ctObs').value = c.observacoes || '';
    document.getElementById('modalContratoTitle').textContent = '✏ Editar Contrato';
    document.getElementById('btnSaveCt').textContent = '💾 Salvar Alterações';
    document.getElementById('ctNumero').textContent = c.id;
    openModal('modalContrato');
  } catch(e) { toast('error', e.message); }
}

async function cancelarContrato(id) {
  if (!confirm('Cancelar este contrato?')) return;
  try {
    await api(`/api/contratos/${id}`, { method: 'DELETE' });
    toast('success', 'Contrato cancelado.');
    loadRmrKpis();
    loadContratos();
    loadVencendo();
  } catch(e) { toast('error', e.message); }
}

async function ativarContrato(id) {
  try {
    await api(`/api/contratos/${id}/ativar`, { method: 'POST' });
    toast('success', 'Contrato ativado!');
    loadRmrKpis();
    loadContratos();
    loadVencendo();
  } catch(e) { toast('error', e.message); }
}

