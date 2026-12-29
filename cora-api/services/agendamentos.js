/**
 * Rotinas agendadas do ERP (node-cron), registradas por services/rotinas.js — registro, trava,
 * recuperação das diárias perdidas e alerta quando falham. Antes ficavam no meio do server.js (Onda 3).
 * A rotina principal das 3h (bancos, recorrências, régua, garantias) continua no server.js porque usa
 * objetos de lá (manager, reminders, getGateway).
 */
const Rotinas = require('./rotinas');
const Auditoria = require('./auditoria');
const Config = require('../config');

function registrar(cron) {
    // Onda 0: todas as rotinas passam por services/rotinas.js (registro em rotinas_execucoes,
    // trava contra execução dupla, recuperação das diárias perdidas e alerta por e-mail se falharem).
    const TZ = { timezone: 'America/Sao_Paulo' };
    const temAlgo = (r) => !!(r && Object.values(r).some(v => (typeof v === 'number' && v > 0) || (Array.isArray(v) && v.length)));
    const quieta = (r) => !temAlgo(r); // não loga quando não houve nada a fazer

    // RH Fase 4: alertas de vencimento de certificações (30/7/0 dias), todo dia às 07:00 (Brasília)
    if (Config.texto('RH_ALERTAS_CRON_ENABLED') !== 'false') {
        Rotinas.agendar(cron, '0 7 * * *', 'rh.alertas_certificacoes',
            (db) => require('./rh/alertasCertificacoes').rodarAlertas({ dbAll: db.dbAll, dbGet: db.dbGet, dbRun: db.dbRun }),
            { ...TZ, diaria: true });
    }

    // RH Fase 3b: entrega dos eventos para o n8n (só com N8N_WEBHOOK_URL e RH_EVENTS_SECRET)
    Rotinas.agendar(cron, '* * * * *', 'rh.eventos_n8n', (db) => require('./rh/eventos').entregar(db), { silenciosa: quieta, travaMin: 5 });

    // RH Fase 3b: rede de segurança — confere na Autentique os contratos enviados (webhook perdido)
    Rotinas.agendar(cron, '17 * * * *', 'rh.verificar_contratos', (db) => require('./rh/contratos').verificarEnviados(db), { silenciosa: quieta });

    // LGPD: relatório semanal de retenção (só conta, não apaga) — segunda 07:50
    Rotinas.agendar(cron, '50 7 * * 1', 'lgpd.retencao_relatorio', (db) => require('./retencaoLgpd').relatorio(db), TZ);

    // IA-3: resumo financeiro da semana (segunda 07:40) — vai para FINANCEIRO_RESUMO_EMAIL
    Rotinas.agendar(cron, '40 7 * * 1', 'ia.resumo_financeiro', (db) => require('./ia/financeiro').rotinaSemanal(db), TZ);

    // App do técnico: apaga os pontos brutos da rota após 90 dias (o resumo — dia, km, duração — fica)
    Rotinas.agendar(cron, '30 3 * * *', 'campo.limpar_pontos_rota', (db) => require('./campo/AppTecnicoService').limparPontosAntigos(db), { ...TZ, diaria: true, silenciosa: quieta });

    // Contratos fase 3: rede de segurança do webhook (contratos de clientes em assinatura)
    Rotinas.agendar(cron, '47 * * * *', 'contratos.verificar_assinatura', (db) => require('./contratos/assinatura').verificarEmAssinatura(db), { silenciosa: quieta });
    // Contratos fase 3: enviado/em assinatura há mais de 10 dias volta para "Pronto para envio"
    Rotinas.agendar(cron, '10 6 * * *', 'contratos.expirar_envios', (db) => require('./contratos/assinatura').expirarVencidos(db), { ...TZ, diaria: true });

    // Assinatura própria: lembretes nos dias 3, 6 e 9 do prazo (contratos e documentos internos)
    Rotinas.agendar(cron, '10 9 * * *', 'assinaturas.lembretes', async (db) => {
        const c = await require('./contratos/assinatura').lembrarAssinaturas(db);
        const d = await require('./assinaturas').lembrarPendentes(db);
        return { contratos: c, documentos: d };
    }, { ...TZ, diaria: true });

    // Contratos fase 4: aplica alterações na data, renova os automáticos, cria reajustes (IPCA), expira termos e avisa vencimentos
    Rotinas.agendar(cron, '20 6 * * *', 'contratos.rotina_diaria', (db) => require('./contratos/alteracoes').rotinaDiaria(db), { ...TZ, diaria: true });

    // Fase 5b: visitas preventivas (agenda, chamado 7 dias antes, realizadas), SLA a cada 15 min, avisos ao CRM a cada 10 min
    Rotinas.agendar(cron, '35 6 * * *', 'contratos.visitas', (db) => require('./contratos/visitas').rotinaDiaria(db), { ...TZ, diaria: true });
    // Painel comercial: espelho do funil do CRM e histórico de etapas (só leitura no CRM)
    Rotinas.agendar(cron, '17 * * * *', 'crm.espelho_funil', (db) => require('./comercial/espelhoFunil').sincronizar(db), { silenciosa: quieta, travaMin: 30 });
    // Comercial integrado, fase E: conclui os passos da implantação quando o fato aparece no ERP
    Rotinas.agendar(cron, '23 * * * *', 'contratos.implantacao', (db) => require('./contratos/onboarding').rotina(db), { silenciosa: quieta, travaMin: 20 });
    Rotinas.agendar(cron, '*/15 * * * *', 'chamados.sla', (db) => require('./chamados/sla').rotina(db), { silenciosa: quieta, travaMin: 10 });
    // Falta de peça: avisa na véspera da data prevista de retorno e, no dia, devolve o chamado para "Em andamento" (07:05 Brasília)
    Rotinas.agendar(cron, '5 7 * * *', 'chamados.avisos_peca', (db) => require('./chamados/avisosPeca').rotina(db), { ...TZ, diaria: true });
    // Reagendamento da visita: pedido sem resposta vence em 48 h (ou 1 h antes da visita) e quem pediu e avisado.
    Rotinas.agendar(cron, '*/15 * * * *', 'chamados.reagendamento_expira', (db) => require('./chamados/reagendamento').expirar(db), { silenciosa: quieta, travaMin: 10 });
    Rotinas.agendar(cron, '*/15 * * * *', 'chamados.nps_convites', (db) => require('./chamados/nps').convidarEncerrados(db), { silenciosa: quieta, travaMin: 10 });
    Rotinas.agendar(cron, '* * * * *', 'mensagens.whatsapp', (db) => require('./mensagens').entregarWhatsapp(db), { silenciosa: quieta, travaMin: 5 });
    Rotinas.agendar(cron, '5 17 * * *', 'agenda.lembretes', (db) => require('./agenda').lembretes(db), { ...TZ, diaria: true });
    Rotinas.agendar(cron, '*/15 * * * *', 'financeiro.nfse', (db) => require('./financeiro/nfse').emitirPendentes(db), { silenciosa: quieta, travaMin: 14 });
    Rotinas.agendar(cron, '*/10 * * * *', 'financeiro.sincronizar_cobrancas', (db) => require('./financeiro/recebiveis').sincronizarPendentes(db), { silenciosa: quieta, travaMin: 10 });
    Rotinas.agendar(cron, '*/10 * * * *', 'crm.avisos', (db) => require('./crm/avisarCrm').enviarPendentes(db), { silenciosa: quieta, travaMin: 10 });
    // Pergunte ao ERP: procura problemas (sem IA) de hora em hora; críticos novos vão para ALERTAS_EMAIL
    Rotinas.agendar(cron, '10 8 1 * *', 'erp.problemas_relatorio', (db) => require('./problemas').rotinaRelatorio(db), { ...TZ });
    Rotinas.agendar(cron, '23 * * * *', 'erp.problemas', (db) => require('./problemas').rotina(db), { silenciosa: quieta, travaMin: 30 });
    // Comercial integrado (Fase 1): resumo financeiro diário com saldo do banco e caixa projetado (07:30);
    // etiqueta "inadimplente" no contato do CRM, marcando e desmarcando de hora em hora
    Rotinas.agendar(cron, '30 7 * * *', 'financeiro.resumo_diario', (db) => require('./financeiro/caixa').resumoDiario(db), { ...TZ, diaria: true });
    // Comercial integrado (Fase 2): transcrição e ata das reuniões (a cada 2 min) e prazo de guarda do áudio e da transcrição (04:40)
    Rotinas.agendar(cron, '*/2 * * * *', 'reunioes.processar', (db) => require('./reunioes').rotina(db), { silenciosa: quieta, travaMin: 60 });
    Rotinas.agendar(cron, '40 4 * * *', 'reunioes.retencao', (db) => require('./reunioes').retencao(db), { ...TZ, diaria: true });
    Rotinas.agendar(cron, '37 * * * *', 'crm.inadimplentes', (db) => require('./crm/inadimplentesCrm').sincronizar(db), { silenciosa: quieta, travaMin: 30 });

    // RH Fase 3b: contratos enviados há mais de 10 dias sem assinatura → expirado (contratação desfeita)
    if (Config.texto('RH_CONTRATOS_CRON_ENABLED') !== 'false') {
        Rotinas.agendar(cron, '0 6 * * *', 'rh.expirar_contratos', (db) => require('./rh/contratos').expirarVencidos(db), { ...TZ, diaria: true });
    }

    // RH Fase 5: retenção LGPD dos candidatos (anonimiza quem passou do prazo), todo dia às 03:30 (Brasília)
    if (Config.texto('RH_RETENCAO_CRON_ENABLED') !== 'false') {
        Rotinas.agendar(cron, '30 3 * * *', 'rh.retencao_lgpd', (db) => {
            const { dbAll, dbGet, dbRun } = db;
            const auditar = (acao, entidade, id, det) => Auditoria.registrar(db, { usuarioId: 'sistema', usuarioNome: 'Rotina de retenção', acao, entidade, entidadeId: id, detalhes: det || {} });
            return require('./rh/retencao').rodarRetencao({ dbAll, dbGet, dbRun }, { auditar });
        }, { ...TZ, diaria: true });
    }

    // Onda 0: validade do certificado HTTPS (07:05) e limpeza do histórico de rotinas (04:15)
    Rotinas.agendar(cron, '5 7 * * *', 'infra.certificado_https', () => require('./certificado').verificar(), { ...TZ, diaria: true });
    Rotinas.agendar(cron, '15 4 * * *', 'infra.limpar_historico_rotinas', (db) => Rotinas.limparAntigas(db), { ...TZ, diaria: true });


    return Rotinas;
}

module.exports = { registrar };
