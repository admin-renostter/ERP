/* Onda 2 - página pública de NPS (link de uso único enviado por e-mail ao encerrar o chamado). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var token = (location.hash.match(/[#&]t=([A-Za-z0-9_-]{20,})/) || [])[1] || '';
  // tira o token da barra de endereço (não fica no histórico nem em capturas de tela)
  try { if (token && history.replaceState) history.replaceState(null, '', location.pathname); } catch (e) { /* */ }
  var nps = null, nota = null;

  function fim(titulo, texto) {
    $('carregando').hidden = true; $('form').hidden = true; $('fim').hidden = false;
    if (titulo) $('fimTitulo').textContent = titulo;
    if (texto) $('fimTexto').textContent = texto;
  }

  function montarEscala() {
    var h = '';
    for (var i = 0; i <= 10; i++) {
      var cls = i <= 6 ? 'det' : i <= 8 ? 'neu' : 'pro';
      h += '<input type="radio" name="nps" id="n' + i + '" value="' + i + '" class="' + cls + '"><label for="n' + i + '">' + i + '</label>';
    }
    $('escala').innerHTML = h;
    $('escala').addEventListener('change', function (e) { nps = Number(e.target.value); $('erro').textContent = ''; });
    var e = '';
    for (var j = 1; j <= 5; j++) e += '<input type="radio" name="nota" id="s' + j + '" value="' + j + '"><label for="s' + j + '" aria-label="' + j + ' estrela' + (j > 1 ? 's' : '') + '">★</label>';
    $('estrelas').innerHTML = e;
    $('estrelas').addEventListener('change', function (ev) {
      nota = Number(ev.target.value);
      Array.prototype.forEach.call($('estrelas').querySelectorAll('label'), function (l, k) { l.classList.toggle('on', k < nota); });
    });
  }

  function api(method, corpo) {
    return Http.requisitar(method, '/api/avaliar/' + encodeURIComponent(token), corpo || null, { semSessao: true }).then(function (j) {
      j = j || {}; j.status = 200; return j;
    }, function (e) {
      if (!e.status) throw e; // sem conexao: quem chamou mostra "Sem conexao"
      var j = e.corpo || { success: false, error: e.message }; j.status = e.status; return j;
    });
  }

  if (!token) { fim('Link incompleto', 'Abra o link exatamente como chegou no seu e-mail.'); return; }
  montarEscala();
  api('GET').then(function (j) {
    if (!j.success) return fim('Link inválido', j.error || 'Este link de avaliação não é válido.');
    var d = j.data;
    if (d.respondido) return fim('Avaliação já enviada', 'Recebemos sua avaliação deste atendimento. Obrigado!');
    if (d.expirado) return fim('Link expirado', 'Este link de avaliação expirou. Se quiser falar com a gente, responda o e-mail.');
    $('contexto').textContent = 'Chamado ' + (d.chamado ? d.chamado + ' — ' : '') + d.titulo + (d.tecnico ? ' · técnico ' + d.tecnico : '');
    $('carregando').hidden = true; $('form').hidden = false;
  }).catch(function () { fim('Sem conexão', 'Não conseguimos carregar agora. Tente de novo em instantes.'); });

  $('form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (nps === null) { $('erro').textContent = 'Escolha uma nota de 0 a 10.'; return; }
    var b = $('enviar'); b.disabled = true; b.textContent = 'Enviando…';
    api('POST', { nps: nps, nota: nota, comentario: $('comentario').value }).then(function (j) {
      if (j.success) return fim(nps >= 9 ? 'Que bom que gostou!' : 'Obrigado pela sinceridade!',
        nps <= 6 ? 'Sua avaliação já chegou à equipe e vamos entrar em contato para resolver.' : null);
      if (j.code === 'JA_RESPONDIDO') return fim('Avaliação já enviada', 'Recebemos sua avaliação deste atendimento. Obrigado!');
      $('erro').textContent = j.error || 'Não foi possível enviar. Tente de novo.';
      b.disabled = false; b.textContent = 'Enviar avaliação';
    }).catch(function () { $('erro').textContent = 'Sem conexão. Tente de novo.'; b.disabled = false; b.textContent = 'Enviar avaliação'; });
  });
})();
