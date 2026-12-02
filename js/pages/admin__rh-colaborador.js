/* ── bloco de escopo (CSP: handlers data-on-* resolvidos por window.__cspScope) ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('openModal', function () { return typeof openModal !== 'undefined' ? openModal : undefined; }, function (v) { openModal = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('abrirEdicao', function () { return typeof abrirEdicao !== 'undefined' ? abrirEdicao : undefined; }, function (v) { abrirEdicao = v; });
  def('salvarEdicao', function () { return typeof salvarEdicao !== 'undefined' ? salvarEdicao : undefined; }, function (v) { salvarEdicao = v; });
  def('verCpf', function () { return typeof verCpf !== 'undefined' ? verCpf : undefined; }, function (v) { verCpf = v; });
  def('ativar', function () { return typeof ativar !== 'undefined' ? ativar : undefined; }, function (v) { ativar = v; });
  def('mudarSituacao', function () { return typeof mudarSituacao !== 'undefined' ? mudarSituacao : undefined; }, function (v) { mudarSituacao = v; });
  def('abrirDesligar', function () { return typeof abrirDesligar !== 'undefined' ? abrirDesligar : undefined; }, function (v) { abrirDesligar = v; });
  def('confirmarDesligamento', function () { return typeof confirmarDesligamento !== 'undefined' ? confirmarDesligamento : undefined; }, function (v) { confirmarDesligamento = v; });
  def('enviarDocumento', function () { return typeof enviarDocumento !== 'undefined' ? enviarDocumento : undefined; }, function (v) { enviarDocumento = v; });
  def('baixarDocumento', function () { return typeof baixarDocumento !== 'undefined' ? baixarDocumento : undefined; }, function (v) { baixarDocumento = v; });
  def('removerDocumento', function () { return typeof removerDocumento !== 'undefined' ? removerDocumento : undefined; }, function (v) { removerDocumento = v; });
  def('carregarDesempenho', function () { return typeof carregarDesempenho !== 'undefined' ? carregarDesempenho : undefined; }, function (v) { carregarDesempenho = v; });
  def('abrirCertificacao', function () { return typeof abrirCertificacao !== 'undefined' ? abrirCertificacao : undefined; }, function (v) { abrirCertificacao = v; });
  def('editarCertificacao', function () { return typeof editarCertificacao !== 'undefined' ? editarCertificacao : undefined; }, function (v) { editarCertificacao = v; });
  def('salvarCertificacao', function () { return typeof salvarCertificacao !== 'undefined' ? salvarCertificacao : undefined; }, function (v) { salvarCertificacao = v; });
  def('removerCertificacao', function () { return typeof removerCertificacao !== 'undefined' ? removerCertificacao : undefined; }, function (v) { removerCertificacao = v; });
  def('toggleOutro', function () { return typeof toggleOutro !== 'undefined' ? toggleOutro : undefined; }, function (v) { toggleOutro = v; });
  def('verChamados', function () { return typeof verChamados !== 'undefined' ? verChamados : undefined; }, function (v) { verChamados = v; });
  def('criarContrato', function () { return typeof criarContrato !== 'undefined' ? criarContrato : undefined; }, function (v) { criarContrato = v; });
  def('gerarContrato', function () { return typeof gerarContrato !== 'undefined' ? gerarContrato : undefined; }, function (v) { gerarContrato = v; });
  def('enviarContrato', function () { return typeof enviarContrato !== 'undefined' ? enviarContrato : undefined; }, function (v) { enviarContrato = v; });
  def('cancelarContrato', function () { return typeof cancelarContrato !== 'undefined' ? cancelarContrato : undefined; }, function (v) { cancelarContrato = v; });
  def('copiarLinkContrato', function () { return typeof copiarLinkContrato !== 'undefined' ? copiarLinkContrato : undefined; }, function (v) { copiarLinkContrato = v; });
  def('reenviarContrato', function () { return typeof reenviarContrato !== 'undefined' ? reenviarContrato : undefined; }, function (v) { reenviarContrato = v; });
  def('excluirFicha', function () { return typeof excluirFicha !== 'undefined' ? excluirFicha : undefined; }, function (v) { excluirFicha = v; });
  def('mostrarExtras', function () { return typeof mostrarExtras !== 'undefined' ? mostrarExtras : undefined; }, function (v) { mostrarExtras = v; });
  def('verificarContrato', function () { return typeof verificarContrato !== 'undefined' ? verificarContrato : undefined; }, function (v) { verificarContrato = v; });
  def('abrirTexto', function () { return typeof abrirTexto !== 'undefined' ? abrirTexto : undefined; }, function (v) { abrirTexto = v; });
  def('formatar', function () { return typeof formatar !== 'undefined' ? formatar : undefined; }, function (v) { formatar = v; });
  def('novaClausula', function () { return typeof novaClausula !== 'undefined' ? novaClausula : undefined; }, function (v) { novaClausula = v; });
  def('renumerarClausulas', function () { return typeof renumerarClausulas !== 'undefined' ? renumerarClausulas : undefined; }, function (v) { renumerarClausulas = v; });
  def('inserirCampo', function () { return typeof inserirCampo !== 'undefined' ? inserirCampo : undefined; }, function (v) { inserirCampo = v; });
  def('alternarDiff', function () { return typeof alternarDiff !== 'undefined' ? alternarDiff : undefined; }, function (v) { alternarDiff = v; });
  def('salvarTexto', function () { return typeof salvarTexto !== 'undefined' ? salvarTexto : undefined; }, function (v) { salvarTexto = v; });
  def('restaurarModelo', function () { return typeof restaurarModelo !== 'undefined' ? restaurarModelo : undefined; }, function (v) { restaurarModelo = v; });
  def('alterarContrato', function () { return typeof alterarContrato !== 'undefined' ? alterarContrato : undefined; }, function (v) { alterarContrato = v; });
  def('dispensarPendencias', function () { return typeof dispensarPendencias !== 'undefined' ? dispensarPendencias : undefined; }, function (v) { dispensarPendencias = v; });
})();
/* ── fim do bloco de escopo ── */

const session = auth.protect(['superadmin', 'admin', 'rh', 'tecnico', 'tech', 'financeiro']);
if (!session) throw new Error('Acesso negado');
const STAFF = ['superadmin', 'admin', 'rh'].includes(session.role);
const COL_ID = new URLSearchParams(window.location.search).get('id');

const SITUACAO_COLAB = {
    em_admissao: ['Em admissão', 'badge-yellow'], ativo: ['Ativo', 'badge-green'], afastado: ['Afastado', 'badge-orange'],
    ferias: ['Férias', 'badge-blue'], desligado: ['Desligado', 'badge-gray'],
};
const TIPO = { CLT: 'CLT', PJ: 'PJ', Estagio: 'Estágio', Freelancer: 'Freelancer' };
const PERFIL = { tecnico: 'Técnico', financeiro: 'Financeiro', rh: 'RH', admin: 'Admin', nenhum: 'Sem acesso' };
const CATEGORIA = { aso: 'ASO', documento_identidade: 'Documento de identidade', comprovante: 'Comprovante', contrato: 'Contrato',
    contrato_assinado: 'Contrato assinado', certificado: 'Certificado', outro: 'Outro' };

/** Contrato e aditivo com rótulo claro: o PDF não assinado não pode parecer documento válido. */
function rotuloDocumento(a) {
    const aditivo = /^Termo aditivo/i.test(a.nome_original || '');
    if (a.categoria === 'contrato') return aditivo ? 'Termo aditivo (não assinado)' : 'Contrato (não assinado)';
    if (a.categoria === 'contrato_assinado') return aditivo ? 'Termo aditivo assinado' : 'Contrato assinado';
    return CATEGORIA[a.categoria] || a.categoria;
}

let col = null;
let cpfVisivel = null;
let certs = [];
let indic = null;
const SITUACAO_CERT = { valida: ['Válida', 'badge-green'], vencendo: ['Vence em breve', 'badge-yellow'], vencida: ['Vencida', 'badge-red'] };

async function api(method, url, body, isForm) {
    const headers = Object.assign({}, auth.authHeader());
    if (!isForm && body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch('/api/rh' + url, { method, headers, body: body === undefined ? undefined : (isForm ? body : JSON.stringify(body)) });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { toast('Sessão expirada', 'Entre de novo.', 'error'); throw new Error('401'); }
    if (!res.ok || data.success === false) throw new Error(data.error || ('Erro ' + res.status));
    return data;
}
const avisarErro = (titulo) => (e) => { if (e.message !== '401') toast(titulo, e.message, 'error'); };
const fmtData = (d) => { if (!d) return '—'; const s = String(d).slice(0, 10).split('-'); return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : String(d); };
const dataHora = (d) => { try { return new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); } catch (e) { return String(d || ''); } };
const tamanho = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

async function carregar() {
    try {
        col = (await api('GET', `/colaboradores/${encodeURIComponent(COL_ID)}`)).data;
        render();
        carregarCertificacoes();
        carregarDesempenho();
        if (STAFF) carregarContrato();
    } catch (e) {
        if (e.message === '401') return;
        document.getElementById('dados').innerHTML = `<dt>Erro</dt><dd>${esc(e.message)}</dd>`;
    }
}

function render() {
    const [rot, cls] = SITUACAO_COLAB[col.situacao] || [col.situacao, 'badge-gray'];
    document.getElementById('titulo').textContent = col.nome;
    const badge = document.getElementById('badgeSituacao');
    badge.textContent = rot; badge.className = 'badge ' + cls;
    const linha = (rotulo, valor) => `<dt>${esc(rotulo)}</dt><dd>${valor}</dd>`;
    const cpf = col.cpf_mascarado
        ? `${esc(cpfVisivel || col.cpf_mascarado)}${STAFF && !cpfVisivel ? ' <button class="btn btn-ghost btn-sm" data-on-click="verCpf()">Ver CPF</button>' : ''}`
        : '—';
    document.getElementById('dados').innerHTML = [
        linha('Cargo', esc(col.cargo || '—')), linha('Área', esc(col.area || '—')),
        linha('Contrato', esc(TIPO[col.tipo_contrato] || col.tipo_contrato || '—')),
        linha('Admissão', fmtData(col.admissao)),
        col.situacao === 'desligado' ? linha('Desligamento', `${fmtData(col.desligamento)} — ${esc(col.motivo_desligamento || '')}`) : '',
        linha('Gestor', esc(col.gestor_nome || '—')),
        linha('E-mail', esc(col.email || '—')), linha('Telefone', esc(col.telefone || '—')),
        STAFF ? linha('CPF', cpf) : '',
        STAFF ? linha('Salário / valor', esc(col.salario || '—')) : '',
        linha('Jornada', col.jornada_horas_dia ? esc(String(col.jornada_horas_dia).replace('.', ',')) + ' h por dia' : 'padrão da empresa'),
        STAFF ? linha('Custo da mão de obra', esc([col.custo_hora_fixo ? 'R$ ' + String(col.custo_hora_fixo).replace('.', ',') + '/h (fixo)' : null, col.custo_extra_mensal != null && col.custo_extra_mensal !== '' ? 'extra R$ ' + String(col.custo_extra_mensal).replace('.', ',') + '/mês' : null].filter(Boolean).join(' · ') || 'calculado pelo salário (padrões da empresa)')) : '',
        STAFF ? linha('Nacionalidade / estado civil', esc([col.nacionalidade, col.estado_civil].filter(Boolean).join(' · ') || '—')) : '',
        STAFF ? linha('RG / PIS / CTPS', esc([col.rg ? 'RG ' + col.rg : null, col.pis ? 'PIS ' + col.pis : null, col.ctps ? 'CTPS ' + col.ctps : null].filter(Boolean).join(' · ') || '—')) : '',
        STAFF ? linha('Endereço', esc(col.endereco || '—')) : '',
        linha('Acesso ao ERP', col.usuario_id
            ? `${esc(col.perfil_erp && col.perfil_erp !== 'nenhum' ? PERFIL[col.perfil_erp] : 'Acesso vinculado')} · ${Number(col.usuario_ativo) === 1 ? 'ativo' : 'desativado'}`
            : esc(col.perfil_erp && col.perfil_erp !== 'nenhum' ? `${PERFIL[col.perfil_erp]} (criado ao ativar)` : 'Sem acesso')),
    ].join('');

    const acoes = [];
    if (STAFF && col.situacao === 'em_admissao') acoes.push('<button class="btn btn-success btn-sm" data-on-click="ativar()">Ativar (concluir admissão)</button>');
    if (STAFF && ['ativo', 'afastado', 'ferias'].includes(col.situacao)) {
        for (const s of ['ativo', 'afastado', 'ferias']) {
            if (s !== col.situacao) acoes.push(`<button class="btn btn-ghost btn-sm" data-on-click="mudarSituacao('${s}')">Marcar ${esc(SITUACAO_COLAB[s][0].toLowerCase())}</button>`);
        }
    }
    if (STAFF && col.situacao !== 'desligado') acoes.push('<button class="btn btn-danger btn-sm" data-on-click="abrirDesligar()">Desligar</button>');
    if (col.pode_excluir) acoes.push('<button class="btn btn-danger btn-sm" data-on-click="excluirFicha()">Excluir ficha</button>');
    document.getElementById('acoesTopo').innerHTML = acoes.join('');
    document.getElementById('btnEditar').style.display = STAFF && col.situacao !== 'desligado' ? '' : 'none';

    if (STAFF) {
        document.getElementById('cardDocumentos').style.display = '';
        document.getElementById('cardAcessos').style.display = '';
        const docs = col.arquivos || [];
        document.getElementById('documentos').innerHTML = docs.length ? docs.map((a) => `<li>
            <div><strong>${esc(rotuloDocumento(a))}</strong><small>${esc(a.nome_original || '')} · ${tamanho(Number(a.tamanho))} · ${esc(dataHora(a.created_at))}</small></div>
            <span class="acoes-linha"><button class="btn btn-ghost btn-sm" data-on-click="baixarDocumento('${a.id}')">Baixar</button>
            <button class="btn btn-ghost btn-sm" data-on-click="removerDocumento('${a.id}')">Remover</button></span></li>`).join('')
            : '<li class="td-muted">Nenhum documento.</li>';
        const ac = col.ultimosAcessos || [];
        document.getElementById('acessos').innerHTML = ac.length ? ac.map((x) => `<li><div>${esc(x.user_name || '—')}<small>${esc(x.nome_original || '')}</small></div>
            <small>${esc(dataHora(x.created_at))}</small></li>`).join('') : '<li class="td-muted">Nenhum acesso registrado.</li>';
    }
}

async function verCpf() {
    try { cpfVisivel = (await api('POST', `/colaboradores/${encodeURIComponent(COL_ID)}/cpf`)).data.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'); render(); }
    catch (e) { avisarErro('Não foi possível mostrar o CPF')(e); }
}

async function ativar() {
    const comAcesso = col.perfil_erp && col.perfil_erp !== 'nenhum';
    const aviso = comAcesso
        ? `Concluir a admissão de ${col.nome}?\n\nSerá criado o acesso ao ERP (${PERFIL[col.perfil_erp]}) e enviado o convite para ${col.email || '(sem e-mail)'}.`
        : `Concluir a admissão de ${col.nome}? (sem acesso ao ERP)`;
    if (!window.confirm(aviso)) return;
    try {
        const r = await api('POST', `/colaboradores/${encodeURIComponent(COL_ID)}/ativar`);
        toast('Colaborador ativo', r.conviteEmail === 'smtp' ? 'Convite de acesso enviado por e-mail.' : (r.conviteEmail ? 'Acesso criado (e-mail não configurado).' : ''), 'success');
        col = r.data; render();
    } catch (e) { avisarErro('Não foi possível ativar')(e); }
}

async function mudarSituacao(situacao) {
    try { col = (await api('POST', `/colaboradores/${encodeURIComponent(COL_ID)}/situacao`, { situacao })).data; render(); toast('Situação atualizada', '', 'success'); }
    catch (e) { avisarErro('Não foi possível mudar a situação')(e); }
}

function abrirDesligar() {
    document.getElementById('dData').value = new Date().toISOString().slice(0, 10);
    document.getElementById('dMotivo').value = '';
    openModal('modalDesligar');
}

async function confirmarDesligamento() {
    const motivo = document.getElementById('dMotivo').value.trim();
    if (!motivo) return toast('Informe o motivo', '', 'warning');
    try {
        col = (await api('POST', `/colaboradores/${encodeURIComponent(COL_ID)}/desligar`, { data: document.getElementById('dData').value, motivo })).data;
        closeModal('modalDesligar'); render();
        toast('Colaborador desligado', col.usuario_id ? 'O acesso ao ERP foi desativado.' : '', 'success');
    } catch (e) { avisarErro('Não foi possível desligar')(e); }
}

async function carregarGestores(selecionado) {
    const sel = document.getElementById('eGestor');
    try {
        const d = await api('GET', '/equipe');
        sel.innerHTML = '<option value="">— Sem gestor —</option>' + (d.data || []).map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
    } catch (e) { /* mantém "sem gestor" */ }
    sel.value = selecionado || '';
}

async function abrirEdicao() {
    const v = (id, x) => { document.getElementById(id).value = x == null ? '' : x; };
    v('eNome', col.nome); v('eEmail', col.email); v('eTelefone', col.telefone); v('eCargo', col.cargo); v('eArea', col.area);
    v('eTipo', col.tipo_contrato || 'CLT'); v('eAdmissao', col.admissao ? String(col.admissao).slice(0, 10) : '');
    v('eSalario', col.salario); v('eCpf', ''); v('ePerfil', col.perfil_erp || 'nenhum');
    const br = (x) => (x == null || x === '' ? '' : String(x).replace('.', ','));
    v('eJornada', br(col.jornada_horas_dia)); v('eCustoExtra', br(col.custo_extra_mensal)); v('eCustoHora', br(col.custo_hora_fixo));
    v('eNacionalidade', col.nacionalidade); v('eEstadoCivil', col.estado_civil || ''); v('eRg', col.rg); v('ePis', col.pis); v('eCtps', col.ctps); v('eEndereco', col.endereco);
    document.getElementById('ePerfil').disabled = !!col.usuario_id;
    document.getElementById('eEmail').disabled = !!col.usuario_id; // com acesso criado, e-mail e perfil mudam em Usuários
    await carregarGestores(col.gestor_id);
    mostrarExtras();
    openModal('modalEditar');
}

/* Campos do contrato por tipo (vão para o texto do contrato). */
const EXTRAS = {
    PJ: [['cnpj_contratada', 'CNPJ da empresa contratada', 'text', 20], ['forma_pagamento', 'Forma de pagamento (ex.: mensal, por chamado)', 'text', 120],
        ['escopo', 'Escopo dos serviços', 'area', 1500]],
    Freelancer: [['prazo', 'Prazo de entrega (ex.: 30/12/2026)', 'text', 60], ['forma_pagamento', 'Forma de pagamento (ex.: por entrega, por hora)', 'text', 120],
        ['escopo', 'Serviços a entregar', 'area', 1500]],
    Estagio: [['modalidade', 'Modalidade', 'sel:não obrigatório|obrigatório'], ['vigencia_fim', 'Fim do estágio (máx. 2 anos)', 'date'],
        ['curso', 'Curso', 'text', 120], ['periodo', 'Período/semestre', 'text', 60], ['matricula', 'Matrícula', 'text', 40],
        ['jornada_diaria', 'Horas por dia (até 6)', 'sel:6|5|4|3|2|1'], ['horario', 'Horário (ex.: 13h às 19h, seg. a sex.)', 'text', 80],
        ['auxilio_transporte', 'Auxílio-transporte (valor)', 'text', 80], ['instituicao_nome', 'Instituição de ensino', 'text', 150],
        ['instituicao_cnpj', 'CNPJ da instituição', 'text', 20], ['instituicao_representante', 'Representante da instituição', 'text', 150],
        ['instituicao_email', 'E-mail da instituição (assina o termo)', 'email', 200], ['instituicao_endereco', 'Endereço da instituição', 'text', 300],
        ['orientador', 'Professor(a) orientador(a)', 'text', 150], ['supervisor', 'Supervisor(a) na empresa (vazio = gestor)', 'text', 150],
        ['seguradora', 'Seguradora (acidentes pessoais)', 'text', 120], ['apolice', 'Nº da apólice', 'text', 60],
        ['atividades', 'Plano de atividades', 'area', 2000]],
};
function mostrarExtras() {
    const tipo = document.getElementById('eTipo').value;
    const campos = EXTRAS[tipo] || [];
    const atual = (col && col.contrato_extras) || {};
    const box = document.getElementById('eExtras');
    if (!campos.length) { box.innerHTML = ''; return; }
    const input = ([k, rot, t, max]) => {
        const v = esc(atual[k] || '');
        if (t === 'area') return `<div class="form-group"><label class="form-label" for="ex_${k}">${esc(rot)}</label><textarea class="form-input form-textarea" id="ex_${k}" rows="3" maxlength="${max}">${v}</textarea></div>`;
        if (t.startsWith('sel:')) return `<div class="form-group"><label class="form-label" for="ex_${k}">${esc(rot)}</label><select class="form-input" id="ex_${k}">${t.slice(4).split('|').map((o) => `<option${(atual[k] || '') === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`;
        return `<div class="form-group"><label class="form-label" for="ex_${k}">${esc(rot)}</label><input class="form-input" id="ex_${k}" type="${t}" ${max ? `maxlength="${max}"` : ''} value="${v}" /></div>`;
    };
    const curtos = campos.filter((c) => c[2] !== 'area');
    const linhas = [];
    for (let i = 0; i < curtos.length; i += 2) linhas.push(`<div class="form-row">${input(curtos[i])}${curtos[i + 1] ? input(curtos[i + 1]) : '<div class="form-group"></div>'}</div>`);
    box.innerHTML = `<p class="td-muted" style="margin:4px 0 8px;font-size:.8rem">Dados do contrato de ${esc(TIPO[tipo] || tipo)} (entram no texto do contrato).</p>`
        + linhas.join('') + campos.filter((c) => c[2] === 'area').map(input).join('');
}
function lerExtras() {
    const out = {};
    for (const [k] of EXTRAS[document.getElementById('eTipo').value] || []) {
        const el = document.getElementById('ex_' + k);
        if (el) out[k] = el.value.trim();
    }
    return out;
}

async function salvarEdicao() {
    const g = (id) => document.getElementById(id).value.trim();
    if (!g('eNome')) return toast('Informe o nome', '', 'warning');
    const corpo = { nome: g('eNome'), telefone: g('eTelefone'), cargo: g('eCargo'), area: g('eArea'),
        tipo_contrato: g('eTipo'), admissao: g('eAdmissao'), salario: g('eSalario'), gestor_id: g('eGestor'),
        nacionalidade: g('eNacionalidade'), estado_civil: g('eEstadoCivil'), rg: g('eRg'), pis: g('ePis'), ctps: g('eCtps'), endereco: g('eEndereco'),
        jornada_horas_dia: g('eJornada'), custo_extra_mensal: g('eCustoExtra'), custo_hora_fixo: g('eCustoHora') };
    if (EXTRAS[g('eTipo')]) corpo.contrato_extras = lerExtras();
    if (!col.usuario_id) { corpo.perfil_erp = g('ePerfil'); corpo.email = g('eEmail'); }
    if (g('eCpf')) corpo.cpf = g('eCpf');
    const btn = document.getElementById('btnSalvar');
    btn.disabled = true;
    try {
        const r = await api('PATCH', `/colaboradores/${encodeURIComponent(COL_ID)}`, corpo);
        closeModal('modalEditar'); cpfVisivel = null;
        const av = r.avisos || {};
        const extra = [
            av.contrato === 'regerado' ? 'PDF do contrato refeito com os dados novos.' : '',
            av.contrato === 'enviado' ? 'O contrato já foi enviado: use "Corrigir e reenviar" para mandar a versão nova.' : '',
            av.contrato === 'cancelado' ? 'O contrato automático foi cancelado.' : '',
            av.contrato === 'falhou' ? 'Não foi possível refazer o PDF: use "Gerar de novo".' : '',
            av.candidato === 'atualizado' ? 'Cadastro do candidato atualizado.' : '',
            av.candidato === 'conflito' ? 'O e-mail já é de outro candidato: o cadastro do candidato não foi alterado.' : '',
            av.contrato_desatualizado ? `Consta no contrato assinado e mudou: ${av.contrato_desatualizado.join(', ')}. Veja a seção Contrato para gerar o termo aditivo.` : '',
        ].filter(Boolean).join(' ');
        toast('Dados salvos', extra, av.contrato === 'enviado' || av.contrato === 'falhou' || av.contrato_desatualizado ? 'warning' : 'success');
        await carregar();
    } catch (e) { avisarErro('Não foi possível salvar')(e); } finally { btn.disabled = false; }
}

async function enviarDocumento() {
    const arq = document.getElementById('docArquivo').files[0];
    if (!arq) return toast('Escolha o arquivo', '', 'warning');
    if (arq.size > 10 * 1024 * 1024) return toast('Arquivo grande demais', 'O limite é 10 MB.', 'warning');
    const f = new FormData();
    f.append('categoria', document.getElementById('docCategoria').value);
    f.append('arquivo', arq, arq.name);
    const btn = document.getElementById('btnEnviarDoc');
    btn.disabled = true;
    try {
        await api('POST', `/colaboradores/${encodeURIComponent(COL_ID)}/arquivos`, f, true);
        document.getElementById('docArquivo').value = '';
        toast('Documento enviado', '', 'success');
        await carregar();
    } catch (e) { avisarErro('Não foi possível enviar')(e); } finally { btn.disabled = false; }
}

async function baixarDocumento(id) {
    try {
        const res = await fetch('/api/rh/arquivos/' + encodeURIComponent(id), { headers: auth.authHeader() });
        if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || ('Erro ' + res.status)); }
        const m = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('content-disposition') || '');
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url; a.download = m ? decodeURIComponent(m[1]) : 'documento';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        carregar(); // atualiza "últimos acessos"
    } catch (e) { toast('Não foi possível baixar', e.message, 'error'); }
}

async function removerDocumento(id) {
    if (!window.confirm('Remover este documento da ficha? O arquivo continua guardado pelo prazo legal e a remoção fica registrada.')) return;
    try { await api('DELETE', `/arquivos/${encodeURIComponent(id)}`); toast('Documento removido', '', 'success'); await carregar(); }
    catch (e) { avisarErro('Não foi possível remover')(e); }
}

// ── Certificações ──
async function carregarCertificacoes() {
    try { certs = (await api('GET', `/colaboradores/${encodeURIComponent(COL_ID)}/certificacoes`)).data || []; } catch (e) { certs = []; }
    document.getElementById('btnNovaCert').style.display = STAFF && col.situacao !== 'desligado' ? '' : 'none';
    document.getElementById('certificacoes').innerHTML = certs.length ? certs.map((c) => {
        const [rot, cls] = SITUACAO_CERT[c.situacao] || [c.situacao, 'badge-gray'];
        const prazo = c.valida_ate ? (c.situacao === 'vencida' ? `venceu em ${fmtData(c.valida_ate)}` : `até ${fmtData(c.valida_ate)}${c.situacao === 'vencendo' ? ` (faltam ${c.dias} dia${c.dias === 1 ? '' : 's'})` : ''}`) : 'sem vencimento';
        return `<li><div><strong>${esc(c.rotulo)}</strong> <span class="badge ${cls}">${esc(rot)}</span><small>${esc(prazo)}${c.numero ? ' · nº ' + esc(c.numero) : ''}</small></div>
            ${STAFF ? `<span class="acoes-linha">${c.arquivo_id ? `<button class="btn btn-ghost btn-sm" data-on-click="baixarDocumento('${c.arquivo_id}')">Arquivo</button>` : ''}
            <button class="btn btn-ghost btn-sm" data-on-click="editarCertificacao('${c.id}')">Editar</button>
            <button class="btn btn-ghost btn-sm" data-on-click="removerCertificacao('${c.id}')">Remover</button></span>` : ''}</li>`;
    }).join('') : '<li class="td-muted">Nenhuma certificação cadastrada.</li>';
}

function toggleOutro() { document.getElementById('grupoOutro').style.display = document.getElementById('certTipo').value === 'OUTRO' ? '' : 'none'; }

function preencherCert(c) {
    const v = (id, x) => { document.getElementById(id).value = x == null ? '' : x; };
    v('certId', c.id); v('certTipo', c.tipo || 'NR10'); v('certNumero', c.numero); v('certNomeOutro', c.nome_outro);
    v('certEmitida', c.emitida_em); v('certValidade', c.valida_ate);
    const docs = (col.arquivos || []).filter((a) => ['certificado', 'aso', 'outro'].includes(a.categoria));
    document.getElementById('certArquivo').innerHTML = '<option value="">— Nenhum —</option>' +
        docs.map((a) => `<option value="${esc(a.id)}">${esc(a.nome_original || a.categoria)}</option>`).join('');
    v('certArquivo', c.arquivo_id);
    document.getElementById('certTipo').disabled = !!c.id;
    toggleOutro();
}
function abrirCertificacao() { document.getElementById('modalCertTitulo').textContent = 'Nova certificação'; preencherCert({}); openModal('modalCert'); }
function editarCertificacao(id) {
    const c = certs.find((x) => x.id === id); if (!c) return;
    document.getElementById('modalCertTitulo').textContent = 'Editar ' + c.rotulo; preencherCert(c); openModal('modalCert');
}

async function salvarCertificacao() {
    const g = (id) => document.getElementById(id).value.trim();
    const id = g('certId');
    const corpo = { numero: g('certNumero'), emitida_em: g('certEmitida'), valida_ate: g('certValidade'), arquivo_id: g('certArquivo') };
    if (!id) { corpo.tipo = g('certTipo'); corpo.nome_outro = g('certNomeOutro'); }
    const btn = document.getElementById('btnSalvarCert');
    btn.disabled = true;
    try {
        await api(id ? 'PATCH' : 'POST', id ? `/certificacoes/${encodeURIComponent(id)}` : `/colaboradores/${encodeURIComponent(COL_ID)}/certificacoes`, corpo);
        closeModal('modalCert'); toast('Certificação salva', '', 'success');
        await carregarCertificacoes(); carregarDesempenho();
    } catch (e) { avisarErro('Não foi possível salvar')(e); } finally { btn.disabled = false; }
}

async function removerCertificacao(id) {
    if (!window.confirm('Remover esta certificação?')) return;
    try { await api('DELETE', `/certificacoes/${encodeURIComponent(id)}`); toast('Certificação removida', '', 'success'); await carregarCertificacoes(); carregarDesempenho(); }
    catch (e) { avisarErro('Não foi possível remover')(e); }
}

// ── Desempenho ──
async function carregarDesempenho() {
    const el = document.getElementById('kpis');
    try {
        indic = (await api('GET', `/colaboradores/${encodeURIComponent(COL_ID)}/desempenho?periodo=${document.getElementById('periodo').value}`)).data;
    } catch (e) { el.innerHTML = `<span class="td-muted">${esc(e.message)}</span>`; return; }
    if (!col.usuario_id) {
        el.innerHTML = '<span class="td-muted">Sem acesso ao ERP vinculado: os chamados aparecem depois da ativação com perfil Técnico.</span>';
        return;
    }
    const v = (x, suf = '') => (x === null || x === undefined ? '—' : x + suf);
    const tile = (rot, val, sub, chave) => chave
        ? `<button type="button" class="kpi" data-on-click="verChamados('${chave}')"><span>${rot}</span><strong>${val}</strong>${sub ? `<small>${sub}</small>` : ''}</button>`
        : `<div class="kpi"><span>${rot}</span><strong>${val}</strong>${sub ? `<small>${sub}</small>` : ''}</div>`;
    el.innerHTML = [
        tile('Atendidos', indic.atendidos.n, 'abertos no período', 'atendidos'),
        tile('Concluídos', indic.concluidos.n, '', 'concluidos'),
        tile('SLA cumprido', v(indic.sla.pct, '%'), indic.sla.foraIds.length ? `${indic.sla.foraIds.length} fora do prazo` : '', indic.sla.foraIds.length ? 'foraSla' : null),
        tile('Tempo médio', v(indic.tempoMedioHoras, ' h'), 'abertura → conclusão'),
        tile('CSAT', v(indic.csat.media), `${indic.csat.n} avaliação(ões)`),
        tile('Reaberturas', v(indic.reaberturas.pct, '%'), `${indic.reaberturas.n} chamado(s)`, indic.reaberturas.n ? 'reaberturas' : null),
        tile('Certificações em dia', `${indic.certificacoes.emDia}/${indic.certificacoes.total}`, ''),
    ].join('');
}

async function verChamados(chave) {
    const mapa = { atendidos: ['Chamados atendidos', indic.atendidos.ids], concluidos: ['Chamados concluídos', indic.concluidos.ids],
        foraSla: ['Concluídos fora do SLA', indic.sla.foraIds], reaberturas: ['Chamados reabertos', indic.reaberturas.ids] };
    const [titulo, ids] = mapa[chave] || ['Chamados', []];
    document.getElementById('modalChamadosTitulo').textContent = titulo;
    const ul = document.getElementById('listaChamados');
    ul.innerHTML = '<li class="td-muted">Carregando…</li>';
    openModal('modalChamados');
    try {
        const rows = ids.length ? (await api('GET', `/colaboradores/${encodeURIComponent(COL_ID)}/desempenho/chamados?ids=${encodeURIComponent(ids.join(','))}`)).data : [];
        ul.innerHTML = rows.length ? rows.map((c) => `<li><div><strong>${esc(c.numero || c.id)} — ${esc(c.titulo)}</strong><small>${esc(c.cliente || '')} · ${esc(c.status || '')}</small></div>
            <small>${esc(dataHora(c.data_abertura))}${c.data_conclusao ? ' → ' + esc(dataHora(c.data_conclusao)) : ''}</small></li>`).join('')
            : '<li class="td-muted">Nenhum chamado.</li>';
    } catch (e) { ul.innerHTML = `<li class="td-muted">${esc(e.message)}</li>`; }
}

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
