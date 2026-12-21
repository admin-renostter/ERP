/* Verificação pública de documento assinado no ERP: código e/ou SHA-256 do PDF (calculado aqui, o arquivo não é enviado). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var q = (location.search.match(/[?&]c=([0-9A-Za-z-]{16,19})/) || [])[1];
  if (q) $('codigo').value = q.toUpperCase();

  function mascara() {
    var v = $('codigo').value.toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 16);
    $('codigo').value = v.replace(/(.{4})/g, '$1-').replace(/-$/, '');
  }
  $('codigo').addEventListener('input', mascara);

  function dataBR(iso) {
    try { return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }); } catch (e) { return String(iso || ''); }
  }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function mostrar(classe, titulo, linhas) {
    var r = $('resultado'); r.hidden = false; r.className = 'resultado ' + classe;
    r.textContent = '';
    var h = document.createElement('h2'); h.textContent = titulo; r.appendChild(h);
    if (linhas && linhas.length) {
      var dl = document.createElement('dl');
      linhas.forEach(function (l) {
        var dt = document.createElement('dt'); dt.textContent = l[0]; var dd = document.createElement('dd'); dd.textContent = l[1];
        dl.appendChild(dt); dl.appendChild(dd);
      });
      r.appendChild(dl);
    }
  }

  $('form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    $('erro').textContent = ''; $('resultado').hidden = true;
    var codigo = $('codigo').value.replace(/[^0-9A-Fa-f]/g, '');
    var arq = $('arquivo').files && $('arquivo').files[0];
    if (!codigo && !arq) { $('erro').textContent = 'Digite o código de verificação ou escolha o arquivo PDF.'; return; }
    if (codigo && codigo.length !== 16) { $('erro').textContent = 'O código tem 16 letras e números (ex.: 1A2B-3C4D-5E6F-7A8B).'; return; }
    var btn = $('enviar'); btn.disabled = true; btn.textContent = 'Conferindo…';
    try {
      var corpo = {};
      if (codigo) corpo.codigo = codigo;
      if (arq) {
        if (!(window.crypto && crypto.subtle)) throw new Error('Este navegador não calcula o hash do arquivo. Confira só pelo código.');
        corpo.sha256 = hex(await crypto.subtle.digest('SHA-256', await arq.arrayBuffer()));
      }
      var r = await fetch('/api/verificar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), cache: 'no-store' });
      var j = await r.json().catch(function () { return {}; });
      if (!r.ok || !j.success) throw new Error(j.error || 'Não foi possível conferir agora. Tente de novo.');
      var d = j.data;
      if (!d.autentico) { mostrar('nao', 'Documento não encontrado', [['O que fazer', 'Confira o código digitado ou use o PDF original. Se continuar assim, fale com a Renostter.']]); return; }
      var linhas = [['Concluído em', dataBR(d.concluido_em)], ['Assinaturas', String(d.assinaturas)], ['Trilha de auditoria', d.trilha_integra ? 'íntegra' : 'com divergência: avise a Renostter']];
      if (d.arquivo_confere === true) linhas.push(['Arquivo enviado', 'é exatamente o documento guardado']);
      if (d.arquivo_confere === false) { mostrar('nao', 'O arquivo não confere com este código', linhas); return; }
      mostrar('ok', corpo.sha256 && !codigo ? 'Este arquivo é um documento autêntico' : 'Documento autêntico', linhas);
    } catch (e) { $('erro').textContent = e.message; }
    finally { btn.disabled = false; btn.textContent = 'Conferir'; }
  });
  if (q && $('codigo').value) $('form').dispatchEvent(new Event('submit', { cancelable: true }));
})();
