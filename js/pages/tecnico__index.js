/* Extraido de tecnico/index.html por tools/csp-migrate.py (CSP sem unsafe-inline). */
/* ── gerado por tools/csp-migrate.py: nomes liberados para os data-on-* desta pagina ── */
;(function () {
  var s = window.__cspScope || (window.__cspScope = {});
  function def(n, g, st) { Object.defineProperty(s, n, { configurable: true, enumerable: true, get: g, set: st }); }
  def('$', function () { return typeof $ !== 'undefined' ? $ : undefined; }, function (v) { $ = v; });
  def('closeModal', function () { return typeof closeModal !== 'undefined' ? closeModal : undefined; }, function (v) { closeModal = v; });
  def('handleLogin', function () { return typeof handleLogin !== 'undefined' ? handleLogin : undefined; }, function (v) { handleLogin = v; });
  def('i', function () { return typeof i !== 'undefined' ? i : undefined; }, function (v) { i = v; });
  def('loadTarefas', function () { return typeof loadTarefas !== 'undefined' ? loadTarefas : undefined; }, function (v) { loadTarefas = v; });
  def('openExecModal', function () { return typeof openExecModal !== 'undefined' ? openExecModal : undefined; }, function (v) { openExecModal = v; });
  def('setClResult', function () { return typeof setClResult !== 'undefined' ? setClResult : undefined; }, function (v) { setClResult = v; });
  def('submitExec', function () { return typeof submitExec !== 'undefined' ? submitExec : undefined; }, function (v) { submitExec = v; });
  def('switchPage', function () { return typeof switchPage !== 'undefined' ? switchPage : undefined; }, function (v) { switchPage = v; });
  def('syncNow', function () { return typeof syncNow !== 'undefined' ? syncNow : undefined; }, function (v) { syncNow = v; });
})();
/* ── fim do bloco gerado ── */

// ─── State ───
const tecnicoId = localStorage.getItem('tecnicoId') || '';
const BASE = '/api';
let currentPage = 'tarefas';
let currentManut = null;
let isOnline = navigator.onLine;
let geoWatchId = null;
let lastGeoSync = null;
let pendingGeoQueue = []; // fila de localizações pendentes (offline)

// ─── Init ───
document.addEventListener('DOMContentLoaded', () => {
  // Register service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('service-worker.js')
      .then(reg => console.log('[PWA] SW registered'))
      .catch(e => console.warn('[PWA] SW registration failed:', e));
  }

  // Online/offline listeners
  window.addEventListener('online', () => { isOnline = true; updateOnlineStatus(); syncNow(); flushGeoQueue(); });
  window.addEventListener('offline', () => { isOnline = false; updateOnlineStatus(); });

  // Carrega fila pendente do localStorage
  try {
    const saved = localStorage.getItem('geoQueue');
    if (saved) pendingGeoQueue = JSON.parse(saved);
  } catch (_) { pendingGeoQueue = []; }

  // Resume session
  if (tecnicoId) {
    showApp(tecnicoId);
  } else {
    showLogin();
  }
});

// ─── Auth ───
function handleLogin() {
  const id = document.getElementById('tecnicoId').value.trim();
  if (!id) { toast('error', 'Informe seu nome ou ID'); return; }
  localStorage.setItem('tecnicoId', id);
  showApp(id);
}

function showLogin() {
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('appScreen').style.display = 'none';
}

function showApp(id) {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('appScreen').style.display = 'block';
  document.getElementById('tecnicoName').textContent = id;
  updateOnlineStatus();
  loadTarefas();
  loadHistorico();
  updatePendingCount();
  startGeolocation();
  // Flush qualquer fila pendente
  if (isOnline) flushGeoQueue();
}

// ─── Geolocalização ───
function startGeolocation() {
  if (!('geolocation' in navigator)) {
    console.warn('[Geo] API de geolocalização indisponível');
    updateGeoStatus('Indisponível');
    return;
  }

  // Permissão (silenciosa — PWA já foi autorizado no install)
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: 'geolocation' }).then(r => {
      if (r.state === 'denied') {
        updateGeoStatus('Permissão negada');
        console.warn('[Geo] Permissão negada pelo usuário');
      }
    }).catch(() => {});
  }

  // Watch position — high accuracy, atualiza a cada ~30s ou 50m
  geoWatchId = navigator.geolocation.watchPosition(
    onGeoSuccess,
    onGeoError,
    {
      enableHighAccuracy: true,
      timeout: 30000,
      maximumAge: 15000,
      distanceFilter: 25 // re-envia se moveu mais de 25m
    }
  );

  // Backup: reenvia a cada 60s mesmo parado (heartbeat de "ainda em campo")
  setInterval(sendHeartbeatGeo, 60000);
  updateGeoStatus('Rastreando...');
}

function onGeoSuccess(pos) {
  const data = {
    tecnicoId: localStorage.getItem('tecnicoId'),
    latitude: pos.coords.latitude,
    longitude: pos.coords.longitude,
    precisao: pos.coords.accuracy,
    speed: pos.coords.speed,
    heading: pos.coords.heading,
    batteryLevel: null, // preenchido depois
    appVersion: '1.0.0'
  };

  // Pega bateria (nem todos os browsers suportam)
  if (navigator.getBattery) {
    navigator.getBattery().then(b => {
      data.batteryLevel = Math.round(b.level * 100);
      sendGeoToServer(data);
    }).catch(() => sendGeoToServer(data));
  } else {
    sendGeoToServer(data);
  }

  // Geocoding reverso opcional (se o backend suportar)
  // Pega nome da rua/bairro via API leve (deixar para depois)
}

function onGeoError(err) {
  console.warn('[Geo] Erro:', err.message);
  if (err.code === 1) updateGeoStatus('Permissão negada');
  else if (err.code === 2) updateGeoStatus('Sem sinal GPS');
  else if (err.code === 3) updateGeoStatus('Timeout');
}

function sendHeartbeatGeo() {
  if (!('geolocation' in navigator)) return;
  navigator.geolocation.getCurrentPosition(
    pos => onGeoSuccess(pos),
    () => {},
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 }
  );
}

async function sendGeoToServer(data) {
  if (!data.tecnicoId) return;
  if (!isOnline) {
    pendingGeoQueue.push({ ...data, _ts: Date.now() });
    saveGeoQueue();
    return;
  }
  try {
    await api('/tecnico/localizacao', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    lastGeoSync = Date.now();
    updateGeoStatus('✓ Sincronizado ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
  } catch (e) {
    console.warn('[Geo] Falhou ao enviar, enfileirando:', e.message);
    pendingGeoQueue.push({ ...data, _ts: Date.now() });
    saveGeoQueue();
  }
}

function flushGeoQueue() {
  if (!pendingGeoQueue.length || !isOnline) return;
  const queue = [...pendingGeoQueue];
  pendingGeoQueue = [];
  saveGeoQueue();
  Promise.allSettled(queue.map(d => api('/tecnico/localizacao', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(d)
  }))).then(results => {
    const failed = results.filter(r => r.status === 'rejected').length;
    if (failed > 0) {
      // Recoloca na fila só os que falharam
      results.forEach((r, i) => {
        if (r.status === 'rejected') pendingGeoQueue.push(queue[i]);
      });
      saveGeoQueue();
    } else {
      lastGeoSync = Date.now();
      updateGeoStatus('✓ ' + pendingGeoQueue.length + ' localizações sincronizadas');
    }
  });
}

function saveGeoQueue() {
  // Limita a 500 pontos para não estourar localStorage
  if (pendingGeoQueue.length > 500) {
    pendingGeoQueue = pendingGeoQueue.slice(-500);
  }
  try { localStorage.setItem('geoQueue', JSON.stringify(pendingGeoQueue)); } catch (_) {}
}

function updateGeoStatus(msg) {
  const el = document.getElementById('geoStatus');
  if (el) el.textContent = msg;
}

// ─── Online status ───
function updateOnlineStatus() {
  const badge = document.getElementById('onlineBadge');
  const label = document.getElementById('onlineLabel');
  if (isOnline) {
    badge.className = 'online-badge on';
    label.textContent = 'Online';
  } else {
    badge.className = 'online-badge off';
    label.textContent = 'Offline';
  }
}

// ─── Navigation ───
function switchPage(page) {
  currentPage = page;
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  event?.currentTarget?.classList.add('active');
  document.querySelectorAll('[id^="page-"]').forEach(p => p.style.display = 'none');
  document.getElementById('page-' + page).style.display = 'block';
  if (page === 'tarefas') loadTarefas();
  if (page === 'agenda') loadAgenda();
  if (page === 'historico') loadHistorico();
}

// ─── API ───
async function api(path, opts = {}) {
  return Http.requisitar(opts.method || 'GET', BASE + path, opts.body);
}

