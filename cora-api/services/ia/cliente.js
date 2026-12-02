/**
 * IA do ERP: uma porta só para os modelos de linguagem (FreeLLMAPI na rede interna).
 *
 *   const r = await IA.perguntar(db, {
 *       tarefa: 'chamado.classificar', usuario, tenant,
 *       sistema: 'Você classifica chamados…', texto: 'Cliente diz que…',
 *       json: true, mascara: { nomes: [cliente.nome] },
 *   });
 *   // r = { texto, json, modelo, ms }
 *
 * - Desligada por padrão (IA_ATIVA=true liga). Sem IA, as telas seguem funcionando sem a sugestão.
 * - Dados pessoais são mascarados antes de sair e restaurados na volta.
 * - Cada chamada fica em ia_uso (sem o texto): tarefa, modelo, tempo, tokens, erro.
 * - Limite por usuário por hora (IA_LIMITE_HORA).
 */
const crypto = require('crypto');
const { criarMascara } = require('./mascara');

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}

const config = () => ({
    ativa: String(process.env.IA_ATIVA || '').toLowerCase() === 'true',
    url: String(process.env.IA_URL || 'http://erp-ia:3001/v1').replace(/\/+$/, ''),
    chave: process.env.IA_API_KEY || '',
    modelo: process.env.IA_MODELO || 'auto',
    limiteHora: Math.max(1, Number(process.env.IA_LIMITE_HORA) || 60),
    timeoutMs: Math.max(3000, Number(process.env.IA_TIMEOUT_MS) || 60000),
});

let transporte = (url, opts) => fetch(url, opts);
/** Testes trocam a chamada HTTP. */
function _usarTransporte(f) { transporte = f || ((url, opts) => fetch(url, opts)); }

function disponivel() {
    const c = config();
    return c.ativa && !!c.chave;
}

/** Tira cercas ```json e texto em volta; devolve o primeiro objeto/lista JSON válido. */
function extrairJson(texto) {
    const s = String(texto || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '').trim();
    try { return JSON.parse(s); } catch (_) { /* segue */ }
    for (const [a, b] of [['{', '}'], ['[', ']']]) {
        const i = s.indexOf(a), j = s.lastIndexOf(b);
        if (i >= 0 && j > i) { try { return JSON.parse(s.slice(i, j + 1)); } catch (_) { /* segue */ } }
    }
    return null;
}

async function registrar(db, dados) {
    try {
        await db.dbRun(
            // criado_em vem do app (mesma conversão da consulta do limite, qualquer que seja o fuso do banco)
            `INSERT INTO ia_uso (id, tenant_id, tarefa, usuario_id, modelo, ok, ms, tokens_entrada, tokens_saida, mascarados, erro, criado_em)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [`ia_${crypto.randomBytes(8).toString('hex')}`, dados.tenant || 'tnt_default', dados.tarefa, dados.usuarioId || null, dados.modelo || null,
                dados.ok ? 1 : 0, dados.ms || 0, dados.tokensEntrada || null, dados.tokensSaida || null, dados.mascarados || 0,
                dados.erro ? String(dados.erro).slice(0, 300) : null, new Date()],
        );
    } catch (e) { console.warn('[ia] registro de uso falhou:', e.message); }
}

async function usosNaUltimaHora(db, usuarioId) {
    if (!usuarioId) return 0;
    const r = await db.dbGet(`SELECT COUNT(*) AS n FROM ia_uso WHERE usuario_id = ? AND criado_em >= ?`, [usuarioId, new Date(Date.now() - 3600000)]);
    return Number(r && r.n) || 0;
}

/**
 * Pergunta à IA. `texto` e `sistema` passam pela máscara; a resposta volta restaurada.
 * Com json=true, `json` traz o objeto (ou erro IA_RESPOSTA_INVALIDA se não vier JSON).
 */
async function perguntar(db, { tarefa, sistema = '', texto, json = false, mascara = {}, usuario = {}, tenant = 'tnt_default', maxTokens = 600, temperatura = 0.2, modelo = null, timeoutMs = null }) {
    const c = config();
    // prazo desta chamada: o menor entre o do .env e o pedido pela tarefa (telas interativas pedem menos)
    if (timeoutMs) c.timeoutMs = Math.max(3000, Math.min(c.timeoutMs, Number(timeoutMs) || c.timeoutMs));
    if (!c.ativa) throw erro('IA_DESLIGADA', 'A IA do ERP está desligada.', 503);
    if (!c.chave) throw erro('IA_SEM_CHAVE', 'A IA do ERP não está configurada (IA_API_KEY).', 503);
    if (!tarefa) throw erro('IA_SEM_TAREFA', 'Informe a tarefa.', 500);
    if (await usosNaUltimaHora(db, usuario.id) >= c.limiteHora) {
        throw erro('IA_LIMITE', `Limite de ${c.limiteHora} pedidos de IA por hora atingido. Tente mais tarde.`, 429);
    }
    const m = criarMascara(mascara);
    const mensagens = [];
    const usuarioMascarado = m.mascarar(texto);
    const regras = (m.total ? '\nMarcadores como [CLIENTE_1] ou [CNPJ_1] substituem dados reais: repita-os exatamente assim, com colchetes, sem traduzir nem trocar por outras palavras.' : '')
        + (json ? '\nResponda somente com JSON válido, sem texto antes ou depois.' : '');
    if (sistema || regras) mensagens.push({ role: 'system', content: m.mascarar(sistema) + regras });
    mensagens.push({ role: 'user', content: usuarioMascarado });
    const inicio = Date.now();
    const base = { tarefa, tenant, usuarioId: usuario.id, mascarados: m.total };
    let resposta;
    try {
        const r = await transporte(`${c.url}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.chave}` },
            // json: pede JSON ao roteador; modelo que ignora o formato é trocado por outro lá mesmo.
            // max_tokens com folga: modelos que "pensam" gastam parte da resposta raciocinando.
            body: JSON.stringify({
                model: modelo || c.modelo, messages: mensagens, max_tokens: Math.max(maxTokens, json ? 3000 : 1500), temperature: temperatura,
                ...(json ? { response_format: { type: 'json_object' } } : {}),
            }),
            signal: AbortSignal.timeout(c.timeoutMs),
        });
        const corpo = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(`HTTP ${r.status}: ${(corpo.error && (corpo.error.message || corpo.error)) || 'sem detalhe'}`);
        resposta = corpo;
    } catch (e) {
        const ms = Date.now() - inicio;
        const demorou = e.name === 'TimeoutError';
        await registrar(db, { ...base, ok: false, ms, erro: demorou ? 'tempo esgotado' : e.message });
        if (demorou) throw erro('IA_DEMOROU', `A IA demorou mais de ${Math.round(c.timeoutMs / 1000)} s para responder. Tente de novo ou use um atalho.`, 504);
        throw erro('IA_INDISPONIVEL', 'A IA não respondeu agora. Tente de novo em instantes.', 502);
    }
    const ms = Date.now() - inicio;
    const bruto = String((resposta.choices && resposta.choices[0] && resposta.choices[0].message && resposta.choices[0].message.content) || '');
    const limpo = bruto.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    const uso = resposta.usage || {};
    const out = { texto: m.restaurar(limpo), modelo: resposta.model || null, ms };
    if (json) {
        const obj = extrairJson(limpo);
        if (obj == null) {
            await registrar(db, { ...base, ok: false, ms, modelo: out.modelo, erro: 'resposta sem JSON' });
            throw erro('IA_RESPOSTA_INVALIDA', 'A IA respondeu fora do formato. Tente de novo.', 502);
        }
        out.json = m.restaurarTudo(obj);
    }
    await registrar(db, { ...base, ok: true, ms, modelo: out.modelo, tokensEntrada: uso.prompt_tokens, tokensSaida: uso.completion_tokens });
    return out;
}

/** Resumo para a tela de status (Admin). */
async function situacao(db) {
    const c = config();
    const desde = new Date(Date.now() - 24 * 3600000);
    const r = await db.dbGet(
        `SELECT COUNT(*) AS total, SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END) AS ok, AVG(CASE WHEN ok = 1 THEN ms END) AS ms_medio
         FROM ia_uso WHERE criado_em >= ?`, [desde],
    );
    const porTarefa = await db.dbAll(`SELECT tarefa, COUNT(*) AS total FROM ia_uso WHERE criado_em >= ? GROUP BY tarefa ORDER BY total DESC`, [desde]);
    const modelos = await db.dbAll(`SELECT modelo, COUNT(*) AS total FROM ia_uso WHERE criado_em >= ? AND ok = 1 GROUP BY modelo ORDER BY total DESC LIMIT 5`, [desde]);
    return {
        ativa: c.ativa, configurada: !!c.chave, modelo: c.modelo, limiteHora: c.limiteHora,
        ultimas24h: { total: Number(r && r.total) || 0, ok: Number(r && r.ok) || 0, msMedio: r && r.ms_medio ? Math.round(Number(r.ms_medio)) : null },
        porTarefa: porTarefa || [], modelos: modelos || [],
    };
}

module.exports = { perguntar, situacao, disponivel, extrairJson, _usarTransporte };
