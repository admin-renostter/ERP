/**
 * Painel comercial (aba "Comercial" do painel executivo): o caminho inteiro, da empresa achada pela prospecção
 * até o contrato assinado, num período.
 *
 *   prospeccao  Sellbird: empresas achadas, e-mails enviados, respostas, respostas positivas, descadastros
 *               (tabela prospeccao_diaria, gravada no servidor uma vez por dia a partir do banco do Sellbird)
 *   funil       CRM (espelho do ERP): negócios novos por origem, conversão por etapa, tempo em cada etapa,
 *               ganhos e motivos de perda
 *   reunioes    ERP: reuniões feitas, atas aprovadas, ações da Renostter abertas e vencidas por responsável
 *   propostas   CRM (módulo Propostas): enviadas, valor, taxa de aceite, tempo da reunião à proposta
 *   resultado   ERP: contratos assinados, receita recorrente nova, ticket médio, inadimplência dos clientes novos
 *
 * Cada bloco diz a amostra; sem dado suficiente o bloco diz isso, em vez de mostrar uma taxa de 1 caso.
 */
const AMOSTRA_MINIMA = 5;
const DIA = 864e5;
const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pct = (a, b) => (b ? r1((100 * a) / b) : null);
const isoDia = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const diaDe = (v) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10));
const media = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const mediana = (xs) => { if (!xs.length) return null; const o = [...xs].sort((a, b) => a - b); const m = Math.floor(o.length / 2); return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2; };

function periodo({ de, ate, agora = new Date() } = {}) {
    const fim = ate ? new Date(`${String(ate).slice(0, 10)}T23:59:59.999-03:00`) : agora;
    const ini = new Date(`${de ? String(de).slice(0, 10) : isoDia(new Date(fim.getTime() - 89 * DIA))}T00:00:00-03:00`);
    return { ini, fim, de: isoDia(ini), ate: isoDia(fim), dias: Math.max(1, Math.round((fim - ini) / DIA)) };
}

async function seguro(fn, avisos, nome) {
    try { return await fn(); } catch (e) { avisos.push(`${nome}: ${e.message}`); return null; }
}

/* ---------- prospecção (Sellbird) ---------- */
async function prospeccao(db, tenant, p) {
    const linhas = await db.dbAll(`SELECT * FROM prospeccao_diaria WHERE tenant_id = ? AND dia <= ? ORDER BY dia`, [tenant, p.ate]);
    if (!linhas.length) return { disponivel: false, motivo: 'O Sellbird ainda não mandou números para o ERP.' };
    const ult = linhas[linhas.length - 1];
    const antes = [...linhas].reverse().find((l) => diaDe(l.dia) < p.de) || null;
    const delta = (k) => Number(ult[k] || 0) - Number(antes ? antes[k] || 0 : 0);
    const enviados = delta('emails_enviados');
    const respostas = delta('respostas');
    return {
        disponivel: true,
        atualizado_em: ult.atualizado_em, envio: ult.envio_status || null,
        empresas_total: Number(ult.empresas || 0), empresas_novas: delta('empresas'), prospects: Number(ult.prospects || 0),
        emails_enviados: enviados, respostas, respostas_positivas: delta('respostas_positivas'), descadastros: delta('descadastros'),
        taxa_resposta: enviados >= AMOSTRA_MINIMA ? pct(respostas, enviados) : null,
        serie: linhas.filter((l) => diaDe(l.dia) >= p.de).map((l) => ({ dia: diaDe(l.dia), empresas: Number(l.empresas || 0), emails_enviados: Number(l.emails_enviados || 0), respostas: Number(l.respostas || 0) })),
    };
}

/* ---------- funil (espelho do CRM) ---------- */
async function funil(db, tenant, p, { pipeline, agora }) {
    const etapasTodas = await db.dbAll(`SELECT * FROM crm_funil_etapas WHERE tenant_id = ? ORDER BY funil_padrao DESC, funil, posicao`, [tenant]);
    if (!etapasTodas.length) return { disponivel: false, motivo: 'O ERP ainda não leu o funil do CRM (a leitura roda de hora em hora).' };
    const funis = [...new Map(etapasTodas.map((e) => [e.pipeline_id, { id: e.pipeline_id, nome: e.funil, padrao: !!Number(e.funil_padrao) }])).values()];
    const pid = pipeline && funis.some((f) => f.id === pipeline) ? pipeline : funis[0].id;
    const etapas = etapasTodas.filter((e) => e.pipeline_id === pid && !Number(e.ganho) && !Number(e.perdido));
    const pos = new Map(etapasTodas.map((e) => [e.stage_id, Number(e.posicao)]));
    const nomeEtapa = new Map(etapasTodas.map((e) => [e.stage_id, e.etapa]));

    const negocios = await db.dbAll(`SELECT * FROM crm_funil_espelho WHERE tenant_id = ? AND pipeline_id = ? AND removido_em IS NULL AND COALESCE(nao_comercial, 0) = 0`, [tenant, pid]);
    const hist = await db.dbAll(`SELECT h.* FROM crm_funil_historico h JOIN crm_funil_espelho e ON e.lead_id = h.lead_id
        WHERE h.tenant_id = ? AND h.pipeline_id = ? AND e.removido_em IS NULL AND COALESCE(e.nao_comercial, 0) = 0`, [tenant, pid]);
    const porLead = new Map();
    hist.forEach((h) => { if (!porLead.has(h.lead_id)) porLead.set(h.lead_id, []); porLead.get(h.lead_id).push(h); });
    const dentro = (d) => d && new Date(d) >= p.ini && new Date(d) <= p.fim;

    // negócios novos por origem
    const novos = negocios.filter((n) => dentro(n.criado_em));
    const origens = new Map();
    novos.forEach((n) => {
        const o = origens.get(n.origem) || { origem: n.origem, novos: 0, ganhos: 0, perdidos: 0 };
        o.novos++; if (n.status === 'won') o.ganhos++; if (n.status === 'lost') o.perdidos++;
        origens.set(n.origem, o);
    });

    // conversão por etapa (coorte: negócios criados no período). Funil em linha: estar na etapa k = passou pelas anteriores.
    const alcance = (n) => {
        if (n.status === 'won') return Infinity;
        const vistos = (porLead.get(n.lead_id) || []).map((h) => pos.get(h.stage_id) ?? -Infinity);
        vistos.push(pos.get(n.status === 'lost' && n.perdido_na_etapa ? n.perdido_na_etapa : n.stage_id) ?? -Infinity);
        return Math.max(...vistos);
    };
    const alc = novos.map((n) => ({ n, a: alcance(n) }));
    const conversao = etapas.map((e, i) => {
        const prox = etapas[i + 1] || null;
        const entraram = alc.filter((x) => x.a >= Number(e.posicao)).length;
        const passaram = prox ? alc.filter((x) => x.a >= Number(prox.posicao)).length : alc.filter((x) => x.n.status === 'won').length;
        const parados = alc.filter((x) => x.n.status === 'open' && x.n.stage_id === e.stage_id).length;
        return { stage_id: e.stage_id, etapa: e.etapa, proxima: prox ? prox.etapa : 'Ganho', entraram, passaram, parados,
            taxa: entraram >= AMOSTRA_MINIMA ? pct(passaram, entraram) : null };
    });

    // tempo em cada etapa: passagens concluídas que saíram no período + quem está parado agora
    const hoje = agora.getTime();
    const tempos = etapas.map((e) => {
        const saidas = hist.filter((h) => h.stage_id === e.stage_id && h.saiu_em && dentro(h.saiu_em)).map((h) => (new Date(h.saiu_em) - new Date(h.entrou_em)) / DIA);
        const abertos = negocios.filter((n) => n.status === 'open' && n.stage_id === e.stage_id).map((n) => (hoje - new Date(n.etapa_desde)) / DIA);
        return { stage_id: e.stage_id, etapa: e.etapa, passagens: saidas.length,
            dias_medio: saidas.length >= AMOSTRA_MINIMA ? r1(media(saidas)) : null, dias_mediana: saidas.length >= AMOSTRA_MINIMA ? r1(mediana(saidas)) : null,
            parados_agora: abertos.length, dias_parado_medio: abertos.length ? r1(media(abertos)) : null, dias_parado_max: abertos.length ? r1(Math.max(...abertos)) : null };
    });

    // resultado do funil no período
    const ganhos = negocios.filter((n) => n.status === 'won' && dentro(n.fechado_em));
    const perdidos = negocios.filter((n) => n.status === 'lost' && dentro(n.fechado_em));
    const motivos = new Map();
    perdidos.forEach((n) => { const k = n.motivo_perda || 'sem motivo informado'; const m = motivos.get(k) || { motivo: k, quantidade: 0, valor: 0, etapas: new Map() };
        m.quantidade++; m.valor += Number(n.valor || 0); const et = nomeEtapa.get(n.perdido_na_etapa) || '—'; m.etapas.set(et, (m.etapas.get(et) || 0) + 1); motivos.set(k, m); });
    const diasAteFechar = ganhos.map((n) => (new Date(n.fechado_em) - new Date(n.criado_em)) / DIA);
    const passagens = hist.filter((h) => h.saiu_em).length;

    return {
        disponivel: true, funis, pipeline_id: pid, funil: funis.find((f) => f.id === pid).nome,
        abertos: negocios.filter((n) => n.status === 'open').length,
        novos: novos.length, ganhos: ganhos.length, perdidos: perdidos.length,
        valor_ganho: r2(ganhos.reduce((s, n) => s + Number(n.valor || 0), 0)),
        conversao_geral: novos.length >= AMOSTRA_MINIMA ? pct(novos.filter((n) => n.status === 'won').length, novos.length) : null,
        dias_ate_fechar: diasAteFechar.length >= AMOSTRA_MINIMA ? r1(mediana(diasAteFechar)) : null,
        por_origem: [...origens.values()].sort((a, b) => b.novos - a.novos),
        conversao, tempos,
        motivos_perda: [...motivos.values()].map((m) => ({ motivo: m.motivo, quantidade: m.quantidade, valor: r2(m.valor), etapas: [...m.etapas].map(([etapa, q]) => ({ etapa, quantidade: q })) }))
            .sort((a, b) => b.quantidade - a.quantidade),
        historico_desde: hist.length ? hist.reduce((m, h) => (new Date(h.criado_em || h.entrou_em) < m ? new Date(h.criado_em || h.entrou_em) : m), new Date()) : null,
        passagens_registradas: passagens,
        amostra_minima: AMOSTRA_MINIMA,
    };
}

/* ---------- reuniões ---------- */
async function reunioes(db, tenant, p, { agora, tarefasDoCrm }) {
    const rs = await db.dbAll(`SELECT id, titulo, cliente, crm_lead_id, data_reuniao, responsavel_nome, status, ata_json, ata_revisada_json, aprovada_em
        FROM reunioes WHERE tenant_id = ? AND data_reuniao BETWEEN ? AND ?`, [tenant, p.ini, p.fim]);
    const hoje = isoDia(agora);
    const tarefas = tarefasDoCrm ? await tarefasDoCrm([...new Set(rs.map((r) => r.crm_lead_id).filter(Boolean))]) : new Map();
    const porResp = new Map();
    let acoes = 0, abertas = 0, vencidas = 0, semResposta = 0;
    rs.forEach((r) => {
        let ata = null;
        try { ata = JSON.parse(r.ata_revisada_json || 'null'); } catch (_) { ata = null; }
        if (!ata || !['aprovada', 'enviada_crm'].includes(r.status)) return;
        (ata.acoes || []).filter((a) => a.lado !== 'cliente').forEach((a) => {
            acoes++;
            const t = a.crm_tarefa_id ? tarefas.get(a.crm_tarefa_id) : null;
            const feita = t ? t.feita : false;
            if (a.crm_tarefa_id && !t) semResposta++;
            const prazo = (t && t.prazo) || a.prazo || null;
            const nome = a.responsavel || r.responsavel_nome || 'Sem responsável';
            const x = porResp.get(nome) || { responsavel: nome, acoes: 0, abertas: 0, vencidas: 0 };
            x.acoes++;
            if (!feita) { x.abertas++; abertas++; if (prazo && String(prazo).slice(0, 10) < hoje) { x.vencidas++; vencidas++; } }
            porResp.set(nome, x);
        });
    });
    const aprovadas = rs.filter((r) => ['aprovada', 'enviada_crm'].includes(r.status)).length;
    return {
        feitas: rs.filter((r) => !['agendada', 'cancelada'].includes(r.status)).length, atas_aprovadas: aprovadas, aguardando_revisao: rs.filter((r) => r.status === 'aguardando_revisao').length,
        com_negocio: rs.filter((r) => r.crm_lead_id).length,
        acoes, acoes_abertas: abertas, acoes_vencidas: vencidas, acoes_sem_situacao: semResposta,
        por_responsavel: [...porResp.values()].sort((a, b) => b.vencidas - a.vencidas || b.abertas - a.abertas),
    };
}

/* ---------- propostas (CRM) ---------- */
async function propostas(db, tenant, p, { listarPropostas }) {
    const todas = await listarPropostas();
    const doPeriodo = todas.filter((x) => x.created_at && new Date(x.created_at) >= p.ini && new Date(x.created_at) <= p.fim && x.status !== 'substituida');
    const enviadas = doPeriodo.filter((x) => ['enviada', 'aceita', 'recusada', 'vencida'].includes(x.status));
    const aceitas = doPeriodo.filter((x) => x.status === 'aceita');
    const decididas = doPeriodo.filter((x) => ['aceita', 'recusada', 'vencida'].includes(x.status));
    // tempo da reunião (mais recente antes da proposta, do mesmo negócio) até a proposta
    const leads = [...new Set(doPeriodo.map((x) => x.lead_id).filter(Boolean))];
    const reun = leads.length ? await db.dbAll(`SELECT crm_lead_id, data_reuniao FROM reunioes WHERE tenant_id = ? AND crm_lead_id = ANY(?)`, [tenant, leads]) : [];
    const dias = doPeriodo.map((x) => {
        const antes = reun.filter((r) => r.crm_lead_id === x.lead_id && new Date(r.data_reuniao) <= new Date(x.created_at)).map((r) => new Date(r.data_reuniao));
        return antes.length ? (new Date(x.created_at) - Math.max(...antes)) / DIA : null;
    }).filter((d) => d != null);
    const total = (xs) => r2(xs.reduce((s, x) => s + Number(x.total_cents || 0), 0) / 100);
    return {
        criadas: doPeriodo.length, enviadas: enviadas.length, valor_enviado: total(enviadas), aceitas: aceitas.length, valor_aceito: total(aceitas),
        recusadas: doPeriodo.filter((x) => x.status === 'recusada').length, vencidas: doPeriodo.filter((x) => x.status === 'vencida').length,
        taxa_aceite: decididas.length >= AMOSTRA_MINIMA ? pct(aceitas.length, decididas.length) : null, decididas: decididas.length,
        dias_reuniao_ate_proposta: dias.length >= AMOSTRA_MINIMA ? r1(mediana(dias)) : null, com_reuniao: dias.length,
    };
}

/* ---------- resultado (ERP) ---------- */
async function resultado(db, tenant, p, { agora }) {
    const cs = await db.dbAll(`SELECT id, cliente_id, valor_mensal, frequencia_cobranca, tipo_contrato, origem, assinado_em, data_inicio FROM contratos
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND COALESCE(assinado_em, CASE WHEN status = 'Ativo' THEN CAST(data_inicio AS TIMESTAMP) END) BETWEEN ? AND ?`, [tenant, p.ini, p.fim]);
    const recorrentes = cs.filter((c) => c.frequencia_cobranca && c.frequencia_cobranca !== 'unique');
    const unicos = cs.filter((c) => !c.frequencia_cobranca || c.frequencia_cobranca === 'unique');
    const mrrNovo = recorrentes.reduce((s, c) => s + Number(c.valor_mensal || 0), 0);
    const clientes = [...new Set(cs.map((c) => c.cliente_id))];
    const dias = Number(process.env.INADIMPLENCIA_DIAS) > 0 ? Number(process.env.INADIMPLENCIA_DIAS) : 5;
    const limite = isoDia(new Date(agora.getTime() - dias * DIA));
    const inad = clientes.length ? await db.dbGet(`SELECT COUNT(DISTINCT cliente_id) AS clientes, COALESCE(SUM(COALESCE(valor_final, valor_inicial)), 0) AS valor FROM fin_contas
        WHERE tipo = 'receber' AND data_pagamento IS NULL AND status IN ('aberto', 'atrasado') AND data_vencimento < ? AND cliente_id = ANY(?) AND (tenant_id = ? OR tenant_id IS NULL)`, [limite, clientes, tenant]) : null;
    return {
        assinados: cs.length, do_crm: cs.filter((c) => c.origem === 'crm').length, recorrentes: recorrentes.length, unicos: unicos.length,
        receita_recorrente_nova: r2(mrrNovo), ticket_medio_mensal: recorrentes.length ? r2(mrrNovo / recorrentes.length) : null,
        valor_unicos: r2(unicos.reduce((s, c) => s + Number(c.valor_mensal || 0), 0)),
        clientes_novos: clientes.length, inadimplentes_novos: inad ? Number(inad.clientes || 0) : 0, valor_inadimplente_novos: inad ? r2(inad.valor) : 0, dias_inadimplencia: dias,
    };
}

/* ---------- leitura do CRM para reuniões e propostas ---------- */
function leitoresDoCrm() {
    const base = String(process.env.CRM_API_URL || 'https://crm.renostter.com').replace(/\/+$/, '');
    const get = async (caminho) => {
        const r = await fetch(`${base}${caminho}`, { headers: { Authorization: `Bearer ${process.env.CRM_API_TOKEN}`, Accept: 'application/json' } });
        if (!r.ok) throw new Error(`CRM respondeu ${r.status}`);
        const j = await r.json();
        return j && j.data !== undefined ? j.data : j;
    };
    return {
        listarPropostas: async () => {
            const out = [];
            for (let pag = 0, cursor = null; pag < 20; pag++) {
                const d = await get(`/api/v1/proposals?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
                const lista = Array.isArray(d) ? d : (d && (d.items || d.propostas)) || [];
                out.push(...lista);
                cursor = d && !Array.isArray(d) ? d.next_cursor || null : null;
                if (!cursor || lista.length < 100) break;
            }
            return out;
        },
        tarefasDoCrm: async (leads) => {
            const m = new Map();
            for (const l of leads.slice(0, 40)) {
                let ts = [];
                try { ts = await get(`/api/v1/tasks?lead_id=${encodeURIComponent(l)}&limit=100`); } catch (_) { ts = []; }
                (Array.isArray(ts) ? ts : []).forEach((t) => m.set(String(t.id), {
                    feita: ['done', 'completed', 'concluida', 'concluída'].includes(String(t.status || '').toLowerCase()), prazo: t.due_date || null }));
            }
            return m;
        },
    };
}

async function painel(db, tenant, { de, ate, pipeline, agora = new Date(), crm = null } = {}) {
    const p = periodo({ de, ate, agora });
    const avisos = [];
    const temToken = !!process.env.CRM_API_TOKEN;
    const leitor = crm || (temToken ? leitoresDoCrm() : null);
    if (!temToken && !crm) avisos.push('Sem o token do CRM: o funil e as propostas não são lidos.');
    const blocos = {
        prospeccao: await seguro(() => prospeccao(db, tenant, p), avisos, 'Prospecção'),
        funil: await seguro(() => funil(db, tenant, p, { pipeline, agora }), avisos, 'Funil'),
        reunioes: await seguro(() => reunioes(db, tenant, p, { agora, tarefasDoCrm: leitor && leitor.tarefasDoCrm }), avisos, 'Reuniões'),
        propostas: leitor ? await seguro(() => propostas(db, tenant, p, { listarPropostas: leitor.listarPropostas }), avisos, 'Propostas') : null,
        resultado: await seguro(() => resultado(db, tenant, p, { agora }), avisos, 'Resultado'),
    };
    return { periodo: { de: p.de, ate: p.ate, dias: p.dias }, ...blocos, avisos, amostra_minima: AMOSTRA_MINIMA, gerado_em: agora.toISOString() };
}

module.exports = { painel, periodo, AMOSTRA_MINIMA };
