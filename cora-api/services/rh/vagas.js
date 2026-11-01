/**
 * Vagas do RH: validação dos campos e máquina de estados (spec 3A).
 */
const { RhError } = require('./errors');
const { isRhStaff, isSuperAdmin, ehGestor, podeAprovarVaga } = require('./permissoes');

const SITUACOES = ['rascunho', 'em_aprovacao', 'ajustes_solicitados', 'aberta', 'pausada', 'preenchida', 'encerrada', 'rejeitada'];
const TIPOS_CONTRATO = ['CLT', 'PJ', 'Estagio', 'Freelancer'];
const MODALIDADES = ['presencial', 'remoto', 'hibrido'];
const SALARIO_TIPOS = ['a_combinar', 'valor', 'pretensao'];
const EDITAVEIS = ['rascunho', 'ajustes_solicitados'];

const staffOuGestor = (a, v) => isRhStaff(a) || ehGestor(a, v);
const staff = (a) => isRhStaff(a);
const aprovador = (a, v) => podeAprovarVaga(a, v);

// acao: { de: [...situações], para, quem(auditInfo, vaga), motivo: obrigatório?, campos(agora, auditInfo, motivo) }
const ACOES_VAGA = {
    enviar: { de: ['rascunho', 'ajustes_solicitados'], para: 'em_aprovacao', quem: staffOuGestor },
    aprovar: { de: ['em_aprovacao'], para: 'aberta', quem: aprovador,
        campos: (agora, a) => ({ aprovada_por: a.userId, aprovada_em: agora, publicada_em: agora, motivo_ajuste: null }) },
    pedir_ajustes: { de: ['em_aprovacao'], para: 'ajustes_solicitados', quem: aprovador, motivo: true,
        campos: (agora, a, motivo) => ({ motivo_ajuste: motivo }) },
    rejeitar: { de: ['em_aprovacao'], para: 'rejeitada', quem: aprovador, motivo: true,
        campos: (agora, a, motivo) => ({ motivo_ajuste: motivo }) },
    pausar: { de: ['aberta'], para: 'pausada', quem: staff },
    reabrir: { de: ['pausada'], para: 'aberta', quem: staff },
    encerrar: { de: ['aberta', 'pausada'], para: 'encerrada', quem: staff, campos: (agora) => ({ encerrada_em: agora }) },
    marcar_preenchida: { de: ['aberta', 'pausada'], para: 'preenchida', quem: staff, campos: (agora) => ({ encerrada_em: agora }) },
    // acesso total do superadmin: volta a publicar uma vaga encerrada, preenchida ou rejeitada
    reativar: { de: ['encerrada', 'preenchida', 'rejeitada'], para: 'aberta', quem: (a) => isSuperAdmin(a),
        campos: (agora, a) => ({ encerrada_em: null, motivo_ajuste: null, aprovada_por: a.userId, aprovada_em: agora, publicada_em: agora }) },
};

/**
 * @returns {{ situacao: string, campos: object }}  campos extras a gravar junto da nova situação
 */
function transicaoVaga(vaga, acao, auditInfo, { motivo } = {}) {
    const regra = Object.prototype.hasOwnProperty.call(ACOES_VAGA, acao) ? ACOES_VAGA[acao] : null;
    if (!regra || !regra.de.includes(vaga.situacao)) {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Ação não permitida: a vaga está "${vaga.situacao}".`);
    }
    if (!regra.quem(auditInfo, vaga)) {
        throw new RhError('RH_SEM_PERMISSAO', 403, 'Você não tem permissão para esta ação na vaga.');
    }
    const m = String(motivo || '').trim();
    if (regra.motivo && !m) throw new RhError('RH_VAGA_INVALIDA', 400, 'Informe o motivo.');
    const agora = new Date().toISOString();
    return { situacao: regra.para, campos: regra.campos ? regra.campos(agora, auditInfo, m.slice(0, 2000)) : {} };
}

function texto(v, max) {
    if (v === undefined || v === null) return null;
    const s = String(v).trim();
    return s ? s.slice(0, max) : null;
}

/**
 * Valida e normaliza os campos de uma vaga. Com { parcial: true } (edição), só os campos enviados.
 * @returns {{ campos: object }}
 */
function validarDadosVaga(body, { parcial = false } = {}) {
    const b = body || {};
    const erro = (msg) => { throw new RhError('RH_VAGA_INVALIDA', 400, msg); };
    const tem = (k) => Object.prototype.hasOwnProperty.call(b, k);
    const c = {};

    if (!parcial || tem('titulo')) {
        const t = String(b.titulo || '').trim();
        if (!t) erro('Informe o título da vaga.');
        if (t.length > 150) erro('Título com no máximo 150 caracteres.');
        c.titulo = t;
    }
    if (!parcial || tem('descricao')) {
        const d = String(b.descricao || '').trim();
        if (!d) erro('Informe a descrição da vaga.');
        c.descricao = d.slice(0, 10000);
    }
    if (!parcial || tem('tipo_contrato')) {
        if (!TIPOS_CONTRATO.includes(b.tipo_contrato)) erro('Tipo de contrato inválido.');
        c.tipo_contrato = b.tipo_contrato;
    }
    if (tem('modalidade') || !parcial) {
        const m = b.modalidade || 'presencial';
        if (!MODALIDADES.includes(m)) erro('Modalidade inválida.');
        c.modalidade = m;
    }
    if (tem('salario_tipo') || !parcial) {
        const s = b.salario_tipo || 'a_combinar';
        if (!SALARIO_TIPOS.includes(s)) erro('Informação salarial inválida.');
        c.salario_tipo = s;
    }
    if (tem('quantidade') || !parcial) {
        const q = b.quantidade === undefined || b.quantidade === '' ? 1 : Number(b.quantidade);
        if (!Number.isInteger(q) || q < 1 || q > 50) erro('Quantidade de vagas entre 1 e 50.');
        c.quantidade = q;
    }
    if (tem('expira_em')) {
        const e = String(b.expira_em || '').trim();
        if (e) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(e) || isNaN(Date.parse(e))) erro('Data de expiração inválida.');
            if (e < new Date().toISOString().slice(0, 10)) erro('A data de expiração precisa ser futura.');
        }
        c.expira_em = e || null;
    }
    for (const [k, max] of [['requisitos', 5000], ['beneficios', 5000], ['area', 100], ['local', 100], ['salario_valor', 80]]) {
        if (tem(k)) c[k] = texto(b[k], max);
    }
    if (tem('gestor_id')) c.gestor_id = texto(b.gestor_id, 64);
    return { campos: c };
}

module.exports = { SITUACOES, TIPOS_CONTRATO, MODALIDADES, EDITAVEIS, ACOES_VAGA, transicaoVaga, validarDadosVaga };
