      // =========================================================================
      // PLAYBACK ENGINE, QUEUE & RECORDING STATS
      // =========================================================================
      function updatePlayStateUI() {
        const musicPlaying = Boolean(state.currentTrackId && audio && !audio.paused && !audio.ended);
        state.isPlaying = musicPlaying;
        const activeVisual = musicPlaying;

        const btnMiniPlay = $('btn-mini-play');
        const btnNpPlay = $('btn-np-play');
        if (btnMiniPlay) {
          btnMiniPlay.classList.toggle('is-playing', activeVisual);
          btnMiniPlay.setAttribute('aria-pressed', activeVisual ? 'true' : 'false');
        }
        if (btnNpPlay) {
          btnNpPlay.classList.toggle('is-playing', activeVisual);
          btnNpPlay.setAttribute('aria-pressed', activeVisual ? 'true' : 'false');
        }
        document.querySelectorAll('.roam-eq-bars').forEach((el) => el.classList.toggle('is-playing', activeVisual));

        const progressWrap = $('np-progress-wrap');
        if (progressWrap) progressWrap.classList.toggle('is-playing', activeVisual);

        const particleCanvas = $('np-particles-canvas');
        if (particleCanvas) {
          const showParticles = activeVisual && (state.diy.playerEffect || 'off') !== 'off';
          particleCanvas.classList.toggle('opacity-100', showParticles);
          particleCanvas.classList.toggle('opacity-0', !showParticles);
        }
        syncAndroidWidgetState();
        if (typeof syncVisualizerLoops === 'function') syncVisualizerLoops();
        if (typeof syncCanvasNowPlaying === 'function') syncCanvasNowPlaying();
        if (typeof syncCoverFlowNowPlaying === 'function') syncCoverFlowNowPlaying();
        if (typeof syncMotionPosterPlayState === 'function') syncMotionPosterPlayState(activeVisual);
        if (typeof syncLandscapeStagePlayIcon === 'function') syncLandscapeStagePlayIcon();

        const roundedImg = $('np-cover-img-rounded');
        roundedImg.classList.toggle('cover-playing', activeVisual);
        roundedImg.classList.toggle('cover-paused', !activeVisual);

        const vinylRotor = $('vinyl-disc-rotor');
        vinylRotor.classList.toggle('spin-paused', !activeVisual);
        const tonearm = $('vinyl-tonearm');
        if (tonearm) {
          tonearm.style.transform = activeVisual ? 'rotate(2deg)' : 'rotate(-25deg)';
        }

        const discImg = $('np-cover-img-disc');
        discImg.classList.toggle('spin-paused', !activeVisual);
        syncActiveSongRowHighlights();
      }

      function syncActiveSongRowHighlights() {
        const curId = state.currentTrackId;
        const playing = state.isPlaying;
        ['playlist-detail-tracks', 'group-detail-list', 'search-results-container'].forEach((cid) => {
          const box = $(cid);
          if (!box) return;
          const isPlMulti = cid === 'playlist-detail-tracks' && state.plMultiSelectMode;
          if (isPlMulti) return;
          box.querySelectorAll('.song-row[data-track-id]').forEach((row) => {
            const isCur = row.dataset.trackId === curId;
            row.classList.toggle('ring-1', isCur);
            row.classList.toggle('ring-sky-400/65', isCur);
            row.classList.toggle('bg-sky-500/15', isCur);
            const titleEl = row.querySelector('.text-sm.font-semibold');
            if (titleEl) {
              titleEl.classList.toggle('text-sky-300', isCur);
              titleEl.classList.toggle('text-white', !isCur);
            }
            const thumbBox = row.querySelector('.w-12.h-12.rounded-xl');
            if (thumbBox) {
              let overlay = thumbBox.querySelector('.active-playing-overlay');
              if (isCur) {
                if (!overlay) {
                  overlay = document.createElement('div');
                  overlay.className = 'active-playing-overlay absolute inset-0 bg-black/45 flex items-center justify-center';
                  overlay.innerHTML = '<span class="active-dot w-2.5 h-2.5 rounded-full bg-sky-400"></span>';
                  thumbBox.appendChild(overlay);
                }
                const dot = overlay.querySelector('.active-dot');
                if (dot) dot.classList.toggle('animate-ping', playing);
              } else if (overlay) {
                overlay.remove();
              }
            }
          });
        });
        const cdDisc = $('album-cd-disc');
        if (cdDisc && state.activeGroup?.type === 'album') {
          const albumName = state.activeGroup.name;
          const curRaw = state.tracks.find((t) => t.id === curId);
          const curDisp = curRaw ? getTrackDisplay(curRaw) : null;
          const isAlbumPlaying = Boolean(playing && curDisp && curDisp.album === albumName);
          cdDisc.classList.toggle('spin-paused', !isAlbumPlaying);
        }
      }

      function toLocalDateKey(ts = Date.now()) {
        const d = new Date(ts);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }

      function recordTrackPlay(trackId) {
        if (!trackId) return;
        const now = Date.now();
        state.stats.totalPlays = (state.stats.totalPlays || 0) + 1;
        if (!state.stats.trackPlays) state.stats.trackPlays = {};
        state.stats.trackPlays[trackId] = (state.stats.trackPlays[trackId] || 0) + 1;
        if (!Array.isArray(state.stats.recentPlays)) state.stats.recentPlays = [];
        state.stats.recentPlays.unshift({ trackId, at: now });
        if (state.stats.recentPlays.length > 30) {
          state.stats.recentPlays = state.stats.recentPlays.slice(0, 30);
        }
        if (!Array.isArray(state.stats.playHistory)) state.stats.playHistory = [];
        state.stats.playHistory.unshift({ trackId, at: now });
        if (state.stats.playHistory.length > 2000) {
          state.stats.playHistory = state.stats.playHistory.slice(0, 2000);
        }
        if (typeof hasOnlineSources === 'function' && hasOnlineSources() && typeof OnlineBridge !== 'undefined' && typeof OnlineBridge.onTrackRecorded === 'function') {
          OnlineBridge.onTrackRecorded(trackId, now);
        }
      }

      function syncMediaSessionPosition() {
        if (hasNativeAudioBridge() || nativeAudioState.active) return;
        if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
        try {
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            navigator.mediaSession.setPositionState({
              duration: audio.duration,
              playbackRate: audio.playbackRate || 1,
              position: Math.min(audio.duration, Math.max(0, audio.currentTime || 0))
            });
          }
        } catch {}
      }

      window.__fengPrevTrack = () => playPrev();
      window.__fengNextTrack = () => playNext(true);
      window.__fengOpenNowPlaying = () => {
        if (state.currentTrackId) {
          closeAllBottomSheets();
          openNowPlaying();
        }
      };

      // O(1) track lookup cache (auto-invalidates when state.tracks mutates)
      let _trackByIdCache = new Map();
      let _trackByIdLen = -1;
      let _trackByIdFirst = null;
      let _trackByIdLast = null;
      function getTrackById(id) {
        if (!id) return null;
        const arr = state.tracks;
        const len = arr.length;
        const first = len ? arr[0] : null;
        const last = len ? arr[len - 1] : null;
        if (len !== _trackByIdLen || first !== _trackByIdFirst || last !== _trackByIdLast) {
          _trackByIdCache = new Map();
          for (let i = 0; i < len; i++) {
            const t = arr[i];
            if (t && t.id) _trackByIdCache.set(t.id, t);
          }
          _trackByIdLen = len;
          _trackByIdFirst = first;
          _trackByIdLast = last;
        }
        const hit = _trackByIdCache.get(id);
        if (hit) return hit;
        for (let i = 0; i < len; i++) {
          if (arr[i] && arr[i].id === id) {
            _trackByIdCache.set(id, arr[i]);
            return arr[i];
          }
        }
        return null;
      }

      // §13 Android Home Screen Widget sync & command bridge (hoisted throttle + content coverKey + skip redundant native progressOnly)
      let lastAndroidWidgetMetaSig = '';
      let lastAndroidWidgetSecBucket = -1;
      let lastAndroidWidgetCoverKey = '';
      let lastAndroidWidgetFastKey = '';
      function syncAndroidWidgetState(force = false) {
        if (!hasAndroidFolderBridge() || androidPlaybackInitializing || isUnlistedAndroidSession()) return;
        const curTid = state.currentTrackId || '';
        const isPlayingFast = Boolean(curTid && audio && !audio.paused && !audio.ended);
        const elapsed = Number.isFinite(audio?.currentTime) ? Math.max(0, audio.currentTime) : 0;
        const audioDur = Number.isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : 0;
        const secBucketFast = audioDur > 1 ? Math.floor(elapsed) : 0;
        const fastKey = `${curTid}|${isPlayingFast ? 1 : 0}|${audioDur > 1 ? 1 : 0}`;
        if (!force && fastKey === lastAndroidWidgetFastKey) {
          if (hasAndroidPlaybackService() && nativeAudioState.active) return;
          if (secBucketFast === lastAndroidWidgetSecBucket) return;
        }
        const rawTrack = curTid ? getTrackById(curTid) : null;
        const disp = rawTrack ? getTrackDisplay(rawTrack) : null;
        const title = disp ? String(disp.title || 'FENG MUSIC') : '';
        const artist = disp ? String(disp.artist || '') : '';
        const album = disp ? String(disp.album || '') : '';
        const qualityBadge = rawTrack ? getTrackQualityBadge(rawTrack) : 'LOSSLESS';
        const isPlaying = Boolean(disp && audio && !audio.paused && !audio.ended);
        const duration = audioDur > 0 ? audioDur : (Number(disp?.duration) || 0);
        const rawCover = disp ? String(disp.cover || '') : '';
        const cover = rawCover.startsWith('data:image/') ? rawCover : null;
        const coverSig = cover ? `${cover.length}:${cover.slice(0, 48)}:${cover.slice(-32)}` : '';
        const coverKey = coverSig;
        const coverChanged = force || (Boolean(coverKey) && coverKey !== lastAndroidWidgetCoverKey) || (!coverKey && Boolean(lastAndroidWidgetCoverKey));
        const hasDur = duration > 1 ? 1 : 0;
        const metaSig = `${disp ? disp.id : ''}|${title}|${artist}|${album}|${qualityBadge}|${isPlaying ? 1 : 0}|${coverSig}|${hasDur}`;
        const secBucket = duration > 1 ? Math.floor(elapsed) : 0;
        const metaChanged = force || metaSig !== lastAndroidWidgetMetaSig;
        lastAndroidWidgetFastKey = `${curTid}|${isPlaying ? 1 : 0}|${hasDur}`;
        if (!metaChanged) {
          if (hasAndroidPlaybackService() && nativeAudioState.active) return;
          if (secBucket === lastAndroidWidgetSecBucket) return;
        }
        lastAndroidWidgetMetaSig = metaSig;
        lastAndroidWidgetSecBucket = secBucket;
        if (coverChanged) lastAndroidWidgetCoverKey = coverKey;
        const payload = {
          action: 'widgetSync',
          trackId: curTid,
          title,
          artist,
          album,
          qualityBadge,
          isPlaying,
          elapsed,
          duration,
          coverChanged: metaChanged && coverChanged,
          progressOnly: !metaChanged
        };
        if (metaChanged && coverChanged) payload.cover = cover;
        postFolderMessage(payload);
      }

      window.__fengWidgetCommand = async (cmd) => {
        try {
          if (cmd === 'pause') {
            audio.pause();
          } else if (cmd === 'play') {
            if (audio.paused) await togglePlayPause();
          } else if (typeof cmd === 'string' && /^seek:\d+$/.test(cmd)) {
            const posMs = Number(cmd.slice(5));
            if (Number.isFinite(posMs) && posMs >= 0) {
              audio.currentTime = Math.min(audio.duration || Infinity, posMs / 1000);
            }
          } else if (cmd === 'toggle') {
            await togglePlayPause();
          } else if (cmd === 'next') {
            await playNext(true);
          } else if (cmd === 'prev') {
            await playPrev();
          }
        } finally {
          syncAndroidWidgetState(true);
        }
      };

      function syncMediaSessionHandlers() {
        if (hasNativeAudioBridge() || nativeAudioState.active) return;
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengMedia) {
          try { window.webkit.messageHandlers.fengMedia.postMessage('sync'); } catch {}
        }
        if (!('mediaSession' in navigator)) return;
        const ms = navigator.mediaSession;
        const safeSet = (action, handler) => {
          try { ms.setActionHandler(action, handler); } catch {}
        };
        safeSet('seekbackward', null);
        safeSet('seekforward', null);
        safeSet('play', () => {
          if (audio.paused) togglePlayPause();
        });
        safeSet('pause', () => {
          if (!audio.paused) togglePlayPause();
        });
        safeSet('previoustrack', () => playPrev());
        safeSet('nexttrack', () => playNext(true));
        safeSet('seekto', (details) => {
          if (details && Number.isFinite(details.seekTime)) {
            audio.currentTime = Math.max(0, Math.min(audio.duration || details.seekTime, details.seekTime));
            syncMediaSessionPosition();
          }
        });
      }

      let lastAndroidWindowCenter = -1;
      let androidQueueChunkSeq = 0;
      let androidQueueChunkTimer = null;
      function syncAndroidQueue() {
        if (!hasAndroidPlaybackService() || androidPlaybackInitializing || !nativeAudioState.active ||
            !state.currentTrackId || !state.queue.includes(state.currentTrackId) || isUnlistedAndroidSession()) return;
        const order = state.playMode === 'shuffle' ? getEffectiveQueueOrder() : undefined;
        const stopAfterTrack = Boolean(state.sleepStopAfterTrack);
        const noWrap = Boolean(
          state.playMode !== 'one' &&
          typeof hasOnlineSources === 'function' && hasOnlineSources() &&
          typeof OnlineBridge !== 'undefined' && (
            (typeof OnlineBridge.shouldDisableNativeQueueWrap === 'function' && OnlineBridge.shouldDisableNativeQueueWrap()) ||
            (typeof OnlineBridge.shouldDisableNativeNextUp === 'function' && OnlineBridge.shouldDisableNativeNextUp())
          )
        );
        const seq = order && order.length ? order : state.queue;
        const maxWindow = 1000;
        const isWindowed = seq.length > maxWindow;
        const curIdx = isWindowed ? Math.max(0, seq.indexOf(state.currentTrackId)) : -1;
        let windowAnchor = -1;
        const qLen = state.queue.length;
        const qRev = Number(state.queueRevision) || 1;
        const qEnds = qLen ? `${state.queue[0]}:${state.queue[qLen - 1]}` : '';
        const ordSig = order ? `${order.length}:${order[0] || ''}:${order[order.length - 1] || ''}:${state.shuffleBag?.[0] || ''}:${state.shuffleBag?.length || 0}` : '';
        const baseSig = `${qRev}|${qLen}|${qEnds}|${ordSig}|${state.playMode}|${stopAfterTrack ? 1 : 0}|${noWrap ? 1 : 0}`;
        if (isWindowed) {
          const prevBase = lastAndroidQueue ? lastAndroidQueue.split('::WIN::')[0] : '';
          let needSlide = prevBase !== baseSig || lastAndroidWindowCenter < 0 || lastAndroidWindowCenter >= seq.length;
          if (!needSlide) {
            const rawDiff = Math.abs(curIdx - lastAndroidWindowCenter);
            const circDiff = Math.min(rawDiff, seq.length - rawDiff);
            if (circDiff >= 250) needSlide = true;
          }
          windowAnchor = needSlide ? curIdx : lastAndroidWindowCenter;
        }
        const signature = isWindowed ? `${baseSig}::WIN::${windowAnchor}` : baseSig;
        if (signature === lastAndroidQueue) return;
        const buildItem = (trackId) => {
          const raw = getTrackById(trackId);
          // Provider-specific streams continue through load/setNextUp, which
          // resolve only the current track and its successor using the active account.
          if (!raw || isCloudSourceTrack(raw)) return null;
          const url = raw.isNativeDoc ? (raw.nativeUri || androidDocumentUris.get(raw.nativePath)) : raw.src;
          if (!/^(?:content|file|https?):\/\//i.test(url || '')) return null;
          const { title, artist, album } = getTrackDisplay(raw);
          return {
            trackId, url, title, artist, album,
            qualityBadge: getTrackQualityBadge(raw), duration: Number(raw.duration) || 0,
            loudnessGain: state.audioFx?.loudnessEnabled && Number.isFinite(state.trackLoudness[trackId])
              ? state.trackLoudness[trackId] : 1
          };
        };
        let windowIds = state.queue;
        let remainingIds = [];
        if (isWindowed) {
          const half = maxWindow >> 1;
          const picked = new Set();
          for (let offset = -half; offset < half; offset++) {
            picked.add(seq[(windowAnchor + offset + seq.length) % seq.length]);
          }
          windowIds = [...picked];
          for (let i = 0; i < seq.length; i++) {
            const id = seq[(windowAnchor + half + i) % seq.length];
            if (!picked.has(id)) remainingIds.push(id);
          }
        }
        const items = [];
        for (const trackId of windowIds) {
          const item = buildItem(trackId);
          if (item) items.push(item);
        }
        if (androidQueueChunkTimer) {
          clearTimeout(androidQueueChunkTimer);
          androidQueueChunkTimer = null;
        }
        const myChunkSeq = ++androidQueueChunkSeq;
        if (postNativeAudioMessage({
          action: 'setQueue', trackId: state.currentTrackId, mode: state.playMode,
          queue: state.queue, order, stopAfterTrack, noWrap, windowed: isWindowed, items
        })) {
          lastAndroidQueue = signature;
          lastAndroidWindowCenter = windowAnchor;
          // For mega-libraries (>1000 tracks), backfill the remaining local sources in bounded chunks
          // so detached background playback can continue seamlessly past the initial window without wrapping prematurely.
          if (remainingIds.length && typeof setTimeout === 'function') {
            let cursor = 0;
            const chunkSize = 500;
            const pump = () => {
              androidQueueChunkTimer = null;
              if (myChunkSeq !== androidQueueChunkSeq || lastAndroidQueue !== signature || !nativeAudioState.active) return;
              const chunk = [];
              while (cursor < remainingIds.length && chunk.length < chunkSize) {
                const it = buildItem(remainingIds[cursor++]);
                if (it) chunk.push(it);
              }
              const complete = cursor >= remainingIds.length;
              if (chunk.length || complete) {
                postNativeAudioMessage({ action: 'appendQueueItems', items: chunk, complete });
              }
              if (!complete) {
                androidQueueChunkTimer = setTimeout(pump, 16);
              }
            };
            androidQueueChunkTimer = setTimeout(pump, 16);
          }
        }
      }

      const TRACK_EDGE_CACHE_MAX = 48;
      const trackEdgeProfileCache = new Map();
      const trackEdgeInFlight = new Map();
      const SMART_TRANSITION_SILENCE_DB = -42;

      function getEffectiveTransitionMode(fx = state.audioFx) {
        const raw = String(fx?.transitionMode || '');
        if (raw === 'off' || raw === 'gapless' || raw === 'fixed' || raw === 'smart') return raw;
        if (fx?.fadeEnabled && Number(fx?.fadeSecs) > 0) return 'fixed';
        if (fx?.gaplessEnabled !== false) return 'gapless';
        return 'off';
      }

      function isDsdTrack(track) {
        if (!track || typeof track !== 'object') return false;
        const name = String(track.fileName || track.nativePath || track.src || track.title || '').toLowerCase();
        if (/\.(dsf|dff|wsd)(\?|#|$)/i.test(name)) return true;
        const spec = state.trackSpecs && track.id ? state.trackSpecs[track.id] : null;
        const codec = String(spec?.codec || track.codec || '').toUpperCase();
        if (codec.includes('DSD') || codec.includes('DOP')) return true;
        return false;
      }

      function isUsbOrDsdPassthroughActive(outTrack = null, inTrack = null) {
        const usbActive = Boolean(
          nativeAudioState.usbExclusive ||
          (typeof UsbExclusiveUI !== 'undefined' && UsbExclusiveUI && typeof UsbExclusiveUI.getLastStatus === 'function' && UsbExclusiveUI.getLastStatus()?.active)
        );
        if (usbActive) return true;
        return isDsdTrack(outTrack) || isDsdTrack(inTrack);
      }

      function isOnlineSmartTransitionEligible(outTrack = null, inTrack = null) {
        const outCloud = Boolean(outTrack && ((typeof isCloudSourceTrack === 'function' && isCloudSourceTrack(outTrack)) || (outTrack.isRemote && /^https?:\/\//i.test(String(outTrack.src || '')))));
        const inCloud = Boolean(inTrack && ((typeof isCloudSourceTrack === 'function' && isCloudSourceTrack(inTrack)) || (inTrack.isRemote && /^https?:\/\//i.test(String(inTrack.src || '')))));
        if (!outCloud && !inCloud) return true;
        // S7-3: Online transition strictly requires verified S5 head cache + continuation + Web dual-deck MSE (never native URL passthrough or CORS streamAudio)
        if (!hasOnlineSources() || hasNativeAudioBridge()) return false;
        if (typeof OnlineBridge === 'undefined' || typeof OnlineBridge.isOnlineTransitionReady !== 'function' || typeof OnlineBridge.resolveOnlineTransitionDeck !== 'function') return false;
        if (!OnlineBridge.isOnlineTransitionReady()) return false;
        if (typeof activeWebAudioEl !== 'undefined' && typeof isLocalWebDeckEl === 'function' && !isLocalWebDeckEl(activeWebAudioEl)) return false;
        if (typeof activeWebAudioEl !== 'undefined' && typeof streamAudio !== 'undefined' && activeWebAudioEl === streamAudio) return false;
        if (inCloud && !(typeof isCloudSourceTrack === 'function' && isCloudSourceTrack(inTrack))) return false;
        return true;
      }

      function analyzeTrackEdgeMetricsFromSamples(tailSamples, headSamples, sampleRate, totalDurationSec = 0) {
        const sr = Math.max(8000, Number(sampleRate) || 44100);
        const frameLen = Math.max(128, Math.round(sr * 0.05)); // 50ms analysis frame
        const silenceLin = Math.pow(10, SMART_TRANSITION_SILENCE_DB / 20);
        const toDb = (rms) => (rms > 1e-6 ? 20 * Math.log10(rms) : -96);

        const computeFrameRms = (arr) => {
          if (!arr || !arr.length) return [];
          const out = [];
          for (let i = 0; i < arr.length; i += frameLen) {
            const end = Math.min(arr.length, i + frameLen);
            let sum = 0;
            for (let j = i; j < end; j++) {
              const v = arr[j];
              sum += v * v;
            }
            out.push(Math.sqrt(sum / Math.max(1, end - i)));
          }
          return out;
        };

        const tailFrames = computeFrameRms(tailSamples);
        const headFrames = computeFrameRms(headSamples);

        // Trailing contiguous silence (seconds)
        let tailSilentCount = 0;
        for (let i = tailFrames.length - 1; i >= 0; i--) {
          if (tailFrames[i] < silenceLin) tailSilentCount++;
          else break;
        }
        const tailSilenceSec = Math.min(10, Number((tailSilentCount * 0.05).toFixed(2)));

        // Leading contiguous silence (seconds)
        let headSilentCount = 0;
        for (let i = 0; i < headFrames.length; i++) {
          if (headFrames[i] < silenceLin) headSilentCount++;
          else break;
        }
        const headSilenceSec = Math.min(6, Number((headSilentCount * 0.05).toFixed(2)));

        // Active tail RMS (last 4s before trailing silence) + decay slope (dB/sec)
        const tailActiveEnd = Math.max(1, tailFrames.length - tailSilentCount);
        const tailActiveStart = Math.max(0, tailActiveEnd - 80); // 80 * 50ms = 4s
        let tailSq = 0;
        let tailN = 0;
        for (let i = tailActiveStart; i < tailActiveEnd; i++) {
          tailSq += tailFrames[i] * tailFrames[i];
          tailN++;
        }
        const tailRmsDb = Number(toDb(Math.sqrt(tailSq / Math.max(1, tailN))).toFixed(1));

        let tailSlopeDbPerSec = 0;
        const halfN = Math.floor((tailActiveEnd - tailActiveStart) / 2);
        if (halfN >= 4) {
          let firstSq = 0;
          let secondSq = 0;
          for (let i = tailActiveStart; i < tailActiveStart + halfN; i++) firstSq += tailFrames[i] * tailFrames[i];
          for (let i = tailActiveStart + halfN; i < tailActiveEnd; i++) secondSq += tailFrames[i] * tailFrames[i];
          const firstDb = toDb(Math.sqrt(firstSq / halfN));
          const secondDb = toDb(Math.sqrt(secondSq / Math.max(1, tailActiveEnd - (tailActiveStart + halfN))));
          const dtSec = Math.max(0.25, halfN * 0.05);
          tailSlopeDbPerSec = Number(((secondDb - firstDb) / dtSec).toFixed(2));
        }

        // Active head RMS (first 4s after leading silence)
        const headActiveStart = Math.min(headFrames.length, headSilentCount);
        const headActiveEnd = Math.min(headFrames.length, headActiveStart + 80);
        let headSq = 0;
        let headN = 0;
        for (let i = headActiveStart; i < headActiveEnd; i++) {
          headSq += headFrames[i] * headFrames[i];
          headN++;
        }
        const headRmsDb = Number(toDb(Math.sqrt(headSq / Math.max(1, headN))).toFixed(1));

        const beatTail = estimateTrackBeatGridFromSamples(tailSamples, sr);
        const beatHead = estimateTrackBeatGridFromSamples(headSamples, sr);

        return {
          analyzed: true,
          duration: Number(totalDurationSec) || 0,
          tailSilenceSec,
          headSilenceSec,
          tailRmsDb,
          headRmsDb,
          tailSlopeDbPerSec,
          beatTail,
          beatHead
        };
      }

      function estimateTrackBeatGridFromSamples(samples, sampleRate) {
        const sr = Math.max(8000, Number(sampleRate) || 44100);
        if (!samples || samples.length < sr * 2.5) {
          return { bpm: 0, confidence: 0, beatPeriodSec: 0, beatPhaseSec: 0 };
        }
        const hop = Math.max(64, Math.round(sr * 0.01)); // 10ms hop = 100 Hz onset envelope
        const hopCount = Math.floor(samples.length / hop);
        if (hopCount < 220) {
          return { bpm: 0, confidence: 0, beatPeriodSec: 0, beatPhaseSec: 0 };
        }
        const env = new Float32Array(hopCount);
        for (let h = 0; h < hopCount; h++) {
          let sum = 0;
          const base = h * hop;
          const end = Math.min(samples.length, base + hop);
          for (let i = base; i < end; i++) {
            const v = samples[i];
            sum += v * v;
          }
          env[h] = Math.sqrt(sum / Math.max(1, end - base));
        }
        const flux = new Float32Array(hopCount);
        let fluxSum = 0;
        let fluxMax = 0;
        for (let h = 1; h < hopCount; h++) {
          const d = env[h] - env[h - 1];
          const pos = d > 0 ? d : 0;
          flux[h] = pos;
          fluxSum += pos;
          if (pos > fluxMax) fluxMax = pos;
        }
        const meanFlux = fluxSum / hopCount;
        if (fluxMax < 0.004 || meanFlux <= 1e-6) {
          return { bpm: 0, confidence: 0, beatPeriodSec: 0, beatPhaseSec: 0 };
        }
        // Emphasize transient peaks above local average to suppress steady-state hum/noise
        for (let h = 0; h < hopCount; h++) {
          flux[h] = Math.max(0, flux[h] - meanFlux * 0.85);
        }

        const lagMin = 34; // ~176.5 BPM
        const lagMax = Math.min(93, Math.floor(hopCount / 2) - 1); // ~64.5 BPM
        if (lagMax <= lagMin) {
          return { bpm: 0, confidence: 0, beatPeriodSec: 0, beatPhaseSec: 0 };
        }
        let bestLag = lagMin;
        let bestWeighted = 0;
        let bestRaw = 0;
        let rawSum = 0;
        let rawCount = 0;
        for (let lag = lagMin; lag <= lagMax; lag++) {
          let acc = 0;
          const limit = hopCount - lag;
          for (let i = 0; i < limit; i++) {
            acc += flux[i] * flux[i + lag];
          }
          const raw = acc / Math.max(1, limit);
          rawSum += raw;
          rawCount++;
          const candBpm = 6000 / lag;
          // Mild musical tempo prior around 118 BPM to reduce half/double-time ambiguity
          const prior = 0.88 + 0.12 * Math.exp(-Math.pow((candBpm - 118) / 42, 2));
          const weighted = raw * prior;
          if (weighted > bestWeighted) {
            bestWeighted = weighted;
            bestRaw = raw;
            bestLag = lag;
          }
        }
        const meanRaw = rawSum / Math.max(1, rawCount);
        const ratio = meanRaw > 1e-12 ? (bestRaw / meanRaw) : 0;
        const confidence = Number(Math.max(0, Math.min(1, (ratio - 1.35) / 2.2)).toFixed(3));
        if (confidence < 0.15) {
          return { bpm: 0, confidence, beatPeriodSec: 0, beatPhaseSec: 0 };
        }
        const bpm = Number((6000 / bestLag).toFixed(1));
        const beatPeriodSec = Number((bestLag * 0.01).toFixed(4));

        // Find strongest periodic beat phase offset in [0, bestLag)
        let bestPhaseIdx = 0;
        let bestPhaseScore = -1;
        for (let ph = 0; ph < bestLag; ph++) {
          let score = 0;
          for (let k = ph; k < hopCount; k += bestLag) {
            score += flux[k];
          }
          if (score > bestPhaseScore) {
            bestPhaseScore = score;
            bestPhaseIdx = ph;
          }
        }
        const beatPhaseSec = Number((bestPhaseIdx * 0.01).toFixed(3));
        return { bpm, confidence, beatPeriodSec, beatPhaseSec };
      }

      function computeBeatMatchedTransition(outProfile, inProfile, basePlan, opts = {}) {
        const passthrough = (beatReason, extra = {}) => ({
          ...(basePlan || { active: false, mode: 'degraded', overlapSec: 0, headTrimSec: 0, curve: 'equal-power', degraded: true }),
          beatMatched: false,
          outBpm: extra.outBpm || 0,
          inBpm: extra.inBpm || 0,
          startTempoRatio: 1,
          phaseAdjustSec: 0,
          beatReason
        });
        if (!basePlan || !basePlan.active || basePlan.degraded || basePlan.mode !== 'smart') {
          return passthrough(basePlan?.reason || 'not-smart');
        }
        const beatEnabled = opts.beatMatchEnabled !== undefined
          ? Boolean(opts.beatMatchEnabled)
          : (state.audioFx?.smartBeatMatchEnabled !== false);
        if (!beatEnabled) return passthrough('beatmatch-disabled');

        const bOut = outProfile?.beatTail;
        const bIn = inProfile?.beatHead;
        if (!bOut || !bIn || !bOut.bpm || !bIn.bpm || bOut.confidence < 0.28 || bIn.confidence < 0.28) {
          return passthrough('low-beat-confidence', { outBpm: bOut?.bpm || 0, inBpm: bIn?.bpm || 0 });
        }

        // Resolve musical half/double-time equivalence ONLY when it brings ratio closer to 1.0
        const outBpm = Number(bOut.bpm);
        let effInBpm = Number(bIn.bpm);
        for (const cand of [effInBpm * 2, effInBpm * 0.5]) {
          if (cand >= 60 && cand <= 185 && Math.abs(outBpm / cand - 1) < Math.abs(outBpm / effInBpm - 1)) {
            effInBpm = cand;
          }
        }
        const rawRatio = outBpm / Math.max(1, effInBpm);
        // Hard +-8% pitch-preserving tempo-stretch comfort envelope
        if (!Number.isFinite(rawRatio) || Math.abs(rawRatio - 1.0) > 0.08) {
          return passthrough('bpm-delta-exceeds-8pct', { outBpm, inBpm: Number(effInBpm.toFixed(1)) });
        }

        const startTempoRatio = Number(Math.max(0.92, Math.min(1.08, rawRatio)).toFixed(4));
        const inPeriod = 60 / effInBpm;
        const baseTrim = Number(basePlan.headTrimSec) || 0;
        // Align incoming beat phase onto the next beat transient within <= 0.45s
        const inPhaseAfterTrim = ((Number(bIn.beatPhaseSec) || 0) - baseTrim) % inPeriod;
        const normInPhase = inPhaseAfterTrim < 0 ? inPhaseAfterTrim + inPeriod : inPhaseAfterTrim;
        const phaseAdjustSec = Number(Math.max(0, Math.min(0.45, normInPhase)).toFixed(3));
        const combinedTrim = Number(Math.min(3.8, baseTrim + phaseAdjustSec).toFixed(3));

        return {
          ...basePlan,
          headTrimSec: combinedTrim,
          beatMatched: true,
          outBpm: Number(outBpm.toFixed(1)),
          inBpm: Number(effInBpm.toFixed(1)),
          startTempoRatio,
          phaseAdjustSec,
          beatReason: 'beat-aligned-tempo-glide'
        };
      }

      async function analyzeLocalTrackAudioProfile(rawTrack) {
        if (!rawTrack || !rawTrack.id) return null;
        if (isDsdTrack(rawTrack)) return null;
        const isCloud = Boolean(typeof isCloudSourceTrack === 'function' && isCloudSourceTrack(rawTrack));
        const canUseCachedHead = Boolean(
          isCloud &&
          hasOnlineSources() &&
          !hasNativeAudioBridge() &&
          typeof OnlineBridge !== 'undefined' &&
          typeof OnlineBridge.getCachedHeadBytes === 'function'
        );
        if ((isCloud && !canUseCachedHead) || (!isCloud && rawTrack.isRemote && /^https?:\/\//i.test(String(rawTrack.src || '')))) {
          return null;
        }

        const cacheKey = `${rawTrack.id}|${Number(rawTrack.size) || 0}|${Math.round(Number(rawTrack.duration) || 0)}|${canUseCachedHead ? 'head' : 'local'}`;
        if (trackEdgeProfileCache.has(cacheKey)) {
          const hit = trackEdgeProfileCache.get(cacheKey);
          trackEdgeProfileCache.delete(cacheKey);
          trackEdgeProfileCache.set(cacheKey, hit);
          return hit;
        }
        if (trackEdgeInFlight.has(cacheKey)) return trackEdgeInFlight.get(cacheKey);

        const task = (async () => {
          const Ctx = (typeof window !== 'undefined' && (window.OfflineAudioContext || window.AudioContext || window.webkitAudioContext)) || null;
          if (!Ctx) return null;
          let arrayBuf = null;
          try {
            if (canUseCachedHead) {
              const headBytes = await OnlineBridge.getCachedHeadBytes(rawTrack);
              if (!headBytes || !headBytes.byteLength) return null;
              arrayBuf = headBytes.buffer.slice(headBytes.byteOffset, headBytes.byteOffset + headBytes.byteLength);
            } else {
              const file = await resolveTrackFile(rawTrack, false);
              if (!file || typeof file.arrayBuffer !== 'function') return null;
              // Guard mobile WebView RAM: skip decoding huge uncompressed files (> 64 MiB)
              if (Number(file.size) > 64 * 1024 * 1024) return null;
              arrayBuf = await file.arrayBuffer();
            }
          } catch {
            return null;
          }
          if (!arrayBuf || !arrayBuf.byteLength) return null;
          let decoded = null;
          let tempCtx = null;
          try {
            if (typeof audioCtx !== 'undefined' && audioCtx && typeof audioCtx.decodeAudioData === 'function') {
              decoded = await audioCtx.decodeAudioData(arrayBuf.slice(0));
            } else {
              const AC = window.AudioContext || window.webkitAudioContext;
              if (!AC) return null;
              tempCtx = new AC();
              decoded = await tempCtx.decodeAudioData(arrayBuf.slice(0));
            }
          } catch {
            return null;
          } finally {
            if (tempCtx) { try { await tempCtx.close(); } catch {} }
          }
          if (!decoded || !decoded.length || !decoded.sampleRate) return null;
          const sr = decoded.sampleRate;
          const ch0 = decoded.getChannelData(0);
          const tailLen = Math.min(ch0.length, Math.round(sr * 12));
          const headLen = Math.min(ch0.length, Math.round(sr * 10));
          const tailSlice = ch0.subarray(Math.max(0, ch0.length - tailLen));
          const headSlice = ch0.subarray(0, headLen);
          const profile = analyzeTrackEdgeMetricsFromSamples(tailSlice, headSlice, sr, decoded.duration);
          trackEdgeProfileCache.set(cacheKey, profile);
          while (trackEdgeProfileCache.size > TRACK_EDGE_CACHE_MAX) {
            const oldest = trackEdgeProfileCache.keys().next().value;
            trackEdgeProfileCache.delete(oldest);
          }
          return profile;
        })().catch(() => null).finally(() => { trackEdgeInFlight.delete(cacheKey); });

        trackEdgeInFlight.set(cacheKey, task);
        return task;
      }

      function computeSmartTransitionPlan(outProfile, inProfile, opts = {}) {
        const outTrack = opts.outTrack || null;
        const inTrack = opts.inTrack || null;
        const playMode = opts.playMode || state.playMode;
        const isBackgrounded = Boolean(opts.isBackgrounded);
        const usbOrDsd = opts.usbOrDsd !== undefined ? Boolean(opts.usbOrDsd) : isUsbOrDsdPassthroughActive(outTrack, inTrack);

        if (usbOrDsd) {
          return { active: false, mode: 'bypass', overlapSec: 0, headTrimSec: 0, curve: 'equal-power', degraded: true, reason: 'usb-or-dsd-passthrough' };
        }
        if (playMode === 'one') {
          return { active: false, mode: 'one', overlapSec: 0, headTrimSec: 0, curve: 'equal-power', degraded: true, reason: 'repeat-one' };
        }
        if (opts.onlineEligible === false || (!opts.skipOnlineCheck && !isOnlineSmartTransitionEligible(outTrack, inTrack))) {
          return { active: false, mode: 'degraded', overlapSec: 0, headTrimSec: 0, curve: 'equal-power', degraded: true, reason: 'online-unverified-gate' };
        }
        if (isBackgrounded && !hasNativeAudioBridge()) {
          return { active: false, mode: 'degraded', overlapSec: 0, headTrimSec: 0, curve: 'equal-power', degraded: true, reason: 'background-degrade' };
        }

        const outDur = Number(opts.outDuration || outProfile?.duration || outTrack?.duration || 0);
        const inDur = Number(opts.inDuration || inProfile?.duration || inTrack?.duration || 0);
        if ((outDur > 0 && outDur < 20) || (inDur > 0 && inDur < 15)) {
          return { active: false, mode: 'degraded', overlapSec: 0, headTrimSec: 0, curve: 'equal-power', degraded: true, reason: 'track-too-short' };
        }

        // Safe degradation when acoustic edge profiles are unavailable
        if (!outProfile?.analyzed || !inProfile?.analyzed) {
          const safeCap = (outDur > 0 && inDur > 0) ? Math.min(outDur * 0.18, inDur * 0.18) : 2.2;
          return {
            active: true,
            mode: 'smart',
            overlapSec: Number(Math.max(1.2, Math.min(2.4, safeCap)).toFixed(2)),
            headTrimSec: 0,
            curve: 'equal-power',
            degraded: true,
            reason: 'analysis-unavailable-fallback'
          };
        }

        const tailSil = Math.max(0, Number(outProfile.tailSilenceSec) || 0);
        const headSil = Math.max(0, Number(inProfile.headSilenceSec) || 0);
        const tailDb = Number.isFinite(outProfile.tailRmsDb) ? outProfile.tailRmsDb : -18;
        const headDb = Number.isFinite(inProfile.headRmsDb) ? inProfile.headRmsDb : -18;
        const slope = Number.isFinite(outProfile.tailSlopeDbPerSec) ? outProfile.tailSlopeDbPerSec : 0;

        // Adaptive overlap driven by real acoustic tail decay, silence & loudness contrast
        let overlap = 3.2;
        if (tailSil >= 2.0) overlap += Math.min(2.2, tailSil * 0.65);
        else if (tailSil >= 0.8) overlap += tailSil * 0.45;
        if (slope < -2.2) overlap += Math.min(1.4, Math.abs(slope) * 0.25);
        if (tailDb < -22) overlap += 0.85;
        else if (tailDb > -12 && headDb > -12) overlap -= 1.05; // loud-to-loud: tighter crisp blend
        const loudnessDelta = Math.abs(tailDb - headDb);
        if (loudnessDelta > 6) overlap += Math.min(1.1, (loudnessDelta - 6) * 0.12);

        const headTrimSec = headSil > 0.35 ? Number(Math.min(3.5, headSil - 0.15).toFixed(2)) : 0;
        const durCap = (outDur > 0 && inDur > 0) ? Math.min(outDur * 0.22, inDur * 0.22) : 7.0;
        const clampedOverlap = Number(Math.max(1.5, Math.min(7.0, durCap, overlap)).toFixed(2));

        return {
          active: true,
          mode: 'smart',
          overlapSec: clampedOverlap,
          headTrimSec,
          curve: 'equal-power',
          degraded: false,
          reason: 'acoustic-adaptive'
        };
      }

      const smartTransitionCache = {
        key: '',
        plan: null,
        pendingKey: ''
      };

      async function prepareSmartTransitionForUpcoming() {
        if (getEffectiveTransitionMode() !== 'smart') return null;
        const outId = state.currentTrackId;
        const inId = getUpcomingQueueTrackId();
        if (!outId || !inId || outId === inId) return null;
        const outTrack = state.tracks.find((t) => t.id === outId);
        const inTrack = state.tracks.find((t) => t.id === inId);
        if (!outTrack || !inTrack) return null;
        const key = `${outId}->${inId}|${Number(state.queueRevision) || 1}`;
        if (smartTransitionCache.key === key && smartTransitionCache.plan) return smartTransitionCache.plan;
        if (smartTransitionCache.pendingKey === key) return null;
        smartTransitionCache.pendingKey = key;
        try {
          if (isUsbOrDsdPassthroughActive(outTrack, inTrack) || !isOnlineSmartTransitionEligible(outTrack, inTrack)) {
            const p = computeSmartTransitionPlan(null, null, { outTrack, inTrack });
            smartTransitionCache.key = key;
            smartTransitionCache.plan = p;
            return p;
          }
          const [outProf, inProf] = await Promise.all([
            analyzeLocalTrackAudioProfile(outTrack),
            analyzeLocalTrackAudioProfile(inTrack)
          ]);
          const basePlan = computeSmartTransitionPlan(outProf, inProf, {
            outTrack,
            inTrack,
            outDuration: Number(audio.duration) || Number(outTrack.duration) || 0,
            inDuration: Number(inTrack.duration) || 0,
            isBackgrounded: Boolean(typeof document !== 'undefined' && document.hidden)
          });
          const plan = computeBeatMatchedTransition(outProf, inProf, basePlan, {
            beatMatchEnabled: state.audioFx?.smartBeatMatchEnabled !== false
          });
          smartTransitionCache.key = key;
          smartTransitionCache.plan = plan;
          return plan;
        } finally {
          if (smartTransitionCache.pendingKey === key) smartTransitionCache.pendingKey = '';
        }
      }

      const transitionState = {
        nextToken: 0,
        activeToken: 0,
        committedToken: 0,
        lastHandoffAt: 0,
        lastHandoffTrackId: '',
        armedNativeToken: 0,
        armedNativeQueueRev: 0,
        arming: false,
        inProgress: false,
        mode: 'off',
        fromTrackId: '',
        toTrackId: '',
        queueRevision: 0,
        durationSec: 0,
        startPerf: 0,
        outgoingDeck: null,
        outgoingObjectUrl: null,
        outgoingCleanup: null,
        incomingDeck: null,
        isOnlineDualPath: false,
        timerId: 0,
        coverRafId: 0,
        lastProgress: 0
      };

      function getCoverDissolveElements() {
        return [
          $('np-cover-xfade-rounded'),
          $('np-cover-xfade-vinyl'),
          $('np-cover-xfade-disc'),
          $('np-cover-xfade-motion')
        ].filter(Boolean);
      }

      function clearCoverDissolveOverlay() {
        if (transitionState.coverRafId) {
          try { cancelAnimationFrame(transitionState.coverRafId); } catch {}
          transitionState.coverRafId = 0;
        }
        transitionState.lastProgress = 0;
        for (const el of getCoverDissolveElements()) {
          if (el.classList && typeof el.classList.remove === 'function') {
            el.classList.remove('is-dissolving', 'is-smart-cloud');
          }
          if (el.style && typeof el.style.removeProperty === 'function') {
            el.style.removeProperty('--np-xfade-p');
          }
          try { if (typeof el.removeAttribute === 'function') el.removeAttribute('src'); else el.src = ''; } catch {}
        }
      }

      function updateCoverDissolveProgress(rawProgress) {
        const p = Math.max(0, Math.min(1, Number(rawProgress) || 0));
        transitionState.lastProgress = p;
        const pStr = p.toFixed(4);
        for (const el of getCoverDissolveElements()) {
          if (el.classList && typeof el.classList.contains === 'function' && el.classList.contains('is-dissolving')) {
            if (el.style && typeof el.style.setProperty === 'function') {
              el.style.setProperty('--np-xfade-p', pStr);
            }
          }
        }
      }

      function startCoverDissolveTimeline(prevCover, nextCover, durationSec, token, mode = 'fixed', externalClock = false) {
        clearCoverDissolveOverlay();
        if (!prevCover || !nextCover || prevCover === nextCover) return false;
        const dur = Math.max(0, Number(durationSec) || 0);
        if (dur < 0.25) return false;
        const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced) return false;

        const els = getCoverDissolveElements();
        if (!els.length) return false;
        for (const el of els) {
          el.src = prevCover;
          if (el.style && typeof el.style.setProperty === 'function') {
            el.style.setProperty('--np-xfade-p', '0');
          }
          if (el.classList && typeof el.classList.add === 'function') {
            el.classList.add('is-dissolving');
            if (mode === 'smart') el.classList.add('is-smart-cloud');
          }
        }
        transitionState.lastProgress = 0;
        if (externalClock || typeof requestAnimationFrame !== 'function') {
          return true;
        }
        const startTs = performance.now();
        const durMs = dur * 1000;
        const tick = (nowTs) => {
          if (transitionState.committedToken !== token) {
            clearCoverDissolveOverlay();
            return;
          }
          const p = Math.max(0, Math.min(1, (nowTs - startTs) / durMs));
          updateCoverDissolveProgress(p);
          if (p < 1) {
            transitionState.coverRafId = requestAnimationFrame(tick);
          } else {
            clearCoverDissolveOverlay();
          }
        };
        transitionState.coverRafId = requestAnimationFrame(tick);
        return true;
      }

      function finishActiveTransition(token) {
        if (token && transitionState.activeToken && token !== transitionState.activeToken) return;
        if (transitionState.timerId) {
          clearInterval(transitionState.timerId);
          transitionState.timerId = 0;
        }
        const outDeck = transitionState.outgoingDeck;
        const outUrl = transitionState.outgoingObjectUrl;
        const outCleanup = transitionState.outgoingCleanup;
        const wasOnlineDual = Boolean(transitionState.isOnlineDualPath);
        const inDeck = transitionState.incomingDeck || (typeof activeWebAudioEl !== 'undefined' ? activeWebAudioEl : null);
        transitionState.inProgress = false;
        transitionState.arming = false;
        transitionState.activeToken = 0;
        transitionState.outgoingDeck = null;
        transitionState.outgoingObjectUrl = null;
        transitionState.outgoingCleanup = null;
        transitionState.incomingDeck = null;
        transitionState.isOnlineDualPath = false;
        if (outDeck && outDeck !== inDeck) {
          try { outDeck.pause(); outDeck.playbackRate = state.playbackRate || 1; outDeck.removeAttribute('src'); outDeck.load(); } catch {}
          if (typeof setWebDeckVolume === 'function') setWebDeckVolume(outDeck, 0, 0);
        }
        if (typeof outCleanup === 'function') {
          try { outCleanup(); } catch {}
        }
        if (outUrl && outUrl !== state.activeObjectUrl) {
          try { URL.revokeObjectURL(outUrl); } catch {}
        }
        if (wasOnlineDual && hasOnlineSources() && typeof OnlineBridge !== 'undefined' && typeof OnlineBridge.onOnlineTransitionCommitted === 'function') {
          try { OnlineBridge.onOnlineTransitionCommitted(); } catch {}
        }
        if (inDeck) {
          try { inDeck.playbackRate = state.playbackRate || 1; } catch {}
          if (typeof setWebDeckVolume === 'function') setWebDeckVolume(inDeck, 1, 0.03);
        }
        if (typeof audioFxRuntime !== 'undefined') {
          audioFxRuntime.fadeOutTriggered = false;
          audioFxRuntime.crossFadeFactor = 1;
        }
        clearCoverDissolveOverlay();
      }

      function cancelActiveTransition(reason = '') {
        const hadActive = Boolean(transitionState.inProgress || transitionState.arming || transitionState.coverRafId);
        transitionState.arming = false;
        if (transitionState.timerId) {
          clearInterval(transitionState.timerId);
          transitionState.timerId = 0;
        }
        const outDeck = transitionState.outgoingDeck;
        const outUrl = transitionState.outgoingObjectUrl;
        const outCleanup = transitionState.outgoingCleanup;
        const activeDeck = typeof activeWebAudioEl !== 'undefined' ? activeWebAudioEl : null;
        transitionState.inProgress = false;
        transitionState.activeToken = 0;
        transitionState.outgoingDeck = null;
        transitionState.outgoingObjectUrl = null;
        transitionState.outgoingCleanup = null;
        transitionState.incomingDeck = null;
        transitionState.isOnlineDualPath = false;
        if (outDeck && outDeck !== activeDeck) {
          try { outDeck.pause(); outDeck.playbackRate = state.playbackRate || 1; outDeck.removeAttribute('src'); outDeck.load(); } catch {}
          if (typeof setWebDeckVolume === 'function') setWebDeckVolume(outDeck, 0, 0);
        }
        if (typeof outCleanup === 'function') {
          try { outCleanup(); } catch {}
        }
        if (outUrl && outUrl !== state.activeObjectUrl) {
          try { URL.revokeObjectURL(outUrl); } catch {}
        }
        if (activeDeck) {
          try { activeDeck.playbackRate = state.playbackRate || 1; } catch {}
          if (typeof setWebDeckVolume === 'function') setWebDeckVolume(activeDeck, 1, 0.03);
        }
        if (typeof audioFxRuntime !== 'undefined') {
          const needRestoreGain = audioFxRuntime.fadeOutTriggered || audioFxRuntime.crossFadeFactor < 0.99;
          audioFxRuntime.fadeOutTriggered = false;
          audioFxRuntime.crossFadeFactor = 1;
          if (needRestoreGain && typeof applyMasterGain === 'function' && !hasNativeAudioBridge()) {
            applyMasterGain(0.06);
          }
        }
        if (hadActive || reason) {
          clearCoverDissolveOverlay();
        }
        return hadActive;
      }

      function handleNativeTransitionCancelled() {
        clearCoverDissolveOverlay();
      }

      function onQueueRevisionChanged(newRev) {
        if (transitionState.arming && transitionState.queueRevision !== newRev) {
          transitionState.arming = false;
        }
        if (hasNativeAudioBridge() && transitionState.armedNativeQueueRev && transitionState.armedNativeQueueRev !== newRev) {
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
        }
      }

      function getUpcomingQueueTrackId() {
        if (!state.currentTrackId || !Array.isArray(state.queue) || !state.queue.length) return null;
        if (state.playMode === 'one') return state.currentTrackId;
        if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(state.currentTrackId);
          if (!state.shuffleBag.length) refillShuffleBag(state.currentTrackId);
          return state.shuffleBag[0] || null;
        }
        const curIdx = state.queue.indexOf(state.currentTrackId);
        const nextIdx = curIdx >= 0 ? (curIdx + 1) % state.queue.length : 0;
        return state.queue[nextIdx] || null;
      }

      async function triggerWebLocalCrossfade(overlapSec, opts = {}) {
        if (hasNativeAudioBridge() || transitionState.inProgress || transitionState.arming) return false;
        if (!state.isPlaying || state.sleepStopAfterTrack || state.playMode === 'one') return false;
        if (typeof isLocalWebDeckEl === 'function' && !isLocalWebDeckEl(activeWebAudioEl)) return false;
        const inDeck = typeof audio.getInactiveLocalDeck === 'function' ? audio.getInactiveLocalDeck() : null;
        if (!inDeck) return false;

        const nextId = getUpcomingQueueTrackId();
        if (!nextId || nextId === state.currentTrackId) return false;
        const nextRaw = state.tracks.find((t) => t.id === nextId);
        if (!nextRaw) return false;
        const fromTrackId = state.currentTrackId;
        const fromRaw = state.tracks.find((t) => t.id === fromTrackId);
        const isIncomingCloud = Boolean(typeof isCloudSourceTrack === 'function' && isCloudSourceTrack(nextRaw));
        if (isIncomingCloud) {
          if (!isOnlineSmartTransitionEligible(fromRaw, nextRaw)) return false;
        } else if (nextRaw.isRemote && /^https?:\/\//i.test(String(nextRaw.src || ''))) {
          return false;
        }

        const safeOverlap = Math.max(0.35, Math.min(8.0, Number(overlapSec) || 0));
        const prevCover = fromRaw ? getTrackDisplay(fromRaw).cover : '';
        const outDeck = activeWebAudioEl;
        const outObjUrl = state.activeObjectUrl;
        const outCleanup = state.activeMseCleanup || null;
        const qRev = Number(state.queueRevision) || 1;
        const myLoadSeq = loadSeq;
        const myEpoch = playbackQueueEpoch;
        const token = ++transitionState.nextToken;
        transitionState.arming = true;
        transitionState.queueRevision = qRev;

        let inObjUrl = null;
        let inMseCleanup = null;
        let playableUrl = '';
        try {
          if (isIncomingCloud) {
            const slotName = (typeof rawAudio !== 'undefined' && inDeck === rawAudio) ? 'deck-a' : 'deck-b';
            const onlineDeck = await OnlineBridge.resolveOnlineTransitionDeck(nextRaw, { slot: slotName });
            if (onlineDeck && onlineDeck.ok && onlineDeck.url) {
              playableUrl = onlineDeck.url;
              inMseCleanup = typeof onlineDeck.cleanup === 'function' ? onlineDeck.cleanup : null;
            }
          } else if (nextRaw.src && !/^https?:\/\//i.test(nextRaw.src)) {
            playableUrl = nextRaw.src;
          } else if (nextRaw.isNativeDoc && (nextRaw.nativeUri || nextRaw.nativePath)) {
            const rawUri = await resolveNativeRawFileUri(nextRaw.nativePath, nextRaw.nativeUri || '');
            playableUrl = rawUri && window.Capacitor?.convertFileSrc ? window.Capacitor.convertFileSrc(rawUri) : '';
          } else {
            const resolvedFile = await resolveTrackFile(nextRaw, false);
            if (resolvedFile) {
              inObjUrl = playableUrl = URL.createObjectURL(resolvedFile);
            }
          }
        } catch {
          playableUrl = '';
        }

        const isStillValid = () => Boolean(
          transitionState.arming &&
          myLoadSeq === loadSeq &&
          myEpoch === playbackQueueEpoch &&
          qRev === (Number(state.queueRevision) || 1) &&
          state.currentTrackId === fromTrackId &&
          state.isPlaying &&
          !state.sleepStopAfterTrack &&
          state.playMode !== 'one'
        );

        if (!playableUrl || !isStillValid()) {
          transitionState.arming = false;
          if (typeof inMseCleanup === 'function') { try { inMseCleanup(); } catch {} }
          if (inObjUrl) { try { URL.revokeObjectURL(inObjUrl); } catch {} }
          return false;
        }

        const baseRate = Number(state.playbackRate) || 1;
        const rawTempoRatio = Number(opts.startTempoRatio);
        const useTempoGlide = Boolean(
          opts.beatMatched &&
          Number.isFinite(rawTempoRatio) &&
          rawTempoRatio >= 0.92 &&
          rawTempoRatio <= 1.08 &&
          Math.abs(rawTempoRatio - 1.0) > 0.002
        );
        const startTempoRatio = useTempoGlide ? rawTempoRatio : 1;

        try {
          inDeck.pause();
          inDeck.src = playableUrl;
          // Enforce pitch-preserving time-stretch on both decks during beat-matched glide
          for (const d of [outDeck, inDeck]) {
            if (!d) continue;
            try { d.preservesPitch = true; } catch {}
            try { d.webkitPreservesPitch = true; } catch {}
            try { d.mozPreservesPitch = true; } catch {}
          }
          inDeck.playbackRate = Math.max(0.25, Math.min(2.0, baseRate * startTempoRatio));
          const headTrim = Math.max(0, Math.min(4.0, Number(opts.headTrimSec) || 0));
          if (headTrim > 0.05) {
            try { inDeck.currentTime = headTrim; } catch {}
          }
          if (typeof ensureAudioContext === 'function') ensureAudioContext();
          if (typeof setWebDeckVolume === 'function') {
            setWebDeckVolume(outDeck, 1, 0);
            setWebDeckVolume(inDeck, 0, 0);
          }
          await inDeck.play();
        } catch {
          transitionState.arming = false;
          try { inDeck.pause(); inDeck.removeAttribute('src'); } catch {}
          if (typeof inMseCleanup === 'function') { try { inMseCleanup(); } catch {} }
          if (inObjUrl) { try { URL.revokeObjectURL(inObjUrl); } catch {} }
          return false;
        }

        if (!isStillValid()) {
          transitionState.arming = false;
          try { inDeck.pause(); inDeck.removeAttribute('src'); } catch {}
          if (typeof inMseCleanup === 'function') { try { inMseCleanup(); } catch {} }
          if (inObjUrl) { try { URL.revokeObjectURL(inObjUrl); } catch {} }
          return false;
        }

        // SINGLE ATOMIC HANDOFF: playback deck, trackId, title, lyrics, progress, and cover hand off ONCE
        const remOut = Math.max(0.35, (Number(outDeck.duration) || 0) - (Number(outDeck.currentTime) || 0));
        const actualDur = Math.max(0.35, Math.min(safeOverlap, remOut));
        finalizeLoudnessMeasurement(fromTrackId);
        playbackQueueEpoch++;
        loadSeq++;

        transitionState.arming = false;
        transitionState.inProgress = true;
        transitionState.activeToken = token;
        transitionState.committedToken = token;
        transitionState.lastHandoffAt = Date.now();
        transitionState.lastHandoffTrackId = nextId;
        transitionState.mode = opts.mode || 'fixed';
        transitionState.fromTrackId = fromTrackId;
        transitionState.toTrackId = nextId;
        transitionState.queueRevision = qRev;
        transitionState.durationSec = actualDur;
        transitionState.startPerf = performance.now();
        transitionState.outgoingDeck = outDeck;
        transitionState.outgoingObjectUrl = outObjUrl;
        transitionState.outgoingCleanup = outCleanup;
        transitionState.incomingDeck = inDeck;
        transitionState.isOnlineDualPath = isIncomingCloud;

        audio.promoteCrossfadeDeck(inDeck);
        state.currentTrackId = nextId;
        state.activeObjectUrl = inObjUrl;
        state.activeMseCleanup = inMseCleanup;
        state.isPlaying = true;
        state.consecutivePlayFailures = 0;

        if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(nextId);
          if (state.shuffleBag[0] === nextId) state.shuffleBag.shift();
          else state.shuffleBag = state.shuffleBag.filter((id) => id !== nextId);
          if (state.shuffleBagPlayed[state.shuffleBagPlayed.length - 1] !== nextId) {
            state.shuffleBagPlayed.push(nextId);
            const maxPlayedKeep = Math.max(200, (state.queue || []).length * 2);
            if (state.shuffleBagPlayed.length > maxPlayedKeep) state.shuffleBagPlayed = state.shuffleBagPlayed.slice(-maxPlayedKeep);
          }
        }

        const track = showTrackMetadata(nextRaw, { skipNativeLyricPush: true });
        startCoverDissolveTimeline(prevCover, track.cover, actualDur, token, transitionState.mode, true);

        const nextDur = Number(inDeck.duration) || Number(nextRaw.duration) || 0;
        if ($('np-time-duration') && nextDur > 0) $('np-time-duration').textContent = formatTime(nextDur);
        if (typeof setProgressVisual === 'function') setProgressVisual(0, '00:00');
        if ($('np-progress-slider')) $('np-progress-slider').value = 0;
        if ($('stage-progress-slider')) $('stage-progress-slider').value = 0;
        if (typeof syncActiveLyric === 'function') syncActiveLyric(true);

        audioFxRuntime.fadeOutTriggered = false;
        audioFxRuntime.crossFadeFactor = 1;
        audioFxRuntime.loudnessGain =
          state.audioFx?.loudnessEnabled && Number.isFinite(state.trackLoudness[nextId])
            ? state.trackLoudness[nextId]
            : 1;
        if (typeof applyMasterGain === 'function') applyMasterGain(0.05);
        resetLoudnessAccumulator(nextId);
        recordTrackPlay(nextId);

        if ('mediaSession' in navigator) {
          try {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: track.title,
              artist: track.artist,
              album: track.album,
              artwork: [{ src: track.cover, sizes: '512x512', type: 'image/png' }]
            });
            syncMediaSessionPosition();
            syncMediaSessionHandlers();
          } catch {}
        }

        updatePlayStateUI();
        patchLibraryActiveTrack();
        renderQueue();
        if (state.activeView === 'stats') renderStats();
        saveAppState();

        // Unified audio + cover equal-power clock (~40Hz)
        const durMs = actualDur * 1000;
        transitionState.timerId = setInterval(() => {
          if (!transitionState.inProgress || transitionState.activeToken !== token) {
            clearInterval(transitionState.timerId);
            transitionState.timerId = 0;
            return;
          }
          const p = Math.max(0, Math.min(1, (performance.now() - transitionState.startPerf) / durMs));
          const outGain = Math.cos(p * Math.PI * 0.5);
          const inGain = Math.sin(p * Math.PI * 0.5);
          if (typeof setWebDeckVolume === 'function') {
            setWebDeckVolume(outDeck, outGain, 0.02);
            setWebDeckVolume(inDeck, inGain, 0.02);
          }
          if (useTempoGlide) {
            const s = p * p * (3 - 2 * p);
            const inR = startTempoRatio + (1 - startTempoRatio) * s;
            const outR = 1 + ((1 / startTempoRatio) - 1) * (s * 0.35);
            try { inDeck.playbackRate = Math.max(0.25, Math.min(2.0, baseRate * inR)); } catch {}
            try { outDeck.playbackRate = Math.max(0.25, Math.min(2.0, baseRate * outR)); } catch {}
          }
          updateCoverDissolveProgress(p);
          if (p >= 1) {
            finishActiveTransition(token);
          }
        }, 25);

        return true;
      }

      let nativeNextUpSeq = 0;
      async function syncNativeNextUp() {
        if (!hasNativeAudioBridge() || androidPlaybackInitializing || isUnlistedAndroidSession()) return;
        if (hasAndroidPlaybackService() && !nativeAudioState.active) return;
        const seq = ++nativeNextUpSeq;
        const forTrackId = state.currentTrackId;
        const qRev = Number(state.queueRevision) || 1;
        const postClear = () => {
          nativeAudioState.scheduledNextTrackId = '';
          transitionState.armedNativeToken = 0;
          transitionState.armedNativeQueueRev = 0;
          postNativeAudioMessage({ action: 'setNextUp', forTrackId, trackId: null, queueRevision: qRev, transitionToken: 0 });
        };
        const disableNativeNext = Boolean(
          state.playMode !== 'one' &&
          typeof hasOnlineSources === 'function' && hasOnlineSources() &&
          typeof OnlineBridge !== 'undefined' && typeof OnlineBridge.shouldDisableNativeNextUp === 'function' &&
          OnlineBridge.shouldDisableNativeNextUp()
        );
        if (!state.currentTrackId || !state.queue || !state.queue.length || state.sleepStopAfterTrack || disableNativeNext) {
          syncAndroidQueue();
          postClear();
          return;
        }

        let nextId = null;
        if (state.playMode === 'one') {
          nextId = state.currentTrackId;
        } else if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(state.currentTrackId);
          if (!state.shuffleBag.length) {
            refillShuffleBag(state.currentTrackId);
          }
          nextId = state.shuffleBag[0] || null;
        } else {
          const curIdx = state.queue.indexOf(state.currentTrackId);
          const nextIdx = curIdx >= 0 ? (curIdx + 1) % state.queue.length : 0;
          nextId = state.queue[nextIdx] || null;
        }

        syncAndroidQueue();
        if (!nextId) {
          postClear();
          return;
        }
        const nextRaw = state.tracks.find((t) => t.id === nextId);
        if (!nextRaw) {
          postClear();
          return;
        }

        let nextNativeUrl = '';
        if (hasOnlineSources() && isCloudSourceTrack(nextRaw) && typeof OnlineBridge.prefetchNextNativeTrack === 'function') {
          try {
            nextNativeUrl = await OnlineBridge.prefetchNextNativeTrack(nextRaw);
          } catch {}
        } else if (nextRaw.src && /^https?:\/\//i.test(nextRaw.src)) {
          nextNativeUrl = nextRaw.src;
        } else if (nextRaw.isNativeDoc && (nextRaw.nativeUri || nextRaw.nativePath)) {
          nextNativeUrl = await resolveNativeRawFileUri(nextRaw.nativePath, nextRaw.nativeUri || '');
        }
        if (seq !== nativeNextUpSeq || forTrackId !== state.currentTrackId) return;
        if (!nextNativeUrl) {
          postClear();
          return;
        }

        const disp = getTrackDisplay(nextRaw);
        const parsedNextLyrics = parseLrcText(disp.lrc, disp.tlyric, disp.romalrc, disp.ylrc);
        const loudnessGain =
          state.audioFx?.loudnessEnabled && Number.isFinite(state.trackLoudness[nextRaw.id])
            ? state.trackLoudness[nextRaw.id]
            : 1;

        const transitionToken = ++transitionState.nextToken;
        transitionState.armedNativeToken = transitionToken;
        transitionState.armedNativeQueueRev = qRev;
        const curRawForTx = state.tracks.find((t) => t.id === forTrackId) || null;
        const rawTxMode = getEffectiveTransitionMode();
        const usbOrDsd = isUsbOrDsdPassthroughActive(curRawForTx, nextRaw);
        const isCloudPair = Boolean(
          (curRawForTx && ((typeof isCloudSourceTrack === 'function' && isCloudSourceTrack(curRawForTx)) || (curRawForTx.isRemote && /^https?:\/\//i.test(String(curRawForTx.src || ''))))) ||
          ((typeof isCloudSourceTrack === 'function' && isCloudSourceTrack(nextRaw)) || (nextRaw.isRemote && /^https?:\/\//i.test(String(nextRaw.src || ''))))
        );
        const effectiveTxMode = usbOrDsd ? 'off'
          : (rawTxMode === 'smart' && isCloudPair ? 'gapless' : rawTxMode);
        const nativeFadeEnabled = effectiveTxMode === 'fixed' || effectiveTxMode === 'smart';
        const nativeFadeSecs = effectiveTxMode === 'smart'
          ? 3.2
          : (effectiveTxMode === 'fixed' ? Math.max(0, Math.min(8, Number(state.audioFx?.fadeSecs) || 0)) : 0);
        const nativeGaplessEnabled = effectiveTxMode === 'gapless' || effectiveTxMode === 'smart';

        nativeAudioState.scheduledNextTrackId = nextRaw.id;
        postNativeAudioMessage({
          action: 'setNextUp',
          forTrackId,
          trackId: nextRaw.id,
          transitionToken,
          queueRevision: qRev,
          url: nextNativeUrl,
          title: disp.title || 'FENG MUSIC',
          artist: disp.artist || '',
          album: disp.album || '',
          qualityBadge: getTrackQualityBadge(nextRaw),
          duration: Number(nextRaw.duration) || 0,
          cover: disp.cover || '',
          autoPlay: true,
          resumeTime: 0,
          rate: state.playbackRate || 1,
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
          transitionMode: effectiveTxMode,
          smartBeatMatchEnabled: state.audioFx?.smartBeatMatchEnabled !== false,
          fadeEnabled: nativeFadeEnabled,
          fadeSecs: nativeFadeSecs,
          gaplessEnabled: nativeGaplessEnabled,
          smartHeadTrimSec: 0,
          smartStartTempoRatio: 1,
          loudnessGain,
          lyrics: (parsedNextLyrics || []).map((item) => ({ t: Number(item.time) || 0, text: String(item.text || '') })),
          lyricOffset: Number(state.lyricOffsets[nextRaw.id] || 0),
          pipLyricsEnabled: Boolean(state.diy?.pipLyrics),
          islandLyricsEnabled: true
        });
      }

      function applyFetchedLyricsToTrack(rawTrack, fetched) {
        if (!rawTrack || !fetched) return false;
        if (typeof fetched === 'string') {
          if (fetched.trim()) {
            rawTrack.lrc = fetched;
            rawTrack._lrcBundleLoaded = true;
            return true;
          }
          return false;
        }
        if (typeof fetched === 'object') {
          let ok = false;
          if (fetched.lrc && String(fetched.lrc).trim()) { rawTrack.lrc = String(fetched.lrc); ok = true; }
          if (fetched.tlyric && String(fetched.tlyric).trim()) rawTrack.tlyric = String(fetched.tlyric);
          if (fetched.romalrc && String(fetched.romalrc).trim()) rawTrack.romalrc = String(fetched.romalrc);
          if (fetched.ylrc && String(fetched.ylrc).trim()) { rawTrack.ylrc = String(fetched.ylrc); ok = true; }
          if (ok) rawTrack._lrcBundleLoaded = true;
          return ok;
        }
        return false;
      }

      async function handleNativeAutoAdvanced(payload = {}) {
        if (state.sleepStopAfterTrack) {
          state.sleepStopAfterTrack = false;
          state.isPlaying = false;
          try { audio.pause(); } catch {}
          if ($('sleep-timer-status')) $('sleep-timer-status').textContent = '未开启';
          if ($('np-sleep-badge')) $('np-sleep-badge').classList.add('hidden');
          updatePlayStateUI();
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          showToast('本首已播完，睡眠定时已暂停播放');
          return;
        }
        const nextId = payload.trackId;
        if (!nextId) return;
        const ts = typeof transitionState !== 'undefined' ? transitionState : null;
        const incomingToken = Number(payload.transitionToken) || 0;
        const incomingRev = Number(payload.queueRevision) || 0;
        const currentRev = Number(state.queueRevision) || 1;
        // Strict single-handoff & queue-revision guard: reject duplicate or stale transitions
        if (ts && incomingToken > 0 && incomingToken === ts.committedToken) {
          return;
        }
        if (incomingRev > 0 && currentRev > 0 && incomingRev !== currentRev) {
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          return;
        }
        if (
          ts &&
          state.currentTrackId === nextId &&
          state.playMode !== 'one' &&
          ts.lastHandoffTrackId === nextId &&
          (Date.now() - ts.lastHandoffAt) < 1500
        ) {
          return;
        }
        const rawTrack = state.tracks.find((t) => t.id === nextId);
        if (!rawTrack || (state.queue.length > 0 && !state.queue.includes(nextId))) {
          if (window.FengAndroidBridge?.getPlaybackSnapshot) {
            const snapshot = readAndroidPlayback();
            if (snapshot?.live && snapshot.trackId === nextId) {
              adoptAndroidPlayback(snapshot);
              return;
            }
          }
          try { audio.pause(); } catch {}
          state.isPlaying = false;
          updatePlayStateUI();
          syncNativeNextUp();
          return;
        }

        const commitToken = incomingToken || (ts ? (++ts.nextToken) : 0);
        if (ts) {
          ts.committedToken = commitToken;
          ts.lastHandoffAt = Date.now();
          ts.lastHandoffTrackId = nextId;
        }
        const prevTrackId = state.currentTrackId;
        const prevRawForRadio = prevTrackId ? state.tracks.find((t) => t.id === prevTrackId) : null;
        const prevCover = prevRawForRadio ? getTrackDisplay(prevRawForRadio).cover : '';
        finalizeLoudnessMeasurement(state.currentTrackId);
        const isNowPlaying = payload.isPlaying !== false;
        state.currentTrackId = nextId;
        state.isPlaying = isNowPlaying;
        nativeAudioState.scheduledNextTrackId = '';
        nativeAudioState.currentTime = 0;
        nativeAudioState.lastTimeSyncPerf = performance.now();
        if (hasOnlineSources() && typeof OnlineBridge.onTrackAdvanced === 'function') {
          OnlineBridge.onTrackAdvanced({
            prevTrackId,
            nextTrackId: nextId,
            playedSec: Math.round(Number(prevRawForRadio?.duration) || 0),
            isAutoEnded: true
          });
        }
        // Native auto-advance announces the item before AVPlayer has produced audio.
        // Use the same one-shot progress confirmation as a manual load, even on resume.
        cancelRelinkIntent();
        pendingNativePlaySeq = ++loadSeq;
        pendingNativePlayTrackId = nextId;
        if (payload.fromCache) rawTrack._fromOfflineCache = true;

        if (!state.queue.length) {
          state.queue = getSortedTracks().map((t) => t.id);
          state.queueContext = { type: 'library', id: '', label: '全部曲库' };
        }
        if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(nextId);
          if (state.shuffleBag[0] === nextId) {
            state.shuffleBag.shift();
          } else {
            state.shuffleBag = state.shuffleBag.filter((id) => id !== nextId);
          }
          if (state.shuffleBagPlayed[state.shuffleBagPlayed.length - 1] !== nextId) {
            state.shuffleBagPlayed.push(nextId);
            const maxPlayedKeep = Math.max(200, (state.queue || []).length * 2);
            if (state.shuffleBagPlayed.length > maxPlayedKeep) state.shuffleBagPlayed = state.shuffleBagPlayed.slice(-maxPlayedKeep);
          }
        }

        let track;
        if (typeof showTrackMetadata === 'function') {
          track = showTrackMetadata(rawTrack, { skipNativeLyricPush: true });
        } else {
          track = getTrackDisplay(rawTrack);
          $('mini-cover').src = track.cover;
          $('mini-title').textContent = track.title;
          $('mini-artist').textContent = `${track.artist} · ${track.album}`;
          $('np-title').textContent = track.title;
          $('np-artist').textContent = `${track.artist} · ${track.album}`;
          $('np-cover-img-rounded').src = track.cover;
          $('np-cover-img-vinyl').src = track.cover;
          $('np-cover-img-disc').src = track.cover;
          syncAmbientCoverGlow(track.cover);
          updateAuroraColorsFromCover(track.cover);
          if (typeof syncMotionPosterForTrack === 'function') syncMotionPosterForTrack(rawTrack, track);
          const offset = state.lyricOffsets[nextId] || 0;
          syncLyricOffsetSliderUI(offset);
          state.parsedLyrics = parseLrcText(track.lrc, track.tlyric, track.romalrc, track.ylrc);
          renderLyricsList();
        }
        if (payload.crossfade && typeof startCoverDissolveTimeline === 'function') {
          const xfadeDur = Number(payload.transitionDuration) || Number(state.audioFx?.fadeSecs) || 2;
          const xfadeMode = String(payload.transitionMode || (getEffectiveTransitionMode() === 'smart' ? 'smart' : 'fixed'));
          startCoverDissolveTimeline(prevCover, track.cover, xfadeDur, commitToken, xfadeMode, false);
        } else if (typeof clearCoverDissolveOverlay === 'function') {
          clearCoverDissolveOverlay();
        }
        if (typeof setProgressVisual === 'function') setProgressVisual(0, '00:00');
        if ($('np-progress-slider')) $('np-progress-slider').value = 0;
        if ($('stage-progress-slider')) $('stage-progress-slider').value = 0;
        if (typeof syncActiveLyric === 'function') syncActiveLyric(true);

        if (hasOnlineSources() && isCloudSourceTrack(rawTrack) && (!(rawTrack.lrc || rawTrack.ylrc) || !rawTrack._lrcBundleLoaded) && typeof OnlineBridge.fetchTrackLyrics === 'function') {
          OnlineBridge.fetchTrackLyrics(rawTrack).then((lrcRes) => {
            if (!lrcRes || !applyFetchedLyricsToTrack(rawTrack, lrcRes)) return;
            if (state.currentTrackId === rawTrack.id) {
              const d2 = getTrackDisplay(rawTrack);
              state.parsedLyrics = parseLrcText(d2.lrc, d2.tlyric, d2.romalrc, d2.ylrc);
              renderLyricsList();
              pushNativeLyricsToBridge();
              syncActiveLyric(true);
            }
          }).catch(() => {});
        }

        const dur = Number(payload.duration) || Number(rawTrack.duration) || 0;
        if (dur > 0) {
          nativeAudioState.duration = dur;
          $('np-time-duration').textContent = formatTime(dur);
          if (!rawTrack.duration) {
            rawTrack.duration = dur;
            if (!rawTrack.isRemote && !isCloudSourceTrack(rawTrack)) dbPut('tracks', toStorableTrackRecord(rawTrack)).catch(() => {});
          }
        }

        resetLoudnessAccumulator(nextId);
        updatePlayStateUI();
        patchLibraryActiveTrack();
        renderQueue();
        if (state.activeView === 'stats') renderStats();
        saveAppState();
        syncNativeNextUp();
      }

      let loadSeq = 0;
      let playbackQueueEpoch = 0;
      let pendingNativePlaySeq = 0;
      let pendingNativePlayTrackId = '';
      let confirmedNativePlaySeq = 0;

      function confirmPendingNativeTrackPlay(trackId = '') {
        if (!pendingNativePlaySeq || confirmedNativePlaySeq === pendingNativePlaySeq) return;
        const expectedId = pendingNativePlayTrackId || state.currentTrackId;
        if (trackId && expectedId && trackId !== expectedId) return;
        confirmedNativePlaySeq = pendingNativePlaySeq;
        state.consecutivePlayFailures = 0;
        if (expectedId) {
          recordTrackPlay(expectedId);
          if (state.activeView === 'stats' && typeof renderStats === 'function') renderStats();
        }
      }

      function cancelRelinkIntent() {
        state.pendingRelinkTrackId = null;
        state.relinkIntent = null;
      }

      function invalidatePendingPlaybackLoads() {
        cancelRelinkIntent();
        loadSeq++;
        nativeNextUpSeq++;
        pendingNativePlaySeq = 0;
        pendingNativePlayTrackId = '';
        if (typeof failureSkipTimer !== 'undefined' && failureSkipTimer) {
          clearTimeout(failureSkipTimer);
          failureSkipTimer = null;
        }
      }

      function showTrackMetadata(rawTrack, { skipNativeLyricPush = false } = {}) {
        const trackId = rawTrack.id;
        const track = getTrackDisplay(rawTrack);

        $('mini-cover').src = track.cover;
        $('mini-title').textContent = track.title;
        $('mini-artist').textContent = `${track.artist} · ${track.album}`;

        $('np-title').textContent = track.title;
        $('np-artist').textContent = `${track.artist} · ${track.album}`;
        $('np-cover-img-rounded').src = track.cover;
        $('np-cover-img-vinyl').src = track.cover;
        $('np-cover-img-disc').src = track.cover;
        syncAmbientCoverGlow(track.cover);
        if (
          typeof syncMotionPosterForTrack === 'function' &&
          ((typeof isNowPlayingOpen === 'function' && isNowPlayingOpen()) || (state.libViewMode === 'coverflow' && state.diy?.cfLiveMotionCover !== false))
        ) {
          syncMotionPosterForTrack(rawTrack, track);
        }

        updateAuroraColorsFromCover(track.cover);

        const offset = state.lyricOffsets[trackId] || 0;
        syncLyricOffsetSliderUI(offset);
        state.parsedLyrics = parseLrcText(track.lrc, track.tlyric, track.romalrc, track.ylrc);
        renderLyricsList(skipNativeLyricPush);
        return track;
      }

      function isUnlistedAndroidSession() {
        return Boolean(nativeAudioState.unlistedId && state.currentTrackId === nativeAudioState.unlistedId);
      }

      function readAndroidPlayback(savedState = null) {
        if (!hasAndroidPlaybackService()) return null;
        try {
          const s = JSON.parse(window.FengAndroidBridge.getPlaybackSnapshot());
          if (typeof s?.live !== 'boolean' || typeof s.trackId !== 'string' || !s.trackId) return null;
          if (!s.live && (!state.tracks.some(t => t.id === s.trackId) ||
              Number(savedState?.playbackUpdatedAt) > (Number(s.updatedAt) || 0))) return null;
          const duration = Number.isFinite(s.duration) && s.duration > 0 ? s.duration : 0;
          const position = Number.isFinite(s.currentTime) ? Math.max(0, s.currentTime) : 0;
          return {
            ...s, duration, currentTime: Math.min(position, duration || Infinity),
            playing: s.live && s.playing === true,
            rate: s.rate >= 0.25 && s.rate <= 2 ? Number(s.rate) : 1
          };
        } catch { return null; }
      }

      function restoreAndroidQueue(snapshot) {
        if (['loop', 'shuffle', 'one'].includes(snapshot.mode)) state.playMode = snapshot.mode;
        state.playbackRate = snapshot.rate;
        syncRateSliderUI(snapshot.rate);
        const deadline = Number(snapshot.sleepTimerEnd);
        if (snapshot.live && deadline > Date.now()) {
          setSleepTimer(Math.ceil((deadline - Date.now()) / 60000), true, deadline);
        } else if (snapshot.live && snapshot.stopAfterTrack === true && !state.sleepStopAfterTrack) {
          // Restore the one-track timer without scheduling any playback.
          state.sleepStopAfterTrack = true;
          if ($('sleep-timer-status')) $('sleep-timer-status').textContent = '播完当前歌曲后停止';
          if ($('np-sleep-badge')) {
            $('np-sleep-badge').textContent = '1首';
            $('np-sleep-badge').classList.remove('hidden');
          }
        } else if (snapshot.live && snapshot.stopAfterTrack === false && state.sleepStopAfterTrack) {
          state.sleepStopAfterTrack = false;
          if ($('sleep-timer-status')) $('sleep-timer-status').textContent = '未开启';
          if ($('np-sleep-badge')?.classList?.add) $('np-sleep-badge').classList.add('hidden');
        }
        const valid = new Set(state.tracks.map(t => t.id));
        const ids = Array.isArray(snapshot.queue) ? [...new Set(snapshot.queue.filter(id => valid.has(id)))] : [];
        if (ids.includes(snapshot.trackId)) {
          state.queue = ids;
          if (typeof markQueueMutated === 'function') markQueueMutated();
        }
        if (state.playMode === 'shuffle' && Array.isArray(snapshot.order)) {
          const members = new Set(state.queue);
          const order = [...new Set(snapshot.order.filter(id => members.has(id)))];
          if (order.length === members.size) seekShuffleOrder(snapshot.trackId, order);
        }
      }

      // Reading service state must not issue load/play/pause/seek, or count a
      // second play. A live stream may precede its IndexedDB track record.
      function adoptAndroidPlayback(snapshot, force = false) {
        const { trackId, currentTime, playing, rate } = snapshot;
        const prevTrackId = state.currentTrackId;
        const raw = state.tracks.find(t => t.id === trackId);
        const changed = force || !nativeAudioState.active || state.currentTrackId !== trackId ||
          (raw && isUnlistedAndroidSession());
        if (changed) {
          invalidatePendingPlaybackLoads();
          playbackQueueEpoch++;
          restoreAndroidQueue(snapshot);
          lastAndroidQueue = '';
          nativeAudioState.unlistedId = raw ? '' : trackId;
          nativeAudioState.scheduledNextTrackId = '';
          nativeAudioState.retryRestore = false;
          nativeAudioState.silentRestore = !playing;
          nativeAudioState.src = raw?.nativeUri || '';
          audio.onloadedmetadata = () => {
            if (state.currentTrackId === trackId) $('np-time-duration').textContent = formatTime(audio.duration);
          };
        }
        state.currentTrackId = trackId;
        state.isPlaying = playing;
        Object.assign(nativeAudioState, {
          active: true, paused: !playing, ended: false,
          duration: snapshot.duration || Number(raw?.duration) || 0,
          currentTime, playbackRate: rate, lastTimeSyncPerf: performance.now()
        });
        if (changed) {
          showTrackMetadata(raw || {
            id: trackId, title: snapshot.title || 'FENG MUSIC', artist: snapshot.artist, album: snapshot.album
          });
          resetLoudnessAccumulator(trackId);
          patchLibraryActiveTrack();
          renderQueue();
          updatePlayModeButton();
          if (raw && typeof pushNativeLyricsToBridge === 'function') {
            pushNativeLyricsToBridge();
          }
          if (raw && typeof hasOnlineSources === 'function' && hasOnlineSources() && isCloudSourceTrack(raw)
              && (!(raw.lrc || raw.ylrc) || !raw._lrcBundleLoaded) && typeof OnlineBridge !== 'undefined' && typeof OnlineBridge.fetchTrackLyrics === 'function') {
            OnlineBridge.fetchTrackLyrics(raw).then((lrcRes) => {
              if (!lrcRes || typeof applyFetchedLyricsToTrack !== 'function' || !applyFetchedLyricsToTrack(raw, lrcRes)) return;
              if (state.currentTrackId === raw.id) {
                const d2 = getTrackDisplay(raw);
                state.parsedLyrics = parseLrcText(d2.lrc, d2.tlyric, d2.romalrc, d2.ylrc);
                renderLyricsList();
                if (typeof pushNativeLyricsToBridge === 'function') pushNativeLyricsToBridge();
                if (typeof syncActiveLyric === 'function') syncActiveLyric(true);
              }
            }).catch(() => {});
          }
          if (prevTrackId && prevTrackId !== trackId && typeof hasOnlineSources === 'function' && hasOnlineSources()
              && typeof OnlineBridge !== 'undefined' && typeof OnlineBridge.onTrackAdvanced === 'function') {
            const prevRaw = state.tracks.find(t => t.id === prevTrackId);
            const reason = typeof snapshot.lastTransitionReason === 'string' ? snapshot.lastTransitionReason : '';
            const fromMatches = snapshot.lastTransitionFromTrackId === prevTrackId;
            if (fromMatches && reason === 'auto_ended') {
              OnlineBridge.onTrackAdvanced({
                prevTrackId,
                nextTrackId: trackId,
                playedSec: Math.round(Number(snapshot.lastTransitionPlayedSec) || Number(prevRaw?.duration) || 0),
                isAutoEnded: true
              });
            } else if (fromMatches && (reason === 'manual_next' || reason === 'manual_prev')) {
              OnlineBridge.onTrackAdvanced({
                prevTrackId,
                nextTrackId: trackId,
                playedSec: Math.round(Math.max(0, Number(snapshot.lastTransitionPlayedSec) || 0)),
                isAutoEnded: false
              });
            } else if (fromMatches && reason === 'error_skip') {
              OnlineBridge.onTrackAdvanced({
                prevTrackId,
                nextTrackId: trackId,
                playedSec: 0,
                isAutoEnded: false,
                isAutoSkip: true
              });
            } else {
              // Transition reason cannot be proven to be natural playback completion; keep recommendation feedback neutral.
              OnlineBridge.onTrackAdvanced({
                prevTrackId,
                nextTrackId: trackId,
                playedSec: 0,
                isAutoEnded: false,
                isNeutral: true
              });
            }
          }
          if (raw && typeof syncNativeNextUp === 'function') {
            syncNativeNextUp();
          }
          if (raw) saveAppState();
        }
        $('np-time-duration').textContent = formatTime(audio.duration);
        $('np-time-current').textContent = formatTime(currentTime);
        updatePlayStateUI();
        emitAudioEvent('timeupdate');
      }

      function androidWebReady() {
        if (hasAndroidPlaybackService()) postNativeAudioMessage({ action: 'webReady', trackId: state.currentTrackId || '' });
      }

      // The service may have become active while a cold-start URL was resolving.
      window.__fengAdoptLivePlayback = () => {
        const snapshot = readAndroidPlayback();
        if (snapshot?.live) adoptAndroidPlayback(snapshot, true);
      };

      let pendingTrackLoad = null;
      function resumeAndroidPlayback() {
        if (androidPlaybackInitializing || !hasAndroidPlaybackService()) return;
        try {
          if (pendingTrackLoad || failureSkipTimer) return;
          const snapshot = readAndroidPlayback();
          if (snapshot?.live) adoptAndroidPlayback(snapshot);
        } finally { androidWebReady(); }
      }

      async function loadTrack(trackId, autoPlay = true, resumeTime = 0, isAutoSkip = false, restoreOnly = false, transitionSource = '') {
        const load = pendingTrackLoad = {};
        try {
          return await loadSelectedTrack(trackId, autoPlay, resumeTime, isAutoSkip, restoreOnly, transitionSource);
        } finally {
          if (pendingTrackLoad === load) pendingTrackLoad = null;
        }
      }

      async function loadSelectedTrack(trackId, autoPlay, resumeTime, isAutoSkip, restoreOnly, transitionSource = '') {
        playbackQueueEpoch++;
        cancelActiveTransition('load-track');
        if (!restoreOnly && !isAutoSkip && transitionSource !== 'auto' && typeof hasOnlineSources === 'function' && hasOnlineSources()
            && typeof OnlineBridge !== 'undefined') {
          if (typeof OnlineBridge.onManualTrackSelected === 'function') {
            OnlineBridge.onManualTrackSelected(trackId, { preserveActiveInstance: transitionSource === 'manual_next' });
          } else if (state.queueContext?.type !== 'kugou-radio' && typeof OnlineBridge.onPlaybackQueueChanged === 'function') {
            OnlineBridge.onPlaybackQueueChanged(state.queueContext, state.queue);
          }
        }
        const rawTrack = state.tracks.find((t) => t.id === trackId);
        if (!rawTrack) return;
        if (typeof failureSkipTimer !== 'undefined' && failureSkipTimer) {
          clearTimeout(failureSkipTimer);
          failureSkipTimer = null;
        }
        if (!isAutoSkip) {
          state.consecutivePlayFailures = 0;
        }
        pendingNativePlaySeq = 0;
        pendingNativePlayTrackId = '';
        const mySeq = ++loadSeq;

        cancelRelinkIntent();
        // Keep the last committed track, its clock and its object URL together until
        // the replacement is ready. A superseded request may never publish metadata.
        const commitSelection = (objectUrl = null, skipNativeLyricPush = false) => {
          if (!state.queue.length) {
            state.queue = getSortedTracks().map((t) => t.id);
            state.queueContext = { type: 'library', id: '', label: '全部曲库' };
            if (typeof markQueueMutated === 'function') markQueueMutated();
          } else if (!state.queue.includes(trackId)) {
            const curIdx = state.queue.indexOf(state.currentTrackId);
            state.queue.splice(curIdx >= 0 ? curIdx + 1 : 0, 0, trackId);
            if (typeof markQueueMutated === 'function') markQueueMutated();
          }

          nativeAudioState.unlistedId = '';
          nativeAudioState.retryRestore = false;
          state.currentTrackId = trackId;
          if (state.activeObjectUrl) {
            try { URL.revokeObjectURL(state.activeObjectUrl); } catch {}
          }
          if (typeof state.activeMseCleanup === 'function' && (!objectUrl && !(playableUrl && playableUrl.startsWith('blob:')))) {
            try { state.activeMseCleanup(); } catch {}
            state.activeMseCleanup = null;
          }
          state.activeObjectUrl = objectUrl;
          return showTrackMetadata(rawTrack, { skipNativeLyricPush });
        };
        const restorePreviousGain = () => {
          if (audioFxRuntime.pendingManualFade) {
            audioFxRuntime.pendingManualFade = false;
            audioFxRuntime.crossFadeFactor = 1;
            applyMasterGain(0.12);
          }
        };

        let objectUrl = null;
        let playableUrl = '';
        let nativeRawUrl = '';
        if (hasOnlineSources() && isCloudSourceTrack(rawTrack) && typeof OnlineBridge.resolveTrackForPlayback === 'function') {
          if (restoreOnly && !autoPlay) {
            commitSelection();
            const dur = Number(rawTrack.duration) || 0;
            const safePos = Math.max(0, dur > 0 ? Math.min(Number(resumeTime) || 0, dur) : (Number(resumeTime) || 0));
            nativeAudioState.active = hasNativeAudioBridge();
            nativeAudioState.paused = true;
            nativeAudioState.ended = false;
            nativeAudioState.silentRestore = true;
            nativeAudioState.retryRestore = true;
            nativeAudioState.src = '';
            nativeAudioState.currentTime = safePos;
            nativeAudioState.duration = dur;
            nativeAudioState.playbackRate = state.playbackRate || 1;
            nativeAudioState.lastTimeSyncPerf = performance.now();
            state.isPlaying = false;
            $('np-time-duration').textContent = formatTime(dur);
            $('np-time-current').textContent = formatTime(safePos);
            updatePlayStateUI();
            patchLibraryActiveTrack();
            renderQueue();
            emitAudioEvent('timeupdate');
            return;
          }
          const res = await OnlineBridge.resolveTrackForPlayback(rawTrack, getTrackDisplay(rawTrack), {
            autoPlay,
            isCurrentSeq: () => mySeq === loadSeq
          });
          if (mySeq !== loadSeq) return;
          if (!res?.ok || !res.playableUrl) {
            restorePreviousGain();
            if (autoPlay && res?.error) {
              if (state.currentTrackId && rawTrack.id !== state.currentTrackId && !state.queue.includes(rawTrack.id)) {
                showToast(res.error);
              } else {
                handlePlaybackFailure(rawTrack, res.error);
              }
            }
            return;
          }
          playableUrl = res.playableUrl || '';
          nativeRawUrl = res.nativeRawUrl || '';
        } else if (rawTrack.src) {
          playableUrl = rawTrack.src;
          if (/^https?:\/\//i.test(rawTrack.src)) nativeRawUrl = rawTrack.src;
        } else if (rawTrack.isNativeDoc && (rawTrack.nativeUri || rawTrack.nativePath)) {
          nativeRawUrl = await resolveNativeRawFileUri(rawTrack.nativePath, rawTrack.nativeUri || '');
          if (mySeq !== loadSeq) return;
          playableUrl = nativeRawUrl ? window.Capacitor.convertFileSrc(nativeRawUrl) : '';
          if (!playableUrl && autoPlay) {
            restorePreviousGain();
            showToast('未找到该音频文件，请重新选择文件夹授权');
            return;
          }
        } else {
          const resolvedFile = await resolveTrackFile(rawTrack, autoPlay);
          if (mySeq !== loadSeq) return;
          if (resolvedFile) {
            objectUrl = playableUrl = URL.createObjectURL(resolvedFile);
          } else if (autoPlay) {
            restorePreviousGain();
            state.pendingRelinkTrackId = rawTrack.id;
            state.relinkIntent = { seq: mySeq, epoch: playbackQueueEpoch };
            showToast('iOS 浏览器重启后需重新选定原文件以授权读取');
            $('relink-file-input').click();
            return;
          }
        }

        if (mySeq !== loadSeq || (!playableUrl && !restoreOnly)) {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          return;
        }
        const useNativeBridge = hasNativeAudioBridge() && Boolean(nativeRawUrl);
        const track = commitSelection(objectUrl, useNativeBridge);
        audio.onloadedmetadata = async () => {
          if (mySeq !== loadSeq) return;
          // Android already applied the requested rate and initial seek at
          // prepare time. A second seek here can rewind a resumed player.
          const androidPrepared = hasAndroidPlaybackService() && nativeAudioState.active;
          if (!androidPrepared) audio.playbackRate = state.playbackRate || 1;
          $('np-time-duration').textContent = formatTime(audio.duration);
          if (androidPrepared && !autoPlay) {
            $('np-time-current').textContent = formatTime(audio.currentTime);
            emitAudioEvent('timeupdate');
          }
          if (!rawTrack.duration && Number.isFinite(audio.duration)) {
            rawTrack.duration = audio.duration;
            if (!rawTrack.isRemote && !isCloudSourceTrack(rawTrack)) await dbPut('tracks', toStorableTrackRecord(rawTrack));
            patchLibraryActiveTrack();
          }
          if (mySeq !== loadSeq) return;
          if (!androidPrepared && resumeTime > 0 && resumeTime < audio.duration - 1) {
            audio.currentTime = resumeTime;
          }
          syncMediaSessionPosition();
          syncMediaSessionHandlers();
        };

        if (useNativeBridge) {
          audio.playbackRate = state.playbackRate || 1;
          audio.loadNative(nativeRawUrl, track, autoPlay, resumeTime, restoreOnly);
          syncNativeNextUp();
        } else {
          if (playableUrl) {
            audio.src = playableUrl;
          } else {
            audio.removeAttribute('src');
            // A cold local restore may need permission on the first user gesture.
            nativeAudioState.retryRestore = true;
            nativeAudioState.paused = true;
            nativeAudioState.currentTime = Number(resumeTime) || 0;
            nativeAudioState.duration = Number(rawTrack.duration) || 0;
            nativeAudioState.src = '';
          }
          audio.playbackRate = state.playbackRate || 1;
        }

        if (!useNativeBridge && !hasNativeAudioBridge() && 'mediaSession' in navigator) {
          try {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: track.title,
              artist: track.artist,
              album: track.album,
              artwork: [{ src: track.cover, sizes: '512x512', type: 'image/png' }]
            });
            syncMediaSessionHandlers();
          } catch {}
        }

        audioFxRuntime.fadeOutTriggered = false;
        audioFxRuntime.sleepFadeFactor = 1;
        resetLoudnessAccumulator(trackId);
        if (!useNativeBridge) {
          if (typeof isLocalWebDeckEl === 'function' ? isLocalWebDeckEl(activeWebAudioEl) : activeWebAudioEl === rawAudio) {
            ensureAudioContext();
            applyEqNodeGains();
            applySpatialReverb();
          }
          audioFxRuntime.loudnessGain =
            state.audioFx.loudnessEnabled && Number.isFinite(state.trackLoudness[trackId])
              ? state.trackLoudness[trackId]
              : 1;
          const shouldFadeIn = Boolean(autoPlay && state.audioFx.fadeEnabled && state.audioFx.fadeSecs > 0);
          if (shouldFadeIn) {
            audioFxRuntime.crossFadeFactor = 0;
            applyMasterGain(0.01);
          } else {
            audioFxRuntime.crossFadeFactor = 1;
            applyMasterGain(0.05);
          }
        }

        if (autoPlay) {
          try {
            if (!useNativeBridge) {
              await audio.play();
              if (mySeq !== loadSeq) return;
              state.isPlaying = true;
              state.consecutivePlayFailures = 0;
              recordTrackPlay(track.id);
              if (state.audioFx.fadeEnabled && state.audioFx.fadeSecs > 0) {
                const fadeInDur = audioFxRuntime.pendingManualFade ? 0.3 : state.audioFx.fadeSecs;
                audioFxRuntime.pendingManualFade = false;
                audioFxRuntime.crossFadeFactor = 1;
                applyMasterGain(fadeInDur);
              }
            } else {
              // Defer failure-counter reset & play-count recording until native emits play/playing/timeupdate
              pendingNativePlaySeq = mySeq;
              pendingNativePlayTrackId = track.id;
              confirmedNativePlaySeq = 0;
              state.isPlaying = true;
            }
          } catch (err) {
            if (mySeq !== loadSeq) return;
            state.isPlaying = false;
            const errName = err && err.name ? err.name : '';
            if (errName !== 'NotAllowedError' && errName !== 'AbortError') {
              handlePlaybackFailure(rawTrack);
            }
          }
        } else {
          state.isPlaying = false;
        }
        if (mySeq !== loadSeq) return;

        updatePlayStateUI();
        patchLibraryActiveTrack();
        renderQueue();
        if (state.activeView === 'stats') renderStats();
        saveAppState();
      }

      async function togglePlayPause() {
        cancelRelinkIntent();
        if (!state.tracks.length) {
          showToast('曲库为空，请先导入本地音乐或搜索在线歌曲');
          return;
        }
        if (!state.currentTrackId) {
          await loadTrack(state.tracks[0].id, true);
          return;
        }
        if (audio.paused) {
          try {
            await audio.play();
            state.isPlaying = !audio.paused;
          } catch {
            state.isPlaying = false;
          }
        } else {
          audio.pause();
          state.isPlaying = false;
        }
        updatePlayStateUI();
        patchLibraryActiveTrack();
      }

      function shuffleArray(arr) {
        const out = [...(arr || [])];
        for (let i = out.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
      }

      function getTrackArtistKey(trackId, trackMap = null) {
        const raw = trackMap ? trackMap.get(trackId) : state.tracks.find((t) => t.id === trackId);
        if (!raw) return '';
        const disp = getTrackDisplay(raw);
        return String(disp.artist || '')
          .split(/[\/、,&，]|(?:\s+feat\.?\s+)|(?:\s+ft\.?\s+)/i)[0]
          .toLowerCase()
          .trim();
      }

      // Smart Fisher-Yates shuffle:
      // 1) Cross-cycle anti-repeat: avoids putting recently played tracks at the start of a new cycle
      // 2) Artist anti-clustering: spreads adjacent tracks by the same artist apart when alternatives exist
      function smartShuffleIds(ids, avoidLeadingIds = [], prevArtist = '') {
        const unique = [...new Set((ids || []).filter(Boolean))];
        if (unique.length <= 1) return unique;
        const out = shuffleArray(unique);

        // 1. Push recently-played tracks out of leading slots
        if (avoidLeadingIds && avoidLeadingIds.length && out.length > 2) {
          const avoidSet = new Set(avoidLeadingIds);
          const leadSlots = Math.min(avoidLeadingIds.length, Math.max(1, Math.floor(out.length / 3)));
          for (let i = 0; i < leadSlots; i++) {
            if (!avoidSet.has(out[i])) continue;
            // Pick a random non-avoid candidate from the back half
            const startSearch = Math.max(leadSlots, Math.floor(out.length / 2));
            let swapIdx = -1;
            for (let k = startSearch; k < out.length; k++) {
              if (!avoidSet.has(out[k])) { swapIdx = k; break; }
            }
            if (swapIdx === -1) {
              for (let k = leadSlots; k < startSearch; k++) {
                if (!avoidSet.has(out[k])) { swapIdx = k; break; }
              }
            }
            if (swapIdx > i) {
              [out[i], out[swapIdx]] = [out[swapIdx], out[i]];
            }
          }
        }

        // 2. Break up consecutive tracks by the exact same primary artist in strict O(N) time
        if (out.length >= 3) {
          const trackById = new Map(state.tracks.map((t) => [t.id, t]));
          const artistCache = new Map();
          const remainingByArtist = new Map();
          const artistOf = (id) => {
            if (!artistCache.has(id)) artistCache.set(id, getTrackArtistKey(id, trackById));
            return artistCache.get(id);
          };
          for (let i = 0; i < out.length; i++) {
            const a = artistOf(out[i]);
            remainingByArtist.set(a, (remainingByArtist.get(a) || 0) + 1);
          }
          if (remainingByArtist.size > 1) {
            const normPrev = String(prevArtist || '').toLowerCase().trim();
            if (normPrev && normPrev !== '未知歌手' && artistOf(out[0]) === normPrev) {
              const alt = out.findIndex((id, idx) => idx > 0 && artistOf(id) !== normPrev);
              if (alt > 0) [out[0], out[alt]] = [out[alt], out[0]];
            }
            const decrement = (a) => {
              const next = (remainingByArtist.get(a) || 1) - 1;
              if (next <= 0) remainingByArtist.delete(a);
              else remainingByArtist.set(a, next);
            };
            decrement(artistOf(out[0]));
            const nextDiffCursor = new Map();
            for (let i = 1; i < out.length - 1; i++) {
              const remainingTotal = out.length - i;
              const prevA = artistOf(out[i - 1]);
              const curA = artistOf(out[i]);
              if (curA && curA !== '未知歌手' && curA === prevA) {
                const sameLeft = remainingByArtist.get(prevA) || 0;
                if (sameLeft >= remainingTotal) break;
                let j = Math.max(i + 1, nextDiffCursor.get(prevA) || 0);
                while (j < out.length && artistOf(out[j]) === prevA) j++;
                nextDiffCursor.set(prevA, j + 1);
                if (j < out.length) {
                  [out[i], out[j]] = [out[j], out[i]];
                }
              }
              decrement(artistOf(out[i]));
            }
          }
        }
        return out;
      }

      function refillShuffleBag(currentId = state.currentTrackId) {
        const q = (state.queue || []).filter(Boolean);
        if (q.length <= 1) {
          state.shuffleBag = [];
          return;
        }
        const recentCount = Math.min(3, Math.max(1, Math.floor(q.length / 3)));
        const recent = (state.shuffleBagPlayed || []).slice(-recentCount);
        if (currentId && !recent.includes(currentId)) recent.push(currentId);
        const prevArtist = currentId ? getTrackArtistKey(currentId) : '';
        const candidates = q.filter((id) => id !== currentId);
        const fresh = smartShuffleIds(candidates, recent, prevArtist);
        // After a full cycle, keep currentId in history and make sure it can re-enter after the rest
        state.shuffleBag = currentId && q.includes(currentId) ? [...fresh, currentId] : fresh;
        // Trim played history to avoid unbounded growth while preserving playPrev()
        const keep = Math.max(120, q.length);
        if (state.shuffleBagPlayed.length > keep) {
          state.shuffleBagPlayed = state.shuffleBagPlayed.slice(-keep);
        }
      }

      // Incremental set-based shuffle bag sync:
      // Adding or removing tracks from queue NEVER nukes your shuffle cycle or played history!
      function syncShuffleBag(currentId = state.currentTrackId) {
        const q = (state.queue || []).filter(Boolean);
        const qSet = new Set(q);

        // 1. Prune removed tracks & deduplicate
        const seenBag = new Set();
        state.shuffleBag = (state.shuffleBag || []).filter((id) => {
          if (!qSet.has(id) || seenBag.has(id)) return false;
          seenBag.add(id);
          return true;
        });
        state.shuffleBagPlayed = (state.shuffleBagPlayed || []).filter((id) => qSet.has(id));

        // 2. Ensure currentId is tracked as played (not sitting at front of upcoming bag)
        if (currentId && qSet.has(currentId)) {
          if (state.shuffleBag.length > 0 && state.shuffleBag[0] === currentId) {
            state.shuffleBag.shift();
            seenBag.delete(currentId);
          }
          if (!state.shuffleBagPlayed.length) {
            state.shuffleBagPlayed = [currentId];
          }
        }

        // 3. Find tracks in queue that are neither in upcoming bag nor in played history
        const playedSet = new Set(state.shuffleBagPlayed);
        const missing = q.filter((id) => id !== currentId && !seenBag.has(id) && !playedSet.has(id));
        if (missing.length) {
          if (!state.shuffleBag.length && state.shuffleBagPlayed.length <= 1) {
            // Fresh initialization of shuffle bag
            const prevArtist = currentId ? getTrackArtistKey(currentId) : '';
            state.shuffleBag = smartShuffleIds(missing, currentId ? [currentId] : [], prevArtist);
          } else {
            // Incrementally weave newly added tracks into random positions after the immediate next track
            // (preserves Gapless preloaded next track & any user-pinned Play Next track at index 0)
            const shuffledMissing = shuffleArray(missing);
            for (const id of shuffledMissing) {
              const pos = state.shuffleBag.length > 0
                ? 1 + Math.floor(Math.random() * state.shuffleBag.length)
                : 0;
              state.shuffleBag.splice(pos, 0, id);
            }
          }
        }
        state.shuffleBagSignature = q.join(',');
      }

      function seekShuffleOrder(trackId, order = getEffectiveQueueOrder()) {
        const index = order.indexOf(trackId);
        if (index < 0) return;
        state.shuffleBagPlayed = order.slice(0, index + 1);
        state.shuffleBag = order.slice(index + 1);
        state.shuffleBagSignature = state.queue.join(',');
      }

      function setPlaybackQueue(ids, context = null, options = {}) {
        playbackQueueEpoch++;
        if (typeof markQueueMutated === 'function') markQueueMutated();
        const cleanIds = [...new Set((ids || []).filter(Boolean))];
        // Selecting a row of the same playlist should not start a new shuffle cycle.
        if (options.currentId && !options.startShuffled && !options.playMode &&
            state.playMode === 'shuffle' && context?.type === 'playlist' && context.id &&
            state.queueContext?.type === 'playlist' && state.queueContext.id === context.id &&
            cleanIds.length === state.queue.length && cleanIds.includes(options.currentId)) {
          const members = new Set(state.queue);
          if (cleanIds.every(id => members.has(id))) {
            seekShuffleOrder(options.currentId);
            state.queue = cleanIds;
            state.shuffleBagSignature = cleanIds.join(',');
            state.queueContext.label = context.label || '';
            return options.currentId;
          }
        }
        state.queue = cleanIds;
        if (context && typeof context === 'object') {
          state.queueContext = {
            type: context.type || 'custom',
            id: context.id || '',
            label: context.label || ''
          };
        }
        state.shuffleBagSignature = cleanIds.join(',');

        if (options.startShuffled) {
          const shuffled = smartShuffleIds(cleanIds);
          state.playMode = 'shuffle';
          // Keep original playlist order in state.queue (so switching back to loop restores order!),
          // and put the smart-shuffled sequence directly into shuffleBag (ZERO double-shuffling!)
          const firstId = shuffled[0] || null;
          state.shuffleBagPlayed = firstId ? [firstId] : [];
          state.shuffleBag = shuffled.slice(1);
          updatePlayModeButton();
          if (hasOnlineSources() && typeof OnlineBridge.onPlaybackQueueChanged === 'function') {
            OnlineBridge.onPlaybackQueueChanged(state.queueContext, state.queue);
          }
          return firstId;
        }

        if (options.playMode) {
          state.playMode = options.playMode;
        }
        const curId = options.currentId || null;
        if (state.playMode === 'shuffle') {
          const prevArtist = curId ? getTrackArtistKey(curId) : '';
          state.shuffleBagPlayed = curId ? [curId] : [];
          state.shuffleBag = smartShuffleIds(cleanIds.filter((id) => id !== curId), curId ? [curId] : [], prevArtist);
        } else {
          state.shuffleBag = [];
          state.shuffleBagPlayed = curId ? [curId] : [];
        }
        updatePlayModeButton();
        if (hasOnlineSources() && typeof OnlineBridge.onPlaybackQueueChanged === 'function') {
          OnlineBridge.onPlaybackQueueChanged(state.queueContext, state.queue);
        }
        return curId || cleanIds[0] || null;
      }

      function refreshLibraryQueueIfAppropriate() {
        if (hasOnlineSources()) OnlineBridge.invalidateLibraryGroups();
        const sortedIds = getSortedTracks().map((t) => t.id);
        const ctxType = state.queueContext?.type || 'library';
        if (!state.queue.length || ctxType === 'library') {
          state.queue = sortedIds;
          state.queueContext = { type: 'library', id: '', label: '全部曲库' };
          if (typeof markQueueMutated === 'function') markQueueMutated();
          if (state.playMode === 'shuffle') {
            syncShuffleBag(state.currentTrackId);
          }
        } else {
          // User is playing a playlist / album / artist / cloud queue: preserve it!
          const validSet = new Set(state.tracks.map((t) => t.id));
          state.queue = state.queue.filter((id) => validSet.has(id));
          if (typeof markQueueMutated === 'function') markQueueMutated();
          if (state.playMode === 'shuffle') {
            syncShuffleBag(state.currentTrackId);
          }
        }
        if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
        else syncAndroidQueue();
      }

      // Native gapless playback can preload the next cycle before the last row finishes.
      function completedShuffleOrder() {
        const count = state.queue.length;
        if (!count || state.shuffleBag.length !== count ||
            state.shuffleBag[count - 1] !== state.currentTrackId) return null;
        const cycle = state.shuffleBagPlayed.slice(-count);
        return cycle[count - 1] === state.currentTrackId && new Set(cycle).size === count ? cycle : null;
      }

      // Returns queue IDs in actual upcoming playback order (WYSIWYG in Queue Drawer)
      function getEffectiveQueueOrder() {
        if (state.playMode !== 'shuffle' || state.queue.length <= 1) {
          return [...state.queue];
        }
        syncShuffleBag(state.currentTrackId);
        const qSet = new Set(state.queue);
        const curId = state.currentTrackId && qSet.has(state.currentTrackId) ? state.currentTrackId : null;
        const result = [];
        const seen = new Set();
        const add = (id) => {
          if (id && qSet.has(id) && !seen.has(id)) {
            seen.add(id);
            result.push(id);
          }
        };
        const finished = completedShuffleOrder();
        if (finished) return finished;
        // Only show played tracks that are NOT already scheduled in the upcoming shuffleBag
        // (guarantees every upcoming track—including Cycle 2 & Play Next—appears right after curId!)
        const upcomingSet = new Set((state.shuffleBag || []).filter((id) => id !== curId && qSet.has(id)));
        const played = (state.shuffleBagPlayed || []).filter((id) => id !== curId && qSet.has(id) && !upcomingSet.has(id));
        const uniquePlayed = [];
        const seenP = new Set();
        for (let i = played.length - 1; i >= 0; i--) {
          if (!seenP.has(played[i])) {
            seenP.add(played[i]);
            uniquePlayed.push(played[i]);
          }
        }
        uniquePlayed.reverse();
        for (const id of uniquePlayed) add(id);
        if (curId) add(curId);
        for (const id of (state.shuffleBag || [])) add(id);
        for (const id of state.queue) add(id);
        return result;
      }

      let failureSkipTimer = null;
      function handlePlaybackFailure(rawTrack, customMsg = '') {
        if (hasOnlineSources() && typeof OnlineBridge.tryRecoverPlaybackFailure === 'function' && OnlineBridge.tryRecoverPlaybackFailure(rawTrack)) {
          return;
        }
        const failSeq = loadSeq;
        pendingNativePlaySeq = 0;
        pendingNativePlayTrackId = '';
        const title = rawTrack ? getTrackDisplay(rawTrack).title : '当前曲目';
        state.isPlaying = false;
        updatePlayStateUI();
        state.consecutivePlayFailures = (state.consecutivePlayFailures || 0) + 1;
        if (state.consecutivePlayFailures >= 3) {
          if (failureSkipTimer) {
            clearTimeout(failureSkipTimer);
            failureSkipTimer = null;
          }
          showToast(customMsg || `连续 ${state.consecutivePlayFailures} 首无法播放（${title}），已停止自动跳过`);
          return;
        }
        showToast(`无法播放：${title}，已自动跳过`);
        if (state.queue.length > 1) {
          clearTimeout(failureSkipTimer);
          failureSkipTimer = setTimeout(() => {
            failureSkipTimer = null;
            if (failSeq !== loadSeq) return;
            playNext(false, true, rawTrack?.id);
          }, 360);
        }
      }

      async function quickManualFadeOutIfNeeded() {
        if (!hasNativeAudioBridge() && state.audioFx.fadeEnabled && state.audioFx.fadeSecs > 0 && state.isPlaying && !transitionState.inProgress) {
          const myEpoch = playbackQueueEpoch;
          audioFxRuntime.pendingManualFade = true;
          audioFxRuntime.crossFadeFactor = 0;
          applyMasterGain(0.24);
          await new Promise((r) => setTimeout(r, 250));
          if (playbackQueueEpoch !== myEpoch) {
            audioFxRuntime.pendingManualFade = false;
            audioFxRuntime.crossFadeFactor = 1;
            applyMasterGain(0.06);
          }
        }
      }

      async function playNext(manual = true, isAutoSkip = false, failedId = null) {
        if (!state.queue.length) return;
        const entryEpoch = playbackQueueEpoch;
        const prevTrackId = state.currentTrackId;
        const prevPlayedSec = Math.round(Number(audio.currentTime) || 0);
        const isNaturalEnd = !manual && !isAutoSkip;
        finalizeLoudnessMeasurement(state.currentTrackId);
        if (isNaturalEnd && state.playMode === 'one') {
          try {
            audio.currentTime = 0;
            await audio.play();
            state.isPlaying = true;
            recordTrackPlay(state.currentTrackId);
            updatePlayStateUI();
            if (state.activeView === 'stats') renderStats();
            saveAppState();
          } catch {
            state.isPlaying = false;
            updatePlayStateUI();
          }
          return;
        }
        if (manual) {
          await quickManualFadeOutIfNeeded();
          if (playbackQueueEpoch !== entryEpoch || state.currentTrackId !== prevTrackId) return;
        }
        if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(state.currentTrackId);
          if (!state.shuffleBag.length) {
            refillShuffleBag(state.currentTrackId);
          }
          const pick = state.shuffleBag.shift();
          if (pick) {
            if (state.shuffleBagPlayed[state.shuffleBagPlayed.length - 1] !== pick) {
              state.shuffleBagPlayed.push(pick);
              const maxPlayedKeep = Math.max(200, (state.queue || []).length * 2);
              if (state.shuffleBagPlayed.length > maxPlayedKeep) {
                state.shuffleBagPlayed = state.shuffleBagPlayed.slice(-maxPlayedKeep);
              }
            }
            await loadTrack(pick, true, 0, isAutoSkip, false, isNaturalEnd ? 'auto' : (manual ? 'manual_next' : ''));
            if (state.currentTrackId !== pick || playbackQueueEpoch !== entryEpoch + 1) return;
            if (hasOnlineSources() && typeof OnlineBridge.onTrackAdvanced === 'function') {
              OnlineBridge.onTrackAdvanced({
                prevTrackId,
                nextTrackId: pick,
                playedSec: prevPlayedSec,
                isAutoEnded: isNaturalEnd,
                isAutoSkip
              });
            }
            saveAppState();
            return;
          }
        }
        let radioReplenished = false;
        // URL resolution can fail before the candidate becomes the active track.
        const skipFrom = failedId && state.queue.includes(failedId) ? failedId : state.currentTrackId;
        let curIdx = state.queue.indexOf(skipFrom);
        if (
          hasOnlineSources() &&
          curIdx >= state.queue.length - 1 &&
          typeof OnlineBridge.ensureRadioNextReady === 'function'
        ) {
          const tailRes = await OnlineBridge.ensureRadioNextReady(prevTrackId, prevPlayedSec, isNaturalEnd, isAutoSkip);
          // Abort if user switched track or playlist while awaiting async queue replenish
          if (playbackQueueEpoch !== entryEpoch || state.currentTrackId !== prevTrackId) return;
          const tailStatus = tailRes && typeof tailRes === 'object'
            ? String(tailRes.status || 'passthrough')
            : (tailRes === true ? 'replenished' : 'passthrough');
          if (tailStatus === 'exhausted' || tailStatus === 'error') {
            try { audio.pause(); } catch {}
            state.isPlaying = false;
            updatePlayStateUI();
            if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
            saveAppState();
            return;
          }
          radioReplenished = tailStatus === 'replenished';
          curIdx = state.queue.indexOf(skipFrom);
        }
        const nextIdx = curIdx >= 0 ? (curIdx + 1) % state.queue.length : 0;
        const nextId = state.queue[nextIdx];
        await loadTrack(nextId, true, 0, isAutoSkip, false, isNaturalEnd ? 'auto' : (manual ? 'manual_next' : ''));
        if (state.currentTrackId !== nextId || playbackQueueEpoch !== entryEpoch + 1) return;
        if (!radioReplenished && hasOnlineSources() && typeof OnlineBridge.onTrackAdvanced === 'function') {
          OnlineBridge.onTrackAdvanced({
            prevTrackId,
            nextTrackId: nextId,
            playedSec: prevPlayedSec,
            isAutoEnded: isNaturalEnd,
            isAutoSkip
          });
        }
        saveAppState();
      }

      async function playPrev() {
        if (!state.queue.length) return;
        if ((audio.currentTime || 0) > 4) {
          audio.currentTime = 0;
          return;
        }
        await quickManualFadeOutIfNeeded();
        if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(state.currentTrackId);
          // Going back cancels the preload, so Next returns to this same last row.
          if (completedShuffleOrder()) state.shuffleBag = [];
          // Pop current track back onto front of shuffleBag so clicking Next returns to it
          while (state.shuffleBagPlayed.length > 1) {
            const cur = state.shuffleBagPlayed.pop();
            if (cur && state.queue.includes(cur)) {
              state.shuffleBag = [cur, ...state.shuffleBag.filter((id) => id !== cur)];
            }
            const prevId = state.shuffleBagPlayed[state.shuffleBagPlayed.length - 1];
            if (prevId && prevId !== state.currentTrackId && state.queue.includes(prevId)) {
              await loadTrack(prevId, true);
              saveAppState();
              return;
            }
          }
          // At the very start of shuffle history: pull from the tail of shuffleBag so Prev always works
          if (state.shuffleBag.length) {
            const cur = state.currentTrackId;
            if (cur && state.queue.includes(cur)) {
              state.shuffleBag = [cur, ...state.shuffleBag.filter((id) => id !== cur)];
            }
            const tailId = state.shuffleBag.pop();
            if (tailId) {
              state.shuffleBagPlayed = [tailId];
              await loadTrack(tailId, true);
              saveAppState();
              return;
            }
          }
        }
        const curIdx = state.queue.indexOf(state.currentTrackId);
        const prevIdx = curIdx > 0 ? curIdx - 1 : state.queue.length - 1;
        await loadTrack(state.queue[prevIdx], true);
        saveAppState();
      }

      function updatePlayModeButton() {
        if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
        const btn = $('btn-np-mode');
        if (state.playMode === 'loop') {
          btn.title = '列表循环';
          btn.innerHTML = `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>`;
        } else if (state.playMode === 'one') {
          btn.title = '单曲循环';
          btn.innerHTML = `<svg class="w-5 h-5 text-sky-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/><text x="12" y="15" text-anchor="middle" font-size="8" fill="currentColor" stroke="none" font-weight="700">1</text></svg>`;
        } else {
          btn.title = '随机循环';
          btn.innerHTML = `<svg class="w-5 h-5 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>`;
        }
      }

