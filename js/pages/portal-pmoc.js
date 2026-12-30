/* Onda 2 - Portal do Cliente: relatórios PMOC das visitas e ART do contrato.
 * Usa api(), escapeHtml(), fmtDate(), showNotification() e authToken de portal__index.js. Sem on*="" (CSP). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  function abrir(id) {
    var aba = window.open('', '_blank');
    // o portal tem token proprio: nao usa a sessao do escritorio
    Http.baixar('/api/portal/contracts/pmoc-documentos/' + encodeURIComponent(id) + '/pdf', { semSessao: true, cabecalhos: { Authorization: 'Bearer ' + authToken } })
      .then(function (r) { return r.blob; })
      .then(function (b) { var u = URL.createObjectURL(b); if (aba) aba.location.href = u; else window.open(u, '_blank'); })
      .catch(function (e) { if (aba) aba.close(); showNotification('Não foi possível abrir o documento: ' + e.message, 'error'); });
  }

  function carregar() {
    if (typeof api !== 'function' || typeof authToken === 'undefined' || !authToken) return;
    api('/contracts/pmoc-documentos').then(function (r) {
      var lista = r.data || [];
      var el = $('pmocPortal');
      if (!el) {
        var ref = $('visitasPortal') || $('secaoAlteracoes');
        if (!ref) return;
        el = document.createElement('div'); el.className = 'section'; el.id = 'pmocPortal';
        ref.parentNode.insertBefore(el, ref.nextSibling);
      }
      if (!lista.length) { el.hidden = true; return; }
      el.hidden = false;
      el.innerHTML = '<h2>Relatórios de manutenção e ART</h2>' + lista.map(function (c) {
        var r = c.responsavel;
        var rel = c.documentos.filter(function (d) { return d.tipo === 'relatorio_pmoc'; });
        var art = c.documentos.filter(function (d) { return d.tipo === 'art'; })[0];
        return '<div style="margin-bottom:14px"><p style="margin:0 0 6px"><strong>Contrato ' + escapeHtml(c.contrato_id) + '</strong>' + (c.titulo ? ' · ' + escapeHtml(c.titulo) : '') + '</p>'
          + (r ? '<p style="margin:0 0 8px;font-size:.88rem;color:var(--text-secondary)">Responsável técnico: ' + escapeHtml(r.nome) + (r.registro ? ' (' + escapeHtml(r.registro) + ')' : '') + ' · ART ' + escapeHtml(r.art || '—') + (r.art_validade ? ' válida até ' + fmtDate(r.art_validade) : '') + '</p>' : '')
          + '<div class="acoes-ct" style="flex-wrap:wrap">'
          + (art ? '<button class="btn btn-sm btn-secondary" data-pmoc="' + escapeHtml(art.id) + '">ART (PDF)</button>' : '')
          + rel.slice(0, 12).map(function (d) { return '<button class="btn btn-sm btn-secondary" data-pmoc="' + escapeHtml(d.id) + '">Relatório ' + (d.visita ? fmtDate(d.visita) : fmtDate(d.gerado_em)) + '</button>'; }).join('')
          + '</div></div>';
      }).join('');
    }).catch(function () { /* sem documentos: segue */ });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-pmoc]');
    if (b) abrir(b.dataset.pmoc);
  });
  var tentativas = 0;
  (function esperar() {
    if ((typeof authToken !== 'undefined' && authToken && document.getElementById('secaoAlteracoes')) || tentativas++ > 60) setTimeout(carregar, 800); else setTimeout(esperar, 250);
  })();
})();
