/* Estoque: importacao (fornecedor do XML/PDF, abertura, historico e log). Parte 4 de 7; carregado depois da anterior, no mesmo escopo global. */
        // ─── Import ───
        let extractedSup = { cnpj: '', name: '', logradouro: '', numero: '', bairro: '', cidade: '', uf: '', cep: '' };

        function extractSupplierFromXml(doc) {
            const emit = doc.querySelector('emit');
            if (!emit) return null;

            const data = {
                cnpj: (emit.querySelector('CNPJ')?.textContent || emit.querySelector('CPF')?.textContent || '').replace(/\D/g, ''),
                name: (emit.querySelector('xNome')?.textContent || emit.querySelector('xFant')?.textContent || '').trim(),
                logradouro: (emit.querySelector('enderEmit xLgr')?.textContent || '').trim(),
                numero: (emit.querySelector('enderEmit nro')?.textContent || 'S/N').trim(),
                bairro: (emit.querySelector('enderEmit xBairro')?.textContent || '').trim(),
                cidade: (emit.querySelector('enderEmit xMun')?.textContent || '').trim(),
                uf: (emit.querySelector('enderEmit UF')?.textContent || 'SP').trim(),
                cep: (emit.querySelector('enderEmit CEP')?.textContent || '').replace(/\D/g, '')
            };
            return data.cnpj || data.name ? data : null;
        }

        function extractSupplierFromPdf(lines) {
            // Regex for CNPJ (XX.XXX.XXX/XXXX-XX or digits)
            const cnpjRegex = /(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})|(\d{14})/;
            let foundCnpj = '';

            // Search in first 20 lines (header)
            for (let i = 0; i < Math.min(20, lines.length); i++) {
                const match = lines[i].match(cnpjRegex);
                if (match) {
                    foundCnpj = match[0].replace(/\D/g, '');
                    break;
                }
            }

            if (!foundCnpj) return null;

            // For PDF, we'll mostly rely on CNPJ and then use BrasilAPI enrichment
            return { cnpj: foundCnpj, name: 'FORNECEDOR EXTRAÍDO (PDF)', logradouro: '', numero: '', bairro: '', cidade: '', uf: 'SP', cep: '' };
        }

        async function updateSupPanel(data) {
            extractedSup = data || { cnpj: '', name: '', logradouro: '', numero: '', bairro: '', cidade: '', uf: '', cep: '' };
            if (!data) {
                document.getElementById('supDetectedPanel').style.display = 'none';
                return;
            }

            // NEW: BrasilAPI Enrichment if name is placeholder or missing
            if (extractedSup.cnpj && (!extractedSup.name || extractedSup.name === 'FORNECEDOR EXTRAÍDO (PDF)')) {
                toast('Enriquecendo...', 'Buscando dados do fornecedor via BrasilAPI', 'info');
                const enriched = await api.getCNPJ(extractedSup.cnpj);
                if (enriched) {
                    extractedSup.name = enriched.razao_social || enriched.nome_fantasia || extractedSup.name;
                    extractedSup.logradouro = enriched.logradouro || extractedSup.logradouro;
                    extractedSup.numero = enriched.numero || extractedSup.numero;
                    extractedSup.bairro = enriched.bairro || extractedSup.bairro;
                    extractedSup.cidade = enriched.municipio || extractedSup.cidade;
                    extractedSup.uf = enriched.uf || extractedSup.uf;
                    extractedSup.cep = enriched.cep || extractedSup.cep;
                }
            }

            document.getElementById('supDetectedPanel').style.display = '';
            document.getElementById('supExtName').textContent = data.name || 'Nome não identificado';
            document.getElementById('supExtCnpj').textContent = 'CNPJ: ' + (fmt.cnpj(data.cnpj) || 'Não identificado');
            document.getElementById('supExtAddr').textContent = `${data.logradouro || ''}, ${data.numero || ''} - ${data.cidade || ''}/${data.uf || ''}`;

            // Search in DB
            const existing = db.get('suppliers').find(s => s.cnpj.replace(/\D/g, '') === data.cnpj);
            const badge = document.getElementById('supStatusBadge');

            if (existing) {
                badge.textContent = 'CADASTRADO ✓';
                badge.className = 'badge badge-green';
                document.getElementById('importDefSupplier').value = existing.id;
                document.getElementById('chkAutoSup').checked = false;
            } else {
                badge.textContent = 'NOVO FORNECEDOR';
                badge.className = 'badge badge-blue';
                document.getElementById('importDefSupplier').value = '';
                document.getElementById('chkAutoSup').checked = true;
            }

            // Fill correction modal
            document.getElementById('sCorrName').value = data.name;
            document.getElementById('sCorrCnpj').value = data.cnpj;
            document.getElementById('sCorrCep').value = data.cep;
            document.getElementById('sCorrAddr').value = data.logradouro;
        }

        function confirmSupCorrection() {
            extractedSup.name = document.getElementById('sCorrName').value.trim();
            extractedSup.cnpj = document.getElementById('sCorrCnpj').value.replace(/\D/g, '');
            extractedSup.cep = document.getElementById('sCorrCep').value.replace(/\D/g, '');
            extractedSup.logradouro = document.getElementById('sCorrAddr').value.trim();
            updateSupPanel(extractedSup);
            closeModal('modalSupCorrection');
            toast('Sucesso', 'Dados do fornecedor atualizados para o fluxo local.', 'success');
        }

        function toggleAutoSup(val) {
            if (val) {
                document.getElementById('chkAutoSup').checked = false;
            }
        }

        async function handleImportClick() {
            const btn = document.getElementById('btnImportar');
            const spinner = document.getElementById('importSpinner');
            const icon = document.getElementById('importIcon');
            const text = document.getElementById('importText');

            btn.disabled = true;
            spinner.style.display = 'inline-block';
            icon.style.display = 'none';
            text.textContent = 'Carregando...';

            try {
                // Pequeno delay para exibir o feedback visual e aliviar a thread principal
                await new Promise(r => setTimeout(r, 300));

                openImport();
                logAudit('importacao_iniciada', 'Usuário clicou no botão para iniciar fluxo de importação');
            } catch (error) {
                toast('Erro', 'Não foi possível carregar o módulo de importação.', 'error');
                console.error(error);
            } finally {
                btn.disabled = false;
                spinner.style.display = 'none';
                icon.style.display = 'inline-block';
                text.textContent = 'Importar';
            }
        }

        function openImport() {
            resetImport();
            const sups = db.get('suppliers').filter(s => s.status === 'ativo');
            const supHtml = '<option value="">— Selecione —</option>' + sups.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
            document.getElementById('importDefSupplier').innerHTML = supHtml;
            document.getElementById('finalDefSupplier').innerHTML = supHtml;
            openModal('modalImport');
        }
        function resetImport() {
            importRows = [];
            importHeaders = [];
            importPreviewData = [];
            htmlTables = [];
            showStep(1);
            switchImportTab('tab-import-main', document.querySelector('#importTabs .modal-tab:first-child'));
            document.getElementById('importProgress').style.display = 'none';
            document.getElementById('progressBar').style.width = '0%';
            document.getElementById('progressPercent').textContent = '0%';
            document.getElementById('tableSelectorArea').style.display = 'none';
            if (document.getElementById('supDetectedPanel')) document.getElementById('supDetectedPanel').style.display = 'none';
            extractedSup = { cnpj: '', name: '', logradouro: '', numero: '', bairro: '', cidade: '', uf: '', cep: '' };
            document.getElementById('importBtn').style.display = 'none';
            document.getElementById('importFile').value = '';
        }

        function switchImportTab(tabId, el) {
            // UI Update
            const container = el.parentElement;
            container.querySelectorAll('.modal-tab').forEach(t => t.classList.remove('active'));
            el.classList.add('active');

            // Logic
            document.getElementById('tab-import-main').style.display = tabId === 'tab-import-main' ? '' : 'none';
            document.getElementById('tab-import-history').style.display = tabId === 'tab-import-history' ? '' : 'none';

            if (tabId === 'tab-import-history') {
                renderImportHistory();
            }
        }

        function renderImportHistory() {
            const history = db.get('import_history') || [];
            const tbody = document.getElementById('importHistoryBody');

            if (!history.length) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:40px;color:var(--text-secondary)">Nenhum histórico de importação encontrado.</td></tr>';
                return;
            }

            tbody.innerHTML = history.sort((a, b) => new Date(b.date) - new Date(a.date)).map(h => `
                    <tr>
                        <td>${fmt.date(h.date)} <br> <small style="color:var(--text-secondary)">${new Date(h.date).toLocaleTimeString()}</small></td>
                        <td style="font-weight:600">${esc(h.filename)}</td>
                        <td>
                            <div style="font-size:.7rem">
                                Total: ${h.counts.all} | Sucesso: ${h.counts.novo + h.counts.atualizar} <br>
                                Erros: <span style="color:${h.counts.erro > 0 ? '#DA3633' : 'inherit'}">${h.counts.erro}</span>
                            </div>
                        </td>
                        <td><span class="status-pill status-${h.status === 'erro' ? 'erro' : 'novo'}">${h.status.toUpperCase()}</span></td>
                        <td>
                            <button class="btn btn-ghost btn-sm" data-on-click="downloadImportLog(${h.id})" title="Baixar Log de Erros" ${!h.errorLog || !h.errorLog.length ? 'disabled' : ''}>📄</button>
                        </td>
                    </tr>
                `).join('');
        }

        function downloadImportLog(id) {
            const history = db.get('import_history') || [];
            const h = history.find(x => x.id === id);
            if (!h || !h.errorLog) return;

            const csvContent = "data:text/csv;charset=utf-8,Registro,Erro\n" + h.errorLog.map(e => `"${e.sku || 'N/A'}","${e.error}"`).join("\n");
            const encodedUri = encodeURI(csvContent);
            const link = document.createElement("a");
            link.setAttribute("href", encodedUri);
            link.setAttribute("download", `log_erro_import_${h.filename}_${id}.csv`);
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }

