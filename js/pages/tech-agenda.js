/* Onda 3 - "Minha agenda" do técnico (celular, funciona sem internet): compromissos de hoje e dos
   próximos 7 dias, check-in/check-out (horas reais), mapa, chamado e checklist PMOC. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var CACHE = 'rcrm_minha_agenda';
  var sessao = null;
  try { sessao = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { sessao = null; }
  if (!sessao || !sessao.accessToken) { location.href = '../index.html'; return; }
  var dados = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hora(t) { return new Date(t).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }); }
  function dia(t) { return new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); }
  function nomeDia(d) {
    var hoje = dia(Date.now()), amanha = dia(Date.now() + 86400000);
    if (d === hoje) return 'Hoje'; if (d === amanha) return 'Amanhã';
    return new Date(d + 'T12:00:00-03:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
  }
  var ROT = { agendado: 'Agendado', em_andamento: 'Em andamento', concluido: 'Concluído' };

  function render() {
    var blocos = (dados && dados.blocos || []).slice().sort(function (a, b) { return a.inicio.localeCompare(b.inicio); });
    if (!blocos.length) { $('maLista').innerHTML = '<p class="ma-sub">Nenhum compromisso nos próximos 7 dias.</p>'; return; }
    var porDia = {};
    blocos.forEach(function (b) { (porDia[dia(b.inicio)] = porDia[dia(b.inicio)] || []).push(b); });
    $('maLista').innerHTML = Object.keys(porDia).sort().map(function (d) {
      return '<p class="ma-dia">' + esc(nomeDia(d)) + '</p>' + porDia[d].map(function (b) {
        var acoes = [];
        if (b.tipo !== 'bloqueio') {
          if (b.status === 'agendado') acoes.push('<button class="btn btn-primary btn-sm" type="button" data-acao="checkin" data-id="' + esc(b.id) + '">Cheguei (check-in)</button>');
          if (b.status === 'em_andamento') acoes.push('<button class="btn btn-primary btn-sm" type="button" data-acao="checkout" data-id="' + esc(b.id) + '">Terminei (check-out)</button>');
          if (b.endereco) acoes.push('<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(b.endereco) + '">Mapa</a>');
          if (b.chamado_id) acoes.push('<a class="btn btn-ghost btn-sm" href="tickets.html?id=' + encodeURIComponent(b.chamado_id) + '">Chamado</a>');
          if (b.tipo === 'visita' && b.chamado_id) acoes.push('<a class="btn btn-ghost btn-sm" href="pmoc-visita.html?chamado=' + encodeURIComponent(b.chamado_id) + '">Checklist PMOC</a>');
        }
        return '<div class="ma-card ' + esc(b.status) + '"><span class="ma-estado ' + esc(b.status) + '">' + esc(b.tipo === 'bloqueio' ? 'Bloqueio' : (ROT[b.status] || b.status)) + '</span>'
          + '<div class="ma-hora">' + hora(b.inicio) + ' – ' + hora(b.fim) + '</div>'
          + '<div><b>' + esc(b.titulo || '') + '</b>' + (b.cliente ? '<div class="ma-sub">' + esc(b.cliente) + '</div>' : '') + (b.endereco ? '<div class="ma-sub">' + esc(b.endereco) + '</div>' : '') + '</div>'
          + (b.check_in_em ? '<div class="ma-sub">Check-in ' + hora(b.check_in_em) + (b.check_out_em ? ' · check-out ' + hora(b.check_out_em) + ' · ' + String(b.horas_trabalhadas || 0).replace('.', ',') + ' h' : '') + '</div>' : '')
          + (b.offline ? '<div class="ma-sub" style="color:#d29922">Guardado no celular: envia quando a internet voltar.</div>' : '')
          + (acoes.length ? '<div class="ma-acoes">' + acoes.join('') + '</div>' : '') + '</div>';
      }).join('');
    }).join('');
  }

  function carregar() {
    return Http.get('/api/agenda/minha').then(function (j) {
      dados = j.data;
      try { localStorage.setItem(CACHE, JSON.stringify(dados)); } catch (e) { /* */ }
      $('maOff').hidden = true;
      render();
    }).catch(function (e) {
      if (e && e.code === 'SESSAO') return; // sessao vencida: o Http ja levou ao login (nao mostrar agenda velha)
      try { dados = JSON.parse(localStorage.getItem(CACHE) || 'null'); } catch (e) { dados = null; }
      $('maOff').hidden = false;
      if (dados) render(); else $('maLista').innerHTML = '<p class="ma-sub">Sem internet e sem agenda guardada neste celular. Abra uma vez com internet.</p>';
    });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-acao]');
    if (!b) return;
    var id = b.dataset.id, acao = b.dataset.acao;
    b.disabled = true;
    window.filaOffline.enviar('/api/agenda/' + encodeURIComponent(id) + '/' + acao, 'POST', {}).then(function (r) {
      var bl = (dados.blocos || []).filter(function (x) { return x.id === id; })[0];
      if (r && r.offline) {
        if (bl) { bl.offline = true; if (acao === 'checkin') { bl.status = 'em_andamento'; bl.check_in_em = new Date().toISOString(); } else { bl.status = 'concluido'; bl.check_out_em = new Date().toISOString(); } }
        try { localStorage.setItem(CACHE, JSON.stringify(dados)); } catch (e) { /* */ }
        render();
      } else { $('maMsg').className = 'ma-msg'; $('maMsg').textContent = acao === 'checkin' ? 'Check-in registrado.' : 'Atendimento concluído.'; carregar(); }
    }).catch(function (e) { b.disabled = false; $('maMsg').className = 'ma-msg erro'; $('maMsg').textContent = e.message; });
  });
  window.addEventListener('fila-offline', function (e) { if (!e.detail.pendentes && navigator.onLine) carregar(); });
  window.addEventListener('online', function () { setTimeout(carregar, 2500); });
  carregar();
})();
