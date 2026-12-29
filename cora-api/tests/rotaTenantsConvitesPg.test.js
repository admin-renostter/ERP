'use strict';
// PR 4.23: a consulta de convites pendentes, que saiu da rota de tenants, roda em PostgreSQL de verdade.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Provedor, TenantService;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Provedor = require('../db/provedor');
    Provedor.definirBanco(db);
    TenantService = require('../services/TenantService');
});
after(async () => {
    if (Provedor) Provedor.restaurarBanco();
    if (banco) await banco.descartar();
});

const marcar = (id, criadoEm) => db.dbRun('UPDATE tenant_invites SET created_at = ? WHERE id = ?', [criadoEm, id]);

T('PG convitesPendentes: so os convites do tenant que ainda nao foram aceitos, do mais novo para o mais antigo', async () => {
    const a = await TenantService.createTenant({ slug: 'pg-conv-a', nome: 'PG Conv A' });
    const b = await TenantService.createTenant({ slug: 'pg-conv-b', nome: 'PG Conv B' });

    const velho = await TenantService.inviteUserToTenant({ tenantId: a.id, email: 'Velho@PG.com', role: 'admin', convidadoPor: 'u1' });
    const novo = await TenantService.inviteUserToTenant({ tenantId: a.id, email: 'novo@pg.com', role: 'user', convidadoPor: 'u1' });
    const aceito = await TenantService.inviteUserToTenant({ tenantId: a.id, email: 'aceito@pg.com', role: 'user', convidadoPor: 'u1' });
    const outro = await TenantService.inviteUserToTenant({ tenantId: b.id, email: 'outro@pg.com', role: 'user', convidadoPor: 'u1' });
    await marcar(velho.id, '2026-01-01 10:00:00');
    await marcar(novo.id, '2026-01-03 10:00:00');
    await marcar(aceito.id, '2026-01-02 10:00:00');
    await db.dbRun('UPDATE tenant_invites SET aceito_em = CURRENT_TIMESTAMP WHERE id = ?', [aceito.id]);

    const r = await TenantService.convitesPendentes(a.id);
    assert.deepEqual(r.map((i) => i.id), [novo.id, velho.id], 'sem o aceito e sem o de outro tenant, do mais novo ao mais antigo');
    assert.equal(r[1].email, 'velho@pg.com', 'o e-mail fica em minusculas');
    assert.equal(r[1].role, 'admin');
    assert.equal(r[0].tenant_id, a.id);
    assert.equal(r[0].convidado_por, 'u1');
    assert.equal(r[0].aceito_em, null);
    assert.ok(r[0].expira_em);
    assert.ok(!('token' in r[0]), 'o token do convite nao sai na lista');

    const deB = await TenantService.convitesPendentes(b.id);
    assert.deepEqual(deB.map((i) => i.id), [outro.id]);
    assert.deepEqual(await TenantService.convitesPendentes('tenant_sem_convites'), []);
});
