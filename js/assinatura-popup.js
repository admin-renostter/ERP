/* Pop-up de leitura e assinatura do ERP (assinatura eletrônica própria).
   AssinaturaPopup.abrir(id, { aoFechar }) — lê o documento, exige rolar até o fim, confirma por código enviado ao e-mail
   e assina na mesma janela. Se o mesmo usuário também for o próximo signatário, o pop-up segue para a vez dele. */
(function () {
  'use strict';
  function api(metodo, caminho, corpo) {
    var opt = { method: metodo, headers: { Accept: 'application/json' } };
    if (corpo !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(corpo); }
    return fetch('/api/assinaturas' + caminho, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || j.success === false) throw new Error(j.error || ('Falhou (HTTP ' + r.status + ')'));
        return j.data;
      });
    });
  }
  function el(tag, cls, texto) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (texto != null) e.textContent = texto;
    return e;
  }
  // "# " título, "## " subtítulo, "- " item, linha em branco separa parágrafos. Sempre via textContent.
  function desenharTexto(alvo, conteudo) {
    var lista = null;
    String(conteudo || '').split('\n').forEach(function (bruta) {
      var l = bruta.replace(/\s+$/, '');
      if (/^[-*] /.test(l)) {
        if (!lista) { lista = el('ul'); alvo.appendChild(lista); }
        lista.appendChild(el('li', null, l.slice(2)));
        return;
      }
      lista = null;
      if (l.indexOf('# ') === 0) alvo.appendChild(el('h3', null, l.slice(2)));
      else if (l.indexOf('## ') === 0) alvo.appendChild(el('h4', null, l.slice(3)));
      else if (l.trim()) alvo.appendChild(el('p', null, l));
    });
  }
  function dataBR(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function baixarPdf(id, nome) {
    return fetch('/api/assinaturas/' + encodeURIComponent(id) + '/pdf').then(function (r) {
      if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || 'Não consegui baixar o PDF.'); });
      return r.blob();
    }).then(function (blob) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (nome || 'documento') + '-assinado.pdf';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    });
  }

  function abrir(id, opcoes) {
    opcoes = opcoes || {};
    var fundo = el('div', 'as-fundo');
    fundo.setAttribute('role', 'dialog'); fundo.setAttribute('aria-modal', 'true');
    var janela = el('div', 'as-janela'); fundo.appendChild(janela);
    var ultimoFoco = document.activeElement;
    function fechar() {
      fundo.remove(); document.removeEventListener('keydown', tecla);
      if (ultimoFoco && ultimoFoco.focus) ultimoFoco.focus();
      if (opcoes.aoFechar) opcoes.aoFechar();
    }
    function tecla(e) { if (e.key === 'Escape') fechar(); }
    document.addEventListener('keydown', tecla);
    fundo.addEventListener('mousedown', function (e) { if (e.target === fundo) fechar(); });
    document.body.appendChild(fundo);

    function carregar() {
      janela.textContent = '';
      janela.appendChild(el('div', 'as-texto', 'Abrindo o documento…'));
      api('GET', '/' + encodeURIComponent(id)).then(desenhar).catch(function (e) {
        janela.textContent = '';
        var t = el('div', 'as-texto'); t.appendChild(el('p', 'as-estado erro', e.message));
        var b = el('button', 'btn btn-ghost btn-sm', 'Fechar'); b.type = 'button'; b.addEventListener('click', fechar);
        t.appendChild(b); janela.appendChild(t);
      });
    }

    function desenhar(d) {
      janela.textContent = '';
      var topo = el('div', 'as-topo');
      var h = el('h2', null, d.titulo);
      h.appendChild(el('small', null, 'Versão ' + d.versao + ' · ' + (d.status === 'concluido' ? 'assinado por todos' : d.status === 'aguardando' ? 'aguardando assinaturas' : d.status)));
      topo.appendChild(h);
      var x = el('button', 'as-fechar', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Fechar'); x.addEventListener('click', fechar);
      topo.appendChild(x); janela.appendChild(topo);

      var texto = el('div', 'as-texto'); texto.tabIndex = 0;
      desenharTexto(texto, d.conteudo);
      janela.appendChild(texto);

      var rod = el('div', 'as-rodape'); janela.appendChild(rod);
      var assin = el('div', 'as-assin');
      d.signatarios.forEach(function (s) {
        var l = el('span', s.status === 'assinado' ? 'feito' : '', s.ordem + '. ' + (s.papel || 'Signatário') + ' — ' + s.nome + ': ' + (s.status === 'assinado' ? 'assinado em ' + dataBR(s.assinado_em) : 'aguardando'));
        assin.appendChild(l);
      });
      rod.appendChild(assin);
      var msg = el('div', 'as-estado'); rod.appendChild(msg);
      var botoes = el('div', 'as-botoes'); 

      function botao(rotulo, cls, fn) {
        var b = el('button', cls, rotulo); b.type = 'button'; b.addEventListener('click', fn); botoes.appendChild(b); return b;
      }

      if (d.status === 'concluido') {
        msg.textContent = 'Todas as assinaturas foram feitas. Código de verificação: ' + (d.codigo_verificacao || '');
        msg.className = 'as-estado ok';
        if (d.tem_pdf) botao('Baixar PDF assinado', 'btn btn-primary btn-sm', function () { baixarPdf(id, d.titulo.replace(/[^A-Za-z0-9]+/g, '-')).catch(function (e) { msg.textContent = e.message; msg.className = 'as-estado erro'; }); });
        botao('Fechar', 'btn btn-ghost btn-sm', fechar);
        rod.appendChild(botoes); return;
      }
      if (!d.minha_vez) {
        msg.textContent = d.status === 'aguardando' ? (d.envolvido ? 'Ainda não é a sua vez: aguarde a assinatura anterior.' : 'Você pode ler este documento, mas não é signatário dele.') : 'Documento sem assinaturas em andamento.';
        botao('Fechar', 'btn btn-ghost btn-sm', fechar);
        rod.appendChild(botoes); return;
      }

      // É a vez do usuário: leitura até o fim → código → assinatura.
      var form = el('div'); form.hidden = true; form.style.display = 'none';
      var campos = el('div', 'as-campos');
      var lc = el('label', null, 'Código do e-mail'); var inCodigo = el('input', 'codigo'); inCodigo.type = 'text'; inCodigo.inputMode = 'numeric'; inCodigo.maxLength = 6; inCodigo.autocomplete = 'one-time-code'; inCodigo.id = 'asCodigo'; lc.appendChild(inCodigo);
      var ln = el('label', null, 'Seu nome completo'); var inNome = el('input'); inNome.type = 'text'; inNome.id = 'asNome'; inNome.autocomplete = 'name'; ln.appendChild(inNome);
      campos.appendChild(lc); campos.appendChild(ln); form.appendChild(campos);
      var ciente = el('label', 'as-ciente'); var ck = el('input'); ck.type = 'checkbox'; ck.id = 'asCiente';
      ciente.appendChild(ck); ciente.appendChild(el('span', null, 'Li o documento inteiro e concordo. Sei que esta é uma assinatura eletrônica, confirmada por código enviado ao meu e-mail.'));
      form.appendChild(ciente);
      rod.insertBefore(form, msg);

      var bCodigo = botao('Pedir código por e-mail', 'btn btn-ghost btn-sm', pedir);
      var bAssinar = botao('Assinar', 'btn btn-primary btn-sm', assinar);
      botao('Agora não', 'btn btn-ghost btn-sm', fechar);
      rod.appendChild(botoes);
      bCodigo.disabled = true; bAssinar.disabled = true;
      var leu = !!d.ja_li; var codigoPedido = false; var gravando = false;

      function atualizar() { bCodigo.disabled = !leu; bAssinar.disabled = !(leu && codigoPedido); }
      function marcarLeitura() {
        if (leu || gravando) return; gravando = true;
        api('POST', '/' + encodeURIComponent(id) + '/leitura').then(function () { leu = true; msg.textContent = 'Leitura registrada. Peça o código para assinar.'; msg.className = 'as-estado ok'; atualizar(); })
          .catch(function (e) { msg.textContent = e.message; msg.className = 'as-estado erro'; })
          .then(function () { gravando = false; });
      }
      function noFim() { return texto.scrollTop + texto.clientHeight >= texto.scrollHeight - 6; }
      msg.textContent = d.ja_li ? 'Leitura já registrada. Peça o código para assinar.' : 'Role o texto até o fim para liberar a assinatura.';
      texto.addEventListener('scroll', function () { if (noFim()) marcarLeitura(); });
      setTimeout(function () { if (texto.scrollHeight <= texto.clientHeight + 2) marcarLeitura(); }, 150);
      atualizar();

      function pedir() {
        bCodigo.disabled = true; msg.className = 'as-estado'; msg.textContent = 'Enviando o código…';
        api('POST', '/' + encodeURIComponent(id) + '/codigo').then(function (r) {
          codigoPedido = true; form.hidden = false; form.style.display = 'grid'; form.style.gap = '10px';
          msg.textContent = 'Código enviado para ' + r.enviado_para + ' (vale ' + r.validade_min + ' min). Digite-o abaixo.'; msg.className = 'as-estado ok';
          inCodigo.focus(); atualizar();
        }).catch(function (e) { msg.textContent = e.message; msg.className = 'as-estado erro'; }).then(function () { bCodigo.disabled = !leu; });
      }
      function assinar() {
        bAssinar.disabled = true; msg.className = 'as-estado'; msg.textContent = 'Registrando a assinatura…';
        api('POST', '/' + encodeURIComponent(id) + '/assinar', { codigo: inCodigo.value.trim(), nome: inNome.value.trim(), concordo: ck.checked })
          .then(function (r) {
            if (r.minha_vez) { carregar(); return; } // o mesmo usuário também é o próximo signatário
            desenhar(r);
          })
          .catch(function (e) { msg.textContent = e.message; msg.className = 'as-estado erro'; bAssinar.disabled = false; });
      }
    }
    carregar();
  }

  window.AssinaturaPopup = { abrir: abrir, api: api, baixarPdf: baixarPdf, dataBR: dataBR };
})();
