/**
 * Contratos do colaborador (Fase 3b, spec 3F): rascunho → PDF (aguardando aprovação) → Autentique → assinado.
 * O ERP é dono do modelo, do PDF e da chave da Autentique; o n8n só orquestra avisos.
 */
const crypto = require('crypto');
const { RhError } = require('./errors');
const { decrypt } = require('../../crypto');
const Storage = require('./storage');
const Eventos = require('./eventos');
const { MODELOS, garantirModelos } = require('./modelosContrato');
const { htmlParaPdf } = require('./contratoPdf');
const { isoData } = require('./certificacoes');
const Colab = require('./colaboradores');
const Texto = require('./textoContrato');

const TIPO_POR_CONTRATO = { CLT: 'clt', PJ: 'pj', Freelancer: 'freelancer', Estagio: 'estagio' };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dataBr = (d) => { const s = isoData(d); return s ? s.split('-').reverse().join('/') : ''; };

/** Contrato rascunho conforme o tipo (CLT, PJ, Freelancer, Estágio). Devolve o contrato ou null. */
async function criarRascunho(db, { colaborador, candidaturaId, tenantId }) {
    const tipo = TIPO_POR_CONTRATO[colaborador.tipo_contrato];
    if (!tipo) return null;
    const id = 'ctr_' + crypto.randomBytes(6).toString('hex');
    try {
        await db.dbRun(`INSERT INTO rh_contratos (id, tenant_id, colaborador_id, candidatura_id, template_slug, tipo) VALUES (?, ?, ?, ?, ?, ?)`,
            [id, tenantId, colaborador.id, candidaturaId || null, MODELOS[tipo].slug, tipo]);
    } catch (e) {
        if (e && e.code === '23505') throw new RhError('RH_CONTRATO_EXISTENTE', 409, 'Já existe um contrato em andamento para este colaborador.');
        throw e;
    }
    await Eventos.enfileirar(db, { tipo: 'rh.contratacao.confirmada', payload: { contrato_id: id, colaborador_id: colaborador.id }, tenantId });
    return db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [id]);
}


const LINHA = '______________________';
function extrasDoContrato(colaborador, gestorNome) {
    let x = {};
    try { x = colaborador.contrato_extras ? JSON.parse(colaborador.contrato_extras) : {}; } catch (_) { x = {}; }
    const padrao = { modalidade: 'não obrigatório', supervisor: gestorNome, forma_pagamento: 'valor mensal', jornada_diaria: '6' };
    const out = {};
    const chaves = ['escopo', 'prazo', 'forma_pagamento', 'cnpj_contratada', 'modalidade', 'curso', 'periodo', 'matricula', 'instituicao_nome',
        'instituicao_cnpj', 'instituicao_endereco', 'instituicao_representante', 'instituicao_email', 'orientador', 'supervisor', 'jornada_diaria',
        'horario', 'vigencia_fim', 'auxilio_transporte', 'seguradora', 'apolice', 'atividades'];
    for (const k of chaves) {
        let v = x[k] || padrao[k] || '';
        if (k === 'vigencia_fim' && v) v = dataBr(v);
        out[k] = esc(v || LINHA);
    }
    return out;
}

const abrir = (v) => { try { return v ? decrypt(v) : ''; } catch (_) { return ''; } };

function dadosDoContrato(colaborador, { gestorNome = '' } = {}) {
    let cpf = '';
    try { cpf = colaborador.cpf_cifrado ? decrypt(colaborador.cpf_cifrado) : ''; } catch (_) { cpf = ''; }
    let salario = '';
    try { salario = colaborador.salario_cifrado ? decrypt(colaborador.salario_cifrado) : ''; } catch (_) { salario = ''; }
    const hoje = new Date();
    const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    // valores escapados: o modelo é HTML e o PDF é gerado a partir dele
    return {
        colaborador: {
            nome: esc(colaborador.nome), email: esc(colaborador.email || ''), cargo: esc(colaborador.cargo || ''), area: esc(colaborador.area || ''),
            cpf_fmt: cpf ? cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : '_______________',
            admissao_fmt: dataBr(colaborador.admissao) || '___/___/______', salario: esc(salario || 'a definir'),
            nacionalidade: esc(colaborador.nacionalidade || 'brasileiro(a)'), estado_civil: esc(colaborador.estado_civil || '______________'),
            endereco: esc(colaborador.endereco || '________________________________'),
            rg: esc(abrir(colaborador.rg_cifrado) || '______________'), pis: esc(abrir(colaborador.pis_cifrado) || '______________'),
            ctps: esc(abrir(colaborador.ctps_cifrado) || '______________'),
        },
        empresa: {
            nome: esc(process.env.COMPANY_NAME || 'Renostter'), cnpj: esc(process.env.COMPANY_CNPJ || '__.___.___/____-__'),
            endereco: esc(process.env.COMPANY_ADDRESS || ''), cidade: esc(process.env.COMPANY_CITY || 'São Paulo'), estado: esc(process.env.COMPANY_STATE || 'SP'),
        },
        contrato: extrasDoContrato(colaborador, gestorNome),
        hoje_extenso: `${hoje.getDate()} de ${meses[hoje.getMonth()]} de ${hoje.getFullYear()}`,
    };
}

function preencher(html, dados) {
    return String(html).replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, caminho) => {
        let v = dados;
        for (const p of caminho.split('.')) v = v && typeof v === 'object' ? v[p] : undefined;
        return v == null ? '' : String(v);
    });
}

/** Nome e texto do modelo do contrato. Aditivo e contrato com texto próprio não dependem do modelo estar ativo. */
async function textoBase(db, contrato) {
    if (contrato.tipo === 'aditivo') return { nome: `Termo aditivo nº ${contrato.aditivo_numero || 1}`, html_content: contrato.html_personalizado || '' };
    await garantirModelos(db);
    const modelo = await db.dbGet(`SELECT nome, html_content, ativo FROM contract_templates WHERE slug = ?`, [contrato.template_slug]);
    if (contrato.html_personalizado) return { nome: (modelo && modelo.nome) || (MODELOS[contrato.tipo] || {}).nome || 'Contrato', html_content: (modelo && modelo.html_content) || '' };
    if (!modelo || Number(modelo.ativo) === 0) throw new RhError('RH_MODELO_INDISPONIVEL', 409, 'Modelo de contrato inativo ou removido.');
    return modelo;
}

/** Gera (ou gera de novo) o PDF a partir do modelo; contrato → aguardando_aprovacao. */
async function gerarPdf(db, { contrato, autorId }) {
    if (!['rascunho', 'aguardando_aprovacao'].includes(contrato.situacao)) {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Contrato "${contrato.situacao}" não pode ser gerado de novo.`);
    }
    const modelo = await textoBase(db, contrato);
    const colaborador = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    const gestor = colaborador.gestor_id ? await db.dbGet(`SELECT COALESCE(name, nome) AS nome FROM usuarios WHERE id = ?`, [colaborador.gestor_id]) : null;
    // texto personalizado (editor) tem prioridade sobre o modelo; os campos {{...}} vêm da ficha nos dois casos
    const html = contrato.html_personalizado || modelo.html_content;
    const pdf = await htmlParaPdf(preencher(html, dadosDoContrato(colaborador, { gestorNome: gestor ? gestor.nome : '' })), { titulo: `${modelo.nome} — ${colaborador.nome}` });
    const arq = await Storage.salvarArquivo(db, {
        buffer: pdf, nomeOriginal: `${modelo.nome} - ${colaborador.nome}.pdf`, categoria: 'contrato', donoTipo: 'colaborador',
        donoId: colaborador.id, tenantId: contrato.tenant_id, enviadoPor: autorId, limiteBytes: Storage.LIMITE_DOCUMENTO,
    });
    // a versão anterior sai da ficha (o arquivo fica guardado)
    if (contrato.pdf_arquivo_id) await db.dbRun(`UPDATE rh_arquivos SET removido_em = CURRENT_TIMESTAMP WHERE id = ? AND removido_em IS NULL`, [contrato.pdf_arquivo_id]);
    await db.dbRun(`UPDATE rh_contratos SET situacao = 'aguardando_aprovacao', pdf_arquivo_id = ?, erro = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [arq.id, contrato.id]);
    return db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [contrato.id]);
}

// ─────────────────────────── envio, assinatura e desfazer (Task 2) ───────────────────────────
let fornecedor = () => require('../AutentiqueService');
const autentique = () => fornecedor();
/** Testes trocam a Autentique por um simulado. */
function _usarAutentique(f) { fornecedor = f ? () => f : () => require('../AutentiqueService'); }

const PRAZO_ASSINATURA_DIAS = 10;
const ENVIO_TRAVADO_MS = 5 * 60 * 1000; // "enviando" parado há 5 min (queda do app no meio) pode ser reenviado
const ABERTAS = ['rascunho', 'aguardando_aprovacao', 'enviando', 'enviado'];

/** Melhor esforço: o link de assinatura deixa de valer. */
async function cancelarNaAutentique(documentoId) {
    if (!documentoId) return false;
    try { return await autentique().deleteDocument(String(documentoId)); }
    catch (e) { console.warn('[rh] não foi possível cancelar o documento na Autentique:', documentoId, e.message); return false; }
}

async function jaEnfileirado(db, tipo, contratoId) {
    return !!(await db.dbGet(`SELECT id FROM rh_eventos_saida WHERE tipo = ? AND payload_json LIKE ?`, [tipo, `%"contrato_id":"${contratoId}"%`]));
}

async function registrarAuditoria(db, { userId = 'system', userName = 'Sistema', acao, entidadeId, detalhes }) {
    try {
        await db.dbRun(`INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, 'rh_contratos', ?, ?, NULL)`,
            [userId, userName, acao, entidadeId, JSON.stringify(detalhes || {})]);
    } catch (e) { console.warn('[rh] auditoria falhou:', e.message); }
}

/**
 * "Aprovar e enviar": manda o PDF para a Autentique. Erro da Autentique → contrato continua
 * aguardando aprovação com o erro (o botão tenta de novo).
 */
async function enviar(db, { contrato, aprovador, aprovadorEhAdmin, revisado = false }) {
    const travado = contrato.situacao === 'enviando' && contrato.updated_at && (Date.now() - new Date(contrato.updated_at)) > ENVIO_TRAVADO_MS;
    if (!(contrato.situacao === 'aguardando_aprovacao' || travado) || !contrato.pdf_arquivo_id) {
        if (contrato.situacao === 'enviando') throw new RhError('RH_EM_PROCESSAMENTO', 409, 'O envio já está em andamento. Aguarde alguns segundos e recarregue.');
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, contrato.situacao === 'rascunho' ? 'Gere o PDF do contrato antes de enviar.' : `Contrato "${contrato.situacao}" não pode ser enviado.`);
    }
    const aditivo = contrato.tipo === 'aditivo';
    const col = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    if (aditivo ? !col || !SITUACOES_ADITIVO.includes(col.situacao) : !col || col.situacao !== 'em_admissao') {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, aditivo ? 'Termo aditivo só para colaborador ativo, afastado ou em férias.' : 'O colaborador não está mais em admissão.');
    }
    if (!col.email) throw new RhError('RH_COLABORADOR_INVALIDO', 400, 'Informe o e-mail do colaborador na ficha antes de enviar o contrato para assinatura.');
    if (contrato.html_personalizado && !revisado) {
        throw new RhError('RH_REVISAO_TEXTO', 400, 'O texto deste contrato foi alterado: marque "Revisei as alterações do texto" antes de aprovar.');
    }
    // o perfil de acesso só vale na ativação (contrato de admissão); o aditivo não cria acesso
    if (!aditivo && ['admin', 'rh'].includes(col.perfil_erp) && !aprovadorEhAdmin) {
        throw new RhError('RH_SEM_PERMISSAO', 403, 'Contrato com acesso Admin ou RH ao ERP precisa ser aprovado por Admin ou Super Admin.');
    }
    // a ficha mudou depois do último PDF (ex.: refazer falhou): refaz antes de enviar
    if (contrato.situacao === 'aguardando_aprovacao' && col.updated_at && contrato.updated_at && new Date(col.updated_at) > new Date(contrato.updated_at)) {
        contrato = await gerarPdf(db, { contrato, autorId: aprovador.id });
    }
    const at = autentique();
    if (at.isMock && process.env.NODE_ENV === 'production') {
        throw new RhError('RH_AUTENTIQUE_INDISPONIVEL', 503, 'Assinatura digital não configurada (AUTENTIQUE_TOKEN).');
    }
    const repNome = process.env.RH_REPRESENTANTE_NOME || aprovador.nome;
    const repEmail = process.env.RH_REPRESENTANTE_EMAIL || aprovador.email;
    if (!repEmail) throw new RhError('RH_COLABORADOR_INVALIDO', 400, 'Defina o representante da empresa (RH_REPRESENTANTE_EMAIL) ou cadastre seu e-mail.');
    const signers = [{ name: col.nome, email: col.email }];
    if (String(repEmail).toLowerCase() !== String(col.email).toLowerCase()) signers.push({ name: repNome, email: repEmail });
    const tipoBase = aditivo ? await tipoDaOrigem(db, contrato) : contrato.tipo;
    if (tipoBase === 'estagio') {
        let x = {};
        try { x = col.contrato_extras ? JSON.parse(col.contrato_extras) : {}; } catch (_) { x = {}; }
        // termo de estágio é tripartite: a instituição de ensino assina quando o e-mail dela estiver na ficha
        if (x.instituicao_email && !signers.some((s) => s.email.toLowerCase() === x.instituicao_email.toLowerCase())) {
            signers.push({ name: x.instituicao_representante || x.instituicao_nome || 'Instituição de ensino', email: x.instituicao_email });
        }
    }
    // reserva: dois cliques (ou duas abas) não criam dois documentos na Autentique
    const agora = new Date();
    const reserva = await db.dbRun(`UPDATE rh_contratos SET situacao = 'enviando', updated_at = ? WHERE id = ?
        AND (situacao = 'aguardando_aprovacao' OR (situacao = 'enviando' AND updated_at < ?))`, [agora, contrato.id, new Date(agora - ENVIO_TRAVADO_MS)]);
    if (!reserva.changes) throw new RhError('RH_EM_PROCESSAMENTO', 409, 'O envio já está em andamento. Aguarde alguns segundos e recarregue.');
    const devolver = (msg) => db.dbRun(`UPDATE rh_contratos SET situacao = 'aguardando_aprovacao', erro = ?, updated_at = ? WHERE id = ? AND situacao = 'enviando'`,
        [String(msg).slice(0, 500), new Date(), contrato.id]);
    let doc;
    try {
        const arq = await db.dbGet(`SELECT caminho FROM rh_arquivos WHERE id = ?`, [contrato.pdf_arquivo_id]);
        const pdf = require('fs').readFileSync(arq.caminho);
        doc = await at.createDocumentFromPdf({
            name: aditivo ? `Termo aditivo nº ${contrato.aditivo_numero || 1} — ${col.nome}` : `Contrato ${contrato.tipo.toUpperCase()} — ${col.nome}`, pdf, signers,
            message: aditivo ? 'Termo aditivo ao seu contrato para sua assinatura. Em caso de dúvida, fale com o RH.'
                : 'Contrato de trabalho para sua assinatura. Em caso de dúvida, fale com o RH.' });
    } catch (e) {
        await devolver(e.message || e);
        throw new RhError('RH_AUTENTIQUE_FALHOU', 502, 'A Autentique não aceitou o envio agora. Tente de novo em alguns minutos.');
    }
    const sigCol = (doc.signatures || []).find((x) => String(x.email || '').toLowerCase() === String(col.email).toLowerCase());
    const u = await db.dbRun(`UPDATE rh_contratos SET situacao = 'enviado', autentique_id = ?, autentique_link = ?, enviado_em = CURRENT_TIMESTAMP,
        aprovado_por = ?, erro = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND situacao = 'enviando'`,
        [String(doc.id), sigCol ? sigCol.link || null : null, aprovador.id, contrato.id]);
    if (!u.changes) {
        // perdemos a reserva (ex.: cancelado no meio do envio): o documento criado não pode ficar valendo
        await cancelarNaAutentique(doc.id);
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'O contrato mudou enquanto você agia. Recarregue a página.');
    }
    await Eventos.enfileirar(db, { tipo: 'rh.contrato.enviado', payload: { contrato_id: contrato.id, colaborador_id: col.id }, tenantId: contrato.tenant_id });
    return { contrato: await db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [contrato.id]), signatarios: signers.map((x) => x.email) };
}

/**
 * "Corrigir e reenviar": contrato enviado com dado errado (ex.: e-mail digitado errado na ficha).
 * Cancela o documento na Autentique, gera o PDF de novo com os dados atuais da ficha e envia outra vez.
 * A contratação não é desfeita e o prazo de 10 dias recomeça.
 */
async function reenviar(db, { contrato, aprovador, aprovadorEhAdmin, autorId }) {
    if (contrato.situacao !== 'enviado') throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Só dá para reenviar contrato enviado (este está "${contrato.situacao}").`);
    const col = await db.dbGet(`SELECT email, perfil_erp FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    if (!col || !col.email) throw new RhError('RH_COLABORADOR_INVALIDO', 400, 'Informe o e-mail do colaborador na ficha antes de reenviar.');
    if (['admin', 'rh'].includes(col.perfil_erp) && !aprovadorEhAdmin) {
        throw new RhError('RH_SEM_PERMISSAO', 403, 'Contrato com acesso Admin ou RH ao ERP precisa ser aprovado por Admin ou Super Admin.');
    }
    const u = await db.dbRun(`UPDATE rh_contratos SET situacao = 'aguardando_aprovacao', autentique_id = NULL, autentique_link = NULL, enviado_em = NULL,
        ultimo_lembrete_em = NULL, erro = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND situacao = 'enviado'`, [contrato.id]);
    if (!u.changes) throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'O contrato mudou enquanto você agia. Recarregue a página.');
    await cancelarNaAutentique(contrato.autentique_id);
    await registrarAuditoria(db, { userId: autorId, acao: 'RH_CONTRATO_REENVIO', entidadeId: contrato.id, detalhes: { documento_anterior: contrato.autentique_id } });
    let atual = await db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [contrato.id]);
    atual = await gerarPdf(db, { contrato: atual, autorId });
    // o texto não mudou desde a aprovação anterior
    return enviar(db, { contrato: atual, aprovador, aprovadorEhAdmin, revisado: true });
}

/**
 * Webhook "documento finalizado": guarda o PDF assinado e ativa o colaborador.
 * Idempotente e re-executável: se uma etapa falhou (a Autentique reenvia), o reenvio completa o que faltou.
 */
async function concluirAssinatura(db, { contrato, urlAssinado = null }) {
    if (['recusado', 'expirado', 'cancelado'].includes(contrato.situacao)) {
        // assinou depois de encerrado: não reativa sozinho, mas o RH precisa saber
        await registrarAuditoria(db, { acao: 'RH_CONTRATO_ASSINADO_APOS_ENCERRAR', entidadeId: contrato.id, detalhes: { situacao: contrato.situacao } });
        await db.dbRun(`UPDATE rh_contratos SET erro = ? WHERE id = ?`, [`Assinado na Autentique depois de ${contrato.situacao}: confira com a pessoa.`, contrato.id]);
        console.warn('[rh] contrato assinado depois de encerrado:', contrato.id, contrato.situacao);
        return { resultado: 'apos_encerrar' };
    }
    if (!['enviado', 'assinado'].includes(contrato.situacao)) return { resultado: 'ignorado' };
    const at = autentique();
    let primeiraVez = false;
    if (contrato.situacao === 'enviado') {
        const url = urlAssinado || (await at.getDocumentFiles(contrato.autentique_id)).signed;
        if (!url) throw new Error('PDF assinado ainda indisponível na Autentique');
        const pdf = await at.baixarArquivo(url);
        // reserva: só um processamento passa daqui
        const u = await db.dbRun(`UPDATE rh_contratos SET situacao = 'assinado', assinado_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND situacao = 'enviado'`, [contrato.id]);
        if (!u.changes) return { resultado: 'duplicado' };
        primeiraVez = true;
        contrato = { ...contrato, situacao: 'assinado', _pdf: pdf };
    }
    const col = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    const faltaPdf = !contrato.assinado_arquivo_id;
    const faltaAtivar = col && col.situacao === 'em_admissao';
    const faltaEvento = !(await jaEnfileirado(db, 'rh.contrato.assinado', contrato.id));
    if (!primeiraVez && !faltaPdf && !faltaAtivar && !faltaEvento) return { resultado: 'duplicado' };
    const problemas = [];
    if (faltaPdf) {
        try {
            const pdf = contrato._pdf || await at.baixarArquivo(urlAssinado || (await at.getDocumentFiles(contrato.autentique_id)).signed);
            const arq = await Storage.salvarArquivo(db, {
                buffer: pdf, nomeOriginal: `${contrato.tipo === 'aditivo' ? `Termo aditivo nº ${contrato.aditivo_numero || 1} assinado` : 'Contrato assinado'} - ${col ? col.nome : contrato.colaborador_id}.pdf`, categoria: 'contrato_assinado',
                donoTipo: 'colaborador', donoId: contrato.colaborador_id, tenantId: contrato.tenant_id, enviadoPor: 'system', limiteBytes: 30 * 1024 * 1024,
            });
            await db.dbRun(`UPDATE rh_contratos SET assinado_arquivo_id = ? WHERE id = ? AND assinado_arquivo_id IS NULL`, [arq.id, contrato.id]);
        } catch (e) { problemas.push('PDF assinado não foi salvo: ' + e.message); }
    }
    let ativacao = null;
    if (faltaAtivar) {
        try {
            // a aprovação do envio já exigiu Admin para acesso Admin/RH
            ativacao = await Colab.ativarColaborador(db, { colaborador: col, autorId: contrato.aprovado_por || 'system', tenantId: contrato.tenant_id, permitirPrivilegiado: true });
        } catch (e) { problemas.push('Ativação automática falhou (use "Ativar" na ficha): ' + e.message); }
    }
    await db.dbRun(`UPDATE rh_contratos SET erro = ? WHERE id = ?`, [problemas.length ? problemas.join(' | ').slice(0, 1000) : null, contrato.id]);
    // aditivo assinado: ficha e contrato voltam a bater
    if (primeiraVez && contrato.tipo === 'aditivo') await db.dbRun(`UPDATE rh_colaboradores SET contrato_pendencias = NULL WHERE id = ?`, [contrato.colaborador_id]);
    if (primeiraVez) await registrarAuditoria(db, { acao: contrato.tipo === 'aditivo' ? 'RH_ADITIVO_ASSINADO' : 'RH_CONTRATO_ASSINADO', entidadeId: contrato.id, detalhes: { colaborador: contrato.colaborador_id, usuario: ativacao && ativacao.usuarioId, problemas } });
    if (ativacao) await registrarAuditoria(db, { acao: 'RH_COLABORADOR_ATIVADO', entidadeId: contrato.colaborador_id, detalhes: { usuario: ativacao.usuarioId, conviteEmail: ativacao.conviteEmail, via: 'contrato_assinado' } });
    if (faltaEvento) await Eventos.enfileirar(db, { tipo: 'rh.contrato.assinado', payload: { contrato_id: contrato.id, colaborador_id: contrato.colaborador_id }, tenantId: contrato.tenant_id });
    return { resultado: primeiraVez ? 'assinado' : 'completado', problemas };
}

/**
 * Recusado ou expirado: a contratação é desfeita. Candidatura volta para "proposta";
 * colaborador em admissão sem documentos próprios é apagado, com documentos fica desligado.
 */
async function desfazer(db, { contrato, situacao, autorId = 'system' }) {
    if (!['recusado', 'expirado', 'cancelado'].includes(situacao)) throw new Error('situação inválida: ' + situacao);
    const u = await db.dbRun(`UPDATE rh_contratos SET situacao = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND situacao IN (${ABERTAS.map(() => '?').join(', ')})`, [situacao, contrato.id, ...ABERTAS]);
    // reenvio depois de uma falha no meio: as etapas abaixo são condicionais e completam o que faltou
    if (!u.changes && contrato.situacao !== situacao) return { resultado: 'ignorado' };
    if (u.changes && ['cancelado', 'expirado'].includes(situacao)) await cancelarNaAutentique(contrato.autentique_id);
    // aditivo que não valeu: o PDF não assinado sai dos documentos da ficha (o arquivo fica guardado)
    if (contrato.tipo === 'aditivo' && contrato.pdf_arquivo_id) {
        await db.dbRun(`UPDATE rh_arquivos SET removido_em = CURRENT_TIMESTAMP WHERE id = ? AND removido_em IS NULL`, [contrato.pdf_arquivo_id]);
    }
    const col = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    let colaborador = null;
    // sem candidatura (contrato criado à mão na ficha): só o contrato é encerrado, a ficha fica
    if (col && col.situacao === 'em_admissao' && contrato.candidatura_id) {
        // documentos próprios = tudo menos os PDFs gerados/assinados por este fluxo (contrato enviado à mão conta)
        const docs = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_arquivos WHERE dono_tipo = 'colaborador' AND dono_id = ? AND removido_em IS NULL
            AND id NOT IN (SELECT pdf_arquivo_id FROM rh_contratos WHERE colaborador_id = ? AND pdf_arquivo_id IS NOT NULL
                           UNION SELECT assinado_arquivo_id FROM rh_contratos WHERE colaborador_id = ? AND assinado_arquivo_id IS NOT NULL)`, [col.id, col.id, col.id]);
        const certs = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_certificacoes WHERE colaborador_id = ?`, [col.id]);
        if (Number(docs.n) === 0 && Number(certs.n) === 0) {
            await db.dbRun(`UPDATE rh_arquivos SET removido_em = CURRENT_TIMESTAMP WHERE dono_tipo = 'colaborador' AND dono_id = ? AND removido_em IS NULL`, [col.id]);
            await db.dbRun(`DELETE FROM rh_colaboradores WHERE id = ? AND situacao = 'em_admissao'`, [col.id]);
            colaborador = 'apagado';
        } else {
            await db.dbRun(`UPDATE rh_colaboradores SET situacao = 'desligado', candidatura_id = NULL, desligamento = CURRENT_DATE,
                motivo_desligamento = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [`Contrato ${situacao} — contratação desfeita`, col.id]);
            colaborador = 'desligado';
        }
    }
    let candidatura = null;
    if (contrato.candidatura_id) {
        const c = await db.dbGet(`SELECT id, vaga_id FROM rh_candidaturas WHERE id = ? AND etapa = 'contratado'`, [contrato.candidatura_id]);
        if (c) {
            await db.dbRun(`UPDATE rh_candidaturas SET etapa = 'proposta', etapa_desde = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [c.id]);
            await require('./candidaturas').inserirEvento(db, contrato.tenant_id, c.id, { tipo: 'etapa', etapa_de: 'contratado', etapa_para: 'proposta',
                texto: `Contrato ${situacao} — contratação desfeita`, autor_id: autorId });
            candidatura = 'proposta';
            // a vaga preenchida por esta contratação volta a ficar aberta
            const vaga = await db.dbGet(`SELECT id, situacao, quantidade FROM rh_vagas WHERE id = ?`, [c.vaga_id]);
            const n = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_candidaturas WHERE vaga_id = ? AND etapa = 'contratado'`, [c.vaga_id]);
            if (vaga && vaga.situacao === 'preenchida' && Number(n.n) < Number(vaga.quantidade || 1)) {
                await db.dbRun(`UPDATE rh_vagas SET situacao = 'aberta', encerrada_em = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND situacao = 'preenchida'`, [vaga.id]);
            }
        }
    }
    if (u.changes) await registrarAuditoria(db, { userId: autorId, acao: situacao === 'recusado' ? 'RH_CONTRATO_RECUSADO' : situacao === 'expirado' ? 'RH_CONTRATO_EXPIRADO' : 'RH_CONTRATO_CANCELADO',
        entidadeId: contrato.id, detalhes: { colaborador: contrato.colaborador_id, resultado_colaborador: colaborador, candidatura } });
    if (situacao !== 'cancelado' && !(await jaEnfileirado(db, `rh.contrato.${situacao}`, contrato.id))) {
        await Eventos.enfileirar(db, { tipo: `rh.contrato.${situacao}`, payload: { contrato_id: contrato.id, colaborador_id: contrato.colaborador_id, candidatura_id: contrato.candidatura_id }, tenantId: contrato.tenant_id });
    }
    return { resultado: situacao, colaborador, candidatura };
}

/** Rotina diária: enviados há mais de 10 dias sem assinatura → expirado. */
async function expirarVencidos(db, { agora = new Date() } = {}) {
    const limite = new Date(agora.getTime() - PRAZO_ASSINATURA_DIAS * 86400000);
    const lista = await db.dbAll(`SELECT * FROM rh_contratos WHERE situacao = 'enviado' AND enviado_em < ?`, [limite]);
    let expirados = 0;
    for (const c of lista) {
        try {
            // antes de expirar, confere na Autentique: se assinaram e o aviso se perdeu, conclui em vez de desfazer
            const v = await verificarNaAutentique(db, { contrato: c });
            if (v.resultado !== 'pendente') continue;
            if ((await desfazer(db, { contrato: c, situacao: 'expirado' })).resultado === 'expirado') expirados++;
        }
        catch (e) { console.warn('[rh] expiração do contrato', c.id, 'falhou:', e.message); }
    }
    return { avaliados: lista.length, expirados };
}


/**
 * Ficha de uma contratação desfeita (contrato cancelado, recusado ou expirado; nunca ativada e sem contrato assinado)
 * pode ser excluída: não houve vínculo, então não há prazo legal de guarda. Devolve o motivo do bloqueio ou null.
 */
async function bloqueioExclusao(db, colaborador) {
    if (colaborador.situacao !== 'desligado') return 'Só fichas desligadas podem ser excluídas.';
    if (colaborador.usuario_id) return 'Esta pessoa teve acesso ao ERP: a ficha fica guardada pelo prazo legal.';
    const assinado = await db.dbGet(`SELECT id FROM rh_contratos WHERE colaborador_id = ? AND situacao = 'assinado'`, [colaborador.id]);
    if (assinado) return 'Há contrato assinado: a ficha fica guardada pelo prazo legal.';
    const desfeito = await db.dbGet(`SELECT id FROM rh_contratos WHERE colaborador_id = ? AND situacao IN ('cancelado', 'recusado', 'expirado')`, [colaborador.id]);
    if (!desfeito) return 'Só fichas de contratação desfeita (contrato cancelado, recusado ou expirado) podem ser excluídas.';
    const ativado = await db.dbGet(`SELECT id FROM logs_auditoria WHERE acao = 'RH_COLABORADOR_ATIVADO' AND entidade_id = ?`, [colaborador.id]);
    if (ativado) return 'Esta pessoa chegou a ser ativada: a ficha fica guardada pelo prazo legal.';
    return null;
}

/** Exclui a ficha e os arquivos dela (do disco também). Os contratos ficam no histórico, sem os arquivos. */
async function excluirFicha(db, { colaborador }) {
    const motivo = await bloqueioExclusao(db, colaborador);
    if (motivo) throw new RhError('RH_EXCLUSAO_BLOQUEADA', 409, motivo);
    const arquivos = await db.dbAll(`SELECT id, caminho FROM rh_arquivos WHERE dono_tipo = 'colaborador' AND dono_id = ?`, [colaborador.id]);
    await db.dbRun(`UPDATE rh_arquivos SET removido_em = COALESCE(removido_em, CURRENT_TIMESTAMP) WHERE dono_tipo = 'colaborador' AND dono_id = ?`, [colaborador.id]);
    await db.dbRun(`DELETE FROM rh_colaboradores WHERE id = ? AND situacao = 'desligado'`, [colaborador.id]);
    const fs = require('fs');
    for (const a of arquivos) { try { fs.unlinkSync(a.caminho); } catch (_) { /* já não existe */ } }
    return { arquivos: arquivos.length };
}

/**
 * Ficha editada com contrato ainda não assinado: rascunho/aguardando → PDF refeito (e tipo CLT/PJ atualizado);
 * mudou para Estágio → contrato automático cancelado; enviado → avisa para usar "Corrigir e reenviar".
 */
async function aposEdicao(db, { contrato, campos, autorId }) {
    if (['enviando', 'enviado'].includes(contrato.situacao)) return 'enviado';
    if (campos.tipo_contrato && contrato.tipo !== 'aditivo') {
        const tipo = TIPO_POR_CONTRATO[campos.tipo_contrato];
        if (!tipo) {
            await db.dbRun(`UPDATE rh_contratos SET situacao = 'cancelado', erro = 'Tipo de contrato mudou para Estágio: sem contrato automático.', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [contrato.id]);
            return 'cancelado';
        }
        if (tipo !== contrato.tipo) {
            await db.dbRun(`UPDATE rh_contratos SET tipo = ?, template_slug = ? WHERE id = ?`, [tipo, MODELOS[tipo].slug, contrato.id]);
            contrato = await db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [contrato.id]);
        }
    }
    try { await gerarPdf(db, { contrato, autorId }); return 'regerado'; }
    catch (e) {
        await db.dbRun(`UPDATE rh_contratos SET erro = ? WHERE id = ?`, [('PDF não foi refeito: ' + e.message).slice(0, 500), contrato.id]);
        return 'falhou';
    }
}

/** Nome, e-mail e telefone corrigidos na ficha também no cadastro do candidato. */
async function sincronizarCandidato(db, { colaborador, campos, tenantId }) {
    const mapa = { nome: 'nome', email: 'email', telefone: 'telefone' };
    const mudou = Object.keys(mapa).filter((k) => campos[k] !== undefined && (campos[k] || null) !== (colaborador[k] || null));
    if (!mudou.length || !colaborador.candidatura_id) return null;
    const cand = await db.dbGet(`SELECT p.id, p.anonimizado_em FROM rh_candidaturas c JOIN rh_candidatos p ON p.id = c.candidato_id WHERE c.id = ?`, [colaborador.candidatura_id]);
    if (!cand || cand.anonimizado_em) return null;
    const sets = [];
    const vals = [];
    for (const k of mudou) {
        if (k === 'email') {
            if (!campos.email) continue;
            const outro = await db.dbGet(`SELECT id FROM rh_candidatos WHERE tenant_id = ? AND email = ? AND id <> ?`, [tenantId, campos.email, cand.id]);
            if (outro) return 'conflito';
        }
        if (k === 'nome' && !campos.nome) continue;
        sets.push(`${mapa[k]} = ?`); vals.push(campos[k] || null);
    }
    if (!sets.length) return null;
    await db.dbRun(`UPDATE rh_candidatos SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [...vals, cand.id]);
    return 'atualizado';
}

// ─────────────────────────── texto editável e termo aditivo (Fase 3c) ───────────────────────────
const SITUACOES_ADITIVO = ['ativo', 'afastado', 'ferias'];
const EDITAVEIS = ['rascunho', 'aguardando_aprovacao', 'enviado'];

async function tipoDaOrigem(db, contrato) {
    const o = contrato.origem_id ? await db.dbGet(`SELECT tipo FROM rh_contratos WHERE id = ?`, [contrato.origem_id]) : null;
    return o ? o.tipo : 'clt';
}

let _chaves = null;
/** Campos {{...}} que existem (os mesmos para todos os modelos). */
function chavesConhecidas() {
    if (!_chaves) _chaves = new Set(Object.keys(Texto.achatar(dadosDoContrato({}))));
    return _chaves;
}

async function modeloLimpo(db, contrato) {
    if (contrato.tipo === 'aditivo') return null;
    await garantirModelos(db);
    const m = await db.dbGet(`SELECT html_content FROM contract_templates WHERE slug = ?`, [contrato.template_slug]);
    return m ? Texto.sanitizarTexto(m.html_content) : null;
}

/** Texto para o editor: HTML com {{campos}}, valores atuais da ficha e o modelo (para comparar). */
async function textoParaEdicao(db, { contrato }) {
    const col = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    const gestor = col && col.gestor_id ? await db.dbGet(`SELECT COALESCE(name, nome) AS nome FROM usuarios WHERE id = ?`, [col.gestor_id]) : null;
    const modelo = await modeloLimpo(db, contrato);
    return {
        html: Texto.sanitizarTexto(contrato.html_personalizado || modelo || ''),
        personalizado: !!contrato.html_personalizado,
        modelo_html: modelo,
        aditivo: contrato.tipo === 'aditivo',
        situacao: contrato.situacao,
        editavel: EDITAVEIS.includes(contrato.situacao),
        campos: Texto.listaCampos(dadosDoContrato(col || {}, { gestorNome: gestor ? gestor.nome : '' })),
    };
}

/** Volta um contrato enviado para "aguardando aprovação": o pedido de assinatura atual deixa de valer. */
async function voltarParaAprovacao(db, { contrato, autorId, motivo }) {
    const u = await db.dbRun(`UPDATE rh_contratos SET situacao = 'aguardando_aprovacao', autentique_id = NULL, autentique_link = NULL, enviado_em = NULL,
        ultimo_lembrete_em = NULL, erro = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND situacao = 'enviado'`, [contrato.id]);
    if (!u.changes) throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'O contrato mudou enquanto você agia. Recarregue a página.');
    await cancelarNaAutentique(contrato.autentique_id);
    await registrarAuditoria(db, { userId: autorId, acao: 'RH_CONTRATO_ASSINATURA_CANCELADA', entidadeId: contrato.id, detalhes: { documento_anterior: contrato.autentique_id, motivo } });
    return db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [contrato.id]);
}

/**
 * Salva o texto editado e refaz o PDF. Contrato já enviado: exige confirmação, cancela o pedido na Autentique
 * e volta para aprovação — a versão nova precisa ser assinada de novo.
 */
async function salvarTexto(db, { contrato, html, autorId, autorNome, confirmarCancelamento = false }) {
    if (!EDITAVEIS.includes(contrato.situacao)) {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, contrato.situacao === 'assinado'
            ? 'Contrato assinado não muda: use "Alterar contrato" para criar um termo aditivo.' : `Contrato "${contrato.situacao}" não pode ser editado.`);
    }
    const limpo = Texto.sanitizarTexto(html);
    if (Texto.textoVisivel(limpo).length < 20) throw new RhError('RH_TEXTO_INVALIDO', 400, 'O texto do contrato ficou vazio.');
    Texto.validarCampos(limpo, chavesConhecidas());
    const cancelou = contrato.situacao === 'enviado';
    if (cancelou) {
        if (!confirmarCancelamento) {
            throw new RhError('RH_CONFIRMAR_CANCELAMENTO', 409, 'Este contrato já foi enviado: ao salvar, o pedido de assinatura atual é cancelado e a versão nova precisa ser assinada de novo.');
        }
        contrato = await voltarParaAprovacao(db, { contrato, autorId, motivo: 'texto editado depois do envio' });
    }
    const modelo = await modeloLimpo(db, contrato);
    const antes = contrato.html_personalizado || modelo || '';
    // igual ao modelo: deixa de ser personalizado (volta a acompanhar o modelo)
    const novo = contrato.tipo !== 'aditivo' && modelo && limpo === modelo ? null : limpo;
    const u = await db.dbRun(`UPDATE rh_contratos SET html_personalizado = ?, texto_editado_por = ?, texto_editado_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND situacao IN ('rascunho', 'aguardando_aprovacao')`, [novo, autorId, contrato.id]);
    if (!u.changes) throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'O contrato mudou enquanto você agia. Recarregue a página.');
    await registrarAuditoria(db, { userId: autorId, userName: autorNome || 'RH', acao: 'RH_CONTRATO_TEXTO_EDITADO', entidadeId: contrato.id,
        detalhes: { colaborador: contrato.colaborador_id, personalizado: !!novo, antes, depois: novo || modelo } });
    const atual = await gerarPdf(db, { contrato: await db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [contrato.id]), autorId });
    return { contrato: atual, cancelouAssinatura: cancelou };
}

/** "Voltar ao modelo padrão": descarta o texto personalizado (antes do envio). */
async function restaurarModelo(db, { contrato, autorId, autorNome }) {
    if (contrato.tipo === 'aditivo') throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'O termo aditivo não tem modelo padrão.');
    if (!['rascunho', 'aguardando_aprovacao'].includes(contrato.situacao)) throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Contrato "${contrato.situacao}" não pode voltar ao modelo.`);
    if (!contrato.html_personalizado) return gerarPdf(db, { contrato, autorId });
    await db.dbRun(`UPDATE rh_contratos SET html_personalizado = NULL, texto_editado_por = ?, texto_editado_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [autorId, contrato.id]);
    await registrarAuditoria(db, { userId: autorId, userName: autorNome || 'RH', acao: 'RH_CONTRATO_TEXTO_RESTAURADO', entidadeId: contrato.id,
        detalhes: { colaborador: contrato.colaborador_id, antes: contrato.html_personalizado } });
    return gerarPdf(db, { contrato: await db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [contrato.id]), autorId });
}

/** Contrato assinado que vale hoje (o de admissão; os aditivos complementam). */
async function contratoBaseAssinado(db, colaboradorId) {
    return db.dbGet(`SELECT * FROM rh_contratos WHERE colaborador_id = ? AND situacao = 'assinado' AND tipo <> 'aditivo' ORDER BY assinado_em DESC LIMIT 1`, [colaboradorId]);
}

/**
 * "Alterar contrato": cria o termo aditivo (rascunho) com uma cláusula para cada dado que mudou na ficha.
 * O contrato assinado não muda; o aditivo passa pela mesma aprovação e assinatura.
 */
async function criarAditivo(db, { colaborador, tenantId, autorId }) {
    if (!SITUACOES_ADITIVO.includes(colaborador.situacao)) throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'Termo aditivo só para colaborador ativo, afastado ou em férias.');
    const base = await contratoBaseAssinado(db, colaborador.id);
    if (!base) throw new RhError('RH_SEM_CONTRATO_ASSINADO', 409, 'Não há contrato assinado no ERP para este colaborador: anexe o contrato em Documentos.');
    const numero = Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_contratos WHERE colaborador_id = ? AND tipo = 'aditivo'
        AND situacao IN ('rascunho', 'aguardando_aprovacao', 'enviando', 'enviado', 'assinado')`, [colaborador.id])).n) + 1;
    const html = Texto.htmlAditivo({ tipoBase: base.tipo, numero, assinadoEm: base.assinado_em, pendencias: Texto.lerPendencias(colaborador.contrato_pendencias) });
    const id = 'ctr_' + crypto.randomBytes(6).toString('hex');
    try {
        await db.dbRun(`INSERT INTO rh_contratos (id, tenant_id, colaborador_id, candidatura_id, template_slug, tipo, origem_id, aditivo_numero, html_personalizado, texto_editado_por, texto_editado_em)
            VALUES (?, ?, ?, NULL, 'rh-termo-aditivo', 'aditivo', ?, ?, ?, ?, CURRENT_TIMESTAMP)`, [id, tenantId, colaborador.id, base.id, numero, html, autorId]);
    } catch (e) {
        if (e && e.code === '23505') throw new RhError('RH_CONTRATO_EXISTENTE', 409, 'Já existe um contrato ou aditivo em andamento para este colaborador.');
        throw e;
    }
    await registrarAuditoria(db, { userId: autorId, acao: 'RH_ADITIVO_CRIADO', entidadeId: id, detalhes: { colaborador: colaborador.id, origem: base.id, numero } });
    return db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [id]);
}

/**
 * Confere o documento direto na Autentique (rede de segurança se um webhook se perder):
 * todos assinaram → conclui; alguém recusou → desfaz; senão segue pendente.
 */
async function verificarNaAutentique(db, { contrato }) {
    if (contrato.situacao !== 'enviado' || !contrato.autentique_id) return { resultado: 'ignorado', situacao: contrato.situacao };
    const info = await autentique().getDocumentFiles(contrato.autentique_id);
    // só quem precisa assinar: a lista da Autentique traz também o criador do documento (sem ação de assinar)
    const todas = info.signatures || [];
    const comAcao = todas.filter((s) => s.acao);
    const sigs = comAcao.length ? comAcao.filter((s) => /^SIGN/i.test(String(s.acao))) : todas.filter((s) => s.assinou || s.recusou || s.email);
    if (sigs.some((s) => s.recusou)) return desfazer(db, { contrato, situacao: 'recusado' });
    if (sigs.length && sigs.every((s) => s.assinou)) {
        if (!info.signed) return { resultado: 'pendente', motivo: 'Todos assinaram; a Autentique ainda está gerando o PDF assinado.' };
        return concluirAssinatura(db, { contrato, urlAssinado: info.signed });
    }
    return { resultado: 'pendente', assinaram: sigs.filter((s) => s.assinou).length, total: sigs.length };
}

/** Rotina (a cada hora): confere na Autentique os contratos enviados, caso algum webhook não tenha chegado. */
async function verificarEnviados(db, { limite = 30 } = {}) {
    const lista = await db.dbAll(`SELECT * FROM rh_contratos WHERE situacao = 'enviado' AND autentique_id IS NOT NULL ORDER BY enviado_em LIMIT ${Number(limite) | 0}`);
    const out = { avaliados: lista.length, concluidos: 0 };
    for (const c of lista) {
        try { const r = await verificarNaAutentique(db, { contrato: c }); if (['assinado', 'recusado'].includes(r.resultado)) out.concluidos++; }
        catch (e) { console.warn('[rh] verificação do contrato', c.id, 'na Autentique falhou:', e.message); }
    }
    return out;
}

module.exports = { textoParaEdicao, salvarTexto, restaurarModelo, criarAditivo, contratoBaseAssinado, chavesConhecidas, SITUACOES_ADITIVO, verificarNaAutentique, verificarEnviados, aposEdicao, sincronizarCandidato, bloqueioExclusao, excluirFicha, TIPO_POR_CONTRATO, PRAZO_ASSINATURA_DIAS, criarRascunho, dadosDoContrato, preencher, gerarPdf,
    enviar, reenviar, concluirAssinatura, desfazer, expirarVencidos, cancelarNaAutentique, ABERTAS, _usarAutentique, _autentique: autentique };
