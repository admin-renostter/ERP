/*
 * js/db-colecoes.js — Onda 1: estoque, fornecedores, documentos, base de conhecimento,
 * avaliações, transferências, histórico, notificações, auditoria e propostas passam a
 * morar no banco (/api/colecoes), e não mais só no navegador.
 *
 * Carregado logo depois do js/storage.js (e do js/db-remote.js, quando a página usa).
 * As telas continuam usando o objeto `db`; aqui:
 *  1. Na primeira vez neste navegador, envia ao servidor o que existia só aqui
 *     (sem os dados de demonstração e sem sobrescrever o que já está no banco).
 *  2. Carrega do servidor cada coleção na primeira vez que a tela a lê (db.get) e
 *     substitui a cópia do navegador — páginas que não usam estoque não pagam por ele.
 *  3. Toda gravação (db.insert/update/delete/set) dessas coleções vai ao servidor;
 *     se o servidor recusar, nada muda na tela e aparece um aviso.
 *
 * As chamadas são síncronas de propósito: as telas esperam que db.get() já tenha
 * os dados na hora em que o script da página roda.
 */
(function () {
  'use strict';
  if (typeof db === 'undefined') return;

  var COLECOES = ['inventory', 'stock_movements', 'suppliers', 'inventory_categories', 'product_history',
    'import_history', 'import_logs', 'transfers', 'history', 'csat', 'documents', 'knowledge_base',
    'notifications', 'auditlog', 'proposals', 'financial_categories', 'purchase_orders'];
  var GEN = {}; COLECOES.forEach(function (c) { GEN[c] = 1; });
  var NOME = {
    inventory: 'o produto', stock_movements: 'a movimentação de estoque', suppliers: 'o fornecedor',
    inventory_categories: 'a categoria', product_history: 'o histórico do produto', import_history: 'o histórico de importação',
    import_logs: 'o registro de importação', transfers: 'a transferência', history: 'o histórico',
    csat: 'a avaliação', documents: 'o documento', knowledge_base: 'o artigo', notifications: 'a notificação',
    auditlog: 'o registro de auditoria', proposals: 'a proposta', financial_categories: 'a categoria financeira',
    financial_transactions: 'o lançamento financeiro', purchase_orders: 'o pedido de compra'
  };
  // Onda 2: coleções com API própria (livro único de contas a pagar/receber)
  var ADAPT = {
    financial_transactions: { carregar: '/api/financeiro/lancamentos', lote: '/api/financeiro/lancamentos/lote', demo: /^ft\d{1,3}$/,
      papeis: ['admin', 'superadmin', 'financeiro'], marca: 'rcrm_financeiro_migrado' }
  };
  var MARCA_MIGRACAO = 'rcrm_colecoes_migradas';
  var ID_DEMO = /^[a-z]{1,5}\d{1,3}$/;

  function sessao() { try { return JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { return null; } }
  function req(method, url, body) {
    var x = new XMLHttpRequest();
    try {
      x.open(method, url, false);
      x.setRequestHeader('Content-Type', 'application/json');
      var s = sessao(); if (s && s.accessToken) x.setRequestHeader('Authorization', 'Bearer ' + s.accessToken);
      x.send(body === undefined ? null : JSON.stringify(body));
    } catch (e) { return { ok: false, status: 0, error: 'Sem conexão com o servidor' }; }
    var data = null; try { data = JSON.parse(x.responseText); } catch (e) { /* sem corpo */ }
    var ok = x.status >= 200 && x.status < 300 && data && data.success !== false;
    return { ok: ok, status: x.status, data: data && data.data, error: (data && data.error) || ('Erro ' + x.status) };
  }
  function avisar(titulo, msg, tipo) {
    var f = function () { if (typeof toast === 'function') toast(titulo, msg, tipo || 'error'); };
    if (typeof toast === 'function') f(); else setTimeout(f, 600);
    (tipo === 'success' ? console.log : console.error)('[db-colecoes]', titulo, msg);
  }

  var s = sessao();
  if (!s || !s.accessToken || s.role === 'cliente') return;

  var origSet = db.set;
  var origGet = db.get;
  var estado = { carregado: false, erro: null, migracao: null, colecoes: {} };

  function migrarAdaptadas() {
    Object.keys(ADAPT).forEach(function (col) {
      var a = ADAPT[col];
      if (a.papeis.indexOf(s.role) < 0) return;
      try { if (localStorage.getItem(a.marca)) return; } catch (e) { return; }
      var reais = origGet.call(db, col).filter(function (r) { return r && r.id && !a.demo.test(String(r.id)); });
      if (reais.length) {
        var r = req('POST', a.lote, { upserts: reais, importar: true });
        if (!r.ok) { avisar('Lançamentos deste navegador ainda não foram enviados', r.error + ' — vamos tentar de novo na próxima vez.'); return; }
        var n = (r.data && r.data.incluidos) || 0;
        if (n) avisar('Financeiro enviado ao servidor', n + ' lançamento(s) que estavam só neste navegador agora estão no banco.', 'success');
      }
      try { localStorage.setItem(a.marca, new Date().toISOString()); } catch (e) { /* */ }
    });
  }

  // ── 1. migração única dos dados que estavam só neste navegador ──
  function migrar() {
    migrarAdaptadas();
    try { if (localStorage.getItem(MARCA_MIGRACAO)) return true; } catch (e) { return true; }
    var pacote = {}, total = 0;
    COLECOES.forEach(function (c) {
      var reais = origGet.call(db, c).filter(function (r) { return r && r.id && !ID_DEMO.test(String(r.id)); });
      if (reais.length) { pacote[c] = reais; total += reais.length; }
    });
    if (!total) { try { localStorage.setItem(MARCA_MIGRACAO, new Date().toISOString()); } catch (e) { /* */ } return true; }
    var r = req('POST', '/api/colecoes/importar', { colecoes: pacote });
    if (!r.ok) {
      avisar('Dados deste navegador ainda não foram enviados', r.error + ' — vamos tentar de novo na próxima vez que a página abrir.');
      return false;
    }
    estado.migracao = r.data;
    try { localStorage.setItem(MARCA_MIGRACAO, new Date().toISOString()); } catch (e) { /* */ }
    var novos = 0; Object.keys(r.data || {}).forEach(function (k) { novos += (r.data[k].importados || 0); });
    if (novos) avisar('Dados enviados ao servidor', novos + ' registro(s) que estavam só neste navegador agora estão no banco.', 'success');
    return true;
  }

  // ── 2. carga do servidor (sob demanda, na primeira leitura de cada coleção) ──
  var avisouFalha = false;
  function carregar(nomes) {
    nomes = nomes || COLECOES;
    var r = req('GET', '/api/colecoes?nomes=' + nomes.join(','));
    if (!r.ok) {
      estado.erro = r.error;
      // nunca mostrar dados de demonstração como se fossem reais
      nomes.forEach(function (c) { origSet.call(db, c, []); estado.colecoes[c] = 'erro'; });
      if (!avisouFalha) {
        avisouFalha = true;
        avisar('Não foi possível carregar os dados', r.status === 401 ? 'Sua sessão expirou. Entre de novo.' : r.error);
      }
      return false;
    }
    // coleção que o perfil não pode ver volta ausente: fica vazia na tela
    nomes.forEach(function (c) { origSet.call(db, c, (r.data && r.data[c]) || []); estado.colecoes[c] = 'ok'; });
    estado.erro = null;
    return true;
  }
  function garantir(col) {
    if ((!GEN[col] && !ADAPT[col]) || estado.colecoes[col] === 'ok' || !estado.carregado) return;
    if (estado.colecoes[col] === 'erro') return; // já falhou nesta página: não repete a cada leitura
    if (ADAPT[col]) {
      var r = req('GET', ADAPT[col].carregar);
      origSet.call(db, col, r.ok ? (r.data || []) : []);
      estado.colecoes[col] = r.ok ? 'ok' : 'erro';
      if (!r.ok && r.status !== 403) avisar('Não foi possível carregar ' + NOME[col].replace(/^o /, 'os ') + 's', r.error);
      return;
    }
    carregar([col]);
  }

  // Contratos: a lista antiga do navegador vem agora da tabela de contratos (só leitura).
  var contratosOk = false;
  function garantirContratos() {
    if (contratosOk) return;
    contratosOk = true;
    var r = req('GET', '/api/colecoes/contratos');
    origSet.call(db, 'contracts', r.ok ? (r.data || []) : []);
    if (!r.ok) console.error('[db-colecoes] contratos não carregaram:', r.error);
  }

  db.get = function (col) {
    if (col === 'contracts') garantirContratos(); else garantir(col);
    return origGet.call(db, col);
  };

  // ── 3. gravação: toda escrita passa por db.set → envia só a diferença ──
  db.set = function (col, arr) {
    if (col === 'contracts' && contratosOk) {
      avisar('Contratos são alterados na tela Contratos', 'Abra Contratos para criar ou mudar um contrato.');
      throw new Error('contratos são somente leitura aqui');
    }
    if (!GEN[col] && !ADAPT[col]) return origSet.call(db, col, arr);
    if (!estado.carregado || (garantir(col), estado.colecoes[col] !== 'ok')) {
      avisar('Não foi possível salvar ' + NOME[col], 'Os dados do servidor não carregaram (' + (estado.erro || 'sem conexão') + '). Recarregue a página e tente de novo.');
      throw new Error('dados do servidor não carregados');
    }
    var antes = {};
    origGet.call(db, col).forEach(function (r) { if (r && r.id) antes[r.id] = JSON.stringify(r); });
    var upserts = [], vistos = {};
    (arr || []).forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      if (!r.id) r.id = db._uid();
      vistos[r.id] = 1;
      if (antes[r.id] !== JSON.stringify(r)) upserts.push(r);
    });
    var deletes = Object.keys(antes).filter(function (id) { return !vistos[id]; });
    if (upserts.length || deletes.length) {
      var res = req('POST', ADAPT[col] ? ADAPT[col].lote : '/api/colecoes/' + encodeURIComponent(col) + '/lote', { upserts: upserts, deletes: deletes });
      if (!res.ok) {
        avisar('Não foi possível salvar ' + NOME[col], res.error);
        throw new Error(res.error);
      }
    }
    return origSet.call(db, col, arr);
  };

  // Antes da 1ª leitura, as coleções locais (demonstração ou antigas) não valem.
  if (migrar()) estado.carregado = true;
  else { estado.erro = 'migração pendente'; }
  window.dbColecoes = { estado: estado, recarregar: carregar, colecoes: COLECOES.slice() };
})();
