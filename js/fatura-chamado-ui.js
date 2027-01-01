/* Fatura do chamado (lado do técnico/escritório): "Gerar Proposta de Fatura".
 * Mostra as peças aprovadas do chamado com o preço, deixa informar a mão de obra e enviar a proposta ao cliente, que aprova e
 * escolhe como pagar no portal. O servidor recalcula tudo: o que aparece aqui é só a conferência.
 * Usa Http, esc(), fmt.currency(), toast(), openModal()/closeModal() e currentDetailId da tela do chamado.
 * Sem atributos on*="" (CSP). Clicar fora da janela não fecha: só os botões. */
function gerarFaturaProposta() {
  FaturaChamadoUi.abrir(typeof currentDetailId !== 'undefined' ? currentDetailId : null);
}

var FaturaChamadoUi = (function () {
  'use strict';
  var ID = 'modalFaturaChamado';
  var estado = { chamadoId: null, previa: null, ocupado: false };
  var moeda = function (v) { return (typeof fmt !== 'undefined' && fmt.currency) ? fmt.currency(v) : 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ','); };
  var numero = function (v) { var n = parseFloat(String(v == null ? '' : v).replace(/\./g, '').replace(',', '.')); return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0; };

  function garantirModal() {
    var m = document.getElementById(ID);
    if (m) return m;
    m = document.createElement('div');
    m.className = 'modal-overlay';
    m.id = ID;
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    m.setAttribute('aria-labelledby', ID + 'Titulo');
    m.innerHTML = '<div class="modal" style="max-width:640px">'
      + '<div class="modal-header"><h3 id="' + ID + 'Titulo">📄 Proposta de fatura</h3></div>'
      + '<div class="modal-body" id="' + ID + 'Corpo"></div>'
      + '<div class="modal-footer" id="' + ID + 'Rodape"></div></div>';
    document.body.appendChild(m);
    m.addEventListener('click', aoClicar);
    m.addEventListener('input', atualizarTotal);
    m.addEventListener('change', atualizarTotal);
    return m;
  }

  function pecasMarcadas() {
    var p = estado.previa;
    if (!p) return [];
    return p.pecas.filter(function (_, i) { var c = document.getElementById(ID + 'Peca' + i); return !c || c.checked; });
  }

  function totalAtual() {
    var soma = pecasMarcadas().reduce(function (s, x) { return s + x.quantidade * x.valorUnitario; }, 0);
    var mao = document.getElementById(ID + 'Mao');
    return Math.round((soma + numero(mao && mao.value)) * 100) / 100;
  }

  function atualizarTotal() {
    var t = document.getElementById(ID + 'Total');
    var b = document.getElementById(ID + 'Enviar');
    if (!t) return;
    var total = totalAtual();
    t.textContent = moeda(total);
    if (b) b.disabled = estado.ocupado || !(total > 0);
  }

  function situacao(f) {
    if (f.paga) return 'paga pelo cliente';
    if (f.status === 'AGUARDANDO_AUTORIZACAO') return 'aguardando a aprovação do cliente';
    if (f.status === 'REPROVADA') return 'recusada pelo cliente' + (f.motivoRecusa ? ' (' + f.motivoRecusa + ')' : '');
    if (f.cobranca && f.cobranca.status !== 'CANCELLED') return 'aprovada, aguardando o pagamento (' + (f.cobranca.forma || 'forma escolhida') + ')';
    return 'aprovada, o cliente ainda vai escolher como pagar';
  }

  function render() {
    var p = estado.previa;
    var corpo = document.getElementById(ID + 'Corpo');
    var rodape = document.getElementById(ID + 'Rodape');
    var abertas = p.faturas.filter(function (f) { return f.status === 'AGUARDANDO_AUTORIZACAO'; });
    var aprovada = p.faturas.filter(function (f) { return f.status === 'APROVADA'; })[0];
    var h = '';
    p.faturas.forEach(function (f) {
      h += '<div style="padding:10px 12px;margin-bottom:10px;border:1px solid var(--border);border-radius:8px;background:var(--bg-surface);font-size:.85rem">'
        + '<strong>' + esc(f.numero) + '</strong> · ' + moeda(f.valorTotal) + ' · ' + esc(situacao(f)) + '</div>';
    });
    if (aprovada) {
      h += '<p style="font-size:.88rem;color:var(--text-secondary)">Este chamado já tem uma fatura aprovada pelo cliente. O pagamento é escolhido por ele no portal.</p>';
      corpo.innerHTML = h;
      rodape.innerHTML = '<button type="button" class="btn btn-secondary" data-ff="fechar">Fechar</button>';
      return;
    }
    if (!p.temCliente) {
      corpo.innerHTML = h + '<p style="font-size:.88rem;color:var(--danger,#f85149)">Este chamado não tem cliente vinculado. Vincule o cliente antes de gerar a fatura.</p>';
      rodape.innerHTML = '<button type="button" class="btn btn-secondary" data-ff="fechar">Fechar</button>';
      return;
    }
    h += '<p style="margin:0 0 12px;font-size:.85rem;color:var(--text-secondary)">'
      + (p.contratoId ? 'Cliente com contrato <strong>' + esc(p.contratoId) + '</strong>: a fatura é cobrada à parte, sem mexer na mensalidade.' : 'Cliente sem contrato: cobrança avulsa.')
      + ' O cliente aprova no portal e escolhe Pix, boleto ou cartão.</p>';
    if (abertas.length) h += '<p style="margin:0 0 12px;font-size:.85rem;color:var(--warning,#d29922)">Já existe uma proposta aguardando o cliente. Enviar esta substitui a anterior.</p>';
    if (p.pecas.length) {
      h += '<table class="table" style="width:100%;font-size:.85rem"><thead><tr><th></th><th>Peça</th><th>Qtd.</th><th>Unitário</th><th>Total</th></tr></thead><tbody>'
        + p.pecas.map(function (x, i) {
          return '<tr><td><input type="checkbox" id="' + ID + 'Peca' + i + '" checked aria-label="Incluir ' + esc(x.descricao) + '"></td><td>' + esc(x.descricao) + '</td><td>'
            + String(x.quantidade).replace('.', ',') + '</td><td>' + moeda(x.valorUnitario) + '</td><td>' + moeda(x.valorTotal) + '</td></tr>';
        }).join('') + '</tbody></table>';
    } else {
      h += '<p style="font-size:.85rem;color:var(--text-secondary)">Nenhuma peça aprovada neste chamado. Você pode cobrar só a mão de obra.</p>';
    }
    h += '<div class="form-group" style="margin-top:14px"><label for="' + ID + 'Mao">Mão de obra (R$)</label>'
      + '<input type="text" inputmode="decimal" id="' + ID + 'Mao" placeholder="0,00" autocomplete="off"></div>'
      + '<div class="form-group"><label for="' + ID + 'Obs">Observação para o cliente (opcional)</label>'
      + '<textarea id="' + ID + 'Obs" maxlength="1000" rows="2" placeholder="Ex.: troca do capacitor e recarga de gás"></textarea></div>'
      + '<div style="display:flex;justify-content:space-between;align-items:center;font-weight:600;font-size:1rem;margin-top:8px"><span>Total da fatura</span><span id="' + ID + 'Total" style="color:var(--blue)">' + moeda(p.totalPecas) + '</span></div>'
      + '<div id="' + ID + 'Erro" style="display:none;margin-top:12px;padding:10px 14px;border-radius:8px;background:rgba(239,68,68,.1);color:var(--danger,#f85149);font-size:.85rem"></div>';
    corpo.innerHTML = h;
    rodape.innerHTML = '<button type="button" class="btn btn-secondary" data-ff="fechar">Cancelar</button>'
      + '<button type="button" class="btn btn-primary" id="' + ID + 'Enviar" data-ff="enviar">Enviar ao cliente</button>';
    atualizarTotal();
  }

  function erro(msg) {
    var e = document.getElementById(ID + 'Erro');
    if (e) { e.textContent = msg; e.style.display = 'block'; } else toast('Erro', msg, 'error');
  }

  function enviar() {
    if (estado.ocupado || !estado.previa) return;
    var marcadas = pecasMarcadas();
    var corpo = {
      maoDeObra: numero((document.getElementById(ID + 'Mao') || {}).value),
      observacoes: (document.getElementById(ID + 'Obs') || {}).value || '',
    };
    // só manda a lista quando o técnico tirou alguma peça: sem ela o servidor usa as peças aprovadas do chamado
    if (marcadas.length !== estado.previa.pecas.length) corpo.itens = marcadas.map(function (x) { return { descricao: x.descricao, quantidade: x.quantidade, valorUnitario: x.valorUnitario, tipo: 'peca' }; });
    estado.ocupado = true; atualizarTotal();
    Http.post('/api/fatura-chamado/chamado/' + encodeURIComponent(estado.chamadoId), corpo)
      .then(function (r) {
        var f = r.data || {};
        closeModal(ID);
        toast('Proposta enviada', 'Fatura ' + (f.numero || '') + ' de ' + moeda(f.valorTotal) + ' enviada para o cliente aprovar no portal.', 'success');
      })
      .catch(function (e) { erro(e.message || 'Não foi possível enviar a proposta.'); })
      .then(function () { estado.ocupado = false; atualizarTotal(); });
  }

  function aoClicar(ev) {
    var b = ev.target.closest('[data-ff]');
    if (!b || b.disabled) return;
    var a = b.getAttribute('data-ff');
    if (a === 'fechar') closeModal(ID);
    else if (a === 'enviar') enviar();
  }

  function abrir(chamadoId) {
    if (!chamadoId) { toast('Erro', 'Abra um chamado para gerar a fatura.', 'error'); return; }
    estado.chamadoId = chamadoId;
    Http.get('/api/fatura-chamado/chamado/' + encodeURIComponent(chamadoId) + '/previa')
      .then(function (r) { estado.previa = r.data; garantirModal(); render(); openModal(ID); })
      .catch(function (e) { toast('Erro', e.message || 'Não foi possível montar a fatura agora.', 'error'); });
  }

  return { abrir: abrir };
})();
