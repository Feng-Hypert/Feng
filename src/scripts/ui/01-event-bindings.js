      // =========================================================================
      // BIND ALL UI EVENTS
      // =========================================================================
      // Preview under the finger with 1:1 liquid-glass tracking, then activate once on release.
      function bindGlassSelector(selector) {
        const buttons = [...document.querySelectorAll(selector)];
        const rail = buttons[0]?.closest?.('#bottom-tab-dock-pill') || buttons[0]?.parentElement;
        if (!rail || !window.PointerEvent || rail.dataset.glassSelectorBound === '1') return;
        rail.dataset.glassSelectorBound = '1';
        const lens = document.createElement('i');
        lens.className = 'glass-selector-lens';
        lens.setAttribute('aria-hidden', 'true');
        rail.classList.add('glass-selector');
        rail.append(lens);
        const skySweep = rail.id === 'bottom-tab-dock-pill' || rail.classList.contains('glass-sky-sweep');
        let drag = null;
        let suppressClickUntil = 0;
        let releaseTimer = 0;
        let moveRaf = 0;
        let pendingCoord = null;

        const clearSkySweepVars = () => {
          if (!skySweep) return;
          for (let i = 0; i < buttons.length; i++) {
            buttons[i].style.removeProperty('--glass-hit');
            buttons[i].style.removeProperty('--glass-icon-rgb');
          }
        };

        const rubberClamp = (val, min, max, over = 6) => {
          if (val < min) {
            const d = min - val;
            return min - over * (1 - Math.exp(-d / (over * 2.2)));
          }
          if (val > max) {
            const d = val - max;
            return max + over * (1 - Math.exp(-d / (over * 2.2)));
          }
          return val;
        };

        const renderLensAt = (pos, isSettling = false) => {
          if (!drag) return;
          const { items, vertical } = drag;
          const first = items[0];
          const last = items[items.length - 1];
          const minC = first.center;
          const maxC = last.center;
          const clamped = isSettling
            ? Math.max(minC, Math.min(maxC, pos))
            : rubberClamp(pos, minC, maxC, 6);

          let bestIdx = 0;
          let bestDist = Infinity;
          for (let i = 0; i < items.length; i++) {
            const d = Math.abs(items[i].center - pos);
            if (d < bestDist) { bestDist = d; bestIdx = i; }
          }
          if (bestIdx !== drag.index) {
            if (drag.index >= 0) buttons[drag.index]?.classList.remove('glass-preview');
            buttons[bestIdx].classList.add('glass-preview');
            if (drag.index >= 0 && drag.moved) {
              triggerHaptic(4);
              drag.ticked = true;
            }
            drag.index = bestIdx;
          }

          // Smoothly interpolate lens dimension between neighboring buttons so unequal tabs align cleanly
          const spanPos = Math.max(minC, Math.min(maxC, pos));
          let lo = 0;
          for (let i = 0; i < items.length - 1; i++) {
            if (spanPos >= items[i].center) lo = i;
          }
          const hi = Math.min(items.length - 1, lo + 1);
          const span = Math.max(1, items[hi].center - items[lo].center);
          const t = hi === lo ? 0 : Math.max(0, Math.min(1, (spanPos - items[lo].center) / span));
          const curW = items[lo].w + (items[hi].w - items[lo].w) * t;
          const curH = items[lo].h + (items[hi].h - items[lo].h) * t;
          const curHalf = (vertical ? curH : curW) / 2;
          const firstHalf = (vertical ? first.h : first.w) / 2;
          const delta = (clamped - curHalf) - (minC - firstHalf);

          lens.style.width = curW.toFixed(1) + 'px';
          lens.style.height = curH.toFixed(1) + 'px';
          lens.style.transform = vertical
            ? `translate3d(0,${delta.toFixed(2)}px,0)`
            : `translate3d(${delta.toFixed(2)}px,0,0)`;

          if (skySweep) {
            for (let i = 0; i < items.length; i++) {
              const btnHalf = (vertical ? items[i].h : items[i].w) / 2;
              const reach = Math.max(1, (curHalf + btnHalf) * 0.78);
              const dist = Math.abs(items[i].center - clamped);
              const rawHit = Math.max(0, Math.min(1, 1 - dist / reach));
              const e = rawHit * rawHit * (3 - 2 * rawHit);
              const r = Math.round(255 + (56 - 255) * e);
              const g = Math.round(255 + (189 - 255) * e);
              const b = Math.round(255 + (248 - 255) * e);
              buttons[i].style.setProperty('--glass-hit', e.toFixed(3));
              buttons[i].style.setProperty('--glass-icon-rgb', `${r}, ${g}, ${b}`);
            }
          }
        };

        const flushMove = () => {
          moveRaf = 0;
          if (!drag || pendingCoord == null) return;
          const coord = pendingCoord;
          pendingCoord = null;
          const travel = Math.abs(coord - drag.origin);
          const moveThreshold = drag.fromPill ? 14 : 4;
          if (travel >= moveThreshold) drag.moved = true;
          if (drag.fromPill && !drag.moved) return;
          // Decay initial finger-grab offset smoothly over first 24px so movement begins on pixel 1 with zero jump
          const decay = Math.max(0, 1 - travel / 24);
          renderLensAt(coord - drag.grabOffset * decay, false);
        };

        const detachWinListeners = () => {
          window.removeEventListener('pointermove', onPointerMove, true);
          window.removeEventListener('pointerup', finish, true);
          window.removeEventListener('pointercancel', finish, true);
        };

        const finish = (ev) => {
          if (!drag) return;
          if (ev && ev.pointerId != null && ev.pointerId !== drag.id) return;
          if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; }
          detachWinListeners();
          const pid = drag.id;
          try {
            if (typeof rail.hasPointerCapture === 'function' && rail.hasPointerCapture(pid)) {
              rail.releasePointerCapture(pid);
            }
          } catch {}
          const commit = Boolean(ev && ev.type === 'pointerup');
          if (commit) {
            const rawCoord = (ev && Number.isFinite(drag.vertical ? ev.clientY : ev.clientX))
              ? (drag.vertical ? ev.clientY : ev.clientX)
              : pendingCoord;
            pendingCoord = null;
            if (rawCoord != null) {
              const travel = Math.abs(rawCoord - drag.origin);
              const moveThreshold = drag.fromPill ? 14 : 4;
              if (travel >= moveThreshold) drag.moved = true;
              if (drag.moved) {
                const decay = Math.max(0, 1 - travel / 24);
                renderLensAt(rawCoord - drag.grabOffset * decay, false);
              }
            }
          }
          const { index, items, fromPill, moved, ticked } = drag;
          const target = buttons[index] || buttons[0];
          rail.classList.remove('is-tracking');
          rail.classList.add('is-settling');
          renderLensAt(items[index >= 0 ? index : 0].center, true);
          if (target) target.classList.remove('glass-preview');
          drag = null;
          pendingCoord = null;
          clearTimeout(releaseTimer);
          releaseTimer = setTimeout(() => {
            rail.classList.remove('is-settling');
            clearSkySweepVars();
          }, 240);
          if (commit && target) {
            suppressClickUntil = performance.now() + 360;
            if (!ticked) triggerHaptic(6);
            if (moved && rail.id === 'bottom-tab-dock-pill' && state.dockCollapsed) {
              state.dockCollapsed = false;
              syncNativeDockState();
            }
            if (!fromPill || moved) target.click();
          } else {
            clearSkySweepVars();
            suppressClickUntil = performance.now() + 220;
          }
        };

        const onPointerMove = (ev) => {
          if (!drag || ev.pointerId !== drag.id) return;
          const list = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : null;
          const latest = list && list.length ? list[list.length - 1] : ev;
          pendingCoord = drag.vertical ? latest.clientY : latest.clientX;
          if (!moveRaf) moveRaf = requestAnimationFrame(flushMove);
        };

        rail.addEventListener('pointerdown', ev => {
          if (!ev.isPrimary || (ev.button != null && ev.button !== 0)) return;
          if (drag) finish(null);
          // In landscape the dock can be flagged collapsed while all tabs are still visible.
          const fromPill = rail.id === 'bottom-tab-dock-pill' && state.dockCollapsed &&
            buttons.some(button => !button.offsetWidth);
          if (fromPill) {
            state.dockCollapsed = false;
            syncNativeDockState();
          }
          if (buttons.some(b => !b.offsetWidth || !b.offsetHeight)) return;
          const first = buttons[0];
          const vertical = buttons.length > 1 && buttons[1].offsetTop > first.offsetTop + first.offsetHeight / 2;
          const items = buttons.map(btn => {
            const r = btn.getBoundingClientRect();
            return {
              center: vertical ? r.top + r.height / 2 : r.left + r.width / 2,
              w: btn.offsetWidth,
              h: btn.offsetHeight
            };
          });
          const origin = vertical ? ev.clientY : ev.clientX;
          const hitBtn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('button') : null;
          let startIdx = hitBtn ? buttons.indexOf(hitBtn) : -1;
          if (startIdx < 0) {
            // Landed on inner padding/gap of the pill -> resolve nearest button so zero touches are lost
            let bestDist = Infinity;
            for (let i = 0; i < items.length; i++) {
              const d = Math.abs(items[i].center - origin);
              if (d < bestDist) { bestDist = d; startIdx = i; }
            }
          }
          if (startIdx < 0) return;

          // Capture on rail when supported, but NEVER bail if WebKit declines; window listeners guarantee continuity
          try { rail.setPointerCapture(ev.pointerId); } catch {}
          clearTimeout(releaseTimer);
          rail.classList.remove('is-settling');
          Object.assign(lens.style, {
            left: first.offsetLeft + 'px',
            top: first.offsetTop + 'px',
            width: items[startIdx].w + 'px',
            height: items[startIdx].h + 'px'
          });
          drag = {
            id: ev.pointerId,
            vertical,
            items,
            origin,
            fromPill,
            grabOffset: fromPill ? 0 : origin - items[startIdx].center,
            moved: false,
            index: -1
          };
          pendingCoord = null;
          rail.classList.add('is-tracking');
          renderLensAt(items[startIdx].center, false);
          window.addEventListener('pointermove', onPointerMove, true);
          window.addEventListener('pointerup', finish, true);
          window.addEventListener('pointercancel', finish, true);
        });

        // Prevent parent pull-to-refresh / scroll containers from stealing diagonal drags on mobile WebViews
        rail.addEventListener('touchstart', ev => {
          if (buttons.some(b => !b.offsetWidth || !b.offsetHeight)) return;
          ev.stopPropagation();
        }, { passive: true });
        rail.addEventListener('touchmove', ev => {
          if (!drag) return;
          ev.preventDefault();
          ev.stopPropagation();
        }, { passive: false });

        rail.addEventListener('lostpointercapture', () => {
          // Do not abort drag on spurious WebKit capture loss while window pointerup/move are still live
        });
        window.addEventListener('blur', () => finish(null));
        window.addEventListener('resize', () => finish(null));
        document.addEventListener('visibilitychange', () => { if (document.hidden) finish(null); });
        rail.addEventListener('click', ev => {
          if (!ev.isTrusted || ev.detail === 0) return;
          if (performance.now() < suppressClickUntil) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
          }
        }, true);
      }

      function buildMiniTaperMaskPath(w, r, inset, arcR, angleDeg, midHalfW, endHalfW, taperSpanDeg) {
        const radMax = (angleDeg * Math.PI) / 180;
        const samples = [];
        const steps = 20;
        for (let i = 0; i <= steps; i++) {
          const th = radMax * (1 - i / steps);
          const x = r - arcR * Math.sin(th);
          const y = r - arcR * Math.cos(th);
          const degFromEnd = angleDeg - (th * 180) / Math.PI;
          const u = Math.min(1, Math.max(0, degFromEnd / taperSpanDeg));
          const ease = u * u * (3 - 2 * u);
          samples.push({ x, y, nx: -Math.sin(th), ny: -Math.cos(th), hw: endHalfW + (midHalfW - endHalfW) * ease });
        }
        samples.push({ x: w - r, y: inset, nx: 0, ny: -1, hw: midHalfW });
        for (let i = 1; i <= steps; i++) {
          const th = (radMax * i) / steps;
          const x = (w - r) + arcR * Math.sin(th);
          const y = r - arcR * Math.cos(th);
          const degFromEnd = angleDeg - (th * 180) / Math.PI;
          const u = Math.min(1, Math.max(0, degFromEnd / taperSpanDeg));
          const ease = u * u * (3 - 2 * u);
          samples.push({ x, y, nx: Math.sin(th), ny: -Math.cos(th), hw: endHalfW + (midHalfW - endHalfW) * ease });
        }
        const outer = samples.map((p) => `${(p.x + p.nx * p.hw).toFixed(2)},${(p.y + p.ny * p.hw).toFixed(2)}`);
        const inner = samples.slice().reverse().map((p) => `${(p.x - p.nx * p.hw).toFixed(2)},${(p.y - p.ny * p.hw).toFixed(2)}`);
        return `M ${outer[0]} L ${outer.slice(1).join(' L ')} L ${inner.join(' L ')} Z`;
      }

      function syncDockRimPath(barId, prefix) {
        const bar = $(barId);
        const svg = $(`${prefix}-progress-svg`);
        const track = $(`${prefix}-progress-track`);
        const glow = $(`${prefix}-progress-glow`);
        const fill = $(`${prefix}-progress-fill`);
        const taperMask = $(`${prefix}-progress-taper-mask`);
        const taperShape = $(`${prefix}-progress-taper-shape`);
        if (!bar || !track || !fill) return false;
        const w = bar.offsetWidth || bar.clientWidth;
        const h = bar.offsetHeight || bar.clientHeight;
        if (w < 60 || h < 20) return false;
        const inset = 0.8;
        const r = Math.min(26, h / 2);
        const arcR = Math.max(4, r - inset);
        const angleDeg = 78;
        const rad = (angleDeg * Math.PI) / 180;
        const xL = (r - arcR * Math.sin(rad)).toFixed(2);
        const yL = (r - arcR * Math.cos(rad)).toFixed(2);
        const xR = (w - Number(xL)).toFixed(2);
        const d = `M ${xL},${yL} A ${arcR},${arcR} 0 0 1 ${r},${inset} L ${w - r},${inset} A ${arcR},${arcR} 0 0 1 ${xR},${yL}`;
        if (fill.getAttribute('d') === d && Number(fill.dataset.totalLen) > 0) {
          if (typeof DockStarScrub !== 'undefined') DockStarScrub.resize(prefix, w, h, r);
          return true;
        }
        if (svg) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        if (taperMask) {
          taperMask.setAttribute('x', '-12');
          taperMask.setAttribute('y', '-12');
          taperMask.setAttribute('width', String(w + 24));
          taperMask.setAttribute('height', String(h + 24));
        }
        if (taperShape) {
          taperShape.setAttribute('d', buildMiniTaperMaskPath(w, r, inset, arcR, angleDeg, 1.35, 0.28, 68));
        }
        track.setAttribute('d', d);
        if (glow) glow.setAttribute('d', d);
        fill.setAttribute('d', d);
        const len = fill.getTotalLength();
        fill.dataset.totalLen = String(len);
        fill.dataset.barW = String(w);
        fill.dataset.barH = String(h);
        fill.dataset.barR = String(r);
        fill.style.strokeDasharray = `${len}`;
        if (glow) glow.style.strokeDasharray = `${len}`;
        if (typeof DockStarScrub !== 'undefined') DockStarScrub.resize(prefix, w, h, r);
        return len > 0;
      }

      let _clicklessSeekToken = 0;
      let _clicklessSeekTimer = 0;
      function performClicklessSeek(targetSec) {
        if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
        const clampedSec = Math.max(0, Math.min(Math.max(0, audio.duration - 0.1), Number(targetSec) || 0));
        const token = ++_clicklessSeekToken;
        if (_clicklessSeekTimer) {
          clearTimeout(_clicklessSeekTimer);
          _clicklessSeekTimer = 0;
        }
        const canMicroFade = Boolean(
          state.isPlaying &&
          !hasNativeAudioBridge() &&
          typeof audioCtx !== 'undefined' && audioCtx && audioCtx.state === 'running' &&
          typeof masterGainNode !== 'undefined' && masterGainNode && masterGainNode.gain
        );
        if (canMicroFade) {
          try {
            const now = audioCtx.currentTime;
            masterGainNode.gain.cancelScheduledValues(now);
            masterGainNode.gain.setValueAtTime(Math.max(0.0005, masterGainNode.gain.value), now);
            masterGainNode.gain.linearRampToValueAtTime(0.0005, now + 0.015);
          } catch {}
          _clicklessSeekTimer = setTimeout(() => {
            _clicklessSeekTimer = 0;
            if (token !== _clicklessSeekToken) return;
            try { audio.currentTime = clampedSec; } catch {}
            if (typeof syncActiveLyric === 'function') syncActiveLyric(true);
            setTimeout(() => {
              if (token !== _clicklessSeekToken) return;
              if (typeof applyMasterGain === 'function') applyMasterGain(0.042);
            }, 22);
          }, 18);
          return;
        }
        try { audio.currentTime = clampedSec; } catch {}
        if (typeof syncActiveLyric === 'function') syncActiveLyric(true);
      }

      const DockStarScrub = (() => {
        const SVG_NS = 'http://www.w3.org/2000/svg';
        const BAR_COUNT = 36;
        const WAVE_H = 114;
        const DOCK_OVERLAP = 26;
        const BASE_Y = WAVE_H - DOCK_OVERLAP;
        const configs = {
          mini: { barId: 'mini-player-bar', prefix: 'mini' },
          'cf-dock': { barId: 'cf-bottom-dock-inner', prefix: 'cf-dock' }
        };
        const pools = Object.create(null);
        let activePrefix = null;
        let activePointerId = null;
        let activePct = 0;
        let activeSec = 0;
        let activeStarX = 0;
        let activeTilt = 0;
        let targetTilt = 0;
        let dragVelocity = 0;
        let lastMoveX = 0;
        let lastMoveTs = 0;
        let lastEdgeHit = 0;
        let rafId = 0;
        let lastFrameTs = 0;
        let prevNativeBass = 0;
        let prevFftBass = 0;
        let onsetPulse = 0;
        let groovePhase = 0;
        let retractTimer = 0;
        let suppressClickUntil = 0;
        let keySeekTimer = 0;
        const curLevels = new Float32Array(BAR_COUNT);
        const targetLevels = new Float32Array(BAR_COUNT);
        const peakEnergies = new Float32Array(BAR_COUNT);

        const svgEl = (tag, attrs) => {
          const n = document.createElementNS(SVG_NS, tag);
          if (attrs) {
            for (const k of Object.keys(attrs)) n.setAttribute(k, String(attrs[k]));
          }
          return n;
        };

        const isReducedMotion = () => (
          typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        );

        const isLightTheme = () => document.documentElement.classList.contains('light-theme');

        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

        const dockTopYAt = (x, w, r) => {
          if (x < r) {
            const dx = r - x;
            return r - Math.sqrt(Math.max(0, r * r - dx * dx));
          }
          if (x > w - r) {
            const dx = x - (w - r);
            return r - Math.sqrt(Math.max(0, r * r - dx * dx));
          }
          return 0;
        };

        const parseAnyRgb = (str) => {
          const s = String(str || '').trim();
          if (!s) return null;
          if (s.startsWith('#')) {
            const hex = s.length === 4
              ? `${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
              : s.slice(1, 7);
            if (/^[0-9a-fA-F]{6}$/.test(hex)) {
              return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
            }
          }
          if (typeof parseRgbTriplet === 'function') {
            const hit = parseRgbTriplet(s, null);
            if (Array.isArray(hit) && hit.length === 3) return hit;
          }
          const m = s.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
          return m ? [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)] : null;
        };

        const getAuroraPaletteStops = () => {
          const light = isLightTheme();
          let c1 = '#38bdf8';
          let c2 = '#818cf8';
          let c3 = '#2dd4bf';
          if (typeof cachedAuroraColors !== 'undefined' && cachedAuroraColors) {
            c1 = cachedAuroraColors.c1 || c1;
            c2 = cachedAuroraColors.c2 || c2;
            c3 = cachedAuroraColors.c3 || c3;
          } else {
            const rs = document.documentElement.style;
            c1 = rs.getPropertyValue('--aurora-1').trim() || c1;
            c2 = rs.getPropertyValue('--aurora-2').trim() || c2;
            c3 = rs.getPropertyValue('--aurora-3').trim() || c3;
          }
          const parsed1 = parseAnyRgb(c1);
          const parsed2 = parseAnyRgb(c2);
          const parsed3 = parseAnyRgb(c3);
          const mixRgb = (a, b, t) => [
            Math.round(a[0] + (b[0] - a[0]) * t),
            Math.round(a[1] + (b[1] - a[1]) * t),
            Math.round(a[2] + (b[2] - a[2]) * t)
          ];
          const tone = (rgb, isL) => {
            if (!rgb) return null;
            if (typeof rgbToHsl === 'function' && typeof hslToRgb === 'function') {
              const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
              const isChrom = s > 0.06;
              if (isL) {
                return hslToRgb(h, isChrom ? Math.min(0.92, Math.max(0.56, s * 1.24)) : 0.24, clamp(l, 0.48, 0.62));
              }
              return hslToRgb(h, isChrom ? Math.min(0.96, Math.max(0.48, s * 1.22)) : 0.16, clamp(l, 0.58, 0.76));
            }
            return rgb;
          };
          const r1 = tone(parsed1, light) || (light ? [42, 152, 226] : [56, 189, 248]);
          const r2 = tone(parsed2, light) || (light ? [116, 128, 236] : [129, 140, 248]);
          const r3 = tone(parsed3, light) || (light ? [42, 184, 174] : [45, 212, 191]);
          const m12 = mixRgb(r1, r2, 0.5);
          const m23 = mixRgb(r2, r3, 0.5);
          const hiTip = (rgb) => mixRgb(rgb, [255, 255, 255], light ? 0.36 : 0.66);
          const coreLine1 = mixRgb(r1, [255, 255, 255], light ? 0.18 : 0.58);
          const coreLine2 = mixRgb(m12, [255, 255, 255], light ? 0.14 : 0.46);
          const coreLine3 = mixRgb(r3, [255, 255, 255], light ? 0.20 : 0.54);
          const beamPalette = [r1, m12, r2, m23, r3].map((rgb) => ({
            tip: `rgb(${hiTip(rgb).join(',')})`,
            mid: `rgb(${rgb.join(',')})`,
            low: `rgba(${rgb.join(',')}, ${light ? '0.26' : '0.36'})`
          }));
          return {
            stops: [
              ['0%', `rgb(${coreLine1.join(',')})`],
              ['26%', `rgb(${r1.join(',')})`],
              ['54%', `rgb(${coreLine2.join(',')})`],
              ['80%', `rgb(${r3.join(',')})`],
              ['100%', `rgb(${coreLine3.join(',')})`]
            ],
            bloomStops: [
              ['0%', `rgba(${r1.join(',')}, ${light ? '0.62' : '0.92'})`],
              ['50%', `rgba(${r2.join(',')}, ${light ? '0.58' : '0.88'})`],
              ['100%', `rgba(${r3.join(',')}, ${light ? '0.62' : '0.92'})`]
            ],
            beamPalette,
            veilTop: `rgba(${r1.join(',')}, ${light ? '0.34' : '0.44'})`,
            veilMid: `rgba(${r2.join(',')}, ${light ? '0.16' : '0.20'})`,
            veilLow: `rgba(${r3.join(',')}, ${light ? '0.05' : '0.06'})`,
            veilZero: `rgba(${r3.join(',')}, 0)`,
            unplayedTip: light ? 'rgba(42, 76, 112, 0.42)' : 'rgba(226, 240, 255, 0.54)',
            unplayedMid: light ? 'rgba(42, 76, 112, 0.18)' : 'rgba(210, 228, 248, 0.20)',
            unplayedLine: light ? 'rgba(42, 76, 112, 0.28)' : 'rgba(226, 240, 255, 0.30)',
            anchorTip: `rgb(${hiTip(r1).join(',')})`,
            anchorMid: `rgba(${r1.join(',')}, ${light ? '0.56' : '0.78'})`,
            light
          };
        };

        const applyPoolPalette = (pool) => {
          if (!pool) return;
          const pal = getAuroraPaletteStops();
          for (let i = 0; i < pool.gradStops.length; i++) {
            const pair = pal.stops[i] || pal.stops[pal.stops.length - 1];
            pool.gradStops[i].setAttribute('offset', pair[0]);
            pool.gradStops[i].setAttribute('stop-color', pair[1]);
          }
          for (let i = 0; i < pool.bloomStops.length; i++) {
            const pair = pal.bloomStops[i] || pal.bloomStops[pal.bloomStops.length - 1];
            pool.bloomStops[i].setAttribute('offset', pair[0]);
            pool.bloomStops[i].setAttribute('stop-color', pair[1]);
          }
          for (let b = 0; b < pool.beamGrads.length; b++) {
            const bp = pal.beamPalette[b] || pal.beamPalette[0];
            const st = pool.beamGrads[b];
            st[0].setAttribute('stop-color', bp.tip);
            st[1].setAttribute('stop-color', bp.mid);
            st[2].setAttribute('stop-color', bp.low);
            st[3].setAttribute('stop-color', bp.low);
          }
          pool.unplayedBeamStops[0].setAttribute('stop-color', pal.unplayedTip);
          pool.unplayedBeamStops[1].setAttribute('stop-color', pal.unplayedMid);
          pool.unplayedBeamStops[2].setAttribute('stop-color', pal.unplayedMid);
          pool.veilStops[0].setAttribute('stop-color', pal.veilTop);
          pool.veilStops[1].setAttribute('stop-color', pal.veilMid);
          pool.veilStops[2].setAttribute('stop-color', pal.veilLow);
          pool.veilStops[3].setAttribute('stop-color', pal.veilZero);
          pool.anchorStops[0].setAttribute('stop-color', pal.anchorTip);
          pool.anchorStops[1].setAttribute('stop-color', pal.anchorMid);
          pool.anchorStops[2].setAttribute('stop-color', pal.veilZero);
          pool.lineUnplayed.setAttribute('stroke', pal.unplayedLine);
          pool.lineBloom.setAttribute('opacity', pal.light ? '0.42' : '0.62');
          pool.veilPlayed.setAttribute('opacity', pal.light ? '0.84' : '0.96');
          pool.isLight = pal.light;
        };

        const ensurePool = (prefix, w, r) => {
          const svg = $(`${prefix}-aurora-wave-svg`);
          if (!svg || w < 60) return null;
          let pool = pools[prefix];
          if (!pool) {
            svg.textContent = '';
            const defs = svgEl('defs');

            const gradH = svgEl('linearGradient', { id: `${prefix}-aw-horiz`, x1: '0%', y1: '0%', x2: '100%', y2: '0%' });
            const gradStops = [];
            for (let i = 0; i < 5; i++) {
              const st = svgEl('stop', { offset: `${i * 25}%`, 'stop-color': '#ffffff' });
              gradH.appendChild(st);
              gradStops.push(st);
            }
            defs.appendChild(gradH);

            const gradBloom = svgEl('linearGradient', { id: `${prefix}-aw-bloom`, x1: '0%', y1: '0%', x2: '100%', y2: '0%' });
            const bloomStops = [
              svgEl('stop', { offset: '0%', 'stop-color': 'rgba(56,189,248,0.85)' }),
              svgEl('stop', { offset: '50%', 'stop-color': 'rgba(129,140,248,0.82)' }),
              svgEl('stop', { offset: '100%', 'stop-color': 'rgba(45,212,191,0.85)' })
            ];
            bloomStops.forEach((s) => gradBloom.appendChild(s));
            defs.appendChild(gradBloom);

            // 5 per-beam vertical objectBoundingBox gradients: radiant tip -> vivid cover aurora -> silky vanish
            const beamGrads = [];
            for (let b = 0; b < 5; b++) {
              const bg = svgEl('linearGradient', { id: `${prefix}-aw-b${b}`, x1: '0%', y1: '0%', x2: '0%', y2: '100%' });
              const s0 = svgEl('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '0.96' });
              const s1 = svgEl('stop', { offset: '26%', 'stop-color': '#38bdf8', 'stop-opacity': '0.72' });
              const s2 = svgEl('stop', { offset: '66%', 'stop-color': '#38bdf8', 'stop-opacity': '0.24' });
              const s3 = svgEl('stop', { offset: '100%', 'stop-color': '#38bdf8', 'stop-opacity': '0' });
              bg.append(s0, s1, s2, s3);
              defs.appendChild(bg);
              beamGrads.push([s0, s1, s2, s3]);
            }

            const ubg = svgEl('linearGradient', { id: `${prefix}-aw-bu`, x1: '0%', y1: '0%', x2: '0%', y2: '100%' });
            const unplayedBeamStops = [
              svgEl('stop', { offset: '0%', 'stop-color': 'rgba(226,240,255,0.54)', 'stop-opacity': '0.75' }),
              svgEl('stop', { offset: '42%', 'stop-color': 'rgba(210,228,248,0.20)', 'stop-opacity': '0.45' }),
              svgEl('stop', { offset: '100%', 'stop-color': 'rgba(210,228,248,0.20)', 'stop-opacity': '0' })
            ];
            unplayedBeamStops.forEach((s) => ubg.appendChild(s));
            defs.appendChild(ubg);

            const anchorG = svgEl('linearGradient', { id: `${prefix}-aw-anchor`, x1: '0%', y1: '100%', x2: '0%', y2: '0%' });
            const anchorStops = [
              svgEl('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '0.92' }),
              svgEl('stop', { offset: '45%', 'stop-color': '#38bdf8', 'stop-opacity': '0.68' }),
              svgEl('stop', { offset: '100%', 'stop-color': '#38bdf8', 'stop-opacity': '0' })
            ];
            anchorStops.forEach((s) => anchorG.appendChild(s));
            defs.appendChild(anchorG);

            // Soft horizontal edge feather so left/right edges dissolve organically into Dock shoulders
            const gradEdgeH = svgEl('linearGradient', { id: `${prefix}-aw-hedge`, x1: '0%', y1: '0%', x2: '100%', y2: '0%' });
            [
              ['0%', '#ffffff', '0.18'],
              ['6%', '#ffffff', '0.92'],
              ['13%', '#ffffff', '1'],
              ['87%', '#ffffff', '1'],
              ['94%', '#ffffff', '0.92'],
              ['100%', '#ffffff', '0.18']
            ].forEach(([o, c, op]) => gradEdgeH.appendChild(svgEl('stop', { offset: o, 'stop-color': c, 'stop-opacity': op })));
            defs.appendChild(gradEdgeH);

            const maskH = svgEl('mask', { id: `${prefix}-aw-hmask`, maskUnits: 'userSpaceOnUse', x: '0', y: '0', width: String(w), height: String(WAVE_H) });
            const maskHRect = svgEl('rect', { x: '0', y: '0', width: String(w), height: String(WAVE_H), fill: `url(#${prefix}-aw-hedge)` });
            maskH.appendChild(maskHRect);
            defs.appendChild(maskH);

            const gradVeil = svgEl('linearGradient', { id: `${prefix}-aw-veil`, x1: '0%', y1: '0%', x2: '0%', y2: '100%' });
            const veilStops = [
              svgEl('stop', { offset: '0%', 'stop-color': 'rgba(56,189,248,0.40)' }),
              svgEl('stop', { offset: '42%', 'stop-color': 'rgba(129,140,248,0.18)' }),
              svgEl('stop', { offset: '78%', 'stop-color': 'rgba(45,212,191,0.05)' }),
              svgEl('stop', { offset: '100%', 'stop-color': 'rgba(45,212,191,0)' })
            ];
            veilStops.forEach((s) => gradVeil.appendChild(s));
            defs.appendChild(gradVeil);

            const glowF = svgEl('filter', { id: `${prefix}-aw-glow`, x: '-12%', y: '-80%', width: '124%', height: '260%' });
            glowF.appendChild(svgEl('feGaussianBlur', { stdDeviation: '3.8' }));
            defs.appendChild(glowF);

            const clipP = svgEl('clipPath', { id: `${prefix}-aw-cp` });
            const clipPRect = svgEl('rect', { x: '0', y: '0', width: '0', height: String(WAVE_H) });
            clipP.appendChild(clipPRect);
            const clipU = svgEl('clipPath', { id: `${prefix}-aw-cu` });
            const clipURect = svgEl('rect', { x: '0', y: '0', width: String(w), height: String(WAVE_H) });
            clipU.appendChild(clipURect);
            defs.appendChild(clipP);
            defs.appendChild(clipU);
            svg.appendChild(defs);

            const stage = svgEl('g', { mask: `url(#${prefix}-aw-hmask)` });

            const veilPlayed = svgEl('path', { fill: `url(#${prefix}-aw-veil)`, opacity: '0.96', 'clip-path': `url(#${prefix}-aw-cp)` });
            const veilUnplayed = svgEl('path', { fill: `url(#${prefix}-aw-veil)`, opacity: '0.24', 'clip-path': `url(#${prefix}-aw-cu)` });
            stage.appendChild(veilPlayed);
            stage.appendChild(veilUnplayed);

            const barGroup = svgEl('g');
            const bars = [];
            const pearls = [];
            for (let i = 0; i < BAR_COUNT; i++) {
              const rect = svgEl('rect', { x: '0', y: String(BASE_Y), width: '2.2', height: '4', rx: '1.1' });
              const dot = svgEl('circle', { cx: '0', cy: String(BASE_Y), r: '1.35', opacity: '0' });
              barGroup.appendChild(rect);
              barGroup.appendChild(dot);
              bars.push(rect);
              pearls.push(dot);
            }
            stage.appendChild(barGroup);

            const anchorBeam = svgEl('rect', {
              x: '0', y: String(BASE_Y), width: '2.2', height: '0', rx: '1.1',
              fill: `url(#${prefix}-aw-anchor)`, opacity: '0.88'
            });
            stage.appendChild(anchorBeam);

            const lineUnplayed = svgEl('path', {
              fill: 'none',
              stroke: 'rgba(226,240,255,0.30)',
              'stroke-width': '1.35',
              'stroke-linecap': 'round',
              'clip-path': `url(#${prefix}-aw-cu)`
            });
            const lineBloom = svgEl('path', {
              fill: 'none',
              stroke: `url(#${prefix}-aw-bloom)`,
              'stroke-width': '5.8',
              'stroke-linecap': 'round',
              opacity: '0.62',
              filter: `url(#${prefix}-aw-glow)`,
              'clip-path': `url(#${prefix}-aw-cp)`
            });
            const linePlayed = svgEl('path', {
              fill: 'none',
              stroke: `url(#${prefix}-aw-horiz)`,
              'stroke-width': '2.0',
              'stroke-linecap': 'round',
              'clip-path': `url(#${prefix}-aw-cp)`
            });
            stage.appendChild(lineUnplayed);
            stage.appendChild(lineBloom);
            stage.appendChild(linePlayed);
            svg.appendChild(stage);

            pool = {
              prefix,
              svg,
              w,
              r: r || 26,
              maskH,
              maskHRect,
              clipPRect,
              clipURect,
              gradStops,
              bloomStops,
              beamGrads,
              unplayedBeamStops,
              veilStops,
              anchorStops,
              veilPlayed,
              veilUnplayed,
              bars,
              pearls,
              anchorBeam,
              lineBloom,
              linePlayed,
              lineUnplayed,
              isLight: false
            };
            pools[prefix] = pool;
            applyPoolPalette(pool);
          }
          if (Math.abs(pool.w - w) > 0.5 || Math.abs(pool.r - (r || 26)) > 0.5) {
            pool.w = w;
            pool.r = r || 26;
            pool.svg.setAttribute('viewBox', `0 0 ${w} ${WAVE_H}`);
            pool.maskH.setAttribute('width', String(w));
            pool.maskHRect.setAttribute('width', String(w));
          } else if (!pool.svg.getAttribute('viewBox')) {
            pool.svg.setAttribute('viewBox', `0 0 ${w} ${WAVE_H}`);
          }
          return pool;
        };

        const getTrackGrooveSpec = () => {
          const curTrack = state.currentTrackId ? state.tracks.find((t) => t.id === state.currentTrackId) : null;
          let bpm = 0;
          if (curTrack && typeof trackEdgeProfileCache !== 'undefined' && trackEdgeProfileCache) {
            const prof = trackEdgeProfileCache.get(curTrack.id) || null;
            if (prof) {
              const b = (prof.tailBeat && prof.tailBeat.bpm) || (prof.headBeat && prof.headBeat.bpm) || 0;
              if (b >= 60 && b <= 185) bpm = b;
            }
          }
          const seedStr = curTrack ? `${curTrack.id || ''}:${curTrack.title || ''}:${Math.round(audio.duration || 0)}` : 'feng';
          let hash = 2166136261;
          for (let i = 0; i < seedStr.length; i++) {
            hash ^= seedStr.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
          }
          const u1 = ((hash >>> 0) % 1000) / 1000;
          const u2 = (((hash >>> 10) ^ (hash >>> 2)) % 1000) / 1000;
          if (!bpm) bpm = 86 + u1 * 48;
          return { bpm, seedPhase: u1 * Math.PI * 2, harmonicSpread: 0.78 + u2 * 0.52 };
        };

        const sampleMusicTargets = (dt, nowPerf, pctFrac) => {
          const playing = Boolean(state.isPlaying);
          const reduced = isReducedMotion();
          const maxH = BASE_Y - 8;
          let usedLiveFft = false;

          // Tier 1: Real Web Audio 128-bin FFT 4-band aurora choreography across full 0%-100% Dock span
          if (playing && !reduced && !hasNativeAudioBridge() && typeof analyserNode !== 'undefined' && analyserNode && typeof analyserData !== 'undefined' && analyserData) {
            try {
              analyserNode.getByteFrequencyData(analyserData);
              let energySum = 0;
              for (let k = 1; k < 44; k++) energySum += analyserData[k] || 0;
              if (energySum > 20) {
                usedLiveFft = true;
                const avgBand = (a, b) => {
                  let s = 0;
                  const hi = Math.min(analyserData.length - 1, b);
                  for (let k = a; k <= hi; k++) s += (analyserData[k] || 0) / 255;
                  return s / Math.max(1, hi - a + 1);
                };
                const subBass = avgBand(1, 3);
                const lowMid = avgBand(4, 10);
                const vocalMid = avgBand(11, 22);
                const airHigh = avgBand(23, 38);
                const bassJump = Math.max(0, subBass - prevFftBass);
                prevFftBass = subBass;
                onsetPulse = Math.min(1, onsetPulse * 0.80 + bassJump * 3.4);
                groovePhase += dt * (2.4 + subBass * 3.2 + vocalMid * 1.4);

                for (let i = 0; i < BAR_COUNT; i++) {
                  const t = i / (BAR_COUNT - 1);
                  const shoulderEnv = 0.22 + 0.78 * Math.pow(Math.sin(t * Math.PI), 0.48);
                  const binIdx = clamp(Math.floor(1 + Math.abs(Math.sin(t * Math.PI * 2.5 + 0.2)) * 31), 1, Math.min(36, analyserData.length - 2));
                  const localBin = ((analyserData[binIdx - 1] || 0) * 0.24 + (analyserData[binIdx] || 0) * 0.52 + (analyserData[binIdx + 1] || 0) * 0.24) / 255;
                  const crest1 = (0.5 + 0.5 * Math.sin(t * Math.PI * 3.4 - groovePhase * 0.58)) * (subBass * 0.46 + lowMid * 0.22);
                  const crest2 = (0.5 + 0.5 * Math.cos(t * Math.PI * 5.8 + groovePhase * 0.86)) * (vocalMid * 0.42 + lowMid * 0.16);
                  const crest3 = (0.5 + 0.5 * Math.sin(t * Math.PI * 9.2 - groovePhase * 1.28)) * (airHigh * 0.30 + vocalMid * 0.12);
                  const dist = Math.abs(t - pctFrac);
                  const ripple = Math.exp(-Math.pow((dist - onsetPulse * 0.26) / 0.11, 2)) * onsetPulse * 0.22;
                  const fingerSwell = Math.exp(-Math.pow(dist / 0.13, 2)) * (0.09 + Math.min(0.11, Math.abs(dragVelocity) * 0.005));
                  const energy = clamp(Math.pow(localBin, 0.85) * 0.42 + crest1 + crest2 + crest3 + ripple, 0, 1);
                  peakEnergies[i] = energy;
                  const norm = clamp((0.24 + energy * 0.74 + fingerSwell) * shoulderEnv, 0.16, 1);
                  targetLevels[i] = norm * maxH;
                }
              }
            } catch {}
          }

          if (!usedLiveFft) {
            prevFftBass = 0;
            const spec = getTrackGrooveSpec();
            const rate = Number.isFinite(audio.playbackRate) && audio.playbackRate > 0 ? audio.playbackRate : 1;
            const songSec = Number.isFinite(audio.currentTime) ? audio.currentTime : activeSec;
            const beatHz = (spec.bpm / 60) * rate;
            if (playing && !reduced) {
              groovePhase += dt * beatHz * Math.PI * 2;
            }
            // Tier 2: Real iOS AVAudioEngine PCM tap (rms + bass + onset detection)
            const hasNativeLive = Boolean(
              playing &&
              !reduced &&
              typeof cfEnergyState !== 'undefined' &&
              cfEnergyState &&
              cfEnergyState.lastNativeTs &&
              (nowPerf - cfEnergyState.lastNativeTs) < 650
            );
            let liveRms = 0;
            let liveBass = 0;
            if (hasNativeLive) {
              liveRms = clamp(cfEnergyState.nativeRms || 0, 0, 1);
              liveBass = clamp(cfEnergyState.nativeBass || 0, 0, 1);
              const delta = Math.max(0, liveBass - prevNativeBass);
              prevNativeBass = liveBass;
              onsetPulse = Math.min(1, onsetPulse * 0.80 + delta * 3.2);
            } else {
              prevNativeBass = 0;
              onsetPulse *= 0.84;
            }

            // Tier 3: Track-clock + BPM-locked multi-crest musical aurora, or serene breathing skyline when paused
            const beatCycle = playing && !reduced ? (0.5 + 0.5 * Math.sin(groovePhase)) : 0;
            const kick = playing && !reduced ? Math.pow(Math.max(0, Math.sin(groovePhase * 0.5)), 3.0) : 0;
            const subHarm = playing && !reduced ? (0.5 + 0.5 * Math.sin(groovePhase * 0.5 + spec.seedPhase)) : 0;
            const scrollSeed = (activeSec || songSec) * 0.12 + spec.seedPhase;

            for (let i = 0; i < BAR_COUNT; i++) {
              const t = i / (BAR_COUNT - 1);
              const shoulderEnv = 0.22 + 0.78 * Math.pow(Math.sin(t * Math.PI), 0.48);
              const dist = Math.abs(t - pctFrac);
              const fingerSwell = Math.exp(-Math.pow(dist / 0.13, 2)) * (0.09 + Math.min(0.11, Math.abs(dragVelocity) * 0.005));

              let musicAmp = 0;
              if (hasNativeLive) {
                const bassWave = (0.5 + 0.5 * Math.sin(t * Math.PI * 3.4 - groovePhase * 0.52 + spec.seedPhase)) * liveBass * 0.54;
                const midWave = (0.5 + 0.5 * Math.cos(t * Math.PI * 6.2 * spec.harmonicSpread + groovePhase * 0.88)) * liveRms * 0.44;
                const ripple = Math.exp(-Math.pow((dist - onsetPulse * 0.24) / 0.12, 2)) * onsetPulse * 0.26;
                musicAmp = 0.16 + bassWave + midWave + ripple;
              } else if (playing && !reduced) {
                const bassSwell = (0.45 + 0.55 * Math.sin(t * Math.PI * 3.2 - groovePhase * 0.46 + scrollSeed)) * (0.18 + kick * 0.34);
                const midDance = (0.5 + 0.5 * Math.cos(t * Math.PI * 5.8 * spec.harmonicSpread + groovePhase * 0.74 + scrollSeed * 0.7)) * (0.14 + beatCycle * 0.22);
                const shimmer = (0.5 + 0.5 * Math.sin(t * Math.PI * 9.6 - groovePhase * 1.18)) * (0.07 + subHarm * 0.12);
                musicAmp = 0.18 + bassSwell + midDance + shimmer;
              } else {
                musicAmp = 0.30 + 0.14 * Math.sin(t * Math.PI * 3.2 + scrollSeed) + 0.09 * Math.cos(t * Math.PI * 5.6 - scrollSeed * 0.5);
              }

              peakEnergies[i] = clamp(musicAmp, 0, 1);
              const norm = clamp((musicAmp + fingerSwell) * shoulderEnv, 0.12, 1);
              targetLevels[i] = norm * maxH;
            }
          }

          for (let i = 0; i < BAR_COUNT; i++) {
            const prev = targetLevels[Math.max(0, i - 1)];
            const mid = targetLevels[i];
            const next = targetLevels[Math.min(BAR_COUNT - 1, i + 1)];
            const smoothedTarget = prev * 0.24 + mid * 0.52 + next * 0.24;
            const cur = curLevels[i] || smoothedTarget;
            const alpha = reduced ? 0.55 : (smoothedTarget > cur ? 0.38 : 0.16);
            curLevels[i] = cur + (smoothedTarget - cur) * alpha;
          }
        };

        const buildSmoothPath = (pts) => {
          if (pts.length < 2) return '';
          let d = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
          for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[Math.max(0, i - 1)];
            const p1 = pts[i];
            const p2 = pts[i + 1];
            const p3 = pts[Math.min(pts.length - 1, i + 2)];
            const cp1x = p1.x + (p2.x - p0.x) / 6;
            const cp1y = p1.y + (p2.y - p0.y) / 6;
            const cp2x = p2.x - (p3.x - p1.x) / 6;
            const cp2y = p2.y - (p3.y - p1.y) / 6;
            d += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
          }
          return d;
        };

        const paintWaveFrame = (pool, pctFrac) => {
          if (!pool || pool.w < 60) return;
          const W = pool.w;
          const r = pool.r || 26;
          // Strictly edge-to-edge matching Dock left & right boundaries
          const xStart = 1.5;
          const xEnd = W - 1.5;
          const spanW = xEnd - xStart;
          const splitX = clamp(activeStarX > 0 ? activeStarX : (xStart + pctFrac * spanW), 0, W);

          pool.clipPRect.setAttribute('width', splitX.toFixed(1));
          pool.clipURect.setAttribute('x', splitX.toFixed(1));
          pool.clipURect.setAttribute('width', Math.max(0, W - splitX).toFixed(1));

          const baseBw = W > 440 ? 2.4 : 2.1;
          const curvePts = [];
          const unplayedUrl = `url(#${pool.prefix}-aw-bu)`;
          let splitCrestY = BASE_Y - 24;
          let nearestSplitDist = Infinity;

          for (let i = 0; i < BAR_COUNT; i++) {
            const t = i / (BAR_COUNT - 1);
            const x = xStart + t * spanW;
            const h = curLevels[i] || 14;
            const topY = BASE_Y - h;
            const rimY = BASE_Y + dockTopYAt(x, W, r);
            const cornerInset = (x < r || x > W - r) ? 1.5 : 6;
            const botY = Math.min(WAVE_H - 2, rimY + cornerInset);
            const rect = pool.bars[i];
            const dot = pool.pearls[i];
            const played = x <= splitX + 0.5;
            const energy = peakEnergies[i] || 0.3;
            const dist = Math.abs(t - pctFrac);

            if (Math.abs(x - splitX) < nearestSplitDist) {
              nearestSplitDist = Math.abs(x - splitX);
              splitCrestY = topY;
            }

            const bw = played ? (baseBw + energy * 0.55) : (baseBw * 0.85);
            const halfBw = bw / 2;
            const gradBucket = Math.min(4, Math.floor(t * 4.999));

            rect.setAttribute('x', (x - halfBw).toFixed(1));
            rect.setAttribute('y', topY.toFixed(1));
            rect.setAttribute('width', bw.toFixed(1));
            rect.setAttribute('height', Math.max(6, botY - topY).toFixed(1));
            rect.setAttribute('rx', halfBw.toFixed(1));
            rect.setAttribute('fill', played ? `url(#${pool.prefix}-aw-b${gradBucket})` : unplayedUrl);
            rect.setAttribute('opacity', played
              ? (0.68 + energy * 0.24 + 0.10 * Math.exp(-Math.pow(dist / 0.18, 2))).toFixed(2)
              : (pool.isLight ? '0.42' : '0.36'));

            if (played && i > 0 && i < BAR_COUNT - 1) {
              dot.setAttribute('cx', x.toFixed(1));
              dot.setAttribute('cy', (topY + 0.8).toFixed(1));
              dot.setAttribute('r', (1.05 + energy * 0.85).toFixed(2));
              dot.setAttribute('fill', pool.isLight ? '#ffffff' : 'rgba(255,255,255,0.92)');
              dot.setAttribute('opacity', (0.36 + energy * 0.54).toFixed(2));
            } else {
              dot.setAttribute('opacity', '0');
            }

            if (i === 0 || i === BAR_COUNT - 1 || i % 2 === 0) {
              curvePts.push({ x, y: topY });
            }
          }

          const anchorRimY = BASE_Y + dockTopYAt(splitX, W, r);
          const anchorH = Math.max(6, anchorRimY - splitCrestY);
          pool.anchorBeam.setAttribute('x', (splitX - 1.1).toFixed(1));
          pool.anchorBeam.setAttribute('y', splitCrestY.toFixed(1));
          pool.anchorBeam.setAttribute('height', anchorH.toFixed(1));

          const curveD = buildSmoothPath(curvePts);
          const areaD = `${curveD} L ${xEnd.toFixed(1)},${(BASE_Y + r).toFixed(1)} L ${xStart.toFixed(1)},${(BASE_Y + r).toFixed(1)} Z`;
          pool.veilPlayed.setAttribute('d', areaD);
          pool.veilUnplayed.setAttribute('d', areaD);
          pool.lineBloom.setAttribute('d', curveD);
          pool.linePlayed.setAttribute('d', curveD);
          pool.lineUnplayed.setAttribute('d', curveD);
        };

        const syncStarVisual = (prefix, pct, sec, tiltDeg, scrubbing) => {
          const fill = $(`${prefix}-progress-fill`);
          if (!fill) return;
          const barW = parseFloat(fill.dataset.barW || '0') || 320;
          const star = $(`${prefix}-progress-star`);
          const minEl = $(`${prefix}-progress-min`);
          const secEl = $(`${prefix}-progress-sec`);
          paintDockRim(prefix, pct);
          const tip = $(`${prefix}-progress-tip`);
          let ptX = (pct / 100) * barW;
          let ptY = 1;
          if (tip && tip.dataset.ptX !== undefined) {
            ptX = parseFloat(tip.dataset.ptX) || ptX;
            ptY = parseFloat(tip.dataset.ptY) || ptY;
          }
          activeStarX = ptX;
          if (star) {
            star.style.transform = scrubbing ? `scale(1.46) rotate(${tiltDeg.toFixed(1)}deg)` : '';
          }
          if (minEl && secEl) {
            if (scrubbing) {
              const totalSec = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
              const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
              const ss = String(totalSec % 60).padStart(2, '0');
              const anchorX = clamp(ptX, 32, Math.max(32, barW - 32));
              const gap = 17.5;
              const ty = Math.min(ptY - 10, -8);
              minEl.setAttribute('x', (anchorX - gap).toFixed(1));
              minEl.setAttribute('y', ty.toFixed(1));
              if (minEl.textContent !== mm) minEl.textContent = mm;
              secEl.setAttribute('x', (anchorX + gap).toFixed(1));
              secEl.setAttribute('y', ty.toFixed(1));
              if (secEl.textContent !== ss) secEl.textContent = ss;
            }
          }
        };

        const tickLoop = (ts) => {
          rafId = 0;
          if (!activePrefix || document.hidden) return;
          const nowPerf = ts || performance.now();
          const dt = lastFrameTs ? Math.min(0.05, Math.max(0.008, (nowPerf - lastFrameTs) / 1000)) : 0.016;
          lastFrameTs = nowPerf;

          dragVelocity *= 0.80;
          targetTilt = clamp(dragVelocity * 0.45, -12, 12);
          activeTilt += (targetTilt - activeTilt) * 0.28;

          const star = $(`${activePrefix}-progress-star`);
          if (star) star.style.transform = `scale(1.46) rotate(${activeTilt.toFixed(1)}deg)`;

          const pool = pools[activePrefix];
          if (pool) {
            sampleMusicTargets(dt, nowPerf, activePct / 100);
            paintWaveFrame(pool, activePct / 100);
          }
          rafId = requestAnimationFrame(tickLoop);
        };

        const updateFromClientX = (prefix, bar, clientX) => {
          const rect = bar.getBoundingClientRect();
          if (!rect || rect.width < 40) return;
          const frac = clamp((clientX - rect.left) / rect.width, 0, 1);
          const pct = frac * 100;
          const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
          const targetSec = dur * frac;

          const now = performance.now();
          if (lastMoveTs > 0) {
            const dtMs = Math.max(8, now - lastMoveTs);
            dragVelocity = ((clientX - lastMoveX) / dtMs) * 16;
          }
          lastMoveX = clientX;
          lastMoveTs = now;

          const edge = pct <= 0.6 ? -1 : (pct >= 99.4 ? 1 : 0);
          if (edge !== 0 && edge !== lastEdgeHit) {
            lastEdgeHit = edge;
            triggerHaptic('selection');
          } else if (edge === 0) {
            lastEdgeHit = 0;
          }

          activePct = pct;
          activeSec = targetSec;
          activeTilt = clamp(activeTilt * 0.6 + clamp(dragVelocity * 0.45, -12, 12) * 0.4, -12, 12);

          // Visual-only scrub preview during drag: NEVER slam audio.currentTime mid-drag (eliminates seek crackle/static!)
          syncStarVisual(prefix, pct, targetSec, activeTilt, true);

          const formatted = formatTime(targetSec);
          const npCur = $('np-time-current');
          if (npCur) npCur.textContent = formatted;
          const stCur = $('stage-time-current');
          if (stCur) stCur.textContent = formatted;
          const npSl = $('np-progress-slider');
          if (npSl) npSl.value = Math.round(pct * 10);
          const stSl = $('stage-progress-slider');
          if (stSl) stSl.value = Math.round(pct * 10);
          if (prefix === 'cf-dock' && typeof updateCoverFlowAudioArcUI === 'function') {
            updateCoverFlowAudioArcUI(pct);
          }
        };

        const endScrub = (commitFinal) => {
          if (!activePrefix) return;
          const prefix = activePrefix;
          const cfg = configs[prefix];
          const bar = cfg ? $(cfg.barId) : null;
          const finalSec = activeSec;
          const finalPct = activePct;

          if (commitFinal && Number.isFinite(audio.duration) && audio.duration > 0) {
            performClicklessSeek(finalSec);
            triggerHaptic('selection');
          }

          activePrefix = null;
          activePointerId = null;
          dragVelocity = 0;
          activeTilt = 0;
          targetTilt = 0;
          lastMoveTs = 0;
          lastEdgeHit = 0;
          state.isSeeking = false;
          window.__fengDockStarScrubbing = false;
          suppressClickUntil = performance.now() + 320;
          if (typeof syncNativeEnergyMonitor === 'function') syncNativeEnergyMonitor();

          if (bar) bar.classList.remove('is-star-scrubbing');
          syncStarVisual(prefix, finalPct, finalSec, 0, false);

          if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
          }
          clearTimeout(retractTimer);
          retractTimer = setTimeout(() => {
            curLevels.fill(0);
          }, 220);
        };

        const bindDock = (prefix) => {
          const cfg = configs[prefix];
          if (!cfg) return;
          const bar = $(cfg.barId);
          const hit = $(`${prefix}-star-scrub-hit`);
          if (!bar || !hit || hit.dataset.starScrubBound === '1') return;
          hit.dataset.starScrubBound = '1';

          hit.addEventListener('pointerdown', (e) => {
            if (e.button !== undefined && e.button !== 0) return;
            if (!state.currentTrackId || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
            e.stopPropagation();
            if (e.cancelable) e.preventDefault();
            clearTimeout(retractTimer);

            const w = bar.offsetWidth || bar.clientWidth;
            const h = bar.offsetHeight || bar.clientHeight;
            const r = Math.min(26, h / 2);
            const pool = ensurePool(prefix, w, r);
            if (pool) applyPoolPalette(pool);

            activePrefix = prefix;
            activePointerId = e.pointerId;
            state.isSeeking = true;
            window.__fengDockStarScrubbing = true;
            suppressClickUntil = performance.now() + 500;
            lastMoveX = e.clientX;
            lastMoveTs = performance.now();
            lastFrameTs = 0;
            dragVelocity = 0;
            activeTilt = 0;
            curLevels.fill(14);

            bar.classList.add('is-star-scrubbing');
            triggerHaptic('light');
            if (typeof syncNativeEnergyMonitor === 'function') syncNativeEnergyMonitor();
            try { hit.setPointerCapture(e.pointerId); } catch {}

            updateFromClientX(prefix, bar, e.clientX);
            if (pool) {
              sampleMusicTargets(0.016, performance.now(), activePct / 100);
              paintWaveFrame(pool, activePct / 100);
            }
            if (!rafId) rafId = requestAnimationFrame(tickLoop);
          });

          hit.addEventListener('pointermove', (e) => {
            if (activePrefix !== prefix) return;
            if (activePointerId !== null && e.pointerId !== activePointerId) return;
            e.stopPropagation();
            if (e.cancelable) e.preventDefault();
            updateFromClientX(prefix, bar, e.clientX);
          });

          const onPointerEnd = (e) => {
            if (activePrefix !== prefix) return;
            if (activePointerId !== null && e.pointerId !== activePointerId) return;
            e.stopPropagation();
            try { hit.releasePointerCapture(e.pointerId); } catch {}
            endScrub(e.type === 'pointerup');
          };
          hit.addEventListener('pointerup', onPointerEnd);
          hit.addEventListener('pointercancel', onPointerEnd);
          hit.addEventListener('lostpointercapture', () => {
            if (activePrefix === prefix) endScrub(true);
          });
          hit.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
          });
          hit.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            if (!state.currentTrackId || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
            e.preventDefault();
            const delta = e.key === 'ArrowRight' ? 5 : -5;
            const nextSec = clamp((audio.currentTime || 0) + delta, 0, Math.max(0, audio.duration - 0.1));
            paintDockRim(prefix, (nextSec / audio.duration) * 100);
            clearTimeout(keySeekTimer);
            keySeekTimer = setTimeout(() => performClicklessSeek(nextSec), 50);
          });
        };

        return {
          isScrubbing: (prefix) => (prefix ? activePrefix === prefix : Boolean(activePrefix)),
          shouldSuppressClick: () => performance.now() < suppressClickUntil,
          resize: (prefix, w, h, r) => {
            const pool = ensurePool(prefix, w, r);
            if (pool && activePrefix === prefix) paintWaveFrame(pool, activePct / 100);
          },
          refreshPalette: () => {
            Object.keys(pools).forEach((k) => applyPoolPalette(pools[k]));
          },
          bindAll: () => {
            bindDock('mini');
            bindDock('cf-dock');
            if (!window.__fengDockStarGlobalBound) {
              window.__fengDockStarGlobalBound = true;
              document.addEventListener('visibilitychange', () => {
                if (document.hidden && activePrefix) endScrub(false);
              });
              window.addEventListener('blur', () => {
                if (activePrefix) endScrub(false);
              });
            }
          },
          endScrub
        };
      })();

      function paintDockRim(prefix, pct) {
        const fill = $(`${prefix}-progress-fill`);
        const glow = $(`${prefix}-progress-glow`);
        const tip = $(`${prefix}-progress-tip`);
        const hit = $(`${prefix}-star-scrub-hit`);
        if (!fill) return;
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        fill.dataset.pct = String(clamped);
        const len = parseFloat(fill.dataset.totalLen || '0');
        if (len <= 0) return;
        const drawn = len * (clamped / 100);
        const offset = len - drawn;
        const isScrubbing = typeof DockStarScrub !== 'undefined' && DockStarScrub.isScrubbing(prefix);
        const hasLoadedTrack = Boolean(state.currentTrackId && Number.isFinite(audio.duration) && audio.duration > 0);
        const visible = clamped > 0.2 || isScrubbing;
        const starVisible = visible || hasLoadedTrack;
        fill.style.strokeDasharray = `${len}`;
        fill.style.strokeDashoffset = `${offset}`;
        fill.style.opacity = visible ? '1' : '0';
        if (glow) {
          glow.style.strokeDasharray = `${len}`;
          glow.style.strokeDashoffset = `${offset}`;
          glow.style.opacity = visible ? '0.42' : '0';
        }
        if (tip && typeof fill.getPointAtLength === 'function') {
          if (starVisible) {
            const pt = fill.getPointAtLength(Math.min(len, Math.max(0, drawn)));
            const px = pt.x.toFixed(1);
            const py = pt.y.toFixed(1);
            if (tip.tagName && tip.tagName.toLowerCase() === 'circle') {
              tip.setAttribute('cx', px);
              tip.setAttribute('cy', py);
            } else {
              tip.setAttribute('transform', `translate(${px}, ${py})`);
            }
            tip.dataset.ptX = px;
            tip.dataset.ptY = py;
            tip.style.opacity = '1';
            if (hit) {
              hit.style.left = `${px}px`;
              hit.style.top = `${py}px`;
              hit.classList.toggle('is-ready', hasLoadedTrack);
              hit.setAttribute('aria-valuenow', String(Math.round(clamped)));
            }
          } else {
            tip.style.opacity = '0';
            if (hit) hit.classList.remove('is-ready');
          }
        }
      }

      function bindEvents() {
        if (typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.bindRail === 'function') {
          InteractiveRefractiveGlassLens.bindRail({
            rail: $('lib-filter-tabs'),
            selector: '.lib-tab-btn',
            mode: 'compact',
            activeAttr: 'libTab'
          });
          InteractiveRefractiveGlassLens.bindRail({
            rail: $('stats-filter-tabs'),
            selector: '.stats-tab-btn',
            mode: 'compact',
            activeAttr: 'statsTab'
          });
          InteractiveRefractiveGlassLens.bindRail({
            rail: $('diy-theme-tabs'),
            selector: '.diy-theme-tab-btn',
            mode: 'compact',
            activeAttr: 'themeMode'
          });
          InteractiveRefractiveGlassLens.bindRail({
            rail: $('diy-orient-tabs'),
            selector: '.diy-orient-btn',
            mode: 'compact',
            activeAttr: 'orientMode'
          });
          InteractiveRefractiveGlassLens.bindRail({
            rail: $('diy-accent-tabs'),
            selector: '.diy-accent-mode-btn',
            mode: 'compact',
            activeAttr: 'accentMode'
          });
        } else {
          bindGlassSelector('.lib-tab-btn');
          bindGlassSelector('.stats-tab-btn');
          bindGlassSelector('.diy-theme-tab-btn');
          bindGlassSelector('.diy-orient-btn');
          bindGlassSelector('.diy-accent-mode-btn');
        }
        // Native iOS owns portrait visibility. Keep the hidden web rail ready for rotation.
        if (typeof InteractiveRefractiveGlassLens === 'undefined' ||
            !InteractiveRefractiveGlassLens.bindDock('.dock-nav-btn')) {
          bindGlassSelector('.dock-nav-btn');
        }
        bindSheetGrips();
        // One delegated listener also covers dynamically rendered buttons. Glass gestures
        // commit via an untrusted click and supply their own feedback at selection time.
        document.addEventListener('click', ev => {
          if (!ev.isTrusted) return;
          if (performance.now() < suppressClickHapticUntil) return;
          const button = ev.target.closest?.('button, [role="button"], .queue-row, .song-row');
          if (!button || button.matches(':disabled, [aria-disabled="true"], .sheet-grip, #btn-diy-haptics')) return;
          if (ev.detail && button.closest('.glass-selector')) return;
          triggerHaptic();
        }, true);
        // Delegated tactile tick & center-detent haptics for all range sliders (speed, lyric offset, DIY, USB, EQ)
        const sliderHapticState = new WeakMap();
        document.addEventListener('input', ev => {
          const inp = ev.target;
          if (!inp || inp.tagName !== 'INPUT' || inp.type !== 'range') return;
          if (inp.id === 'np-progress-slider' || inp.id === 'stage-progress-slider') return;
          const val = Number(inp.value);
          if (!Number.isFinite(val)) return;
          const min = Number.isFinite(Number(inp.min)) ? Number(inp.min) : 0;
          const max = Number.isFinite(Number(inp.max)) ? Number(inp.max) : 100;
          const span = Math.max(1e-6, max - min);
          const normBucket = Math.round(((val - min) / span) * 24);
          const prev = sliderHapticState.get(inp);
          const isDetent =
            (inp.id === 'playback-rate-slider' && Math.abs(val - 1) < 0.005) ||
            (inp.id === 'lyric-offset-slider' && Math.abs(val) < 0.05) ||
            (inp.id === 'rng-usb-balance' && Math.abs(val) < 0.05) ||
            (min < 0 && max > 0 && Math.abs(val) < 0.05);
          if (isDetent && prev?.val !== val) {
            triggerHaptic('medium');
          } else if (prev && prev.bucket !== normBucket) {
            triggerHaptic('selection');
          }
          sliderHapticState.set(inp, { val, bucket: normBucket });
        }, true);
        enforceNativeBridgeVisibility();
        document.querySelectorAll('.dock-nav-btn').forEach((btn) => {
          on(btn, 'click', () => {
            const isLandscapeSideDock = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
            if (state.dockCollapsed && !isLandscapeSideDock) {
              state.dockCollapsed = false;
              syncNativeDockState();
              return;
            }
            if (state.dockCollapsed && isLandscapeSideDock) {
              state.dockCollapsed = false;
              syncNativeDockState();
            }
            switchView(btn.dataset.nav);
          });
        });
        ['library-list-container', 'albums-grid', 'artists-grid', 'playlists-grid', 'stats-scroll-container', 'diy-scroll-container'].forEach((scrollId) => {
          const el = $(scrollId);
          if (!el) return;
          let lastScrollTop = 0;
          let touchStartY = 0;
          const isMainTabView = () => ['library', 'playlists', 'stats', 'diy'].includes(state.activeView);

          on(el, 'touchstart', (e) => {
            if (e.touches && e.touches[0]) {
              touchStartY = e.touches[0].clientY;
            }
          }, { passive: true });

          on(el, 'touchmove', (e) => {
            if (!isMainTabView() || !e.touches || !e.touches[0]) return;
            const dy = e.touches[0].clientY - touchStartY;
            if (dy < -28 && el.scrollTop > 10) {
              if (!state.dockCollapsed) {
                state.dockCollapsed = true;
                syncNativeDockState();
              }
            } else if (dy > 32) {
              if (state.dockCollapsed) {
                state.dockCollapsed = false;
                syncNativeDockState();
              }
            }
          }, { passive: true });

          let scrollRafPending = false;
          on(el, 'scroll', () => {
            if (scrollId !== 'library-list-container' || !libVirtualState.bound) markAndroidFastScrolling();
            if (scrollRafPending) return;
            scrollRafPending = true;
            requestAnimationFrame(() => {
              scrollRafPending = false;
              if (!isMainTabView()) return;
              const st = el.scrollTop;
              if (scrollId === 'library-list-container' || scrollId === 'albums-grid' || scrollId === 'artists-grid') {
                const libView = $('view-library');
                if (libView) {
                  const allowCollapse = !state.multiSelectMode && !state.libCustomEditing;
                  if (allowCollapse && st > 44) {
                    libView.classList.add('is-scrolled');
                  } else if (st < 18 || !allowCollapse) libView.classList.remove('is-scrolled');
                }
              } else if (scrollId === 'playlists-grid') {
                const plView = $('view-playlists');
                if (plView) {
                  if (st > 44) plView.classList.add('is-scrolled');
                  else if (st < 18) plView.classList.remove('is-scrolled');
                }
              } else if (scrollId === 'stats-scroll-container') {
                const statsView = $('view-stats');
                if (statsView) {
                  if (st > 24) statsView.classList.add('is-scrolled');
                  else if (st < 12) statsView.classList.remove('is-scrolled');
                }
              } else if (scrollId === 'diy-scroll-container') {
                const diyView = $('view-diy');
                if (diyView) {
                  if (st > 44) diyView.classList.add('is-scrolled');
                  else if (st < 18) diyView.classList.remove('is-scrolled');
                }
              }
              if (st <= 10) {
                if (state.dockCollapsed) {
                  state.dockCollapsed = false;
                  syncNativeDockState();
                }
              } else if (st - lastScrollTop > 16 && st > 28) {
                if (!state.dockCollapsed) {
                  state.dockCollapsed = true;
                  syncNativeDockState();
                }
              } else if (lastScrollTop - st > 18) {
                if (state.dockCollapsed) {
                  state.dockCollapsed = false;
                  syncNativeDockState();
                }
              }
              lastScrollTop = st;
            });
          }, { passive: true });
        });
          const grpScrollEl = $('group-detail-scroll');
          const grpViewEl = $('view-group-detail');
          if (grpScrollEl && grpViewEl) {
            let grpTicking = false;
            grpScrollEl.addEventListener('scroll', () => {
              if (grpTicking) return;
              grpTicking = true;
              requestAnimationFrame(() => {
                grpTicking = false;
                const st = grpScrollEl.scrollTop;
                if (st > 44) grpViewEl.classList.add('is-scrolled');
                else if (st < 18) grpViewEl.classList.remove('is-scrolled');
              });
            }, { passive: true });
          }
          on('btn-group-back-compact', () => $('btn-group-back')?.click());
          on('btn-group-scroll-top', () => {
            const el = $('group-detail-scroll');
            if (el) el.scrollTo({ top: 0, behavior: 'smooth' });
          });

          const searchScrollEl = $('search-results-container');
          const searchViewEl = $('view-search');
          if (searchScrollEl && searchViewEl) {
            let srchTicking = false;
            searchScrollEl.addEventListener('scroll', () => {
              if (srchTicking) return;
              srchTicking = true;
              requestAnimationFrame(() => {
                srchTicking = false;
                const st = searchScrollEl.scrollTop;
                if (st > 44) searchViewEl.classList.add('is-scrolled');
                else if (st < 18) searchViewEl.classList.remove('is-scrolled');
              });
            }, { passive: true });
          }
          on('btn-search-back-compact', () => $('btn-search-back')?.click());
          on('btn-search-scroll-top', () => {
            const el = $('search-results-container');
            if (el) el.scrollTo({ top: 0, behavior: 'smooth' });
          });
          on('search-input', 'input', () => {
            const lbl = $('search-compact-title');
            const val = ($('search-input')?.value || '').trim();
            if (lbl) lbl.textContent = val ? `搜索 · ${val}` : '搜索';
          });
          on('search-input', 'focus', () => {
            $('view-search')?.classList.remove('is-scrolled');
          });

        // Library Filter Tabs (全部 | 专辑 | 歌手) & Header Multi-Select
        document.querySelectorAll('.lib-tab-btn').forEach((btn) => {
          on(btn, 'click', () => {
            if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
            setLibraryTab(btn.dataset.libTab);
          });
        });
        on('btn-lib-multiselect', () => {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          if (state.multiSelectMode) {
            exitMultiSelectMode(true);
          } else {
            enterMultiSelectMode();
          }
        });
        on('btn-ms-select-all', () => {
          if (state.libTab === 'albums' || state.libTab === 'artists') {
            const items = getActiveGroupList();
            if (state.selectedGroupKeys.size === items.length) {
              state.selectedGroupKeys.clear();
            } else {
              items.forEach((x) => state.selectedGroupKeys.add(x.name));
            }
          } else {
            if (state.selectedTrackIds.size === state.tracks.length) {
              state.selectedTrackIds.clear();
            } else {
              state.tracks.forEach((t) => state.selectedTrackIds.add(t.id));
            }
          }
          state.msDeleteConfirm = false;
          const delBtn = $('btn-ms-delete');
          if (delBtn) delBtn.textContent = '删除';
          syncMultiSelectBar();
          renderActiveLibraryTab();
        });
        on('btn-ms-add-playlist', () => {
          const ids = state.libTab === 'songs' ? [...state.selectedTrackIds] : getTrackIdsFromSelectedGroups();
          if (!ids.length) return showToast(state.libTab === 'songs' ? '请先勾选歌曲' : '请先勾选专辑或歌手');
          openPickPlaylistSheet(ids);
        });
        on('btn-ms-delete', async () => {
          if (state.msDeleting) return;
          const ids = state.libTab === 'songs' ? [...state.selectedTrackIds] : getTrackIdsFromSelectedGroups();
          if (!ids.length) return showToast(state.libTab === 'songs' ? '请先勾选要删除的歌曲' : '请先勾选要删除的专辑或歌手');
          if (!state.msDeleteConfirm) {
            state.msDeleteConfirm = true;
            $('btn-ms-delete').textContent = `确认删(${ids.length}首)`;
            showToast(`再次点击「确认删(${ids.length}首)」将永久移除所选歌曲`);
            return;
          }
          state.msDeleting = true;
          try {
            const deletedCount = await handleBatchDeleteTracks(ids, true);
            if (!deletedCount) return;
            exitMultiSelectMode(true);
            renderQueue();
            showToast(`已从曲库删除 ${deletedCount} 首歌曲`);
          } finally {
            state.msDeleting = false;
          }
        });
        on('btn-ms-cancel', () => exitMultiSelectMode(true));
        // iPhone Add Music Sheet Actions
        on('btn-ios-add-files', () => {
          closeAllBottomSheets();
          triggerMusicImport();
        });
        on('btn-ios-scan-docs', async () => {
          closeAllBottomSheets();
          if (isCapacitorNative()) {
            await scanNativeDocumentsFolder(true);
          } else {
            showToast('请将音乐放入「我的 iPhone → FENG MUSIC」并在 iOS App 内扫描');
          }
        });

        // Android Add Music Sheet Actions
        on('btn-android-bind-folder', () => {
          if (hasAndroidFolderBridge() || typeof window.showDirectoryPicker === 'function') {
            triggerFolderImportAction();
          } else {
            closeAllBottomSheets();
            showToast('请在安卓客户端中使用「关联文件夹」');
          }
        });

        // DIY Tools Entry
        on('btn-diy-backup', () => { if (typeof BackupSpace !== 'undefined') BackupSpace.open(); else switchView('backup'); });
        on('btn-diy-library-health', openLibraryHealthSheet);
        on('np-lyric-note-bubble', () => {
          const idx = parseInt($('np-lyric-note-bubble')?.dataset.lyricIdx || '-1', 10);
          openLyricNoteSheet(idx);
        });
        document.querySelectorAll('.lyric-note-mood-btn').forEach((btn) => {
          on(btn, 'click', () => {
            const m = btn.dataset.noteMood || '';
            lyricNoteEditorState.mood = lyricNoteEditorState.mood === m ? '' : m;
            syncLyricNoteMoodButtons();
          });
        });
        on('btn-lyric-note-save', async () => {
          const tid = lyricNoteEditorState.trackId || state.currentTrackId;
          const text = String($('lyric-note-input')?.value || '').trim();
          if (!tid) return;
          if (!text) {
            showToast('请输入批注内容，或点击删除');
            return;
          }
          if (!state.lyricNotes || typeof state.lyricNotes !== 'object') state.lyricNotes = {};
          if (!state.lyricNotes[tid]) state.lyricNotes[tid] = {};
          state.lyricNotes[tid][lyricNoteEditorState.lineKey] = {
            text,
            mood: lyricNoteEditorState.mood || '',
            time: lyricNoteEditorState.time,
            lyricText: lyricNoteEditorState.lyricText,
            updatedAt: Date.now()
          };
          await saveAppState();
          renderLyricsList();
          closeAllBottomSheets();
          showToast('歌词批注已保存');
        });
        on('btn-lyric-note-delete', async () => {
          const tid = lyricNoteEditorState.trackId || state.currentTrackId;
          if (tid && state.lyricNotes?.[tid]) {
            delete state.lyricNotes[tid][lyricNoteEditorState.lineKey];
            if (!Object.keys(state.lyricNotes[tid]).length) delete state.lyricNotes[tid];
          }
          await saveAppState();
          renderLyricsList();
          closeAllBottomSheets();
          showToast('已删除该条歌词批注');
        });
        const noteTrackList = $('lyric-note-track-list');
        if (noteTrackList) {
          on(noteTrackList, 'click', (e) => {
            const card = e.target.closest('[data-note-jump-time]');
            if (!card) return;
            const t = parseFloat(card.dataset.noteJumpTime);
            if (Number.isFinite(t)) {
              const offset = state.lyricOffsets[state.currentTrackId] || 0;
              audio.currentTime = Math.max(0, t - offset);
              syncActiveLyric(true);
              closeAllBottomSheets();
            }
          });
        }
        on('btn-health-rescan', () => {
          renderLibraryHealthSheet();
          showToast('曲库健康体检已刷新');
        });
        on('btn-health-collapse-toggle', async () => {
          state.diy.collapseDuplicates = !state.diy.collapseDuplicates;
          await saveAppState();
          renderLibraryHealthSheet();
          if (state.activeView === 'library') {
            if (state.libViewMode === 'coverflow' && typeof renderCoverFlow === 'function') renderCoverFlow();
            else if (state.libViewMode === 'canvas' && typeof renderCanvas === 'function') renderCanvas();
            else renderLibrary();
          }
          showToast(state.diy.collapseDuplicates ? '已开启同名多版本智能折叠（优先最高音质）' : '已关闭同名多版本折叠');
        });
        on('btn-health-stop', () => {
          if (libraryHealthState.running) {
            libraryHealthState.cancelToken++;
            libraryHealthState.running = false;
            showToast('已停止后台体检任务');
          }
        });
        const healthDupesList = $('health-dupes-list');
        if (healthDupesList) {
          on(healthDupesList, 'click', (e) => {
            const btn = e.target.closest('[data-health-play-id]');
            if (!btn) return;
            const tid = btn.dataset.healthPlayId;
            if (tid) {
              closeAllBottomSheets();
              loadTrack(tid, true);
            }
          });
        }
        on('btn-diy-add-ios', () => openAddMusicSheet('ios'));
        on('btn-diy-add-android', () => openAddMusicSheet('android'));

        on('relink-file-input', 'change', async (e) => {
          await relinkLocalFiles(e.target.files);
          e.target.value = '';
        });
        on('relink-file-input', 'cancel', cancelRelinkIntent);

        // File Import Input
        on('file-import-input', 'change', async (e) => {
          await handleFileImport(e.target.files);
          e.target.value = '';
        });

        // Library Header & Unified Action Bar
        const handleLibrarySearchEntry = () => {
          if (hasOnlineSources() && typeof OnlineBridge.handleLibrarySearchEntry === 'function' && OnlineBridge.handleLibrarySearchEntry()) {
            return;
          }
          openScopedSearch(null);
        };
        on('btn-open-search', handleLibrarySearchEntry);
        on('btn-open-search-compact', handleLibrarySearchEntry);
        on('btn-lib-logo-cycle', () => {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          cycleLibraryLogoStyle();
        });
        on('btn-pl-search-compact', () => openScopedSearch(null));
        on('btn-pl-detail-search-compact', () => openScopedSearch(state.activePlaylistId));
        on('btn-pl-detail-search', () => openScopedSearch(state.activePlaylistId));
        on('btn-pl-daily-fortune', () => openDailyFortuneModal(false, state.activePlaylistId));
        // Tab changes, editing and programmatic scrolling all update this class.
        const libraryHeader = $('view-library');
        const syncLibraryFan = () => {
          const compact = libraryHeader.classList.contains('is-scrolled');
          const slot = $(compact ? 'lib-fan-compact-slot' : 'lib-fan-expanded-slot');
          const fan = $('lib-tl-fan');
          if (fan.parentElement !== slot) {
            closeLibraryTopLeftFan();
            slot.appendChild(fan);
          }
        };
        new MutationObserver(syncLibraryFan).observe(libraryHeader, { attributes: true, attributeFilter: ['class'] });
        syncLibraryFan();
        on('btn-lib-scroll-top', () => {
          closeLibraryTopLeftFan();
          const targetId = state.libTab === 'albums' ? 'albums-grid' : state.libTab === 'artists' ? 'artists-grid' : 'library-list-container';
          const box = $(targetId);
          if (box) box.scrollTo({ top: 0, behavior: 'smooth' });
        });
        on('btn-pl-scroll-top', () => {
          const box = $('playlists-grid');
          if (box) box.scrollTo({ top: 0, behavior: 'smooth' });
        });
        on('btn-stats-scroll-top', () => {
          const sc = $('stats-scroll-container');
          if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' });
        });
        on('btn-diy-scroll-top', () => {
          const sc = $('diy-scroll-container');
          if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' });
        });
        on('btn-playlist-back-compact', () => {
          switchView('playlists');
        });
        function markAndroidFastScrolling() {
          if (document.documentElement.classList.contains('is-native-android') ||
              document.body.classList.contains('is-native-android')) markListScrolling();
        }

        const plDetailListEl = $('playlist-detail-tracks');
        if (plDetailListEl) {
          let plScrollRaf = false;
          on(plDetailListEl, 'scroll', () => {
            markAndroidFastScrolling();
            if (plScrollRaf) return;
            plScrollRaf = true;
            requestAnimationFrame(() => {
              plScrollRaf = false;
              const plDetailView = $('view-playlist-detail');
              if (!plDetailView) return;
              const allowCollapse = !state.plMultiSelectMode && !state.plCustomEditing;
              if (allowCollapse && plDetailListEl.scrollTop > 44) plDetailView.classList.add('is-scrolled');
              else if (plDetailListEl.scrollTop < 18 || !allowCollapse) plDetailView.classList.remove('is-scrolled');
            });
          }, { passive: true });
        }
        const groupDetailScrollEl = $('group-detail-scroll');
        if (groupDetailScrollEl) {
          on(groupDetailScrollEl, 'scroll', () => {
            markAndroidFastScrolling();
          }, { passive: true });
        }
        on('btn-lib-tl-menu', (e) => {
          e.stopPropagation();
          const fan = $('lib-tl-fan');
          const trig = $('btn-lib-tl-menu');
          if (!fan) return;
          const willOpen = !fan.classList.contains('is-open');
          if (typeof closeCoverFlowRadialFans === 'function') closeCoverFlowRadialFans();
          fan.classList.toggle('is-open', willOpen);
          libraryHeader.classList.toggle('lib-fan-open', willOpen);
          if (trig) trig.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        });
        on('btn-lib-locate', (e) => {
          e.stopPropagation();
          if (typeof locatePlayingInLibrary === 'function') locatePlayingInLibrary();
        });
        let _libFanDeferredControl = null;
        document.addEventListener('pointerdown', (e) => {
          const fan = $('lib-tl-fan');
          if (!fan || !fan.classList.contains('is-open')) {
            _libFanDeferredControl = null;
            return;
          }
          // These controls close the fan on click. Keep them still between press and release.
          const deferred = e.target && typeof e.target.closest === 'function'
            ? e.target.closest('#btn-lib-logo-cycle, .lib-tab-btn')
            : null;
          if (deferred) {
            _libFanDeferredControl = deferred;
            return;
          }
          _libFanDeferredControl = null;
          if (!fan.contains(e.target)) {
            if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          }
        }, true);
        const closeDeferredFanIfCancelled = (e) => {
          if (!_libFanDeferredControl) return;
          const ctl = _libFanDeferredControl;
          _libFanDeferredControl = null;
          if (e.type === 'pointercancel' || (e.target && !ctl.contains(e.target))) {
            if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          }
        };
        document.addEventListener('pointerup', closeDeferredFanIfCancelled, true);
        document.addEventListener('pointercancel', closeDeferredFanIfCancelled, true);
        on('btn-daily-fortune', () => {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          openDailyFortuneModal(false, null);
        });
        on('btn-lib-sort', () => {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          openSortSheet('library');
        });
        on('btn-pl-sort', () => openSortSheet('playlist'));
        on('btn-lib-order-done', () => {
          state.libCustomEditing = false;
          syncMultiSelectBar();
          renderActiveLibraryTab();
          showToast('已锁定自定义排列顺序');
        });
        on('btn-pl-order-done', () => {
          state.plCustomEditing = false;
          if (state.activePlaylistId) openPlaylistDetail(state.activePlaylistId);
          showToast('已锁定自定义歌单顺序');
        });
        document.querySelectorAll('.sort-opt-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const mode = btn.dataset.sortOpt || 'default';
            const modeNames = { default: '默认添加', title: '歌曲名称', artist: '歌手名称', album: '专辑名称', custom: '自定义排列' };
            if (state.sortSheetContext === 'playlist') {
              const pl = findPlaylistById(state.activePlaylistId);
              if (pl) {
                pl.sortMode = mode;
                state.plCustomEditing = mode === 'custom';
                await saveAppState();
                closeAllBottomSheets();
                openPlaylistDetail(pl.id);
                showToast(mode === 'custom' ? '已进入歌单自定义排列，点 ↑ ↓ 调整顺序' : `歌单已按「${modeNames[mode]}」排列`);
              }
            } else if (state.sortSheetContext === 'albums' || state.sortSheetContext === 'artists') {
              const optToGroup = { default: 'az', title: 'za', artist: 'count', custom: 'custom' };
              const groupNames = { az: '首字母 A-Z', za: '首字母 Z-A', count: '歌曲数最多', custom: '自定义排列' };
              const gMode = optToGroup[mode] || 'az';
              const isAlb = state.sortSheetContext === 'albums';
              if (isAlb) state.albumSortMode = gMode;
              else state.artistSortMode = gMode;
              state.libCustomEditing = gMode === 'custom';
              if (state.libCustomEditing && (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow')) {
                state.libViewMode = 'list';
                stopCanvasInertia();
                if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
                const canvasEl = $('lib-canvas');
                if (canvasEl) canvasEl.classList.add('hidden');
                const cfEl = $('lib-coverflow');
                if (cfEl) cfEl.classList.add('hidden');
                $('library-list-container').classList.toggle('hidden', state.libTab !== 'songs');
                $('albums-grid').classList.toggle('hidden', state.libTab !== 'albums');
                $('artists-grid').classList.toggle('hidden', state.libTab !== 'artists');
              }
              await saveAppState();
              closeAllBottomSheets();
              renderActiveLibraryTab();
              showToast(
                gMode === 'custom'
                  ? `已进入${isAlb ? '专辑' : '歌手'}自定义排列，点 ↑ ↓ 调整顺序`
                  : `${isAlb ? '专辑' : '歌手'}已按「${groupNames[gMode]}」排列`
              );
            } else {
              if (mode === 'custom' && hasOnlineSources() && state.musicSource === 'aggregate') {
                closeAllBottomSheets();
                showToast('聚合曲库不支持自定义拖拽排序，请切换至分源模式');
                return;
              }
              state.sortMode = mode;
              if (hasOnlineSources()) state.aggVisibleCount = 150;
              if (mode === 'custom') ensureCustomTrackOrder();
              state.libCustomEditing = mode === 'custom';
              if (state.libCustomEditing && (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow')) {
                state.libViewMode = 'list';
                stopCanvasInertia();
                if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
                const canvasEl = $('lib-canvas');
                if (canvasEl) canvasEl.classList.add('hidden');
                const cfEl = $('lib-coverflow');
                if (cfEl) cfEl.classList.add('hidden');
                $('library-list-container').classList.toggle('hidden', state.libTab !== 'songs');
                $('albums-grid').classList.toggle('hidden', state.libTab !== 'albums');
                $('artists-grid').classList.toggle('hidden', state.libTab !== 'artists');
              }
              await saveAppState();
              closeAllBottomSheets();
              renderLibrary();
              showToast(mode === 'custom' ? '已进入曲库自定义排列，点 ↑ ↓ 调整顺序' : `曲库已按「${modeNames[mode]}」排列`);
            }
          });
        });
        document.querySelectorAll('.stats-tab-btn').forEach((btn) => {
          on(btn, 'click', () => setStatsTab(btn.dataset.statsTab, { fromUser: true }));
        });

        // Group Detail (Album / Artist)
        on('btn-group-back', () => {
          switchView(state.groupReturnView || 'library');
        });
        on('btn-group-play-all', async () => {
          if (!state.activeGroup) return;
          const matched = state.tracks
            .map(getTrackDisplay)
            .filter((t) => (state.activeGroup.type === 'album' ? t.album === state.activeGroup.name : t.artist === state.activeGroup.name));
          if (!matched.length) return;
          const firstId = setPlaybackQueue(
            matched.map((t) => t.id),
            { type: state.activeGroup.type === 'album' ? 'album' : 'artist', id: state.activeGroup.name, label: state.activeGroup.name },
            { currentId: matched[0].id }
          );
          await loadTrack(firstId, true);
          saveAppState();
        });

        // Playlists & Playlist Detail
        on('btn-new-playlist', () => openPlaylistNameModal('create', null));
        on('btn-playlist-back', () => {
          switchView('playlists');
        });
        on('btn-playlist-play-all', async () => {
          const pl = findPlaylistById(state.activePlaylistId);
          if (!pl) return;
          const validIds = (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
          if (!validIds.length) return showToast('歌单内暂无可播放歌曲');
          const firstId = setPlaybackQueue(validIds, { type: 'playlist', id: pl.id, label: pl.name || '歌单' }, { playMode: 'loop' });
          await loadTrack(firstId, true);
          saveAppState();
          showToast(`已顺序播放歌单「${pl.name}」`);
        });
        on('btn-playlist-shuffle-all', async () => {
          const pl = findPlaylistById(state.activePlaylistId);
          if (!pl) return;
          const validIds = (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
          if (!validIds.length) return showToast('歌单内暂无可播放歌曲');
          const firstId = setPlaybackQueue(validIds, { type: 'playlist', id: pl.id, label: pl.name || '歌单' }, { startShuffled: true });
          await loadTrack(firstId, true);
          saveAppState();
          showToast(`随心漫步：${getTrackDisplay(state.tracks.find((t) => t.id === firstId))?.title || pl.name}`);
        });
        on('btn-playlist-multiselect', () => {
          if (state.plMultiSelectMode) {
            exitPlaylistMultiSelectMode(true);
          } else {
            enterPlaylistMultiSelectMode();
          }
        });
        on('btn-pl-ms-select-all', () => {
          const pl = findPlaylistById(state.activePlaylistId);
          const validIds = (pl?.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
          if (state.plSelectedTrackIds.size === validIds.length) {
            state.plSelectedTrackIds.clear();
          } else {
            validIds.forEach((id) => state.plSelectedTrackIds.add(id));
          }
          openPlaylistDetail(state.activePlaylistId);
        });
        on('btn-pl-ms-add-playlist', () => {
          const ids = [...state.plSelectedTrackIds];
          if (!ids.length) return showToast('请先勾选歌曲');
          openPickPlaylistSheet(ids);
        });
        on('btn-pl-ms-remove', async () => {
          const pl = findPlaylistById(state.activePlaylistId);
          const ids = [...state.plSelectedTrackIds];
          if (!pl || !ids.length) return showToast('请先勾选要移出的歌曲');
          const removeSet = new Set(ids);
          pl.trackIds = (pl.trackIds || []).filter((id) => !removeSet.has(id));
          await saveAppState();
          exitPlaylistMultiSelectMode(true);
          showToast(`已从歌单移出 ${ids.length} 首歌曲`);
        });
        on('btn-pl-ms-cancel', () => exitPlaylistMultiSelectMode(true));
        on('btn-playlist-add-songs', () => {
          const pl = findPlaylistById(state.activePlaylistId);
          if (!pl) return;
          if (!state.tracks.length) return showToast('曲库为空，请先导入音乐');
          const list = $('select-songs-list');
          const existingSet = new Set(pl.trackIds || []);
          list.innerHTML = getSortedTracks()
            .map(
              (t) => `
              <label class="flex items-center gap-3 p-2.5 rounded-2xl hover:bg-white/10 active:bg-white/[0.12] cursor-pointer transition">
                <input type="checkbox" value="${escapeHtml(t.id)}" ${existingSet.has(t.id) ? 'checked' : ''} class="sr-only peer" />
                <span class="glass-check-ring">
                  <svg class="w-3.5 h-3.5 transition-all duration-150" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                </span>
                <img src="${escapeHtml(sanitizeCoverUrl(t.cover))}" alt="" loading="lazy" decoding="async" class="w-10 h-10 rounded-xl object-cover bg-white/10 border border-white/15 shrink-0" />
                <div class="min-w-0 flex-1">
                  <div class="text-xs font-semibold text-white truncate">${escapeHtml(t.title)}</div>
                  <div class="text-[11px] text-white/55 truncate">${escapeHtml(t.artist)}</div>
                </div>
              </label>`
            )
            .join('');
          openCenteredModal('modal-select-songs');
        });
        on('btn-select-songs-cancel', closeAllBottomSheets);
        on('btn-select-songs-confirm', async () => {
          const pl = findPlaylistById(state.activePlaylistId);
          if (!pl) return;
          const checked = [...$('select-songs-list').querySelectorAll('input[type="checkbox"]:checked')].map((cb) => cb.value);
          pl.trackIds = checked;
          await saveAppState();
          closeAllBottomSheets();
          openPlaylistDetail(pl.id);
          showToast(`歌单已更新（共 ${checked.length} 首）`);
        });

        // Create / Rename Playlist Modal
        on('btn-playlist-name-close', closeAllBottomSheets);
        on('btn-playlist-name-cancel', closeAllBottomSheets);
        on('btn-playlist-name-submit', submitPlaylistNameModal);
        on('input-playlist-name', 'keydown', (e) => {
          if (e.key === 'Enter') submitPlaylistNameModal();
        });

        // Dedicated Search View (IME composition guard + 150ms debounce)
        let searchInputTimer = null;
        let searchComposing = false;
        const flushSearchInput = (val) => {
          if (searchInputTimer) {
            clearTimeout(searchInputTimer);
            searchInputTimer = null;
          }
          renderSearchResults(val);
        };
        on('btn-search-back', () => {
          if (searchInputTimer) { clearTimeout(searchInputTimer); searchInputTimer = null; }
          switchView(state.searchReturnView || 'library');
        });
        on('search-input', 'compositionstart', () => { searchComposing = true; });
        on('search-input', 'compositionend', (e) => {
          searchComposing = false;
          flushSearchInput(e.target.value);
        });
        on('search-input', 'input', (e) => {
          const val = e.target.value;
          $('btn-search-clear')?.classList.toggle('hidden', !(val || '').trim());
          if (searchComposing || e.isComposing) return;
          if (searchInputTimer) clearTimeout(searchInputTimer);
          if (!(val || '').trim()) {
            flushSearchInput('');
            return;
          }
          searchInputTimer = setTimeout(() => {
            searchInputTimer = null;
            renderSearchResults($('search-input')?.value ?? val);
          }, 150);
        });
        on('btn-search-clear', () => {
          const inp = $('search-input');
          if (inp) inp.value = '';
          flushSearchInput('');
          inp?.focus();
        });

        // Prevent iOS Safari / WKWebView pinch gesture zoom globally
        ['gesturestart', 'gesturechange', 'gestureend'].forEach((evtName) => {
          document.addEventListener(evtName, (e) => {
            if (e.cancelable) e.preventDefault();
          }, { passive: false });
        });

        // Mini-Player Dock Controls
        on('mini-player-bar', (e) => {
          if (e.target.closest('button') || e.target.closest('.dock-star-scrub-hit')) return;
          if (typeof DockStarScrub !== 'undefined' && DockStarScrub.shouldSuppressClick()) return;
          openNowPlaying();
        });
        on('btn-mini-play', (e) => {
          e.stopPropagation();
          togglePlayPause();
        });
        on('btn-mini-queue', (e) => {
          e.stopPropagation();
          openBottomSheet('sheet-queue');
          renderQueue({ scrollToCurrent: true, force: true });
        });

        // Now Playing Modal Controls & Top-Left / Top-Right Liquid Glass 4-Action Floating Menus
        on('btn-np-tl-menu', (e) => {
          e.stopPropagation();
          closeNpTopRightFan();
          const fan = $('np-tl-fan');
          const trig = $('btn-np-tl-menu');
          if (!fan) return;
          const nextOpen = !fan.classList.contains('is-open');
          fan.classList.toggle('is-open', nextOpen);
          if (trig) trig.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        });
        on('btn-np-settings', (e) => {
          e.stopPropagation();
          closeNpTopLeftFan();
          const fan = $('np-tr-fan');
          const trig = $('btn-np-settings');
          if (!fan) return;
          const nextOpen = !fan.classList.contains('is-open');
          fan.classList.toggle('is-open', nextOpen);
          if (trig) trig.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        });
        on('btn-np-tr-sleep', (e) => {
          e.stopPropagation();
          closeNpTopRightFan();
          openBottomSheet('sheet-np-sleep');
        });
        on('btn-np-tr-rate', (e) => {
          e.stopPropagation();
          closeNpTopRightFan();
          openBottomSheet('sheet-np-rate');
        });
        on('btn-np-tr-visual', (e) => {
          e.stopPropagation();
          closeNpTopRightFan();
          openBottomSheet('sheet-np-settings');
        });
        on('btn-np-tr-eq', (e) => {
          e.stopPropagation();
          closeNpTopRightFan();
          openEqStudioModal();
        });
        if (nowPlayingModal) {
          nowPlayingModal.addEventListener('click', (e) => {
            const fanL = $('np-tl-fan');
            if (fanL && fanL.classList.contains('is-open') && !fanL.contains(e.target)) {
              closeNpTopLeftFan();
            }
            const fanR = $('np-tr-fan');
            if (fanR && fanR.classList.contains('is-open') && !fanR.contains(e.target)) {
              closeNpTopRightFan();
            }
          });
        }
        on('btn-np-collapse', (e) => {
          e.stopPropagation();
          closeNpTopLeftFan();
          closeNpTopRightFan();
          closeNowPlaying();
        });
        on('np-mini-lyric-box', () => {
          closeNpTopLeftFan();
          closeNpTopRightFan();
          setNowPlayingTab('lyrics', 'from-right');
        });
        on('btn-np-quick-playlist', () => {
          closeNpTopLeftFan();
          closeNpTopRightFan();
          if (!state.currentTrackId) return showToast('当前未在播放歌曲');
          openPickPlaylistSheet(state.currentTrackId);
        });
        on('btn-np-play', togglePlayPause);
        on('btn-np-prev', playPrev);
        on('btn-np-next', () => playNext(true));
        on('btn-np-queue', () => {
          openBottomSheet('sheet-queue');
          renderQueue({ scrollToCurrent: true, force: true });
        });
        on('btn-np-mode', () => {
          const order = ['loop', 'one', 'shuffle'];
          const names = { loop: '列表循环', one: '单曲循环', shuffle: '随机循环' };
          state.playMode = order[(order.indexOf(state.playMode) + 1) % order.length];
          if (state.playMode === 'shuffle' && state.queue.length > 1) {
            // Fresh smart shuffle starting from current track so next tracks are immediately ready & artist-spaced
            const curId = state.currentTrackId;
            const prevArtist = curId ? getTrackArtistKey(curId) : '';
            state.shuffleBagPlayed = curId ? [curId] : [];
            state.shuffleBag = smartShuffleIds(state.queue.filter((id) => id !== curId), curId ? [curId] : [], prevArtist);
            state.shuffleBagSignature = state.queue.join(',');
          }
          updatePlayModeButton();
          renderQueue();
          saveAppState();
          showToast(`播放模式：${names[state.playMode]}`);
        });

        // Unified Now Playing Gesture Controller:
        // - Horizontal swipe anywhere in Now Playing switches Cover <-> Lyrics (replaces legacy prev/next swipe)
        // - Vertical swipe down on cover zone dismisses Now Playing
        let npSwipeStartX = 0;
        let npSwipeStartY = 0;
        let npSwipeStartTs = 0;
        let npSwipeAxis = '';
        let npSwipeInCoverZone = false;
        let npSwipeBlocked = false;

        const resetNpSwipeTransform = (animate = true) => {
          const panel = currentNpTabName === 'lyrics' ? $('np-panel-lyrics') : $('np-panel-cover');
          if (!panel) return;
          if (animate && panel.style.transform) {
            panel.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease';
            panel.style.transform = 'translate3d(0, 0, 0)';
            panel.style.opacity = '1';
            setTimeout(() => {
              panel.style.transition = '';
              panel.style.transform = '';
              panel.style.opacity = '';
            }, 230);
          } else {
            panel.style.transition = '';
            panel.style.transform = '';
            panel.style.opacity = '';
          }
        };

        on('now-playing-modal', 'touchstart', (e) => {
          if (!e.touches || e.touches.length !== 1) { npSwipeBlocked = true; return; }
          if (hasOpenSheetOrModal() || isEqFullscreenOpen()) { npSwipeBlocked = true; return; }
          const target = e.target;
          if (target && target.closest && target.closest('#np-progress-wrap, input[type="range"]')) {
            npSwipeBlocked = true;
            return;
          }
          npSwipeBlocked = false;
          npSwipeAxis = '';
          npSwipeStartX = e.touches[0].clientX;
          npSwipeStartY = e.touches[0].clientY;
          npSwipeStartTs = performance.now();
          npSwipeInCoverZone = Boolean(target && target.closest && target.closest('#np-cover-swipe-zone'));
        }, { passive: true });

        on('now-playing-modal', 'touchmove', (e) => {
          if (npSwipeBlocked || !e.touches || e.touches.length !== 1) return;
          if (window._npVinylScratching) {
            npSwipeBlocked = true;
            resetNpSwipeTransform(false);
            return;
          }
          const dx = e.touches[0].clientX - npSwipeStartX;
          const dy = e.touches[0].clientY - npSwipeStartY;
          if (!npSwipeAxis) {
            if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
            if (Math.abs(dx) > Math.abs(dy) * 1.25) {
              npSwipeAxis = 'h';
            } else {
              npSwipeAxis = 'v';
              return;
            }
          }
          if (npSwipeAxis !== 'h') return;
          const isStageActive = document.documentElement.classList.contains('np-stage-active');
          if (isStageActive) return;
          const panel = currentNpTabName === 'lyrics' ? $('np-panel-lyrics') : $('np-panel-cover');
          if (!panel) return;
          // Valid direction: Cover swiping left (dx < 0) -> Lyrics; Lyrics swiping right (dx > 0) -> Cover
          const validDir = (currentNpTabName === 'cover' && dx < 0) || (currentNpTabName === 'lyrics' && dx > 0);
          const damp = validDir ? 0.34 : 0.12;
          const tx = Math.max(-108, Math.min(108, dx * damp));
          panel.style.transition = 'none';
          panel.style.transform = `translate3d(${tx.toFixed(1)}px, 0, 0)`;
          if (validDir) {
            panel.style.opacity = String(Math.max(0.55, 1 - Math.abs(tx) / 260));
          }
        }, { passive: true });

        on('now-playing-modal', 'touchend', (e) => {
          if (npSwipeBlocked || !e.changedTouches || !e.changedTouches.length) {
            npSwipeBlocked = false;
            npSwipeAxis = '';
            return;
          }
          const dx = e.changedTouches[0].clientX - npSwipeStartX;
          const dy = e.changedTouches[0].clientY - npSwipeStartY;
          const dt = Math.max(1, performance.now() - npSwipeStartTs);
          const wasAxis = npSwipeAxis;
          const inCoverZone = npSwipeInCoverZone;
          npSwipeAxis = '';
          npSwipeInCoverZone = false;

          if (window._npVinylScratching) {
            resetNpSwipeTransform(false);
            return;
          }

          if (wasAxis === 'h' || (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3)) {
            const fastFlick = dt < 240 && Math.abs(dx) > 30;
            if (currentNpTabName === 'cover' && (dx < -48 || (fastFlick && dx < 0))) {
              setNowPlayingTab('lyrics', 'from-right');
              return;
            }
            if (currentNpTabName === 'lyrics' && (dx > 48 || (fastFlick && dx > 0))) {
              setNowPlayingTab('cover', 'from-left');
              return;
            }
            resetNpSwipeTransform(true);
            return;
          }

          resetNpSwipeTransform(false);
          if (inCoverZone && currentNpTabName === 'cover' && dy > 95 && Math.abs(dy) > Math.abs(dx) * 1.25) {
            closeNowPlaying();
          }
        }, { passive: true });

        on('now-playing-modal', 'touchcancel', () => {
          npSwipeBlocked = false;
          npSwipeAxis = '';
          npSwipeInCoverZone = false;
          resetNpSwipeTransform(true);
        }, { passive: true });

        // Lyrics View Personalized Style Switcher (in Now Playing Settings Sheet)
        document.querySelectorAll('.lyric-style-opt-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.lyricStyle = btn.dataset.lyricStyle;
            applyLyricStyleUI();
            state.activeLyricIdx = -1;
            syncActiveLyric(true);
            await saveAppState();
            showToast(`歌词动效已切换为：${btn.textContent.trim()}`);
          });
        });

        on('btn-np-lyric-stagger', async () => {
          state.diy.lyricStagger = !state.diy.lyricStagger;
          applyLyricStyleUI();
          syncActiveLyric(true);
          await saveAppState();
          showToast(state.diy.lyricStagger ? '已开启歌词交错滚动' : '已关闭歌词交错滚动');
        });
        on('btn-np-lyric-3d', async () => {
          state.diy.lyric3d = !state.diy.lyric3d;
          applyLyricStyleUI();
          syncActiveLyric(true);
          await saveAppState();
          showToast(state.diy.lyric3d ? '已开启立体歌词效果' : '已关闭立体歌词效果');
        });
        on('btn-np-pip-lyrics', async () => {
          if (!hasNativeAudioBridge()) {
            showToast('画中画悬浮歌词仅支持 iOS 客户端');
            return;
          }
          state.diy.pipLyrics = !state.diy.pipLyrics;
          applyLyricStyleUI();
          await saveAppState();
          try {
            window.webkit.messageHandlers.fengAudio.postMessage({
              action: 'setPipLyrics',
              enabled: Boolean(state.diy.pipLyrics),
              startNow: Boolean(state.diy.pipLyrics)
            });
          } catch {}
          showToast(state.diy.pipLyrics ? '已开启画中画悬浮歌词，返回桌面自动悬浮' : '已关闭画中画悬浮歌词');
        });
        on('btn-np-android-overlay-lyrics', async () => {
          if (!hasAndroidAudioBridge()) {
            showToast('桌面悬浮歌词仅支持 Android 客户端');
            return;
          }
          state.diy.androidOverlayLyrics = !state.diy.androidOverlayLyrics;
          applyLyricStyleUI();
          await saveAppState();
          postNativeAudioMessage({
            action: 'setAndroidOverlayLyrics',
            enabled: Boolean(state.diy.androidOverlayLyrics)
          });
          if (state.diy.androidOverlayLyrics) pushNativeLyricsToBridge();
          showToast(state.diy.androidOverlayLyrics ? '已开启 Android 桌面悬浮歌词（可拖动 / 双击关闭）' : '已关闭 Android 桌面悬浮歌词');
        });
        on('lyric-offset-slider', 'input', (e) => {
          const val = Math.round(parseFloat(e.target.value) * 10) / 10;
          syncLyricOffsetSliderUI(val);
          if (!state.currentTrackId) return;
          state.lyricOffsets[state.currentTrackId] = val;
          syncActiveLyric(true);
        });
        on('lyric-offset-slider', 'change', async (e) => {
          if (!state.currentTrackId) return;
          const val = Math.round(parseFloat(e.target.value) * 10) / 10;
          state.lyricOffsets[state.currentTrackId] = val;
          pushNativeLyricsToBridge();
          await saveAppState();
        });
        on('btn-lyric-offset-reset', async () => {
          syncLyricOffsetSliderUI(0);
          if (!state.currentTrackId) return;
          state.lyricOffsets[state.currentTrackId] = 0;
          pushNativeLyricsToBridge();
          syncActiveLyric(true);
          await saveAppState();
          showToast('歌词时间轴已重置为 0.0s');
        });
        on('btn-lyric-poster', (e) => {
          e.stopPropagation();
          closeNpTopLeftFan();
          generateLyricPoster(state.posterTheme);
        });

        // Manual scroll unblurs lyrics temporarily
        const lyricsContainer = $('lyrics-scroll-container');
        on(lyricsContainer, 'touchstart', () => {
          state.lyricsUserScrolling = true;
          lyricsContainer.classList.add('lyrics-unblurred');
          clearTimeout(state.lyricsScrollTimer);
        }, { passive: true });
        on(lyricsContainer, 'touchend', () => {
          clearTimeout(state.lyricsScrollTimer);
          state.lyricsScrollTimer = setTimeout(() => {
            state.lyricsUserScrolling = false;
            lyricsContainer.classList.remove('lyrics-unblurred');
          }, 3200);
        });

        // Progress Slider & Audio Time Events
        const progressSlider = $('np-progress-slider');
        const progressWrap = $('np-progress-wrap');
        const syncMiniRimPath = () => {
          if (!syncDockRimPath('mini-player-bar', 'mini')) return;
          const fill = $('mini-progress-fill');
          paintDockRim('mini', parseFloat(fill?.dataset.pct || '0'));
        };
        const syncAllDockRims = () => {
          syncMiniRimPath();
          if (typeof syncCoverFlowDockRimBars === 'function') syncCoverFlowDockRimBars();
        };
        syncAllDockRims();
        if (typeof DockStarScrub !== 'undefined') DockStarScrub.bindAll();
        window.addEventListener('resize', syncAllDockRims);
        window.addEventListener('orientationchange', () => {
          setTimeout(syncAllDockRims, 140);
          setTimeout(syncAllDockRims, 340);
        });
        if (typeof ResizeObserver === 'function' && $('mini-player-bar')) {
          new ResizeObserver(syncMiniRimPath).observe($('mini-player-bar'));
        }
        if (typeof ResizeObserver === 'function' && $('cf-bottom-dock-inner')) {
          new ResizeObserver(() => {
            if (typeof syncCoverFlowDockRimBars === 'function') syncCoverFlowDockRimBars();
          }).observe($('cf-bottom-dock-inner'));
        }
        const miniWrapEl = $('mini-player-wrapper');
        // ResizeObserver already follows animated changes to the bar's dimensions.
        if (miniWrapEl && typeof ResizeObserver !== 'function') {
          let miniRimRaf = 0;
          const pumpMiniRim = () => {
            syncMiniRimPath();
            if (miniRimRaf) miniRimRaf = requestAnimationFrame(pumpMiniRim);
          };
          miniWrapEl.addEventListener('transitionstart', () => {
            if (!miniRimRaf) miniRimRaf = requestAnimationFrame(pumpMiniRim);
          });
          miniWrapEl.addEventListener('transitionend', () => {
            if (miniRimRaf) {
              cancelAnimationFrame(miniRimRaf);
              miniRimRaf = 0;
            }
            syncMiniRimPath();
          });
          miniWrapEl.addEventListener('transitioncancel', () => {
            if (miniRimRaf) {
              cancelAnimationFrame(miniRimRaf);
              miniRimRaf = 0;
            }
            syncMiniRimPath();
          });
        }

        const setProgressVisual = (pct, secText = null) => {
          const clamped = Math.max(0, Math.min(100, pct));
          const npOpen = isNowPlayingOpen();
          const stageOpen = document.documentElement.classList.contains('np-stage-active');
          const inCanvasOrCf = state.activeView === 'library' && (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow');
          const docEl = document.documentElement;
          const isLandscapeShort = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
          const miniHiddenByLandscapeCollapse = isLandscapeShort && docEl.classList.contains('dock-collapsed');
          const miniHiddenByOverlay = docEl.classList.contains('canvas-immersive') || docEl.classList.contains('multiselect-active');
          if (!npOpen && (inCanvasOrCf || miniHiddenByLandscapeCollapse)) {
            updateCanvasTransportProgress(clamped);
          }
          // Skip SVG path & getPointAtLength() layout work whenever the mini-player bar is hidden!
          const miniVisible = (!npOpen && !inCanvasOrCf && !miniHiddenByLandscapeCollapse && !miniHiddenByOverlay);
          if (miniVisible) {
            const miniFill = $('mini-progress-fill');
            if (miniFill) {
              if (!parseFloat(miniFill.dataset.totalLen || '0')) syncMiniRimPath();
              paintDockRim('mini', clamped);
            }
          }
          if (npOpen) {
            $('np-progress-fill').style.width = `${clamped}%`;
            $('np-progress-thumb').style.left = `${clamped}%`;
            $('np-seek-tooltip').style.left = `${clamped}%`;
            if (secText !== null && $('np-seek-tooltip').textContent !== secText) $('np-seek-tooltip').textContent = secText;
          }
          if (stageOpen) {
            const stFill = $('stage-progress-fill');
            const stThumb = $('stage-progress-thumb');
            const stTip = $('stage-seek-tooltip');
            if (stFill) stFill.style.width = `${clamped}%`;
            if (stThumb) stThumb.style.left = `${clamped}%`;
            if (stTip) {
              stTip.style.left = `${clamped}%`;
              if (secText !== null && stTip.textContent !== secText) stTip.textContent = secText;
            }
          }
        };
        window.__fengSyncProgressVisualNow = () => {
          if (typeof DockStarScrub !== 'undefined' && DockStarScrub.isScrubbing()) return;
          const cur = audio.currentTime || 0;
          const dur = audio.duration || 0;
          const pct = dur > 0 ? (cur / dur) * 100 : 0;
          const curFmt = formatTime(cur);
          const durFmt = dur > 0 ? formatTime(dur) : ($('np-time-duration')?.textContent || '00:00');
          $('np-time-current').textContent = curFmt;
          if (dur > 0) $('np-time-duration').textContent = durFmt;
          const stCur = $('stage-time-current');
          if (stCur) stCur.textContent = curFmt;
          const stDur = $('stage-time-duration');
          if (stDur) stDur.textContent = durFmt;
          const sliderVal = dur > 0 ? Math.round(pct * 10) : 0;
          $('np-progress-slider').value = sliderVal;
          if ($('stage-progress-slider')) $('stage-progress-slider').value = sliderVal;
          setProgressVisual(pct, curFmt);
        };
        const stageProgressWrap = $('stage-progress-wrap');
        const stageProgressSlider = $('stage-progress-slider');
        let pendingSliderSeekSec = null;
        let sliderPointerActive = false;
        let sliderKeyCommitTimer = 0;
        const beginSeek = () => {
          if (!state.isSeeking) triggerHaptic('light');
          state.isSeeking = true;
          sliderPointerActive = true;
          if (progressWrap) progressWrap.classList.add('is-seeking');
          if (stageProgressWrap) stageProgressWrap.classList.add('is-seeking');
          if (typeof resetStageIdleTimer === 'function') resetStageIdleTimer();
        };
        const endSeek = (ev) => {
          const isCancel = Boolean(ev && ev.type === 'pointercancel');
          if (!isCancel && pendingSliderSeekSec !== null) {
            const secToCommit = pendingSliderSeekSec;
            pendingSliderSeekSec = null;
            performClicklessSeek(secToCommit);
          } else {
            pendingSliderSeekSec = null;
          }
          sliderPointerActive = false;
          if (state.isSeeking) triggerHaptic('selection');
          state.isSeeking = false;
          if (progressWrap) progressWrap.classList.remove('is-seeking');
          if (stageProgressWrap) stageProgressWrap.classList.remove('is-seeking');
          if (typeof resetStageIdleTimer === 'function') resetStageIdleTimer();
        };
        let lastSeekEdge = 0;
        const handleSeekInput = (e) => {
          if (typeof resetStageIdleTimer === 'function') resetStageIdleTimer();
          const rawVal = Number(e.target.value);
          const edge = rawVal <= 2 ? -1 : rawVal >= 998 ? 1 : 0;
          if (edge !== 0 && edge !== lastSeekEdge) {
            lastSeekEdge = edge;
            triggerHaptic('selection');
          } else if (edge === 0) {
            lastSeekEdge = 0;
          }
          const pct = rawVal / 1000;
          if (progressSlider && e.target !== progressSlider) progressSlider.value = rawVal;
          if (stageProgressSlider && e.target !== stageProgressSlider) stageProgressSlider.value = rawVal;
          if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
            setProgressVisual(pct * 100, '00:00');
            return;
          }
          const targetSec = pct * audio.duration;
          const formatted = formatTime(targetSec);
          $('np-time-current').textContent = formatted;
          const stCur = $('stage-time-current');
          if (stCur) stCur.textContent = formatted;
          setProgressVisual(pct * 100, formatted);
          pendingSliderSeekSec = targetSec;
          if (!sliderPointerActive) {
            clearTimeout(sliderKeyCommitTimer);
            sliderKeyCommitTimer = setTimeout(() => {
              if (pendingSliderSeekSec !== null && !sliderPointerActive) {
                const sec = pendingSliderSeekSec;
                pendingSliderSeekSec = null;
                performClicklessSeek(sec);
              }
            }, 70);
          }
        };

        [progressSlider, stageProgressSlider].forEach((sl) => {
          if (!sl) return;
          on(sl, 'pointerdown', beginSeek);
          on(sl, 'touchstart', beginSeek, { passive: true });
          on(sl, 'pointerup', endSeek);
          on(sl, 'touchend', endSeek);
          on(sl, 'pointercancel', endSeek);
          on(sl, 'change', endSeek);
          on(sl, 'input', handleSeekInput);
        });

        let lastStatTick = Date.now();
        for (const event of ['playing', 'pause', 'waiting', 'seeking']) {
          audio.addEventListener(event, () => { lastStatTick = Date.now(); });
        }
        let lastStatSaveTick = 0;
        let _lastCurFmt = '';
        let _lastDurFmt = '';
        audio.addEventListener('timeupdate', () => {
          const cur = audio.currentTime || 0;
          const dur = audio.duration || 0;
          const npOpen = isNowPlayingOpen();
          const stageOpen = document.documentElement.classList.contains('np-stage-active');
          if (stageOpen) {
            const durFmt = dur > 0 ? formatTime(dur) : ($('np-time-duration')?.textContent || '00:00');
            if (durFmt !== _lastDurFmt) {
              _lastDurFmt = durFmt;
              const stDur = $('stage-time-duration');
              if (stDur) stDur.textContent = durFmt;
            }
          }
          if (!state.isSeeking) {
            const curFmt = formatTime(cur);
            const timeChanged = curFmt !== _lastCurFmt;
            if (timeChanged) _lastCurFmt = curFmt;
            if (npOpen && timeChanged) $('np-time-current').textContent = curFmt;
            if (stageOpen && timeChanged) {
              const stCur = $('stage-time-current');
              if (stCur) stCur.textContent = curFmt;
            }
            if (dur > 0) {
              const pct = (cur / dur) * 100;
              const sliderVal = Math.round(pct * 10);
              setProgressVisual(pct, curFmt);
              if (npOpen) $('np-progress-slider').value = sliderVal;
              if (stageOpen && stageProgressSlider) stageProgressSlider.value = sliderVal;
            } else {
              setProgressVisual(0, '00:00');
              if (npOpen) $('np-progress-slider').value = 0;
              if (stageOpen && stageProgressSlider) stageProgressSlider.value = 0;
            }
          }
          syncActiveLyric(false);
          sampleTrackLoudness(cur, dur);
          syncAndroidWidgetState(false);
          const activeTxMode = typeof getEffectiveTransitionMode === 'function'
            ? getEffectiveTransitionMode(state.audioFx)
            : (state.audioFx.fadeEnabled && state.audioFx.fadeSecs > 0 ? 'fixed' : 'off');
          if (
            !hasNativeAudioBridge() &&
            state.isPlaying &&
            (activeTxMode === 'fixed' || activeTxMode === 'smart') &&
            state.playMode !== 'one' &&
            state.queue.length > 1
          ) {
            const curTrackObj = state.tracks.find((t) => t.id === state.currentTrackId) || null;
            const nextIdForPlan = typeof getUpcomingQueueTrackId === 'function' ? getUpcomingQueueTrackId() : null;
            const nextTrackObj = nextIdForPlan ? state.tracks.find((t) => t.id === nextIdForPlan) : null;
            const rem = dur - cur;
            // Proactively analyze local tail/head edges when approaching last 25s in Smart mode
            if (activeTxMode === 'smart' && rem <= 25 && rem > 6 && typeof prepareSmartTransitionForUpcoming === 'function') {
              prepareSmartTransitionForUpcoming().catch(() => {});
            }

            let targetMode = activeTxMode;
            let fadeSec = activeTxMode === 'fixed' ? (Number(state.audioFx.fadeSecs) || 0) : 0;
            let headTrimSec = 0;
            let beatMatched = false;
            let startTempoRatio = 1;
            let allowOverlap = false;

            if (activeTxMode === 'smart') {
              const usbOrDsd = typeof isUsbOrDsdPassthroughActive === 'function' && isUsbOrDsdPassthroughActive(curTrackObj, nextTrackObj);
              const cachedKey = `${state.currentTrackId || ''}->${nextIdForPlan || ''}|${Number(state.queueRevision) || 1}`;
              const plan = (typeof smartTransitionCache !== 'undefined' && smartTransitionCache.key === cachedKey && smartTransitionCache.plan)
                ? smartTransitionCache.plan
                : (typeof computeSmartTransitionPlan === 'function'
                    ? computeSmartTransitionPlan(null, null, {
                        outTrack: curTrackObj,
                        inTrack: nextTrackObj,
                        outDuration: dur,
                        inDuration: Number(nextTrackObj?.duration) || 0,
                        isBackgrounded: Boolean(document.hidden),
                        usbOrDsd
                      })
                    : { active: false, overlapSec: 0, headTrimSec: 0 });
              if (plan && plan.active && plan.overlapSec >= 0.5) {
                fadeSec = plan.overlapSec;
                headTrimSec = Number(plan.headTrimSec) || 0;
                beatMatched = Boolean(plan.beatMatched);
                startTempoRatio = Number(plan.startTempoRatio) || 1;
                allowOverlap = true;
              }
            } else if (fadeSec > 0) {
              const usbOrDsd = typeof isUsbOrDsdPassthroughActive === 'function' && isUsbOrDsdPassthroughActive(curTrackObj, nextTrackObj);
              allowOverlap = !usbOrDsd;
            }

            // If user seeked back outside tail window, recover gain cleanly
            if (audioFxRuntime.fadeOutTriggered && rem > fadeSec + 0.75 && !transitionState.inProgress) {
              audioFxRuntime.fadeOutTriggered = false;
              audioFxRuntime.crossFadeFactor = 1;
              applyMasterGain(0.08);
            } else if (
              allowOverlap &&
              fadeSec > 0 &&
              !audioFxRuntime.fadeOutTriggered &&
              !transitionState.inProgress &&
              !transitionState.arming &&
              dur > fadeSec * 2 + 2 &&
              rem <= fadeSec &&
              rem > 0.15
            ) {
              const targetOverlap = Math.max(0.35, Math.min(fadeSec, rem));
              if (typeof triggerWebLocalCrossfade === 'function') {
                triggerWebLocalCrossfade(targetOverlap, { mode: targetMode, headTrimSec, beatMatched, startTempoRatio }).then((started) => {
                  if (!started && targetMode === 'fixed' && !transitionState.inProgress && !audioFxRuntime.fadeOutTriggered && state.isPlaying && !hasNativeAudioBridge()) {
                    const curRem = (Number(audio.duration) || 0) - (Number(audio.currentTime) || 0);
                    if (curRem > 0.1 && curRem <= fadeSec + 0.5) {
                      audioFxRuntime.fadeOutTriggered = true;
                      audioFxRuntime.crossFadeFactor = 0;
                      applyMasterGain(Math.max(0.15, curRem));
                    }
                  }
                }).catch(() => {});
              } else if (targetMode === 'fixed') {
                audioFxRuntime.fadeOutTriggered = true;
                audioFxRuntime.crossFadeFactor = 0;
                applyMasterGain(Math.max(0.15, rem));
              }
            }
          }

          const now = Date.now();
          if (state.isPlaying && now - lastStatTick >= 5000) {
            lastStatTick = now;
            state.stats.totalSeconds = (state.stats.totalSeconds || 0) + 5;
            if (!state.stats.dailySeconds || typeof state.stats.dailySeconds !== 'object') {
              state.stats.dailySeconds = {};
            }
            const dk = toLocalDateKey(now);
            state.stats.dailySeconds[dk] = (state.stats.dailySeconds[dk] || 0) + 5;
            const night = statsNightKey(new Date(now));
            if (night) {
              const nights = state.stats.nightSeconds || (state.stats.nightSeconds = {});
              const seconds = Number(nights[night] || 0) + 5;
              nights[night] = seconds;
              if (seconds % 60 === 0 && state.activeView === 'stats') applyStatsMidnightCompanion();
            }
            if (now - lastStatSaveTick >= 15000) {
              lastStatSaveTick = now;
              if (typeof savePlaybackCheckpoint === 'function') savePlaybackCheckpoint(true);
              else saveAppState();
            }
          }
        });

        audio.addEventListener('ended', async () => {
          if (typeof transitionState !== 'undefined' && transitionState.inProgress && transitionState.toTrackId === state.currentTrackId && (performance.now() - transitionState.startPerf) < 600) {
            return;
          }
          if (state.sleepStopAfterTrack) {
            state.sleepStopAfterTrack = false;
            syncAndroidQueue();
            state.isPlaying = false;
            $('sleep-timer-status').textContent = '未开启';
            $('np-sleep-badge').classList.add('hidden');
            updatePlayStateUI();
            showToast('本首已播完，睡眠定时已暂停播放');
            return;
          }
          await playNext(false);
        });

        audio.addEventListener('error', () => {
          if (hasNativeAudioBridge() || !state.currentTrackId || !audio.src) return;
          const curRaw = state.tracks.find((t) => t.id === state.currentTrackId);
          handlePlaybackFailure(curRaw);
        });

        audio.addEventListener('play', () => {
          state.isPlaying = true;
          if (typeof cancelAudioContextSuspend === 'function') cancelAudioContextSuspend();
          if (!hasNativeAudioBridge() && typeof ensureAudioContext === 'function') ensureAudioContext();
          if (audioFxRuntime.sleepFadeFactor < 1 && !state.sleepTimerEnd) {
            audioFxRuntime.sleepFadeFactor = 1;
            applyMasterGain(0.15);
          }
          updatePlayStateUI();
          if (typeof startEqCurveLoop === 'function') startEqCurveLoop();
          if (!hasNativeAudioBridge() && !nativeAudioState.active && 'mediaSession' in navigator) {
            try { navigator.mediaSession.playbackState = 'playing'; } catch {}
            syncMediaSessionHandlers();
            syncMediaSessionPosition();
          }
        });
        audio.addEventListener('playing', () => {
          if (!hasNativeAudioBridge() && !nativeAudioState.active) {
            state.consecutivePlayFailures = 0;
          }
          state.isPlaying = true;
          if (typeof cancelAudioContextSuspend === 'function') cancelAudioContextSuspend();
          updatePlayStateUI();
          if (typeof startEqCurveLoop === 'function') startEqCurveLoop();
          if (!hasNativeAudioBridge() && !nativeAudioState.active && 'mediaSession' in navigator) {
            try { navigator.mediaSession.playbackState = 'playing'; } catch {}
            syncMediaSessionHandlers();
            syncMediaSessionPosition();
          }
        });
        audio.addEventListener('pause', () => {
          state.isPlaying = false;
          if (typeof scheduleAudioContextSuspend === 'function') scheduleAudioContextSuspend(3000);
          if (typeof stopEqCurveLoop === 'function') stopEqCurveLoop();
          if (typeof savePlaybackCheckpoint === 'function' && state.currentTrackId) savePlaybackCheckpoint(true);
          updatePlayStateUI();
          if (!hasNativeAudioBridge() && !nativeAudioState.active && 'mediaSession' in navigator) {
            try { navigator.mediaSession.playbackState = 'paused'; } catch {}
            syncMediaSessionPosition();
          }
        });
        audio.addEventListener('ended', () => {
          state.isPlaying = false;
          if (typeof scheduleAudioContextSuspend === 'function') scheduleAudioContextSuspend(3000);
          if (typeof stopEqCurveLoop === 'function') stopEqCurveLoop();
          updatePlayStateUI();
          syncAndroidWidgetState();
        });

        // Now Playing Settings Sheet Controls
        document.querySelectorAll('.btn-close-sheets').forEach((btn) => {
          on(btn, 'click', closeAllBottomSheets);
        });
        document.querySelectorAll('.sleep-opt-btn').forEach((btn) => {
          on(btn, 'click', () => setSleepTimer(btn.dataset.sleep));
        });
        on('sleep-timer-slider', 'input', (e) => {
          const mins = parseInt(e.target.value, 10) || 0;
          syncSleepSliderVisual(mins);
          $('sleep-timer-status').textContent = mins > 0 ? `${mins} 分钟后停止` : '未开启';
        });
        on('sleep-timer-slider', 'change', (e) => {
          const mins = parseInt(e.target.value, 10) || 0;
          setSleepTimer(mins);
        });

        // Stepless Playback Speed (0.0x - 2.0x, default 1.0x)
        let pausedByZeroRate = false;
        const applySteplessPlaybackRate = (rawVal, showFeedback = false) => {
          const rate = Math.max(0, Math.min(2, Math.round(parseFloat(rawVal) * 20) / 20));
          state.playbackRate = rate;
          syncRateSliderUI(rate);
          if (rate <= 0.001) {
            if (state.isPlaying) {
              pausedByZeroRate = true;
              audio.pause();
            }
          } else {
            try { audio.playbackRate = Math.max(0.1, rate); } catch {}
            if (pausedByZeroRate && state.currentTrackId) {
              pausedByZeroRate = false;
              audio.play().catch(() => {});
            }
          }
          if (showFeedback) {
            saveAppState();
            showToast(rate <= 0.001 ? '倍速 0.00x（已暂停）' : `播放倍速已设为 ${rate.toFixed(2)}x`);
          }
        };
        syncRateSliderUI(state.playbackRate || 1);
        on('playback-rate-slider', 'input', (e) => applySteplessPlaybackRate(e.target.value, false));
        on('playback-rate-slider', 'change', (e) => applySteplessPlaybackRate(e.target.value, true));
        on('btn-rate-reset', () => applySteplessPlaybackRate(1, true));

        // Audio FX Controls (Off / Gapless / Fixed Crossfade 0-8s / Smart Transition, Spatial Reverb, EQ v2, Loudness)
        applyAudioFxUI();
        document.querySelectorAll('.fx-transition-mode-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const mode = String(btn.dataset.transitionMode || 'gapless');
            if (!['off', 'gapless', 'fixed', 'smart'].includes(mode)) return;
            state.audioFx.transitionMode = mode;
            if (mode === 'off') {
              state.audioFx.fadeEnabled = false;
              state.audioFx.gaplessEnabled = false;
              if (typeof cancelActiveTransition === 'function') cancelActiveTransition('mode-off');
              audioFxRuntime.crossFadeFactor = 1;
              applyMasterGain(0.1);
            } else if (mode === 'gapless') {
              state.audioFx.fadeEnabled = false;
              state.audioFx.gaplessEnabled = true;
              if (typeof cancelActiveTransition === 'function') cancelActiveTransition('mode-gapless');
              audioFxRuntime.crossFadeFactor = 1;
              applyMasterGain(0.1);
            } else if (mode === 'fixed') {
              state.audioFx.fadeEnabled = true;
              if (!state.audioFx.fadeSecs || state.audioFx.fadeSecs <= 0) state.audioFx.fadeSecs = 2;
            } else if (mode === 'smart') {
              state.audioFx.fadeEnabled = true;
              state.audioFx.gaplessEnabled = true;
              if (typeof prepareSmartTransitionForUpcoming === 'function') {
                prepareSmartTransitionForUpcoming().catch(() => {});
              }
            }
            syncNativeAudioFxToIos(0.06);
            syncNativeNextUp();
            applyAudioFxUI();
            await saveAppState();
            const toastMap = {
              off: '切歌过渡已关闭',
              gapless: '已切换为无缝播放（Gapless）',
              fixed: `已切换为固定淡入淡出（${state.audioFx.fadeSecs}秒）`,
              smart: '已开启智能歌曲过渡（按静音与响度自适应交叠）'
            };
            showToast(toastMap[mode]);
          });
        });
        on('btn-fx-beatmatch-toggle', async () => {
          const nextBm = state.audioFx.smartBeatMatchEnabled === false;
          state.audioFx.smartBeatMatchEnabled = nextBm;
          if (typeof smartTransitionCache !== 'undefined') {
            smartTransitionCache.key = '';
            smartTransitionCache.plan = null;
          }
          syncNativeAudioFxToIos(0.06);
          syncNativeNextUp();
          applyAudioFxUI();
          await saveAppState();
          showToast(nextBm ? '已开启节拍对齐与保音高变速（±8% 安全域）' : '已关闭节拍对齐（保留柔和响度自适应交叠）');
        });
        on('btn-fx-fade-toggle', async () => {
          const nextOn = !state.audioFx.fadeEnabled;
          state.audioFx.fadeEnabled = nextOn;
          if (nextOn) {
            if (!state.audioFx.fadeSecs || state.audioFx.fadeSecs <= 0) state.audioFx.fadeSecs = 2;
            state.audioFx.transitionMode = 'fixed';
            syncNativeAudioFxToIos(0.06);
          } else {
            state.audioFx.transitionMode = state.audioFx.gaplessEnabled !== false ? 'gapless' : 'off';
            if (typeof cancelActiveTransition === 'function') cancelActiveTransition('fade-off');
            audioFxRuntime.crossFadeFactor = 1;
            applyMasterGain(0.1);
          }
          syncNativeNextUp();
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.fadeEnabled ? `已开启切歌淡入淡出 (${state.audioFx.fadeSecs}秒)` : '已关闭切歌淡入淡出');
        });
        document.querySelectorAll('.fx-fade-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const sec = Math.max(0, Math.min(8, Number(btn.dataset.fadeSec) || 0));
            state.audioFx.fadeSecs = sec;
            if (sec === 0) {
              state.audioFx.fadeEnabled = false;
              state.audioFx.transitionMode = state.audioFx.gaplessEnabled !== false ? 'gapless' : 'off';
              if (typeof cancelActiveTransition === 'function') cancelActiveTransition('fade-0');
              audioFxRuntime.crossFadeFactor = 1;
              applyMasterGain(0.1);
            } else {
              state.audioFx.fadeEnabled = true;
              state.audioFx.transitionMode = 'fixed';
              syncNativeAudioFxToIos(0.06);
            }
            syncNativeNextUp();
            applyAudioFxUI();
            await saveAppState();
            showToast(sec === 0 ? '已关闭切歌淡入淡出' : `淡入淡出时长已设为 ${sec} 秒`);
          });
        });
        document.querySelectorAll('.fx-reverb-preset-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const preset = btn.dataset.reverbPreset || 'off';
            if (!REVERB_PRESETS[preset]) return;
            state.audioFx.reverbPreset = preset;
            ensureAudioContext();
            applySpatialReverb();
            applyAudioFxUI();
            await saveAppState();
            showToast(preset === 'off' ? '已关闭空间氛围混响' : `空间氛围：${REVERB_PRESETS[preset].label}`);
          });
        });
        on('btn-fx-eq-toggle', async () => {
          state.audioFx.eqEnabled = !state.audioFx.eqEnabled;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.eqEnabled ? '已开启五段均衡器' : '已关闭五段均衡器');
        });
        document.querySelectorAll('.fx-eq-preset-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const preset = btn.dataset.eqPreset || 'flat';
            state.audioFx.eqPreset = preset;
            if (EQ_PRESETS[preset]) {
              state.audioFx.eqGains = [...EQ_PRESETS[preset]];
            }
            if (preset !== 'flat') state.audioFx.eqEnabled = true;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
            await saveAppState();
          });
        });
        document.querySelectorAll('.eq-band-slider').forEach((sl) => {
          on(sl, 'input', (e) => {
            const idx = Number(sl.dataset.eqBand);
            const val = Math.round(parseFloat(e.target.value) * 2) / 2;
            state.audioFx.eqGains[idx] = val;
            state.audioFx.eqPreset = 'custom';
            state.audioFx.eqEnabled = true;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
          });
          on(sl, 'change', saveAppState);
        });
        const openEqStudioModal = () => {
          closeAllBottomSheets(true);
          const modal = $('eq-fullscreen-modal');
          if (modal) {
            modal.classList.remove('translate-y-full');
            syncNativeDockState();
            applyAudioFxUI();
            startEqCurveLoop();
          }
        };
        on('link-about-github', () => {
          const btn = $('link-about-github');
          const url = btn?.dataset?.href || 'https://github.com/Feng-Hypert/Feng';
          const win = window.open(url, '_blank', 'noopener,noreferrer');
          if (!win) {
            const a = document.createElement('a');
            a.href = url;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.click();
          }
        });
        const aboutRepoBtn = $('link-about-github');
        if (aboutRepoBtn) {
          aboutRepoBtn.addEventListener('contextmenu', (e) => e.preventDefault());
        }
        on('btn-open-eq-view', openEqStudioModal);
        on('btn-settings-open-eq', openEqStudioModal);

        on('btn-eq-ab-compare', () => {
          eqAbBypassActive = !eqAbBypassActive;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          showToast(eqAbBypassActive ? 'A/B：已切换为原声直通' : 'A/B：已恢复均衡器效果');
        });
        const eqCanvas = $('eq-curve-canvas');
        if (eqCanvas) {
          const bandNormXs = EQ_BAND_NORM_XS;
          const updateCanvasBand = (clientX, clientY, pickBand) => {
            const rect = eqCanvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const nx = Math.max(0, Math.min(1, (clientX - rect.left - 14) / Math.max(1, rect.width - 28)));
            const ny = Math.max(0, Math.min(1, (clientY - rect.top - 14) / Math.max(1, rect.height - 28)));
            if (pickBand) {
              eqDragBandIdx = -1;
              eqDragPeqIdx = -1;
              // When Pro PEQ is expanded & has enabled nodes, prefer hitting a nearby PEQ node first
              if (state.audioFx.eqProExpanded && state.audioFx.eqCorrectionEnabled !== false && Array.isArray(state.audioFx.peqBands) && state.audioFx.peqBands.length) {
                let bestP = -1, bestDist = 0.085;
                state.audioFx.peqBands.forEach((b, pIdx) => {
                  if (!b || b.enabled === false) return;
                  const bx = freqToEqNormX(b.freq);
                  const by = 0.5 - Math.max(-12, Math.min(12, b.gain)) / 24;
                  const d = Math.hypot(nx - bx, ny - by);
                  if (d < bestDist) { bestDist = d; bestP = pIdx; }
                });
                if (bestP >= 0) eqDragPeqIdx = bestP;
              }
              if (eqDragPeqIdx < 0) {
                let best = 0, bestD = 99;
                bandNormXs.forEach((bx, idx) => {
                  const d = Math.abs(nx - bx);
                  if (d < bestD) { bestD = d; best = idx; }
                });
                eqDragBandIdx = best;
              }
            }
            if (eqDragPeqIdx >= 0 && Array.isArray(state.audioFx.peqBands) && state.audioFx.peqBands[eqDragPeqIdx]) {
              const targetFreq = eqNormXToFreq(nx);
              const targetDb = Math.max(-12, Math.min(12, Math.round(((0.5 - ny) * 24) * 10) / 10));
              state.audioFx.peqBands[eqDragPeqIdx].freq = targetFreq;
              state.audioFx.peqBands[eqDragPeqIdx].gain = targetDb;
              state.audioFx.eqPreset = 'custom';
              state.audioFx.eqEnabled = true;
              eqAbBypassActive = false;
              ensureAudioContext();
              applyEqNodeGains();
              applyAudioFxUI();
              return;
            }
            if (eqDragBandIdx < 0) return;
            const db = Math.round(((0.5 - ny) * 24) * 2) / 2;
            const clampedDb = Math.max(-12, Math.min(12, db));
            const prevDb = state.audioFx.eqGains[eqDragBandIdx];
            if (clampedDb !== prevDb) {
              triggerHaptic(clampedDb === 0 ? 'medium' : 'selection');
            }
            state.audioFx.eqGains[eqDragBandIdx] = clampedDb;
            state.audioFx.eqPreset = 'custom';
            state.audioFx.eqEnabled = true;
            eqAbBypassActive = false;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
          };
          on(eqCanvas, 'pointerdown', (e) => {
            triggerHaptic('light');
            try { eqCanvas.setPointerCapture(e.pointerId); } catch {}
            updateCanvasBand(e.clientX, e.clientY, true);
          });
          on(eqCanvas, 'pointermove', (e) => {
            if (eqDragBandIdx >= 0 || eqDragPeqIdx >= 0) updateCanvasBand(e.clientX, e.clientY, false);
          });
          on(eqCanvas, 'pointerup', () => {
            if (eqDragBandIdx >= 0 || eqDragPeqIdx >= 0) {
              eqDragBandIdx = -1;
              eqDragPeqIdx = -1;
              drawEqResponseCurve();
              saveAppState();
            }
          });
          on(eqCanvas, 'pointercancel', () => {
            eqDragBandIdx = -1;
            eqDragPeqIdx = -1;
            drawEqResponseCurve();
          });
        }
        on('btn-eq-pro-toggle', async () => {
          state.audioFx.eqProExpanded = !state.audioFx.eqProExpanded;
          applyAudioFxUI();
          await saveAppState();
        });
        on('eq-preamp-slider', 'input', (e) => {
          const val = Math.round(Math.max(-24, Math.min(0, parseFloat(e.target.value) || 0)) * 2) / 2;
          state.audioFx.eqPreampDb = val;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
        });
        on('eq-preamp-slider', 'change', saveAppState);
        on('btn-eq-auto-headroom', async () => {
          state.audioFx.eqAutoHeadroom = state.audioFx.eqAutoHeadroom === false;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.eqAutoHeadroom ? '已开启自动防削顶余量' : '已关闭自动防削顶（请留意手动 Preamp）');
        });
        on('btn-eq-correction-toggle', async () => {
          state.audioFx.eqCorrectionEnabled = state.audioFx.eqCorrectionEnabled === false;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.eqCorrectionEnabled ? '已启用专业 PEQ 校正层' : '已旁路 PEQ 校正层（保留五段调音）');
        });
        on('btn-eq-peq-add', async () => {
          if (!Array.isArray(state.audioFx.peqBands)) state.audioFx.peqBands = [];
          if (state.audioFx.peqBands.length >= MAX_PEQ_BANDS) {
            showToast(`最多支持 ${MAX_PEQ_BANDS} 段专业 PEQ（含五段共 20 节）`);
            return;
          }
          const defaults = [125, 500, 1000, 2500, 6000, 10000, 80, 320, 1600, 4200, 8000, 12000, 45, 700, 3000];
          const nextFreq = defaults[state.audioFx.peqBands.length % defaults.length];
          state.audioFx.peqBands.push({
            id: `peq_${Date.now().toString(36)}_${state.audioFx.peqBands.length}`,
            enabled: true,
            type: 'PK',
            freq: nextFreq,
            gain: 0,
            q: 1.41
          });
          state.audioFx.eqCorrectionEnabled = true;
          state.audioFx.eqEnabled = true;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          await saveAppState();
        });
        on('btn-eq-peq-clear', async () => {
          state.audioFx.peqBands = [];
          state.audioFx.eqPreampDb = 0;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          await saveAppState();
          showToast('已清空专业 PEQ 校正层并归零 Preamp');
        });
        on('btn-eq-close', () => {
          closeEqStudioModal();
        });
        on('btn-eq-reset-all', async () => {
          state.audioFx.eqGains = [0, 0, 0, 0, 0];
          state.audioFx.eqPreset = 'flat';
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          await saveAppState();
          showToast('已将五段均衡器全部归零');
        });
        document.querySelectorAll('.eq-band-row').forEach((row) => {
          let lastTapAt = 0;
          const resetBand = async () => {
            const idx = Number(row.dataset.eqBand);
            if (!Number.isInteger(idx) || idx < 0 || idx > 4) return;
            state.audioFx.eqGains[idx] = 0;
            state.audioFx.eqPreset = 'custom';
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
            await saveAppState();
            showToast('该频段已归零');
          };
          on(row, 'dblclick', resetBand);
          on(row, 'touchend', () => {
            const now = Date.now();
            if (now - lastTapAt < 280) {
              lastTapAt = 0;
              resetBand();
            } else {
              lastTapAt = now;
            }
          });
        });
        on('btn-eq-save-custom', () => {
          const row = $('eq-save-row');
          if (row) {
            row.classList.toggle('hidden');
            if (!row.classList.contains('hidden')) $('eq-custom-name-input')?.focus();
          }
        });
        on('btn-eq-save-confirm', async () => {
          const inp = $('eq-custom-name-input');
          const name = String(inp?.value || '').trim().slice(0, 24);
          if (!name) {
            showToast('请先输入预设名称');
            return;
          }
          if (!Array.isArray(state.audioFx.customPresets)) state.audioFx.customPresets = [];
          const id = `p_${Date.now().toString(36)}`;
          const savedPeq = sanitizePeqBands(state.audioFx.peqBands);
          state.audioFx.customPresets.unshift({
            id,
            name,
            gains: (state.audioFx.eqGains || [0, 0, 0, 0, 0]).map((g) => Math.max(-12, Math.min(12, Number(g) || 0))),
            ...(savedPeq.length ? { peqBands: savedPeq } : {}),
            ...(Number(state.audioFx.eqPreampDb) ? { preampDb: Math.max(-24, Math.min(0, Number(state.audioFx.eqPreampDb))) } : {}),
            autoHeadroom: state.audioFx.eqAutoHeadroom !== false,
            correctionEnabled: state.audioFx.eqCorrectionEnabled !== false
          });
          state.audioFx.eqPreset = `user:${id}`;
          if (inp) inp.value = '';
          $('eq-save-row')?.classList.add('hidden');
          applyAudioFxUI();
          await saveAppState();
          showToast(`已保存预设「${name}」`);
        });
        on('btn-eq-toggle-io', () => {
          $('eq-io-panel')?.classList.toggle('hidden');
        });
        on('btn-eq-import-file', () => {
          $('eq-io-file-input')?.click();
        });
        on('eq-io-file-input', 'change', async (e) => {
          const file = e.target?.files?.[0];
          if (!file) return;
          try {
            const text = await file.text();
            const ta = $('eq-io-textarea');
            if (ta) ta.value = text;
            const res = parseEqImportText(text);
            if (!res.ok) {
              showToast(res.error || '导入失败');
              return;
            }
            const baseName = String(file.name || '').replace(/\.(txt|json)$/i, '').trim().slice(0, 24);
            if (res.format === 'apo' && baseName) res.name = baseName;
            if (!Array.isArray(state.audioFx.customPresets)) state.audioFx.customPresets = [];
            const id = `p_${Date.now().toString(36)}`;
            state.audioFx.customPresets.unshift({
              id,
              name: res.name,
              gains: [...res.tone5Gains],
              ...(res.peqBands.length ? { peqBands: sanitizePeqBands(res.peqBands) } : {}),
              ...(res.preampDb ? { preampDb: res.preampDb } : {}),
              autoHeadroom: res.autoHeadroom !== false,
              correctionEnabled: res.correctionEnabled !== false
            });
            state.audioFx.eqGains = [...res.tone5Gains];
            state.audioFx.peqBands = sanitizePeqBands(res.peqBands);
            state.audioFx.eqPreampDb = res.preampDb;
            state.audioFx.eqAutoHeadroom = res.autoHeadroom !== false;
            state.audioFx.eqCorrectionEnabled = res.correctionEnabled !== false;
            if (res.peqBands.length) state.audioFx.eqProExpanded = true;
            state.audioFx.eqPreset = `user:${id}`;
            state.audioFx.eqEnabled = true;
            eqAbBypassActive = false;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
            await saveAppState();
            const warnSuffix = res.warnings?.length ? `（${res.warnings[0]}）` : '';
            showToast(`已导入「${res.name}」${res.peqBands.length ? ` · ${res.peqBands.length} 段 PEQ` : ''}${warnSuffix}`);
          } catch {
            showToast('读取 EQ 文件失败');
          } finally {
            if (e.target) e.target.value = '';
          }
        });
        on('btn-eq-export-json', async () => {
          const obj = buildFengEqV2ExportObject(state.audioFx, $('eq-current-preset-label')?.textContent || 'FENG EQ');
          const payload = JSON.stringify(obj, null, 2);
          const ta = $('eq-io-textarea');
          if (ta) ta.value = payload;
          try {
            if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(payload);
            showToast('已导出 FENG EQ v2 JSON 并复制到剪贴板');
          } catch {
            showToast('已导出 FENG EQ v2 JSON，请手动复制');
          }
        });
        on('btn-eq-import-json', async () => {
          const raw = String($('eq-io-textarea')?.value || '').trim();
          const res = parseEqImportText(raw);
          if (!res.ok) {
            showToast(res.error || '导入失败');
            return;
          }
          if (!Array.isArray(state.audioFx.customPresets)) state.audioFx.customPresets = [];
          const id = `p_${Date.now().toString(36)}`;
          state.audioFx.customPresets.unshift({
            id,
            name: res.name,
            gains: [...res.tone5Gains],
            ...(res.peqBands.length ? { peqBands: sanitizePeqBands(res.peqBands) } : {}),
            ...(res.preampDb ? { preampDb: res.preampDb } : {}),
            autoHeadroom: res.autoHeadroom !== false,
            correctionEnabled: res.correctionEnabled !== false
          });
          state.audioFx.eqGains = [...res.tone5Gains];
          state.audioFx.peqBands = sanitizePeqBands(res.peqBands);
          state.audioFx.eqPreampDb = res.preampDb;
          state.audioFx.eqAutoHeadroom = res.autoHeadroom !== false;
          state.audioFx.eqCorrectionEnabled = res.correctionEnabled !== false;
          if (res.peqBands.length) state.audioFx.eqProExpanded = true;
          state.audioFx.eqPreset = `user:${id}`;
          state.audioFx.eqEnabled = true;
          eqAbBypassActive = false;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          await saveAppState();
          const warnSuffix = res.warnings?.length ? `（${res.warnings[0]}）` : '';
          showToast(`已导入「${res.name}」${res.peqBands.length ? ` · ${res.peqBands.length} 段 PEQ` : ''}${warnSuffix}`);
        });
        on('btn-fx-loudness-toggle', async () => {
          state.audioFx.loudnessEnabled = !state.audioFx.loudnessEnabled;
          audioFxRuntime.loudnessGain =
            state.audioFx.loudnessEnabled && state.currentTrackId && Number.isFinite(state.trackLoudness[state.currentTrackId])
              ? state.trackLoudness[state.currentTrackId]
              : 1;
          applyMasterGain(0.15);
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.loudnessEnabled ? '已开启响度均衡' : '已关闭响度均衡');
        });

        // Gapless playback, Auto cross-source fallback, Bilingual lyrics toggle, Offline LRU cache & View switcher (bound once!)
        on('btn-fx-gapless-toggle', async () => {
          state.audioFx.gaplessEnabled = state.audioFx.gaplessEnabled === false ? true : false;
          if (state.audioFx.gaplessEnabled) {
            if (state.audioFx.transitionMode === 'off') state.audioFx.transitionMode = 'gapless';
          } else if (state.audioFx.transitionMode === 'gapless' || state.audioFx.transitionMode === 'smart') {
            state.audioFx.transitionMode = state.audioFx.fadeEnabled && state.audioFx.fadeSecs > 0 ? 'fixed' : 'off';
          }
          syncNativeAudioFxToIos(0.05);
          if (state.audioFx.gaplessEnabled) syncNativeNextUp();
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.gaplessEnabled ? '已开启无缝播放（Gapless）' : '已关闭无缝播放');
        });
        on('btn-lyric-trans-toggle', async (e) => {
          e.stopPropagation();
          closeNpTopLeftFan();
          const hasTrans = state.parsedLyrics.some((x) => Boolean(x.trans));
          const hasRoma = state.parsedLyrics.some((x) => Boolean(x.roma));
          if (!hasTrans && !hasRoma) {
            showToast('当前歌曲暂无双语翻译或音译歌词');
            return;
          }
          const cur = state.diy.lyricTransMode || 'trans';
          if (cur === 'trans') state.diy.lyricTransMode = hasRoma ? 'roma' : 'off';
          else if (cur === 'roma') state.diy.lyricTransMode = 'off';
          else state.diy.lyricTransMode = hasTrans ? 'trans' : (hasRoma ? 'roma' : 'off');
          renderLyricsList();
          await saveAppState();
          const modeLabel = state.diy.lyricTransMode === 'off' ? '已关闭翻译' : (state.diy.lyricTransMode === 'roma' ? '已切换音译歌词' : '已开启翻译歌词');
          showToast(modeLabel);
        });
        document.querySelectorAll('.lib-view-opt-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const rawV = btn.dataset.libView;
            const nextView = rawV === 'canvas' ? 'canvas' : rawV === 'coverflow' ? 'coverflow' : 'list';
            if (state.libViewMode !== nextView) {
              if (state.libViewMode === 'canvas') {
                if (typeof closeCanvasSearchCapsule === 'function') closeCanvasSearchCapsule();
                state.canvasSpineCollapsed = false;
              } else if (state.libViewMode === 'coverflow') {
                if (typeof closeCoverFlowSearch === 'function') closeCoverFlowSearch();
                if (typeof closeCoverFlowRadialFans === 'function') closeCoverFlowRadialFans();
                if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
              }
              state.libViewMode = nextView;
              state.dockCollapsed = false;
              await saveAppState();
            }
            closeAllBottomSheets();
            setLibraryTab(state.libTab || 'songs');
            showToast(
              nextView === 'canvas' ? '已切换至无界海报画布' :
              nextView === 'coverflow' ? '已切换至 iPod 音乐流' : '已切换至列表视图'
            );
          });
        });

        // Playback Dynamic Visual Effects Options
        document.querySelectorAll('.effect-opt-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playerEffect = btn.dataset.effect;
            updatePlayerEffectButtons();
            await saveAppState();
            const label = btn.textContent.trim();
            showToast(state.diy.playerEffect === 'off' ? '已关闭播放动态特效' : `播放特效已切换为：${label}`);
          });
        });

        on('btn-settings-edit-meta', () => {
          if (!state.currentTrackId) return showToast('当前未在播放歌曲');
          openEditMetaModal(state.currentTrackId);
        });
        on('btn-settings-edit-lrc', () => {
          if (!state.currentTrackId) return showToast('当前未在播放歌曲');
          openEditLrcModal(state.currentTrackId);
        });

        // Track Action Sheet (··· Menu)
        on('btn-sheet-play-next', () => {
          const tid = state.actionTargetTrackId;
          if (!tid) return;
          if (tid === state.currentTrackId) {
            closeAllBottomSheets();
            showToast('该歌曲正在播放中');
            return;
          }
          state.queue = state.queue.filter((id) => id !== tid);
          const curIdx = state.queue.indexOf(state.currentTrackId);
          state.queue.splice(curIdx >= 0 ? curIdx + 1 : 0, 0, tid);
          if (state.playMode === 'shuffle') {
            syncShuffleBag(state.currentTrackId);
            state.shuffleBag = [tid, ...state.shuffleBag.filter((id) => id !== tid)];
            state.shuffleBagPlayed = state.shuffleBagPlayed.filter((id) => id !== tid);
            state.shuffleBagSignature = state.queue.join(',');
          }
          closeAllBottomSheets();
          saveAppState();
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          renderQueue();
          showToast('已加入下一首播放');
        });
        on('btn-sheet-toggle-fav', async () => {
          if (!state.actionTargetTrackId) return;
          await toggleFavoriteTrack(state.actionTargetTrackId);
          closeAllBottomSheets();
        });
        on('btn-sheet-add-playlist', () => {
          if (state.actionTargetTrackId) openPickPlaylistSheet(state.actionTargetTrackId);
        });
        on('btn-sheet-edit-meta', () => {
          if (state.actionTargetTrackId) openEditMetaModal(state.actionTargetTrackId);
        });
        on('btn-sheet-edit-lrc', () => {
          if (state.actionTargetTrackId) openEditLrcModal(state.actionTargetTrackId);
        });
        on('btn-sheet-rescan', async () => {
          const tid = state.actionTargetTrackId;
          closeAllBottomSheets();
          if (tid) await rescanTracksMetadata(tid);
        });
        on('btn-sheet-delete-track', async () => {
          const tid = state.actionTargetTrackId;
          if (!tid) return;
          if (state.deleteConfirmTrackId !== tid) {
            state.deleteConfirmTrackId = tid;
            $('btn-sheet-delete-label').textContent = '再次点击确认永久删除';
            clearTimeout(state.deleteConfirmTimer);
            state.deleteConfirmTimer = setTimeout(resetDeleteConfirm, 3500);
            return;
          }
          await handleDeleteTrackById(tid);
        });

        // Queue Clear & Pick Playlist New
        on('btn-queue-clear', () => {
          state.queue = state.currentTrackId ? [state.currentTrackId] : [];
          state.queueContext = { type: 'custom', id: '', label: '自定义队列' };
          state.shuffleBag = [];
          state.shuffleBagPlayed = state.currentTrackId ? [state.currentTrackId] : [];
          state.shuffleBagSignature = state.queue.join(',');
          if (typeof playbackQueueEpoch === 'number') playbackQueueEpoch++;
          if (hasOnlineSources() && typeof OnlineBridge.onPlaybackQueueChanged === 'function') {
            OnlineBridge.onPlaybackQueueChanged(state.queueContext, state.queue);
          }
          saveAppState();
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          renderQueue();
          showToast('已清空其余待播列表');
        });
        on('btn-pick-playlist-new', () => {
          const ids = state.actionTargetTrackIds?.length ? state.actionTargetTrackIds : state.actionTargetTrackId;
          openPlaylistNameModal('create', ids);
        });

        // Edit Metadata & Cover Modal
        on('btn-edit-meta-cover', () => $('track-cover-input').click());
        on('track-cover-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            $('edit-meta-cover-preview').src = reader.result;
            $('edit-meta-cover-preview').dataset.pendingCover = reader.result;
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-edit-meta-cancel', closeAllBottomSheets);
        on('btn-edit-meta-save', async () => {
          const tid = state.actionTargetTrackId;
          if (!tid) return;
          const pendingCover = $('edit-meta-cover-preview').dataset.pendingCover;
          const existing = state.customMeta[tid] || {};
          const newMeta = {
            title: $('input-meta-title').value.trim() || existing.title,
            artist: $('input-meta-artist').value.trim() || existing.artist,
            album: $('input-meta-album').value.trim() || existing.album,
            cover: pendingCover || existing.cover || ''
          };
          const saved = await commitLibraryChange(tx => {
            const customMeta = { ...state.customMeta, [tid]: newMeta };
            const nextModel = { ...state, customMeta };
            const kvStore = tx.objectStore('kv');
            kvStore.put(buildAppStatePayload(nextModel));
            if (typeof writeAppStateToStore === 'function') writeAppStateToStore(kvStore, nextModel);
          }, () => { state.customMeta[tid] = newMeta; });
          if (!saved) return showToast('歌曲信息未保存，请检查存储空间后重试');
          closeAllBottomSheets();
          renderLibrary();
          if (state.currentTrackId === tid) {
            await loadTrack(tid, state.isPlaying, audio.currentTime || 0);
          }
          showToast('歌曲信息已保存');
        });

        // Edit LRC Modal
        on('btn-edit-lrc-cancel', closeAllBottomSheets);
        on('btn-edit-lrc-save', async () => {
          const tid = state.actionTargetTrackId || state.currentTrackId;
          if (!tid) return;
          const newLrc = $('textarea-edit-lrc').value;
          const rawTrk = state.tracks.find(t => t.id === tid);
          const saved = await commitLibraryChange(tx => {
            if (rawTrk && !rawTrk.isRemote && !isCloudSourceTrack(rawTrk)) {
              tx.objectStore('tracks').put(toStorableTrackRecord({ ...rawTrk, lrc: newLrc }));
            }
            const customLyrics = { ...state.customLyrics, [tid]: newLrc };
            const nextModel = { ...state, customLyrics };
            const kvStore = tx.objectStore('kv');
            kvStore.put(buildAppStatePayload(nextModel));
            if (typeof writeAppStateToStore === 'function') writeAppStateToStore(kvStore, nextModel);
          }, () => {
            state.customLyrics[tid] = newLrc;
            if (rawTrk) rawTrk.lrc = newLrc;
          });
          if (!saved) return showToast('歌词未保存，请检查存储空间后重试');
          closeAllBottomSheets();
          if (state.currentTrackId === tid) {
            state.parsedLyrics = parseLrcText(newLrc);
            renderLyricsList();
          }
          showToast('LRC 歌词已保存');
        });

        // Poster Modal
        on('btn-poster-close', closeAllBottomSheets);
        document.querySelectorAll('.poster-theme-btn').forEach((btn) => {
          on(btn, 'click', () => generateLyricPoster(btn.dataset.posterTheme));
        });

        // Daily Fortune Modal
        on('btn-fortune-close', closeAllBottomSheets);
        on('btn-fortune-redraw', () => openDailyFortuneModal(true, state.fortuneScopePlaylistId));
        on('btn-fortune-add-pl', () => {
          if (state.fortuneTrackId) openPickPlaylistSheet(state.fortuneTrackId);
        });
        on('btn-fortune-play', async () => {
          const kind = state.fortuneKind || 'song';
          const tid = state.fortuneTrackId;
          const albName = state.fortuneAlbumName;
          const artName = state.fortuneArtistName;
          closeAllBottomSheets();
          if (kind === 'album' && albName) {
            openGroupDetail('album', albName);
          } else if (kind === 'artist' && artName) {
            openGroupDetail('artist', artName);
          } else if (tid) {
            await loadTrack(tid, true);
          }
        });

        // Backup & Guide Modal
        on('btn-copy-songs-json', () => {
          const text = $('songs-json-template').textContent;
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          showToast('已复制 songs.json 模板');
        });
        BackupSpace.init();

        // Global Theme Mode Segmented Liquid Glass Control (Follow System / Light / Dark)
        const applyGlobalThemeModeChoice = async (nextMode) => {
          const mode = typeof normalizeAppThemeMode === 'function' ? normalizeAppThemeMode(nextMode) : 'system';
          const prev = typeof getAppThemeMode === 'function' ? getAppThemeMode() : 'system';
          state.diy.themeMode = mode;
          if (typeof applyAppThemeMode === 'function') {
            applyAppThemeMode({ animateSwitch: true, animateIcon: true, forceNative: true });
          }
          if (typeof applyDiySettings === 'function') {
            const appearanceSummaryEl = $('diy-appearance-summary');
            if (appearanceSummaryEl) {
              const accentModeNow = typeof getGlobalAccentMode === 'function' ? getGlobalAccentMode(state.diy) : 'glass';
              const accentLbl = accentModeNow === 'cover' ? '跟随封面' : accentModeNow === 'ice' ? '经典冰蓝' : '液态玻璃';
              const themeLbl = mode === 'light' ? '浅色' : mode === 'dark' ? '深色' : '自动';
              const orientLbl = state.diy.orientationMode === 'portrait' ? '竖屏' : state.diy.orientationMode === 'landscape' ? '横屏' : '';
              appearanceSummaryEl.textContent = orientLbl ? `${themeLbl} · ${orientLbl}` : `${themeLbl} · ${accentLbl}`;
            }
          }
          await saveAppState();
          if (prev !== mode) {
            showToast(mode === 'light' ? '已切换为浅色主题' : mode === 'dark' ? '已切换为深色主题' : '已切换为跟随系统主题');
          }
        };
        document.querySelectorAll('.diy-theme-tab-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            await applyGlobalThemeModeChoice(btn.dataset.themeMode || 'system');
          });
        });
        const themeRailEl = $('diy-theme-tabs');
        if (themeRailEl) {
          on(themeRailEl, 'keydown', async (e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const order = ['system', 'light', 'dark'];
            const cur = typeof getAppThemeMode === 'function' ? getAppThemeMode() : 'system';
            const idx = Math.max(0, order.indexOf(cur));
            const next = order[(idx + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
            await applyGlobalThemeModeChoice(next);
            const targetBtn = themeRailEl.querySelector(`.diy-theme-tab-btn[data-theme-mode="${next}"]`);
            if (targetBtn && typeof targetBtn.focus === 'function') targetBtn.focus();
          });
        }
        // Re-sync system theme when returning to foreground & pause decorative animations while hidden
        const syncDocVisibilityAndTheme = () => {
          if (document.body) document.body.classList.toggle('is-doc-hidden', Boolean(document.hidden));
          if (!document.hidden && typeof applyAppThemeMode === 'function') {
            if (typeof getAppThemeMode === 'function' && getAppThemeMode() === 'system') {
              applyAppThemeMode({ animateSwitch: false, animateIcon: false, forceNative: true });
            } else if (typeof syncNativeAppearanceTheme === 'function') {
              syncNativeAppearanceTheme(true);
            }
          }
        };
        document.addEventListener('visibilitychange', syncDocVisibilityAndTheme);
        window.addEventListener('pageshow', syncDocVisibilityAndTheme);

        // Screen Orientation Lock Controls (Auto / Portrait / Landscape Liquid Glass Dock)
        const applyOrientationModeChoice = async (nextMode) => {
          const mode = (nextMode === 'portrait' || nextMode === 'landscape') ? nextMode : 'auto';
          state.diy.orientationMode = mode;
          applyNativeOrientationMode(mode, true);
          applyDiySettings();
          await saveAppState();
          const label = mode === 'portrait' ? '已锁定竖屏模式' : mode === 'landscape' ? '已锁定横屏模式' : '已切换为自动识别方向';
          showToast(label);
        };
        document.querySelectorAll('.diy-orient-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            await applyOrientationModeChoice(btn.dataset.orientMode || 'auto');
          });
        });
        const orientRailEl = $('diy-orient-tabs');
        if (orientRailEl) {
          on(orientRailEl, 'keydown', async (e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const order = ['auto', 'portrait', 'landscape'];
            const cur = state.diy.orientationMode || 'auto';
            const idx = Math.max(0, order.indexOf(cur));
            const next = order[(idx + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
            await applyOrientationModeChoice(next);
            const targetBtn = orientRailEl.querySelector(`.diy-orient-btn[data-orient-mode="${next}"]`);
            if (targetBtn && typeof targetBtn.focus === 'function') targetBtn.focus();
          });
        }

        // Settings Hub -> Dedicated Secondary Full-Screen Subpages
        on('btn-settings-open-appearance', () => switchView('settings-appearance'));
        on('btn-open-lyrics-settings', () => switchView('settings-lyrics'));
        on('btn-settings-open-playback', () => switchView('settings-playback'));
        on('btn-settings-open-library', () => switchView('settings-library'));
        on('btn-settings-open-about', () => switchView('settings-about'));
        [
          ['appearance', 'settings-appearance-scroll', 'view-settings-appearance'],
          ['lyrics', 'settings-lyrics-scroll', 'view-settings-lyrics'],
          ['playback', 'settings-playback-scroll', 'view-settings-playback'],
          ['library', 'settings-library-scroll', 'view-settings-library'],
          ['about', 'settings-about-scroll', 'view-settings-about']
        ].forEach(([slug, scrollId, viewId]) => {
          on(`btn-settings-${slug}-back`, () => switchView('diy', true));
          on(`btn-settings-${slug}-back-compact`, () => switchView('diy', true));
          on(`btn-settings-${slug}-scroll-top`, () => {
            const sc = $(scrollId);
            if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' });
          });
          const scEl = $(scrollId);
          if (scEl) {
            let rafPending = false;
            on(scEl, 'scroll', () => {
              if (rafPending) return;
              rafPending = true;
              requestAnimationFrame(() => {
                rafPending = false;
                const v = $(viewId);
                if (!v) return;
                if (scEl.scrollTop > 44) v.classList.add('is-scrolled');
                else if (scEl.scrollTop < 18) v.classList.remove('is-scrolled');
              });
            }, { passive: true });
          }
        });
        const applyGlobalAccentModeChoice = async (nextMode) => {
          const mode = (nextMode === 'cover' || nextMode === 'ice') ? nextMode : 'glass';
          state.diy.accentMode = mode;
          state.diy.dynamicAccent = mode === 'cover';
          applyDiySettings();
          await saveAppState();
          showToast(
            mode === 'glass'
              ? '已切换为液态玻璃风格'
              : mode === 'cover'
              ? '已开启全局封面动态染色'
              : '已切换为经典冰蓝高亮'
          );
        };
        const androidSettings = $('android-playback-settings');
        const androidBridge = window.FengAndroidBridge;
        if (androidSettings && typeof androidBridge?.keepPlayingAfterSwipe === 'function' &&
            typeof androidBridge.setKeepPlayingAfterSwipe === 'function') {
          const showSwipePreference = () => {
            const enabled = androidBridge.keepPlayingAfterSwipe();
            $('btn-android-keep-playing').setAttribute('aria-checked', String(enabled));
            $('android-keep-playing-status').textContent = enabled ? '已开启' : '已关闭';
            $('android-keep-playing-description').textContent = enabled
              ? '从最近任务划掉应用后，仍可在通知栏控制播放。'
              : '从最近任务划掉应用时，停止播放并记住进度。';
          };
          showSwipePreference();
          androidSettings.classList.remove('hidden');
          on('btn-android-keep-playing', () => {
            androidBridge.setKeepPlayingAfterSwipe(!androidBridge.keepPlayingAfterSwipe());
            showSwipePreference();
          });
        }
        if (typeof UsbExclusiveUI !== 'undefined' && typeof UsbExclusiveUI.init === 'function') {
          UsbExclusiveUI.init();
        }
        on('btn-diy-haptics', () => {
          state.diy.buttonHaptics = state.diy.buttonHaptics === false;
          syncHapticsButton();
          triggerHaptic();
          saveAppState();
        });
        on('btn-diy-dynamic-accent', async () => {
          const cur = typeof getGlobalAccentMode === 'function' ? getGlobalAccentMode(state.diy) : 'glass';
          const next = cur === 'glass' ? 'cover' : cur === 'cover' ? 'ice' : 'glass';
          await applyGlobalAccentModeChoice(next);
        });
        document.querySelectorAll('.diy-accent-mode-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            await applyGlobalAccentModeChoice(btn.dataset.accentMode || 'glass');
          });
        });
        const accentRailEl = $('diy-accent-tabs');
        if (accentRailEl) {
          on(accentRailEl, 'keydown', async (e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const order = ['glass', 'cover', 'ice'];
            const cur = typeof getGlobalAccentMode === 'function' ? getGlobalAccentMode(state.diy) : 'glass';
            const idx = Math.max(0, order.indexOf(cur));
            const next = order[(idx + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
            await applyGlobalAccentModeChoice(next);
            const targetBtn = accentRailEl.querySelector(`.diy-accent-mode-btn[data-accent-mode="${next}"]`);
            if (targetBtn && typeof targetBtn.focus === 'function') targetBtn.focus();
          });
        }
        on('btn-diy-home-upload', () => $('bg-home-input').click());
        on('bg-home-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            state.diy.homeBgUrl = reader.result;
            await dbPut('kv', { key: 'homeBgDataUrl', value: reader.result });
            applyDiySettings();
            showToast('主页背景壁纸已更新');
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-diy-home-reset', async () => {
          state.diy.homeBgUrl = '';
          await dbDelete('kv', 'homeBgDataUrl');
          applyDiySettings();
          showToast('已恢复默认动态流光背景');
        });
        on('btn-diy-home-land-upload', () => $('bg-home-landscape-input').click());
        on('bg-home-landscape-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            state.diy.homeBgLandscapeUrl = reader.result;
            await dbPut('kv', { key: 'homeBgLandscapeDataUrl', value: reader.result });
            applyDiySettings();
            showToast('横屏主页壁纸已更新');
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-diy-home-land-reset', async () => {
          state.diy.homeBgLandscapeUrl = '';
          await dbDelete('kv', 'homeBgLandscapeDataUrl');
          applyDiySettings();
          showToast('已清除横屏主页壁纸');
        });
        on('diy-home-dim', 'input', (e) => {
          state.diy.homeDim = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-home-dim', 'change', saveAppState);
        on('diy-home-blur', 'input', (e) => {
          state.diy.homeBlur = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-home-blur', 'change', saveAppState);

        document.querySelectorAll('.diy-player-bg-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playerBgMode = btn.dataset.playerBg;
            applyDiySettings();
            await saveAppState();
          });
        });
        on('btn-diy-player-upload', () => $('bg-player-input').click());
        on('bg-player-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            state.diy.playerBgUrl = reader.result;
            state.diy.playerBgMode = 'custom';
            await dbPut('kv', { key: 'playerBgDataUrl', value: reader.result });
            await saveAppState();
            applyDiySettings();
            showToast('播放页自定义壁纸已更新');
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-diy-player-reset', async () => {
          state.diy.playerBgUrl = '';
          if (!state.diy.playerBgLandscapeUrl && state.diy.playerBgMode === 'custom') state.diy.playerBgMode = 'aurora';
          await dbDelete('kv', 'playerBgDataUrl');
          await saveAppState();
          applyDiySettings();
          showToast('已清除播放页竖屏图片');
        });
        on('btn-diy-player-land-upload', () => $('bg-player-landscape-input').click());
        on('bg-player-landscape-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            state.diy.playerBgLandscapeUrl = reader.result;
            state.diy.playerBgMode = 'custom';
            await dbPut('kv', { key: 'playerBgLandscapeDataUrl', value: reader.result });
            await saveAppState();
            applyDiySettings();
            showToast('横屏播放页壁纸已更新');
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-diy-player-land-reset', async () => {
          state.diy.playerBgLandscapeUrl = '';
          if (!state.diy.playerBgUrl && state.diy.playerBgMode === 'custom') state.diy.playerBgMode = 'aurora';
          await dbDelete('kv', 'playerBgLandscapeDataUrl');
          await saveAppState();
          applyDiySettings();
          showToast('已清除横屏播放页壁纸');
        });

        // Landscape Stage Lyrics controls & settings toggle
        on('btn-np-stage-lyrics', async () => {
          state.diy.landscapeStageLyrics = !(state.diy.landscapeStageLyrics !== false);
          state.stageLyricsForceList = false;
          applyDiySettings();
          syncLandscapeStageMode();
          await saveAppState();
          showToast(state.diy.landscapeStageLyrics ? '已开启横屏巨幕单句歌词' : '已关闭横屏巨幕单句歌词');
        });
        on('dock-landscape-np', (e) => {
          e.stopPropagation();
          if (state.currentTrackId) openNowPlaying();
          else showToast('当前暂无正在播放的歌曲');
        });
        on('btn-stage-collapse', (e) => {
          e.stopPropagation();
          closeNowPlaying();
        });
        on('btn-stage-settings', (e) => {
          e.stopPropagation();
          resetStageIdleTimer();
          openBottomSheet('sheet-np-settings');
        });
        on('btn-stage-to-cover', (e) => {
          e.stopPropagation();
          setNowPlayingTab('cover');
        });
        on('btn-stage-to-list', (e) => {
          e.stopPropagation();
          state.stageLyricsManualOpen = false;
          state.stageLyricsForceList = true;
          syncLandscapeStageMode();
        });
        on('btn-lyrics-to-stage', (e) => {
          e.stopPropagation();
          closeNpTopLeftFan();
          if (currentNpTabName !== 'lyrics') setNowPlayingTab('lyrics');
          state.stageLyricsManualOpen = true;
          state.stageLyricsForceList = false;
          syncLandscapeStageMode();
        });
        on('btn-stage-prev', (e) => {
          e.stopPropagation();
          resetStageIdleTimer();
          playPrev();
        });
        on('btn-stage-play', (e) => {
          e.stopPropagation();
          resetStageIdleTimer();
          togglePlayPause();
        });
        on('btn-stage-next', (e) => {
          e.stopPropagation();
          resetStageIdleTimer();
          playNext(true);
        });
        const stageEl = $('np-landscape-stage');
        if (stageEl) {
          stageEl.addEventListener('pointerdown', () => resetStageIdleTimer(), { passive: true });
          stageEl.addEventListener('pointermove', () => resetStageIdleTimer(), { passive: true });
        }
        on('diy-player-dim', 'input', (e) => {
          state.diy.playerDim = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-player-dim', 'change', saveAppState);
        on('diy-player-blur', 'input', (e) => {
          state.diy.playerBlur = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-player-blur', 'change', saveAppState);

        document.querySelectorAll('.diy-cover-style-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.coverStyle = btn.dataset.coverStyle;
            if (state.diy.coverStyle === 'motion' && typeof requestMotionGyroPermissionIfNeeded === 'function') {
              requestMotionGyroPermissionIfNeeded();
            }
            applyDiySettings();
            await saveAppState();
          });
        });



        on('diy-lyric-size', 'input', (e) => {
          state.diy.lyricFontSize = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-lyric-size', 'change', saveAppState);

        on('btn-scan-music-android', () => {
          if (hasAndroidFolderBridge()) {
            closeAllBottomSheets();
            triggerAndroidUnifiedScan();
          } else {
            closeAllBottomSheets();
            showToast('请在安卓客户端中使用「扫描音乐」');
          }
        });

        // Playlist Card Layout / Size / Shape Controls
        on('btn-playlist-layout-settings', () => {
          applyPlaylistLayoutUI();
          OnlineBridge.preparePlaylistRecovery?.();
          openBottomSheet('sheet-playlist-layout');
        });
        document.querySelectorAll('.pl-layout-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playlistLayout = btn.dataset.plLayout;
            renderPlaylists();
            await saveAppState();
          });
        });
        document.querySelectorAll('.pl-size-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playlistCardSize = btn.dataset.plSize;
            renderPlaylists();
            await saveAppState();
          });
        });
        document.querySelectorAll('.pl-shape-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playlistCardShape = btn.dataset.plShape;
            renderPlaylists();
            await saveAppState();
          });
        });

        // Edit Playlist Name & Custom Cover Modal
        on('btn-edit-pl-cover', () => $('playlist-cover-input').click());
        on('playlist-cover-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const url = URL.createObjectURL(file);
          const img = new Image();
          img.onload = () => {
            const maxDim = 360;
            let w = img.naturalWidth || 360;
            let h = img.naturalHeight || 360;
            if (w > maxDim || h > maxDim) {
              const ratio = Math.min(maxDim / w, maxDim / h);
              w = Math.round(w * ratio);
              h = Math.round(h * ratio);
            }
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            c.getContext('2d').drawImage(img, 0, 0, w, h);
            const dataUrl = c.toDataURL('image/jpeg', 0.8);
            URL.revokeObjectURL(url);
            $('edit-pl-cover-preview').src = dataUrl;
            $('edit-pl-cover-preview').dataset.pendingCover = dataUrl;
          };
          img.onerror = () => URL.revokeObjectURL(url);
          img.src = url;
          e.target.value = '';
        });
        on('btn-edit-pl-cover-reset', () => {
          $('edit-pl-cover-preview').src = DEFAULT_APP_COVER;
          $('edit-pl-cover-preview').dataset.pendingCover = '';
        });
        on('btn-edit-pl-cancel', closeAllBottomSheets);
        on('btn-edit-pl-delete', async () => {
          const plId = state.editingPlaylistId;
          const idx = state.playlists.findIndex((p) => p.id === plId);
          if (idx === -1) return;
          if (state.editPlDeleteConfirmId !== plId) {
            state.editPlDeleteConfirmId = plId;
            const lbl = $('btn-edit-pl-delete-label');
            if (lbl) lbl.textContent = '确认删除';
            showToast('再次点击右上角「确认删除」以移除该歌单');
            return;
          }
          const name = state.playlists[idx].name;
          state.playlists.splice(idx, 1);
          state.editPlDeleteConfirmId = null;
          await saveAppState();
          updateSidebarBadges();
          closeAllBottomSheets();
          if (state.activeView === 'playlist-detail' && state.activePlaylistId === plId) {
            switchView('playlists');
          } else {
            renderPlaylists();
          }
          showToast(`已删除歌单「${name}」`);
        });
        on('btn-edit-pl-save', async () => {
          const pl = state.playlists.find((p) => p.id === state.editingPlaylistId);
          if (!pl) return;
          const nextName = $('input-edit-pl-name').value.trim();
          if (!nextName) return showToast('请输入歌单名称');
          pl.name = nextName;
          const pendingCover = $('edit-pl-cover-preview').dataset.pendingCover;
          if (pendingCover) pl.cover = pendingCover;
          else delete pl.cover;
          await saveAppState();
          closeAllBottomSheets();
          renderPlaylists();
          showToast('歌单信息已更新');
        });

        // Global Backdrop & Centered Modal Outside-Click & Escape Key
        on(modalBackdrop, 'click', closeAllBottomSheets);
        [
          'modal-select-songs',
          'modal-playlist-name',
          'modal-edit-meta',
          'modal-edit-lrc',
          'modal-poster',
          'modal-backup-guide',
          'modal-fortune',
          'modal-edit-playlist'
        ].forEach((modalId) => {
          const modalEl = $(modalId);
          on(modalEl, 'click', (e) => {
            if (e.target === modalEl) closeAllBottomSheets();
          });
        });
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            closeAllBottomSheets();
          }
        });

        syncMediaSessionHandlers();
      }

