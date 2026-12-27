/**
 * Contratos, fase 1: modelos de contrato de clientes com versoes, aprovacao, preenchimento e PDF.
 *
 * Modelos ficam em contract_templates (categoria diferente de "rh"; os do RH tem fluxo proprio).
 * Cada alteracao vira uma versao em contract_template_versoes:
 *   rascunho -> aprovada (passa a valer; a anterior vira arquivada).
 * Aprova: Super Admin, ou Admin que nao escreveu aquele rascunho.
 *
 * Marcacoes no texto do modelo:
 *   {{cliente.nome}} {{contrato.valor_mensal_fmt}} ...  dados (sempre escapados)
 *   {{clausula.<slug>}}                                 clausula do catalogo
 *   {{itens.lista}}                                     itens do contrato (servico, quantidade, preco)
 *   {{#se <campo>}} ... {{/se}}                         trecho so quando o campo tem valor
 *     ex.: {{#se pmoc}}, {{#se servico.higienizacao}}, {{#se contrato.renovacao_automatica}}
 */
const crypto = require('crypto');
const { sanitizarTexto } = require('../rh/textoContrato');
const Config = require('../../config');

const MODELO_BASE_SLUG = 'contrato-servicos';
const LIMITE = 200 * 1024;

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}

/* ---------- formatacao ---------- */

const escapar = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const brl = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

function dataBr(d) {
    if (!d) return '';
    const s = d instanceof Date ? d.toISOString() : String(d);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function dataExtenso(d = new Date()) {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    const [a, m, dia] = p.split('-').map(Number);
    return `${dia} de ${MESES.at(m - 1)} de ${a}`;
}

const UNID = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze',
    'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZ = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CEM = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

function ate999(n) {
    if (n === 0) return '';
    if (n === 100) return 'cem';
    const c = Math.floor(n / 100), r = n % 100;
    const partes = [];
    if (c) partes.push(CEM.at(c));
    if (r) partes.push(r < 20 ? UNID.at(r) : [DEZ.at(Math.floor(r / 10)), UNID.at(r % 10)].filter(Boolean).join(' e '));
    return partes.join(' e ');
}

function inteiroExtenso(n) {
    if (n === 0) return 'zero';
    const grupos = [[1e9, 'bilhão', 'bilhões'], [1e6, 'milhão', 'milhões'], [1e3, 'mil', 'mil'], [1, '', '']];
    const partes = [];
    let resto = n;
    for (const [base, sing, plur] of grupos) {
        const q = Math.floor(resto / base);
        resto %= base;
        if (!q) continue;
        if (base === 1e3) partes.push(q === 1 ? 'mil' : `${ate999(q)} mil`);
        else if (base === 1) partes.push(ate999(q));
        else partes.push(`${ate999(q)} ${q === 1 ? sing : plur}`);
    }
    if (partes.length > 1) {
        const ult = partes.at(-1);
        const nUlt = n % 1000;
        if (nUlt && (nUlt < 100 || nUlt % 100 === 0)) partes.splice(-1, 1, `e ${ult}`);
    }
    return partes.join(' ').replace(/ {2,}/g, ' ').trim();
}

/** 1800 -> "mil e oitocentos reais"; 1234.5 -> "mil duzentos e trinta e quatro reais e cinquenta centavos" */
function valorExtenso(v) {
    const n = Math.round(Math.abs(Number(v) || 0) * 100);
    const reais = Math.floor(n / 100), cent = n % 100;
    const partes = [];
    if (reais) {
        const ext = inteiroExtenso(reais);
        const de = reais % 1e6 === 0 ? ' de' : '';
        partes.push(`${ext}${de} ${reais === 1 ? 'real' : 'reais'}`);
    }
    if (cent) partes.push(`${inteiroExtenso(cent)} ${cent === 1 ? 'centavo' : 'centavos'}`);
    return partes.length ? partes.join(' e ') : 'zero real';
}

const Valor = require('./valor');
const FREQ_TEXTO = { monthly: 'mensal', quarterly: 'trimestral', semiannual: 'semestral', annual: 'anual', unique: 'em pagamento único' };
const UNID_TEXTO = { unidade: 'un.', aparelho: 'aparelho', btu: 'BTU', visita: 'visita', mes: 'mês', m2: 'm²', hora: 'hora' };

/* ---------- dados do contrato ---------- */

function lerItens(contrato) {
    let itens = [];
    try { itens = JSON.parse(contrato?.itens_json || '[]'); } catch { itens = []; }
    return (Array.isArray(itens) ? itens : []).map((i) => {
        const qtd = Number(i.quantidade) || 1;
        const unit = Number(i.preco_unitario) || 0;
        const desc = Math.min(Math.max(Number(i.desconto_pct) || 0, 0), 100);
        return { ...i, quantidade: qtd, preco_unitario: unit, desconto_pct: desc, subtotal: Math.round(qtd * unit * (100 - desc)) / 100 };
    });
}

function empresaDoAmbiente(env) {
    return {
        nome: Config.texto('COMPANY_NAME', env), cnpj: Config.texto('COMPANY_CNPJ', env), endereco: Config.texto('COMPANY_ADDRESS', env),
        cidade: Config.texto('COMPANY_CITY', env), estado: Config.texto('COMPANY_STATE', env),
    };
}

function montarDados({ contrato = {}, cliente = {}, tipo = {}, empresa = empresaDoAmbiente(), agora = new Date() }) {
    const itens = lerItens(contrato);
    const servico = Object.fromEntries(itens.filter((i) => i.servico).map((i) => [i.servico, true]));
    const valor = contrato.valor_mensal;
    return {
        contrato: {
            ...contrato,
            valor_mensal_fmt: brl(valor),
            valor_mensal_extenso: valor ? valorExtenso(valor) : '',
            valor_anual_fmt: brl(contrato.valor_anual),
            data_inicio_fmt: dataBr(contrato.data_inicio),
            data_fim_fmt: dataBr(contrato.data_fim),
            frequencia_texto: FREQ_TEXTO[contrato.frequencia_cobranca] || contrato.frequencia_cobranca || '',
            // opção A/B (services/contratos/valor.js): "por trimestre" ou "por mês, com cobrança trimestral"
            periodo_texto: Valor.periodoTexto(contrato.frequencia_cobranca),
            valor_mensal_equivalente_fmt: brl(Valor.mensal(valor, contrato.frequencia_cobranca)),
            valor_por_cobranca_fmt: brl(Valor.porCobranca(valor, contrato.frequencia_cobranca)),
            renovacao_automatica: Number(contrato.renovacao_automatica) ? 'sim' : '',
        },
        cliente: { ...cliente, cnpj_cpf: cliente.cnpj_cpf || cliente.cnpj || cliente.cpf || '' },
        tipo,
        empresa,
        servico,
        itens,
        pmoc: tipo.slug === 'pmoc' || servico.pmoc_relatorio ? 'sim' : '',
        hoje: dataBr(agora.toISOString()),
        hoje_extenso: dataExtenso(agora),
    };
}

/* ---------- preenchimento (funcao pura) ---------- */

function resolver(caminho, dados) {
    let v = dados;
    for (const p of caminho.split('.')) {
        if (v == null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, p)) return undefined;
        v = v[p];
    }
    return v;
}

function listaItens(itens) {
    if (!itens.length) return '';
    const linhas = itens.map((i) => {
        const un = UNID_TEXTO[i.unidade] || i.unidade || 'un.';
        const desc = i.desconto_pct ? ` com ${i.desconto_pct}% de desconto` : '';
        return `<li>${escapar(i.nome || i.servico)}: ${escapar(i.quantidade)} × ${escapar(brl(i.preco_unitario))} por ${escapar(un)}${escapar(desc)} = ${escapar(brl(i.subtotal))}</li>`;
    });
    return `<ul>${linhas.join('')}</ul>`;
}

/**
 * Preenche o modelo. Devolve { html, faltando: [campos sem valor], clausulasFaltando: [slugs] }.
 * Valores de dados sempre escapados; texto de clausula e modelo ja vem limpo (sanitizarTexto).
 */
function preencher(html, dados, clausulas = {}) {
    const faltando = new Set();
    const clausulasFaltando = new Set();
    let s = String(html || '');
    s = s.replace(/\{\{\s*clausula\.([a-z0-9_-]+)\s*\}\}/g, (m, slug) => {
        if (clausulas[slug] == null) { clausulasFaltando.add(slug); return ''; }
        return clausulas[slug];
    });
    s = s.replace(/\{\{\s*#se\s+([\w.]+)\s*\}\}([\s\S]*?)\{\{\s*\/se\s*\}\}/g, (m, campo, corpo) => {
        const v = resolver(campo, dados);
        return v && !(Array.isArray(v) && !v.length) ? corpo : '';
    });
    s = s.replace(/\{\{\s*itens\.lista\s*\}\}/g, () => listaItens(dados.itens || []));
    s = s.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, campo) => {
        const v = resolver(campo, dados);
        if (v == null || v === '' || typeof v === 'object') { faltando.add(campo); return ''; }
        return escapar(v);
    });
    return { html: s, faltando: [...faltando], clausulasFaltando: [...clausulasFaltando] };
}

function limparHtml(html) {
    try { return sanitizarTexto(html); } catch (e) { throw erro('TEXTO_INVALIDO', e.message); }
}

/* ---------- modelo-base e clausulas iniciais ---------- */

const AVISO = '<p><em>MODELO-BASE: revisar com advogado antes do primeiro uso e apagar esta linha.</em></p>';

const CLAUSULAS_INICIAIS = [
    { slug: 'objeto', titulo: 'Objeto', categoria: 'objeto', obrigatoria: true,
        texto_html: '<p>A CONTRATADA prestará à CONTRATANTE os serviços de climatização listados abaixo, no endereço {{cliente.endereco}}, {{cliente.cidade}}/{{cliente.estado}}, conforme o tipo de contrato {{tipo.nome}}.</p>{{itens.lista}}' },
    { slug: 'valor_pagamento', titulo: 'Valor e pagamento', categoria: 'financeiro', obrigatoria: true,
        texto_html: '<p>A CONTRATANTE pagará {{contrato.valor_mensal_fmt}} ({{contrato.valor_mensal_extenso}}) {{contrato.periodo_texto}}, por boleto ou Pix emitido pela CONTRATADA. Pagamento em atraso terá multa de 2% e juros de 1% ao mês sobre o valor em aberto.</p>' },
    { slug: 'reajuste', titulo: 'Reajuste', categoria: 'financeiro',
        texto_html: '<p>O valor será reajustado a cada 12 meses pela variação acumulada do IPCA/IBGE no período, ou pelo índice oficial que o substituir.</p>' },
    { slug: 'vigencia', titulo: 'Vigência e renovação', categoria: 'prazo', obrigatoria: true,
        texto_html: '<p>Este contrato vale de {{contrato.data_inicio_fmt}} a {{contrato.data_fim_fmt}}.{{#se contrato.renovacao_automatica}} Ao final, renova-se automaticamente por igual período, salvo aviso de qualquer das partes com 30 dias de antecedência.{{/se}}</p>' },
    { slug: 'sla', titulo: 'Prazos de atendimento', categoria: 'operacao',
        texto_html: '<p>Chamados abertos pela CONTRATANTE terão resposta em até {{contrato.sla_resposta_horas}} horas e solução em até {{contrato.sla_resolucao_horas}} horas, contadas da abertura, salvo dependência de peças, falta de acesso ao local ou caso fortuito.</p>' },
    { slug: 'pmoc', titulo: 'PMOC', categoria: 'operacao',
        texto_html: '<p>A CONTRATADA manterá o Plano de Manutenção, Operação e Controle (PMOC) dos sistemas de climatização da CONTRATANTE, nos termos da Lei 13.589/2018, com responsável técnico habilitado e registro das manutenções realizadas.</p>' },
    { slug: 'obrigacoes_contratada', titulo: 'Obrigações da CONTRATADA', categoria: 'obrigacoes',
        texto_html: '<p>Executar os serviços com técnicos treinados, materiais adequados e normas de segurança; registrar cada atendimento no sistema da CONTRATADA, com acesso da CONTRATANTE pelo portal; e informar antes qualquer peça ou serviço fora do escopo, que só será executado com aprovação.</p>' },
    { slug: 'obrigacoes_contratante', titulo: 'Obrigações da CONTRATANTE', categoria: 'obrigacoes',
        texto_html: '<p>Permitir o acesso aos equipamentos nos horários combinados, pagar as cobranças nos vencimentos e comunicar defeitos pelo canal de chamados.</p>' },
    { slug: 'rescisao', titulo: 'Rescisão', categoria: 'prazo',
        texto_html: '<p>Qualquer das partes pode encerrar este contrato com aviso por escrito de 30 dias. Os serviços prestados até o encerramento serão cobrados normalmente.</p>' },
    { slug: 'lgpd', titulo: 'Proteção de dados', categoria: 'geral',
        texto_html: '<p>As partes tratarão os dados pessoais envolvidos neste contrato somente para executá-lo, conforme a Lei 13.709/2018 (LGPD).</p>' },
    { slug: 'assinatura_eletronica', titulo: 'Assinatura eletrônica', categoria: 'geral', obrigatoria: true,
        texto_html: '<p>As partes reconhecem como válida a assinatura deste contrato por meio eletrônico, pela plataforma Autentique, nos termos do art. 10, § 2º, da MP 2.200-2/2001.</p>' },
    { slug: 'foro', titulo: 'Foro', categoria: 'geral', obrigatoria: true,
        texto_html: '<p>Fica eleito o foro da comarca de {{empresa.cidade}}/{{empresa.estado}} para resolver questões deste contrato.</p>' },
];

const MODELO_BASE_HTML = [
    AVISO,
    '<h1>CONTRATO DE PRESTAÇÃO DE SERVIÇOS DE CLIMATIZAÇÃO Nº {{contrato.id}}</h1>',
    '<p><strong>CONTRATADA:</strong> {{empresa.nome}}, CNPJ {{empresa.cnpj}}, {{empresa.endereco}}, {{empresa.cidade}}/{{empresa.estado}}.</p>',
    '<p><strong>CONTRATANTE:</strong> {{cliente.nome}}, CPF/CNPJ {{cliente.cnpj_cpf}}, {{cliente.endereco}}, {{cliente.cidade}}/{{cliente.estado}}, e-mail {{cliente.email}}.</p>',
    '<h2>Objeto</h2>{{clausula.objeto}}',
    '<h2>Valor e pagamento</h2>{{clausula.valor_pagamento}}',
    '<h2>Reajuste</h2>{{clausula.reajuste}}',
    '<h2>Vigência e renovação</h2>{{clausula.vigencia}}',
    '<h2>Prazos de atendimento</h2>{{clausula.sla}}',
    '{{#se pmoc}}<h2>PMOC</h2>{{clausula.pmoc}}{{/se}}',
    '<h2>Obrigações da CONTRATADA</h2>{{clausula.obrigacoes_contratada}}',
    '<h2>Obrigações da CONTRATANTE</h2>{{clausula.obrigacoes_contratante}}',
    '<h2>Rescisão</h2>{{clausula.rescisao}}',
    '<h2>Proteção de dados</h2>{{clausula.lgpd}}',
    '<h2>Assinatura eletrônica</h2>{{clausula.assinatura_eletronica}}',
    '<h2>Foro</h2>{{clausula.foro}}',
    '<p>{{empresa.cidade}}, {{hoje_extenso}}.</p>',
    '<p>{{empresa.nome}} (CONTRATADA) e {{cliente.nome}} (CONTRATANTE), assinado eletronicamente.</p>',
].join('\n');

/* ---------- modelos e versoes (banco) ---------- */

const novoId = (p) => `${p}_${crypto.randomBytes(8).toString('hex')}`;

async function modeloComercial(db, templateId) {
    const t = await db.dbGet('SELECT * FROM contract_templates WHERE id = ?', [templateId]);
    if (!t) throw erro('MODELO_NAO_ENCONTRADO', 'Modelo não encontrado.', 404);
    if (String(t.categoria || '').toLowerCase() === 'rh') throw erro('MODELO_DO_RH', 'Modelos do RH são editados na ficha do colaborador.', 409);
    return t;
}

/** Cria o modelo-base e registra a versao em uso de cada modelo comercial (idempotente). */
async function garantirModeloBase(db) {
    const base = await db.dbGet('SELECT id FROM contract_templates WHERE slug = ?', [MODELO_BASE_SLUG]);
    if (!base) {
        await db.dbRun(
            `INSERT INTO contract_templates (id, slug, nome, descricao, categoria, tipo_contrato, html_content, variables_json, ativo, versao, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`,
            [novoId('tpl'), MODELO_BASE_SLUG, 'Contrato de prestação de serviços de climatização',
                'Modelo-base com cláusulas do catálogo. Revisar com advogado antes do primeiro uso.',
                'servicos', null, MODELO_BASE_HTML, '[]', 'sistema'],
        );
    }
    const modelos = await db.dbAll(`SELECT id, versao, html_content, created_by FROM contract_templates WHERE COALESCE(categoria, '') <> 'rh'`);
    for (const m of modelos || []) {
        const tem = await db.dbGet('SELECT id FROM contract_template_versoes WHERE template_id = ? AND versao = ?', [m.id, Number(m.versao) || 1]);
        if (!tem) {
            await db.dbRun(
                `INSERT INTO contract_template_versoes (id, template_id, versao, html_content, estado, criado_por, aprovado_por, aprovado_em, observacao)
                 VALUES (?, ?, ?, ?, 'aprovada', ?, 'sistema', CURRENT_TIMESTAMP, 'Versão em uso quando o controle de versões começou')`,
                [novoId('tv'), m.id, Number(m.versao) || 1, m.html_content || '', m.created_by || 'sistema'],
            );
        }
    }
}

async function listarModelos(db) {
    const modelos = await db.dbAll(
        `SELECT id, slug, nome, descricao, categoria, versao, ativo, updated_at FROM contract_templates
         WHERE COALESCE(categoria, '') <> 'rh' ORDER BY nome`,
    );
    const rascunhos = await db.dbAll(`SELECT template_id, versao, criado_por_nome FROM contract_template_versoes WHERE estado = 'rascunho'`);
    const porModelo = Object.fromEntries((rascunhos || []).map((r) => [r.template_id, r]));
    return (modelos || []).map((m) => ({ ...m, ativo: !!Number(m.ativo), rascunho: porModelo[m.id] || null }));
}

async function listarVersoes(db, templateId) {
    await modeloComercial(db, templateId);
    return db.dbAll(
        `SELECT id, template_id, versao, estado, observacao, criado_por, criado_por_nome, criado_em, aprovado_por_nome, aprovado_em, html_content
         FROM contract_template_versoes WHERE template_id = ? ORDER BY versao DESC`,
        [templateId],
    );
}

/** Grava o rascunho (cria a proxima versao ou atualiza o rascunho aberto). Nao muda o que esta em uso. */
async function salvarRascunho(db, templateId, html, usuario = {}, observacao = '') {
    const t = await modeloComercial(db, templateId);
    if (String(html || '').length > LIMITE) throw erro('TEXTO_INVALIDO', 'O modelo passou do tamanho máximo (200 KB).');
    const limpo = limparHtml(html);
    if (!limpo) throw erro('TEXTO_OBRIGATORIO', 'O modelo está vazio.');
    const obs = String(observacao || '').trim().slice(0, 300) || null;
    const aberto = await db.dbGet(`SELECT id FROM contract_template_versoes WHERE template_id = ? AND estado = 'rascunho'`, [t.id]);
    if (aberto) {
        await db.dbRun(
            `UPDATE contract_template_versoes SET html_content = ?, observacao = ?, criado_por = ?, criado_por_nome = ?, criado_em = CURRENT_TIMESTAMP WHERE id = ?`,
            [limpo, obs, usuario.id || null, usuario.nome || null, aberto.id],
        );
        return db.dbGet('SELECT * FROM contract_template_versoes WHERE id = ?', [aberto.id]);
    }
    const max = await db.dbGet('SELECT MAX(versao) AS v FROM contract_template_versoes WHERE template_id = ?', [t.id]);
    const versao = Math.max(Number(max?.v) || 0, Number(t.versao) || 0) + 1;
    const id = novoId('tv');
    await db.dbRun(
        `INSERT INTO contract_template_versoes (id, template_id, versao, html_content, estado, observacao, criado_por, criado_por_nome)
         VALUES (?, ?, ?, ?, 'rascunho', ?, ?, ?)`,
        [id, t.id, versao, limpo, obs, usuario.id || null, usuario.nome || null],
    );
    return db.dbGet('SELECT * FROM contract_template_versoes WHERE id = ?', [id]);
}

function podeAprovar(versao, usuario = {}) {
    if (usuario.role === 'superadmin') return true;
    return usuario.role === 'admin' && !!usuario.id && usuario.id !== versao.criado_por;
}

/** Aprova o rascunho: ele passa a valer para contratos novos; a versao anterior fica guardada. */
async function aprovarVersao(db, versaoId, usuario = {}) {
    const v = await db.dbGet('SELECT * FROM contract_template_versoes WHERE id = ?', [versaoId]);
    if (!v) throw erro('VERSAO_NAO_ENCONTRADA', 'Versão não encontrada.', 404);
    if (v.estado !== 'rascunho') throw erro('VERSAO_JA_DECIDIDA', 'Esta versão não é um rascunho.', 409);
    await modeloComercial(db, v.template_id);
    if (!podeAprovar(v, usuario)) throw erro('APROVACAO_PROPRIA', 'Quem escreveu a versão não pode aprová-la; peça a outro Admin ou ao Super Admin.', 403);
    await db.dbRun(`UPDATE contract_template_versoes SET estado = 'arquivada' WHERE template_id = ? AND estado = 'aprovada'`, [v.template_id]);
    await db.dbRun(
        `UPDATE contract_template_versoes SET estado = 'aprovada', aprovado_por = ?, aprovado_por_nome = ?, aprovado_em = CURRENT_TIMESTAMP WHERE id = ?`,
        [usuario.id || null, usuario.nome || null, v.id],
    );
    await db.dbRun(`UPDATE contract_templates SET html_content = ?, versao = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [v.html_content, v.versao, v.template_id]);
    return db.dbGet('SELECT * FROM contract_template_versoes WHERE id = ?', [v.id]);
}

async function descartarRascunho(db, versaoId) {
    const v = await db.dbGet('SELECT * FROM contract_template_versoes WHERE id = ?', [versaoId]);
    if (!v || v.estado !== 'rascunho') throw erro('VERSAO_NAO_ENCONTRADA', 'Rascunho não encontrado.', 404);
    await db.dbRun('DELETE FROM contract_template_versoes WHERE id = ?', [v.id]);
    return { descartado: v.id };
}

/* ---------- contrato -> HTML -> PDF ---------- */

async function clausulasDoTenant(db, tenant) {
    const rows = await db.dbAll(`SELECT slug, texto_html FROM contrato_clausulas WHERE tenant_id = ? AND ativo = 1`, [tenant]);
    return Object.fromEntries((rows || []).map((r) => [r.slug, r.texto_html]));
}

const CLIENTE_EXEMPLO = {
    nome: 'Cliente Exemplo Ltda', cnpj_cpf: '00.000.000/0001-00', email: 'contato@exemplo.com.br',
    endereco: 'Rua Exemplo, 100', cidade: 'São Paulo', estado: 'SP',
};

/** Previa com dados de exemplo; aponta campos e clausulas sem valor. */
async function previa(db, tenant, { html, tipo = {} } = {}) {
    const contrato = {
        id: 'CT-0000-0000', valor_mensal: 1800, valor_anual: 21600, frequencia_cobranca: 'monthly',
        data_inicio: '2027-01-01', data_fim: '2027-12-31', renovacao_automatica: 1,
        sla_resposta_horas: tipo.sla_resposta_horas || 8, sla_resolucao_horas: tipo.sla_resolucao_horas || 48,
        itens_json: JSON.stringify([
            { servico: 'manutencao_preventiva', nome: 'Manutenção Preventiva', quantidade: 4, unidade: 'aparelho', preco_unitario: 300 },
            { servico: 'pmoc_relatorio', nome: 'PMOC - Relatórios Mensais', quantidade: 1, unidade: 'mes', preco_unitario: 600 },
        ]),
    };
    const dados = montarDados({ contrato, cliente: CLIENTE_EXEMPLO, tipo: { nome: 'PMOC - Plano de Manutenção', slug: 'pmoc', ...tipo } });
    return preencher(limparHtml(html), dados, await clausulasDoTenant(db, tenant));
}

/** Monta o contrato a partir do modelo do tipo (ou do modelo-base) e devolve o HTML preenchido. */
async function contratoParaHtml(db, tenant, contratoId) {
    const contrato = await db.dbGet('SELECT * FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [contratoId, tenant, tenant]);
    if (!contrato) throw erro('CONTRATO_NAO_ENCONTRADO', 'Contrato não encontrado.', 404);
    const cliente = contrato.cliente_id ? (await db.dbGet('SELECT * FROM clientes WHERE id = ?', [contrato.cliente_id])) || {} : {};
    const tipo = (await db.dbGet('SELECT * FROM contrato_tipos WHERE tenant_id = ? AND slug = ?', [tenant, contrato.tipo_contrato]))
        || { slug: contrato.tipo_contrato, nome: contrato.tipo_contrato };
    let modelo = contrato.template_id ? await db.dbGet('SELECT * FROM contract_templates WHERE id = ?', [contrato.template_id]) : null;
    if (!modelo) modelo = await db.dbGet('SELECT * FROM contract_templates WHERE slug = ?', [tipo.template_slug || MODELO_BASE_SLUG]);
    if (!modelo) modelo = await db.dbGet('SELECT * FROM contract_templates WHERE slug = ?', [MODELO_BASE_SLUG]);
    if (!modelo) throw erro('MODELO_NAO_ENCONTRADO', 'Nenhum modelo de contrato cadastrado.', 409);
    const dados = montarDados({ contrato, cliente, tipo });
    const r = preencher(modelo.html_content, dados, await clausulasDoTenant(db, tenant));
    return { ...r, contrato, modelo: { id: modelo.id, slug: modelo.slug, nome: modelo.nome, versao: modelo.versao } };
}

async function contratoParaPdf(db, tenant, contratoId) {
    const r = await contratoParaHtml(db, tenant, contratoId);
    const { htmlParaPdf } = require('../rh/contratoPdf');
    const pdf = await htmlParaPdf(r.html, { titulo: `Contrato ${r.contrato.id}` });
    return { pdf, nomeArquivo: `contrato-${r.contrato.id}.pdf`, faltando: r.faltando, clausulasFaltando: r.clausulasFaltando, modelo: r.modelo };
}

/** Cláusulas-padrão que mudaram depois de semeadas. Só troca se a empresa não editou o texto. */
const CLAUSULAS_ATUALIZADAS = [
    { slug: 'valor_pagamento', de: '<p>A CONTRATANTE pagará {{contrato.valor_mensal_fmt}} ({{contrato.valor_mensal_extenso}}) por mês, com cobrança {{contrato.frequencia_texto}} por boleto ou Pix emitido pela CONTRATADA. Pagamento em atraso terá multa de 2% e juros de 1% ao mês sobre o valor em aberto.</p>' },
];
async function atualizarClausulasPadrao(db, tenant) {
    const Catalogo = require('./catalogo');
    for (const a of CLAUSULAS_ATUALIZADAS) {
        const atual = await Catalogo.buscar(db, 'clausulas', tenant, a.slug);
        const nova = CLAUSULAS_INICIAIS.find((c) => c.slug === a.slug);
        if (atual && nova && atual.texto_html === a.de) {
            await Catalogo.salvar(db, 'clausulas', tenant, { ...atual, texto_html: nova.texto_html }, 'sistema');
        }
    }
}

module.exports = {
    atualizarClausulasPadrao,
    MODELO_BASE_SLUG, CLAUSULAS_INICIAIS, MODELO_BASE_HTML,
    escapar, valorExtenso, dataBr, dataExtenso, montarDados, preencher, podeAprovar,
    garantirModeloBase, listarModelos, listarVersoes, salvarRascunho, aprovarVersao, descartarRascunho,
    previa, contratoParaHtml, contratoParaPdf,
};
