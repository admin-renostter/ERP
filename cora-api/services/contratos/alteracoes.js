/**
 * Contratos, fase 4: alterações em contrato ATIVO.
 *
 *   aditivo   — muda serviços/valor (pode nascer de um pedido do cliente no portal)
 *   renovacao — prorroga a vigência (proposta da equipe; a automática fica só registrada)
 *   reajuste  — anual, pelo IPCA acumulado em 12 meses (Banco Central, série 433), conforme a cláusula
 *
 *   aguardando_aprovacao --aprovar (Admin)--> aguardando_cliente --aceite no portal--> aceito --vigência--> aplicado
 *                                         \-> (reajuste) aprovado: cliente é avisado ---------vigência--> aplicado
 *   cancelado (equipe) · recusado (cliente) · expirado (cliente não respondeu em 15 dias)
 *
 * O contrato assinado nunca é reescrito: cada mudança fica numa linha de contrato_alteracoes
 * com antes/depois e, para aditivo e renovação, o PDF do termo aceito (contrato_documentos tipo 'alteracao').
 */
const crypto = require('crypto');
const Esteira = require('./esteira');
const Valor = require('./valor');
const Catalogo = require('./catalogo');
const Config = require('../../config');

const PRAZO_CLIENTE_DIAS = 15;
const ANTECEDENCIA_REAJUSTE_DIAS = 30;
const ABERTOS = ['aguardando_aprovacao', 'aguardando_cliente', 'aprovado', 'aceito'];
const ROTULO = {
    aguardando_aprovacao: 'Aguardando aprovação', aguardando_cliente: 'Aguardando o cliente', aprovado: 'Aprovado (aguarda a data)',
    aceito: 'Aceito (aguarda a data)', aplicado: 'Aplicado', recusado: 'Recusado pelo cliente', cancelado: 'Cancelado', expirado: 'Expirado',
};
const TIPO_ROTULO = { aditivo: 'Termo aditivo', renovacao: 'Renovação', reajuste: 'Reajuste anual' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}
const arred = (n) => Math.round((Number(n) || 0) * 100) / 100;
const novoId = (p) => `${p}_${crypto.randomBytes(8).toString('hex')}`;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const iso = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const dataBr = (v) => (iso(v) ? iso(v).split('-').reverse().join('/') : '—');
const pct = (p) => `${Number(p).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const json = (s, padrao) => { try { return s ? JSON.parse(s) : padrao; } catch (_) { return padrao; } };

function somaMeses(dataIso, meses) {
    const [a, m, d] = iso(dataIso).split('-').map(Number);
    const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
    const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    alvo.setUTCDate(Math.min(d, ultimo));
    return alvo.toISOString().slice(0, 10);
}
const somaDias = (dataIso, dias) => { const x = new Date(`${iso(dataIso)}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + dias); return x.toISOString().slice(0, 10); };
const diasEntre = (a, b) => Math.round((new Date(`${iso(b)}T12:00:00Z`) - new Date(`${iso(a)}T12:00:00Z`)) / 86400000);

/* ---------- trocas para teste ---------- */

let carteiro = (m) => require('../Mailer').enviarEmail(m);
function _usarMailer(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }
async function enviarEmail(m) {
    try { return (await carteiro(m)) || { mode: 'log' }; }
    catch (e) { console.warn('[contratos] e-mail falhou:', e.message); return { mode: 'falhou' }; }
}

/** IPCA acumulado nos últimos 12 meses publicados (Banco Central, SGS 433). */
async function buscarIpcaPadrao() {
    // A API do Banco Central (atrás de CDN) às vezes responde 304 sem corpo para uma URL e 200 para
    // outra equivalente (dez/2026: /ultimos/12 e algumas faixas de data). Tenta formas equivalentes
    // da mesma consulta até vir a série.
    const br = (d) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
    const hoje = new Date(); const desde = br(new Date(Date.UTC(hoje.getUTCFullYear() - 1, hoje.getUTCMonth() - 3, 1)));
    const base = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados';
    const urls = [
        `${base}?formato=json&dataInicial=${desde}&dataFinal=31/12/${hoje.getUTCFullYear()}`,
        `${base}?formato=json&dataInicial=${desde}`,
        `${base}?formato=json&dataInicial=${desde}&dataFinal=${br(hoje)}`,
        `${base}/ultimos/12?formato=json`,
    ];
    let ultimoErro = null;
    for (const url of urls) {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 15000);
        try {
            const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store', headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' } });
            if (r.ok) { const serie = await r.json(); if (Array.isArray(serie) && serie.length) return serie; }
            ultimoErro = new Error(`Banco Central respondeu ${r.status}`);
        } catch (e) { ultimoErro = e; } finally { clearTimeout(t); }
    }
    throw ultimoErro || new Error('Banco Central sem resposta');
}
let buscarIpca = buscarIpcaPadrao;
function _usarIndice(f) { buscarIpca = f || buscarIpcaPadrao; }

const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
async function indiceIPCA() {
    const serie = await buscarIpca();
    if (!Array.isArray(serie) || serie.length < 12) throw new Error('série do IPCA incompleta');
    const meses = serie.slice(-12).map((x) => ({ data: String(x.data), valor: Number(String(x.valor).replace(',', '.')) }));
    if (meses.some((x) => !Number.isFinite(x.valor))) throw new Error('série do IPCA com valor inválido');
    const fator = meses.reduce((f, x) => f * (1 + x.valor / 100), 1);
    const rotulo = (d) => { const [, m, a] = d.split('/'); return `${MES[Number(m) - 1]}/${a}`; };
    return {
        nome: 'IPCA', acumulado: Math.round((fator - 1) * 10000) / 100,
        periodo: `${rotulo(meses[0].data)} a ${rotulo(meses[11].data)}`, fonte: 'Banco Central do Brasil (SGS 433)',
    };
}

function emailsEquipe() {
    const lista = String(Config.texto('CONTRATOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_REPRESENTANTE_EMAIL') || Config.texto('RH_REPRESENTANTE_EMAIL'))
        .split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter((s) => EMAIL_RE.test(s));
    return [...new Set(lista)];
}

function corpoEmail(titulo, paragrafos, botao) {
    const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:580px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p>
<h2 style="margin:4px 0 12px">${esc(titulo)}</h2>
${paragrafos.map((p) => `<p>${p}</p>`).join('\n')}
${botao ? `<p style="margin:24px 0"><a href="${esc(botao.url)}" style="background:#0088cc;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">${esc(botao.texto)}</a></p>` : ''}
</div>`;
    const text = [titulo, '', ...paragrafos.map((p) => p.replace(/<[^>]+>/g, '')), botao ? `\n${botao.texto}: ${botao.url}` : ''].join('\n');
    return { html, text };
}
const appUrl = () => String(Config.texto('APP_PUBLIC_URL')).replace(/\/+$/, '');

async function avisarEquipe(assunto, titulo, paragrafos, contratoId) {
    const para = emailsEquipe();
    if (!para.length) return { mode: 'sem_destinatario' };
    const botao = contratoId ? { url: `${appUrl()}/crm/admin/contrato.html?id=${encodeURIComponent(contratoId)}`, texto: 'Abrir o contrato' } : null;
    return enviarEmail({ to: para.join(','), subject: assunto, ...corpoEmail(titulo, paragrafos, botao) });
}

async function avisarCliente(db, contrato, assunto, titulo, paragrafos) {
    const cliente = contrato.cliente_id ? await db.dbGet('SELECT id, nome, email, telefone, celular FROM clientes WHERE id = ?', [contrato.cliente_id]) : null;
    if (!cliente) return { mode: 'sem_cliente' };
    let acesso;
    try { acesso = await require('./assinatura').garantirAcessoPortal(db, cliente); }
    catch (e) { return { mode: 'sem_email', erro: e.message }; }
    const portal = `${appUrl()}/crm/portal/`;
    const url = acesso.convite ? `${portal}#redefinir=${encodeURIComponent(acesso.convite)}` : portal;
    const extra = acesso.convite ? [`Para entrar, crie sua senha pelo botão abaixo (login: <b>${esc(acesso.usuario.email)}</b>).`] : [];
    const nome = String(cliente.nome || '').trim();
    const m = await enviarEmail({
        to: acesso.usuario.email, subject: assunto,
        ...corpoEmail(titulo, [`Olá${nome ? `, ${esc(nome)}` : ''}.`, ...paragrafos, ...extra], { url, texto: acesso.convite ? 'Criar senha e abrir o portal' : 'Abrir o Portal do Cliente' }),
    });
    return { ...m, para: acesso.usuario.email };
}

/* ---------- leitura ---------- */

async function contratoDoTenant(db, tenant, id) {
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [id, tenant, tenant]);
    if (!c) throw erro('CONTRATO_NAO_ENCONTRADO', 'Contrato não encontrado.', 404);
    return c;
}

function linhaParaSaida(r) {
    if (!r) return null;
    const d = json(r.dados_json, {});
    return {
        id: r.id, contrato_id: r.contrato_id, numero: r.numero, tipo: r.tipo, tipo_rotulo: TIPO_ROTULO[r.tipo], status: r.status, status_rotulo: ROTULO[r.status] || r.status,
        titulo: r.titulo, descricao: r.descricao, vigencia_em: iso(r.vigencia_em), antes: d.antes || {}, depois: d.depois || {}, indice: d.indice || null,
        aniversario: d.aniversario || null, pedido_id: r.pedido_id, criado_por_nome: r.criado_por_nome, criado_em: r.criado_em,
        aprovado_por_nome: r.aprovado_por_nome, aprovado_em: r.aprovado_em, enviado_em: r.enviado_em, enviado_para: r.enviado_para,
        aceite: json(r.aceite_json, null), motivo: r.motivo, aplicado_em: r.aplicado_em, tem_pdf: !!r.documento_id,
    };
}

async function buscarAlteracao(db, tenant, altId) {
    const r = await db.dbGet('SELECT * FROM contrato_alteracoes WHERE id = ? AND tenant_id = ?', [altId, tenant]);
    if (!r) throw erro('ALTERACAO_NAO_ENCONTRADA', 'Alteração não encontrada.', 404);
    return r;
}

function itensDo(contrato) { return Esteira.normalizarItens(json(contrato.itens_json, []), {}); }

function retratoDo(contrato) {
    return {
        valor: arred(contrato.valor_mensal), frequencia: contrato.frequencia_cobranca, periodo_texto: Valor.periodoTexto(contrato.frequencia_cobranca),
        data_fim: iso(contrato.data_fim), itens: itensDo(contrato),
    };
}

/** Data do próximo aniversário de reajuste (12 meses depois do último reajuste ou do início). */
function proximoAniversario(contrato, hoje) {
    const base = iso(contrato.reajuste_base_em) || iso(contrato.data_inicio);
    if (!base) return null;
    let alvo = somaMeses(base, 12);
    let n = 1;
    while (alvo < hoje && n < 50) { n++; alvo = somaMeses(base, 12 * n); }
    return alvo;
}

/* ---------- criar / editar ---------- */

async function servicosDoTenant(db, tenant) {
    const lista = await Catalogo.listar(db, 'servicos', tenant);
    return Object.fromEntries(lista.filter((s) => s.ativo !== false && Number(s.ativo) !== 0).map((s) => [s.slug, s]));
}

/** Calcula o "depois" a partir do pedido de mudança. Não grava. */
async function montarDepois(db, tenant, contrato, tipo, dados, indice) {
    const antes = retratoDo(contrato);
    if (tipo === 'aditivo') {
        if (!Array.isArray(dados.itens) || !dados.itens.length) throw erro('SEM_ITENS', 'Informe os serviços do contrato depois do aditivo.');
        const itens = Esteira.normalizarItens(dados.itens, await servicosDoTenant(db, tenant));
        if (itens.some((i) => i.preco_unitario == null)) throw erro('ITEM_SEM_PRECO', 'Todo serviço precisa de preço.');
        const valor = Esteira.somaItens(itens);
        const dataFim = dados.data_fim ? iso(dados.data_fim) : antes.data_fim;
        if (valor === antes.valor && JSON.stringify(itens) === JSON.stringify(antes.itens) && dataFim === antes.data_fim) throw erro('SEM_MUDANCA', 'O aditivo não muda nada no contrato.');
        return { antes, depois: { valor, itens, data_fim: dataFim } };
    }
    if (tipo === 'renovacao') {
        const dataFim = iso(dados.data_fim) || somaMeses(antes.data_fim || Esteira.hojeSP(), 12);
        if (antes.data_fim && dataFim <= antes.data_fim) throw erro('DATA_INVALIDA', 'A nova data de término precisa ser depois da atual.');
        const valor = dados.valor != null && dados.valor !== '' ? arred(String(dados.valor).replace(',', '.')) : antes.valor;
        if (!(valor >= 0)) throw erro('VALOR_INVALIDO', 'Valor inválido.');
        let itens = antes.itens;
        if (valor !== antes.valor && antes.valor > 0) itens = itens.map((i) => escalar(i, valor / antes.valor));
        return { antes, depois: { valor: itens.length ? Esteira.somaItens(itens) || valor : valor, itens, data_fim: dataFim } };
    }
    if (tipo === 'reajuste') {
        let p = dados.percentual != null && dados.percentual !== '' ? Number(String(dados.percentual).replace(',', '.')) : (indice ? indice.acumulado : null);
        if (p != null && !(p >= -50 && p <= 100)) throw erro('PERCENTUAL_INVALIDO', 'Percentual de reajuste fora do esperado.');
        if (p == null) return { antes, depois: { valor: null, itens: antes.itens, data_fim: antes.data_fim, percentual: null } };
        // índice negativo não reduz o preço: a cláusula fala em reajuste pela variação; reduzir é decisão comercial (aditivo)
        const aplicado = Math.max(0, p);
        const fator = 1 + aplicado / 100;
        const itens = antes.itens.map((i) => escalar(i, fator));
        const valor = itens.length ? Esteira.somaItens(itens) : arred(antes.valor * fator);
        return { antes, depois: { valor, itens, data_fim: antes.data_fim, percentual: aplicado, percentual_indice: p } };
    }
    throw erro('TIPO_INVALIDO', 'Tipo de alteração inválido.');
}

function escalar(item, fator) {
    const preco = arred(item.preco_unitario * fator);
    return { ...item, preco_unitario: preco, subtotal: arred(item.quantidade * preco * (100 - item.desconto_pct) / 100) };
}

async function proximoNumeroTermo(db, contratoId) {
    const r = await db.dbGet(`SELECT MAX(numero) AS n FROM contrato_alteracoes WHERE contrato_id = ? AND tipo IN ('aditivo', 'renovacao')`, [contratoId]);
    return (Number(r && r.n) || 0) + 1;
}

/**
 * Nova alteração (vai direto para "Aguardando aprovação").
 * dados: { tipo, titulo, descricao, itens (aditivo), data_fim, valor (renovação), percentual (reajuste), vigencia_em, pedido_id }
 */
async function criar(db, tenant, contratoId, dados = {}, usuario = {}, { indice = null, aniversario = null, agora = new Date() } = {}) {
    const c = await contratoDoTenant(db, tenant, contratoId);
    if (c.status !== 'Ativo') throw erro('CONTRATO_NAO_ATIVO', 'Só contrato ativo recebe aditivo, renovação ou reajuste.', 409);
    const tipo = String(dados.tipo || '');
    if (!TIPO_ROTULO[tipo]) throw erro('TIPO_INVALIDO', 'Tipo de alteração inválido.');
    const aberta = await db.dbGet(`SELECT id FROM contrato_alteracoes WHERE contrato_id = ? AND tipo = ? AND status IN (${ABERTOS.map(() => '?').join(',')})`, [contratoId, tipo, ...ABERTOS]);
    if (aberta) throw erro('JA_EXISTE', `Já existe ${TIPO_ROTULO[tipo].toLowerCase()} em andamento neste contrato.`, 409);
    const hoje = Esteira.hojeSP(agora);
    if (tipo === 'reajuste' && !indice && (dados.percentual == null || dados.percentual === '')) {
        try { indice = await indiceIPCA(); } catch (e) { indice = { nome: 'IPCA', acumulado: null, erro: e.message }; }
    }
    const { antes, depois } = await montarDepois(db, tenant, c, tipo, dados, indice);
    let vigencia = iso(dados.vigencia_em);
    if (!vigencia) vigencia = tipo === 'reajuste' ? (aniversario || proximoAniversario(c, hoje) || hoje) : tipo === 'renovacao' ? somaDias(antes.data_fim || hoje, 1) : hoje;
    if (vigencia < hoje && tipo !== 'reajuste') vigencia = hoje;
    let pedido = null;
    if (dados.pedido_id) {
        pedido = await db.dbGet(`SELECT * FROM contrato_pedidos WHERE id = ? AND tenant_id = ?`, [dados.pedido_id, tenant]);
        if (!pedido || pedido.status !== 'novo') throw erro('PEDIDO_INVALIDO', 'Pedido não encontrado ou já atendido.', 409);
        if (pedido.cliente_id !== c.cliente_id) throw erro('PEDIDO_INVALIDO', 'O pedido é de outro cliente.', 409);
    }
    const id = novoId('calt');
    const numero = tipo === 'reajuste' ? null : await proximoNumeroTermo(db, contratoId);
    const titulo = String(dados.titulo || '').trim().slice(0, 160)
        || (tipo === 'aditivo' ? `Termo aditivo nº ${numero}` : tipo === 'renovacao' ? `Renovação até ${dataBr(depois.data_fim)}` : `Reajuste anual de ${dataBr(vigencia)}`);
    const conteudo = { antes, depois, indice: tipo === 'reajuste' ? indice : null, aniversario: tipo === 'reajuste' ? vigencia : null };
    await db.dbRun(
        `INSERT INTO contrato_alteracoes (id, tenant_id, contrato_id, numero, tipo, status, titulo, descricao, dados_json, vigencia_em, pedido_id,
            criado_por, criado_por_nome, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, 'aguardando_aprovacao', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, tenant, contratoId, numero, tipo, titulo, dados.descricao ? String(dados.descricao).slice(0, 4000) : null, JSON.stringify(conteudo), vigencia,
            pedido ? pedido.id : null, usuario.id || null, usuario.nome || (usuario.sistema ? 'Rotina automática' : null), agora, agora],
    );
    if (pedido) await db.dbRun(`UPDATE contrato_pedidos SET status = 'virou_aditivo', alteracao_id = ?, contrato_id = COALESCE(contrato_id, ?), atualizado_em = ? WHERE id = ?`, [id, contratoId, agora, pedido.id]);
    await Esteira.registrarEvento(db, tenant, contratoId, `${tipo}_criado`, { usuario, nota: `${titulo}: aguardando aprovação.` });
    return linhaParaSaida(await buscarAlteracao(db, tenant, id));
}

async function editar(db, tenant, altId, dados = {}, usuario = {}, { agora = new Date() } = {}) {
    const a = await buscarAlteracao(db, tenant, altId);
    if (a.status !== 'aguardando_aprovacao') throw erro('ESTADO_INVALIDO', 'Só dá para editar antes da aprovação.', 409);
    const c = await contratoDoTenant(db, tenant, a.contrato_id);
    const atual = json(a.dados_json, {});
    const { antes, depois } = await montarDepois(db, tenant, c, a.tipo, { ...dados }, atual.indice);
    const vigencia = iso(dados.vigencia_em) || iso(a.vigencia_em);
    await db.dbRun(`UPDATE contrato_alteracoes SET titulo = ?, descricao = ?, dados_json = ?, vigencia_em = ?, atualizado_em = ? WHERE id = ?`,
        [String(dados.titulo || a.titulo).slice(0, 160), dados.descricao !== undefined ? (dados.descricao ? String(dados.descricao).slice(0, 4000) : null) : a.descricao,
            JSON.stringify({ ...atual, antes, depois }), vigencia, agora, altId]);
    await Esteira.registrarEvento(db, tenant, a.contrato_id, `${a.tipo}_editado`, { usuario, nota: a.titulo });
    return linhaParaSaida(await buscarAlteracao(db, tenant, altId));
}

/* ---------- termo em PDF ---------- */

// o gerador de PDF (pdf-lib) entende h1-h3, p e li: itens saem como lista
function tabelaItens(itens) {
    if (!itens || !itens.length) return '<p><em>Sem itens detalhados.</em></p>';
    return '<ul>' + itens.map((i) => `<li>${esc(i.nome)}: ${esc(String(i.quantidade).replace('.', ','))} ${esc(i.unidade)} × ${brl(i.preco_unitario)}${i.desconto_pct ? ` (desconto de ${esc(i.desconto_pct)}%)` : ''} = ${brl(i.subtotal)}</li>`).join('') + '</ul>';
}

async function termoHtml(db, a, contrato) {
    const d = json(a.dados_json, {});
    const cliente = contrato.cliente_id ? (await db.dbGet('SELECT * FROM clientes WHERE id = ?', [contrato.cliente_id])) || {} : {};
    const Modelos = require('./modelos');
    const empresa = { nome: Config.texto('COMPANY_NAME'), cnpj: Config.texto('COMPANY_CNPJ'), cidade: Config.texto('COMPANY_CITY') };
    const doc = cliente.cnpj_cpf || cliente.cnpj || '';
    const titulo = a.tipo === 'renovacao' ? `Termo de renovação nº ${a.numero}` : `Termo aditivo nº ${a.numero}`;
    const clausulas = [];
    if (a.descricao) clausulas.push(`<p><b>Objeto.</b> ${esc(a.descricao).replace(/\n/g, '<br>')}</p>`);
    if (a.tipo === 'aditivo') {
        clausulas.push(`<p><b>Serviços e valor.</b> A partir de ${dataBr(a.vigencia_em)}, os serviços contratados passam a ser os abaixo, e o valor passa de ${brl(d.antes.valor)} para <b>${brl(d.depois.valor)} ${esc(Valor.periodoTexto(contrato.frequencia_cobranca))}</b> (${esc(Modelos.valorExtenso(d.depois.valor))}).</p>`);
        clausulas.push(tabelaItens(d.depois.itens));
        if (d.depois.data_fim !== d.antes.data_fim) clausulas.push(`<p><b>Vigência.</b> O término do contrato passa de ${dataBr(d.antes.data_fim)} para ${dataBr(d.depois.data_fim)}.</p>`);
    } else {
        clausulas.push(`<p><b>Prorrogação.</b> A vigência do contrato, que terminaria em ${dataBr(d.antes.data_fim)}, fica prorrogada até <b>${dataBr(d.depois.data_fim)}</b>.</p>`);
        clausulas.push(d.depois.valor !== d.antes.valor
            ? `<p><b>Valor.</b> A partir de ${dataBr(a.vigencia_em)}, o valor passa de ${brl(d.antes.valor)} para <b>${brl(d.depois.valor)} ${esc(Valor.periodoTexto(contrato.frequencia_cobranca))}</b> (${esc(Modelos.valorExtenso(d.depois.valor))}).</p>`
            : `<p><b>Valor.</b> O valor continua ${brl(d.depois.valor)} ${esc(Valor.periodoTexto(contrato.frequencia_cobranca))}, sujeito ao reajuste anual previsto no contrato.</p>`);
    }
    clausulas.push('<p><b>Demais condições.</b> Permanecem válidas todas as demais cláusulas do contrato original e dos termos anteriores que não conflitem com este termo.</p>');
    clausulas.push('<p><b>Aceite eletrônico.</b> As partes reconhecem como válido o aceite deste termo pelo Portal do Cliente, com registro de data, hora, IP e código de verificação (SHA-256) do documento, nos termos do art. 10, § 2º, da MP 2.200-2/2001.</p>');
    return `<h1 style="font-size:15pt">${titulo}</h1>
<p>ao contrato <b>${esc(contrato.id)}</b>${contrato.titulo ? ` — ${esc(contrato.titulo)}` : ''}, assinado em ${dataBr(contrato.assinado_em || contrato.data_inicio)}.</p>
<p><b>CONTRATADA:</b> ${esc(empresa.nome)}${empresa.cnpj ? `, CNPJ ${esc(empresa.cnpj)}` : ''}.<br><b>CONTRATANTE:</b> ${esc(cliente.nome || '')}${doc ? `, CPF/CNPJ ${esc(doc)}` : ''}.</p>
${clausulas.join('\n')}
<p style="margin-top:24px">${esc(empresa.cidade ? `${empresa.cidade}, ` : '')}${esc(Modelos.dataExtenso(new Date()))}.</p>`;
}

async function gerarPdf(db, a, contrato) {
    const { htmlParaPdf } = require('../rh/contratoPdf');
    const html = await termoHtml(db, a, contrato);
    const pdf = await htmlParaPdf(html, { titulo: `${TIPO_ROTULO[a.tipo]} ${a.numero} — ${contrato.id}` });
    const docId = novoId('cdoc');
    const nome = `${a.tipo === 'renovacao' ? 'renovacao' : 'aditivo'}-${contrato.id}-${a.numero}.pdf`;
    await db.dbRun(`INSERT INTO contrato_documentos (id, tenant_id, contrato_id, tipo, nome, tamanho, sha256, conteudo_base64) VALUES (?, ?, ?, 'alteracao', ?, ?, ?, ?)`,
        [docId, a.tenant_id, contrato.id, nome, pdf.length, sha256(pdf), pdf.toString('base64')]);
    return { docId, sha: sha256(pdf), nome };
}

async function pdfDaAlteracao(db, a) {
    if (!a.documento_id) throw erro('SEM_DOCUMENTO', 'Este termo ainda não tem PDF (é gerado na aprovação).', 404);
    const d = await db.dbGet('SELECT nome, conteudo_base64 FROM contrato_documentos WHERE id = ?', [a.documento_id]);
    if (!d) throw erro('SEM_DOCUMENTO', 'Documento não encontrado.', 404);
    return { pdf: Buffer.from(d.conteudo_base64, 'base64'), nome: d.nome };
}

/* ---------- aprovar / cancelar / reenviar ---------- */

async function aprovar(db, tenant, altId, usuario = {}, { agora = new Date() } = {}) {
    const a = await buscarAlteracao(db, tenant, altId);
    if (a.status !== 'aguardando_aprovacao') throw erro('ESTADO_INVALIDO', 'Esta alteração não está aguardando aprovação.', 409);
    if (!Esteira.podeAprovar(usuario, a.criado_por)) throw erro('APROVACAO_PROPRIA', 'Quem criou a alteração não pode aprová-la; peça a outro Admin ou ao Super Admin.', 403);
    const d = json(a.dados_json, {});
    if (a.tipo === 'reajuste' && d.depois.valor == null) throw erro('SEM_PERCENTUAL', 'O IPCA não pôde ser consultado: informe o percentual antes de aprovar.', 422);
    const c = await contratoDoTenant(db, tenant, a.contrato_id);
    if (c.status !== 'Ativo') throw erro('CONTRATO_NAO_ATIVO', 'O contrato não está mais ativo.', 409);
    const hoje = Esteira.hojeSP(agora);
    if (a.tipo === 'reajuste') {
        const u = await db.dbRun(`UPDATE contrato_alteracoes SET status = 'aprovado', aprovado_por = ?, aprovado_por_nome = ?, aprovado_em = ?, atualizado_em = ? WHERE id = ? AND status = 'aguardando_aprovacao'`,
            [usuario.id || null, usuario.nome || null, agora, agora, altId]);
        if (!u.changes) throw erro('ESTADO_INVALIDO', 'A alteração mudou enquanto você agia. Recarregue.', 409);
        const ind = d.indice && d.indice.acumulado != null ? ` (${esc(d.indice.nome)} acumulado de ${esc(d.indice.periodo)}: ${pct(d.indice.acumulado)})` : '';
        const mail = await avisarCliente(db, c, `Reajuste anual do contrato ${c.id}`, 'Reajuste anual do seu contrato', [
            `Conforme a cláusula de reajuste do contrato <b>${esc(c.id)}</b>, a partir de <b>${dataBr(a.vigencia_em)}</b> o valor passa de ${brl(d.antes.valor)} para <b>${brl(d.depois.valor)} ${esc(Valor.periodoTexto(c.frequencia_cobranca))}</b>${ind}.`,
            'Nada muda nos serviços. Em caso de dúvida, responda este e-mail ou fale com a Renostter.',
        ]);
        await Esteira.registrarEvento(db, tenant, c.id, 'reajuste_aprovado', { usuario, nota: `${brl(d.antes.valor)} → ${brl(d.depois.valor)} a partir de ${dataBr(a.vigencia_em)}. Cliente avisado: ${mail.mode}.` });
        if (iso(a.vigencia_em) <= hoje) await aplicar(db, await buscarAlteracao(db, tenant, altId), { agora });
        return linhaParaSaida(await buscarAlteracao(db, tenant, altId));
    }
    const pdf = await gerarPdf(db, a, c);
    const u = await db.dbRun(`UPDATE contrato_alteracoes SET status = 'aguardando_cliente', aprovado_por = ?, aprovado_por_nome = ?, aprovado_em = ?, enviado_em = ?,
        documento_id = ?, sha256 = ?, atualizado_em = ? WHERE id = ? AND status = 'aguardando_aprovacao'`,
    [usuario.id || null, usuario.nome || null, agora, agora, pdf.docId, pdf.sha, agora, altId]);
    if (!u.changes) throw erro('ESTADO_INVALIDO', 'A alteração mudou enquanto você agia. Recarregue.', 409);
    const mail = await emailTermo(db, c, a);
    if (mail.para) await db.dbRun('UPDATE contrato_alteracoes SET enviado_para = ? WHERE id = ?', [mail.para, altId]);
    await Esteira.registrarEvento(db, tenant, c.id, `${a.tipo}_enviado`, { usuario, nota: `${a.titulo}: aprovado e disponível no portal para o aceite. E-mail: ${mail.mode}.`, dados: { sha256: pdf.sha } });
    return linhaParaSaida(await buscarAlteracao(db, tenant, altId));
}

function emailTermo(db, c, a) {
    const oque = a.tipo === 'renovacao' ? 'a renovação' : 'um termo aditivo';
    return avisarCliente(db, c, `${a.titulo} do contrato ${c.id} aguarda o seu aceite`, `${a.titulo} aguarda o seu aceite`, [
        `Preparamos ${oque} para o contrato <b>${esc(c.id)}</b>. Confira o documento no Portal do Cliente (aba Contratos) e clique em <b>Aceitar</b> se estiver de acordo.`,
        `O aceite pelo portal tem validade de assinatura para este termo. O prazo para responder é de ${PRAZO_CLIENTE_DIAS} dias.`,
    ]);
}

async function reenviarEmail(db, tenant, altId, usuario = {}) {
    const a = await buscarAlteracao(db, tenant, altId);
    if (a.status !== 'aguardando_cliente') throw erro('ESTADO_INVALIDO', 'Só dá para reenviar enquanto aguarda o cliente.', 409);
    const c = await contratoDoTenant(db, tenant, a.contrato_id);
    const mail = await emailTermo(db, c, a);
    await Esteira.registrarEvento(db, tenant, c.id, 'email_reenviado', { usuario, nota: `${a.titulo}: ${mail.mode}.` });
    return { email: mail.mode };
}

async function cancelar(db, tenant, altId, usuario = {}, motivo = '', { agora = new Date() } = {}) {
    const a = await buscarAlteracao(db, tenant, altId);
    if (!ABERTOS.includes(a.status)) throw erro('ESTADO_INVALIDO', 'Esta alteração já foi encerrada.', 409);
    if (!String(motivo || '').trim()) throw erro('MOTIVO_OBRIGATORIO', 'Diga o motivo do cancelamento.');
    await db.dbRun(`UPDATE contrato_alteracoes SET status = 'cancelado', motivo = ?, atualizado_em = ? WHERE id = ?`, [String(motivo).slice(0, 1000), agora, altId]);
    if (a.pedido_id) await db.dbRun(`UPDATE contrato_pedidos SET status = 'novo', alteracao_id = NULL, atualizado_em = ? WHERE id = ? AND status = 'virou_aditivo'`, [agora, a.pedido_id]);
    await Esteira.registrarEvento(db, tenant, a.contrato_id, `${a.tipo}_cancelado`, { usuario, nota: `${a.titulo}: ${motivo}` });
    return linhaParaSaida(await buscarAlteracao(db, tenant, altId));
}

/* ---------- aplicar no contrato ---------- */

async function aplicar(db, a, { agora = new Date() } = {}) {
    const d = json(a.dados_json, {});
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [a.contrato_id]);
    if (!c || c.status !== 'Ativo') {
        await db.dbRun(`UPDATE contrato_alteracoes SET status = 'cancelado', motivo = 'Contrato não está mais ativo.', atualizado_em = ? WHERE id = ?`, [agora, a.id]);
        return { resultado: 'contrato_inativo' };
    }
    const u = await db.dbRun(`UPDATE contrato_alteracoes SET status = 'aplicado', aplicado_em = ?, atualizado_em = ? WHERE id = ? AND status IN ('aprovado', 'aceito')`, [agora, agora, a.id]);
    if (!u.changes) return { resultado: 'ignorado' };
    const sets = ['valor_mensal = ?', 'valor_anual = ?', 'itens_json = ?', 'data_fim = ?', 'updated_at = CURRENT_TIMESTAMP'];
    const vals = [d.depois.valor, Valor.anual(d.depois.valor, c.frequencia_cobranca), JSON.stringify(d.depois.itens || []), d.depois.data_fim || iso(c.data_fim)];
    if (a.tipo === 'reajuste') { sets.push('reajuste_base_em = ?'); vals.push(iso(a.vigencia_em)); }
    await db.dbRun(`UPDATE contratos SET ${sets.join(', ')} WHERE id = ?`, [...vals, c.id]);
    const nota = a.tipo === 'renovacao' ? `Vigência até ${dataBr(d.depois.data_fim)}${d.depois.valor !== d.antes.valor ? `; valor ${brl(d.antes.valor)} → ${brl(d.depois.valor)}` : ''}.`
        : `Valor ${brl(d.antes.valor)} → ${brl(d.depois.valor)}.`;
    await Esteira.registrarEvento(db, a.tenant_id, c.id, `${a.tipo}_aplicado`, { usuario: { nome: 'Rotina automática' }, nota: `${a.titulo} aplicado. ${nota}` });
    if (a.pedido_id) await db.dbRun(`UPDATE contrato_pedidos SET status = 'atendido', atualizado_em = ? WHERE id = ?`, [agora, a.pedido_id]);
    // fase 5a: boleto/Pix lê o valor do contrato a cada emissão; a assinatura no cartão (Asaas) recebe o valor novo aqui
    try { await require('./cobranca').sincronizarValor(db, c.id); }
    catch (e) { await Esteira.registrarEvento(db, a.tenant_id, c.id, 'cobranca_pendente', { usuario: { nome: 'Rotina automática' }, nota: `Valor novo não chegou à assinatura no Asaas: ${e.message}` }).catch(() => {}); }
    return { resultado: 'aplicado' };
}

/* ---------- portal do cliente ---------- */

async function doCliente(db, clienteId) {
    const rows = await db.dbAll(`SELECT a.* FROM contrato_alteracoes a JOIN contratos c ON c.id = a.contrato_id
        WHERE c.cliente_id = ? AND a.status IN ('aguardando_cliente', 'aprovado', 'aceito', 'aplicado', 'recusado', 'expirado')
        ORDER BY a.criado_em DESC LIMIT 50`, [clienteId]);
    const pedidos = await db.dbAll(`SELECT id, contrato_id, servico_nome, descricao, status, resposta, criado_em FROM contrato_pedidos WHERE cliente_id = ? ORDER BY criado_em DESC LIMIT 30`, [clienteId]);
    const cts = await db.dbAll(`SELECT frequencia_cobranca, id FROM contratos WHERE cliente_id = ?`, [clienteId]);
    const freq = Object.fromEntries(cts.map((c) => [c.id, c.frequencia_cobranca]));
    return {
        alteracoes: rows.map((r) => {
            const s = linhaParaSaida(r);
            return {
                id: s.id, contrato_id: s.contrato_id, tipo: s.tipo, tipo_rotulo: s.tipo_rotulo, titulo: s.titulo, descricao: s.descricao, status: s.status,
                vigencia_em: s.vigencia_em, valor_antes: s.antes.valor, valor_depois: s.depois.valor, data_fim_antes: s.antes.data_fim, data_fim_depois: s.depois.data_fim,
                periodo_texto: Valor.periodoTexto(freq[s.contrato_id]), indice: s.indice && s.indice.acumulado != null ? { nome: s.indice.nome, periodo: s.indice.periodo, acumulado: s.indice.acumulado } : null,
                itens: s.depois.itens, tem_pdf: s.tem_pdf, prazo_ate: s.enviado_em && s.status === 'aguardando_cliente' ? somaDias(iso(s.enviado_em), PRAZO_CLIENTE_DIAS) : null,
                aceito_em: s.aceite ? s.aceite.em : null,
            };
        }),
        pedidos: pedidos.map((p) => ({ ...p, criado_em: p.criado_em })),
    };
}

async function alteracaoDoCliente(db, clienteId, altId) {
    const a = await db.dbGet(`SELECT a.* FROM contrato_alteracoes a JOIN contratos c ON c.id = a.contrato_id WHERE a.id = ? AND c.cliente_id = ?`, [altId, clienteId]);
    if (!a) throw erro('NAO_ENCONTRADO', 'Termo não encontrado.', 404);
    return a;
}

async function aceitarPortal(db, { portalUser, clienteId, id, ip = null, userAgent = null, agora = new Date() }) {
    const a = await alteracaoDoCliente(db, clienteId, id);
    if (a.status !== 'aguardando_cliente') throw erro('ESTADO_INVALIDO', 'Este termo não está aguardando o seu aceite.', 409);
    const doc = await pdfDaAlteracao(db, a);
    if (sha256(doc.pdf) !== a.sha256) throw erro('DOCUMENTO_ALTERADO', 'O documento mudou. Fale com a Renostter.', 409);
    const aceite = { portal_user_id: portalUser.id, nome: portalUser.nome || null, email: portalUser.email || null, ip, user_agent: userAgent ? String(userAgent).slice(0, 300) : null, sha256_pdf: a.sha256, em: agora.toISOString() };
    const u = await db.dbRun(`UPDATE contrato_alteracoes SET status = 'aceito', aceite_json = ?, atualizado_em = ? WHERE id = ? AND status = 'aguardando_cliente'`, [JSON.stringify(aceite), agora, id]);
    if (!u.changes) throw erro('ESTADO_INVALIDO', 'Este termo não está mais aguardando o aceite.', 409);
    await Esteira.registrarEvento(db, a.tenant_id, a.contrato_id, `${a.tipo}_aceito`, { usuario: { nome: portalUser.nome || portalUser.email }, nota: `${a.titulo} aceito no portal por ${portalUser.email}${ip ? ` (IP ${ip})` : ''}.`, dados: aceite });
    let aplicado = false;
    if (iso(a.vigencia_em) <= Esteira.hojeSP(agora)) aplicado = (await aplicar(db, await db.dbGet('SELECT * FROM contrato_alteracoes WHERE id = ?', [id]), { agora })).resultado === 'aplicado';
    await avisarEquipe(`Cliente aceitou: ${a.titulo} (${a.contrato_id})`, `${a.titulo} aceito pelo cliente`,
        [`O termo do contrato <b>${esc(a.contrato_id)}</b> foi aceito no portal por ${esc(portalUser.email)}.`, aplicado ? 'A mudança já foi aplicada ao contrato.' : `A mudança vale a partir de ${dataBr(a.vigencia_em)}.`], a.contrato_id);
    return { status: aplicado ? 'aplicado' : 'aceito' };
}

async function recusarPortal(db, { portalUser, clienteId, id, motivo = '', agora = new Date() }) {
    const a = await alteracaoDoCliente(db, clienteId, id);
    if (a.status !== 'aguardando_cliente') throw erro('ESTADO_INVALIDO', 'Este termo não está aguardando a sua resposta.', 409);
    const m = String(motivo || '').trim().slice(0, 1000);
    await db.dbRun(`UPDATE contrato_alteracoes SET status = 'recusado', motivo = ?, atualizado_em = ? WHERE id = ? AND status = 'aguardando_cliente'`, [m || 'Recusado pelo cliente no portal.', agora, id]);
    if (a.pedido_id) await db.dbRun(`UPDATE contrato_pedidos SET status = 'recusado', resposta = 'Termo recusado pelo cliente.', atualizado_em = ? WHERE id = ?`, [agora, a.pedido_id]);
    await Esteira.registrarEvento(db, a.tenant_id, a.contrato_id, `${a.tipo}_recusado`, { usuario: { nome: portalUser.nome || portalUser.email }, nota: `${a.titulo} recusado no portal${m ? `: ${m}` : '.'}` });
    await avisarEquipe(`Cliente recusou: ${a.titulo} (${a.contrato_id})`, `${a.titulo} recusado pelo cliente`,
        [`O cliente recusou o termo do contrato <b>${esc(a.contrato_id)}</b> pelo portal.`, m ? `Motivo: ${esc(m)}` : 'Sem motivo informado.'], a.contrato_id);
    return { status: 'recusado' };
}

async function pdfPortal(db, clienteId, id) {
    const a = await alteracaoDoCliente(db, clienteId, id);
    return pdfDaAlteracao(db, a);
}

/** Serviços que o cliente pode pedir (sem preço: a equipe monta a proposta). */
async function servicosPortal(db, clienteId) {
    const cli = await db.dbGet('SELECT tenant_id FROM clientes WHERE id = ?', [clienteId]);
    const lista = Object.values(await servicosDoTenant(db, (cli && cli.tenant_id) || 'tnt_default'));
    const contratos = await db.dbAll(`SELECT id, titulo, tipo_contrato FROM contratos WHERE cliente_id = ? AND status = 'Ativo' ORDER BY data_inicio`, [clienteId]);
    return { servicos: lista.map((s) => ({ slug: s.slug, nome: s.nome, descricao: s.descricao || null })), contratos };
}

async function criarPedido(db, { portalUser, clienteId, servico, contratoId = null, descricao = '', agora = new Date() }) {
    const cli = await db.dbGet('SELECT id, nome, tenant_id FROM clientes WHERE id = ?', [clienteId]);
    if (!cli) throw erro('NAO_ENCONTRADO', 'Cliente não encontrado.', 404);
    const tenant = cli.tenant_id || 'tnt_default';
    const s = (await servicosDoTenant(db, tenant))[String(servico || '')];
    if (!s) throw erro('SERVICO_INVALIDO', 'Escolha um serviço da lista.');
    const texto = String(descricao || '').trim();
    if (texto.length < 5) throw erro('DESCRICAO_CURTA', 'Conte em poucas palavras o que você precisa (local, quantidade de aparelhos…).');
    let contrato = null;
    if (contratoId) {
        contrato = await db.dbGet(`SELECT id FROM contratos WHERE id = ? AND cliente_id = ? AND status = 'Ativo'`, [contratoId, clienteId]);
        if (!contrato) throw erro('CONTRATO_INVALIDO', 'Contrato não encontrado.', 404);
    }
    const abertos = await db.dbGet(`SELECT COUNT(*) AS n FROM contrato_pedidos WHERE cliente_id = ? AND status = 'novo'`, [clienteId]);
    if (Number(abertos && abertos.n) >= 5) throw erro('MUITOS_PEDIDOS', 'Você já tem 5 pedidos aguardando a nossa resposta. Aguarde o retorno da Renostter.', 429);
    const id = novoId('cped');
    await db.dbRun(`INSERT INTO contrato_pedidos (id, tenant_id, cliente_id, contrato_id, portal_user_id, servico, servico_nome, descricao, status, criado_em, atualizado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'novo', ?, ?)`, [id, tenant, clienteId, contrato ? contrato.id : null, portalUser.id, s.slug, s.nome, texto.slice(0, 2000), agora, agora]);
    if (contrato) await Esteira.registrarEvento(db, tenant, contrato.id, 'pedido_cliente', { usuario: { nome: portalUser.nome || portalUser.email }, nota: `Pedido pelo portal: ${s.nome}. ${texto.slice(0, 300)}` });
    await avisarEquipe(`Pedido do cliente: ${s.nome} — ${cli.nome}`, 'Novo pedido de serviço no portal', [
        `<b>${esc(cli.nome)}</b> pediu <b>${esc(s.nome)}</b>${contrato ? ` no contrato <b>${esc(contrato.id)}</b>` : ' (sem contrato ativo: será um contrato novo)'}.`,
        `Descrição: ${esc(texto.slice(0, 1000))}`,
        contrato ? 'Abra o contrato e use "Criar aditivo do pedido" para montar a proposta.' : 'Crie um contrato novo para este cliente.',
    ], contrato ? contrato.id : null);
    return { id, status: 'novo' };
}

/* ---------- equipe: listas ---------- */

async function listarDoContrato(db, tenant, contratoId, { agora = new Date() } = {}) {
    const c = await contratoDoTenant(db, tenant, contratoId);
    const rows = await db.dbAll('SELECT * FROM contrato_alteracoes WHERE contrato_id = ? ORDER BY criado_em DESC', [contratoId]);
    const pedidos = c.cliente_id ? await db.dbAll(`SELECT * FROM contrato_pedidos WHERE cliente_id = ? AND (contrato_id = ? OR contrato_id IS NULL) ORDER BY criado_em DESC LIMIT 30`, [c.cliente_id, contratoId]) : [];
    const hoje = Esteira.hojeSP(agora);
    return {
        contrato: { id: c.id, status: c.status, ...retratoDo(c), data_inicio: iso(c.data_inicio), renovacao_automatica: !!Number(c.renovacao_automatica), reajuste_base_em: iso(c.reajuste_base_em) },
        proximo_reajuste: c.status === 'Ativo' && c.frequencia_cobranca !== 'unique' ? proximoAniversario(c, hoje) : null,
        alteracoes: rows.map(linhaParaSaida),
        pedidos,
        servicos: Object.values(await servicosDoTenant(db, tenant)).map((s) => ({ slug: s.slug, nome: s.nome, unidade: s.unidade, preco: s.preco_base ?? s.preco ?? null })),
    };
}

async function listarPedidos(db, tenant, { status = 'novo' } = {}) {
    return db.dbAll(`SELECT p.*, c.nome AS cliente_nome FROM contrato_pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id
        WHERE p.tenant_id = ? AND p.status = ? ORDER BY p.criado_em LIMIT 200`, [tenant, status]);
}

async function recusarPedido(db, tenant, pedidoId, usuario = {}, resposta = '', { agora = new Date() } = {}) {
    const p = await db.dbGet('SELECT * FROM contrato_pedidos WHERE id = ? AND tenant_id = ?', [pedidoId, tenant]);
    if (!p) throw erro('NAO_ENCONTRADO', 'Pedido não encontrado.', 404);
    if (p.status !== 'novo') throw erro('ESTADO_INVALIDO', 'Este pedido já foi respondido.', 409);
    const r = String(resposta || '').trim();
    if (r.length < 5) throw erro('RESPOSTA_OBRIGATORIA', 'Escreva a resposta para o cliente.');
    await db.dbRun(`UPDATE contrato_pedidos SET status = 'recusado', resposta = ?, atualizado_em = ? WHERE id = ?`, [r.slice(0, 1000), agora, pedidoId]);
    const c = p.contrato_id ? await db.dbGet('SELECT * FROM contratos WHERE id = ?', [p.contrato_id]) : { cliente_id: p.cliente_id, id: null };
    await avisarCliente(db, c, `Resposta ao seu pedido: ${p.servico_nome}`, 'Resposta ao seu pedido', [`Sobre o seu pedido de <b>${esc(p.servico_nome)}</b>:`, esc(r)]);
    if (p.contrato_id) await Esteira.registrarEvento(db, tenant, p.contrato_id, 'pedido_respondido', { usuario, nota: `${p.servico_nome}: ${r.slice(0, 300)}` });
    return { id: pedidoId, status: 'recusado' };
}

/* ---------- rotina diária ---------- */

async function rotinaDiaria(db, { agora = new Date() } = {}) {
    const hoje = Esteira.hojeSP(agora);
    const out = { aplicados: 0, renovados: 0, reajustes_criados: 0, expirados: 0, avisos_equipe: 0, avisos_cliente: 0, erros: [] };
    const resumoEquipe = [];
    const tenta = async (rotulo, fn) => { try { await fn(); } catch (e) { out.erros.push(`${rotulo}: ${e.message}`); console.warn('[contratos-fase4]', rotulo, e.message); } };

    // 1) alterações aprovadas/aceitas cuja data chegou
    for (const a of await db.dbAll(`SELECT * FROM contrato_alteracoes WHERE status IN ('aprovado', 'aceito') AND vigencia_em <= ? ORDER BY vigencia_em`, [hoje])) {
        await tenta(`aplicar ${a.id}`, async () => { if ((await aplicar(db, a, { agora })).resultado === 'aplicado') out.aplicados++; });
    }

    // 2) renovação automática (fica registrada como alteração aplicada)
    for (const c of await db.dbAll(`SELECT * FROM contratos WHERE status = 'Ativo' AND renovacao_automatica = 1 AND data_fim IS NOT NULL AND data_fim < ?`, [hoje])) {
        await tenta(`renovar ${c.id}`, async () => {
            const antes = retratoDo(c);
            let fim = antes.data_fim;
            while (fim < hoje) fim = somaMeses(fim, 12);
            const u = await db.dbRun(`UPDATE contratos SET data_fim = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND data_fim < ?`, [fim, c.id, hoje]);
            if (!u.changes) return;
            const tenant = c.tenant_id || 'tnt_default';
            await db.dbRun(`INSERT INTO contrato_alteracoes (id, tenant_id, contrato_id, numero, tipo, status, titulo, descricao, dados_json, vigencia_em, criado_por_nome, aplicado_em, criado_em, atualizado_em)
                VALUES (?, ?, ?, NULL, 'renovacao', 'aplicado', ?, 'Renovação automática prevista no contrato.', ?, ?, 'Rotina automática', ?, ?, ?)`,
            [novoId('calt'), tenant, c.id, `Renovação automática até ${dataBr(fim)}`, JSON.stringify({ antes, depois: { ...antes, data_fim: fim } }), somaDias(antes.data_fim, 1), agora, agora, agora]);
            await Esteira.registrarEvento(db, tenant, c.id, 'renovacao_aplicado', { usuario: { nome: 'Rotina automática' }, nota: `Renovado automaticamente até ${dataBr(fim)}.` });
            out.renovados++;
            resumoEquipe.push(`Renovado automaticamente: <b>${esc(c.id)}</b> até ${dataBr(fim)}.`);
        });
    }

    // 3) reajustes que fazem aniversário nos próximos 30 dias
    let indice;
    const limite = somaDias(hoje, ANTECEDENCIA_REAJUSTE_DIAS);
    for (const c of await db.dbAll(`SELECT * FROM contratos WHERE status = 'Ativo' AND COALESCE(frequencia_cobranca, '') <> 'unique' AND COALESCE(valor_mensal, 0) > 0`, [])) {
        const aniv = proximoAniversario(c, hoje);
        if (!aniv || aniv > limite) continue;
        const ja = await db.dbAll(`SELECT dados_json, status FROM contrato_alteracoes WHERE contrato_id = ? AND tipo = 'reajuste'`, [c.id]);
        if (ja.some((r) => json(r.dados_json, {}).aniversario === aniv || ABERTOS.includes(r.status))) continue;
        await tenta(`reajuste ${c.id}`, async () => {
            if (indice === undefined) { try { indice = await indiceIPCA(); } catch (e) { indice = { nome: 'IPCA', acumulado: null, erro: e.message }; } }
            const a = await criar(db, c.tenant_id || 'tnt_default', c.id, { tipo: 'reajuste', vigencia_em: aniv }, { sistema: true }, { indice, aniversario: aniv, agora });
            out.reajustes_criados++;
            resumoEquipe.push(a.depois.valor == null
                ? `Reajuste de <b>${esc(c.id)}</b> em ${dataBr(aniv)}: o IPCA não pôde ser consultado; informe o percentual e aprove.`
                : `Reajuste de <b>${esc(c.id)}</b> em ${dataBr(aniv)}: ${brl(a.antes.valor)} → ${brl(a.depois.valor)} (${esc(indice.nome)} ${pct(indice.acumulado)}). Aguarda aprovação de Admin.`);
        });
    }

    // 4) termos sem resposta do cliente
    const corte = new Date(agora.getTime() - PRAZO_CLIENTE_DIAS * 86400000);
    for (const a of await db.dbAll(`SELECT * FROM contrato_alteracoes WHERE status = 'aguardando_cliente' AND enviado_em < ?`, [corte])) {
        await tenta(`expirar ${a.id}`, async () => {
            const u = await db.dbRun(`UPDATE contrato_alteracoes SET status = 'expirado', motivo = ?, atualizado_em = ? WHERE id = ? AND status = 'aguardando_cliente'`, [`Sem resposta em ${PRAZO_CLIENTE_DIAS} dias.`, agora, a.id]);
            if (!u.changes) return;
            if (a.pedido_id) await db.dbRun(`UPDATE contrato_pedidos SET status = 'novo', alteracao_id = NULL, atualizado_em = ? WHERE id = ?`, [agora, a.pedido_id]);
            await Esteira.registrarEvento(db, a.tenant_id, a.contrato_id, `${a.tipo}_expirado`, { usuario: { nome: 'Rotina automática' }, nota: `${a.titulo}: sem resposta do cliente em ${PRAZO_CLIENTE_DIAS} dias.` });
            out.expirados++;
            resumoEquipe.push(`Sem resposta do cliente: <b>${esc(a.titulo)}</b> (${esc(a.contrato_id)}) expirou.`);
        });
    }

    // 5) avisos de vencimento: equipe a 60 e 30 dias, cliente a 30
    for (const c of await db.dbAll(`SELECT * FROM contratos WHERE status = 'Ativo' AND data_fim IS NOT NULL AND data_fim >= ? AND data_fim <= ?`, [hoje, somaDias(hoje, 60)])) {
        await tenta(`aviso ${c.id}`, async () => {
            const fim = iso(c.data_fim);
            const dias = diasEntre(hoje, fim);
            const marco = dias <= 30 ? 30 : 60;
            const evs = await db.dbAll(`SELECT dados_json FROM contrato_eventos WHERE contrato_id = ? AND tipo = 'aviso_vencimento'`, [c.id]);
            if (evs.some((e) => { const d = json(e.dados_json, {}); return d.data_fim === fim && d.marco <= marco; })) return;
            const tenant = c.tenant_id || 'tnt_default';
            const auto = !!Number(c.renovacao_automatica);
            const renov = await db.dbGet(`SELECT id FROM contrato_alteracoes WHERE contrato_id = ? AND tipo = 'renovacao' AND status IN (${ABERTOS.map(() => '?').join(',')})`, [c.id, ...ABERTOS]);
            resumoEquipe.push(`Vence em ${dias} dia(s) (${dataBr(fim)}): <b>${esc(c.id)}</b> — ${auto ? 'renova sozinho' : renov ? 'renovação já proposta' : '<b>sem renovação automática: proponha a renovação</b>'}.`);
            out.avisos_equipe++;
            let cliente = null;
            if (marco === 30) {
                const reaj = await db.dbGet(`SELECT dados_json, vigencia_em FROM contrato_alteracoes WHERE contrato_id = ? AND tipo = 'reajuste' AND status IN ('aprovado', 'aceito')`, [c.id]);
                const rd = reaj ? json(reaj.dados_json, {}) : null;
                const frases = auto
                    ? [`O contrato <b>${esc(c.id)}</b> termina em <b>${dataBr(fim)}</b> e será <b>renovado automaticamente</b> por mais 12 meses, como previsto no contrato.`,
                        rd ? `A partir de ${dataBr(reaj.vigencia_em)} vale o reajuste anual: ${brl(rd.antes.valor)} → ${brl(rd.depois.valor)} ${esc(Valor.periodoTexto(c.frequencia_cobranca))}.` : 'Se não quiser renovar, avise a Renostter antes dessa data.']
                    : [`O contrato <b>${esc(c.id)}</b> termina em <b>${dataBr(fim)}</b>.`, renov ? 'A proposta de renovação está no Portal do Cliente, aguardando o seu aceite.' : 'Em breve enviaremos a proposta de renovação. Se preferir, responda este e-mail.'];
                cliente = await avisarCliente(db, c, `Seu contrato ${c.id} vence em ${dataBr(fim)}`, 'Seu contrato está perto do vencimento', frases);
                out.avisos_cliente++;
            }
            await Esteira.registrarEvento(db, tenant, c.id, 'aviso_vencimento', { usuario: { nome: 'Rotina automática' },
                nota: `Aviso de vencimento (${marco} dias)${cliente ? `; cliente: ${cliente.mode}` : ''}.`, dados: { marco, data_fim: fim } });
        });
    }

    // 5b) contrato que deixou de estar ativo não segue cobrando no cartão
    for (const c of await db.dbAll(`SELECT id, tenant_id, status FROM contratos WHERE cobranca_status = 'ativa' AND status <> 'Ativo'`, [])) {
        await tenta(`pausar cobrança ${c.id}`, async () => {
            await require('./cobranca').pausar(db, c.tenant_id || 'tnt_default', c.id, { nome: 'Rotina automática' }, `Contrato ${c.status}: cobrança automática encerrada.`);
            resumoEquipe.push(`Cobrança automática encerrada: <b>${esc(c.id)}</b> (${esc(c.status)}).`);
        });
    }

    // 6) pedidos do portal ainda sem resposta (lembrete na lista da equipe)
    const pend = await db.dbAll(`SELECT p.servico_nome, p.criado_em, c.nome AS cliente FROM contrato_pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id WHERE p.status = 'novo' ORDER BY p.criado_em LIMIT 20`, []);
    const aprovar = await db.dbGet(`SELECT COUNT(*) AS n FROM contrato_alteracoes WHERE status = 'aguardando_aprovacao'`, []);
    if (resumoEquipe.length) {
        if (pend.length) resumoEquipe.push(`${pend.length} pedido(s) do portal aguardando resposta: ${pend.map((p) => `${esc(p.cliente || '?')} (${esc(p.servico_nome)})`).join(', ')}.`);
        if (Number(aprovar && aprovar.n)) resumoEquipe.push(`${aprovar.n} alteração(ões) aguardando aprovação de Admin.`);
        await avisarEquipe(`Contratos: ${resumoEquipe.length} aviso(s) de hoje`, 'Contratos — avisos do dia', resumoEquipe.map((l) => `• ${l}`), null);
    }
    return out;
}

module.exports = {
    TIPO_ROTULO, ROTULO, ABERTOS, PRAZO_CLIENTE_DIAS,
    indiceIPCA, proximoAniversario, somaMeses, montarDepois,
    criar, editar, aprovar, cancelar, reenviarEmail, aplicar, buscarAlteracao, pdfDaAlteracao, termoHtml,
    doCliente, aceitarPortal, recusarPortal, pdfPortal, servicosPortal, criarPedido,
    listarDoContrato, listarPedidos, recusarPedido, rotinaDiaria,
    _usarMailer, _usarIndice,
};
