/**
 * IA-2 — Contratos. A IA só sugere; preço e texto legal nunca vêm dela.
 *
 *   sugerirRascunho(db, { contratoId, texto })  lê a conversa/anotação do negócio e propõe tipo, cobrança e
 *                                               itens do catálogo. Preço vem SEMPRE do catálogo (ou fica em branco).
 *   gerarResumo(db, { contratoId })             explica as cláusulas em linguagem simples para o cliente.
 *                                               Valor, vigência e itens vêm do banco, não da IA. Números que a IA
 *                                               citar e não existirem no contrato viram aviso para conferir.
 *   aprovarResumo(db, { contratoId, usuario })  Admin confere e libera para o portal.
 *   resumoParaPortal(db, { contratoId })        só o resumo aprovado e ainda igual ao contrato atual.
 */
const crypto = require('crypto');
const IA = require('./cliente');
const Catalogo = require('../contratos/catalogo');
const Modelos = require('../contratos/modelos');

const FREQ = { monthly: 'mensal', quarterly: 'trimestral', semiannual: 'semestral', annual: 'anual', unique: 'pagamento único' };
const EM_ESTEIRA = ['Rascunho', 'Aguardando aprovação', 'Pronto para envio'];

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}
const corta = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** Impressão digital do texto do contrato. A data do dia ("São Paulo, 30 de novembro de 2026") sai da conta,
 * senão o resumo aprovado "envelheceria" sozinho na virada do dia. */
function digital(html, agora = new Date()) {
    let t = htmlParaTexto(html);
    for (const d of [Modelos.dataExtenso(agora), Modelos.dataBr(agora.toISOString())]) if (d) t = t.split(d).join('');
    return sha(t);
}
const arred = (n) => Math.round(n * 100) / 100;

async function contratoECliente(db, contratoId, tenant) {
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [contratoId, tenant, tenant]);
    if (!c) throw erro('NAO_ENCONTRADO', 'Contrato não encontrado.', 404);
    const cliente = c.cliente_id ? (await db.dbGet('SELECT * FROM clientes WHERE id = ?', [c.cliente_id])) || {} : {};
    return { c, cliente };
}

function mascaraDo(cliente) {
    return {
        nomes: [cliente.nome, cliente.fantasia].filter(Boolean),
        enderecos: [cliente.endereco].filter(Boolean),
        extras: [cliente.telefone, cliente.celular, cliente.email].filter(Boolean),
    };
}

/* ---------- rascunho a partir do texto do negócio ---------- */

/** Valida a proposta da IA contra o catálogo. Preço: só o do catálogo. */
function normalizarRascunho(j = {}, { tipos, servicos }) {
    const tipoOk = tipos.find((t) => t.slug === j.tipo_contrato && t.ativo);
    const servPorSlug = Object.fromEntries(servicos.filter((s) => s.ativo).map((s) => [s.slug, s]));
    const freqs = tipoOk ? (tipoOk.frequencias || []) : Object.keys(FREQ);
    const itens = (Array.isArray(j.itens) ? j.itens : []).slice(0, 20).map((i) => {
        const cat = servPorSlug[String(i && i.servico || '').trim()];
        const q = Number(String(i && i.quantidade != null ? i.quantidade : 1).replace(',', '.'));
        return {
            servico: cat ? cat.slug : null,
            nome: corta((i && i.nome) || (cat && cat.nome), 160),
            quantidade: Number.isFinite(q) && q > 0 ? arred(q) : 1,
            unidade: cat ? cat.unidade : corta(i && i.unidade, 20) || 'unidade',
            preco_unitario: cat && cat.preco_base != null ? Number(cat.preco_base) : null,
            desconto_pct: 0,
        };
    }).filter((i) => i.nome);
    return {
        tipo_contrato: tipoOk ? tipoOk.slug : null,
        frequencia_cobranca: freqs.includes(j.frequencia_cobranca) ? j.frequencia_cobranca : null,
        titulo: corta(j.titulo, 200) || null,
        itens,
        observacoes: corta(j.observacoes, 1500) || null,
        duvidas: (Array.isArray(j.duvidas) ? j.duvidas : []).map((x) => corta(x, 200)).filter(Boolean).slice(0, 5),
        fora_do_catalogo: itens.filter((i) => !i.servico).map((i) => i.nome),
    };
}

async function sugerirRascunho(db, { contratoId, texto, usuario = {}, tenant = 'tnt_default' }) {
    const { c, cliente } = await contratoECliente(db, contratoId, tenant);
    if (c.status !== 'Rascunho') throw erro('NAO_EDITAVEL', 'Só dá para preencher com IA um contrato em rascunho.', 409);
    const entrada = corta(texto, 6000);
    if (entrada.length < 15) throw erro('TEXTO_CURTO', 'Cole a conversa, a anotação do negócio ou a cotação (pelo menos uma frase).', 422);
    const tipos = await Catalogo.listar(db, 'tipos', tenant);
    const servicos = await Catalogo.listar(db, 'servicos', tenant);
    const sistema = [
        'Você monta rascunhos de contrato da Renostter (climatização: instalação, manutenção, PMOC, higienização).',
        'Leia o texto do negócio e proponha o contrato usando SOMENTE os códigos abaixo.',
        'Tipos de contrato (código: nome — cobranças aceitas):',
        ...tipos.filter((t) => t.ativo).map((t) => `- ${t.slug}: ${t.nome}${t.descricao ? ` (${corta(t.descricao, 120)})` : ''} — ${(t.frequencias || []).join(', ')}`),
        'Serviços do catálogo (código: nome, unidade):',
        ...servicos.filter((s) => s.ativo).map((s) => `- ${s.slug}: ${s.nome}, por ${s.unidade}`),
        'Cobranças: monthly (mensal), quarterly, semiannual, annual, unique (pagamento único).',
        'Formato: {"tipo_contrato": "código", "frequencia_cobranca": "...", "titulo": "curto",',
        '"itens": [{"servico": "código do catálogo ou null", "nome": "descrição curta", "quantidade": número}],',
        '"observacoes": "detalhes úteis do pedido (local, horários, equipamentos)", "duvidas": ["o que falta confirmar com o cliente"]}',
        'NÃO informe preços: o preço vem do catálogo. Quantidade = número de aparelhos/visitas citado no texto.',
        'Não invente o que o texto não diz; em caso de dúvida, coloque em "duvidas". Português do Brasil.',
    ].join('\n');
    const r = await IA.perguntar(db, { tarefa: 'contrato.rascunho', sistema, texto: entrada, json: true, mascara: mascaraDo(cliente), usuario, tenant, maxTokens: 900, temperatura: 0.1 });
    const s = normalizarRascunho(r.json, { tipos, servicos });
    if (!s.tipo_contrato && !s.itens.length) throw erro('IA_RESPOSTA_INVALIDA', 'A IA não conseguiu montar o rascunho com esse texto. Tente com mais detalhes.', 502);
    return { ...s, modelo: r.modelo, ms: r.ms };
}

/* ---------- resumo em linguagem simples ---------- */

function htmlParaTexto(html) {
    return String(html || '')
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<\/(p|div|h\d|li|tr)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
        .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n\s*\n+/g, '\n').trim();
}

/** Números citados pela IA (%, dias, R$, meses) que não aparecem no contrato: pedir conferência. */
function numerosSemFonte(pontos, fonte) {
    const norm = (s) => String(s).replace(/\s+/g, '').replace(/\./g, '').toLowerCase();
    const base = norm(fonte);
    const avisos = [];
    for (const p of pontos) {
        const achados = String(`${p.titulo} ${p.texto}`).match(/\d+(?:[.,]\d+)?/g) || [];
        for (const n of achados) {
            if (!base.includes(norm(n))) avisos.push(`"${p.titulo}": o número ${n} não aparece no contrato — confira.`);
        }
    }
    return [...new Set(avisos)].slice(0, 10);
}

/** Fatos do contrato (do banco, não da IA). */
function fatos(c) {
    let itens = [];
    try { itens = JSON.parse(c.itens_json || '[]'); } catch (_) { itens = []; }
    return {
        valor: Number(c.valor_mensal) || 0,
        cobranca: FREQ[c.frequencia_cobranca] || c.frequencia_cobranca || null,
        periodo: require('../contratos/valor').periodoTexto(c.frequencia_cobranca),
        inicio: c.data_inicio ? String(c.data_inicio).slice(0, 10) : null,
        fim: c.data_fim ? String(c.data_fim).slice(0, 10) : null,
        renova: !!Number(c.renovacao_automatica),
        sla_resposta_horas: c.sla_resposta_horas != null ? Number(c.sla_resposta_horas) : null,
        sla_resolucao_horas: c.sla_resolucao_horas != null ? Number(c.sla_resolucao_horas) : null,
        itens: itens.map((i) => ({ nome: i.nome, quantidade: i.quantidade, unidade: i.unidade })),
    };
}

async function gerarResumo(db, { contratoId, usuario = {}, tenant = 'tnt_default' }) {
    const { c, cliente } = await contratoECliente(db, contratoId, tenant);
    if (![...EM_ESTEIRA, 'Enviado'].includes(c.status)) throw erro('ESTADO_INVALIDO', 'O resumo é feito antes da assinatura (rascunho até enviado).', 409);
    const { html } = await Modelos.contratoParaHtml(db, tenant, contratoId);
    const texto = htmlParaTexto(html);
    const sistema = [
        'Você explica contratos da Renostter (climatização) para clientes leigos, em português do Brasil simples.',
        'Leia o contrato e escreva de 5 a 8 pontos curtos, cada um com título e 1 a 3 frases, cobrindo quando houver:',
        'o que está incluso e o que não está; como funciona a cobrança e o reajuste; atraso de pagamento (multa e juros);',
        'como cancelar e o aviso prévio; responsabilidades do cliente; garantia e prazo de atendimento.',
        'Regras: use SOMENTE o que está escrito no contrato; copie números exatamente como estão; não dê conselho jurídico;',
        'não prometa nada que o contrato não diga; se um tema não existir no contrato, não o mencione.',
        'Formato: {"pontos": [{"titulo": "…", "texto": "…"}]}',
    ].join('\n');
    const r = await IA.perguntar(db, { tarefa: 'contrato.resumo', sistema, texto: texto.slice(0, 14000), json: true, mascara: mascaraDo(cliente), usuario, tenant, maxTokens: 1500, temperatura: 0.1 });
    const pontos = (Array.isArray(r.json && r.json.pontos) ? r.json.pontos : [])
        .map((p) => ({ titulo: corta(p && p.titulo, 80), texto: corta(p && p.texto, 500) }))
        .filter((p) => p.titulo && p.texto).slice(0, 10);
    if (pontos.length < 2) throw erro('IA_RESPOSTA_INVALIDA', 'A IA não devolveu o resumo. Tente de novo.', 502);
    const resumo = { pontos, avisos: numerosSemFonte(pontos, texto), fonte_sha: digital(html), gerado_em: new Date().toISOString(), modelo: r.modelo || null, gerado_por: usuario.nome || null };
    await db.dbRun('UPDATE contratos SET resumo_cliente_json = ?, resumo_aprovado_em = NULL, resumo_aprovado_por = NULL WHERE id = ?', [JSON.stringify(resumo), contratoId]);
    return { ...resumo, fatos: fatos(c), aprovado: false, atual: true, ms: r.ms };
}

async function situacaoResumo(db, c, tenant) {
    let resumo = null;
    try { resumo = c.resumo_cliente_json ? JSON.parse(c.resumo_cliente_json) : null; } catch (_) { resumo = null; }
    if (!resumo) return null;
    let atual = false;
    try { atual = digital((await Modelos.contratoParaHtml(db, tenant, c.id)).html) === resumo.fonte_sha; } catch (_) { atual = false; }
    return { ...resumo, fatos: fatos(c), aprovado: !!c.resumo_aprovado_em, aprovado_em: c.resumo_aprovado_em || null, aprovado_por: c.resumo_aprovado_por || null, atual };
}

async function obterResumo(db, { contratoId, tenant = 'tnt_default' }) {
    const { c } = await contratoECliente(db, contratoId, tenant);
    return { disponivel: IA.disponivel(), resumo: await situacaoResumo(db, c, tenant) };
}

async function aprovarResumo(db, { contratoId, usuario = {}, tenant = 'tnt_default' }) {
    const { c } = await contratoECliente(db, contratoId, tenant);
    const s = await situacaoResumo(db, c, tenant);
    if (!s) throw erro('SEM_RESUMO', 'Gere o resumo antes de aprovar.', 409);
    if (!s.atual) throw erro('RESUMO_DESATUALIZADO', 'O contrato mudou depois do resumo. Gere o resumo de novo.', 409);
    await db.dbRun('UPDATE contratos SET resumo_aprovado_em = ?, resumo_aprovado_por = ? WHERE id = ?', [new Date(), usuario.nome || usuario.id || null, contratoId]);
    return obterResumo(db, { contratoId, tenant });
}

/** Portal: só aparece o resumo aprovado que ainda corresponde ao contrato. */
async function resumoParaPortal(db, { clienteId, contratoId }) {
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ? AND cliente_id = ?', [contratoId, clienteId]);
    if (!c || !c.resumo_aprovado_em) return null;
    const s = await situacaoResumo(db, c, c.tenant_id || 'tnt_default');
    if (!s || !s.atual) return null;
    return { pontos: s.pontos, fatos: s.fatos };
}

module.exports = { digital, sugerirRascunho, normalizarRascunho, gerarResumo, obterResumo, aprovarResumo, resumoParaPortal, htmlParaTexto, numerosSemFonte };
