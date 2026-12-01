/* Fase 5b - SLA dos chamados no topo de admin/tickets.html: cumprimento (30 dias), chamados em risco/estourados
 * e por técnico. Prazos do contrato do cliente em horário comercial (seg–sex 8–18, sáb 8–12; Crítica 24h). */
(function () {
  'use strict';
  var caixa = null, dados = null, aberto = false;
  var ESTADO = { no_prazo: ['No prazo', 'var(--green,#2ea043)'], em_risco: ['Em risco', 'var(--orange,#e37400)'], estourado: ['Estourado', 'var(--red,#da3633)'], cumprido: ['Cumprido', 'var(--green,#2ea043)'], pausado: ['Pausado (aguardando peça)', 'var(--text-secondary,#8b949e)'] };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function quando(d) { var x = new Date(d); return isNaN(x) ? '—' : x.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }); }
  function pct(t) { return t && t.pct != null ? t.pct + '%' : '—'; }
  function corPct(t) { return !t || t.pct == null ? '' : t.pct >= 90 ? 'var(--green,#2ea043)' : t.pct >= 75 ? 'var(--orange,#e37400)' : 'var(--red,#da3633)'; }
  function chip(e) { var x = ESTADO[e && e.estado] || null; return x ? '<span style="font-size:.72rem;font-weight:700;color:' + x[1] + '">' + x[0] + '</span>' : ''; }

  function cartao(rotulo, valor, sub, cor) {
    return '<div style="flex:1 1 150px;min-width:0;padding:10px 12px;border:1px solid var(--border,#30363d);border-radius:10px">'
      + '<div style="font-size:.72rem;color:var(--text-secondary,#8b949e);text-transform:uppercase;letter-spacing:.04em">' + esc(rotulo) + '</div>'
      + '<div style="font-size:1.15rem;font-weight:700;font-variant-numeric:tabular-nums;margin-top:2px' + (cor ? ';color:' + cor : '') + '">' + valor + '</div>'
      + (sub ? '<div style="font-size:.74rem;color:var(--text-secondary,#8b949e);margin-top:2px">' + sub + '</div>' : '') + '</div>';
  }

  function render() {
    if (!caixa || !dados) return;
    var d = dados;
    var h = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">'
      + '<strong style="font-size:.95rem">SLA dos chamados · últimos ' + d.periodo_dias + ' dias</strong>'
      + '<button class="btn btn-secondary btn-sm" data-sla="detalhe">' + (aberto ? 'Esconder detalhes' : 'Por técnico e cliente') + '</button></div>'
      + '<div style="display:flex;gap:10px;flex-wrap:wrap">'
      + cartao('Resposta no prazo', pct(d.resposta), d.resposta.medidos + ' medido(s)', corPct(d.resposta))
      + cartao('Solução no prazo', pct(d.solucao), d.solucao.medidos + ' encerrado(s)', corPct(d.solucao))
      + cartao('Abertos com prazo', String(d.abertos), d.chamados + ' no período')
      + cartao('Precisam de atenção', String(d.atencao.length), 'em risco ou estourados', d.atencao.length ? 'var(--orange,#e37400)' : '')
      + '</div>';
    if (d.atencao.length) {
      h += '<div style="overflow-x:auto;margin-top:12px"><table style="width:100%;border-collapse:collapse;font-size:.82rem"><thead><tr>'
        + ['Chamado', 'Cliente', 'Prioridade', 'Técnico', 'Resposta até', 'Solução até'].map(function (t) { return '<th style="text-align:left;padding:6px 8px;border-bottom:1px solid var(--border,#30363d);font-size:.7rem;text-transform:uppercase;color:var(--text-secondary,#8b949e)">' + t + '</th>'; }).join('')
        + '</tr></thead><tbody>' + d.atencao.map(function (x) {
          var td = 'padding:6px 8px;border-bottom:1px solid var(--border,#30363d)';
          return '<tr><td style="' + td + '"><b>' + esc(x.numero) + '</b> ' + esc(String(x.titulo || '').slice(0, 50)) + '</td><td style="' + td + '">' + esc(x.cliente || '—') + '</td><td style="' + td + '">' + esc(x.prioridade) + '</td>'
            + '<td style="' + td + '">' + (x.tecnico ? esc(x.tecnico) : '<span style="color:var(--orange,#e37400)">sem técnico</span>') + '</td>'
            + '<td style="' + td + ';white-space:nowrap">' + (x.resposta ? quando(x.resposta.ate) + ' ' + chip(x.resposta) : '<span style="color:var(--text-secondary,#8b949e)">respondido</span>') + '</td>'
            + '<td style="' + td + ';white-space:nowrap">' + (x.solucao ? quando(x.solucao.ate) + ' ' + chip(x.solucao) : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (aberto) {
      var tabela = function (titulo, lista, campo) {
        return '<div style="flex:1 1 320px;min-width:0"><div style="font-weight:600;font-size:.84rem;margin:12px 0 6px">' + titulo + '</div><table style="width:100%;border-collapse:collapse;font-size:.8rem">'
          + lista.map(function (x) { return '<tr><td style="padding:4px 6px;border-bottom:1px solid var(--border,#30363d)">' + esc(x[campo]) + '</td><td style="padding:4px 6px;border-bottom:1px solid var(--border,#30363d);text-align:right">' + x.chamados + '</td>'
            + '<td style="padding:4px 6px;border-bottom:1px solid var(--border,#30363d);text-align:right;color:' + corPct(x.resposta) + '">resp. ' + pct(x.resposta) + '</td><td style="padding:4px 6px;border-bottom:1px solid var(--border,#30363d);text-align:right;color:' + corPct(x.solucao) + '">sol. ' + pct(x.solucao) + '</td></tr>'; }).join('')
          + '</table></div>';
      };
      h += '<div style="display:flex;gap:16px;flex-wrap:wrap">' + tabela('Por técnico', d.por_tecnico, 'tecnico') + tabela('Por cliente', d.por_cliente, 'cliente') + '</div>';
    }
    h += '<div style="font-size:.72rem;color:var(--text-secondary,#8b949e);margin-top:8px">' + esc(d.regra) + ' Prazos do contrato ativo do cliente; sem contrato, ' + (d.sem_contrato ? d.sem_contrato.resposta + 'h para responder e ' + d.sem_contrato.solucao + 'h para resolver, já com prazo extra de ' + d.sem_contrato.tolerancia.resposta + 'h/' + d.sem_contrato.tolerancia.solucao + 'h para imprevistos' : '24h para responder e 72h para resolver') + '. Visitas preventivas não entram.</div>';
    caixa.innerHTML = h;
  }

  function carregar() {
    fetch('/api/sla/resumo?dias=30').then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.success) return;
      dados = j.data;
      if (!caixa) {
        var alvo = document.getElementById('ticketKpis');
        if (!alvo) return;
        caixa = document.createElement('section');
        caixa.id = 'slaChamados';
        caixa.style.cssText = 'border:1px solid var(--border,#30363d);border-radius:12px;padding:14px 16px;margin-bottom:20px';
        alvo.parentNode.insertBefore(caixa, alvo.nextSibling);
      }
      render();
    }).catch(function () { /* sem SLA: a tela segue normal */ });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-sla]');
    if (!b || !caixa || !caixa.contains(b)) return;
    aberto = !aberto; render();
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', carregar); else carregar();
  setInterval(carregar, 5 * 60 * 1000);
})();
