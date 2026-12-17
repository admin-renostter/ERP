'use strict';
/**
 * Saúde do sistema: uma visão só do que precisa estar funcionando para o ERP trabalhar sozinho.
 *
 *  - Rotinas automáticas: lê rotinas_execucoes (via Rotinas.situacao) e marca como "falha" a que
 *    errou nas 2 últimas execuções, e como "atenção" a que errou só na última ou ficou sem sucesso
 *    além da janela esperada para a agenda dela.
 *  - Integrações: confere se estão configuradas e, onde faz sentido, se o serviço responde.
 *  - Sinais do servidor: backups e deploy avisam por infra/servidor/erp-sinais.sh, que grava direto
 *    em saude_sinais (o app não enxerga os arquivos do host).
 *
 * Nada aqui escreve em outro sistema nem gasta crédito de IA. Estados: ok, atencao, falha,
 * nao_configurado (neutro) e sem_dados (neutro).
 */
const Rotinas = require('./rotinas');

const MIN = 60000, H = 3600000, D = 86400000;
const GRAVIDADE = { ok: 0, nao_configurado: 0, sem_dados: 0, atencao: 1, falha: 2 };
const SINAIS = [
    { nome: 'backup_erp', rotulo: 'Backup do ERP no servidor', janela: 36 * H },
    { nome: 'backup_erp_offsite', rotulo: 'Backup do ERP fora do servidor', janela: 36 * H },
    { nome: 'backup_sellbird', rotulo: 'Backup do Sellbird', janela: 36 * H },
    { nome: 'deploy', rotulo: 'Publicação automática (deploy)', janela: 30 * D },
];

/** Janela de tolerância, em ms, sem sucesso, a partir da expressão cron da rotina. */
function janelaMs(expr) {
    const [min = '*', hora = '*', dom = '*', , dow = '*'] = String(expr || '').trim().split(/\s+/);
    if (dom !== '*') return 35 * D;
    if (dow !== '*') return 8 * D;
    if (hora !== '*') return 36 * H;
    const passo = /^\*\/(\d+)$/.exec(min);
    if (passo) return Math.max(Number(passo[1]) * 3, 15) * MIN;
    if (min === '*') return 15 * MIN;
    return 150 * MIN;
}

function duracao(ms) {
    if (ms < H) return `${Math.max(1, Math.round(ms / MIN))} min`;
    if (ms < 2 * D) return `${Math.round(ms / H)} h`;
    return `${Math.round(ms / D)} dias`;
}

const quando = (ms) => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Avalia uma rotina com as duas últimas execuções (mais recente primeiro). */
function avaliarRotina(r, ultimas, agora) {
    const nome = r.nome;
    const base = { grupo: 'Rotinas automáticas', id: `rotina:${nome}`, nome, agenda: r.agenda };
    const l0 = ultimas[0];
    if (!l0) return { ...base, estado: 'sem_dados', detalhe: 'Ainda não rodou desde que foi registrada.' };
    const inicio0 = Number(l0.inicio);
    if (l0.status === 'rodando') {
        const h = agora - inicio0;
        return h > H
            ? { ...base, estado: 'atencao', detalhe: `Rodando há ${duracao(h)}; pode estar travada.` }
            : { ...base, estado: 'ok', detalhe: 'Rodando agora.' };
    }
    if (l0.status === 'erro') {
        const dupla = ultimas[1] && ultimas[1].status === 'erro';
        const msg = String(l0.erro || 'sem detalhe').slice(0, 140);
        return dupla
            ? { ...base, estado: 'falha', detalhe: `Falhou nas 2 últimas execuções (última em ${quando(inicio0)}): ${msg}` }
            : { ...base, estado: 'atencao', detalhe: `Falhou em ${quando(inicio0)}: ${msg}` };
    }
    const ok = r.ultimo_sucesso != null ? Number(r.ultimo_sucesso) : inicio0;
    const janela = janelaMs(r.agenda);
    const atraso = agora - ok;
    if (atraso > 2 * janela) return { ...base, estado: 'falha', detalhe: `Sem sucesso há ${duracao(atraso)} (esperado a cada ${duracao(janela)} no máximo).` };
    if (atraso > janela) return { ...base, estado: 'atencao', detalhe: `Sem sucesso há ${duracao(atraso)}.` };
    return { ...base, estado: 'ok', detalhe: `Último sucesso em ${quando(ok)}.` };
}

async function rotinas(db, agora, situacao) {
    const lista = situacao || await Rotinas.situacao(db);
    const itens = [];
    for (const r of lista) {
        const ultimas = await db.dbAll(
            `SELECT status, inicio, erro FROM rotinas_execucoes WHERE nome = ? AND origem <> 'registro' ORDER BY inicio DESC LIMIT 2`, [r.nome]).catch(() => []);
        itens.push(avaliarRotina(r, ultimas, agora));
    }
    return itens;
}

async function sondar(url, fetchFn = globalThis.fetch) {
    if (!fetchFn) return null;
    try {
        const r = await fetchFn(url, { method: 'GET', signal: AbortSignal.timeout(2500) });
        return r.status < 500;
    } catch (_) { return false; }
}

async function integracoes(db, agora, { env, sonda }) {
    const itens = [];
    const add = (nome, estado, detalhe) => itens.push({ grupo: 'Integrações', id: `integracao:${nome}`, nome, estado, detalhe });
    const smtp = !!(env.SMTP_HOST && env.SMTP_USER); // mesma regra de Mailer.smtpConfigurado
    add('E-mail de saída', smtp ? 'ok' : 'falha', smtp ? 'SMTP configurado.' : 'Sem SMTP: os e-mails do ERP só vão para o log e ninguém recebe.');

    const crm = !!(env.CRM_API_TOKEN && env.CRM_API_URL);
    add('CRM comercial', crm ? 'ok' : 'falha', crm ? 'Token e endereço configurados (a leitura do funil aparece em Rotinas).' : 'Falta CRM_API_TOKEN ou CRM_API_URL.');

    const provedor = String(env.ATA_IA_PROVEDOR || 'local').toLowerCase();
    if (provedor === 'anthropic') {
        add('IA das atas (Anthropic)', env.ANTHROPIC_API_KEY ? 'ok' : 'falha', env.ANTHROPIC_API_KEY ? 'Chave definida.' : 'Provedor Anthropic selecionado, mas ANTHROPIC_API_KEY está vazia.');
    } else {
        const url = env.ATA_IA_LOCAL_URL;
        if (!url) add('IA das atas (local)', 'nao_configurado', 'ATA_IA_LOCAL_URL não definida.');
        else { const vivo = await sonda(url); add('IA das atas (local)', vivo === false ? 'falha' : 'ok', vivo === false ? 'O serviço de IA local não responde.' : 'Serviço responde.'); }
    }
    if (!env.TRANSCRICAO_URL) add('Transcrição de reuniões', 'nao_configurado', 'TRANSCRICAO_URL não definida.');
    else { const vivo = await sonda(env.TRANSCRICAO_URL); add('Transcrição de reuniões', vivo === false ? 'falha' : 'ok', vivo === false ? 'O serviço de transcrição não responde.' : 'Serviço responde.'); }

    add('Assinatura (Autentique)', env.AUTENTIQUE_TOKEN ? 'ok' : 'nao_configurado', env.AUTENTIQUE_TOKEN ? 'Token definido.' : 'AUTENTIQUE_TOKEN não definido.');
    add('Cobrança (Asaas)', env.ASAAS_API_KEY ? 'ok' : 'nao_configurado', env.ASAAS_API_KEY ? 'Chave definida.' : 'ASAAS_API_KEY não definida.');
    const cora = !!(env.CORA_CLIENT_ID && env.CORA_CERT_PATH && env.CORA_KEY_PATH);
    add('Banco (Cora)', cora ? 'ok' : 'nao_configurado', cora ? 'Credenciais e certificado configurados.' : 'Falta CORA_CLIENT_ID, CORA_CERT_PATH ou CORA_KEY_PATH.');

    const sb = await db.dbGet(`SELECT MAX(atualizado_em) AS em FROM prospeccao_diaria`).catch(() => null);
    if (!sb || !sb.em) add('Números do Sellbird', 'sem_dados', 'Nenhuma leitura recebida do servidor ainda.');
    else {
        const em = new Date(sb.em).getTime();
        const idade = agora - em;
        add('Números do Sellbird', idade > 2 * D ? 'atencao' : 'ok', idade > 2 * D ? `Última leitura há ${duracao(idade)}; confira a rotina do servidor.` : `Última leitura em ${quando(em)}.`);
    }
    return itens;
}

async function sinais(db, agora) {
    const rows = await db.dbAll(`SELECT nome, estado, detalhe, atualizado_em FROM saude_sinais`).catch(() => []);
    const por = new Map(rows.map((r) => [r.nome, r]));
    return SINAIS.map((s) => {
        const base = { grupo: 'Servidor', id: `sinal:${s.nome}`, nome: s.rotulo };
        const r = por.get(s.nome);
        if (!r) return { ...base, estado: 'sem_dados', detalhe: 'Sinal ainda não recebido do servidor (instale infra/servidor/erp-sinais.sh).' };
        const em = Number(r.atualizado_em);
        const idade = agora - em;
        if (r.estado === 'falha') return { ...base, estado: 'falha', detalhe: `${r.detalhe || 'O servidor informou falha.'} (${quando(em)})` };
        if (idade > s.janela) return { ...base, estado: 'atencao', detalhe: `Sem sinal novo há ${duracao(idade)}.` };
        return { ...base, estado: 'ok', detalhe: r.detalhe ? `${r.detalhe} (${quando(em)})` : `Atualizado em ${quando(em)}.` };
    });
}

/** Monta o quadro completo. `opts` serve aos testes (agora, env, sonda, situacao). */
async function verificar(db, opts = {}) {
    const agora = opts.agora || Date.now();
    const env = opts.env || process.env;
    const sonda = opts.sonda || ((u) => sondar(u));
    const grupos = [
        { nome: 'Integrações', itens: await integracoes(db, agora, { env, sonda }) },
        { nome: 'Servidor', itens: await sinais(db, agora) },
        { nome: 'Rotinas automáticas', itens: await rotinas(db, agora, opts.situacao) },
    ];
    const todos = grupos.flatMap((g) => g.itens);
    const resumo = { ok: 0, atencao: 0, falha: 0, nao_configurado: 0, sem_dados: 0 };
    for (const i of todos) resumo[i.estado] = (resumo[i.estado] || 0) + 1;
    const geral = resumo.falha ? 'falha' : resumo.atencao ? 'atencao' : 'ok';
    return { geral, gerado_em: agora, resumo, grupos };
}

/** Só o que precisa de gente: itens em falha ou atenção, mais graves primeiro. */
async function problemas(db, opts = {}) {
    const q = await verificar(db, opts);
    return q.grupos.flatMap((g) => g.itens)
        .filter((i) => GRAVIDADE[i.estado] > 0)
        .sort((a, b) => GRAVIDADE[b.estado] - GRAVIDADE[a.estado] || a.nome.localeCompare(b.nome));
}

module.exports = { verificar, problemas, janelaMs, avaliarRotina, SINAIS };
