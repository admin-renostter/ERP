/**
 * Validade do certificado HTTPS (Onda 0).
 * Confere os domínios públicos (APP_PUBLIC_URL e CERT_DOMINIOS, separados por vírgula)
 * e avisa quando faltam menos de CERT_ALERTA_DIAS (padrão 20) para vencer.
 */
const tls = require('tls');
const Alertas = require('./alertas');
const Config = require('../config');

function dominios() {
    const lista = [];
    const add = (v) => {
        if (!v) return;
        try { const h = /^https?:\/\//i.test(v) ? new URL(v).hostname : v.trim(); if (h && !lista.includes(h)) lista.push(h); }
        catch (_) { /* ignora valor inválido */ }
    };
    add(Config.bruto('APP_PUBLIC_URL'));
    String(Config.texto('CERT_DOMINIOS')).split(',').forEach(add);
    return lista.filter(h => h !== 'localhost' && !/^127\./.test(h));
}

/** Lê a data de vencimento do certificado de um domínio. */
function lerValidade(host, porta = 443, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
        const s = tls.connect({ host, port: porta, servername: host, rejectUnauthorized: false, timeout: timeoutMs }, () => {
            const cert = s.getPeerCertificate();
            s.end();
            if (!cert || !cert.valid_to) return reject(new Error('certificado não informado'));
            resolve({ vence_em: new Date(cert.valid_to), emissor: cert.issuer && (cert.issuer.O || cert.issuer.CN) || null, autorizado: s.authorized });
        });
        s.on('timeout', () => { s.destroy(); reject(new Error('tempo esgotado')); });
        s.on('error', reject);
    });
}

async function verificar({ ler = lerValidade, agora = Date.now() } = {}) {
    const limite = Config.naoZero('CERT_ALERTA_DIAS');
    const resultado = [];
    for (const host of dominios()) {
        try {
            const v = await ler(host);
            const dias = Math.floor((v.vence_em.getTime() - agora) / 86400000);
            resultado.push({ host, dias, vence_em: v.vence_em.toISOString().slice(0, 10) });
            if (dias < limite) {
                await Alertas.alertar(`cert:${host}`, `Certificado HTTPS de ${host} vence em ${dias} dia(s)`,
                    `Vencimento: ${v.vence_em.toLocaleDateString('pt-BR')}.\n` +
                    `Na VPS, confira a renovação automática:\n  sudo certbot renew --dry-run\n  systemctl list-timers | grep certbot\n` +
                    `Depois da renovação: sudo systemctl reload nginx`);
            }
        } catch (e) {
            resultado.push({ host, erro: e.message });
            await Alertas.alertar(`cert:${host}:erro`, `Não foi possível conferir o certificado de ${host}`, e.message);
        }
    }
    return resultado;
}

module.exports = { verificar, dominios, lerValidade };
