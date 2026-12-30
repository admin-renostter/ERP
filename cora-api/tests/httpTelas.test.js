'use strict';
// Fase 5.3: telas que ja usam a camada unica (js/http.js). A trava vale para as migradas daqui em diante:
// se uma tela chama Http.*, todo HTML que a carrega precisa carregar js/http.js antes dela.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..', '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const USA_HTTP = /\bHttp\.(get|post|put|patch|del|requisitar|baixar)\(/;

const telas = fs.readdirSync(path.join(RAIZ, 'js', 'pages')).filter((f) => f.endsWith('.js'));
const usam = telas.filter((f) => USA_HTTP.test(ler('js/pages/' + f)));

function paginas() {
    // paginas da raiz (verificar, avaliar, forgot-password) tambem carregam telas com Http
    const out = fs.readdirSync(RAIZ).filter((f) => f.endsWith('.html'));
    for (const d of ['admin', 'tech', 'tecnico', 'portal', 'client']) {
        const dir = path.join(RAIZ, d);
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) if (f.endsWith('.html')) out.push(d + '/' + f);
    }
    return out;
}

// Telas ja migradas (5.3 piloto + 5.4 lote 1) e a forma esperada de cada chamada. A lista so cresce.
const MIGRADAS = {
    'rotinas-painel.js': [/Http\.post\(API \+ '\/rotinas\/'/, /Http\.get\(API \+ '\/rotinas'\)/],
    'clientes-whatsapp.js': [/Http\.get\('\/api\/mensagens\/clientes\/'/, /Http\.patch\('\/api\/mensagens\/clientes\/'/],
    'usuarios-2fa.js': [/Http\.get\('\/api\/auth\/2fa\/equipe'\)/, /Http\.post\('\/api\/auth\/2fa\/redefinir\/'/],
    'nps-painel.js': [/Http\.get\('\/api\/nps\/resumo\?dias=90'\)/],
    'sla-chamados.js': [/Http\.get\('\/api\/sla\/resumo\?dias=30'\)/],
    'executivo.js': [/Http\.get\(url\)/],
    'executivo-comercial.js': [/Http\.get\('\/api\/executivo\/comercial'/],
    'sistema.js': [/Http\.requisitar\(metodo \|\| 'GET', url, corpo\)/],
    // 5.5 (lote 2)
    'admin__cotacoes.js': [/Http\.get\(BASE \+ '\/cotacoes\?' \+ params\)/, /Http\.post\(BASE \+ '\/cotacoes', payload\)/, /Http\.post\(`\$\{BASE\}\/cotacoes\/\$\{id\}\/aprovar`\)/],
    'admin__dispatch.js': [/Http\.get\(BASE \+ '\/tecnico\/localizacao\?since=120'\)/],
    'admin__equipamento-historico.js': [/Http\.get\(`\$\{BASE\}\/equipamentos\/\$\{equipId\}\/historico`\)/],
    // 5.6
    'tech-agenda.js': [/Http\.get\('\/api\/agenda\/minha'\)/],
    // 5.7 (lote 3)
    'admin__aprovacoes.js': [/Http\.get\(url, \{ cabecalhos: setApiAuthHeaders\(\) \}\)/, /Http\.post\(url, body, \{ cabecalhos: setApiAuthHeaders\(\) \}\)/, /Http\.get\(`\$\{API\}\/api\/approvals\/count`/],
    'financeiro-conciliacao.js': [/Http\.post\('\/api\/financeiro\/lancamentos\/conciliacao\/corrigir'\)/, /Http\.get\('\/api\/financeiro\/lancamentos\/conciliacao', \{ consulta/, /Http\.post\('\/api\/financeiro\/nfse\/cobranca\//, /Http\.get\('\/api\/financeiro\/nfse\/situacao'\)/],
    // 5.8 (lote 4)
    'admin__gateway-config.js': [/Http\.get\('\/api\/bancos\/cadastrados'\)/, /Http\.post\('\/api\/bancos\/testar'/, /Http\.get\('\/api\/cora\/logs'/, /Http\.post\('\/api\/bancos\/cadastrados'/, /Http\.post\('\/api\/cobrancas\/emitir'/],
    'admin__users-edicao.js': [/Http\.post\('\/api\/crm\/equipe\/' \+ encodeURIComponent\(id\) \+ '\/reset-senha'\)/],
    'admin__users-lixeira.js': [/Http\.requisitar\(method, '\/api\/crm\/equipe' \+ path\)/],
    'admin__clients-acoes.js': [/Http\.get\('\/api\/portal\/admin\/users'\)/, /Http\.post\('\/api\/portal\/admin\/users', \{ clienteId: id, email \}\)/],
    // 5.12 (lote 5): contratos, IA financeira (o PMOC vai em PARCIAIS por causa do PDF)
    'contrato-visitas.js': [/\(metodo === 'POST' \? Http\.post\(url, corpo\) : Http\.get\(url\)\)\.then\(function \(j\) \{ return j\.data; \}\)/],
    'contrato-cobranca.js': [/\(metodo === 'POST' \? Http\.post\(url, corpo\) : Http\.get\(url\)\)\.then\(function \(j\) \{ return j\.data; \}\)/],
    'ia-financeiro.js': [/\(metodo === 'POST' \? Http\.post\(url\) : Http\.get\(url\)\)\.then\(function \(j\) \{ return j\.data; \}\)/],
    // 5.13 (lote 6): IA, agenda e seguranca (2FA)
    'ia-contrato.js': [/Http\.requisitar\(metodo \|\| 'GET', url, corpo\)\.then\(function \(j\) \{ return j\.data; \}\)/],
    'ia-chamados.js': [/Http\.requisitar\(metodo \|\| 'GET', url\)\.then\(function \(j\) \{ return j\.data; \}\)/],
    'ia-pergunte.js': [/Http\.requisitar\(metodo \|\| 'GET', url, corpo\)\.then\(function \(j\) \{ return j\.data; \}\)/],
    'agenda.js': [/Http\.requisitar\(metodo \|\| 'GET', '\/api\/agenda' \+ url, corpo\)\.then\(function \(j\) \{ return j\.data; \}\)/],
    'seguranca.js': [/Http\.requisitar\(corpo \? 'POST' : 'GET', '\/api\/auth\/2fa' \+ url, corpo\)\.then\(function \(j\) \{ return j\.data; \}\)/],
    // 5.14 (lote 7): perguntas do tecnico, dashboard do tecnico, etiquetas e bancos
    'tech-pergunte.js': [/Http\.requisitar\(metodo \|\| 'GET', url, corpo\)\.then\(function \(j\) \{ return j\.data; \}\)/],
    'tech__dashboard.js': [/const lista = \(await Http\.get\('\/api\/rh\/minhas-certificacoes'\)\)\.data \|\| \[\];/],
    'admin__etiquetas-equipamentos.js': [/Http\.requisitar\(metodo \|\| 'GET', BASE \+ caminho, corpo\);\s+return j\.data;/, /chamar\('\/equipamentos\/etiquetas', 'POST', \{ ids: ids \}\)/],
    'admin__bancos.js': [/return await Http\.requisitar\(method, `\$\{API_URL\}\$\{path\}`, body \|\| undefined\);/, /catch \(e\) \{\r?\n\s+console\.error\(`\[API Error\] \$\{method\} \$\{path\}:`, e\.message\);\r?\n\s+throw e;/],
    // 5.15 (lote 8): leads e RH (colaboradores, vagas)
    'admin__leads.js': [/return Http\.requisitar\(metodo \|\| 'GET', url, corpo\);/, /await api\(`\/api\/leads\/\$\{id\}`, 'PATCH', body\);/, /await api\('\/api\/leads', 'POST', body\);/, /await api\(`\/api\/leads\/\$\{id\}`, 'DELETE'\);/, /await api\(`\/api\/leads\/\$\{id\}\/convert`, 'POST', \{ clienteId: clienteId \|\| null \}\);/],
    'admin__rh-colaboradores.js': [/const d = await Http\.get\('\/api\/rh\/colaboradores' \+ \(sit \? '\?situacao=' \+ encodeURIComponent\(sit\) : ''\)\);\s+todos = d\.data \|\| \[\];/, /const d = await Http\.get\('\/api\/rh\/desempenho\/equipe\?periodo=' \+ document\.getElementById\('periodoEquipe'\)\.value\);/],
    'admin__rh-vagas.js': [/return \(await Http\.requisitar\(method, '\/api\/rh' \+ url, body\)\)\.data;\s+\} catch \(e\) \{\s+if \(e\.status === 401\) throw new Error\('401'\);[^\n]*\s+throw e;/, /const data = await Http\.get\('\/api\/rh\/equipe'\);/],
    // 5.17 (lote 10): ficha do cliente e PMOC
    'admin__cliente.js': [/return Http\.get\(url\)\.then\(function \(j\) \{ return j\.data; \}\);/, /Http\.post\('\/api\/ficha\/implantacao\/' \+ encodeURIComponent\(b\.getAttribute\('data-passo'\)\), \{ acao: acao, nota: nota \}\)/],
    'admin__pmoc.js': [/return Http\.requisitar\(opts\.method \|\| 'GET', url, opts\.body\);/],
    'admin__pmoc-agenda.js': [/const m = await Http\.get\(`\/api\/pmoc\/manutencoes\/\$\{id\}`\);/],
    // 5.18 (lote 11): app do tecnico
    'tecnico__index.js': [/return Http\.requisitar\(opts\.method \|\| 'GET', BASE \+ path, opts\.body\);/],
    // 5.19 (lote 12): telas publicas (sem sessao) e Saude do sistema
    'saude.js': [/Http\.get\('\/api\/saude'\)\s+\.then\(function \(j\) \{ return j\.data; \}\)\s+\.then\(desenhar\)/],
    'verificar.js': [/try \{ j = await Http\.post\('\/api\/verificar', corpo, \{ semSessao: true \}\); \}\s+catch \(e\) \{ throw new Error\(\(e\.corpo && e\.corpo\.error\) \|\| \(e\.status === 0 \? e\.message : 'Não foi possível conferir agora\. Tente de novo\.'\)\); \}/],
    'avaliar.js': [/return Http\.requisitar\(method, '\/api\/avaliar\/' \+ encodeURIComponent\(token\), corpo \|\| null, \{ semSessao: true \}\)\.then\(function \(j\) \{\s+j = j \|\| \{\}; j\.status = 200; return j;\s+\}, function \(e\) \{\s+if \(!e\.status\) throw e;[^\n]*\s+var j = e\.corpo \|\| \{ success: false, error: e\.message \}; j\.status = e\.status; return j;/],
    'forgot-password.js': [/await Http\.post\('\/api\/auth\/forgot-password', \{ email \}, \{ semSessao: true \}\);\s+\} catch \(e\) \{\s+const msg = e\.corpo && e\.corpo\.error;\s+if \(e\.status === 429\) throw new Error\(msg \|\| 'Muitos pedidos\. Aguarde alguns minutos e tente de novo\.'\);\s+throw new Error\(msg \|\| \(e\.status === 0 \? e\.message : 'Não foi possível enviar agora\. Tente de novo em instantes\.'\)\);/],
    // 5.21 (lote 13): tenants (token legado do localStorage) e configuracao de contratos (limite proprio, 401 com aviso na tela)
    'admin__tenants.js': [/return await Http\.requisitar\(opts\.method \|\| 'GET', `\$\{API_BASE\}\$\{path\}`, opts\.body, \{ cabecalhos \}\);/, /Object\.assign\(\{\}, opts\.headers \|\| \{\}, authToken \? \{ Authorization: `Bearer \$\{authToken\}` \} : \{\}\)/, /e\.data = e\.corpo \|\| \{\};\s+throw e;/],
    'admin__contratos-config.js': [/const j = await Http\.requisitar\(opts\.method \|\| 'GET', API \+ caminho, opts\.body, \{ tempoMs: LIMITE_MS \}\);\s+return j\.data;/, /if \(e\.status === 401\) \{\s+mostrarErroGeral\('Sua sessão expirou\. <a href="\/crm\/" style="color:inherit;font-weight:700">Entrar de novo<\/a>'\);\s+throw new Error\('Sessão expirada\.'\);\s+\}/, /if \(e\.status === 403 && !\(e\.corpo && e\.corpo\.code\)\) throw new Error\('Seu acesso não permite esta ação\.'\);\s+throw e;/],
    // 5.22 (lote 14): Http.baixar para os arquivos (PDF, CSV, JSON de LGPD, documentos do RH): sessao, tempo e erro tratados no Http
    'admin__garantia.js': [/Http\.requisitar\(method, API \+ path, body/, /if \(typeof renderSidebar === 'function'\) renderSidebar\('admin\/garantia\.html'\);/],
    'auditoria-servidor.js': [/Http\.get\(API \+ '\?' \+ q\.toString\(\)\)/, /Http\.baixar\(API \+ '\/exportar\.csv\?' \+ q\.toString\(\)\)/, /r\.cabecalho\('X-Auditoria-Cortada'\)/],
    'contrato-pmoc.js': [/var u = '\/api\/pmoc-visitas' \+ url;\r?\n\s+return \(corpo \? Http\.post\(u, corpo\) : Http\.get\(u\)\)\.then\(function \(j\) \{ return j\.data; \}\)/, /Http\.baixar\('\/api\/pmoc-visitas\/documento\/' \+ encodeURIComponent\(docId\) \+ '\/pdf'\)/],
    'pmoc-visita.js': [/var u = '\/api\/pmoc-visitas' \+ url;\r?\n\s+return \(corpo \? Http\.post\(u, corpo\) : Http\.get\(u\)\)\.then\(function \(j\) \{ return j\.data; \}\)/, /Http\.baixar\('\/api\/pmoc-visitas\/documento\/' \+ encodeURIComponent\(b\.dataset\.doc\) \+ '\/pdf'\)\.then\(function \(r\) \{ return r\.blob; \}, function \(\) \{ throw new Error\('Não foi possível abrir o relatório\.'\); \}\)/],
    'contrato-alteracoes.js': [/return Http\.requisitar\(metodo \|\| 'GET', url, corpo\)\.then\(function \(j\) \{ return j\.data; \}\);/, /Http\.baixar\('\/api\/contratos\/alteracoes\/' \+ encodeURIComponent\(altId\) \+ '\/pdf'\)/],
    'admin__bi.js': [/Http\.get\(BASE \+ path\)/, /Http\.baixar\(`\$\{BASE\}\/bi\/export\/\$\{currentDrillMetric\}\$\{qs\}`\)/, /\.catch\(e => console\.error\('Exportar CSV do BI:', e\.message\)\)/],
    'admin__rh-candidatos.js': [/return \(await Http\.requisitar\(method, '\/api\/rh' \+ url, body\)\)\.data;\s+\} catch \(e\) \{\s+if \(e\.status === 401\) throw new Error\('401'\);[^\n]*\s+throw e;/, /Http\.baixar\('\/api\/rh\/candidatos\/' \+ encodeURIComponent\(id\) \+ '\/exportar'\)/],
    'admin__rh-colaborador.js': [/return await Http\.requisitar\(method, '\/api\/rh' \+ url, body\);\s+\} catch \(e\) \{\s+if \(e\.status === 401\) throw new Error\('401'\);[^\n]*\s+throw e;/, /Http\.baixar\('\/api\/rh\/arquivos\/' \+ encodeURIComponent\(id\)\)/, /res\.cabecalho\('content-disposition'\)/],
    'admin__rh-vaga.js': [/return \(await Http\.requisitar\(method, '\/api\/rh' \+ url, body\)\)\.data;\s+\} catch \(e\) \{\s+if \(e\.status === 401\) throw new Error\('401'\);[^\n]*\s+throw e;[\s\S]*?const d = await Http\.get\('\/api\/rh\/equipe'\);/, /Http\.baixar\('\/api\/rh\/arquivos\/' \+ encodeURIComponent\(arquivoId\)\)/, /res\.cabecalho\('content-disposition'\)/],
    'admin__contrato.js': [/Http\.requisitar\(opts\.method \|\| 'GET', url, opts\.body, \{ tempoMs: LIMITE_MS \}\);\s+return j\.data;\s+\} catch \(e\) \{\s+if \(e\.corpo && e\.corpo\.validacao\) e\.validacao = e\.corpo\.validacao;[^\n]*\s+throw e;[\s\S]*?Http\.get\('\/api\/clientes'\)\.then\(\(j\) => j\.data \|\| \[\]\)/, /Http\.baixar\(url \|\| `\/api\/contratos\/\$\{encodeURIComponent\(id\)\}\/pdf`, \{ tempoMs: LIMITE_MS \}\)/, /const arquivo = URL\.createObjectURL\(r\.blob\);/],
    'portal__index.js': [/Authorization: `Bearer \$\{authToken\}` \} : \{\}, opts\.headers \|\| \{\}\);[\s\S]*?Http\.requisitar\(opts\.method \|\| 'GET', `\$\{API\}\$\{path\}`, opts\.body, \{ semSessao: true, cabecalhos \}\)[\s\S]*?e\.status === 401 && authToken && !path\.startsWith\('\/auth\/'\)[\s\S]*?throw new Error\('Sessão expirada'\);\s+\}\s+throw e;/],
    'portal__index-assinatura.js': [/Http\.baixar\(`\$\{API\}\/contracts\/\$\{encodeURIComponent\(id\)\}\/pdf\$\{baixar \? '\?baixar=1' : ''\}`, \{ semSessao: true, cabecalhos: \{ Authorization: `Bearer \$\{authToken\}` \} \}\)/, /if \(e\.status === 401\) \{ if \(aba\) aba\.close\(\); sairSemAviso\(\); showNotification\('Sua sessão expirou\. Entre de novo\.', 'info'\); return; \}/],
    'portal-pmoc.js': [/Http\.baixar\('\/api\/portal\/contracts\/pmoc-documentos\/' \+ encodeURIComponent\(id\) \+ '\/pdf', \{ semSessao: true, cabecalhos: \{ Authorization: 'Bearer ' \+ authToken \} \}\)/],
    'portal-alteracoes.js': [/Http\.baixar\('\/api\/portal\/contracts\/alteracoes\/' \+ encodeURIComponent\(id\) \+ '\/pdf', \{ semSessao: true, cabecalhos: \{ Authorization: 'Bearer ' \+ authToken \} \}\)/],
    // 5.23 (lote 15): cobrancas (corpo de erro volta ao chamador), reunioes (limite de 60 s) e a consulta de NR vencida nos chamados
    'admin__cobrancas.js': [/return await Http\.requisitar\(method, `\$\{CORA_API\}\$\{path\}`, body, \{ cabecalhos: opts\.headers \}\);\s+\} catch \(e\) \{ if \(e\.corpo\) return e\.corpo; throw e; \}/],
    'admin__reunioes.js': [/Http\.requisitar\(metodo \|\| 'GET', url, corpo \|\| null, \{ tempoMs: 60000 \}\)\.then\(function \(j\) \{ return \(j \|\| \{\}\)\.data; \}\)/],
    'admin__tickets-acoes.js': [/const j = await Http\.get\('\/api\/rh\/tecnicos\/' \+ encodeURIComponent\(uid\) \+ '\/nr-vencidas'\);/, /Http\.post\('\/api\/rh\/atribuicoes-nr-vencida', \{ chamado_id: chamadoId, tecnico_id: uid, justificativa \}\)\.catch\(\(\) => \{\}\);/, /const vencidas = \(\(j \|\| \{\}\)\.data \|\| \{\}\)\.vencidas \|\| \[\];/],
    // 5.24 (lote 16): fila offline do campo do tecnico (sem rede de verdade a fila fica; erro do servidor volta como { ok: false })
    'tech-campo.js': [/Http\.requisitar\(metodo, url, corpo \|\| null, \{ tempoMs: tempoMs \|\| 60000 \}\)/, /if \(!e \|\| !e\.status\) throw e;/, /fila = fila\.filter\(function \(a\) \{ return lote\.indexOf\(a\) < 0; \}\); gravar\(K_FILA, fila\);/],
    // 5.25 (lote 17): contratos mantem a renovacao silenciosa do token (refresh) e o aviso de sessao na propria tela
    'admin__contracts.js': [/Http\.aoExpirar = function \(\) \{\};/, /return await Http\.requisitar\(metodo, url, corpo, opcoesDaChamada\(\)\);/, /Http\.post\('\/api\/auth\/refresh', \{ refreshToken: refresh \}, \{ semSessao: true, tempoMs: LIMITE_MS \}\)/],
    'admin__contracts-cadastro.js': [/Http\.post\('\/api\/contratos', body, \{ tempoMs: 60000 \}\)/],
    'admin__contracts-renovacoes.js': [/arq = await Http\.baixar\(rota, opcoesDaChamada\(\)\);/, /const faltando = arq\.cabecalho\('X-Campos-Sem-Valor'\);/, /const url = URL\.createObjectURL\(arq\.blob\);/],
    // 5.26 (lote 18): modelos de contrato (CRUD, gerar com Autentique, pre-visualizar) so pelo Http
    'admin__contract-templates.js': [/const d = await Http\.get\(API\);/, /if \(currentEdit\) await Http\.put\(`\$\{API\}\/\$\{currentEdit\}`, data\);\s+else await Http\.post\(API, data\);/, /await Http\.del\(`\$\{API\}\/\$\{id\}`\);/],
    'admin__contract-templates-gerar.js': [/const d = await Http\.post\(`\$\{API\}\/gerar`, \{[\s\S]*?\}, \{ tempoMs: 90000 \}\);/, /const d = await Http\.post\(`\$\{API\}\/seed`, \{\}, \{ tempoMs: 60000 \}\);/],
};

// Telas que migraram o helper de JSON mas guardam um fetch por motivo proprio (blob de CSV, arquivo estatico).
const PARCIAIS = {
};

test('http telas: as telas migradas usam Http e nao chamam fetch direto', () => {
    for (const [f, formas] of Object.entries(MIGRADAS)) {
        const src = ler('js/pages/' + f);
        assert.ok(USA_HTTP.test(src), f + ' deveria usar Http');
        assert.ok(!/\bfetch\(/.test(src), f + ' ainda chama fetch direto');
        for (const re of formas) assert.match(src, re, f + ' perdeu a chamada ' + re);
        assert.ok(usam.includes(f), f + ' nao aparece entre as telas que usam Http');
    }
});

test('http telas: telas parciais usam Http no helper de JSON e so mantem o fetch que nao e JSON', () => {
    for (const [f, esp] of Object.entries(PARCIAIS)) {
        const src = ler('js/pages/' + f);
        assert.match(src, esp.http, f + ' perdeu a chamada ao Http');
        const n = (src.match(/\bfetch\(/g) || []).length;
        assert.equal(n, esp.fetchRestante, f + ' tem ' + n + ' fetch direto (esperado ' + esp.fetchRestante + ')');
        assert.ok(!/return r\.json\(\)/.test(src), f + ' ainda le a resposta na mao');
        assert.ok(usam.includes(f), f + ' nao aparece entre as telas que usam Http');
    }
});

test('http telas: nenhuma tela migrada le a resposta na mao (o Http ja faz)', () => {
    for (const f of Object.keys(MIGRADAS)) {
        const src = ler('js/pages/' + f);
        assert.ok(!/return r\.json\(\)/.test(src), f + ' ainda le a resposta na mao');
    }
});

test('http telas: todo HTML que carrega uma tela com Http carrega js/http.js antes dela', () => {
    let achou = 0;
    for (const pg of paginas()) {
        const html = ler(pg);
        for (const tela of usam) {
            const iTela = html.indexOf('js/pages/' + tela);
            if (iTela < 0) continue;
            achou++;
            const iHttp = html.indexOf('js/http.js');
            assert.ok(iHttp >= 0 && iHttp < iTela, `${pg} carrega ${tela} sem carregar js/http.js antes`);
        }
    }
    // cada tela migrada e carregada por pelo menos uma pagina (tickets.html carrega duas)
    assert.ok(achou >= Object.keys(MIGRADAS).length, `esperava achar a pagina de cada tela migrada (achei ${achou})`);
});

test('http telas: http.js e carregado uma vez por pagina, depois de auth.js e de api-auth.js quando a pagina os tem', () => {
    for (const pg of paginas()) {
        const html = ler(pg);
        const n = html.split('js/http.js').length - 1;
        if (n === 0) continue;
        assert.equal(n, 1, pg + ' carrega js/http.js mais de uma vez');
        const iHttp = html.indexOf('js/http.js');
        for (const antes of ['js/auth.js', 'js/api-auth.js']) {
            const i = html.indexOf(antes);
            if (i >= 0) assert.ok(i < iHttp, `${pg}: http.js deve vir depois de ${antes}`);
        }
    }
});

test('http telas: o medidor de arquitetura conta as telas que usam Http', () => {
    const medir = ler('cora-api/scripts/arquitetura-medir.js');
    assert.match(medir, /telasQueUsamHttp:\s*telas\.filter/);
});

test('http telas: toda pagina que carrega js/http.js carrega com versao (o http.js antigo em cache nao tem os metodos novos)', () => {
    let achou = 0;
    for (const pg of paginas()) {
        const html = ler(pg);
        if (!html.includes('js/http.js')) continue;
        achou++;
        assert.match(html, /js\/http\.js\?v=\d+/, pg + ' carrega js/http.js sem ?v=...');
    }
    assert.ok(achou >= 50, 'esperava ao menos 50 paginas com http.js, achei ' + achou);
});

test('http telas: pagina que usa Http.baixar carrega http.js com versao (o http.js antigo em cache nao tem baixar)', () => {
    let achou = 0;
    for (const pg of paginas()) {
        const html = ler(pg);
        const telas = [...html.matchAll(/pages\/([\w.-]+\.js)/g)].map((m) => m[1]);
        const usaBaixar = telas.some((f) => fs.existsSync(path.join(RAIZ, 'js', 'pages', f)) && /Http\.baixar\(/.test(ler('js/pages/' + f)));
        if (!usaBaixar) continue;
        achou++;
        assert.match(html, /js\/http\.js\?v=\d+/, pg + ' usa Http.baixar e precisa carregar js/http.js?v=...');
    }
    assert.ok(achou >= 8, 'esperava ao menos 8 paginas com Http.baixar, achei ' + achou);
});
