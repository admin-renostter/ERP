// Lixeira de usuários: excluir (reversível), restaurar e apagar de vez — só Super Admin.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'crm.js'), 'utf8');
const bloco = src.slice(src.indexOf('// ───────── Exclusão de usuários (lixeira)'), src.indexOf('// ─────────────────────────── Clientes'));

test('rotas da lixeira exigem Super Admin', () => {
    assert.match(src, /const SUPER = requireRole\('superadmin'\)/);
    assert.match(bloco, /router\.delete\('\/equipe\/:id', SUPER,/);
    assert.match(bloco, /router\.post\('\/equipe\/:id\/restaurar', SUPER,/);
    assert.match(bloco, /router\.delete\('\/equipe\/:id\/definitivo', SUPER,/);
    assert.match(src, /excluidos === '1'[\s\S]{0,200}superadmin/, 'listagem da lixeira só para Super Admin');
});

test('excluir é reversível; restaurar força nova senha; travas mantidas', () => {
    assert.match(bloco, /excluido_em = CURRENT_TIMESTAMP/, 'exclusão marca, não apaga');
    assert.match(bloco, /excluido_em = NULL[\s\S]{0,120}must_change_password = 1/, 'restaurar exige troca de senha');
    assert.match(bloco, /id === req\.auditInfo\.userId/, 'não exclui a própria conta');
    assert.match(bloco, /último Super Admin/);
    assert.match(bloco, /revokeAllForUser/);
    for (const a of ['USUARIO_EXCLUIDO', 'USUARIO_RESTAURADO', 'USUARIO_EXCLUIDO_DEFINITIVO']) assert.ok(bloco.includes(a), a);
});

test('lista normal esconde excluídos e criar com e-mail da lixeira orienta a restaurar', () => {
    assert.match(src, /!excluidoDe\(u\) && \(todos \|\| ativoDe\(u\)\)/);
    // a criação (e a mensagem de e-mail na lixeira) fica no serviço compartilhado com o RH
    assert.match(src, /UsuarioService\.criarComConvite/);
    const svc = require('fs').readFileSync(require('path').join(__dirname, '..', 'services', 'UsuarioService.js'), 'utf8');
    assert.match(svc, /Restaure-o em "Usuários excluídos"/);
});
