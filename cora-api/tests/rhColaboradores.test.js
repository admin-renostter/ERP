// RH Fase 3 — regras do colaborador (CPF/salário cifrados, visibilidade) e tipos de documento.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./_stubs');
const { disponivel, prepararBanco } = require('./_pg');

const C = load('services/rh/colaboradores');
const S = load('services/rh/storage');
const { decrypt } = load('crypto');
const erroCom = (code, status) => (e) => e.code === code && (!status || e.status === status);
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 0x20)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(50)]);
const DOCX = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(30), Buffer.from('word/document.xml')]);

test('validarCpf: dígitos verificadores', () => {
    assert.equal(C.validarCpf('529.982.247-25'), '52998224725');
    for (const ruim of ['111.111.111-11', '123', '529.982.247-24', '', null]) {
        assert.throws(() => C.validarCpf(ruim), erroCom('RH_CPF_INVALIDO', 400), String(ruim));
    }
});

test('validarDadosColaborador cifra CPF e salário', () => {
    const { campos } = C.validarDadosColaborador({ nome: ' Ana ', cpf: '529.982.247-25', salario: '3500', tipo_contrato: 'CLT',
        admissao: '2026-11-10', perfil_erp: 'tecnico', cargo: 'Técnico' });
    assert.equal(campos.nome, 'Ana');
    assert.equal(campos.cpf_final, '25');
    assert.notEqual(campos.cpf_cifrado, '52998224725');
    assert.equal(decrypt(campos.cpf_cifrado), '52998224725');
    assert.equal(decrypt(campos.salario_cifrado), '3500');
    assert.equal(campos.cpf, undefined);
    assert.equal(campos.salario, undefined);
    assert.throws(() => C.validarDadosColaborador({ nome: 'A', perfil_erp: 'x', tipo_contrato: 'CLT', admissao: '2026-11-10' }), erroCom('RH_COLABORADOR_INVALIDO', 400));
    assert.throws(() => C.validarDadosColaborador({ nome: 'A', tipo_contrato: 'CLT', admissao: '10/11/2026' }), erroCom('RH_COLABORADOR_INVALIDO', 400));
    assert.throws(() => C.validarDadosColaborador({ tipo_contrato: 'CLT', admissao: '2026-11-10' }), erroCom('RH_COLABORADOR_INVALIDO', 400), 'sem nome');
    const { campos: p } = C.validarDadosColaborador({ cargo: 'Líder' }, { parcial: true });
    assert.deepEqual(Object.keys(p), ['cargo']);
});

test('colaboradorPublico e visibilidade', () => {
    const { campos } = C.validarDadosColaborador({ nome: 'Ana', cpf: '52998224725', salario: '3500', tipo_contrato: 'CLT', admissao: '2026-11-10' });
    const row = { id: 'col_1', gestor_id: 'u_g', situacao: 'ativo', ...campos };
    const restrito = C.colaboradorPublico(row, { verSensivel: false });
    for (const k of ['cpf_cifrado', 'salario_cifrado', 'salario', 'cpf_final']) assert.equal(restrito[k], undefined, k);
    assert.equal(restrito.cpf_mascarado, '***.***.***-25');
    assert.equal(C.colaboradorPublico(row, { verSensivel: true }).salario, '3500');
    assert.equal(C.podeVerColaborador({ userId: 'u_g', role: 'tecnico' }, row), true, 'gestor');
    assert.equal(C.podeVerColaborador({ userId: 'u_x', role: 'tecnico' }, row), false);
    assert.equal(C.podeVerColaborador({ userId: 'u_r', role: 'rh' }, row), true);
    assert.equal(C.podeVerSensivel({ role: 'rh' }), true);
    assert.equal(C.podeVerSensivel({ role: 'tecnico' }), false);
});

test('documentos: PDF/PNG/JPG até 10 MB', () => {
    assert.ok(C.CATEGORIAS_DOC.includes('aso'));
    assert.equal(S.validarArquivo(PNG, 'aso', S.LIMITE_DOCUMENTO).mime, 'image/png');
    assert.equal(S.validarArquivo(PDF, 'documento_identidade', S.LIMITE_DOCUMENTO).mime, 'application/pdf');
    assert.throws(() => S.validarArquivo(DOCX, 'aso', S.LIMITE_DOCUMENTO), erroCom('RH_ARQUIVO_INVALIDO', 400));
    assert.equal(S.LIMITE_DOCUMENTO, 10 * 1024 * 1024);
});

(disponivel ? test : test.skip)('ensureSchema cria rh_colaboradores', async () => {
    const banco = await prepararBanco();
    try {
        const db = require('../db/postgres');
        await require('../db/ensureSchema').ensureSchema(db.dbRun);
        const cols = (await db.dbAll(`SELECT column_name FROM information_schema.columns WHERE table_name = 'rh_colaboradores'`)).map((r) => r.column_name);
        for (const c of ['cpf_cifrado', 'cpf_final', 'salario_cifrado', 'situacao', 'usuario_id', 'perfil_erp', 'candidatura_id', 'gestor_id', 'desligamento']) assert.ok(cols.includes(c), c);
    } finally { await banco.descartar(); }
});
