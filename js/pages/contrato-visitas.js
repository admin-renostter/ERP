/* Fase 5b - "Visitas preventivas" em admin/contrato.html: frequência, dia, agenda e chamados das visitas.
 * Sem on*="" (CSP): cliques por delegação em [data-vis]. */
(function () {
  'use strict';
  var id = new URLSearchParams(location.search).get('id');
  if (!id) return;
  var dados = null, caixa = null, msg = null, editando = false, ocupado = false, todas = false;
  var STATUS = { agendada: ['Agendada', 'var(--blue)'], chamado_aberto: ['Chamado aberto', 'var(--orange)'], realizada: ['Realizada', 'var(--green)'], cancelada: ['Cancelada', 'var(--muted)'] };
  var NOME = { mensal: 'Mensal', bimestral: 'Bimestral', trimestral: 'Trimestral', semestral: 'Semestral', anual: 'Anual', nenhuma: 'Sem visitas' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function dataBr(s) { return s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—'; }
  function api(url, metodo, corpo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); throw e; } return j.data; }); });
  }
  function carregar() { return api('/api/contratos/' + encodeURIComponent(id) + '/visitas').then(function (d) { dados = d; render(); }).catch(function () { if (caixa) caixa.hidden = true; }); }

  function render() {
    if (!dados) return;
    if (!caixa) {
      caixa = document.createElement('section'); caixa.className = 'caixa'; caixa.id = 'visitas';
      var ref = document.getElementById('cobranca') || document.getElementById('alteracoes') || document.getElementById('conteudo');
      ref.parentNode.insertBefore(caixa, ref.nextSibling);
    }
    var cfg = dados.config;
    if (dados.contrato.status !== 'Ativo' && !dados.visitas.length) { caixa.hidden = true; return; }
    caixa.hidden = false;
    var h = '<h2>Visitas preventivas</h2>';
    if (msg) h += '<div class="' + (msg.erro ? 'erro' : 'info') + '" style="margin-bottom:10px">' + esc(msg.texto) + '</div>';
    h += '<div style="font-size:.86rem">' + (cfg.frequencia ? '<b>' + esc(NOME[cfg.frequencia]) + '</b>' + (cfg.dia ? ' · dia ' + cfg.dia : '') + (cfg.frequencia_salva ? '' : ' <span style="color:var(--text-2)">(padrão do tipo)</span>') : '<span style="color:var(--text-2)">Sem visitas preventivas para este tipo de contrato.</span>')
      + ' · ' + dados.equipamentos.length + ' equipamento(s) · chamado aberto ' + dados.antecedencia_dias + ' dias antes</div>';
    if (dados.contrato.status === 'Ativo') {
      if (editando) {
        h += '<div class="campos" style="margin-top:10px"><label>Frequência<select id="vis-freq">' + dados.frequencias.concat(['nenhuma']).map(function (f) { return '<option value="' + f + '"' + (f === (cfg.frequencia || 'nenhuma') ? ' selected' : '') + '>' + NOME[f] + '</option>'; }).join('') + '</select></label>'
          + '<label>Dia preferido<input id="vis-dia" type="number" min="1" max="28" placeholder="dia do início" value="' + esc(cfg.dia || '') + '"></label></div>'
          + '<p class="legenda">Refaz as visitas futuras que ainda não viraram chamado. Domingo passa para segunda.</p>'
          + '<div style="display:flex;gap:8px;margin-top:8px"><button class="btn ok pq" data-vis="salvar">Salvar agenda</button><button class="btn sec pq" data-vis="cancelar">Cancelar</button></div>';
      } else h += '<div style="margin-top:10px"><button class="btn sec pq" data-vis="editar">Mudar frequência ou dia</button></div>';
    }
    if (!dados.equipamentos.length && cfg.frequencia) h += '<p class="legenda" style="color:var(--orange)">Nenhum equipamento cadastrado para este cliente: cadastre no módulo PMOC para a lista sair no chamado.</p>';
    var hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    var lista = dados.visitas.filter(function (v) { return todas || v.status !== 'cancelada'; });
    var futuras = lista.filter(function (v) { return v.data_prevista >= hoje || v.status === 'chamado_aberto'; });
    var mostrar = todas ? lista : futuras.slice(0, 6).concat(lista.filter(function (v) { return v.status === 'realizada'; }).slice(-3));
    mostrar.sort(function (a, b) { return a.data_prevista.localeCompare(b.data_prevista); });
    if (mostrar.length) {
      h += '<div class="itens" style="margin-top:12px"><table><thead><tr><th>Data</th><th>Situação</th><th>Chamado</th><th>Técnico</th><th>Checklist</th></tr></thead><tbody>'
        + mostrar.map(function (v) {
          var st = STATUS[v.status] || [v.status, 'var(--muted)'];
          return '<tr><td class="num" style="text-align:left">' + dataBr(v.data_prevista) + '</td><td><span style="color:' + st[1] + ';font-weight:600">' + st[0] + '</span></td>'
            + '<td>' + (v.chamado_id ? '<a href="tickets.html?id=' + encodeURIComponent(v.chamado_id) + '" style="color:var(--blue)">' + esc(v.chamado_numero || v.chamado_id) + '</a> <span style="color:var(--text-2);font-size:.76rem">' + esc(v.chamado_status || '') + '</span>' : '—') + '</td>'
            + '<td>' + esc(v.tecnico || (v.chamado_id ? 'a atribuir' : '—')) + '</td>'
            + '<td>' + (v.chamado_id && v.status !== 'cancelada' ? '<a href="../tech/pmoc-visita.html?visita=' + encodeURIComponent(v.id) + '" style="color:var(--blue)">' + (v.status === 'realizada' ? 'Ver' : 'Preencher') + '</a>' : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        + '<button class="btn sec pq" style="margin-top:8px" data-vis="todas">' + (todas ? 'Ver resumo' : 'Ver todas (' + dados.visitas.length + ')') + '</button>';
    }
    caixa.innerHTML = h;
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-vis]');
    if (!b || !caixa || !caixa.contains(b) || ocupado) return;
    var a = b.getAttribute('data-vis');
    if (a === 'editar') { editando = true; render(); }
    else if (a === 'cancelar') { editando = false; render(); }
    else if (a === 'todas') { todas = !todas; render(); }
    else if (a === 'salvar') {
      ocupado = true; msg = null;
      api('/api/contratos/' + encodeURIComponent(id) + '/visitas/configurar', 'POST', { frequencia: document.getElementById('vis-freq').value, dia: document.getElementById('vis-dia').value || null })
        .then(function (d) { dados = d; editando = false; msg = { texto: 'Agenda atualizada.' }; render(); })
        .catch(function (e) { msg = { texto: e.message, erro: true }; render(); })
        .then(function () { ocupado = false; });
    }
  });

  var tentativas = 0;
  (function esperar() {
    if (document.querySelector('#conteudo .grade, #conteudo h1') || tentativas++ > 40) setTimeout(carregar, 300); else setTimeout(esperar, 150);
  })();
})();
