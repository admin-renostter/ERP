/**
 * Retenção LGPD — matriz de prazos dos registros técnicos (modo RELATÓRIO).
 *
 * Nesta versão a rotina SÓ CONTA quantos registros já passaram do prazo proposto.
 * Ela não apaga nada: os prazos abaixo são propostas e dependem de revisão jurídica
 * (ver docs/LGPD-RETENCAO-E-TITULARES.md). Para virar exclusão automática, o prazo de
 * cada linha precisa ser confirmado e a exclusão implementada e testada à parte.
 *
 * Já tratados por rotinas próprias (fora desta matriz): candidatos (rh/retencao.js),
 * áudio e transcrição de reuniões (REUNIOES_AUDIO_MAX_DIAS / REUNIOES_TRANSCRICAO_DIAS).
 */

// tabela, coluna de data, prazo proposto em dias, para que serve o registro
const MATRIZ = [
    { nome: 'logs_auditoria', tabela: 'logs_auditoria', coluna: 'created_at', dias: 365, finalidade: 'Quem fez o quê no sistema (segurança e prestação de contas)' },
    { nome: 'security_events', tabela: 'security_events', coluna: 'timestamp', dias: 365, finalidade: 'Logins, bloqueios e eventos de segurança (inclui IP e e-mail)' },
    { nome: 'logs_integracao_cora', tabela: 'logs_integracao_cora', coluna: 'created_at', dias: 180, finalidade: 'Chamadas à integração bancária (diagnóstico)' },
    { nome: 'webhooks_recebidos', tabela: 'webhooks_recebidos', coluna: 'received_at', dias: 90, finalidade: 'Avisos recebidos de Asaas, Autentique e outros (diagnóstico)' },
    { nome: 'logs_notificacoes', tabela: 'logs_notificacoes', coluna: 'created_at', dias: 180, finalidade: 'Histórico de e-mails e mensagens enviados pelo sistema' },
];

function prazoEmDias(item, env = process.env) {
    const chave = `RETENCAO_${item.nome.toUpperCase()}_DIAS`;
    const n = Number(env[chave]);
    return Number.isFinite(n) && n > 0 ? n : item.dias;
}

/** Conta, por tabela, quantos registros passaram do prazo proposto. Nunca altera dados. */
async function relatorio(db, { agora = new Date(), env = process.env } = {}) {
    const itens = [];
    for (const item of MATRIZ) {
        const dias = prazoEmDias(item, env);
        const corte = new Date(agora.getTime() - dias * 86400000).toISOString();
        try {
            const tot = await db.dbGet(`SELECT COUNT(*) AS n FROM ${item.tabela}`);
            const velhos = await db.dbGet(`SELECT COUNT(*) AS n FROM ${item.tabela} WHERE ${item.coluna} < ?`, [corte]);
            itens.push({ tabela: item.tabela, prazo_dias: dias, total: Number(tot && tot.n) || 0, alem_do_prazo: Number(velhos && velhos.n) || 0, finalidade: item.finalidade });
        } catch (e) {
            itens.push({ tabela: item.tabela, prazo_dias: dias, erro: String(e.message || e).slice(0, 120), finalidade: item.finalidade });
        }
    }
    return {
        modo: 'relatorio',
        apagou: 0,
        gerado_em: agora.toISOString(),
        alem_do_prazo_total: itens.reduce((s, i) => s + (i.alem_do_prazo || 0), 0),
        itens,
    };
}

module.exports = { MATRIZ, prazoEmDias, relatorio };
