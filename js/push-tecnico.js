/* Avisos no navegador do técnico (Web Push).
 * Mostra um cartão no painel para ativar ou desativar os avisos neste aparelho. Só aparece se o servidor
 * tem as chaves VAPID e o navegador sabe receber push. O envio está em cora-api/services/PushService.js.
 */
(function () {
  'use strict';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;

  function api(metodo, caminho, corpo) {
    return fetch('/api/push' + caminho, {
      method: metodo, headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined,
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) throw new Error(j.error || 'Falha ao falar com o servidor.'); return j.data; }); });
  }
  function chaveBinaria(b64) {
    var pad = '='.repeat((4 - b64.length % 4) % 4);
    var raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function registro() { return navigator.serviceWorker.ready; }

  var cartao, msg, botao, chavePublica = null;

  function desenhar(ativo, texto, tipo) {
    if (!cartao) return;
    botao.textContent = ativo ? 'Desativar neste aparelho' : 'Ativar avisos';
    botao.dataset.ativo = ativo ? '1' : '';
    msg.textContent = texto || '';
    msg.style.color = tipo === 'erro' ? 'var(--danger, #DA3633)' : 'var(--text-secondary)';
  }

  function estadoAtual() {
    if (Notification.permission === 'denied') { botao.disabled = true; return Promise.resolve(desenhar(false, 'Os avisos estão bloqueados neste navegador. Libere nas configurações do site para ativar.', 'erro')); }
    botao.disabled = false;
    return registro().then(function (r) { return r.pushManager.getSubscription(); }).then(function (s) {
      desenhar(!!s, s ? 'Você recebe avisos de novo chamado, atribuição e prazo de SLA neste aparelho.' : 'Receba avisos de novo chamado, atribuição e prazo de SLA, mesmo com o app fechado.');
    });
  }

  function ativar() {
    botao.disabled = true;
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error('Permissão não concedida.');
      return registro();
    }).then(function (r) {
      return r.pushManager.getSubscription().then(function (s) { return s || r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBinaria(chavePublica) }); });
    }).then(function (s) { return api('POST', '/inscrever', { inscricao: s.toJSON() }); })
      .then(function () { return api('POST', '/teste').catch(function () {}); })
      .then(estadoAtual)
      .catch(function (e) { desenhar(false, e.message || 'Não foi possível ativar os avisos.', 'erro'); })
      .then(function () { if (Notification.permission !== 'denied') botao.disabled = false; });
  }

  function desativar() {
    botao.disabled = true;
    return registro().then(function (r) { return r.pushManager.getSubscription(); }).then(function (s) {
      if (!s) return;
      var endpoint = s.endpoint;
      return s.unsubscribe().then(function () { return api('POST', '/cancelar', { endpoint: endpoint }).catch(function () {}); });
    }).then(estadoAtual).catch(function (e) { desenhar(true, e.message || 'Não foi possível desativar.', 'erro'); })
      .then(function () { botao.disabled = false; });
  }

  function montar() {
    var corpo = document.querySelector('.page-body');
    if (!corpo || document.getElementById('cardAvisosPush')) return;
    cartao = document.createElement('div');
    cartao.className = 'card'; cartao.id = 'cardAvisosPush'; cartao.style.marginBottom = '16px';
    cartao.innerHTML = '<div class="card-header"><span class="card-title">🔔 Avisos no navegador</span></div>' +
      '<div style="padding:12px 16px;display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap">' +
      '<span id="avisosPushMsg" style="font-size:.85rem;flex:1;min-width:200px"></span>' +
      '<button type="button" id="avisosPushBtn" class="btn btn-primary btn-sm"></button></div>';
    corpo.insertBefore(cartao, corpo.firstChild);
    msg = cartao.querySelector('#avisosPushMsg'); botao = cartao.querySelector('#avisosPushBtn');
    botao.addEventListener('click', function () { (botao.dataset.ativo ? desativar() : ativar()); });
    estadoAtual();
  }

  api('GET', '/chave').then(function (d) { if (d && d.ativo && d.chave) { chavePublica = d.chave; montar(); } }).catch(function () { /* sem login ou servidor sem push: o cartão não aparece */ });
})();
