/* App do tecnico: banco offline (IndexedDB), sincronizacao, utilitarios, toast e mensagem do service worker. Parte 3 de 3; precisa ser a ultima. */
// ─── Offline DB ───
function openIDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('RenostterTec', 1);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('execucoes')) {
        db.createObjectStore('execucoes', { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveOfflineExecucao(manutId, payload) {
  const db = await openIDB();
  const tx = db.transaction('execucoes', 'readwrite');
  tx.objectStore('execucoes').add({ manutId, payload, synced: false, createdAt: new Date().toISOString() });
}

async function loadLocalExecucoes() {
  try {
    const db = await openIDB();
    const tx = db.transaction('execucoes', 'readonly');
    return new Promise((resolve, reject) => {
      const req = tx.objectStore('execucoes').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch { return []; }
}

async function updatePendingCount() {
  try {
    const items = await loadLocalExecucoes();
    const pending = items.filter(i => !i.synced).length;
    const el = document.getElementById('pendingCount');
    if (el) el.textContent = pending > 0 ? `${pending} pendente${pending > 1 ? 's' : ''}` : '';
    const syncBar = document.getElementById('syncBar');
    if (syncBar) syncBar.classList.toggle('hidden', pending === 0);
  } catch {}
}

async function syncNow() {
  if (!isOnline) { toast('error', 'Sem conexão.'); return; }
  try {
    const items = await loadLocalExecucoes();
    let synced = 0;
    for (const item of items) {
      if (item.synced) continue;
      try {
        await api(`/api/pmoc/manutencoes/${item.manutId}/executar`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item.payload)
        });
        // Mark as synced
        const db = await openIDB();
        const tx = db.transaction('execucoes', 'readwrite');
        const store = tx.objectStore('execucoes');
        item.synced = true;
        store.put(item);
        synced++;
      } catch(e) { console.warn('Sync failed for', item.id, e); }
    }
    if (synced > 0) {
      toast('success', `${synced} registro(s) sincronizado(s)!`);
      loadTarefas();
      loadHistorico();
    } else {
      toast('success', 'Tudo em dia!');
    }
    updatePendingCount();
  } catch(e) { toast('error', 'Erro na sincronização.'); }
}

// ─── Utils ───
function escHtml(s) { return s ? String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') : ''; }
function fmtDate(d) { if (!d) return '–'; try { return new Date(d).toLocaleDateString('pt-BR'); } catch { return '–'; } }
function isToday(d) { if (!d) return false; const t = new Date(d); const now = new Date(); return t.toDateString() === now.toDateString(); }
function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }
function toast(type, msg) {
  const t = document.getElementById('toast');
  t.className = 'toast ' + type + ' hidden';
  document.getElementById('toastMsg').textContent = msg;
  setTimeout(() => t.classList.remove('hidden'), 10);
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.add('hidden'), 4000);
}

// Message from service worker
if (navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data?.type === 'SYNC_SUCCESS') {
      toast('success', 'Manutenção sincronizada!');
      updatePendingCount();
      loadHistorico();
    }
  });
}
