/**
 * IA-1 — Chamados/OS. A IA só sugere; quem confirma é a pessoa na tela do chamado.
 *
 *   classificar(db, { chamadoId, usuario, tenant })  categoria, prioridade, equipamento, motivo, perguntas ao cliente
 *   resumir(db, { chamadoId, usuario, tenant })      resumo para o cliente + registro técnico (base do PMOC)
 *   sugestoes(db, { chamadoId, tenant })             últimas sugestões guardadas (classificação e resumo)
 *   classificarEmSegundoPlano(db, ...)               usado quando o cliente abre chamado pelo portal
 *
 * Categorias e prioridades usam as mesmas chaves da tela (js/db-remote.js), para "Aplicar" gravar pelo
 * mesmo caminho que a pessoa usaria à mão.
 */
const crypto = require('crypto');
const IA = require('./cliente');

const CATEGORIAS = {
    corretiva: 'Manutenção corretiva: equipamento com defeito, parado, pingando, fazendo barulho, não gela, desarma',
    preventiva: 'Manutenção preventiva programada (limpeza de filtros, revisão periódica) sem defeito relatado',
    higienizacao: 'Higienização/limpeza completa do aparelho, mau cheiro, mofo',
    instalacao: 'Instalação ou desinstalação de aparelho, mudança de lugar, infraestrutura nova',
    gas: 'Carga ou vazamento de gás refrigerante',
    pmoc: 'PMOC: plano de manutenção obrigatório, laudo, vistoria para órgão público, ART',
    outros: 'Orçamento, dúvida, visita técnica genérica ou o que não se encaixa acima',
};
const PRIORIDADES = {
    critica: 'Risco a pessoas ou ao patrimônio (cheiro de queimado, faísca, água caindo em quadro elétrico) ou parada em ambiente crítico (sala de servidores, hospital, câmara fria, laboratório)',
    alta: 'Equipamento parado ou sem refrigerar em loja, escritório ou consultório funcionando',
    media: 'Funciona, mas com problema (barulho, pingando pouco, gela pouco) ou cliente pede para esta semana',
    baixa: 'Orçamento, dúvida, agendamento de preventiva, sem urgência',
};

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}

const novoId = () => `ias_${crypto.randomBytes(8).toString('hex')}`;
const corta = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const lista = (v, n = 6) => (Array.isArray(v) ? v.map((x) => corta(x, 200)).filter(Boolean).slice(0, n) : []);

async function carregar(db, chamadoId, tenant) {
    const c = await db.dbGet(
        `SELECT id, numero, cliente_id, titulo, descricao, categoria, prioridade, status, data_abertura, observacoes_garantia, dados_json
         FROM chamados WHERE id = ? AND COALESCE(tenant_id, ?) = ? AND COALESCE(deleted, 0) = 0`, [chamadoId, tenant, tenant],
    );
    if (!c) throw erro('NAO_ENCONTRADO', 'Chamado não encontrado.', 404);
    const cliente = c.cliente_id ? await db.dbGet('SELECT nome, fantasia, endereco, cidade, telefone, celular, email FROM clientes WHERE id = ?', [c.cliente_id]) : null;
    const comentarios = await db.dbAll(
        `SELECT autor_papel, texto, interno, created_at FROM chamado_comentarios WHERE chamado_id = ? ORDER BY created_at, id LIMIT 40`, [chamadoId],
    );
    let dados = {};
    try { dados = c.dados_json ? JSON.parse(c.dados_json) : {}; } catch (_) { dados = {}; }
    return { chamado: c, cliente: cliente || {}, comentarios: comentarios || [], dados };
}

/** Nomes, endereço e contatos do cliente viram marcadores antes de sair do ERP. */
function mascaraDo(cliente) {
    return {
        nomes: [cliente.nome, cliente.fantasia].filter(Boolean),
        enderecos: [cliente.endereco].filter(Boolean),
        extras: [cliente.telefone, cliente.celular, cliente.email].filter(Boolean),
    };
}

async function guardar(db, { tenant, chamadoId, tarefa, dados, modelo, usuario }) {
    const id = novoId();
    await db.dbRun(
        `INSERT INTO ia_sugestoes (id, tenant_id, entidade, entidade_id, tarefa, dados_json, modelo, usuario_id, criado_em)
         VALUES (?, ?, 'chamado', ?, ?, ?, ?, ?, ?)`,
        [id, tenant, chamadoId, tarefa, JSON.stringify(dados), modelo || null, (usuario && usuario.id) || null, new Date()],
    );
    return id;
}

function normalizarClassificacao(j = {}) {
    const categoria = Object.prototype.hasOwnProperty.call(CATEGORIAS, j.categoria) ? j.categoria : null;
    const prioridade = Object.prototype.hasOwnProperty.call(PRIORIDADES, j.prioridade) ? j.prioridade : null;
    if (!categoria || !prioridade) throw erro('IA_RESPOSTA_INVALIDA', 'A IA respondeu fora das opções. Tente de novo.', 502);
    const eq = j.equipamento && typeof j.equipamento === 'object' ? j.equipamento : {};
    const conf = Number(j.confianca);
    return {
        categoria, prioridade,
        motivo: corta(j.motivo, 300),
        equipamento: {
            tipo: corta(eq.tipo, 60) || null,
            capacidade_btu: Number.isFinite(Number(eq.capacidade_btu)) && Number(eq.capacidade_btu) > 0 ? Math.round(Number(eq.capacidade_btu)) : null,
            marca: corta(eq.marca, 40) || null,
            quantidade: Number.isFinite(Number(eq.quantidade)) && Number(eq.quantidade) > 0 ? Math.round(Number(eq.quantidade)) : null,
        },
        perguntas: lista(j.perguntas, 4),
        confianca: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : null,
    };
}

async function classificar(db, { chamadoId, usuario = {}, tenant = 'tnt_default' }) {
    const { chamado, cliente } = await carregar(db, chamadoId, tenant);
    const sistema = [
        'Você é o atendente técnico da Renostter, empresa de climatização (ar-condicionado) em São Paulo.',
        'Classifique o chamado do cliente. Use SOMENTE estas chaves.',
        'Categorias:', ...Object.entries(CATEGORIAS).map(([k, v]) => `- ${k}: ${v}`),
        'Prioridades:', ...Object.entries(PRIORIDADES).map(([k, v]) => `- ${k}: ${v}`),
        'Formato: {"categoria": "...", "prioridade": "...", "motivo": "uma frase explicando a prioridade",',
        '"equipamento": {"tipo": "split/janela/cassete/piso-teto/VRF/chiller ou null", "capacidade_btu": número ou null, "marca": "texto ou null", "quantidade": número ou null},',
        '"perguntas": ["até 3 perguntas curtas para o cliente, só se faltar informação importante para o técnico"], "confianca": 0 a 1}',
        'Escreva em português do Brasil. Não invente dados que o cliente não informou.',
    ].join('\n');
    const texto = `Título: ${corta(chamado.titulo, 200)}\nDescrição do cliente: ${corta(chamado.descricao, 2500) || '(sem descrição)'}`;
    const r = await IA.perguntar(db, { tarefa: 'chamado.classificar', sistema, texto, json: true, mascara: mascaraDo(cliente), usuario, tenant, maxTokens: 400, temperatura: 0.1 });
    const dados = normalizarClassificacao(r.json);
    const id = await guardar(db, { tenant, chamadoId, tarefa: 'chamado.classificar', dados, modelo: r.modelo, usuario });
    return { id, ...dados, modelo: r.modelo, ms: r.ms, atual: { categoria: chamado.categoria, prioridade: chamado.prioridade } };
}

async function resumir(db, { chamadoId, usuario = {}, tenant = 'tnt_default' }) {
    const { chamado, cliente, comentarios } = await carregar(db, chamadoId, tenant);
    const historico = comentarios
        .map((c) => `[${c.interno && String(c.interno) !== '0' ? 'interno' : 'visível'} · ${c.autor_papel || 'equipe'}] ${corta(c.texto, 800)}`)
        .join('\n');
    if (!historico && !chamado.observacoes_garantia) {
        throw erro('SEM_REGISTROS', 'Ainda não há comentários nem observações do técnico neste chamado para resumir.', 422);
    }
    const sistema = [
        'Você redige o fechamento de atendimentos da Renostter (climatização).',
        'A partir do histórico, escreva:',
        '1) "resumo_cliente": 2 a 4 frases simples para o cliente, sem jargão, na primeira pessoa do plural ("fizemos", "recomendamos"), dizendo o que foi feito e o que ele deve observar;',
        '2) "registro_tecnico": {"servicos_executados": [...], "pecas_e_materiais": [...], "medicoes": [...], "recomendacoes": [...], "pendencias": [...]}',
        '   (frases curtas; use listas vazias quando não houver; este registro alimenta o histórico do equipamento e o PMOC).',
        '   - servicos_executados: o que foi feito, como substantivo ("Desentupimento do dreno", "Limpeza da bandeja").',
        '   - pecas_e_materiais: SOMENTE peças trocadas ou materiais consumidos (ex.: capacitor novo, carga de gás R-410A, filtro novo).',
        '     Componentes que só foram limpos ou testados e ferramentas usadas NÃO entram aqui.',
        '   - medicoes: SOMENTE valores medidos com unidade (pressão em psi, temperatura em °C, corrente em A, tensão em V).',
        '     Duração de teste ou de visita NÃO é medição.',
        'Use só o que está no histórico. Não invente medições, peças ou valores. Português do Brasil.',
    ].join('\n');
    const texto = `Chamado: ${corta(chamado.titulo, 200)}\nPedido do cliente: ${corta(chamado.descricao, 1500)}\nStatus: ${chamado.status}\n`
        + `Observações do técnico: ${corta(chamado.observacoes_garantia, 1500) || '(nenhuma)'}\nHistórico:\n${historico || '(sem comentários)'}`;
    const r = await IA.perguntar(db, { tarefa: 'chamado.resumir', sistema, texto, json: true, mascara: mascaraDo(cliente), usuario, tenant, maxTokens: 800, temperatura: 0.2 });
    const j = r.json || {};
    const rt = j.registro_tecnico && typeof j.registro_tecnico === 'object' ? j.registro_tecnico : {};
    const dados = {
        resumo_cliente: corta(j.resumo_cliente, 900),
        registro_tecnico: {
            servicos_executados: lista(rt.servicos_executados, 10), pecas_e_materiais: lista(rt.pecas_e_materiais, 10),
            medicoes: lista(rt.medicoes, 10), recomendacoes: lista(rt.recomendacoes, 6), pendencias: lista(rt.pendencias, 6),
        },
    };
    if (!dados.resumo_cliente) throw erro('IA_RESPOSTA_INVALIDA', 'A IA não devolveu o resumo. Tente de novo.', 502);
    const id = await guardar(db, { tenant, chamadoId, tarefa: 'chamado.resumir', dados, modelo: r.modelo, usuario });
    return { id, ...dados, modelo: r.modelo, ms: r.ms };
}

async function sugestoes(db, { chamadoId, tenant = 'tnt_default' }) {
    const rows = await db.dbAll(
        `SELECT id, tarefa, dados_json, modelo, criado_em FROM ia_sugestoes
         WHERE entidade = 'chamado' AND entidade_id = ? AND COALESCE(tenant_id, ?) = ? ORDER BY criado_em DESC LIMIT 10`, [chamadoId, tenant, tenant],
    );
    const ultima = (tarefa) => {
        const r = (rows || []).find((x) => x.tarefa === tarefa);
        if (!r) return null;
        let d = {};
        try { d = JSON.parse(r.dados_json); } catch (_) { d = {}; }
        return { id: r.id, ...d, modelo: r.modelo, criado_em: r.criado_em };
    };
    return { disponivel: IA.disponivel(), classificacao: ultima('chamado.classificar'), resumo: ultima('chamado.resumir') };
}

/** Portal: classifica o chamado novo sem atrasar a resposta ao cliente. Falha só vai para o log. */
function classificarEmSegundoPlano(db, { chamadoId, tenant = 'tnt_default' }) {
    if (!IA.disponivel() || !chamadoId) return;
    setImmediate(() => {
        classificar(db, { chamadoId, tenant, usuario: { id: 'portal' } })
            .catch((e) => console.warn('[ia] classificação automática do chamado', chamadoId, 'falhou:', e.code || e.message));
    });
}

module.exports = { CATEGORIAS, PRIORIDADES, classificar, resumir, sugestoes, classificarEmSegundoPlano, normalizarClassificacao };
