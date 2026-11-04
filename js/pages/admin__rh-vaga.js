/* Recrutamento — quadro de etapas da vaga e ficha da candidatura. */
/* ── nomes liberados para os data-on-* desta página (CSP sem unsafe-inline) ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('openModal', function () { return typeof openModal !== 'undefined' ? openModal : undefined; }, function (v) { openModal = v; });
  def('abrirAdicionar', function () { return typeof abrirAdicionar !== 'undefined' ? abrirAdicionar : undefined; }, function (v) { abrirAdicionar = v; });
  def('salvarCandidato', function () { return typeof salvarCandidato !== 'undefined' ? salvarCandidato : undefined; }, function (v) { salvarCandidato = v; });
  def('abrirCandidatura', function () { return typeof abrirCandidatura !== 'undefined' ? abrirCandidatura : undefined; }, function (v) { abrirCandidatura = v; });
  def('fecharPainel', function () { return typeof fecharPainel !== 'undefined' ? fecharPainel : undefined; }, function (v) { fecharPainel = v; });
  def('moverSelecionado', function () { return typeof moverSelecionado !== 'undefined' ? moverSelecionado : undefined; }, function (v) { moverSelecionado = v; });
  def('confirmarContratacao', function () { return typeof confirmarContratacao !== 'undefined' ? confirmarContratacao : undefined; }, function (v) { confirmarContratacao = v; });
  def('confirmarReprovacao', function () { return typeof confirmarReprovacao !== 'undefined' ? confirmarReprovacao : undefined; }, function (v) { confirmarReprovacao = v; });
  def('baixarCurriculo', function () { return typeof baixarCurriculo !== 'undefined' ? baixarCurriculo : undefined; }, function (v) { baixarCurriculo = v; });
  def('salvarAnotacao', function () { return typeof salvarAnotacao !== 'undefined' ? salvarAnotacao : undefined; }, function (v) { salvarAnotacao = v; });
  def('agendarEntrevista', function () { return typeof agendarEntrevista !== 'undefined' ? agendarEntrevista : undefined; }, function (v) { agendarEntrevista = v; });
  def('avaliar', function () { return typeof avaliar !== 'undefined' ? avaliar : undefined; }, function (v) { avaliar = v; });
})();
/* ── fim do bloco de escopo ── */

const session = auth.protect(['superadmin', 'admin', 'rh', 'tecnico', 'tech', 'financeiro']);
if (!session) throw new Error('Acesso negado');
const STAFF = ['superadmin', 'admin', 'rh'].includes(session.role);
const VAGA_ID = new URLSearchParams(window.location.search).get('id');

const ETAPAS = [
    ['recebido', 'Recebido'], ['triagem', 'Triagem'], ['entrevista', 'Entrevista'], ['teste_tecnico', 'Teste técnico'],
    ['proposta', 'Proposta'], ['contratado', 'Contratado'], ['reprovado', 'Reprovado'], ['desistiu', 'Desistiu'], ['excluido', 'Excluídos'],
];
const ROTULO = Object.fromEntries(ETAPAS);
const ATIVAS = ['recebido', 'triagem', 'entrevista', 'teste_tecnico', 'proposta'];
const confirmarExclusao = (nome) => window.confirm(`Mover ${nome} para Excluídos?\n\nA candidatura sai das etapas em andamento. Para reativar, é só mover de volta para uma etapa de Recebido a Proposta.`);
const ORIGEM = { site: 'Site', manual: 'Manual', indicacao: 'Indicação', banco_talentos: 'Banco de talentos' };
const SITUACAO = { rascunho: 'Rascunho', em_aprovacao: 'Em aprovação', ajustes_solicitados: 'Ajustes solicitados', aberta: 'Aberta', pausada: 'Pausada', preenchida: 'Preenchida', encerrada: 'Encerrada', rejeitada: 'Rejeitada' };

let vaga = null;
let candidaturas = [];
let atual = null; // candidatura aberta no painel
let equipe = [];

async function api(method, url, body, isForm) {
    const headers = Object.assign({}, auth.authHeader());
    if (!isForm && body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch('/api/rh' + url, { method, headers, body: body === undefined ? undefined : (isForm ? body : JSON.stringify(body)) });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { toast('Sessão expirada', 'Entre de novo.', 'error'); throw new Error('401'); }
    if (!res.ok || data.success === false) throw new Error(data.error || ('Erro ' + res.status));
    return data.data;
}
const avisarErro = (titulo) => (e) => { if (e.message !== '401') toast(titulo, e.message, 'error'); };

function diasDesde(d) {
    if (!d) return 0;
    return Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86400000));
}
function dataHora(d) {
    if (!d) return '';
    try { return new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); } catch (e) { return String(d); }
}

async function carregar() {
    if (!VAGA_ID) { window.location.href = 'rh-vagas.html'; return; }
    try {
        [vaga, candidaturas] = await Promise.all([api('GET', `/vagas/${encodeURIComponent(VAGA_ID)}`), api('GET', `/vagas/${encodeURIComponent(VAGA_ID)}/candidaturas`)]);
        renderCabecalho();
        renderQuadro();
    } catch (e) {
        if (e.message === '401') return;
        document.getElementById('vagaCab').innerHTML = `<div class="empty-state">Não foi possível abrir a vaga: ${esc(e.message)} <a href="rh-vagas.html">Voltar</a></div>`;
    }
}

function renderCabecalho() {
    document.title = 'Renostter CRM — ' + vaga.titulo;
    document.getElementById('vagaCab').innerHTML = `<div>
        <h2>${esc(vaga.titulo)}</h2>
        <div class="meta">${esc(SITUACAO[vaga.situacao] || vaga.situacao)} · ${esc(vaga.tipo_contrato)} · ${vaga.quantidade} vaga(s)${vaga.gestor_nome ? ' · Gestor: ' + esc(vaga.gestor_nome) : ''}</div>
    </div>`;
    document.getElementById('btnAdicionar').style.display = STAFF && vaga.situacao === 'aberta' ? '' : 'none';
}

function renderQuadro() {
    const el = document.getElementById('quadro');
    el.innerHTML = ETAPAS.map(([k, rot]) => {
        const doEtapa = candidaturas.filter((c) => c.etapa === k);
        const cartoes = doEtapa.map((c) => `<button type="button" class="cartao" data-on-click="abrirCandidatura('${c.id}')"${STAFF && c.etapa !== 'contratado' ? ` draggable="true" data-cand="${c.id}"` : ''}>
            <strong>${esc(c.candidato.nome)}</strong>
            ${c.nota_aderencia !== null ? `<span class="nota">Aderência ${c.nota_aderencia}</span>` : ''}
            <small>${esc(ORIGEM[c.origem] || c.origem)} · ${diasDesde(c.etapa_desde)} dia(s) na etapa</small>
        </button>`).join('');
        return `<section class="coluna" aria-label="${esc(rot)}" data-etapa="${k}"><h4><span>${esc(rot)}</span><span>${doEtapa.length}</span></h4>${cartoes || '<small class="td-muted">—</small>'}</section>`;
    }).join('');
}

const TIPO_EVENTO = {
    etapa: (e) => e.etapa_de ? `Moveu de ${ROTULO[e.etapa_de] || e.etapa_de} para ${ROTULO[e.etapa_para] || e.etapa_para}` : `Candidatura recebida`,
    anotacao: () => 'Anotação',
    entrevista_agendada: (e) => `Entrevista agendada para ${dataHora(e.entrevista_em)}${e.entrevista_local ? ' — ' + e.entrevista_local : ''}${e.entrevistador_nome ? ' (com ' + e.entrevistador_nome + ')' : ''}`,
    entrevista_realizada: (e) => `Entrevista realizada — nota ${e.nota}`,
    avaliacao: (e) => `Avaliação — nota ${e.nota}/5`,
    email_enviado: () => 'E-mail',
};

function renderPainel() {
    const c = atual;
    document.getElementById('pNome').textContent = c.candidato.nome;
    document.getElementById('pEtapa').textContent = (ROTULO[c.etapa] || c.etapa) + (c.nota_aderencia !== null ? ` · Aderência ${c.nota_aderencia}` : '');
    const curriculo = (c.arquivos || []).filter((a) => a.categoria === 'curriculo');
    // a lista mostra a etapa atual; escolher outra já move (sem botão extra)
    const opcoesEtapa = ETAPAS.map(([k, r]) => `<option value="${k}"${k === c.etapa ? ' selected' : ''}>${esc(r)}${k === c.etapa ? ' (atual)' : ''}</option>`).join('');
    const opcoesEquipe = '<option value="">—</option>' + equipe.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
    const eventos = (c.eventos || []).slice().reverse().map((e) => `<li><time>${esc(dataHora(e.created_at))}${e.autor_nome ? ' · ' + esc(e.autor_nome) : ''}</time>
        ${esc((TIPO_EVENTO[e.tipo] || (() => e.tipo))(e))}${e.texto ? `<div class="td-muted">${esc(e.texto)}</div>` : ''}</li>`).join('');
    document.getElementById('painelCorpo').innerHTML = `
      <div class="bloco"><h5>Contato</h5><dl class="dados">
        <dt>E-mail</dt><dd>${esc(c.candidato.email)}</dd>
        <dt>Telefone</dt><dd>${esc(c.candidato.telefone || '—')}</dd>
        <dt>Cidade</dt><dd>${esc(c.candidato.cidade || '—')}</dd>
        <dt>Origem</dt><dd>${esc(ORIGEM[c.origem] || c.origem)}</dd>
      </dl>${c.mensagem ? `<p class="td-muted" style="margin:8px 0 0">${esc(c.mensagem)}</p>` : ''}</div>
      <div class="bloco"><h5>Currículo</h5>${curriculo.length
        ? curriculo.map((a) => `<button class="btn btn-ghost btn-sm" data-on-click="baixarCurriculo('${a.id}')">Baixar ${esc(a.nome_original || 'currículo')}</button>`).join(' ')
        : '<span class="td-muted">Sem currículo anexado.</span>'}</div>
      <div class="bloco"><h5>Etapa</h5><div class="acoes-linha">
        <select class="form-input" id="pMoverPara" style="max-width:240px" aria-label="Etapa da candidatura" data-on-change="moverSelecionado()"${STAFF && c.etapa !== 'contratado' ? '' : ' disabled'}>${opcoesEtapa}</select></div>
        <small class="td-muted">Escolha a etapa para mover na hora (ou arraste o cartão no quadro).</small>
        ${c.etapa === 'reprovado' && c.motivo_reprovacao ? `<p class="td-muted" style="margin:8px 0 0">Motivo: ${esc(c.motivo_reprovacao)}</p>` : ''}</div>
      <div class="bloco"><h5>Agendar entrevista</h5>
        <div class="form-row">
          <div class="form-group"><label class="form-label" for="pEntrevistaEm">Data e hora</label><input class="form-input" type="datetime-local" id="pEntrevistaEm" /></div>
          <div class="form-group"><label class="form-label" for="pEntrevistador">Entrevistador</label><select class="form-input" id="pEntrevistador">${opcoesEquipe}</select></div>
        </div>
        <div class="form-group"><label class="form-label" for="pLocal">Local ou link</label><input class="form-input" id="pLocal" maxlength="300" /></div>
        <button class="btn btn-ghost btn-sm" data-on-click="agendarEntrevista()">Agendar</button></div>
      <div class="bloco"><h5>Avaliar</h5><div class="acoes-linha">
        <select class="form-input" id="pNota" style="max-width:170px" aria-label="Nota"><option value="5">5 — Excelente</option><option value="4">4 — Bom</option><option value="3" selected>3 — Regular</option><option value="2">2 — Fraco</option><option value="1">1 — Inadequado</option></select>
        <select class="form-input" id="pTipoAvaliacao" style="max-width:200px" aria-label="Tipo"><option value="avaliacao">Avaliação geral</option><option value="entrevista_realizada">Entrevista realizada</option></select></div>
        <textarea class="form-input form-textarea" id="pComentario" rows="2" placeholder="Comentário" style="margin-top:8px"></textarea>
        <button class="btn btn-ghost btn-sm" style="margin-top:8px" data-on-click="avaliar()">Registrar avaliação</button></div>
      <div class="bloco"><h5>Anotação</h5>
        <textarea class="form-input form-textarea" id="pAnotacao" rows="2"></textarea>
        <button class="btn btn-ghost btn-sm" style="margin-top:8px" data-on-click="salvarAnotacao()">Salvar anotação</button></div>
      <div class="bloco"><h5>Histórico</h5><ul class="linha-tempo">${eventos || '<li>Sem registros.</li>'}</ul></div>`;
}

async function abrirCandidatura(id) {
    try {
        atual = await api('GET', `/candidaturas/${encodeURIComponent(id)}`);
        renderPainel();
        document.getElementById('painel').classList.add('aberto');
    } catch (e) { avisarErro('Não foi possível abrir')(e); }
}
function fecharPainel() { document.getElementById('painel').classList.remove('aberto'); atual = null; }

async function recarregarAtual() {
    const id = atual && atual.id;
    candidaturas = await api('GET', `/vagas/${encodeURIComponent(VAGA_ID)}/candidaturas`);
    renderQuadro();
    if (id) { atual = await api('GET', `/candidaturas/${encodeURIComponent(id)}`); renderPainel(); }
}

async function moverSelecionado() {
    const sel = document.getElementById('pMoverPara');
    const para = sel.value;
    // a lista volta para a etapa atual; ela muda sozinha quando a mudança for gravada
    sel.value = atual.etapa;
    if (para === atual.etapa) return;
    if (['reprovado', 'desistiu'].includes(atual.etapa) && !['triagem', 'excluido'].includes(para)) {
        return toast('Candidatura encerrada', 'Só é possível reabrir para Triagem (ou mover para Excluídos).', 'warning');
    }
    if (atual.etapa === 'excluido' && !ATIVAS.includes(para)) {
        return toast('Candidatura excluída', 'Para reativar, escolha uma etapa de Recebido a Proposta.', 'warning');
    }
    if (para === 'reprovado') {
        document.getElementById('rMotivo').value = '';
        document.getElementById('rEnviarRetorno').checked = false;
        openModal('modalReprovar');
        return;
    }
    if (para === 'contratado') {
        if (!['entrevista', 'teste_tecnico', 'proposta'].includes(atual.etapa)) {
            return toast('Ainda não dá para contratar', 'Leve o candidato até Entrevista, Teste técnico ou Proposta antes.', 'warning');
        }
        return abrirContratar();
    }
    if (para === 'excluido' && !confirmarExclusao(atual.candidato.nome)) return;
    sel.disabled = true;
    try {
        await api('POST', `/candidaturas/${atual.id}/etapa`, { para });
        toast(atual.etapa === 'excluido' ? 'Candidatura reativada' : 'Etapa atualizada', `${atual.candidato.nome} → ${ROTULO[para]}`, 'success');
        await recarregarAtual();
    } catch (e) { avisarErro('Não foi possível mover')(e); sel.disabled = false; }
}

function abrirContratar() {
    if (!STAFF) return toast('Sem permissão', 'Só o RH pode contratar.', 'warning');
    document.getElementById('cNomeCandidato').textContent = atual.candidato.nome;
    const v = (id, x) => { document.getElementById(id).value = x == null ? '' : x; };
    v('cCargo', vaga.titulo); v('cArea', vaga.area); v('cTipo', vaga.tipo_contrato || 'CLT');
    v('cAdmissao', ''); v('cSalario', vaga.salario_tipo === 'valor' ? vaga.salario_valor : ''); v('cCpf', ''); v('cPerfil', 'tecnico');
    const sel = document.getElementById('cGestor');
    sel.innerHTML = '<option value="">— Sem gestor —</option>' + equipe.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
    sel.value = vaga.gestor_id || '';
    openModal('modalContratar');
}

async function confirmarContratacao() {
    const g = (id) => document.getElementById(id).value.trim();
    if (!g('cCargo') || !g('cAdmissao')) return toast('Campos obrigatórios', 'Preencha cargo e data de admissão.', 'warning');
    const btn = document.getElementById('btnContratar');
    btn.disabled = true;
    try {
        const r = await api('POST', `/candidaturas/${atual.id}/contratar`, { cargo: g('cCargo'), area: g('cArea'), tipo_contrato: g('cTipo'),
            admissao: g('cAdmissao'), salario: g('cSalario'), cpf: g('cCpf'), gestor_id: g('cGestor'), perfil_erp: g('cPerfil') });
        closeModal('modalContratar');
        toast('Contratado', r.vagaPreenchida ? 'A vaga foi marcada como preenchida e saiu do site.' : 'Abrindo a ficha do colaborador…', 'success');
        setTimeout(() => { window.location.href = 'rh-colaborador.html?id=' + encodeURIComponent(r.colaborador.id); }, 1200);
    } catch (e) { avisarErro('Não foi possível contratar')(e); } finally { btn.disabled = false; }
}

async function confirmarReprovacao() {
    const motivo = document.getElementById('rMotivo').value.trim();
    if (!motivo) return toast('Informe o motivo', '', 'warning');
    try {
        await api('POST', `/candidaturas/${atual.id}/etapa`, { para: 'reprovado', motivo, enviarRetorno: document.getElementById('rEnviarRetorno').checked });
        closeModal('modalReprovar');
        toast('Candidato reprovado', '', 'success');
        await recarregarAtual();
    } catch (e) { avisarErro('Não foi possível reprovar')(e); }
}

async function registrar(corpo, ok) {
    try {
        await api('POST', `/candidaturas/${atual.id}/eventos`, corpo);
        toast(ok, '', 'success');
        await recarregarAtual();
    } catch (e) { avisarErro('Não foi possível registrar')(e); }
}
function salvarAnotacao() {
    const texto = document.getElementById('pAnotacao').value.trim();
    if (!texto) return toast('Escreva a anotação', '', 'warning');
    registrar({ tipo: 'anotacao', texto }, 'Anotação salva');
}
function agendarEntrevista() {
    const quando = document.getElementById('pEntrevistaEm').value;
    if (!quando) return toast('Informe a data e hora', '', 'warning');
    registrar({ tipo: 'entrevista_agendada', entrevistaEm: new Date(quando).toISOString(),
        entrevistaLocal: document.getElementById('pLocal').value, entrevistadorId: document.getElementById('pEntrevistador').value }, 'Entrevista agendada');
}
function avaliar() {
    registrar({ tipo: document.getElementById('pTipoAvaliacao').value, nota: Number(document.getElementById('pNota').value),
        texto: document.getElementById('pComentario').value }, 'Avaliação registrada');
}

async function baixarCurriculo(arquivoId) {
    try {
        const res = await fetch('/api/rh/arquivos/' + encodeURIComponent(arquivoId), { headers: auth.authHeader() });
        if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || ('Erro ' + res.status)); }
        const cd = res.headers.get('content-disposition') || '';
        const m = /filename\*=UTF-8''([^;]+)/.exec(cd);
        const nome = m ? decodeURIComponent(m[1]) : 'curriculo';
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { toast('Não foi possível baixar', e.message, 'error'); }
}

function abrirAdicionar() {
    ['aNome', 'aEmail', 'aTelefone', 'aCidade', 'aMensagem'].forEach((id) => { document.getElementById(id).value = ''; });
    document.getElementById('aCurriculo').value = '';
    document.getElementById('aOrigem').value = 'manual';
    document.getElementById('aEnviarEmail').checked = true;
    openModal('modalAdicionar');
    document.getElementById('aNome').focus();
}

async function salvarCandidato() {
    const g = (id) => document.getElementById(id).value.trim();
    if (!g('aNome') || !g('aEmail')) return toast('Campos obrigatórios', 'Preencha nome e e-mail.', 'warning');
    const arq = document.getElementById('aCurriculo').files[0];
    if (arq && arq.size > 5 * 1024 * 1024) return toast('Arquivo grande demais', 'O currículo pode ter até 5 MB.', 'warning');
    const f = new FormData();
    f.append('nome', g('aNome')); f.append('email', g('aEmail')); f.append('telefone', g('aTelefone'));
    f.append('cidade', g('aCidade')); f.append('mensagem', g('aMensagem')); f.append('origem', document.getElementById('aOrigem').value);
    f.append('enviarEmail', document.getElementById('aEnviarEmail').checked ? '1' : '0');
    if (arq) f.append('curriculo', arq, arq.name);
    const btn = document.getElementById('btnSalvarCandidato');
    btn.disabled = true;
    try {
        await api('POST', `/vagas/${encodeURIComponent(VAGA_ID)}/candidaturas`, f, true);
        closeModal('modalAdicionar');
        toast('Candidato adicionado', '', 'success');
        candidaturas = await api('GET', `/vagas/${encodeURIComponent(VAGA_ID)}/candidaturas`);
        renderQuadro();
    } catch (e) { avisarErro('Não foi possível adicionar')(e); } finally { btn.disabled = false; }
}

async function carregarEquipe() {
    try {
        const res = await fetch('/api/rh/equipe', { headers: auth.authHeader() });
        const d = await res.json();
        equipe = (d.data || []).filter((u) => u.role !== 'cliente');
    } catch (e) { equipe = []; }
}

/* ── Arrastar cartões entre etapas (RH, Admin, Super Admin). Mesmas regras do "Mover":
   Reprovado pede o motivo, Contratado abre o formulário de contratação. ── */
let arrastando = null;
function ligarArraste() {
    const quadro = document.getElementById('quadro');
    if (!STAFF || quadro.dataset.arraste) return;
    quadro.dataset.arraste = '1';
    quadro.addEventListener('dragstart', (ev) => {
        const card = ev.target.closest && ev.target.closest('[data-cand]');
        if (!card) return;
        arrastando = card.dataset.cand;
        ev.dataTransfer.effectAllowed = 'move';
        try { ev.dataTransfer.setData('text/plain', arrastando); } catch (e) { /* alguns navegadores */ }
        card.classList.add('arrastando');
    });
    quadro.addEventListener('dragend', (ev) => {
        const card = ev.target.closest && ev.target.closest('[data-cand]');
        if (card) card.classList.remove('arrastando');
        quadro.querySelectorAll('.coluna.alvo').forEach((c) => c.classList.remove('alvo'));
        arrastando = null;
    });
    quadro.addEventListener('dragover', (ev) => {
        if (!arrastando) return;
        // rolagem automática: perto da borda do quadro, ele anda para o lado (colunas fora da tela)
        const r = quadro.getBoundingClientRect();
        if (ev.clientX > r.right - 80) quadro.scrollLeft += 24;
        else if (ev.clientX < r.left + 80) quadro.scrollLeft -= 24;
        const col = ev.target.closest && ev.target.closest('.coluna[data-etapa]');
        if (!col) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'move';
        quadro.querySelectorAll('.coluna.alvo').forEach((c) => { if (c !== col) c.classList.remove('alvo'); });
        col.classList.add('alvo');
    });
    quadro.addEventListener('drop', async (ev) => {
        const col = ev.target.closest && ev.target.closest('.coluna[data-etapa]');
        if (!col || !arrastando) return;
        ev.preventDefault();
        col.classList.remove('alvo');
        const id = arrastando;
        arrastando = null;
        await soltarEm(id, col.dataset.etapa);
    });
}

async function soltarEm(id, para) {
    const c = candidaturas.find((x) => x.id === id);
    if (!c || c.etapa === para) return;
    if (c.etapa === 'contratado') return toast('Já contratado', 'Para desfazer, cancele o contrato ou desligue na ficha do colaborador.', 'warning');
    if (c.etapa === 'excluido' && !ATIVAS.includes(para)) {
        return toast('Candidatura excluída', 'Para reativar, arraste para uma etapa de Recebido a Proposta.', 'warning');
    }
    if (['reprovado', 'desistiu'].includes(c.etapa) && !['triagem', 'excluido'].includes(para)) {
        return toast('Candidatura encerrada', 'Só é possível reabrir para Triagem (ou mover para Excluídos).', 'warning');
    }
    if (para === 'excluido' && !confirmarExclusao(c.candidato.nome)) return;
    try { atual = await api('GET', `/candidaturas/${encodeURIComponent(id)}`); }
    catch (e) { return avisarErro('Não foi possível abrir')(e); }
    if (para === 'reprovado') {
        document.getElementById('rMotivo').value = '';
        document.getElementById('rEnviarRetorno').checked = false;
        openModal('modalReprovar');
        return;
    }
    if (para === 'contratado') {
        if (!['entrevista', 'teste_tecnico', 'proposta'].includes(c.etapa)) {
            return toast('Ainda não dá para contratar', 'Leve o candidato até Entrevista, Teste técnico ou Proposta antes.', 'warning');
        }
        return abrirContratar();
    }
    try {
        await api('POST', `/candidaturas/${encodeURIComponent(id)}/etapa`, { para });
        toast(c.etapa === 'excluido' ? 'Candidatura reativada' : 'Etapa atualizada', `${c.candidato.nome} → ${ROTULO[para]}`, 'success');
        await recarregarAtual();
    } catch (e) { avisarErro('Não foi possível mover')(e); }
}

/* Init */
if (!['superadmin', 'admin'].includes(session.role)) document.querySelectorAll('[data-so-admin]').forEach((el) => el.remove());
initSidebar();
carregarEquipe();
ligarArraste();
carregar();
