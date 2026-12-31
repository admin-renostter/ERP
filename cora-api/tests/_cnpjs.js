'use strict';
// CNPJs validos (digitos verificadores certos) so para testes, um por indice. Gerados pela regra oficial do modulo 11.
const dv = (base) => {
    const calc = (b) => {
        const pesos = b.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
        const soma = b.split('').reduce((a, d, i) => a + Number(d) * pesos[i], 0);
        const r = soma % 11;
        return r < 2 ? 0 : 11 - r;
    };
    const d1 = calc(base);
    const d2 = calc(base + d1);
    return base + d1 + d2;
};
module.exports = Array.from({ length: 12 }, (_, i) => {
    const d = dv(String(10000000 + i * 7919).padStart(8, '0') + '0001');
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
});
