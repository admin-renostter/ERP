/* Onda 3 - técnico sem internet (PWA).
 * - Registra o service worker (sw-tecnico.js): telas do técnico e a última agenda abrem offline.
 * - window.filaOffline.enviar(url, metodo, corpo): tenta na hora; sem conexão, guarda e envia quando voltar.
 *   Cada ação leva o horário em que foi feita ("em"), para o check-in/out valer pelo horário real.
 */
(function () {
  'use strict';
  var CHAVE = 'rcrm_fila_offline';
  function ler() { try { return JSON.parse(localStorage.getItem(CHAVE) || '[]'); } catch (e) { return []; } }
  function gravar(l) { try { localStorage.setItem(CHAVE, JSON.stringify(l)); } catch (e) { /* sem espaço: segue */ } }
  function avisar() { window.dispatchEvent(new CustomEvent('fila-offline', { detail: { pendentes: ler().length } })); }

  // sem rede, tempo esgotado, erro do servidor (5xx) ou sessao vencida (401): guarda e tenta de novo depois
  function reenviavel(status) { return status === 0 || status === 401 || status >= 500; }

  function mandar(item) {
    return window.Http.requisitar(item.metodo, item.url, item.corpo || {}).then(
      function (j) { return { ok: true, status: 200, j: j || {} }; },
      function (e) { return { ok: false, status: (e && e.status) || 0, j: (e && e.corpo) || {}, msg: e && e.message }; }
    );
  }

  var enviando = false;
  function esvaziar() {
    if (enviando || !navigator.onLine) return Promise.resolve();
    var fila = ler();
    if (!fila.length) return Promise.resolve();
    enviando = true;
    var restantes = [];
    return fila.reduce(function (p, item) {
      return p.then(function () {
        return mandar(item).then(function (r) {
          // 4xx: o servidor recusou (ex.: check-in já feito) — não adianta repetir
          if (!r.ok && reenviavel(r.status)) restantes.push(item);
        }).catch(function () { restantes.push(item); });
      });
    }, Promise.resolve()).then(function () { gravar(restantes.concat(ler().slice(fila.length))); enviando = false; avisar(); });
  }

  window.filaOffline = {
    enviar: function (url, metodo, corpo) {
      corpo = Object.assign({}, corpo || {}, { em: new Date().toISOString() });
      var item = { url: url, metodo: metodo || 'POST', corpo: corpo, criado: Date.now() };
      if (!navigator.onLine) { var l = ler(); l.push(item); gravar(l); avisar(); return Promise.resolve({ offline: true }); }
      return mandar(item).then(function (r) {
        if (r.ok) return r.j.data;
        if (reenviavel(r.status)) { var l2 = ler(); l2.push(item); gravar(l2); avisar(); return { offline: true }; }
        throw new Error((r.j && r.j.error) || r.msg || 'Não foi possível concluir.');
      }, function () { var l3 = ler(); l3.push(item); gravar(l3); avisar(); return { offline: true }; });
    },
    pendentes: function () { return ler().length; },
    esvaziar: esvaziar,
  };
  window.addEventListener('online', esvaziar);
  setTimeout(esvaziar, 1500);

  if ('serviceWorker' in navigator) {
    var raiz = location.pathname.replace(/\/tech\/[^/]*$/, '/').replace(/\/admin\/[^/]*$/, '/');
    navigator.serviceWorker.register(raiz + 'sw-tecnico.js', { scope: raiz }).catch(function () { /* sem SW: funciona só online */ });
  }
})();
