/**
 * Custo/hora e jornada de cada técnico, a partir da ficha do RH (rh_colaboradores.usuario_id).
 *
 * Ordem de prioridade do custo/hora:
 *   1) custo/hora fixo na ficha (PJ, freelancer, acordo especial);
 *   2) salário do RH (texto cifrado, ex.: "R$ 3.500,00") × (1 + encargos do tipo de contrato)
 *      + custo extra mensal (benefícios, carro, ferramentas), dividido pelas horas do mês;
 *   3) padrão da empresa (CUSTO_HORA_TECNICO, em Configurações do sistema).
 * Horas do mês = HORAS_MES_TECNICO (padrão 220, CLT 44 h/semana) proporcional à jornada da ficha
 * (ex.: jornada de 6 h → 220 × 6/8 = 165 h).
 * Parâmetros (Configurações do sistema): ENCARGOS_CLT_PCT (80), ENCARGOS_OUTROS_PCT (0),
 * HORAS_MES_TECNICO (220), CUSTO_EXTRA_MENSAL_PADRAO (0).
 * O salário nunca sai daqui: só o custo/hora calculado (usado na margem e na tela do Super Admin).
 */
const { decrypt } = require('../crypto');
const Config = require('../config');

// numero finito ou o padrao (dados da ficha do RH; as variaveis de ambiente vao por Config.numero)
const num = (v, padrao) => { const n = Number(v); return Number.isFinite(n) ? n : padrao; };
const parametros = () => ({
    encargosClt: Config.numero('ENCARGOS_CLT_PCT'),
    encargosOutros: Config.numero('ENCARGOS_OUTROS_PCT'),
    horasMes: Config.numero('HORAS_MES_TECNICO') || Config.padrao('HORAS_MES_TECNICO'),
    extraPadrao: Config.numero('CUSTO_EXTRA_MENSAL_PADRAO'),
    padrao: Config.numero('CUSTO_HORA_TECNICO'),
    jornadaPadrao: Config.numero('AGENDA_HORAS_DIA'),
});

/** "R$ 3.500,00", "3500", "3.500", "3500.50 + comissão" → 3500 / 3500.5; sem número → null. */
function lerSalario(texto) {
    if (texto == null) return null;
    const m = String(texto).match(/\d[\d.,]*/);
    if (!m) return null;
    let s = m[0].replace(/[.,]$/, '');
    const ultVirg = s.lastIndexOf(','), ultPonto = s.lastIndexOf('.');
    if (ultVirg > ultPonto) s = s.replace(/\./g, '').replace(',', '.');                 // 3.500,00
    else if (ultPonto > ultVirg && /\.\d{3}$/.test(s) && ultVirg < 0) s = s.replace(/\./g, ''); // 3.500
    else s = s.replace(/,/g, '');                                                         // 3,500.50
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? n : null;
}

function calcular(col, p = parametros()) {
    const jornada = num(col && col.jornada_horas_dia, null);
    const horasMes = jornada ? p.horasMes * jornada / 8 : p.horasMes;
    const fixo = num(col && col.custo_hora_fixo, 0);
    if (fixo > 0) return { custo_hora: Math.round(fixo * 100) / 100, origem: 'fixo', jornada };
    let salario = null;
    if (col && col.salario_cifrado) { try { salario = lerSalario(decrypt(col.salario_cifrado)); } catch (_) { salario = null; } }
    if (salario) {
        const enc = col.tipo_contrato === 'CLT' ? p.encargosClt : p.encargosOutros;
        const extra = col.custo_extra_mensal != null && col.custo_extra_mensal !== '' ? num(col.custo_extra_mensal, 0) : p.extraPadrao;
        const mensal = salario * (1 + enc / 100) + extra;
        return { custo_hora: Math.round((mensal / horasMes) * 100) / 100, origem: 'rh', jornada };
    }
    return { custo_hora: p.padrao, origem: 'padrao', jornada };
}

/** Map usuario_id → { custo_hora, origem, jornada } para os colaboradores ligados a usuário do ERP. */
async function porUsuario(db, tenant) {
    const linhas = await db.dbAll(`SELECT usuario_id, tipo_contrato, salario_cifrado, jornada_horas_dia, custo_extra_mensal, custo_hora_fixo
        FROM rh_colaboradores WHERE usuario_id IS NOT NULL AND situacao <> 'desligado' AND COALESCE(tenant_id, 'tnt_default') = ?`, [tenant]);
    const p = parametros();
    return new Map(linhas.map((l) => [l.usuario_id, calcular(l, p)]));
}

/** Custo/hora de um técnico (mapa já carregado); sem ficha → padrão. */
function custoDe(mapa, usuarioId) {
    const x = usuarioId && mapa.get(usuarioId);
    return x ? x.custo_hora : parametros().padrao;
}

/** Jornada (horas/dia, seg-sex) de um técnico; sem ficha ou sem jornada → padrão da empresa. */
function jornadaDe(mapa, usuarioId) {
    const x = usuarioId && mapa.get(usuarioId);
    return x && x.jornada ? x.jornada : parametros().jornadaPadrao;
}

/** Lista para a tela do Super Admin: técnicos ativos, com custo/hora e de onde veio (sem salário). */
async function listar(db, tenant) {
    const tecs = await db.dbAll(`SELECT u.id, COALESCE(u.name, u.nome) AS nome, r.cargo, r.tipo_contrato, r.id AS colaborador_id
        FROM usuarios u LEFT JOIN rh_colaboradores r ON r.usuario_id = u.id AND r.situacao <> 'desligado'
        WHERE u.role IN ('tech', 'tecnico') AND COALESCE(u.ativo, 1) = 1 ORDER BY COALESCE(u.name, u.nome)`);
    const mapa = await porUsuario(db, tenant);
    const p = parametros();
    return {
        parametros: { encargos_clt_pct: p.encargosClt, encargos_outros_pct: p.encargosOutros, horas_mes: p.horasMes, custo_extra_padrao: p.extraPadrao, custo_hora_padrao: p.padrao },
        tecnicos: tecs.map((t) => {
            const c = mapa.get(t.id) || { custo_hora: p.padrao, origem: 'padrao', jornada: null };
            return { id: t.id, nome: t.nome, cargo: t.cargo || null, tipo_contrato: t.tipo_contrato || null, no_rh: !!t.colaborador_id,
                colaborador_id: t.colaborador_id || null, custo_hora: c.custo_hora, origem: c.origem, jornada: c.jornada || p.jornadaPadrao };
        }),
    };
}

module.exports = { lerSalario, calcular, porUsuario, custoDe, jornadaDe, listar, parametros };
