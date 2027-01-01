/**
 * Renostter CRM — Middleware de Cobrança
 * 
 * Arquitetura: Express → CobrancaManager → CoraGateway → API Cora (mTLS)
 * 
 * Endpoints:
 *   GET  /health                          → Health check
 * 
 *   POST /api/cobrancas/emitir            → Emitir cobrança (boleto/pix)
 *   GET  /api/cobrancas                   → Listar cobranças (filtros: clientId, status)
 *   GET  /api/cobrancas/kpis              → KPIs financeiros
 *   GET  /api/cobrancas/:id               → Detalhe de uma cobrança
 *   GET  /api/cobrancas/contrato/:cid     → Cobranças de um contrato
 *   DELETE /api/cobrancas/:id             → Cancelar cobrança
 * 
 *   GET  /api/cobrancas/extrato           → Saldo e extrato bancário
 *   POST /api/cobrancas/notificacoes      → Ativar notificações
 *   GET  /api/cobrancas/notificacoes/:id  → Status de entrega
 * 
 *   POST /api/cobrancas/webhook           → Receber webhooks do gateway
 *   GET  /api/cobrancas/sync              → Sincronizar frontend
 * 
 *   POST /api/cobrancas/recorrencia       → Cadastrar recorrência
 *   GET  /api/cobrancas/recorrencia       → Listar recorrências
 *   DELETE /api/cobrancas/recorrencia/:id → Desativar recorrência
 * 
 *   GET  /api/cobrancas/logs              → Logs HTTP
 *   GET  /api/cobrancas/auditoria         → Logs de auditoria
 * 
 *   ── Compat: Endpoints antigos (mantidos para frontend existente) ──
 *   POST /api/cora/boleto                 → Alias → /api/cobrancas/emitir
 *   GET  /api/cora/extrato               → Alias → /api/cobrancas/extrato
 *   POST /api/cora/notificacoes          → Alias
 *   GET  /api/cora/notificacoes/:id      → Alias
 *   POST /api/cora/webhook/receber       → Alias → /api/cobrancas/webhook
 *   GET  /api/cora/sync                  → Alias
 *   POST /api/cora/recorrencia           → Alias
 *   GET  /api/cora/recorrencia           → Alias
 *   DELETE /api/cora/recorrencia/:id     → Alias
 *   GET  /api/cora/logs                  → Alias
 *   GET  /api/cora/boletos               → Alias → /api/cobrancas
 */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cron = require('node-cron');
const path = require('path');
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

// Hotfix Camada 1 — C8: validar env vars antes de qualquer operação
const { validateEnv } = require('./envValidator');
const envConfig = validateEnv();

// Fase 1.2: confere os valores do ambiente contra o catalogo de config/index.js. So avisa: nunca bloqueia a subida.
const Config = require('./config');
for (const aviso of Config.validar()) console.warn('[Config] ' + aviso.nome + ': ' + aviso.problema);

// Sprint 0 — middleware de autenticação JWT + helpers
const { authMiddleware, requireRole } = require('./middleware/authJWT');
const authRouter = require('./routes/auth');

// Sprint Security Hardening 2 — V09: JWT blacklist (revogação de tokens)
const JWTBlacklist = require('./services/JWTBlacklistService');

// Sprint 13 — middleware de tenant context (multi-tenant SaaS)
const { tenantContext, requireTenantRole } = require('./middleware/tenantContext');
const { tenantLimits } = require('./middleware/tenantLimits');
const tenantsRouter = require('./routes/tenants');

// Sprint 4 — infra (Redis, health)
const { connectRedis, disconnectRedis } = require('./infra/redis');
// Sprint 18 — Performance & Cache (precisa vir antes do uso)
const { compression, etag, requestTiming } = require('./infra/performance');
const healthRouter = require('./routes/health');
const uploadsRouter = require('./routes/uploads');

// Sprint 6 — MCP (Model Context Protocol) + OpenClaw
const mcpRouter = require('./routes/mcp');

// Sprint 8 — Automação de Contratos (Email + Assinatura Digital)
const contractsAutomationRouter = require('./routes/contracts-automation');
const signatureWebhookRouter = require('./routes/webhooks-signature');

// Sprint 9 — Lembretes automáticos (WhatsApp + E-mail)
const remindersRouter = require('./routes/reminders');
const dailyRemindersCron = require('./jobs/dailyReminders');

// Sprint 11 — Templates de contrato customizados
const contractTemplatesRouter = require('./routes/contract-templates');

const CoraGateway = require('./gateways/CoraGateway');
const ItauGateway = require('./gateways/ItauGateway');
const AsaasGateway = require('./gateways/AsaasGateway');
const CobrancaManager = require('./services/pagamentos/CobrancaManager');
const { ChamadoManager, STATUS: CHAMADO_STATUS } = require('./services/chamados/ChamadoManager');
const { PmocManager } = require('./services/pmoc/PmocManager');
const { ContratoManager } = require('./services/contratos/ContratoManager');
const leadManager = require('./services/crm/LeadManager');
const cotacaoManager = require('./services/comercial/CotacaoManager');
const { dbAll, dbGet, dbRun } = require('./db/provedor');
const pmocManager = new PmocManager();
const contratoManager = new ContratoManager();
const { encrypt, decrypt } = require('./crypto');
const { syncBanks } = require('./sync_banks');
const { verifyWebhookSignature } = require('./middleware/webhookSignature');
const RateLimiter = require('./middleware/rateLimiter');
const approvalsRouter = require('./routes/approvals');

/**
 * Factory for Payment Gateways
 * Now pulls configuration dynamically from 'bancos_cadastrados'
 */
// Cache de gateway em memória — evita SELECT no banco a cada request.
// TTL 5 min é suficiente porque a config do banco muda raramente.
const _gatewayCache = new Map(); // key: provider → { gw, ts }
const GATEWAY_CACHE_TTL = 5 * 60 * 1000;

async function getGateway(provider = null) {
    const cacheKey = provider || '__primary__';
    const cached = _gatewayCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < GATEWAY_CACHE_TTL) {
        return cached.gw;
    }
    if (provider === 'mock') {
        const gw = new CoraGateway({ forceMock: true });
        _gatewayCache.set(cacheKey, { gw, ts: Date.now() });
        return gw;
    }

    try {
        let config;
        
        if (provider) {
            // Buscar configuração específica por nome (ex: 'cora')
            config = await dbGet(`
                SELECT b.*, r.nome_reduzido as ref_nome
                FROM bancos_cadastrados b
                LEFT JOIN bancos_referencia r ON b.banco_referencia_id = r.id
                WHERE (LOWER(b.nome_exibicao) LIKE ? OR LOWER(r.nome_reduzido) = LOWER(?)) 
                AND b.ativo = 1
                LIMIT 1
            `, [`%${provider}%`, provider]);
        } else {
            // Pegar o banco principal (Default)
            config = await dbGet(`
                SELECT b.*, r.nome_reduzido as ref_nome
                FROM bancos_cadastrados b
                LEFT JOIN bancos_referencia r ON b.banco_referencia_id = r.id
                WHERE b.is_primary = 1 AND b.ativo = 1
                LIMIT 1
            `);
        }

        if (!config && provider === 'asaas') {
            // Asaas só pelo .env (ASAAS_API_KEY / ASAAS_AMBIENTE); sem chave fora de produção: simulado
            const gw = new AsaasGateway({ apiKey: Config.texto('ASAAS_API_KEY') || null, ambiente: Config.texto('ASAAS_AMBIENTE') || 'sandbox' });
            _gatewayCache.set(cacheKey, { gw, ts: Date.now() });
            return gw;
        }
        if (!config) {
            // Fallback para .env (apenas se for Cora e nada estiver no banco)
            if (provider === 'cora' || !provider) {
                console.warn(`[Gateway] Nenhuma configuração ativa. Usando .env como fallback.`);
                return new CoraGateway({
                    clientId: Config.bruto('CORA_CLIENT_ID'),
                    certPath: path.resolve(__dirname, Config.texto('CORA_CERT_PATH') || 'certs/certificate.pem'),
                    keyPath: path.resolve(__dirname, Config.texto('CORA_KEY_PATH') || 'certs/private-key.key'),
                    isStage: !Config.emProducao()
                });
            }
            throw new Error(`Configuração não encontrada para ${provider || 'Banco Principal'}`);
        }

        const clientSecret = config.client_secret_encrypted ? decrypt(config.client_secret_encrypted) : null;
        const bankName = (config.ref_nome || config.nome_exibicao || '').toLowerCase();

        if (bankName.includes('cora')) {
            return new CoraGateway({
                clientId: config.client_id,
                clientSecret: clientSecret,
                certPath: config.cert_path
                    ? (path.isAbsolute(config.cert_path)
                        ? config.cert_path
                        : path.resolve(__dirname, config.cert_path))
                    : path.resolve(__dirname, 'certificate.pem'),
                keyPath: config.key_path
                    ? (path.isAbsolute(config.key_path)
                        ? config.key_path
                        : path.resolve(__dirname, config.key_path))
                    : path.resolve(__dirname, 'private-key.key'),
                // [FIX] Passa o environment correto (production/stage) para o
                // gateway selecionar a URL base certa. Antes caía no default
                // 'stage' e batia em matls-clients.api.stage.cora.com.br.
                env: (config.ambiente || 'stage').toLowerCase()
            });
        }
        
        if (bankName.includes('asaas')) {
            const gw = new AsaasGateway({ apiKey: clientSecret, ambiente: config.ambiente || 'sandbox', baseUrl: /^https:\/\/[\w.-]*asaas\.com\//.test(config.base_url || '') ? config.base_url : undefined });
            _gatewayCache.set(cacheKey, { gw, ts: Date.now() });
            return gw;
        }

        if (bankName.includes('itau')) {
            const ItauGateway = require('./gateways/ItauGateway');
            return new ItauGateway({
                clientId: config.client_id,
                clientSecret: clientSecret,
                ambiente: config.ambiente
            });
        }

        throw new Error(`Gateway para ${bankName} não suportado para operação automática ainda.`);

    } catch (e) {
        console.error(`[Gateway Factory] Erro ao criar gateway:`, e.message);
        throw e;
    }
}

// ── Inicializar Manager (sem gateway fixo) ──
const manager = new CobrancaManager();
// Fase 5a: serviços (contratos, webhook do Asaas) pedem o gateway por aqui
require('./services/pagamentos/gateways').definir(getGateway);
/** Limpa o cache de gateways (troca de chave em Admin > Bancos vale na hora). */
function limparCacheGateways() { _gatewayCache.clear(); }

// Serviços usados por várias rotas antigas (routes/legado) e pelas rotinas das 3h
const ReminderService = require('./ReminderService');
const NotificationService = require('./NotificationService');
const { MOTIVOS_REABERTURA } = require('./services/chamados/ChamadoManager');
const chamadoManager = new ChamadoManager();
const reminders = new ReminderService();

const app = express();

// IP real do visitante. O app fica atrás de 1 proxy (o nginx do ERP), que
// repassa o IP do cliente em X-Forwarded-For. Com 'trust proxy' = 1 o Express
// usa a entrada adicionada pelo nginx e IGNORA o que o próprio cliente mandar
// nesse cabeçalho (antes o código lia o cabeçalho cru, falsificável).
// TRUST_PROXY aceita número de saltos ou lista de IPs/CIDRs (ex.: atrás de Cloudflare).
(() => {
    const tp = Config.bruto('TRUST_PROXY');
    app.set('trust proxy', tp === undefined || tp === '' ? 1 : (/^\d+$/.test(tp) ? Number(tp) : tp.split(',').map(x => x.trim())));
})();

// 1. Security Headers (Helmet + CSP) — Hotfix Camada 1 (C2)
//    CSP está calibrado para o frontend atual do CRM (HTML estático servido
//    por http-server, Chart.js via jsDelivr). Ajuste conforme necessário.
const cspDirectives = {
    defaultSrc: ["'self'"],
    scriptSrc: [
        "'self'",
        // Chart.js via CDN (admin/cobrancas.html)
        "https://cdn.jsdelivr.net",
        // SECURITY HARDENING 3 — V23: nonce-based CSP ao invés de unsafe-inline
        // (CSP calculado dinamicamente em middleware abaixo com nonce único por request)
        // Mantém unsafe-inline apenas em dev como fallback
        ...(Config.emProducao() ? [] : ["'unsafe-inline'"]),
    ],
    styleSrc: [
        "'self'",
        "'unsafe-inline'",  // mantido por causa de style="" inline
        "https://fonts.googleapis.com",
        "https://cdn.jsdelivr.net"  // CSS do Leaflet (despacho) e do Quill (base de conhecimento)
    ],
    imgSrc: ["'self'", "data:", "https:"],
    connectSrc: [
        "'self'",
        // SECURITY FIX V05: remove '*' do CSP — usa apenas origens específicas
        ...(envConfig.corsOrigin && envConfig.corsOrigin !== '*'
            ? envConfig.corsOrigin.split(',').map(o => o.trim()).filter(Boolean)
            : []),
        "https://api.cora.com.br",
        "https://api.brasilapi.com.br",
        "https://fonts.gstatic.com"
    ],
    fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
    workerSrc: ["'self'", "blob:"],  // leitor de PDF (pdf.js) da importação de estoque
    objectSrc: ["'none'"],
    mediaSrc: ["'self'", "blob:"],  // prévia da gravação de reunião (admin/reunioes.html)
    frameSrc: ["'none'"],
    frameAncestors: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"]
};

app.use(helmet({
    contentSecurityPolicy: {
        useDefaults: false,
        directives: cspDirectives
    },
    hsts: envConfig.isProd ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
    crossOriginEmbedderPolicy: false,  // necessário para iframes/embeds externos (ex: vídeos)
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));

// 2. Audit Middleware (Sprint 0 — captura IP; user/role agora vêm do JWT)
app.use((req, res, next) => {
    req.auditInfo = {
        ip: req.ip,
        // userId/role/userName serão populados pelo authMiddleware (próximo)
        userId: 'pending',
        userName: '',
        role: 'pending'
    };
    next();
});

// 2.5 UI estática (/crm/admin/...) — servida ANTES do authMiddleware
//     porque o frontend faz fetch relativo para /api/... e o navegador
//     precisa carregar o HTML/JS/CSS sem exigir Authorization.
app.use('/crm', express.static(Config.texto('FRONTEND_DIR') || path.join(__dirname, 'public')));

// ═══════════════════════════════════════════════════════════════
// ROTAS PÚBLICAS — antes do authMiddleware.
// O login real do ERP é /crm/index.html (js/auth.js + /api/auth/login).
// Estes atalhos levam para ele e para a tela de troca de senha do 1º acesso.
// ═══════════════════════════════════════════════════════════════
app.get('/', (req, res) => res.redirect(302, '/crm/'));
app.get('/login', (req, res) => res.redirect(302, '/crm/'));
app.get('/change-password', (req, res) => res.redirect(302, '/crm/trocar-senha.html'));

// 3. Auth Middleware (Sprint 0 — JWT real, substitui leitura de headers)
//    Modos: AUTH_MODE=dual (transição), jwt (padrão prod), legacy (dev only)
//    Rotas públicas (/health, /api/auth/login, /api/auth/refresh) passam direto.
//    Rotas com auth customizada (webhooks) passam — têm verificação própria (HMAC).
app.use(authMiddleware);
// SECURITY HARDENING 2 — V09: rejeita tokens revogados (blacklist)
app.use(JWTBlacklist.checkRevokedToken);

// 3.05 Tenant Context (Sprint 13 — multi-tenant)
//      Resolve req.tenantId / req.tenant / req.tenantRole para cada request
//      autenticado. Rotas isentas (auth, health, webhooks, /api/tenants CRUD)
//      passam direto.
app.use(tenantContext);

// 3.06 Tenant Limits (Modelo Híbrido — SaaS + self-hosted)
//      Bloqueia tenant suspenso/cancelado/expirado. Antes desta linha,
//      status e data_expiracao eram armazenados mas nunca checados.
app.use(tenantLimits);

// 3.1 Authorization helper (mantido para compatibilidade com código existente)
//     Agora delega ao req.auditInfo.role (que veio do JWT).
const authorize = (roles = []) => (req, res, next) => {
    if (roles.length && !roles.includes(req.auditInfo?.role)) {
        // superadmin sempre passa
        if (req.auditInfo?.role === 'superadmin') return next();
        return res.status(403).json({
            success: false,
            error: 'Acesso negado: Permissão insuficiente para esta operação.'
        });
    }
    next();
};

// 2. CORS — Hotfix Camada 1 (C3)
//    Lista branca de origens via env CRM_FRONTEND_URL (separadas por vírgula).
//    Em desenvolvimento, inclui localhost e 127.0.0.1 explicitamente.
//    SECURITY FIX V05: '*' PROIBIDO mesmo em dev (causa "ACAO" abuse).
const allowedOrigins = (Config.texto('CRM_FRONTEND_URL') || 'http://localhost:8080,http://127.0.0.1:8080')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean)
    .filter(o => o !== '*');  // V05: rejeita '*' sempre

if (allowedOrigins.length === 0) {
    throw new Error('[FATAL] CRM_FRONTEND_URL não configurado ou contém apenas "*". Configure origens específicas.');
}

app.use(cors({
    origin: (origin, callback) => {
        // Permite requests SEM header Origin (curl, Postman, Node http,
        // webhooks). Esses não são browser requests e não representam risco CORS.
        // Também aceita origin 'null' (alguns proxies/setups).
        if (!origin || origin === 'null') return callback(null, true);
        if (allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(new Error(`Origem não permitida pelo CORS: ${origin}`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Cora-Signature', 'X-Idempotency-Key', 'X-User-Id', 'X-User-Name', 'X-User-Role']
}));

// Onda 1: /api/colecoes aceita lotes maiores (documentos e importação dos dados do navegador)
app.use('/api/colecoes', express.json({ limit: '8mb' }));
app.use('/api/pmoc-visitas', express.json({ limit: '8mb' })); // Onda 2: PDF da ART

// 3. JSON body com captura do raw body para verificação de assinatura HMAC (C9)
app.use(express.json({
    limit: '1mb',
    verify: (req, res, buf) => {
        req.rawBody = buf.toString('utf8');
    }
}));

// [RESILIÊNCIA] Prazo máximo de cada pedido (30 s), para nada ficar pendurado (ex.: gateway Cora travado).
// A IA tem prazo próprio por chamada (services/ia/cliente.js) e aqui recebe 55 s: menos que os 60 s do nginx.
const PRAZO_IA_MS = 55_000;
app.use((req, res, next) => {
    const ehIa = req.path.startsWith('/api/ia/') || req.path.startsWith('/api/problemas');
    // Envio da gravação de uma reunião (até 120 MB, pelo celular pode levar minutos)
    const ehAudio = req.method === 'POST' && req.path === '/api/reunioes';
    const prazo = ehAudio ? 600_000 : ehIa ? PRAZO_IA_MS : 30_000;
    res.setTimeout(prazo, () => {
        if (!res.headersSent) {
            console.warn(`[Timeout] ${req.method} ${req.path} após ${prazo / 1000}s`);
            res.status(504).json({
                success: false,
                error: ehIa
                    ? 'A IA demorou demais para responder. Tente de novo ou use um atalho.'
                    : 'O servidor demorou mais que o esperado para responder. Tente de novo em instantes.',
                code: ehIa ? 'IA_DEMOROU' : 'GATEWAY_TIMEOUT'
            });
        }
    });
    next();
});

// 4. Rate limiting — protege contra abuso sem dependência externa.
//    Webhooks do Cora têm IP fixo confiável, então são isentos.
const generalLimiter = new RateLimiter({ windowMs: 60_000, max: 200 });
const webhookLimiter = new RateLimiter({ windowMs: 60_000, max: 500 });  // Cora pode ter bursts
app.use('/api/cobrancas/webhook', webhookLimiter.middleware());
app.use('/api/webhooks/cora', webhookLimiter.middleware());
app.use('/api/webhooks/crm', webhookLimiter.middleware());
app.use('/api/webhooks/asaas', webhookLimiter.middleware());
app.use('/health', new RateLimiter({ windowMs: 60_000, max: 60 }).middleware());  // SECURITY FIX V13: rate limit no /health

// ═══════════════════════════════════════════════════════════════
// Sprint 18 — Performance & Cache middlewares (ANTES das rotas)
// ═══════════════════════════════════════════════════════════════
// Compressão gzip (60-80% economia de banda)
app.use(compression({ threshold: 1024, level: 6 }));
// ETag para 304 Not Modified
app.use(etag());
// Log de latência por endpoint
app.use(requestTiming({ slowThresholdMs: 500, logAll: false }));

// ── Router: Approvals (fluxo de aprovação financeira) ──
app.use('/api/approvals', approvalsRouter);
// Clientes, chamados e comentarios das telas do CRM (antes so no navegador)
app.use('/api/crm', require('./routes/crm'));
// Módulo de RH (recrutamento) — docs/superpowers/specs/2026-10-31-modulo-rh-design.md
// Integração com o site de Carreiras (rede interna, HMAC) — antes de /api/rh
app.use('/api/rh/integracao', require('./routes/rh-integracao'));
app.use('/api/rh', require('./routes/rh'));
// Consultas de CPF (CPFHub), CNPJ e CEP (BrasilAPI) feitas pelo servidor
app.use('/api/consulta', require('./routes/consulta'));
// Auditoria do servidor: leitura e exportação CSV (admin e superadmin)
app.use('/api/auditoria', require('./routes/auditoria'));
app.use('/api/push', require('./routes/push'));
app.use('/api/campo', require('./routes/campo'));

// ── Router: Auth (Sprint 0 — login, refresh, me, logout) ──
app.use('/api/auth/2fa', require('./routes/auth-2fa')); // Onda 1: 2FA no servidor
app.use('/api/auth', authRouter);

// ── Health checks (Sprint 4 — liveness/readiness para K8s) ──
app.use('/health', healthRouter);

// ── Uploads (Sprint 4 — presigned URLs para S3) ──
app.use('/api/uploads', uploadsRouter);

// ── Financeiro (Sprint 19 — 9 módulos baseados nas planilhas Cora) ──
const financeiroRouter = require('./routes/financeiro');
app.use('/api/financeiro/lancamentos', require('./routes/financeiro-lancamentos')); // Onda 2: recebível único
app.use('/api/financeiro/nfse', require('./routes/nfse')); // Onda 2: NFS-e pelo Asaas
app.use('/api/agenda', require('./routes/agenda')); // Onda 3: agenda e capacidade dos técnicos
app.use('/api/executivo', require('./routes/executivo')); // Onda 3: painel executivo
app.use('/api/saude', require('./routes/saude')); // Saúde do sistema: integrações, rotinas e sinais do servidor
app.use('/api/assinaturas', require('./routes/assinaturas')); // Assinatura eletrônica própria (leitura + código por e-mail)
app.use('/api/config-sistema', require('./routes/config-sistema')); // configurações na tela (superadmin; segredos criptografados)
app.use('/api/mensagens', require('./routes/mensagens')); // Onda 3: WhatsApp/e-mail ao cliente
app.use('/api/webhooks/whatsapp', require('./routes/whatsapp-webhook')); // Onda 3: Meta (assinatura própria)
app.use('/api/financeiro', financeiroRouter);

// ── Contratos (Sprint 20 — UI + Pop-up Novo Contrato) ──
const contratosRouter = require('./routes/contratos');
// Contratos, fase 2: esteira (rascunho, validacao, aprovacao) antes do roteador principal
app.use('/api/contratos', require('./routes/contratos-alteracoes')); // fase 4: aditivos, renovação, reajuste, pedidos
app.use('/api/contratos', require('./routes/contratos-cobranca')); // fase 5a: cobrança automática (Asaas/Cora)
app.use('/api/contratos', require('./routes/contratos-visitas')); // fase 5b: visitas preventivas/PMOC
app.use('/api/sla', require('./routes/sla')); // fase 5b: SLA dos chamados
app.use('/api/verificar', require('./routes/verificar')); // Verificação pública de documento assinado (código ou hash do PDF, sem login)
app.use('/api/avaliar', require('./routes/nps').publico); // Onda 2: NPS (link do e-mail, sem login)
app.use('/api/nps', require('./routes/nps').equipe);
app.use('/api/colecoes', require('./routes/colecoes')); // Onda 1: dados que eram só do navegador
app.use('/api/chamados', require('./routes/chamadosCiclo')); // Fase 3.2: ciclo do chamado no servidor (status, transferencia, historico)
app.use('/api/estoque', require('./routes/estoque')); // Fase 3.1: regras do estoque no servidor (saldo nunca negativo, historico, papel)
app.use('/api/fatura-chamado', require('./routes/faturaChamado')); // fatura do chamado: proposta do técnico, aprovação e pagamento pelo cliente
app.use('/api/pmoc-visitas', require('./routes/pmoc-visitas')); // Onda 2: checklist PMOC, relatório e ART
app.use('/api/contratos', require('./routes/contratos-esteira'));
app.use('/api/contratos', contratosRouter);
// Contratos > Configuracoes (fase 1): tipos, servicos, clausulas e modelos com versao
app.use('/api/contratos-config', require('./routes/contratos-config'));
// IA do ERP (FreeLLMAPI interno, docker-compose.ia.yml): status e teste
app.use('/api/ia', require('./routes/ia'));
app.use('/api/problemas', require('./routes/problemas')); // Pergunte ao ERP: problemas achados + correção em dois cliques (admin)
app.use('/api/reunioes', require('./routes/reunioes')); // Comercial integrado: gravação, ata pela IA e tarefas no CRM
app.use('/api/ficha', require('./routes/ficha')); // Comercial integrado, fase C: ficha do cliente (linha do tempo ERP + CRM)

// ── MCP (Sprint 6 — endpoint HTTP para OpenClaw + LLM tools) ──
app.use('/mcp', mcpRouter);

// ── Automação de Contratos (Sprint 8 — Email + Assinatura) ──
app.use('/api/contracts', contractsAutomationRouter);
// RH Fase 3b: contratos do RH primeiro; documento que não é do RH segue para os webhooks antigos
app.use('/api/webhooks/autentique', require('./routes/rh-autentique-webhook'));
// Contratos fase 3: contratos de clientes (documento que não é deles segue para os antigos)
app.use('/api/webhooks/autentique', require('./routes/contratos-autentique-webhook'));
// CRM comercial (DeskcommCRM): negócio ganho → cliente no ERP (HMAC, docs/CRM-INTEGRACAO.md)
app.use('/api/webhooks/crm', require('./routes/crm-webhook'));
app.use('/api/webhooks/asaas', require('./routes/asaas-webhook')); // Fase 5a: baixa automática do Asaas
// Webhook de assinatura fica em /api/webhooks (separado do /api/contracts/*)
app.use('/api/webhooks', signatureWebhookRouter);

// ── Lembretes automáticos (Sprint 9 — WhatsApp + Cron) ──
app.use('/api/reminders', remindersRouter);

// ── Templates de Contrato (Sprint 11 — UI Admin) ──
app.use('/api/contract-templates', contractTemplatesRouter);

// ── Webhook Autentique (Sprint 21 — assinatura digital) ──
const autentiqueWebhookRouter = require('./routes/autentique-webhook');
app.use('/api/webhooks/autentique', autentiqueWebhookRouter);

// ── Tenants (Sprint 13 — multi-tenant SaaS admin) ──
app.use('/api/tenants', tenantsRouter);

// ── BI / Analytics (Sprint 14 — BI avançado com cubos OLAP) ──
const biRouter = require('./routes/bi');
app.use('/api/bi', biRouter);

// ── Portal do Cliente (Sprint 15 — self-service) ──
const portalRouter = require('./routes/portal');
app.use('/api/portal', portalRouter);

// ── Mobile API (Sprint 16 — técnicos em campo) ──
const mobileRouter = require('./routes/mobile');
app.use('/api/mobile', mobileRouter);

// ── LGPD / Compliance (Sprint 17) ──
const lgpdRouter = require('./routes/lgpd');
app.use('/api/lgpd', lgpdRouter);

// ═══════════════════════════════════════════════════════════════
// Sprint 18 — Performance & Cache (middlewares movidos para ANTES das rotas)
// ═══════════════════════════════════════════════════════════════

const PORT = Config.texto('PORT') || 3000;

// Sprint 4 — Conecta no Redis (best-effort; falha não bloqueia dev)
connectRedis().then(() => {
    console.log('[Boot] Redis init: ' + (require('./infra/redis').isRedisAvailable() ? 'conectado' : 'não disponível'));
}).catch(e => {
    console.warn('[Boot] Redis init falhou (continuando):', e.message);
});

// Graceful shutdown
async function gracefulShutdown(signal) {
    console.log(`\n[${signal}] Encerrando gracefully...`);
    try {
        dailyRemindersCron.stop();
        console.log('[Shutdown] ✓ Cron de lembretes parado');
    } catch (_) {}
    try {
        await disconnectRedis();
        console.log('[Shutdown] ✓ Redis desconectado');
    } catch (e) {
        console.warn('[Shutdown] Erro ao desconectar Redis:', e.message);
    }
    process.exit(0);
}
require('./services/alertas').vigiarProcesso();
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));

// Sprint 9 — Inicia cron de lembretes diários
dailyRemindersCron.start();

// Rotinas agendadas: services/agendamentos.js (registro, trava, recuperação e alerta via services/rotinas.js)
// Fase 2: quem reage a eventos internos (services/eventos.js) se registra antes das rotinas e das rotas atenderem
require('./services/ouvintes').registrarOuvintes();
const Rotinas = require('./services/agendamentos').registrar(cron);

// ═══════════════════════════════════════════════════════════════
// ROTAS ANTIGAS (cobranças, Cora, PMOC, chamados, leads, cotações, técnicos, CSAT)
// Ficam em routes/legado/*.js, registradas aqui na mesma ordem de antes.
// ═══════════════════════════════════════════════════════════════
const legado = { path, requireRole, dbAll, dbGet, dbRun, encrypt, decrypt, syncBanks, verifyWebhookSignature, getGateway, limparCacheGateways, manager, CoraGateway, ItauGateway, AsaasGateway, ChamadoManager, chamadoManager, MOTIVOS_REABERTURA, ReminderService, NotificationService, reminders, pmocManager, leadManager, cotacaoManager };
require('./routes/legado/cobrancas')(app, legado);
require('./routes/legado/cora-compat')(app, legado);
require('./routes/legado/pmoc')(app, legado);
require('./routes/legado/chamados')(app, legado);
require('./routes/legado/leads')(app, legado);
require('./routes/legado/cotacoes')(app, legado);
require('./routes/legado/tecnico')(app, legado);
require('./routes/legado/avaliacoes')(app, legado);

// ═══════════════════════════════════════════
// CRON JOB — Rotinas automáticas
// ═══════════════════════════════════════════
// Cada etapa é uma rotina própria: uma falha não impede as outras e cada uma fica registrada.
const MAIN_CRON = Config.texto('CRON_SCHEDULE') || '0 3 * * *';
Rotinas.agendar(cron, MAIN_CRON, 'financeiro.sync_bancos_bacen', () => syncBanks(), { diaria: true });
Rotinas.agendar(cron, MAIN_CRON, 'financeiro.recorrencias', () => manager.executarRecorrencias(getGateway), { diaria: true });
Rotinas.agendar(cron, MAIN_CRON, 'financeiro.regua_cobranca', () => reminders.executeDailyReminders(), { diaria: true });
Rotinas.agendar(cron, MAIN_CRON, 'chamados.garantias', () => verificarGarantiasProximas(), { diaria: true });
// Renovação automática de contratos: na rotina da fase 4 (06:20), registrada e com avisos

// Painel das rotinas (Admin): última execução, último sucesso e falhas na semana
app.get('/api/rotinas', requireRole('admin', 'superadmin'), async (req, res) => {
    try { res.json({ success: true, data: await Rotinas.situacao() }); }
    catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post('/api/rotinas/:nome/executar', requireRole('admin', 'superadmin'), async (req, res) => {
    const r = Rotinas.registradas.get(req.params.nome);
    if (!r) return res.status(404).json({ success: false, error: 'Rotina não encontrada.' });
    const out = await Rotinas.executar(req.params.nome, r.fn, { ...r.opts, origem: 'manual' });
    res.json({ success: out.status !== 'erro', data: out });
});

// ── Alertas de Garantia (chamado pelo cron) ──
async function verificarGarantiasProximas() {
    try {
        const proximas = await chamadoManager.getGarantiasProximasVencimento();
        if (proximas.length === 0) return;
        console.log(`[Garantia] ${proximas.length} garantia(s) vencendo nos próximos dias:`);
        for (const c of proximas) {
            console.log(`  → #${c.id} — ${c.cliente_nome || c.cliente_id} — vence em ${c.diasRestantes}d`);
            // Aqui você pode disparar e-mail ou notificação interna
            // Ex: await notificationService.enviarAlertaGarantia(c);
        }
    } catch (e) {
        console.error('[Garantia] Erro ao verificar vencimentos:', e.message);
    }
}

// ═══════════════════════════════════════════
// START SERVER
// ═══════════════════════════════════════════
// Erros que chegaram até aqui (rotas com next(err)): JSON no lugar da página HTML do Express.
// Respeita err.status (404/400...). Em produção, 5xx não expõe a mensagem interna.
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = Number(err.status || err.statusCode) || 500;
    if (status >= 500) console.error(`[ERRO] ${req.method} ${req.originalUrl}:`, err && err.stack || err);
    const msg = status >= 500 && Config.emProducao() ? 'Erro interno do servidor' : (err.message || 'Erro');
    res.status(status).json({ success: false, error: msg });
});

app.listen(PORT, () => {
    console.log(`\n╔══════════════════════════════════════════╗`);
    console.log(`║  Renostter CRM — Middleware Cobrança     ║`);
    console.log(`║  Porta: ${String(PORT).padEnd(33)}║`);
    console.log(`║  Ambiente: ${(Config.bruto('CORA_ENV') || 'stage').padEnd(30)}║`);
    console.log(`╚══════════════════════════════════════════╝\n`);
    // Postgres: o database.js nao cria/ajusta tabelas; aplica os ajustes
    // idempotentes que as telas de Clientes e Chamados precisam.
    if ((Config.texto('DB_DRIVER') || 'postgres').toLowerCase() === 'postgres') {
        require('./db/ensureSchema').ensureSchema(dbRun)
            .catch(e => console.error('[ensureSchema] erro:', e.message))
            // migracoes versionadas (db/migracoes/NNN-*.sql): cada uma roda uma vez, em ordem, numa transacao
            .then(() => require('./db/migrar').migrar(require('./db/provedor')))
            .catch(e => console.error('[migrar] erro:', e.message))
            // configurações salvas na tela passam por cima do .env (valem sem reiniciar)
            .then(() => require('./services/configSistema').carregar({ dbAll, dbRun }))
            .then((n) => { if (n) console.log(`[config] ${n} configuração(ões) da tela aplicada(s)`); })
            .catch(e => console.error('[config] erro ao carregar:', e.message));
    }
    Rotinas.iniciarRecuperacao();
});
