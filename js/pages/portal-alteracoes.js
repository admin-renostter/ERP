/* Contratos fase 4 no Portal do Cliente: termos aditivos e renovações (aceite aqui), avisos de reajuste
 * e o botão "Adicionar serviço" (pedido para a equipe). Usa api(), escapeHtml(), fmtCurrency(), fmtDate(),
 * showNotification(), showTab() e authToken de portal__index.js. Sem atributos on*="" (CSP): [data-pa]. */
(function () {
  'use strict';
  var dados = { alteracoes: [], pedidos: [] }, servicos = null, termo = null, ocupado = false;
  var PEDIDO = { novo: ['Recebido', 'orange'], virou_aditivo: ['Proposta enviada', 'blue'], atendido: ['Atendido', 'green'], recusado: ['Respondido', 'gray'] };
  var STATUS = { aguardando_cliente: ['Aguardando o seu aceite', 'orange'], aprovado: ['Vale a partir da data', 'blue'], aceito: ['Aceito: vale a partir da data', 'blue'], aplicado: ['Em vigor', 'green'], recusado: ['Recusado', 'gray'], expirado: ['Prazo vencido', 'gray'] };
  var $ = function (id) { return document.getElementById(id); };
  var badge = function (par) { return '<span class="badge ' + par[1] + '">' + escapeHtml(par[0]) + '</span>'; };

  function mudanca(a) {
    var p = [];
    if (a.valor_antes !== a.valor_depois && a.valor_depois != null) p.push(fmtCurrency(a.valor_antes) + ' → <b>' + fmtCurrency(a.valor_depois) + '</b> ' + escapeHtml(a.periodo_texto || ''));
    if (a.data_fim_antes !== a.data_fim_depois) p.push('vigência até <b>' + fmtDate(a.data_fim_depois) + '</b>');
    if (a.indice) p.push(escapeHtml(a.indice.nome) + ' ' + escapeHtml(a.indice.periodo) + ': ' + String(a.indice.acumulado).replace('.', ',') + '%');
    return p.join(' · ');
  }

  function render() {
    var pend = dados.alteracoes.filter(function (a) { return a.status === 'aguardando_cliente'; });
    $('avisoTermos').innerHTML = pend.map(function (a) {
      return '<div class="assinar-aviso"><p><strong>' + escapeHtml(a.titulo) + ' (contrato ' + escapeHtml(a.contrato_id) + ') aguarda o seu aceite</strong>' + mudanca(a)
        + (a.prazo_ate ? ' · responda até ' + fmtDate(a.prazo_ate) : '') + '</p><button class="btn" data-pa="abrir" data-id="' + escapeHtml(a.id) + '">Conferir e aceitar</button></div>';
    }).join('');
    var h = '';
    if (dados.alteracoes.length) {
      h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Mudança</th><th>Situação</th><th>Vale a partir de</th><th></th></tr></thead><tbody>'
        + dados.alteracoes.map(function (a) {
          var acoes = a.status === 'aguardando_cliente' ? '<button class="btn btn-sm" data-pa="abrir" data-id="' + escapeHtml(a.id) + '">Conferir e aceitar</button>' : '';
          if (a.tem_pdf) acoes += '<button class="btn btn-sm btn-secondary" data-pa="pdf" data-id="' + escapeHtml(a.id) + '">Ver termo</button>';
          return '<tr><td><strong>' + escapeHtml(a.titulo) + '</strong><br><span style="color:var(--text-secondary);font-size:.82rem">Contrato ' + escapeHtml(a.contrato_id) + (mudanca(a) ? ' · ' + mudanca(a) : '') + '</span></td>'
            + '<td>' + badge(STATUS[a.status] || [a.status, 'gray']) + '</td><td class="num-ct">' + fmtDate(a.vigencia_em) + '</td><td><div class="acoes-ct">' + acoes + '</div></td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (dados.pedidos.length) {
      h += '<h3 style="font-size:.95rem;margin:18px 0 8px">Seus pedidos</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Serviço</th><th>Situação</th><th>Pedido em</th></tr></thead><tbody>'
        + dados.pedidos.map(function (p) {
          return '<tr><td><strong>' + escapeHtml(p.servico_nome) + '</strong><br><span style="color:var(--text-secondary);font-size:.82rem">' + escapeHtml(p.descricao) + '</span>'
            + (p.resposta ? '<br><span style="font-size:.82rem">Resposta: ' + escapeHtml(p.resposta) + '</span>' : '') + '</td><td>' + badge(PEDIDO[p.status] || [p.status, 'gray']) + '</td><td class="num-ct">' + fmtDate(p.criado_em) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    $('alteracoesContent').innerHTML = h || '<div class="empty">Nenhuma alteração por enquanto. Precisa de mais um serviço? Use "Adicionar serviço".</div>';
  }

  /* fase 5b: próximas visitas preventivas/PMOC */
  function carregarVisitas() {
    return api('/contracts/visitas').then(function (r) {
      var d = r.data || { proximas: [], ultimas: [] };
      var el = $('visitasPortal');
      if (!el) {
        var sec = $('secaoAlteracoes');
        if (!sec) return;
        el = document.createElement('div'); el.className = 'section'; el.id = 'visitasPortal';
        sec.parentNode.insertBefore(el, sec);
      }
      if (!d.proximas.length && !d.ultimas.length) { el.hidden = true; return; }
      el.hidden = false;
      var prox = d.proximas[0];
      el.innerHTML = '<h2>Visitas preventivas</h2>'
        + (prox ? '<p style="margin:0 0 10px;font-size:.95rem">Próxima visita: <strong>' + fmtDate(prox.data) + '</strong> (contrato ' + escapeHtml(prox.contrato_id) + ')'
          + (prox.tecnico ? ' · técnico ' + escapeHtml(prox.tecnico) : prox.confirmada ? ' · a Renostter vai confirmar o técnico' : '') + '</p>' : '')
        + (d.proximas.length > 1 ? '<p style="margin:0 0 6px;color:var(--text-secondary);font-size:.85rem">Depois: ' + d.proximas.slice(1).map(function (v) { return fmtDate(v.data); }).join(' · ') + '</p>' : '')
        + (d.ultimas.length ? '<p style="margin:0;color:var(--text-secondary);font-size:.85rem">Realizadas: ' + d.ultimas.map(function (v) { return fmtDate(v.data); }).join(' · ') + '</p>' : '');
    }).catch(function () { /* sem visitas: segue */ });
  }

  function carregar() {
    carregarVisitas();
    return api('/contracts/alteracoes').then(function (r) { dados = r.data || dados; render(); })
      .catch(function (e) { $('alteracoesContent').innerHTML = '<div class="empty">Erro: ' + escapeHtml(e.message) + '</div>'; });
  }

  /* ---------- termo ---------- */
  function abrir(id) {
    termo = dados.alteracoes.filter(function (a) { return a.id === id; })[0];
    if (!termo) return;
    showTab('contracts');
    $('termoTitulo').textContent = termo.titulo;
    var linhas = [['Contrato', escapeHtml(termo.contrato_id)]];
    if (termo.valor_antes !== termo.valor_depois) linhas.push(['Valor', fmtCurrency(termo.valor_antes) + ' → <strong>' + fmtCurrency(termo.valor_depois) + '</strong> ' + escapeHtml(termo.periodo_texto || '')]);
    if (termo.data_fim_antes !== termo.data_fim_depois) linhas.push(['Vigência até', fmtDate(termo.data_fim_depois)]);
    linhas.push(['Vale a partir de', fmtDate(termo.vigencia_em)]);
    if (termo.itens && termo.itens.length) linhas.push(['Serviços', termo.itens.map(function (i) { return escapeHtml(String(i.quantidade).replace('.', ',') + ' × ' + i.nome); }).join('<br>')]);
    if (termo.descricao) linhas.push(['O que muda', escapeHtml(termo.descricao)]);
    $('termoResumo').innerHTML = linhas.map(function (l) { return '<div><dt>' + l[0] + '</dt><dd>' + l[1] + '</dd></div>'; }).join('');
    $('termoConcordo').checked = false; $('termoAceitar').disabled = true;
    $('termoRecusa').hidden = true; $('termoMotivo').value = ''; $('termoRecusar').textContent = 'Não aceito';
    $('termoErro').style.display = 'none';
    $('termoModal').classList.add('active');
  }
  function fechar() { $('termoModal').classList.remove('active'); termo = null; }
  function erroTermo(m) { $('termoErro').textContent = m; $('termoErro').style.display = 'block'; }

  function responder(acao) {
    if (!termo || ocupado) return;
    if (acao === 'recusar' && $('termoRecusa').hidden) { $('termoRecusa').hidden = false; $('termoRecusar').textContent = 'Confirmar: não aceito'; $('termoMotivo').focus(); return; }
    ocupado = true;
    var corpo = acao === 'aceitar' ? { concordo: true } : { motivo: $('termoMotivo').value };
    api('/contracts/alteracoes/' + encodeURIComponent(termo.id) + '/' + acao, { method: 'POST', body: JSON.stringify(corpo) })
      .then(function (r) {
        fechar();
        showNotification(acao === 'recusar' ? 'Resposta registrada. A Renostter vai entrar em contato.' : (r.data && r.data.status === 'aplicado' ? 'Aceite registrado. A mudança já está em vigor.' : 'Aceite registrado. A mudança vale a partir da data do termo.'), 'success');
        carregar(); if (typeof loadContracts === 'function') loadContracts();
      })
      .catch(function (e) { erroTermo(e.message); })
      .then(function () { ocupado = false; });
  }

  function verPdf(id) {
    var aba = window.open('', '_blank');
    // o portal tem token proprio: nao usa a sessao do escritorio
    Http.baixar('/api/portal/contracts/alteracoes/' + encodeURIComponent(id) + '/pdf', { semSessao: true, cabecalhos: { Authorization: 'Bearer ' + authToken } })
      .then(function (r) { return r.blob; })
      .then(function (b) { var u = URL.createObjectURL(b); if (aba) aba.location.href = u; else window.open(u, '_blank'); })
      .catch(function (e) { if (aba) aba.close(); showNotification('Não foi possível abrir o termo: ' + e.message, 'error'); });
  }

  /* ---------- pedido ---------- */
  function abrirPedido() {
    $('pedidoErro').style.display = 'none';
    $('pedidoDescricao').value = '';
    var preencher = function () {
      $('pedidoServico').innerHTML = '<option value="">Escolha…</option>' + servicos.servicos.map(function (s) { return '<option value="' + escapeHtml(s.slug) + '">' + escapeHtml(s.nome) + '</option>'; }).join('');
      var cts = servicos.contratos;
      $('pedidoContratoGrupo').hidden = cts.length < 2;
      $('pedidoContrato').innerHTML = cts.length ? cts.map(function (c) { return '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.id + (c.titulo ? ' — ' + c.titulo : '')) + '</option>'; }).join('') : '<option value="">Novo contrato</option>';
      $('pedidoModal').classList.add('active');
      $('pedidoServico').focus();
    };
    if (servicos) return preencher();
    api('/contracts/servicos').then(function (r) { servicos = r.data; preencher(); }).catch(function (e) { showNotification('Não foi possível abrir: ' + e.message, 'error'); });
  }
  function enviarPedido() {
    if (ocupado) return;
    var corpo = { servico: $('pedidoServico').value, contrato_id: $('pedidoContrato').value || null, descricao: $('pedidoDescricao').value };
    if (!corpo.servico) { $('pedidoErro').textContent = 'Escolha o serviço.'; $('pedidoErro').style.display = 'block'; return; }
    ocupado = true; $('pedidoEnviar').disabled = true;
    api('/contracts/pedidos', { method: 'POST', body: JSON.stringify(corpo) })
      .then(function () { $('pedidoModal').classList.remove('active'); showNotification('Pedido enviado. A Renostter vai preparar a proposta.', 'success'); carregar(); })
      .catch(function (e) { $('pedidoErro').textContent = e.message; $('pedidoErro').style.display = 'block'; })
      .then(function () { ocupado = false; $('pedidoEnviar').disabled = false; });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-pa]');
    if (!b || b.disabled) return;
    var a = b.getAttribute('data-pa'), id = b.getAttribute('data-id');
    if (a === 'abrir') abrir(id);
    else if (a === 'pdf') verPdf(id);
    else if (a === 'ler' && termo) verPdf(termo.id);
    else if (a === 'fechar') fechar();
    else if (a === 'aceitar' || a === 'recusar') responder(a);
    else if (a === 'pedir') abrirPedido();
    else if (a === 'fecharPedido') $('pedidoModal').classList.remove('active');
    else if (a === 'enviarPedido') enviarPedido();
  });
  $('termoConcordo').addEventListener('change', function (ev) { $('termoAceitar').disabled = !ev.target.checked; });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { if (termo) fechar(); $('pedidoModal').classList.remove('active'); } });

  // carrega junto com os contratos (login, troca de aba, volta para a aba)
  var original = window.loadContracts;
  if (typeof original === 'function') {
    window.loadContracts = function () { var p = original.apply(this, arguments); carregar(); return p; };
    try { loadContracts = window.loadContracts; } catch (e) { /* escopo global já atualizado */ }
  }
  if (typeof authToken !== 'undefined' && authToken) carregar();
})();
