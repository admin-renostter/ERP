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

module.exports = { TIPO_POR_CONTRATO, criarRascunho, dadosDoContrato, preencher, gerarPdf };
