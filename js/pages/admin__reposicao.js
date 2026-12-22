/* Estoque — reposição e pedidos de compra.
 * Dados nas coleções do navegador sincronizadas com o servidor (inventory, stock_movements,
 * suppliers, purchase_orders). O recebimento do pedido dá entrada no estoque pelo mesmo
 * caminho da tela de Gestão de estoque (saldo + movimentação "entrada"). */
(function () {
  'use strict';

  var session = auth.protect(['admin', 'superadmin']);
  initSidebar();

  var $ = function (id) { return document.getElementById(id); };
  var linhas = {};        // estado editável da sugestão, por produto
  var pedidoAberto = null; // id do pedido no modal de recebimento

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v, padrao) { var n = Number(String(v).replace(',', '.')); return isFinite(n) ? n : (padrao || 0); }
  function inteiro(v) { return Math.max(0, Math.floor(num(v, 0))); }

  /* ── Regras ── */
  function ativos() {
    return (db.get('inventory') || []).filter(function (p) {
      var s = String(p.status || 'ATIVO').toUpperCase();
      return s === 'ATIVO' || s === 'EM_REPOSICAO';
    });
  }
  function minimo(p) { return inteiro(p.minStock); }
  function saldo(p) { return num(p.currentStock, 0); }
  /** Estoque-alvo: o definido na peça; sem ele, duas vezes o mínimo (e ao menos mínimo + 1). */
  function alvo(p) {
    var a = inteiro(p.targetStock);
    return a > 0 ? a : Math.max(minimo(p) * 2, minimo(p) + 1);
  }
  function pedidosAbertos() {
    return (db.get('purchase_orders') || []).filter(function (o) { return o.status === 'aberto' || o.status === 'parcial'; });
  }
  /** Quanto de cada peça já está a caminho em pedidos abertos. */
  function aCaminho() {
    var m = {};
    pedidosAbertos().forEach(function (o) {
      (o.items || []).forEach(function (it) {
        var falta = Math.max(0, inteiro(it.qty) - inteiro(it.recebido));
        m[it.productId] = (m[it.productId] || 0) + falta;
      });
    });
    return m;
  }
  /** Fornecedor sugerido: o de menor custo nas entradas do último ano; senão, o da última entrada. */
  function fornecedorSugerido(p) {
    var limite = Date.now() - 365 * 86400000;
    var ent = (db.get('stock_movements') || []).filter(function (m) {
      return m.productId === p.id && m.type === 'entrada' && m.supplierId;
    });
    if (!ent.length) return null;
    var recentes = ent.filter(function (m) { return new Date(m.createdAt).getTime() >= limite && num(m.unitCost) > 0; });
    var escolhida;
    if (recentes.length) {
      escolhida = recentes.reduce(function (a, b) { return num(b.unitCost) < num(a.unitCost) ? b : a; });
    } else {
      escolhida = ent.slice().sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); })[0];
    }
    return { supplierId: escolhida.supplierId, supplierName: escolhida.supplierName || '', unitCost: num(escolhida.unitCost, num(p.costPrice)) };
  }

  function montarSugestao() {
    var caminho = aCaminho();
    var lista = [];
    var cobertas = 0;
    ativos().forEach(function (p) {
      if (minimo(p) <= 0 || saldo(p) > minimo(p)) return;
      var sugerida = alvo(p) - saldo(p) - (caminho[p.id] || 0);
      if (sugerida <= 0) { cobertas++; return; }
      var f = fornecedorSugerido(p);
      var atual = linhas[p.id] || {};
      lista.push({
        p: p,
        marcado: atual.marcado !== false,
        qty: atual.qty != null ? atual.qty : sugerida,
        sugerida: sugerida,
        caminho: caminho[p.id] || 0,
        supplierId: atual.supplierId != null ? atual.supplierId : (f ? f.supplierId : ''),
        unitCost: atual.unitCost != null ? atual.unitCost : (f ? f.unitCost : num(p.costPrice))
      });
    });
    lista.sort(function (a, b) {
      return (saldo(a.p) <= 0 ? 0 : 1) - (saldo(b.p) <= 0 ? 0 : 1) || String(a.p.name).localeCompare(String(b.p.name), 'pt-BR');
    });
    return { lista: lista, cobertas: cobertas };
  }

  /* ── Tela: sugestão ── */
  function opcoesFornecedor(sel) {
    var sups = db.get('suppliers') || [];
    return '<option value="">Escolha…</option>' + sups.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (String(s.id) === String(sel) ? ' selected' : '') + '>' + esc(s.name) + '</option>';
    }).join('');
  }

  function renderSugestao() {
    var r = montarSugestao();
    r.lista.forEach(function (l) { linhas[l.p.id] = { marcado: l.marcado, qty: l.qty, supplierId: l.supplierId, unitCost: l.unitCost }; });
    var total = r.lista.reduce(function (s, l) { return s + (l.marcado ? inteiro(l.qty) * num(l.unitCost) : 0); }, 0);
    $('repResumo').textContent = r.lista.length + ' peça(s) • estimado ' + fmt.currency(total) + (r.cobertas ? ' • ' + r.cobertas + ' já coberta(s) por pedidos' : '');
    if (!r.lista.length) {
      $('repLista').innerHTML = '<div class="rep-vazio">Nenhuma peça abaixo do mínimo sem pedido a caminho. 👍</div>';
      return;
    }
    $('repLista').innerHTML = '<table class="table" style="width:100%;font-size:.85rem"><thead><tr>'
      + '<th></th><th>Peça</th><th style="text-align:right">Saldo</th><th style="text-align:right">Mín.</th><th style="text-align:right">Alvo</th>'
      + '<th style="text-align:right">A caminho</th><th style="text-align:right">Comprar</th><th>Fornecedor</th><th style="text-align:right">Custo un.</th><th style="text-align:right">Total</th></tr></thead><tbody>'
      + r.lista.map(function (l) {
        var p = l.p; var zerado = saldo(p) <= 0;
        return '<tr data-id="' + esc(p.id) + '">'
          + '<td><input type="checkbox" data-campo="marcado" aria-label="Incluir ' + esc(p.name) + '"' + (l.marcado ? ' checked' : '') + '></td>'
          + '<td>' + esc(p.name) + '<div style="color:var(--text-muted);font-size:.75rem">' + esc(p.sku || '') + (zerado ? ' <span class="rep-tag bad">sem estoque</span>' : ' <span class="rep-tag warn">abaixo do mínimo</span>') + '</div></td>'
          + '<td style="text-align:right">' + saldo(p) + ' ' + esc(p.unit || '') + '</td>'
          + '<td style="text-align:right">' + minimo(p) + '</td>'
          + '<td style="text-align:right"><input class="form-input rep-num" type="number" min="0" data-campo="alvo" value="' + (inteiro(p.targetStock) || '') + '" placeholder="' + alvo(p) + '" aria-label="Estoque-alvo de ' + esc(p.name) + '"></td>'
          + '<td style="text-align:right">' + l.caminho + '</td>'
          + '<td style="text-align:right"><input class="form-input rep-num" type="number" min="0" data-campo="qty" value="' + inteiro(l.qty) + '" aria-label="Quantidade a comprar de ' + esc(p.name) + '"></td>'
          + '<td><select class="filter-select rep-sel" data-campo="supplierId" aria-label="Fornecedor de ' + esc(p.name) + '">' + opcoesFornecedor(l.supplierId) + '</select></td>'
          + '<td style="text-align:right"><input class="form-input rep-num" type="number" min="0" step="0.01" data-campo="unitCost" value="' + num(l.unitCost).toFixed(2) + '" aria-label="Custo unitário de ' + esc(p.name) + '"></td>'
          + '<td style="text-align:right;white-space:nowrap">' + fmt.currency(inteiro(l.qty) * num(l.unitCost)) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function aoEditarSugestao(e) {
    var campo = e.target.getAttribute && e.target.getAttribute('data-campo');
    var tr = e.target.closest && e.target.closest('tr[data-id]');
    if (!campo || !tr) return;
    var id = tr.getAttribute('data-id');
    if (campo === 'alvo') {
      var a = inteiro(e.target.value);
      db.update('inventory', id, { targetStock: a > 0 ? a : null });
      renderSugestao(); renderKpis();
      return;
    }
    var l = linhas[id] || (linhas[id] = {});
    if (campo === 'marcado') l.marcado = e.target.checked;
    else if (campo === 'qty') l.qty = inteiro(e.target.value);
    else if (campo === 'supplierId') {
      l.supplierId = e.target.value;
      var cand = (db.get('stock_movements') || []).filter(function (m) { return m.productId === id && m.type === 'entrada' && String(m.supplierId) === String(l.supplierId) && num(m.unitCost) > 0; })
        .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); })[0];
      if (cand) l.unitCost = num(cand.unitCost);
    } else if (campo === 'unitCost') l.unitCost = Math.max(0, num(e.target.value));
    renderSugestao();
  }

  /* ── Gerar pedidos ── */
  function proximoNumero() {
    var ano = new Date().getFullYear();
    var n = (db.get('purchase_orders') || []).filter(function (o) { return String(o.number || '').indexOf('PC-' + ano + '-') === 0; }).length + 1;
    return 'PC-' + ano + '-' + String(n).padStart(3, '0');
  }

  function gerarPedidos() {
    var r = montarSugestao();
    var marcadas = r.lista.filter(function (l) { return l.marcado && inteiro(l.qty) > 0; });
    if (!marcadas.length) { toast('Nada selecionado', 'Marque ao menos uma peça com quantidade.', 'warning'); return; }
    var semFornecedor = marcadas.filter(function (l) { return !l.supplierId; });
    if (semFornecedor.length) {
      toast('Falta fornecedor', 'Escolha o fornecedor de: ' + semFornecedor.slice(0, 3).map(function (l) { return l.p.name; }).join(', ') + (semFornecedor.length > 3 ? '…' : ''), 'warning');
      return;
    }
    var grupos = {};
    marcadas.forEach(function (l) { (grupos[l.supplierId] = grupos[l.supplierId] || []).push(l); });
    var criados = [];
    Object.keys(grupos).forEach(function (supId) {
      var sup = (db.get('suppliers') || []).find(function (s) { return String(s.id) === String(supId); }) || {};
      var itens = grupos[supId].map(function (l) {
        return { productId: l.p.id, sku: l.p.sku || '', name: l.p.name, unit: l.p.unit || 'un', qty: inteiro(l.qty), unitCost: num(l.unitCost), recebido: 0 };
      });
      var total = itens.reduce(function (s, i) { return s + i.qty * i.unitCost; }, 0);
      var o = db.insert('purchase_orders', {
        number: proximoNumero(), supplierId: supId, supplierName: sup.name || '', status: 'aberto',
        items: itens, total: total, createdBy: session.userId, createdByName: session.name
      });
      logAudit('purchase_order_created', 'Pedido ' + o.number + ' • ' + (sup.name || supId) + ' • ' + itens.length + ' item(ns) • ' + fmt.currency(total));
      criados.push(o.number);
    });
    linhas = {};
    toast('Pedidos criados', criados.join(', '), 'success');
    renderTudo();
    mostrarAba('pedidos');
  }

  /* ── Pedidos ── */
  var ROTULO = { aberto: ['Aberto', 'warn'], parcial: ['Recebido em parte', 'warn'], recebido: ['Recebido', 'ok'], cancelado: ['Cancelado', 'bad'] };

  function renderPedidos() {
    var filtro = $('filtroPedido').value;
    var lista = (db.get('purchase_orders') || []).slice().sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
    if (filtro) lista = lista.filter(function (o) { return o.status === filtro; });
    if (!lista.length) { $('pedLista').innerHTML = '<div class="rep-vazio">Nenhum pedido de compra.</div>'; return; }
    $('pedLista').innerHTML = '<table class="table" style="width:100%;font-size:.85rem"><thead><tr><th>Pedido</th><th>Fornecedor</th><th>Itens</th><th style="text-align:right">Total</th><th>Situação</th><th>Criado em</th><th style="text-align:right">Ações</th></tr></thead><tbody>'
      + lista.map(function (o) {
        var rot = ROTULO[o.status] || [o.status, ''];
        var podeReceber = o.status === 'aberto' || o.status === 'parcial';
        var nenhumRecebido = (o.items || []).every(function (i) { return !inteiro(i.recebido); });
        return '<tr data-id="' + esc(o.id) + '"><td><strong>' + esc(o.number) + '</strong></td><td>' + esc(o.supplierName) + '</td>'
          + '<td>' + (o.items || []).length + '</td><td style="text-align:right">' + fmt.currency(o.total) + '</td>'
          + '<td><span class="rep-tag ' + rot[1] + '">' + esc(rot[0]) + '</span></td><td>' + esc(fmt.date ? fmt.date(o.createdAt) : String(o.createdAt || '').slice(0, 10)) + '</td>'
          + '<td style="text-align:right;white-space:nowrap">'
          + '<button class="btn btn-ghost btn-sm" type="button" data-acao="ver">' + (podeReceber ? 'Receber' : 'Ver') + '</button> '
          + (o.status === 'aberto' && nenhumRecebido ? '<button class="btn btn-ghost btn-sm" type="button" data-acao="cancelar">Cancelar</button>' : '')
          + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function cancelarPedido(id) {
    var o = db.find('purchase_orders', id);
    if (!o || o.status !== 'aberto') return;
    if (!confirm('Cancelar o pedido ' + o.number + '?')) return;
    db.update('purchase_orders', id, { status: 'cancelado', canceladoEm: new Date().toISOString(), canceladoPor: session.name });
    logAudit('purchase_order_cancelled', 'Pedido ' + o.number + ' cancelado');
    toast('Pedido cancelado', o.number, 'info');
    renderTudo();
  }

  /* ── Recebimento ── */
  function abrirRecebimento(id) {
    var o = db.find('purchase_orders', id);
    if (!o) return;
    pedidoAberto = id;
    var editavel = o.status === 'aberto' || o.status === 'parcial';
    $('recTitulo').textContent = (editavel ? 'Receber pedido ' : 'Pedido ') + o.number;
    $('recInfo').textContent = o.supplierName + ' • ' + (ROTULO[o.status] ? ROTULO[o.status][0] : o.status) + ' • total ' + fmt.currency(o.total);
    $('recNota').value = '';
    $('recNota').disabled = !editavel;
    $('recConfirmar').hidden = !editavel;
    $('recItens').innerHTML = '<table class="table" style="width:100%;font-size:.85rem"><thead><tr><th>Peça</th><th style="text-align:right">Pedido</th><th style="text-align:right">Já recebido</th>'
      + (editavel ? '<th style="text-align:right">Receber agora</th><th style="text-align:right">Custo un.</th>' : '<th style="text-align:right">Custo un.</th>') + '</tr></thead><tbody>'
      + (o.items || []).map(function (i, k) {
        var pend = Math.max(0, inteiro(i.qty) - inteiro(i.recebido));
        return '<tr data-k="' + k + '"><td>' + esc(i.name) + '<div style="color:var(--text-muted);font-size:.75rem">' + esc(i.sku) + '</div></td>'
          + '<td style="text-align:right">' + inteiro(i.qty) + '</td><td style="text-align:right">' + inteiro(i.recebido) + '</td>'
          + (editavel
            ? '<td style="text-align:right"><input class="form-input rep-num" type="number" min="0" max="' + pend + '" data-campo="rec" value="' + pend + '" aria-label="Receber agora ' + esc(i.name) + '"></td>'
              + '<td style="text-align:right"><input class="form-input rep-num" type="number" min="0" step="0.01" data-campo="custo" value="' + num(i.unitCost).toFixed(2) + '" aria-label="Custo unitário ' + esc(i.name) + '"></td>'
            : '<td style="text-align:right">' + fmt.currency(i.unitCost) + '</td>')
          + '</tr>';
      }).join('') + '</tbody></table>';
    openModal('modalReceber');
  }

  function confirmarRecebimento() {
    var o = db.find('purchase_orders', pedidoAberto);
    if (!o || (o.status !== 'aberto' && o.status !== 'parcial')) return;
    var nota = $('recNota').value.trim() || null;
    var itens = (o.items || []).map(function (i) { return Object.assign({}, i); });
    var feitos = 0; var problemas = [];
    var trs = $('recItens').querySelectorAll('tr[data-k]');
    for (var t = 0; t < trs.length; t++) {
      var k = Number(trs[t].getAttribute('data-k'));
      var it = itens[k];
      var pend = Math.max(0, inteiro(it.qty) - inteiro(it.recebido));
      var qtd = Math.min(inteiro(trs[t].querySelector('[data-campo="rec"]').value), pend);
      if (qtd <= 0) continue;
      var custo = Math.max(0, num(trs[t].querySelector('[data-campo="custo"]').value, it.unitCost));
      var p = db.find('inventory', it.productId);
      if (!p) { problemas.push(it.name); continue; }
      var novo = saldo(p) + qtd;
      db.update('inventory', p.id, { currentStock: novo });
      db.insert('stock_movements', {
        productId: p.id, productName: p.name, productSku: p.sku, type: 'entrada', quantity: qtd, balanceAfter: novo,
        supplierId: o.supplierId || null, supplierName: o.supplierName || null, invoiceNumber: nota, unitCost: custo || p.costPrice,
        ticketId: null, ticketNum: null, technicianId: session.userId, technicianName: session.name,
        notes: 'Recebimento do pedido ' + o.number, purchaseOrderId: o.id, createdBy: session.userId, createdByName: session.name
      });
      it.recebido = inteiro(it.recebido) + qtd;
      it.unitCost = custo || it.unitCost;
      feitos++;
    }
    if (!feitos) {
      toast(problemas.length ? 'Peça não encontrada' : 'Nada a receber', problemas.length ? problemas.join(', ') : 'Informe a quantidade recebida.', 'warning');
      return;
    }
    var tudo = itens.every(function (i) { return inteiro(i.recebido) >= inteiro(i.qty); });
    var total = itens.reduce(function (s, i) { return s + inteiro(i.qty) * num(i.unitCost); }, 0);
    db.update('purchase_orders', o.id, { items: itens, total: total, status: tudo ? 'recebido' : 'parcial', ultimoRecebimentoEm: new Date().toISOString() });
    logAudit('purchase_order_received', 'Pedido ' + o.number + ': ' + feitos + ' item(ns) com entrada no estoque' + (tudo ? ' (completo)' : ' (parcial)'));
    toast('Entrada registrada', o.number + (tudo ? ' recebido por completo' : ' recebido em parte') + (problemas.length ? '. Sem cadastro: ' + problemas.join(', ') : ''), 'success');
    closeModal('modalReceber');
    pedidoAberto = null;
    renderTudo();
  }

  /* ── KPIs e abas ── */
  function renderKpis() {
    var r = montarSugestao();
    var criticos = ativos().filter(function (p) { return minimo(p) > 0 && saldo(p) <= minimo(p); }).length;
    var zerados = ativos().filter(function (p) { return minimo(p) > 0 && saldo(p) <= 0; }).length;
    var abertos = pedidosAbertos();
    var valorAberto = abertos.reduce(function (s, o) {
      return s + (o.items || []).reduce(function (t, i) { return t + Math.max(0, inteiro(i.qty) - inteiro(i.recebido)) * num(i.unitCost); }, 0);
    }, 0);
    var estimado = r.lista.reduce(function (s, l) { return s + inteiro(l.qty) * num(l.unitCost); }, 0);
    function card(titulo, valor, nota) {
      return '<div class="kpi-card"><div class="kpi-info"><div class="kpi-label">' + esc(titulo) + '</div><div class="kpi-value" style="font-size:1.4rem">' + esc(valor) + '</div><div style="font-size:.75rem;color:var(--text-muted)">' + esc(nota) + '</div></div></div>';
    }
    $('repKpis').innerHTML = card('Abaixo do mínimo', String(criticos), 'peças ativas com mínimo definido')
      + card('Sem estoque', String(zerados), 'saldo zerado')
      + card('Pedidos a receber', String(abertos.length), fmt.currency(valorAberto) + ' em aberto')
      + card('Reposição estimada', fmt.currency(estimado), r.lista.length + ' peça(s) na sugestão');
  }

  function mostrarAba(qual) {
    var ped = qual === 'pedidos';
    $('painelSugestao').hidden = ped;
    $('painelPedidos').hidden = !ped;
    $('tabSugestao').setAttribute('aria-selected', String(!ped));
    $('tabPedidos').setAttribute('aria-selected', String(ped));
  }

  function renderTudo() { renderKpis(); renderSugestao(); renderPedidos(); }

  /* ── Eventos ── */
  $('tabSugestao').addEventListener('click', function () { mostrarAba('sugestao'); });
  $('tabPedidos').addEventListener('click', function () { mostrarAba('pedidos'); });
  $('btnGerar').addEventListener('click', gerarPedidos);
  $('filtroPedido').addEventListener('change', renderPedidos);
  $('repLista').addEventListener('change', aoEditarSugestao);
  $('pedLista').addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button[data-acao]');
    var tr = e.target.closest && e.target.closest('tr[data-id]');
    if (!b || !tr) return;
    var id = tr.getAttribute('data-id');
    if (b.getAttribute('data-acao') === 'ver') abrirRecebimento(id); else cancelarPedido(id);
  });
  $('recConfirmar').addEventListener('click', confirmarRecebimento);
  $('recCancelar').addEventListener('click', function () { closeModal('modalReceber'); });
  $('recFechar').addEventListener('click', function () { closeModal('modalReceber'); });

  renderTudo();
})();
