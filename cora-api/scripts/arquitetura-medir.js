#!/usr/bin/env node
/**
 * Mede os indicadores de arquitetura do ERP (somente leitura) e compara com a
 * base fixa em docs/arquitetura-baseline.json (a "catraca" do plano de melhoria).
 *
 * Uso (a partir de cora-api/):
 *   npm run arquitetura:medir                 -> mostra os numeros e a comparacao com a base
 *   npm run arquitetura:medir -- --json       -> so o JSON dos numeros
 *   npm run arquitetura:medir -- --verificar  -> sai com codigo 1 se algum indicador PIOROU
 *   npm run arquitetura:medir -- --atualizar  -> grava a base (so desce: nunca sobe um teto)
 *
 * Todos os indicadores sao "menor e melhor". Nao executa nem importa codigo do ERP.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const API = path.join(RAIZ, 'cora-api');
// ARQUITETURA_BASELINE existe so para os testes; no uso normal vale o arquivo em docs/.
const BASE = process.env.ARQUITETURA_BASELINE || path.join(RAIZ, 'docs', 'arquitetura-baseline.json');
const SQL = /SELECT |INSERT INTO|UPDATE [a-z_]+ SET|DELETE FROM/g;
// Leitura de ambiente que fica FORA da catraca por desenho: o validador de variaveis de ambiente (le tudo de proposito)
// e o script manual de teste da Cora (nao roda no servidor). Todo o resto le a configuracao por config/index.js.
const LEITORES_DE_AMBIENTE_PERMITIDOS = ['envValidator.js', 'test_cora_token.js'];
// Unico arquivo, alem do proprio database.js, que pode importar o database.js: entrega o banco aos servicos (Fase 1.3).
const PROVEDORES_DO_BANCO = [path.join('db', 'provedor.js')];

function arquivos(dir, ext, pular = []) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.git' || pular.includes(e.name)) continue;
      out.push(...arquivos(p, ext, pular));
    } else if (ext.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}
const ler = (f) => fs.readFileSync(f, 'utf8');
const linhas = (t) => t.split('\n').length;
const rel = (f) => path.relative(RAIZ, f).replace(/\\/g, '/');
const conta = (t, re) => (t.match(re) || []).length;

function medir() {
  const rotas = arquivos(path.join(API, 'routes'), ['.js']);
  const servicos = arquivos(path.join(API, 'services'), ['.js']);
  const todosApi = arquivos(API, ['.js'], ['tests', 'scripts', 'tools']);
  const telas = arquivos(path.join(RAIZ, 'js', 'pages'), ['.js']);
  const impDb = /require\((['"])(\.\.?\/)+(\.\.\/)*database\1\)|require\((['"])\.\/database\4\)/;

  const indicadores = {
    sqlNasRotas: rotas.reduce((s, f) => s + conta(ler(f), SQL), 0),
    arquivosQueImportamDatabase: todosApi.filter((f) => impDb.test(ler(f)) && path.basename(f) !== 'database.js' && !PROVEDORES_DO_BANCO.some((x) => f.endsWith(x))).length,
    copiasDoInsertDeAuditoria: todosApi.filter((f) => /INSERT INTO logs_auditoria/.test(ler(f))).length,
    servicosQueLeemProcessEnv: servicos.filter((f) => /process\.env\./.test(ler(f))).length,
    arquivosQueLeemProcessEnv: todosApi.filter((f) => !LEITORES_DE_AMBIENTE_PERMITIDOS.includes(path.basename(f)) && /process\.env\./.test(ler(f))).length,
    rotasAcima300Linhas: rotas.filter((f) => linhas(ler(f)) > 300).length,
    telasComFetchDireto: telas.filter((f) => /fetch\(/.test(ler(f))).length,
  };
  // So informativos (nao entram na catraca): o menor nao e necessariamente melhor.
  // Fase 2: arquivos (fora o proprio barramento) que publicam ou ouvem eventos por services/eventos.js. O caminho do
  // require e resolvido a partir do arquivo, para nao contar o services/rh/eventos.js (fila de saida do RH para o n8n).
  const barramento = path.join(API, 'services', 'eventos');
  const usaBarramento = (f) => f !== barramento + '.js'
    && [...ler(f).matchAll(/require\((['"`])(\.[^'"`]*)\1\)/g)]
      .some((m) => path.resolve(path.dirname(f), m[2]).replace(/\.js$/, '') === barramento);
  const informativos = {
    arquivosQueUsamEventos: todosApi.filter(usaBarramento).length,
    sqlNosServicos: servicos.reduce((s, f) => s + conta(ler(f), SQL), 0),
    linhasDoDatabaseJs: linhas(ler(path.join(API, 'database.js'))),
    migracoesVersionadas: fs.existsSync(path.join(API, 'db', 'migracoes')) ? fs.readdirSync(path.join(API, 'db', 'migracoes')).filter((f) => f.endsWith('.sql')).length : 0,
    arquivosDeTeste: arquivos(path.join(API, 'tests'), ['.test.js']).length,
    telasTotal: telas.length,
    // Fase 5.3: telas que ja usam a camada unica de chamadas (js/http.js). Sobe a cada tela migrada; o fetch direto cai.
    telasQueUsamHttp: telas.filter((f) => /\bHttp\.(get|post|put|patch|del|requisitar|baixar)\(/.test(ler(f))).length,
  };
  return { indicadores, informativos };
}

function lerBase() {
  return fs.existsSync(BASE) ? JSON.parse(ler(BASE)) : null;
}

function commitAtual() {
  try {
    return require('child_process').execSync('git rev-parse --short HEAD', { cwd: RAIZ, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch (_) { return null; }
}

function main() {
  const args = new Set(process.argv.slice(2));
  const agora = medir();

  if (args.has('--json')) { console.log(JSON.stringify(agora, null, 2)); return; }

  const base = lerBase();
  const pioraram = [];
  const melhoraram = [];
  console.log('Indicadores de arquitetura (menor e melhor)\n');
  for (const [nome, valor] of Object.entries(agora.indicadores)) {
    const teto = base && base.indicadores ? base.indicadores[nome] : undefined;
    let marca = '';
    if (teto !== undefined) {
      if (valor > teto) { marca = `  PIOROU (base ${teto})`; pioraram.push(nome); }
      else if (valor < teto) { marca = `  melhorou (base ${teto})`; melhoraram.push(nome); }
      else marca = `  = base`;
    }
    console.log(`  ${nome.padEnd(32)} ${String(valor).padStart(5)}${marca}`);
  }
  console.log('\nInformativos');
  for (const [nome, valor] of Object.entries(agora.informativos)) console.log(`  ${nome.padEnd(32)} ${String(valor).padStart(5)}`);

  if (args.has('--atualizar')) {
    // A catraca so desce: o teto novo e o menor entre o valor atual e a base anterior.
    const novo = { indicadores: {} };
    for (const [nome, valor] of Object.entries(agora.indicadores)) {
      const anterior = base && base.indicadores ? base.indicadores[nome] : undefined;
      novo.indicadores[nome] = anterior === undefined ? valor : Math.min(valor, anterior);
    }
    novo.informativos = agora.informativos;
    novo.medidoEm = new Date().toISOString().slice(0, 10);
    novo.commit = commitAtual();
    fs.mkdirSync(path.dirname(BASE), { recursive: true });
    fs.writeFileSync(BASE, JSON.stringify(novo, null, 2) + '\n');
    console.log(`\nBase gravada em ${rel(BASE)}`);
    return;
  }

  if (!base) console.log('\nSem base ainda: rode com --atualizar para fixar os numeros de hoje.');
  if (melhoraram.length) console.log(`\nMelhoraram: ${melhoraram.join(', ')}. Rode com --atualizar para baixar o teto.`);
  if (pioraram.length) {
    console.log(`\nPIORARAM: ${pioraram.join(', ')}.`);
    if (args.has('--verificar')) process.exit(1);
  }
}

main();
