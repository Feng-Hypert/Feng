      // Safe DOM Helpers
      const $ = (id) => document.getElementById(id);
      const on = (target, eventOrHandler, maybeHandler, options) => {
        const el = typeof target === 'string' ? $(target) : target;
        if (!el) return;
        if (typeof eventOrHandler === 'function') {
          el.addEventListener('click', eventOrHandler, maybeHandler);
        } else if (typeof maybeHandler === 'function') {
          el.addEventListener(eventOrHandler, maybeHandler, options);
        }
      };

      // Native controls respect the system touch-feedback setting. Durations are for web fallback.
      let lastHapticAt = -Infinity;
      let suppressClickHapticUntil = 0;
      function suppressNextClickHaptic(ms = 420) {
        suppressClickHapticUntil = Math.max(suppressClickHapticUntil, performance.now() + ms);
      }
      function triggerHaptic(kindOrMs = 8) {
        const now = performance.now();
        if (document.hidden || state.diy.buttonHaptics === false) return;
        let kind = 'tap';
        let vibrateMs = 8;
        if (typeof kindOrMs === 'string') {
          const k = kindOrMs.trim().toLowerCase();
          if (k === 'selection' || k === 'tick') { kind = 'selection'; vibrateMs = 4; }
          else if (k === 'light' || k === 'tap') { kind = 'light'; vibrateMs = 8; }
          else if (k === 'medium' || k === 'impact') { kind = 'impact'; vibrateMs = 12; }
          else if (k === 'heavy') { kind = 'heavy'; vibrateMs = 18; }
          else if (k === 'success') { kind = 'success'; vibrateMs = 14; }
          else if (k === 'warning') { kind = 'warning'; vibrateMs = 16; }
        } else {
          const ms = Math.max(1, Number(kindOrMs) || 8);
          vibrateMs = ms;
          kind = ms <= 6 ? 'selection' : ms >= 16 ? 'heavy' : ms >= 12 ? 'impact' : 'tap';
        }
        const minGap = kind === 'selection' ? 28 : 40;
        if (now - lastHapticAt < minGap) return;
        lastHapticAt = now;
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
        try { navigator.vibrate?.(vibrateMs); } catch {}
      }

      // Optional capability bridge — disabled in local-only builds.
      const OnlineBridge = { enabled: false };
      function hasOnlineSources() {
        return OnlineBridge.enabled === true;
      }

      const rawAudio = $('audio-engine');
      const rawAudioB = $('audio-engine-b');
      const streamAudio = $('audio-stream-engine');
      const isLocalWebDeckEl = (el) => Boolean(el && (el === rawAudio || (rawAudioB && el === rawAudioB)));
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

      // Shared network hygiene, transport policy, timeout, abort & bounded retry layer
      function sanitizeSensitiveText(input) {
        let s = String(input == null ? '' : input);
        if (!s) return '';
        s = s.replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[REDACTED]@');
        s = s.replace(/(Authorization\s*[:=]\s*)(?:Basic|Bearer)\s+[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]');
        s = s.replace(/([?&](?:token|t1|vip_token|musickey|qm_keyst|qqmusic_key|music_u|authst|auth|password|pass|passwd|secret|cookie|signature|sig|code|ticket)=)[^&#\s'"]+/gi, '$1[REDACTED]');
        s = s.replace(/\b(MUSIC_U|__csrf|qm_keyst|qqmusic_key|pt2gguin|p_skey|skey|token|t1)=[^;\s'"]+/gi, '$1=[REDACTED]');
        return s;
      }

      function isLanOrLoopbackHost(hostname) {
        let h = String(hostname || '').trim().toLowerCase();
        if (!h) return false;
        if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
        const zoneIdx = h.indexOf('%');
        if (zoneIdx > 0) h = h.slice(0, zoneIdx);
        if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.lan') ||
            h.endsWith('.home.arpa') || h.endsWith('.home') || h.endsWith('.internal') || h.endsWith('.intranet')) {
          return true;
        }
        if (!h.includes(':') && !h.includes('.') && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(h)) {
          return true;
        }
        const v4Mapped = h.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
        if (v4Mapped) h = v4Mapped[1];
        const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (m) {
          const o = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
          if (o.some((n) => n < 0 || n > 255)) return false;
          const [a, b] = o;
          return a === 10 || a === 127 || (a === 192 && b === 168) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 169 && b === 254) ||
            (a === 100 && b >= 64 && b <= 127);
        }
        if (h.includes(':')) {
          if (/^f[cd][0-9a-f]{0,2}:/i.test(h)) return true;
          if (/^fe[89ab][0-9a-f]:/i.test(h)) return true;
        }
        return false;
      }

      async function fengHttpRequest(options = {}) {
        const {
          method = 'GET',
          url,
          headers = {},
          data = undefined,
          responseType = undefined,
          timeoutMs = 15000,
          signal = null,
          retries = 0,
          retryDelayMs = 350,
          shouldEncodeUrlParams = false,
          disableRedirects = false,
          requireHttps = false,
          allowHttp = true
        } = options || {};
        const targetUrl = String(url || '').trim();
        if (!/^https?:\/\//i.test(targetUrl)) {
          throw new Error('仅允许 http/https 网络请求');
        }
        if (/^http:\/\//i.test(targetUrl)) {
          if (requireHttps) {
            throw new Error('安全策略拦截：此接口仅允许通过 HTTPS 访问');
          }
          if (!allowHttp) {
            let host = '';
            try { host = new URL(targetUrl).hostname; } catch {}
            if (!isLanOrLoopbackHost(host)) {
              throw new Error('安全策略拦截：公网请求禁止使用明文 HTTP');
            }
          }
        }
        const upperMethod = String(method || 'GET').toUpperCase();
        const safeTimeout = Math.max(1000, Math.min(60000, Number(timeoutMs) || 15000));
        const maxRetries = Math.max(0, Math.min(2, Math.floor(Number(retries) || 0)));
        const canRetryStatus = (st) => st === 408 || st === 429 || st === 502 || st === 503 || st === 504;
        const makeAbortError = () => {
          const err = new Error('请求已取消');
          err.name = 'AbortError';
          return err;
        };
        const sleepWithSignal = (ms) => new Promise((resolve, reject) => {
          if (signal?.aborted) return reject(makeAbortError());
          const onAbort = () => { clearTimeout(tid); reject(makeAbortError()); };
          const tid = setTimeout(() => {
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve();
          }, ms);
          if (signal) signal.addEventListener('abort', onAbort, { once: true });
        });
        const capHttp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
        let lastErr = null;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          if (signal?.aborted) throw makeAbortError();
          try {
            let result;
            if (capHttp && typeof capHttp.request === 'function') {
              const reqOpts = {
                method: upperMethod,
                url: targetUrl,
                headers: { ...headers },
                shouldEncodeUrlParams: Boolean(shouldEncodeUrlParams),
                connectTimeout: safeTimeout,
                readTimeout: safeTimeout
              };
              if (data !== undefined && data !== null) reqOpts.data = data;
              if (responseType === 'blob' || responseType === 'text') reqOpts.responseType = responseType;
              if (disableRedirects) reqOpts.disableRedirects = true;
              let timerId = null;
              let onAbort = null;
              try {
                const nativePromise = capHttp.request(reqOpts);
                // Prevent late native rejections after timeout/abort from turning into unhandledrejection (A-2.24)
                nativePromise.catch(() => {});
                const guardPromise = new Promise((_, reject) => {
                  timerId = setTimeout(() => {
                    const te = new Error('网络请求超时');
                    te.name = 'TimeoutError';
                    reject(te);
                  }, safeTimeout + 1500);
                  if (signal) {
                    onAbort = () => reject(makeAbortError());
                    if (signal.aborted) onAbort();
                    else signal.addEventListener('abort', onAbort, { once: true });
                  }
                });
                const res = await Promise.race([nativePromise, guardPromise]);
                result = {
                  status: Number(res?.status || 0),
                  data: res?.data,
                  headers: res?.headers || {},
                  url: String(res?.url || targetUrl)
                };
              } finally {
                if (timerId) clearTimeout(timerId);
                if (signal && onAbort) signal.removeEventListener('abort', onAbort);
              }
            } else {
              const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
              let timedOut = false;
              let onAbort = null;
              const timerId = ctrl ? setTimeout(() => { timedOut = true; try { ctrl.abort(); } catch {} }, safeTimeout) : null;
              if (ctrl && signal) {
                onAbort = () => { try { ctrl.abort(); } catch {} };
                if (signal.aborted) onAbort();
                else signal.addEventListener('abort', onAbort, { once: true });
              }
              try {
                const fetchHeaders = {};
                for (const [k, v] of Object.entries(headers || {})) {
                  if (!/^(user-agent|cookie|referer|origin)$/i.test(k)) fetchHeaders[k] = v;
                }
                const fetchOpts = {
                  method: upperMethod,
                  headers: fetchHeaders,
                  signal: ctrl ? ctrl.signal : undefined
                };
                if (data !== undefined && data !== null) {
                  fetchOpts.body = typeof data === 'string' ? data : JSON.stringify(data);
                }
                const resp = await fetch(targetUrl, fetchOpts);
                let payload;
                if (responseType === 'blob') {
                  const blob = await resp.blob();
                  payload = await new Promise((resolve) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result || ''));
                    reader.onerror = () => resolve('');
                    reader.readAsDataURL(blob);
                  });
                } else {
                  payload = await resp.text();
                }
                const respHeaders = {};
                if (resp.headers && typeof resp.headers.forEach === 'function') {
                  resp.headers.forEach((v, k) => { respHeaders[k] = v; });
                }
                result = {
                  status: Number(resp.status || 0),
                  data: payload,
                  headers: respHeaders,
                  url: String(resp.url || targetUrl)
                };
              } catch (err) {
                if (signal?.aborted) throw makeAbortError();
                if (timedOut) {
                  const te = new Error('网络请求超时');
                  te.name = 'TimeoutError';
                  throw te;
                }
                throw err;
              } finally {
                if (timerId) clearTimeout(timerId);
                if (signal && onAbort) signal.removeEventListener('abort', onAbort);
              }
            }
            if (attempt < maxRetries && canRetryStatus(result.status)) {
              await sleepWithSignal(Math.min(1500, retryDelayMs * Math.pow(2, attempt)));
              continue;
            }
            return result;
          } catch (err) {
            if (err?.name === 'AbortError' || signal?.aborted) throw err;
            lastErr = err;
            if (attempt < maxRetries) {
              await sleepWithSignal(Math.min(1500, retryDelayMs * Math.pow(2, attempt)));
              continue;
            }
            const cleanMsg = sanitizeSensitiveText(err?.message || '网络请求失败');
            const wrapped = new Error(cleanMsg);
            wrapped.name = err?.name || 'Error';
            throw wrapped;
          }
        }
        throw lastErr || new Error('网络请求失败');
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
      // During WebView startup the service may still be playing, including while
      // IndexedDB and folder rescans run. Do not publish empty player state.
      const hasAndroidPlaybackService = () => hasAndroidAudioBridge() &&
        typeof window.FengAndroidBridge.getPlaybackSnapshot === 'function';
      let androidPlaybackInitializing = hasAndroidPlaybackService();
      let lastAndroidQueue = '';
      const detachAndroidPlayback = () => {
        if (hasAndroidPlaybackService()) postNativeAudioMessage({ action: 'webDetached' });
      };
      detachAndroidPlayback();
      window.addEventListener('pagehide', detachAndroidPlayback);
      window.addEventListener('pageshow', e => {
        if (e.persisted) resumeAndroidPlayback();
      });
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
        androidEqBackend: '',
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
        if (type === 'usbOutput') {
          window.__fengUsbOutput?.(payload);
          return;
        }
        if (type === 'eqBackend') {
          if (typeof payload.androidEqBackend === 'string') {
            nativeAudioState.androidEqBackend = payload.androidEqBackend;
            if (typeof applyAudioFxUI === 'function') {
              try { applyAudioFxUI(); } catch {}
            }
          }
          return;
        }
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
        if (typeof payload.engineMode === 'string' && payload.engineMode) {
          nativeAudioState.engineMode = payload.engineMode;
        }
        if (typeof payload.usbExclusive === 'boolean') {
          nativeAudioState.usbExclusive = payload.usbExclusive;
        }
        if (type === 'play' || type === 'playing') {
          nativeAudioState.silentRestore = false;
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
        } else if (type === 'transitionCancelled') {
          if (typeof handleNativeTransitionCancelled === 'function') {
            handleNativeTransitionCancelled(payload);
          }
          return;
        } else if (type === 'autoAdvanced') {
          nativeAudioState.silentRestore = false;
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
          // A cold restore prepares a paused MediaPlayer. A revoked URI must
          // never start the next song via the normal automatic error recovery.
          if (nativeAudioState.silentRestore && !payload.isAutoAdvance &&
              (!payload.trackId || payload.trackId === state.currentTrackId)) {
            nativeAudioState.retryRestore = true;
            updatePlayStateUI();
            return;
          }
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
        const starScrubActive = Boolean(window.__fengDockStarScrubbing);
        const want = Boolean(hasIosAudioBridge() && nativeAudioState.active && state.isPlaying && !document.hidden && (cfVisible || npMotionVisible || starScrubActive));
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
        get paused() { return (nativeAudioState.active || nativeAudioState.retryRestore) ? nativeAudioState.paused : activeWebAudioEl.paused; },
        get ended() { return (nativeAudioState.active || nativeAudioState.retryRestore) ? nativeAudioState.ended : activeWebAudioEl.ended; },
        get currentTime() { return (nativeAudioState.active || nativeAudioState.retryRestore) ? nativeAudioState.currentTime : activeWebAudioEl.currentTime; },
        set currentTime(val) {
          const t = Math.max(0, Number(val) || 0);
          if (typeof cancelActiveTransition === 'function') {
            try { cancelActiveTransition('seek'); } catch {}
          }
          if (nativeAudioState.active || nativeAudioState.retryRestore) {
            nativeAudioState.currentTime = t;
            nativeAudioState.lastTimeSyncPerf = performance.now();
            if (nativeAudioState.active) postNativeAudioMessage({ action: 'seek', time: t });
          } else {
            activeWebAudioEl.currentTime = t;
          }
        },
        get duration() { return (nativeAudioState.active || nativeAudioState.retryRestore) ? nativeAudioState.duration : activeWebAudioEl.duration; },
        get playbackRate() { return nativeAudioState.active ? nativeAudioState.playbackRate : activeWebAudioEl.playbackRate; },
        set playbackRate(val) {
          const r = Number(val) || 1;
          nativeAudioState.playbackRate = r;
          if (nativeAudioState.active) {
            postNativeAudioMessage({ action: 'rate', rate: r });
          } else {
            activeWebAudioEl.playbackRate = Math.max(0.1, r);
          }
        },
        get src() { return nativeAudioState.active ? nativeAudioState.src : activeWebAudioEl.src; },
        set src(val) {
          if (nativeAudioState.active) {
            lastAndroidQueue = '';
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
          for (const deck of [rawAudio, rawAudioB, streamAudio]) {
            if (deck && deck !== nextEl) {
              try { deck.pause(); deck.removeAttribute('src'); deck.load(); } catch {}
            }
          }
          activeWebAudioEl = nextEl;
          if (typeof resetWebDeckVolumes === 'function') {
            try { resetWebDeckVolumes(nextEl); } catch {}
          }
          activeWebAudioEl.src = val;
        },
        getInactiveLocalDeck() {
          if (!rawAudioB) return null;
          return activeWebAudioEl === rawAudio ? rawAudioB : rawAudio;
        },
        promoteCrossfadeDeck(nextDeck) {
          if (!nextDeck || !isLocalWebDeckEl(nextDeck)) return false;
          nativeAudioState.active = false;
          activeWebAudioEl = nextDeck;
          nativeAudioState.src = nextDeck.src || '';
          return true;
        },
        stopInactiveLocalDecks() {
          for (const deck of [rawAudio, rawAudioB, streamAudio]) {
            if (deck && deck !== activeWebAudioEl) {
              try { deck.pause(); deck.removeAttribute('src'); deck.load(); } catch {}
            }
          }
        },
        removeAttribute(name) {
          if (name === 'src') {
            if (nativeAudioState.active) {
              lastAndroidQueue = '';
              postNativeAudioMessage({ action: 'stop' });
              _lastNativeAnimArtSig = '';
              nativeAudioState.active = false;
              nativeAudioState.paused = true;
              nativeAudioState.currentTime = 0;
              nativeAudioState.lastTimeSyncPerf = 0;
              nativeAudioState.duration = 0;
            }
            rawAudio.removeAttribute('src');
            if (rawAudioB) rawAudioB.removeAttribute('src');
            if (streamAudio) streamAudio.removeAttribute('src');
          }
        },
        loadNative(url, meta, autoPlay, resumeTime, restoreOnly = false) {
          try { rawAudio.pause(); rawAudio.removeAttribute('src'); } catch {}
          if (rawAudioB) { try { rawAudioB.pause(); rawAudioB.removeAttribute('src'); } catch {} }
          if (streamAudio) { try { streamAudio.pause(); streamAudio.removeAttribute('src'); } catch {} }
          nativeAudioState.active = true;
          nativeAudioState.silentRestore = hasAndroidPlaybackService() && !autoPlay;
          nativeAudioState.retryRestore = false;
          nativeAudioState.src = url;
          nativeAudioState.paused = !autoPlay;
          nativeAudioState.ended = false;
          nativeAudioState.currentTime = resumeTime || 0;
          nativeAudioState.lastTimeSyncPerf = performance.now();
          const initialDuration = Number.isFinite(Number(meta.duration)) && Number(meta.duration) > 0
            ? Number(meta.duration)
            : 0;
          nativeAudioState.duration = initialDuration;
          const qBadge = typeof getTrackQualityBadge === 'function' ? getTrackQualityBadge(meta) : 'LOSSLESS';
          postNativeAudioMessage({
            action: 'load',
            ...(restoreOnly && hasAndroidPlaybackService() ? { restoreOnly: true } : {}),
            trackId: meta.id || state.currentTrackId || '',
            url,
            title: meta.title || 'FENG MUSIC',
            artist: meta.artist || '',
            album: meta.album || '',
            cover: meta.cover || '',
            qualityBadge: qBadge,
            duration: initialDuration,
            autoPlay: Boolean(autoPlay),
            resumeTime: Number(resumeTime) || 0,
            rate: nativeAudioState.playbackRate || 1,
            eqEnabled: Boolean(state.audioFx?.eqEnabled) && !eqAbBypassActive,
            eqGains: (state.audioFx?.eqGains || [0, 0, 0, 0, 0]).map((g) => Math.max(-12, Math.min(12, Number(g) || 0))),
            peqBands: (state.audioFx?.eqCorrectionEnabled !== false && Array.isArray(state.audioFx?.peqBands))
              ? state.audioFx.peqBands.filter((b) => b && b.enabled !== false).slice(0, 15).map((b) => ({
                  type: String(b.type || 'PK'),
                  freq: Math.max(20, Math.min(20000, Number(b.freq) || 1000)),
                  gain: Math.max(-24, Math.min(12, Number(b.gain) || 0)),
                  q: Math.max(0.1, Math.min(20, Number(b.q) || 1))
                }))
              : [],
            eqPreampGain: (Boolean(state.audioFx?.eqEnabled) && !eqAbBypassActive && Number.isFinite(audioFxRuntime?.eqHeadroomGain))
              ? Math.max(0.06, Math.min(1.0, audioFxRuntime.eqHeadroomGain))
              : 1,
            reverbPreset: String(state.audioFx?.reverbPreset || 'off'),
            transitionMode: String(state.audioFx?.transitionMode || (state.audioFx?.fadeEnabled && Number(state.audioFx?.fadeSecs) > 0 ? 'fixed' : (state.audioFx?.gaplessEnabled !== false ? 'gapless' : 'off'))),
            smartBeatMatchEnabled: state.audioFx?.smartBeatMatchEnabled !== false,
            fadeEnabled: Boolean(state.audioFx?.fadeEnabled),
            fadeSecs: Number(state.audioFx?.fadeSecs) || 0,
            gaplessEnabled: state.audioFx?.gaplessEnabled !== false,
            loudnessGain: state.audioFx?.loudnessEnabled && Number.isFinite(audioFxRuntime?.loudnessGain) ? audioFxRuntime.loudnessGain : 1,
            lyrics: (state.parsedLyrics || []).map((item) => ({ t: Number(item.time) || 0, text: String(item.text || '') })),
            lyricOffset: Number(state.lyricOffsets[state.currentTrackId] || 0),
            pipLyricsEnabled: Boolean(state.diy?.pipLyrics),
            islandLyricsEnabled: true
          });
        },
        async play() {
          if (nativeAudioState.retryRestore) {
            const resumeAt = nativeAudioState.currentTime || 0;
            nativeAudioState.retryRestore = false;
            nativeAudioState.silentRestore = false;
            await loadTrack(state.currentTrackId, true, resumeAt);
            if (audio.paused && !nativeAudioState.src && !activeWebAudioEl.src) {
              nativeAudioState.retryRestore = true;
              nativeAudioState.currentTime = resumeAt;
            }
            return;
          }
          if (nativeAudioState.active) {
            nativeAudioState.silentRestore = false;
            nativeAudioState.paused = false;
            nativeAudioState.ended = false;
            postNativeAudioMessage({ action: 'play' });
            emitAudioEvent('play');
            return;
          }
          return activeWebAudioEl.play();
        },
        pause() {
          if (typeof cancelActiveTransition === 'function') {
            try { cancelActiveTransition('pause'); } catch {}
          }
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
          if (rawAudioB) {
            rawAudioB.addEventListener(type, (e) => { if (!nativeAudioState.active && activeWebAudioEl === rawAudioB) fn(e); });
          }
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
      if (rawAudioB) {
        rawAudioB.onloadedmetadata = () => {
          if (!nativeAudioState.active && activeWebAudioEl === rawAudioB && typeof audio.onloadedmetadata === 'function') {
            audio.onloadedmetadata();
          }
        };
      }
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
        queueRevision: 1,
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
          eqVersion: 2,
          transitionMode: 'gapless', // 'off' | 'gapless' | 'fixed' | 'smart'
          smartBeatMatchEnabled: true,
          fadeEnabled: false,
          fadeSecs: 2,
          eqEnabled: false,
          eqPreset: 'flat',
          eqGains: [0, 0, 0, 0, 0],
          eqPreampDb: 0,
          eqAutoHeadroom: true,
          eqCorrectionEnabled: true,
          eqProExpanded: false,
          peqBands: [],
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
          themeMode: 'system', // 'system' | 'light' | 'dark'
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
        pendingRelinkTrackId: null,
        relinkIntent: null,
        statsTopExpanded: false,
        statsTopVisibleLimit: 120
      };
      const sessionFileMap = new Map();

