      // =========================================================================
      // DIY APPEARANCE ENGINE
      // =========================================================================
      let lastAppliedOrientMode = null;
      function applyNativeOrientationMode(mode, force = false) {
        const m = (mode === 'portrait' || mode === 'landscape') ? mode : 'auto';
        if (!force && lastAppliedOrientMode === m) return;
        lastAppliedOrientMode = m;
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengDock) {
          try {
            window.webkit.messageHandlers.fengDock.postMessage({ action: 'setOrientation', mode: m });
          } catch {}
        }
        if (window.FengAndroidBridge && typeof window.FengAndroidBridge.setOrientationMode === 'function') {
          try {
            window.FengAndroidBridge.setOrientationMode(m);
          } catch {}
        }
        if (screen && screen.orientation) {
          try {
            if (m === 'auto' && typeof screen.orientation.unlock === 'function') {
              screen.orientation.unlock();
            } else if (typeof screen.orientation.lock === 'function') {
              screen.orientation.lock(m).catch(() => {});
            }
          } catch {}
        }
      }


      // ==================== APPLE MUSIC-STYLE DYNAMIC MOTION POSTER ENGINE ====================
      const motionPosterState = {
        activeObjectUrl: '',
        activeKey: '',
        activeVideoUrl: '',
        activeSquareUrl: '',
        activeFallbackUrl: '',
        activeMatchedArtUrl: '',
        activeTrackId: '',
        activeTrackSig: '',
        activeAspectHint: '',
        edgeCanvasSource: 'none',
        videoSurfaceDirty: false,
        isPrimingFrame: false,
        inFlightPrime: null,
        primeSeq: 0,
        hasCustomVideo: false,
        pendingScope: 'track', // 'track' | 'album'
        pendingTrackId: null,
        bound: false,
        requestSeq: 0
      };

      function getMotionCoverKeysForTrack(rawTrack, dispTrack) {
        const trackId = rawTrack?.id || dispTrack?.id || '';
        const albumName = String(dispTrack?.album || rawTrack?.album || '').trim();
        const keys = [];
        if (trackId) keys.push({ scope: 'track', key: `motion_cover_track:${trackId}` });
        if (albumName && albumName !== '未知专辑') {
          keys.push({ scope: 'album', key: `motion_cover_album:${albumName.toLowerCase()}` });
        }
        return keys;
      }

      function pauseMotionPosterVideo() {
        const vid = $('np-motion-video');
        if (vid && !vid.paused) {
          try { vid.pause(); } catch {}
        }
      }

      function setMotionEdgeFallbackImages(src, fallback = '') {
        ['np-motion-edge-top-img', 'np-motion-edge-bottom-img'].forEach((id) => {
          const el = $(id);
          if (!el) return;
          if (!src) {
            el.onerror = null;
            el.removeAttribute('src');
            return;
          }
          el.onerror = () => {
            if (fallback && el.getAttribute('src') !== fallback) {
              el.onerror = null;
              el.src = fallback;
            }
          };
          if (el.getAttribute('src') !== src) el.src = src;
        });
      }

      function clearMotionEdgeCanvases() {
        motionPosterState.edgeCanvasSource = 'none';
        ['np-motion-edge-top', 'np-motion-edge-bottom'].forEach((id) => {
          $(id)?.classList.remove('has-canvas');
        });
        ['np-motion-edge-top-canvas', 'np-motion-edge-bottom-canvas'].forEach((id) => {
          const cv = $(id);
          if (!cv) return;
          cv.classList.remove('is-active');
          const ctx = cv.getContext('2d');
          if (ctx) ctx.clearRect(0, 0, cv.width, cv.height);
        });
      }

      let _motionEdgeBuf1 = null;
      let _motionEdgeBuf3 = null;
      function paintMotionEdgeCanvases(sourceEl, isVideo) {
        const topCv = $('np-motion-edge-top-canvas');
        const botCv = $('np-motion-edge-bottom-canvas');
        if (!topCv || !botCv || !sourceEl) return false;
        const sw = isVideo ? (Number(sourceEl.videoWidth) || 0) : (Number(sourceEl.naturalWidth) || 0);
        const sh = isVideo ? (Number(sourceEl.videoHeight) || 0) : (Number(sourceEl.naturalHeight) || 0);
        if (sw < 4 || sh < 4) return false;
        if (isVideo && sourceEl.readyState < 2) return false;

        // Sample outermost ~6% edge band into a unified 1x1 color base + 36% broad 3-zone tone
        // (zero CORS needed, eliminates vertical barcode/hair streaks while preserving pure sky/white edges)
        const insetY = sh >= 64 ? 1 : 0;
        const stripH = Math.max(4, Math.min(48, Math.round(sh * 0.06)));
        const topY = insetY;
        const botY = Math.max(0, sh - stripH - insetY);

        try {
          if (!_motionEdgeBuf1) {
            _motionEdgeBuf1 = document.createElement('canvas');
            _motionEdgeBuf1.width = 1;
            _motionEdgeBuf1.height = 1;
          }
          if (!_motionEdgeBuf3) {
            _motionEdgeBuf3 = document.createElement('canvas');
            _motionEdgeBuf3.width = 3;
            _motionEdgeBuf3.height = 1;
          }
          const ctx1 = _motionEdgeBuf1.getContext('2d');
          const ctx3 = _motionEdgeBuf3.getContext('2d');
          const tCtx = topCv.getContext('2d');
          const bCtx = botCv.getContext('2d');
          if (!ctx1 || !ctx3 || !tCtx || !bCtx) return false;

          const paintStrip = (dstCtx, dstCv, srcY) => {
            ctx1.imageSmoothingEnabled = true;
            ctx3.imageSmoothingEnabled = true;
            dstCtx.imageSmoothingEnabled = true;
            ctx1.clearRect(0, 0, 1, 1);
            ctx3.clearRect(0, 0, 3, 1);
            ctx1.drawImage(sourceEl, 0, srcY, sw, stripH, 0, 0, 1, 1);
            ctx3.drawImage(sourceEl, 0, srcY, sw, stripH, 0, 0, 3, 1);
            dstCtx.clearRect(0, 0, dstCv.width, dstCv.height);
            dstCtx.globalAlpha = 1;
            dstCtx.drawImage(_motionEdgeBuf1, 0, 0, 1, 1, 0, 0, dstCv.width, dstCv.height);
            dstCtx.globalAlpha = 0.36;
            dstCtx.drawImage(_motionEdgeBuf3, 0, 0, 3, 1, 0, 0, dstCv.width, dstCv.height);
            dstCtx.globalAlpha = 1;
          };

          paintStrip(tCtx, topCv, topY);
          paintStrip(bCtx, botCv, botY);
          topCv.classList.add('is-active');
          botCv.classList.add('is-active');
          $('np-motion-edge-top')?.classList.add('has-canvas');
          $('np-motion-edge-bottom')?.classList.add('has-canvas');
          motionPosterState.edgeCanvasSource = isVideo ? 'video' : 'img';
          return true;
        } catch {
          return false;
        }
      }

      function applyMotionMediaAspectClass(hintKind = '') {
        const box = $('np-motion-media-box');
        const stage = $('np-motion-parallax-stage');
        const img = $('np-motion-img');
        const vid = $('np-motion-video');
        const isLandscape = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
        const isTallPhone = !isLandscape && window.innerHeight > window.innerWidth * 1.45;
        if (!isTallPhone && !isLandscape) {
          if (img) img.classList.remove('is-aspect-tall', 'is-aspect-square', 'is-aspect-wide');
          if (vid) vid.classList.remove('is-aspect-tall', 'is-aspect-square', 'is-aspect-wide');
          if (box) {
            box.classList.remove('is-tall-mode');
            box.style.removeProperty('--motion-art-ratio');
          }
          if (stage) {
            stage.classList.remove('is-mode-tall', 'is-mode-square', 'is-mode-wide');
            stage.style.removeProperty('--motion-art-ratio');
          }
          return;
        }
        // Portrait phones keep 9:16 (<0.64) full-bleed edge-to-edge while preserving 16:9/1:1/3:4 full-width with zero crop;
        // landscape phones keep all ratios uncropped (flush-left tall/square + right feather, wide with top/bottom edge extensions).
        const aspectMode = (ratio, minSquare) => ratio > 1.25 ? 'wide' : ratio >= minSquare ? 'square' : (isLandscape || ratio >= 0.64) ? 'tall' : '';
        let imgMode = 'square';
        let imgRatio = 1;
        if (img) {
          const iw = Number(img.naturalWidth) || 0;
          const ih = Number(img.naturalHeight) || 0;
          if (iw > 0 && ih > 0) {
            imgRatio = iw / ih;
            imgMode = aspectMode(imgRatio, 0.85);
          }
          img.classList.toggle('is-aspect-tall', imgMode === 'tall');
          img.classList.toggle('is-aspect-square', imgMode === 'square');
          img.classList.toggle('is-aspect-wide', imgMode === 'wide');
        }
        let vidMode = '';
        let vidRatio = 0;
        if (vid) {
          if (vid.classList.contains('hidden')) {
            vid.classList.remove('is-aspect-tall', 'is-aspect-square', 'is-aspect-wide');
          } else {
            const vw = Number(vid.videoWidth) || 0;
            const vh = Number(vid.videoHeight) || 0;
            if (vw > 0 && vh > 0) {
              vidRatio = vw / vh;
              vidMode = aspectMode(vidRatio, 0.86);
            } else {
              const h = String(hintKind || motionPosterState.activeAspectHint || '').toLowerCase();
              if (h === 'wide' || h === '16:9') { vidMode = 'wide'; vidRatio = 16 / 9; }
              else if (h === 'square' || h === '1:1') { vidMode = 'square'; vidRatio = 1; }
              else if (h === 'tall' || h === '3:4') { vidMode = 'tall'; vidRatio = 0.75; }
              else if (isLandscape && (h === '9:16' || h === 'vertical' || h === 'portrait')) { vidMode = 'tall'; vidRatio = 9 / 16; }
            }
            vid.classList.toggle('is-aspect-tall', vidMode === 'tall');
            vid.classList.toggle('is-aspect-square', vidMode === 'square');
            vid.classList.toggle('is-aspect-wide', vidMode === 'wide');
          }
        }
        const useVideo = Boolean(stage && stage.classList.contains('has-video') && vid && !vid.classList.contains('hidden'));
        const activeMode = useVideo ? vidMode : imgMode;
        const activeRatio = useVideo ? vidRatio : imgRatio;
        const minRatio = isLandscape ? 0.45 : 0.64;
        const ratioCss = activeMode
          ? Math.max(minRatio, Math.min(2.4, activeRatio || (activeMode === 'tall' ? 0.75 : activeMode === 'wide' ? 16 / 9 : 1))).toFixed(4)
          : '';
        if (box) {
          box.classList.toggle('is-tall-mode', Boolean(isTallPhone && activeMode === 'tall'));
          if (ratioCss) box.style.setProperty('--motion-art-ratio', ratioCss);
          else box.style.removeProperty('--motion-art-ratio');
        }
        if (stage) {
          stage.classList.toggle('is-mode-tall', activeMode === 'tall');
          stage.classList.toggle('is-mode-square', activeMode === 'square');
          stage.classList.toggle('is-mode-wide', activeMode === 'wide');
          if (ratioCss) {
            stage.style.setProperty('--motion-art-ratio', ratioCss);
          } else {
            stage.style.removeProperty('--motion-art-ratio');
          }
        }
      }

      const motionLive = {
        rafId: 0,
        smoothBeat: 0,
        smoothPx: 0,
        smoothPy: 0,
        gyroTargetX: 0,
        gyroTargetY: 0,
        gyroActive: false,
        gyroBaseBeta: null,
        gyroBaseGamma: null,
        gyroBound: false
      };

      function bindMotionGyroOnce() {
        if (motionLive.gyroBound || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
        motionLive.gyroBound = true;
        window.addEventListener('deviceorientation', (e) => {
          if (state.diy.coverStyle !== 'motion') return;
          if (!Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;
          if (motionLive.gyroBaseBeta === null || motionLive.gyroBaseGamma === null) {
            motionLive.gyroBaseBeta = e.beta;
            motionLive.gyroBaseGamma = e.gamma;
          }
          // Slowly re-center baseline so natural posture changes stay centered
          motionLive.gyroBaseBeta += (e.beta - motionLive.gyroBaseBeta) * 0.008;
          motionLive.gyroBaseGamma += (e.gamma - motionLive.gyroBaseGamma) * 0.008;
          const dGamma = Math.max(-22, Math.min(22, e.gamma - motionLive.gyroBaseGamma));
          const dBeta = Math.max(-22, Math.min(22, e.beta - motionLive.gyroBaseBeta));
          motionLive.gyroTargetX = (dGamma / 22) * -4.5;
          motionLive.gyroTargetY = (dBeta / 22) * -3.5;
          motionLive.gyroActive = true;
        }, { passive: true });
      }

      function requestMotionGyroPermissionIfNeeded() {
        try {
          if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
            DeviceOrientationEvent.requestPermission().then((res) => {
              if (res === 'granted') bindMotionGyroOnce();
            }).catch(() => {});
          }
        } catch {}
      }

      function stopMotionPosterLiveLoop() {
        if (motionLive.rafId) {
          cancelAnimationFrame(motionLive.rafId);
          motionLive.rafId = 0;
        }
        motionLive.smoothBeat = 0;
        motionLive.lastPaintTs = 0;
        const stage = $('np-motion-parallax-stage');
        const glowEl = $('np-motion-beat-glow');
        if (stage) stage.style.transform = 'translate3d(0px, 0px, 0) scale(1.015)';
        if (glowEl) glowEl.style.opacity = '0.14';
      }

      function syncMotionPosterLiveLoop() {
        const npMod = $('now-playing-modal');
        const npOpen = Boolean(npMod && !npMod.classList.contains('translate-y-full'));
        const isActive = Boolean(state.isPlaying);
        const shouldRun = Boolean(
          state.diy.coverStyle === 'motion' &&
          npOpen &&
          currentNpTabName !== 'lyrics' &&
          !document.hidden &&
          isActive
        );
        const vid = $('np-motion-video');
        if (vid && !vid.classList.contains('hidden')) {
          if (shouldRun) {
            if (motionPosterState.videoSurfaceDirty || !vid.classList.contains('is-ready')) {
              ensureMotionPosterVisible({ fromLiveLoop: true });
            } else if (vid.paused) {
              vid.play().catch(() => {});
            }
          } else if (!motionPosterState.isPrimingFrame) {
            pauseMotionPosterVideo();
          }
        }
        if (!shouldRun) {
          stopMotionPosterLiveLoop();
          return;
        }
        bindMotionGyroOnce();
        if (motionLive.rafId) return;

        const stageEl = $('np-motion-parallax-stage');
        const glowEl = $('np-motion-beat-glow');
        motionLive.lastPaintTs = 0;
        motionLive.lastEdgePaintTs = 0;

        const tick = (ts) => {
          const mod = $('now-playing-modal');
          const openNow = Boolean(mod && !mod.classList.contains('translate-y-full'));
          const activeNow = Boolean(state.isPlaying);
          if (state.diy.coverStyle !== 'motion' || !openNow || currentNpTabName === 'lyrics' || document.hidden || !activeNow) {
            stopMotionPosterLiveLoop();
            return;
          }

          // Pace compositor updates to ~30fps for ultra-low iOS GPU/battery load while staying silky smooth
          if (motionLive.lastPaintTs && ts - motionLive.lastPaintTs < 30) {
            motionLive.rafId = requestAnimationFrame(tick);
            return;
          }
          motionLive.lastPaintTs = ts;

          const sampledE = sampleUnifiedAudioEnergy(ts);
          const rawBeat = sampledE.isReal ? Math.max(sampledE.bass, sampledE.beat * 0.9) : (0.20 + (0.5 + 0.5 * Math.sin(ts * 0.0022)) * 0.32 + (0.5 + 0.5 * Math.sin(ts * 0.0044 + 1.1)) * 0.14);

          motionLive.smoothBeat += (rawBeat - motionLive.smoothBeat) * (rawBeat > motionLive.smoothBeat ? 0.24 : 0.11);

          let tx = motionLive.gyroTargetX;
          let ty = motionLive.gyroTargetY;
          if (!motionLive.gyroActive) {
            const t = ts * 0.00055;
            tx = Math.sin(t * 1.1) * 3.0;
            ty = Math.cos(t * 0.85) * 2.4;
          }
          motionLive.smoothPx += (tx - motionLive.smoothPx) * 0.12;
          motionLive.smoothPy += (ty - motionLive.smoothPy) * 0.12;

          const b = motionLive.smoothBeat;
          if (stageEl) {
            const scale = 1.028 + Math.min(1, b) * 0.02;
            stageEl.style.transform = `translate3d(${motionLive.smoothPx.toFixed(1)}px, ${motionLive.smoothPy.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
          }
          if (glowEl) {
            glowEl.style.opacity = (0.14 + b * 0.28).toFixed(3);
          }

          // Keep live video top/bottom edge extensions synchronized at ~2fps (~0.05ms per 32x1 draw)
          if (stageEl && stageEl.classList.contains('has-video') && (!motionLive.lastEdgePaintTs || ts - motionLive.lastEdgePaintTs >= 500)) {
            const liveVid = $('np-motion-video');
            if (liveVid && liveVid.classList.contains('is-ready') && liveVid.readyState >= 2 && liveVid.currentTime > 0.02) {
              motionLive.lastEdgePaintTs = ts;
              paintMotionEdgeCanvases(liveVid, true);
            }
          }

          motionLive.rafId = requestAnimationFrame(tick);
        };
        motionLive.rafId = requestAnimationFrame(tick);
      }

      function isMotionPosterVisibleOnScreen() {
        const npMod = $('now-playing-modal');
        return Boolean(
          state.diy.coverStyle === 'motion' &&
          !document.hidden &&
          npMod &&
          !npMod.classList.contains('translate-y-full') &&
          (typeof currentNpTabName === 'undefined' || currentNpTabName !== 'lyrics')
        );
      }

      function setMotionVideoVisualReady(ready) {
        const vidEl = $('np-motion-video');
        const imgEl = $('np-motion-img');
        const stageEl = $('np-motion-parallax-stage');
        const canShowVideo = Boolean(
          ready &&
          vidEl &&
          !vidEl.classList.contains('hidden') &&
          !vidEl.error &&
          vidEl.readyState >= 2 &&
          vidEl.videoWidth > 0 &&
          isMotionPosterVisibleOnScreen()
        );
        if (vidEl) vidEl.classList.toggle('is-ready', canShowVideo);
        if (stageEl) stageEl.classList.toggle('has-video', canShowVideo);
        applyMotionMediaAspectClass(motionPosterState.activeAspectHint);
        if (canShowVideo) {
          motionPosterState.videoSurfaceDirty = false;
          if (motionPosterState.edgeCanvasSource !== 'video') {
            clearMotionEdgeCanvases();
            if (motionPosterState.activeMatchedArtUrl) {
              const fbSrc = (imgEl && imgEl.getAttribute('src')) || DEFAULT_APP_COVER;
              setMotionEdgeFallbackImages(motionPosterState.activeMatchedArtUrl, fbSrc);
            }
          }
          if (!paintMotionEdgeCanvases(vidEl, true) && typeof vidEl.requestVideoFrameCallback === 'function') {
            try { vidEl.requestVideoFrameCallback(() => paintMotionEdgeCanvases(vidEl, true)); } catch {}
          }
        } else {
          // Ensure static cover & its matching edge extensions are visibly painted whenever video isn't on screen.
          if (imgEl) {
            imgEl.classList.remove('hidden');
            const matchedArt = motionPosterState.activeVideoUrl ? motionPosterState.activeMatchedArtUrl : '';
            if (matchedArt && imgEl.getAttribute('src') !== matchedArt) {
              const prevFallback = imgEl.getAttribute('src') || DEFAULT_APP_COVER;
              imgEl.onload = () => {
                if (imgEl.getAttribute('src') !== matchedArt || !imgEl.naturalWidth) return;
                applyMotionMediaAspectClass(motionPosterState.activeAspectHint);
                if (!$('np-motion-parallax-stage')?.classList.contains('has-video') && motionPosterState.edgeCanvasSource !== 'video') {
                  paintMotionEdgeCanvases(imgEl, false);
                }
              };
              imgEl.onerror = () => {
                if (imgEl.getAttribute('src') !== prevFallback) {
                  imgEl.onerror = null;
                  imgEl.src = prevFallback;
                }
              };
              imgEl.src = matchedArt;
            }
            const imgSrc = matchedArt || imgEl.getAttribute('src') || '';
            if (imgSrc) setMotionEdgeFallbackImages(imgSrc, DEFAULT_APP_COVER);
            // Keep already-painted video edge canvases when a matched video is temporarily hidden (avoids mismatched white edge flash!)
            if (motionPosterState.edgeCanvasSource !== 'video' || !motionPosterState.activeVideoUrl) {
              if (imgEl.complete && imgEl.naturalWidth > 0) {
                paintMotionEdgeCanvases(imgEl, false);
              } else if (motionPosterState.edgeCanvasSource === 'video') {
                clearMotionEdgeCanvases();
              }
            }
          } else if (motionPosterState.edgeCanvasSource === 'video' && !motionPosterState.activeVideoUrl) {
            clearMotionEdgeCanvases();
          }
        }
      }

      function pauseMotionPosterSoft() {
        motionPosterState.primeSeq += 1;
        motionPosterState.inFlightPrime = null;
        motionPosterState.isPrimingFrame = false;
        pauseMotionPosterVideo();
      }

      function markMotionVideoSurfaceDirty(pauseDecoder = true) {
        motionPosterState.primeSeq += 1;
        motionPosterState.inFlightPrime = null;
        motionPosterState.isPrimingFrame = false;
        motionPosterState.videoSurfaceDirty = true;
        if (pauseDecoder) pauseMotionPosterVideo();
        setMotionVideoVisualReady(false);
      }

      function ensureMotionPosterVisible(opts = {}) {
        applyMotionMediaAspectClass(motionPosterState.activeAspectHint);
        const imgEl = $('np-motion-img');
        const vidEl = $('np-motion-video');
        if (state.diy.coverStyle !== 'motion') return;

        // Guarantee static cover image has a valid source before anything else.
        const rawCur = state.currentTrackId ? state.tracks.find((t) => t.id === state.currentTrackId) : null;
        const dispCur = rawCur ? getTrackDisplay(rawCur) : null;
        if (imgEl && (!imgEl.getAttribute('src') || (imgEl.complete && !imgEl.naturalWidth))) {
          setMotionPosterImages((dispCur && dispCur.cover) || DEFAULT_APP_COVER);
        }

        if (!isMotionPosterVisibleOnScreen()) {
          if (vidEl && !vidEl.paused) pauseMotionPosterVideo();
          return;
        }

        // If the track changed while closed/backgrounded or poster wasn't resolved yet, re-sync cleanly.
        if (rawCur && motionPosterState.activeTrackId !== rawCur.id) {
          refreshCurrentMotionPoster();
          return;
        }

        const activeUrl = motionPosterState.activeVideoUrl;
        if (!activeUrl || !vidEl || vidEl.classList.contains('hidden')) {
          motionPosterState.inFlightPrime = null;
          setMotionVideoVisualReady(false);
          return;
        }

        const wantPlay = Boolean(state.isPlaying);
        const needReload = Boolean(vidEl.error || !vidEl.getAttribute('src') || vidEl.readyState === 0);
        const needResumeReload = Boolean(opts.fromResume && vidEl.readyState < 2);
        const surfaceClean = Boolean(
          !needReload &&
          !needResumeReload &&
          !motionPosterState.videoSurfaceDirty &&
          vidEl.classList.contains('is-ready') &&
          $('np-motion-parallax-stage')?.classList.contains('has-video') &&
          vidEl.readyState >= 2 &&
          vidEl.videoWidth > 0
        );
        if (surfaceClean) {
          motionPosterState.inFlightPrime = null;
          if (wantPlay && vidEl.paused) {
            vidEl.muted = true;
            vidEl.defaultMuted = true;
            vidEl.playsInline = true;
            vidEl.play().catch(() => {});
          }
          return;
        }

        // Coalesce duplicate recovery calls while an identical prime/play recovery is already in flight.
        const curInFlight = motionPosterState.inFlightPrime;
        if (
          curInFlight &&
          !needReload &&
          !needResumeReload &&
          curInFlight.reqSeq === motionPosterState.requestSeq &&
          curInFlight.url === activeUrl &&
          curInFlight.wantPlay === wantPlay
        ) {
          return;
        }

        const primeId = ++motionPosterState.primeSeq;
        const reqSeq = motionPosterState.requestSeq;
        motionPosterState.inFlightPrime = { id: primeId, reqSeq, url: activeUrl, wantPlay };
        const isSuperseded = () => primeId !== motionPosterState.primeSeq || reqSeq !== motionPosterState.requestSeq;
        const clearInFlightIfOwner = () => {
          if (motionPosterState.inFlightPrime && motionPosterState.inFlightPrime.id === primeId) {
            motionPosterState.inFlightPrime = null;
          }
        };

        // Keep static artwork visible until a fresh hardware video frame is actually committed.
        setMotionVideoVisualReady(false);

        if (needReload || needResumeReload) {
          try {
            vidEl.src = activeUrl;
            vidEl.load();
          } catch {}
        }

        let committed = false;
        let playStarted = false;
        let fallbackTimer = 0;
        const commitFrame = () => {
          if (committed) return;
          committed = true;
          clearTimeout(fallbackTimer);
          clearInFlightIfOwner();
          if (isSuperseded()) return;
          motionPosterState.isPrimingFrame = false;
          if (!isMotionPosterVisibleOnScreen()) {
            pauseMotionPosterVideo();
            return;
          }
          if (vidEl.readyState >= 2 && vidEl.videoWidth > 0 && !vidEl.error) {
            setMotionVideoVisualReady(true);
            if (!state.isPlaying) {
              // Single-frame paused preview committed; freeze on that crisp frame.
              pauseMotionPosterVideo();
            }
          }
        };

        const waitForVisibleFrame = () => {
          if (isSuperseded() || committed) return;
          if (!isMotionPosterVisibleOnScreen()) {
            clearInFlightIfOwner();
            motionPosterState.isPrimingFrame = false;
            pauseMotionPosterVideo();
            return;
          }
          if (typeof vidEl.requestVideoFrameCallback === 'function') {
            try {
              vidEl.requestVideoFrameCallback(() => {
                if (!isSuperseded()) commitFrame();
              });
            } catch {}
          }
          const onTimeProgress = () => {
            vidEl.removeEventListener('timeupdate', onTimeProgress);
            if (!isSuperseded()) commitFrame();
          };
          vidEl.addEventListener('timeupdate', onTimeProgress, { once: true });
          // Fallback if browser decodes & displays frame without advancing timeupdate immediately
          clearTimeout(fallbackTimer);
          fallbackTimer = setTimeout(() => {
            vidEl.removeEventListener('timeupdate', onTimeProgress);
            clearInFlightIfOwner();
            if (isSuperseded()) return;
            if (!isMotionPosterVisibleOnScreen()) {
              motionPosterState.isPrimingFrame = false;
              pauseMotionPosterVideo();
              return;
            }
            if (!vidEl.paused && !vidEl.error && vidEl.readyState >= 2 && vidEl.videoWidth > 0) {
              commitFrame();
            } else {
              motionPosterState.isPrimingFrame = false;
              if (!state.isPlaying) pauseMotionPosterVideo();
            }
          }, 650);
        };

        const startMutedPlayback = () => {
          if (isSuperseded() || committed || playStarted) return;
          if (!isMotionPosterVisibleOnScreen()) {
            clearInFlightIfOwner();
            motionPosterState.isPrimingFrame = false;
            pauseMotionPosterVideo();
            return;
          }
          playStarted = true;
          vidEl.muted = true;
          vidEl.defaultMuted = true;
          vidEl.playsInline = true;
          motionPosterState.isPrimingFrame = !state.isPlaying;
          const p = vidEl.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              // Critical: if superseded by a newer recovery/request, NEVER pause the video or touch new owner state!
              if (isSuperseded()) return;
              if (!isMotionPosterVisibleOnScreen()) {
                clearInFlightIfOwner();
                motionPosterState.isPrimingFrame = false;
                pauseMotionPosterVideo();
                return;
              }
              waitForVisibleFrame();
            }).catch(() => {
              if (isSuperseded()) return;
              if (vidEl.readyState < 2 && !committed) {
                playStarted = false;
                return;
              }
              // Autoplay/gesture blocked while paused: keep crisp static cover visible instead of blank video!
              clearInFlightIfOwner();
              motionPosterState.isPrimingFrame = false;
              setMotionVideoVisualReady(false);
            });
          } else {
            waitForVisibleFrame();
          }
        };

        if (vidEl.readyState >= 2 && !needReload && !needResumeReload) {
          startMutedPlayback();
        } else {
          const onDataReady = () => {
            vidEl.removeEventListener('loadeddata', onDataReady);
            vidEl.removeEventListener('canplay', onDataReady);
            if (!isSuperseded()) startMutedPlayback();
          };
          vidEl.addEventListener('loadeddata', onDataReady, { once: true });
          vidEl.addEventListener('canplay', onDataReady, { once: true });
          // Also kick play() immediately so HLS / MP4 decoders start fetching frames on iOS WebKit
          if (wantPlay) startMutedPlayback();
        }
      }

      window.__fengAppForegroundResume = () => {
        if (document.hidden) return;
        ensureMotionPosterVisible({ fromResume: true });
        if (typeof syncVisualizerLoops === 'function') syncVisualizerLoops();
        if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover();
      };

      function syncMotionPosterPlayState(isActive) {
        const npMod = $('now-playing-modal');
        if (npMod) npMod.classList.toggle('is-motion-playing', Boolean(isActive));
        syncMotionPosterLiveLoop();
        const vid = $('np-motion-video');
        if (!vid || vid.classList.contains('hidden')) return;
        if (state.diy.coverStyle !== 'motion' || !isMotionPosterVisibleOnScreen()) {
          pauseMotionPosterVideo();
          return;
        }
        if (isActive) {
          if (motionPosterState.videoSurfaceDirty || !vid.classList.contains('is-ready')) {
            ensureMotionPosterVisible({ fromPlay: true });
          } else if (vid.paused) {
            vid.play().catch(() => {});
          }
        } else if (!motionPosterState.isPrimingFrame) {
          if (motionPosterState.inFlightPrime && motionPosterState.inFlightPrime.wantPlay) {
            motionPosterState.primeSeq += 1;
            motionPosterState.inFlightPrime = null;
          }
          pauseMotionPosterVideo();
        }
      }

      function updateMotionBindStatusUI(modeText, canClear) {
        const st = $('np-motion-bind-status');
        const clr = $('btn-np-clear-motion');
        if (st) st.textContent = modeText;
        if (clr) clr.classList.toggle('hidden', !canClear);
      }

      function upgradeCoverUrlForMotion(url) {
        const s = String(url || '').trim();
        if (!s || s.startsWith('data:') || s.startsWith('blob:') || s.startsWith('/') || s.startsWith('./')) return s;
        // NetEase Cloud Music CDN: upgrade thumbnail param to 1000x1000
        if (/music\.126\.net/i.test(s)) {
          if (/[?&]param=\d+y\d+/i.test(s)) return s.replace(/([?&]param=)\d+y\d+/i, '$11000y1000');
          return s + (s.includes('?') ? '&' : '?') + 'param=1000y1000';
        }
        // QQ Music CDN: upgrade R300x300 / T002R300x300 to 800x800
        if (/y\.gtimg\.cn|y\.qq\.com/i.test(s)) {
          return s
            .replace(/T002R\d+x\d+/gi, 'T002R800x800')
            .replace(/R(150|180|240|300|500)x\1/gi, 'R800x800');
        }
        // KuGou CDN: replace {size} or low-res /150/ /200/ /240/ with /400/
        if (/kugou\.com|kgimg\.com/i.test(s)) {
          return s
            .replace(/\{size\}/gi, '400')
            .replace(/\/(100|120|150|200|240)\//g, '/400/');
        }
        // iTunes / Apple Music CDN
        if (/mzstatic\.com/i.test(s)) {
          return s.replace(/\/\d+x\d+bb\./i, '/1000x1000bb.');
        }
        return s;
      }

      function setMotionPosterImages(rawUrl, preferredUrl = '') {
        const imgEl = $('np-motion-img');
        const fillEl = $('np-motion-fill-bg');
        if (!imgEl) return;
        const fallback = rawUrl || DEFAULT_APP_COVER;
        const sources = [...new Set([preferredUrl || upgradeCoverUrlForMotion(fallback), fallback, DEFAULT_APP_COVER])];
        const load = index => {
          const src = sources[index];
          const same = imgEl.getAttribute('src') === src;
          if (!same) {
            fillEl?.removeAttribute('src');
            if (!$('np-motion-parallax-stage')?.classList.contains('has-video')) {
              setMotionEdgeFallbackImages('');
              clearMotionEdgeCanvases();
            }
          }
          const syncFill = () => {
            if (!imgEl.complete || !imgEl.naturalWidth || imgEl.getAttribute('src') !== src) return;
            applyMotionMediaAspectClass();
            if (fillEl && fillEl.getAttribute('src') !== src) fillEl.src = src;
            if (!$('np-motion-parallax-stage')?.classList.contains('has-video')) {
              setMotionEdgeFallbackImages(src, fallback);
              paintMotionEdgeCanvases(imgEl, false);
            }
          };
          imgEl.onload = syncFill;
          imgEl.onerror = () => {
            if (imgEl.getAttribute('src') !== src || !imgEl.complete || imgEl.naturalWidth) return;
            fillEl?.removeAttribute('src');
            if (index + 1 < sources.length) load(index + 1);
          };
          // A cached WebView image can be complete without another load event.
          if (!same || (imgEl.complete && !imgEl.naturalWidth)) imgEl.src = src;
          applyMotionMediaAspectClass();
          syncFill();
        };
        load(0);
      }

      // ==================== MULTI-PLATFORM DYNAMIC COVER ENGINE (APPLE > KUGOU > SPOTIFY) ====================
      const APPLE_MOTION_CACHE_KV_KEY = 'apple_motion_cache_v2';
      const APPLE_MOTION_SF_LS_KEY = 'feng_apple_motion_sf_v1';
      const APPLE_MOTION_HIT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
      const APPLE_MOTION_MISS_TTL_MS = 5 * 24 * 60 * 60 * 1000;
      const SIGNED_MOTION_URL_TTL_MS = 6 * 60 * 1000;
      const APPLE_MOTION_MAX_CACHE = 400;
      const APPLE_MOTION_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

      const appleMotionState = {
        cacheLoaded: false,
        cacheLoadPromise: null,
        cache: new Map(), // cacheKey -> { status: 'hit'|'miss', provider: 'apple'|'kugou'|'spotify'|..., ts, ... }
        signedUrlMem: new Map(), // cacheKey -> { primaryUrl, fallbackUrl, ts }
        inFlight: new Map(), // cacheKey -> Promise<entry>
        saveTimer: 0,
        storefront: ''
      };

      function getAppleMotionStorefront() {
        if (appleMotionState.storefront) return appleMotionState.storefront;
        try {
          const saved = String(localStorage.getItem(APPLE_MOTION_SF_LS_KEY) || '').trim().toLowerCase();
          if (/^[a-z]{2}$/.test(saved)) {
            appleMotionState.storefront = saved;
            return saved;
          }
        } catch {}
        const lang = String((typeof navigator !== 'undefined' && (navigator.language || (navigator.languages && navigator.languages[0]))) || 'zh-CN').toLowerCase();
        let sf = 'us';
        if (lang.includes('zh-cn') || lang === 'zh' || lang.includes('hans')) sf = 'cn';
        else if (lang.includes('zh-hk')) sf = 'hk';
        else if (lang.includes('zh-tw') || lang.includes('hant')) sf = 'tw';
        else if (lang.startsWith('ja')) sf = 'jp';
        else if (lang.startsWith('ko')) sf = 'kr';
        appleMotionState.storefront = sf;
        return sf;
      }

      function setAppleMotionStorefront(sf) {
        const clean = String(sf || '').trim().toLowerCase();
        if (!/^[a-z]{2}$/.test(clean)) return;
        appleMotionState.storefront = clean;
        try { localStorage.setItem(APPLE_MOTION_SF_LS_KEY, clean); } catch {}
      }

      async function loadAppleMotionCacheOnce() {
        if (appleMotionState.cacheLoaded) return;
        if (appleMotionState.cacheLoadPromise) {
          await appleMotionState.cacheLoadPromise;
          return;
        }
        appleMotionState.cacheLoadPromise = (async () => {
          try {
            const rec = await dbGet('kv', APPLE_MOTION_CACHE_KV_KEY);
            const entries = rec && rec.value && Array.isArray(rec.value.entries) ? rec.value.entries : [];
            const now = Date.now();
            for (const item of entries) {
              if (!item || !item.k || !item.v) continue;
              const ttl = item.v.status === 'hit' ? APPLE_MOTION_HIT_TTL_MS : APPLE_MOTION_MISS_TTL_MS;
              if (now - Number(item.v.ts || 0) < ttl) {
                appleMotionState.cache.set(item.k, item.v);
              }
            }
          } catch {}
          appleMotionState.cacheLoaded = true;
        })();
        await appleMotionState.cacheLoadPromise;
      }

      function scheduleSaveAppleMotionCache() {
        if (appleMotionState.saveTimer) clearTimeout(appleMotionState.saveTimer);
        appleMotionState.saveTimer = setTimeout(() => {
          appleMotionState.saveTimer = 0;
          try {
            while (appleMotionState.cache.size > APPLE_MOTION_MAX_CACHE) {
              const oldest = appleMotionState.cache.keys().next().value;
              if (oldest === undefined) break;
              appleMotionState.cache.delete(oldest);
            }
            const entries = [];
            appleMotionState.cache.forEach((v, k) => entries.push({ k, v }));
            dbPut('kv', { key: APPLE_MOTION_CACHE_KV_KEY, value: { entries, updatedAt: Date.now() } }).catch(() => {});
          } catch {}
        }, 650);
      }

      async function appleMotionHttpGet(url, timeoutMs = 10000) {
        try {
          const capHttp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
          if (capHttp && typeof capHttp.request === 'function') {
            const res = await capHttp.request({
              url,
              method: 'GET',
              headers: {
                'User-Agent': APPLE_MOTION_UA,
                'Accept': 'text/html,application/xhtml+xml,application/vnd.apple.mpegurl,*/*'
              },
              responseType: 'text',
              connectTimeout: timeoutMs,
              readTimeout: timeoutMs
            });
            const status = Number(res && res.status) || 0;
            const text = typeof res?.data === 'string' ? res.data : (res?.data != null ? JSON.stringify(res.data) : '');
            const finalUrl = String((res && res.url) || url);
            return { ok: status >= 200 && status < 300, status, url: finalUrl, text };
          }
        } catch {}

        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch {} }, timeoutMs) : 0;
        try {
          const res = await fetch(url, {
            method: 'GET',
            headers: { 'Accept': 'text/html,application/vnd.apple.mpegurl,*/*' },
            signal: ctrl ? ctrl.signal : undefined
          });
          const text = await res.text();
          return { ok: res.ok, status: res.status, url: res.url || url, text };
        } catch {
          return { ok: false, status: 0, url, text: '' };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }

      function stripNestedBrackets(str) {
        let s = String(str || '');
        for (let i = 0; i < 3; i++) {
          const next = s.replace(/[\(\[\{（【][^\(\[\{（【\)\]\}\）】]{0,80}[\)\]\}\）】]/g, ' ');
          if (next === s) break;
          s = next;
        }
        return s.replace(/[\(\[\{（【\)\]\}\）】]/g, ' ');
      }

      function normalizeMotionMatchText(str) {
        return stripNestedBrackets(str)
          .toLowerCase()
          .replace(/['’`".,!?;:&\-_/+~·•—–]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      }

      function cleanMotionSearchQueryPart(str) {
        const raw = String(str || '').trim();
        const stripped = stripNestedBrackets(raw)
          .replace(/\s+(?:feat\.?|ft\.?)\s+.+$/i, '')
          .replace(/\s+/g, ' ')
          .trim();
        // If stripping brackets emptied the whole string (e.g. album named "(What's the Story)"), keep raw text without bracket chars
        return stripped || raw.replace(/[\(\[\{（【\)\]\}\）】]/g, ' ').replace(/\s+/g, ' ').trim();
      }

      function extractPrimaryMotionArtist(rawArtist) {
        const s = String(rawArtist || '').trim();
        if (!s || /^未知歌手|unknown artist$/i.test(s)) return '';
        const first = s.split(/\s*(?:\/|、|,|&|feat\.?|ft\.?|\bx\b)\s*/i)[0] || s;
        return first.replace(/[\(\（][^)\）]*[\)\）]/g, '').trim();
      }

      function computeMotionTextOverlap(needle, haystack) {
        const n = normalizeMotionMatchText(needle);
        const h = normalizeMotionMatchText(haystack);
        if (!n || !h) return 0;
        if (h.includes(n)) return 1;
        const compactN = n.replace(/\s+/g, '');
        const compactH = h.replace(/\s+/g, '');
        if (compactN.length >= 2 && compactH.includes(compactN)) return 0.95;

        // CJK character overlap (resilient to Simplified <-> Traditional differences)
        const cjkChars = compactN.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || [];
        if (cjkChars.length >= 2) {
          let hit = 0;
          for (const ch of cjkChars) {
            if (compactH.includes(ch)) hit++;
          }
          return hit / cjkChars.length;
        }

        // Latin word token overlap
        const tokens = n.split(' ').filter((w) => w.length >= 2);
        if (!tokens.length) return 0;
        let hit = 0;
        for (const w of tokens) {
          if (h.includes(w)) hit++;
        }
        return hit / tokens.length;
      }

      function getAppleMotionLookupMeta(rawTrack, dispTrack) {
        const artistRaw = (dispTrack && dispTrack.artist) || (rawTrack && rawTrack.artist) || '';
        const albumRaw = (dispTrack && dispTrack.album) || (rawTrack && rawTrack.album) || '';
        const titleRaw = (dispTrack && dispTrack.title) || (rawTrack && rawTrack.title) || '';

        const primaryArtist = extractPrimaryMotionArtist(artistRaw);
        const invalidAlbum = !albumRaw || /^(未知专辑|unknown album|本地音频|local audio|singles?)$/i.test(albumRaw.trim());
        const cleanAlbum = invalidAlbum ? '' : cleanMotionSearchQueryPart(albumRaw);
        const cleanTitle = cleanMotionSearchQueryPart(titleRaw);

        const query = cleanAlbum
          ? `${primaryArtist} ${cleanAlbum}`.trim()
          : `${primaryArtist} ${cleanTitle}`.trim();
        const cacheKey = cleanAlbum
          ? `alb:${normalizeMotionMatchText(primaryArtist)}::${normalizeMotionMatchText(cleanAlbum)}`
          : `trk:${normalizeMotionMatchText(primaryArtist)}::${normalizeMotionMatchText(cleanTitle)}`;

        return { primaryArtist, cleanAlbum, cleanTitle, query, cacheKey };
      }

      function resolveRelativeUrlSafe(base, rel) {
        try { return new URL(rel, base).href; } catch { return rel; }
      }

      function parseAppleMasterM3u8Variants(masterUrl, masterText) {
        const lines = String(masterText || '').split(/\r?\n/);
        const variants = [];
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].trim();
          if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
          let nextUrl = '';
          for (let j = i + 1; j < lines.length; j++) {
            const cand = lines[j].trim();
            if (!cand) continue;
            if (!cand.startsWith('#')) {
              nextUrl = resolveRelativeUrlSafe(masterUrl, cand);
              break;
            }
          }
          if (!nextUrl) continue;
          const resM = line.match(/RESOLUTION=(\d+)x(\d+)/i);
          const codecM = line.match(/CODECS="([^"]+)"/i);
          const bwM = line.match(/BANDWIDTH=(\d+)/i);
          const w = resM ? parseInt(resM[1], 10) : 0;
          const h = resM ? parseInt(resM[2], 10) : 0;
          const codecs = codecM ? codecM[1].toLowerCase() : '';
          const bw = bwM ? parseInt(bwM[1], 10) : 0;
          variants.push({ w, h, codecs, bw, url: nextUrl });
        }
        return variants;
      }

      async function resolveSingleAppleMasterM3u8(masterUrl) {
        const res = await appleMotionHttpGet(masterUrl, 9000);
        if (!res.ok || !res.text || !res.text.includes('#EXTM3U')) return null;
        const variants = parseAppleMasterM3u8Variants(masterUrl, res.text);
        if (!variants.length) return null;

        // Classify tall (3:4 portrait) vs square (1:1) from stream resolutions
        const sample = variants.find((v) => v.w > 0 && v.h > 0) || variants[0];
        const aspect = sample.h > sample.w * 1.12 ? 'tall' : 'square';

        // Pick best H.264 (avc1) variant near ~720px width for crisp, low-bandwidth Android/Chrome playback
        const avcList = variants.filter((v) => v.codecs.includes('avc1') && v.w > 0);
        const pool = avcList.length ? avcList : variants.filter((v) => v.w > 0);
        let mp4Url = '';
        if (pool.length) {
          pool.sort((a, b) => Math.abs(a.w - 720) - Math.abs(b.w - 720));
          const subRes = await appleMotionHttpGet(pool[0].url, 8000);
          if (subRes.ok && subRes.text) {
            const mapM = subRes.text.match(/#EXT-X-MAP:URI="([^"]+)"/i);
            const segM = subRes.text.match(/^([^#\s]+\.mp4[^\s]*)$/m);
            const relMp4 = (mapM && mapM[1]) || (segM && segM[1]) || '';
            if (relMp4) mp4Url = resolveRelativeUrlSafe(pool[0].url, relMp4);
          }
        }
        return { aspect, m3u8: masterUrl, mp4: mp4Url };
      }

      function extractCandidateAppleAlbumIds(searchHtml) {
        const html = String(searchHtml || '');
        const pureAlbums = [];
        const songAlbums = [];
        const seen = new Set();

        const re = /https:\/\/music\.apple\.com\/[a-z]{2}\/album\/[^"'\\<>]+\/(\d+)(\?i=\d+)?/gi;
        let m;
        while ((m = re.exec(html)) !== null) {
          const aid = m[1];
          const isSongLink = Boolean(m[2]);
          if (!isSongLink) {
            if (!seen.has(aid)) {
              seen.add(aid);
              pureAlbums.push(aid);
            }
          } else if (!songAlbums.includes(aid)) {
            songAlbums.push(aid);
          }
          if (pureAlbums.length >= 6 && songAlbums.length >= 6) break;
        }
        const merged = [];
        const used = new Set();
        const maxLen = Math.max(pureAlbums.length, songAlbums.length);
        for (let i = 0; i < maxLen && merged.length < 6; i++) {
          if (i < pureAlbums.length && !used.has(pureAlbums[i])) {
            used.add(pureAlbums[i]);
            merged.push(pureAlbums[i]);
          }
          if (merged.length < 6 && i < songAlbums.length && !used.has(songAlbums[i])) {
            used.add(songAlbums[i]);
            merged.push(songAlbums[i]);
          }
        }
        return merged;
      }

      function verifyAppleAlbumPageMatches(albumHtml, meta) {
        const titleM = albumHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const ogM = albumHtml.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
        const descM = albumHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
        const headerText = `${titleM ? titleM[1] : ''} ${ogM ? ogM[1] : ''} ${descM ? descM[1] : ''}`
          .replace(/&amp;/g, '&')
          .replace(/&#x27;|&apos;/g, "'")
          .replace(/&quot;/g, '"');
        if (!headerText.trim()) return false;

        const artistScore = meta.primaryArtist ? computeMotionTextOverlap(meta.primaryArtist, headerText) : 0.6;
        if (meta.primaryArtist && artistScore < 0.45) return false;

        if (meta.cleanAlbum) {
          const albumScore = computeMotionTextOverlap(meta.cleanAlbum, headerText);
          if (albumScore >= 0.45) return true;
          // Also check full album page for track title if page uses localized album title
          const normTit = normalizeMotionMatchText(meta.cleanTitle);
          if (normTit && normTit.length >= 3 && albumHtml.toLowerCase().includes(normTit)) {
            return true;
          }
          return false;
        }
        if (meta.cleanTitle) {
          if (computeMotionTextOverlap(meta.cleanTitle, headerText) >= 0.45) return true;
          const normTit = normalizeMotionMatchText(meta.cleanTitle);
          return Boolean(normTit && normTit.length >= 3 && albumHtml.toLowerCase().includes(normTit));
        }
        return artistScore >= 0.6;
      }

      async function fetchAppleSearchWithAutoStorefront(query) {
        let sf = getAppleMotionStorefront();
        const url = `https://music.apple.com/${sf}/search?term=${encodeURIComponent(query)}`;
        let res = await appleMotionHttpGet(url, 10000);
        if (res.url) {
          const redirM = res.url.match(/https:\/\/music\.apple\.com\/([a-z]{2})\//i);
          if (redirM && redirM[1].toLowerCase() !== sf) {
            sf = redirM[1].toLowerCase();
            setAppleMotionStorefront(sf);
            if (!res.url.includes('/search')) {
              res = await appleMotionHttpGet(`https://music.apple.com/${sf}/search?term=${encodeURIComponent(query)}`, 10000);
            }
          }
        }
        return { sf, res };
      }

      function extractAppleAlbumCoverFromHtml(albumHtml) {
        const html = String(albumHtml || '');
        const ogM = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
          || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
        const raw = ogM ? ogM[1] : '';
        if (raw && /mzstatic\.com/i.test(raw)) {
          return raw.replace(/\/\d+x\d+[^/.]*\./i, '/600x600bb.');
        }
        const mzM = html.match(/https:\/\/is\d+-ssl\.mzstatic\.com\/image\/thumb\/[^"'\\<>\s]+\/\d+x\d+[^"'\\<>\s]*\.(?:jpg|jpeg|png|webp)/i);
        if (mzM) return mzM[0].replace(/\/\d+x\d+[^/.]*\./i, '/600x600bb.');
        return '';
      }

      async function backfillAppleMotionArtworkUrl(albumId) {
        const cleanId = String(albumId || '').trim();
        if (!/^\d+$/.test(cleanId)) return '';
        try {
          const res = await appleMotionHttpGet(`https://itunes.apple.com/lookup?id=${encodeURIComponent(cleanId)}`, 6000);
          if (!res.ok || !res.text) return '';
          const parsed = JSON.parse(res.text);
          const rawArt = String(parsed?.results?.[0]?.artworkUrl100 || '').trim();
          if (!rawArt || !/mzstatic\.com/i.test(rawArt)) return '';
          const hdArt = rawArt.replace(/\/\d+x\d+bb\./i, '/600x600bb.');
          let updated = false;
          appleMotionState.cache.forEach((v) => {
            if (v && v.provider === 'apple' && String(v.albumId || '') === cleanId && !v.artworkUrl) {
              v.artworkUrl = hdArt;
              updated = true;
            }
          });
          if (updated) scheduleSaveAppleMotionCache();
          return hdArt;
        } catch {
          return '';
        }
      }

      async function searchAppleMotionByQuery(query, meta, seenAlbumIds) {
        if (!query || query.length < 2) return null;
        const { sf, res } = await fetchAppleSearchWithAutoStorefront(query);
        if (!res.ok || !res.text) return null;

        const candidateIds = extractCandidateAppleAlbumIds(res.text);
        for (const aid of candidateIds) {
          if (seenAlbumIds.has(aid)) continue;
          seenAlbumIds.add(aid);
          const albRes = await appleMotionHttpGet(`https://music.apple.com/${sf}/album/${aid}`, 9000);
          if (!albRes.ok || !albRes.text) continue;
          if (!verifyAppleAlbumPageMatches(albRes.text, meta)) continue;

          const m3u8Set = new Set();
          const re = /https:\/\/mvod\.itunes\.apple\.com[^\s"'\\<>]+\.m3u8[^\s"'\\<>]*/gi;
          let m;
          while ((m = re.exec(albRes.text)) !== null) {
            m3u8Set.add(m[0]);
          }
          const m3u8Urls = Array.from(m3u8Set).slice(0, 3);
          if (!m3u8Urls.length) {
            // Keep scanning other editions (e.g. Standard vs Deluxe / Original vs Remastered)
            continue;
          }

          const parsedList = (await Promise.all(m3u8Urls.map((u) => resolveSingleAppleMasterM3u8(u)))).filter(Boolean);
          const tall = parsedList.find((p) => p.aspect === 'tall') || null;
          const square = parsedList.find((p) => p.aspect === 'square') || null;
          if (tall || square) {
            return {
              status: 'hit',
              provider: 'apple',
              ts: Date.now(),
              albumId: aid,
              artworkUrl: extractAppleAlbumCoverFromHtml(albRes.text),
              tallM3u8: tall ? tall.m3u8 : '',
              tallMp4: tall ? tall.mp4 : '',
              squareM3u8: square ? square.m3u8 : '',
              squareMp4: square ? square.mp4 : ''
            };
          }
        }
        return null;
      }

      async function lookupAppleMotionCover(rawTrack, dispTrack) {
        const meta = getAppleMotionLookupMeta(rawTrack, dispTrack);
        if (!meta.query || meta.query.length < 2) return null;

        const seenAlbumIds = new Set();
        // Pass 1: Search artist + cleanAlbum (or artist + cleanTitle if no album)
        const hit1 = await searchAppleMotionByQuery(meta.query, meta, seenAlbumIds);
        if (hit1) return hit1;

        // Pass 2: If Pass 1 searched by album and found no motion cover, retry by artist + cleanTitle (catches singles/EPs/localized album titles)
        if (meta.cleanAlbum && meta.cleanTitle) {
          const titleQuery = `${meta.primaryArtist} ${meta.cleanTitle}`.trim();
          if (titleQuery && titleQuery.toLowerCase() !== meta.query.toLowerCase()) {
            const hit2 = await searchAppleMotionByQuery(titleQuery, { ...meta, cleanAlbum: '' }, seenAlbumIds);
            if (hit2) return hit2;
          }
        }
        return { status: 'miss', provider: 'apple', ts: Date.now() };
      }

      async function lookupSpotifyCanvasCover(rawTrack, dispTrack) {
        const tmpl = String(state?.diy?.spotifyCanvasApiUrl || '').trim();
        if (!tmpl || !/^https?:\/\//i.test(tmpl)) return null;
        const meta = getAppleMotionLookupMeta(rawTrack, dispTrack);
        if (!meta.cleanTitle && !meta.primaryArtist) return null;
        let url = tmpl;
        if (tmpl.includes('{artist}') || tmpl.includes('{title}') || tmpl.includes('{album}')) {
          url = tmpl
            .replace(/\{artist\}/g, encodeURIComponent(meta.primaryArtist || ''))
            .replace(/\{title\}/g, encodeURIComponent(meta.cleanTitle || ''))
            .replace(/\{album\}/g, encodeURIComponent(meta.cleanAlbum || ''));
        } else {
          const sep = tmpl.includes('?') ? '&' : '?';
          url = `${tmpl}${sep}artist=${encodeURIComponent(meta.primaryArtist || '')}&title=${encodeURIComponent(meta.cleanTitle || '')}&album=${encodeURIComponent(meta.cleanAlbum || '')}`;
        }
        const res = await appleMotionHttpGet(url, 8000);
        if (!res.ok || !res.text) return null;
        try {
          const j = JSON.parse(res.text);
          const cand = j?.canvasUrl || j?.videoUrl || j?.url || j?.data?.canvasUrl || j?.data?.videoUrl ||
            (Array.isArray(j?.canvasesList) && j.canvasesList[0]?.canvasUrl) ||
            (Array.isArray(j?.data?.canvasesList) && j.data.canvasesList[0]?.canvasUrl) || '';
          const clean = String(cand || '').trim().replace(/^http:\/\//i, 'https://');
          if (clean && /^https:\/\//i.test(clean)) {
            return {
              status: 'hit',
              provider: 'spotify',
              ts: Date.now(),
              primaryUrl: clean,
              fallbackUrl: ''
            };
          }
        } catch {}
        return null;
      }

      function getMultiMotionCacheKey(rawTrack, dispTrack) {
        const meta = getAppleMotionLookupMeta(rawTrack, dispTrack);
        const titlePart = normalizeMotionMatchText(meta.cleanTitle);
        // Include title if no album, or keep track-aware key so per-song dynamic covers don't collide within one album
        if (meta.cleanAlbum) {
          return `m2:${normalizeMotionMatchText(meta.primaryArtist)}::${normalizeMotionMatchText(meta.cleanAlbum)}::${titlePart}`;
        }
        return `m2:${normalizeMotionMatchText(meta.primaryArtist)}::::${titlePart}`;
      }

      function motionMd5Hex(input) {
        const bytes = typeof TextEncoder !== 'undefined'
          ? new TextEncoder().encode(String(input || ''))
          : Uint8Array.from(unescape(encodeURIComponent(String(input || ''))), (c) => c.charCodeAt(0));
        const bitLen = bytes.length * 8;
        const padLen = ((bytes.length + 8) >> 6) + 1;
        const words = new Int32Array(padLen * 16);
        for (let i = 0; i < bytes.length; i++) {
          words[i >> 2] |= bytes[i] << ((i & 3) * 8);
        }
        words[bytes.length >> 2] |= 0x80 << ((bytes.length & 3) * 8);
        words[padLen * 16 - 2] = bitLen >>> 0;
        words[padLen * 16 - 1] = Math.floor(bitLen / 0x100000000) >>> 0;
        const K = new Int32Array(64);
        for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) | 0;
        const S = [
          7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
          5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
          4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
          6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
        ];
        let a0 = 0x67452301 | 0, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476 | 0;
        for (let off = 0; off < words.length; off += 16) {
          let a = a0, b = b0, c = c0, d = d0;
          for (let i = 0; i < 64; i++) {
            let f, g;
            if (i < 16) { f = (b & c) | (~b & d); g = i; }
            else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) & 15; }
            else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) & 15; }
            else { f = c ^ (b | ~d); g = (7 * i) & 15; }
            const tmp = d;
            d = c;
            c = b;
            const sum = (a + f + K[i] + words[off + g]) | 0;
            const s = S[i];
            b = (b + ((sum << s) | (sum >>> (32 - s)))) | 0;
            a = tmp;
          }
          a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
        }
        const toHex = (n) => {
          let out = '';
          for (let j = 0; j < 4; j++) out += ((n >>> (j * 8)) & 0xff).toString(16).padStart(2, '0');
          return out;
        };
        return toHex(a0) + toHex(b0) + toHex(c0) + toHex(d0);
      }

      async function fetchKugouMotionByPairs(pairs) {
        const valid = (pairs || []).filter((p) => p && Number(p.album_audio_id) > 0).slice(0, 4);
        if (!valid.length) return null;
        const dataArr = valid.map((p) => {
          const o = { album_audio_id: Number(p.album_audio_id) };
          if (Number(p.album_id) > 0) o.album_id = Number(p.album_id);
          return o;
        });
        const paramsMap = {
          appid: 1005,
          clientver: 20489,
          data: dataArr,
          isCdn: 1,
          query: 'audioPlay'
        };
        const ser = (v) => (typeof v === 'object' ? JSON.stringify(v) : String(v));
        const sortedKeys = Object.keys(paramsMap).sort();
        const salt = 'OIlwieks28dk2k092lksi2UIkp';
        const signStr = `${salt}${sortedKeys.map((k) => `${k}=${ser(paramsMap[k])}`).join('')}${salt}`;
        const signature = motionMd5Hex(signStr);
        const qs = sortedKeys.map((k) => `${k}=${encodeURIComponent(ser(paramsMap[k]))}`).join('&');
        const url = `https://kmrcdn.service.kugou.com/v2/album/audio?${qs}&signature=${signature}`;
        const hdrs = { dfid: '-', mid: 'undefined', clienttime: String(Math.floor(Date.now() / 1000)) };
        let body = null;
        try {
          if (window.Capacitor?.Plugins?.CapacitorHttp?.request) {
            const res = await window.Capacitor.Plugins.CapacitorHttp.request({
              method: 'GET',
              url,
              headers: hdrs,
              connectTimeout: 8000,
              readTimeout: 8000
            });
            body = typeof res.data === 'string' ? safeJsonParse(res.data, null) : res.data;
          } else {
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch {} }, 8000) : 0;
            try {
              const resp = await fetch(url, { method: 'GET', headers: hdrs, signal: ctrl ? ctrl.signal : undefined });
              body = await resp.json().catch(() => null);
            } finally {
              if (timer) clearTimeout(timer);
            }
          }
        } catch {
          return null;
        }
        const list = Array.isArray(body?.data) ? body.data : [];
        for (let i = 0; i < list.length; i++) {
          const item = list[i];
          const dy = item && item.dycover;
          if (dy && (dy.h264_url || dy.h265_url)) {
            const fixHttps = (u) => String(u || '').trim().replace(/^http:\/\//i, 'https://');
            const primaryUrl = fixHttps(dy.h264_url || dy.h265_url);
            const backupList = Array.isArray(dy.h264_backup_url) ? dy.h264_backup_url : [];
            const fallbackUrl = fixHttps(backupList[0] || dy.h265_url || '');
            const pair = valid[i] || valid[0];
            return {
              provider: 'kugou',
              primaryUrl,
              fallbackUrl: fallbackUrl && fallbackUrl !== primaryUrl ? fallbackUrl : '',
              albumAudioId: String(pair.album_audio_id),
              albumId: String(item?.base?.album_id || pair.album_id || '')
            };
          }
        }
        return null;
      }

      async function lookupKugouMotionCover(rawTrack, dispTrack, cachedIds = null) {
        try {
          const directAaid = Number(cachedIds?.albumAudioId || rawTrack?.kgAlbumAudioId || 0);
          const directAid = Number(cachedIds?.albumId || rawTrack?.kgAlbumId || 0);
          if (directAaid > 0) {
            const hit = await fetchKugouMotionByPairs([{ album_audio_id: directAaid, album_id: directAid }]);
            if (hit) return hit;
            if (rawTrack?.isKugou) return null;
          }
          const titleRaw = String((dispTrack && dispTrack.title) || (rawTrack && rawTrack.title) || '').trim();
          const artistRaw = String((dispTrack && dispTrack.artist) || (rawTrack && rawTrack.artist) || '').trim();
          const cleanTitle = titleRaw.replace(/[\(\[\{（【][^\)\]\}\）】]*[\)\]\}\）】]/g, ' ').replace(/\s+/g, ' ').trim();
          const primaryArtist = artistRaw && !/^(未知歌手|unknown artist)$/i.test(artistRaw)
            ? artistRaw.split(/\s*(?:\/|、|,|&|feat\.?|ft\.?)\s*/i)[0].replace(/[\(\（][^)\）]*[\)\）]/g, '').trim()
            : '';
          const kw = `${primaryArtist} ${cleanTitle}`.trim();
          if (!kw || kw.length < 2) return null;

          const searchUrl = `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(kw)}&page=1&pagesize=8&platform=WebFilter`;
          let sBody = null;
          if (window.Capacitor?.Plugins?.CapacitorHttp?.request) {
            const res = await window.Capacitor.Plugins.CapacitorHttp.request({
              method: 'GET',
              url: searchUrl,
              headers: { 'User-Agent': 'Mozilla/5.0' },
              connectTimeout: 8000,
              readTimeout: 8000
            });
            sBody = typeof res.data === 'string' ? safeJsonParse(res.data, null) : res.data;
          } else {
            const resp = await fetch(searchUrl);
            sBody = await resp.json().catch(() => null);
          }
          const rows = Array.isArray(sBody?.data?.lists) ? sBody.data.lists : (Array.isArray(sBody?.data?.info) ? sBody.data.info : []);
          if (!rows.length) return null;

          const wantRemix = /remix|live|piano|dj|伴奏|纯音乐/i.test(titleRaw);
          const normA = primaryArtist.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
          const normT = cleanTitle.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
          const pairs = [];
          const seenAaid = new Set();

          for (const row of rows) {
            const aaid = Number(row?.MixSongID || row?.album_audio_id || row?.ID || 0);
            if (!aaid || seenAaid.has(aaid)) continue;
            const sg = String(row?.SingerName || row?.singername || '').replace(/<\/?em>/gi, '');
            const sn = String(row?.SongName || row?.songname || '').replace(/<\/?em>/gi, '');
            if (!wantRemix && /\b(remix|piano cover|karaoke|instrumental)\b|伴奏|钢琴版|翻唱/i.test(`${sg} ${sn}`)) continue;
            const rA = sg.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
            const rT = sn.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
            const artistOk = !normA || rA.includes(normA) || normA.includes(rA) || (normA.length >= 2 && [...normA].filter((c) => rA.includes(c)).length / normA.length >= 0.5);
            const titleOk = !normT || rT.includes(normT) || normT.includes(rT) || (normT.length >= 2 && [...normT].filter((c) => rT.includes(c)).length / normT.length >= 0.5);
            if (artistOk && titleOk) {
              seenAaid.add(aaid);
              pairs.push({ album_audio_id: aaid, album_id: Number(row?.AlbumID || row?.album_id || 0) });
              if (pairs.length >= 4) break;
            }
          }
          if (!pairs.length) return null;
          return await fetchKugouMotionByPairs(pairs);
        } catch {
          return null;
        }
      }

      async function resolveCachedMotionEntryPlayback(cacheKey, cached, rawTrack, dispTrack) {
        if (!cached || cached.status !== 'hit') return null;
        if (cached.provider === 'apple' || cached.tallM3u8 || cached.squareM3u8) {
          const pb = pickAppleMotionPlaybackUrls(cached);
          return pb ? {
            ...pb,
            provider: 'apple',
            albumId: cached.albumId || '',
            artworkUrl: cached.artworkUrl || '',
            artworkId: `apple_${cached.albumId || cacheKey}`,
            mp4Tall: cached.tallMp4 || '',
            mp4Square: cached.squareMp4 || '',
            label: `Apple Music 官方动态封面 (${pb.aspectLabel})`
          } : null;
        }
        if (cached.provider === 'spotify' && cached.primaryUrl) {
          return {
            provider: 'spotify',
            artworkId: `spotify_${cacheKey}`,
            primaryUrl: cached.primaryUrl,
            fallbackUrl: cached.fallbackUrl || '',
            mp4Tall: cached.primaryUrl,
            mp4Square: cached.primaryUrl,
            label: 'Spotify Canvas 动态封面'
          };
        }
        // Short-TTL signed dynamic cover URLs: serve from 6-min memory cache or re-sign quickly by cached ID
        const mem = appleMotionState.signedUrlMem.get(cacheKey);
        if (mem && Date.now() - mem.ts < SIGNED_MOTION_URL_TTL_MS && mem.primaryUrl) {
          const label = cached.provider === 'kugou' ? '酷狗官方动态封面' : '官方动态封面';
          return {
            provider: cached.provider,
            artworkId: `${cached.provider}_${cached.kgAlbumAudioId || cached.ncmId || cacheKey}`,
            primaryUrl: mem.primaryUrl,
            fallbackUrl: mem.fallbackUrl || '',
            mp4Tall: mem.primaryUrl,
            mp4Square: mem.primaryUrl,
            label
          };
        }
        if (cached.provider === 'kugou') {
          const fresh = await lookupKugouMotionCover(rawTrack, dispTrack, { albumAudioId: cached.kgAlbumAudioId, albumId: cached.kgAlbumId });
          if (fresh && fresh.primaryUrl) {
            appleMotionState.signedUrlMem.set(cacheKey, { primaryUrl: fresh.primaryUrl, fallbackUrl: fresh.fallbackUrl || '', ts: Date.now() });
            return {
              provider: 'kugou',
              artworkId: `kugou_${cached.kgAlbumAudioId || cacheKey}`,
              primaryUrl: fresh.primaryUrl,
              fallbackUrl: fresh.fallbackUrl || '',
              mp4Tall: fresh.primaryUrl,
              mp4Square: fresh.primaryUrl,
              label: '酷狗官方动态封面'
            };
          }
        }
        if (cached.provider === 'netease' && hasOnlineSources() && typeof OnlineBridge.fetchNeteaseDynamicCover === 'function') {
          const fresh = await OnlineBridge.fetchNeteaseDynamicCover(rawTrack, dispTrack, cached.ncmId || '');
          if (fresh && fresh.primaryUrl) {
            appleMotionState.signedUrlMem.set(cacheKey, { primaryUrl: fresh.primaryUrl, fallbackUrl: '', ts: Date.now() });
            return {
              provider: 'netease',
              artworkId: `netease_${cached.ncmId || cacheKey}`,
              primaryUrl: fresh.primaryUrl,
              fallbackUrl: '',
              mp4Tall: fresh.primaryUrl,
              mp4Square: fresh.primaryUrl,
              label: '网易云官方动态封面'
            };
          }
        }
        return null;
      }

      async function lookupMultiPlatformMotionCover(rawTrack, dispTrack) {
        const meta = getAppleMotionLookupMeta(rawTrack, dispTrack);
        if (!meta.query || meta.query.length < 2) return null;

        await loadAppleMotionCacheOnce();
        const cacheKey = getMultiMotionCacheKey(rawTrack, dispTrack);
        const albumKey = meta.cleanAlbum ? meta.cacheKey : '';
        const now = Date.now();

        // Check album-level Apple Music hit first (100% Apple Music priority across every song in the same album!)
        if (albumKey) {
          const albCached = appleMotionState.cache.get(albumKey);
          if (albCached && albCached.status === 'hit' && (now - Number(albCached.ts || 0) < APPLE_MOTION_HIT_TTL_MS)) {
            const pb = await resolveCachedMotionEntryPlayback(albumKey, albCached, rawTrack, dispTrack);
            if (pb) return pb;
          }
        }

        // Check track-level multi-platform cache
        const cached = appleMotionState.cache.get(cacheKey);
        if (cached) {
          const ttl = cached.status === 'hit' ? APPLE_MOTION_HIT_TTL_MS : APPLE_MOTION_MISS_TTL_MS;
          if (now - Number(cached.ts || 0) < ttl) {
            if (cached.status === 'miss') return null;
            const pb = await resolveCachedMotionEntryPlayback(cacheKey, cached, rawTrack, dispTrack);
            if (pb) return pb;
          }
        }

        if (appleMotionState.inFlight.has(cacheKey)) {
          return appleMotionState.inFlight.get(cacheKey);
        }

        const task = (async () => {
          try {
            // Fire Apple Music (Priority #1), KuGou (#2, zero-login), optional Lab provider (#3), and Spotify Canvas (#4) in parallel!
            const appleP = lookupAppleMotionCover(rawTrack, dispTrack).catch(() => null);
            const kugouP = lookupKugouMotionCover(rawTrack, dispTrack).catch(() => null);
            const extraMotionP = (hasOnlineSources() && typeof OnlineBridge.fetchNeteaseDynamicCover === 'function')
              ? OnlineBridge.fetchNeteaseDynamicCover(rawTrack, dispTrack).catch(() => null)
              : Promise.resolve(null);
            const spotifyP = lookupSpotifyCanvasCover(rawTrack, dispTrack).catch(() => null);

            // Strict Priority #1: Wait for Apple Music first — if Apple hits, immediately use Apple Music (default winner on ties!)
            const appleRes = await appleP;
            if (appleRes && appleRes.status === 'hit') {
              if (albumKey) appleMotionState.cache.set(albumKey, appleRes);
              appleMotionState.cache.set(cacheKey, appleRes);
              scheduleSaveAppleMotionCache();
              const pb = pickAppleMotionPlaybackUrls(appleRes);
              if (pb) {
                return {
                  ...pb,
                  provider: 'apple',
                  albumId: appleRes.albumId || '',
                  artworkUrl: appleRes.artworkUrl || '',
                  artworkId: `apple_${appleRes.albumId || cacheKey}`,
                  mp4Tall: appleRes.tallMp4 || '',
                  mp4Square: appleRes.squareMp4 || '',
                  label: `Apple Music 官方动态封面 (${pb.aspectLabel})`
                };
              }
            }

            // Apple missed -> collect already-running fallback providers in strict priority
            const [kugouRes, extraMotionRes, spotifyRes] = await Promise.all([kugouP, extraMotionP, spotifyP]);

            if (kugouRes && kugouRes.primaryUrl) {
              const entry = {
                status: 'hit',
                provider: 'kugou',
                ts: Date.now(),
                kgAlbumAudioId: kugouRes.albumAudioId || '',
                kgAlbumId: kugouRes.albumId || ''
              };
              appleMotionState.cache.set(cacheKey, entry);
              appleMotionState.signedUrlMem.set(cacheKey, { primaryUrl: kugouRes.primaryUrl, fallbackUrl: kugouRes.fallbackUrl || '', ts: Date.now() });
              scheduleSaveAppleMotionCache();
              return {
                provider: 'kugou',
                artworkId: `kugou_${kugouRes.albumAudioId || cacheKey}`,
                primaryUrl: kugouRes.primaryUrl,
                fallbackUrl: kugouRes.fallbackUrl || '',
                mp4Tall: kugouRes.primaryUrl,
                mp4Square: kugouRes.primaryUrl,
                label: '酷狗官方动态封面'
              };
            }

            if (extraMotionRes && extraMotionRes.primaryUrl) {
              const entry = {
                status: 'hit',
                provider: 'netease',
                ts: Date.now(),
                ncmId: extraMotionRes.ncmId || ''
              };
              appleMotionState.cache.set(cacheKey, entry);
              appleMotionState.signedUrlMem.set(cacheKey, { primaryUrl: extraMotionRes.primaryUrl, fallbackUrl: '', ts: Date.now() });
              scheduleSaveAppleMotionCache();
              return {
                provider: 'netease',
                artworkId: `netease_${extraMotionRes.ncmId || cacheKey}`,
                primaryUrl: extraMotionRes.primaryUrl,
                fallbackUrl: '',
                mp4Tall: extraMotionRes.primaryUrl,
                mp4Square: extraMotionRes.primaryUrl,
                label: '网易云官方动态封面'
              };
            }

            if (spotifyRes && spotifyRes.status === 'hit' && spotifyRes.primaryUrl) {
              appleMotionState.cache.set(cacheKey, spotifyRes);
              scheduleSaveAppleMotionCache();
              return {
                provider: 'spotify',
                artworkId: `spotify_${cacheKey}`,
                primaryUrl: spotifyRes.primaryUrl,
                fallbackUrl: '',
                mp4Tall: spotifyRes.primaryUrl,
                mp4Square: spotifyRes.primaryUrl,
                label: 'Spotify Canvas 动态封面'
              };
            }

            const missEntry = { status: 'miss', provider: 'none', ts: Date.now() };
            appleMotionState.cache.set(cacheKey, missEntry);
            scheduleSaveAppleMotionCache();
            return null;
          } catch {
            return null;
          } finally {
            appleMotionState.inFlight.delete(cacheKey);
          }
        })();

        appleMotionState.inFlight.set(cacheKey, task);
        return task;
      }

      function pickAppleMotionPlaybackUrls(entry) {
        if (!entry || entry.status !== 'hit') return null;
        const vidProbe = $('np-motion-video');
        const canNativeHls = Boolean(
          vidProbe &&
          typeof vidProbe.canPlayType === 'function' &&
          (vidProbe.canPlayType('application/vnd.apple.mpegurl') || vidProbe.canPlayType('application/x-mpegURL'))
        );
        const isLandscape = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
        const preferTall = !isLandscape;

        const chosen = preferTall
          ? (entry.tallM3u8 || entry.tallMp4 ? { kind: 'tall', m3u8: entry.tallM3u8, mp4: entry.tallMp4 } : { kind: 'square', m3u8: entry.squareM3u8, mp4: entry.squareMp4 })
          : (entry.squareM3u8 || entry.squareMp4 ? { kind: 'square', m3u8: entry.squareM3u8, mp4: entry.squareMp4 } : { kind: 'tall', m3u8: entry.tallM3u8, mp4: entry.tallMp4 });

        const primaryUrl = canNativeHls ? (chosen.m3u8 || chosen.mp4) : (chosen.mp4 || chosen.m3u8);
        const fallbackUrl = canNativeHls ? (chosen.mp4 && chosen.mp4 !== primaryUrl ? chosen.mp4 : '') : (chosen.m3u8 && chosen.m3u8 !== primaryUrl ? chosen.m3u8 : '');
        if (!primaryUrl) return null;
        const aspectLabel = chosen.kind === 'tall' ? '3:4' : '1:1';
        return { primaryUrl, fallbackUrl, aspectLabel, kind: chosen.kind };
      }

      let _lastNativeAnimArtSig = '';
      window.__fengAnimatedArtworkStatus = (statusText) => {
        try {
          const st = $('np-motion-bind-status');
          if (!st || !statusText) return;
          const base = String(st.textContent || '').replace(/\s*·\s*锁屏已就绪[^]*$/, '').trim();
          if (base) st.textContent = `${base} · ${statusText}`;
        } catch {}
      };
      function pushNativeLockScreenAnimatedArtwork(trackId, artworkId, url3x4, url1x1) {
        const sig = `${trackId || ''}|${artworkId || ''}|${url3x4 || ''}|${url1x1 || ''}`;
        if (sig === _lastNativeAnimArtSig) return;
        _lastNativeAnimArtSig = sig;
        try {
          if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengAudio) {
            window.webkit.messageHandlers.fengAudio.postMessage({
              action: 'setAnimatedArtwork',
              trackId: String(trackId || ''),
              artworkId: String(artworkId || ''),
              url3x4: String(url3x4 || ''),
              url1x1: String(url1x1 || '')
            });
          }
        } catch {}
      }

      async function syncMotionPosterForTrack(rawTrack, dispTrack) {
        bindMotionPosterEventsOnce();
        const seq = ++motionPosterState.requestSeq;
        motionPosterState.inFlightPrime = null;
        motionPosterState.isPrimingFrame = false;
        const imgEl = $('np-motion-img');
        const vidEl = $('np-motion-video');
        if (!imgEl || !vidEl) return;

        const trackSig = `${rawTrack?.id || ''}::${dispTrack?.album || ''}::${dispTrack?.title || ''}`;
        const fallbackCover = (dispTrack && dispTrack.cover) || (rawTrack && rawTrack.cover) || DEFAULT_APP_COVER;
        setMotionPosterImages(fallbackCover);

        const showStaticMotion = (statusMsg = '当前使用流体主色封面渲染', canClear = false) => {
          if (seq !== motionPosterState.requestSeq) return;
          pauseMotionPosterVideo();
          vidEl.onloadedmetadata = null;
          vidEl.onloadeddata = null;
          vidEl.onplaying = null;
          vidEl.onresize = null;
          vidEl.onerror = null;
          vidEl.classList.remove('is-ready', 'is-aspect-tall', 'is-aspect-square', 'is-aspect-wide');
          vidEl.classList.add('hidden');
          vidEl.removeAttribute('src');
          try { vidEl.load(); } catch {}
          motionPosterState.activeVideoUrl = '';
          motionPosterState.activeSquareUrl = '';
          motionPosterState.activeFallbackUrl = '';
          motionPosterState.activeMatchedArtUrl = '';
          motionPosterState.videoSurfaceDirty = false;
          motionPosterState.inFlightPrime = null;
          motionPosterState.isPrimingFrame = false;
          motionPosterState.primeSeq += 1;
          motionPosterState.activeTrackId = rawTrack?.id || '';
          motionPosterState.activeTrackSig = trackSig;
          motionPosterState.activeAspectHint = '';
          $('np-motion-parallax-stage').classList.remove('has-video');
          applyMotionMediaAspectClass('');
          imgEl.classList.remove('hidden');
          const activeImgSrc = imgEl.getAttribute('src') || fallbackCover;
          setMotionEdgeFallbackImages(activeImgSrc, fallbackCover);
          if (imgEl.complete && imgEl.naturalWidth > 0) paintMotionEdgeCanvases(imgEl, false);
          else clearMotionEdgeCanvases();
          motionPosterState.hasCustomVideo = false;
          updateMotionBindStatusUI(statusMsg, canClear);
          syncMotionPosterPlayState(Boolean(state.isPlaying));
          if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover();
        };

        const showMediaSource = (url, isVideo, statusMsg, canClear, fallbackUrl = '', squareUrl = '', aspectHint = '', matchedArtUrl = '', appleAlbumId = '') => {
          if (seq !== motionPosterState.requestSeq) return;
          if (isVideo) {
            // Reuse the decoder, but rebind callbacks to the latest request even
            // when a settings change arrives before the first frame.
            const reuse = motionPosterState.activeVideoUrl === url && !vidEl.classList.contains('hidden') && !vidEl.error;
            imgEl.classList.remove('hidden');
            vidEl.muted = true;
            vidEl.defaultMuted = true;
            vidEl.playsInline = true;
            vidEl.loop = true;
            vidEl.classList.remove('hidden');
            motionPosterState.activeVideoUrl = url;
            motionPosterState.activeSquareUrl = squareUrl || url;
            motionPosterState.activeFallbackUrl = fallbackUrl || '';
            motionPosterState.activeMatchedArtUrl = matchedArtUrl || (reuse ? motionPosterState.activeMatchedArtUrl : '');
            motionPosterState.activeTrackId = rawTrack?.id || '';
            motionPosterState.activeTrackSig = trackSig;
            motionPosterState.activeAspectHint = aspectHint || (reuse ? motionPosterState.activeAspectHint : '');
            motionPosterState.hasCustomVideo = true;
            const applyEdgeFallbackArt = (artUrl) => {
              if (!artUrl || seq !== motionPosterState.requestSeq) return;
              motionPosterState.activeMatchedArtUrl = artUrl;
              const fillEl = $('np-motion-fill-bg');
              if (fillEl && fillEl.getAttribute('src') !== artUrl) fillEl.src = artUrl;
              // Sync static fallback cover with the matched animated cover art so background/tab transitions never flash mismatched local art.
              if (imgEl && imgEl.getAttribute('src') !== artUrl) {
                imgEl.onload = () => {
                  if (seq !== motionPosterState.requestSeq || imgEl.getAttribute('src') !== artUrl || !imgEl.naturalWidth) return;
                  applyMotionMediaAspectClass(motionPosterState.activeAspectHint);
                  if (!$('np-motion-parallax-stage')?.classList.contains('has-video') && motionPosterState.edgeCanvasSource !== 'video') {
                    setMotionEdgeFallbackImages(artUrl, fallbackCover);
                    paintMotionEdgeCanvases(imgEl, false);
                  }
                };
                imgEl.onerror = () => {
                  if (fallbackCover && imgEl.getAttribute('src') !== fallbackCover) {
                    imgEl.onerror = null;
                    imgEl.src = fallbackCover;
                  }
                };
                imgEl.src = artUrl;
              }
              if ($('np-motion-parallax-stage')?.classList.contains('has-video')) {
                if (motionPosterState.edgeCanvasSource !== 'video') clearMotionEdgeCanvases();
                setMotionEdgeFallbackImages(artUrl, fallbackCover);
              }
            };
            if (matchedArtUrl) {
              applyEdgeFallbackArt(matchedArtUrl);
            } else if (appleAlbumId) {
              backfillAppleMotionArtworkUrl(appleAlbumId).then((artUrl) => {
                if (artUrl) applyEdgeFallbackArt(artUrl);
              }).catch(() => {});
            }
            const paintVideoEdges = () => {
              if (seq !== motionPosterState.requestSeq) return;
              if ($('np-motion-parallax-stage')?.classList.contains('has-video') && vidEl.readyState >= 2 && vidEl.videoWidth > 0) {
                paintMotionEdgeCanvases(vidEl, true);
              }
            };
            const scheduleVideoFrameEdgePaint = () => {
              if (!$('np-motion-parallax-stage')?.classList.contains('has-video')) return;
              if (vidEl.paused && vidEl.readyState >= 2) {
                paintVideoEdges();
                return;
              }
              if (typeof vidEl.requestVideoFrameCallback === 'function') {
                try {
                  vidEl.requestVideoFrameCallback(() => paintVideoEdges());
                  return;
                } catch {}
              }
              if (vidEl.currentTime > 0.02 || vidEl.readyState >= 2) paintVideoEdges();
            };
            const setReady = ready => {
              setMotionVideoVisualReady(ready);
              if (ready) scheduleVideoFrameEdgePaint();
            };
            applyMotionMediaAspectClass(motionPosterState.activeAspectHint);
            const markReady = () => {
              if (seq !== motionPosterState.requestSeq) return;
              if (!isMotionPosterVisibleOnScreen()) {
                motionPosterState.videoSurfaceDirty = true;
                setReady(false);
                return;
              }
              if (vidEl.readyState >= 2 && vidEl.videoWidth > 0 && !vidEl.paused) {
                setReady(true);
              } else if (vidEl.readyState >= 2 && vidEl.videoWidth > 0) {
                ensureMotionPosterVisible({ fromLoad: true });
              }
            };
            vidEl.onloadedmetadata = () => {
              if (seq === motionPosterState.requestSeq) applyMotionMediaAspectClass(motionPosterState.activeAspectHint);
            };
            vidEl.onresize = () => {
              if (seq === motionPosterState.requestSeq) {
                applyMotionMediaAspectClass(motionPosterState.activeAspectHint);
                scheduleVideoFrameEdgePaint();
              }
            };
            vidEl.onloadeddata = markReady;
            vidEl.onplaying = () => {
              if (seq !== motionPosterState.requestSeq) return;
              if (!isMotionPosterVisibleOnScreen()) {
                pauseMotionPosterVideo();
                motionPosterState.videoSurfaceDirty = true;
                setReady(false);
                return;
              }
              setReady(true);
              scheduleVideoFrameEdgePaint();
            };
            vidEl.onerror = () => {
              if (seq !== motionPosterState.requestSeq) return;
              if (fallbackUrl && vidEl.src !== fallbackUrl) {
                const nextUrl = fallbackUrl;
                fallbackUrl = '';
                motionPosterState.activeVideoUrl = nextUrl;
                motionPosterState.activeSquareUrl = nextUrl;
                motionPosterState.videoSurfaceDirty = true;
                setReady(false);
                vidEl.src = nextUrl;
                vidEl.load();
                if (isMotionPosterVisibleOnScreen()) ensureMotionPosterVisible({ fromFallback: true });
                return;
              }
              showStaticMotion('当前使用流体主色封面渲染', false);
            };
            if (reuse) {
              if (isMotionPosterVisibleOnScreen()) ensureMotionPosterVisible({ fromReuse: true });
              else markMotionVideoSurfaceDirty(true);
            } else {
              motionPosterState.videoSurfaceDirty = true;
              setReady(false);
              vidEl.src = url;
              vidEl.load();
              if (isMotionPosterVisibleOnScreen()) ensureMotionPosterVisible({ fromLoad: true });
            }
            updateMotionBindStatusUI(statusMsg, canClear);
            syncMotionPosterPlayState(Boolean(state.isPlaying));
            if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover();
          } else {
            pauseMotionPosterVideo();
            vidEl.onloadedmetadata = null;
            vidEl.onloadeddata = null;
            vidEl.onplaying = null;
            vidEl.onresize = null;
            vidEl.onerror = null;
            vidEl.classList.remove('is-ready', 'is-aspect-tall', 'is-aspect-square', 'is-aspect-wide');
            vidEl.classList.add('hidden');
            vidEl.removeAttribute('src');
            try { vidEl.load(); } catch {}
            motionPosterState.activeVideoUrl = '';
            motionPosterState.activeSquareUrl = '';
            motionPosterState.activeFallbackUrl = '';
            motionPosterState.activeMatchedArtUrl = '';
            motionPosterState.videoSurfaceDirty = false;
            motionPosterState.inFlightPrime = null;
            motionPosterState.isPrimingFrame = false;
            motionPosterState.primeSeq += 1;
            motionPosterState.activeTrackId = rawTrack?.id || '';
            motionPosterState.activeTrackSig = trackSig;
            motionPosterState.activeAspectHint = '';
            $('np-motion-parallax-stage').classList.remove('has-video');
            setMotionPosterImages(fallbackCover, url);
            imgEl.classList.remove('hidden');
            motionPosterState.hasCustomVideo = false;
            updateMotionBindStatusUI(statusMsg, canClear);
            syncMotionPosterPlayState(Boolean(state.isPlaying));
            if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover();
          }
        };

        // 1. Check custom bound local video/GIF in IndexedDB (track-level first, then album-level)
        const candidates = getMotionCoverKeysForTrack(rawTrack, dispTrack);
        for (const cand of candidates) {
          const rec = await dbGet('kv', cand.key);
          if (seq !== motionPosterState.requestSeq) return;
          if (rec && rec.value && rec.value.blob) {
            if (motionPosterState.activeObjectUrl && motionPosterState.activeKey !== cand.key) {
              try { URL.revokeObjectURL(motionPosterState.activeObjectUrl); } catch {}
              motionPosterState.activeObjectUrl = '';
            }
            const url = motionPosterState.activeKey === cand.key && motionPosterState.activeObjectUrl
              ? motionPosterState.activeObjectUrl
              : URL.createObjectURL(rec.value.blob);
            motionPosterState.activeObjectUrl = url;
            motionPosterState.activeKey = cand.key;
            const isVideo = String(rec.value.mime || rec.value.blob.type || '').startsWith('video/');
            const label = cand.scope === 'album' ? '已绑定专辑动态封面' : '已绑定单曲动态封面';
            pushNativeLockScreenAnimatedArtwork(rawTrack?.id || '', '', '', '');
            showMediaSource(url, isVideo, label, true);
            return;
          }
        }

        // Release any stale local ObjectURL when current track has no custom bound video
        if (motionPosterState.activeObjectUrl) {
          try { URL.revokeObjectURL(motionPosterState.activeObjectUrl); } catch {}
          motionPosterState.activeObjectUrl = '';
          motionPosterState.activeKey = '';
        }

        // 2. Check online animated cover URL if provided by cloud source/plugin
        const remoteMotionUrl = rawTrack?.motionCoverUrl || rawTrack?.videoCoverUrl || '';
        if (remoteMotionUrl) {
          const isVid = /\.(mp4|m3u8|webm|mov)(\?|$)/i.test(remoteMotionUrl);
          const isMp4 = /\.mp4(\?|$)/i.test(remoteMotionUrl);
          if (isMp4 && state.diy.coverStyle === 'motion') {
            pushNativeLockScreenAnimatedArtwork(rawTrack?.id || '', `remote_${rawTrack?.id || ''}`, remoteMotionUrl, remoteMotionUrl);
          } else {
            pushNativeLockScreenAnimatedArtwork(rawTrack?.id || '', '', '', '');
          }
          showMediaSource(remoteMotionUrl, isVid, '在线动态封面', false);
          return;
        }

        // 3. Auto-match multi-platform official animated covers (Priority: Apple Music > KuGou > Spotify Canvas)
        if (state.diy.coverStyle === 'motion' && state.diy.autoAppleMotion !== false && rawTrack) {
          const mKey = getMultiMotionCacheKey(rawTrack, dispTrack);
          const aMeta = getAppleMotionLookupMeta(rawTrack, dispTrack);
          const hasCachedHit = appleMotionState.cacheLoaded && (
            (aMeta.cleanAlbum && appleMotionState.cache.get(aMeta.cacheKey)?.status === 'hit') ||
            appleMotionState.cache.get(mKey)?.status === 'hit'
          );
          if (!hasCachedHit && motionPosterState.activeTrackSig !== trackSig) {
            showStaticMotion('正在匹配多平台官方动态封面…', false);
          }
          const playback = await lookupMultiPlatformMotionCover(rawTrack, dispTrack);
          if (seq !== motionPosterState.requestSeq || state.diy.coverStyle !== 'motion') return;
          if (playback && playback.primaryUrl) {
            pushNativeLockScreenAnimatedArtwork(
              rawTrack.id || '',
              playback.artworkId || `${playback.provider}_${rawTrack.id || ''}`,
              playback.mp4Tall || (/\.mp4(\?|$)/i.test(playback.primaryUrl) ? playback.primaryUrl : ''),
              playback.mp4Square || (/\.mp4(\?|$)/i.test(playback.primaryUrl) ? playback.primaryUrl : '')
            );
            showMediaSource(
              playback.primaryUrl,
              true,
              playback.label || '官方动态封面',
              false,
              playback.fallbackUrl || '',
              playback.mp4Square || playback.primaryUrl,
              playback.kind || playback.aspectLabel || '',
              playback.artworkUrl || '',
              playback.albumId || ''
            );
            return;
          }
        }

        // 4. Fallback: Full-frame HD static cover + Apple Music-style fluid mesh color backdrop
        pushNativeLockScreenAnimatedArtwork(rawTrack?.id || '', '', '', '');
        showStaticMotion('当前使用流体主色封面渲染', false);
      }

      function refreshCurrentMotionPoster() {
        const raw = state.tracks.find((t) => t.id === state.currentTrackId) || null;
        if (!raw) {
          syncMotionPosterForTrack(null, { cover: DEFAULT_APP_COVER });
          return;
        }
        syncMotionPosterForTrack(raw, getTrackDisplay(raw));
      }

      function triggerBindMotionCover(scope = 'track', targetTrackId = null) {
        const tid = targetTrackId || state.currentTrackId;
        if (!tid) {
          showToast('请先选择或播放一首歌曲');
          return;
        }
        motionPosterState.pendingScope = scope === 'album' ? 'album' : 'track';
        motionPosterState.pendingTrackId = tid;
        const inp = $('input-motion-cover-file');
        if (inp) {
          inp.value = '';
          inp.click();
        }
      }

      function bindMotionPosterEventsOnce() {
        if (motionPosterState.bound) return;
        motionPosterState.bound = true;

        const syncAspectOnViewportChange = () => applyMotionMediaAspectClass(motionPosterState.activeAspectHint);
        window.addEventListener('resize', syncAspectOnViewportChange, { passive: true });
        window.addEventListener('orientationchange', syncAspectOnViewportChange, { passive: true });
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) {
            markMotionVideoSurfaceDirty(true);
          } else {
            ensureMotionPosterVisible({ fromResume: true });
          }
        });
        window.addEventListener('pageshow', () => {
          if (!document.hidden) ensureMotionPosterVisible({ fromResume: true });
        });
        window.addEventListener('focus', () => {
          if (!document.hidden && isMotionPosterVisibleOnScreen()) ensureMotionPosterVisible({ fromResume: true });
        });

        on('btn-np-auto-apple-motion', async () => {
          state.diy.autoAppleMotion = state.diy.autoAppleMotion === false;
          applyDiySettings();
          await saveAppState();
          showToast(state.diy.autoAppleMotion ? '已开启多平台官方动态封面自动匹配（Apple Music 优先）' : '已关闭自动匹配，仅使用本地绑定或流体渲染');
        });
        on('btn-save-spotify-canvas-api', async () => {
          const inp = $('input-spotify-canvas-api');
          const val = String((inp && inp.value) || '').trim();
          if (val && !/^https?:\/\//i.test(val)) {
            showToast('请输入以 http:// 或 https:// 开头的接口地址');
            return;
          }
          state.diy.spotifyCanvasApiUrl = val;
          // Clear miss cache so tracks can immediately try the newly added Spotify Canvas endpoint
          appleMotionState.cache.forEach((v, k) => {
            if (v && v.status === 'miss') appleMotionState.cache.delete(k);
          });
          scheduleSaveAppleMotionCache();
          await saveAppState();
          refreshCurrentMotionPoster();
          showToast(val ? '已保存 Spotify Canvas 接口地址' : '已清除自定义 Spotify Canvas 接口');
        });
        on('btn-np-bind-motion-track', () => triggerBindMotionCover('track', state.currentTrackId));
        on('btn-np-bind-motion-album', () => triggerBindMotionCover('album', state.currentTrackId));
        on('btn-sheet-bind-motion', () => {
          const tid = state.actionTargetTrackId || state.currentTrackId;
          closeAllBottomSheets();
          triggerBindMotionCover('track', tid);
        });
        on('btn-np-clear-motion', async () => {
          const raw = state.tracks.find((t) => t.id === state.currentTrackId);
          if (!raw) return;
          const disp = getTrackDisplay(raw);
          const keys = getMotionCoverKeysForTrack(raw, disp);
          for (const k of keys) {
            await dbDelete('kv', k.key);
          }
          if (motionPosterState.activeObjectUrl) {
            try { URL.revokeObjectURL(motionPosterState.activeObjectUrl); } catch {}
            motionPosterState.activeObjectUrl = '';
            motionPosterState.activeKey = '';
          }
          refreshCurrentMotionPoster();
          showToast('已清除自定义动态封面');
        });

        const fileInp = $('input-motion-cover-file');
        if (fileInp) {
          fileInp.addEventListener('change', async () => {
            const file = fileInp.files && fileInp.files[0];
            if (!file) return;
            if (file.size > 45 * 1024 * 1024) {
              showToast('视频文件超过 45MB，建议使用更短的循环片段');
              return;
            }
            const raw = state.tracks.find((t) => t.id === motionPosterState.pendingTrackId);
            if (!raw) return;
            const disp = getTrackDisplay(raw);
            const isAlbum = motionPosterState.pendingScope === 'album' && disp.album && disp.album !== '未知专辑';
            const key = isAlbum
              ? `motion_cover_album:${String(disp.album).trim().toLowerCase()}`
              : `motion_cover_track:${raw.id}`;
            const ok = await dbPut('kv', {
              key,
              value: { blob: file, mime: file.type || 'video/mp4', name: file.name, updatedAt: Date.now() }
            });
            if (!ok) {
              showToast('保存动态封面失败，存储空间可能不足');
              return;
            }
            // Automatically switch to Motion Poster style so user sees the result right away
            if (state.diy.coverStyle !== 'motion') {
              state.diy.coverStyle = 'motion';
              await saveAppState();
              applyDiySettings();
            } else {
              refreshCurrentMotionPoster();
            }
            showToast(isAlbum ? `已为专辑「${disp.album}」绑定动态封面` : `已为「${disp.title}」绑定动态封面`);
          });
        }
      }

      function syncHapticsButton() {
        const enabled = state.diy.buttonHaptics !== false;
        const btn = $('btn-diy-haptics');
        const pill = $('diy-haptics-pill');
        if (btn) btn.setAttribute('aria-checked', String(enabled));
        if (pill) {
          pill.textContent = enabled ? '已开启' : '已关闭';
          pill.classList.toggle('fg-accent-pill', enabled);
          pill.classList.toggle('bg-white/10', !enabled);
          pill.classList.toggle('text-white/55', !enabled);
          pill.classList.toggle('border', !enabled);
          pill.classList.toggle('border-white/15', !enabled);
        }
      }

      function applyDiySettings() {
        syncHapticsButton();
        const d = state.diy;
        const orientMode = d.orientationMode || 'auto';
        document.querySelectorAll('.diy-orient-btn').forEach((btn) => {
          const active = btn.dataset.orientMode === orientMode;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('border-white/25', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/70', !active);
          btn.classList.toggle('border-transparent', !active);
        });
        applyNativeOrientationMode(orientMode, false);

        const accentMode = typeof getGlobalAccentMode === 'function' ? getGlobalAccentMode(d) : 'glass';
        const dynAccentPill = $('diy-dynamic-accent-pill');
        if (dynAccentPill) {
          dynAccentPill.textContent = accentMode === 'glass' ? '液态玻璃' : accentMode === 'cover' ? '跟随封面' : '经典冰蓝';
          dynAccentPill.classList.toggle('is-liquid-glass', accentMode === 'glass');
          dynAccentPill.classList.toggle('is-classic-ice', accentMode === 'ice');
        }
        document.querySelectorAll('.diy-accent-mode-btn').forEach((btn) => {
          const active = btn.dataset.accentMode === accentMode;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('border-white/25', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/70', !active);
          btn.classList.toggle('border-transparent', !active);
        });
        if (typeof syncGlobalAccentTokensFromCache === 'function') syncGlobalAccentTokensFromCache();

        const isLandNow = window.innerWidth > window.innerHeight;

        // Home Wallpaper (supports dedicated landscape wallpaper with portrait fallback)
        const effectiveHomeBg = (isLandNow && d.homeBgLandscapeUrl) ? d.homeBgLandscapeUrl : d.homeBgUrl;
        const homeHasCustom = Boolean(effectiveHomeBg);
        $('home-aurora-layer').classList.toggle('hidden', homeHasCustom);
        $('home-custom-bg-layer').classList.toggle('hidden', !homeHasCustom);
        if (homeHasCustom) {
          $('home-custom-bg-img').src = effectiveHomeBg;
          $('home-custom-bg-img').style.filter = `blur(${d.homeBlur}px)`;
          $('home-custom-bg-dim').style.backgroundColor = `rgba(0, 0, 0, ${d.homeDim / 100})`;
        }
        const homeLandStatus = $('diy-home-land-status');
        if (homeLandStatus) {
          homeLandStatus.textContent = d.homeBgLandscapeUrl ? '已设置横屏专属壁纸' : '未设置（默认沿用竖屏）';
          homeLandStatus.className = d.homeBgLandscapeUrl ? 'text-[11px] text-sky-300' : 'text-[11px] text-white/45';
        }
        const homeBgSummary = $('diy-home-bg-summary');
        if (homeBgSummary) {
          homeBgSummary.textContent = (d.homeBgUrl && d.homeBgLandscapeUrl)
            ? '竖 / 横屏壁纸'
            : d.homeBgUrl
            ? '自定义壁纸'
            : d.homeBgLandscapeUrl
            ? '横屏自定义'
            : '默认流光';
        }
        $('diy-home-dim').value = d.homeDim;
        $('diy-home-dim-val').textContent = `${d.homeDim}%`;
        $('diy-home-blur').value = d.homeBlur;
        $('diy-home-blur-val').textContent = `${d.homeBlur}px`;

        // Player Background Mode (supports dedicated landscape wallpaper with portrait fallback)
        const effectivePlayerBg = (isLandNow && d.playerBgLandscapeUrl) ? d.playerBgLandscapeUrl : d.playerBgUrl;
        const showPlayerAurora = d.playerBgMode === 'aurora';
        const showPlayerCustom = d.playerBgMode === 'custom' && Boolean(effectivePlayerBg);
        $('player-aurora-layer').classList.toggle('hidden', !showPlayerAurora);
        $('player-custom-bg-layer').classList.toggle('hidden', !showPlayerCustom);
        if (showPlayerCustom) {
          $('player-custom-bg-img').src = effectivePlayerBg;
          $('player-custom-bg-img').style.filter = `blur(${d.playerBlur}px)`;
          $('player-custom-bg-dim').style.backgroundColor = `rgba(0, 0, 0, ${d.playerDim / 100})`;
        }
        const playerLandStatus = $('diy-player-land-status');
        if (playerLandStatus) {
          playerLandStatus.textContent = d.playerBgLandscapeUrl ? '已设置横屏专属壁纸' : '未设置（默认沿用竖屏）';
          playerLandStatus.className = d.playerBgLandscapeUrl ? 'text-[11px] text-sky-300' : 'text-[11px] text-white/45';
        }
        const playerBgSummary = $('diy-player-bg-summary');
        if (playerBgSummary) {
          const pModeNames = { aurora: '封面流光溢彩', custom: '自定义壁纸', oled: '纯净深邃黑' };
          playerBgSummary.textContent = pModeNames[d.playerBgMode] || '封面流光溢彩';
        }
        const stageToggleBtn = $('btn-np-stage-lyrics');
        if (stageToggleBtn) {
          const onStage = d.landscapeStageLyrics !== false;
          stageToggleBtn.classList.toggle('bg-sky-500', onStage);
          stageToggleBtn.classList.toggle('bg-white/15', !onStage);
          stageToggleBtn.classList.toggle('justify-end', onStage);
          stageToggleBtn.classList.toggle('justify-start', !onStage);
        }
        const toStageBtn = $('btn-lyrics-to-stage');
        if (toStageBtn) {
          toStageBtn.classList.toggle('is-stage-enabled', d.landscapeStageLyrics !== false);
        }
        document.querySelectorAll('.diy-player-bg-btn').forEach((btn) => {
          const active = btn.dataset.playerBg === d.playerBgMode;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('border-white/25', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/70', !active);
          btn.classList.toggle('border-transparent', !active);
        });
        $('diy-player-dim').value = d.playerDim;
        $('diy-player-dim-val').textContent = `${d.playerDim}%`;
        $('diy-player-blur').value = d.playerBlur;
        $('diy-player-blur-val').textContent = `${d.playerBlur}px`;

        // Cover Visual Style
        document.querySelectorAll('.diy-cover-style-btn').forEach((btn) => {
          const active = btn.dataset.coverStyle === d.coverStyle;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('border-white/25', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/70', !active);
          btn.classList.toggle('border-transparent', !active);
        });
        const isMotionStyle = d.coverStyle === 'motion';
        $('cover-style-rounded').classList.toggle('hidden', d.coverStyle !== 'rounded');
        $('cover-style-vinyl').classList.toggle('hidden', d.coverStyle !== 'vinyl');
        $('cover-style-disc').classList.toggle('hidden', d.coverStyle !== 'disc');
        const npModalEl = $('now-playing-modal');
        if (npModalEl) npModalEl.classList.toggle('is-motion-poster', isMotionStyle);
        const motionBindRow = $('np-motion-bind-row');
        if (motionBindRow) motionBindRow.classList.toggle('hidden', !isMotionStyle);
        const autoAppleBtn = $('btn-np-auto-apple-motion');
        if (autoAppleBtn) {
          const appleOn = d.autoAppleMotion !== false;
          autoAppleBtn.classList.toggle('bg-sky-400/80', appleOn);
          autoAppleBtn.classList.toggle('bg-white/15', !appleOn);
          autoAppleBtn.classList.toggle('justify-end', appleOn);
          autoAppleBtn.classList.toggle('justify-start', !appleOn);
        }
        const spCanvasInp = $('input-spotify-canvas-api');
        if (spCanvasInp && document.activeElement !== spCanvasInp) {
          spCanvasInp.value = d.spotifyCanvasApiUrl || '';
        }
        if (isMotionStyle && typeof refreshCurrentMotionPoster === 'function') {
          refreshCurrentMotionPoster();
        } else if (!isMotionStyle) {
          if (typeof markMotionVideoSurfaceDirty === 'function') markMotionVideoSurfaceDirty(true);
          else if (typeof pauseMotionPosterVideo === 'function') pauseMotionPosterVideo();
          if (typeof stopMotionPosterLiveLoop === 'function') stopMotionPosterLiveLoop();
        }

        const isCircularCover = d.coverStyle === 'vinyl' || d.coverStyle === 'disc';
        $('np-cover-ambient-glow').classList.toggle('rounded-full', isCircularCover);
        $('np-cover-ambient-glow').classList.toggle('rounded-[36px]', !isCircularCover);
        $('np-cover-glint').classList.toggle('rounded-full', isCircularCover);
        $('np-cover-glint').classList.toggle('rounded-[32px]', !isCircularCover);

        // #2 Audio Waves 4-mode ('bars' | 'wave' | 'pulse' | 'off')
        if (!d.waveStyle) d.waveStyle = 'bars';
        if (d.showWaves === false) d.waveStyle = 'off';
        if ('showWaves' in d) delete d.showWaves;
        const waveWrap = $('np-rhythm-waves');
        if (waveWrap) {
          const isWaveOff = d.waveStyle === 'off';
          waveWrap.classList.remove('hidden');
          waveWrap.dataset.waveOff = isWaveOff ? '1' : '0';
          waveWrap.querySelectorAll('.rhythm-bar').forEach((b) => {
            b.style.display = isWaveOff ? 'none' : '';
          });
          let offHint = $('np-wave-off-hint');
          if (isWaveOff) {
            if (!offHint) {
              offHint = document.createElement('span');
              offHint.id = 'np-wave-off-hint';
              offHint.className = 'text-[10px] text-white/35 tracking-wider select-none transition-opacity duration-500';
              offHint.textContent = '律动波纹已关闭 · 轻点切换';
              waveWrap.appendChild(offHint);
            }
            if (window._showWaveOffHintPending) {
              window._showWaveOffHintPending = false;
              offHint.classList.remove('hidden');
              offHint.style.opacity = '1';
              if (window._waveOffHintTimer) clearTimeout(window._waveOffHintTimer);
              window._waveOffHintTimer = setTimeout(() => {
                window._waveOffHintTimer = 0;
                const el = $('np-wave-off-hint');
                if (el) el.style.opacity = '0';
              }, 3000);
            } else if (!window._waveOffHintTimer) {
              offHint.classList.remove('hidden');
              offHint.style.opacity = '0';
            }
          } else if (offHint) {
            if (window._waveOffHintTimer) {
              clearTimeout(window._waveOffHintTimer);
              window._waveOffHintTimer = 0;
            }
            offHint.classList.add('hidden');
            offHint.style.opacity = '0';
          }
        }

        // #10 Lyric Font Size (now in #sheet-np-settings fluid slider) & Glass Opacity
        document.documentElement.style.setProperty('--lyric-font-px', `${d.lyricFontSize}px`);
        const lSizeEl = $('diy-lyric-size');
        const lSizeVal = $('diy-lyric-size-val');
        const lSizeFill = $('lyric-size-fill');
        const lSizeThumb = $('lyric-size-thumb');
        const lSizePct = Math.max(0, Math.min(100, ((Number(d.lyricFontSize || 21) - 14) / 14) * 100));
        if (lSizeEl) lSizeEl.value = String(d.lyricFontSize);
        if (lSizeVal) lSizeVal.textContent = `${d.lyricFontSize}px`;
        if (lSizeFill) { lSizeFill.style.left = '0%'; lSizeFill.style.width = `${lSizePct}%`; }
        if (lSizeThumb) lSizeThumb.style.left = `${lSizePct}%`;

        const alpha = (d.glassAlpha / 100).toFixed(2);
        const borderAlpha = Math.min(0.38, d.glassAlpha / 100 + 0.08).toFixed(2);
        document.documentElement.style.setProperty('--glass-alpha', alpha);
        document.documentElement.style.setProperty('--glass-border', borderAlpha);
        const glassSlider = $('diy-glass-alpha');
        const glassVal = $('diy-glass-val');
        if (glassSlider) glassSlider.value = d.glassAlpha;
        if (glassVal) glassVal.textContent = `${d.glassAlpha}%`;

        const songAlphaVal = d.songCardAlpha ?? 11;
        document.documentElement.style.setProperty('--song-card-alpha', (songAlphaVal / 100).toFixed(2));
        const songAlphaSlider = $('diy-song-alpha');
        const songAlphaLabel = $('diy-song-alpha-val');
        if (songAlphaSlider) songAlphaSlider.value = songAlphaVal;
        if (songAlphaLabel) songAlphaLabel.textContent = `${songAlphaVal}%`;

        applyPlaylistLayoutUI();
        applyLyricStyleUI();
        applyLibraryLogoStyle(false);
        updatePlayerEffectButtons();
        if (typeof syncRibbonInspectDynamicState === 'function' && typeof cfState !== 'undefined' && cfState.ribbonInspecting) {
          syncRibbonInspectDynamicState();
        }
      }

      const LIB_LOGO_STYLES = ['classic', 'glass-serif', 'pixel-gothic'];
      let _libLogoSwitchTimer = 0;

      function setLibrarySubtitle(sourceOrFull, countText) {
        const srcEl = $('library-subtitle-source');
        const cntEl = $('library-subtitle-count');
        const wrap = $('library-subtitle');
        let src = String(sourceOrFull || '').trim();
        let cnt = countText !== undefined ? String(countText || '').trim() : '';
        if (countText === undefined) {
          const sepIdx = src.indexOf(' · ');
          if (sepIdx >= 0) {
            cnt = src.slice(sepIdx + 3).trim();
            src = src.slice(0, sepIdx).trim();
          }
        }
        if (srcEl && cntEl) {
          srcEl.textContent = src;
          cntEl.textContent = cnt;
          cntEl.style.display = cnt ? '' : 'none';
        } else if (wrap) {
          wrap.textContent = cnt ? `${src} · ${cnt}` : src;
        }
      }

      function applyLibraryLogoStyle(animate = false) {
        const btn = $('btn-lib-logo-cycle');
        if (!btn) return;
        const raw = state.diy && state.diy.libLogoStyle;
        const style = LIB_LOGO_STYLES.includes(raw) ? raw : 'classic';
        if (state.diy) state.diy.libLogoStyle = style;
        if (style === 'pixel-gothic') {
          const img = $('lib-logo-pixel-img');
          if (img && !img.getAttribute('src') && typeof FENG_PIXEL_GOTHIC_LOGO_URI === 'string' && FENG_PIXEL_GOTHIC_LOGO_URI) {
            img.src = FENG_PIXEL_GOTHIC_LOGO_URI;
          }
        }
        btn.dataset.logoStyle = style;
        if (animate) {
          btn.classList.remove('is-logo-switching');
          void btn.offsetWidth;
          btn.classList.add('is-logo-switching');
          if (_libLogoSwitchTimer) clearTimeout(_libLogoSwitchTimer);
          _libLogoSwitchTimer = setTimeout(() => {
            _libLogoSwitchTimer = 0;
            btn.classList.remove('is-logo-switching');
          }, 380);
        }
      }

      function cycleLibraryLogoStyle() {
        const cur = (state.diy && LIB_LOGO_STYLES.includes(state.diy.libLogoStyle)) ? state.diy.libLogoStyle : 'classic';
        const next = LIB_LOGO_STYLES[(LIB_LOGO_STYLES.indexOf(cur) + 1) % LIB_LOGO_STYLES.length];
        if (state.diy) state.diy.libLogoStyle = next;
        applyLibraryLogoStyle(true);
        triggerHaptic(10);
        saveAppState();
      }

      // =========================================================================
      // INTERACTIVE RHYTHM WAVE VISUALIZER & WEB AUDIO AMBIENT MIXER
      // =========================================================================
      let audioCtx = null;
      let analyserNode = null;
      let analyserData = null;
      let timeDomainData = null;
      let eqNodes = [];
      let masterGainNode = null;
      let reverbNode = null;
      let reverbDryGain = null;
      let reverbWetGain = null;
      let currentWebReverbPreset = 'off';

      const REVERB_PRESETS = {
        off: { label: '关闭', wet: 0, dry: 1.0, sec: 0, decay: 1, lp: 18000 },
        hall: { label: '音乐大厅', wet: 0.34, dry: 0.88, sec: 2.3, decay: 2.7, lp: 6800 },
        livehouse: { label: 'Livehouse', wet: 0.28, dry: 0.92, sec: 1.35, decay: 2.4, lp: 5400 },
        vinyl_room: { label: '黑胶暖房', wet: 0.22, dry: 0.95, sec: 0.78, decay: 3.1, lp: 3400 },
        midnight: { label: '深夜小窝', wet: 0.40, dry: 0.84, sec: 3.0, decay: 2.2, lp: 4200 }
      };

      const EQ_BAND_CONFIG = [
        { type: 'lowshelf', freq: 60, q: 1 },
        { type: 'peaking', freq: 230, q: 1 },
        { type: 'peaking', freq: 910, q: 1 },
        { type: 'peaking', freq: 3600, q: 1 },
        { type: 'highshelf', freq: 14000, q: 1 }
      ];
      const EQ_PRESETS = {
        flat: [0, 0, 0, 0, 0],
        harman: [4.5, 1.0, -0.5, 2.5, 1.5],
        bass: [6, 4, 0, 0, 1],
        vocal: [-2, 1, 4, 3, 1],
        electronic: [5, 2, -1, 3, 5],
        jbl: [5.5, 2.0, -1.0, 2.0, 3.0],
        sennheiser: [1.5, 0.5, 1.5, 2.5, 2.0],
        bose: [4.0, 2.5, 0.5, 1.0, -1.0]
      };
      const EQ_PRESET_LABELS = {
        flat: '平坦参考',
        harman: '哈曼目标曲线',
        bass: '低音增强',
        vocal: '人声清透',
        electronic: '电子律动',
        jbl: 'JBL 风格',
        sennheiser: '森海塞尔风格',
        bose: 'Bose 风格',
        custom: '自定义'
      };

      const audioFxRuntime = {
        loudnessGain: 1,
        crossFadeFactor: 1,
        sleepFadeFactor: 1,
        fadeOutTriggered: false,
        pendingManualFade: false,
        loudnessTrackId: null,
        loudnessSumSq: 0,
        loudnessSamples: 0
      };

      function syncNativeAudioFxToIos(rampSec = 0.08) {
        if (!hasNativeAudioBridge()) return;
        const fx = state.audioFx || {};
        const fade = Math.min(audioFxRuntime.crossFadeFactor, audioFxRuntime.sleepFadeFactor);
        const loud = fx.loudnessEnabled ? (audioFxRuntime.loudnessGain || 1) : 1;
        postNativeAudioMessage({
          action: 'setAudioFx',
          eqEnabled: Boolean(fx.eqEnabled) && !eqAbBypassActive,
          eqGains: (fx.eqGains || [0, 0, 0, 0, 0]).map((g) => Math.max(-12, Math.min(12, Number(g) || 0))),
          reverbPreset: String(fx.reverbPreset || 'off'),
          fadeEnabled: Boolean(fx.fadeEnabled),
          fadeSecs: Math.max(0, Math.min(8, Number(fx.fadeSecs) || 0)),
          gaplessEnabled: fx.gaplessEnabled !== false,
          loudnessGain: Math.max(0.25, Math.min(2.0, Number(loud) || 1)),
          fadeFactor: Math.max(0, Math.min(1, Number(fade))),
          rampSec: Math.max(0.02, Number(rampSec) || 0.08)
        });
      }

      function applyMasterGain(rampSec = 0.05) {
        if (hasNativeAudioBridge()) {
          syncNativeAudioFxToIos(rampSec);
          return;
        }
        if (!masterGainNode || !audioCtx) return;
        rawAudio.volume = 1;
        const fade = Math.min(audioFxRuntime.crossFadeFactor, audioFxRuntime.sleepFadeFactor);
        const target = Math.max(0, Math.min(2.0, audioFxRuntime.loudnessGain * fade));
        const now = audioCtx.currentTime;
        try {
          masterGainNode.gain.cancelScheduledValues(now);
          masterGainNode.gain.setValueAtTime(masterGainNode.gain.value, now);
          if (rampSec <= 0.015) {
            masterGainNode.gain.setValueAtTime(target, now);
          } else {
            masterGainNode.gain.linearRampToValueAtTime(target, now + rampSec);
          }
        } catch {
          masterGainNode.gain.value = target;
        }
      }

      let eqAbBypassActive = false;

      function applyEqNodeGains() {
        if (hasNativeAudioBridge()) {
          syncNativeAudioFxToIos(0.06);
        }
        if (!eqNodes.length) return;
        const enabled = Boolean(state.audioFx.eqEnabled) && !eqAbBypassActive;
        const gains = state.audioFx.eqGains || [0, 0, 0, 0, 0];
        eqNodes.forEach((node, i) => {
          node.gain.value = enabled ? Math.max(-12, Math.min(12, Number(gains[i]) || 0)) : 0;
        });
      }

      function createSyntheticImpulseResponse(ctx, durationSec, decay, lpFreq) {
        const sr = ctx.sampleRate || 44100;
        const length = Math.max(1024, Math.min(sr * 4, Math.floor(sr * Math.max(0.2, durationSec))));
        const impulse = ctx.createBuffer(2, length, sr);
        const dt = 1 / sr;
        const rc = 1 / (2 * Math.PI * Math.max(800, lpFreq || 6000));
        const alpha = dt / (rc + dt);
        for (let ch = 0; ch < 2; ch++) {
          const data = impulse.getChannelData(ch);
          let lp = 0;
          let seed = (ch + 1) * 19381;
          for (let i = 0; i < length; i++) {
            seed = (seed * 16807) % 2147483647;
            const white = (seed / 1073741823.5) - 1;
            lp += alpha * (white - lp);
            const env = Math.pow(1 - i / length, decay);
            const preDelay = i < Math.floor(sr * 0.012) ? (i / Math.max(1, sr * 0.012)) * 0.35 : 1;
            data[i] = lp * env * preDelay;
          }
        }
        return impulse;
      }

      function applySpatialReverb() {
        const presetKey = REVERB_PRESETS[state.audioFx?.reverbPreset] ? state.audioFx.reverbPreset : 'off';
        if (hasNativeAudioBridge()) {
          syncNativeAudioFxToIos(0.06);
        }
        if (!audioCtx || !reverbNode || !reverbDryGain || !reverbWetGain) return;
        const cfg = REVERB_PRESETS[presetKey] || REVERB_PRESETS.off;
        const now = audioCtx.currentTime;
        if (presetKey !== 'off' && currentWebReverbPreset !== presetKey) {
          try {
            reverbNode.buffer = createSyntheticImpulseResponse(audioCtx, cfg.sec, cfg.decay, cfg.lp);
          } catch {}
        }
        currentWebReverbPreset = presetKey;
        try {
          reverbDryGain.gain.cancelScheduledValues(now);
          reverbWetGain.gain.cancelScheduledValues(now);
          reverbDryGain.gain.setTargetAtTime(cfg.dry, now, 0.03);
          reverbWetGain.gain.setTargetAtTime(cfg.wet, now, 0.03);
        } catch {
          reverbDryGain.gain.value = cfg.dry;
          reverbWetGain.gain.value = cfg.wet;
        }
      }

      function resetLoudnessAccumulator(trackId) {
        audioFxRuntime.loudnessTrackId = trackId || null;
        audioFxRuntime.loudnessSumSq = 0;
        audioFxRuntime.loudnessSamples = 0;
      }

      function sampleTrackLoudness(cur, dur) {
        if (hasNativeAudioBridge() || !analyserNode || !timeDomainData || !state.isPlaying) return;
        if (!state.currentTrackId || audioFxRuntime.loudnessTrackId !== state.currentTrackId) return;
        if (!Number.isFinite(dur) || dur < 16 || cur < 5 || cur > dur - 5) return;
        analyserNode.getByteTimeDomainData(timeDomainData);
        let sum = 0;
        for (let i = 0; i < timeDomainData.length; i++) {
          const v = (timeDomainData[i] - 128) / 128;
          sum += v * v;
        }
        const rmsSq = sum / timeDomainData.length;
        if (rmsSq > 0.00005) {
          audioFxRuntime.loudnessSumSq += rmsSq;
          audioFxRuntime.loudnessSamples++;
        }
      }

      function finalizeLoudnessMeasurement(trackId) {
        if (!trackId || audioFxRuntime.loudnessTrackId !== trackId) return;
        if (audioFxRuntime.loudnessSamples < 10) return;
        const avgRms = Math.sqrt(audioFxRuntime.loudnessSumSq / audioFxRuntime.loudnessSamples);
        if (!Number.isFinite(avgRms) || avgRms <= 0.001) return;
        const measuredDb = 20 * Math.log10(avgRms);
        const targetDb = -16;
        const corrDb = Math.max(-6, Math.min(6, targetDb - measuredDb));
        const gain = Number(Math.pow(10, corrDb / 20).toFixed(3));
        state.trackLoudness[trackId] = gain;
        resetLoudnessAccumulator(null);
        saveAppState();
      }

      function applyAudioFxUI() {
        const isNativeIos = hasNativeAudioBridge();
        const notice = $('np-audiofx-ios-notice');
        const controls = $('np-audiofx-controls');
        // iOS native AVAudioEngine FX is now supported — keep controls crisp & hide legacy notice
        if (notice) notice.classList.add('hidden');
        const eqViewNotice = $('eq-view-ios-notice');
        if (eqViewNotice) eqViewNotice.classList.add('hidden');
        if (controls) {
          controls.classList.remove('opacity-70', 'opacity-45', 'pointer-events-none');
        }

        const fx = state.audioFx;
        const fadeBtn = $('btn-fx-fade-toggle');
        if (fadeBtn) {
          fadeBtn.classList.toggle('bg-sky-500', fx.fadeEnabled);
          fadeBtn.classList.toggle('justify-end', fx.fadeEnabled);
          fadeBtn.classList.toggle('bg-white/15', !fx.fadeEnabled);
          fadeBtn.classList.toggle('justify-start', !fx.fadeEnabled);
        }
        document.querySelectorAll('.fx-fade-btn').forEach((btn) => {
          const active = Number(btn.dataset.fadeSec) === Number(fx.fadeSecs);
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/75', !active);
        });

        const eqBtn = $('btn-fx-eq-toggle');
        if (eqBtn) {
          eqBtn.classList.toggle('bg-sky-500', fx.eqEnabled);
          eqBtn.classList.toggle('justify-end', fx.eqEnabled);
          eqBtn.classList.toggle('bg-white/15', !fx.eqEnabled);
          eqBtn.classList.toggle('justify-start', !fx.eqEnabled);
        }
        document.querySelectorAll('.fx-eq-preset-btn').forEach((btn) => {
          const active = btn.dataset.eqPreset === fx.eqPreset;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/75', !active);
        });
        const gains = fx.eqGains || [0, 0, 0, 0, 0];
        let maxBoost = 0;
        for (let i = 0; i < 5; i++) {
          const val = Math.max(-12, Math.min(12, Number(gains[i]) || 0));
          if (val > maxBoost) maxBoost = val;
          const sl = $(`eq-slider-${i}`);
          const fill = $(`eq-fill-${i}`);
          const thumb = $(`eq-thumb-${i}`);
          const lbl = $(`eq-val-${i}`);
          if (sl) sl.value = String(val);
          if (lbl) lbl.textContent = `${val > 0 ? '+' : ''}${val.toFixed(1)}`;
          const pct = ((val + 12) / 24) * 100;
          if (thumb) thumb.style.bottom = `${pct}%`;
          if (fill) {
            if (val >= 0) {
              fill.style.bottom = '50%';
              fill.style.height = `${(val / 12) * 50}%`;
            } else {
              const h = (-val / 12) * 50;
              fill.style.bottom = `${50 - h}%`;
              fill.style.height = `${h}%`;
            }
          }
        }
        const headroomEl = $('eq-headroom-val');
        if (headroomEl) {
          headroomEl.textContent = `PEAK ${maxBoost > 0 ? '+' : ''}${maxBoost.toFixed(1)} dB`;
        }
        const abBtn = $('btn-eq-ab-compare');
        if (abBtn) {
          abBtn.classList.toggle('bg-amber-400/25', eqAbBypassActive);
          abBtn.classList.toggle('border-amber-300/50', eqAbBypassActive);
          abBtn.classList.toggle('text-amber-200', eqAbBypassActive);
          abBtn.textContent = eqAbBypassActive ? '原声直通' : 'A/B 对比';
        }

        const loudBtn = $('btn-fx-loudness-toggle');
        if (loudBtn) {
          loudBtn.classList.toggle('bg-sky-500', fx.loudnessEnabled);
          loudBtn.classList.toggle('justify-end', fx.loudnessEnabled);
          loudBtn.classList.toggle('bg-white/15', !fx.loudnessEnabled);
          loudBtn.classList.toggle('justify-start', !fx.loudnessEnabled);
        }
        const gaplessOn = fx.gaplessEnabled !== false;
        const gapBtn = $('btn-fx-gapless-toggle');
        if (gapBtn) {
          gapBtn.classList.toggle('bg-sky-500', gaplessOn);
          gapBtn.classList.toggle('justify-end', gaplessOn);
          gapBtn.classList.toggle('bg-white/15', !gaplessOn);
          gapBtn.classList.toggle('justify-start', !gaplessOn);
        }
        if (hasOnlineSources() && typeof OnlineBridge.syncAudioFxUI === 'function') {
          OnlineBridge.syncAudioFxUI(fx);
        }

        // Sync EQ & spatial reverb entry badges, master status label, custom presets & response curve
        const revKey = REVERB_PRESETS[fx.reverbPreset] ? fx.reverbPreset : 'off';
        const revLabel = (REVERB_PRESETS[revKey] || REVERB_PRESETS.off).label;
        document.querySelectorAll('.fx-reverb-preset-btn').forEach((btn) => {
          const active = btn.dataset.reverbPreset === revKey;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('border-sky-300/45', active);
          btn.classList.toggle('bg-white/6', !active);
          btn.classList.toggle('text-white/75', !active);
        });
        const eqRevLbl = $('eq-reverb-status-lbl');
        if (eqRevLbl) eqRevLbl.textContent = revLabel;

        let activeLabel = EQ_PRESET_LABELS[fx.eqPreset] || '自定义';
        if (String(fx.eqPreset || '').startsWith('user:')) {
          const cid = fx.eqPreset.slice(5);
          const cp = (fx.customPresets || []).find((p) => p.id === cid);
          activeLabel = cp ? cp.name : '自定义';
        }
        const entryBadge = $('np-eq-entry-badge');
        if (entryBadge) {
          if (fx.eqEnabled && revKey !== 'off') entryBadge.textContent = `${activeLabel} · ${revLabel}`;
          else if (fx.eqEnabled) entryBadge.textContent = activeLabel;
          else if (revKey !== 'off') entryBadge.textContent = revLabel;
          else entryBadge.textContent = '已关闭';
        }
        const eqPresetLbl = $('eq-current-preset-label');
        if (eqPresetLbl) eqPresetLbl.textContent = fx.eqEnabled ? activeLabel : `${activeLabel}（未启用）`;
        const eqMasterLbl = $('eq-master-status-lbl');
        if (eqMasterLbl) eqMasterLbl.textContent = fx.eqEnabled ? '已开启' : '已关闭';
        renderCustomEqPresets();
        drawEqResponseCurve();
      }

      let eqCurveRafId = null;
      let eqDragBandIdx = -1;
      let eqHoloPhase = 0;
      const EQ_BAND_NORM_XS = [0.08, 0.29, 0.50, 0.71, 0.92];

      // Exact Fritsch-Carlson monotonic cubic Hermite spline:
      // Guaranteed to pass PIXEL-FOR-PIXEL through all 5 (EQ_BAND_NORM_XS[i], gains[i]) nodes with zero overshoot!
      function evalEqCurveAtNormX(t, gains) {
        const xs = EQ_BAND_NORM_XS;
        const ys = gains;
        if (t <= xs[0]) return ys[0];
        if (t >= xs[4]) return ys[4];

        const d = [];
        for (let i = 0; i < 4; i++) {
          d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
        }
        const m = [d[0], 0, 0, 0, d[3]];
        for (let i = 1; i < 4; i++) {
          if (d[i - 1] * d[i] <= 0) m[i] = 0;
          else m[i] = (d[i - 1] + d[i]) * 0.5;
        }
        for (let i = 0; i < 4; i++) {
          if (Math.abs(d[i]) < 1e-6) {
            m[i] = 0;
            m[i + 1] = 0;
          } else {
            const a = m[i] / d[i];
            const b = m[i + 1] / d[i];
            const s = a * a + b * b;
            if (s > 9) {
              const tau = 3 / Math.sqrt(s);
              m[i] = tau * a * d[i];
              m[i + 1] = tau * b * d[i];
            }
          }
        }

        let seg = 0;
        for (let i = 0; i < 4; i++) {
          if (t >= xs[i] && t <= xs[i + 1]) {
            seg = i;
            break;
          }
        }
        const h = xs[seg + 1] - xs[seg];
        const u = (t - xs[seg]) / h;
        const u2 = u * u;
        const u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1;
        const h10 = u3 - 2 * u2 + u;
        const h01 = -2 * u3 + 3 * u2;
        const h11 = u3 - u2;
        return Math.max(-12, Math.min(12, h00 * ys[seg] + h10 * h * m[seg] + h01 * ys[seg + 1] + h11 * h * m[seg + 1]));
      }

      function holoDotColor(nx, shimmerShift, alpha) {
        // Reference-faithful vibrant acoustic spectrum:
        // Teal/Mint (60Hz) -> Fresh Lime (230Hz) -> Warm Gold (910Hz) -> Sunset Coral-Orange (3.6kHz) -> Rose Pink (14kHz)
        const stops = [
          [45, 212, 191],  // vibrant teal-mint
          [148, 226, 72],  // fresh lime green
          [250, 204, 21],  // warm golden yellow
          [251, 146, 60],  // warm sunset orange
          [244, 114, 182]  // vibrant rose pink
        ];
        const p = Math.max(0, Math.min(0.999, nx + shimmerShift)) * (stops.length - 1);
        const idx = Math.floor(p);
        const f = p - idx;
        const c1 = stops[idx];
        const c2 = stops[Math.min(stops.length - 1, idx + 1)];
        const r = Math.round(c1[0] + (c2[0] - c1[0]) * f);
        const g = Math.round(c1[1] + (c2[1] - c1[1]) * f);
        const b = Math.round(c1[2] + (c2[2] - c1[2]) * f);
        return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
      }

      // Draw a razor-sharp knocked-out ♪ music note glyph centered inside each circle (font-independent vector path)
      function drawKnockoutNoteGlyph(ctx, cx, cy, dotR, alpha) {
        if (dotR < 2.6 || alpha <= 0.04) return;
        const s = dotR * 0.56; // glyph scale relative to circle radius
        ctx.save();
        ctx.translate(cx, cy);
        ctx.fillStyle = `rgba(7, 8, 10, ${alpha.toFixed(3)})`;
        ctx.strokeStyle = `rgba(7, 8, 10, ${alpha.toFixed(3)})`;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Tilted oval notehead (bottom-left of center)
        ctx.beginPath();
        ctx.ellipse(-s * 0.22, s * 0.44, s * 0.36, s * 0.27, -0.35, 0, Math.PI * 2);
        ctx.fill();

        // Crisp vertical stem
        ctx.lineWidth = Math.max(1.0, s * 0.24);
        ctx.beginPath();
        ctx.moveTo(s * 0.08, s * 0.36);
        ctx.lineTo(s * 0.08, -s * 0.68);
        ctx.stroke();

        // Curved eighth-note flag
        ctx.beginPath();
        ctx.moveTo(s * 0.08, -s * 0.68);
        ctx.bezierCurveTo(s * 0.68, -s * 0.56, s * 0.72, -s * 0.06, s * 0.36, s * 0.14);
        ctx.stroke();

        ctx.restore();
      }

      function drawEqResponseCurve() {
        const canvas = $('eq-curve-canvas');
        if (!canvas) return;
        const parent = canvas.parentElement;
        const cssW = canvas.clientWidth || (parent ? parent.clientWidth : 0);
        const cssH = canvas.clientHeight || (parent ? parent.clientHeight : 0);
        if (!cssW || !cssH) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(cssW * dpr);
        const h = Math.round(cssH * dpr);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);

        eqHoloPhase += 0.018;
        const activeEq = Boolean(state.audioFx.eqEnabled) && !eqAbBypassActive;
        const padX = 14 * dpr;
        const padY = 14 * dpr;
        const plotW = w - padX * 2;
        const plotH = h - padY * 2;
        const midY = padY + plotH / 2;

        // Pure matte obsidian studio backdrop
        ctx.fillStyle = '#07080a';
        ctx.fillRect(0, 0, w, h);

        // Live spectrum normalized bins (if playing)
        let hasLiveSpec = false;
        if (analyserNode && analyserData && state.isPlaying) {
          analyserNode.getByteFrequencyData(analyserData);
          hasLiveSpec = true;
        }

        const rawGains = (state.audioFx.eqGains || [0, 0, 0, 0, 0]).map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
        const effGains = activeEq ? rawGains : [0, 0, 0, 0, 0];

        // 1. Staggered Hexagonal (Honeycomb) Dot-Matrix Ribbon Hugging the EQ Curve, with Crisp ♪ Inside Each Dot
        const cols = 27;
        const rows = 14;
        const cellW = plotW / (cols - 0.5);
        const cellH = plotH / (rows - 1);
        const maxDotR = Math.min(cellW, cellH / 0.866) * 0.46;
        const sweepPos = ((eqHoloPhase * 0.26) % 1.50) - 0.25;

        for (let r = 0; r < rows; r++) {
          const ny = r / (rows - 1);
          const py = padY + ny * plotH;
          const isOddRow = (r % 2) === 1;
          const rowCols = isOddRow ? cols - 1 : cols;
          const rowOffsetX = isOddRow ? cellW * 0.5 : 0;
          for (let c = 0; c < rowCols; c++) {
            const px = padX + rowOffsetX + c * cellW;
            const nx = Math.max(0, Math.min(1, (px - padX) / Math.max(1, plotW)));

            const curveDb = evalEqCurveAtNormX(nx, effGains);
            const curveY = midY - (curveDb / 12) * (plotH / 2);

            // Smooth Gaussian ribbon tightly hugging the EQ curve (large circles on curve -> tapering cleanly to pinpoints)
            const distNorm = Math.abs(py - curveY) / (plotH * 0.23);
            const gaussNear = Math.exp(-0.5 * distNorm * distNorm);

            // Real-time audio spectrum gentle breathing lift
            let specLift = 0;
            if (hasLiveSpec) {
              const binIdx = Math.min(analyserData.length - 1, Math.floor(Math.pow(nx, 1.45) * Math.min(44, analyserData.length - 1)));
              const amp = analyserData[binIdx] / 255;
              specLift = amp * gaussNear * 0.22;
            }

            // Clearly visible silky flowing current gliding along the curve (tuned for mobile high-DPI screens)
            const dSweepX = (nx - sweepPos) / 0.16;
            const sweepHead = Math.exp(-0.5 * dSweepX * dSweepX);
            const flowLift = sweepHead * Math.pow(gaussNear, 0.72);

            const sizeFactor = Math.min(1.18, 0.10 + Math.pow(gaussNear, 0.85) * 0.78 + specLift + flowLift * 0.34);
            const radius = Math.max(0.85 * dpr, maxDotR * sizeFactor);

            const shimmerShift = flowLift * 0.11;
            const alpha = activeEq
              ? Math.min(1.0, 0.07 + Math.pow(gaussNear, 0.82) * 0.66 + flowLift * 0.36)
              : Math.min(0.40, 0.05 + Math.pow(gaussNear, 0.9) * 0.24 + flowLift * 0.12);

            // Dot circle
            ctx.beginPath();
            ctx.arc(px, py, radius, 0, Math.PI * 2);
            ctx.fillStyle = holoDotColor(nx, shimmerShift, alpha);
            ctx.fill();

            // Crisp knocked-out ♪ glyph inside every dot large enough to resolve cleanly
            const glyphAlpha = Math.max(0, Math.min(0.86, (radius / dpr - 2.4) / 2.2)) * (activeEq ? 0.88 : 0.45);
            if (glyphAlpha > 0.06) {
              drawKnockoutNoteGlyph(ctx, px, py, radius, glyphAlpha);
            }
          }
        }

        // 2. Crisp Pure White Exact Monotonic Spline EQ Curve
        ctx.save();
        ctx.globalAlpha = activeEq ? 0.95 : 0.42;
        ctx.beginPath();
        const steps = 120;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const db = evalEqCurveAtNormX(t, rawGains);
          const x = padX + t * plotW;
          const y = midY - (db / 12) * (plotH / 2);
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
        ctx.lineWidth = 1.6 * dpr;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 4 * dpr;
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Visible luminous wave crest gliding smoothly along the curve
        if (activeEq) {
          const crestStart = Math.max(0, sweepPos - 0.15);
          const crestEnd = Math.min(1, sweepPos + 0.15);
          if (crestEnd > crestStart) {
            const crestGrad = ctx.createLinearGradient(padX + crestStart * plotW, 0, padX + crestEnd * plotW, 0);
            crestGrad.addColorStop(0, 'rgba(255,255,255,0)');
            crestGrad.addColorStop(0.5, 'rgba(255,255,255,0.96)');
            crestGrad.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.beginPath();
            for (let cs = 0; cs <= 32; cs++) {
              const t = crestStart + (cs / 32) * (crestEnd - crestStart);
              const db = evalEqCurveAtNormX(t, rawGains);
              const cx = padX + t * plotW;
              const cy = midY - (db / 12) * (plotH / 2);
              if (cs === 0) ctx.moveTo(cx, cy);
              else ctx.lineTo(cx, cy);
            }
            ctx.strokeStyle = crestGrad;
            ctx.lineWidth = 3.0 * dpr;
            ctx.shadowColor = holoDotColor(Math.max(0, Math.min(1, sweepPos)), 0, 0.65);
            ctx.shadowBlur = 9 * dpr;
            ctx.stroke();
            ctx.shadowBlur = 0;
          }
        }

        // 3. Precision 5-Band Control Nodes (Obsidian core + crisp white ring, 100% locked on curve)
        EQ_BAND_NORM_XS.forEach((nx, i) => {
          const x = padX + nx * plotW;
          const y = midY - (rawGains[i] / 12) * (plotH / 2);
          const isDragging = eqDragBandIdx === i;

          if (isDragging) {
            ctx.beginPath();
            ctx.arc(x, y, 12 * dpr, 0, Math.PI * 2);
            ctx.fillStyle = holoDotColor(nx, 0, 0.24);
            ctx.fill();
          }

          ctx.beginPath();
          ctx.arc(x, y, (isDragging ? 6.8 : 5.2) * dpr, 0, Math.PI * 2);
          ctx.fillStyle = '#07080a';
          ctx.fill();
          ctx.lineWidth = 2.0 * dpr;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        });
        ctx.restore();
      }

      function startEqCurveLoop() {
        if (eqCurveRafId || document.hidden) return;
        const loop = () => {
          const modal = $('eq-fullscreen-modal');
          if (document.hidden || !modal || modal.classList.contains('translate-y-full')) {
            eqCurveRafId = null;
            return;
          }
          drawEqResponseCurve();
          eqCurveRafId = requestAnimationFrame(loop);
        };
        eqCurveRafId = requestAnimationFrame(loop);
      }

      function renderCustomEqPresets() {
        const listEl = $('eq-custom-presets-list');
        if (!listEl) return;
        const customs = Array.isArray(state.audioFx.customPresets) ? state.audioFx.customPresets : [];
        if (!customs.length) {
          listEl.innerHTML = '<div class="text-[11px] text-white/40 py-1">暂无自定义预设，调好频段后可点击「存为预设」保存</div>';
          return;
        }
        listEl.innerHTML = customs.map((cp) => {
          const active = state.audioFx.eqPreset === `user:${cp.id}`;
          return `
            <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl ${active ? 'bg-sky-400/20 border border-sky-300/35' : 'bg-white/6 border border-white/10'}">
              <button data-custom-eq-apply="${escapeHtml(cp.id)}" class="btn-custom-eq-apply flex-1 text-left min-w-0">
                <div class="text-xs font-medium text-white truncate">${escapeHtml(cp.name)}</div>
                <div class="text-[10px] text-white/45 tabular-nums truncate">${(cp.gains || []).map((g) => `${g > 0 ? '+' : ''}${g}`).join(' / ')} dB</div>
              </button>
              <div class="flex items-center gap-1 shrink-0">
                <button data-custom-eq-rename="${escapeHtml(cp.id)}" class="btn-custom-eq-rename w-7 h-7 rounded-full bg-white/8 hover:bg-white/18 text-[11px] text-white/75" title="重命名">✎</button>
                <button data-custom-eq-del="${escapeHtml(cp.id)}" class="btn-custom-eq-del w-7 h-7 rounded-full bg-white/8 hover:bg-rose-500/30 text-xs text-white/75" title="删除">×</button>
              </div>
            </div>`;
        }).join('');

        listEl.querySelectorAll('.btn-custom-eq-apply').forEach((btn) => {
          on(btn, 'click', async () => {
            const cp = (state.audioFx.customPresets || []).find((p) => p.id === btn.dataset.customEqApply);
            if (!cp || !Array.isArray(cp.gains) || cp.gains.length !== 5) return;
            state.audioFx.eqPreset = `user:${cp.id}`;
            state.audioFx.eqGains = cp.gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
            state.audioFx.eqEnabled = true;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
            await saveAppState();
          });
        });
        listEl.querySelectorAll('.btn-custom-eq-rename').forEach((btn) => {
          on(btn, 'click', async () => {
            const cp = (state.audioFx.customPresets || []).find((p) => p.id === btn.dataset.customEqRename);
            if (!cp) return;
            const nextName = window.prompt('重命名预设：', cp.name);
            if (!nextName || !nextName.trim()) return;
            cp.name = nextName.trim().slice(0, 24);
            applyAudioFxUI();
            await saveAppState();
          });
        });
        listEl.querySelectorAll('.btn-custom-eq-del').forEach((btn) => {
          on(btn, 'click', async () => {
            const id = btn.dataset.customEqDel;
            state.audioFx.customPresets = (state.audioFx.customPresets || []).filter((p) => p.id !== id);
            if (state.audioFx.eqPreset === `user:${id}`) state.audioFx.eqPreset = 'custom';
            applyAudioFxUI();
            await saveAppState();
            showToast('已删除自定义预设');
          });
        });
      }

      function ensureAudioContext() {
        if (!audioCtx) {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (Ctx) audioCtx = new Ctx();
        }
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        if (audioCtx && !audioCtx.__fengStateGuardAttached) {
          audioCtx.__fengStateGuardAttached = true;
          audioCtx.onstatechange = () => {
            if (state.isPlaying && !hasNativeAudioBridge() && audioCtx && audioCtx.state === 'suspended') {
              audioCtx.resume().catch(() => {});
            }
          };
          document.addEventListener('visibilitychange', () => {
            if (state.isPlaying && !hasNativeAudioBridge() && audioCtx && audioCtx.state === 'suspended') {
              audioCtx.resume().catch(() => {});
            }
          });
        }
        if (audioCtx && !analyserNode && !hasNativeAudioBridge()) {
          try {
            rawAudio.volume = 1;
            const srcNode = audioCtx.createMediaElementSource(rawAudio);
            eqNodes = EQ_BAND_CONFIG.map((cfg) => {
              const f = audioCtx.createBiquadFilter();
              f.type = cfg.type;
              f.frequency.value = cfg.freq;
              f.Q.value = cfg.q;
              f.gain.value = 0;
              return f;
            });
            analyserNode = audioCtx.createAnalyser();
            analyserNode.fftSize = 256;
            analyserData = new Uint8Array(analyserNode.frequencyBinCount);
            timeDomainData = new Uint8Array(analyserNode.fftSize);
            masterGainNode = audioCtx.createGain();
            masterGainNode.gain.value = 1;

            let prev = srcNode;
            for (const f of eqNodes) {
              prev.connect(f);
              prev = f;
            }
            reverbDryGain = audioCtx.createGain();
            reverbDryGain.gain.value = 1;
            reverbWetGain = audioCtx.createGain();
            reverbWetGain.gain.value = 0;
            reverbNode = audioCtx.createConvolver();
            reverbNode.normalize = true;
            prev.connect(reverbDryGain);
            reverbDryGain.connect(analyserNode);
            prev.connect(reverbNode);
            reverbNode.connect(reverbWetGain);
            reverbWetGain.connect(analyserNode);
            analyserNode.connect(masterGainNode);
            masterGainNode.connect(audioCtx.destination);
            applyEqNodeGains();
            applySpatialReverb();
            applyMasterGain(0.01);
          } catch {}
        }
      }

      let _rhythmWaveRaf = 0;
      let _rhythmWaveTick = null;
      let _particleRaf = 0;
      let _particleTick = null;

      function syncVisualizerLoops() {
        if (typeof syncMotionPosterLiveLoop === 'function') syncMotionPosterLiveLoop();
        if (typeof syncActiveLyricWordSweepLoop === 'function') syncActiveLyricWordSweepLoop();
        if (typeof syncCoverFlowWordExitDriver === 'function') syncCoverFlowWordExitDriver();
        if (typeof syncCoverFlowEnergyLoop === 'function') syncCoverFlowEnergyLoop();
        if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover();
        const isPageVisible = !document.hidden;
        const isNpOpen = Boolean(nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
        const isAudioActive = Boolean(state.isPlaying);
        const wantWave = isPageVisible && isNpOpen && currentNpTabName !== 'lyrics' && isAudioActive && (state.diy.waveStyle || 'bars') !== 'off';
        const wantParticles = isPageVisible && isNpOpen && isAudioActive && (state.diy.playerEffect || 'off') !== 'off';

        if (wantWave && _rhythmWaveTick) {
          if (!_rhythmWaveRaf) _rhythmWaveRaf = requestAnimationFrame(_rhythmWaveTick);
        } else if (_rhythmWaveRaf) {
          cancelAnimationFrame(_rhythmWaveRaf);
          _rhythmWaveRaf = 0;
        }

        if (wantParticles && _particleTick) {
          if (!_particleRaf) _particleRaf = requestAnimationFrame(_particleTick);
        } else if (_particleRaf) {
          cancelAnimationFrame(_particleRaf);
          _particleRaf = 0;
        }

        // Sync Stage Lyrics wave loop, EQ response curve loop, and Canvas spine honeycomb loop on visibility / NP transitions
        if (isPageVisible && document.documentElement.classList.contains('np-stage-active')) {
          startStageWaveLoop();
        } else if (stageWaveRaf) {
          stopStageWaveLoop();
        }
        const eqMod = $('eq-fullscreen-modal');
        if (isPageVisible && eqMod && !eqMod.classList.contains('translate-y-full')) {
          startEqCurveLoop();
        } else if (eqCurveRafId) {
          cancelAnimationFrame(eqCurveRafId);
          eqCurveRafId = null;
        }
        if (isPageVisible && !isNpOpen && state.activeView === 'library' && state.libViewMode === 'canvas' && !state.canvasSpineCollapsed) {
          if (typeof startSpineDotLoop === 'function') startSpineDotLoop();
        } else if (typeof stopSpineDotLoop === 'function') {
          stopSpineDotLoop();
        }
      }

      document.addEventListener('visibilitychange', () => { syncVisualizerLoops(); });

      function initRhythmWaves() {
        const container = $('np-rhythm-waves');
        const barCount = 24;
        container.innerHTML = Array.from({ length: barCount })
          .map((_, i) => `<span data-bar-idx="${i}" class="rhythm-bar rounded-full bg-white/75" style="width:3px;height:22px;transform-origin:center bottom;transform:scaleY(0.18);opacity:0.45;will-change:transform,opacity;"></span>`)
          .join('');

        const cachedBars = Array.from(container.querySelectorAll('.rhythm-bar'));
        let phase = 0;
        let lastWaveTs = 0;
        const tick = (now = 0) => {
          _rhythmWaveRaf = 0;
          const waveActive = Boolean(state.isPlaying);
          if (document.hidden || !waveActive || (state.diy.waveStyle || 'bars') === 'off' || currentNpTabName === 'lyrics' || nowPlayingModal.classList.contains('translate-y-full')) {
            return;
          }
          _rhythmWaveRaf = requestAnimationFrame(tick);
          if (now - lastWaveTs < 48) return;
          lastWaveTs = now;
          const bars = cachedBars;
          if (!bars.length) return;

          let hasLiveFreq = false;
          if (analyserNode && analyserData && state.isPlaying && !hasNativeAudioBridge()) {
            analyserNode.getByteFrequencyData(analyserData);
            for (let k = 0; k < analyserData.length; k++) {
              if (analyserData[k] > 4) { hasLiveFreq = true; break; }
            }
          }

          phase += 0.14;
          const style = state.diy.waveStyle || 'bars';

          for (let i = 0; i < bars.length; i++) {
            const bar = bars[i];
            let level = 0.16;
            if (hasLiveFreq) {
              level = Math.max(0.16, analyserData[i % analyserData.length] / 255);
            } else {
              const centerDist = Math.abs(i - barCount / 2) / (barCount / 2);
              const envelope = 1 - centerDist * 0.55;
              level = Math.max(0.16, (0.45 + 0.45 * Math.sin(phase + i * 0.55) * Math.cos(phase * 0.7 - i * 0.3)) * envelope);
            }

            if (style === 'bars') {
              bar.style.transform = `scaleY(${(0.18 + level * 0.82).toFixed(2)})`;
              bar.style.opacity = (0.4 + level * 0.6).toFixed(2);
            } else if (style === 'wave') {
              const s = Math.abs(Math.sin(phase * 1.4 + i * 0.42));
              bar.style.transform = `scaleY(${(0.22 + s * 0.78).toFixed(2)})`;
              bar.style.opacity = '0.85';
            } else {
              const centerDist = Math.abs(i - barCount / 2);
              const pulse = Math.max(0, 1 - centerDist / (6 + Math.sin(phase * 2) * 5));
              bar.style.transform = `scaleY(${(0.18 + pulse * 0.82).toFixed(2)})`;
              bar.style.opacity = (0.3 + pulse * 0.7).toFixed(2);
            }
          }
        };
        _rhythmWaveTick = tick;
        syncVisualizerLoops();
      }

      function updatePlayerEffectButtons() {
        const mode = state.diy.playerEffect || 'off';
        const labels = {
          sparks: '星星之火',
          snow: '冬日飘雪',
          fireflies: '流光萤火',
          petals: '夜樱花瓣',
          off: '关闭'
        };
        const statusEl = $('player-effect-status');
        if (statusEl) statusEl.textContent = labels[mode] || '关闭';
        document.querySelectorAll('.effect-opt-btn').forEach((btn) => {
          const active = btn.dataset.effect === mode;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/75', !active);
        });
        const canvas = $('np-particles-canvas');
        if (canvas) {
          const visible = Boolean(state.isPlaying) && mode !== 'off';
          canvas.classList.toggle('opacity-100', visible);
          canvas.classList.toggle('opacity-0', !visible);
        }
        syncVisualizerLoops();
      }

      function initPlayerParticles() {
        const canvas = $('np-particles-canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        let width = 0;
        let height = 0;
        let dpr = 1;
        let activeEffect = state.diy.playerEffect || 'off';
        const particles = [];

        const resizeCanvas = () => {
          dpr = Math.min(window.devicePixelRatio || 1, 1.5);
          width = canvas.clientWidth || window.innerWidth;
          height = canvas.clientHeight || window.innerHeight;
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };

        const drawSnowflakeCrystal = (x, y, radius, angle) => {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(angle);
          ctx.strokeStyle = 'rgba(240, 249, 255, 0.92)';
          ctx.lineWidth = Math.max(0.9, radius * 0.16);
          ctx.lineCap = 'round';
          for (let k = 0; k < 6; k++) {
            ctx.rotate(Math.PI / 3);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(0, -radius);
            ctx.moveTo(0, -radius * 0.55);
            ctx.lineTo(-radius * 0.28, -radius * 0.78);
            ctx.moveTo(0, -radius * 0.55);
            ctx.lineTo(radius * 0.28, -radius * 0.78);
            ctx.stroke();
          }
          ctx.restore();
        };

        const createParticle = (mode, randomY = false) => {
          const w = width || window.innerWidth;
          const h = height || window.innerHeight;
          if (mode === 'sparks') {
            const isBokeh = Math.random() < 0.24;
            return {
              x: Math.random() * w,
              y: randomY ? Math.random() * h : h + 15 + Math.random() * 50,
              vx: (Math.random() - 0.5) * 0.75,
              vy: isBokeh ? -(0.45 + Math.random() * 0.7) : -(1.1 + Math.random() * 1.9),
              size: isBokeh ? 3.2 + Math.random() * 3.4 : 1.0 + Math.random() * 1.8,
              alpha: isBokeh ? 0.26 + Math.random() * 0.28 : 0.6 + Math.random() * 0.4,
              isBokeh,
              phase: Math.random() * Math.PI * 2,
              swayAmp: 0.25 + Math.random() * 0.55,
              hue: Math.random() < 0.78 ? 22 + Math.random() * 26 : 192 + Math.random() * 22
            };
          }
          if (mode === 'snow') {
            const isCrystal = Math.random() < 0.32;
            return {
              x: Math.random() * w,
              y: randomY ? Math.random() * h : -20 - Math.random() * 50,
              vx: (Math.random() - 0.5) * 0.4,
              vy: isCrystal ? 0.65 + Math.random() * 0.85 : 0.45 + Math.random() * 1.15,
              size: isCrystal ? 4.2 + Math.random() * 3.8 : 1.6 + Math.random() * 3.2,
              alpha: isCrystal ? 0.55 + Math.random() * 0.35 : 0.25 + Math.random() * 0.45,
              isCrystal,
              angle: Math.random() * Math.PI * 2,
              spin: (Math.random() - 0.5) * 0.025,
              phase: Math.random() * Math.PI * 2
            };
          }
          if (mode === 'petals') {
            return {
              x: Math.random() * w,
              y: randomY ? Math.random() * h : -24 - Math.random() * 50,
              vx: 0.45 + Math.random() * 0.75,
              vy: 0.85 + Math.random() * 1.15,
              size: 4.5 + Math.random() * 4.5,
              alpha: 0.45 + Math.random() * 0.4,
              angle: Math.random() * Math.PI * 2,
              spin: (Math.random() - 0.5) * 0.035,
              flip: Math.random() * Math.PI * 2,
              phase: Math.random() * Math.PI * 2
            };
          }
          return {
            x: Math.random() * w,
            y: Math.random() * h,
            vx: (Math.random() - 0.5) * 0.5,
            vy: (Math.random() - 0.5) * 0.45,
            size: 1.8 + Math.random() * 2.6,
            alpha: 0.35 + Math.random() * 0.65,
            phase: Math.random() * Math.PI * 2,
            hue: Math.random() < 0.55 ? 188 : 158
          };
        };

        const resetParticles = (mode) => {
          particles.length = 0;
          const count = mode === 'snow' ? 38 : mode === 'sparks' ? 36 : mode === 'petals' ? 24 : 26;
          for (let i = 0; i < count; i++) {
            particles.push(createParticle(mode, true));
          }
        };

        resizeCanvas();
        resetParticles(activeEffect);
        window.addEventListener('resize', resizeCanvas);

        let lastFxTs = 0;
        const renderFrame = (now = 0) => {
          _particleRaf = 0;
          if (document.hidden || nowPlayingModal.classList.contains('translate-y-full')) return;
          const mode = state.diy.playerEffect || 'off';
          if (mode !== activeEffect) {
            activeEffect = mode;
            resetParticles(mode);
          }
          if (mode === 'off' || !state.isPlaying) {
            return;
          }
          _particleRaf = requestAnimationFrame(renderFrame);
          if (now - lastFxTs < 33) return;
          lastFxTs = now;
          if (!width || !height) resizeCanvas();
          ctx.clearRect(0, 0, width, height);

          for (let i = 0; i < particles.length; i++) {
            const p = particles[i];
            p.phase += 0.032;

            if (mode === 'sparks') {
              const driftX = p.vx + Math.sin(p.phase * 1.2) * p.swayAmp;
              p.x += driftX;
              p.y += p.vy;
              const lifeAlpha = p.alpha * Math.max(0, Math.min(1, p.y / (height * 0.85)));
              const flicker = 0.72 + 0.28 * Math.sin(p.phase * 3.8);
              const finalAlpha = lifeAlpha * flicker;

              ctx.save();
              ctx.globalAlpha = finalAlpha;
              if (!p.isBokeh) {
                ctx.strokeStyle = `hsla(${p.hue}, 98%, 70%, ${finalAlpha * 0.65})`;
                ctx.lineWidth = p.size * 0.9;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(p.x - driftX * 4.5, p.y - p.vy * 5.2);
                ctx.stroke();
              }
              const glowR = p.size * (p.isBokeh ? 3.8 : 3.0);
              const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowR);
              grad.addColorStop(0, '#ffffff');
              grad.addColorStop(0.32, `hsla(${p.hue}, 98%, 68%, 0.92)`);
              grad.addColorStop(1, `hsla(${p.hue}, 98%, 55%, 0)`);
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(p.x, p.y, glowR, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();

              if (p.y < -25 || p.x < -30 || p.x > width + 30) {
                particles[i] = createParticle('sparks', false);
              }
            } else if (mode === 'snow') {
              p.x += p.vx + Math.sin(p.phase * 0.75) * 0.48;
              p.y += p.vy;
              p.angle += p.spin;
              ctx.save();
              ctx.globalAlpha = p.alpha;
              if (p.isCrystal) {
                drawSnowflakeCrystal(p.x, p.y, p.size, p.angle);
              } else {
                const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 2.1);
                grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
                grad.addColorStop(0.55, 'rgba(224, 242, 254, 0.45)');
                grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.size * 2.1, 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.restore();
              if (p.y > height + 25 || p.x < -25 || p.x > width + 25) {
                particles[i] = createParticle('snow', false);
              }
            } else if (mode === 'petals') {
              p.x += p.vx + Math.sin(p.phase * 0.9) * 0.55;
              p.y += p.vy;
              p.angle += p.spin;
              p.flip += 0.045;
              const scaleY = 0.45 + 0.55 * Math.abs(Math.cos(p.flip));
              ctx.save();
              ctx.translate(p.x, p.y);
              ctx.rotate(p.angle);
              ctx.scale(1, scaleY);
              ctx.globalAlpha = p.alpha;
              const grad = ctx.createLinearGradient(-p.size, -p.size, p.size, p.size);
              grad.addColorStop(0, 'rgba(255, 241, 242, 0.95)');
              grad.addColorStop(1, 'rgba(249, 168, 212, 0.75)');
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.moveTo(0, -p.size * 0.5);
              ctx.bezierCurveTo(p.size * 0.85, -p.size, p.size, p.size * 0.4, 0, p.size);
              ctx.bezierCurveTo(-p.size, p.size * 0.4, -p.size * 0.85, -p.size, 0, -p.size * 0.5);
              ctx.fill();
              ctx.restore();
              if (p.y > height + 25 || p.x > width + 30) {
                particles[i] = createParticle('petals', false);
                particles[i].x = Math.random() * width * 0.85;
              }
            } else {
              const dx = p.vx + Math.cos(p.phase * 0.7) * 0.36;
              const dy = p.vy + Math.sin(p.phase * 0.95) * 0.36;
              p.x += dx;
              p.y += dy;
              if (p.x < 0) p.x = width;
              if (p.x > width) p.x = 0;
              if (p.y < 0) p.y = height;
              if (p.y > height) p.y = 0;
              const pulse = 0.4 + 0.6 * Math.sin(p.phase * 1.65);
              ctx.save();
              ctx.globalAlpha = p.alpha * pulse;
              ctx.strokeStyle = `hsla(${p.hue}, 92%, 75%, 0.45)`;
              ctx.lineWidth = p.size * 0.7;
              ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(p.x, p.y);
              ctx.lineTo(p.x - dx * 7, p.y - dy * 7);
              ctx.stroke();
              const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 3.8);
              grad.addColorStop(0, '#ffffff');
              grad.addColorStop(0.38, `hsla(${p.hue}, 92%, 72%, 0.88)`);
              grad.addColorStop(1, `hsla(${p.hue}, 92%, 60%, 0)`);
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(p.x, p.y, p.size * 3.8, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }
        };
        _particleTick = renderFrame;
        updatePlayerEffectButtons();
      }

      // =========================================================================
      // APPLE MUSIC INTERACTIVE 3D COVER STAGE & SCRUBBING
      // =========================================================================
      function setupInteractiveCoverStage() {
        const stage = $('np-cover-3d-stage');
        const card = $('np-cover-3d-card');
        const glint = $('np-cover-glint');
        const hud = $('np-tap-hud');
        const hudText = $('np-tap-hud-text');
        const particles = $('np-tap-particles');

        let lastAngle = null;
        let isScratching = false;
        let gestureStartX = 0;
        let gestureStartY = 0;
        let lastTapTime = 0;
        let lastTouchEndMs = 0;
        let singleTapTimer = null;

        const getAngleFromCenter = (cx, cy) => {
          const rect = stage.getBoundingClientRect();
          const mx = rect.left + rect.width / 2;
          const my = rect.top + rect.height / 2;
          return (Math.atan2(cy - my, cx - mx) * 180) / Math.PI;
        };

        const apply3DTilt = (cx, cy) => {
          const rect = stage.getBoundingClientRect();
          const nx = Math.max(-1, Math.min(1, ((cx - rect.left) / rect.width - 0.5) * 2));
          const ny = Math.max(-1, Math.min(1, ((cy - rect.top) / rect.height - 0.5) * 2));
          card.style.transform = `rotateY(${(nx * 11).toFixed(2)}deg) rotateX(${(-ny * 11).toFixed(2)}deg) scale(1.02)`;
          glint.style.opacity = '1';
          glint.style.background = `radial-gradient(circle at ${Math.round((nx + 1) * 50)}% ${Math.round((ny + 1) * 50)}%, rgba(255,255,255,0.34) 0%, rgba(255,255,255,0.06) 38%, transparent 72%)`;
        };

        const reset3DTilt = () => {
          card.style.transform = 'rotateY(0deg) rotateX(0deg) scale(1)';
          glint.style.opacity = '0';
        };

        const flashCoverHud = (text) => {
          hudText.textContent = text;
          hud.classList.remove('opacity-0', 'scale-90');
          hud.classList.add('opacity-100', 'scale-100');
          clearTimeout(flashCoverHud._tid);
          flashCoverHud._tid = setTimeout(() => {
            hud.classList.remove('opacity-100', 'scale-100');
            hud.classList.add('opacity-0', 'scale-90');
          }, 780);
        };

        const spawnTapEffects = (cx, cy) => {
          const rect = stage.getBoundingClientRect();
          const x = cx - rect.left;
          const y = cy - rect.top;

          const ripple = document.createElement('span');
          ripple.className = 'tap-ripple-particle';
          ripple.style.left = `${x}px`;
          ripple.style.top = `${y}px`;
          particles.appendChild(ripple);
          setTimeout(() => ripple.remove(), 750);

          const notes = ['♪', '♫', '♬'];
          const note = document.createElement('span');
          note.className = 'tap-note-particle text-base font-bold text-white drop-shadow';
          note.textContent = notes[Math.floor(Math.random() * notes.length)];
          note.style.left = `${x}px`;
          note.style.top = `${y}px`;
          particles.appendChild(note);
          setTimeout(() => note.remove(), 900);
        };

        on(stage, 'mousemove', (e) => apply3DTilt(e.clientX, e.clientY));
        on(stage, 'mouseleave', reset3DTilt);

        on(stage, 'touchstart', (e) => {
          const t = e.touches[0];
          gestureStartX = t.clientX;
          gestureStartY = t.clientY;
          isScratching = false;
          window._npVinylScratching = false;
          if (state.diy.coverStyle === 'vinyl' || state.diy.coverStyle === 'disc') {
            lastAngle = getAngleFromCenter(t.clientX, t.clientY);
          }
          apply3DTilt(t.clientX, t.clientY);
        }, { passive: true });

        on(stage, 'touchmove', (e) => {
          const t = e.touches[0];
          apply3DTilt(t.clientX, t.clientY);

          if ((state.diy.coverStyle === 'vinyl' || state.diy.coverStyle === 'disc') && lastAngle !== null && Number.isFinite(audio.duration)) {
            const curAngle = getAngleFromCenter(t.clientX, t.clientY);
            let delta = curAngle - lastAngle;
            if (delta > 180) delta -= 360;
            if (delta < -180) delta += 360;
            if (Math.abs(delta) > 3) {
              isScratching = true;
              window._npVinylScratching = true;
              const seekDelta = (delta / 360) * 18;
              audio.currentTime = Math.max(0, Math.min(audio.duration, (audio.currentTime || 0) + seekDelta));
              flashCoverHud(`${seekDelta >= 0 ? '⏩' : '⏪'} ${formatTime(audio.currentTime)}`);
            }
            lastAngle = curAngle;
          }
        }, { passive: true });

        on(stage, 'touchend', (e) => {
          lastTouchEndMs = Date.now();
          reset3DTilt();
          const touch = e.changedTouches[0];
          const dx = touch.clientX - gestureStartX;
          const dy = touch.clientY - gestureStartY;

          if (isScratching) {
            isScratching = false;
            window._npVinylScratching = false;
            lastAngle = null;
            return;
          }

          if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
            const now = Date.now();
            if (now - lastTapTime < 280) {
              clearTimeout(singleTapTimer);
              lastTapTime = 0;
              togglePlayPause().then(() => {
                flashCoverHud(state.isPlaying ? '▶ 正在播放' : '❚❚ 已暂停');
              });
            } else {
              lastTapTime = now;
              singleTapTimer = setTimeout(() => {
                spawnTapEffects(touch.clientX, touch.clientY);
              }, 240);
            }
          }
        });

        on(stage, 'click', (e) => {
          if (Date.now() - lastTouchEndMs < 500) return;
          if (e.detail === 1) {
            spawnTapEffects(e.clientX, e.clientY);
          } else if (e.detail === 2) {
            togglePlayPause().then(() => {
              flashCoverHud(state.isPlaying ? '▶ 正在播放' : '❚❚ 已暂停');
            });
          }
        });

        on('np-rhythm-waves', () => {
          const order = ['bars', 'wave', 'pulse', 'off'];
          const names = { bars: '律动光条', wave: '流体声波', pulse: '极简脉冲', off: '关闭' };
          const curIdx = order.indexOf(state.diy.waveStyle || 'bars');
          const next = order[(curIdx + 1) % order.length];
          state.diy.waveStyle = next;
          if (next === 'off') window._showWaveOffHintPending = true;
          applyDiySettings();
          saveAppState();
          showToast(`律动波纹已切换为：${names[next]}`);
        });
      }

      // =========================================================================
      // SHEETS, MODALS, POSTER GENERATOR & DAILY MUSICAL FORTUNE
      // =========================================================================
      // Only the grip captures pointers. Keep the grip reachable even when a
      // panel is deliberately moved partly off screen to see the player behind it.
      function bindSheetGrips() {
        const grips = document.querySelectorAll('.sheet-grip');
        for (const grip of grips) {
          const sheet = grip.closest('.liquid-sheet');
          if (!sheet) continue;
          let drag = null;
          const origin = () => ({
            x: sheet.offsetLeft + grip.offsetLeft + grip.offsetWidth / 2,
            y: sheet.offsetTop + grip.offsetTop - sheet.scrollTop + grip.offsetHeight / 2
          });
          const move = (x, y) => {
            const view = window.visualViewport;
            const left = view?.offsetLeft || 0;
            const top = view?.offsetTop || 0;
            const safe = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0;
            const center = origin();
            const dx = Math.max(left + 46, Math.min(left + (view?.width || innerWidth) - 46, x)) - center.x;
            const dy = Math.max(top + safe + 24, Math.min(top + (view?.height || innerHeight) - 96, y)) - center.y;
            sheet.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)';
          };
          const end = event => {
            if (!drag || (event && event.pointerId !== drag.id)) return;
            const id = drag.id;
            drag = null;
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', end, true);
            window.removeEventListener('pointercancel', end, true);
            window.removeEventListener('blur', reset);
            try { if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id); } catch {}
          };
          const reset = () => {
            end();
            sheet.classList.remove('sheet-moving');
            sheet.style.removeProperty('transform');
          };
          grip.addEventListener('pointerdown', e => {
            if (!e.isPrimary || (e.button != null && e.button !== 0)) return;
            if (drag) end();
            const rect = grip.getBoundingClientRect();
            drag = { id: e.pointerId, dx: rect.left + rect.width / 2 - e.clientX, dy: rect.top + rect.height / 2 - e.clientY };
            try { grip.setPointerCapture(e.pointerId); } catch {}
            window.addEventListener('pointermove', onMove, true);
            window.addEventListener('pointerup', end, true);
            window.addEventListener('pointercancel', end, true);
            window.addEventListener('blur', reset);
          });
          const onMove = e => {
            if (!drag || drag.id !== e.pointerId) return;
            if (e.pointerType === 'mouse' && !e.buttons) return end(e);
            sheet.classList.add('sheet-moving');
            move(e.clientX + drag.dx, e.clientY + drag.dy);
          };
          grip.addEventListener('dblclick', reset);
          grip.addEventListener('keydown', e => {
            if (['Home', 'Enter', ' '].includes(e.key)) {
              e.preventDefault();
              reset();
              return;
            }
            const step = { ArrowUp: [0, -16], ArrowDown: [0, 16], ArrowLeft: [-16, 0], ArrowRight: [16, 0] }[e.key];
            if (!step) return;
            e.preventDefault();
            const rect = grip.getBoundingClientRect();
            sheet.classList.add('sheet-moving');
            move(rect.left + rect.width / 2 + step[0], rect.top + rect.height / 2 + step[1]);
          });
          sheet.addEventListener('sheet-reset', reset);
        }
        window.addEventListener('resize', () => {
          document.querySelectorAll('.sheet-moving').forEach(sheet => sheet.dispatchEvent(new Event('sheet-reset')));
        });
      }

      function closeAllBottomSheets(skipDockSync = false) {
        modalBackdrop.classList.add('opacity-0', 'pointer-events-none');
        ['sheet-np-settings', 'sheet-track-actions', 'sheet-queue', 'sheet-pick-playlist', 'sheet-playlist-layout', 'sheet-add-music-ios', 'sheet-add-music-android', 'sheet-sort-menu', 'sheet-canvas-subview', 'sheet-cf-diy', 'sheet-cf-index', 'sheet-library-health', 'sheet-lyric-note', 'sheet-home-bg-settings', 'sheet-player-bg-settings'].forEach((id) => {
          const el = $(id);
          if (el) {
            if (el.classList.contains('sheet-moving')) el.dispatchEvent(new Event('sheet-reset'));
            el.classList.remove('is-queue-scrolled');
            el.classList.add('translate-y-[115%]');
            el.classList.remove('translate-y-full');
          }
        });
        [
          'modal-select-songs',
          'modal-playlist-name',
          'modal-edit-meta',
          'modal-edit-lrc',
          'modal-poster',
          'modal-backup-guide',
          'modal-fortune',
          'modal-edit-playlist'
        ].forEach((id) => {
          const el = $(id);
          if (el) el.classList.add('hidden');
        });
        resetDeleteConfirm();
        if (queueZipperHandle && typeof queueZipperHandle.cancelDrag === 'function') queueZipperHandle.cancelDrag();
        if (typeof stopFortuneMotionPreview === 'function') stopFortuneMotionPreview();
        if (hasOnlineSources() && typeof OnlineBridge.onCloseAllSheets === 'function') OnlineBridge.onCloseAllSheets();
        if (state.activeView === 'library' && state.libViewMode === 'canvas' && typeof startSpineDotLoop === 'function') {
          startSpineDotLoop();
        }
        if (skipDockSync !== true) {
          state.dockCollapsed = false;
          syncNativeDockState();
          if (typeof syncRibbonCruiseLoop === 'function') syncRibbonCruiseLoop();
        }
      }

      function openBottomSheet(sheetId) {
        closeAllBottomSheets(true);
        modalBackdrop.classList.remove('opacity-0', 'pointer-events-none');
        const el = $(sheetId);
        if (el) {
          el.classList.remove('translate-y-[115%]');
          el.classList.remove('translate-y-full');
        }
        syncNativeDockState();
      }

      function openCenteredModal(modalId) {
        closeAllBottomSheets(true);
        modalBackdrop.classList.remove('opacity-0', 'pointer-events-none');
        const el = $(modalId);
        if (el) el.classList.remove('hidden');
        syncNativeDockState();
      }

      // Android can expose unpainted tiles if a hidden, full-screen WebView layer
      // starts sliding in on the same frame that it becomes visible.
      let playerOpenSeq = 0;
      let playerPaintTimer = 0;
      let playerPaintFrame = 0;

      function cancelPlayerPaint() {
        ++playerOpenSeq;
        clearTimeout(playerPaintTimer);
        cancelAnimationFrame(playerPaintFrame);
        playerPaintTimer = playerPaintFrame = 0;
      }

      function finishPlayerEntry(event) {
        if (event && (event.target !== nowPlayingModal || event.animationName !== 'npAndroidEnter')) return;
        if (!nowPlayingModal.classList.contains('np-entering')) return;
        clearTimeout(playerPaintTimer);
        playerPaintTimer = 0;
        nowPlayingModal.classList.remove('np-entering');
      }
      nowPlayingModal.addEventListener('animationend', finishPlayerEntry);
      nowPlayingModal.addEventListener('animationcancel', finishPlayerEntry);

      window.__fengPlayerPaintReady = (seq) => {
        if (seq !== playerOpenSeq || !nowPlayingModal.classList.contains('np-priming')) return;
        cancelPlayerPaint();
        nowPlayingModal.classList.remove('np-priming');
        if (isNowPlayingOpen()) {
          nowPlayingModal.classList.add('np-entering');
          // Cancellation before the first frame may emit neither animation event.
          playerPaintTimer = setTimeout(finishPlayerEntry, 550);
        }
      };

      function prepareAndroidPlayer() {
        cancelPlayerPaint();
        const seq = playerOpenSeq;
        const reveal = () => window.__fengPlayerPaintReady(seq);
        nowPlayingModal.classList.remove('np-entering');
        nowPlayingModal.classList.add('np-priming');
        // Bound the wait even on old WebViews, failed artwork or a lost callback.
        playerPaintTimer = setTimeout(reveal, 180);
        const ready = () => {
          if (seq !== playerOpenSeq) return;
          playerPaintFrame = requestAnimationFrame(() => {
            try {
              if (typeof window.FengAndroidBridge?.awaitPlayerPaint === 'function') {
                window.FengAndroidBridge.awaitPlayerPaint(seq);
                return;
              }
            } catch {}
            playerPaintFrame = requestAnimationFrame(reveal);
          });
        };
        const style = state.diy.coverStyle || 'rounded';
        const art = $(style === 'motion' ? 'np-motion-img' : 'np-cover-img-' + style);
        if (art?.getAttribute('src') && typeof art.decode === 'function') {
          art.decode().then(ready, ready);
        } else ready();
      }

      function openNowPlaying() {
        if (nowPlayingModal.classList.contains('translate-y-full') && hasAndroidFolderBridge()) {
          prepareAndroidPlayer();
        }
        nowPlayingModal.classList.remove('translate-y-full');
        document.body.classList.add('is-np-open');
        setNowPlayingTab('cover');
        // A restored or paused native player may not emit another timeupdate until playback resumes.
        syncActiveLyric(true);
        if (typeof window.__fengSyncProgressVisualNow === 'function') window.__fengSyncProgressVisualNow();
        syncNativeDockState();
        if (typeof stopCoverFlowWheelFx === 'function') stopCoverFlowWheelFx();
        if (typeof stopCoverFlowLyricFx === 'function') stopCoverFlowLyricFx();
        if (typeof stopRibbonCruiseLoop === 'function') stopRibbonCruiseLoop();
        if (typeof pauseCoverFlowMotionVideo === 'function') pauseCoverFlowMotionVideo(true);
        if (typeof pauseRibbonInspectMotionVideo === 'function') pauseRibbonInspectMotionVideo(true);
        if (typeof stopRibbonInspectStageLoop === 'function') stopRibbonInspectStageLoop();
      }

      function closeNpTopLeftFan() {
        const fan = $('np-tl-fan');
        const trig = $('btn-np-tl-menu');
        if (fan) fan.classList.remove('is-open');
        if (trig) trig.setAttribute('aria-expanded', 'false');
      }

      function closeNowPlaying() {
        closeNpTopLeftFan();
        cancelPlayerPaint();
        if (lyricScrollAnimRaf) cancelAnimationFrame(lyricScrollAnimRaf);
        lyricScrollAnimRaf = 0;
        nowPlayingModal.classList.remove('np-entering');
        nowPlayingModal.classList.add('translate-y-full');
        pauseMotionPosterSoft();
        if (nowPlayingModal.classList.contains('np-priming')) {
          playerPaintFrame = requestAnimationFrame(() => {
            if (!isNowPlayingOpen()) nowPlayingModal.classList.remove('np-priming');
          });
        }
        document.body.classList.remove('is-np-open');
        $('np-lyric-note-bubble')?.classList.remove('is-visible');
        state.stageLyricsForceList = false;
        state.stageLyricsManualOpen = false;
        syncLandscapeStageMode();
        state.dockCollapsed = false;
        if (typeof window.__fengSyncProgressVisualNow === 'function') window.__fengSyncProgressVisualNow();
        syncNativeDockState();
        syncVisualizerLoops();
        if (typeof cfWordExitState !== 'undefined') cfWordExitState.lastTime = null;
        if (typeof invalidateCoverFlowLyricFloorY === 'function') invalidateCoverFlowLyricFloorY();
        if (state.activeView === 'library' && state.libViewMode === 'coverflow') {
          if (typeof snapCoverFlowCenterIfIdle === 'function') snapCoverFlowCenterIfIdle(true);
          if (typeof paintCoverFlow === 'function') paintCoverFlow();
        }
        if (typeof syncCoverFlowWheelFx === 'function') syncCoverFlowWheelFx();
        if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover();
        if (typeof syncRibbonCruiseLoop === 'function') syncRibbonCruiseLoop();
        if (typeof syncRibbonInspectDynamicState === 'function') syncRibbonInspectDynamicState();
      }

      let stageLyricsIdleTimer = null;
      let lastStageLyricText = '';
      let currentNpTabName = 'cover';

      function resetStageIdleTimer() {
        const stage = $('np-landscape-stage');
        if (!stage) return;
        stage.classList.remove('is-stage-idle');
        if (stageLyricsIdleTimer) clearTimeout(stageLyricsIdleTimer);
        if (!document.documentElement.classList.contains('np-stage-active')) return;
        stageLyricsIdleTimer = setTimeout(() => {
          if (document.documentElement.classList.contains('np-stage-active')) {
            stage.classList.add('is-stage-idle');
          }
        }, 3000);
      }

      function syncLandscapeStagePlayIcon() {
        const playing = Boolean(state.isPlaying);
        const pIcon = $('stage-play-icon');
        const paIcon = $('stage-pause-icon');
        if (pIcon && paIcon) {
          pIcon.classList.toggle('hidden', playing);
          paIcon.classList.toggle('hidden', !playing);
        }
        const dockCover = $('dock-land-np-cover');
        if (dockCover) {
          const curRaw = state.currentTrackId ? state.tracks.find((t) => t.id === state.currentTrackId) : null;
          const nextSrc = curRaw ? getTrackDisplay(curRaw).cover : DEFAULT_APP_COVER;
          if (dockCover.getAttribute('src') !== nextSrc) dockCover.setAttribute('src', nextSrc);
          dockCover.classList.toggle('is-orb-spinning', Boolean(playing));
        }
      }

      let stageWaveRaf = 0;
      let stageWavePhase = 0;
      const stageWaveSmooth = new Float32Array(64);
      const stageWaveSmoothBack = new Float32Array(64);
      // Pre-seeded deterministic Bokeh orbs (3 depth planes) + twinkling floating stardust motes
      const stageBokehOrbs = Array.from({ length: 15 }, (_, i) => ({
        x: ((i * 0.237 + 0.08) % 0.92) + 0.04,
        y: (i * 0.173 + 0.05) % 1.0,
        r: i < 5 ? (22 + (i % 4) * 9) : (i < 11 ? (10 + (i % 5) * 4) : (5 + (i % 3) * 2.5)),
        speed: i < 5 ? 0.00018 : (i < 11 ? 0.00032 : 0.00048),
        swayAmp: 0.012 + (i % 4) * 0.006,
        swayFreq: 0.45 + (i % 5) * 0.14,
        phase: i * 1.37,
        alpha: i < 5 ? 0.18 : (i < 11 ? 0.30 : 0.42),
        tintIdx: i % 4 // 0: warm-white, 1: aurora-1, 2: aurora-2, 3: aurora-3
      }));
      const stageStardust = Array.from({ length: 44 }, (_, i) => ({
        x: ((i * 0.193 + 0.03) % 0.96) + 0.02,
        y: (i * 0.131 + 0.07) % 1.0,
        r: 0.9 + (i % 4) * 0.55,
        speed: 0.00028 + (i % 5) * 0.00011,
        twinkleFreq: 1.2 + (i % 7) * 0.35,
        phase: i * 2.11
      }));

      function drawStageBokehAndStardust(playing, c1, c2, c3) {
        const bcv = $('np-stage-bokeh-canvas');
        if (!bcv) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const bw = Math.max(1, Math.round((bcv.clientWidth || window.innerWidth) * dpr));
        const bh = Math.max(1, Math.round((bcv.clientHeight || window.innerHeight) * dpr));
        if (bcv.width !== bw || bcv.height !== bh) {
          bcv.width = bw;
          bcv.height = bh;
        }
        const bctx = bcv.getContext('2d');
        if (!bctx) return;
        bctx.clearRect(0, 0, bw, bh);

        const speedMul = playing ? 1 : 0.25;
        const t = stageWavePhase;
        const palette = ['#fff7eb', c1, c2, c3];

        // 1. Depth-of-field Bokeh orbs rising gently with soft radial glow
        for (let i = 0; i < stageBokehOrbs.length; i++) {
          const o = stageBokehOrbs[i];
          o.y -= o.speed * speedMul;
          if (o.y < -0.12) {
            o.y = 1.12;
            o.x = ((o.x + 0.37) % 0.90) + 0.05;
          }
          const ox = (o.x + Math.sin(t * o.swayFreq + o.phase) * o.swayAmp) * bw;
          const oy = o.y * bh;
          const rad = o.r * dpr;
          const breathe = 0.72 + 0.28 * Math.sin(t * 0.8 + o.phase);
          const col = palette[o.tintIdx] || '#fff7eb';

          const g = bctx.createRadialGradient(ox, oy, 0, ox, oy, rad);
          g.addColorStop(0, col);
          g.addColorStop(0.52, col);
          g.addColorStop(1, 'rgba(255, 255, 255, 0)');

          bctx.save();
          bctx.globalCompositeOperation = 'screen';
          bctx.globalAlpha = o.alpha * breathe;
          bctx.fillStyle = g;
          bctx.beginPath();
          bctx.arc(ox, oy, rad, 0, Math.PI * 2);
          bctx.fill();
          bctx.restore();
        }

        // 2. Fine shimmering stardust motes floating upward through the Tyndall beams
        bctx.save();
        bctx.globalCompositeOperation = 'screen';
        for (let i = 0; i < stageStardust.length; i++) {
          const s = stageStardust[i];
          s.y -= s.speed * speedMul;
          if (s.y < -0.04) {
            s.y = 1.04;
            s.x = ((s.x + 0.29) % 0.94) + 0.03;
          }
          const sx = (s.x + Math.sin(t * 0.55 + s.phase) * 0.008) * bw;
          const sy = s.y * bh;
          const tw = 0.22 + 0.78 * Math.pow(0.5 + 0.5 * Math.sin(t * s.twinkleFreq + s.phase), 2);
          bctx.globalAlpha = 0.58 * tw;
          bctx.fillStyle = i % 3 === 0 ? c1 : '#fffaf0';
          bctx.beginPath();
          bctx.arc(sx, sy, s.r * dpr, 0, Math.PI * 2);
          bctx.fill();
        }
        bctx.restore();
      }

      function stopStageWaveLoop() {
        if (stageWaveRaf) {
          cancelAnimationFrame(stageWaveRaf);
          stageWaveRaf = 0;
        }
      }

      let stageWaveFreqData = null;
      function startStageWaveLoop() {
        if (stageWaveRaf) return;
        const drawSmoothWave = (ctx, xs, ys, w, h, fillStyle, strokeStyle, strokeWidth, glowColor = null) => {
          const n = xs.length - 1;
          ctx.beginPath();
          ctx.moveTo(0, h);
          ctx.lineTo(xs[0], ys[0]);
          for (let i = 0; i < n; i++) {
            const mx = (xs[i] + xs[i + 1]) * 0.5;
            const my = (ys[i] + ys[i + 1]) * 0.5;
            ctx.quadraticCurveTo(xs[i], ys[i], mx, my);
          }
          ctx.lineTo(w, ys[n]);
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fillStyle = fillStyle;
          ctx.fill();

          if (strokeStyle) {
            ctx.save();
            if (glowColor) {
              ctx.shadowColor = glowColor;
              ctx.shadowBlur = 10;
            }
            ctx.beginPath();
            ctx.moveTo(xs[0], ys[0]);
            for (let i = 0; i < n; i++) {
              const mx = (xs[i] + xs[i + 1]) * 0.5;
              const my = (ys[i] + ys[i + 1]) * 0.5;
              ctx.quadraticCurveTo(xs[i], ys[i], mx, my);
            }
            ctx.strokeStyle = strokeStyle;
            ctx.lineWidth = strokeWidth;
            ctx.stroke();
            ctx.restore();
          }
        };

        const draw = () => {
          if (document.hidden || !document.documentElement.classList.contains('np-stage-active')) {
            stopStageWaveLoop();
            return;
          }
          const cv = $('np-stage-wave-canvas');
          if (cv) {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const w = Math.max(1, Math.round((cv.clientWidth || window.innerWidth) * dpr));
            const h = Math.max(1, Math.round((cv.clientHeight || 96) * dpr));
            if (cv.width !== w || cv.height !== h) {
              cv.width = w;
              cv.height = h;
            }
            const ctx = cv.getContext('2d');
            if (ctx) {
              ctx.clearRect(0, 0, w, h);
              const playing = Boolean(state.isPlaying);
              stageWavePhase += playing ? 0.036 : 0.008;
              const ampScale = playing ? 1 : 0.14;

              const c1 = cachedAuroraColors.c1 || '#38bdf8';
              const c2 = cachedAuroraColors.c2 || '#818cf8';
              const c3 = cachedAuroraColors.c3 || '#2dd4bf';
              drawStageBokehAndStardust(playing, c1, c2, c3);

              const pts = 60;
              let freqData = null;
              if (typeof analyserNode !== 'undefined' && analyserNode && playing && !hasNativeAudioBridge()) {
                if (!stageWaveFreqData || stageWaveFreqData.length !== analyserNode.frequencyBinCount) {
                  stageWaveFreqData = new Uint8Array(analyserNode.frequencyBinCount);
                }
                analyserNode.getByteFrequencyData(stageWaveFreqData);
                freqData = stageWaveFreqData;
              }

              // Slow, silky breathing envelope (zero jitter, clearly visible above Home Indicator)
              const beatPulse = playing
                ? (0.86 + 0.26 * Math.pow(0.5 + 0.5 * Math.sin(stageWavePhase * 1.05), 2))
                : 0.34;
              const safeBottomPx = parseFloat(document.documentElement.style.getPropertyValue('--feng-inset-bottom')) || 0;
              const baseFloor = Math.min(h * 0.24, Math.max(18 * dpr, (safeBottomPx * 0.65 + 12) * dpr));
              const usableH = Math.max(24 * dpr, h - baseFloor);

              const xs = new Array(pts + 1);
              const ysBack = new Array(pts + 1);
              const ysMid = new Array(pts + 1);
              const ysFront = new Array(pts + 1);

              for (let i = 0; i <= pts; i++) {
                const t = i / pts;
                const env = 0.28 + 0.72 * Math.pow(Math.sin(t * Math.PI), 0.78);
                let targetFront = 0;
                let targetBack = 0;
                if (freqData && freqData.length) {
                  const symT = 1 - Math.abs(t * 2 - 1);
                  const bin = Math.min(freqData.length - 1, Math.floor((1 - symT * 0.85) * Math.min(freqData.length, 48)));
                  targetFront = 0.20 + (freqData[bin] / 255) * 0.78;
                  targetBack = 0.24 + (freqData[Math.max(0, bin - 4)] / 255) * 0.74;
                } else {
                  const w1 = Math.sin(t * 6.0 + stageWavePhase * 0.85);
                  const w2 = Math.sin(t * 10.2 - stageWavePhase * 1.05);
                  const w3 = Math.cos(t * 14.4 + stageWavePhase * 0.65);
                  const w4 = Math.sin(t * 4.2 - stageWavePhase * 0.50);
                  targetFront = (0.22 + 0.36 * (0.5 + 0.5 * w1) + 0.28 * (0.5 + 0.5 * w2) + 0.14 * (0.5 + 0.5 * w3)) * beatPulse;
                  targetBack = (0.28 + 0.44 * (0.5 + 0.5 * w4) + 0.28 * (0.5 + 0.5 * w1)) * beatPulse;
                }

                // Gentle fluid damping for slow, unhurried silk ripples
                const kFront = targetFront > stageWaveSmooth[i] ? 0.11 : 0.048;
                stageWaveSmooth[i] += (targetFront - stageWaveSmooth[i]) * kFront;
                const kBack = targetBack > stageWaveSmoothBack[i] ? 0.08 : 0.038;
                stageWaveSmoothBack[i] += (targetBack - stageWaveSmoothBack[i]) * kBack;

                const liftBack = baseFloor + env * stageWaveSmoothBack[i] * ampScale * usableH * 0.92;
                const liftMid = baseFloor * 0.78 + env * (stageWaveSmooth[i] * 0.74 + stageWaveSmoothBack[i] * 0.26) * ampScale * usableH * 0.72;
                const liftFront = baseFloor * 0.55 + env * stageWaveSmooth[i] * ampScale * usableH * 0.54;

                xs[i] = t * w;
                ysBack[i] = Math.max(6 * dpr, h - liftBack);
                ysMid[i] = Math.max(10 * dpr, h - liftMid);
                ysFront[i] = Math.max(14 * dpr, h - liftFront);
              }

              // Layer 1 (Back): Translucent cover-aurora silk hill
              const backGrad = ctx.createLinearGradient(0, 0, w, h);
              backGrad.addColorStop(0, c2);
              backGrad.addColorStop(0.5, c1);
              backGrad.addColorStop(1, c3);
              ctx.save();
              ctx.globalAlpha = 0.40;
              drawSmoothWave(ctx, xs, ysBack, w, h, backGrad, c1, Math.max(1.1, 1.2 * dpr), c1);
              ctx.restore();

              // Layer 2 (Mid): Luminous aurora-to-white silk crest
              const midGrad = ctx.createLinearGradient(0, h * 0.10, 0, h);
              midGrad.addColorStop(0, 'rgba(255, 255, 255, 0.38)');
              midGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.14)');
              midGrad.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
              drawSmoothWave(ctx, xs, ysMid, w, h, midGrad, c1, Math.max(1.4, 1.5 * dpr), c1);

              // Layer 3 (Front): Pure silky specular white crest (no vertical bars)
              const frontGrad = ctx.createLinearGradient(0, h * 0.22, 0, h);
              frontGrad.addColorStop(0, 'rgba(255, 255, 255, 0.52)');
              frontGrad.addColorStop(0.68, 'rgba(255, 255, 255, 0.18)');
              frontGrad.addColorStop(1, 'rgba(255, 255, 255, 0.03)');
              drawSmoothWave(ctx, xs, ysFront, w, h, frontGrad, 'rgba(255, 255, 255, 0.96)', Math.max(1.8, 2.0 * dpr), 'rgba(255, 255, 255, 0.85)');
            }
          }
          stageWaveRaf = requestAnimationFrame(draw);
        };
        stageWaveRaf = requestAnimationFrame(draw);
      }

      function tokenizeStageLyric(text) {
        const clean = String(text || '').trim();
        if (!clean) return [];
        if (/\s+/.test(clean)) {
          return clean.split(/\s+/).filter(Boolean);
        }
        // CJK / no-space line: chunk gracefully into rhythmic 2-3 char phrases
        const chars = Array.from(clean);
        if (chars.length <= 4) return [clean];
        const chunks = [];
        let i = 0;
        while (i < chars.length) {
          const rem = chars.length - i;
          const take = rem === 4 ? 2 : (rem <= 3 ? rem : (chunks.length % 2 === 0 ? 2 : 3));
          chunks.push(chars.slice(i, i + take).join(''));
          i += take;
        }
        return chunks;
      }

      function updateLandscapeStageLyric(forceText = null) {
        const lineEl = $('np-stage-lyric-text');
        const titleEl = $('np-stage-title');
        const artistEl = $('np-stage-artist');
        const stampImg = $('np-stage-stamp-cover');
        if (!lineEl) return;

        const curRaw = state.currentTrackId ? state.tracks.find((t) => t.id === state.currentTrackId) : null;
        const disp = curRaw ? getTrackDisplay(curRaw) : null;
        if (titleEl) titleEl.textContent = disp?.title || 'FENG MUSIC';
        if (artistEl) artistEl.textContent = disp ? `${disp.artist}${disp.album ? ' · ' + disp.album : ''}` : '';
        if (stampImg) {
          const nextCover = disp?.cover || DEFAULT_APP_COVER;
          if (stampImg.getAttribute('src') !== nextCover) stampImg.setAttribute('src', nextCover);
        }

        let nextText = forceText;
        if (nextText === null) {
          if (state.parsedLyrics && state.parsedLyrics.length) {
            const idx = state.activeLyricIdx >= 0 ? state.activeLyricIdx : 0;
            nextText = state.parsedLyrics[idx]?.text || disp?.title || 'FENG MUSIC';
          } else {
            nextText = disp?.title || '♪ 纯音乐 / 暂无歌词';
          }
        }
        nextText = String(nextText || '').trim() || (disp?.title || 'FENG MUSIC');

        if (nextText !== lastStageLyricText) {
          lastStageLyricText = nextText;
          const tokens = tokenizeStageLyric(nextText);
          const lastIdx = tokens.length - 1;
          lineEl.innerHTML = tokens.map((tok, idx) => {
            const isEm = idx === lastIdx || (tokens.length >= 4 && idx === Math.floor(tokens.length * 0.6));
            const delay = Math.min(480, idx * 75);
            const wy = (idx % 2 === 0 ? -2 : 3);
            return `<span class="stage-word${isEm ? ' stage-word-em' : ''}" style="--wd:${delay}ms;--wy:${wy}px;">${escapeHtml(tok)}</span>`;
          }).join('');
        }
      }

      function syncLandscapeStageMode() {
        const npOpen = Boolean(nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
        const isMobileLand = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
        const autoLand = isMobileLand && state.diy.landscapeStageLyrics !== false && !state.stageLyricsForceList;
        const manualPortrait = Boolean(state.stageLyricsManualOpen && !state.stageLyricsForceList);
        const active = Boolean(npOpen && currentNpTabName === 'lyrics' && (autoLand || manualPortrait));
        const wasActive = document.documentElement.classList.contains('np-stage-active');
        document.documentElement.classList.toggle('np-stage-active', active);
        if (active) {
          if (typeof window.__fengSyncProgressVisualNow === 'function') window.__fengSyncProgressVisualNow();
          updateLandscapeStageLyric();
          syncLandscapeStagePlayIcon();
          startStageWaveLoop();
          if (!wasActive) resetStageIdleTimer();
        } else {
          stopStageWaveLoop();
          if (stageLyricsIdleTimer) {
            clearTimeout(stageLyricsIdleTimer);
            stageLyricsIdleTimer = null;
          }
        }
      }

      function setNowPlayingTab(tabName, animateDir = '') {
        const nextTab = tabName === 'lyrics' ? 'lyrics' : 'cover';
        const prevTab = currentNpTabName;
        currentNpTabName = nextTab;
        const coverPanel = $('np-panel-cover');
        const lyricsPanel = $('np-panel-lyrics');
        if (coverPanel) {
          coverPanel.style.transform = '';
          coverPanel.style.opacity = '';
          coverPanel.style.transition = '';
          coverPanel.classList.remove('np-slide-in-left', 'np-slide-in-right');
          coverPanel.classList.toggle('hidden', nextTab !== 'cover');
        }
        if (lyricsPanel) {
          lyricsPanel.style.transform = '';
          lyricsPanel.style.opacity = '';
          lyricsPanel.style.transition = '';
          lyricsPanel.classList.remove('np-slide-in-left', 'np-slide-in-right');
          lyricsPanel.classList.toggle('hidden', nextTab !== 'lyrics');
        }
        if (prevTab !== nextTab && animateDir) {
          const entering = nextTab === 'lyrics' ? lyricsPanel : coverPanel;
          if (entering) {
            void entering.offsetWidth;
            entering.classList.add(animateDir === 'from-right' ? 'np-slide-in-right' : 'np-slide-in-left');
          }
        }
        const npMod = $('now-playing-modal');
        if (npMod) npMod.classList.toggle('is-lyrics-tab', nextTab === 'lyrics');
        if (nextTab === 'lyrics') {
          syncActiveLyric(true);
        } else if (lyricScrollAnimRaf) {
          cancelAnimationFrame(lyricScrollAnimRaf);
          lyricScrollAnimRaf = 0;
        }
        syncLandscapeStageMode();
        syncVisualizerLoops();
        if (nextTab === 'cover' && isNowPlayingOpen()) {
          ensureMotionPosterVisible({ fromTab: true });
        } else if (nextTab === 'lyrics') {
          pauseMotionPosterSoft();
        }
      }

      // Shared 1:1 DPR Canvas Elastic Zipper Rail (eliminates WebKit SVG tile tearing + adds physical spring rebound)
      function attachElasticZipperRail(opts) {
        const { rail, canvas, knob, list, rowSelector, getScrollFrac, scrubToFrac } = opts || {};
        if (!rail || !canvas || !knob || !list) return null;

        const padY = 12;
        let curFrac = 0;
        let curBulge = 0;
        let bulgeVel = 0;
        let targetBulge = 0;
        let zipperActive = false;
        let activePointerId = null;
        let springRaf = 0;
        let lastSpringTs = 0;
        let lastClientY = 0;
        let lastMoveTs = 0;
        let lastFocusedRow = null;

        const readScrollFrac = () => {
          if (typeof getScrollFrac === 'function') {
            const custom = Number(getScrollFrac());
            if (Number.isFinite(custom)) return Math.max(0, Math.min(1, custom));
          }
          const maxScroll = Math.max(1, list.scrollHeight - list.clientHeight);
          return Math.max(0, Math.min(1, list.scrollTop / maxScroll));
        };

        const paintZipper = (frac, bulgePx) => {
          const W = Math.max(32, Math.round(rail.clientWidth || 36));
          const H = rail.clientHeight;
          if (!H) return;
          const dpr = Math.min(window.devicePixelRatio || 1, 3);
          const cw = Math.round(W * dpr);
          const ch = Math.round(H * dpr);
          if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw;
            canvas.height = ch;
          }
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, W, H);

          const spanH = Math.max(1, H - padY * 2);
          const safeFrac = Math.max(0, Math.min(1, Number(frac) || 0));
          const activeY = padY + safeFrac * spanH;
          const baseX = W - 8.5;
          const sigma = Math.max(42, Math.min(68, spanH * 0.175));
          const maxPull = Math.max(12, W - 14.5);
          const clampedBulge = Math.max(-6, Math.min(maxPull + 3, bulgePx));

          const xAt = (y) => {
            const dy = (y - activeY) / sigma;
            return baseX - clampedBulge * Math.exp(-0.5 * dy * dy);
          };

          const accRgb = (typeof cachedAuroraColors !== 'undefined' && cachedAuroraColors.accentGlowRgb)
            ? cachedAuroraColors.accentGlowRgb
            : [147, 217, 252];
          const accStr = `${accRgb[0]}, ${accRgb[1]}, ${accRgb[2]}`;

          // 1. Uniform real-pixel zipper teeth ticks along the curve (zero SVG stretch distortion)
          const toothStep = 6.5;
          ctx.lineCap = 'round';
          ctx.lineWidth = 1.75;
          for (let y = padY + 2; y <= H - padY - 2; y += toothStep) {
            const x = xAt(y);
            const prox = Math.exp(-0.5 * Math.pow((y - activeY) / (sigma * 0.85), 2));
            const alpha = 0.22 + prox * (Math.abs(clampedBulge) > 0.6 ? 0.34 : 0.14);
            const halfTick = 2.0 + prox * (Math.abs(clampedBulge) > 0.6 ? 1.15 : 0.35);
            ctx.strokeStyle = `rgba(${accStr}, ${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(x - halfTick, y);
            ctx.lineTo(x + halfTick, y);
            ctx.stroke();
          }

          // 2. Soft luminous aura halo under the active elastic curve
          const steps = Math.max(48, Math.min(120, Math.round(spanH / 3)));
          if (Math.abs(clampedBulge) > 0.35) {
            const glowAlpha = Math.min(0.32, (Math.abs(clampedBulge) / maxPull) * 0.30);
            ctx.save();
            ctx.strokeStyle = `rgba(${accStr}, ${glowAlpha.toFixed(3)})`;
            ctx.lineWidth = 6.2;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            for (let i = 0; i <= steps; i++) {
              const y = padY + (i / steps) * spanH;
              const x = xAt(y);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.restore();
          }

          // 3. Continuous razor-sharp cover-adaptive spine
          const spineGrad = ctx.createLinearGradient(0, padY, 0, H - padY);
          const peakStop = Math.max(0.05, Math.min(0.95, safeFrac));
          spineGrad.addColorStop(0, `rgba(${accStr}, 0.44)`);
          spineGrad.addColorStop(peakStop, 'rgba(255, 255, 255, 0.96)');
          spineGrad.addColorStop(1, `rgba(${accStr}, 0.44)`);
          ctx.strokeStyle = spineGrad;
          ctx.lineWidth = 2.15;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          for (let i = 0; i <= steps; i++) {
            const y = padY + (i / steps) * spanH;
            const x = xAt(y);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();

          // 4. Pixel-locked 4-point star knob (scale & rotation synced directly to spring bulge)
          const knobX = baseX - clampedBulge;
          const pullNorm = Math.max(-0.25, Math.min(1.15, clampedBulge / maxPull));
          const starScale = 1 + Math.max(-0.08, pullNorm * 0.34);
          const starDeg = pullNorm * 45;
          knob.style.left = `${knobX.toFixed(2)}px`;
          knob.style.top = `${activeY.toFixed(2)}px`;
          knob.style.transform = `translate(-50%, -50%) scale(${starScale.toFixed(3)}) rotate(${starDeg.toFixed(1)}deg)`;
          knob.classList.toggle('is-active', Math.abs(clampedBulge) > 1.2 || zipperActive);
        };

        const runSpringLoop = () => {
          if (springRaf) return;
          lastSpringTs = performance.now();
          const tick = (ts) => {
            if (!rail.isConnected) {
              springRaf = 0;
              return;
            }
            const rawDt = Math.min(0.032, Math.max(0.004, (ts - lastSpringTs) / 1000));
            lastSpringTs = ts;
            if (!zipperActive) {
              curFrac = readScrollFrac();
            }
            const k = zipperActive ? 340 : 240;
            const c = zipperActive ? 25.5 : 13.8;
            const subDt = rawDt * 0.5;
            for (let s = 0; s < 2; s++) {
              const force = -k * (curBulge - targetBulge) - c * bulgeVel;
              bulgeVel += force * subDt;
              curBulge += bulgeVel * subDt;
            }
            const settled = Math.abs(curBulge - targetBulge) < 0.08 && Math.abs(bulgeVel) < 0.45;
            if (settled) {
              curBulge = targetBulge;
              bulgeVel = 0;
            }
            paintZipper(curFrac, curBulge);
            if (settled) {
              springRaf = 0;
              return;
            }
            springRaf = requestAnimationFrame(tick);
          };
          springRaf = requestAnimationFrame(tick);
        };

        const syncFromScroll = () => {
          curFrac = readScrollFrac();
          paintZipper(curFrac, curBulge);
        };

        const clearFocusedRow = () => {
          if (lastFocusedRow) {
            lastFocusedRow.classList.remove('queue-row-zipper-focus');
            lastFocusedRow = null;
          }
        };

        const scrubAtClientY = (clientY) => {
          const rect = rail.getBoundingClientRect();
          if (!rect.height) return;
          const W = Math.max(32, Math.round(rect.width || 36));
          const basePull = Math.max(14, Math.min(22, W - 14.5));
          const now = performance.now();
          const dtMs = Math.max(8, now - (lastMoveTs || now));
          const speedPx = lastMoveTs ? Math.abs(clientY - lastClientY) / dtMs : 0;
          lastClientY = clientY;
          lastMoveTs = now;

          // Invert the same padded track used by paintZipper, including sheet scaling.
          const y = (clientY - rect.top) * rail.clientHeight / rect.height;
          const frac = Math.max(0, Math.min(1, (y - padY) / Math.max(1, rail.clientHeight - padY * 2)));
          curFrac = frac;
          targetBulge = Math.min(basePull + 2.5, basePull + Math.min(2.5, speedPx * 1.4));
          runSpringLoop();

          let targetRow = null;
          if (typeof scrubToFrac === 'function') {
            targetRow = scrubToFrac(frac) || null;
          } else {
            const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
            list.scrollTop = frac * maxScroll;
            const rows = list.querySelectorAll(rowSelector);
            if (rows.length) {
              const targetIdx = Math.min(rows.length - 1, Math.max(0, Math.round(frac * (rows.length - 1))));
              targetRow = rows[targetIdx] || null;
            }
          }
          if (targetRow !== lastFocusedRow) {
            clearFocusedRow();
            if (targetRow) {
              targetRow.classList.add('queue-row-zipper-focus');
              lastFocusedRow = targetRow;
            }
          }
        };

        const onWindowMove = (e) => {
          if (!zipperActive) return;
          if (activePointerId !== null && e.pointerId != null && e.pointerId !== activePointerId) return;
          scrubAtClientY(e.clientY);
        };
        const endZipper = (e) => {
          if (!zipperActive) return;
          if (e && e.pointerId != null && activePointerId !== null && e.pointerId !== activePointerId) return;
          const pid = activePointerId;
          zipperActive = false;
          activePointerId = null;
          window.removeEventListener('pointermove', onWindowMove, true);
          window.removeEventListener('blur', endZipper);
          window.removeEventListener('pointerup', endZipper);
          window.removeEventListener('pointercancel', endZipper);
          try {
            if (pid !== null && typeof rail.hasPointerCapture === 'function' && rail.hasPointerCapture(pid)) {
              rail.releasePointerCapture(pid);
            }
          } catch {}
          clearFocusedRow();
          curFrac = readScrollFrac();
          targetBulge = 0;
          bulgeVel = Math.min(bulgeVel, -32);
          runSpringLoop();
        };

        on(rail, 'pointerdown', (e) => {
          if (e.isPrimary === false || (e.button != null && e.button !== 0)) return;
          if (zipperActive) endZipper(null);
          zipperActive = true;
          activePointerId = e.pointerId != null ? e.pointerId : null;
          lastClientY = e.clientY;
          lastMoveTs = performance.now();
          try { if (activePointerId !== null) rail.setPointerCapture(activePointerId); } catch {}
          // One listener handles both captured moves and WebViews without capture.
          window.addEventListener('pointermove', onWindowMove, true);
          window.addEventListener('blur', endZipper);
          window.addEventListener('pointerup', endZipper);
          window.addEventListener('pointercancel', endZipper);
          const thumb = knob.getBoundingClientRect();
          const onThumb = e.clientX >= thumb.left && e.clientX <= thumb.right &&
            e.clientY >= thumb.top && e.clientY <= thumb.bottom;
          if (onThumb) {
            targetBulge = 18;
            runSpringLoop();
          } else {
            scrubAtClientY(e.clientY);
          }
        });
        on(rail, 'pointerup', endZipper);
        on(rail, 'pointercancel', endZipper);
        on(rail, 'lostpointercapture', endZipper);
        on(list, 'scroll', () => {
          if (!zipperActive) syncFromScroll();
        }, { passive: true });

        if (typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(() => {
            if (rail.isConnected && rail.clientHeight > 0) syncFromScroll();
          });
          ro.observe(rail);
        }

        requestAnimationFrame(syncFromScroll);
        return { syncFromScroll, cancelDrag: () => endZipper(null) };
      }

      let queueZipperHandle = null;
      function setupQueueZipperRail() {
        const rail = $('queue-zipper-rail');
        const canvas = $('queue-zipper-canvas');
        const list = $('queue-list-container');
        const knob = $('queue-zipper-knob');
        if (!rail || !canvas || !list || !knob) return;
        if (!queueZipperHandle) {
          queueZipperHandle = attachElasticZipperRail({
            rail,
            canvas,
            knob,
            list,
            rowSelector: '.queue-row',
            getScrollFrac: () => {
              const total = _queueRenderItems.length;
              if (total <= 1) return 0;
              const winCount = Math.max(1, _queueWinEnd - _queueWinStart);
              const maxWinScroll = Math.max(1, list.scrollHeight - list.clientHeight);
              const winFrac = Math.max(0, Math.min(1, list.scrollTop / maxWinScroll));
              if (winCount >= total) return winFrac;
              const padTop = 6;
              const bodyH = Math.max(winCount * 40, list.scrollHeight - padTop);
              const avgRowH = Math.max(32, bodyH / winCount);
              const visRows = Math.max(1, Math.min(total - 1, Math.max(0, list.clientHeight - padTop) / avgRowH));
              const globalPos = _queueWinStart + winFrac * Math.max(0, winCount - visRows);
              return Math.max(0, Math.min(1, globalPos / Math.max(1, total - visRows)));
            },
            scrubToFrac: (frac) => {
              const total = _queueRenderItems.length;
              if (!total) return null;
              const targetIdx = Math.min(total - 1, Math.max(0, Math.round(frac * (total - 1))));
              const needRewindow =
                targetIdx < _queueWinStart ||
                targetIdx >= _queueWinEnd ||
                (_queueWinStart > 0 && targetIdx < _queueWinStart + 4) ||
                (_queueWinEnd < total && targetIdx > _queueWinEnd - 5);
              if (needRewindow) renderQueueWindow(list, targetIdx, 35);
              const localIdx = targetIdx - _queueWinStart;
              const targetWrap = list.children[localIdx] || null;
              const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
              if (frac === 0 || frac === 1) {
                list.scrollTop = frac * maxScroll;
              } else if (targetWrap) {
                const padTop = 6;
                const usableH = Math.max(1, list.clientHeight - padTop - (targetWrap.offsetHeight || 52));
                const desired = targetWrap.offsetTop - padTop - frac * usableH;
                list.scrollTop = Math.max(0, Math.min(maxScroll, desired));
              } else {
                list.scrollTop = frac * maxScroll;
              }
              const sheetEl = $('sheet-queue');
              if (sheetEl) {
                const canCollapse = _queueWinStart > 0 || _queueWinEnd < _queueRenderItems.length || maxScroll > 88;
                if (canCollapse && frac > 0.02) sheetEl.classList.add('is-queue-scrolled');
                else if (frac <= 0.005 && _queueWinStart === 0) sheetEl.classList.remove('is-queue-scrolled');
              }
              if (typeof list._queueLastScrollTop === 'number') {
                list._queueLastScrollTop = list.scrollTop;
                list._queueScrollAccum = 0;
              }
              return targetWrap ? (targetWrap.querySelector('.queue-row') || targetWrap) : null;
            }
          });
        } else {
          queueZipperHandle.syncFromScroll();
          requestAnimationFrame(() => queueZipperHandle && queueZipperHandle.syncFromScroll());
        }
      }

      let _queueRenderItems = [];
      let _queueWinStart = 0;
      let _queueWinEnd = 0;

      function renderQueueWindow(container, index, before = 25) {
        const size = 90;
        const lastStart = Math.max(0, _queueRenderItems.length - size);
        _queueWinStart = Math.max(0, Math.min(index - before, lastStart));
        _queueWinEnd = Math.min(_queueRenderItems.length, _queueWinStart + size);
        container.innerHTML = _queueRenderItems.slice(_queueWinStart, _queueWinEnd).map(buildQueueRowHtml).join('');
      }

      function buildQueueRowHtml(rawTrack) {
        const t = getTrackDisplay(rawTrack);
        const active = t.id === state.currentTrackId;
        const safeId = escapeHtml(t.id);
        return `
          <div data-queue-id="${safeId}" class="pl-swipe-wrap queue-swipe-wrap rounded-2xl select-none" style="border-radius: 1rem;">
            <div class="pl-swipe-actions" style="border-radius: 1rem;">
              <button data-queue-cancel="${safeId}" class="btn-queue-swipe-cancel px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-medium text-white">取消</button>
              <button data-queue-remove="${safeId}" class="btn-queue-remove px-3.5 py-1.5 rounded-full bg-rose-500 hover:bg-rose-400 text-xs font-semibold text-white shadow-lg">删除</button>
            </div>
            <div data-queue-id="${safeId}" class="queue-row rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer ${active ? 'bg-white/16 border border-white/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] text-white' : 'bg-white/6 hover:bg-white/10 border border-transparent text-white/90'}">
              <div class="flex items-center gap-2.5 min-w-0 flex-1 pointer-events-none">
                ${active ? '<span class="w-2 h-2 rounded-full bg-sky-400 shrink-0"></span>' : ''}
                <div class="min-w-0">
                  <div class="text-xs font-semibold truncate ${active ? 'text-sky-200' : ''}">${escapeHtml(t.title)}</div>
                  <div class="text-[11px] text-white/50 truncate mt-0.5">${escapeHtml(t.artist)}</div>
                </div>
              </div>
            </div>
          </div>`;
      }

      function ensureQueueDelegation(container) {
        if (!container || container._queueDelegated) return;
        container._queueDelegated = true;

        let dragWrap = null;
        let dragMoved = false;
        let autoScrollRaf = null;
        let lastY = 0;
        let startX = 0;
        let startY = 0;
        let holdTimer = null;
        let activeWrap = null;
        let swipedJustNow = false;
        let draggedJustNow = false;

        const cancelHold = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } };
        const stopAutoScroll = () => {
          if (autoScrollRaf) { cancelAnimationFrame(autoScrollRaf); autoScrollRaf = null; }
        };
        const runAutoScroll = () => {
          if (!dragWrap) { autoScrollRaf = null; return; }
          const rect = container.getBoundingClientRect();
          const edge = 60;
          if (lastY < rect.top + edge) container.scrollTop -= 7;
          else if (lastY > rect.bottom - edge) container.scrollTop += 7;
          autoScrollRaf = requestAnimationFrame(runAutoScroll);
        };
        const reorderByY = (clientY) => {
          if (!dragWrap) return;
          const siblings = container.children;
          for (let i = 0; i < siblings.length; i++) {
            const sib = siblings[i];
            if (sib === dragWrap || !sib.classList.contains('queue-swipe-wrap')) continue;
            const r = sib.getBoundingClientRect();
            const midY = r.top + r.height / 2;
            if (clientY < midY && (dragWrap.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_PRECEDING)) {
              container.insertBefore(dragWrap, sib);
              dragMoved = true;
              break;
            } else if (clientY > midY && (dragWrap.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_FOLLOWING)) {
              container.insertBefore(dragWrap, sib.nextSibling);
              dragMoved = true;
              break;
            }
          }
        };
        const startDrag = (wrap) => {
          if (!wrap) return;
          container.querySelectorAll('.queue-swipe-wrap.is-swiped').forEach((w) => w.classList.remove('is-swiped'));
          dragWrap = wrap;
          dragMoved = false;
          draggedJustNow = true;
          wrap.classList.add('queue-dragging-item');
          container.style.touchAction = 'none';
          suppressNextClickHaptic(420);
          triggerHaptic(15);
          runAutoScroll();
        };
        const finishDrag = () => {
          if (!dragWrap) return;
          const wrap = dragWrap;
          stopAutoScroll();
          wrap.classList.remove('queue-dragging-item');
          container.style.touchAction = '';
          const domIds = [...container.querySelectorAll('.queue-swipe-wrap')].map((el) => el.dataset.queueId).filter(Boolean);
          dragWrap = null;
          if (dragMoved && domIds.length) {
            // Merge reordered window back with any unrendered prefix/suffix items
            const prefix = _queueRenderItems.slice(0, _queueWinStart).map((t) => t.id);
            const suffix = _queueRenderItems.slice(_queueWinEnd).map((t) => t.id);
            const mergedIds = [...new Set([...prefix, ...domIds, ...suffix])];
            if (state.playMode === 'shuffle' && state.currentTrackId && mergedIds.includes(state.currentTrackId)) {
              seekShuffleOrder(state.currentTrackId, mergedIds);
            } else {
              state.queue = mergedIds;
            }
            const idMap = new Map(_queueRenderItems.map((it) => [it.id, it]));
            _queueRenderItems = mergedIds.map((id) => idMap.get(id)).filter(Boolean);
            saveAppState();
            if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
            showToast('播放顺序已更新');
          }
          setTimeout(() => { draggedJustNow = false; }, 220);
        };

        // Seamless edge-scroll expansion + direction-aware scroll-collapsing header
        container._queueLastScrollTop = 0;
        container._queueScrollAccum = 0;
        container._resetQueueHeaderScroll = (keepCollapsed = false) => {
          container._queueLastScrollTop = container.scrollTop;
          container._queueScrollAccum = 0;
          if (!keepCollapsed) $('sheet-queue')?.classList.remove('is-queue-scrolled');
        };
        const compactTopBtn = $('btn-queue-compact-top');
        if (compactTopBtn && !compactTopBtn._queueCompactBound) {
          compactTopBtn._queueCompactBound = true;
          on(compactTopBtn, 'click', () => {
            $('sheet-queue')?.classList.remove('is-queue-scrolled');
            container._queueScrollAccum = 0;
            container._queueSuppressCollapseUntil = performance.now() + 650;
            const index = _queueRenderItems.findIndex(item => item.id === state.currentTrackId);
            const target = Math.max(0, index);
            const outside = target < _queueWinStart || target >= _queueWinEnd;
            if (outside) renderQueueWindow(container, target);
            const row = container.children[target - _queueWinStart];
            const top = index < 0 || !row ? 0 : Math.max(0, row.offsetTop - Math.max(20, container.clientHeight * 0.28));
            // A newly mounted slice has no meaningful starting scroll position.
            if (outside) {
              container.scrollTop = top;
              container._resetQueueHeaderScroll();
              queueZipperHandle?.syncFromScroll();
            } else {
              container.scrollTo({ top, behavior: 'smooth' });
            }
          });
        }
        container.addEventListener('scroll', () => {
          if (!_queueRenderItems.length) return;
          const EXPAND = 60;
          if (_queueWinEnd < _queueRenderItems.length && container.scrollTop + container.clientHeight >= container.scrollHeight - 280) {
            const nextEnd = Math.min(_queueRenderItems.length, _queueWinEnd + EXPAND);
            const html = _queueRenderItems.slice(_queueWinEnd, nextEnd).map(buildQueueRowHtml).join('');
            _queueWinEnd = nextEnd;
            container.insertAdjacentHTML('beforeend', html);
          } else if (_queueWinStart > 0 && container.scrollTop <= 180) {
            const prevStart = Math.max(0, _queueWinStart - EXPAND);
            const prevH = container.scrollHeight;
            const html = _queueRenderItems.slice(prevStart, _queueWinStart).map(buildQueueRowHtml).join('');
            _queueWinStart = prevStart;
            container.insertAdjacentHTML('afterbegin', html);
            container.scrollTop += (container.scrollHeight - prevH);
            container._queueLastScrollTop = container.scrollTop;
            container._queueScrollAccum = 0;
            return;
          }
          const sheetEl = $('sheet-queue');
          if (!sheetEl) return;
          const st = Math.max(0, container.scrollTop);
          const hasMoreSlices = _queueWinStart > 0 || _queueWinEnd < _queueRenderItems.length;
          const scrollable = hasMoreSlices || (container.scrollHeight - container.clientHeight > 88);
          if (!scrollable || (_queueWinStart === 0 && st < 16)) {
            sheetEl.classList.remove('is-queue-scrolled');
            container._queueScrollAccum = 0;
            container._queueLastScrollTop = st;
            return;
          }
          const delta = st - (container._queueLastScrollTop || 0);
          container._queueLastScrollTop = st;
          if (Math.abs(delta) < 0.5) return;
          // Once scrolled away from top, stay cleanly collapsed even when scrolling back up until reaching top or tapping compact bar.
          if (sheetEl.classList.contains('is-queue-scrolled')) {
            container._queueScrollAccum = 0;
            return;
          }
          if ((delta > 0 && container._queueScrollAccum < 0) || (delta < 0 && container._queueScrollAccum > 0)) {
            container._queueScrollAccum = 0;
          }
          container._queueScrollAccum += delta;
          const movedEnough = container._queueScrollAccum >= 24 || ((_queueWinStart > 0 || st > 44) && Math.abs(container._queueScrollAccum) >= 24);
          if (movedEnough && (_queueWinStart > 0 || st > 24)) {
            if (performance.now() >= (container._queueSuppressCollapseUntil || 0)) {
              sheetEl.classList.add('is-queue-scrolled');
            }
            container._queueScrollAccum = 0;
          }
        }, { passive: true });

        container.addEventListener('touchstart', (e) => {
          const row = e.target.closest('.queue-row');
          if (!row || !container.contains(row)) return;
          const wrap = row.closest('.queue-swipe-wrap');
          const t = e.touches && e.touches[0];
          if (!wrap || !t) return;
          activeWrap = wrap;
          startX = t.clientX;
          startY = t.clientY;
          lastY = t.clientY;
          swipedJustNow = false;
          draggedJustNow = false;
          cancelHold();
          holdTimer = setTimeout(() => startDrag(wrap), 340);
        }, { passive: true });

        container.addEventListener('touchmove', (e) => {
          const t = e.touches && e.touches[0];
          if (!t || !activeWrap) return;
          lastY = t.clientY;
          if (dragWrap === activeWrap) {
            e.preventDefault();
            reorderByY(t.clientY);
            return;
          }
          const dx = t.clientX - startX;
          const dy = t.clientY - startY;
          if (Math.abs(dx) > 10 || Math.abs(dy) > 10) cancelHold();
          if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            swipedJustNow = true;
            if (dx < -42) {
              container.querySelectorAll('.queue-swipe-wrap.is-swiped').forEach((w) => {
                if (w !== activeWrap) w.classList.remove('is-swiped');
              });
              activeWrap.classList.add('is-swiped');
            } else if (dx > 36) {
              activeWrap.classList.remove('is-swiped');
            }
          }
        }, { passive: false });

        container.addEventListener('touchend', () => {
          cancelHold();
          finishDrag();
          activeWrap = null;
          if (swipedJustNow) setTimeout(() => { swipedJustNow = false; }, 200);
        });
        container.addEventListener('touchcancel', () => { cancelHold(); finishDrag(); activeWrap = null; });

        container.addEventListener('mousedown', (e) => {
          if (e.button !== 0) return;
          const row = e.target.closest('.queue-row');
          if (!row || !container.contains(row)) return;
          const wrap = row.closest('.queue-swipe-wrap');
          if (!wrap) return;
          activeWrap = wrap;
          startX = e.clientX; startY = e.clientY; lastY = e.clientY;
          cancelHold();
          holdTimer = setTimeout(() => startDrag(wrap), 340);
          const onMove = (ev) => {
            lastY = ev.clientY;
            if (dragWrap === wrap) { ev.preventDefault(); reorderByY(ev.clientY); return; }
            if (Math.abs(ev.clientX - startX) > 10 || Math.abs(ev.clientY - startY) > 10) cancelHold();
          };
          const onUp = () => {
            cancelHold(); finishDrag(); activeWrap = null;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        });

        container.addEventListener('click', async (e) => {
          const cancelBtn = e.target.closest('.btn-queue-swipe-cancel');
          if (cancelBtn && container.contains(cancelBtn)) {
            e.stopPropagation();
            cancelBtn.closest('.queue-swipe-wrap')?.classList.remove('is-swiped');
            return;
          }
          const rmBtn = e.target.closest('.btn-queue-remove');
          if (rmBtn && container.contains(rmBtn)) {
            e.stopPropagation();
            const removeId = rmBtn.dataset.queueRemove;
            const wasCurrent = removeId === state.currentTrackId;
            state.queue = state.queue.filter((id) => id !== removeId);
            state.shuffleBag = (state.shuffleBag || []).filter((id) => id !== removeId);
            state.shuffleBagPlayed = (state.shuffleBagPlayed || []).filter((id) => id !== removeId);
            state.shuffleBagSignature = state.queue.join(',');
            if (wasCurrent) {
              if (state.queue.length) {
                const nextId = state.playMode === 'shuffle' && state.shuffleBag.length
                  ? state.shuffleBag.shift()
                  : state.queue[0];
                if (state.playMode === 'shuffle' && nextId) state.shuffleBagPlayed.push(nextId);
                await loadTrack(nextId || state.queue[0], state.isPlaying);
              } else {
                if (typeof invalidatePendingPlaybackLoads === 'function') invalidatePendingPlaybackLoads();
                audio.pause();
                audio.removeAttribute('src');
                if (hasNativeAudioBridge()) postNativeAudioMessage({ action: 'stop' });
                state.currentTrackId = null;
                state.isPlaying = false;
                $('mini-title').textContent = 'FENG MUSIC';
                $('mini-artist').textContent = '私人纯享无损音乐空间';
                $('mini-cover').src = DEFAULT_APP_COVER;
                updatePlayStateUI();
              }
            }
            saveAppState();
            if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
            renderQueue();
            return;
          }
          const row = e.target.closest('.queue-row');
          if (!row || !container.contains(row)) return;
          if (swipedJustNow || draggedJustNow) return;
          const anyOpen = container.querySelector('.queue-swipe-wrap.is-swiped');
          if (anyOpen) {
            container.querySelectorAll('.queue-swipe-wrap.is-swiped').forEach((w) => w.classList.remove('is-swiped'));
            return;
          }
          const targetId = row.dataset.queueId;
          if (!targetId) return;
          if (state.playMode === 'shuffle') seekShuffleOrder(targetId);
          loadTrack(targetId, true);
          saveAppState();
        });
      }

      function renderQueue(opts = {}) {
        const sheetEl = $('sheet-queue');
        if (!opts.force && sheetEl && sheetEl.classList.contains('translate-y-[115%]')) {
          return;
        }
        const displayIds = getEffectiveQueueOrder();
        const trackMap = new Map(state.tracks.map((t) => [t.id, t]));
        const validQueue = displayIds.map((id) => trackMap.get(id)).filter(Boolean);
        const ctxLabel = state.queueContext?.label
          ? (state.queueContext.type === 'playlist'
              ? `歌单「${state.queueContext.label}」`
              : state.queueContext.type === 'album'
                ? `专辑「${state.queueContext.label}」`
                : state.queueContext.type === 'artist'
                  ? `歌手「${state.queueContext.label}」`
                  : state.queueContext.label)
          : '当前列表';
        const modePart = state.playMode === 'shuffle' ? '随机' : state.playMode === 'one' ? '单曲循环' : '';
        $('queue-count-label').textContent = [ctxLabel, modePart, `${validQueue.length} 首`].filter(Boolean).join(' · ');
        const compactCountEl = $('queue-count-compact');
        if (compactCountEl) compactCountEl.textContent = `${validQueue.length} 首`;

        const container = $('queue-list-container');
        if (!container) return;
        ensureQueueDelegation(container);

        const zipperRail = $('queue-zipper-rail');
        if (!validQueue.length) {
          _queueRenderItems = [];
          _queueWinStart = 0;
          _queueWinEnd = 0;
          if (zipperRail) zipperRail.classList.add('hidden');
          if (typeof container._resetQueueHeaderScroll === 'function') container._resetQueueHeaderScroll(false);
          container.innerHTML = `<div class="text-xs text-white/45 text-center py-8">播放队列为空</div>`;
          return;
        }
        if (zipperRail) zipperRail.classList.remove('hidden');

        _queueRenderItems = validQueue;
        // Windowed centered slice around current track -> instant <4ms open even with 2000 tracks!
        const curIdx = Math.max(0, validQueue.findIndex((t) => t.id === state.currentTrackId));
        renderQueueWindow(container, curIdx);
        setupQueueZipperRail();

        if (opts && opts.scrollToCurrent) {
          if (typeof container._resetQueueHeaderScroll === 'function') container._resetQueueHeaderScroll(false);
          requestAnimationFrame(() => {
            const activeRow = container.querySelector(`.queue-swipe-wrap[data-queue-id="${CSS.escape ? CSS.escape(state.currentTrackId || '') : (state.currentTrackId || '')}"]`);
            if (activeRow) {
              const targetTop = Math.max(0, activeRow.offsetTop - Math.max(20, container.clientHeight * 0.28));
              container.scrollTop = targetTop;
            }
            if (typeof container._resetQueueHeaderScroll === 'function') container._resetQueueHeaderScroll(false);
            if (queueZipperHandle) queueZipperHandle.syncFromScroll();
          });
        }
      }

      function resetDeleteConfirm() {
        state.deleteConfirmTrackId = null;
        clearTimeout(state.deleteConfirmTimer);
        const label = $('btn-sheet-delete-label');
        if (label) label.textContent = '从曲库删除歌曲';
      }

      function openTrackActionSheet(trackId) {
        const raw = state.tracks.find((t) => t.id === trackId);
        if (!raw) return;
        state.actionTargetTrackId = trackId;
        resetDeleteConfirm();
        if (queueZipperHandle && typeof queueZipperHandle.cancelDrag === 'function') queueZipperHandle.cancelDrag();
        const t = getTrackDisplay(raw);
        $('sheet-track-cover').src = t.cover;
        $('sheet-track-title').textContent = t.title;
        $('sheet-track-artist').textContent = `${t.artist} · ${t.album}`;
        const favLabel = $('btn-sheet-toggle-fav-label');
        if (favLabel) favLabel.textContent = isFavoriteTrack(trackId) ? '取消收藏' : '收藏歌曲';
        const isCloud = isCloudSourceTrack(raw);
        if ($('btn-sheet-rescan')) $('btn-sheet-rescan').classList.toggle('hidden', isCloud);
        if ($('btn-sheet-delete-track')) $('btn-sheet-delete-track').classList.toggle('hidden', isCloud);
        openBottomSheet('sheet-track-actions');
      }

      function openPickPlaylistSheet(trackIdsOrSingle) {
        const targetIds = Array.isArray(trackIdsOrSingle)
          ? [...new Set(trackIdsOrSingle.filter(Boolean))]
          : trackIdsOrSingle
          ? [trackIdsOrSingle]
          : [];
        if (!targetIds.length) return;
        state.actionTargetTrackId = targetIds[0];
        state.actionTargetTrackIds = targetIds;
        const container = $('pick-playlist-list');
        if (!state.playlists.length) {
          container.innerHTML = `<div class="text-xs text-white/50 text-center py-6">暂无歌单，请点击右上角「+ 新建歌单」</div>`;
        } else {
          container.innerHTML = state.playlists
            .map((pl) => {
              const existingSet = new Set(pl.trackIds || []);
              const addedCount = targetIds.filter((id) => existingSet.has(id)).length;
              const allAdded = addedCount === targetIds.length;
              return `
                <button data-pick-pl="${pl.id}" class="pick-pl-btn w-full py-3 px-4 rounded-2xl bg-white/8 hover:bg-white/15 flex items-center justify-between text-left">
                  <span class="text-sm font-medium text-white truncate">${escapeHtml(pl.name)}</span>
                  <span class="text-xs ${allAdded ? 'text-emerald-300' : 'text-white/45'}">${allAdded ? '已添加' : `${(pl.trackIds || []).length} 首`}</span>
                </button>`;
            })
            .join('');

          container.querySelectorAll('.pick-pl-btn').forEach((btn) => {
            on(btn, 'click', async () => {
              const pl = state.playlists.find((p) => p.id === btn.dataset.pickPl);
              if (!pl) return;
              if (!Array.isArray(pl.trackIds)) pl.trackIds = [];
              let newlyAdded = 0;
              for (const tid of targetIds) {
                if (!pl.trackIds.includes(tid)) {
                  pl.trackIds.push(tid);
                  newlyAdded++;
                }
              }
              if (newlyAdded > 0) {
                if (hasOnlineSources() && typeof OnlineBridge.syncPlaylistSnapshots === 'function') {
                  OnlineBridge.syncPlaylistSnapshots(pl);
                }
                await saveAppState();
                showToast(targetIds.length > 1 ? `已添加 ${newlyAdded} 首歌曲到「${pl.name}」` : `已添加到「${pl.name}」`);
              } else {
                showToast(targetIds.length > 1 ? '所选歌曲均已在歌单中' : '该歌曲已在歌单中');
              }
              if (state.multiSelectMode) exitMultiSelectMode(true);
              if (state.plMultiSelectMode) exitPlaylistMultiSelectMode(true);
              closeAllBottomSheets();
              if (state.activeView === 'playlists') renderPlaylists();
            });
          });
        }
        openBottomSheet('sheet-pick-playlist');
      }

      function openPlaylistNameModal(mode = 'create', pendingTrackIds = null) {
        state.playlistModalMode = mode;
        const normalizedIds = Array.isArray(pendingTrackIds)
          ? [...new Set(pendingTrackIds.filter(Boolean))]
          : pendingTrackIds
          ? [pendingTrackIds]
          : [];
        state.playlistModalPendingTrackId = normalizedIds[0] || null;
        state.playlistModalPendingTrackIds = normalizedIds;
        const input = $('input-playlist-name');
        if (mode === 'rename') {
          const pl = findPlaylistById(state.activePlaylistId);
          $('modal-playlist-name-title').textContent = '重命名歌单';
          input.value = pl ? pl.name : '';
        } else {
          $('modal-playlist-name-title').textContent = '新建歌单';
          input.value = '';
        }
        openCenteredModal('modal-playlist-name');
        setTimeout(() => input.focus(), 60);
      }

      async function submitPlaylistNameModal() {
        const name = $('input-playlist-name').value.trim();
        if (!name) {
          showToast('请输入歌单名称');
          return;
        }
        if (state.playlistModalMode === 'rename') {
          const pl = findPlaylistById(state.activePlaylistId);
          if (pl) {
            pl.name = name;
            await saveAppState();
            closeAllBottomSheets();
            openPlaylistDetail(pl.id);
            showToast('歌单已重命名');
          }
        } else {
          const pendingIds = state.playlistModalPendingTrackIds?.length
            ? [...state.playlistModalPendingTrackIds]
            : state.playlistModalPendingTrackId
            ? [state.playlistModalPendingTrackId]
            : [];
          const newPl = {
            id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name,
            trackIds: pendingIds
          };
          if (hasOnlineSources() && typeof OnlineBridge.syncPlaylistSnapshots === 'function') {
            OnlineBridge.syncPlaylistSnapshots(newPl);
          }
          state.playlists.unshift(newPl);
          await saveAppState();
          updateSidebarBadges();
          if (state.multiSelectMode) exitMultiSelectMode(true);
          if (state.plMultiSelectMode) exitPlaylistMultiSelectMode(true);
          closeAllBottomSheets();
          if (pendingIds.length) {
            showToast(`已创建「${name}」并加入 ${pendingIds.length} 首歌曲`);
          } else {
            showToast(`歌单「${name}」已创建`);
          }
          if (state.activeView === 'playlists') renderPlaylists();
        }
      }

      function openEditMetaModal(trackId) {
        const raw = state.tracks.find((t) => t.id === trackId);
        if (!raw) return;
        state.actionTargetTrackId = trackId;
        const t = getTrackDisplay(raw);
        $('edit-meta-cover-preview').src = t.cover;
        $('edit-meta-cover-preview').dataset.pendingCover = '';
        $('input-meta-title').value = t.title;
        $('input-meta-artist').value = t.artist;
        $('input-meta-album').value = t.album;
        openCenteredModal('modal-edit-meta');
      }

      function openEditLrcModal(trackId) {
        const targetId = trackId || state.currentTrackId;
        const raw = state.tracks.find((t) => t.id === targetId);
        if (!raw) return showToast('未找到当前歌曲');
        state.actionTargetTrackId = targetId;
        const t = getTrackDisplay(raw);
        const lrcContent = state.customLyrics[targetId] !== undefined ? state.customLyrics[targetId] : (raw.lrc || t.lrc || '');
        const labelEl = $('edit-lrc-track-label');
        if (labelEl) labelEl.textContent = `${t.title} · ${t.artist}`;
        openCenteredModal('modal-edit-lrc');
        const ta = $('textarea-edit-lrc');
        if (ta) {
          ta.value = lrcContent;
          ta.scrollTop = 0;
        }
      }

      async function handleBatchDeleteTracks(trackIds, silent = false) {
        const idSet = new Set((trackIds || []).filter(Boolean));
        if (!idSet.size) return 0;

        const removedTracks = [];
        const keptTracks = [];
        for (const t of state.tracks) {
          if (idSet.has(t.id)) {
            removedTracks.push(t);
            if (t.objectUrl) {
              try { URL.revokeObjectURL(t.objectUrl); } catch {}
            }
            sessionFileMap.delete(t.id);
            delete state.customMeta[t.id];
            delete state.customLyrics[t.id];
            delete state.lyricOffsets[t.id];
            if (state.stats.trackPlays) delete state.stats.trackPlays[t.id];
          } else {
            keptTracks.push(t);
          }
        }
        if (!removedTracks.length) return 0;

        const removedIds = removedTracks.map((t) => t.id);
        const removedSet = new Set(removedIds);
        state.tracks = keptTracks;
        state.queue = state.queue.filter((id) => !removedSet.has(id));
        state.shuffleBag = (state.shuffleBag || []).filter((id) => !removedSet.has(id));
        state.shuffleBagPlayed = (state.shuffleBagPlayed || []).filter((id) => !removedSet.has(id));
        state.shuffleBagSignature = state.queue.join(',');
        state.customTrackOrder = (state.customTrackOrder || []).filter((id) => !removedSet.has(id));
        state.playlists.forEach((pl) => {
          pl.trackIds = (pl.trackIds || []).filter((id) => !removedSet.has(id));
        });

        await dbDeleteMany('tracks', removedIds);
        for (const rid of removedIds) {
          const mKey = `motion_cover_track:${rid}`;
          dbDelete('kv', mKey).catch(() => {});
          if (typeof motionPosterState !== 'undefined' && motionPosterState.activeKey === mKey) {
            if (motionPosterState.activeObjectUrl) {
              try { URL.revokeObjectURL(motionPosterState.activeObjectUrl); } catch {}
              motionPosterState.activeObjectUrl = '';
            }
            motionPosterState.activeKey = '';
          }
        }
        await saveAppState();

        if (state.currentTrackId && removedSet.has(state.currentTrackId)) {
          const wasPlaying = state.isPlaying;
          if (state.queue.length) {
            await loadTrack(state.queue[0], wasPlaying);
          } else if (state.tracks.length) {
            await loadTrack(state.tracks[0].id, wasPlaying);
          } else {
            if (typeof invalidatePendingPlaybackLoads === 'function') invalidatePendingPlaybackLoads();
            audio.pause();
            audio.removeAttribute('src');
            if (hasNativeAudioBridge()) postNativeAudioMessage({ action: 'stop' });
            state.currentTrackId = null;
            state.isPlaying = false;
            $('mini-title').textContent = 'FENG MUSIC';
            $('mini-artist').textContent = '私人纯享无损音乐空间';
            $('mini-cover').src = DEFAULT_APP_COVER;
            $('np-title').textContent = '未在播放';
            $('np-artist').textContent = 'FENG MUSIC';
            $('np-cover-img-rounded').src = DEFAULT_APP_COVER;
            $('np-cover-img-vinyl').src = DEFAULT_APP_COVER;
            $('np-cover-img-disc').src = DEFAULT_APP_COVER;
            syncAmbientCoverGlow(DEFAULT_APP_COVER);
            updatePlayStateUI();
          }
        } else if (typeof syncNativeNextUp === 'function') {
          syncNativeNextUp();
        }

        if (!silent) {
          closeAllBottomSheets();
          renderLibrary();
          if (state.libTab === 'albums') renderAlbums();
          if (state.libTab === 'artists') renderArtists();
          if (state.activeView === 'playlists') renderPlaylists();
          if (state.activeView === 'stats') renderStats();
          showToast(removedIds.length === 1 ? '已从曲库删除该歌曲' : `已从曲库删除 ${removedIds.length} 首歌曲`);
        }
        return removedIds.length;
      }

      async function handleDeleteTrackById(trackId, silent = false) {
        return handleBatchDeleteTracks([trackId], silent);
      }

      function drawRoundedRectPath(ctx, x, y, w, h, r) {
        const radius = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.arcTo(x + w, y, x + w, y + h, radius);
        ctx.arcTo(x + w, y + h, x, y + h, radius);
        ctx.arcTo(x, y + h, x, y, radius);
        ctx.arcTo(x, y, x + w, y, radius);
        ctx.closePath();
      }

      function wrapCanvasText(ctx, text, maxWidth) {
        const chars = [...String(text || '')];
        const lines = [];
        let line = '';
        for (const ch of chars) {
          const test = line + ch;
          if (ctx.measureText(test).width > maxWidth && line) {
            lines.push(line);
            line = ch;
          } else {
            line = test;
          }
        }
        if (line) lines.push(line);
        return lines;
      }

      async function generateLyricPoster(theme = 'aurora') {
        state.posterTheme = theme;
        document.querySelectorAll('.poster-theme-btn').forEach((btn) => {
          const active = btn.dataset.posterTheme === theme;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/70', !active);
        });

        const raw = state.tracks.find((t) => t.id === state.currentTrackId);
        const track = raw
          ? getTrackDisplay(raw)
          : { title: 'FENG MUSIC', artist: '私人纯享音乐空间', cover: DEFAULT_APP_COVER };

        const canvas = document.createElement('canvas');
        canvas.width = 750;
        canvas.height = 1120;
        const ctx = canvas.getContext('2d');

        if (theme === 'light') {
          const g = ctx.createLinearGradient(0, 0, 750, 1120);
          g.addColorStop(0, '#f8fafc');
          g.addColorStop(1, '#e2e8f0');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 750, 1120);
        } else if (theme === 'dark') {
          ctx.fillStyle = '#090b10';
          ctx.fillRect(0, 0, 750, 1120);
        } else {
          const c1 = getComputedStyle(document.documentElement).getPropertyValue('--aurora-1').trim() || '#38bdf8';
          const c2 = getComputedStyle(document.documentElement).getPropertyValue('--aurora-2').trim() || '#818cf8';
          const g = ctx.createLinearGradient(0, 0, 750, 1120);
          g.addColorStop(0, '#0f172a');
          g.addColorStop(0.5, c2);
          g.addColorStop(1, c1);
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 750, 1120);
          ctx.fillStyle = 'rgba(9, 11, 16, 0.56)';
          ctx.fillRect(0, 0, 750, 1120);
        }

        await new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            ctx.save();
            drawRoundedRectPath(ctx, 75, 80, 600, 600, 44);
            ctx.clip();
            ctx.drawImage(img, 75, 80, 600, 600);
            ctx.restore();
            resolve();
          };
          img.onerror = () => resolve();
          img.src = track.cover;
        });

        const primaryColor = theme === 'light' ? '#0f172a' : '#ffffff';
        const secondaryColor = theme === 'light' ? 'rgba(15, 23, 42, 0.58)' : 'rgba(255, 255, 255, 0.62)';

        const activeIdx = state.activeLyricIdx >= 0 ? state.activeLyricIdx : 0;
        const quoteLine =
          state.parsedLyrics[activeIdx]?.text ||
          state.parsedLyrics[0]?.text ||
          '旋律响起的那一刻，所有心事都有了回音。';
        const subLine = state.parsedLyrics[activeIdx + 1]?.text || '';

        ctx.fillStyle = primaryColor;
        ctx.font = '700 36px "Noto Sans SC", Inter, sans-serif';
        const wrapped = wrapCanvasText(ctx, quoteLine, 600).slice(0, 3);
        let y = 755;
        for (const l of wrapped) {
          ctx.fillText(l, 75, y);
          y += 52;
        }

        if (subLine) {
          ctx.fillStyle = secondaryColor;
          ctx.font = '500 24px "Noto Sans SC", Inter, sans-serif';
          const subWrapped = wrapCanvasText(ctx, subLine, 600).slice(0, 1);
          if (subWrapped[0]) {
            ctx.fillText(subWrapped[0], 75, y + 6);
            y += 38;
          }
        }

        // #11 Print lyric diary note onto Share Poster when present
        const activeLyricObj = state.parsedLyrics[activeIdx] || state.parsedLyrics[0] || null;
        const posterNote = (typeof getTrackLyricNote === 'function' && state.currentTrackId && activeLyricObj)
          ? (getTrackLyricNote(state.currentTrackId, activeLyricObj) || (getAllNotesForTrack(state.currentTrackId)[0] || null))
          : null;
        if (posterNote && posterNote.text) {
          const boxY = Math.max(y + 10, 882);
          ctx.save();
          drawRoundedRectPath(ctx, 75, boxY, 600, 74, 18);
          ctx.fillStyle = theme === 'light' ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.09)';
          ctx.fill();
          ctx.restore();
          ctx.fillStyle = theme === 'light' ? 'rgba(14, 116, 144, 0.85)' : 'rgba(186, 230, 253, 0.88)';
          ctx.font = '600 17px "Noto Sans SC", sans-serif';
          ctx.fillText(`✎ 批注${posterNote.mood ? ' · ' + posterNote.mood : ''}`, 94, boxY + 26);
          ctx.fillStyle = primaryColor;
          ctx.font = '500 19px "Noto Sans SC", sans-serif';
          const nLine = wrapCanvasText(ctx, posterNote.text, 562)[0] || posterNote.text.slice(0, 28);
          ctx.fillText(nLine, 94, boxY + 56);
        }

        ctx.strokeStyle = theme === 'light' ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.16)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(75, 975);
        ctx.lineTo(675, 975);
        ctx.stroke();

        ctx.fillStyle = primaryColor;
        ctx.font = '700 26px "Noto Sans SC", Inter, sans-serif';
        ctx.fillText(track.title.slice(0, 22), 75, 1025);

        ctx.fillStyle = secondaryColor;
        ctx.font = '500 20px "Noto Sans SC", Inter, sans-serif';
        ctx.fillText(track.artist.slice(0, 28), 75, 1060);

        ctx.textAlign = 'right';
        ctx.fillStyle = secondaryColor;
        ctx.font = '700 18px Inter, sans-serif';
        ctx.fillText('FENG MUSIC', 675, 1055);
        ctx.textAlign = 'left';

        const dataUrl = canvas.toDataURL('image/png');
        $('poster-preview-img').src = dataUrl;
        $('btn-poster-download').href = dataUrl;
        openCenteredModal('modal-poster');
      }

      // =========================================================================
      // DAILY MUSICAL FORTUNE (今日音乐签 - 歌词签文 + 双向白噪音开关)
      // =========================================================================
      const FORTUNE_FALLBACK_QUOTES = [
        '“旋律响起的那一刻，所有未说出口的心事都有了回音。”',
        '“把耳机戴上，世界便自动调成了你喜欢的频道。”',
        '“有些歌不需要刻意单曲循环，它本身就住在记忆里。”',
        '“夜色与副歌同样温柔，适合慢下来听完一整首。”'
      ];

      const FORTUNE_COLORS = [
        { name: '晴空冰蓝', hex: '#38bdf8' },
        { name: '暮光紫罗兰', hex: '#a78bfa' },
        { name: '薄荷海盐', hex: '#2dd4bf' },
        { name: '琥珀晚霞', hex: '#fbbf24' },
        { name: '玫瑰星云', hex: '#fb7185' }
      ];

      let fortuneLyricReqSeq = 0;

      function extractTrackLyricQuote(track, tlyricRaw = '') {
        const rawLrc = (track?.lrc || '').trim();
        if (!rawLrc) return '';
        const parsed = parseLrcText(rawLrc, tlyricRaw || track?.tlyric || '');
        const isMetaLine = (s) =>
          !s ||
          s.length < 4 ||
          /^(作词|作曲|编曲|混音|制作|词|曲|编|演唱|原唱|发行|出品|企划|录音|母带|和声|吉他|贝斯|鼓|监制|统筹|版权|纯音乐|lrc|ti:|ar:|al:|by:|lyrics?\s*by|produced\s*by|written\s*by|composed\s*by)/i.test(s) ||
          /[:：]\s*$/.test(s) ||
          /^[\-\s—~～♪♫♬★☆·•\.]+$/.test(s);

        let candidates = [];
        if (parsed.length) {
          candidates = parsed
            .filter((item) => !isMetaLine((item.text || '').trim()))
            .map((item) => ({
              text: item.text.trim(),
              trans: (item.trans || '').trim()
            }));
        } else {
          candidates = rawLrc
            .split(/\r?\n/)
            .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
            .filter((l) => !isMetaLine(l))
            .map((text) => ({ text, trans: '' }));
        }
        if (!candidates.length) return '';
        // Prefer mid-song chorus lines rather than intro credits
        const startMin = candidates.length > 6 ? Math.min(2, Math.floor(candidates.length * 0.15)) : 0;
        const maxStart = Math.max(startMin, candidates.length - 2);
        const startIdx = startMin + Math.floor(Math.random() * (maxStart - startMin + 1));
        const pick1 = candidates[startIdx];
        const pick2 = candidates[startIdx + 1];
        if (pick1.trans && pick1.trans !== pick1.text) {
          return `“${pick1.text}\n${pick1.trans}”`;
        }
        const excerpt = pick2 ? `${pick1.text}\n${pick2.text}` : pick1.text;
        return `“${excerpt}”`;
      }

      function hydrateFortuneCloudLyric(rawTrack, dispTrack, fallbackText, reqSeq) {
        const quoteEl = $('fortune-lyric-quote');
        if (!quoteEl) return;
        const localQuote = dispTrack ? extractTrackLyricQuote(dispTrack) : '';
        if (localQuote) {
          quoteEl.textContent = localQuote;
          return;
        }
        quoteEl.textContent = fallbackText;
        if (!hasOnlineSources() || typeof OnlineBridge.fetchThirdPartyLyrics !== 'function') return;
        if (!rawTrack && !dispTrack) return;
        OnlineBridge.fetchThirdPartyLyrics(rawTrack, dispTrack).then((bundle) => {
          if (reqSeq !== fortuneLyricReqSeq) return;
          const modalEl = $('modal-fortune');
          if (!modalEl || modalEl.classList.contains('hidden')) return;
          if (!bundle || !bundle.lrc) return;
          if (rawTrack && !rawTrack.lrc) {
            rawTrack.lrc = bundle.lrc;
            if (bundle.tlyric && !rawTrack.tlyric) rawTrack.tlyric = bundle.tlyric;
          }
          const quote = extractTrackLyricQuote({ lrc: bundle.lrc, tlyric: bundle.tlyric }, bundle.tlyric);
          if (quote && quoteEl) {
            quoteEl.textContent = quote;
          }
        }).catch(() => {});
      }

      function openDailyFortuneModal(forceRandom = false, playlistId = null) {
        const myFortuneSeq = ++fortuneLyricReqSeq;
        const effectivePlId = forceRandom && playlistId === null ? state.fortuneScopePlaylistId : (playlistId || null);
        state.fortuneScopePlaylistId = effectivePlId;

        const fortuneKind =
          !effectivePlId && state.activeView === 'library' && state.libTab === 'albums'
            ? 'album'
            : !effectivePlId && state.activeView === 'library' && state.libTab === 'artists'
            ? 'artist'
            : 'song';
        state.fortuneKind = fortuneKind;

        const now = new Date();
        $('fortune-date-tag').textContent = `${now.getMonth() + 1}月${now.getDate()}日`;
        const badgeEl = $('fortune-kind-badge');
        const stageEl = $('fortune-cover-stage');
        const coverEl = $('fortune-cover');
        const sleeveFxEl = $('fortune-sleeve-fx');
        const discEl = $('fortune-album-disc');
        const discLabelEl = $('fortune-disc-label');
        const addPlBtn = $('btn-fortune-add-pl');
        const playBtn = $('btn-fortune-play');

        if (fortuneKind === 'album') {
          const albums = getSortedAlbums();
          if (!albums.length) {
            showToast('暂无专辑可抽取');
            return;
          }
          let picked = null;
          if (!forceRandom && state.fortuneAlbumName) {
            picked = albums.find((a) => a.name === state.fortuneAlbumName);
          }
          if (!picked) {
            const pool = albums.filter((a) => a.name !== state.fortuneAlbumName);
            const src = pool.length ? pool : albums;
            picked = src[Math.floor(Math.random() * src.length)];
            state.fortuneAlbumName = picked.name;
          }
          state.fortuneTrackId = picked.tracks[0]?.id || null;
          if (badgeEl) {
            badgeEl.textContent = '今日专辑签';
            badgeEl.className = 'px-2.5 py-1 rounded-full bg-amber-400/20 border border-amber-300/35 text-[11px] font-semibold text-amber-200';
          }
          if (stageEl) stageEl.classList.add('is-album-fortune');
          if (discEl) discEl.classList.remove('hidden');
          if (discLabelEl) discLabelEl.src = picked.cover || DEFAULT_APP_COVER;
          if (sleeveFxEl) sleeveFxEl.classList.remove('hidden');
          if (coverEl) {
            coverEl.src = picked.cover || DEFAULT_APP_COVER;
            coverEl.className = 'w-[116px] h-[116px] rounded-[14px] object-cover shadow-2xl border border-white/20 transition-all duration-300';
          }
          $('fortune-title').textContent = picked.name;
          $('fortune-artist').textContent = `${picked.artist} · 共 ${picked.tracks.length} 首歌曲`;
          const sampleRaw = picked.tracks[0] || null;
          const sampleDisp = sampleRaw ? getTrackDisplay(sampleRaw) : null;
          hydrateFortuneCloudLyric(sampleRaw, sampleDisp, `「${picked.name}」是一张值得从第一轨听到最后一轨的完整专辑。`, myFortuneSeq);
          if (addPlBtn) addPlBtn.classList.add('hidden');
          if (playBtn) playBtn.textContent = '打开专辑';
        } else if (fortuneKind === 'artist') {
          const artists = getSortedArtists();
          if (!artists.length) {
            showToast('暂无歌手可抽取');
            return;
          }
          let picked = null;
          if (!forceRandom && state.fortuneArtistName) {
            picked = artists.find((a) => a.name === state.fortuneArtistName);
          }
          if (!picked) {
            const pool = artists.filter((a) => a.name !== state.fortuneArtistName);
            const src = pool.length ? pool : artists;
            picked = src[Math.floor(Math.random() * src.length)];
            state.fortuneArtistName = picked.name;
          }
          const albumSet = new Set(picked.tracks.map((tr) => getTrackDisplay(tr).album));
          state.fortuneTrackId = picked.tracks[0]?.id || null;
          if (badgeEl) {
            badgeEl.textContent = '今日歌手签';
            badgeEl.className = 'px-2.5 py-1 rounded-full bg-sky-400/20 border border-sky-300/35 text-[11px] font-semibold text-sky-200';
          }
          if (stageEl) stageEl.classList.remove('is-album-fortune');
          if (discEl) discEl.classList.add('hidden');
          if (sleeveFxEl) sleeveFxEl.classList.add('hidden');
          if (coverEl) {
            coverEl.src = picked.cover || DEFAULT_APP_COVER;
            coverEl.className = 'w-32 h-32 rounded-full object-cover shadow-2xl border-2 border-sky-300/40 transition-all duration-300';
          }
          $('fortune-title').textContent = picked.name;
          $('fortune-artist').textContent = `${albumSet.size} 张专辑 · ${picked.tracks.length} 首歌曲`;
          const sampleRaw = picked.tracks[0] || null;
          const sampleDisp = sampleRaw ? getTrackDisplay(sampleRaw) : null;
          hydrateFortuneCloudLyric(sampleRaw, sampleDisp, `今天把耳朵交给 ${picked.name}，重温 TA 曲库里的每一段旋律。`, myFortuneSeq);
          if (addPlBtn) addPlBtn.classList.add('hidden');
          if (playBtn) playBtn.textContent = '进入歌手页';
        } else {
          let scopedTracks = getActiveLibraryTracks();
          if (effectivePlId) {
            const pl = findPlaylistById(effectivePlId);
            const plIds = new Set(pl?.trackIds || []);
            scopedTracks = state.tracks.filter((t) => plIds.has(t.id));
            if (!scopedTracks.length) {
              showToast('歌单是空的');
              return;
            }
          } else if (!scopedTracks.length) {
            showToast('曲库为空，请先导入音乐');
            return;
          }
          let pickTrack = null;
          if (!forceRandom && state.fortuneTrackId) {
            pickTrack = scopedTracks.find((t) => t.id === state.fortuneTrackId);
          }
          if (!pickTrack) {
            const candidates = scopedTracks.filter((t) => t.id !== state.fortuneTrackId);
            const pool = candidates.length ? candidates : scopedTracks;
            pickTrack = pool[Math.floor(Math.random() * pool.length)];
            state.fortuneTrackId = pickTrack.id;
          }

          const t = getTrackDisplay(pickTrack);
          if (badgeEl) {
            badgeEl.textContent = '今日音乐签';
            badgeEl.className = 'px-2.5 py-1 rounded-full bg-amber-400/20 border border-amber-300/30 text-[11px] font-semibold text-amber-200';
          }
          if (stageEl) stageEl.classList.remove('is-album-fortune');
          if (discEl) discEl.classList.add('hidden');
          if (sleeveFxEl) sleeveFxEl.classList.add('hidden');
          if (coverEl) {
            coverEl.src = t.cover;
            coverEl.className = 'w-32 h-32 rounded-3xl object-cover shadow-2xl border border-white/20 transition-all duration-300';
          }
          $('fortune-title').textContent = t.title;
          $('fortune-artist').textContent = `${t.artist} · ${t.album}`;

          const fallbackQuote = FORTUNE_FALLBACK_QUOTES[Math.floor(Math.random() * FORTUNE_FALLBACK_QUOTES.length)];
          hydrateFortuneCloudLyric(pickTrack, t, fallbackQuote, myFortuneSeq);
          if (typeof hydrateFortuneMotionPoster === 'function') hydrateFortuneMotionPoster(pickTrack, t, myFortuneSeq);
          if (addPlBtn) addPlBtn.classList.remove('hidden');
          if (playBtn) playBtn.textContent = '立即聆听';
        }

        const color = FORTUNE_COLORS[Math.floor(Math.random() * FORTUNE_COLORS.length)];
        $('fortune-color-dot').style.backgroundColor = color.hex;
        $('fortune-color-name').textContent = color.name;

        const fortuneModalEl = $('modal-fortune');
        const alreadyOpen = fortuneModalEl && !fortuneModalEl.classList.contains('hidden');
        if (!alreadyOpen) {
          openCenteredModal('modal-fortune');
        }

        if (forceRandom) {
          const card = $('fortune-card-inner');
          if (card) {
            state.fortuneFlipAngle = (state.fortuneFlipAngle || 0) + 360;
            card.style.transform = `rotateY(${state.fortuneFlipAngle}deg)`;
          }
        }
      }

      // Daily Fortune × Live Motion Cover Preview
      let fortuneMotionObjectUrl = '';

      function stopFortuneMotionPreview() {
        const vid = $('fortune-motion-video');
        if (vid) {
          try { vid.pause(); } catch {}
          vid.removeAttribute('src');
          try { vid.load(); } catch {}
          vid.classList.add('hidden');
        }
        $('fortune-motion-scrim')?.classList.add('hidden');
        $('fortune-motion-badge')?.classList.add('hidden');
        if (fortuneMotionObjectUrl) {
          try { URL.revokeObjectURL(fortuneMotionObjectUrl); } catch {}
          fortuneMotionObjectUrl = '';
        }
      }

      async function hydrateFortuneMotionPoster(rawTrack, dispTrack, reqSeq) {
        stopFortuneMotionPreview();
        if (!rawTrack) return;
        const vid = $('fortune-motion-video');
        if (!vid) return;
        const applyUrl = (url, isObjUrl = false) => {
          if (reqSeq !== fortuneLyricReqSeq || !url) {
            if (isObjUrl && url) { try { URL.revokeObjectURL(url); } catch {} }
            return;
          }
          if (isObjUrl) fortuneMotionObjectUrl = url;
          vid.src = url;
          vid.classList.remove('hidden');
          $('fortune-motion-scrim')?.classList.remove('hidden');
          $('fortune-motion-badge')?.classList.remove('hidden');
          vid.play().catch(() => {});
        };

        try {
          // 1. Reuse active motion poster if same track
          if (typeof motionPosterState !== 'undefined' && motionPosterState.activeTrackId === rawTrack.id) {
            const reuseUrl = motionPosterState.activeVideoUrl || motionPosterState.activeSquareUrl || '';
            if (reuseUrl && !reuseUrl.startsWith('blob:')) {
              applyUrl(reuseUrl, false);
              return;
            }
          }
          // 2. Check locally bound motion cover in IndexedDB
          if (typeof getMotionCoverKeysForTrack === 'function') {
            const keys = getMotionCoverKeysForTrack(rawTrack, dispTrack);
            for (const item of keys) {
              const rec = await dbGet('kv', item.key).catch(() => null);
              if (rec && rec.value && rec.value.blob && rec.value.mime && rec.value.mime.startsWith('video/')) {
                const objU = URL.createObjectURL(rec.value.blob);
                applyUrl(objU, true);
                return;
              }
            }
          }
          // 3. Auto lookup Apple Music motion cover (when enabled)
          if (state.diy?.autoAppleMotion !== false && typeof lookupAppleMotionCover === 'function') {
            const hit = await lookupAppleMotionCover(rawTrack, dispTrack).catch(() => null);
            const url = hit?.tallUrl || hit?.squareUrl || '';
            if (url) applyUrl(url, false);
          }
        } catch {}
      }

      // =========================================================================
      // ADD MUSIC SHEET & IMPORT / RE-SCAN EMBEDDED METADATA
      // =========================================================================
      function detectAddMusicPlatform() {
        if (hasAndroidFolderBridge()) return 'android';
        if (hasIosFolderBridge() || hasNativeDockBridge()) return 'ios';
        const ua = navigator.userAgent || '';
        if (/Android/i.test(ua)) return 'android';
        if (/iP(hone|ad|od)/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
        return 'ios';
      }

      function openAddMusicSheet(forcePlatform = null) {
        const target = forcePlatform || detectAddMusicPlatform();
        openBottomSheet(target === 'android' ? 'sheet-add-music-android' : 'sheet-add-music-ios');
      }

      async function triggerFolderImportAction() {
        closeAllBottomSheets();
        if (hasNativeFolderPicker()) {
          try {
            postFolderMessage({ action: 'pickFolder' });
          } catch {}
          return;
        }
        if (typeof window.showDirectoryPicker === 'function') {
          try {
            const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
            const entries = [];
            const walkWebDir = async (dh, depth = 0) => {
              if (depth > 4) return;
              for await (const [, handle] of dh.entries()) {
                if (handle.kind === 'directory') {
                  await walkWebDir(handle, depth + 1);
                } else if (handle.kind === 'file') {
                  const file = await handle.getFile();
                  entries.push({ file, fileHandle: handle });
                }
              }
            };
            await walkWebDir(dirHandle, 0);
            if (entries.length) await handleFileImport(entries);
            else showToast('所选文件夹内未发现音频文件');
          } catch (err) {
            if (!err || err.name !== 'AbortError') showToast('无法读取所选文件夹');
          }
          return;
        }
        $('file-import-input').click();
      }

      async function triggerMusicImport() {
        if (hasNativeFolderPicker()) {
          try {
            postFolderMessage({ action: 'pickAudioFiles' });
          } catch {}
          return;
        }
        if (typeof window.showOpenFilePicker === 'function') {
          try {
            const handles = await window.showOpenFilePicker({
              multiple: true,
              types: [
                {
                  description: '音频与 LRC 歌词',
                  accept: {
                    'audio/*': ['.mp3', '.flac', '.m4a', '.wav', '.ogg', '.aac'],
                    'text/plain': ['.lrc']
                  }
                }
              ]
            });
            if (!handles || !handles.length) return;
            const entries = [];
            for (const handle of handles) {
              try {
                const file = await handle.getFile();
                entries.push({ file, fileHandle: handle });
              } catch {}
            }
            if (entries.length) await handleFileImport(entries);
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }
        $('file-import-input').click();
      }

      // File inputs have no durable handle. Keep a bounded-memory content ID so a
      // later import can be verified without reading (or retaining) the old audio.
      const localFileDigests = new WeakMap();
      async function localFileDigest(file) {
        if (localFileDigests.has(file)) return localFileDigests.get(file);
        if (!globalThis.crypto?.subtle) return '';
        const chunk = 2 * 1024 * 1024;
        try {
          const parts = new Uint8Array(Math.ceil(file.size / chunk) * 32);
          for (let pos = 0; pos < file.size; pos += chunk) {
            const end = Math.min(pos + chunk, file.size);
            const bytes = await file.slice(pos, end).arrayBuffer();
            if (bytes.byteLength !== end - pos) return '';
            const hash = await crypto.subtle.digest('SHA-256', bytes);
            parts.set(new Uint8Array(hash), (pos / chunk) * 32);
          }
          const root = await crypto.subtle.digest('SHA-256', parts);
          const id = 'sha256-2m:' + Array.from(new Uint8Array(root), b => b.toString(16).padStart(2, '0')).join('');
          localFileDigests.set(file, id);
          return id;
        } catch { return ''; }
      }

      const _pendingBgDigestQueue = [];
      let _bgDigestRunning = false;
      function scheduleBackgroundContentDigest(trackRecord, file) {
        if (!trackRecord || !file || trackRecord.contentDigest || !globalThis.crypto?.subtle) return;
        _pendingBgDigestQueue.push({ trackRecord, file });
        if (_bgDigestRunning) return;
        _bgDigestRunning = true;
        const drain = async () => {
          try {
            while (_pendingBgDigestQueue.length) {
              const job = _pendingBgDigestQueue.shift();
              if (!job || !job.trackRecord || job.trackRecord.contentDigest) continue;
              if (!state.tracks.some((t) => t.id === job.trackRecord.id)) continue;
              const digest = await localFileDigest(job.file);
              if (digest && state.tracks.some((t) => t.id === job.trackRecord.id) && !job.trackRecord.contentDigest) {
                job.trackRecord.contentDigest = digest;
                job.trackRecord.contentDigestPending = false;
                await dbPut('tracks', toStorableTrackRecord(job.trackRecord));
              }
              await new Promise((r) => setTimeout(r, 40));
            }
          } finally {
            _bgDigestRunning = false;
          }
        };
        setTimeout(drain, 120);
      }

      // A browser may expose two unrelated files with exactly the same name, size
      // and relative path. Compare bytes only for candidates, in bounded chunks.
      async function matchesLocalFile(track, file, probe, handle, manual = false) {
        if (track.isNativeDoc || track.isRemote || (track.fileSize !== file.size && !(manual && !track.fileSize))) return false;
        if (track.importProbe && probe && track.importProbe !== probe) return false;
        let previous = sessionFileMap.get(track.id) || track.blob;
        if (previous === file) return true;
        if (handle && track.fileHandle && file.lastModified === track.lastModified) {
          try { if (await handle.isSameEntry(track.fileHandle)) return true; } catch {}
        }
        if (track.contentDigest) {
          if (track.contentDigest.startsWith('full:') && probe && file.size <= 256 * 1024) {
            return track.contentDigest === 'full:' + probe;
          }
          const digest = await localFileDigest(file);
          if (digest) return digest === track.contentDigest;
        }
        if (!previous && track.fileHandle) {
          try { previous = await track.fileHandle.getFile(); } catch {}
        }
        if (!previous || typeof previous.slice !== 'function') {
          const isPendingDigest = Boolean(track.contentDigestPending);
          // Pending background digest interrupted by reload: NEVER weak-match during import/batch relink.
          // Only allow rescue if the user explicitly clicked this exact broken track to relink it.
          if (isPendingDigest) {
            return Boolean(
              manual === 'explicit' &&
              !track.contentDigest &&
              (!track.importProbe || (probe && probe === track.importProbe))
            );
          }
          // Only an explicit, unambiguous manual relink may use a legacy partial probe.
          if (manual && !track.contentDigest && (!track.importProbe || (probe && probe === track.importProbe))) return true;
          if (file.size <= 256 * 1024 && probe && probe === track.importProbe) return true;
          // Legacy pre-contentDigest or revoked-handle track: require exact size + mtime + header SHA-256 probe.
          return Boolean(
            !track.contentDigest &&
            probe && track.importProbe && probe === track.importProbe &&
            file.lastModified && track.lastModified && file.lastModified === track.lastModified
          );
        }
        if (previous.size !== file.size) return false;
        try {
          const compareSlice = async (start, end) => {
            const [a, b] = await Promise.all([previous, file].map(f => f.slice(start, end).arrayBuffer()));
            const x = new Uint8Array(a), y = new Uint8Array(b);
            if (x.length !== end - start || y.length !== end - start) return false;
            for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
            return true;
          };
          // Samples reject mismatches quickly, but only checking every gap can prove equality.
          const sample = 256 * 1024;
          const last = file.size - sample;
          const offsets = file.size > 4 * 1024 * 1024
            ? [0, Math.floor(last / 3), Math.floor(2 * last / 3), last] : [];
          for (const start of offsets) {
            if (!(await compareSlice(start, start + sample))) return false;
          }
          const chunk = 1024 * 1024;
          let pos = 0;
          for (const end of [...offsets, file.size]) {
            for (; pos < end; pos += chunk) {
              if (!(await compareSlice(pos, Math.min(pos + chunk, end)))) return false;
            }
            pos = end + sample;
          }
          return true;
        } catch { return false; }
      }

      async function handleFileImport(fileListOrEntries) {
        const rawItems = [...(fileListOrEntries || [])];
        if (!rawItems.length) return;

        const entries = rawItems.map((item) =>
          item && item.file ? item : { file: item, fileHandle: null }
        );

        const audioEntries = [];
        const lrcByDirBase = new Map();
        const lrcMap = new Map();
        const lrcBaseCount = new Map();

        let skippedOggOnIos = 0;
        const isIosEnv = hasNativeAudioBridge() || /iP(hone|ad|od)/i.test(navigator.userAgent || '');
        for (const entry of entries) {
          const f = entry.file;
          if (!f) continue;
          const lower = f.name.toLowerCase();
          if (lower.endsWith('.lrc')) {
            const base = f.name.replace(/\.lrc$/i, '').trim().toLowerCase();
            const relP = String(f.webkitRelativePath || '').replace(/\\/g, '/');
            const slashIdx = relP.lastIndexOf('/');
            const dirPrefix = slashIdx >= 0 ? relP.slice(0, slashIdx).toLowerCase() : '';
            try {
              const buf = await f.arrayBuffer();
              const text = decodeTagBytes(new Uint8Array(buf), 0);
              lrcByDirBase.set(`${dirPrefix}/${base}`, text);
              lrcBaseCount.set(base, (lrcBaseCount.get(base) || 0) + 1);
              if (!lrcMap.has(base)) lrcMap.set(base, text);
            } catch {}
          } else if (isIosEnv && lower.endsWith('.ogg')) {
            skippedOggOnIos++;
          } else if (f.type.startsWith('audio/') || /\.(mp3|flac|m4a|wav|ogg|aac)$/i.test(lower)) {
            audioEntries.push(entry);
          }
        }
        if (skippedOggOnIos > 0) {
          showToast(`已跳过 ${skippedOggOnIos} 个 .ogg 文件（iOS 原生解码不支持 OGG，建议转为 FLAC/M4A/MP3）`);
        }

        let matchedExistingLrcCount = 0;
        for (const [baseName, lrcText] of lrcMap.entries()) {
          if (lrcBaseCount.get(baseName) > 1) continue;
          const existing = state.tracks.find(
            (t) => t.title.toLowerCase() === baseName || (t.fileName && t.fileName.replace(/\.[^/.]+$/, '').toLowerCase() === baseName)
          );
          if (existing) {
            existing.lrc = lrcText;
            if (!existing.isRemote && !isCloudSourceTrack(existing)) await dbPut('tracks', toStorableTrackRecord(existing));
            matchedExistingLrcCount++;
          }
        }

        if (!audioEntries.length) {
          if (matchedExistingLrcCount > 0) {
            if (state.currentTrackId) {
              const cur = getTrackDisplay(state.tracks.find((t) => t.id === state.currentTrackId));
              state.parsedLyrics = parseLrcText(cur.lrc, cur.tlyric, cur.romalrc, cur.ylrc);
              renderLyricsList();
            }
            showToast(`已为 ${matchedExistingLrcCount} 首歌曲匹配外挂 LRC 歌词`);
          } else {
            showToast('请选择音频文件（MP3 / FLAC / M4A）或同名 .lrc 歌词');
          }
          return;
        }

        showToast(`正在原位解析 ${audioEntries.length} 首歌曲的封面与歌词...`);
        let importedCount = 0;
        let skippedDupCount = 0;
        const trackIdx = createTrackLookupIndex(state.tracks);
        const relinkCandidates = [];

        for (const entry of audioEntries) {
          const file = entry.file;
          try {
            const relKey = String(file.webkitRelativePath || '').replace(/\\/g, '/').trim();
            const fileSize = Number(file.size || 0);
            const lastModified = Number(file.lastModified || 0);
            const meta = await readMetadataFromFile(file);
            const candidates = trackIdx.byBaseFileName.get(file.name.toLowerCase()) || [];
            let existing = null;
            for (const candidate of candidates) {
              if (candidate.relKey && relKey && candidate.relKey !== relKey) continue;
              if (await matchesLocalFile(candidate, file, meta.importProbe, entry.fileHandle)) {
                existing = candidate;
                break;
              }
            }
            if (existing) {
              sessionFileMap.set(existing.id, file);
              const needsDigest = !existing.contentDigest || existing.contentDigest.startsWith('full:');
              const willQueueBg = needsDigest && fileSize > 8 * 1024 * 1024 && Boolean(globalThis.crypto?.subtle);
              if (entry.fileHandle || existing.lastModified !== lastModified || (needsDigest && fileSize <= 8 * 1024 * 1024) || (willQueueBg && !existing.contentDigestPending)) {
                if (needsDigest && fileSize <= 8 * 1024 * 1024) {
                  existing.contentDigest = await localFileDigest(file);
                  existing.contentDigestPending = false;
                } else if (willQueueBg) {
                  if (existing.contentDigest && existing.contentDigest.startsWith('full:')) existing.contentDigest = '';
                  existing.contentDigestPending = true;
                }
                if (entry.fileHandle) existing.fileHandle = entry.fileHandle;
                existing.lastModified = lastModified;
                await dbPut('tracks', toStorableTrackRecord(existing));
              }
              if (willQueueBg) {
                scheduleBackgroundContentDigest(existing, file);
              }
              relinkCandidates.push(existing);
              skippedDupCount++;
              continue;
            }
            const baseName = file.name.replace(/\.[^/.]+$/, '').trim().toLowerCase();
            const slashIdx = relKey.lastIndexOf('/');
            const dirPrefix = slashIdx >= 0 ? relKey.slice(0, slashIdx).toLowerCase() : '';
            const externalLrc =
              lrcByDirBase.get(`${dirPrefix}/${baseName}`) ||
              (lrcBaseCount.get(baseName) === 1 ? (lrcMap.get(baseName) || '') : '');
            const id = `trk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

            const inlineDigest = fileSize <= 8 * 1024 * 1024 ? await localFileDigest(file) : '';
            const willHashBg = !inlineDigest && fileSize > 8 * 1024 * 1024 && Boolean(globalThis.crypto?.subtle);
            const trackRecord = {
              id,
              relKey: relKey || '',
              fileName: file.name,
              fileSize,
              lastModified,
              fileHandle: entry.fileHandle || null,
              importProbe: meta.importProbe || '',
              contentDigest: inlineDigest,
              contentDigestPending: willHashBg,
              title: meta.title,
              artist: meta.artist,
              album: meta.album,
              year: meta.year || '',
              cover: meta.cover || DEFAULT_APP_COVER,
              hasEmbeddedCover: Boolean(meta.cover),
              lrc: externalLrc || meta.lrc || '',
              audioSpec: meta.audioSpec || null,
              duration: 0,
              addedAt: Date.now()
            };

            sessionFileMap.set(id, file);
            state.tracks.unshift(trackRecord);
            trackIdx.add(trackRecord);
            relinkCandidates.push(trackRecord);
            await dbPut('tracks', toStorableTrackRecord(trackRecord));
            if (willHashBg) {
              scheduleBackgroundContentDigest(trackRecord, file);
            }
            importedCount++;
            await new Promise((r) => setTimeout(r, 15));
          } catch {}
        }

        const relinkedCount = await reconcilePendingBackupManifest(relinkCandidates);
        refreshLibraryQueueIfAppropriate();
        renderLibrary();
        if (!state.currentTrackId && state.queue.length) {
          await loadTrack(state.queue[0], false);
        } else if (!state.currentTrackId && state.tracks.length) {
          await loadTrack(state.tracks[0].id, false);
        } else if (state.currentTrackId) {
          const cur = getTrackDisplay(state.tracks.find((t) => t.id === state.currentTrackId));
          if (cur) {
            state.parsedLyrics = parseLrcText(cur.lrc, cur.tlyric, cur.romalrc, cur.ylrc);
            renderLyricsList();
          }
        }
        const relinkSuffix = relinkedCount > 0 ? `，已恢复关联 ${relinkedCount} 首备份曲目` : '';
        showToast(skippedDupCount > 0 ? `导入 ${importedCount} 首，已跳过 ${skippedDupCount} 首重复歌曲${relinkSuffix}` : `原位导入成功（${importedCount} 首，零音频体积占用${relinkSuffix}）`);
      }

      async function relinkLocalFiles(fileList) {
        const files = [...(fileList || [])];
        const pendingId = state.pendingRelinkTrackId;
        state.pendingRelinkTrackId = null;
        if (!files.length) return;
        // One selection can repair only one binding. Match the stored probe
        // before considering a manual fallback for an older, unambiguous entry.
        const byName = new Map();
        for (const trk of state.tracks) {
          if (trk.isRemote || isCloudSourceTrack(trk) || trk.isNativeDoc) continue;
          const nameKey = String(trk.fileName || '').toLowerCase();
          if (!nameKey) continue;
          if (!byName.has(nameKey)) byName.set(nameKey, []);
          byName.get(nameKey).push(trk);
        }
        const isSingleFilePick = files.length === 1;
        const selectedNameSizeCounts = new Map();
        for (const file of files) {
          const nsKey = `${String(file.name || '').toLowerCase()}\0${file.size}`;
          selectedNameSizeCounts.set(nsKey, (selectedNameSizeCounts.get(nsKey) || 0) + 1);
        }
        let matchedCount = 0;
        for (const file of files) {
          const nameKey = String(file.name || '').toLowerCase();
          const candidates = (byName.get(nameKey) || []).filter(t => !t.fileSize || t.fileSize === file.size);
          if (!candidates.length) continue;
          let probe = '';
          try { probe = (await readMetadataFromFile(file)).importProbe; } catch { continue; }
          const sameNameSizeCount = selectedNameSizeCounts.get(`${nameKey}\0${file.size}`) || 1;
          const explicitTarget = (isSingleFilePick && pendingId)
            ? candidates.find(t => t.id === pendingId)
            : null;
          let matches = [];
          for (const candidate of candidates) {
            const hasStrongIdentity = Boolean(candidate.contentDigest || sessionFileMap.get(candidate.id) || candidate.fileHandle);
            if (!hasStrongIdentity && sameNameSizeCount > 1) continue;
            if (explicitTarget && candidate !== explicitTarget && !hasStrongIdentity) continue;
            if (await matchesLocalFile(candidate, file, probe, null, false)) matches.push(candidate);
          }
          if (!matches.length && isSingleFilePick) {
            if (explicitTarget) {
              if (await matchesLocalFile(explicitTarget, file, probe, null, 'explicit')) {
                matches = [explicitTarget];
              }
            } else if (candidates.length === 1) {
              if (await matchesLocalFile(candidates[0], file, probe, null, true)) {
                matches = [candidates[0]];
              }
            }
          }
          if (matches.length > 1) matches = matches.filter(t => t.lastModified === file.lastModified);
          if (matches.length !== 1) continue;
          const trk = matches[0];
          sessionFileMap.set(trk.id, file);
          byName.set(nameKey, byName.get(nameKey).filter(t => t !== trk));
          trk.fileSize = file.size;
          trk.lastModified = file.lastModified;
          trk.importProbe = probe;
          if (file.size <= 8 * 1024 * 1024) {
            trk.contentDigest = await localFileDigest(file) || trk.contentDigest || '';
            trk.contentDigestPending = false;
          } else {
            const hasCanonical = Boolean(trk.contentDigest && !trk.contentDigest.startsWith('full:'));
            trk.contentDigest = hasCanonical ? trk.contentDigest : '';
            trk.contentDigestPending = !hasCanonical && Boolean(globalThis.crypto?.subtle);
          }
          await dbPut('tracks', toStorableTrackRecord(trk));
          if (trk.contentDigestPending) {
            scheduleBackgroundContentDigest(trk, file);
          }
          matchedCount++;
        }
        renderLibrary();
        if (matchedCount > 0) {
          showToast(`已关联 ${matchedCount} 个原音频文件`);
          if (pendingId && sessionFileMap.has(pendingId)) {
            await loadTrack(pendingId, true);
          }
        } else {
          showToast('未找到唯一匹配的原音频文件');
        }
      }

      async function rescanTracksMetadata(targetTrackId = null) {
        const targets = targetTrackId
          ? state.tracks.filter((t) => t.id === targetTrackId)
          : state.tracks.filter((t) => !t.isRemote && !isCloudSourceTrack(t));

        if (!targets.length) {
          showToast('当前没有可重新解析的本地音频文件');
          return;
        }

        showToast(`正在重新识别 ${targets.length} 首歌曲的内嵌封面与歌词...`);
        let updatedCount = 0;

        for (const trk of targets) {
          try {
            let meta = null;
            if (trk.isNativeDoc && (trk.nativeUri || trk.nativePath)) {
              const url = await resolveNativeDocUrl(trk.nativePath || '', trk.nativeUri || '');
              if (url) {
                const resp = await fetch(url, { headers: { Range: 'bytes=0-2097151' } });
                if (resp.ok || resp.status === 206) {
                  const buf = await resp.arrayBuffer();
                  const sliceBuf = buf.byteLength > 3 * 1024 * 1024 ? buf.slice(0, 3 * 1024 * 1024) : buf;
                  meta = await extractEmbeddedMetadata(sliceBuf, trk.fileName || trk.title || '');
                }
              }
            } else {
              const file = await resolveTrackFile(trk, true);
              if (file) {
                meta = await readMetadataFromFile(file);
              }
            }
            if (!meta) continue;
            if (meta.cover) {
              trk.cover = meta.cover;
              trk.hasEmbeddedCover = true;
            }
            if (meta.lrc) trk.lrc = meta.lrc;
            const baseFallback = (trk.fileName || '').replace(/\.[^/.]+$/, '').trim();
            if (meta.title && (!trk.title || trk.title === '未知曲目' || trk.title === baseFallback)) trk.title = meta.title;
            if (meta.artist && (!trk.artist || trk.artist === '未知歌手')) trk.artist = meta.artist;
            if (meta.album && (!trk.album || trk.album === '未知专辑')) trk.album = meta.album;
            if (meta.year) trk.year = meta.year;

            await dbPut('tracks', toStorableTrackRecord(trk));
            updatedCount++;
            await new Promise((r) => setTimeout(r, 10));
          } catch {}
        }

        renderLibrary();
        if (state.currentTrackId) {
          const cur = getTrackDisplay(state.tracks.find((t) => t.id === state.currentTrackId));
          if (cur) {
            $('mini-cover').src = cur.cover;
            $('np-cover-img-rounded').src = cur.cover;
            $('np-cover-img-vinyl').src = cur.cover;
            $('np-cover-img-disc').src = cur.cover;
            syncAmbientCoverGlow(cur.cover);
            updateAuroraColorsFromCover(cur.cover);
            state.parsedLyrics = parseLrcText(cur.lrc, cur.tlyric, cur.romalrc, cur.ylrc);
            renderLyricsList();
          }
        }
        showToast(`重新识别完成（已更新 ${updatedCount} 首）`);
      }

      // =========================================================================
      // SLEEP TIMER
      // =========================================================================
      function syncSleepSliderVisual(mins) {
        const clamped = Math.max(0, Math.min(120, Number(mins) || 0));
        const pct = (clamped / 120) * 100;
        const sl = $('sleep-timer-slider');
        if (sl) sl.value = String(clamped);
        const fill = $('sleep-slider-fill');
        const thumb = $('sleep-slider-thumb');
        if (fill) fill.style.width = `${pct}%`;
        if (thumb) thumb.style.left = `${pct}%`;
      }

      function syncRateSliderUI(rate) {
        const clamped = Math.max(0, Math.min(2, Math.round((Number(rate) || 0) * 20) / 20));
        const pct = (clamped / 2) * 100;
        const sl = $('playback-rate-slider');
        if (sl) sl.value = String(clamped);
        const fill = $('rate-slider-fill');
        const thumb = $('rate-slider-thumb');
        if (fill) fill.style.width = `${pct}%`;
        if (thumb) thumb.style.left = `${pct}%`;
        const status = $('playback-rate-status');
        if (status) status.textContent = clamped <= 0.001 ? '0.00x (暂停)' : `${clamped.toFixed(2)}x`;
      }

      function syncLyricOffsetSliderUI(offsetSec) {
        const clamped = Math.max(-10, Math.min(10, Math.round((Number(offsetSec) || 0) * 10) / 10));
        const pct = ((clamped + 10) / 20) * 100;
        const sl = $('lyric-offset-slider');
        if (sl) sl.value = String(clamped);
        const fill = $('lyric-offset-fill');
        const thumb = $('lyric-offset-thumb');
        if (fill) {
          if (clamped >= 0) {
            fill.style.left = '50%';
            fill.style.width = `${(clamped / 10) * 50}%`;
          } else {
            const w = (-clamped / 10) * 50;
            fill.style.left = `${50 - w}%`;
            fill.style.width = `${w}%`;
          }
        }
        if (thumb) thumb.style.left = `${pct}%`;
        const badge = $('lyric-offset-badge');
        if (badge) badge.textContent = `${clamped > 0 ? '+' : ''}${clamped.toFixed(1)}s`;
      }

      function setSleepTimer(val, silent = false) {
        clearInterval(state.sleepIntervalId);
        state.sleepTimerEnd = null;
        state.sleepStopAfterTrack = false;

        document.querySelectorAll('.sleep-opt-btn').forEach((btn) => {
          const active = btn.dataset.sleep === String(val);
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/75', !active);
        });

        const badge = $('np-sleep-badge');
        if (val === '0' || val === 0) {
          syncSleepSliderVisual(0);
          $('sleep-timer-status').textContent = '未开启';
          badge.classList.add('hidden');
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          if (!silent) showToast('定时关闭已取消');
          return;
        }

        if (val === 'track') {
          syncSleepSliderVisual(0);
          state.sleepStopAfterTrack = true;
          $('sleep-timer-status').textContent = '播完当前歌曲后停止';
          badge.textContent = '1首';
          badge.classList.remove('hidden');
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          if (!silent) showToast('将在播完当前歌曲后暂停');
          return;
        }

        const mins = Math.max(1, Math.min(120, parseInt(val, 10) || 1));
        syncSleepSliderVisual(mins);
        state.sleepTimerEnd = Date.now() + mins * 60 * 1000;
        badge.classList.remove('hidden');

        audioFxRuntime.sleepFadeFactor = 1;
        applyMasterGain(0.1);
        const updateCountdown = () => {
          const remain = Math.max(0, state.sleepTimerEnd - Date.now());
          if (remain <= 20000 && remain > 0 && !hasNativeAudioBridge()) {
            audioFxRuntime.sleepFadeFactor = Math.max(0, remain / 20000);
            applyMasterGain(0.95);
          }
          if (remain <= 0) {
            clearInterval(state.sleepIntervalId);
            state.sleepTimerEnd = null;
            audio.pause();
            state.isPlaying = false;
            audioFxRuntime.sleepFadeFactor = 1;
            applyMasterGain(0.05);
            updatePlayStateUI();
            syncSleepSliderVisual(0);
            $('sleep-timer-status').textContent = '未开启';
            badge.classList.add('hidden');
            showToast('定时结束，已暂停播放');
            return;
          }
          const m = Math.floor(remain / 60000);
          const s = Math.floor((remain % 60000) / 1000);
          const str = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
          $('sleep-timer-status').textContent = `剩余 ${str}`;
          badge.textContent = `${m + 1}m`;
        };

        updateCountdown();
        state.sleepIntervalId = setInterval(updateCountdown, 1000);
        if (!silent) showToast(`已开启 ${mins} 分钟定时关闭`);
      }

      // =========================================================================
      // #9 LIBRARY HEALTH CHECK, BATCH METADATA REPAIR & DUPLICATE FOLDING ENGINE
      // =========================================================================
      const libraryHealthState = {
        running: false,
        cancelToken: 0,
        lastReport: null
      };

      function isTrackMissingCover(raw) {
        const d = getTrackDisplay(raw);
        const c = String(d.cover || '').trim();
        return !c || c === DEFAULT_APP_COVER || c.endsWith('/icon-512.png') || c === './icon-512.png' || c === 'icon-512.png';
      }

      function isTrackMissingLyrics(raw) {
        const d = getTrackDisplay(raw);
        return !String(d.lrc || '').trim();
      }

      function getTrackSourceTagLabel(raw) {
        if (!raw) return '未知';
        if (hasOnlineSources() && typeof OnlineBridge.getTrackSourceTagLabel === 'function') {
          return OnlineBridge.getTrackSourceTagLabel(raw);
        }
        return '本地';
      }

      function analyzeLibraryHealth() {
        const tracks = Array.isArray(state.tracks) ? state.tracks : [];
        const missingCover = [];
        const missingLyrics = [];
        const groups = new Map();

        for (const trk of tracks) {
          if (isTrackMissingCover(trk)) missingCover.push(trk);
          if (isTrackMissingLyrics(trk)) missingLyrics.push(trk);
          const key = normalizeDuplicateTrackKey(trk);
          if (key) {
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(trk);
          }
        }
        const duplicateGroups = [];
        for (const [key, list] of groups.entries()) {
          if (list.length > 1) {
            const ranked = [...list].sort((a, b) => scoreTrackAudioQuality(b) - scoreTrackAudioQuality(a));
            duplicateGroups.push({ key, best: ranked[0], items: ranked });
          }
        }
        duplicateGroups.sort((a, b) => b.items.length - a.items.length);

        const total = tracks.length;
        let score = 100;
        if (total > 0) {
          const coverPenalty = Math.min(35, (missingCover.length / total) * 42);
          const lrcPenalty = Math.min(35, (missingLyrics.length / total) * 42);
          const dupePenalty = Math.min(20, (duplicateGroups.length / Math.max(1, total)) * 45);
          score = Math.max(10, Math.round(100 - coverPenalty - lrcPenalty - dupePenalty));
        }

        const report = { total, missingCover, missingLyrics, duplicateGroups, score };
        libraryHealthState.lastReport = report;
        return report;
      }

      function appendHealthLog(line) {
        const box = $('health-log-box');
        if (!box) return;
        const row = document.createElement('div');
        row.textContent = line;
        box.appendChild(row);
        while (box.children.length > 40) box.removeChild(box.firstChild);
        box.scrollTop = box.scrollHeight;
      }

      function setHealthProgress(visible, label = '', pct = 0) {
        const wrap = $('health-progress-wrap');
        if (wrap) wrap.classList.toggle('hidden', !visible);
        if ($('health-progress-label')) $('health-progress-label').textContent = label;
        const p = Math.max(0, Math.min(100, Math.round(pct)));
        if ($('health-progress-pct')) $('health-progress-pct').textContent = `${p}%`;
        if ($('health-progress-bar')) $('health-progress-bar').style.width = `${p}%`;
      }

      function renderLibraryHealthSheet() {
        const report = analyzeLibraryHealth();
        if ($('health-score-num')) $('health-score-num').textContent = String(report.score);
        if ($('health-score-bar')) $('health-score-bar').style.width = `${report.score}%`;
        if ($('health-stat-total')) $('health-stat-total').textContent = `共 ${report.total} 首曲目`;
        if ($('health-stat-missing-cover')) $('health-stat-missing-cover').textContent = String(report.missingCover.length);
        if ($('health-stat-missing-lrc')) $('health-stat-missing-lrc').textContent = String(report.missingLyrics.length);
        if ($('health-stat-dupes')) $('health-stat-dupes').textContent = `${report.duplicateGroups.length} 组`;
        const badge = $('diy-health-badge');
        if (badge) badge.textContent = `${report.score} 分 ›`;

        const colBtn = $('btn-health-collapse-toggle');
        if (colBtn) {
          const on = Boolean(state.diy?.collapseDuplicates);
          colBtn.classList.toggle('bg-sky-500', on);
          colBtn.classList.toggle('justify-end', on);
          colBtn.classList.toggle('bg-white/15', !on);
          colBtn.classList.toggle('justify-start', !on);
        }

        const dupesEl = $('health-dupes-list');
        if (!dupesEl) return;
        if (!report.duplicateGroups.length) {
          dupesEl.innerHTML = '<div class="rounded-2xl bg-white/[0.04] border border-white/8 px-3.5 py-3 text-xs text-white/45 text-center">未发现同名多版本重复曲目</div>';
          return;
        }
        dupesEl.innerHTML = report.duplicateGroups.slice(0, 24).map((g) => {
          const bestDisp = getTrackDisplay(g.best);
          const bestQ = typeof getTrackQualityBadge === 'function' ? getTrackQualityBadge(g.best) : 'HQ';
          const others = g.items.slice(1).map((o) => {
            const q = typeof getTrackQualityBadge === 'function' ? getTrackQualityBadge(o) : 'STD';
            return `${getTrackSourceTagLabel(o)}·${q}`;
          }).join(' / ');
          return `
            <div class="rounded-2xl bg-white/[0.05] border border-white/10 px-3 py-2.5 flex items-center justify-between gap-2.5">
              <div class="min-w-0 flex-1">
                <div class="text-xs font-semibold text-white truncate">${escapeHtml(bestDisp.title)}</div>
                <div class="text-[10.5px] text-white/50 truncate">${escapeHtml(bestDisp.artist)} · 优选: <span class="text-emerald-300">${escapeHtml(getTrackSourceTagLabel(g.best))}·${escapeHtml(bestQ)}</span></div>
                <div class="text-[10px] text-white/40 truncate">已折叠版本: ${escapeHtml(others)}</div>
              </div>
              <button type="button" data-health-play-id="${escapeHtml(g.best.id)}" class="px-2.5 py-1 rounded-full bg-white/12 hover:bg-white/20 text-[10.5px] font-semibold text-sky-200 shrink-0">播优选</button>
            </div>`;
        }).join('');
      }

      function openLibraryHealthSheet() {
        renderLibraryHealthSheet();
        openBottomSheet('sheet-library-health');
      }

      // =========================================================================
      // #11 LYRIC ANNOTATIONS / SINGLE-TRACK LISTENING DIARY ENGINE
      // =========================================================================
      const lyricNoteEditorState = {
        trackId: null,
        lineKey: '',
        lyricIdx: -1,
        lyricText: '',
        time: 0,
        mood: ''
      };

      function getLyricNoteKey(item) {
        if (!item) return '0';
        const t = Number(item.time);
        if (Number.isFinite(t)) return String(Math.round(t * 10));
        return String(item.text || '').slice(0, 24);
      }

      function getTrackLyricNote(trackId, item) {
        if (!trackId || !item || !state.lyricNotes || !state.lyricNotes[trackId]) return null;
        return state.lyricNotes[trackId][getLyricNoteKey(item)] || null;
      }

      function getAllNotesForTrack(trackId) {
        if (!trackId || !state.lyricNotes || !state.lyricNotes[trackId]) return [];
        return Object.entries(state.lyricNotes[trackId])
          .map(([k, v]) => ({ key: k, ...v }))
          .filter((x) => x && x.text)
          .sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
      }

      function syncFloatingLyricNoteBubble(item, lyricIdx = -1) {
        const bubble = $('np-lyric-note-bubble');
        if (!bubble) return;
        const npOpen = isNowPlayingOpen();
        const note = (npOpen && item && state.currentTrackId) ? getTrackLyricNote(state.currentTrackId, item) : null;
        if (!note || !note.text) {
          bubble.classList.remove('is-visible');
          return;
        }
        bubble.dataset.lyricIdx = String(lyricIdx >= 0 ? lyricIdx : (state.activeLyricIdx >= 0 ? state.activeLyricIdx : 0));
        const moodEl = $('np-lyric-note-mood');
        if (moodEl) {
          moodEl.textContent = note.mood || '';
          moodEl.classList.toggle('hidden', !note.mood);
        }
        if ($('np-lyric-note-text')) $('np-lyric-note-text').textContent = note.text;
        bubble.classList.add('is-visible');
      }

      function syncLyricNoteMoodButtons() {
        document.querySelectorAll('.lyric-note-mood-btn').forEach((btn) => {
          const active = btn.dataset.noteMood === lyricNoteEditorState.mood;
          btn.classList.toggle('bg-sky-400/30', active);
          btn.classList.toggle('border-sky-300/60', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/10', !active);
          btn.classList.toggle('text-white/75', !active);
        });
      }

      function renderTrackLyricNotesList(trackId) {
        const listEl = $('lyric-note-track-list');
        if (!listEl) return;
        const notes = getAllNotesForTrack(trackId);
        if (!notes.length) {
          listEl.innerHTML = '<div class="text-xs text-white/40 text-center py-3">这首歌还没有批注，长按任意歌词行即可记录心情</div>';
          return;
        }
        listEl.innerHTML = notes.map((n) => `
          <div data-note-jump-time="${Number(n.time) || 0}" data-note-key="${escapeHtml(n.key)}" class="rounded-2xl bg-white/[0.06] border border-white/10 px-3 py-2 cursor-pointer hover:bg-white/10 transition">
            <div class="flex items-center justify-between gap-2 text-[10.5px] text-white/50">
              <span class="truncate">${escapeHtml(n.lyricText || '')}</span>
              <span class="shrink-0 font-mono text-sky-200">${formatTime(Number(n.time) || 0)}${n.mood ? ' · ' + escapeHtml(n.mood) : ''}</span>
            </div>
            <div class="text-xs text-white/92 mt-1">${escapeHtml(n.text)}</div>
          </div>`).join('');
      }

      function openLyricNoteSheet(lyricIdx = -1) {
        if (!state.currentTrackId) {
          showToast('请先播放一首歌曲');
          return;
        }
        const idx = lyricIdx >= 0 ? lyricIdx : (state.activeLyricIdx >= 0 ? state.activeLyricIdx : 0);
        const item = state.parsedLyrics[idx] || { time: audio.currentTime || 0, text: getTrackDisplay(state.tracks.find((t) => t.id === state.currentTrackId))?.title || '单曲批注' };
        const key = getLyricNoteKey(item);
        const existing = getTrackLyricNote(state.currentTrackId, item);
        lyricNoteEditorState.trackId = state.currentTrackId;
        lyricNoteEditorState.lineKey = key;
        lyricNoteEditorState.lyricIdx = idx;
        lyricNoteEditorState.lyricText = item.text || '';
        lyricNoteEditorState.time = Number(item.time) || 0;
        lyricNoteEditorState.mood = existing?.mood || '';

        if ($('lyric-note-quote')) $('lyric-note-quote').textContent = item.text || '单曲批注';
        if ($('lyric-note-input')) $('lyric-note-input').value = existing?.text || '';
        if ($('btn-lyric-note-delete')) $('btn-lyric-note-delete').classList.toggle('hidden', !existing);
        syncLyricNoteMoodButtons();
        renderTrackLyricNotesList(state.currentTrackId);
        openBottomSheet('sheet-lyric-note');
      }

