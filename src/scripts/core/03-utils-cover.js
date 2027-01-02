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
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function sanitizeCoverUrl(raw, fallback = DEFAULT_APP_COVER) {
        const s = String(raw ?? '').trim();
        if (!s) return fallback;
        if (/^data:image\/(?:png|jpe?g|webp|gif|bmp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(s)) {
          const idx = s.indexOf(',');
          return s.slice(0, idx + 1) + s.slice(idx + 1).replace(/\s+/g, '');
        }
        if (/[\x00-\x20"'<>`\\]/.test(s)) return fallback;
        if (s.startsWith('./') || s.startsWith('/icon-512.png') || s.startsWith('icon-512.png')) return s;
        if (/^(?:https?|blob|capacitor|capacitor-file):\/\//i.test(s) || /^blob:https?:/i.test(s) || /^blob:capacitor:/i.test(s)) return s;
        return fallback;
      }

      function formatTime(sec) {
        if (!Number.isFinite(sec) || sec < 0) return '00:00';
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      }

      const DEFAULT_APP_COVER = './icon-512.png';
      const FENG_PIXEL_GOTHIC_LOGO_URI = './assets/logo-pixel-gothic.png';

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

        const lightStarInkRgb = hslToRgb(h1, isChromatic1 ? Math.min(0.68, Math.max(0.38, s1 * 0.92)) : 0.28, 0.36);
        rootStyle.setProperty('--dock-star-light-stroke', `rgba(${lightStarInkRgb.join(', ')}, 0.88)`);
        rootStyle.setProperty('--dock-star-light-min', `rgb(${lightStarInkRgb.join(', ')})`);
        if (typeof DockStarScrub !== 'undefined' && typeof DockStarScrub.refreshPalette === 'function') {
          DockStarScrub.refreshPalette();
        }
        if (typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.refreshBackdrop === 'function') {
          InteractiveRefractiveGlassLens.refreshBackdrop();
        }
        if (typeof queueZipperHandle !== 'undefined' && queueZipperHandle && typeof queueZipperHandle.syncFromScroll === 'function') {
          queueZipperHandle.syncFromScroll();
        }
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

      const AURORA_COLOR_CACHE_MAX = 64;
      const auroraColorCache = new Map();

      function auroraCacheKeyForUrl(url) {
        if (!url || typeof url !== 'string') return '';
        if (url.length <= 160) return url;
        return `${url.length}:${url.slice(0, 64)}:${url.slice(-48)}`;
      }

      function updateAuroraColorsFromCover(coverUrl) {
        const myToken = ++auroraExtractToken;
        if (!coverUrl || coverUrl === DEFAULT_APP_COVER) {
          resetAuroraColorsToDefault();
          return;
        }
        const cacheKey = auroraCacheKeyForUrl(coverUrl);
        if (cacheKey && auroraColorCache.has(cacheKey)) {
          const hit = auroraColorCache.get(cacheKey);
          auroraColorCache.delete(cacheKey);
          auroraColorCache.set(cacheKey, hit);
          setAuroraPaletteColors(hit[0], hit[1], hit[2]);
          return;
        }
        const rememberPalette = (c1, c2, c3) => {
          if (!cacheKey) return;
          auroraColorCache.set(cacheKey, [c1, c2, c3]);
          while (auroraColorCache.size > AURORA_COLOR_CACHE_MAX) {
            const oldest = auroraColorCache.keys().next().value;
            auroraColorCache.delete(oldest);
          }
        };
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
              const p1 = pick(samples[0]);
              const p2 = pick(samples[Math.floor(samples.length / 3)]);
              const p3 = pick(samples[Math.floor((samples.length * 2) / 3)]);
              rememberPalette(p1, p2, p3);
              setAuroraPaletteColors(p1, p2, p3);
            } else if (sumN > 0) {
              const ar = Math.round(sumR / sumN), ag = Math.round(sumG / sumN), ab = Math.round(sumB / sumN);
              const avg = `rgb(${ar}, ${ag}, ${ab})`;
              const deep = `rgb(${Math.max(18, Math.round(ar * 0.45))}, ${Math.max(18, Math.round(ag * 0.45))}, ${Math.max(18, Math.round(ab * 0.45))})`;
              rememberPalette(avg, deep, deep);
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

