/* Estoque: importacao (assistente, pre-visualizacao e gravacao final). Parte 5 de 7; carregado depois da anterior, no mesmo escopo global. */
        function showStep(n) {
            [1, 2, 3, 4, 5].forEach(i => {
                const el = document.getElementById('importStep' + i);
                if (el) el.style.display = i === n ? '' : 'none';
            });
            // Auto buttons
            document.getElementById('importBtn').style.display = (n === 4) ? '' : 'none';
        }

        function preparePreview() {
            const skuCol = getMapVal('sku');
            const nameCol = getMapVal('name');
            const qtyCol = getMapVal('qty');
            if (!skuCol || !nameCol || !qtyCol) {
                toast('Mapeamento incompleto', 'Mapeie ao menos SKU, Nome e Quantidade.', 'error');
                return;
            }

            // Save mapping
            const currentMap = {};
            ['sku', 'name', 'qty', 'category', 'unit', 'costPrice', 'minStock', 'location', 'description'].forEach(k => currentMap[k] = getMapVal(k));
            localStorage.setItem(DB_PREFIX + 'last_import_map', JSON.stringify(currentMap));

            processImportPreviewData();
            showStep(3);
            renderImportPreview();
        }

        function processImportPreviewData() {
            const inventory = db.get('inventory');
            const skuCol = getMapVal('sku');
            const nameCol = getMapVal('name');
            const qtyCol = getMapVal('qty');
            const priceCol = getMapVal('price');
            const unitCol = getMapVal('unit');

            const seenSkusInFile = new Map();

            importPreviewData = importRows.map((row, idx) => {
                const sku = String(row[skuCol] || '').trim();
                const name = String(row[nameCol] || '').trim();
                const qty = parseFloat(String(row[qtyCol] || '0').replace(',', '.')) || 0;
                const priceValue = row[priceCol];
                const price = typeof priceValue !== 'undefined' ? fmt.parseMoney(priceValue) : 0;
                const unit = String(row[unitCol] || 'un').toLowerCase().trim();

                let status = 'novo';
                let statusMsg = '';
                const existing = inventory.find(p => p.sku === sku);

                if (!sku) {
                    status = 'erro';
                    statusMsg = 'SKU não pode ser vazio.';
                } else if (!name || name.length < 3) {
                    status = 'erro';
                    statusMsg = 'Nome deve ter no mínimo 3 caracteres.';
                } else if (isNaN(qty) || qty < 0) {
                    status = 'erro';
                    statusMsg = 'Quantidade não pode ser negativa.';
                } else if (isNaN(price) || price < 0) {
                    status = 'erro';
                    statusMsg = 'Preço inválido ou negativo.';
                } else if (seenSkusInFile.has(sku)) {
                    status = 'erro';
                    statusMsg = `SKU duplicado na linha ${seenSkusInFile.get(sku)}. Corrija para evitar mesclagem cega.`;
                } else if (existing) {
                    status = 'atualizar';
                    if (existing.costPrice && Math.abs(existing.costPrice - price) > 0.01) {
                        status = 'divergente';
                        statusMsg = `Preço atual: R$ ${existing.costPrice.toFixed(2)}`;
                    }
                }

                if (sku && status !== 'erro') {
                    seenSkusInFile.set(sku, idx + 1);
                }

                return {
                    id: idx,
                    sku,
                    name,
                    qty,
                    price,
                    unit,
                    status,
                    statusMsg,
                    checked: status !== 'erro',
                    rawData: row
                };
            });

            calculateImportSummary();
        }

        function calculateImportSummary() {
            const counts = { all: 0, novo: 0, atualizar: 0, divergente: 0, erro: 0 };
            let totalValue = 0;
            let totalItems = 0;

            importPreviewData.forEach(d => {
                counts.all++;
                counts[d.status]++;
                if (d.checked) {
                    totalValue += (d.qty * d.price);
                    totalItems += d.qty;
                }
            });

            document.getElementById('cntAll').textContent = counts.all;
            document.getElementById('cntNovo').textContent = counts.novo;
            document.getElementById('cntAtu').textContent = counts.atualizar;
            document.getElementById('cntDiv').textContent = counts.divergente;
            document.getElementById('cntErr').textContent = counts.erro;

            document.getElementById('sumTotal').textContent = counts.all;
            document.getElementById('sumValue').textContent = fmtR(totalValue);
            document.getElementById('sumItems').textContent = totalItems;
        }

        function filterImport(status) {
            importFilter = status;
            document.querySelectorAll('#importStatusFilters .filter-btn').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-on-click').includes(`'${status}'`));
            });
            renderImportPreview();
        }

        function renderImportPreview() {
            const tbody = document.getElementById('importPreviewBody');
            const filtered = importPreviewData.filter(d => importFilter === 'all' || d.status === importFilter);

            tbody.innerHTML = filtered.map(d => `
                <tr class="${d.status === 'erro' ? 'row-error' : ''}">
                    <td>
                        <span class="expand-btn" data-on-click="toggleImportRowDetail(${d.id})">▶</span>
                    </td>
                    <td>
                        <input type="checkbox" ${d.checked ? 'checked' : ''} ${d.status === 'erro' ? 'disabled' : ''} data-on-change="toggleImportRow(${d.id})">
                    </td>
                    <td><span class="import-sku cell-editable" data-on-click="editImportCell(${d.id}, 'sku')">${esc(d.sku)}</span></td>
                    <td>
                        <div style="display:flex;flex-direction:column">
                            <span class="cell-editable" style="font-weight:600" data-on-click="editImportCell(${d.id}, 'name')">${esc(d.name)}</span>
                            <span style="font-size:.65rem;color:var(--text-secondary)">${esc(d.unit || 'un')}</span>
                        </div>
                    </td>
                    <td class="import-qty">
                        <span class="cell-editable" data-on-click="editImportCell(${d.id}, 'qty')">${d.qty}</span>
                        <small style="color:var(--text-secondary);font-size:.7rem">${esc(d.unit || 'un')}</small>
                    </td>
                    <td class="import-price" style="font-weight:600;color:var(--accent)">
                        <span class="cell-editable" data-on-click="editImportCell(${d.id}, 'price')">${fmtR(d.price)}</span>
                    </td>
                    <td>
                        <span class="status-pill status-${d.status}" title="${esc(d.statusMsg)}">${d.status.toUpperCase()}</span>
                    </td>
                    <td>
                        <button class="btn btn-ghost btn-sm" data-on-click="removeImportRow(${d.id})">🗑️</button>
                    </td>
                </tr>
                <tr id="import-detail-${d.id}" class="detail-row">
                    <td colspan="8">
                        <div class="detail-content">
                            <div style="font-size:.75rem;font-weight:700;color:var(--text-secondary);margin-bottom:5px">DADOS EXTRAÍDOS:</div>
                            <div class="raw-data-box">${esc(JSON.stringify(d.rawData, null, 2))}</div>
                            ${d.statusMsg ? `<div style="margin-top:8px;color:#DA3633;font-size:.75rem;font-weight:600">⚠ ${esc(d.statusMsg)}</div>` : ''}
                        </div>
                    </td>
                </tr>
            `).join('') || '<tr><td colspan="8" style="text-align:center;padding:20px;color:var(--text-secondary)">Nenhum registro encontrado para este filtro.</td></tr>';
        }

        function toggleImportRow(id) {
            const item = importPreviewData.find(d => d.id === id);
            if (item) {
                item.checked = !item.checked;
                calculateImportSummary();
            }
        }

        function toggleAllImport(chk) {
            importPreviewData.forEach(d => {
                if (d.status !== 'erro') d.checked = chk.checked;
            });
            renderImportPreview();
            calculateImportSummary();
        }

        function toggleImportRowDetail(id) {
            const row = document.getElementById(`import-detail-${id}`);
            const btn = row.previousElementSibling.querySelector('.expand-btn');
            const isVisible = row.style.display === 'table-row';
            row.style.display = isVisible ? 'none' : 'table-row';
            btn.textContent = isVisible ? '▶' : '▼';
        }

        function editImportCell(id, field) {
            const item = importPreviewData.find(d => d.id === id);
            if (!item) return;
            const newVal = prompt(`Editar ${field}:`, item[field]);
            if (newVal !== null) {
                if (field === 'qty') item[field] = parseInt(newVal) || 0;
                else if (field === 'price') item[field] = fmt.parseMoney(newVal);
                else item[field] = newVal.trim();

                // Re-validate row status
                const inventory = db.get('inventory');
                const existing = inventory.find(p => p.sku === item.sku);
                if (!item.sku || !item.name) item.status = 'erro';
                else if (existing) {
                    item.status = (Math.abs(existing.costPrice - item.price) > 0.01) ? 'divergente' : 'atualizar';
                } else item.status = 'novo';

                renderImportPreview();
                calculateImportSummary();
            }
        }

        function removeImportRow(id) {
            if (confirm('Remover este item da importação?')) {
                importPreviewData = importPreviewData.filter(d => d.id !== id);
                renderImportPreview();
                calculateImportSummary();
            }
        }

        function showFinalOptions() {
            const checkedCount = importPreviewData.filter(d => d.checked).length;
            if (checkedCount === 0) {
                toast('Atenção', 'Nenhum registro selecionado para importar.', 'warning');
                return;
            }
            showStep(4);
        }

        async function runImportFinal() {
            const doCreate = document.getElementById('chkCreateNew').checked;
            const doUpdate = document.getElementById('chkUpdateExist').checked;
            const rule = document.getElementById('finalImportRule').value;
            const linkSup = document.getElementById('finalDefSupplier').value;

            // Show chunking progress
            document.getElementById('importStep4').style.display = 'none';
            document.getElementById('importStep1').style.display = 'none';
            document.getElementById('importProgress').style.display = '';
            updateProgress(0, 'Iniciando importação no banco de dados...');

            let existing = db.get('inventory');
            let skuMap = new Map();
            existing.forEach(p => {
                if (p.sku) skuMap.set(p.sku.toUpperCase(), p);
            });

            let stats = { created: 0, updated: 0, skipped: 0, errors: 0 };
            const timeStr = new Date().toISOString();

            const rowsToProcess = importPreviewData.filter(r => r.checked && r.status !== 'erro');
            const totalRows = rowsToProcess.length;

            let currentIndex = 0;
            const CHUNK_SIZE = 50;

            function processChunk() {
                const end = Math.min(currentIndex + CHUNK_SIZE, totalRows);

                for (let i = currentIndex; i < end; i++) {
                    let row = rowsToProcess[i];
                    let existingProduct = skuMap.get((row.sku || '').toUpperCase());

                    if (!existingProduct && doCreate) {
                        const newId = 'p' + Date.now() + Math.floor(Math.random() * 1000);
                        const p = {
                            id: newId,
                            sku: row.sku || '',
                            name: row.name || 'Produto Sem Nome',
                            currentStock: row.qty || 0,
                            salePrice: 0,
                            costPrice: row.price || 0,
                            supplierId: linkSup || null,
                            status: 'ATIVO',
                            minStock: 0, safetyStock: 0,
                            createdAt: timeStr,
                            unit: row.unit || 'UN'
                        };
                        db.insert('inventory', p);
                        skuMap.set(p.sku.toUpperCase(), p);
                        stats.created++;

                        if (p.currentStock > 0) {
                            db.insert('stock_movements', {
                                productId: p.id, productName: p.name, productSku: p.sku,
                                type: 'entrada', quantity: p.currentStock, balanceAfter: p.currentStock,
                                notes: 'Saldo inicial (Importação via arquivo)',
                                technicianId: session.userId, technicianName: session.name,
                                createdAt: timeStr
                            });
                        }
                    } else if (existingProduct && doUpdate) {
                        const updates = {};
                        let movementQty = 0;
                        let oldStock = existingProduct.currentStock || 0;

                        if (rule === 'sum') {
                            movementQty = row.qty;
                            updates.currentStock = oldStock + movementQty;
                        } else if (rule === 'replace') {
                            movementQty = row.qty - oldStock;
                            updates.currentStock = row.qty;
                        } else {
                            if (row.qty !== oldStock) {
                                movementQty = row.qty - oldStock;
                                updates.currentStock = row.qty;
                            }
                        }

                        if (row.price != null && !isNaN(row.price)) updates.costPrice = parseFloat(row.price);
                        if (row.name) updates.name = row.name;
                        if (row.unit) updates.unit = row.unit;
                        if (linkSup && !existingProduct.supplierId) updates.supplierId = linkSup;

                        if (Object.keys(updates).length > 0) {
                            db.update('inventory', existingProduct.id, updates);
                            stats.updated++;

                            if (movementQty !== 0) {
                                db.insert('stock_movements', {
                                    productId: existingProduct.id, productName: existingProduct.name, productSku: existingProduct.sku,
                                    type: movementQty > 0 ? 'entrada' : 'ajuste',
                                    quantity: movementQty, balanceAfter: updates.currentStock,
                                    supplierId: linkSup || null,
                                    invoiceNumber: 'IMPORTAÇãO_REVISADA',
                                    unitCost: row.price || existingProduct.costPrice,
                                    technicianId: session.userId, technicianName: session.name,
                                    notes: `Importação revisada (${rule}).`, createdAt: timeStr
                                });
                            }
                        } else {
                            stats.skipped++;
                        }
                    } else {
                        stats.skipped++;
                    }
                }

                currentIndex = end;
                const progressPct = totalRows > 0 ? Math.floor((currentIndex / totalRows) * 100) : 100;
                updateProgress(progressPct, `Salvando no BD... ${currentIndex}/${totalRows}`);

                if (currentIndex < totalRows) {
                    setTimeout(processChunk, 10);
                } else {
                    finishImport();
                }
            }

            function finishImport() {
                stats.skipped += importPreviewData.length - totalRows;
                stats.errors = importPreviewData.filter(d => d.status === 'erro').length;

                logAudit('inventory_import', `Importação: ${stats.created} novos, ${stats.updated} atualizados.`);

                document.getElementById('importProgress').style.display = 'none';
                showStep(5);
                document.getElementById('importResult').innerHTML = `
                    <div style="text-align:center;padding:20px 0">
                        <div style="font-size:2.5rem;margin-bottom:8px">✅</div>
                        <div style="font-size:1.1rem;font-weight:700;margin-bottom:8px">Importação Finalizada!</div>
                        <div style="font-size:0.85rem;color:var(--text-secondary)">${stats.created} novos criados, ${stats.updated} atualizados, ${stats.skipped} ignorados/erros.</div>
                    </div>`;

                loadKpis(); renderTable();

                const histEntry = {
                    id: Date.now(),
                    date: timeStr,
                    user: session.name || 'Usuário',
                    filename: document.getElementById('importFileName').textContent || 'arquivo_desconhecido',
                    format: (document.getElementById('importFileName').textContent || '').split('.').pop().toLowerCase() || '?',
                    counts: {
                        all: importPreviewData.length,
                        novo: stats.created,
                        atualizar: stats.updated,
                        erro: stats.errors
                    },
                    status: stats.errors > 0 ? (stats.created + stats.updated > 0 ? 'parcial' : 'erro') : 'concluído',
                    errorLog: []
                };

                const existingHistory = db.get('import_history') || [];
                existingHistory.push(histEntry);
                db.set('import_history', existingHistory);
            }

            if (totalRows > 0) {
                setTimeout(processChunk, 20);
            } else {
                finishImport();
            }
        }
