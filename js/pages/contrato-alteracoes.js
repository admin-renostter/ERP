/* Contratos fase 4 - "Alterações do contrato" em admin/contrato.html (só contrato Ativo).
 * Termo aditivo, renovação e reajuste anual (IPCA): criar → Admin aprova → cliente aceita no portal → vale na data.
 * Pedidos de serviço que o cliente fez no portal viram aditivo com um clique.
 * Sem atributos on*="" (CSP): cliques por delegação em [data-alt]. */
(function () {
  'use strict';
  var id = new URLSearchParams(location.search).get('id');
  if (!id) return;
  var sessao = {};
  try { sessao = JSON.parse(sessionStorage.getItem('rcrm_session') || '{}') || {}; } catch (e) { sessao = {}; }
  var GESTOR = ['admin', 'superadmin'].indexOf(sessao.role) >= 0;
  var COR = { aguardando_aprovacao: 'var(--orange)', aguardando_cliente: 'var(--blue)', aprovado: 'var(--blue)', aceito: 'var(--blue)', aplicado: 'var(--green)', recusado: 'var(--red)', cancelado: 'var(--muted)', expirado: 'var(--muted)' };
  var ABERTOS = ['aguardando_aprovacao', 'aguardando_cliente', 'aprovado', 'aceito'];
  var dados = null, form = null, ocupado = false, caixa = null, msg = null, motivoDe = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function brl(v) { return v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function dataBr(s) { return s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—'; }
  function quando(d) { var x = new Date(d); return isNaN(x) ? '' : x.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
  function num(v) { var n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; }
  function somaMeses(iso, m) { var p = iso.split('-').map(Number); var d = new Date(Date.UTC(p[0], p[1] - 1 + m, p[2])); return d.toISOString().slice(0, 10); }
  function hoje() { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); }
  function api(url, metodo, corpo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; throw e; } return j.data; }); });
  }
  function toast(t, erro) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = t; el.className = 'aviso-toast show' + (erro ? ' err' : '');
    setTimeout(function () { el.className = 'aviso-toast'; }, 3500);
  }

  function carregar() {
    return api('/api/contratos/' + encodeURIComponent(id) + '/alteracoes').then(function (d) { dados = d; render(); })
      .catch(function () { if (caixa) caixa.hidden = true; });
  }

  /* ---------- formulário ---------- */
  function abrirForm(tipo, pedido) {
    var c = dados.contrato;
    form = { tipo: tipo, pedido: pedido || null, descricao: '', vigencia_em: '', itens: c.itens.map(function (i) { return { servico: i.servico, nome: i.nome, quantidade: i.quantidade, preco_unitario: i.preco_unitario, desconto_pct: i.desconto_pct }; }) };
    if (tipo === 'aditivo') {
      form.vigencia_em = hoje();
      if (pedido) {
        var s = dados.servicos.filter(function (x) { return x.slug === pedido.servico; })[0];
        form.itens.push({ servico: pedido.servico, nome: pedido.servico_nome, quantidade: 1, preco_unitario: s && s.preco != null ? s.preco : '', desconto_pct: 0 });
        form.descricao = 'Inclusão de ' + pedido.servico_nome + ', a pedido do cliente: ' + pedido.descricao;
      }
    }
    if (tipo === 'renovacao') { form.data_fim = c.data_fim ? somaMeses(c.data_fim, 12) : ''; form.valor = c.valor; }
    if (tipo === 'reajuste') { form.percentual = ''; form.vigencia_em = dados.proximo_reajuste || hoje(); }
    render();
    var f = document.getElementById('alt-form'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function lerForm() {
    if (!form) return;
    var v = function (sel) { var el = caixa.querySelector(sel); return el ? el.value : undefined; };
    form.descricao = v('#alt-desc') || '';
    if (v('#alt-vig') !== undefined) form.vigencia_em = v('#alt-vig');
    if (form.tipo === 'aditivo') {
      form.itens = Array.prototype.map.call(caixa.querySelectorAll('tr[data-linha]'), function (tr) {
        var g = function (n) { return tr.querySelector('[data-c="' + n + '"]').value; };
        return { servico: g('servico') || null, nome: g('nome'), quantidade: num(g('quantidade')), preco_unitario: g('preco') === '' ? '' : num(g('preco')), desconto_pct: num(g('desconto')) };
      });
    }
    if (form.tipo === 'renovacao') { form.data_fim = v('#alt-fim'); form.valor = v('#alt-valor'); }
    if (form.tipo === 'reajuste') form.percentual = v('#alt-pct');
  }
  function totalForm() {
    return form.itens.reduce(function (s, i) { return s + num(i.quantidade) * num(i.preco_unitario) * (100 - num(i.desconto_pct)) / 100; }, 0);
  }
  function htmlForm() {
    var c = dados.contrato, h = '<div id="alt-form" class="info" style="margin:12px 0;background:var(--card);border:1px solid var(--border-2)">';
    var titulo = { aditivo: form.pedido ? 'Termo aditivo do pedido do cliente' : 'Novo termo aditivo', renovacao: 'Propor renovação', reajuste: 'Reajuste anual agora' }[form.tipo];
    h += '<h3 style="font-size:.95rem;margin:0 0 10px">' + titulo + '</h3>';
    if (form.tipo === 'aditivo') {
      var opcoes = '<option value="">(fora do catálogo)</option>' + dados.servicos.map(function (s) { return '<option value="' + esc(s.slug) + '">' + esc(s.nome) + '</option>'; }).join('');
      h += '<div class="itens"><table><thead><tr><th>Serviço</th><th>Descrição</th><th class="num">Qtd.</th><th class="num">Preço</th><th class="num">Desc. %</th><th class="num">Subtotal</th><th></th></tr></thead><tbody>'
        + form.itens.map(function (i, k) {
          var sub = num(i.quantidade) * num(i.preco_unitario) * (100 - num(i.desconto_pct)) / 100;
          return '<tr data-linha="' + k + '"><td class="col-serv"><select data-c="servico" aria-label="Serviço">' + opcoes.replace('value="' + esc(i.servico || '') + '"', 'value="' + esc(i.servico || '') + '" selected') + '</select></td>'
            + '<td class="col-nome"><input data-c="nome" value="' + esc(i.nome) + '" aria-label="Descrição"></td>'
            + '<td class="col-n"><input data-c="quantidade" inputmode="decimal" value="' + esc(String(i.quantidade).replace('.', ',')) + '" aria-label="Quantidade"></td>'
            + '<td class="col-n"><input data-c="preco" inputmode="decimal" value="' + esc(i.preco_unitario === '' || i.preco_unitario == null ? '' : String(i.preco_unitario).replace('.', ',')) + '" aria-label="Preço"></td>'
            + '<td class="col-n"><input data-c="desconto" inputmode="decimal" value="' + esc(String(i.desconto_pct || 0).replace('.', ',')) + '" aria-label="Desconto"></td>'
            + '<td class="num">' + brl(sub) + '</td><td><button class="btn perigo pq" data-alt="tirar" data-k="' + k + '" aria-label="Remover linha">×</button></td></tr>';
        }).join('') + '</tbody></table></div>'
        + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn sec pq" data-alt="linha">+ Serviço</button>'
        + '<span>Hoje <b class="num">' + brl(c.valor) + '</b> → depois <b class="num" id="alt-total" style="color:var(--green)">' + brl(totalForm()) + '</b> ' + esc(c.periodo_texto) + '</span></div>';
    }
    if (form.tipo === 'renovacao') {
      h += '<div class="campos"><label>Nova data de término<input type="date" id="alt-fim" value="' + esc(form.data_fim) + '"></label>'
        + '<label>Valor ' + esc(c.periodo_texto) + '<input id="alt-valor" inputmode="decimal" value="' + esc(String(form.valor).replace('.', ',')) + '"></label></div>'
        + '<p class="legenda">Termina hoje em ' + dataBr(c.data_fim) + '. A renovação vale a partir do dia seguinte e precisa do aceite do cliente no portal.</p>';
    }
    if (form.tipo === 'reajuste') {
      h += '<div class="campos"><label>Percentual (vazio = IPCA de 12 meses)<input id="alt-pct" inputmode="decimal" placeholder="IPCA automático" value="' + esc(form.percentual) + '"></label>'
        + '<label>Vale a partir de<input type="date" id="alt-vig" value="' + esc(form.vigencia_em) + '"></label></div>'
        + '<p class="legenda">Normalmente a rotina cria o reajuste sozinha 30 dias antes do aniversário (' + dataBr(dados.proximo_reajuste) + '). IPCA negativo não reduz o valor.</p>';
    } else if (form.tipo === 'aditivo') {
      h += '<div class="campos" style="margin-top:10px"><label>Vale a partir de<input type="date" id="alt-vig" value="' + esc(form.vigencia_em) + '"></label></div>';
    }
    h += '<label class="cheio" style="margin-top:10px">O que muda (aparece no termo)<textarea id="alt-desc" maxlength="4000">' + esc(form.descricao) + '</textarea></label>'
      + '<div class="linha" style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn ok" data-alt="salvar">Criar e mandar para aprovação</button><button class="btn sec" data-alt="fechar">Cancelar</button></div></div>';
    return h;
  }

  /* ---------- lista ---------- */
  function cartao(a) {
    var aberto = ABERTOS.indexOf(a.status) >= 0;
    var linhas = [];
    if (a.antes.valor !== a.depois.valor) linhas.push('Valor: ' + brl(a.antes.valor) + ' → <b>' + brl(a.depois.valor) + '</b>');
    if (a.antes.data_fim !== a.depois.data_fim) linhas.push('Término: ' + dataBr(a.antes.data_fim) + ' → <b>' + dataBr(a.depois.data_fim) + '</b>');
    if (a.indice) linhas.push(a.indice.acumulado == null ? '<span style="color:var(--orange)">IPCA indisponível: edite e informe o percentual</span>' : esc(a.indice.nome) + ' ' + esc(a.indice.periodo) + ': ' + String(a.indice.acumulado).replace('.', ',') + '%' + (a.depois.percentual === 0 && a.indice.acumulado < 0 ? ' (negativo: valor mantido)' : ''));
    linhas.push('Vale a partir de ' + dataBr(a.vigencia_em));
    var acoes = '';
    if (a.status === 'aguardando_aprovacao' && GESTOR) acoes += '<button class="btn ok pq" data-alt="aprovar" data-id="' + esc(a.id) + '">Aprovar' + (a.tipo === 'reajuste' ? ' e avisar o cliente' : ' e enviar ao cliente') + '</button>';
    if (a.status === 'aguardando_aprovacao' && a.tipo === 'reajuste') acoes += '<button class="btn sec pq" data-alt="pct" data-id="' + esc(a.id) + '">Mudar percentual</button>';
    if (a.tem_pdf) acoes += '<button class="btn sec pq" data-alt="pdf" data-id="' + esc(a.id) + '">Ver termo</button>';
    if (a.status === 'aguardando_cliente') acoes += '<button class="btn sec pq" data-alt="reenviar" data-id="' + esc(a.id) + '">Reenviar e-mail</button>';
    if (aberto) acoes += '<button class="btn perigo pq" data-alt="cancelar" data-id="' + esc(a.id) + '">Cancelar</button>';
    var extra = '';
    if (motivoDe && motivoDe.id === a.id) {
      extra = '<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><input id="alt-motivo" placeholder="' + (motivoDe.tipo === 'pct' ? 'Percentual, ex.: 4,5' : 'Motivo do cancelamento') + '" style="flex:1 1 200px">'
        + '<button class="btn pq" data-alt="confirmar" data-id="' + esc(a.id) + '">Confirmar</button><button class="btn sec pq" data-alt="desistir">Voltar</button></div>';
    }
    return '<li style="padding:12px;border:1px solid var(--border);border-radius:10px;list-style:none">'
      + '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>' + esc(a.titulo) + '</b><span style="font-size:.74rem;font-weight:700;color:' + (COR[a.status] || 'var(--muted)') + '">' + esc(a.status_rotulo) + '</span></div>'
      + (a.descricao ? '<div style="font-size:.82rem;color:var(--text-2);margin-top:4px">' + esc(a.descricao) + '</div>' : '')
      + '<div style="font-size:.82rem;margin-top:6px;font-variant-numeric:tabular-nums">' + linhas.join(' · ') + '</div>'
      + '<div style="font-size:.72rem;color:var(--muted);margin-top:4px">Criado por ' + esc(a.criado_por_nome || '—') + ' em ' + esc(quando(a.criado_em))
      + (a.aprovado_por_nome ? ' · aprovado por ' + esc(a.aprovado_por_nome) : '') + (a.aceite ? ' · aceito no portal por ' + esc(a.aceite.email) + ' em ' + esc(quando(a.aceite.em)) : '')
      + (a.motivo ? ' · ' + esc(a.motivo) : '') + '</div>'
      + (acoes ? '<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">' + acoes + '</div>' : '') + extra + '</li>';
  }

  function render() {
    if (!dados) return;
    if (!caixa) {
      caixa = document.createElement('section');
      caixa.className = 'caixa';
      caixa.id = 'alteracoes';
      var alvo = document.getElementById('conteudo');
      alvo.parentNode.insertBefore(caixa, alvo.nextSibling);
    }
    var c = dados.contrato;
    if (c.status !== 'Ativo' && !dados.alteracoes.length) { caixa.hidden = true; return; }
    caixa.hidden = false;
    var abertos = function (t) { return dados.alteracoes.some(function (a) { return a.tipo === t && ABERTOS.indexOf(a.status) >= 0; }); };
    var h = '<h2>Alterações do contrato</h2>'
      + '<div style="font-size:.84rem;color:var(--text-2);margin-bottom:10px">Vigência até <b style="color:var(--text)">' + dataBr(c.data_fim) + '</b> · '
      + (c.renovacao_automatica ? 'renova sozinho' : '<span style="color:var(--orange)">não renova sozinho</span>')
      + (dados.proximo_reajuste ? ' · próximo reajuste (IPCA) em <b style="color:var(--text)">' + dataBr(dados.proximo_reajuste) + '</b>' : '') + '</div>';
    if (msg) h += '<div class="' + (msg.erro ? 'erro' : 'info') + '" style="margin-bottom:10px">' + esc(msg.texto) + '</div>';
    if (c.status === 'Ativo' && !form) {
      h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">'
        + '<button class="btn sec pq" data-alt="novo" data-tipo="aditivo"' + (abertos('aditivo') ? ' disabled title="Já existe aditivo em andamento"' : '') + '>Novo termo aditivo</button>'
        + '<button class="btn sec pq" data-alt="novo" data-tipo="renovacao"' + (abertos('renovacao') ? ' disabled title="Já existe renovação em andamento"' : '') + '>Propor renovação</button>'
        + '<button class="btn sec pq" data-alt="novo" data-tipo="reajuste"' + (abertos('reajuste') ? ' disabled title="Já existe reajuste em andamento"' : '') + '>Reajuste agora</button></div>';
    }
    var novos = dados.pedidos.filter(function (p) { return p.status === 'novo'; });
    if (novos.length) {
      h += '<div style="margin-bottom:12px"><div style="font-size:.78rem;font-weight:700;color:var(--orange);margin-bottom:6px">Pedidos do cliente pelo portal</div><ul class="pend">'
        + novos.map(function (p) {
          var resp = motivoDe && motivoDe.id === p.id;
          return '<li class="apr"><b>' + esc(p.servico_nome) + '</b> · ' + esc(quando(p.criado_em)) + '<br>' + esc(p.descricao)
            + '<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">' + (c.status === 'Ativo' && !abertos('aditivo') ? '<button class="btn pq" data-alt="dopedido" data-id="' + esc(p.id) + '">Criar aditivo do pedido</button>' : '')
            + '<button class="btn sec pq" data-alt="responder" data-id="' + esc(p.id) + '">Responder sem aditivo</button></div>'
            + (resp ? '<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><input id="alt-motivo" placeholder="Resposta que vai ao cliente por e-mail" style="flex:1 1 220px"><button class="btn pq" data-alt="confirmar" data-id="' + esc(p.id) + '">Enviar</button><button class="btn sec pq" data-alt="desistir">Voltar</button></div>' : '')
            + '</li>';
        }).join('') + '</ul></div>';
    }
    if (form) h += htmlForm();
    h += dados.alteracoes.length ? '<ul style="display:grid;gap:10px;margin:0;padding:0">' + dados.alteracoes.map(cartao).join('') + '</ul>'
      : '<p class="legenda">Nenhuma alteração ainda. O contrato assinado nunca é reescrito: cada mudança vira um termo com aceite do cliente (ou um reajuste aprovado).</p>';
    caixa.innerHTML = h;
  }

  /* ---------- ações ---------- */
  function agir(promessa, ok) {
    if (ocupado) return;
    ocupado = true; msg = null;
    promessa.then(function (r) { form = null; motivoDe = null; msg = ok ? { texto: typeof ok === 'function' ? ok(r) : ok } : null; return carregar(); })
      .catch(function (e) { msg = { texto: e.message, erro: true }; render(); })
      .then(function () { ocupado = false; });
  }
  function salvar() {
    lerForm();
    var corpo = { tipo: form.tipo, descricao: form.descricao, vigencia_em: form.vigencia_em || undefined };
    if (form.pedido) corpo.pedido_id = form.pedido.id;
    if (form.tipo === 'aditivo') corpo.itens = form.itens;
    if (form.tipo === 'renovacao') { corpo.data_fim = form.data_fim; corpo.valor = form.valor; }
    if (form.tipo === 'reajuste') corpo.percentual = form.percentual;
    agir(api('/api/contratos/' + encodeURIComponent(id) + '/alteracoes', 'POST', corpo), GESTOR ? 'Criado. Outro Admin (ou o Super Admin) aprova.' : 'Criado. Um Admin precisa aprovar.');
  }
  function verPdf(altId) {
    var aba = window.open('', '_blank');
    fetch('/api/contratos/alteracoes/' + encodeURIComponent(altId) + '/pdf').then(function (r) { if (!r.ok) throw new Error('Erro ' + r.status); return r.blob(); })
      .then(function (b) { var u = URL.createObjectURL(b); if (aba) aba.location.href = u; else window.open(u, '_blank'); })
      .catch(function (e) { if (aba) aba.close(); toast('Não abriu o termo: ' + e.message, true); });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-alt]');
    if (!b || b.disabled || !caixa || !caixa.contains(b)) return;
    var acao = b.getAttribute('data-alt'), alvo = b.getAttribute('data-id');
    if (acao === 'novo') abrirForm(b.getAttribute('data-tipo'));
    else if (acao === 'dopedido') abrirForm('aditivo', dados.pedidos.filter(function (p) { return p.id === alvo; })[0]);
    else if (acao === 'fechar') { form = null; render(); }
    else if (acao === 'linha') { lerForm(); form.itens.push({ servico: null, nome: '', quantidade: 1, preco_unitario: '', desconto_pct: 0 }); render(); }
    else if (acao === 'tirar') { lerForm(); form.itens.splice(Number(b.getAttribute('data-k')), 1); render(); }
    else if (acao === 'salvar') salvar();
    else if (acao === 'aprovar') agir(api('/api/contratos/alteracoes/' + encodeURIComponent(alvo) + '/aprovar', 'POST', {}), function (r) { return r.status === 'aguardando_cliente' ? 'Aprovado: o termo está no portal e o cliente recebeu o e-mail.' : r.status === 'aplicado' ? 'Aprovado e já aplicado ao contrato.' : 'Aprovado: o cliente foi avisado; o valor muda na data.'; });
    else if (acao === 'reenviar') agir(api('/api/contratos/alteracoes/' + encodeURIComponent(alvo) + '/reenviar-email', 'POST', {}), 'E-mail reenviado ao cliente.');
    else if (acao === 'pdf') verPdf(alvo);
    else if (acao === 'cancelar' || acao === 'pct' || acao === 'responder') { motivoDe = { id: alvo, tipo: acao }; render(); var i = document.getElementById('alt-motivo'); if (i) i.focus(); }
    else if (acao === 'desistir') { motivoDe = null; render(); }
    else if (acao === 'confirmar') {
      var texto = (document.getElementById('alt-motivo') || {}).value || '';
      if (motivoDe.tipo === 'cancelar') agir(api('/api/contratos/alteracoes/' + encodeURIComponent(alvo) + '/cancelar', 'POST', { motivo: texto }), 'Cancelado.');
      else if (motivoDe.tipo === 'pct') agir(api('/api/contratos/alteracoes/' + encodeURIComponent(alvo), 'PUT', { percentual: texto }), 'Percentual atualizado.');
      else agir(api('/api/contratos/pedidos/' + encodeURIComponent(alvo) + '/responder', 'POST', { resposta: texto }), 'Resposta enviada ao cliente.');
    }
  });
  // subtotal e total acompanham a digitação (sem redesenhar o formulário)
  document.addEventListener('input', function (ev) {
    if (!form || form.tipo !== 'aditivo' || !caixa || !caixa.contains(ev.target)) return;
    var tr = ev.target.closest('tr[data-linha]');
    if (!tr) return;
    lerForm();
    var i = form.itens[Number(tr.getAttribute('data-linha'))];
    tr.querySelector('td.num').textContent = brl(num(i.quantidade) * num(i.preco_unitario) * (100 - num(i.desconto_pct)) / 100);
    var t = document.getElementById('alt-total');
    if (t) t.textContent = brl(totalForm());
  });
  caixa = null;
  // espera a tela principal desenhar o contrato
  var tentativas = 0;
  (function esperar() {
    if (document.querySelector('#conteudo .grade, #conteudo h1') || tentativas++ > 40) carregar(); else setTimeout(esperar, 150);
  })();
})();
