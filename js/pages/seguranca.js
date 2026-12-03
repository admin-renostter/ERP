/* Onda 1 - Segurança da conta: ativar/gerenciar a verificação em duas etapas (conferida no servidor). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var codigosAtuais = [];

  function api(url, corpo) {
    return fetch('/api/auth/2fa' + url, {
      method: corpo ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: corpo ? JSON.stringify(corpo) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || j.success === false) throw new Error(j.error || 'Não foi possível concluir. Tente de novo.');
        return j.data;
      });
    });
  }

  function mostrar(id, sim) { $(id).hidden = !sim; }

  function carregar() {
    return api('').then(function (s) {
      var est = $('sgEstado');
      est.textContent = s.ativo ? 'Ativa' : 'Desativada';
      est.className = 'sg-estado ' + (s.ativo ? 'sg-on' : 'sg-off');
      mostrar('sgObrigatorio', s.obrigatorio && !s.ativo);
      mostrar('sgGerenciar', s.ativo);
      $('sgBtnDesativar').hidden = !!s.obrigatorio;
      var acoes = $('sgAcoes');
      if (s.ativo) {
        acoes.innerHTML = '<p class="sg-texto" style="margin:0">Códigos de recuperação restantes: <b>' + Number(s.codigos_recuperacao_restantes || 0) + '</b></p>';
      } else {
        acoes.innerHTML = '<button class="btn btn-primary" type="button" data-sg="iniciar">Ativar verificação em duas etapas</button>';
      }
      return s;
    }).catch(function (e) { $('sgEstado').textContent = 'Indisponível'; $('sgAcoes').textContent = e.message; });
  }

  function iniciar() {
    api('/iniciar', {}).then(function (d) {
      $('sgQr').innerHTML = d.qr ? '<img alt="QR code para o aplicativo autenticador" src="' + d.qr + '">' : '<p style="color:#333;padding:8px">Use a chave ao lado.</p>';
      $('sgChave').textContent = d.chave;
      mostrar('sgAtivacao', true);
      $('sgCodigo').value = '';
      $('sgCodigo').focus();
    }).catch(function (e) { $('sgAcoes').insertAdjacentHTML('beforeend', '<div class="sg-erro">' + e.message + '</div>'); });
  }

  function exibirCodigos(lista) {
    codigosAtuais = lista || [];
    $('sgCodigos').innerHTML = codigosAtuais.map(function (c) { return '<li>' + c + '</li>'; }).join('');
    mostrar('sgRecuperacao', true);
    $('sgRecuperacao').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('sgFormAtivar').addEventListener('submit', function (ev) {
    ev.preventDefault();
    $('sgErroAtivar').textContent = '';
    var codigo = $('sgCodigo').value.replace(/\D/g, '');
    if (codigo.length !== 6) { $('sgErroAtivar').textContent = 'Digite os 6 dígitos do aplicativo.'; return; }
    api('/ativar', { codigo: codigo }).then(function (d) {
      mostrar('sgAtivacao', false);
      exibirCodigos(d.codigos_recuperacao);
      carregar();
    }).catch(function (e) { $('sgErroAtivar').textContent = e.message; });
  });
  $('sgFormGerenciar').addEventListener('submit', function (ev) { ev.preventDefault(); });
  $('sgCodigo').addEventListener('input', function () { this.value = this.value.replace(/\D/g, ''); });

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-sg]');
    if (!b) return;
    var acao = b.getAttribute('data-sg');
    var erroG = $('sgErroGerenciar');
    if (acao === 'iniciar') return iniciar();
    if (acao === 'copiar') {
      var txt = 'Renostter ERP - códigos de recuperação\n' + codigosAtuais.join('\n');
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { b.textContent = 'Copiados'; });
      return;
    }
    if (acao === 'concluir') {
      mostrar('sgRecuperacao', false); codigosAtuais = [];
      if (/ativar=1/.test(location.search)) location.href = 'dashboard.html';
      return;
    }
    if (acao === 'novos') {
      erroG.textContent = '';
      api('/codigos', { codigo: $('sgCodigoAtual').value.trim() })
        .then(function (d) { $('sgCodigoAtual').value = ''; exibirCodigos(d.codigos_recuperacao); carregar(); })
        .catch(function (e) { erroG.textContent = e.message; });
      return;
    }
    if (acao === 'desativar') {
      erroG.textContent = '';
      api('/desativar', { codigo: $('sgCodigoAtual').value.trim(), senha: $('sgSenha').value })
        .then(function () { $('sgCodigoAtual').value = ''; $('sgSenha').value = ''; carregar(); })
        .catch(function (e) { erroG.textContent = e.message; });
    }
  });

  if (typeof auth !== 'undefined' && auth.current) {
    var s = auth.current();
    if (!s || !s.accessToken) { location.href = '../index.html'; return; }
    if ($('sidebarUserName')) $('sidebarUserName').textContent = s.name || 'Usuário';
    var PAPEL = { superadmin: 'Super Admin', admin: 'Administrador', financeiro: 'Financeiro', rh: 'RH', tech: 'Técnico', tecnico: 'Técnico' };
    if ($('sidebarUserRole') && PAPEL[s.role]) $('sidebarUserRole').textContent = PAPEL[s.role];
    if ($('sidebarAvatar') && s.name) $('sidebarAvatar').textContent = String(s.name).charAt(0).toUpperCase();
  }
  // menu no celular (tech/seguranca.html tem o botão)
  if ($('hamburger')) $('hamburger').addEventListener('click', function () { var sb = $('sidebar'); if (sb) sb.classList.toggle('open'); });
  carregar().then(function (s) { if (s && !s.ativo && /ativar=1/.test(location.search)) iniciar(); });
})();
