#!/usr/bin/env node
/**
 * Gera os fluxos do n8n (n8n/workflows/*.json) — rode `node n8n/gerar-fluxos.js` depois de mudar algo aqui.
 * Nenhuma credencial fica nos arquivos: o segredo vem de $env.RH_EVENTS_SECRET no container do n8n.
 *
 * Cada fluxo: Webhook (POST /webhook/rh/<evento>) → confere a assinatura do ERP → chama o ERP
 * (rotas /api/rh/integracao/n8n/…, assinadas com o mesmo segredo). O ERP escolhe destinatários e textos
 * e só age se o contrato ainda estiver na situação certa — o n8n cuida de QUANDO.
 */
const fs = require('fs');
const path = require('path');

const VERIFICAR = `const crypto = require('crypto');
const segredo = $env.RH_EVENTS_SECRET;
const h = $json.headers || {};
const ts = Number(h['x-rh-timestamp']);
const corpo = JSON.stringify($json.body);
const esperado = segredo ? crypto.createHmac('sha256', segredo).update(ts + '\\n' + corpo).digest('hex') : '';
if (!segredo || !ts || Math.abs(Date.now() / 1000 - ts) > 600 || esperado !== h['x-rh-signature']) {
  throw new Error('Assinatura do ERP inválida — evento ignorado');
}
return [{ json: { evento: $json.body } }];`;

const chamada = (acao, corpo) => `const crypto = require('crypto');
const segredo = $env.RH_EVENTS_SECRET;
const base = ($env.ERP_INTERNAL_URL || 'http://erp-app:3000').replace(/\\/+$/, '');
const id = $('Conferir assinatura do ERP').first().json.evento.dados.contrato_id;
const caminho = '/api/rh/integracao/n8n/contratos/' + encodeURIComponent(id) + '/${acao}';
const corpo = JSON.stringify(${JSON.stringify(corpo)});
const ts = Math.floor(Date.now() / 1000);
const hash = crypto.createHash('sha256').update(corpo).digest('hex');
const sig = crypto.createHmac('sha256', segredo).update(ts + '\\nPOST\\n' + caminho + '\\n' + hash + '\\n\\n').digest('hex');
return [{ json: { url: base + caminho, corpo, ts: String(ts), sig } }];`;

let seq = 0;
const no = (name, type, typeVersion, parameters, extra = {}) => ({ id: `rh-${++seq}`, name, type, typeVersion, position: [0, 0], parameters, ...extra });
const webhook = (nome, caminho) => no(nome, 'n8n-nodes-base.webhook', 2, { httpMethod: 'POST', path: caminho, responseMode: 'onReceived', options: {} }, { webhookId: caminho.replace(/\//g, '-') });
const codigo = (nome, js) => no(nome, 'n8n-nodes-base.code', 2, { jsCode: js });
const http = (nome) => no(nome, 'n8n-nodes-base.httpRequest', 4.2, {
    method: 'POST', url: '={{ $json.url }}', sendHeaders: true,
    headerParameters: { parameters: [{ name: 'X-RH-Timestamp', value: '={{ $json.ts }}' }, { name: 'X-RH-Signature', value: '={{ $json.sig }}' }, { name: 'Content-Type', value: 'application/json' }] },
    sendBody: true, contentType: 'raw', rawContentType: 'application/json', body: '={{ $json.corpo }}',
    options: { timeout: 15000 },
}, { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 });
const esperar = (nome, dias) => no(nome, 'n8n-nodes-base.wait', 1.1, { resume: 'timeInterval', amount: dias, unit: 'days' }, { webhookId: `espera-${seq + 1}` });

/** id: fixo (16 caracteres) para `n8n publish:workflow --id=…` e para reimportar por cima. passos: lista de [rótulo, nó(s)] em sequência; cada chamada ao ERP vira "Assinar …" + "ERP: …". */
function fluxo(id, nome, entradas, passos) {
    seq = 0;
    const nodes = [];
    const ws = entradas.map(([rot, caminho]) => webhook(rot, caminho));
    nodes.push(...ws, codigo('Conferir assinatura do ERP', VERIFICAR));
    const connections = {};
    const ligar = (de, para) => { (connections[de] = connections[de] || { main: [[]] }).main[0].push({ node: para, type: 'main', index: 0 }); };
    ws.forEach((w) => ligar(w.name, 'Conferir assinatura do ERP'));
    let anterior = 'Conferir assinatura do ERP';
    for (const p of passos) {
        if (p.esperarDias) {
            const n = esperar(p.rotulo, p.esperarDias); nodes.push(n); ligar(anterior, n.name); anterior = n.name; continue;
        }
        const a = codigo(`Assinar: ${p.rotulo}`, chamada(p.acao, p.corpo || {}));
        const b = http(`ERP: ${p.rotulo}`);
        nodes.push(a, b); ligar(anterior, a.name); ligar(a.name, b.name); anterior = b.name;
    }
    nodes.forEach((n, i) => { n.position = [i * 240, 300]; });
    return { id, name: nome, nodes, connections, active: false, settings: { executionOrder: 'v1', timezone: 'America/Sao_Paulo', saveDataSuccessExecution: 'all' }, pinData: {}, meta: { origem: 'renostter-erp/n8n/gerar-fluxos.js' } };
}
const aviso = (rotulo, tipo) => ({ rotulo, acao: 'avisos', corpo: { tipo } });

const FLUXOS = {
    'rh-contratacao.json': fluxo('rhContratacao001', 'RH — contratação confirmada', [['Contratação confirmada', 'rh/contratacao-confirmada']], [
        { rotulo: 'gerar PDF do contrato', acao: 'gerar' }, aviso('avisar RH para revisar', 'revisar_rh')]),
    'rh-contrato-enviado.json': fluxo('rhContratoEnvi01', 'RH — contrato enviado para assinatura', [['Contrato enviado', 'rh/contrato-enviado']], [
        aviso('link de assinatura ao colaborador', 'assinatura_pendente'),
        { rotulo: 'Esperar 2 dias', esperarDias: 2 }, aviso('1º lembrete', 'lembrete'),
        { rotulo: 'Esperar mais 3 dias', esperarDias: 3 }, aviso('2º lembrete', 'lembrete'), aviso('avisar RH', 'lembrete_rh')]),
    'rh-contrato-assinado.json': fluxo('rhContratoAssi01', 'RH — contrato assinado', [['Contrato assinado', 'rh/contrato-assinado']], [
        aviso('boas-vindas', 'boas_vindas'), aviso('avisar gestor', 'aviso_gestor'), aviso('checklist de admissão ao RH', 'checklist_rh')]),
    'rh-contrato-encerrado.json': fluxo('rhContratoEnce01', 'RH — contrato recusado ou expirado', [['Contrato recusado', 'rh/contrato-recusado'], ['Contrato expirado', 'rh/contrato-expirado']], [
        aviso('avisar RH', 'contratacao_desfeita')]),
};

const dir = path.join(__dirname, 'workflows');
fs.mkdirSync(dir, { recursive: true });
for (const [arq, f] of Object.entries(FLUXOS)) fs.writeFileSync(path.join(dir, arq), JSON.stringify(f, null, 2) + '\n');
console.log('fluxos gerados:', Object.keys(FLUXOS).join(', '));
