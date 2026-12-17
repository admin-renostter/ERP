/* Comercial integrado — Fase C: Ficha do cliente (admin/cliente.html).
 * Busca o cliente (nome, CPF/CNPJ, e-mail) ou chega pelo atalho "Ficha no ERP" do card do CRM
 * (?email=&documento=&nome=) ou por ?id=. Mostra o resumo do topo e a linha do tempo ERP + CRM.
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

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function brl(v) { return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function dataBr(iso) { return iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''; }
  function dataHora(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return dataBr(iso);
    // datas sem hora chegam ao meio-dia UTC: mostra só o dia
    if (/T12:00:00\.000Z$/.test(iso)) return dataBr(iso);
    return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function api(url) {
    return fetch(url, { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; throw e; } return j.data; }); });
  }
  function msg(t, tipo) { var m = el('fcMsg'); m.textContent = t || ''; m.className = 'fc-msg' + (tipo ? ' ' + tipo : ''); }

  /* ---------- busca ---------- */
  var achados = [];
  function desenharAchados(lista) {
    achados = lista || [];
    var box = el('fcAchados');
    if (!achados.length) { box.hidden = true; msg('Nenhum cliente encontrado. Confira a grafia ou busque pelo CPF/CNPJ ou e-mail.'); return; }
    msg('');
    box.innerHTML = achados.map(function (c, i) {
      return '<button type="button" class="fc-achado" data-i="' + i + '"><span><b>' + esc(c.nome) + '</b>' + (c.fantasia ? ' · ' + esc(c.fantasia) : '') + '</span><small>'
        + esc([c.documento, c.email, c.cidade].filter(Boolean).join(' · ')) + '</small></button>';
    }).join('');
    box.hidden = false;
  }
  function buscar(params, abrirSeUnico) {
    var qs = Object.keys(params).filter(function (k) { return params[k]; }).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    if (!qs) return;
    msg('Buscando…');
    api('/api/ficha/busca?' + qs).then(function (lista) {
      if (abrirSeUnico && lista.length === 1) { el('fcAchados').hidden = true; msg(''); abrir(lista[0].id); return; }
      desenharAchados(lista);
    }).catch(function (e) { msg(e.message, 'erro'); });
  }
  el('fcBuscar').addEventListener('click', function () { var q = el('fcBusca').value.trim(); if (q) buscar({ q: q }, true); });
  el('fcBusca').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); el('fcBuscar').click(); } });
  el('fcAchados').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-i]'); if (!b) return;
    var c = achados[Number(b.getAttribute('data-i'))]; if (!c) return;
    el('fcAchados').hidden = true; abrir(c.id);
  });

  /* ---------- ficha ---------- */
  var atual = null, area = '';
  function tile(rot, val, sub, cls) {
    return '<div class="fc-tile' + (cls ? ' ' + cls : '') + '"><span class="fc-tile-rot">' + esc(rot) + '</span><span class="fc-tile-val">' + val + '</span>'
      + (sub ? '<span class="fc-tile-sub">' + sub + '</span>' : '') + '</div>';
  }
  function desenharFicha(f) {
    atual = f;
    var c = f.cliente, r = f.resumo;
    el('fcNome').textContent = c.nome + (c.fantasia && c.fantasia !== c.nome ? ' · ' + c.fantasia : '');
    el('fcDados').textContent = [c.documento, c.email, c.telefone, c.cidade].filter(Boolean).join(' · ');
    var gravar = 'reunioes.html?' + ['email=' + encodeURIComponent(c.email || ''), 'telefone=' + encodeURIComponent(c.telefone || ''), 'nome=' + encodeURIComponent(c.nome || '')].join('&');
    el('fcBotoes').innerHTML = (r.crm && r.crm.link ? '<a class="btn btn-ghost btn-sm" href="' + esc(r.crm.link) + '" target="_blank" rel="noopener">Abrir no CRM</a>' : '')
      + '<a class="btn btn-ghost btn-sm" href="' + esc(gravar) + '">Gravar reunião</a>'
      + (r.contrato ? '<a class="btn btn-ghost btn-sm" href="contrato.html?id=' + encodeURIComponent(r.contrato.id) + '">Ver contrato</a>' : '');
    el('fcAvisos').innerHTML = (f.avisos || []).map(function (a) { return '<p class="fc-aviso">' + esc(a) + '</p>'; }).join('');

    var fin = r.financeiro || {};
    var tiles = [
      tile('Etapa no CRM', r.crm ? esc(r.crm.etapa || (r.crm.status === 'won' ? 'Ganho' : r.crm.status === 'lost' ? 'Perdido' : 'Aberto')) : '—',
        r.crm ? esc(r.crm.titulo) + (r.tarefas_abertas ? ' · ' + r.tarefas_abertas + ' tarefa(s) aberta(s)' + (r.tarefas_atrasadas ? ', ' + r.tarefas_atrasadas + ' atrasada(s)' : '') : '') : 'sem negócio no CRM',
        r.tarefas_atrasadas ? 'atencao' : ''),
      tile('Proposta', r.proposta ? esc(r.proposta.situacao.charAt(0).toUpperCase() + r.proposta.situacao.slice(1)) : '—',
        r.proposta ? esc(r.proposta.rotulo) + (r.proposta.total ? ' · ' + brl(r.proposta.total) : '') : 'nenhuma no CRM', r.proposta && r.proposta.status === 'aceita' ? 'ok' : (r.proposta && ['recusada', 'vencida'].indexOf(r.proposta.status) >= 0 ? 'atencao' : '')),
      tile('Contrato', r.contrato ? esc(r.contrato.status) : '—', r.contrato ? esc(r.contrato.id) + (r.contrato.valor_mensal ? ' · ' + brl(r.contrato.valor_mensal) + '/mês' : '') + (r.contrato.fim ? ' · até ' + esc(dataBr(r.contrato.fim)) : '') : 'sem contrato', r.contrato && r.contrato.status === 'Ativo' ? 'ok' : ''),
      tile('Próxima visita', r.proxima_visita ? esc(dataBr(r.proxima_visita.data)) : '—', r.proxima_visita ? 'contrato ' + esc(r.proxima_visita.contrato_id) : 'nenhuma agendada'),
      tile('Financeiro', fin.vencido ? brl(fin.vencido) + ' vencido' : fin.em_aberto ? 'Em dia' : 'Sem contas abertas',
        fin.vencido ? fin.contas_vencidas + ' conta(s), maior atraso ' + fin.maior_atraso_dias + ' dia(s)' : fin.em_aberto ? brl(fin.em_aberto) + ' a vencer' : '', fin.vencido ? 'alerta' : (fin.em_aberto ? 'ok' : '')),
      tile('Implantação', r.implantacao ? (r.implantacao.concluida ? 'Concluída' : r.implantacao.feitos + ' de ' + r.implantacao.total) : '—',
        r.implantacao ? (r.implantacao.proximo ? 'Próximo: ' + esc(r.implantacao.proximo.titulo) : 'contrato ' + esc(r.implantacao.contrato_id)) + (r.implantacao.atrasados ? ' · ' + r.implantacao.atrasados + ' atrasado(s)' : '') : 'começa na assinatura do contrato',
        r.implantacao ? (r.implantacao.atrasados ? 'alerta' : (r.implantacao.concluida ? 'ok' : '')) : ''),
      tile('Última reunião', r.ultima_reuniao ? esc(dataBr(r.ultima_reuniao.data)) : '—', r.ultima_reuniao ? '<a href="reunioes.html?id=' + encodeURIComponent(r.ultima_reuniao.id) + '">' + esc(r.ultima_reuniao.titulo) + '</a>' : 'nenhuma registrada'),
    ];
    el('fcResumo').innerHTML = tiles.join('');
    desenharImplantacao(r.implantacao);
    el('fcFicha').hidden = false;
    el('fcHistorico').hidden = false;
    desenharLinha();
  }
  /* ---------- implantação (fase E) ---------- */
  function desenharImplantacao(im) {
    var box = el('fcImplantacao');
    if (!im) { box.hidden = true; return; }
    box.hidden = false;
    el('fcImplResumo').textContent = (im.concluida ? 'Concluída' : im.feitos + ' de ' + im.total + ' passos') + ' · contrato ' + im.contrato_id + (im.atrasados ? ' · ' + im.atrasados + ' atrasado(s)' : '');
    el('fcImplBarra').style.width = (im.total ? Math.round(100 * im.feitos / im.total) : 0) + '%';
    el('fcPassos').innerHTML = im.passos.map(function (p) {
      var aberto = p.status === 'pendente' || p.status === 'falhou';
      var cls = p.status + (p.atrasado ? ' atrasado' : '');
      var ico = p.status === 'concluido' ? '✓' : p.status === 'nao_se_aplica' ? '–' : String(p.ordem);
      var sub = [p.automatico ? 'Automático' : 'Responsável: ' + esc(p.responsavel),
        aberto && p.prazo ? (p.atrasado ? '<b>venceu em ' + esc(dataBr(p.prazo)) + '</b>' : 'prazo ' + esc(dataBr(p.prazo))) : null,
        p.status === 'concluido' && p.concluido_em ? 'feito em ' + esc(dataHora(p.concluido_em)) : null,
        p.status === 'nao_se_aplica' ? 'não se aplica' : null,
        p.nota ? esc(p.nota) : null].filter(Boolean).join(' · ');
      var acoes = aberto
        ? '<button type="button" class="btn btn-ghost btn-sm" data-passo="' + esc(p.id) + '" data-acao="concluir">Concluir</button>'
          + '<button type="button" class="btn btn-ghost btn-sm" data-passo="' + esc(p.id) + '" data-acao="dispensar">Não se aplica</button>'
        : '<button type="button" class="btn btn-ghost btn-sm" data-passo="' + esc(p.id) + '" data-acao="reabrir">Reabrir</button>';
      return '<li class="fc-passo ' + esc(cls) + '"><span class="fc-passo-ico" aria-hidden="true">' + ico + '</span><div><div class="fc-passo-tit">' + esc(p.titulo) + '</div>'
        + '<div class="fc-passo-sub">' + sub + '</div></div><div class="fc-passo-acoes">' + acoes + '</div></li>';
    }).join('');
  }
  el('fcPassos').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-acao]'); if (!b || !atual) return;
    var acao = b.getAttribute('data-acao'), nota = '';
    if (acao === 'dispensar') { nota = window.prompt('Por que este passo não se aplica a este cliente?') || ''; if (!nota.trim()) return; }
    if (acao === 'reabrir') { nota = window.prompt('Motivo para reabrir (opcional):') || ''; }
    b.disabled = true;
    fetch('/api/ficha/implantacao/' + encodeURIComponent(b.getAttribute('data-passo')), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ acao: acao, nota: nota }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) throw new Error(j.error || ('Erro ' + r.status)); return j; }); })
      .then(function () { abrir(atual.cliente.id); })
      .catch(function (e) { b.disabled = false; msg(e.message, 'erro'); });
  });

  var ROTULO = { comercial: 'Comercial', contrato: 'Contrato', financeiro: 'Financeiro', atendimento: 'Atendimento' };
  function desenharLinha() {
    var evs = (atual && atual.eventos || []).filter(function (e) { return !area || e.area === area; });
    el('fcLinha').innerHTML = evs.map(function (e) {
      var tit = e.link ? '<a href="' + esc(e.link) + '"' + (/^https?:/.test(e.link) ? ' target="_blank" rel="noopener"' : '') + '>' + esc(e.titulo) + '</a>' : esc(e.titulo);
      return '<li class="fc-ev ' + esc(e.area) + (e.alerta ? ' alerta' : '') + '"><div class="fc-ev-topo"><time datetime="' + esc(e.data) + '">' + esc(dataHora(e.data)) + '</time>'
        + '<span class="fc-tag">' + esc(ROTULO[e.area] || e.area) + '</span><span class="fc-tag">' + esc(e.origem) + '</span>' + (e.quem ? '<span>' + esc(e.quem) + '</span>' : '') + '</div>'
        + '<div class="fc-ev-tit">' + tit + '</div>' + (e.detalhe ? '<div class="fc-ev-det">' + esc(e.detalhe) + '</div>' : '') + '</li>';
    }).join('');
    el('fcVazio').hidden = evs.length > 0;
  }
  document.querySelectorAll('.fc-filtro').forEach(function (b) {
    b.addEventListener('click', function () {
      area = b.getAttribute('data-area') || '';
      document.querySelectorAll('.fc-filtro').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      desenharLinha();
    });
  });

  function abrir(id) {
    msg('Montando a ficha…');
    api('/api/ficha/' + encodeURIComponent(id)).then(function (f) {
      msg('');
      desenharFicha(f);
      try { history.replaceState(null, '', 'cliente.html?id=' + encodeURIComponent(id)); } catch (e) { /* sem history */ }
    }).catch(function (e) { msg(e.message, 'erro'); });
  }

  // entrada: ?id= (link interno) ou o atalho "Ficha no ERP" do CRM (?email=&documento=&nome=)
  var p = new URLSearchParams(location.search);
  var limpa = function (v) { v = String(v || '').trim(); return /^\{\{.*\}\}$/.test(v) ? '' : v; };
  if (p.get('id')) abrir(p.get('id'));
  else {
    var dados = { email: limpa(p.get('email')), documento: limpa(p.get('documento')), nome: limpa(p.get('nome')), contato: limpa(p.get('contato')) };
    if (dados.email || dados.documento || dados.nome.length >= 3 || dados.contato) {
      el('fcBusca').value = dados.nome || dados.email || dados.documento;
      buscar(dados, true);
    } else el('fcBusca').focus();
  }
})();
