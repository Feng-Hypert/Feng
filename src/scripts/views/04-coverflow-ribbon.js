      // ==================== PRISM RIBBON 2.0: REAL-TIME CARD-OVERLAP PIXELATION ENGINE & COLLECTIBLE PASS MINI-PLAYER ====================
      const cfRibbonTextFx = {
        sprite: null,
        wrapW: 0,
        wrapH: 0,
        dpr: 1,
        bandX: 0,
        bandY: 0,
        bandW: 0,
        bandH: 0,
        dirty: true
      };

      function invalidateRibbonTextSprite() {
        cfRibbonTextFx.dirty = true;
      }

      function ensureRibbonPixelSprite(wrapEl) {
        if (!wrapEl) return false;
        const rect = wrapEl.getBoundingClientRect();
        const wrapW = Math.round(rect.width);
        const wrapH = Math.round(rect.height);
        if (wrapW < 80 || wrapH < 60) return false;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (!cfRibbonTextFx.dirty && cfRibbonTextFx.sprite && cfRibbonTextFx.wrapW === wrapW && cfRibbonTextFx.wrapH === wrapH && cfRibbonTextFx.dpr === dpr) {
          return true;
        }
        const fengEl = $('cf-rbt-feng');
        const musicEl = $('cf-rbt-music');
        if (!fengEl || !musicEl) return false;
        const fRect = fengEl.getBoundingClientRect();
        const mRect = musicEl.getBoundingClientRect();
        if (fRect.width < 10 || mRect.width < 10) return false;

        const cs = window.getComputedStyle(fengEl);
        const fontSize = parseFloat(cs.fontSize) || 64;
        const fontWeight = cs.fontWeight || '800';
        const fontFamily = cs.fontFamily || "-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
        const pad = 22;
        const bandX = Math.max(0, Math.floor(Math.min(fRect.left, mRect.left) - rect.left - pad));
        const bandY = Math.max(0, Math.floor(Math.min(fRect.top, mRect.top) - rect.top - pad));
        const bandRight = Math.min(wrapW, Math.ceil(Math.max(fRect.right, mRect.right) - rect.left + pad));
        const bandBottom = Math.min(wrapH, Math.ceil(Math.max(fRect.bottom, mRect.bottom) - rect.top + pad));
        const bandW = Math.max(20, bandRight - bandX);
        const bandH = Math.max(20, bandBottom - bandY);

        // Step 1: Rasterize crisp smooth text at exact layout coordinates into a low-res grid to produce true optical pixel blocks!
        const blockPx = Math.max(3.6, Math.min(5.5, fontSize / 13.5));
        const lowW = Math.max(12, Math.round(bandW / blockPx));
        const lowH = Math.max(8, Math.round(bandH / blockPx));
        const lowCv = document.createElement('canvas');
        lowCv.width = lowW;
        lowCv.height = lowH;
        const lctx = lowCv.getContext('2d', { willReadFrequently: true });
        lctx.scale(lowW / bandW, lowH / bandH);
        lctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
        lctx.textAlign = 'center';
        lctx.textBaseline = 'middle';
        lctx.fillStyle = '#ffffff';
        const fx = (fRect.left + fRect.width * 0.5) - rect.left - bandX;
        const fy = (fRect.top + fRect.height * 0.5) - rect.top - bandY + fontSize * 0.03;
        const mx = (mRect.left + mRect.width * 0.5) - rect.left - bandX;
        const my = (mRect.top + mRect.height * 0.5) - rect.top - bandY + fontSize * 0.03;
        lctx.fillText('FENG', fx, fy);
        lctx.fillText('MUSIC', mx, my);

        // Quantize alpha to razor-sharp glowing pixel blocks (with subtle 1px optical cell grid for high-tech prism feel)
        const imgData = lctx.getImageData(0, 0, lowW, lowH);
        const d = imgData.data;
        const sprite = document.createElement('canvas');
        sprite.width = Math.round(bandW * dpr);
        sprite.height = Math.round(bandH * dpr);
        const sctx = sprite.getContext('2d');
        sctx.scale(dpr, dpr);
        const cellW = bandW / lowW;
        const cellH = bandH / lowH;
        const gap = Math.max(0.45, Math.min(0.85, cellW * 0.14));

        // Soft glowing highlight halo behind quantized pixel blocks
        sctx.save();
        sctx.fillStyle = 'rgba(224, 244, 255, 0.96)';
        sctx.shadowColor = 'rgba(255, 255, 255, 0.95)';
        sctx.shadowBlur = 11;
        for (let py = 0; py < lowH; py++) {
          for (let px = 0; px < lowW; px++) {
            const a = d[(py * lowW + px) * 4 + 3];
            if (a > 72) {
              sctx.fillRect(px * cellW + gap * 0.5, py * cellH + gap * 0.5, Math.max(1, cellW - gap), Math.max(1, cellH - gap));
            }
          }
        }
        sctx.restore();

        // Pure incandescent core pass for sharp readable pixel highlight over any bright/dark cover art
        sctx.fillStyle = '#ffffff';
        for (let py = 0; py < lowH; py++) {
          for (let px = 0; px < lowW; px++) {
            const a = d[(py * lowW + px) * 4 + 3];
            if (a > 72) {
              sctx.fillRect(px * cellW + gap * 0.5, py * cellH + gap * 0.5, Math.max(1, cellW - gap), Math.max(1, cellH - gap));
            }
          }
        }

        cfRibbonTextFx.sprite = sprite;
        cfRibbonTextFx.wrapW = wrapW;
        cfRibbonTextFx.wrapH = wrapH;
        cfRibbonTextFx.dpr = dpr;
        cfRibbonTextFx.bandX = bandX;
        cfRibbonTextFx.bandY = bandY;
        cfRibbonTextFx.bandW = bandW;
        cfRibbonTextFx.bandH = bandH;
        cfRibbonTextFx.dirty = false;
        return true;
      }

      function renderRibbonOverlapPixelText(cardsGeo, cardW, cardH) {
        const cv = $('cf-ribbon-text-fx');
        const wrapEl = $('cf-stage-wrap');
        if (!cv || !wrapEl) return;
        if (!isCoverFlowRibbonMode() || cfState.ribbonInspecting || !cardsGeo || !cardsGeo.length) {
          if (cv.width && cv.height) {
            const c0 = cv.getContext('2d');
            if (c0) c0.clearRect(0, 0, cv.width, cv.height);
          }
          return;
        }
        if (!ensureRibbonPixelSprite(wrapEl)) return;

        const { wrapW, wrapH, dpr, bandX, bandY, bandW, bandH, sprite } = cfRibbonTextFx;
        const targetW = Math.round(wrapW * dpr);
        const targetH = Math.round(wrapH * dpr);
        if (cv.width !== targetW || cv.height !== targetH) {
          cv.width = targetW;
          cv.height = targetH;
        }
        const ctx = cv.getContext('2d');
        if (!ctx) return;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, wrapW, wrapH);

        // Project each visible 3D card's 4 corners through exact CSS 3D matrix (T * Rz * Rx * Ry * S + perspective 1180)
        const ox = wrapW * 0.5;
        const oy = wrapH * 0.48;
        const dy0 = wrapH * 0.02;
        const P = 1180;
        const hw = cardW * 0.5;
        const hh = cardH * 0.5;
        const deg2rad = Math.PI / 180;

        ctx.save();
        ctx.beginPath();
        let anyHit = false;
        for (let i = 0; i < cardsGeo.length; i++) {
          const g = cardsGeo[i];
          if (g.opacity < 0.06) continue;
          const cy = Math.cos(g.ry * deg2rad), sy = Math.sin(g.ry * deg2rad);
          const cx = Math.cos(g.rx * deg2rad), sx = Math.sin(g.rx * deg2rad);
          const cz = Math.cos(g.rz * deg2rad), sz = Math.sin(g.rz * deg2rad);
          const sc = g.scale;
          const proj = (lx, ly) => {
            const x0 = lx * sc;
            const y0 = ly * sc;
            const x1 = x0 * cy;
            const y1 = y0;
            const z1 = -x0 * sy;
            const x2 = x1;
            const y2 = y1 * cx - z1 * sx;
            const z2 = y1 * sx + z1 * cx;
            const x3 = x2 * cz - y2 * sz;
            const y3 = x2 * sz + y2 * cz;
            const xw = x3 + g.tx;
            const yw = y3 + g.ty;
            const zw = z2 + g.tz;
            const pf = P / Math.max(80, P - zw);
            return [ox + xw * pf, oy + (yw + dy0) * pf];
          };
          const p0 = proj(-hw, -hh);
          const p1 = proj(hw, -hh);
          const p2 = proj(hw, hh);
          const p3 = proj(-hw, hh);

          // Ensure knife-edge cards (~90deg) still project a crisp >=4px highlight sliver
          let minX = Math.min(p0[0], p1[0], p2[0], p3[0]);
          let maxX = Math.max(p0[0], p1[0], p2[0], p3[0]);
          const minY = Math.min(p0[1], p1[1], p2[1], p3[1]);
          const maxY = Math.max(p0[1], p1[1], p2[1], p3[1]);
          if (maxX < bandX || minX > bandX + bandW || maxY < bandY || minY > bandY + bandH) continue;

          anyHit = true;
          if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 4.5) {
            const mxT = (p0[0] + p1[0]) * 0.5, myT = (p0[1] + p1[1]) * 0.5;
            const mxB = (p2[0] + p3[0]) * 0.5, myB = (p2[1] + p3[1]) * 0.5;
            ctx.moveTo(mxT - 2.4, myT);
            ctx.lineTo(mxT + 2.4, myT);
            ctx.lineTo(mxB + 2.4, myB);
            ctx.lineTo(mxB - 2.4, myB);
            ctx.closePath();
          } else {
            ctx.moveTo(p0[0], p0[1]);
            ctx.lineTo(p1[0], p1[1]);
            ctx.lineTo(p2[0], p2[1]);
            ctx.lineTo(p3[0], p3[1]);
            ctx.closePath();
          }
        }

        cfRibbonTextFx.lastGeo = { cardsGeo, cardW, cardH };
        if (anyHit) {
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.globalCompositeOperation = 'source-in';
          ctx.drawImage(sprite, bandX, bandY, bandW, bandH);
          if (state.diy.cfRibbonPixelShimmer !== false) {
            const nowMs = performance.now();
            const a1 = cachedAuroraColors.c1 || '#38bdf8';
            const a3 = cachedAuroraColors.c3 || '#2dd4bf';
            // 4-period seamless conveyor gradient: xStart < bandX & xEnd > bandX+bandW at ALL times -> 0% jump, 100% fluid flow!
            const period = Math.max(280, bandW * 0.92);
            const phase = ((nowMs % 9000) / 9000) * period;
            const xStart = bandX - 2 * period + phase;
            const xEnd = xStart + 4 * period;
            const grad = ctx.createLinearGradient(xStart, bandY, xEnd, bandY);
            for (let k = 0; k < 4; k++) {
              const b = k * 0.25;
              grad.addColorStop(b + 0.0000, '#ffffff');
              grad.addColorStop(b + 0.0625, a1);
              grad.addColorStop(b + 0.1250, '#ffffff');
              grad.addColorStop(b + 0.1875, a3);
            }
            grad.addColorStop(1, '#ffffff');
            ctx.globalCompositeOperation = 'source-atop';
            ctx.fillStyle = grad;
            ctx.fillRect(bandX - 4, bandY - 4, bandW + 8, bandH + 8);
          }
        }
        ctx.restore();
      }

      function pauseRibbonInspectMotionVideo(release = false) {
        const v = $('cf-ri-motion-video');
        if (!v) return;
        try { v.pause(); } catch {}
        v.classList.remove('is-ready');
        if (release) {
          v.onloadeddata = null;
          v.onplaying = null;
          v.onerror = null;
          if (v.dataset.riSrc) {
            v.dataset.riSrc = '';
            v.removeAttribute('src');
            try { v.load(); } catch {}
          }
          cfState.ribbonInspectMotionUrl = '';
          cfState.ribbonInspectMotionFallback = '';
        }
      }

      function mountRibbonInspectMotionVideo(url, fallbackUrl = '') {
        const v = $('cf-ri-motion-video');
        if (!v || !url || !cfState.ribbonInspecting) {
          pauseRibbonInspectMotionVideo(false);
          return;
        }
        if (v.dataset.riSrc !== url) {
          v.classList.remove('is-ready');
          v.dataset.riSrc = url;
          let fb = fallbackUrl || '';
          const markReady = () => {
            if (!cfState.ribbonInspecting || !state.isPlaying || document.hidden || isNowPlayingOpen()) return;
            if (v.dataset.riSrc !== url && v.dataset.riSrc !== fb) return;
            v.classList.add('is-ready');
          };
          v.onloadeddata = markReady;
          v.onplaying = markReady;
          v.onerror = () => {
            if (fb && v.dataset.riSrc !== fb) {
              const nextFb = fb;
              fb = '';
              v.dataset.riSrc = nextFb;
              v.src = nextFb;
              v.load();
              if (state.isPlaying) v.play().catch(() => {});
              return;
            }
            pauseRibbonInspectMotionVideo(true);
          };
          v.src = url;
          v.load();
        } else if (v.readyState >= 2) {
          v.classList.add('is-ready');
        }
        if (v.paused) v.play().catch(() => {});
      }

      function setRibbonProgressUI(curSec, durSec) {
        const fill = $('cf-ri-progress-fill');
        const thumb = $('cf-ri-progress-thumb');
        const curEl = $('cf-ri-time-cur');
        const durEl = $('cf-ri-time-dur');
        const wrap = $('cf-ri-progress-wrap');
        const safeDur = Number.isFinite(durSec) && durSec > 0 ? durSec : 0;
        const safeCur = safeDur > 0 ? Math.max(0, Math.min(safeDur, Number(curSec) || 0)) : 0;
        const pct = safeDur > 0 ? (safeCur / safeDur) * 100 : 0;
        if (fill) fill.style.width = `${pct.toFixed(2)}%`;
        if (thumb) thumb.style.left = `${pct.toFixed(2)}%`;
        if (curEl) curEl.textContent = typeof formatTime === 'function' ? formatTime(safeCur) : '00:00';
        if (durEl) durEl.textContent = safeDur > 0 && typeof formatTime === 'function' ? formatTime(safeDur) : '--:--';
        if (wrap) wrap.setAttribute('aria-valuenow', String(Math.round(pct)));
      }

      function syncRibbonInspectProgress() {
        if (!cfState.ribbonInspecting || cfState.ribbonInspectScrubbing) return;
        const item = cfState.items[cfState.ribbonInspectIdx];
        if (!item) return;
        const rawTrack = cfState.ribbonInspectTrackId ? state.tracks.find((t) => t.id === cfState.ribbonInspectTrackId) : null;
        const isCurrent = Boolean(state.currentTrackId && isCoverFlowItemPlaying(item));
        if (isCurrent) {
          const dur = Number.isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : (Number(rawTrack?.duration) || 0);
          const cur = Number.isFinite(audio?.currentTime) ? audio.currentTime : 0;
          setRibbonProgressUI(cur, dur);
        } else {
          setRibbonProgressUI(0, Number(rawTrack?.duration) || 0);
        }
      }

      // Mini Silk Postage-Stamp Giant Stage Canvas (Bokeh Orbs + Stardust + 3-Layer Luminous Silk Horizon Wave)
      const cfRiStageFx = {
        rafId: 0,
        phase: 0,
        orbs: [],
        smoothFront: new Array(45).fill(0.24),
        smoothBack: new Array(45).fill(0.30)
      };

      function stopRibbonInspectStageLoop() {
        if (cfRiStageFx.rafId) {
          cancelAnimationFrame(cfRiStageFx.rafId);
          cfRiStageFx.rafId = 0;
        }
      }

      function syncRibbonInspectStageLoop() {
        const shouldRun = Boolean(
          cfState.ribbonInspecting &&
          cfState.ribbonInspectFlipped &&
          !document.hidden &&
          !isNowPlayingOpen()
        );
        if (!shouldRun) {
          stopRibbonInspectStageLoop();
          return;
        }
        if (cfRiStageFx.rafId) return;

        if (!cfRiStageFx.orbs.length) {
          for (let i = 0; i < 14; i++) {
            cfRiStageFx.orbs.push({
              x: Math.random(),
              y: 0.08 + Math.random() * 0.72,
              r: i < 5 ? (16 + Math.random() * 20) : (1.1 + Math.random() * 2.1),
              vx: (Math.random() - 0.5) * 0.00055,
              vy: i < 5 ? ((Math.random() - 0.5) * 0.0004) : (-0.0004 - Math.random() * 0.00055),
              ph: Math.random() * Math.PI * 2,
              isBokeh: i < 5
            });
          }
        }

        const drawWaveLayer = (ctx, xs, ys, w, h, fillStyle, strokeStyle, strokeW, glowColor) => {
          const n = xs.length - 1;
          ctx.beginPath();
          ctx.moveTo(xs[0], ys[0]);
          for (let i = 0; i < n; i++) {
            const mx = (xs[i] + xs[i + 1]) * 0.5;
            const my = (ys[i] + ys[i + 1]) * 0.5;
            ctx.quadraticCurveTo(xs[i], ys[i], mx, my);
          }
          ctx.lineTo(xs[n], ys[n]);
          ctx.lineTo(w, h);
          ctx.lineTo(0, h);
          ctx.closePath();
          ctx.fillStyle = fillStyle;
          ctx.fill();

          if (strokeStyle) {
            ctx.save();
            ctx.shadowColor = glowColor || strokeStyle;
            ctx.shadowBlur = 10;
            ctx.beginPath();
            ctx.moveTo(xs[0], ys[0]);
            for (let i = 0; i < n; i++) {
              const mx = (xs[i] + xs[i + 1]) * 0.5;
              const my = (ys[i] + ys[i + 1]) * 0.5;
              ctx.quadraticCurveTo(xs[i], ys[i], mx, my);
            }
            ctx.lineTo(xs[n], ys[n]);
            ctx.strokeStyle = strokeStyle;
            ctx.lineWidth = strokeW;
            ctx.stroke();
            ctx.restore();
          }
        };

        const tick = () => {
          if (!cfState.ribbonInspecting || !cfState.ribbonInspectFlipped || document.hidden || isNowPlayingOpen()) {
            stopRibbonInspectStageLoop();
            return;
          }
          const cv = $('cf-ri-stage-canvas');
          if (cv && cv.clientWidth > 20 && cv.clientHeight > 20) {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const W = cv.clientWidth;
            const H = cv.clientHeight;
            const tw = Math.round(W * dpr);
            const th = Math.round(H * dpr);
            if (cv.width !== tw || cv.height !== th) {
              cv.width = tw;
              cv.height = th;
            }
            const ctx = cv.getContext('2d');
            if (ctx) {
              ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
              ctx.clearRect(0, 0, W, H);
              const playing = Boolean(state.isPlaying);
              cfRiStageFx.phase += playing ? 0.032 : 0.01;
              const c1 = cachedAuroraColors.c1 || '#ef4444';
              const c2 = cachedAuroraColors.c2 || '#991b1b';
              const c3 = cachedAuroraColors.c3 || '#fb7185';

              // 1. Bokeh rings & drifting micro-stardust
              for (let i = 0; i < cfRiStageFx.orbs.length; i++) {
                const o = cfRiStageFx.orbs[i];
                o.x += o.vx * (playing ? 1.2 : 0.45);
                o.y += o.vy * (playing ? 1.2 : 0.45);
                if (o.x < -0.05) o.x = 1.05;
                if (o.x > 1.05) o.x = -0.05;
                if (o.y < -0.05) o.y = 0.85;
                if (o.y > 0.90) o.y = 0.05;
                const px = o.x * W;
                const py = o.y * H;
                const pulse = 0.55 + 0.45 * Math.sin(cfRiStageFx.phase * 0.9 + o.ph);
                if (o.isBokeh) {
                  const g = ctx.createRadialGradient(px, py, o.r * 0.15, px, py, o.r);
                  g.addColorStop(0, 'rgba(255,255,255,0.02)');
                  g.addColorStop(0.65, c1);
                  g.addColorStop(1, 'rgba(255,255,255,0)');
                  ctx.save();
                  ctx.globalAlpha = 0.18 * pulse;
                  ctx.fillStyle = g;
                  ctx.beginPath();
                  ctx.arc(px, py, o.r, 0, Math.PI * 2);
                  ctx.fill();
                  ctx.restore();
                } else {
                  ctx.save();
                  ctx.globalAlpha = 0.48 * pulse;
                  ctx.fillStyle = '#ffffff';
                  ctx.beginPath();
                  ctx.arc(px, py, o.r, 0, Math.PI * 2);
                  ctx.fill();
                  ctx.restore();
                }
              }

              // 2. Signature 3-Layer Luminous Silk Horizon Wave at bottom
              const pts = 44;
              const waveH = Math.min(72, H * 0.32);
              const ampScale = playing ? 1 : 0.28;
              const beat = playing ? (0.86 + 0.24 * Math.pow(0.5 + 0.5 * Math.sin(cfRiStageFx.phase * 1.05), 2)) : 0.42;
              const xs = new Array(pts + 1);
              const ysBack = new Array(pts + 1);
              const ysMid = new Array(pts + 1);
              const ysFront = new Array(pts + 1);

              for (let i = 0; i <= pts; i++) {
                const t = i / pts;
                const env = 0.26 + 0.74 * Math.pow(Math.sin(t * Math.PI), 0.78);
                const w1 = Math.sin(t * 5.8 + cfRiStageFx.phase * 0.85);
                const w2 = Math.sin(t * 9.8 - cfRiStageFx.phase * 1.02);
                const w3 = Math.sin(t * 4.0 - cfRiStageFx.phase * 0.52);
                const tFront = (0.24 + 0.42 * (0.5 + 0.5 * w1) + 0.34 * (0.5 + 0.5 * w2)) * beat;
                const tBack = (0.30 + 0.46 * (0.5 + 0.5 * w3) + 0.24 * (0.5 + 0.5 * w1)) * beat;
                cfRiStageFx.smoothFront[i] += (tFront - cfRiStageFx.smoothFront[i]) * 0.1;
                cfRiStageFx.smoothBack[i] += (tBack - cfRiStageFx.smoothBack[i]) * 0.08;
                xs[i] = t * W;
                ysBack[i] = H - (8 + env * cfRiStageFx.smoothBack[i] * ampScale * waveH * 0.92);
                ysMid[i] = H - (6 + env * (cfRiStageFx.smoothFront[i] * 0.7 + cfRiStageFx.smoothBack[i] * 0.3) * ampScale * waveH * 0.68);
                ysFront[i] = H - (4 + env * cfRiStageFx.smoothFront[i] * ampScale * waveH * 0.46);
              }

              const backGrad = ctx.createLinearGradient(0, H - waveH, W, H);
              backGrad.addColorStop(0, c2);
              backGrad.addColorStop(0.5, c1);
              backGrad.addColorStop(1, c3);
              ctx.save();
              ctx.globalAlpha = 0.44;
              drawWaveLayer(ctx, xs, ysBack, W, H, backGrad, c1, 1.4, c1);
              ctx.restore();

              const midGrad = ctx.createLinearGradient(0, H - waveH * 0.8, 0, H);
              midGrad.addColorStop(0, 'rgba(255,255,255,0.34)');
              midGrad.addColorStop(1, 'rgba(255,255,255,0.03)');
              drawWaveLayer(ctx, xs, ysMid, W, H, midGrad, c1, 1.5, c1);

              const frontGrad = ctx.createLinearGradient(0, H - waveH * 0.6, 0, H);
              frontGrad.addColorStop(0, 'rgba(255,255,255,0.48)');
              frontGrad.addColorStop(1, 'rgba(255,255,255,0.04)');
              drawWaveLayer(ctx, xs, ysFront, W, H, frontGrad, 'rgba(255,255,255,0.95)', 1.8, 'rgba(255,255,255,0.82)');
            }
          }
          cfRiStageFx.rafId = requestAnimationFrame(tick);
        };
        cfRiStageFx.rafId = requestAnimationFrame(tick);
      }

      function renderRibbonInspectLyricsList(lines, trackId, activeIdx = -1) {
        const cleanLines = Array.isArray(lines) ? lines.filter((l) => l && String(l.text || '').trim()) : [];
        cfState.ribbonInspectLrcLines = cleanLines;

        const idx = activeIdx >= 0 ? Math.min(cleanLines.length - 1, activeIdx) : 0;
        const curLine = cleanLines[idx]?.text ? String(cleanLines[idx].text).trim() : '';
        const nextLine = cleanLines[idx + 1]?.text ? String(cleanLines[idx + 1].text).trim() : '';

        // 1. Update Front Face 2-line Mini Lyric Box (Screenshot 3 style)
        const mini1 = $('cf-ri-mini-lrc-1');
        const mini2 = $('cf-ri-mini-lrc-2');
        if (mini1) mini1.textContent = curLine || '暂无同步歌词';
        if (mini2) mini2.textContent = nextLine || (curLine ? '轻触翻转进入巨幕舞台' : '轻触翻转查看邮票舞台');

        // 2. Update Back Face Giant Kinetic Stage Lyric (Screenshot 4 style via tokenizeStageLyric)
        const stageEl = $('cf-ri-stage-lyric');
        if (!stageEl) return;
        const item = cfState.items[cfState.ribbonInspectIdx];
        const fallbackTitle = item?.title || item?.name || 'FENG MUSIC';
        const displayText = curLine || fallbackTitle;
        const stageKey = `${trackId}|${displayText}`;
        if (cfState.ribbonInspectStageTextKey !== stageKey) {
          cfState.ribbonInspectStageTextKey = stageKey;
          const tokens = typeof tokenizeStageLyric === 'function' ? tokenizeStageLyric(displayText) : [displayText];
          const lastIdx = tokens.length - 1;
          stageEl.innerHTML = tokens.map((tok, i) => {
            const isEm = i === lastIdx || (tokens.length >= 4 && i === Math.floor(tokens.length * 0.6));
            const delay = Math.min(420, i * 68);
            const wy = (i % 2 === 0 ? -2 : 2.5);
            return `<span class="stage-word${isEm ? ' stage-word-em' : ''}" style="--wd:${delay}ms;--wy:${wy}px;">${escapeHtml(tok)}</span>`;
          }).join('');
        }
      }

      function loadRibbonInspectLyricsForItem(item) {
        if (!item) return;
        const tid = item.trackId || (Array.isArray(item.trackIds) ? item.trackIds[0] : '');
        const rawTrack = tid ? state.tracks.find((t) => t.id === tid) : null;
        if (!rawTrack) {
          renderRibbonInspectLyricsList([], tid || '', -1);
          return;
        }
        // If this is the currently playing track, reuse live state.parsedLyrics directly!
        if (state.currentTrackId && rawTrack.id === state.currentTrackId && Array.isArray(state.parsedLyrics) && state.parsedLyrics.length) {
          cfState.ribbonInspectLrcTrackId = rawTrack.id;
          renderRibbonInspectLyricsList(state.parsedLyrics, rawTrack.id, state.activeLyricIdx);
          return;
        }
        cfState.ribbonInspectLrcTrackId = rawTrack.id;
        cfState.ribbonInspectStageTextKey = '';
        cfState.ribbonInspectLrcLines = [];
        const seq = ++cfState.ribbonInspectLrcSeq;
        const display = getTrackDisplay(rawTrack);
        const render = (data) => {
          const lines = parseLrcText(data.lrc, data.tlyric, data.romalrc, data.ylrc);
          renderRibbonInspectLyricsList(lines, tid, lines.length ? 0 : -1);
        };
        render(display);
        if (display.lrc || display.ylrc || state.customLyrics[tid] !== undefined ||
            !hasOnlineSources() || typeof OnlineBridge.fetchTrackLyrics !== 'function') return;
        (async () => {
          try {
            const bundle = await OnlineBridge.fetchTrackLyrics(rawTrack);
            if (!bundle || seq !== cfState.ribbonInspectLrcSeq || !cfState.ribbonInspecting ||
                cfState.ribbonInspectLrcTrackId !== tid || state.currentTrackId === tid ||
                state.customLyrics[tid] !== undefined) return;
            render(typeof bundle === 'string' ? { lrc: bundle } : bundle);
          } catch {}
        })();
      }

      function syncRibbonInspectDynamicState() {
        const modal = $('cf-ribbon-inspect');
        if (!modal || !cfState.ribbonInspecting) return;
        const item = cfState.items[cfState.ribbonInspectIdx];
        if (!item) return;

        const isPlayingThis = Boolean(state.isPlaying && isCoverFlowItemPlaying(item));
        modal.classList.toggle('is-item-playing', isPlayingThis);

        const playIc = $('cf-ri-play-icon');
        const pauseIc = $('cf-ri-pause-icon');
        if (playIc && pauseIc) {
          playIc.classList.toggle('hidden', isPlayingThis);
          pauseIc.classList.toggle('hidden', !isPlayingThis);
        }

        syncRibbonInspectProgress();
        syncRibbonInspectStageLoop();

        // Sync front 2-line mini lyrics & back giant kinetic stage lyric
        if (state.currentTrackId && isCoverFlowItemPlaying(item) && Array.isArray(state.parsedLyrics) && state.parsedLyrics.length) {
          cfState.ribbonInspectLrcTrackId = state.currentTrackId;
          renderRibbonInspectLyricsList(state.parsedLyrics, state.currentTrackId, state.activeLyricIdx);
        }

        // Fixed Landscape Motion-Poster style: always play dynamic motion cover when available & playing
        const canMotion = Boolean(
          isPlayingThis &&
          state.currentTrackId &&
          !document.hidden &&
          !isNowPlayingOpen()
        );
        if (!canMotion) {
          pauseRibbonInspectMotionVideo(false);
          return;
        }
        const tid = state.currentTrackId;
        if (typeof motionPosterState !== 'undefined' && motionPosterState.activeTrackId === tid) {
          const u = motionPosterState.activeSquareUrl || motionPosterState.activeVideoUrl || '';
          const fb = motionPosterState.activeFallbackUrl || '';
          if (u) { mountRibbonInspectMotionVideo(u, fb); return; }
        }
        if (cfMotionCoverState.cacheTrackId === tid && cfMotionCoverState.cacheUrl) {
          mountRibbonInspectMotionVideo(cfMotionCoverState.cacheUrl, cfMotionCoverState.cacheFallback || '');
          return;
        }
        if (cfState.ribbonInspectMotionUrl && cfState.ribbonInspectTrackId === tid) {
          mountRibbonInspectMotionVideo(cfState.ribbonInspectMotionUrl, cfState.ribbonInspectMotionFallback || '');
          return;
        }
        if (state.diy.autoAppleMotion !== false && typeof lookupMultiPlatformMotionCover === 'function') {
          const rawTrack = state.tracks.find((t) => t.id === tid);
          const dispTrack = rawTrack ? getTrackDisplay(rawTrack) : null;
          if (!rawTrack) return;
          const seq = ++cfState.ribbonInspectReqSeq;
          lookupMultiPlatformMotionCover(rawTrack, dispTrack).then((playback) => {
            if (seq !== cfState.ribbonInspectReqSeq || !cfState.ribbonInspecting || state.currentTrackId !== tid || !state.isPlaying) return;
            const u = playback && (playback.mp4Square || playback.primaryUrl) || '';
            const fb = playback ? (playback.fallbackUrl || playback.primaryUrl || '') : '';
            if (u) {
              cfState.ribbonInspectMotionUrl = u;
              cfState.ribbonInspectMotionFallback = fb !== u ? fb : '';
              mountRibbonInspectMotionVideo(u, cfState.ribbonInspectMotionFallback);
            }
          }).catch(() => {});
        }
      }

      function populateRibbonInspectCard(itemIdx) {
        const idx = cfNormalizeIdx(itemIdx);
        const item = cfState.items[idx];
        if (!item) return false;
        cfState.ribbonInspectIdx = idx;
        cfState.ribbonInspectTrackId = item.trackId || (item.trackIds && item.trackIds[0]) || '';

        const rawTrack = cfState.ribbonInspectTrackId ? state.tracks.find((t) => t.id === cfState.ribbonInspectTrackId) : null;
        const disp = rawTrack ? getTrackDisplay(rawTrack) : null;
        const title = item.title || item.name || disp?.title || '未知曲目';
        const artistBase = disp?.artist || item.sub || 'FENG MUSIC';
        const albumName = disp?.album && disp.album !== '未知专辑' ? disp.album : '';
        const subtitle = albumName && artistBase !== albumName ? `${artistBase} · ${albumName}` : artistBase;

        const coverRaw = item.cover || disp?.cover || DEFAULT_APP_COVER;
        const hiCover = typeof upgradeCoverUrlForMotion === 'function' ? upgradeCoverUrlForMotion(coverRaw) : coverRaw;
        const coverImg = $('cf-ri-cover');
        if (coverImg) coverImg.src = hiCover || DEFAULT_APP_COVER;
        const stampImg = $('cf-ri-stamp-cover');
        if (stampImg) stampImg.src = hiCover || DEFAULT_APP_COVER;

        const setTxt = (id, v) => { const el = $(id); if (el) el.textContent = v; };
        setTxt('cf-ri-card-title', title);
        setTxt('cf-ri-card-artist', subtitle);
        setTxt('cf-ri-back-title', title);
        setTxt('cf-ri-back-artist', subtitle);

        if (coverRaw !== cfState.lastBgCover) {
          cfState.lastBgCover = coverRaw;
          sampleCoverFlowAccent(coverRaw);
        }
        cfState.ribbonInspectStageTextKey = '';
        loadRibbonInspectLyricsForItem(item);
        syncRibbonInspectDynamicState();
        return true;
      }

      async function stepRibbonInspectTrack(delta) {
        if (!cfState.ribbonInspecting || !cfState.items.length) return;
        const nextIdx = cfNormalizeIdx(cfState.ribbonInspectIdx + delta);
        const scene = $('cf-ri-scene');
        const swapCls = delta >= 0 ? 'is-swapping-next' : 'is-swapping-prev';
        const enterCls = delta >= 0 ? 'is-entering-next' : 'is-entering-prev';
        cfHaptic(8);
        pauseRibbonInspectMotionVideo(true);
        if (scene) {
          scene.classList.remove('is-swapping', 'is-swapping-next', 'is-swapping-prev', 'is-entering-next', 'is-entering-prev');
          scene.classList.add(swapCls);
        }
        setTimeout(async () => {
          if (!cfState.ribbonInspecting) return;
          populateRibbonInspectCard(nextIdx);
          if (scene) {
            scene.classList.remove(swapCls);
            scene.classList.add(enterCls);
            void scene.offsetWidth;
            scene.classList.remove(enterCls);
          }
          await playCoverFlowItemAtIndex(nextIdx);
          syncRibbonInspectDynamicState();
        }, 125);
      }

      function resetRibbonInspectTilt() {
        const tiltEl = $('cf-ri-tilt');
        if (tiltEl) {
          tiltEl.classList.remove('is-tilting');
          tiltEl.style.transform = 'rotateY(0deg) rotateX(0deg)';
          tiltEl.style.setProperty('--ri-gx', '72%');
          tiltEl.style.setProperty('--ri-gy', '22%');
          tiltEl.style.setProperty('--ri-glare-op', '0.24');
        }
      }

      function triggerRibbonFlipFlash() {
        const flashEl = $('cf-ri-flip-flash');
        if (!flashEl) return;
        flashEl.classList.remove('is-flashing');
        void flashEl.offsetWidth;
        flashEl.classList.add('is-flashing');
      }

      function toggleRibbonInspectFlip() {
        if (!cfState.ribbonInspecting) return;
        cfState.ribbonInspectFlipped = !cfState.ribbonInspectFlipped;
        const cardEl = $('cf-ri-card');
        if (cardEl) cardEl.classList.toggle('is-flipped', cfState.ribbonInspectFlipped);
        triggerRibbonFlipFlash();
        cfHaptic(8);
        if (cfState.ribbonInspectFlipped) {
          const item = cfState.items[cfState.ribbonInspectIdx];
          if (item) loadRibbonInspectLyricsForItem(item);
        }
        syncRibbonInspectDynamicState();
      }

      function resetRibbonCardFlipImmediate(cardEl) {
        if (!cardEl) return;
        cardEl.classList.add('no-flip-anim');
        cardEl.classList.remove('is-flipped');
        void cardEl.offsetWidth;
        cardEl.classList.remove('no-flip-anim');
      }

      function applyRibbonInspectOrigin(scene, sourceCardEl) {
        if (!scene) return;
        let fromX = 0;
        let fromY = -48;
        let fromRz = -8;
        let fromRy = -22;
        if (sourceCardEl && typeof sourceCardEl.getBoundingClientRect === 'function') {
          const r = sourceCardEl.getBoundingClientRect();
          if (r.width > 4 && r.height > 4) {
            const vw = window.innerWidth || 844;
            const vh = window.innerHeight || 390;
            const rawX = (r.left + r.width * 0.5) - vw * 0.5;
            const rawY = (r.top + r.height * 0.5) - vh * 0.54;
            fromX = Math.max(-210, Math.min(210, rawX * 0.68));
            fromY = Math.max(-115, Math.min(72, rawY * 0.72));
            fromRz = Math.max(-14, Math.min(14, (fromX / 210) * 11));
            fromRy = fromX > 36 ? 26 : -22;
          }
        }
        scene.style.setProperty('--ri-from-x', `${fromX.toFixed(1)}px`);
        scene.style.setProperty('--ri-from-y', `${fromY.toFixed(1)}px`);
        scene.style.setProperty('--ri-from-rz', `${fromRz.toFixed(1)}deg`);
        scene.style.setProperty('--ri-from-ry', `${fromRy.toFixed(1)}deg`);
      }

      function openRibbonInspect(itemIdx, sourceCardEl = null) {
        if (!isCoverFlowRibbonMode() || !cfState.items.length) return;
        const idx = cfNormalizeIdx(itemIdx);
        const tappedItem = cfState.items[idx];
        if (tappedItem && (tappedItem.kind === 'album' || tappedItem.kind === 'artist')) {
          openCoverFlowGroupFlip(tappedItem, sourceCardEl, idx);
          return;
        }
        const cfEl = $('lib-coverflow');
        const modal = $('cf-ribbon-inspect');
        const scene = $('cf-ri-scene');
        const cardEl = $('cf-ri-card');
        if (!cfEl || !modal) return;

        closeCoverFlowRadialFans();
        closeCoverFlowSearch();
        if (typeof stopCoverFlowLyricFx === 'function') stopCoverFlowLyricFx();
        cfHaptic(9);

        if (cfState.ribbonInspectCloseTimer) {
          clearTimeout(cfState.ribbonInspectCloseTimer);
          cfState.ribbonInspectCloseTimer = 0;
        }
        cfState.ribbonInspectAnimSeq = (cfState.ribbonInspectAnimSeq || 0) + 1;
        cfState.ribbonInspectClosing = false;
        cfEl.classList.remove('cf-ribbon-closing');
        if (scene) scene.classList.remove('is-closing', 'is-swapping-next', 'is-swapping-prev', 'is-entering-next', 'is-entering-prev');

        if (cfState.ribbonInspecting && cfState.ribbonInspectIdx === idx) {
          toggleRibbonInspectFlip();
          return;
        }

        if (cfState.ribbonInspecting && scene) {
          scene.classList.add('is-swapping');
          pauseRibbonInspectMotionVideo(true);
          setTimeout(() => {
            if (!cfState.ribbonInspecting) return;
            cfState.ribbonInspectFlipped = false;
            resetRibbonCardFlipImmediate(cardEl);
            resetRibbonInspectTilt();
            populateRibbonInspectCard(idx);
            scene.classList.remove('is-swapping');
          }, 125);
          return;
        }

        cfState.ribbonInspecting = true;
        cfState.ribbonInspectFlipped = false;
        if (typeof syncCoverFlowWordExitDriver === 'function') syncCoverFlowWordExitDriver();
        resetRibbonCardFlipImmediate(cardEl);
        resetRibbonInspectTilt();
        applyRibbonInspectOrigin(scene, sourceCardEl);
        populateRibbonInspectCard(idx);
        modal.setAttribute('aria-hidden', 'false');
        if (scene) void scene.offsetWidth;
        cfEl.classList.add('cf-ribbon-inspecting');
        renderRibbonOverlapPixelText([], 0, 0);
        syncRibbonCruiseLoop();
      }

      function closeRibbonInspect(immediate = false) {
        const cfEl = $('lib-coverflow');
        const modal = $('cf-ribbon-inspect');
        const scene = $('cf-ri-scene');
        const cardEl = $('cf-ri-card');
        if (cfState.ribbonInspectCloseTimer) {
          clearTimeout(cfState.ribbonInspectCloseTimer);
          cfState.ribbonInspectCloseTimer = 0;
        }
        const seq = ++cfState.ribbonInspectAnimSeq;
        const wasOpen = cfState.ribbonInspecting || cfState.ribbonInspectClosing;
        cfState.ribbonInspecting = false;
        cfState.ribbonInspectScrubbing = false;
        stopRibbonInspectStageLoop();
        pauseRibbonInspectMotionVideo(true);
        resetRibbonInspectTilt();

        const finalize = (resumeLoops) => {
          cfState.ribbonInspectClosing = false;
          cfState.ribbonInspectIdx = -1;
          cfState.ribbonInspectFlipped = false;
          resetRibbonCardFlipImmediate(cardEl);
          if (scene) scene.classList.remove('is-closing', 'is-swapping', 'is-swapping-next', 'is-swapping-prev', 'is-entering-next', 'is-entering-prev');
          if (modal) {
            modal.setAttribute('aria-hidden', 'true');
            modal.classList.remove('is-item-playing');
          }
          if (cfEl) cfEl.classList.remove('cf-ribbon-inspecting', 'cf-ribbon-closing');
          if (typeof cfWordExitState !== 'undefined') cfWordExitState.lastTime = null;
          if (resumeLoops) {
            if (typeof syncCoverFlowWordExitDriver === 'function') syncCoverFlowWordExitDriver();
            paintCoverFlow();
            syncRibbonCruiseLoop();
          }
        };

        if (immediate || !wasOpen || !cfEl || !scene) {
          finalize(!immediate && wasOpen);
          return;
        }

        cfState.ribbonInspectClosing = true;
        cfHaptic(6);
        scene.classList.add('is-closing');
        cfEl.classList.add('cf-ribbon-closing');
        cfEl.classList.remove('cf-ribbon-inspecting');
        paintCoverFlow();
        cfState.ribbonInspectCloseTimer = setTimeout(() => {
          cfState.ribbonInspectCloseTimer = 0;
          if (seq !== cfState.ribbonInspectAnimSeq) return;
          finalize(true);
        }, 350);
      }

      function syncRibbonCruiseLoop() {
        const cfEl = $('lib-coverflow');
        const shouldCruise = Boolean(
          isCoverFlowRibbonMode() &&
          cfState.items.length >= 2 &&
          cfEl &&
          !cfEl.classList.contains('hidden') &&
          state.activeView === 'library' &&
          state.libViewMode === 'coverflow' &&
          !document.hidden &&
          !isNowPlayingOpen() &&
          !hasOpenSheetOrModal() &&
          !cfState.stageDragging &&
          !cfState.wheelScrubbing &&
          !cfState.starDragging &&
          !cfState.libArcDragging &&
          !cfState.groupFlipOpen &&
          !cfState.groupFlipClosing &&
          !cfState.rafId
        );
        if (!shouldCruise) {
          stopRibbonCruiseLoop();
          return;
        }
        if (cfState.ribbonCruiseRaf) return;
        const targetSpeed = 0.24; // cards/sec serene Launch-Week museum cruise
        const tick = (ts) => {
          const root = $('lib-coverflow');
          if (
            !isCoverFlowRibbonMode() ||
            cfState.items.length < 2 ||
            !root ||
            root.classList.contains('hidden') ||
            state.activeView !== 'library' ||
            state.libViewMode !== 'coverflow' ||
            document.hidden ||
            isNowPlayingOpen() ||
            hasOpenSheetOrModal() ||
            cfState.stageDragging ||
            cfState.wheelScrubbing ||
            cfState.starDragging ||
            cfState.libArcDragging ||
            cfState.groupFlipOpen ||
            cfState.groupFlipClosing ||
            cfState.rafId
          ) {
            stopRibbonCruiseLoop();
            return;
          }
          if (!cfState.ribbonCruiseLastTs) cfState.ribbonCruiseLastTs = ts;
          const dt = Math.min(0.05, Math.max(0.004, (ts - cfState.ribbonCruiseLastTs) / 1000));
          cfState.ribbonCruiseLastTs = ts;
          if (ts >= (cfState.ribbonCruiseResumeAt || 0)) {
            cfState.ribbonCruiseSpeed += (targetSpeed - cfState.ribbonCruiseSpeed) * Math.min(1, dt * 1.6);
            if (cfState.ribbonCruiseSpeed > 0.002) {
              const nextPos = cfState.pos + cfState.ribbonCruiseSpeed * dt;
              cfState.pos = cfState.items.length >= 4
                ? cfWrapRibbonPos(nextPos)
                : (nextPos >= cfState.items.length - 1 ? 0 : nextPos);
              paintCoverFlow(true);
            }
          } else if (state.diy.cfRibbonPixelShimmer !== false && !cfState.ribbonInspecting && cfRibbonTextFx.lastGeo) {
            // Smooth 60fps pure-canvas shimmer flow while cards pause (zero DOM churn!)
            renderRibbonOverlapPixelText(cfRibbonTextFx.lastGeo.cardsGeo, cfRibbonTextFx.lastGeo.cardW, cfRibbonTextFx.lastGeo.cardH);
          }
          cfState.ribbonCruiseRaf = requestAnimationFrame(tick);
        };
        cfState.ribbonCruiseRaf = requestAnimationFrame(tick);
      }

      function paintCoverFlow(fromCruise = false) {
        const cfEl = $('lib-coverflow');
        if (!cfEl || cfEl.classList.contains('hidden')) return;
        const total = cfState.items.length;
        const emptyEl = $('cf-empty-overlay');
        if (emptyEl) {
          emptyEl.classList.toggle('hidden', total > 0);
          if (!total) {
            const tab = getActiveCoverFlowTab();
            const et = $('cf-empty-title');
            const ed = $('cf-empty-desc');
            if (et) et.textContent = tab === 'playlists' ? '暂无歌单' : state.cfPlaylistId ? '该歌单暂无歌曲' : '曲库空空如也';
            if (ed) ed.textContent = tab === 'playlists' ? '在歌单页创建歌单或登录云曲库即可在此漫游' : '导入本地音乐或登录云曲库，即可在 iPod 音乐流中沉浸漫游';
          }
        }
        if (!total) {
          stopRibbonCruiseLoop();
          if (cfState.ribbonInspecting) closeRibbonInspect(true);
          cfState.pool.forEach((s) => { s.el.style.display = 'none'; });
          updateCoverFlowMeta(-1);
          syncCoverFlowNowPlaying();
          return;
        }

        if (!fromCruise) syncCoverFlowDiyClasses();
        const isLandscape = isCoverFlowLandscape();
        const isRibbonMode = isCoverFlowRibbonMode();
        if (!isRibbonMode && (cfState.ribbonInspecting || cfState.ribbonInspectClosing)) closeRibbonInspect(true);
        if (cfState.lastWasRibbon && !isRibbonMode) {
          stopRibbonCruiseLoop();
          stopCoverFlowAnim();
          snapCoverFlowCenterIfIdle(true);
        }
        cfState.lastWasRibbon = isRibbonMode;
        if (!isRibbonMode) {
          stopRibbonCruiseLoop();
          snapCoverFlowCenterIfIdle(false);
        }
        ensureCoverFlowPool(isRibbonMode ? 11 : 6);

        const vw = cfState._vw || window.innerWidth || 390;
        const vh = cfState._vh || window.innerHeight || 844;
        const cardSize = Math.max(146, Math.min(isLandscape ? 204 : 248, isLandscape ? vh * 0.45 : vw * 0.52));
        const baseSpread = isLandscape ? cardSize * 0.84 : cardSize * 0.78;
        const stepSpread = isLandscape ? cardSize * 0.34 : cardSize * 0.28;
        const ribbonW = Math.max(84, Math.min(132, vh * 0.235));
        const ribbonH = Math.max(130, Math.min(204, vh * 0.375));
        const ribbonStep = Math.max(38, Math.min(ribbonW * 0.56, vw / 16.4));
        const wrapRibbon = isRibbonMode && total >= 4;
        const rawCenter = Math.round(cfState.pos);
        const centerIdx = wrapRibbon
          ? ((rawCenter % total) + total) % total
          : Math.max(0, Math.min(total - 1, rawCenter));
        const radius = cfState.poolRadius;

        const centerChanged = centerIdx !== cfState.lastIntIdx;
        if (centerChanged) {
          if (cfState.lastIntIdx >= 0 && !fromCruise && (cfState.stageDragging || cfState.wheelScrubbing || cfState.starDragging)) {
            cfHaptic(5);
            if (cfState.wheelScrubbing || cfState.starDragging) {
              const curIt = cfState.items[centerIdx];
              if (curIt) showCoverFlowScrubHud(`${centerIdx + 1} / ${total} · ${curIt.title || curIt.name || ''}`);
            }
          }
          cfState.lastIntIdx = centerIdx;
          if (!state.cfPlaylistId) {
            cfState.posByTab[getActiveCoverFlowTab()] = centerIdx;
          }
        }

        const fadeStart = isLandscape ? 5.25 : 4.2;
        const poolLen = cfState.pool.length;
        if (!cfState._usedArr || cfState._usedArr.length !== poolLen) {
          cfState._usedArr = new Uint8Array(poolLen);
        } else {
          cfState._usedArr.fill(0);
        }
        const usedArr = cfState._usedArr;
        const ribbonOverlapGeo = isRibbonMode && !cfState.ribbonInspecting ? [] : null;

        for (let offsetSlot = -radius; offsetSlot <= radius; offsetSlot++) {
          const rawIdx = (wrapRibbon ? rawCenter : centerIdx) + offsetSlot;
          if (!wrapRibbon && (rawIdx < 0 || rawIdx >= total)) continue;
          const itemIdx = wrapRibbon ? ((rawIdx % total) + total) % total : rawIdx;

          // Stable modulo ring-buffer slot binding keyed by rawIdx so wrapped playlists never collide on slots
          const slotIdx = ((rawIdx % poolLen) + poolLen) % poolLen;
          const slot = cfState.pool[slotIdx];
          const item = cfState.items[itemIdx];
          const d = rawIdx - cfState.pos;
          const abs = Math.abs(d);
          const sign = d === 0 ? 0 : (d > 0 ? 1 : -1);

          let tx, ty, tz, rx = 0, ry, rz = 0, scale, opacity, dimAlpha, zIndex;
          let sheenOp = 0;
          let bloomOp = 0;

          if (isRibbonMode) {
            // Launch Week 16 Helical Double-Sided Prism Deck:
            // Left front covers -> right-center 90deg grazing knife-edge specular flash -> right horizontally mirrored covers!
            tx = d * ribbonStep;
            const u = tx / Math.max(220, vw * 0.5);
            const absU = Math.abs(u);
            opacity = absU > 1.08 ? Math.max(0, 1 - (absU - 1.08) / 0.22) : 1;
            if (opacity <= 0.005) continue;
            ty = Math.min(28, u * u * 16);
            tz = 34 - u * u * 36 + d * 4.2;
            ry = 62 + u * 78;
            rz = 9 + u * u * 17 + Math.max(0, u) * 5;
            rx = -u * 13;
            scale = 1.04 - Math.min(0.16, absU * 0.14);
            const glare = Math.max(0, 1 - Math.abs(ry - 88) / 26);
            sheenOp = glare * glare * 0.90;
            const knife = Math.max(0, 1 - Math.abs(ry - 90) / 14);
            bloomOp = Math.pow(knife, 2.3) * 0.96;
            dimAlpha = Math.max(0, Math.min(0.42, absU * 0.25 - glare * 0.34));
            zIndex = 50 - Math.round(abs * 2);
            if (ribbonOverlapGeo) ribbonOverlapGeo.push({ tx, ty, tz, rx, ry, rz, scale, opacity });
          } else {
            // Classic Apple iPod Touch 3D Cover Flow perspective curve (hero dead-front, side stacks angled sharply inward)
            opacity = abs > fadeStart ? Math.max(0, 1 - (abs - fadeStart) / 0.8) : 1;
            if (opacity <= 0.005) continue;
            const easeNear = Math.min(1, abs);
            const beyond = Math.max(0, abs - 1);
            tx = sign * (easeNear * baseSpread + beyond * stepSpread);
            ty = 0;
            tz = (1 - easeNear) * 96 - easeNear * 72 - beyond * (isLandscape ? 14 : 18);
            ry = -sign * easeNear * (isLandscape ? 65 : 67);
            scale = (isLandscape ? 1.09 : 1.07) - easeNear * (isLandscape ? 0.24 : 0.22) - beyond * (isLandscape ? 0.018 : 0.022);
            dimAlpha = abs < 0.08 ? 0 : Math.min(0.62, 0.12 + abs * (isLandscape ? 0.085 : 0.11));
            zIndex = 40 - Math.round(abs * 6);
          }

          usedArr[slotIdx] = 1;
          if (!slot._vis) {
            slot._vis = true;
            slot.el.style.display = 'block';
          }
          if (slot._cfIdx !== itemIdx) {
            slot._cfIdx = itemIdx;
            slot.el.dataset.cfIdx = String(itemIdx);
          }
          if (slot._z !== zIndex) {
            slot._z = zIndex;
            slot.el.style.zIndex = String(zIndex);
          }
          const opStr = opacity >= 0.998 ? '1' : opacity.toFixed(3);
          if (slot._op !== opStr) {
            slot._op = opStr;
            slot.el.style.opacity = opStr;
          }
          slot.el.style.transform = isRibbonMode
            ? `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, ${tz.toFixed(1)}px) rotateZ(${rz.toFixed(2)}deg) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${scale.toFixed(3)})`
            : `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, ${tz.toFixed(1)}px) rotateY(${ry.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
          const dimStr = dimAlpha <= 0.002 ? '0' : dimAlpha.toFixed(2);
          if (slot._dim !== dimStr) {
            slot._dim = dimStr;
            slot.dimEl.style.opacity = dimStr;
            if (slot.backDimEl) slot.backDimEl.style.opacity = dimStr;
          }
          if (isRibbonMode) {
            const shStr = sheenOp <= 0.005 ? '0' : sheenOp.toFixed(2);
            if (slot._sheen !== shStr) {
              slot._sheen = shStr;
              if (slot.specFrontEl) slot.specFrontEl.style.opacity = shStr;
              if (slot.specBackEl) slot.specBackEl.style.opacity = shStr;
            }
            const blStr = bloomOp <= 0.005 ? '0' : bloomOp.toFixed(2);
            if (slot._bloom !== blStr) {
              slot._bloom = blStr;
              if (slot.bloomEl) slot.bloomEl.style.opacity = blStr;
            }
          }
          const isFoc = abs < 0.36;
          if (slot._focused !== isFoc) {
            slot._focused = isFoc;
            slot.el.classList.toggle('is-focused', isFoc);
          }

          const badgeText = item.badge || '';
          if (slot.lastBadge !== badgeText) {
            slot.lastBadge = badgeText;
            slot.badgeEl.textContent = badgeText;
            slot.el.classList.toggle('has-kind-badge', Boolean(badgeText));
          }

          const thumb = getCoverFlowThumbUrl(item.cover || DEFAULT_APP_COVER);
          if (slot.lastCover !== thumb || slot.lastItemIdx !== itemIdx) {
            slot.lastItemIdx = itemIdx;
            if (slot.lastCover !== thumb) {
              slot.lastCover = thumb;
              const token = ++cfState.imgReqSeq;
              slot.reqToken = token;
              const isCached = cfState.loadedThumbs.has(thumb) || thumb.startsWith('data:') || thumb.startsWith('blob:') || thumb.startsWith('./') || thumb.startsWith('/');
              if (!isCached) {
                // Prevent stale bitmap from previous song from showing during fast turbo-scrubbing
                slot.img.style.opacity = '0';
                if (slot.backImg) slot.backImg.style.opacity = '0';
                if (slot.reflImg) slot.reflImg.style.opacity = '0';
                slot.img.onload = () => {
                  cfState.loadedThumbs.add(thumb);
                  if (cfState.loadedThumbs.size > 600) cfState.loadedThumbs.clear();
                  if (slot.reqToken !== token) return;
                  slot.img.style.opacity = '1';
                  if (slot.backImg) slot.backImg.style.opacity = '1';
                  if (slot.reflImg) slot.reflImg.style.opacity = '1';
                };
                slot.img.onerror = () => {
                  if (slot.reqToken !== token) return;
                  slot.img.style.opacity = '1';
                  if (slot.backImg) slot.backImg.style.opacity = '1';
                  if (slot.reflImg) slot.reflImg.style.opacity = '1';
                };
              } else {
                slot.img.onload = null;
                slot.img.onerror = null;
                slot.img.style.opacity = '1';
                if (slot.backImg) slot.backImg.style.opacity = '1';
                if (slot.reflImg) slot.reflImg.style.opacity = '1';
              }
              slot.img.src = thumb;
              if (slot.backImg) slot.backImg.src = thumb;
              if (slot.reflImg) slot.reflImg.src = thumb;
            }
          }
        }

        // Hide any pool slots not bound or culled in this frame (dirty-checked)
        for (let slotIdx = 0; slotIdx < poolLen; slotIdx++) {
          if (!usedArr[slotIdx]) {
            const s = cfState.pool[slotIdx];
            if (s._vis !== false) {
              s._vis = false;
              s._cfIdx = -1;
              s.el.style.display = 'none';
              s.el.dataset.cfIdx = '-1';
            }
          }
        }

        if (isRibbonMode) {
          renderRibbonOverlapPixelText(ribbonOverlapGeo, ribbonW, ribbonH);
        }

        if (!fromCruise || centerChanged) {
          updateCoverFlowMeta(centerIdx);
          if (!fromCruise) {
            syncCoverFlowNowPlaying();
          } else {
            // Lightweight playing-badge sync during serene cruise without triggering video probes every frame
            const playing = Boolean(state.isPlaying);
            cfState.pool.forEach((slot) => {
              const idx = Number(slot.el.dataset.cfIdx);
              const it = Number.isFinite(idx) ? cfState.items[idx] : null;
              slot.el.classList.toggle('is-playing', Boolean(playing && isCoverFlowItemPlaying(it)));
            });
          }
        }
        if (!fromCruise) syncRibbonCruiseLoop();
      }

      // Critically-damped spring snap for tactile Apple Cover Flow feel
      function animateCoverFlowTo(targetIndex) {
        stopCoverFlowAnim();
        const wrapRibbon = isCoverFlowRibbonMode() && cfState.items.length >= 4;
        cfState.targetPos = wrapRibbon ? Math.round(targetIndex) : cfClampPos(Math.round(targetIndex));
        let vel = 0;
        const stiffness = 210;
        const damping = 28;
        const step = (ts) => {
          if (!cfState.lastTs) cfState.lastTs = ts;
          const dt = Math.min(0.032, Math.max(0.004, (ts - cfState.lastTs) / 1000));
          cfState.lastTs = ts;
          const disp = cfState.pos - cfState.targetPos;
          const acc = -stiffness * disp - damping * vel;
          vel += acc * dt;
          cfState.pos += vel * dt;
          if (Math.abs(disp) < 0.003 && Math.abs(vel) < 0.02) {
            cfState.pos = wrapRibbon ? cfWrapRibbonPos(cfState.targetPos) : cfState.targetPos;
            paintCoverFlow();
            stopCoverFlowAnim();
            if (isCoverFlowRibbonMode()) syncRibbonCruiseLoop();
            return;
          }
          paintCoverFlow();
          cfState.rafId = requestAnimationFrame(step);
        };
        cfState.rafId = requestAnimationFrame(step);
      }

      function launchCoverFlowInertia(initialVel) {
        stopCoverFlowAnim();
        const wrapRibbon = isCoverFlowRibbonMode() && cfState.items.length >= 4;
        cfState.vel = Math.max(-26, Math.min(26, initialVel));
        const step = (ts) => {
          if (!cfState.lastTs) cfState.lastTs = ts;
          const dt = Math.min(0.036, Math.max(0.004, (ts - cfState.lastTs) / 1000));
          cfState.lastTs = ts;
          cfState.pos = wrapRibbon ? cfWrapRibbonPos(cfState.pos + cfState.vel * dt) : cfClampPos(cfState.pos + cfState.vel * dt);
          cfState.vel *= Math.exp(-dt * 4.5);
          paintCoverFlow();
          if (Math.abs(cfState.vel) < 0.4 || (!wrapRibbon && (cfState.pos <= 0 || cfState.pos >= cfState.items.length - 1))) {
            animateCoverFlowTo(Math.round(cfState.pos));
            return;
          }
          cfState.rafId = requestAnimationFrame(step);
        };
        cfState.rafId = requestAnimationFrame(step);
      }

      async function enterCoverFlowPlaylist(plId) {
        if (!plId) return;
        const plObj = findPlaylistById(plId);
        if (isCloudPlaylistObj(plObj) && !plObj._loaded && typeof OnlineBridge.ensurePlaylistLoaded === 'function') {
          await OnlineBridge.ensurePlaylistLoaded(plObj);
          if (!findPlaylistById(plObj.id)) return;
        }
        state.cfPlaylistId = plId;
        state.cfTab = 'songs';
        cfState.lastSig = '';
        renderCoverFlow();
      }

      async function activateCoverFlowFocusedItem() {
        const item = cfState.items[Math.round(cfState.pos)];
        if (!item) return;
        cfHaptic(10);
        if (item.kind === 'playlist' && item.playlistId) {
          await enterCoverFlowPlaylist(item.playlistId);
          return;
        }
        if (item.kind === 'album' || item.kind === 'artist') {
          const idx = Math.round(cfState.pos);
          const stageEl = $('cf-stage');
          const focusedCardEl = stageEl ? stageEl.querySelector(`.cf-card[data-cf-idx="${idx}"]`) : null;
          openCoverFlowGroupFlip(item, focusedCardEl, idx);
          return;
        }
        if (item.trackId && item.trackId === state.currentTrackId) {
          openNowPlaying();
          return;
        }
        if (item.allQueueIds && item.allQueueIds.length) {
          const ctx = item.playlistId
            ? { type: 'playlist', id: item.playlistId, label: item.playlistName || '歌单' }
            : (hasOnlineSources() ? { type: 'aggregate', id: 'aggregate', label: '聚合曲库' } : { type: 'library', id: '', label: '全部曲库' });
          setPlaybackQueue(item.allQueueIds, ctx, { currentId: item.trackId });
          await loadTrack(item.trackId, true);
          saveAppState();
          showToast(`正在播放：${item.title}`);
          return;
        }
        await playCanvasCardDirect(item);
      }

      async function playCoverFlowItemAtIndex(idx) {
        const clamped = cfClampPos(Math.round(idx));
        const item = cfState.items[clamped];
        if (!item) return;
        if (item.kind === 'playlist' && item.playlistId) {
          const plObj = findPlaylistById(item.playlistId);
          if (isCloudPlaylistObj(plObj) && !plObj._loaded && typeof OnlineBridge.ensurePlaylistLoaded === 'function') {
            await OnlineBridge.ensurePlaylistLoaded(plObj);
            if (!findPlaylistById(plObj.id)) return;
          }
          const validIds = (plObj?.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
          if (!validIds.length) return showToast('歌单内暂无可播放歌曲');
          setPlaybackQueue(validIds, { type: 'playlist', id: plObj.id, label: plObj.name || '歌单' }, { currentId: validIds[0] });
          await loadTrack(validIds[0], true);
          saveAppState();
          return;
        }
        if (item.allQueueIds && item.allQueueIds.length) {
          const ctx = item.playlistId
            ? { type: 'playlist', id: item.playlistId, label: item.playlistName || '歌单' }
            : (hasOnlineSources() ? { type: 'aggregate', id: 'aggregate', label: '聚合曲库' } : { type: 'library', id: '', label: '全部曲库' });
          setPlaybackQueue(item.allQueueIds, ctx, { currentId: item.trackId });
          await loadTrack(item.trackId, true);
          saveAppState();
          return;
        }
        await playCanvasCardDirect(item);
      }

      function stepAndPlayCoverFlow(delta) {
        if (!cfState.items.length) return;
        const targetIdx = cfClampPos(Math.round(cfState.pos) + delta);
        cfHaptic(7);
        animateCoverFlowTo(targetIdx);
        playCoverFlowItemAtIndex(targetIdx);
      }

      async function toggleOrPlayCoverFlowFocused() {
        const idx = Math.round(cfState.pos);
        const item = cfState.items[idx];
        if (!item) return;
        cfHaptic(8);
        if (isCoverFlowItemPlaying(item)) {
          await togglePlayPause();
          return;
        }
        await playCoverFlowItemAtIndex(idx);
      }

      function openCoverFlowFocusedMore() {
        const item = cfState.items[Math.round(cfState.pos)];
        if (!item) return;
        if (item.kind === 'song' && item.trackId) {
          openTrackActionSheet(item.trackId);
        } else if (item.kind === 'album' || item.kind === 'artist') {
          openCanvasPopupSheet(item.kind, item.name);
        } else if (item.kind === 'playlist' && item.playlistId) {
          openCanvasPopupSheet('playlist-detail', item.playlistId);
        }
      }

      function locatePlayingInCoverFlow() {
        if (!state.currentTrackId) return showToast('当前未在播放歌曲');
        const idx = cfState.items.findIndex((it) => isCoverFlowItemPlaying(it));
        if (idx >= 0) {
          cfHaptic(8);
          animateCoverFlowTo(idx);
          return;
        }
        // If playing song is not in current playlist/tab, switch to full Songs flow and locate it
        state.cfPlaylistId = null;
        state.cfTab = 'songs';
        state.libTab = 'songs';
        cfState.lastSig = '';
        renderCoverFlow();
        const foundIdx = cfState.items.findIndex((it) => it.trackId === state.currentTrackId);
        if (foundIdx >= 0) {
          animateCoverFlowTo(foundIdx);
        } else {
          showToast('当前歌曲不在当前数据源曲库中');
        }
      }

      async function exitCoverFlowToList() {
        closeCoverFlowSearch();
        stopCoverFlowAnim();
        state.cfPlaylistId = null;
        state.libViewMode = 'list';
        state.dockCollapsed = false;
        await saveAppState();
        setLibraryTab(state.libTab === 'playlists' ? 'songs' : (state.libTab || 'songs'));
        showToast('已切换回列表视图');
      }

      function closeCoverFlowSearch() {
        const cap = $('cf-search-capsule');
        const root = $('lib-coverflow');
        const inp = $('cf-search-input');
        const st = $('cf-search-status');
        const nx = $('btn-cf-search-next');
        if (cap) cap.classList.remove('is-open');
        if (root) root.classList.remove('is-search-open');
        if (inp) { inp.value = ''; inp.blur(); }
        if (st) st.classList.add('hidden');
        if (nx) nx.classList.add('hidden');
        cfState.searchMatches = [];
        cfState.searchIdx = 0;
      }

      function runCoverFlowSearch(query) {
        const q = String(query || '').trim().toLowerCase();
        const st = $('cf-search-status');
        const nx = $('btn-cf-search-next');
        if (!q) {
          cfState.searchMatches = [];
          cfState.searchIdx = 0;
          if (st) st.classList.add('hidden');
          if (nx) nx.classList.add('hidden');
          return;
        }
        const matches = [];
        for (let i = 0; i < cfState.items.length; i++) {
          const it = cfState.items[i];
          const hay = `${it.title || ''} ${it.sub || ''} ${it.name || ''}`.toLowerCase();
          if (hay.includes(q)) matches.push(i);
        }
        cfState.searchMatches = matches;
        cfState.searchIdx = 0;
        if (st) {
          st.classList.remove('hidden');
          st.textContent = matches.length ? `1 / ${matches.length}` : '无匹配';
        }
        if (nx) nx.classList.toggle('hidden', matches.length <= 1);
        if (matches.length) animateCoverFlowTo(matches[0]);
      }

      function stepCoverFlowSearch(dir = 1) {
        if (!cfState.searchMatches.length) return;
        cfState.searchIdx = (cfState.searchIdx + dir + cfState.searchMatches.length) % cfState.searchMatches.length;
        const st = $('cf-search-status');
        if (st) st.textContent = `${cfState.searchIdx + 1} / ${cfState.searchMatches.length}`;
        animateCoverFlowTo(cfState.searchMatches[cfState.searchIdx]);
      }

      function cycleCoverFlowCategoryTab() {
        const order = ['songs', 'albums', 'artists'];
        const cur = order.includes(state.cfTab) ? state.cfTab : 'songs';
        const nextTab = order[(order.indexOf(cur) + 1) % order.length];
        closeCoverFlowSearch();
        cfHaptic(7);
        state.cfPlaylistId = null;
        state.cfTab = nextTab;
        state.libTab = nextTab;
        cfState.lastSig = '';
        renderCoverFlow();
        const names = { songs: '歌曲', albums: '专辑', artists: '歌手' };
        showCoverFlowScrubHud(`已切换：${names[nextTab]}`);
      }

      function syncCoverFlowTabPills() {
        const rawTab = getActiveCoverFlowTab();
        const tab = rawTab === 'albums' || rawTab === 'artists' ? rawTab : 'songs';
        const labels = { songs: '歌曲', albums: '专辑', artists: '歌手' };
        const wTabBtn = $('btn-cf-wheel-tab');
        if (wTabBtn) {
          wTabBtn.title = `当前：${labels[tab]}（轻点切换）`;
          wTabBtn.setAttribute('aria-label', `当前${labels[tab]}，轻点切换分类`);
        }
        const fanTabBtn = $('btn-cf-fan-tab');
        if (fanTabBtn) {
          fanTabBtn.title = `当前：${labels[tab]}（轻点切换）`;
          fanTabBtn.setAttribute('aria-label', `当前${labels[tab]}，轻点切换分类`);
        }
        ['songs', 'albums', 'artists'].forEach((k) => {
          const ic = $(`cf-tab-icon-${k}`);
          if (ic) ic.classList.toggle('hidden', k !== tab);
          const fic = $(`cf-fan-tab-icon-${k}`);
          if (fic) fic.classList.toggle('hidden', k !== tab);
        });
        if (hasOnlineSources() && typeof OnlineBridge.syncCoverFlowOnlineBtn === 'function') {
          OnlineBridge.syncCoverFlowOnlineBtn();
        }
      }

      function bindCoverFlowEventsOnce() {
        if (cfState.eventsBound) return;
        cfState.eventsBound = true;

        // Empty overlay import button
        on('btn-cf-empty-import', (e) => {
          e.stopPropagation();
          openAddMusicSheet();
        });

        // Search capsule (U-shaped arc drop-down from top-right search orb)
        on('btn-cf-search', (e) => {
          e.stopPropagation();
          const cap = $('cf-search-capsule');
          const root = $('lib-coverflow');
          if (!cap) return;
          if (cap.classList.contains('is-open')) {
            closeCoverFlowSearch();
          } else {
            closeCoverFlowRadialFans();
            cap.classList.add('is-open');
            if (root) root.classList.add('is-search-open');
            const inp = $('cf-search-input');
            if (inp) setTimeout(() => inp.focus(), 60);
          }
        });
        const cfJumpIdxBtn = $('btn-cf-jump-index');
        if (cfJumpIdxBtn) {
          let lastJumpIdxAt = 0;
          let jumpTouchX = 0;
          let jumpTouchY = 0;
          const fireCfJumpIdx = () => {
            const now = Date.now();
            if (now - lastJumpIdxAt < 350) return;
            lastJumpIdxAt = now;
            openCoverFlowIndexSheet();
          };
          cfJumpIdxBtn.addEventListener('touchstart', (e) => {
            e.stopPropagation();
            const t = e.touches && e.touches[0];
            if (t) { jumpTouchX = t.clientX; jumpTouchY = t.clientY; }
          }, { passive: true });
          cfJumpIdxBtn.addEventListener('touchend', (e) => {
            e.stopPropagation();
            const t = e.changedTouches && e.changedTouches[0];
            if (t && Math.hypot(t.clientX - jumpTouchX, t.clientY - jumpTouchY) > 16) return;
            if (e.cancelable) e.preventDefault();
            fireCfJumpIdx();
          }, { passive: false });
          cfJumpIdxBtn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
          });
          cfJumpIdxBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            fireCfJumpIdx();
          });
        }
        on('btn-cf-search-next', (e) => { e.stopPropagation(); stepCoverFlowSearch(1); });
        if (hasOnlineSources() && typeof OnlineBridge.bindCoverFlowOnlineSearch === 'function') {
          OnlineBridge.bindCoverFlowOnlineSearch();
        }
        const cfInp = $('cf-search-input');
        if (cfInp) {
          cfInp.addEventListener('input', () => {
            clearTimeout(cfState.searchTimer);
            cfState.searchTimer = setTimeout(() => runCoverFlowSearch(cfInp.value), 120);
          });
          cfInp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (cfState.searchMatches.length > 1) stepCoverFlowSearch(1);
              else runCoverFlowSearch(cfInp.value);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              closeCoverFlowSearch();
            }
          });
        }

        // Live kinetic lyric showcase tap -> jump straight to Now Playing Lyrics view
        on('cf-live-lyric-bar', (e) => {
          e.stopPropagation();
          if (!state.currentTrackId) return;
          closeCoverFlowRadialFans();
          openNowPlaying();
          if (typeof setNowPlayingTab === 'function') setNowPlayingTab('lyrics');
        });

        // iPod Cover Flow DIY Sheet Controls
        on('btn-cf-diy-close', () => closeAllBottomSheets());
        bindQuickJumpIndexSheetOnce();
        on('btn-cf-live-motion-toggle', (e) => {
          e.stopPropagation();
          state.diy.cfLiveMotionCover = state.diy.cfLiveMotionCover === false;
          syncCoverFlowDiySheetUI();
          saveAppState();
          if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover(true);
          showToast(state.diy.cfLiveMotionCover ? '已开启 iPod 播放封面动态化' : '已关闭 iPod 播放封面动态化');
        });
        on('btn-cf-wheel-upload', (e) => {
          e.stopPropagation();
          const inp = $('cf-wheel-upload-input');
          if (inp) { inp.value = ''; inp.click(); }
        });
        const wheelUpInp = $('cf-wheel-upload-input');
        if (wheelUpInp) {
          wheelUpInp.addEventListener('change', async () => {
            const file = wheelUpInp.files && wheelUpInp.files[0];
            if (!file) return;
            try {
              const res = await compressCustomWheelImageFile(file);
              _cfCustomWheelDataUrl = res.dataUrl;
              _cfCustomWheelLoaded = true;
              await dbPut('kv', { key: 'cf_custom_wheel_plate', value: { dataUrl: res.dataUrl, width: res.width, height: res.height, updatedAt: Date.now() } });
              state.diy.cfWheelStyle = 'custom';
              syncCoverFlowDiySheetUI();
              syncCoverFlowWheelFx();
              saveAppState();
              showToast(`已应用自定义滚轮贴图（${res.width}×${res.height}）`);
            } catch (err) {
              showToast(err?.message || '上传自定义滚轮贴图失败');
            }
          });
        }
        on('btn-cf-wheel-boost-toggle', (e) => {
          e.stopPropagation();
          state.diy.cfWheelScrollBoost = !state.diy.cfWheelScrollBoost;
          if (!state.diy.cfWheelScrollBoost) cfWheelLiveFx.scrollBoost = 0;
          syncCoverFlowDiySheetUI();
          saveAppState();
          showToast(state.diy.cfWheelScrollBoost ? '已开启滚轮转动联动加速' : '已关闭滚轮转动联动加速');
        });
        on('btn-cf-ribbon-shimmer-toggle', (e) => {
          e.stopPropagation();
          state.diy.cfRibbonPixelShimmer = state.diy.cfRibbonPixelShimmer === false;
          syncCoverFlowDiySheetUI();
          saveAppState();
          if (isCoverFlowRibbonMode()) paintCoverFlow();
          showToast(state.diy.cfRibbonPixelShimmer ? '已开启卡廊像素流光渐变' : '已关闭卡廊像素流光渐变');
        });
        // Ribbon Mode: tapping bottom pinned currently-playing song title (#cf-meta-bar) opens its inspected card
        const cfMetaBar = $('cf-meta-bar');
        if (cfMetaBar) {
          cfMetaBar.addEventListener('click', (e) => {
            if (!isCoverFlowRibbonMode() || !cfState.items.length || cfState.ribbonInspecting) return;
            e.stopPropagation();
            const playingIdx = state.currentTrackId
              ? cfState.items.findIndex((it) => isCoverFlowItemPlaying(it))
              : -1;
            const idx = playingIdx >= 0 ? playingIdx : cfNormalizeIdx(cfState.pos);
            const matchSlot = cfState.pool.find((s) => Number(s.el.dataset.cfIdx) === idx && s.el.style.display !== 'none');
            bumpRibbonCruiseCooldown(3600);
            openRibbonInspect(idx, matchSlot?.el || null);
          });
        }
        on('btn-cf-wheel-tint-toggle', (e) => {
          e.stopPropagation();
          state.diy.cfWheelCustomTint = state.diy.cfWheelCustomTint === false;
          syncCoverFlowDiySheetUI();
          syncCoverFlowDiyClasses();
          saveAppState();
        });
        on('btn-cf-wheel-clear', async (e) => {
          e.stopPropagation();
          _cfCustomWheelDataUrl = '';
          _cfCustomWheelLoaded = true;
          try { await dbDelete('kv', 'cf_custom_wheel_plate'); } catch {}
          if (state.diy.cfWheelStyle === 'custom') state.diy.cfWheelStyle = 'classic';
          syncCoverFlowDiySheetUI();
          syncCoverFlowWheelFx();
          saveAppState();
          showToast('已清除自定义滚轮贴图');
        });
        document.querySelectorAll('[data-cf-wheel-style]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const nextStyle = btn.dataset.cfWheelStyle || 'classic';
            state.diy.cfWheelStyle = nextStyle;
            if (nextStyle === 'custom') {
              loadCustomWheelPlateOnce().then((url) => {
                syncCoverFlowDiySheetUI();
                syncCoverFlowWheelFx();
                if (!url) showToast('请点击下方「上传图片」选择透明 PNG / WebP 贴图');
              });
            } else {
              syncCoverFlowDiySheetUI();
              syncCoverFlowWheelFx();
            }
            saveAppState();
          });
        });
        document.querySelectorAll('[data-cf-lyric-fx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const fx = btn.dataset.cfLyricFx || 'none';
            state.diy.cfLyricFx = fx;
            syncCoverFlowDiySheetUI();
            saveAppState();
            if (typeof syncCoverFlowWordExitDriver === 'function') syncCoverFlowWordExitDriver();
            if (fx !== 'none') triggerCoverFlowLyricFxFromDOM(fx);
            else {
              stopCoverFlowLyricFx();
              clearCoverFlowExitedWordClasses();
            }
          });
        });
        on('btn-cf-lyric-fx-preview', () => {
          const fx = state.diy.cfLyricFx || 'none';
          if (fx === 'none') {
            showToast('请先选择一种顶栏歌词退场特效');
            return;
          }
          closeAllBottomSheets();
          setTimeout(() => triggerCoverFlowLyricFxFromDOM(fx), 180);
        });
        document.querySelectorAll('[data-cf-land-style]').forEach((btn) => {
          btn.addEventListener('click', () => {
            state.diy.cfLandscapeCoverStyle = btn.dataset.cfLandStyle || 'coverflow';
            if (state.diy.cfLandscapeCoverStyle !== 'ribbon' && cfState.ribbonInspecting) {
              closeRibbonInspect(true);
            }
            syncCoverFlowDiySheetUI();
            syncCoverFlowDiyClasses();
            invalidateCoverFlowLyricFloorY();
            invalidateRibbonTextSprite();
            paintCoverFlow();
            syncRibbonCruiseLoop();
            saveAppState();
          });
        });

        // Prism Ribbon 2.0: Collectible Pass Front Mini-Player (Prev/Play/Next + Draggable Progress) & Back Live Lyrics
        on('cf-ri-backdrop-hit', (e) => {
          e.stopPropagation();
          closeRibbonInspect();
        });
        on('btn-cf-ri-flip', (e) => {
          e.stopPropagation();
          toggleRibbonInspectFlip();
        });
        on('cf-ri-mini-lyric-box', (e) => {
          e.stopPropagation();
          toggleRibbonInspectFlip();
        });
        on('btn-cf-ri-unflip', (e) => {
          e.stopPropagation();
          toggleRibbonInspectFlip();
        });
        on('cf-ri-stage-lyric-wrap', async (e) => {
          e.stopPropagation();
          if (!cfState.ribbonInspecting) return;
          const idx = cfState.ribbonInspectIdx;
          const item = cfState.items[idx];
          if (!item) return;
          if (!isCoverFlowItemPlaying(item)) {
            cfHaptic(8);
            await playCoverFlowItemAtIndex(idx);
            syncRibbonInspectDynamicState();
          } else {
            toggleRibbonInspectFlip();
          }
        });
        on('cf-ri-art-col', async (e) => {
          e.stopPropagation();
          if (!cfState.ribbonInspecting) return;
          const idx = cfState.ribbonInspectIdx;
          const item = cfState.items[idx];
          if (!item) return;
          cfHaptic(8);
          if (item.kind === 'album' || item.kind === 'artist') {
            closeRibbonInspect(true);
            openCanvasPopupSheet(item.kind, item.name);
            return;
          }
          if (!isCoverFlowItemPlaying(item)) {
            await playCoverFlowItemAtIndex(idx);
          }
          openNowPlaying();
        });
        on('btn-cf-ri-prev', (e) => {
          e.stopPropagation();
          stepRibbonInspectTrack(-1);
        });
        on('btn-cf-ri-next', (e) => {
          e.stopPropagation();
          stepRibbonInspectTrack(1);
        });
        on('btn-cf-ri-play', async (e) => {
          e.stopPropagation();
          if (!cfState.ribbonInspecting) return;
          const idx = cfState.ribbonInspectIdx;
          const item = cfState.items[idx];
          if (!item) return;
          cfHaptic(9);
          if (isCoverFlowItemPlaying(item)) {
            await togglePlayPause();
          } else {
            await playCoverFlowItemAtIndex(idx);
          }
          syncRibbonInspectDynamicState();
        });

        // Draggable Progress Bar inside Card Front (stops propagation so dragging NEVER tilts the card)
        const riProgWrap = $('cf-ri-progress-wrap');
        const riProgTrack = $('cf-ri-progress-track');
        if (riProgWrap && riProgTrack) {
          let progRatio = 0;
          const getTargetDur = () => {
            const item = cfState.items[cfState.ribbonInspectIdx];
            const rawTrack = cfState.ribbonInspectTrackId ? state.tracks.find((t) => t.id === cfState.ribbonInspectTrackId) : null;
            const isCur = Boolean(item && state.currentTrackId && isCoverFlowItemPlaying(item));
            if (isCur && Number.isFinite(audio?.duration) && audio.duration > 0) return audio.duration;
            return Number(rawTrack?.duration) || 0;
          };
          const updateScrub = (clientX) => {
            const rect = riProgTrack.getBoundingClientRect();
            if (!rect.width) return;
            progRatio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
            const dur = getTargetDur();
            setRibbonProgressUI(progRatio * dur, dur);
          };
          const onScrubTouchMove = (e) => {
            if (!cfState.ribbonInspectScrubbing || e.touches.length !== 1) return;
            e.stopPropagation();
            e.preventDefault();
            updateScrub(e.touches[0].clientX);
          };
          const onScrubMouseMove = (e) => {
            if (cfState.ribbonInspectScrubbing) updateScrub(e.clientX);
          };
          const detachScrubWindow = () => {
            window.removeEventListener('touchmove', onScrubTouchMove);
            window.removeEventListener('touchend', finishScrub);
            window.removeEventListener('touchcancel', finishScrub);
            window.removeEventListener('mousemove', onScrubMouseMove);
            window.removeEventListener('mouseup', finishScrub);
          };
          const startScrub = (clientX) => {
            cfState.ribbonInspectScrubbing = true;
            riProgWrap.classList.add('is-scrubbing');
            window.addEventListener('touchmove', onScrubTouchMove, { passive: false });
            window.addEventListener('touchend', finishScrub, { passive: true });
            window.addEventListener('touchcancel', finishScrub, { passive: true });
            window.addEventListener('mousemove', onScrubMouseMove);
            window.addEventListener('mouseup', finishScrub);
            updateScrub(clientX);
            cfHaptic(5);
          };
          const finishScrub = async () => {
            detachScrubWindow();
            if (!cfState.ribbonInspectScrubbing) return;
            cfState.ribbonInspectScrubbing = false;
            riProgWrap.classList.remove('is-scrubbing');
            const item = cfState.items[cfState.ribbonInspectIdx];
            if (!item) return;
            const isCur = Boolean(state.currentTrackId && isCoverFlowItemPlaying(item));
            if (!isCur) {
              await playCoverFlowItemAtIndex(cfState.ribbonInspectIdx);
            }
            const dur = Number.isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : getTargetDur();
            if (dur > 0) {
              const targetSec = Math.max(0, Math.min(dur - 0.1, progRatio * dur));
              try { audio.currentTime = targetSec; } catch {}
              setRibbonProgressUI(targetSec, dur);
              if (typeof updateTransportUI === 'function') updateTransportUI();
            }
          };
          riProgWrap.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            e.stopPropagation();
            e.preventDefault();
            startScrub(e.touches[0].clientX);
          }, { passive: false });
          riProgWrap.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            startScrub(e.clientX);
          });
        }

        const riTiltEl = $('cf-ri-tilt');
        if (riTiltEl) {
          let tiltActive = false;
          let tiltMoved = false;
          let tiltStartX = 0;
          let tiltStartY = 0;
          let lastTapAt = 0;
          const isInteractiveTarget = (t) => Boolean(t && t.closest && t.closest('button, #cf-ri-progress-wrap, #cf-ri-mini-lyric-box, #cf-ri-stage-lyric-wrap, #cf-ri-art-col'));
          const applyTilt = (clientX, clientY) => {
            const rect = riTiltEl.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const nx = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width) * 2 - 1));
            const ny = Math.max(-1, Math.min(1, ((clientY - rect.top) / rect.height) * 2 - 1));
            const rotY = nx * 21;
            const rotX = -ny * 14;
            riTiltEl.style.transform = `rotateY(${rotY.toFixed(2)}deg) rotateX(${rotX.toFixed(2)}deg)`;
            riTiltEl.style.setProperty('--ri-gx', `${(50 + nx * 38).toFixed(1)}%`);
            riTiltEl.style.setProperty('--ri-gy', `${(50 + ny * 38).toFixed(1)}%`);
            riTiltEl.style.setProperty('--ri-glare-op', (0.24 + Math.min(0.42, Math.hypot(nx, ny) * 0.36)).toFixed(3));
          };
          const startTilt = (x, y) => {
            tiltActive = true;
            tiltMoved = false;
            tiltStartX = x;
            tiltStartY = y;
            riTiltEl.classList.add('is-tilting');
          };
          const moveTilt = (x, y) => {
            if (!tiltActive) return;
            if (Math.hypot(x - tiltStartX, y - tiltStartY) > 7) tiltMoved = true;
            applyTilt(x, y);
          };
          const endTilt = () => {
            if (!tiltActive) return;
            tiltActive = false;
            resetRibbonInspectTilt();
            if (!tiltMoved) {
              const now = Date.now();
              if (now - lastTapAt < 320) {
                lastTapAt = 0;
                toggleRibbonInspectFlip();
              } else {
                lastTapAt = now;
              }
            }
          };
          riTiltEl.addEventListener('touchstart', (e) => {
            if (isInteractiveTarget(e.target)) return;
            if (e.touches.length !== 1) return;
            e.stopPropagation();
            startTilt(e.touches[0].clientX, e.touches[0].clientY);
          }, { passive: true });
          riTiltEl.addEventListener('touchmove', (e) => {
            if (!tiltActive || e.touches.length !== 1) return;
            e.stopPropagation();
            e.preventDefault();
            moveTilt(e.touches[0].clientX, e.touches[0].clientY);
          }, { passive: false });
          riTiltEl.addEventListener('touchend', endTilt, { passive: true });
          riTiltEl.addEventListener('touchcancel', endTilt, { passive: true });
          riTiltEl.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || isInteractiveTarget(e.target)) return;
            e.stopPropagation();
            startTilt(e.clientX, e.clientY);
          });
          window.addEventListener('mousemove', (e) => { if (tiltActive) moveTilt(e.clientX, e.clientY); });
          window.addEventListener('mouseup', endTilt);
        }

        document.addEventListener('visibilitychange', () => {
          if (document.hidden) {
            stopCoverFlowWheelFx();
            stopCoverFlowLyricFx();
            stopRibbonCruiseLoop();
            if (typeof pauseCoverFlowMotionVideo === 'function') pauseCoverFlowMotionVideo(true);
            if (typeof pauseRibbonInspectMotionVideo === 'function') pauseRibbonInspectMotionVideo(true);
            if (typeof syncCoverFlowEnergyLoop === 'function') syncCoverFlowEnergyLoop();
          } else if (state.activeView === 'library' && state.libViewMode === 'coverflow') {
            cfWordExitState.lastTime = null;
            invalidateCoverFlowLyricFloorY();
            if (!isCoverFlowRibbonMode()) {
              stopRibbonCruiseLoop();
              stopCoverFlowAnim();
              snapCoverFlowCenterIfIdle(true);
              paintCoverFlow();
            }
            syncCoverFlowWheelFx();
            if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover();
            syncRibbonCruiseLoop();
            if (cfState.ribbonInspecting) syncRibbonInspectDynamicState();
          }
        });

        // Click Wheel Controls (v3):
        // - Top MENU -> Enter Now Playing page
        // - Left/Right -> Previous / Next cover
        // - Center -> Play / Pause control
        // - Bottom -> Cycle Songs / Albums / Artists
        on('btn-cf-wheel-menu', (e) => {
          e.stopPropagation();
          if (cfState.wheelMoved) return;
          cfHaptic(7);
          if (state.currentTrackId) {
            openNowPlaying();
          } else if (cfState.items.length) {
            toggleOrPlayCoverFlowFocused().then(() => {
              if (state.currentTrackId) openNowPlaying();
            });
          } else {
            showToast('当前暂无正在播放的歌曲');
          }
        });
        on('btn-cf-wheel-prev', (e) => {
          e.stopPropagation();
          if (cfState.wheelMoved) return;
          stepAndPlayCoverFlow(-1);
        });
        on('btn-cf-wheel-next', (e) => {
          e.stopPropagation();
          if (cfState.wheelMoved) return;
          stepAndPlayCoverFlow(1);
        });
        on('btn-cf-wheel-tab', (e) => {
          e.stopPropagation();
          if (cfState.wheelMoved) return;
          cycleCoverFlowCategoryTab();
        });
        on('cf-wheel-center', (e) => {
          e.stopPropagation();
          // When music is playing, the center button shows a Pause icon — always pause instead of switching to the scrolled cover
          if (state.isPlaying) {
            togglePlayPause();
            return;
          }
          if (state.currentTrackId) {
            const focused = cfState.items[Math.round(cfState.pos)];
            if (focused && focused.kind === 'song' && focused.trackId && focused.trackId !== state.currentTrackId) {
              toggleOrPlayCoverFlowFocused();
            } else {
              togglePlayPause();
            }
          } else {
            toggleOrPlayCoverFlowFocused();
          }
        });

        // Portrait Persistent Bottom Dock: Now-Playing pill + View/Sort / Playlists / Settings Popups
        on('cf-now-pill', (e) => {
          e.stopPropagation();
          if (typeof DockStarScrub !== 'undefined' && DockStarScrub.shouldSuppressClick()) return;
          if (state.currentTrackId) openNowPlaying();
          else showToast('当前暂无正在播放的歌曲');
        });
        on('btn-cf-dock-view-sort', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          const tab = typeof getActiveCoverFlowTab === 'function' ? getActiveCoverFlowTab() : (state.libTab || 'songs');
          const ctx = !state.cfPlaylistId && (tab === 'albums' || tab === 'artists') ? tab : 'library';
          openSortSheet(ctx);
        });
        on('btn-cf-dock-playlists', (e) => { e.stopPropagation(); openCanvasPopupSheet('playlists'); });
        on('btn-cf-dock-diy', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          closeAllBottomSheets();
          switchView('diy');
        });

        // Top-Left Quarter-Circle Radial Fan (Unified Portrait + Landscape: Locate / '+' Add / DIY / Daily Fortune)
        on('btn-cf-fan-tl-trigger', (e) => {
          e.stopPropagation();
          closeCoverFlowSearch();
          toggleCoverFlowRadialFan('cf-fan-topleft');
        });
        on('btn-cf-tl-locate', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          locatePlayingInCoverFlow();
        });
        on('btn-cf-tl-add', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          const targetIdx = (cfState.ribbonInspecting && cfState.ribbonInspectIdx >= 0)
            ? cfState.ribbonInspectIdx
            : cfNormalizeIdx(cfState.pos);
          const item = cfState.items[targetIdx];
          if (!item || !item.trackIds || !item.trackIds.length) return showToast('当前条目暂无可加入歌单的歌曲');
          openPickPlaylistSheet(item.trackIds);
        });
        on('btn-cf-tl-diy', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          openCoverFlowDiySheet();
        });
        on('btn-cf-tl-fortune', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          if (typeof openDailyFortuneModal === 'function') openDailyFortuneModal(false, null);
        });

        // Landscape Dual Bottom Quarter-Circle Radial Fan Menus (Left: Playback + Audio Arc | Right: Functions + Library Arc)
        on('btn-cf-fan-play-trigger', (e) => {
          e.stopPropagation();
          toggleCoverFlowRadialFan('cf-fan-left');
        });
        on('btn-cf-fan-func-trigger', (e) => {
          e.stopPropagation();
          toggleCoverFlowRadialFan('cf-fan-right');
        });
        on('btn-cf-fan-np', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          if (state.currentTrackId) openNowPlaying();
          else showToast('当前暂无正在播放的歌曲');
        });
        on('btn-cf-fan-prev', async (e) => {
          e.stopPropagation();
          cfHaptic(7);
          if (state.currentTrackId && state.queue.length > 1) {
            await playPrev();
            const playingIdx = cfState.items.findIndex((it) => isCoverFlowItemPlaying(it));
            if (playingIdx >= 0) animateCoverFlowTo(playingIdx);
          } else {
            stepAndPlayCoverFlow(-1);
          }
        });
        on('btn-cf-fan-next', async (e) => {
          e.stopPropagation();
          cfHaptic(7);
          if (state.currentTrackId && state.queue.length > 1) {
            await playNext(true);
            const playingIdx = cfState.items.findIndex((it) => isCoverFlowItemPlaying(it));
            if (playingIdx >= 0) animateCoverFlowTo(playingIdx);
          } else {
            stepAndPlayCoverFlow(1);
          }
        });
        on('btn-cf-fan-play', (e) => {
          e.stopPropagation();
          if (state.currentTrackId) togglePlayPause();
          else toggleOrPlayCoverFlowFocused();
        });
        on('btn-cf-fan-playlists', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          openCanvasPopupSheet('playlists');
        });
        on('btn-cf-fan-stats', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          openCanvasPopupSheet('stats');
        });
        on('btn-cf-fan-diy', (e) => {
          e.stopPropagation();
          closeCoverFlowRadialFans();
          closeAllBottomSheets();
          switchView('diy');
        });
        on('btn-cf-fan-tab', (e) => {
          e.stopPropagation();
          cycleCoverFlowCategoryTab();
        });

        const cfFanArcSyncFns = [];
        window.__fengSyncCoverFlowFanArcs = () => {
          for (let i = 0; i < cfFanArcSyncFns.length; i++) {
            try { cfFanArcSyncFns[i](); } catch {}
          }
        };

        // Left Inner Quarter-Circle Arc Slider -> Scrub current track audio playback progress (120Hz finger-locked + polar-annulus hit capture)
        const audioArcSvg = $('cf-fan-audio-arc-svg');
        const audioArcHit = $('cf-fan-audio-arc-hit');
        const audioArcThumb = $('cf-fan-audio-arc-thumb');
        const fanLeftEl = $('cf-fan-left');
        if (audioArcHit && fanLeftEl) {
          let audioArcDragging = false;
          let pendingAudioSeekSec = null;
          let lastAudioSeekTs = 0;
          let leftArcBandBound = false;
          const isInLeftArcBand = (clientX, clientY) => {
            if (state.activeView !== 'library' || state.libViewMode !== 'coverflow') return false;
            if (isNowPlayingOpen() || hasOpenSheetOrModal()) return false;
            if (!fanLeftEl.classList.contains('is-open')) return false;
            const rect = fanLeftEl.getBoundingClientRect();
            const dx = clientX - (rect.left + rect.width / 2);
            const dy = clientY - (rect.top + rect.height / 2);
            const dist = Math.hypot(dx, dy);
            return dist >= 27 && dist <= 65 && dx >= -8 && dy <= 8;
          };
          const applyAudioArc = (clientX, clientY, commitNow = false) => {
            const rect = fanLeftEl.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const deg = Math.atan2(clientY - cy, clientX - cx) * (180 / Math.PI);
            const t = Math.max(0, Math.min(1, (deg - (-82)) / 74));
            const pct = t * 100;
            updateCanvasTransportProgress(pct);
            const dur = audio?.duration || 0;
            if (dur > 0 && Number.isFinite(dur)) {
              const nextSec = t * dur;
              pendingAudioSeekSec = nextSec;
              if (typeof formatTime === 'function') {
                showCoverFlowScrubHud(`${formatTime(nextSec)} / ${formatTime(dur)}`);
              }
              const now = performance.now();
              if (commitNow || now - lastAudioSeekTs >= 90) {
                lastAudioSeekTs = now;
                audio.currentTime = nextSec;
                syncActiveLyric(true);
              }
            }
          };
          const onAudioArcTouchMove = (e) => {
            if (!audioArcDragging || e.touches.length !== 1) return;
            e.stopPropagation();
            e.preventDefault();
            applyAudioArc(e.touches[0].clientX, e.touches[0].clientY, false);
          };
          const onAudioArcMouseMove = (e) => {
            if (audioArcDragging) applyAudioArc(e.clientX, e.clientY, false);
          };
          const detachAudioArcDrag = () => {
            window.removeEventListener('touchmove', onAudioArcTouchMove, { capture: true });
            window.removeEventListener('touchend', endAudioArc);
            window.removeEventListener('touchcancel', endAudioArc);
            window.removeEventListener('mousemove', onAudioArcMouseMove);
            window.removeEventListener('mouseup', endAudioArc);
          };
          const startAudioArc = (clientX, clientY) => {
            audioArcDragging = true;
            if (audioArcThumb) audioArcThumb.classList.add('is-dragging');
            window.addEventListener('touchmove', onAudioArcTouchMove, { passive: false, capture: true });
            window.addEventListener('touchend', endAudioArc, { passive: true });
            window.addEventListener('touchcancel', endAudioArc, { passive: true });
            window.addEventListener('mousemove', onAudioArcMouseMove);
            window.addEventListener('mouseup', endAudioArc);
            cfHaptic(5);
            applyAudioArc(clientX, clientY, true);
          };
          const endAudioArc = () => {
            detachAudioArcDrag();
            if (!audioArcDragging) return;
            audioArcDragging = false;
            if (audioArcThumb) audioArcThumb.classList.remove('is-dragging');
            if (pendingAudioSeekSec !== null && Number.isFinite(pendingAudioSeekSec)) {
              audio.currentTime = pendingAudioSeekSec;
              syncActiveLyric(true);
              pendingAudioSeekSec = null;
            }
          };
          const onLeftArcBandTouchStart = (e) => {
            if (audioArcDragging || e.touches.length !== 1) return;
            if (e.target && e.target.closest && (e.target.closest('.cf-fan-item') || e.target.closest('.cf-fan-trigger'))) return;
            if (isInLeftArcBand(e.touches[0].clientX, e.touches[0].clientY)) {
              e.stopPropagation();
              e.preventDefault();
              startAudioArc(e.touches[0].clientX, e.touches[0].clientY);
            }
          };
          cfFanArcSyncFns.push(() => {
            const shouldBind = fanLeftEl.classList.contains('is-open');
            if (shouldBind && !leftArcBandBound) {
              leftArcBandBound = true;
              window.addEventListener('touchstart', onLeftArcBandTouchStart, { passive: false, capture: true });
            } else if (!shouldBind && leftArcBandBound) {
              leftArcBandBound = false;
              window.removeEventListener('touchstart', onLeftArcBandTouchStart, { capture: true });
            }
          });
          if (audioArcSvg) audioArcSvg.addEventListener('click', (e) => e.stopPropagation());
          audioArcHit.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            e.stopPropagation();
            e.preventDefault();
            startAudioArc(e.touches[0].clientX, e.touches[0].clientY);
          }, { passive: false });
          audioArcHit.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            startAudioArc(e.clientX, e.clientY);
          });
        }

        // Right Inner Quarter-Circle Arc Slider -> Dynamic Sliding-Window Library Scrubber (100-song anchor, adapts to library total!)
        const libArcSvg = $('cf-fan-lib-arc-svg');
        const libArcHit = $('cf-fan-lib-arc-hit');
        const libArcThumb = $('cf-fan-lib-arc-thumb');
        const fanRightEl = $('cf-fan-right');
        if (libArcHit && fanRightEl) {
          let libArcDragging = false;
          let libArcRaf = 0;
          let dragAnchorPos = 0;
          let dragStartT = 0;
          let dragWindowSpan = 100;
          let rightArcBandBound = false;
          const isInRightArcBand = (clientX, clientY) => {
            if (state.activeView !== 'library' || state.libViewMode !== 'coverflow') return false;
            if (isNowPlayingOpen() || hasOpenSheetOrModal()) return false;
            if (!fanRightEl.classList.contains('is-open')) return false;
            const rect = fanRightEl.getBoundingClientRect();
            const dx = clientX - (rect.left + rect.width / 2);
            const dy = clientY - (rect.top + rect.height / 2);
            const dist = Math.hypot(dx, dy);
            return dist >= 27 && dist <= 65 && dx <= 8 && dy <= 8;
          };
          const getRightArcT = (clientX, clientY) => {
            const rect = fanRightEl.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            let deg = Math.atan2(clientY - cy, clientX - cx) * (180 / Math.PI);
            if (deg > 90) deg -= 360;
            return Math.max(0, Math.min(1, (-98 - deg) / 74));
          };
          let lastArcIdx = -1;
          const applyLibArc = (clientX, clientY) => {
            const total = cfState.items.length;
            if (total <= 1 || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
            const t = getRightArcT(clientX, clientY);
            // Immediate 0ms visual lock of the star thumb & arc fill to the finger
            updateCoverFlowLibArcUI(t * 100);
            const deltaSongs = (t - dragStartT) * dragWindowSpan;
            cfState.pos = cfClampPos(dragAnchorPos + deltaSongs);
            const idx = Math.max(0, Math.min(total - 1, Math.round(cfState.pos)));
            if (idx !== lastArcIdx) {
              if (lastArcIdx >= 0) cfHaptic(4);
              lastArcIdx = idx;
            }
            const it = cfState.items[idx];
            const signedDelta = Math.round(cfState.pos - dragAnchorPos);
            const deltaTag = signedDelta > 0 ? `+${signedDelta}` : `${signedDelta}`;
            if (it) showCoverFlowScrubHud(`${idx + 1} / ${total} (${deltaTag} · 单次${dragWindowSpan}首) · ${it.title || it.name || ''}`);
            if (!libArcRaf) {
              libArcRaf = requestAnimationFrame(() => {
                libArcRaf = 0;
                paintCoverFlow();
              });
            }
          };
          const onLibArcTouchMove = (e) => {
            if (!libArcDragging || e.touches.length !== 1) return;
            e.stopPropagation();
            e.preventDefault();
            applyLibArc(e.touches[0].clientX, e.touches[0].clientY);
          };
          const onLibArcMouseMove = (e) => {
            if (libArcDragging) applyLibArc(e.clientX, e.clientY);
          };
          const detachLibArcDrag = () => {
            window.removeEventListener('touchmove', onLibArcTouchMove, { capture: true });
            window.removeEventListener('touchend', endLibArc);
            window.removeEventListener('touchcancel', endLibArc);
            window.removeEventListener('mousemove', onLibArcMouseMove);
            window.removeEventListener('mouseup', endLibArc);
          };
          const startLibArc = (clientX, clientY) => {
            stopCoverFlowAnim();
            stopRibbonCruiseLoop();
            bumpRibbonCruiseCooldown(3200);
            libArcDragging = true;
            cfState.libArcDragging = true;
            cfState.starDragging = true;
            dragAnchorPos = cfClampPos(cfState.pos);
            dragStartT = getRightArcT(clientX, clientY);
            dragWindowSpan = getCoverFlowArcWindowSpan(cfState.items.length);
            if (libArcThumb) libArcThumb.classList.add('is-dragging');
            window.addEventListener('touchmove', onLibArcTouchMove, { passive: false, capture: true });
            window.addEventListener('touchend', endLibArc, { passive: true });
            window.addEventListener('touchcancel', endLibArc, { passive: true });
            window.addEventListener('mousemove', onLibArcMouseMove);
            window.addEventListener('mouseup', endLibArc);
            cfHaptic(5);
            applyLibArc(clientX, clientY);
          };
          const endLibArc = () => {
            detachLibArcDrag();
            if (!libArcDragging) return;
            libArcDragging = false;
            cfState.libArcDragging = false;
            cfState.starDragging = false;
            bumpRibbonCruiseCooldown(3200);
            if (libArcThumb) libArcThumb.classList.remove('is-dragging');
            if (libArcRaf) {
              cancelAnimationFrame(libArcRaf);
              libArcRaf = 0;
            }
            paintCoverFlow();
            animateCoverFlowTo(Math.round(cfState.pos));
          };
          const onRightArcBandTouchStart = (e) => {
            if (libArcDragging || e.touches.length !== 1) return;
            if (e.target && e.target.closest && (e.target.closest('.cf-fan-item') || e.target.closest('.cf-fan-trigger'))) return;
            if (isInRightArcBand(e.touches[0].clientX, e.touches[0].clientY)) {
              e.stopPropagation();
              e.preventDefault();
              startLibArc(e.touches[0].clientX, e.touches[0].clientY);
            }
          };
          cfFanArcSyncFns.push(() => {
            const shouldBind = fanRightEl.classList.contains('is-open');
            if (shouldBind && !rightArcBandBound) {
              rightArcBandBound = true;
              window.addEventListener('touchstart', onRightArcBandTouchStart, { passive: false, capture: true });
            } else if (!shouldBind && rightArcBandBound) {
              rightArcBandBound = false;
              window.removeEventListener('touchstart', onRightArcBandTouchStart, { capture: true });
            }
          });
          if (libArcSvg) libArcSvg.addEventListener('click', (e) => e.stopPropagation());
          libArcHit.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            e.stopPropagation();
            e.preventDefault();
            startLibArc(e.touches[0].clientX, e.touches[0].clientY);
          }, { passive: false });
          libArcHit.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            startLibArc(e.clientX, e.clientY);
          });
        }

        const cfRootClickEl = $('lib-coverflow');
        if (cfRootClickEl) {
          cfRootClickEl.addEventListener('click', (e) => {
            if (!e.target.closest || !e.target.closest('.cf-radial-fan')) {
              closeCoverFlowRadialFans();
            }
            if (!e.target.closest || (!e.target.closest('#cf-search-capsule') && !e.target.closest('#btn-cf-search'))) {
              const cap = $('cf-search-capsule');
              if (cap && cap.classList.contains('is-open')) closeCoverFlowSearch();
            }
          });
        }

        // Stage horizontal swipe + rubber-band edge + momentum inertia + reliable first-tap Ribbon card recognition
        const stageWrap = $('cf-stage-wrap');
        if (stageWrap) {
          const resolveRibbonTapTarget = (clientX, clientY, targetEl) => {
            const directCard = targetEl && targetEl.closest ? targetEl.closest('.cf-card') : null;
            if (directCard && directCard.style.display !== 'none') {
              const idx = Number(directCard.dataset.cfIdx);
              if (Number.isFinite(idx) && idx >= 0 && idx < cfState.items.length) {
                return { card: directCard, idx };
              }
            }
            // Fallback hit-test nearest visible 3D card bounding box (rescues taps on thin edge-on tilted cards)
            let bestCard = null;
            let bestIdx = -1;
            let bestDist = 42;
            for (let i = 0; i < cfState.pool.length; i++) {
              const slot = cfState.pool[i];
              if (!slot || !slot.el || slot.el.style.display === 'none') continue;
              const idx = Number(slot.el.dataset.cfIdx);
              if (!Number.isFinite(idx) || idx < 0 || idx >= cfState.items.length) continue;
              const r = slot.el.getBoundingClientRect();
              if (r.width < 1 || r.height < 1) continue;
              const dx = clientX < r.left ? (r.left - clientX) : clientX > r.right ? (clientX - r.right) : 0;
              const dy = clientY < r.top ? (r.top - clientY) : clientY > r.bottom ? (clientY - r.bottom) : 0;
              const d = Math.hypot(dx, dy);
              if (d < bestDist) {
                bestDist = d;
                bestCard = slot.el;
                bestIdx = idx;
              }
            }
            return { card: bestCard, idx: bestIdx };
          };
          const onStageDown = (clientX, clientY = 0, targetEl = null) => {
            closeCoverFlowRadialFans();
            stopCoverFlowAnim();
            stopRibbonCruiseLoop();
            bumpRibbonCruiseCooldown(3200);
            cfState.stageDragging = true;
            cfState.stageMoved = false;
            cfState.stageStartX = clientX;
            cfState.stageStartY = clientY;
            cfState.stageLastX = clientX;
            cfState.stageSamples = [{ x: clientX, ts: performance.now() }];
            if (isCoverFlowRibbonMode()) {
              const hit = resolveRibbonTapTarget(clientX, clientY, targetEl);
              cfState.stageTapCard = hit.card;
              cfState.stageTapIdx = hit.idx;
            } else {
              cfState.stageTapCard = null;
              cfState.stageTapIdx = -1;
            }
          };
          const onStageMove = (clientX, clientY = 0) => {
            if (!cfState.stageDragging) return;
            const dragThreshold = isCoverFlowRibbonMode() ? 12 : 7;
            if (!cfState.stageMoved) {
              const totalDist = Math.hypot(clientX - cfState.stageStartX, clientY - (cfState.stageStartY || 0));
              if (totalDist <= dragThreshold) return;
              cfState.stageMoved = true;
              cfState.stageLastX = clientX;
              cfState.stageSamples = [{ x: clientX, ts: performance.now() }];
            }
            const dx = clientX - cfState.stageLastX;
            cfState.stageLastX = clientX;
            const sensitivity = isCoverFlowRibbonMode() ? 76 : (window.innerWidth > window.innerHeight ? 115 : 102);
            const nextP = cfState.pos - dx / sensitivity;
            cfState.pos = (isCoverFlowRibbonMode() && cfState.items.length >= 4)
              ? cfWrapRibbonPos(nextP)
              : cfRubberClampPos(nextP);
            const now = performance.now();
            cfState.stageSamples.push({ x: clientX, ts: now });
            while (cfState.stageSamples.length > 2 && now - cfState.stageSamples[0].ts > 90) {
              cfState.stageSamples.shift();
            }
            paintCoverFlow();
          };
          const onStageUp = (isCancel = false) => {
            if (!cfState.stageDragging) return;
            cfState.stageDragging = false;
            const ribbonNow = isCoverFlowRibbonMode();
            const tapCard = cfState.stageTapCard;
            const tapIdx = cfState.stageTapIdx;
            cfState.stageTapCard = null;
            cfState.stageTapIdx = -1;

            // Reliable first-tap in Ribbon mode: never animate away under the finger, open card immediately!
            if (ribbonNow && !cfState.stageMoved) {
              if (!isCancel && Number.isFinite(tapIdx) && tapIdx >= 0 && tapIdx < cfState.items.length) {
                cfState.ribbonTapHandledAt = Date.now();
                bumpRibbonCruiseCooldown(3600);
                openRibbonInspect(tapIdx, tapCard);
              } else {
                syncRibbonCruiseLoop();
              }
              return;
            }

            const wrapRibbon = ribbonNow && cfState.items.length >= 4;
            const max = Math.max(0, cfState.items.length - 1);
            bumpRibbonCruiseCooldown(3200);
            if (!wrapRibbon && (cfState.pos < 0 || cfState.pos > max)) {
              animateCoverFlowTo(cfClampPos(cfState.pos));
            } else if (cfState.stageMoved && cfState.stageSamples.length >= 2) {
              const first = cfState.stageSamples[0];
              const last = cfState.stageSamples[cfState.stageSamples.length - 1];
              const dt = Math.max(12, last.ts - first.ts) / 1000;
              const sensitivity = ribbonNow ? 76 : (window.innerWidth > window.innerHeight ? 115 : 102);
              const vel = -((last.x - first.x) / sensitivity) / dt;
              if (Math.abs(vel) > 1.35) {
                launchCoverFlowInertia(vel * 0.68);
              } else {
                animateCoverFlowTo(Math.round(cfState.pos));
              }
            } else {
              animateCoverFlowTo(Math.round(cfState.pos));
            }
            setTimeout(() => { cfState.stageMoved = false; }, 30);
          };

          stageWrap.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) onStageDown(e.touches[0].clientX, e.touches[0].clientY, e.target);
          }, { passive: true });
          stageWrap.addEventListener('touchmove', (e) => {
            if (cfState.stageDragging && e.touches.length === 1) {
              e.preventDefault();
              onStageMove(e.touches[0].clientX, e.touches[0].clientY);
            }
          }, { passive: false });
          stageWrap.addEventListener('touchend', () => onStageUp(false), { passive: true });
          stageWrap.addEventListener('touchcancel', () => onStageUp(true), { passive: true });

          stageWrap.addEventListener('mousedown', (e) => {
            if (e.button === 0) onStageDown(e.clientX, e.clientY, e.target);
          });
          window.addEventListener('mousemove', (e) => {
            if (cfState.stageDragging) onStageMove(e.clientX, e.clientY);
          });
          window.addEventListener('mouseup', () => onStageUp(false));

          // Desktop mouse wheel / trackpad horizontal or vertical scroll
          stageWrap.addEventListener('wheel', (e) => {
            if (state.libViewMode !== 'coverflow' || state.activeView !== 'library') return;
            e.preventDefault();
            stopCoverFlowAnim();
            stopRibbonCruiseLoop();
            bumpRibbonCruiseCooldown(3200);
            const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            const nextP = cfState.pos + delta / 140;
            cfState.pos = (isCoverFlowRibbonMode() && cfState.items.length >= 4)
              ? cfWrapRibbonPos(nextP)
              : cfClampPos(nextP);
            paintCoverFlow();
            clearTimeout(stageWrap._wheelSnap);
            stageWrap._wheelSnap = setTimeout(() => animateCoverFlowTo(Math.round(cfState.pos)), 110);
          }, { passive: false });
        }

        // Draggable Blue 4-Point Star Handle on Outer Circular Library Progress Ring
        const ringShell = $('cf-wheel-ring-shell');
        const starHandle = $('cf-wheel-star-handle');
        if (ringShell && starHandle) {
          let lastStarRatio = 0;
          let lastStarCardIdx = -1;
          let starPaintRaf = 0;
          const applyStarDrag = (clientX, clientY, isStart = false) => {
            if (!cfState.items.length || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
            const r = ringShell.getBoundingClientRect();
            if (!r.width || !r.height) return;
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            // 0 deg at 12 o'clock, sweeping clockwise 0..360
            let deg = (Math.atan2(clientY - cy, clientX - cx) * (180 / Math.PI)) + 90;
            if (deg < 0) deg += 360;
            let ratio = Math.max(0, Math.min(1, deg / 360));
            if (!isStart) {
              // Prevent accidental 0 <-> 1 wrap-around jump when crossing 12 o'clock
              if (lastStarRatio > 0.78 && ratio < 0.22) ratio = 1;
              else if (lastStarRatio < 0.22 && ratio > 0.78) ratio = 0;
            }
            lastStarRatio = ratio;
            stopCoverFlowAnim();
            cfState.pos = ratio * Math.max(0, cfState.items.length - 1);
            const cardIdx = Math.round(cfState.pos);
            if (cardIdx !== lastStarCardIdx) {
              if (!isStart && lastStarCardIdx >= 0) cfHaptic(4);
              lastStarCardIdx = cardIdx;
            }
            if (!starPaintRaf) {
              starPaintRaf = requestAnimationFrame(() => {
                starPaintRaf = 0;
                paintCoverFlow();
              });
            }
          };
          const onStarTouchMove = (e) => {
            if (!cfState.starDragging || e.touches.length !== 1) return;
            e.preventDefault();
            applyStarDrag(e.touches[0].clientX, e.touches[0].clientY, false);
          };
          const onStarMouseMove = (e) => {
            if (cfState.starDragging) applyStarDrag(e.clientX, e.clientY, false);
          };
          const detachStarWindow = () => {
            window.removeEventListener('touchmove', onStarTouchMove);
            window.removeEventListener('touchend', endStarDrag);
            window.removeEventListener('touchcancel', endStarDrag);
            window.removeEventListener('mousemove', onStarMouseMove);
            window.removeEventListener('mouseup', endStarDrag);
          };
          const startStarDrag = (clientX, clientY) => {
            if (!cfState.items.length) return;
            cfState.starDragging = true;
            lastStarRatio = cfState.items.length > 1 ? cfClampPos(cfState.pos) / (cfState.items.length - 1) : 0;
            lastStarCardIdx = Math.round(cfState.pos);
            starHandle.classList.add('is-dragging');
            window.addEventListener('touchmove', onStarTouchMove, { passive: false });
            window.addEventListener('touchend', endStarDrag, { passive: true });
            window.addEventListener('touchcancel', endStarDrag, { passive: true });
            window.addEventListener('mousemove', onStarMouseMove);
            window.addEventListener('mouseup', endStarDrag);
            cfHaptic(8);
            applyStarDrag(clientX, clientY, true);
          };
          const endStarDrag = () => {
            detachStarWindow();
            if (!cfState.starDragging) return;
            cfState.starDragging = false;
            lastStarCardIdx = -1;
            starHandle.classList.remove('is-dragging');
            if (starPaintRaf) {
              cancelAnimationFrame(starPaintRaf);
              starPaintRaf = 0;
            }
            paintCoverFlow();
            cfHaptic(4);
            animateCoverFlowTo(Math.round(cfState.pos));
          };
          starHandle.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            e.stopPropagation();
            e.preventDefault();
            startStarDrag(e.touches[0].clientX, e.touches[0].clientY);
          }, { passive: false });
          starHandle.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            startStarDrag(e.clientX, e.clientY);
          });
        }

        // True Rotational Touch Scrubbing on Liquid Glass Click Wheel (no inner glowing dot)
        const wheel = $('cf-wheel');
        if (wheel) {
          const getWheelPolar = (clientX, clientY) => {
            const r = wheel.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const dx = clientX - cx;
            const dy = clientY - cy;
            return {
              angle: Math.atan2(dy, dx) * (180 / Math.PI),
              dist: Math.hypot(dx, dy),
              radius: r.width / 2
            };
          };
          const onWheelDown = (clientX, clientY, target) => {
            if (target && target.closest && target.closest('#cf-wheel-center')) return;
            const p = getWheelPolar(clientX, clientY);
            if (p.dist < p.radius * 0.36 || p.dist > p.radius * 1.08) return;
            closeCoverFlowRadialFans();
            stopCoverFlowAnim();
            cfState.wheelScrubbing = true;
            cfState.wheelMoved = false;
            cfState.wheelLastAngle = p.angle;
            cfState.wheelAccumDeg = 0;
            wheel.classList.add('is-scrubbing');
          };
          let lastWheelCardIdx = -1;
          const onWheelMove = (clientX, clientY) => {
            if (!cfState.wheelScrubbing || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
            const p = getWheelPolar(clientX, clientY);
            let delta = p.angle - cfState.wheelLastAngle;
            if (delta > 180) delta -= 360;
            if (delta < -180) delta += 360;
            cfState.wheelLastAngle = p.angle;
            cfState.wheelAccumDeg += Math.abs(delta);
            if (cfState.wheelAccumDeg > 9) cfState.wheelMoved = true;
            // ~24 degrees clockwise = +1 cover
            cfState.pos = cfClampPos(cfState.pos + delta / 24);
            const cardIdx = Math.round(cfState.pos);
            if (cardIdx !== lastWheelCardIdx) {
              if (lastWheelCardIdx >= 0) cfHaptic(4);
              lastWheelCardIdx = cardIdx;
            }
            impulseCoverFlowWheelBoost(delta);
            paintCoverFlow();
          };
          const onWheelUp = () => {
            if (!cfState.wheelScrubbing) return;
            cfState.wheelScrubbing = false;
            lastWheelCardIdx = -1;
            wheel.classList.remove('is-scrubbing');
            if (cfState.wheelMoved) {
              animateCoverFlowTo(Math.round(cfState.pos));
            }
            setTimeout(() => { cfState.wheelMoved = false; }, 35);
          };

          wheel.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) {
              onWheelDown(e.touches[0].clientX, e.touches[0].clientY, e.target);
            }
          }, { passive: true });
          wheel.addEventListener('touchmove', (e) => {
            if (cfState.wheelScrubbing && e.touches.length === 1) {
              e.preventDefault();
              onWheelMove(e.touches[0].clientX, e.touches[0].clientY);
            }
          }, { passive: false });
          wheel.addEventListener('touchend', onWheelUp, { passive: true });
          wheel.addEventListener('touchcancel', onWheelUp, { passive: true });

          wheel.addEventListener('mousedown', (e) => {
            if (e.button === 0) onWheelDown(e.clientX, e.clientY, e.target);
          });
          window.addEventListener('mousemove', (e) => {
            if (cfState.wheelScrubbing) onWheelMove(e.clientX, e.clientY);
          });
          window.addEventListener('mouseup', onWheelUp);
        }

        // Responsive viewport & orientation re-centering + Dock rim progress path refresh
        const handleCfResize = (forceSnap = false) => {
          invalidateRibbonTextSprite();
          if (state.activeView === 'library' && state.libViewMode === 'coverflow') {
            if (!isCoverFlowRibbonMode()) {
              stopRibbonCruiseLoop();
              if (forceSnap) stopCoverFlowAnim();
              snapCoverFlowCenterIfIdle(Boolean(forceSnap));
            }
            paintCoverFlow();
            syncCoverFlowDockRimBars();
            syncCoverFlowWheelFx();
          }
        };
        window.addEventListener('resize', () => handleCfResize(false));
        window.addEventListener('orientationchange', () => {
          closeCoverFlowRadialFans();
          setTimeout(() => handleCfResize(true), 120);
          setTimeout(() => handleCfResize(true), 320);
        });
        const cfRootEl = $('lib-coverflow');
        if (cfRootEl && typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(() => {
            cfState._vw = window.innerWidth || 390;
            cfState._vh = window.innerHeight || 844;
            if (state.activeView === 'library' && state.libViewMode === 'coverflow' && !cfRootEl.classList.contains('hidden')) {
              if (!isCoverFlowRibbonMode()) snapCoverFlowCenterIfIdle(false);
              paintCoverFlow();
              syncCoverFlowDockRimBars();
            }
          });
          ro.observe(cfRootEl);
        }

        // Desktop Keyboard Navigation (ArrowLeft / ArrowRight / Enter / Escape)
        window.addEventListener('keydown', (e) => {
          if (state.activeView !== 'library' || state.libViewMode !== 'coverflow') return;
          if (isNowPlayingOpen() || hasOpenSheetOrModal()) return;
          const tag = document.activeElement?.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA') return;
          if (e.key === 'Escape' && cfState.ribbonInspecting) {
            e.preventDefault();
            closeRibbonInspect();
            return;
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            bumpRibbonCruiseCooldown(3200);
            animateCoverFlowTo(Math.round(cfState.pos) - 1);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            bumpRibbonCruiseCooldown(3200);
            animateCoverFlowTo(Math.round(cfState.pos) + 1);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (isCoverFlowRibbonMode()) openRibbonInspect(cfNormalizeIdx(cfState.pos));
            else activateCoverFlowFocusedItem();
          }
        });
      }

      function bindCoverFlowGroupFlipOnce() {
        if (cfState.groupFlipBound) return;
        cfState.groupFlipBound = true;
        const backdrop = $('cf-gf-backdrop');
        const closeBtn = $('btn-cf-gf-close');
        const playAllBtn = $('btn-cf-gf-playall');
        const listEl = $('cf-gf-track-list');
        if (backdrop) backdrop.addEventListener('click', (e) => { e.stopPropagation(); closeCoverFlowGroupFlip(false); });
        if (closeBtn) closeBtn.addEventListener('click', (e) => { e.stopPropagation(); closeCoverFlowGroupFlip(false); });
        if (playAllBtn) {
          playAllBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const item = cfState.groupFlipItem;
            const ids = (item && Array.isArray(item.trackIds)) ? item.trackIds.filter((id) => state.tracks.some((t) => t.id === id)) : [];
            if (!ids.length) return showToast('暂无可播放歌曲');
            cfHaptic(9);
            setPlaybackQueue(ids, { type: item.kind, id: item.name, label: item.name }, { currentId: ids[0] });
            await loadTrack(ids[0], true);
            saveAppState();
            syncCoverFlowGroupFlipPlayingState();
          });
        }
        if (listEl) {
          ['touchstart', 'touchmove', 'touchend', 'pointerdown', 'wheel'].forEach((ev) => {
            listEl.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
          });
          listEl.addEventListener('click', async (e) => {
            e.stopPropagation();
            const row = e.target && e.target.closest ? e.target.closest('.cf-gf-track-row[data-track-id]') : null;
            if (!row) return;
            const tid = row.dataset.trackId;
            const item = cfState.groupFlipItem;
            if (!tid || !item) return;
            cfHaptic(8);
            if (tid === state.currentTrackId) {
              await togglePlayPause();
              syncCoverFlowGroupFlipPlayingState();
              return;
            }
            const ids = (item.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
            if (ids.length) {
              setPlaybackQueue(ids, { type: item.kind, id: item.name, label: item.name }, { currentId: tid });
            }
            await loadTrack(tid, true);
            saveAppState();
            syncCoverFlowGroupFlipPlayingState();
          });
        }
      }

      function syncCoverFlowGroupFlipPlayingState() {
        const listEl = $('cf-gf-track-list');
        if (!listEl) return;
        const curId = state.currentTrackId || '';
        const rows = listEl.querySelectorAll('.cf-gf-track-row[data-track-id]');
        rows.forEach((row, idx) => {
          const isCur = Boolean(curId && row.dataset.trackId === curId);
          row.classList.toggle('is-playing', isCur);
          const numEl = row.querySelector('.cf-gf-track-num');
          if (numEl) {
            numEl.innerHTML = isCur
              ? '<span class="cf-gf-eq-dot" aria-hidden="true"></span>'
              : String(idx + 1).padStart(2, '0');
          }
        });
      }

      function openCoverFlowGroupFlip(item, sourceCardEl = null, itemIdx = -1) {
        if (!item || (item.kind !== 'album' && item.kind !== 'artist')) return;
        bindCoverFlowGroupFlipOnce();
        const cfEl = $('lib-coverflow');
        const overlay = $('cf-group-flip-overlay');
        const scene = $('cf-gf-scene');
        const card = $('cf-gf-card');
        const listEl = $('cf-gf-track-list');
        if (!cfEl || !overlay || !scene || !card || !listEl) return;

        if (cfState.groupFlipTimer) {
          clearTimeout(cfState.groupFlipTimer);
          cfState.groupFlipTimer = 0;
        }
        if (cfState.groupFlipSourceEl) {
          cfState.groupFlipSourceEl.classList.remove('is-gf-hidden');
          cfState.groupFlipSourceEl = null;
        }
        closeCoverFlowRadialFans();
        closeCoverFlowSearch();
        if (typeof stopCoverFlowLyricFx === 'function') stopCoverFlowLyricFx();
        cfHaptic(10);

        const trackMap = new Map();
        for (let i = 0; i < state.tracks.length; i++) trackMap.set(state.tracks[i].id, state.tracks[i]);
        const validTracks = [];
        const rawIds = Array.isArray(item.trackIds) ? item.trackIds : [];
        for (let i = 0; i < rawIds.length; i++) {
          const raw = trackMap.get(rawIds[i]);
          if (raw) validTracks.push({ raw, disp: getTrackDisplay(raw) });
        }

        const coverRaw = item.cover || (validTracks[0] && validTracks[0].disp.cover) || DEFAULT_APP_COVER;
        const hiCover = typeof upgradeCoverUrlForMotion === 'function' ? upgradeCoverUrlForMotion(coverRaw) : coverRaw;
        const isArtist = item.kind === 'artist';

        const frontImg = $('cf-gf-front-cover');
        const blurImg = $('cf-gf-back-blur');
        const thumbImg = $('cf-gf-thumb');
        if (frontImg) frontImg.src = hiCover || DEFAULT_APP_COVER;
        if (blurImg) blurImg.src = coverRaw || DEFAULT_APP_COVER;
        if (thumbImg) thumbImg.src = getCoverFlowThumbUrl(coverRaw || DEFAULT_APP_COVER);
        card.classList.toggle('is-artist-card', isArtist);

        const titleEl = $('cf-gf-title');
        const subEl = $('cf-gf-sub');
        if (titleEl) titleEl.textContent = item.name || item.title || (isArtist ? '未知歌手' : '未知专辑');
        if (subEl) {
          if (isArtist) {
            const albumCount = new Set(validTracks.map((x) => x.disp.album || '未知专辑')).size;
            subEl.textContent = `${albumCount} 张专辑 · 共 ${validTracks.length} 首歌曲`;
          } else {
            const primaryArt = validTracks[0]?.disp.artist || item.sub || '未知歌手';
            subEl.textContent = `${primaryArt} · 共 ${validTracks.length} 首歌曲`;
          }
        }

        const curId = state.currentTrackId || '';
        const albumMainArtist = !isArtist ? (validTracks[0]?.disp.artist || '') : '';
        if (!validTracks.length) {
          listEl.innerHTML = '<div class="py-10 text-center text-xs text-white/45">该分组暂无歌曲</div>';
        } else {
          listEl.innerHTML = validTracks.map(({ raw, disp }, i) => {
            const isCur = Boolean(curId && raw.id === curId);
            const durText = (Number.isFinite(raw.duration) && raw.duration > 0) ? formatTime(raw.duration) : '';
            const subLine = isArtist
              ? (disp.album && disp.album !== '未知专辑' ? disp.album : '')
              : (disp.artist && disp.artist !== albumMainArtist ? disp.artist : '');
            return `
              <button type="button" class="cf-gf-track-row${isCur ? ' is-playing' : ''}" data-track-id="${escapeHtml(raw.id)}" role="listitem">
                <span class="cf-gf-track-num">${isCur ? '<span class="cf-gf-eq-dot" aria-hidden="true"></span>' : String(i + 1).padStart(2, '0')}</span>
                <div class="min-w-0 flex-1">
                  <div class="cf-gf-track-title truncate">${escapeHtml(disp.title || '未知曲目')}</div>
                  ${subLine ? `<div class="cf-gf-track-sub truncate">${escapeHtml(subLine)}</div>` : ''}
                </div>
                ${durText ? `<span class="cf-gf-track-dur">${durText}</span>` : ''}
              </button>`;
          }).join('');
        }
        listEl.scrollTop = 0;

        // Measure source Cover Flow card rect so the 3D flip starts from its exact on-screen position & scale
        const sleeveEl = sourceCardEl ? (sourceCardEl.querySelector('.cf-sleeve') || sourceCardEl) : null;
        if (sleeveEl) {
          const cfRect = cfEl.getBoundingClientRect();
          const sRect = sleeveEl.getBoundingClientRect();
          const targetW = Math.min(cfRect.width * (isCoverFlowLandscape() ? 0.64 : 0.85), isCoverFlowLandscape() ? 430 : 326);
          const targetH = Math.min(cfRect.height * (isCoverFlowLandscape() ? 0.78 : 0.50), isCoverFlowLandscape() ? 286 : 384);
          const padTop = isCoverFlowLandscape() ? 16 : 62;
          const padBot = isCoverFlowLandscape() ? 18 : 88;
          const centerX = cfRect.left + cfRect.width * 0.5;
          const centerY = cfRect.top + padTop + (cfRect.height - padTop - padBot) * 0.5;
          const dx = (sRect.left + sRect.width * 0.5) - centerX;
          const dy = (sRect.top + sRect.height * 0.5) - centerY;
          const sx = Math.max(0.32, Math.min(1.05, sRect.width / Math.max(1, targetW)));
          const sy = Math.max(0.32, Math.min(1.05, sRect.height / Math.max(1, targetH)));
          scene.style.setProperty('--gf-from-dx', `${dx.toFixed(1)}px`);
          scene.style.setProperty('--gf-from-dy', `${dy.toFixed(1)}px`);
          scene.style.setProperty('--gf-from-sx', sx.toFixed(3));
          scene.style.setProperty('--gf-from-sy', sy.toFixed(3));
        } else {
          scene.style.setProperty('--gf-from-dx', '0px');
          scene.style.setProperty('--gf-from-dy', '0px');
          scene.style.setProperty('--gf-from-sx', '0.68');
          scene.style.setProperty('--gf-from-sy', '0.58');
        }

        cfState.groupFlipOpen = true;
        cfState.groupFlipClosing = false;
        cfState.groupFlipItem = item;
        cfState.groupFlipIdx = itemIdx;
        if (sourceCardEl) {
          cfState.groupFlipSourceEl = sourceCardEl;
          sourceCardEl.classList.add('is-gf-hidden');
        }

        cfEl.classList.remove('cf-group-flipped');
        overlay.setAttribute('aria-hidden', 'false');
        cfEl.classList.add('cf-group-flipping');
        void scene.offsetWidth;
        requestAnimationFrame(() => {
          if (!cfState.groupFlipOpen) return;
          cfEl.classList.add('cf-group-flipped');
          syncRibbonCruiseLoop();
        });
      }

      function closeCoverFlowGroupFlip(immediate = false) {
        const cfEl = $('lib-coverflow');
        const overlay = $('cf-group-flip-overlay');
        if (cfState.groupFlipTimer) {
          clearTimeout(cfState.groupFlipTimer);
          cfState.groupFlipTimer = 0;
        }
        const wasOpen = cfState.groupFlipOpen || cfState.groupFlipClosing;
        cfState.groupFlipOpen = false;
        const finish = () => {
          cfState.groupFlipClosing = false;
          cfState.groupFlipItem = null;
          cfState.groupFlipIdx = -1;
          if (cfState.groupFlipSourceEl) {
            cfState.groupFlipSourceEl.classList.remove('is-gf-hidden');
            cfState.groupFlipSourceEl = null;
          }
          if (overlay) overlay.setAttribute('aria-hidden', 'true');
          if (cfEl) cfEl.classList.remove('cf-group-flipping', 'cf-group-flipped');
          syncRibbonCruiseLoop();
        };
        if (immediate || !wasOpen || !cfEl) {
          finish();
          return;
        }
        cfState.groupFlipClosing = true;
        cfHaptic(6);
        cfEl.classList.remove('cf-group-flipped');
        cfState.groupFlipTimer = setTimeout(() => {
          cfState.groupFlipTimer = 0;
          if (!cfState.groupFlipOpen) finish();
        }, 500);
      }

      function renderCoverFlow() {
        const cfEl = $('lib-coverflow');
        if (!cfEl) return;
        bindCoverFlowEventsOnce();
        if (cfState.groupFlipOpen) closeCoverFlowGroupFlip(true);

        const tab = getActiveCoverFlowTab();
        syncCoverFlowTabPills();

        const items = buildCoverFlowItems(tab);
        const nextSig = `${tab}|${state.cfPlaylistId || ''}|${state.musicSource}|${state.sortMode}|${state.albumSortMode}|${state.artistSortMode}|${items.length}|${items.slice(0, 6).map((i) => i.key).join(',')}`;
        cfState.items = items;

        if (cfState.lastSig !== nextSig) {
          cfState.lastSig = nextSig;
          let startIdx = state.cfPlaylistId ? 0 : (cfState.posByTab[tab] || 0);
          if (tab === 'songs' && !state.cfPlaylistId && state.currentTrackId) {
            const playingIdx = items.findIndex((it) => it.trackId === state.currentTrackId);
            if (playingIdx >= 0 && startIdx === 0) startIdx = playingIdx;
          }
          cfState.pos = cfClampPos(startIdx);
          cfState.targetPos = cfState.pos;
          cfState.lastIntIdx = -1;
        } else {
          cfState.pos = isCoverFlowRibbonMode() ? cfWrapRibbonPos(cfState.pos) : cfClampPos(Math.round(cfState.pos));
          cfState.targetPos = cfState.pos;
        }
        if (!isCoverFlowRibbonMode()) {
          stopRibbonCruiseLoop();
          stopCoverFlowAnim();
          snapCoverFlowCenterIfIdle(true);
        }
        paintCoverFlow();
        updateCoverFlowLiveLyric(true);
        syncCoverFlowWheelFx();
        syncRibbonCruiseLoop();
        requestAnimationFrame(() => syncCoverFlowDockRimBars());
      }


