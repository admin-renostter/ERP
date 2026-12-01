/* Onda 2 - checklist PMOC da visita preventiva (técnico em campo e equipe).
   Abre por ?chamado=<id> (botão no chamado) ou ?visita=<id> (tela do contrato). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var q = new URLSearchParams(location.search);
  var sessao = null;
  try { sessao = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { sessao = null; }
  if (!sessao || !sessao.accessToken) { location.href = '../index.html'; return; }
  var podeEditar = ['admin', 'superadmin', 'tecnico', 'tech'].indexOf(sessao.role) >= 0;
  var dados = null, abertos = {}, rascunho = {};

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function dataBR(d) { return d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—'; }
  function api(url, corpo) {
    return fetch('/api/pmoc-visitas' + url, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) throw new Error(j.error || 'Não foi possível concluir.'); return j.data; }); });
  }

  $('pmUsuario').textContent = sessao.name || '';
  if (/\/admin\//.test(document.referrer)) $('pmVoltar').href = '../admin/tickets.html';
  $('pmVoltar').addEventListener('click', function (ev) { if (history.length > 1) { ev.preventDefault(); history.back(); } });

  function chip(e) {
    if (e.nao_conformes) return '<span class="pm-chip nc">' + e.nao_conformes + ' não conforme(s)</span>';
    if (e.preenchidos === e.total && e.total) return '<span class="pm-chip ok">Completo</span>';
    return '<span class="pm-chip meio">' + e.preenchidos + '/' + e.total + '</span>';
  }

  function render() {
    var d = dados, v = d.visita, r = d.responsavel || {};
    $('pmCabecalho').innerHTML = '<h1 class="pm-titulo">' + (d.pmoc ? 'Checklist PMOC' : 'Checklist da preventiva') + ' — ' + esc(d.cliente ? d.cliente.nome : '') + '</h1>'
      + '<p class="pm-sub">Visita de ' + dataBR(v.data_prevista) + (v.chamado_numero ? ' · chamado ' + esc(v.chamado_numero) : '') + (v.tecnico ? ' · técnico ' + esc(v.tecnico) : '') + (d.cliente && d.cliente.endereco ? ' · ' + esc(d.cliente.endereco) : '') + '</p>'
      + (d.pmoc ? '<p class="pm-sub" style="margin-top:4px">Responsável técnico: ' + esc(r.nome || 'não informado') + (r.art ? ' · ART ' + esc(r.art) : ' · ART não cadastrada') + '</p>' : '')
      + '<div class="pm-barra" aria-hidden="true"><span style="width:' + d.progresso.pct + '%"></span></div>'
      + '<p class="pm-sub">' + d.progresso.preenchidos + ' de ' + d.progresso.total + ' itens verificados (' + d.progresso.pct + '%)</p>';
    if (!d.equipamentos.length) {
      $('pmEquipamentos').innerHTML = '<section class="pm-card"><p class="pm-sub">Nenhum equipamento cadastrado para este contrato. Cadastre os aparelhos no módulo PMOC (Equipamentos) e a próxima visita já vem com o checklist.</p></section>';
    } else {
      $('pmEquipamentos').innerHTML = d.equipamentos.map(function (e, i) {
        var aberto = abertos[e.id] != null ? abertos[e.id] : (i === 0 && e.preenchidos < e.total);
        var itens = e.itens.map(function (it) {
          var rs = (rascunho[e.id] && rascunho[e.id][it.chave]) || { resultado: it.resultado, observacao: it.observacao };
          var botoes = Object.keys(d.resultados).map(function (k) {
            return '<button type="button" data-eq="' + esc(e.id) + '" data-item="' + esc(it.chave) + '" data-r="' + k + '" aria-pressed="' + (rs.resultado === k) + '"' + (podeEditar ? '' : ' disabled') + '>' + esc(d.resultados[k]) + '</button>';
          }).join('');
          return '<div class="pm-item"><div class="pm-desc">' + (it.categoria ? '<small>' + esc(it.categoria) + '</small>' : '') + esc(it.descricao) + '</div>'
            + '<div class="pm-opcoes" role="group" aria-label="' + esc(it.descricao) + '">' + botoes + '</div>'
            + '<input class="form-input pm-obs" maxlength="500" data-obs="' + esc(e.id) + '|' + esc(it.chave) + '" placeholder="Observação ou medição' + (rs.resultado === 'nao_conforme' ? ' (obrigatória)' : '') + '" value="' + esc(rs.observacao || '') + '"' + (podeEditar ? '' : ' disabled') + '></div>';
        }).join('');
        return '<section class="pm-card pm-eq"><button type="button" data-abrir="' + esc(e.id) + '" aria-expanded="' + aberto + '"><span><strong>' + esc(e.nome) + '</strong><br><span class="pm-sub">' + esc([e.local, e.btu ? e.btu + ' BTU/h' : ''].filter(Boolean).join(' · ')) + '</span></span>' + chip(e) + '</button>'
          + (aberto ? '<div class="pm-itens">' + itens + (podeEditar ? '<div class="pm-acoes"><button class="btn btn-primary btn-sm" type="button" data-salvar="' + esc(e.id) + '">Salvar este equipamento</button><span class="pm-msg" id="msg-' + esc(e.id) + '"></span></div>' : '') + '</div>' : '')
          + '</section>';
      }).join('');
    }
    $('pmRodape').hidden = false;
    $('pmGerar').hidden = !podeEditar;
    if (d.relatorio) {
      $('pmBaixar').hidden = false;
      $('pmBaixar').dataset.doc = d.relatorio.id;
      $('pmRelInfo').textContent = 'Último relatório: ' + d.relatorio.nome + '. Ele também está no portal do cliente.';
    }
  }

  function guardar(eq, item, campo, valor) {
    rascunho[eq] = rascunho[eq] || {};
    var base = dados.equipamentos.filter(function (e) { return e.id === eq; })[0].itens.filter(function (i) { return i.chave === item; })[0];
    rascunho[eq][item] = rascunho[eq][item] || { resultado: base.resultado, observacao: base.observacao };
    rascunho[eq][item][campo] = valor;
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.abrir) { abertos[b.dataset.abrir] = b.getAttribute('aria-expanded') !== 'true'; render(); return; }
    if (b.dataset.r) {
      var atual = (rascunho[b.dataset.eq] && rascunho[b.dataset.eq][b.dataset.item]) || null;
      guardar(b.dataset.eq, b.dataset.item, 'resultado', atual && atual.resultado === b.dataset.r ? null : b.dataset.r);
      render(); return;
    }
    if (b.dataset.salvar) {
      var eq = b.dataset.salvar, msg = $('msg-' + eq);
      var itens = Object.keys(rascunho[eq] || {}).map(function (k) { return { chave: k, resultado: rascunho[eq][k].resultado, observacao: rascunho[eq][k].observacao }; });
      if (!itens.length) { msg.className = 'pm-msg'; msg.textContent = 'Nada mudou neste equipamento.'; return; }
      b.disabled = true; msg.className = 'pm-msg'; msg.textContent = 'Salvando…';
      // Onda 3: sem internet, a fila offline guarda e envia quando a conexão voltar
      var envio = window.filaOffline
        ? window.filaOffline.enviar('/api/pmoc-visitas/visita/' + encodeURIComponent(dados.visita.id) + '/equipamento/' + encodeURIComponent(eq), 'POST', { itens: itens })
        : api('/visita/' + encodeURIComponent(dados.visita.id) + '/equipamento/' + encodeURIComponent(eq), { itens: itens });
      envio.then(function (r) {
          if (r && r.offline) { b.disabled = false; msg.className = 'pm-msg ok'; msg.textContent = 'Guardado no celular: envia quando a internet voltar.'; return null; }
          delete rascunho[eq]; return carregar().then(function () { var m = $('msg-' + eq); if (m) { m.className = 'pm-msg ok'; m.textContent = 'Salvo.'; } });
        })
        .catch(function (e) { b.disabled = false; msg.className = 'pm-msg erro'; msg.textContent = e.message; });
      return;
    }
    if (b.id === 'pmBaixar') {
      // o PDF precisa do login (cabeçalho Authorization): baixa pelo fetch e abre o arquivo
      var aba = window.open('', '_blank');
      fetch('/api/pmoc-visitas/documento/' + encodeURIComponent(b.dataset.doc) + '/pdf').then(function (r) { if (!r.ok) throw new Error('Não foi possível abrir o relatório.'); return r.blob(); })
        .then(function (blob) { var u = URL.createObjectURL(blob); if (aba) aba.location = u; else location.href = u; })
        .catch(function (e) { if (aba) aba.close(); $('pmRelMsg').className = 'pm-msg erro'; $('pmRelMsg').textContent = e.message; });
      return;
    }
    if (b.id === 'pmGerar') {
      b.disabled = true; $('pmRelMsg').className = 'pm-msg'; $('pmRelMsg').textContent = 'Gerando…';
      api('/visita/' + encodeURIComponent(dados.visita.id) + '/relatorio', {})
        .then(function (r) { $('pmRelMsg').className = 'pm-msg ok'; $('pmRelMsg').textContent = 'Relatório gerado' + (r.nao_conformidades ? ' com ' + r.nao_conformidades + ' não conformidade(s).' : '.'); b.disabled = false; return carregar(); })
        .catch(function (e) { b.disabled = false; $('pmRelMsg').className = 'pm-msg erro'; $('pmRelMsg').textContent = e.message; });
    }
  });
  document.addEventListener('input', function (ev) {
    var k = ev.target.dataset && ev.target.dataset.obs;
    if (!k) return;
    var p = k.split('|');
    guardar(p[0], p[1], 'observacao', ev.target.value);
  });

  function carregar() {
    var url = q.get('visita') ? '/visita/' + encodeURIComponent(q.get('visita')) : '/chamado/' + encodeURIComponent(q.get('chamado') || '');
    return api(url).then(function (d) { dados = d; render(); })
      .catch(function (e) { $('pmCabecalho').innerHTML = '<p class="pm-msg erro">' + esc(e.message) + '</p>'; });
  }
  carregar();
})();
