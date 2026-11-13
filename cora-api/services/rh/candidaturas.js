/**
 * Candidatos (a pessoa), candidaturas (pessoa × vaga), etapas e eventos — spec 3B/3C.
 * Todas as funções recebem `db` ({ dbGet, dbAll, dbRun }) para serem testáveis.
 */
const crypto = require('crypto');
const { RhError } = require('./errors');

const ETAPAS = ['recebido', 'triagem', 'entrevista', 'teste_tecnico', 'proposta', 'contratado', 'reprovado', 'desistiu', 'excluido'];
const ETAPAS_FINAIS = ['contratado', 'reprovado', 'desistiu', 'excluido'];
// Excluída sai do quadro ativo; mudar a etapa dela de novo reativa (para qualquer etapa em andamento).
const ETAPAS_ATIVAS = ['recebido', 'triagem', 'entrevista', 'teste_tecnico', 'proposta'];
const TIPOS_EVENTO = ['anotacao', 'entrevista_agendada', 'entrevista_realizada', 'avaliacao'];
const ORIGENS = ['site', 'manual', 'indicacao', 'banco_talentos'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const newId = (p) => p + '_' + crypto.randomBytes(6).toString('hex');
const txt = (v, max) => { const s = String(v == null ? '' : v).trim(); return s ? s.slice(0, max) : null; };

function normalizarEmail(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(e) || e.length > 200) throw new RhError('RH_CANDIDATO_INVALIDO', 400, 'E-mail do candidato inválido.');
    return e;
}

/** +20 por requisito (até as 5 primeiras linhas) encontrado no texto; null sem texto. Mesma regra do Carreiras. */
function notaAderencia(requisitos, texto) {
    const t = String(texto || '').toLowerCase();
    if (!t.trim()) return null;
    const termos = String(requisitos || '').split(/\r?\n/)
        .map((l) => l.trim().replace(/^[-*\s\t]+/, '').trim())
        .filter((l) => l.length > 2).slice(0, 5);
    const achados = termos.filter((termo) => t.includes(termo.toLowerCase())).length;
    return Math.min(100, achados * 20);
}

async function upsertCandidato(db, tenantId, { nome, email, telefone, cidade, linkedin, bancoTalentos, consentimentoVersao }) {
    const em = normalizarEmail(email);
    const n = txt(nome, 100);
    if (!n) throw new RhError('RH_CANDIDATO_INVALIDO', 400, 'Informe o nome do candidato.');
    const existente = await db.dbGet(`SELECT * FROM rh_candidatos WHERE tenant_id = ? AND email = ?`, [tenantId, em]);
    if (existente) {
        const sets = [], vals = [];
        for (const [col, v, max] of [['telefone', telefone, 20], ['cidade', cidade, 100], ['linkedin', linkedin, 200]]) {
            const s = txt(v, max); if (s) { sets.push(`${col} = ?`); vals.push(s); }
        }
        if (bancoTalentos) {
            sets.push('banco_talentos = 1', 'consentimento_em = CURRENT_TIMESTAMP', 'consentimento_versao = ?');
            vals.push(txt(consentimentoVersao, 40) || 'manual');
        }
        if (sets.length) await db.dbRun(`UPDATE rh_candidatos SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [...vals, existente.id]);
        return db.dbGet(`SELECT * FROM rh_candidatos WHERE id = ?`, [existente.id]);
    }
    const id = newId('cnd');
    try {
        await db.dbRun(
            `INSERT INTO rh_candidatos (id, tenant_id, nome, email, telefone, cidade, linkedin, banco_talentos, consentimento_em, consentimento_versao)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${bancoTalentos ? 'CURRENT_TIMESTAMP' : 'NULL'}, ?)`,
            [id, tenantId, n, em, txt(telefone, 20), txt(cidade, 100), txt(linkedin, 200), bancoTalentos ? 1 : 0,
                bancoTalentos ? (txt(consentimentoVersao, 40) || 'manual') : null]
        );
    } catch (e) {
        // outra requisição criou a mesma pessoa ao mesmo tempo: usa o cadastro dela
        if (e && e.code === '23505') return db.dbGet(`SELECT * FROM rh_candidatos WHERE tenant_id = ? AND email = ?`, [tenantId, em]);
        throw e;
    }
    const novo = await db.dbGet(`SELECT * FROM rh_candidatos WHERE id = ?`, [id]);
    Object.defineProperty(novo, 'criadoAgora', { value: true, enumerable: false });
    return novo;
}

async function inserirEvento(db, tenantId, candidaturaId, ev) {
    const id = newId('evt');
    await db.dbRun(
        `INSERT INTO rh_eventos (id, tenant_id, candidatura_id, tipo, etapa_de, etapa_para, texto, nota, entrevista_em, entrevista_local, entrevistador_id, autor_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, tenantId, candidaturaId, ev.tipo, ev.etapa_de || null, ev.etapa_para || null, ev.texto || null,
            ev.nota == null ? null : ev.nota, ev.entrevista_em || null, ev.entrevista_local || null, ev.entrevistador_id || null, ev.autor_id || null]
    );
    return db.dbGet(`SELECT * FROM rh_eventos WHERE id = ?`, [id]);
}

async function criarCandidatura(db, { tenantId, vaga, candidato, mensagem, origem, curriculoArquivoId, curriculoTexto, autorId, idempotencyKey, origemRef, soBancoTalentos = false }) {
    if (!vaga || (vaga.situacao !== 'aberta' && !soBancoTalentos)) throw new RhError('RH_VAGA_FECHADA', 409, 'Esta vaga não está aberta para candidaturas.');
    const o = ORIGENS.includes(origem) ? origem : 'manual';
    const dup = await db.dbGet(`SELECT id FROM rh_candidaturas WHERE vaga_id = ? AND candidato_id = ?`, [vaga.id, candidato.id]);
    if (dup) throw new RhError('RH_CANDIDATURA_DUPLICADA', 409, 'Este candidato já está nesta vaga.');
    const id = newId('cdt');
    const texto = txt(curriculoTexto, 100000);
    try {
        await db.dbRun(
            `INSERT INTO rh_candidaturas (id, tenant_id, vaga_id, candidato_id, etapa, nota_aderencia, mensagem, curriculo_arquivo_id, curriculo_texto, origem, origem_ref, idempotency_key)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, tenantId, vaga.id, candidato.id, soBancoTalentos ? 'excluido' : 'recebido', notaAderencia(vaga.requisitos, texto), txt(mensagem, 5000),
                curriculoArquivoId || null, texto, o, txt(origemRef, 100), txt(idempotencyKey, 100)]
        );
    } catch (e) {
        if (e && e.code === '23505') throw new RhError('RH_CANDIDATURA_DUPLICADA', 409, 'Este candidato já está nesta vaga.');
        throw e;
    }
    await inserirEvento(db, tenantId, id, soBancoTalentos
        ? { tipo: 'etapa', etapa_para: 'excluido', texto: 'Vaga já encerrada quando a candidatura chegou: foi para o banco de talentos', autor_id: autorId }
        : { tipo: 'etapa', etapa_para: 'recebido', autor_id: autorId });
    return db.dbGet(`SELECT * FROM rh_candidaturas WHERE id = ?`, [id]);
}

/** Liga a candidatura ao arquivo do currículo (o arquivo é salvo depois de a candidatura existir). */
async function vincularCurriculo(db, candidaturaId, arquivoId) {
    await db.dbRun(`UPDATE rh_candidaturas SET curriculo_arquivo_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [arquivoId, candidaturaId]);
}

async function moverEtapa(db, { candidatura, para, motivo, autorId }) {
    if (!ETAPAS.includes(para)) throw new RhError('RH_CANDIDATURA_INVALIDA', 400, 'Etapa inválida.');
    if (para === 'contratado') throw new RhError('RH_USE_CONTRATAR', 409, 'Use o botão "Contratar": ele cria o colaborador.');
    const de = candidatura.etapa;
    if (para === de) throw new RhError('RH_TRANSICAO_INVALIDA', 409, `A candidatura já está em "${de}".`);
    if (de === 'contratado') {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'Contratação já registrada: o colaborador existe. Para desfazer, desligue-o na ficha.');
    }
    if (de === 'excluido' && !ETAPAS_ATIVAS.includes(para)) {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'Candidatura excluída: reative movendo para uma etapa em andamento (Recebido a Proposta).');
    }
    if (ETAPAS_FINAIS.includes(de) && de !== 'excluido' && para !== 'triagem' && para !== 'excluido') {
        throw new RhError('RH_TRANSICAO_INVALIDA', 409, `Candidatura encerrada ("${de}"): só é possível reabrir para triagem.`);
    }
    const m = txt(motivo, 2000);
    if (para === 'reprovado' && !m) throw new RhError('RH_CANDIDATURA_INVALIDA', 400, 'Informe o motivo da reprovação.');
    const r = await db.dbRun(
        `UPDATE rh_candidaturas SET etapa = ?, etapa_desde = CURRENT_TIMESTAMP, motivo_reprovacao = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND etapa = ?`,
        [para, para === 'reprovado' ? m : null, candidatura.id, de]
    );
    if (!r.changes) throw new RhError('RH_TRANSICAO_INVALIDA', 409, 'A candidatura mudou enquanto você agia. Recarregue a página.');
    const texto = de === 'excluido' ? ['Candidatura reativada', m].filter(Boolean).join(' — ') : m;
    await inserirEvento(db, candidatura.tenant_id, candidatura.id, { tipo: 'etapa', etapa_de: de, etapa_para: para, texto, autor_id: autorId });
    return db.dbGet(`SELECT * FROM rh_candidaturas WHERE id = ?`, [candidatura.id]);
}

async function registrarEvento(db, { candidaturaId, tenantId, tipo, texto, nota, entrevistaEm, entrevistaLocal, entrevistadorId, autorId }) {
    const erro = (msg) => { throw new RhError('RH_EVENTO_INVALIDO', 400, msg); };
    if (!TIPOS_EVENTO.includes(tipo)) erro('Tipo de registro inválido.');
    let n = null;
    if (tipo === 'avaliacao' || tipo === 'entrevista_realizada') {
        n = Number(nota);
        if (!Number.isInteger(n) || n < 1 || n > 5) erro('Informe uma nota de 1 a 5.');
    }
    let quando = null;
    if (tipo === 'entrevista_agendada') {
        if (!entrevistaEm || isNaN(Date.parse(entrevistaEm))) erro('Informe a data e hora da entrevista.');
        quando = new Date(entrevistaEm).toISOString();
    }
    if (tipo === 'anotacao' && !txt(texto, 5000)) erro('Escreva a anotação.');
    const cdt = await db.dbGet(`SELECT tenant_id FROM rh_candidaturas WHERE id = ?`, [candidaturaId]);
    if (!cdt) throw new RhError('RH_CANDIDATURA_NAO_ENCONTRADA', 404, 'Candidatura não encontrada.');
    return inserirEvento(db, tenantId || cdt.tenant_id, candidaturaId, {
        tipo, texto: txt(texto, 5000), nota: n, entrevista_em: quando, entrevista_local: txt(entrevistaLocal, 300),
        entrevistador_id: txt(entrevistadorId, 64), autor_id: autorId,
    });
}

/**
 * Cadastro completo de uma candidatura com currículo opcional, sem deixar nada pela metade:
 * valida o arquivo e a vaga antes de gravar, recusa duplicata antes de tocar no cadastro
 * existente e desfaz candidatura/candidato se o arquivo falhar. Usado pela tela do ERP e pelo site.
 */
async function criarComCurriculo(db, { tenantId, vaga, dados, arquivo, origem, autorId, idempotencyKey, origemRef, fechadaVaiProBanco = false }) {
    const Storage = require('./storage');
    const b = dados || {};
    if (arquivo) Storage.validarArquivo(arquivo.buffer, 'curriculo');
    // vaga encerrada enquanto a pessoa se candidatava (site): com consentimento, fica no banco de talentos (etapa Excluídos)
    const soBancoTalentos = !!(vaga && vaga.situacao !== 'aberta' && fechadaVaiProBanco && b.banco_talentos);
    if (!vaga || (vaga.situacao !== 'aberta' && !soBancoTalentos)) throw new RhError('RH_VAGA_FECHADA', 409, 'Esta vaga não está aberta para candidaturas.');
    const email = normalizarEmail(b.email);
    const existente = await db.dbGet(`SELECT id FROM rh_candidatos WHERE tenant_id = ? AND email = ?`, [tenantId, email]);
    if (existente && await db.dbGet(`SELECT id FROM rh_candidaturas WHERE vaga_id = ? AND candidato_id = ?`, [vaga.id, existente.id])) {
        throw new RhError('RH_CANDIDATURA_DUPLICADA', 409, 'Este candidato já está nesta vaga.');
    }
    const candidato = await upsertCandidato(db, tenantId, {
        nome: b.nome, email, telefone: b.telefone, cidade: b.cidade, linkedin: b.linkedin,
        bancoTalentos: !!b.banco_talentos, consentimentoVersao: b.consentimento_versao,
    });
    let cdt;
    try {
        cdt = await criarCandidatura(db, {
            tenantId, vaga, candidato, mensagem: b.mensagem, origem, autorId,
            curriculoTexto: b.curriculo_texto, idempotencyKey, origemRef, soBancoTalentos,
        });
    } catch (e) {
        // só apaga a pessoa se foi ESTA chamada que a criou (outra requisição pode estar usando o cadastro)
        if (candidato.criadoAgora) await db.dbRun(`DELETE FROM rh_candidatos WHERE id = ?`, [candidato.id]).catch(() => {});
        throw e;
    }
    if (arquivo) {
        try {
            const arq = await Storage.salvarArquivo(db, {
                buffer: arquivo.buffer, nomeOriginal: arquivo.originalname, categoria: 'curriculo',
                donoTipo: 'candidatura', donoId: cdt.id, tenantId, enviadoPor: autorId,
            });
            await vincularCurriculo(db, cdt.id, arq.id);
        } catch (e) {
            await db.dbRun(`DELETE FROM rh_candidaturas WHERE id = ?`, [cdt.id]).catch(() => {});
            if (candidato.criadoAgora) await db.dbRun(`DELETE FROM rh_candidatos WHERE id = ?`, [candidato.id]).catch(() => {});
            throw e;
        }
        cdt = await db.dbGet(`SELECT * FROM rh_candidaturas WHERE id = ?`, [cdt.id]);
    }
    return { candidatura: cdt, candidato, soBancoTalentos };
}

module.exports = {
    ETAPAS, ETAPAS_FINAIS, ETAPAS_ATIVAS, TIPOS_EVENTO, ORIGENS,
    normalizarEmail, notaAderencia, upsertCandidato, criarCandidatura, criarComCurriculo, vincularCurriculo, moverEtapa, registrarEvento, inserirEvento,
};
