/**
 * Avisos por e-mail do fluxo de contrato (Fase 3b). Quem decide QUANDO é o n8n (esperas e lembretes);
 * o ERP decide PARA QUEM e O QUÊ, e envia pelo SMTP dele — o n8n não guarda credencial de e-mail.
 */
const { enviarEmail } = require('../Mailer');
const { moldura, esc, primeiroNome } = require('./emails');
const { destinatariosBase } = require('./alertasCertificacoes');
const { isoData } = require('./certificacoes');
const { RhError } = require('./errors');

const QUANDO = {
    revisar_rh: ['aguardando_aprovacao'],
    assinatura_pendente: ['enviado'], lembrete: ['enviado'], lembrete_rh: ['enviado'],
    boas_vindas: ['assinado'], aviso_gestor: ['assinado'], checklist_rh: ['assinado'],
    contratacao_desfeita: ['recusado', 'expirado'],
};
const TIPOS = Object.keys(QUANDO);
const dataBr = (d) => { const s = isoData(d); return s ? s.split('-').reverse().join('/') : 'a definir'; };
const botao = (url, rotulo) => `<p style="margin:18px 0"><a href="${esc(url)}" style="background:#1F6FEB;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600">${esc(rotulo)}</a></p>`;
const p = (t) => `<p style="margin:0 0 14px">${t}</p>`;

function montar(tipo, { contrato, col, gestor, painelUrl, diasDesdeEnvio }) {
    const nome = esc(primeiroNome(col.nome));
    const link = contrato.autentique_link;
    switch (tipo) {
    case 'assinatura_pendente':
    case 'lembrete': {
        const lembrete = tipo === 'lembrete';
        const subject = lembrete ? 'Lembrete: seu contrato com a Renostter aguarda assinatura' : 'Seu contrato com a Renostter está pronto para assinar';
        const corpo = p(`Olá, <strong>${nome}</strong>.`)
            + p(lembrete ? 'Seu contrato ainda não foi assinado. O prazo é de 10 dias a partir do envio; depois disso a contratação precisa ser refeita.'
                : `Seu contrato (${esc(col.cargo || 'colaborador')}) está pronto. A assinatura é digital, pela Autentique, e leva poucos minutos.`)
            + (link ? botao(link, 'Assinar contrato') : p('Você recebeu o link de assinatura num e-mail da Autentique.'))
            + `<p style="margin:0;font-size:13px;color:#8B949E">Dúvidas sobre o contrato? Responda ao RH antes de assinar.</p>`;
        return [{ to: [col.email], subject, html: moldura(corpo), text: `Olá, ${primeiroNome(col.nome)}. ${subject}. ${link || ''}` }];
    }
    case 'revisar_rh': {
        const subject = `Contrato de ${col.nome} pronto para revisão`;
        const corpo = p(`O contrato de <strong>${esc(col.nome)}</strong> (${esc(col.cargo || '')}) foi gerado.`)
            + p('Revise o PDF na ficha e clique em <strong>Aprovar e enviar</strong> para mandar para assinatura.') + botao(painelUrl, 'Revisar contrato');
        return [{ to: null, rh: true, subject, html: moldura(corpo), text: `${subject}. ${painelUrl}` }];
    }
    case 'contratacao_desfeita': {
        const motivo = contrato.situacao === 'recusado' ? 'recusou o contrato' : 'não assinou o contrato em 10 dias';
        const subject = `Contratação desfeita: ${col.nome}`;
        const corpo = p(`<strong>${esc(col.nome)}</strong> ${motivo}. A candidatura voltou para <strong>Proposta</strong> no quadro da vaga.`)
            + p('Fale com a pessoa ou siga com outro candidato.');
        return [{ to: null, rh: true, subject, html: moldura(corpo), text: `${subject} — ${motivo}.` }];
    }
    case 'lembrete_rh': {
        const subject = `Contrato sem assinatura: ${col.nome} (${diasDesdeEnvio} dias)`;
        const corpo = p(`O contrato de <strong>${esc(col.nome)}</strong> (${esc(col.cargo || '')}) foi enviado há ${diasDesdeEnvio} dias e ainda não foi assinado.`)
            + p('Com 10 dias sem assinatura a contratação é desfeita automaticamente. Vale ligar para a pessoa.') + botao(painelUrl, 'Abrir ficha');
        return [{ to: null, rh: true, subject, html: moldura(corpo), text: `${subject}. ${painelUrl}` }];
    }
    case 'boas_vindas': {
        const subject = 'Bem-vindo(a) à Renostter!';
        const corpo = p(`Olá, <strong>${nome}</strong>.`) + p(`Contrato assinado — que bom ter você com a gente! Sua admissão está prevista para <strong>${dataBr(col.admissao)}</strong>.`)
            + p('O RH vai entrar em contato com os próximos passos (exame admissional, documentos e uniforme). Se você vai usar o ERP, o convite de acesso chega num e-mail separado.');
        return [{ to: [col.email], subject, html: moldura(corpo), text: `Olá, ${primeiroNome(col.nome)}. Contrato assinado. Admissão: ${dataBr(col.admissao)}.` }];
    }
    case 'aviso_gestor': {
        if (!gestor || !gestor.email) return [];
        const subject = `Novo integrante na equipe: ${col.nome}`;
        const corpo = p(`Olá, <strong>${esc(primeiroNome(gestor.nome))}</strong>.`)
            + p(`<strong>${esc(col.nome)}</strong> assinou o contrato como ${esc(col.cargo || 'colaborador')} e começa em <strong>${dataBr(col.admissao)}</strong>.`)
            + p('Combine com o RH a integração, as ferramentas e os EPIs do primeiro dia.') + botao(painelUrl, 'Ver ficha');
        return [{ to: [gestor.email], subject, html: moldura(corpo), text: `${subject}. Início: ${dataBr(col.admissao)}.` }];
    }
    case 'checklist_rh': {
        const subject = `Admissão de ${col.nome}: checklist`;
        const itens = ['Exame admissional (ASO) agendado e enviado na ficha', 'Documentos pessoais na ficha (identidade, comprovante)',
            col.tipo_contrato === 'CLT' ? 'Registro no eSocial e carteira de trabalho digital' : 'Dados para emissão de notas (PJ)',
            'Certificações exigidas pela função (NR-10, NR-35…) cadastradas', 'EPIs e uniforme entregues', 'Acesso ao ERP conferido'];
        const corpo = p(`Contrato de <strong>${esc(col.nome)}</strong> assinado. Admissão: <strong>${dataBr(col.admissao)}</strong>.`)
            + `<ul style="margin:0 0 14px;padding-left:20px">${itens.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` + botao(painelUrl, 'Abrir ficha');
        return [{ to: null, rh: true, subject, html: moldura(corpo), text: `${subject}\n- ${itens.join('\n- ')}\n${painelUrl}` }];
    }
    default: return [];
    }
}

/** Envia o aviso `tipo` do contrato. Devolve { enviados, ignorado? }. */
async function enviarAviso(db, { contrato, tipo, enviar = enviarEmail, agora = new Date() }) {
    if (!TIPOS.includes(tipo)) throw new RhError('RH_AVISO_INVALIDO', 400, `Aviso desconhecido: ${tipo}.`);
    if (!QUANDO[tipo].includes(contrato.situacao)) return { enviados: 0, ignorado: true, situacao: contrato.situacao };
    // reenvio cria outro fluxo de lembretes no n8n: no máximo um lembrete por dia, e nunca antes de 1 dia do envio
    if (tipo === 'lembrete' || tipo === 'lembrete_rh') {
        const recente = (d) => d && (agora - new Date(d)) < 20 * 3600000;
        if (recente(contrato.enviado_em) || (tipo === 'lembrete' && recente(contrato.ultimo_lembrete_em))) {
            return { enviados: 0, ignorado: true, situacao: contrato.situacao, motivo: 'lembrete recente' };
        }
    }
    let col = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [contrato.colaborador_id]);
    // recusa sem documentos apaga a ficha: o aviso ao RH usa o nome do candidato
    if (!col && tipo === 'contratacao_desfeita' && contrato.candidatura_id) {
        col = await db.dbGet(`SELECT cd.nome, cd.email, NULL AS gestor_id, ? AS id FROM rh_candidaturas ca JOIN rh_candidatos cd ON cd.id = ca.candidato_id WHERE ca.id = ?`,
            [contrato.colaborador_id, contrato.candidatura_id]);
    }
    if (!col) return { enviados: 0, ignorado: true, situacao: contrato.situacao };
    const gestor = col.gestor_id ? await db.dbGet(`SELECT COALESCE(name, nome) AS nome, email FROM usuarios WHERE id = ?`, [col.gestor_id]) : null;
    const painelUrl = `${process.env.ERP_PUBLIC_URL || 'https://erp.renostter.com'}/admin/rh-colaborador.html?id=${encodeURIComponent(col.id)}`;
    const enviadoEm = contrato.enviado_em ? new Date(contrato.enviado_em) : agora;
    const diasDesdeEnvio = Math.max(0, Math.floor((agora - enviadoEm) / 86400000));
    let rh = null;
    let enviados = 0;
    for (const m of montar(tipo, { contrato, col, gestor, painelUrl, diasDesdeEnvio })) {
        let para = m.to;
        if (m.rh) para = rh || (rh = await destinatariosBase(db, contrato.tenant_id));
        for (const to of (para || []).filter(Boolean)) {
            try { await enviar({ to, subject: m.subject, html: m.html, text: m.text }); enviados++; }
            catch (e) { console.warn('[rh] aviso de contrato não saiu:', tipo, e.message); }
        }
    }
    if (tipo === 'lembrete') await db.dbRun(`UPDATE rh_contratos SET ultimo_lembrete_em = CURRENT_TIMESTAMP WHERE id = ?`, [contrato.id]);
    return { enviados };
}

module.exports = { TIPOS, QUANDO, montar, enviarAviso };
