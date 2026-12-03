// Financeiro, Cobranças (e Cora): só Admin, Super Admin e Financeiro. O técnico não acessa nem pela API.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROTAS = ['routes/legado/cobrancas.js', 'routes/legado/cora-compat.js'];

test('rotas financeiras não aceitam o perfil técnico', () => {
    for (const arq of ROTAS) {
        const t = fs.readFileSync(path.join(__dirname, '..', arq), 'utf8');
        const papeis = [...t.matchAll(/requireRole\(([^)]*)\)/g)].map((m) => m[1]);
        assert.ok(papeis.length > 0, `${arq}: nenhuma rota protegida encontrada`);
        for (const p of papeis) {
            assert.ok(!/'tech'|'tecnico'/.test(p), `${arq}: requireRole(${p}) ainda aceita técnico`);
            assert.ok(!/'cliente'/.test(p), `${arq}: requireRole(${p}) aceita cliente`);
        }
    }
});

test('telas Financeiro e Cobranças: Admin, Super Admin e Financeiro; menu esconde dos outros perfis', () => {
    const raiz = path.join(__dirname, '..', '..');
    for (const tela of ['admin__financeiro.js', 'admin__cobrancas.js']) {
        const t = fs.readFileSync(path.join(raiz, 'js', 'pages', tela), 'utf8');
        assert.match(t, /auth\.protect\(\['admin', 'superadmin', 'financeiro'\]\)/, tela);
    }
    const tema = fs.readFileSync(path.join(raiz, 'js', 'tema.js'), 'utf8');
    assert.match(tema, /financeiro\\\.html[\s\S]*papeis: \['admin', 'superadmin', 'financeiro'\]/);
    assert.match(tema, /crm\\\.renostter\\\.com[\s\S]*papeis: \['admin', 'superadmin'\]/);
    assert.match(tema, /projects\\\.html[^\n]*papeis: \['admin', 'superadmin'\]/, 'Dashboard PM só para a gestão');
    assert.match(fs.readFileSync(path.join(raiz, 'js', 'pages', 'admin__projects.js'), 'utf8'), /auth\.protect\(\['admin', 'superadmin'\]\)/);
});
