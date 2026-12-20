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
          dynamicAccent: true,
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
            dynamicAccent: state.diy.dynamicAccent !== false,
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

        const rootStyle = document.documentElement.style;
        rootStyle.setProperty('--aurora-1', cachedAuroraColors.c1);
        rootStyle.setProperty('--aurora-2', cachedAuroraColors.c2);
        rootStyle.setProperty('--aurora-3', cachedAuroraColors.c3);
        rootStyle.setProperty('--np-top-bg1-rgb', bg1Rgb.join(', '));
        rootStyle.setProperty('--np-top-bg2-rgb', bg2Rgb.join(', '));
        rootStyle.setProperty('--np-top-glow-rgb', glowRgb.join(', '));
        rootStyle.setProperty('--np-top-pri-rgb', priRgb.join(', '));
        rootStyle.setProperty('--np-top-ink', `rgb(${inkRgb.join(', ')})`);

        const useDynamicGlobal = typeof state === 'undefined' || !state.diy || state.diy.dynamicAccent !== false;
        const gBg1 = useDynamicGlobal ? bg1Rgb : [38, 118, 168];
        const gBg2 = useDynamicGlobal ? bg2Rgb : [28, 40, 82];
        const gGlow = useDynamicGlobal ? glowRgb : [147, 217, 252];
        const gPri = useDynamicGlobal ? priRgb : [56, 168, 224];
        const gInk = useDynamicGlobal ? inkRgb : [240, 249, 255];
        cachedAuroraColors.accentGlowRgb = gGlow;
        cachedAuroraColors.accentPriRgb = gPri;
        rootStyle.setProperty('--fg-accent-bg1-rgb', gBg1.join(', '));
        rootStyle.setProperty('--fg-accent-bg2-rgb', gBg2.join(', '));
        rootStyle.setProperty('--fg-accent-glow-rgb', gGlow.join(', '));
        rootStyle.setProperty('--fg-accent-pri-rgb', gPri.join(', '));
        rootStyle.setProperty('--fg-accent-ink', `rgb(${gInk.join(', ')})`);
        rootStyle.setProperty('--fg-accent-solid', `rgb(${gGlow.join(', ')})`);
        rootStyle.setProperty('--fg-accent-soft', `rgba(${gGlow.join(', ')}, 0.22)`);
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

