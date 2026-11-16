// Horários do banco (TIMESTAMP sem fuso, gravado em UTC) lidos e gravados certo mesmo com o app em America/Sao_Paulo.
// Rode também com TZ=America/Sao_Paulo (como na VPS): o teste confere a diferença de fuso.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db;
before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await db.dbRun(`CREATE TABLE fuso_t (id TEXT PRIMARY KEY, criado TIMESTAMP DEFAULT CURRENT_TIMESTAMP, js TIMESTAMP, dia DATE)`);
});
after(async () => { if (banco) await banco.descartar(); });

T('CURRENT_TIMESTAMP volta como o instante certo; Date de JS ida e volta; DATE intacto', async () => {
    const tzBanco = (await db.dbGet(`SELECT current_setting('TimeZone') AS tz`)).tz;
    const agora = new Date();
    await db.dbRun(`INSERT INTO fuso_t (id, js, dia) VALUES ('a', ?, '2026-11-20')`, [agora]);
    const r = await db.dbGet(`SELECT * FROM fuso_t WHERE id = 'a'`);
    if (/^(UTC|Etc\/UTC|GMT)$/i.test(tzBanco)) {
        assert.ok(Math.abs(r.criado.getTime() - Date.now()) < 60000, `CURRENT_TIMESTAMP lido como ${r.criado.toISOString()} (TZ do app: ${process.env.TZ || 'padrão'})`);
    }
    assert.equal(r.js.getTime(), Math.floor(agora.getTime()), 'Date gravado e lido sem deslocar');
    const s = await db.dbGet(`SELECT COUNT(*) AS n FROM fuso_t WHERE js <= CURRENT_TIMESTAMP + INTERVAL '1 minute' AND js >= CURRENT_TIMESTAMP - INTERVAL '1 minute'`);
    assert.equal(Number(s.n), 1, 'Date de JS e CURRENT_TIMESTAMP na mesma régua (UTC)');
    const d = r.dia;
    assert.equal(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, '2026-11-20');
});
