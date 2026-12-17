/**
 * Comercial integrado, fase E — implantação do cliente depois da assinatura (onboarding).
 *
 * Na ativação do contrato (assinatura digital ou em papel) nascem 7 passos, cada um com responsável e prazo
 * em dias depois da assinatura (prazos editáveis em Configurações do sistema, grupo "Implantação do cliente"):
 *   1. boas_vindas     E-mail de boas-vindas ao cliente ............ automático, dia 0
 *   2. portal          Convite de acesso ao portal do cliente ....... automático, dia 0
 *   3. cobranca        Cobrança automática ligada (Asaas/Cora) ...... automático, dia 0
 *   4. equipamentos    Equipamentos cadastrados no ERP .............. técnico da 1ª visita, 5 dias
 *   5. vistoria        Vistoria ou instalação concluída, com laudo .. técnico da 1ª visita, 10 dias
 *   6. pmoc            PMOC emitido com responsável técnico e ART ... responsável técnico, 15 dias (só PMOC)
 *   7. primeira_visita Primeira visita preventiva feita ............. automático, 30 dias (só com visitas)
 *
 * Os passos se concluem sozinhos quando o fato aparece no ERP (rotina de hora em hora): cobrança ativa,
 * equipamento cadastrado, chamado concluído depois da assinatura, RT + ART preenchidos no contrato, visita realizada.
 * A equipe também pode concluir ou dispensar um passo na Ficha do cliente. Cada passo concluído vira um evento do
 * contrato (aparece na linha do tempo da ficha); os atrasados entram no resumo diário das 07:30.
 */
const crypto = require('crypto');
const Esteira = require('./esteira');

const PASSOS = [
    { passo: 'boas_vindas', titulo: 'E-mail de boas-vindas', quem: 'auto', dias: 0 },
    { passo: 'portal', titulo: 'Acesso ao portal do cliente', quem: 'auto', dias: 0 },
    { passo: 'cobranca', titulo: 'Cobrança automática ligada', quem: 'auto', dias: 0 },
    { passo: 'equipamentos', titulo: 'Equipamentos cadastrados no ERP', quem: 'tecnico', dias: 5, chave: 'ONBOARDING_DIAS_EQUIPAMENTOS' },
    { passo: 'vistoria', titulo: 'Vistoria ou instalação concluída, com laudo', quem: 'tecnico', dias: 10, chave: 'ONBOARDING_DIAS_VISTORIA' },
    { passo: 'pmoc', titulo: 'PMOC emitido com responsável técnico e ART', quem: 'rt', dias: 15, chave: 'ONBOARDING_DIAS_PMOC' },
    { passo: 'primeira_visita', titulo: 'Primeira visita preventiva feita', quem: 'auto', dias: 30, chave: 'ONBOARDING_DIAS_PRIMEIRA_VISITA' },
];
const POR_PASSO = Object.fromEntries(PASSOS.map((p, i) => [p.passo, { ...p, ordem: i + 1 }]));
const ABERTO = ['pendente', 'falhou'];
const FEITO = ['concluido', 'nao_se_aplica'];
const SITUACAO = { pendente: 'pendente', falhou: 'precisa de atenção', concluido: 'concluído', nao_se_aplica: 'não se aplica' };
const CONVITE_DIAS = 7;

let carteiro = (m) => require('../Mailer').enviarEmail(m);
function _usarCarteiro(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }

const iso = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const dataBr = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');
const somaDias = (dataIso, n) => { const x = new Date(`${dataIso}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = () => String(process.env.APP_PUBLIC_URL || 'https://erp.renostter.com').replace(/\/+$/, '');
function erro(codigo, msg, status = 400) { return Object.assign(new Error(msg), { code: codigo, status }); }

function diasDo(def) {
    if (!def.chave) return def.dias;
    const n = Number(process.env[def.chave]);
    return Number.isInteger(n) && n >= 0 && n <= 99 && String(process.env[def.chave] ?? '').trim() !== '' ? n : def.dias;
}

function aplicaA(def, contrato) {
    if (def.passo === 'pmoc') return contrato.tipo_contrato === 'pmoc';
    if (def.passo === 'primeira_visita') return !!require('./visitas').frequenciaDo(contrato);
    return true;
}

async function evento(db, tenant, contratoId, tipo, nota, usuario = { nome: 'Implantação automática' }) {
    await Esteira.registrarEvento(db, tenant, contratoId, tipo, { usuario, nota }).catch((e) => console.warn('[implantacao] evento:', e.message));
}

/** Marca o passo; só registra evento quando muda de verdade. */
async function marcar(db, linha, status, { nota = null, usuario = null, agora = new Date() } = {}) {
    if (linha.status === status && (nota == null || nota === linha.nota)) return false;
    const feito = FEITO.includes(status);
    await db.dbRun(`UPDATE onboarding_passos SET status = ?, nota = ?, concluido_em = ?, concluido_por = ?, atualizado_em = ? WHERE id = ?`,
        [status, nota != null ? String(nota).slice(0, 500) : linha.nota, feito ? agora : null, feito ? (usuario && usuario.nome) || 'Automático' : null, agora, linha.id]);
    if (status === 'concluido') await evento(db, linha.tenant_id, linha.contrato_id, 'implantacao_passo', `${POR_PASSO[linha.passo].titulo}${nota ? ` — ${nota}` : ''}`, usuario || undefined);
    else if (status === 'falhou' && linha.status !== 'falhou') await evento(db, linha.tenant_id, linha.contrato_id, 'implantacao_pendencia', `${POR_PASSO[linha.passo].titulo}: ${nota || 'precisa de atenção'}`);
    Object.assign(linha, { status, nota: nota != null ? nota : linha.nota });
    return true;
}

/* ---------- passos automáticos do dia 0 ---------- */

async function convidarPortal(db, cliente, agora) {
    const email = String(cliente.email || '').toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, nota: 'Cliente sem e-mail válido no cadastro: corrija o cadastro e conclua aqui.' };
    const ja = await db.dbGet('SELECT id, cliente_id, ativo, ultimo_login_at FROM portal_users WHERE email = ?', [email]);
    if (ja && ja.cliente_id !== cliente.id) return { ok: false, nota: `O e-mail ${email} já dá acesso ao portal de outro cliente.` };
    if (ja && ja.ultimo_login_at) return { ok: true, nota: 'O cliente já usava o portal.', link: `${app()}/crm/portal/` };
    const token = crypto.randomBytes(32).toString('hex');
    const expira = new Date(agora.getTime() + CONVITE_DIAS * 864e5);
    if (ja) {
        await db.dbRun('UPDATE portal_users SET ativo = 1, password_reset_token = ?, password_reset_expira_em = ?, updated_at = ? WHERE id = ?', [token, expira, agora, ja.id]);
    } else {
        const hash = await require('bcryptjs').hash(crypto.randomBytes(24).toString('hex'), 10);
        await db.dbRun(`INSERT INTO portal_users (id, cliente_id, email, password_hash, nome, telefone, ativo, email_verificado, password_reset_token, password_reset_expira_em, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
        [`pu_${crypto.randomBytes(8).toString('hex')}`, cliente.id, email, hash, cliente.nome || null, cliente.telefone || null, token, expira, agora, agora]);
    }
    return { ok: true, nota: `Convite enviado para ${email} (vale ${CONVITE_DIAS} dias).`, link: `${app()}/crm/portal/#redefinir=${encodeURIComponent(token)}`, convite: true };
}

function emailBoasVindas({ cliente, contrato, portal, visita }) {
    const nome = cliente.fantasia || cliente.nome || 'cliente';
    const pmoc = contrato.tipo_contrato === 'pmoc';
    const passos = [
        visita ? `Primeira visita prevista para ${dataBr(visita)}. Nosso técnico confirma o horário antes.` : 'Nossa equipe entra em contato para agendar a primeira visita.',
        'Na primeira visita cadastramos os seus aparelhos e colamos a etiqueta Renostter em cada um.',
        pmoc ? 'Em seguida entregamos o PMOC assinado pelo responsável técnico, com ART.' : null,
        'Toda visita termina com laudo técnico com fotos, que fica no portal.',
    ].filter(Boolean);
    const portalTxt = portal && portal.link
        ? (portal.convite ? `Crie a sua senha do Portal do Cliente (o link vale ${CONVITE_DIAS} dias): ${portal.link}` : `Portal do Cliente: ${portal.link}`)
        : null;
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;max-width:600px">
<h2 style="margin:0 0 8px">Boas-vindas à Renostter, ${esc(nome)}!</h2>
<p>O contrato <b>${esc(contrato.id)}</b> (${esc(contrato.titulo || 'manutenção')}) está ativo. Obrigado pela confiança.</p>
<h3 style="font-size:15px;margin:16px 0 6px">Próximos passos</h3>
<ul>${passos.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
${portalTxt ? `<h3 style="font-size:15px;margin:16px 0 6px">Portal do Cliente</h3>
<p>No portal você acompanha visitas, laudos, cobranças e abre chamados.</p>
<p><a href="${esc(portal.link)}" style="background:#0f6e8c;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${portal.convite ? 'Criar minha senha' : 'Abrir o portal'}</a></p>${portal.convite ? `<p style="color:#56707d;font-size:13px">O link vale ${CONVITE_DIAS} dias. Depois disso, use "Esqueci a senha" na tela do portal.</p>` : ''}` : ''}
<h3 style="font-size:15px;margin:16px 0 6px">Fale com a gente</h3>
<p>WhatsApp (11) 95273-0593 · segunda a sábado, das 9h às 18h.</p>
<p style="color:#56707d;font-size:12px">Renostter Climatização</p></div>`;
    const text = [`Boas-vindas à Renostter, ${nome}!`, `O contrato ${contrato.id} está ativo.`, '', 'Próximos passos:', ...passos.map((p) => `- ${p}`),
        portalTxt ? `\n${portalTxt}` : null, '', 'WhatsApp (11) 95273-0593 · segunda a sábado, das 9h às 18h.'].filter((x) => x != null).join('\n');
    return { to: cliente.email, subject: `Boas-vindas à Renostter — contrato ${contrato.id}`, html, text };
}

/* ---------- ciclo de vida ---------- */

/** Contrato ficou ativo: cria os passos (uma vez só) e faz os automáticos do dia 0. Nunca derruba a ativação. */
async function aoAtivarContrato(db, tenant, contratoId, usuario = {}, { agora = new Date() } = {}) {
    if (String(process.env.ONBOARDING_ATIVO || 'true').toLowerCase() === 'false') return { resultado: 'desligado' };
    try {
        const c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [contratoId]);
        if (!c || c.status !== 'Ativo') return { resultado: 'ignorado' };
        const ja = await db.dbGet('SELECT COUNT(*)::int AS n FROM onboarding_passos WHERE contrato_id = ?', [contratoId]);
        if (Number(ja && ja.n)) return { resultado: 'ja_iniciado', ...(await verificarContrato(db, c, { agora })) };
        const base = iso(c.assinado_em) || Esteira.hojeSP(agora);
        for (const def of PASSOS) {
            const aplica = aplicaA(def, c);
            await db.dbRun(`INSERT INTO onboarding_passos (id, tenant_id, contrato_id, cliente_id, passo, ordem, quem, prazo, status, nota, concluido_em, concluido_por, criado_em, atualizado_em)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (contrato_id, passo) DO NOTHING`,
            [`onb_${crypto.randomBytes(8).toString('hex')}`, tenant, c.id, c.cliente_id, def.passo, POR_PASSO[def.passo].ordem, def.quem, somaDias(base, diasDo(def)),
                aplica ? 'pendente' : 'nao_se_aplica', aplica ? null : (def.passo === 'pmoc' ? 'Contrato não é PMOC.' : 'Contrato sem visitas preventivas.'),
                aplica ? null : agora, aplica ? null : 'Automático', agora, agora]);
        }
        await evento(db, tenant, c.id, 'implantacao_iniciada', `Implantação iniciada: ${PASSOS.filter((d) => aplicaA(d, c)).length} passos.`, usuario.nome ? usuario : undefined);

        const linhas = await db.dbAll('SELECT * FROM onboarding_passos WHERE contrato_id = ? ORDER BY ordem', [c.id]);
        const L = Object.fromEntries(linhas.map((l) => [l.passo, l]));
        const cliente = await db.dbGet('SELECT id, nome, fantasia, email, telefone FROM clientes WHERE id = ?', [c.cliente_id]) || { id: c.cliente_id };

        // o convite ao portal vai dentro do e-mail de boas-vindas: os dois só contam como feitos se o e-mail sair
        let portal = null;
        try { portal = await convidarPortal(db, cliente, agora); }
        catch (e) { portal = { ok: false, nota: `Convite não criado: ${e.message}` }; }
        const visita = await db.dbGet(`SELECT data_prevista FROM contrato_visitas WHERE contrato_id = ? AND status <> 'cancelada' ORDER BY data_prevista LIMIT 1`, [c.id]).catch(() => null);
        let saiu = false, motivo = 'Cliente sem e-mail no cadastro.';
        if (cliente.email) {
            try {
                const r = await carteiro(emailBoasVindas({ cliente, contrato: c, portal: portal.ok ? portal : null, visita: visita && iso(visita.data_prevista) }));
                saiu = !r || r.mode === 'smtp';
                if (!saiu) motivo = r.mode === 'log' ? 'E-mail não saiu: o envio de e-mail (SMTP) não está configurado no ERP.' : `E-mail não saiu: ${r.error || 'falha no envio'}.`;
            } catch (e) { motivo = `E-mail não saiu: ${e.message}`; }
        }
        await marcar(db, L.boas_vindas, saiu ? 'concluido' : 'falhou', { nota: saiu ? `Enviado para ${cliente.email}.` : motivo, agora });
        if (!portal.ok) await marcar(db, L.portal, 'falhou', { nota: portal.nota, agora });
        else if (saiu || !portal.convite) await marcar(db, L.portal, 'concluido', { nota: portal.nota, agora });
        else await marcar(db, L.portal, 'falhou', { nota: 'Acesso criado, mas o e-mail com o link não saiu. Peça ao cliente para usar "Esqueci a senha" no portal.', agora });
        const r = await verificarContrato(db, c, { agora });
        return { resultado: 'iniciado', ...r };
    } catch (e) {
        console.warn('[implantacao] início:', e.message);
        return { resultado: 'falhou', erro: e.message };
    }
}

/** Quem cuida dos passos manuais: técnico do 1º chamado depois da assinatura (prefere o da visita do contrato). */
async function tecnicoDa1aVisita(db, c) {
    const desde = c.assinado_em || c.data_inicio || c.created_at;
    const row = await db.dbGet(`SELECT ch.tecnico_id, COALESCE(u.name, u.nome) AS nome FROM chamados ch LEFT JOIN usuarios u ON u.id = ch.tecnico_id
        WHERE ch.cliente_id = ? AND ch.tecnico_id IS NOT NULL AND COALESCE(ch.deleted, 0) = 0 AND ch.data_abertura >= ?
        ORDER BY (CASE WHEN ch.id IN (SELECT chamado_id FROM contrato_visitas WHERE contrato_id = ? AND chamado_id IS NOT NULL) THEN 0 ELSE 1 END), ch.data_abertura LIMIT 1`,
    [c.cliente_id, desde, c.id]).catch(() => null);
    return row && row.tecnico_id ? { id: row.tecnico_id, nome: row.nome || 'Técnico' } : null;
}

/** Confere os fatos no ERP e conclui o que já aconteceu; atualiza os responsáveis. */
async function verificarContrato(db, c, { agora = new Date() } = {}) {
    const linhas = await db.dbAll('SELECT * FROM onboarding_passos WHERE contrato_id = ? ORDER BY ordem', [c.id]);
    if (!linhas.length) return { concluidos: 0, abertos: 0 };
    let concluidos = 0;
    const tec = await tecnicoDa1aVisita(db, c);
    const desde = c.assinado_em || c.data_inicio || c.created_at;
    for (const l of linhas) {
        // responsável
        let resp = null;
        if (l.quem === 'tecnico') resp = tec || null;
        else if (l.quem === 'rt') resp = c.pmoc_rt_nome ? { id: null, nome: c.pmoc_rt_nome } : (tec || null);
        const nomeResp = l.quem === 'auto' ? 'Automático' : (resp ? resp.nome : 'Administrador');
        if (nomeResp !== l.responsavel_nome || ((resp && resp.id) || null) !== (l.responsavel_id || null)) {
            await db.dbRun('UPDATE onboarding_passos SET responsavel_id = ?, responsavel_nome = ?, atualizado_em = ? WHERE id = ?', [(resp && resp.id) || null, nomeResp, agora, l.id]);
            l.responsavel_nome = nomeResp;
        }
        if (!ABERTO.includes(l.status)) continue;
        let fato = null;
        if (l.passo === 'cobranca') {
            if (c.cobranca_status === 'ativa') fato = `Cobrança ligada${c.cobranca_gateway ? ` no ${c.cobranca_gateway === 'cora' ? 'Cora' : 'Asaas'}` : ''}.`;
            else if (l.status === 'pendente') {
                const ev = await db.dbGet(`SELECT nota FROM contrato_eventos WHERE contrato_id = ? AND tipo = 'cobranca_pendente' ORDER BY criado_em DESC LIMIT 1`, [c.id]).catch(() => null);
                if (ev) await marcar(db, l, 'falhou', { nota: ev.nota, agora });
            }
        } else if (l.passo === 'equipamentos') {
            const n = await db.dbGet(`SELECT COUNT(*)::int AS n FROM equipamentos WHERE contract_id = ? OR (cliente_id = ? AND (contract_id IS NULL OR contract_id = ''))`, [c.id, c.cliente_id]).catch(() => null);
            if (Number(n && n.n)) fato = `${n.n} equipamento(s) cadastrado(s).`;
        } else if (l.passo === 'vistoria') {
            const ch = await db.dbGet(`SELECT numero, id FROM chamados WHERE cliente_id = ? AND status IN ('Resolvido', 'Fechado') AND COALESCE(deleted, 0) = 0 AND data_abertura >= ?
                ORDER BY data_conclusao LIMIT 1`, [c.cliente_id, desde]).catch(() => null);
            if (ch) fato = `Chamado ${ch.numero || ch.id} concluído.`;
        } else if (l.passo === 'pmoc') {
            if (c.pmoc_rt_nome && c.pmoc_art_numero) fato = `RT ${c.pmoc_rt_nome}, ART ${c.pmoc_art_numero}.`;
        } else if (l.passo === 'primeira_visita') {
            const v = await db.dbGet(`SELECT realizada_em, data_prevista FROM contrato_visitas WHERE contrato_id = ? AND status = 'realizada' ORDER BY realizada_em LIMIT 1`, [c.id]).catch(() => null);
            if (v) fato = `Visita de ${dataBr(iso(v.data_prevista))} realizada.`;
        }
        if (fato && await marcar(db, l, 'concluido', { nota: fato, agora })) concluidos++;
    }
    const abertos = linhas.filter((l) => ABERTO.includes(l.status)).length;
    if (concluidos && !abertos) await evento(db, c.tenant_id || 'tnt_default', c.id, 'implantacao_concluida', 'Implantação concluída: todos os passos feitos.');
    return { concluidos, abertos };
}

/** Rotina de hora em hora: contratos ativos com passo aberto. */
async function rotina(db, { agora = new Date() } = {}) {
    const ids = await db.dbAll(`SELECT DISTINCT p.contrato_id FROM onboarding_passos p JOIN contratos c ON c.id = p.contrato_id
        WHERE p.status IN ('pendente', 'falhou') AND c.status = 'Ativo' LIMIT 500`, []);
    const out = { contratos: ids.length, concluidos: 0 };
    for (const { contrato_id: id } of ids) {
        try {
            const c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [id]);
            out.concluidos += (await verificarContrato(db, c, { agora })).concluidos;
        } catch (e) { console.warn('[implantacao] rotina', id, e.message); }
    }
    return out;
}

/** Ação manual na ficha: concluir, dispensar (não se aplica) ou reabrir. */
async function acao(db, tenant, passoId, tipo, usuario = {}, nota = '', { agora = new Date() } = {}) {
    const l = await db.dbGet('SELECT * FROM onboarding_passos WHERE id = ? AND tenant_id = ?', [passoId, tenant]);
    if (!l) throw erro('PASSO_NAO_ENCONTRADO', 'Passo da implantação não encontrado.', 404);
    const txt = String(nota || '').trim().slice(0, 300);
    if (tipo === 'concluir') {
        if (!ABERTO.includes(l.status)) throw erro('PASSO_JA_FEITO', 'Este passo já está concluído.', 409);
        await marcar(db, l, 'concluido', { nota: txt || `Concluído por ${usuario.nome || 'equipe'}.`, usuario, agora });
    } else if (tipo === 'dispensar') {
        if (!ABERTO.includes(l.status)) throw erro('PASSO_JA_FEITO', 'Este passo já está fechado.', 409);
        if (!txt) throw erro('MOTIVO_OBRIGATORIO', 'Diga por que o passo não se aplica.');
        await marcar(db, l, 'nao_se_aplica', { nota: txt, usuario, agora });
        await evento(db, tenant, l.contrato_id, 'implantacao_dispensa', `${POR_PASSO[l.passo].titulo}: ${txt}`, usuario);
    } else if (tipo === 'reabrir') {
        if (ABERTO.includes(l.status)) throw erro('PASSO_ABERTO', 'Este passo já está aberto.', 409);
        await db.dbRun('UPDATE onboarding_passos SET status = ?, nota = ?, concluido_em = NULL, concluido_por = NULL, atualizado_em = ? WHERE id = ?', ['pendente', txt || null, agora, l.id]);
        await evento(db, tenant, l.contrato_id, 'implantacao_reaberta', `${POR_PASSO[l.passo].titulo} reaberto${txt ? `: ${txt}` : ''}.`, usuario);
    } else throw erro('ACAO_INVALIDA', 'Ação inválida.');
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [l.contrato_id]);
    if (tipo === 'concluir' || tipo === 'dispensar') {
        const abertos = await db.dbGet(`SELECT COUNT(*)::int AS n FROM onboarding_passos WHERE contrato_id = ? AND status IN ('pendente', 'falhou')`, [l.contrato_id]);
        if (!Number(abertos.n)) await evento(db, tenant, l.contrato_id, 'implantacao_concluida', 'Implantação concluída: todos os passos feitos.');
    }
    return doCliente(db, c.cliente_id, { tenant, agora });
}

function formatar(l, hoje) {
    const def = POR_PASSO[l.passo] || { titulo: l.passo };
    const prazo = iso(l.prazo);
    return {
        id: l.id, contrato_id: l.contrato_id, passo: l.passo, ordem: l.ordem, titulo: def.titulo, automatico: l.quem === 'auto',
        responsavel: l.responsavel_nome || (l.quem === 'auto' ? 'Automático' : 'Administrador'), prazo,
        status: l.status, situacao: SITUACAO[l.status] || l.status, nota: l.nota || null, concluido_em: l.concluido_em || null, concluido_por: l.concluido_por || null,
        atrasado: ABERTO.includes(l.status) && !!prazo && prazo < hoje,
    };
}

/** Para a ficha: a implantação do contrato mais recente do cliente. */
async function doCliente(db, clienteId, { tenant = 'tnt_default', agora = new Date() } = {}) {
    const hoje = Esteira.hojeSP(agora);
    const ult = await db.dbGet(`SELECT contrato_id FROM onboarding_passos WHERE cliente_id = ? AND tenant_id = ? ORDER BY criado_em DESC LIMIT 1`, [clienteId, tenant]);
    if (!ult) return null;
    const passos = (await db.dbAll('SELECT * FROM onboarding_passos WHERE contrato_id = ? ORDER BY ordem', [ult.contrato_id])).map((l) => formatar(l, hoje));
    const validos = passos.filter((p) => p.status !== 'nao_se_aplica');
    const feitos = validos.filter((p) => p.status === 'concluido').length;
    const proximo = passos.find((p) => ABERTO.includes(p.status)) || null;
    return { contrato_id: ult.contrato_id, feitos, total: validos.length, concluida: feitos === validos.length, atrasados: passos.filter((p) => p.atrasado).length, proximo, passos };
}

/** Para o resumo diário: passos abertos com prazo vencido. */
async function atrasados(db, { tenant = 'tnt_default', agora = new Date() } = {}) {
    const hoje = Esteira.hojeSP(agora);
    const rows = await db.dbAll(`SELECT p.*, COALESCE(cl.fantasia, cl.nome) AS cliente_nome FROM onboarding_passos p JOIN contratos c ON c.id = p.contrato_id
        LEFT JOIN clientes cl ON cl.id = p.cliente_id
        WHERE p.tenant_id = ? AND p.status IN ('pendente', 'falhou') AND p.prazo < ? AND c.status = 'Ativo' ORDER BY p.prazo, p.ordem LIMIT 50`, [tenant, hoje]).catch(() => []);
    return rows.map((l) => ({ ...formatar(l, hoje), cliente_id: l.cliente_id, cliente: l.cliente_nome || l.cliente_id,
        dias_atraso: Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${iso(l.prazo)}T12:00:00Z`)) / 864e5) }));
}

module.exports = { PASSOS, SITUACAO, aoAtivarContrato, verificarContrato, rotina, acao, doCliente, atrasados, emailBoasVindas, _usarCarteiro };
