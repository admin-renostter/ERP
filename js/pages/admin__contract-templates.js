/* Extraido de admin/contract-templates.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('$', function () { return typeof $ !== 'undefined' ? $ : undefined; }, function (v) { $ = v; });
  def('_gerarSigners', function () { return typeof _gerarSigners !== 'undefined' ? _gerarSigners : undefined; }, function (v) { _gerarSigners = v; });
  def('addSigner', function () { return typeof addSigner !== 'undefined' ? addSigner : undefined; }, function (v) { addSigner = v; });
  def('closeGerarModal', function () { return typeof closeGerarModal !== 'undefined' ? closeGerarModal : undefined; }, function (v) { closeGerarModal = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('duplicate', function () { return typeof duplicate !== 'undefined' ? duplicate : undefined; }, function (v) { duplicate = v; });
  def('g', function () { return typeof g !== 'undefined' ? g : undefined; }, function (v) { g = v; });
  def('i', function () { return typeof i !== 'undefined' ? i : undefined; }, function (v) { i = v; });
  def('openCreateModal', function () { return typeof openCreateModal !== 'undefined' ? openCreateModal : undefined; }, function (v) { openCreateModal = v; });
  def('openEditModal', function () { return typeof openEditModal !== 'undefined' ? openEditModal : undefined; }, function (v) { openEditModal = v; });
  def('openGeradosModal', function () { return typeof openGeradosModal !== 'undefined' ? openGeradosModal : undefined; }, function (v) { openGeradosModal = v; });
  def('openGerarModal', function () { return typeof openGerarModal !== 'undefined' ? openGerarModal : undefined; }, function (v) { openGerarModal = v; });
  def('openPreview', function () { return typeof openPreview !== 'undefined' ? openPreview : undefined; }, function (v) { openPreview = v; });
  def('remove', function () { return typeof remove !== 'undefined' ? remove : undefined; }, function (v) { remove = v; });
  def('removeSigner', function () { return typeof removeSigner !== 'undefined' ? removeSigner : undefined; }, function (v) { removeSigner = v; });
  def('render', function () { return typeof render !== 'undefined' ? render : undefined; }, function (v) { render = v; });
  def('saveTemplate', function () { return typeof saveTemplate !== 'undefined' ? saveTemplate : undefined; }, function (v) { saveTemplate = v; });
  def('seedDefaults', function () { return typeof seedDefaults !== 'undefined' ? seedDefaults : undefined; }, function (v) { seedDefaults = v; });
  def('submitGerar', function () { return typeof submitGerar !== 'undefined' ? submitGerar : undefined; }, function (v) { submitGerar = v; });
  def('syncStatus', function () { return typeof syncStatus !== 'undefined' ? syncStatus : undefined; }, function (v) { syncStatus = v; });
})();
/* ── fim do bloco gerado ── */

// ═══════════════════════════════════════════════════════════════════════
// ESTADO
// ═══════════════════════════════════════════════════════════════════════
const API = '/api/contract-templates';
let templates = [];
let currentEdit = null; // null = criando, id = editando
let currentTab = 'basic';

// ═══════════════════════════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════════════════════════
async function init() {
    const session = JSON.parse(sessionStorage.getItem('rcrm_session') || '{}');
    if (!session.userId) { window.location.href = '../index.html'; return; }
    if (!['admin', 'superadmin'].includes(session.role)) {
        alert('Acesso restrito a admin/superadmin');
        window.location.href = 'dashboard.html';
        return;
    }
    document.getElementById('authBadge').textContent = `${session.name} (${session.role})`;
    await load();
}

async function load() {
    try {
        // Inicializa como array vazio para evitar erro de .filter(undefined)
        templates = [];
        // o Http devolve o erro do servidor (ou de rede) como excecao: cai no catch abaixo
        const d = await Http.get(API);
        if (d && Array.isArray(d.data)) templates = d.data;
        render();
    } catch (e) {
        console.error('[Templates] load error:', e);
        toast('Erro ao carregar templates: ' + (e.message || 'verifique conexão'), 'error');
        // Garante array vazio para o render() não quebrar
        templates = [];
        render();
    }
}

function render() {
    const search = (document.getElementById('search').value || '').toLowerCase();
    const cat = document.getElementById('filterCategoria').value;
    // Garante array — defensive coding
    const safe = Array.isArray(templates) ? templates : [];
    const filtered = safe.filter(t => {
        if (cat && t.categoria !== cat) return false;
        const nome = (t.nome || '').toLowerCase();
        const slug = (t.slug || '').toLowerCase();
        if (search && !nome.includes(search) && !slug.includes(search)) return false;
        return true;
    });

    const list = document.getElementById('templateList');
    if (filtered.length === 0) {
        list.innerHTML = `<div style="text-align:center; padding: 60px 20px; color: var(--text-muted); background: var(--bg-card); border-radius: 12px;">
            <h3 style="color: var(--text-secondary);">Nenhum template encontrado</h3>
            <p>Clique em "+ Novo template" para criar, ou em "Importar padrões" para começar.</p>
        </div>`;
        return;
    }
    list.innerHTML = filtered.map(t => `
        <div class="template-card ${t.ativo ? '' : 'inactive'}">
            <div class="info">
                <h3>${escapeHtml(t.nome)} <span class="category-tag">${t.categoria || 'geral'}</span>
                    <span class="status-tag ${t.ativo ? 'ativo' : 'inativo'}">${t.ativo ? 'ATIVO' : 'INATIVO'}</span>
                </h3>
                <div class="slug">${t.slug} <span style="color: var(--text-muted)">· v${t.versao}</span></div>
                <div class="meta">
                    <span>📦 ${(t.html_size / 1024).toFixed(1)} KB</span>
                    <span>📅 ${new Date(t.updated_at).toLocaleDateString('pt-BR')}</span>
                    ${t.tipo_contrato ? `<span>🏷️ ${escapeHtml(t.tipo_contrato)}</span>` : ''}
                </div>
                ${t.descricao ? `<p style="color: var(--text-secondary); font-size: .85rem; margin: 6px 0 0;">${escapeHtml(t.descricao)}</p>` : ''}
            </div>
            <div class="actions">
                <button class="btn btn-sm" data-on-click="openPreview('${t.id}')">👁️ Preview</button>
                <button class="btn btn-sm btn-secondary" data-on-click="openEditModal('${t.id}')">✏️ Editar</button>
                <button class="btn btn-sm btn-secondary" data-on-click="duplicate('${t.id}')">📋 Duplicar</button>
                <button class="btn btn-sm" style="background: linear-gradient(135deg, #10b981, #059669); color: white;" data-on-click="openGerarModal('${t.id}', '${escapeHtml(t.nome).replace(/'/g, "\\'")}')">📄 Gerar Contrato</button>
                <button class="btn btn-sm btn-danger" data-on-click="remove('${t.id}')">🗑️</button>
            </div>
        </div>
    `).join('');
}

function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// ═══════════════════════════════════════════════════════════════════════
// MODAL
// ═══════════════════════════════════════════════════════════════════════
function openCreateModal() {
    currentEdit = null;
    document.getElementById('modalTitle').textContent = 'Novo Template';
    ['nome','slug','categoria','tipo','descricao','html','css'].forEach(id => {
        document.getElementById('tpl-'+id).value = '';
    });
    document.getElementById('tpl-categoria').value = 'geral';
    switchTab('basic');
    document.getElementById('editModal').classList.add('active');
}

async function openEditModal(id) {
    const tpl = templates.find(t => t.id === id);
    if (!tpl) return;
    currentEdit = id;
    document.getElementById('modalTitle').textContent = `Editar: ${tpl.nome}`;
    document.getElementById('tpl-nome').value = tpl.nome || '';
    document.getElementById('tpl-slug').value = tpl.slug || '';
    document.getElementById('tpl-categoria').value = tpl.categoria || 'geral';
    document.getElementById('tpl-tipo').value = tpl.tipo_contrato || '';
    document.getElementById('tpl-descricao').value = tpl.descricao || '';
    document.getElementById('tpl-html').value = tpl.html_content || '';
    document.getElementById('tpl-css').value = tpl.css_content || '';
    switchTab('basic');
    document.getElementById('editModal').classList.add('active');
    detectVars();
}

function closeModal() {
    document.getElementById('editModal').classList.remove('active');
    currentEdit = null;
}

// Tabs
document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});
function switchTab(name) {
    currentTab = name;
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    if (name === 'vars') detectVars();
}

// Detecta variáveis no HTML
async function detectVars() {
    const html = document.getElementById('tpl-html').value;
    if (!html) {
        document.getElementById('varsList').textContent = 'Cole HTML na aba anterior para detectar variáveis.';
        return;
    }
    try {
        const d = await Http.post(`${API}/extract-vars`, { html });
        const vars = d.variables || [];
        if (vars.length === 0) {
            document.getElementById('varsList').innerHTML = '<em style="color: var(--text-muted)">Nenhuma variável detectada.</em>';
            return;
        }
        document.getElementById('varsList').innerHTML = `
            <strong style="color: var(--text-primary)">${vars.length} variáveis:</strong><br>
            ${vars.map(v => `<code>{{${v}}}</code>`).join(' ')}
            <hr style="border-color: var(--border); margin: 12px 0;">
            <em style="color: var(--text-muted)">Variáveis disponíveis no sistema:</em><br>
            <code>{{contrato.id}}</code> <code>{{contrato.titulo}}</code> <code>{{contrato.valor_mensal_fmt}}</code>
            <code>{{contrato.data_inicio_fmt}}</code> <code>{{contrato.data_fim_fmt}}</code> <code>{{dias_contrato}}</code>
            <code>{{cliente.nome}}</code> <code>{{cliente.email}}</code> <code>{{cliente.cnpj_cpf}}</code>
            <code>{{cliente.endereco}}</code> <code>{{empresa.nome}}</code> <code>{{empresa.cnpj}}</code>
            <code>{{hoje}}</code> <code>{{hoje_extenso}}</code> <code>{{valor_extenso}}</code>
        `;
    } catch (e) {
        document.getElementById('varsList').textContent = 'Erro: ' + e.message;
    }
}

// ═══════════════════════════════════════════════════════════════════════
// CRUD
// ═══════════════════════════════════════════════════════════════════════
async function saveTemplate() {
    const data = {
        nome: document.getElementById('tpl-nome').value.trim(),
        slug: document.getElementById('tpl-slug').value.trim(),
        categoria: document.getElementById('tpl-categoria').value,
        tipo_contrato: document.getElementById('tpl-tipo').value.trim() || null,
        descricao: document.getElementById('tpl-descricao').value.trim() || null,
        html_content: document.getElementById('tpl-html').value,
        css_content: document.getElementById('tpl-css').value || null,
    };

    if (!data.nome || !data.slug || !data.html_content) {
        toast('Preencha nome, slug e HTML', 'error');
        return;
    }

    try {
        if (currentEdit) await Http.put(`${API}/${currentEdit}`, data);
        else await Http.post(API, data);
        toast(currentEdit ? 'Template atualizado!' : 'Template criado!', 'success');
        closeModal();
        await load();
    } catch (e) {
        toast('Erro: ' + e.message, 'error');
    }
}

async function duplicate(id) {
    if (!confirm('Duplicar este template?')) return;
    try {
        const d = await Http.post(`${API}/${id}/duplicate`, {});
        toast('Duplicado: ' + d.template.slug, 'success');
        await load();
    } catch (e) {
        toast('Erro: ' + e.message, 'error');
    }
}

async function remove(id) {
    if (!confirm('Desativar este template? (soft delete)')) return;
    try {
        await Http.del(`${API}/${id}`);
        toast('Template desativado', 'success');
        await load();
    } catch (e) {
        toast('Erro: ' + e.message, 'error');
    }
}

