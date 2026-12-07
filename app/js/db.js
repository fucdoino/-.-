/* ==========================================================================
   db.js — Офлайн-хранилище IndexedDB (кэш пасеки + очередь голосовых записей)
   ========================================================================== */
(function (global) {
  const DB_NAME = 'apiary_voice_pwa_db';
  const DB_VERSION = 1;

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('kv_cache')) {
          db.createObjectStore('kv_cache', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('pending_queue')) {
          const store = db.createObjectStore('pending_queue', { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function requestPersistentStorage() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        await navigator.storage.persist();
      }
    } catch (_) {}
  }

  async function setCache(key, value) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('kv_cache', 'readwrite');
        tx.objectStore('kv_cache').put({ key, value, updatedAt: Date.now() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      return false;
    }
  }

  async function getCache(key, fallback = null) {
    try {
      const db = await openDb();
      return await new Promise((resolve) => {
        const tx = db.transaction('kv_cache', 'readonly');
        const req = tx.objectStore('kv_cache').get(key);
        req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
        req.onerror = () => resolve(fallback);
      });
    } catch (_) {
      return fallback;
    }
  }

  async function enqueuePendingRecord(item) {
    const db = await openDb();
    const record = {
      id: item.id || (crypto.randomUUID ? crypto.randomUUID() : 'rec_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)),
      type: item.type || 'audio', // 'audio' | 'text'
      apiaryId: item.apiaryId,
      mode: item.mode || 'INSPECTION',
      blob: item.blob || null,
      fileName: item.fileName || 'record.m4a',
      mimeType: item.mimeType || 'audio/mp4',
      transcript: item.transcript || '',
      localTimestamp: item.localTimestamp || new Date().toISOString(),
      createdAt: Date.now()
    };
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('pending_queue', 'readwrite');
      tx.objectStore('pending_queue').put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function listPendingRecords() {
    try {
      const db = await openDb();
      return await new Promise((resolve) => {
        const tx = db.transaction('pending_queue', 'readonly');
        const req = tx.objectStore('pending_queue').getAll();
        req.onsuccess = () => {
          const items = Array.isArray(req.result) ? req.result : [];
          items.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
          resolve(items);
        };
        req.onerror = () => resolve([]);
      });
    } catch (_) {
      return [];
    }
  }

  async function removePendingRecord(id) {
    try {
      const db = await openDb();
      return await new Promise((resolve) => {
        const tx = db.transaction('pending_queue', 'readwrite');
        tx.objectStore('pending_queue').delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    } catch (_) {
      return false;
    }
  }

  async function clearAllData() {
    try {
      const db = await openDb();
      await new Promise((resolve) => {
        const tx = db.transaction(['kv_cache', 'pending_queue'], 'readwrite');
        tx.objectStore('kv_cache').clear();
        tx.objectStore('pending_queue').clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    } catch (_) {}
  }

  global.ApiaryDB = {
    requestPersistentStorage,
    setCache,
    getCache,
    enqueuePendingRecord,
    listPendingRecords,
    removePendingRecord,
    clearAllData
  };
})(window);
