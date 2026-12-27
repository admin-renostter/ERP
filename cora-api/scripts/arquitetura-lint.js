#!/usr/bin/env node
/**
 * Lint de arquitetura das rotas (Fase 0.3 do plano de melhoria continua).
 *
 * Duas regras, so para a camada de rotas (cora-api/routes/**):
 *   importa-database  a rota nao importa database.js; pede o dado a um servico
 *   insert-auditoria  a rota nao escreve INSERT INTO logs_auditoria; usa o servico unico de auditoria
 *
 * O legado nao e punido: os arquivos que JA violam hoje ficam congelados em
 * docs/arquitetura-lint-legado.json. So e avisado o que sai dessa lista, ou seja,
 * uma rota nova com a violacao, ou uma rota antiga que ganhou uma violacao que nao tinha.
 * A lista so encolhe (--atualizar nunca acrescenta).
 *
 * Uso (a partir de cora-api/):
 *   npm run arquitetura:lint                  -> avisa (nao falha); na CI vira anotacao do GitHub
 *   npm run arquitetura:lint -- --estrito     -> sai com codigo 1 se houver violacao nova
 *   npm run arquitetura:lint -- --atualizar   -> regrava a lista do legado (so remove o que foi corrigido)
 *
 * Somente leitura; nao executa nem importa codigo do ERP.
 * Opcoes para teste: --rotas=<pasta> e --legado=<arquivo>.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');

// Mesmo padrao do medidor (arquitetura-medir.js), para os dois falarem do mesmo "import".
const IMPORTA_DATABASE = /require\((['"])(\.\.?\/)+(\.\.\/)*database\1\)|require\((['"])\.\/database\4\)/;
const INSERT_AUDITORIA = /INSERT INTO logs_auditoria/;

const REGRAS = {
  'importa-database': {
    viola: (texto) => IMPORTA_DATABASE.test(texto),
    mensagem: 'rota importa database.js. Peca o dado a um servico (services/) que receba o banco como argumento.',
  },
  'insert-auditoria': {
    viola: (texto) => INSERT_AUDITORIA.test(texto),
    mensagem: 'rota escreve INSERT INTO logs_auditoria. Use o servico unico de auditoria (auditoria.registrar) em vez de uma copia.',
  },
};

function arquivosJs(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...arquivosJs(p));
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out.sort();
}

function opcao(argv, nome) {
  const a = argv.find((x) => x.startsWith(`--${nome}=`));
  return a ? a.slice(nome.length + 3) : null;
}

function violacoesAtuais(rotasDir, raiz) {
  const atual = {};
  for (const f of arquivosJs(rotasDir)) {
    const texto = fs.readFileSync(f, 'utf8');
    const quebradas = Object.keys(REGRAS).filter((id) => REGRAS[id].viola(texto));
    if (quebradas.length) atual[path.relative(raiz, f).replace(/\\/g, '/')] = quebradas;
  }
  return atual;
}

function main() {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const rotasDir = path.resolve(opcao(argv, 'rotas') || path.join(RAIZ, 'cora-api', 'routes'));
  const legadoArq = path.resolve(opcao(argv, 'legado') || path.join(RAIZ, 'docs', 'arquitetura-lint-legado.json'));
  const raiz = path.resolve(rotasDir, '..', '..');
  const naCI = process.env.GITHUB_ACTIONS === 'true' || args.has('--github');

  const atual = violacoesAtuais(rotasDir, raiz);
  const legado = fs.existsSync(legadoArq) ? (JSON.parse(fs.readFileSync(legadoArq, 'utf8')).arquivos || {}) : null;

  if (args.has('--atualizar')) {
    // A lista so encolhe: mantem apenas o que ainda viola E ja estava na lista.
    // Sem lista anterior (primeira vez), fixa o que existe hoje.
    const arquivos = {};
    for (const f of Object.keys(atual).sort()) {
      const mantidas = legado ? atual[f].filter((r) => (legado[f] || []).includes(r)) : atual[f];
      if (mantidas.length) arquivos[f] = mantidas;
    }
    fs.mkdirSync(path.dirname(legadoArq), { recursive: true });
    fs.writeFileSync(legadoArq, JSON.stringify({
      regras: Object.fromEntries(Object.entries(REGRAS).map(([id, r]) => [id, r.mensagem])),
      arquivos,
    }, null, 2) + '\n');
    const total = Object.values(arquivos).reduce((s, r) => s + r.length, 0);
    console.log(`Lista do legado gravada: ${Object.keys(arquivos).length} arquivos, ${total} violacoes.`);
    return;
  }

  if (!legado) {
    console.log('Sem lista do legado ainda: rode com --atualizar para congelar o que existe hoje.');
    return;
  }

  const novas = [];
  for (const f of Object.keys(atual).sort()) {
    for (const r of atual[f]) if (!(legado[f] || []).includes(r)) novas.push({ arquivo: f, regra: r });
  }
  const quitadas = [];
  for (const f of Object.keys(legado).sort()) {
    for (const r of legado[f]) if (!(atual[f] || []).includes(r)) quitadas.push({ arquivo: f, regra: r });
  }

  console.log('Lint de arquitetura das rotas\n');
  const totalLegado = Object.values(legado).reduce((s, r) => s + r.length, 0);
  console.log(`  legado congelado:   ${totalLegado} violacoes em ${Object.keys(legado).length} arquivos`);
  console.log(`  violacoes novas:    ${novas.length}`);
  console.log(`  ja corrigidas:      ${quitadas.length}`);

  for (const n of novas) {
    if (naCI) console.log(`::warning file=${n.arquivo},title=Arquitetura (${n.regra})::${REGRAS[n.regra].mensagem}`);
    else console.log(`\nAVISO ${n.arquivo} [${n.regra}]: ${REGRAS[n.regra].mensagem}`);
  }
  if (quitadas.length) {
    console.log(`\nJa corrigidas, podem sair da lista (${quitadas.map((q) => `${q.arquivo} [${q.regra}]`).join(', ')}).`);
    console.log('Rode npm run arquitetura:lint -- --atualizar e inclua docs/arquitetura-lint-legado.json no PR.');
  }
  if (novas.length && args.has('--estrito')) process.exit(1);
}

main();
