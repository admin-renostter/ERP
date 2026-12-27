/**
 * App do técnico: leitura de código (peça e equipamento) e rota do deslocamento.
 *
 *  - buscarPeca(): acha a peça do estoque pelo SKU ou pelo código de barras (EAN).
 *  - etiquetarEquipamento() / buscarEquipamento(): código de etiqueta do equipamento (QR "RENO:EQ:<código>").
 *  - iniciarRota() / enviarPontos() / finalizarRota() / rotasDoDia(): trajeto até o cliente, só com ciência do técnico.
 *  - baixarPeca() / registrarEntrada() / pedidosAbertos(): estoque pelo app (baixa no chamado e entrada por leitura);
 *  - limparPontosAntigos(): apaga os pontos brutos após o prazo e mantém o resumo (data, km, duração).
 *
 * Regras:
 *  - o estoque que as telas usam mora em erp_colecoes (coleção "inventory", JSON): SKU em "sku", EAN em "barcode";
 *  - técnico só vê equipamento de cliente em que tem chamado aberto; admin e superadmin veem todos;
 *  - a rota só começa com consentimento explícito e só em chamado do próprio técnico;
 *  - ponto novo é idempotente por "uid"; pontos imprecisos (> 100 m) ou impossíveis (> 60 m/s) não somam quilômetros.
 */
const crypto = require('crypto');

const erro = (msg, status, code) => Object.assign(new Error(msg), { status: status || 400 }, code ? { code } : {});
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

// ---- consentimento da localização: versão do texto, quando o técnico aceitou e quando retirou ----
// O texto e a versão podem ser trocados sem deploy, em config_sistema (chaves ROTA_CONSENTIMENTO_VERSAO e
// ROTA_CONSENTIMENTO_ITENS, uma lista JSON de { titulo, texto }). Trocou o texto? Troque a versão junto:
// quem aceitou outra versão precisa aceitar de novo antes da próxima rota.
const CONSENTIMENTO_PADRAO = {
    versao: '1', // o app antigo não enviava versão: vale como 1
    itens: [
        { titulo: 'O que é registrado', texto: 'A posição do seu aparelho (latitude, longitude, precisão e velocidade) a cada cerca de 30 metros ou 20 segundos, depois que você tocar em "Iniciar deslocamento".' },
        { titulo: 'Quando para', texto: 'Quando você tocar em "Cheguei ao cliente". Antes de iniciar e depois de encerrar, sua posição não é registrada. O Android mostra uma notificação fixa enquanto a rota estiver ativa.' },
        { titulo: 'Para que serve', texto: 'Comprovar o deslocamento até o cliente, calcular os quilômetros e avisar ao cliente que o técnico está a caminho.' },
        { titulo: 'Quem vê', texto: 'Você e a gestão da Renostter. O cliente vê apenas o aviso de "técnico a caminho", sem o seu trajeto.' },
        { titulo: 'Por quanto tempo', texto: 'Os pontos detalhados são apagados depois de ' + RETENCAO_DIAS + ' dias. Fica só o resumo da rota: data, distância e duração.' },
        { titulo: 'Seus direitos', texto: 'Você pode ver os seus dados, pedir correção ou apagamento ao encarregado de dados da Renostter (veja a Política de Privacidade) e retirar este consentimento quando quiser, pelo próprio app.' },
    ],
};

async function textoDoConsentimento(db) {
    let versao = CONSENTIMENTO_PADRAO.versao;
    let itens = CONSENTIMENTO_PADRAO.itens;
    try {
        const v = await db.dbGet(`SELECT valor FROM config_sistema WHERE chave = 'ROTA_CONSENTIMENTO_VERSAO'`);
        const i = await db.dbGet(`SELECT valor FROM config_sistema WHERE chave = 'ROTA_CONSENTIMENTO_ITENS'`);
        if (v && String(v.valor).trim()) versao = String(v.valor).trim().slice(0, 40);
        if (i && i.valor) {
            const lista = JSON.parse(i.valor);
            if (Array.isArray(lista) && lista.length && lista.every((x) => x && typeof x.titulo === 'string' && typeof x.texto === 'string')) {
                itens = lista.map((x) => ({ titulo: x.titulo, texto: x.texto }));
            }
        }
    } catch (e) { /* configuração ilegível: usa o texto padrão */ }
    return { versao, itens, retencaoDias: RETENCAO_DIAS };
}

async function consentimentoDe(db, ctx) {
    const texto = await textoDoConsentimento(db);
    const ativo = await db.dbGet(
        `SELECT aceito_em FROM consentimentos_localizacao WHERE tenant_id = ? AND usuario_id = ? AND versao = ? AND revogado_em IS NULL ORDER BY aceito_em DESC LIMIT 1`,
        [ctx.tenantId, ctx.usuarioId, texto.versao]);
    return Object.assign({}, texto, { aceito: !!ativo, aceitoEm: ativo ? ativo.aceito_em : null });
}

async function gravarAceite(db, ctx, versao) {
    const id = 'cl_' + crypto.randomBytes(8).toString('hex');
    await db.dbRun(
        `INSERT INTO consentimentos_localizacao (id, tenant_id, usuario_id, versao, aceito_em) VALUES (?, ?, ?, ?, NOW())`,
        [id, ctx.tenantId, ctx.usuarioId, versao]);
}

async function aceitarConsentimento(db, ctx, { versao } = {}) {
    const atual = await consentimentoDe(db, ctx);
    if (String(versao || '') !== atual.versao) throw erro('O aviso mudou. Leia a versão atual e confirme de novo.', 409, 'CONSENTIMENTO_VERSAO');
    if (!atual.aceito) await gravarAceite(db, ctx, atual.versao);
    return { versao: atual.versao, aceito: true };
}

// Retirar o consentimento encerra a rota que estiver ativa; os pontos já gravados seguem a regra de retenção
// (ou o pedido de apagamento ao encarregado).
async function revogarConsentimento(db, ctx) {
    await db.dbRun(`UPDATE consentimentos_localizacao SET revogado_em = NOW() WHERE tenant_id = ? AND usuario_id = ? AND revogado_em IS NULL`, [ctx.tenantId, ctx.usuarioId]);
    await db.dbRun(`UPDATE rotas_tecnico SET status = 'finalizada', fim_em = NOW() WHERE tenant_id = ? AND tecnico_id = ? AND status = 'ativa'`, [ctx.tenantId, ctx.usuarioId]);
    return { aceito: false };
}

async function exigirConsentimento(db, ctx, { consentimento, versao }) {
    const atual = await consentimentoDe(db, ctx);
    if (atual.aceito) return;
    const v = versao == null || String(versao) === '' ? '1' : String(versao);
    if (consentimento === true && v === atual.versao) {
        await gravarAceite(db, ctx, atual.versao);
        return;
    }
    throw erro('Para registrar a rota, confirme a ciência do rastreamento durante o deslocamento.', 400, 'CONSENTIMENTO_NECESSARIO');
}

async function iniciarRota(db, ctx, { chamadoId, consentimento, versao } = {}) {
    if (chamadoId) {
        if (!ID_RE.test(String(chamadoId))) throw erro('Chamado inválido.');
        const ch = await db.dbGet('SELECT id, tecnico_id FROM chamados WHERE id = ? AND tenant_id = ? AND COALESCE(deleted, 0) = 0', [chamadoId, ctx.tenantId]);
        if (!ch) throw erro('Chamado não encontrado.', 404);
        if (ch.tecnico_id !== ctx.usuarioId && !ehAdmin(ctx)) throw erro('Esse chamado não está atribuído a você.', 403);
    }
    const ativa = await db.dbGet(`SELECT * FROM rotas_tecnico WHERE tenant_id = ? AND tecnico_id = ? AND status = 'ativa' ORDER BY inicio_em DESC LIMIT 1`, [ctx.tenantId, ctx.usuarioId]);
    await exigirConsentimento(db, ctx, { consentimento, versao });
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
          WHERE tenant_id = ? AND tecnico_id = ? AND ((inicio_em AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo')::date = ?::date ORDER BY inicio_em`,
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

// ── Estoque pelo app: baixa de peça no chamado e entrada por leitura de código ──────────────
// O saldo mora em erp_colecoes (coleção "inventory", JSON). A baixa e o lançamento do movimento
// acontecem num único comando SQL (CTE), então nunca fica saldo baixado sem movimento, nem o contrário.
const QTD_MAX = 1000;
const quantidadeInteira = (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0 || n > QTD_MAX) throw erro(`Quantidade inválida (use um número inteiro de 1 a ${QTD_MAX}).`);
    return n;
};
const idMovimento = (ctx, uid) => 'sm_app_' + crypto.createHash('sha256').update(ctx.usuarioId + ':' + uid).digest('hex').slice(0, 16);
const dadosDe = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

async function produtoPorId(db, ctx, id) {
    if (!ID_RE.test(String(id || ''))) throw erro('Peça inválida.');
    const row = await db.dbGet(
        `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'inventory' AND id = ? AND excluido_em IS NULL`, [ctx.tenantId, id]);
    if (!row) throw erro('Peça não encontrada no estoque.', 404);
    return dadosDe(row.dados);
}

/** Lança a peça no chamado do técnico: baixa o saldo e registra a saída "pendente" (o cliente decide depois). */
async function baixarPeca(db, ctx, ch, a, em) {
    const qtd = quantidadeInteira(a.quantidade);
    const p = await produtoPorId(db, ctx, a.produtoId);
    const saldo = Number(p.currentStock) || 0;
    if (saldo < qtd) throw erro(`Saldo insuficiente de ${p.name || p.sku}: há ${saldo} e você pediu ${qtd}.`, 409);
    const movId = idMovimento(ctx, a.uid);
    const preco = Number(p.salePrice || p.sellPrice) || 0;
    const mov = {
        id: movId, productId: p.id, productName: p.name || p.sku, productSku: p.sku || null,
        type: 'saida', quantity: -qtd, status: 'pendente', unitPrice: preco,
        ticketId: ch.id, ticketNum: ch.numero || null, technicianId: ctx.usuarioId, technicianName: ctx.nome || '',
        notes: `Adicionado pelo app no chamado ${ch.numero || ch.id}`, origem: 'app-tecnico', createdAt: em, createdBy: ctx.usuarioId, createdByName: ctx.nome || '',
    };
    const quem = ctx.nome || ctx.usuarioId;
    const rows = await db.dbAll(
        `WITH baixa AS (
            UPDATE erp_colecoes
               SET dados = jsonb_set(dados, '{currentStock}', to_jsonb(COALESCE((dados->>'currentStock')::numeric, 0) - ?::numeric)),
                   atualizado_por = ?, atualizado_em = NOW()
             WHERE tenant_id = ? AND colecao = 'inventory' AND id = ? AND excluido_em IS NULL
               AND COALESCE((dados->>'currentStock')::numeric, 0) >= ?::numeric
         RETURNING dados)
         INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por, criado_em, atualizado_em)
         SELECT ?, 'stock_movements', ?, ?::jsonb || jsonb_build_object('balanceAfter', (baixa.dados->>'currentStock')::numeric), ?, ?, NOW(), NOW() FROM baixa
         ON CONFLICT (tenant_id, colecao, id) DO NOTHING
         RETURNING (dados->>'balanceAfter')::numeric AS saldo`,
        [qtd, quem, ctx.tenantId, p.id, qtd, ctx.tenantId, movId, JSON.stringify(mov), quem, quem]);
    if (!rows || !rows.length) throw erro(`Saldo insuficiente de ${p.name || p.sku}. Atualize o estoque e tente de novo.`, 409);
    return { movimentoId: movId, produto: p.name || p.sku, sku: p.sku || null, quantidade: qtd, saldoApos: Number(rows[0].saldo) };
}

/**
 * Entrada de estoque por leitura (conferência/recebimento). Só admin e superadmin.
 * Com "pedidoId", confere contra o pedido de compra (não passa do que falta receber) e atualiza o pedido.
 */
async function registrarEntrada(db, ctx, body) {
    if (!ehAdmin(ctx)) throw erro('Só administrador registra entrada de estoque pelo app.', 403);
    const b = body || {};
    const uid = String(b.uid || '');
    if (!UID_RE.test(uid)) throw erro('Identificador da ação inválido.');
    const ja = await db.dbGet('SELECT resultado FROM campo_acoes WHERE uid = ? AND usuario_id = ?', [uid, ctx.usuarioId]);
    if (ja) return Object.assign({ repetida: true }, JSON.parse(ja.resultado || '{}'));

    const qtd = quantidadeInteira(b.quantidade);
    const peca = await buscarPeca(db, ctx, b.codigo);
    const p = await produtoPorId(db, ctx, peca.id);
    const nota = b.nota ? String(b.nota).slice(0, 60) : null;
    const em = new Date().toISOString();
    const quem = ctx.nome || ctx.usuarioId;
    let pedido = null, itens = null, indice = -1, antigo = null;

    if (b.pedidoId) {
        if (!ID_RE.test(String(b.pedidoId))) throw erro('Pedido inválido.');
        const row = await db.dbGet(
            `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'purchase_orders' AND id = ? AND excluido_em IS NULL`, [ctx.tenantId, b.pedidoId]);
        if (!row) throw erro('Pedido de compra não encontrado.', 404);
        antigo = dadosDe(row.dados);
        pedido = antigo;
        if (pedido.status !== 'aberto' && pedido.status !== 'parcial') throw erro(`O pedido ${pedido.number || ''} já está ${pedido.status}.`, 409);
        itens = (pedido.items || []).map((i) => Object.assign({}, i));
        indice = itens.findIndex((i) => i.productId === p.id);
        if (indice < 0) throw erro(`${p.name || p.sku} não faz parte do pedido ${pedido.number || ''}.`, 409);
        const falta = Math.max(0, (Number(itens[indice].qty) || 0) - (Number(itens[indice].recebido) || 0));
        if (qtd > falta) throw erro(`O pedido espera mais ${falta} un. de ${p.name || p.sku}; você leu ${qtd}.`, 409);
    }

    const movId = idMovimento(ctx, uid);
    const mov = {
        id: movId, productId: p.id, productName: p.name || p.sku, productSku: p.sku || null, type: 'entrada', quantity: qtd,
        supplierId: pedido ? pedido.supplierId || null : null, supplierName: pedido ? pedido.supplierName || null : null, invoiceNumber: nota,
        unitCost: (indice >= 0 && Number(itens[indice].unitCost)) || Number(p.costPrice) || 0, ticketId: null, ticketNum: null,
        technicianId: ctx.usuarioId, technicianName: quem, notes: pedido ? `Recebimento do pedido ${pedido.number} (app)` : 'Entrada conferida pelo app',
        purchaseOrderId: pedido ? pedido.id : null, origem: 'app-tecnico', createdAt: em, createdBy: ctx.usuarioId, createdByName: quem,
    };

    // se o pedido mudou desde a leitura (outra pessoa recebeu ao mesmo tempo), nada é gravado
    if (pedido) {
        itens[indice].recebido = (Number(itens[indice].recebido) || 0) + qtd;
        const tudo = itens.every((i) => (Number(i.recebido) || 0) >= (Number(i.qty) || 0));
        const novo = Object.assign({}, pedido, { items: itens, status: tudo ? 'recebido' : 'parcial', ultimoRecebimentoEm: em });
        const r = await db.dbAll(
            `UPDATE erp_colecoes SET dados = ?::jsonb, atualizado_por = ?, atualizado_em = NOW()
              WHERE tenant_id = ? AND colecao = 'purchase_orders' AND id = ? AND dados = ?::jsonb RETURNING id`,
            [JSON.stringify(novo), quem, ctx.tenantId, pedido.id, JSON.stringify(antigo)]);
        if (!r || !r.length) throw erro('O pedido mudou enquanto você lia. Abra o pedido de novo e repita a leitura.', 409);
    }
    const rows = await db.dbAll(
        `WITH entrada AS (
            UPDATE erp_colecoes
               SET dados = jsonb_set(dados, '{currentStock}', to_jsonb(COALESCE((dados->>'currentStock')::numeric, 0) + ?::numeric)),
                   atualizado_por = ?, atualizado_em = NOW()
             WHERE tenant_id = ? AND colecao = 'inventory' AND id = ? AND excluido_em IS NULL
         RETURNING dados)
         INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por, criado_em, atualizado_em)
         SELECT ?, 'stock_movements', ?, ?::jsonb || jsonb_build_object('balanceAfter', (entrada.dados->>'currentStock')::numeric), ?, ?, NOW(), NOW() FROM entrada
         ON CONFLICT (tenant_id, colecao, id) DO NOTHING
         RETURNING (dados->>'balanceAfter')::numeric AS saldo`,
        [qtd, quem, ctx.tenantId, p.id, ctx.tenantId, movId, JSON.stringify(mov), quem, quem]);
    if (!rows || !rows.length) throw erro('Não foi possível dar entrada nessa peça agora.', 500);
    const resultado = { ok: true, produto: p.name || p.sku, sku: p.sku || null, quantidade: qtd, saldoApos: Number(rows[0].saldo), pedido: pedido ? pedido.number || pedido.id : null };
    await db.dbRun(`INSERT INTO campo_acoes (uid, tenant_id, usuario_id, tipo, chamado_id, resultado) VALUES (?, ?, ?, 'entrada', NULL, ?)`,
        [uid, ctx.tenantId, ctx.usuarioId, JSON.stringify(resultado)]).catch(() => {});
    return resultado;
}

/** Pedidos de compra abertos ou parciais, para escolher no recebimento. Só admin e superadmin. */
async function pedidosAbertos(db, ctx) {
    if (!ehAdmin(ctx)) throw erro('Só administrador vê os pedidos de compra pelo app.', 403);
    const rows = await db.dbAll(
        `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'purchase_orders' AND excluido_em IS NULL
            AND dados->>'status' IN ('aberto', 'parcial') ORDER BY atualizado_em DESC LIMIT 50`, [ctx.tenantId]);
    return rows.map((r) => {
        const o = dadosDe(r.dados);
        return {
            id: o.id, numero: o.number || o.id, fornecedor: o.supplierName || '', status: o.status,
            itens: (o.items || []).map((i) => ({ produtoId: i.productId, nome: i.name, sku: i.sku || null,
                pedido: Number(i.qty) || 0, recebido: Number(i.recebido) || 0 })),
        };
    });
}

// ── Etiquetas QR dos equipamentos (página de impressão do ERP; só admin e superadmin) ───────
async function listarEquipamentos(db, ctx, busca) {
    if (!ehAdmin(ctx)) throw erro('Só administrador imprime etiquetas de equipamento.', 403);
    const q = String(busca || '').trim().slice(0, 60);
    const like = '%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
    const rows = await db.dbAll(
        `SELECT e.id, e.etiqueta, e.marca, e.modelo, e.numero_serie, c.nome AS cliente_nome, c.fantasia AS cliente_fantasia
           FROM equipamentos e LEFT JOIN clientes c ON c.id = e.cliente_id
          WHERE e.tenant_id = ?
            AND (? = '' OR e.marca ILIKE ? OR e.modelo ILIKE ? OR e.numero_serie ILIKE ? OR e.etiqueta ILIKE ? OR c.nome ILIKE ? OR c.fantasia ILIKE ?)
          ORDER BY (e.etiqueta IS NULL) DESC, c.nome, e.modelo LIMIT 200`,
        [ctx.tenantId, q, like, like, like, like, like, like]);
    return rows.map((r) => ({
        id: r.id, etiqueta: r.etiqueta || null, marca: r.marca || '', modelo: r.modelo || '', numeroSerie: r.numero_serie || '',
        cliente: r.cliente_fantasia || r.cliente_nome || '',
    }));
}

/** Gera (ou devolve) a etiqueta de cada equipamento e o QR em PNG, prontos para imprimir. */
async function gerarEtiquetas(db, ctx, ids) {
    if (!ehAdmin(ctx)) throw erro('Só administrador imprime etiquetas de equipamento.', 403);
    if (!Array.isArray(ids) || !ids.length) throw erro('Escolha ao menos um equipamento.');
    if (ids.length > 100) throw erro('Imprima no máximo 100 etiquetas por vez.', 413);
    const QRCode = require('qrcode');
    const saida = [];
    for (const id of [...new Set(ids.map(String))]) {
        const e = await etiquetarEquipamento(db, ctx, id);
        const d = await db.dbGet(
            `SELECT e.marca, e.modelo, e.numero_serie, c.nome AS cliente_nome, c.fantasia AS cliente_fantasia
               FROM equipamentos e LEFT JOIN clientes c ON c.id = e.cliente_id WHERE e.id = ? AND e.tenant_id = ?`, [id, ctx.tenantId]);
        saida.push({
            id, etiqueta: e.etiqueta, qr: e.qr, nova: e.nova,
            png: await QRCode.toDataURL(e.qr, { errorCorrectionLevel: 'M', margin: 1, width: 360 }),
            cliente: d ? d.cliente_fantasia || d.cliente_nome || '' : '', marca: d ? d.marca || '' : '', modelo: d ? d.modelo || '' : '',
            numeroSerie: d ? d.numero_serie || '' : '',
        });
    }
    return saida;
}

module.exports = {
    buscarPeca, etiquetarEquipamento, buscarEquipamento, baixarPeca, registrarEntrada, pedidosAbertos,
    listarEquipamentos, gerarEtiquetas,
    iniciarRota, enviarPontos, finalizarRota, rotasDoDia, limparPontosAntigos,
    consentimentoDe, aceitarConsentimento, revogarConsentimento,
    _internos: { distanciaKm, haversineM, limpaCodigo, RETENCAO_DIAS, CONSENTIMENTO_PADRAO },
};
