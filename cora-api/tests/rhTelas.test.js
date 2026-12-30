// RH — telas: sem script inline nem on*= (CSP), e todo handler data-on-* existe no __cspScope da página.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { lerTelaTickets } = require('./_telaTickets');
const { lerTelaRhColaborador } = require('./_telaRhColaborador');

const RAIZ = path.join(__dirname, '..', '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const TELAS = [
    ['admin/rh-vagas.html', 'js/pages/admin__rh-vagas.js'],
    ['admin/rh-vaga.html', 'js/pages/admin__rh-vaga.js'],
    ['admin/rh-colaboradores.html', 'js/pages/admin__rh-colaboradores.js'],
    ['admin/rh-colaborador.html', 'js/pages/admin__rh-colaborador.js'],
    ['admin/rh-candidatos.html', 'js/pages/admin__rh-candidatos.js'],
];

for (const [html, js] of TELAS) {
    test(`${html}: compatível com a CSP`, () => {
        const h = ler(html);
        const j = js === 'js/pages/admin__rh-colaborador.js' ? lerTelaRhColaborador() : ler(js);
        assert.doesNotMatch(h, /<script(?![^>]*\bsrc=)[^>]*>/i, 'sem <script> inline');
        assert.doesNotMatch(h, /\son[a-z]+\s*=/i, 'sem atributos on*=');
        assert.ok(h.includes(`../${js}`), 'carrega o JS da página');
        assert.ok(h.includes('../js/csp-events.js') && h.includes('../js/api-auth.js'), 'carrega csp-events e api-auth');
        const escopo = new Set([...j.matchAll(/def\('([A-Za-z_$][\w$]*)'/g)].map((m) => m[1]));
        const usados = new Set();
        const htmlEJs = h + '\n' + j; // HTML gerado pelo JS também usa data-on-*
        for (const m of htmlEJs.matchAll(/data-on-[a-z]+="([^"]*)"/g)) {
            for (const f of m[1].matchAll(/(?:^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) usados.add(f[1]);
        }
        for (const nome of usados) assert.ok(escopo.has(nome), `"${nome}" usado em data-on-* precisa estar no __cspScope de ${js}`);
    });
}

test('menu, redirecionamento e perfil RH ligados', () => {
    const utils = ler('js/utils.js');
    assert.match(utils, /navRh/, 'initSidebar injeta o link do RH');
    assert.match(utils, /rh:\s*'RH'/, 'rótulo do perfil RH');
    assert.match(ler('js/auth.js'), /role === 'rh'[^\n]*rh-vagas\.html/, 'perfil rh entra pela tela de vagas');
    const users = ler('admin/users.html');
    assert.equal((users.match(/<option value="rh">RH<\/option>/g) || []).length, 3, 'opção RH em cadastro, edição e filtro');
    assert.match(ler('js/pages/admin__users.js'), /rh:\s*'<span class="badge/, 'etiqueta do perfil RH');
});

test('Fase 3: menu Colaboradores e contratação pelo quadro', () => {
    assert.match(ler('js/utils.js'), /navRhColab/, 'link Colaboradores no menu');
    const quadro = ler('js/pages/admin__rh-vaga.js');
    assert.match(quadro, /\/contratar/, 'quadro chama a rota de contratação');
    assert.match(ler('admin/rh-vaga.html'), /id="modalContratar"/);
    const ficha = lerTelaRhColaborador();
    for (const rota of ['/ativar', '/desligar', '/situacao', '/cpf', '/arquivos']) assert.ok(ficha.includes(rota), rota);
});

test('Fase 4: certificações, desempenho, equipe, painel do técnico e aviso de NR', () => {
    const ficha = lerTelaRhColaborador();
    for (const rota of ['/certificacoes', '/desempenho?periodo=', '/desempenho/chamados']) assert.ok(ficha.includes(rota), rota);
    assert.match(ler('admin/rh-colaborador.html'), /id="modalCert"/);
    assert.match(ler('js/pages/admin__rh-colaboradores.js'), /\/api\/rh\/desempenho\/equipe/);
    assert.match(ler('js/pages/tech__dashboard.js'), /\/api\/rh\/minhas-certificacoes/);
    const tickets = lerTelaTickets();
    assert.equal((tickets.match(/await confirmarNrAntesDeAtribuir\(/g) || []).length, 3, 'os 3 pontos de atribuição pedem confirmação');
});

test('Fase 5: menu Candidatos, rotas de LGPD e política de privacidade', () => {
    assert.match(ler('js/utils.js'), /navRhCand/);
    const js = ler('js/pages/admin__rh-candidatos.js');
    for (const rota of ['/banco-talentos', '/convidar', '/exportar', '/anonimizar', '/lgpd/retencao']) assert.ok(js.includes(rota), rota);
    assert.match(ler('privacidade.html'), /Candidatos a vagas[\s\S]*30 dias[\s\S]*6 meses/);
});

test('Fase 3b: seção Contrato na ficha', () => {
    const ficha = lerTelaRhColaborador();
    for (const rota of ['/contrato`', '/gerar`', '/enviar`', '/cancelar`', '/reenviar`', '/verificar`']) assert.ok(ficha.includes(rota), rota);
    for (const rota of ['excluirFicha', "'DELETE'"]) assert.ok(ficha.includes(rota), rota);
    assert.match(ler('admin/rh-colaborador.html'), /id="cardContrato"/);
});
