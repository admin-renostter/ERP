/* Saúde do sistema (Admin): integrações, sinais do servidor e rotinas automáticas.
   Lê /api/saude; nada aqui altera dados. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var ROTULO = { ok: 'Em dia', atencao: 'Atenção', falha: 'Falha', nao_configurado: 'Não usado', sem_dados: 'Sem dados' };
  var GERAL = {
    ok: 'Tudo em dia.',
    atencao: 'Há itens que pedem uma olhada.',
    falha: 'Há itens com falha para resolver hoje.'
  };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function linha(i) {
    return '<div class="sa-linha"><span class="sa-estado ' + esc(i.estado) + '">' + esc(ROTULO[i.estado] || i.estado) + '</span>'
      + '<div class="sa-nome">' + esc(i.nome) + (i.agenda ? '<small>' + esc(i.agenda) + '</small>' : '') + '</div>'
      + '<div class="sa-detalhe">' + esc(i.detalhe) + '</div></div>';
  }
  // Mostra primeiro o que precisa de gente; dentro do grupo, falha > atenção > resto.
  var PESO = { falha: 0, atencao: 1, ok: 2, sem_dados: 3, nao_configurado: 4 };
  function desenhar(d) {
    var r = d.resumo || {};
    $('saGeral').innerHTML = '<span class="sa-estado ' + esc(d.geral) + '">' + esc(ROTULO[d.geral]) + '</span><strong>' + esc(GERAL[d.geral] || '') + '</strong>'
      + '<div class="sa-chips"><span class="sa-chip">' + (r.falha || 0) + ' falha(s)</span><span class="sa-chip">' + (r.atencao || 0) + ' atenção</span><span class="sa-chip">' + (r.ok || 0) + ' em dia</span></div>';
    $('saGrupos').innerHTML = (d.grupos || []).map(function (g) {
      var itens = g.itens.slice().sort(function (a, b) { return (PESO[a.estado] - PESO[b.estado]) || a.nome.localeCompare(b.nome); });
      return '<div class="card sa-card" style="margin-bottom:18px"><h2>' + esc(g.nome) + ' (' + itens.length + ')</h2>' + itens.map(linha).join('') + '</div>';
    }).join('');
    $('saQuando').textContent = 'Verificado às ' + new Date(d.gerado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + '.';
  }

  function carregar() {
    var btn = $('saAtualizar'); btn.disabled = true;
    $('saErro').hidden = true;
    fetch('/api/saude', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json().then(function (j) { if (!j.success) throw new Error(j.error || 'Falhou (HTTP ' + r.status + ')'); return j.data; }); })
      .then(desenhar)
      .catch(function (e) { $('saErro').textContent = 'Não consegui carregar: ' + e.message; $('saErro').hidden = false; })
      .then(function () { btn.disabled = false; });
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('saAtualizar').addEventListener('click', carregar);
    carregar();
    setInterval(carregar, 120000);
  });
})();
