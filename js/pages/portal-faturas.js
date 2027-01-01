/* Faturas de serviço no Portal do Cliente: o técnico envia a proposta do chamado (peças + mão de obra), o cliente aprova ou
 * recusa aqui e, aprovada, escolhe Pix, boleto ou cartão. O cartão é pago na página segura da operadora: o portal nunca
 * pede número de cartão. Vale para cliente avulso e para cliente com contrato (a cobrança é sempre da fatura).
 * Usa api(), escapeHtml(), fmtCurrency(), fmtDate(), showNotification() e authToken de portal__index.js.
 * Sem atributos on*="" (CSP): [data-pf]. Clicar fora da janela não fecha: só os botões. */
(function () {
  'use strict';
  var faturas = [], atual = null, ocupado = false, trocando = false, forma = 'pix', parcelas = 1, recusando = false, avisou = false;
  var $ = function (id) { return document.getElementById(id); };
  var badge = function (par) { return '<span class="badge ' + par[1] + '">' + escapeHtml(par[0]) + '</span>'; };
  var https = function (u) { return /^https:\/\/[^\s"'<>]+$/.test(u || '') ? u : ''; };
  var FORMAS = { pix: 'Pix', boleto: 'Boleto', cartao: 'Cartão de crédito' };

  function situacao(f) {
    if (f.paga) return ['Paga', 'green'];
    if (f.status === 'REPROVADA') return ['Recusada', 'gray'];
    if (f.status === 'AGUARDANDO_AUTORIZACAO') return ['Aguardando a sua aprovação', 'orange'];
    if (f.cobranca && f.cobranca.status === 'OVERDUE') return ['Vencida', 'red'];
    if (f.cobranca && (f.cobranca.status === 'PENDING' || f.cobranca.status === 'OPEN')) return ['Aguardando pagamento', 'blue'];
    return ['Aprovada: escolha como pagar', 'blue'];
  }
  function acaoDaLista(f) {
    if (f.paga || f.status === 'REPROVADA') return 'Ver';
    if (f.status === 'AGUARDANDO_AUTORIZACAO') return 'Ver e aprovar';
    return f.cobranca && f.cobranca.status !== 'CANCELLED' ? 'Ver pagamento' : 'Pagar';
  }

  function renderLista() {
    var sec = $('faturasChamado');
    if (!sec) return;
    if (!faturas.length) { sec.hidden = true; sec.innerHTML = ''; return; }
    sec.hidden = false;
    var pend = faturas.filter(function (f) { return f.status === 'AGUARDANDO_AUTORIZACAO'; }).length;
    sec.innerHTML = '<div class="section"><h2>🧾 Faturas de serviço</h2>'
      + (pend ? '<div class="assinar-aviso"><p><strong>' + (pend === 1 ? '1 fatura aguarda' : pend + ' faturas aguardam') + ' a sua aprovação</strong> Confira o que foi feito e escolha como pagar.</p></div>' : '')
      + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Fatura</th><th>Valor</th><th>Situação</th><th></th></tr></thead><tbody>'
      + faturas.map(function (f) {
        var s = situacao(f);
        return '<tr><td><strong>' + escapeHtml(f.numero) + '</strong><br><span style="color:var(--text-secondary);font-size:.82rem">Emitida em ' + fmtDate(f.emitidoEm)
          + (f.contratoId ? ' · contrato ' + escapeHtml(f.contratoId) : '') + '</span></td>'
          + '<td class="num-ct">' + fmtCurrency(f.valorTotal) + '</td><td>' + badge(s) + '</td>'
          + '<td><button class="btn btn-sm' + (f.status === 'AGUARDANDO_AUTORIZACAO' ? '' : ' btn-secondary') + '" data-pf="abrir" data-id="' + escapeHtml(f.id) + '">' + acaoDaLista(f) + '</button></td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  function itensHtml(f) {
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Item</th><th>Qtd.</th><th>Unitário</th><th>Total</th></tr></thead><tbody>'
      + f.itens.map(function (i) {
        return '<tr><td>' + escapeHtml(i.descricao) + '</td><td class="num-ct">' + String(i.quantidade).replace('.', ',') + '</td><td class="num-ct">' + fmtCurrency(i.valorUnitario)
          + '</td><td class="num-ct">' + fmtCurrency(i.valorTotal) + '</td></tr>';
      }).join('') + '</tbody><tfoot><tr><td colspan="3" style="text-align:right"><strong>Total</strong></td><td class="num-ct"><strong>' + fmtCurrency(f.valorTotal) + '</strong></td></tr></tfoot></table></div>'
      + (f.observacoes ? '<p style="margin:10px 0 0;color:var(--text-secondary);font-size:.85rem">Observação do técnico: ' + escapeHtml(f.observacoes) + '</p>' : '');
  }

  function escolhaHtml(f) {
    var op = f.opcoesDePagamento || { formas: [] };
    var cartao = op.formas.filter(function (x) { return x.id === 'cartao'; })[0];
    var max = cartao ? cartao.parcelasMax : 1;
    var opcoesParcelas = '';
    for (var n = 1; n <= max; n++) opcoesParcelas += '<option value="' + n + '"' + (n === parcelas ? ' selected' : '') + '>' + n + 'x de ' + fmtCurrency(f.valorTotal / n) + (n === 1 ? ' (à vista)' : '') + '</option>';
    return '<h3 style="font-size:.95rem;margin:18px 0 8px">Como você quer pagar?</h3><div style="display:flex;gap:8px;flex-wrap:wrap">'
      + op.formas.map(function (x) {
        var ativa = x.id === forma;
        return '<button type="button" class="btn btn-sm ' + (ativa ? '' : 'btn-secondary') + '" data-pf="forma" data-forma="' + escapeHtml(x.id) + '" aria-pressed="' + ativa + '">' + escapeHtml(FORMAS[x.id] || x.rotulo) + '</button>';
      }).join('') + '</div>'
      + (forma === 'cartao' && max > 1 ? '<div class="form-group" style="margin-top:12px"><label for="faturaParcelas">Parcelas</label><select id="faturaParcelas" data-pf-parcelas>' + opcoesParcelas + '</select></div>' : '')
      + '<p style="margin:12px 0 0;color:var(--text-secondary);font-size:.82rem">'
      + (forma === 'cartao' ? 'Você paga na página segura da operadora. O número do cartão nunca passa por aqui.' : forma === 'pix' ? 'Vamos mostrar o código Pix para você copiar.' : 'Vamos mostrar a linha digitável e o boleto em PDF.') + '</p>';
  }

  function pagamentoHtml(f) {
    var c = f.cobranca, h = '';
    var link = https(c.linkPagamento), pdf = https(c.pdfUrl);
    h += '<h3 style="font-size:.95rem;margin:18px 0 8px">Pagamento: ' + escapeHtml(FORMAS[c.forma] || 'aguardando') + (c.forma === 'cartao' && c.parcelas > 1 ? ' em ' + c.parcelas + 'x' : '') + '</h3>';
    if (c.simulada) h += '<p style="margin:0 0 10px;padding:8px 12px;border-radius:8px;background:rgba(245,158,11,.12);color:var(--orange);font-size:.82rem">Ambiente de teste: este pagamento é simulado.</p>';
    h += '<p style="margin:0 0 8px;font-size:.88rem">Vencimento: <strong>' + fmtDate(c.vencimento) + '</strong> · Valor: <strong>' + fmtCurrency(c.valor) + '</strong></p>';
    if (c.forma === 'pix' && c.pixCopiaECola) {
      h += '<label for="faturaPix" style="font-size:.8rem;color:var(--text-secondary)">Pix copia e cola</label><textarea id="faturaPix" readonly rows="3" style="width:100%">' + escapeHtml(c.pixCopiaECola) + '</textarea>'
        + '<div style="margin-top:8px"><button type="button" class="btn btn-sm" data-pf="copiar" data-alvo="faturaPix">Copiar código Pix</button></div>';
    }
    if (c.forma === 'boleto') {
      if (c.linhaDigitavel) {
        h += '<label for="faturaLinha" style="font-size:.8rem;color:var(--text-secondary)">Linha digitável</label><input type="text" id="faturaLinha" readonly value="' + escapeHtml(c.linhaDigitavel) + '" style="width:100%">'
          + '<div style="margin-top:8px"><button type="button" class="btn btn-sm" data-pf="copiar" data-alvo="faturaLinha">Copiar linha digitável</button></div>';
      }
      if (pdf) h += '<div style="margin-top:8px"><a class="btn btn-sm btn-secondary" href="' + escapeHtml(pdf) + '" target="_blank" rel="noopener noreferrer">Abrir boleto em PDF</a></div>';
    }
    if (link) h += '<div style="margin-top:12px"><a class="btn' + (c.forma === 'cartao' ? '' : ' btn-secondary') + '" href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer">'
      + (c.forma === 'cartao' ? 'Pagar com cartão na página segura' : 'Abrir página de pagamento') + '</a></div>';
    h += '<p style="margin:12px 0 0;color:var(--text-secondary);font-size:.82rem">Assim que o pagamento for confirmado, esta fatura aparece como paga.</p>';
    return h;
  }

  function renderModal() {
    var f = atual;
    if (!f) return;
    $('faturaTitulo').textContent = 'Fatura ' + f.numero;
    $('faturaErro').style.display = 'none';
    var s = situacao(f);
    var h = '<p style="margin:0 0 10px;color:var(--text-secondary);font-size:.88rem">Serviço do chamado ' + escapeHtml(f.chamadoId) + (f.contratoId ? ' · contrato ' + escapeHtml(f.contratoId) : ' · sem contrato') + ' · ' + badge(s) + '</p>' + itensHtml(f);
    var rodape = '<button type="button" class="btn btn-secondary" data-pf="fechar">Fechar</button>';
    if (f.status === 'AGUARDANDO_AUTORIZACAO') {
      if (recusando) {
        h += '<div class="form-group" style="margin-top:14px"><label for="faturaMotivo">Por que você não aprova? *</label><textarea id="faturaMotivo" maxlength="500" placeholder="Ex.: o valor ficou acima do combinado"></textarea></div>';
        rodape += '<button type="button" class="btn btn-secondary" data-pf="voltar">Voltar</button><button type="button" class="btn" data-pf="recusar">Confirmar recusa</button>';
      } else {
        rodape += '<button type="button" class="btn btn-secondary" data-pf="recusando">Não aprovo</button><button type="button" class="btn" data-pf="aprovar">Aprovar fatura</button>';
      }
    } else if (f.status === 'REPROVADA') {
      h += '<p style="margin:12px 0 0;font-size:.88rem">Você recusou esta fatura' + (f.motivoRecusa ? ': ' + escapeHtml(f.motivoRecusa) : '') + '. A Renostter vai entrar em contato.</p>';
    } else if (f.paga) {
      h += '<p style="margin:12px 0 0;font-size:.95rem">✅ Pagamento confirmado' + (f.pagoEm ? ' em ' + fmtDate(f.pagoEm) : '') + '. Obrigado!</p>';
    } else if (f.cobranca && f.cobranca.status !== 'CANCELLED' && !trocando) {
      h += pagamentoHtml(f);
      rodape += '<button type="button" class="btn btn-secondary" data-pf="trocar">Trocar forma de pagamento</button>';
    } else {
      h += escolhaHtml(f);
      rodape += (f.cobranca && f.cobranca.status !== 'CANCELLED' ? '<button type="button" class="btn btn-secondary" data-pf="voltar">Voltar</button>' : '')
        + '<button type="button" class="btn" data-pf="pagar">' + (forma === 'cartao' ? 'Continuar para o cartão' : 'Gerar ' + (forma === 'pix' ? 'Pix' : 'boleto')) + '</button>';
    }
    $('faturaCorpo').innerHTML = h;
    $('faturaRodape').innerHTML = rodape;
    $('faturaModal').classList.add('active');
  }

  function erro(m) { $('faturaErro').textContent = m; $('faturaErro').style.display = 'block'; }
  function fechar() { $('faturaModal').classList.remove('active'); atual = null; trocando = false; recusando = false; }
  function abrir(id) {
    atual = faturas.filter(function (f) { return f.id === id; })[0];
    if (!atual) return;
    trocando = false; recusando = false; forma = (atual.cobranca && FORMAS[atual.cobranca.forma]) ? atual.cobranca.forma : 'pix'; parcelas = 1;
    renderModal();
  }
  function guardar(f) {
    atual = f;
    faturas = faturas.map(function (x) { return x.id === f.id ? f : x; });
    renderLista();
  }

  function chamar(caminho, corpo, aviso) {
    if (ocupado || !atual) return;
    ocupado = true;
    api('/faturas/' + encodeURIComponent(atual.id) + '/' + caminho, { method: 'POST', body: JSON.stringify(corpo || {}) })
      .then(function (r) { trocando = false; recusando = false; guardar(r.data); renderModal(); if (aviso) showNotification(aviso, 'success'); })
      .catch(function (e) { erro(e.message); })
      .then(function () { ocupado = false; });
  }

  function copiar(alvo) {
    var el = $(alvo);
    if (!el) return;
    var ok = function () { showNotification('Copiado.', 'success'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(el.value).then(ok).catch(function () { el.select(); document.execCommand('copy'); ok(); });
    else { el.select(); document.execCommand('copy'); ok(); }
  }

  function carregar() {
    if (typeof authToken === 'undefined' || !authToken) return Promise.resolve();
    return api('/faturas').then(function (r) {
      faturas = r.data || [];
      renderLista();
      var pend = faturas.filter(function (f) { return f.status === 'AGUARDANDO_AUTORIZACAO'; }).length;
      if (pend && !avisou) { avisou = true; showNotification('Você tem ' + (pend === 1 ? '1 fatura aguardando' : pend + ' faturas aguardando') + ' a sua aprovação.', 'info'); }
    }).catch(function () { /* sem faturas: o resto do portal segue */ });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-pf]');
    if (!b || b.disabled) return;
    var a = b.getAttribute('data-pf');
    if (a === 'abrir') abrir(b.getAttribute('data-id'));
    else if (a === 'fechar') fechar();
    else if (a === 'aprovar') chamar('aprovar', {}, 'Fatura aprovada. Escolha como pagar.');
    else if (a === 'recusando') { recusando = true; renderModal(); var m = $('faturaMotivo'); if (m) m.focus(); }
    else if (a === 'voltar') { recusando = false; trocando = false; renderModal(); }
    else if (a === 'recusar') chamar('recusar', { motivo: ($('faturaMotivo') || {}).value || '' }, 'Resposta registrada. A Renostter vai entrar em contato.');
    else if (a === 'forma') { forma = b.getAttribute('data-forma'); if (forma !== 'cartao') parcelas = 1; renderModal(); }
    else if (a === 'trocar') { trocando = true; renderModal(); }
    else if (a === 'pagar') chamar('pagar', { forma: forma, parcelas: forma === 'cartao' ? parcelas : 1 });
    else if (a === 'copiar') copiar(b.getAttribute('data-alvo'));
  });
  document.addEventListener('change', function (ev) {
    if (ev.target && ev.target.hasAttribute && ev.target.hasAttribute('data-pf-parcelas')) parcelas = parseInt(ev.target.value, 10) || 1;
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && atual) fechar(); });

  // carrega junto com as cobranças (login, troca de aba, volta para a aba)
  var original = window.loadBills;
  if (typeof original === 'function') {
    window.loadBills = function () { var p = original.apply(this, arguments); carregar(); return p; };
    try { loadBills = window.loadBills; } catch (e) { /* escopo global já atualizado */ }
  }
  carregar();
})();
