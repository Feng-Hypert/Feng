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
        resumeAndroidPlayback();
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

      async function appleMotionHttpGet(url, timeoutMs = 10000, signal = null) {
        try {
          const res = await fengHttpRequest({
            url,
            method: 'GET',
            headers: {
              'User-Agent': APPLE_MOTION_UA,
              'Accept': 'text/html,application/xhtml+xml,application/vnd.apple.mpegurl,*/*'
            },
            responseType: 'text',
            timeoutMs,
            signal,
            retries: 1,
            allowHttp: true
          });
          const status = Number(res && res.status) || 0;
          const text = typeof res?.data === 'string' ? res.data : (res?.data != null ? JSON.stringify(res.data) : '');
          const finalUrl = String((res && res.url) || url);
          return { ok: status >= 200 && status < 300, status, url: finalUrl, text };
        } catch {
          return { ok: false, status: 0, url, text: '' };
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
          const res = await fengHttpRequest({
            method: 'GET',
            url,
            headers: hdrs,
            timeoutMs: 8000,
            retries: 1,
            requireHttps: true
          });
          body = typeof res.data === 'string' ? safeJsonParse(res.data, null) : res.data;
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
          const res = await fengHttpRequest({
            method: 'GET',
            url: searchUrl,
            headers: { 'User-Agent': 'Mozilla/5.0' },
            timeoutMs: 8000,
            retries: 1,
            requireHttps: true
          });
          const sBody = typeof res.data === 'string' ? safeJsonParse(res.data, null) : res.data;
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

        const setMotionAdvancedOpen = (open) => {
          const toggleEl = $('btn-np-motion-advanced-toggle');
          const panelEl = $('np-motion-advanced-panel');
          const chevronEl = $('icon-np-motion-advanced-chevron');
          const isOpen = Boolean(open);
          if (panelEl) {
            panelEl.classList.toggle('is-open', isOpen);
            panelEl.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
          }
          if (toggleEl) toggleEl.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
          if (chevronEl) chevronEl.classList.toggle('is-open', isOpen);
        };
        const motionAdvToggleEl = $('btn-np-motion-advanced-toggle');
        if (motionAdvToggleEl) {
          motionAdvToggleEl.addEventListener('click', (e) => {
            if (e.target && e.target.closest && e.target.closest('#btn-np-auto-apple-motion')) return;
            const panelEl = $('np-motion-advanced-panel');
            setMotionAdvancedOpen(!(panelEl && panelEl.classList.contains('is-open')));
          });
          motionAdvToggleEl.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            if (e.target && e.target.closest && e.target.closest('#btn-np-auto-apple-motion')) return;
            e.preventDefault();
            const panelEl = $('np-motion-advanced-panel');
            setMotionAdvancedOpen(!(panelEl && panelEl.classList.contains('is-open')));
          });
        }
        on('btn-np-auto-apple-motion', async (e) => {
          if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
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

      // =========================================================================
      // GLOBAL APPEARANCE THEME ENGINE (Follow System / Light / Dark)
      // Strictly independent from dynamic cover accent (glass/cover/ice) & custom wallpapers.
      // =========================================================================
      const APP_THEME_STORAGE_KEY = 'feng_theme_mode';
      let _themeSystemMq = null;
      let _themeSystemListenerBound = false;
      let _themeSwitchTimer = 0;
      let _themeIconAnimTimer = 0;
      let _lastNativeThemeSig = '';

      function normalizeAppThemeMode(raw) {
        if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
        return 'system';
      }

      function getAppThemeMode(diyObj) {
        const d = diyObj || (typeof state !== 'undefined' && state && state.diy) || {};
        if (d.themeMode === 'light' || d.themeMode === 'dark' || d.themeMode === 'system') return d.themeMode;
        if (d.theme === 'light' || d.theme === 'dark' || d.theme === 'system') return d.theme;
        if (typeof d.darkMode === 'boolean') return d.darkMode ? 'dark' : 'light';
        try {
          const cached = localStorage.getItem(APP_THEME_STORAGE_KEY) || localStorage.getItem('theme');
          if (cached === 'light' || cached === 'dark' || cached === 'system') return cached;
        } catch {}
        return 'system';
      }

      function isSystemLightScheme() {
        try {
          return Boolean(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
        } catch {
          return false;
        }
      }

      function resolveEffectiveAppTheme(mode) {
        const m = normalizeAppThemeMode(mode);
        if (m === 'light') return 'light';
        if (m === 'dark') return 'dark';
        return isSystemLightScheme() ? 'light' : 'dark';
      }

      function onSystemColorSchemeChanged() {
        if (getAppThemeMode() !== 'system') return;
        applyAppThemeMode({ animateSwitch: true, animateIcon: false });
      }

      function syncSystemThemeSubscription(mode) {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        if (!_themeSystemMq) {
          try { _themeSystemMq = window.matchMedia('(prefers-color-scheme: light)'); } catch { _themeSystemMq = null; }
        }
        if (!_themeSystemMq) return;
        const shouldListen = mode === 'system';
        if (shouldListen && !_themeSystemListenerBound) {
          if (typeof _themeSystemMq.addEventListener === 'function') {
            _themeSystemMq.addEventListener('change', onSystemColorSchemeChanged);
          } else if (typeof _themeSystemMq.addListener === 'function') {
            _themeSystemMq.addListener(onSystemColorSchemeChanged);
          }
          _themeSystemListenerBound = true;
        } else if (!shouldListen && _themeSystemListenerBound) {
          if (typeof _themeSystemMq.removeEventListener === 'function') {
            _themeSystemMq.removeEventListener('change', onSystemColorSchemeChanged);
          } else if (typeof _themeSystemMq.removeListener === 'function') {
            _themeSystemMq.removeListener(onSystemColorSchemeChanged);
          }
          _themeSystemListenerBound = false;
        }
      }

      function syncNativeAppearanceTheme(force = false) {
        const mode = getAppThemeMode();
        const resolved = resolveEffectiveAppTheme(mode);
        const isLight = resolved === 'light';
        const rootEl = document.documentElement;
        const npOpen = Boolean(document.body && document.body.classList.contains('is-np-open'));
        const eqModal = $('eq-fullscreen-modal');
        const eqOpen = Boolean(eqModal && !eqModal.classList.contains('translate-y-full'));
        const canvasImmersive = Boolean(rootEl && rootEl.classList.contains('canvas-immersive'));
        const statusBarLight = Boolean(isLight && !npOpen && !eqOpen && !canvasImmersive);
        const sig = `${mode}|${resolved}|${statusBarLight ? '1' : '0'}`;
        if (!force && sig === _lastNativeThemeSig) return;
        _lastNativeThemeSig = sig;
        try {
          if (window.FengAndroidBridge && typeof window.FengAndroidBridge.setAppearanceTheme === 'function') {
            window.FengAndroidBridge.setAppearanceTheme(statusBarLight ? 'light' : 'dark');
          }
        } catch {}
        try {
          if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengDock) {
            window.webkit.messageHandlers.fengDock.postMessage({
              action: 'setTheme',
              mode,
              resolved,
              statusBarLight
            });
          }
        } catch {}
      }

      function applyAppThemeMode(opts = {}) {
        const mode = getAppThemeMode();
        if (state && state.diy) state.diy.themeMode = mode;
        const resolved = resolveEffectiveAppTheme(mode);
        const isLight = resolved === 'light';
        const rootEl = document.documentElement;
        const bodyEl = document.body;
        const prevResolved = rootEl ? rootEl.dataset.theme : '';
        const themeChanged = Boolean(prevResolved && prevResolved !== resolved);
        const reducedMotion = Boolean(
          typeof window !== 'undefined' &&
          window.matchMedia &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
        );

        try { localStorage.setItem(APP_THEME_STORAGE_KEY, mode); } catch {}
        syncSystemThemeSubscription(mode);

        // Suppress color transitions cleanly during a theme swap so surfaces flip without smearing
        if (opts.animateSwitch && themeChanged && rootEl) {
          rootEl.classList.add('theme-switching');
          if (_themeSwitchTimer) clearTimeout(_themeSwitchTimer);
        }

        if (rootEl) {
          rootEl.dataset.themeMode = mode;
          rootEl.dataset.theme = resolved;
          rootEl.classList.toggle('light-theme', isLight);
          rootEl.style.colorScheme = resolved;
        }
        if (bodyEl) {
          bodyEl.classList.toggle('light-theme', isLight);
        }
        const metaTheme = document.querySelector && document.querySelector('meta[name="theme-color"]');
        if (metaTheme) {
          metaTheme.setAttribute('content', isLight ? '#e7edf3' : '#090b10');
        }

        if (opts.animateSwitch && themeChanged && rootEl) {
          void rootEl.offsetWidth;
          const finishSwitch = () => {
            _themeSwitchTimer = 0;
            rootEl.classList.remove('theme-switching');
          };
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => requestAnimationFrame(finishSwitch));
          } else {
            _themeSwitchTimer = setTimeout(finishSwitch, 32);
          }
        }

        const pill = $('diy-theme-mode-pill');
        if (pill) {
          pill.textContent = mode === 'light' ? '浅色' : mode === 'dark' ? '深色' : '跟随系统';
        }
        const rail = $('diy-theme-tabs');
        const btns = document.querySelectorAll('.diy-theme-tab-btn');
        btns.forEach((btn) => {
          const active = btn.dataset.themeMode === mode;
          btn.classList.toggle('is-active-tab', active);
          btn.setAttribute('aria-checked', String(active));
          if (opts.animateIcon && active && !reducedMotion) {
            btn.classList.remove('is-theme-icon-anim');
            void btn.offsetWidth;
            btn.classList.add('is-theme-icon-anim');
          } else if (!active) {
            btn.classList.remove('is-theme-icon-anim');
          }
        });
        if (opts.animateIcon && !reducedMotion) {
          if (_themeIconAnimTimer) clearTimeout(_themeIconAnimTimer);
          _themeIconAnimTimer = setTimeout(() => {
            _themeIconAnimTimer = 0;
            document.querySelectorAll('.diy-theme-tab-btn.is-theme-icon-anim').forEach((b) => b.classList.remove('is-theme-icon-anim'));
          }, 560);
        }

        if (typeof InteractiveRefractiveGlassLens !== 'undefined') {
          if (typeof InteractiveRefractiveGlassLens.refreshTheme === 'function') {
            InteractiveRefractiveGlassLens.refreshTheme();
          }
          if (rail && typeof InteractiveRefractiveGlassLens.syncRail === 'function') {
            InteractiveRefractiveGlassLens.syncRail(rail, mode);
          }
        }
        if (typeof queueZipperHandle !== 'undefined' && queueZipperHandle && typeof queueZipperHandle.syncFromScroll === 'function') {
          queueZipperHandle.syncFromScroll();
        }
        syncNativeAppearanceTheme(Boolean(opts.forceNative));
      }

      function applyDiySettings() {
        applyAppThemeMode({ animateSwitch: false, animateIcon: false });
        syncHapticsButton();
        const d = state.diy;
        const orientMode = d.orientationMode || 'auto';
        const orientPill = $('diy-orient-mode-pill');
        if (orientPill) {
          orientPill.textContent = orientMode === 'portrait' ? '锁定竖屏' : orientMode === 'landscape' ? '锁定横屏' : '自动识别';
        }
        document.querySelectorAll('.diy-orient-btn').forEach((btn) => {
          const active = btn.dataset.orientMode === orientMode;
          btn.classList.toggle('is-active-tab', active);
          btn.setAttribute('aria-checked', String(active));
        });
        const orientRail = $('diy-orient-tabs');
        if (orientRail && typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.syncRail === 'function') {
          InteractiveRefractiveGlassLens.syncRail(orientRail, orientMode);
        }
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
          btn.classList.toggle('is-active-tab', active);
          btn.setAttribute('aria-checked', String(active));
        });
        const accentRail = $('diy-accent-tabs');
        if (accentRail && typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.syncRail === 'function') {
          InteractiveRefractiveGlassLens.syncRail(accentRail, accentMode);
        }
        if (typeof syncGlobalAccentTokensFromCache === 'function') syncGlobalAccentTokensFromCache();

        const isLandNow = window.innerWidth > window.innerHeight;

        // Home Wallpaper (supports dedicated landscape wallpaper with portrait fallback)
        const effectiveHomeBg = (isLandNow && d.homeBgLandscapeUrl) ? d.homeBgLandscapeUrl : d.homeBgUrl;
        const homeHasCustom = Boolean(effectiveHomeBg);
        if (document.body) document.body.classList.toggle('has-custom-home-bg', homeHasCustom);
        $('home-aurora-layer').classList.toggle('hidden', homeHasCustom);
        $('home-custom-bg-layer').classList.toggle('hidden', !homeHasCustom);
        if (homeHasCustom) {
          const homeBgImg = $('home-custom-bg-img');
          if (homeBgImg && homeBgImg.getAttribute('src') !== effectiveHomeBg) {
            homeBgImg.onload = () => {
              if (typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.refreshBackdrop === 'function') {
                InteractiveRefractiveGlassLens.refreshBackdrop();
              }
            };
            homeBgImg.src = effectiveHomeBg;
          }
          if (homeBgImg) homeBgImg.style.filter = `blur(${d.homeBlur}px)`;
          $('home-custom-bg-dim').style.backgroundColor = `rgba(0, 0, 0, ${d.homeDim / 100})`;
        }
        if (typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.refreshBackdrop === 'function') {
          InteractiveRefractiveGlassLens.refreshBackdrop();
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
          const playerBgImg = $('player-custom-bg-img');
          if (playerBgImg && playerBgImg.getAttribute('src') !== effectivePlayerBg) playerBgImg.src = effectivePlayerBg;
          if (playerBgImg) playerBgImg.style.filter = `blur(${d.playerBlur}px)`;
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
          btn.classList.toggle('bg-white/[0.08]', !active);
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
          btn.classList.toggle('bg-white/[0.08]', !active);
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
          if (typeof isNowPlayingOpen === 'function' && isNowPlayingOpen()) {
            refreshCurrentMotionPoster();
          }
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
        const lyricsSummaryEl = $('diy-lyrics-summary');
        if (lyricsSummaryEl) {
          const parts = [`${d.lyricFontSize || 21}px`];
          if (d.landscapeStageLyrics !== false) parts.push('巨幕');
          if ((hasIosAudioBridge() && d.pipLyrics) || (hasAndroidAudioBridge() && d.androidOverlayLyrics)) parts.push('悬浮');
          lyricsSummaryEl.textContent = parts.join(' · ');
        }
        const appearanceSummaryEl = $('diy-appearance-summary');
        if (appearanceSummaryEl) {
          const accentModeNow = typeof getGlobalAccentMode === 'function' ? getGlobalAccentMode(d) : 'glass';
          const accentLbl = accentModeNow === 'cover' ? '跟随封面' : accentModeNow === 'ice' ? '经典冰蓝' : '液态玻璃';
          const themeModeNow = typeof getAppThemeMode === 'function' ? getAppThemeMode(d) : 'system';
          const themeLbl = themeModeNow === 'light' ? '浅色' : themeModeNow === 'dark' ? '深色' : '自动';
          const orientLbl = d.orientationMode === 'portrait' ? '竖屏' : d.orientationMode === 'landscape' ? '横屏' : '';
          appearanceSummaryEl.textContent = orientLbl ? `${themeLbl} · ${orientLbl}` : `${themeLbl} · ${accentLbl}`;
        }
        const libSummaryEl = $('diy-library-summary');
        if (libSummaryEl) {
          const srcLbl = hasOnlineSources() && typeof OnlineBridge.getLibrarySourceLabel === 'function'
            ? OnlineBridge.getLibrarySourceLabel()
            : '本地';
          libSummaryEl.textContent = srcLbl.endsWith('曲库') ? srcLbl : `${srcLbl}曲库`;
        }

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
        // Decode once, sharing the same alpha silhouette across theme and face changes.
        const img = $('lib-logo-pixel-img');
        if (img && !img.getAttribute('src') && typeof FENG_PIXEL_GOTHIC_LOGO_URI === 'string' && FENG_PIXEL_GOTHIC_LOGO_URI) {
          img.src = FENG_PIXEL_GOTHIC_LOGO_URI;
          img.parentElement.style.setProperty('--wordmark', 'url("' + FENG_PIXEL_GOTHIC_LOGO_URI + '")');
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

