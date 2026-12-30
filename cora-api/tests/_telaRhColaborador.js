'use strict';
// A ficha do colaborador (admin/rh-colaborador.html) foi dividida em 2 arquivos carregados em ordem (Fase 5).
// Os testes que liam js/pages/admin__rh-colaborador.js como arquivo unico leem o conjunto por aqui: o texto
// devolvido e o do arquivo original, sem o comentario de cabecalho da parte 2.
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = [
    'admin__rh-colaborador.js',
    'admin__rh-colaborador-contrato.js',
];

function corpo(arq, i) {
    const texto = fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
    const nl = texto.includes('\r\n') ? '\r\n' : '\n';
    const linhas = texto.split(nl);
    linhas.pop(); // o arquivo termina com quebra de linha
    if (i > 0) linhas.shift(); // comentario de cabecalho da parte
    return linhas.join(nl);
}

// Texto da ficha inteira, na ordem em que o navegador carrega as partes.
function lerTelaRhColaborador() {
    return PARTES.map(corpo).join('\r\n') + '\r\n';
}

module.exports = { PARTES, lerTelaRhColaborador, RAIZ };
