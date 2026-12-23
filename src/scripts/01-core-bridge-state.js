>
    (() => {
      // Safe DOM Helpers
      const $ = (id) => document.getElementById(id);
      const on = (target, eventOrHandler, maybeHandler) => {
        const el = typeof target === 'string' ? $(target) : target;
        if (!el) return;
        if (typeof eventOrHandler === 'function') {
          el.addEventListener('click', eventOrHandler);
        } else if (typeof maybeHandler === 'function') {
          el.addEventListener(eventOrHandler, maybeHandler);
        }
      };

      // Native controls respect the system touch-feedback setting. Durations are for web fallback.
      let lastHapticAt = -Infinity;
      let suppressClickHapticUntil = 0;
      function suppressNextClickHaptic(ms = 420) {
        suppressClickHapticUntil = Math.max(suppressClickHapticUntil, performance.now() + ms);
      }
      function triggerHaptic(ms = 8) {
        const now = performance.now();
        if (document.hidden || state.diy.buttonHaptics === false || now - lastHapticAt < 40) return;
        lastHapticAt = now;
        const kind = ms <= 6 ? 'selection' : ms >= 12 ? 'impact' : 'tap';
        try {
          if (typeof window.FengAndroidBridge?.performHaptic === 'function') {
            window.FengAndroidBridge.performHaptic(kind);
            return;
          }
          const handler = window.webkit?.messageHandlers?.fengHaptic;
          if (handler) {
            handler.postMessage(kind);
            return;
          }
        } catch {}
        try { navigator.vibrate?.(ms); } catch {}
      }

      // Optional capability bridge — disabled in local-only builds.
      const OnlineBridge = { enabled: false };
      function hasOnlineSources() {
        return OnlineBridge.enabled === true;
      }

      const rawAudio = $('audio-engine');
      const streamAudio = $('audio-stream-engine');
      const hasIosAudioBridge = () => Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengAudio);
      const hasAndroidAudioBridge = () => Boolean(window.FengAndroidBridge && typeof window.FengAndroidBridge.postAudioMessage === 'function');
      const hasNativeAudioBridge = () => Boolean(hasIosAudioBridge() || hasAndroidAudioBridge());

      // Native OS secure credential store (iOS Keychain / Android Keystore AES-GCM)
      const hasIosSecretBridge = () => Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengSecret);
      const hasAndroidSecretBridge = () => Boolean(
        window.FengAndroidBridge &&
        typeof window.FengAndroidBridge.getSecret === 'function' &&
        typeof window.FengAndroidBridge.setSecret === 'function' &&
        typeof window.FengAndroidBridge.deleteSecret === 'function'
      );
      const hasNativeSecretStore = () => Boolean(hasIosSecretBridge() || hasAndroidSecretBridge());
      const _iosSecretPending = new Map();
      let _iosSecretSeq = 0;
      window.__fengSecretResult = (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const entry = _iosSecretPending.get(String(payload.reqId || ''));
        if (!entry) return;
        _iosSecretPending.delete(String(payload.reqId || ''));
        clearTimeout(entry.timer);
        entry.resolve(payload);
      };
      function callIosSecretBridge(action, key, value = '') {
        if (!hasIosSecretBridge()) return Promise.resolve({ ok: false, value: '' });
        const reqId = String(++_iosSecretSeq);
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            _iosSecretPending.delete(reqId);
            resolve({ ok: false, value: '' });
          }, 3000);
          _iosSecretPending.set(reqId, { resolve, timer });
          try {
            window.webkit.messageHandlers.fengSecret.postMessage({ action, key: String(key || ''), value: String(value || ''), reqId });
          } catch {
            clearTimeout(timer);
            _iosSecretPending.delete(reqId);
            resolve({ ok: false, value: '' });
          }
        });
      }
      async function nativeSecretGet(key) {
        if (!key) return '';
        if (hasAndroidSecretBridge()) {
          try { return String(window.FengAndroidBridge.getSecret(String(key)) || ''); } catch { return ''; }
        }
        if (hasIosSecretBridge()) {
          const res = await callIosSecretBridge('get', key);
          return res && res.ok ? String(res.value || '') : '';
        }
        return '';
      }
      async function nativeSecretSet(key, value) {
        if (!key) return false;
        if (hasAndroidSecretBridge()) {
          try { return Boolean(window.FengAndroidBridge.setSecret(String(key), String(value || ''))); } catch { return false; }
        }
        if (hasIosSecretBridge()) {
          const res = await callIosSecretBridge('set', key, value);
          return Boolean(res && res.ok);
        }
        return false;
      }
      async function nativeSecretDelete(key) {
        if (!key) return false;
        if (hasAndroidSecretBridge()) {
          try { return Boolean(window.FengAndroidBridge.deleteSecret(String(key))); } catch { return false; }
        }
        if (hasIosSecretBridge()) {
          const res = await callIosSecretBridge('delete', key);
          return Boolean(res && res.ok);
        }
        return false;
      }
      function postNativeAudioMessage(payload) {
        if (hasIosAudioBridge()) {
          try { window.webkit.messageHandlers.fengAudio.postMessage(payload); return true; } catch { return false; }
        }
        if (hasAndroidAudioBridge()) {
          try { window.FengAndroidBridge.postAudioMessage(JSON.stringify(payload)); return true; } catch { return false; }
        }
        return false;
      }
      let activeWebAudioEl = rawAudio;
      const nativeAudioState = {
        active: false,
        paused: true,
        ended: false,
        currentTime: 0,
        lastTimeSyncPerf: 0,
        duration: 0,
        playbackRate: 1,
        src: '',
        scheduledNextTrackId: '',
        listeners: {}
      };
      // Smooth 60fps interpolated playback clock so 250ms native timeupdate ticks drive millisecond-accurate word lyrics & Cover Flow FX
      function getPrecisePlaybackTime() {
        if (!nativeAudioState.active) {
          return Number(activeWebAudioEl?.currentTime) || 0;
        }
        const base = Number(nativeAudioState.currentTime) || 0;
        if (nativeAudioState.paused || nativeAudioState.ended || !nativeAudioState.lastTimeSyncPerf) {
          return base;
        }
        const dt = Math.max(0, Math.min(0.45, (performance.now() - nativeAudioState.lastTimeSyncPerf) / 1000));
        const rate = Number(nativeAudioState.playbackRate) || 1;
        const est = base + dt * rate;
        const dur = Number(nativeAudioState.duration) || 0;
        return dur > 0 ? Math.min(dur, est) : est;
      }
      function emitAudioEvent(type) {
        if (type === 'loadedmetadata' && typeof audio.onloadedmetadata === 'function') {
          try { audio.onloadedmetadata(); } catch {}
        }
        const list = nativeAudioState.listeners[type] || [];
        list.forEach((fn) => { try { fn(); } catch {} });
      }
      window.__fengNativeAudioEvent = (type, payload = {}) => {
        if (type === 'audiospec') {
          const tid = payload.trackId || state.currentTrackId;
          if (tid) {
            state.trackSpecs[tid] = { ...(state.trackSpecs[tid] || {}), ...payload };
          }
          return;
        }
        if (!nativeAudioState.active) return;
        if (typeof payload.currentTime === 'number' && Number.isFinite(payload.currentTime)) {
          nativeAudioState.currentTime = payload.currentTime;
          nativeAudioState.lastTimeSyncPerf = performance.now();
        }
        if (typeof payload.duration === 'number' && Number.isFinite(payload.duration) && payload.duration > 0) {
          nativeAudioState.duration = payload.duration;
        }
        if (type === 'play' || type === 'playing') {
          nativeAudioState.paused = false;
          nativeAudioState.ended = false;
          nativeAudioState.lastTimeSyncPerf = performance.now();
          // Do NOT confirm playback / reset failure counter on bare play/playing before real playback progress!
          if (payload.confirmed === true && typeof confirmPendingNativeTrackPlay === 'function') {
            confirmPendingNativeTrackPlay(payload.trackId || state.currentTrackId);
          }
        } else if (type === 'timeupdate') {
          if (!nativeAudioState.paused && Number(payload.currentTime) > 0.25 && typeof confirmPendingNativeTrackPlay === 'function') {
            confirmPendingNativeTrackPlay(payload.trackId || state.currentTrackId);
          }
        } else if (type === 'pause') {
          nativeAudioState.paused = true;
          nativeAudioState.lastTimeSyncPerf = performance.now();
        } else if (type === 'autoAdvanced') {
          const isNowPlaying = payload.isPlaying !== false;
          nativeAudioState.paused = !isNowPlaying;
          nativeAudioState.ended = false;
          nativeAudioState.currentTime = 0;
          nativeAudioState.scheduledNextTrackId = '';
          nativeAudioState.lastTimeSyncPerf = performance.now();
          if (typeof handleNativeAutoAdvanced === 'function') {
            handleNativeAutoAdvanced(payload);
          }
          return;
        } else if (type === 'ended') {
          nativeAudioState.paused = true;
          nativeAudioState.ended = true;
        } else if (type === 'error') {
          nativeAudioState.paused = true;
          const incomingTid = String(payload.trackId || '');
          const isPendingNextErr = Boolean(
            incomingTid &&
            state.currentTrackId &&
            incomingTid !== state.currentTrackId &&
            (incomingTid === nativeAudioState.scheduledNextTrackId || payload.isAutoAdvance === true)
          );
          if (incomingTid && state.currentTrackId && incomingTid !== state.currentTrackId && !isPendingNextErr) {
            return;
          }
          if (isPendingNextErr) {
            nativeAudioState.scheduledNextTrackId = '';
            state.currentTrackId = incomingTid;
          }
          const targetId = isPendingNextErr ? incomingTid : state.currentTrackId;
          const curRaw = state.tracks.find((t) => t.id === targetId);
          handlePlaybackFailure(curRaw, payload.message || '');
        }
        emitAudioEvent(type);
      };

      // Real-time native/web audio energy bus (fed by iOS AVAudioEngine PCM tap, Web Audio analyserNode, or smooth musical pulse fallback)
      const cfEnergyState = {
        nativeRms: 0,
        nativeBass: 0,
        lastNativeTs: 0,
        smoothBeat: 0,
        smoothBass: 0,
        rafId: 0,
        lastPaintTs: 0,
        nativeRequested: false
      };
      window.__fengAudioEnergy = (rms, bass) => {
        const r = Number(rms);
        const b = Number(bass);
        if (Number.isFinite(r)) cfEnergyState.nativeRms = Math.max(0, Math.min(1, r));
        if (Number.isFinite(b)) cfEnergyState.nativeBass = Math.max(0, Math.min(1, b));
        cfEnergyState.lastNativeTs = performance.now();
      };
      function syncNativeEnergyMonitor() {
        const isNpOpen = Boolean(typeof nowPlayingModal !== 'undefined' && nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
        const cfEl = $('lib-coverflow');
        const cfVisible = Boolean(cfEl && !cfEl.classList.contains('hidden') && state.activeView === 'library' && state.libViewMode === 'coverflow' && !isNpOpen);
        const npMotionVisible = Boolean(isNpOpen && state.diy.coverStyle === 'motion' && (typeof currentNpTabName === 'undefined' || currentNpTabName !== 'lyrics'));
        const want = Boolean(hasIosAudioBridge() && nativeAudioState.active && state.isPlaying && !document.hidden && (cfVisible || npMotionVisible));
        if (want !== cfEnergyState.nativeRequested) {
          cfEnergyState.nativeRequested = want;
          postNativeAudioMessage({ action: 'setEnergyMonitor', enabled: want });
        }
      }
      function sampleUnifiedAudioEnergy(ts) {
        const nowPerf = performance.now();
        if (state.isPlaying && cfEnergyState.lastNativeTs && (nowPerf - cfEnergyState.lastNativeTs) < 480) {
          return { beat: cfEnergyState.nativeRms, bass: cfEnergyState.nativeBass, isReal: true };
        }
        if (typeof analyserNode !== 'undefined' && analyserNode && typeof analyserData !== 'undefined' && analyserData && state.isPlaying && !hasNativeAudioBridge()) {
          try {
            analyserNode.getByteFrequencyData(analyserData);
            let bassSum = 0;
            for (let i = 1; i <= 8; i++) bassSum += analyserData[i] || 0;
            let midSum = 0;
            for (let i = 9; i <= 28; i++) midSum += analyserData[i] || 0;
            const bass = Math.min(1, Math.max(0, (bassSum / (8 * 255) - 0.14) * 1.55));
            const beat = Math.min(1, Math.max(0, ((bassSum / 8 + midSum / 20) / (2 * 255) - 0.12) * 1.45));
            return { beat, bass, isReal: true };
          } catch {}
        }
        if (!state.isPlaying) return { beat: 0, bass: 0, isReal: false };
        const t = (ts || nowPerf) * 0.001;
        const w1 = 0.5 + 0.5 * Math.sin(t * 2.35);
        const w2 = 0.5 + 0.5 * Math.sin(t * 4.7 + 0.9);
        const pulse = Math.pow(0.5 + 0.5 * Math.sin(t * 3.14), 2.4);
        return {
          beat: 0.18 + w1 * 0.28 + w2 * 0.12,
          bass: 0.12 + pulse * 0.42 + w2 * 0.08,
          isReal: false
        };
      }
      function stopCoverFlowEnergyLoop() {
        if (cfEnergyState.rafId) {
          cancelAnimationFrame(cfEnergyState.rafId);
          cfEnergyState.rafId = 0;
        }
        cfEnergyState.smoothBeat = 0;
        cfEnergyState.smoothBass = 0;
        cfEnergyState.lastPaintTs = 0;
      }
      function syncCoverFlowEnergyLoop() {
        syncNativeEnergyMonitor();
        const cfEl = $('lib-coverflow');
        const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const isLand = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
        const wStyle = state.diy.cfWheelStyle || 'classic';
        const needsWheelEnergy = !isLand && (wStyle === 'soundwave' || wStyle === 'blackhole' || wStyle === 'stardust');
        const shouldRun = Boolean(
          !reduced &&
          needsWheelEnergy &&
          state.isPlaying &&
          !document.hidden &&
          cfEl &&
          !cfEl.classList.contains('hidden') &&
          state.activeView === 'library' &&
          state.libViewMode === 'coverflow' &&
          !isNowPlayingOpen()
        );
        if (!shouldRun) {
          stopCoverFlowEnergyLoop();
          return;
        }
        if (cfEnergyState.rafId) return;
        const tick = (ts) => {
          const root = $('lib-coverflow');
          const landNow = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
          const ws = state.diy.cfWheelStyle || 'classic';
          if (landNow || (ws !== 'soundwave' && ws !== 'blackhole' && ws !== 'stardust') || !state.isPlaying || document.hidden || !root || root.classList.contains('hidden') || state.activeView !== 'library' || state.libViewMode !== 'coverflow' || isNowPlayingOpen()) {
            stopCoverFlowEnergyLoop();
            syncNativeEnergyMonitor();
            return;
          }
          // Pure JS-memory energy smoothing (~30fps) — NEVER writes CSS vars to #lib-coverflow root (prevents full-subtree style recalc!)
          if (cfEnergyState.lastPaintTs && ts - cfEnergyState.lastPaintTs < 32) {
            cfEnergyState.rafId = requestAnimationFrame(tick);
            return;
          }
          cfEnergyState.lastPaintTs = ts;
          const e = sampleUnifiedAudioEnergy(ts);
          cfEnergyState.smoothBeat += (e.beat - cfEnergyState.smoothBeat) * (e.beat > cfEnergyState.smoothBeat ? 0.34 : 0.14);
          cfEnergyState.smoothBass += (e.bass - cfEnergyState.smoothBass) * (e.bass > cfEnergyState.smoothBass ? 0.40 : 0.15);
          cfEnergyState.rafId = requestAnimationFrame(tick);
        };
        cfEnergyState.rafId = requestAnimationFrame(tick);
      }

      window.__fengSetDockInset = (px) => {
        if (Number.isFinite(px) && px > 0) {
          document.documentElement.style.setProperty('--native-dock-height', `${Math.round(px)}px`);
        }
      };

      function syncLandscapeNotchSide() {
        const isLand = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
        let notchSide = '';
        if (isLand) {
          let angle = null;
          if (typeof window.orientation === 'number') {
            angle = ((window.orientation % 360) + 360) % 360;
          } else if (screen.orientation && typeof screen.orientation.angle === 'number') {
            angle = ((screen.orientation.angle % 360) + 360) % 360;
          }
          if (angle === 90) notchSide = 'left';
          else if (angle === 270) notchSide = 'right';
          else notchSide = 'right';
        }
        document.documentElement.classList.toggle('notch-left', notchSide === 'left');
        document.documentElement.classList.toggle('notch-right', notchSide === 'right');
      }
      syncLandscapeNotchSide();
      window.addEventListener('resize', syncLandscapeNotchSide, { passive: true });
      window.addEventListener('orientationchange', () => {
        syncLandscapeNotchSide();
        setTimeout(syncLandscapeNotchSide, 120);
        setTimeout(syncLandscapeNotchSide, 320);
      }, { passive: true });
      if (screen.orientation && typeof screen.orientation.addEventListener === 'function') {
        try { screen.orientation.addEventListener('change', syncLandscapeNotchSide); } catch {}
      }

      window.__fengSetSystemInsets = (top, bottom, left, right) => {
        if (Number.isFinite(top) && top >= 0) {
          document.documentElement.style.setProperty('--feng-inset-top', `${Math.round(top)}px`);
        }
        if (Number.isFinite(bottom) && bottom >= 0) {
          document.documentElement.style.setProperty('--feng-inset-bottom', `${Math.round(bottom)}px`);
        }
        if (Number.isFinite(left) && left >= 0) {
          document.documentElement.style.setProperty('--feng-inset-left', `${Math.round(left)}px`);
        }
        if (Number.isFinite(right) && right >= 0) {
          document.documentElement.style.setProperty('--feng-inset-right', `${Math.round(right)}px`);
        }
        syncLandscapeNotchSide();
      };

      let androidUnifiedScanTimer = null;
      function setAndroidScanBusy(busy) {
        state.androidScanning = Boolean(busy);
        const btn = $('btn-scan-music-android');
        if (btn) {
          btn.disabled = state.androidScanning;
          const span = btn.querySelector('.scan-btn-label') || btn.querySelector('span');
          if (span) span.textContent = state.androidScanning ? '正在扫描...' : '扫描音乐';
        }
        if (androidUnifiedScanTimer) {
          clearTimeout(androidUnifiedScanTimer);
          androidUnifiedScanTimer = null;
        }
        if (state.androidScanning) {
          androidUnifiedScanTimer = setTimeout(() => setAndroidScanBusy(false), 15000);
        }
      }

      function triggerAndroidUnifiedScan() {
        if (!hasAndroidFolderBridge()) return;
        if (state.androidScanning) return;
        setAndroidScanBusy(true);
        postFolderMessage({ action: 'scanMediaStore' });
        postFolderMessage({ action: 'rescanBookmarks', silent: true });
      }

      window.__fengFolderPickerStatus = (msg) => {
        setAndroidScanBusy(false);
        if (msg) showToast(String(msg));
      };

      const audio = {
        onloadedmetadata: null,
        get paused() { return nativeAudioState.active ? nativeAudioState.paused : activeWebAudioEl.paused; },
        get ended() { return nativeAudioState.active ? nativeAudioState.ended : activeWebAudioEl.ended; },
        get currentTime() { return nativeAudioState.active ? nativeAudioState.currentTime : activeWebAudioEl.currentTime; },
        set currentTime(val) {
          const t = Math.max(0, Number(val) || 0);
          if (nativeAudioState.active) {
            nativeAudioState.currentTime = t;
            nativeAudioState.lastTimeSyncPerf = performance.now();
            postNativeAudioMessage({ action: 'seek', time: t });
          } else {
            activeWebAudioEl.currentTime = t;
          }
        },
        get duration() { return nativeAudioState.active ? nativeAudioState.duration : activeWebAudioEl.duration; },
        get playbackRate() { return nativeAudioState.active ? nativeAudioState.playbackRate : activeWebAudioEl.playbackRate; },
        set playbackRate(val) {
          const r = Number(val) || 1;
          nativeAudioState.playbackRate = r;
          if (nativeAudioState.active) {
            postNativeAudioMessage({ action: 'rate', rate: r });
          } else {
            activeWebAudioEl.playbackRate = r;
          }
        },
        get src() { return nativeAudioState.active ? nativeAudioState.src : activeWebAudioEl.src; },
        set src(val) {
          if (nativeAudioState.active) {
            postNativeAudioMessage({ action: 'stop' });
            _lastNativeAnimArtSig = '';
          }
          nativeAudioState.active = false;
          nativeAudioState.src = val || '';
          // Route cross-origin http(s) streams to streamAudio (unattached to AudioContext) to prevent Web Audio CORS silence!
          const isCrossOriginStream = Boolean(
            val && /^https?:\/\//i.test(val) && !val.startsWith(location.origin) && streamAudio
          );
          const nextEl = isCrossOriginStream ? streamAudio : rawAudio;
          const otherEl = nextEl === rawAudio ? streamAudio : rawAudio;
          if (otherEl) {
            try { otherEl.pause(); otherEl.removeAttribute('src'); otherEl.load(); } catch {}
          }
          activeWebAudioEl = nextEl;
          activeWebAudioEl.src = val;
        },
        removeAttribute(name) {
          if (name === 'src') {
            if (nativeAudioState.active) {
              postNativeAudioMessage({ action: 'stop' });
              _lastNativeAnimArtSig = '';
              nativeAudioState.active = false;
              nativeAudioState.paused = true;
              nativeAudioState.currentTime = 0;
              nativeAudioState.lastTimeSyncPerf = 0;
              nativeAudioState.duration = 0;
            }
            rawAudio.removeAttribute('src');
            if (streamAudio) streamAudio.removeAttribute('src');
          }
        },
        loadNative(url, meta, autoPlay, resumeTime) {
          try { rawAudio.pause(); rawAudio.removeAttribute('src'); } catch {}
          if (streamAudio) { try { streamAudio.pause(); streamAudio.removeAttribute('src'); } catch {} }
          nativeAudioState.active = true;
          nativeAudioState.src = url;
          nativeAudioState.paused = !autoPlay;
          nativeAudioState.ended = false;
          nativeAudioState.currentTime = resumeTime || 0;
          nativeAudioState.lastTimeSyncPerf = performance.now();
          nativeAudioState.duration = 0;
          const qBadge = typeof getTrackQualityBadge === 'function' ? getTrackQualityBadge(meta) : 'LOSSLESS';
          postNativeAudioMessage({
            action: 'load',
            trackId: meta.id || state.currentTrackId || '',
            url,
            title: meta.title || 'FENG MUSIC',
            artist: meta.artist || '',
            album: meta.album || '',
            cover: meta.cover || '',
            qualityBadge: qBadge,
            autoPlay: Boolean(autoPlay),
            resumeTime: Number(resumeTime) || 0,
            rate: nativeAudioState.playbackRate || 1,
            eqEnabled: Boolean(state.audioFx?.eqEnabled) && !eqAbBypassActive,
            eqGains: (state.audioFx?.eqGains || [0, 0, 0, 0, 0]).map((g) => Math.max(-12, Math.min(12, Number(g) || 0))),
            reverbPreset: String(state.audioFx?.reverbPreset || 'off'),
            fadeEnabled: Boolean(state.audioFx?.fadeEnabled),
            fadeSecs: Number(state.audioFx?.fadeSecs) || 0,
            gaplessEnabled: state.audioFx?.gaplessEnabled !== false,
            loudnessGain: state.audioFx?.loudnessEnabled && Number.isFinite(audioFxRuntime?.loudnessGain) ? audioFxRuntime.loudnessGain : 1,
            lyrics: (state.parsedLyrics || []).map((item) => ({ t: Number(item.time) || 0, text: String(item.text || '') })),
            lyricOffset: Number(state.lyricOffsets[state.currentTrackId] || 0),
            pipLyricsEnabled: Boolean(state.diy?.pipLyrics),
            islandLyricsEnabled: state.diy?.islandLyrics !== false
          });
        },
        async play() {
          if (nativeAudioState.active) {
            nativeAudioState.paused = false;
            nativeAudioState.ended = false;
            postNativeAudioMessage({ action: 'play' });
            emitAudioEvent('play');
            return;
          }
          return activeWebAudioEl.play();
        },
        pause() {
          if (nativeAudioState.active) {
            nativeAudioState.paused = true;
            postNativeAudioMessage({ action: 'pause' });
            emitAudioEvent('pause');
            return;
          }
          activeWebAudioEl.pause();
        },
        addEventListener(type, fn) {
          if (!nativeAudioState.listeners[type]) nativeAudioState.listeners[type] = [];
          nativeAudioState.listeners[type].push(fn);
          rawAudio.addEventListener(type, (e) => { if (!nativeAudioState.active && activeWebAudioEl === rawAudio) fn(e); });
          if (streamAudio) {
            streamAudio.addEventListener(type, (e) => { if (!nativeAudioState.active && activeWebAudioEl === streamAudio) fn(e); });
          }
        }
      };
      rawAudio.onloadedmetadata = () => {
        if (!nativeAudioState.active && activeWebAudioEl === rawAudio && typeof audio.onloadedmetadata === 'function') {
          audio.onloadedmetadata();
        }
      };
      if (streamAudio) {
        streamAudio.onloadedmetadata = () => {
          if (!nativeAudioState.active && activeWebAudioEl === streamAudio && typeof audio.onloadedmetadata === 'function') {
            audio.onloadedmetadata();
          }
        };
      }
      const modalBackdrop = $('modal-backdrop');
      const nowPlayingModal = $('now-playing-modal');

      // Application State (Zero Demo Songs on Startup)
      const state = {
        tracks: [],
        queue: [],
        queueContext: { type: 'library', id: '', label: '全部曲库' },
        currentTrackId: null,
        isPlaying: false,
        playMode: 'loop', // 'loop' | 'one' | 'shuffle'
        shuffleBag: [],
        shuffleBagPlayed: [],
        shuffleBagSignature: '',
        fortuneScopePlaylistId: null,
        consecutivePlayFailures: 0,
        audioFx: {
          fadeEnabled: false,
          fadeSecs: 2,
          eqEnabled: false,
          eqPreset: 'flat',
          eqGains: [0, 0, 0, 0, 0],
          reverbPreset: 'off',
          loudnessEnabled: true,
          gaplessEnabled: true
        },
        trackLoudness: {},
        trackSpecs: {},
        sortMode: 'default', // 'default' | 'title' | 'artist' | 'album' | 'custom'
        libViewMode: 'list', // 'list' | 'canvas' | 'coverflow'
        cfTab: 'songs', // 'songs' | 'albums' | 'artists' | 'playlists'
        cfPlaylistId: null,
        albumSortMode: 'az', // 'az' | 'za' | 'count' | 'custom'
        artistSortMode: 'az', // 'az' | 'za' | 'count' | 'custom'
        customTrackOrder: [],
        customAlbumOrder: [],
        customArtistOrder: [],
        favoriteAlbums: [],
        favoriteArtists: [],
        favoriteTrackIds: [],
        libCustomEditing: false,
        plCustomEditing: false,
        sortSheetContext: 'library',
        statsTab: 'overview', // 'overview' | 'weekly' | 'monthly'
        activeView: 'library',
        libTab: 'songs',
        libraryMode: 'local',
        musicSource: 'local',
        multiSelectMode: false,
        selectedTrackIds: new Set(),
        selectedGroupKeys: new Set(),
        searchLastQuery: '',
        searchExpandedArtists: false,
        searchExpandedAlbums: false,
        plMultiSelectMode: false,
        plSelectedTrackIds: new Set(),
        dockCollapsed: false,
        previousView: 'library',
        activePlaylistId: null,
        activeGroup: null,
        playlists: [],
        stats: { totalSeconds: 0, totalPlays: 0, trackPlays: {}, recentPlays: [], playHistory: [], dailySeconds: {} },
        lyricOffsets: {},
        customMeta: {},
        customLyrics: {},
        lyricNotes: {},
        pendingBackupManifest: {},
        playbackRate: 1,
        isSeeking: false,
        diy: {
          homeBgUrl: '',
          homeBgLandscapeUrl: '',
          homeDim: 45,
          homeBlur: 0,
          playerBgMode: 'aurora', // 'aurora' | 'custom' | 'oled'
          playerBgUrl: '',
          playerBgLandscapeUrl: '',
          landscapeStageLyrics: true,
          accentMode: 'glass', // 'glass' (default preferred) | 'cover' | 'ice'
          dynamicAccent: false,
          buttonHaptics: true,
          orientationMode: 'auto', // 'auto' | 'portrait' | 'landscape'
          playerDim: 45,
          playerBlur: 8,
          coverStyle: 'rounded', // 'rounded' | 'motion' | 'vinyl' | 'disc'
          autoAppleMotion: true,
          spotifyCanvasApiUrl: '',
          waveStyle: 'bars', // 'bars' | 'wave' | 'pulse'
          playerEffect: 'off', // 'sparks' | 'snow' | 'fireflies' | 'petals' | 'off'
          lyricStyle: 'focus', // 'focus' | 'karaoke' | 'neon' | 'bounce'
          lyricTransMode: 'trans', // 'trans' | 'roma' | 'off'
          lyricStagger: true,
          lyric3d: true,
          islandLyrics: true,
          pipLyrics: false,
          androidOverlayLyrics: false,
          collapseDuplicates: false,
          lyricFontSize: 21,
          glassAlpha: 11,
          songCardAlpha: 11,
          playlistLayout: 'grid',
          playlistCardSize: 'md',
          playlistCardShape: 'rounded',
          cfWheelStyle: 'classic', // 'classic' | 'soundwave' | 'blackhole' | 'stardust' | 'custom'
          cfWheelCustomTint: true,
          cfWheelScrollBoost: false,
          cfRibbonPixelShimmer: true,
          cfLyricFx: 'none', // 'none' | 'falling_star' | 'sakura' | 'frost' | 'ember' | 'ink' | 'prism' | 'butterfly'
          cfLandscapeCoverStyle: 'coverflow', // 'coverflow' | 'ribbon'
          cfLiveMotionCover: true,
          libLogoStyle: 'classic', // 'classic' | 'glass-serif' | 'pixel-gothic'
          scanSubdir: ''
        },
        parsedLyrics: [],
        activeLyricIdx: -1,
        lyricsUserScrolling: false,
        lyricsScrollTimer: null,
        sleepTimerEnd: null,
        sleepStopAfterTrack: false,
        sleepIntervalId: null,
        actionTargetTrackId: null,
        deleteConfirmTrackId: null,
        deleteConfirmTimer: null,
        playlistModalMode: 'create',
        playlistModalPendingTrackId: null,
        playlistModalPendingTrackIds: null,
        posterTheme: 'aurora',
        fortuneTrackId: null,
        fortuneWnId: 'rain',
        pendingRelinkTrackId: null
      };
      const sessionFileMap = new Map();

      function toStorableTrackRecord(trk) {
        const copy = { ...trk };
        delete copy.blob;
        delete copy.objectUrl;
        delete copy._coverDataUrl;
        if (copy._rawCover && typeof copy.cover === 'string' && copy.cover.startsWith('data:')) {
          copy.cover = copy._rawCover;
        }
        return copy;
      }

      // =========================================================================
      // INDEXEDDB PERSISTENCE (Cached Singleton Connection)
      // =========================================================================
      const DB_NAME = 'FENG_MUSIC_DB';
      const DB_VERSION = 3;
      let _cachedDbPromise = null;

      function openDB() {
        if (_cachedDbPromise) return _cachedDbPromise;
        _cachedDbPromise = new Promise((resolve) => {
          try {
            if (typeof indexedDB === 'undefined') {
              _cachedDbPromise = null;
              return resolve(null);
            }
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
              const db = e.target.result;
              if (!db.objectStoreNames.contains('tracks')) {
                db.createObjectStore('tracks', { keyPath: 'id' });
              }
              if (!db.objectStoreNames.contains('kv')) {
                db.createObjectStore('kv', { keyPath: 'key' });
              }
              if (!db.objectStoreNames.contains('metaCache')) {
                db.createObjectStore('metaCache', { keyPath: 'key' });
              }
            };
            req.onsuccess = (e) => {
              const db = e.target.result;
              db.onversionchange = () => {
                try { db.close(); } catch {}
                _cachedDbPromise = null;
              };
              db.onclose = () => { _cachedDbPromise = null; };
              resolve(db);
            };
            req.onerror = () => { _cachedDbPromise = null; resolve(null); };
            req.onblocked = () => { _cachedDbPromise = null; resolve(null); };
          } catch {
            _cachedDbPromise = null;
            resolve(null);
          }
        });
        return _cachedDbPromise;
      }

      async function dbGetAll(storeName) {
        const db = await openDB();
        if (!db) return [];
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        });
      }

      async function dbGet(storeName, key) {
        const db = await openDB();
        if (!db) return null;
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).get(key);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
          } catch {
            resolve(null);
          }
        });
      }

      async function dbPut(storeName, value) {
        const db = await openDB();
        if (!db) return false;
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).put(value);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          } catch {
            resolve(false);
          }
        });
      }

      async function dbPutBatch(storeName, records) {
        const list = Array.isArray(records) ? records.filter(Boolean) : [];
        if (!list.length) return true;
        const db = await openDB();
        if (!db) return false;
        return new Promise((resolve) => {
          let settled = false;
          const finish = (ok) => {
            if (settled) return;
            settled = true;
            resolve(ok);
          };
          try {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            tx.oncomplete = () => finish(true);
            tx.onerror = () => finish(false);
            tx.onabort = () => finish(false);
            for (const rec of list) store.put(rec);
          } catch {
            finish(false);
          }
        });
      }

      async function dbDelete(storeName, key) {
        const db = await openDB();
        if (!db) return false;
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).delete(key);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          } catch {
            resolve(false);
          }
        });
      }

      async function dbDeleteMany(storeName, keys) {
        if (!keys || !keys.length) return true;
        const db = await openDB();
        if (!db) return false;
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            for (const k of keys) store.delete(k);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          } catch {
            resolve(false);
          }
        });
      }

      let _saveAppStateTimer = null;
      let _saveAppStateResolvers = [];

      function buildAppStatePayload() {
        const queueSlice = (state.queue || []).slice(0, 2000);
        const payload = {
          key: 'appState',
          playlists: state.playlists,
          stats: state.stats,
          lyricOffsets: state.lyricOffsets,
          customMeta: state.customMeta,
          customLyrics: state.customLyrics,
          lyricNotes: state.lyricNotes || {},
          pendingBackupManifest: state.pendingBackupManifest && typeof state.pendingBackupManifest === 'object' ? state.pendingBackupManifest : {},
          playMode: state.playMode,
          queue: queueSlice,
          queueContext: state.queueContext || { type: 'library', id: '', label: '全部曲库' },
          shuffleBag: (state.shuffleBag || []).slice(0, 2000),
          shuffleBagPlayed: (state.shuffleBagPlayed || []).slice(-Math.max(300, queueSlice.length)),
          audioFx: state.audioFx,
          trackLoudness: state.trackLoudness,
          sortMode: state.sortMode,
          libViewMode: state.libViewMode,
          albumSortMode: state.albumSortMode,
          artistSortMode: state.artistSortMode,
          customTrackOrder: state.customTrackOrder,
          customAlbumOrder: state.customAlbumOrder,
          customArtistOrder: state.customArtistOrder,
          favoriteAlbums: state.favoriteAlbums,
          favoriteArtists: state.favoriteArtists,
          favoriteTrackIds: Array.isArray(state.favoriteTrackIds) ? state.favoriteTrackIds : [],
          lastTrackId: state.currentTrackId,
          lastTime: audio.currentTime || 0,
          diy: {
            homeDim: state.diy.homeDim,
            homeBlur: state.diy.homeBlur,
            playerBgMode: state.diy.playerBgMode,
            playerDim: state.diy.playerDim,
            playerBlur: state.diy.playerBlur,
            coverStyle: state.diy.coverStyle,
            autoAppleMotion: state.diy.autoAppleMotion !== false,
            spotifyCanvasApiUrl: String(state.diy.spotifyCanvasApiUrl || '').trim(),
              waveStyle: state.diy.waveStyle,
            playerEffect: state.diy.playerEffect,
            lyricStyle: state.diy.lyricStyle,
            lyricTransMode: state.diy.lyricTransMode || 'trans',
            lyricStagger: Boolean(state.diy.lyricStagger),
            lyric3d: Boolean(state.diy.lyric3d),
            islandLyrics: state.diy.islandLyrics !== false,
            pipLyrics: Boolean(state.diy.pipLyrics),
            androidOverlayLyrics: Boolean(state.diy.androidOverlayLyrics),
            collapseDuplicates: Boolean(state.diy.collapseDuplicates),
            landscapeStageLyrics: state.diy.landscapeStageLyrics !== false,
            accentMode: (state.diy.accentMode === 'glass' || state.diy.accentMode === 'cover' || state.diy.accentMode === 'ice')
              ? state.diy.accentMode
              : (typeof state.diy.dynamicAccent === 'boolean' ? (state.diy.dynamicAccent ? 'cover' : 'ice') : 'glass'),
            buttonHaptics: state.diy.buttonHaptics !== false,
            dynamicAccent: state.diy.accentMode === 'cover' || (!state.diy.accentMode && state.diy.dynamicAccent === true),
            orientationMode: state.diy.orientationMode || 'auto',
            lyricFontSize: state.diy.lyricFontSize,
            glassAlpha: state.diy.glassAlpha,
            songCardAlpha: state.diy.songCardAlpha,
            playlistLayout: state.diy.playlistLayout,
            playlistCardSize: state.diy.playlistCardSize,
            playlistCardShape: state.diy.playlistCardShape,
            cfWheelStyle: state.diy.cfWheelStyle || 'classic',
            cfWheelCustomTint: state.diy.cfWheelCustomTint !== false,
            cfWheelScrollBoost: Boolean(state.diy.cfWheelScrollBoost),
            cfRibbonPixelShimmer: state.diy.cfRibbonPixelShimmer !== false,
            cfLyricFx: state.diy.cfLyricFx || 'none',
            cfLandscapeCoverStyle: state.diy.cfLandscapeCoverStyle || 'coverflow',
            cfLiveMotionCover: state.diy.cfLiveMotionCover !== false,
            libLogoStyle: state.diy.libLogoStyle || 'classic',
            scanSubdir: state.diy.scanSubdir || ''
          }
        };
        if (hasOnlineSources() && typeof OnlineBridge.augmentAppStatePayload === 'function') {
          OnlineBridge.augmentAppStatePayload(payload, queueSlice);
        }
        return payload;
      }

      async function flushSaveAppState() {
        if (_saveAppStateTimer) {
          clearTimeout(_saveAppStateTimer);
          _saveAppStateTimer = null;
        }
        const resolvers = _saveAppStateResolvers.splice(0, _saveAppStateResolvers.length);
        let ok = false;
        try {
          ok = Boolean(await dbPut('kv', buildAppStatePayload()));
        } catch {
          ok = false;
        }
        for (const r of resolvers) { try { r(ok); } catch {} }
        return ok;
      }

      function saveAppState(immediate = false) {
        if (immediate) return flushSaveAppState();
        return new Promise((resolve) => {
          _saveAppStateResolvers.push(resolve);
          if (_saveAppStateTimer) clearTimeout(_saveAppStateTimer);
          _saveAppStateTimer = setTimeout(() => { flushSaveAppState(); }, 650);
        });
      }

      window.addEventListener('pagehide', () => { if (_saveAppStateTimer) flushSaveAppState(); });
      document.addEventListener('visibilitychange', () => { if (document.hidden && _saveAppStateTimer) flushSaveAppState(); });

      // =========================================================================
      // UTILITY HELPERS & DEFAULT COVER GENERATOR
      // =========================================================================
      function showToast(msg) {
        const banner = $('toast-banner');
        if (!banner) return;
        banner.textContent = msg;
        banner.classList.remove('opacity-0', '-translate-y-2');
        banner.classList.add('opacity-100', 'translate-y-0');
        clearTimeout(showToast._tid);
        showToast._tid = setTimeout(() => {
          banner.classList.remove('opacity-100', 'translate-y-0');
          banner.classList.add('opacity-0', '-translate-y-2');
        }, 2300);
      }

      function escapeHtml(str) {
        return String(str ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }

      function formatTime(sec) {
        if (!Number.isFinite(sec) || sec < 0) return '00:00';
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      }

      const DEFAULT_APP_COVER = '/icon-512.png';
      const FENG_PIXEL_GOTHIC_LOGO_URI = 'data:image/png;base64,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';

      const DEFAULT_AURORA_COLORS = ['rgb(56, 189, 248)', 'rgb(99, 102, 241)', 'rgb(30, 41, 59)'];
      const cachedAuroraColors = {
        c1: DEFAULT_AURORA_COLORS[0],
        c2: DEFAULT_AURORA_COLORS[1],
        c3: DEFAULT_AURORA_COLORS[2]
      };
      let auroraExtractToken = 0;

      function parseRgbTriplet(colorStr, fallback = [56, 189, 248]) {
        const m = String(colorStr || '').match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
        if (!m) return fallback;
        return [
          Math.max(0, Math.min(255, parseInt(m[1], 10))),
          Math.max(0, Math.min(255, parseInt(m[2], 10))),
          Math.max(0, Math.min(255, parseInt(m[3], 10)))
        ];
      }

      function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h = 0, s = 0;
        const l = (max + min) / 2;
        if (max !== min) {
          const d = max - min;
          s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            default: h = (r - g) / d + 4; break;
          }
          h /= 6;
        }
        return [h, s, l];
      }

      function hslToRgb(h, s, l) {
        if (s <= 0) {
          const v = Math.round(l * 255);
          return [v, v, v];
        }
        const hue2rgb = (p, q, t) => {
          if (t < 0) t += 1;
          if (t > 1) t -= 1;
          if (t < 1 / 6) return p + (q - p) * 6 * t;
          if (t < 1 / 2) return q;
          if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
          return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        return [
          Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
          Math.round(hue2rgb(p, q, h) * 255),
          Math.round(hue2rgb(p, q, h - 1 / 3) * 255)
        ];
      }

      function getGlobalAccentMode(diy = (typeof state !== 'undefined' ? state.diy : null)) {
        const m = diy && diy.accentMode;
        if (m === 'glass' || m === 'cover' || m === 'ice') return m;
        if (diy && typeof diy.dynamicAccent === 'boolean') return diy.dynamicAccent ? 'cover' : 'ice';
        return 'glass';
      }

      function setAuroraPaletteColors(c1, c2, c3) {
        cachedAuroraColors.c1 = c1 || DEFAULT_AURORA_COLORS[0];
        cachedAuroraColors.c2 = c2 || DEFAULT_AURORA_COLORS[1];
        cachedAuroraColors.c3 = c3 || DEFAULT_AURORA_COLORS[2];
        const [r1, g1, b1] = parseRgbTriplet(cachedAuroraColors.c1, [56, 189, 248]);
        const [r2, g2, b2] = parseRgbTriplet(cachedAuroraColors.c2, [99, 102, 241]);
        const [h1, s1, l1] = rgbToHsl(r1, g1, b1);
        const [h2, s2, l2] = rgbToHsl(r2, g2, b2);
        const isChromatic1 = s1 > 0.06;
        const isChromatic2 = s2 > 0.06;

        // Cover-adaptive jewel Liquid Glass tokens (guaranteed contrast on both light & dark covers)
        const bg1Rgb = hslToRgb(
          h1,
          isChromatic1 ? Math.min(0.76, Math.max(s1 * 1.12, 0.28)) : 0.05,
          Math.max(0.24, Math.min(0.42, l1 * 0.62 + 0.08))
        );
        const bg2Rgb = hslToRgb(
          h2,
          isChromatic2 ? Math.min(0.72, Math.max(s2 * 1.08, 0.22)) : 0.05,
          Math.max(0.13, Math.min(0.27, l2 * 0.44 + 0.04))
        );
        const glowRgb = hslToRgb(
          h1,
          isChromatic1 ? Math.min(0.90, Math.max(s1 * 1.18, 0.36)) : 0.08,
          Math.max(0.68, Math.min(0.84, l1 * 0.40 + 0.56))
        );
        const priRgb = hslToRgb(
          h1,
          isChromatic1 ? Math.min(0.86, Math.max(s1 * 1.22, 0.40)) : 0.08,
          Math.max(0.36, Math.min(0.54, l1 * 0.55 + 0.18))
        );
        const inkRgb = hslToRgb(h1, isChromatic1 ? Math.min(0.45, s1 * 0.55) : 0.04, 0.96);

        const accentMode = getGlobalAccentMode();
        const rootEl = document.documentElement;
        rootEl.classList.toggle('fg-accent-mode-glass', accentMode === 'glass');
        rootEl.classList.toggle('fg-accent-mode-cover', accentMode === 'cover');
        rootEl.classList.toggle('fg-accent-mode-ice', accentMode === 'ice');

        const isGlass = accentMode === 'glass';
        const isCover = accentMode === 'cover';
        const gBg1 = isCover ? bg1Rgb : isGlass ? [148, 163, 184] : [38, 118, 168];
        const gBg2 = isCover ? bg2Rgb : isGlass ? [26, 32, 44] : [28, 40, 82];
        const gGlow = isCover ? glowRgb : isGlass ? [236, 243, 255] : [147, 217, 252];
        const gPri = isCover ? priRgb : isGlass ? [204, 216, 232] : [56, 168, 224];
        const gInk = isCover ? inkRgb : isGlass ? [255, 255, 255] : [240, 249, 255];

        const rootStyle = rootEl.style;
        rootStyle.setProperty('--aurora-1', cachedAuroraColors.c1);
        rootStyle.setProperty('--aurora-2', cachedAuroraColors.c2);
        rootStyle.setProperty('--aurora-3', cachedAuroraColors.c3);
        rootStyle.setProperty('--np-top-bg1-rgb', gBg1.join(', '));
        rootStyle.setProperty('--np-top-bg2-rgb', gBg2.join(', '));
        rootStyle.setProperty('--np-top-glow-rgb', gGlow.join(', '));
        rootStyle.setProperty('--np-top-pri-rgb', gPri.join(', '));
        rootStyle.setProperty('--np-top-ink', `rgb(${gInk.join(', ')})`);

        cachedAuroraColors.accentGlowRgb = gGlow;
        cachedAuroraColors.accentPriRgb = gPri;
        rootStyle.setProperty('--fg-accent-bg1-rgb', gBg1.join(', '));
        rootStyle.setProperty('--fg-accent-bg2-rgb', gBg2.join(', '));
        rootStyle.setProperty('--fg-accent-glow-rgb', gGlow.join(', '));
        rootStyle.setProperty('--fg-accent-pri-rgb', gPri.join(', '));
        rootStyle.setProperty('--fg-accent-ink', `rgb(${gInk.join(', ')})`);
        rootStyle.setProperty('--fg-accent-solid', `rgb(${gGlow.join(', ')})`);
        rootStyle.setProperty('--fg-accent-soft', `rgba(${gGlow.join(', ')}, ${isGlass ? '0.16' : '0.22'})`);
      }

      function syncGlobalAccentTokensFromCache() {
        setAuroraPaletteColors(cachedAuroraColors.c1, cachedAuroraColors.c2, cachedAuroraColors.c3);
      }

      function resetAuroraColorsToDefault() {
        setAuroraPaletteColors(DEFAULT_AURORA_COLORS[0], DEFAULT_AURORA_COLORS[1], DEFAULT_AURORA_COLORS[2]);
      }

      function syncAmbientCoverGlow(coverUrl) {
        if (typeof motionPosterState === 'undefined' || !motionPosterState.hasCustomVideo) {
          if (typeof setMotionPosterImages === 'function') {
            setMotionPosterImages(coverUrl || DEFAULT_APP_COVER);
          } else {
            const motionImg = $('np-motion-img');
            if (motionImg) motionImg.src = coverUrl || DEFAULT_APP_COVER;
          }
        }
        const el = $('np-cover-ambient-glow');
        if (!el) return;
        const isDefault = !coverUrl || coverUrl === DEFAULT_APP_COVER;
        if (isDefault) {
          el.style.opacity = '0';
          el.removeAttribute('src');
          return;
        }
        el.style.opacity = '0';
        el.onload = () => {
          el.style.opacity = '';
        };
        el.onerror = () => {
          el.style.opacity = '0';
        };
        if (el.getAttribute('src') === coverUrl && el.complete && el.naturalWidth > 0) {
          el.style.opacity = '';
        } else {
          el.src = coverUrl;
        }
      }

      function updateAuroraColorsFromCover(coverUrl) {
        const myToken = ++auroraExtractToken;
        if (!coverUrl || coverUrl === DEFAULT_APP_COVER) {
          resetAuroraColorsToDefault();
          return;
        }
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (myToken !== auroraExtractToken) return;
          try {
            const c = document.createElement('canvas');
            c.width = 24;
            c.height = 24;
            const ctx = c.getContext('2d');
            ctx.drawImage(img, 0, 0, 24, 24);
            const data = ctx.getImageData(0, 0, 24, 24).data;
            const samples = [];
            let sumR = 0, sumG = 0, sumB = 0, sumN = 0;
            for (let i = 0; i < data.length; i += 16) {
              const r = data[i], g = data[i + 1], b = data[i + 2];
              sumR += r; sumG += g; sumB += b; sumN++;
              const max = Math.max(r, g, b), min = Math.min(r, g, b);
              const sat = max === 0 ? 0 : (max - min) / max;
              const lum = (r + g + b) / 3;
              if (lum > 35 && lum < 230) {
                samples.push({ r, g, b, score: sat * 2 + (1 - Math.abs(lum - 135) / 135) });
              }
            }
            samples.sort((a, b) => b.score - a.score);
            if (samples.length >= 3) {
              const pick = (s) => `rgb(${Math.min(255, Math.round(s.r * 1.12))}, ${Math.min(255, Math.round(s.g * 1.12))}, ${Math.min(255, Math.round(s.b * 1.12))})`;
              setAuroraPaletteColors(
                pick(samples[0]),
                pick(samples[Math.floor(samples.length / 3)]),
                pick(samples[Math.floor((samples.length * 2) / 3)])
              );
            } else if (sumN > 0) {
              const ar = Math.round(sumR / sumN), ag = Math.round(sumG / sumN), ab = Math.round(sumB / sumN);
              const avg = `rgb(${ar}, ${ag}, ${ab})`;
              const deep = `rgb(${Math.max(18, Math.round(ar * 0.45))}, ${Math.max(18, Math.round(ag * 0.45))}, ${Math.max(18, Math.round(ab * 0.45))})`;
              setAuroraPaletteColors(avg, deep, deep);
            } else {
              resetAuroraColorsToDefault();
            }
          } catch {
            resetAuroraColorsToDefault();
          }
        };
        img.onerror = () => {
          if (myToken === auroraExtractToken) resetAuroraColorsToDefault();
        };
        img.src = coverUrl;
      }

