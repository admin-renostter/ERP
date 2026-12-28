'use strict';
/**
 * Quem escuta cada evento interno (Fase 2). Um ouvinte por dominio interessado, cada um com um id estavel
 * (aparece na auditoria quando falha). O barramento esta em services/eventos.js; quem publica nao conhece ninguem daqui.
 *
 *   chamado.resolvido -> contratos.visita_realizada: fecha a visita do chamado e gera o relatorio PMOC na hora
 *                        (a varredura diaria de visitas continua como rede de seguranca para o que for gravado fora do servidor)
 */
const Eventos = require('./eventos');
const Visitas = require('./contratos/visitas');

const OUVINTES = [
    {
        evento: 'chamado.resolvido',
        id: 'contratos.visita_realizada',
        fn: (fato, { db }) => Visitas.aoChamadoResolvido(db, fato),
    },
];

/** Registra os ouvintes que ainda nao estao no barramento. Pode ser chamada mais de uma vez. Devolve quantos registrou. */
function registrarOuvintes() {
    let novos = 0;
    for (const o of OUVINTES) {
        if (Eventos.ouvintesDe(o.evento).includes(o.id)) continue;
        Eventos.ouvir(o.evento, o.fn, { id: o.id });
        novos++;
    }
    return novos;
}

module.exports = { registrarOuvintes, OUVINTES };
