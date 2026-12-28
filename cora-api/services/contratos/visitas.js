/**
 * Fase 5b — agenda de visitas preventivas/PMOC a partir do contrato ativo.
 *
 * Frequência (contratos.visitas_frequencia): mensal, bimestral, trimestral, semestral, anual — padrão pelo tipo
 * (PMOC, preventiva e empresarial: mensal; higienização: trimestral; instalação/corretiva/emergencial: sem visitas).
 * A agenda cobre 12 meses à frente (até o fim do contrato se ele não renova sozinho).
 * CONTRATOS_VISITA_ANTECEDENCIA_DIAS (7) antes de cada visita, a rotina abre o chamado preventivo para a equipe
 * atribuir o técnico; o chamado resolvido marca a visita como realizada. Contrato encerrado cancela as futuras.
 */
const crypto = require('crypto');
const Esteira = require('./esteira');
const Config = require('../../config');

const MESES = { mensal: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 };
const PADRAO_TIPO = { pmoc: 'mensal', manutencao_preventiva: 'mensal', empresarial: 'mensal', higienizacao: 'trimestral' };
const HORIZONTE_MESES = 12;
const iso = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const dataBr = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');

function erro(codigo, msg, status = 400) { const e = new Error(msg); e.code = codigo; e.status = status; return e; }
function somaMeses(dataIso, meses, dia = null) {
    const [a, m, d] = dataIso.split('-').map(Number);
    const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
    const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    alvo.setUTCDate(Math.min(dia || d, ultimo));
    return alvo.toISOString().slice(0, 10);
}
const somaDias = (dataIso, n) => { const x = new Date(`${dataIso}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** Domingo e feriado nacional passam para o próximo dia útil (visita em dia de semana ou sábado). */
function diaUtil(dataIso) {
    const { feriados } = require('../chamados/horarioComercial');
    let d = dataIso;
    for (let i = 0; i < 7; i++) {
        const dia = new Date(`${d}T12:00:00Z`);
        if (dia.getUTCDay() !== 0 && !feriados(dia.getUTCFullYear()).has(d)) return d;
        d = somaDias(d, 1);
    }
    return d;
}

function frequenciaDo(contrato) {
    if (contrato.visitas_frequencia === 'nenhuma') return null;
    return MESES[contrato.visitas_frequencia] ? contrato.visitas_frequencia : (PADRAO_TIPO[contrato.tipo_contrato] || null);
}

async function equipamentosDo(db, contrato) {
    const rows = await db.dbAll(`SELECT id, tipo_equipamento, marca, modelo, local_instalacao, potencia_btu FROM equipamentos
        WHERE contract_id = ? OR (cliente_id = ? AND (contract_id IS NULL OR contract_id = '')) ORDER BY local_instalacao LIMIT 200`, [contrato.id, contrato.cliente_id]).catch(() => []);
    return rows.map((e) => ({ id: e.id, nome: [e.tipo_equipamento, e.marca, e.modelo].filter(Boolean).join(' ') || 'Equipamento', local: e.local_instalacao || null, btu: e.potencia_btu || null }));
}

/** Cria as visitas que faltam no horizonte (não duplica datas já agendadas). */
async function gerarAgenda(db, tenant, contrato, { agora = new Date() } = {}) {
    const freq = frequenciaDo(contrato);
    if (!freq || contrato.status !== 'Ativo') return { criadas: 0, frequencia: freq };
    const hoje = Esteira.hojeSP(agora);
    let limite = somaMeses(hoje, HORIZONTE_MESES);
    const fim = iso(contrato.data_fim);
    if (fim && !Number(contrato.renovacao_automatica) && fim < limite) limite = fim;
    const passo = MESES[freq];
    const dia = Number(contrato.visitas_dia) >= 1 && Number(contrato.visitas_dia) <= 28 ? Number(contrato.visitas_dia) : null;
    const base = iso(contrato.data_inicio) || hoje;
    const existentes = new Set((await db.dbAll(`SELECT data_prevista FROM contrato_visitas WHERE contrato_id = ? AND status <> 'cancelada'`, [contrato.id])).map((r) => iso(r.data_prevista)));
    const equipamentos = await equipamentosDo(db, contrato);
    let criadas = 0;
    for (let k = 0; k < 400; k++) {
        const data = diaUtil(somaMeses(base, k * passo, dia));
        if (data > limite) break;
        if (data < hoje || existentes.has(data)) continue;
        await db.dbRun(`INSERT INTO contrato_visitas (id, tenant_id, contrato_id, cliente_id, data_prevista, frequencia, equipamentos_json, status, criado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'agendada', ?)`, [`vis_${crypto.randomBytes(8).toString('hex')}`, tenant, contrato.id, contrato.cliente_id, data, freq, JSON.stringify(equipamentos), agora]);
        existentes.add(data);
        criadas++;
    }
    return { criadas, frequencia: freq };
}

async function contratoDoTenant(db, tenant, id) {
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [id, tenant, tenant]);
    if (!c) throw erro('CONTRATO_NAO_ENCONTRADO', 'Contrato não encontrado.', 404);
    return c;
}

async function listar(db, tenant, contratoId) {
    const c = await contratoDoTenant(db, tenant, contratoId);
    const rows = await db.dbAll(`SELECT v.*, ch.status AS chamado_status, ch.numero AS chamado_numero, COALESCE(u.name, u.nome) AS tecnico
        FROM contrato_visitas v LEFT JOIN chamados ch ON ch.id = v.chamado_id LEFT JOIN usuarios u ON u.id = ch.tecnico_id
        WHERE v.contrato_id = ? ORDER BY v.data_prevista`, [contratoId]);
    return {
        contrato: { id: c.id, status: c.status, tipo: c.tipo_contrato },
        config: { frequencia: frequenciaDo(c), frequencia_salva: c.visitas_frequencia || null, padrao_do_tipo: PADRAO_TIPO[c.tipo_contrato] || null, dia: c.visitas_dia || null },
        frequencias: Object.keys(MESES),
        antecedencia_dias: Config.numeroOuNaN('CONTRATOS_VISITA_ANTECEDENCIA_DIAS'),
        equipamentos: await equipamentosDo(db, c),
        visitas: rows.map((v) => ({ id: v.id, data_prevista: iso(v.data_prevista), status: v.status, chamado_id: v.chamado_id, chamado_numero: v.chamado_numero,
            chamado_status: v.chamado_status, tecnico: v.tecnico, realizada_em: v.realizada_em, equipamentos: (() => { try { return JSON.parse(v.equipamentos_json || '[]'); } catch (_) { return []; } })().length })),
    };
}

/** Muda frequência/dia: refaz as visitas futuras ainda sem chamado. */
async function configurar(db, tenant, contratoId, { frequencia, dia } = {}, usuario = {}, { agora = new Date() } = {}) {
    const c = await contratoDoTenant(db, tenant, contratoId);
    if (frequencia !== undefined && frequencia !== 'nenhuma' && !MESES[frequencia]) throw erro('FREQUENCIA_INVALIDA', 'Frequência inválida.');
    const d = dia === undefined || dia === null || dia === '' ? null : Number(dia);
    if (d != null && !(d >= 1 && d <= 28)) throw erro('DIA_INVALIDO', 'Dia entre 1 e 28.');
    await db.dbRun('UPDATE contratos SET visitas_frequencia = ?, visitas_dia = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [frequencia || c.visitas_frequencia || null, d, contratoId]);
    const hoje = Esteira.hojeSP(agora);
    await db.dbRun(`UPDATE contrato_visitas SET status = 'cancelada', motivo = 'Agenda refeita' WHERE contrato_id = ? AND status = 'agendada' AND data_prevista >= ?`, [contratoId, hoje]);
    const r = await gerarAgenda(db, tenant, await contratoDoTenant(db, tenant, contratoId), { agora });
    await Esteira.registrarEvento(db, tenant, contratoId, 'visitas_configuradas', { usuario, nota: r.frequencia ? `Visitas ${r.frequencia}${d ? ` no dia ${d}` : ''}: ${r.criadas} agendada(s).` : 'Contrato sem visitas preventivas.' });
    return listar(db, tenant, contratoId);
}

async function aoAtivarContrato(db, tenant, contratoId, usuario = {}) {
    try {
        const c = await contratoDoTenant(db, tenant, contratoId);
        const r = await gerarAgenda(db, tenant, c);
        if (r.criadas) await Esteira.registrarEvento(db, tenant, contratoId, 'visitas_agendadas', { usuario, nota: `${r.criadas} visita(s) ${r.frequencia}(s) agendada(s) para os próximos 12 meses.` });
        return r;
    } catch (e) {
        console.warn('[contratos] agenda de visitas:', e.message);
        return { criadas: 0, erro: e.message };
    }
}

function textoDoChamado(contrato, visita, equipamentos, cliente) {
    const linhas = [`Visita preventiva do contrato ${contrato.id} prevista para ${dataBr(visita.data_prevista)}.`];
    if (equipamentos.length) {
        linhas.push('', `Equipamentos (${equipamentos.length}):`);
        equipamentos.slice(0, 60).forEach((e) => linhas.push(`- ${e.nome}${e.local ? ` — ${e.local}` : ''}${e.btu ? ` — ${e.btu} BTU/h` : ''}`));
    } else {
        linhas.push('', 'Nenhum equipamento cadastrado para este cliente: cadastre-os no módulo PMOC durante a visita.');
    }
    if (contrato.tipo_contrato === 'pmoc') linhas.push('', 'Preencha o checklist do PMOC de cada equipamento (botão "Checklist PMOC" neste chamado) e anote as medições. O relatório vai para o cliente quando o chamado for resolvido.');
    if (cliente && cliente.endereco) linhas.push('', `Endereço: ${cliente.endereco}${cliente.cidade ? `, ${cliente.cidade}` : ''}`);
    return linhas.join('\n');
}

/** Rotina diária: estende a agenda, abre os chamados da semana, sincroniza com os chamados e cancela as de contrato encerrado. */
async function rotinaDiaria(db, { agora = new Date() } = {}) {
    const hoje = Esteira.hojeSP(agora);
    const out = { agendadas: 0, chamados: 0, realizadas: 0, canceladas: 0, erros: [] };
    const tenta = async (r, f) => { try { await f(); } catch (e) { out.erros.push(`${r}: ${e.message}`); console.warn('[visitas]', r, e.message); } };

    for (const c of await db.dbAll(`SELECT * FROM contratos WHERE status = 'Ativo'`, [])) {
        await tenta(`agenda ${c.id}`, async () => { out.agendadas += (await gerarAgenda(db, c.tenant_id || 'tnt_default', c, { agora })).criadas; });
    }
    const r1 = await db.dbRun(`UPDATE contrato_visitas SET status = 'cancelada', motivo = 'Contrato encerrado'
        WHERE status = 'agendada' AND contrato_id IN (SELECT id FROM contratos WHERE status <> 'Ativo')`, []);
    out.canceladas += r1.changes || 0;

    const antecedencia = Math.max(0, Config.numeroOuNaN('CONTRATOS_VISITA_ANTECEDENCIA_DIAS'));
    const ate = somaDias(hoje, antecedencia);
    for (const v of await db.dbAll(`SELECT * FROM contrato_visitas WHERE status = 'agendada' AND data_prevista <= ? ORDER BY data_prevista LIMIT 300`, [ate])) {
        await tenta(`chamado ${v.id}`, async () => {
            const c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [v.contrato_id]);
            const cli = await db.dbGet('SELECT nome, endereco, cidade FROM clientes WHERE id = ?', [v.cliente_id]);
            const equipamentos = (() => { try { return JSON.parse(v.equipamentos_json || '[]'); } catch (_) { return []; } })();
            const id = `ch_${crypto.randomBytes(8).toString('hex')}`;
            const numero = `PV-${iso(v.data_prevista).replace(/-/g, '').slice(2)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
            const pmoc = c.tipo_contrato === 'pmoc';
            const titulo = `${pmoc ? 'PMOC' : 'Preventiva'} ${dataBr(v.data_prevista)} — ${(cli && cli.nome) || c.id}`.slice(0, 200);
            // reserva a visita antes de criar o chamado (duas rotinas não abrem dois)
            const r = await db.dbRun(`UPDATE contrato_visitas SET status = 'chamado_aberto', chamado_id = ? WHERE id = ? AND status = 'agendada'`, [id, v.id]);
            if (!r.changes) return;
            await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, titulo, descricao, categoria, prioridade, status, data_abertura, dados_json, tenant_id, sla_estado, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 'Média', 'Aberto', ?, ?, ?, 'nao_aplica', ?)`,
            [id, numero, v.cliente_id, titulo, textoDoChamado(c, v, equipamentos, cli), pmoc ? 'PMOC' : 'Preventiva', agora,
                JSON.stringify({ origem: 'visita_contrato', contrato_id: c.id, visita_id: v.id, data_prevista: iso(v.data_prevista), equipamentos: equipamentos.map((e) => e.id) }),
                v.tenant_id || c.tenant_id || 'tnt_default', agora]);
            await Esteira.registrarEvento(db, v.tenant_id || 'tnt_default', c.id, 'visita_chamado', { usuario: { nome: 'Rotina automática' }, nota: `Chamado ${numero} aberto para a visita de ${dataBr(v.data_prevista)}.` });
            out.chamados++;
        });
    }

    for (const v of await db.dbAll(`SELECT v.id, v.contrato_id, v.tenant_id, ch.status AS st, ch.data_conclusao, ch.updated_at FROM contrato_visitas v JOIN chamados ch ON ch.id = v.chamado_id
        WHERE v.status = 'chamado_aberto' AND ch.status IN ('Resolvido', 'Fechado', 'Cancelado')`, [])) {
        await tenta(`sync ${v.id}`, () => fecharVisitaDoChamado(db, v, agora, out));
    }
    return out;
}

/**
 * Fecha a visita ligada a um chamado encerrado: cancelada (chamado cancelado) ou realizada + relatório PMOC.
 * O UPDATE só vale se a visita ainda estiver com o chamado aberto e funciona como reserva: o evento chamado.resolvido
 * e a varredura diária podem chegar juntos, e o relatório sai uma vez só.
 */
async function fecharVisitaDoChamado(db, v, agora, out) {
    if (v.st === 'Cancelado') {
        const c = await db.dbRun(`UPDATE contrato_visitas SET status = 'cancelada', motivo = 'Chamado cancelado' WHERE id = ? AND status = 'chamado_aberto'`, [v.id]);
        if (c.changes) out.canceladas++;
        return;
    }
    const r = await db.dbRun(`UPDATE contrato_visitas SET status = 'realizada', realizada_em = ? WHERE id = ? AND status = 'chamado_aberto'`, [v.data_conclusao || v.updated_at || agora, v.id]);
    if (!r.changes) return; // outro caminho (evento ou varredura) já fechou esta visita
    out.realizadas++;
    // Onda 2: relatório PMOC/preventiva em PDF (vai para o portal do cliente)
    if (await require('./pmocVisita').aoRealizarVisita(db, v.id)) out.relatorios = (out.relatorios || 0) + 1;
}

/** Ouvinte de chamado.resolvido (registrado em services/ouvintes.js): fecha na hora a visita desse chamado, sem esperar a varredura. */
async function aoChamadoResolvido(db, fato) {
    const out = { realizadas: 0, canceladas: 0, relatorios: 0 };
    const visitas = await db.dbAll(`SELECT v.id, v.contrato_id, v.tenant_id, ch.status AS st, ch.data_conclusao, ch.updated_at FROM contrato_visitas v JOIN chamados ch ON ch.id = v.chamado_id
        WHERE v.chamado_id = ? AND v.status = 'chamado_aberto' AND ch.status IN ('Resolvido', 'Fechado')`, [fato.chamadoId]);
    for (const v of visitas) await fecharVisitaDoChamado(db, v, new Date(), out);
    return out;
}

/** Portal: próximas e últimas visitas do cliente. */
async function doCliente(db, clienteId, { agora = new Date() } = {}) {
    const hoje = Esteira.hojeSP(agora);
    const proximas = await db.dbAll(`SELECT v.data_prevista, v.status, v.contrato_id, COALESCE(u.name, u.nome) AS tecnico FROM contrato_visitas v
        LEFT JOIN chamados ch ON ch.id = v.chamado_id LEFT JOIN usuarios u ON u.id = ch.tecnico_id
        WHERE v.cliente_id = ? AND v.status IN ('agendada', 'chamado_aberto') AND v.data_prevista >= ? ORDER BY v.data_prevista LIMIT 6`, [clienteId, somaDias(hoje, -7)]);
    const ultimas = await db.dbAll(`SELECT data_prevista, realizada_em, contrato_id FROM contrato_visitas WHERE cliente_id = ? AND status = 'realizada' ORDER BY data_prevista DESC LIMIT 6`, [clienteId]);
    return {
        proximas: proximas.map((v) => ({ data: iso(v.data_prevista), contrato_id: v.contrato_id, tecnico: v.tecnico ? String(v.tecnico).split(' ')[0] : null, confirmada: v.status === 'chamado_aberto' })),
        ultimas: ultimas.map((v) => ({ data: iso(v.data_prevista), realizada_em: v.realizada_em, contrato_id: v.contrato_id })),
    };
}

module.exports = { MESES, PADRAO_TIPO, frequenciaDo, gerarAgenda, listar, configurar, aoAtivarContrato, rotinaDiaria, aoChamadoResolvido, doCliente };
