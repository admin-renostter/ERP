/* Onda 3 - ficha do cliente (admin/clients.html): autorização para receber WhatsApp (LGPD + regra da Meta).
   Mostra quem autorizou e quando; sem autorização o ERP só usa e-mail. O cliente pode sair respondendo SAIR. */
(function () {
  'use strict';
  var atual = null, papel = null;
  try { papel = (JSON.parse(sessionStorage.getItem('rcrm_session') || 'null') || {}).role; } catch (e) { papel = null; }
  var podeMudar = ['admin', 'superadmin', 'financeiro'].indexOf(papel) >= 0;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // o id vem do clique em "ver detalhes" (data-on-click="viewDetail('id')")
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-on-click*="viewDetail("]');
    if (!el) return;
    var m = /viewDetail\(\s*'([^']+)'/.exec(el.getAttribute('data-on-click'));
    if (m) atual = m[1];
  }, true);

  function bloco(d) {
    var box = document.getElementById('cliWhats');
    if (!box) return;
    box.innerHTML = '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">'
      + '<strong>WhatsApp:</strong> ' + (d.autorizado ? '<span class="badge badge-green">autorizado</span>' : '<span class="badge badge-gray">não autorizado</span>')
      + (d.telefone_valido ? '' : ' <span style="color:var(--orange);font-size:.8rem">cadastre um celular com DDD</span>')
      + (podeMudar ? ' <button type="button" class="btn btn-ghost btn-sm" data-whats="' + (d.autorizado ? '0' : '1') + '">' + (d.autorizado ? 'Retirar autorização' : 'Cliente autorizou') + '</button>' : '')
      + '</div>' + (d.em ? '<small style="color:var(--text-muted)">' + (d.autorizado ? 'Autorizado' : 'Alterado') + ' em ' + esc(new Date(d.em).toLocaleString('pt-BR')) + ' por ' + esc(d.por || '') + '</small>' : '')
      + '<small style="display:block;color:var(--text-muted)">Avisos de agenda, cobrança e avaliação vão por WhatsApp só com autorização. O cliente sai a qualquer momento respondendo SAIR.</small>';
  }

  function injetar() {
    var info = document.getElementById('dtInfo');
    if (!info || !atual || document.getElementById('cliWhats')) return;
    var box = document.createElement('div');
    box.id = 'cliWhats';
    box.style.cssText = 'margin-top:14px;padding:10px 12px;border:1px solid var(--border-color,#30363d);border-radius:8px;display:grid;gap:4px;font-size:.88rem';
    box.textContent = 'WhatsApp: carregando…';
    info.appendChild(box);
    var id = atual;
    fetch('/api/mensagens/clientes/' + encodeURIComponent(id) + '/whatsapp').then(function (r) { return r.json(); })
      .then(function (j) { if (j.success) bloco(j.data); else box.textContent = 'WhatsApp: ' + (j.error || 'indisponível'); })
      .catch(function () { box.textContent = 'WhatsApp: indisponível.'; });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-whats]');
    if (!b || !atual) return;
    var sim = b.getAttribute('data-whats') === '1';
    if (sim && b.dataset.confirmar !== '1') { b.dataset.confirmar = '1'; b.textContent = 'Confirmo que o cliente autorizou'; return; }
    b.disabled = true;
    fetch('/api/mensagens/clientes/' + encodeURIComponent(atual) + '/whatsapp', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autorizado: sim, origem: 'confirmado pela equipe na ficha do cliente' }) })
      .then(function (r) { return r.json(); }).then(function (j) { if (j.success) bloco(j.data); else { b.disabled = false; b.textContent = j.error || 'Falhou'; } })
      .catch(function () { b.disabled = false; });
  });

  function iniciar() {
    var corpo = document.getElementById('detailBody');
    if (!corpo || !window.MutationObserver) return;
    new MutationObserver(function () { setTimeout(injetar, 30); }).observe(corpo, { childList: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
