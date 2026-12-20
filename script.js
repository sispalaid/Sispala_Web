const streams = [
    { id: 1, name: 'Pak Ramelan' },
    { id: 2, name: 'Pak Hendro' },
    { id: 3, name: 'Pak Anggoro' },
    { id: 4, name: 'Pak RT' }
  ];

  const LIVE_DELAY_SEC = 5;
  const T = (text, params) => (window.I18N ? window.I18N.t(text, params) : text);
  const LM = (message) => (window.I18N ? window.I18N.localize(message) : message);

  let recordingsIndex = [];
  let selectedRecording = null;
  let playbackQueue = [];
  let playbackIndex = -1;
  let continuousPlayback = false;
  let selectedNVRDate = ''; 
  let nvrFilesForDay = []; 
  let nvrDetectionEvents = [];
  let nvrFileSummaries = {};
  let currentUserRole = null;

  const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes idle timeout
  let lastUserActivity = Date.now();
  let storageStatsIntervalId = null;
  let superadminLogsIntervalId = null;
  let nvrDetectionAutoRefreshIntervalId = null;
  let cachedUserLogs = [];
  let currentLogSort = { column: 'timestamp', order: 'desc' };
  let userLogsTotal = 0;
  let userLogsHasMore = false;
  let userLogsLoading = false;
  let activitySearchTimer = null;

  const CAMERA_NAMES = {
    cam1: 'CAM 01 - Pak Ramelan',
    cam2: 'CAM 02 - Pak Hendro',
    cam3: 'CAM 03 - Pak Anggoro',
    cam4: 'CAM 04 - Pak RT'
  };
  const CAMERA_SHORT = { cam1: 'CAM 01', cam2: 'CAM 02', cam3: 'CAM 03', cam4: 'CAM 04' };
  let activeTimelineCam = 'cam1';
  let availableRecordingDates = [];
  let playbackFilterLabels = [];
  let playbackLabelOptionsLoaded = false;
  let appliedPlaybackFilters = {
    dateRange: 'last7days',
    startMs: null,
    endMs: null,
    cams: ['cam1', 'cam2', 'cam3', 'cam4'],
    hasDetection: 'all',
    labels: [],
    pageSize: 20
  };
  let playbackPage = 1;
  let playbackTotal = 0;
  let playbackTotalPages = 1;
  let playbackListItems = [];
  let playbackListLoading = false;
  let playbackInitialized = false;
  let playbackSort = { field: 'timestamp', order: 'desc' };
  let timelineLoadedCam = null;
  let activeView = null;
  const viewIntervals = new Map();
  let lastRecordingsCam = null;
  let playbackMode = 'timeline';
  let playbackModeInitialized = false;

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function logActivity(action, detail = '') {
    if (!currentUserRole || !action) return;
    try {
      fetch('/api/activity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({ action: String(action).toUpperCase(), detail: String(detail || '') })
      }).catch(() => {});
    } catch (e) {}
  }
  window.logActivity = logActivity;

  function setViewInterval(key, fn, ms) {
    clearViewInterval(key);
    const id = setInterval(() => {
      if (document.hidden || !currentUserRole) return;
      fn();
    }, ms);
    viewIntervals.set(key, id);
  }

  function clearViewInterval(key) {
    const id = viewIntervals.get(key);
    if (id) {
      clearInterval(id);
      viewIntervals.delete(key);
    }
  }

  function clearAllViewIntervals() {
    for (const id of viewIntervals.values()) clearInterval(id);
    viewIntervals.clear();
  }

  // Track real human activity to reset the idle countdown
  ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'].forEach(evt => {
    window.addEventListener(evt, () => {
      const now = Date.now();
      if (now - lastUserActivity > 3000) {
        lastUserActivity = now;
      }
    }, { passive: true });
  });

  function triggerSessionExpired(customMessage) {
    const overlay = document.getElementById('login-overlay');
    if (!currentUserRole && overlay && overlay.style.display !== 'none') {
      return; // Already on login screen
    }
    console.warn('[AUTH] Session expired or unauthorized access detected.');
    currentUserRole = null;
    if (typeof stopLiveStreams === 'function') stopLiveStreams();
    if (typeof stopPlaybackForViewLeave === 'function') stopPlaybackForViewLeave();

    // Stop polling intervals immediately
    if (storageStatsIntervalId) { clearInterval(storageStatsIntervalId); storageStatsIntervalId = null; }
    if (superadminLogsIntervalId) { clearInterval(superadminLogsIntervalId); superadminLogsIntervalId = null; }
    if (nvrDetectionAutoRefreshIntervalId) { clearInterval(nvrDetectionAutoRefreshIntervalId); nvrDetectionAutoRefreshIntervalId = null; }
    if (typeof logsIntervalId !== 'undefined' && logsIntervalId) { clearInterval(logsIntervalId); logsIntervalId = null; }
    clearAllViewIntervals();
    activeView = null;
    playbackInitialized = false;

    // Pause active video playback and live streams
    if (typeof historyPlayer !== 'undefined' && historyPlayer) {
      try { historyPlayer.pause(); } catch (e) {}
    }
    if (typeof preloadNextPlayer !== 'undefined' && preloadNextPlayer) {
      try { preloadNextPlayer.removeAttribute('src'); preloadNextPlayer.load(); } catch (e) {}
    }
    const jumpModal = document.getElementById('jump-modal');
    if (jumpModal) jumpModal.style.display = 'none';
    document.body.style.overflow = '';

    // Show login overlay
    const mainContent = document.getElementById('main-content');
    if (overlay) overlay.style.display = 'flex';
    if (mainContent) mainContent.hidden = true;

    // Show clean user notice
    const errorEl = document.getElementById('login-error') || document.getElementById('error-message');
    if (errorEl) {
      errorEl.innerText = customMessage || T('Your session has expired. Please log in again.');
      errorEl.style.display = 'block';
    }
    const usernameInput = document.getElementById('username');
    if (usernameInput) { try { usernameInput.focus(); } catch (e) {} }
  }
  window.triggerSessionExpired = triggerSessionExpired;

  function checkAuthStatus(response, customMessage) {
    if (response && response.status === 401) {
      triggerSessionExpired(customMessage || T('Your session has expired. Please log in again.'));
      return false;
    }
    if (response && response.status === 403) {
      console.warn('[AUTH] Akses ditolak untuk peran saat ini.');
      return false;
    }
    return true;
  }

  // Periodic check for idle timeout (ticks down only when no user activity)
  setInterval(() => {
    if (currentUserRole && currentUserRole !== 'guest') {
      if (Date.now() - lastUserActivity >= IDLE_TIMEOUT_MS) {
        triggerSessionExpired(T('Your session expired due to inactivity for 30 minutes. Please log in again.'));
      }
    }
  }, 10000);

  const CATEGORY_COLORS = {
    person: '#ff9800',
    vehicle: '#00e676',
    animal: '#b388ff',
    bicycle: '#00e5ff',
    motorcycle: '#ffea00',
    bus: '#00b0ff',
    truck: '#76ff03',
    other: '#ff4081'
  };

  const CATEGORY_ICONS = {
    person: '🚶',
    vehicle: '🚗',
    animal: '🐕',
    bicycle: '🚲',
    motorcycle: '🏍️',
    bus: '🚌',
    truck: '🚚',
    other: '⚡'
  };

  function areCategoriesEqual(catsA, catsB) {
    if (!catsA || !catsB) return false;
    const a = Array.isArray(catsA) ? catsA : Array.from(catsA);
    const b = Array.isArray(catsB) ? catsB : Array.from(catsB);
    if (a.length !== b.length) return false;
    const setA = new Set(a);
    return b.every(c => setA.has(c));
  }

  function getMultiCategoryGradient(categories) {
    if (!categories || categories.length === 0) return CATEGORY_COLORS.other;
    const uniqueCats = Array.from(new Set(categories));
    if (uniqueCats.length === 1) return CATEGORY_COLORS[uniqueCats[0]] || CATEGORY_COLORS.other;

    const step = 100 / uniqueCats.length;
    const stops = uniqueCats.map((cat, i) => {
      const color = CATEGORY_COLORS[cat] || CATEGORY_COLORS.other;
      const startPct = (i * step).toFixed(2);
      const endPct = ((i + 1) * step).toFixed(2);
      return `${color} ${startPct}%, ${color} ${endPct}%`;
    });
    return `linear-gradient(180deg, ${stops.join(', ')})`;
  } 
  const jumpState = {
    calendarYear: null,
    calendarMonth: null,
    selectedDate: null,
    availableDates: new Set(),
    mode: 'hour',
    hour: null,
    minute: null,
    second: null,
    meridiem: 'AM'
  };

(function () {
  var EXPAND_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
  var COMPRESS_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3M16 3v3a2 2 0 0 0 2 2h3M3 16h3a2 2 0 0 1 2 2v3M21 16h-3a2 2 0 0 0-2 2v3"/></svg>';

  function fsElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }
  function requestFs(el) {
    try {
      if (el.requestFullscreen) return el.requestFullscreen();
      if (el.webkitRequestFullscreen) return el.webkitRequestFullscreen();
      if (el.webkitRequestFullScreen) return el.webkitRequestFullScreen();
    } catch (e) {}
  }
  function exitFs() {
    try {
      if (document.exitFullscreen) return document.exitFullscreen();
      if (document.webkitExitFullscreen) return document.webkitExitFullscreen();
    } catch (e) {}
  }
  function toggleFs(cell) {
    const entering = fsElement() !== cell;
    if (window.logActivity) window.logActivity('FULLSCREEN_TOGGLE', `${entering ? 'Entered' : 'Exited'} camera fullscreen ${cell.id || ''}`.trim());
    if (!entering) { exitFs(); } else { requestFs(cell); }
  }

  function makeButton(cell) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cam-fs-btn';
    btn.setAttribute('aria-label', T('Camera fullscreen'));
    btn.setAttribute('title', T('Fullscreen (ESC to exit)'));
    btn.innerHTML = EXPAND_SVG;
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      toggleFs(cell);
    });
    return btn;
  }

  function injectInto(cell) {
    if (!cell || cell.querySelector('.cam-fs-btn')) return;
    cell.appendChild(makeButton(cell));
  }

  function injectAll() {
    var cells = document.querySelectorAll('.cam-cell');
    for (var i = 0; i < cells.length; i++) injectInto(cells[i]);
  }

  function updateIcons() {
    var active = fsElement();
    var btns = document.querySelectorAll('.cam-fs-btn');
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      var cell = btn.closest ? btn.closest('.cam-cell') : null;
      var on = cell && active === cell;
      btn.innerHTML = on ? COMPRESS_SVG : EXPAND_SVG;
      btn.setAttribute('title', on ? T('Exit fullscreen (ESC)') : T('Fullscreen (ESC to exit)'));
    }
  }

  function start() {
    injectAll();
    var grid = document.getElementById('video-grid');
    if (grid && typeof MutationObserver !== 'undefined') {
      new MutationObserver(injectAll).observe(grid, { childList: true });
    }
    // Safety net in case cameras are rendered late by script.js
    var tries = 0;
    var iv = setInterval(function () {
      injectAll();
      if (++tries >= 12) clearInterval(iv);
    }, 700);
  }

  document.addEventListener('fullscreenchange', updateIcons);
  document.addEventListener('webkitfullscreenchange', updateIcons);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();

  const grid = document.getElementById('video-grid');
  const camStatusState = {};
  streams.forEach(stream => {
    const cell = document.createElement('div');
    cell.className = 'cam-cell';
    cell.id = `cam-cell-${stream.id}`;

    const video = document.createElement('video');
    video.id = `video-${stream.id}`;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.setAttribute('aria-label', `Live ${stream.name}`);

    const status = document.createElement('span');
    status.className = 'cam-status-tag';
    status.id = `cam-status-${stream.id}`;
    status.textContent = T('Connecting');
    camStatusState[stream.id] = { state: 'connecting', textKey: 'Connecting' };

    const name = document.createElement('span');
    name.className = 'cam-name-tag';
    name.textContent = `CAM 0${stream.id} - ${stream.name}`;

    cell.appendChild(video);
    cell.appendChild(status);
    cell.appendChild(name);
    grid.appendChild(cell);
  });

  let streamsInitialized = false;
  const hlsInstances = [];
  const hlsRetryTimers = [];

  function setCamStatus(id, state, textKey) {
    camStatusState[id] = { state, textKey };
    const el = document.getElementById(`cam-status-${id}`);
    if (!el) return;
    el.textContent = T(textKey);
    el.classList.toggle('is-online', state === 'online');
    el.classList.toggle('is-offline', state === 'offline');
  }

  function clearHlsRetryTimers() {
    while (hlsRetryTimers.length) clearTimeout(hlsRetryTimers.pop());
  }

  function stopLiveStreams() {
    clearHlsRetryTimers();
    streamsInitialized = false;
    hlsInstances.forEach(h => {
      try { h.destroy(); } catch (e) {}
    });
    hlsInstances.length = 0;
    streams.forEach(stream => {
      const v = document.getElementById(`video-${stream.id}`);
      if (v) {
        try { v.pause(); } catch (e) {}
        try { v.removeAttribute('src'); v.load(); } catch (e) {}
      }
      setCamStatus(stream.id, 'offline', 'Stopped');
    });
  }
  window.stopLiveStreams = stopLiveStreams;

  function startLiveStreams() {
    if (streamsInitialized) {
      resumeLiveStreamsAfterPlayback();
      return;
    }
    streamsInitialized = true;

    streams.forEach((stream, idx) => {
      setTimeout(() => {
        if (!streamsInitialized) return;
        const video = document.getElementById(`video-${stream.id}`);
        if (!video) return;
        const url = `./Streams/cam${stream.id}/index.m3u8`;
        setCamStatus(stream.id, 'connecting', 'Connecting');

        if (window.Hls && Hls.isSupported()) {
          const hls = new Hls({
            lowLatencyMode: true,
            liveSyncDuration: LIVE_DELAY_SEC,
            liveMaxLatencyDuration: LIVE_DELAY_SEC + 3,
            backBufferLength: 0,
            maxLiveSyncPlaybackRate: 1.5,
            manifestLoadingMaxRetry: 1,
            manifestLoadingRetryDelay: 1000,
            levelLoadingMaxRetry: 2,
            fragLoadingMaxRetry: 2
          });
          hlsInstances.push(hls);
          hls.loadSource(url);
          hls.attachMedia(video);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            setCamStatus(stream.id, 'online', 'Live');
            video.play().catch(() => null);
            applyLiveDelay(video);
          });
          hls.on(Hls.Events.ERROR, (event, data) => {
            if (!data.fatal) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              try { hls.recoverMediaError(); } catch (e) {}
              return;
            }
            setCamStatus(stream.id, 'offline', 'Offline');
            // Slow retry avoids request storms for offline cameras.
            const timer = setTimeout(() => {
              if (!streamsInitialized) return;
              try { hls.loadSource(url); } catch (e) {}
            }, 15000);
            hlsRetryTimers.push(timer);
          });
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = url;
          video.addEventListener('playing', () => setCamStatus(stream.id, 'online', 'Live'), { once: true });
          video.addEventListener('error', () => setCamStatus(stream.id, 'offline', 'Offline'), { once: true });
          video.play().catch(() => {
            setCamStatus(stream.id, 'offline', 'Offline');
          });
        } else {
          setCamStatus(stream.id, 'offline', 'Unsupported');
        }
      }, idx * 80);
    });
  }
  window.startLiveStreams = startLiveStreams;

  function pauseLiveStreamsForPlayback() {
    hlsInstances.forEach(h => {
      try { h.stopLoad(); } catch (e) {}
    });
    streams.forEach(stream => {
      const v = document.getElementById(`video-${stream.id}`);
      if (v && !v.paused) v.pause();
    });
  }

  function resumeLiveStreamsAfterPlayback() {
    hlsInstances.forEach(h => {
      try { h.startLoad(); } catch (e) {}
    });
    streams.forEach(stream => {
      const v = document.getElementById(`video-${stream.id}`);
      if (v && v.paused) v.play().catch(() => {});
    });
  }

  const historyPlayer = document.getElementById('historyPlayer');
  const preloadPrevPlayer = document.getElementById('preloadPrevPlayer');
  const preloadNextPlayer = document.getElementById('preloadNextPlayer');
  const fileListDiv = document.getElementById('fileList');
  const playingNowSpan = document.getElementById('playing-now');

  let currentPlaybackSpeed = 1.0;
  let currentlyPreloadingPrev = null;
  let currentlyPreloadingNext = null;

  function changePlaybackSpeed(val) {
    currentPlaybackSpeed = parseFloat(val) || 1.0;
    if (historyPlayer) {
      historyPlayer.playbackRate = currentPlaybackSpeed;
    }
    const sel = document.getElementById('playbackSpeedSelect');
    if (sel && parseFloat(sel.value) !== currentPlaybackSpeed) {
      sel.value = String(currentPlaybackSpeed);
    }
    logActivity('PLAYBACK_SPEED', `Playback speed ${currentPlaybackSpeed}x${selectedRecording ? ' file=' + selectedRecording.name : ''}`);
  }
  window.changePlaybackSpeed = changePlaybackSpeed;

  function multiBufferAdjacentMinutes() {
    if (playbackIndex < 0 || playbackQueue.length === 0) {
      const statusBadge = document.getElementById('nvr-buffer-status');
      if (statusBadge) statusBadge.style.display = 'none';
      return;
    }
    // Only pre-buffer when current video is at least 45 seconds in to avoid loading 3 videos at once
    if (historyPlayer && historyPlayer.currentTime < 45) {
      return;
    }
    const cam = (selectedRecording && selectedRecording.cam) || activeTimelineCam;
    const nextItem = (playbackIndex + 1 < playbackQueue.length) ? playbackQueue[playbackIndex + 1] : null;

    let bufferedLabels = [];

    // Pre-buffer next minute (N + 1)
    if (preloadNextPlayer && nextItem) {
      if (nextItem.name !== currentlyPreloadingNext) {
        currentlyPreloadingNext = nextItem.name;
        preloadNextPlayer.src = `/recordings/${nextItem.cam || cam}/${nextItem.name}`;
        preloadNextPlayer.load();
      }
      bufferedLabels.push(`${nextItem.name.slice(11, 16)} ▶`);
    } else if (preloadNextPlayer && !nextItem) {
      currentlyPreloadingNext = null;
      preloadNextPlayer.removeAttribute('src');
    }

    const statusBadge = document.getElementById('nvr-buffer-status');
    if (statusBadge) {
      if (bufferedLabels.length > 0) {
        statusBadge.style.display = 'inline-block';
        statusBadge.textContent = `⚡ Buffered: ${bufferedLabels.join(' | ')}`;
      } else {
        statusBadge.style.display = 'none';
      }
    }
  }

  function preloadNextMinute() {
    multiBufferAdjacentMinutes();
  }


  // Fungsi Baru untuk Auto-Login sebagai Guest
  // Fungsi Auto-Login sebagai Guest yang Sudah Diperbaiki
async function loginAsGuest() {
    const msgEl = document.getElementById('login-error');
    if (msgEl) {
        msgEl.style.color = 'var(--accent-2)';
        msgEl.textContent = T('Connecting as guest...');
    }
    try {
        const res = await fetch('/api/guest-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}'
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
            if (msgEl) {
                msgEl.style.color = 'var(--accent-1)';
                msgEl.textContent = T('Guest login successful! Loading page...');
            }
            window.location.reload();
        } else if (msgEl) {
            msgEl.style.color = 'var(--accent-3)';
            msgEl.textContent = LM(data.message || data.error) || T('Guest login failed.');
        }
    } catch (e) {
        if (msgEl) {
            msgEl.style.color = 'var(--accent-3)';
            msgEl.textContent = T('A network error occurred.');
        }
    }
}

  // Helper to dynamically add, update, or remove detection badges on a file item
  function updateFileItemBadge(item, summaryObj) {
    if (!item) return;
    let badgeWrap = item.querySelector('.file-item-badge-wrap');
    if (summaryObj && summaryObj.summary && Object.keys(summaryObj.summary).length > 0) {
      if (!badgeWrap) {
        badgeWrap = document.createElement('span');
        badgeWrap.className = 'file-item-badge-wrap';
        item.appendChild(badgeWrap);
      } else {
        badgeWrap.innerHTML = '';
      }
      for (const [cat, count] of Object.entries(summaryObj.summary)) {
        const badge = document.createElement('span');
        badge.className = `file-item-badge badge-${cat}`;
        badge.textContent = `${CATEGORY_ICONS[cat] || '⚡'} ${count}`;
        badgeWrap.appendChild(badge);
      }
    } else if (badgeWrap) {
      badgeWrap.remove();
    }
  }

  function pad2(n) { return String(n).padStart(2, '0'); }
  function formatLocalDate(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  function startOfLocalDay(offsetDays = 0) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays, 0, 0, 0, 0);
  }
  function computePlaybackPresetRange(preset) {
    const todayStart = startOfLocalDay(0);
    const tomorrowStart = startOfLocalDay(1);
    if (preset === 'today') return { startMs: todayStart.getTime(), endMs: tomorrowStart.getTime() };
    if (preset === 'yesterday') return { startMs: startOfLocalDay(-1).getTime(), endMs: todayStart.getTime() };
    if (preset === 'last30days') return { startMs: startOfLocalDay(-30).getTime(), endMs: tomorrowStart.getTime() };
    return { startMs: startOfLocalDay(-7).getTime(), endMs: tomorrowStart.getTime() };
  }
  function getSelectedPlaybackCamsFromControls() {
    return Array.from(document.querySelectorAll('.pb-cam-filter:checked')).map(el => el.value);
  }
  function setCustomRangeDefaults() {
    const startEl = document.getElementById('pbStartDate');
    const endEl = document.getElementById('pbEndDate');
    const startTimeEl = document.getElementById('pbStartTime');
    const endTimeEl = document.getElementById('pbEndTime');
    if (startEl && !startEl.value) startEl.value = formatLocalDate(startOfLocalDay(-7));
    if (endEl && !endEl.value) endEl.value = formatLocalDate(startOfLocalDay(0));
    if (startTimeEl && !startTimeEl.value) startTimeEl.value = '00:00';
    if (endTimeEl && !endTimeEl.value) endTimeEl.value = '23:59';
  }
  function handlePlaybackDateRangeChange() {
    const rangeEl = document.getElementById('pbDateRange');
    const customEl = document.getElementById('pbCustomRange');
    if (!rangeEl || !customEl) return;
    const isCustom = rangeEl.value === 'custom';
    customEl.hidden = !isCustom;
    if (isCustom) setCustomRangeDefaults();
  }
  window.handlePlaybackDateRangeChange = handlePlaybackDateRangeChange;

  function renderPlaybackLabelChips() {
    const wrap = document.getElementById('pbLabelChips');
    if (!wrap) return;
    wrap.innerHTML = '';
    playbackFilterLabels.forEach(label => {
      const chip = document.createElement('span');
      chip.className = 'filter-chip';
      chip.textContent = label;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'x';
      btn.title = T('Remove filter {name}', { name: label });
      btn.addEventListener('click', () => {
        playbackFilterLabels = playbackFilterLabels.filter(l => l !== label);
        renderPlaybackLabelChips();
      });
      chip.appendChild(btn);
      wrap.appendChild(chip);
    });
  }
  window.removePlaybackDraftLabel = function(label) {
    playbackFilterLabels = playbackFilterLabels.filter(l => l !== label);
    renderPlaybackLabelChips();
  };

  async function loadPlaybackLabelOptions() {
    const select = document.getElementById('pbLabelSelect');
    if (!select) return;
    try {
      const cams = getSelectedPlaybackCamsFromControls();
      const res = await fetch(`/api/recordings/labels?cams=${encodeURIComponent(cams.join(','))}`);
      if (!checkAuthStatus(res) || !res.ok) return;
      const data = await res.json();
      if (!data.success || !Array.isArray(data.labels)) return;
      select.innerHTML = '';
      const placeholderOpt = document.createElement('option');
      placeholderOpt.value = '';
      placeholderOpt.textContent = T('Add detection object...');
      select.appendChild(placeholderOpt);
      data.labels.forEach(item => {
        const opt = document.createElement('option');
        opt.value = item.label;
        opt.textContent = `${item.label} (${item.count})`;
        select.appendChild(opt);
      });
      playbackLabelOptionsLoaded = true;
    } catch (e) {
      console.warn('Gagal memuat label deteksi:', e);
    }
  }

  function setPlaybackFiltersCollapsed(collapsed) {
    const sidebar = document.getElementById('playback-filters');
    const btn = document.getElementById('togglePlaybackFilters');
    if (!sidebar) return;
    sidebar.classList.toggle('collapsed', collapsed);
    try { localStorage.setItem('playback_filters_collapsed', String(collapsed)); } catch (e) {}
    if (btn) {
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.textContent = collapsed ? T('Show Filters') : T('Hide Filters');
    }
  }
  function togglePlaybackFilters() {
    const sidebar = document.getElementById('playback-filters');
    if (!sidebar) return;
    setPlaybackFiltersCollapsed(!sidebar.classList.contains('collapsed'));
  }
  window.togglePlaybackFilters = togglePlaybackFilters;

  function normalizePlaybackMode(mode) {
    return mode === 'list' ? 'list' : 'timeline';
  }

  function getSavedPlaybackMode() {
    try {
      const saved = localStorage.getItem('playback_mode');
      if (saved === 'timeline' || saved === 'list') return saved;
    } catch (e) {}
    return 'timeline';
  }

  function setPlaybackMode(mode, options = {}) {
    const nextMode = normalizePlaybackMode(mode);
    const changed = nextMode !== playbackMode;
    playbackMode = nextMode;

    const panel = document.getElementById('playback-panel');
    if (panel) panel.dataset.playbackMode = nextMode;

    document.querySelectorAll('.playback-mode-tab').forEach(tab => {
      const selected = tab.dataset.mode === nextMode;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
    });

    const timelinePanel = document.getElementById('playback-timeline-panel');
    const listPanel = document.getElementById('playback-list-panel');
    const timelineActions = document.getElementById('playbackTimelineActions');
    const displaySection = document.getElementById('pbDisplaySection');
    if (timelinePanel) timelinePanel.hidden = nextMode !== 'timeline';
    if (listPanel) listPanel.hidden = nextMode !== 'list';
    if (timelineActions) timelineActions.hidden = nextMode !== 'timeline';
    if (displaySection) displaySection.hidden = nextMode !== 'list';

    try { localStorage.setItem('playback_mode', nextMode); } catch (e) {}

    if (nextMode === 'list' && changed) {
      continuousPlayback = false;
      if (historyPlayer) {
        try { historyPlayer.pause(); } catch (e) {}
      }
    }
    if (nextMode === 'timeline') {
      requestAnimationFrame(() => { drawNVRTimeline(); });
    }
    return nextMode;
  }
  window.setPlaybackMode = setPlaybackMode;

  function initPlaybackMode() {
    const tabs = document.getElementById('playbackModeTabs');
    if (tabs && !tabs.dataset.bound) {
      tabs.dataset.bound = '1';
      tabs.addEventListener('keydown', (event) => {
        const tab = event.target && event.target.closest ? event.target.closest('.playback-mode-tab') : null;
        if (!tab) return;
        const allTabs = Array.from(tabs.querySelectorAll('.playback-mode-tab'));
        const index = allTabs.indexOf(tab);
        if (index < 0) return;
        let nextIndex = index;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % allTabs.length;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + allTabs.length) % allTabs.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = allTabs.length - 1;
        else return;
        event.preventDefault();
        allTabs[nextIndex].focus();
        allTabs[nextIndex].scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    }
    if (!playbackModeInitialized) {
      playbackModeInitialized = true;
      setPlaybackMode(getSavedPlaybackMode(), { initial: true });
    } else {
      setPlaybackMode(playbackMode, { initial: true });
    }
  }

  function initPlaybackFilterControls() {
    const rangeEl = document.getElementById('pbDateRange');
    if (!rangeEl) return;
    rangeEl.value = 'last7days';
    const customEl = document.getElementById('pbCustomRange');
    if (customEl) customEl.hidden = true;
    document.querySelectorAll('.pb-cam-filter').forEach(cb => { cb.checked = true; });
    const detEl = document.getElementById('pbDetectionFilter');
    if (detEl) detEl.value = 'all';
    const pageEl = document.getElementById('pbPageSize');
    if (pageEl) pageEl.value = '20';
    const sortEl = document.getElementById('playbackSortField');
    if (sortEl) sortEl.value = 'timestamp';
    const orderBtn = document.getElementById('playbackSortOrderBtn');
    if (orderBtn) orderBtn.textContent = 'DESC';
    playbackFilterLabels = [];
    renderPlaybackLabelChips();
    const labelSelect = document.getElementById('pbLabelSelect');
    if (labelSelect && !labelSelect.dataset.bound) {
      labelSelect.dataset.bound = '1';
      labelSelect.addEventListener('change', () => {
        const value = labelSelect.value;
        if (value && !playbackFilterLabels.includes(value)) {
          playbackFilterLabels.push(value);
          renderPlaybackLabelChips();
        }
        labelSelect.value = '';
      });
    }
    let stored = null;
    try { stored = localStorage.getItem('playback_filters_collapsed'); } catch (e) {}
    const defaultCollapsed = stored !== null ? stored === 'true' : window.matchMedia('(max-width: 1100px)').matches;
    setPlaybackFiltersCollapsed(defaultCollapsed);
  }

  function renderActivePlaybackFilters() {
    const wrap = document.getElementById('playback-active-filters');
    if (!wrap) return;
    wrap.innerHTML = '';
    const chips = [];
    const f = appliedPlaybackFilters;
    if (f.dateRange && f.dateRange !== 'last7days') {
      const dateRangeLabel = f.dateRange === 'today' ? T('Today')
        : f.dateRange === 'yesterday' ? T('Yesterday')
        : f.dateRange === 'last30days' ? T('Last 30 days')
        : f.dateRange === 'custom' ? T('Custom range') : T('Last 7 days');
      let dateLabel = dateRangeLabel;
      if (f.dateRange === 'custom' && f.startMs && f.endMs) {
        const sd = new Date(f.startMs); const ed = new Date(f.endMs - 1000);
        dateLabel = `${formatLocalDate(sd)} ${pad2(sd.getHours())}:${pad2(sd.getMinutes())} - ${formatLocalDate(ed)} ${pad2(ed.getHours())}:${pad2(ed.getMinutes())}`;
      }
      chips.push({ key: 'dateRange', label: T('Date: {label}', { label: dateLabel }) });
    }
    if (f.cams.length < 4) {
      f.cams.forEach(cam => chips.push({ key: 'cams', value: cam, label: T('Camera: {label}', { label: (CAMERA_SHORT[cam] || cam) }) }));
    }
    if (f.hasDetection === 'yes') chips.push({ key: 'hasDetection', label: T('With detections') });
    if (f.hasDetection === 'no') chips.push({ key: 'hasDetection', label: T('Without detections') });
    (f.labels || []).forEach(label => chips.push({ key: 'label', value: label, label: T('Object: {label}', { label }) }));
    if (chips.length === 0) { wrap.hidden = true; return; }
    wrap.hidden = false;
    const prefix = document.createElement('span');
    prefix.className = 'active-filters-label';
    prefix.textContent = T('Active filters:');
    wrap.appendChild(prefix);
    chips.forEach(chipDef => {
      const chip = document.createElement('span');
      chip.className = 'filter-chip';
      chip.textContent = chipDef.label;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'x';
      btn.title = T('Remove filter');
      btn.addEventListener('click', () => removePlaybackFilter(chipDef.key, chipDef.value));
      chip.appendChild(btn);
      wrap.appendChild(chip);
    });
  }

  function removePlaybackFilter(key, value) {
    if (key === 'dateRange') {
      const el = document.getElementById('pbDateRange');
      if (el) el.value = 'last7days';
      handlePlaybackDateRangeChange();
    } else if (key === 'cams') {
      document.querySelectorAll('.pb-cam-filter').forEach(cb => { cb.checked = true; });
    } else if (key === 'hasDetection') {
      const el = document.getElementById('pbDetectionFilter');
      if (el) el.value = 'all';
    } else if (key === 'label') {
      playbackFilterLabels = playbackFilterLabels.filter(l => l !== value);
      renderPlaybackLabelChips();
    }
    applyPlaybackFilters({ silent: false });
  }

  async function loadAvailableRecordingDates(cams, range = null) {
    try {
      const params = new URLSearchParams({ cams: (cams || []).join(',') });
      if (range && range.startMs) params.set('startMs', String(range.startMs));
      if (range && range.endMs) params.set('endMs', String(range.endMs));
      const res = await fetch(`/api/recordings/dates?${params.toString()}`);
      if (!checkAuthStatus(res) || !res.ok) return [];
      const data = await res.json();
      if (!data.success || !Array.isArray(data.dates)) return [];
      return data.dates;
    } catch (e) {
      return [];
    }
  }

  function readPlaybackFilterDraft() {
    const rangeEl = document.getElementById('pbDateRange');
    const dateRange = rangeEl ? rangeEl.value : 'last7days';
    let startMs = null;
    let endMs = null;
    if (dateRange === 'custom') {
      const sdEl = document.getElementById('pbStartDate');
      const stEl = document.getElementById('pbStartTime');
      const edEl = document.getElementById('pbEndDate');
      const etEl = document.getElementById('pbEndTime');
      if (!sdEl || !stEl || !edEl || !etEl || !sdEl.value || !edEl.value) {
        return { error: 'Complete start and end dates for the custom range.' };
      }
      const [sy, sm, sday] = sdEl.value.split('-').map(Number);
      const [sh, smin] = (stEl.value || '00:00').split(':').map(Number);
      const [ey, em, eday] = edEl.value.split('-').map(Number);
      const [eh, emin] = (etEl.value || '23:59').split(':').map(Number);
      startMs = new Date(sy, sm - 1, sday, sh, smin, 0, 0).getTime();
      endMs = new Date(ey, em - 1, eday, eh, emin, 59, 999).getTime() + 1;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        return { error: 'End time must be after start time.' };
      }
    } else {
      const preset = computePlaybackPresetRange(dateRange);
      startMs = preset.startMs;
      endMs = preset.endMs;
    }
    const cams = getSelectedPlaybackCamsFromControls();
    if (cams.length === 0) return { error: 'Select at least one camera.' };
    const detectionEl = document.getElementById('pbDetectionFilter');
    const hasDetection = detectionEl ? detectionEl.value : 'all';
    const pageEl = document.getElementById('pbPageSize');
    const pageSize = Math.max(1, parseInt(pageEl ? pageEl.value : '20', 10) || 20);
    return {
      dateRange, startMs, endMs, cams,
      hasDetection, labels: [...playbackFilterLabels], pageSize
    };
  }

  async function applyPlaybackFilters(options = {}) {
    if (currentUserRole !== 'admin' && currentUserRole !== 'superadmin') return;
    const errEl = document.getElementById('pbCameraError');
    const draft = readPlaybackFilterDraft();
    if (draft.error) {
      if (errEl) {
        errEl.textContent = T(draft.error);
        errEl.hidden = false;
      }
      return;
    }
    if (errEl) errEl.hidden = true;
    const previousCam = activeTimelineCam;
    appliedPlaybackFilters = draft;
    if (!draft.cams.includes(activeTimelineCam)) activeTimelineCam = draft.cams[0];
    const camSelect = document.getElementById('camSelect');
    if (camSelect) camSelect.value = activeTimelineCam;
    playbackPage = 1;
    await loadPlaybackLabelOptions();
    await fetchPlaybackList();
    const datesInRange = await loadAvailableRecordingDates(draft.cams, { startMs: draft.startMs, endMs: draft.endMs });
    const dateStrings = datesInRange.map(d => d.date);
    let targetDate = selectedNVRDate;
    if (!targetDate || !dateStrings.includes(targetDate)) {
      targetDate = dateStrings.length ? dateStrings[dateStrings.length - 1] : '';
    }
    if (!targetDate) {
      selectedNVRDate = '';
      timelineLoadedCam = null;
      recordingsIndex = [];
      playbackQueue = [];
      selectedRecording = null;
      nvrDetectionEvents = [];
      nvrFileSummaries = {};
      drawNVRTimeline();
    } else {
      selectedNVRDate = targetDate;
      await loadTimelineDay(activeTimelineCam, targetDate);
    }
    const allDates = await loadAvailableRecordingDates(draft.cams);
    availableRecordingDates = allDates.map(d => d.date);
    renderActivePlaybackFilters();
    if (!options.silent) {
      logActivity('FILTER_APPLY', `dateRange=${draft.dateRange}, cams=${draft.cams.join(',')}, detection=${draft.hasDetection}, labels=${(draft.labels || []).join('|') || '-'}, pageSize=${draft.pageSize}`);
    }
    if (window.matchMedia('(max-width: 1100px)').matches && !options.keepSidebarOpen) {
      setPlaybackFiltersCollapsed(true);
    }
  }
  window.applyPlaybackFilters = applyPlaybackFilters;

  async function resetPlaybackFilters() {
    initPlaybackFilterControls();
    if (playbackFilterLabels.length) { playbackFilterLabels = []; renderPlaybackLabelChips(); }
    await applyPlaybackFilters({ silent: true, keepSidebarOpen: false });
    logActivity('FILTER_RESET', 'Reset all playback filters');
  }
  window.resetPlaybackFilters = resetPlaybackFilters;

  function renderPlaybackList() {
    if (!fileListDiv) return;
    fileListDiv.innerHTML = '';
    currentSelectedFileEl = null;
    if (!Array.isArray(playbackListItems) || playbackListItems.length === 0) {
      const note = document.createElement('div');
      note.className = 'playback-empty-note';
      const idxBuilding = Boolean(lastPlaybackIndexStatus && lastPlaybackIndexStatus.building);
      note.textContent = idxBuilding
        ? T('Recording index is being built on the server. Try Refresh again shortly.')
        : T('No recordings match the filters.');
      fileListDiv.appendChild(note);
      return;
    }
    const frag = document.createDocumentFragment();
    playbackListItems.forEach(file => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'file-item';
      item.dataset.filename = file.filename;
      item.dataset.cam = file.cam;

      const main = document.createElement('div');
      main.className = 'file-item-main';
      const d = new Date(file.timestampMs);
      const timeSpan = document.createElement('span');
      timeSpan.className = 'file-item-time';
      timeSpan.textContent = `${formatLocalDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      const camSpan = document.createElement('span');
      camSpan.className = 'file-item-cam';
      camSpan.textContent = CAMERA_SHORT[file.cam] || file.cam;
      const nameSpan = document.createElement('span');
      nameSpan.className = 'file-item-name';
      nameSpan.textContent = file.filename;
      main.appendChild(timeSpan);
      main.appendChild(document.createTextNode(' '));
      main.appendChild(camSpan);
      main.appendChild(nameSpan);
      item.appendChild(main);

      const sizeSpan = document.createElement('span');
      sizeSpan.className = 'file-item-size';
      sizeSpan.textContent = formatBytes(file.sizeBytes || 0);
      item.appendChild(sizeSpan);

      if (file.summary && Object.keys(file.summary).length > 0) {
        updateFileItemBadge(item, { summary: file.summary });
      }
      const playSpan = document.createElement('span');
      playSpan.className = 'file-item-play';
      playSpan.textContent = T('Play');
      item.appendChild(playSpan);
      if (selectedRecording && selectedRecording.cam === file.cam && selectedRecording.name === file.filename) {
        item.classList.add('selected');
        currentSelectedFileEl = item;
      }
      item.addEventListener('click', () => playRecordingFromList(file));
      frag.appendChild(item);
    });
    fileListDiv.appendChild(frag);
  }

  let lastPlaybackIndexStatus = null;

  async function fetchPlaybackList(options = {}) {
    if (currentUserRole !== 'admin' && currentUserRole !== 'superadmin') return;
    if (playbackListLoading) return;
    playbackListLoading = true;
    const f = appliedPlaybackFilters;
    const totalEl = document.getElementById('playback-total-count');
    const prevBtn = document.getElementById('pbPrevPage');
    const nextBtn = document.getElementById('pbNextPage');
    const pageInfo = document.getElementById('pbPageInfo');
    const paginationEl = document.getElementById('playbackPagination');
    if (prevBtn) prevBtn.disabled = true;
    if (nextBtn) nextBtn.disabled = true;
    try {
      const params = new URLSearchParams({
        cams: f.cams.join(','),
        startMs: String(f.startMs),
        endMs: String(f.endMs),
        has_detection: f.hasDetection,
        page: String(playbackPage),
        limit: String(f.pageSize),
        sort: playbackSort.field,
        order: playbackSort.order
      });
      if (f.labels && f.labels.length) params.set('labels', f.labels.join(','));
      if (options.refresh) params.set('refresh', '1');
      const res = await fetch(`/api/recordings/query?${params.toString()}`);
      if (!checkAuthStatus(res)) return;
      const data = await res.json();
      if (!data.success) {
        if (fileListDiv) fileListDiv.innerHTML = '';
        if (fileListDiv) {
          const errNote = document.createElement('div');
          errNote.className = 'playback-empty-note';
          errNote.textContent = T('Failed to load recordings.');
          fileListDiv.appendChild(errNote);
        }
        return;
      }
      lastPlaybackIndexStatus = data.indexing || null;
      playbackListItems = data.recordings || [];
      const pg = data.pagination || { page: 1, pages: 1, total: playbackListItems.length };
      playbackTotal = Number(pg.total) || 0;
      playbackTotalPages = Math.max(1, Number(pg.pages) || 1);
      if (playbackPage > playbackTotalPages) playbackPage = playbackTotalPages;
      if (totalEl) {
        let text = T('{n} recordings', { n: playbackTotal.toLocaleString(window.I18N ? window.I18N.locale() : undefined) });
        if (lastPlaybackIndexStatus && lastPlaybackIndexStatus.building) text += T(' (index updating...)');
        totalEl.textContent = text;
      }
      if (paginationEl) paginationEl.hidden = playbackTotalPages <= 1;
      if (pageInfo) pageInfo.textContent = T('Page {page} / {pages}', { page: playbackPage, pages: playbackTotalPages });
      if (prevBtn) prevBtn.disabled = playbackPage <= 1;
      if (nextBtn) nextBtn.disabled = playbackPage >= playbackTotalPages;
      renderPlaybackList();
    } catch (e) {
      console.error('Gagal memuat daftar rekaman:', e);
      if (fileListDiv) fileListDiv.innerHTML = '';
      if (fileListDiv) {
        const errNote = document.createElement('div');
        errNote.className = 'playback-empty-note';
        errNote.textContent = T('Connection error while loading recordings.');
        fileListDiv.appendChild(errNote);
      }
    } finally {
      playbackListLoading = false;
    }
  }
  window.fetchPlaybackList = fetchPlaybackList;

  async function refreshPlaybackList() {
    logActivity('RECORDING_REFRESH', `Refreshed recording list page=${playbackPage}`);
    await fetchPlaybackList({ refresh: true });
    await loadPlaybackLabelOptions();
    if (selectedNVRDate && activeTimelineCam) {
      await loadTimelineDay(activeTimelineCam, selectedNVRDate, true);
      const allDates = await loadAvailableRecordingDates(appliedPlaybackFilters.cams);
      availableRecordingDates = allDates.map(d => d.date);
    }
  }
  window.refreshPlaybackList = refreshPlaybackList;

  function changePlaybackPage(delta) {
    const nextPage = Math.min(playbackTotalPages, Math.max(1, playbackPage + delta));
    if (nextPage === playbackPage) return;
    playbackPage = nextPage;
    logActivity('FILTER_PAGE', `Changed recording page to ${playbackPage}`);
    fetchPlaybackList();
  }
  window.changePlaybackPage = changePlaybackPage;

  function applyPlaybackSort() {
    const sortEl = document.getElementById('playbackSortField');
    if (!sortEl) return;
    playbackSort.field = sortEl.value || 'timestamp';
    playbackSort.order = playbackSort.field === 'timestamp' ? 'desc' : 'asc';
    const orderBtn = document.getElementById('playbackSortOrderBtn');
    if (orderBtn) orderBtn.textContent = playbackSort.order.toUpperCase();
    playbackPage = 1;
    logActivity('FILTER_SORT', `Sorted recordings by ${playbackSort.field} ${playbackSort.order}`);
    fetchPlaybackList();
  }
  window.applyPlaybackSort = applyPlaybackSort;

  function togglePlaybackSortOrder() {
    playbackSort.order = playbackSort.order === 'desc' ? 'asc' : 'desc';
    const orderBtn = document.getElementById('playbackSortOrderBtn');
    if (orderBtn) orderBtn.textContent = playbackSort.order.toUpperCase();
    playbackPage = 1;
    logActivity('FILTER_SORT', `Sorted recordings by ${playbackSort.field} ${playbackSort.order}`);
    fetchPlaybackList();
  }
  window.togglePlaybackSortOrder = togglePlaybackSortOrder;

  async function loadTimelineDay(cam, targetDate, forceFresh = false) {
    if (!targetDate) return;
    const [year, month, day] = targetDate.split('-').map(Number);
    const dayStart = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
    const dayEnd = new Date(year, month - 1, day + 1, 0, 0, 0, 0).getTime();
    try {
      const params = new URLSearchParams({
        cams: cam,
        startMs: String(dayStart),
        endMs: String(dayEnd),
        page: '1',
        limit: '5000',
        sort: 'timestamp',
        order: 'asc'
      });
      if (forceFresh) params.set('refresh', '1');
      const response = await fetch(`/api/recordings/query?${params.toString()}`);
      if (!checkAuthStatus(response)) return;
      const data = await response.json();
      if (!data.success || !Array.isArray(data.recordings)) return;
      recordingsIndex = data.recordings
        .map(r => ({
          cam: r.cam,
          name: r.filename,
          timestampMs: r.timestampMs,
          sizeBytes: r.sizeBytes,
          summary: r.summary || {},
          hasDetection: r.hasDetection
        }))
        .sort((a, b) => a.timestampMs - b.timestampMs);
      playbackQueue = recordingsIndex.slice();
      timelineLoadedCam = cam;
      const camSelect = document.getElementById('camSelect');
      if (camSelect) camSelect.value = cam;
      const camLabel = document.getElementById('nvr-timeline-cam');
      if (camLabel) camLabel.textContent = CAMERA_SHORT[cam] || cam;
      if (selectedRecording && ((selectedRecording.cam && selectedRecording.cam !== cam) || !selectedRecording.name || !selectedRecording.name.startsWith(targetDate))) {
        selectedRecording = null;
        playbackIndex = -1;
      }
      await loadDetectionEvents(cam, targetDate, forceFresh);
      drawNVRTimeline();
    } catch (err) {
      console.warn('Gagal memuat timeline hari:', err);
    }
  }

  async function playRecordingFromList(file) {
    if (!file) return;
    if (playbackMode !== 'timeline') setPlaybackMode('timeline');
    const fileDate = file.filename.slice(0, 10);
    activeTimelineCam = file.cam;
    const camSelect = document.getElementById('camSelect');
    if (camSelect) camSelect.value = file.cam;
    if (selectedNVRDate !== fileDate || timelineLoadedCam !== file.cam) {
      selectedNVRDate = fileDate;
      await loadTimelineDay(file.cam, fileDate);
    }
    playFileAtOffset(file.filename, 0, file.cam);
  }

  // Helper: Asynchronously fetch and render detection events
  async function loadDetectionEvents(cam, targetDate, forceFresh = false) {
    if (!targetDate) return;
    try {
      const freshQuery = forceFresh ? '&fresh=1' : '';
      const evRes = await fetch(`/api/events/${cam}?date=${targetDate}${freshQuery}`);
      if (!checkAuthStatus(evRes)) return;
      const evData = await evRes.json();
      if (activeTimelineCam !== cam || selectedNVRDate !== targetDate) return;

      if (evData && evData.success) {
        nvrFileSummaries = evData.fileSummaries || {};

        const fileTimeMap = new Map();
        recordingsIndex.forEach(f => {
          const d = new Date(f.timestampMs);
          fileTimeMap.set(f.name, d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds());
        });

        const rawEvents = [];
        const rawList = evData.events || [];
        for (let i = 0; i < rawList.length; i++) {
          const ev = rawList[i];
          let baseSec = fileTimeMap.get(ev.video);
          if (baseSec === undefined && ev.video) {
            const ts = parseRecordingTimestamp(ev.video);
            if (ts !== null) {
              const d = new Date(ts);
              baseSec = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
            }
          }
          if (baseSec !== undefined) {
            const eventStartSec = baseSec + (ev.startSec !== undefined ? ev.startSec : (ev.sec || 0));
            const eventEndSec = baseSec + (ev.endSec !== undefined ? ev.endSec : ((ev.sec || 0) + 1));
            rawEvents.push({
              ...ev,
              startSec: eventStartSec,
              endSec: eventEndSec,
              secondsFromMidnight: eventStartSec,
              spanDuration: Math.max(1, eventEndSec - eventStartSec)
            });
          }
        }

        rawEvents.sort((a, b) => a.startSec - b.startSec);

        const mergedEventSpans = [];
        let currentEventSpan = null;
        for (let i = 0; i < rawEvents.length; i++) {
          const ev = rawEvents[i];
          const evSec = ev.startSec;
          const evEnd = ev.endSec;
          const evCats = Array.isArray(ev.categories) && ev.categories.length > 0
            ? ev.categories
            : (ev.classes && Object.keys(ev.classes).length > 0 ? Object.keys(ev.classes) : ['other']);
          if (!currentEventSpan) {
            currentEventSpan = { startSec: evSec, endSec: evEnd, secondsFromMidnight: evSec, categories: [...evCats], classes: { ...(ev.classes || {}) }, count: ev.count || 1 };
          } else if (evSec <= currentEventSpan.endSec + 3 && areCategoriesEqual(currentEventSpan.categories, evCats)) {
            currentEventSpan.endSec = Math.max(currentEventSpan.endSec, evEnd);
            currentEventSpan.count += (ev.count || 1);
            for (const [cls, conf] of Object.entries(ev.classes || {})) {
              currentEventSpan.classes[cls] = Math.max(currentEventSpan.classes[cls] || 0, conf);
            }
          } else {
            mergedEventSpans.push(currentEventSpan);
            currentEventSpan = { startSec: evSec, endSec: evEnd, secondsFromMidnight: evSec, categories: [...evCats], classes: { ...(ev.classes || {}) }, count: ev.count || 1 };
          }
        }
        if (currentEventSpan) mergedEventSpans.push(currentEventSpan);
        nvrDetectionEvents = mergedEventSpans;
      } else {
        nvrFileSummaries = {};
        nvrDetectionEvents = [];
      }
      drawNVRTimeline();
    } catch (err) {
      console.warn('Gagal memuat data event deteksi:', err);
    }
  }

  // --- NVR Timeline Functions & State ---
  let isDraggingTimeline = false;
  let wasPlayingBeforeDrag = false;
  let dragStartX = 0;
  let dragStartTrackX = 0;
  let currentTrackX = 0;
  let draggedTimeSeconds = 0;
  let isPendingSeek = false;
  let pendingSeekTargetMs = 0;
  let timelineWindowHours = 1; // Default 1 hour across viewport
  // Cached layout values to avoid forced reflow during drag/hover
  let _cachedViewportW = 0;
  let _cachedTrackW = 0;
  let _cachedWrapperRect = null;
  let _playheadRafId = null;
  let _dragRafId = null;

  function getTrackWidth(viewportWidth) {
    return Math.max(viewportWidth, viewportWidth * (24 / timelineWindowHours));
  }

  let lastTimelineZoomLog = 0;
  function setTimelineWindow(hours) {
    timelineWindowHours = Math.max(0.1, Math.min(24, Number(hours)));
    const zoomNow = Date.now();
    if (zoomNow - lastTimelineZoomLog > 800) {
      lastTimelineZoomLog = zoomNow;
      logActivity('TIMELINE_ZOOM', `Timeline zoom ${timelineWindowHours} hours`);
    }
    
    // Update active button state
    document.querySelectorAll('.btn-zoom').forEach(btn => {
      const val = parseFloat(btn.dataset.zoom);
      if (Math.abs(val - timelineWindowHours) < 0.05) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

    drawNVRTimeline();
  }
  window.setTimelineWindow = setTimelineWindow;

  function alignTimelineToSeconds(seconds) {
    const timelineWrapper = document.getElementById('nvrTimelineWrapper');
    const track = document.getElementById('nvrTimelineTrack');
    if (!timelineWrapper || !track) return;
    
    const viewportWidth = _cachedViewportW || timelineWrapper.clientWidth;
    const trackWidth = _cachedTrackW || getTrackWidth(viewportWidth);

    const pct = seconds / 86400;
    const targetX = pct * trackWidth;
    currentTrackX = (viewportWidth / 2) - targetX;
    
    // Bounds clamping
    currentTrackX = Math.max(viewportWidth / 2 - trackWidth, Math.min(viewportWidth / 2, currentTrackX));
    
    track.style.transform = `translateX(${currentTrackX}px)`;
  }

  function drawNVRTimeline() {
    const track = document.getElementById('nvrTimelineTrack');
    const timelineWrapper = document.getElementById('nvrTimelineWrapper');
    if (!track || !timelineWrapper) return;

    const viewportWidth = timelineWrapper.clientWidth;
    if (!viewportWidth) return; // Hidden view; redraw when the view becomes visible.
    const trackWidth = getTrackWidth(viewportWidth);
    _cachedViewportW = viewportWidth;
    _cachedTrackW = trackWidth;
    track.style.width = `${trackWidth}px`;

    const frag = document.createDocumentFragment();

    // Calculate dynamic tick intervals based on zoom level (capped at minimum 5m to avoid creating 1440 DOM nodes)
    let stepMinutes = 15;
    if (timelineWindowHours >= 24) stepMinutes = 120;
    else if (timelineWindowHours >= 12) stepMinutes = 60;
    else if (timelineWindowHours >= 6) stepMinutes = 30;
    else if (timelineWindowHours >= 2) stepMinutes = 15;
    else if (timelineWindowHours >= 1) stepMinutes = 10;
    else stepMinutes = 5; // Minimum 5 mins (max 288 ticks across 24h instead of 1,440)

    for (let totalMinutes = 0; totalMinutes < 1440; totalMinutes += stepMinutes) {
      const h = Math.floor(totalMinutes / 60);
      const m = totalMinutes % 60;
      const tick = document.createElement('div');
      tick.className = 'nvr-tick';
      tick.style.left = `${(totalMinutes / 1440) * 100}%`;
      tick.innerHTML = `<span>${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}</span>`;
      frag.appendChild(tick);
    }
    // Final 24:00 tick
    const tick24 = document.createElement('div');
    tick24.className = 'nvr-tick';
    tick24.style.left = `100%`;
    tick24.innerHTML = `<span>24:00</span>`;
    frag.appendChild(tick24);

    if (selectedNVRDate && playbackQueue.length > 0) {
      // Merge contiguous 1-minute recording files into continuous time spans
      // This drops DOM element count from ~1,440 down to just 1 to 5 blocks
      const mergedSpans = [];
      let currentSpan = null;

      playbackQueue.forEach(file => {
        const fileDate = new Date(file.timestampMs);
        const startSec = fileDate.getHours() * 3600 + fileDate.getMinutes() * 60;
        const endSec = startSec + 60; // 1 minute segment

        if (!currentSpan) {
          currentSpan = { startSec, endSec, count: 1 };
        } else if (startSec <= currentSpan.endSec + 10) { // Contiguous or minor jitter <= 10s
          currentSpan.endSec = Math.max(currentSpan.endSec, endSec);
          currentSpan.count++;
        } else {
          mergedSpans.push(currentSpan);
          currentSpan = { startSec, endSec, count: 1 };
        }
      });
      if (currentSpan) mergedSpans.push(currentSpan);

      mergedSpans.forEach(span => {
        const leftPx = (span.startSec / 86400) * trackWidth;
        const widthPx = Math.max(((span.endSec - span.startSec) / 86400) * trackWidth, 3);

        const block = document.createElement('div');
        block.className = 'nvr-record-block';
        block.style.left = `${leftPx}px`;
        block.style.width = `${widthPx}px`;
        
        const startH = Math.floor(span.startSec / 3600);
        const startM = Math.floor((span.startSec % 3600) / 60);
        const endH = Math.floor(span.endSec / 3600);
        const endM = Math.floor((span.endSec % 3600) / 60);
        block.title = `${String(startH).padStart(2, '0')}:${String(startM).padStart(2, '0')} - ${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')} (${span.count} clips)`;
        
        frag.appendChild(block);
      });

      // Render AI Detection Event Markers as merged spans (drops 10,000+ DOM nodes down to ~50 spans)
      nvrDetectionEvents.forEach(span => {
        const leftPx = (span.startSec / 86400) * trackWidth;
        const widthPx = Math.max(((span.endSec - span.startSec) / 86400) * trackWidth, 5); // Minimum 5px visible width

        const marker = document.createElement('div');
        marker.className = 'nvr-event-marker';
        marker.style.left = `${leftPx}px`;
        marker.style.width = `${widthPx}px`;
        marker.style.background = getMultiCategoryGradient(span.categories);
        marker.dataset.seekSec = span.startSec;

        const isIncident = (span.categories || []).some(c => c === 'person' || c === 'animal') || (span.categories && span.categories.length > 1);
        marker.style.zIndex = isIncident ? '7' : '5';

        const startH = Math.floor(span.startSec / 3600);
        const startM = Math.floor((span.startSec % 3600) / 60);
        const startS = span.startSec % 60;
        const endH = Math.floor(span.endSec / 3600);
        const endM = Math.floor((span.endSec % 3600) / 60);
        const endS = span.endSec % 60;

        const timeStr = `${String(startH).padStart(2, '0')}:${String(startM).padStart(2, '0')}:${String(startS).padStart(2, '0')} - ${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}:${String(endS).padStart(2, '0')}`;

        const classList = Object.entries(span.classes || {})
          .map(([cls, conf]) => `${CATEGORY_ICONS[cls] || '⚡'} ${cls} (${Math.round(conf * 100)}%)`)
          .join(' · ');

        marker.title = `🔔 [${timeStr}] ${classList || (span.categories || []).map(c => `${CATEGORY_ICONS[c] || '⚡'} ${c}`).join(', ')} (${span.count} deteksi - Klik untuk memutar)`;

        frag.appendChild(marker);
      });
    }

    // Single atomic mount pass
    track.replaceChildren(frag);

    const dateLabel = document.getElementById('nvr-timeline-date');
    if (dateLabel) {
      dateLabel.textContent = selectedNVRDate ? T('Footage: {date}', { date: selectedNVRDate }) : T('Footage: -');
    }

    // Sync track scroll position to current video playback time
    if (selectedRecording) {
      const file = playbackQueue.find(f => f.name === selectedRecording.name);
      if (file) {
        const currentMs = file.timestampMs + (historyPlayer.currentTime * 1000);
        const date = new Date(currentMs);
        const sec = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
        alignTimelineToSeconds(sec);
      } else {
        alignTimelineToSeconds(0);
      }
    } else {
      alignTimelineToSeconds(0);
    }
  }

  function getCurrentPlaybackSecondsFromMidnight() {
    if (!selectedRecording) return 0;
    const file = playbackQueue.find(f => f.name === selectedRecording.name);
    if (!file) return 0;
    const currentMs = file.timestampMs + ((historyPlayer ? historyPlayer.currentTime : 0) * 1000);
    const date = new Date(currentMs);
    return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
  }

  function jumpToNextEvent() {
    logActivity('EVENT_NEXT', `Search next detection event cam=${activeTimelineCam} date=${selectedNVRDate || '-'}`);
    if (!nvrDetectionEvents || nvrDetectionEvents.length === 0) {
      alert(T('No detection events for this recording date.'));
      return;
    }
    const currentSec = getCurrentPlaybackSecondsFromMidnight();
    const nextEv = nvrDetectionEvents.find(e => e.secondsFromMidnight > currentSec + 1);
    if (nextEv) {
      const targetSec = Math.max(0, nextEv.secondsFromMidnight - 2);
      seekToTimeOfDay(targetSec);
    } else {
      const targetSec = Math.max(0, nvrDetectionEvents[0].secondsFromMidnight - 2);
      seekToTimeOfDay(targetSec);
    }
  }
  window.jumpToNextEvent = jumpToNextEvent;

  function jumpToPrevEvent() {
    logActivity('EVENT_PREV', `Search previous detection event cam=${activeTimelineCam} date=${selectedNVRDate || '-'}`);
    if (!nvrDetectionEvents || nvrDetectionEvents.length === 0) {
      alert(T('No detection events for this recording date.'));
      return;
    }
    const currentSec = getCurrentPlaybackSecondsFromMidnight();
    const prevEvents = nvrDetectionEvents.filter(e => e.secondsFromMidnight < currentSec - 1);
    if (prevEvents.length > 0) {
      const prevEv = prevEvents[prevEvents.length - 1];
      const targetSec = Math.max(0, prevEv.secondsFromMidnight - 2);
      seekToTimeOfDay(targetSec);
    } else {
      const targetSec = Math.max(0, nvrDetectionEvents[nvrDetectionEvents.length - 1].secondsFromMidnight - 2);
      seekToTimeOfDay(targetSec);
    }
  }
  window.jumpToPrevEvent = jumpToPrevEvent;

  function updatePlayhead(timestampMs, force = false) {
    if (isDraggingTimeline) return;
    if (isPendingSeek && !force) return;

    const badge = document.getElementById('nvrPlayheadBadge');
    const date = new Date(timestampMs);
    const hours = date.getHours();
    const minutes = date.getMinutes();
    const seconds = date.getSeconds();

    const secondsFromMidnight = hours * 3600 + minutes * 60 + seconds;
    
    // Slide track underneath center needle
    alignTimelineToSeconds(secondsFromMidnight);

    if (badge) {
      badge.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }
  }

  function handleTimelineSeek(e) {
    const timelineWrapper = document.getElementById('nvrTimelineWrapper');
    if (!timelineWrapper || !selectedNVRDate) return;

    const rect = timelineWrapper.getBoundingClientRect();
    let clientX = 0;
    if (e.touches && e.touches.length > 0) {
      clientX = e.touches[0].clientX;
    } else {
      clientX = e.clientX;
    }
    const offsetX = Math.max(0, Math.min(clientX - rect.left, rect.width));
    const pct = offsetX / rect.width;

    const totalSecInDay = 86400;
    const targetSeconds = pct * totalSecInDay;

    seekToTimeOfDay(targetSeconds);
  }

  function seekToTimeOfDay(secondsFromMidnight) {
    if (!selectedNVRDate) return;
    const seekH = Math.floor(secondsFromMidnight / 3600);
    const seekM = Math.floor((secondsFromMidnight % 3600) / 60);
    const seekS = Math.floor(secondsFromMidnight % 60);
    logActivity('TIMELINE_SEEK', `Date ${selectedNVRDate} time ${pad2(seekH)}:${pad2(seekM)}:${pad2(seekS)} cam=${activeTimelineCam}`);
    const [year, month, day] = selectedNVRDate.split('-').map(Number);
    const targetMs = new Date(year, month - 1, day, 0, 0, 0).getTime() + (secondsFromMidnight * 1000);

    const segmentDurationMs = 60000;
    let targetFile = playbackQueue.find(file => {
      return targetMs >= file.timestampMs && targetMs <= (file.timestampMs + segmentDurationMs);
    });

    if (targetFile) {
      const offsetSec = (targetMs - targetFile.timestampMs) / 1000;
      playFileAtOffset(targetFile.name, offsetSec);
    } else {
      let nextFile = null;
      let smallestDiff = Number.POSITIVE_INFINITY;
      playbackQueue.forEach(file => {
        const diff = file.timestampMs - targetMs;
        if (diff > 0 && diff < smallestDiff) {
          smallestDiff = diff;
          nextFile = file;
        }
      });

      if (nextFile) {
        const d = new Date(nextFile.timestampMs);
        const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        if (playingNowSpan) {
          playingNowSpan.innerText = T('No recording at this hour (jumping to next recording: {time})', { time: timeStr });
          playingNowSpan.style.color = '#f39c12';
        }
        playFileAtOffset(nextFile.name, 0);
      } else if (playbackQueue.length > 0) {
        const lastFile = playbackQueue[playbackQueue.length - 1];
        const d = new Date(lastFile.timestampMs);
        const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        if (playingNowSpan) {
          playingNowSpan.innerText = T('Exceeds last recording (playing last recording: {time})', { time: timeStr });
          playingNowSpan.style.color = '#f39c12';
        }
        playFileAtOffset(lastFile.name, 0);
      }
    }
  }

  function playFileAtOffset(filename, offsetSec, camOverride = null) {
    const existingQueueItem = playbackQueue.find(item => item.name === filename && (!camOverride || item.cam === camOverride));
    const cam = camOverride || (existingQueueItem && existingQueueItem.cam) || activeTimelineCam || document.getElementById('camSelect').value;
    activeTimelineCam = cam;
    const camSelect = document.getElementById('camSelect');
    if (camSelect) camSelect.value = cam;
    const timelineCamLabel = document.getElementById('nvr-timeline-cam');
    if (timelineCamLabel) timelineCamLabel.textContent = CAMERA_SHORT[cam] || cam;

    if (!selectedRecording || selectedRecording.name !== filename || selectedRecording.cam !== cam) {
      selectedRecording = {
        cam,
        name: filename,
        timestampMs: (existingQueueItem && existingQueueItem.timestampMs) || parseRecordingTimestamp(filename)
      };
      playbackIndex = playbackQueue.findIndex((item) => item.name === filename && item.cam === cam);

      setRecordingsSource(cam, filename);
      updateSelectedUI(filename, cam);

      playingNowSpan.innerText = T('Playing: {cam} - {file}', { cam, file: filename });
      playingNowSpan.style.color = '#9fd9ff';
      logActivity('PLAYBACK_OPEN', `cam=${cam}, file=${filename}, offset=${Number(offsetSec || 0).toFixed(1)}s`);

      isPendingSeek = true;
      pendingSeekTargetMs = selectedRecording.timestampMs + (offsetSec * 1000);
      updatePlayhead(pendingSeekTargetMs, true);
      
      const applySeekAndPlay = () => {
        if (!isPendingSeek) return;
        if (offsetSec > 0 && isFinite(offsetSec)) {
          try {
            historyPlayer.currentTime = offsetSec;
          } catch (e) {}
        }
        historyPlayer.playbackRate = currentPlaybackSpeed;
        historyPlayer.play().catch(() => {});
        isPendingSeek = false;
      };

      if (historyPlayer.readyState >= 1) {
        applySeekAndPlay();
      } else {
        historyPlayer.addEventListener('loadedmetadata', applySeekAndPlay, { once: true });
        historyPlayer.addEventListener('canplay', applySeekAndPlay, { once: true });
        setTimeout(() => {
          if (isPendingSeek) applySeekAndPlay();
        }, 800);
      }
    } else {
      if (offsetSec >= 0 && isFinite(offsetSec)) {
        isPendingSeek = true;
        pendingSeekTargetMs = selectedRecording.timestampMs + (offsetSec * 1000);
        updatePlayhead(pendingSeekTargetMs, true);
        try {
          historyPlayer.currentTime = offsetSec;
        } catch (e) {}
        historyPlayer.playbackRate = currentPlaybackSpeed;
        historyPlayer.play()
          .catch(() => {})
          .finally(() => {
            isPendingSeek = false;
          });
        setTimeout(() => { isPendingSeek = false; }, 400);
      }
    }
  }

  function togglePasswordVisibility() {
    const passwordInput = document.getElementById('password');
    const eyeIcon = document.getElementById('eye-icon');
    
    if (passwordInput.type === 'password') {
        // Ubah jadi teks biasa agar kelihatan
        passwordInput.type = 'text';
        
        // Ganti SVG ke ikon Mata Dicoret (Eye-off)
        eyeIcon.innerHTML = `
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
            <line x1="1" y1="1" x2="23" y2="23"></line>
        `;
    } else {
        // Kembalikan jadi password tersembunyi
        passwordInput.type = 'password';
        
        // Ganti kembali ke ikon Mata Terbuka
        eyeIcon.innerHTML = `
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
            <circle cx="12" cy="12" r="3"></circle>
        `;
    }
}

  function parseRecordingTimestamp(filename) {
    const match = filename.match(/(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})(?:-(\d{2}))?/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = match[6] ? Number(match[6]) : 0;
    return new Date(year, month, day, hour, minute, second).getTime();
  }

  function openJumpModal() {
    logActivity('JUMP_MODAL_OPEN', `Opened Jump to Time dialog cam=${activeTimelineCam} date=${selectedNVRDate || '-'}`);
    const modal = document.getElementById('jump-modal');
    if (modal) {
      modal.style.display = 'flex';
      modal.scrollTop = 0;
      document.body.style.overflow = 'hidden';
      if (!modal.dataset.backdropBound) {
        modal.dataset.backdropBound = '1';
        modal.addEventListener('click', (e) => {
          if (e.target === modal) closeJumpModal();
        });
      }
    }
    initCalendar();
    initClock();
    if ((!availableRecordingDates || availableRecordingDates.length === 0) && appliedPlaybackFilters.cams.length > 0) {
      loadAvailableRecordingDates(appliedPlaybackFilters.cams).then(dates => {
        availableRecordingDates = dates.map(d => d.date);
        if (jumpState.availableDates.size === 0) initCalendar();
      });
    }
  }

  function filterUserTable() {
    // Ambil teks yang diketik dan ubah ke huruf kecil semua (case-insensitive)
    const input = document.getElementById('search-username');
    const filter = input.value.toLowerCase();
    
    const tbody = document.getElementById('table-users-body');
    const rows = tbody.getElementsByTagName('tr');

    // Looping semua baris di dalam tbody
    for (let i = 0; i < rows.length; i++) {
        // Ambil kolom pertama (indeks 0) yang berisi Username
        const usernameCell = rows[i].getElementsByTagName('td')[0];
        
        if (usernameCell) {
            const usernameText = usernameCell.textContent || usernameCell.innerText;
            
            // Jika teks kecocokan ditemukan, tampilkan barisnya. Jika tidak, sembunyikan.
            if (usernameText.toLowerCase().indexOf(filter) > -1) {
                rows[i].style.display = "";
            } else {
                rows[i].style.display = "none";
            }
        }
    }
}

  function closeJumpModal() {
    const modal = document.getElementById('jump-modal');
    if (modal) modal.style.display = 'none';
    document.body.style.overflow = '';
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const modal = document.getElementById('jump-modal');
    if (modal && modal.style.display !== 'none' && modal.style.display !== '') {
      closeJumpModal();
    }
  });

  function initCalendar() {
    jumpState.availableDates = new Set(availableRecordingDates || []);
    const base = selectedNVRDate ? new Date(selectedNVRDate + 'T12:00:00') : new Date();
    jumpState.calendarYear = base.getFullYear();
    jumpState.calendarMonth = base.getMonth();
    jumpState.selectedDate = null;
    renderCalendar();
  }

  function renderCalendar() {
    const titleEl = document.getElementById('calendar-title');
    const gridEl = document.getElementById('calendar-grid');
    if (!gridEl) return;

    const year = jumpState.calendarYear;
    const month = jumpState.calendarMonth;
    const first = new Date(year, month, 1);
    const startDay = first.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthName = first.toLocaleString(window.I18N ? window.I18N.locale() : undefined, { month: 'long' });
    if (titleEl) titleEl.textContent = `${monthName} ${year}`;

    gridEl.innerHTML = '';
    ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach((day) => {
      const label = document.createElement('div');
      label.className = 'calendar-day';
      label.textContent = T(day);
      gridEl.appendChild(label);
    });

    const totalSlots = 42;
    for (let i = 0; i < totalSlots; i += 1) {
      const dateNum = i - startDay + 1;
      const cell = document.createElement('div');
      cell.className = 'calendar-date';

      if (dateNum < 1 || dateNum > daysInMonth) {
        cell.classList.add('disabled');
        gridEl.appendChild(cell);
        continue;
      }

      const mm = String(month + 1).padStart(2, '0');
      const dd = String(dateNum).padStart(2, '0');
      const key = `${year}-${mm}-${dd}`;
      cell.textContent = dateNum;

      if (jumpState.availableDates.has(key)) cell.classList.add('available');
      if (jumpState.selectedDate === key) cell.classList.add('selected');

      cell.onclick = () => {
        jumpState.selectedDate = key;
        jumpState.mode = 'hour';
        renderCalendar();
        renderClockNumbers();
        const hint = document.getElementById('jump-hint');
        if (hint) hint.textContent = T('Select hour.');
      };

      gridEl.appendChild(cell);
    }
  }

  function prevMonth() {
    if (jumpState.calendarMonth === 0) {
      jumpState.calendarMonth = 11;
      jumpState.calendarYear -= 1;
    } else {
      jumpState.calendarMonth -= 1;
    }
    renderCalendar();
  }

  function nextMonth() {
    if (jumpState.calendarMonth === 11) {
      jumpState.calendarMonth = 0;
      jumpState.calendarYear += 1;
    } else {
      jumpState.calendarMonth += 1;
    }
    renderCalendar();
  }

  function initClock() {
    jumpState.mode = 'hour';
    jumpState.hour = null;
    jumpState.minute = null;
    jumpState.second = null;
    jumpState.meridiem = 'AM';
    updateMeridiemButtons();
    renderClockNumbers();
    updateClockHands();
    updateTimeDisplay();
    updateTimeInputs();
  }

  function setMeridiem(value) {
    jumpState.meridiem = value;
    updateMeridiemButtons();
    updateTimeDisplay();
  }

  function updateMeridiemButtons() {
    const amBtn = document.getElementById('ampm-am');
    const pmBtn = document.getElementById('ampm-pm');
    if (amBtn) amBtn.classList.toggle('active', jumpState.meridiem === 'AM');
    if (pmBtn) pmBtn.classList.toggle('active', jumpState.meridiem === 'PM');
  }

  function renderClockNumbers() {
    const face = document.getElementById('clock-face');
    if (!face) return;
    const oldNumbers = face.querySelectorAll('.clock-number');
    oldNumbers.forEach((node) => node.remove());

    const values = jumpState.mode === 'hour' ? [12,1,2,3,4,5,6,7,8,9,10,11] : ['00','05','10','15','20','25','30','35','40','45','50','55'];

    values.forEach((value, index) => {
      const angle = (index / 12) * 2 * Math.PI - Math.PI / 2;
      const radius = 74;
      const x = 100 + Math.cos(angle) * radius;
      const y = 100 + Math.sin(angle) * radius;
      const btn = document.createElement('div');
      btn.className = 'clock-number';
      btn.textContent = value;
      btn.style.left = `${x - 14}px`;
      btn.style.top = `${y - 14}px`;

      btn.onclick = () => {
        if (!jumpState.selectedDate) {
          const hint = document.getElementById('jump-hint');
          if (hint) hint.textContent = T('Select a date first.');
          return;
        }

        if (jumpState.mode === 'hour') {
          jumpState.hour = Number(value);
          jumpState.mode = 'minute';
          renderClockNumbers();
          const hint = document.getElementById('jump-hint');
          if (hint) hint.textContent = T('Select minutes.');
        } else {
          jumpState.minute = Number(value);
          confirmJumpTime();
        }
        updateClockHands();
        updateTimeDisplay();
        updateTimeInputs();
      };

      face.appendChild(btn);
    });
  }

  function updateClockHands() {
    const hourHand = document.getElementById('clock-hour');
    const minuteHand = document.getElementById('clock-minute');
    const hour = jumpState.hour || 12;
    const minute = jumpState.minute || 0;
    const hourAngle = ((hour % 12) + minute / 60) * 30;
    const minuteAngle = minute * 6;
    if (hourHand) hourHand.style.transform = `translateY(-50%) rotate(${hourAngle - 90}deg)`;
    if (minuteHand) minuteHand.style.transform = `translateY(-50%) rotate(${minuteAngle - 90}deg)`;
  }

  function updateTimeDisplay() {
    const display = document.getElementById('time-display');
    const hour = jumpState.hour ? String(jumpState.hour).padStart(2, '0') : '--';
    const minute = jumpState.minute !== null ? String(jumpState.minute).padStart(2, '0') : '--';
    const second = jumpState.second !== null ? String(jumpState.second).padStart(2, '0') : '--';
    if (display) display.textContent = `${hour}:${minute}:${second} ${jumpState.meridiem}`;
  }

  function updateTimeInputs() {
    const hourInput = document.getElementById('time-hour');
    const minuteInput = document.getElementById('time-minute');
    const secondInput = document.getElementById('time-second');
    if (hourInput) hourInput.value = jumpState.hour ?? '';
    if (minuteInput) minuteInput.value = jumpState.minute ?? '';
    if (secondInput) secondInput.value = jumpState.second ?? '';
  }

  function handleTypedTime() {
    const hourInput = document.getElementById('time-hour');
    const minuteInput = document.getElementById('time-minute');
    const secondInput = document.getElementById('time-second');
    const hour = Number(hourInput?.value);
    const minute = Number(minuteInput?.value);
    const second = Number(secondInput?.value);

    jumpState.hour = Number.isInteger(hour) && hour >= 1 && hour <= 12 ? hour : null;
    jumpState.minute = Number.isInteger(minute) && minute >= 0 && minute <= 59 ? minute : null;
    jumpState.second = Number.isInteger(second) && second >= 0 && second <= 59 ? second : null;

    updateClockHands();
    updateTimeDisplay();
  }

  function applyTimeInputs() {
    if (!jumpState.selectedDate) {
      const hint = document.getElementById('jump-hint');
      if (hint) hint.textContent = T('Select a date first.');
      return;
    }

    const hourInput = document.getElementById('time-hour');
    const minuteInput = document.getElementById('time-minute');
    const secondInput = document.getElementById('time-second');
    const hour = Number(hourInput?.value);
    const minute = Number(minuteInput?.value);
    const second = Number(secondInput?.value || 0);

    if (!Number.isInteger(hour) || hour < 1 || hour > 12 || !Number.isInteger(minute) || minute < 0 || minute > 59 || !Number.isInteger(second) || second < 0 || second > 59) {
      const hint = document.getElementById('jump-hint');
    if (hint) hint.textContent = T('Use HH 1-12, MM 00-59, SS 00-59.');
      return;
    }

    jumpState.hour = hour;
    jumpState.minute = minute;
    jumpState.second = second;
    jumpState.mode = 'minute';
    updateClockHands();
    updateTimeDisplay();
    renderClockNumbers();
    confirmJumpTime();
  }

  let currentSelectedFileEl = null;

  function updateSelectedUI(filename, cam = activeTimelineCam, smoothScroll = false) {
    const target = Array.from(fileListDiv.querySelectorAll('.file-item')).find(el => el.dataset.filename === filename && el.dataset.cam === cam) || null;
    if (currentSelectedFileEl && currentSelectedFileEl !== target) {
      currentSelectedFileEl.classList.remove('selected');
    }
    if (target) {
      target.classList.add('selected');
      currentSelectedFileEl = target;
      const listRect = fileListDiv.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      if (targetRect.top < listRect.top) {
        fileListDiv.scrollTop -= (listRect.top - targetRect.top);
      } else if (targetRect.bottom > listRect.bottom) {
        fileListDiv.scrollTop += (targetRect.bottom - listRect.bottom);
      }
    }
  }

  function setRecordingsSource(cam, filename) {
    const videoPath = `/recordings/${cam}/${filename}`;
    historyPlayer.src = videoPath;
    historyPlayer.load();
  }

  function selectRecording(cam, filename, autoPlay = false) {
    if (autoPlay) {
      playFileAtOffset(filename, 0);
      return;
    }
    selectedRecording = { cam, name: filename, timestampMs: parseRecordingTimestamp(filename) };
    playbackIndex = playbackQueue.findIndex((item) => item.name === filename);
    
    setRecordingsSource(cam, filename);
    updateSelectedUI(filename, cam);
    logActivity('RECORDING_SELECT', `cam=${cam}, file=${filename}`);

    playingNowSpan.innerText = T('Ready: {cam} - {file}', { cam, file: filename });
    playingNowSpan.style.color = '#9fd9ff';
  }

  async function confirmJumpTime() {
    if (!jumpState.selectedDate || jumpState.hour === null || jumpState.minute === null) return;
    const [year, month, day] = jumpState.selectedDate.split('-').map(Number);
    let hour = jumpState.hour % 12;
    if (jumpState.meridiem === 'PM') hour += 12;

    const targetMs = new Date(year, month - 1, day, hour, jumpState.minute, jumpState.second || 0).getTime();
    const dayStart = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
    const dayEnd = new Date(year, month - 1, day + 1, 0, 0, 0, 0).getTime();
    const cams = (appliedPlaybackFilters.cams && appliedPlaybackFilters.cams.length)
      ? appliedPlaybackFilters.cams
      : getSelectedPlaybackCamsFromControls();
    try {
      const params = new URLSearchParams({
        cams: cams.join(','), startMs: String(dayStart), endMs: String(dayEnd),
        page: '1', limit: '5000', sort: 'timestamp', order: 'asc'
      });
      const res = await fetch(`/api/recordings/query?${params.toString()}`);
      if (!checkAuthStatus(res)) return;
      const data = await res.json();
      const candidates = (data && Array.isArray(data.recordings)) ? data.recordings : [];
      let closest = null;
      let smallestDelta = Number.POSITIVE_INFINITY;
      for (const rec of candidates) {
        const delta = Math.abs(rec.timestampMs - targetMs);
        if (delta < smallestDelta) { smallestDelta = delta; closest = rec; }
      }
      if (closest) {
        const offsetSec = Math.max(0, (targetMs - closest.timestampMs) / 1000);
        selectedNVRDate = jumpState.selectedDate;
        activeTimelineCam = closest.cam;
        const camSelect = document.getElementById('camSelect');
        if (camSelect) camSelect.value = closest.cam;
        closeJumpModal();
        await loadTimelineDay(closest.cam, selectedNVRDate, true);
        playFileAtOffset(closest.filename, offsetSec, closest.cam);
        logActivity('JUMP_TIME', `date=${selectedNVRDate} time=${pad2(hour)}:${pad2(jumpState.minute)}:${pad2(jumpState.second || 0)} cam=${closest.cam} file=${closest.filename}`);
      } else {
        const hint = document.getElementById('jump-hint');
        if (hint) hint.textContent = T('No recording found for that time.');
      }
    } catch (e) {
      const hint = document.getElementById('jump-hint');
      if (hint) hint.textContent = T('Failed to search for a recording at that time.');
    }
  }

  function findClosestRecording(targetMs) {
    let closest = null;
    let smallestDelta = Number.POSITIVE_INFINITY;
    recordingsIndex.forEach((file) => {
      const delta = Math.abs(file.timestampMs - targetMs);
      if (delta < smallestDelta) { smallestDelta = delta; closest = file; }
    });
    return closest;
  }

  function playNextInQueue() {
    if (playbackIndex < 0 || playbackIndex + 1 >= playbackQueue.length) return;
    const next = playbackQueue[playbackIndex + 1];
    playbackIndex += 1;
    playFileAtOffset(next.name, 0);
  }

  async function triggerAlarmRequest(endpoint, buttonId, activeLabel, idleLabel, statusLabel) {
    const btn = document.getElementById(buttonId);
    const msg = document.getElementById('alarm-status-msg');
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json().catch(() => ({}));
      if (!checkAuthStatus(res)) return;
      if (!res.ok || data.error) {
        if (msg) { msg.style.color = 'var(--accent-3)'; msg.textContent = LM(data.error) || T('Failed to trigger alarm.'); }
        return;
      }
      btn.classList.add('active');
      btn.innerText = activeLabel;
      if (msg) { msg.style.color = 'var(--accent-1-dark)'; msg.textContent = statusLabel; }
      setTimeout(() => {
        btn.classList.remove('active');
        btn.innerText = idleLabel;
      }, 5000);
      if (currentUserRole === 'superadmin' && typeof fetchSuperadminLogs === 'function') {
        setTimeout(() => fetchSuperadminLogs(), 300);
      }
    } catch (e) {
      if (msg) { msg.style.color = 'var(--accent-3)'; msg.textContent = T('Failed to connect to the server.'); }
    } finally {
      btn.disabled = false;
    }
  }

  function toggleAlarm() {
    triggerAlarmRequest('/api/trigger-alarm', 'alarmToggle', T('ALARM ON!'), T('TURN ON ALARM (CH 1)'), T('Alarm Channel 1 is sounding.'));
  }

  function toggleSirine() {
    triggerAlarmRequest('/api/trigger-sirine', 'sirineToggle', T('SIREN ON!'), T('TURN ON SIREN (CH 2)'), T('Siren Channel 2 is sounding.'));
  }

  function playVideo(id) { document.getElementById(`video-${id}`).play(); }
  function pauseVideo(id) { document.getElementById(`video-${id}`).pause(); }
  function applyLiveDelay(video) {
    const target = video.duration - LIVE_DELAY_SEC;
    if (!Number.isFinite(target) || target <= 0) return;
    if (Math.abs(video.currentTime - target) > 8) { video.currentTime = target; }
  }

  function goLive(id) { 
    const v = document.getElementById(`video-${id}`); 
    const target = v.duration - LIVE_DELAY_SEC;
    if (Number.isFinite(target) && target > 0) { v.currentTime = target; }
    v.play(); 
  }

  const storageEls = {
    updated: document.getElementById('storage-updated'),
    bar: document.getElementById('storage-bar-fill'),
    warnings: document.getElementById('storage-warnings'),
    disks: document.getElementById('storage-disks'),
    filesystem: document.getElementById('stat-filesystem'),
    mount: document.getElementById('stat-mount'),
    capacity: document.getElementById('stat-capacity'),
    used: document.getElementById('stat-used'),
    free: document.getElementById('stat-free'),
    usedPercent: document.getElementById('stat-used-percent'),
    recordings: document.getElementById('stat-recordings'),
    rate: document.getElementById('stat-rate'),
    eta: document.getElementById('stat-eta')
  };

  function formatBytes(bytes) {
    if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return '-';
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let value = bytes;
    let idx = 0;
    while (value >= 1024 && idx < units.length - 1) { value /= 1024; idx += 1; }
    return `${value.toFixed(2)} ${units[idx]}`;
  }

  function formatRate(bps) { if (!bps || bps <= 0) return '-'; return `${formatBytes(bps)}/s`; }

  function formatEta(seconds) {
    if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return '-';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    return `${days}d ${hours}h ${mins}m ${secs}s`;
  }

  // Fungsi Baru untuk Menghapus Akun
async function deleteExistingAccount() {
    const username = document.getElementById('edit-username').value.trim();
    const msgEl = document.getElementById('modify-account-msg');

    if (!username) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = T('Enter a target username to delete!');
        return;
    }

    if (!confirm(T('Are you sure you want to delete account "{username}"?', { username }))) {
        return;
    }

    try {
        const res = await fetch('/api/delete-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username })
        });
        const data = await res.json();

        if (data.success) {
            msgEl.style.color = 'var(--accent-1)';
            msgEl.textContent = LM(data.message) || T('Account deleted successfully!');
            // Reset input form setelah berhasil dihapus
            document.getElementById('edit-username').value = '';
            document.getElementById('edit-password').value = '';
            document.getElementById('edit-role').value = '';
            // Perbarui daftar dropdown suggest
            if (typeof updateUsernameSuggestions === 'function') updateUsernameSuggestions();
            if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
        } else {
            msgEl.style.color = 'var(--accent-3)';
            msgEl.textContent = LM(data.error) || T('Failed to delete account.');
        }
    } catch (e) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = T('A system error occurred.');
    }
}

  // Fungsi mengambil daftar akun dan merendernya ke tabel
async function updateUsernameSuggestions() {
    const tbody = document.getElementById('table-users-body');
    if (!tbody) return;

    try {
        const res = await fetch('/api/users-list');
        if (!checkAuthStatus(res)) return;
        const data = await res.json();
        if (!data.success || !Array.isArray(data.users)) return;

        tbody.innerHTML = '';
        data.users.forEach(user => {
            const tr = document.createElement('tr');
            tr.style.borderBottom = '1px solid var(--stroke-1)';

            const tdName = document.createElement('td');
            tdName.dataset.label = T('Username');
            tdName.style.cssText = 'padding: 6px 8px; font-weight: bold;';
            tdName.textContent = user.username;

            const tdRole = document.createElement('td');
            tdRole.dataset.label = T('Role');
            tdRole.style.cssText = 'padding: 6px 8px;';
            const roleSpan = document.createElement('span');
            roleSpan.style.cssText = 'padding: 2px 5px; background: var(--stroke-2); border-radius: 4px; font-size: 10px;';
            roleSpan.textContent = user.role;
            tdRole.appendChild(roleSpan);

            const tdActions = document.createElement('td');
            tdActions.dataset.label = T('Actions');
            tdActions.className = 'table-actions-cell';
            tdActions.style.cssText = 'padding: 6px 8px; text-align: center; display: flex; gap: 4px; justify-content: center;';

            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.textContent = T('Edit Pwd');
            editBtn.style.cssText = 'padding: 3px 6px; background: var(--accent-2); color: #000; border: none; border-radius: 4px; font-size: 11px; cursor: pointer; font-weight: bold;';
            editBtn.addEventListener('click', () => actionChangePassword(user.username));

            const deleteBtn = document.createElement('button');
            deleteBtn.type = 'button';
            deleteBtn.textContent = T('Delete');
            deleteBtn.style.cssText = 'padding: 3px 6px; background: var(--accent-3); color: #fff; border: none; border-radius: 4px; font-size: 11px; cursor: pointer; font-weight: bold;';
            deleteBtn.addEventListener('click', () => actionDeleteAccount(user.username));

            tdActions.appendChild(editBtn);
            tdActions.appendChild(deleteBtn);
            tr.appendChild(tdName);
            tr.appendChild(tdRole);
            tr.appendChild(tdActions);
            tbody.appendChild(tr);
        });
    } catch (e) {
        console.error("Gagal memperbarui tabel user:", e);
    }
}

// Aksi Ganti Password Langsung dari Tabel
async function actionChangePassword(username) {
    const newPassword = prompt(T('Enter a new password for user "{username}":', { username }));
    if (newPassword === null) return;
    if (newPassword.trim() === "") {
        alert(T('Password cannot be empty!'));
        return;
    }

    try {
        const res = await fetch('/api/modify-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: username, password: newPassword })
        });
        const data = await res.json();
        if (data.success) {
            alert(T('Password for "{username}" changed successfully!', { username }));
            updateUsernameSuggestions();
        } else {
            alert(LM(data.message || data.error) || T('Failed to change password.'));
        }
    } catch (e) {
        alert(T('A system error occurred.'));
    }
}

// Aksi Hapus Akun Langsung dari Tabel
async function actionDeleteAccount(username) {
    if (!confirm(T('Are you sure you want to delete account "{username}"?', { username }))) {
        return;
    }

    try {
        const res = await fetch('/api/delete-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username })
        });
        const data = await res.json();
        if (data.success) {
            alert(T('Account deleted successfully!'));
            updateUsernameSuggestions(); // Segarkan tabel secara instan
            if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
        } else {
            alert(LM(data.error) || T('Failed to delete account.'));
        }
    } catch (e) {
        alert(T('A system error occurred.'));
    }
}

  async function fetchStorageStats() {
    if (currentUserRole !== 'admin' && currentUserRole !== 'superadmin') {
      return;
    }
    try {
      const response = await fetch('/api/storage-stats');
      if (!checkAuthStatus(response)) return;
      if (!response.ok) return;
      const data = await response.json();
      storageEls.updated.textContent = T('Updated: {time}', { time: data.updatedAt });
      storageEls.bar.style.width = `${data.percentUsed || 0}%`;
      storageEls.filesystem.textContent = data.filesystem || '-';
      storageEls.mount.textContent = data.mountPoint || '-';
      storageEls.capacity.textContent = formatBytes(data.sizeBytes);
      storageEls.used.textContent = formatBytes(data.usedBytes);
      storageEls.free.textContent = formatBytes(data.availBytes);
      storageEls.usedPercent.textContent = `${data.percentUsed || 0}%`;
      storageEls.recordings.textContent = formatBytes(data.recordingsBytes);
      storageEls.rate.textContent = formatRate(data.writeRateBps);
      storageEls.eta.textContent = formatEta(data.etaSeconds);
      if (Array.isArray(data.missingMounts) && data.missingMounts.length > 0) { storageEls.warnings.textContent = T('Missing mounts: {mounts}', { mounts: data.missingMounts.join(', ') }); } else { storageEls.warnings.textContent = ''; }
      storageEls.disks.innerHTML = '';
      if (Array.isArray(data.disks)) {
        data.disks.forEach((disk) => {
          const diskEl = document.createElement('div');
          diskEl.className = 'storage-disk';
          const title = disk.label || disk.mountPoint || T('Disk');
          const status = disk.isMounted === false ? T('Missing') : T('Mounted');
          const recInfo = (disk.isDedicated === false)
            ? `${formatBytes(disk.recordingsBytes)} (${T('Shared with OS')})`
            : formatBytes(disk.recordingsBytes);
          const pct = Math.max(0, Math.min(100, Number(disk.percentUsed) || 0));
          diskEl.innerHTML = `
            <div class="storage-disk-title">${escapeHtml(title)}</div>
            <div class="storage-bar" style="height: 6px; margin: 4px 0 8px; background: #0b111b; border: 1px solid var(--stroke-2); border-radius: 999px; overflow: hidden; width: 100%;">
              <div class="storage-bar-fill" style="height: 100%; width: ${pct}%; background: linear-gradient(90deg, #2ecc71, #f1c40f, #e74c3c); transition: width 0.6s ease;"></div>
            </div>
            <div class="storage-disk-row">${escapeHtml(T('Status:'))} <span>${escapeHtml(status)}</span></div>
            <div class="storage-disk-row">${escapeHtml(T('Source:'))} <span>${escapeHtml(disk.source || '-')}</span></div>
            <div class="storage-disk-row">${escapeHtml(T('FS:'))} <span>${escapeHtml(disk.fsType || '-')}</span></div>
            <div class="storage-disk-row">${escapeHtml(T('Size:'))} <span>${formatBytes(disk.sizeBytes)}</span></div>
            <div class="storage-disk-row">${escapeHtml(T('Used:'))} <span>${formatBytes(disk.usedBytes)} (${pct}%)</span></div>
            <div class="storage-disk-row">${escapeHtml(T('Free:'))} <span>${formatBytes(disk.availBytes)}</span></div>
            <div class="storage-disk-row">${escapeHtml(T('Recordings:'))} <span>${recInfo}</span></div>
          `;
          storageEls.disks.appendChild(diskEl);
        });
      }
    } catch (err) { storageEls.updated.textContent = T('Storage data unavailable'); }
  }

  // --- AUDIO LIBRARY CONSOLE SCRIPT ---
  async function fetchAudioLibrary() {
    const tbody = document.getElementById('table-audio-body');
    const selectAlarm = document.getElementById('selectAlarmAudio');
    const selectSirine = document.getElementById('selectSirineAudio');
    if (!tbody) return;

    try {
      const res = await fetch('/api/audio/list');
      if (!checkAuthStatus(res)) return;
      const data = await res.json();
      
      if (data.success && Array.isArray(data.files)) {
        tbody.innerHTML = '';
        
        // Save current selections
        const prevAlarm = selectAlarm ? selectAlarm.value : 'Alarm.mpeg';
        const prevSirine = selectSirine ? selectSirine.value : 'Alarm.mpeg';
        
        // Reset selectors
        if (selectAlarm) selectAlarm.innerHTML = '';
        if (selectSirine) selectSirine.innerHTML = '';

        if (data.files.length === 0) {
          tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--ink-2); padding: 15px;">${escapeHtml(T('No audio files in the library yet.'))}</td></tr>`;
          return;
        }

        data.files.forEach((file, index) => {
          if (selectAlarm) {
            const opt = document.createElement('option');
            opt.value = file.filename;
            opt.textContent = file.filename + (file.isDefault ? ' ' + T('(Default)') : '');
            selectAlarm.appendChild(opt);
          }
          if (selectSirine) {
            const opt = document.createElement('option');
            opt.value = file.filename;
            opt.textContent = file.filename + (file.isDefault ? ' ' + T('(Default)') : '');
            selectSirine.appendChild(opt);
          }

          const tr = document.createElement('tr');
          tr.style.borderBottom = '1px solid var(--stroke-1)';

          const tdName = document.createElement('td');
          tdName.dataset.label = T('Filename');
          tdName.style.cssText = 'padding: 8px 6px; font-weight: bold; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
          tdName.textContent = file.filename;
          if (file.isDefault) {
            const badge = document.createElement('span');
            badge.style.cssText = 'color:var(--accent-1); font-size:10px; margin-left: 5px;';
            badge.textContent = T('(Default)');
            tdName.appendChild(badge);
          }

          const tdSize = document.createElement('td');
          tdSize.dataset.label = T('Size');
          tdSize.style.cssText = 'padding: 8px 6px; color: var(--ink-2);';
          tdSize.textContent = formatBytes(file.size);

          const tdChannel = document.createElement('td');
          tdChannel.dataset.label = T('Channel');
          tdChannel.style.cssText = 'padding: 8px 6px;';
          const selectChannel = document.createElement('select');
          selectChannel.id = `channel-${index}`;
          selectChannel.style.cssText = 'padding: 2px 4px; font-size: 11px; margin-bottom: 0; width: 100%;';
          [['stereo', 'Stereo (CH 1 + CH 2)'], ['left', 'Left Only (CH 1)'], ['right', 'Right Only (CH 2)']].forEach(([value, label]) => {
            const opt = document.createElement('option');
            opt.value = value;
            opt.textContent = T(label);
            if (file.defaultChannel === value) opt.selected = true;
            selectChannel.appendChild(opt);
          });
          selectChannel.addEventListener('change', () => changeDefaultChannel(file.filename, selectChannel.value));
          tdChannel.appendChild(selectChannel);

          const tdActions = document.createElement('td');
          tdActions.dataset.label = T('Speaker Actions');
          tdActions.className = 'table-actions-cell';
          tdActions.style.cssText = 'padding: 8px 6px; text-align: center; display: flex; gap: 4px; justify-content: center;';
          const addAction = (label, style, handler) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = label;
            btn.style.cssText = style;
            btn.addEventListener('click', handler);
            tdActions.appendChild(btn);
          };
          addAction(T('Download'), 'padding: 3px 6px; background: var(--accent-2); color: #000; font-weight: bold; border-radius: 4px; font-size: 11px; border: none; cursor: pointer;', () => downloadAudioFile(file.filename));
          addAction(T('Play'), 'padding: 3px 6px; background: var(--accent-1); color: #000; font-weight: bold; border-radius: 4px; font-size: 11px; border: none; cursor: pointer;', () => playAudioOnSpeakers(file.filename, `channel-${index}`));
          addAction(T('Pause'), 'padding: 3px 6px; background: var(--accent-2); color: #000; font-weight: bold; border-radius: 4px; font-size: 11px; border: none; cursor: pointer;', () => pauseAudioOnSpeakers());
          addAction(T('Resume'), 'padding: 3px 6px; background: #9bc1ff; color: #000; font-weight: bold; border-radius: 4px; font-size: 11px; border: none; cursor: pointer;', () => resumeAudioOnSpeakers());
          addAction(T('Stop'), 'padding: 3px 6px; background: var(--accent-3); color: #fff; font-weight: bold; border-radius: 4px; font-size: 11px; border: none; cursor: pointer;', () => stopAudioOnSpeakers());

          const tdDelete = document.createElement('td');
          tdDelete.dataset.label = T('Delete');
          tdDelete.style.cssText = 'padding: 8px 6px; text-align: center;';
          const deleteBtn = document.createElement('button');
          deleteBtn.type = 'button';
          deleteBtn.textContent = T('Delete');
          deleteBtn.disabled = Boolean(file.isDefault);
          deleteBtn.style.cssText = 'padding: 3px 6px; background: transparent; border: 1px solid var(--accent-3); color: var(--accent-3); border-radius: 4px; font-size: 11px; cursor: pointer;' + (file.isDefault ? ' opacity:0.3; cursor:not-allowed;' : '');
          deleteBtn.addEventListener('click', () => deleteAudioFile(file.filename));
          tdDelete.appendChild(deleteBtn);

          tr.appendChild(tdName);
          tr.appendChild(tdSize);
          tr.appendChild(tdChannel);
          tr.appendChild(tdActions);
          tr.appendChild(tdDelete);
          tbody.appendChild(tr);
        });

        if (selectAlarm) {
          const hasPrev = Array.from(selectAlarm.options).some(opt => opt.value === prevAlarm);
          selectAlarm.value = hasPrev ? prevAlarm : 'Alarm.mpeg';
        }
        if (selectSirine) {
          const hasPrev = Array.from(selectSirine.options).some(opt => opt.value === prevSirine);
          selectSirine.value = hasPrev ? prevSirine : 'Alarm.mpeg';
        }
      }
    } catch (e) {
      console.error("Gagal memuat audio library:", e);
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: red; padding: 15px;">${escapeHtml(T('Failed to load the audio library from the server.'))}</td></tr>`;
    }
  }

  async function fetchAudioConfig() {
    try {
      const res = await fetch('/api/audio/config');
      const data = await res.json();
      if (data.success && data.config) {
        const selectAlarm = document.getElementById('selectAlarmAudio');
        const selectSirine = document.getElementById('selectSirineAudio');
        const volumeSlider = document.getElementById('masterVolumeSlider');
        const volumeText = document.getElementById('volumePercentVal');

        if (selectAlarm && data.config.alarmFile) selectAlarm.value = data.config.alarmFile;
        if (selectSirine && data.config.sirineFile) selectSirine.value = data.config.sirineFile;
        if (volumeSlider && data.config.masterVolume !== undefined) {
          volumeSlider.value = data.config.masterVolume;
          if (volumeText) volumeText.textContent = `${data.config.masterVolume}%`;
        }
      }
    } catch (e) {
      console.error("Gagal mengambil konfigurasi audio:", e);
    }
  }

  async function updateAudioConfig() {
    const alarmFile = document.getElementById('selectAlarmAudio')?.value;
    const sirineFile = document.getElementById('selectSirineAudio')?.value;
    const masterVolume = document.getElementById('masterVolumeSlider')?.value;
    const volumeText = document.getElementById('volumePercentVal');
    
    if (volumeText && masterVolume !== undefined) {
      volumeText.textContent = `${masterVolume}%`;
    }

    try {
      const res = await fetch('/api/audio/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alarmFile, sirineFile, masterVolume })
      });
      const data = await res.json();
      if (data.success && typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
    } catch (e) {
      console.error("Gagal memperbarui konfigurasi audio:", e);
    }
  }

  async function uploadAudioFile() {
    const fileInput = document.getElementById('audioFileInput');
    const msgEl = document.getElementById('audio-upload-msg');
    const btn = document.getElementById('btnAudioUpload');
    if (!fileInput || !fileInput.files[0] || !msgEl) return;

    const file = fileInput.files[0];
    const formData = new FormData();
    formData.append('audioFile', file);

    msgEl.style.color = '#fff';
    msgEl.textContent = T('Uploading audio file...');
    if (btn) btn.disabled = true;

    try {
      const res = await fetch('/api/audio/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (data.success) {
        msgEl.style.color = '#2ecc71';
        msgEl.textContent = LM(data.message);
        fileInput.value = ''; // Clear file input
        fetchAudioLibrary();
        if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
      } else {
        msgEl.style.color = '#e74c3c';
        msgEl.textContent = LM(data.error) || T('Failed to upload file.');
      }
    } catch (e) {
      msgEl.style.color = '#e74c3c';
      msgEl.textContent = T('An error occurred while uploading.');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function playAudioOnSpeakers(filename, selectId) {
    const channel = document.getElementById(selectId)?.value || 'stereo';
    const msgEl = document.getElementById('audio-console-msg');
    if (msgEl) {
      msgEl.style.color = 'var(--accent-1)';
      msgEl.textContent = T('Broadcasting "{filename}" ({channel})...', { filename, channel: channel.toUpperCase() });
    }
    try {
      const res = await fetch('/api/audio/play', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, channel })
      });
      const data = await res.json();
      if (data.success) {
        if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
      } else if (msgEl) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = LM(data.error) || T('Failed to start broadcast.');
      }
    } catch (e) {
      if (msgEl) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = T('Connection error to audio server.');
      }
    }
  }

  async function pauseAudioOnSpeakers() {
    const msgEl = document.getElementById('audio-console-msg');
    try {
      const res = await fetch('/api/audio/pause', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
        if (msgEl) {
          msgEl.style.color = 'var(--accent-2)';
          msgEl.textContent = T('Broadcast paused.');
        }
      } else if (msgEl) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = LM(data.error) || T('Failed to pause broadcast.');
      }
    } catch (e) {
      if (msgEl) msgEl.textContent = T('Connection error.');
    }
  }

  async function resumeAudioOnSpeakers() {
    const msgEl = document.getElementById('audio-console-msg');
    try {
      const res = await fetch('/api/audio/resume', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
        if (msgEl) {
          msgEl.style.color = 'var(--accent-1)';
          msgEl.textContent = T('Resuming broadcast...');
        }
      } else if (msgEl) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = LM(data.error) || T('Failed to resume broadcast.');
      }
    } catch (e) {
      if (msgEl) msgEl.textContent = T('Connection error.');
    }
  }

  async function stopAudioOnSpeakers() {
    const msgEl = document.getElementById('audio-console-msg');
    try {
      const res = await fetch('/api/audio/stop', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
        if (msgEl) {
          msgEl.style.color = 'var(--ink-2)';
          msgEl.textContent = T('Broadcast stopped.');
        }
      } else if (msgEl) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = LM(data.error) || T('Failed to stop broadcast.');
      }
    } catch (e) {
      if (msgEl) msgEl.textContent = T('Connection error.');
    }
  }

  async function downloadAudioFile(filename) {
    try {
      const res = await fetch(`/api/audio/download/${encodeURIComponent(filename)}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(LM(data.error) || T('Failed to download file.'));
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      const msgEl = document.getElementById('audio-console-msg');
      if (msgEl) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = e.message || T('Failed to download file.');
      }
    }
  }

  async function deleteAudioFile(filename) {
    if (!confirm(T('Are you sure you want to delete audio file "{filename}"?', { filename }))) {
      return;
    }
    const msgEl = document.getElementById('audio-console-msg');
    try {
      const res = await fetch(`/api/audio/${encodeURIComponent(filename)}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        if (msgEl) {
          msgEl.style.color = 'var(--accent-1)';
          msgEl.textContent = LM(data.message) || T('File deleted successfully.');
        }
        fetchAudioLibrary();
        if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
      } else if (msgEl) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = LM(data.error) || T('Failed to delete file.');
      }
    } catch (e) {
      if (msgEl) msgEl.textContent = T('Connection error.');
    }
  }

  async function changeDefaultChannel(filename, channel) {
    const msgEl = document.getElementById('audio-console-msg');
    try {
      const res = await fetch('/api/audio/update-channel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, defaultChannel: channel })
      });
      const data = await res.json();
      if (data.success) {
        if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
        if (msgEl) {
          msgEl.style.color = 'var(--accent-1)';
          msgEl.textContent = T('Default channel for "{filename}" changed to {channel}.', { filename, channel: channel.toUpperCase() });
        }
      } else if (msgEl) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = LM(data.error) || T('Failed to change default channel.');
      }
    } catch (e) {
      if (msgEl) {
        msgEl.style.color = 'var(--accent-3)';
        msgEl.textContent = T('Failed to connect to the server.');
      }
    }
  }

  const VIEW_ROLES = {
    live: ['guest', 'admin', 'superadmin'],
    playback: ['admin', 'superadmin'],
    storage: ['admin', 'superadmin'],
    'system-logs': ['superadmin'],
    users: ['superadmin'],
    'activity-logs': ['superadmin'],
    audio: ['superadmin'],
    about: ['guest', 'admin', 'superadmin']
  };

  function userCanView(view, role) {
    return Boolean(role && VIEW_ROLES[view] && VIEW_ROLES[view].includes(role));
  }

  function defaultViewForRole(role) {
    return 'live';
  }

  function stopPlaybackForViewLeave() {
    if (typeof historyPlayer !== 'undefined' && historyPlayer) {
      try { historyPlayer.pause(); } catch (e) {}
    }
    continuousPlayback = false;
    if (typeof preloadNextPlayer !== 'undefined' && preloadNextPlayer) {
      try { preloadNextPlayer.pause(); preloadNextPlayer.removeAttribute('src'); preloadNextPlayer.load(); } catch (e) {}
      currentlyPreloadingNext = null;
    }
    if (typeof preloadPrevPlayer !== 'undefined' && preloadPrevPlayer) {
      try { preloadPrevPlayer.pause(); preloadPrevPlayer.removeAttribute('src'); preloadPrevPlayer.load(); } catch (e) {}
      currentlyPreloadingPrev = null;
    }
    const badge = document.getElementById('nvr-buffer-status');
    if (badge) badge.style.display = 'none';
  }
  window.stopPlaybackForViewLeave = stopPlaybackForViewLeave;

  const VIEW_HOOKS = {
    live: {
      enter() { startLiveStreams(); },
      leave() { stopLiveStreams(); }
    },
    playback: {
      enter() {
        if (currentUserRole !== 'admin' && currentUserRole !== 'superadmin') return;
        initPlaybackMode();
        if (!playbackInitialized) {
          playbackInitialized = true;
          initPlaybackFilterControls();
          loadPlaybackLabelOptions();
          applyPlaybackFilters({ silent: true, keepSidebarOpen: true });
        } else {
          fetchPlaybackList();
          requestAnimationFrame(() => { drawNVRTimeline(); });
        }
        setViewInterval('events', () => {
          if (activeView === 'playback' && activeTimelineCam && selectedNVRDate) {
            loadDetectionEvents(activeTimelineCam, selectedNVRDate);
          }
        }, 15000);
      },
      leave() {
        clearViewInterval('events');
        stopPlaybackForViewLeave();
        try { closeJumpModal(); } catch (e) {}
      }
    },
    storage: {
      enter() {
        if (currentUserRole !== 'admin' && currentUserRole !== 'superadmin') return;
        fetchStorageStats();
        if (currentUserRole === 'superadmin') fetchStorageCleanupLogs();
        setViewInterval('storage', fetchStorageStats, 20000);
      },
      leave() { clearViewInterval('storage'); }
    },
    'system-logs': {
      enter() {
        if (currentUserRole !== 'superadmin') return;
        fetchSystemLogs();
        const checkbox = document.getElementById('autoRefreshLogs');
        if (checkbox && checkbox.checked) toggleAutoRefreshLogs(true);
      },
      leave() { if (logsIntervalId) { clearInterval(logsIntervalId); logsIntervalId = null; } }
    },
    users: {
      enter() { if (currentUserRole === 'superadmin') updateUsernameSuggestions(); }
    },
    'activity-logs': {
      enter() {
        if (currentUserRole !== 'superadmin') return;
        fetchSuperadminLogs({ reset: true });
        setViewInterval('activity', () => {
          if (activeView !== 'activity-logs' || userLogsLoading) return;
          const searchEl = document.getElementById('log-search-input');
          const filterEl = document.getElementById('log-action-filter');
          if ((searchEl && searchEl.value.trim()) || (filterEl && filterEl.value !== 'all') || cachedUserLogs.length > 300) return;
          fetchSuperadminLogs();
        }, 15000);
      },
      leave() { clearViewInterval('activity'); }
    },
    audio: {
      enter() {
        if (currentUserRole !== 'superadmin') return;
        fetchAudioLibrary();
        fetchAudioConfig();
      }
    },
    about: {}
  };

  function navigateTo(view, options = {}) {
    if (!currentUserRole) return;
    const role = currentUserRole;
    if (!userCanView(view, role)) view = defaultViewForRole(role);
    if (activeView === view && !options.force) return;

    if (activeView && VIEW_HOOKS[activeView] && typeof VIEW_HOOKS[activeView].leave === 'function') {
      try { VIEW_HOOKS[activeView].leave(); } catch (e) { console.warn(e); }
    }
    document.querySelectorAll('.view[data-view]').forEach(section => {
      section.hidden = section.dataset.view !== view;
    });
    let activeLink = null;
    document.querySelectorAll('.nav-item[data-view]').forEach(link => {
      if (link.dataset.view === view) {
        link.setAttribute('aria-current', 'page');
        activeLink = link;
      } else {
        link.removeAttribute('aria-current');
      }
      link.classList.toggle('active', link.dataset.view === view);
    });
    if (activeLink && activeLink.parentElement) {
      const nav = activeLink.parentElement;
      if (nav.scrollWidth > nav.clientWidth) {
        const navRect = nav.getBoundingClientRect();
        const linkRect = activeLink.getBoundingClientRect();
        if (linkRect.left < navRect.left || linkRect.right > navRect.right) {
          nav.scrollLeft += (linkRect.left - navRect.left) - (navRect.width - linkRect.width) / 2;
        }
      }
    }
    window.scrollTo(0, 0);

    activeView = view;
    logActivity('VIEW_OPEN', `Opened tab ${view}`);
    if (options.updateHash !== false) {
      try { history.replaceState(null, '', `#${view}`); } catch (e) { location.hash = view; }
    }
    if (VIEW_HOOKS[view] && typeof VIEW_HOOKS[view].enter === 'function') {
      try { VIEW_HOOKS[view].enter(); } catch (e) { console.warn(e); }
    }
  }
  window.navigateTo = navigateTo;

  window.addEventListener('hashchange', () => {
    if (!currentUserRole) return;
    const view = (location.hash || '').replace(/^#\/?/, '');
    if (view) navigateTo(view, { updateHash: false });
  });

  document.addEventListener('visibilitychange', () => {
    if (!currentUserRole) return;
    if (document.hidden) {
      if (activeView === 'live') pauseLiveStreamsForPlayback();
    } else if (activeView === 'live') {
      resumeLiveStreamsAfterPlayback();
    }
  });

  function applyPermissions(role) {
    currentUserRole = role;
    const overlay = document.getElementById('login-overlay');
    const mainContent = document.getElementById('main-content');
    if (overlay) overlay.style.display = 'none';
    if (mainContent) mainContent.hidden = false;

    const badge = document.getElementById('user-badge');
    if (badge) {
      const roleLabels = { guest: T('Guest'), admin: T('Admin'), superadmin: 'SUPERADMIN' };
      badge.textContent = roleLabels[role] || String(role || '').toUpperCase();
    }

    document.querySelectorAll('.nav-item[data-view]').forEach(link => {
      const allowed = (link.dataset.roles || '').split(',').map(s => s.trim()).includes(role);
      link.hidden = !allowed;
    });

    // Reset idle activity timer & clear any lingering intervals
    lastUserActivity = Date.now();
    if (storageStatsIntervalId) { clearInterval(storageStatsIntervalId); storageStatsIntervalId = null; }
    if (superadminLogsIntervalId) { clearInterval(superadminLogsIntervalId); superadminLogsIntervalId = null; }
    if (nvrDetectionAutoRefreshIntervalId) { clearInterval(nvrDetectionAutoRefreshIntervalId); nvrDetectionAutoRefreshIntervalId = null; }
    if (typeof logsIntervalId !== 'undefined' && logsIntervalId) { clearInterval(logsIntervalId); logsIntervalId = null; }
    clearAllViewIntervals();

    const alarmContainer = document.getElementById('alarm-container');
    if (alarmContainer) alarmContainer.style.display = role === 'guest' ? 'none' : 'flex';
    const cleanupBlock = document.getElementById('auto-cleanup-block');
    if (cleanupBlock) cleanupBlock.style.display = role === 'superadmin' ? 'block' : 'none';

    const requested = (location.hash || '').replace(/^#\/?/, '');
    navigateTo(userCanView(requested, role) ? requested : defaultViewForRole(role), { force: true });
  }

  function parseLogTimestampMs(ts) {
    if (!ts) return 0;
    const str = String(ts).trim();
    // Match "19/6/2026, 20.39.47" or "19/06/2026, 20:39:47" (d/m/Y, H:M:S)
    const m = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})[,\s]+(\d{1,2})[.:](\d{1,2})(?:[.:](\d{1,2}))?/);
    if (m) {
      const day = parseInt(m[1], 10);
      const month = parseInt(m[2], 10) - 1;
      const year = parseInt(m[3], 10);
      const hour = parseInt(m[4], 10);
      const min = parseInt(m[5], 10);
      const sec = m[6] ? parseInt(m[6], 10) : 0;
      return new Date(year, month, day, hour, min, sec).getTime();
    }
    const parsed = Date.parse(str);
    return isNaN(parsed) ? 0 : parsed;
  }

  function sortUserLogs(column) {
    if (currentLogSort.column === column) {
      currentLogSort.order = currentLogSort.order === 'asc' ? 'desc' : 'asc';
    } else {
      currentLogSort.column = column;
      currentLogSort.order = column === 'timestamp' ? 'desc' : 'asc';
    }
    updateLogSortHeaders();
    renderUserLogsTable();
  }

  function updateLogSortHeaders() {
    const columns = ['timestamp', 'username', 'role', 'action', 'detail'];
    columns.forEach(col => {
      const th = document.getElementById(`th-log-${col}`);
      const icon = document.getElementById(`sort-icon-${col}`);
      if (!th || !icon) return;
      th.classList.remove('sort-asc', 'sort-desc');
      if (currentLogSort.column === col) {
        if (currentLogSort.order === 'asc') {
          th.classList.add('sort-asc');
          icon.textContent = 'ASC';
        } else {
          th.classList.add('sort-desc');
          icon.textContent = 'DESC';
        }
      } else {
        icon.textContent = '';
      }
    });
  }

  function getActivityBadgeClass(action) {
    const actionKey = String(action || '').split(':')[0].trim().toUpperCase();
    const actionBadgeMap = {
      'LOGIN': 'badge-login',
      'GUEST_LOGIN': 'badge-login',
      'LOGOUT': 'badge-logout',
      'LOGIN_FAILED': 'badge-alarm',
      'LOGIN_RATE_LIMITED': 'badge-alarm',
      'ALARM': 'badge-alarm',
      'SIRINE': 'badge-sirine',
      'AUDIO_PLAY': 'badge-play',
      'AUDIO_PAUSE': 'badge-pause',
      'AUDIO_RESUME': 'badge-resume',
      'AUDIO_STOP': 'badge-stop',
      'AUDIO_UPLOAD': 'badge-upload',
      'AUDIO_DELETE': 'badge-delete',
      'AUDIO_CHANNEL': 'badge-config',
      'AUDIO_CONFIG_UPDATE': 'badge-config',
      'AUDIO_DOWNLOAD': 'badge-upload',
      'CREATE_ACCOUNT': 'badge-config',
      'MODIFY_ACCOUNT': 'badge-config',
      'DELETE_ACCOUNT': 'badge-delete',
      'ACCESS_DENIED': 'badge-alarm',
      'EXPORT_LOG': 'badge-system',
      'RECORDING_DOWNLOAD': 'badge-system',
      'INDEX_REFRESH': 'badge-system',
      'THEME_CHANGE': 'badge-view',
      'FULLSCREEN_TOGGLE': 'badge-view'
    };
    if (actionBadgeMap[actionKey]) return actionBadgeMap[actionKey];
    if (actionKey === 'VIEW_OPEN') return 'badge-view';
    if (/^(PLAYBACK|TIMELINE|RECORDING|EVENT|FILTER|JUMP)/.test(actionKey)) return 'badge-playback';
    if (/^(SYSTEM|LOG)/.test(actionKey)) return 'badge-system';
    if (/^(AUTH|SESSION)/.test(actionKey)) return 'badge-auth';
    return 'badge-other';
  }

  function renderUserLogsTable() {
    const tbody = document.getElementById('log-table-body');
    if (!tbody) return;

    if (!Array.isArray(cachedUserLogs) || cachedUserLogs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--ink-2); padding:14px;">${escapeHtml(T('No matching activity logs.'))}</td></tr>`;
      return;
    }

    const { column, order } = currentLogSort;
    const factor = order === 'asc' ? 1 : -1;

    const sortedLogs = [...cachedUserLogs].sort((a, b) => {
      if (column === 'timestamp') {
        const tA = Number(a.epochMs) || parseLogTimestampMs(a.timestamp);
        const tB = Number(b.epochMs) || parseLogTimestampMs(b.timestamp);
        return (tA - tB) * factor;
      }
      const valA = String(a[column] || '').toLowerCase();
      const valB = String(b[column] || '').toLowerCase();
      return valA.localeCompare(valB) * factor;
    });

    const rowsHtml = sortedLogs.map(log => {
      const badgeClass = getActivityBadgeClass(log.action);
      const metaParts = [];
      if (log.ip) metaParts.push(T('IP: {ip}', { ip: log.ip }));
      if (log.path) metaParts.push((log.method ? log.method + ' ' : '') + log.path);
      const metaHtml = metaParts.length ? `<div class="log-meta"${log.userAgent ? ` title="${escapeHtml(log.userAgent)}"` : ''}>${escapeHtml(metaParts.join(' | '))}</div>` : '';
      return `
        <tr>
          <td data-label="${escapeHtml(T('Timestamp'))}" style="color:var(--ink-2)" title="${escapeHtml(log.timestampIso || log.timestamp || '')}">${escapeHtml(log.timestamp || '-')}</td>
          <td data-label="${escapeHtml(T('Username'))}" style="font-weight:600; color:var(--ink-1)">${escapeHtml(log.username || '-')}</td>
          <td data-label="${escapeHtml(T('Role'))}"><span style="color:var(--accent-1-dark)">${escapeHtml(log.role || '-')}</span></td>
          <td data-label="${escapeHtml(T('Action'))}"><span class="${badgeClass}">${escapeHtml(log.action || '-')}</span></td>
          <td data-label="${escapeHtml(T('Detail'))}"><div class="log-detail-text">${escapeHtml(LM(log.detail || '-'))}</div>${metaHtml}</td>
        </tr>
      `;
    }).join('');
    tbody.innerHTML = rowsHtml;
  }

  function debounceActivityLogSearch() {
    clearTimeout(activitySearchTimer);
    activitySearchTimer = setTimeout(() => {
      fetchSuperadminLogs({ reset: true });
    }, 350);
  }
  window.debounceActivityLogSearch = debounceActivityLogSearch;

  function loadMoreActivityLogs() {
    fetchSuperadminLogs({ append: true });
  }
  window.loadMoreActivityLogs = loadMoreActivityLogs;

  async function fetchSuperadminLogs(options = {}) {
    if (currentUserRole !== 'superadmin') return;
    if (userLogsLoading) return;
    userLogsLoading = true;
    const tbody = document.getElementById('log-table-body');
    const countEl = document.getElementById('activity-log-count');
    const loadMoreBtn = document.getElementById('log-load-more-btn');
    const searchEl = document.getElementById('log-search-input');
    const filterEl = document.getElementById('log-action-filter');
    const q = options.q !== undefined ? String(options.q || '') : (searchEl ? searchEl.value.trim() : '');
    const actionGroup = options.action !== undefined ? options.action : (filterEl ? filterEl.value : 'all');
    const mode = options.reset ? 'reset' : (options.append ? 'append' : 'refresh');
    const limit = 300;
    const offset = mode === 'append' ? cachedUserLogs.length : 0;
    if (mode === 'append' && !userLogsHasMore) { userLogsLoading = false; return; }
    if (countEl && mode !== 'append') countEl.textContent = T('Loading activity history...');
    if (loadMoreBtn) {
      loadMoreBtn.disabled = true;
      if (mode === 'append') loadMoreBtn.textContent = T('Loading...');
    }
    try {
      const params = new URLSearchParams({ limit: String(limit), offset: String(offset), q, action: actionGroup });
      const res = await fetch(`/api/logs?${params.toString()}`);
      if (!checkAuthStatus(res)) return;
      const data = await res.json();
      if (!data.success || !Array.isArray(data.logs)) {
        if (tbody) tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:red;">${escapeHtml(T('Failed to load log data.'))}</td></tr>`;
        return;
      }
      const incoming = data.logs;
      if (mode === 'reset' || (mode === 'refresh' && (q || actionGroup !== 'all'))) {
        cachedUserLogs = incoming;
      } else if (mode === 'append') {
        const existingIds = new Set(cachedUserLogs.map(l => l.id));
        for (const log of incoming) {
          if (!existingIds.has(log.id)) {
            cachedUserLogs.push(log);
            existingIds.add(log.id);
          }
        }
      } else {
        const byId = new Map(cachedUserLogs.map(l => [l.id, l]));
        for (const log of incoming) byId.set(log.id, log);
        cachedUserLogs = Array.from(byId.values());
      }
      userLogsTotal = Number(data.total) || cachedUserLogs.length;
      userLogsHasMore = cachedUserLogs.length < userLogsTotal;
      if (countEl) {
        const filterNote = (q || actionGroup !== 'all') ? T(' (filtered)') : '';
        const locale = window.I18N ? window.I18N.locale() : undefined;
        countEl.textContent = T('Showing {shown} of {total} activities{filtered}. Full history is preserved permanently.', {
          shown: cachedUserLogs.length.toLocaleString(locale),
          total: userLogsTotal.toLocaleString(locale),
          filtered: filterNote
        });
      }
      if (loadMoreBtn) {
        loadMoreBtn.style.display = userLogsHasMore ? 'inline-flex' : 'none';
        loadMoreBtn.textContent = T('Load more history');
        loadMoreBtn.disabled = false;
      }
      updateLogSortHeaders();
      renderUserLogsTable();
    } catch (err) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:red;">${escapeHtml(T('Connection error.'))}</td></tr>`;
    } finally {
      userLogsLoading = false;
      if (loadMoreBtn) {
        loadMoreBtn.disabled = false;
        if (loadMoreBtn.textContent === T('Loading...')) loadMoreBtn.textContent = T('Load more history');
      }
    }
  }
  window.fetchSuperadminLogs = fetchSuperadminLogs;

  async function createNewAccount() {
    const userEl = document.getElementById('new-username');
    const passEl = document.getElementById('new-password');
    const roleEl = document.getElementById('new-role');
    const msgEl = document.getElementById('create-account-msg');

    try {
        const res = await fetch('/api/create-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                newUsername: userEl.value,
                newPassword: passEl.value,
                newRole: roleEl.value
            })
        });
        const data = await res.json();
        if (data.success) {
            msgEl.style.color = '#2ecc71';
            msgEl.innerText = data.message;
            
            // Bersihkan form input setelah sukses
            userEl.value = '';
            passEl.value = '';
            roleEl.value = '';

            // ========================================================
            // SEKARANG INI AKAN BERJALAN OTOMATIS TANPA REFRESH WEB
            // ========================================================
            updateUsernameSuggestions();
            if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
            
        } else {
            msgEl.style.color = '#e74c3c';
            msgEl.innerText = LM(data.message) || T('Failed to create account.');
        }
    } catch (err) {
        msgEl.style.color = '#e74c3c';
        msgEl.innerText = T('Failed to connect to the server.');
    }
}

  // BARU: Fungsi mengirim permintaan modifikasi password / role akun ke API Server
  async function modifyExistingAccount() {
      const userEl = document.getElementById('edit-username');
      const passEl = document.getElementById('edit-password');
      const roleEl = document.getElementById('edit-role');
      const msgEl = document.getElementById('modify-account-msg');

      try {
        
          const res = await fetch('/api/modify-account', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                  username: userEl.value,
                  newPassword: passEl.value || null, // Kirim null jika tidak diganti
                  newRole: roleEl.value || null      // Kirim null jika tidak diganti
              })
          });
          // BARU: API untuk Mengambil Daftar Username saja untuk Fitur Suggest Dropdown (Hanya untuk Superadmin)

          // Fungsi Baru untuk Mengisi Dropdown Suggest Username

          const data = await res.json();
          if (data.success) {
              msgEl.style.color = '#2ecc71';
              msgEl.innerText = LM(data.message);
              userEl.value = '';
              passEl.value = '';
              roleEl.value = '';
              if (typeof fetchSuperadminLogs === 'function') fetchSuperadminLogs();
          } else {
              msgEl.style.color = '#e74c3c';
              msgEl.innerText = LM(data.message) || T('Failed to modify account.');
          }
      } catch (err) {
          msgEl.style.color = '#e74c3c';
          msgEl.innerText = T('Failed to connect to the server.');
      }
  }

  window.onload = () => {
    const hourInput = document.getElementById('time-hour');
    const minuteInput = document.getElementById('time-minute');
    const secondInput = document.getElementById('time-second');
    if (hourInput) hourInput.addEventListener('input', handleTypedTime);
    if (minuteInput) minuteInput.addEventListener('input', handleTypedTime);
    if (secondInput) secondInput.addEventListener('input', handleTypedTime);

    const timelineWrapper = document.getElementById('nvrTimelineWrapper');
    const track = document.getElementById('nvrTimelineTrack');
    if (timelineWrapper && track) {
      let hasDraggedFar = false;

      // Event delegation for detection markers — registered ONCE, not per drawNVRTimeline() call
      track.addEventListener('click', (e) => {
        const marker = e.target.closest('.nvr-event-marker');
        if (marker && marker.dataset.seekSec != null) {
          e.stopPropagation();
          const targetSec = Math.max(0, Number(marker.dataset.seekSec) - 2);
          seekToTimeOfDay(targetSec);
        }
      });

      // Helper: snapshot layout dimensions (avoids forced reflow during drag)
      function cacheTimelineDimensions() {
        _cachedViewportW = timelineWrapper.clientWidth;
        _cachedTrackW = getTrackWidth(_cachedViewportW);
        _cachedWrapperRect = timelineWrapper.getBoundingClientRect();
      }

      let resizeRedrawTimer = null;
      window.addEventListener('resize', () => {
        if (!timelineWrapper.clientWidth) return;
        cacheTimelineDimensions();
        if (track) track.style.width = `${_cachedTrackW}px`;
        clearTimeout(resizeRedrawTimer);
        resizeRedrawTimer = setTimeout(() => {
          if (activeView === 'playback') drawNVRTimeline();
        }, 120);
      });

      timelineWrapper.addEventListener('mousedown', (e) => {
        isDraggingTimeline = true;
        hasDraggedFar = false;
        track.style.transition = 'none';
        dragStartX = e.clientX;
        dragStartTrackX = currentTrackX;
        cacheTimelineDimensions();

        // Pause active playback during drag so video doesn't fight the user's interaction
        wasPlayingBeforeDrag = (historyPlayer && !historyPlayer.paused && !historyPlayer.ended);
        if (wasPlayingBeforeDrag) {
          historyPlayer.pause();
        }

        e.preventDefault();
      });

      window.addEventListener('mousemove', (e) => {
        if (!isDraggingTimeline) return;
        const dx = e.clientX - dragStartX;
        if (Math.abs(dx) > 1) hasDraggedFar = true;
        let newX = dragStartTrackX + dx;
        
        // Use cached dimensions — no forced reflow
        const vw = _cachedViewportW;
        const tw = _cachedTrackW;
        newX = Math.max(vw / 2 - tw, Math.min(vw / 2, newX));
        
        currentTrackX = newX;

        const pct = (vw / 2 - newX) / tw;
        draggedTimeSeconds = Math.max(0, Math.min(86399, pct * 86400));

        // RAF-batch the DOM writes (transform + badge text)
        if (!_dragRafId) {
          _dragRafId = requestAnimationFrame(() => {
            _dragRafId = null;
            track.style.transform = `translateX(${currentTrackX}px)`;
            const hh = Math.floor(draggedTimeSeconds / 3600);
            const mm = Math.floor((draggedTimeSeconds % 3600) / 60);
            const ss = Math.floor(draggedTimeSeconds % 60);
            const badge = document.getElementById('nvrPlayheadBadge');
            if (badge) {
              badge.textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
            }
          });
        }
      });

      window.addEventListener('mouseup', () => {
        if (!isDraggingTimeline) return;
        isDraggingTimeline = false;
        track.style.transition = 'transform 0.1s ease-out';
        if (hasDraggedFar) {
          seekToTimeOfDay(draggedTimeSeconds);
          if (wasPlayingBeforeDrag && historyPlayer) {
            historyPlayer.play().catch(() => {});
          }
        }
      });

      timelineWrapper.addEventListener('click', (e) => {
        if (hasDraggedFar || !selectedNVRDate) return;
        // Snapshot rect only on click (infrequent event)
        const rect = timelineWrapper.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const viewportWidth = timelineWrapper.clientWidth;
        const trackWidth = getTrackWidth(viewportWidth);

        const pct = (viewportWidth / 2 - currentTrackX + (mouseX - viewportWidth / 2)) / trackWidth;
        const targetSeconds = Math.max(0, Math.min(86399, pct * 86400));
        seekToTimeOfDay(targetSeconds);
        if (wasPlayingBeforeDrag && historyPlayer) {
          historyPlayer.play().catch(() => {});
        }
      });

      timelineWrapper.addEventListener('touchstart', (e) => {
        if (e.touches.length === 0) return;
        isDraggingTimeline = true;
        hasDraggedFar = false;
        track.style.transition = 'none';
        dragStartX = e.touches[0].clientX;
        dragStartTrackX = currentTrackX;
        cacheTimelineDimensions();

        wasPlayingBeforeDrag = (historyPlayer && !historyPlayer.paused && !historyPlayer.ended);
        if (wasPlayingBeforeDrag) {
          historyPlayer.pause();
        }
      });

      timelineWrapper.addEventListener('touchmove', (e) => {
        if (!isDraggingTimeline || e.touches.length === 0) return;
        const dx = e.touches[0].clientX - dragStartX;
        if (Math.abs(dx) > 1) hasDraggedFar = true;
        let newX = dragStartTrackX + dx;
        
        // Use cached dimensions — no forced reflow
        const vw = _cachedViewportW;
        const tw = _cachedTrackW;
        newX = Math.max(vw / 2 - tw, Math.min(vw / 2, newX));
        
        currentTrackX = newX;

        const pct = (vw / 2 - newX) / tw;
        draggedTimeSeconds = Math.max(0, Math.min(86399, pct * 86400));

        // RAF-batch the DOM writes
        if (!_dragRafId) {
          _dragRafId = requestAnimationFrame(() => {
            _dragRafId = null;
            track.style.transform = `translateX(${currentTrackX}px)`;
            const hh = Math.floor(draggedTimeSeconds / 3600);
            const mm = Math.floor((draggedTimeSeconds % 3600) / 60);
            const ss = Math.floor(draggedTimeSeconds % 60);
            const badge = document.getElementById('nvrPlayheadBadge');
            if (badge) {
              badge.textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
            }
          });
        }
      }, { passive: true });

      timelineWrapper.addEventListener('touchend', () => {
        if (!isDraggingTimeline) return;
        isDraggingTimeline = false;
        track.style.transition = 'transform 0.1s ease-out';
        if (hasDraggedFar) {
          seekToTimeOfDay(draggedTimeSeconds);
          if (wasPlayingBeforeDrag && historyPlayer) {
            historyPlayer.play().catch(() => {});
          }
        }
      });

      // Mouse wheel zoom support on timeline with RAF throttling
      let wheelRafId = null;
      timelineWrapper.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (wheelRafId) return;
        const delta = e.deltaY;
        wheelRafId = requestAnimationFrame(() => {
          wheelRafId = null;
          const zoomLevels = [24, 12, 6, 2, 1, 0.5, 0.16666];
          let currentIdx = zoomLevels.findIndex(z => Math.abs(z - timelineWindowHours) < 0.05);
          if (currentIdx === -1) currentIdx = 4; // default 1h
          if (delta < 0) {
            // Wheel up: Zoom in
            if (currentIdx < zoomLevels.length - 1) {
              setTimelineWindow(zoomLevels[currentIdx + 1]);
            }
          } else {
            // Wheel down: Zoom out
            if (currentIdx > 0) {
              setTimelineWindow(zoomLevels[currentIdx - 1]);
            }
          }
        });
      }, { passive: false });

      // Hover Tooltip — uses cached rect, RAF-batched DOM writes
      const hoverTooltip = document.getElementById('nvrHoverTooltip');
      let _tooltipRafId = null;
      if (hoverTooltip) {
        timelineWrapper.addEventListener('mouseenter', () => {
          // Snapshot rect once on enter (not on every mousemove)
          _cachedWrapperRect = timelineWrapper.getBoundingClientRect();
          _cachedViewportW = timelineWrapper.clientWidth;
          _cachedTrackW = getTrackWidth(_cachedViewportW);
        });

        timelineWrapper.addEventListener('mousemove', (e) => {
          if (isDraggingTimeline) {
            hoverTooltip.style.display = 'none';
            return;
          }
          const mouseX = e.clientX - (_cachedWrapperRect ? _cachedWrapperRect.left : 0);
          const vw = _cachedViewportW || timelineWrapper.clientWidth;
          const tw = _cachedTrackW || getTrackWidth(vw);

          const pct = (vw / 2 - currentTrackX + (mouseX - vw / 2)) / tw;
          const hoverSeconds = Math.max(0, Math.min(86399, pct * 86400));

          // RAF-batch tooltip DOM writes
          if (!_tooltipRafId) {
            _tooltipRafId = requestAnimationFrame(() => {
              _tooltipRafId = null;
              const hh = Math.floor(hoverSeconds / 3600);
              const mm = Math.floor((hoverSeconds % 3600) / 60);
              const ss = Math.floor(hoverSeconds % 60);
              hoverTooltip.style.transform = `translate3d(${mouseX}px, 0, 0) translateX(-50%)`;
              hoverTooltip.textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
              hoverTooltip.style.display = 'block';
            });
          }
        });

        timelineWrapper.addEventListener('mouseleave', () => {
          hoverTooltip.style.display = 'none';
        });
      }
    }
  };

  let lastPlaybackLogTime = 0;
  historyPlayer.addEventListener('play', () => {
    historyPlayer.playbackRate = currentPlaybackSpeed;
    if (selectedRecording && (!historyPlayer.src || historyPlayer.src === '' || historyPlayer.src.endsWith('/'))) {
      setRecordingsSource(selectedRecording.cam, selectedRecording.name);
      historyPlayer.play().catch(() => {});
    }
    continuousPlayback = true;
    const now = Date.now();
    if (selectedRecording && now - lastPlaybackLogTime > 1500) {
      lastPlaybackLogTime = now;
      logActivity('PLAYBACK_RESUME', `cam=${selectedRecording.cam}, file=${selectedRecording.name}, at=${Number(historyPlayer.currentTime || 0).toFixed(1)}s`);
    }
    if (selectedRecording) { playingNowSpan.innerText = T('Playing: {cam} - {file}', { cam: selectedRecording.cam, file: selectedRecording.name }); playingNowSpan.style.color = '#3498db'; }
    preloadNextMinute();
  });
  historyPlayer.addEventListener('pause', () => {
    if (!historyPlayer.ended) {
      continuousPlayback = false;
      if (selectedRecording) logActivity('PLAYBACK_PAUSE', `cam=${selectedRecording.cam}, file=${selectedRecording.name}, at=${Number(historyPlayer.currentTime || 0).toFixed(1)}s`);
    }
  });
  historyPlayer.addEventListener('ended', () => {
    if (selectedRecording) logActivity('PLAYBACK_ENDED', `cam=${selectedRecording.cam}, file=${selectedRecording.name}`);
    if (continuousPlayback) {
      playNextInQueue();
    }
  });
  historyPlayer.addEventListener('seeked', () => {
    isPendingSeek = false;
  });
  historyPlayer.addEventListener('ratechange', () => {
    if (historyPlayer.playbackRate !== currentPlaybackSpeed && !historyPlayer.paused) {
      historyPlayer.playbackRate = currentPlaybackSpeed;
    }
  });
  let lastTimeUpdateCheck = 0;
  historyPlayer.addEventListener('timeupdate', () => {
    if (isDraggingTimeline || isPendingSeek) return;
    if (selectedRecording) {
      const ts = selectedRecording.timestampMs || parseRecordingTimestamp(selectedRecording.name);
      if (ts) {
        const currentMs = ts + (historyPlayer.currentTime * 1000);
        // RAF-batch playhead updates to coalesce at display refresh rate
        if (!_playheadRafId) {
          _playheadRafId = requestAnimationFrame(() => {
            _playheadRafId = null;
            updatePlayhead(currentMs);
          });
        }
      }
    }
    const nowSec = Math.floor(historyPlayer.currentTime);
    if (nowSec >= 45 && nowSec !== lastTimeUpdateCheck) {
      lastTimeUpdateCheck = nowSec;
      multiBufferAdjacentMinutes();
    }
  });

  historyPlayer.addEventListener('error', (e) => {
    const err = historyPlayer.error;
    console.warn('[NVR Player] Video playback error:', err);
    isPendingSeek = false;

    if (!historyPlayer.src || historyPlayer.src === '' || historyPlayer.src.endsWith('/')) return;

    // Check if failure is due to 401/403 session expiration or 425 ongoing recording
    fetch(historyPlayer.src, { method: 'HEAD' })
      .then(res => {
        if (res.status === 401) {
          triggerSessionExpired(T('Your session has expired. Please log in again to play recordings.'));
          return;
        }
        if (res.status === 403) {
          if (selectedRecording) {
            playingNowSpan.innerText = T('Access denied for the current role');
            playingNowSpan.style.color = '#ff6b6b';
          }
          return;
        }
        if (res.status === 425) {
          if (selectedRecording) {
            playingNowSpan.innerText = T('Recording {file} is still being written', { file: selectedRecording.name });
            playingNowSpan.style.color = '#f1c40f';
          }
          return;
        }
        if (selectedRecording) {
          playingNowSpan.innerText = T('Recording {file} cannot be played (truncated while camera was offline)', { file: selectedRecording.name });
          playingNowSpan.style.color = '#ff6b6b';
        }
      })
      .catch(() => {
        if (selectedRecording) {
          playingNowSpan.innerText = T('Recording {file} cannot be played (truncated while camera was offline)', { file: selectedRecording.name });
          playingNowSpan.style.color = '#ff6b6b';
        }
      });
  });

  async function handleLogin() {
    const user = document.getElementById('username').value;
    const pass = document.getElementById('password').value;
    const errEl = document.getElementById('login-error');
    try {
      const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: user, password: pass })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
          lastUserActivity = Date.now();
          if (errEl) errEl.style.display = 'none';
          applyPermissions(data.role);
      } else if (errEl) {
          errEl.innerText = LM(data.message) || T('Login failed.');
          errEl.style.display = 'block';
      }
    } catch (e) {
      if (errEl) {
        errEl.innerText = T('A network error occurred.');
        errEl.style.display = 'block';
      }
    }
  }

  let logsIntervalId = null;
  let lastLoggedSystemLogQuery = '';

  async function fetchSystemLogs() {
      const sourceSelect = document.getElementById('logSourceSelect');
      const limitSelect = document.getElementById('logLimitSelect');
      const contentEl = document.getElementById('system-logs-content');
      if (!sourceSelect || !limitSelect || !contentEl) return;
      
      const source = sourceSelect.value;
      const limit = limitSelect.value;

      // Selalu tampilkan rentang tanggal untuk semua log source
      const dateRangeContainer = document.getElementById('logDateRangeContainer');
      if (dateRangeContainer) {
          dateRangeContainer.style.display = 'flex';
      }

      let url = `/api/system-logs?source=${source}&limit=${limit}`;
      const sinceEl = document.getElementById('logSinceDate');
      const untilEl = document.getElementById('logUntilDate');
      if (sinceEl && sinceEl.value) url += `&since=${sinceEl.value}`;
      if (untilEl && untilEl.value) url += `&until=${untilEl.value}`;
      if (url !== lastLoggedSystemLogQuery) {
          lastLoggedSystemLogQuery = url;
          logActivity('SYSTEM_LOG_FILTER', `source=${source}, limit=${limit}, since=${sinceEl ? sinceEl.value : ''}, until=${untilEl ? untilEl.value : ''}`);
      }

      try {
          const res = await fetch(url);
          if (!checkAuthStatus(res)) return;
          const data = await res.json();
          if (data.success) {
              let logs = data.logs || T('No logs available.');
              if (parseInt(limit) > 5000) {
                  const limitText = parseInt(limit).toLocaleString(window.I18N ? window.I18N.locale() : undefined);
                  logs = '[' + T('Log display is capped at 5,000 lines to keep the browser responsive. Use the Export Log button to download the full {limit} line version.', { limit: limitText }) + ']\n\n' + logs;
              }
              contentEl.textContent = logs;
              contentEl.scrollTop = contentEl.scrollHeight;
          } else {
              contentEl.textContent = T('Error loading logs: {message}', { message: LM(data.error || 'Unknown error') });
          }
      } catch (err) {
          contentEl.textContent = T('Failed to connect to log server.');
      }
  }

  function downloadCurrentLog() {
      logActivity('EXPORT_LOG_CLICK', 'Clicked Export Log button');
      const sourceSelect = document.getElementById('logSourceSelect');
      const limitSelect = document.getElementById('logLimitSelect');
      if (!sourceSelect || !limitSelect) return;
      const source = sourceSelect.value;
      const limit = limitSelect.value;
      let url = `/api/system-logs?source=${source}&limit=${limit}&download=true`;
      const sinceEl = document.getElementById('logSinceDate');
      const untilEl = document.getElementById('logUntilDate');
      if (sinceEl && sinceEl.value) url += `&since=${sinceEl.value}`;
      if (untilEl && untilEl.value) url += `&until=${untilEl.value}`;
      window.open(url, '_blank');
  }

  function toggleAutoRefreshLogs(forceState) {
      const checkbox = document.getElementById('autoRefreshLogs');
      const shouldEnable = forceState !== undefined ? forceState : (checkbox && checkbox.checked);
      
      if (checkbox && forceState !== undefined) {
          checkbox.checked = forceState;
      }
      if (forceState === undefined) {
          logActivity('SYSTEM_LOG_AUTO_REFRESH', shouldEnable ? 'System log auto-refresh enabled (5s)' : 'System log auto-refresh disabled');
      }

      if (logsIntervalId) {
          clearInterval(logsIntervalId);
          logsIntervalId = null;
      }

      if (shouldEnable) {
          logsIntervalId = setInterval(() => {
              if (document.hidden || activeView !== 'system-logs' || !currentUserRole) return;
              fetchSystemLogs();
          }, 5000);
      }
  }

  async function fetchStorageCleanupLogs(manual = false) {
      const el = document.getElementById('storage-cleanup-log-container');
      if (!el) return;
      if (manual) logActivity('STORAGE_CLEANUP_REFRESH', 'Refreshed storage auto-cleanup logs');
      try {
          const res = await fetch('/api/cleanup-log');
          if (!checkAuthStatus(res)) return;
          const data = await res.json();
          if (data.success) {
              const logsText = data.logs || '';
              if (!logsText.trim()) {
                  el.innerHTML = `<div style="color: var(--ink-2); text-align: center; padding: 20px 0; font-style: italic;">${escapeHtml(T('No cleanup activity yet.'))}</div>`;
                  return;
              }
              
              const lines = logsText.split('\n');
              let html = '';
              lines.forEach(line => {
                  if (!line.trim()) return;
                  
                  // Parse timestamp: [YYYY-MM-DD HH:MM:SS]
                  const match = line.match(/^\[([^\]]+)\]\s*(.*)$/);
                  if (match) {
                      const timeStr = escapeHtml(match[1]);
                      const message = match[2];
                      
                      let cardStyle = "padding: 8px 12px; border-radius: 8px; font-size: 11px; display: flex; flex-direction: column; gap: 4px; border: 1px solid ";
                      let titleStyle = "font-weight: 600; display: flex; align-items: center; gap: 6px;";
                      let typeLabel = "";
                      let typeColor = "";
                      let borderColor = "";
                      let bgColor = "";
                      let iconSvg = "";
                      
                      if (message.includes("Storage Alert")) {
                          typeLabel = T("STORAGE ALERT");
                          typeColor = "#e53935";
                          borderColor = "rgba(255, 85, 85, 0.25)";
                          bgColor = "rgba(255, 85, 85, 0.05)";
                          iconSvg = `
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${typeColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                  <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                                  <line x1="12" y1="9" x2="12" y2="13"></line>
                                  <line x1="12" y1="17" x2="12.01" y2="17"></line>
                              </svg>
                          `;
                      } else if (message.includes("Deleted old recording")) {
                          typeLabel = T("CLEANUP");
                          typeColor = "#1976d2";
                          borderColor = "rgba(96, 165, 250, 0.2)";
                          bgColor = "rgba(96, 165, 250, 0.03)";
                          iconSvg = `
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${typeColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                  <polyline points="3 6 5 6 21 6"></polyline>
                                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                  <line x1="10" y1="11" x2="10" y2="17"></line>
                                  <line x1="14" y1="11" x2="14" y2="17"></line>
                              </svg>
                          `;
                      } else if (message.includes("Auto-cleanup complete") || message.includes("cleanup complete")) {
                          typeLabel = T("CLEANUP COMPLETE");
                          typeColor = "#2e7d32";
                          borderColor = "rgba(80, 250, 123, 0.25)";
                          bgColor = "rgba(80, 250, 123, 0.05)";
                          iconSvg = `
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${typeColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                                  <polyline points="22 4 12 14.01 9 11.01"></polyline>
                              </svg>
                          `;
                      } else {
                          typeLabel = T("SYSTEM INFO");
                          typeColor = "#6a5acd";
                          borderColor = "rgba(189, 147, 249, 0.2)";
                          bgColor = "rgba(189, 147, 249, 0.03)";
                          iconSvg = `
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${typeColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                  <circle cx="12" cy="12" r="10"></circle>
                                  <line x1="12" y1="16" x2="12" y2="12"></line>
                                  <line x1="12" y1="8" x2="12.01" y2="8"></line>
                              </svg>
                          `;
                      }
                      
                      let formattedMsg = message;
                      if (message.includes("Deleted old recording:")) {
                          const fileMatch = message.match(/Deleted old recording:\s*(\S+)\s*\(([^)]+)\)/);
                          if (fileMatch) {
                              const filename = escapeHtml(fileMatch[1]);
                              const sizeFreed = escapeHtml(fileMatch[2]);
                              formattedMsg = `Deleted <span style="color: var(--accent-1-dark); font-family: monospace;">${filename}</span> <span style="background: rgba(96, 165, 250, 0.15); color: var(--accent-1-dark); padding: 1px 6px; border-radius: 4px; font-size: 10px; margin-left: 6px; font-weight: 500;">${sizeFreed}</span>`;
                          }
                      } else if (message.includes("Auto-cleanup complete")) {
                          const spaceMatch = message.match(/Successfully freed\s*(\S+\s*[a-zA-Z]+)\s*by deleting\s*(\d+)\s*file\(s\)/);
                          if (spaceMatch) {
                              const freedSpace = escapeHtml(spaceMatch[1]);
                              const numFiles = escapeHtml(spaceMatch[2]);
                              formattedMsg = `Cleanup finished. Freed <span style="color: var(--success); font-weight: 600;">${freedSpace}</span> by removing <span style="color: #f1fa8c;">${numFiles} file(s)</span>.`;
                          }
                      }
                      
                      html += `
                          <div style="${cardStyle} ${borderColor}; background: ${bgColor}; color: var(--ink-1);">
                              <div style="display: flex; justify-content: space-between; align-items: center; font-size: 10px;">
                                  <div style="${titleStyle} color: ${typeColor}; letter-spacing: 0.5px;">
                                      ${iconSvg}
                                      <span>${typeLabel}</span>
                                  </div>
                                  <div style="color: var(--ink-2);">${timeStr}</div>
                              </div>
                              <div style="line-height: 1.4; color: var(--ink-1);">${formattedMsg}</div>
                          </div>
                      `;
                  } else {
                      html += `
                          <div style="padding: 6px 12px; background: var(--panel-2); border: 1px solid var(--stroke-2); border-radius: 6px; color: var(--ink-1); font-size: 11px;">
                              ${escapeHtml(line)}
                          </div>
                      `;
                  }
              });
              
              el.innerHTML = html;
              el.scrollTop = el.scrollHeight;
          }
      } catch (e) {
          console.error("Error fetching cleanup logs:", e);
      }
  }

  async function executeLogout() {
      logActivity('LOGOUT_CLICK', 'Clicked logout button');
      const res = await fetch('/api/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (data.success) {
          window.location.reload(); 
      } else {
          alert(T('Failed to log out, please try again.'));
      }
  }

  function refreshDynamicLanguageTexts() {
    if (typeof updateThemeButtons === 'function') {
      updateThemeButtons(document.documentElement.getAttribute('data-theme') || 'light');
    }
    Object.keys(camStatusState).forEach(id => {
      const st = camStatusState[id];
      const el = document.getElementById(`cam-status-${id}`);
      if (st && el) el.textContent = T(st.textKey);
    });
    const fsActive = document.fullscreenElement || document.webkitFullscreenElement || null;
    document.querySelectorAll('.cam-fs-btn').forEach(btn => {
      const cell = btn.closest ? btn.closest('.cam-cell') : null;
      btn.setAttribute('aria-label', T('Camera fullscreen'));
      btn.setAttribute('title', fsActive && cell === fsActive ? T('Exit fullscreen (ESC)') : T('Fullscreen (ESC to exit)'));
    });
    const alarmBtn = document.getElementById('alarmToggle');
    if (alarmBtn && !alarmBtn.classList.contains('active')) alarmBtn.innerText = T('TURN ON ALARM (CH 1)');
    const sirineBtn = document.getElementById('sirineToggle');
    if (sirineBtn && !sirineBtn.classList.contains('active')) sirineBtn.innerText = T('TURN ON SIREN (CH 2)');
    const roleBadge = document.getElementById('user-badge');
    if (roleBadge && currentUserRole) {
      const roleLabels = { guest: T('Guest'), admin: T('Admin'), superadmin: 'SUPERADMIN' };
      roleBadge.textContent = roleLabels[currentUserRole] || String(currentUserRole).toUpperCase();
    }
    if (!currentUserRole) return;

    if (activeView === 'playback') {
      const sidebar = document.getElementById('playback-filters');
      if (sidebar) setPlaybackFiltersCollapsed(sidebar.classList.contains('collapsed'));
      const labelPlaceholder = document.querySelector('#pbLabelSelect option[value=""]');
      if (labelPlaceholder) labelPlaceholder.textContent = T('Add detection object...');
      renderPlaybackLabelChips();
      renderActivePlaybackFilters();
      renderPlaybackList();
      const totalEl = document.getElementById('playback-total-count');
      if (totalEl) {
        let text = T('{n} recordings', { n: playbackTotal.toLocaleString(window.I18N ? window.I18N.locale() : undefined) });
        if (lastPlaybackIndexStatus && lastPlaybackIndexStatus.building) text += T(' (index updating...)');
        totalEl.textContent = text;
      }
      const pageInfo = document.getElementById('pbPageInfo');
      if (pageInfo) pageInfo.textContent = T('Page {page} / {pages}', { page: playbackPage, pages: playbackTotalPages });
      const camError = document.getElementById('pbCameraError');
      if (camError && !camError.hidden) {
        const draft = readPlaybackFilterDraft();
        if (draft.error) camError.textContent = T(draft.error);
      }
      drawNVRTimeline();
      if (selectedRecording && playingNowSpan) {
        if (historyPlayer && !historyPlayer.paused && !historyPlayer.ended) {
          playingNowSpan.innerText = T('Playing: {cam} - {file}', { cam: selectedRecording.cam, file: selectedRecording.name });
        } else {
          playingNowSpan.innerText = T('Ready: {cam} - {file}', { cam: selectedRecording.cam, file: selectedRecording.name });
        }
      } else if (playingNowSpan) {
        playingNowSpan.innerText = T('Select a recording to play');
      }
    } else if (activeView === 'activity-logs') {
      const countEl = document.getElementById('activity-log-count');
      const searchEl = document.getElementById('log-search-input');
      const filterEl = document.getElementById('log-action-filter');
      if (countEl) {
        const filtered = (searchEl && searchEl.value.trim()) || (filterEl && filterEl.value !== 'all');
        const filterNote = filtered ? T(' (filtered)') : '';
        const locale = window.I18N ? window.I18N.locale() : undefined;
        countEl.textContent = T('Showing {shown} of {total} activities{filtered}. Full history is preserved permanently.', {
          shown: cachedUserLogs.length.toLocaleString(locale),
          total: userLogsTotal.toLocaleString(locale),
          filtered: filterNote
        });
      }
      const moreBtn = document.getElementById('log-load-more-btn');
      if (moreBtn) moreBtn.textContent = T('Load more history');
      updateLogSortHeaders();
      renderUserLogsTable();
    } else if (activeView === 'users') {
      updateUsernameSuggestions();
    } else if (activeView === 'audio') {
      fetchAudioLibrary();
      fetchAudioConfig();
    } else if (activeView === 'storage') {
      fetchStorageStats();
      if (currentUserRole === 'superadmin') fetchStorageCleanupLogs();
    } else if (activeView === 'system-logs') {
      fetchSystemLogs();
    }
  }
  window.addEventListener('languagechange', () => {});
  window.addEventListener('sispala:languagechange', (event) => {
    const detail = event && event.detail || {};
    if (detail.changed && currentUserRole) {
      logActivity('LANGUAGE_CHANGE', `UI language changed to ${detail.language || (window.I18N ? window.I18N.getLanguage() : '-')}`);
    }
    refreshDynamicLanguageTexts();
  });

  window.addEventListener('DOMContentLoaded', async () => {
      try {
          const res = await fetch('/api/check-session');
          const data = await res.json();
          if (data.loggedIn) {
              applyPermissions(data.user.role);
          }
      } catch (e) {
          console.warn('Gagal memeriksa sesi:', e);
      }
  });