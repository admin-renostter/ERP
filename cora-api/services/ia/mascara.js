/**
 * IA do ERP: dados pessoais nunca saem do ERP.
 * Antes de enviar ao provedor, troca nome, CPF/CNPJ, e-mail, telefone, CEP e endereço por
 * marcadores ([CLIENTE_1], [CPF_1]…); na volta, recoloca os valores originais.
 *
 *   const m = criarMascara({ nomes: [cliente.nome], enderecos: [cliente.endereco] });
 *   const seguro = m.mascarar(texto);          // vai para a IA
 *   const final = m.restaurar(respostaDaIA);   // volta para a tela
 */

const PADROES = [
    // ordem importa: CNPJ antes de CPF e de telefone
    ['EMAIL', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
    ['CNPJ', /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g],
    ['CPF', /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g],
    ['TELEFONE', /(?:\+?55[\s-]?)?\(?\b\d{2}\)?[\s-]?(?:9[\s-]?)?\d{4}[\s-]?\d{4}\b/g],
    ['CEP', /\b\d{5}-\d{3}\b/g],
];

const escaparRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normal = (s) => String(s || '').trim().replace(/\s+/g, ' ');

function criarMascara({ nomes = [], enderecos = [], extras = [] } = {}) {
    const valorPorMarcador = new Map();
    const marcadorPorValor = new Map();
    const contagem = {};

    function marcar(tipo, valor) {
        const chave = `${tipo}|${valor.toLowerCase()}`;
        if (marcadorPorValor.has(chave)) return marcadorPorValor.get(chave);
        contagem[tipo] = (contagem[tipo] || 0) + 1;
        const m = `[${tipo}_${contagem[tipo]}]`;
        marcadorPorValor.set(chave, m);
        valorPorMarcador.set(m, valor);
        return m;
    }

    // valores conhecidos (mais longos primeiro, para "Padaria Pão Dourado Ltda" vencer "Padaria")
    const conhecidos = [
        ...nomes.map((v) => ['CLIENTE', normal(v)]),
        ...enderecos.map((v) => ['ENDERECO', normal(v)]),
        ...extras.map((v) => ['DADO', normal(v)]),
    ].filter(([, v]) => v.length >= 3).sort((a, b) => b[1].length - a[1].length);

    function mascarar(texto) {
        let s = String(texto == null ? '' : texto);
        for (const [tipo, valor] of conhecidos) {
            s = s.replace(new RegExp(escaparRegex(valor), 'gi'), (achado) => marcar(tipo, achado));
        }
        for (const [tipo, re] of PADROES) {
            s = s.replace(re, (achado) => marcar(tipo, achado));
        }
        return s;
    }

    function restaurar(texto) {
        // aceita também "CLIENTE_1" sem colchetes e "[CLIENTE 1]", que alguns modelos devolvem
        return String(texto == null ? '' : texto).replace(/\[?\b([A-Z]{3,})[_ ](\d+)\b\]?/g, (achado, tipo, n) => {
            const m = `[${tipo}_${n}]`;
            return valorPorMarcador.has(m) ? valorPorMarcador.get(m) : achado;
        });
    }

    /** Restaura dentro de qualquer estrutura (resposta em JSON). */
    function restaurarTudo(v) {
        if (typeof v === 'string') return restaurar(v);
        if (Array.isArray(v)) return v.map(restaurarTudo);
        if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, restaurarTudo(x)]));
        return v;
    }

    return { mascarar, restaurar, restaurarTudo, get total() { return valorPorMarcador.size; } };
}

module.exports = { criarMascara };
