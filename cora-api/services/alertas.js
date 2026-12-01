/**
 * Alertas operacionais (Onda 0) — avisa a equipe por e-mail quando algo falha.
 *
 * Usado por: rotinas automáticas que falharam, erros não tratados do processo,
 * certificado HTTPS perto de vencer e webhooks com erro.
 *
 * Destino: ALERTAS_EMAIL (vírgulas para vários). Sem ele, usa CONTRATOS_AVISOS_EMAIL
 * e depois CHAMADOS_AVISOS_EMAIL. Sem nenhum, só registra no log.
 *
 * Limite: a mesma chave só gera um e-mail a cada ALERTAS_INTERVALO_MIN (padrão 60 min),
 * para uma falha repetida não lotar a caixa de entrada.
 */
const ultimos = new Map(); // chave -> { em: ms, repetidos: n }

let carteiro = (m) => require('./Mailer').enviarEmail(m);
function _usarMailer(f) { carteiro = f || ((m) => require('./Mailer').enviarEmail(m)); }
function _limpar() { ultimos.clear(); }

function destinatarios() {
    const v = process.env.ALERTAS_EMAIL || process.env.CONTRATOS_AVISOS_EMAIL || process.env.CHAMADOS_AVISOS_EMAIL || '';
    return v.split(',').map(s => s.trim()).filter(Boolean);
}

function intervaloMs() {
    const n = Number(process.env.ALERTAS_INTERVALO_MIN);
    return (Number.isFinite(n) && n >= 0 ? n : 60) * 60 * 1000;
}

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/**
 * Envia um alerta. Nunca lança erro (um alerta não pode derrubar quem o chamou).
 * @param {string} chave     identifica o tipo de falha (ex.: 'rotina:sla')
 * @param {string} titulo    assunto curto
 * @param {string} detalhe   o que aconteceu e o que fazer
 * @returns {Promise<{enviado:boolean, motivo?:string}>}
 */
async function alertar(chave, titulo, detalhe = '') {
    try {
        const agora = Date.now();
        const ant = ultimos.get(chave);
        if (ant && agora - ant.em < intervaloMs()) {
            ant.repetidos++;
            console.warn(`[alerta] ${titulo} (repetido, e-mail já enviado há pouco)`);
            return { enviado: false, motivo: 'limite' };
        }
        const repetidos = ant ? ant.repetidos : 0;
        ultimos.set(chave, { em: agora, repetidos: 0 });
        console.error(`[alerta] ${titulo} — ${String(detalhe).slice(0, 500)}`);

        const para = destinatarios();
        if (!para.length) return { enviado: false, motivo: 'sem_destinatario' };

        const ambiente = process.env.APP_PUBLIC_URL || process.env.CORA_ENV || 'ERP';
        const extra = repetidos ? `<p>Desde o último aviso, esta falha se repetiu ${repetidos} vez(es).</p>` : '';
        await carteiro({
            to: para.join(','),
            subject: `[ERP Renostter] Alerta: ${titulo}`.slice(0, 180),
            html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937">
<h2 style="color:#b42318;margin:0 0 12px">${esc(titulo)}</h2>
<pre style="white-space:pre-wrap;background:#f3f4f6;padding:12px;border-radius:6px">${esc(String(detalhe).slice(0, 4000))}</pre>
${extra}
<p style="color:#6b7280;font-size:12px">${esc(ambiente)} · ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</p>
</div>`,
            text: `${titulo}\n\n${detalhe}`,
        });
        return { enviado: true };
    } catch (e) {
        console.error('[alerta] não foi possível enviar o alerta:', e.message);
        return { enviado: false, motivo: 'erro' };
    }
}

/** Liga os alertas para erros não tratados do processo Node. */
function vigiarProcesso() {
    process.on('unhandledRejection', (motivo) => {
        const msg = motivo && motivo.stack ? motivo.stack : String(motivo);
        alertar('processo:unhandledRejection', 'Erro não tratado no servidor', msg);
    });
    process.on('uncaughtException', (err) => {
        console.error('[processo] exceção não tratada:', err);
        // Avisa e encerra: o PM2/systemd sobe o processo de novo em estado limpo.
        alertar('processo:uncaughtException', 'Servidor reiniciado após exceção não tratada', err && err.stack ? err.stack : String(err))
            .finally(() => setTimeout(() => process.exit(1), 1500));
    });
}

module.exports = { alertar, vigiarProcesso, destinatarios, _usarMailer, _limpar };
