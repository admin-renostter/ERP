/**
 * Painel comercial — espelho do funil do CRM no ERP, com o histórico de etapas.
 *
 * O CRM guarda só a etapa ATUAL de cada negócio (e a hora em que ele entrou nela, `stage_changed_at`); o
 * histórico de passagens quase não existe (1 registro em 17/12/2026). Por isso o ERP lê os negócios de hora
 * em hora pelo MCP do CRM (ferramentas crm_list_pipelines, crm_list_stages, crm_list_leads; token atual,
 * só leitura) e anota em `crm_funil_historico` cada entrada e saída de etapa que percebe. Daí saem a
 * conversão por etapa e o tempo em cada etapa do painel.
 *
 * Tabelas: crm_funil_etapas (funis e etapas, com a ordem), crm_funil_espelho (um negócio por linha, como
 * está agora) e crm_funil_historico (entrou_em/saiu_em por etapa). Nada é escrito no CRM.
 */
const crypto = require('crypto');
const Config = require('../../config');

let enviar = (url, opts) => fetch(url, opts);
function _usarFetch(f) { enviar = f || ((url, opts) => fetch(url, opts)); }
const crmBase = () => String(Config.texto('CRM_API_URL')).replace(/\/+$/, '');

/** Chama uma ferramenta do MCP do CRM e devolve o conteúdo estruturado. */
async function ferramenta(nome, args = {}) {
    const token = Config.texto('CRM_API_TOKEN');
    if (!token) throw Object.assign(new Error('CRM_API_TOKEN não configurado.'), { code: 'SEM_TOKEN' });
    const r = await enviar(`${crmBase()}/api/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: crypto.randomBytes(4).toString('hex'), method: 'tools/call', params: { name: nome, arguments: args } }),
    });
    const texto = await r.text().catch(() => '');
    if (!r.ok) throw new Error(`CRM (${nome}) respondeu ${r.status}`);
    // resposta em SSE ("data: {...}") ou JSON puro
    const linha = texto.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).pop() || texto;
    let j; try { j = JSON.parse(linha); } catch (_) { throw new Error(`CRM (${nome}): resposta ilegível`); }
    if (j.error) throw new Error(`CRM (${nome}): ${j.error.message || 'erro'}`);
    const res = j.result || {};
    if (res.isError) throw new Error(`CRM (${nome}): ${((res.content || [])[0] || {}).text || 'erro'}`.slice(0, 300));
    if (res.structuredContent) return res.structuredContent;
    try { return JSON.parse(((res.content || [])[0] || {}).text || '{}'); } catch (_) { return {}; }
}

const ts = (v) => (v ? new Date(v) : null);
function origemDo(l) {
    const cf = l.custom_fields || {};
    return String(cf.origem || cf.canal || l.source || 'sem origem').toLowerCase().slice(0, 60);
}

async function sincronizarEtapas(db, tenant, agora) {
    const { pipelines = [] } = await ferramenta('crm_list_pipelines');
    const etapas = new Map();
    for (const p of pipelines.filter((x) => !x.is_archived)) {
        const { etapas: lista = [] } = await ferramenta('crm_list_stages', { pipeline_id: p.id });
        for (const e of lista) {
            etapas.set(e.id, { ...e, pipeline_id: p.id });
            await db.dbRun(`INSERT INTO crm_funil_etapas (tenant_id, stage_id, pipeline_id, funil, funil_padrao, etapa, posicao, ganho, perdido, atualizado_em)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (tenant_id, stage_id) DO UPDATE SET pipeline_id = EXCLUDED.pipeline_id, funil = EXCLUDED.funil, funil_padrao = EXCLUDED.funil_padrao,
                    etapa = EXCLUDED.etapa, posicao = EXCLUDED.posicao, ganho = EXCLUDED.ganho, perdido = EXCLUDED.perdido, atualizado_em = EXCLUDED.atualizado_em`,
            [tenant, e.id, p.id, p.name, p.is_default ? 1 : 0, e.name, Number(e.position) || 0, e.is_won ? 1 : 0, e.is_lost ? 1 : 0, agora]);
        }
    }
    return { funis: pipelines.length, etapas: etapas.size };
}

async function abrir(db, tenant, lead, stageId, quando) {
    await db.dbRun(`INSERT INTO crm_funil_historico (id, tenant_id, lead_id, pipeline_id, stage_id, entrou_em) VALUES (?, ?, ?, ?, ?, ?)`,
        [`fh_${crypto.randomBytes(8).toString('hex')}`, tenant, lead.id, lead.pipeline_id, stageId, quando]);
}
async function fechar(db, leadId, quando, para) {
    await db.dbRun(`UPDATE crm_funil_historico SET saiu_em = GREATEST(entrou_em, ?), saiu_para = ? WHERE lead_id = ? AND saiu_em IS NULL`, [quando, para, leadId]);
}

/** Aplica um negócio lido do CRM: atualiza o espelho e registra entradas/saídas de etapa. */
async function aplicar(db, tenant, l, agora) {
    const prev = await db.dbGet('SELECT * FROM crm_funil_espelho WHERE lead_id = ?', [l.id]);
    const entrada = ts(l.stage_changed_at) || ts(l.created_at) || agora;
    const fechouEm = ts(l.closed_at) || agora;
    const status = ['won', 'lost'].includes(l.status) ? l.status : 'open';
    let mudou = 0;
    if (!prev) {
        await abrir(db, tenant, l, l.stage_id, entrada);
        if (status !== 'open') await fechar(db, l.id, fechouEm, status);
        mudou = 1;
    } else {
        if (prev.status !== 'open' && status === 'open') { await abrir(db, tenant, l, l.stage_id, entrada); mudou = 1; } // reaberto
        else if (prev.stage_id !== l.stage_id) {
            await fechar(db, l.id, entrada, l.stage_id);
            await abrir(db, tenant, l, l.stage_id, entrada);
            mudou = 1;
        }
        if (prev.status === 'open' && status !== 'open') { await fechar(db, l.id, fechouEm, status); mudou = 1; }
    }
    await db.dbRun(`INSERT INTO crm_funil_espelho (lead_id, tenant_id, pipeline_id, stage_id, status, titulo, origem, valor, valor_recorrente, criado_em, etapa_desde,
            fechado_em, motivo_perda, perdido_na_etapa, nao_comercial, contato_id, visto_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (lead_id) DO UPDATE SET pipeline_id = EXCLUDED.pipeline_id, stage_id = EXCLUDED.stage_id, status = EXCLUDED.status, titulo = EXCLUDED.titulo,
            origem = EXCLUDED.origem, valor = EXCLUDED.valor, valor_recorrente = EXCLUDED.valor_recorrente, etapa_desde = EXCLUDED.etapa_desde,
            fechado_em = EXCLUDED.fechado_em, motivo_perda = EXCLUDED.motivo_perda, perdido_na_etapa = EXCLUDED.perdido_na_etapa,
            nao_comercial = EXCLUDED.nao_comercial, contato_id = EXCLUDED.contato_id, visto_em = EXCLUDED.visto_em, removido_em = NULL`,
    [l.id, tenant, l.pipeline_id, l.stage_id, status, String(l.title || '').slice(0, 200), origemDo(l),
        l.value_cents != null ? Number(l.value_cents) / 100 : null, l.recurring_value_cents != null ? Number(l.recurring_value_cents) / 100 : null,
        ts(l.created_at) || agora, entrada, status === 'open' ? null : fechouEm, l.lost_reason ? String(l.lost_reason).slice(0, 300) : null,
        l.lost_from_stage_id || null, l.nao_comercial_em ? 1 : 0, l.contact_id || null, agora]);
    return mudou;
}

/** Rotina de hora em hora. Sem token, não faz nada (o painel avisa). */
async function sincronizar(db, { tenant = 'tnt_default', agora = new Date() } = {}) {
    if (!Config.texto('CRM_API_TOKEN')) return { resultado: 'sem_token' };
    const etapas = await sincronizarEtapas(db, tenant, agora);
    let cursor, paginas = 0, lidos = 0, mudancas = 0;
    const vistos = new Set();
    do {
        const r = await ferramenta('crm_list_leads', { limit: 100, ...(cursor ? { cursor } : {}) });
        for (const l of r.leads || []) {
            if (!l || !l.id || vistos.has(l.id)) continue;
            vistos.add(l.id);
            lidos++;
            mudancas += await aplicar(db, tenant, l, agora);
        }
        cursor = r.cursor || null;
        paginas++;
    } while (cursor && paginas < 100);
    // o que sumiu do CRM (apagado ou arquivado) sai do painel, mas o histórico fica
    if (paginas < 100 && vistos.size) {
        await db.dbRun(`UPDATE crm_funil_espelho SET removido_em = ? WHERE tenant_id = ? AND removido_em IS NULL AND NOT (lead_id = ANY(?))`, [agora, tenant, [...vistos]]);
    }
    return { resultado: 'ok', ...etapas, negocios: lidos, mudancas };
}

module.exports = { sincronizar, aplicar, ferramenta, origemDo, _usarFetch };
