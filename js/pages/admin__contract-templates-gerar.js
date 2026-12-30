/* Modelos de contrato: gerar contrato e enviar ao Autentique, contratos gerados, seed, preview, toast e inicio da tela (init). Parte 2 de 2; carregado depois de admin__contract-templates.js, no mesmo escopo global. */
// ═══════════════════════════════════════════════════════════════════════
// SPRINT 21 — GERAR CONTRATO + ENVIAR PARA AUTENTIQUE
// ═══════════════════════════════════════════════════════════════════════
let _gerarTemplateId = null;
let _gerarTemplateNome = null;
let _gerarClientes = [];
let _gerarContratos = [];
let _gerarSigners = [{ email: '', name: '' }];

async function openGerarModal(templateId, templateNome) {
    _gerarTemplateId = templateId;
    _gerarTemplateNome = templateNome;
    document.getElementById('gerar-subtitle').textContent = `Template: ${templateNome}`;
    document.getElementById('gerarModal').classList.add('active');
    document.getElementById('ger-result').style.display = 'none';
    _gerarSigners = [{ email: '', name: '' }];
    renderSigners();
    await Promise.all([loadGerarClientes(), loadGerarContratos()]);
}

function closeGerarModal() {
    document.getElementById('gerarModal').classList.remove('active');
    _gerarTemplateId = null;
}

async function loadGerarClientes() {
    try {
        const d = await Http.get('/api/clientes?limit=200');
        _gerarClientes = Array.isArray(d.data) ? d.data : [];
        const sel = document.getElementById('ger-cliente');
        sel.innerHTML = '<option value="">Selecione...</option>' +
            _gerarClientes.map(c => `<option value="${c.id}">${escapeHtml(c.nome)} ${c.cnpj || c.cnpj_cpf ? '(' + (c.cnpj || c.cnpj_cpf) + ')' : ''}</option>`).join('');
    } catch (e) {
        console.error('Erro ao carregar clientes:', e);
    }
}

async function loadGerarContratos() {
    try {
        const d = await Http.get('/api/contratos?limit=100');
        _gerarContratos = Array.isArray(d.data) ? d.data : [];
        const sel = document.getElementById('ger-contrato');
        sel.innerHTML = '<option value="">Sem contrato vinculado</option>' +
            _gerarContratos.map(c => `<option value="${c.id}">${escapeHtml(c.titulo || c.id)} - R$ ${(c.valor_mensal || 0).toFixed(2)}</option>`).join('');
    } catch (e) {
        console.error('Erro ao carregar contratos:', e);
    }
}

function renderSigners() {
    const container = document.getElementById('ger-signers');
    container.innerHTML = _gerarSigners.map((s, i) => `
        <div style="display: grid; grid-template-columns: 1fr 1fr auto; gap: 8px; align-items: center;">
            <input type="text" placeholder="Nome" value="${escapeHtml(s.name)}" data-on-input="_gerarSigners[${i}].name = this.value">
            <input type="email" placeholder="email@exemplo.com" value="${escapeHtml(s.email)}" data-on-input="_gerarSigners[${i}].email = this.value">
            <button class="btn btn-sm btn-danger" data-on-click="removeSigner(${i})" type="button" title="Remover">✕</button>
        </div>
    `).join('');
}

function addSigner() {
    _gerarSigners.push({ email: '', name: '' });
    renderSigners();
}

function removeSigner(i) {
    if (_gerarSigners.length > 1) {
        _gerarSigners.splice(i, 1);
        renderSigners();
    }
}

async function submitGerar() {
    if (!_gerarTemplateId) return;
    const clienteId = document.getElementById('ger-cliente').value;
    if (!clienteId) { toast('Selecione um cliente', 'error'); return; }

    const signers = _gerarSigners.filter(s => s.email && s.name);
    const enviarAutentique = document.getElementById('ger-enviar').checked;

    const btn = document.getElementById('ger-btn-submit');
    btn.disabled = true;
    btn.textContent = '⏳ Gerando...';

    try {
        // gerar pode enviar o documento ao Autentique: 90 s antes de desistir
        const d = await Http.post(`${API}/gerar`, {
            template_id: _gerarTemplateId,
            cliente_id: clienteId,
            contrato_id: document.getElementById('ger-contrato').value || null,
            enviar_autentique: enviarAutentique,
            signers: signers,
        }, { tempoMs: 90000 });

        // Mostrar resultado
        const resultDiv = document.getElementById('ger-result');
        resultDiv.style.display = 'block';
        let html = `<strong>✅ Contrato gerado: ${d.id}</strong><br>`;
        if (d.documento) {
            html += `Status: <strong>${d.documento.status}</strong><br>`;
        }
        if (d.autentique) {
            html += `Autentique: <a href="${d.autentique.short_url}" target="_blank">${d.autentique.short_url}</a><br>`;
            html += `Doc ID: ${d.autentique.id}<br>`;
        }
        if (d.aviso) html += `<span style="color: var(--orange)">⚠️ ${d.aviso}</span><br>`;
        resultDiv.innerHTML = html;
        toast('Contrato gerado com sucesso!', 'success');
        await load();
    } catch (e) {
        toast('Erro: ' + e.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '📄 Gerar Contrato';
    }
}

async function openGeradosModal() {
    document.getElementById('geradosModal').classList.add('active');
    const list = document.getElementById('gerados-list');
    list.innerHTML = '<p style="text-align:center;color:var(--text-muted)">Carregando...</p>';
    try {
        const d = await Http.get(`${API}/contratos-gerados?limit=50`);
        const items = d.data || [];
        if (items.length === 0) {
            list.innerHTML = '<p style="text-align:center;padding:32px;color:var(--text-muted)">Nenhum contrato gerado ainda. Clique em "Gerar Contrato" em um template para começar.</p>';
            return;
        }
        const statusBadge = {
            'pendente': '⏳ Pendente',
            'enviado': '📤 Enviado',
            'assinado': '✅ Assinado',
            'rejeitado': '❌ Rejeitado',
            'cancelado': '🚫 Cancelado',
            'erro': '⚠️ Erro',
        };
        list.innerHTML = `
            <table style="width:100%;border-collapse:collapse;font-size:.85rem;">
                <thead>
                    <tr style="border-bottom:1px solid var(--border);text-align:left;">
                        <th style="padding:8px">ID</th>
                        <th style="padding:8px">Documento</th>
                        <th style="padding:8px">Cliente</th>
                        <th style="padding:8px">Status</th>
                        <th style="padding:8px">Enviado</th>
                        <th style="padding:8px">Ações</th>
                    </tr>
                </thead>
                <tbody>
                    ${items.map(cg => `
                        <tr style="border-bottom:1px solid var(--border);">
                            <td style="padding:8px;font-family:monospace;font-size:.75rem">${cg.id}</td>
                            <td style="padding:8px">${escapeHtml(cg.nome_documento)}</td>
                            <td style="padding:8px">${escapeHtml(cg.cliente_nome || '—')}</td>
                            <td style="padding:8px">${statusBadge[cg.status] || cg.status}</td>
                            <td style="padding:8px;font-size:.75rem;color:var(--text-muted)">${cg.data_envio ? new Date(cg.data_envio).toLocaleString('pt-BR') : '—'}</td>
                            <td style="padding:8px">
                                ${cg.autentique_short_url ? `<a href="${cg.autentique_short_url}" target="_blank" class="btn btn-sm">🔗 Abrir</a>` : ''}
                                <button class="btn btn-sm btn-secondary" data-on-click="syncStatus('${cg.id}')">🔄 Sync</button>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
    } catch (e) {
        list.innerHTML = `<p style="color:var(--orange)">Erro: ${e.message}</p>`;
    }
}

async function syncStatus(id) {
    try {
        const d = await Http.get(`${API}/contratos-gerados/${id}/status`);
        toast(`Status sincronizado: ${d.status}`, 'success');
        openGeradosModal(); // refresh
    } catch (e) {
        toast('Erro: ' + e.message, 'error');
    }
}

async function seedDefaults() {
    if (!confirm('Importar templates padrão (manutenção, PMOC)? Templates já existentes não serão sobrescritos.')) return;
    try {
        const d = await Http.post(`${API}/seed`, {}, { tempoMs: 60000 });
        toast(`${d.results.filter(x => x.status === 'criado').length} templates criados`, 'success');
        await load();
    } catch (e) {
        toast('Erro: ' + e.message, 'error');
    }
}

// Preview
async function openPreview(id) {
    const tpl = templates.find(t => t.id === id);
    if (!tpl) return;
    // Pega primeiro cliente do banco (mock) — em prod, abrir seletor
    const sample = {
        contrato: { id: tpl.id, titulo: tpl.nome, valor_mensal: 350, data_inicio: '2026-09-01', data_fim: '2027-08-31' },
        cliente: { nome: 'Cliente Exemplo LTDA', email: 'cliente@exemplo.com', telefone: '(11) 99999-9999', cnpj_cpf: '12.345.678/0001-90', endereco: 'Rua Teste, 100', cidade: 'São Paulo', estado: 'SP' },
        empresa: { nome: 'Renostter Climatização', cnpj: '11.222.333/0001-44', endereco: 'Av. Brasil, 1000', cidade: 'São Paulo', estado: 'SP' },
    };

    // Abre janela com o HTML renderizado
    const w = window.open('', '_blank', 'width=900,height=800');
    w.document.write(`
<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>Preview: ${escapeHtml(tpl.nome)}</title>
<style>body { font-family: Atkinson Hyperlegible, Segoe UI, Roboto, system-ui, sans-serif; padding: 0; margin: 0; background: #f5f5f5; }
.preview-header { background: #0a0e14; color: #fff; padding: 14px 24px; font-family: Atkinson Hyperlegible, Segoe UI, Roboto, system-ui, sans-serif; }
.preview-content { background: #fff; max-width: 800px; margin: 24px auto; padding: 40px; box-shadow: 0 4px 24px rgba(0,0,0,.1); }
</style></head><body>
<div class="preview-header">📄 Preview: ${escapeHtml(tpl.nome)} <span style="color:#aaa;font-size:.85em">v${escapeHtml(String(tpl.versao))}</span></div>
<div class="preview-content"><div id="content">Carregando...</div></div>
</body></html>`);
    w.document.close();

    try {
        const d = await Http.post(`${API}/${id}/render`, { data: sample });
        w.document.getElementById('content').innerHTML = d.html;
    } catch (e) {
        w.document.getElementById('content').textContent = 'Erro: ' + e.message;
    }
}

function toast(msg, type = 'success') {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = `toast show ${type}`;
    setTimeout(() => t.classList.remove('show'), 3000);
}

// Detecta vars automaticamente ao colar HTML
document.getElementById('tpl-html').addEventListener('input', () => {
    if (currentTab === 'vars') detectVars();
});

init();
