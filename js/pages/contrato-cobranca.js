/* Fase 5a - "Cobrança automática" em admin/contrato.html (contrato Ativo).
 * Banco (Asaas ou Cora), forma (cliente escolhe / boleto com Pix / cartão recorrente), dia de vencimento,
 * situação da recorrência e últimas cobranças com o link de pagamento. Sem on*="" (CSP): [data-cob]. */
(function () {
  'use strict';
  var id = new URLSearchParams(location.search).get('id');
  if (!id) return;
  var dados = null, caixa = null, msg = null, ocupado = false, editando = false;
  var STATUS = { PAID: ['Pago', 'var(--green)'], PENDING: ['Em aberto', 'var(--blue)'], OPEN: ['Em aberto', 'var(--blue)'], OVERDUE: ['Vencido', 'var(--red)'], CANCELLED: ['Cancelado', 'var(--muted)'] };
  var FORMA_PAGA = { PIX: 'Pix', BOLETO: 'boleto', CREDIT_CARD: 'cartão', DEBIT_CARD: 'débito', UNDEFINED: 'cliente escolhe' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function brl(v) { return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function dataBr(s) { return s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—'; }
  function api(url, metodo, corpo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; throw e; } return j.data; }); });
  }
  function carregar() { return api('/api/contratos/' + encodeURIComponent(id) + '/cobranca').then(function (d) { dados = d; render(); }).catch(function () { if (caixa) caixa.hidden = true; }); }

  function rotulo(lista, v) { var x = (lista || []).filter(function (o) { return o.id === v; })[0]; return x ? x.rotulo : v; }

  function form() {
    var cfg = dados.config, gw = cfg.gateway || dados.gateway_padrao;
    return '<div class="campos" style="margin-top:10px">'
      + '<label>Banco<select id="cob-gw">' + dados.gateways.map(function (g) { return '<option value="' + g.id + '"' + (g.id === gw ? ' selected' : '') + '>' + esc(g.rotulo) + '</option>'; }).join('') + '</select></label>'
      + '<label>Forma de pagamento<select id="cob-forma">' + dados.formas.map(function (f) { return '<option value="' + f.id + '"' + (f.id === cfg.forma ? ' selected' : '') + '>' + esc(f.rotulo) + '</option>'; }).join('') + '</select></label>'
      + '<label>Dia do vencimento<input id="cob-dia" type="number" min="1" max="28" placeholder="início do contrato" value="' + esc(cfg.dia || '') + '"></label></div>'
      + '<p class="legenda">Asaas: o cliente recebe o link e paga por boleto, Pix ou cartão (à vista). Cartão recorrente: ele cadastra o cartão na 1ª cobrança e as próximas são debitadas sozinhas. Cora: só boleto. '
      + 'O valor de cada cobrança vem do contrato (reajuste e aditivos entram sozinhos).</p>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn ok pq" data-cob="salvar">' + (cfg.status === 'ativa' ? 'Salvar e aplicar' : 'Ativar cobrança') + '</button>'
      + (cfg.status === 'ativa' ? '<button class="btn sec pq" data-cob="cancelar-edicao">Cancelar</button>' : '') + '</div>';
  }

  function render() {
    if (!dados) return;
    if (!caixa) {
      caixa = document.createElement('section');
      caixa.className = 'caixa'; caixa.id = 'cobranca';
      var ref = document.getElementById('alteracoes') || document.getElementById('conteudo');
      ref.parentNode.insertBefore(caixa, ref.nextSibling);
    }
    var c = dados.contrato, cfg = dados.config;
    if (c.status !== 'Ativo' && !dados.cobrancas.length) { caixa.hidden = true; return; }
    caixa.hidden = false;
    var h = '<h2>Cobrança automática</h2>';
    if (msg) h += '<div class="' + (msg.erro ? 'erro' : 'info') + '" style="margin-bottom:10px">' + esc(msg.texto) + '</div>';
    var chip = cfg.status === 'ativa' ? ['Ativa', 'var(--green)'] : cfg.status === 'pausada' ? ['Pausada', 'var(--orange)'] : ['Não ativada', 'var(--orange)'];
    h += '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:baseline">'
      + '<div style="font-size:.86rem">' + brl(dados.valor_por_cobranca) + ' <span style="color:var(--text-2)">' + esc(c.periodo_texto) + '</span>'
      + (cfg.status === 'ativa' ? ' · ' + esc(rotulo(dados.gateways, cfg.gateway)) + ' · ' + esc(rotulo(dados.formas, cfg.forma)) : '') + '</div>'
      + '<span style="font-size:.74rem;font-weight:700;color:' + chip[1] + '">' + chip[0] + '</span></div>';
    if (cfg.status === 'ativa') {
      if (dados.recorrencia && dados.recorrencia.ativa) h += '<p class="legenda" style="margin-top:4px">Próximo vencimento ' + dataBr(dados.recorrencia.proximo_vencimento) + (dados.recorrencia.ultima_emissao ? ' · última emissão em ' + dataBr(dados.recorrencia.ultima_emissao) : '') + '</p>';
      if (cfg.assinatura_id) h += '<p class="legenda" style="margin-top:4px">Assinatura no Asaas ' + esc(cfg.assinatura_id) + ': o cartão é cobrado a cada vencimento.</p>';
    }
    if (c.status === 'Ativo') {
      if (editando || cfg.status !== 'ativa') h += form();
      else h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button class="btn sec pq" data-cob="editar">Mudar forma ou dia</button><button class="btn perigo pq" data-cob="pausar">Pausar</button></div>';
    }
    if (dados.cobrancas.length) {
      h += '<div class="itens" style="margin-top:14px"><table><thead><tr><th>Vencimento</th><th class="num">Valor</th><th>Situação</th><th>Banco</th><th></th></tr></thead><tbody>'
        + dados.cobrancas.map(function (x) {
          var st = STATUS[x.status] || [x.status, 'var(--muted)'];
          var forma = x.status === 'PAID' && x.metodo_pagamento ? ' por ' + (FORMA_PAGA[x.metodo_pagamento] || x.metodo_pagamento) : (x.forma_pagamento ? ' · ' + (FORMA_PAGA[x.forma_pagamento] || x.forma_pagamento) : '');
          var link = x.link_pagamento || x.pdf_url;
          return '<tr><td class="num" style="text-align:left">' + dataBr(x.data_vencimento) + '</td><td class="num">' + brl(x.valor) + (Number(x.parcelas) > 1 ? ' (' + x.parcelas + 'x)' : '') + '</td>'
            + '<td><span style="color:' + st[1] + ';font-weight:600">' + st[0] + '</span><span style="color:var(--text-2);font-size:.78rem">' + esc(forma) + '</span></td>'
            + '<td style="text-transform:capitalize">' + esc(x.gateway_provider) + '</td>'
            + '<td>' + (link ? '<a href="' + esc(link) + '" target="_blank" rel="noopener" style="color:var(--blue);font-size:.8rem">' + (x.link_pagamento ? 'Link de pagamento' : 'Boleto') + '</a>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    } else if (cfg.status === 'ativa') {
      h += '<p class="legenda">Nenhuma cobrança emitida ainda: a rotina das 3h emite cada uma alguns dias antes do vencimento.</p>';
    }
    if (motivo) h += '<div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap"><input id="cob-motivo" placeholder="Motivo (opcional)" style="flex:1 1 220px"><button class="btn perigo pq" data-cob="confirmar-pausa">Pausar cobrança</button><button class="btn sec pq" data-cob="voltar">Voltar</button></div>';
    caixa.innerHTML = h;
  }
  var motivo = false;

  function agir(p, ok) {
    if (ocupado) return;
    ocupado = true; msg = null;
    p.then(function (d) { dados = d; editando = false; motivo = false; msg = { texto: ok }; render(); })
      .catch(function (e) { msg = { texto: e.message, erro: true }; render(); })
      .then(function () { ocupado = false; });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-cob]');
    if (!b || !caixa || !caixa.contains(b) || b.disabled) return;
    var a = b.getAttribute('data-cob');
    if (a === 'editar') { editando = true; render(); }
    else if (a === 'cancelar-edicao') { editando = false; render(); }
    else if (a === 'pausar') { motivo = true; render(); }
    else if (a === 'voltar') { motivo = false; render(); }
    else if (a === 'confirmar-pausa') agir(api('/api/contratos/' + encodeURIComponent(id) + '/cobranca/pausar', 'POST', { motivo: (document.getElementById('cob-motivo') || {}).value || '' }), 'Cobrança automática pausada.');
    else if (a === 'salvar') {
      var corpo = { gateway: document.getElementById('cob-gw').value, forma: document.getElementById('cob-forma').value, dia: document.getElementById('cob-dia').value || null };
      agir(api('/api/contratos/' + encodeURIComponent(id) + '/cobranca/ativar', 'POST', corpo), 'Cobrança automática ativa.');
    }
  });

  var tentativas = 0;
  (function esperar() {
    if (document.querySelector('#conteudo .grade, #conteudo h1') || tentativas++ > 40) carregar(); else setTimeout(esperar, 150);
  })();
})();
