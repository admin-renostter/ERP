/**
 * Módulo de RH — API interna /api/rh (Fase 1: vagas e recrutamento).
 * Spec: docs/superpowers/specs/2026-10-31-modulo-rh-design.md
 *
 * Acesso: staff (superadmin, admin, rh) vê tudo; gestor de área (gestor_id da vaga)
 * vê só as vagas dele. Vaga que o usuário não pode ver responde 404 (não revela que existe).
 */
const express = require('express');
const crypto = require('crypto');
const { dbAll, dbGet, dbRun } = require('../database');
const { RhError } = require('../services/rh/errors');
const { isRhStaff, isSuperAdmin, podeVerVaga, podeAprovarVaga, ehGestor } = require('../services/rh/permissoes');
const { transicaoVaga, validarDadosVaga, EDITAVEIS, SITUACOES } = require('../services/rh/vagas');
const Cand = require('../services/rh/candidaturas');
const Storage = require('../services/rh/storage');
const Emails = require('../services/rh/emails');
const { mascararEmail } = require('../services/Mailer');
const { avisarVagasMudaram } = require('../services/rh/notificarSite');
const db = { dbAll, dbGet, dbRun };

const router = express.Router();

// ─────────────────────────── utilitários ───────────────────────────
function tenantOf(req) { return req.tenantId || (req.auditInfo && req.auditInfo.tenantId) || 'tnt_default'; }
function newId(prefix) { return prefix + '_' + crypto.randomBytes(6).toString('hex'); }
const autenticado = (req, res, next) => (req.auditInfo && req.auditInfo.userId
    ? next() : res.status(401).json({ success: false, error: 'Não autenticado', code: 'NO_AUTH' }));
const soStaff = (req, res, next) => (isRhStaff(req.auditInfo)
    ? next() : res.status(403).json({ success: false, error: 'Acesso restrito ao RH.', code: 'RH_SEM_PERMISSAO' }));
const h = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => falha(res, e));

function falha(res, e) {
    if (e instanceof RhError) return res.status(e.status).json({ success: false, error: e.message, code: e.code });
    console.error('[rh]', e && e.stack || e);
    return res.status(500).json({ success: false, error: 'Erro interno no módulo de RH.', code: 'RH_ERRO' });
}

async function auditar(req, acao, entidade, entidadeId, detalhes) {
    try {
        await dbRun(
            `INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [req.auditInfo.userId, req.auditInfo.userName || '', acao, entidade, entidadeId,
                JSON.stringify(req.auditInfo.via ? { ...(detalhes || {}), via: req.auditInfo.via } : (detalhes || {})), req.ip || null]
        );
    } catch (e) { console.warn('[rh] auditoria falhou:', e.message); }
}

function permissoesVaga(auditInfo, vaga) {
    const staff = isRhStaff(auditInfo);
    const sup = isSuperAdmin(auditInfo);
    return {
        // superadmin edita em qualquer situação (inclusive vaga aberta, já publicada no site)
        editar: sup || (EDITAVEIS.includes(vaga.situacao) && (staff || ehGestor(auditInfo, vaga))),
        enviar: EDITAVEIS.includes(vaga.situacao) && (staff || ehGestor(auditInfo, vaga)),
        aprovar: vaga.situacao === 'em_aprovacao' && podeAprovarVaga(auditInfo, vaga),
        gerir: staff,
        reativar: sup && ['encerrada', 'preenchida', 'rejeitada'].includes(vaga.situacao),
        excluir: sup,
    };
}

function vagaPublica(auditInfo, v, contagens) {
    return { ...v, quantidade: v.quantidade === null ? null : Number(v.quantidade), contagens: contagens || {}, permissoes: permissoesVaga(auditInfo, v) };
}

const SQL_VAGA = `SELECT v.*, COALESCE(g.name, g.nome) AS gestor_nome
                  FROM rh_vagas v LEFT JOIN usuarios g ON g.id = v.gestor_id`;

/** Carrega a vaga do tenant que o usuário pode ver; senão RhError 404. */
async function carregarVaga(req, id) {
    const v = await dbGet(`${SQL_VAGA} WHERE v.id = ? AND v.tenant_id = ?`, [id, tenantOf(req)]);
    if (!v || !podeVerVaga(req.auditInfo, v)) throw new RhError('RH_VAGA_NAO_ENCONTRADA', 404, 'Vaga não encontrada.');
    return v;
}

async function contagensPorVaga(ids) {
    if (!ids.length) return {};
    const marcas = ids.map(() => '?').join(',');
    const rows = await dbAll(`SELECT vaga_id, etapa, COUNT(*) AS n FROM rh_candidaturas WHERE vaga_id IN (${marcas}) GROUP BY vaga_id, etapa`, ids);
    const out = {};
    for (const r of rows) { (out[r.vaga_id] = out[r.vaga_id] || {})[r.etapa] = Number(r.n); }
    return out;
}

router.use(autenticado);

// ─────────────────────────── vagas ───────────────────────────
router.get('/vagas', h(async (req, res) => {
    const where = ['v.tenant_id = ?'];
    const params = [tenantOf(req)];
    if (!isRhStaff(req.auditInfo) || req.query.minhas === '1') { where.push('v.gestor_id = ?'); params.push(req.auditInfo.userId); }
    if (req.query.situacao && SITUACOES.includes(req.query.situacao)) { where.push('v.situacao = ?'); params.push(req.query.situacao); }
    const rows = await dbAll(`${SQL_VAGA} WHERE ${where.join(' AND ')} ORDER BY v.created_at DESC LIMIT 500`, params);
    const cont = await contagensPorVaga(rows.map((r) => r.id));
    res.json({ success: true, data: rows.map((v) => vagaPublica(req.auditInfo, v, cont[v.id])) });
}));

router.post('/vagas', soStaff, h(async (req, res) => {
    const { campos } = validarDadosVaga(req.body);
    const id = newId('vag');
    // origem_ref só vem da integração com o site (routes/rh-integracao.js), nunca do corpo
    if (req.rhOrigemRef) campos.origem_ref = req.rhOrigemRef;
    const cols = Object.keys(campos);
    await dbRun(
        `INSERT INTO rh_vagas (id, tenant_id, criada_por, situacao, ${cols.join(', ')}) VALUES (?, ?, ?, 'rascunho', ${cols.map(() => '?').join(', ')})`,
        [id, tenantOf(req), req.auditInfo.userId, ...cols.map((k) => campos[k])]
    );
    await auditar(req, 'RH_VAGA_CRIADA', 'rh_vagas', id, { titulo: campos.titulo, origem_ref: campos.origem_ref });
    avisarVagasMudaram(); // sem await: o site limpa o cache; falha não afeta a resposta
    res.status(201).json({ success: true, data: vagaPublica(req.auditInfo, await carregarVaga(req, id)) });
}));

router.get('/vagas/:id', h(async (req, res) => {
    const v = await carregarVaga(req, req.params.id);
    const cont = await contagensPorVaga([v.id]);
    res.json({ success: true, data: vagaPublica(req.auditInfo, v, cont[v.id]) });
}));

router.patch('/vagas/:id', h(async (req, res) => {
    const v = await carregarVaga(req, req.params.id);
    if (!permissoesVaga(req.auditInfo, v).editar) {
        if (!EDITAVEIS.includes(v.situacao)) throw new RhError('RH_TRANSICAO_INVALIDA', 409, `A vaga está "${v.situacao}" e não pode ser editada.`);
        throw new RhError('RH_SEM_PERMISSAO', 403, 'Você não pode editar esta vaga.');
    }
    const { campos } = validarDadosVaga(req.body, { parcial: true });
    if (!isRhStaff(req.auditInfo)) delete campos.gestor_id; // gestor não troca o gestor
    const cols = Object.keys(campos);
    if (cols.length) {
        await dbRun(`UPDATE rh_vagas SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ?`,
            [...cols.map((k) => campos[k]), v.id, tenantOf(req)]);
        await auditar(req, 'RH_VAGA_EDITADA', 'rh_vagas', v.id, { campos: cols });
        avisarVagasMudaram(); // sem await: o site limpa o cache; falha não afeta a resposta
    }
    res.json({ success: true, data: vagaPublica(req.auditInfo, await carregarVaga(req, v.id)) });
}));

router.post('/vagas/:id/acao', h(async (req, res) => {
    const v = await carregarVaga(req, req.params.id);
    const acao = String((req.body && req.body.acao) || '');
    const { situacao, campos } = transicaoVaga(v, acao, req.auditInfo, { motivo: req.body && req.body.motivo });
    const cols = Object.keys(campos);
    // "WHERE situacao = ?" impede que duas ações simultâneas passem pela mesma transição
    const r = await dbRun(
        `UPDATE rh_vagas SET situacao = ?${cols.map((k) => `, ${k} = ?`).join('')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND tenant_id = ? AND situacao = ?`,
        [situacao, ...cols.map((k) => campos[k]), v.id, tenantOf(req), v.situacao]
    );
    if (!r.changes) throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'A vaga mudou enquanto você agia. Recarregue a página.');
    await auditar(req, 'RH_VAGA_' + acao.toUpperCase(), 'rh_vagas', v.id, { de: v.situacao, para: situacao, motivo: campos.motivo_ajuste || undefined });
    avisarVagasMudaram(); // sem await: o site limpa o cache; falha não afeta a resposta
    res.json({ success: true, data: vagaPublica(req.auditInfo, await carregarVaga(req, v.id)) });
}));

router.post('/vagas/:id/duplicar', soStaff, h(async (req, res) => {
    const v = await carregarVaga(req, req.params.id);
    const id = newId('vag');
    const copiar = ['titulo', 'descricao', 'requisitos', 'beneficios', 'area', 'local', 'modalidade', 'tipo_contrato', 'salario_tipo', 'salario_valor', 'quantidade', 'gestor_id'];
    await dbRun(
        `INSERT INTO rh_vagas (id, tenant_id, criada_por, situacao, ${copiar.join(', ')}) VALUES (?, ?, ?, 'rascunho', ${copiar.map(() => '?').join(', ')})`,
        [id, tenantOf(req), req.auditInfo.userId, ...copiar.map((k) => v[k])]
    );
    await auditar(req, 'RH_VAGA_DUPLICADA', 'rh_vagas', id, { origem: v.id });
    avisarVagasMudaram(); // sem await: o site limpa o cache; falha não afeta a resposta
    res.status(201).json({ success: true, data: vagaPublica(req.auditInfo, await carregarVaga(req, id)) });
}));

// Exclusão definitiva (só superadmin): apaga a vaga, as candidaturas, o histórico e os currículos dela.
router.delete('/vagas/:id', h(async (req, res) => {
    if (!isSuperAdmin(req.auditInfo)) throw new RhError('RH_SEM_PERMISSAO', 403, 'Só o Super Admin pode excluir vagas.');
    const v = await carregarVaga(req, req.params.id);
    const cdts = await dbAll(`SELECT id FROM rh_candidaturas WHERE vaga_id = ? AND tenant_id = ?`, [v.id, tenantOf(req)]);
    const ids = cdts.map((c) => c.id);
    let arquivos = [];
    if (ids.length) {
        const marcas = ids.map(() => '?').join(',');
        arquivos = await dbAll(`SELECT id, caminho FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id IN (${marcas})`, ids);
        await dbRun(`DELETE FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id IN (${marcas})`, ids);
    }
    await dbRun(`DELETE FROM rh_vagas WHERE id = ? AND tenant_id = ?`, [v.id, tenantOf(req)]); // candidaturas e eventos vão junto (CASCADE)
    for (const a of arquivos) { try { require('fs').unlinkSync(a.caminho); } catch (_) { /* já não existe */ } }
    await auditar(req, 'RH_VAGA_EXCLUIDA', 'rh_vagas', v.id, { titulo: v.titulo, situacao: v.situacao, candidaturas: ids.length, arquivos: arquivos.length });
    avisarVagasMudaram(); // sem await: o site tira a vaga da lista
    res.json({ success: true, data: { id: v.id, candidaturas: ids.length } });
}));

// ─────────────────────────── equipe (para escolher gestor/entrevistador) ───────────────────────────
// Só nome e perfil: o RH não precisa (e não deve) ver contatos da equipe por aqui.
router.get('/equipe', soStaff, h(async (req, res) => {
    const rows = await dbAll(
        `SELECT id, COALESCE(name, nome, email) AS name, role FROM usuarios
         WHERE COALESCE(ativo, 1) = 1 AND role <> 'cliente' ORDER BY 2`);
    res.json({ success: true, data: rows });
}));

// ─────────────────────────── candidaturas ───────────────────────────
function mascararTelefone(t) {
    const d = String(t || '').replace(/\D/g, '');
    return d.length >= 4 ? `***-${d.slice(-4)}` : (d ? '***' : null);
}

/** Carrega a candidatura do tenant cuja vaga o usuário pode ver; senão 404. */
async function carregarCandidatura(req, id) {
    const c = await dbGet(`SELECT * FROM rh_candidaturas WHERE id = ? AND tenant_id = ?`, [id, tenantOf(req)]);
    if (!c) throw new RhError('RH_CANDIDATURA_NAO_ENCONTRADA', 404, 'Candidatura não encontrada.');
    try { await carregarVaga(req, c.vaga_id); } catch (e) {
        throw new RhError('RH_CANDIDATURA_NAO_ENCONTRADA', 404, 'Candidatura não encontrada.');
    }
    return c;
}

router.get('/vagas/:id/candidaturas', h(async (req, res) => {
    const v = await carregarVaga(req, req.params.id);
    const rows = await dbAll(
        `SELECT c.id, c.etapa, c.etapa_desde, c.nota_aderencia, c.origem, c.created_at,
                p.id AS candidato_id, p.nome, p.email, p.telefone, p.cidade
         FROM rh_candidaturas c JOIN rh_candidatos p ON p.id = c.candidato_id
         WHERE c.vaga_id = ? AND c.tenant_id = ? ORDER BY c.created_at DESC`,
        [v.id, tenantOf(req)]
    );
    res.json({ success: true, data: rows.map((r) => ({
        id: r.id, etapa: r.etapa, etapa_desde: r.etapa_desde, origem: r.origem, created_at: r.created_at,
        nota_aderencia: r.nota_aderencia === null ? null : Number(r.nota_aderencia),
        candidato: { id: r.candidato_id, nome: r.nome, email: mascararEmail(r.email), telefone: mascararTelefone(r.telefone), cidade: r.cidade },
    })) });
}));

router.post('/vagas/:id/candidaturas', soStaff, Storage.uploadCurriculo, h(async (req, res) => {
    const v = await carregarVaga(req, req.params.id);
    const b = req.body || {};
    const { candidatura: cdt, candidato } = await Cand.criarComCurriculo(db, {
        tenantId: tenantOf(req), vaga: v, dados: { nome: b.nome, email: b.email, telefone: b.telefone, cidade: b.cidade, linkedin: b.linkedin, mensagem: b.mensagem },
        arquivo: req.file || null, origem: b.origem === 'indicacao' ? 'indicacao' : 'manual', autorId: req.auditInfo.userId,
    });
    if (b.enviarEmail === '1') {
        const r = await Emails.candidaturaRecebida(candidato, v);
        await Cand.inserirEvento(db, tenantOf(req), cdt.id, { tipo: 'email_enviado', texto: `Confirmação de recebimento (${r.mode})`, autor_id: req.auditInfo.userId });
    }
    await auditar(req, 'RH_CANDIDATO_CRIADO', 'rh_candidaturas', cdt.id, { vaga: v.id, candidato: candidato.id, origem: cdt.origem });
    res.status(201).json({ success: true, data: cdt });
}));

router.get('/candidaturas/:id', h(async (req, res) => {
    const c = await carregarCandidatura(req, req.params.id);
    const candidato = await dbGet(`SELECT id, nome, email, telefone, cidade, linkedin, banco_talentos FROM rh_candidatos WHERE id = ?`, [c.candidato_id]);
    const eventos = await dbAll(
        `SELECT e.*, COALESCE(u.name, u.nome) AS autor_nome, COALESCE(i.name, i.nome) AS entrevistador_nome
         FROM rh_eventos e LEFT JOIN usuarios u ON u.id = e.autor_id LEFT JOIN usuarios i ON i.id = e.entrevistador_id
         WHERE e.candidatura_id = ? ORDER BY e.created_at, e.id`, [c.id]);
    const arquivos = await dbAll(
        `SELECT id, categoria, nome_original, mime, tamanho, created_at FROM rh_arquivos
         WHERE dono_tipo = 'candidatura' AND dono_id = ? AND removido_em IS NULL ORDER BY created_at`, [c.id]);
    const { curriculo_texto, ...resto } = c;
    res.json({ success: true, data: { ...resto, nota_aderencia: c.nota_aderencia === null ? null : Number(c.nota_aderencia), candidato, eventos, arquivos } });
}));

router.post('/candidaturas/:id/etapa', h(async (req, res) => {
    const c = await carregarCandidatura(req, req.params.id);
    const b = req.body || {};
    const atual = await Cand.moverEtapa(db, { candidatura: c, para: b.para, motivo: b.motivo, autorId: req.auditInfo.userId });
    if (b.para === 'reprovado' && b.enviarRetorno === true) {
        const candidato = await dbGet(`SELECT nome, email FROM rh_candidatos WHERE id = ?`, [c.candidato_id]);
        const vaga = await dbGet(`SELECT titulo FROM rh_vagas WHERE id = ?`, [c.vaga_id]);
        const r = await Emails.retornoCandidato(candidato, vaga);
        await Cand.inserirEvento(db, c.tenant_id, c.id, { tipo: 'email_enviado', texto: `Retorno ao candidato (${r.mode})`, autor_id: req.auditInfo.userId });
    }
    await auditar(req, 'RH_ETAPA_MOVIDA', 'rh_candidaturas', c.id, { de: c.etapa, para: atual.etapa });
    const { curriculo_texto, ...resto } = atual;
    res.json({ success: true, data: resto });
}));

router.post('/candidaturas/:id/eventos', h(async (req, res) => {
    const c = await carregarCandidatura(req, req.params.id);
    const b = req.body || {};
    const ev = await Cand.registrarEvento(db, {
        candidaturaId: c.id, tenantId: c.tenant_id, tipo: b.tipo, texto: b.texto, nota: b.nota,
        entrevistaEm: b.entrevistaEm, entrevistaLocal: b.entrevistaLocal, entrevistadorId: b.entrevistadorId, autorId: req.auditInfo.userId,
    });
    res.status(201).json({ success: true, data: ev });
}));

// ─────────────────────────── arquivos ───────────────────────────
router.get('/arquivos/:id', h(async (req, res) => {
    const meta = await dbGet(`SELECT dono_tipo, dono_id FROM rh_arquivos WHERE id = ? AND tenant_id = ? AND removido_em IS NULL`, [req.params.id, tenantOf(req)]);
    if (!meta || meta.dono_tipo !== 'candidatura') throw new RhError('RH_ARQUIVO_NAO_ENCONTRADO', 404, 'Arquivo não encontrado.');
    try { await carregarCandidatura(req, meta.dono_id); } catch (e) {
        throw new RhError('RH_ARQUIVO_NAO_ENCONTRADO', 404, 'Arquivo não encontrado.');
    }
    const { buffer, arquivo } = await Storage.lerArquivo(db, { id: req.params.id, tenantId: tenantOf(req) });
    await auditar(req, 'RH_ARQUIVO_ABERTO', 'rh_arquivos', arquivo.id, { dono: meta.dono_id, categoria: arquivo.categoria });
    const nome = encodeURIComponent(arquivo.nome_original || 'arquivo');
    res.set({
        'Content-Type': arquivo.mime,
        'Content-Disposition': `attachment; filename*=UTF-8''${nome}`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
    });
    res.send(buffer);
}));

module.exports = router;
module.exports._internos = { carregarVaga, auditar, tenantOf, newId, falha, h, soStaff, vagaPublica };
