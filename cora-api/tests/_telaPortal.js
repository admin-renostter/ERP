'use strict';
// A tela do portal do cliente (portal/index.html) foi dividida em 3 arquivos carregados em ordem (Fase 5).
// Os testes que liam js/pages/portal__index.js como arquivo unico leem o conjunto por aqui: o texto
// devolvido e o do arquivo original, sem os comentarios de cabecalho das partes 2 e 3.
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = [
    'portal__index.js',
    'portal__index-painel.js',
    'portal__index-assinatura.js',
];

function corpo(arq, i) {
    const texto = fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
    const nl = texto.includes('\r\n') ? '\r\n' : '\n';
    const linhas = texto.split(nl);
    linhas.pop(); // o arquivo termina com quebra de linha
    if (i > 0) linhas.shift(); // comentario de cabecalho da parte
    return linhas.join(nl);
}

// Texto da tela inteira, na ordem em que o navegador carrega as partes.
function lerTelaPortal() {
    return PARTES.map(corpo).join('\r\n') + '\r\n';
}

module.exports = { PARTES, lerTelaPortal, RAIZ };
