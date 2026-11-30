/**
 * Relógio de SLA em horário comercial (São Paulo, UTC−3 fixo desde 2019):
 *   seg–sex 08h–18h, sábado 08h–12h, domingo e feriados nacionais fechados.
 * Feriados: 1/1, Sexta-feira Santa, 21/4, 1/5, 7/9, 12/10, 2/11, 15/11, 20/11, 25/12.
 * Prioridade Crítica usa horas corridas (corrido: true).
 */
const OFFSET_MS = 3 * 3600000; // SP = UTC−3
const H = 3600000;
const JORNADA = { 0: null, 1: [8, 18], 2: [8, 18], 3: [8, 18], 4: [8, 18], 5: [8, 18], 6: [8, 12] };
const FIXOS = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'];

function pascoa(ano) {
    const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
    return Date.UTC(ano, mes - 1, dia);
}
const cacheFeriados = new Map();
function feriados(ano) {
    if (!cacheFeriados.has(ano)) {
        const s = new Set(FIXOS.map((x) => `${ano}-${x}`));
        s.add(new Date(pascoa(ano) - 2 * 86400000).toISOString().slice(0, 10)); // Sexta-feira Santa
        cacheFeriados.set(ano, s);
    }
    return cacheFeriados.get(ano);
}

/** Janela [início, fim] (ms "locais") do dia que contém t local, ou null se fechado. */
function janela(tLocal) {
    const d = new Date(tLocal);
    const iso = d.toISOString().slice(0, 10);
    const j = JORNADA[d.getUTCDay()];
    if (!j || feriados(d.getUTCFullYear()).has(iso)) return null;
    const zero = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    return [zero + j[0] * H, zero + j[1] * H];
}
const proximoDia = (tLocal) => { const d = new Date(tLocal); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); };

/** Soma `horas` úteis a partir de `inicio` (Date). */
function somarHoras(inicio, horas, { corrido = false } = {}) {
    const ini = new Date(inicio).getTime();
    if (corrido) return new Date(ini + horas * H);
    let t = ini - OFFSET_MS;
    let resto = horas * H;
    for (let n = 0; n < 800; n++) {
        const j = janela(t);
        if (!j || t >= j[1]) { t = proximoDia(t); continue; }
        if (t < j[0]) t = j[0];
        const livre = j[1] - t;
        if (resto <= livre) return new Date(t + resto + OFFSET_MS);
        resto -= livre;
        t = proximoDia(t);
    }
    return new Date(t + OFFSET_MS);
}

/** Horas úteis entre a e b (Date). */
function horasEntre(a, b, { corrido = false } = {}) {
    let t = new Date(a).getTime(), fim = new Date(b).getTime();
    if (fim <= t) return 0;
    if (corrido) return (fim - t) / H;
    t -= OFFSET_MS; fim -= OFFSET_MS;
    let total = 0;
    for (let n = 0; n < 800 && t < fim; n++) {
        const j = janela(t);
        if (!j || t >= j[1]) { t = proximoDia(t); continue; }
        if (t < j[0]) t = j[0];
        if (t >= fim) break;
        total += Math.min(j[1], fim) - t;
        t = proximoDia(t);
    }
    return total / H;
}

module.exports = { somarHoras, horasEntre, feriados, pascoa, JORNADA };
