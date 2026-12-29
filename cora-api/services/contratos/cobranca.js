/**
 * Contratos, fase 5a: contrato ativo → cobrança automática (Asaas por padrão; Cora continua disponível).
 *
 * Formas (contratos.cobranca_forma):
 *   escolha           — cada cobrança abre a página do Asaas e o cliente escolhe Boleto, Pix ou Cartão (padrão)
 *   boleto_pix        — boleto com QR Code Pix
 *   cartao_recorrente — assinatura no Asaas: o cliente cadastra o cartão na 1ª cobrança e as próximas são debitadas sozinhas
 *
 * Recorrência (cobrancas_recorrentes): o valor, a forma e os dados do cliente são lidos do CONTRATO a cada emissão,
 * então reajuste e aditivo (fase 4) valem sozinhos. Contrato cancelado ou vencido sem renovação para de cobrar.
 * Cartão recorrente: a assinatura do Asaas recebe o valor novo quando uma alteração é aplicada (sincronizarValor).
 */
const Esteira = require('./esteira');
const Valor = require('./valor');
const Gateways = require('../pagamentos/gateways');
const Config = require('../../config');

const FORMAS = {
    escolha: { rotulo: 'Cliente escolhe: boleto, Pix ou cartão', billing: 'UNDEFINED' },
    boleto_pix: { rotulo: 'Boleto com Pix', billing: 'BOLETO' },
    cartao_recorrente: { rotulo: 'Cartão de crédito recorrente (automático)', billing: 'CREDIT_CARD', assinatura: true },
};
const GATEWAYS = { asaas: 'Asaas', cora: 'Cora (boleto)' };
const digitos = (v) => String(v || '').replace(/\D/g, '');
const iso = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const arred = (n) => Math.round((Number(n) || 0) * 100) / 100;

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}
let manager = null;
const gerente = () => manager || (manager = new (require('../pagamentos/CobrancaManager'))());
function _usarManager(m) { manager = m; }

function somaDias(dataIso, dias) { const x = new Date(`${dataIso}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + dias); return x.toISOString().slice(0, 10); }

/** 1º vencimento: no dia escolhido, a partir do início do contrato e com pelo menos 3 dias de prazo. */
function primeiroVencimento(contrato, dia, hoje) {
    let base = iso(contrato.data_inicio) || hoje;
    const minimo = somaDias(hoje, 3);
    if (base < minimo) base = minimo;
    const d = Number(dia);
    if (!(d >= 1 && d <= 28)) return base;
    let [a, m] = base.split('-').map(Number);
    let alvo = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (alvo < base) { m += 1; if (m > 12) { m = 1; a += 1; } alvo = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }
    return alvo;
}

async function clienteParaCobranca(db, clienteId) {
    const c = await db.dbGet('SELECT * FROM clientes WHERE id = ?', [clienteId]);
    if (!c) throw erro('SEM_CLIENTE', 'Contrato sem cliente.', 422);
    const doc = digitos(c.cnpj_cpf || c.cnpj);
    return {
        name: c.nome, email: c.email || null, phoneNumber: c.celular || c.telefone || null,
        document: { identity: doc, type: doc.length === 14 ? 'CNPJ' : 'CPF' },
        address: { street: c.endereco || null, number: null, district: null, city: c.cidade || null, state: c.estado || null, zip_code: digitos(c.cep) || null },
        asaasId: c.asaas_customer_id || null, externalReference: c.id,
    };
}

function multaJuros() {
    return { multa: Config.numeroOuNaN('COBRANCA_MULTA_PCT'), juros: Config.numeroOuNaN('COBRANCA_JUROS_MES_PCT') };
}

/** Usado pela recorrência (CobrancaManager.executarRecorrencias): dados atuais do contrato, ou {parar} se não deve mais cobrar. */
async function dadosDaRecorrencia(db, rec, vencimento) {
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [rec.contract_id]);
    if (!c) return null; // recorrência antiga sem contrato do ERP: segue como antes
    if (c.status !== 'Ativo') return { parar: `contrato ${c.status}` };
    if (c.data_fim && iso(c.data_fim) < vencimento && !Number(c.renovacao_automatica)) return { parar: 'vencimento depois do fim do contrato' };
    if (c.cobranca_forma === 'cartao_recorrente') return { parar: 'cobrado por assinatura no cartão' };
    const valor = arred(Valor.porCobranca(c.valor_mensal, c.frequencia_cobranca));
    if (!(valor > 0)) return { parar: 'contrato sem valor' };
    return {
        valor, billingType: (FORMAS[c.cobranca_forma] || FORMAS.escolha).billing,
        services: [{ name: `Contrato ${c.id}${c.titulo ? ` — ${c.titulo}` : ''}`, amount: Math.round(valor * 100) }],
        descricao: `Contrato ${c.id}${c.titulo ? ` — ${c.titulo}` : ''} (${Valor.periodoTexto(c.frequencia_cobranca)})`.slice(0, 500),
        customer: await clienteParaCobranca(db, c.cliente_id), multaJuros: multaJuros(),
    };
}

async function contratoDoTenant(db, tenant, id) {
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [id, tenant, tenant]);
    if (!c) throw erro('CONTRATO_NAO_ENCONTRADO', 'Contrato não encontrado.', 404);
    return c;
}

/** Tela: como o contrato é cobrado, próximas e últimas cobranças. */
async function situacao(db, tenant, contratoId) {
    const c = await contratoDoTenant(db, tenant, contratoId);
    const rec = await db.dbGet('SELECT * FROM cobrancas_recorrentes WHERE contract_id = ? ORDER BY active DESC, id DESC LIMIT 1', [contratoId]);
    const cobrancas = await db.dbAll(`SELECT id, valor, data_vencimento, data_pagamento, status, gateway_provider, forma_pagamento, metodo_pagamento, parcelas, link_pagamento, pdf_url, linha_digitavel
        FROM cobrancas WHERE contract_id = ? ORDER BY data_vencimento DESC LIMIT 24`, [contratoId]);
    return {
        contrato: { id: c.id, status: c.status, valor: arred(c.valor_mensal), frequencia: c.frequencia_cobranca, periodo_texto: Valor.periodoTexto(c.frequencia_cobranca), data_inicio: iso(c.data_inicio), data_fim: iso(c.data_fim) },
        config: {
            gateway: c.cobranca_gateway || null, forma: c.cobranca_forma || 'escolha', dia: c.cobranca_dia || null, status: c.cobranca_status || 'inativa',
            assinatura_id: c.cobranca_assinatura_id || null, ativada_em: c.cobranca_ativada_em || null,
        },
        recorrencia: rec ? { ativa: !!Number(rec.active), proximo_vencimento: iso(rec.next_due_date), ultima_emissao: iso(rec.last_emission_date), gateway: rec.gateway_provider } : null,
        valor_por_cobranca: arred(Valor.porCobranca(c.valor_mensal, c.frequencia_cobranca)),
        formas: Object.entries(FORMAS).map(([id, f]) => ({ id, rotulo: f.rotulo })),
        gateways: Object.entries(GATEWAYS).map(([id, rotulo]) => ({ id, rotulo })),
        gateway_padrao: await Gateways.padraoContratos(db),
        cobrancas: cobrancas.map((x) => ({ ...x, data_vencimento: iso(x.data_vencimento), valor: Number(x.valor) })),
    };
}

/**
 * Liga (ou religa com nova configuração) a cobrança automática do contrato.
 * dados: { gateway: 'asaas'|'cora', forma: 'escolha'|'boleto_pix'|'cartao_recorrente', dia: 1..28 }
 */
async function ativar(db, tenant, contratoId, dados = {}, usuario = {}, { agora = new Date() } = {}) {
    const c = await contratoDoTenant(db, tenant, contratoId);
    if (c.status !== 'Ativo') throw erro('CONTRATO_NAO_ATIVO', 'Só contrato ativo é cobrado.', 409);
    const gateway = String(dados.gateway || c.cobranca_gateway || await Gateways.padraoContratos(db)).toLowerCase();
    if (!GATEWAYS[gateway]) throw erro('GATEWAY_INVALIDO', 'Banco de cobrança inválido.');
    const forma = String(dados.forma || c.cobranca_forma || Config.texto('CONTRATOS_COBRANCA_FORMA'));
    if (!FORMAS[forma]) throw erro('FORMA_INVALIDA', 'Forma de pagamento inválida.');
    if (gateway === 'cora' && forma !== 'boleto_pix') throw erro('FORMA_INVALIDA', 'Pelo Cora só sai boleto. Para Pix, cartão ou deixar o cliente escolher, use o Asaas.', 422);
    const dia = dados.dia !== undefined && dados.dia !== null && dados.dia !== '' ? Number(dados.dia) : (c.cobranca_dia || null);
    if (dia != null && !(dia >= 1 && dia <= 28)) throw erro('DIA_INVALIDO', 'Dia de vencimento entre 1 e 28.');
    const valor = arred(Valor.porCobranca(c.valor_mensal, c.frequencia_cobranca));
    if (!(valor > 0)) throw erro('SEM_VALOR', 'O contrato não tem valor para cobrar.', 422);
    const customer = await clienteParaCobranca(db, c.cliente_id);
    if (gateway === 'asaas' && ![11, 14].includes(customer.document.identity.length)) throw erro('SEM_DOCUMENTO', 'Cadastre o CPF/CNPJ do cliente antes de ativar a cobrança pelo Asaas.', 422);
    const hoje = Esteira.hojeSP(agora);
    const rec = await db.dbGet('SELECT * FROM cobrancas_recorrentes WHERE contract_id = ? ORDER BY id DESC LIMIT 1', [contratoId]);
    // se já estava cobrando, continua do próximo vencimento; senão, calcula o primeiro
    const vencimento = rec && Number(rec.active) && iso(rec.next_due_date) >= hoje && dia == null ? iso(rec.next_due_date) : primeiroVencimento(c, dia, hoje);
    const gw = await Gateways.obter(gateway);
    let nota;

    // sai da forma anterior
    if (c.cobranca_assinatura_id && forma !== 'cartao_recorrente') {
        try { await (await Gateways.obter('asaas')).cancelSubscription(c.cobranca_assinatura_id); } catch (e) { console.warn('[contratos] cancelar assinatura no Asaas:', e.message); }
    }

    let assinaturaId = forma === 'cartao_recorrente' ? c.cobranca_assinatura_id : null;
    if (c.frequencia_cobranca === 'unique') {
        if (rec) await db.dbRun('UPDATE cobrancas_recorrentes SET active = 0 WHERE contract_id = ?', [contratoId]);
        const r = await gerente().emitirCobranca(gw, {
            contractId: c.id, clientId: c.cliente_id, value: valor, dueDate: vencimento,
            services: [{ name: `Contrato ${c.id}`, amount: Math.round(valor * 100) }], customerPayload: customer,
            billingType: FORMAS[forma].billing, installments: dados.parcelas, description: `Contrato ${c.id}${c.titulo ? ` — ${c.titulo}` : ''}`,
            fineSettings: multaJuros(), userId: usuario.id || 'sistema',
        });
        nota = `Cobrança única emitida (${r.duplicate ? 'já existia' : 'nova'}), vencimento ${vencimento.split('-').reverse().join('/')}.`;
    } else if (forma === 'cartao_recorrente') {
        if (gateway !== 'asaas') throw erro('FORMA_INVALIDA', 'Cartão recorrente só pelo Asaas.', 422);
        if (rec) await db.dbRun('UPDATE cobrancas_recorrentes SET active = 0 WHERE contract_id = ?', [contratoId]);
        if (!assinaturaId) {
            const s = await gw.createSubscription({
                customer, value: valor, nextDueDate: vencimento, frequency: c.frequencia_cobranca || 'monthly',
                description: `Contrato ${c.id}${c.titulo ? ` — ${c.titulo}` : ''}`, externalReference: c.id,
                endDate: !Number(c.renovacao_automatica) && c.data_fim ? iso(c.data_fim) : null,
            });
            assinaturaId = s.subscriptionId;
            if (s.customerId) await db.dbRun('UPDATE clientes SET asaas_customer_id = ? WHERE id = ? AND asaas_customer_id IS NULL', [s.customerId, c.cliente_id]);
            // a 1ª cobrança da assinatura: o cliente cadastra o cartão nela (o webhook PAYMENT_CREATED também registra)
            try {
                const p = await gw.primeiraCobrancaDaAssinatura(assinaturaId);
                if (p) await require('../pagamentos/asaasWebhook').registrarCobrancaDaAssinatura(db, { payment: { ...p, subscription: assinaturaId, externalReference: c.id, value: p.value || valor, dueDate: p.dueDate || vencimento } }, { avisarCliente: true });
            } catch (e) { console.warn('[contratos] 1ª cobrança da assinatura:', e.message); }
        } else {
            await gw.updateSubscription(assinaturaId, { value: valor });
        }
        nota = `Cartão recorrente no Asaas a partir de ${vencimento.split('-').reverse().join('/')}: o cliente cadastra o cartão na 1ª cobrança.`;
    } else {
        if (rec) {
            await db.dbRun(`UPDATE cobrancas_recorrentes SET gateway_provider = ?, valor = ?, frequency = ?, next_due_date = ?, active = 1, client_id = ? WHERE id = ?`,
                [gateway, valor, c.frequencia_cobranca || 'monthly', vencimento, c.cliente_id, rec.id]);
            await db.dbRun('UPDATE cobrancas_recorrentes SET active = 0 WHERE contract_id = ? AND id <> ?', [contratoId, rec.id]);
        } else {
            await db.dbRun(`INSERT INTO cobrancas_recorrentes (contract_id, client_id, gateway_provider, valor, frequency, next_due_date, active, customer_payload, services)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`, [contratoId, c.cliente_id, gateway, valor, c.frequencia_cobranca || 'monthly', vencimento, JSON.stringify({}), JSON.stringify([])]);
        }
        const antecedencia = Config.numeroOuNaN('CONTRATOS_COBRANCA_ANTECEDENCIA_DIAS');
        nota = `${FORMAS[forma].rotulo} pelo ${GATEWAYS[gateway]}; 1º vencimento ${vencimento.split('-').reverse().join('/')} (a cobrança sai ${antecedencia} dias antes).`;
    }

    await db.dbRun(`UPDATE contratos SET cobranca_gateway = ?, cobranca_forma = ?, cobranca_dia = ?, cobranca_status = 'ativa', cobranca_assinatura_id = ?,
        cobranca_ativada_em = COALESCE(cobranca_ativada_em, ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [gateway, forma, dia, assinaturaId, agora, contratoId]);
    await Esteira.registrarEvento(db, tenant, contratoId, 'cobranca_ativada', { usuario, nota });
    return situacao(db, tenant, contratoId);
}

async function pausar(db, tenant, contratoId, usuario = {}, motivo = '') {
    const c = await contratoDoTenant(db, tenant, contratoId);
    await db.dbRun('UPDATE cobrancas_recorrentes SET active = 0 WHERE contract_id = ?', [contratoId]);
    if (c.cobranca_assinatura_id) {
        try { await (await Gateways.obter('asaas')).cancelSubscription(c.cobranca_assinatura_id); } catch (e) { console.warn('[contratos] cancelar assinatura no Asaas:', e.message); }
    }
    await db.dbRun(`UPDATE contratos SET cobranca_status = 'pausada', cobranca_assinatura_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [contratoId]);
    await Esteira.registrarEvento(db, tenant, contratoId, 'cobranca_pausada', { usuario, nota: String(motivo || '').trim() || 'Cobrança automática pausada. Cobranças já emitidas continuam valendo.' });
    return situacao(db, tenant, contratoId);
}

/** Contrato acabou de ficar ativo (assinatura ou papel): liga a cobrança no padrão da empresa. Não derruba a ativação se falhar. */
async function aoAtivarContrato(db, tenant, contratoId, usuario = {}) {
    if (String(Config.texto('CONTRATOS_COBRANCA_AUTO')).toLowerCase() === 'false') return { resultado: 'desligado' };
    try {
        const c = await contratoDoTenant(db, tenant, contratoId);
        if (c.cobranca_status === 'ativa') return { resultado: 'ja_ativa' };
        await ativar(db, tenant, contratoId, {}, usuario);
        return { resultado: 'ativada' };
    } catch (e) {
        await Esteira.registrarEvento(db, tenant, contratoId, 'cobranca_pendente', { usuario, nota: `Cobrança automática não foi ligada: ${e.message} Ajuste e clique em "Ativar cobrança".` }).catch(() => {});
        return { resultado: 'falhou', erro: e.message };
    }
}

/** Depois de reajuste/aditivo/renovação aplicados: a assinatura no cartão recebe o valor novo (boleto/Pix já lê do contrato). */
async function sincronizarValor(db, contratoId) {
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [contratoId]);
    if (!c || c.cobranca_status !== 'ativa') return { resultado: 'sem_cobranca' };
    const valor = arred(Valor.porCobranca(c.valor_mensal, c.frequencia_cobranca));
    await db.dbRun('UPDATE cobrancas_recorrentes SET valor = ? WHERE contract_id = ? AND active = 1', [valor, contratoId]);
    if (c.cobranca_assinatura_id) {
        const gw = await Gateways.obter('asaas');
        await gw.updateSubscription(c.cobranca_assinatura_id, { value: valor, endDate: !Number(c.renovacao_automatica) && c.data_fim ? iso(c.data_fim) : null });
        return { resultado: 'assinatura_atualizada', valor };
    }
    return { resultado: 'recorrencia_atualizada', valor };
}

module.exports = { FORMAS, GATEWAYS, primeiroVencimento, clienteParaCobranca, dadosDaRecorrencia, situacao, ativar, pausar, aoAtivarContrato, sincronizarValor, _usarManager };
