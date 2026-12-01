/* Onda 1 - tela de Usuários: a coluna 2FA mostra a situação real do servidor
   (não mais o campo do navegador) e o superadmin pode redefinir (celular perdido). */
(function () {
  'use strict';
  var mapa = {};
  var papel = null;
  try { papel = (JSON.parse(sessionStorage.getItem('rcrm_session') || 'null') || {}).role; } catch (e) { papel = null; }
  if (['admin', 'superadmin'].indexOf(papel) < 0) return;

  function esconderCaixas() {
    ['new2FA', 'edit2FA'].forEach(function (id) {
      var c = document.getElementById(id);
      if (!c) return;
      var grupo = c.closest('.form-group') || c.parentElement;
      if (grupo && !grupo.dataset.sg) {
        grupo.dataset.sg = '1';
        // a caixa continua no DOM (o admin__users.js lê .checked), só fica escondida
        grupo.style.display = 'none';
        var nota = document.createElement('p');
        nota.style.cssText = 'font-size:.8rem;color:var(--text-muted);margin:4px 0 8px';
        nota.textContent = 'A verificação em duas etapas é ativada pela própria pessoa em “Segurança da conta”.';
        grupo.parentNode.insertBefore(nota, grupo.nextSibling);
      }
    });
  }

  function anotar() {
    var tb = document.getElementById('usersBody');
    if (!tb) return;
    Array.prototype.forEach.call(tb.querySelectorAll('tr'), function (tr) {
      var tds = tr.querySelectorAll('td');
      if (tds.length < 4) return;
      var email = (tds[2].textContent || '').trim().toLowerCase();
      var info = mapa[email];
      var cel = tds[3];
      if (!info) { cel.innerHTML = '<span title="Sem cadastro no servidor" style="color:var(--text-muted)">—</span>'; return; }
      var html = info.ativo
        ? '<span title="2FA ativo">🔐</span>'
        : (info.obrigatorio ? '<span title="Obrigatório para o perfil e ainda não ativado" style="color:#d29922">Pendente</span>' : '<span title="Sem 2FA" style="color:var(--text-muted)">—</span>');
      if (info.ativo && papel === 'superadmin') {
        html += ' <button class="btn btn-ghost btn-sm" type="button" data-2fa-redefinir="' + info.id + '" title="Celular perdido: remove o 2FA para a pessoa ativar de novo">Redefinir</button>';
      }
      if (cel.innerHTML !== html) cel.innerHTML = html;
    });
  }

  function carregar() {
    fetch('/api/auth/2fa/equipe').then(function (r) { return r.json(); }).then(function (j) {
      mapa = {};
      ((j && j.data) || []).forEach(function (u) { if (u.email) mapa[u.email] = u; });
      anotar();
    }).catch(function () { /* mantém a tabela como está */ });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-2fa-redefinir]');
    if (!b) return;
    if (b.dataset.confirmar !== '1') { b.dataset.confirmar = '1'; b.textContent = 'Confirmar?'; return; }
    b.disabled = true;
    fetch('/api/auth/2fa/redefinir/' + encodeURIComponent(b.getAttribute('data-2fa-redefinir')), { method: 'POST' })
      .then(function (r) { return r.json(); })
      .then(function (j) { b.textContent = j && j.success ? 'Redefinido' : (j.error || 'Falhou'); setTimeout(carregar, 600); })
      .catch(function () { b.textContent = 'Falhou'; });
  });

  function iniciar() {
    esconderCaixas();
    carregar();
    var tb = document.getElementById('usersBody');
    if (tb && window.MutationObserver) new MutationObserver(function () { anotar(); }).observe(tb, { childList: true });
    var cont = document.body;
    if (window.MutationObserver) new MutationObserver(esconderCaixas).observe(cont, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
