/* Comercial integrado — Fase 2: reuniões comerciais (admin/reunioes.html).
 * Grava no navegador (computador ou celular): presencial = microfone; online = áudio da aba da chamada + microfone.
 * Também aceita um arquivo de áudio ou só anotações. A ata volta da IA para revisão; aprovada, vira tarefas no CRM.
 * Fase B: o negócio é escolhido pela busca do contato no CRM, ou vem do atalho "Gravar reunião (ERP)" do card.
 * Sem atributos on*="" (CSP): eventos por addEventListener. */
(function () {
  'use strict';
  var session = auth.protect(['admin', 'superadmin']);
  if (!session) return;
  var PAPEL = { superadmin: 'Super Admin', admin: 'Administrador' };
  var nome = session.name || session.nome || 'Usuário';
  var el = function (id) { return document.getElementById(id); };
  if (el('sidebarUserName')) el('sidebarUserName').textContent = nome;
  if (el('sidebarUserRole')) el('sidebarUserRole').textContent = PAPEL[session.role] || session.role;
  if (el('sidebarAvatar')) el('sidebarAvatar').textContent = String(nome).charAt(0).toUpperCase();
  var ham = el('hamburger');
  if (ham) ham.addEventListener('click', function () { var s = el('sidebar'); if (s) s.classList.toggle('open'); });

  var STATUS = { agendada: 'Agendada', cancelada: 'Cancelada', recebida: 'Na fila para transcrever', transcrita: 'Escrevendo a ata', aguardando_revisao: 'Aguardando sua revisão', aprovada: 'Enviando ao CRM', enviada_crm: 'Concluída', erro: 'Erro' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function dataBr(iso) { return iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''; }
  function mmss(s) { s = Math.max(0, Math.floor(s)); var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); }
  function api(url, metodo, corpo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; throw e; } return j.data; }); });
  }
  function msg(texto, tipo) { var m = el('rnMsg'); m.textContent = texto || ''; m.className = 'rn-msg' + (tipo ? ' ' + tipo : ''); }

  el('rnData').value = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

  /* ---------- modo: gravar, arquivo, anotações ---------- */
  var modo = 'gravar';
  var gravacao = null; // { blob, mime, segundos }
  function trocarModo(novo) {
    if (gravando()) { msg('Pare a gravação antes de trocar.', 'erro'); return; }
    modo = novo;
    document.querySelectorAll('[data-modo]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-modo') === modo ? 'true' : 'false'); });
    el('rnPainelGravar').hidden = modo !== 'gravar';
    el('rnPainelArquivo').hidden = modo !== 'arquivo';
    el('rnPainelNotas').hidden = modo !== 'notas';
    el('rnPainelAgendar').hidden = modo !== 'agendar';
    el('rnConsentBox').hidden = modo === 'notas' || modo === 'agendar';
    el('rnEnviar').textContent = modo === 'agendar' ? 'Agendar e enviar convite' : 'Enviar para a ata';
    msg('');
    atualizarEnviar();
  }
  document.querySelectorAll('[data-modo]').forEach(function (b) { b.addEventListener('click', function () { trocarModo(b.getAttribute('data-modo')); }); });
  el('rnModalidade').addEventListener('change', function () { el('rnDicaOnline').hidden = el('rnModalidade').value !== 'online'; });
  ['rnConsent', 'rnArquivo', 'rnNotas'].forEach(function (id) { el(id).addEventListener(id === 'rnNotas' ? 'input' : 'change', atualizarEnviar); });
  ['rnAgEmail', 'rnAgHora', 'rnData'].forEach(function (id) { el(id).addEventListener('input', atualizarEnviar); el(id).addEventListener('change', atualizarEnviar); });

  function pronto() {
    if (modo === 'agendar') return agendaPronta();
    if (modo === 'notas') return el('rnNotas').value.trim().length > 10;
    if (!el('rnConsent').checked) return false;
    if (modo === 'arquivo') return !!(el('rnArquivo').files && el('rnArquivo').files[0]);
    return !!gravacao && !gravando();
  }
  function atualizarEnviar() { el('rnEnviar').disabled = !pronto(); }

  /* ---------- agendar no Google Meet ---------- */
  var googleLigado = null; // null = ainda não sei
  function agendaPronta() {
    if (googleLigado === false) return false;
    var email = el('rnAgEmail').value.trim();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && !!el('rnData').value && !!el('rnAgHora').value;
  }
  api('/api/reunioes/google/status').then(function (s) {
    googleLigado = !!s.configurada;
    if (!googleLigado) el('rnAgAviso').textContent = 'O Google ainda não está ligado ao ERP: peça ao administrador para configurar a conta do Google Agenda. Enquanto isso, use as outras opções.';
    atualizarEnviar();
  }).catch(function () { googleLigado = null; });
  function agendar() {
    if (!pronto()) return;
    el('rnEnviar').disabled = true; msg('Agendando no Google Agenda.');
    api('/api/reunioes/agendar', 'POST', {
      crm_lead: el('rnLead').value.trim(), crm_contato_id: el('rnContato').value.trim(), cliente: el('rnCliente').value.trim(), titulo: el('rnTitulo').value.trim(),
      participantes: el('rnParticipantes').value.trim(), email_cliente: el('rnAgEmail').value.trim(), convidados: el('rnAgConvidados').value.trim(),
      data: el('rnData').value, hora: el('rnAgHora').value, duracao_min: Number(el('rnAgDuracao').value), pauta: el('rnAgPauta').value.trim()
    }).then(function (r) {
      msg('Reunião agendada. O Google enviou o convite com o link do Meet para ' + (r.convidados || []).join(', ') + '.', 'ok');
      el('rnAgEmail').value = ''; el('rnAgConvidados').value = ''; el('rnAgHora').value = ''; el('rnAgPauta').value = '';
      carregar();
    }).catch(function (e) { msg(e.message, 'erro'); }).then(atualizarEnviar);
  }


  /* ---------- gravador ---------- */
  var rec = null, pedacos = [], fluxos = [], ctx = null, inicio = 0, acumulado = 0, relogio = null, travaTela = null;
  function gravando() { return rec && rec.state !== 'inactive'; }
  function mimeSuportado() {
    var op = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (var i = 0; i < op.length; i++) { if (window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(op[i])) return op[i]; }
    return '';
  }
  function tick() { var s = acumulado + (rec && rec.state === 'recording' ? (Date.now() - inicio) / 1000 : 0); el('rnTempo').textContent = mmss(s); return s; }
  function pararFluxos() { fluxos.forEach(function (f) { f.getTracks().forEach(function (t) { t.stop(); }); }); fluxos = []; if (ctx) { ctx.close().catch(function () {}); ctx = null; } }

  function abrirFluxo() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error('Este navegador não grava áudio. Use o Chrome ou envie um arquivo gravado.'));
    var mic = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (el('rnModalidade').value !== 'online') return mic.then(function (m) { fluxos.push(m); return m; });
    if (!navigator.mediaDevices.getDisplayMedia) return Promise.reject(new Error('Gravar a chamada online só funciona no Chrome ou Edge do computador. No celular, use "Presencial" ou envie o arquivo.'));
    return navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then(function (tela) {
      fluxos.push(tela);
      if (!tela.getAudioTracks().length) { pararFluxos(); throw new Error('A aba foi compartilhada sem áudio. Escolha a aba da chamada e marque "Compartilhar áudio da aba".'); }
      return mic.then(function (m) {
        fluxos.push(m);
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        var destino = ctx.createMediaStreamDestination();
        ctx.createMediaStreamSource(new MediaStream(tela.getAudioTracks())).connect(destino);
        ctx.createMediaStreamSource(m).connect(destino);
        tela.getVideoTracks().forEach(function (t) { t.addEventListener('ended', function () { if (gravando()) parar(); }); });
        return destino.stream;
      });
    });
  }

  function iniciar() {
    if (!el('rnConsent').checked) { msg('Confirme antes que o cliente concordou com a gravação.', 'erro'); return; }
    if (!window.MediaRecorder) { msg('Este navegador não grava áudio. Use o Chrome ou envie um arquivo gravado.', 'erro'); return; }
    msg('');
    abrirFluxo().then(function (fluxo) {
      var mime = mimeSuportado();
      rec = new MediaRecorder(fluxo, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : { audioBitsPerSecond: 48000 });
      pedacos = []; acumulado = 0; gravacao = null; el('rnPrevia').hidden = true;
      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) pedacos.push(ev.data); };
      rec.onstop = function () {
        var tipo = (rec.mimeType || mime || 'audio/webm').split(';')[0];
        gravacao = { blob: new Blob(pedacos, { type: tipo }), mime: tipo, segundos: Math.round(acumulado) };
        el('rnPrevia').src = URL.createObjectURL(gravacao.blob); el('rnPrevia').hidden = false;
        pararFluxos(); soltarTela();
        el('rnTempo').classList.remove('gravando');
        el('rnIniciar').hidden = false; el('rnIniciar').textContent = 'Gravar de novo'; el('rnPausar').hidden = true; el('rnParar').hidden = true;
        msg('Gravação pronta (' + mmss(gravacao.segundos) + '). Confira e clique em "Enviar para a ata".', 'ok');
        atualizarEnviar();
      };
      rec.start(10000);
      inicio = Date.now();
      relogio = setInterval(tick, 500);
      el('rnTempo').classList.add('gravando');
      el('rnIniciar').hidden = true; el('rnPausar').hidden = false; el('rnPausar').textContent = 'Pausar'; el('rnParar').hidden = false;
      prenderTela();
      atualizarEnviar();
    }).catch(function (e) {
      pararFluxos();
      msg(e && e.name === 'NotAllowedError' ? 'O navegador não recebeu permissão para usar o microfone ou a aba.' : (e.message || 'Não foi possível começar a gravar.'), 'erro');
    });
  }
  function pausar() {
    if (!rec) return;
    if (rec.state === 'recording') { acumulado += (Date.now() - inicio) / 1000; rec.pause(); el('rnPausar').textContent = 'Continuar'; el('rnTempo').classList.remove('gravando'); }
    else if (rec.state === 'paused') { inicio = Date.now(); rec.resume(); el('rnPausar').textContent = 'Pausar'; el('rnTempo').classList.add('gravando'); }
  }
  function parar() {
    if (!rec || rec.state === 'inactive') return;
    if (rec.state === 'recording') acumulado += (Date.now() - inicio) / 1000;
    clearInterval(relogio); el('rnTempo').textContent = mmss(acumulado);
    rec.stop();
  }
  function prenderTela() { try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (w) { travaTela = w; }).catch(function () {}); } catch (e) { /* sem wake lock */ } }
  function soltarTela() { try { if (travaTela) travaTela.release(); } catch (e) { /* nada */ } travaTela = null; }
  el('rnIniciar').addEventListener('click', iniciar);
  el('rnPausar').addEventListener('click', pausar);
  el('rnParar').addEventListener('click', parar);
  window.addEventListener('beforeunload', function (ev) { if (gravando() || (gravacao && !enviado)) { ev.preventDefault(); ev.returnValue = ''; } });

  /* ---------- negócio do CRM: busca pelo contato (Fase B) ---------- */
  var achados = [];
  function soDigitos(v) { return String(v || '').replace(/\D/g, ''); }
  function escolher(contato, negocio) {
    el('rnLead').value = negocio ? negocio.id : '';
    el('rnContato').value = contato && negocio ? contato.id : '';
    el('rnResultados').hidden = true;
    var box = el('rnEscolhido');
    if (!negocio) { box.hidden = true; box.innerHTML = ''; return; }
    box.innerHTML = '<span>Negócio: <b>' + esc(negocio.titulo) + '</b>' + (negocio.etapa ? ' · ' + esc(negocio.etapa) : '') + (contato ? ' — ' + esc(contato.nome) : '') + '</span>'
      + '<button type="button" class="btn btn-ghost btn-sm" id="rnTrocarNegocio">Trocar</button>';
    box.hidden = false;
    if (contato) {
      if (!el('rnCliente').value.trim()) el('rnCliente').value = contato.nome;
      if (!el('rnParticipantes').value.trim()) el('rnParticipantes').value = nome + ' (Renostter), ' + contato.nome;
    }
  }
  function desenharAchados(r) {
    var res = el('rnResultados');
    achados = r.contatos || [];
    if (r.configurado === false) { res.innerHTML = '<p class="rn-ajuda">O CRM não está ligado ao ERP (falta o token). A ata fica só no ERP.</p>'; res.hidden = false; return; }
    if (!achados.length) { res.innerHTML = '<p class="rn-ajuda">Nenhum contato encontrado no CRM. Confira a grafia ou busque pelo e-mail ou telefone.</p>'; res.hidden = false; return; }
    res.innerHTML = achados.map(function (c, ci) {
      var neg = c.negocios.length ? c.negocios.map(function (n, ni) {
        return '<button type="button" role="option" class="rn-negocio-op' + (n.aberto ? '' : ' fechado') + '" data-c="' + ci + '" data-n="' + ni + '"><span>' + esc(n.titulo) + '</span><small>'
          + esc(n.aberto ? (n.etapa || 'Aberto') : (n.status === 'won' ? 'Ganho' : n.status === 'lost' ? 'Perdido' : (n.etapa || n.status || ''))) + '</small></button>';
      }).join('') : '<p class="rn-ajuda">Sem negócio no CRM para este contato.</p>';
      return '<div><div class="rn-contato-nome">' + esc(c.nome) + '</div><div class="rn-contato-info">' + esc([c.email, c.telefone].filter(Boolean).join(' · ')) + '</div>' + neg + '</div>';
    }).join('');
    res.hidden = false;
    // um só negócio aberto entre todos os achados: já escolhe
    var abertos = [];
    achados.forEach(function (c) { c.negocios.forEach(function (n) { if (n.aberto) abertos.push({ c: c, n: n }); }); });
    if (abertos.length === 1) escolher(abertos[0].c, abertos[0].n);
  }
  function buscar(params) {
    var qs = Object.keys(params).filter(function (k) { return params[k]; }).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    if (!qs) return;
    var res = el('rnResultados'); res.hidden = false; res.innerHTML = '<p class="rn-ajuda">Buscando no CRM…</p>';
    api('/api/reunioes/crm/negocios?' + qs).then(function (r) {
      if (r.negocio_direto) { el('rnLead').value = r.negocio_direto; el('rnContato').value = ''; res.hidden = true; escolher(null, { id: r.negocio_direto, titulo: 'informado pelo link' }); return; }
      desenharAchados(r);
    }).catch(function (e) { res.innerHTML = '<p class="rn-msg erro">' + esc(e.message) + '</p>'; });
  }
  el('rnBuscar').addEventListener('click', function () { var q = el('rnBusca').value.trim(); if (q) buscar({ q: q }); });
  el('rnBusca').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); el('rnBuscar').click(); } });
  el('rnResultados').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-c]'); if (!b) return;
    var c = achados[Number(b.getAttribute('data-c'))]; if (!c) return;
    escolher(c, c.negocios[Number(b.getAttribute('data-n'))]);
  });
  el('rnEscolhido').addEventListener('click', function (ev) {
    if (ev.target.id !== 'rnTrocarNegocio') return;
    escolher(null, null);
    if (achados.length) el('rnResultados').hidden = false;
    el('rnBusca').focus();
  });
  // atalho "Gravar reunião (ERP)" do card do CRM: chega com e-mail, telefone e nome do contato
  (function () {
    var p = new URLSearchParams(location.search);
    var dados = { email: p.get('email') || '', telefone: p.get('telefone') || '', nome: p.get('nome') || '' };
    Object.keys(dados).forEach(function (k) { if (/^\{\{.*\}\}$/.test(dados[k])) dados[k] = ''; }); // marcador vazio do CRM
    if (!dados.email && soDigitos(dados.telefone).length < 8 && dados.nome.length < 3) return;
    el('rnBusca').value = dados.nome || dados.email || dados.telefone;
    buscar(dados);
  })();

  /* ---------- envio ---------- */
  var enviado = false;
  function enviar() {
    if (!pronto()) return;
    if (modo === 'agendar') { agendar(); return; }
    var fd = new FormData();
    fd.append('crm_lead', el('rnLead').value.trim());
    fd.append('crm_contato_id', el('rnContato').value.trim());
    fd.append('cliente', el('rnCliente').value.trim());
    fd.append('titulo', el('rnTitulo').value.trim());
    fd.append('data', el('rnData').value);
    fd.append('participantes', el('rnParticipantes').value.trim());
    fd.append('modalidade', el('rnModalidade').value);
    if (modo === 'notas') {
      fd.append('anotacoes', el('rnNotas').value.trim());
    } else {
      fd.append('consentimento', 'sim');
      fd.append('consentimento_como', 'texto lido em voz alta no início da reunião');
      if (modo === 'arquivo') { var f = el('rnArquivo').files[0]; fd.append('audio', f, f.name); }
      else { fd.append('audio', gravacao.blob, 'reuniao.' + (gravacao.mime.indexOf('mp4') >= 0 ? 'm4a' : gravacao.mime.indexOf('ogg') >= 0 ? 'ogg' : 'webm')); fd.append('duracao_seg', String(gravacao.segundos)); }
    }
    var xhr = new XMLHttpRequest();
    var barra = el('rnBarra'); barra.hidden = false; barra.firstElementChild.style.width = '0%';
    el('rnEnviar').disabled = true; msg('Enviando…');
    xhr.open('POST', '/api/reunioes');
    // XMLHttpRequest (para mostrar o progresso) não passa pelo fetch do api-auth.js: o token vai aqui
    var tk = null;
    try { var ss = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); tk = ss && ss.accessToken; } catch (e) { tk = null; }
    if (tk) xhr.setRequestHeader('Authorization', 'Bearer ' + tk);
    xhr.upload.onprogress = function (ev) { if (ev.lengthComputable) barra.firstElementChild.style.width = Math.round(ev.loaded / ev.total * 100) + '%'; };
    xhr.onload = function () {
      var j = {}; try { j = JSON.parse(xhr.responseText || '{}'); } catch (e) { j = {}; }
      barra.hidden = true;
      if (xhr.status >= 200 && xhr.status < 300 && j.success !== false) {
        enviado = true; gravacao = null; el('rnPrevia').hidden = true; el('rnTempo').textContent = '00:00'; el('rnIniciar').textContent = 'Iniciar gravação';
        el('rnNotas').value = ''; el('rnArquivo').value = ''; el('rnConsent').checked = false;
        msg('Recebido. A ata fica pronta em alguns minutos (até meia hora numa reunião longa) e você recebe um aviso por e-mail.', 'ok');
        carregar(); if (j.data && j.data.id) abrir(j.data.id);
      } else { msg(j.error || ('Falha ao enviar (erro ' + xhr.status + '). A gravação continua aqui; tente de novo.'), 'erro'); }
      atualizarEnviar();
    };
    xhr.onerror = function () { barra.hidden = true; msg('Sem conexão. A gravação continua aqui; tente enviar de novo.', 'erro'); atualizarEnviar(); };
    xhr.send(fd);
  }
  el('rnEnviar').addEventListener('click', enviar);

  /* ---------- lista ---------- */
  function horaSP(iso) { try { return new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }
  function acoesLinha(r) {
    if (r.status === 'agendada') {
      return (r.meet_url ? '<a class="btn btn-primary btn-sm" href="' + esc(r.meet_url) + '" target="_blank" rel="noopener noreferrer">Entrar no Meet</a> ' : '')
        + '<button type="button" class="btn btn-ghost btn-sm" data-cancelar="' + esc(r.id) + '">Cancelar</button>';
    }
    if (r.status === 'cancelada') return '';
    return '<button type="button" class="btn btn-ghost btn-sm" data-abrir="' + esc(r.id) + '">Abrir</button>';
  }
  function carregar() {
    return api('/api/reunioes').then(function (lista) {
      if (!lista.length) { el('rnLista').innerHTML = '<p class="rn-vazio">Nenhuma reunião registrada ainda.</p>'; return; }
      el('rnLista').innerHTML = '<div class="rn-tabela"><table><thead><tr><th>Data</th><th>Assunto</th><th>Cliente</th><th>Situação</th><th></th></tr></thead><tbody>'
        + lista.map(function (r) {
          return '<tr><td>' + esc(dataBr(r.data)) + (r.status === 'agendada' && r.agendada_para ? ' ' + esc(horaSP(r.agendada_para)) : '') + '</td><td>' + esc(r.titulo) + '</td><td>' + esc(r.cliente || '—') + '</td><td><span class="rn-pill ' + esc(r.status) + '">' + esc(STATUS[r.status] || r.status) + '</span></td>'
            + '<td>' + acoesLinha(r) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }).catch(function (e) { el('rnLista').innerHTML = '<p class="rn-msg erro">' + esc(e.message) + '</p>'; });
  }
  el('rnLista').addEventListener('click', function (ev) {
    var c = ev.target.closest('[data-cancelar]');
    if (c) {
      if (!window.confirm('Cancelar esta reunião? O Google avisa os convidados por e-mail.')) return;
      c.disabled = true;
      api('/api/reunioes/' + encodeURIComponent(c.getAttribute('data-cancelar')) + '/cancelar-agendamento', 'POST')
        .then(function () { msg('Reunião cancelada e convidados avisados.', 'ok'); carregar(); })
        .catch(function (e) { msg(e.message, 'erro'); c.disabled = false; });
      return;
    }
    var b = ev.target.closest('[data-abrir]'); if (b) abrir(b.getAttribute('data-abrir'));
  });
  el('rnAtualizar').addEventListener('click', carregar);

  /* ---------- detalhe e revisão da ata ---------- */
  var atual = null;
  function linhas(arr) { return (arr || []).join('\n'); }
  function deLinhas(t) { return String(t || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); }
  function linhaAcao(a) {
    a = a || { descricao: '', lado: 'renostter', responsavel: '', prazo: '' };
    return '<div class="rn-acao" data-acao>'
      + '<input class="form-input rn-acao-desc" data-c="descricao" maxlength="255" placeholder="O que fazer" value="' + esc(a.descricao) + '" aria-label="Ação"' + (a.crm_tarefa_id ? ' data-crm="' + esc(a.crm_tarefa_id) + '"' : '') + ' />'
      + '<select class="form-input" data-c="lado" aria-label="De quem"><option value="renostter"' + (a.lado !== 'cliente' ? ' selected' : '') + '>Renostter</option><option value="cliente"' + (a.lado === 'cliente' ? ' selected' : '') + '>Cliente</option></select>'
      + '<input class="form-input" data-c="responsavel" maxlength="120" placeholder="Responsável" value="' + esc(a.responsavel || '') + '" aria-label="Responsável" />'
      + '<input class="form-input" data-c="prazo" type="date" value="' + esc(a.prazo || '') + '" aria-label="Prazo" />'
      + '<button type="button" class="btn btn-ghost btn-sm" data-tirar aria-label="Remover ação">×</button></div>';
  }
  function lerAta() {
    var base = (atual && atual.ata) || {};
    return {
      resumo: el('rnAResumo').value.trim(),
      participantes: base.participantes || [],
      decisoes: deLinhas(el('rnADecisoes').value),
      acoes: Array.prototype.map.call(document.querySelectorAll('#rnAAcoes [data-acao]'), function (row) {
        var g = function (c) { return row.querySelector('[data-c="' + c + '"]').value.trim(); };
        var o = { descricao: g('descricao'), lado: g('lado'), responsavel: g('responsavel') || null, prazo: g('prazo') || null };
        var crm = row.querySelector('[data-c="descricao"]').getAttribute('data-crm'); if (crm) o.crm_tarefa_id = crm;
        return o;
      }).filter(function (a) { return a.descricao; }),
      proximos_passos: deLinhas(el('rnAPassos').value),
      objecoes: deLinhas(el('rnAObjecoes').value),
      pedido_proposta: { pedido: el('rnAProposta').checked, itens: deLinhas(el('rnAPropItens').value), observacoes: el('rnAPropObs').value.trim() || null },
      levantamento: base.levantamento || { equipamentos: [], local: null, prazos: null },
    };
  }
  function desenhar(r) {
    atual = r;
    var box = el('rnDetalhe'); box.hidden = false;
    var cab = '<div class="rn-cab"><span class="rn-pill ' + esc(r.status) + '">' + esc(STATUS[r.status] || r.status) + '</span><b>' + esc(r.titulo) + '</b>'
      + (r.cliente ? '<span>' + esc(r.cliente) + '</span>' : '') + '<span>' + esc(dataBr(r.data)) + '</span><span>' + (r.com_gravacao ? 'Gravada' + (r.duracao_seg ? ' (' + mmss(r.duracao_seg) + ')' : '') : 'Anotações') + '</span>'
      + (r.responsavel ? '<span>Responsável: ' + esc(r.responsavel) + '</span>' : '')
      + (r.crm_link ? '<a href="' + esc(r.crm_link) + '" target="_blank" rel="noopener">Negócio no CRM</a>' : '<span>Sem negócio do CRM</span>') + '</div>';
    var corpo = '';
    if (r.erro) corpo += '<p class="rn-msg erro">' + esc(r.erro) + '</p>';
    if (r.status === 'recebida' || r.status === 'transcrita') corpo += '<p class="rn-vazio">' + (r.status === 'recebida' ? 'Transcrevendo o áudio no servidor…' : 'A IA está escrevendo a ata…') + ' A página atualiza sozinha.</p>';
    var a = r.ata;
    var editavel = r.status === 'aguardando_revisao';
    if (a) {
      var dis = editavel ? '' : ' disabled';
      corpo += '<div class="rn-ata">'
        + (a.participantes && a.participantes.length ? '<div class="rn-ajuda">Participantes: ' + esc(a.participantes.map(function (p) { return p.nome + (p.empresa ? ' (' + p.empresa + ')' : ''); }).join(', ')) + '</div>' : '')
        + '<label class="rn-campo"><span>Resumo</span><textarea class="form-input" id="rnAResumo" rows="4"' + dis + '>' + esc(a.resumo) + '</textarea></label>'
        + '<label class="rn-campo"><span>Decisões (uma por linha)</span><textarea class="form-input" id="rnADecisoes"' + dis + '>' + esc(linhas(a.decisoes)) + '</textarea></label>'
        + '<div class="rn-campo"><span>Plano de ações</span><div class="rn-acoes" id="rnAAcoes">' + (a.acoes || []).map(linhaAcao).join('') + '</div>'
        + (editavel ? '<div><button type="button" class="btn btn-ghost btn-sm" id="rnAMais">Adicionar ação</button></div>' : '')
        + '<small class="rn-ajuda">Cada ação da Renostter vira uma tarefa no negócio do CRM quando você aprovar.</small></div>'
        + '<label class="rn-campo"><span>Próximos passos (um por linha)</span><textarea class="form-input" id="rnAPassos"' + dis + '>' + esc(linhas(a.proximos_passos)) + '</textarea></label>'
        + '<label class="rn-campo"><span>Objeções do cliente (uma por linha)</span><textarea class="form-input" id="rnAObjecoes"' + dis + '>' + esc(linhas(a.objecoes)) + '</textarea></label>'
        + '<label class="rn-campo" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="rnAProposta"' + (a.pedido_proposta && a.pedido_proposta.pedido ? ' checked' : '') + dis + ' /> O cliente pediu proposta</label>'
        + '<label class="rn-campo"><span>Itens da proposta (um por linha)</span><textarea class="form-input" id="rnAPropItens"' + dis + '>' + esc(linhas(a.pedido_proposta && a.pedido_proposta.itens)) + '</textarea></label>'
        + '<label class="rn-campo"><span>Observações da proposta</span><textarea class="form-input" id="rnAPropObs"' + dis + '>' + esc((a.pedido_proposta && a.pedido_proposta.observacoes) || '') + '</textarea></label>'
        + (a.levantamento && a.levantamento.equipamentos && a.levantamento.equipamentos.length ? '<div class="rn-ajuda">Levantamento: ' + esc(a.levantamento.equipamentos.map(function (e) { return (e.quantidade ? e.quantidade + '× ' : '') + e.tipo; }).join('; ')) + (a.levantamento.local ? ' · ' + esc(a.levantamento.local) : '') + '</div>' : '')
        + '</div>';
      if (!editavel) setTimeout(function () { document.querySelectorAll('#rnAAcoes input, #rnAAcoes select, #rnAAcoes button').forEach(function (x) { x.disabled = true; }); });
    }
    // fase 3: proposta em rascunho no CRM e e-mail de resumo ao cliente
    if (r.proposta_crm) {
      corpo += r.proposta_crm.erro ? '<p class="rn-msg erro">A proposta em rascunho não foi criada no CRM: ' + esc(r.proposta_crm.erro) + '</p>'
        : '<p class="rn-ajuda" style="margin-top:12px">' + esc(r.proposta_crm.nota || 'Proposta em rascunho criada no negócio do CRM, com os itens da reunião e sem preço. Escolha o modelo e preencha os preços no CRM.')
          + (r.proposta_crm.link ? ' <a href="' + esc(r.proposta_crm.link) + '" target="_blank" rel="noopener">Abrir o negócio</a>' : '') + '</p>';
    }
    if (r.email) {
      var env = !!r.email.enviado_em;
      corpo += '<div class="rn-ata" style="margin-top:16px"><h3 class="rn-ajuda" style="margin:0;font-weight:700;text-transform:uppercase;letter-spacing:.04em">E-mail de resumo ao cliente</h3>'
        + (env ? '<p class="rn-msg ok">Enviado em ' + esc(new Date(r.email.enviado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })) + ' para ' + esc(r.email.enviado_para) + (r.email.enviado_por ? ' por ' + esc(r.email.enviado_por) : '') + '.</p>'
          : '<p class="rn-ajuda" style="margin:0">Rascunho montado com a ata aprovada. Revise, ajuste o texto e envie. Nada sai sem você clicar em Enviar.</p>')
        + '<label class="rn-campo"><span>Para (separe vários por vírgula)</span><input class="form-input" id="rnEPara" type="text" inputmode="email" autocomplete="off" value="' + esc(r.email.para || '') + '"' + (env ? ' disabled' : '') + ' /></label>'
        + '<label class="rn-campo"><span>Assunto</span><input class="form-input" id="rnEAssunto" maxlength="180" value="' + esc(r.email.assunto || '') + '"' + (env ? ' disabled' : '') + ' /></label>'
        + '<label class="rn-campo"><span>Texto</span><textarea class="form-input" id="rnECorpo" rows="14"' + (env ? ' disabled' : '') + '>' + esc(r.email.corpo || '') + '</textarea></label>'
        + (env ? '' : '<div class="rn-botoes"><button type="button" class="btn btn-primary" id="rnEEnviar">Enviar e-mail ao cliente</button><span class="rn-msg" id="rnEMsg" role="status"></span></div>')
        + '</div>';
    }
    if (r.transcricao || r.anotacoes) corpo += '<details class="rn-transc"><summary>' + (r.transcricao ? 'Transcrição' : 'Anotações') + '</summary><pre>' + esc(r.transcricao || r.anotacoes) + '</pre></details>';
    corpo += '<div class="rn-botoes" style="margin-top:14px">'
      + (editavel ? '<button type="button" class="btn btn-primary" id="rnAprovar">Aprovar e enviar ao CRM</button><button type="button" class="btn btn-ghost" id="rnSalvar">Salvar correções</button>' : '')
      + (r.status === 'erro' ? '<button type="button" class="btn btn-primary" id="rnReprocessar">Tentar de novo</button>' : '')
      + '<button type="button" class="btn btn-ghost" id="rnFechar">Fechar</button>'
      + '<button type="button" class="btn btn-ghost" id="rnApagar" style="margin-left:auto;color:var(--danger)">Apagar reunião</button>'
      + '<span class="rn-msg" id="rnDMsg" role="status"></span></div>';
    box.innerHTML = '<h2 class="rn-titulo"><span>Ata da reunião</span></h2>' + cab + '<div style="margin-top:14px">' + corpo + '</div>';
    if (r.status === 'recebida' || r.status === 'transcrita' || r.status === 'aprovada') agendarRecarga(r.id); else pararRecarga();
  }
  var recarga = null;
  function agendarRecarga(id) { pararRecarga(); recarga = setTimeout(function () { abrir(id, true); }, 15000); }
  function pararRecarga() { if (recarga) clearTimeout(recarga); recarga = null; }
  function dmsg(t, tipo) { var m = el('rnDMsg'); if (m) { m.textContent = t || ''; m.className = 'rn-msg' + (tipo ? ' ' + tipo : ''); } }
  function abrir(id, silencioso) {
    return api('/api/reunioes/' + encodeURIComponent(id)).then(function (r) {
      desenhar(r);
      if (!silencioso) el('rnDetalhe').scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (silencioso && r.status !== 'recebida' && r.status !== 'transcrita' && r.status !== 'aprovada') carregar();
    }).catch(function (e) { if (!silencioso) alertar(e.message); });
  }
  function alertar(t) { var box = el('rnDetalhe'); box.hidden = false; box.innerHTML = '<p class="rn-msg erro">' + esc(t) + '</p>'; }

  el('rnDetalhe').addEventListener('click', function (ev) {
    var t = ev.target;
    if (t.closest('[data-tirar]')) { t.closest('[data-acao]').remove(); return; }
    if (t.id === 'rnAMais') { el('rnAAcoes').insertAdjacentHTML('beforeend', linhaAcao(null)); return; }
    if (t.id === 'rnFechar') { pararRecarga(); el('rnDetalhe').hidden = true; atual = null; return; }
    if (!atual) return;
    if (t.id === 'rnSalvar') {
      t.disabled = true; dmsg('Salvando…');
      api('/api/reunioes/' + encodeURIComponent(atual.id) + '/ata', 'PUT', { ata: lerAta() }).then(function (r) { desenhar(r); dmsg('Correções salvas.', 'ok'); })
        .catch(function (e) { t.disabled = false; dmsg(e.message, 'erro'); });
    } else if (t.id === 'rnAprovar') {
      var ata = lerAta();
      if (!ata.resumo) { dmsg('Escreva o resumo antes de aprovar.', 'erro'); return; }
      var n = ata.acoes.filter(function (a) { return a.lado === 'renostter'; }).length;
      if (!window.confirm('Aprovar a ata' + (atual.crm_lead_id && n ? ' e criar ' + n + ' tarefa(s) no negócio do CRM' : '') + '?')) return;
      t.disabled = true; dmsg('Aprovando…');
      api('/api/reunioes/' + encodeURIComponent(atual.id) + '/aprovar', 'POST', { ata: ata }).then(function (r) { desenhar(r); carregar(); dmsg(r.status === 'enviada_crm' ? 'Ata aprovada.' : 'Ata aprovada; as tarefas vão para o CRM em instantes.', 'ok'); })
        .catch(function (e) { t.disabled = false; dmsg(e.message, 'erro'); });
    } else if (t.id === 'rnEEnviar') {
      var para = el('rnEPara').value.trim(), assunto = el('rnEAssunto').value.trim(), texto = el('rnECorpo').value.trim();
      var em = el('rnEMsg');
      if (!para) { em.textContent = 'Informe o e-mail do cliente.'; em.className = 'rn-msg erro'; el('rnEPara').focus(); return; }
      if (!window.confirm('Enviar o resumo para ' + para + '?')) return;
      t.disabled = true; em.textContent = 'Enviando…'; em.className = 'rn-msg';
      api('/api/reunioes/' + encodeURIComponent(atual.id) + '/email', 'POST', { para: para, assunto: assunto, corpo: texto })
        .then(function (res) { return abrir(atual.id, true).then(function () { dmsg('E-mail enviado para ' + res.para + '; ' + res.registro + '.', 'ok'); }); })
        .catch(function (e) { t.disabled = false; em.textContent = e.message; em.className = 'rn-msg erro'; });
    } else if (t.id === 'rnReprocessar') {
      t.disabled = true;
      api('/api/reunioes/' + encodeURIComponent(atual.id) + '/reprocessar', 'POST').then(function (r) { desenhar(r); carregar(); }).catch(function (e) { t.disabled = false; dmsg(e.message, 'erro'); });
    } else if (t.id === 'rnApagar') {
      if (!window.confirm('Apagar esta reunião? A transcrição e a ata somem do ERP e não dá para desfazer. As tarefas já criadas no CRM continuam lá.')) return;
      api('/api/reunioes/' + encodeURIComponent(atual.id), 'DELETE').then(function () { pararRecarga(); el('rnDetalhe').hidden = true; atual = null; carregar(); })
        .catch(function (e) { dmsg(e.message, 'erro'); });
    }
  });

  carregar();
  var pedido = new URLSearchParams(location.search).get('id');
  if (pedido) abrir(pedido);
})();
