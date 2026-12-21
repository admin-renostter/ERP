/* "Olho mágico" nos campos de senha: botão para mostrar/ocultar o que foi digitado.
 * Vale para todo <input type="password"> da página, inclusive os que aparecem depois (modais, telas montadas por JS).
 * Sem atributos on*="" (CSP): eventos por addEventListener. Ao enviar o formulário, a senha volta a ficar oculta. */
(function () {
  'use strict';
  if (window.__olhoSenha) return;
  window.__olhoSenha = true;

  var OLHO = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  var OLHO_FECHADO = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  function estilo() {
    if (document.getElementById('olhoSenhaCss')) return;
    var s = document.createElement('style');
    s.id = 'olhoSenhaCss';
    s.textContent = '.olho-senha-wrap{position:relative;display:block;width:100%}'
      + '.olho-senha-wrap>input{width:100%;padding-right:44px!important;box-sizing:border-box}'
      /* seletor mais forte que regras de página como ".login-card button" (largura total e fundo azul), que cobriam o campo */
      + '.olho-senha-wrap>button.olho-senha-btn{position:absolute;top:50%;right:6px;transform:translateY(-50%);width:34px;height:34px;display:inline-flex;align-items:center;justify-content:center;'
      + 'border:0;border-radius:8px;background:transparent;color:var(--text-secondary,#8b949e);cursor:pointer;padding:0;margin:0;font-size:inherit;font-weight:normal;opacity:1;z-index:2}'
      + '.olho-senha-wrap>button.olho-senha-btn:hover{color:var(--text-primary,#e6edf3);background:rgba(127,127,127,.12)}'
      + '.olho-senha-wrap>button.olho-senha-btn:focus-visible{outline:2px solid var(--primary,#38bdf8);outline-offset:1px}';
    (document.head || document.documentElement).appendChild(s);
  }

  function preparar(input) {
    if (!input || input.dataset.olho === '1' || !input.parentNode) return;
    input.dataset.olho = '1';
    estilo();
    var wrap = document.createElement('span');
    wrap.className = 'olho-senha-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'olho-senha-btn';
    b.setAttribute('aria-label', 'Mostrar senha');
    b.setAttribute('aria-pressed', 'false');
    b.title = 'Mostrar senha';
    b.innerHTML = OLHO;
    b.addEventListener('click', function () {
      var mostrar = input.type === 'password';
      input.type = mostrar ? 'text' : 'password';
      b.innerHTML = mostrar ? OLHO_FECHADO : OLHO;
      b.setAttribute('aria-pressed', mostrar ? 'true' : 'false');
      b.setAttribute('aria-label', mostrar ? 'Ocultar senha' : 'Mostrar senha');
      b.title = mostrar ? 'Ocultar senha' : 'Mostrar senha';
      try { input.focus({ preventScroll: true }); var n = input.value.length; input.setSelectionRange(n, n); } catch (e) { /* campo sem seleção */ }
    });
    wrap.appendChild(b);
    // ao enviar, volta a ocultar (o navegador não guarda a senha como texto comum)
    if (input.form && !input.form.dataset.olhoSubmit) {
      input.form.dataset.olhoSubmit = '1';
      input.form.addEventListener('submit', function () {
        Array.prototype.forEach.call(input.form.querySelectorAll('input[data-olho="1"]'), function (x) {
          if (x.type === 'text') { x.type = 'password'; var bt = x.parentNode.querySelector('.olho-senha-btn'); if (bt) { bt.innerHTML = OLHO; bt.setAttribute('aria-pressed', 'false'); bt.setAttribute('aria-label', 'Mostrar senha'); bt.title = 'Mostrar senha'; } }
        });
      }, true);
    }
  }

  function varrer(raiz) {
    var lista = (raiz || document).querySelectorAll ? (raiz || document).querySelectorAll('input[type="password"]:not([data-olho])') : [];
    Array.prototype.forEach.call(lista, preparar);
  }

  function iniciar() {
    varrer(document);
    if (window.MutationObserver) {
      new MutationObserver(function (ms) {
        for (var i = 0; i < ms.length; i++) {
          for (var j = 0; j < ms[i].addedNodes.length; j++) {
            var n = ms[i].addedNodes[j];
            if (n.nodeType !== 1) continue;
            if (n.matches && n.matches('input[type="password"]:not([data-olho])')) preparar(n); else varrer(n);
          }
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
