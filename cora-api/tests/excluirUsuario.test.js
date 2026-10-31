// Exclusão de usuário: só Super Admin; não exclui a si mesmo nem o último Super Admin.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'crm.js'), 'utf8');
const bloco = src.slice(src.indexOf("router.delete('/equipe/:id'"), src.indexOf('// ─────────────────────────── Clientes'));

test('rota DELETE /equipe/:id existe e exige superadmin', () => {
    assert.ok(bloco.length > 100, 'rota encontrada');
    assert.match(src, /const SUPER = requireRole\('superadmin'\)/);
    assert.match(bloco, /router\.delete\('\/equipe\/:id', SUPER,/);
});

test('travas de segurança e auditoria', () => {
    assert.match(bloco, /id === req\.auditInfo\.userId/, 'não exclui a própria conta');
    assert.match(bloco, /último Super Admin/);
    assert.match(bloco, /revokeAllForUser/, 'derruba as sessões do excluído');
    assert.match(bloco, /USUARIO_EXCLUIDO/);
});
