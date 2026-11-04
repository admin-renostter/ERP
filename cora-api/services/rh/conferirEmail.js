/**
 * Confere se um e-mail parece digitado errado, antes de mandar o contrato para assinatura.
 * Não bloqueia nada: só gera um aviso para quem vai enviar confirmar.
 *  - domínio parecido com um provedor comum (gmial.com, hotmal.com, outlok.com…);
 *  - domínio que não recebe e-mail (sem MX nem endereço no DNS).
 */
const dns = require('dns').promises;

const COMUNS = ['gmail.com', 'hotmail.com', 'outlook.com', 'outlook.com.br', 'live.com', 'yahoo.com', 'yahoo.com.br',
    'icloud.com', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br', 'msn.com', 'hotmail.com.br'];

function distancia(a, b) {
    const m = a.length, n = b.length;
    const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
    }
    return d[m][n];
}

/** Só a parte que não depende de rede (testável). */
function dominioParecido(dominio) {
    const dom = String(dominio || '').toLowerCase();
    if (!dom || COMUNS.includes(dom)) return null;
    let melhor = null;
    for (const c of COMUNS) {
        const dist = distancia(dom, c);
        if (dist > 0 && dist <= 2 && (!melhor || dist < melhor.dist)) melhor = { dominio: c, dist };
    }
    return melhor ? melhor.dominio : null;
}

const comPrazo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms))]);

async function recebeEmail(dominio, { resolver = dns } = {}) {
    try {
        const mx = await comPrazo(resolver.resolveMx(dominio), 3000);
        if (mx && mx.length) return true;
    } catch (e) {
        if (!['ENOTFOUND', 'ENODATA', 'ESERVFAIL'].includes(e.code)) return null; // sem resposta: não dá para afirmar
    }
    try { const a = await comPrazo(resolver.resolve4(dominio), 3000); return !!(a && a.length); }
    catch (e) { return ['ENOTFOUND', 'ENODATA'].includes(e.code) ? false : null; }
}

async function conferirEmail(email, opcoes = {}) {
    const e = String(email || '').trim().toLowerCase();
    const [, dominio] = e.split('@');
    if (!dominio) return { suspeito: true, motivo: 'E-mail sem domínio.' };
    const parecido = dominioParecido(dominio);
    if (parecido) return { suspeito: true, motivo: `O domínio "${dominio}" parece um erro de digitação de "${parecido}".`, sugestao: e.replace(/@.*/, '@' + parecido) };
    const ok = await recebeEmail(dominio, opcoes);
    if (ok === false) return { suspeito: true, motivo: `O domínio "${dominio}" não recebe e-mails.` };
    return { suspeito: false };
}

module.exports = { distancia, dominioParecido, recebeEmail, conferirEmail };
