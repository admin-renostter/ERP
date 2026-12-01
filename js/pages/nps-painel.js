/* Onda 2 - NPS dos chamados (90 dias) em admin/tickets.html, logo abaixo do SLA:
 * NPS = % promotores (9–10) − % detratores (0–6), taxa de resposta, por técnico e comentários recentes. */
(function () {
  'use strict';
  var caixa = null, aberto = false, dados = null;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function corNps(n) { return n == null ? 'var(--text-secondary,#8b949e)' : n >= 50 ? 'var(--green,#2ea043)' : n >= 0 ? 'var(--orange,#e37400)' : 'var(--red,#da3633)'; }
  function corNota(n) { return n >= 9 ? 'var(--green,#2ea043)' : n >= 7 ? 'var(--orange,#e37400)' : 'var(--red,#da3633)'; }
  function cartao(rotulo, valor, sub, cor) {
    return '<div style="flex:1 1 150px;min-width:0;padding:10px 12px;border:1px solid var(--border,#30363d);border-radius:10px">'
      + '<div style="font-size:.72rem;color:var(--text-secondary,#8b949e);text-transform:uppercase;letter-spacing:.04em">' + esc(rotulo) + '</div>'
      + '<div style="font-size:1.35rem;font-weight:700;font-variant-numeric:tabular-nums;color:' + (cor || 'inherit') + '">' + esc(valor) + '</div>'
      + '<div style="font-size:.72rem;color:var(--text-secondary,#8b949e)">' + esc(sub || '') + '</div></div>';
  }

  function render() {
    var d = dados;
    var barra = d.respostas ? '<div style="display:flex;height:8px;border-radius:4px;overflow:hidden;gap:2px;margin:10px 0 2px" aria-hidden="true">'
      + '<span style="flex:' + d.promotores + ';background:var(--green,#2ea043)"></span><span style="flex:' + d.neutros + ';background:var(--orange,#e37400)"></span><span style="flex:' + d.detratores + ';background:var(--red,#da3633)"></span></div>'
      + '<div style="font-size:.72rem;color:var(--text-secondary,#8b949e)">' + d.promotores + ' promotores · ' + d.neutros + ' neutros · ' + d.detratores + ' detratores</div>' : '';
    var h = '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">'
      + '<strong style="font-size:.95rem">NPS dos atendimentos <span style="font-weight:400;color:var(--text-secondary,#8b949e);font-size:.8rem">últimos ' + d.periodo_dias + ' dias · pesquisa enviada ao cliente quando o chamado é encerrado</span></strong>'
      + (d.respostas ? '<button type="button" class="btn btn-ghost btn-sm" data-nps>' + (aberto ? 'Ocultar detalhes' : 'Ver por técnico e comentários') + '</button>' : '') + '</div>'
      + '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">'
      + cartao('NPS', d.nps == null ? '—' : (d.nps > 0 ? '+' : '') + d.nps, d.respostas + ' resposta(s)', corNps(d.nps))
      + cartao('Taxa de resposta', d.taxa_resposta == null ? '—' : d.taxa_resposta + '%', d.convites + ' convite(s) enviados')
      + cartao('Detratores', String(d.detratores), 'nota 0 a 6 · equipe avisada na hora', d.detratores ? 'var(--red,#da3633)' : null)
      + '</div>' + barra;
    if (aberto && d.respostas) {
      h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;margin-top:14px">'
        + '<div><div style="font-size:.75rem;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--text-secondary,#8b949e);margin-bottom:6px">Por técnico</div>'
        + d.por_tecnico.map(function (t) { return '<div style="display:flex;justify-content:space-between;font-size:.85rem;padding:4px 0;border-bottom:1px solid var(--border,#30363d)"><span>' + esc(t.tecnico) + '</span><span style="font-variant-numeric:tabular-nums;color:' + corNps(t.nps) + '">' + (t.nps > 0 ? '+' : '') + t.nps + ' <small style="color:var(--text-secondary,#8b949e)">(' + t.respostas + ')</small></span></div>'; }).join('')
        + '</div><div><div style="font-size:.75rem;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--text-secondary,#8b949e);margin-bottom:6px">Comentários recentes</div>'
        + (d.comentarios.length ? d.comentarios.map(function (c) { return '<div style="font-size:.84rem;padding:6px 0;border-bottom:1px solid var(--border,#30363d)"><b style="color:' + corNota(c.nps) + '">' + c.nps + '</b> “' + esc(c.comentario) + '” <span style="color:var(--text-secondary,#8b949e);font-size:.75rem">— ' + esc(c.cliente || '') + (c.chamado ? ', chamado ' + esc(c.chamado) : '') + '</span></div>'; }).join('') : '<div style="font-size:.84rem;color:var(--text-secondary,#8b949e)">Sem comentários no período.</div>')
        + '</div></div>';
    }
    caixa.innerHTML = h;
  }

  function carregar() {
    fetch('/api/nps/resumo?dias=90').then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.success) return;
      dados = j.data;
      if (!caixa) {
        var ref = document.getElementById('slaChamados') || document.getElementById('ticketKpis');
        if (!ref) return;
        caixa = document.createElement('section');
        caixa.id = 'npsChamados';
        caixa.style.cssText = 'border:1px solid var(--border,#30363d);border-radius:12px;padding:14px 16px;margin-bottom:20px';
        ref.parentNode.insertBefore(caixa, ref.nextSibling);
      }
      render();
    }).catch(function () { /* sem NPS: a tela segue normal */ });
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-nps]');
    if (!b || !caixa || !caixa.contains(b)) return;
    aberto = !aberto; render();
  });
  // espera o painel de SLA para ficar logo abaixo dele
  function iniciar() { setTimeout(carregar, 600); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
