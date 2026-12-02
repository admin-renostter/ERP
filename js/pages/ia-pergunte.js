/* IA-4 - "Pergunte ao ERP" (admin/pergunte.html).
 * Perguntas: a tabela vem do sistema na hora; o texto da IA chega depois (2ª chamada) e pode falhar sem esconder a tabela.
 * Atalhos (⚡): sugestões e histórico já trazem a consulta pronta e não esperam a IA.
 * Problemas encontrados (Admin/Super Admin): cartões das verificações automáticas + correção em dois cliques.
 * Sem atributos on*="" (CSP): eventos por addEventListener / delegação. */
(function () {
  'use strict';
  var session = auth.protect(['admin', 'superadmin', 'financeiro']);
  if (!session) return;
  var PAPEL = { superadmin: 'Super Admin', admin: 'Administrador', financeiro: 'Financeiro' };
  var GESTAO = session.role === 'admin' || session.role === 'superadmin';
  var nome = session.name || session.nome || 'Usuário';
  var el = function (id) { return document.getElementById(id); };
  if (el('sidebarUserName')) el('sidebarUserName').textContent = nome;
  if (el('sidebarUserRole')) el('sidebarUserRole').textContent = PAPEL[session.role] || session.role;
  if (el('sidebarAvatar')) el('sidebarAvatar').textContent = String(nome).charAt(0).toUpperCase();
  var ham = el('hamburger');
  if (ham) ham.addEventListener('click', function () { var s = el('sidebar'); if (s) s.classList.toggle('open'); });

  var form = el('pqForm'), campo = el('pqPergunta'), botao = el('pqEnviar'), saida = el('pqResultado');
  var ocupado = false;
  var vez = 0; // descarta respostas de perguntas antigas

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function quando(d) { var x = new Date(d); return isNaN(x) ? '' : x.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
  function rotulo(k) { var t = String(k).replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); }
  function api(url, metodo, corpo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; e.status = r.status; throw e; } return j.data; }); });
  }
  function mensagemErro(e) {
    if (e.code === 'IA_DESLIGADA' || e.code === 'IA_INDISPONIVEL') return 'A IA está fora do ar agora. Use uma pergunta com ⚡ (não depende da IA) ou tente de novo em alguns minutos.';
    if (e.code === 'IA_DEMOROU' || e.status === 504) return 'A IA demorou demais para responder. Use uma pergunta com ⚡ (responde na hora) ou tente de novo.';
    if (e.code === 'IA_LIMITE') return e.message;
    return e.message || 'Não foi possível responder agora.';
  }
  function atalhoAttr(a) { return a && a.consulta ? ' data-atalho="' + esc(JSON.stringify(a)) + '"' : ''; }

  /* ---------- perguntas ---------- */

  function chips(lista) {
    el('pqSugestoes').innerHTML = (lista || []).map(function (s) {
      if (typeof s === 'string') s = { texto: s };
      var at = s.consulta ? { consulta: s.consulta, parametros: s.parametros || {} } : null;
      return '<button type="button" class="pq-chip" data-pq="' + esc(s.texto) + '"' + atalhoAttr(at) + '>' + (at ? '<span class="raio" aria-hidden="true">⚡</span>' : '') + esc(s.texto) + '</button>';
    }).join('');
  }
  function historico(lista) {
    if (!lista || !lista.length) return;
    el('pqHistorico').innerHTML = lista.map(function (h) {
      return '<li><button type="button" data-pq="' + esc(h.pergunta) + '"' + atalhoAttr(h.atalho) + '>' + (h.atalho ? '⚡ ' : '') + esc(h.pergunta) + '</button>'
        + '<span>' + esc(quando(h.em)) + (h.respondida === false ? ' · sem resposta' : '') + '</span></li>';
    }).join('');
  }
  function semResposta(lista) {
    var box = el('pqSemResposta');
    if (!box || !lista || !lista.length) return;
    el('pqSemRespostaLista').innerHTML = lista.map(function (s) { return '<li>' + esc(s.pergunta) + '<span>' + s.vezes + ' vez(es)' + (s.nao_ajudou ? ' · ' + s.nao_ajudou + ' "não era isso"' : '') + '</span></li>'; }).join('');
    box.hidden = false;
  }
  function carregarInicio() {
    return api('/api/ia/perguntar').then(function (d) { chips(d.sugestoes); historico(d.historico); semResposta(d.sem_resposta); })
      .catch(function () { chips(['Quais contratos vencem nos próximos 30 dias?', 'Qual é o MRR por tipo de contrato?']); });
  }

  function tabela(r) {
    var h = '';
    var tot = r.totais || {};
    var ks = Object.keys(tot);
    if (ks.length) h += '<div class="pq-totais">' + ks.map(function (k) { return '<span class="pq-total">' + esc(rotulo(k)) + ': <b>' + esc(tot[k]) + '</b></span>'; }).join('') + '</div>';
    if (r.linhas && r.linhas.length) {
      h += '<div class="pq-tabela"><table><thead><tr>' + r.colunas.map(function (c) { return '<th scope="col">' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>'
        + r.linhas.map(function (l, i) {
          return '<tr>' + l.map(function (v, j) {
            var cel = esc(v);
            if (j === 0 && r.links && r.links[i]) cel = '<a href="' + esc(r.links[i]) + '">' + cel + '</a>';
            return '<td>' + cel + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>';
    } else {
      h += '<div class="pq-nota">Nenhuma linha encontrada.</div>';
    }
    return h;
  }

  function mostrar(r, textoPendente) {
    var h = '';
    var origem = r.origem === 'atalho' ? ' · ⚡ atalho, sem IA' : r.origem === 'memoria' ? ' · ⚡ pergunta já respondida antes' : '';
    if (r.entendi || r.titulo) h += '<div class="pq-entendi">' + (r.entendi ? 'Entendi: ' + esc(r.entendi) + ' · ' : '') + (r.titulo ? 'consulta “' + esc(r.titulo) + '”' : '') + esc(origem) + '</div>';
    if (!r.consulta) {
      h += '<p class="pq-resposta">' + esc(r.resposta) + '</p>';
      h += '<div class="pq-nota">Tente uma destas:</div><div class="pq-chips">' + (r.sugestoes || []).map(function (s) {
        if (typeof s === 'string') s = { texto: s };
        var at = s.consulta ? { consulta: s.consulta, parametros: s.parametros || {} } : null;
        return '<button type="button" class="pq-chip" data-pq="' + esc(s.texto) + '"' + atalhoAttr(at) + '>' + (at ? '<span class="raio" aria-hidden="true">⚡</span>' : '') + esc(s.texto) + '</button>';
      }).join('') + '</div>';
      h += '<p class="pq-nota">Esta pergunta ficou registrada para o ERP aprender a responder.</p>';
      saida.innerHTML = h; saida.hidden = false; return;
    }
    h += '<p class="pq-resposta' + (textoPendente ? ' pendente' : '') + '" id="pqTexto">' + (textoPendente ? 'Os dados já estão abaixo. A IA está escrevendo um resumo…' : esc(r.resposta)) + '</p>';
    h += tabela(r);
    h += '<p class="pq-nota">Os números e a tabela vêm direto do sistema. O resumo é da IA e pode errar: na dúvida, vale a tabela.</p>';
    h += '<div class="pq-feedback" data-fb-pergunta="' + esc(r._pergunta || '') + '" data-fb-consulta="' + esc(r.consulta) + '"><span>Esta resposta ajudou?</span>'
      + '<button type="button" class="btn btn-ghost btn-sm" data-fb="1">Ajudou</button><button type="button" class="btn btn-ghost btn-sm" data-fb="0">Não era isso</button></div>';
    saida.innerHTML = h; saida.hidden = false;
  }

  function terminar() { ocupado = false; botao.disabled = false; botao.textContent = 'Perguntar'; }

  function perguntar(texto, atalho) {
    texto = String(texto || '').trim();
    if (ocupado || !texto) return;
    var minha = ++vez;
    ocupado = true; botao.disabled = true; botao.textContent = 'Consultando…';
    saida.hidden = false;
    saida.innerHTML = '<div class="pq-nota">' + (atalho ? 'Buscando os dados…' : 'Entendendo a pergunta e buscando os dados…') + '</div>';
    var corpo = { pergunta: texto, comTexto: false };
    if (atalho) { corpo.consulta = atalho.consulta; corpo.parametros = atalho.parametros || {}; }
    // 1ª chamada: a tabela sai sem esperar o texto da IA
    api('/api/ia/perguntar', 'POST', corpo)
      .then(function (r) {
        if (minha !== vez) return;
        r._pergunta = texto;
        mostrar(r, !!r.consulta);
        terminar();
        carregarInicio();
        if (!r.consulta) return;
        // 2ª chamada: o resumo da IA (se falhar, a tabela continua)
        return api('/api/ia/perguntar', 'POST', { pergunta: texto, consulta: r.atalho.consulta, parametros: r.atalho.parametros, comTexto: true, soTexto: true })
          .then(function (r2) {
            if (minha !== vez) return;
            var p = el('pqTexto');
            if (!p) return;
            p.classList.remove('pendente');
            p.textContent = r2.texto_falhou ? 'A IA não conseguiu resumir agora. A tabela abaixo já responde à pergunta.' : r2.resposta;
          })
          .catch(function () {
            if (minha !== vez) return;
            var p = el('pqTexto');
            if (p) { p.classList.remove('pendente'); p.textContent = 'A IA não conseguiu resumir agora. A tabela abaixo já responde à pergunta.'; }
          });
      })
      .catch(function (e) {
        if (minha !== vez) return;
        saida.innerHTML = '<div class="pq-erro">' + esc(mensagemErro(e)) + '</div>';
        terminar();
      });
  }

  saida.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-fb]');
    if (!b) return;
    var box = b.closest('.pq-feedback');
    var util = b.getAttribute('data-fb') === '1';
    box.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
    api('/api/ia/perguntar/feedback', 'POST', { pergunta: box.getAttribute('data-fb-pergunta'), consulta: box.getAttribute('data-fb-consulta'), util: util })
      .then(function () { box.innerHTML = '<span>' + (util ? 'Obrigado!' : 'Anotado: esta pergunta entra na lista do que o ERP precisa aprender, e a resposta não será reaproveitada.') + '</span>'; })
      .catch(function (e) { box.insertAdjacentHTML('beforeend', '<span class="pq-erro">' + esc(e.message) + '</span>'); });
  });

  form.addEventListener('submit', function (ev) { ev.preventDefault(); perguntar(campo.value, null); });
  campo.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); perguntar(campo.value, null); } });
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-pq]');
    if (!b) return;
    var at = null;
    try { at = b.getAttribute('data-atalho') ? JSON.parse(b.getAttribute('data-atalho')) : null; } catch (e) { at = null; }
    var texto = b.getAttribute('data-pq');
    if (!at && /…|\.\.\./.test(texto)) { campo.value = texto.replace(/\s*\(digite o nome\)/, '').replace('…', ''); campo.focus(); return; }
    campo.value = texto;
    perguntar(texto, at);
  });

  carregarInicio();

  /* ---------- problemas encontrados (Admin / Super Admin) ---------- */

  if (!GESTAO) { campo.focus(); return; }
  var painel = el('pbPainel'), lista = el('pbLista'), resumo = el('pbResumo'), filtros = el('pbFiltros');
  var dados = null, area = 'Todas';
  painel.hidden = false;

  function cartao(p) {
    var h = '<article class="pb-card ' + esc(p.gravidade) + '" data-pb="' + esc(p.id) + '">'
      + '<div class="pb-topo"><span class="pb-tag ' + esc(p.gravidade) + '">' + esc(p.gravidade_rotulo) + '</span><span class="pb-tag">' + esc(p.area) + '</span>'
      + (p.impacto ? '<span class="pb-valor">' + esc(p.impacto) + '</span>' : '') + '</div>'
      + '<div class="pb-tit">' + esc(p.titulo) + '</div>'
      + '<div class="pb-det">' + esc(p.detalhe || '') + '</div>'
      + (p.explicacao ? '<div class="pb-exp">' + esc(p.explicacao) + '</div>' : '')
      + '<div class="pb-botoes">'
      + (p.acoes || []).map(function (a) { return '<button type="button" class="btn btn-primary btn-sm" data-pb-acao="' + esc(a.id) + '">' + esc(a.rotulo) + '</button>'; }).join('')
      + (p.link ? '<a class="btn btn-ghost btn-sm" href="' + esc(p.link) + '">Abrir registro</a>' : '')
      + (p.explicacao ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-pb-explicar>Explicar com IA</button>')
      + '<button type="button" class="btn btn-ghost btn-sm" data-pb-ignorar>Ignorar 7 dias</button>'
      + '</div><div data-pb-area></div></article>';
    return h;
  }

  function desenhar() {
    if (!dados) return;
    if (!dados.total) {
      resumo.innerHTML = 'Nenhum problema aberto' + (dados.ultima_verificacao ? ' · última verificação ' + esc(quando(dados.ultima_verificacao)) : '') + '.';
      filtros.innerHTML = ''; lista.innerHTML = '<div class="pb-vazio">Tudo certo por aqui.</div>'; return;
    }
    resumo.innerHTML = '<b>' + dados.total + '</b> problema(s) aberto(s) · <b>' + dados.criticos + '</b> crítico(s) · <b>' + esc(dados.valor_em_jogo) + '</b> em jogo'
      + (dados.ultima_verificacao ? ' · última verificação ' + esc(quando(dados.ultima_verificacao)) : '');
    var areas = ['Todas'].concat(Object.keys(dados.por_area));
    filtros.innerHTML = areas.map(function (a) {
      var n = a === 'Todas' ? dados.total : dados.por_area[a];
      return '<button type="button" class="pq-chip" data-pb-filtro="' + esc(a) + '" aria-pressed="' + (a === area) + '">' + esc(a) + ' (' + n + ')</button>';
    }).join('');
    var itens = dados.itens.filter(function (p) { return area === 'Todas' || p.area === area; });
    lista.innerHTML = itens.map(cartao).join('') || '<div class="pb-vazio">Nada nesta área.</div>';
  }

  function carregarProblemas(verificar) {
    if (verificar) { el('pbVerificar').disabled = true; el('pbVerificar').textContent = 'Verificando…'; }
    return api(verificar ? '/api/problemas/verificar' : '/api/problemas', verificar ? 'POST' : 'GET')
      .then(function (d) { dados = d; if (!d.por_area[area]) area = 'Todas'; desenhar(); })
      .catch(function (e) { resumo.innerHTML = '<span class="pq-erro">' + esc(e.message) + '</span>'; })
      .then(function () { el('pbVerificar').disabled = false; el('pbVerificar').textContent = 'Verificar agora'; });
  }

  function carregarMes() {
    var box = el('pbMes'); if (!box) return;
    api('/api/problemas/relatorio').then(function (r) {
      var partes = ['Este mês: <b>' + r.resolvidos_no_mes + '</b> resolvido(s) de <b>' + r.abertos_no_mes + '</b> novo(s)'];
      if (r.tempo_medio_horas != null) partes.push('tempo médio para resolver <b>' + r.tempo_medio_horas + ' h</b>');
      if (r.correcoes.length) partes.push(r.correcoes.map(function (c) { return c.vezes + ' ' + esc(c.rotulo); }).join(', '));
      if (r.recuperado.cobrancas) partes.push('<b>' + esc(r.recuperado.valor) + '</b> recuperado(s) em cobranças reenviadas');
      box.innerHTML = partes.join(' · ');
    }).catch(function () { box.textContent = ''; });
  }

  el('pbVerificar').addEventListener('click', function () { carregarProblemas(true).then(carregarMes); });

  lista.addEventListener('click', function (ev) {
    var card = ev.target.closest('[data-pb]');
    if (!card) return;
    var id = card.getAttribute('data-pb');
    var areaAcao = card.querySelector('[data-pb-area]');
    var b;

    if ((b = ev.target.closest('[data-pb-explicar]'))) {
      b.disabled = true; b.textContent = 'Explicando…';
      api('/api/problemas/' + encodeURIComponent(id) + '/explicar', 'POST', {})
        .then(function (r) {
          var p = dados.itens.find(function (x) { return x.id === id; }); if (p) p.explicacao = r.explicacao;
          var div = document.createElement('div'); div.className = 'pb-exp'; div.textContent = r.explicacao;
          card.insertBefore(div, card.querySelector('.pb-botoes')); b.remove();
        })
        .catch(function (e) { b.disabled = false; b.textContent = 'Explicar com IA'; areaAcao.innerHTML = '<div class="pq-erro">' + esc(mensagemErro(e)) + '</div>'; });
      return;
    }

    if ((b = ev.target.closest('[data-pb-ignorar]'))) {
      // dois cliques: o primeiro pede confirmação no próprio botão
      if (b.getAttribute('data-confirmar') !== '1') { b.setAttribute('data-confirmar', '1'); b.textContent = 'Confirmar: ignorar 7 dias'; b.classList.add('btn-danger'); return; }
      b.disabled = true;
      api('/api/problemas/' + encodeURIComponent(id) + '/ignorar', 'POST', { dias: 7 })
        .then(function () { return carregarProblemas(false); })
        .catch(function (e) { b.disabled = false; areaAcao.innerHTML = '<div class="pq-erro">' + esc(e.message) + '</div>'; });
      return;
    }

    if ((b = ev.target.closest('[data-pb-acao]'))) {
      // 1º clique: mostra o que vai mudar
      var acao = b.getAttribute('data-pb-acao');
      b.disabled = true;
      areaAcao.innerHTML = '<div class="pq-nota">Conferindo…</div>';
      api('/api/problemas/' + encodeURIComponent(id) + '/acoes/' + encodeURIComponent(acao) + '/preparar', 'POST', {})
        .then(function (r) {
          var h = '<div class="pb-prep"><div><b>' + esc(r.rotulo) + ':</b> ' + esc(r.resumo) + '</div>';
          if (r.opcoes && r.opcoes.length) {
            h += '<label>Escolha: <select class="form-select" data-pb-escolha>' + r.opcoes.map(function (o) {
              return '<option value="' + esc(o.id) + '"' + (o.id === r.padrao ? ' selected' : '') + '>' + esc(o.nome) + (o.livre_em ? ' — livre ' + esc(quando(o.livre_em)) : ' — sem horário livre em 5 dias') + '</option>';
            }).join('') + '</select></label>';
          }
          h += '<div class="pb-botoes"><button type="button" class="btn btn-primary btn-sm" data-pb-confirmar="' + esc(acao) + '">Confirmar</button>'
            + '<button type="button" class="btn btn-ghost btn-sm" data-pb-cancelar>Cancelar</button></div></div>';
          areaAcao.innerHTML = h;
        })
        .catch(function (e) { areaAcao.innerHTML = '<div class="pq-erro">' + esc(e.message) + '</div>'; })
        .then(function () { b.disabled = false; });
      return;
    }

    if ((b = ev.target.closest('[data-pb-cancelar]'))) { areaAcao.innerHTML = ''; return; }

    if ((b = ev.target.closest('[data-pb-confirmar]'))) {
      // 2º clique: executa (o servidor confere tudo de novo)
      var sel = areaAcao.querySelector('[data-pb-escolha]');
      b.disabled = true; b.textContent = 'Aplicando…';
      api('/api/problemas/' + encodeURIComponent(id) + '/acoes/' + encodeURIComponent(b.getAttribute('data-pb-confirmar')) + '/executar', 'POST', { escolha: sel ? sel.value : null })
        .then(function (r) {
          areaAcao.innerHTML = '<div class="pb-ok">' + esc(r.mensagem) + (r.status === 'resolvido' ? ' Problema resolvido.' : ' O cartão continua até a próxima verificação confirmar a solução.') + '</div>';
          setTimeout(function () { carregarProblemas(false); }, 2500);
        })
        .catch(function (e) { b.disabled = false; b.textContent = 'Confirmar'; areaAcao.insertAdjacentHTML('beforeend', '<div class="pq-erro">' + esc(e.message) + '</div>'); });
    }
  });

  filtros.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-pb-filtro]');
    if (!b) return;
    area = b.getAttribute('data-pb-filtro');
    desenhar();
  });

  carregarProblemas(false);
  carregarMes();
  campo.focus();
})();
