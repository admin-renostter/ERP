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

async function api(method, url, body) {
    try {
        return await Http.requisitar(method, '/api/rh' + url, body);
    } catch (e) {
        if (e.status === 401) throw new Error('401'); // o Http ja mandou para o login; as telas ignoram este erro
        throw e;
    }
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
        const res = await Http.baixar('/api/rh/arquivos/' + encodeURIComponent(id));
        const m = /filename\*=UTF-8''([^;]+)/.exec(res.cabecalho('content-disposition') || '');
        const url = URL.createObjectURL(res.blob);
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

