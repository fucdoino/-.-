/* ==========================================================================
   app.js — Основной контроллер «Голос Пасеки» (iOS PWA + Веб-кабинет ПК)
   Контур v2.1.0 • ООО «Правильное Пчеловодство», г. Пермь
   ========================================================================== */
(function () {
  'use strict';

  const state = {
    activeTab: 'voice',
    voiceMode: 'INSPECTION',
    hiveFilter: 'ALL',
    queenFilter: 'ALL',
    apiaries: [],
    activeApiaryId: '',
    hives: [],
    queens: [],
    batches: [],
    inspections: [],
    tasks: [],
    records: [],
    pendingQueue: [],
    subStatus: null,
    tariffs: [],
    team: null,
    legalProfile: null,
    karenciya: null,
    hiveTagStats: null,
    isSyncing: false,
    pollingTimers: {},
    unlockTapTime: 0
  };

  const BREED_LABELS = {
    CARNICA: 'Карника',
    BUCKFAST: 'Бакфаст',
    CARPATHIAN: 'Карпатка',
    MELLIFERA: 'Среднерусская',
    CAUCASIAN: 'Кавказская',
    LIGUSTICA: 'Итальянка',
    LOCAL: 'Местная',
    UNKNOWN: 'Не указана'
  };

  const QUEEN_STATUS_LABELS = {
    LAYING: 'Плодная (Сеет)',
    VIRGIN: 'Неплодная',
    QUEEN_CELL: 'Маточник',
    BANKED: 'В банке',
    MISSING: 'Без матки',
    LOST_DEAD: 'Погибла',
    SOLD: 'Продана',
    REPLACED: 'Заменена'
  };

  const MARK_COLORS = {
    WHITE: { label: 'Белая (1/6)', hex: '#F8FAFC', border: '#94A3B8' },
    YELLOW: { label: 'Жёлтая (2/7)', hex: '#FACC15', border: '#CA8A04' },
    RED: { label: 'Красная (3/8)', hex: '#EF4444', border: '#B91C1C' },
    GREEN: { label: 'Зелёная (4/9)', hex: '#22C55E', border: '#15803D' },
    BLUE: { label: 'Синяя (5/0)', hex: '#3B82F6', border: '#1D4ED8' },
    NONE: { label: 'Без метки', hex: '#E7E0D3', border: '#A8A29E' },
    UNKNOWN: { label: 'Неизвестно', hex: '#E7E0D3', border: '#A8A29E' }
  };

  const OBS_LABELS = {
    'repro.eggs_present': 'Засев (яйца)',
    'queen.laying_status': 'Яйцекладка матки',
    'queen.visual_status': 'Матка',
    'brood.pattern_quality': 'Качество расплода',
    'brood.frames_eggs': 'Рамок с засевом',
    'brood.frames_open': 'Открытый расплод (рам.)',
    'brood.frames_capped': 'Печатный расплод (рам.)',
    'swarm.queen_cells': 'Маточники',
    'swarm.risk_level': 'Роевой риск',
    'stores.level': 'Корма',
    'stores.honey_kg': 'Мёд (кг)',
    'stores.honey_frames': 'Медовых рамок',
    'stores.honey_supers': 'Магазинов',
    'varroa.level': 'Клещ варроа',
    'colony.strength': 'Сила семьи',
    'colony.temperament': 'Миролюбие',
    'hive.hygiene': 'Чистота улья',
    'hive.space_status': 'Место в гнезде'
  };

  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return esc(iso);
    return d.toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function fmtShortDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return esc(iso);
    return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  let toastTimer = null;
  function showToast(msg, durationMs = 3600) {
    const el = document.getElementById('toastBox');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
  }

  function openModal(html) {
    const bd = document.getElementById('modalBackdrop');
    const sheet = document.getElementById('modalSheet');
    sheet.innerHTML = html;
    bd.classList.remove('hidden');
  }

  function closeModal() {
    const bd = document.getElementById('modalBackdrop');
    bd.classList.add('hidden');
    document.getElementById('modalSheet').innerHTML = '';
  }

  // ── Регистрация Service Worker и мягкой плашки iOS ──
  function initPwaShell() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => {});
    }
    ApiaryDB.requestPersistentStorage();

    const meta = ApiaryAPI.detectPlatformMeta();
    const bannerDismissed = localStorage.getItem('av_ios_banner_dismissed') === '1';
    if (meta.isIOS && !meta.isStandalone && !bannerDismissed) {
      const banner = document.getElementById('iosInstallBanner');
      banner.classList.remove('hidden');
      document.getElementById('closeIosBannerBtn').onclick = () => {
        localStorage.setItem('av_ios_banner_dismissed', '1');
        banner.classList.add('hidden');
      };
    }

    window.addEventListener('online', () => {
      updateNetStrip();
      flushOfflineQueue();
    });
    window.addEventListener('offline', updateNetStrip);

    document.getElementById('syncNowStripBtn').onclick = () => flushOfflineQueue(true);
    document.getElementById('modalBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    });
  }

  async function updateNetStrip() {
    state.pendingQueue = await ApiaryDB.listPendingRecords();
    const strip = document.getElementById('netStatusStrip');
    const txt = document.getElementById('netStatusText');
    const btn = document.getElementById('syncNowStripBtn');

    if (!navigator.onLine) {
      strip.classList.remove('hidden');
      strip.classList.add('net-strip--offline');
      txt.textContent = state.pendingQueue.length > 0
        ? `Офлайн: в памяти сохранено записей для отправки — ${state.pendingQueue.length}`
        : 'Нет интернета: пасека доступна офлайн, записи сохранятся в память';
      btn.classList.add('hidden');
    } else if (state.pendingQueue.length > 0) {
      strip.classList.remove('hidden');
      strip.classList.remove('net-strip--offline');
      txt.textContent = `В очереди неотправленных записей: ${state.pendingQueue.length}`;
      btn.classList.remove('hidden');
    } else {
      strip.classList.add('hidden');
    }
  }

  async function flushOfflineQueue(manual = false) {
    if (!navigator.onLine || state.isSyncing) return;
    const queue = await ApiaryDB.listPendingRecords();
    if (queue.length === 0) {
      await updateNetStrip();
      return;
    }
    state.isSyncing = true;
    let sent = 0;
    for (const item of queue) {
      try {
        let res;
        if (item.type === 'text') {
          res = await ApiaryAPI.sendTextRecord({
            apiaryId: item.apiaryId || state.activeApiaryId || 'default',
            mode: item.mode,
            transcript: item.transcript,
            localTimestamp: item.localTimestamp
          });
        } else {
          res = await ApiaryAPI.uploadAudioRecord({
            id: item.id,
            apiaryId: item.apiaryId || state.activeApiaryId || 'default',
            mode: item.mode,
            blob: item.blob,
            fileName: item.fileName,
            localTimestamp: item.localTimestamp
          });
        }
        await ApiaryDB.removePendingRecord(item.id);
        sent++;
        if (res && res.recordId) {
          pollRecordUntilDone(res.recordId);
        }
      } catch (err) {
        if (err.status === 402) {
          await ApiaryDB.removePendingRecord(item.id);
          showToast(err.message || 'Лимит бесплатных запросов исчерпан');
        } else if (manual) {
          showToast('Не удалось отправить запись: ' + err.message);
        }
        break;
      }
    }
    state.isSyncing = false;
    await updateNetStrip();
    if (sent > 0) {
      showToast(`Отправлено записей из офлайн-очереди: ${sent}`);
      await loadApiaryData(false);
    }
  }

  // ── АВТОРИЗАЦИЯ И ВОССТАНОВЛЕНИЕ ПАРОЛЯ ──
  function setupAuthScreen() {
    let authMode = 'login';
    const authTabs = document.querySelectorAll('[data-auth-mode]');
    const authForm = document.getElementById('authForm');
    const resetForm = document.getElementById('resetForm');
    const nameWrap = document.getElementById('authNameWrap');
    const contactWrap = document.getElementById('authContactWrap');
    const submitBtn = document.getElementById('authSubmitBtn');
    const forgotWrap = document.getElementById('forgotLinkWrap');

    function applyAuthMode(mode) {
      authMode = mode;
      authTabs.forEach((b) => b.classList.toggle('active', b.dataset.authMode === mode));
      authForm.classList.remove('hidden');
      resetForm.classList.add('hidden');
      forgotWrap.classList.toggle('hidden', authMode !== 'login');
      nameWrap.classList.toggle('hidden', authMode !== 'register');
      contactWrap.classList.toggle('hidden', authMode !== 'register');
      submitBtn.textContent = authMode === 'login' ? 'Войти на пасеку' : 'Создать пасеку бесплатно';
    }

    authTabs.forEach((btn) => {
      btn.onclick = () => applyAuthMode(btn.dataset.authMode);
    });

    authForm.onsubmit = async (e) => {
      e.preventDefault();
      const email = document.getElementById('authEmail').value.trim();
      const password = document.getElementById('authPassword').value;
      const name = document.getElementById('authName').value.trim();
      const contactInfo = document.getElementById('authContact').value.trim();

      submitBtn.disabled = true;
      const prevTxt = submitBtn.textContent;
      submitBtn.textContent = 'Подключение...';
      let switchedToLogin = false;

      try {
        const endpoint = authMode === 'login' ? '/auth/login' : '/auth/register';
        const payload = authMode === 'login'
          ? { email, password }
          : { email, password, name, contactInfo };

        const data = await ApiaryAPI.request(endpoint, { method: 'POST', json: payload });
        ApiaryAPI.saveSession({
          token: data.token,
          email: email.toLowerCase(),
          uid: data.uid,
          apiaryId: data.apiaryId || ''
        });
        showToast(
          (authMode === 'login' || data.existingAccountLoggedIn)
            ? 'С возвращением на пасеку!'
            : 'Пасека успешно создана!'
        );
        await enterApp();
      } catch (err) {
        if (authMode === 'register' && err.status === 409) {
          applyAuthMode('login');
          switchedToLogin = true;
          showToast('Аккаунт с этим email уже создан — введите пароль для входа или восстановите его', 4500);
        } else {
          showToast(err.message || 'Ошибка авторизации');
        }
      } finally {
        submitBtn.disabled = false;
        if (!switchedToLogin) {
          submitBtn.textContent = authMode === 'login' ? 'Войти на пасеку' : 'Создать пасеку бесплатно';
        }
      }
    };

    let resetOtpSent = false;
    document.getElementById('forgotPassBtn').onclick = () => {
      authForm.classList.add('hidden');
      forgotWrap.classList.add('hidden');
      resetForm.classList.remove('hidden');
      resetOtpSent = false;
      document.getElementById('resetStep2').classList.add('hidden');
      document.getElementById('resetSubmitBtn').textContent = 'Получить код на почту';
      document.getElementById('resetEmail').value = document.getElementById('authEmail').value.trim();
    };

    document.getElementById('backToLoginBtn').onclick = () => {
      resetForm.classList.add('hidden');
      authForm.classList.remove('hidden');
      forgotWrap.classList.remove('hidden');
    };

    resetForm.onsubmit = async (e) => {
      e.preventDefault();
      const email = document.getElementById('resetEmail').value.trim();
      const rBtn = document.getElementById('resetSubmitBtn');
      rBtn.disabled = true;
      try {
        if (!resetOtpSent) {
          await ApiaryAPI.request('/auth/forgot-password', { method: 'POST', json: { email } });
          resetOtpSent = true;
          document.getElementById('resetStep2').classList.remove('hidden');
          rBtn.textContent = 'Сохранить новый пароль';
          showToast('6-значный код отправлен на вашу почту');
        } else {
          const otp = document.getElementById('resetOtp').value.trim();
          const newPassword = document.getElementById('resetNewPass').value;
          await ApiaryAPI.request('/auth/reset-password', {
            method: 'POST',
            json: { email, otp, newPassword }
          });
          showToast('Пароль обновлён! Теперь войдите с новым паролем.');
          document.getElementById('authEmail').value = email;
          document.getElementById('backToLoginBtn').click();
        }
      } catch (err) {
        showToast(err.message || 'Ошибка сброса пароля');
      } finally {
        rBtn.disabled = false;
      }
    };
  }

  // ── ВХОД В ОСНОВНУЮ ОБОЛОЧКУ ПРИЛОЖЕНИЯ ──
  async function enterApp() {
    document.getElementById('authScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');

    const sess = ApiaryAPI.getSession();
    document.getElementById('sidebarUserEmail').textContent = sess.email || '';

    ApiaryAPI.reportSessionOpen();

    // Проверка возврата после успешной оплаты ЮKassa (?paid=1)
    const params = new URLSearchParams(window.location.search);
    if (params.get('paid') === '1') {
      state.activeTab = 'cabinet';
      showToast('🎉 Оплата принята! Подписка активирована до 1 февраля 2028 г.', 5500);
      try {
        window.history.replaceState({}, '', '/app/');
      } catch (_) {}
    }

    bindShellEvents();
    await loadCachedFirst();
    renderActiveTab();
    await loadAllRemote();
    await flushOfflineQueue();
  }

  let shellBound = false;
  function bindShellEvents() {
    if (shellBound) return;
    shellBound = true;

    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.onclick = () => {
        state.activeTab = btn.dataset.tab;
        syncNavHighlight();
        renderActiveTab();
      };
    });

    document.getElementById('apiarySelect').onchange = async (e) => {
      state.activeApiaryId = e.target.value;
      ApiaryAPI.saveSession({ apiaryId: state.activeApiaryId });
      await loadCachedFirst();
      renderActiveTab();
      await loadApiaryData(true);
    };

    document.getElementById('newApiaryBtn').onclick = () => showCreateApiaryModal();
    document.getElementById('refreshAllBtn').onclick = async () => {
      showToast('Синхронизация с сервером...');
      await flushOfflineQueue();
      await loadAllRemote(true);
      showToast('Данные пасеки обновлены');
    };

    // Шторка «Карманный замок»
    document.getElementById('pocketModeBtn').onclick = openPocketCurtain;
    document.getElementById('pocketRecordBtn').onclick = () => toggleVoiceRecording(true);
    document.getElementById('unlockPocketBtn').onclick = () => {
      const now = Date.now();
      if (now - state.unlockTapTime < 900) {
        closePocketCurtain();
      } else {
        state.unlockTapTime = now;
        document.getElementById('pocketLastStatus').textContent = 'Нажмите ещё раз для разблокировки экрана';
      }
    };
  }

  function syncNavHighlight() {
    document.querySelectorAll('[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === state.activeTab);
    });
  }

  async function openPocketCurtain() {
    document.getElementById('pocketCurtain').classList.remove('hidden');
    document.getElementById('pocketLastStatus').textContent = 'Режим: Осмотр улья. Нажмите круг в центре для старта записи.';
    await ApiaryAudio.enableWakeLock();
  }

  async function closePocketCurtain() {
    if (ApiaryAudio.isRecording()) {
      await toggleVoiceRecording(true);
    }
    await ApiaryAudio.disableWakeLock();
    document.getElementById('pocketCurtain').classList.add('hidden');
  }

  // ── ЗАГРУЗКА ИЗ КЭША И С СЕРВЕРА ──
  async function loadCachedFirst() {
    const sess = ApiaryAPI.getSession();
    state.apiaries = await ApiaryDB.getCache('apiaries', []);
    state.activeApiaryId = sess.apiaryId || (state.apiaries[0]?.id || 'default');
    const prefix = `ap_${state.activeApiaryId}_`;
    state.hives = await ApiaryDB.getCache(prefix + 'hives', []);
    state.queens = await ApiaryDB.getCache(prefix + 'queens', []);
    state.batches = await ApiaryDB.getCache(prefix + 'batches', []);
    state.inspections = await ApiaryDB.getCache(prefix + 'inspections', []);
    state.tasks = await ApiaryDB.getCache(prefix + 'tasks', []);
    state.records = await ApiaryDB.getCache(prefix + 'records', []);
    state.subStatus = await ApiaryDB.getCache('subStatus', null);
    state.tariffs = await ApiaryDB.getCache('tariffs', []);
    state.legalProfile = await ApiaryDB.getCache(prefix + 'legalProfile', null);
    state.karenciya = await ApiaryDB.getCache(prefix + 'karenciya', null);
    state.pendingQueue = await ApiaryDB.listPendingRecords();
    renderApiarySelect();
    updateSidebarBadge();
  }

  async function loadAllRemote() {
    if (!navigator.onLine) {
      await updateNetStrip();
      return;
    }
    try {
      const [apRes, subRes, tarRes] = await Promise.allSettled([
        ApiaryAPI.request('/apiaries'),
        ApiaryAPI.request('/payments/subscription-status'),
        ApiaryAPI.request('/payments/tariffs')
      ]);

      if (apRes.status === 'fulfilled' && Array.isArray(apRes.value?.data)) {
        state.apiaries = apRes.value.data;
        await ApiaryDB.setCache('apiaries', state.apiaries);
        if (!state.activeApiaryId || !state.apiaries.some((a) => a.id === state.activeApiaryId)) {
          state.activeApiaryId = state.apiaries[0]?.id || 'default';
          ApiaryAPI.saveSession({ apiaryId: state.activeApiaryId });
        }
        renderApiarySelect();
      } else if (apRes.status === 'rejected' && apRes.reason?.status === 401) {
        handleLogout();
        return;
      }

      if (subRes.status === 'fulfilled' && subRes.value?.success) {
        state.subStatus = subRes.value;
        await ApiaryDB.setCache('subStatus', state.subStatus);
        updateSidebarBadge();
      }
      if (tarRes.status === 'fulfilled' && Array.isArray(tarRes.value?.tariffs)) {
        state.tariffs = tarRes.value.tariffs;
        await ApiaryDB.setCache('tariffs', state.tariffs);
      }

      await loadApiaryData(true);
    } catch (_) {}
    await updateNetStrip();
  }

  async function loadApiaryData(rerender = true) {
    if (!navigator.onLine) return;
    const apId = encodeURIComponent(state.activeApiaryId || 'default');
    const prefix = `ap_${state.activeApiaryId}_`;

    const [hRes, qRes, bRes, iRes, tRes, rRes, lRes] = await Promise.allSettled([
      ApiaryAPI.request(`/apiaries/${apId}/hives`),
      ApiaryAPI.request(`/apiaries/${apId}/queens`),
      ApiaryAPI.request(`/apiaries/${apId}/batches`),
      ApiaryAPI.request(`/apiaries/${apId}/inspections`),
      ApiaryAPI.request(`/apiaries/${apId}/tasks`),
      ApiaryAPI.request(`/apiaries/${apId}/records`),
      ApiaryAPI.request(`/apiaries/${apId}/legal-profile`)
    ]);

    if (hRes.status === 'fulfilled' && Array.isArray(hRes.value?.data)) {
      state.hives = hRes.value.data;
      await ApiaryDB.setCache(prefix + 'hives', state.hives);
    }
    if (qRes.status === 'fulfilled' && Array.isArray(qRes.value?.data)) {
      state.queens = qRes.value.data;
      await ApiaryDB.setCache(prefix + 'queens', state.queens);
    }
    if (bRes.status === 'fulfilled' && Array.isArray(bRes.value?.data)) {
      state.batches = bRes.value.data;
      await ApiaryDB.setCache(prefix + 'batches', state.batches);
    }
    if (iRes.status === 'fulfilled' && Array.isArray(iRes.value?.data)) {
      state.inspections = iRes.value.data;
      await ApiaryDB.setCache(prefix + 'inspections', state.inspections);
    }
    if (tRes.status === 'fulfilled' && Array.isArray(tRes.value?.data)) {
      state.tasks = tRes.value.data;
      await ApiaryDB.setCache(prefix + 'tasks', state.tasks);
    }
    if (rRes.status === 'fulfilled' && Array.isArray(rRes.value?.data)) {
      state.records = rRes.value.data;
      await ApiaryDB.setCache(prefix + 'records', state.records);
    }
    if (lRes.status === 'fulfilled' && lRes.value?.data) {
      state.legalProfile = lRes.value.data.legalProfile || null;
      state.karenciya = lRes.value.data.karenciya || null;
      state.hiveTagStats = lRes.value.data.hiveTagStats || null;
      await ApiaryDB.setCache(prefix + 'legalProfile', state.legalProfile);
      await ApiaryDB.setCache(prefix + 'karenciya', state.karenciya);
    }

    if (rerender) renderActiveTab();
  }

  function renderApiarySelect() {
    const sel = document.getElementById('apiarySelect');
    if (!sel) return;
    if (!state.apiaries.length) {
      sel.innerHTML = `<option value="default">Моя пасека</option>`;
      return;
    }
    sel.innerHTML = state.apiaries.map((a) =>
      `<option value="${esc(a.id)}" ${a.id === state.activeApiaryId ? 'selected' : ''}>🐝 ${esc(a.name)}</option>`
    ).join('');
  }

  function updateSidebarBadge() {
    const el = document.getElementById('sidebarTariffBadge');
    if (!el) return;
    if (!state.subStatus) {
      el.textContent = 'Тариф: Любитель';
      return;
    }
    el.textContent = state.subStatus.tariffName || 'Тариф: Любитель';
  }

  // ── ЗАПИСЬ ГОЛОСА И ОТПРАВКА / ОФЛАЙН-ОЧЕРЕДЬ ──
  async function toggleVoiceRecording(fromPocket = false) {
    const micBtn = document.getElementById('mainMicBtn');
    const timerEl = document.getElementById('voiceTimerBox');
    const pocketBtn = document.getElementById('pocketRecordBtn');
    const pocketLbl = document.getElementById('pocketMicLabel');
    const pocketTmr = document.getElementById('pocketTimer');
    const pocketSt = document.getElementById('pocketLastStatus');

    if (!ApiaryAudio.isRecording()) {
      try {
        await ApiaryAudio.startRecording((sec) => {
          const mm = String(Math.floor(sec / 60)).padStart(2, '0');
          const ss = String(sec % 60).padStart(2, '0');
          const tStr = `${mm}:${ss}`;
          if (timerEl) {
            timerEl.textContent = `● Идёт запись ${tStr}`;
            timerEl.classList.remove('hidden');
          }
          if (pocketTmr) pocketTmr.textContent = tStr;
        });

        if (micBtn) {
          micBtn.classList.add('recording');
          micBtn.innerHTML = `<span>⏹</span><span class="mic-button__lbl">СТОП</span>`;
        }
        if (pocketBtn) pocketBtn.classList.add('recording');
        if (pocketLbl) pocketLbl.textContent = 'ИДЁТ ЗАПИСЬ — СТОП';
        if (pocketSt) pocketSt.textContent = 'Диктуйте результаты осмотра...';
      } catch (err) {
        showToast(err.message || 'Нет доступа к микрофону');
      }
      return;
    }

    // Остановка записи
    if (micBtn) {
      micBtn.classList.remove('recording');
      micBtn.innerHTML = `<span>🎙</span><span class="mic-button__lbl">СКАЗАТЬ</span>`;
    }
    if (timerEl) timerEl.classList.add('hidden');
    if (pocketBtn) pocketBtn.classList.remove('recording');
    if (pocketLbl) pocketLbl.textContent = 'НАЖАТЬ ДЛЯ ЗАПИСИ';
    if (pocketTmr) pocketTmr.textContent = '';

    try {
      const rec = await ApiaryAudio.stopRecording();
      const recId = crypto.randomUUID ? crypto.randomUUID() : ('rec_' + Date.now());
      const ts = new Date().toISOString();
      const mode = fromPocket ? 'INSPECTION' : state.voiceMode;
      const apId = state.activeApiaryId || 'default';

      if (!navigator.onLine) {
        await ApiaryDB.enqueuePendingRecord({
          id: recId,
          type: 'audio',
          apiaryId: apId,
          mode,
          blob: rec.blob,
          fileName: rec.fileName,
          mimeType: rec.mimeType,
          localTimestamp: ts
        });
        await updateNetStrip();
        const msg = 'Сохранено в память устройства. Отправится автоматически при появлении сети.';
        showToast(msg);
        if (fromPocket && pocketSt) pocketSt.textContent = msg;
        ApiaryAudio.speakText('Осмотр сохранён в память');
        renderActiveTab();
        return;
      }

      if (fromPocket && pocketSt) pocketSt.textContent = 'Отправка записи...';
      showToast('Запись отправлена в обработку...');

      try {
        const res = await ApiaryAPI.uploadAudioRecord({
          id: recId,
          apiaryId: apId,
          mode,
          blob: rec.blob,
          fileName: rec.fileName,
          localTimestamp: ts
        });
        if (fromPocket && pocketSt) pocketSt.textContent = 'Обрабатывается секретарём...';
        if (res && res.recordId) {
          pollRecordUntilDone(res.recordId, fromPocket);
        }
        await loadApiaryData(true);
      } catch (netErr) {
        if (netErr.status === 402) {
          showToast(netErr.message);
          ApiaryAudio.speakText(netErr.message);
          return;
        }
        // Сбой мобильной сети в лесу -> сохраняем в офлайн-очередь без потери аудио!
        await ApiaryDB.enqueuePendingRecord({
          id: recId,
          type: 'audio',
          apiaryId: apId,
          mode,
          blob: rec.blob,
          fileName: rec.fileName,
          mimeType: rec.mimeType,
          localTimestamp: ts
        });
        await updateNetStrip();
        showToast('Слабая связь: запись сохранена в офлайн-очередь');
        ApiaryAudio.speakText('Слабая связь. Запись сохранена в память.');
      }
    } catch (stopErr) {
      showToast(stopErr.message || 'Запись отменена');
    }
  }

  async function submitTextCommand(text) {
    const clean = (text || '').trim();
    if (!clean) return;
    const apId = state.activeApiaryId || 'default';
    const ts = new Date().toISOString();

    if (!navigator.onLine) {
      await ApiaryDB.enqueuePendingRecord({
        type: 'text',
        apiaryId: apId,
        mode: state.voiceMode,
        transcript: clean,
        localTimestamp: ts
      });
      await updateNetStrip();
      showToast('Заметка сохранена офлайн и отправится при появлении сети');
      renderActiveTab();
      return;
    }

    try {
      showToast('Обрабатываю запрос...');
      const res = await ApiaryAPI.sendTextRecord({
        apiaryId: apId,
        mode: state.voiceMode,
        transcript: clean,
        localTimestamp: ts
      });
      if (res && res.recordId) {
        pollRecordUntilDone(res.recordId, false);
      }
      await loadApiaryData(true);
    } catch (err) {
      showToast(err.message || 'Ошибка отправки текста');
    }
  }

  function pollRecordUntilDone(recordId, fromPocket = false) {
    if (state.pollingTimers[recordId]) return;
    let attempts = 0;

    const check = async () => {
      attempts++;
      try {
        const res = await ApiaryAPI.request(`/records/${encodeURIComponent(recordId)}`);
        const rec = res?.data;
        if (!rec) {
          delete state.pollingTimers[recordId];
          await loadApiaryData(true);
          return;
        }

        const st = (rec.status || rec.processingStatus || '').toUpperCase();
        if (st === 'DONE' || st === 'COMPLETED' || st === 'NEEDS_CONFIRMATION' || st === 'ERROR') {
          delete state.pollingTimers[recordId];
          await loadAllRemote();

          const summary = formatRecordHumanAnswer(rec);
          const pocketSt = document.getElementById('pocketLastStatus');
          if (fromPocket && pocketSt) pocketSt.textContent = summary;

          if (st === 'ERROR') {
            showToast(summary || 'Не удалось разобрать запись');
          } else if (st === 'NEEDS_CONFIRMATION') {
            showToast('Требуется подтверждение операции');
            ApiaryAudio.speakText('Подтвердите операцию на экране');
          } else {
            showToast(summary.slice(0, 110));
            ApiaryAudio.speakText(summary);
          }
          return;
        }
      } catch (err) {
        if (err.status === 404) {
          delete state.pollingTimers[recordId];
          showToast('Номер улья или речь не распознаны — повторите чётче');
          await loadApiaryData(true);
          return;
        }
      }

      if (attempts < 26) {
        state.pollingTimers[recordId] = setTimeout(check, 2200);
      } else {
        delete state.pollingTimers[recordId];
      }
    };

    state.pollingTimers[recordId] = setTimeout(check, 2000);
  }

  function formatRecordHumanAnswer(rec) {
    const raw = rec.answer || '';
    const mode = (rec.mode || 'INSPECTION').toUpperCase();
    if (!raw) return 'Осмотр сохранён';

    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (typeof parsed === 'string') return parsed;
      if (mode === 'QUESTION' || mode === 'PLANNER') {
        return parsed.answer || parsed.clarifyingQuestion || parsed.advice || String(raw);
      }
      if (mode === 'MASTER') {
        return parsed.advice || 'Команда выполнена';
      }
      // INSPECTION
      const hNum = parsed.hiveNumber ?? rec.hiveNumber;
      if (hNum === -2) return 'Не услышал номер улья — укажите номер улья в карточке осмотра';
      const target = hNum === 0
        ? 'Вся пасека'
        : (hNum === -1 && Array.isArray(parsed.observations?.targetHives)
            ? `Ульи №${parsed.observations.targetHives.join(', ')}`
            : (hNum ? `Улей №${hNum}` : 'Осмотр'));
      const parts = [`${target}: осмотр сохранён.`];
      if (Array.isArray(parsed.doneTasks) && parsed.doneTasks.length) {
        parts.push(`Сделано: ${parsed.doneTasks.join(', ')}.`);
      }
      if (Array.isArray(parsed.plannedTasks) && parsed.plannedTasks.length) {
        parts.push(`План: ${parsed.plannedTasks.map((t) => t.text || t).join(', ')}.`);
      }
      return parts.join(' ');
    } catch (_) {
      return String(raw);
    }
  }

  // ── РЕНДЕР ВКЛАДОК ──
  function renderActiveTab() {
    syncNavHighlight();
    const container = document.getElementById('tabContainer');
    if (!container) return;

    switch (state.activeTab) {
      case 'voice':
        renderVoiceTab(container);
        break;
      case 'hives':
        renderHivesTab(container);
        break;
      case 'queens':
        renderQueensTab(container);
        break;
      case 'works':
        renderWorksTab(container);
        break;
      case 'cabinet':
        renderCabinetTab(container);
        break;
      default:
        renderVoiceTab(container);
    }
  }

  // ── ВКЛАДКА 1: ГОЛОСОВОЙ СЕКРЕТАРЬ ──
  function renderVoiceTab(container) {
    const modeHints = {
      INSPECTION: 'Пример: «Улей 14, матка сеет ровно, 5 рамок расплода, дал 2 литра сиропа, через неделю поставить магазин»',
      MASTER: 'Пример: «Добавь улей 12 с маткой карника» или «Добавь матку бакфаст в банк»',
      QUESTION: 'Пример: «Какие ульи на пасеке сейчас требуют внимания или без матки?»',
      PLANNER: 'Пример: «Цель на сезон — медосбор с липы и подсолнуха, пасека 50 семей, система Дадан»'
    };

    const ttsOn = ApiaryAudio.isTtsEnabled();
    const quotaInfo = state.subStatus && state.subStatus.monthlyAiLimit
      ? `Бесплатных запросов в этом месяце: <b>${state.subStatus.aiRequestsRemaining ?? 15} из ${state.subStatus.monthlyAiLimit}</b>`
      : `Голосовые запросы: <b>Безлимитно</b> (${esc(state.subStatus?.tariffName || 'Активный доступ')})`;

    const pendingConfirmations = state.records.filter((r) => (r.processingStatus || r.status) === 'NEEDS_CONFIRMATION');
    const unresolvedInspections = state.inspections.filter((i) => i.hiveNumber === -2);
    const recentRecords = state.records.slice(0, 12);

    container.innerHTML = `
      <div class="card voice-hero">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:12px;">
          <span style="font-size:13px; color:var(--ink-secondary);">${quotaInfo}</span>
          <button type="button" id="toggleTtsBtn" class="btn btn--sm btn--outline">
            ${ttsOn ? '🔊 Озвучка: Вкл' : '🔕 Озвучка: Выкл'}
          </button>
        </div>

        <div class="seg-control seg-control--4" id="voiceModeBar">
          <button type="button" class="seg-btn ${state.voiceMode === 'INSPECTION' ? 'active' : ''}" data-vmode="INSPECTION">🐝 Осмотр улья</button>
          <button type="button" class="seg-btn ${state.voiceMode === 'MASTER' ? 'active' : ''}" data-vmode="MASTER">🛠 Управление</button>
          <button type="button" class="seg-btn ${state.voiceMode === 'QUESTION' ? 'active' : ''}" data-vmode="QUESTION">💬 Вопрос</button>
          <button type="button" class="seg-btn ${state.voiceMode === 'PLANNER' ? 'active' : ''}" data-vmode="PLANNER">📅 План сезона</button>
        </div>

        <div id="voiceTimerBox" class="voice-timer hidden">● Идёт запись 00:00</div>

        <button type="button" id="mainMicBtn" class="mic-button ${ApiaryAudio.isRecording() ? 'recording' : ''}">
          <span>${ApiaryAudio.isRecording() ? '⏹' : '🎙'}</span>
          <span class="mic-button__lbl">${ApiaryAudio.isRecording() ? 'СТОП' : 'СКАЗАТЬ'}</span>
        </button>

        <p class="voice-hint">${esc(modeHints[state.voiceMode])}</p>

        <form id="textCmdForm" class="text-cmd-row">
          <input id="textCmdInput" type="text" class="input" placeholder="Или напишите текстом (режим «Слабый интернет»)...">
          <button type="submit" class="btn btn--primary">Отправить</button>
        </form>
      </div>

      ${pendingConfirmations.map((rec) => renderConfirmationCard(rec)).join('')}
      ${unresolvedInspections.map((ins) => renderUnresolvedInspectionCard(ins)).join('')}

      ${state.pendingQueue.length > 0 ? `
        <div class="card" style="border-color:#F59E0B; background:#FFFBEB;">
          <div class="card-header">
            <h2 class="section-title" style="font-size:17px;">⏳ Офлайн-очередь на отправку (${state.pendingQueue.length})</h2>
            <button type="button" id="flushQueueBtn" class="btn btn--sm btn--primary">Отправить</button>
          </div>
          ${state.pendingQueue.map((q) => `
            <div class="list-item" style="margin-bottom:6px;">
              <b>${q.type === 'text' ? 'Текст' : 'Голосовая запись'}</b> • Режим: ${esc(q.mode)} • ${fmtDate(q.localTimestamp)}
              ${q.transcript ? `<div style="font-size:14px; color:var(--ink-secondary); margin-top:4px;">«${esc(q.transcript)}»</div>` : ''}
            </div>
          `).join('')}
        </div>
      ` : ''}

      <div class="card">
        <div class="card-header">
          <h2 class="section-title">Последние ответы секретаря</h2>
          <span class="badge badge--neutral">${state.records.length} зап.</span>
        </div>
        ${recentRecords.length === 0
          ? `<div style="color:var(--ink-muted); padding:10px 0;">Пока нет записей. Нажмите на микрофон или напишите первую заметку выше.</div>`
          : recentRecords.map((r) => renderRecordItem(r)).join('')
        }
      </div>
    `;

    document.getElementById('toggleTtsBtn').onclick = () => {
      ApiaryAudio.setTtsEnabled(!ApiaryAudio.isTtsEnabled());
      renderVoiceTab(container);
    };

    document.querySelectorAll('[data-vmode]').forEach((btn) => {
      btn.onclick = () => {
        state.voiceMode = btn.dataset.vmode;
        renderVoiceTab(container);
      };
    });

    document.getElementById('mainMicBtn').onclick = () => toggleVoiceRecording(false);

    document.getElementById('textCmdForm').onsubmit = async (e) => {
      e.preventDefault();
      const inp = document.getElementById('textCmdInput');
      const val = inp.value;
      inp.value = '';
      await submitTextCommand(val);
    };

    const flushBtn = document.getElementById('flushQueueBtn');
    if (flushBtn) flushBtn.onclick = () => flushOfflineQueue(true);

    bindVoiceCardActions(container);
  }

  function renderConfirmationCard(rec) {
    let parsed = {};
    try { parsed = JSON.parse(rec.answer || '{}'); } catch (_) {}
    const cmds = Array.isArray(parsed.commands) ? parsed.commands : [];
    const desc = cmds.map((c) => `${c.action === 'DELETE_HIVE' ? `Удалить улей №${c.hiveNumber}` : c.action}`).join(', ');
    return `
      <div class="card" style="border:2px solid var(--red-700); background:#FFF8F9;">
        <div style="font-weight:800; color:var(--red-700); margin-bottom:6px;">⚠️ Подтвердите удаление</div>
        <div style="font-size:15px; margin-bottom:12px;">${esc(desc || parsed.advice || 'Опасная операция')}</div>
        <div style="display:flex; gap:10px;">
          <button type="button" class="btn btn--danger btn--sm" data-confirm-rec="${esc(rec.id)}">Подтвердить</button>
          <button type="button" class="btn btn--outline btn--sm" data-delete-rec="${esc(rec.id)}">Отменить</button>
        </div>
      </div>
    `;
  }

  function renderUnresolvedInspectionCard(ins) {
    return `
      <div class="card" style="border:2px solid #D97706; background:#FFFBEB;">
        <div style="font-weight:800; color:#B45309; margin-bottom:4px;">🐝 Уточните номер улья для осмотра</div>
        <div style="font-size:14px; color:var(--ink-secondary); margin-bottom:10px;">«${esc(ins.transcription || 'Текст осмотра')}»</div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <input type="text" class="input" style="max-width:200px; min-height:44px;" placeholder="№ улья (напр. 14 или 1,2,5)" data-spec-input="${esc(ins.id)}">
          <button type="button" class="btn btn--primary btn--sm" data-reprocess-ins="${esc(ins.id)}">Привязать к улью</button>
        </div>
      </div>
    `;
  }

  function renderRecordItem(r) {
    const st = (r.processingStatus || r.status || 'DONE').toUpperCase();
    const modeMap = { INSPECTION: '🐝 Осмотр', MASTER: '🛠 Управление', QUESTION: '💬 Вопрос', PLANNER: '📅 План' };
    const stBadge = st === 'PROCESSING'
      ? `<span class="badge badge--amber">⏳ В обработке...</span>`
      : (st === 'ERROR' ? `<span class="badge badge--red">Ошибка</span>` : `<span class="badge badge--green">Готово</span>`);
    const human = formatRecordHumanAnswer(r);

    return `
      <div class="list-item">
        <div class="list-item__top">
          <div>
            <span class="badge badge--neutral">${esc(modeMap[r.mode] || r.mode || 'Запись')}</span>
            ${stBadge}
          </div>
          <span style="font-size:12px; color:var(--ink-muted); font-weight:600;">${fmtDate(r.localTimestamp)}</span>
        </div>
        <div style="font-size:15px; font-weight:600; margin-top:6px; white-space:pre-line;">${esc(human)}</div>
        <div style="display:flex; gap:8px; margin-top:10px;">
          <button type="button" class="btn btn--sm btn--subtle" data-speak-text="${esc(human)}">🔊 Озвучить</button>
          ${st === 'ERROR' ? `<button type="button" class="btn btn--sm btn--outline" data-retry-rec="${esc(r.id)}">↻ Повторить</button>` : ''}
          <button type="button" class="btn btn--sm btn--outline" data-delete-rec="${esc(r.id)}" style="margin-left:auto; color:var(--ink-muted);">Удалить</button>
        </div>
      </div>
    `;
  }

  function bindVoiceCardActions(container) {
    container.querySelectorAll('[data-speak-text]').forEach((btn) => {
      btn.onclick = () => {
        ApiaryAudio.setTtsEnabled(true);
        ApiaryAudio.speakText(btn.dataset.speakText);
      };
    });

    container.querySelectorAll('[data-retry-rec]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.retryRec;
        try {
          await ApiaryAPI.request(`/records/${encodeURIComponent(id)}/retry`, { method: 'POST' });
          showToast('Запись отправлена на повторную обработку');
          pollRecordUntilDone(id);
          await loadApiaryData(true);
        } catch (err) {
          showToast(err.message);
        }
      };
    });

    container.querySelectorAll('[data-delete-rec]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.deleteRec;
        try {
          await ApiaryAPI.request(`/records/${encodeURIComponent(id)}`, { method: 'DELETE' });
          await loadApiaryData(true);
        } catch (err) {
          showToast(err.message);
        }
      };
    });

    container.querySelectorAll('[data-confirm-rec]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.confirmRec;
        const rec = state.records.find((x) => x.id === id);
        if (!rec) return;
        let parsed = {};
        try { parsed = JSON.parse(rec.answer || '{}'); } catch (_) {}
        try {
          await ApiaryAPI.request('/master/execute', {
            method: 'POST',
            json: {
              apiaryId: state.activeApiaryId || 'default',
              commands: parsed.commands || [],
              recordId: id
            }
          });
          showToast('Операция выполнена');
          await loadAllRemote();
        } catch (err) {
          showToast(err.message);
        }
      };
    });

    container.querySelectorAll('[data-reprocess-ins]').forEach((btn) => {
      btn.onclick = async () => {
        const insId = btn.dataset.reprocessIns;
        const inp = container.querySelector(`[data-spec-input="${insId}"]`);
        const spec = inp ? inp.value.trim() : '';
        if (!spec) return showToast('Введите номер улья');
        try {
          const apId = encodeURIComponent(state.activeApiaryId || 'default');
          await ApiaryAPI.request(`/apiaries/${apId}/inspections/${encodeURIComponent(insId)}/reprocess`, {
            method: 'POST',
            json: { targetHiveSpec: spec }
          });
          showToast('Осмотр успешно привязан к улью');
          await loadApiaryData(true);
        } catch (err) {
          showToast(err.message);
        }
      };
    });
  }

  // ── ВКЛАДКА 2: УЛЬИ И ПАСЕКА ──
  function classifyHiveColor(h) {
    const st = String(h.status || '').toUpperCase();
    const qs = String(h.queenStatus || h.queen_status || '').toUpperCase();
    if (st === 'RED' || st === 'ROSE' || st === 'DEAD' || qs === 'MISSING') return 'red';
    if (st === 'AMBER' || st === 'WEAK' || qs === 'VIRGIN' || qs === 'QUEEN_CELL') return 'amber';
    return 'green';
  }

  function renderHivesTab(container) {
    const total = state.hives.length;
    const redCnt = state.hives.filter((h) => classifyHiveColor(h) === 'red').length;
    const ambCnt = state.hives.filter((h) => classifyHiveColor(h) === 'amber').length;
    const grnCnt = total - redCnt - ambCnt;

    const filtered = state.hives.filter((h) => {
      const c = classifyHiveColor(h);
      const qs = String(h.queenStatus || '').toUpperCase();
      if (state.hiveFilter === 'ATTENTION') return c === 'amber' || c === 'red';
      if (state.hiveFilter === 'NO_QUEEN') return qs === 'MISSING';
      if (state.hiveFilter === 'OK') return c === 'green';
      if (state.hiveFilter === 'NUCLEUS') return String(h.type || '').toUpperCase() === 'NUCLEUS';
      return true;
    });

    container.innerHTML = `
      <div class="stats-row">
        <div class="stat-box">
          <div class="stat-box__val">${total}</div>
          <div class="stat-box__lbl">Всего ульев</div>
        </div>
        <div class="stat-box">
          <div class="stat-box__val" style="color:var(--green-700);">${grnCnt}</div>
          <div class="stat-box__lbl">В норме</div>
        </div>
        <div class="stat-box">
          <div class="stat-box__val" style="color:var(--amber-700);">${ambCnt}</div>
          <div class="stat-box__lbl">Внимание</div>
        </div>
        <div class="stat-box">
          <div class="stat-box__val" style="color:var(--red-700);">${redCnt}</div>
          <div class="stat-box__lbl">Без матки / Крит.</div>
        </div>
      </div>

      <div class="card-header" style="margin-bottom:10px; gap:8px; flex-wrap:wrap;">
        <h2 class="section-title">Реестр ульев</h2>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" id="batchUnsmModalBtn" class="btn btn--outline btn--sm">🏷 Бирки RU2...</button>
          <button type="button" id="addHivesModalBtn" class="btn btn--primary btn--sm">+ Добавить ульи</button>
        </div>
      </div>

      <div class="chips-row">
        <button type="button" class="chip ${state.hiveFilter === 'ALL' ? 'active' : ''}" data-hfilter="ALL">Все (${total})</button>
        <button type="button" class="chip ${state.hiveFilter === 'ATTENTION' ? 'active' : ''}" data-hfilter="ATTENTION">⚠️ Внимание (${ambCnt + redCnt})</button>
        <button type="button" class="chip ${state.hiveFilter === 'NO_QUEEN' ? 'active' : ''}" data-hfilter="NO_QUEEN">👑 Без матки</button>
        <button type="button" class="chip ${state.hiveFilter === 'OK' ? 'active' : ''}" data-hfilter="OK">✅ ОК (${grnCnt})</button>
        <button type="button" class="chip ${state.hiveFilter === 'NUCLEUS' ? 'active' : ''}" data-hfilter="NUCLEUS">⬢ Нуклеусы</button>
      </div>

      ${filtered.length === 0 ? `
        <div class="card" style="text-align:center; padding:28px 16px;">
          <div style="font-size:36px; margin-bottom:8px;">🐝</div>
          <div style="font-weight:800; font-size:17px; margin-bottom:6px;">Ульи ещё не добавлены</div>
          <div style="color:var(--ink-secondary); font-size:14px; margin-bottom:16px;">Добавьте один улей или сразу всю пасеку диапазоном (например, с №1 по №50) за одно нажатие.</div>
          <button type="button" id="emptyAddHivesBtn" class="btn btn--primary">+ Добавить ульи на пасеку</button>
        </div>
      ` : `
        <div class="hives-grid">
          ${filtered.map((h) => renderHiveTile(h)).join('')}
        </div>
      `}
    `;

    container.querySelectorAll('[data-hfilter]').forEach((b) => {
      b.onclick = () => {
        state.hiveFilter = b.dataset.hfilter;
        renderHivesTab(container);
      };
    });

    document.getElementById('addHivesModalBtn').onclick = showAddHivesModal;
    document.getElementById('batchUnsmModalBtn').onclick = showBatchUnsmModal;
    const emptyBtn = document.getElementById('emptyAddHivesBtn');
    if (emptyBtn) emptyBtn.onclick = showAddHivesModal;

    container.querySelectorAll('[data-open-hive]').forEach((tile) => {
      tile.onclick = () => showHiveDetailModal(parseInt(tile.dataset.openHive, 10));
    });
  }

  function renderHiveTile(h) {
    const c = classifyHiveColor(h);
    const q = state.queens.find((x) => Number(x.hiveNumber) === Number(h.hiveNumber));
    const qs = h.queenStatus || q?.status || 'LAYING';
    const breedStr = q && q.breed && q.breed !== 'UNKNOWN' ? BREED_LABELS[q.breed] || q.breed : '';
    const mark = q && q.markColor && MARK_COLORS[q.markColor] ? MARK_COLORS[q.markColor] : null;
    const isNuc = String(h.type || '').toUpperCase() === 'NUCLEUS';

    return `
      <button type="button" class="hive-tile hive-tile--${c}" data-open-hive="${esc(h.hiveNumber)}">
        <div class="hive-tile__num">
          <span>${isNuc ? '⬢ ' : ''}№${esc(h.hiveNumber)}</span>
          ${mark && q.markColor !== 'NONE' && q.markColor !== 'UNKNOWN'
            ? `<span title="${esc(mark.label)}" style="width:16px;height:16px;border-radius:50%;background:${mark.hex};border:2px solid ${mark.border};display:inline-block;"></span>`
            : ''}
        </div>
        <div class="hive-tile__meta">
          ${qs === 'MISSING' ? '<span style="color:var(--red-700);font-weight:800;">👑 Без матки</span>' : esc(QUEEN_STATUS_LABELS[qs] || 'Матка есть')}
          ${breedStr ? ` • ${esc(breedStr)}` : ''}
        </div>
        ${(h.color || h.locationNote) ? `<div style="font-size:12px; color:var(--ink-muted);">📍 ${esc([h.color, h.locationNote].filter(Boolean).join(' • '))}</div>` : ''}
        ${h.unsmCode ? `<div class="unsm-pill">🏷 ${esc(h.unsmCode)}</div>` : ''}
        <div style="font-size:11px; color:var(--ink-muted); margin-top:auto;">
          Осмотр: ${h.lastInspectionDate ? fmtShortDate(h.lastInspectionDate) : 'нет'}
        </div>
      </button>
    `;
  }

  function showAddHivesModal() {
    openModal(`
      <div class="card-header">
        <h3 class="section-title">Добавить ульи</h3>
        <button type="button" class="btn btn--sm btn--subtle" id="closeModalX">✕</button>
      </div>

      <div class="seg-control" id="addHiveModeSeg">
        <button type="button" class="seg-btn active" data-ahmode="single">Один улей</button>
        <button type="button" class="seg-btn" data-ahmode="range">Пакетно (с № по №)</button>
      </div>

      <form id="addHiveForm">
        <div id="singleHiveFields">
          <div class="field">
            <label>Номер улья</label>
            <input type="number" id="ahNum" class="input" min="1" max="9999" value="${(state.hives.reduce((m, h) => Math.max(m, h.hiveNumber || 0), 0) || 0) + 1}">
          </div>
          <div class="field">
            <label>Цвет или ориентир (необязательно)</label>
            <input type="text" id="ahLandmark" class="input" placeholder="Напр. Синий у яблони, Ряд 2">
          </div>
        </div>

        <div id="rangeHiveFields" class="hidden">
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
            <div class="field">
              <label>С номера</label>
              <input type="number" id="ahFrom" class="input" min="1" max="9999" value="1">
            </div>
            <div class="field">
              <label>По номер</label>
              <input type="number" id="ahTo" class="input" min="1" max="9999" value="20">
            </div>
          </div>
        </div>

        <div class="field">
          <label>Порода матки по умолчанию</label>
          <select id="ahBreed" class="input">
            <option value="UNKNOWN">Не указывать</option>
            <option value="CARNICA">Карника</option>
            <option value="BUCKFAST">Бакфаст</option>
            <option value="CARPATHIAN">Карпатка</option>
            <option value="MELLIFERA">Среднерусская</option>
            <option value="CAUCASIAN">Кавказская</option>
            <option value="LOCAL">Местная</option>
          </select>
        </div>

        <button type="submit" id="ahSubmitBtn" class="btn btn--primary btn--full">Сохранить на пасеке</button>
      </form>
    `);

    document.getElementById('closeModalX').onclick = closeModal;
    let mode = 'single';
    document.querySelectorAll('[data-ahmode]').forEach((b) => {
      b.onclick = () => {
        mode = b.dataset.ahmode;
        document.querySelectorAll('[data-ahmode]').forEach((x) => x.classList.toggle('active', x === b));
        document.getElementById('singleHiveFields').classList.toggle('hidden', mode !== 'single');
        document.getElementById('rangeHiveFields').classList.toggle('hidden', mode !== 'range');
      };
    });

    document.getElementById('addHiveForm').onsubmit = async (e) => {
      e.preventDefault();
      const breed = document.getElementById('ahBreed').value;
      const commands = [];
      if (mode === 'single') {
        const num = parseInt(document.getElementById('ahNum').value, 10);
        const lm = document.getElementById('ahLandmark').value.trim();
        if (!num || num < 1) return showToast('Укажите корректный номер улья');
        commands.push({
          action: 'CREATE_HIVE',
          hiveNumber: num,
          status: 'ACTIVE',
          breed: breed !== 'UNKNOWN' ? breed : undefined,
          queenStatus: 'LAYING',
          force: true
        });
        if (lm) {
          commands.push({ action: 'UPDATE_HIVE_LANDMARK', hiveNumber: num, locationNote: lm });
        }
      } else {
        const from = parseInt(document.getElementById('ahFrom').value, 10);
        const to = parseInt(document.getElementById('ahTo').value, 10);
        if (!from || !to || to < from || (to - from + 1) > 200) {
          return showToast('Укажите диапазон от 1 до 200 ульев за раз');
        }
        const maxAllowed = state.subStatus?.maxHives || 10;
        if (state.hives.length + (to - from + 1) > maxAllowed) {
          return showToast(`На вашем тарифе доступно до ${maxAllowed} ульев. Расширьте тариф во вкладке «Кабинет».`);
        }
        for (let n = from; n <= to; n++) {
          commands.push({
            action: 'CREATE_HIVE',
            hiveNumber: n,
            status: 'ACTIVE',
            breed: breed !== 'UNKNOWN' ? breed : undefined,
            queenStatus: 'LAYING',
            force: true
          });
        }
      }

      const btn = document.getElementById('ahSubmitBtn');
      btn.disabled = true;
      btn.textContent = 'Создаём ульи...';
      try {
        await ApiaryAPI.request('/master/execute', {
          method: 'POST',
          json: { apiaryId: state.activeApiaryId || 'default', commands }
        });
        closeModal();
        showToast('Ульи добавлены на пасеку');
        await loadAllRemote();
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
        btn.textContent = 'Сохранить на пасеке';
      }
    };
  }

  function showHiveDetailModal(hiveNumber) {
    const hive = state.hives.find((h) => Number(h.hiveNumber) === Number(hiveNumber));
    if (!hive) return;
    const queen = state.queens.find((q) => Number(q.hiveNumber) === Number(hiveNumber));
    const hiveInspections = state.inspections.filter((i) => Number(i.hiveNumber) === Number(hiveNumber) || Number(i.hiveNumber) === 0);

    openModal(`
      <div class="card-header">
        <h3 class="section-title">🐝 Улей №${esc(hiveNumber)}</h3>
        <button type="button" class="btn btn--sm btn--subtle" id="closeHiveModalBtn">✕</button>
      </div>

      <div class="list-item" style="background:var(--bg-paper);">
        <div style="font-weight:800; margin-bottom:4px;">👑 Матка в улье</div>
        <div style="font-size:14px; color:var(--ink-secondary);">
          ${queen
            ? `${esc(QUEEN_STATUS_LABELS[queen.status] || queen.status)} • Порода: <b>${esc(BREED_LABELS[queen.breed] || queen.breed)}</b> ${queen.year ? `(${esc(queen.year)} г.)` : ''} ${queen.line ? `• Линия: ${esc(queen.line)}` : ''}`
            : (hive.queenStatus === 'MISSING' ? '<b style="color:var(--red-700);">Без матки!</b>' : 'Паспорт матки не заполнен')
          }
        </div>
        <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn--sm btn--outline" id="editHiveQueenBtn">✏️ Паспорт матки</button>
          <button type="button" class="btn btn--sm btn--outline" id="exportSingleHiveBtn">📥 История улья (.xlsx)</button>
        </div>
      </div>

      <form id="hiveMetaForm" style="margin-bottom:14px;">
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <div class="field" style="margin-bottom:8px;">
            <label>Цвет корпуса</label>
            <input type="text" id="hmColor" class="input" value="${esc(hive.color || '')}" placeholder="Жёлтый, Синий...">
          </div>
          <div class="field" style="margin-bottom:8px;">
            <label>Ориентир / Ряд</label>
            <input type="text" id="hmNote" class="input" value="${esc(hive.locationNote || '')}" placeholder="Ряд 1, у липы">
          </div>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <div class="field" style="margin-bottom:8px;">
            <label>УНСМ Хорриот (RU2...)</label>
            <input type="text" id="hmUnsm" class="input" value="${esc(hive.unsmCode || '')}" placeholder="RU20000001">
          </div>
          <div class="field" style="margin-bottom:8px;">
            <label>Дата заселения / учёта</label>
            <input type="date" id="hmPopDate" class="input" value="${esc(hive.populatedDate || '')}">
          </div>
        </div>
        <button type="submit" class="btn btn--sm btn--subtle btn--full">Сохранить данные и УНСМ улья</button>
      </form>

      <div style="font-weight:800; font-size:16px; margin-bottom:8px;">Хронология осмотров (${hiveInspections.length})</div>
      ${hiveInspections.length === 0
        ? `<div style="font-size:14px; color:var(--ink-muted); margin-bottom:14px;">По этому улью осмотров пока нет.</div>`
        : hiveInspections.slice(0, 15).map((ins) => renderInspectionCard(ins)).join('')
      }

      <button type="button" id="deleteHiveDangerBtn" class="btn btn--danger btn--sm btn--full" style="margin-top:10px;">
        🗑 Удалить улей №${esc(hiveNumber)}
      </button>
    `);

    document.getElementById('closeHiveModalBtn').onclick = closeModal;
    document.getElementById('editHiveQueenBtn').onclick = () => {
      closeModal();
      showQueenEditorModal(queen || { hiveNumber, status: 'LAYING', breed: 'CARNICA', markColor: 'NONE' });
    };
    document.getElementById('exportSingleHiveBtn').onclick = () =>
      downloadExcel(`/apiaries/${encodeURIComponent(state.activeApiaryId || 'default')}/hives/${hiveNumber}/export`, `hive_${hiveNumber}_history.xlsx`);

    document.getElementById('hiveMetaForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const apId = state.activeApiaryId || 'default';
        const unsmVal = document.getElementById('hmUnsm').value.trim().toUpperCase();
        const popDateVal = document.getElementById('hmPopDate').value.trim();
        await Promise.all([
          ApiaryAPI.request('/master/execute', {
            method: 'POST',
            json: {
              apiaryId: apId,
              commands: [{
                action: 'UPDATE_HIVE_LANDMARK',
                hiveNumber,
                color: document.getElementById('hmColor').value.trim(),
                locationNote: document.getElementById('hmNote').value.trim(),
                unsmCode: unsmVal || null,
                populatedDate: popDateVal || null
              }]
            }
          }),
          ApiaryAPI.request(`/apiaries/${encodeURIComponent(apId)}/hives-unsm`, {
            method: 'PATCH',
            json: {
              items: [{
                hiveNumber,
                unsmCode: unsmVal || null,
                populatedDate: popDateVal || null
              }]
            }
          })
        ]);
        showToast('Данные и бирка УНСМ улья сохранены');
        closeModal();
        await loadApiaryData(true);
      } catch (err) {
        showToast(err.message);
      }
    };

    document.getElementById('deleteHiveDangerBtn').onclick = async () => {
      if (!confirm(`Удалить улей №${hiveNumber} с пасеки?`)) return;
      try {
        await ApiaryAPI.request('/master/execute', {
          method: 'POST',
          json: {
            apiaryId: state.activeApiaryId || 'default',
            commands: [{ action: 'DELETE_HIVE', hiveNumber }]
          }
        });
        closeModal();
        showToast(`Улей №${hiveNumber} удалён`);
        await loadApiaryData(true);
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  // ── ВКЛАДКА 3: МАТКИ И СЕЛЕКЦИЯ ──
  function renderQueensTab(container) {
    const list = state.queens.filter((q) => {
      const st = String(q.status || '').toUpperCase();
      if (state.queenFilter === 'LAYING') return st === 'LAYING';
      if (state.queenFilter === 'VIRGIN') return st === 'VIRGIN' || st === 'QUEEN_CELL';
      if (state.queenFilter === 'BANKED') return st === 'BANKED';
      return st !== 'LOST_DEAD';
    });

    container.innerHTML = `
      <div class="card-header" style="margin-bottom:10px;">
        <h2 class="section-title">👑 Матки и племенной учёт</h2>
        <div style="display:flex; gap:8px;">
          <button type="button" id="newBatchBtn" class="btn btn--outline btn--sm">🧬 + Прививка</button>
          <button type="button" id="newQueenBtn" class="btn btn--primary btn--sm">+ Добавить матку</button>
        </div>
      </div>

      <div class="chips-row">
        <button type="button" class="chip ${state.queenFilter === 'ALL' ? 'active' : ''}" data-qfilter="ALL">Все (${state.queens.length})</button>
        <button type="button" class="chip ${state.queenFilter === 'LAYING' ? 'active' : ''}" data-qfilter="LAYING">🟢 Плодные</button>
        <button type="button" class="chip ${state.queenFilter === 'VIRGIN' ? 'active' : ''}" data-qfilter="VIRGIN">🟡 Неплодные / Маточники</button>
        <button type="button" class="chip ${state.queenFilter === 'BANKED' ? 'active' : ''}" data-qfilter="BANKED">🏦 В банке</button>
        <button type="button" class="chip ${state.queenFilter === 'BATCHES' ? 'active' : ''}" data-qfilter="BATCHES">🧬 Прививки (${state.batches.length})</button>
      </div>

      ${state.queenFilter === 'BATCHES' ? renderBatchesList() : (
        list.length === 0
          ? `<div class="card" style="color:var(--ink-secondary); text-align:center; padding:24px;">Матки в этой категории пока не добавлены.</div>`
          : list.map((q) => renderQueenCard(q)).join('')
      )}
    `;

    container.querySelectorAll('[data-qfilter]').forEach((b) => {
      b.onclick = () => {
        state.queenFilter = b.dataset.qfilter;
        renderQueensTab(container);
      };
    });

    document.getElementById('newQueenBtn').onclick = () => showQueenEditorModal(null);
    document.getElementById('newBatchBtn').onclick = () => showCreateBatchModal();

    container.querySelectorAll('[data-edit-queen]').forEach((btn) => {
      btn.onclick = () => {
        const q = state.queens.find((x) => x.id === btn.dataset.editQueen);
        if (q) showQueenEditorModal(q);
      };
    });
  }

  function renderQueenCard(q) {
    const mark = MARK_COLORS[q.markColor] || MARK_COLORS.NONE;
    const scores = [
      q.honeyScore != null ? `Мёд: ${q.honeyScore}` : null,
      q.gentlenessScore != null ? `Миролюбие: ${q.gentlenessScore}` : null,
      q.swarmScore != null ? `Неройливость: ${q.swarmScore}` : null,
      q.hygieneScore != null ? `Гигиена: ${q.hygieneScore}` : null
    ].filter(Boolean);

    return `
      <div class="list-item">
        <div class="list-item__top">
          <div style="display:flex; align-items:center; gap:8px;">
            <span style="width:18px;height:18px;border-radius:50%;background:${mark.hex};border:2px solid ${mark.border};display:inline-block;"></span>
            <b style="font-size:17px;">${q.hiveNumber ? `Улей №${esc(q.hiveNumber)}` : '🏦 Матка в банке'}</b>
            <span class="badge badge--amber">${esc(BREED_LABELS[q.breed] || q.breed || 'Порода не указана')}</span>
          </div>
          <button type="button" class="btn btn--sm btn--outline" data-edit-queen="${esc(q.id)}">✏️ Изменить</button>
        </div>
        <div style="font-size:14px; color:var(--ink-secondary);">
          Статус: <b>${esc(QUEEN_STATUS_LABELS[q.status] || q.status)}</b>
          ${q.year ? ` • Год: <b>${esc(q.year)}</b>` : ''}
          ${q.line ? ` • Линия/F0-F1: <b>${esc(q.line)}</b>` : ''}
          ${q.isIsolated ? ' • 🔒 В изоляторе' : ''}
        </div>
        ${scores.length ? `<div style="font-size:13px; color:var(--green-700); font-weight:700; margin-top:6px;">Бонитировка (1–5): ${esc(scores.join(' | '))}</div>` : ''}
        ${q.notes ? `<div style="font-size:13px; color:var(--ink-muted); margin-top:4px;">${esc(q.notes)}</div>` : ''}
      </div>
    `;
  }

  function renderBatchesList() {
    if (!state.batches.length) {
      return `<div class="card" style="text-align:center; padding:24px; color:var(--ink-secondary);">Активных прививочных партий вывода маток пока нет.</div>`;
    }
    return state.batches.map((b) => `
      <div class="list-item">
        <div class="list-item__top">
          <b>🧬 ${esc(b.name || 'Прививка')}</b>
          <span class="badge badge--amber">Стартер: Улей №${esc(b.starterHiveNumber || '—')}</span>
        </div>
        <div style="font-size:14px; color:var(--ink-secondary);">
          Порода/Материнка: <b>${esc(BREED_LABELS[b.breed] || b.breed || b.breederQueenId || '—')}</b> •
          Привито личинок: <b>${esc(b.graftedCount)}</b> • Принято: <b>${esc(b.acceptedCount)}</b> •
          Дата закладки: <b>${esc(b.graftingDate || '—')}</b>
        </div>
      </div>
    `).join('');
  }

  function showQueenEditorModal(existing) {
    const q = existing || { status: 'LAYING', breed: 'CARNICA', markColor: 'BLUE', year: new Date().getFullYear(), matingType: 'NATURAL' };
    openModal(`
      <div class="card-header">
        <h3 class="section-title">${q.id ? 'Паспорт матки' : 'Новая матка'}</h3>
        <button type="button" class="btn btn--sm btn--subtle" id="closeQModal">✕</button>
      </div>
      <form id="queenForm">
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
          <div class="field">
            <label>Номер улья (пусто = Банк)</label>
            <input type="number" id="qfHive" class="input" min="1" value="${esc(q.hiveNumber || '')}" placeholder="В банке">
          </div>
          <div class="field">
            <label>Статус</label>
            <select id="qfStatus" class="input">
              ${['LAYING', 'VIRGIN', 'QUEEN_CELL', 'BANKED', 'LOST_DEAD'].map((s) =>
                `<option value="${s}" ${q.status === s ? 'selected' : ''}>${esc(QUEEN_STATUS_LABELS[s])}</option>`
              ).join('')}
            </select>
          </div>
          <div class="field">
            <label>Порода</label>
            <select id="qfBreed" class="input">
              ${Object.entries(BREED_LABELS).map(([k, v]) =>
                `<option value="${k}" ${q.breed === k ? 'selected' : ''}>${esc(v)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="field">
            <label>Метка</label>
            <select id="qfColor" class="input">
              ${Object.entries(MARK_COLORS).filter(([k]) => k !== 'UNKNOWN').map(([k, v]) =>
                `<option value="${k}" ${q.markColor === k ? 'selected' : ''}>${esc(v.label)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="field">
            <label>Год вывода</label>
            <input type="number" id="qfYear" class="input" value="${esc(q.year || new Date().getFullYear())}">
          </div>
          <div class="field">
            <label>Линия / F0 / F1</label>
            <input type="text" id="qfLine" class="input" value="${esc(q.line || '')}" placeholder="Напр. F1 Тройзек 1075">
          </div>
        </div>

        <div style="font-weight:800; font-size:14px; margin:6px 0 8px;">Оценки селекции (1.0 – 5.0, необязательно)</div>
        <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:8px; margin-bottom:12px;">
          <div><label style="font-size:12px;">Мёд</label><input type="number" step="0.1" min="1" max="5" id="qfHoney" class="input" value="${esc(q.honeyScore ?? '')}"></div>
          <div><label style="font-size:12px;">Миролюб.</label><input type="number" step="0.1" min="1" max="5" id="qfGent" class="input" value="${esc(q.gentlenessScore ?? '')}"></div>
          <div><label style="font-size:12px;">Неройл.</label><input type="number" step="0.1" min="1" max="5" id="qfSwarm" class="input" value="${esc(q.swarmScore ?? '')}"></div>
          <div><label style="font-size:12px;">Гигиена</label><input type="number" step="0.1" min="1" max="5" id="qfHyg" class="input" value="${esc(q.hygieneScore ?? '')}"></div>
        </div>

        <div class="field">
          <label>Заметки</label>
          <input type="text" id="qfNotes" class="input" value="${esc(q.notes || '')}" placeholder="Материнская семья, облетник...">
        </div>

        <button type="submit" class="btn btn--primary btn--full">Сохранить паспорт матки</button>
      </form>
    `);

    document.getElementById('closeQModal').onclick = closeModal;
    document.getElementById('queenForm').onsubmit = async (e) => {
      e.preventDefault();
      const hVal = document.getElementById('qfHive').value.trim();
      const payload = {
        hiveNumber: hVal ? parseInt(hVal, 10) : null,
        status: document.getElementById('qfStatus').value,
        breed: document.getElementById('qfBreed').value,
        markColor: document.getElementById('qfColor').value,
        year: parseInt(document.getElementById('qfYear').value, 10) || null,
        line: document.getElementById('qfLine').value.trim(),
        notes: document.getElementById('qfNotes').value.trim(),
        honeyScore: document.getElementById('qfHoney').value ? parseFloat(document.getElementById('qfHoney').value) : null,
        gentlenessScore: document.getElementById('qfGent').value ? parseFloat(document.getElementById('qfGent').value) : null,
        swarmScore: document.getElementById('qfSwarm').value ? parseFloat(document.getElementById('qfSwarm').value) : null,
        hygieneScore: document.getElementById('qfHyg').value ? parseFloat(document.getElementById('qfHyg').value) : null
      };

      try {
        const apId = encodeURIComponent(state.activeApiaryId || 'default');
        if (q.id) {
          await ApiaryAPI.request(`/apiaries/${apId}/queens/${encodeURIComponent(q.id)}`, {
            method: 'PATCH',
            json: payload
          });
        } else {
          await ApiaryAPI.request('/master/execute', {
            method: 'POST',
            json: {
              apiaryId: state.activeApiaryId || 'default',
              commands: [Object.assign({ action: 'CREATE_QUEEN', force: true }, payload)]
            }
          });
        }
        closeModal();
        showToast('Паспорт матки сохранён');
        await loadApiaryData(true);
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  function showCreateBatchModal() {
    openModal(`
      <div class="card-header">
        <h3 class="section-title">🧬 Новая прививка маток</h3>
        <button type="button" class="btn btn--sm btn--subtle" id="closeBModal">✕</button>
      </div>
      <form id="batchForm">
        <div class="field">
          <label>Улей-воспитательница (стартер) №</label>
          <input type="number" id="bfStarter" class="input" min="1" required placeholder="Напр. 5">
        </div>
        <div class="field">
          <label>Порода</label>
          <select id="bfBreed" class="input">
            <option value="CARNICA">Карника</option>
            <option value="BUCKFAST">Бакфаст</option>
            <option value="CARPATHIAN">Карпатка</option>
            <option value="MELLIFERA">Среднерусская</option>
          </select>
        </div>
        <div class="field">
          <label>Материнская семья (F0)</label>
          <input type="text" id="bfBreeder" class="input" placeholder="Напр. Улей №12 F0">
        </div>
        <div class="field">
          <label>Количество привитых личинок</label>
          <input type="number" id="bfCount" class="input" min="1" max="200" value="24" required>
        </div>
        <button type="submit" class="btn btn--primary btn--full">Запустить календарь вывода (+2/+10/+12/+24 дн.)</button>
      </form>
    `);

    document.getElementById('closeBModal').onclick = closeModal;
    document.getElementById('batchForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await ApiaryAPI.request('/master/execute', {
          method: 'POST',
          json: {
            apiaryId: state.activeApiaryId || 'default',
            commands: [{
              action: 'CREATE_BATCH',
              starterHiveNumber: parseInt(document.getElementById('bfStarter').value, 10),
              breed: document.getElementById('bfBreed').value,
              breederQueenId: document.getElementById('bfBreeder').value.trim(),
              count: parseInt(document.getElementById('bfCount').value, 10)
            }]
          }
        });
        closeModal();
        state.queenFilter = 'BATCHES';
        showToast('Партия прививки создана');
        await loadApiaryData(true);
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  // ── ВКЛАДКА 4: ДНЕВНИК РАБОТ И ОСМОТРОВ ──
  function renderWorksTab(container) {
    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="section-title">📅 Запланированные работы (${state.tasks.length})</h2>
        </div>
        ${state.tasks.length === 0
          ? `<div style="color:var(--ink-muted);">Запланированных работ пока нет. Скажите секретарю на осмотре, например: «Улей 5, через 3 дня поставить вощину».</div>`
          : state.tasks.map((t) => `
            <div class="list-item">
              <div class="list-item__top">
                <b>📌 ${esc(t.title)}</b>
                ${t.dueDate ? `<span class="badge badge--amber">Срок: ${esc(t.dueDate)}</span>` : ''}
              </div>
              ${t.description ? `<div style="font-size:14px; color:var(--ink-secondary);">${esc(t.description)}</div>` : ''}
            </div>
          `).join('')
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="section-title">📖 Журнал осмотров пасеки (${state.inspections.length})</h2>
        </div>
        ${state.inspections.length === 0
          ? `<div style="color:var(--ink-muted);">Журнал осмотров пока пуст.</div>`
          : state.inspections.slice(0, 40).map((ins) => renderInspectionCard(ins)).join('')
        }
      </div>
    `;
  }

  function renderInspectionCard(ins) {
    const target = ins.hiveNumber === 0
      ? 'Вся пасека'
      : (ins.hiveNumber === -1 ? `Группа ульев` : (ins.hiveNumber > 0 ? `Улей №${ins.hiveNumber}` : 'Без номера'));
    const obsEntries = Object.entries(ins.observations || {}).filter(([k]) => k !== 'targetHives');
    const done = Array.isArray(ins.doneTasks) ? ins.doneTasks : [];
    const planned = Array.isArray(ins.plannedTasks) ? ins.plannedTasks : [];
    const mats = Array.isArray(ins.materials) ? ins.materials : [];

    return `
      <div class="list-item">
        <div class="list-item__top">
          <span class="badge badge--amber">${esc(target)}</span>
          <span style="font-size:12px; color:var(--ink-muted); font-weight:600;">${fmtDate(ins.date || ins.createdAt)}</span>
        </div>
        ${ins.transcription ? `<div style="font-size:15px; font-weight:600; margin:6px 0;">«${esc(ins.transcription)}»</div>` : ''}
        ${obsEntries.length ? `
          <div style="font-size:13px; color:var(--ink-secondary); margin-top:4px;">
            ${obsEntries.map(([k, v]) => `<span><b>${esc(OBS_LABELS[k] || k)}:</b> ${esc(v)}</span>`).join(' • ')}
          </div>
        ` : ''}
        ${done.length ? `<div style="font-size:13px; color:var(--green-700); margin-top:4px;">✅ Сделано: ${esc(done.join(', '))}</div>` : ''}
        ${planned.length ? `<div style="font-size:13px; color:var(--amber-700); margin-top:4px;">📌 План: ${esc(planned.map((p) => `${p.text || p}${p.date ? ' (' + p.date + ')' : ''}`).join(', '))}</div>` : ''}
        ${mats.length ? `<div style="font-size:13px; color:var(--ink-secondary); margin-top:4px;">🍯 Расходники: ${esc(mats.map((m) => `${m.name} ${m.amount || ''} ${m.unit || ''}`).join(', '))}</div>` : ''}
      </div>
    `;
  }

  // ── ВКЛАДКА 5: ТАРИФЫ, ПРОМОКОДЫ, ВЕТГИС И КОМАНДА ──
  function renderCabinetTab(container) {
    const sub = state.subStatus || {};
    const sess = ApiaryAPI.getSession();
    const expStr = sub.expiresAt ? fmtShortDate(sub.expiresAt) : 'Бессрочно';

    const defaultTariffs = [
      { code: 'smart_50', name: 'Умная пасека (до 50 ульев)', price_year_rub: 1000, description: 'До 50 ульев, безлимит голосовых осмотров и вопросов, 100% офлайн.' },
      { code: 'commercial_150', name: 'Товарная пасека (до 150 ульев)', price_year_rub: 4990, description: 'До 150 ульев, безлимит ВетГИС («Хорриот»), бригада до 2 человек.' },
      { code: 'selection_400', name: 'Селекция (до 400 ульев)', price_year_rub: 8990, description: 'До 400 ульев, селекция маток F0/F1, прививки и безлимит ВетГИС.' },
      { code: 'selection_team', name: 'Селекция Команда (до 3 чел.)', price_year_rub: 16990, description: 'До 400 ульев, селекция F0/F1, безлимит ВетГИС и работа втроём.' },
      { code: 'vetgis_single_990', name: 'Разовая выгрузка ВетГИС («Хорриот»)', price_year_rub: 990, description: '1 полный комплект ведомости пасеки для ВетГИС.', is_addon: true },
      { code: 'vetgis_unlim_2490', name: 'Безлимит ВетГИС на 1 год', price_year_rub: 2490, description: 'Годовой безлимит ведомостей ВетГИС к тарифу «Умная пасека».', is_addon: true }
    ];
    const catalog = (state.tariffs.length ? state.tariffs : defaultTariffs).filter((t) => t.code !== 'free_amateur' && t.code !== 'cooperative_max');

    container.innerHTML = `
      <!-- Текущий тариф и аккаунт -->
      <div class="card" style="border-color:#F59E0B; background:#FFFDF7;">
        <div class="card-header">
          <div>
            <span class="badge badge--amber">Ваш текущий тариф</span>
            <h2 class="section-title" style="margin-top:6px;">${esc(sub.tariffName || 'Любитель (Бесплатный)')}</h2>
          </div>
          <span class="badge badge--green">Активен до: ${esc(expStr)}</span>
        </div>
        <div style="font-size:14px; color:var(--ink-secondary);">
          Аккаунт: <b>${esc(sess.email)}</b> •
          Ульев на пасеке: <b>${esc(sub.currentHivesCount ?? state.hives.length)} из ${sub.maxHives >= 9999 ? '∞' : esc(sub.maxHives ?? 10)}</b> •
          ВетГИС («Хорриот»): <b>${sub.canExportVetGis ? 'Включён' : 'По опции'}</b>
        </div>
      </div>

      <!-- Баннер каренции (сроки ожидания после ветобработки) -->
      ${state.karenciya?.isHarvestBlocked ? `
        <div class="karenciya-banner">
          <div style="font-weight:900; font-size:15px; margin-bottom:4px;">⛔ Действует каренция: откачка товарного мёда ограничена до ${esc(fmtShortDate(state.karenciya.maxExpiresAt))}</div>
          <div style="font-size:13px;">
            ${state.karenciya.activeAlerts.slice(0, 4).map((a) => `
              <div>• ${a.hiveNumber !== null ? `Улей №${esc(a.hiveNumber)}` : 'Пасека'}: <b>${esc(a.drugCategory)}</b> — осталось <b>${esc(a.daysRemaining)} дн.</b> (до ${esc(fmtShortDate(a.expiresAt))})</div>
            `).join('')}
          </div>
        </div>
      ` : `
        <div class="karenciya-banner karenciya-banner--ok">
          <div style="font-weight:800; font-size:14px;">✅ Каренция: активных ветограничений на откачку мёда не обнаружено</div>
        </div>
      `}

      <!-- Юридический паспорт ВетИС («Цербер» / СББЖ / «Хорриот») -->
      <div class="card">
        <div class="card-header" style="margin-bottom:6px;">
          <div>
            <h3 class="section-title" style="font-size:18px;">🏛 Юридический паспорт ВетИС («Цербер» и СББЖ)</h3>
            <div style="font-size:12px; color:var(--ink-secondary); margin-top:2px;">
              Ульев с биркой УНСМ: <b>${esc(state.hiveTagStats?.taggedHives ?? state.hives.filter((h) => h.unsmCode).length)} из ${esc(state.hives.length)}</b>
            </div>
          </div>
          <span class="badge badge--green">Приказ №832</span>
        </div>
        <form id="legalProfileForm">
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field" style="margin-bottom:8px;">
              <label>Форма хозяйствования</label>
              <select id="lpForm" class="input">
                ${['ЛПХ', 'КФХ', 'ИП', 'ООО', 'СПоК'].map((f) => `<option value="${f}" ${(state.legalProfile?.legalForm || '') === f ? 'selected' : ''}>${f}</option>`).join('')}
              </select>
            </div>
            <div class="field" style="margin-bottom:8px;">
              <label>Паспорт пасеки №</label>
              <input type="text" id="lpPassportNo" class="input" value="${esc(state.legalProfile?.apiaryPassportNumber || '')}" placeholder="Напр. 59-04-2026">
            </div>
          </div>

          <div class="field" style="margin-bottom:8px;">
            <label>ИНН (для автопоиска в ВетИС «Цербер»)</label>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <input type="text" id="lpInn" class="input" style="flex:1; min-width:150px;" value="${esc(state.legalProfile?.inn || '')}" placeholder="10 или 12 цифр ИНН">
              <button type="button" id="cerberusLookupBtn" class="btn btn--outline btn--sm">🔍 Найти в Цербере</button>
            </div>
          </div>
          <div id="cerberusLookupResult" style="margin-bottom:8px;"></div>

          <div class="field" style="margin-bottom:8px;">
            <label>Наименование ХС / ФИО владельца</label>
            <input type="text" id="lpLegalName" class="input" value="${esc(state.legalProfile?.legalName || '')}" placeholder="КФХ Иванов И.И. / ООО ...">
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="field" style="margin-bottom:8px;">
              <label>Площадка «Цербер» (RU...)</label>
              <input type="text" id="lpCerberusNo" class="input" value="${esc(state.legalProfile?.cerberusNumber || '')}" placeholder="RU059:12345678">
            </div>
            <div class="field" style="margin-bottom:8px;">
              <label>СББЖ (ветстанция)</label>
              <input type="text" id="lpVetStation" class="input" value="${esc(state.legalProfile?.vetStationName || '')}" placeholder="ГБУВК СББЖ...">
            </div>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px;">
            <div class="field" style="margin-bottom:8px;">
              <label>КПП</label>
              <input type="text" id="lpKpp" class="input" value="${esc(state.legalProfile?.kpp || '')}" placeholder="9 цифр">
            </div>
            <div class="field" style="margin-bottom:8px;">
              <label>ОГРН / ОГРНИП</label>
              <input type="text" id="lpOgrn" class="input" value="${esc(state.legalProfile?.ogrn || '')}" placeholder="13/15 цифр">
            </div>
            <div class="field" style="margin-bottom:8px;">
              <label>ОКВЭД</label>
              <input type="text" id="lpOkved" class="input" value="${esc(state.legalProfile?.okved || '01.49.1')}" placeholder="01.49.1">
            </div>
          </div>

          <div class="field" style="margin-bottom:10px;">
            <label>Адрес размещения пасеки</label>
            <input type="text" id="lpAddress" class="input" value="${esc(state.legalProfile?.apiaryAddress || '')}" placeholder="Край / область, район, урочище...">
          </div>
          <input type="hidden" id="lpCerberusGuid" value="${esc(state.legalProfile?.cerberusGuid || '')}">

          <button type="submit" class="btn btn--primary btn--full">Сохранить паспорт для СББЖ и 1С</button>
        </form>
      </div>

      <!-- Выгрузка документов Excel, СББЖ/Регагро, 1С и бирки А4 -->
      <div class="card">
        <h3 class="section-title" style="font-size:18px; margin-bottom:8px;">📊 Отчёты СББЖ («Хорриот» / «Регагро»), 1С и бирки</h3>
        <p style="font-size:14px; color:var(--ink-secondary); margin:0 0 12px;">
          Готовые ведомости в СББЖ / АС «Регагро», бухгалтерская выгрузка в <b>1С:КФХ / 1С:Бухгалтерия</b> и лист А4 с бирками <code>RU2...</code> на ульи.
        </p>
        <div style="display:grid; grid-template-columns:1fr; gap:10px;">
          <button type="button" id="downloadVetGisBtn" class="btn btn--green btn--full">
            📗 Ведомость ВетГИС / СББЖ / АС «Регагро» (.xlsx, 3 листа)
          </button>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <button type="button" id="download1cXmlBtn" class="btn btn--outline btn--full">
              📒 Выгрузка в 1С (.xml)
            </button>
            <button type="button" id="download1cCsvBtn" class="btn btn--outline btn--full">
              📄 Таблица 1С / Excel (.csv)
            </button>
          </div>
          <button type="button" id="printQrTagsBtn" class="btn btn--subtle btn--full">
            🏷 Печать табличек на ульи А4 (УНСМ + QR, Приказ №832)
          </button>
          <button type="button" id="downloadHistoryBtn" class="btn btn--outline btn--full">
            📙 Скачать полную историю осмотров пасеки .xlsx
          </button>
        </div>
      </div>

      <!-- Активация подарочного промокода -->
      <div class="card">
        <h3 class="section-title" style="font-size:18px; margin-bottom:6px;">🎁 Активировать подарочный промокод</h3>
        <p style="font-size:14px; color:var(--ink-secondary); margin:0 0 12px;">
          Введите именной или акционный промокод, выберите размер вашей пасеки и получите полный доступ до 1 февраля 2028 года.
        </p>
        <form id="promoRedeemForm">
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
            <div class="field">
              <label>Промокод</label>
              <input type="text" id="prCode" class="input" placeholder="Напр. RUSTORE27" required>
            </div>
            <div class="field">
              <label>Сколько у вас семей</label>
              <input type="number" id="prHives" class="input" min="1" value="${state.hives.length || 30}">
            </div>
          </div>
          <div class="field">
            <label>Выберите тариф под вашу пасеку</label>
            <select id="prTariff" class="input">
              <option value="smart_50">🐝 Умная пасека (до 50 ульев) + ВетГИС</option>
              <option value="commercial_150">🍯 Товарная пасека (51–150 ульев, 2 чел.) + ВетГИС</option>
              <option value="selection_400">👑 Селекция (151–400 ульев, F0/F1) + ВетГИС</option>
              <option value="selection_team">👥 Селекция Команда (до 400 ульев, 3 чел.) + ВетГИС</option>
            </select>
          </div>
          <button type="submit" class="btn btn--primary btn--full">Активировать промокод бесплатно</button>
        </form>
      </div>

      <!-- Линейка тарифов ЮKassa (СБП / Карты РФ) -->
      <div class="card">
        <div class="card-header">
          <h3 class="section-title" style="font-size:18px;">💳 Тарифы сезона (вся зима в подарок — до 01.02.2028)</h3>
        </div>
        ${catalog.map((t) => `
          <div class="list-item" style="display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap;">
            <div style="flex:1; min-width:210px;">
              <div style="font-weight:800; font-size:16px;">${esc(t.name)}</div>
              <div style="font-size:13px; color:var(--ink-secondary); margin-top:2px;">${esc(t.description || '')}</div>
            </div>
            <button type="button" class="btn btn--primary btn--sm" data-buy-tariff="${esc(t.code)}">
              Подключить за ${Number(t.price_year_rub).toLocaleString('ru-RU')} ₽
            </button>
          </div>
        `).join('')}

        <div class="list-item" style="background:var(--bg-paper);">
          <div style="font-weight:800; font-size:16px;">🏢 Кооператив 400+ ульев (до 15+ сотрудников) — 45 000 ₽/год</div>
          <div style="font-size:13px; color:var(--ink-secondary); margin:4px 0 10px;">Официальная оплата по безналичному счёту и закрывающие документы для ООО, КФХ и СПоК от ООО «Правильное Пчеловодство».</div>
          <a href="/pay.html?mode=invoice&email=${encodeURIComponent(sess.email)}" class="btn btn--outline btn--sm">Запросить счёт для юрлица / КФХ</a>
        </div>
      </div>

      <!-- Команда / Бригада + Связь и Выход -->
      <div class="card">
        <h3 class="section-title" style="font-size:18px; margin-bottom:10px;">👥 Бригада и поддержка</h3>
        <form id="inviteMemberForm" style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px;">
          <input type="email" id="invMemberEmail" class="input" style="flex:1; min-width:200px;" placeholder="Email помощника / бригадира" required>
          <button type="submit" class="btn btn--outline btn--sm">+ Подключить к пасеке</button>
        </form>

        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <a href="https://t.me/Bee_Bishop" target="_blank" rel="noopener" class="btn btn--subtle btn--sm">✈️ Написать в Telegram (@Bee_Bishop)</a>
          <button type="button" id="logoutAppBtn" class="btn btn--danger btn--sm" style="margin-left:auto;">Выйти из аккаунта</button>
        </div>
        <div style="font-size:12px; color:var(--ink-muted); margin-top:14px;">
          ООО «Правильное Пчеловодство», г. Пермь • ИНН 9701301980 • Голос Пасеки v2.1.0
        </div>
      </div>
    `;

    document.getElementById('cerberusLookupBtn').onclick = async () => {
      const inn = document.getElementById('lpInn').value.trim().replace(/\D/g, '');
      if (inn.length !== 10 && inn.length !== 12) {
        return showToast('Введите 10 или 12 цифр ИНН');
      }
      const btn = document.getElementById('cerberusLookupBtn');
      const resBox = document.getElementById('cerberusLookupResult');
      btn.disabled = true;
      btn.textContent = 'Ищу в ВетИС...';
      try {
        const res = await ApiaryAPI.request('/vetis/cerberus/lookup-inn', {
          method: 'POST',
          json: { inn }
        });
        const data = res?.data || {};
        if (!data.found || !data.businessEntity) {
          resBox.innerHTML = `<div style="font-size:13px; color:var(--red-700);">ХС с ИНН ${esc(inn)} в реестре «Цербер» не найден.</div>`;
        } else {
          const be = data.businessEntity;
          document.getElementById('lpLegalName').value = be.fullName || be.name || be.fio || '';
          if (be.kpp) document.getElementById('lpKpp').value = be.kpp;
          if (be.ogrn) document.getElementById('lpOgrn').value = be.ogrn;
          if (be.juridicalAddress && !document.getElementById('lpAddress').value) {
            document.getElementById('lpAddress').value = be.juridicalAddress;
          }
          if (Array.isArray(data.locations) && data.locations.length > 0) {
            resBox.innerHTML = `
              <div style="font-size:12px; font-weight:800; color:var(--green-700); margin-top:4px;">
                Найдено: ${esc(be.name || be.fullName)} • Выберите площадку:
              </div>
              ${data.locations.map((loc, idx) => `
                <button type="button" class="cerberus-loc-btn" data-pick-loc="${idx}">
                  <b>${esc(loc.ruNumber || 'Без номера RU')}</b> — ${esc(loc.name || 'Площадка')}<br>
                  <span style="color:var(--ink-muted); font-size:12px;">${esc(loc.addressView || '')}</span>
                </button>
              `).join('')}
            `;
            resBox.querySelectorAll('[data-pick-loc]').forEach((locBtn) => {
              locBtn.onclick = () => {
                const picked = data.locations[parseInt(locBtn.dataset.pickLoc, 10)];
                if (!picked) return;
                document.getElementById('lpCerberusNo').value = picked.ruNumber || '';
                document.getElementById('lpCerberusGuid').value = picked.guid || '';
                if (picked.addressView) document.getElementById('lpAddress').value = picked.addressView;
                showToast(`Площадка ${picked.ruNumber || ''} подставлена`);
              };
            });
          } else {
            resBox.innerHTML = `<div style="font-size:13px; color:var(--amber-700);">ХС найден: <b>${esc(be.name || be.fullName)}</b>, но площадки RU... в «Цербере» пока не привязаны — укажите номер площадки вручную из письма СББЖ.</div>`;
          }
        }
      } catch (err) {
        resBox.innerHTML = `<div style="font-size:13px; color:var(--red-700);">${esc(err.message)}</div>`;
      } finally {
        btn.disabled = false;
        btn.textContent = '🔍 Найти в Цербере';
      }
    };

    document.getElementById('legalProfileForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const apId = state.activeApiaryId || 'default';
        const payload = {
          legalForm: document.getElementById('lpForm').value,
          apiaryPassportNumber: document.getElementById('lpPassportNo').value.trim(),
          inn: document.getElementById('lpInn').value.trim(),
          legalName: document.getElementById('lpLegalName').value.trim(),
          cerberusNumber: document.getElementById('lpCerberusNo').value.trim().toUpperCase(),
          cerberusGuid: document.getElementById('lpCerberusGuid').value.trim(),
          vetStationName: document.getElementById('lpVetStation').value.trim(),
          kpp: document.getElementById('lpKpp').value.trim(),
          ogrn: document.getElementById('lpOgrn').value.trim(),
          okved: document.getElementById('lpOkved').value.trim(),
          apiaryAddress: document.getElementById('lpAddress').value.trim()
        };
        const res = await ApiaryAPI.request(`/apiaries/${encodeURIComponent(apId)}/legal-profile`, {
          method: 'PUT',
          json: payload
        });
        state.legalProfile = res?.data || payload;
        await ApiaryDB.setCache(`ap_${apId}_legalProfile`, state.legalProfile);
        showToast('Юридический паспорт сохранён');
      } catch (err) {
        showToast(err.message);
      }
    };

    document.getElementById('downloadVetGisBtn').onclick = () =>
      downloadExcel(`/apiaries/${encodeURIComponent(state.activeApiaryId || 'default')}/export-vetgis`, `vetgis_sbbj_regagro_${state.activeApiaryId || 'apiary'}.xlsx`);

    document.getElementById('download1cXmlBtn').onclick = () =>
      downloadExcel(`/apiaries/${encodeURIComponent(state.activeApiaryId || 'default')}/export-1c?format=xml`, `export_1c_${state.activeApiaryId || 'apiary'}.xml`);

    document.getElementById('download1cCsvBtn').onclick = () =>
      downloadExcel(`/apiaries/${encodeURIComponent(state.activeApiaryId || 'default')}/export-1c?format=csv`, `export_1c_${state.activeApiaryId || 'apiary'}.csv`);

    document.getElementById('printQrTagsBtn').onclick = openPrintableTagsSheet;

    document.getElementById('downloadHistoryBtn').onclick = () =>
      downloadExcel(`/apiaries/${encodeURIComponent(state.activeApiaryId || 'default')}/export`, `apiary_history_${state.activeApiaryId || 'apiary'}.xlsx`);

    document.getElementById('promoRedeemForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await ApiaryAPI.request('/payments/redeem-promo', {
          method: 'POST',
          json: {
            promoCode: document.getElementById('prCode').value.trim(),
            declaredHivesCount: parseInt(document.getElementById('prHives').value, 10) || 30,
            selectedTariffCode: document.getElementById('prTariff').value,
            feedbackNote: 'Активировано из iOS/Web PWA'
          }
        });
        showToast(res.message || 'Промокод успешно активирован!', 5500);
        await loadAllRemote();
      } catch (err) {
        showToast(err.message);
      }
    };

    container.querySelectorAll('[data-buy-tariff]').forEach((btn) => {
      btn.onclick = async () => {
        const tariffCode = btn.dataset.buyTariff;
        btn.disabled = true;
        const old = btn.textContent;
        btn.textContent = 'Переход в ЮKassa...';
        try {
          const res = await ApiaryAPI.request('/payments/create-web', {
            method: 'POST',
            json: {
              email: sess.email,
              tariffCode,
              returnUrl: `${window.location.origin}/app/?paid=1&tariff=${encodeURIComponent(tariffCode)}`
            }
          });
          if (res && res.confirmationUrl) {
            window.location.href = res.confirmationUrl;
            return;
          }
          showToast('Не удалось получить ссылку оплаты');
        } catch (err) {
          showToast(err.message);
        } finally {
          btn.disabled = false;
          btn.textContent = old;
        }
      };
    });

    document.getElementById('inviteMemberForm').onsubmit = async (e) => {
      e.preventDefault();
      const em = document.getElementById('invMemberEmail').value.trim();
      try {
        const res = await ApiaryAPI.request('/payments/team/invite', {
          method: 'POST',
          json: { email: em, role: 'EXECUTOR' }
        });
        showToast(res.message || 'Сотрудник приглашён');
        document.getElementById('invMemberEmail').value = '';
      } catch (err) {
        showToast(err.message);
      }
    };

    document.getElementById('logoutAppBtn').onclick = handleLogout;
  }

  function showBatchUnsmModal() {
    const firstHive = state.hives[0]?.hiveNumber || 1;
    const lastHive = state.hives[state.hives.length - 1]?.hiveNumber || Math.max(firstHive, state.hives.length || 10);
    const today = new Date().toISOString().slice(0, 10);

    openModal(`
      <div class="card-header">
        <h3 class="section-title">🏷 Пакетная привязка УНСМ (Хорриот)</h3>
        <button type="button" class="btn btn--sm btn--subtle" id="closeUnsmModalX">✕</button>
      </div>
      <p style="font-size:13px; color:var(--ink-secondary); margin:0 0 12px;">
        Присвойте серию номеров <code>RU2...</code> (из ведомости СББЖ / АС «Регагро») сразу диапазону ульев.
      </p>
      <form id="batchUnsmForm">
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <div class="field">
            <label>Ульи с №</label>
            <input type="number" id="buFrom" class="input" min="1" value="${esc(firstHive)}" required>
          </div>
          <div class="field">
            <label>По №</label>
            <input type="number" id="buTo" class="input" min="1" value="${esc(lastHive)}" required>
          </div>
        </div>
        <div style="display:grid; grid-template-columns:1.2fr 1fr 0.8fr; gap:8px;">
          <div class="field">
            <label>Префикс УНСМ</label>
            <input type="text" id="buPrefix" class="input" value="RU2" required>
          </div>
          <div class="field">
            <label>Старт номера</label>
            <input type="number" id="buSeq" class="input" min="1" value="1" required>
          </div>
          <div class="field">
            <label>Знаков</label>
            <input type="number" id="buPad" class="input" min="4" max="14" value="7" required>
          </div>
        </div>
        <div class="field">
          <label>Дата заселения / постановки на учёт</label>
          <input type="date" id="buPopDate" class="input" value="${today}">
        </div>
        <div id="buPreview" style="font-size:12px; color:var(--ink-muted); margin-bottom:12px;"></div>
        <button type="submit" class="btn btn--primary btn--full">Сохранить бирки УНСМ</button>
      </form>
    `);

    const updatePreview = () => {
      const f = parseInt(document.getElementById('buFrom').value, 10) || 1;
      const t = parseInt(document.getElementById('buTo').value, 10) || f;
      const p = (document.getElementById('buPrefix').value || 'RU2').trim().toUpperCase();
      const s = parseInt(document.getElementById('buSeq').value, 10) || 1;
      const pad = Math.min(Math.max(parseInt(document.getElementById('buPad').value, 10) || 7, 4), 14);
      const c1 = `${p}${String(s).padStart(pad, '0')}`;
      const c2 = `${p}${String(s + Math.max(0, t - f)).padStart(pad, '0')}`;
      document.getElementById('buPreview').innerHTML = `Пример: Улей №${f} → <b>${esc(c1)}</b> … Улей №${t} → <b>${esc(c2)}</b>`;
    };
    ['buFrom', 'buTo', 'buPrefix', 'buSeq', 'buPad'].forEach((id) => {
      document.getElementById(id).oninput = updatePreview;
    });
    updatePreview();

    document.getElementById('closeUnsmModalX').onclick = closeModal;
    document.getElementById('batchUnsmForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const apId = state.activeApiaryId || 'default';
        const res = await ApiaryAPI.request(`/apiaries/${encodeURIComponent(apId)}/hives-unsm`, {
          method: 'PATCH',
          json: {
            startNumber: parseInt(document.getElementById('buFrom').value, 10),
            endNumber: parseInt(document.getElementById('buTo').value, 10),
            prefix: document.getElementById('buPrefix').value.trim().toUpperCase(),
            startSequence: parseInt(document.getElementById('buSeq').value, 10),
            padLength: parseInt(document.getElementById('buPad').value, 10),
            populatedDate: document.getElementById('buPopDate').value || null
          }
        });
        showToast(`Привязано УНСМ: ${res?.data?.updatedCount ?? 0} ульев`);
        closeModal();
        await loadApiaryData(true);
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  // Минимальный автономный генератор QR (Byte mode, ECC-L, версии 1..4) — работает без CDN и интернета
  function buildQrSvg(text, sizePx = 88) {
    const bytes = Array.from(new TextEncoder().encode(String(text || 'RU2'))).slice(0, 78);
    const specs = [
      { v: 1, sz: 21, dc: 19, ec: 7 },
      { v: 2, sz: 25, dc: 34, ec: 10 },
      { v: 3, sz: 29, dc: 55, ec: 15 },
      { v: 4, sz: 33, dc: 80, ec: 20 }
    ];
    const spec = specs.find((s) => bytes.length + 2 <= s.dc) || specs[specs.length - 1];
    const maxData = spec.dc - 2;
    const payload = bytes.slice(0, maxData);

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4); // Byte mode
    pushBits(payload.length, 8);
    payload.forEach((b) => pushBits(b, 8));
    const maxBits = spec.dc * 8;
    pushBits(0, Math.min(4, maxBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);
    const pads = [0xec, 0x11];
    let padIdx = 0;
    while (bits.length < maxBits) {
      pushBits(pads[padIdx % 2], 8);
      padIdx++;
    }

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCodewords.push(b);
    }

    const exp = new Uint8Array(512);
    const log = new Uint8Array(256);
    let x = 1;
    for (let i = 0; i < 255; i++) {
      exp[i] = x;
      log[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];
    const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : exp[log[a] + log[b]]);

    let gen = [1];
    for (let i = 0; i < spec.ec; i++) {
      const next = new Array(gen.length + 1).fill(0);
      const factor = exp[i];
      for (let j = 0; j < gen.length; j++) {
        next[j] ^= gen[j];
        next[j + 1] ^= gfMul(gen[j], factor);
      }
      gen = next;
    }

    const msg = dataCodewords.concat(new Array(spec.ec).fill(0));
    for (let i = 0; i < dataCodewords.length; i++) {
      const coef = msg[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          msg[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    const allCodewords = dataCodewords.concat(msg.slice(dataCodewords.length));
    const totalBits = [];
    allCodewords.forEach((cw) => {
      for (let i = 7; i >= 0; i--) totalBits.push((cw >> i) & 1);
    });

    const N = spec.sz;
    const mat = Array.from({ length: N }, () => new Array(N).fill(-1));
    const isFunc = Array.from({ length: N }, () => new Array(N).fill(false));
    const setMod = (r, c, val, fn = true) => {
      if (r < 0 || c < 0 || r >= N || c >= N) return;
      mat[r][c] = val ? 1 : 0;
      if (fn) isFunc[r][c] = true;
    };

    const drawFinder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = r0 + r, cc = c0 + c;
          if (rr < 0 || cc < 0 || rr >= N || cc >= N) continue;
          const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
          const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          setMod(rr, cc, inBox && (onBorder || inCore), true);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, N - 7);
    drawFinder(N - 7, 0);

    if (spec.v >= 2) {
      const ac = N - 7;
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          setMod(ac + r, ac + c, Math.max(Math.abs(r), Math.abs(c)) !== 1, true);
        }
      }
    }
    for (let i = 8; i < N - 8; i++) {
      setMod(6, i, i % 2 === 0, true);
      setMod(i, 6, i % 2 === 0, true);
    }
    setMod(N - 8, 8, 1, true);
    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        isFunc[8][i] = true;
        isFunc[i][8] = true;
      }
    }
    for (let i = 0; i < 8; i++) {
      isFunc[8][N - 1 - i] = true;
      isFunc[N - 1 - i][8] = true;
    }

    let bIdx = 0;
    let up = true;
    for (let col = N - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < N; step++) {
        const r = up ? N - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (!isFunc[r][c]) {
            const bit = bIdx < totalBits.length ? totalBits[bIdx++] : 0;
            const masked = ((r + c) % 2 === 0) ? (bit ^ 1) : bit; // Mask 0
            setMod(r, c, masked, false);
          }
        }
      }
      up = !up;
    }

    // Format info for ECC-L (01) + Mask 0 (000) -> 01000 XOR 10101 = 111011111000100 (0x77C4)
    const fmtBits = [1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0];
    const coords1 = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
    const coords2 = [[N-1,8],[N-2,8],[N-3,8],[N-4,8],[N-5,8],[N-6,8],[N-7,8],[8,N-8],[8,N-7],[8,N-6],[8,N-5],[8,N-4],[8,N-3],[8,N-2],[8,N-1]];
    fmtBits.forEach((b, idx) => {
      setMod(coords1[idx][0], coords1[idx][1], b, true);
      setMod(coords2[idx][0], coords2[idx][1], b, true);
    });

    let rects = '';
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (mat[r][c] === 1) rects += `<rect x="${c + 2}" y="${r + 2}" width="1" height="1"/>`;
      }
    }
    const vb = N + 4;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#FFFFFF"/><g fill="#111827">${rects}</g></svg>`;
  }

  function openPrintableTagsSheet() {
    if (!state.hives.length) {
      return showToast('На пасеке пока нет ульев для печати табличек');
    }
    const lp = state.legalProfile || {};
    const apName = lp.legalName || lp.apiaryName || 'Пасека';
    const cerb = lp.cerberusNumber || 'Площадка не указана';
    const cardsHtml = state.hives.map((h) => {
      const code = h.unsmCode || `УЛЕЙ-${h.hiveNumber}`;
      const qrText = `${code}|#${h.hiveNumber}|${cerb}`;
      return `
        <div class="tag-card">
          <div class="tag-info">
            <div class="tag-org">${esc(apName)}</div>
            <div class="tag-hive">УЛЕЙ №${esc(h.hiveNumber)}</div>
            <div class="tag-unsm">${esc(code)}</div>
            <div class="tag-meta">Цербер: ${esc(cerb)}</div>
          </div>
          <div class="tag-qr">${buildQrSvg(qrText, 82)}</div>
        </div>
      `;
    }).join('');

    const htmlDoc = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Бирки ульев А4 — Приказ №832</title><style>
      body{font-family:Arial,sans-serif;margin:12mm;color:#111827;}
      .toolbar{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid #cbd5e1;}
      .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8mm;}
      .tag-card{border:1.5px solid #111827;border-radius:6px;padding:8px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;page-break-inside:avoid;}
      .tag-org{font-size:10px;color:#475569;font-weight:700;}
      .tag-hive{font-size:22px;font-weight:900;margin:2px 0;}
      .tag-unsm{font-size:13px;font-weight:800;font-family:monospace;background:#f1f5f9;padding:2px 6px;border-radius:4px;display:inline-block;}
      .tag-meta{font-size:10px;color:#334155;margin-top:4px;}
      @media print{.toolbar{display:none;} body{margin:8mm;}}
    </style></head><body>
      <div class="toolbar">
        <b>Маркировка ульев (Приказ Минсельхоза №832) • ${esc(apName)}</b>
        <button onclick="window.print()" style="padding:8px 14px;font-weight:700;cursor:pointer;">🖨 Печать А4</button>
      </div>
      <div class="grid">${cardsHtml}</div>
    </body></html>`;

    const win = window.open('', '_blank');
    if (win) {
      win.document.open();
      win.document.write(htmlDoc);
      win.document.close();
    } else {
      openModal(`
        <div class="card-header">
          <h3 class="section-title">🏷 Таблички ульев (${state.hives.length})</h3>
          <button type="button" class="btn btn--sm btn--subtle" id="closePrintModal">✕</button>
        </div>
        <div style="display:grid; grid-template-columns:1fr; gap:8px; max-height:60vh; overflow:auto;">
          ${cardsHtml}
        </div>
      `);
      document.getElementById('closePrintModal').onclick = closeModal;
    }
  }

  async function downloadExcel(apiPath, fileName) {
    if (!navigator.onLine) return showToast('Для формирования выгрузки требуется интернет');
    try {
      showToast('Формирую файл...');
      const blob = await ApiaryAPI.request(apiPath, { expectBlob: true });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 1500);
      showToast('Файл готов к сохранению');
    } catch (err) {
      if (err.status === 402) {
        state.activeTab = 'cabinet';
        renderActiveTab();
      }
      showToast(err.message || 'Ошибка скачивания Excel');
    }
  }

  function showCreateApiaryModal() {
    openModal(`
      <div class="card-header">
        <h3 class="section-title">Новый точок / пасека</h3>
        <button type="button" class="btn btn--sm btn--subtle" id="closeApModal">✕</button>
      </div>
      <form id="newApForm">
        <div class="field">
          <label>Название пасеки</label>
          <input type="text" id="newApName" class="input" placeholder="Напр. Лесной точок (Липа)" required>
        </div>
        <button type="submit" class="btn btn--primary btn--full">Создать пасеку</button>
      </form>
    `);
    document.getElementById('closeApModal').onclick = closeModal;
    document.getElementById('newApForm').onsubmit = async (e) => {
      e.preventDefault();
      const name = document.getElementById('newApName').value.trim();
      if (!name) return;
      try {
        const res = await ApiaryAPI.request('/apiaries', { method: 'POST', json: { name } });
        if (res?.data?.id) {
          state.activeApiaryId = res.data.id;
          ApiaryAPI.saveSession({ apiaryId: state.activeApiaryId });
        }
        closeModal();
        showToast('Новая пасека создана');
        await loadAllRemote();
      } catch (err) {
        showToast(err.message);
      }
    };
  }

  async function handleLogout() {
    ApiaryAudio.stopSpeaking();
    ApiaryAPI.clearSession();
    await ApiaryDB.clearAllData();
    document.getElementById('appShell').classList.add('hidden');
    document.getElementById('authScreen').classList.remove('hidden');
  }

  // ── СТАРТ ПРИЛОЖЕНИЯ ──
  document.addEventListener('DOMContentLoaded', () => {
    initPwaShell();
    setupAuthScreen();
    const sess = ApiaryAPI.getSession();
    if (sess.token) {
      enterApp();
    } else {
      document.getElementById('authScreen').classList.remove('hidden');
    }
  });
})();
