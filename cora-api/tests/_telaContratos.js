'use strict';
// A tela de contratos (admin/contracts.html) foi dividida em 3 arquivos carregados em ordem (Fase 5).
// Os testes que liam js/pages/admin__contracts.js como arquivo unico leem o conjunto por aqui: o texto
// devolvido e o do arquivo original, sem os comentarios de cabecalho das partes 2 e 3.
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = [
    'admin__contracts.js',
    'admin__contracts-cadastro.js',
    'admin__contracts-renovacoes.js',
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
function lerTelaContratos() {
    return PARTES.map(corpo).join('\r\n') + '\r\n';
}

module.exports = { PARTES, lerTelaContratos, RAIZ };
