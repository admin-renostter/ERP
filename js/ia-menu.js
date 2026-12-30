/* IA-4 - coloca "Pergunte ao ERP" no menu lateral das telas do admin (o menu é HTML repetido em cada página). */
(function () {
  'use strict';
  function colocar() {
    var nav = document.querySelector('.sidebar-nav');
    if (!nav || nav.querySelector('a[href="pergunte.html"]')) return;
    var s = null;
    try { s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { s = null; }
    // gestão e financeiro no admin/; o técnico no app dele (tech/pergunte.html, só os dados dele)
    var tecnico = /\/tech\//.test(location.pathname);
    if (!s || (tecnico ? ['tech', 'tecnico'] : ['admin', 'superadmin', 'financeiro']).indexOf(s.role) < 0) return;
    var a = document.createElement('a');
    a.className = 'nav-item' + (/pergunte\.html$/.test(location.pathname) ? ' active' : '');
    a.href = 'pergunte.html';
    a.title = tecnico ? 'Pergunte sobre o seu dia, os seus chamados e os clientes que você atende' : 'Pergunte sobre contratos, cobranças, contas e chamados';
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

/* Onda 3 - "Painel executivo" (gestão) e "Agenda" (equipe; no técnico abre a própria agenda). */
(function () {
  'use strict';
  function item(href, texto, svg, ativo) {
    var a = document.createElement('a');
    a.className = 'nav-item' + (ativo ? ' active' : '');
    a.href = href;
    a.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' + svg + '</svg><span>' + texto + '</span>';
    return a;
  }
  function colocar() {
    var nav = document.querySelector('.sidebar-nav');
    if (!nav) return;
    var s = null;
    try { s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { s = null; }
    if (!s || s.role === 'cliente') return;
    var tecnico = /\/tech\//.test(location.pathname);
    var depois = nav.querySelector('a[href="pergunte.html"]') || nav.querySelector('a[href="dashboard.html"]');
    var poe = function (a) { if (depois && depois.nextSibling) nav.insertBefore(a, depois.nextSibling); else nav.appendChild(a); depois = a; };
    if (!tecnico && ['admin', 'superadmin', 'financeiro'].indexOf(s.role) >= 0 && !nav.querySelector('a[href="executivo.html"]')) {
      poe(item('executivo.html', 'Painel executivo', '<line x1="4" y1="20" x2="4" y2="10"/><line x1="10" y1="20" x2="10" y2="4"/><line x1="16" y1="20" x2="16" y2="13"/><line x1="22" y1="20" x2="2" y2="20"/>', /executivo\.html$/.test(location.pathname)));
    }
    // Configurações do sistema (custo/hora, agenda, alertas, WhatsApp): só Super Admin
    if (!tecnico && s.role === 'superadmin' && !nav.querySelector('a[href="sistema.html"]')) {
      var fim = depois;
      nav.appendChild(item('sistema.html', 'Configurações do sistema', '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>', /sistema\.html$/.test(location.pathname)));
      depois = fim;
    }
    // Saúde do sistema (integrações, rotinas e backups): Admin e Super Admin
    if (!tecnico && (s.role === 'superadmin' || s.role === 'admin') && !nav.querySelector('a[href="saude.html"]')) {
      var fimSaude = depois;
      nav.appendChild(item('saude.html', 'Saúde do sistema', '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>', /saude\.html$/.test(location.pathname)));
      depois = fimSaude;
    }
    if (!nav.querySelector('a[href="agenda.html"]')) {
      poe(item('agenda.html', tecnico ? 'Minha agenda' : 'Agenda dos técnicos', '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>', /agenda\.html$/.test(location.pathname)));
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', colocar); else colocar();
})();

/* Comercial integrado - seção "CRM comercial" no menu (só gestão): "Funil" (abre o CRM), "Reuniões comerciais"
   (gravação, ata pela IA e tarefas no CRM) e, desde a fase C, "Ficha do cliente". Seção própria, antes de "Operacional". */
(function () {
  'use strict';
  var SVG_MIC = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
    + '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1"/><line x1="12" y1="18" x2="12" y2="22"/></svg>';
  function colocar() {
    var nav = document.querySelector('.sidebar-nav');
    if (!nav || /\/tech\//.test(location.pathname) || nav.querySelector('[data-secao-comercial]')) return;
    var s = null;
    try { s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { s = null; }
    if (!s || ['admin', 'superadmin'].indexOf(s.role) < 0) return;
    var crm = nav.querySelector('a[href*="crm.renostter.com"]');
    var reu = nav.querySelector('a[href="reunioes.html"]');
    if (!reu) {
      reu = document.createElement('a');
      reu.className = 'nav-item' + (/reunioes\.html$/.test(location.pathname) ? ' active' : '');
      reu.href = 'reunioes.html';
      reu.title = 'Gravar reunião comercial, revisar a ata e mandar as tarefas para o CRM';
      reu.innerHTML = SVG_MIC + '<span>Reuniões comerciais</span>';
    }
    if (crm) {
      var rot = crm.querySelector('span');
      if (rot) rot.textContent = 'Funil';
      crm.title = 'Leads e negócios no CRM (abre em outra aba)';
    }
    var label = document.createElement('div');
    label.className = 'nav-section-label';
    label.setAttribute('data-secao-comercial', '1');
    label.textContent = 'CRM comercial';
    // a seção entra antes da primeira seção que vem depois do link do CRM (ou de Principal); sem seção depois, no fim
    var ref = crm || nav.querySelector('a[href="dashboard.html"]');
    var depois = ref ? ref.nextElementSibling : null;
    while (depois && !depois.classList.contains('nav-section-label')) depois = depois.nextElementSibling;
    var ficha = nav.querySelector('a[href="cliente.html"]');
    if (!ficha) {
      ficha = document.createElement('a');
      ficha.className = 'nav-item' + (/cliente\.html$/.test(location.pathname) ? ' active' : '');
      ficha.href = 'cliente.html';
      ficha.title = 'Tudo o que aconteceu com o cliente, do primeiro contato no CRM ao pós-venda';
      ficha.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
        + '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/></svg><span>Ficha do cliente</span>';
    }
    var itens = [label];
    if (crm) itens.push(crm);
    itens.push(reu, ficha);
    itens.forEach(function (n) { if (depois) nav.insertBefore(n, depois); else nav.appendChild(n); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', colocar); else colocar();
})();

/* Assinatura eletrônica própria: link "Documentos para assinar" para a gestão e carga do aviso pós-login (js/assinatura-aviso.js),
   que abre o pop-up de assinatura e põe o selo de pendências no menu de toda a equipe, inclusive técnicos. */
(function () {
  'use strict';
  function colocar() {
    var nav = document.querySelector('.sidebar-nav');
    var s = null;
    try { s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { s = null; }
    if (!nav || !s || s.role === 'cliente') return;
    if (['admin', 'superadmin', 'financeiro'].indexOf(s.role) >= 0 && !/\/tech\//.test(location.pathname) && !nav.querySelector('a[href="documentos.html"]')) {
      var a = document.createElement('a');
      a.className = 'nav-item' + (/documentos\.html$/.test(location.pathname) ? ' active' : '');
      a.href = 'documentos.html';
      a.title = 'Leia e assine documentos dentro do ERP';
      a.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
        + '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M8 17c1.5-2 2.5 1 4-1s2 0 4-1"/></svg><span>Documentos para assinar</span>';
      nav.appendChild(a);
    }
    var este = document.querySelector('script[src*="ia-menu.js"]');
    var el = document.createElement('script');
    el.src = (este ? este.src.replace(/ia-menu\.js.*$/, '') : '../js/') + 'assinatura-aviso.js?v=20261230';
    document.head.appendChild(el);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', colocar); else colocar();
})();

/* Modo campo - atalho no menu do app do técnico (chamados que funcionam sem sinal). */
(function () {
  'use strict';
  function colocar() {
    var nav = document.querySelector('.sidebar-nav');
    if (!nav || !/\/tech\//.test(location.pathname) || nav.querySelector('a[href="campo.html"]')) return;
    var s = null;
    try { s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { s = null; }
    if (!s || ['tech', 'tecnico'].indexOf(s.role) < 0) return;
    var a = document.createElement('a');
    a.className = 'nav-item' + (/campo\.html$/.test(location.pathname) ? ' active' : '');
    a.href = 'campo.html';
    a.title = 'Seus chamados, mesmo sem sinal: status, comentário e foto';
    a.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
      + '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>'
      + '<span>Modo campo</span>';
    var ag = nav.querySelector('a[href="agenda.html"]');
    if (ag && ag.nextSibling) nav.insertBefore(a, ag.nextSibling); else nav.appendChild(a);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', colocar); else colocar();
})();
