'use strict';
/**
 * Quem escuta cada evento interno (Fase 2). Um ouvinte por dominio interessado, cada um com um id estavel
 * (aparece na auditoria quando falha). O barramento esta em services/eventos.js; quem publica nao conhece ninguem daqui.
 *
 *   chamado.resolvido    -> contratos.visita_realizada: fecha a visita do chamado e gera o relatorio PMOC na hora
 *                           (a varredura diaria de visitas continua como rede de seguranca para o que for gravado fora do servidor)
 *
 *   contrato.assinado    -> financeiro.previsao_caixa, contratos.cobranca, contratos.visitas_agenda, crm.negocio_fechou,
 *                           contratos.onboarding. Nessa ordem, a mesma de antes: a implantacao enxerga a cobranca e a agenda ja criadas.
 *                           Publicado quando o contrato vira Ativo: assinatura digital (Autentique), assinatura propria no ERP e
 *                           ativacao em papel. Um ouvinte que falha e auditado e nao impede os seguintes.
 *
 *   pagamento.confirmado -> contratos.pagamento_recebido: anota o pagamento no historico do contrato
 *
 *   reuniao.ata_aprovada -> reunioes.tarefas_crm, reunioes.rascunho_email. Nessa ordem, a mesma de antes. Publicado quando a ata e
 *                           aprovada. Se o CRM estiver fora, a reuniao continua "aprovada" e a rotina de 2 em 2 minutos tenta de novo:
 *                           a propria tabela e a fila, entao este fato nao precisa de tabela de eventos pendentes.
 *
 * Os modulos dos dominios sao carregados na hora de usar (require dentro da funcao): este arquivo fica leve e nao cria
 * dependencia circular com quem publica.
 */
const Eventos = require('./eventos');
const Visitas = require('./contratos/visitas');

const usuarioDe = (fato) => fato.usuario || {};

const OUVINTES = [
    {
        evento: 'chamado.resolvido',
        id: 'contratos.visita_realizada',
        fn: (fato, { db }) => Visitas.aoChamadoResolvido(db, fato),
    },
    {
        evento: 'contrato.assinado',
        id: 'financeiro.previsao_caixa',
        fn: async (fato, { db }) => {
            const painel = await require('./contratos/esteira').painel(db, fato.tenantId, fato.contratoId);
            await require('./contratos/previsaoCaixa').registrar(painel, fato.tenantId);
        },
    },
    {
        // fase 5a: liga a cobranca automatica (Asaas/Cora) no padrao da empresa
        evento: 'contrato.assinado',
        id: 'contratos.cobranca',
        fn: (fato, { db }) => require('./contratos/cobranca').aoAtivarContrato(db, fato.tenantId, fato.contratoId, usuarioDe(fato)),
    },
    {
        // fase 5b: agenda das visitas preventivas/PMOC
        evento: 'contrato.assinado',
        id: 'contratos.visitas_agenda',
        fn: (fato, { db }) => Visitas.aoAtivarContrato(db, fato.tenantId, fato.contratoId, usuarioDe(fato)),
    },
    {
        // fase 5b: o negocio do CRM fica em "Fechou" (so contrato que nasceu de um negocio do CRM; a fila reenvia se o CRM estiver fora)
        evento: 'contrato.assinado',
        id: 'crm.negocio_fechou',
        fn: async (fato, { db }) => {
            const contrato = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [fato.contratoId]);
            if (contrato) await require('./crm/avisarCrm').enfileirar(db, { contrato, evento: 'assinado' });
        },
    },
    {
        // comercial integrado, fase E: passos da implantacao (boas-vindas, portal, cobranca, equipamentos, vistoria, PMOC, 1a visita)
        evento: 'contrato.assinado',
        id: 'contratos.onboarding',
        fn: (fato, { db }) => require('./contratos/onboarding').aoAtivarContrato(db, fato.tenantId, fato.contratoId, usuarioDe(fato)),
    },
    {
        evento: 'pagamento.confirmado',
        id: 'contratos.pagamento_recebido',
        fn: async (fato, { db }) => {
            if (!fato.contratoId) return;
            const c = await db.dbGet('SELECT tenant_id FROM contratos WHERE id = ?', [fato.contratoId]);
            if (!c) return;
            const valor = Number(fato.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            await require('./contratos/esteira').registrarEvento(db, c.tenant_id || 'tnt_default', fato.contratoId, 'pagamento_recebido', {
                usuario: { nome: fato.gateway || 'Gateway' },
                nota: `Cobrança de ${valor} (venc. ${fato.vencimento}) paga${fato.forma ? ` por ${fato.forma}` : ''}.`,
            });
        },
    },
    {
        // uma tarefa por acao da Renostter, proposta em rascunho no negocio e resumo no negocio. CRM fora do ar: a reuniao fica 'aprovada' e a rotina refaz
        evento: 'reuniao.ata_aprovada',
        id: 'reunioes.tarefas_crm',
        fn: (fato, { db }) => require('./reunioes').enviarTarefas(db, { tenant: fato.tenantId, id: fato.reuniaoId, agora: new Date(fato.em) }),
    },
    {
        // fase 3: rascunho do e-mail de resumo ao cliente (nada sai sem voce clicar em Enviar)
        evento: 'reuniao.ata_aprovada',
        id: 'reunioes.rascunho_email',
        fn: (fato, { db }) => require('./reunioes').prepararRascunhoDaAprovacao(db, { tenant: fato.tenantId, id: fato.reuniaoId, agora: new Date(fato.em) }),
    },
];

/** Registra os ouvintes que ainda nao estao no barramento. Pode ser chamada mais de uma vez. Devolve quantos registrou. */
function registrarOuvintes() {
    let novos = 0;
    for (const o of OUVINTES) {
        if (Eventos.ouvintesDe(o.evento).includes(o.id)) continue;
        Eventos.ouvir(o.evento, o.fn, { id: o.id });
        novos++;
    }
    return novos;
}

module.exports = { registrarOuvintes, OUVINTES };
