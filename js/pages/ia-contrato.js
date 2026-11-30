/* IA-2 — Assistente de IA na tela do contrato (admin/contrato.html).
 * 1) Preencher o rascunho a partir da conversa/anotação do negócio (preço sempre do catálogo).
 * 2) Resumo em linguagem simples para o cliente, que só aparece no portal depois de aprovado por Admin.
 * Sem atributos on*="" (CSP): cliques por delegação em [data-iac]. */
(function () {
  'use strict';
  var id = new URLSearchParams(location.search).get('id');
  if (!id) return;
  var FREQ = { monthly: 'Mensal', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual', unique: 'Pagamento único' };
  var estado = { status: null, observacoes: '', proposta: null, confirmar: false, resumo: null, msg: null, ocupado: false };
  var caixa;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function brl(v) { return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function dataBr(s) { return s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—'; }
  function quando(d) { var x = new Date(d); return isNaN(x) ? '' : x.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
  function api(url, metodo, corpo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; throw e; } return j.data; }); });
  }
  function nomeTipo(slug) {
    var o = document.querySelector('#f-tipo option[value="' + (window.CSS && CSS.escape ? CSS.escape(slug) : slug) + '"]');
    return o ? o.textContent : slug;
  }

  function blocoRascunho() {
    if (estado.status !== 'Rascunho') return '';
    var p = estado.proposta;
    var h = '<h3 style="font-size:.9rem;margin:0 0 6px">Preencher o rascunho com IA</h3>'
      + '<label style="display:block;font-size:.8rem">Cole a conversa com o cliente, a anotação do negócio ou a cotação'
      + '<textarea id="iac-texto" maxlength="6000" style="width:100%;min-height:90px;margin-top:4px">' + esc(estado.observacoes || '') + '</textarea></label>'
      + '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button class="btn sec pq" data-iac="sugerir">' + (p ? 'Sugerir de novo' : 'Sugerir rascunho') + '</button></div>';
    if (!p) return h + '<p class="legenda">A IA propõe tipo, cobrança e serviços do catálogo. O preço vem sempre do catálogo; nada muda até você aplicar.</p>';
    var total = 0;
    var linhas = p.itens.map(function (i) {
      var sub = i.preco_unitario == null ? null : i.quantidade * i.preco_unitario;
      if (sub != null) total += sub;
      return '<tr><td>' + esc(i.nome) + (i.servico ? '' : ' <span style="color:var(--orange);font-size:.72rem">(fora do catálogo)</span>') + '</td><td class="num">' + esc(String(i.quantidade).replace('.', ',')) + '</td><td class="num">' + (i.preco_unitario == null ? '<span style="color:var(--orange)">definir</span>' : brl(i.preco_unitario)) + '</td><td class="num">' + (sub == null ? '—' : brl(sub)) + '</td></tr>';
    }).join('');
    h += '<div class="info" style="margin-top:10px">'
      + '<div><strong>Tipo:</strong> ' + esc(p.tipo_contrato ? nomeTipo(p.tipo_contrato) : 'manter o atual') + ' · <strong>Cobrança:</strong> ' + esc(FREQ[p.frequencia_cobranca] || 'manter a atual') + '</div>'
      + (p.titulo ? '<div><strong>Título:</strong> ' + esc(p.titulo) + '</div>' : '')
      + (linhas ? '<table style="width:100%;margin-top:8px;font-size:.8rem;border-collapse:collapse"><thead><tr><th style="text-align:left">Serviço</th><th class="num">Qtd.</th><th class="num">Preço (catálogo)</th><th class="num">Subtotal</th></tr></thead><tbody>' + linhas + '</tbody></table><div style="text-align:right;margin-top:4px;font-size:.82rem">Total: <strong>' + brl(total) + '</strong></div>' : '')
      + (p.observacoes ? '<div style="margin-top:6px;font-size:.8rem"><strong>Observações:</strong> ' + esc(p.observacoes) + '</div>' : '')
      + (p.duvidas && p.duvidas.length ? '<div style="margin-top:6px;font-size:.8rem"><strong>Confirmar com o cliente:</strong><ul style="margin:2px 0 0 18px;padding:0">' + p.duvidas.map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') + '</ul></div>' : '')
      + '</div>'
      + '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">'
      + (estado.confirmar
        ? '<button class="btn ok pq" data-iac="aplicar-ok">Confirmar: substituir itens e dados</button><button class="btn sec pq" data-iac="aplicar-nao">Voltar</button>'
        : '<button class="btn ok pq" data-iac="aplicar">Aplicar ao rascunho</button>')
      + '</div><p class="legenda">Aplicar substitui os serviços atuais do rascunho. Depois confira a conferência ao lado e salve normalmente.</p>';
    return h;
  }

  function blocoResumo() {
    var r = estado.resumo;
    var h = '<h3 style="font-size:.9rem;margin:16px 0 6px">Resumo para o cliente (linguagem simples)</h3>';
    if (!r) {
      return h + '<p class="legenda" style="margin-top:0">Explica as cláusulas do contrato em poucas linhas. Só aparece no portal do cliente depois que um Admin aprovar.</p>'
        + '<button class="btn sec pq" data-iac="resumo">Gerar resumo</button>';
    }
    var selo = !r.atual ? '<span style="color:var(--orange)">Desatualizado: o contrato mudou depois do resumo. Gere de novo.</span>'
      : r.aprovado ? '<span style="color:var(--green)">✓ Aprovado' + (r.aprovado_por ? ' por ' + esc(r.aprovado_por) : '') + (r.aprovado_em ? ' em ' + esc(quando(r.aprovado_em)) : '') + ' — aparece no portal.</span>'
      : '<span style="color:var(--orange)">Aguardando aprovação de Admin para aparecer no portal.</span>';
    var f = r.fatos || {};
    h += '<div style="font-size:.78rem;margin-bottom:6px">' + selo + '</div>'
      + '<div class="info"><div style="font-size:.8rem;margin-bottom:6px"><strong>Do contrato:</strong> ' + brl(f.valor) + ' ' + esc(f.periodo || f.cobranca || '') + ' · ' + esc(dataBr(f.inicio)) + ' a ' + esc(dataBr(f.fim)) + (f.renova ? ' · renova sozinho' : '') + '</div>'
      + r.pontos.map(function (p) { return '<div style="margin-top:6px"><strong>' + esc(p.titulo) + '</strong><div style="font-size:.84rem">' + esc(p.texto) + '</div></div>'; }).join('') + '</div>'
      + (r.avisos && r.avisos.length ? '<ul class="pend" style="margin-top:8px">' + r.avisos.map(function (a) { return '<li class="apr">' + esc(a) + '</li>'; }).join('') + '</ul>' : '')
      + '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button class="btn sec pq" data-iac="resumo">Gerar de novo</button>'
      + (r.atual && !r.aprovado ? '<button class="btn ok pq" data-iac="aprovar">Aprovar resumo</button>' : '') + '</div>'
      + '<p class="legenda">Confira cada ponto com o contrato antes de aprovar. No portal, o cliente vê também o aviso de que o contrato em PDF é o que vale.</p>';
    return h;
  }

  function render() {
    if (!caixa) return;
    caixa.innerHTML = '<h2>✨ Assistente de IA</h2>'
      + (estado.msg ? '<div style="font-size:.8rem;margin-bottom:8px;color:' + (estado.msg.erro ? 'var(--red)' : 'var(--muted)') + '">' + esc(estado.msg.texto) + '</div>' : '')
      + blocoRascunho() + blocoResumo();
  }

  function ocupar(botao, texto, promessa) {
    if (estado.ocupado) return;
    estado.ocupado = true;
    caixa.querySelectorAll('[data-iac]').forEach(function (b) { b.disabled = true; });
    if (botao) botao.textContent = texto;
    promessa.catch(function (e) { estado.msg = { texto: e.message, erro: true }; })
      .then(function () { estado.ocupado = false; render(); });
  }

  function agir(acao, botao) {
    if (acao === 'sugerir') {
      var texto = (document.getElementById('iac-texto') || {}).value || '';
      estado.observacoes = texto;
      ocupar(botao, 'Analisando…', api('/api/ia/contratos/' + encodeURIComponent(id) + '/rascunho', 'POST', { texto: texto })
        .then(function (d) { estado.proposta = d; estado.confirmar = false; estado.msg = { texto: 'Proposta pronta em ' + (d.ms / 1000).toFixed(1).replace('.', ',') + ' s. Confira antes de aplicar.' }; }));
      return;
    }
    if (acao === 'aplicar') { estado.confirmar = true; render(); return; }
    if (acao === 'aplicar-nao') { estado.confirmar = false; render(); return; }
    if (acao === 'aplicar-ok') {
      var p = estado.proposta; if (!p) return;
      var dados = { itens: p.itens };
      if (p.tipo_contrato) dados.tipo_contrato = p.tipo_contrato;
      if (p.frequencia_cobranca) dados.frequencia_cobranca = p.frequencia_cobranca;
      if (p.titulo) dados.titulo = p.titulo;
      if (p.observacoes) dados.observacoes = p.observacoes;
      ocupar(botao, 'Aplicando…', api('/api/contratos/' + encodeURIComponent(id) + '/esteira', 'PUT', dados)
        .then(function () { location.reload(); }));
      return;
    }
    if (acao === 'resumo') {
      ocupar(botao, 'Gerando…', api('/api/ia/contratos/' + encodeURIComponent(id) + '/resumo', 'POST')
        .then(function (d) { estado.resumo = d; estado.msg = { texto: 'Resumo gerado. Confira e aprove para aparecer no portal.' }; }));
      return;
    }
    if (acao === 'aprovar') {
      ocupar(botao, 'Aprovando…', api('/api/ia/contratos/' + encodeURIComponent(id) + '/resumo/aprovar', 'POST')
        .then(function (d) { estado.resumo = d.resumo; estado.msg = { texto: 'Resumo aprovado: o cliente verá no portal.' }; }));
    }
  }

  function iniciar() {
    Promise.all([api('/api/ia/contratos/' + encodeURIComponent(id) + '/resumo'), api('/api/contratos/' + encodeURIComponent(id) + '/esteira')])
      .then(function (r) {
        if (!r[0] || r[0].disponivel === false) return;
        estado.resumo = r[0].resumo;
        estado.status = r[1].contrato.status;
        estado.observacoes = r[1].contrato.observacoes || '';
        if (['Ativo', 'Cancelado', 'Em assinatura'].indexOf(estado.status) >= 0 && !estado.resumo) return;
        var alvo = document.getElementById('conteudo');
        caixa = document.createElement('section');
        caixa.className = 'caixa';
        caixa.id = 'iaContrato';
        caixa.setAttribute('aria-live', 'polite');
        alvo.parentNode.insertBefore(caixa, alvo);
        caixa.addEventListener('click', function (ev) { var b = ev.target.closest('[data-iac]'); if (b && !b.disabled) agir(b.getAttribute('data-iac'), b); });
        render();
      })
      .catch(function () { /* sem IA ou sem permissão: a tela segue sem o assistente */ });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
