/**
 * Arquivos privados do RH (currículos; na Fase 3, documentos).
 * - Tipo conferido pelos bytes iniciais (não pela extensão) antes de gravar.
 * - Nome no disco aleatório; nome original só no banco (rh_arquivos).
 * - SHA-256 gravado no envio e conferido em toda leitura.
 * Diretório: RH_UPLOAD_DIR (padrão /app/uploads/rh, volume erp-uploads — já no backup).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Config = require('../../config');
const { RhError } = require('./errors');

const MIME = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    png: 'image/png',
    jpg: 'image/jpeg',
};
const EXT_POR_MIME = Object.fromEntries(Object.entries(MIME).map(([e, m]) => [m, e]));
const TIPOS_POR_CATEGORIA = { curriculo: [MIME.pdf, MIME.doc, MIME.docx] };
// documentos do colaborador (Fase 3): PDF ou imagem
for (const c of ['contrato', 'contrato_assinado', 'aso', 'documento_identidade', 'comprovante', 'certificado', 'outro']) {
    TIPOS_POR_CATEGORIA[c] = [MIME.pdf, MIME.png, MIME.jpg];
}
const LIMITE_PADRAO = 5 * 1024 * 1024;
const LIMITE_DOCUMENTO = 10 * 1024 * 1024;

const baseDir = () => Config.texto('RH_UPLOAD_DIR');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function detectarTipo(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
    if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return MIME.pdf;
    if (buf[0] === 0xD0 && buf[1] === 0xCF && buf[2] === 0x11 && buf[3] === 0xE0) return MIME.doc;
    if (buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04) {
        return buf.subarray(0, 4096).toString('latin1').includes('word/') ? MIME.docx : null;
    }
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return MIME.png;
    if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return MIME.jpg;
    return null;
}

/** Valida sem efeito colateral. @returns {{ mime, ext }} */
function validarArquivo(buffer, categoria, limiteBytes = LIMITE_PADRAO) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new RhError('RH_ARQUIVO_INVALIDO', 400, 'Arquivo vazio.');
    if (buffer.length > limiteBytes) {
        throw new RhError('RH_ARQUIVO_GRANDE', 413, `Arquivo maior que ${Math.round(limiteBytes / 1024 / 1024)} MB.`);
    }
    const mime = detectarTipo(buffer);
    const aceitos = TIPOS_POR_CATEGORIA[categoria] || [];
    if (!mime || !aceitos.includes(mime)) {
        throw new RhError('RH_ARQUIVO_INVALIDO', 400, categoria === 'curriculo'
            ? 'Tipo de arquivo não aceito. Envie PDF, DOC ou DOCX.' : 'Tipo de arquivo não aceito. Envie PDF, JPG ou PNG.');
    }
    return { mime, ext: EXT_POR_MIME[mime] };
}

async function salvarArquivo(db, { buffer, nomeOriginal, categoria, donoTipo, donoId, tenantId, enviadoPor, limiteBytes = LIMITE_PADRAO }) {
    const { mime, ext } = validarArquivo(buffer, categoria, limiteBytes);
    const agora = new Date();
    const tenantSeguro = String(tenantId || 'tnt_default').replace(/[^A-Za-z0-9_-]/g, '_');
    const dir = path.join(baseDir(), tenantSeguro, String(agora.getUTCFullYear()), String(agora.getUTCMonth() + 1).padStart(2, '0'));
    fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
    const caminho = path.join(dir, `${crypto.randomUUID()}.${ext}`);
    fs.writeFileSync(caminho, buffer, { mode: 0o640, flag: 'wx' });
    const arquivo = {
        id: 'arq_' + crypto.randomBytes(6).toString('hex'),
        tenant_id: tenantId || 'tnt_default',
        dono_tipo: donoTipo, dono_id: donoId, categoria,
        nome_original: String(nomeOriginal || `arquivo.${ext}`).slice(0, 255),
        caminho, mime, tamanho: buffer.length, sha256: sha256(buffer), enviado_por: enviadoPor || null,
    };
    try {
        await db.dbRun(
            `INSERT INTO rh_arquivos (id, tenant_id, dono_tipo, dono_id, categoria, nome_original, caminho, mime, tamanho, sha256, enviado_por)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [arquivo.id, arquivo.tenant_id, donoTipo, donoId, categoria, arquivo.nome_original, caminho, mime, arquivo.tamanho, arquivo.sha256, arquivo.enviado_por]
        );
    } catch (e) {
        try { fs.unlinkSync(caminho); } catch (_) { /* já não existe */ }
        throw e;
    }
    return arquivo;
}

async function lerArquivo(db, { id, tenantId }) {
    const arquivo = await db.dbGet(`SELECT * FROM rh_arquivos WHERE id = ? AND tenant_id = ? AND removido_em IS NULL`, [id, tenantId]);
    if (!arquivo) throw new RhError('RH_ARQUIVO_NAO_ENCONTRADO', 404, 'Arquivo não encontrado.');
    let buffer;
    try { buffer = fs.readFileSync(arquivo.caminho); } catch (e) {
        console.error(`[rh] arquivo ${id} ausente no disco:`, e.code || e.message);
        throw new RhError('RH_ARQUIVO_CORROMPIDO', 410, 'O arquivo não está mais disponível.');
    }
    if (sha256(buffer) !== arquivo.sha256) {
        console.error(`[rh] arquivo ${id}: SHA-256 não confere (possível alteração no disco).`);
        throw new RhError('RH_ARQUIVO_CORROMPIDO', 410, 'O arquivo foi alterado e não pode ser entregue.');
    }
    return { buffer, arquivo };
}

/** Middleware de upload (um arquivo no campo "curriculo", em memória, até 5 MB). */
/** O busboy do multer 2 lê o nome do arquivo como latin1; navegadores e o site mandam UTF-8 ("currículo.pdf"). */
function nomeUtf8(nome) {
    const s = String(nome || '');
    if (!/[\u0080-\u00ff]/.test(s) || /[^\u0000-\u00ff]/.test(s)) return s;
    const u = Buffer.from(s, 'latin1').toString('utf8');
    return u.includes('\ufffd') ? s : u;
}

function upload(campo, limite) {
    return (req, res, next) => {
        const multer = require('multer');
        const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: limite, files: 1, fields: 30 } }).single(campo);
        up(req, res, (err) => {
            if (!err) {
                if (req.file) req.file.originalname = nomeUtf8(req.file.originalname);
                return next();
            }
            if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ success: false, error: `Arquivo maior que ${Math.round(limite / 1024 / 1024)} MB.`, code: 'RH_ARQUIVO_GRANDE' });
            return res.status(400).json({ success: false, error: 'Envio de arquivo inválido.', code: 'RH_ARQUIVO_INVALIDO' });
        });
    };
}
const uploadCurriculo = upload('curriculo', LIMITE_PADRAO);
const uploadDocumento = upload('arquivo', LIMITE_DOCUMENTO);

module.exports = { MIME, TIPOS_POR_CATEGORIA, LIMITE_DOCUMENTO, detectarTipo, validarArquivo, salvarArquivo, lerArquivo, uploadCurriculo, uploadDocumento, nomeUtf8 };
