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
            const wasMoved = sheet.classList.contains('sheet-moving');
            end();
            sheet.classList.remove('sheet-moving');
            sheet.style.removeProperty('transform');
            if (wasMoved && typeof triggerHaptic === 'function') triggerHaptic('selection');
          };
          grip.addEventListener('pointerdown', e => {
            if (!e.isPrimary || (e.button != null && e.button !== 0)) return;
            if (drag) end();
            if (typeof triggerHaptic === 'function') triggerHaptic('light');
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
        ['sheet-np-sleep', 'sheet-np-rate', 'sheet-np-settings', 'sheet-track-actions', 'sheet-queue', 'sheet-pick-playlist', 'sheet-playlist-layout', 'sheet-add-music-ios', 'sheet-add-music-android', 'sheet-sort-menu', 'sheet-canvas-subview', 'sheet-cf-diy', 'sheet-cf-index', 'sheet-library-health', 'sheet-lyric-note'].forEach((id) => {
          const el = $(id);
          if (el) {
            if (el.classList.contains('sheet-moving')) el.dispatchEvent(new Event('sheet-reset'));
            el.classList.remove('is-queue-scrolled');
            el.classList.add('translate-y-[115%]');
            el.classList.remove('translate-y-full');
          }
        });
        const motionAdvPanel = $('np-motion-advanced-panel');
        if (motionAdvPanel) {
          motionAdvPanel.classList.remove('is-open');
          motionAdvPanel.setAttribute('aria-hidden', 'true');
        }
        const motionAdvToggle = $('btn-np-motion-advanced-toggle');
        if (motionAdvToggle) motionAdvToggle.setAttribute('aria-expanded', 'false');
        const motionAdvChevron = $('icon-np-motion-advanced-chevron');
        if (motionAdvChevron) motionAdvChevron.classList.remove('is-open');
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
        if (state.activeView === 'library' && state.libViewMode === 'canvas' && skipDockSync !== true && typeof startSpineDotLoop === 'function') {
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
        if (state.diy?.coverStyle === 'motion' && typeof refreshCurrentMotionPoster === 'function') {
          refreshCurrentMotionPoster();
        }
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

      function closeNpTopRightFan() {
        const fan = $('np-tr-fan');
        const trig = $('btn-np-settings');
        if (fan) fan.classList.remove('is-open');
        if (trig) trig.setAttribute('aria-expanded', 'false');
      }

      function closeNowPlaying() {
        closeNpTopLeftFan();
        closeNpTopRightFan();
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
        const btnStagePlay = $('btn-stage-play');
        if (btnStagePlay) {
          btnStagePlay.classList.toggle('is-playing', playing);
          btnStagePlay.setAttribute('aria-pressed', playing ? 'true' : 'false');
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
        if (forceText === null && !document.documentElement.classList.contains('np-stage-active')) return;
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
        if (wasActive !== active) {
          if (!active && npOpen && currentNpTabName === 'lyrics') syncActiveLyric(true);
          syncActiveLyricWordSweepLoop();
        }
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

      // Shared 1:1 DPR Canvas Elastic Zipper Rail (rAF-coalesced, WebKit GPU-safe, haptic detent feedback)
      function attachElasticZipperRail(opts) {
        const { rail, canvas, knob, list, rowSelector, getScrollFrac, scrubToFrac, onScrubEnd } = opts || {};
        if (!rail || !canvas || !knob || !list) return null;

        const padY = 12;
        let curFrac = 0;
        let curBulge = 0;
        let bulgeVel = 0;
        let targetBulge = 0;
        let zipperActive = false;
        let activePointerId = null;
        let springRaf = 0;
        let moveRaf = 0;
        let pendingClientY = null;
        let resizeRaf = 0;
        let lastSpringTs = 0;
        let lastClientY = 0;
        let lastMoveTs = 0;
        let lastFocusedRow = null;
        let lastHapticBucket = -1;
        let lastEdgeHit = 0;
        let cachedW = 0;
        let cachedH = 0;
        let cachedCtx = null;

        const readScrollFrac = () => {
          if (typeof getScrollFrac === 'function') {
            const custom = Number(getScrollFrac());
            if (Number.isFinite(custom)) return Math.max(0, Math.min(1, custom));
          }
          const maxScroll = Math.max(1, list.scrollHeight - list.clientHeight);
          const raw = list.scrollTop / maxScroll;
          return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0;
        };

        const paintZipper = (frac, bulgePx) => {
          if (!rail.isConnected) return;
          const liveW = Math.max(32, Math.round(rail.clientWidth || 36));
          const liveH = Math.round(rail.clientHeight || 0);
          if (liveH < 24) return;
          // Avoid reallocating the GPU canvas backing store mid-drag while header height animates (prevents iOS WKWebView Jetsam).
          const W = zipperActive && cachedW >= 32 ? cachedW : liveW;
          const H = zipperActive && cachedH >= 24 ? cachedH : liveH;
          if (!zipperActive || cachedW < 32 || cachedH < 24) {
            cachedW = W;
            cachedH = H;
          }
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const cw = Math.round(W * dpr);
          const ch = Math.round(H * dpr);
          if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw;
            canvas.height = ch;
            cachedCtx = null;
          }
          const ctx = cachedCtx || (cachedCtx = canvas.getContext('2d'));
          if (!ctx) return;

          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, W, H);

          const spanH = Math.max(1, H - padY * 2);
          const safeFrac = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 0;
          const activeY = padY + safeFrac * spanH;
          const baseX = W - 8.5;
          const sigma = Math.max(42, Math.min(68, spanH * 0.175));
          const maxPull = Math.max(12, W - 14.5);
          const safeBulge = Number.isFinite(bulgePx) ? bulgePx : 0;
          const clampedBulge = Math.max(-6, Math.min(maxPull + 3, safeBulge));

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
          const steps = Math.max(48, Math.min(96, Math.round(spanH / 4)));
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
            if (!rail.isConnected || document.hidden) {
              springRaf = 0;
              return;
            }
            const rawDt = Math.min(0.032, Math.max(0.004, (ts - lastSpringTs) / 1000));
            lastSpringTs = ts;
            if (!zipperActive) {
              curFrac = readScrollFrac();
            }
            if (!Number.isFinite(curBulge)) curBulge = 0;
            if (!Number.isFinite(bulgeVel)) bulgeVel = 0;
            const k = zipperActive ? 340 : 240;
            const c = zipperActive ? 25.5 : 13.8;
            const subDt = rawDt * 0.5;
            for (let s = 0; s < 2; s++) {
              const force = -k * (curBulge - targetBulge) - c * bulgeVel;
              bulgeVel += force * subDt;
              curBulge += bulgeVel * subDt;
            }
            curBulge = Math.max(-24, Math.min(48, curBulge));
            bulgeVel = Math.max(-420, Math.min(420, bulgeVel));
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
          if (!Number.isFinite(clientY) || !rail.isConnected) return;
          const rect = rail.getBoundingClientRect();
          if (!rect.height || rect.height < 20) return;
          const railH = Math.max(24, rail.clientHeight || rect.height);
          const W = Math.max(32, Math.round(rect.width || 36));
          const basePull = Math.max(14, Math.min(22, W - 14.5));
          const now = performance.now();
          const dtMs = Math.max(8, now - (lastMoveTs || now));
          const speedPx = lastMoveTs ? Math.abs(clientY - lastClientY) / dtMs : 0;
          lastClientY = clientY;
          lastMoveTs = now;

          // Invert the same padded track used by paintZipper, including sheet scaling.
          const y = (clientY - rect.top) * railH / rect.height;
          const frac = Math.max(0, Math.min(1, (y - padY) / Math.max(1, railH - padY * 2)));
          curFrac = frac;
          targetBulge = Math.min(basePull + 2.5, basePull + Math.min(2.5, speedPx * 1.4));
          runSpringLoop();

          // Tactile haptic feedback on boundary hits and discrete row/notch steps
          const edgeNow = frac <= 0.002 ? -1 : frac >= 0.998 ? 1 : 0;
          if (edgeNow !== 0 && edgeNow !== lastEdgeHit) {
            lastEdgeHit = edgeNow;
            if (typeof triggerHaptic === 'function') triggerHaptic('light');
          } else if (edgeNow === 0) {
            lastEdgeHit = 0;
          }

          let targetRow = null;
          let stepBucket = Math.round(frac * 28);
          if (typeof scrubToFrac === 'function') {
            const res = scrubToFrac(frac);
            if (res && typeof res === 'object' && 'row' in res) {
              targetRow = res.row || null;
              if (Number.isFinite(res.stepIndex)) stepBucket = res.stepIndex;
            } else {
              targetRow = res || null;
            }
          } else {
            const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
            list.scrollTop = frac * maxScroll;
            const rows = list.querySelectorAll(rowSelector);
            if (rows.length) {
              const targetIdx = Math.min(rows.length - 1, Math.max(0, Math.round(frac * (rows.length - 1))));
              stepBucket = targetIdx;
              targetRow = rows[targetIdx] || null;
            }
          }
          if (stepBucket !== lastHapticBucket) {
            if (lastHapticBucket >= 0 && typeof triggerHaptic === 'function') {
              triggerHaptic('selection');
            }
            lastHapticBucket = stepBucket;
          }
          if (targetRow !== lastFocusedRow) {
            clearFocusedRow();
            if (targetRow) {
              targetRow.classList.add('queue-row-zipper-focus');
              lastFocusedRow = targetRow;
            }
          }
        };

        const flushMove = () => {
          moveRaf = 0;
          if (!zipperActive || pendingClientY === null) return;
          const y = pendingClientY;
          pendingClientY = null;
          scrubAtClientY(y);
        };

        const onWindowMove = (e) => {
          if (!zipperActive) return;
          if (activePointerId !== null && e.pointerId != null && e.pointerId !== activePointerId) return;
          pendingClientY = e.clientY;
          if (!moveRaf) moveRaf = requestAnimationFrame(flushMove);
        };

        const endZipper = (e) => {
          if (!zipperActive) return;
          if (e && e.pointerId != null && activePointerId !== null && e.pointerId !== activePointerId) return;
          const pid = activePointerId;
          if (moveRaf) {
            cancelAnimationFrame(moveRaf);
            moveRaf = 0;
          }
          const finalY = pendingClientY;
          pendingClientY = null;
          if (finalY !== null) scrubAtClientY(finalY);
          zipperActive = false;
          list._zipperScrubbing = false;
          activePointerId = null;
          lastHapticBucket = -1;
          lastEdgeHit = 0;
          window.removeEventListener('pointermove', onWindowMove, true);
          window.removeEventListener('blur', endZipper);
          window.removeEventListener('pointerup', endZipper);
          window.removeEventListener('pointercancel', endZipper);
          try {
            if (pid !== null && typeof rail.hasPointerCapture === 'function' && rail.hasPointerCapture(pid)) {
              rail.releasePointerCapture(pid);
            }
          } catch {}
          if (typeof onScrubEnd === 'function') {
            try { onScrubEnd(curFrac); } catch {}
          }
          clearFocusedRow();
          cachedW = 0;
          cachedH = 0;
          curFrac = readScrollFrac();
          targetBulge = 0;
          bulgeVel = Math.min(bulgeVel, -32);
          if (e && e.type === 'pointerup' && typeof triggerHaptic === 'function') {
            triggerHaptic('selection');
          }
          runSpringLoop();
        };

        on(rail, 'pointerdown', (e) => {
          if (e.isPrimary === false || (e.button != null && e.button !== 0)) return;
          if (zipperActive) endZipper(null);
          zipperActive = true;
          list._zipperScrubbing = true;
          activePointerId = e.pointerId != null ? e.pointerId : null;
          lastClientY = e.clientY;
          lastMoveTs = performance.now();
          lastHapticBucket = -1;
          lastEdgeHit = 0;
          cachedW = Math.max(32, Math.round(rail.clientWidth || 36));
          cachedH = Math.round(rail.clientHeight || 0);
          if (typeof triggerHaptic === 'function') triggerHaptic('light');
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
        document.addEventListener('visibilitychange', () => {
          if (document.hidden && zipperActive) endZipper(null);
        });

        if (typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(() => {
            if (!rail.isConnected || zipperActive || rail.clientHeight <= 0) return;
            if (resizeRaf) return;
            resizeRaf = requestAnimationFrame(() => {
              resizeRaf = 0;
              if (!zipperActive && rail.isConnected && rail.clientHeight > 0) {
                cachedW = 0;
                cachedH = 0;
                syncFromScroll();
              }
            });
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
          let lastRewindowAt = 0;
          const applyQueueScrubAtFrac = (frac, forceExact = false) => {
            const total = _queueRenderItems.length;
            if (!total) return null;
            const targetIdx = Math.min(total - 1, Math.max(0, Math.round(frac * (total - 1))));
            const needRewindow =
              targetIdx < _queueWinStart ||
              targetIdx >= _queueWinEnd ||
              (_queueWinStart > 0 && targetIdx < _queueWinStart + 4) ||
              (_queueWinEnd < total && targetIdx > _queueWinEnd - 5);
            const now = performance.now();
            if (needRewindow && (forceExact || now - lastRewindowAt >= 48)) {
              lastRewindowAt = now;
              renderQueueWindow(list, targetIdx, 35);
            }
            const clampedLocal = Math.max(0, Math.min(Math.max(0, list.children.length - 1), targetIdx - _queueWinStart));
            const targetWrap = list.children[clampedLocal] || null;
            const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
            if (frac <= 0.001 || frac >= 0.999) {
              list.scrollTop = frac <= 0.001 ? 0 : maxScroll;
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
            const row = targetWrap ? (targetWrap.querySelector('.queue-row') || targetWrap) : null;
            return { row, stepIndex: targetIdx };
          };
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
            scrubToFrac: (frac) => applyQueueScrubAtFrac(frac, false),
            onScrubEnd: (frac) => applyQueueScrubAtFrac(frac, true)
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
            <div data-queue-id="${safeId}" class="queue-row rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer ${active ? 'bg-white/[0.16] border border-white/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] text-white' : 'bg-white/[0.06] hover:bg-white/10 border border-transparent text-white/90'}">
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
              if (typeof triggerHaptic === 'function') triggerHaptic('selection');
              break;
            } else if (clientY > midY && (dragWrap.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_FOLLOWING)) {
              container.insertBefore(dragWrap, sib.nextSibling);
              dragMoved = true;
              if (typeof triggerHaptic === 'function') triggerHaptic('selection');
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
          if (!_queueRenderItems.length || container._zipperScrubbing) return;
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
              const wasOpen = activeWrap.classList.contains('is-swiped');
              container.querySelectorAll('.queue-swipe-wrap.is-swiped').forEach((w) => {
                if (w !== activeWrap) w.classList.remove('is-swiped');
              });
              activeWrap.classList.add('is-swiped');
              if (!wasOpen && typeof triggerHaptic === 'function') triggerHaptic('light');
            } else if (dx > 36) {
              if (activeWrap.classList.contains('is-swiped') && typeof triggerHaptic === 'function') triggerHaptic('selection');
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
                state.queueContext = { type: 'custom', id: '', label: '自定义队列' };
                if (typeof playbackQueueEpoch === 'number') playbackQueueEpoch++;
                if (hasOnlineSources() && typeof OnlineBridge.onPlaybackQueueChanged === 'function') {
                  OnlineBridge.onPlaybackQueueChanged(state.queueContext, state.queue);
                }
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
                <button data-pick-pl="${escapeHtml(pl.id)}" class="pick-pl-btn w-full py-3 px-4 rounded-2xl bg-white/[0.08] hover:bg-white/15 flex items-center justify-between text-left">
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

        const removedTracks = state.tracks.filter(t => idSet.has(t.id));
        if (!removedTracks.length) return 0;
        const removedIds = removedTracks.map(t => t.id);
        const removedSet = new Set(removedIds);
        const keep = ids => (ids || []).filter(id => !removedSet.has(id));
        const withoutRemoved = map => {
          const result = { ...map };
          for (const id of removedSet) delete result[id];
          return result;
        };
        const project = () => {
          const queue = keep(state.queue);
          const tracks = state.tracks.filter(t => !removedSet.has(t.id));
          const patch = {
            tracks, queue, shuffleBag: keep(state.shuffleBag), shuffleBagPlayed: keep(state.shuffleBagPlayed),
            shuffleBagSignature: queue.join(','), customTrackOrder: keep(state.customTrackOrder),
            favoriteTrackIds: keep(state.favoriteTrackIds),
            playlists: state.playlists.map(pl => ({
              ...pl, trackIds: keep(pl.trackIds),
              ...(pl.customOrder ? { customOrder: keep(pl.customOrder) } : {})
            })),
            stats: { ...state.stats, trackPlays: withoutRemoved(state.stats.trackPlays) }
          };
          // Listening history and totals describe past events, not current membership.
          for (const key of ['customMeta', 'customLyrics', 'lyricOffsets', 'lyricNotes', 'trackLoudness', 'pendingBackupManifest']) {
            patch[key] = withoutRemoved(state[key]);
          }
          if (hasOnlineSources()) OnlineBridge.cleanDeletedReferences(patch, withoutRemoved);
          return patch;
        };
        const saved = await commitLibraryChange(tx => {
          const next = { ...state, ...project() };
          if (removedSet.has(next.currentTrackId)) next.currentTrackId = next.queue[0] || next.tracks[0]?.id || null;
          const kv = tx.objectStore('kv');
          for (const id of removedIds) {
            tx.objectStore('tracks').delete(id);
            kv.delete('motion_cover_track:' + id);
          }
          kv.put(buildAppStatePayload(next));
          if (typeof writeAppStateToStore === 'function') writeAppStateToStore(kv, next);
        }, () => Object.assign(state, project()));
        if (!saved) {
          showToast('删除未完成，曲库未改变，请检查存储空间后重试');
          return 0;
        }
        for (const t of removedTracks) {
          if (t.objectUrl) { try { URL.revokeObjectURL(t.objectUrl); } catch {} }
          sessionFileMap.delete(t.id);
          const mKey = 'motion_cover_track:' + t.id;
          if (typeof motionPosterState !== 'undefined' && motionPosterState.activeKey === mKey) {
            if (motionPosterState.activeObjectUrl) {
              try { URL.revokeObjectURL(motionPosterState.activeObjectUrl); } catch {}
              motionPosterState.activeObjectUrl = '';
            }
            motionPosterState.activeKey = '';
          }
        }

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
          btn.classList.toggle('bg-white/[0.08]', !active);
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
            const url = hit?.tallMp4 || hit?.squareMp4 || hit?.tallM3u8 || hit?.squareM3u8 || hit?.tallUrl || hit?.squareUrl || '';
            if (url) applyUrl(url, false);
          }
        } catch {}
      }

      document.addEventListener('visibilitychange', () => {
        const vid = $('fortune-motion-video');
        if (!vid || vid.classList.contains('hidden')) return;
        if (document.hidden) {
          try { vid.pause(); } catch {}
        } else {
          const modalEl = $('modal-fortune');
          if (modalEl && !modalEl.classList.contains('hidden') && vid.getAttribute('src')) {
            vid.play().catch(() => {});
          }
        }
      });

