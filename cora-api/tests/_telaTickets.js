'use strict';
// A tela de chamados do escritorio (admin/tickets.html) foi dividida em 4 arquivos carregados em ordem
// (Fase 5). Os testes que liam js/pages/admin__tickets.js como arquivo unico leem o conjunto por aqui:
// o texto devolvido e o do arquivo original, sem os comentarios de cabecalho das partes 2 a 4.
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = [
    'admin__tickets.js',
    'admin__tickets-acoes.js',
    'admin__tickets-novo.js',
    'admin__tickets-pecas.js',
];

const PARTES_TECH = [
    'tech__tickets.js',
    'tech__tickets-acoes.js',
    'tech__tickets-ferramentas.js',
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
function lerTelaTickets() {
    return PARTES.map(corpo).join('\r\n') + '\r\n';
}

// Idem para a tela do tecnico (tech/tickets.html), dividida em 3 arquivos.
function lerTelaTechTickets() {
    return PARTES_TECH.map(corpo).join('\r\n') + '\r\n';
}

module.exports = { PARTES, PARTES_TECH, lerTelaTickets, lerTelaTechTickets, RAIZ };
