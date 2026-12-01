/* Onda 2 - admin/contrato.html: ART e responsável técnico do PMOC + relatórios das visitas (também no portal). */
(function () {
  'use strict';
  var id = new URLSearchParams(location.search).get('id');
  if (!id) return;
  var caixa = null, dados = null, editando = false, msg = null, ocupado = false, papel = null;
  try { papel = (JSON.parse(sessionStorage.getItem('rcrm_session') || 'null') || {}).role; } catch (e) { papel = null; }
  var podeEditar = ['admin', 'superadmin'].indexOf(papel) >= 0;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function dataBr(s) { return s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—'; }
  function api(url, corpo) {
    return fetch('/api/pmoc-visitas' + url, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || j.success === false) throw new Error(j.error || 'Não foi possível concluir.'); return j.data; }); });
  }
  function abrirPdf(docId) {
    var aba = window.open('', '_blank');
    fetch('/api/pmoc-visitas/documento/' + encodeURIComponent(docId) + '/pdf').then(function (r) { if (!r.ok) throw new Error(); return r.blob(); })
      .then(function (b) { var u = URL.createObjectURL(b); if (aba) aba.location = u; else location.href = u; })
      .catch(function () { if (aba) aba.close(); msg = { texto: 'Não foi possível abrir o documento.', erro: true }; render(); });
  }

  function render() {
    var r = dados.responsavel || {}, vencida = r.art_validade && r.art_validade < new Date().toISOString().slice(0, 10);
    var h = '<h3 style="margin:0 0 4px">PMOC: responsável técnico, ART e relatórios</h3>'
      + '<p class="legenda" style="margin:0 0 10px">O relatório de cada visita é gerado quando o chamado é resolvido e aparece, junto com a ART, no portal do cliente.</p>';
    if (editando) {
      h += '<div class="campos" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px">'
        + '<label>Responsável técnico<input id="art-rt" maxlength="120" value="' + esc(r.nome || '') + '"></label>'
        + '<label>Registro (CREA/CFT)<input id="art-reg" maxlength="60" value="' + esc(r.registro || '') + '"></label>'
        + '<label>Número da ART<input id="art-num" maxlength="60" value="' + esc(r.art || '') + '"></label>'
        + '<label>Válida até<input id="art-val" type="date" value="' + esc(r.art_validade || '') + '"></label>'
        + '<label>PDF da ART (até 5 MB)<input id="art-pdf" type="file" accept="application/pdf"></label></div>'
        + '<div style="display:flex;gap:8px;margin-top:10px"><button class="btn" data-art="salvar">Salvar ART</button><button class="btn sec" data-art="cancelar">Cancelar</button></div>';
    } else {
      h += '<p style="margin:0">' + (r.nome ? '<b>' + esc(r.nome) + '</b>' + (r.registro ? ' (' + esc(r.registro) + ')' : '') + ' · ART <b>' + esc(r.art || '—') + '</b>'
        + (r.art_validade ? ' · válida até <span style="color:' + (vencida ? 'var(--red)' : 'inherit') + '">' + dataBr(r.art_validade) + (vencida ? ' (vencida)' : '') + '</span>' : '') : '<span style="color:var(--orange)">ART e responsável técnico não cadastrados.</span>') + '</p>'
        + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">'
        + (dados.art ? '<button class="btn sec pq" data-pdf="' + esc(dados.art.id) + '">Abrir PDF da ART</button>' : '')
        + (podeEditar ? '<button class="btn sec pq" data-art="editar">' + (r.nome ? 'Atualizar ART' : 'Cadastrar ART') + '</button>' : '') + '</div>';
    }
    if (dados.relatorios.length) {
      h += '<div class="itens" style="margin-top:12px"><table><thead><tr><th>Visita</th><th>Relatório</th><th></th></tr></thead><tbody>'
        + dados.relatorios.slice(0, 12).map(function (d) { return '<tr><td class="num" style="text-align:left">' + dataBr(d.visita) + '</td><td>' + esc(d.nome) + '</td><td><button class="btn sec pq" data-pdf="' + esc(d.id) + '">Abrir</button></td></tr>'; }).join('')
        + '</tbody></table></div>';
    }
    if (msg) h += '<p style="margin:8px 0 0;color:' + (msg.erro ? 'var(--red)' : 'var(--green)') + '">' + esc(msg.texto) + '</p>';
    caixa.innerHTML = h;
  }

  function lerPdf(input) {
    return new Promise(function (ok, falha) {
      var f = input && input.files && input.files[0];
      if (!f) return ok(null);
      if (f.size > 5 * 1024 * 1024) return falha(new Error('O PDF da ART passa de 5 MB.'));
      var r = new FileReader();
      r.onload = function () { ok(String(r.result)); };
      r.onerror = function () { falha(new Error('Não foi possível ler o arquivo.')); };
      r.readAsDataURL(f);
    });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-art],[data-pdf]');
    if (!b || !caixa || !caixa.contains(b) || ocupado) return;
    if (b.dataset.pdf) return abrirPdf(b.dataset.pdf);
    var a = b.dataset.art;
    if (a === 'editar') { editando = true; msg = null; render(); }
    else if (a === 'cancelar') { editando = false; render(); }
    else if (a === 'salvar') {
      ocupado = true; msg = null;
      lerPdf(document.getElementById('art-pdf')).then(function (arquivo) {
        return api('/contrato/' + encodeURIComponent(id) + '/art', {
          rt_nome: document.getElementById('art-rt').value, rt_registro: document.getElementById('art-reg').value,
          art_numero: document.getElementById('art-num').value, art_validade: document.getElementById('art-val').value || null, arquivo_base64: arquivo,
        });
      }).then(function (d) { dados = d; editando = false; msg = { texto: 'ART salva.' }; render(); })
        .catch(function (e) { msg = { texto: e.message, erro: true }; render(); })
        .then(function () { ocupado = false; });
    }
  });

  function carregar() {
    api('/contrato/' + encodeURIComponent(id)).then(function (d) {
      dados = d;
      if (!caixa) {
        var vis = document.getElementById('visitas'), ref = document.querySelector('#conteudo');
        if (!vis && !ref) return;
        caixa = document.createElement('section');
        caixa.className = 'caixa';
        caixa.id = 'contratoPmoc';
        if (vis) vis.parentNode.insertBefore(caixa, vis.nextSibling); else ref.appendChild(caixa);
      }
      render();
    }).catch(function () { /* contrato sem acesso ao PMOC: segue sem o painel */ });
  }
  var tentativas = 0;
  (function esperar() {
    if (document.querySelector('#conteudo .grade, #conteudo h1') || tentativas++ > 40) setTimeout(carregar, 500); else setTimeout(esperar, 150);
  })();
})();
