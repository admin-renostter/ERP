/* Onda 2 - painel "Conciliação" na tela Financeiro: banco (cobranças pagas) × contas × caixa realizado. */
(function () {
  'use strict';
  var papel = null;
  try { papel = (JSON.parse(sessionStorage.getItem('rcrm_session') || 'null') || {}).role; } catch (e) { papel = null; }
  if (['admin', 'superadmin', 'financeiro'].indexOf(papel) < 0) return;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function brl(v) { return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function dataBR(d) { return d ? d.split('-').reverse().join('/') : '—'; }

  function montar() {
    var body = document.querySelector('.page-body');
    if (!body || document.getElementById('concCard')) return;
    var card = document.createElement('div');
    card.className = 'card';
    card.id = 'concCard';
    card.style.marginTop = '20px';
    card.innerHTML = '<div class="card-header" style="flex-wrap:wrap;gap:10px"><span class="card-title">🔁 Conciliação: banco × contas × caixa</span>'
      + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">'
      + '<label for="concIni" style="font-size:.8rem;color:var(--text-muted)">De</label><input type="date" id="concIni" class="form-input" style="width:auto">'
      + '<label for="concFim" style="font-size:.8rem;color:var(--text-muted)">até</label><input type="date" id="concFim" class="form-input" style="width:auto">'
      + '<button class="btn btn-ghost btn-sm" type="button" data-conc="ver">Conferir</button></div></div>'
      + '<div id="concCorpo" style="padding:4px 0 8px">Carregando…</div>';
    body.appendChild(card);
    var hoje = new Date().toISOString().slice(0, 10);
    document.getElementById('concIni').value = hoje.slice(0, 8) + '01';
    document.getElementById('concFim').value = hoje;
    card.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-conc]');
      if (!b) return;
      if (b.getAttribute('data-conc') === 'ver') return carregar();
      if (b.getAttribute('data-conc') === 'corrigir') {
        b.disabled = true; b.textContent = 'Corrigindo…';
        fetch('/api/financeiro/lancamentos/conciliacao/corrigir', { method: 'POST' }).then(function (r) { return r.json(); })
          .then(function (j) { b.textContent = j.success ? 'Corrigido' : (j.error || 'Falhou'); setTimeout(carregar, 600); })
          .catch(function () { b.textContent = 'Falhou'; });
      }
    });
    carregar();
  }

  function lista(titulo, itens, linha) {
    if (!itens.length) return '';
    return '<div style="margin-top:12px"><strong style="font-size:.85rem">' + titulo + ' (' + itens.length + ')</strong><ul style="margin:6px 0 0 18px;font-size:.84rem">'
      + itens.slice(0, 20).map(function (i) { return '<li>' + linha(i) + '</li>'; }).join('') + '</ul></div>';
  }

  function carregar() {
    var corpo = document.getElementById('concCorpo');
    var ini = document.getElementById('concIni').value, fim = document.getElementById('concFim').value;
    corpo.textContent = 'Conferindo…';
    fetch('/api/financeiro/lancamentos/conciliacao?inicio=' + encodeURIComponent(ini) + '&fim=' + encodeURIComponent(fim))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.success) { corpo.textContent = j.error || 'Não foi possível conferir.'; return; }
        var d = j.data, dv = d.divergencias;
        var html = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;font-variant-numeric:tabular-nums">'
          + '<div><div class="td-muted" style="font-size:.75rem">Pago no banco (bruto)</div><strong>' + brl(d.banco.valor_bruto) + '</strong><div class="td-muted" style="font-size:.75rem">' + d.banco.cobrancas_pagas + ' cobrança(s)</div></div>'
          + '<div><div class="td-muted" style="font-size:.75rem">Taxas do banco</div><strong>' + brl(d.banco.taxas) + '</strong><div class="td-muted" style="font-size:.75rem">líquido ' + brl(d.banco.valor_liquido) + '</div></div>'
          + '<div><div class="td-muted" style="font-size:.75rem">Caixa realizado — entradas</div><strong style="color:var(--green,#2ea043)">' + brl(d.caixa.entradas) + '</strong></div>'
          + '<div><div class="td-muted" style="font-size:.75rem">Caixa realizado — saídas</div><strong style="color:var(--red,#da3633)">' + brl(d.caixa.saidas) + '</strong><div class="td-muted" style="font-size:.75rem">saldo ' + brl(d.caixa.saldo) + '</div></div>'
          + '</div>';
        if (d.ok) html += '<p style="margin:14px 0 0;font-size:.88rem">✅ Tudo bate no período: cada cobrança paga tem baixa e entrada no caixa.</p>';
        else {
          html += lista('Pagas no banco sem baixa', dv.pagas_no_banco_sem_baixa, function (i) { return esc(i.cobranca) + ' · ' + brl(i.valor) + ' · pago em ' + dataBR(i.pago_em); });
          html += lista('Baixadas sem pagamento confirmado no banco', dv.baixadas_sem_pagamento_no_banco, function (i) { return esc(i.descricao) + ' · cobrança ' + esc(i.cobranca_status); });
          html += lista('Pagas sem entrada no caixa', dv.pagas_sem_caixa, function (i) { return esc(i.descricao) + ' · ' + brl(i.valor) + ' · ' + dataBR(i.pago_em); });
          if (papel !== 'financeiro') html += '<button class="btn btn-primary btn-sm" type="button" data-conc="corrigir" style="margin-top:12px">Corrigir automaticamente</button>';
        }
        corpo.innerHTML = html;
      })
      .catch(function () { corpo.textContent = 'Não foi possível conferir agora.'; });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar); else montar();
})();

/* Onda 2 - NFS-e na tela Financeiro: botão "Emitir NFS-e" nas cobranças pagas e situação da configuração. */
(function () {
  'use strict';
  var papel = null;
  try { papel = (JSON.parse(sessionStorage.getItem('rcrm_session') || 'null') || {}).role; } catch (e) { papel = null; }
  if (['admin', 'superadmin', 'financeiro'].indexOf(papel) < 0) return;

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-nfse]');
    if (!b) return;
    b.disabled = true; b.textContent = 'Emitindo…';
    fetch('/api/financeiro/nfse/cobranca/' + encodeURIComponent(b.getAttribute('data-nfse')) + '/emitir', { method: 'POST' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.success) {
          if (typeof toast === 'function') toast('NFS-e', j.data.numero ? 'Nota nº ' + j.data.numero + ' emitida.' : 'Nota enviada à prefeitura (' + j.data.rotulo + ').', 'success');
          if (window.dbColecoes) { try { window.dbColecoes.estado.colecoes.financial_transactions = null; } catch (e) { /* */ } }
          setTimeout(function () { location.reload(); }, 900);
        } else {
          if (typeof toast === 'function') toast('NFS-e não emitida', j.error || 'Tente de novo.', 'error');
          b.disabled = false; b.textContent = 'Tentar NFS-e de novo';
        }
      })
      .catch(function () { b.disabled = false; b.textContent = 'Emitir NFS-e'; });
  });

  function aviso() {
    var card = document.getElementById('concCard');
    if (!card) return setTimeout(aviso, 400);
    fetch('/api/financeiro/nfse/situacao').then(function (r) { return r.json(); }).then(function (j) {
      if (!j.success) return;
      var d = j.data, p = document.createElement('p');
      p.style.cssText = 'margin:10px 0 0;font-size:.82rem;color:var(--text-secondary)';
      p.textContent = !d.configurada
        ? 'NFS-e: falta configurar o serviço municipal (NFSE_SERVICO_ID ou NFSE_SERVICO_CODIGO) para emitir pelo Asaas.'
        : 'NFS-e pelo Asaas: ' + (d.automatico ? 'emissão automática ao receber o pagamento' : 'emissão manual (botão em cada cobrança paga)') + ' · este mês: ' + d.mes.emitidas + ' emitida(s)' + (d.mes.erros ? ', ' + d.mes.erros + ' com erro' : '') + '.';
      card.appendChild(p);
    }).catch(function () { /* sem NFS-e: segue */ });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', aviso); else aviso();
})();
