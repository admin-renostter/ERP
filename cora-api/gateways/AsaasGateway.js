/**
 * AsaasGateway — cobranças pelo Asaas (API v3).
 *
 *   Produção: https://api.asaas.com/v3      Sandbox: https://api-sandbox.asaas.com/v3
 *   Autenticação: cabeçalho `access_token` com a chave de API (cadastrada em Admin > Bancos, guardada criptografada).
 *
 * Formas (payload.billing_type):
 *   UNDEFINED   — página do Asaas onde o cliente escolhe Boleto, Pix ou Cartão (padrão do ERP)
 *   BOLETO      — boleto com QR Code Pix
 *   PIX         — só Pix
 *   CREDIT_CARD — cartão; com payload.installments > 1 vira parcelado (installmentCount + totalValue)
 * Assinatura (cartão recorrente): createSubscription/updateSubscription/cancelSubscription.
 *
 * O ERP nunca recebe nem guarda dados de cartão: o cliente digita na página do Asaas (invoiceUrl).
 * Sem chave fora de produção, responde em modo simulado (mock) para desenvolvimento.
 */
const crypto = require('crypto');
const PaymentGatewayInterface = require('./PaymentGatewayInterface');
const Config = require('../config');

const URLS = { production: 'https://api.asaas.com/v3', sandbox: 'https://api-sandbox.asaas.com/v3' };
const CICLOS = { monthly: 'MONTHLY', bimonthly: 'BIMONTHLY', quarterly: 'QUARTERLY', semiannual: 'SEMIANNUALLY', annual: 'YEARLY' };
const FORMAS = ['UNDEFINED', 'BOLETO', 'PIX', 'CREDIT_CARD'];
const digitos = (v) => String(v || '').replace(/\D/g, '');

class AsaasError extends Error {
    constructor(status, erros, caminho) {
        const msg = (erros && erros.length ? erros.map((e) => e.description || e.code).join(' ') : `Asaas respondeu ${status}`);
        super(msg);
        this.status = status >= 400 && status < 500 ? 422 : 502;
        this.code = 'ASAAS_' + (status === 401 ? 'CHAVE_INVALIDA' : status >= 500 ? 'INDISPONIVEL' : 'RECUSOU');
        this.httpStatus = status;
        this.errors = erros || [];
        this.caminho = caminho;
    }
}

class AsaasGateway extends PaymentGatewayInterface {
    constructor(config = {}) {
        super(config);
        this.providerName = 'asaas';
        const amb = String(config.ambiente || config.env || 'sandbox').toLowerCase();
        this.ambiente = ['production', 'producao', 'produção', 'prod'].includes(amb) ? 'production' : 'sandbox';
        this.baseUrl = config.baseUrl || URLS[this.ambiente];
        this.apiKey = config.apiKey || null;
        this._fetch = config.fetch || ((...a) => fetch(...a));
        this._forceMock = !!config.forceMock || (!this.apiKey && !Config.emProducao());
        this.timeoutMs = Number(config.timeoutMs) || 20000;
    }

    get isMock() { return this._forceMock; }

    async _request(metodo, caminho, corpo = null) {
        if (this._forceMock) return this._mock(metodo, caminho, corpo);
        if (!this.apiKey) throw Object.assign(new Error('Chave do Asaas não configurada (Admin > Bancos).'), { status: 503, code: 'ASAAS_SEM_CHAVE' });
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
        let r;
        try {
            r = await this._fetch(this.baseUrl + caminho, {
                method: metodo,
                headers: { access_token: this.apiKey, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'renostter-erp/1.0' },
                body: corpo && metodo !== 'GET' ? JSON.stringify(corpo) : undefined,
                signal: ctrl.signal,
            });
        } catch (e) {
            throw Object.assign(new Error('Asaas não respondeu: ' + (e.name === 'AbortError' ? 'tempo esgotado' : e.message)), { status: 502, code: 'ASAAS_INDISPONIVEL' });
        } finally { clearTimeout(t); }
        const texto = await r.text();
        let json = null;
        try { json = texto ? JSON.parse(texto) : {}; } catch (_) { json = { bruto: texto.slice(0, 300) }; }
        if (!r.ok) throw new AsaasError(r.status, json && json.errors, caminho);
        return json;
    }

    async authenticate() {
        const conta = await this._request('GET', '/myAccount');
        return { access_token: `asaas:${this.ambiente}`, conta: conta && (conta.name || conta.email || 'ok') };
    }

    /* ---------- clientes ---------- */

    /** Acha o cliente pelo CPF/CNPJ (ou cria). Devolve o id do Asaas (cus_...). */
    async garantirCliente(customer = {}) {
        if (customer.asaasId) return customer.asaasId;
        const doc = digitos(customer.document && (customer.document.identity || customer.document) || customer.cpfCnpj);
        if (![11, 14].includes(doc.length)) throw Object.assign(new Error('CPF/CNPJ do cliente inválido para emitir pelo Asaas.'), { status: 422, code: 'ASAAS_DOCUMENTO' });
        const achados = await this._request('GET', `/customers?cpfCnpj=${doc}&limit=1`);
        const existente = achados && Array.isArray(achados.data) && achados.data.find((c) => !c.deleted);
        if (existente) return existente.id;
        const end = customer.address || {};
        const novo = await this._request('POST', '/customers', {
            name: customer.name || 'Cliente', cpfCnpj: doc,
            email: customer.email || undefined,
            mobilePhone: digitos(customer.phoneNumber || customer.phone) || undefined,
            postalCode: digitos(end.zip_code || end.cep) || undefined,
            address: end.street || undefined, addressNumber: end.number || undefined, province: end.district || undefined,
            externalReference: customer.externalReference || undefined,
            // avisos do próprio Asaas desligados: o ERP já manda o e-mail de cobrança (decisão: extras depois)
            notificationDisabled: customer.notificationDisabled !== false,
        });
        return novo.id;
    }

    /* ---------- cobranças ---------- */

    _termos(payload) {
        const t = payload.payment_terms || {};
        const out = {};
        if (t.fine && t.fine.value) out.fine = { value: Number(t.fine.value), type: 'PERCENTAGE' };
        if (t.interest && t.interest.value) out.interest = { value: Number(t.interest.value) };
        if (t.discount && t.discount.value) {
            out.discount = { value: Number(t.discount.value) / 100, type: 'FIXED', dueDateLimitDays: 0 };
        }
        return out;
    }

    async createInvoice(payload) {
        const forma = FORMAS.includes(String(payload.billing_type || '').toUpperCase()) ? String(payload.billing_type).toUpperCase() : 'UNDEFINED';
        const customer = await this.garantirCliente(payload.customer || {});
        const total = (payload.services || []).reduce((s, x) => s + Number(x.amount || 0), 0) / 100;
        if (!(total > 0)) throw Object.assign(new Error('Valor da cobrança inválido.'), { status: 422, code: 'VALOR_INVALIDO' });
        const parcelas = Math.max(1, Math.min(Number(payload.installments) || 1, 21));
        const due = (payload.payment_terms && payload.payment_terms.due_date) || new Date().toISOString().slice(0, 10);
        const corpo = {
            customer, billingType: forma, dueDate: due,
            description: String(payload.description || (payload.services || []).map((s) => s.name).join(', ') || 'Serviços Renostter').slice(0, 500),
            externalReference: payload.code || undefined,
            ...this._termos(payload),
        };
        if (parcelas > 1) { corpo.installmentCount = parcelas; corpo.totalValue = total; corpo.billingType = forma === 'UNDEFINED' ? 'CREDIT_CARD' : forma; }
        else corpo.value = total;
        const p = await this._request('POST', '/payments', corpo);
        const out = {
            chargeId: p.installment || p.id, invoiceId: p.id, paymentId: p.id, installmentId: p.installment || null,
            customerId: customer, billingType: corpo.billingType, installments: parcelas,
            invoiceUrl: p.invoiceUrl || null, pdfUrl: p.bankSlipUrl || p.invoiceUrl || null,
            barcode: null, digitableLine: null, pixQrCode: null, pixImage: null,
            status: 'PENDING', idempotencyKey: p.id, mock: this._forceMock, raw: p,
        };
        // linha digitável e Pix copia e cola quando a forma permite (falha aqui não desfaz a cobrança)
        if (['UNDEFINED', 'BOLETO'].includes(corpo.billingType)) {
            try {
                const b = await this._request('GET', `/payments/${p.id}/identificationField`);
                out.digitableLine = b.identificationField || null;
                out.barcode = b.barCode || null;
            } catch (_) { /* boleto ainda não registrado */ }
        }
        if (['UNDEFINED', 'BOLETO', 'PIX'].includes(corpo.billingType)) {
            try {
                const q = await this._request('GET', `/payments/${p.id}/pixQrCode`);
                out.pixQrCode = q.payload || null;
                out.pixImage = q.encodedImage || null;
            } catch (_) { /* Pix indisponível na conta */ }
        }
        return out;
    }

    async cancelInvoice(invoiceId) {
        if (String(invoiceId).startsWith('ins_')) await this._request('DELETE', `/installments/${invoiceId}`);
        else await this._request('DELETE', `/payments/${invoiceId}`);
        return { success: true };
    }

    async getInvoice(invoiceId) { return this._request('GET', `/payments/${invoiceId}`); }

    async getStatement() {
        const s = await this._request('GET', '/finance/balance');
        return { balance: Number(s.balance || 0), history: [] };
    }

    async getBalance() {
        const s = await this._request('GET', '/finance/balance');
        return { balance: Number(s.balance || 0), currency: 'BRL', updated_at: new Date().toISOString() };
    }

    /* ---------- assinatura (cartão recorrente) ---------- */

    async createSubscription({ customer, value, nextDueDate, frequency = 'monthly', description, externalReference, billingType = 'CREDIT_CARD', endDate = null }) {
        const id = await this.garantirCliente(customer);
        const s = await this._request('POST', '/subscriptions', {
            customer: id, billingType, value: Number(value), nextDueDate, cycle: CICLOS[frequency] || 'MONTHLY',
            description: String(description || 'Contrato Renostter').slice(0, 500), externalReference, endDate: endDate || undefined,
        });
        return { subscriptionId: s.id, customerId: id, status: s.status || 'ACTIVE', raw: s };
    }

    async updateSubscription(subscriptionId, { value, nextDueDate, endDate } = {}) {
        const corpo = { updatePendingPayments: true };
        if (value != null) corpo.value = Number(value);
        if (nextDueDate) corpo.nextDueDate = nextDueDate;
        if (endDate) corpo.endDate = endDate;
        return this._request('POST', `/subscriptions/${subscriptionId}`, corpo);
    }

    async cancelSubscription(subscriptionId) {
        await this._request('DELETE', `/subscriptions/${subscriptionId}`);
        return { success: true };
    }

    /** Primeira cobrança pendente da assinatura (link para o cliente cadastrar o cartão). */
    async primeiraCobrancaDaAssinatura(subscriptionId) {
        const r = await this._request('GET', `/subscriptions/${subscriptionId}/payments`);
        const lista = (r && r.data) || [];
        return lista.find((p) => p.status === 'PENDING') || lista[0] || null;
    }

    /* ---------- nota fiscal de serviço (NFS-e) — Onda 2 ----------
     * A conta Asaas precisa das informações fiscais cadastradas (certificado/senha da prefeitura).
     * Fluxo: agenda (POST /invoices) e emite na hora (POST /invoices/{id}/authorize).
     */
    async agendarNotaFiscal(corpo) { return this._request('POST', '/invoices', corpo); }
    async emitirNotaFiscal(invoiceId) { return this._request('POST', `/invoices/${invoiceId}/authorize`, {}); }
    async cancelarNotaFiscal(invoiceId) { return this._request('POST', `/invoices/${invoiceId}/cancel`, {}); }
    async buscarNotaFiscal(invoiceId) { return this._request('GET', `/invoices/${invoiceId}`); }
    async servicosMunicipais(descricao = '') {
        const r = await this._request('GET', `/fiscalInfo/services?limit=100${descricao ? '&description=' + encodeURIComponent(descricao) : ''}`);
        return (r && r.data) || [];
    }

    /* ---------- webhook ---------- */

    parseWebhookEvent(raw = {}) {
        const p = raw.payment || {};
        const mapa = {
            PAYMENT_CONFIRMED: 'PAID', PAYMENT_RECEIVED: 'PAID', PAYMENT_RECEIVED_IN_CASH: 'PAID',
            PAYMENT_OVERDUE: 'OVERDUE', PAYMENT_DELETED: 'CANCELLED', PAYMENT_REFUNDED: 'REFUNDED',
            PAYMENT_RESTORED: 'PENDING', PAYMENT_CREATED: 'CREATED', PAYMENT_UPDATED: 'UPDATED',
            PAYMENT_RECEIVED_IN_CASH_UNDONE: 'PENDING', PAYMENT_CHARGEBACK_REQUESTED: 'CHARGEBACK',
        };
        return {
            eventId: raw.id || null, evento: raw.event || null, eventType: mapa[raw.event] || 'UNKNOWN',
            chargeId: p.installment || p.id || null, paymentId: p.id || null, installmentId: p.installment || null,
            subscriptionId: p.subscription || null, amount: p.value != null ? Number(p.value) : null, netValue: p.netValue != null ? Number(p.netValue) : null,
            billingType: p.billingType || null, dueDate: p.dueDate || null, paymentDate: p.paymentDate || p.clientPaymentDate || p.confirmedDate || null,
            externalReference: p.externalReference || null, invoiceUrl: p.invoiceUrl || null, bankSlipUrl: p.bankSlipUrl || null,
            customer: p.customer || null, raw,
        };
    }

    /* ---------- simulado ---------- */

    _mock(metodo, caminho, corpo) {
        const id = (p) => `${p}_mock${crypto.randomBytes(5).toString('hex')}`;
        if (caminho.startsWith('/myAccount')) return { name: 'Conta simulada' };
        if (caminho.startsWith('/customers') && metodo === 'GET') return { data: [] };
        if (caminho === '/customers') return { id: id('cus') };
        if (caminho === '/payments' && metodo === 'POST') {
            const pid = id('pay');
            return { id: pid, status: 'PENDING', value: corpo.value || corpo.totalValue, installment: corpo.installmentCount > 1 ? id('ins') : null,
                invoiceUrl: `https://sandbox.asaas.com/i/${pid}`, bankSlipUrl: corpo.billingType === 'BOLETO' || corpo.billingType === 'UNDEFINED' ? `https://sandbox.asaas.com/b/pdf/${pid}` : null };
        }
        if (caminho.endsWith('/identificationField')) return { identificationField: '00190000090000000000000000000000000000000000000', barCode: '00190000000000000000000000000000000000000000' };
        if (caminho.endsWith('/pixQrCode')) return { payload: '00020126580014br.gov.bcb.pix0136mock-renostter5204000053039865802BR6304ABCD', encodedImage: null };
        if (caminho === '/subscriptions' && metodo === 'POST') return { id: id('sub'), status: 'ACTIVE' };
        if (caminho.includes('/subscriptions/') && caminho.endsWith('/payments')) return { data: [{ id: id('pay'), status: 'PENDING', invoiceUrl: 'https://sandbox.asaas.com/i/mock' }] };
        if (caminho.startsWith('/finance/balance')) return { balance: 0 };
        if (caminho === '/invoices' && metodo === 'POST') return { id: id('inv'), status: 'SCHEDULED', value: corpo.value, payment: corpo.payment || null, pdfUrl: null, xmlUrl: null, number: null };
        if (/^\/invoices\/[^/]+\/authorize$/.test(caminho)) {
            const iid = caminho.split('/')[2];
            return { id: iid, status: 'AUTHORIZED', number: String(1000 + Math.floor(Math.random() * 9000)), pdfUrl: `https://sandbox.asaas.com/nfse/${iid}.pdf`, xmlUrl: `https://sandbox.asaas.com/nfse/${iid}.xml` };
        }
        if (/^\/invoices\/[^/]+\/cancel$/.test(caminho)) return { id: caminho.split('/')[2], status: 'PROCESSING_CANCELLATION' };
        if (caminho.startsWith('/fiscalInfo/services')) return { data: [{ id: 'svc_mock1', description: '14.01 - Manutenção de máquinas e equipamentos', issTax: 3 }] };
        return { id: id('obj'), deleted: metodo === 'DELETE' };
    }
}

AsaasGateway.URLS = URLS;
AsaasGateway.CICLOS = CICLOS;
AsaasGateway.AsaasError = AsaasError;
module.exports = AsaasGateway;
