/* Padrão visual do CRM no ERP: tema claro/escuro (padrão escuro) e seções do menu que abrem e fecham.
   Carregado no <head> de todas as telas, antes do CSS pintar, para não piscar o tema errado. */
(function () {
  'use strict';
  var CHAVE_TEMA = 'erp_tema';
  var CHAVE_MENU = 'erp_menu_fechado';
  var raiz = document.documentElement;

  function ler(chave) { try { return localStorage.getItem(chave); } catch (e) { return null; } }
  function gravar(chave, valor) { try { localStorage.setItem(chave, valor); } catch (e) { /* navegador sem armazenamento */ } }

  function temaAtual() { return raiz.getAttribute('data-theme') === 'light' ? 'light' : 'dark'; }
  function aplicarTema(tema) {
    raiz.setAttribute('data-theme', tema === 'light' ? 'light' : 'dark');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', tema === 'light' ? '#F6F8FA' : '#0D1117');
    atualizarBotao();
  }
  aplicarTema(ler(CHAVE_TEMA) === 'light' ? 'light' : 'dark');

  /* ─── Botão da lua / sol ─── */
  var LUA = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  var SOL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var botao = null;

  function atualizarBotao() {
    if (!botao) return;
    var escuro = temaAtual() === 'dark';
    botao.innerHTML = escuro ? LUA : SOL;
    var texto = escuro ? 'Mudar para o tema claro' : 'Mudar para o tema escuro';
    botao.setAttribute('aria-label', texto);
    botao.title = texto;
  }

  function colocarBotao() {
    if (document.querySelector('.tema-toggle')) return;
    botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'tema-toggle';
    botao.addEventListener('click', function () {
      var novo = temaAtual() === 'dark' ? 'light' : 'dark';
      gravar(CHAVE_TEMA, novo);
      aplicarTema(novo);
    });
    var lugar = document.querySelector('.topbar-right') || document.querySelector('.topbar-actions');
    if (lugar) {
      lugar.insertBefore(botao, lugar.firstChild);
    } else {
      botao.classList.add('tema-toggle-flutuante');
      document.body.appendChild(botao);
    }
    atualizarBotao();
  }

  /* ─── Seções do menu lateral que abrem e fecham (como no CRM) ─── */
  var SETA = '<svg class="nav-section-seta" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

  function fechadas() {
    try { var v = JSON.parse(ler(CHAVE_MENU) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function nomeDa(label) { return (label.getAttribute('data-secao') || label.textContent || '').trim(); }

  function itensDa(label) {
    var itens = [];
    var el = label.nextElementSibling;
    while (el && !el.classList.contains('nav-section-label')) { itens.push(el); el = el.nextElementSibling; }
    return itens;
  }

  /* ─── Itens do menu por perfil ───
     Financeiro e Cobranças: Admin, Super Admin e Financeiro. CRM comercial e Dashboard PM: só Admin e Super Admin.
     (O menu é HTML repetido em cada tela; aqui some para quem não pode. Quem barra de verdade é o servidor.) */
  var SO_PARA = [
    { casa: function (a) { return /(^|\/)financeiro\.html(\?|#|$)/.test(a.getAttribute('href') || ''); }, papeis: ['admin', 'superadmin', 'financeiro'] },
    { casa: function (a) { return /(^|\/)cobrancas\.html(\?|#|$)/.test(a.getAttribute('href') || ''); }, papeis: ['admin', 'superadmin', 'financeiro'] },
    { casa: function (a) { return /crm\.renostter\.com/.test(a.getAttribute('href') || ''); }, papeis: ['admin', 'superadmin'] },
    // Dashboard PM (projetos): só a gestão — a tela já barra os outros perfis
    { casa: function (a) { return /(^|\/)projects\.html(\?|#|$)/.test(a.getAttribute('href') || ''); }, papeis: ['admin', 'superadmin'] },
  ];
  function papelAtual() {
    try { var s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); return s && s.role ? s.role : null; } catch (e) { return null; }
  }
  function filtrarPorPerfil(nav) {
    var papel = papelAtual();
    if (!papel) return;
    nav.querySelectorAll('a.nav-item').forEach(function (a) {
      for (var i = 0; i < SO_PARA.length; i++) if (SO_PARA[i].casa(a) && SO_PARA[i].papeis.indexOf(papel) < 0) { a.remove(); return; }
    });
    // seção que ficou sem itens some junto
    nav.querySelectorAll(':scope > .nav-section-label').forEach(function (label) {
      var el = label.nextElementSibling, tem = false;
      while (el && !el.classList.contains('nav-section-label')) { if (el.matches('a, .nav-item')) { tem = true; break; } el = el.nextElementSibling; }
      if (!tem) label.remove();
    });
  }

  function aplicarMenu(nav) {
    filtrarPorPerfil(nav);
    var lista = fechadas();
    nav.querySelectorAll(':scope > .nav-section-label').forEach(function (label) {
      if (!label.hasAttribute('data-secao')) {
        label.setAttribute('data-secao', label.textContent.trim());
        label.setAttribute('role', 'button');
        label.setAttribute('tabindex', '0');
        label.insertAdjacentHTML('beforeend', SETA);
        label.addEventListener('click', function () { alternar(nav, label); });
        label.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); alternar(nav, label); }
        });
      }
      var itens = itensDa(label);
      var temAtivo = itens.some(function (i) { return i.classList.contains('active'); });
      var fechada = lista.indexOf(nomeDa(label)) >= 0 && !temAtivo;
      label.classList.toggle('fechada', fechada);
      label.setAttribute('aria-expanded', fechada ? 'false' : 'true');
      itens.forEach(function (i) { i.classList.toggle('nav-oculto', fechada); });
    });
  }

  function alternar(nav, label) {
    var lista = fechadas();
    var nome = nomeDa(label);
    var pos = lista.indexOf(nome);
    if (pos >= 0) lista.splice(pos, 1); else lista.push(nome);
    gravar(CHAVE_MENU, JSON.stringify(lista));
    aplicarMenu(nav);
  }

  function prepararMenu() {
    var nav = document.querySelector('.sidebar-nav');
    if (!nav) return;
    aplicarMenu(nav);
    // Outros scripts (ia-menu.js e as telas) colocam itens depois; reaplica quando o menu muda.
    var agendado = false;
    new MutationObserver(function () {
      if (agendado) return;
      agendado = true;
      setTimeout(function () { agendado = false; aplicarMenu(nav); }, 0);
    }).observe(nav, { childList: true });
  }

  function iniciar() {
    // Depois dos outros DOMContentLoaded (ia-menu.js monta itens neles).
    setTimeout(function () { colocarBotao(); prepararMenu(); }, 0);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();

  // Outra aba trocou o tema: acompanha.
  window.addEventListener('storage', function (ev) {
    if (ev.key === CHAVE_TEMA) aplicarTema(ev.newValue === 'light' ? 'light' : 'dark');
  });
})();
