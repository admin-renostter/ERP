/**
 * Modo campo: o técnico trabalha sem sinal e o aparelho manda tudo de uma vez quando volta.
 *  - meus(): chamados abertos do técnico, com os últimos comentários, para guardar no aparelho.
 *  - sincronizar(): aplica as ações da fila (comentário, foto, status, peça) sem duplicar se o aparelho reenviar.
 *
 * Regras:
 *  - comentário e foto sempre entram, com o horário em que foram feitos no aparelho;
 *  - status só muda se o chamado ainda estiver como o técnico o viu; senão vira comentário interno
 *    avisando o escritório e a ação volta como "conflito";
 *  - o técnico só mexe nos chamados atribuídos a ele (admin e superadmin, em qualquer um);
 *  - cada ação tem um "uid" gerado no aparelho: reenviar o mesmo uid devolve o resultado já gravado.
 */
const crypto = require('crypto');
const App = require('./AppTecnicoService');
const Auditoria = require('../auditoria');
const Ciclo = require('../chamados/ciclo');
const EsperaPeca = require('../chamados/esperaPeca');

const ABERTOS_FORA = ['Fechado', 'Cancelado'];
const STATUS_TECNICO = ['Em Andamento', 'Aguardando Peça', 'Resolvido'];
const MAX_ACOES = 50;
const MAX_FOTOS = 3;
const MAX_FOTO_CHARS = 280 * 1024;       // foto já reduzida no aparelho (~200 KB)
const UID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const ID_RE = /^[A-Za-z0-9_-]{2,64}$/;

const erro = (msg, status) => Object.assign(new Error(msg), { status: status || 400 });
const txt = (v, max) => (v == null ? '' : String(v)).slice(0, max);
function quando(em) {
    const d = em ? new Date(em) : null;
    return d && !isNaN(d) && d.getTime() <= Date.now() + 5 * 60000 ? d.toISOString() : new Date().toISOString();
}
function hora(iso) {
    return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
const json = (s) => { try { const o = JSON.parse(s || '{}'); return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; } };

function pode(ctx, ch) { return ctx.papel === 'admin' || ctx.papel === 'superadmin' || ch.tecnico_id === ctx.usuarioId; }

async function meus(db, ctx) {
    const rows = await db.dbAll(
        `SELECT id, numero, cliente_id, tecnico_id, titulo, descricao, categoria, prioridade, status, data_abertura, updated_at
           FROM chamados WHERE tenant_id = ? AND COALESCE(deleted, 0) = 0 AND tecnico_id = ?
            AND status NOT IN ('Fechado', 'Cancelado') ORDER BY data_abertura DESC LIMIT 100`,
        [ctx.tenantId, ctx.usuarioId]);
    const ids = rows.map((r) => r.id);
    const clientes = {};
    const cids = [...new Set(rows.map((r) => r.cliente_id).filter(Boolean))];
    for (const cid of cids) {
        const c = await db.dbGet('SELECT id, nome, fantasia, endereco FROM clientes WHERE id = ?', [cid]).catch(() => null);
        if (c) clientes[cid] = c;
    }
    const comentarios = {};
    for (const id of ids) {
        comentarios[id] = (await db.dbAll(
            `SELECT id, autor_nome, autor_papel, texto, interno, dados_json, created_at FROM chamado_comentarios
              WHERE chamado_id = ? AND tenant_id = ? ORDER BY created_at DESC LIMIT 15`, [id, ctx.tenantId]))
            .reverse().map((c) => {
                const d = json(c.dados_json);
                return { id: c.id, autor: c.autor_nome || '', papel: c.autor_papel || '', texto: c.texto || '', interno: !!(c.interno && c.interno !== '0'),
                    em: c.created_at, temFoto: !!(d.attachment || (d.attachments || []).length), offlineEm: d.offlineEm || null };
            });
    }
    return {
        geradoEm: new Date().toISOString(),
        chamados: rows.map((r) => ({
            id: r.id, numero: r.numero || '', titulo: r.titulo || '', descricao: txt(r.descricao, 1500), categoria: r.categoria || '',
            prioridade: r.prioridade || '', status: r.status || 'Aberto', abertoEm: r.data_abertura,
            cliente: clientes[r.cliente_id] ? (clientes[r.cliente_id].fantasia || clientes[r.cliente_id].nome || '') : '',
            endereco: clientes[r.cliente_id] ? (clientes[r.cliente_id].endereco || '') : '',
            comentarios: comentarios[r.id] || [],
        })),
    };
}

async function guardarResultado(db, ctx, a, resultado) {
    await db.dbRun(`INSERT INTO campo_acoes (uid, tenant_id, usuario_id, tipo, chamado_id, resultado) VALUES (?, ?, ?, ?, ?, ?)`,
        [a.uid, ctx.tenantId, ctx.usuarioId, a.tipo, a.chamadoId || null, JSON.stringify(resultado)]);
}

async function comentar(db, ctx, ch, texto, extra, interno, a) {
    const id = 'cm_' + crypto.createHash('sha256').update(ctx.usuarioId + ':' + a.uid).digest('hex').slice(0, 14);
    await db.dbRun(
        `INSERT INTO chamado_comentarios (id, chamado_id, autor_id, autor_nome, autor_papel, texto, interno, dados_json, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, ch.id, ctx.usuarioId, ctx.nome || '', ctx.papel || '', texto, interno ? 1 : 0, JSON.stringify(extra || {}), ctx.tenantId]);
    return id;
}

async function aplicar(db, ctx, a) {
    if (!['comentario', 'foto', 'status', 'peca'].includes(a.tipo)) throw erro('Tipo de ação desconhecido.');
    if (!ID_RE.test(String(a.chamadoId || ''))) throw erro('Chamado inválido.');
    const ch = await db.dbGet('SELECT * FROM chamados WHERE id = ? AND tenant_id = ? AND COALESCE(deleted, 0) = 0', [a.chamadoId, ctx.tenantId]);
    if (!ch) throw erro('Chamado não encontrado.', 404);
    if (!pode(ctx, ch)) throw erro('Este chamado não está atribuído a você.', 403);
    const em = quando(a.em);
    const marca = { offlineEm: em, origem: 'modo-campo' };

    if (a.tipo === 'peca') {
        if (ABERTOS_FORA.includes(ch.status)) throw erro(`O chamado está ${ch.status}: não dá para lançar peça.`, 409);
        const r = await App.baixarPeca(db, ctx, ch, a, em);
        await comentar(db, ctx, ch, `📦 Insumo adicionado pelo app: ${r.quantidade}x ${r.produto}${r.sku ? ` (SKU: ${r.sku})` : ''}.`, marca, true, a);
        return Object.assign({ ok: true }, r);
    }

    if (a.tipo === 'comentario' || a.tipo === 'foto') {
        const texto = txt(a.texto, 5000).trim();
        const fotos = (a.tipo === 'foto' ? (Array.isArray(a.fotos) ? a.fotos : []) : []).slice(0, MAX_FOTOS);
        if (a.tipo === 'comentario' && !texto) throw erro('Escreva uma mensagem.');
        if (a.tipo === 'foto' && !fotos.length) throw erro('Nenhuma foto enviada.');
        for (const f of fotos) {
            if (typeof f !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(f)) throw erro('Foto inválida.');
            if (f.length > MAX_FOTO_CHARS) throw erro('Foto muito grande: tire de novo com menos qualidade.', 413);
        }
        const extra = Object.assign({}, marca, fotos.length ? { attachment: fotos[0], attachments: fotos } : {});
        const id = await comentar(db, ctx, ch, texto || (fotos.length > 1 ? `${fotos.length} fotos` : 'Foto'), extra, !!a.interno, a);
        return { ok: true, comentarioId: id };
    }

    // status
    const novo = String(a.statusNovo || '');
    if (!STATUS_TECNICO.includes(novo)) throw erro('Esse status só o escritório pode usar.');
    const visto = String(a.statusVisto || '');
    if (visto !== ch.status) {
        await comentar(db, ctx, ch, `Sem sinal às ${hora(em)}, o técnico tentou mudar o chamado para "${novo}", mas ele já estava em "${ch.status}". Nada foi alterado.`, marca, true, a);
        return { ok: true, conflito: true, statusAtual: ch.status };
    }
    if (novo === ch.status && novo === 'Aguardando Peça' && a.retornoPrevisto) {
        // já aguardando peça: o técnico só está trocando a data prevista de retorno
        const e = await EsperaPeca.atualizar(db, ctx, ch, { peca: a.peca, retornoPrevisto: a.retornoPrevisto, origem: 'modo-campo', agora: new Date(em) });
        await comentar(db, ctx, ch, `Retorno da peça previsto para ${e.retorno_previsto.split('-').reverse().join('/')} (informado pelo técnico às ${hora(em)}).`, marca, true, a);
        return { ok: true, statusAtual: novo, retornoAtualizado: true };
    }
    if (novo === ch.status) return { ok: true, semMudanca: true, statusAtual: ch.status };
    // para "Aguardando Peça" o técnico informa a data prevista de retorno da peça (conferida em relação ao momento da ação)
    const retornoPeca = novo === 'Aguardando Peça' ? EsperaPeca.validarRetorno(a.retornoPrevisto, new Date(em)) : null;
    const sets = ['status = ?', 'updated_at = CURRENT_TIMESTAMP'];
    const params = [novo];
    const dados = json(ch.dados_json);
    if (novo === 'Resolvido') {
        if (!ch.data_conclusao) {
            const g = await Ciclo.garantiaDaResolucao(db, new Date(em));
            sets.push('data_conclusao = ?', 'data_garantia_fim = ?', 'dias_garantia = ?'); params.push(g.data_conclusao, g.data_garantia_fim, g.dias_garantia);
        }
        if (!dados.closedAt) dados.closedAt = em;
        dados.status = 'resolvido';
        sets.push('dados_json = ?'); params.push(JSON.stringify(dados));
    }
    await db.dbRun(`UPDATE chamados SET ${sets.join(', ')} WHERE id = ?`, [...params, ch.id]);
    let espera = null;
    if (novo === 'Aguardando Peça') {
        try {
            espera = await EsperaPeca.abrir(db, ctx, ch, { peca: a.peca, retornoPrevisto: retornoPeca, origem: 'modo-campo' });
        } catch (e) {
            await db.dbRun(`UPDATE chamados SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?`, [ch.status, ch.id, novo]);
            throw e;
        }
    } else if (ch.status === 'Aguardando Peça') {
        await EsperaPeca.encerrar(db, ctx.tenantId || 'tnt_default', ch.id);
    }
    // um comentário só por ação (o id sai do uid da ação): a peça aguardada e a data vão no mesmo texto do status
    const notaPeca = retornoPeca ? ` Peça aguardada${espera && espera.peca ? ` (${espera.peca})` : ''}: retorno previsto para ${retornoPeca.split('-').reverse().join('/')}.` : '';
    await comentar(db, ctx, ch, `Status: ${ch.status} → ${novo} (feito pelo técnico às ${hora(em)}${a.offline ? ', sem sinal' : ''}).${novo === 'Resolvido' ? ' Peças pendentes e avaliação do cliente seguem para o escritório.' : ''}${notaPeca}`, marca, true, a);
    // auditoria nunca derruba a ação: o serviço só registra o aviso quando o banco recusa
    await Auditoria.registrar(db, {
        usuarioId: ctx.usuarioId,
        usuarioNome: ctx.nome || '',
        acao: 'status_chamado',
        entidade: 'chamado',
        entidadeId: ch.id,
        detalhes: { de: ch.status, para: novo, origem: 'modo-campo', em },
    });
    if (novo === 'Resolvido') {
        // Fase 2.2: aviso para quem reage ao fato (contratos: visita realizada e relatorio PMOC); nunca derruba a acao do tecnico
        await Ciclo.publicarResolvido(db, ctx, ch, { origem: 'modo-campo', em });
    }
    return { ok: true, statusAtual: novo };
}

async function sincronizar(db, ctx, acoes) {
    if (!Array.isArray(acoes) || !acoes.length) throw erro('Nada para sincronizar.');
    if (acoes.length > MAX_ACOES) throw erro('Muitas ações de uma vez (máximo ' + MAX_ACOES + ').', 413);
    const saida = [];
    for (const a of acoes) {
        const uid = a && a.uid;
        if (!UID_RE.test(String(uid || ''))) { saida.push({ uid: uid || null, ok: false, permanente: true, erro: 'Identificador da ação inválido.' }); continue; }
        const ja = await db.dbGet('SELECT resultado FROM campo_acoes WHERE uid = ? AND usuario_id = ?', [uid, ctx.usuarioId]);
        if (ja) { saida.push(Object.assign({ uid, repetida: true }, json(ja.resultado))); continue; }
        try {
            const r = await aplicar(db, ctx, a);
            const res = Object.assign({ uid }, r);
            await guardarResultado(db, ctx, a, r).catch(() => {});
            saida.push(res);
        } catch (e) {
            const permanente = !!e.status && e.status < 500;
            saida.push({ uid, ok: false, permanente, erro: e.status ? e.message : 'Falha ao gravar; tentaremos de novo.' });
        }
    }
    return saida;
}

module.exports = { meus, sincronizar, STATUS_TECNICO };
