/**
 * Reuniões em vídeo - Fase 1: agenda a reunião no Google Agenda com link do Google Meet.
 *
 * Usa credenciais PRÓPRIAS do ERP (OAuth com refresh token da conta Google que organiza as reuniões), lidas do
 * ambiente. Nada disso é gravado no banco nem aparece em log:
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN   obrigatórias
 *   GOOGLE_CALENDAR_ID                                             padrão "primary"
 * Sem as três primeiras, configurada() é falso e o ERP avisa na tela em vez de tentar agendar.
 *
 * O Google envia o convite por e-mail aos convidados (sendUpdates=all). A gravação automática do Meet e a busca
 * do vídeo ficam para a fase 2 (API do Meet, escopo meetings.space.settings).
 */
const Config = require('../../config');
let enviar = (url, opts) => fetch(url, opts);
function _usarFetch(f) { enviar = f || ((url, opts) => fetch(url, opts)); cache = { token: null, ate: 0 }; }

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AGENDA_URL = 'https://www.googleapis.com/calendar/v3/calendars';
const configurada = () => !!(Config.texto('GOOGLE_CLIENT_ID') && Config.texto('GOOGLE_CLIENT_SECRET') && Config.texto('GOOGLE_REFRESH_TOKEN'));
const agendaId = () => Config.texto('GOOGLE_CALENDAR_ID');
const FUSO = 'America/Sao_Paulo';

function erro(codigo, msg, status = 502) { return Object.assign(new Error(msg), { code: codigo, status }); }

let cache = { token: null, ate: 0 };

/** Token de acesso novo (vale ~1 h; reaproveitado enquanto não vence). */
async function tokenDeAcesso(agora = Date.now()) {
    if (cache.token && cache.ate - 60000 > agora) return cache.token;
    const corpo = new URLSearchParams({
        client_id: Config.bruto('GOOGLE_CLIENT_ID'), client_secret: Config.bruto('GOOGLE_CLIENT_SECRET'),
        refresh_token: Config.bruto('GOOGLE_REFRESH_TOKEN'), grant_type: 'refresh_token',
    });
    let r;
    try {
        r = await enviar(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: corpo.toString() });
    } catch (e) {
        throw erro('GOOGLE_FORA_DO_AR', 'Não consegui falar com o Google agora. Tente de novo em instantes.', 503);
    }
    const texto = await r.text().catch(() => '');
    let j = {};
    try { j = JSON.parse(texto); } catch (_) { j = {}; }
    if (!r.ok || !j.access_token) {
        if (j.error === 'invalid_grant') throw erro('GOOGLE_AUTORIZACAO', 'A autorização do Google venceu ou foi revogada. Refaça a autorização da conta do ERP.', 503);
        throw erro('GOOGLE_AUTORIZACAO', 'O Google recusou as credenciais do ERP. Confira o ID e a chave do aplicativo.', 503);
    }
    cache = { token: j.access_token, ate: agora + (Number(j.expires_in) || 3600) * 1000 };
    return cache.token;
}

async function chamar(metodo, url, corpo) {
    const token = await tokenDeAcesso();
    let r;
    try {
        r = await enviar(url, { method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
    } catch (e) {
        throw erro('GOOGLE_FORA_DO_AR', 'Não consegui falar com o Google agora. Tente de novo em instantes.', 503);
    }
    const texto = await r.text().catch(() => '');
    let j = {};
    try { j = texto ? JSON.parse(texto) : {}; } catch (_) { j = {}; }
    return { ok: r.ok, status: r.status, corpo: j };
}

const dois = (n) => String(n).padStart(2, '0');

/** Soma minutos a um horário de parede "AAAA-MM-DD" + "HH:MM" (São Paulo não tem horário de verão desde 2019). */
function somarMinutos(data, hora, minutos) {
    const [a, m, d] = data.split('-').map(Number);
    const [h, mi] = hora.split(':').map(Number);
    const t = new Date(Date.UTC(a, m - 1, d, h, mi + minutos));
    return `${t.getUTCFullYear()}-${dois(t.getUTCMonth() + 1)}-${dois(t.getUTCDate())}T${dois(t.getUTCHours())}:${dois(t.getUTCMinutes())}:00`;
}

/**
 * Cria o evento com link do Meet e convida os participantes.
 * @returns {{ eventoId, meetUrl, link }}
 */
async function criarEvento({ titulo, descricao, data, hora, duracaoMin, convidados = [], requestId }) {
    const corpo = {
        summary: titulo,
        description: descricao || undefined,
        start: { dateTime: `${data}T${hora}:00`, timeZone: FUSO },
        end: { dateTime: somarMinutos(data, hora, duracaoMin), timeZone: FUSO },
        attendees: convidados.map((email) => ({ email })),
        conferenceData: { createRequest: { requestId, conferenceSolutionKey: { type: 'hangoutsMeet' } } },
        reminders: { useDefault: true },
    };
    const url = `${AGENDA_URL}/${encodeURIComponent(agendaId())}/events?conferenceDataVersion=1&sendUpdates=all`;
    const r = await chamar('POST', url, corpo);
    if (!r.ok) {
        if (r.status === 401 || r.status === 403) throw erro('GOOGLE_PERMISSAO', 'A conta do Google do ERP não tem permissão para criar eventos na agenda escolhida.', 503);
        throw erro('GOOGLE_AGENDA', `O Google Agenda não aceitou o evento (código ${r.status}).`);
    }
    const meetUrl = r.corpo.hangoutLink
        || ((r.corpo.conferenceData && r.corpo.conferenceData.entryPoints) || []).filter((e) => e.entryPointType === 'video').map((e) => e.uri)[0]
        || null;
    if (!meetUrl) {
        await cancelarEvento(r.corpo.id).catch(() => {});
        throw erro('GOOGLE_SEM_MEET', 'O Google criou o evento mas não devolveu o link do Meet. O evento foi desfeito; tente de novo.');
    }
    return { eventoId: r.corpo.id, meetUrl, link: r.corpo.htmlLink || null };
}

/** Cancela o evento e avisa os convidados. Evento que já não existe conta como cancelado. */
async function cancelarEvento(eventoId) {
    if (!eventoId) return;
    const url = `${AGENDA_URL}/${encodeURIComponent(agendaId())}/events/${encodeURIComponent(eventoId)}?sendUpdates=all`;
    const r = await chamar('DELETE', url);
    if (!r.ok && ![404, 410].includes(r.status)) throw erro('GOOGLE_AGENDA', `O Google Agenda não cancelou o evento (código ${r.status}).`);
}

module.exports = { configurada, criarEvento, cancelarEvento, somarMinutos, _usarFetch };
