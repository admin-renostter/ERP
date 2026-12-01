/* IA-4 - coloca "Pergunte ao ERP" no menu lateral das telas do admin (o menu é HTML repetido em cada página). */
(function () {
  'use strict';
  function colocar() {
    var nav = document.querySelector('.sidebar-nav');
    if (!nav || nav.querySelector('a[href="pergunte.html"]')) return;
    var s = null;
    try { s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { s = null; }
    if (!s || ['admin', 'superadmin', 'financeiro'].indexOf(s.role) < 0) return;
    var a = document.createElement('a');
    a.className = 'nav-item';
    a.href = 'pergunte.html';
    a.title = 'Pergunte sobre contratos, cobranças, contas e chamados';
    a.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
      + '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6"/><line x1="12" y1="15.5" x2="12" y2="15.6"/></svg>'
      + '<span>Pergunte ao ERP</span>';
    var dash = nav.querySelector('a[href="dashboard.html"]');
    if (dash && dash.nextSibling) nav.insertBefore(a, dash.nextSibling); else nav.appendChild(a);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', colocar); else colocar();
})();

/* Onda 1 - "Segurança da conta" (verificação em duas etapas) no menu de toda a equipe. */
(function () {
  'use strict';
  function colocar() {
    var nav = document.querySelector('.sidebar-nav');
    if (!nav || nav.querySelector('a[href="seguranca.html"]')) return;
    var s = null;
    try { s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { s = null; }
    if (!s || s.role === 'cliente') return;
    var a = document.createElement('a');
    a.className = 'nav-item' + (/seguranca\.html$/.test(location.pathname) ? ' active' : '');
    a.href = 'seguranca.html';
    a.title = 'Verificação em duas etapas';
    a.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
      + '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>'
      + '<span>Segurança da conta</span>';
    nav.appendChild(a);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', colocar); else colocar();
})();
