// RH — armazenamento privado: tipo pelos bytes, limite, SHA-256 conferido na leitura.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { load } = require('./_stubs');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rhstore-'));
process.env.RH_UPLOAD_DIR = DIR;
const S = load('services/rh/storage');

// banco simulado só para rh_arquivos (a camada de arquivos não depende de outras tabelas)
const linhas = new Map();
const db = {
    dbRun: async (sql, p) => { if (/INSERT INTO rh_arquivos/.test(sql)) { const [id, tenant_id, dono_tipo, dono_id, categoria, nome_original, caminho, mime, tamanho, sha256, enviado_por] = p; linhas.set(id, { id, tenant_id, dono_tipo, dono_id, categoria, nome_original, caminho, mime, tamanho, sha256, enviado_por }); } return { changes: 1 }; },
    dbGet: async (sql, p) => { const r = linhas.get(p[0]); return r && r.tenant_id === p[1] ? r : undefined; },
};
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 0x20), Buffer.from('\n%%EOF')]);
const arquivosNoDisco = () => { const out = []; const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => e.isDirectory() ? walk(path.join(d, e.name)) : out.push(e.name)); walk(DIR); return out; };
const base = { categoria: 'curriculo', donoTipo: 'candidatura', donoId: 'cdt_1', tenantId: 'tnt_default', enviadoPor: 'u_rh' };

test('detecta tipo pelos bytes', () => {
    assert.equal(S.detectarTipo(PDF), 'application/pdf');
    assert.equal(S.detectarTipo(Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])), 'application/msword');
    const docx = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(30), Buffer.from('word/document.xml')]);
    assert.equal(S.detectarTipo(docx), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal(S.detectarTipo(Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(30), Buffer.from('foto.jpg')])), null, 'zip comum');
    assert.equal(S.detectarTipo(Buffer.from('MZ\x90\x00')), null, 'executável');
});

test('salva PDF com SHA-256 e lê de volta conferido', async () => {
    const a = await S.salvarArquivo(db, { ...base, buffer: PDF, nomeOriginal: 'Currículo Ana.pdf' });
    assert.match(a.id, /^arq_[0-9a-f]{12}$/);
    assert.equal(a.mime, 'application/pdf');
    assert.match(a.sha256, /^[0-9a-f]{64}$/);
    assert.ok(a.caminho.startsWith(DIR), 'gravado dentro do diretório privado');
    assert.ok(!a.caminho.includes('Ana'), 'nome no disco é aleatório');
    const { buffer, arquivo } = await S.lerArquivo(db, { id: a.id, tenantId: 'tnt_default' });
    assert.deepEqual(buffer, PDF);
    assert.equal(arquivo.nome_original, 'Currículo Ana.pdf');
});

test('executável renomeado para .pdf é recusado e nada é gravado', async () => {
    const antes = arquivosNoDisco().length;
    await assert.rejects(S.salvarArquivo(db, { ...base, buffer: Buffer.from('MZ\x90\x00 executavel'), nomeOriginal: 'cv.pdf' }),
        (e) => e.code === 'RH_ARQUIVO_INVALIDO' && e.status === 400);
    assert.equal(arquivosNoDisco().length, antes);
});

test('arquivo acima de 5 MB é recusado', async () => {
    const grande = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(5 * 1024 * 1024 + 1 - 5)]);
    await assert.rejects(S.salvarArquivo(db, { ...base, buffer: grande, nomeOriginal: 'g.pdf' }),
        (e) => e.code === 'RH_ARQUIVO_GRANDE' && e.status === 413);
});

test('arquivo alterado ou apagado no disco não é entregue', async () => {
    const a = await S.salvarArquivo(db, { ...base, buffer: PDF, nomeOriginal: 'x.pdf' });
    const b = fs.readFileSync(a.caminho); b[b.length - 1] ^= 0xff; fs.writeFileSync(a.caminho, b);
    await assert.rejects(S.lerArquivo(db, { id: a.id, tenantId: 'tnt_default' }), (e) => e.code === 'RH_ARQUIVO_CORROMPIDO' && e.status === 410);
    fs.unlinkSync(a.caminho);
    await assert.rejects(S.lerArquivo(db, { id: a.id, tenantId: 'tnt_default' }), (e) => e.code === 'RH_ARQUIVO_CORROMPIDO' && e.status === 410);
});

test('arquivo de outra empresa ou inexistente: 404', async () => {
    const a = await S.salvarArquivo(db, { ...base, buffer: PDF, nomeOriginal: 'y.pdf' });
    await assert.rejects(S.lerArquivo(db, { id: a.id, tenantId: 'outra' }), (e) => e.code === 'RH_ARQUIVO_NAO_ENCONTRADO' && e.status === 404);
});

test('nome do arquivo: latin1 do busboy volta a UTF-8; ASCII e já-UTF-8 ficam iguais', () => {
    const { nomeUtf8 } = load('services/rh/storage');
    assert.equal(nomeUtf8(Buffer.from('currículo.pdf', 'utf8').toString('latin1')), 'currículo.pdf');
    assert.equal(nomeUtf8('cv.pdf'), 'cv.pdf');
    assert.equal(nomeUtf8('currículo.pdf'), 'currículo.pdf');
    assert.equal(nomeUtf8('名前.pdf'), '名前.pdf');
});
