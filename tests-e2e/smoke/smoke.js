// Smoke (CI): entra pela tela de login real e abre as telas principais.
// Falha se alguma tela tiver erro de JavaScript, bloqueio de CSP ou resposta 5xx da API.
// Uso: BASE_URL=http://127.0.0.1:3000 SMOKE_EMAIL=... SMOKE_SENHA=... node tests-e2e/smoke/smoke.js
const { chromium } = require('playwright');

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const TELAS = [
    'admin/dashboard.html', 'admin/tickets.html', 'admin/clients.html', 'admin/contracts.html',
    'admin/financeiro.html', 'admin/cobrancas.html', 'admin/inventory.html', 'admin/agenda.html',
    'admin/executivo.html', 'admin/pmoc.html', 'admin/leads.html', 'admin/users.html',
    'admin/auditoria.html', 'admin/seguranca.html', 'admin/rh-colaboradores.html',
    'admin/dispatch.html', 'admin/knowledge.html', 'admin/bi.html', 'admin/estoque.html', 'admin/sistema.html', 'admin/saude.html', 'admin/documentos.html', 'admin/pergunte.html',
    'tech/agenda.html', 'tech/pergunte.html', 'tech/seguranca.html',
];
const PUBLICAS = ['', 'login-admin.html', 'login-tecnico.html', 'login-cliente.html', 'portal/', 'avaliar.html', 'forgot-password.html'];

(async () => {
    const browser = await chromium.launch(process.env.SMOKE_CANAL ? { channel: process.env.SMOKE_CANAL } : {});
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    let atual = '';
    const problemas = [];
    page.on('pageerror', (e) => problemas.push(`${atual}: erro JS: ${e.message}`));
    page.on('console', (m) => {
        if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) problemas.push(`${atual}: CSP: ${m.text()}`);
    });
    page.on('response', (r) => {
        // Banco (Cora) precisa dos certificados de produção: no CI responde 500 por falta deles.
        if (/\/api\/(cobrancas\/extrato|cora\/)/.test(r.url())) return;
        if (r.status() >= 500 && r.url().includes('/api/')) problemas.push(`${atual}: ${r.status()} em ${r.url().replace(BASE, '')}`);
    });

    for (const p of PUBLICAS) {
        atual = '/crm/' + p;
        const r = await page.goto(`${BASE}/crm/${p}`, { waitUntil: 'networkidle' });
        if (!r || r.status() !== 200) problemas.push(`${atual}: HTTP ${r && r.status()}`);
    }

    // Login pela tela de verdade
    atual = 'login';
    await page.goto(`${BASE}/crm/login-admin.html`, { waitUntil: 'networkidle' });
    await page.fill('input[type=email], input[name=email], #email', process.env.SMOKE_EMAIL);
    await page.fill('input[type=password]', process.env.SMOKE_SENHA);
    await Promise.all([
        page.waitForURL(/\/crm\/admin\//, { timeout: 20000 }),
        page.press('input[type=password]', 'Enter'),
    ]).catch((e) => problemas.push(`login: não chegou ao painel (${e.message.split('\n')[0]})`));

    for (const t of TELAS) {
        atual = '/crm/' + t;
        const r = await page.goto(`${BASE}/crm/${t}`, { waitUntil: 'networkidle' });
        if (!r || r.status() !== 200) problemas.push(`${atual}: HTTP ${r && r.status()}`);
        if (/\/crm\/(index\.html)?$/.test(new URL(page.url()).pathname)) problemas.push(`${atual}: voltou para o login`);
    }
    await browser.close();

    if (problemas.length) {
        console.error(`Smoke: ${problemas.length} problema(s)\n - ` + problemas.join('\n - '));
        process.exit(1);
    }
    console.log(`Smoke ok: ${PUBLICAS.length} telas públicas e ${TELAS.length} telas internas sem erro.`);
})().catch((e) => { console.error(e); process.exit(1); });
