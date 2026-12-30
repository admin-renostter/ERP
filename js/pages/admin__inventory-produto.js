/* Estoque: produto (cadastro e exclusao). Parte 2 de 7; carregado depois da anterior, no mesmo escopo global. */
        // ─── Product CRUD ───
        async function openProductModal(id = null) {
            try {
                console.log('AUDIT: openProductModal called with ID:', id);
                currentProductId = id;
                const modal = document.getElementById('modalProduct');
                if (!modal) { console.error('AUDIT: modalProduct NOT FOUND IN DOM'); return; }

                document.getElementById('productModalTitle').textContent = id ? 'Editar Produto' : 'Novo Produto';

                // Reset tabs
                modal.querySelectorAll('.modal-tab').forEach((t, i) => t.classList.toggle('active', i === 0));
                modal.querySelectorAll('.tab-content').forEach((t, i) => t.classList.toggle('active', i === 0));

                // Populate Category & Supplier dropdowns
                const cats = db.get('inventory_categories') || [];
                const catSelect = document.getElementById('pCategory');
                if (catSelect) {
                    catSelect.innerHTML = '<option value="">— Sem Categoria —</option>' +
                        cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
                }

                const sups = db.get('suppliers') || [];
                const supSelect = document.getElementById('pSupplier');
                if (supSelect) {
                    supSelect.innerHTML = '<option value="">— Sem Fornecedor —</option>' +
                        sups.filter(s => s.status !== 'inativo').map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
                }

                if (id) {
                    const p = db.find('inventory', id);
                    if (!p) return;
                    document.getElementById('pSku').value = p.sku || '';
                    document.getElementById('pBarcode').value = p.barcode || '';
                    document.getElementById('pName').value = p.name || '';
                    document.getElementById('pCategory').value = p.categoryId || '';
                    document.getElementById('pSupplier').value = p.supplierId || '';
                    if (document.getElementById('pUnit')) document.getElementById('pUnit').value = (p.unit || 'UN').toUpperCase();
                    if (document.getElementById('pLocation')) document.getElementById('pLocation').value = p.location || '';
                    if (document.getElementById('pCost')) document.getElementById('pCost').value = p.costPrice || 0;
                    if (document.getElementById('pSale')) document.getElementById('pSale').value = p.salePrice || 0;
                    if (document.getElementById('pCurrentStock')) {
                        document.getElementById('pCurrentStock').value = p.currentStock || 0;
                        document.getElementById('pCurrentStock').disabled = true;
                    }
                    if (document.getElementById('pMinStock')) document.getElementById('pMinStock').value = p.minStock || 5;
                    const elStatus = document.getElementById('pStatus');
                    if (elStatus) elStatus.value = p.status || 'ATIVO';
                    if (document.getElementById('pDesc')) document.getElementById('pDesc').value = p.description || '';
                    if (document.getElementById('pNotes')) document.getElementById('pNotes').value = p.notes || '';

                    if (document.getElementById('btnSaveAndContinue')) document.getElementById('btnSaveAndContinue').style.display = 'none';

                    const imgPre = document.getElementById('pImagePreview');
                    if (p.imageBase64) {
                        imgPre.src = p.imageBase64;
                        imgPre.style.display = 'block';
                    } else {
                        imgPre.style.display = 'none';
                    }
                } else {
                    ['pSku', 'pBarcode', 'pName', 'pCategory', 'pSupplier', 'pLocation', 'pDesc', 'pNotes'].forEach(f => {
                        const el = document.getElementById(f);
                        if (el) el.value = '';
                    });
                    if (document.getElementById('pUnit')) document.getElementById('pUnit').value = 'UN';
                    if (document.getElementById('pCost')) document.getElementById('pCost').value = 0;
                    if (document.getElementById('pSale')) document.getElementById('pSale').value = 0;
                    if (document.getElementById('pCurrentStock')) {
                        document.getElementById('pCurrentStock').value = 0;
                        document.getElementById('pCurrentStock').disabled = false;
                    }
                    if (document.getElementById('pMinStock')) document.getElementById('pMinStock').value = 5;
                    const elStatus = document.getElementById('pStatus');
                    if (elStatus) elStatus.value = 'ATIVO';
                    if (document.getElementById('pImagePreview')) document.getElementById('pImagePreview').style.display = 'none';
                    if (document.getElementById('pImage')) document.getElementById('pImage').value = '';
                    if (document.getElementById('btnSaveAndContinue')) document.getElementById('btnSaveAndContinue').style.display = 'inline-block';
                }
                openModal('modalProduct');
            } catch (err) {
                console.error('Error opening product modal:', err);
                toast('Erro', 'Falha ao abrir o formulário.', 'error');
            }
        }

        function previewImg(inp) {
            if (!inp.files[0]) return;
            const reader = new FileReader();
            reader.onload = e => { const img = document.getElementById('pImagePreview'); img.src = e.target.result; img.style.display = ''; };
            reader.readAsDataURL(inp.files[0]);
        }

        async function saveProduct(keepOpen = false) {
            const sku = document.getElementById('pSku').value.trim();
            const name = document.getElementById('pName').value.trim();
            const salePrice = parseFloat(document.getElementById('pSale').value) || 0;
            const currentStock = parseInt(document.getElementById('pCurrentStock').value) || 0;
            const minStock = parseInt(document.getElementById('pMinStock').value) || 0;

            if (!sku || !name) { toast('Campos Obrigatórios', 'SKU e Nome são obrigatórios.', 'error'); return; }
            if (salePrice <= 0) { toast('Preço Obrigatório', 'Informe o preço de venda.', 'warning'); return; }

            // SKU Uniqueness
            const existing = db.get('inventory').find(it => it.sku.toLowerCase() === sku.toLowerCase() && it.id !== currentProductId);
            if (existing) { toast('SKU Duplicado', `O código ${sku} já pertence ao produto: ${existing.name}`, 'error'); return; }

            const barcode = (document.getElementById('pBarcode').value || '').replace(/\s+/g, '');
            if (barcode) {
                const igual = db.get('inventory').find(it => it.id !== currentProductId && ((it.barcode || '') === barcode || (it.sku || '').toLowerCase() === barcode.toLowerCase()));
                if (igual) { toast('Código de barras repetido', `O código ${barcode} já pertence ao produto: ${igual.name}`, 'error'); return; }
            }

            const catId = document.getElementById('pCategory').value;
            const supId = document.getElementById('pSupplier').value;
            const sup = supId ? db.find('suppliers', supId) : null;
            const imgEl = document.getElementById('pImagePreview');
            const imgB64 = (imgEl.style.display !== 'none' && imgEl.src && imgEl.src.startsWith('data:')) ? imgEl.src : '';

            const data = {
                sku, name, barcode,
                categoryId: catId || 'others',
                supplierId: supId || null,
                supplierName: sup?.name || null,
                unit: document.getElementById('pUnit').value,
                costPrice: parseFloat(document.getElementById('pCost').value) || 0,
                salePrice: salePrice,
                location: document.getElementById('pLocation').value.trim(),
                description: document.getElementById('pDesc').value.trim(),
                minStock,
                status: document.getElementById('pStatus').value,
                imageBase64: imgB64,
                notes: document.getElementById('pNotes').value.trim(),
                updatedAt: new Date().toISOString()
            };

            if (currentProductId) {
                const old = db.find('inventory', currentProductId);
                const fields = ['name', 'costPrice', 'salePrice', 'minStock', 'categoryId', 'status', 'location']; // Added status back
                fields.forEach(f => { if (old[f] !== data[f]) logProductHistory(currentProductId, f, old[f], data[f]); });
                db.update('inventory', currentProductId, data);
                toast('Produto Atualizado!', name, 'success');
                logAudit('inventory_product', `Editou produto ${sku}: ${name}`);
            } else {
                const p = db.insert('inventory', { ...data, currentStock, status: 'ATIVO', createdAt: new Date().toISOString() });
                logProductHistory(p.id, 'create', null, null, 'Produto cadastrado via formulário');
                if (currentStock > 0) {
                    db.insert('stock_movements', {
                        productId: p.id, productName: name, productSku: sku, type: 'entrada',
                        quantity: currentStock, balanceAfter: currentStock,
                        supplierId: supId || null, supplierName: sup?.name || null,
                        unitCost: data.costPrice,
                        technicianId: session.userId, technicianName: session.name,
                        notes: 'Saldo inicial no cadastro.',
                        createdAt: new Date().toISOString()
                    });
                }
                toast('Produto cadastrado!', name, 'success');
                logAudit('inventory_product', `Criou produto ${sku}: ${name}`);
            }

            if (keepOpen) {
                ['pSku', 'pBarcode', 'pName', 'pLocation', 'pDesc', 'pNotes'].forEach(i => document.getElementById(i).value = '');
                document.getElementById('pCost').value = 0;
                document.getElementById('pSale').value = 0;
                document.getElementById('pCurrentStock').value = 0;
                document.getElementById('pImagePreview').style.display = 'none';
                document.getElementById('pSku').focus();
            } else {
                closeModal('modalProduct');
            }
            loadKpis(); renderTable();
        }

        function hasMovements(id) {
            const movs = db.get('stock_movements').some(m => m.productId === id);
            // Check other potential links if they exist
            const ticketItems = db.get('ticket_items')?.some(ti => ti.productId === id) || false;
            return movs || ticketItems;
        }

        function confirmDeleteProduct(id) {
            const p = db.find('inventory', id);
            if (!p) return;

            if (hasMovements(id)) {
                // Soft delete / Inactivation
                confirmCustom('Inativar Produto', `O produto <b>${esc(p.name)}</b> possui histórico de movimentações e não pode ser excluído permanentemente.<br><br>Deseja alterar seu status para <b>DESCONTINUADO</b>?`, 'Encerrar comercialização', () => {
                    db.update('inventory', id, { status: 'DESCONTINUADO' });
                    toast('Produto Inativado', 'Status alterado para Descontinuado.', 'info');
                    renderTable();
                });
            } else {
                // Hard delete
                confirmHardDelete(p);
            }
        }

        function closeCustomConfirm(id) {
            const el = document.getElementById(id);
            if (el) {
                el.classList.remove('open');
                setTimeout(() => el.remove(), 250);
            }
        }

        function confirmHardDelete(p) {
            const id = 'modalHardDelete_' + Date.now();
            const modalHtml = `
                <div class="modal-overlay" id="${id}" style="z-index:1001">
                    <div class="modal modal-sm" style="border:1px solid var(--danger)">
                        <div class="modal-header">
                            <span class="modal-title">🗑️ EXCLUIR PRODUTO</span>
                            <button class="modal-close" data-on-click="closeCustomConfirm('${id}')">✕</button>
                        </div>
                        <div class="modal-body">
                            <p style="margin-bottom:12px">Produto: <b>${esc(p.name)}</b> (SKU: ${esc(p.sku)})</p>
                            <div style="background:rgba(218,54,51,0.1);color:#DA3633;padding:12px;border-radius:8px;font-size:.85rem;margin-bottom:15px">
                                ⚠️ Esta ação é PERMANENTE e não pode ser desfeita. O produto será removido completamente do sistema.
                            </div>
                            <label class="form-label">Digite <b>EXCLUIR</b> para confirmar:</label>
                            <input type="text" class="form-input" id="confirmDeleteCode_${id}" placeholder="EXCLUIR" data-on-input="validateDeleteBtn(this, '${id}')" />
                        </div>
                        <div class="modal-footer">
                            <button class="btn btn-ghost" data-on-click="closeCustomConfirm('${id}')">Cancelar</button>
                            <button class="btn btn-danger" id="btnFinalDelete_${id}" disabled data-on-click="finalDeleteProduct('${p.id}', '${id}')">EXCLUIR DEFINITIVAMENTE</button>
                        </div>
                    </div>
                </div>
            `;
            document.body.insertAdjacentHTML('beforeend', modalHtml);
            setTimeout(() => {
                const el = document.getElementById(id);
                if (el) el.classList.add('open');
            }, 10);
        }

        function validateDeleteBtn(inp, modalId) {
            const btn = document.getElementById(`btnFinalDelete_${modalId}`);
            if (btn) {
                btn.disabled = inp.value.trim().toUpperCase() !== 'EXCLUIR';
            }
        }

        function finalDeleteProduct(productId, modalId) {
            const p = db.find('inventory', productId);
            if (!p) return;
            const pJson = JSON.stringify(p);
            db.delete('inventory', productId);
            logAudit('inventory_deletion', `EXCLUSãO DEFINITIVA: ${p.sku} - ${p.name}. Dados originais: ${pJson}`);
            toast('Produto Excluído', 'O registro foi removido permanentemente.', 'success');
            closeCustomConfirm(modalId);
            renderTable();
            loadKpis();
        }

        // Generic custom confirm for soft actions
        function confirmCustom(title, text, btnLabel, callback) {
            const id = 'modalCustomConfirm_' + Date.now();
            const html = `
                <div class="modal-overlay" id="${id}" style="z-index:1001">
                    <div class="modal modal-sm" style="border:1px solid var(--warning)">
                        <div class="modal-header">
                            <span class="modal-title">${title}</span>
                            <button class="modal-close" data-on-click="closeCustomConfirm('${id}')">✕</button>
                        </div>
                        <div class="modal-body"><p>${text}</p></div>
                        <div class="modal-footer">
                            <button class="btn btn-ghost" data-on-click="closeCustomConfirm('${id}')">Cancelar</button>
                            <button class="btn btn-warning" id="btnCustomConfirm_${id}">
                                ${btnLabel}
                            </button>
                        </div>
                    </div>
                </div>
             `;
            document.body.insertAdjacentHTML('beforeend', html);

            setTimeout(() => {
                const el = document.getElementById(id);
                if (el) el.classList.add('open');
            }, 10);

            document.getElementById(`btnCustomConfirm_${id}`).onclick = () => {
                closeCustomConfirm(id);
                if (callback) callback();
            };
        }

