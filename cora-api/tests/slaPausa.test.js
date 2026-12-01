// Onda 2: o relógio da solução para em "Aguardando Peça" e o prazo anda para frente ao retomar.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Sla;
const TN = 'tnt_default';
const sp = (s) => new Date(`${s}-03:00`);
const emails = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Sla = require('../services/chamados/sla');
    Sla._usarMailer(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    process.env.CHAMADOS_AVISOS_EMAIL = 'equipe@renostter.com';
    await db.dbRun(`INSERT INTO clientes (id, nome, tenant_id) VALUES ('c1', 'Padaria Boa', '${TN}')`);
    await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES ('tec1', 'Carlos', 'Carlos', 'c@x.com', 'tech', 'x')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, sla_resposta_horas, sla_resolucao_horas, tenant_id)
        VALUES ('CT-P', 'c1', 'PMOC', 'pmoc', 900, 'monthly', 'Ativo', '2026-12-01', '2027-11-30', 4, 16, '${TN}')`);
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, titulo, categoria, prioridade, status, data_abertura, updated_at, tenant_id)
        VALUES ('chP', '3001', 'c1', 'Compressor queimado', 'Corretiva', 'Alta', 'Aberto', ?, ?, '${TN}')`, [sp('2026-12-07T08:00:00'), sp('2026-12-07T08:00:00')]);
});
after(async () => { delete process.env.CHAMADOS_AVISOS_EMAIL; if (Sla) Sla._usarMailer(null); if (banco) await banco.descartar(); });

T('pausa em Aguardando Peça: não estoura, alerta peça parada e empurra o prazo ao retomar', async () => {
    await Sla.rotina(db, { agora: sp('2026-12-07T09:00:00') });
    let ch = await db.dbGet(`SELECT * FROM chamados WHERE id = 'chP'`);
    assert.equal(new Date(ch.sla_solucao_ate).toISOString(), sp('2026-12-08T14:00:00').toISOString(), '16h úteis: seg 10h + ter 6h');

    await db.dbRun(`UPDATE chamados SET status = 'Aguardando Peça', tecnico_id = 'tec1', updated_at = ? WHERE id = 'chP'`, [sp('2026-12-07T10:00:00')]);
    const r = await Sla.rotina(db, { agora: sp('2026-12-07T10:15:00') });
    assert.equal(r.pausados, 1);

    // terça 15h: sem pausa já estaria estourado
    const s = Sla.situacaoAgora(await db.dbGet(`SELECT * FROM chamados WHERE id = 'chP'`), sp('2026-12-08T15:00:00'));
    assert.equal(s.solucao.estado, 'pausado');
    assert.equal(s.solucao.pausado, true);
    emails.length = 0;
    await Sla.rotina(db, { agora: sp('2026-12-08T15:00:00') });
    assert.equal(emails.length, 0, 'pausado não gera alerta de estouro');

    // 6 dias parado: aviso único de peça parada
    await Sla.rotina(db, { agora: sp('2026-12-13T11:00:00') });
    assert.equal(emails.length, 1);
    assert.match(emails[0].html, /aguardando peça há mais de 5 dias/);

    // retoma quarta 09/12 10h: parado = seg 8h + ter 10h + qua 2h = 20h úteis
    await db.dbRun(`UPDATE chamados SET status = 'Em Andamento', updated_at = ? WHERE id = 'chP'`, [sp('2026-12-09T10:00:00')]);
    const r2 = await Sla.rotina(db, { agora: sp('2026-12-13T11:30:00') });
    assert.equal(r2.retomados, 1);
    ch = await db.dbGet(`SELECT * FROM chamados WHERE id = 'chP'`);
    assert.equal(Number(ch.sla_pausa_horas), 20);
    assert.equal(ch.sla_pausado_desde, null);
    assert.equal(new Date(ch.sla_solucao_ate).toISOString(), sp('2026-12-10T14:00:00').toISOString(), 'ter 14h + 20h úteis = qui 14h');
    const s2 = Sla.situacaoAgora(ch, sp('2026-12-10T10:00:00'));
    assert.notEqual(s2.solucao.estado, 'estourado');
    assert.equal(s2.solucao.pausa_horas, 20);
});
