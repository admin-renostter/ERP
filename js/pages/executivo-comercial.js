/* Painel executivo, aba Comercial: prospecção (Sellbird), funil (CRM), reuniões, propostas e resultado.
   Usa o mesmo período (De / até / Atualizar) da aba Financeiro. Sem atributos on*="" (CSP). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var carregado = false, funil = '';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function brl(v) { return v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }); }
  function num(v) { return v == null ? '—' : Number(v).toLocaleString('pt-BR'); }
  function pct(v) { return v == null ? null : String(v).replace('.', ',') + '%'; }
  function dias(v) { return v == null ? null : String(v).replace('.', ',') + (Number(v) === 1 ? ' dia' : ' dias'); }
  function dataBR(d) { return d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—'; }
  function sem(txt) { return '<span class="co-sem">' + esc(txt || 'sem dado suficiente') + '</span>'; }
  function kpi(r, v, s, cls) { return '<div class="ex-kpi"><div class="r">' + esc(r) + '</div><div class="v ' + (cls || '') + '">' + v + '</div>' + (s ? '<div class="s">' + esc(s) + '</div>' : '') + '</div>'; }
  function mini(itens) { return '<div class="co-mini">' + itens.map(function (i) { return '<div><div class="r">' + esc(i[0]) + '</div><div class="v">' + i[1] + '</div></div>'; }).join('') + '</div>'; }

  function render(d) {
    $('coPeriodo').textContent = 'Período: ' + dataBR(d.periodo.de) + ' a ' + dataBR(d.periodo.ate) + ' · taxas só com ' + d.amostra_minima + ' casos ou mais';
    $('coAvisos').innerHTML = (d.avisos || []).map(function (a) { return '<div class="ex-aviso">' + esc(a) + '</div>'; }).join('');
    var f = d.funil || {}, pr = d.propostas, r = d.resultado || {}, re = d.reunioes || {}, ps = d.prospeccao || {};

    // seletor de funil
    if (f.funis && f.funis.length) {
      $('coFunil').innerHTML = f.funis.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === f.pipeline_id ? ' selected' : '') + '>' + esc(x.nome) + '</option>'; }).join('');
      $('coFunil').disabled = f.funis.length < 2;
    }

    $('coKpis').innerHTML = [
      kpi('Negócios novos', num(f.novos), f.disponivel ? f.abertos + ' aberto(s) no funil ' + f.funil : 'funil ainda não lido'),
      kpi('Conversão lead → ganho', pct(f.conversao_geral) || '—', f.disponivel ? f.ganhos + ' ganho(s) · ' + f.perdidos + ' perdido(s)' : ''),
      kpi('Dias até fechar (mediana)', f.dias_ate_fechar == null ? '—' : esc(dias(f.dias_ate_fechar)), 'do lead ao negócio ganho'),
      kpi('Propostas aceitas', pr ? brl(pr.valor_aceito) : '—', pr ? pr.aceitas + ' de ' + pr.enviadas + ' enviada(s)' : 'CRM não lido'),
      kpi('Contratos assinados', num(r.assinados), r.do_crm != null ? r.do_crm + ' vindo(s) do CRM' : ''),
      kpi('Receita recorrente nova', brl(r.receita_recorrente_nova), r.ticket_medio_mensal != null ? 'ticket médio ' + brl(r.ticket_medio_mensal) + '/mês' : ''),
    ].join('');

    // 1 · prospecção
    if (!ps.disponivel) $('coProsp').innerHTML = sem(ps.motivo || 'Sem números do Sellbird.');
    else {
      var pausado = /paus/i.test(ps.envio || '');
      $('coProsp').innerHTML = '<p style="margin:0 0 10px"><span class="co-pill ' + (pausado ? 'alerta' : 'ok') + '">' + (pausado ? 'Envios pausados' : 'Envios ligados') + '</span>'
        + ' <span class="co-fonte">atualizado em ' + esc(new Date(ps.atualizado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })) + '</span></p>'
        + mini([['Empresas achadas', num(ps.empresas_novas)], ['E-mails enviados', num(ps.emails_enviados)], ['Respostas', num(ps.respostas)],
          ['Respostas positivas', num(ps.respostas_positivas)], ['Descadastros', num(ps.descadastros)], ['Taxa de resposta', pct(ps.taxa_resposta) || sem()]])
        + '<p class="co-nota">' + num(ps.empresas_total) + ' empresas no cadastro do Sellbird, ' + num(ps.prospects) + ' pessoa(s) de contato.</p>';
    }

    // origem
    if (!f.disponivel) $('coOrigem').innerHTML = sem(f.motivo);
    else if (!f.por_origem.length) $('coOrigem').innerHTML = sem('Nenhum negócio novo no período.');
    else {
      var max = Math.max.apply(null, f.por_origem.map(function (o) { return o.novos; }));
      $('coOrigem').innerHTML = '<div class="ex-rolagem"><table class="ex-tab"><tr><th>Origem</th><th></th><th class="n">Novos</th><th class="n">Ganhos</th><th class="n">Perdidos</th></tr>'
        + f.por_origem.map(function (o) { return '<tr><td>' + esc(o.origem) + '</td><td style="width:40%"><div class="co-barra"><span style="width:' + Math.round(100 * o.novos / max) + '%"></span></div></td><td class="n">' + o.novos + '</td><td class="n">' + o.ganhos + '</td><td class="n">' + o.perdidos + '</td></tr>'; }).join('') + '</table></div>';
    }

    // 2 · etapas
    if (!f.disponivel) { $('coEtapas').innerHTML = '<tr><td>' + sem(f.motivo) + '</td></tr>'; $('coEtapasNota').textContent = ''; }
    else {
      var tempos = {}; (f.tempos || []).forEach(function (t) { tempos[t.stage_id] = t; });
      $('coEtapas').innerHTML = '<tr><th>Etapa</th><th class="n">Entraram</th><th class="n">Passaram</th><th>Conversão para a próxima</th><th class="n">Tempo na etapa</th><th class="n">Parados agora</th></tr>'
        + f.conversao.map(function (c) {
          var t = tempos[c.stage_id] || {};
          var tx = c.taxa == null ? sem(c.entraram ? c.passaram + ' de ' + c.entraram : '—')
            : '<div style="display:flex;gap:8px;align-items:center"><div class="co-barra" style="flex:1"><span style="width:' + c.taxa + '%"></span></div><b>' + esc(pct(c.taxa)) + '</b></div>';
          var tempo = t.dias_medio != null ? esc(dias(t.dias_medio)) + '<div class="co-fonte">' + t.passagens + ' passagem(ns)</div>' : sem(t.passagens ? t.passagens + ' passagem(ns)' : 'sem passagens');
          var parados = t.parados_agora ? t.parados_agora + '<div class="co-fonte">há ' + esc(dias(t.dias_parado_medio)) + ' em média</div>' : '0';
          return '<tr><td>' + esc(c.etapa) + '<div class="co-fonte">→ ' + esc(c.proxima) + '</div></td><td class="n">' + c.entraram + '</td><td class="n">' + c.passaram + '</td><td>' + tx + '</td><td class="n">' + tempo + '</td><td class="n">' + parados + '</td></tr>';
        }).join('');
      $('coEtapasNota').textContent = 'Conversão: negócios criados no período que chegaram a cada etapa e passaram para a seguinte (na última, viraram ganho). '
        + 'Tempo na etapa: média das passagens concluídas no período. O ERP registra as passagens desde ' + (f.historico_desde ? dataBR(new Date(f.historico_desde).toISOString()) : 'agora')
        + ' (' + f.passagens_registradas + ' até aqui); antes disso o CRM só guardava a etapa atual.';
    }

    // perdas
    if (!f.disponivel) $('coPerdas').innerHTML = sem(f.motivo);
    else if (!f.motivos_perda.length) $('coPerdas').innerHTML = sem('Nenhum negócio perdido no período.');
    else $('coPerdas').innerHTML = '<ul class="ex-lista">' + f.motivos_perda.map(function (m) {
      return '<li><span>' + esc(m.motivo) + '<div class="co-fonte">' + esc(m.etapas.map(function (e) { return e.etapa + ' (' + e.quantidade + ')'; }).join(', ')) + '</div></span><span>' + m.quantidade + (m.valor ? ' · ' + brl(m.valor) : '') + '</span></li>';
    }).join('') + '</ul>';

    // 3 · reuniões
    $('coReun').innerHTML = mini([['Reuniões', num(re.feitas)], ['Atas aprovadas', num(re.atas_aprovadas)], ['Aguardando revisão', num(re.aguardando_revisao)],
      ['Ações da Renostter', num(re.acoes)], ['Abertas', num(re.acoes_abertas)], ['Vencidas', '<span class="' + (re.acoes_vencidas ? 'ex-neg' : '') + '">' + num(re.acoes_vencidas) + '</span>']])
      + ((re.por_responsavel || []).length ? '<div class="ex-rolagem"><table class="ex-tab"><tr><th>Responsável</th><th class="n">Ações</th><th class="n">Abertas</th><th class="n">Vencidas</th></tr>'
        + re.por_responsavel.map(function (x) { return '<tr><td>' + esc(x.responsavel) + '</td><td class="n">' + x.acoes + '</td><td class="n">' + x.abertas + '</td><td class="n ' + (x.vencidas ? 'ex-neg' : '') + '">' + x.vencidas + '</td></tr>'; }).join('') + '</table></div>' : sem('Nenhuma ata aprovada no período.'))
      + (re.acoes_sem_situacao ? '<p class="co-nota">' + re.acoes_sem_situacao + ' ação(ões) sem situação lida no CRM contam como abertas.</p>' : '');

    // 4 · propostas
    $('coProp').innerHTML = !pr ? sem('As propostas do CRM não foram lidas.') : mini([['Enviadas', num(pr.enviadas)], ['Valor enviado', brl(pr.valor_enviado)], ['Aceitas', num(pr.aceitas)],
      ['Taxa de aceite', pct(pr.taxa_aceite) || sem(pr.decididas + ' decidida(s)')], ['Recusadas', num(pr.recusadas)], ['Vencidas', num(pr.vencidas)]])
      + '<p class="co-nota">Da reunião à proposta (mediana): ' + (pr.dias_reuniao_ate_proposta != null ? esc(dias(pr.dias_reuniao_ate_proposta)) : 'sem dado suficiente') + ' · ' + pr.com_reuniao + ' proposta(s) com reunião antes.</p>';

    // 5 · resultado
    $('coRes').innerHTML = mini([['Contratos assinados', num(r.assinados)], ['Recorrentes', num(r.recorrentes)], ['Receita recorrente nova', brl(r.receita_recorrente_nova)],
      ['Ticket médio mensal', r.ticket_medio_mensal != null ? brl(r.ticket_medio_mensal) : '—'], ['Serviços únicos', brl(r.valor_unicos)],
      ['Novos inadimplentes', '<span class="' + (r.inadimplentes_novos ? 'ex-neg' : '') + '">' + num(r.inadimplentes_novos) + '</span>']])
      + '<p class="co-nota">Inadimplência dos ' + num(r.clientes_novos) + ' cliente(s) com contrato assinado no período: ' + brl(r.valor_inadimplente_novos) + ' com mais de ' + r.dias_inadimplencia + ' dias de atraso.</p>';
  }

  function carregar() {
    var q = [];
    if ($('exDe').value) q.push('de=' + $('exDe').value);
    if ($('exAte').value) q.push('ate=' + $('exAte').value);
    if (funil) q.push('funil=' + encodeURIComponent(funil));
    $('coKpis').innerHTML = '<div class="ex-kpi"><div class="r">Carregando…</div></div>';
    fetch('/api/executivo/comercial' + (q.length ? '?' + q.join('&') : '')).then(function (r) { return r.json(); })
      .then(function (j) { if (!j.success) throw new Error(j.error || 'Falhou'); carregado = true; render(j.data); })
      .catch(function (e) { $('coKpis').innerHTML = ''; $('coAvisos').innerHTML = '<div class="ex-aviso">Não foi possível carregar o painel comercial: ' + esc(e.message) + '</div>'; });
  }

  function abrirAba(com) {
    $('abaFin').setAttribute('aria-selected', com ? 'false' : 'true');
    $('abaCom').setAttribute('aria-selected', com ? 'true' : 'false');
    $('exAbaFinanceiro').hidden = !!com;
    $('exAbaComercial').hidden = !com;
    try { history.replaceState(null, '', com ? '#comercial' : '#'); } catch (e) { /* sem history */ }
    if (com && !carregado) carregar();
  }
  $('abaFin').addEventListener('click', function () { abrirAba(false); });
  $('abaCom').addEventListener('click', function () { abrirAba(true); });
  [$('abaFin'), $('abaCom')].forEach(function (b) {
    b.addEventListener('keydown', function (ev) { if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') { ev.preventDefault(); var outro = b === $('abaFin') ? $('abaCom') : $('abaFin'); outro.focus(); outro.click(); } });
  });
  $('exAtualizar').addEventListener('click', function () { if (!$('exAbaComercial').hidden) carregar(); else carregado = false; });
  $('coFunil').addEventListener('change', function () { funil = $('coFunil').value; carregar(); });
  if (location.hash === '#comercial') abrirAba(true);
})();
