/**
 * Módulo de RH — integração servidor→servidor com o site de Carreiras (Fase 2).
 * Spec: docs/superpowers/specs/2026-10-31-rh-fase2-integracao-carreiras-design.md
 *
 * Só pela rede Docker interna (o nginx de borda devolve 404 para este prefixo).
 * Toda requisição é assinada (HMAC, services/rh/integracao.js). As rotas de painel
 * exigem X-RH-Ator = e-mail de um usuário ativo do ERP e reutilizam o router da
 * Fase 1 (mesmas regras de permissão e auditoria, com detalhes_json.via = "site").
 */
const express = require('express');
const { dbAll, dbGet, dbRun } = require('../database');
const { RhError } = require('../services/rh/errors');
const Integ = require('../services/rh/integracao');
const Cand = require('../services/rh/candidaturas');
const Storage = require('../services/rh/storage');
const Emails = require('../services/rh/emails');
const rhRouter = require('./rh');
const Config = require('../config');
const { falha, carregarVaga, vagaPublica, auditar } = rhRouter._internos;
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => falha(res, e));
const db = { dbAll, dbGet, dbRun };

const router = express.Router();
const TENANT = 'tnt_default';
// Caminhos da Fase 1 que o site pode usar: só vagas (nada de candidaturas, arquivos ou equipe).
const ROTAS_PAINEL = /^\/vagas(\/[^/]+(\/acao|\/duplicar)?)?$/;

function assinado(hashCorpoDe) {
    return (req, res, next) => {
        try {
            Integ.verificarAssinatura(req, hashCorpoDe(req));
            next();
        } catch (e) {
            if (e instanceof RhError) console.warn(`[rh-integracao] ${e.code} ${req.method} ${req.originalUrl}`);
            falha(res, e);
        }
    };
}
const assinaturaJson = assinado((req) => Integ.sha256hex(req.rawBody || ''));

// Lista pública: vagas abertas e não vencidas (sem ator, só campos públicos).
router.get('/vagas/publicas', assinaturaJson, h(async (req, res) => {
    const rows = await dbAll(
        `SELECT * FROM rh_vagas WHERE tenant_id = ? AND situacao = 'aberta'
           AND (expira_em IS NULL OR expira_em >= CURRENT_DATE)
         ORDER BY publicada_em DESC, created_at DESC LIMIT 500`, [TENANT]);
    res.json({ success: true, data: rows.map(Integ.vagaPublica) });
}));

// ─────────────── n8n (Fase 3b): consulta e ações sobre contratos, assinadas com RH_EVENTS_SECRET ───────────────
const Contratos = require('../services/rh/contratos');
const assinaturaN8n = (req, res, next) => {
    try { Integ.verificarAssinatura(req, Integ.sha256hex(req.rawBody || ''), undefined, Config.bruto('RH_EVENTS_SECRET'), { marcarAoResponder: res }); next(); }
    catch (e) { if (e instanceof RhError) console.warn(`[rh-n8n] ${e.code} ${req.method} ${req.originalUrl}`); falha(res, e); }
};
async function contratoN8n(id) {
    const c = await dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [String(id)]);
    if (!c) throw new RhError('RH_CONTRATO_NAO_ENCONTRADO', 404, 'Contrato não encontrado.');
    return c;
}
router.get('/n8n/contratos/:id', assinaturaN8n, h(async (req, res) => {
    const c = await contratoN8n(req.params.id);
    const col = await dbGet(`SELECT id, nome, email, cargo, area, admissao, gestor_id, situacao FROM rh_colaboradores WHERE id = ?`, [c.colaborador_id]);
    const gestor = col && col.gestor_id ? await dbGet(`SELECT COALESCE(name, nome) AS nome, email FROM usuarios WHERE id = ?`, [col.gestor_id]) : null;
    const rh = await require('../services/rh/alertasCertificacoes').destinatariosBase(db, c.tenant_id);
    const iso = (d) => (d instanceof Date ? d.toISOString() : d || null);
    res.json({ success: true, data: {
        id: c.id, situacao: c.situacao, tipo: c.tipo, autentique_link: c.autentique_link, enviado_em: iso(c.enviado_em), assinado_em: iso(c.assinado_em),
        ultimo_lembrete_em: iso(c.ultimo_lembrete_em), prazo_dias: Contratos.PRAZO_ASSINATURA_DIAS,
        colaborador: col ? { id: col.id, nome: col.nome, email: col.email, cargo: col.cargo, area: col.area,
            admissao: require('../services/rh/certificacoes').isoData(col.admissao), situacao: col.situacao } : null,
        gestor: gestor ? { nome: gestor.nome, email: gestor.email } : null,
        rh_emails: rh,
        painel_url: `${Config.texto('ERP_PUBLIC_URL')}/admin/rh-colaborador.html?id=${encodeURIComponent(c.colaborador_id)}`,
    } });
}));
// fluxo "contratação confirmada": gera o PDF para o RH revisar (só a partir do rascunho)
router.post('/n8n/contratos/:id/gerar', assinaturaN8n, h(async (req, res) => {
    const c = await contratoN8n(req.params.id);
    if (c.situacao !== 'rascunho') return res.json({ success: true, data: { id: c.id, situacao: c.situacao }, ignorado: true });
    const g = await Contratos.gerarPdf(db, { contrato: c, autorId: 'n8n' });
    res.json({ success: true, data: { id: g.id, situacao: g.situacao } });
}));
// avisos por e-mail (o ERP escolhe destinatários e texto; só envia se o contrato ainda estiver na situação certa)
router.post('/n8n/contratos/:id/avisos', assinaturaN8n, h(async (req, res) => {
    const c = await contratoN8n(req.params.id);
    const r = await require('../services/rh/avisosContrato').enviarAviso(db, { contrato: c, tipo: String((req.body && req.body.tipo) || '') });
    res.json({ success: true, data: { id: c.id, situacao: c.situacao, ...r } });
}));

// Candidatura feita no site. Multipart: `dados` (JSON) + `curriculo` (opcional).
// Assinatura sobre sha256(dados + "\n" + sha256(arquivo ou "")): o corpo bruto não fica disponível depois do multer.
// Idempotente por X-Idempotency-Key: o site reenvia até confirmar, e cada reenvio devolve o mesmo id.
const exigirChave = (req, res, next) => {
    const chave = String(req.headers['x-idempotency-key'] || '').trim();
    if (!chave || chave.length > 100) return falha(res, new RhError('RH_IDEMPOTENCIA_AUSENTE', 400, 'Envie o cabeçalho X-Idempotency-Key.'));
    req.rhChave = chave;
    next();
};
const assinaturaMultipart = assinado((req) =>
    Integ.sha256hex(String((req.body && req.body.dados) || '') + '\n' + Integ.sha256hex(req.file ? req.file.buffer : '')));

async function jaRecebida(chave) {
    return dbGet(`SELECT id, curriculo_arquivo_id FROM rh_candidaturas WHERE idempotency_key = ?`, [chave]);
}

// confere formato/prazo da assinatura antes de aceitar o upload (até 5 MB em memória)
const cabecalhosOk = (req, res, next) => { try { Integ.conferirCabecalhos(req); next(); } catch (e) { falha(res, e); } };

/** Candidatura com esta chave já existe e está completa? (com arquivo, só depois de o currículo estar ligado) */
async function respostaRepetida(req, res) {
    const r = await jaRecebida(req.rhChave);
    if (!r) return false;
    if (req.file && !r.curriculo_arquivo_id) throw new RhError('RH_EM_PROCESSAMENTO', 409, 'Esta candidatura ainda está sendo gravada. Tente de novo em instantes.');
    res.status(200).json({ success: true, data: { id: r.id }, repetida: true });
    return true;
}

router.post('/candidaturas', exigirChave, cabecalhosOk, Storage.uploadCurriculo, assinaturaMultipart, h(async (req, res) => {
    req.auditInfo = { userId: 'site-carreiras', role: 'integracao', userName: 'Site de Carreiras', tenantId: TENANT, via: 'site', ip: req.ip };
    if (await respostaRepetida(req, res)) return;

    let dados;
    try { dados = JSON.parse(String(req.body.dados || '')); } catch (_) { dados = null; }
    if (!dados || typeof dados !== 'object') throw new RhError('RH_CANDIDATO_INVALIDO', 400, 'Campo "dados" ausente ou inválido.');
    const vaga = await dbGet(`SELECT * FROM rh_vagas WHERE id = ? AND tenant_id = ?`, [String(dados.vaga_id || ''), TENANT]);
    if (!vaga) throw new RhError('RH_VAGA_NAO_ENCONTRADA', 404, 'Vaga não encontrada.');
    const vencida = await dbGet(`SELECT 1 AS x FROM rh_vagas WHERE id = ? AND expira_em IS NOT NULL AND expira_em < CURRENT_DATE`, [vaga.id]);
    if (vencida) vaga.situacao = 'vencida'; // conta como fechada, igual à lista pública

    let r;
    try {
        r = await Cand.criarComCurriculo(db, {
            tenantId: TENANT, vaga, dados, arquivo: req.file || null, origem: 'site', autorId: null,
            idempotencyKey: req.rhChave, origemRef: dados.origem_ref, fechadaVaiProBanco: true,
        });
    } catch (e) {
        // dois reenvios simultâneos com a mesma chave: o segundo devolve o id do primeiro
        if (e instanceof RhError && e.code === 'RH_CANDIDATURA_DUPLICADA' && await respostaRepetida(req, res)) return;
        throw e;
    }
    const { candidatura: cdt, candidato, soBancoTalentos } = r;
    // migração (exportar_para_erp) manda enviar_email:false: o candidato já recebeu a confirmação do site
    if (dados.enviar_email !== false) try {
        const m = soBancoTalentos ? await Emails.bancoTalentosVagaEncerrada(candidato, vaga) : await Emails.candidaturaRecebida(candidato, vaga);
        await Cand.inserirEvento(db, TENANT, cdt.id, { tipo: 'email_enviado', texto: `Confirmação de recebimento (${m.mode})`, autor_id: null });
    } catch (e) { console.warn('[rh-integracao] e-mail de recebimento falhou:', e.message); }
    await auditar(req, 'RH_CANDIDATO_CRIADO', 'rh_candidaturas', cdt.id, { vaga: vaga.id, candidato: candidato.id, origem: 'site', origem_ref: cdt.origem_ref || undefined,
        so_banco_talentos: soBancoTalentos || undefined });
    res.status(201).json({ success: true, data: { id: cdt.id, banco_talentos: soBancoTalentos || undefined } });
}));

// Painel RH do site: mesmas rotas de vaga da Fase 1, agindo como o usuário do ERP.
router.use(assinaturaJson, h(async (req, res, next) => {
    if (!ROTAS_PAINEL.test(req.path)) throw new RhError('RH_ROTA_INEXISTENTE', 404, 'Rota não disponível pela integração.');
    const u = await Integ.resolverAtor(db, req.headers['x-rh-ator']);
    if (!u) throw new RhError('RH_ATOR_SEM_CONTA', 403, 'Peça ao administrador para criar seu acesso no ERP com este e-mail.');
    req.auditInfo = { userId: u.id, role: u.role, userName: u.nome || '', tenantId: TENANT, via: 'site', ip: req.ip };
    req.tenantId = TENANT;

    // Importação do site (exportar_para_erp): a mesma origem_ref não cria outra vaga.
    if (req.method === 'POST' && req.path === '/vagas' && req.body && req.body.origem_ref) {
        const ref = String(req.body.origem_ref).slice(0, 120);
        const existe = await dbGet(`SELECT id FROM rh_vagas WHERE tenant_id = ? AND origem_ref = ?`, [TENANT, ref]);
        if (existe) {
            const v = await carregarVaga(req, existe.id);
            return res.status(200).json({ success: true, data: vagaPublica(req.auditInfo, v), existente: true });
        }
        req.rhOrigemRef = ref;
    }
    rhRouter(req, res, next);
}));

router.use((req, res) => res.status(404).json({ success: false, error: 'Rota não disponível pela integração.', code: 'RH_ROTA_INEXISTENTE' }));

module.exports = router;
