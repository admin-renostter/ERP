/* Onda 3 - painel executivo: KPIs, receita × despesas × MRR por mês, margem por contrato e cliente,
   churn, contratos vencendo e situação das mensagens (WhatsApp/e-mail). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var grafico = null;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function brl(v) { return v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }); }
  function pct(v) { return v == null ? '—' : String(v).replace('.', ',') + '%'; }
  function dataBR(d) { return d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—'; }
  function mesBR(m) { var n = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']; return n[Number(m.slice(5, 7)) - 1] + '/' + m.slice(2, 4); }
  function api(url) { return fetch(url).then(function (r) { return r.json(); }).then(function (j) { if (!j.success) throw new Error(j.error || 'Falhou'); return j.data; }); }

  function kpi(r, v, s, cls) { return '<div class="ex-kpi"><div class="r">' + esc(r) + '</div><div class="v ' + (cls || '') + '">' + esc(v) + '</div>' + (s ? '<div class="s">' + esc(s) + '</div>' : '') + '</div>'; }

  function render(d) {
    var k = d.kpis;
    $('exPeriodo').textContent = 'Período: ' + dataBR(d.periodo.de) + ' a ' + dataBR(d.periodo.ate);
    $('exKpis').innerHTML = [
      kpi('Resultado do mês', brl(k.resultado_mes), 'receita ' + brl(k.receita_mes) + ' · despesas ' + brl(k.despesas_mes), k.resultado_mes < 0 ? 'ex-neg' : 'ex-pos'),
      kpi('Receita recorrente (MRR)', brl(k.mrr), k.contratos_ativos + ' contrato(s) ativo(s) · ticket ' + brl(k.ticket_medio)),
      kpi('Churn médio (3 meses)', pct(k.churn_medio_3m), '% do MRR que saiu por mês', k.churn_medio_3m > 3 ? 'ex-neg' : ''),
      kpi('Margem dos contratos', pct(k.margem_contratos), 'receita paga − peças, horas e despesas', k.margem_contratos != null && k.margem_contratos < 20 ? 'ex-neg' : ''),
      kpi('Inadimplência', brl(k.inadimplencia.valor), k.inadimplencia.contas + ' conta(s) · ' + k.inadimplencia.clientes + ' cliente(s)', k.inadimplencia.valor > 0 ? 'ex-neg' : ''),
      kpi('A receber (30 dias)', brl(k.a_receber_30d), 'contas em aberto que vencem'),
      kpi('NPS (90 dias)', k.nps == null ? '—' : (k.nps > 0 ? '+' : '') + k.nps, k.nps_respostas + ' resposta(s)', k.nps != null && k.nps < 0 ? 'ex-neg' : ''),
      kpi('SLA de solução (30 dias)', pct(k.sla_solucao_pct), 'chamados resolvidos no prazo'),
      kpi('Horas técnicas (30 dias)', String(k.horas_tecnicas_30d).replace('.', ',') + ' h', k.atendimentos_30d + ' atendimento(s) com check-in/out'),
    ].join('');

    var avisos = [];
    if (!d.margens.custo_hora_configurado) avisos.push('A margem ainda não conta a mão de obra: cadastre o salário dos técnicos no RH (ficha ligada ao usuário) ou um custo por hora padrão em Configurações do sistema.');
    if (!k.horas_tecnicas_30d) avisos.push('Sem horas técnicas registradas: use a Agenda com check-in e check-out para a margem refletir o tempo real em campo.');
    $('exAvisos').innerHTML = avisos.map(function (a) { return '<div class="ex-aviso">' + esc(a) + '</div>'; }).join('');

    var s = d.serie;
    if (window.Chart) {
      if (grafico) grafico.destroy();
      var cor = getComputedStyle(document.body).getPropertyValue('--text-secondary') || '#8b949e';
      grafico = new Chart($('exGrafico'), {
        data: {
          labels: s.map(function (x) { return mesBR(x.mes); }),
          datasets: [
            { type: 'bar', label: 'Receita', data: s.map(function (x) { return x.receita; }), backgroundColor: '#2ea043', borderRadius: 4, order: 2 },
            { type: 'bar', label: 'Despesas', data: s.map(function (x) { return x.despesas; }), backgroundColor: '#e37400', borderRadius: 4, order: 2 },
            { type: 'line', label: 'MRR', data: s.map(function (x) { return x.mrr; }), borderColor: '#58a6ff', backgroundColor: '#58a6ff', borderWidth: 2, pointRadius: 3, tension: .25, order: 1 },
          ],
        },
        options: {
          responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          plugins: { legend: { labels: { color: cor, boxWidth: 12 } }, tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + brl(c.parsed.y); } } } },
          scales: { x: { ticks: { color: cor }, grid: { display: false } }, y: { ticks: { color: cor, callback: function (v) { return brl(v); } }, grid: { color: 'rgba(139,148,158,.15)' } } },
        },
      });
    }

    $('exVencendo').innerHTML = d.vencendo.length ? d.vencendo.map(function (v) {
      return '<li><span><a href="contrato.html?id=' + encodeURIComponent(v.id) + '" style="color:var(--primary,#38bdf8)">' + esc(v.cliente || v.id) + '</a><br><small style="color:var(--text-secondary)">' + esc(v.titulo || '') + (v.renova_sozinho ? ' · renova sozinho' : ' · precisa renovar') + '</small></span><span style="text-align:right">' + dataBR(v.data_fim) + '<br><small>' + brl(v.valor_mensal) + '/mês</small></span></li>';
    }).join('') : '<li style="border:0;color:var(--text-secondary)">Nenhum contrato vence nos próximos 60 dias.</li>';

    var ct = d.margens.piores_contratos;
    $('exContratos').innerHTML = '<thead><tr><th>Contrato</th><th class="n">Receita</th><th class="n">Peças</th><th class="n">Horas</th><th class="n">Despesas</th><th class="n">Margem</th></tr></thead><tbody>'
      + (ct.length ? ct.map(function (c) {
        return '<tr><td><a href="contrato.html?id=' + encodeURIComponent(c.contrato_id) + '" style="color:var(--primary,#38bdf8)">' + esc(c.contrato_id) + '</a><br><small style="color:var(--text-secondary)">' + esc(c.cliente || '') + '</small></td>'
          + '<td class="n">' + brl(c.receita) + '</td><td class="n">' + brl(c.pecas) + '</td><td class="n">' + String(c.horas).replace('.', ',') + ' h<br><small>' + brl(c.mao_obra) + '</small></td><td class="n">' + brl(c.despesas) + '</td>'
          + '<td class="n ' + (c.margem < 0 ? 'ex-neg' : 'ex-pos') + '">' + brl(c.margem) + '<br><small>' + pct(c.margem_pct) + '</small></td></tr>';
      }).join('') : '<tr><td colspan="6" style="color:var(--text-secondary)">Sem receita nem custos no período.</td></tr>') + '</tbody>';
    $('exPremissa').textContent = 'Receita = contas a receber pagas do contrato. Custos = peças dos chamados (estoque × custo), horas de check-in/out × custo-hora e despesas lançadas no contrato.';

    var cl = d.margens.melhores_clientes;
    $('exClientes').innerHTML = cl.length ? cl.map(function (c) {
      return '<li><span>' + esc(c.cliente) + '<br><small style="color:var(--text-secondary)">' + c.chamados + ' chamado(s)</small></span><span style="text-align:right" class="' + (c.margem < 0 ? 'ex-neg' : '') + '">' + brl(c.margem) + '<br><small>' + pct(c.margem_pct) + '</small></span></li>';
    }).join('') : '<li style="border:0;color:var(--text-secondary)">Sem dados no período.</li>';

    $('exChurn').innerHTML = '<thead><tr><th>Mês</th><th class="n">MRR no fim</th><th class="n">Contratos que saíram</th><th class="n">MRR perdido</th><th class="n">Churn</th></tr></thead><tbody>'
      + s.slice().reverse().map(function (x) {
        return '<tr><td>' + mesBR(x.mes) + '</td><td class="n">' + brl(x.mrr) + '</td><td class="n">' + x.churn_contratos + '</td><td class="n">' + brl(x.churn_valor) + '</td><td class="n ' + (x.churn_pct > 3 ? 'ex-neg' : '') + '">' + pct(x.churn_pct) + '</td></tr>';
      }).join('') + '</tbody>';
  }

  function mensagens() {
    api('/api/executivo/mensagens').then(function (m) {
      var tot = {};
      m.mes.forEach(function (x) { tot[x.canal] = tot[x.canal] || {}; tot[x.canal][x.status] = x.n; });
      var linha = function (canal, rot) { var t = tot[canal] || {}; var n = Object.keys(t).reduce(function (s, k) { return s + t[k]; }, 0); return rot + ': ' + n + ' no mês' + (t.erro ? ' (' + t.erro + ' com erro)' : '') + (t.lido ? ', ' + t.lido + ' lida(s)' : ''); };
      $('exMensagens').innerHTML = '<p style="margin:0 0 6px">' + (m.whatsapp_ativo ? '✅ WhatsApp oficial ligado.' : '⚠️ WhatsApp desligado: configure WHATSAPP_ATIVO, WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID (API oficial da Meta).') + '</p>'
        + '<p style="margin:0 0 6px;font-size:.85rem;color:var(--text-secondary)">' + esc(linha('email', 'E-mails')) + ' · ' + esc(linha('whatsapp', 'WhatsApp')) + ' · ' + m.clientes_autorizados + ' de ' + m.clientes + ' clientes autorizaram WhatsApp.</p>'
        + '<details><summary style="cursor:pointer;font-size:.85rem">Modelos a aprovar no WhatsApp Manager</summary><ul style="font-size:.82rem;margin:8px 0 0 18px">'
        + Object.keys(m.modelos).map(function (k) { var x = m.modelos[k]; return '<li><code>' + esc(x.template) + '</code> — parâmetros: ' + x.parametros.map(function (p, i) { return '{{' + (i + 1) + '}} ' + esc(p); }).join(', ') + '</li>'; }).join('') + '</ul></details>';
    }).catch(function () { $('exMensagens').textContent = 'Não foi possível carregar.'; });
  }

  function carregar() {
    var q = [];
    if ($('exDe').value) q.push('de=' + $('exDe').value);
    if ($('exAte').value) q.push('ate=' + $('exAte').value);
    $('exKpis').style.opacity = '.5';
    api('/api/executivo/painel' + (q.length ? '?' + q.join('&') : '')).then(function (d) { $('exKpis').style.opacity = ''; render(d); })
      .catch(function (e) { $('exKpis').style.opacity = ''; $('exKpis').innerHTML = '<div class="ex-aviso">' + esc(e.message) + '</div>'; });
  }
  $('exAtualizar').addEventListener('click', carregar);
  carregar();
  mensagens();
})();
