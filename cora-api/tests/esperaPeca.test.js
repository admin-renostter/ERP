'use strict';
// PR F1, parte que roda sem banco: a validacao da data prevista de retorno da peca e as travas no codigo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { validarRetorno, textoPeca, LIMITE_DIAS } = require('../services/chamados/esperaPeca');

const agora = new Date('2026-12-29T15:00:00-03:00'); // meio da tarde em Sao Paulo
const falha = (valor, code, ref = agora) => assert.throws(() => validarRetorno(valor, ref), (e) => e.status === 400 && e.code === code, `${JSON.stringify(valor)} -> ${code}`);

test('validarRetorno: obrigatorio (vazio, branco, nulo)', () => {
    for (const v of ['', '   ', null, undefined]) falha(v, 'RETORNO_PECA_OBRIGATORIO');
});

test('validarRetorno: so aceita AAAA-MM-DD ou instante ISO', () => {
    for (const v of ['29/12/2026', '2026-12-3', '20261230', 'amanha', '2026-13-01', '2026-02-30', '2026-12-30 10:00', 123]) falha(v, 'RETORNO_PECA_INVALIDO');
});

test('validarRetorno: hoje vale, ontem nao', () => {
    assert.equal(validarRetorno('2026-12-29', agora), '2026-12-29');
    falha('2026-12-28', 'RETORNO_PECA_PASSADO');
});

test('validarRetorno: o dia e o de Brasilia, nao o de Greenwich', () => {
    const noite = new Date('2026-12-29T22:30:00-03:00'); // 01:30 UTC do dia 30
    assert.equal(validarRetorno('2026-12-29', noite), '2026-12-29');
    falha('2026-12-28', 'RETORNO_PECA_PASSADO', noite);
    assert.equal(validarRetorno('2026-12-31T02:00:00Z', agora), '2026-12-30', 'instante ISO vira o dia de Brasilia');
});

test('validarRetorno: limite de 365 dias', () => {
    assert.equal(validarRetorno('2027-12-29', agora), '2027-12-29');
    falha('2027-12-30', 'RETORNO_PECA_LONGE');
    assert.equal(LIMITE_DIAS, 365);
});

test('textoPeca: corta espacos, limita a 200 e vazio vira nulo', () => {
    assert.equal(textoPeca('  Placa  '), 'Placa');
    assert.equal(textoPeca('x'.repeat(300)).length, 200);
    for (const v of ['', '   ', null, undefined]) assert.equal(textoPeca(v), null);
});

test('travas no codigo: ciclo, rotas, app tecnico e migracao falam da espera por peca', () => {
    const ler = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
    const ciclo = ler('services', 'chamados', 'ciclo.js');
    assert.match(ciclo, /validarRetorno\(p\.retornoPrevisto\)/);
    assert.match(ciclo, /EsperaPeca\.encerrar\(/);
    assert.match(ciclo, /'retorno_peca_chamado'/);
    const rotas = ler('routes', 'chamadosCiclo.js');
    assert.match(rotas, /router\.post\('\/:id\/peca'/);
    assert.match(rotas, /router\.get\('\/:id\/peca'/);
    assert.match(rotas, /retornoPrevisto: b\.retornoPrevisto/);
    assert.match(rotas, /motivoEspera: b\.motivoEspera/, 'a rota repassa o motivo da espera');
    assert.match(ciclo, /const semData = para === ESPERA && p\.motivoEspera === MOTIVO_APROVACAO;/, 'so aprovacao dispensa a data');
    assert.match(ciclo, /MOTIVO_APROVACAO = 'aprovacao'/);
    const campo = ler('services', 'campo', 'CampoService.js');
    assert.match(campo, /EsperaPeca\.validarRetorno\(a\.retornoPrevisto/);
    assert.match(campo, /EsperaPeca\.encerrar\(/);
    const sql = ler('db', 'migracoes', '002-espera-peca-chamado.sql');
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS ux_espera_peca_aberta[^;]*WHERE encerrada_em IS NULL/);
});
