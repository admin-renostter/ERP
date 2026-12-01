/* Onda 3 - agenda e capacidade dos técnicos (equipe): semana por técnico, fila "a agendar",
   agendar/remarcar/cancelar, folgas e sugestão do próximo horário livre. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var inicioSemana = segunda(new Date()), dados = null, fila = [], modoBloqueio = false;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function iso(d) { return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); }
  function segunda(d) { var x = new Date(iso(d) + 'T12:00:00-03:00'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x; }
  function hora(t) { return new Date(t).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }); }
  function diaCurto(d) { var x = new Date(d + 'T12:00:00-03:00'); return x.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }); }
  function api(url, metodo, corpo) {
    return fetch('/api/agenda' + url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || 'Não foi possível concluir.'); e.code = j.code; throw e; } return j.data; }); });
  }
  function msg(t, tipo) { $('agMsg').className = 'ag-msg ' + (tipo || ''); $('agMsg').textContent = t || ''; }

  function render() {
    var d = dados, hoje = iso(new Date());
    $('agPeriodo').textContent = diaCurto(d.de) + ' — ' + diaCurto(d.ate);
    var cab = '<tr><th class="ag-tec">Técnico</th>' + d.dias.map(function (x) { return '<th class="' + (x === hoje ? 'hoje' : '') + '">' + esc(diaCurto(x)) + '</th>'; }).join('') + '</tr>';
    var linhas = d.capacidade.map(function (c) {
      return '<tr><td class="ag-tec"><b>' + esc(c.tecnico) + '</b><small>' + String(c.agendado).replace('.', ',') + ' de ' + String(c.capacidade).replace('.', ',') + ' h' + (c.utilizacao != null ? ' · ' + c.utilizacao + '%' : '') + '</small></td>'
        + c.dias.map(function (dia) {
          var blocos = d.blocos.filter(function (b) { return b.tecnico_id === c.tecnico_id && iso(new Date(b.inicio)) === dia.dia; });
          var uso = dia.capacidade ? Math.round((dia.agendado / dia.capacidade) * 100) : (dia.agendado ? 101 : 0);
          return '<td>' + (dia.capacidade || dia.agendado ? '<div class="ag-cap" title="' + String(dia.agendado).replace('.', ',') + ' de ' + String(dia.capacidade).replace('.', ',') + ' h"><span class="' + (uso > 100 ? 'estourou' : uso >= 85 ? 'cheio' : '') + '" style="width:' + Math.min(100, uso) + '%"></span></div>' : '<div class="ag-cap" title="Sem expediente"></div>')
            + blocos.map(function (b) {
              return '<button type="button" class="ag-bloco ' + esc(b.tipo) + ' ' + esc(b.status) + '" data-bloco="' + esc(b.id) + '" title="' + esc((b.cliente || '') + (b.endereco ? ' — ' + b.endereco : '')) + '"><b>' + hora(b.inicio) + '–' + hora(b.fim) + '</b> ' + esc(b.titulo || '') + (b.cliente && String(b.titulo || '').indexOf(b.cliente) < 0 ? '<br>' + esc(b.cliente) : '') + '</button>';
            }).join('') + '</td>';
        }).join('') + '</tr>';
    }).join('');
    $('agGrade').innerHTML = '<table><thead>' + cab + '</thead><tbody>' + (linhas || '<tr><td colspan="8">Nenhum técnico ativo cadastrado.</td></tr>') + '</tbody></table>';
    $('agTecnico').innerHTML = d.tecnicos.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.nome) + '</option>'; }).join('');
  }

  function renderFila() {
    $('agFilaN').textContent = '(' + fila.length + ')';
    $('agFila').innerHTML = fila.length ? fila.map(function (f) {
      var cor = /cr/i.test(f.prioridade || '') ? 'var(--red,#f85149)' : f.prioridade === 'Alta' ? 'var(--orange,#e37400)' : 'var(--text-secondary)';
      return '<li><span class="ag-prio" style="color:' + cor + '">' + esc(f.prioridade || '') + '</span> <b>' + esc(f.numero || '') + '</b> ' + esc(f.titulo || '')
        + '<small>' + esc(f.cliente || '') + (f.endereco ? ' · ' + esc(f.endereco) : '') + '</small>'
        + '<small>' + (f.visita ? 'Visita prevista ' + f.visita.split('-').reverse().join('/') : f.prazo ? 'Prazo SLA ' + new Date(f.prazo).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '') + (f.tecnico ? ' · ' + esc(f.tecnico) : '') + '</small>'
        + '<button class="btn btn-ghost btn-sm" type="button" data-agendar="' + esc(f.id) + '" style="margin-top:6px">Agendar</button></li>';
    }).join('') : '<li>Nenhum chamado esperando agenda. 🎉</li>';
    var sel = $('agChamado'), atual = sel.value;
    sel.innerHTML = '<option value="">— escolha —</option>' + fila.map(function (f) { return '<option value="' + esc(f.id) + '">' + esc((f.numero || '') + ' · ' + (f.cliente || '') + ' · ' + (f.titulo || '')).slice(0, 90) + '</option>'; }).join('');
    if (atual) sel.value = atual;
  }

  function carregar() {
    var de = iso(inicioSemana), ate = iso(new Date(inicioSemana.getTime() + 6 * 86400000));
    return Promise.all([api('/semana?de=' + de + '&ate=' + ate), api('/a-agendar')]).then(function (r) { dados = r[0]; fila = r[1]; render(); renderFila(); })
      .catch(function (e) { $('agGrade').innerHTML = '<p style="padding:14px;color:var(--red)">' + esc(e.message) + '</p>'; });
  }

  function limpar() {
    modoBloqueio = false;
    $('agBloco').value = ''; $('agFormTitulo').textContent = 'Agendar atendimento'; $('agSalvar').textContent = 'Agendar';
    $('agChamado').parentNode.hidden = false; $('agTituloLbl').hidden = true; $('agCancelarBloco').hidden = true; $('agAvisar').parentNode.hidden = false;
    $('agSugestoes').innerHTML = ''; msg('');
  }

  function salvar(forcar) {
    var data = $('agData').value, h = $('agHora').value || '08:00', dur = Number($('agDuracao').value) || 2;
    if (!data) return msg('Escolha o dia.', 'erro');
    var ini = new Date(data + 'T' + h + ':00-03:00'), fim = new Date(ini.getTime() + dur * 3600000);
    var corpo = { tecnico_id: $('agTecnico').value, inicio: ini.toISOString(), fim: fim.toISOString(), avisar_cliente: $('agAvisar').checked, forcar: !!forcar };
    var id = $('agBloco').value, p;
    if (id) p = api('/' + encodeURIComponent(id), 'PATCH', corpo);
    else if (modoBloqueio) { corpo.tipo = 'bloqueio'; corpo.titulo = $('agTitulo').value || 'Indisponível'; corpo.avisar_cliente = false; p = api('', 'POST', corpo); }
    else { if (!$('agChamado').value) return msg('Escolha o chamado.', 'erro'); corpo.chamado_id = $('agChamado').value; p = api('', 'POST', corpo); }
    $('agSalvar').disabled = true;
    p.then(function () { limpar(); msg(id ? 'Compromisso remarcado.' : 'Agendado.', 'ok'); return carregar(); })
      .catch(function (e) {
        if (e.code === 'CONFLITO') { msg(e.message + ' ', 'erro'); var b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-ghost btn-sm'; b.textContent = 'Agendar mesmo assim'; b.addEventListener('click', function () { salvar(true); }); $('agMsg').appendChild(b); }
        else msg(e.message, 'erro');
      })
      .then(function () { $('agSalvar').disabled = false; });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-ag],[data-bloco],[data-agendar],[data-sug]');
    if (!b) return;
    if (b.dataset.agendar) { limpar(); $('agChamado').value = b.dataset.agendar; var f = fila.filter(function (x) { return x.id === b.dataset.agendar; })[0]; if (f && f.tecnico_id) $('agTecnico').value = f.tecnico_id; if (f && f.visita) $('agData').value = f.visita; $('agFormCard').scrollIntoView({ behavior: 'smooth' }); return; }
    if (b.dataset.sug) { var s = JSON.parse(b.dataset.sug); $('agTecnico').value = s.tecnico_id; $('agData').value = iso(new Date(s.inicio)); $('agHora').value = hora(s.inicio); return; }
    if (b.dataset.bloco) {
      var bl = dados.blocos.filter(function (x) { return x.id === b.dataset.bloco; })[0];
      if (!bl) return;
      limpar();
      $('agBloco').value = bl.id; $('agFormTitulo').textContent = 'Remarcar: ' + (bl.titulo || ''); $('agSalvar').textContent = 'Salvar';
      $('agChamado').parentNode.hidden = true; $('agCancelarBloco').hidden = bl.status !== 'agendado';
      $('agTecnico').value = bl.tecnico_id; $('agData').value = iso(new Date(bl.inicio)); $('agHora').value = hora(bl.inicio);
      $('agDuracao').value = Math.round(((new Date(bl.fim) - new Date(bl.inicio)) / 3600000) * 2) / 2;
      msg((bl.cliente ? bl.cliente + ' · ' : '') + ({ agendado: 'Agendado', em_andamento: 'Em andamento (check-in ' + (bl.check_in_em ? hora(bl.check_in_em) : '') + ')', concluido: 'Concluído: ' + String(bl.horas_trabalhadas || 0).replace('.', ',') + ' h' }[bl.status] || bl.status));
      $('agFormCard').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    var a = b.dataset.ag;
    if (a === 'anterior') { inicioSemana = new Date(inicioSemana.getTime() - 7 * 86400000); carregar(); }
    else if (a === 'proxima') { inicioSemana = new Date(inicioSemana.getTime() + 7 * 86400000); carregar(); }
    else if (a === 'hoje') { inicioSemana = segunda(new Date()); carregar(); }
    else if (a === 'limpar') limpar();
    else if (a === 'bloqueio') {
      limpar(); modoBloqueio = true;
      $('agFormTitulo').textContent = 'Folga / bloqueio'; $('agSalvar').textContent = 'Bloquear';
      $('agChamado').parentNode.hidden = true; $('agTituloLbl').hidden = false; $('agAvisar').parentNode.hidden = true; $('agDuracao').value = 8;
      $('agFormCard').scrollIntoView({ behavior: 'smooth' });
    } else if (a === 'cancelarBloco') {
      if (b.dataset.confirmar !== '1') { b.dataset.confirmar = '1'; b.textContent = 'Confirmar cancelamento'; return; }
      api('/' + encodeURIComponent($('agBloco').value), 'PATCH', { status: 'cancelado' }).then(function () { limpar(); msg('Compromisso cancelado.', 'ok'); return carregar(); }).catch(function (e) { msg(e.message, 'erro'); });
    } else if (a === 'sugerir') {
      $('agSugestoes').innerHTML = '<p class="ag-msg">Procurando…</p>';
      api('/sugerir?duracao=' + encodeURIComponent($('agDuracao').value || 2)).then(function (lista) {
        $('agSugestoes').innerHTML = lista.length ? '<p style="font-size:.78rem;color:var(--text-secondary);margin:4px 0">Próximo horário livre:</p>' + lista.slice(0, 5).map(function (s) {
          return '<button type="button" class="btn btn-ghost btn-sm" style="margin:0 6px 6px 0" data-sug="' + esc(JSON.stringify(s)) + '">' + esc(s.tecnico.split(' ')[0]) + ' · ' + new Date(s.inicio).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }) + '</button>';
        }).join('') : '<p class="ag-msg">Nenhum horário livre nos próximos 10 dias.</p>';
      }).catch(function (e) { $('agSugestoes').innerHTML = '<p class="ag-msg erro">' + esc(e.message) + '</p>'; });
    }
  });
  $('agForm').addEventListener('submit', function (ev) { ev.preventDefault(); salvar(false); });
  $('agData').value = iso(new Date());
  carregar();
})();
