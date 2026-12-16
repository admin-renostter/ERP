/**
 * Comercial integrado — Fase 2: a IA escreve a ata a partir da transcrição (ou das anotações).
 *
 * Claude pela API da Anthropic, chave PRÓPRIA do ERP (ANTHROPIC_API_KEY, termos comerciais): a ata tem nomes
 * e dados de clientes, então não passa pela IA gratuita do ERP (decisão de 23/11/2026).
 *   ATA_IA_MODELO      padrão claude-sonnet-5-5
 *   ANTHROPIC_VERSION  padrão 2023-06-01
 *   ATA_IA_TIMEOUT_S   padrão 120
 * A IA só organiza o que foi dito: nada de preço, prazo ou compromisso que não esteja no texto. O resultado
 * passa por validação (formato fixo, tamanhos, datas) e sempre é revisado por uma pessoa antes de sair do ERP.
 */
let enviar = (url, opts) => fetch(url, opts);
function _usarFetch(f) { enviar = f || ((url, opts) => fetch(url, opts)); }

const configurada = () => !!process.env.ANTHROPIC_API_KEY;
const LIMITE_TEXTO = 400000; // ~100 mil tokens: uma reunião de várias horas

function erro(codigo, msg, status = 503) { return Object.assign(new Error(msg), { code: codigo, status }); }

const INSTRUCOES = `Você é o assistente comercial da Renostter Climatização (instalação, manutenção de ar-condicionado e PMOC, em São Paulo e no ABC).
Recebe a transcrição (ou as anotações) de uma reunião comercial e devolve a ATA em JSON, em português do Brasil.

Regras:
- Use SOMENTE o que está no texto. Não invente nomes, números, preços, prazos, quantidades nem compromissos.
- Se algo não foi dito, deixe o campo vazio ([] ou null). Não preencha por suposição.
- Preço e desconto: só registre se foram ditos; nunca calcule nem sugira valores.
- "lado" de cada ação: "renostter" (o que a Renostter vai fazer) ou "cliente" (o que o cliente vai fazer).
- "prazo": data AAAA-MM-DD só quando o prazo foi dito; converta expressões como "sexta-feira" ou "semana que vem" usando a data da reunião. Sem prazo dito, null.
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
        pedido_proposta: { pedido: pp.pedido === true, itens: lista(pp.itens, 300, 40), observacoes: txt(pp.observacoes, 1000) },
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

/** Gera a ata. `contexto`: { data, titulo, cliente, modalidade, responsavel, participantes } (texto livre). */
async function gerar(texto, contexto = {}) {
    if (!configurada()) throw erro('ATA_IA_DESLIGADA', 'Falta a chave da IA das atas (ANTHROPIC_API_KEY no servidor).');
    const corpoTexto = String(texto || '').slice(0, LIMITE_TEXTO);
    if (!corpoTexto.trim()) throw erro('ATA_SEM_TEXTO', 'Não há texto para gerar a ata.', 400);
    const cab = [
        `Data da reunião: ${contexto.data || 'não informada'}`,
        contexto.titulo ? `Assunto: ${contexto.titulo}` : null,
        contexto.cliente ? `Cliente: ${contexto.cliente}` : null,
        contexto.modalidade ? `Modalidade: ${contexto.modalidade}` : null,
        contexto.responsavel ? `Responsável pela reunião (Renostter): ${contexto.responsavel}` : null,
        contexto.participantes ? `Participantes informados: ${contexto.participantes}` : null,
        contexto.anotacoes ? 'Atenção: o texto abaixo são ANOTAÇÕES feitas à mão (reunião sem gravação).' : null,
    ].filter(Boolean).join('\n');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), (Number(process.env.ATA_IA_TIMEOUT_S) || 120) * 1000);
    let r;
    try {
        r = await enviar('https://api.anthropic.com/v1/messages', {
            method: 'POST', signal: ctl.signal,
            headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': process.env.ANTHROPIC_VERSION || '2023-06-01', 'content-type': 'application/json' },
            body: JSON.stringify({
                model: process.env.ATA_IA_MODELO || 'claude-sonnet-5-5',
                max_tokens: 4000, system: INSTRUCOES,
                messages: [{ role: 'user', content: `${cab}\n\n--- TEXTO DA REUNIÃO ---\n${corpoTexto}\n--- FIM ---` }],
            }),
        });
    } catch (e) {
        throw erro('ATA_IA_INDISPONIVEL', e.name === 'AbortError' ? 'A IA demorou demais para escrever a ata.' : `IA das atas fora do ar (${e.message}).`);
    } finally { clearTimeout(t); }
    const bruto = await r.text().catch(() => '');
    let j = null; try { j = JSON.parse(bruto); } catch (_) { j = null; }
    if (!r.ok) throw erro(r.status === 401 ? 'ATA_IA_CHAVE' : 'ATA_IA_ERRO', `A IA das atas respondeu ${r.status}${j && j.error && j.error.message ? `: ${String(j.error.message).slice(0, 200)}` : ''}.`, 502);
    const conteudo = j && Array.isArray(j.content) ? j.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : '';
    const ata = normalizar(extrairJson(conteudo));
    return { ata, modelo: (j && j.model) || process.env.ATA_IA_MODELO || 'claude-sonnet-5-5', uso: j && j.usage ? { entrada: j.usage.input_tokens, saida: j.usage.output_tokens } : null };
}

module.exports = { gerar, normalizar, configurada, INSTRUCOES, _usarFetch };
