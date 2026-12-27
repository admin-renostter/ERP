#!/usr/bin/env node
/**
 * Autoriza a conta Google que organiza as reuniões e imprime o REFRESH TOKEN para o ERP.
 * Rode no SEU computador, uma vez (e de novo se a autorização for revogada):
 *
 *   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node scripts/google-autorizar.js
 *
 * Passo a passo no Google Cloud (docs/REUNIOES-COMERCIAIS.md): projeto, API do Google Agenda ligada,
 * tela de consentimento e credencial OAuth do tipo "App para computador".
 *
 * O script abre um servidor só em 127.0.0.1 para receber o retorno do Google, usa PKCE e valida o "state".
 * Mostra o refresh token UMA vez no terminal. Guarde-o no ERP com `erp-segredo GOOGLE_REFRESH_TOKEN` e
 * nunca o cole em chat, e-mail ou repositório.
 *
 * Escopos (fase 1: só o Google Agenda). A fase 2 acrescenta os do Meet e do Drive e pede nova autorização.
 *   --escopos="https://www.googleapis.com/auth/calendar.events https://..."   substitui a lista
 */
const http = require('http');
const crypto = require('crypto');

const PORTA = Number(process.env.GOOGLE_AUTORIZAR_PORTA) || 53682;
const REDIRECT = `http://127.0.0.1:${PORTA}/`;
const arg = (nome) => { const a = process.argv.find((x) => x.startsWith(`--${nome}=`)); return a ? a.slice(nome.length + 3) : null; };
const ESCOPOS = (arg('escopos') || 'https://www.googleapis.com/auth/calendar.events').trim();
const id = process.env.GOOGLE_CLIENT_ID;
const segredo = process.env.GOOGLE_CLIENT_SECRET;

if (!id || !segredo) {
    console.error('Defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no terminal antes de rodar (veja o topo deste arquivo).');
    process.exit(1);
}

const b64 = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const verificador = b64(crypto.randomBytes(48));
const desafio = b64(crypto.createHash('sha256').update(verificador).digest());
const estado = b64(crypto.randomBytes(16));

const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: id, redirect_uri: REDIRECT, response_type: 'code', scope: ESCOPOS,
    access_type: 'offline', prompt: 'consent', state: estado, code_challenge: desafio, code_challenge_method: 'S256',
}).toString();

const servidor = http.createServer(async (req, res) => {
    const u = new URL(req.url, REDIRECT);
    if (u.pathname !== '/') { res.writeHead(404).end(); return; }
    const fim = (texto, codigo = 200) => { res.writeHead(codigo, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(texto, () => servidor.close()); };
    if (u.searchParams.get('state') !== estado) return fim('Retorno inválido (state). Feche esta aba e rode o script de novo.', 400);
    if (u.searchParams.get('error')) { console.error('O Google recusou:', u.searchParams.get('error')); return fim('Autorização negada. Pode fechar esta aba.', 400); }
    try {
        const r = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ code: u.searchParams.get('code'), client_id: id, client_secret: segredo, redirect_uri: REDIRECT, grant_type: 'authorization_code', code_verifier: verificador }).toString(),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.refresh_token) {
            console.error('Não veio refresh token.', j.error_description || j.error || `HTTP ${r.status}`, '\nRemova o acesso do app em myaccount.google.com/permissions e rode de novo.');
            return fim('Não foi possível concluir. Veja o terminal.', 500);
        }
        console.log('\nAutorizado. Escopos concedidos:', j.scope);
        console.log('\nGOOGLE_REFRESH_TOKEN (mostrado só agora, não repita em chat):\n' + j.refresh_token + '\n');
        fim('Pronto! Volte ao terminal e guarde o refresh token no ERP. Pode fechar esta aba.');
    } catch (e) {
        console.error('Falha ao trocar o código:', e.message);
        fim('Falha ao concluir. Veja o terminal.', 500);
    }
});

servidor.listen(PORTA, '127.0.0.1', () => {
    console.log('Abra este endereço no navegador, entre com a conta Google que organiza as reuniões e aceite:\n\n' + url + '\n');
});
