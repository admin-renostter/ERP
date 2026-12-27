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
 *     equivalentes entre si (ver `numero` x `positivo` x `naoZero` x `numeroOuNaN`), então cada um
 *     tem nome e teste próprio em tests/config.test.js, que compara o leitor com a expressão
 *     original para vários valores.
 *  3. Nome fora do catálogo é erro na hora. Antes, um erro de digitação virava `undefined` em
 *     silêncio; agora o teste de cobertura derruba a CI e, em tempo de execução, a chamada falha.
 *
 * O padrão de cada variável mora só aqui (catálogo), não mais espalhado nos serviços. Quando um
 * ponto do código precisa de outro padrão para a MESMA variável, ele escreve `|| <outro>` depois
 * da leitura (texto vazio no catálogo + `||` equivale ao padrão do ponto). Variáveis entram no
 * catálogo à medida que o arquivo que as lê é migrado (uma área por PR).
 *
 * Todo leitor aceita um segundo argumento `env` (padrão: process.env), para funções que já
 * recebiam o ambiente por parâmetro (ex.: empresaDoAmbiente(env)).
 */

const TIPOS = ['texto', 'numero', 'positivo', 'inteiro', 'naoZero', 'numeroOuNaN'];

/**
 * tipo:
 *   texto       -> `env.X || padrao`                  (vazio conta como ausente)
 *   numero      -> `Number(v)` se for finito, senão o padrão. Atenção: '' vale 0, não o padrão.
 *   positivo    -> número finito MAIOR que zero, senão o padrão (0, negativo e texto caem no padrão)
 *   inteiro     -> inteiro entre `min` e `max` (inclusive), não vazio, senão o padrão
 *   naoZero     -> `Number(v) || padrao` (0, vazio e texto caem no padrão; negativo vale)
 *   numeroOuNaN -> `Number(v ?? padrao)`: só o AUSENTE usa o padrão; vazio vale 0 e texto vira NaN
 *                  (comportamento antigo mantido; validar() avisa quando acontece)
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

    // ---- Endereço e dados da empresa (contratos, assinaturas; RH e demais áreas entram depois) ----
    APP_PUBLIC_URL: { tipo: 'texto', padrao: 'https://erp.renostter.com', grupo: 'Empresa e endereços', descricao: 'Endereço público do ERP (links em e-mails e PDFs)' },
    // Os padrões abaixo ficam vazios de propósito: cada ponto do código que precisa de um texto
    // de reserva (ex.: CNPJ "__.___.___/____-__" no RH) escreve `|| reserva` depois da leitura.
    COMPANY_NAME: { tipo: 'texto', padrao: 'Renostter', grupo: 'Empresa e endereços', descricao: 'Nome da empresa nos documentos' },
    COMPANY_CNPJ: { tipo: 'texto', padrao: '', grupo: 'Empresa e endereços', descricao: 'CNPJ da empresa nos documentos' },
    COMPANY_ADDRESS: { tipo: 'texto', padrao: '', grupo: 'Empresa e endereços', descricao: 'Endereço da empresa nos documentos' },
    COMPANY_CITY: { tipo: 'texto', padrao: '', grupo: 'Empresa e endereços', descricao: 'Cidade da empresa nos documentos' },
    COMPANY_STATE: { tipo: 'texto', padrao: '', grupo: 'Empresa e endereços', descricao: 'UF da empresa nos documentos' },

    // ---- Contratos: representante, avisos e assinatura (services/contratos/*) ----
    CONTRATOS_AVISOS_EMAIL: { tipo: 'texto', padrao: '', grupo: 'Contratos', descricao: 'E-mails da equipe que recebem avisos de alteração (separados por vírgula)' },
    CONTRATOS_REPRESENTANTE_EMAIL: { tipo: 'texto', padrao: '', grupo: 'Contratos', descricao: 'E-mail de quem assina pela Renostter' },
    CONTRATOS_REPRESENTANTE_NOME: { tipo: 'texto', padrao: '', grupo: 'Contratos', descricao: 'Nome de quem assina pela Renostter' },
    RH_REPRESENTANTE_EMAIL: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'E-mail do representante nos contratos do RH (reserva dos contratos comerciais)' },
    RH_REPRESENTANTE_NOME: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'Nome do representante nos contratos do RH (reserva dos contratos comerciais)' },
    CONTRATOS_ASSINATURA_PROPRIA: { tipo: 'texto', padrao: 'true', grupo: 'Contratos', descricao: 'Assinatura dentro do ERP ("false" usa só a Autentique)' },
    CONTRATOS_PRAZO_ASSINATURA_DIAS: { tipo: 'inteiro', min: 1, max: 90, padrao: 10, grupo: 'Contratos', descricao: 'Prazo padrão para o cliente assinar (1 a 90 dias)' },
    AUTENTIQUE_LIMITE_MENSAL: { tipo: 'naoZero', padrao: 10, grupo: 'Contratos', descricao: 'Documentos por mês no plano da Autentique (RH + contratos)' },
    CONTRATOS_VALOR_POR: { tipo: 'texto', padrao: '', grupo: 'Contratos', descricao: 'Como o valor do contrato é lido: "mes" ou, vazio, por período' },

    // ---- Contratos: cobrança, visitas, onboarding e PMOC ----
    CONTRATOS_COBRANCA_FORMA: { tipo: 'texto', padrao: 'escolha', grupo: 'Cobrança', descricao: 'Forma de pagamento padrão do contrato' },
    CONTRATOS_COBRANCA_AUTO: { tipo: 'texto', padrao: 'true', grupo: 'Cobrança', descricao: 'Cobrança automática dos contratos ("false" desliga)' },
    CONTRATOS_COBRANCA_ANTECEDENCIA_DIAS: { tipo: 'numeroOuNaN', padrao: 10, grupo: 'Cobrança', descricao: 'Dias de antecedência para emitir a cobrança' },
    COBRANCA_MULTA_PCT: { tipo: 'numeroOuNaN', padrao: 2, grupo: 'Cobrança', descricao: 'Multa por atraso (%)' },
    COBRANCA_JUROS_MES_PCT: { tipo: 'numeroOuNaN', padrao: 1, grupo: 'Cobrança', descricao: 'Juros ao mês por atraso (%)' },
    CONTRATOS_VISITA_ANTECEDENCIA_DIAS: { tipo: 'numeroOuNaN', padrao: 7, grupo: 'Contratos', descricao: 'Dias de antecedência para gerar a visita preventiva' },
    ONBOARDING_ATIVO: { tipo: 'texto', padrao: 'true', grupo: 'Onboarding', descricao: 'Esteira de onboarding dos contratos ("false" desliga)' },
    ONBOARDING_DIAS_EQUIPAMENTOS: { tipo: 'inteiro', min: 0, max: 99, padrao: 5, grupo: 'Onboarding', descricao: 'Prazo: equipamentos cadastrados (dias)' },
    ONBOARDING_DIAS_VISTORIA: { tipo: 'inteiro', min: 0, max: 99, padrao: 10, grupo: 'Onboarding', descricao: 'Prazo: vistoria ou instalação concluída (dias)' },
    ONBOARDING_DIAS_PMOC: { tipo: 'inteiro', min: 0, max: 99, padrao: 15, grupo: 'Onboarding', descricao: 'Prazo: PMOC emitido (dias)' },
    ONBOARDING_DIAS_PRIMEIRA_VISITA: { tipo: 'inteiro', min: 0, max: 99, padrao: 30, grupo: 'Onboarding', descricao: 'Prazo: primeira visita preventiva (dias)' },
    PMOC_CHECKLIST_TIPO: { tipo: 'texto', padrao: 'Mensal', grupo: 'PMOC', descricao: 'Tipo de manutenção do checklist usado nas visitas PMOC' },
};

function declarada(nome, tipo) {
    const d = CATALOGO[nome];
    if (!d) throw new Error(`Config: variável não declarada no catálogo: ${nome}`);
    if (tipo && d.tipo !== tipo) {
        throw new Error(`Config: ${nome} está declarada como "${d.tipo}", mas foi lida como "${tipo}"`);
    }
    return d;
}

/** Valor cru do ambiente (`env[nome]`), só para variável declarada. */
function bruto(nome, env = process.env) {
    declarada(nome);
    return env[nome];
}

/** `env.X || padrao` */
function texto(nome, env = process.env) {
    const d = declarada(nome, 'texto');
    return env[nome] || d.padrao;
}

/** `Number(v)` se finito, senão o padrão (o '' vira 0, como sempre foi). */
function numero(nome, env = process.env) {
    const d = declarada(nome, 'numero');
    const n = Number(env[nome]);
    return Number.isFinite(n) ? n : d.padrao;
}

/** Número finito maior que zero, senão o padrão. */
function positivo(nome, env = process.env) {
    const d = declarada(nome, 'positivo');
    const v = env[nome];
    return Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d.padrao;
}

/** Inteiro entre `min` e `max` (inclusive) e não vazio, senão o padrão. */
function inteiro(nome, env = process.env) {
    const d = declarada(nome, 'inteiro');
    const v = env[nome];
    const n = Number(v);
    return Number.isInteger(n) && n >= d.min && n <= d.max && String(v ?? '').trim() !== '' ? n : d.padrao;
}

/** `Number(v) || padrao`: 0, vazio e texto caem no padrão. */
function naoZero(nome, env = process.env) {
    const d = declarada(nome, 'naoZero');
    return Number(env[nome]) || d.padrao;
}

/** `Number(v ?? padrao)`: só o ausente usa o padrão; texto inválido vira NaN (como antes). */
function numeroOuNaN(nome, env = process.env) {
    const d = declarada(nome, 'numeroOuNaN');
    return Number(env[nome] ?? d.padrao);
}

/** `NODE_ENV === 'production'` */
function emProducao(env = process.env) {
    return env.NODE_ENV === 'production';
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
        const vazio = String(v).trim() === '';
        const mostrado = d.sensivel ? '***' : JSON.stringify(String(v).slice(0, 40));
        if (d.tipo === 'numero') {
            if (vazio) {
                avisos.push({ nome, problema: `está vazia: vale 0, não o padrão ${d.padrao} (apague a linha para voltar ao padrão)` });
            } else if (!Number.isFinite(Number(v))) {
                avisos.push({ nome, problema: `${mostrado} não é um número: vale o padrão ${d.padrao}` });
            }
        } else if (d.tipo === 'positivo') {
            if (!vazio && !(Number.isFinite(Number(v)) && Number(v) > 0)) {
                avisos.push({ nome, problema: `${mostrado} precisa ser um número maior que zero: vale o padrão ${d.padrao}` });
            }
        } else if (d.tipo === 'inteiro') {
            const n = Number(v);
            if (!vazio && !(Number.isInteger(n) && n >= d.min && n <= d.max)) {
                avisos.push({ nome, problema: `${mostrado} precisa ser um número inteiro de ${d.min} a ${d.max}: vale o padrão ${d.padrao}` });
            }
        } else if (d.tipo === 'naoZero') {
            if (!vazio && !(Number.isFinite(Number(v)) && Number(v) !== 0)) {
                avisos.push({ nome, problema: `${mostrado} precisa ser um número diferente de zero: vale o padrão ${d.padrao}` });
            }
        } else if (d.tipo === 'numeroOuNaN') {
            if (vazio) {
                avisos.push({ nome, problema: `está vazia: vale 0, não o padrão ${d.padrao} (apague a linha para voltar ao padrão)` });
            } else if (!Number.isFinite(Number(v))) {
                avisos.push({ nome, problema: `${mostrado} não é um número: o cálculo vai dar NaN (o padrão ${d.padrao} só vale quando a variável não existe)` });
            }
        }
    }
    return avisos;
}

module.exports = { bruto, texto, numero, positivo, inteiro, naoZero, numeroOuNaN, emProducao, padrao, validar, CATALOGO, TIPOS };
