/**
 * Pergunte ao ERP — Fases 2 e 3: o ERP procura os problemas sozinho e oferece a correção.
 *
 * Modelo de problema: sinal (o que foi visto) · causa · impacto (R$, prazo) · ação.
 *   1. Detectar  — verificações prontas, SEM IA (rodam de hora em hora e no botão "Verificar agora").
 *   2. Explicar  — a IA descreve a causa em linguagem simples, só quando a pessoa pede (nomes mascarados).
 *   3. Medir     — gravidade + valor em jogo, para ordenar os cartões.
 *   4. Propor    — ações prontas (nunca SQL livre): `preparar` mostra o antes e o depois.
 *   5. Confirmar — a ação só roda no 2º clique (`executar`), que confere tudo de novo e audita.
 *   6. Conferir  — a próxima verificação fecha o cartão se o problema sumiu; se persistir, ele continua.
 *
 * Só Admin e Super Admin veem os cartões (decisão de 02/12/2026).
 */
const crypto = require('crypto');

function erro(codigo, msg, status = 400) { const e = new Error(msg); e.code = codigo; e.status = status; return e; }
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const isoData = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const novoId = () => `prb_${crypto.randomBytes(8).toString('hex')}`;
function hojeSP(agora = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}
const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);
function somaDias(iso, dias) { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); }
const horasDesde = (v, agora) => { const d = v instanceof Date ? v : new Date(v); return isNaN(d) ? null : Math.max(0, Math.round((agora - d) / 3600000)); };
const ABERTOS_CH = "('Resolvido', 'Fechado', 'Cancelado')";
const RANK = { critica: 0, alta: 1, media: 2 };
const ROTULO_GRAV = { critica: 'Crítico', alta: 'Alto', media: 'Médio' };

/* ---------- envio (os testes trocam) ---------- */
let carteiro = (m) => require('./Mailer').enviarEmail(m);
function _usarCarteiro(f) { carteiro = f || ((m) => require('./Mailer').enviarEmail(m)); }
const appUrl = () => String(process.env.APP_PUBLIC_URL || 'https://erp.renostter.com').replace(/\/+$/, '');
const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mascararEmail = (e) => String(e || '').replace(/^(.).*(@.*)$/, '$1***$2');

/* ---------- 1. verificações (sem IA) ---------- */

const VERIFICACOES = {
    chamado_sem_tecnico: {
        area: 'Chamados', titulo: 'Chamado urgente sem técnico',
        async detectar(db, t, { agora }) {
            const rows = await db.dbAll(`SELECT ch.id, COALESCE(ch.numero, ch.id) AS numero, ch.titulo, ch.prioridade, ch.data_abertura, c.nome AS cliente
                FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id
                WHERE COALESCE(ch.tenant_id, ?) = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.status NOT IN ${ABERTOS_CH}
                  AND ch.tecnico_id IS NULL AND ch.prioridade IN ('Alta', 'Crítica') ORDER BY ch.data_abertura LIMIT 200`, [t, t]);
            return rows.map((r) => {
                const h = horasDesde(r.data_abertura, agora);
                return {
                    registro_tipo: 'chamado', registro_id: r.id,
                    titulo: `Chamado ${r.numero} (${r.prioridade}) está sem técnico`,
                    detalhe: `${r.titulo || 'Sem título'} · ${r.cliente || 'sem cliente'} · aberto há ${h == null ? '?' : h < 48 ? `${h} h` : `${Math.round(h / 24)} dias`}`,
                    gravidade: r.prioridade === 'Crítica' ? 'critica' : 'alta', impacto_valor: null,
                    link: `tickets.html?id=${encodeURIComponent(r.id)}`,
                    dados: { numero: r.numero, prioridade: r.prioridade, horas_aberto: h, cliente: r.cliente || null },
                    acoes: ['atribuir_tecnico'],
                };
            });
        },
    },
    sla_em_risco: {
        area: 'Chamados', titulo: 'SLA estourado ou perto de estourar',
        async detectar(db, t, { agora }) {
            const Sla = require('./chamados/sla');
            const rows = await db.dbAll(`SELECT ch.*, c.nome AS cliente_nome FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id
                WHERE COALESCE(ch.tenant_id, ?) = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.status NOT IN ${ABERTOS_CH}
                  AND ch.sla_estado = 'aberto' AND ch.sla_solucao_ate IS NOT NULL ORDER BY ch.data_abertura LIMIT 500`, [t, t]);
            const out = [];
            for (const ch of rows) {
                const s = Sla.situacaoAgora(ch, agora);
                const partes = [['resposta', s.resposta], ['solução', s.solucao]].filter(([, x]) => x && ['estourado', 'em_risco'].includes(x.estado));
                if (!partes.length) continue;
                const estourou = partes.some(([, x]) => x.estado === 'estourado');
                const texto = partes.map(([n, x]) => `${n} ${x.estado === 'estourado' ? 'estourada' : `em ${x.pct}% do prazo`}`).join(' · ');
                out.push({
                    registro_tipo: 'chamado', registro_id: ch.id,
                    titulo: `SLA do chamado ${ch.numero || ch.id} ${estourou ? 'estourou' : 'está perto de estourar'}`,
                    detalhe: `${ch.titulo || 'Sem título'} · ${ch.cliente_nome || 'sem cliente'} · ${texto}${ch.tecnico_id ? '' : ' · sem técnico'}`,
                    gravidade: estourou ? 'critica' : 'alta', impacto_valor: null,
                    link: `tickets.html?id=${encodeURIComponent(ch.id)}`,
                    dados: { numero: ch.numero || ch.id, prioridade: ch.prioridade, situacao: texto, tem_tecnico: !!ch.tecnico_id, cliente: ch.cliente_nome || null },
                    acoes: ch.tecnico_id ? [] : ['atribuir_tecnico'],
                });
            }
            return out;
        },
    },
    cobranca_vencida: {
        area: 'Cobranças', titulo: 'Cobrança vencida sem pagamento',
        async detectar(db, t, { hoje }) {
            const limite = somaDias(hoje, -3);
            const rows = await db.dbAll(`SELECT cb.id, cb.valor, cb.data_vencimento, c.nome AS cliente, c.email AS email
                FROM cobrancas cb LEFT JOIN clientes c ON c.id = cb.client_id
                WHERE COALESCE(cb.tenant_id, ?) = ? AND (cb.status = 'OVERDUE' OR cb.status IN ('PENDING', 'OPEN')) AND cb.data_vencimento <= ?
                ORDER BY cb.data_vencimento LIMIT 200`, [t, t, limite]);
            const out = [];
            for (const r of rows) {
                const venc = isoData(r.data_vencimento);
                const dias = diasEntre(venc, hoje);
                const ult = await db.dbGet(`SELECT MAX(created_at) AS em FROM logs_auditoria WHERE entidade = 'reminder' AND entidade_id = ? AND acao <> 'FAILED'`, [String(r.id)]);
                const ultimo = ult && ult.em ? dataBr(isoData(ult.em)) : null;
                out.push({
                    registro_tipo: 'cobranca', registro_id: String(r.id),
                    titulo: `Cobrança de ${brl(r.valor)} vencida há ${dias} dias`,
                    detalhe: `${r.cliente || 'Sem cliente'} · venceu em ${dataBr(venc)} · ${ultimo ? `último lembrete em ${ultimo}` : 'nenhum lembrete registrado'}${r.email ? '' : ' · cliente sem e-mail'}`,
                    gravidade: dias >= 30 ? 'critica' : dias >= 15 ? 'alta' : 'media', impacto_valor: Number(r.valor) || 0,
                    link: 'cobrancas.html',
                    dados: { dias, vencimento: venc, valor: Number(r.valor) || 0, ultimo_lembrete: ultimo, tem_email: !!r.email, cliente: r.cliente || null },
                    acoes: r.email ? ['reenviar_cobranca'] : [],
                });
            }
            return out;
        },
    },
    contrato_sem_cobranca: {
        area: 'Cobranças', titulo: 'Contrato mensal ativo sem cobrança no mês',
        async detectar(db, t, { hoje }) {
            if (Number(hoje.slice(8, 10)) < 5) return []; // começo do mês: as cobranças ainda estão saindo
            const ini = `${hoje.slice(0, 8)}01`;
            const fim = somaDias(`${somaDias(ini, 32).slice(0, 8)}01`, -1);
            const rows = await db.dbAll(`SELECT ct.id, ct.tipo_contrato, ct.valor_mensal, c.nome AS cliente FROM contratos ct LEFT JOIN clientes c ON c.id = ct.cliente_id
                WHERE COALESCE(ct.tenant_id, ?) = ? AND ct.status = 'Ativo' AND ct.frequencia_cobranca IN ('monthly', 'mensal')
                  AND COALESCE(ct.valor_mensal, 0) > 0 AND ct.data_inicio < ?
                  AND NOT EXISTS (SELECT 1 FROM cobrancas cb WHERE cb.contract_id = ct.id AND cb.data_vencimento BETWEEN ? AND ? AND CAST(cb.status AS TEXT) NOT IN ('CANCELLED', 'CANCELED', 'REFUNDED'))
                ORDER BY ct.valor_mensal DESC LIMIT 200`, [t, t, ini, ini, fim]);
            return rows.map((r) => ({
                registro_tipo: 'contrato', registro_id: r.id,
                titulo: `Contrato ${r.id} sem cobrança em ${dataBr(ini).slice(3)}`,
                detalhe: `${r.cliente || 'Sem cliente'} · ${r.tipo_contrato || 'sem tipo'} · ${brl(r.valor_mensal)} por mês`,
                gravidade: 'media', impacto_valor: Number(r.valor_mensal) || 0,
                link: `contrato.html?id=${encodeURIComponent(r.id)}`,
                dados: { tipo: r.tipo_contrato, valor_mensal: Number(r.valor_mensal) || 0, mes: ini.slice(0, 7), cliente: r.cliente || null },
                acoes: [],
            }));
        },
    },
    pmoc_visita_atrasada: {
        area: 'PMOC', titulo: 'Visita preventiva atrasada',
        async detectar(db, t, { hoje }) {
            const rows = await db.dbAll(`SELECT v.id, v.contrato_id, v.data_prevista, v.status, ch.status AS chamado_status, COALESCE(ch.numero, ch.id) AS chamado_numero, c.nome AS cliente
                FROM contrato_visitas v LEFT JOIN chamados ch ON ch.id = v.chamado_id LEFT JOIN clientes c ON c.id = v.cliente_id
                WHERE COALESCE(v.tenant_id, ?) = ? AND (
                    (v.status = 'agendada' AND v.data_prevista < ?)
                    OR (v.status = 'chamado_aberto' AND v.data_prevista < ? AND (ch.status IS NULL OR ch.status NOT IN ${ABERTOS_CH})))
                ORDER BY v.data_prevista LIMIT 200`, [t, t, hoje, somaDias(hoje, -7)]);
            return rows.map((r) => {
                const prev = isoData(r.data_prevista);
                const dias = diasEntre(prev, hoje);
                return {
                    registro_tipo: 'visita', registro_id: r.id,
                    titulo: `Visita preventiva atrasada há ${dias} dias`,
                    detalhe: `${r.cliente || 'Sem cliente'} · contrato ${r.contrato_id} · prevista para ${dataBr(prev)}${r.chamado_numero ? ` · chamado ${r.chamado_numero} (${r.chamado_status})` : ' · sem chamado aberto'}`,
                    gravidade: dias >= 15 ? 'alta' : 'media', impacto_valor: null,
                    link: `contrato.html?id=${encodeURIComponent(r.contrato_id)}`,
                    dados: { dias, prevista: prev, contrato_id: r.contrato_id, chamado: r.chamado_numero || null, cliente: r.cliente || null },
                    acoes: [],
                };
            });
        },
    },
    contrato_parado: {
        area: 'Contratos', titulo: 'Contrato parado na esteira',
        async detectar(db, t, { agora }) {
            const limite = new Date(agora.getTime() - 5 * 86400000);
            const rows = await db.dbAll(`SELECT ct.id, ct.status, ct.updated_at, ct.valor_mensal, ct.frequencia_cobranca, c.nome AS cliente FROM contratos ct LEFT JOIN clientes c ON c.id = ct.cliente_id
                WHERE COALESCE(ct.tenant_id, ?) = ? AND ct.status IN ('Aguardando aprovação', 'Enviado', 'Em assinatura') AND ct.updated_at < ?
                ORDER BY ct.updated_at LIMIT 200`, [t, t, limite]);
            return rows.map((r) => {
                const dias = Math.round((horasDesde(r.updated_at, agora) || 0) / 24);
                return {
                    registro_tipo: 'contrato', registro_id: r.id,
                    titulo: `Contrato ${r.id} parado em "${r.status}" há ${dias} dias`,
                    detalhe: `${r.cliente || 'Sem cliente'} · ${brl(r.valor_mensal)}${r.status === 'Em assinatura' ? ' · a Autentique já lembra o cliente; confira no contrato' : ''}`,
                    gravidade: dias >= 10 ? 'alta' : 'media', impacto_valor: Number(r.valor_mensal) || 0,
                    link: `contrato.html?id=${encodeURIComponent(r.id)}`,
                    dados: { status: r.status, dias, cliente: r.cliente || null },
                    acoes: ['Aguardando aprovação', 'Enviado'].includes(r.status) ? ['lembrete_contrato'] : [],
                };
            });
        },
    },
};

/* ---------- varredura ---------- */

async function gravarAchado(db, t, verificacao, a, agora) {
    const atual = await db.dbGet(`SELECT id, status, ignorado_ate FROM problemas WHERE tenant_id = ? AND verificacao = ? AND registro_id = ?`, [t, verificacao, a.registro_id]);
    const campos = [a.registro_tipo, VERIFICACOES[verificacao].area, a.titulo, a.detalhe, a.gravidade, a.impacto_valor, a.link, JSON.stringify({ ...a.dados, acoes: a.acoes || [] })];
    if (!atual) {
        await db.dbRun(`INSERT INTO problemas (id, tenant_id, verificacao, registro_id, registro_tipo, area, titulo, detalhe, gravidade, impacto_valor, link, dados_json, status, aberto_em, visto_em, vezes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aberto', ?, ?, 1)`, [novoId(), t, verificacao, a.registro_id, ...campos, agora, agora]);
        return 'novo';
    }
    const ignorado = atual.status === 'ignorado' && atual.ignorado_ate && new Date(atual.ignorado_ate) > agora;
    const reabre = atual.status === 'resolvido' || (atual.status === 'ignorado' && !ignorado);
    await db.dbRun(`UPDATE problemas SET registro_tipo = ?, area = ?, titulo = ?, detalhe = ?, gravidade = ?, impacto_valor = ?, link = ?, dados_json = ?, visto_em = ?, vezes = COALESCE(vezes, 0) + 1
        ${reabre ? ", status = 'aberto', aberto_em = ?, resolvido_em = NULL, ignorado_ate = NULL, alertado_em = NULL, explicacao = NULL" : ''} WHERE id = ?`,
    reabre ? [...campos, agora, agora, atual.id] : [...campos, agora, atual.id]);
    return reabre ? 'novo' : 'mantido';
}

/** Roda as verificações de um tenant (todas ou só as pedidas). Verificação que falha não fecha os cartões dela. */
async function varrer(db, { tenant = 'tnt_default', agora = new Date(), apenas = null } = {}) {
    const hoje = hojeSP(agora);
    const out = { novos: 0, mantidos: 0, resolvidos: 0, falhas: [] };
    for (const [id, v] of Object.entries(VERIFICACOES)) {
        if (apenas && !apenas.includes(id)) continue;
        let achados;
        try { achados = await v.detectar(db, tenant, { agora, hoje }); }
        catch (e) { out.falhas.push(`${id}: ${e.message}`); console.warn('[problemas]', id, e.message); continue; }
        const vistos = new Set();
        for (const a of achados) {
            vistos.add(String(a.registro_id));
            const r = await gravarAchado(db, tenant, id, a, agora);
            if (r === 'novo') out.novos++; else out.mantidos++;
        }
        const abertos = await db.dbAll(`SELECT id, registro_id FROM problemas WHERE tenant_id = ? AND verificacao = ? AND status IN ('aberto', 'ignorado')`, [tenant, id]);
        for (const p of abertos) {
            if (vistos.has(String(p.registro_id))) continue;
            await db.dbRun(`UPDATE problemas SET status = 'resolvido', resolvido_em = ? WHERE id = ?`, [agora, p.id]);
            out.resolvidos++;
        }
    }
    return out;
}

/** Problemas críticos novos vão para o e-mail de alertas (ALERTAS_EMAIL), uma vez cada. */
async function alertarCriticos(db, tenant, agora) {
    const novos = await db.dbAll(`SELECT id, titulo, detalhe FROM problemas WHERE tenant_id = ? AND status = 'aberto' AND gravidade = 'critica' AND alertado_em IS NULL ORDER BY aberto_em LIMIT 20`, [tenant]);
    if (!novos.length) return { enviados: 0 };
    const linhas = novos.map((p) => `- ${p.titulo}\n  ${p.detalhe || ''}`).join('\n');
    const r = await require('./alertas').alertar(`problemas.criticos.${tenant}`, `${novos.length} problema(s) crítico(s) no ERP`,
        `${linhas}\n\nVeja e corrija em ${appUrl()}/crm/admin/pergunte.html`);
    if (r && r.enviado) {
        for (const p of novos) await db.dbRun('UPDATE problemas SET alertado_em = ? WHERE id = ?', [agora, p.id]);
    }
    return { enviados: r && r.enviado ? novos.length : 0 };
}

/** Rotina de hora em hora: todos os tenants com clientes. */
async function rotina(db, { agora = new Date() } = {}) {
    const ts = await db.dbAll(`SELECT DISTINCT COALESCE(tenant_id, 'tnt_default') AS t FROM clientes`);
    const tenants = [...new Set(['tnt_default', ...ts.map((r) => r.t)])];
    const total = { tenants: tenants.length, novos: 0, resolvidos: 0, falhas: 0, alertas: 0 };
    for (const t of tenants) {
        const r = await varrer(db, { tenant: t, agora });
        total.novos += r.novos; total.resolvidos += r.resolvidos; total.falhas += r.falhas.length;
        total.alertas += (await alertarCriticos(db, t, agora)).enviados;
    }
    return total;
}

/* ---------- leitura para a tela ---------- */

function paraTela(p) {
    let d = {}; try { d = JSON.parse(p.dados_json || '{}'); } catch (e) { d = {}; }
    const acoes = (d.acoes || []).filter((a) => ACOES[a]).map((a) => ({ id: a, rotulo: ACOES[a].rotulo }));
    return {
        id: p.id, verificacao: p.verificacao, area: p.area, titulo: p.titulo, detalhe: p.detalhe,
        gravidade: p.gravidade, gravidade_rotulo: ROTULO_GRAV[p.gravidade] || p.gravidade,
        impacto_valor: p.impacto_valor == null ? null : Number(p.impacto_valor), impacto: p.impacto_valor == null ? null : brl(p.impacto_valor),
        link: p.link, aberto_em: p.aberto_em, visto_em: p.visto_em, vezes: Number(p.vezes) || 1,
        explicacao: p.explicacao || null, acoes,
    };
}

async function listar(db, { tenant = 'tnt_default', agora = new Date() } = {}) {
    const rows = await db.dbAll(`SELECT * FROM problemas WHERE tenant_id = ? AND (status = 'aberto' OR (status = 'ignorado' AND ignorado_ate <= ?))`, [tenant, agora]);
    const itens = rows.map(paraTela).sort((a, b) => (RANK[a.gravidade] ?? 9) - (RANK[b.gravidade] ?? 9) || (b.impacto_valor || 0) - (a.impacto_valor || 0) || String(a.aberto_em).localeCompare(String(b.aberto_em)));
    const porArea = {};
    for (const p of itens) porArea[p.area] = (porArea[p.area] || 0) + 1;
    const ult = await db.dbGet(`SELECT MAX(visto_em) AS em FROM problemas WHERE tenant_id = ?`, [tenant]);
    const valor = itens.reduce((s, p) => s + (p.impacto_valor || 0), 0);
    return {
        itens: itens.slice(0, 100), total: itens.length, por_area: porArea,
        criticos: itens.filter((p) => p.gravidade === 'critica').length,
        valor_em_jogo: brl(valor), ultima_verificacao: ult && ult.em ? ult.em : null,
        verificacoes: Object.entries(VERIFICACOES).map(([id, v]) => ({ id, area: v.area, titulo: v.titulo })),
    };
}

async function buscar(db, tenant, id) {
    const p = await db.dbGet(`SELECT * FROM problemas WHERE id = ? AND tenant_id = ?`, [id, tenant]);
    if (!p) throw erro('NAO_ENCONTRADO', 'Problema não encontrado.', 404);
    return p;
}

async function auditar(db, usuario, acao, p, detalhes) {
    try {
        await db.dbRun(`INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [usuario.id || null, usuario.nome || null, acao, p.registro_tipo, p.registro_id, JSON.stringify({ problema_id: p.id, verificacao: p.verificacao, origem: 'Pergunte ao ERP', ...detalhes }), new Date()]);
    } catch (e) { console.warn('[problemas] auditoria falhou:', e.message); }
}

async function ignorar(db, { tenant, id, dias = 7, usuario = {}, agora = new Date() }) {
    const p = await buscar(db, tenant, id);
    const n = Math.min(Math.max(Math.round(Number(dias) || 7), 1), 90);
    const ate = new Date(agora.getTime() + n * 86400000);
    await db.dbRun(`UPDATE problemas SET status = 'ignorado', ignorado_ate = ? WHERE id = ?`, [ate, p.id]);
    await auditar(db, usuario, 'problema.ignorar', p, { dias: n });
    return { id: p.id, ignorado_ate: ate.toISOString() };
}

/* ---------- 2. explicar (IA, sob demanda) ---------- */

async function explicar(db, { tenant, id, usuario = {} }) {
    const p = await buscar(db, tenant, id);
    let d = {}; try { d = JSON.parse(p.dados_json || '{}'); } catch (e) { d = {}; }
    const nomes = d.cliente ? [d.cliente] : [];
    const IA = require('./ia/cliente');
    const r = await IA.perguntar(db, {
        tarefa: 'problemas.explicar', json: true, usuario, tenant, maxTokens: 400, temperatura: 0.2, timeoutMs: 20000, mascara: { nomes },
        sistema: 'Você ajuda a equipe de uma empresa de climatização a resolver problemas do ERP. Em português do Brasil, em no máximo 3 frases curtas: '
            + 'diga a causa mais provável e o que fazer primeiro. Use só os dados abaixo; não invente números. Formato: {"explicacao": "…"}',
        texto: `Verificação: ${VERIFICACOES[p.verificacao] ? VERIFICACOES[p.verificacao].titulo : p.verificacao}\nProblema: ${p.titulo}\nDetalhe: ${p.detalhe || ''}\nDados: ${JSON.stringify({ ...d, acoes: undefined })}`,
    });
    const texto = String((r.json && r.json.explicacao) || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!texto) throw erro('IA_RESPOSTA_INVALIDA', 'A IA respondeu sem explicação. Tente de novo.', 502);
    await db.dbRun(`UPDATE problemas SET explicacao = ?, explicado_em = ? WHERE id = ?`, [texto, new Date(), p.id]);
    return { id: p.id, explicacao: texto };
}

/* ---------- 3. ações prontas (sempre com dois cliques) ---------- */

const ACOES = {
    atribuir_tecnico: {
        rotulo: 'Atribuir técnico',
        async preparar(db, t, p, { agora }) {
            const ch = await db.dbGet(`SELECT id, COALESCE(numero, id) AS numero, tecnico_id, status FROM chamados WHERE id = ? AND COALESCE(tenant_id, ?) = ?`, [p.registro_id, t, t]);
            if (!ch) throw erro('NAO_ENCONTRADO', 'Chamado não encontrado.', 404);
            if (ch.tecnico_id) throw erro('JA_RESOLVIDO', 'Este chamado já tem técnico. Atualize a lista.', 409);
            const Agenda = require('./agenda');
            const tecs = await db.dbAll(`SELECT id, COALESCE(name, nome) AS nome FROM usuarios WHERE role IN ('tech', 'tecnico') AND COALESCE(ativo, 1) = 1 AND excluido_em IS NULL ORDER BY COALESCE(name, nome)`);
            if (!tecs.length) throw erro('SEM_TECNICO', 'Nenhum técnico ativo cadastrado no ERP. Cadastre em Usuários com o perfil Técnico.', 409);
            let livres = [];
            try { livres = await Agenda.sugerir(db, t, { duracao: 2, desde: agora, dias: 5 }); } catch (e) { livres = []; }
            const livre = new Map(livres.map((l) => [l.tecnico_id, l.inicio]));
            const opcoes = tecs.map((x) => ({ id: x.id, nome: x.nome, livre_em: livre.get(x.id) || null }))
                .sort((a, b) => (a.livre_em ? 0 : 1) - (b.livre_em ? 0 : 1) || String(a.livre_em || '').localeCompare(String(b.livre_em || '')));
            return {
                resumo: `O chamado ${ch.numero} passa de "sem técnico" para o técnico escolhido. Sugestão: quem tem o horário livre mais cedo na agenda.`,
                antes: 'sem técnico', opcoes, padrao: opcoes[0].id,
            };
        },
        async executar(db, t, p, escolha, usuario, ctx) {
            const prep = await ACOES.atribuir_tecnico.preparar(db, t, p, ctx);
            const tec = prep.opcoes.find((o) => o.id === escolha);
            if (!tec) throw erro('ESCOLHA_INVALIDA', 'Escolha um técnico da lista.', 400);
            const u = await db.dbRun(`UPDATE chamados SET tecnico_id = ?, updated_at = ? WHERE id = ? AND tecnico_id IS NULL`, [tec.id, ctx.agora, p.registro_id]);
            if (!u.changes) throw erro('MUDOU', 'Alguém mudou este chamado agora. Atualize a lista.', 409);
            await db.dbRun(`INSERT INTO chamado_comentarios (id, chamado_id, autor_id, autor_nome, autor_papel, texto, interno, tenant_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
                [`cmt_${crypto.randomBytes(8).toString('hex')}`, p.registro_id, usuario.id || null, usuario.nome || 'Sistema', 'admin', `Técnico atribuído: ${tec.nome} (pelo Pergunte ao ERP).`, t, ctx.agora]);
            return { antes: 'sem técnico', depois: tec.nome, mensagem: `Chamado atribuído a ${tec.nome}.` };
        },
    },
    reenviar_cobranca: {
        rotulo: 'Reenviar cobrança',
        async preparar(db, t, p, { hoje, agora }) {
            const cb = await db.dbGet(`SELECT cb.id, cb.valor, cb.status, cb.data_vencimento, cb.link_pagamento, cb.pdf_url, cb.linha_digitavel, c.nome AS cliente, c.email
                FROM cobrancas cb LEFT JOIN clientes c ON c.id = cb.client_id WHERE cb.id = ? AND COALESCE(cb.tenant_id, ?) = ?`, [p.registro_id, t, t]);
            if (!cb) throw erro('NAO_ENCONTRADO', 'Cobrança não encontrada.', 404);
            if (!['OVERDUE', 'PENDING', 'OPEN'].includes(String(cb.status))) throw erro('JA_RESOLVIDO', 'Esta cobrança não está mais em aberto. Atualize a lista.', 409);
            if (!cb.email) throw erro('SEM_EMAIL', 'O cliente não tem e-mail cadastrado. Cadastre no cliente e tente de novo.', 409);
            const recente = await db.dbGet(`SELECT MAX(created_at) AS em FROM logs_auditoria WHERE entidade = 'reminder' AND acao = 'MANUAL' AND entidade_id = ?`, [String(cb.id)]);
            if (recente && recente.em && agora - new Date(recente.em) < 24 * 3600000) throw erro('JA_ENVIADO', 'Já foi reenviada nas últimas 24 horas.', 409);
            const venc = isoData(cb.data_vencimento);
            return {
                resumo: `Envia ao cliente o link de pagamento de ${brl(cb.valor)} (venceu em ${dataBr(venc)}, há ${diasEntre(venc, hoje)} dias) para ${mascararEmail(cb.email)}.`,
                antes: 'sem lembrete agora', opcoes: null, padrao: null, _cb: cb,
            };
        },
        async executar(db, t, p, escolha, usuario, ctx) {
            const prep = await ACOES.reenviar_cobranca.preparar(db, t, p, ctx);
            const cb = prep._cb;
            const venc = isoData(cb.data_vencimento);
            const link = cb.link_pagamento || cb.pdf_url || null;
            const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter Climatização</p>
<p>Olá, ${escHtml(cb.cliente || 'cliente')}.</p>
<p>A cobrança de <b>${escHtml(brl(cb.valor))}</b> com vencimento em <b>${escHtml(dataBr(venc))}</b> ainda aparece em aberto para nós.</p>
${link ? `<p><a href="${escHtml(link)}" style="display:inline-block;background:#0088cc;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Pagar agora</a></p>` : ''}
${cb.linha_digitavel ? `<p style="font-size:13px">Linha digitável: ${escHtml(cb.linha_digitavel)}</p>` : ''}
<p style="font-size:13px;color:#57606a">Se você já pagou, desconsidere este e-mail. Dúvidas? Responda esta mensagem.</p></div>`;
            const text = `Olá, ${cb.cliente || 'cliente'}.\nA cobrança de ${brl(cb.valor)} com vencimento em ${dataBr(venc)} ainda aparece em aberto.\n${link ? `Pagar: ${link}\n` : ''}${cb.linha_digitavel ? `Linha digitável: ${cb.linha_digitavel}\n` : ''}Se você já pagou, desconsidere.`;
            const r = await carteiro({ to: cb.email, subject: `Renostter — cobrança de ${brl(cb.valor)} vencida em ${dataBr(venc)}`, html, text });
            if (r && r.mode === 'falhou') throw erro('ENVIO_FALHOU', 'O e-mail não saiu. Confira o SMTP e tente de novo.', 502);
            await db.dbRun(`INSERT INTO logs_auditoria (entidade, entidade_id, acao, user_id, user_name, detalhes_json, created_at) VALUES ('reminder', ?, 'MANUAL', ?, ?, ?, ?)`,
                [String(cb.id), usuario.id || null, usuario.nome || null, JSON.stringify({ cobrancaId: String(cb.id), sentTo: mascararEmail(cb.email), origem: 'Pergunte ao ERP', modo: r && r.mode }), ctx.agora]);
            return { antes: 'sem lembrete agora', depois: `e-mail ${r && r.mode === 'smtp' ? 'enviado' : 'registrado (SMTP desligado)'} para ${mascararEmail(cb.email)}`, mensagem: r && r.mode === 'smtp' ? 'Cobrança reenviada por e-mail.' : 'SMTP não configurado: o envio foi só registrado.' };
        },
    },
    lembrete_contrato: {
        rotulo: 'Enviar lembrete',
        async preparar(db, t, p) {
            const ct = await db.dbGet(`SELECT ct.id, ct.status, c.nome AS cliente FROM contratos ct LEFT JOIN clientes c ON c.id = ct.cliente_id WHERE ct.id = ? AND COALESCE(ct.tenant_id, ?) = ?`, [p.registro_id, t, t]);
            if (!ct) throw erro('NAO_ENCONTRADO', 'Contrato não encontrado.', 404);
            if (ct.status === 'Enviado') {
                return { resumo: `Reenvia ao cliente o e-mail de aceite do contrato ${ct.id} (o mesmo do botão "Reenviar e-mail" do contrato).`, antes: 'Enviado, sem resposta', opcoes: null, padrao: null, _ct: ct };
            }
            if (ct.status === 'Aguardando aprovação') {
                const aprovadores = await db.dbAll(`SELECT email FROM usuarios WHERE role IN ('admin', 'superadmin') AND COALESCE(ativo, 1) = 1 AND excluido_em IS NULL AND email IS NOT NULL`);
                if (!aprovadores.length) throw erro('SEM_APROVADOR', 'Nenhum administrador com e-mail para avisar.', 409);
                return { resumo: `Avisa por e-mail ${aprovadores.length} administrador(es) que o contrato ${ct.id} espera aprovação.`, antes: 'Aguardando aprovação', opcoes: null, padrao: null, _ct: ct, _para: aprovadores.map((a) => a.email) };
            }
            throw erro('JA_RESOLVIDO', `O contrato está em "${ct.status}": não há lembrete a enviar. Atualize a lista.`, 409);
        },
        async executar(db, t, p, escolha, usuario, ctx) {
            const prep = await ACOES.lembrete_contrato.preparar(db, t, p, ctx);
            const ct = prep._ct;
            if (ct.status === 'Enviado') {
                const r = await require('./contratos/assinatura').reenviarEmail(db, t, ct.id, usuario);
                return { antes: 'Enviado, sem resposta', depois: `e-mail de aceite reenviado (${r.email})`, mensagem: 'E-mail de aceite reenviado ao cliente.' };
            }
            const url = `${appUrl()}/crm/admin/contrato.html?id=${encodeURIComponent(ct.id)}`;
            const r = await carteiro({
                to: prep._para.join(','), subject: `Contrato ${ct.id} aguardando sua aprovação`,
                html: `<div style="font-family:Arial,sans-serif;color:#12303f"><p>O contrato <b>${escHtml(ct.id)}</b> (${escHtml(ct.cliente || 'sem cliente')}) está aguardando aprovação há ${escHtml(p.titulo.replace(/.*há /, ''))}.</p><p><a href="${escHtml(url)}">Abrir o contrato</a></p></div>`,
                text: `O contrato ${ct.id} está aguardando aprovação.\n${url}`,
            });
            if (r && r.mode === 'falhou') throw erro('ENVIO_FALHOU', 'O e-mail não saiu. Confira o SMTP e tente de novo.', 502);
            return { antes: 'Aguardando aprovação', depois: `aviso enviado a ${prep._para.length} administrador(es)`, mensagem: r && r.mode === 'smtp' ? 'Aprovadores avisados por e-mail.' : 'SMTP não configurado: o aviso foi só registrado.' };
        },
    },
};

function acaoDo(p, acao) {
    let d = {}; try { d = JSON.parse(p.dados_json || '{}'); } catch (e) { d = {}; }
    if (!ACOES[acao] || !(d.acoes || []).includes(acao)) throw erro('ACAO_INVALIDA', 'Esta ação não vale para este problema.', 400);
    if (p.status !== 'aberto') throw erro('JA_RESOLVIDO', 'Este problema não está mais aberto. Atualize a lista.', 409);
    return ACOES[acao];
}

/** 1º clique: mostra o que vai mudar. Nada é alterado. */
async function prepararAcao(db, { tenant, id, acao, agora = new Date() }) {
    const p = await buscar(db, tenant, id);
    const a = acaoDo(p, acao);
    const r = await a.preparar(db, tenant, p, { agora, hoje: hojeSP(agora) });
    return { problema_id: p.id, acao, rotulo: a.rotulo, resumo: r.resumo, antes: r.antes, opcoes: r.opcoes, padrao: r.padrao };
}

/** 2º clique: confere tudo de novo, executa, audita e reverifica o problema. */
async function executarAcao(db, { tenant, id, acao, escolha = null, usuario = {}, agora = new Date() }) {
    const p = await buscar(db, tenant, id);
    const a = acaoDo(p, acao);
    const ctx = { agora, hoje: hojeSP(agora) };
    const r = await a.executar(db, tenant, p, escolha, usuario, ctx);
    await auditar(db, usuario, `problema.acao.${acao}`, p, { antes: r.antes, depois: r.depois });
    await varrer(db, { tenant, agora, apenas: [p.verificacao] });
    const depois = await db.dbGet('SELECT status FROM problemas WHERE id = ?', [p.id]);
    return { problema_id: p.id, acao, mensagem: r.mensagem, antes: r.antes, depois: r.depois, status: depois ? depois.status : null };
}

module.exports = { VERIFICACOES, ACOES, varrer, rotina, alertarCriticos, listar, ignorar, explicar, prepararAcao, executarAcao, _usarCarteiro };
