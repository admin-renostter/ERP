// CI: carregado com `node -r` antes do server.js. Anota todas as rotas registradas (método e caminho
// completo, incluindo o prefixo dos roteadores) e grava em $ROTAS_ARQUIVO 12 s depois da partida.
// Não muda nada no servidor: só observa Router.prototype.route/use.
const path = require('path');
const Router = require(require.resolve('router', { paths: [process.cwd()] }));
const roteadores = new Set();

const rotaOrig = Router.prototype.route;
Router.prototype.route = function (p) {
    const r = rotaOrig.call(this, p);
    roteadores.add(this);
    (this.__rotas = this.__rotas || []).push({ path: p, route: r });
    return r;
};
const useOrig = Router.prototype.use;
Router.prototype.use = function (...args) {
    const caminho = typeof args[0] === 'string' ? args[0] : '/';
    const fns = (typeof args[0] === 'string' ? args.slice(1) : args).flat();
    for (const f of fns) if (typeof f === 'function' && Array.isArray(f.stack)) {
        (f.__pais = f.__pais || []).push({ pai: this, caminho });
        roteadores.add(f);
    }
    return useOrig.apply(this, args);
};
function prefixos(r, prof = 0) {
    if (!r.__pais || !r.__pais.length || prof > 6) return [''];
    const out = [];
    for (const { pai, caminho } of r.__pais) for (const pp of prefixos(pai, prof + 1)) out.push(pp + (caminho === '/' ? '' : caminho));
    return out;
}
setTimeout(() => {
    const lista = [];
    for (const r of roteadores) for (const { path: p, route } of r.__rotas || []) {
        for (const pre of prefixos(r)) for (const m of Object.keys(route.methods || {})) lista.push({ m, p: (pre + p).replace(/\/+/g, '/') });
    }
    const arq = process.env.ROTAS_ARQUIVO || path.join(require('os').tmpdir(), 'rotas.json');
    require('fs').writeFileSync(arq, JSON.stringify(lista));
    console.log(`[rotas] ${lista.length} rotas anotadas em ${arq}`);
}, 12000).unref();
