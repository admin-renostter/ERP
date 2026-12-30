/* Extraido de admin/clients.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('$', function () { return typeof $ !== 'undefined' ? $ : undefined; }, function (v) { $ = v; });
  def('auth', function () { return typeof auth !== 'undefined' ? auth : undefined; }, function (v) { auth = v; });
  def('criarAcessoPortal', function () { return typeof criarAcessoPortal !== 'undefined' ? criarAcessoPortal : undefined; }, function (v) { criarAcessoPortal = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('currentPage', function () { return typeof currentPage !== 'undefined' ? currentPage : undefined; }, function (v) { currentPage = v; });
  def('deleteClient', function () { return typeof deleteClient !== 'undefined' ? deleteClient : undefined; }, function (v) { deleteClient = v; });
  def('deleteDoc', function () { return typeof deleteDoc !== 'undefined' ? deleteDoc : undefined; }, function (v) { deleteDoc = v; });
  def('downloadDoc', function () { return typeof downloadDoc !== 'undefined' ? downloadDoc : undefined; }, function (v) { downloadDoc = v; });
  def('editClient', function () { return typeof editClient !== 'undefined' ? editClient : undefined; }, function (v) { editClient = v; });
  def('exportClients', function () { return typeof exportClients !== 'undefined' ? exportClients : undefined; }, function (v) { exportClients = v; });
  def('handleDocDrop', function () { return typeof handleDocDrop !== 'undefined' ? handleDocDrop : undefined; }, function (v) { handleDocDrop = v; });
  def('handleDocFileSelect', function () { return typeof handleDocFileSelect !== 'undefined' ? handleDocFileSelect : undefined; }, function (v) { handleDocFileSelect = v; });
  def('i', function () { return typeof i !== 'undefined' ? i : undefined; }, function (v) { i = v; });
  def('openNewClient', function () { return typeof openNewClient !== 'undefined' ? openNewClient : undefined; }, function (v) { openNewClient = v; });
  def('pendingDocs', function () { return typeof pendingDocs !== 'undefined' ? pendingDocs : undefined; }, function (v) { pendingDocs = v; });
  def('removePending', function () { return typeof removePending !== 'undefined' ? removePending : undefined; }, function (v) { removePending = v; });
  def('renderTable', function () { return typeof renderTable !== 'undefined' ? renderTable : undefined; }, function (v) { renderTable = v; });
  def('saveClient', function () { return typeof saveClient !== 'undefined' ? saveClient : undefined; }, function (v) { saveClient = v; });
  def('startReplaceDoc', function () { return typeof startReplaceDoc !== 'undefined' ? startReplaceDoc : undefined; }, function (v) { startReplaceDoc = v; });
  def('switchTab', function () { return typeof switchTab !== 'undefined' ? switchTab : undefined; }, function (v) { switchTab = v; });
  def('toggleStatus', function () { return typeof toggleStatus !== 'undefined' ? toggleStatus : undefined; }, function (v) { toggleStatus = v; });
  def('viewDetail', function () { return typeof viewDetail !== 'undefined' ? viewDetail : undefined; }, function (v) { viewDetail = v; });
})();
/* ── fim do bloco gerado ── */

        const session = auth.protect(['admin', 'superadmin']);

        let editingId = null;
        let currentPage = 1;
        const PER_PAGE = 10;
        const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5MB
        const ALLOWED_TYPES = ['application/pdf', 'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.oasis.opendocument.text',
            'image/jpeg', 'image/png'];
        const SERVICOS_LIST = ['Instalação', 'Manutenção Preventiva', 'Manutenção Corretiva',
            'Higienização', 'Recarga de Gás', 'PMOC', 'Remoção/Reinstalação', 'Contrato de Manutenção'];

        // Pending uploads queue [ { file, name, description, base64 } ]
        let pendingDocs = [];

        // Build servicos checkboxes
        document.getElementById('servicosCheckboxes').innerHTML = SERVICOS_LIST.map(s =>
            `<label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:0.85rem">
      <input type="checkbox" class="svc-check" value="${s}" style="cursor:pointer"> ${s}
    </label>`).join('');

        /* ─── File icon helper ─── */
        function fileIcon(type) {
            if (type === 'application/pdf') return '📄';
            if (type?.includes('image')) return '🖼️';
            if (type?.includes('word') || type?.includes('odt')) return '📝';
            return '📎';
        }

        /* ─── Format file size ─── */
        function fmtSize(bytes) {
            if (!bytes) return '—';
            if (bytes < 1024) return bytes + ' B';
            if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
            return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
        }

        /* ─── KPIs ─── */
        function loadKpis() {
            const clients = db.get('clients');
            const docs = db.get('documents');
            const clientsWithDoc = new Set(docs.map(d => d.clientId));
            const activeClients = clients.filter(c => c.status === 'ativo');
            const withoutDoc = activeClients.filter(c => !clientsWithDoc.has(c.id)).length;
            document.getElementById('clientKpis').innerHTML = [
                { label: 'Total Clientes', value: clients.length, icon: '👥', cls: 'blue' },
                { label: 'Ativos', value: activeClients.length, icon: '✅', cls: 'green' },
                { label: 'Inativos', value: clients.filter(c => c.status === 'inativo').length, icon: '⏸', cls: 'gray' },
                { label: 'Sem doc. digital', value: withoutDoc, icon: '⚠️', cls: 'yellow', title: 'Clientes ativos sem contrato digitalizado' },
            ].map(k => `<div class="kpi-card" ${k.title ? `title="${k.title}"` : ''}>
      <div class="kpi-info"><div class="kpi-label">${k.label}</div><div class="kpi-value">${k.value}</div></div>
      <div class="kpi-icon ${k.cls}" style="font-size:1.3rem">${k.icon}</div></div>`).join('');
        }

        /* ─── Filtered list ─── */
        function getFiltered() {
            const q = document.getElementById('searchInput').value.toLowerCase();
            const st = document.getElementById('fFilterStatus').value;
            const docFilter = document.getElementById('fFilterDoc').value;
            const docs = db.get('documents');
            const clientsWithDoc = new Set(docs.map(d => d.clientId));
            return db.get('clients').filter(c => {
                const matchQ = !q || (c.razaoSocial?.toLowerCase().includes(q) || c.fantasia?.toLowerCase().includes(q) || c.cnpj?.toLowerCase().includes(q) || c.contato?.toLowerCase().includes(q));
                const matchS = !st || c.status === st;
                const hasDoc = clientsWithDoc.has(c.id);
                const matchD = !docFilter || (docFilter === 'com' ? hasDoc : !hasDoc);
                return matchQ && matchS && matchD;
            });
        }

        /* ─── Render table ─── */
        function renderTable() {
            const data = getFiltered();
            const start = (currentPage - 1) * PER_PAGE;
            const page = data.slice(start, start + PER_PAGE);
            const docs = db.get('documents');
            const clientsWithDoc = new Set(docs.map(d => d.clientId));

            document.getElementById('clientsTable').innerHTML = page.length ? page.map(c => {
                const hasDoc = clientsWithDoc.has(c.id);
                const docCount = docs.filter(d => d.clientId === c.id).length;
                const docBadge = hasDoc
                    ? `<span class="doc-badge" data-on-click="viewDetail('${c.id}');event.stopPropagation()" title="Ver documentos">📎 ${docCount}</span>`
                    : `<span class="doc-badge-none" title="Sem contrato digitalizado">⚠️</span>`;
                return `<tr data-on-click="viewDetail('${c.id}')" style="cursor:pointer">
          <td><div style="font-weight:600">${esc(c.fantasia || c.razaoSocial)}</div><div style="font-size:0.72rem;color:var(--text-secondary)">${esc(c.razaoSocial)}</div></td>
          <td class="td-muted">${esc(c.cnpj || '—')}</td>
          <td><div>${esc(c.contato || '—')}</div><div style="font-size:0.72rem;color:var(--text-secondary)">${esc(c.email || '')}</div></td>
          <td class="td-muted" style="font-size:0.75rem;max-width:140px">${(c.servicos || []).slice(0, 2).map(s => `<span class="badge badge-gray" style="font-size:0.65rem;margin:1px">${esc(s)}</span>`).join('') || '—'}${(c.servicos || []).length > 2 ? `<span style="color:var(--text-muted);font-size:0.72rem"> +${c.servicos.length - 2}</span>` : ''}</td>
          <td>${docBadge}</td>
          <td>${badgeClientStatus(c.status)}</td>
          <td class="td-muted">${fmt.date(c.createdAt)}</td>
          <td><div class="td-actions" data-on-click="event.stopPropagation()">
            <button class="btn btn-ghost btn-sm btn-icon" title="Editar" data-on-click="editClient('${c.id}')">✏️</button>
            <button class="btn btn-ghost btn-sm btn-icon" title="${c.status === 'ativo' ? 'Inativar' : 'Reativar'}" data-on-click="toggleStatus('${c.id}','${c.status}')">${c.status === 'ativo' ? '⏸' : '▶️'}</button>
            <button class="btn btn-danger btn-sm btn-icon" title="Excluir" data-on-click="deleteClient('${c.id}')">🗑</button>
          </div></td>
        </tr>`;
            }).join('') : `<tr><td colspan="8"><div class="empty-state"><h4>Nenhum cliente encontrado</h4><p>Tente ajustar os filtros ou cadastre um novo cliente.</p></div></td></tr>`;

            const pages = Math.ceil(data.length / PER_PAGE);
            document.getElementById('paginInfo').textContent = data.length ? `${Math.min(start + 1, data.length)}–${Math.min(start + PER_PAGE, data.length)} de ${data.length}` : '';
            document.getElementById('paginBtns').innerHTML = Array.from({ length: pages }, (_, i) =>
                `<button class="page-btn ${i + 1 === currentPage ? 'active' : ''}" data-on-click="currentPage=${i + 1};renderTable()">${i + 1}</button>`).join('');
        }

        /* ─── Open New Client ─── */
        function openNewClient() {
            editingId = null;
            pendingDocs = [];
            resetForm();
            renderPendingDocList();
            document.getElementById('docSavedSection').style.display = 'none';
            openModal('modalClient');
        }

        /* ─── Reset Form ─── */
        function resetForm() {
            ['fRazao', 'fFantasia', 'fCnpj', 'fEmail', 'fTelefone', 'fCelular', 'fContato', 'fCargo', 'fSituacao', 'fCep', 'fLogradouro', 'fNumero', 'fCompl', 'fBairro', 'fCidade', 'fObs', 'fNascimento', 'fGenero'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
            docUltimoConsultado = ''; docAutoPreenchido = {};
            const consent = document.getElementById('fDocConsent'); if (consent) consent.checked = false;
            atualizarTipoDoc('');
            document.getElementById('fStatus').value = 'ativo';
            document.getElementById('fUf').value = 'SP';
            document.querySelectorAll('.svc-check').forEach(cb => cb.checked = false);
            switchTab('tabBasico', document.querySelector('.tab-btn'));
            document.getElementById('modalClientTitle').textContent = 'Novo Cliente';
            document.getElementById('tabDocCount').textContent = '';
            document.getElementById('docFileInput').value = '';
        }

        /* ─── Edit Client ─── */
        function editClient(id) {
            editingId = id;
            pendingDocs = [];
            const c = db.find('clients', id); if (!c) return;
            document.getElementById('modalClientTitle').textContent = 'Editar Cliente';
            const map = { fRazao: 'razaoSocial', fFantasia: 'fantasia', fCnpj: 'cnpj', fEmail: 'email', fTelefone: 'telefone', fCelular: 'celular', fContato: 'contato', fCargo: 'cargo', fSituacao: 'situacaoCadastral', fCep: 'cep', fLogradouro: 'logradouro', fNumero: 'numero', fCompl: 'complemento', fBairro: 'bairro', fCidade: 'cidade', fObs: 'observacoes', fNascimento: 'nascimento', fGenero: 'genero' };
            Object.entries(map).forEach(([id, field]) => { const el = document.getElementById(id); if (el) el.value = c[field] || ''; });
            document.getElementById('fStatus').value = c.status || 'ativo';
            document.getElementById('fUf').value = c.uf || 'SP';
            // Documento ja salvo nao e consultado de novo ao abrir a edicao.
            docUltimoConsultado = String(c.cnpj || '').replace(/\D/g, '');
            document.getElementById('fDocConsent').checked = false; docAutoPreenchido = {};
            docStatus('');
            atualizarTipoDoc(c.cnpj);
            document.querySelectorAll('.svc-check').forEach(cb => { cb.checked = (c.servicos || []).includes(cb.value); });
            // Load saved docs
            renderSavedDocsInModal(id);
            renderPendingDocList();
            openModal('modalClient');
        }

        /* ─── Render saved docs inside edit modal ─── */
        function renderSavedDocsInModal(clientId) {
            const docs = db.get('documents').filter(d => d.clientId === clientId);
            const section = document.getElementById('docSavedSection');
            const list = document.getElementById('docSavedList');
            section.style.display = docs.length ? '' : 'none';
            document.getElementById('tabDocCount').textContent = docs.length ? `(${docs.length})` : '';
            list.innerHTML = docs.map(d => `
      <div class="doc-saved-item" id="saved-${d.id}">
        <div class="doc-icon">${fileIcon(d.type)}</div>
        <div class="doc-meta">
          <div class="doc-filename" title="${esc(d.name)}">${esc(d.name)}</div>
          <div class="doc-desc-label">${esc(d.description || '—')}</div>
          <div class="doc-sub">${fmtSize(d.sizeBytes)} · ${fmt.datetime(d.createdAt)} · ${esc(d.uploadedByName || '')}</div>
          ${!d.data ? '<div class="doc-seed-notice">📌 Documento demo — sem arquivo real para download</div>' : ''}
        </div>
        <div class="doc-saved-actions">
          ${d.data ? `<button class="btn btn-ghost btn-sm" data-on-click="downloadDoc('${d.id}')" title="Baixar">⬇️</button>` : ''}
          <button class="btn btn-ghost btn-sm" data-on-click="startReplaceDoc('${d.id}','${esc(d.clientId)}')" title="Substituir">🔄</button>
          <button class="btn btn-danger btn-sm" data-on-click="deleteDoc('${d.id}','${esc(d.clientId)}')" title="Excluir">🗑</button>
        </div>
      </div>`).join('') || '<div class="doc-empty"><div class="doc-empty-icon">📂</div>Nenhum documento salvo.</div>';
        }

        /* ─── Handle file select ─── */
        function handleDocFileSelect(files) {
            Array.from(files).forEach(file => addToPendingList(file));
            document.getElementById('docFileInput').value = '';
        }

        function handleDocDrop(e) {
            e.preventDefault();
            document.getElementById('docDropZone').classList.remove('drag-over');
            Array.from(e.dataTransfer.files).forEach(file => addToPendingList(file));
        }

        function addToPendingList(file) {
            if (!ALLOWED_TYPES.includes(file.type)) {
                toast('Tipo não permitido', `"${file.name}" — use PDF, DOC, DOCX, ODT, JPG ou PNG.`, 'error');
                return;
            }
            if (file.size > MAX_FILE_BYTES) {
                toast('Arquivo muito grande', `"${file.name}" excede 5MB. Reduza o tamanho ou use compressão.`, 'error');
                return;
            }
            const entry = { file, name: file.name, description: '', base64: null, progress: 0 };
            pendingDocs.push(entry);
            // Start reading
            const reader = new FileReader();
            reader.onprogress = (e) => { if (e.lengthComputable) { entry.progress = Math.round(e.loaded / e.total * 100); renderPendingDocList(); } };
            reader.onload = (e) => { entry.base64 = e.target.result; entry.progress = 100; renderPendingDocList(); };
            reader.onerror = () => { toast('Erro de leitura', `Não foi possível ler "${file.name}".`, 'error'); pendingDocs = pendingDocs.filter(p => p !== entry); renderPendingDocList(); };
            reader.readAsDataURL(file);
            renderPendingDocList();
        }

        function renderPendingDocList() {
            const list = document.getElementById('docPendingList');
            list.innerHTML = pendingDocs.map((p, i) => `
      <li class="doc-pending-item">
        <div class="doc-icon">${fileIcon(p.file.type)}</div>
        <div class="doc-info">
          <div class="doc-name" title="${esc(p.name)}">${esc(p.name)}</div>
          <div class="doc-size">${fmtSize(p.file.size)}</div>
          ${p.progress < 100 ? `<div class="progress-bar-wrap"><div class="progress-bar-fill" style="width:${p.progress}%"></div></div>` : ''}
        </div>
        <input class="doc-desc" placeholder="Descrição (ex: Contrato 2025)" value="${esc(p.description)}"
          data-on-input="pendingDocs[${i}].description = this.value" />
        <button class="btn btn-ghost btn-sm btn-icon btn-remove" data-on-click="removePending(${i})" title="Remover">✕</button>
      </li>`).join('');
            // Update tab badge
            const total = pendingDocs.length + (editingId ? db.get('documents').filter(d => d.clientId === editingId).length : 0);
            document.getElementById('tabDocCount').textContent = total ? `(${total})` : '';
        }

        function removePending(i) { pendingDocs.splice(i, 1); renderPendingDocList(); }

