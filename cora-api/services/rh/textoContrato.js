/**
 * Texto editável do contrato (Fase 3c): limpeza do HTML vindo do editor, campos automáticos ({{...}}),
 * termo aditivo e detecção de mudanças na ficha que tornam o contrato assinado desatualizado.
 *
 * O texto guardado mantém os campos automáticos como {{colaborador.salario}}: o valor vem da ficha
 * na hora de gerar o PDF, então uma correção na ficha entra no contrato sem editar o texto de novo.
 */
const { RhError } = require('./errors');
const { isoData } = require('./certificacoes');

const LIMITE_HTML = 200 * 1024;
// o gerador de PDF entende estes blocos; o resto vira texto
const TAGS = ['h1', 'h2', 'h3', 'p', 'br', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li'];
const TAG_OK = new RegExp(`<(?!/?(?:${TAGS.join('|')})>)`, 'g');

/** Deixa só os blocos que o PDF entende, sem atributos (nada de script, imagem, link ou estilo). */
function sanitizarTexto(html) {
    let s = String(html == null ? '' : html);
    if (s.length > LIMITE_HTML) throw new RhError('RH_TEXTO_INVALIDO', 400, 'O texto do contrato passou do tamanho máximo (200 KB).');
    s = s.replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(script|style|iframe|object|embed|svg|math|template|noscript|textarea|select|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<(script|style|iframe|object|embed|svg|math|template|noscript|textarea|select|head|title)\b[^>]*\/?>/gi, '')
        .replace(/<(\/?)div\b[^>]*>/gi, '<$1p>')
        .replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (m, tag) => {
            const t = tag.toLowerCase();
            if (!TAGS.includes(t)) return '';
            if (t === 'br') return '<br>';
            return m[1] === '/' ? `</${t}>` : `<${t}>`;
        })
        .replace(TAG_OK, '&lt;')
        .replace(/&nbsp;/g, ' ')
        .replace(/<p>(?:\s|<br>)*<\/p>/g, '')
        .replace(/<(h1|h2|h3|li)>(?:\s|<br>)*<\/\1>/g, '');
    return s.trim();
}

const textoVisivel = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const ROTULOS = {
    'colaborador.nome': 'Nome', 'colaborador.email': 'E-mail', 'colaborador.cargo': 'Cargo', 'colaborador.area': 'Área',
    'colaborador.cpf_fmt': 'CPF', 'colaborador.admissao_fmt': 'Data de admissão', 'colaborador.salario': 'Salário / valor',
    'colaborador.nacionalidade': 'Nacionalidade', 'colaborador.estado_civil': 'Estado civil', 'colaborador.endereco': 'Endereço',
    'colaborador.rg': 'RG', 'colaborador.pis': 'PIS', 'colaborador.ctps': 'CTPS',
    'empresa.nome': 'Empresa', 'empresa.cnpj': 'CNPJ da empresa', 'empresa.endereco': 'Endereço da empresa',
    'empresa.cidade': 'Cidade da empresa', 'empresa.estado': 'UF da empresa', hoje_extenso: 'Data de hoje por extenso',
    'contrato.escopo': 'Escopo dos serviços', 'contrato.prazo': 'Prazo', 'contrato.forma_pagamento': 'Forma de pagamento',
    'contrato.cnpj_contratada': 'CNPJ da contratada', 'contrato.modalidade': 'Modalidade do estágio', 'contrato.curso': 'Curso',
    'contrato.periodo': 'Período/semestre', 'contrato.matricula': 'Matrícula', 'contrato.instituicao_nome': 'Instituição de ensino',
    'contrato.instituicao_cnpj': 'CNPJ da instituição', 'contrato.instituicao_endereco': 'Endereço da instituição',
    'contrato.instituicao_representante': 'Representante da instituição', 'contrato.instituicao_email': 'E-mail da instituição',
    'contrato.orientador': 'Orientador(a)', 'contrato.supervisor': 'Supervisor(a)', 'contrato.jornada_diaria': 'Jornada diária (horas)',
    'contrato.horario': 'Horário', 'contrato.vigencia_fim': 'Fim da vigência', 'contrato.auxilio_transporte': 'Auxílio-transporte',
    'contrato.seguradora': 'Seguradora', 'contrato.apolice': 'Apólice do seguro', 'contrato.atividades': 'Atividades',
};
const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decodificar = (s) => String(s).replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENT[m]);

/** { 'colaborador.nome': 'Ana', ... } a partir dos dados do contrato (valores já sem escape HTML). */
function achatar(dados, prefixo = '', out = {}) {
    for (const [k, v] of Object.entries(dados || {})) {
        const chave = prefixo ? `${prefixo}.${k}` : k;
        if (v && typeof v === 'object') achatar(v, chave, out);
        else out[chave] = decodificar(v == null ? '' : v);
    }
    return out;
}

/** Lista para o editor: chave, rótulo e valor atual (ordem dos rótulos; desconhecidos no fim). */
function listaCampos(dados) {
    const valores = achatar(dados);
    const chaves = [...Object.keys(ROTULOS).filter((k) => k in valores), ...Object.keys(valores).filter((k) => !(k in ROTULOS))];
    return chaves.map((chave) => ({ chave, rotulo: ROTULOS[chave] || chave, valor: valores[chave] }));
}

/** Campos {{...}} do texto precisam existir nos dados do contrato. */
function validarCampos(html, chavesConhecidas) {
    const desconhecidos = [...new Set([...String(html).matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]))].filter((k) => !chavesConhecidas.has(k));
    if (desconhecidos.length) {
        throw new RhError('RH_TEXTO_INVALIDO', 400, `Campo automático desconhecido: ${desconhecidos.map((k) => `{{${k}}}`).join(', ')}. Use "Inserir campo" no editor.`);
    }
}

// ─────────────────────────── mudanças na ficha depois da assinatura ───────────────────────────
const EXTRAS_CONTRATUAIS = ['escopo', 'prazo', 'forma_pagamento', 'jornada_diaria', 'horario', 'vigencia_fim', 'atividades', 'auxilio_transporte', 'modalidade'];
const ROTULO_PENDENCIA = {
    salario: 'Salário / valor', cargo: 'Cargo', area: 'Área', tipo_contrato: 'Tipo de contrato', admissao: 'Data de admissão',
    'contrato_extras.escopo': 'Escopo dos serviços', 'contrato_extras.prazo': 'Prazo', 'contrato_extras.forma_pagamento': 'Forma de pagamento',
    'contrato_extras.jornada_diaria': 'Jornada diária', 'contrato_extras.horario': 'Horário', 'contrato_extras.vigencia_fim': 'Fim da vigência',
    'contrato_extras.atividades': 'Atividades', 'contrato_extras.auxilio_transporte': 'Auxílio-transporte', 'contrato_extras.modalidade': 'Modalidade do estágio',
};

/** Quais dados que constam no contrato mudaram de fato nesta edição da ficha. */
function camposContratuaisAlterados(antes, campos, abrir) {
    const tem = (k) => Object.prototype.hasOwnProperty.call(campos, k);
    const out = [];
    if (tem('salario_cifrado') && (abrir(antes.salario_cifrado) || '') !== (abrir(campos.salario_cifrado) || '')) out.push('salario');
    for (const k of ['cargo', 'area', 'tipo_contrato']) if (tem(k) && String(campos[k] || '') !== String(antes[k] || '')) out.push(k);
    if (tem('admissao') && isoData(campos.admissao) !== isoData(antes.admissao)) out.push('admissao');
    if (tem('contrato_extras')) {
        const ler = (v) => { try { return v ? JSON.parse(v) : {}; } catch (_) { return {}; } };
        const a = ler(antes.contrato_extras); const b = ler(campos.contrato_extras);
        for (const k of EXTRAS_CONTRATUAIS) if (String(a[k] || '') !== String(b[k] || '')) out.push('contrato_extras.' + k);
    }
    return out;
}

function lerPendencias(v) {
    let lista = [];
    try { lista = v ? JSON.parse(v) : []; } catch (_) { lista = []; }
    return (Array.isArray(lista) ? lista : []).filter((p) => p && ROTULO_PENDENCIA[p.campo]).map((p) => ({ ...p, rotulo: ROTULO_PENDENCIA[p.campo] }));
}

/** Junta as pendências novas às que já existiam (a primeira data de cada campo fica). */
function juntarPendencias(atual, novos, agora = new Date()) {
    const lista = lerPendencias(atual).map(({ campo, em }) => ({ campo, em }));
    for (const campo of novos) if (!lista.some((p) => p.campo === campo)) lista.push({ campo, em: agora.toISOString() });
    return JSON.stringify(lista);
}

// ─────────────────────────── termo aditivo ───────────────────────────
const PARTES = {
    clt: { empresa: 'EMPREGADORA', pessoa: 'EMPREGADO(A)', titulo: 'Contrato Individual de Trabalho', valor: 'A remuneração mensal', funcao: 'passa a exercer a função de' },
    pj: { empresa: 'CONTRATANTE', pessoa: 'CONTRATADO(A)', titulo: 'Contrato de Prestação de Serviços', valor: 'O valor pago pelos serviços', funcao: 'passa a prestar os serviços de' },
    freelancer: { empresa: 'CONTRATANTE', pessoa: 'CONTRATADO(A)', titulo: 'Contrato de Prestação de Serviços Autônomos', valor: 'O valor pago pelos serviços', funcao: 'passa a prestar os serviços de' },
    estagio: { empresa: 'CONCEDENTE', pessoa: 'ESTAGIÁRIO(A)', titulo: 'Termo de Compromisso de Estágio', valor: 'A bolsa de estágio', funcao: 'passa a desenvolver as atividades de' },
};
const A_PARTIR = 'a partir de ___/___/______';
const CLAUSULAS = {
    salario: ['Remuneração', (P) => `${P.valor} passa a ser de {{colaborador.salario}}, ${A_PARTIR}.`],
    cargo: ['Função', (P) => `O(A) ${P.pessoa} ${P.funcao} {{colaborador.cargo}}, ${A_PARTIR}.`],
    area: ['Área', () => `As atividades passam a ser realizadas na área de {{colaborador.area}}, ${A_PARTIR}.`],
    admissao: ['Data de início', () => 'A data de início prevista no contrato original fica retificada para {{colaborador.admissao_fmt}}.'],
    tipo_contrato: ['Vínculo', () => 'Descreva aqui a alteração do vínculo acordada entre as partes.'],
    'contrato_extras.horario': ['Horário', () => `O horário de trabalho passa a ser: {{contrato.horario}}, ${A_PARTIR}.`],
    'contrato_extras.jornada_diaria': ['Jornada', () => `A jornada diária passa a ser de {{contrato.jornada_diaria}} horas, ${A_PARTIR}.`],
    'contrato_extras.escopo': ['Escopo', () => 'O escopo dos serviços passa a ser: {{contrato.escopo}}.'],
    'contrato_extras.prazo': ['Prazo', () => 'O prazo do contrato passa a ser: {{contrato.prazo}}.'],
    'contrato_extras.forma_pagamento': ['Forma de pagamento', () => `A forma de pagamento passa a ser: {{contrato.forma_pagamento}}, ${A_PARTIR}.`],
    'contrato_extras.vigencia_fim': ['Vigência', () => 'A vigência passa a terminar em {{contrato.vigencia_fim}}.'],
    'contrato_extras.atividades': ['Atividades', () => 'As atividades passam a ser: {{contrato.atividades}}.'],
    'contrato_extras.auxilio_transporte': ['Auxílio-transporte', () => `O auxílio-transporte passa a ser: {{contrato.auxilio_transporte}}, ${A_PARTIR}.`],
    'contrato_extras.modalidade': ['Modalidade', () => 'A modalidade do estágio passa a ser: {{contrato.modalidade}}.'],
};
const ORDINAL = (n) => `${n}ª`;

function dataBrasil(d) {
    if (!d) return '___/___/______';
    try { return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date(d)); } catch (_) { return '___/___/______'; }
}

/** Texto inicial do termo aditivo, com uma cláusula para cada dado alterado (o RH edita antes de enviar). */
function htmlAditivo({ tipoBase, numero, assinadoEm, pendencias = [] }) {
    const P = PARTES[tipoBase] || PARTES.clt;
    const campos = pendencias.map((p) => (typeof p === 'string' ? p : p.campo)).filter((c) => CLAUSULAS[c]);
    const partes = [
        `<h1>TERMO ADITIVO Nº ${numero} AO ${P.titulo.toUpperCase()}</h1>`,
        `<p><strong>${P.empresa}:</strong> {{empresa.nome}}, inscrita no CNPJ sob o nº {{empresa.cnpj}}, com sede em {{empresa.endereco}}, {{empresa.cidade}}/{{empresa.estado}}.</p>`,
        `<p><strong>${P.pessoa}:</strong> {{colaborador.nome}}, inscrito(a) no CPF sob o nº {{colaborador.cpf_fmt}}.</p>`,
    ];
    if (tipoBase === 'estagio') partes.push('<p><strong>INSTITUIÇÃO DE ENSINO:</strong> {{contrato.instituicao_nome}}, inscrita no CNPJ sob o nº {{contrato.instituicao_cnpj}}.</p>');
    partes.push(`<p>As partes acima identificadas, de comum acordo, resolvem aditar o ${P.titulo} firmado em ${dataBrasil(assinadoEm)}, mediante as cláusulas a seguir.</p>`);
    let n = 0;
    if (!campos.length) partes.push(`<h2>Cláusula ${ORDINAL(++n)} — Alteração</h2>`, '<p>Descreva aqui a alteração acordada entre as partes.</p>');
    for (const c of campos) { const [titulo, texto] = CLAUSULAS[c]; partes.push(`<h2>Cláusula ${ORDINAL(++n)} — ${titulo}</h2>`, `<p>${texto(P)}</p>`); }
    partes.push(`<h2>Cláusula ${ORDINAL(++n)} — Ratificação</h2>`,
        '<p>Permanecem inalteradas e em pleno vigor as demais cláusulas e condições do contrato original que não conflitem com este termo.</p>');
    if (tipoBase === 'clt') partes.push(`<p>As partes declaram que esta alteração é feita por mútuo consentimento e não resulta em prejuízo ao(à) ${P.pessoa}, nos termos do art. 468 da CLT.</p>`);
    partes.push('<p>{{empresa.cidade}}, {{hoje_extenso}}.</p>',
        `<p>______________________________<br>{{empresa.nome}} — ${P.empresa}</p>`,
        `<p>______________________________<br>{{colaborador.nome}} — ${P.pessoa}</p>`);
    if (tipoBase === 'estagio') partes.push('<p>______________________________<br>{{contrato.instituicao_nome}} — INSTITUIÇÃO DE ENSINO</p>');
    return partes.join('\n');
}

module.exports = {
    sanitizarTexto, textoVisivel, achatar, listaCampos, validarCampos, ROTULOS,
    camposContratuaisAlterados, lerPendencias, juntarPendencias, ROTULO_PENDENCIA, htmlAditivo, PARTES, dataBrasil,
};
