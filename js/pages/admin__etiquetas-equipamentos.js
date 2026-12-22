/* Etiquetas QR dos equipamentos: lista, gera em lote (/api/campo/equipamentos/etiquetas) e imprime. */
(function () {
  'use strict';
  var BASE = '/api/campo';
  var lista = [];
  var $ = function (id) { return document.getElementById(id); };
  var timer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function msg(t, erro) { var m = $('msg'); m.textContent = t || ''; m.className = 'et-msg no-print' + (erro ? ' erro' : ''); }

  async function chamar(caminho, opts) {
    var r = await fetch(BASE + caminho, opts);
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok || !j.success) throw new Error(j.error || 'Não foi possível concluir.');
    return j.data;
  }

  function marcados() {
    return Array.prototype.slice.call(document.querySelectorAll('#lista input[type=checkbox]:checked')).map(function (c) { return c.value; });
  }
  function atualizarBotao() {
    var n = marcados().length;
    $('btnGerar').disabled = n === 0;
    $('btnGerar').textContent = n ? 'Gerar e imprimir (' + n + ')' : 'Gerar e imprimir';
  }

  function desenhar() {
    $('lista').innerHTML = lista.map(function (e) {
      return '<tr><td><input type="checkbox" value="' + esc(e.id) + '" aria-label="Marcar ' + esc(e.modelo) + '" /></td>'
        + '<td>' + esc(e.cliente) + '</td><td>' + esc((e.marca + ' ' + e.modelo).trim()) + '</td><td>' + esc(e.numeroSerie) + '</td>'
        + '<td>' + (e.etiqueta ? '<span class="et-badge ok">' + esc(e.etiqueta) + '</span>' : '<span class="et-badge">sem etiqueta</span>') + '</td></tr>';
    }).join('') || '<tr><td colspan="5">Nenhum equipamento encontrado.</td></tr>';
    $('todos').checked = false;
    atualizarBotao();
  }

  async function carregar() {
    try {
      msg('Carregando…');
      lista = await chamar('/equipamentos?busca=' + encodeURIComponent($('busca').value.trim()));
      desenhar();
      msg(lista.length >= 200 ? 'Mostrando os 200 primeiros. Refine a busca para ver outros.' : lista.length + ' equipamento(s).');
    } catch (e) { msg(e.message, true); }
  }

  async function gerar() {
    var ids = marcados();
    if (!ids.length) return;
    $('btnGerar').disabled = true;
    try {
      msg('Gerando etiquetas…');
      var dados = await chamar('/equipamentos/etiquetas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids }) });
      $('folha').innerHTML = dados.map(function (d) {
        return '<div class="et-etq"><img src="' + esc(d.png) + '" alt="QR ' + esc(d.etiqueta) + '" />'
          + '<div class="info"><div class="cod">' + esc(d.etiqueta) + '</div>' + esc(d.cliente) + '<br>' + esc((d.marca + ' ' + d.modelo).trim())
          + (d.numeroSerie ? '<br>Série ' + esc(d.numeroSerie) : '') + '</div></div>';
      }).join('');
      msg(dados.length + ' etiqueta(s) pronta(s). Na janela de impressão, use papel A4 e escala 100%.');
      await carregar();
      var imgs = Array.prototype.slice.call(document.querySelectorAll('#folha img'));
      await Promise.all(imgs.map(function (i) { return i.complete ? 1 : new Promise(function (ok) { i.onload = i.onerror = ok; }); }));
      window.print();
    } catch (e) { msg(e.message, true); atualizarBotao(); }
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('busca').addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(carregar, 300); });
    $('todos').addEventListener('change', function () {
      var v = $('todos').checked;
      document.querySelectorAll('#lista input[type=checkbox]').forEach(function (c) { c.checked = v; });
      atualizarBotao();
    });
    $('lista').addEventListener('change', atualizarBotao);
    $('btnSemEtiqueta').addEventListener('click', function () {
      var sem = {}; lista.forEach(function (e) { if (!e.etiqueta) sem[e.id] = true; });
      document.querySelectorAll('#lista input[type=checkbox]').forEach(function (c) { c.checked = !!sem[c.value]; });
      atualizarBotao();
    });
    $('btnGerar').addEventListener('click', gerar);
    carregar();
  });
})();
