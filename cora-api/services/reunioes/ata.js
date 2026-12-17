/**
 * Comercial integrado — Fase 2: a IA escreve a ata a partir da transcrição (ou das anotações).
 *
 * A ata tem nomes e dados de clientes, então NUNCA passa pela IA gratuita de terceiros do ERP (decisão de
 * 23/11/2026). Dois provedores possíveis (ATA_IA_PROVEDOR):
 *   local      modelo aberto rodando na própria VPS (Ollama, container erp-ia-local): sem custo e o texto
 *              não sai do servidor; mais lento e menos preciso — a revisão humana é obrigatória de qualquer jeito.
 *                ATA_IA_LOCAL_URL         padrão http://erp-ia-local:11434
 *                ATA_IA_LOCAL_MODELO      padrão qwen2.5:7b-instruct
 *                ATA_IA_LOCAL_CONTEXTO    padrão 32768 (tokens)
 *                ATA_IA_LOCAL_TIMEOUT_MIN padrão 60
 *   anthropic  (padrão) Claude pela API da Anthropic, chave PRÓPRIA do ERP (ANTHROPIC_API_KEY, termos comerciais).
 *                ATA_IA_MODELO      padrão claude-sonnet-5-5
 *                ANTHROPIC_VERSION  padrão 2023-06-01
 *                ATA_IA_TIMEOUT_S   padrão 120
 * Trocar de um para o outro = mudar ATA_IA_PROVEDOR no .env (e gravar a chave, no caso da Anthropic).
 * A IA só organiza o que foi dito: nada de preço, prazo ou compromisso que não esteja no texto. O resultado
 * passa por validação (formato fixo, tamanhos, datas) e sempre é revisado por uma pessoa antes de sair do ERP.
 */
let enviar = (url, opts) => fetch(url, opts);
function _usarFetch(f) { enviar = f || ((url, opts) => fetch(url, opts)); }

const provedor = () => (String(process.env.ATA_IA_PROVEDOR || 'anthropic').trim().toLowerCase() === 'local' ? 'local' : 'anthropic');
const configurada = () => provedor() === 'local' || !!process.env.ANTHROPIC_API_KEY;
const LIMITE_TEXTO = 400000; // ~100 mil tokens: uma reunião de várias horas
const LIMITE_TEXTO_LOCAL = 90000; // ~25 mil tokens: cabe no contexto do modelo local (cerca de 2 h de conversa)

function erro(codigo, msg, status = 503) { return Object.assign(new Error(msg), { code: codigo, status }); }

const INSTRUCOES = `Você é o assistente comercial da Renostter Climatização (instalação, manutenção de ar-condicionado e PMOC, em São Paulo e no ABC).
Recebe a transcrição (ou as anotações) de uma reunião comercial e devolve a ATA em JSON, em português do Brasil.

Regras:
- Use SOMENTE o que está no texto. Não invente nomes, números, preços, prazos, quantidades nem compromissos.
- Se algo não foi dito, deixe o campo vazio ([] ou null). Não preencha por suposição.
- Preço e desconto: só registre se foram ditos; nunca calcule nem sugira valores.
- "lado" de cada ação: "renostter" (o que a Renostter vai fazer) ou "cliente" (o que o cliente vai fazer).
- "prazo": data AAAA-MM-DD só quando o prazo foi dito; converta "terça", "sexta-feira" ou "semana que vem" pela PRIMEIRA data com esse dia no calendário informado, depois do dia da reunião. Sem prazo dito, null.
- Registre como ação tudo o que alguém se comprometeu a fazer (visita, envio, verificação, documento), com quem vai fazer.
- Inclua todos os participantes citados pelo nome, inclusive técnicos.
- Frases curtas e objetivas. O resumo tem no máximo 6 frases.
- Transcrição automática tem erros: corrija palavras óbvias pelo contexto, sem mudar o sentido.

Responda APENAS com o JSON, sem texto antes ou depois, neste formato:
{
  "resumo": "string",
  "participantes": [{"nome": "string", "empresa": "string|null", "papel": "string|null"}],
  "decisoes": ["string"],
  "acoes": [{"descricao": "string", "lado": "renostter|cliente", "responsavel": "string|null", "prazo": "AAAA-MM-DD|null"}],
  "proximos_passos": ["string"],
  "objecoes": ["string"],
  "pedido_proposta": {"pedido": true, "itens": ["string"], "observacoes": "string|null"},
  "levantamento": {"equipamentos": [{"tipo": "string", "quantidade": 0, "observacao": "string|null"}], "local": "string|null", "prazos": "string|null"}
}`;

// Formato exigido do modelo local (Ollama "format"): ele só consegue responder neste molde.
const ESQUEMA = {
    type: 'object',
    properties: {
        resumo: { type: 'string' },
        participantes: { type: 'array', items: { type: 'object', properties: { nome: { type: 'string' }, empresa: { type: ['string', 'null'] }, papel: { type: ['string', 'null'] } }, required: ['nome'] } },
        decisoes: { type: 'array', items: { type: 'string' } },
        acoes: { type: 'array', items: { type: 'object', properties: { descricao: { type: 'string' }, lado: { type: 'string', enum: ['renostter', 'cliente'] }, responsavel: { type: ['string', 'null'] }, prazo: { type: ['string', 'null'] } }, required: ['descricao', 'lado'] } },
        proximos_passos: { type: 'array', items: { type: 'string' } },
        objecoes: { type: 'array', items: { type: 'string' } },
        pedido_proposta: { type: 'object', properties: { pedido: { type: 'boolean' }, itens: { type: 'array', items: { type: 'string' } }, observacoes: { type: ['string', 'null'] } }, required: ['pedido'] },
        levantamento: { type: 'object', properties: { equipamentos: { type: 'array', items: { type: 'object', properties: { tipo: { type: 'string' }, quantidade: { type: ['integer', 'null'] }, observacao: { type: ['string', 'null'] } }, required: ['tipo'] } }, local: { type: ['string', 'null'] }, prazos: { type: ['string', 'null'] } } },
    },
    required: ['resumo', 'participantes', 'decisoes', 'acoes', 'proximos_passos', 'objecoes', 'pedido_proposta', 'levantamento'],
};

const txt = (v, max) => (v == null ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, max) || null);
const lista = (v, max, n) => (Array.isArray(v) ? v.map((x) => txt(x, max)).filter(Boolean).slice(0, n) : []);
const dataOk = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(`${v}T12:00:00Z`)) ? v : null);

/** Deixa a ata no formato fixo, com limites; serve para a resposta da IA e para a edição na tela. */
function normalizar(a) {
    a = a && typeof a === 'object' ? a : {};
    const pp = a.pedido_proposta && typeof a.pedido_proposta === 'object' ? a.pedido_proposta : {};
    const lv = a.levantamento && typeof a.levantamento === 'object' ? a.levantamento : {};
    return {
        resumo: txt(a.resumo, 2000) || '',
        participantes: (Array.isArray(a.participantes) ? a.participantes : []).slice(0, 30).map((p) => ({
            nome: txt(p && p.nome, 120), empresa: txt(p && p.empresa, 120), papel: txt(p && p.papel, 120),
        })).filter((p) => p.nome),
        decisoes: lista(a.decisoes, 500, 30),
        acoes: (Array.isArray(a.acoes) ? a.acoes : []).slice(0, 40).map((x) => ({
            descricao: txt(x && x.descricao, 255),
            lado: x && x.lado === 'cliente' ? 'cliente' : 'renostter',
            responsavel: txt(x && x.responsavel, 120),
            prazo: dataOk(x && x.prazo),
            ...(x && x.crm_tarefa_id ? { crm_tarefa_id: String(x.crm_tarefa_id).slice(0, 64) } : {}),
        })).filter((x) => x.descricao),
        proximos_passos: lista(a.proximos_passos, 500, 30),
        objecoes: lista(a.objecoes, 500, 30),
        pedido_proposta: { pedido: pp.pedido === true, itens: lista(pp.itens, 300, 40), observacoes: txt(pp.observacoes, 1000), ...(pp.crm_tarefa_id ? { crm_tarefa_id: String(pp.crm_tarefa_id).slice(0, 64) } : {}) },
        levantamento: {
            equipamentos: (Array.isArray(lv.equipamentos) ? lv.equipamentos : []).slice(0, 60).map((e) => ({
                tipo: txt(e && e.tipo, 160), quantidade: Number.isFinite(Number(e && e.quantidade)) && Number(e.quantidade) > 0 ? Math.round(Number(e.quantidade)) : null,
                observacao: txt(e && e.observacao, 300),
            })).filter((e) => e.tipo),
            local: txt(lv.local, 300), prazos: txt(lv.prazos, 300),
        },
    };
}

function extrairJson(texto) {
    const s = String(texto || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const i = s.indexOf('{'); const f = s.lastIndexOf('}');
    if (i < 0 || f <= i) throw erro('ATA_FORMATO', 'A IA não devolveu a ata no formato esperado.', 502);
    try { return JSON.parse(s.slice(i, f + 1)); } catch (_) { throw erro('ATA_FORMATO', 'A IA não devolveu a ata no formato esperado.', 502); }
}

const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

/** Calendário das 3 semanas seguintes à reunião: a IA (sobretudo a local) erra a conta de "terça que vem". */
function calendario(dataIso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dataIso || ''))) return null;
    const base = Date.parse(`${dataIso}T12:00:00Z`);
    if (isNaN(base)) return null;
    const dias = [];
    for (let i = 0; i <= 21; i++) {
        const d = new Date(base + i * 864e5);
        dias.push(`${DIAS[d.getUTCDay()]} ${d.toISOString().slice(0, 10)}${i === 0 ? ' (dia da reunião)' : ''}`);
    }
    return `Calendário para converter prazos ditos ("terça", "sexta", "semana que vem") em data: ${dias.join('; ')}.`;
}

function cabecalho(contexto) {
    return [
        `Data da reunião: ${contexto.data ? `${contexto.data} (${DIAS[new Date(Date.parse(`${contexto.data}T12:00:00Z`)).getUTCDay()] || ''})` : 'não informada'}`,
        calendario(contexto.data),
        contexto.titulo ? `Assunto: ${contexto.titulo}` : null,
        contexto.cliente ? `Cliente: ${contexto.cliente}` : null,
        contexto.modalidade ? `Modalidade: ${contexto.modalidade}` : null,
        contexto.responsavel ? `Responsável pela reunião (Renostter): ${contexto.responsavel}` : null,
        contexto.participantes ? `Participantes informados: ${contexto.participantes}` : null,
        contexto.anotacoes ? 'Atenção: o texto abaixo são ANOTAÇÕES feitas à mão (reunião sem gravação).' : null,
    ].filter(Boolean).join('\n');
}

async function chamar(url, opts, segundos, nomeIa) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), segundos * 1000);
    try {
        return await enviar(url, { ...opts, signal: ctl.signal });
    } catch (e) {
        throw erro('ATA_IA_INDISPONIVEL', e.name === 'AbortError' ? 'A IA demorou demais para escrever a ata.' : `${nomeIa} fora do ar (${e.message}).`);
    } finally { clearTimeout(t); }
}

async function gerarAnthropic(conteudo) {
    const r = await chamar('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': process.env.ANTHROPIC_VERSION || '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: process.env.ATA_IA_MODELO || 'claude-sonnet-5-5', max_tokens: 4000, system: INSTRUCOES, messages: [{ role: 'user', content: conteudo }] }),
    }, Number(process.env.ATA_IA_TIMEOUT_S) || 120, 'IA das atas');
    const bruto = await r.text().catch(() => '');
    let j = null; try { j = JSON.parse(bruto); } catch (_) { j = null; }
    if (!r.ok) throw erro(r.status === 401 ? 'ATA_IA_CHAVE' : 'ATA_IA_ERRO', `A IA das atas respondeu ${r.status}${j && j.error && j.error.message ? `: ${String(j.error.message).slice(0, 200)}` : ''}.`, 502);
    const texto = j && Array.isArray(j.content) ? j.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : '';
    return { ata: normalizar(extrairJson(texto)), modelo: (j && j.model) || process.env.ATA_IA_MODELO || 'claude-sonnet-5-5', uso: j && j.usage ? { entrada: j.usage.input_tokens, saida: j.usage.output_tokens } : null };
}

async function gerarLocal(conteudo) {
    const base = String(process.env.ATA_IA_LOCAL_URL || 'http://erp-ia-local:11434').replace(/\/+$/, '');
    const modelo = process.env.ATA_IA_LOCAL_MODELO || 'qwen2.5:7b-instruct';
    const r = await chamar(`${base}/api/chat`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            // stream: o Node desiste de esperar o cabeçalho da resposta após 5 min (undici); com stream a resposta
            // começa na hora e chega aos pedaços enquanto o modelo escreve (no CPU, ~2 palavras por segundo).
            model: modelo, stream: true, format: ESQUEMA, keep_alive: '10m',
            options: { temperature: 0.2, num_ctx: Number(process.env.ATA_IA_LOCAL_CONTEXTO) || 32768, num_predict: 3000 },
            messages: [{ role: 'system', content: INSTRUCOES }, { role: 'user', content: conteudo }],
        }),
    }, (Number(process.env.ATA_IA_LOCAL_TIMEOUT_MIN) || 60) * 60, 'IA local das atas');
    const bruto = await r.text().catch(() => '');
    // resposta em linhas JSON (NDJSON): cada linha traz um pedaço do texto; a última, done=true e os números
    const linhas = bruto.split('\n').map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
    const falha = linhas.find((l) => l.error);
    if (!r.ok || falha) throw erro('ATA_IA_ERRO', `A IA local das atas respondeu ${r.status}${falha ? `: ${String(falha.error).slice(0, 200)}` : ''}.`, 502);
    const texto = linhas.map((l) => (l.message && l.message.content) || '').join('');
    const j = linhas.find((l) => l.done) || linhas[linhas.length - 1] || null;
    return {
        ata: normalizar(extrairJson(texto)), modelo: `local:${(j && j.model) || modelo}`,
        uso: j ? { entrada: j.prompt_eval_count || null, saida: j.eval_count || null, segundos: j.total_duration ? Math.round(j.total_duration / 1e9) : null } : null,
    };
}

/** Gera a ata. `contexto`: { data, titulo, cliente, modalidade, responsavel, participantes } (texto livre). */
async function gerar(texto, contexto = {}) {
    if (!configurada()) throw erro('ATA_IA_DESLIGADA', 'Falta a chave da IA das atas (ANTHROPIC_API_KEY no servidor) ou ATA_IA_PROVEDOR=local.');
    const local = provedor() === 'local';
    const bruto = String(texto || '');
    if (!bruto.trim()) throw erro('ATA_SEM_TEXTO', 'Não há texto para gerar a ata.', 400);
    const limite = local ? LIMITE_TEXTO_LOCAL : LIMITE_TEXTO;
    const corte = bruto.length > limite ? '\n[Texto cortado: a reunião passou do tamanho que a IA consegue ler de uma vez. Revise o final.]' : '';
    const conteudo = `${cabecalho(contexto)}\n\n--- TEXTO DA REUNIÃO ---\n${bruto.slice(0, limite)}${corte}\n--- FIM ---`;
    return local ? gerarLocal(conteudo) : gerarAnthropic(conteudo);
}

module.exports = { gerar, normalizar, configurada, provedor, calendario, INSTRUCOES, ESQUEMA, _usarFetch };
