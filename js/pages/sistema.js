/* Configurações do sistema (só superadmin): custo/hora, agenda, alertas e WhatsApp oficial.
   Os valores vão para /api/config-sistema; tokens nunca voltam do servidor (só "definido"). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var itens = [];
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function api(url, metodo, corpo) {
    return fetch(url, { method: metodo || 'GET', headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!j.success) throw new Error(j.error || 'Falhou (HTTP ' + r.status + ')'); return j.data; }); });
  }
  function quando(d) { if (!d) return ''; var x = new Date(String(d).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(d) ? '' : 'Z')); return isNaN(x) ? '' : x.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
  var ORIGEM = { tela: 'salvo aqui', env: 'do .env', padrao: 'padrão' };

  function campo(it) {
    var id = 'cs_' + it.chave, entrada;
    if (it.tipo === 'booleano') {
      entrada = '<select class="form-input" id="' + id + '" data-chave="' + it.chave + '" data-atual="' + esc(it.valor) + '">'
        + '<option value="false"' + (it.valor !== 'true' ? ' selected' : '') + '>Desligado</option>'
        + '<option value="true"' + (it.valor === 'true' ? ' selected' : '') + '>Ligado</option></select>';
    } else if (it.tipo === 'segredo') {
      entrada = '<input class="form-input" type="password" autocomplete="new-password" spellcheck="false" id="' + id + '" data-chave="' + it.chave + '" data-atual=""'
        + ' placeholder="' + (it.definido ? 'Definido — deixe em branco para manter' : 'Vazio — cole o valor') + '">';
    } else {
      var modo = it.tipo === 'numero' ? 'decimal' : (it.tipo === 'inteiro' || it.tipo === 'digitos' ? 'numeric' : 'text');
      entrada = '<input class="form-input" type="text" inputmode="' + modo + '" spellcheck="false" id="' + id + '" data-chave="' + it.chave + '" data-atual="' + esc(it.valor) + '" value="' + esc(it.valor) + '"'
        + (it.padrao ? ' placeholder="padrão: ' + esc(it.padrao) + '"' : '') + '>';
    }
    var meta = '<span class="cs-origem ' + it.origem + '">' + ORIGEM[it.origem] + '</span>';
    if (it.tipo === 'segredo') meta += '<span>' + (it.definido ? 'definido' : 'vazio') + '</span>';
    if (it.origem === 'tela') meta += '<span>' + esc(it.atualizado_por || '') + ' · ' + quando(it.atualizado_em) + '</span>'
      + '<button type="button" class="cs-link" data-voltar="' + it.chave + '">voltar ao .env</button>';
    return '<div class="cs-campo"><div><label for="' + id + '">' + esc(it.rotulo) + '</label><div class="cs-ajuda">' + esc(it.ajuda) + '</div></div>'
      + '<div class="cs-valor">' + entrada + '<div class="cs-meta">' + meta + '</div></div></div>';
  }

  function render() {
    var grupos = [];
    itens.forEach(function (it) { if (grupos.indexOf(it.grupo) < 0) grupos.push(it.grupo); });
    $('csGrupos').innerHTML = grupos.map(function (g, n) {
      var lista = itens.filter(function (it) { return it.grupo === g; });
      var zap = lista.some(function (it) { return /^WHATSAPP_/.test(it.chave); });
      return '<section class="card cs-card" data-grupo="' + n + '" data-grupo-nome="' + esc(g) + '"><h2>' + esc(g) + '</h2>' + lista.map(campo).join('')
        + (zap ? '<div id="csToken" class="cs-token" hidden></div>' : '')
        + '<div class="cs-acoes"><button type="button" class="btn btn-primary btn-sm" data-salvar="' + n + '">Salvar</button>'
        + (zap ? '<button type="button" class="btn btn-ghost btn-sm" data-gerar-token>Gerar token de verificação</button>'
          + '<button type="button" class="btn btn-ghost btn-sm" data-testar-zap>Testar conexão com a Meta</button>' : '')
        + '<span class="cs-msg" data-msg="' + n + '"></span></div></section>';
    }).join('');
  }

  var ORIGEM_CUSTO = { rh: 'salário do RH', fixo: 'custo/hora fixo (RH)', padrao: 'padrão da empresa' };
  function brl(v) { return v ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—'; }
  /* Custo/hora calculado de cada técnico (sem salário): conferência depois de mexer nos parâmetros. */
  function custos() {
    var alvo = document.querySelector('[data-grupo-nome="Custo da mão de obra"]');
    if (!alvo) return;
    api('/api/config-sistema/custos-tecnicos').then(function (d) {
      var linhas = d.tecnicos.map(function (t) {
        var nome = t.colaborador_id ? '<a href="rh-colaborador.html?id=' + encodeURIComponent(t.colaborador_id) + '">' + esc(t.nome) + '</a>' : esc(t.nome);
        var origem = t.no_rh ? ORIGEM_CUSTO[t.origem] : 'sem ficha no RH — usa o padrão';
        return '<tr><td>' + nome + '</td><td>' + esc([t.cargo, t.tipo_contrato === 'Estagio' ? 'Estágio' : t.tipo_contrato].filter(Boolean).join(' · ') || '—') + '</td><td class="n">' + String(t.jornada).replace('.', ',') + ' h</td><td class="n">' + brl(t.custo_hora) + '</td><td>' + esc(origem) + '</td></tr>';
      }).join('');
      var box = document.createElement('div');
      box.className = 'cs-custos';
      box.innerHTML = '<h3>Custo por hora de cada técnico (calculado agora)</h3>'
        + (linhas ? '<div class="cs-rolagem"><table class="cs-tab"><thead><tr><th>Técnico</th><th>Cargo · contrato</th><th class="n">Jornada</th><th class="n">Custo/hora</th><th>Origem</th></tr></thead><tbody>' + linhas + '</tbody></table></div>'
          : '<p class="cs-ajuda">Nenhum técnico ativo.</p>')
        + '<p class="cs-ajuda">Para individualizar: na ficha do colaborador no RH, ligue o acesso ao ERP (usuário do técnico) e preencha salário, jornada e, se quiser, custo extra ou custo/hora fixo. O salário não aparece aqui nem no painel executivo.</p>';
      var velho = alvo.querySelector('.cs-custos'); if (velho) velho.remove();
      alvo.insertBefore(box, alvo.querySelector('.cs-acoes').nextSibling);
    }).catch(function () { /* tabela é só conferência */ });
  }

  function msg(n, texto, ok) { var el = document.querySelector('[data-msg="' + n + '"]'); if (el) { el.textContent = texto; el.className = 'cs-msg ' + (ok ? 'ok' : 'erro'); } }

  function carregar() {
    return api('/api/config-sistema').then(function (d) { itens = d; $('csErro').hidden = true; render(); custos(); })
      .catch(function (e) {
        $('csGrupos').innerHTML = '';
        $('csErro').hidden = false;
        $('csErro').textContent = /permiss|Acesso|403|negad/i.test(e.message) ? 'Só o Super Admin altera as configurações do sistema.' : 'Não foi possível carregar: ' + e.message;
      });
  }

  function salvar(n) {
    var sec = document.querySelector('[data-grupo="' + n + '"]');
    var valores = {}, mudou = 0;
    sec.querySelectorAll('[data-chave]').forEach(function (el) {
      var v = String(el.value || '').trim();
      if (v && v !== el.getAttribute('data-atual')) { valores[el.getAttribute('data-chave')] = v; mudou++; }
    });
    if (!mudou) { msg(n, 'Nada mudou.', true); return; }
    var botao = sec.querySelector('[data-salvar]'); botao.disabled = true;
    var aviso = document.querySelector('[data-msg="' + n + '"]'); if (aviso) { aviso.textContent = 'Salvando…'; aviso.className = 'cs-msg'; }
    api('/api/config-sistema', 'PUT', { valores: valores })
      .then(function (r) { return carregar().then(function () { msg(n, r.salvas.length + ' configuração(ões) salva(s). Já está valendo.', true); }); })
      .catch(function (e) { msg(n, e.message, false); botao.disabled = false; });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-salvar')) return salvar(b.getAttribute('data-salvar'));
    if (b.hasAttribute('data-voltar')) {
      if (!b.classList.contains('confirmar')) { b.classList.add('confirmar'); b.textContent = 'confirmar: voltar ao .env?'; setTimeout(function () { b.classList.remove('confirmar'); b.textContent = 'voltar ao .env'; }, 4000); return; }
      var grupo = b.closest('[data-grupo]').getAttribute('data-grupo');
      return api('/api/config-sistema/' + encodeURIComponent(b.getAttribute('data-voltar')), 'DELETE')
        .then(function () { return carregar().then(function () { msg(grupo, 'Voltou ao valor do .env.', true); }); })
        .catch(function (e) { msg(grupo, e.message, false); });
    }
    var sec = b.closest('[data-grupo]'), n = sec && sec.getAttribute('data-grupo');
    if (b.hasAttribute('data-gerar-token')) {
      var definido = itens.some(function (it) { return it.chave === 'WHATSAPP_VERIFY_TOKEN' && it.definido; });
      if (definido && !b.classList.contains('confirmar')) { b.classList.add('confirmar'); b.textContent = 'Já existe um token. Gerar outro?'; return; }
      b.classList.remove('confirmar'); b.textContent = 'Gerar token de verificação';
      return api('/api/config-sistema/whatsapp/verify-token', 'POST', {}).then(function (r) {
        var box = $('csToken'); box.hidden = false;
        box.innerHTML = '<strong>Cole na Meta agora</strong> (WhatsApp → Configuração → Webhook) — este token não será mostrado de novo.<br>URL de callback: '
          + esc(r.url_callback) + '<br>Token de verificação: ' + esc(r.token);
        return carregar().then(function () { var bx = $('csToken'); if (bx) { bx.hidden = false; bx.innerHTML = box.innerHTML; } msg(n, 'Token gerado e salvo.', true); });
      }).catch(function (e) { msg(n, e.message, false); });
    }
    if (b.hasAttribute('data-testar-zap')) {
      msg(n, 'Consultando a Meta…', true);
      return api('/api/config-sistema/whatsapp/testar', 'POST', {})
        .then(function (r) { msg(n, 'Conectado: ' + (r.nome || '') + ' ' + (r.numero || '') + (r.qualidade ? ' (qualidade ' + r.qualidade + ')' : ''), true); })
        .catch(function (e) { msg(n, e.message, false); });
    }
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', carregar); else carregar();
})();
