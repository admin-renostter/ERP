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
const Colab = require('../services/rh/colaboradores');
const Cert = require('../services/rh/certificacoes');
const Desempenho = require('../services/rh/desempenho');
const Retencao = require('../services/rh/retencao');
const Contratos = require('../services/rh/contratos');
const Texto = require('../services/rh/textoContrato');
const abrirCifrado = (v) => { try { return v ? require('../crypto').decrypt(v) : ''; } catch (_) { return ''; } };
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

const SQL_DA_EMPRESA = `(EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.usuario_id = u.id AND tu.tenant_id = ? AND COALESCE(tu.ativo, 1) = 1)
    OR (? = 'tnt_default' AND NOT EXISTS (SELECT 1 FROM tenant_users t2 WHERE t2.usuario_id = u.id)))`;
async function conferirUsuario(id, rotulo, req) {
    if (!id) return;
    const t = req ? tenantOf(req) : 'tnt_default';
    const u = await dbGet(`SELECT u.id FROM usuarios u WHERE u.id = ? AND ${SQL_DA_EMPRESA}`, [id, t, t]);
    if (!u) throw new RhError('RH_USUARIO_INEXISTENTE', 400, `${rotulo} não encontrado nesta empresa.`);
}

router.post('/vagas', soStaff, h(async (req, res) => {
    const { campos } = validarDadosVaga(req.body);
    await conferirUsuario(campos.gestor_id, 'Gestor', req);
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
    await conferirUsuario(campos.gestor_id, 'Gestor', req);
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

// ─────────────────────────── colaboradores (Fase 3) ───────────────────────────
const SQL_COLAB = `SELECT c.*, COALESCE(g.name, g.nome) AS gestor_nome, COALESCE(u.ativo, 1) AS usuario_ativo
                   FROM rh_colaboradores c LEFT JOIN usuarios g ON g.id = c.gestor_id LEFT JOIN usuarios u ON u.id = c.usuario_id`;

/** Colaborador do tenant que o usuário pode ver; senão 404 (não revela que existe). */
async function carregarColaborador(req, id) {
    const c = await dbGet(`${SQL_COLAB} WHERE c.id = ? AND c.tenant_id = ?`, [id, tenantOf(req)]);
    if (!c || !Colab.podeVerColaborador(req.auditInfo, c)) throw new RhError('RH_COLABORADOR_NAO_ENCONTRADO', 404, 'Colaborador não encontrado.');
    return c;
}
const fichaPublica = (req, c) => Colab.fichaPara(req.auditInfo, c);
const ehAdmin = (req) => ['admin', 'superadmin'].includes(req.auditInfo && req.auditInfo.role);

router.get('/colaboradores', h(async (req, res) => {
    const where = ['c.tenant_id = ?'];
    const params = [tenantOf(req)];
    if (!isRhStaff(req.auditInfo)) { where.push('c.gestor_id = ?'); params.push(req.auditInfo.userId); }
    if (req.query.situacao && Colab.SITUACOES_COLAB.includes(req.query.situacao)) { where.push('c.situacao = ?'); params.push(req.query.situacao); }
    const busca = String(req.query.busca || '').trim().toLowerCase();
    if (busca) { where.push(`LOWER(c.nome || ' ' || COALESCE(c.cargo, '') || ' ' || COALESCE(c.area, '')) LIKE ?`); params.push('%' + busca + '%'); }
    const rows = await dbAll(`${SQL_COLAB} WHERE ${where.join(' AND ')} ORDER BY c.nome LIMIT 1000`, params);
    res.json({ success: true, data: rows.map(Colab.colaboradorLista) });
}));

router.get('/colaboradores/:id', h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const ficha = fichaPublica(req, c);
    if (Colab.podeVerSensivel(req.auditInfo)) {
        ficha.arquivos = await dbAll(`SELECT id, categoria, nome_original, mime, tamanho, enviado_por, created_at FROM rh_arquivos
            WHERE dono_tipo = 'colaborador' AND dono_id = ? AND removido_em IS NULL ORDER BY created_at DESC`, [c.id]);
        const ids = ficha.arquivos.map((a) => a.id);
        ficha.ultimosAcessos = ids.length ? await dbAll(
            `SELECT l.user_name, l.created_at, l.ip_address, a.nome_original FROM logs_auditoria l JOIN rh_arquivos a ON a.id = l.entidade_id
             WHERE l.acao = 'RH_ARQUIVO_ABERTO' AND l.entidade_id IN (${ids.map(() => '?').join(',')}) ORDER BY l.created_at DESC LIMIT 20`, ids) : [];
    }
    if (ehAdmin(req) && c.situacao === 'desligado') ficha.pode_excluir = !(await Contratos.bloqueioExclusao(db, c));
    res.json({ success: true, data: ficha });
}));

// Excluir a ficha de uma contratação desfeita (Admin/Super Admin). Nada que tenha virado vínculo pode ser excluído.
router.delete('/colaboradores/:id', soStaff, h(async (req, res) => {
    if (!ehAdmin(req)) throw new RhError('RH_SEM_PERMISSAO', 403, 'Só Admin ou Super Admin exclui fichas.');
    const c = await carregarColaborador(req, req.params.id);
    const r = await Contratos.excluirFicha(db, { colaborador: c });
    await auditar(req, 'RH_COLABORADOR_EXCLUIDO', 'rh_colaboradores', c.id, { arquivos: r.arquivos, motivo: 'contratacao_desfeita' });
    res.json({ success: true, data: { excluido: true, arquivos: r.arquivos } });
}));

router.patch('/colaboradores/:id', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    if (c.situacao === 'desligado') throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'Colaborador desligado não pode ser editado.');
    const { campos } = Colab.validarDadosColaborador(req.body, { parcial: true });
    if (c.usuario_id) {
        // o acesso já existe: e-mail e perfil mudam na tela de Usuários
        if (campos.perfil_erp !== undefined && campos.perfil_erp !== c.perfil_erp) throw new RhError('RH_COLABORADOR_INVALIDO', 409, 'O acesso ao ERP já foi criado: mude o perfil em Usuários.');
        if (campos.email !== undefined && (campos.email || '') !== (c.email || '')) throw new RhError('RH_COLABORADOR_INVALIDO', 409, 'O acesso ao ERP já foi criado: mude o e-mail em Usuários.');
        delete campos.perfil_erp; delete campos.email;
    }
    if (campos.perfil_erp && ['admin', 'rh'].includes(campos.perfil_erp) && !ehAdmin(req)) {
        throw new RhError('RH_SEM_PERMISSAO', 403, 'Só Admin ou Super Admin definem acesso Admin ou RH.');
    }
    if (campos.gestor_id && !(await dbGet(`SELECT id FROM usuarios WHERE id = ?`, [campos.gestor_id]))) {
        throw new RhError('RH_COLABORADOR_INVALIDO', 400, 'Gestor não encontrado.');
    }
    if (campos.cpf_cifrado && await Colab.cpfEmUso(db, { tenantId: tenantOf(req), cpfCifrado: campos.cpf_cifrado, cpfFinal: campos.cpf_final, excetoId: c.id })) {
        throw new RhError('RH_CPF_DUPLICADO', 409, 'Este CPF já pertence a outro colaborador.');
    }
    // contrato já enviado: tipo de contrato não muda por aqui (cancele ou use "Corrigir e reenviar")
    const aberto = await dbGet(`SELECT * FROM rh_contratos WHERE colaborador_id = ? AND situacao IN ('rascunho', 'aguardando_aprovacao', 'enviando', 'enviado')
        ORDER BY created_at DESC LIMIT 1`, [c.id]);
    if (aberto && campos.tipo_contrato && campos.tipo_contrato !== c.tipo_contrato && ['enviando', 'enviado'].includes(aberto.situacao)) {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'O contrato já foi enviado para assinatura: cancele a contratação para mudar o tipo de contrato.');
    }
    const cols = Object.keys(campos);
    const avisos = {};
    if (cols.length) {
        await dbRun(`UPDATE rh_colaboradores SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [...cols.map((k) => campos[k]), c.id]);
        await auditar(req, 'RH_COLABORADOR_EDITADO', 'rh_colaboradores', c.id, { campos: cols.map((k) => k.replace('_cifrado', '')) });
        // o cadastro do candidato acompanha (o erro não volta numa recontratação ou convite)
        avisos.candidato = await Contratos.sincronizarCandidato(db, { colaborador: c, campos, tenantId: tenantOf(req) });
        // contrato ainda não enviado: o PDF é refeito com os dados novos
        if (aberto) avisos.contrato = await Contratos.aposEdicao(db, { contrato: aberto, campos, autorId: req.auditInfo.userId });
        // dado que consta no contrato assinado mudou: o contrato fica desatualizado até um termo aditivo
        const alterados = Texto.camposContratuaisAlterados(c, campos, abrirCifrado);
        if (alterados.length && await Contratos.contratoBaseAssinado(db, c.id)) {
            await dbRun(`UPDATE rh_colaboradores SET contrato_pendencias = ? WHERE id = ?`, [Texto.juntarPendencias(c.contrato_pendencias, alterados), c.id]);
            avisos.contrato_desatualizado = alterados.map((k) => Texto.ROTULO_PENDENCIA[k]);
        }
    }
    res.json({ success: true, data: fichaPublica(req, await carregarColaborador(req, c.id)), avisos });
}));

router.post('/colaboradores/:id/cpf', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    if (!c.cpf_cifrado) throw new RhError('RH_CPF_AUSENTE', 404, 'CPF não informado.');
    await auditar(req, 'RH_CPF_VISUALIZADO', 'rh_colaboradores', c.id, {});
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { cpf: require('../crypto').decrypt(c.cpf_cifrado) } });
}));

// Conclui a admissão (nesta fase, manual; na 3b vem do contrato assinado): ativa e cria/vincula o usuário do ERP.
router.post('/colaboradores/:id/ativar', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const { usuarioId, conviteEmail } = await Colab.ativarColaborador(db, { colaborador: c, autorId: req.auditInfo.userId, tenantId: tenantOf(req), permitirPrivilegiado: ehAdmin(req) });
    await auditar(req, 'RH_COLABORADOR_ATIVADO', 'rh_colaboradores', c.id, { usuario: usuarioId, conviteEmail });
    res.json({ success: true, data: fichaPublica(req, await carregarColaborador(req, c.id)), conviteEmail });
}));

router.post('/colaboradores/:id/situacao', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const para = String((req.body && req.body.situacao) || '');
    if (!['ativo', 'afastado', 'ferias'].includes(para)) throw new RhError('RH_COLABORADOR_INVALIDO', 400, 'Situação inválida (ativo, afastado ou férias).');
    if (!['ativo', 'afastado', 'ferias'].includes(c.situacao)) throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Colaborador "${c.situacao}" não muda por aqui.`);
    await dbRun(`UPDATE rh_colaboradores SET situacao = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [para, c.id]);
    await auditar(req, 'RH_COLABORADOR_SITUACAO', 'rh_colaboradores', c.id, { de: c.situacao, para });
    res.json({ success: true, data: fichaPublica(req, await carregarColaborador(req, c.id)) });
}));

// Desligamento (spec 3E): usuário do ERP desativado e sessões revogadas na hora.
router.post('/colaboradores/:id/desligar', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    if (c.situacao === 'desligado') throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'Colaborador já desligado.');
    const b = req.body || {};
    const motivo = String(b.motivo || '').trim().slice(0, 2000);
    const dataDeslig = String(b.data || '').trim() || new Date().toISOString().slice(0, 10);
    if (!motivo) throw new RhError('RH_COLABORADOR_INVALIDO', 400, 'Informe o motivo do desligamento.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataDeslig) || isNaN(Date.parse(dataDeslig))) throw new RhError('RH_COLABORADOR_INVALIDO', 400, 'Data de desligamento inválida.');
    if (c.usuario_id) {
        const u = await dbGet(`SELECT role FROM usuarios WHERE id = ?`, [c.usuario_id]);
        if (u && ['admin', 'superadmin'].includes(u.role) && req.auditInfo.role !== 'superadmin') {
            throw new RhError('RH_SEM_PERMISSAO', 403, 'Só o Super Admin desliga quem tem acesso Admin.');
        }
        // primeiro o acesso (se falhar, nada muda e dá para tentar de novo); depois a ficha
        await dbRun(`UPDATE usuarios SET ativo = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [c.usuario_id]);
        await require('../services/JWTBlacklistService').revokeAllForUser(c.usuario_id, 'desligamento', req.auditInfo.userId);
    }
    await dbRun(`UPDATE rh_colaboradores SET situacao = 'desligado', desligamento = ?, motivo_desligamento = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [dataDeslig, motivo, c.id]);
    await auditar(req, 'RH_DESLIGADO', 'rh_colaboradores', c.id, { data: dataDeslig, usuario: c.usuario_id || null });
    res.json({ success: true, data: fichaPublica(req, await carregarColaborador(req, c.id)) });
}));

// Documentos privados do colaborador (spec 4B): PDF/JPG/PNG até 10 MB; só RH/Admin/Super Admin.
const COLS_ARQ = 'id, categoria, nome_original, mime, tamanho, enviado_por, created_at';
router.get('/colaboradores/:id/arquivos', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    res.json({ success: true, data: await dbAll(`SELECT ${COLS_ARQ} FROM rh_arquivos WHERE dono_tipo = 'colaborador' AND dono_id = ?
        AND removido_em IS NULL ORDER BY created_at DESC`, [c.id]) });
}));

router.post('/colaboradores/:id/arquivos', soStaff, Storage.uploadDocumento, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const categoria = String((req.body && req.body.categoria) || '');
    if (!Colab.CATEGORIAS_DOC.includes(categoria)) throw new RhError('RH_ARQUIVO_INVALIDO', 400, 'Categoria de documento inválida.');
    if (!req.file) throw new RhError('RH_ARQUIVO_INVALIDO', 400, 'Escolha o arquivo.');
    Storage.validarArquivo(req.file.buffer, categoria, Storage.LIMITE_DOCUMENTO);
    const arq = await Storage.salvarArquivo(db, {
        buffer: req.file.buffer, nomeOriginal: req.file.originalname, categoria, donoTipo: 'colaborador', donoId: c.id,
        tenantId: tenantOf(req), enviadoPor: req.auditInfo.userId, limiteBytes: Storage.LIMITE_DOCUMENTO,
    });
    await auditar(req, 'RH_ARQUIVO_ENVIADO', 'rh_arquivos', arq.id, { dono: c.id, categoria });
    res.status(201).json({ success: true, data: await dbGet(`SELECT ${COLS_ARQ} FROM rh_arquivos WHERE id = ?`, [arq.id]) });
}));

router.delete('/arquivos/:id', soStaff, h(async (req, res) => {
    const a = await dbGet(`SELECT id, dono_tipo, dono_id, caminho, categoria FROM rh_arquivos WHERE id = ? AND tenant_id = ? AND removido_em IS NULL`,
        [req.params.id, tenantOf(req)]);
    if (!a || a.dono_tipo !== 'colaborador') throw new RhError('RH_ARQUIVO_NAO_ENCONTRADO', 404, 'Arquivo não encontrado.');
    // some da ficha, mas o arquivo fica guardado pelo prazo legal (spec 5); o descarte é da rotina de retenção (Fase 5)
    await dbRun(`UPDATE rh_arquivos SET removido_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [a.id]);
    await auditar(req, 'RH_ARQUIVO_REMOVIDO', 'rh_arquivos', a.id, { dono: a.dono_id, categoria: a.categoria });
    res.json({ success: true, data: { id: a.id } });
}));

// ─────────────────────────── certificações (Fase 4) ───────────────────────────
const SQL_CERT = `SELECT id, colaborador_id, tipo, nome_outro, numero, emitida_em, valida_ate, arquivo_id, created_at, updated_at FROM rh_certificacoes`;
const certPublica = (row) => Cert.certificacaoPublica(row, Cert.hojeBrasil());

async function carregarCertificacao(req, id) {
    const c = await dbGet(`${SQL_CERT} WHERE id = ? AND tenant_id = ?`, [id, tenantOf(req)]);
    if (!c) throw new RhError('RH_CERTIFICACAO_NAO_ENCONTRADA', 404, 'Certificação não encontrada.');
    await carregarColaborador(req, c.colaborador_id); // 404 se não pode ver o colaborador
    return c;
}
async function conferirArquivoCert(arquivoId, colaboradorId) {
    if (!arquivoId) return;
    const a = await dbGet(`SELECT id FROM rh_arquivos WHERE id = ? AND dono_tipo = 'colaborador' AND dono_id = ? AND removido_em IS NULL`, [arquivoId, colaboradorId]);
    if (!a) throw new RhError('RH_CERTIFICACAO_INVALIDA', 400, 'O arquivo precisa ser um documento deste colaborador.');
}

router.get('/colaboradores/:id/certificacoes', h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const rows = await dbAll(`${SQL_CERT} WHERE colaborador_id = ? ORDER BY valida_ate NULLS LAST, tipo`, [c.id]);
    const staff = isRhStaff(req.auditInfo);
    // gestor vê tipo e validade, sem número nem arquivo (documentos são só do RH)
    res.json({ success: true, data: rows.map(certPublica).map((x) => (staff ? x : { ...x, numero: undefined, arquivo_id: undefined })) });
}));

router.post('/colaboradores/:id/certificacoes', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const { campos } = Cert.validarCertificacao(req.body);
    await conferirArquivoCert(campos.arquivo_id, c.id);
    const id = newId('cer');
    const cols = Object.keys(campos);
    await dbRun(`INSERT INTO rh_certificacoes (id, tenant_id, colaborador_id, ${cols.join(', ')}) VALUES (?, ?, ?, ${cols.map(() => '?').join(', ')})`,
        [id, tenantOf(req), c.id, ...cols.map((k) => campos[k])]);
    await auditar(req, 'RH_CERTIFICACAO_CRIADA', 'rh_certificacoes', id, { colaborador: c.id, tipo: campos.tipo, valida_ate: campos.valida_ate || null });
    res.status(201).json({ success: true, data: certPublica(await dbGet(`${SQL_CERT} WHERE id = ?`, [id])) });
}));

router.patch('/certificacoes/:id', soStaff, h(async (req, res) => {
    const atual = await carregarCertificacao(req, req.params.id);
    const { campos } = Cert.validarCertificacao({ tipo: atual.tipo, nome_outro: atual.nome_outro, ...(req.body || {}) }, { parcial: true });
    delete campos.tipo; // tipo não muda depois de criado
    if (campos.nome_outro === atual.nome_outro) delete campos.nome_outro;
    await conferirArquivoCert(campos.arquivo_id, atual.colaborador_id);
    const sets = Object.keys(campos).map((k) => `${k} = ?`);
    const vals = Object.keys(campos).map((k) => campos[k]);
    // nova validade: os alertas recomeçam
    if (campos.valida_ate !== undefined && (campos.valida_ate || null) !== Cert.isoData(atual.valida_ate)) {
        sets.push('alerta_30_em = NULL', 'alerta_7_em = NULL', 'alerta_0_em = NULL');
    }
    if (sets.length) {
        await dbRun(`UPDATE rh_certificacoes SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [...vals, atual.id]);
        await auditar(req, 'RH_CERTIFICACAO_EDITADA', 'rh_certificacoes', atual.id, { campos: Object.keys(campos) });
    }
    res.json({ success: true, data: certPublica(await dbGet(`${SQL_CERT} WHERE id = ?`, [atual.id])) });
}));

router.delete('/certificacoes/:id', soStaff, h(async (req, res) => {
    const atual = await carregarCertificacao(req, req.params.id);
    await dbRun(`DELETE FROM rh_certificacoes WHERE id = ?`, [atual.id]);
    await auditar(req, 'RH_CERTIFICACAO_REMOVIDA', 'rh_certificacoes', atual.id, { colaborador: atual.colaborador_id, tipo: atual.tipo });
    res.json({ success: true, data: { id: atual.id } });
}));

// Aviso no despacho (spec 4A): técnico com NR-10/NR-35 vencida. Sem bloqueio; a justificativa vai para a auditoria.
const PODE_ATRIBUIR = new Set(['superadmin', 'admin', 'rh', 'tech', 'tecnico']);
const podeAtribuir = (req, res, next) => (PODE_ATRIBUIR.has(req.auditInfo && req.auditInfo.role)
    ? next() : res.status(403).json({ success: false, error: 'Sem permissão.', code: 'RH_SEM_PERMISSAO' }));

async function nrVencidas(tenantId, usuarioId) {
    const rows = await dbAll(`SELECT ce.tipo, ce.valida_ate FROM rh_certificacoes ce JOIN rh_colaboradores co ON co.id = ce.colaborador_id
        WHERE co.usuario_id = ? AND co.tenant_id = ? AND co.situacao <> 'desligado' AND ce.tipo IN ('NR10', 'NR35')`, [usuarioId, tenantId]);
    const hoje = Cert.hojeBrasil();
    return rows.filter((r) => Cert.situacaoCertificacao(r.valida_ate, hoje).situacao === 'vencida')
        .map((r) => ({ tipo: r.tipo, valida_ate: Cert.isoData(r.valida_ate) }));
}

router.get('/tecnicos/:usuarioId/nr-vencidas', podeAtribuir, h(async (req, res) => {
    res.json({ success: true, data: { vencidas: await nrVencidas(tenantOf(req), req.params.usuarioId) } });
}));

router.post('/atribuicoes-nr-vencida', podeAtribuir, h(async (req, res) => {
    const b = req.body || {};
    const justificativa = String(b.justificativa || '').trim().slice(0, 1000);
    if (justificativa.length < 10) throw new RhError('RH_JUSTIFICATIVA_CURTA', 400, 'Explique em pelo menos 10 caracteres por que atribuir mesmo assim.');
    const tecnico = String(b.tecnico_id || '').slice(0, 64);
    const vencidas = await nrVencidas(tenantOf(req), tecnico);
    if (!vencidas.length) throw new RhError('RH_SEM_NR_VENCIDA', 400, 'Este técnico não tem NR-10/NR-35 vencida.');
    await auditar(req, 'RH_ATRIBUICAO_COM_NR_VENCIDA', 'chamado', String(b.chamado_id || '').slice(0, 64) || null,
        { tecnico, tipos: vencidas.map((v) => v.tipo), justificativa });
    res.status(201).json({ success: true, data: { registrado: true } });
}));

// ─────────────────────────── desempenho (Fase 4) ───────────────────────────
function diasDoPeriodo(req) {
    const p = String(req.query.periodo || 'mes');
    if (!Desempenho.PERIODOS[p]) throw new RhError('RH_PERIODO_INVALIDO', 400, 'Período inválido (mes, trimestre ou 12m).');
    return Desempenho.PERIODOS[p];
}

router.get('/colaboradores/:id/desempenho', h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const dias = diasDoPeriodo(req);
    res.json({ success: true, data: await Desempenho.indicadores(db, { usuarioId: c.usuario_id, colaboradorId: c.id, dias }) });
}));

// Detalhe de um número: os chamados que o compõem (só os do técnico deste colaborador)
router.get('/colaboradores/:id/desempenho/chamados', h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const ids = String(req.query.ids || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 500);
    if (!c.usuario_id || !ids.length) return res.json({ success: true, data: [] });
    const rows = await dbAll(`SELECT c.id, c.numero, c.titulo, c.status, c.prioridade, c.data_abertura, c.data_conclusao, cl.nome AS cliente
        FROM chamados c LEFT JOIN clientes cl ON cl.id = c.cliente_id
        WHERE c.tecnico_id = ? AND COALESCE(c.deleted, 0) = 0 AND COALESCE(c.tenant_id, 'tnt_default') = ?
          AND c.id IN (${ids.map(() => '?').join(',')}) ORDER BY c.data_abertura DESC`, [c.usuario_id, tenantOf(req), ...ids]);
    res.json({ success: true, data: rows });
}));

router.get('/desempenho/equipe', soStaff, h(async (req, res) => {
    const dias = diasDoPeriodo(req);
    const cols = await dbAll(`SELECT id, nome, cargo, usuario_id FROM rh_colaboradores
        WHERE tenant_id = ? AND usuario_id IS NOT NULL AND situacao IN ('ativo', 'afastado', 'ferias') ORDER BY nome`, [tenantOf(req)]);
    const data = [];
    for (const c of cols) {
        const i = await Desempenho.indicadores(db, { usuarioId: c.usuario_id, colaboradorId: c.id, dias });
        data.push({ colaborador_id: c.id, nome: c.nome, cargo: c.cargo, concluidos: i.concluidos.n, tempoMedioHoras: i.tempoMedioHoras,
            slaPct: i.sla.pct, csat: i.csat.media, csatN: i.csat.n, reaberturasPct: i.reaberturas.pct, certEmDia: i.certificacoes.emDia, certTotal: i.certificacoes.total });
    }
    res.json({ success: true, data });
}));

// ─────────────────────────── candidatos e LGPD (Fase 5) ───────────────────────────
const soAdmin = (req, res, next) => (ehAdmin(req) ? next() : res.status(403).json({ success: false, error: 'Só Admin ou Super Admin.', code: 'RH_SEM_PERMISSAO' }));
const soSuper = (req, res, next) => (req.auditInfo && req.auditInfo.role === 'superadmin'
    ? next() : res.status(403).json({ success: false, error: 'Só o Super Admin.', code: 'RH_SEM_PERMISSAO' }));
/** Termo de busca para LIKE ... ESCAPE '\\' (o usuário não consegue usar % e _ como coringa). */
const termoLike = (t) => '%' + String(t).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
const auditarDe = (req) => (acao, entidade, id, det) => auditar(req, acao, entidade, id, det);

router.get('/candidatos', soStaff, h(async (req, res) => {
    const busca = String(req.query.busca || '').trim().toLowerCase();
    if (busca.length < 2) return res.json({ success: true, data: [] });
    const rows = await dbAll(`SELECT p.id, p.nome, p.email, p.banco_talentos, p.reter_ate, p.anonimizado_em, p.created_at,
            (SELECT COUNT(*) FROM rh_candidaturas c WHERE c.candidato_id = p.id) AS candidaturas
        FROM rh_candidatos p WHERE p.tenant_id = ? AND p.anonimizado_em IS NULL AND (LOWER(p.nome) LIKE ? ESCAPE '\\' OR LOWER(p.email) LIKE ? ESCAPE '\\')
        ORDER BY p.nome LIMIT 50`, [tenantOf(req), termoLike(busca), termoLike(busca)]);
    res.json({ success: true, data: rows.map((r) => ({ ...r, email: mascararEmail(r.email), reter_ate: Cert.isoData(r.reter_ate), candidaturas: Number(r.candidaturas) })) });
}));

// Pedido do titular: cópia dos dados (JSON)
router.get('/candidatos/:id/exportar', soStaff, h(async (req, res) => {
    const p = await dbGet(`SELECT id, nome, email, telefone, cidade, linkedin, banco_talentos, consentimento_em, consentimento_versao, reter_ate, created_at
        FROM rh_candidatos WHERE id = ? AND tenant_id = ? AND anonimizado_em IS NULL`, [req.params.id, tenantOf(req)]);
    if (!p) throw new RhError('RH_CANDIDATO_NAO_ENCONTRADO', 404, 'Candidato não encontrado.');
    const cdts = await dbAll(`SELECT c.id, v.titulo AS vaga, c.etapa, c.origem, c.origem_ref, c.mensagem, c.curriculo_texto, c.motivo_reprovacao,
            c.nota_aderencia, c.created_at, c.etapa_desde
        FROM rh_candidaturas c JOIN rh_vagas v ON v.id = c.vaga_id WHERE c.candidato_id = ? ORDER BY c.created_at`, [p.id]);
    for (const c of cdts) {
        c.eventos = await dbAll(`SELECT tipo, etapa_de, etapa_para, texto, nota, entrevista_em, entrevista_local, created_at FROM rh_eventos WHERE candidatura_id = ? ORDER BY created_at`, [c.id]);
        c.arquivos = await dbAll(`SELECT categoria, nome_original, mime, tamanho, created_at FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id = ? AND removido_em IS NULL`, [c.id]);
    }
    await auditar(req, 'RH_CANDIDATO_EXPORTADO', 'rh_candidatos', p.id, { candidaturas: cdts.length });
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="dados-candidato-${p.id}.json"`, 'Cache-Control': 'no-store' });
    res.send(JSON.stringify({ geradoEm: new Date().toISOString(), candidato: { ...p, reter_ate: Cert.isoData(p.reter_ate) }, candidaturas: cdts }, null, 2));
}));

// Pedido do titular: exclusão (anonimização imediata)
router.post('/candidatos/:id/anonimizar', soAdmin, h(async (req, res) => {
    const p = await dbGet(`SELECT id FROM rh_candidatos WHERE id = ? AND tenant_id = ?`, [req.params.id, tenantOf(req)]);
    if (!p) throw new RhError('RH_CANDIDATO_NAO_ENCONTRADO', 404, 'Candidato não encontrado.');
    const r = await Retencao.anonimizarCandidato(db, { candidatoId: p.id, motivo: 'pedido_titular', autorId: req.auditInfo.userId, auditar: auditarDe(req) });
    res.json({ success: true, data: r });
}));

router.get('/lgpd/retencao', soAdmin, h(async (req, res) => {
    const d = await Retencao.rodarRetencao(db, { simular: true, tenantId: tenantOf(req) });
    const ids = [...d.vencidos, ...(d.proximos || [])].map((x) => x.candidato_id);
    const nomes = ids.length ? Object.fromEntries((await dbAll(`SELECT id, nome FROM rh_candidatos WHERE tenant_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
        [tenantOf(req), ...ids])).map((r) => [r.id, r.nome])) : {};
    const comNome = (x) => ({ candidato_id: x.candidato_id, reter_ate: x.reter_ate, nome: nomes[x.candidato_id] || '' });
    res.json({ success: true, data: { avaliados: d.avaliados, vencidos: d.vencidos.map(comNome), proximos: (d.proximos || []).map(comNome) } });
}));

router.post('/lgpd/retencao/rodar', soSuper, h(async (req, res) => {
    const r = await Retencao.rodarRetencao(db, { autorId: req.auditInfo.userId, auditar: auditarDe(req), tenantId: tenantOf(req) });
    res.json({ success: true, data: { avaliados: r.avaliados, anonimizados: r.anonimizados } });
}));

// Banco de talentos (spec 3C): só quem consentiu, dentro do prazo e não anonimizado.
// parâmetros: tenant, hoje (Brasília)
const SQL_BANCO = `FROM rh_candidatos p WHERE p.tenant_id = ? AND p.banco_talentos = 1 AND p.consentimento_em IS NOT NULL
    AND p.anonimizado_em IS NULL AND (p.reter_ate IS NULL OR p.reter_ate >= ?)`;

router.get('/banco-talentos', soStaff, h(async (req, res) => {
    const busca = String(req.query.busca || '').trim().toLowerCase();
    const area = String(req.query.area || '').trim().toLowerCase();
    const params = [tenantOf(req), Cert.hojeBrasil()];
    let filtro = '';
    if (busca) {
        filtro += ` AND (LOWER(p.nome) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM rh_candidaturas c WHERE c.candidato_id = p.id AND LOWER(COALESCE(c.curriculo_texto, '')) LIKE ? ESCAPE '\\'))`;
        params.push(termoLike(busca), termoLike(busca));
    }
    if (area) {
        filtro += ` AND EXISTS (SELECT 1 FROM rh_candidaturas c JOIN rh_vagas v ON v.id = c.vaga_id WHERE c.candidato_id = p.id AND LOWER(COALESCE(v.area, '')) = ?)`;
        params.push(area);
    }
    const rows = await dbAll(`SELECT p.id, p.nome, p.email, p.cidade, p.consentimento_em, p.reter_ate,
            (SELECT STRING_AGG(DISTINCT v.titulo, ', ') FROM rh_candidaturas c JOIN rh_vagas v ON v.id = c.vaga_id WHERE c.candidato_id = p.id) AS vagas
        ${SQL_BANCO}${filtro} ORDER BY p.consentimento_em DESC LIMIT 100`, params);
    // em quais vagas a pessoa já está (o convite mostra "já participa" ou "reativar")
    const ids = rows.map((r) => r.id);
    const part = ids.length ? await dbAll(`SELECT candidato_id, vaga_id, etapa FROM rh_candidaturas WHERE candidato_id IN (${ids.map(() => '?').join(',')})`, ids) : [];
    res.json({ success: true, data: rows.map((r) => ({ ...r, email: mascararEmail(r.email), reter_ate: Cert.isoData(r.reter_ate),
        participacoes: part.filter((x) => x.candidato_id === r.id).map((x) => ({ vaga_id: x.vaga_id, etapa: x.etapa })) })) });
}));

router.post('/banco-talentos/:candidatoId/convidar', soStaff, h(async (req, res) => {
    const p = await dbGet(`SELECT p.* ${SQL_BANCO} AND p.id = ?`, [tenantOf(req), Cert.hojeBrasil(), req.params.candidatoId]);
    if (!p) throw new RhError('RH_CANDIDATO_NAO_ENCONTRADO', 404, 'Candidato não está no banco de talentos.');
    const vaga = await carregarVaga(req, String((req.body && req.body.vaga_id) || ''));
    if (vaga.situacao !== 'aberta') throw new RhError('RH_VAGA_FECHADA', 409, 'Esta vaga não está aberta para candidaturas.');
    // já tem candidatura nesta vaga: encerrada (reprovada, desistiu, excluída) é reativada; em andamento ou contratada, avisa
    const ja = await dbGet(`SELECT id, etapa FROM rh_candidaturas WHERE vaga_id = ? AND candidato_id = ?`, [vaga.id, p.id]);
    if (ja) {
        if (['reprovado', 'desistiu', 'excluido'].includes(ja.etapa)) {
            const u = await dbRun(`UPDATE rh_candidaturas SET etapa = 'recebido', etapa_desde = CURRENT_TIMESTAMP, motivo_reprovacao = NULL, updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND etapa = ?`, [ja.id, ja.etapa]);
            if (!u.changes) throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'A candidatura mudou enquanto você agia. Recarregue a página.');
            await Cand.inserirEvento(db, tenantOf(req), ja.id, { tipo: 'etapa', etapa_de: ja.etapa, etapa_para: 'recebido',
                texto: 'Candidatura reativada pelo banco de talentos', autor_id: req.auditInfo.userId });
            await auditar(req, 'RH_BANCO_TALENTOS_CONVITE', 'rh_candidaturas', ja.id, { candidato: p.id, vaga: vaga.id, reativada: ja.etapa });
            return res.status(200).json({ success: true, data: { id: ja.id, reativada: true } });
        }
        const ROT = { recebido: 'Recebido', triagem: 'Triagem', entrevista: 'Entrevista', teste_tecnico: 'Teste técnico', proposta: 'Proposta', contratado: 'Contratado' };
        throw new RhError('RH_CANDIDATURA_DUPLICADA', 409, `Esta pessoa já participa desta vaga (etapa "${ROT[ja.etapa] || ja.etapa}"). Abra o quadro da vaga para acompanhar.`);
    }
    const anterior = await dbGet(`SELECT curriculo_arquivo_id, curriculo_texto FROM rh_candidaturas WHERE candidato_id = ?
        ORDER BY (curriculo_arquivo_id IS NULL), created_at DESC LIMIT 1`, [p.id]);
    const cdt = await Cand.criarCandidatura(db, {
        tenantId: tenantOf(req), vaga, candidato: p, origem: 'banco_talentos', autorId: req.auditInfo.userId,
        curriculoTexto: anterior && anterior.curriculo_texto,
    });
    // cópia do currículo para a nova candidatura (cada candidatura é dona do seu arquivo)
    if (anterior && anterior.curriculo_arquivo_id) {
        try {
            const { buffer, arquivo } = await Storage.lerArquivo(db, { id: anterior.curriculo_arquivo_id, tenantId: tenantOf(req) });
            const novo = await Storage.salvarArquivo(db, { buffer, nomeOriginal: arquivo.nome_original, categoria: 'curriculo',
                donoTipo: 'candidatura', donoId: cdt.id, tenantId: tenantOf(req), enviadoPor: req.auditInfo.userId });
            await Cand.vincularCurriculo(db, cdt.id, novo.id);
        } catch (e) { console.warn('[rh] convite: currículo anterior indisponível:', e.message); }
    }
    await auditar(req, 'RH_BANCO_TALENTOS_CONVITE', 'rh_candidaturas', cdt.id, { candidato: p.id, vaga: vaga.id });
    res.status(201).json({ success: true, data: { id: cdt.id } });
}));

// ─────────────────────────── contratos (Fase 3b) ───────────────────────────
const COLS_CONTRATO = `id, colaborador_id, candidatura_id, template_slug, tipo, situacao, pdf_arquivo_id, assinado_arquivo_id, autentique_link,
    enviado_em, assinado_em, aprovado_por, ultimo_lembrete_em, erro, created_at, updated_at, origem_id, aditivo_numero, texto_editado_em,
    CASE WHEN html_personalizado IS NULL THEN 0 ELSE 1 END AS personalizado`;

async function carregarContrato(req, id) {
    const c = await dbGet(`SELECT * FROM rh_contratos WHERE id = ? AND tenant_id = ?`, [id, tenantOf(req)]);
    if (!c) throw new RhError('RH_CONTRATO_NAO_ENCONTRADO', 404, 'Contrato não encontrado.');
    await carregarColaborador(req, c.colaborador_id);
    return c;
}

// Contrato da ficha: o que está em andamento; senão o último assinado (contrato ou aditivo); senão o mais recente.
// Junto: histórico (contrato + aditivos) e dados da ficha que mudaram depois da assinatura.
router.get('/colaboradores/:id/contrato', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const todos = await dbAll(`SELECT ${COLS_CONTRATO}, texto_editado_por FROM rh_contratos WHERE colaborador_id = ? ORDER BY created_at DESC`, [c.id]);
    const ctr = todos.find((x) => Contratos.ABERTAS.includes(x.situacao)) || todos.find((x) => x.situacao === 'assinado') || todos[0];
    if (!ctr) return res.json({ success: true, data: null });
    let editadoPor = null;
    if (ctr.texto_editado_por) {
        const u = await dbGet(`SELECT COALESCE(name, nome) AS nome FROM usuarios WHERE id = ?`, [ctr.texto_editado_por]);
        editadoPor = u ? u.nome : null;
    }
    const historico = todos.filter((x) => x.situacao === 'assinado' || Contratos.ABERTAS.includes(x.situacao) || x.tipo === 'aditivo').map((x) => ({
        id: x.id, tipo: x.tipo, situacao: x.situacao, aditivo_numero: x.aditivo_numero, assinado_em: x.assinado_em, created_at: x.created_at,
        assinado_arquivo_id: x.assinado_arquivo_id, pdf_arquivo_id: x.pdf_arquivo_id }));
    const { texto_editado_por, ...publico } = ctr;
    res.json({ success: true, data: { ...publico, personalizado: Number(ctr.personalizado) === 1, editado_por_nome: editadoPor, historico,
        pendencias: Texto.lerPendencias(c.contrato_pendencias), base_assinado: !!todos.find((x) => x.situacao === 'assinado' && x.tipo !== 'aditivo') } });
}));

// Texto do contrato para o editor (campos automáticos com os valores atuais da ficha)
router.get('/contratos/:id/texto', soStaff, h(async (req, res) => {
    const ctr = await carregarContrato(req, req.params.id);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await Contratos.textoParaEdicao(db, { contrato: ctr }) });
}));

// Salvar o texto editado: refaz o PDF; contrato já enviado → cancela o pedido de assinatura (precisa confirmar)
router.put('/contratos/:id/texto', soStaff, h(async (req, res) => {
    const ctr = await carregarContrato(req, req.params.id);
    const b = req.body || {};
    if (typeof b.html !== 'string') throw new RhError('RH_TEXTO_INVALIDO', 400, 'Envie o texto do contrato.');
    const r = await Contratos.salvarTexto(db, { contrato: ctr, html: b.html, autorId: req.auditInfo.userId, autorNome: req.auditInfo.userName,
        confirmarCancelamento: b.confirmar_cancelamento === true });
    res.json({ success: true, data: await dbGet(`SELECT ${COLS_CONTRATO} FROM rh_contratos WHERE id = ?`, [r.contrato.id]), cancelou_assinatura: r.cancelouAssinatura });
}));

// Voltar ao modelo padrão (descarta o texto personalizado)
router.delete('/contratos/:id/texto', soStaff, h(async (req, res) => {
    const ctr = await carregarContrato(req, req.params.id);
    const atual = await Contratos.restaurarModelo(db, { contrato: ctr, autorId: req.auditInfo.userId, autorNome: req.auditInfo.userName });
    res.json({ success: true, data: await dbGet(`SELECT ${COLS_CONTRATO} FROM rh_contratos WHERE id = ?`, [atual.id]) });
}));

// "Alterar contrato" (depois de assinado): cria o termo aditivo
router.post('/colaboradores/:id/aditivo', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const ctr = await Contratos.criarAditivo(db, { colaborador: c, tenantId: tenantOf(req), autorId: req.auditInfo.userId });
    res.status(201).json({ success: true, data: await dbGet(`SELECT ${COLS_CONTRATO} FROM rh_contratos WHERE id = ?`, [ctr.id]) });
}));

// "Não precisa de aditivo": o RH conferiu que a mudança na ficha não altera o contrato (ex.: correção de digitação)
router.delete('/colaboradores/:id/contrato/pendencias', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    const lista = Texto.lerPendencias(c.contrato_pendencias);
    await dbRun(`UPDATE rh_colaboradores SET contrato_pendencias = NULL WHERE id = ?`, [c.id]);
    if (lista.length) await auditar(req, 'RH_CONTRATO_PENDENCIAS_DISPENSADAS', 'rh_colaboradores', c.id, { campos: lista.map((p) => p.campo) });
    res.json({ success: true, data: { dispensadas: lista.length } });
}));

// Contrato manual (ex.: colaborador contratado antes da Fase 3b, ou depois de um recusado)
router.post('/colaboradores/:id/contrato', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    if (c.situacao !== 'em_admissao') throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'Contrato automático só para colaborador em admissão.');
    const aberto = await dbGet(`SELECT id FROM rh_contratos WHERE colaborador_id = ? AND situacao IN ('rascunho', 'aguardando_aprovacao', 'enviando', 'enviado')`, [c.id]);
    if (aberto) throw new RhError('RH_CONTRATO_EXISTENTE', 409, 'Já existe um contrato em andamento para este colaborador.');
    const ctr = await Contratos.criarRascunho(db, { colaborador: c, candidaturaId: c.candidatura_id, tenantId: tenantOf(req) });
    if (!ctr) throw new RhError('RH_CONTRATO_SEM_MODELO', 400, 'Não há modelo automático para este tipo de contrato.');
    res.status(201).json({ success: true, data: ctr });
}));

router.post('/contratos/:id/gerar', soStaff, h(async (req, res) => {
    const ctr = await Contratos.gerarPdf(db, { contrato: await carregarContrato(req, req.params.id), autorId: req.auditInfo.userId });
    await auditar(req, 'RH_CONTRATO_GERADO', 'rh_contratos', ctr.id, { colaborador: ctr.colaborador_id, modelo: ctr.template_slug });
    res.json({ success: true, data: await dbGet(`SELECT ${COLS_CONTRATO} FROM rh_contratos WHERE id = ?`, [ctr.id]) });
}));

// Aviso de e-mail possivelmente digitado errado (antes de enviar o contrato)
router.get('/colaboradores/:id/conferir-email', soStaff, h(async (req, res) => {
    const c = await carregarColaborador(req, req.params.id);
    if (!c.email) return res.json({ success: true, data: { suspeito: true, motivo: 'Colaborador sem e-mail.' } });
    res.json({ success: true, data: { email: c.email, ...(await require('../services/rh/conferirEmail').conferirEmail(c.email)) } });
}));

router.post('/contratos/:id/enviar', soStaff, h(async (req, res) => {
    const ctr = await carregarContrato(req, req.params.id);
    const eu = await dbGet(`SELECT id, COALESCE(name, nome) AS nome, email FROM usuarios WHERE id = ?`, [req.auditInfo.userId]);
    const r = await Contratos.enviar(db, { contrato: ctr, aprovador: eu || { id: req.auditInfo.userId, nome: req.auditInfo.userName }, aprovadorEhAdmin: ehAdmin(req),
        revisado: !!(req.body && req.body.revisado === true) });
    await auditar(req, 'RH_CONTRATO_ENVIADO', 'rh_contratos', ctr.id, { colaborador: ctr.colaborador_id, signatarios: r.signatarios.length });
    res.json({ success: true, data: await dbGet(`SELECT ${COLS_CONTRATO} FROM rh_contratos WHERE id = ?`, [ctr.id]) });
}));

// Corrigir e reenviar: cancela o documento na Autentique e envia de novo com os dados atuais da ficha
router.post('/contratos/:id/reenviar', soStaff, h(async (req, res) => {
    const ctr = await carregarContrato(req, req.params.id);
    const eu = await dbGet(`SELECT id, COALESCE(name, nome) AS nome, email FROM usuarios WHERE id = ?`, [req.auditInfo.userId]);
    const r = await Contratos.reenviar(db, { contrato: ctr, aprovador: eu || { id: req.auditInfo.userId, nome: req.auditInfo.userName },
        aprovadorEhAdmin: ehAdmin(req), autorId: req.auditInfo.userId });
    await auditar(req, 'RH_CONTRATO_ENVIADO', 'rh_contratos', ctr.id, { colaborador: ctr.colaborador_id, signatarios: r.signatarios.length, reenvio: true });
    res.json({ success: true, data: await dbGet(`SELECT ${COLS_CONTRATO} FROM rh_contratos WHERE id = ?`, [ctr.id]) });
}));

// Conferir na Autentique (ex.: as duas pessoas assinaram e o aviso não chegou)
router.post('/contratos/:id/verificar', soStaff, h(async (req, res) => {
    const ctr = await carregarContrato(req, req.params.id);
    const r = await Contratos.verificarNaAutentique(db, { contrato: ctr });
    res.json({ success: true, data: { ...r, contrato: await dbGet(`SELECT ${COLS_CONTRATO} FROM rh_contratos WHERE id = ?`, [ctr.id]) } });
}));

// Cancelar (antes de assinar): desfaz a contratação como na recusa, sem evento para o n8n
router.post('/contratos/:id/cancelar', soStaff, h(async (req, res) => {
    const ctr = await carregarContrato(req, req.params.id);
    const r = await Contratos.desfazer(db, { contrato: ctr, situacao: 'cancelado', autorId: req.auditInfo.userId });
    if (r.resultado !== 'cancelado') throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Contrato "${ctr.situacao}" não pode ser cancelado.`);
    res.json({ success: true, data: r });
}));

// O técnico vê as próprias certificações (somente leitura).
router.get('/minhas-certificacoes', h(async (req, res) => {
    const rows = await dbAll(`SELECT ce.id, ce.colaborador_id, ce.tipo, ce.nome_outro, ce.numero, ce.emitida_em, ce.valida_ate, ce.created_at, ce.updated_at
        FROM rh_certificacoes ce JOIN rh_colaboradores co ON co.id = ce.colaborador_id
        WHERE co.usuario_id = ? AND co.tenant_id = ? AND co.situacao <> 'desligado' ORDER BY ce.valida_ate NULLS LAST`, [req.auditInfo.userId, tenantOf(req)]);
    res.json({ success: true, data: rows.map(certPublica) });
}));

// ─────────────────────────── equipe (para escolher gestor/entrevistador) ───────────────────────────
// Só nome e perfil: o RH não precisa (e não deve) ver contatos da equipe por aqui.
router.get('/equipe', soStaff, h(async (req, res) => {
    // só a equipe desta empresa (sem vínculo em tenant_users = usuário legado da empresa padrão)
    const t = tenantOf(req);
    const rows = await dbAll(
        `SELECT u.id, COALESCE(u.name, u.nome, u.email) AS name, u.role FROM usuarios u
         WHERE COALESCE(u.ativo, 1) = 1 AND u.role <> 'cliente' AND u.excluido_em IS NULL
           AND (EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.usuario_id = u.id AND tu.tenant_id = ? AND COALESCE(tu.ativo, 1) = 1)
                OR (? = 'tnt_default' AND NOT EXISTS (SELECT 1 FROM tenant_users t2 WHERE t2.usuario_id = u.id)))
         ORDER BY 2`, [t, t]);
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
         WHERE c.vaga_id = ? AND c.tenant_id = ? AND p.anonimizado_em IS NULL ORDER BY c.created_at DESC`,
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

// Contratação (Fase 3): candidatura → colaborador em admissão. O usuário do ERP só nasce na ativação.
router.post('/candidaturas/:id/contratar', soStaff, h(async (req, res) => {
    const c = await carregarCandidatura(req, req.params.id);
    const vaga = await dbGet(`SELECT * FROM rh_vagas WHERE id = ?`, [c.vaga_id]);
    const candidato = await dbGet(`SELECT nome, email, telefone FROM rh_candidatos WHERE id = ?`, [c.candidato_id]);
    const { colaborador, vagaPreenchida } = await Colab.contratar(db, {
        candidatura: c, vaga, candidato, dados: req.body || {}, autorId: req.auditInfo.userId, tenantId: tenantOf(req),
    });
    const contrato = await Contratos.criarRascunho(db, { colaborador, candidaturaId: c.id, tenantId: tenantOf(req) });
    await auditar(req, 'RH_CONTRATADO', 'rh_colaboradores', colaborador.id,
        { candidatura: c.id, vaga: vaga.id, cargo: colaborador.cargo, perfil_erp: colaborador.perfil_erp, vagaPreenchida });
    if (vagaPreenchida) avisarVagasMudaram();
    res.status(201).json({ success: true, data: { colaborador: Colab.colaboradorPublico(colaborador, { verSensivel: false }), vagaPreenchida, contrato_id: contrato ? contrato.id : null } });
}));

router.post('/candidaturas/:id/eventos', h(async (req, res) => {
    const c = await carregarCandidatura(req, req.params.id);
    const b = req.body || {};
    await conferirUsuario(b.entrevistadorId, 'Entrevistador', req);
    const ev = await Cand.registrarEvento(db, {
        candidaturaId: c.id, tenantId: c.tenant_id, tipo: b.tipo, texto: b.texto, nota: b.nota,
        entrevistaEm: b.entrevistaEm, entrevistaLocal: b.entrevistaLocal, entrevistadorId: b.entrevistadorId, autorId: req.auditInfo.userId,
    });
    res.status(201).json({ success: true, data: ev });
}));

// ─────────────────────────── arquivos ───────────────────────────
router.get('/arquivos/:id', h(async (req, res) => {
    const meta = await dbGet(`SELECT dono_tipo, dono_id FROM rh_arquivos WHERE id = ? AND tenant_id = ? AND removido_em IS NULL`, [req.params.id, tenantOf(req)]);
    const naoAchou = () => new RhError('RH_ARQUIVO_NAO_ENCONTRADO', 404, 'Arquivo não encontrado.');
    if (!meta) throw naoAchou();
    if (meta.dono_tipo === 'candidatura') {
        try { await carregarCandidatura(req, meta.dono_id); } catch (e) { throw naoAchou(); }
    } else if (meta.dono_tipo === 'colaborador') {
        // documentos do colaborador: só RH/Admin/Super Admin (gestor de área não vê)
        if (!Colab.podeVerSensivel(req.auditInfo)) throw naoAchou();
        try { await carregarColaborador(req, meta.dono_id); } catch (e) { throw naoAchou(); }
    } else throw naoAchou();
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
