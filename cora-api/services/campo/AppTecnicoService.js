/**
 * App do técnico: leitura de código (peça e equipamento) e rota do deslocamento.
 *
 *  - buscarPeca(): acha a peça do estoque pelo SKU ou pelo código de barras (EAN).
 *  - etiquetarEquipamento() / buscarEquipamento(): código de etiqueta do equipamento (QR "RENO:EQ:<código>").
 *  - iniciarRota() / enviarPontos() / finalizarRota() / rotasDoDia(): trajeto até o cliente, só com ciência do técnico.
 *  - limparPontosAntigos(): apaga os pontos brutos após o prazo e mantém o resumo (data, km, duração).
 *
 * Regras:
 *  - o estoque que as telas usam mora em erp_colecoes (coleção "inventory", JSON): SKU em "sku", EAN em "barcode";
 *  - técnico só vê equipamento de cliente em que tem chamado aberto; admin e superadmin veem todos;
 *  - a rota só começa com consentimento explícito e só em chamado do próprio técnico;
 *  - ponto novo é idempotente por "uid"; pontos imprecisos (> 100 m) ou impossíveis (> 60 m/s) não somam quilômetros.
 */
const crypto = require('crypto');

const erro = (msg, status) => Object.assign(new Error(msg), { status: status || 400 });
const UID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
const MAX_PONTOS = 200;
const PRECISAO_MAX_M = 100;
const VELOCIDADE_MAX_MS = 60;
const RETENCAO_DIAS = 90;
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem letras/números parecidos (I, O, 0, 1)

const ehAdmin = (ctx) => ctx.papel === 'admin' || ctx.papel === 'superadmin';

function limpaCodigo(c) {
    let s = String(c == null ? '' : c).trim();
    const m = /^RENO:EQ:(.+)$/i.exec(s);
    if (m) s = m[1];
    return s.replace(/[\s\u0000-\u001f]/g, '').slice(0, 64);
}

async function buscarPeca(db, ctx, codigo) {
    const c = limpaCodigo(codigo);
    if (c.length < 2) throw erro('Código inválido.');
    const row = await db.dbGet(
        `SELECT dados FROM erp_colecoes
          WHERE tenant_id = ? AND colecao = 'inventory' AND excluido_em IS NULL
            AND (LOWER(dados->>'sku') = LOWER(?) OR dados->>'barcode' = ?)
          ORDER BY (dados->>'barcode' = ?) DESC LIMIT 1`,
        [ctx.tenantId, c, c, c]);
    if (!row) throw erro('Nenhuma peça com esse código. Confira o SKU ou o código de barras cadastrado no estoque.', 404);
    const p = typeof row.dados === 'string' ? JSON.parse(row.dados) : row.dados;
    const minimo = Number(p.minStock) || 0;
    const saldo = Number(p.currentStock) || 0;
    return {
        id: p.id, sku: p.sku || null, barcode: p.barcode || null, nome: p.name || p.sku,
        saldo, minimo, critico: saldo <= minimo, local: p.location || null,
    };
}

function gerarEtiqueta() {
    const b = crypto.randomBytes(6);
    let s = '';
    for (let i = 0; i < 6; i++) s += ALFABETO[b[i] % ALFABETO.length];
    return 'EQ-' + s;
}

async function etiquetarEquipamento(db, ctx, equipamentoId) {
    if (!ID_RE.test(String(equipamentoId || ''))) throw erro('Equipamento inválido.');
    const eq = await db.dbGet('SELECT id, etiqueta FROM equipamentos WHERE id = ? AND tenant_id = ?', [equipamentoId, ctx.tenantId]);
    if (!eq) throw erro('Equipamento não encontrado.', 404);
    if (eq.etiqueta) return { equipamentoId: eq.id, etiqueta: eq.etiqueta, qr: 'RENO:EQ:' + eq.etiqueta, nova: false };
    for (let i = 0; i < 8; i++) {
        const et = gerarEtiqueta();
        try {
            const r = await db.dbRun('UPDATE equipamentos SET etiqueta = ? WHERE id = ? AND tenant_id = ? AND etiqueta IS NULL', [et, eq.id, ctx.tenantId]);
            if (r && r.changes === 0) { // outra chamada etiquetou antes
                const de = await db.dbGet('SELECT etiqueta FROM equipamentos WHERE id = ?', [eq.id]);
                return { equipamentoId: eq.id, etiqueta: de.etiqueta, qr: 'RENO:EQ:' + de.etiqueta, nova: false };
            }
            return { equipamentoId: eq.id, etiqueta: et, qr: 'RENO:EQ:' + et, nova: true };
        } catch (e) {
            if (!/unique|duplicate/i.test(e.message)) throw e; // etiqueta repetida: sorteia outra
        }
    }
    throw erro('Não foi possível gerar a etiqueta. Tente de novo.', 500);
}

async function buscarEquipamento(db, ctx, codigo) {
    const c = limpaCodigo(codigo);
    if (c.length < 3) throw erro('Código inválido.');
    const eq = await db.dbGet(
        `SELECT e.id, e.etiqueta, e.cliente_id, e.contract_id, e.local_instalacao, e.marca, e.modelo, e.numero_serie,
                e.potencia_btu, e.tipo_equipamento, e.status_equipamento, e.data_instalacao
           FROM equipamentos e WHERE e.tenant_id = ? AND (e.etiqueta = ? OR e.id = ?) LIMIT 1`,
        [ctx.tenantId, c.toUpperCase(), c]);
    if (!eq) throw erro('Equipamento não encontrado. A etiqueta pode ainda não ter sido gerada no ERP.', 404);
    if (!ehAdmin(ctx)) {
        const tem = await db.dbGet(
            `SELECT 1 AS ok FROM chamados WHERE tenant_id = ? AND tecnico_id = ? AND cliente_id = ? AND COALESCE(deleted, 0) = 0
                AND status NOT IN ('Fechado', 'Cancelado') LIMIT 1`,
            [ctx.tenantId, ctx.usuarioId, eq.cliente_id]);
        if (!tem) throw erro('Esse equipamento é de um cliente sem chamado aberto para você.', 403);
    }
    const cli = await db.dbGet('SELECT id, nome, fantasia, endereco FROM clientes WHERE id = ?', [eq.cliente_id]).catch(() => null);
    const ult = await db.dbGet(
        `SELECT MAX(ultima_data) AS ultima, MIN(proxima_data) AS proxima FROM manutencoes_preventivas WHERE equipamento_id = ?`,
        [eq.id]).catch(() => null);
    return {
        equipamento: eq,
        cliente: cli ? { id: cli.id, nome: cli.fantasia || cli.nome, endereco: cli.endereco || null } : null,
        manutencao: ult ? { ultima: ult.ultima || null, proxima: ult.proxima || null } : null,
    };
}

// ── Rota ────────────────────────────────────────────────────────────────────

function haversineM(a, b) {
    const R = 6371000, rad = (g) => (g * Math.PI) / 180;
    const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
}

/** Soma os trechos válidos entre pontos em ordem de horário. */
function distanciaKm(pontos) {
    let m = 0, ant = null;
    for (const p of pontos) {
        if (p.precisao != null && p.precisao > PRECISAO_MAX_M) continue;
        if (ant) {
            const dt = (new Date(p.registrado_em) - new Date(ant.registrado_em)) / 1000;
            const d = haversineM(ant, p);
            if (dt > 0 && d / dt <= VELOCIDADE_MAX_MS) m += d;
            else if (dt > 0) continue; // salto impossível: ignora o ponto, mantém o anterior
        }
        ant = p;
    }
    return Math.round((m / 1000) * 100) / 100;
}

async function rotaDoTecnico(db, ctx, rotaId) {
    if (!ID_RE.test(String(rotaId || ''))) throw erro('Rota inválida.');
    const r = await db.dbGet('SELECT * FROM rotas_tecnico WHERE id = ? AND tenant_id = ?', [rotaId, ctx.tenantId]);
    if (!r || (r.tecnico_id !== ctx.usuarioId && !ehAdmin(ctx))) throw erro('Rota não encontrada.', 404);
    return r;
}

async function iniciarRota(db, ctx, { chamadoId, consentimento } = {}) {
    if (consentimento !== true) throw erro('Para registrar a rota, confirme a ciência do rastreamento durante o deslocamento.', 400);
    if (chamadoId) {
        if (!ID_RE.test(String(chamadoId))) throw erro('Chamado inválido.');
        const ch = await db.dbGet('SELECT id, tecnico_id FROM chamados WHERE id = ? AND tenant_id = ? AND COALESCE(deleted, 0) = 0', [chamadoId, ctx.tenantId]);
        if (!ch) throw erro('Chamado não encontrado.', 404);
        if (ch.tecnico_id !== ctx.usuarioId && !ehAdmin(ctx)) throw erro('Esse chamado não está atribuído a você.', 403);
    }
    const ativa = await db.dbGet(`SELECT * FROM rotas_tecnico WHERE tenant_id = ? AND tecnico_id = ? AND status = 'ativa' ORDER BY inicio_em DESC LIMIT 1`, [ctx.tenantId, ctx.usuarioId]);
    if (ativa) return { rotaId: ativa.id, jaAtiva: true, inicio: ativa.inicio_em };
    const id = 'rota_' + crypto.randomBytes(8).toString('hex');
    await db.dbRun(
        `INSERT INTO rotas_tecnico (id, tenant_id, tecnico_id, chamado_id, status, inicio_em, consentimento_em) VALUES (?, ?, ?, ?, 'ativa', NOW(), NOW())`,
        [id, ctx.tenantId, ctx.usuarioId, chamadoId || null]);
    return { rotaId: id, jaAtiva: false, inicio: new Date().toISOString() };
}

async function recalcular(db, rotaId) {
    const pts = await db.dbAll('SELECT latitude, longitude, precisao, registrado_em FROM rota_pontos WHERE rota_id = ? ORDER BY registrado_em, id', [rotaId]);
    const km = distanciaKm(pts);
    await db.dbRun('UPDATE rotas_tecnico SET distancia_km = ?, pontos = ? WHERE id = ?', [km, pts.length, rotaId]);
    return { km, pontos: pts.length };
}

async function enviarPontos(db, ctx, rotaId, pontos) {
    const rota = await rotaDoTecnico(db, ctx, rotaId);
    if (rota.status === 'cancelada') throw erro('Essa rota foi cancelada.', 409);
    if (!Array.isArray(pontos) || !pontos.length) throw erro('Nenhum ponto enviado.');
    if (pontos.length > MAX_PONTOS) throw erro(`Máximo de ${MAX_PONTOS} pontos por envio.`, 413);
    const limite = Date.now() + 5 * 60000;
    let novos = 0, repetidos = 0, recusados = 0;
    for (const p of pontos) {
        const lat = Number(p && p.latitude), lon = Number(p && p.longitude);
        const em = p && p.em ? new Date(p.em) : null;
        if (!p || !UID_RE.test(String(p.uid || '')) || !isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !em || isNaN(em) || em.getTime() > limite) {
            recusados++; continue;
        }
        const r = await db.dbRun(
            `INSERT INTO rota_pontos (rota_id, uid, latitude, longitude, precisao, velocidade, registrado_em) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (rota_id, uid) DO NOTHING`,
            [rota.id, String(p.uid), lat, lon, p.precisao == null ? null : Number(p.precisao), p.velocidade == null ? null : Number(p.velocidade), em.toISOString()]);
        if (r && r.changes === 0) repetidos++; else novos++;
    }
    const tot = await recalcular(db, rota.id);
    return { novos, repetidos, recusados, distanciaKm: tot.km, pontos: tot.pontos };
}

async function finalizarRota(db, ctx, rotaId, { em } = {}) {
    const rota = await rotaDoTecnico(db, ctx, rotaId);
    if (rota.status === 'finalizada') {
        return { rotaId: rota.id, jaFinalizada: true, distanciaKm: rota.distancia_km, pontos: rota.pontos, fim: rota.fim_em };
    }
    const d = em ? new Date(em) : null;
    const fim = d && !isNaN(d) && d.getTime() <= Date.now() + 5 * 60000 ? d.toISOString() : new Date().toISOString();
    await db.dbRun(`UPDATE rotas_tecnico SET status = 'finalizada', fim_em = ? WHERE id = ?`, [fim, rota.id]);
    const tot = await recalcular(db, rota.id);
    return { rotaId: rota.id, jaFinalizada: false, distanciaKm: tot.km, pontos: tot.pontos, fim };
}

async function rotasDoDia(db, ctx, dia, tecnicoId) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia || ''))) throw erro('Informe o dia no formato AAAA-MM-DD.');
    const alvo = ehAdmin(ctx) && tecnicoId ? String(tecnicoId) : ctx.usuarioId;
    const rotas = await db.dbAll(
        `SELECT id, chamado_id, status, inicio_em, fim_em, distancia_km, pontos FROM rotas_tecnico
          WHERE tenant_id = ? AND tecnico_id = ? AND (inicio_em AT TIME ZONE 'America/Sao_Paulo')::date = ?::date ORDER BY inicio_em`,
        [ctx.tenantId, alvo, dia]);
    for (const r of rotas) {
        r.trajeto = await db.dbAll('SELECT latitude, longitude, registrado_em FROM rota_pontos WHERE rota_id = ? ORDER BY registrado_em, id LIMIT 2000', [r.id]);
    }
    const total = rotas.reduce((s, r) => s + (Number(r.distancia_km) || 0), 0);
    return { dia, rotas, totalKm: Math.round(total * 100) / 100 };
}

async function limparPontosAntigos(db, dias) {
    const n = Math.max(7, Number(dias) || RETENCAO_DIAS);
    const r = await db.dbRun(`DELETE FROM rota_pontos WHERE registrado_em < NOW() - (?::int * INTERVAL '1 day')`, [n]);
    return { pontosApagados: (r && r.changes) || 0, dias: n };
}

module.exports = {
    buscarPeca, etiquetarEquipamento, buscarEquipamento,
    iniciarRota, enviarPontos, finalizarRota, rotasDoDia, limparPontosAntigos,
    _internos: { distanciaKm, haversineM, limpaCodigo, RETENCAO_DIAS },
};
