/* Estoque: leitura dos arquivos da importacao (XML, CSV, XLSX, PDF, HTML) e mapeamento de colunas. Parte 6 de 7; carregado depois da anterior, no mesmo escopo global. */
        function handleDrop(e) { e.preventDefault(); document.getElementById('importZone').classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f) parseImportFile(f); }
        function handleFileSelect(inp) { if (inp.files[0]) parseImportFile(inp.files[0]); }

        function parseImportFile(file) {
            const MAX_SIZE = 20 * 1024 * 1024; // 20MB
            if (file.size > MAX_SIZE) {
                toast('Arquivo muito grande', 'O tamanho máximo permitido é 20MB.', 'error');
                document.getElementById('importFile').value = '';
                return;
            }

            const ext = file.name.split('.').pop().toLowerCase();
            document.getElementById('importFileName').textContent = file.name;

            // Show progress bar
            document.getElementById('importStep1').style.display = 'none';
            document.getElementById('importProgress').style.display = '';
            updateProgress(10, 'Lendo arquivo...');

            if (ext === 'pdf') {
                parsePdf(file);
            } else if (ext === 'html' || ext === 'htm') {
                parseHtml(file);
            } else if (ext === 'xml') {
                parseXml(file);
            } else if (ext === 'csv') {
                parseCsv(file);
            } else {
                parseXlsx(file);
            }
        }

        function parseXml(file) {
            const reader = new FileReader();
            reader.onload = e => {
                updateProgress(40, 'Analisando XML...');
                const parser = new DOMParser();
                let xmlText = e.target.result;

                xmlText = xmlText.replace(/<!ENTITY[^>]*>/gi, '').replace(/<!DOCTYPE[^>]*>/gi, '');
                const doc = parser.parseFromString(xmlText, 'text/xml');

                const sup = extractSupplierFromXml(doc);
                updateSupPanel(sup);

                let items = [];
                let dets = doc.getElementsByTagName('det');
                if (!dets.length) dets = doc.getElementsByTagNameNS('*', 'det');

                if (dets.length > 0) {
                    items = Array.from(dets).map(det => {
                        let prod = det.getElementsByTagName('prod')[0] || det.getElementsByTagNameNS('*', 'prod')[0];
                        return prod ? prod : det;
                    });
                } else {
                    items = [...doc.querySelectorAll('produto, item, product, Produto, Item, row, entry')];
                    if (!items.length) {
                        const tags = {};
                        [...doc.querySelectorAll('*')].forEach(el => {
                            if (el.children.length > 0) tags[el.tagName] = (tags[el.tagName] || 0) + 1;
                        });
                        const bestTag = Object.entries(tags).find(([t, count]) => count > 1 && !['header', 'structure', 'events'].includes(t));
                        if (bestTag) items = [...doc.querySelectorAll(bestTag[0])];
                    }
                }

                if (!items.length) {
                    updateProgress(0, '');
                    document.getElementById('importProgress').style.display = 'none';
                    document.getElementById('importStep1').style.display = '';
                    toast('Erro', 'Estrutura XML não reconhecida.', 'error');
                    return;
                }

                function flattenXmlNode(node, obj = {}, prefix = '') {
                    Array.from(node.children).forEach(child => {
                        // Ignore namespaces in tags by splitting ':' 
                        let childName = child.localName || child.tagName;
                        if (childName.includes(':')) childName = childName.split(':')[1];

                        const key = prefix ? prefix + '_' + childName : childName;
                        if (child.children.length > 0) {
                            flattenXmlNode(child, obj, key);
                        } else {
                            if (!obj[key]) obj[key] = child.textContent.trim();
                        }
                    });
                    Array.from(node.attributes || []).forEach(attr => {
                        const attrKey = prefix ? prefix + '_' + attr.name : attr.name;
                        if (!obj[attrKey]) obj[attrKey] = attr.value.trim();
                    });
                    return obj;
                }

                importHeaders = [];
                importRows = items.map(el => {
                    const row = flattenXmlNode(el);
                    Object.keys(row).forEach(k => {
                        if (!importHeaders.includes(k)) importHeaders.push(k);
                    });
                    return row;
                });

                updateProgress(100, 'Concluído');
                setTimeout(() => {
                    document.getElementById('importProgress').style.display = 'none';
                    showImportPreview();
                }, 500);
            };
            reader.readAsText(file, 'UTF-8');
        }

        function parseCsv(file) {
            const reader = new FileReader();
            reader.onload = e => {
                updateProgress(50, 'Decodificando CSV...');
                const buffer = e.target.result;
                let text = '';
                try {
                    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
                } catch (err) {
                    console.warn('Fallback to ISO-8859-1 decoding for CSV');
                    text = new TextDecoder('iso-8859-1').decode(buffer);
                }

                if (!text || text.length < 10) {
                    document.getElementById('importProgress').style.display = 'none';
                    document.getElementById('importStep1').style.display = '';
                    toast('Arquivo vazio', 'Nenhum dado encontrado no CSV.', 'error');
                    return;
                }

                const wb = XLSX.read(text, { type: 'string', raw: true });
                processXlsxWorkbook(wb);
            };
            reader.readAsArrayBuffer(file);
        }

        function parseXlsx(file) {
            const reader = new FileReader();
            reader.onload = e => {
                updateProgress(50, 'Processando planilha...');
                const wb = XLSX.read(e.target.result, { type: 'array' });
                processXlsxWorkbook(wb);
            };
            reader.readAsArrayBuffer(file);
        }

        function processXlsxWorkbook(wb) {
            const ws = wb.Sheets[wb.SheetNames[0]];
            const data = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
            if (data.length < 2) {
                document.getElementById('importProgress').style.display = 'none';
                document.getElementById('importStep1').style.display = '';
                toast('Planilha vazia', 'Nenhum dado encontrado.', 'error');
                return;
            }
            importHeaders = data[0].map(h => String(h || ''));
            importRows = data.slice(1).filter(r => r.some(c => String(c).trim() !== '')).map(r => {
                const obj = {};
                importHeaders.forEach((h, i) => obj[h] = String(r[i] || ''));
                return obj;
            });
            updateProgress(100, 'Concluído');
            setTimeout(() => {
                document.getElementById('importProgress').style.display = 'none';
                showImportPreview();
            }, 500);
        }

        function updateProgress(pct, text) {
            document.getElementById('progressPercent').textContent = pct + '%';
            document.getElementById('progressBar').style.width = pct + '%';
            if (text) document.getElementById('progressText').textContent = text;
        }

        function parsePdf(file) {
            const reader = new FileReader();
            reader.onload = async function () {
                updateProgress(20, 'Carregando motor PDF...');
                const typedarray = new Uint8Array(this.result);
                pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.4.120/build/pdf.worker.min.js';
                const pdf = await pdfjsLib.getDocument(typedarray).promise;
                let rows = [];

                for (let i = 1; i <= pdf.numPages; i++) {
                    updateProgress(20 + Math.floor((i / pdf.numPages) * 60), `Processando página ${i}/${pdf.numPages}...`);
                    const page = await pdf.getPage(i);
                    const textContent = await page.getTextContent();

                    // Enhanced grouping: group items by Y coordinate (rows) with a small threshold
                    const items = textContent.items.map(item => ({
                        str: item.str.trim(),
                        y: Math.round(item.transform[5]),
                        x: Math.round(item.transform[4])
                    })).filter(it => it.str);

                    const lineGroups = [];
                    items.forEach(item => {
                        let group = lineGroups.find(g => Math.abs(g.y - item.y) <= 4); // 4px tolerance
                        if (group) {
                            group.items.push(item);
                        } else {
                            lineGroups.push({ y: item.y, items: [item] });
                        }
                    });

                    // Sort each line by X, join with tabs
                    const pageLines = lineGroups.sort((a, b) => b.y - a.y).map(g => {
                        return g.items.sort((a, b) => a.x - b.x).map(it => it.str).join("\t");
                    });

                    rows = rows.concat(pageLines);
                }

                const filteredRows = rows.filter(l => l.trim().length > 2);
                if (!filteredRows.length) {
                    document.getElementById('importProgress').style.display = 'none';
                    document.getElementById('importStep1').style.display = '';
                    toast('Alerta de PDF', 'Não foi possível extrair texto. Se for um PDF escaneado (imagem), o sistema não suporta extração automatizada.', 'error');
                    return;
                }

                // Split lines into columns based on tabs (or multiple spaces if any leaked)
                const parsedData = filteredRows.map(line => line.split(/\t|\s{3,}/).map(col => col.trim()).filter(col => col));

                let maxCols = 0;
                parsedData.forEach(row => { if (row.length > maxCols) maxCols = row.length; });

                importHeaders = Array.from({ length: maxCols }, (_, i) => `Coluna PDF ${i + 1}`);
                importRows = parsedData.map(cols => {
                    let obj = {};
                    importHeaders.forEach((h, i) => obj[h] = cols[i] || '');
                    return obj;
                });

                const sup = extractSupplierFromPdf(filteredRows);
                updateSupPanel(sup);

                updateProgress(100, 'Concluído');
                setTimeout(() => {
                    document.getElementById('importProgress').style.display = 'none';
                    showImportPreview();
                    toast('PDF processado', 'Verifique a extração tabelada e mapeie as colunas.', 'info');
                }, 500);
            };
            reader.readAsArrayBuffer(file);
        }

        let htmlTables = [];
        function parseHtml(file) {
            const reader = new FileReader();
            reader.onload = e => {
                const parser = new DOMParser();
                const doc = parser.parseFromString(e.target.result, 'text/html');
                const tables = doc.querySelectorAll('table');

                if (!tables.length) {
                    toast('Sem tabelas', 'Não encontramos tabelas HTML no arquivo.', 'warning');
                    // Fallback: mostrar conteúdo textual se necessário
                    return;
                }

                htmlTables = Array.from(tables);
                if (htmlTables.length === 1) {
                    extractTableData(htmlTables[0]);
                } else {
                    document.getElementById('tableSelectorArea').style.display = '';
                    const select = document.getElementById('tableIndexSelect');
                    select.innerHTML = htmlTables.map((t, i) => {
                        const firstRow = t.querySelector('tr');
                        const info = firstRow ? firstRow.textContent.trim().substring(0, 50) : `Tabela ${i + 1}`;
                        return `<option value="${i}">Tabela ${i + 1} (${info}...)</option>`;
                    }).join('');
                    extractTableData(htmlTables[0]); // Preview first table
                }
            };
            reader.readAsText(file);
        }

        function selectTable(idx) {
            extractTableData(htmlTables[idx]);
        }

        function extractTableData(table) {
            const rows = Array.from(table.querySelectorAll('tr'));
            if (rows.length < 1) return;

            // Safe Header extraction
            const headerRow = rows.find(r => r.querySelector('th')) || rows[0];
            const headerCells = Array.from(headerRow.querySelectorAll('th, td'));
            importHeaders = headerCells.map((c, i) => c.innerText.trim() || `Coluna HTML ${i + 1}`);

            // Body extraction (avoid headers)
            const bodyRows = rows.filter(r => r !== headerRow);
            importRows = bodyRows.map(r => {
                const cells = Array.from(r.querySelectorAll('td, th')); // include th as data row sometimes uses th for first cell
                const obj = {};
                importHeaders.forEach((h, i) => {
                    obj[h] = cells[i] ? cells[i].innerText.trim() : '';
                });
                return obj;
            }).filter(r => Object.values(r).some(v => v !== '')); // remove completely empty rows

            showImportPreview();
        }

        function showImportPreview() {
            showStep(2);

            const FIELDS = [
                { key: 'sku', label: 'SKU *', keywords: ['código', 'sku', 'cód.', 'referência', 'partnumber', 'cprod', 'codigo'] },
                { key: 'name', label: 'Produto *', keywords: ['descrição', 'produto', 'serviço', 'nome', 'desc.', 'xprod', 'descricao'] },
                { key: 'qty', label: 'Saldo *', keywords: ['quantidade', 'saldo', 'qtd', 'qtde.', 'comprada', 'qcom', 'quantity', 'qty'] },
                { key: 'price', label: 'Preço *', keywords: ['valor unitário', 'preço', 'v. unit.', 'custo', 'vlr', 'vuncom', 'preco', 'valor', 'price'] },
                { key: 'unit', label: 'Unidade', keywords: ['unidade', 'un', 'unid', 'medida', 'ucom', 'unit'] },
                { key: 'category', label: 'Categoria', keywords: ['categoria', 'cat', 'grupo'] },
                { key: 'minStock', label: 'Estoque Mínimo', keywords: ['mínimo', 'min', 'segurança'] },
                { key: 'location', label: 'Localização', keywords: ['localização', 'local', 'prateleira'] },
                { key: 'description', label: 'Descrição Completa', keywords: ['obs', 'detalhes', 'complemento'] }
            ];

            const savedMap = JSON.parse(localStorage.getItem(DB_PREFIX + 'last_import_map') || '{}');

            document.getElementById('importMapping').innerHTML = FIELDS.map(f => {
                let selectedHeader = '';

                // 1. Try saved map
                if (savedMap[f.key] && importHeaders.includes(savedMap[f.key])) {
                    selectedHeader = savedMap[f.key];
                }

                // 2. Try auto-detection if no saved map or invalid
                if (!selectedHeader) {
                    selectedHeader = importHeaders.find(h => {
                        const lowH = h.toLowerCase().trim();
                        return f.keywords.some(kw => lowH === kw || lowH.includes(kw));
                    }) || '';
                }

                return `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;padding:8px;background:rgb(var(--tint-rgb) / 0.02);border-radius:6px">
                    <span style="font-size:.8rem;font-weight:600;white-space:nowrap;color:var(--text-primary)">${f.label}</span>
                    <select class="form-select" id="map_${f.key}" style="font-size:0.75rem;padding:4px;width:160px;background-color:rgba(0,0,0,0.2)">
                        <option value="">— ignorar —</option>
                        ${importHeaders.map(h => `
                            <option value="${esc(h)}"${h === selectedHeader ? ' selected' : ''}>${esc(h)}</option>
                        `).join('')}
                    </select>
                </div>`;
            }).join('');
        }

        function toggleColumnConfig() {
            toast('Em breve', 'A configuração personalizada de colunas será implementada na próxima versão.', 'info');
        }

        function updateImportRow(idx, header, val) {
            if (importRows[idx]) importRows[idx][header] = val.trim();
        }

        function getMapVal(key) { return document.getElementById('map_' + key)?.value || ''; }
        // Removed legacy runImport. Now using runImportFinal.

        function downloadTemplate() {
            const headers = 'SKU,PRODUTO,CATEGORIA,SALDO,MINIMO,UNIDADE,LOCALIZACAO,PRECO,FORNECEDOR';
            const example = 'EL001,Fusível 10A Automotivo,Componentes Elétricos,45,20,UN,Prateleira A1,"5,00",REFRICIRL';
            const csv = headers + '\n' + example + '\n';
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const bUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = bUrl;
            a.download = 'modelo_importacao_estoque.csv';
            a.click();
            URL.revokeObjectURL(bUrl);
            toast('Template Gerado', 'O download do modelo CSV foi iniciado.', 'success');
        }

