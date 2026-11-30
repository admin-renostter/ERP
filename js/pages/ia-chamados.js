/* IA-1 — Assistente de IA na tela do chamado (admin/tickets.html).
 * Mostra a sugestão de categoria e prioridade e o resumo do atendimento. A IA só sugere:
 * "Aplicar" e "Publicar" passam pelas mesmas funções que a pessoa usaria à mão.
 * Sem atributos on*="" (CSP): cliques por delegação em [data-ia]. */
(function () {
  'use strict';
  var CAT = { corretiva: 'Corretiva', preventiva: 'Preventiva', higienizacao: 'Higienização', instalacao: 'Instalação', gas: 'Gás refrigerante', pmoc: 'PMOC', outros: 'Outros' };
  var PRIO = { baixa: 'Baixa', media: 'Média', alta: 'Alta', critica: 'Crítica' };
  var painel = null, idAtual = null, ocupado = false, ultimo = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function chamadoAberto() { try { return typeof currentDetailId !== 'undefined' ? currentDetailId : null; } catch (e) { return null; } }
  function podeAgir() { try { return ['admin', 'superadmin', 'tecnico', 'tech'].indexOf(session.role) >= 0; } catch (e) { return false; } }

  function api(url, metodo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' } })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; throw e; } return j.data; }); });
  }

  function garantirPainel() {
    if (painel && document.body.contains(painel)) return painel;
    var grid = document.getElementById('detailGrid');
    if (!grid) return null;
    painel = document.createElement('section');
    painel.id = 'iaChamado';
    painel.setAttribute('aria-live', 'polite');
    painel.style.cssText = 'border:1px solid var(--border,#30363d);border-radius:10px;padding:12px 14px;margin-bottom:14px;background:var(--bg-secondary,rgba(56,189,248,.06))';
    grid.parentNode.insertBefore(painel, grid);
    return painel;
  }

  function linhaEquip(e) {
    if (!e) return '';
    var p = [];
    if (e.quantidade) p.push(e.quantidade + '×');
    if (e.tipo) p.push(e.tipo);
    if (e.capacidade_btu) p.push(Number(e.capacidade_btu).toLocaleString('pt-BR') + ' BTU');
    if (e.marca) p.push(e.marca);
    return p.length ? '<div style="font-size:.8rem;margin-top:4px">Equipamento: ' + esc(p.join(' ')) + '</div>' : '';
  }

  function blocoClassificacao(c) {
    if (!c) return '<p style="font-size:.8rem;color:var(--text-secondary);margin:6px 0">Ainda sem sugestão de categoria e prioridade.</p>';
    var t = null;
    try { t = db.find('tickets', idAtual); } catch (e) { t = null; }
    var igual = t && t.category === c.categoria && t.priority === c.prioridade;
    return '<div style="margin:6px 0">'
      + '<div style="font-size:.85rem"><strong>Sugestão:</strong> ' + esc(CAT[c.categoria] || c.categoria) + ' · prioridade <strong>' + esc(PRIO[c.prioridade] || c.prioridade) + '</strong>'
      + (c.confianca != null ? ' <span style="color:var(--text-secondary);font-size:.75rem">(confiança ' + Math.round(c.confianca * 100) + '%)</span>' : '') + '</div>'
      + (c.motivo ? '<div style="font-size:.8rem;color:var(--text-secondary);margin-top:2px">' + esc(c.motivo) + '</div>' : '')
      + linhaEquip(c.equipamento)
      + (c.perguntas && c.perguntas.length ? '<div style="font-size:.8rem;margin-top:6px"><strong>Perguntar ao cliente:</strong><ul style="margin:4px 0 0 18px;padding:0">' + c.perguntas.map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ul></div>' : '')
      + (podeAgir() && !igual ? '<button class="btn btn-primary btn-sm" data-ia="aplicar" style="margin-top:8px">Aplicar categoria e prioridade</button>' : '')
      + (igual ? '<div style="font-size:.75rem;color:var(--success,#2ea043);margin-top:6px">✓ Já aplicada neste chamado</div>' : '')
      + '</div>';
  }

  function listaHtml(titulo, itens) {
    return itens && itens.length ? '<div style="font-size:.8rem;margin-top:6px"><strong>' + esc(titulo) + ':</strong><ul style="margin:2px 0 0 18px;padding:0">' + itens.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' : '';
  }

  function blocoResumo(r) {
    if (!r) return '';
    var rt = r.registro_tecnico || {};
    return '<div style="border-top:1px dashed var(--border,#30363d);margin-top:10px;padding-top:10px">'
      + '<div style="font-size:.8rem;color:var(--text-secondary)">Resumo para o cliente</div>'
      + '<div style="font-size:.88rem;margin:4px 0 6px;white-space:pre-wrap">' + esc(r.resumo_cliente) + '</div>'
      + listaHtml('Serviços executados', rt.servicos_executados) + listaHtml('Peças e materiais', rt.pecas_e_materiais)
      + listaHtml('Medições', rt.medicoes) + listaHtml('Recomendações', rt.recomendacoes) + listaHtml('Pendências', rt.pendencias)
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">'
      + '<button class="btn btn-ghost btn-sm" data-ia="copiar">Copiar registro</button>'
      + (podeAgir() ? '<button class="btn btn-primary btn-sm" data-ia="publicar">Publicar resumo para o cliente</button>' : '')
      + '</div><div style="font-size:.72rem;color:var(--text-secondary);margin-top:6px">Confira antes de publicar: a IA usa só o que está no histórico, mas pode errar.</div></div>';
  }

  function render(dados, aviso) {
    var p = garantirPainel();
    if (!p) return;
    if (dados && dados.disponivel === false) { p.hidden = true; return; }
    p.hidden = false;
    ultimo = dados || ultimo || {};
    p.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">'
      + '<strong style="font-size:.85rem">✨ Assistente de IA</strong>'
      + (podeAgir() ? '<span style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-ghost btn-sm" data-ia="classificar">' + (ultimo.classificacao ? 'Classificar de novo' : 'Sugerir categoria e prioridade') + '</button>'
        + '<button class="btn btn-ghost btn-sm" data-ia="resumir">Resumir atendimento</button></span>' : '')
      + '</div>'
      + (aviso ? '<div style="font-size:.8rem;margin-top:6px;color:' + (aviso.erro ? 'var(--danger,#da3633)' : 'var(--text-secondary)') + '">' + esc(aviso.texto) + '</div>' : '')
      + blocoClassificacao(ultimo.classificacao) + blocoResumo(ultimo.resumo);
  }

  function carregar(id) {
    idAtual = id; ultimo = null;
    var p = garantirPainel(); if (!p) return;
    p.hidden = false;
    p.innerHTML = '<div style="font-size:.8rem;color:var(--text-secondary)">✨ Carregando assistente de IA…</div>';
    api('/api/ia/chamados/' + encodeURIComponent(id)).then(function (d) { if (idAtual === id) render(d); })
      .catch(function () { if (idAtual === id) p.hidden = true; });
  }

  function agir(acao, botao) {
    if (ocupado || !idAtual) return;
    var id = idAtual;
    if (acao === 'aplicar') {
      var c = ultimo && ultimo.classificacao; if (!c) return;
      var t = db.find('tickets', id) || {};
      if (t.category !== c.categoria && typeof changeCategory === 'function') changeCategory(c.categoria);
      if (t.priority !== c.prioridade && typeof changePriority === 'function') changePriority(c.prioridade);
      return;
    }
    if (acao === 'copiar') {
      var r = ultimo && ultimo.resumo; if (!r) return;
      var rt = r.registro_tecnico || {};
      var txt = [r.resumo_cliente, ''].concat(
        [['Serviços executados', rt.servicos_executados], ['Peças e materiais', rt.pecas_e_materiais], ['Medições', rt.medicoes], ['Recomendações', rt.recomendacoes], ['Pendências', rt.pendencias]]
          .filter(function (x) { return x[1] && x[1].length; }).map(function (x) { return x[0] + ':\n- ' + x[1].join('\n- '); })).join('\n');
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { render(null, { texto: 'Registro copiado.' }); }, function () { render(null, { texto: 'Não foi possível copiar automaticamente.', erro: true }); });
      return;
    }
    if (acao === 'publicar') {
      var res = ultimo && ultimo.resumo; if (!res) return;
      if (!window.confirm('Publicar este resumo como resposta visível ao cliente?')) return;
      db.insert('comments', { ticketId: id, authorId: session.userId, authorName: session.name, authorRole: session.role, text: res.resumo_cliente, internal: false });
      if (typeof viewTicket === 'function') viewTicket(id);
      return;
    }
    ocupado = true;
    var original = botao.textContent;
    botao.disabled = true; botao.textContent = acao === 'classificar' ? 'Analisando…' : 'Resumindo…';
    api('/api/ia/chamados/' + encodeURIComponent(id) + (acao === 'classificar' ? '/classificar' : '/resumo'), 'POST')
      .then(function (d) {
        if (idAtual !== id) return;
        if (acao === 'classificar') ultimo.classificacao = d; else ultimo.resumo = d;
        render(null, { texto: 'Pronto em ' + (d.ms / 1000).toFixed(1).replace('.', ',') + ' s.' });
      })
      .catch(function (e) { if (idAtual === id) render(null, { texto: e.message, erro: true }); })
      .then(function () { ocupado = false; botao.disabled = false; botao.textContent = original; });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-ia]');
    if (b && !b.disabled && painel && painel.contains(b)) agir(b.getAttribute('data-ia'), b);
  });

  // viewTicket() redesenha #detailGrid: quando o chamado muda, recarrega o painel
  function observar() {
    var grid = document.getElementById('detailGrid');
    if (!grid) return;
    new MutationObserver(function () {
      var id = chamadoAberto();
      if (!id) return;
      if (id !== idAtual) carregar(id); else if (ultimo) render(null);
    }).observe(grid, { childList: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observar); else observar();
})();
