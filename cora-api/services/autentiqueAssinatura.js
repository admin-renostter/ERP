'use strict';
/**
 * Assinatura dos webhooks da Autentique, uma regra so para os quatro pontos que a usam
 * (rh-autentique-webhook, contratos-autentique-webhook, autentique-webhook e webhooks-signature).
 *
 * Antes cada rota tinha a sua copia: o webhook antigo comparava com JSON.stringify(req.body)
 * (o texto reserializado quase nunca bate com o que a Autentique assinou), com comparacao de
 * texto comum, e aceitava qualquer chamada quando o segredo nao estava configurado, ate em producao.
 *
 * Regra unica:
 *  - HMAC-SHA256 em hexadecimal do corpo BRUTO, no cabecalho x-autentique-signature (aceita "sha256=");
 *  - comparacao em tempo constante;
 *  - sem segredo configurado: so passa fora de producao (dev e testes);
 *  - o segredo e lido a cada chamada, entao trocar AUTENTIQUE_WEBHOOK_SECRET vale sem reiniciar.
 */
const crypto = require('crypto');
const Config = require('../config');

function segredo() {
    return Config.texto('AUTENTIQUE_WEBHOOK_SECRET') || null;
}

/** Cabecalho da assinatura, nos dois nomes que a Autentique e o n8n usam. */
function cabecalho(req) {
    return (req && req.headers && (req.headers['x-autentique-signature'] || req.headers['x-signature'])) || '';
}

/** Corpo bruto da requisicao; sem ele (rota montada sem o parser global), o JSON reserializado. */
function corpoBruto(req) {
    if (req && req.rawBody != null) return req.rawBody;
    return JSON.stringify((req && req.body) || {});
}

/**
 * Confere a assinatura e diz o motivo quando falha.
 * @returns {{ ok: boolean, dev?: boolean, erro?: string }}
 */
function verificar(raw, assinatura) {
    const chave = segredo();
    if (!chave) {
        if (Config.emProducao()) return { ok: false, erro: 'AUTENTIQUE_WEBHOOK_SECRET não configurado' };
        return { ok: true, dev: true };
    }
    const recebida = String(assinatura || '').replace(/^sha256=/, '').trim();
    if (!recebida) return { ok: false, erro: 'Signature ausente' };
    if (!/^[0-9a-f]+$/i.test(recebida)) return { ok: false, erro: 'Assinatura inválida' };
    const esperada = crypto.createHmac('sha256', chave).update(raw).digest();
    const informada = Buffer.from(recebida, 'hex');
    if (informada.length !== esperada.length) return { ok: false, erro: 'Tamanho inválido' };
    if (!crypto.timingSafeEqual(esperada, informada)) return { ok: false, erro: 'Assinatura inválida' };
    return { ok: true };
}

/** Atalho booleano. */
function assinaturaValida(raw, assinatura) {
    return verificar(raw, assinatura).ok;
}

/** Ha segredo configurado? (usado pelo healthcheck do webhook antigo) */
function temSegredo() {
    return !!segredo();
}

module.exports = { verificar, assinaturaValida, cabecalho, corpoBruto, temSegredo };
