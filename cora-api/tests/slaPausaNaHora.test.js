// A pausa do SLA em "Aguardando Peça" passou a valer na hora da mudança de status (antes só na rotina de 15 minutos).
// ajustarPausa é a mesma conta da rotina, chamada por mudarStatus logo depois de gravar o novo status.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Sla;
const TN = 'tnt_default';
const sp = (s) => new Date(`${s}-03:00`);
const chamado = () => db.dbGet(`SELECT * FROM chamados WHERE id = 'chH'`);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Sla = require('../services/chamados/sla');
    await db.dbRun(`INSERT INTO clientes (id, nome, tenant_id) VALUES ('c1', 'Padaria Boa', '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, sla_resposta_horas, sla_resolucao_horas, tenant_id)
        VALUES ('CT-H', 'c1', 'PMOC', 'pmoc', 900, 'monthly', 'Ativo', '2026-12-01', '2027-11-30', 4, 16, '${TN}')`);
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, titulo, categoria, prioridade, status, data_abertura, updated_at, tenant_id)
        VALUES ('chH', '3101', 'c1', 'Compressor queimado', 'Corretiva', 'Alta', 'Aberto', ?, ?, '${TN}')`, [sp('2026-12-07T08:00:00'), sp('2026-12-07T08:00:00')]);
});
after(async () => { if (banco) await banco.descartar(); });

T('ajustarPausa: pausa na hora, retoma na hora e empurra o prazo; repetir não muda nada', async () => {
    await Sla.rotina(db, { agora: sp('2026-12-07T09:00:00') }); // calcula o prazo de solução (16h úteis: ter 14h)
    let ch = await chamado();
    assert.equal(new Date(ch.sla_solucao_ate).toISOString(), sp('2026-12-08T14:00:00').toISOString());
    assert.equal(await Sla.ajustarPausa(db, ch, sp('2026-12-07T10:00:00')), null, 'em andamento e sem pausa: nada a fazer');

    await db.dbRun(`UPDATE chamados SET status = 'Aguardando Peça' WHERE id = 'chH'`);
    ch = await chamado();
    assert.equal(await Sla.ajustarPausa(db, ch, sp('2026-12-07T10:00:00')), 'pausou');
    ch = await chamado();
    assert.ok(ch.sla_pausado_desde, 'o relógio parou assim que o status mudou, sem esperar a rotina');
    assert.equal(await Sla.ajustarPausa(db, ch, sp('2026-12-07T10:05:00')), null, 'já pausado: repetir não muda');

    await db.dbRun(`UPDATE chamados SET status = 'Em Andamento' WHERE id = 'chH'`);
    ch = await chamado();
    assert.equal(await Sla.ajustarPausa(db, ch, sp('2026-12-09T10:00:00')), 'retomou');
    ch = await chamado();
    assert.equal(ch.sla_pausado_desde, null);
    assert.equal(Number(ch.sla_pausa_horas), 20, 'seg 8h + ter 10h + qua 2h de horas úteis paradas');
    assert.equal(new Date(ch.sla_solucao_ate).toISOString(), sp('2026-12-10T14:00:00').toISOString(), 'ter 14h + 20h úteis = qui 14h');
    assert.equal(await Sla.ajustarPausa(db, ch, sp('2026-12-09T10:10:00')), null, 'já retomado: repetir não soma de novo');
    assert.equal(Number((await chamado()).sla_pausa_horas), 20);
});

test('mudarStatus aplica a pausa na hora (e a rotina continua usando a mesma função)', () => {
    const ciclo = fs.readFileSync(path.join(__dirname, '..', 'services', 'chamados', 'ciclo.js'), 'utf8');
    assert.match(ciclo, /require\('\.\/sla'\)\.ajustarPausa\(db, fresco, agora\)/);
    const sla = fs.readFileSync(path.join(__dirname, '..', 'services', 'chamados', 'sla.js'), 'utf8');
    assert.match(sla, /const pausaAcao = await ajustarPausa\(db, ch, marco\)/);
    assert.match(sla, /module\.exports = \{[^}]*\bajustarPausa\b/);
});
