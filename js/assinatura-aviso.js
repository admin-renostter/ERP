/* Aviso de documento para assinar: depois do login, se há documento aguardando a assinatura do usuário, abre o pop-up
   de leitura e assinatura (uma vez por documento em cada sessão) e deixa um item com selo no menu lateral.
   Vale para toda a equipe (administração, financeiro e técnicos). Carregado pelo js/ia-menu.js. */
(function () {
  'use strict';
  if (window.__assinaturaAviso) return; window.__assinaturaAviso = true;
  var s = null;
  try { s = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { s = null; }
  if (!s || s.role === 'cliente') return;

  var tag = document.querySelector('script[src*="assinatura-aviso.js"]');
  var base = tag ? tag.src.replace(/assinatura-aviso\.js.*$/, '') : '../js/';
  var css = base.replace(/js\/$/, 'css/') + 'assinatura.css';
  var naPaginaDeDocumentos = /documentos\.html$/.test(location.pathname);

  function chave(d) { return 'as_aviso_' + d.id + '_v' + d.versao; }
  function jaMostrado(d) { try { return sessionStorage.getItem(chave(d)) === '1'; } catch (e) { return false; } }
  function marcar(d) { try { sessionStorage.setItem(chave(d), '1'); } catch (e) { /* sem storage, sem problema */ } }

  function carregarJs(src) {
    return new Promise(function (ok, falha) {
      var el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = falha; document.head.appendChild(el);
    });
  }
  function preparar() {
    if (!document.querySelector('link[href$="assinatura.css"]')) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = css; document.head.appendChild(l);
    }
    return window.AssinaturaPopup ? Promise.resolve() : carregarJs(base + 'assinatura-popup.js');
  }
  function pendentes() {
    return fetch('/api/assinaturas/pendentes', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return (j && j.data) || []; })
      .catch(function () { return []; });
  }

  var item = null;
  function atualizarItem(lista) {
    var nav = document.querySelector('.sidebar-nav');
    if (!nav) return;
    var link = nav.querySelector('a[href="documentos.html"]');
    if (!link) {
      if (!lista.length) return;
      if (!item) {
        item = document.createElement('a');
        item.className = 'nav-item'; item.href = '#'; item.title = 'Leia e assine os documentos que esperam por você';
        item.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
          + '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M8 17c1.5-2 2.5 1 4-1s2 0 4-1"/></svg><span>Documentos para assinar</span>';
        item.addEventListener('click', function (e) { e.preventDefault(); abrirPrimeiro(true); });
        nav.appendChild(item);
      }
      link = item;
    }
    var selo = link.querySelector('.as-selo');
    if (!lista.length) { if (selo) selo.remove(); return; }
    if (!selo) { selo = document.createElement('span'); selo.className = 'as-selo'; link.appendChild(selo); }
    selo.textContent = String(lista.length); selo.title = 'Aguardando a sua assinatura';
  }

  var aberto = false;
  function abrirPrimeiro(manual) {
    if (aberto) return;
    pendentes().then(function (lista) {
      atualizarItem(lista);
      var alvo = lista.filter(function (d) { return manual || !jaMostrado(d); })[0];
      if (!alvo) return;
      aberto = true; marcar(alvo);
      preparar().then(function () {
        window.AssinaturaPopup.abrir(alvo.id, { aoFechar: function () { aberto = false; abrirPrimeiro(false); } });
      }).catch(function () { aberto = false; });
    });
  }

  function iniciar() {
    preparar().catch(function () { /* o pop-up só é necessário quando houver documento */ });
    pendentes().then(function (lista) {
      atualizarItem(lista);
      if (!naPaginaDeDocumentos) abrirPrimeiro(false);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
