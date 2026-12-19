/* Documentos para assinar: fila do usuário e, para a administração, criação a partir de modelo e acompanhamento. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var AP = window.AssinaturaPopup;
  var sessao = null;
  try { sessao = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { sessao = null; }
  var ehAdmin = !!sessao && ['admin', 'superadmin'].indexOf(sessao.role) >= 0;

  function el(tag, cls, texto) { var e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e; }
  function erro(e) { var m = $('docMsg'); m.textContent = e.message || String(e); m.hidden = false; }
  function btn(rotulo, cls, fn) { var b = el('button', cls, rotulo); b.type = 'button'; b.addEventListener('click', fn); return b; }
  var ROTULO = { rascunho: 'Rascunho', aguardando: 'Aguardando', concluido: 'Assinado', cancelado: 'Cancelado' };

  function cartao(d, acoes, meta) {
    var c = el('div', 'card as-doc');
    var esq = el('div'); esq.appendChild(el('strong', null, d.titulo)); esq.appendChild(el('div', 'meta', meta)); c.appendChild(esq);
    var dir = el('div'); dir.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end';
    if (d.status) dir.appendChild(el('span', 'as-etiqueta ' + d.status, ROTULO[d.status] || d.status));
    acoes.forEach(function (a) { dir.appendChild(a); });
    c.appendChild(dir); return c;
  }

  function pendentes() {
    return AP.api('GET', '/pendentes').then(function (lista) {
      var alvo = $('docPendentes'); alvo.textContent = '';
      if (!lista.length) { alvo.appendChild(el('p', 'as-estado', 'Nada esperando a sua assinatura.')); return; }
      lista.forEach(function (d) {
        alvo.appendChild(cartao(d, [btn('Ler e assinar', 'btn btn-primary btn-sm', function () { AP.abrir(d.id, { aoFechar: recarregar }); })],
          'Versão ' + d.versao + ' · enviado em ' + AP.dataBR(d.enviado_em)));
      });
    });
  }

  function todos() {
    return AP.api('GET', '/').then(function (lista) {
      var alvo = $('docTodos'); alvo.textContent = '';
      if (!lista.length) { alvo.appendChild(el('p', 'as-estado', 'Nenhum documento criado ainda.')); return; }
      lista.forEach(function (d) {
        var acoes = [btn('Abrir', 'btn btn-ghost btn-sm', function () { AP.abrir(d.id, { aoFechar: recarregar }); })];
        if (d.status === 'rascunho') acoes.push(btn('Enviar para assinar', 'btn btn-primary btn-sm', function () { AP.api('POST', '/' + d.id + '/enviar').then(recarregar).catch(erro); }));
        if (d.status === 'rascunho' || d.status === 'aguardando') acoes.push(btn('Cancelar', 'btn btn-ghost btn-sm', function () { if (window.confirm('Cancelar este documento? As assinaturas já feitas deixam de valer.')) AP.api('POST', '/' + d.id + '/cancelar').then(recarregar).catch(erro); }));
        if (d.status === 'concluido') acoes.push(btn('PDF', 'btn btn-ghost btn-sm', function () { AP.baixarPdf(d.id, d.titulo.replace(/[^A-Za-z0-9]+/g, '-')).catch(erro); }));
        var meta = d.signatarios.map(function (s) { return s.ordem + '. ' + s.nome + (s.status === 'assinado' ? ' ✓' : ''); }).join(' · ') + ' · versão ' + d.versao;
        alvo.appendChild(cartao(d, acoes, meta));
      });
    });
  }

  function formularioNovo() {
    return Promise.all([AP.api('GET', '/modelos'), AP.api('GET', '/usuarios')]).then(function (r) {
      var modelos = r[0]; var usuarios = r[1]; var alvo = $('docNovo'); alvo.textContent = '';
      if (!modelos.length) { alvo.appendChild(el('p', 'as-estado', 'Sem modelos disponíveis.')); return; }
      var m = modelos[0];
      function campo(rotulo, controle) { var l = el('label', null, rotulo); l.appendChild(controle); alvo.appendChild(l); return controle; }
      var selModelo = el('select'); modelos.forEach(function (x) { var o = el('option', null, x.titulo); o.value = x.chave; selModelo.appendChild(o); }); campo('Modelo', selModelo);
      var nome = el('input'); nome.type = 'text'; nome.id = 'novoEncarregado'; nome.placeholder = 'Nome completo do encarregado'; campo('Nome do encarregado', nome);
      var hoje = new Date().toLocaleDateString('pt-BR'); var data = el('input'); data.type = 'text'; data.value = hoje; data.id = 'novoData'; campo('Data da designação', data);
      var sels = m.papeis.map(function (p) {
        var s = el('select'); s.appendChild(el('option', null, 'Escolha…')).value = '';
        usuarios.forEach(function (u) { var o = el('option', null, u.nome + (u.email ? ' (' + u.email + ')' : ' — sem e-mail')); o.value = u.id; s.appendChild(o); });
        campo('Assina: ' + p, s); return s;
      });
      var acao = el('div'); acao.style.cssText = 'display:flex;align-items:end';
      acao.appendChild(btn('Criar rascunho', 'btn btn-primary btn-sm', function () {
        $('docMsg').hidden = true;
        var ids = sels.map(function (s) { return s.value; });
        if (ids.some(function (v) { return !v; })) return erro(new Error('Escolha quem assina cada papel.'));
        AP.api('POST', '/modelo/' + encodeURIComponent(selModelo.value), { campos: { encarregado_nome: nome.value.trim(), data: data.value.trim() }, signatarios: ids.map(function (id) { return { usuario_id: id }; }) })
          .then(function () { nome.value = ''; recarregar(); }).catch(erro);
      }));
      alvo.appendChild(acao);
    });
  }

  function recarregar() { $('docMsg').hidden = true; return Promise.all([pendentes(), ehAdmin ? todos() : null]).catch(erro); }

  if (ehAdmin) { $('docAdmin').hidden = false; formularioNovo().catch(erro); }
  recarregar();
})();
