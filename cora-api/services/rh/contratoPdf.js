/**
 * HTML simples (h1–h3, p, li, br, strong) → PDF A4 de várias páginas com pdf-lib (sem Chromium).
 * Fontes padrão (WinAnsi): caracteres fora dela são trocados para não quebrar a geração.
 */
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const limpar = (s) => [...String(s)].map((c) => (c.charCodeAt(0) <= 0xff || WIN_ANSI_EXTRA.has(c) ? c : (c === '→' ? '->' : '?'))).join('');
const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const decodificar = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m]).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

/** Blocos de texto: [{ tipo: 'h1'|'h2'|'p', texto }] */
function htmlParaBlocos(html) {
    const corpo = String(html || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<head[\s\S]*?<\/head>/gi, '');
    const blocos = [];
    const re = /<(h1|h2|h3|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let m;
    while ((m = re.exec(corpo))) {
        const tipo = m[1].toLowerCase() === 'h3' ? 'h2' : (m[1].toLowerCase() === 'li' ? 'p' : m[1].toLowerCase());
        const texto = decodificar(m[2].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t]+/g, ' ').trim();
        // item de lista (editor de contrato) sai com marcador
        if (texto) blocos.push({ tipo, texto: limpar(m[1].toLowerCase() === 'li' ? '• ' + texto : texto) });
    }
    if (!blocos.length) blocos.push({ tipo: 'p', texto: limpar(decodificar(corpo.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()) });
    return blocos;
}

function quebrar(texto, font, tamanho, largura) {
    const linhas = [];
    for (const paragrafo of texto.split('\n')) {
        let atual = '';
        for (const palavra of paragrafo.split(' ')) {
            const tentativa = atual ? atual + ' ' + palavra : palavra;
            if (font.widthOfTextAtSize(tentativa, tamanho) <= largura) atual = tentativa;
            else { if (atual) linhas.push(atual); atual = palavra; }
        }
        linhas.push(atual);
    }
    return linhas;
}

async function htmlParaPdf(html, { titulo = 'Contrato' } = {}) {
    const doc = await PDFDocument.create();
    doc.setTitle(limpar(titulo));
    doc.setProducer('Renostter ERP');
    const fonte = await doc.embedFont(StandardFonts.Helvetica);
    const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
    const [W, H, M] = [595.28, 841.89, 56];
    let pagina = doc.addPage([W, H]);
    let y = H - M;
    const novaPagina = () => { pagina = doc.addPage([W, H]); y = H - M; };
    for (const b of htmlParaBlocos(html)) {
        const [f, tam, antes, depois] = b.tipo === 'h1' ? [negrito, 14, 6, 10] : (b.tipo === 'h2' ? [negrito, 11.5, 10, 4] : [fonte, 10.5, 0, 8]);
        y -= antes;
        // título não fica sozinho no pé da página: precisa caber com ~3 linhas do texto seguinte
        if (b.tipo !== 'p' && y < M + tam + 3 * 10.5 * 1.4) novaPagina();
        for (const linha of quebrar(b.texto, f, tam, W - 2 * M)) {
            if (y < M + tam) novaPagina();
            const x = b.tipo === 'h1' ? (W - f.widthOfTextAtSize(linha, tam)) / 2 : M;
            pagina.drawText(linha, { x, y, size: tam, font: f, color: rgb(0.1, 0.1, 0.1) });
            y -= tam * 1.4;
        }
        y -= depois;
    }
    const paginas = doc.getPages();
    paginas.forEach((p, i) => p.drawText(`Página ${i + 1} de ${paginas.length}`, { x: W - M - 70, y: 28, size: 8, font: fonte, color: rgb(0.45, 0.45, 0.45) }));
    return Buffer.from(await doc.save());
}

module.exports = { htmlParaBlocos, htmlParaPdf };
