/* Clientes: consulta de CNPJ/CPF para preencher o cadastro e a inicializacao da tela. Parte 3 de 3; precisa ser a ultima (a ultima linha inicia a tela). */
        /* ─── Consulta de CNPJ / CPF para preencher o cadastro ───
           CNPJ: BrasilAPI (dados publicos da Receita). CPF: CPFHub.io, so com a
           autorizacao do titular marcada (LGPD). As duas passam pelo servidor
           (/api/consulta), que guarda a chave do CPFHub e o cache. */
        let docUltimoConsultado = '';
        let docConsultando = false;

        function docStatus(msg, tipo) {
            const el = document.getElementById('docStatus');
            if (!el) return;
            el.textContent = msg || '';
            el.className = 'doc-status' + (tipo ? ' ' + tipo : '');
        }

        // Mostra/esconde o que so vale para pessoa fisica (CPF).
        function atualizarTipoDoc(valor) {
            const n = String(valor || '').replace(/\D/g, '').length;
            const pf = n > 0 && n <= 11;
            const consentWrap = document.getElementById('docConsentWrap');
            if (consentWrap) consentWrap.hidden = !pf;
            document.querySelectorAll('.pf-only').forEach(el => { el.hidden = !pf; });
            const sit = document.getElementById('fSituacao');
            if (sit) sit.placeholder = pf ? 'Não se aplica a CPF' : 'Consultado via CNPJ';
            if (!n) docStatus('');
        }

        function destacar(ids) {
            ids.forEach(id => {
                const el = document.getElementById(id); if (!el) return;
                el.classList.add('field-highlight');
                setTimeout(() => el.classList.remove('field-highlight'), 2000);
            });
        }
        // Guarda o que a ultima consulta preencheu. Se o usuario trocar o documento,
        // limpa esses campos (desde que ele nao os tenha editado) antes de preencher de novo.
        let docAutoPreenchido = {};
        function limparAutoPreenchido() {
            Object.entries(docAutoPreenchido).forEach(([id, valor]) => {
                const el = document.getElementById(id);
                if (el && el.value === valor) el.value = id === 'fUf' ? 'SP' : '';
            });
            docAutoPreenchido = {};
        }
        function preencher(id, valor, soSeVazio) {
            const el = document.getElementById(id);
            if (!el || valor === undefined || valor === null || valor === '') return false;
            if (soSeVazio && el.value.trim()) return false;
            el.value = valor;
            docAutoPreenchido[id] = el.value;
            return true;
        }

        const MSG_ERRO_DOC = {
            NAO_ENCONTRADO: ['info', 'Não encontrado na base consultada. Preencha manualmente.'],
            LIMITE: ['erro', 'Limite de consultas atingido. Tente de novo em instantes ou preencha manualmente.'],
            NAO_CONFIGURADO: ['info', 'Consulta de CPF ainda não configurada no servidor. Preencha manualmente.'],
            CHAVE_INVALIDA: ['erro', 'O serviço de consulta recusou a chave do servidor. Avise o administrador.'],
            TEMPO_ESGOTADO: ['erro', 'O serviço de consulta demorou demais. Tente de novo.'],
            FALHA_REDE: ['erro', 'Sem conexão com o serviço de consulta. Tente de novo.'],
            SERVICO_INDISPONIVEL: ['erro', 'O serviço de consulta está fora do ar. Preencha manualmente.'],
        };

        async function consultarDocumento(forcar) {
            const input = document.getElementById('fCnpj');
            if (!input || docConsultando) return;
            const val = input.value.replace(/\D/g, '');
            const ehCpf = val.length === 11, ehCnpj = val.length === 14;
            if (!ehCpf && !ehCnpj) {
                if (forcar && val.length) docStatus('Digite 11 números (CPF) ou 14 (CNPJ).', 'info');
                return;
            }
            if (ehCpf ? !api.cpfValido(val) : !api.cnpjValido(val)) {
                docStatus((ehCpf ? 'CPF' : 'CNPJ') + ' inválido. Confira os números.', 'erro');
                return;
            }
            if (val === docUltimoConsultado) return;

            const existente = db.get('clients').find(c => String(c.cnpj || '').replace(/\D/g, '') === val && c.id !== editingId);
            if (existente) {
                docStatus('Já cadastrado: ' + (existente.fantasia || existente.razaoSocial), 'erro');
                toast((ehCpf ? 'CPF' : 'CNPJ') + ' já cadastrado', `O cliente "${existente.fantasia || existente.razaoSocial}" já usa este número.`, 'warning');
                return;
            }
            if (ehCpf && !document.getElementById('fDocConsent').checked) {
                docStatus('Para buscar o nome pelo CPF, marque a autorização do titular abaixo.', 'info');
                return;
            }

            docConsultando = true;
            input.parentElement.classList.add('api-loading');
            docStatus('Consultando ' + (ehCpf ? 'CPF' : 'CNPJ') + '…', 'info');
            const r = await api.consultar(ehCpf ? 'cpf' : 'cnpj', val, { consentimento: ehCpf });
            input.parentElement.classList.remove('api-loading');
            docConsultando = false;
            // O usuario mudou o numero enquanto consultava? Ignora esta resposta.
            if (input.value.replace(/\D/g, '') !== val) return;

            if (!r.ok) {
                const [tipo, msg] = MSG_ERRO_DOC[r.code] || ['erro', r.error || 'Não foi possível consultar.'];
                docStatus(msg, tipo);
                if (r.code === 'NAO_ENCONTRADO') docUltimoConsultado = val;
                return;
            }
            docUltimoConsultado = val;
            limparAutoPreenchido();
            const d = r.data;
            if (ehCpf) {
                preencher('fRazao', d.nome);
                preencher('fContato', d.nome, true);
                preencher('fNascimento', d.nascimento);
                preencher('fGenero', d.genero);
                destacar(['fRazao', 'fNascimento', 'fGenero']);
                docStatus('Nome encontrado. Confira antes de salvar.', 'ok');
                logAudit('api_lookup', 'Consulta CPF ' + val.slice(3, 6) + '.***');
            } else {
                preencher('fRazao', d.razaoSocial);
                preencher('fFantasia', d.fantasia);
                preencher('fEmail', d.email, true);
                preencher('fTelefone', d.telefone, true);
                preencher('fSituacao', d.situacao);
                preencher('fCep', d.cep);
                preencher('fLogradouro', d.logradouro);
                preencher('fNumero', d.numero);
                preencher('fCompl', d.complemento);
                preencher('fBairro', d.bairro);
                preencher('fCidade', d.cidade);
                preencher('fUf', d.uf);
                destacar(['fRazao', 'fFantasia', 'fLogradouro', 'fCidade']);
                logAudit('api_lookup', `Consulta CNPJ: ${val} (${d.razaoSocial})`);
                if (d.situacao && d.situacao !== 'ATIVA') {
                    docStatus('Empresa encontrada, mas a situação na Receita é ' + d.situacao + '.', 'erro');
                    toast('Atenção: situação ' + d.situacao, 'Esta empresa não está ATIVA na Receita Federal.', 'warning');
                } else {
                    docStatus('Empresa encontrada na Receita Federal. Endereço preenchido na aba Endereço.', 'ok');
                }
            }
        }

        /* ─── BrasilAPI Listeners ─── */
        function initApiLookups() {
            const cnpjInput = document.getElementById('fCnpj');
            const cepInput = document.getElementById('fCep');

            if (cnpjInput) {
                // Mascara enquanto digita + consulta 600 ms depois de parar, ou ao sair do campo.
                cnpjInput.addEventListener('input', () => {
                    const pos = cnpjInput.selectionStart, antes = cnpjInput.value.length;
                    cnpjInput.value = api.mascararDoc(cnpjInput.value);
                    try { const d = cnpjInput.value.length - antes; cnpjInput.setSelectionRange(pos + d, pos + d); } catch (e) { /* campo sem cursor */ }
                    atualizarTipoDoc(cnpjInput.value);
                });
                cnpjInput.addEventListener('input', debounce(() => consultarDocumento(false), 600));
                cnpjInput.addEventListener('blur', () => consultarDocumento(true));
                const consent = document.getElementById('fDocConsent');
                if (consent) consent.addEventListener('change', () => { if (consent.checked) consultarDocumento(true); });
            }

            if (cepInput) {
                // Sanitization on blur
                cepInput.addEventListener('blur', (e) => {
                    e.target.value = e.target.value.replace(/\D/g, '').substring(0, 8);
                });

                cepInput.addEventListener('input', debounce(async (e) => {
                    const val = e.target.value.replace(/\D/g, '');
                    if (val.length === 8) {
                        cepInput.parentElement.classList.add('api-loading');
                        const data = await api.getCEP(val);
                        cepInput.parentElement.classList.remove('api-loading');

                        if (data) {
                            const fallback = "";
                            document.getElementById('fCep').value = fmt.cep(val);
                            document.getElementById('fLogradouro').value = data.street || fallback;
                            document.getElementById('fBairro').value = data.neighborhood || fallback;
                            document.getElementById('fCidade').value = data.city || fallback;
                            document.getElementById('fUf').value = data.state || 'SP';

                            toast('Endereço encontrado', '', 'success');
                            logAudit('api_lookup', `Consulta CEP: ${val} (${data.city})`);
                            ['fLogradouro', 'fBairro', 'fCidade', 'fUf'].forEach(id => {
                                document.getElementById(id).classList.add('field-highlight');
                                setTimeout(() => document.getElementById(id).classList.remove('field-highlight'), 2000);
                            });
                        } else {
                            toast('CEP não encontrado', 'Verifique o número ou preencha manualmente.', 'info');
                        }
                    }
                }, 500));
            }
        }

        initSidebar(); loadKpis(); renderTable(); initApiLookups();
    
