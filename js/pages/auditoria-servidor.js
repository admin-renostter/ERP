/* Auditoria — registro do servidor (login, RH, contratos, assinaturas).
 * Lê /api/auditoria; exporta CSV pelo servidor; "PDF" usa a impressão do navegador. */
(function () {
  'use strict';
  var API = '/api/auditoria';
  var pagina = 1;
  var $ = function (id) { return document.getElementById(id); };
  if (!$('servidorAudit')) return;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function dataHora(v) {
    var d = new Date(v);
    return isNaN(d) ? '' : d.toLocaleString('pt-BR');
  }
  function filtros() {
    var q = new URLSearchParams();
    var map = { acao: 'srvAcao', entidade: 'srvEntidade', busca: 'srvBusca', de: 'srvDe', ate: 'srvAte' };
    Object.keys(map).forEach(function (k) { var v = $(map[k]).value; if (v) q.set(k, v); });
    return q;
  }
  function resumo(detalhes) {
    if (!detalhes) return '';
    var t = String(detalhes);
    return t.length > 140 ? t.slice(0, 140) + '…' : t;
  }

  function carregar(p) {
    pagina = p || 1;
    var q = filtros(); q.set('pagina', String(pagina));
    $('srvLista').innerHTML = '<p style="color:var(--text-muted);padding:12px 0">Carregando…</p>';
    fetch(API + '?' + q.toString()).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.success) throw new Error('falha');
      var d = j.data;
      $('srvCount').textContent = '(' + d.total + ' registro' + (d.total === 1 ? '' : 's') + ')';
      if (!d.itens.length) { $('srvLista').innerHTML = '<p style="color:var(--text-muted);padding:12px 0">Nenhum registro para esses filtros.</p>'; }
      else {
        $('srvLista').innerHTML = '<table class="table" style="width:100%;font-size:0.85rem"><thead><tr>'
          + '<th>Data</th><th>Usuário</th><th>Ação</th><th>Entidade</th><th>IP</th><th>Detalhes</th></tr></thead><tbody>'
          + d.itens.map(function (l) {
            return '<tr><td style="white-space:nowrap">' + esc(dataHora(l.created_at)) + '</td>'
              + '<td>' + esc(l.user_name || l.user_id) + '</td>'
              + '<td><code>' + esc(l.acao) + '</code></td>'
              + '<td>' + esc(l.entidade || '') + (l.entidade_id ? ' <span style="color:var(--text-muted)">#' + esc(l.entidade_id) + '</span>' : '') + '</td>'
              + '<td>' + esc(l.ip_address || '') + '</td>'
              + '<td style="max-width:360px;word-break:break-word">' + esc(resumo(l.detalhes_json)) + '</td></tr>';
          }).join('') + '</tbody></table>';
      }
      var pg = $('srvPaginacao');
      pg.innerHTML = '';
      if (d.paginas > 1) {
        var ant = document.createElement('button'); ant.type = 'button'; ant.className = 'btn btn-ghost btn-sm'; ant.textContent = '‹ Anterior';
        ant.disabled = d.pagina <= 1; ant.addEventListener('click', function () { carregar(d.pagina - 1); });
        var txt = document.createElement('span'); txt.textContent = 'Página ' + d.pagina + ' de ' + d.paginas;
        var prox = document.createElement('button'); prox.type = 'button'; prox.className = 'btn btn-ghost btn-sm'; prox.textContent = 'Próxima ›';
        prox.disabled = d.pagina >= d.paginas; prox.addEventListener('click', function () { carregar(d.pagina + 1); });
        pg.appendChild(ant); pg.appendChild(txt); pg.appendChild(prox);
      }
    }).catch(function () {
      $('srvLista').innerHTML = '<p style="color:var(--text-muted);padding:12px 0">Não foi possível carregar o registro do servidor.</p>';
    });
  }

  function opcoes() {
    fetch(API + '/opcoes').then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.success) return;
      function preencher(id, lista) {
        var sel = $(id);
        lista.forEach(function (v) { var o = document.createElement('option'); o.value = v; o.textContent = v; sel.appendChild(o); });
      }
      preencher('srvAcao', j.data.acoes || []);
      preencher('srvEntidade', j.data.entidades || []);
    }).catch(function () { /* filtros ficam só com "todas" */ });
  }

  function exportar() {
    var q = filtros();
    fetch(API + '/exportar.csv?' + q.toString()).then(function (r) {
      if (!r.ok) throw new Error('falha');
      var cortada = r.headers.get('X-Auditoria-Cortada');
      return r.blob().then(function (b) { return { blob: b, cortada: cortada }; });
    }).then(function (x) {
      var url = URL.createObjectURL(x.blob);
      var a = document.createElement('a');
      a.href = url; a.download = 'auditoria-servidor.csv'; a.click();
      URL.revokeObjectURL(url);
      if (typeof toast === 'function') {
        toast('Auditoria exportada', x.cortada ? 'Exportados os ' + x.cortada + ' registros mais recentes; afine o período.' : 'CSV gerado com os filtros atuais.', x.cortada ? 'warning' : 'success');
      }
    }).catch(function () {
      if (typeof toast === 'function') toast('Erro na exportação', 'Não foi possível gerar o CSV.', 'error');
    });
  }

  $('srvAtualizar').addEventListener('click', function () { carregar(1); });
  ['srvAcao', 'srvEntidade', 'srvDe', 'srvAte'].forEach(function (id) { $(id).addEventListener('change', function () { carregar(1); }); });
  var tempo = null;
  $('srvBusca').addEventListener('input', function () { clearTimeout(tempo); tempo = setTimeout(function () { carregar(1); }, 400); });
  $('srvCsv').addEventListener('click', exportar);
  $('srvPdf').addEventListener('click', function () {
    document.body.classList.add('imprimindo-srv');
    var fim = function () { document.body.classList.remove('imprimindo-srv'); window.removeEventListener('afterprint', fim); };
    window.addEventListener('afterprint', fim);
    window.print();
  });

  opcoes();
  carregar(1);
})();
