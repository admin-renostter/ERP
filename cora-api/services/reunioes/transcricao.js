/**
 * Comercial integrado — Fase 2: transcrição do áudio da reunião NO PRÓPRIO SERVIDOR.
 *
 * Servidor Whisper compatível com a API da OpenAI (speaches, docker-compose.transcricao.yml), só na rede
 * interna erp-net: o áudio dos clientes não sai da VPS. Sem custo por uso.
 *   TRANSCRICAO_URL     padrão http://erp-transcricao:8000
 *   TRANSCRICAO_MODELO  padrão Systran/faster-whisper-small (multilíngue; "medium" erra menos e demora mais)
 *   TRANSCRICAO_TIMEOUT_MIN  padrão 45 (uma reunião de 1 h leva alguns minutos na CPU)
 */
const fs = require('fs');
const path = require('path');

let enviar = (url, opts) => fetch(url, opts);
function _usarFetch(f) { enviar = f || ((url, opts) => fetch(url, opts)); }

const base = () => String(process.env.TRANSCRICAO_URL || 'http://erp-transcricao:8000').replace(/\/+$/, '');
const modelo = () => process.env.TRANSCRICAO_MODELO || 'Systran/faster-whisper-small';
const prazoMs = () => Math.max(1, Number(process.env.TRANSCRICAO_TIMEOUT_MIN) || 45) * 60000;

/** Transcreve o arquivo e devolve o texto. Lança erro com mensagem legível se falhar. */
async function transcrever(caminho, { mime = 'audio/webm' } = {}) {
    const buf = await fs.promises.readFile(caminho);
    const fd = new FormData();
    fd.append('file', new Blob([buf], { type: mime }), path.basename(caminho));
    fd.append('model', modelo());
    fd.append('language', 'pt');
    fd.append('response_format', 'json');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), prazoMs());
    let r;
    try {
        r = await enviar(`${base()}/v1/audio/transcriptions`, { method: 'POST', body: fd, signal: ctl.signal });
    } catch (e) {
        throw new Error(e.name === 'AbortError' ? 'A transcrição passou do tempo máximo.' : `Serviço de transcrição fora do ar (${e.message}).`);
    } finally { clearTimeout(t); }
    const txt = await r.text().catch(() => '');
    if (!r.ok) throw new Error(`Serviço de transcrição respondeu ${r.status}: ${txt.slice(0, 200)}`);
    let texto = txt;
    try { const j = JSON.parse(txt); texto = j.text != null ? j.text : txt; } catch (_) { /* resposta em texto puro */ }
    texto = String(texto || '').trim();
    if (!texto) throw new Error('A transcrição voltou vazia (áudio sem fala ou corrompido).');
    return texto;
}

module.exports = { transcrever, _usarFetch };
