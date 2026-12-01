// CI: chama as rotas que gravam (POST/PUT/PATCH/DELETE) com corpo vazio e ids inexistentes, logado
// como superadmin, num banco descartável e sem credenciais externas. Rota bem feita responde 4xx
// (validação, não encontrado); 5xx = quebra com entrada inválida (erro não tratado, SQL errado).
// Uso: BASE_URL=... SMOKE_EMAIL=... SMOKE_SENHA=... ROTAS_ARQUIVO=... node tests-e2e/smoke/varrer-escrita.js
const fs = require('fs');
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
// Fora da varredura: sessão/login (revogaria o próprio token), webhooks (assinatura própria),
// rotinas e sincronizações (chamam bancos/serviços de fora), integrações com credencial externa.
const PULAR = [
    /^\/api\/auth\//, /^\/api\/webhooks\//, /\/webhook(\/|$)/, /^\/api\/rotinas\//, /^\/api\/cora\//,
    /^\/api\/cobrancas\/(sync|notificacoes|webhook)/, /^\/api\/rh\/integracao\//, /^\/api\/bancos\/(sync|teste)/,
    /^\/mcp/, /^\/api\/tenants\b/, /^\/api\/lgpd\b/,
];
// Respostas 5xx aceitas: dependem de serviço externo que o CI não tem. 503 = recurso desligado por
// configuração (S3, IA) e também é aceito.
const EXTERNO = /Cora|Asaas|Autentique|credencia|certificad|gateway|ECONNREFUSED|fetch failed|n8n|LLM|roteador de IA/i;
const ORDEM = { post: 0, put: 1, patch: 2, delete: 3 };

(async () => {
    const rotas = JSON.parse(fs.readFileSync(process.env.ROTAS_ARQUIVO, 'utf8'))
        .filter((r) => r.m in ORDEM && r.p.startsWith('/api/') && !/[*(]/.test(r.p) && !PULAR.some((re) => re.test(r.p)))
        .sort((a, b) => ORDEM[a.m] - ORDEM[b.m]);
    const login = await (await fetch(BASE + '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: process.env.SMOKE_EMAIL, password: process.env.SMOKE_SENHA }),
    })).json();
    if (!login.accessToken) throw new Error('login falhou: ' + (login.error || '?'));
    const H = { Authorization: 'Bearer ' + login.accessToken, 'Content-Type': 'application/json' };
    const vistos = new Set();
    const erros = []; const externos = []; const contagem = {};
    for (const { m, p } of rotas) {
        const url = p.replace(/:(\w+)/g, (_, k) => (/ano/i.test(k) ? '2026' : /mes/i.test(k) ? '12' : 'x1'));
        const chave = m + ' ' + url;
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        try {
            const r = await fetch(BASE + url, { method: m.toUpperCase(), headers: H, body: m === 'delete' ? undefined : '{}', signal: AbortSignal.timeout(20000) });
            const faixa = Math.floor(r.status / 100) + 'xx';
            contagem[faixa] = (contagem[faixa] || 0) + 1;
            if (r.status >= 500 && r.status !== 503) {
                const txt = (await r.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 220);
                (EXTERNO.test(txt) ? externos : erros).push(`${r.status} ${m.toUpperCase()} ${url}: ${txt}`);
            }
        } catch (e) { erros.push(`sem resposta ${m.toUpperCase()} ${url}: ${e.message}`); }
    }
    console.log(`Varredura de escrita: ${vistos.size} rotas; respostas ${JSON.stringify(contagem)}`);
    if (externos.length) console.log(`Dependem de serviço externo (aceitas):\n - ${externos.join('\n - ')}`);
    if (erros.length) {
        console.error(`${erros.length} rota(s) quebram com entrada inválida:\n - ` + erros.join('\n - '));
        process.exit(1);
    }
})().catch((e) => { console.error(e); process.exit(1); });
