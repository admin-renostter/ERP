/* Guia do Modo campo (app do técnico):
 *  - sem internet na tela completa de chamados: leva o técnico ao Modo campo (que funciona sem sinal);
 *  - tela inicial: cartão "Modo campo" e dica para instalar o app na tela inicial do celular. */
(function () {
  'use strict';
  var caminho = location.pathname;
  var emChamados = /\/tech\/tickets\.html$/.test(caminho);
  var emInicio = /\/tech\/dashboard\.html$/.test(caminho);

  function faixa() {
    var f = document.getElementById('campoFaixa');
    if (f) return f;
    f = document.createElement('div');
    f.id = 'campoFaixa';
    f.setAttribute('role', 'status');
    f.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:9999;background:#7a5b12;color:#fff;padding:10px 14px;font-size:.88rem;display:none;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap';
    f.innerHTML = '<span>Sem internet. Esta tela precisa de conexão para salvar.</span>' +
      '<a href="campo.html" style="background:#fff;color:#1a1a1a;padding:8px 14px;border-radius:8px;font-weight:700;text-decoration:none">Abrir Modo campo</a>';
    document.body.appendChild(f);
    return f;
  }
  function atualizarFaixa() { faixa().style.display = navigator.onLine ? 'none' : 'flex'; }

  if (emChamados) {
    // já abriu sem sinal: o Modo campo é a tela certa
    if (!navigator.onLine) { location.replace('campo.html'); return; }
    var iniciar = function () { atualizarFaixa(); window.addEventListener('offline', atualizarFaixa); window.addEventListener('online', atualizarFaixa); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
  }

  function cartaoInicio() {
    var corpo = document.querySelector('.page-body');
    if (!corpo || document.getElementById('cardModoCampo')) return;
    var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    var c = document.createElement('div');
    c.className = 'card'; c.id = 'cardModoCampo'; c.style.marginBottom = '16px';
    c.innerHTML = '<div class="card-header"><span class="card-title">📶 Modo campo</span></div>' +
      '<div style="padding:12px 16px;display:grid;gap:10px">' +
      '<span style="font-size:.85rem">Seus chamados no aparelho: mude o status, comente e anexe fotos mesmo sem sinal. Tudo sobe sozinho quando a internet voltar.</span>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><a class="btn btn-primary btn-sm" href="campo.html">Abrir Modo campo</a>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="campoInstalar" hidden>Instalar na tela inicial</button></div>' +
      (!standalone ? '<span id="campoDica" style="font-size:.8rem;color:var(--text-secondary)">' +
        (ios ? 'No iPhone: toque em Compartilhar e depois em "Adicionar à Tela de Início". É preciso instalar para receber avisos.'
             : 'Para abrir como aplicativo: menu do navegador (⋮) e "Instalar app" ou "Adicionar à tela inicial".') + '</span>' : '') +
      '</div>';
    corpo.insertBefore(c, corpo.firstChild);
    var ev = null, btn = c.querySelector('#campoInstalar');
    window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); ev = e; btn.hidden = false; });
    btn.addEventListener('click', function () { if (!ev) return; ev.prompt(); ev.userChoice.then(function () { ev = null; btn.hidden = true; }); });
    window.addEventListener('appinstalled', function () { var d = document.getElementById('campoDica'); if (d) d.remove(); btn.hidden = true; });
  }
  if (emInicio) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', cartaoInicio); else cartaoInicio(); }
})();
