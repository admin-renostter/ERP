/* Ficha do colaborador: contrato (gerar, enviar, assinar, aditivo) e editor do texto. Parte 2 de 2; carregado depois de admin__rh-colaborador.js, no mesmo escopo global. Precisa ser o ultimo: executa o init (initSidebar e carregar) ao fim. */
/* ── Contrato (Fase 3b): gerar PDF → revisar → aprovar e enviar à Autentique → assinado ── */
const SITUACAO_CONTRATO = {
    rascunho: ['Rascunho', 'badge-gray'], aguardando_aprovacao: ['Aguardando aprovação', 'badge-yellow'], enviando: ['Enviando…', 'badge-blue'], enviado: ['Enviado para assinatura', 'badge-blue'],
    assinado: ['Assinado', 'badge-green'], recusado: ['Recusado', 'badge-red'], expirado: ['Expirado', 'badge-red'], cancelado: ['Cancelado', 'badge-gray'],
};
let contrato = null;

async function carregarContrato() {
    const card = document.getElementById('cardContrato');
    card.style.display = '';
    try { contrato = (await api('GET', `/colaboradores/${encodeURIComponent(COL_ID)}/contrato`)).data; renderContrato(); }
    catch (e) { if (e.message !== '401') document.getElementById('contrato').innerHTML = `<p class="td-muted">${esc(e.message)}</p>`; }
}

function renderContrato() {
    const box = document.getElementById('contrato');
    const badge = document.getElementById('badgeContrato');
    const c = contrato;
    if (!c) {
        badge.textContent = ''; badge.className = 'badge';
        const pode = col.situacao === 'em_admissao' && ['CLT', 'PJ', 'Freelancer', 'Estagio'].includes(col.tipo_contrato);
        box.innerHTML = pode
            ? '<p class="td-muted">Nenhum contrato gerado.</p><button class="btn btn-primary btn-sm" data-on-click="criarContrato()">Criar contrato</button>'
            : '<p class="td-muted">Sem contrato automático.</p>';
        return;
    }
    const [rot, cls] = SITUACAO_CONTRATO[c.situacao] || [c.situacao, 'badge-gray'];
    badge.textContent = rot; badge.className = 'badge ' + cls;
    const aditivo = c.tipo === 'aditivo';
    const linhas = [`<p><small>${aditivo ? `Termo aditivo nº ${esc(c.aditivo_numero || 1)}` : `Modelo ${esc(MOD_CONTRATO[c.tipo] || c.tipo)}`} · criado em ${esc(dataHora(c.created_at))}</small></p>`];
    if (c.personalizado && c.texto_editado_em) {
        linhas.push(`<p><small>${aditivo ? 'Texto editado' : 'Texto personalizado'}${c.editado_por_nome ? ` por ${esc(c.editado_por_nome)}` : ''} em ${esc(dataHora(c.texto_editado_em))}</small></p>`);
    }
    if (c.erro) linhas.push(`<p class="alerta-erro" role="alert">${esc(c.erro)}</p>`);
    linhas.push(htmlPendencias(c));
    const botoes = [];
    const podeEditar = ['rascunho', 'aguardando_aprovacao', 'enviado'].includes(c.situacao);
    if (c.pdf_arquivo_id) botoes.push(`<button class="btn btn-ghost btn-sm" data-on-click="baixarDocumento('${c.pdf_arquivo_id}')">Baixar PDF</button>`);
    if (c.situacao === 'rascunho') botoes.push(`<button class="btn btn-primary btn-sm" data-on-click="gerarContrato('${c.id}')">Gerar PDF</button>`);
    if (podeEditar) botoes.push(`<button class="btn btn-ghost btn-sm" data-on-click="abrirTexto('${c.id}')">${aditivo ? 'Editar aditivo' : 'Editar contrato'}</button>`);
    if (c.situacao === 'aguardando_aprovacao') {
        linhas.push(`<p><small>Revise o PDF. Os dados da ficha entram sozinhos; o texto das cláusulas muda em <em>${aditivo ? 'Editar aditivo' : 'Editar contrato'}</em>.</small></p>`);
        botoes.push(`<button class="btn btn-ghost btn-sm" data-on-click="gerarContrato('${c.id}')">Gerar de novo</button>`);
        if (c.personalizado) botoes.push('<label class="chk-revisao"><input type="checkbox" id="chkRevisado"> Revisei as alterações do texto</label>');
        botoes.push(`<button class="btn btn-success btn-sm" data-on-click="enviarContrato('${c.id}')">Aprovar e enviar</button>`);
    }
    if (c.situacao === 'enviado') {
        linhas.push(`<p><small>Enviado em ${esc(dataHora(c.enviado_em))}. Sem assinatura em 10 dias, a contratação é desfeita.</small></p>`);
        if (c.ultimo_lembrete_em) linhas.push(`<p><small>Último lembrete: ${esc(dataHora(c.ultimo_lembrete_em))}</small></p>`);
        if (c.autentique_link) botoes.push('<button class="btn btn-ghost btn-sm" data-on-click="copiarLinkContrato()">Copiar link de assinatura</button>');
        linhas.push(`<p><small>Assinatura pedida para <strong>${esc(col.email || '—')}</strong>. E-mail errado? Corrija em <em>Editar</em> e use "Corrigir e reenviar".</small></p>`);
        botoes.push(`<button class="btn btn-primary btn-sm" data-on-click="verificarContrato('${c.id}')">Verificar assinaturas</button>`);
        botoes.push(`<button class="btn btn-ghost btn-sm" data-on-click="reenviarContrato('${c.id}')">Corrigir e reenviar</button>`);
    }
    if (c.situacao === 'assinado') {
        linhas.push(`<p><small>Assinado em ${esc(dataHora(c.assinado_em))}.</small></p>`);
        if (c.assinado_arquivo_id) botoes.push(`<button class="btn btn-primary btn-sm" data-on-click="baixarDocumento('${c.assinado_arquivo_id}')">${aditivo ? 'Baixar aditivo assinado' : 'Baixar contrato assinado'}</button>`);
        if (podeAditivo(c)) botoes.push('<button class="btn btn-ghost btn-sm" data-on-click="alterarContrato()">Alterar contrato</button>');
    }
    if (c.situacao === 'enviando') linhas.push('<p><small>Enviando para a Autentique… recarregue em alguns segundos.</small></p>');
    if (['rascunho', 'aguardando_aprovacao', 'enviando', 'enviado'].includes(c.situacao)) {
        botoes.push(`<button class="btn btn-danger btn-sm" data-on-click="cancelarContrato('${c.id}')">${aditivo ? 'Cancelar aditivo' : (c.candidatura_id ? 'Cancelar contratação' : 'Cancelar contrato')}</button>`);
    }
    box.innerHTML = linhas.join('') + `<div class="acoes-linha">${botoes.join('')}</div>` + htmlHistorico(c);
}

const MOD_CONTRATO = { clt: 'CLT', pj: 'PJ', freelancer: 'Freelancer', estagio: 'Termo de estágio' };
const ABERTOS = ['rascunho', 'aguardando_aprovacao', 'enviando', 'enviado'];
const nomeContrato = (x) => (x.tipo === 'aditivo' ? `Termo aditivo nº ${x.aditivo_numero || 1}` : `Contrato ${MOD_CONTRATO[x.tipo] || x.tipo}`);
/** Aditivo: colaborador em atividade, contrato assinado no ERP e nada em andamento. */
const podeAditivo = (c) => c.base_assinado && ['ativo', 'afastado', 'ferias'].includes(col.situacao)
    && !(c.historico || []).some((x) => ABERTOS.includes(x.situacao));

/* Dados da ficha que mudaram depois da assinatura: pedem termo aditivo. */
function htmlPendencias(c) {
    const p = c.pendencias || [];
    if (!p.length) return '';
    const desde = p.map((x) => x.em).filter(Boolean).sort()[0];
    const emAndamento = (c.historico || []).some((x) => x.tipo === 'aditivo' && ABERTOS.includes(x.situacao));
    const botoes = [];
    if (podeAditivo(c)) botoes.push('<button class="btn btn-primary btn-sm" data-on-click="alterarContrato()">Gerar termo aditivo</button>');
    botoes.push('<button class="btn btn-ghost btn-sm" data-on-click="dispensarPendencias()">Não precisa de aditivo</button>');
    return `<div class="alerta-pendencia" role="status"><p><strong>Contrato desatualizado:</strong> ${p.map((x) => esc(x.rotulo)).join(', ')}
        ${p.length > 1 ? 'mudaram' : 'mudou'} na ficha depois da assinatura${desde ? ` (desde ${esc(dataHora(desde))})` : ''}.</p>
        ${emAndamento ? '<p><small>Há um aditivo em andamento: confira se ele inclui essas mudanças.</small></p>' : '<p><small>Para valer, a alteração precisa de um termo aditivo assinado pelas partes.</small></p>'}
        ${p.some((x) => x.campo === 'tipo_contrato') ? '<p><small>Mudança de tipo de contrato (ex.: CLT → PJ) normalmente exige rescisão e contrato novo, não aditivo. Confirme com o contador.</small></p>' : ''}
        <div class="acoes-linha">${botoes.join('')}</div></div>`;
}

function htmlHistorico(c) {
    const h = c.historico || [];
    if (h.length < 2) return '';
    const itens = h.map((x) => {
        const [rot, cls] = SITUACAO_CONTRATO[x.situacao] || [x.situacao, 'badge-gray'];
        const quando = x.situacao === 'assinado' && x.assinado_em ? `assinado em ${dataHora(x.assinado_em)}` : `criado em ${dataHora(x.created_at)}`;
        const baixar = x.assinado_arquivo_id ? `<button class="btn btn-ghost btn-sm" data-on-click="baixarDocumento('${x.assinado_arquivo_id}')">Baixar</button>` : '';
        return `<li><span>${esc(nomeContrato(x))} <span class="badge ${cls}">${esc(rot)}</span><small>${esc(quando)}</small></span>${baixar}</li>`;
    }).join('');
    return `<details class="historico-contrato"><summary>Histórico do contrato (${h.length})</summary><ul class="lista-simples">${itens}</ul></details>`;
}

async function criarContrato() {
    try { contrato = (await api('POST', `/colaboradores/${encodeURIComponent(COL_ID)}/contrato`)).data; renderContrato(); }
    catch (e) { avisarErro('Não foi possível criar o contrato')(e); }
}

async function gerarContrato(id) {
    try {
        contrato = (await api('POST', `/contratos/${encodeURIComponent(id)}/gerar`)).data;
        toast('PDF gerado', 'Revise antes de aprovar o envio.', 'success');
        await carregar();
    } catch (e) { avisarErro('Não foi possível gerar o PDF')(e); }
}

async function enviarContrato(id) {
    const chk = document.getElementById('chkRevisado');
    if (chk && !chk.checked) { toast('Revise o texto', 'O texto deste contrato foi alterado: confira o PDF e marque "Revisei as alterações do texto".', 'warning'); chk.focus(); return; }
    if (!window.confirm(`Enviar o contrato para assinatura de ${col.nome} e do representante da empresa?\n\nE-mail do colaborador: ${col.email || '(sem e-mail)'}${await avisoEmail()}`)) return;
    document.querySelectorAll('#contrato button').forEach((b) => { b.disabled = true; });
    try {
        const chk = document.getElementById('chkRevisado');
        await api('POST', `/contratos/${encodeURIComponent(id)}/enviar`, { revisado: !!(chk && chk.checked) });
        toast('Contrato enviado', 'A pessoa recebe o pedido de assinatura por e-mail.', 'success');
        await carregarContrato();
    } catch (e) { avisarErro('Não foi possível enviar')(e); carregarContrato(); }
}

/** Texto extra para a confirmação quando o e-mail parece digitado errado. */
async function avisoEmail() {
    try {
        const r = (await api('GET', `/colaboradores/${encodeURIComponent(COL_ID)}/conferir-email`)).data;
        if (!r || !r.suspeito) return '';
        return `\n\n⚠ ATENÇÃO: ${r.motivo}${r.sugestao ? ` Você quis dizer ${r.sugestao}?` : ''}\nSe o e-mail estiver errado, clique em Cancelar e corrija em "Editar".`;
    } catch (e) { return ''; }
}

async function verificarContrato(id) {
    document.querySelectorAll('#contrato button').forEach((b) => { b.disabled = true; });
    try {
        const r = (await api('POST', `/contratos/${encodeURIComponent(id)}/verificar`)).data;
        if (r.resultado === 'assinado' || r.resultado === 'completado') toast('Contrato assinado', 'Colaborador ativado e PDF assinado salvo em Documentos.', 'success');
        else if (r.resultado === 'recusado') toast('Contrato recusado', 'A contratação foi desfeita.', 'warning');
        else toast('Ainda pendente', r.motivo || `Assinaram ${r.assinaram || 0} de ${r.total || 2}.`, 'info');
        await carregar();
    } catch (e) { avisarErro('Não foi possível verificar')(e); carregarContrato(); }
}

async function reenviarContrato(id) {
    if (!window.confirm(`Reenviar o contrato?\n\nO pedido atual na Autentique é cancelado, o PDF é gerado de novo com os dados da ficha e um novo pedido vai para ${col.email || '(sem e-mail)'} e para o representante. O prazo de 10 dias recomeça.${await avisoEmail()}`)) return;
    document.querySelectorAll('#contrato button').forEach((b) => { b.disabled = true; });
    try {
        contrato = (await api('POST', `/contratos/${encodeURIComponent(id)}/reenviar`)).data;
        toast('Contrato reenviado', `Pedido de assinatura enviado para ${col.email}.`, 'success');
        await carregar();
    } catch (e) { avisarErro('Não foi possível reenviar')(e); carregarContrato(); }
}

async function excluirFicha() {
    if (!window.confirm(`Excluir a ficha de ${col.nome}?\n\nA contratação foi desfeita e não houve vínculo. A ficha e os documentos anexados são apagados de vez; o histórico do contrato fica na auditoria. Não dá para desfazer.`)) return;
    try {
        await api('DELETE', `/colaboradores/${encodeURIComponent(COL_ID)}`);
        toast('Ficha excluída', '', 'success');
        setTimeout(() => { window.location.href = 'rh-colaboradores.html'; }, 800);
    } catch (e) { avisarErro('Não foi possível excluir')(e); }
}

async function cancelarContrato(id) {
    const aviso = contrato && contrato.tipo === 'aditivo'
        ? 'Cancelar o termo aditivo? O link de assinatura deixa de valer; o contrato atual continua valendo.'
        : contrato && contrato.candidatura_id
        ? 'Cancelar a contratação? O link de assinatura deixa de valer, a candidatura volta para "Proposta" e esta ficha é apagada (ou desligada, se já tiver documentos).'
        : 'Cancelar este contrato? O link de assinatura deixa de valer; a ficha continua em admissão.';
    if (!window.confirm(aviso)) return;
    try {
        const r = (await api('POST', `/contratos/${encodeURIComponent(id)}/cancelar`)).data;
        toast(contrato && contrato.tipo === 'aditivo' ? 'Aditivo cancelado' : 'Contratação cancelada', '', 'success');
        if (r.colaborador === 'apagado') { window.location.href = 'rh-colaboradores.html'; return; }
        await carregar();
    } catch (e) { avisarErro('Não foi possível cancelar')(e); }
}

async function copiarLinkContrato() {
    try { await navigator.clipboard.writeText(contrato.autentique_link); toast('Link copiado', '', 'success'); }
    catch (e) { window.prompt('Link de assinatura:', contrato.autentique_link); }
}

/* ── Editor do texto do contrato (Fase 3c): campos da ficha travados, texto livre em volta ── */
let texto = null; // { id, html, personalizado, modelo_html, aditivo, situacao, campos }
let selecao = null;
const editor = () => document.getElementById('textoEditor');
const campoPorChave = (k) => (texto && texto.campos.find((c) => c.chave === k)) || { chave: k, rotulo: k, valor: '' };
const valorVisivel = (c) => (!c.valor || /^_*$/.test(String(c.valor).replace(/[\s./-]/g, '')) ? `[${c.rotulo}]` : c.valor);

function chip(chave) {
    const c = campoPorChave(chave);
    const s = document.createElement('span');
    s.className = 'campo-auto' + (texto.campos.some((x) => x.chave === chave) ? '' : ' campo-desconhecido');
    s.contentEditable = 'false';
    s.dataset.campo = chave;
    s.title = `${c.rotulo} — vem da ficha (muda em "Editar" dos dados)`;
    s.textContent = valorVisivel(c);
    return s;
}

/** HTML guardado ({{campo}}) → conteúdo do editor (campos viram etiquetas com o valor da ficha). */
function paraEditor(html) {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    const andar = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const nos = [];
    while (andar.nextNode()) if (/\{\{/.test(andar.currentNode.nodeValue)) nos.push(andar.currentNode);
    for (const n of nos) {
        const frag = document.createDocumentFragment();
        let resto = n.nodeValue;
        let m;
        const re = /\{\{\s*([\w.]+)\s*\}\}/;
        while ((m = re.exec(resto))) {
            if (m.index) frag.appendChild(document.createTextNode(resto.slice(0, m.index)));
            frag.appendChild(chip(m[1]));
            resto = resto.slice(m.index + m[0].length);
        }
        if (resto) frag.appendChild(document.createTextNode(resto));
        n.parentNode.replaceChild(frag, n);
    }
    const ed = editor();
    ed.replaceChildren(...Array.from(doc.body.childNodes).map((x) => document.importNode(x, true)));
}

/** Conteúdo do editor → HTML com {{campo}} (o servidor limpa o resto). */
function doEditor() {
    const copia = editor().cloneNode(true);
    copia.querySelectorAll('.campo-auto').forEach((s) => s.replaceWith(document.createTextNode(`{{${s.dataset.campo}}}`)));
    return copia.innerHTML;
}

document.addEventListener('selectionchange', () => {
    const s = window.getSelection();
    const ed = editor();
    if (ed && s.rangeCount && ed.contains(s.anchorNode)) selecao = s.getRangeAt(0).cloneRange();
});
function voltarSelecao() {
    const ed = editor();
    ed.focus();
    const s = window.getSelection();
    if (selecao && ed.contains(selecao.startContainer)) { s.removeAllRanges(); s.addRange(selecao); }
    else { const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); s.removeAllRanges(); s.addRange(r); }
}

async function abrirTexto(id) {
    try {
        const t = (await api('GET', `/contratos/${encodeURIComponent(id)}/texto`)).data;
        if (!t.editavel) return toast('Não dá para editar', 'Contrato assinado não muda: use "Alterar contrato".', 'warning');
        texto = Object.assign({ id }, t);
        selecao = null;
        document.getElementById('modalTextoTitulo').textContent = t.aditivo ? 'Editar termo aditivo' : `Editar contrato — ${col.nome}`;
        document.getElementById('textoAvisoEnviado').hidden = t.situacao !== 'enviado';
        document.getElementById('textoPersonalizado').hidden = !t.personalizado || t.aditivo;
        // .btn define display: esconder pelo estilo (o atributo hidden perderia para o CSS)
        document.getElementById('btnDiff').style.display = t.modelo_html ? '' : 'none';
        document.getElementById('btnRestaurar').style.display = !t.personalizado || t.aditivo || t.situacao === 'enviado' ? 'none' : '';
        const sel = document.getElementById('textoCampo');
        sel.innerHTML = '<option value="">Inserir campo da ficha…</option>' + t.campos.map((c) => `<option value="${esc(c.chave)}">${esc(c.rotulo)}: ${esc(valorVisivel(c))}</option>`).join('');
        const diff = document.getElementById('textoDiff');
        diff.hidden = true; diff.innerHTML = '';
        document.getElementById('btnDiff').textContent = 'Ver diferenças do modelo';
        paraEditor(t.html);
        try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* navegador sem suporte */ }
        openModal('modalTexto');
    } catch (e) { avisarErro('Não foi possível abrir o texto')(e); }
}

function formatar(tipo) {
    voltarSelecao();
    if (tipo === 'lista') document.execCommand('insertUnorderedList');
    else document.execCommand('formatBlock', false, `<${tipo}>`);
}

function novaClausula() {
    voltarSelecao();
    const n = editor().querySelectorAll('h2').length + 1;
    document.execCommand('insertHTML', false, `<h2>Cláusula ${n}ª — Nova cláusula</h2><p>Escreva aqui o texto da cláusula.</p>`);
}

/** Títulos "Cláusula Nª — ..." em sequência (depois de incluir ou tirar cláusulas no meio). */
function renumerarClausulas() {
    let n = 0;
    editor().querySelectorAll('h2').forEach((h) => {
        const andar = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
        while (andar.nextNode()) {
            const t = andar.currentNode;
            if (/^\s*Cláusula\s+\d+\s*ª/i.test(t.nodeValue)) { t.nodeValue = t.nodeValue.replace(/Cláusula\s+\d+\s*ª/i, `Cláusula ${++n}ª`); break; }
        }
    });
    toast('Cláusulas renumeradas', `${n} cláusula(s).`, 'success');
}

function inserirCampo() {
    const sel = document.getElementById('textoCampo');
    const chave = sel.value;
    sel.value = '';
    if (!chave) return;
    voltarSelecao();
    const s = window.getSelection();
    const r = s.getRangeAt(0);
    r.deleteContents();
    const c = chip(chave);
    const espaco = document.createTextNode(' ');
    r.insertNode(espaco);
    r.insertNode(c);
    r.setStartAfter(espaco); r.collapse(true);
    s.removeAllRanges(); s.addRange(r);
}

/** Blocos de texto (títulos, parágrafos, itens) com os campos como [Rótulo]. */
function blocos(html) {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    return Array.from(doc.body.querySelectorAll('h1,h2,h3,p,li')).map((b) => b.textContent.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => `[${campoPorChave(k).rotulo}]`).replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** Diferenças por parágrafo (LCS): o que saiu do modelo e o que entrou. */
function diferencas(a, b) {
    const m = a.length; const n = b.length;
    const L = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = [];
    let i = 0; let j = 0;
    while (i < m && j < n) {
        if (a[i] === b[j]) { i++; j++; }
        else if (L[i + 1][j] >= L[i][j + 1]) out.push(['-', a[i++]]);
        else out.push(['+', b[j++]]);
    }
    while (i < m) out.push(['-', a[i++]]);
    while (j < n) out.push(['+', b[j++]]);
    return out;
}

function alternarDiff() {
    const box = document.getElementById('textoDiff');
    const btn = document.getElementById('btnDiff');
    if (!box.hidden) { box.hidden = true; btn.textContent = 'Ver diferenças do modelo'; return; }
    const d = diferencas(blocos(texto.modelo_html || ''), blocos(doEditor()));
    box.innerHTML = d.length
        ? `<p class="td-muted">${d.filter((x) => x[0] === '-').length} trecho(s) removido(s) e ${d.filter((x) => x[0] === '+').length} incluído(s) em relação ao modelo padrão:</p>`
          + d.map(([op, t]) => `<p class="diff-${op === '+' ? 'mais' : 'menos'}"><span aria-hidden="true">${op === '+' ? '+' : '−'}</span> <span class="sr-only">${op === '+' ? 'Incluído:' : 'Removido:'}</span>${esc(t)}</p>`).join('')
        : '<p class="td-muted">O texto está igual ao modelo padrão.</p>';
    box.hidden = false;
    btn.textContent = 'Esconder diferenças';
}

async function salvarTexto() {
    const html = doEditor();
    const corpo = { html };
    if (texto.situacao === 'enviado') {
        if (!window.confirm(`Este contrato já foi enviado para assinatura.\n\nAo salvar, o pedido atual na Autentique é cancelado (assinaturas já feitas deixam de valer). Depois revise o PDF e clique em "Aprovar e enviar": ${col.nome} recebe um novo e-mail para assinar a versão nova.`)) return;
        corpo.confirmar_cancelamento = true;
    }
    const btn = document.getElementById('btnSalvarTexto');
    btn.disabled = true;
    try {
        const r = await api('PUT', `/contratos/${encodeURIComponent(texto.id)}/texto`, corpo);
        closeModal('modalTexto');
        toast('Texto salvo', r.cancelou_assinatura ? 'Pedido de assinatura anterior cancelado. Revise o PDF e aprove o envio de novo.'
            : (Number(r.data.personalizado) ? 'PDF refeito com o texto novo. Revise e aprove o envio.' : 'O texto ficou igual ao modelo padrão. PDF refeito.'), 'success');
        await carregar();
    } catch (e) { avisarErro('Não foi possível salvar o texto')(e); } finally { btn.disabled = false; }
}

async function restaurarModelo() {
    if (!window.confirm('Voltar ao modelo padrão? As alterações feitas no texto deste contrato são descartadas (ficam registradas na auditoria).')) return;
    try {
        await api('DELETE', `/contratos/${encodeURIComponent(texto.id)}/texto`);
        closeModal('modalTexto');
        toast('Modelo padrão restaurado', 'PDF refeito.', 'success');
        await carregar();
    } catch (e) { avisarErro('Não foi possível restaurar')(e); }
}

async function alterarContrato() {
    const p = (contrato && contrato.pendencias) || [];
    const msg = p.length ? `Criar termo aditivo com as mudanças: ${p.map((x) => x.rotulo).join(', ')}?` : 'Criar um termo aditivo ao contrato assinado?';
    if (!window.confirm(`${msg}\n\nO contrato assinado não muda. O aditivo abre para edição, passa pela aprovação e precisa ser assinado de novo por ${col.nome} e pela empresa.`)) return;
    try {
        const ad = (await api('POST', `/colaboradores/${encodeURIComponent(COL_ID)}/aditivo`)).data;
        await carregarContrato();
        await abrirTexto(ad.id);
    } catch (e) { avisarErro('Não foi possível criar o aditivo')(e); }
}

async function dispensarPendencias() {
    if (!window.confirm('Marcar que essas mudanças não alteram o contrato (ex.: correção de digitação)? O aviso some e a decisão fica registrada na auditoria.')) return;
    try { await api('DELETE', `/colaboradores/${encodeURIComponent(COL_ID)}/contrato/pendencias`); toast('Aviso dispensado', '', 'success'); await carregarContrato(); }
    catch (e) { avisarErro('Não foi possível dispensar')(e); }
}

/* Init */
if (!['superadmin', 'admin'].includes(session.role)) document.querySelectorAll('[data-so-admin]').forEach((el) => el.remove());
initSidebar();
carregar();
