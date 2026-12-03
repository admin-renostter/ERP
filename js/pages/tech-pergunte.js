/* Fase 6 - "Pergunte ao ERP" no app do técnico (tech/pergunte.html, celular).
 * O servidor só devolve os dados do próprio técnico (chamados, agenda, visitas, certificações).
 * Mesmo fluxo da tela da gestão: a tabela vem na hora; o resumo da IA chega numa 2ª chamada e pode falhar sem esconder os dados.
 * Resultado em cartões (uma linha = um cartão) para caber no celular. Sem atributos on*="" (CSP). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var sessao = null;
  try { sessao = JSON.parse(sessionStorage.getItem('rcrm_session') || 'null'); } catch (e) { sessao = null; }
  if (!sessao || !sessao.accessToken) { location.href = '../index.html'; return; }
  if (sessao.role !== 'tech' && sessao.role !== 'tecnico') { location.href = '../admin/pergunte.html'; return; }

  var form = $('tpForm'), campo = $('tpPergunta'), botao = $('tpEnviar'), saida = $('tpResultado');
  var ocupado = false, vez = 0;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function quando(d) { var x = new Date(d); return isNaN(x) ? '' : x.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }); }
  var ROTULOS = {
    concluidos: 'Concluídos', periodo: 'Período', horas_registradas: 'Horas registradas', horas_agendadas: 'Horas agendadas',
    chamados_sem_horario: 'Sem horário marcado', compromissos: 'Compromissos', vencendo_30_dias: 'Vencendo em 30 dias',
    certificacoes: 'Certificações', em_aberto: 'Em aberto', reaberturas: 'Reaberturas', atendimentos: 'Atendimentos',
    sem_tecnico: 'Sem técnico', tecnicos: 'Técnicos', produtos: 'Produtos', visitas: 'Visitas',
  };
  function rotulo(k) { if (ROTULOS[k]) return ROTULOS[k]; var t = String(k).replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); }
  function api(url, metodo, corpo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; e.status = r.status; throw e; }
          return j.data;
        });
      });
  }
  function mensagemErro(e) {
    if (!navigator.onLine) return 'Sem internet agora. Tente de novo quando a conexão voltar.';
    if (e.code === 'IA_DESLIGADA' || e.code === 'IA_INDISPONIVEL') return 'A IA está fora do ar agora. Use uma pergunta rápida (⚡), que não depende dela.';
    if (e.code === 'IA_DEMOROU' || e.status === 504) return 'A IA demorou demais. Use uma pergunta rápida (⚡), que responde na hora.';
    return e.message || 'Não foi possível responder agora.';
  }
  function atalhoAttr(a) { return a && a.consulta ? ' data-atalho="' + esc(JSON.stringify(a)) + '"' : ''; }
  function chip(s) {
    var at = s.consulta ? { consulta: s.consulta, parametros: s.parametros || {} } : null;
    return '<button type="button" class="tp-chip" data-pq="' + esc(s.texto) + '"' + atalhoAttr(at) + '>' + (at ? '<span class="tp-raio" aria-hidden="true">⚡</span>' : '') + esc(s.texto) + '</button>';
  }

  /* ---------- início: perguntas rápidas, histórico e avisos ---------- */

  function carregarInicio() {
    return api('/api/ia/perguntar').then(function (d) {
      $('tpSugestoes').innerHTML = (d.sugestoes || []).map(chip).join('');
      var h = d.historico || [];
      $('tpHistBox').hidden = !h.length;
      $('tpHistorico').innerHTML = h.map(function (x) {
        return '<li><button type="button" data-pq="' + esc(x.pergunta) + '"' + atalhoAttr(x.atalho) + '>' + (x.atalho ? '⚡ ' : '') + esc(x.pergunta)
          + '<span>' + esc(quando(x.em)) + (x.respondida === false ? ' · sem resposta' : '') + '</span></button></li>';
      }).join('');
      $('tpOff').hidden = true;
    }).catch(function () {
      if (!navigator.onLine) $('tpOff').hidden = false;
      $('tpSugestoes').innerHTML = [{ texto: 'O que eu tenho para hoje?' }, { texto: 'Quais chamados meus estão abertos?' }].map(chip).join('');
    });
  }
  function carregarAvisos() {
    return api('/api/problemas/meus').then(function (d) {
      var itens = d.itens || [];
      $('tpAvisosBox').hidden = !itens.length;
      $('tpAvisos').innerHTML = itens.map(function (p) {
        return '<div class="tp-aviso ' + esc(p.gravidade) + '"><span class="tp-tag">' + esc(p.gravidade_rotulo) + ' · ' + esc(p.area) + '</span>'
          + '<b>' + esc(p.titulo) + '</b>' + (p.detalhe ? '<span class="tp-sub">' + esc(p.detalhe) + '</span>' : '')
          + (p.link ? '<a href="' + esc(p.link) + '">Abrir →</a>' : '') + '</div>';
      }).join('');
    }).catch(function () { $('tpAvisosBox').hidden = true; });
  }

  /* ---------- resposta em cartões ---------- */

  function cartoes(r) {
    var h = '';
    var tot = r.totais || {};
    var ks = Object.keys(tot);
    if (ks.length) h += '<div class="tp-totais">' + ks.map(function (k) { return '<span class="tp-total">' + esc(rotulo(k)) + ': <b>' + esc(tot[k]) + '</b></span>'; }).join('') + '</div>';
    if (!r.linhas || !r.linhas.length) return h + '<p class="tp-nota">Nada encontrado.</p>';
    h += '<div style="display:grid;gap:10px">' + r.linhas.map(function (l, i) {
      var cab = esc(l[0]);
      if (r.links && r.links[i]) cab = '<a href="' + esc(r.links[i]) + '">' + cab + ' →</a>';
      var resto = '';
      for (var j = 1; j < l.length; j++) {
        if (l[j] === '—' || l[j] === '' || l[j] == null) continue;
        resto += '<dt>' + esc(r.colunas[j]) + '</dt><dd>' + esc(l[j]) + '</dd>';
      }
      return '<div class="tp-linha"><div class="tp-cab">' + (r.colunas.length > 1 ? '<span class="tp-tag">' + esc(r.colunas[0]) + '</span> ' : '') + cab + '</div>' + (resto ? '<dl>' + resto + '</dl>' : '') + '</div>';
    }).join('') + '</div>';
    return h;
  }

  function mostrar(r, textoPendente) {
    var h = '';
    var origem = r.origem === 'atalho' || r.origem === 'memoria' ? ' · ⚡ resposta rápida' : '';
    if (r.titulo) h += '<div class="tp-entendi">' + esc(r.titulo) + esc(origem) + '</div>';
    if (!r.consulta) {
      h += '<p class="tp-resposta">' + esc(r.resposta) + '</p><p class="tp-nota">Tente uma destas:</p><div class="tp-chips">' + (r.sugestoes || []).map(chip).join('') + '</div>'
        + '<p class="tp-nota">A pergunta ficou registrada para o ERP aprender a responder.</p>';
      saida.innerHTML = h; saida.hidden = false; return;
    }
    h += '<p class="tp-resposta' + (textoPendente ? ' pendente' : '') + '" id="tpTexto">' + (textoPendente ? 'Os dados já estão abaixo. A IA está escrevendo um resumo…' : esc(r.resposta)) + '</p>';
    h += cartoes(r);
    h += '<p class="tp-nota">Os dados vêm direto do sistema. O resumo é da IA e pode errar: na dúvida, vale o que está nos cartões.</p>';
    h += '<div class="tp-feedback" data-fb-pergunta="' + esc(r._pergunta || '') + '" data-fb-consulta="' + esc(r.consulta) + '"><span>Ajudou?</span>'
      + '<button type="button" class="btn btn-ghost btn-sm" data-fb="1">Ajudou</button><button type="button" class="btn btn-ghost btn-sm" data-fb="0">Não era isso</button></div>';
    saida.innerHTML = h; saida.hidden = false;
  }

  function terminar() { ocupado = false; botao.disabled = false; botao.textContent = 'Perguntar'; }

  function perguntar(texto, atalho) {
    texto = String(texto || '').trim();
    if (ocupado || !texto) return;
    if (!navigator.onLine) { saida.hidden = false; saida.innerHTML = '<div class="tp-erro">Sem internet agora. Tente de novo quando a conexão voltar.</div>'; return; }
    var minha = ++vez;
    ocupado = true; botao.disabled = true; botao.textContent = 'Buscando…';
    saida.hidden = false;
    saida.innerHTML = '<p class="tp-nota">' + (atalho ? 'Buscando os dados…' : 'Entendendo a pergunta e buscando os dados…') + '</p>';
    // no celular a pergunta rápida fica abaixo da resposta: leva a tela até ela
    try { saida.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); } catch (e) { /* navegador antigo */ }
    var corpo = { pergunta: texto, comTexto: false };
    if (atalho) { corpo.consulta = atalho.consulta; corpo.parametros = atalho.parametros || {}; }
    api('/api/ia/perguntar', 'POST', corpo).then(function (r) {
      if (minha !== vez) return;
      r._pergunta = texto;
      mostrar(r, !!r.consulta);
      terminar();
      carregarInicio();
      if (!r.consulta) return;
      return api('/api/ia/perguntar', 'POST', { pergunta: texto, consulta: r.atalho.consulta, parametros: r.atalho.parametros, comTexto: true, soTexto: true })
        .then(function (r2) {
          if (minha !== vez) return;
          var p = $('tpTexto'); if (!p) return;
          p.classList.remove('pendente');
          p.textContent = r2.texto_falhou ? 'A IA não conseguiu resumir agora. Os cartões abaixo já respondem.' : r2.resposta;
        })
        .catch(function () {
          if (minha !== vez) return;
          var p = $('tpTexto'); if (p) { p.classList.remove('pendente'); p.textContent = 'A IA não conseguiu resumir agora. Os cartões abaixo já respondem.'; }
        });
    }).catch(function (e) {
      if (minha !== vez) return;
      saida.innerHTML = '<div class="tp-erro">' + esc(mensagemErro(e)) + '</div>';
      terminar();
    });
  }

  saida.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-fb]');
    if (!b) return;
    var box = b.closest('.tp-feedback');
    var util = b.getAttribute('data-fb') === '1';
    box.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
    api('/api/ia/perguntar/feedback', 'POST', { pergunta: box.getAttribute('data-fb-pergunta'), consulta: box.getAttribute('data-fb-consulta'), util: util })
      .then(function () { box.innerHTML = '<span>' + (util ? 'Obrigado!' : 'Anotado: a gestão vai ver que esta pergunta precisa de uma resposta melhor.') + '</span>'; })
      .catch(function (e) { box.insertAdjacentHTML('beforeend', '<span class="tp-erro">' + esc(e.message) + '</span>'); });
  });
  form.addEventListener('submit', function (ev) { ev.preventDefault(); perguntar(campo.value, null); });
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-pq]');
    if (!b) return;
    var at = null;
    try { at = b.getAttribute('data-atalho') ? JSON.parse(b.getAttribute('data-atalho')) : null; } catch (e) { at = null; }
    var texto = b.getAttribute('data-pq');
    // "O que já foi feito no cliente …?": completa o nome antes de perguntar
    if (!at && /…/.test(texto)) { campo.value = texto.replace(/\s*\(digite o nome\)/, '').replace('…?', '').replace('…', ''); campo.focus(); return; }
    campo.value = texto;
    perguntar(texto, at);
  });
  window.addEventListener('online', function () { $('tpOff').hidden = true; });
  window.addEventListener('offline', function () { $('tpOff').hidden = false; });

  carregarInicio();
  carregarAvisos();
})();
