/**
 * Configurações do sistema editáveis na tela (admin/sistema.html), só para superadmin.
 *
 * Os valores ficam na tabela config_sistema; segredos (tokens do WhatsApp) são criptografados com
 * a mesma chave dos dados bancários (crypto.js, DB_ENCRYPTION_KEY) e nunca voltam para o navegador.
 * Na partida e a cada gravação, o que está salvo passa por cima do ambiente do processo: o resto do código
 * continua lendo pelo módulo config/index.js, que lê na hora, e a mudança vale sem reiniciar.
 * O .env segue como padrão: "voltar ao .env" apaga o valor da tela e restaura o do arquivo.
 */
const crypto = require('crypto');
const { encrypt, decrypt } = require('../crypto');
const Auditoria = require('./auditoria');
const Config = require('../config');

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const DOMINIO = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

const CHAVES = {
    ENCARGOS_CLT_PCT: { grupo: 'Custo da mão de obra', rotulo: 'Encargos sobre o salário — CLT (%)', ajuda: 'INSS patronal, FGTS, férias + 1/3, 13º e provisões. Costuma ficar entre 70% e 100% (Simples Nacional fica menor). Custo/hora de cada técnico = (salário do RH × (1 + encargos) + custo extra) ÷ horas do mês.', tipo: 'numero', min: 0, max: 300, padrao: '80' },
    ENCARGOS_OUTROS_PCT: { grupo: 'Custo da mão de obra', rotulo: 'Encargos — PJ, estágio e freelancer (%)', ajuda: 'Normalmente 0% (o valor pago já é o custo). Estágio: seguro e recesso, se quiser incluir.', tipo: 'numero', min: 0, max: 300, padrao: '0' },
    HORAS_MES_TECNICO: { grupo: 'Custo da mão de obra', rotulo: 'Horas trabalhadas por mês (jornada de 8 h)', ajuda: '220 é o padrão CLT (44 h/semana). Para quem tem outra jornada na ficha do RH, é proporcional (6 h → 165 h).', tipo: 'numero', min: 40, max: 400, padrao: '220' },
    CUSTO_EXTRA_MENSAL_PADRAO: { grupo: 'Custo da mão de obra', rotulo: 'Custo extra mensal padrão por técnico (R$)', ajuda: 'Benefícios, carro, celular e ferramentas. Vale para quem não tem um valor próprio na ficha do RH.', tipo: 'numero', min: 0, max: 100000, padrao: '0' },
    CUSTO_HORA_TECNICO: { grupo: 'Custo da mão de obra', rotulo: 'Custo por hora padrão (técnico sem salário no RH) (R$)', ajuda: 'Usado só para quem não tem ficha no RH ligada ao usuário, nem salário ou custo/hora fixo. Sem nenhum custo, a margem conta só as peças.', tipo: 'numero', min: 0, max: 10000 },
    AGENDA_HORAS_DIA: { grupo: 'Agenda', rotulo: 'Horas de trabalho por dia, padrão (seg-sex)', ajuda: 'Capacidade na agenda de quem não tem jornada na ficha do RH.', tipo: 'inteiro', min: 0, max: 24, padrao: '8' },
    AGENDA_HORAS_SABADO: { grupo: 'Agenda', rotulo: 'Horas de trabalho no sábado', ajuda: '0 = não trabalha aos sábados. Nunca passa da jornada diária do técnico.', tipo: 'inteiro', min: 0, max: 24, padrao: '4' },
    ALERTAS_EMAIL: { grupo: 'Alertas', rotulo: 'E-mail(s) que recebem os alertas', ajuda: 'Rotina automática que falhou, certificado vencendo. Separe vários por vírgula.', tipo: 'emails' },
    CAIXA_ALERTA_MINIMO: { grupo: 'Alertas', rotulo: 'Caixa mínimo para alerta (R$)', ajuda: 'O ERP avisa quando o saldo projetado para 7 ou 30 dias (saldo nos bancos + a receber − a pagar) fica abaixo deste valor.', tipo: 'numero', min: 0, max: 100000000, padrao: '5000' },
    INADIMPLENCIA_DIAS: { grupo: 'Alertas', rotulo: 'Dias de atraso para considerar inadimplente', ajuda: 'A partir de quantos dias de atraso o cliente entra no resumo diário e ganha a etiqueta "inadimplente" no CRM.', tipo: 'inteiro', min: 1, max: 90, padrao: '5' },
    ONBOARDING_DIAS_EQUIPAMENTOS: { grupo: 'Implantação do cliente', rotulo: 'Prazo para cadastrar os equipamentos (dias após a assinatura)', ajuda: 'Passo do técnico da 1ª visita. Vale para os contratos assinados daqui em diante.', tipo: 'inteiro', min: 0, max: 99, padrao: '5' },
    ONBOARDING_DIAS_VISTORIA: { grupo: 'Implantação do cliente', rotulo: 'Prazo para a vistoria ou instalação com laudo (dias)', ajuda: 'Passo do técnico da 1ª visita. Conclui sozinho quando um chamado do cliente é concluído.', tipo: 'inteiro', min: 0, max: 99, padrao: '10' },
    ONBOARDING_DIAS_PMOC: { grupo: 'Implantação do cliente', rotulo: 'Prazo para emitir o PMOC com RT e ART (dias)', ajuda: 'Só contratos PMOC. Conclui sozinho quando o contrato tem responsável técnico e número da ART.', tipo: 'inteiro', min: 0, max: 99, padrao: '15' },
    ONBOARDING_DIAS_PRIMEIRA_VISITA: { grupo: 'Implantação do cliente', rotulo: 'Prazo para a primeira visita preventiva (dias)', ajuda: 'Só contratos com visitas. Conclui sozinho quando a visita é realizada.', tipo: 'inteiro', min: 0, max: 99, padrao: '30' },
    CONTRATOS_REPRESENTANTE_EMAIL: { grupo: 'Contratos', rotulo: 'E-mail de quem assina os contratos pela Renostter', ajuda: 'Precisa ser o e-mail de um usuário do ERP: ele recebe o aviso e assina dentro do ERP, depois do cliente. Sem usuário com esse e-mail, o contrato usa a Autentique.', tipo: 'emails' },
    CONTRATOS_ASSINATURA_PROPRIA: { grupo: 'Contratos', rotulo: 'Assinatura própria do ERP nos contratos', ajuda: 'Ligado: o cliente assina no portal e a Renostter no ERP, sem limite mensal. Desligado: usa a Autentique (plano grátis, 10 por mês).', tipo: 'booleano', padrao: 'true' },
    CONTRATOS_PRAZO_ASSINATURA_DIAS: { grupo: 'Contratos', rotulo: 'Prazo padrão para o cliente assinar (dias)', ajuda: 'Contado a partir do envio ao cliente. Vencido, o contrato volta para "Pronto para envio". Cada contrato pode ter prazo próprio na hora de enviar.', tipo: 'inteiro', min: 1, max: 90, padrao: '10' },
    CERT_DOMINIOS: { grupo: 'Alertas', rotulo: 'Domínios com certificado vigiado', ajuda: 'Avisa 20 dias antes de o certificado HTTPS vencer. Ex.: erp.renostter.com,crm.renostter.com', tipo: 'dominios' },
    WHATSAPP_ATIVO: { grupo: 'WhatsApp oficial (Meta)', rotulo: 'Enviar mensagens pelo WhatsApp', ajuda: 'Ligue só depois que os 4 modelos estiverem aprovados no WhatsApp Manager (docs/WHATSAPP-META-PASSO-A-PASSO.md). Desligado, as mensagens vão por e-mail.', tipo: 'booleano', padrao: 'false' },
    WHATSAPP_PHONE_NUMBER_ID: { grupo: 'WhatsApp oficial (Meta)', rotulo: 'ID do número de telefone (Phone number ID)', ajuda: 'WhatsApp → Configuração da API, no app da Meta. Só dígitos.', tipo: 'digitos' },
    WHATSAPP_TOKEN: { grupo: 'WhatsApp oficial (Meta)', rotulo: 'Token permanente (usuário do sistema)', ajuda: 'Gerado em Configurações do negócio → Usuários do sistema. Fica criptografado; não é mostrado de novo.', tipo: 'segredo' },
    WHATSAPP_APP_SECRET: { grupo: 'WhatsApp oficial (Meta)', rotulo: 'Chave secreta do app (App Secret)', ajuda: 'Configurações do app → Básico. Usada para conferir a assinatura do webhook.', tipo: 'segredo' },
    WHATSAPP_VERIFY_TOKEN: { grupo: 'WhatsApp oficial (Meta)', rotulo: 'Token de verificação do webhook', ajuda: 'Use "Gerar" e cole o valor no webhook da Meta (URL: https://erp.renostter.com/api/webhooks/whatsapp).', tipo: 'segredo', geravel: true },
};

const ORIGINAL = {};   // valores do .env na partida (para "voltar ao .env")
let carregado = false;
function guardarOriginal() {
    if (carregado) return;
    for (const k of Object.keys(CHAVES)) ORIGINAL[k] = Config.bruto(k);
    carregado = true;
}

function erro(msg, status = 400) { return Object.assign(new Error(msg), { status }); }

/** Valida e normaliza; devolve string pronta para gravar. */
function normalizar(chave, bruto) {
    const c = CHAVES[chave];
    if (!c) throw erro(`Configuração desconhecida: ${chave}`);
    const v = String(bruto == null ? '' : bruto).trim();
    if (!v) throw erro(`${c.rotulo}: informe um valor (ou use "voltar ao .env").`);
    switch (c.tipo) {
        case 'numero': {
            const n = Number(v.replace(',', '.'));
            if (!Number.isFinite(n) || n < c.min || n > c.max) throw erro(`${c.rotulo}: número entre ${c.min} e ${c.max}.`);
            return String(Math.round(n * 100) / 100);
        }
        case 'inteiro': {
            if (!/^\d{1,2}$/.test(v) || Number(v) < c.min || Number(v) > c.max) throw erro(`${c.rotulo}: número inteiro entre ${c.min} e ${c.max}.`);
            return String(Number(v));
        }
        case 'emails': {
            const l = v.split(/[,;\s]+/).filter(Boolean);
            if (!l.length || l.some((e) => !EMAIL.test(e))) throw erro(`${c.rotulo}: e-mail inválido.`);
            return [...new Set(l.map((e) => e.toLowerCase()))].join(',');
        }
        case 'dominios': {
            const l = v.split(/[,;\s]+/).filter(Boolean).map((d) => d.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase());
            if (!l.length || l.some((d) => !DOMINIO.test(d))) throw erro(`${c.rotulo}: domínio inválido.`);
            return [...new Set(l)].join(',');
        }
        case 'booleano':
            if (!['true', 'false', '1', '0', 'sim', 'nao', 'não'].includes(v.toLowerCase())) throw erro(`${c.rotulo}: use ligado ou desligado.`);
            return ['true', '1', 'sim'].includes(v.toLowerCase()) ? 'true' : 'false';
        case 'digitos':
            if (!/^\d{6,25}$/.test(v)) throw erro(`${c.rotulo}: só dígitos (6 a 25).`);
            return v;
        case 'segredo':
            if (v.length < 8 || v.length > 2000 || /\s/.test(v)) throw erro(`${c.rotulo}: valor inválido (sem espaços, 8 a 2000 caracteres).`);
            return v;
        default: throw erro('tipo desconhecido', 500);
    }
}

/** Lê o banco e aplica no ambiente do processo (partida do servidor). */
async function carregar(db) {
    guardarOriginal();
    const linhas = await db.dbAll(`SELECT chave, valor, segredo FROM config_sistema`);
    let n = 0;
    for (const l of linhas) {
        if (!CHAVES[l.chave]) continue;
        try {
            Config.definir(l.chave, Number(l.segredo) ? decrypt(l.valor) : l.valor);
            n++;
        } catch (e) {
            console.error(`[config] não consegui ler ${l.chave} (chave de criptografia mudou?): ${e.message}`);
        }
    }
    return n;
}

/** Lista para a tela: segredos só dizem se estão definidos. */
async function listar(db) {
    guardarOriginal();
    const linhas = await db.dbAll(`SELECT chave, atualizado_em, atualizado_por FROM config_sistema`);
    const naTela = new Map(linhas.map((l) => [l.chave, l]));
    return Object.entries(CHAVES).map(([chave, c]) => {
        const atual = Config.bruto(chave);
        const t = naTela.get(chave);
        const origem = t ? 'tela' : (ORIGINAL[chave] ? 'env' : 'padrao');
        return {
            chave, grupo: c.grupo, rotulo: c.rotulo, ajuda: c.ajuda, tipo: c.tipo, geravel: !!c.geravel,
            valor: c.tipo === 'segredo' ? null : (atual != null && atual !== '' ? atual : (c.padrao || '')),
            definido: !!(atual && atual !== ''),
            origem, padrao: c.padrao || null,
            atualizado_em: t ? t.atualizado_em : null, atualizado_por: t ? t.atualizado_por : null,
        };
    });
}

async function auditar(db, usuario, acao, chave) {
    // so o NOME da chave vai para a auditoria, nunca o valor (pode ser segredo)
    await Auditoria.registrar(db, {
        usuarioId: usuario.userId || null,
        usuarioNome: usuario.userName || null,
        acao,
        entidade: 'config_sistema',
        entidadeId: chave,
        detalhes: { chave },
    });
}

/** Grava várias de uma vez (valida todas antes de gravar qualquer uma). */
async function salvar(db, valores, usuario = {}) {
    guardarOriginal();
    if (!valores || typeof valores !== 'object' || Array.isArray(valores)) throw erro('Envie { valores: { CHAVE: valor } }.');
    const entradas = Object.entries(valores).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
    if (!entradas.length) throw erro('Nada para salvar.');
    const prontos = entradas.map(([k, v]) => [k, normalizar(k, v)]);
    for (const [k, v] of prontos) {
        const segredo = CHAVES[k].tipo === 'segredo';
        await db.dbRun(`INSERT INTO config_sistema (chave, valor, segredo, atualizado_em, atualizado_por) VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?)
            ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, segredo = EXCLUDED.segredo, atualizado_em = CURRENT_TIMESTAMP, atualizado_por = EXCLUDED.atualizado_por`,
        [k, segredo ? encrypt(v) : v, segredo ? 1 : 0, usuario.userName || usuario.userId || null]);
        Config.definir(k, v);
        await auditar(db, usuario, 'config_alterada', k);
    }
    return { salvas: prontos.map(([k]) => k) };
}

/** Apaga o valor da tela e volta ao do .env (ou ao padrão). */
async function voltarAoEnv(db, chave, usuario = {}) {
    guardarOriginal();
    if (!CHAVES[chave]) throw erro('Configuração não encontrada.', 404);
    await db.dbRun(`DELETE FROM config_sistema WHERE chave = ?`, [chave]);
    if (ORIGINAL[chave] === undefined) Config.remover(chave); else Config.definir(chave, ORIGINAL[chave]);
    await auditar(db, usuario, 'config_voltou_env', chave);
    return { chave, origem: ORIGINAL[chave] ? 'env' : 'padrao' };
}

/** Gera e grava um token de verificação do webhook; devolve o valor UMA vez para colar na Meta. */
async function gerarVerifyToken(db, usuario = {}) {
    const token = 'renostter-' + crypto.randomBytes(16).toString('hex');
    await salvar(db, { WHATSAPP_VERIFY_TOKEN: token }, usuario);
    return { token, url_callback: 'https://erp.renostter.com/api/webhooks/whatsapp' };
}

/** Confere na Meta se o token e o ID do número valem (não envia mensagem). */
let http = (...a) => fetch(...a);
function _usarHttp(f) { http = f || ((...a) => fetch(...a)); }
async function testarWhatsapp() {
    const id = Config.bruto('WHATSAPP_PHONE_NUMBER_ID'), token = Config.bruto('WHATSAPP_TOKEN');
    if (!id || !token) throw erro('Preencha o ID do número e o token antes de testar.');
    const v = Config.texto('WHATSAPP_API_VERSION');
    let r;
    try {
        r = await http(`https://graph.facebook.com/${v}/${id}?fields=display_phone_number,verified_name,quality_rating`, {
            headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
        });
    } catch (e) { throw erro(`Não consegui falar com a Meta: ${e.message}`, 502); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw erro(`A Meta recusou: ${(j.error && j.error.message) || 'HTTP ' + r.status}`, 400);
    return { numero: j.display_phone_number || null, nome: j.verified_name || null, qualidade: j.quality_rating || null };
}

module.exports = { CHAVES, carregar, listar, salvar, voltarAoEnv, gerarVerifyToken, testarWhatsapp, normalizar, _usarHttp };
