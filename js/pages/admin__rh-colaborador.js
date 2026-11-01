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

let col = null;
let cpfVisivel = null;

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
        linha('Acesso ao ERP', col.usuario_id
            ? `${esc(PERFIL[col.perfil_erp] || col.perfil_erp)} · ${Number(col.usuario_ativo) === 1 ? 'ativo' : 'desativado'}`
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
    document.getElementById('acoesTopo').innerHTML = acoes.join('');
    document.getElementById('btnEditar').style.display = STAFF && col.situacao !== 'desligado' ? '' : 'none';

    if (STAFF) {
        document.getElementById('cardDocumentos').style.display = '';
        document.getElementById('cardAcessos').style.display = '';
        const docs = col.arquivos || [];
        document.getElementById('documentos').innerHTML = docs.length ? docs.map((a) => `<li>
            <div><strong>${esc(CATEGORIA[a.categoria] || a.categoria)}</strong><small>${esc(a.nome_original || '')} · ${tamanho(Number(a.tamanho))} · ${esc(dataHora(a.created_at))}</small></div>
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
    document.getElementById('ePerfil').disabled = !!col.usuario_id;
    document.getElementById('eEmail').disabled = !!col.usuario_id; // com acesso criado, e-mail e perfil mudam em Usuários
    await carregarGestores(col.gestor_id);
    openModal('modalEditar');
}

async function salvarEdicao() {
    const g = (id) => document.getElementById(id).value.trim();
    if (!g('eNome')) return toast('Informe o nome', '', 'warning');
    const corpo = { nome: g('eNome'), telefone: g('eTelefone'), cargo: g('eCargo'), area: g('eArea'),
        tipo_contrato: g('eTipo'), admissao: g('eAdmissao'), salario: g('eSalario'), gestor_id: g('eGestor') };
    if (!col.usuario_id) { corpo.perfil_erp = g('ePerfil'); corpo.email = g('eEmail'); }
    if (g('eCpf')) corpo.cpf = g('eCpf');
    const btn = document.getElementById('btnSalvar');
    btn.disabled = true;
    try {
        await api('PATCH', `/colaboradores/${encodeURIComponent(COL_ID)}`, corpo);
        closeModal('modalEditar'); cpfVisivel = null;
        toast('Dados salvos', '', 'success');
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

/* Init */
if (!['superadmin', 'admin'].includes(session.role)) document.querySelectorAll('[data-so-admin]').forEach((el) => el.remove());
initSidebar();
carregar();
