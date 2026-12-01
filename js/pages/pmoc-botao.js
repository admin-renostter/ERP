/* Onda 2 - no detalhe do chamado (admin e técnico): botão "Checklist PMOC" quando o chamado é de visita
   preventiva do contrato (número PV-...). Abre tech/pmoc-visita.html?chamado=<id>. */
(function () {
  'use strict';
  function chamadoAtual() {
    var num = document.getElementById('detailNum');
    if (!num || typeof db === 'undefined') return null;
    var n = String(num.textContent || '').split(/\s[—–-]\s|\s·\s/)[0].trim();
    if (!/^PV-/.test(n)) return null;
    var t = db.get('tickets').filter(function (x) { return x.num === n; })[0];
    return t || null;
  }
  function atualizar() {
    var num = document.getElementById('detailNum');
    if (!num) return;
    var b = document.getElementById('btnChecklistPmoc');
    var t = chamadoAtual();
    if (!t) { if (b) b.remove(); return; }
    var base = /\/tech\//.test(location.pathname) ? '' : '../tech/';
    var href = base + 'pmoc-visita.html?chamado=' + encodeURIComponent(t.id);
    if (!b) {
      b = document.createElement('a');
      b.id = 'btnChecklistPmoc';
      b.className = 'btn btn-primary btn-sm';
      b.style.cssText = 'margin-left:10px;vertical-align:middle';
      b.textContent = '📋 Checklist PMOC';
      num.parentNode.insertBefore(b, num.nextSibling);
    }
    b.href = href;
  }
  function iniciar() {
    var num = document.getElementById('detailNum');
    if (!num || !window.MutationObserver) return;
    new MutationObserver(atualizar).observe(num, { childList: true, characterData: true, subtree: true });
    atualizar();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
