/**
 * Assinatura eletrônica própria do ERP (Lei 14.063/2020, assinatura eletrônica simples).
 *
 * Fluxo: rascunho → enviar → cada signatário (em ordem) abre o documento logado no ERP, rola até o fim,
 * pede um código de 6 dígitos (vai por e-mail, vale 10 min, 5 tentativas), digita o nome, marca "li e concordo"
 * e assina. Ao assinar o último, o ERP gera o PDF com a página de assinaturas, guarda e envia cópia por e-mail.
 *
 * Provas guardadas por assinatura: usuário logado, e-mail, data/hora (UTC), IP, navegador, leitura até o fim,
 * nome digitado, versão e SHA-256 do texto assinado. O código nunca é guardado (só o hash) nem devolvido pela API.
 * Qualquer edição depois do envio invalida as assinaturas e abre uma nova versão.
 */
const crypto = require('crypto');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const CODIGO_VALIDADE_MIN = 10;
const CODIGO_MAX_TENTATIVAS = 5;
const CODIGO_ESPERA_SEG = 60;

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const novoId = (p) => `${p}_${crypto.randomBytes(8).toString('hex')}`;
const iso = (d) => (d || new Date()).toISOString();

class ErroAssinatura extends Error {
    constructor(mensagem, status = 400) { super(mensagem); this.status = status; }
}

function hashConteudo(titulo, conteudo) { return sha256(`${String(titulo).trim()}\n${String(conteudo).trim()}`); }
function codigoHash(sigId, codigo) { return sha256(`${sigId}:${codigo}`); }
function mailerPadrao() { return require('./Mailer'); }
const Modelos = require('./assinaturasModelos');
const Config = require('../config');

async function carregar(db, id, tenant) {
    const doc = await db.dbGet(`SELECT * FROM documentos_assinatura WHERE id = ? AND tenant_id = ?`, [id, tenant]);
    if (!doc) throw new ErroAssinatura('Documento não encontrado.', 404);
    const sigs = await db.dbAll(`SELECT * FROM documento_signatarios WHERE documento_id = ? ORDER BY ordem, id`, [id]);
    return { doc, sigs };
}

function publico(doc, sigs, usuarioId) {
    const proximo = sigs.find((s) => s.status !== 'assinado');
    const meu = usuarioId && doc.status === 'aguardando' && proximo && proximo.usuario_id === usuarioId ? proximo : null;
    const { pdf_base64, ...d } = doc; // eslint-disable-line no-unused-vars
    return {
        ...d,
        tem_pdf: !!doc.pdf_base64,
        minha_vez: !!meu,
        meu_signatario_id: meu ? meu.id : null,
        ja_li: meu ? !!meu.leu_ate_fim_em : false,
        signatarios: sigs.map((s) => ({
            id: s.id, ordem: s.ordem, papel: s.papel, nome: s.nome, status: s.status,
            assinado_em: s.assinado_em, versao_assinada: s.versao_assinada,
        })),
    };
}

const ehPortal = (id) => String(id || '').startsWith('portal:');

async function criar(db, { tenant = 'tnt_default', titulo, tipo = 'interno', conteudo, signatarios, referencia, criadoPor, hashFixo = null }) {
    if (!titulo || !String(titulo).trim()) throw new ErroAssinatura('Informe o título do documento.');
    if (!conteudo || !String(conteudo).trim()) throw new ErroAssinatura('O documento precisa ter texto.');
    if (!Array.isArray(signatarios) || !signatarios.length) throw new ErroAssinatura('Informe ao menos um signatário.');
    const id = novoId('dsg');
    await db.dbRun(
        `INSERT INTO documentos_assinatura (id, tenant_id, titulo, tipo, conteudo, versao, hash_conteudo, status, referencia_tipo, referencia_id, criado_por, criado_em)
         VALUES (?, ?, ?, ?, ?, 1, ?, 'rascunho', ?, ?, ?, ?)`,
        [id, tenant, String(titulo).trim(), tipo, String(conteudo).trim(), hashFixo || hashConteudo(titulo, conteudo),
            referencia?.tipo || null, referencia?.id || null, criadoPor || null, iso()],
    );
    let ordem = 0;
    for (const s of signatarios) {
        ordem++;
        let nome = s.nome; let email = s.email;
        if (s.usuario_id && !ehPortal(s.usuario_id)) {
            const u = await db.dbGet(`SELECT id, nome, email FROM usuarios WHERE id = ?`, [s.usuario_id]);
            if (!u) throw new ErroAssinatura(`Usuário do signatário ${ordem} não existe.`);
            nome = nome || u.nome; email = email || u.email;
        }
        await db.dbRun(
            `INSERT INTO documento_signatarios (id, documento_id, ordem, papel, usuario_id, nome, email) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [novoId('sig'), id, ordem, s.papel || null, s.usuario_id || null, nome || null, email ? String(email).trim().toLowerCase() : null],
        );
    }
    await registrarEvento(db, id, criadoPor, 'criado', `${String(titulo).trim()} (${signatarios.length} signatário(s))`);
    return carregar(db, id, tenant).then(({ doc, sigs }) => publico(doc, sigs, null));
}

/** Edita o texto. Depois do envio, invalida as assinaturas já feitas e abre nova versão. */
async function editar(db, id, tenant, { titulo, conteudo }, { mailer } = {}) {
    const { doc, sigs } = await carregar(db, id, tenant);
    if (doc.status === 'concluido') throw new ErroAssinatura('Documento já assinado por todos: crie uma nova versão como outro documento.', 409);
    if (doc.status === 'cancelado') throw new ErroAssinatura('Documento cancelado.', 409);
    if (doc.referencia_tipo === 'contrato') throw new ErroAssinatura('O texto de um contrato não se edita aqui: cancele o envio no contrato e envie de novo.', 409);
    const novoTitulo = (titulo ?? doc.titulo).trim();
    const novoConteudo = (conteudo ?? doc.conteudo).trim();
    const novoHash = hashConteudo(novoTitulo, novoConteudo);
    if (novoHash === doc.hash_conteudo) return publico(doc, sigs, null);
    const teveAssinatura = sigs.some((s) => s.status === 'assinado');
    const enviado = doc.status === 'aguardando';
    const versao = enviado ? doc.versao + 1 : doc.versao;
    await db.dbRun(
        `UPDATE documentos_assinatura SET titulo = ?, conteudo = ?, hash_conteudo = ?, versao = ? WHERE id = ?`,
        [novoTitulo, novoConteudo, novoHash, versao, id],
    );
    if (enviado) {
        await db.dbRun(
            `UPDATE documento_signatarios SET status = 'pendente', leu_ate_fim_em = NULL, codigo_hash = NULL, codigo_enviado_em = NULL,
                    codigo_expira_em = NULL, tentativas = 0, assinado_em = NULL, ip = NULL, user_agent = NULL, nome_digitado = NULL, hash_assinado = NULL
             WHERE documento_id = ?`, [id],
        );
        if (teveAssinatura) await avisarPrimeiro(db, id, tenant, mailer, `O texto de "${novoTitulo}" mudou; as assinaturas anteriores foram invalidadas e o documento voltou para assinar (versão ${versao}).`);
    }
    await registrarEvento(db, id, null, 'editado', `Texto alterado${enviado ? `; nova versão ${versao}${teveAssinatura ? ' e assinaturas anteriores invalidadas' : ''}` : ''}`);
    const r = await carregar(db, id, tenant);
    return publico(r.doc, r.sigs, null);
}

/** Hash de um evento: amarra o anterior, o documento, a posição, o momento, quem fez e o que foi feito. */
function hashDoEvento({ hashAnterior, documentoId, seq, quando, usuarioId, evento, detalhe }) {
    return sha256([hashAnterior || '', documentoId, seq, quando, usuarioId || '', evento, detalhe || ''].join('|'));
}
const conflitoUnico = (e) => e && (e.code === '23505' || /duplicate key|unique constraint/i.test(String(e.message)));

/**
 * Grava um evento na trilha do documento. Cada evento novo leva o hash do anterior (cadeia por documento):
 * alterar, apagar ou reordenar uma linha depois quebra a cadeia e `verificarTrilha` aponta onde.
 * Nunca registre código de assinatura nem dado desnecessário no `detalhe`.
 */
async function registrarEvento(db, documentoId, usuarioId, evento, detalhe, { agora } = {}) {
    for (let tentativa = 0; tentativa < 5; tentativa++) {
        const ultimo = await db.dbGet(
            `SELECT seq, hash_evento FROM documento_eventos WHERE documento_id = ? AND seq IS NOT NULL ORDER BY seq DESC LIMIT 1`, [documentoId],
        );
        const seq = (ultimo ? Number(ultimo.seq) : 0) + 1;
        const hashAnterior = ultimo ? ultimo.hash_evento : null;
        const quando = iso(agora);
        const detalheFinal = detalhe || null;
        const hashEvento = hashDoEvento({ hashAnterior, documentoId, seq, quando, usuarioId, evento, detalhe: detalheFinal });
        try {
            await db.dbRun(
                `INSERT INTO documento_eventos (id, documento_id, quando, usuario_id, evento, detalhe, seq, hash_anterior, hash_evento) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [novoId('evt'), documentoId, quando, usuarioId || null, evento, detalheFinal, seq, hashAnterior, hashEvento],
            );
            return { seq, hash: hashEvento };
        } catch (e) {
            if (!conflitoUnico(e) || tentativa === 4) throw e; // outro evento ocupou esta posição: lê de novo e encadeia depois dele
        }
    }
    return null;
}

/**
 * Confere a cadeia de eventos do documento. Eventos anteriores à trilha (sem hash) não entram na conta.
 * Devolve { ok, encadeados, anteriores, quebraEm, motivo, ultimoHash }.
 */
async function verificarTrilha(db, id, tenant) {
    const { doc } = await carregar(db, id, tenant);
    const todos = await db.dbAll(
        `SELECT id, documento_id, quando, usuario_id, evento, detalhe, seq, hash_anterior, hash_evento FROM documento_eventos WHERE documento_id = ? ORDER BY seq ASC, quando ASC`, [id],
    );
    const anteriores = todos.filter((e) => e.seq == null).length;
    const cadeia = todos.filter((e) => e.seq != null);
    const r = { ok: true, encadeados: cadeia.length, anteriores, quebraEm: null, motivo: null, ultimoHash: cadeia.length ? cadeia[cadeia.length - 1].hash_evento : null };
    const quebrou = (seq, motivo) => { r.ok = false; r.quebraEm = seq; r.motivo = motivo; return r; };
    let esperado = null; let posicao = 0;
    for (const e of cadeia) {
        posicao++;
        if (Number(e.seq) !== posicao) return quebrou(posicao, 'evento ausente ou fora de ordem');
        if ((e.hash_anterior || null) !== esperado) return quebrou(e.seq, 'elo anterior não confere');
        const hash = hashDoEvento({ hashAnterior: e.hash_anterior, documentoId: e.documento_id, seq: e.seq, quando: e.quando, usuarioId: e.usuario_id, evento: e.evento, detalhe: e.detalhe });
        if (hash !== e.hash_evento) return quebrou(e.seq, 'evento alterado');
        esperado = e.hash_evento;
    }
    if (doc.trilha_hash && doc.trilha_hash !== esperado) return quebrou(cadeia.length + 1, 'eventos finais ausentes');
    return r;
}

/**
 * Troca quem assina um papel (controlador ou encarregado) enquanto o documento é rascunho ou está aguardando.
 * Só vale para quem ainda não assinou. Se o texto cita o nome do signatário (termo do encarregado), o nome no
 * texto acompanha: isso abre nova versão e as assinaturas já feitas voltam a ser pedidas. Fica registrado no histórico.
 */
async function trocarSignatario(db, id, tenant, signatarioId, { usuarioId, nome, feitoPor } = {}, { mailer } = {}) {
    const { doc, sigs } = await carregar(db, id, tenant);
    if (doc.status === 'concluido') throw new ErroAssinatura('Documento já assinado por todos: crie um novo documento para outro signatário.', 409);
    if (doc.status === 'cancelado') throw new ErroAssinatura('Documento cancelado.', 409);
    const sig = sigs.find((s) => s.id === signatarioId);
    if (!sig) throw new ErroAssinatura('Signatário não encontrado neste documento.', 404);
    if (sig.status === 'assinado') throw new ErroAssinatura('Este signatário já assinou. Para trocá-lo, cancele o documento e crie outro com a pessoa certa.', 409);
    if (!usuarioId) throw new ErroAssinatura('Escolha o novo signatário.');
    const u = await db.dbGet(
        `SELECT id, COALESCE(nome, name, username) AS nome, email FROM usuarios
         WHERE id = ? AND COALESCE(ativo, 1) = 1 AND role <> 'cliente' AND client_id IS NULL`, [usuarioId]);
    if (!u) throw new ErroAssinatura('Usuário não encontrado ou inativo.', 404);
    if (doc.status === 'aguardando' && !u.email) throw new ErroAssinatura(`${u.nome} não tem e-mail confirmado: o código de assinatura vai por e-mail.`, 409);

    const modelo = doc.referencia_tipo === 'modelo' ? Modelos.MODELOS[doc.referencia_id] : null;
    const nomeNoTexto = (nome && String(nome).trim()) || u.nome;
    const novoConteudo = modelo && modelo.papelDoNome && modelo.papelDoNome === sig.papel ? modelo.renomear(doc.conteudo, nomeNoTexto) : doc.conteudo;
    const textoMudou = novoConteudo !== doc.conteudo;
    if (u.id === sig.usuario_id && !textoMudou) throw new ErroAssinatura('Esta pessoa já é o signatário desse papel.', 409);

    await db.dbRun(
        `UPDATE documento_signatarios SET usuario_id = ?, nome = ?, email = ?, leu_ate_fim_em = NULL, codigo_hash = NULL,
                codigo_enviado_em = NULL, codigo_expira_em = NULL, tentativas = 0 WHERE id = ?`,
        [u.id, u.nome, u.email ? String(u.email).trim().toLowerCase() : null, sig.id],
    );
    await registrarEvento(db, id, feitoPor, 'troca_signatario',
        `${sig.papel || 'Signatário ' + sig.ordem}: ${sig.nome || 'sem nome'} -> ${u.nome}${textoMudou ? ' (nome no texto atualizado)' : ''}`);

    let avisado = false;
    if (textoMudou) {
        const antes = sigs.some((s) => s.status === 'assinado');
        await editar(db, id, tenant, { conteudo: novoConteudo }, { mailer });
        avisado = antes && doc.status === 'aguardando';
    }
    if (doc.status === 'aguardando' && !avisado) {
        const atual = await carregar(db, id, tenant);
        const proximo = atual.sigs.find((s) => s.status !== 'assinado');
        if (proximo && proximo.id === sig.id) await avisarPrimeiro(db, id, tenant, mailer);
    }
    const r = await carregar(db, id, tenant);
    return publico(r.doc, r.sigs, null);
}

async function avisarPrimeiro(db, id, tenant, mailer, motivo) {
    const { doc, sigs } = await carregar(db, id, tenant);
    const proximo = sigs.find((s) => s.status !== 'assinado');
    if (!proximo || !proximo.email || ehPortal(proximo.usuario_id)) return;
    const m = mailer || mailerPadrao();
    const texto = `${motivo || `Há um documento para você assinar no ERP: "${doc.titulo}".`}\n\nEntre no ERP; o aviso "Documentos para assinar" abre o documento, que você lê e assina na mesma janela. O e-mail não traz link de assinatura de propósito.`;
    await m.enviarEmail({ to: proximo.email, subject: `Documento para assinar: ${doc.titulo}`, text: texto, html: `<p>${texto.replace(/\n\n/g, '</p><p>').replace(/&/g, '&amp;')}</p>` });
}

async function enviar(db, id, tenant, { mailer } = {}) {
    const { doc, sigs } = await carregar(db, id, tenant);
    if (doc.status !== 'rascunho') throw new ErroAssinatura('Só rascunhos podem ser enviados.', 409);
    for (const s of sigs) {
        if (!s.usuario_id) throw new ErroAssinatura(`O signatário ${s.ordem} precisa ser um usuário do ERP (assinatura dentro do sistema).`);
        if (!s.email) throw new ErroAssinatura(`O usuário ${s.nome || s.ordem} não tem e-mail confirmado: o código de assinatura vai por e-mail.`);
    }
    await db.dbRun(`UPDATE documentos_assinatura SET status = 'aguardando', enviado_em = ? WHERE id = ?`, [iso(), id]);
    await registrarEvento(db, id, null, 'enviado', `Versão ${doc.versao} enviada para ${sigs.length} signatário(s)`);
    await avisarPrimeiro(db, id, tenant, mailer);
    const r = await carregar(db, id, tenant);
    return publico(r.doc, r.sigs, null);
}

async function cancelar(db, id, tenant) {
    const { doc } = await carregar(db, id, tenant);
    if (doc.status === 'concluido') throw new ErroAssinatura('Documento já assinado por todos.', 409);
    await db.dbRun(`UPDATE documentos_assinatura SET status = 'cancelado' WHERE id = ?`, [id]);
    await registrarEvento(db, id, null, 'cancelado', `Versão ${doc.versao} cancelada`);
    const r = await carregar(db, id, tenant);
    return publico(r.doc, r.sigs, null);
}

async function listar(db, tenant, { status } = {}) {
    const params = [tenant];
    let where = `tenant_id = ?`;
    if (status) { where += ` AND status = ?`; params.push(status); }
    const docs = await db.dbAll(
        `SELECT id, titulo, tipo, versao, status, criado_em, enviado_em, concluido_em, referencia_tipo, referencia_id,
                (pdf_base64 IS NOT NULL) AS tem_pdf
         FROM documentos_assinatura WHERE ${where} ORDER BY criado_em DESC LIMIT 200`, params,
    );
    for (const d of docs) {
        d.signatarios = (await db.dbAll(`SELECT id, usuario_id, ordem, papel, nome, status, assinado_em FROM documento_signatarios WHERE documento_id = ? ORDER BY ordem`, [d.id]));
        const modelo = d.referencia_tipo === 'modelo' ? Modelos.MODELOS[d.referencia_id] : null;
        for (const sg of d.signatarios) sg.nome_no_texto = !!(modelo && modelo.papelDoNome && modelo.papelDoNome === sg.papel);
    }
    return docs;
}

/** Documentos aguardando a assinatura deste usuário, só quando é a vez dele. */
async function pendentesDoUsuario(db, tenant, usuarioId) {
    if (!usuarioId) return [];
    const docs = await db.dbAll(
        `SELECT d.id, d.titulo, d.tipo, d.versao, d.enviado_em FROM documentos_assinatura d
         WHERE d.tenant_id = ? AND d.status = 'aguardando'
           AND EXISTS (SELECT 1 FROM documento_signatarios s WHERE s.documento_id = d.id AND s.usuario_id = ? AND s.status = 'pendente')
         ORDER BY d.enviado_em`, [tenant, usuarioId],
    );
    const vez = [];
    for (const d of docs) {
        const sigs = await db.dbAll(`SELECT * FROM documento_signatarios WHERE documento_id = ? ORDER BY ordem`, [d.id]);
        const proximo = sigs.find((s) => s.status !== 'assinado');
        if (proximo && proximo.usuario_id === usuarioId) vez.push(d);
    }
    return vez;
}

async function abrir(db, id, tenant, usuarioId) {
    const { doc, sigs } = await carregar(db, id, tenant);
    const envolvido = sigs.some((s) => s.usuario_id === usuarioId);
    return { ...publico(doc, sigs, usuarioId), envolvido };
}

async function meuSignatarioDaVez(db, id, tenant, usuarioId) {
    const { doc, sigs } = await carregar(db, id, tenant);
    if (doc.status !== 'aguardando') throw new ErroAssinatura('Este documento não está aguardando assinaturas.', 409);
    const proximo = sigs.find((s) => s.status !== 'assinado');
    if (!proximo || proximo.usuario_id !== usuarioId) throw new ErroAssinatura('Não é a sua vez de assinar este documento.', 403);
    return { doc, sigs, sig: proximo };
}

/** Dias do prazo em que o signatário da vez recebe um lembrete (contados do envio). */
const DIAS_LEMBRETE = [3, 6, 9];

/** O signatário da vez recusa assinar, sempre com motivo. O documento é cancelado e quem pediu a assinatura é avisado. */
async function recusar(db, id, tenant, usuarioId, { motivo, ip, agora, mailer } = {}) {
    const { doc, sig } = await meuSignatarioDaVez(db, id, tenant, usuarioId);
    const m = String(motivo || '').trim();
    if (m.length < 5) throw new ErroAssinatura('Conte o motivo da recusa (mínimo de 5 caracteres).', 400);
    if (m.length > 500) throw new ErroAssinatura('O motivo da recusa pode ter até 500 caracteres.', 400);
    const quem = sig.nome || sig.email || `signatário ${sig.ordem}`;
    const r = await db.dbRun(`UPDATE documentos_assinatura SET status = 'cancelado' WHERE id = ? AND status = 'aguardando'`, [id]);
    if (!r.changes) throw new ErroAssinatura('O documento mudou enquanto você agia. Recarregue a página.', 409);
    await registrarEvento(db, id, usuarioId, 'recusa', `${sig.papel || 'Signatário'} ${sig.ordem} (${quem}) recusou: ${m}${ip ? ` (IP ${ip})` : ''}`, { agora });
    if (doc.referencia_tipo === 'contrato' && doc.referencia_id) {
        await require('./contratos/assinatura').recusadoPropria(db, { contratoId: doc.referencia_id, quem, motivo: m, mailer });
    } else if (doc.criado_por) {
        try {
            const criador = await db.dbGet(`SELECT email FROM usuarios WHERE id = ?`, [doc.criado_por]);
            if (criador && criador.email) {
                const texto = `${quem} recusou assinar "${doc.titulo}". Motivo: ${m}\n\nAjuste o documento no ERP e envie de novo.`;
                await (mailer || mailerPadrao()).enviarEmail({ to: criador.email, subject: `Documento recusado: ${doc.titulo}`, text: texto, html: `<p>${texto.replace(/\n\n/g, '</p><p>').replace(/&/g, '&amp;')}</p>` });
            }
        } catch (e) { console.warn('[assinaturas] aviso de recusa não enviado:', e.message); }
    }
    return { ok: true, status: 'cancelado' };
}

/** Rotina diária: lembra quem ainda precisa assinar documentos internos (dias 3, 6 e 9 desde o envio). Contratos têm o próprio lembrete. */
async function lembrarPendentes(db, { agora = new Date(), mailer } = {}) {
    const docs = await db.dbAll(
        `SELECT * FROM documentos_assinatura WHERE status = 'aguardando' AND enviado_em IS NOT NULL AND (referencia_tipo IS NULL OR referencia_tipo <> 'contrato')`);
    let enviados = 0;
    for (const doc of docs) {
        try {
            const dias = (agora.getTime() - new Date(doc.enviado_em).getTime()) / 86400000;
            const devidos = DIAS_LEMBRETE.filter((d) => dias >= d).length;
            if (devidos <= Number(doc.lembretes_enviados || 0)) continue;
            const sigs = await db.dbAll(`SELECT * FROM documento_signatarios WHERE documento_id = ? ORDER BY ordem`, [doc.id]);
            const proximo = sigs.find((x) => x.status !== 'assinado');
            await db.dbRun(`UPDATE documentos_assinatura SET lembretes_enviados = ?, ultimo_lembrete_em = ? WHERE id = ?`, [devidos, iso(agora), doc.id]);
            if (!proximo || !proximo.email || ehPortal(proximo.usuario_id)) continue;
            const texto = `Lembrete: o documento "${doc.titulo}" ainda aguarda a sua assinatura no ERP.\n\nEntre no ERP; o aviso "Documentos para assinar" abre o documento, que você lê e assina na mesma janela.`;
            await (mailer || mailerPadrao()).enviarEmail({ to: proximo.email, subject: `Lembrete: documento para assinar - ${doc.titulo}`, text: texto, html: `<p>${texto.replace(/\n\n/g, '</p><p>').replace(/&/g, '&amp;')}</p>` });
            await registrarEvento(db, doc.id, null, 'lembrete', `Lembrete ${devidos} enviado ao signatário ${proximo.ordem}`, { agora });
            enviados++;
        } catch (e) { console.warn('[assinaturas] lembrete do documento', doc.id, 'falhou:', e.message); }
    }
    return { avaliados: docs.length, enviados };
}

async function registrarLeitura(db, id, tenant, usuarioId, { agora } = {}) {
    const { sig } = await meuSignatarioDaVez(db, id, tenant, usuarioId);
    if (!sig.leu_ate_fim_em) {
        await db.dbRun(`UPDATE documento_signatarios SET leu_ate_fim_em = ? WHERE id = ?`, [iso(agora), sig.id]);
        await registrarEvento(db, id, usuarioId, 'leitura', `${sig.papel || 'Signatário'} ${sig.ordem} leu até o fim`, { agora });
    }
    return { ok: true };
}

async function pedirCodigo(db, id, tenant, usuarioId, { mailer, agora, gerarCodigo } = {}) {
    const { doc, sig } = await meuSignatarioDaVez(db, id, tenant, usuarioId);
    if (!sig.leu_ate_fim_em) throw new ErroAssinatura('Leia o documento até o fim antes de pedir o código.', 409);
    if (!sig.email) throw new ErroAssinatura('Seu usuário não tem e-mail cadastrado.', 409);
    const t = agora || new Date();
    if (sig.codigo_enviado_em && (t - new Date(sig.codigo_enviado_em)) / 1000 < CODIGO_ESPERA_SEG) {
        throw new ErroAssinatura(`Aguarde ${CODIGO_ESPERA_SEG} segundos para pedir outro código.`, 429);
    }
    const codigo = gerarCodigo ? gerarCodigo() : String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    await db.dbRun(
        `UPDATE documento_signatarios SET codigo_hash = ?, codigo_enviado_em = ?, codigo_expira_em = ?, tentativas = 0 WHERE id = ?`,
        [codigoHash(sig.id, codigo), iso(t), iso(new Date(t.getTime() + CODIGO_VALIDADE_MIN * 60000)), sig.id],
    );
    await registrarEvento(db, id, usuarioId, 'codigo_enviado', `Código enviado ao signatário ${sig.ordem}`, { agora: t });
    const m = mailer || mailerPadrao();
    const texto = `Seu código para assinar "${doc.titulo}" no ERP Renostter é ${codigo}. Vale por ${CODIGO_VALIDADE_MIN} minutos. Se não foi você, ignore este e-mail e avise o encarregado de dados.`;
    const envio = await m.enviarEmail({ to: sig.email, subject: 'Código para assinar documento', text: texto, html: `<p>${texto}</p>` });
    return { ok: true, enviado_para: String(sig.email).replace(/^(.).*(@.*)$/, '$1***$2'), validade_min: CODIGO_VALIDADE_MIN, modo_envio: envio?.mode };
}

async function assinar(db, id, tenant, usuarioId, { codigo, nomeDigitado, concordo, ip, userAgent, agora, mailer } = {}) {
    const { doc, sig } = await meuSignatarioDaVez(db, id, tenant, usuarioId);
    if (!sig.leu_ate_fim_em) throw new ErroAssinatura('Leia o documento até o fim antes de assinar.', 409);
    if (!concordo) throw new ErroAssinatura('Marque "Li e concordo" para assinar.');
    const nome = String(nomeDigitado || '').trim();
    if (nome.length < 3) throw new ErroAssinatura('Digite seu nome completo.');
    if (!sig.codigo_hash) throw new ErroAssinatura('Peça o código por e-mail antes de assinar.', 409);
    const t = agora || new Date();
    if (new Date(sig.codigo_expira_em) < t) throw new ErroAssinatura('O código venceu. Peça um novo.', 410);
    if ((sig.tentativas || 0) >= CODIGO_MAX_TENTATIVAS) throw new ErroAssinatura('Muitas tentativas. Peça um novo código.', 429);
    if (codigoHash(sig.id, String(codigo || '').trim()) !== sig.codigo_hash) {
        await db.dbRun(`UPDATE documento_signatarios SET tentativas = COALESCE(tentativas, 0) + 1 WHERE id = ?`, [sig.id]);
        await registrarEvento(db, id, usuarioId, 'codigo_incorreto', `Tentativa ${(sig.tentativas || 0) + 1} do signatário ${sig.ordem}`, { agora: t });
        throw new ErroAssinatura('Código incorreto.', 401);
    }
    await db.dbRun(
        `UPDATE documento_signatarios SET status = 'assinado', assinado_em = ?, ip = ?, user_agent = ?, nome_digitado = ?, hash_assinado = ?,
                versao_assinada = ?, codigo_hash = NULL WHERE id = ?`,
        [iso(t), ip || null, String(userAgent || '').slice(0, 300) || null, nome, doc.hash_conteudo, doc.versao, sig.id],
    );
    await registrarEvento(db, id, usuarioId, 'assinado', `${sig.papel || 'Signatário'} ${sig.ordem} assinou a versão ${doc.versao} (SHA-256 ${doc.hash_conteudo.slice(0, 16)})`, { agora: t });
    const r = await carregar(db, id, tenant);
    if (r.sigs.every((s) => s.status === 'assinado')) {
        await concluir(db, id, tenant, { agora: t, mailer });
    } else {
        await avisarPrimeiro(db, id, tenant, mailer);
    }
    const fim = await carregar(db, id, tenant);
    return publico(fim.doc, fim.sigs, usuarioId);
}

// ── PDF ──────────────────────────────────────────────────────────────────────────────────────
const SUBST = { '“': '"', '”': '"', '‘': "'", '’': "'", '–': '-', '—': '-', '•': '-', '…': '...', '\u00a0': ' ', '→': '->' };
function limpar(s) {
    return String(s || '').replace(/[\u2018\u2019\u201C\u201D\u2013\u2014\u2022\u2026\u00a0\u2192]/g, (c) => SUBST[c])
        .replace(/[^\x09\x0a\x20-\x7e\u00a1-\u00ff]/g, '?');
}

function quebrar(font, texto, tam, largura) {
    const linhas = [];
    for (const par of limpar(texto).split('\n')) {
        if (!par.trim()) { linhas.push(''); continue; }
        let atual = '';
        for (const palavra of par.split(/\s+/)) {
            const teste = atual ? `${atual} ${palavra}` : palavra;
            if (font.widthOfTextAtSize(teste, tam) <= largura) atual = teste;
            else { if (atual) linhas.push(atual); atual = palavra; }
        }
        linhas.push(atual);
    }
    return linhas;
}

function codigoVerificacaoDe(doc, sigs) {
    const base = [doc.id, doc.hash_conteudo, ...sigs.map((s) => `${s.id}:${s.assinado_em}:${s.ip}`)].join('|');
    return sha256(base).slice(0, 16).toUpperCase().replace(/(.{4})/g, '$1-').slice(0, 19);
}

async function gerarPdf(doc, sigs, codigoVerificacao, eventos = [], base = null, trilhaHash = null) {
    const pdf = base ? await PDFDocument.load(base) : await PDFDocument.create();
    const fonte = await pdf.embedFont(StandardFonts.Helvetica);
    const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
    const L = 595.28; const A = 841.89; const M = 56; const largura = L - 2 * M;
    let pagina = base ? null : pdf.addPage([L, A]); let y = A - M;
    const nova = () => { pagina = pdf.addPage([L, A]); y = A - M; };
    const escrever = (texto, { tam = 10.5, f = fonte, cor = rgb(0.1, 0.1, 0.1), espaco = 4, indent = 0 } = {}) => {
        for (const linha of quebrar(f, texto, tam, largura - indent)) {
            if (y < M + 20) nova();
            if (linha) pagina.drawText(linha, { x: M + indent, y, size: tam, font: f, color: cor });
            y -= tam + espaco;
        }
    };
    for (const bruta of (base ? [] : String(doc.conteudo).split('\n'))) {
        const l = bruta.trimEnd();
        if (l.startsWith('# ')) { y -= 6; escrever(l.slice(2), { tam: 16, f: negrito, espaco: 6 }); }
        else if (l.startsWith('## ')) { y -= 4; escrever(l.slice(3), { tam: 12.5, f: negrito, espaco: 5 }); }
        else if (/^[-*] /.test(l)) escrever(`-  ${l.slice(2)}`, { indent: 12 });
        else if (!l.trim()) y -= 6;
        else escrever(l);
    }
    nova();
    escrever('Registro de assinaturas', { tam: 16, f: negrito, espaco: 8 });
    escrever(`Documento: ${doc.titulo}`, { f: negrito });
    escrever(`Versão ${doc.versao} - SHA-256 do texto assinado: ${doc.hash_conteudo}`, { tam: 8.5 });
    y -= 8;
    for (const s of sigs) {
        escrever(`${s.ordem}. ${s.papel || 'Signatário'}: ${s.nome_digitado || s.nome}`, { f: negrito, espaco: 3 });
        escrever(`${ehPortal(s.usuario_id) ? 'Cliente (portal)' : 'Usuário do ERP'}: ${s.nome} (${s.email})`, { tam: 9.5, espaco: 2, indent: 14 });
        escrever(`Assinado em ${s.assinado_em} (UTC) - IP ${s.ip || 'n/d'}`, { tam: 9.5, espaco: 2, indent: 14 });
        escrever(`Confirmação: código de uso único enviado ao e-mail do signatário; ${base ? 'ciência do documento' : 'leitura do texto até o fim'} em ${s.leu_ate_fim_em}.`, { tam: 9, espaco: 2, indent: 14 });
        y -= 8;
    }
    if (eventos.length) {
        escrever('Alterações de signatário durante o processo', { f: negrito, espaco: 3 });
        for (const e of eventos) escrever(`${e.quando} (UTC) - ${limpar(e.detalhe || e.evento)}`, { tam: 9, espaco: 2, indent: 14 });
        y -= 8;
    }
    escrever(`Código de verificação: ${codigoVerificacao}`, { f: negrito });
    escrever(`Confira este documento em: ${urlDeVerificacao(codigoVerificacao)}`, { tam: 8.5 });
    if (trilhaHash) escrever(`Hash da trilha de auditoria até a última assinatura: ${trilhaHash}`, { tam: 8 });
    escrever('Assinatura eletrônica simples (Lei 14.063/2020), feita dentro do ERP Renostter. As partes reconhecem estes registros como prova da autoria e da integridade do documento.', { tam: 8.5 });
    if (!base) pdf.setTitle(limpar(doc.titulo));
    pdf.setProducer('ERP Renostter');
    return Buffer.from(await pdf.save());
}

async function concluir(db, id, tenant, { agora, mailer } = {}) {
    const { doc, sigs } = await carregar(db, id, tenant);
    const codigo = codigoVerificacaoDe(doc, sigs);
    const eventos = await db.dbAll(`SELECT quando, evento, detalhe FROM documento_eventos WHERE documento_id = ? AND evento = 'troca_signatario' ORDER BY quando`, [id]);
    let base = null;
    if (doc.referencia_tipo === 'contrato') {
        const e = await db.dbGet(`SELECT conteudo_base64 FROM contrato_documentos WHERE contrato_id = ? AND tipo = 'enviado' ORDER BY criado_em DESC, id DESC LIMIT 1`, [doc.referencia_id]);
        if (e) base = Buffer.from(e.conteudo_base64, 'base64');
    }
    const trilha = await verificarTrilha(db, id, tenant);
    const buf = await gerarPdf(doc, sigs, codigo, eventos, base, trilha.ultimoHash);
    await db.dbRun(
        `UPDATE documentos_assinatura SET status = 'concluido', concluido_em = ?, pdf_base64 = ?, pdf_sha256 = ?, codigo_verificacao = ? WHERE id = ?`,
        [iso(agora), buf.toString('base64'), sha256(buf), codigo, id],
    );
    const fechamento = await registrarEvento(db, id, null, 'concluido', `PDF assinado gerado (SHA-256 ${sha256(buf)})`, { agora });
    if (fechamento) await db.dbRun(`UPDATE documentos_assinatura SET trilha_hash = ? WHERE id = ?`, [fechamento.hash, id]);
    if (doc.referencia_tipo === 'contrato') {
        // contrato de cliente: ativa o contrato (cobrança, visitas, CRM, implantação)
        await require('./contratos/assinatura').concluirPropria(db, { contratoId: doc.referencia_id, pdf: buf, documentoId: id });
    }
    const m = mailer || mailerPadrao();
    const nomeArq = `${limpar(doc.titulo).replace(/[^A-Za-z0-9 ._-]/g, '').trim().replace(/\s+/g, '-') || 'documento'}-assinado.pdf`;
    for (const s of sigs) {
        if (!s.email) continue;
        await m.enviarEmail({
            to: s.email, subject: `Documento assinado: ${doc.titulo}`,
            text: `Todas as assinaturas de "${doc.titulo}" foram feitas. A cópia assinada está em anexo e fica guardada no ERP. Código de verificação: ${codigo}. Confira em ${urlDeVerificacao(codigo)}`,
            html: `<p>Todas as assinaturas de "${doc.titulo.replace(/&/g, '&amp;').replace(/</g, '&lt;')}" foram feitas. A cópia assinada está em anexo e fica guardada no ERP.</p><p>Código de verificação: <b>${codigo}</b><br><a href="${urlDeVerificacao(codigo)}">Conferir este documento</a></p>`,
            attachments: [{ filename: nomeArq, content: buf, contentType: 'application/pdf' }],
        });
    }
}

/** Endereço público da página de verificação (o código vai no link, mas a página também aceita digitar). */
function urlDeVerificacao(codigo) {
    const base = String(Config.texto('APP_PUBLIC_URL')).replace(/\/+$/, '');
    return `${base}/crm/verificar.html${codigo ? `?c=${encodeURIComponent(codigo)}` : ''}`;
}

/**
 * Verificação pública (sem login): confere um código de verificação e/ou o SHA-256 de um PDF.
 * Resposta mínima de propósito: autêntico, data da conclusão e nº de assinaturas. Sem nomes, e-mails, IPs ou título.
 * Código inexistente e hash desconhecido dão a mesma resposta (nada de pista para quem tenta adivinhar).
 */
async function verificarPublico(db, { codigo, sha256: hashPdf } = {}) {
    const cod = String(codigo || '').trim().toUpperCase().replace(/[^0-9A-F]/g, '');
    const hash = String(hashPdf || '').trim().toLowerCase();
    if (!cod && !hash) throw new ErroAssinatura('Informe o código de verificação ou envie o PDF para conferir.', 400);
    if (cod && cod.length !== 16) throw new ErroAssinatura('O código de verificação tem 16 letras e números (ex.: 1A2B-3C4D-5E6F-7A8B).', 400);
    if (hash && !/^[0-9a-f]{64}$/.test(hash)) throw new ErroAssinatura('Hash do PDF inválido.', 400);
    const formatado = cod.replace(/(.{4})/g, '$1-').slice(0, 19);
    const doc = cod
        ? await db.dbGet(`SELECT id, tenant_id, status, concluido_em, pdf_sha256 FROM documentos_assinatura WHERE codigo_verificacao = ? AND status = 'concluido'`, [formatado])
        : await db.dbGet(`SELECT id, tenant_id, status, concluido_em, pdf_sha256 FROM documentos_assinatura WHERE pdf_sha256 = ? AND status = 'concluido'`, [hash]);
    if (!doc) return { autentico: false };
    const n = await db.dbGet(`SELECT COUNT(*) AS n FROM documento_signatarios WHERE documento_id = ? AND status = 'assinado'`, [doc.id]);
    const trilha = await verificarTrilha(db, doc.id, doc.tenant_id);
    const r = { autentico: true, concluido_em: doc.concluido_em, assinaturas: Number(n.n), trilha_integra: !!trilha.ok };
    if (cod && hash) r.arquivo_confere = hash === doc.pdf_sha256;
    return r;
}

/** PDF do contrato que está sendo assinado (o mesmo que o cliente aceitou). */
async function pdfDoContrato(db, id, tenant) {
    const { doc } = await carregar(db, id, tenant);
    if (doc.referencia_tipo !== 'contrato') throw new ErroAssinatura('Este documento não é um contrato de cliente.', 404);
    const e = await db.dbGet(`SELECT conteudo_base64 FROM contrato_documentos WHERE contrato_id = ? AND tipo = 'enviado' ORDER BY criado_em DESC, id DESC LIMIT 1`, [doc.referencia_id]);
    if (!e) throw new ErroAssinatura('O PDF do contrato não está disponível.', 404);
    return { buffer: Buffer.from(e.conteudo_base64, 'base64'), nome: `contrato-${doc.referencia_id}.pdf` };
}

async function baixarPdf(db, id, tenant) {
    const { doc } = await carregar(db, id, tenant);
    if (doc.status !== 'concluido' || !doc.pdf_base64) throw new ErroAssinatura('O PDF assinado só existe depois de todas as assinaturas.', 409);
    return { buffer: Buffer.from(doc.pdf_base64, 'base64'), nome: `${limpar(doc.titulo).replace(/[^A-Za-z0-9 ._-]/g, '').trim().replace(/\s+/g, '-') || 'documento'}-assinado.pdf` };
}

/** Usuários que podem ser signatários de um documento interno (ativos, sem clientes). */
async function usuariosAssinantes(db) {
    return db.dbAll(
        `SELECT id, COALESCE(nome, name, username) AS nome, email, role FROM usuarios
     WHERE COALESCE(ativo, 1) = 1 AND role <> 'cliente' AND client_id IS NULL ORDER BY 2`);
}

/** Eventos da trilha de auditoria do documento, na ordem em que aconteceram. */
async function eventosDaTrilha(db, documentoId) {
    return db.dbAll(
        `SELECT seq, quando, usuario_id, evento, detalhe, hash_evento FROM documento_eventos WHERE documento_id = ? ORDER BY seq ASC, quando ASC`, [documentoId],
    );
}

module.exports = {
    ehPortal, carregar, usuariosAssinantes, eventosDaTrilha,
    ErroAssinatura, CODIGO_VALIDADE_MIN, CODIGO_MAX_TENTATIVAS, CODIGO_ESPERA_SEG,
    hashConteudo, registrarEvento, verificarTrilha, criar, editar, trocarSignatario, enviar, cancelar, listar, pendentesDoUsuario, abrir,
    registrarLeitura, pedirCodigo, assinar, recusar, lembrarPendentes, DIAS_LEMBRETE, verificarPublico, urlDeVerificacao, baixarPdf, pdfDoContrato, gerarPdf,
};
