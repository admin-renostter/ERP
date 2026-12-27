/**
 * Avisos por e-mail do fluxo de contrato (Fase 3b). Quem decide QUANDO é o n8n (esperas e lembretes);
 * o ERP decide PARA QUEM e O QUÊ, e envia pelo SMTP dele — o n8n não guarda credencial de e-mail.
 */
const Config = require('../../config');
const { enviarEmail } = require('../Mailer');
const { moldura, esc, primeiroNome } = require('./emails');
const { destinatariosBase } = require('./alertasCertificacoes');
const { isoData, hojeBrasil } = require('./certificacoes');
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

/** A data de admissão pode já ter passado quando a pessoa assina (ficha antiga ou assinatura atrasada). */
function quandoAdmissao(admissao, hoje = hojeBrasil()) {
    const iso = isoData(admissao);
    if (!iso) return { quando: 'indefinida', data: 'a definir' };
    const data = dataBr(iso);
    if (iso > hoje) return { quando: 'futura', data };
    return { quando: iso === hoje ? 'hoje' : 'passada', data };
}

/** Item do checklist que depende do tipo de contrato. */
const ITEM_POR_TIPO = {
    CLT: 'Registro no eSocial e carteira de trabalho digital',
    PJ: 'Dados da empresa (CNPJ) para emissão das notas fiscais',
    Freelancer: 'Dados para pagamento do serviço (recibo ou nota fiscal)',
    Estagio: 'Termo de compromisso assinado pela instituição de ensino e seguro contra acidentes pessoais contratado',
};

function montar(tipo, { contrato, col, gestor, painelUrl, diasDesdeEnvio, hoje }) {
    const nome = esc(primeiroNome(col.nome));
    const adm = quandoAdmissao(col.admissao, hoje);
    const admB = `<strong>${adm.data}</strong>`;
    // termo aditivo (Fase 3c): mesmo fluxo de assinatura, sem admissão — textos próprios
    const link = contrato.autentique_link;
    if (contrato.tipo === 'aditivo') return montarAditivo(tipo, { contrato, col, nome, link, painelUrl, diasDesdeEnvio });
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
        const frase = { futura: `Sua admissão está prevista para ${admB}.`, hoje: `Sua admissão é hoje, ${admB}.`,
            passada: `Sua admissão está registrada em ${admB}.`, indefinida: 'A data de início será combinada com o RH.' }[adm.quando];
        const corpo = p(`Olá, <strong>${nome}</strong>.`) + p(`Contrato assinado — que bom ter você com a gente! ${frase}`)
            + p('O RH vai entrar em contato com os próximos passos (exame admissional, documentos e uniforme). Se você vai usar o ERP, o convite de acesso chega num e-mail separado.');
        return [{ to: [col.email], subject, html: moldura(corpo), text: `Olá, ${primeiroNome(col.nome)}. Contrato assinado. Admissão: ${adm.data}.` }];
    }
    case 'aviso_gestor': {
        if (!gestor || !gestor.email) return [];
        const subject = `Novo integrante na equipe: ${col.nome}`;
        const corpo = p(`Olá, <strong>${esc(primeiroNome(gestor.nome))}</strong>.`)
            + p(`<strong>${esc(col.nome)}</strong> assinou o contrato como ${esc(col.cargo || 'colaborador')} ${{ futura: `e começa em ${admB}`, hoje: `e começa hoje, ${admB}`,
                passada: `com admissão registrada em ${admB}`, indefinida: '— a data de início ainda será definida pelo RH' }[adm.quando]}.`)
            + p('Combine com o RH a integração, as ferramentas e os EPIs do primeiro dia.') + botao(painelUrl, 'Ver ficha');
        return [{ to: [gestor.email], subject, html: moldura(corpo), text: `${subject}. Início: ${adm.data}.` }];
    }
    case 'checklist_rh': {
        const subject = `Admissão de ${col.nome}: checklist`;
        const itens = ['Exame admissional (ASO) agendado e enviado na ficha', 'Documentos pessoais na ficha (identidade, comprovante)',
            ITEM_POR_TIPO[col.tipo_contrato] || ITEM_POR_TIPO.CLT,
            'Certificações exigidas pela função (NR-10, NR-35…) cadastradas', 'EPIs e uniforme entregues', 'Acesso ao ERP conferido'];
        const alerta = adm.quando === 'passada' ? ' <span style="color:#D29922">(essa data já passou — confira na ficha se está certa)</span>'
            : adm.quando === 'indefinida' ? ' <span style="color:#D29922">(defina a data na ficha)</span>' : '';
        const corpo = p(`Contrato de <strong>${esc(col.nome)}</strong> assinado. Admissão: ${admB}.${alerta}`)
            + `<ul style="margin:0 0 14px;padding-left:20px">${itens.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` + botao(painelUrl, 'Abrir ficha');
        return [{ to: null, rh: true, subject, html: moldura(corpo), text: `${subject}\n- ${itens.join('\n- ')}\n${painelUrl}` }];
    }
    default: return [];
    }
}

function montarAditivo(tipo, { contrato, col, nome, link, painelUrl, diasDesdeEnvio }) {
    const termo = `Termo aditivo nº ${contrato.aditivo_numero || 1}`;
    switch (tipo) {
    case 'assinatura_pendente':
    case 'lembrete': {
        const lembrete = tipo === 'lembrete';
        const subject = lembrete ? `Lembrete: termo aditivo ao seu contrato aguarda assinatura` : `Termo aditivo ao seu contrato com a Renostter para assinar`;
        const corpo = p(`Olá, <strong>${nome}</strong>.`)
            + p(lembrete ? 'O termo aditivo ao seu contrato ainda não foi assinado. O prazo é de 10 dias a partir do envio; depois disso o RH precisa enviar de novo.'
                : 'O RH preparou um termo aditivo ao seu contrato (alteração de condições combinadas com você). Leia com atenção; a assinatura é digital, pela Autentique.')
            + (link ? botao(link, 'Ler e assinar') : p('Você recebeu o link de assinatura num e-mail da Autentique.'))
            + `<p style="margin:0;font-size:13px;color:#8B949E">Seu contrato atual continua valendo até o aditivo ser assinado. Dúvidas? Fale com o RH antes de assinar.</p>`;
        return [{ to: [col.email], subject, html: moldura(corpo), text: `Olá, ${primeiroNome(col.nome)}. ${subject}. ${link || ''}` }];
    }
    case 'lembrete_rh': {
        const subject = `${termo} sem assinatura: ${col.nome} (${diasDesdeEnvio} dias)`;
        const corpo = p(`O ${termo.toLowerCase()} de <strong>${esc(col.nome)}</strong> foi enviado há ${diasDesdeEnvio} dias e ainda não foi assinado.`)
            + p('Com 10 dias sem assinatura o aditivo expira; o contrato atual continua valendo.') + botao(painelUrl, 'Abrir ficha');
        return [{ to: null, rh: true, subject, html: moldura(corpo), text: `${subject}. ${painelUrl}` }];
    }
    case 'boas_vindas': {
        const subject = 'Termo aditivo assinado';
        const corpo = p(`Olá, <strong>${nome}</strong>.`) + p(`O ${termo.toLowerCase()} ao seu contrato foi assinado por todas as partes e já vale.`)
            + p('A cópia assinada fica disponível com o RH. As demais condições do seu contrato continuam as mesmas.');
        return [{ to: [col.email], subject, html: moldura(corpo), text: `Olá, ${primeiroNome(col.nome)}. ${subject}.` }];
    }
    case 'checklist_rh': {
        const subject = `${termo} de ${col.nome} assinado`;
        const itens = [col.tipo_contrato === 'CLT' ? 'Alteração contratual no eSocial (evento S-2206), se mudou salário, cargo ou jornada' : 'Atualizar os dados de pagamento, se mudaram',
            'Folha de pagamento atualizada a partir da data do aditivo', 'Ficha do colaborador conferida'];
        const corpo = p(`${termo} de <strong>${esc(col.nome)}</strong> assinado. O PDF assinado está nos documentos da ficha.`)
            + `<ul style="margin:0 0 14px;padding-left:20px">${itens.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` + botao(painelUrl, 'Abrir ficha');
        return [{ to: null, rh: true, subject, html: moldura(corpo), text: `${subject}\n- ${itens.join('\n- ')}\n${painelUrl}` }];
    }
    case 'contratacao_desfeita': {
        const motivo = contrato.situacao === 'recusado' ? 'foi recusado' : 'não foi assinado em 10 dias';
        const subject = `${termo} não assinado: ${col.nome}`;
        const corpo = p(`O ${termo.toLowerCase()} de <strong>${esc(col.nome)}</strong> ${motivo}.`)
            + p('O contrato atual continua valendo. Converse com a pessoa e, se for o caso, crie um novo aditivo na ficha.') + botao(painelUrl, 'Abrir ficha');
        return [{ to: null, rh: true, subject, html: moldura(corpo), text: `${subject} — ${motivo}.` }];
    }
    default: return []; // revisar_rh e aviso_gestor não se aplicam ao aditivo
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
    const painelUrl = `${Config.texto('ERP_PUBLIC_URL')}/admin/rh-colaborador.html?id=${encodeURIComponent(col.id)}`;
    const enviadoEm = contrato.enviado_em ? new Date(contrato.enviado_em) : agora;
    const diasDesdeEnvio = Math.max(0, Math.floor((agora - enviadoEm) / 86400000));
    let rh = null;
    let enviados = 0;
    for (const m of montar(tipo, { contrato, col, gestor, painelUrl, diasDesdeEnvio, hoje: hojeBrasil(agora) })) {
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

module.exports = { TIPOS, QUANDO, montar, enviarAviso, quandoAdmissao };
