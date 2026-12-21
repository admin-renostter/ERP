/* Tela do contrato (fase 2): rascunho, itens do catalogo, pendencias, aprovacao e historico.
 * Sem atributos on*="" (CSP): cliques e mudancas passam por data-acao / delegacao. */
(function () {
  'use strict';
  const id = new URLSearchParams(location.search).get('id');
  const LIMITE_MS = 20000;
  const E = { RASC: 'Rascunho', AGUARD: 'Aguardando aprovação', PRONTO: 'Pronto para envio', ENV: 'Enviado', ASS: 'Em assinatura', ATIVO: 'Ativo', CANC: 'Cancelado' };
  const FREQ = { monthly: 'Mensal', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual', unique: 'Pagamento único' };
  const UNID = { unidade: 'un.', aparelho: 'aparelho', btu: 'BTU', visita: 'visita', mes: 'mês', m2: 'm²', hora: 'hora' };
  const EVENTO = { criado: 'Rascunho criado', editado: 'Editado', submetido: 'Submetido', aprovado: 'Aprovado', devolvido: 'Devolvido para rascunho', ativado: 'Ativado',
    enviado: 'Enviado ao cliente', email_reenviado: 'E-mail reenviado', envio_cancelado: 'Envio cancelado', aceite: 'Aceite do cliente no portal',
    autentique_criado: 'Enviado para assinatura (Autentique)', assinado: 'Assinado — contrato ativo', recusado: 'Assinatura recusada', expirado: 'Prazo de assinatura vencido',
    limite_autentique: 'Limite mensal da Autentique', assinado_fora_do_fluxo: 'Assinatura fora do fluxo' };
  let p = null, opcoes = { tipos: [], servicos: [] }, clientes = [], sujo = false;

  const $ = (x) => document.getElementById(x);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const num = (v) => { let s = String(v ?? '').trim(); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = Number(s); return s !== '' && Number.isFinite(n) ? n : null; };
  const quando = (d) => { if (!d) return ''; const x = new Date(String(d).replace(' ', 'T') + (/[zZ+]/.test(String(d)) ? '' : 'Z')); return isNaN(x) ? String(d) : x.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };

  function toast(msg, erro) {
    const t = $('toast'); t.textContent = msg; t.className = 'aviso-toast show' + (erro ? ' err' : '');
    clearTimeout(t._t); t._t = setTimeout(() => { t.className = 'aviso-toast'; }, 4500);
  }

  async function api(url, opts = {}) {
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), LIMITE_MS);
    let r;
    try { r = await fetch(url, { ...opts, signal: ctrl.signal, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } }); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'O servidor demorou mais de 20 segundos. Tente de novo.' : 'Sem conexão com o servidor.'); }
    finally { clearTimeout(tm); }
    let j = {}; try { j = await r.json(); } catch { /* sem corpo */ }
    if (r.status === 401) { erroGeral('Sua sessão expirou. <a href="/crm/" style="color:inherit;font-weight:700">Entrar de novo</a>'); throw new Error('Sessão expirada.'); }
    if (!r.ok || j.success === false) { const e = new Error(j.error || 'Erro ' + r.status); e.validacao = j.validacao; e.code = j.code; throw e; }
    return j.data;
  }
  function erroGeral(html) { const e = $('erroGeral'); e.innerHTML = html; e.hidden = false; }

  /* ---------- render ---------- */
  // so o rascunho e editado; aguardando aprovacao ou pronto voltam para rascunho pelo botao Devolver
  let editando = false; // "Editar contrato" em Aguardando aprovação / Pronto para envio: salvar volta para rascunho
  const podeEditar = () => !!(p && (p.contrato.status === E.RASC || (editando && [E.AGUARD, E.PRONTO].includes(p.contrato.status))));
  const classeEstado = (s) => ({ [E.RASC]: 'e-rascunho', [E.AGUARD]: 'e-aguardando', [E.PRONTO]: 'e-pronto', [E.ENV]: 'e-pronto', [E.ASS]: 'e-aguardando', [E.ATIVO]: 'e-ativo', [E.CANC]: 'e-cancelado' })[s] || 'e-rascunho';

  function render() {
    const c = p.contrato, ed = podeEditar(), dis = ed ? '' : 'disabled';
    const tipoAtual = opcoes.tipos.find((t) => t.value === c.tipo_contrato);
    const freqs = (tipoAtual && tipoAtual.frequencias) || Object.keys(FREQ);
    $('conteudo').innerHTML = `
      <div class="topo">
        <div><h1>${esc(c.id)}<span class="estado ${classeEstado(c.status)}">${esc(c.status)}</span></h1>
          <div class="sub">${esc(c.titulo || '')}${p.cliente && !String(c.titulo || '').includes(p.cliente.nome) ? ' · ' + esc(p.cliente.nome) : ''}${c.origem && c.origem !== 'manual' ? ' · origem: ' + esc(c.origem === 'crm' ? 'CRM (negócio ganho)' : c.origem === 'cotacao' ? 'cotação' : c.origem) : ''}</div></div>
        <div class="acoes"><div class="linha"><button class="btn sec" data-acao="pdf">Ver PDF</button>${temDoc('assinado') ? '<button class="btn ok" data-acao="doc-assinado">PDF assinado</button>' : ''}</div></div>
      </div>
      <div class="grade">
        <div>
          <section class="caixa"><h2>Dados do contrato</h2>
            <div class="campos">
              <label class="largo">Cliente<select id="f-cliente" ${dis}><option value="">Escolha o cliente…</option>${clientes.map((x) => `<option value="${esc(x.id)}" ${x.id === c.cliente_id ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select></label>
              <label>Tipo<select id="f-tipo" ${dis}>${opcoes.tipos.map((t) => `<option value="${esc(t.value)}" ${t.value === c.tipo_contrato ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}${tipoAtual ? '' : `<option selected value="${esc(c.tipo_contrato)}">${esc(c.tipo_contrato)} (arquivado)</option>`}</select></label>
              <label class="largo">Título<input id="f-titulo" maxlength="200" value="${esc(c.titulo || '')}" ${dis}></label>
              <label>Cobrança<select id="f-freq" ${dis}>${freqs.map((f) => `<option value="${f}" ${f === c.frequencia_cobranca ? 'selected' : ''}>${FREQ[f] || f}</option>`).join('')}</select></label>
              <label>Início<input id="f-inicio" type="date" value="${esc(String(c.data_inicio || '').slice(0, 10))}" ${dis}></label>
              <label>Fim<input id="f-fim" type="date" value="${esc(String(c.data_fim || '').slice(0, 10))}" ${dis}></label>
              <label class="check" style="align-self:end"><input id="f-renova" type="checkbox" ${Number(c.renovacao_automatica) ? 'checked' : ''} ${dis}> Renova sozinho</label>
              <label>SLA resposta (h)<input id="f-sla1" type="number" min="1" max="720" value="${esc(c.sla_resposta_horas)}" ${dis}></label>
              <label>SLA solução (h)<input id="f-sla2" type="number" min="1" max="2160" value="${esc(c.sla_resolucao_horas)}" ${dis}></label>
              <label class="cheio">Observações internas<textarea id="f-obs" maxlength="2000" ${dis}>${esc(c.observacoes || '')}</textarea></label>
            </div>
          </section>
          <section class="caixa"><h2>Serviços do contrato</h2>
            <div class="itens"><table><thead><tr><th class="col-serv">Serviço</th><th class="col-nome">Descrição</th><th class="col-n">Qtd.</th><th>Unid.</th><th class="col-n">Preço (R$)</th><th class="col-n">Desc. %</th><th class="num">Subtotal</th><th></th></tr></thead>
            <tbody id="itens">${p.itens.map(linhaItem).join('')}</tbody></table></div>
            ${ed ? '<button class="btn sec pq" data-acao="item-novo" style="margin-top:10px">+ Serviço</button>' : ''}
            <div class="total"><span>Valor ${esc((FREQ[c.frequencia_cobranca] || 'mensal').toLowerCase())}</span><strong id="total">${brl(c.valor_mensal)}</strong></div>
          </section>
        </div>
        <aside>
          <section class="caixa"><h2>Próximo passo</h2><div class="acoes">${acoes()}</div></section>
          <section class="caixa"><h2>Conferência</h2>${pendencias()}</section>
          <section class="caixa"><h2>Histórico</h2><ul class="hist">${p.eventos.map((e) => `<li><b>${esc(EVENTO[e.tipo] || e.tipo)}</b>${e.usuario_nome ? ' · ' + esc(e.usuario_nome) : ''}${e.nota ? '<br>' + esc(e.nota) : ''}<time>${esc(quando(e.criado_em))}</time></li>`).join('') || '<li>Sem registros.</li>'}</ul></section>
        </aside>
      </div>`;
    sujo = false;
  }

  function linhaItem(i, n) {
    const ed = podeEditar(), dis = ed ? '' : 'disabled';
    const serv = opcoes.servicos;
    return `<tr data-linha>
      <td><select data-campo="servico" ${dis}><option value="">Fora do catálogo</option>${serv.map((s) => `<option value="${esc(s.id)}" ${s.id === i.servico ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></td>
      <td><input data-campo="nome" maxlength="160" value="${esc(i.nome || '')}" ${dis}></td>
      <td><input data-campo="quantidade" inputmode="decimal" value="${esc(i.quantidade ?? 1)}" ${dis}></td>
      <td data-campo-unidade="${esc(i.unidade || 'unidade')}">${esc(UNID[i.unidade] || i.unidade || 'un.')}</td>
      <td><input data-campo="preco_unitario" inputmode="decimal" value="${i.preco_unitario == null ? '' : esc(String(i.preco_unitario).replace('.', ','))}" placeholder="definir" ${dis}></td>
      <td><input data-campo="desconto_pct" inputmode="decimal" value="${esc(i.desconto_pct || 0)}" ${dis}></td>
      <td class="num" data-subtotal>${brl(i.subtotal)}</td>
      <td>${ed ? `<button class="btn perigo pq" data-acao="item-remover" aria-label="Remover ${esc(i.nome || 'item')}">×</button>` : ''}</td></tr>`;
  }

  function lerItens() {
    return [...document.querySelectorAll('#itens tr[data-linha]')].map((tr) => {
      const v = (c) => tr.querySelector(`[data-campo="${c}"]`).value;
      return { servico: v('servico') || null, nome: v('nome').trim(), quantidade: num(v('quantidade')) ?? 0,
        unidade: tr.querySelector('[data-campo-unidade]').dataset.campoUnidade, preco_unitario: v('preco_unitario').trim() === '' ? null : num(v('preco_unitario')),
        desconto_pct: num(v('desconto_pct')) ?? 0 };
    });
  }

  function recalcular() {
    let total = 0;
    document.querySelectorAll('#itens tr[data-linha]').forEach((tr) => {
      const q = num(tr.querySelector('[data-campo="quantidade"]').value) || 0;
      const pr = num(tr.querySelector('[data-campo="preco_unitario"]').value) || 0;
      const d = Math.min(Math.max(num(tr.querySelector('[data-campo="desconto_pct"]').value) || 0, 0), 100);
      const sub = Math.round(q * pr * (100 - d)) / 100;
      tr.querySelector('[data-subtotal]').textContent = brl(sub);
      total += sub;
    });
    $('total').textContent = brl(total);
  }

  function pendencias() {
    const v = p.validacao;
    if (!p.editavel) return '<p class="legenda">Contrato fora da esteira: conferência só para rascunhos e contratos em aprovação.</p>';
    const li = (cls, x) => `<li class="${cls}">${esc(x.msg)}</li>`;
    const itens = [...v.bloqueios.map((x) => li('bloq', x)), ...v.aprovacao.map((x) => li('apr', x)), ...v.avisos.map((x) => li('avi', x))];
    return `<ul class="pend">${itens.join('') || '<li class="ok">Tudo certo para seguir.</li>'}</ul>
      <p class="legenda">Vermelho impede seguir · laranja pede aprovação de Admin · cinza é só aviso. ${sujo ? '' : 'Atualiza ao salvar.'}</p>`;
  }

  function acoes() {
    const s = p.contrato.status, bloq = p.validacao.bloqueios.length;
    if (s === E.RASC || podeEditar()) return `<div class="linha"><button class="btn sec" data-acao="salvar">Salvar</button><button class="btn" data-acao="submeter" ${bloq ? 'title="Resolva as pendências em vermelho"' : ''}>Salvar e submeter</button></div>
      <p class="legenda">Ao submeter, o ERP confere tudo. Com desconto acima da alçada vai para aprovação; sem nada a aprovar fica pronto para envio.</p>`;
    if (s === E.AGUARD) return `<div class="info">Aguardando aprovação de Admin:<br>${p.aprovacaoPedida.map((x) => '• ' + esc(x.msg)).join('<br>')}</div>
      <label>Observação (opcional na aprovação, obrigatória ao devolver)<textarea id="f-nota" maxlength="1000" style="min-height:60px"></textarea></label>
      <div class="linha"><button class="btn ok" data-acao="aprovar">Aprovar</button><button class="btn perigo" data-acao="devolver">Devolver para rascunho</button></div>
      <p class="legenda">Quem submeteu não aprova; o Super Admin aprova qualquer contrato.</p>
      <div class="linha"><button class="btn sec" data-acao="editar">Editar contrato</button></div>`;
    const uso = p.assinatura && p.assinatura.uso;
    const linhaUso = uso ? `<p class="legenda">Autentique (plano grátis): ${uso.usados} de ${uso.limite} documentos usados neste mês, somando RH.</p>` : '';
    const email = p.cliente && p.cliente.email ? esc(p.cliente.email) : 'o e-mail do cliente';
    if (s === E.PRONTO) return `<div class="info">Pronto para o cliente. <b>Enviar ao cliente</b> deixa o contrato no Portal do Cliente e avisa ${email}. Quando ele aceitar, vai para a assinatura digital na Autentique; assinado por todos, o contrato fica ativo e o PDF assinado aparece no portal.</div>
      <label>Prazo para o cliente assinar (dias)<input id="f-prazo" type="number" min="1" max="90" step="1" value="${(p.assinatura && p.assinatura.prazoPadrao) || 10}" style="max-width:120px"></label>
      <div class="linha"><button class="btn ok" data-acao="enviar-cliente">Enviar ao cliente</button></div>${linhaUso}
      <label>Observação<textarea id="f-nota" maxlength="1000" style="min-height:60px" placeholder="ex.: assinado em papel em 28/11"></textarea></label>
      <div class="linha"><button class="btn sec" data-acao="editar">Editar contrato</button><button class="btn sec" data-acao="ativar">Ativar (assinado em papel)</button><button class="btn perigo" data-acao="devolver">Devolver</button></div>`;
    if (s === E.ENV) return `<div class="info">Disponível no portal para <b>${esc(p.contrato.enviado_para || '')}</b> desde ${esc(quando(p.contrato.enviado_em))}. Aguardando o cliente conferir e clicar em <b>Aceitar e assinar</b>. Sem resposta em ${(p.assinatura && p.assinatura.prazoDias) || 10} dias, volta para "Pronto para envio".</div>
      ${p.contrato.assinatura_erro ? `<div class="info" style="background:var(--red-dim)">Última tentativa de abrir a assinatura falhou: ${esc(p.contrato.assinatura_erro)}</div>` : ''}
      <div class="linha"><button class="btn sec" data-acao="reenviar-email">Reenviar e-mail</button><button class="btn sec" data-acao="doc-enviado">PDF enviado</button></div>
      <label>E-mail do cliente digitado errado? Corrija aqui<input id="f-novo-email" type="email" autocomplete="off" placeholder="novo@email.com" style="max-width:320px"></label>
      <div class="linha"><button class="btn sec" data-acao="corrigir-email">Corrigir e-mail e reenviar</button></div>
      <p class="legenda">Só vale enquanto o cliente nunca entrou no portal. Corrija também o e-mail no cadastro do cliente.</p>
      <label>Motivo (para editar ou cancelar o envio)<textarea id="f-nota" maxlength="1000" style="min-height:60px"></textarea></label>
      <div class="linha"><button class="btn" data-acao="editar">Editar contrato</button><button class="btn perigo" data-acao="cancelar-envio">Cancelar envio</button></div>
      <p class="legenda">Editar cancela o envio, avisa o cliente por e-mail e abre o contrato para ajustes.</p>${linhaUso}`;
    if (s === E.ASS) {
      const a = p.assinatura && p.assinatura.aceite;
      return `<div class="info">Cliente aceitou${a ? ` em ${esc(quando(a.em))} (${esc(a.email || '')}${a.ip ? ', IP ' + esc(a.ip) : ''})` : ''}. Aguardando as assinaturas (a do cliente e a da Renostter). O contrato fica ativo sozinho quando todos assinarem.</div>
      <div class="linha"><button class="btn" data-acao="verificar">Verificar assinatura agora</button><button class="btn sec" data-acao="doc-enviado">PDF enviado</button></div>
      <label>Motivo (para editar ou cancelar o envio)<textarea id="f-nota" maxlength="1000" style="min-height:60px"></textarea></label>
      <div class="linha"><button class="btn" data-acao="editar">Editar contrato</button><button class="btn perigo" data-acao="cancelar-envio">Cancelar envio</button></div>
      <p class="legenda">Editar ou cancelar invalida o aceite e as assinaturas em andamento (o cliente é avisado ao editar).</p>`;
    }
    if (s === E.ATIVO && p.contrato.assinado_em) return `<div class="info">Assinado digitalmente em ${esc(quando(p.contrato.assinado_em))}. O PDF assinado está no portal do cliente.</div><div class="linha"><button class="btn" data-acao="editar-ativo">Editar contrato (termo aditivo)</button></div><p class="legenda">O contrato assinado não é sobrescrito: a alteração vira um termo aditivo, que o cliente aceita no portal.</p>${p.contrato.assinatura_erro ? `<div class="info" style="background:var(--red-dim)">${esc(p.contrato.assinatura_erro)}</div>` : ''}`;
    return `<p class="legenda">Contrato ${esc(s.toLowerCase())}. Para alterar, use o termo aditivo.</p><div class="linha"><button class="btn" data-acao="editar-ativo">Editar contrato (termo aditivo)</button></div>`;
  }

  /* ---------- acoes ---------- */
  function dadosDoForm() {
    return {
      cliente_id: $('f-cliente').value || null, tipo_contrato: $('f-tipo').value, titulo: $('f-titulo').value.trim(),
      frequencia_cobranca: $('f-freq').value, data_inicio: $('f-inicio').value, data_fim: $('f-fim').value,
      renovacao_automatica: $('f-renova').checked, sla_resposta_horas: num($('f-sla1').value), sla_resolucao_horas: num($('f-sla2').value),
      observacoes: $('f-obs').value, itens: lerItens(),
    };
  }

  async function executar(btn, fn) {
    document.querySelectorAll('[data-acao]').forEach((b) => { b.disabled = true; });
    try { await fn(); } catch (e) {
      if (e.validacao) { p.validacao = e.validacao; render(); toast('Há pendências: veja a conferência ao lado.', true); }
      else toast(e.message, true);
    } finally { document.querySelectorAll('[data-acao]').forEach((b) => { b.disabled = false; }); }
  }

  const salvar = async () => { p = await api(`/api/contratos/${encodeURIComponent(id)}/esteira`, { method: 'PUT', body: JSON.stringify(dadosDoForm()) }); render(); };

  async function acao(nome, btn) {
    if (nome === 'pdf') return abrirPdf();
    if (nome === 'doc-assinado' || nome === 'doc-enviado') return abrirPdf(`/api/contratos/${encodeURIComponent(id)}/documento/${nome.slice(4)}`);
    if (nome === 'item-novo') {
      $('itens').insertAdjacentHTML('beforeend', linhaItem({ servico: null, nome: '', quantidade: 1, unidade: 'unidade', preco_unitario: null, desconto_pct: 0, subtotal: 0 }));
      sujo = true; return;
    }
    if (nome === 'item-remover') { btn.closest('tr').remove(); recalcular(); sujo = true; return; }
    const nota = () => ($('f-nota') ? $('f-nota').value.trim() : '');
    await executar(btn, async () => {
      if (nome === 'salvar') { await salvar(); toast('Rascunho salvo.'); }
      if (nome === 'submeter') {
        await salvar();
        if (p.validacao.bloqueios.length) { toast('Há pendências em vermelho: corrija e submeta de novo.', true); return; }
        p = await api(`/api/contratos/${encodeURIComponent(id)}/submeter`, { method: 'POST' }); render();
        toast(p.contrato.status === E.AGUARD ? 'Submetido: aguardando aprovação de Admin.' : 'Contrato pronto para envio.');
      }
      if (nome === 'aprovar') { p = await api(`/api/contratos/${encodeURIComponent(id)}/aprovar`, { method: 'POST', body: JSON.stringify({ nota: nota() }) }); render(); toast('Aprovado: pronto para envio.'); }
      if (nome === 'devolver') {
        if (!nota()) { toast('Escreva o que precisa ser corrigido.', true); $('f-nota').focus(); return; }
        p = await api(`/api/contratos/${encodeURIComponent(id)}/devolver`, { method: 'POST', body: JSON.stringify({ motivo: nota() }) }); render(); toast('Devolvido para rascunho.');
      }
      if (nome === 'enviar-cliente') {
        if (!window.confirm('Enviar ao cliente? O contrato fica disponível no portal e o cliente recebe um e-mail para conferir e assinar.')) return;
        const prazoDias = Number(($('f-prazo') || {}).value) || undefined;
        if (prazoDias !== undefined && (!Number.isInteger(prazoDias) || prazoDias < 1 || prazoDias > 90)) { toast('O prazo deve ser de 1 a 90 dias.', true); return; }
        const r = await api(`/api/contratos/${encodeURIComponent(id)}/enviar-cliente`, { method: 'POST', body: JSON.stringify({ prazoDias }) }); p = r; render();
        toast(r.email === 'smtp' ? `Enviado: ${r.contrato.enviado_para} recebeu o e-mail${r.acessoNovo ? ' com o convite para criar a senha' : ''}.` : 'Disponível no portal, mas o e-mail não saiu (SMTP). Avise o cliente ou use "Reenviar e-mail".', r.email !== 'smtp');
      }
      if (nome === 'reenviar-email') {
        const r = await api(`/api/contratos/${encodeURIComponent(id)}/reenviar-email`, { method: 'POST' }); p = r; render();
        toast(r.email === 'smtp' ? 'E-mail reenviado.' : 'O e-mail não saiu (SMTP).', r.email !== 'smtp');
      }
      if (nome === 'corrigir-email') {
        const novo = String(($('f-novo-email') || {}).value || '').trim();
        if (!novo) { toast('Digite o e-mail correto do cliente.', true); $('f-novo-email').focus(); return; }
        if (!window.confirm(`Trocar o e-mail do envio para ${novo}? O convite anterior deixa de valer e o novo e-mail recebe o contrato.`)) return;
        const r = await api(`/api/contratos/${encodeURIComponent(id)}/corrigir-email`, { method: 'POST', body: JSON.stringify({ email: novo }) }); p = r; render();
        toast(r.email === 'smtp' ? 'E-mail corrigido e contrato reenviado.' : 'E-mail corrigido, mas a mensagem não saiu (SMTP). Avise o cliente.', r.email !== 'smtp');
      }
      if (nome === 'editar') {
        if ([E.AGUARD, E.PRONTO].includes(p.contrato.status)) { editando = true; render(); toast('Contrato aberto para edição. Ao salvar, volta para rascunho.'); return; }
        if (!window.confirm('Editar o contrato? O envio e as assinaturas em andamento serão cancelados e o cliente será avisado por e-mail.')) return;
        const r = await api(`/api/contratos/${encodeURIComponent(id)}/reabrir-edicao`, { method: 'POST', body: JSON.stringify({ motivo: nota() }) });
        p = r; editando = true; render();
        toast(r.email === 'smtp' ? 'Contrato aberto para edição. O cliente foi avisado por e-mail.' : 'Contrato aberto para edição. O e-mail ao cliente não saiu: avise-o por outro meio.', r.email !== 'smtp');
      }
      if (nome === 'editar-ativo') {
        const botao = document.querySelector('[data-alt="novo"][data-tipo="aditivo"]');
        if (botao && !botao.disabled) { botao.scrollIntoView({ behavior: 'smooth', block: 'center' }); botao.click(); }
        else toast('Já existe um termo aditivo em andamento neste contrato: abra-o na seção de alterações.', true);
        return;
      }
      if (nome === 'cancelar-envio') {
        if (!window.confirm('Cancelar o envio? O link de assinatura deixa de valer e o contrato volta para "Pronto para envio".')) return;
        p = await api(`/api/contratos/${encodeURIComponent(id)}/cancelar-envio`, { method: 'POST', body: JSON.stringify({ motivo: nota() }) }); render(); toast('Envio cancelado.');
      }
      if (nome === 'verificar') {
        const r = await api(`/api/contratos/${encodeURIComponent(id)}/verificar-assinatura`, { method: 'POST' }); p = r; render();
        toast(r.resultado === 'assinado' || r.resultado === 'completado' ? 'Assinado por todos: contrato ativo.'
          : r.resultado === 'recusado' ? 'Assinatura recusada: voltou para "Pronto para envio".'
          : r.motivo || (r.total ? `Assinaram ${r.assinaram} de ${r.total}.` : 'Ainda aguardando as assinaturas.'));
      }
      if (nome === 'ativar') {
        if (!window.confirm('Ativar o contrato como assinado em papel? Ele passa a contar no MRR e entra na previsão do caixa.')) return;
        p = await api(`/api/contratos/${encodeURIComponent(id)}/ativar-papel`, { method: 'POST', body: JSON.stringify({ nota: nota() }) }); render(); toast('Contrato ativo.');
      }
    });
  }

  const temDoc = (tipo) => !!(p && p.assinatura && p.assinatura.documentos.some((d) => d.tipo === tipo));

  async function abrirPdf(url) {
    const aba = window.open('', '_blank');
    try {
      if (!url && sujo && podeEditar()) await salvar();
      const r = await fetch(url || `/api/contratos/${encodeURIComponent(id)}/pdf`);
      if (!r.ok) { let m = 'Erro ' + r.status; try { m = (await r.json()).error || m; } catch (_) {} throw new Error(m); }
      const url = URL.createObjectURL(await r.blob());
      if (aba) aba.location.href = url; else window.open(url, '_blank');
    } catch (e) { if (aba) aba.close(); toast('Não foi possível gerar o PDF: ' + e.message, true); }
  }

  /* ---------- eventos ---------- */
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-acao]');
    if (b && !b.disabled) acao(b.dataset.acao, b);
  });
  document.addEventListener('input', (ev) => {
    if (ev.target.closest('#itens')) { recalcular(); }
    if (ev.target.closest('.caixa')) sujo = true;
  });
  document.addEventListener('change', (ev) => {
    const sel = ev.target;
    if (sel.dataset && sel.dataset.campo === 'servico') {
      const s = opcoes.servicos.find((x) => x.id === sel.value);
      const tr = sel.closest('tr');
      if (s) {
        tr.querySelector('[data-campo="nome"]').value = s.label;
        const u = tr.querySelector('[data-campo-unidade]'); u.dataset.campoUnidade = s.unidade || 'unidade'; u.textContent = UNID[s.unidade] || s.unidade || 'un.';
        if (s.precoBase != null) tr.querySelector('[data-campo="preco_unitario"]').value = String(s.precoBase).replace('.', ',');
      }
      recalcular();
    }
    if (sel.id === 'f-tipo') {
      const t = opcoes.tipos.find((x) => x.value === sel.value);
      if (t) { $('f-sla1').value = t.slaPadrao.resposta; $('f-sla2').value = t.slaPadrao.resolucao; }
    }
  });
  window.addEventListener('beforeunload', (ev) => { if (sujo && podeEditar()) { ev.preventDefault(); ev.returnValue = ''; } });

  /* ---------- inicio ---------- */
  (async () => {
    if (!id) { $('conteudo').innerHTML = '<div class="vazio">Contrato não informado.</div>'; return; }
    try {
      const [painel, ops, cli] = await Promise.all([
        api(`/api/contratos/${encodeURIComponent(id)}/esteira`),
        api('/api/contratos/options/tipos'),
        fetch('/api/clientes').then((r) => r.json()).then((j) => j.data || []).catch(() => []),
      ]);
      p = painel; opcoes = { tipos: ops.tipos || [], servicos: ops.servicos || [] };
      clientes = (Array.isArray(cli) ? cli : []).slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
      if (p.cliente && !clientes.some((x) => x.id === p.cliente.id)) clientes.unshift({ id: p.cliente.id, nome: p.cliente.nome });
      document.title = `${p.contrato.id} - Contrato - Renostter`;
      render();
    } catch (e) { $('conteudo').innerHTML = `<div class="vazio">${esc(e.message)}</div>`; }
  })();
})();
