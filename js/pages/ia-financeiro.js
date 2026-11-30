/* IA-3 — "Semana financeira" no topo de admin/financeiro.html.
 * Números do sistema (sempre) + resumo e ações sugeridas pela IA (quando ligada).
 * Sem atributos on*="" (CSP): clique por delegação em [data-iaf]. */
(function () {
  'use strict';
  var caixa, dados = null, ocupado = false, msg = null;
  var COR = { alta: 'var(--red,#da3633)', media: 'var(--orange,#e37400)', baixa: 'var(--green,#2ea043)' };
  var AREA = { cobranca: 'Cobrança', contas: 'Contas a pagar', contratos: 'Contratos', caixa: 'Caixa', comercial: 'Comercial' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function brl(v) { return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function quando(d) { var x = new Date(d); return isNaN(x) ? '' : x.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
  function dataBr(s) { return s ? String(s).slice(0, 10).split('-').reverse().join('/') : ''; }
  function api(url, metodo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' } })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; throw e; } return j.data; }); });
  }

  function cartao(rotulo, valor, sub, cor) {
    return '<div style="flex:1 1 150px;min-width:0;padding:10px 12px;border:1px solid var(--border,#30363d);border-radius:10px">'
      + '<div style="font-size:.72rem;color:var(--text-secondary,#8b949e);text-transform:uppercase;letter-spacing:.04em">' + esc(rotulo) + '</div>'
      + '<div style="font-size:1.15rem;font-weight:700;font-variant-numeric:tabular-nums;margin-top:2px' + (cor ? ';color:' + cor : '') + '">' + valor + '</div>'
      + (sub ? '<div style="font-size:.74rem;color:var(--text-secondary,#8b949e);margin-top:2px">' + sub + '</div>' : '') + '</div>';
  }

  function render() {
    if (!caixa || !dados) return;
    var a = dados.agora, u = dados.ultimo;
    var vencendoSem = a.contratos_vencendo_30_dias.filter(function (v) { return !v.renova_sozinho; }).length;
    var h = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">'
      + '<strong style="font-size:.95rem">✨ Semana financeira</strong>'
      + (dados.disponivel ? '<button class="btn btn-secondary btn-sm" data-iaf="gerar">' + (u ? 'Atualizar resumo da IA' : 'Gerar resumo da IA') + '</button>' : '')
      + '</div>'
      + (msg ? '<div style="font-size:.8rem;margin-bottom:8px;color:' + (msg.erro ? 'var(--red,#da3633)' : 'var(--text-secondary,#8b949e)') + '">' + esc(msg.texto) + '</div>' : '')
      + '<div style="display:flex;gap:10px;flex-wrap:wrap">'
      + cartao('Inadimplência', brl(a.inadimplencia.total), a.inadimplencia.titulos + ' título(s) · ' + a.inadimplencia.clientes + ' cliente(s)', a.inadimplencia.total > 0 ? 'var(--red,#da3633)' : '')
      + cartao('A receber (7 dias)', brl(a.semana.a_receber.valor), a.semana.a_receber.qtd + ' título(s)')
      + cartao('A pagar (7 dias)', brl(a.semana.a_pagar.valor), a.semana.a_pagar.ja_atrasado.qtd ? '<span style="color:var(--red,#da3633)">' + brl(a.semana.a_pagar.ja_atrasado.valor) + ' já atrasado</span>' : a.semana.a_pagar.qtd + ' conta(s)')
      + cartao('MRR', brl(a.recorrencia.mrr), a.recorrencia.contratos_ativos + ' contrato(s) ativo(s)')
      + cartao('Caixa previsto 30 dias', brl(a.caixa_previsto_30_dias.saldo), 'entra ' + brl(a.caixa_previsto_30_dias.entradas) + ' · sai ' + brl(a.caixa_previsto_30_dias.saidas), a.caixa_previsto_30_dias.saldo < 0 ? 'var(--red,#da3633)' : '')
      + cartao('Contratos vencendo', String(a.contratos_vencendo_30_dias.length), vencendoSem ? '<span style="color:var(--orange,#e37400)">' + vencendoSem + ' sem renovação automática</span>' : 'próximos 30 dias')
      + '</div>';
    if (u) {
      h += '<div style="margin-top:12px;padding:12px 14px;border-radius:10px;background:var(--bg-secondary,rgba(56,189,248,.06))">'
        + '<div style="font-size:.72rem;color:var(--text-secondary,#8b949e)">Resumo da IA · ' + esc(quando(u.gerado_em)) + (u.indicadores && u.indicadores.data !== a.data ? ' (números de ' + esc(dataBr(u.indicadores.data)) + ')' : '') + '</div>'
        + '<p style="margin:6px 0;font-size:.9rem;line-height:1.5">' + esc(u.resumo) + '</p>'
        + (u.destaques && u.destaques.length ? '<ul style="margin:4px 0 0 18px;padding:0;font-size:.84rem">' + u.destaques.map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') + '</ul>' : '')
        + (u.acoes && u.acoes.length ? '<div style="font-weight:600;font-size:.85rem;margin-top:10px">Ações sugeridas</div><ol style="margin:4px 0 0 18px;padding:0;font-size:.84rem">'
          + u.acoes.map(function (x) { return '<li style="margin-bottom:4px"><span style="color:' + COR[x.prioridade] + ';font-weight:700;font-size:.72rem">' + esc(x.prioridade.toUpperCase()) + '</span> <span style="font-size:.72rem;color:var(--text-secondary,#8b949e)">' + esc(AREA[x.area] || x.area) + '</span><br><strong>' + esc(x.titulo) + '</strong> — ' + esc(x.detalhe) + '</li>'; }).join('') + '</ol>' : '')
        + (u.avisos && u.avisos.length ? '<div style="margin-top:8px;font-size:.76rem;color:var(--orange,#e37400)">Conferir: ' + u.avisos.map(esc).join(' · ') + '</div>' : '')
        + '<div style="font-size:.72rem;color:var(--text-secondary,#8b949e);margin-top:8px">Os números vêm do sistema; o texto é da IA e pode errar. Toda segunda de manhã um resumo novo é gerado sozinho.</div></div>';
    } else if (dados.disponivel) {
      h += '<p style="font-size:.8rem;color:var(--text-secondary,#8b949e);margin:10px 0 0">Ainda sem resumo da IA. Clique em "Gerar resumo da IA" ou aguarde o resumo automático de segunda-feira.</p>';
    }
    caixa.innerHTML = h;
  }

  function gerar(botao) {
    if (ocupado) return;
    ocupado = true; botao.disabled = true; botao.textContent = 'Analisando a semana…';
    api('/api/ia/financeiro/resumo', 'POST')
      .then(function (d) { dados.ultimo = d; msg = { texto: 'Resumo atualizado em ' + (d.ms / 1000).toFixed(1).replace('.', ',') + ' s.' }; })
      .catch(function (e) { msg = { texto: e.message, erro: true }; })
      .then(function () { ocupado = false; render(); });
  }

  function iniciar() {
    var corpo = document.querySelector('.page-body');
    if (!corpo) return;
    api('/api/ia/financeiro').then(function (d) {
      dados = d;
      caixa = document.createElement('section');
      caixa.id = 'iaFinanceiro';
      caixa.setAttribute('aria-live', 'polite');
      caixa.style.cssText = 'border:1px solid var(--border,#30363d);border-radius:12px;padding:14px 16px;margin-bottom:18px;background:var(--bg-card,transparent)';
      corpo.insertBefore(caixa, corpo.firstChild);
      caixa.addEventListener('click', function (ev) { var b = ev.target.closest('[data-iaf]'); if (b && !b.disabled) gerar(b); });
      render();
    }).catch(function () { /* sem permissão ou sem banco: a tela segue sem o painel */ });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
