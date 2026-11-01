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

const TIPO_POR_CONTRATO = { CLT: 'clt', PJ: 'pj', Freelancer: 'pj' };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dataBr = (d) => { const s = isoData(d); return s ? s.split('-').reverse().join('/') : ''; };

/** Contrato rascunho para CLT/PJ (Estágio fica de fora). Devolve o contrato ou null. */
async function criarRascunho(db, { colaborador, candidaturaId, tenantId }) {
    const tipo = TIPO_POR_CONTRATO[colaborador.tipo_contrato];
    if (!tipo) return null;
    const id = 'ctr_' + crypto.randomBytes(6).toString('hex');
    await db.dbRun(`INSERT INTO rh_contratos (id, tenant_id, colaborador_id, candidatura_id, template_slug, tipo) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, tenantId, colaborador.id, candidaturaId || null, MODELOS[tipo].slug, tipo]);
    await Eventos.enfileirar(db, { tipo: 'rh.contratacao.confirmada', payload: { contrato_id: id, colaborador_id: colaborador.id }, tenantId });
    return db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [id]);
}

function dadosDoContrato(colaborador) {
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
        },
        empresa: {
            nome: esc(process.env.COMPANY_NAME || 'Renostter'), cnpj: esc(process.env.COMPANY_CNPJ || '__.___.___/____-__'),
            endereco: esc(process.env.COMPANY_ADDRESS || ''), cidade: esc(process.env.COMPANY_CITY || 'São Paulo'), estado: esc(process.env.COMPANY_STATE || 'SP'),
        },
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

/** Gera (ou gera de novo) o PDF a partir do modelo; contrato → aguardando_aprovacao. */
async function gerarPdf(db, { contrato, autorId }) {
    if (!['rascunho', 'aguardando_aprovacao'].includes(contrato.situacao)) {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Contrato "${contrato.situacao}" não pode ser gerado de novo.`);
    }
    await garantirModelos(db);
    const modelo = await db.dbGet(`SELECT nome, html_content, ativo FROM contract_templates WHERE slug = ?`, [contrato.template_slug]);
    if (!modelo || Number(modelo.ativo) === 0) throw new RhError('RH_MODELO_INDISPONIVEL', 409, 'Modelo de contrato inativo ou removido.');
    const colaborador = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    const pdf = await htmlParaPdf(preencher(modelo.html_content, dadosDoContrato(colaborador)), { titulo: `${modelo.nome} — ${colaborador.nome}` });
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
async function enviar(db, { contrato, aprovador, aprovadorEhAdmin }) {
    if (contrato.situacao !== 'aguardando_aprovacao' || !contrato.pdf_arquivo_id) {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, contrato.situacao === 'rascunho' ? 'Gere o PDF do contrato antes de enviar.' : `Contrato "${contrato.situacao}" não pode ser enviado.`);
    }
    const col = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    if (!col || col.situacao !== 'em_admissao') throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'O colaborador não está mais em admissão.');
    if (!col.email) throw new RhError('RH_COLABORADOR_INVALIDO', 400, 'Informe o e-mail do colaborador na ficha antes de enviar o contrato para assinatura.');
    if (['admin', 'rh'].includes(col.perfil_erp) && !aprovadorEhAdmin) {
        throw new RhError('RH_SEM_PERMISSAO', 403, 'Contrato com acesso Admin ou RH ao ERP precisa ser aprovado por Admin ou Super Admin.');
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
    const arq = await db.dbGet(`SELECT caminho FROM rh_arquivos WHERE id = ?`, [contrato.pdf_arquivo_id]);
    const pdf = require('fs').readFileSync(arq.caminho);
    let doc;
    try {
        doc = await at.createDocumentFromPdf({ name: `Contrato ${contrato.tipo.toUpperCase()} — ${col.nome}`, pdf, signers,
            message: 'Contrato de trabalho para sua assinatura. Em caso de dúvida, fale com o RH.' });
    } catch (e) {
        const msg = String(e.message || e).slice(0, 500);
        await db.dbRun(`UPDATE rh_contratos SET erro = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [msg, contrato.id]);
        throw new RhError('RH_AUTENTIQUE_FALHOU', 502, 'A Autentique não aceitou o envio agora. Tente de novo em alguns minutos.');
    }
    const sigCol = (doc.signatures || []).find((x) => String(x.email || '').toLowerCase() === String(col.email).toLowerCase());
    const u = await db.dbRun(`UPDATE rh_contratos SET situacao = 'enviado', autentique_id = ?, autentique_link = ?, enviado_em = CURRENT_TIMESTAMP,
        aprovado_por = ?, erro = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND situacao = 'aguardando_aprovacao'`,
        [String(doc.id), sigCol ? sigCol.link || null : null, aprovador.id, contrato.id]);
    if (!u.changes) throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'O contrato mudou enquanto você agia. Recarregue a página.');
    await Eventos.enfileirar(db, { tipo: 'rh.contrato.enviado', payload: { contrato_id: contrato.id, colaborador_id: col.id }, tenantId: contrato.tenant_id });
    return { contrato: await db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [contrato.id]), signatarios: signers.map((x) => x.email) };
}

/** Webhook "documento finalizado": guarda o PDF assinado e ativa o colaborador. Idempotente. */
async function concluirAssinatura(db, { contrato, urlAssinado = null }) {
    if (contrato.situacao === 'assinado') return { resultado: 'duplicado' };
    if (contrato.situacao !== 'enviado') return { resultado: 'ignorado' };
    const at = autentique();
    const url = urlAssinado || (await at.getDocumentFiles(contrato.autentique_id)).signed;
    if (!url) throw new Error('PDF assinado ainda indisponível na Autentique');
    const pdf = await at.baixarArquivo(url);
    // reserva: só um processamento passa daqui (a Autentique reenvia webhooks)
    const u = await db.dbRun(`UPDATE rh_contratos SET situacao = 'assinado', assinado_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND situacao = 'enviado'`, [contrato.id]);
    if (!u.changes) return { resultado: 'duplicado' };
    const col = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    const problemas = [];
    try {
        const arq = await Storage.salvarArquivo(db, {
            buffer: pdf, nomeOriginal: `Contrato assinado - ${col ? col.nome : contrato.colaborador_id}.pdf`, categoria: 'contrato_assinado',
            donoTipo: 'colaborador', donoId: contrato.colaborador_id, tenantId: contrato.tenant_id, enviadoPor: 'system', limiteBytes: 30 * 1024 * 1024,
        });
        await db.dbRun(`UPDATE rh_contratos SET assinado_arquivo_id = ? WHERE id = ?`, [arq.id, contrato.id]);
    } catch (e) { problemas.push('PDF assinado não foi salvo: ' + e.message); }
    let ativacao = null;
    if (col && col.situacao === 'em_admissao') {
        try {
            // a aprovação do envio já exigiu Admin para acesso Admin/RH
            ativacao = await Colab.ativarColaborador(db, { colaborador: col, autorId: contrato.aprovado_por || 'system', tenantId: contrato.tenant_id, permitirPrivilegiado: true });
        } catch (e) { problemas.push('Ativação automática falhou (use "Ativar" na ficha): ' + e.message); }
    }
    if (problemas.length) await db.dbRun(`UPDATE rh_contratos SET erro = ? WHERE id = ?`, [problemas.join(' | ').slice(0, 1000), contrato.id]);
    await registrarAuditoria(db, { acao: 'RH_CONTRATO_ASSINADO', entidadeId: contrato.id, detalhes: { colaborador: contrato.colaborador_id, usuario: ativacao && ativacao.usuarioId, problemas } });
    if (ativacao) await registrarAuditoria(db, { acao: 'RH_COLABORADOR_ATIVADO', entidadeId: contrato.colaborador_id, detalhes: { usuario: ativacao.usuarioId, conviteEmail: ativacao.conviteEmail, via: 'contrato_assinado' } });
    await Eventos.enfileirar(db, { tipo: 'rh.contrato.assinado', payload: { contrato_id: contrato.id, colaborador_id: contrato.colaborador_id }, tenantId: contrato.tenant_id });
    return { resultado: 'assinado', problemas };
}

/**
 * Recusado ou expirado: a contratação é desfeita. Candidatura volta para "proposta";
 * colaborador em admissão sem documentos próprios é apagado, com documentos fica desligado.
 */
async function desfazer(db, { contrato, situacao, autorId = 'system' }) {
    if (!['recusado', 'expirado', 'cancelado'].includes(situacao)) throw new Error('situação inválida: ' + situacao);
    const u = await db.dbRun(`UPDATE rh_contratos SET situacao = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND situacao IN ('rascunho', 'aguardando_aprovacao', 'enviado')`, [situacao, contrato.id]);
    if (!u.changes) return { resultado: 'ignorado' };
    const col = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    let colaborador = null;
    if (col && col.situacao === 'em_admissao') {
        const docs = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_arquivos WHERE dono_tipo = 'colaborador' AND dono_id = ? AND removido_em IS NULL
            AND categoria NOT IN ('contrato', 'contrato_assinado')`, [col.id]);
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
    await registrarAuditoria(db, { userId: autorId, acao: situacao === 'recusado' ? 'RH_CONTRATO_RECUSADO' : situacao === 'expirado' ? 'RH_CONTRATO_EXPIRADO' : 'RH_CONTRATO_CANCELADO',
        entidadeId: contrato.id, detalhes: { colaborador: contrato.colaborador_id, resultado_colaborador: colaborador, candidatura } });
    if (situacao !== 'cancelado') {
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
        try { if ((await desfazer(db, { contrato: c, situacao: 'expirado' })).resultado === 'expirado') expirados++; }
        catch (e) { console.warn('[rh] expiração do contrato', c.id, 'falhou:', e.message); }
    }
    return { avaliados: lista.length, expirados };
}

module.exports = { TIPO_POR_CONTRATO, PRAZO_ASSINATURA_DIAS, criarRascunho, dadosDoContrato, preencher, gerarPdf,
    enviar, concluirAssinatura, desfazer, expirarVencidos, _usarAutentique, _autentique: autentique };
