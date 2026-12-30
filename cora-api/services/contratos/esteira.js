/**
 * Contratos, fase 2: a esteira do contrato ate ficar pronto para assinatura.
 *
 *   Rascunho --submeter--> (validacao) --> Aguardando aprovacao --aprovar--> Pronto para envio
 *                                      \-> Pronto para envio (sem nada para aprovar)
 *   Aguardando aprovacao / Pronto para envio --devolver ou editar--> Rascunho
 *   Pronto para envio --ativar (assinado em papel)--> Ativo   (a Autentique entra na fase 3)
 *
 * Entradas automaticas de rascunho: negocio ganho no CRM e cotacao aprovada (idempotentes pela origem).
 * Todo passo grava um evento em contrato_eventos (historico na tela do contrato).
 */
const crypto = require('crypto');
const Catalogo = require('./catalogo');
const Modelos = require('./modelos');
const Valor = require('./valor');

const ESTADOS = {
    RASCUNHO: 'Rascunho', AGUARDANDO: 'Aguardando aprovação', PRONTO: 'Pronto para envio',
    ENVIADO: 'Enviado', ASSINATURA: 'Em assinatura',
    ATIVO: 'Ativo', CANCELADO: 'Cancelado',
};
const EM_ESTEIRA = [ESTADOS.RASCUNHO, ESTADOS.AGUARDANDO, ESTADOS.PRONTO];

function erro(codigo, msg, status = 400, extra = {}) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    Object.assign(e, extra);
    return e;
}

/* ---------- utilitarios puros ---------- */

const digitos = (v) => String(v || '').replace(/\D/g, '');

function cpfValido(v) {
    const d = digitos(v);
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
    return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

function cnpjValido(v) {
    const d = digitos(v);
    if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
    const dv = (n) => {
        const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
        const s = pesos.reduce((acc, p, i) => acc + Number(d[i]) * p, 0);
        const r = s % 11;
        return r < 2 ? 0 : 11 - r;
    };
    return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

const documentoValido = (v) => cpfValido(v) || cnpjValido(v);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const arred = (n) => Math.round(n * 100) / 100;
/** '0', 'false', '', 0 e false contam como nao (o formulario manda texto). */
const sim = (v) => !(v === false || v === 0 || v == null || ['0', 'false', 'nao', 'não', ''].includes(String(v).trim().toLowerCase()));

function hojeSP(agora = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}

/** 2027-01-15 + 12 meses -> 2028-01-14 (vigencia fecha na vespera do aniversario). */
function fimDaVigencia(inicio, meses) {
    const [a, m, d] = inicio.split('-').map(Number);
    const fim = new Date(Date.UTC(a, m - 1 + Number(meses || 12), d));
    fim.setUTCDate(fim.getUTCDate() - 1);
    return fim.toISOString().slice(0, 10);
}

const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : null);

/** Itens do contrato: limpa, calcula subtotal e marca o que passa da alcada do catalogo. */
function normalizarItens(itens, servicosPorSlug = {}) {
    if (!Array.isArray(itens)) return [];
    return itens.slice(0, 100).map((i) => {
        const servico = String(i.servico || '').trim() || null;
        const cat = servico ? servicosPorSlug[servico] : null;
        const quantidade = Math.max(Number(String(i.quantidade ?? 1).replace(',', '.')) || 0, 0);
        const bruto = i.preco_unitario;
        // sem preco informado e diferente de R$ 0: fica null e a conferencia acusa ITEM_SEM_PRECO
        const preco = bruto == null || String(bruto).trim() === '' ? NaN : Number(String(bruto).replace(',', '.'));
        const desconto = Math.min(Math.max(Number(String(i.desconto_pct ?? 0).replace(',', '.')) || 0, 0), 100);
        const precoOk = Number.isFinite(preco) && preco >= 0 ? arred(preco) : null;
        return {
            servico,
            nome: String(i.nome || (cat && cat.nome) || servico || 'Item').trim().slice(0, 160),
            unidade: String(i.unidade || (cat && cat.unidade) || 'unidade').slice(0, 20),
            quantidade: arred(quantidade),
            preco_unitario: precoOk,
            desconto_pct: arred(desconto),
            subtotal: precoOk == null ? 0 : arred(quantidade * precoOk * (100 - desconto) / 100),
        };
    }).filter((i) => i.nome);
}

const somaItens = (itens) => arred(itens.reduce((s, i) => s + i.subtotal, 0));

/**
 * Regras da esteira (funcao pura). Devolve:
 *   bloqueios  - impedem seguir (corrigir no rascunho)
 *   avisos     - informam, nao impedem
 *   aprovacao  - motivos que exigem aprovacao de Admin
 */
function validar({ contrato = {}, cliente = null, tipo = null, itens = [], servicosPorSlug = {}, conflitos = [], camposSemValor = [], hoje = hojeSP() }) {
    const bloqueios = [], avisos = [], aprovacao = [];
    const b = (codigo, msg) => bloqueios.push({ codigo, msg });
    const a = (codigo, msg) => avisos.push({ codigo, msg });

    if (!cliente) b('SEM_CLIENTE', 'Escolha o cliente do contrato.');
    else {
        const doc = cliente.cnpj_cpf || cliente.cnpj || cliente.cpf;
        if (!doc) b('SEM_DOCUMENTO', 'O cliente está sem CPF/CNPJ no cadastro.');
        else if (!documentoValido(doc)) b('DOCUMENTO_INVALIDO', `O CPF/CNPJ do cliente (${doc}) não é válido.`);
        if (!cliente.email) b('SEM_EMAIL', 'O cliente está sem e-mail: ele é necessário para a assinatura.');
        else if (!EMAIL_RE.test(cliente.email)) b('EMAIL_INVALIDO', `O e-mail do cliente (${cliente.email}) não parece válido.`);
        if (!cliente.endereco || !cliente.cidade) a('SEM_ENDERECO', 'O cliente está sem endereço completo; o contrato sai com o endereço em branco.');
    }

    if (!tipo) b('TIPO_INVALIDO', 'O tipo de contrato não existe ou está arquivado.');
    else if (Array.isArray(tipo.frequencias) && contrato.frequencia_cobranca && !tipo.frequencias.includes(contrato.frequencia_cobranca)) {
        b('FREQUENCIA_NAO_ACEITA', `O tipo "${tipo.nome}" não aceita essa frequência de cobrança.`);
    }

    const ini = dataIso(contrato.data_inicio), fim = dataIso(contrato.data_fim);
    if (!ini || !fim) b('SEM_VIGENCIA', 'Informe o início e o fim da vigência.');
    else {
        if (fim <= ini) b('VIGENCIA_INVALIDA', 'O fim da vigência precisa ser depois do início.');
        const limite = new Date(Date.parse(hoje) - 30 * 864e5).toISOString().slice(0, 10);
        if (ini < limite) a('INICIO_NO_PASSADO', 'O início da vigência é de mais de 30 dias atrás.');
    }

    if (!itens.length) b('SEM_ITENS', 'Inclua ao menos um serviço no contrato.');
    for (const i of itens) {
        if (i.preco_unitario == null) b('ITEM_SEM_PRECO', `"${i.nome}" está sem preço.`);
        if (!i.quantidade) b('ITEM_SEM_QUANTIDADE', `"${i.nome}" está com quantidade zero.`);
        const cat = i.servico ? servicosPorSlug[i.servico] : null;
        if (!i.servico) a('ITEM_FORA_DO_CATALOGO', `"${i.nome}" não é do catálogo de serviços.`);
        else if (!cat) b('SERVICO_ARQUIVADO', `O serviço "${i.nome}" não existe ou está arquivado no catálogo.`);
        if (cat) {
            const maxDesc = Number(cat.desconto_max_pct ?? 10);
            if (i.desconto_pct > maxDesc) aprovacao.push({ codigo: 'DESCONTO_ACIMA', msg: `"${i.nome}": desconto de ${i.desconto_pct}% passa do máximo de ${maxDesc}%.` });
            if (cat.preco_base != null && i.preco_unitario != null) {
                const piso = arred(Number(cat.preco_base) * (100 - maxDesc) / 100);
                if (i.preco_unitario < piso) {
                    aprovacao.push({ codigo: 'PRECO_ABAIXO', msg: `"${i.nome}": preço de R$ ${i.preco_unitario.toFixed(2)} abaixo do piso de R$ ${piso.toFixed(2)} (catálogo menos ${maxDesc}%).` });
                }
            }
        }
    }
    if (!(Number(contrato.valor_mensal) > 0)) b('VALOR_ZERADO', 'O valor do contrato está zerado.');

    for (const c of conflitos) a('CONTRATO_ATIVO', `O cliente já tem o contrato ${c.id} ativo até ${String(c.data_fim || '').slice(0, 10)}.`);
    const empresa = camposSemValor.filter((x) => x.startsWith('empresa.'));
    if (empresa.length) a('EMPRESA_INCOMPLETA', `Dados da Renostter faltando no contrato: ${empresa.join(', ')}.`);

    return { bloqueios, avisos, aprovacao };
}

function podeAprovar(usuario = {}, autorId) {
    if (usuario.role === 'superadmin') return true;
    return usuario.role === 'admin' && !!usuario.id && usuario.id !== autorId;
}

/* ---------- banco ---------- */

const novoId = (p) => `${p}_${crypto.randomBytes(8).toString('hex')}`;

async function registrarEvento(db, tenant, contratoId, tipo, { de = null, para = null, usuario = {}, nota = null, dados = null } = {}) {
    await db.dbRun(
        `INSERT INTO contrato_eventos (id, tenant_id, contrato_id, tipo, de_status, para_status, usuario_id, usuario_nome, nota, dados_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [novoId('cev'), tenant, contratoId, tipo, de, para, usuario.id || null, usuario.nome || null,
            nota ? String(nota).slice(0, 1000) : null, dados ? JSON.stringify(dados).slice(0, 8000) : null],
    );
}

async function proximoNumero(db, agora = new Date()) {
    const prefixo = `CT-${hojeSP(agora).slice(0, 4)}-`;
    const row = await db.dbGet(
        `SELECT MAX(CAST(SUBSTR(id, ?) AS INTEGER)) AS ultimo FROM contratos WHERE id LIKE ?`,
        [prefixo.length + 1, `${prefixo}%`],
    );
    return `${prefixo}${String((Number(row?.ultimo) || 0) + 1).padStart(4, '0')}`;
}

async function servicosDoTenant(db, tenant) {
    const lista = await Catalogo.listar(db, 'servicos', tenant);
    return Object.fromEntries(lista.map((s) => [s.slug, s]));
}

async function buscarContrato(db, tenant, id) {
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [id, tenant, tenant]);
    if (!c) throw erro('CONTRATO_NAO_ENCONTRADO', 'Contrato não encontrado.', 404);
    return c;
}

/** Tudo que a tela do contrato precisa: dados, itens, validacao atual e historico. */
async function painel(db, tenant, id) {
    const contrato = await buscarContrato(db, tenant, id);
    const cliente = contrato.cliente_id
        ? await db.dbGet('SELECT id, nome, email, cnpj, cnpj_cpf, endereco, cidade, estado, cep, telefone, celular FROM clientes WHERE id = ?', [contrato.cliente_id])
        : null;
    const tipo = await Catalogo.buscar(db, 'tipos', tenant, contrato.tipo_contrato);
    const servicosPorSlug = await servicosDoTenant(db, tenant);
    let itensBrutos = [];
    try { itensBrutos = JSON.parse(contrato.itens_json || '[]'); } catch { itensBrutos = []; }
    const itens = normalizarItens(itensBrutos, servicosPorSlug);
    const conflitos = contrato.cliente_id ? await db.dbAll(
        `SELECT id, data_fim FROM contratos WHERE cliente_id = ? AND id <> ? AND status = 'Ativo' AND COALESCE(data_fim, '9999') >= ? AND COALESCE(tenant_id, ?) = ?`,
        [contrato.cliente_id, contrato.id, contrato.data_inicio || '0000', tenant, tenant],
    ) : [];
    let camposSemValor = [];
    try { camposSemValor = (await Modelos.contratoParaHtml(db, tenant, id)).faltando; } catch (_) { /* sem modelo: fase 1 avisa */ }
    const validacao = validar({ contrato, cliente, tipo: tipo && tipo.ativo ? tipo : null, itens, servicosPorSlug, conflitos, camposSemValor });
    const eventos = await db.dbAll(
        `SELECT tipo, de_status, para_status, usuario_nome, nota, criado_em FROM contrato_eventos WHERE contrato_id = ? ORDER BY criado_em DESC, id DESC`,
        [id],
    );
    let aprovacaoPedida = [];
    try { aprovacaoPedida = JSON.parse(contrato.aprovacao_json || '[]'); } catch { aprovacaoPedida = []; }
    return { contrato, cliente, tipo, itens, validacao, eventos: eventos || [], aprovacaoPedida, editavel: EM_ESTEIRA.includes(contrato.status) };
}

/** Cria um rascunho. Com `origem` + `origemId`, repetir a chamada devolve o mesmo contrato. */
async function criarRascunho(db, tenant, dados = {}, usuario = {}, { origem = 'manual', origemId = null, nota = null } = {}) {
    if (origemId) {
        const ja = await db.dbGet('SELECT id FROM contratos WHERE tenant_id = ? AND origem = ? AND origem_id = ?', [tenant, origem, String(origemId)]);
        if (ja) return { id: ja.id, criado: false };
    }
    const tipos = await Catalogo.listar(db, 'tipos', tenant);
    const tipo = tipos.find((t) => t.slug === dados.tipo_contrato) || tipos.find((t) => t.slug === 'manutencao_preventiva') || tipos[0];
    if (!tipo) throw erro('SEM_TIPOS', 'Cadastre ao menos um tipo de contrato em Contratos > Configurações.', 409);
    const servicosPorSlug = await servicosDoTenant(db, tenant);
    const itens = normalizarItens(dados.itens || [], servicosPorSlug);
    const inicio = dataIso(dados.data_inicio) || hojeSP();
    const fim = dataIso(dados.data_fim) || fimDaVigencia(inicio, tipo.vigencia_meses);
    const freq = (tipo.frequencias || []).includes(dados.frequencia_cobranca) ? dados.frequencia_cobranca : (tipo.frequencias || ['monthly'])[0];
    const valor = itens.length ? somaItens(itens) : arred(Number(dados.valor_mensal) || 0);
    const modelo = await db.dbGet('SELECT id, versao FROM contract_templates WHERE slug = ?', [tipo.template_slug || Modelos.MODELO_BASE_SLUG]);
    let cliente = null;
    if (dados.cliente_id) cliente = await db.dbGet('SELECT id, nome FROM clientes WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [dados.cliente_id, tenant, tenant]);
    if (dados.cliente_id && !cliente) throw erro('CLIENTE_NAO_ENCONTRADO', 'Cliente não encontrado.', 404);

    for (let tentativa = 0; tentativa < 3; tentativa++) {
        const id = await proximoNumero(db);
        try {
            await db.dbRun(
                `INSERT INTO contratos (id, cliente_id, titulo, valor_mensal, valor_anual, frequencia_cobranca, tipo_contrato,
                    renovacao_automatica, sla_resposta_horas, sla_resolucao_horas, status, data_inicio, data_fim, created_by,
                    observacoes, itens_json, template_id, template_versao, origem, origem_id, tenant_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [id, cliente ? cliente.id : null, String(dados.titulo || `${tipo.nome}${cliente ? ' - ' + cliente.nome : ''}`).slice(0, 200),
                    valor, Valor.anual(valor, freq), freq, tipo.slug,
                    dados.renovacao_automatica === undefined ? (tipo.renovacao_automatica ? 1 : 0) : (sim(dados.renovacao_automatica) ? 1 : 0),
                    Math.round(Number(dados.sla_resposta_horas)) || tipo.sla_resposta_horas, Math.round(Number(dados.sla_resolucao_horas)) || tipo.sla_resolucao_horas, ESTADOS.RASCUNHO, inicio, fim, usuario.id || 'sistema',
                    dados.observacoes ? String(dados.observacoes).slice(0, 2000) : null, JSON.stringify(itens),
                    modelo ? modelo.id : null, modelo ? modelo.versao : null, origem, origemId ? String(origemId) : null, tenant],
            );
            await registrarEvento(db, tenant, id, 'criado', { para: ESTADOS.RASCUNHO, usuario, nota: nota || `Rascunho criado (${origem}).`, dados: origemId ? { origem, origemId } : null });
            return { id, criado: true };
        } catch (e) {
            // numero disputado por outro rascunho no mesmo instante: tenta o proximo
            if (/duplicate key|unique/i.test(e.message) && !/uq_contratos_origem/.test(e.message)) continue;
            if (/uq_contratos_origem/.test(e.message)) {
                const ja = await db.dbGet('SELECT id FROM contratos WHERE tenant_id = ? AND origem = ? AND origem_id = ?', [tenant, origem, String(origemId)]);
                if (ja) return { id: ja.id, criado: false };
            }
            throw e;
        }
    }
    throw erro('NUMERO_OCUPADO', 'Não consegui reservar um número de contrato. Tente de novo.', 409);
}

/** Salva o rascunho. Editar um contrato aguardando aprovacao ou pronto volta ele para rascunho. */
async function salvarRascunho(db, tenant, id, dados = {}, usuario = {}) {
    const c = await buscarContrato(db, tenant, id);
    if ([ESTADOS.ENVIADO, ESTADOS.ASSINATURA].includes(c.status)) throw erro('NAO_EDITAVEL', 'Contrato enviado ao cliente: cancele o envio antes de editar.', 409);
    if (!EM_ESTEIRA.includes(c.status)) throw erro('NAO_EDITAVEL', `Contrato "${c.status}" não é editado por aqui (alterações em contrato ativo serão por aditivo).`, 409);
    const tipo = dados.tipo_contrato ? await Catalogo.buscar(db, 'tipos', tenant, dados.tipo_contrato) : null;
    if (dados.tipo_contrato && (!tipo || !tipo.ativo)) throw erro('TIPO_INVALIDO', 'Tipo de contrato inválido.');
    const servicosPorSlug = await servicosDoTenant(db, tenant);
    const sets = [], vals = [];
    const set = (col, v) => { sets.push(`${col} = ?`); vals.push(v); };
    if (dados.cliente_id !== undefined) {
        const cli = dados.cliente_id ? await db.dbGet('SELECT id FROM clientes WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [dados.cliente_id, tenant, tenant]) : null;
        if (dados.cliente_id && !cli) throw erro('CLIENTE_NAO_ENCONTRADO', 'Cliente não encontrado.', 404);
        set('cliente_id', cli ? cli.id : null);
    }
    if (tipo) { set('tipo_contrato', tipo.slug); }
    if (dados.titulo !== undefined) set('titulo', String(dados.titulo || '').slice(0, 200));
    if (dados.data_inicio !== undefined) set('data_inicio', dataIso(dados.data_inicio));
    if (dados.data_fim !== undefined) set('data_fim', dataIso(dados.data_fim));
    if (dados.frequencia_cobranca !== undefined) set('frequencia_cobranca', String(dados.frequencia_cobranca || '').slice(0, 20));
    if (dados.renovacao_automatica !== undefined) set('renovacao_automatica', sim(dados.renovacao_automatica) ? 1 : 0);
    for (const col of ['sla_resposta_horas', 'sla_resolucao_horas']) {
        if (dados[col] !== undefined) {
            const n = Math.round(Number(dados[col]));
            if (!(n >= 1 && n <= 2160)) throw erro('SLA_INVALIDO', 'SLA deve ficar entre 1 e 2160 horas.');
            set(col, n);
        }
    }
    if (dados.observacoes !== undefined) set('observacoes', dados.observacoes ? String(dados.observacoes).slice(0, 2000) : null);
    if (dados.itens !== undefined) {
        const itens = normalizarItens(dados.itens, servicosPorSlug);
        set('itens_json', JSON.stringify(itens));
        const v = somaItens(itens);
        set('valor_mensal', v);
        set('valor_anual', Valor.anual(v, dados.frequencia_cobranca || c.frequencia_cobranca));
    } else if (dados.valor_mensal !== undefined) {
        const v = arred(Number(dados.valor_mensal) || 0);
        set('valor_mensal', v);
        set('valor_anual', Valor.anual(v, dados.frequencia_cobranca || c.frequencia_cobranca));
    }
    if (!sets.length) return painel(db, tenant, id);
    if (c.status !== ESTADOS.RASCUNHO) set('status', ESTADOS.RASCUNHO);
    sets.push('updated_at = CURRENT_TIMESTAMP');
    await db.dbRun(`UPDATE contratos SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
    await registrarEvento(db, tenant, id, 'editado', { de: c.status, para: ESTADOS.RASCUNHO, usuario,
        nota: c.status !== ESTADOS.RASCUNHO ? 'Editado depois de submetido: voltou para rascunho.' : null });
    return painel(db, tenant, id);
}

/** Valida e segue: com motivo de aprovacao vai para "Aguardando aprovacao", senao "Pronto para envio". */
async function submeter(db, tenant, id, usuario = {}) {
    const p = await painel(db, tenant, id);
    if (p.contrato.status !== ESTADOS.RASCUNHO) throw erro('ESTADO_INVALIDO', `Só rascunho pode ser submetido (este está "${p.contrato.status}").`, 409);
    if (p.validacao.bloqueios.length) {
        throw erro('PENDENCIAS', 'Corrija as pendências antes de seguir.', 422, { validacao: p.validacao });
    }
    const para = p.validacao.aprovacao.length ? ESTADOS.AGUARDANDO : ESTADOS.PRONTO;
    await db.dbRun(`UPDATE contratos SET status = ?, aprovacao_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [para, JSON.stringify(p.validacao.aprovacao), id]);
    await registrarEvento(db, tenant, id, 'submetido', { de: ESTADOS.RASCUNHO, para, usuario,
        nota: p.validacao.aprovacao.length ? p.validacao.aprovacao.map((x) => x.msg).join(' ') : 'Validado sem pendências.' });
    return painel(db, tenant, id);
}

async function autorDaSubmissao(db, id) {
    const ev = await db.dbGet(`SELECT usuario_id FROM contrato_eventos WHERE contrato_id = ? AND tipo = 'submetido' ORDER BY criado_em DESC, id DESC LIMIT 1`, [id]);
    return ev ? ev.usuario_id : null;
}

async function aprovar(db, tenant, id, usuario = {}, nota = null) {
    const p = await painel(db, tenant, id);
    if (p.contrato.status !== ESTADOS.AGUARDANDO) throw erro('ESTADO_INVALIDO', 'Este contrato não está aguardando aprovação.', 409);
    if (!podeAprovar(usuario, await autorDaSubmissao(db, id))) {
        throw erro('APROVACAO_PROPRIA', 'Quem submeteu o contrato não pode aprová-lo; peça a outro Admin ou ao Super Admin.', 403);
    }
    if (p.validacao.bloqueios.length) throw erro('PENDENCIAS', 'Surgiram pendências: devolva para rascunho e corrija.', 422, { validacao: p.validacao });
    await db.dbRun(`UPDATE contratos SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [ESTADOS.PRONTO, id]);
    await registrarEvento(db, tenant, id, 'aprovado', { de: ESTADOS.AGUARDANDO, para: ESTADOS.PRONTO, usuario, nota, dados: { motivos: p.aprovacaoPedida } });
    return painel(db, tenant, id);
}

async function devolver(db, tenant, id, usuario = {}, motivo = '') {
    const c = await buscarContrato(db, tenant, id);
    if (![ESTADOS.AGUARDANDO, ESTADOS.PRONTO].includes(c.status)) throw erro('ESTADO_INVALIDO', 'Só contrato aguardando aprovação ou pronto pode ser devolvido.', 409);
    if (!String(motivo || '').trim()) throw erro('MOTIVO_OBRIGATORIO', 'Diga o que precisa ser corrigido.');
    await db.dbRun(`UPDATE contratos SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [ESTADOS.RASCUNHO, id]);
    await registrarEvento(db, tenant, id, 'devolvido', { de: c.status, para: ESTADOS.RASCUNHO, usuario, nota: motivo });
    return painel(db, tenant, id);
}

/** Contrato pronto assinado fora do sistema (papel). A assinatura pela Autentique chega na fase 3. */
async function ativarAssinadoEmPapel(db, tenant, id, usuario = {}, nota = null) {
    const p = await painel(db, tenant, id);
    if (p.contrato.status !== ESTADOS.PRONTO) throw erro('ESTADO_INVALIDO', 'Só contrato "Pronto para envio" pode ser ativado.', 409);
    if (p.validacao.bloqueios.length) throw erro('PENDENCIAS', 'Há pendências no contrato.', 422, { validacao: p.validacao });
    await db.dbRun(`UPDATE contratos SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [ESTADOS.ATIVO, id]);
    await registrarEvento(db, tenant, id, 'ativado', { de: ESTADOS.PRONTO, para: ESTADOS.ATIVO, usuario, nota: nota || 'Assinado em papel, ativado manualmente.' });
    return painel(db, tenant, id);
}

/**
 * Reativa um contrato CANCELADO fora da esteira (o antigo POST /:id/ativar). Os unicos estados que existem sao
 * Rascunho, Aguardando, Pronto, Enviado, Em assinatura, Ativo e Cancelado: os da esteira tem os proprios caminhos,
 * entao so o Cancelado volta a Ativo por aqui. Fica na linha do tempo do contrato (evento 'reativado', com quem fez).
 * O UPDATE confere o status, entao duas reativacoes ao mesmo tempo gravam um evento so.
 */
async function reativarCancelado(db, tenant, id, usuario = {}, nota = null) {
    const c = await db.dbGet('SELECT status FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [id, tenant, tenant]);
    if (!c) throw erro('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
    if (c.status === ESTADOS.ATIVO) throw erro('JA_ATIVO', 'Contrato já ativo.', 409);
    if (c.status !== ESTADOS.CANCELADO) throw erro('ESTADO_INVALIDO', 'Só contrato cancelado é reativado por aqui.', 409);
    const r = await db.dbRun(
        `UPDATE contratos SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?`,
        [ESTADOS.ATIVO, id, ESTADOS.CANCELADO],
    );
    if (r && Number(r.changes ?? r.rowCount ?? 1) === 0) throw erro('ESTADO_INVALIDO', 'O contrato mudou enquanto você lia. Recarregue a tela.', 409);
    await registrarEvento(db, tenant, id, 'reativado', { de: ESTADOS.CANCELADO, para: ESTADOS.ATIVO, usuario, nota: nota || 'Reativado manualmente.' });
    return { id, status: ESTADOS.ATIVO };
}

/* ---------- entradas automaticas ---------- */

const PALAVRAS_TIPO = [
    [/pmoc/i, 'pmoc', 'pmoc_relatorio'],
    [/higieniz|limpeza/i, 'higienizacao', 'higienizacao'],
    [/instala/i, 'instalacao', 'instalacao'],
    [/emerg|urgen/i, 'emergencial', 'atendimento_emergencial'],
    [/corretiv|conserto|defeito|n[aã]o gela|parou/i, 'manutencao_corretiva', null],
    [/manuten|preventiv/i, 'manutencao_preventiva', 'manutencao_preventiva'],
];

/** Negocio ganho no CRM -> rascunho com o cliente, o tipo provavel e o valor do negocio. */
async function rascunhoDoCrm(db, tenant, { clienteId, lead = {} }) {
    if (!lead.id || !clienteId) return null;
    const cf = lead.custom_fields && typeof lead.custom_fields === 'object' ? lead.custom_fields : {};
    const texto = [cf.servico, cf.tipo, lead.title, cf.mensagem].filter(Boolean).join(' ');
    const achado = PALAVRAS_TIPO.find(([re]) => re.test(texto));
    const tipo = achado ? achado[1] : 'manutencao_preventiva';
    // Fase D (comercial): com proposta ACEITA no CRM, o rascunho nasce dos itens e do total dela.
    let proposta = null, avisoProposta = null;
    try {
        const Propostas = require('../crm/propostasCrm');
        const p = await Propostas.aceitaDoNegocio(lead.id);
        if (p) proposta = Propostas.paraContrato(p);
    } catch (e) { avisoProposta = `Proposta do CRM não lida (${e.message}); itens tirados do valor do negócio.`; }
    if (proposta && proposta.itens.length) {
        const notas = [proposta.observacoes, cf.bairro && `Bairro: ${cf.bairro}`].filter(Boolean).join('\n');
        return criarRascunho(db, tenant, { cliente_id: clienteId, tipo_contrato: proposta.tipo || tipo, itens: proposta.itens,
            valor_mensal: proposta.valor_mensal, frequencia_cobranca: proposta.frequencia_cobranca, titulo: lead.title || undefined,
            renovacao_automatica: proposta.frequencia_cobranca === 'unique' ? false : undefined, observacoes: notas || undefined },
        { id: 'crm', nome: 'CRM comercial' }, { origem: 'crm', origemId: lead.id, nota: `Negócio ganho no CRM: ${lead.title || lead.id}. Itens da proposta aceita.` });
    }
    const servicos = await servicosDoTenant(db, tenant);
    const valor = Number.isFinite(Number(lead.value_cents)) ? Number(lead.value_cents) / 100 : 0;
    const slugServico = achado && achado[2] && servicos[achado[2]] ? achado[2] : null;
    const itens = valor > 0 ? [{
        servico: slugServico, nome: slugServico ? servicos[slugServico].nome : String(cf.servico || lead.title || 'Serviço contratado').slice(0, 160),
        unidade: slugServico ? servicos[slugServico].unidade : 'unidade', quantidade: 1, preco_unitario: valor,
    }] : [];
    return criarRascunho(db, tenant, { cliente_id: clienteId, tipo_contrato: tipo, itens, valor_mensal: valor, titulo: lead.title || undefined,
        observacoes: [cf.mensagem && `Pedido no CRM: ${String(cf.mensagem).slice(0, 500)}`, cf.bairro && `Bairro: ${cf.bairro}`, avisoProposta].filter(Boolean).join('\n') || undefined },
    { id: 'crm', nome: 'CRM comercial' }, { origem: 'crm', origemId: lead.id, nota: `Negócio ganho no CRM: ${lead.title || lead.id}.` });
}

/** Cotacao aprovada -> rascunho de instalacao com os itens da cotacao (pagamento unico). */
async function rascunhoDaCotacao(db, tenant, cotacaoId, usuario = {}) {
    const cot = await db.dbGet('SELECT * FROM cotacoes WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [cotacaoId, tenant, tenant]);
    if (!cot) throw erro('COTACAO_NAO_ENCONTRADA', 'Cotação não encontrada.', 404);
    if (!['aprovada', 'convertida'].includes(String(cot.status || '').toLowerCase())) {
        throw erro('COTACAO_NAO_APROVADA', 'Aprove a cotação antes de gerar o contrato.', 409);
    }
    if (!cot.cliente_id) throw erro('COTACAO_SEM_CLIENTE', 'A cotação não está ligada a um cliente cadastrado.', 409);
    const linhas = await db.dbAll('SELECT descricao, quantidade, unidade, preco_unitario FROM cotacao_itens WHERE cotacao_id = ? ORDER BY ordem, id', [cotacaoId]);
    const itens = (linhas || []).map((l) => ({ servico: null, nome: l.descricao, quantidade: l.quantidade || 1, unidade: 'unidade', preco_unitario: l.preco_unitario || 0 }));
    if (!itens.length && Number(cot.custo_total) > 0) {
        itens.push({ servico: 'instalacao', nome: cot.titulo || 'Instalação conforme cotação', quantidade: 1, unidade: 'unidade', preco_unitario: Number(cot.custo_total) });
    }
    const r = await criarRascunho(db, tenant, {
        cliente_id: cot.cliente_id, tipo_contrato: 'instalacao', itens, frequencia_cobranca: 'unique',
        titulo: cot.titulo ? `Instalação - ${cot.titulo}` : undefined, renovacao_automatica: false,
        observacoes: cot.endereco_obra ? `Local da obra: ${cot.endereco_obra}` : undefined,
    }, usuario, { origem: 'cotacao', origemId: cotacaoId, nota: `Gerado da cotação ${cotacaoId}.` });
    await db.dbRun(`UPDATE cotacoes SET status = 'convertida', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [cotacaoId]);
    return r;
}

module.exports = {
    ESTADOS, EM_ESTEIRA,
    cpfValido, cnpjValido, documentoValido, hojeSP, fimDaVigencia, normalizarItens, somaItens, validar, podeAprovar,
    painel, criarRascunho, salvarRascunho, submeter, aprovar, devolver, ativarAssinadoEmPapel, reativarCancelado,
    rascunhoDoCrm, rascunhoDaCotacao, proximoNumero, registrarEvento,
};
