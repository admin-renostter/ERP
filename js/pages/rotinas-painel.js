/* Onda 0 - painel "Rotinas automáticas" (Auditoria): última execução, último sucesso,
   falhas na semana e botão para rodar agora. Só para admin/superadmin. */
(function () {
  'use strict';
  var API = '/api';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function quando(ms) {
    if (!ms) return '—';
    var d = new Date(Number(ms));
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function papel() {
    try { return (JSON.parse(sessionStorage.getItem('rcrm_session') || 'null') || {}).role; } catch (e) { return null; }
  }
  function situacao(r) {
    var u = r.ultima;
    if (!u) return '<span class="badge badge-gray">Aguardando 1ª execução</span>';
    if (u.status === 'erro') return '<span class="badge badge-danger" title="' + esc(u.erro) + '">Falhou</span>';
    if (u.status === 'rodando') return '<span class="badge badge-info">Rodando</span>';
    if (r.diaria && r.ultimo_sucesso && Date.now() - r.ultimo_sucesso > 26 * 3600000) return '<span class="badge badge-warning">Atrasada</span>';
    return '<span class="badge badge-success">OK</span>';
  }
  function montar() {
    var body = document.querySelector('.page-body');
    if (!body || document.getElementById('rotinasCard')) return;
    if (['admin', 'superadmin'].indexOf(papel()) < 0) return;
    var card = document.createElement('div');
    card.className = 'card';
    card.id = 'rotinasCard';
    card.style.marginTop = '0';
    card.style.marginBottom = '20px';
    card.innerHTML = '<div class="card-header"><span class="card-title">⚙️ Rotinas automáticas</span>'
      + '<button class="btn btn-ghost btn-sm" data-rotinas="recarregar">Atualizar</button></div>'
      + '<div style="overflow-x:auto"><table class="table" style="width:100%;font-size:0.85rem"><thead><tr>'
      + '<th>Rotina</th><th>Agenda</th><th>Situação</th><th>Última execução</th><th>Último sucesso</th><th style="text-align:right">Falhas (7 dias)</th><th></th>'
      + '</tr></thead><tbody id="rotinasBody"><tr><td colspan="7">Carregando…</td></tr></tbody></table></div>';
    body.insertBefore(card, body.firstChild);
    card.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-rotinas]');
      if (!b) return;
      if (b.getAttribute('data-rotinas') === 'recarregar') return carregar();
      var nome = b.getAttribute('data-rotinas');
      b.disabled = true; b.textContent = 'Rodando…';
      fetch(API + '/rotinas/' + encodeURIComponent(nome) + '/executar', { method: 'POST' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var st = j && j.data && j.data.status;
          b.textContent = st === 'ok' ? 'Concluída' : st === 'pulada' ? 'Já em execução' : 'Falhou';
          setTimeout(carregar, 800);
        })
        .catch(function () { b.textContent = 'Falhou'; });
    });
    carregar();
  }
  function carregar() {
    var tb = document.getElementById('rotinasBody');
    if (!tb) return;
    fetch(API + '/rotinas').then(function (r) { return r.json(); }).then(function (j) {
      var lista = (j && j.data) || [];
      if (!lista.length) { tb.innerHTML = '<tr><td colspan="7">Nenhuma rotina registrada.</td></tr>'; return; }
      tb.innerHTML = lista.map(function (r) {
        var u = r.ultima || {};
        var dur = u.duracao_ms != null ? ' · ' + (u.duracao_ms < 1000 ? u.duracao_ms + ' ms' : Math.round(u.duracao_ms / 1000) + ' s') : '';
        return '<tr><td><code>' + esc(r.nome) + '</code></td><td>' + esc(r.agenda) + '</td><td>' + situacao(r) + '</td>'
          + '<td>' + quando(u.inicio) + esc(dur) + (u.origem && u.origem !== 'agenda' ? ' <small>(' + esc(u.origem) + ')</small>' : '') + '</td>'
          + '<td>' + quando(r.ultimo_sucesso) + '</td>'
          + '<td style="text-align:right;font-variant-numeric:tabular-nums">' + (r.falhas_7d || 0) + '</td>'
          + '<td><button class="btn btn-ghost btn-sm" data-rotinas="' + esc(r.nome) + '">Rodar agora</button></td></tr>';
      }).join('');
    }).catch(function () { tb.innerHTML = '<tr><td colspan="7">Não foi possível carregar as rotinas.</td></tr>'; });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar); else montar();
})();
