/* ==========================================================================
   api.js — Клиент к боевому серверу Голос Пасеки (iOS PWA + Веб-кабинет ПК)
   ========================================================================== */
(function (global) {
  const API_BASE = 'https://api.xn--80aeaajeaw1actmdbcbhk7au1hze.xn--p1ai/api';
  const INTERNAL_KEY = 'apiary_secret_2026';

  const STORAGE_TOKEN = 'av_jwt_token';
  const STORAGE_EMAIL = 'av_user_email';
  const STORAGE_UID = 'av_user_uid';
  const STORAGE_APIARY = 'av_active_apiary';

  // Fallback-хранилище в памяти на случай блокировки localStorage в WebView (MAX / Telegram)
  const memoryStore = {};

  function safeGet(key) {
    try {
      const val = localStorage.getItem(key);
      if (val !== null && val !== undefined) return val;
    } catch (_) {}
    return memoryStore[key] || '';
  }

  function safeSet(key, val) {
    memoryStore[key] = val || '';
    try {
      if (val) localStorage.setItem(key, val);
      else localStorage.removeItem(key);
    } catch (_) {}
  }

  function safeRemove(key) {
    delete memoryStore[key];
    try {
      localStorage.removeItem(key);
    } catch (_) {}
  }

  function detectPlatformMeta() {
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

    let deviceModel = 'Web Browser (PC)';
    if (isIOS) {
      const kind = /iPad/.test(ua) ? 'iPad' : 'iPhone';
      deviceModel = isStandalone ? `${kind} (iOS Home Screen PWA)` : `${kind} (iOS Safari)`;
    } else if (/Android/i.test(ua)) {
      deviceModel = isStandalone ? 'Android (PWA)' : 'Android (Browser)';
    } else if (/Macintosh/i.test(ua)) {
      deviceModel = 'Mac (Web Cabinet)';
    } else if (/Windows/i.test(ua)) {
      deviceModel = 'Windows PC (Web Cabinet)';
    }

    return {
      isIOS,
      isStandalone,
      appVersion: isIOS ? '2.1.0-iOS-PWA' : '2.1.0-Web',
      deviceModel
    };
  }

  function getSession() {
    return {
      token: safeGet(STORAGE_TOKEN),
      email: safeGet(STORAGE_EMAIL),
      uid: safeGet(STORAGE_UID),
      apiaryId: safeGet(STORAGE_APIARY)
    };
  }

  function saveSession({ token, email, uid, apiaryId }) {
    if (token !== undefined) safeSet(STORAGE_TOKEN, token);
    if (email !== undefined) safeSet(STORAGE_EMAIL, email);
    if (uid !== undefined) safeSet(STORAGE_UID, uid);
    if (apiaryId !== undefined) safeSet(STORAGE_APIARY, apiaryId);
  }

  function clearSession() {
    safeRemove(STORAGE_TOKEN);
    safeRemove(STORAGE_EMAIL);
    safeRemove(STORAGE_UID);
    safeRemove(STORAGE_APIARY);
  }

  async function tryRefreshToken() {
    const { token } = getSession();
    if (!token) return null;
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'X-Internal-Secret': INTERNAL_KEY
        }
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.token) {
        saveSession({ token: data.token });
        return data.token;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  async function request(path, options = {}, isRetry = false) {
    const { token } = getSession();
    const headers = Object.assign({ 'X-Internal-Secret': INTERNAL_KEY }, options.headers || {});
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const fetchOpts = {
      method: options.method || 'GET',
      headers,
      body: options.json !== undefined ? JSON.stringify(options.json) : options.body
    };

    const res = await fetch(`${API_BASE}${path}`, fetchOpts);

    if (res.status === 401 && !isRetry && !path.startsWith('/auth/')) {
      const newToken = await tryRefreshToken();
      if (newToken) {
        return request(path, options, true);
      }
    }

    if (options.expectBlob) {
      if (!res.ok) {
        let errText = 'Ошибка выгрузки файла';
        try {
          const errJson = await res.json();
          errText = errJson.error || errJson.message || errText;
        } catch (_) {}
        const err = new Error(errText);
        err.status = res.status;
        throw err;
      }
      return await res.blob();
    }

    let data = {};
    try {
      data = await res.json();
    } catch (_) {}

    if (!res.ok) {
      const err = new Error(data.error || data.message || `Ошибка сервера (${res.status})`);
      err.status = res.status;
      err.code = data.code;
      throw err;
    }

    return data;
  }

  async function reportSessionOpen() {
    const { uid, token } = getSession();
    if (!uid || !token || !navigator.onLine) return;
    const meta = detectPlatformMeta();
    const sessionId = crypto.randomUUID ? crypto.randomUUID() : ('sess_' + Date.now());
    try {
      await request('/telemetry/session-open', {
        method: 'POST',
        json: {
          id: sessionId,
          userId: uid,
          openedAt: new Date().toISOString(),
          appVersion: meta.appVersion,
          deviceModel: meta.deviceModel,
          networkType: navigator.connection?.effectiveType || 'web'
        }
      });
    } catch (_) {}
  }

  async function uploadAudioRecord({ id, apiaryId, mode, blob, fileName, localTimestamp }) {
    const fd = new FormData();
    fd.append('audio', blob, fileName || 'record.m4a');
    fd.append('apiary_id', apiaryId);
    fd.append('mode', mode || 'INSPECTION');
    fd.append('local_timestamp', localTimestamp || new Date().toISOString());

    return request('/records', {
      method: 'POST',
      headers: {
        'X-Client-Record-Id': id || (crypto.randomUUID ? crypto.randomUUID() : 'rec_' + Date.now()),
        'X-Local-Timestamp': localTimestamp || new Date().toISOString()
      },
      body: fd
    });
  }

  async function sendTextRecord({ apiaryId, mode, transcript, localTimestamp }) {
    return request('/records/text', {
      method: 'POST',
      json: {
        apiaryId,
        mode: mode || 'INSPECTION',
        transcript,
        localTimestamp: localTimestamp || new Date().toISOString()
      }
    });
  }

  global.ApiaryAPI = {
    API_BASE,
    detectPlatformMeta,
    getSession,
    saveSession,
    clearSession,
    request,
    reportSessionOpen,
    uploadAudioRecord,
    sendTextRecord
  };
})(window);
