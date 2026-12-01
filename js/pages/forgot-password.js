/* Extraido de forgot-password.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('D', function () { return typeof D !== 'undefined' ? D : undefined; }, function (v) { D = v; });
  def('changePassword', function () { return typeof changePassword !== 'undefined' ? changePassword : undefined; }, function (v) { changePassword = v; });
  def('checkStrength', function () { return typeof checkStrength !== 'undefined' ? checkStrength : undefined; }, function (v) { checkStrength = v; });
  def('g', function () { return typeof g !== 'undefined' ? g : undefined; }, function (v) { g = v; });
  def('goLogin', function () { return typeof goLogin !== 'undefined' ? goLogin : undefined; }, function (v) { goLogin = v; });
  def('requestCode', function () { return typeof requestCode !== 'undefined' ? requestCode : undefined; }, function (v) { requestCode = v; });
  def('showStep', function () { return typeof showStep !== 'undefined' ? showStep : undefined; }, function (v) { showStep = v; });
  def('verifyCode', function () { return typeof verifyCode !== 'undefined' ? verifyCode : undefined; }, function (v) { verifyCode = v; });
})();
/* ── fim do bloco gerado ── */

        const existing = auth.current();
        if (existing) redirectToDashboard(existing.role);

        let resetEmailGlobal = '';

        /* ─── Navegação entre steps ─── */
        function showStep(n) {
            [1, 2, 3, 4].forEach(i => {
                document.getElementById('step' + i).style.display = i === n ? 'block' : 'none';
            });
            [1, 2, 3].forEach(i => {
                const dot = document.getElementById('dot' + i);
                dot.classList.remove('active', 'done');
                if (i < n) { dot.classList.add('done'); dot.textContent = '✓'; }
                else if (i === n) { dot.classList.add('active'); dot.textContent = String(i); }
                else dot.textContent = String(i);
            });
        }

        function setLoading(btnId, loading, label) {
            const btn = document.getElementById(btnId);
            if (!btn) return;
            btn.disabled = loading;
            btn.innerHTML = loading
                ? `<span class="sending-spinner"></span>${label || 'Aguarde...'}`
                : btn.dataset.originalLabel || label;
            if (!loading && label) btn.dataset.originalLabel = label;
        }

        /* ─── STEP 1: Solicitar código ─── */
        async function requestCode(emailOverride, isResend = false) {
            const email = (emailOverride || document.getElementById('resetEmail').value).trim().toLowerCase();
            const errEl = document.getElementById('err1');
            errEl.classList.remove('visible');

            if (!email || !email.includes('@')) {
                errEl.textContent = 'Insira um e-mail válido.';
                errEl.classList.add('visible');
                return;
            }

            // Servidor do ERP envia um link de uso único (válido por 1h) para o e-mail.
            // A resposta é sempre a mesma, exista ou não a conta (não revela cadastros).
            setLoading('btnRequest', true, 'Enviando...');
            try {
                const res = await fetch('/api/auth/forgot-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email }),
                });
                const data = await res.json().catch(() => ({}));
                if (res.status === 429) throw new Error(data.error || 'Muitos pedidos. Aguarde alguns minutos e tente de novo.');
                if (!res.ok) throw new Error(data.error || 'Não foi possível enviar agora. Tente de novo em instantes.');
                document.getElementById('sentEmailLabel').textContent = email;
                showStep(2);
                toast(isResend ? 'Pedido reenviado' : 'Pedido recebido', 'Se o e-mail estiver cadastrado, o link chega em instantes.', 'success');
            } catch (err) {
                errEl.textContent = err.message || 'Falha ao enviar. Tente novamente.';
                errEl.classList.add('visible');
            } finally {
                setLoading('btnRequest', false, 'Enviar link');
            }
        }

        // A redefinição é feita pelo link enviado por e-mail (trocar-senha.html), conferido no servidor.
        // O antigo fluxo de código guardado no navegador (localStorage) foi removido na Onda 1.

        function goLogin() { window.location.href = 'index.html'; }
    
