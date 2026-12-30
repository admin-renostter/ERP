/* Modo campo do técnico: chamados guardados no aparelho e três ações que funcionam sem sinal
   (mudar status, comentar, anexar foto). As ações entram numa fila e sobem sozinhas quando o sinal volta
   (POST /api/campo/sincronizar). Comentário e foto sempre entram; status só vale se o chamado não mudou. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var sessao = null;
  try { sessao = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { sessao = null; }
  if (!sessao || !sessao.accessToken) { location.href = '../index.html'; return; }
  var EU = String(sessao.userId || sessao.id || 'eu');
  var K_CACHE = 'rcrm_campo_cache_' + EU, K_FILA = 'rcrm_campo_fila_' + EU, K_AVISOS = 'rcrm_campo_avisos_' + EU;
  var STATUS = ['Em Andamento', 'Aguardando Peça', 'Resolvido'];
  var cache = lerJson(K_CACHE, { geradoEm: null, chamados: [] });
  var fila = lerJson(K_FILA, []);
  var avisos = lerJson(K_AVISOS, []);
  var aberto = null, fotos = [], sincronizando = false;

  function lerJson(k, padrao) { try { var v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? padrao : v; } catch (e) { return padrao; } }
  function gravar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hora(t) { return t ? new Date(t).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; }
  function uid() { var a = new Uint8Array(12); (window.crypto || window.msCrypto).getRandomValues(a); return 'a' + Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function achar(id) { return cache.chamados.filter(function (c) { return c.id === id; })[0]; }
  function pendentesDe(id) { return fila.filter(function (a) { return a.chamadoId === id; }); }

  // O Http trata sessao vencida (volta ao login; a fila continua guardada no aparelho) e tempo limite.
  // Sem rede de verdade (status 0, inclusive tempo esgotado) a chamada rejeita e quem chama mantem a fila;
  // resposta de erro do servidor volta como { ok: false, status, j }, igual a antes.
  function api(metodo, url, corpo, tempoMs) {
    return Http.requisitar(metodo, url, corpo || null, { tempoMs: tempoMs || 60000 }).then(function (j) {
      return { ok: true, status: 200, j: j || {} };
    }, function (e) {
      if (!e || !e.status) throw e;
      return { ok: false, status: e.status, j: e.corpo || {} };
    });
  }

  function aviso(texto, erro) {
    avisos.unshift({ t: Date.now(), texto: texto, erro: !!erro }); avisos = avisos.slice(0, 8); gravar(K_AVISOS, avisos); desenharAvisos();
  }
  function desenharAvisos() {
    $('mcAvisos').innerHTML = avisos.map(function (a, i) {
      return '<div class="mc-aviso' + (a.erro ? ' erro' : '') + '" style="margin-bottom:6px">' + esc(a.texto) + ' <button class="btn btn-ghost btn-sm" type="button" data-acao="dispensar" data-i="' + i + '">OK</button></div>';
    }).join('');
  }

  function barra() {
    var on = navigator.onLine;
    $('mcRede').textContent = on ? 'Com internet' : 'Sem internet'; $('mcRede').className = 'mc-pill ' + (on ? 'ok' : 'off');
    $('mcFila').textContent = fila.length ? fila.length + ' ação(ões) aguardando envio' : '';
    $('mcQuando').textContent = cache.geradoEm ? 'Chamados de ' + hora(cache.geradoEm) : '';
    $('mcSync').hidden = !fila.length || !on;
  }

  function desenharLista() {
    var l = cache.chamados;
    if (!l.length) { $('mcLista').innerHTML = '<p class="mc-sub">Nenhum chamado aberto atribuído a você' + (cache.geradoEm ? '.' : ' (conecte-se para baixar seus chamados).') + '</p>'; return; }
    $('mcLista').innerHTML = l.map(function (c) {
      var p = pendentesDe(c.id).length;
      return '<div class="mc-card tocavel" tabindex="0" role="button" data-acao="abrir" data-id="' + esc(c.id) + '"><div class="mc-linha"><b>' + esc(c.numero || '') + '</b><span class="mc-pill">' + esc(c.status) + '</span>' +
        (p ? '<span class="mc-pill off">' + p + ' pendente(s)</span>' : '') + '</div><div>' + esc(c.titulo) + '</div><div class="mc-sub">' + esc(c.cliente || '') + (c.endereco ? ' · ' + esc(c.endereco) : '') + '</div></div>';
    }).join('');
  }

  function desenharDetalhe() {
    var c = achar(aberto);
    if (!c) { aberto = null; $('mcDetalhe').hidden = true; $('mcLista').hidden = false; $('mcTitulo').textContent = 'Modo campo'; return; }
    $('mcLista').hidden = true; $('mcDetalhe').hidden = false; $('mcTitulo').textContent = c.numero || 'Chamado';
    var pend = pendentesDe(c.id).filter(function (a) { return a.tipo !== 'status'; });
    var coms = (c.comentarios || []).map(function (m) {
      return '<div class="mc-com' + (m.interno ? ' interno' : '') + '"><span class="mc-sub">' + esc(m.autor || '') + ' · ' + esc(hora(m.offlineEm || m.em)) + (m.interno ? ' · interno' : '') + (m.temFoto ? ' · 📷' : '') + '</span><span>' + esc(m.texto) + '</span></div>';
    }).join('') + pend.map(function (a) {
      return '<div class="mc-com pend"><span class="mc-sub">⏳ aguardando envio · ' + esc(hora(a.em)) + '</span><span>' + esc(a.texto || (a.tipo === 'foto' ? 'Foto' : '')) + '</span>' +
        (a.fotos || []).map(function (f) { return '<img alt="Foto do chamado" src="' + esc(f) + '">'; }).join('') + '</div>';
    }).join('');
    var opts = ['<option value="">Mudar status…</option>'].concat(STATUS.filter(function (s) { return s !== c.status; }).map(function (s) { return '<option>' + esc(s) + '</option>'; })).join('');
    $('mcDetalhe').innerHTML =
      '<div class="mc-card"><button class="btn btn-ghost btn-sm" type="button" data-acao="voltar" style="justify-self:start">← Meus chamados</button>' +
      '<b>' + esc(c.titulo) + '</b><div class="mc-sub">' + esc(c.cliente || '') + (c.endereco ? ' · ' + esc(c.endereco) : '') + '</div>' +
      '<div class="mc-linha"><span class="mc-pill">' + esc(c.status) + '</span><span class="mc-sub">' + esc(c.prioridade || '') + ' · ' + esc(c.categoria || '') + '</span></div>' +
      (c.descricao ? '<div class="mc-sub">' + esc(c.descricao) + '</div>' : '') + '</div>' +
      '<div class="mc-card"><label class="mc-sub" for="mcStatus">Status</label><select id="mcStatus" class="form-control">' + opts + '</select>' +
      '<button class="btn btn-primary" type="button" data-acao="status">Aplicar status</button>' +
      '<div class="mc-sub">Resolvido encerra o atendimento; peças pendentes e a avaliação do cliente seguem para o escritório.</div></div>' +
      '<div class="mc-card"><label class="mc-sub" for="mcTexto">Comentário</label><textarea id="mcTexto" class="form-control" rows="3" placeholder="O que foi feito, o que falta…"></textarea>' +
      '<div class="mc-fotos" id="mcPrev"></div>' +
      '<div class="mc-linha"><label class="btn btn-ghost" style="cursor:pointer">📷 Foto<input id="mcArq" type="file" accept="image/*" capture="environment" hidden></label>' +
      '<button class="btn btn-primary" type="button" data-acao="enviar">Salvar comentário</button></div></div>' +
      '<div class="mc-card"><b>Histórico</b>' + (coms || '<span class="mc-sub">Sem comentários.</span>') + '</div>';
    desenharPrev();
  }
  function desenharPrev() { var p = $('mcPrev'); if (p) p.innerHTML = fotos.map(function (f) { return '<img alt="Foto anexada" src="' + esc(f) + '">'; }).join(''); }

  function tudo() { barra(); desenharAvisos(); desenharLista(); if (aberto) desenharDetalhe(); }

  // ── fila ──
  function enfileirar(a) {
    a.uid = uid(); a.em = new Date().toISOString(); a.offline = !navigator.onLine;
    fila.push(a);
    if (!gravar(K_FILA, fila)) { fila.pop(); aviso('Sem espaço no aparelho para guardar. Envie as pendências com internet antes de continuar.', true); return false; }
    return true;
  }
  function sincronizar() {
    if (sincronizando || !navigator.onLine || !fila.length) return Promise.resolve();
    sincronizando = true;
    var lote = fila.slice(0, 20);
    // lote de ate 20 acoes com fotos pode ser grande: 2 min antes de desistir e manter a fila
    return api('POST', '/api/campo/sincronizar', { acoes: lote }, 120000).then(function (r) {
      if (!r.ok) {
        if (r.status === 401) aviso('Sua sessão expirou. Entre de novo para enviar as pendências (elas continuam guardadas).', true);
        else if (r.status && r.status < 500) { fila = fila.filter(function (a) { return lote.indexOf(a) < 0; }); gravar(K_FILA, fila); aviso('O servidor recusou o lote: ' + ((r.j && r.j.error) || 'erro'), true); }
        return;
      }
      var res = {}; ((r.j.data && r.j.data.resultados) || []).forEach(function (x) { res[x.uid] = x; });
      var manter = [];
      lote.forEach(function (a) {
        var x = res[a.uid];
        if (!x) { manter.push(a); return; }
        if (x.ok) { if (x.conflito) aviso('O chamado já tinha mudado para "' + x.statusAtual + '" no escritório; seu status não foi aplicado (ficou um comentário interno).', true); return; }
        if (x.permanente) aviso('Ação recusada (' + (a.tipo === 'status' ? 'status ' + a.statusNovo : a.tipo) + '): ' + x.erro, true);
        else manter.push(a);
      });
      fila = manter.concat(fila.slice(lote.length)); gravar(K_FILA, fila);
    }).catch(function () { /* sem rede de verdade: mantém a fila */ }).then(function () {
      sincronizando = false;
      return fila.length && navigator.onLine && lote.length === 20 ? sincronizar() : carregar();
    });
  }
  function carregar() {
    if (!navigator.onLine) { tudo(); return Promise.resolve(); }
    return api('GET', '/api/campo/meus').then(function (r) {
      if (r.ok && r.j.data) {
        // não apaga o que o técnico fez e ainda não subiu: o histórico mostra as pendências à parte
        cache = r.j.data; gravar(K_CACHE, cache);
      } else if (r.status === 401) aviso('Sua sessão expirou. Entre de novo para atualizar os chamados.', true);
    }).catch(function () { /* usa o que está guardado */ }).then(tudo);
  }

  // ── foto ──
  function reduzir(file, cb) {
    var rd = new FileReader();
    rd.onerror = function () { cb(null); };
    rd.onload = function () {
      var img = new Image();
      img.onerror = function () { cb(null); };
      img.onload = function () {
        var lado = 1280, k = Math.min(1, lado / Math.max(img.width, img.height));
        var cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        var q = 0.7, url = cv.toDataURL('image/jpeg', q);
        while (url.length > 250 * 1024 && q > 0.3) { q -= 0.1; url = cv.toDataURL('image/jpeg', q); }
        cb(url.length > 280 * 1024 ? null : url);
      };
      img.src = rd.result;
    };
    rd.readAsDataURL(file);
  }

  // ── eventos ──
  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-acao]') : null; if (!el) return;
    var ac = el.getAttribute('data-acao');
    if (ac === 'abrir') { aberto = el.getAttribute('data-id'); fotos = []; desenharDetalhe(); window.scrollTo(0, 0); }
    else if (ac === 'voltar') { aberto = null; fotos = []; $('mcDetalhe').hidden = true; $('mcLista').hidden = false; $('mcTitulo').textContent = 'Modo campo'; tudo(); }
    else if (ac === 'dispensar') { avisos.splice(parseInt(el.getAttribute('data-i'), 10), 1); gravar(K_AVISOS, avisos); desenharAvisos(); }
    else if (ac === 'status') {
      var c = achar(aberto), novo = $('mcStatus').value; if (!c || !novo) return;
      var visto = (pendentesDe(c.id).filter(function (a) { return a.tipo === 'status'; }).pop() || {}).statusNovo || c.status;
      var enviar = function (extra) {
        var acao = { tipo: 'status', chamadoId: c.id, statusVisto: visto, statusNovo: novo };
        if (extra) { acao.retornoPrevisto = extra.retornoPrevisto; if (extra.peca) acao.peca = extra.peca; }
        if (!enfileirar(acao)) return;
        c.status = novo; gravar(K_CACHE, cache); tudo(); sincronizar();
      };
      // Falta de peça: a data prevista de retorno é obrigatória (o servidor confere de novo ao sincronizar)
      if (novo === 'Aguardando Peça' && visto !== 'Aguardando Peça') {
        if (!window.EsperaPecaUi) { aviso('Não foi possível abrir a janela da data. Atualize a página e tente de novo.', true); return; }
        EsperaPecaUi.pedir({}).then(function (r) { if (r) enviar(r); });
      } else enviar(null);
    } else if (ac === 'enviar') {
      var c2 = achar(aberto), t = ($('mcTexto').value || '').trim(); if (!c2) return;
      if (!t && !fotos.length) { aviso('Escreva uma mensagem ou anexe uma foto.', true); return; }
      var ok = fotos.length ? enfileirar({ tipo: 'foto', chamadoId: c2.id, texto: t, fotos: fotos.slice(0, 3) }) : enfileirar({ tipo: 'comentario', chamadoId: c2.id, texto: t });
      if (!ok) return; fotos = []; tudo(); sincronizar();
    }
  });
  document.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute && e.target.getAttribute('data-acao') === 'abrir') { e.preventDefault(); e.target.click(); } });
  document.addEventListener('change', function (e) {
    if (e.target.id !== 'mcArq') return;
    var f = e.target.files && e.target.files[0]; if (!f) return;
    if (!/^image\//.test(f.type)) { aviso('Escolha uma imagem.', true); return; }
    if (fotos.length >= 3) { aviso('No máximo 3 fotos por comentário.', true); return; }
    reduzir(f, function (url) { if (!url) { aviso('Não foi possível reduzir a foto. Tente outra.', true); return; } fotos.push(url); desenharPrev(); });
    e.target.value = '';
  });
  $('mcSync').addEventListener('click', function () { sincronizar(); });
  window.addEventListener('online', function () { barra(); sincronizar(); });
  window.addEventListener('offline', barra);

  tudo();
  sincronizar().then(function () { if (!fila.length) return carregar(); });
  var m = /[#?&]id=([^&]+)/.exec(location.hash + location.search); if (m && achar(decodeURIComponent(m[1]))) { aberto = decodeURIComponent(m[1]); desenharDetalhe(); }
})();
