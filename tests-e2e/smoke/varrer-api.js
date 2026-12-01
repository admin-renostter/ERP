// CI: chama TODAS as rotas GET da API logado como superadmin e falha se alguma responder 5xx.
// Pega SQL que o Postgres recusa (tipo texto × data, coluna inexistente, GROUP BY...) mesmo com
// o banco vazio, porque o Postgres confere a consulta antes de executar.
// Uso: BASE_URL=... SMOKE_EMAIL=... SMOKE_SENHA=... ROTAS_ARQUIVO=... node tests-e2e/smoke/varrer-api.js
const fs = require('fs');
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
// Dependem de serviço externo/credencial que o CI não tem (banco Cora, integração do RH com n8n,
// índice IPCA do Banco Central).
const IGNORAR = [/^\/api\/contratos\/indice\//, /^\/api\/cora\//, /^\/api\/cobrancas\/(extrato|notificacoes|sync)/, /^\/api\/rh\/integracao\//, /^\/api\/bancos\/teste/];
const PULAR = /\/(mcp|stream|sse|events)\b|^\/health/;

(async () => {
    const rotas = JSON.parse(fs.readFileSync(process.env.ROTAS_ARQUIVO, 'utf8')).filter((r) => r.m === 'get');
    const login = await (await fetch(BASE + '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: process.env.SMOKE_EMAIL, password: process.env.SMOKE_SENHA }),
    })).json();
    if (!login.accessToken) throw new Error('login falhou: ' + (login.error || '?'));
    const H = { Authorization: 'Bearer ' + login.accessToken };
    const vistos = new Set();
    const erros = [];
    for (const { p } of rotas) {
        if (!p.startsWith('/api/') || PULAR.test(p) || /[*(]/.test(p)) continue;
        const url = p.replace(/:(\w+)/g, (_, k) => (/ano/i.test(k) ? '2026' : /mes/i.test(k) ? '12' : 'x1'));
        if (vistos.has(url) || IGNORAR.some((re) => re.test(url))) continue;
        vistos.add(url);
        try {
            const r = await fetch(BASE + url, { headers: H, signal: AbortSignal.timeout(20000) });
            if (r.status >= 500) erros.push(`${r.status} ${url}: ${(await r.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`);
        } catch (e) { erros.push(`sem resposta ${url}: ${e.message}`); }
    }
    if (erros.length) {
        console.error(`Varredura da API: ${erros.length} rota(s) com erro de servidor\n - ` + erros.join('\n - '));
        process.exit(1);
    }
    console.log(`Varredura da API ok: ${vistos.size} rotas GET sem erro de servidor.`);
})().catch((e) => { console.error(e); process.exit(1); });
