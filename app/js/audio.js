/* ==========================================================================
   audio.js — Запись голоса (iOS Safari MP4/AAC + ПК WebM), TTS и Wake Lock
   С защитой акустического контура (остановка TTS до включения микрофона)
   ========================================================================== */
(function (global) {
  let mediaRecorder = null;
  let activeStream = null;
  let chunks = [];
  let recordStartMs = 0;
  let timerInterval = null;
  let wakeLockSentinel = null;
  let pocketLockActive = false;

  const TTS_PREF_KEY = 'av_tts_enabled';

  function isTtsEnabled() {
    const val = localStorage.getItem(TTS_PREF_KEY);
    return val === null ? true : val === '1';
  }

  function setTtsEnabled(enabled) {
    localStorage.setItem(TTS_PREF_KEY, enabled ? '1' : '0');
    if (!enabled) stopSpeaking();
  }

  function stopSpeaking() {
    try {
      if ('speechSynthesis' in global) {
        global.speechSynthesis.cancel();
      }
    } catch (_) {}
  }

  function speakText(text) {
    if (!text || !isTtsEnabled() || isRecording()) return;
    if (!('speechSynthesis' in global)) return;
    try {
      global.speechSynthesis.cancel();
      const clean = String(text)
        .replace(/[#*_`~>\[\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 600);
      if (!clean) return;

      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = 'ru-RU';
      utter.rate = 1.02;
      const voices = global.speechSynthesis.getVoices() || [];
      const ruVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ru'));
      if (ruVoice) utter.voice = ruVoice;
      global.speechSynthesis.speak(utter);
    } catch (_) {}
  }

  function playBeep(freq = 880, durationMs = 110) {
    return new Promise((resolve) => {
      try {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return resolve();
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.value = 0.12;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        setTimeout(() => {
          try { osc.stop(); ctx.close(); } catch (_) {}
          resolve();
        }, durationMs);
      } catch (_) {
        resolve();
      }
    });
  }

  function pickSupportedMime() {
    if (typeof MediaRecorder === 'undefined') return { mimeType: '', ext: '.m4a' };
    const candidates = [
      { mimeType: 'audio/mp4', ext: '.m4a' },
      { mimeType: 'audio/aac', ext: '.m4a' },
      { mimeType: 'audio/webm;codecs=opus', ext: '.webm' },
      { mimeType: 'audio/webm', ext: '.webm' },
      { mimeType: 'audio/ogg;codecs=opus', ext: '.ogg' }
    ];
    if (typeof MediaRecorder.isTypeSupported === 'function') {
      for (const c of candidates) {
        try {
          if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
        } catch (_) {}
      }
    }
    return { mimeType: '', ext: '.m4a' };
  }

  function isRecording() {
    return !!(mediaRecorder && mediaRecorder.state === 'recording');
  }

  async function startRecording(onTick) {
    if (isRecording()) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Браузер не поддерживает доступ к микрофону (откройте по HTTPS в Safari или Chrome)');
    }

    // 1. Защита акустического контура: гасим любую озвучку до открытия микрофона
    stopSpeaking();
    await playBeep(880, 95);
    await new Promise((r) => setTimeout(r, 140));

    // 2. Запрашиваем микрофон
    activeStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });

    const chosen = pickSupportedMime();
    chunks = [];

    try {
      mediaRecorder = chosen.mimeType
        ? new MediaRecorder(activeStream, { mimeType: chosen.mimeType })
        : new MediaRecorder(activeStream);
    } catch (_) {
      mediaRecorder = new MediaRecorder(activeStream);
    }

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
      }
    };

    recordStartMs = Date.now();
    // На iOS Safari timeslice=1000 гарантирует стабильный сброс буфера без потери хвоста фразы
    mediaRecorder.start(1000);

    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      const sec = Math.floor((Date.now() - recordStartMs) / 1000);
      if (typeof onTick === 'function') onTick(sec);
    }, 300);
  }

  function stopRecording() {
    return new Promise((resolve, reject) => {
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
      if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        cleanupStream();
        return reject(new Error('Запись не была активна'));
      }

      const rec = mediaRecorder;
      rec.onstop = async () => {
        const durationSec = (Date.now() - recordStartMs) / 1000;
        const actualMime = rec.mimeType || 'audio/mp4';
        const ext = actualMime.includes('webm') ? '.webm' : (actualMime.includes('ogg') ? '.ogg' : '.m4a');
        const blob = new Blob(chunks, { type: actualMime });
        chunks = [];
        mediaRecorder = null;
        cleanupStream();

        await playBeep(587, 110);

        if (durationSec < 0.7 || blob.size < 600) {
          return reject(new Error('Запись слишком короткая — скажите фразу чётче'));
        }
        resolve({
          blob,
          mimeType: actualMime,
          fileName: `inspection_${Date.now()}${ext}`,
          durationSec
        });
      };

      try {
        rec.stop();
      } catch (err) {
        cleanupStream();
        reject(err);
      }
    });
  }

  function cleanupStream() {
    if (activeStream) {
      try {
        activeStream.getTracks().forEach((t) => t.stop());
      } catch (_) {}
      activeStream = null;
    }
  }

  async function enableWakeLock() {
    pocketLockActive = true;
    try {
      if ('wakeLock' in navigator && navigator.wakeLock.request) {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        wakeLockSentinel.addEventListener('release', () => {
          wakeLockSentinel = null;
        });
      }
    } catch (_) {}
  }

  async function disableWakeLock() {
    pocketLockActive = false;
    try {
      if (wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
      }
    } catch (_) {}
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && pocketLockActive && !wakeLockSentinel) {
      enableWakeLock();
    }
  });

  global.ApiaryAudio = {
    isTtsEnabled,
    setTtsEnabled,
    speakText,
    stopSpeaking,
    isRecording,
    startRecording,
    stopRecording,
    enableWakeLock,
    disableWakeLock
  };
})(window);
