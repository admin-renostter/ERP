/* ── bloco de escopo (CSP: handlers data-on-* resolvidos por window.__cspScope) ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('carregar', function () { return typeof carregar !== 'undefined' ? carregar : undefined; }, function (v) { carregar = v; });
  def('filtrar', function () { return typeof filtrar !== 'undefined' ? filtrar : undefined; }, function (v) { filtrar = v; });
  def('carregarEquipe', function () { return typeof carregarEquipe !== 'undefined' ? carregarEquipe : undefined; }, function (v) { carregarEquipe = v; });
  def('abrirFicha', function () { return typeof abrirFicha !== 'undefined' ? abrirFicha : undefined; }, function (v) { abrirFicha = v; });
})();
/* ── fim do bloco de escopo ── */

const session = auth.protect(['superadmin', 'admin', 'rh', 'tecnico', 'tech', 'financeiro']);
if (!session) throw new Error('Acesso negado');

const SITUACAO_COLAB = {
    em_admissao: ['Em admissão', 'badge-yellow'], ativo: ['Ativo', 'badge-green'], afastado: ['Afastado', 'badge-orange'],
    ferias: ['Férias', 'badge-blue'], desligado: ['Desligado', 'badge-gray'],
};
const TIPO = { CLT: 'CLT', PJ: 'PJ', Estagio: 'Estágio', Freelancer: 'Freelancer' };
let todos = [];

function fmtData(d) {
    if (!d) return '';
    const s = String(d).slice(0, 10).split('-');
    return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : String(d);
}

async function carregar() {
    const sit = document.getElementById('filtroSituacao').value;
    try {
        const res = await fetch('/api/rh/colaboradores' + (sit ? '?situacao=' + encodeURIComponent(sit) : ''), { headers: auth.authHeader() });
        const d = await res.json().catch(() => ({}));
        if (res.status === 401) return toast('Sessão expirada', 'Entre de novo.', 'error');
        if (!res.ok) throw new Error(d.error || ('Erro ' + res.status));
        todos = d.data || [];
        filtrar();
    } catch (e) {
        document.getElementById('lista').innerHTML = `<div class="empty-state" style="grid-column:1/-1">Não foi possível carregar: ${esc(e.message)}</div>`;
    }
}

function filtrar() {
    const termo = (document.getElementById('busca').value || '').trim().toLowerCase();
    const lista = todos.filter((c) => !termo || [c.nome, c.cargo, c.area].join(' ').toLowerCase().includes(termo));
    const el = document.getElementById('lista');
    if (!lista.length) {
        el.innerHTML = `<div class="empty-state" style="grid-column:1/-1">${todos.length ? 'Nenhum colaborador com esses filtros.'
            : 'Nenhum colaborador ainda. Eles aparecem aqui quando um candidato é contratado no quadro da vaga.'}</div>`;
        return;
    }
    el.innerHTML = lista.map((c) => {
        const [rot, cls] = SITUACAO_COLAB[c.situacao] || [c.situacao, 'badge-gray'];
        return `<button type="button" class="card colab-card" data-on-click="abrirFicha('${c.id}')">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;width:100%">
                <h3>${esc(c.nome)}</h3><span class="badge ${cls}">${esc(rot)}</span>
            </div>
            <div class="colab-meta">
                ${c.cargo ? `<span>${esc(c.cargo)}</span>` : ''}
                ${c.area ? `<span>${esc(c.area)}</span>` : ''}
                <span>${esc(TIPO[c.tipo_contrato] || c.tipo_contrato || '')}</span>
                ${c.admissao ? `<span>Admissão ${fmtData(c.admissao)}</span>` : ''}
                ${c.gestor_nome ? `<span>Gestor: ${esc(c.gestor_nome)}</span>` : ''}
            </div>
        </button>`;
    }).join('');
}

async function carregarEquipe() {
    const tb = document.getElementById('equipe');
    try {
        const res = await fetch('/api/rh/desempenho/equipe?periodo=' + document.getElementById('periodoEquipe').value, { headers: auth.authHeader() });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || ('Erro ' + res.status));
        const v = (x, suf = '') => (x === null || x === undefined ? '—' : x + suf);
        tb.innerHTML = (d.data || []).length ? d.data.map((c) => `<tr style="cursor:pointer" data-on-click="abrirFicha('${c.colaborador_id}')">
            <td><strong>${esc(c.nome)}</strong>${c.cargo ? ` <span class="td-muted">· ${esc(c.cargo)}</span>` : ''}</td>
            <td class="num">${c.concluidos}</td><td class="num">${v(c.slaPct, '%')}</td><td class="num">${v(c.tempoMedioHoras, ' h')}</td>
            <td class="num">${v(c.csat)}${c.csatN ? ` <span class="td-muted">(${c.csatN})</span>` : ''}</td><td class="num">${v(c.reaberturasPct, '%')}</td>
            <td class="num">${c.certEmDia}/${c.certTotal}</td></tr>`).join('')
            : '<tr><td colspan="7" class="td-muted">Nenhum colaborador ativo com acesso ao ERP.</td></tr>';
    } catch (e) { tb.innerHTML = `<tr><td colspan="7" class="td-muted">${esc(e.message)}</td></tr>`; }
}

function abrirFicha(id) { window.location.href = 'rh-colaborador.html?id=' + encodeURIComponent(id); }

/* Init */
if (!['superadmin', 'admin'].includes(session.role)) document.querySelectorAll('[data-so-admin]').forEach((el) => el.remove());
initSidebar();
carregar();
if (['superadmin', 'admin', 'rh'].includes(session.role)) { document.getElementById('cardEquipe').style.display = ''; carregarEquipe(); }
