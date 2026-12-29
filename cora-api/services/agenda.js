/**
 * Onda 3 — agenda e capacidade dos técnicos.
 *
 * agenda_tecnico: um bloco por compromisso (atendimento de chamado, visita preventiva ou bloqueio:
 * folga, férias, treinamento). Regras:
 *   - o mesmo técnico não fica com dois blocos no mesmo horário (409, a não ser que a equipe force);
 *   - check-in / check-out do técnico registram as horas trabalhadas (base da margem por contrato);
 *   - capacidade: horas úteis do dia (seg-sex: jornada do técnico na ficha do RH ou AGENDA_HORAS_DIA=8;
 *     sábado: AGENDA_HORAS_SABADO=4, limitado à jornada) menos bloqueios;
 *     utilização = horas agendadas ÷ capacidade.
 *   - "a agendar": chamados abertos sem bloco futuro (inclui os das visitas preventivas).
 *   - ao agendar um chamado, o técnico vira o responsável e o cliente recebe aviso (e-mail; WhatsApp quando ligado).
 */
const crypto = require('crypto');
const Config = require('../config');
const { like, SEM_ACENTO_SQL } = require('./sqlBusca');

const TIPOS = ['atendimento', 'visita', 'bloqueio'];
const ABERTOS = ['agendado', 'em_andamento'];
const H = 3600000;
function erro(status, msg, code) { return Object.assign(new Error(msg), { status, code }); }
const quando = (v) => { if (!v) return null; const d = v instanceof Date ? v : new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(String(v)) ? v : String(v).replace(' ', 'T') + 'Z'); return isNaN(d) ? null : d; };
const diaSP = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const quem = (u) => (u && (u.userName || u.nome || u.userId)) || 'equipe';
const papel = (u) => (u && (u.role === 'tecnico' ? 'tech' : u.role)) || '';

function horasDoDia(dataISO, jornada = null) {
    const dow = new Date(`${dataISO}T12:00:00-03:00`).getUTCDay();
    const feriado = require('./chamados/horarioComercial').feriados(Number(dataISO.slice(0, 4))).has(dataISO);
    if (feriado || dow === 0) return 0;
    const dia = jornada || Number(Config.bruto('AGENDA_HORAS_DIA') ?? Config.padrao('AGENDA_HORAS_DIA'));
    if (dow === 6) return Math.min(Config.numeroOuNaN('AGENDA_HORAS_SABADO'), dia);
    return dia;
}

async function tecnicos(db) {
    return db.dbAll(`SELECT id, COALESCE(name, nome) AS nome FROM usuarios WHERE role IN ('tech', 'tecnico') AND COALESCE(ativo, 1) = 1 ORDER BY COALESCE(name, nome)`);
}

async function conflitos(db, tenant, tecnicoId, inicio, fim, ignorarId = null) {
    return db.dbAll(`SELECT id, titulo, inicio, fim, tipo FROM agenda_tecnico
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND tecnico_id = ? AND status IN ('agendado', 'em_andamento')
          AND inicio < ? AND fim > ? AND id <> ? ORDER BY inicio`, [tenant, tecnicoId, fim, inicio, ignorarId || '']);
}

function validar(d) {
    const ini = quando(d.inicio), fim = quando(d.fim);
    if (!ini || !fim) throw erro(400, 'Informe início e fim.', 'DATAS');
    if (fim <= ini) throw erro(400, 'O fim deve ser depois do início.', 'DATAS');
    if (fim - ini > 14 * 24 * H) throw erro(400, 'Bloco grande demais (máximo 14 dias).', 'DATAS');
    if (d.tipo && !TIPOS.includes(d.tipo)) throw erro(400, 'Tipo inválido.', 'TIPO');
    return { ini, fim };
}

async function avisarCliente(db, bloco) {
    if (!bloco.chamado_id || bloco.tipo === 'bloqueio') return;
    try {
        const ch = await db.dbGet(`SELECT ch.numero, ch.titulo, ch.cliente_id, c.nome, COALESCE(u.name, u.nome) AS tecnico FROM chamados ch
            JOIN clientes c ON c.id = ch.cliente_id LEFT JOIN usuarios u ON u.id = ? WHERE ch.id = ?`, [bloco.tecnico_id, bloco.chamado_id]);
        if (!ch) return;
        const ini = quando(bloco.inicio);
        const data = ini.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const tecnico = String(ch.tecnico || '').split(' ')[0];
        await require('./mensagens').enviar(db, {
            modelo: 'visita_agendada', cliente_id: ch.cliente_id,
            dados: { cliente: ch.nome, chamado: ch.numero || bloco.chamado_id, titulo: ch.titulo, data, tecnico },
            referencia: `agenda:${bloco.id}:${new Date(bloco.inicio).getTime()}`,
        });
    } catch (e) { console.warn('[agenda] aviso ao cliente:', e.message); }
}

/** Cria um bloco na agenda. */
async function criar(db, tenant, d = {}, usuario = {}, { agora = new Date() } = {}) {
    const { ini, fim } = validar(d);
    const tipo = d.tipo || (d.chamado_id ? 'atendimento' : 'bloqueio');
    if (!d.tecnico_id) throw erro(400, 'Escolha o técnico.', 'TECNICO');
    const tec = await db.dbGet(`SELECT id, COALESCE(name, nome) AS nome FROM usuarios WHERE id = ?`, [d.tecnico_id]);
    if (!tec) throw erro(404, 'Técnico não encontrado.', 'TECNICO');
    if (papel(usuario) === 'tech' && usuario.userId !== d.tecnico_id) throw erro(403, 'Técnico só agenda na própria agenda.', 'SO_PROPRIA');
    let ch = null;
    if (d.chamado_id) {
        ch = await db.dbGet(`SELECT id, numero, titulo, cliente_id, status FROM chamados WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [d.chamado_id, tenant]);
        if (!ch) throw erro(404, 'Chamado não encontrado.', 'CHAMADO');
        if (['Resolvido', 'Fechado', 'Cancelado'].includes(ch.status)) throw erro(409, 'Chamado já encerrado.', 'CHAMADO_ENCERRADO');
    }
    const choques = await conflitos(db, tenant, d.tecnico_id, ini, fim);
    if (choques.length && !d.forcar) {
        throw Object.assign(erro(409, `${tec.nome} já tem compromisso nesse horário: ${choques.map((c) => c.titulo).join(', ')}.`, 'CONFLITO'), { conflitos: choques });
    }
    const id = 'ag_' + crypto.randomBytes(8).toString('hex');
    const visita = ch ? await db.dbGet(`SELECT id FROM contrato_visitas WHERE chamado_id = ?`, [ch.id]).catch(() => null) : null;
    const titulo = String(d.titulo || (ch ? `${ch.numero || ''} ${ch.titulo || ''}`.trim() : 'Indisponível')).slice(0, 160);
    await db.dbRun(`INSERT INTO agenda_tecnico (id, tenant_id, tecnico_id, chamado_id, visita_id, tipo, titulo, inicio, fim, status, observacao, criado_por, criado_em, atualizado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'agendado', ?, ?, ?, ?)`,
    [id, tenant, d.tecnico_id, ch ? ch.id : null, visita ? visita.id : null, visita ? 'visita' : tipo, titulo, ini, fim, String(d.observacao || '').slice(0, 500) || null, quem(usuario), agora, agora]);
    if (ch) {
        await db.dbRun(`UPDATE chamados SET tecnico_id = ?, updated_at = ? WHERE id = ? AND (tecnico_id IS NULL OR tecnico_id <> ?)`, [d.tecnico_id, agora, ch.id, d.tecnico_id]);
    }
    const bloco = await db.dbGet(`SELECT * FROM agenda_tecnico WHERE id = ?`, [id]);
    if (d.avisar_cliente !== false) await avisarCliente(db, bloco);
    return { bloco: paraTela(bloco, tec.nome), conflitos: choques };
}

async function blocoDoTenant(db, tenant, id) {
    const b = await db.dbGet(`SELECT * FROM agenda_tecnico WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [id, tenant]);
    if (!b) throw erro(404, 'Compromisso não encontrado.', 'BLOCO');
    return b;
}

/** Remarca / troca técnico / cancela. */
async function atualizar(db, tenant, id, d = {}, usuario = {}, { agora = new Date() } = {}) {
    const b = await blocoDoTenant(db, tenant, id);
    if (papel(usuario) === 'tech' && usuario.userId !== b.tecnico_id) throw erro(403, 'Só a própria agenda.', 'SO_PROPRIA');
    if (d.status === 'cancelado') {
        await db.dbRun(`UPDATE agenda_tecnico SET status = 'cancelado', observacao = COALESCE(?, observacao), atualizado_em = ? WHERE id = ?`, [d.motivo || null, agora, id]);
        return paraTela(await db.dbGet(`SELECT * FROM agenda_tecnico WHERE id = ?`, [id]));
    }
    const novo = { inicio: d.inicio || b.inicio, fim: d.fim || b.fim, tecnico_id: d.tecnico_id || b.tecnico_id };
    const { ini, fim } = validar(novo);
    const choques = await conflitos(db, tenant, novo.tecnico_id, ini, fim, id);
    if (choques.length && !d.forcar) throw Object.assign(erro(409, `Conflito com: ${choques.map((c) => c.titulo).join(', ')}.`, 'CONFLITO'), { conflitos: choques });
    const remarcou = +quando(b.inicio) !== +ini || novo.tecnico_id !== b.tecnico_id;
    await db.dbRun(`UPDATE agenda_tecnico SET inicio = ?, fim = ?, tecnico_id = ?, titulo = COALESCE(?, titulo), observacao = COALESCE(?, observacao), atualizado_em = ? WHERE id = ?`,
        [ini, fim, novo.tecnico_id, d.titulo || null, d.observacao || null, agora, id]);
    if (b.chamado_id && novo.tecnico_id !== b.tecnico_id) await db.dbRun(`UPDATE chamados SET tecnico_id = ?, updated_at = ? WHERE id = ?`, [novo.tecnico_id, agora, b.chamado_id]);
    const atual = await db.dbGet(`SELECT * FROM agenda_tecnico WHERE id = ?`, [id]);
    if (remarcou && d.avisar_cliente !== false) await avisarCliente(db, atual);
    return paraTela(atual);
}

/** Check-in (chegou) e check-out (terminou): horas trabalhadas reais. */
async function checkin(db, tenant, id, usuario = {}, { agora = new Date() } = {}) {
    const b = await blocoDoTenant(db, tenant, id);
    if (papel(usuario) === 'tech' && usuario.userId !== b.tecnico_id) throw erro(403, 'Só a própria agenda.', 'SO_PROPRIA');
    if (b.status !== 'agendado') throw erro(409, 'Check-in já feito ou compromisso encerrado.', 'ESTADO');
    await db.dbRun(`UPDATE agenda_tecnico SET status = 'em_andamento', check_in_em = ?, atualizado_em = ? WHERE id = ?`, [agora, agora, id]);
    if (b.chamado_id) await db.dbRun(`UPDATE chamados SET status = 'Em Andamento', updated_at = ? WHERE id = ? AND status IN ('Aberto', 'Reaberto')`, [agora, b.chamado_id]);
    return paraTela(await db.dbGet(`SELECT * FROM agenda_tecnico WHERE id = ?`, [id]));
}
async function checkout(db, tenant, id, usuario = {}, { agora = new Date() } = {}) {
    const b = await blocoDoTenant(db, tenant, id);
    if (papel(usuario) === 'tech' && usuario.userId !== b.tecnico_id) throw erro(403, 'Só a própria agenda.', 'SO_PROPRIA');
    if (b.status !== 'em_andamento' || !b.check_in_em) throw erro(409, 'Faça o check-in antes.', 'ESTADO');
    const horas = Math.max(0, (agora - quando(b.check_in_em)) / H);
    await db.dbRun(`UPDATE agenda_tecnico SET status = 'concluido', check_out_em = ?, horas_trabalhadas = ?, atualizado_em = ? WHERE id = ?`, [agora, Math.round(horas * 100) / 100, agora, id]);
    return paraTela(await db.dbGet(`SELECT * FROM agenda_tecnico WHERE id = ?`, [id]));
}

function paraTela(b, tecnicoNome) {
    if (!b) return null;
    return { id: b.id, tecnico_id: b.tecnico_id, tecnico: tecnicoNome || b.tecnico || null, chamado_id: b.chamado_id, visita_id: b.visita_id, tipo: b.tipo, titulo: b.titulo,
        inicio: quando(b.inicio).toISOString(), fim: quando(b.fim).toISOString(), status: b.status, observacao: b.observacao,
        check_in_em: b.check_in_em ? quando(b.check_in_em).toISOString() : null, check_out_em: b.check_out_em ? quando(b.check_out_em).toISOString() : null,
        horas_trabalhadas: b.horas_trabalhadas != null ? Number(b.horas_trabalhadas) : null, cliente: b.cliente || null, endereco: b.endereco || null, chamado_numero: b.chamado_numero || null };
}

/** Semana (ou intervalo) com blocos, capacidade e utilização por técnico. */
async function semana(db, tenant, { de, ate, tecnicoId = null } = {}) {
    const ini = de ? new Date(`${String(de).slice(0, 10)}T00:00:00-03:00`) : (() => { const d = new Date(); d.setUTCHours(3, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d; })();
    const fim = ate ? new Date(`${String(ate).slice(0, 10)}T23:59:59-03:00`) : new Date(ini.getTime() + 7 * 24 * H - 1000);
    if (fim - ini > 62 * 24 * H) throw erro(400, 'Intervalo máximo de 62 dias.', 'INTERVALO');
    const tecs = (await tecnicos(db)).filter((t) => !tecnicoId || t.id === tecnicoId);
    const blocos = await db.dbAll(`SELECT a.*, COALESCE(u.name, u.nome) AS tecnico, c.nome AS cliente, ch.numero AS chamado_numero,
            NULLIF(CONCAT_WS(', ', c.endereco, c.cidade), '') AS endereco
        FROM agenda_tecnico a LEFT JOIN usuarios u ON u.id = a.tecnico_id LEFT JOIN chamados ch ON ch.id = a.chamado_id LEFT JOIN clientes c ON c.id = ch.cliente_id
        WHERE COALESCE(a.tenant_id, 'tnt_default') = ? AND a.status <> 'cancelado' AND a.inicio < ? AND a.fim > ? ${tecnicoId ? 'AND a.tecnico_id = ?' : ''}
        ORDER BY a.inicio`, tecnicoId ? [tenant, fim, ini, tecnicoId] : [tenant, fim, ini]);
    const dias = [];
    for (let t = ini.getTime(); t <= fim.getTime(); t += 24 * H) dias.push(diaSP(t));
    const Custo = require('./custoTecnico');
    const fichas = await Custo.porUsuario(db, tenant);
    const capacidade = tecs.map((t) => {
        const jornada = Custo.jornadaDe(fichas, t.id);
        const meus = blocos.filter((b) => b.tecnico_id === t.id);
        let disp = 0, agendado = 0;
        const porDia = dias.map((dia) => {
            const cap = horasDoDia(dia, jornada);
            const doDia = meus.filter((b) => diaSP(quando(b.inicio)) === dia);
            const bloqueio = doDia.filter((b) => b.tipo === 'bloqueio').reduce((s, b) => s + (quando(b.fim) - quando(b.inicio)) / H, 0);
            const trabalho = doDia.filter((b) => b.tipo !== 'bloqueio').reduce((s, b) => s + (quando(b.fim) - quando(b.inicio)) / H, 0);
            const livre = Math.max(0, cap - bloqueio);
            disp += livre; agendado += trabalho;
            return { dia, capacidade: Math.round(livre * 10) / 10, agendado: Math.round(trabalho * 10) / 10 };
        });
        return { tecnico_id: t.id, tecnico: t.nome, capacidade: Math.round(disp * 10) / 10, agendado: Math.round(agendado * 10) / 10,
            utilizacao: disp ? Math.round((agendado / disp) * 100) : null, dias: porDia };
    });
    return { de: diaSP(ini), ate: diaSP(fim), dias, tecnicos: tecs, blocos: blocos.map((b) => paraTela(b)), capacidade };
}

/** Chamados abertos sem compromisso futuro na agenda (fila para agendar). */
async function aAgendar(db, tenant, { agora = new Date() } = {}) {
    const rows = await db.dbAll(`SELECT ch.id, ch.numero, ch.titulo, ch.prioridade, ch.status, ch.data_abertura, ch.sla_solucao_ate, ch.tecnico_id, ch.dados_json,
            c.nome AS cliente, NULLIF(CONCAT_WS(', ', c.endereco, c.cidade), '') AS endereco, COALESCE(u.name, u.nome) AS tecnico, v.data_prevista
        FROM chamados ch JOIN clientes c ON c.id = ch.cliente_id LEFT JOIN usuarios u ON u.id = ch.tecnico_id LEFT JOIN contrato_visitas v ON v.chamado_id = ch.id
        WHERE COALESCE(ch.tenant_id, 'tnt_default') = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.status NOT IN ('Resolvido', 'Fechado', 'Cancelado')
          AND NOT EXISTS (SELECT 1 FROM agenda_tecnico a WHERE a.chamado_id = ch.id AND a.status IN ('agendado', 'em_andamento') AND a.fim >= ?)
        ORDER BY CASE WHEN ch.prioridade ILIKE 'cr%' THEN 0 WHEN ch.prioridade = 'Alta' THEN 1 ELSE 2 END, COALESCE(ch.sla_solucao_ate, v.data_prevista, ch.data_abertura) LIMIT 200`, [tenant, agora]);
    return rows.map((r) => ({ id: r.id, numero: r.numero, titulo: r.titulo, prioridade: r.prioridade, status: r.status, cliente: r.cliente, endereco: r.endereco,
        tecnico_id: r.tecnico_id, tecnico: r.tecnico, prazo: r.sla_solucao_ate ? quando(r.sla_solucao_ate).toISOString() : null,
        visita: r.data_prevista ? String(r.data_prevista instanceof Date ? r.data_prevista.toISOString() : r.data_prevista).slice(0, 10) : null }));
}

/** Próximo horário livre de cada técnico para uma duração (horas), a partir de "desde". */
async function sugerir(db, tenant, { duracao = 2, desde = new Date(), dias = 10 } = {}) {
    const dur = Math.min(Math.max(Number(duracao) || 2, 0.5), 10);
    const tecs = await tecnicos(db);
    const fimBusca = new Date(desde.getTime() + dias * 24 * H);
    const Custo = require('./custoTecnico');
    const fichas = await Custo.porUsuario(db, tenant);
    const out = [];
    for (const t of tecs) {
        const ocupados = (await db.dbAll(`SELECT inicio, fim FROM agenda_tecnico WHERE tecnico_id = ? AND COALESCE(tenant_id, 'tnt_default') = ? AND status IN ('agendado', 'em_andamento') AND fim > ? AND inicio < ? ORDER BY inicio`,
            [t.id, tenant, desde, fimBusca])).map((b) => [quando(b.inicio).getTime(), quando(b.fim).getTime()]);
        let achou = null;
        for (let d = 0; d < dias && !achou; d++) {
            const dia = diaSP(desde.getTime() + d * 24 * H);
            const cap = horasDoDia(dia, Custo.jornadaDe(fichas, t.id));
            if (!cap) continue;
            const abre = new Date(`${dia}T08:00:00-03:00`).getTime();
            const fecha = abre + (cap <= 4 ? 4 : cap + 2) * H; // seg–sex 8h–18h (8h úteis + almoço), sábado 8h–12h
            let cursor = Math.max(abre, Math.ceil(desde.getTime() / (30 * 60000)) * 30 * 60000);
            for (const [a, b] of ocupados) {
                if (b <= cursor || a >= fecha) continue;
                if (a - cursor >= dur * H) break;
                cursor = Math.max(cursor, b);
            }
            if (cursor + dur * H <= fecha) achou = new Date(cursor);
        }
        if (achou) out.push({ tecnico_id: t.id, tecnico: t.nome, inicio: achou.toISOString(), fim: new Date(achou.getTime() + dur * H).toISOString() });
    }
    return out.sort((a, b) => a.inicio.localeCompare(b.inicio));
}

/** Rotina diária: lembrete aos clientes dos atendimentos de amanhã (e-mail e WhatsApp). */
async function lembretes(db, { agora = new Date() } = {}) {
    const amanha = diaSP(agora.getTime() + 24 * H);
    const ini = new Date(`${amanha}T00:00:00-03:00`), fim = new Date(`${amanha}T23:59:59-03:00`);
    const blocos = await db.dbAll(`SELECT a.id, a.inicio, ch.cliente_id, c.nome, COALESCE(u.name, u.nome) AS tecnico FROM agenda_tecnico a
        JOIN chamados ch ON ch.id = a.chamado_id JOIN clientes c ON c.id = ch.cliente_id LEFT JOIN usuarios u ON u.id = a.tecnico_id
        WHERE a.status = 'agendado' AND a.inicio BETWEEN ? AND ?`, [ini, fim]);
    let enviados = 0;
    for (const b of blocos) {
        const data = quando(b.inicio).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const r = await require('./mensagens').enviar(db, { modelo: 'lembrete_visita', cliente_id: b.cliente_id,
            dados: { cliente: b.nome, data, tecnico: String(b.tecnico || '').split(' ')[0] }, referencia: `lembrete:${b.id}:${amanha}` }).catch(() => null);
        if (r && (r.email === 'enviado' || r.whatsapp === 'na_fila')) enviados++;
    }
    return { atendimentos: blocos.length, enviados };
}

/** Horas trabalhadas por chamado (para margem). */
async function horasPorChamado(db, tenant, { de, ate } = {}) {
    return db.dbAll(`SELECT chamado_id, tecnico_id, SUM(horas_trabalhadas) AS horas FROM agenda_tecnico
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND status = 'concluido' AND chamado_id IS NOT NULL AND check_out_em BETWEEN ? AND ?
        GROUP BY chamado_id, tecnico_id`, [tenant, de, ate]);
}

/* ---------- leituras que o "Pergunte ao ERP" faz na agenda (Fase 4.31, fatia 3b) ---------- */

/**
 * Blocos de agenda de atendimento, visita e bloqueio no periodo (ate 2000), por inicio. `tecnicoId` (mesmo nulo) limita a um
 * tecnico; sem ele, `nome` filtra pelo nome do tecnico (sem acento).
 */
function blocosParaPergunta(db, tenant, { de, ate, tecnicoId, nome } = {}) {
    const params = [tenant, `${de}T00:00:00-03:00`, `${ate}T23:59:59-03:00`];
    let extra = '';
    if (tecnicoId !== undefined) { extra = ' AND a.tecnico_id = ?'; params.push(tecnicoId); } else if (nome) { extra = ` AND ${SEM_ACENTO_SQL('COALESCE(u.name, u.nome)')} LIKE ?`; params.push(like(nome)); }
    return db.dbAll(`SELECT a.tecnico_id, COALESCE(u.name, u.nome) AS tecnico, a.inicio, a.fim, a.status FROM agenda_tecnico a LEFT JOIN usuarios u ON u.id = a.tecnico_id
        WHERE COALESCE(a.tenant_id, 'tnt_default') = ? AND a.status IN ('agendado', 'em_andamento', 'concluido') AND a.inicio BETWEEN ? AND ?${extra} ORDER BY a.inicio LIMIT 2000`, params);
}

/** Compromissos do tecnico num dia (ate 100), com o chamado e o cliente de cada um. */
function doDiaDoTecnico(db, tenant, tecnicoId, dia) {
    return db.dbAll(`SELECT a.id, a.tipo, a.titulo, a.inicio, a.fim, a.status, a.chamado_id, COALESCE(ch.numero, ch.id) AS chamado, ch.prioridade, c.nome AS cliente
        FROM agenda_tecnico a LEFT JOIN chamados ch ON ch.id = a.chamado_id LEFT JOIN clientes c ON c.id = ch.cliente_id
        WHERE COALESCE(a.tenant_id, 'tnt_default') = ? AND a.tecnico_id = ? AND a.status <> 'cancelado' AND a.inicio BETWEEN ? AND ?
        ORDER BY a.inicio LIMIT 100`, [tenant, tecnicoId, `${dia}T00:00:00-03:00`, `${dia}T23:59:59-03:00`]);
}

module.exports = { TIPOS, criar, atualizar, checkin, checkout, semana, aAgendar, sugerir, lembretes, horasPorChamado, horasDoDia, conflitos, blocosParaPergunta, doDiaDoTecnico };
