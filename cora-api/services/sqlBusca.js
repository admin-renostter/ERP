'use strict';
/**
 * Busca de texto sem acento e sem diferenciar maiusculas (Fase 4, PR 4.31). Usada pelo "Pergunte ao ERP" e pelas
 * consultas de dados dos dominios (clientes, chamados...), que montam o SQL com o mesmo `translate`.
 */
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const like = (s) => `%${semAcento(s).replace(/[%_]/g, '')}%`;
// busca sem acento e sem diferenciar maiúsculas (translate cobre os acentos do português)
const SEM_ACENTO_SQL = (col) => `lower(translate(COALESCE(${col}, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc'))`;

module.exports = { semAcento, like, SEM_ACENTO_SQL };
