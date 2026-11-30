/* IA-4 - "Pergunte ao ERP" (admin/pergunte.html).
 * A IA escolhe uma consulta pronta e escreve a resposta; a tabela vem do sistema e é ela que vale.
 * Sem atributos on*="" (CSP): eventos por addEventListener / delegação. */
(function () {
  'use strict';
  var session = auth.protect(['admin', 'superadmin', 'financeiro']);
  if (!session) return;
  var PAPEL = { superadmin: 'Super Admin', admin: 'Administrador', financeiro: 'Financeiro' };
  var nome = session.name || session.nome || 'Usuário';
  var el = function (id) { return document.getElementById(id); };
  el('sidebarUserName').textContent = nome;
  el('sidebarUserRole').textContent = PAPEL[session.role] || session.role;
  el('sidebarAvatar').textContent = String(nome).charAt(0).toUpperCase();

  var form = el('pqForm'), campo = el('pqPergunta'), botao = el('pqEnviar'), saida = el('pqResultado');
  var ocupado = false;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function quando(d) { var x = new Date(d); return isNaN(x) ? '' : x.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
  function rotulo(k) { var t = String(k).replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); }
  function api(url, metodo, corpo) {
    return fetch(url, { method: metodo || 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) { var e = new Error(j.error || ('Erro ' + r.status)); e.code = j.code; throw e; } return j.data; }); });
  }

  function chips(lista) {
    el('pqSugestoes').innerHTML = (lista || []).map(function (s) { return '<button type="button" class="pq-chip" data-pq="' + esc(s) + '">' + esc(s) + '</button>'; }).join('');
  }
  function historico(lista) {
    if (!lista || !lista.length) return;
    el('pqHistorico').innerHTML = lista.map(function (h) {
      return '<li><button type="button" data-pq="' + esc(h.pergunta) + '">' + esc(h.pergunta) + '</button><span>' + esc(quando(h.em)) + '</span></li>';
    }).join('');
  }

  function mostrar(r) {
    var h = '';
    if (r.entendi) h += '<div class="pq-entendi">Entendi: ' + esc(r.entendi) + (r.titulo ? ' · consulta “' + esc(r.titulo) + '”' : '') + '</div>';
    h += '<p class="pq-resposta">' + esc(r.resposta) + '</p>';
    if (!r.consulta) {
      h += '<div class="pq-nota">Tente uma destas:</div><div class="pq-chips">' + (r.sugestoes || []).map(function (s) { return '<button type="button" class="pq-chip" data-pq="' + esc(s) + '">' + esc(s) + '</button>'; }).join('') + '</div>';
      saida.innerHTML = h; saida.hidden = false; return;
    }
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
    h += '<p class="pq-nota">Os números e a tabela vêm direto do sistema. O texto acima é da IA e pode errar: na dúvida, vale a tabela.</p>';
    saida.innerHTML = h; saida.hidden = false;
  }

  function perguntar(texto) {
    texto = String(texto || '').trim();
    if (ocupado || !texto) return;
    ocupado = true; botao.disabled = true; botao.textContent = 'Consultando…';
    saida.hidden = false; saida.innerHTML = '<div class="pq-nota">Procurando a resposta nos dados do ERP…</div>';
    api('/api/ia/perguntar', 'POST', { pergunta: texto })
      .then(function (r) { mostrar(r); return api('/api/ia/perguntar').then(function (d) { historico(d.historico); }); })
      .catch(function (e) {
        var msg = e.code === 'IA_DESLIGADA' || e.code === 'IA_INDISPONIVEL' ? 'A IA está fora do ar agora. Tente de novo em alguns minutos.' : e.message;
        saida.innerHTML = '<div class="pq-erro">' + esc(msg) + '</div>';
      })
      .then(function () { ocupado = false; botao.disabled = false; botao.textContent = 'Perguntar'; });
  }

  form.addEventListener('submit', function (ev) { ev.preventDefault(); perguntar(campo.value); });
  campo.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); perguntar(campo.value); } });
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-pq]');
    if (!b) return;
    campo.value = b.getAttribute('data-pq');
    perguntar(campo.value);
  });

  api('/api/ia/perguntar').then(function (d) { chips(d.sugestoes); historico(d.historico); })
    .catch(function () { chips(['Quais contratos vencem nos próximos 30 dias?', 'Qual é o MRR por tipo de contrato?']); });
  campo.focus();
})();
