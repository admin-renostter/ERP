'use strict';
/**
 * Configuração do ERP — Fase 1.2 do plano de melhoria contínua.
 *
 * É o único lugar que lê `process.env` para os serviços (a catraca de arquitetura impede voltar
 * atrás). Três regras que não podem mudar:
 *
 *  1. Lê SEMPRE na hora da chamada e nunca guarda o valor. `services/configSistema.js` grava no
 *     `process.env` em tempo de execução (tela de Configurações do superadmin) e a mudança precisa
 *     valer sem reiniciar. Quem lia uma vez só, na carga do arquivo (ex.: LoginGuard), continua
 *     lendo uma vez só, no próprio arquivo: o módulo não muda a temporização de ninguém.
 *  2. Cada leitor reproduz EXATAMENTE a expressão que substituiu. Os formatos antigos não eram
 *     equivalentes entre si (ver `numero` x `positivo`), então cada um tem nome e teste próprios
 *     em tests/config.test.js, que compara o leitor com a expressão original para vários valores.
 *  3. Nome fora do catálogo é erro na hora. Antes, um erro de digitação virava `undefined` em
 *     silêncio; agora o teste de cobertura derruba a CI e, em tempo de execução, a chamada falha.
 *
 * O padrão de cada variável mora só aqui (catálogo), não mais espalhado nos serviços. Variáveis
 * entram no catálogo à medida que o arquivo que as lê é migrado (uma área por PR).
 */

const TIPOS = ['texto', 'numero', 'positivo'];

/**
 * tipo:
 *   texto    -> `process.env.X || padrao`            (vazio conta como ausente)
 *   numero   -> `Number(v)` se for finito, senão o padrão. Atenção: '' vale 0, não o padrão.
 *   positivo -> número finito MAIOR que zero, senão o padrão (0, negativo e texto caem no padrão)
 */
const CATALOGO = {
    // ---- Custo da mão de obra e agenda (services/custoTecnico.js; editáveis em Configurações) ----
    ENCARGOS_CLT_PCT: { tipo: 'numero', padrao: 80, grupo: 'Custo da mão de obra', descricao: 'Encargos sobre o salário CLT (%)' },
    ENCARGOS_OUTROS_PCT: { tipo: 'numero', padrao: 0, grupo: 'Custo da mão de obra', descricao: 'Encargos de PJ, estágio e freelancer (%)' },
    HORAS_MES_TECNICO: { tipo: 'numero', padrao: 220, grupo: 'Custo da mão de obra', descricao: 'Horas trabalhadas por mês (0 volta ao padrão)' },
    CUSTO_EXTRA_MENSAL_PADRAO: { tipo: 'numero', padrao: 0, grupo: 'Custo da mão de obra', descricao: 'Custo extra mensal padrão por técnico (R$)' },
    CUSTO_HORA_TECNICO: { tipo: 'numero', padrao: 0, grupo: 'Custo da mão de obra', descricao: 'Custo por hora do técnico sem ficha no RH (R$)' },
    AGENDA_HORAS_DIA: { tipo: 'numero', padrao: 8, grupo: 'Agenda', descricao: 'Horas de trabalho por dia, seg-sex' },

    // ---- Proteção do login (services/LoginGuard.js; lidas uma vez, na carga do arquivo) ----
    LOGIN_WINDOW_SEC: { tipo: 'positivo', padrao: 15 * 60, grupo: 'Proteção do login', descricao: 'Janela de contagem das falhas (s)' },
    LOGIN_IP_MAX: { tipo: 'positivo', padrao: 30, grupo: 'Proteção do login', descricao: 'Falhas por IP na janela' },
    LOGIN_ACCOUNT_IP_MAX: { tipo: 'positivo', padrao: 5, grupo: 'Proteção do login', descricao: 'Falhas por conta e IP na janela' },
    LOGIN_ACCOUNT_MAX: { tipo: 'positivo', padrao: 15, grupo: 'Proteção do login', descricao: 'Falhas por conta (todos os IPs) até bloquear' },
    LOGIN_LOCK_BASE_SEC: { tipo: 'positivo', padrao: 15 * 60, grupo: 'Proteção do login', descricao: 'Bloqueio inicial da conta (s)' },
    LOGIN_LOCK_MAX_SEC: { tipo: 'positivo', padrao: 4 * 3600, grupo: 'Proteção do login', descricao: 'Bloqueio máximo da conta (s)' },
    LOGIN_DEVICE_TTL_DAYS: { tipo: 'positivo', padrao: 90, grupo: 'Proteção do login', descricao: 'Validade do aparelho confiável (dias)' },
};

function declarada(nome, tipo) {
    const d = CATALOGO[nome];
    if (!d) throw new Error(`Config: variável não declarada no catálogo: ${nome}`);
    if (tipo && d.tipo !== tipo) {
        throw new Error(`Config: ${nome} está declarada como "${d.tipo}", mas foi lida como "${tipo}"`);
    }
    return d;
}

/** Valor cru do ambiente (`process.env[nome]`), só para variável declarada. */
function bruto(nome) {
    declarada(nome);
    return process.env[nome];
}

/** `process.env.X || padrao` */
function texto(nome) {
    const d = declarada(nome, 'texto');
    return process.env[nome] || d.padrao;
}

/** `Number(v)` se finito, senão o padrão (o '' vira 0, como sempre foi). */
function numero(nome) {
    const d = declarada(nome, 'numero');
    const n = Number(process.env[nome]);
    return Number.isFinite(n) ? n : d.padrao;
}

/** Número finito maior que zero, senão o padrão. */
function positivo(nome) {
    const d = declarada(nome, 'positivo');
    const v = process.env[nome];
    return Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d.padrao;
}

/** Padrão declarado no catálogo (para `leitor(nome) || padrao(nome)`). */
function padrao(nome) {
    return declarada(nome).padrao;
}

/**
 * Confere os valores que estão no ambiente contra o catálogo. Só informa: NUNCA bloqueia a subida
 * (o validador de produção, envValidator.js, é quem bloqueia, e só para segredos). Devolve uma lista
 * de { nome, problema }; valor de variável sensível nunca aparece.
 */
function validar(env = process.env) {
    const avisos = [];
    for (const [nome, d] of Object.entries(CATALOGO)) {
        const v = env[nome];
        if (v === undefined) continue;
        const mostrado = d.sensivel ? '***' : JSON.stringify(String(v).slice(0, 40));
        if (d.tipo === 'numero') {
            if (String(v).trim() === '') {
                avisos.push({ nome, problema: `está vazia: vale 0, não o padrão ${d.padrao} (apague a linha para voltar ao padrão)` });
            } else if (!Number.isFinite(Number(v))) {
                avisos.push({ nome, problema: `${mostrado} não é um número: vale o padrão ${d.padrao}` });
            }
        } else if (d.tipo === 'positivo') {
            if (String(v).trim() !== '' && !(Number.isFinite(Number(v)) && Number(v) > 0)) {
                avisos.push({ nome, problema: `${mostrado} precisa ser um número maior que zero: vale o padrão ${d.padrao}` });
            }
        }
    }
    return avisos;
}

module.exports = { bruto, texto, numero, positivo, padrao, validar, CATALOGO, TIPOS };
