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

const TIPOS = ['texto', 'numero', 'positivo', 'inteiro', 'naoZero', 'numeroOuNaN', 'acimaDeZero', 'naoNegativo'];

/**
 * tipo:
 *   texto       -> `env.X || padrao`                  (vazio conta como ausente)
 *   numero      -> `Number(v)` se for finito, senão o padrão. Atenção: '' vale 0, não o padrão.
 *   positivo    -> número finito MAIOR que zero, senão o padrão (0, negativo e texto caem no padrão)
 *   inteiro     -> inteiro entre `min` e `max` (inclusive), não vazio, senão o padrão
 *   naoZero     -> `Number(v) || padrao` (0, vazio e texto caem no padrão; negativo vale)
 *   numeroOuNaN -> `Number(v ?? padrao)`: só o AUSENTE usa o padrão; vazio vale 0 e texto vira NaN
 *                  (comportamento antigo mantido; validar() avisa quando acontece)
 *   acimaDeZero -> `Number(v) > 0 ? Number(v) : padrao`: como `positivo`, mas aceita Infinity
 *   naoNegativo -> número finito MAIOR OU IGUAL a zero, senão o padrão ('' vale 0; negativo e texto caem no padrão)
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
    CHAMADOS_AVISOS_EMAIL: { tipo: 'texto', padrao: '', grupo: 'Chamados', descricao: 'E-mails (separados por vírgula) que recebem os avisos de SLA e de cliente insatisfeito; vazio usa os avisos de contratos' },
    NPS_ATIVO: { tipo: 'texto', padrao: '', grupo: 'Chamados', descricao: "Escreva false para parar de enviar o convite de avaliação (NPS) ao encerrar o chamado" },
    NPS_VALIDADE_DIAS: { tipo: 'naoZero', padrao: 30, grupo: 'Chamados', descricao: 'Dias de validade do link de avaliação (NPS)' },
    NPS_JANELA_HORAS: { tipo: 'naoZero', padrao: 72, grupo: 'Chamados', descricao: 'Só convida chamados encerrados nas últimas horas (NPS)' },
    SLA_PAUSA_ALERTA_DIAS: { tipo: 'positivo', padrao: 5, grupo: 'Chamados', descricao: 'Dias aguardando peça até avisar a equipe' },
    SLA_SEM_CONTRATO_RESPOSTA_HORAS: { tipo: 'naoZero', padrao: 24, grupo: 'Chamados', descricao: 'Prazo de resposta (horas úteis) do cliente sem contrato' },
    SLA_SEM_CONTRATO_SOLUCAO_HORAS: { tipo: 'naoZero', padrao: 72, grupo: 'Chamados', descricao: 'Prazo de solução (horas úteis) do cliente sem contrato' },
    SLA_SEM_CONTRATO_TOLERANCIA_RESPOSTA_HORAS: { tipo: 'naoNegativo', padrao: 8, grupo: 'Chamados', descricao: 'Tolerância extra na resposta do cliente sem contrato (0 vale zero)' },
    SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS: { tipo: 'naoNegativo', padrao: 24, grupo: 'Chamados', descricao: 'Tolerância extra na solução do cliente sem contrato (0 vale zero)' },
    AGENDA_HORAS_SABADO: { tipo: 'numeroOuNaN', padrao: 4, grupo: 'Agenda', descricao: 'Horas de trabalho no sábado (só o ausente usa o padrão; vazio vale 0)' },
    RH_ALERTAS_CRON_ENABLED: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'Escreva false para desligar o aviso diário de certificações vencendo' },
    RH_CONTRATOS_CRON_ENABLED: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'Escreva false para desligar a expiração diária de contratos sem assinatura' },
    RH_RETENCAO_CRON_ENABLED: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'Escreva false para desligar a retenção diária (LGPD) dos candidatos' },
    ALERTAS_EMAIL: { tipo: 'texto', padrao: '', grupo: 'Alertas e rotinas', descricao: 'E-mails (separados por vírgula) que recebem os alertas de falha das rotinas; vazio usa os avisos de contratos e de chamados' },
    ALERTAS_INTERVALO_MIN: { tipo: 'naoNegativo', padrao: 60, grupo: 'Alertas e rotinas', descricao: 'Minutos entre dois alertas da mesma falha (0 avisa sempre)' },
    CORA_ENV: { tipo: 'texto', padrao: 'ERP', grupo: 'Alertas e rotinas', descricao: 'Nome do ambiente mostrado nos alertas quando não há endereço público' },
    CERT_DOMINIOS: { tipo: 'texto', padrao: '', grupo: 'Alertas e rotinas', descricao: 'Domínios extras (separados por vírgula) cujo certificado é vigiado' },
    CERT_ALERTA_DIAS: { tipo: 'naoZero', padrao: 20, grupo: 'Alertas e rotinas', descricao: 'Avisa quando o certificado vence em até esses dias' },
    ROTINAS_RECUPERAR_HORAS: { tipo: 'naoZero', padrao: 26, grupo: 'Alertas e rotinas', descricao: 'Rotina diária sem rodar há mais de tantas horas é recuperada' },
    ROTINAS_RECUPERACAO: { tipo: 'texto', padrao: '', grupo: 'Alertas e rotinas', descricao: 'Escreva false para desligar a recuperação das rotinas atrasadas' },
    ROTINAS_RETENCAO_DIAS: { tipo: 'naoZero', padrao: 90, grupo: 'Alertas e rotinas', descricao: 'Dias de histórico das rotinas antes de apagar' },
    NODE_ENV: { tipo: 'texto', padrao: '', grupo: 'Geral', descricao: 'Ambiente de execução (production, test ou vazio)' },
    ADMIN_EMAIL: { tipo: 'texto', padrao: 'admin@renostter.com.br', grupo: 'Geral', descricao: 'E-mail do administrador que recebe os avisos de cobrança urgente' },
    PDF_ENGINE: { tipo: 'texto', padrao: 'auto', grupo: 'Geral', descricao: 'Gerador de PDF: auto, puppeteer, pdfkit ou pdf-lib' },
    DEFAULT_FIRST_PASSWORD: { tipo: 'texto', padrao: '12345678', sensivel: true, grupo: 'Segurança e acesso', descricao: 'Senha provisória de primeiro acesso' },
    INVITE_TOKEN_TTL: { tipo: 'texto', padrao: '72h', grupo: 'Segurança e acesso', descricao: 'Validade do convite de acesso (por exemplo 72h)' },
    BCRYPT_ROUNDS: { tipo: 'texto', padrao: '10', grupo: 'Segurança e acesso', descricao: 'Custo do bcrypt ao gravar senhas' },
    TWOFA_EMISSOR: { tipo: 'texto', padrao: 'Renostter ERP', grupo: 'Segurança e acesso', descricao: 'Nome que aparece no aplicativo autenticador' },
    TWOFA_OBRIGATORIO_PAPEIS: { tipo: 'texto', padrao: 'superadmin,admin,financeiro', grupo: 'Segurança e acesso', descricao: 'Papéis (separados por vírgula) em que o 2FA é obrigatório; vazio desliga' },
    SECURITY_LOG_DIR: { tipo: 'texto', padrao: '', grupo: 'Segurança e acesso', descricao: 'Pasta do log de segurança em arquivo; vazio usa a pasta logs do servidor' },
    DISABLE_SECURITY_LOG_FILE: { tipo: 'texto', padrao: '', grupo: 'Segurança e acesso', descricao: 'Escreva 1 para não gravar o log de segurança em arquivo' },
    VAPID_PUBLIC_KEY: { tipo: 'texto', padrao: '', grupo: 'Avisos no navegador', descricao: 'Chave pública VAPID do push (vazio desliga o push)' },
    VAPID_PRIVATE_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Avisos no navegador', descricao: 'Chave privada VAPID do push' },
    VAPID_SUBJECT: { tipo: 'texto', padrao: 'mailto:contato@renostter.com.br', grupo: 'Avisos no navegador', descricao: 'Contato que o push informa aos navegadores' },
    AUTENTIQUE_ENDPOINT: { tipo: 'texto', padrao: 'https://api.autentique.com.br/v2/graphql', grupo: 'Assinatura (Autentique)', descricao: 'Endereço da API da Autentique' },
    AUTENTIQUE_TOKEN: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Assinatura (Autentique)', descricao: 'Token da Autentique (vazio usa o modo simulado)' },
    AUTENTIQUE_SANDBOX: { tipo: 'texto', padrao: '', grupo: 'Assinatura (Autentique)', descricao: 'Escreva true para assinar no ambiente de testes da Autentique' },
    SMTP_HOST: { tipo: 'texto', padrao: '', grupo: 'E-mail (SMTP)', descricao: 'Servidor de saída de e-mail (vazio mantém os envios só no log)' },
    SMTP_USER: { tipo: 'texto', padrao: '', grupo: 'E-mail (SMTP)', descricao: 'Usuário do servidor de e-mail' },
    SMTP_PASS: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'E-mail (SMTP)', descricao: 'Senha do servidor de e-mail' },
    SMTP_PORT: { tipo: 'texto', padrao: '587', grupo: 'E-mail (SMTP)', descricao: 'Porta do servidor de e-mail (465 liga a conexão segura)' },
    SMTP_SECURE: { tipo: 'texto', padrao: '', grupo: 'E-mail (SMTP)', descricao: 'Escreva true para conexão segura em qualquer porta' },
    SMTP_FROM: { tipo: 'texto', padrao: '', grupo: 'E-mail (SMTP)', descricao: 'Remetente dos e-mails; vazio usa o usuário do servidor' },
    IA_ATIVA: { tipo: 'texto', padrao: '', grupo: 'Inteligência artificial', descricao: 'Escreva true para ligar os recursos de IA' },
    IA_URL: { tipo: 'texto', padrao: 'http://erp-ia:3001/v1', grupo: 'Inteligência artificial', descricao: 'Endereço do serviço de IA' },
    IA_API_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Inteligência artificial', descricao: 'Chave do serviço de IA' },
    IA_MODELO: { tipo: 'texto', padrao: 'auto', grupo: 'Inteligência artificial', descricao: 'Modelo usado pelo serviço de IA' },
    IA_LIMITE_HORA: { tipo: 'naoZero', padrao: 60, grupo: 'Inteligência artificial', descricao: 'Pedidos de IA por hora e por usuário (mínimo 1)' },
    IA_TIMEOUT_MS: { tipo: 'naoZero', padrao: 60000, grupo: 'Inteligência artificial', descricao: 'Tempo máximo de uma resposta da IA, em milissegundos (mínimo 3000)' },
    CAIXA_ALERTA_MINIMO: { tipo: 'numero', padrao: 5000, grupo: 'Caixa e financeiro', descricao: 'Caixa mínimo em reais; abaixo disso o resumo diário avisa (aceita vírgula decimal)' },
    CAIXA_SALDO_PROVEDORES: { tipo: 'texto', padrao: '', grupo: 'Caixa e financeiro', descricao: 'Bancos consultados no saldo (asaas, cora); vazio usa o gateway padrão' },
    FINANCEIRO_RESUMO_EMAIL: { tipo: 'texto', padrao: '', grupo: 'Caixa e financeiro', descricao: 'E-mails (separados por vírgula) que recebem o resumo financeiro da IA' },
    CPFHUB_API_URL: { tipo: 'texto', padrao: 'https://api.cpfhub.io', grupo: 'Consulta de documentos', descricao: 'Endereço da API de consulta de CPF' },
    CPFHUB_API_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Consulta de documentos', descricao: 'Chave da API de consulta de CPF' },
    CPFHUB_MIN_INTERVAL_MS: { tipo: 'numero', padrao: 2000, grupo: 'Consulta de documentos', descricao: 'Intervalo mínimo entre consultas de CPF, em milissegundos' },
    BRASILAPI_URL: { tipo: 'texto', padrao: 'https://brasilapi.com.br', grupo: 'Consulta de documentos', descricao: 'Endereço da BrasilAPI (CNPJ)' },
    VIACEP_URL: { tipo: 'texto', padrao: 'https://viacep.com.br', grupo: 'Consulta de documentos', descricao: 'Endereço do ViaCEP (CEP)' },
    CONSULTA_TIMEOUT_MS: { tipo: 'numero', padrao: 8000, grupo: 'Consulta de documentos', descricao: 'Tempo máximo de cada consulta externa, em milissegundos' },
    NFSE_ATIVO: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Escreva true para emitir a NFS-e automaticamente' },
    NFSE_SERVICO_ID: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Identificador do serviço municipal no Asaas' },
    NFSE_SERVICO_CODIGO: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Código do serviço municipal (usado se não houver identificador)' },
    NFSE_SERVICO_NOME: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Nome do serviço municipal' },
    NFSE_DESCRICAO: { tipo: 'texto', padrao: 'Serviços de manutenção de sistemas de climatização{contrato}', grupo: 'NFS-e', descricao: 'Descrição da nota; {contrato} vira o número do contrato' },
    NFSE_OBSERVACOES: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Observações impressas na nota' },
    NFSE_RETER_ISS: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Escreva true para reter o ISS' },
    NFSE_ISS: { tipo: 'numero', padrao: 0, grupo: 'NFS-e', descricao: 'Alíquota do ISS em %' },
    NFSE_COFINS: { tipo: 'numero', padrao: 0, grupo: 'NFS-e', descricao: 'Alíquota da COFINS em %' },
    NFSE_CSLL: { tipo: 'numero', padrao: 0, grupo: 'NFS-e', descricao: 'Alíquota da CSLL em %' },
    NFSE_INSS: { tipo: 'numero', padrao: 0, grupo: 'NFS-e', descricao: 'Alíquota do INSS em %' },
    NFSE_IR: { tipo: 'numero', padrao: 0, grupo: 'NFS-e', descricao: 'Alíquota do IR em %' },
    NFSE_PIS: { tipo: 'numero', padrao: 0, grupo: 'NFS-e', descricao: 'Alíquota do PIS em %' },
    NFSE_NBS: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Código NBS da reforma tributária' },
    NFSE_SITUACAO_TRIBUTARIA: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Situação tributária da reforma tributária' },
    NFSE_CLASSIFICACAO_TRIBUTARIA: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Classificação tributária da reforma tributária' },
    NFSE_INDICADOR_OPERACAO: { tipo: 'texto', padrao: '', grupo: 'NFS-e', descricao: 'Indicador da operação da reforma tributária' },
    CONTRATOS_REPRESENTANTE_NOME: { tipo: 'texto', padrao: '', grupo: 'Contratos', descricao: 'Nome de quem assina pela Renostter' },
    RH_REPRESENTANTE_EMAIL: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'E-mail do representante nos contratos do RH (reserva dos contratos comerciais)' },
    RH_REPRESENTANTE_NOME: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'Nome do representante nos contratos do RH (reserva dos contratos comerciais)' },
    ERP_PUBLIC_URL: { tipo: 'texto', padrao: 'https://erp.renostter.com', grupo: 'Empresa e endereços', descricao: 'Endereço público do ERP nos links dos e-mails e das respostas do RH' },
    N8N_WEBHOOK_URL: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'Endereço do n8n que recebe os eventos do RH (vazio: os eventos ficam na fila)' },
    RH_EVENTS_SECRET: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'Segredo que assina os eventos entre o ERP e o n8n', sensivel: true },
    RH_INTEGRATION_SECRET: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'Segredo que assina as chamadas entre o ERP e o site de Carreiras', sensivel: true },
    CARREIRAS_INTERNAL_URL: { tipo: 'texto', padrao: '', grupo: 'RH', descricao: 'Endereço interno do site de Carreiras (aviso de vagas alteradas)' },
    RH_UPLOAD_DIR: { tipo: 'texto', padrao: '/app/uploads/rh', grupo: 'RH', descricao: 'Pasta dos currículos e documentos do RH' },
    AUTENTIQUE_WEBHOOK_SECRET: { tipo: 'texto', padrao: '', grupo: 'Contratos', descricao: 'Segredo que assina os avisos da Autentique', sensivel: true },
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

    // ---- Reuniões comerciais: ata com IA, transcrição, Google Meet e CRM (services/reunioes/*, routes/reunioes.js) ----
    ATA_IA_PROVEDOR: { tipo: 'texto', padrao: 'anthropic', grupo: 'Reuniões', descricao: 'Quem escreve a ata: "anthropic" (nuvem) ou "local" (modelo no servidor)' },
    ANTHROPIC_API_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Reuniões', descricao: 'Chave da API da Anthropic usada na ata com IA' },
    ANTHROPIC_VERSION: { tipo: 'texto', padrao: '2023-06-01', grupo: 'Reuniões', descricao: 'Versão da API da Anthropic' },
    ATA_IA_MODELO: { tipo: 'texto', padrao: 'claude-sonnet-5-5', grupo: 'Reuniões', descricao: 'Modelo que escreve a ata na nuvem' },
    ATA_IA_TIMEOUT_S: { tipo: 'naoZero', padrao: 120, grupo: 'Reuniões', descricao: 'Tempo máximo da IA na nuvem para escrever a ata (s)' },
    ATA_IA_LOCAL_URL: { tipo: 'texto', padrao: 'http://erp-ia-local:11434', grupo: 'Reuniões', descricao: 'Endereço do modelo local das atas' },
    ATA_IA_LOCAL_MODELO: { tipo: 'texto', padrao: 'qwen2.5:7b-instruct', grupo: 'Reuniões', descricao: 'Modelo local que escreve a ata' },
    ATA_IA_LOCAL_CONTEXTO: { tipo: 'naoZero', padrao: 32768, grupo: 'Reuniões', descricao: 'Tamanho do contexto do modelo local (tokens)' },
    ATA_IA_LOCAL_TIMEOUT_MIN: { tipo: 'naoZero', padrao: 60, grupo: 'Reuniões', descricao: 'Tempo máximo do modelo local para escrever a ata (min)' },
    TRANSCRICAO_URL: { tipo: 'texto', padrao: 'http://erp-transcricao:8000', grupo: 'Reuniões', descricao: 'Endereço do serviço de transcrição' },
    TRANSCRICAO_MODELO: { tipo: 'texto', padrao: 'Systran/faster-whisper-small', grupo: 'Reuniões', descricao: 'Modelo de transcrição' },
    TRANSCRICAO_TIMEOUT_MIN: { tipo: 'naoZero', padrao: 45, grupo: 'Reuniões', descricao: 'Tempo máximo da transcrição (min)' },
    // Vazio de propósito: o serviço usa uploads/reunioes dentro do projeto quando a variável não existe.
    REUNIOES_DIR: { tipo: 'texto', padrao: '', grupo: 'Reuniões', descricao: 'Pasta dos áudios das reuniões (vazio usa uploads/reunioes)' },
    REUNIOES_AUDIO_MAX_MB: { tipo: 'naoZero', padrao: 120, grupo: 'Reuniões', descricao: 'Tamanho máximo do áudio enviado (5 a 500 MB)' },
    REUNIOES_AUDIO_MAX_DIAS: { tipo: 'naoZero', padrao: 7, grupo: 'Reuniões', descricao: 'Dias que o áudio fica guardado (mínimo 1)' },
    REUNIOES_TRANSCRICAO_DIAS: { tipo: 'naoZero', padrao: 365, grupo: 'Reuniões', descricao: 'Dias que a transcrição e as anotações ficam guardadas (mínimo 30)' },
    GOOGLE_CLIENT_ID: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Google Agenda', descricao: 'Credencial do Google (ID do cliente) para agendar reuniões no Meet' },
    GOOGLE_CLIENT_SECRET: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Google Agenda', descricao: 'Credencial do Google (segredo do cliente)' },
    GOOGLE_REFRESH_TOKEN: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Google Agenda', descricao: 'Autorização de longa duração do Google Agenda' },
    GOOGLE_CALENDAR_ID: { tipo: 'texto', padrao: 'primary', grupo: 'Google Agenda', descricao: 'Agenda onde as reuniões são criadas' },
    CRM_API_URL: { tipo: 'texto', padrao: 'https://crm.renostter.com', grupo: 'CRM', descricao: 'Endereço da API do CRM' },
    CRM_API_TOKEN: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'CRM', descricao: 'Token da API do CRM (vazio desliga a integração)' },
    CRM_CAMPO_REUNIAO: { tipo: 'texto', padrao: 'ultima_reuniao', grupo: 'CRM', descricao: 'Campo do CRM que recebe a data da última reunião' },

    // ---- CRM: avisos de contrato, inadimplentes, propostas, funil e venda ganha (services/crm/*, services/comercial/*, routes/crm-webhook.js) ----
    CRM_ETAPA_FECHOU_ID: { tipo: 'texto', padrao: '', grupo: 'CRM', descricao: 'Etapa "Fechou" do funil, para onde o negócio vai quando o contrato é assinado (vazio não move)' },
    CRM_ETAPA_NEGOCIANDO_ID: { tipo: 'texto', padrao: '', grupo: 'CRM', descricao: 'Etapa "Negociando", para onde o negócio volta se o contrato é recusado ou vence (vazio não move)' },
    CRM_CAMPO_ERP: { tipo: 'texto', padrao: '', grupo: 'CRM', descricao: 'Campo do negócio que recebe o aviso do ERP sobre o contrato (vazio não escreve)' },
    CRM_ETIQUETA_INADIMPLENTE: { tipo: 'texto', padrao: 'inadimplente', grupo: 'CRM', descricao: 'Etiqueta aplicada ao contato inadimplente no CRM' },
    CRM_WEBHOOK_SECRET: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'CRM', descricao: 'Segredo que assina os webhooks do CRM (vazio recusa todos)' },
    CRM_WEBHOOK_TENANT: { tipo: 'texto', padrao: 'tnt_default', grupo: 'CRM', descricao: 'Empresa (tenant) que recebe as vendas ganhas vindas do CRM' },
    INADIMPLENCIA_DIAS: { tipo: 'acimaDeZero', padrao: 5, grupo: 'Comercial', descricao: 'Dias de atraso para contar o cliente novo como inadimplente no painel comercial' },

    // ---- WhatsApp, Asaas e gateway de cobranca (services/configSistema.js, mensagens.js, pagamentos/gateways.js) ----
    WHATSAPP_ATIVO: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Liga o envio pelo WhatsApp oficial ("true" liga)' },
    WHATSAPP_PHONE_NUMBER_ID: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'ID do numero de telefone na Meta' },
    WHATSAPP_TOKEN: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'WhatsApp', descricao: 'Token permanente do WhatsApp oficial' },
    WHATSAPP_APP_SECRET: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'WhatsApp', descricao: 'Chave secreta do app da Meta (confere a assinatura do webhook)' },
    WHATSAPP_VERIFY_TOKEN: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'WhatsApp', descricao: 'Token de verificacao do webhook da Meta' },
    WHATSAPP_API_VERSION: { tipo: 'texto', padrao: 'v21.0', grupo: 'WhatsApp', descricao: 'Versao da API da Meta' },
    WHATSAPP_IDIOMA: { tipo: 'texto', padrao: 'pt_BR', grupo: 'WhatsApp', descricao: 'Idioma dos modelos de mensagem' },
    WHATSAPP_MODELO_VISITA_AGENDADA: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Nome do modelo aprovado na Meta (vazio usa o nome padrao do ERP)' },
    WHATSAPP_MODELO_LEMBRETE_VISITA: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Nome do modelo aprovado na Meta (vazio usa o nome padrao do ERP)' },
    WHATSAPP_MODELO_COBRANCA_EMITIDA: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Nome do modelo aprovado na Meta (vazio usa o nome padrao do ERP)' },
    WHATSAPP_MODELO_NPS_CONVITE: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Nome do modelo aprovado na Meta (vazio usa o nome padrao do ERP)' },
    WHATSAPP_MODELO_REAGENDAMENTO_PROPOSTA: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Nome do modelo aprovado na Meta (vazio usa o nome padrao do ERP)' },
    WHATSAPP_MODELO_REAGENDAMENTO_RESPOSTA: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Nome do modelo aprovado na Meta (vazio usa o nome padrao do ERP)' },
    ASAAS_API_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Cobranca', descricao: 'Chave da API do Asaas (reserva da cadastrada em Admin > Bancos)' },
    ASAAS_WEBHOOK_TOKEN: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Cobranca', descricao: 'Token que o Asaas envia no webhook (reserva do cadastrado em Admin > Bancos)' },
    CONTRATOS_COBRANCA_GATEWAY: { tipo: 'texto', padrao: '', grupo: 'Cobranca', descricao: 'Gateway das cobrancas de contrato: asaas ou cora (vazio escolhe sozinho)' },

    // ---- Middleware e rotas: login, tokens, webhooks, saude e lembretes (middleware/*, routes/*) ----
    JWT_ALGO: { tipo: 'texto', padrao: '', grupo: 'Login', descricao: 'Algoritmo de assinatura do token (HS256, HS384 ou HS512; vazio usa HS256)' },
    JWT_ACCESS_TTL: { tipo: 'texto', padrao: '', grupo: 'Login', descricao: 'Validade do token de acesso (vazio usa o padrao de cada ponto: 15m no ERP, 2h no portal)' },
    JWT_REFRESH_TTL: { tipo: 'texto', padrao: '', grupo: 'Login', descricao: 'Validade do token de renovacao (vazio usa 7d)' },
    AUTH_MODE: { tipo: 'texto', padrao: '', grupo: 'Login', descricao: 'Modo de autenticacao: jwt ou legacy (vazio: jwt em producao, legacy fora dela)' },
    JWT_SECRET: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Login', descricao: 'Segredo que assina os tokens de login' },
    JWT_SECRET_PREVIOUS: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Login', descricao: 'Segredo anterior, aceito durante a troca de chave' },
    FORGOT_TOKEN_TTL: { tipo: 'texto', padrao: '', grupo: 'Login', descricao: 'Validade do link de esqueci a senha (vazio usa 1h)' },
    TENANT_EXPIRATION_GRACE_DAYS: { tipo: 'texto', padrao: '', grupo: 'Empresa e enderecos', descricao: 'Dias de tolerancia apos o vencimento do plano da empresa (vazio usa 3)' },
    WEBHOOK_REPLAY_WINDOW_SEC: { tipo: 'texto', padrao: '', grupo: 'Webhooks', descricao: 'Janela em segundos para aceitar a mesma assinatura de webhook (vazio usa 300)' },
    WEBHOOK_SIGNATURE_BYPASS: { tipo: 'texto', padrao: '', grupo: 'Webhooks', descricao: 'Desliga a conferencia da assinatura fora de producao ("true" liga o desvio)' },
    WEBHOOK_WEBHOOK_SECRET: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Webhooks', descricao: 'Segredo padrao da assinatura dos webhooks' },
    APP_VERSION: { tipo: 'texto', padrao: '', grupo: 'Sistema', descricao: 'Versao mostrada na saude do sistema (vazio mostra dev)' },
    RENOSTTER_API_URL: { tipo: 'texto', padrao: '', grupo: 'Sistema', descricao: 'Endereco da API usado nos manifestos do MCP (vazio usa o endereco da requisicao)' },
    REMINDERS_HOUR: { tipo: 'texto', padrao: '', grupo: 'Sistema', descricao: 'Hora do disparo dos lembretes (vazio usa 8)' },
    TZ: { tipo: 'texto', padrao: '', grupo: 'Sistema', descricao: 'Fuso horario das rotinas (vazio usa America/Sao_Paulo)' },
    S3_TTL_PRESIGN: { tipo: 'texto', padrao: '', grupo: 'Arquivos', descricao: 'Validade em segundos do link assinado de arquivo (vazio usa 900)' },

    // ---- Infra, gateways, rotina de lembretes, IA e MCP (infra/*, gateways/*, jobs/*, llm/*, mcp/*, openclaw/*) ----
    RESEND_API_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'E-mail', descricao: 'Chave da Resend para enviar e-mails (vazio usa o modo simulado)' },
    RESEND_FROM: { tipo: 'texto', padrao: '', grupo: 'E-mail', descricao: 'Remetente dos e-mails (vazio usa Renostter CRM <onboarding@resend.dev>)' },
    RESEND_REPLY_TO: { tipo: 'texto', padrao: '', grupo: 'E-mail', descricao: 'Endereco que recebe as respostas (vazio usa suporte@renostter.com.br)' },
    REDIS_URL: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Cache (Redis)', descricao: 'Endereco do Redis (vazio funciona sem cache compartilhado)' },
    REDIS_CONNECTION_STRING: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Cache (Redis)', descricao: 'Nome alternativo do endereco do Redis (usado se REDIS_URL estiver vazio)' },
    REDIS_PREFIX: { tipo: 'texto', padrao: '', grupo: 'Cache (Redis)', descricao: 'Prefixo das chaves no Redis (vazio usa renostter:)' },
    S3_ENDPOINT: { tipo: 'texto', padrao: '', grupo: 'Arquivos', descricao: 'Endereco do armazenamento S3 compativel (vazio usa a AWS)' },
    S3_REGION: { tipo: 'texto', padrao: '', grupo: 'Arquivos', descricao: 'Regiao do armazenamento (vazio usa us-east-1)' },
    S3_BUCKET: { tipo: 'texto', padrao: '', grupo: 'Arquivos', descricao: 'Nome do bucket de arquivos' },
    S3_ACCESS_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Arquivos', descricao: 'Chave de acesso do armazenamento' },
    S3_SECRET_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Arquivos', descricao: 'Chave secreta do armazenamento' },
    S3_FORCE_PATH_STYLE: { tipo: 'texto', padrao: '', grupo: 'Arquivos', descricao: 'Escreva true para enderecos no formato caminho (MinIO e similares)' },
    S3_PUBLIC_BASE_URL: { tipo: 'texto', padrao: '', grupo: 'Arquivos', descricao: 'Endereco publico dos arquivos, por exemplo o CDN' },
    AUTENTIQUE_API_URL: { tipo: 'texto', padrao: '', grupo: 'Assinatura (Autentique)', descricao: 'Endereco da API GraphQL da Autentique (vazio usa o oficial)' },
    AUTENTIQUE_FOLDER_ID: { tipo: 'texto', padrao: '', grupo: 'Assinatura (Autentique)', descricao: 'Pasta da Autentique onde os documentos sao guardados' },
    SLOW_QUERY_THRESHOLD_MS: { tipo: 'texto', padrao: '', grupo: 'Sistema', descricao: 'Consulta ao banco mais lenta que isso (em ms) vai para o registro de lentidao (vazio usa 100)' },
    CORA_CLIENT_ID: { tipo: 'texto', padrao: '', grupo: 'Cobranca', descricao: 'Identificador do cliente no banco Cora' },
    CORA_CERT_PATH: { tipo: 'texto', padrao: '', grupo: 'Cobranca', descricao: 'Caminho do certificado do Cora (vazio usa ./certs/certificate.pem)' },
    CORA_KEY_PATH: { tipo: 'texto', padrao: '', grupo: 'Cobranca', descricao: 'Caminho da chave privada do Cora (vazio usa ./certs/private-key.key)' },
    CORA_FORCE_MOCK: { tipo: 'texto', padrao: '', grupo: 'Cobranca', descricao: 'Escreva true para usar o Cora simulado' },
    REMINDERS_CRON_ENABLED: { tipo: 'texto', padrao: '', grupo: 'Sistema', descricao: 'Escreva false para desligar o disparo diario dos lembretes' },
    LLM_PROVIDER: { tipo: 'texto', padrao: '', grupo: 'IA', descricao: 'Provedor do modelo de linguagem (vazio usa anthropic)' },
    LLM_API_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'IA', descricao: 'Chave do provedor do modelo de linguagem' },
    LLM_MODEL: { tipo: 'texto', padrao: '', grupo: 'IA', descricao: 'Modelo usado nas respostas (vazio usa claude-sonnet-4-5-20250929)' },
    LLM_MAX_TOKENS: { tipo: 'texto', padrao: '', grupo: 'IA', descricao: 'Maximo de tokens por resposta (vazio usa 4096)' },
    LLM_TEMPERATURE: { tipo: 'texto', padrao: '', grupo: 'IA', descricao: 'Criatividade das respostas, de 0 a 1 (vazio usa 0.3)' },
    LLM_DAILY_BUDGET_USD: { tipo: 'texto', padrao: '', grupo: 'IA', descricao: 'Limite de gasto diario com IA em dolares (vazio usa 10.00)' },
    EMBEDDING_PROVIDER: { tipo: 'texto', padrao: '', grupo: 'IA', descricao: 'Provedor dos vetores de busca (vazio usa openai)' },
    EMBEDDING_MODEL: { tipo: 'texto', padrao: '', grupo: 'IA', descricao: 'Modelo dos vetores de busca (vazio usa text-embedding-3-small)' },
    EMBEDDING_API_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'IA', descricao: 'Chave dos vetores de busca (vazio usa LLM_API_KEY)' },
    RAG_TOP_K: { tipo: 'texto', padrao: '', grupo: 'IA', descricao: 'Quantos trechos a busca devolve (vazio usa 4)' },
    RAG_MIN_SIMILARITY: { tipo: 'texto', padrao: '', grupo: 'IA', descricao: 'Similaridade minima para usar um trecho (vazio usa 0.65)' },
    MCP_SERVICE_TOKEN: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'IA', descricao: 'Token de servico que protege o servidor MCP' },

    // ---- Servidor, banco, WhatsApp e servicos da raiz (server.js, db/*, crypto.js, *Service.js) ----
    WHATSAPP_PROVIDER: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Provedor de envio: mock, meta, uazapi, zapi ou twilio (vazio usa mock)' },
    WHATSAPP_INSTANCE: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Instancia do provedor de envio' },
    WHATSAPP_BASE_URL: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Endereco da API do provedor (vazio usa https://api.uazapi.com)' },
    WHATSAPP_FROM: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Numero de origem das mensagens' },
    TWILIO_ACCOUNT_SID: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Conta da Twilio' },
    TWILIO_AUTH_TOKEN: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'WhatsApp', descricao: 'Token da Twilio' },
    TWILIO_WHATSAPP_FROM: { tipo: 'texto', padrao: '', grupo: 'WhatsApp', descricao: 'Numero de origem na Twilio (vazio usa WHATSAPP_FROM)' },
    ASAAS_AMBIENTE: { tipo: 'texto', padrao: '', grupo: 'Cobranca', descricao: 'Ambiente do Asaas: sandbox ou production (vazio usa sandbox)' },
    TRUST_PROXY: { tipo: 'texto', padrao: '', grupo: 'Servidor', descricao: 'Numero de saltos de proxy ou lista de enderecos confiaveis (vazio usa 1)' },
    FRONTEND_DIR: { tipo: 'texto', padrao: '', grupo: 'Servidor', descricao: 'Pasta das telas servidas em /crm (vazio usa public)' },
    CRM_FRONTEND_URL: { tipo: 'texto', padrao: '', grupo: 'Servidor', descricao: 'Origens aceitas pelo CORS, separadas por virgula (vazio usa localhost:8080)' },
    PORT: { tipo: 'texto', padrao: '', grupo: 'Servidor', descricao: 'Porta do servidor (vazio usa 3000)' },
    CRON_SCHEDULE: { tipo: 'texto', padrao: '', grupo: 'Servidor', descricao: 'Horario das rotinas diarias no formato cron (vazio usa 0 3 * * *)' },
    DB_DRIVER: { tipo: 'texto', padrao: '', grupo: 'Banco', descricao: 'Banco de dados: postgres ou sqlite. Produção só aceita postgres; vazio usa postgres (sqlite só desenvolvimento e testes, e só quando escolhido de propósito)' },
    DB_ENCRYPTION_KEY: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Banco', descricao: 'Chave que cifra os dados sensiveis no banco (32 bytes ou mais)' },
    DATABASE_URL: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Banco', descricao: 'Endereco de conexao do Postgres' },
    PGHOST: { tipo: 'texto', padrao: '', grupo: 'Banco', descricao: 'Servidor do Postgres (usado se DATABASE_URL estiver vazio)' },
    PGUSER: { tipo: 'texto', padrao: '', grupo: 'Banco', descricao: 'Usuario do Postgres' },
    PGPASSWORD: { tipo: 'texto', padrao: '', sensivel: true, grupo: 'Banco', descricao: 'Senha do Postgres' },
    PGPORT: { tipo: 'texto', padrao: '', grupo: 'Banco', descricao: 'Porta do Postgres (vazio usa 5432)' },
    PGDATABASE: { tipo: 'texto', padrao: '', grupo: 'Banco', descricao: 'Nome do banco no Postgres' },
    PGSSLMODE: { tipo: 'texto', padrao: '', grupo: 'Banco', descricao: 'Escreva disable para desligar o SSL na conexao com o Postgres' },
    PG_POOL_MAX: { tipo: 'texto', padrao: '', grupo: 'Banco', descricao: 'Maximo de conexoes abertas com o Postgres (vazio usa 10)' },
    DB_TIMESTAMP_UTC: { tipo: 'texto', padrao: '', grupo: 'Banco', descricao: 'Escreva false para voltar a ler as horas do banco no fuso local' },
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

/** `Number(v) > 0 ? Number(v) : padrao`: como `positivo`, mas sem exigir número finito (Infinity vale). */
function acimaDeZero(nome, env = process.env) {
    const d = declarada(nome, 'acimaDeZero');
    return Number(env[nome]) > 0 ? Number(env[nome]) : d.padrao;
}

/** Número finito maior ou igual a zero, senão o padrão (o '' vira 0, como sempre foi). */
function naoNegativo(nome, env = process.env) {
    const d = declarada(nome, 'naoNegativo');
    const n = Number(env[nome]);
    return Number.isFinite(n) && n >= 0 ? n : d.padrao;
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

/**
 * Grava no ambiente (so variavel declarada). E o unico jeito de a tela de Configuracoes mudar um valor
 * em tempo de execucao: os leitores acima leem na hora, entao a mudanca vale sem reiniciar.
 */
function definir(nome, valor, env = process.env) {
    declarada(nome);
    env[nome] = valor;
}

/** Tira a variavel do ambiente (volta ao que o leitor usa quando ela nao existe). */
function remover(nome, env = process.env) {
    declarada(nome);
    delete env[nome];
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
        } else if (d.tipo === 'acimaDeZero') {
            if (!vazio && !(Number(v) > 0)) {
                avisos.push({ nome, problema: `${mostrado} precisa ser um número maior que zero: vale o padrão ${d.padrao}` });
            }
        } else if (d.tipo === 'naoNegativo') {
            if (vazio) {
                avisos.push({ nome, problema: `está vazia: vale 0, não o padrão ${d.padrao} (apague a linha para voltar ao padrão)` });
            } else if (!(Number.isFinite(Number(v)) && Number(v) >= 0)) {
                avisos.push({ nome, problema: `${mostrado} precisa ser um número maior ou igual a zero: vale o padrão ${d.padrao}` });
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

module.exports = { bruto, texto, numero, positivo, inteiro, naoZero, numeroOuNaN, acimaDeZero, naoNegativo, emProducao, padrao, definir, remover, validar, CATALOGO, TIPOS };
