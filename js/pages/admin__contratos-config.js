/* Contratos > Configuracoes (fase 1): tipos, servicos, clausulas e modelos com versao.
 * Sem atributos on*="" (CSP): todos os cliques passam por data-acao, tratados aqui. */
(function () {
  'use strict';
  const API = '/api/contratos-config';
  const LIMITE_MS = 20000;
  const estado = { tipos: [], servicos: [], clausulas: [], modelos: [], arquivados: {}, modeloAtual: null, versoes: [], editando: null };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const brl = (v) => (v == null || v === '' ? '' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const dataHora = (d) => { if (!d) return ''; const x = new Date(String(d).replace(' ', 'T') + (/[zZ+]/.test(String(d)) ? '' : 'Z')); return isNaN(x) ? String(d) : x.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
  const FREQ = { monthly: 'Mensal', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual', unique: 'Pagamento único' };
  const UNIDADES = { unidade: 'Unidade', aparelho: 'Por aparelho', btu: 'Por BTU', visita: 'Por visita', mes: 'Mensal', m2: 'Por m²', hora: 'Por hora' };

  function toast(msg, erro) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'aviso-toast show' + (erro ? ' err' : '');
    clearTimeout(t._t);
    t._t = setTimeout(() => { t.className = 'aviso-toast'; }, 4000);
  }

  async function api(caminho, opts = {}) {
    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), LIMITE_MS);
    let r;
    try {
      r = await fetch(API + caminho, { ...opts, signal: ctrl.signal, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'O servidor demorou mais de 20 segundos. Tente de novo.' : 'Sem conexão com o servidor.');
    } finally { clearTimeout(tm); }
    let j = {};
    try { j = await r.json(); } catch { /* sem corpo */ }
    if (r.status === 401) {
      mostrarErroGeral('Sua sessão expirou. <a href="/crm/" style="color:inherit;font-weight:700">Entrar de novo</a>');
      throw new Error('Sessão expirada.');
    }
    if (r.status === 403 && !j.code) throw new Error('Seu acesso não permite esta ação.');
    if (!r.ok || j.success === false) throw new Error(j.error || 'Erro ' + r.status);
    return j.data;
  }

  function mostrarErroGeral(html) { const e = $('erroGeral'); e.innerHTML = html; e.hidden = false; }

  /* ---------- abas ---------- */
  function abrirAba(aba) {
    document.querySelectorAll('[role="tab"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.aba === aba)));
    document.querySelectorAll('[role="tabpanel"]').forEach((p) => { p.hidden = p.id !== 'aba-' + aba; });
    try { localStorage.setItem('contratosConfigAba', aba); } catch (_) {}
    if (aba === 'modelos') carregarModelos(); else carregar(aba);
  }

  /* ---------- tipos, servicos, clausulas ---------- */
  async function carregar(cad) {
    const corpo = $('lista-' + cad);
    try {
      estado[cad] = await api('/' + cad + (estado.arquivados[cad] ? '?arquivados=1' : ''));
      if (cad === 'tipos' && !estado.modelos.length) estado.modelos = await api('/modelos').catch(() => []);
      corpo.innerHTML = estado[cad].length ? estado[cad].map(LINHAS[cad]).join('') : `<tr><td colspan="8" class="vazio">Nada cadastrado.</td></tr>`;
    } catch (e) {
      corpo.innerHTML = `<tr><td colspan="8" class="vazio">${esc(e.message)}</td></tr>`;
    }
  }

  const situacao = (x) => x.ativo ? '<span class="pill ativo">Ativo</span>' : '<span class="pill arq">Arquivado</span>';
  const botoes = (cad, x) => `<div class="acoes"><button class="btn sec pq" data-acao="editar" data-cad="${cad}" data-slug="${esc(x.slug)}">Editar</button>`
    + `<button class="btn ${x.ativo ? 'perigo' : 'sec'} pq" data-acao="ativo" data-cad="${cad}" data-slug="${esc(x.slug)}" data-valor="${x.ativo ? 0 : 1}">${x.ativo ? 'Arquivar' : 'Reativar'}</button></div>`;
  const nomeModelo = (slug) => (estado.modelos.find((m) => m.slug === slug) || {}).nome || slug || 'Modelo-base';

  const LINHAS = {
    tipos: (t) => `<tr><td><strong>${esc(t.nome)}</strong><div class="slug">${esc(t.slug)}</div></td>
      <td class="num">${t.valor_padrao != null ? esc(brl(t.valor_padrao)) : '<span class="sem-preco">Definir</span>'}</td>
      <td class="num">${esc(t.sla_resposta_horas)} h / ${esc(t.sla_resolucao_horas)} h</td>
      <td class="num">${esc(t.vigencia_meses)} meses${t.renovacao_automatica ? ' · renova' : ''}</td>
      <td>${esc(nomeModelo(t.template_slug))}</td>
      <td>${t.assinatura === 'manual' ? 'Papel' : 'Autentique'}</td>
      <td>${situacao(t)}</td><td>${botoes('tipos', t)}</td></tr>`,
    servicos: (s) => `<tr><td><strong>${esc(s.nome)}</strong><div class="slug">${esc(s.slug)}</div></td>
      <td>${esc(UNIDADES[s.unidade] || s.unidade)}</td>
      <td class="num">${s.preco_base != null ? esc(brl(s.preco_base)) : '<span class="sem-preco">Definir preço</span>'}</td>
      <td class="num">${esc(s.desconto_max_pct)}%</td><td>${esc(s.periodicidade || '')}</td>
      <td>${situacao(s)}</td><td>${botoes('servicos', s)}</td></tr>`,
    clausulas: (c) => `<tr><td><strong>${esc(c.titulo)}</strong><div class="slug">{{clausula.${esc(c.slug)}}}</div></td>
      <td>${esc(c.categoria)}</td><td class="num">v${esc(c.versao)}</td><td>${c.obrigatoria ? 'Sim' : 'Não'}</td>
      <td>${situacao(c)}</td><td>${botoes('clausulas', c)}</td></tr>`,
  };

  /* ---------- formulario ---------- */
  const campo = (rotulo, nome, valor, extra = '') => `<label${extra.includes('cheio') ? ' class="cheio"' : ''}>${esc(rotulo)}<input name="${nome}" value="${esc(valor == null ? '' : valor)}" ${extra.replace('cheio', '')}></label>`;
  const marca = (rotulo, nome, ligado) => `<label class="check cheio"><input type="checkbox" name="${nome}" ${ligado ? 'checked' : ''}> ${esc(rotulo)}</label>`;
  const opcoes = (mapa, atual) => Object.entries(mapa).map(([v, r]) => `<option value="${esc(v)}" ${v === atual ? 'selected' : ''}>${esc(r)}</option>`).join('');

  const FORMS = {
    tipos: (t = {}) => campo('Nome', 'nome', t.nome, 'required maxlength="120" cheio')
      + campo('Identificador (não muda depois)', 'slug', t.slug, (t.slug ? 'readonly ' : '') + 'placeholder="gerado a partir do nome" pattern="[a-z0-9][a-z0-9_-]{1,59}"')
      + campo('Valor padrão (R$/mês)', 'valor_padrao', t.valor_padrao, 'inputmode="decimal"')
      + campo('SLA de resposta (horas)', 'sla_resposta_horas', t.sla_resposta_horas ?? 24, 'type="number" min="1" max="720"')
      + campo('SLA de solução (horas)', 'sla_resolucao_horas', t.sla_resolucao_horas ?? 72, 'type="number" min="1" max="2160"')
      + campo('Vigência padrão (meses)', 'vigencia_meses', t.vigencia_meses ?? 12, 'type="number" min="1" max="120"')
      + `<label>Modelo do contrato<select name="template_slug">${opcoes(Object.fromEntries(estado.modelos.map((m) => [m.slug, m.nome])), t.template_slug || 'contrato-servicos')}</select></label>`
      + `<label>Assinatura<select name="assinatura">${opcoes({ autentique: 'Autentique (aceite no portal)', manual: 'Papel / fora do sistema' }, t.assinatura || 'autentique')}</select></label>`
      + `<fieldset class="cheio" style="border:1px solid var(--border);border-radius:8px;padding:10px 12px;display:flex;gap:14px;flex-wrap:wrap"><legend style="font-size:.8rem;color:var(--text-2);font-weight:600">Frequências de cobrança aceitas</legend>`
      + Object.entries(FREQ).map(([v, r]) => `<label class="check"><input type="checkbox" name="freq" value="${v}" ${(t.frequencias || Object.keys(FREQ)).includes(v) ? 'checked' : ''}> ${r}</label>`).join('') + '</fieldset>'
      + `<label class="cheio">Descrição<textarea name="descricao" style="min-height:70px" maxlength="500">${esc(t.descricao || '')}</textarea></label>`
      + marca('Renovação automática ao fim da vigência', 'renovacao_automatica', t.renovacao_automatica ?? true),
    servicos: (s = {}) => campo('Nome', 'nome', s.nome, 'required maxlength="120" cheio')
      + campo('Identificador (não muda depois)', 'slug', s.slug, (s.slug ? 'readonly ' : '') + 'placeholder="gerado a partir do nome" pattern="[a-z0-9][a-z0-9_-]{1,59}"')
      + `<label>Unidade de cobrança<select name="unidade">${opcoes(UNIDADES, s.unidade || 'aparelho')}</select></label>`
      + campo('Preço base (R$)', 'preco_base', s.preco_base, 'inputmode="decimal" placeholder="em branco = definir depois"')
      + campo('Desconto máximo sem aprovação (%)', 'desconto_max_pct', s.desconto_max_pct ?? 10, 'type="number" min="0" max="100" step="0.5"')
      + campo('Periodicidade', 'periodicidade', s.periodicidade, 'placeholder="mensal, trimestral, avulso…"')
      + `<label class="cheio">Descrição<textarea name="descricao" style="min-height:70px" maxlength="500">${esc(s.descricao || '')}</textarea></label>`,
    clausulas: (c = {}) => campo('Título', 'titulo', c.titulo, 'required maxlength="160" cheio')
      + campo('Identificador (não muda depois)', 'slug', c.slug, (c.slug ? 'readonly ' : '') + 'placeholder="gerado a partir do título" pattern="[a-z0-9][a-z0-9_-]{1,59}"')
      + campo('Categoria', 'categoria', c.categoria || 'geral', 'maxlength="40"')
      + `<label class="cheio">Texto (HTML simples: p, h2, strong, em, ul, li)<textarea name="texto_html" required>${esc(c.texto_html || '')}</textarea></label>`
      + marca('Obrigatória em todo contrato', 'obrigatoria', c.obrigatoria)
      + '<p class="ajuda cheio">Campos: <code>{{cliente.nome}}</code> <code>{{cliente.cnpj_cpf}}</code> <code>{{contrato.valor_mensal_fmt}}</code> <code>{{contrato.valor_mensal_extenso}}</code> <code>{{contrato.data_inicio_fmt}}</code> <code>{{contrato.sla_resposta_horas}}</code> <code>{{tipo.nome}}</code> <code>{{empresa.nome}}</code> <code>{{itens.lista}}</code></p>',
  };
  const TITULOS = { tipos: 'tipo de contrato', servicos: 'serviço', clausulas: 'cláusula' };

  function abrirForm(cad, slug) {
    const atual = slug ? estado[cad].find((x) => x.slug === slug) : null;
    estado.editando = cad;
    $('dlg-titulo').textContent = (atual ? 'Editar ' : 'Novo(a) ') + TITULOS[cad];
    $('dlg-campos').innerHTML = FORMS[cad](atual || undefined);
    $('dlg-erro').hidden = true;
    $('dlg').showModal();
    const primeiro = $('dlg-campos').querySelector('input:not([readonly]),textarea,select');
    if (primeiro) primeiro.focus();
  }

  async function salvarForm(ev) {
    ev.preventDefault();
    const cad = estado.editando;
    const f = $('dlg-form');
    const dados = {};
    for (const el of f.querySelectorAll('input[name],select[name],textarea[name]')) {
      if (el.name === 'freq') continue;
      dados[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
    }
    if (cad === 'tipos') dados.frequencias = [...f.querySelectorAll('input[name="freq"]:checked')].map((x) => x.value);
    if ('valor_padrao' in dados) dados.valor_padrao = dados.valor_padrao.replace(/\./g, '').replace(',', '.');
    if ('preco_base' in dados) dados.preco_base = dados.preco_base.replace(/\./g, '').replace(',', '.');
    const btn = $('dlg-salvar');
    btn.disabled = true;
    try {
      await api('/' + cad, { method: 'POST', body: JSON.stringify(dados) });
      $('dlg').close();
      toast('Salvo.');
      carregar(cad);
    } catch (e) {
      $('dlg-erro').textContent = e.message;
      $('dlg-erro').hidden = false;
    } finally { btn.disabled = false; }
  }

  async function mudarAtivo(cad, slug, ativo) {
    try {
      await api(`/${cad}/${encodeURIComponent(slug)}/ativo`, { method: 'PATCH', body: JSON.stringify({ ativo }) });
      toast(ativo ? 'Reativado.' : 'Arquivado. Contratos que já usam continuam iguais.');
      carregar(cad);
    } catch (e) { toast(e.message, true); }
  }

  /* ---------- modelos ---------- */
  async function carregarModelos() {
    const lista = $('lista-modelos');
    try {
      estado.modelos = await api('/modelos');
      if (!estado.modelos.length) { lista.innerHTML = '<div class="vazio">Nenhum modelo.</div>'; return; }
      lista.innerHTML = estado.modelos.map((m) => `<button class="mod" data-acao="modelo" data-id="${esc(m.id)}" aria-pressed="${m.id === estado.modeloAtual}">
        <strong>${esc(m.nome)}</strong><span>v${esc(m.versao)} em uso${m.rascunho ? ' · <b style="color:var(--orange)">rascunho v' + esc(m.rascunho.versao) + '</b>' : ''}</span></button>`).join('');
      if (estado.modeloAtual) abrirModelo(estado.modeloAtual);
    } catch (e) { lista.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; }
  }

  async function abrirModelo(id) {
    estado.modeloAtual = id;
    document.querySelectorAll('.mod').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === id)));
    const m = estado.modelos.find((x) => x.id === id);
    const painel = $('painel-modelo');
    painel.innerHTML = '<div class="vazio">Carregando versões…</div>';
    try {
      estado.versoes = await api(`/modelos/${encodeURIComponent(id)}/versoes`);
    } catch (e) { painel.innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
    const rasc = estado.versoes.find((v) => v.estado === 'rascunho');
    const emUso = estado.versoes.find((v) => v.estado === 'aprovada');
    const base = rasc || emUso || { html_content: '' };
    painel.innerHTML = `<h2>${esc(m ? m.nome : 'Modelo')}</h2>
      <div class="sub">Em uso: v${esc(emUso ? emUso.versao : (m && m.versao))}${rasc ? ` · editando o rascunho v${esc(rasc.versao)} de ${esc(rasc.criado_por_nome || 'alguém')}` : ' · alterações viram um rascunho até serem aprovadas'}</div>
      <textarea class="html" id="html-modelo" spellcheck="false" aria-label="Texto do modelo">${esc(base.html_content)}</textarea>
      <div class="linha"><input id="obs-modelo" maxlength="300" placeholder="O que mudou (aparece no histórico)" value="${esc(rasc ? rasc.observacao || '' : '')}">
        <button class="btn sec" data-acao="previa">Prévia</button>
        <button class="btn" data-acao="rascunho">Salvar rascunho</button>
        ${rasc ? `<button class="btn ok" data-acao="aprovar" data-id="${esc(rasc.id)}">Aprovar v${esc(rasc.versao)}</button><button class="btn perigo" data-acao="descartar" data-id="${esc(rasc.id)}">Descartar rascunho</button>` : ''}</div>
      <p class="ajuda">Use <code>{{clausula.identificador}}</code> para cláusulas do catálogo, <code>{{itens.lista}}</code> para os serviços do contrato e <code>{{#se pmoc}}…{{/se}}</code> para trechos que só entram quando o campo tem valor (ex.: <code>{{#se servico.higienizacao}}</code>). Quem escreve o rascunho não aprova; o Super Admin aprova qualquer versão.</p>
      <div id="previa-area"></div>
      <div class="versoes"><h3>Histórico de versões</h3><div class="tabela"><table><thead><tr><th>Versão</th><th>Situação</th><th>Escrita por</th><th>Aprovada por</th><th>O que mudou</th></tr></thead><tbody>
      ${estado.versoes.map((v) => `<tr><td class="num">v${esc(v.versao)}</td><td><span class="pill ${v.estado === 'rascunho' ? 'rasc' : v.estado === 'aprovada' ? 'aprov' : 'arq'}">${v.estado === 'aprovada' ? 'Em uso' : v.estado === 'rascunho' ? 'Rascunho' : 'Arquivada'}</span></td>
        <td>${esc(v.criado_por_nome || v.criado_por || '')}<div class="slug">${esc(dataHora(v.criado_em))}</div></td>
        <td>${esc(v.aprovado_por_nome || v.aprovado_por || '')}<div class="slug">${esc(dataHora(v.aprovado_em))}</div></td><td>${esc(v.observacao || '')}</td></tr>`).join('')}
      </tbody></table></div></div>`;
  }

  async function previa() {
    const area = $('previa-area');
    area.innerHTML = '<div class="vazio">Montando a prévia…</div>';
    try {
      const r = await api('/previa', { method: 'POST', body: JSON.stringify({ html: $('html-modelo').value }) });
      const avisos = [];
      if (r.faltando.length) avisos.push('Campos sem valor no exemplo: ' + r.faltando.map(esc).join(', '));
      if (r.clausulasFaltando.length) avisos.push('Cláusulas que não existem ou estão arquivadas: ' + r.clausulasFaltando.map(esc).join(', '));
      // r.html ja vem limpo do servidor (so p, h1-h3, strong, em, u, ul, ol, li, br; dados escapados)
      area.innerHTML = (avisos.length ? `<div class="aviso-campos">${avisos.join('<br>')}</div>` : '') + `<div class="previa">${r.html}</div>`;
    } catch (e) { area.innerHTML = `<div class="erro">${esc(e.message)}</div>`; }
  }

  async function salvarRascunho() {
    try {
      const v = await api(`/modelos/${encodeURIComponent(estado.modeloAtual)}/rascunho`, {
        method: 'POST', body: JSON.stringify({ html: $('html-modelo').value, observacao: $('obs-modelo').value }),
      });
      toast(`Rascunho v${v.versao} salvo. Ele só vale depois de aprovado.`);
      carregarModelos();
    } catch (e) { toast(e.message, true); }
  }

  async function aprovar(id) {
    try {
      const v = await api(`/versoes/${encodeURIComponent(id)}/aprovar`, { method: 'POST' });
      toast(`Versão ${v.versao} aprovada: vale para contratos novos.`);
      carregarModelos();
    } catch (e) { toast(e.message, true); }
  }

  async function descartar(id) {
    if (!window.confirm('Descartar o rascunho? O texto em uso não muda.')) return;
    try { await api(`/versoes/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('Rascunho descartado.'); carregarModelos(); }
    catch (e) { toast(e.message, true); }
  }

  /* ---------- eventos ---------- */
  document.addEventListener('click', (ev) => {
    const tab = ev.target.closest('[role="tab"]');
    if (tab) return abrirAba(tab.dataset.aba);
    const b = ev.target.closest('[data-acao]');
    if (!b) return;
    const { acao, cad, slug, id } = b.dataset;
    if (acao === 'novo') abrirForm(cad);
    else if (acao === 'editar') abrirForm(cad, slug);
    else if (acao === 'ativo') mudarAtivo(cad, slug, b.dataset.valor === '1');
    else if (acao === 'fechar') $('dlg').close();
    else if (acao === 'modelo') abrirModelo(id);
    else if (acao === 'previa') previa();
    else if (acao === 'rascunho') salvarRascunho();
    else if (acao === 'aprovar') aprovar(id);
    else if (acao === 'descartar') descartar(id);
  });
  document.addEventListener('change', (ev) => {
    const cad = ev.target.dataset && ev.target.dataset.arquivados;
    if (cad) { estado.arquivados[cad] = ev.target.checked; carregar(cad); }
  });
  $('dlg-form').addEventListener('submit', salvarForm);

  let inicial = 'tipos';
  try { inicial = localStorage.getItem('contratosConfigAba') || 'tipos'; } catch (_) {}
  abrirAba(['tipos', 'servicos', 'clausulas', 'modelos'].includes(inicial) ? inicial : 'tipos');
})();
