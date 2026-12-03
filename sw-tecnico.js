/* Onda 3 - service worker do app do técnico (PWA).
 * Só cuida das telas do técnico e das consultas que ele usa em campo; o resto passa direto para a rede.
 *  - telas e arquivos estáticos do técnico: rede primeiro, cópia em cache para abrir sem internet;
 *  - GET /api/agenda/minha, /api/pmoc-visitas/...: rede primeiro, última resposta em cache como reserva.
 * POST/PATCH nunca passam pelo cache (a fila offline cuida deles em js/offline-tecnico.js).
 */
const VERSAO = 'tecnico-v4';
// tech/pergunte.html abre sem internet só para avisar que precisa de conexão (as respostas não ficam em cache)
const BASICOS = ['tech/agenda.html', 'tech/tickets.html', 'tech/pmoc-visita.html', 'tech/pergunte.html', 'css/global.css', 'js/tema.js', 'js/api-auth.js', 'js/csp-events.js',
    'js/offline-tecnico.js', 'js/pages/tech-agenda.js', 'js/pages/pmoc-visita.js', 'js/pages/tech-pergunte.js', 'manifest-tecnico.webmanifest', 'assets/icone-tecnico.svg'];

self.addEventListener('install', (ev) => {
    const base = self.registration.scope;
    ev.waitUntil(caches.open(VERSAO).then((c) => Promise.all(BASICOS.map((p) => c.add(base + p).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (ev) => {
    ev.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

function doTecnico(url) {
    const p = url.pathname;
    return /\/tech\/[^/]*\.html$/.test(p) || /\/(css|js|assets)\//.test(p) && !/\/admin\//.test(p) || /manifest-tecnico\.webmanifest$/.test(p)
        || /^\/api\/agenda\/minha/.test(p) || /^\/api\/pmoc-visitas\/(chamado|visita)\/[^/]+$/.test(p);
}

self.addEventListener('fetch', (ev) => {
    const req = ev.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin || !doTecnico(url)) return;
    ev.respondWith(fetch(req).then((r) => {
        if (r && r.ok) { const copia = r.clone(); caches.open(VERSAO).then((c) => c.put(req, copia)).catch(() => {}); }
        return r;
    }).catch(() => caches.match(req, { ignoreVary: true }).then((c) => c || (req.mode === 'navigate' ? caches.match(self.registration.scope + 'tech/agenda.html') : Response.error()))));
});
