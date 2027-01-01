// js/login.js — extraido do <script> inline que existia em index.html.
//
// Motivo: a Content-Security-Policy do servidor (helmet, em server.js)
// define script-src 'self' https://cdn.jsdelivr.net, sem 'unsafe-inline'.
// Isso bloqueia SILENCIOSAMENTE tanto blocos <script> inline quanto
// atributos onclick="" / onkeydown="" / etc — por isso o botao "Entrar"
// (e os outros botoes desta pagina) nao faziam nada ao clicar.
//
// Fix: toda a logica mora aqui (arquivo externo, permitido por 'self'),
// e os cliques sao ligados via addEventListener em vez de onclick="".

// Redirect if already logged in (so conta como logado se tiver um
// accessToken real — ver SECURITY FIX em js/auth.js)
const existing = auth.current();
if (existing && existing.accessToken) redirectToDashboard(existing.role);

// O tipo de acesso (Admin, Tecnico, Cliente) e escolhido em index.html, que so tem os tres links:
//   Admin   -> login-admin.html
//   Tecnico -> login-tecnico.html
//   Cliente -> login-cliente.html (mesmo login do ERP; a conta de cliente cai direto no portal/)
// Esta pagina e as duas de login usam este mesmo script; quem decide para onde cada perfil vai depois de entrar
// e o redirectToDashboard (js/auth.js), pelo perfil da conta, nao pela pagina.

// volta da redefinição de senha do portal: avisa que já pode entrar
if (/[?&]senha=criada/.test((window.location && window.location.search) || '')) {
  const intro = document.querySelector && document.querySelector('#step1 p');
  if (intro) intro.textContent = 'Senha criada. Entre com o seu e-mail e a nova senha.';
}

async function doLogin() {
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const pass = document.getElementById('loginPassword').value.trim(); // trim to catch copy-paste spaces
  const errEl = document.getElementById('loginError');
  errEl.classList.remove('visible');

  if (!email || !pass) {
    errEl.textContent = 'Preencha e-mail e senha.';
    errEl.classList.add('visible');
    return;
  }

  const btn = document.getElementById('btnLogin');
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = 'Entrando...';

  try {
    // SECURITY FIX (11/09): login real contra o backend (bcrypt + JWT
    // em cora-api/routes/auth.js), nao mais comparacao de senha em
    // texto puro contra o localStorage do proprio navegador — ver
    // js/auth.js para detalhes e o achado de seguranca original.
    const session = await auth.login(email, pass);
    concluirLogin(session);
  } catch (err) {
    if (err.code === 'TOTP_REQUIRED') { mostrar2FA(); return; }
    mostrarErro(errEl, err);
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

function concluirLogin(session) {
    // Login único: conta de cliente (sessão do Portal do Cliente)
    if (session.destino === 'portal') { window.location.href = 'portal/'; return; }
    if (session.mustChangePassword) {
      // Primeiro acesso (ou senha resetada pelo admin): troca obrigatoria
      window.location.href = 'trocar-senha.html';
      return;
    }
    // Onda 1: perfis com 2FA obrigatório ainda sem ativar vão para a tela de Segurança
    if (session.twofaPendente && session.role !== 'cliente') {
      // técnico usa a tela dentro do app dele (menu do técnico); a equipe do escritório, a do admin
      window.location.href = (session.role === 'tech' || session.role === 'tecnico' ? 'tech' : 'admin') + '/seguranca.html?ativar=1';
      return;
    }
    redirectToDashboard(session.role);
}

function mostrarErro(errEl, err) {
    const messages = {
      MISSING_CREDENTIALS: 'Preencha e-mail e senha.',
      TOO_MANY_ATTEMPTS: err.message || 'Muitas tentativas. Tente novamente em alguns minutos.',
      INVALID_CREDENTIALS: 'E-mail ou senha incorretos.',
      INVALID_2FA: 'Código de verificação inválido.',
      NETWORK_ERROR: 'Não foi possível contatar o servidor. Verifique sua conexão.',
    };
    errEl.textContent = messages[err.code] || err.message || 'Não foi possível entrar. Tente novamente.';
    errEl.classList.add('visible');
}

// ---- Etapa 2: código do aplicativo autenticador (Onda 1 — conferido no servidor) ----
function mostrar2FA() {
  document.getElementById('step1').style.display = 'none';
  document.getElementById('step2').style.display = '';
  const inp = document.getElementById('twofaInput');
  if (inp) { inp.value = ''; setTimeout(() => inp.focus(), 50); }
}

function back2FA() {
  document.getElementById('step2').style.display = 'none';
  document.getElementById('step1').style.display = '';
  document.getElementById('twofaError').classList.remove('visible');
}

async function verify2FA() {
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const pass = document.getElementById('loginPassword').value.trim();
  const codigo = document.getElementById('twofaInput').value.trim();
  const errEl = document.getElementById('twofaError');
  errEl.classList.remove('visible');
  if (!/^\d{6}$/.test(codigo) && !/^[0-9A-Fa-f]{5}-?[0-9A-Fa-f]{5}$/.test(codigo)) {
    errEl.textContent = 'Digite os 6 dígitos do aplicativo ou um código de recuperação.';
    errEl.classList.add('visible');
    return;
  }
  const btn = document.getElementById('btnVerify2FA');
  const html = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = 'Verificando...';
  try {
    concluirLogin(await auth.login(email, pass, codigo));
  } catch (err) {
    mostrarErro(errEl, err);
  } finally {
    btn.disabled = false; btn.innerHTML = html;
  }
}

// ---- Ligacao dos eventos (antes feita via onclick="" inline no HTML,
// bloqueado pelo CSP) ----
const loginPasswordEl = document.getElementById('loginPassword');
if (loginPasswordEl) {
  loginPasswordEl.addEventListener('keydown', e => {
    if (e.key === 'Enter') doLogin();
  });
}

const btnLoginEl = document.getElementById('btnLogin');
if (btnLoginEl) btnLoginEl.addEventListener('click', doLogin);

// Etapa de 2FA
const twofaInputEl = document.getElementById('twofaInput');
if (twofaInputEl) {
  twofaInputEl.addEventListener('input', function () {
    this.value = this.value.replace(/[^0-9A-Fa-f-]/g, '').toUpperCase();
  });
  twofaInputEl.addEventListener('keydown', e => { if (e.key === 'Enter') verify2FA(); });
}

const btnVerify2FAEl = document.getElementById('btnVerify2FA');
if (btnVerify2FAEl) btnVerify2FAEl.addEventListener('click', verify2FA);

const btnBack2FAEl = document.getElementById('btnBack2FA');
if (btnBack2FAEl) btnBack2FAEl.addEventListener('click', back2FA);
