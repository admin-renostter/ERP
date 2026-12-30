/* Estoque: categorias, exportacao CSV e o disparo ao carregar a pagina. Parte 7 de 7; carregado depois da anterior, no mesmo escopo global. Precisa ser a ultima. */
        // ─── Category Management ───
        function openCategoriesModal() {
            renderCategoriesList();
            const cats = db.get('inventory_categories');
            const parentSelect = document.getElementById('newCatParent');
            parentSelect.innerHTML = '<option value="">(Raiz)</option>' +
                cats.filter(c => c.level === 1).map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
            openModal('modalCategories');
        }

        function renderCategoriesList() {
            const cats = db.get('inventory_categories');
            const container = document.getElementById('categoriesList');

            const roots = cats.filter(c => !c.parentId);
            container.innerHTML = roots.map(root => `
                            <div class="cat-item-tree">
                                <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)">
                                    <span style="font-weight:600">📂 ${esc(root.name)}</span>
                                    <button class="btn btn-ghost btn-sm" data-on-click="deleteCategory('${root.id}')" ${['eletrica', 'mecanica', 'others'].includes(root.id) ? 'disabled' : ''}>🗑️</button>
                                </div>
                                ${cats.filter(c => c.parentId === root.id).map(sub => `
                        <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0 6px 24px;border-bottom:1px dashed var(--border)">
                            <span style="font-size:.85rem">↳ ${esc(sub.name)}</span>
                            <button class="btn btn-ghost btn-sm" data-on-click="deleteCategory('${sub.id}')">🗑️</button>
                        </div>
                    `).join('')}
                            </div>
                            `).join('');
        }

        function addCategory() {
            const name = document.getElementById('newCatName').value.trim();
            const parentId = document.getElementById('newCatParent').value;
            if (!name) return;

            const id = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, '-');
            const level = parentId ? 2 : 1;

            db.insert('inventory_categories', { id, name, parentId: parentId || null, level });
            document.getElementById('newCatName').value = '';
            CAT_LABELS = getCatLabels();
            initFilters();
            openCategoriesModal(); // refresh
            toast('Sucesso', 'Categoria adicionada.', 'success');
        }

        function deleteCategory(id) {
            if (!confirm('Excluir esta categoria? Produtos vinculados podem perder a referência.')) return;
            db.delete('inventory_categories', id);
            CAT_LABELS = getCatLabels();
            initFilters();
            renderCategoriesList();
            toast('Sucesso', 'Categoria removida.', 'info');
        }

        // --- Export CSV Logic ---
        function exportToCsv(items, filename) {
            if (!items || items.length === 0) {
                toast('Erro', 'Nenhum produto para exportar.', 'error');
                return;
            }
            const headers = ['SKU', 'PRODUTO', 'CATEGORIA', 'SALDO', 'STATUS', 'LOCALIZAÇãO', 'PREÇO'];
            const rows = items.map(p => {
                const cat = CAT_LABELS[p.categoryId] || '';
                const status = (p.status || 'ATIVO').replace(/"/g, '""');
                const price = (p.salePrice || 0).toFixed(2).replace('.', ',');

                const safe = (s) => `"${(s || '').toString().replace(/"/g, '""')}"`;

                return [
                    safe(p.sku),
                    safe(p.name),
                    safe(cat),
                    p.currentStock || 0,
                    safe(status),
                    safe(p.location),
                    safe(price)
                ].join(';');
            });

            const csvContent = '\uFEFF' + headers.join(';') + '\n' + rows.join('\n');
            const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = filename;
            link.click();
            URL.revokeObjectURL(link.href);
            toast('Exportação', 'Arquivo CSV gerado com sucesso.', 'success');
        }

        function exportVisible() {
            const dateStr = new Date().toISOString().replace(/[:-]/g, '').slice(0, 15);
            exportToCsv(window.lastFilteredItems || [], `produtos_${dateStr}.csv`);
        }

        function bulkExport() {
            const ids = Array.from(document.querySelectorAll('.row-check:checked')).map(cb => cb.value);
            if (!ids.length) return;
            const all = db.get('inventory');
            const sel = all.filter(p => ids.includes(p.id));
            const dateStr = new Date().toISOString().replace(/[:-]/g, '').slice(0, 15);
            exportToCsv(sel, `estoque_selecionados_${dateStr}.csv`);
            toggleAllRows({ checked: false });
        }

        window.addEventListener('load', () => {
            initFilters();
            renderTable();
            loadKpis();
            initSidebar(); // Assuming initSidebar is also needed on load
        });
    
