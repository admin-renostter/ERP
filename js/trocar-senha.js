// js/trocar-senha.js — tela de troca obrigatória da senha do primeiro acesso.
// Arquivo externo porque a CSP do servidor bloqueia <script> inline.
// As regras espelham services/PasswordPolicy.js (o servidor valida de novo).

(function () {
  // Link do e-mail de acesso: trocar-senha.html#convite=<token>
  const m = /[#&]convite=([^&]+)/.exec(window.location.hash || '');
  if (m) {
    try {
      sessionStorage.setItem(auth.PWD_CHANGE_KEY, JSON.stringify({ changeToken: decodeURIComponent(m[1]), at: Date.now(), name: '', convite: true }));
    } catch (e) { /* sessionStorage indisponível */ }
    // Tira o token da barra de endereços e do histórico
    history.replaceState(null, '', window.location.pathname);
  }
  const pending = auth.pendingPasswordChange();
  if (!pending) {
    // Sem troca pendente (abriu a página direto ou o prazo de 15 min passou)
    window.location.replace('index.html');
    return;
  }

  const DEFAULT_PASSWORD = '12345678';
  const $ = (id) => document.getElementById(id);
  const pwd = $('newPassword');
  const confirmEl = $('confirmPassword');
  const btn = $('btnSave');
  const errEl = $('pwdError');

  if (pending.convite) {
    $('pwdLead').textContent = 'Bem-vindo ao Renostter ERP! Crie a sua senha pessoal para entrar.';
  } else if (pending.name) {
    $('pwdLead').innerHTML = 'Olá, <strong></strong>. Este é o seu primeiro acesso: crie uma senha pessoal para ' +
      'continuar. A senha inicial <strong>12345678</strong> deixa de funcionar depois disso.';
    $('pwdLead').querySelector('strong').textContent = pending.name.split(' ')[0];
  }

  const RULES = {
    len: (s) => s.length >= 8,
    upper: (s) => /[A-Z]/.test(s),
    lower: (s) => /[a-z]/.test(s),
    digit: (s) => /[0-9]/.test(s),
    special: (s) => /[^A-Za-z0-9]/.test(s),
    notDefault: (s) => s.length > 0 && s !== DEFAULT_PASSWORD,
  };
  const LEVELS = [
    { max: 2, label: 'Fraca', color: 'var(--danger)' },
    { max: 4, label: 'Média', color: 'var(--warning)' },
    { max: 5, label: 'Boa', color: 'var(--blue)' },
    { max: 6, label: 'Forte', color: 'var(--success)' },
  ];

  function update() {
    const s = pwd.value;
    let met = 0;
    document.querySelectorAll('#reqs li').forEach((li) => {
      const ok = RULES[li.dataset.req](s);
      li.classList.toggle('ok', ok);
      if (ok) met++;
    });
    const level = LEVELS.find((l) => met <= l.max);
    $('meterBar').style.width = s ? Math.round((met / 6) * 100) + '%' : '0';
    $('meterBar').style.background = level.color;
    $('meterLabel').textContent = s ? 'Força: ' + level.label : '';

    const c = confirmEl.value;
    const match = $('matchMsg');
    if (!c) { match.textContent = ''; match.className = 'match'; }
    else if (c === s) { match.textContent = 'As senhas coincidem'; match.className = 'match ok'; }
    else { match.textContent = 'As senhas não coincidem'; match.className = 'match bad'; }

    btn.disabled = !(met === 6 && c === s);
  }

  pwd.addEventListener('input', update);
  confirmEl.addEventListener('input', update);

  $('pwdForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    errEl.classList.remove('visible');
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = 'Salvando...';
    try {
      const session = await auth.completePasswordChange(pwd.value);
      btn.textContent = 'Senha trocada com sucesso';
      $('pwdOk').hidden = false;
      // Deixa a mensagem aparecer antes de abrir o painel
      setTimeout(() => redirectToDashboard(session.role), 1800);
    } catch (err) {
      errEl.textContent = err.message || 'Não foi possível salvar a senha.';
      errEl.classList.add('visible');
      btn.textContent = label;
      if (['CHANGE_TOKEN_EXPIRED', 'INVALID_CHANGE_TOKEN', 'CHANGE_TOKEN_USED', 'INVALID_USER'].includes(err.code)) {
        setTimeout(() => window.location.replace('index.html'), 2500);
      } else {
        update();
      }
    }
  });

  update();
  pwd.focus();
})();
