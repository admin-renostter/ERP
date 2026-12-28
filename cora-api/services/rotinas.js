/**
 * Rotinas automáticas com registro, trava e recuperação (Onda 0).
 *
 * - Registro: cada execução vira uma linha em rotinas_execucoes (início, fim, duração,
 *   status ok/erro/pulada, resultado resumido, erro).
 * - Trava: rotinas_lock impede que a mesma rotina rode duas vezes ao mesmo tempo
 *   (dois processos, reinício no meio, execução manual + agendada). A trava expira
 *   sozinha após `travaMin` minutos, caso o processo morra no meio.
 * - Recuperação: rotinas diárias que não rodaram com sucesso nas últimas 26 h
 *   (servidor fora do ar no horário, deploy, erro) são executadas na subida do
 *   servidor e a cada hora.
 * - Falha: avisa a equipe por services/alertas.js.
 */
const crypto = require('crypto');
const Alertas = require('./alertas');
const Config = require('../config');

const registradas = new Map(); // nome -> { fn, diaria, opts }
let dbPadrao = null;
function _db() { return dbPadrao || (dbPadrao = require('../db/provedor')); }
function _usarDb(db) { dbPadrao = db; }

const HORAS_RECUPERAR = () => Config.naoZero('ROTINAS_RECUPERAR_HORAS');

function resumo(r) {
    if (r === undefined) return null;
    try { return JSON.stringify(r).slice(0, 2000); } catch (_) { return String(r).slice(0, 2000); }
}

async function travar(db, nome, dono, travaMin) {
    const agora = Date.now();
    const row = await db.dbGet(
        `INSERT INTO rotinas_lock (nome, ate, dono) VALUES (?, ?, ?)
         ON CONFLICT (nome) DO UPDATE SET ate = EXCLUDED.ate, dono = EXCLUDED.dono
         WHERE rotinas_lock.ate < ?
         RETURNING nome`,
        [nome, agora + travaMin * 60000, dono, agora]);
    return !!row;
}

async function destravar(db, nome, dono) {
    try { await db.dbRun(`UPDATE rotinas_lock SET ate = 0 WHERE nome = ? AND dono = ?`, [nome, dono]); }
    catch (e) { console.warn(`[rotinas] não liberou a trava de ${nome}:`, e.message); }
}

/**
 * Executa uma rotina com trava e registro.
 * @returns {Promise<{status:'ok'|'erro'|'pulada', resultado?:any, erro?:string}>}
 */
async function executar(nome, fn, opts = {}) {
    const db = opts.db || _db();
    const dono = crypto.randomBytes(6).toString('hex');
    const travaMin = opts.travaMin || 30;
    let travou = false;
    try { travou = await travar(db, nome, dono, travaMin); }
    catch (e) {
        // Sem a tabela (banco antigo) ainda roda, só sem trava e sem registro.
        console.warn(`[rotinas] trava indisponível para ${nome}:`, e.message);
        try { return { status: 'ok', resultado: await fn(db) }; }
        catch (err) { await Alertas.alertar(`rotina:${nome}`, `Rotina "${nome}" falhou`, err.stack || err.message); return { status: 'erro', erro: err.message }; }
    }
    if (!travou) {
        console.log(`[rotinas] ${nome}: já está rodando em outro processo — pulada.`);
        return { status: 'pulada' };
    }

    const id = 'rx_' + crypto.randomBytes(8).toString('hex');
    const inicio = Date.now();
    await db.dbRun(
        `INSERT INTO rotinas_execucoes (id, nome, origem, inicio, status) VALUES (?, ?, ?, ?, 'rodando')`,
        [id, nome, opts.origem || 'agenda', inicio]).catch(() => {});
    try {
        const resultado = await fn(db);
        const fim = Date.now();
        await db.dbRun(
            `UPDATE rotinas_execucoes SET status = 'ok', fim = ?, duracao_ms = ?, resultado = ? WHERE id = ?`,
            [fim, fim - inicio, resumo(resultado), id]).catch(() => {});
        if (!opts.silenciosa || opts.silenciosa(resultado) === false) {
            console.log(`[rotinas] ${nome} ok em ${fim - inicio} ms`, resumo(resultado) || '');
        }
        return { status: 'ok', resultado };
    } catch (err) {
        const fim = Date.now();
        const msg = (err && (err.code || err.message)) || String(err);
        await db.dbRun(
            `UPDATE rotinas_execucoes SET status = 'erro', fim = ?, duracao_ms = ?, erro = ? WHERE id = ?`,
            [fim, fim - inicio, String(msg).slice(0, 2000), id]).catch(() => {});
        console.error(`[rotinas] ${nome} falhou:`, msg);
        await Alertas.alertar(`rotina:${nome}`, `Rotina "${nome}" falhou`,
            `${err && err.stack ? err.stack : msg}\n\nA rotina será tentada de novo no próximo horário${registradas.get(nome)?.diaria ? ' (ou na recuperação de hora em hora)' : ''}.`);
        return { status: 'erro', erro: msg };
    } finally {
        await destravar(db, nome, dono);
    }
}

/**
 * Agenda uma rotina no node-cron e a registra para recuperação.
 * @param {object} cron   módulo node-cron
 * @param {string} expr   expressão cron
 * @param {string} nome   nome único (aparece no painel e nos alertas)
 * @param {Function} fn   async (db) => resultado
 * @param {object} opts   { timezone, diaria, silenciosa(r)=>bool, travaMin }
 */
function agendar(cron, expr, nome, fn, opts = {}) {
    registradas.set(nome, { fn, diaria: !!opts.diaria, opts, expr });
    const cronOpts = opts.timezone ? { timezone: opts.timezone } : undefined;
    return cron.schedule(expr, () => { executar(nome, fn, opts).catch(() => {}); }, cronOpts);
}

/** Roda as rotinas diárias sem sucesso nas últimas N horas. */
async function recuperarAtrasadas(db = _db()) {
    const limite = Date.now() - HORAS_RECUPERAR() * 3600000;
    const rodadas = [];
    for (const [nome, r] of registradas) {
        if (!r.diaria) continue;
        try {
            const ult = await db.dbGet(
                `SELECT MAX(inicio) AS ultima, COUNT(*) AS total FROM rotinas_execucoes WHERE nome = ? AND status = 'ok'`, [nome]);
            const ultima = ult && ult.ultima != null ? Number(ult.ultima) : null;
            if (ultima === null) {
                // Primeira vez com registro: não dispara agora (evita e-mails fora de hora após o deploy).
                const qualquer = await db.dbGet(`SELECT COUNT(*) AS n FROM rotinas_execucoes WHERE nome = ?`, [nome]);
                if (!qualquer || Number(qualquer.n) === 0) {
                    await db.dbRun(
                        `INSERT INTO rotinas_execucoes (id, nome, origem, inicio, fim, duracao_ms, status, resultado) VALUES (?, ?, 'registro', ?, ?, 0, 'ok', ?)`,
                        ['rx_' + crypto.randomBytes(8).toString('hex'), nome, Date.now(), Date.now(), '"primeiro registro"']).catch(() => {});
                    continue;
                }
            }
            if (ultima !== null && ultima >= limite) continue;
            console.log(`[rotinas] ${nome}: sem sucesso nas últimas ${HORAS_RECUPERAR()} h — recuperando.`);
            const res = await executar(nome, r.fn, { ...r.opts, db, origem: 'recuperacao' });
            rodadas.push({ nome, status: res.status });
        } catch (e) {
            console.warn(`[rotinas] recuperação de ${nome} falhou:`, e.message);
        }
    }
    return rodadas;
}

/** Situação de cada rotina registrada (para o painel). */
async function situacao(db = _db()) {
    const lista = [];
    for (const [nome, r] of registradas) {
        const ult = await db.dbGet(
            `SELECT status, inicio, fim, duracao_ms, erro, resultado, origem FROM rotinas_execucoes
             WHERE nome = ? AND origem <> 'registro' ORDER BY inicio DESC LIMIT 1`, [nome]).catch(() => null);
        const ok = await db.dbGet(
            `SELECT MAX(inicio) AS em FROM rotinas_execucoes WHERE nome = ? AND status = 'ok' AND origem <> 'registro'`, [nome]).catch(() => null);
        const falhas = await db.dbGet(
            `SELECT COUNT(*) AS n FROM rotinas_execucoes WHERE nome = ? AND status = 'erro' AND inicio > ?`,
            [nome, Date.now() - 7 * 86400000]).catch(() => null);
        lista.push({
            nome, agenda: r.expr, diaria: r.diaria,
            ultima: ult ? { ...ult, inicio: Number(ult.inicio), fim: ult.fim != null ? Number(ult.fim) : null } : null,
            ultimo_sucesso: ok && ok.em != null ? Number(ok.em) : null,
            falhas_7d: falhas ? Number(falhas.n) : 0,
        });
    }
    return lista.sort((a, b) => a.nome.localeCompare(b.nome));
}

/** Liga a recuperação: 2 min após subir e depois de hora em hora. */
function iniciarRecuperacao() {
    if (Config.texto('ROTINAS_RECUPERACAO') === 'false') return;
    setTimeout(() => recuperarAtrasadas().catch(() => {}), 2 * 60000).unref();
    setInterval(() => recuperarAtrasadas().catch(() => {}), 60 * 60000).unref();
}

/** Apaga registros antigos (padrão 90 dias). */
async function limparAntigas(db = _db()) {
    const dias = Config.naoZero('ROTINAS_RETENCAO_DIAS');
    const r = await db.dbRun(`DELETE FROM rotinas_execucoes WHERE inicio < ?`, [Date.now() - dias * 86400000]);
    return { apagadas: r && r.changes || 0 };
}

function _limpar() { registradas.clear(); }

module.exports = { executar, agendar, recuperarAtrasadas, situacao, iniciarRecuperacao, limparAntigas, registradas, _usarDb, _limpar };
