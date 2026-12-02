/**
 * Colaboradores do RH (Fase 3) — spec 2 (rh_colaboradores), 3D, 3E, 4B.
 * CPF e salário só existem cifrados no banco (crypto.js, DB_ENCRYPTION_KEY).
 */
const { RhError } = require('./errors');
const { isRhStaff } = require('./permissoes');
const { TIPOS_CONTRATO } = require('./vagas');
const crypto = require('crypto');
const { encrypt, decrypt } = require('../../crypto');

const SITUACOES_COLAB = ['em_admissao', 'ativo', 'afastado', 'ferias', 'desligado'];
const PERFIS_ERP = ['tecnico', 'financeiro', 'rh', 'admin', 'nenhum'];
const CATEGORIAS_DOC = ['contrato', 'contrato_assinado', 'aso', 'documento_identidade', 'comprovante', 'certificado', 'outro'];
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ESTADOS_CIVIS = ['solteiro(a)', 'casado(a)', 'divorciado(a)', 'viúvo(a)', 'união estável', 'separado(a)'];
const CIFRADOS_EXTRA = ['rg', 'pis', 'ctps'];
// campos do contrato por tipo (texto livre, com limite) — guardados em contrato_extras (JSON)
const EXTRAS_CONTRATO = {
    escopo: 1500, prazo: 60, forma_pagamento: 120, cnpj_contratada: 20,
    modalidade: 20, curso: 120, periodo: 60, matricula: 40, instituicao_nome: 150, instituicao_cnpj: 20, instituicao_endereco: 300,
    instituicao_representante: 150, instituicao_email: 200, orientador: 150, supervisor: 150, jornada_diaria: 2, horario: 80,
    vigencia_fim: 10, auxilio_transporte: 80, seguradora: 120, apolice: 60, atividades: 2000,
};

const erro = (msg) => { throw new RhError('RH_COLABORADOR_INVALIDO', 400, msg); };
const txt = (v, max) => { const s = String(v == null ? '' : v).trim(); return s ? s.slice(0, max) : null; };

function validarCpf(cpf) {
    const d = String(cpf || '').replace(/\D/g, '');
    const invalido = () => { throw new RhError('RH_CPF_INVALIDO', 400, 'CPF inválido.'); };
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) invalido();
    for (const n of [9, 10]) {
        let soma = 0;
        for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
        const dv = (soma * 10) % 11 % 10;
        if (dv !== Number(d[n])) invalido();
    }
    return d;
}

function data(v, nome) {
    const s = String(v || '').trim();
    if (!s) return null;
    if (!DATA_RE.test(s) || isNaN(Date.parse(s))) erro(`${nome} inválida (use AAAA-MM-DD).`);
    return s;
}

/** Campos em claro → colunas (CPF/salário cifrados). Com { parcial }, só o que veio. */
function validarDadosColaborador(body, { parcial = false } = {}) {
    const b = body || {};
    const tem = (k) => Object.prototype.hasOwnProperty.call(b, k);
    const c = {};
    if (!parcial || tem('nome')) { c.nome = txt(b.nome, 150); if (!c.nome) erro('Informe o nome.'); }
    if (!parcial || tem('tipo_contrato')) {
        if (!TIPOS_CONTRATO.includes(b.tipo_contrato)) erro('Tipo de contrato inválido.');
        c.tipo_contrato = b.tipo_contrato;
    }
    if (!parcial || tem('admissao')) { c.admissao = data(b.admissao, 'Data de admissão'); if (!c.admissao) erro('Informe a data de admissão.'); }
    if (tem('perfil_erp') || !parcial) {
        const p = b.perfil_erp || 'nenhum';
        if (!PERFIS_ERP.includes(p)) erro('Perfil do ERP inválido.');
        c.perfil_erp = p;
    }
    if (tem('email')) {
        const e = String(b.email || '').trim().toLowerCase();
        if (e && !EMAIL_RE.test(e)) erro('E-mail inválido.');
        c.email = e || null;
    }
    for (const [k, max] of [['telefone', 20], ['cargo', 100], ['area', 100]]) if (tem(k)) c[k] = txt(b[k], max);
    if (tem('gestor_id')) c.gestor_id = txt(b.gestor_id, 64);
    if (tem('cpf') && String(b.cpf || '').trim()) {
        const d = validarCpf(b.cpf);
        c.cpf_cifrado = encrypt(d);
        c.cpf_final = d.slice(-2);
    }
    for (const [k, max] of [['nacionalidade', 60], ['endereco', 300]]) if (tem(k)) c[k] = txt(b[k], max);
    if (tem('estado_civil')) {
        const e = txt(b.estado_civil, 30);
        if (e && !ESTADOS_CIVIS.includes(e)) erro('Estado civil inválido.');
        c.estado_civil = e;
    }
    for (const [k, max] of [['rg', 20], ['pis', 20], ['ctps', 30]]) {
        if (!tem(k)) continue;
        const v = txt(b[k], max);
        if (k === 'pis' && v && String(v).replace(/\D/g, '').length !== 11) erro('PIS/NIS deve ter 11 dígitos.');
        c[k + '_cifrado'] = v ? encrypt(v) : null;
    }
    if (tem('contrato_extras')) {
        const x = b.contrato_extras && typeof b.contrato_extras === 'object' ? b.contrato_extras : {};
        const out = {};
        for (const [k, max] of Object.entries(EXTRAS_CONTRATO)) { const v = txt(x[k], max); if (v) out[k] = v; }
        if (out.instituicao_email && !EMAIL_RE.test(out.instituicao_email)) erro('E-mail da instituição de ensino inválido.');
        if (out.vigencia_fim) out.vigencia_fim = data(out.vigencia_fim, 'Data final do estágio');
        if (out.jornada_diaria && !/^[1-6]$/.test(out.jornada_diaria)) erro('Jornada do estágio: de 1 a 6 horas por dia (Lei 11.788, art. 10).');
        if (out.modalidade && !['obrigatório', 'não obrigatório'].includes(out.modalidade)) erro('Modalidade do estágio inválida.');
        c.contrato_extras = Object.keys(out).length ? JSON.stringify(out) : null;
    }
    // custo da mão de obra e jornada (margem do painel executivo e capacidade da agenda)
    const decimal = (k, rotulo, min, max) => {
        if (!tem(k)) return;
        const bruto = String(b[k] == null ? '' : b[k]).trim().replace(/\./g, (m, i, s) => (s.includes(',') ? '' : m)).replace(',', '.');
        if (!bruto) { c[k] = null; return; }
        const n = Number(bruto);
        if (!Number.isFinite(n) || n < min || n > max) erro(`${rotulo}: número entre ${min} e ${max}.`);
        c[k] = Math.round(n * 100) / 100;
    };
    decimal('jornada_horas_dia', 'Jornada (horas por dia)', 1, 12);
    decimal('custo_extra_mensal', 'Custo extra mensal', 0, 100000);
    decimal('custo_hora_fixo', 'Custo por hora fixo', 0, 10000);
    if (tem('salario')) {
        const s = txt(b.salario, 80);
        c.salario_cifrado = s ? encrypt(s) : null;
    }
    return { campos: c };
}

function colaboradorPublico(row, { verSensivel = false } = {}) {
    const out = { ...row };
    delete out.cpf_cifrado; delete out.salario_cifrado; delete out.cpf_final;
    for (const k of CIFRADOS_EXTRA) delete out[k + '_cifrado'];
    if (!verSensivel) { delete out.contrato_extras; delete out.custo_extra_mensal; delete out.custo_hora_fixo; }
    out.cpf_mascarado = row.cpf_final ? `***.***.***-${row.cpf_final}` : null;
    if (verSensivel) {
        try { out.salario = row.salario_cifrado ? decrypt(row.salario_cifrado) : null; } catch (_) { out.salario = null; }
        for (const k of CIFRADOS_EXTRA) { try { out[k] = row[k + '_cifrado'] ? decrypt(row[k + '_cifrado']) : null; } catch (_) { out[k] = null; } }
        try { out.contrato_extras = row.contrato_extras ? JSON.parse(row.contrato_extras) : {}; } catch (_) { out.contrato_extras = {}; }
    }
    return out;
}

function mascararTelefone(t) {
    const d = String(t || '').replace(/\D/g, '');
    return d.length >= 4 ? `***-${d.slice(-4)}` : (d ? '***' : null);
}
function mascararEmail(e) {
    const [u, dom] = String(e || '').split('@');
    return dom ? `${u.slice(0, 1)}***@${dom}` : null;
}
const INTERNOS = ['usuario_id', 'criado_por', 'candidatura_id', 'motivo_desligamento', 'contrato_pendencias'];

/** Item de lista (spec 5: contatos mascarados em listas; nada sensível). */
function colaboradorLista(row) {
    const out = colaboradorPublico(row, { verSensivel: false });
    out.email = mascararEmail(row.email);
    out.telefone = mascararTelefone(row.telefone);
    for (const k of [...INTERNOS, 'endereco', 'estado_civil', 'nacionalidade']) delete out[k];
    return out;
}

/** Ficha conforme quem vê: staff RH tudo (menos o CPF completo); gestor sem sensíveis nem campos internos. */
function fichaPara(auditInfo, row) {
    const staff = isRhStaff(auditInfo);
    const out = colaboradorPublico(row, { verSensivel: staff });
    if (!staff) { delete out.cpf_mascarado; for (const k of [...INTERNOS, 'endereco', 'estado_civil', 'nacionalidade']) delete out[k]; }
    return out;
}

const podeVerSensivel = (auditInfo) => isRhStaff(auditInfo);
const podeVerColaborador = (auditInfo, col) =>
    isRhStaff(auditInfo) || !!(auditInfo && col && col.gestor_id && col.gestor_id === auditInfo.userId);

const COLUNAS = ['nome', 'cpf_cifrado', 'cpf_final', 'email', 'telefone', 'cargo', 'area', 'tipo_contrato', 'admissao',
    'gestor_id', 'perfil_erp', 'salario_cifrado', 'rg_cifrado', 'pis_cifrado', 'ctps_cifrado', 'nacionalidade', 'estado_civil', 'endereco', 'contrato_extras',
    'jornada_horas_dia', 'custo_extra_mensal', 'custo_hora_fixo'];
const ETAPAS_CONTRATAVEIS = ['entrevista', 'teste_tecnico', 'proposta'];

/** CPF já usado por outro colaborador não desligado? (CPF é cifrado com IV aleatório: compara abrindo os candidatos pelo final) */
async function cpfEmUso(db, { tenantId, cpfCifrado, cpfFinal, excetoId }) {
    if (!cpfCifrado) return false;
    const alvo = decrypt(cpfCifrado);
    const rows = await db.dbAll(`SELECT id, cpf_cifrado FROM rh_colaboradores
        WHERE tenant_id = ? AND cpf_final = ? AND situacao <> 'desligado' AND id <> ?`, [tenantId, cpfFinal, excetoId || '']);
    return rows.some((r) => { try { return decrypt(r.cpf_cifrado) === alvo; } catch (_) { return false; } });
}

/**
 * Candidatura → colaborador "em admissão" (spec 3D). Sem transação no adaptador: grava o colaborador
 * (candidatura_id é UNIQUE) e só então muda a etapa com guarda; se a etapa mudou no meio, desfaz.
 */
async function contratar(db, { candidatura, vaga, candidato, dados, autorId, tenantId }) {
    if (!ETAPAS_CONTRATAVEIS.includes(candidatura.etapa)) {
        if (candidatura.etapa === 'contratado') throw new RhError('RH_JA_CONTRATADO', 409, 'Esta candidatura já foi contratada.');
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Candidatura em "${candidatura.etapa}": contrate a partir de entrevista, teste técnico ou proposta.`);
    }
    const b = { nome: candidato.nome, email: candidato.email, telefone: candidato.telefone, area: vaga.area,
        tipo_contrato: vaga.tipo_contrato, gestor_id: vaga.gestor_id, ...(dados || {}) };
    const { campos } = validarDadosColaborador(b);
    if (await cpfEmUso(db, { tenantId, cpfCifrado: campos.cpf_cifrado, cpfFinal: campos.cpf_final })) {
        throw new RhError('RH_CPF_DUPLICADO', 409, 'Este CPF já pertence a outro colaborador.');
    }
    const id = 'col_' + crypto.randomBytes(6).toString('hex');
    const cols = COLUNAS.filter((k) => campos[k] !== undefined);
    try {
        await db.dbRun(
            `INSERT INTO rh_colaboradores (id, tenant_id, candidatura_id, situacao, criado_por, ${cols.join(', ')})
             VALUES (?, ?, ?, 'em_admissao', ?, ${cols.map(() => '?').join(', ')})`,
            [id, tenantId, candidatura.id, autorId, ...cols.map((k) => campos[k])]);
    } catch (e) {
        if (e && e.code === '23505') throw new RhError('RH_JA_CONTRATADO', 409, 'Esta candidatura já foi contratada.');
        throw e;
    }
    let r;
    try {
        r = await db.dbRun(`UPDATE rh_candidaturas SET etapa = 'contratado', etapa_desde = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND etapa = ?`, [candidatura.id, candidatura.etapa]);
    } catch (e) {
        await db.dbRun(`DELETE FROM rh_colaboradores WHERE id = ?`, [id]).catch(() => {});
        throw e;
    }
    if (!r.changes) {
        await db.dbRun(`DELETE FROM rh_colaboradores WHERE id = ?`, [id]).catch(() => {});
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'A candidatura mudou enquanto você agia. Recarregue a página.');
    }
    const Cand = require('./candidaturas');
    await Cand.inserirEvento(db, tenantId, candidatura.id, { tipo: 'etapa', etapa_de: candidatura.etapa, etapa_para: 'contratado',
        texto: `Contratado — colaborador ${id}`, autor_id: autorId });
    // vaga preenchida quando os contratados chegam à quantidade
    const n = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_candidaturas WHERE vaga_id = ? AND etapa = 'contratado'`, [vaga.id]);
    let vagaPreenchida = false;
    if (Number(n.n) >= Number(vaga.quantidade || 1) && ['aberta', 'pausada'].includes(vaga.situacao)) {
        const u = await db.dbRun(`UPDATE rh_vagas SET situacao = 'preenchida', encerrada_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND situacao IN ('aberta', 'pausada')`, [vaga.id]);
        vagaPreenchida = !!u.changes;
    }
    const colaborador = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [id]);
    return { colaborador, vagaPreenchida };
}

/**
 * Conclui a admissão: ativa e cria/vincula o usuário do ERP (botão "Ativar" e contrato assinado).
 * permitirPrivilegiado: quem age pode liberar acesso Admin/RH (Admin/Super Admin, ou contrato aprovado por um deles).
 */
async function ativarColaborador(db, { colaborador: c, autorId, tenantId, permitirPrivilegiado = false }) {
    if (c.situacao !== 'em_admissao') throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Colaborador já está "${c.situacao}".`);
    let usuarioId = c.usuario_id || null;
    let conviteEmail = null;
    if (['admin', 'rh'].includes(c.perfil_erp) && !permitirPrivilegiado) {
        throw new RhError('RH_SEM_PERMISSAO', 403, 'Acesso Admin ou RH só pode ser liberado por Admin ou Super Admin.');
    }
    if (!usuarioId && c.perfil_erp && c.perfil_erp !== 'nenhum') {
        if (!c.email) throw new RhError('RH_COLABORADOR_INVALIDO', 400, 'Informe o e-mail do colaborador para criar o acesso ao ERP.');
        const UsuarioService = require('../UsuarioService');
        const role = c.perfil_erp === 'tecnico' ? 'tech' : c.perfil_erp;
        const existente = await UsuarioService.buscarPorEmail(c.email);
        if (existente && existente.excluido_em) {
            throw new RhError('RH_USUARIO_EXCLUIDO', 409, 'Este e-mail pertence a um usuário excluído. Restaure-o em "Usuários excluídos".');
        }
        if (existente) {
            // só vincula um acesso do mesmo perfil, nunca Admin/Super Admin, e que não seja de outro colaborador
            const outro = await db.dbGet(`SELECT id, situacao FROM rh_colaboradores WHERE usuario_id = ? AND id <> ?`, [existente.id, c.id]);
            const recontratacao = outro && outro.situacao === 'desligado';
            if (existente.role !== role || ['admin', 'superadmin'].includes(existente.role) || (outro && !recontratacao)) {
                throw new RhError('RH_USUARIO_CONFLITO', 409, 'Já existe um acesso ao ERP com este e-mail e outro perfil (ou de outra pessoa). Ajuste em Usuários ou use outro e-mail.');
            }
            usuarioId = existente.id;
            // a ficha antiga (desligada) fica no histórico, sem o vínculo de acesso
            if (recontratacao) await db.dbRun(`UPDATE rh_colaboradores SET usuario_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [outro.id]);
            // recontratação: o acesso antigo volta a valer (a revogação só derruba tokens antigos)
            if (Number(existente.ativo) === 0) await db.dbRun(`UPDATE usuarios SET ativo = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [existente.id]);
        } else {
            const r = await UsuarioService.criarComConvite({ name: c.nome, email: c.email, role, tenantId, criadoPor: autorId });
            usuarioId = r.usuario.id;
            conviteEmail = r.conviteEmail;
        }
    }
    const u = await db.dbRun(`UPDATE rh_colaboradores SET situacao = 'ativo', usuario_id = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND situacao = 'em_admissao'`, [usuarioId, c.id]);
    if (!u.changes) throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'O colaborador mudou enquanto você agia. Recarregue a página.');
    return { usuarioId, conviteEmail };
}

module.exports = {
    COLUNAS, ETAPAS_CONTRATAVEIS, cpfEmUso, contratar, ativarColaborador,
    SITUACOES_COLAB, PERFIS_ERP, CATEGORIAS_DOC, ESTADOS_CIVIS, EXTRAS_CONTRATO,
    validarCpf, validarDadosColaborador, colaboradorPublico, colaboradorLista, fichaPara, podeVerSensivel, podeVerColaborador,
};
