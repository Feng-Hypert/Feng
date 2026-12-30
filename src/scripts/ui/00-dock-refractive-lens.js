      // =========================================================================
      // iOS 26 LIQUID GLASS UNIFIED REFRACTIVE RAIL ENGINE (4-Dock Shared)
      //
      // Supports independent destroyable instances for:
      // 1) Portrait bottom main Dock (X-axis, 4 icon+label tabs)
      // 2) Landscape right-side main Dock (Y-axis, 4 icon tabs)
      // 3) Library filter capsule (X-axis, 3 compact text tabs: 全部 / 专辑 / 歌手)
      // 4) Listening Stats capsule (X-axis, 3 compact text tabs: 总览 / 周报 / 月报)
      //
      // Optical refraction, closed-form damped springs, and dual-layer icon curl
      // mathematics adapted from MIT-licensed open-source projects (pure Vanilla JS,
      // zero React dependency):
      // - @zakisheriff/liquid-glass (MIT License, Copyright (c) 2026 Zaki Sheriff)
      //   https://github.com/zakisheriff/Liquid-Glass
      //   src/engine/refraction.ts, src/engine/spring.ts, src/engine/mirror.ts,
      //   src/components/GlassNav/GlassNav.tsx, src/components/internal/LiquidBar.tsx
      // - unzoid/liquid-glass curl optics (MIT License, Copyright (c) 2026 Glass HQ / unzoid / ktiays)
      // =========================================================================
      const InteractiveRefractiveGlassLens = (() => {
        const SVG_NS = 'http://www.w3.org/2000/svg';
        const LIFT_WIDTH_RATIO = 1.22;  // Main Dock lifted width ≈ 1.22x resting capsule width
        const LIFT_HEIGHT_RATIO = 1.13; // Main Dock lifted height ≈ 1.13x Dock height (overhangs outer edges)
        const MAGNIFY_ZOOM = 1.10;      // Main Dock center optical magnification (1.10x)
        const MAGNIFY_GAIN = 0.10;
        const COMPACT_WIDTH_RATIO = 1.18;
        const COMPACT_HEIGHT_RATIO = 1.18;
        const COMPACT_ZOOM = 1.08;
        const RELEASE_HANG_SEC = 0.095; // Consistent hold measured from pointer release (not pointerdown)
        const MIN_TAP_LIFT_SEC = 0.145; // Minimum lift duration so quick taps still feel tactile

        const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

        // Closed-form damped harmonic spring parameters (from @zakisheriff/liquid-glass spring.ts)
        function springFrom(response, dampingFraction) {
          const w = (2 * Math.PI) / response;
          return { stiffness: w * w, damping: 2 * dampingFraction * w };
        }

        const SPRINGS = {
          rise: springFrom(0.24, 0.88),
          fall: springFrom(0.32, 0.74),
          fade: springFrom(0.26, 0.96),
          follow: springFrom(0.14, 0.88),
          snap: springFrom(0.36, 0.74),
          surge: springFrom(0.32, 0.58)
        };

        function createSpring(initial = 0, cfg = SPRINGS.rise) {
          return {
            value: initial,
            target: initial,
            velocity: 0,
            k: cfg.stiffness,
            c: cfg.damping
          };
        }

        function tuneSpring(spring, cfg) {
          spring.k = cfg.stiffness;
          spring.c = cfg.damping;
        }

        // Exact analytical damped harmonic oscillator (supports stepSpring(s, dt) and stepSpring(s, target, dt))
        function stepSpring(spring, arg2, arg3) {
          let dtSec;
          if (typeof arg3 === 'number') {
            spring.target = arg2;
            dtSec = arg3;
          } else {
            dtSec = arg2;
          }
          const dt = clamp(Number(dtSec) || 0.016, 0.001, 0.25);
          const x = spring.value - spring.target;
          const v = spring.velocity;
          const half = spring.c / 2;
          const disc = half * half - spring.k;
          if (Math.abs(x) < 1e-4 && Math.abs(v) < 1e-3) {
            spring.value = spring.target;
            spring.velocity = 0;
            return true;
          }
          if (Math.abs(disc) < 1e-6) {
            const decay = Math.exp(-half * dt);
            const b = v + half * x;
            spring.value = spring.target + decay * (x + b * dt);
            spring.velocity = decay * (v - half * b * dt);
          } else if (disc > 0) {
            const root = Math.sqrt(disc);
            const r1 = -half + root;
            const r2 = -half - root;
            const a = (v - r2 * x) / (r1 - r2);
            const b = x - a;
            const e1 = Math.exp(r1 * dt);
            const e2 = Math.exp(r2 * dt);
            spring.value = spring.target + a * e1 + b * e2;
            spring.velocity = a * r1 * e1 + b * r2 * e2;
          } else {
            const w = Math.sqrt(-disc);
            const decay = Math.exp(-half * dt);
            const cos = Math.cos(w * dt);
            const sin = Math.sin(w * dt);
            spring.value = spring.target + decay * (x * cos + ((v + half * x) / w) * sin);
            spring.velocity = decay * (v * cos - ((half * v + spring.k * x) / w) * sin);
          }
          if (Math.abs(spring.value - spring.target) < 1e-4 && Math.abs(spring.velocity) < 1e-3) {
            spring.value = spring.target;
            spring.velocity = 0;
            return true;
          }
          return false;
        }

        function rubberband(offset, dimension, constant = 0.55) {
          const sign = Math.sign(offset);
          const x = Math.abs(offset);
          return sign * (1 - 1 / ((x * constant) / Math.max(1, dimension) + 1)) * dimension;
        }

        // Honest browser capability detection:
        // - Chromium / Android WebView supports live `backdrop-filter: url(#svg)` real background refraction.
        // - Legacy WebKit (iOS < 26 WKWebView) cannot run SVG backdrop-filter and tears moving SVG element filters;
        //   degrades cleanly to a dual-layer clipped magnifier + specular glass dome without claiming native parity.
        function canRefractBackdrop(uaOverride) {
          if (typeof window !== 'undefined' && window.__fengForceDockLensFallback) return false;
          const ua = typeof uaOverride === 'string'
            ? uaOverride
            : (typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '');
          return /Chrom(e|ium)\/|Edg\//.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
        }

        function filtersTearWhileMoving(uaOverride) {
          if (typeof window !== 'undefined' && window.__fengForceDockLensFallback) return true;
          const ua = typeof uaOverride === 'string'
            ? uaOverride
            : (typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '');
          const isWebKit = /AppleWebKit\//.test(ua) && !/Chrom(e|ium)\/|Edg\//.test(ua);
          if (!isWebKit) return false;
          return !(typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('anchor-name', '--lg'));
        }

        // Smooth convex flat-top meniscus bevel profile (Snell's law + strict in-box ceiling):
        // Enforces `d - s(d) * (1 + spread) >= 0` across all RGB channels so Chromium/Android WebView Skia
        // NEVER reads transparent (0,0,0,0) pixels outside [0..w, 0..h] (preventing top-left dark glitch blocks)
        // while still cleanly bending high-contrast edges & refracting the real outer backdrop across the lip.
        function bevelProfile(bezel, thickness, ior = 1.5, spread = 0.14) {
          const N = 256;
          const out = new Float32Array(N);
          const nRatio = 1 / Math.max(1.05, ior);
          const oobFactor = 0.94 / (1 + Math.max(0, spread));
          for (let i = 0; i < N; i++) {
            const t = i / (N - 1);
            const d = t * bezel;
            const q = 1 - t;
            const dome = 1 - Math.sqrt(Math.max(0, 1 - q * q));
            const slope = (q * q * q) / Math.max(0.08, Math.pow(1 - q * q * q * q * 0.92, 0.75));
            const incident = Math.atan(Math.min(2.2, slope));
            const refracted = Math.asin(Math.min(0.99, Math.sin(incident) * nRatio));
            const rawShift = (Math.tan(incident - refracted) * thickness * 0.64 + dome * thickness * 0.38) * Math.pow(1 - t, 0.32);
            out[i] = Math.min(rawShift, d * oobFactor);
          }
          return (distance) => {
            if (distance <= 0 || distance >= bezel) return 0;
            const f = (distance / bezel) * (N - 1);
            const i = Math.floor(f);
            const a = out[i];
            const b = out[Math.min(i + 1, N - 1)];
            return a + (b - a) * (f - i);
          };
        }

        // Restrained dual-layer active icon/label curl physics (adapted from unzoid/liquid-glass MIT & READ dock.frag):
        // Preserves a wide crystal-clear optical plateau (~78%) so straddling icons & Chinese labels stay crisp
        // with smooth edge curvature and zero over-twist or missing strokes.
        const CURL_SPLIT = 9.5;
        const CURL_DEEP = 5.0;
        const CURL_REACH = 14;

        function curlPull(d, short, scale = 1) {
          const falloff = (within, band) => {
            const t = clamp(within / band, 0, 1);
            return 1 - Math.sqrt(t * (2 - t));
          };
          const body = 0.042 * short * falloff(d, 0.12 * short);
          return (body + 2.4 * falloff(d + body, 6.5)) * scale;
        }

        function curlReach(d, x, pull, zoom, room) {
          if (d <= 0 || d >= CURL_REACH) return 0;
          const smooth = (t) => t * t * (3 - 2 * t);
          const fade = d < CURL_DEEP
            ? smooth(d / CURL_DEEP)
            : 1 - smooth((d - CURL_DEEP) / (CURL_REACH - CURL_DEEP));
          return Math.min((Math.abs(x) * (zoom - 1) + CURL_DEEP - 1) * 0.36 * fade, Math.max(0, d + pull + room));
        }

        function curlRay(px, py, hw, hh, ray, dispersion, zoom, room, curlScale = 1) {
          const r = Math.min(hw, hh);
          const field = (x, y) => {
            const vx = x - clamp(x, r - hw, hw - r);
            const vy = y - clamp(y, r - hh, hh - r);
            const l = Math.hypot(vx, vy);
            return l > 1e-4 ? [vx / l, vy / l, r - l] : [0, -1, r];
          };
          const [nx, ny, d] = field(px, py);
          if (d < 0) return [0, 0];
          let ox = 0;
          let oy = 0;
          if (ray && d < CURL_SPLIT) {
            const k = ray * dispersion * 0.85 * curlScale * (1 - d / CURL_SPLIT) * ((2 * r) / 57);
            ox = (-0.2588 * nx + 0.9659 * ny) * k;
            oy = (0.9659 * nx + 0.2588 * ny) * k;
          }
          const [mx, my, e] = field(px + ox, py + oy);
          const pull = e > 0 ? curlPull(e, 2 * r, curlScale) : 0;
          return [ox - mx * pull + mx * Math.abs(mx) * curlReach(e, px, pull, zoom, room) * curlScale, oy - my * pull];
        }

        // ---------- Per-Shape SVG Optical Filter Baker (Strict userSpaceOnUse Alignment) ----------
        let svgDefs = null;
        let filterCounter = 0;
        const bakeCache = new Map();

        function svgEl(name, attrs) {
          const n = document.createElementNS(SVG_NS, name);
          for (const k in attrs) n.setAttribute(k, String(attrs[k]));
          return n;
        }

        function ensureDefs() {
          if (svgDefs && svgDefs.isConnected) return svgDefs;
          if (typeof document === 'undefined' || typeof document.createElementNS !== 'function' || !document.body) return null;
          const root = svgEl('svg', { width: 0, height: 0, 'aria-hidden': 'true', 'data-feng-glass-defs': '' });
          root.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
          svgDefs = svgEl('defs', {});
          root.appendChild(svgDefs);
          document.body.appendChild(root);
          return svgDefs;
        }

        function fillPixels(image, r, g, b, a) {
          const word = new Uint32Array(new Uint8ClampedArray([r, g, b, a]).buffer)[0];
          new Uint32Array(image.data.buffer, image.data.byteOffset, image.data.length / 4).fill(word);
        }

        function bakeLensOptics(width, height, opts = {}) {
          if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
          const w = Math.max(24, Math.round(width));
          const h = Math.max(20, Math.round(height));
          const r = Math.min(w, h) * 0.5;
          const zoom = opts.zoom ?? MAGNIFY_ZOOM;
          const dispersion = opts.dispersion ?? 0.92;
          const curlScale = opts.curlScale ?? 1.0;
          const bezel = opts.bezel ?? Math.round(Math.min(w, h) * 0.24);
          const thickness = opts.thickness ?? Math.round(Math.min(w, h) * 0.32);
          const ior = opts.ior ?? 1.50;
          const density = Math.min(Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1), 2);
          const key = `${w}|${h}|${density.toFixed(2)}|${zoom.toFixed(3)}|${dispersion.toFixed(2)}|${curlScale.toFixed(2)}|${bezel}|${thickness}|${ior.toFixed(2)}`;
          if (bakeCache.has(key)) return bakeCache.get(key);

          const canvas = document.createElement('canvas');
          const ctx = canvas && typeof canvas.getContext === 'function'
            ? canvas.getContext('2d', { willReadFrequently: true })
            : null;
          const defs = ensureDefs();
          if (!ctx || typeof ctx.createImageData !== 'function' || typeof canvas.toDataURL !== 'function' || !defs) {
            return null;
          }

          const cw = Math.max(2, Math.ceil(w * density));
          const ch = Math.max(2, Math.ceil(h * density));
          canvas.width = cw;
          canvas.height = ch;

          const hw = w / 2;
          const hh = h / 2;
          const px1 = 1 / density;
          const spread = 0.14 * dispersion;
          const shiftFn = bevelProfile(bezel, thickness, ior, spread);
          const magnify = 1 - 1 / Math.max(0.5, zoom);

          const bgDx = new Float32Array(cw * ch);
          const bgDy = new Float32Array(cw * ch);
          const rimA = new Float32Array(cw * ch);
          const insideA = new Float32Array(cw * ch);
          const softZone = new Float32Array(cw * ch);
          let bgMax = 0.0001;

          const iconGdx = new Float32Array(cw * ch);
          const iconGdy = new Float32Array(cw * ch);
          const iconRdx = new Float32Array(cw * ch);
          const iconRdy = new Float32Array(cw * ch);
          const iconBdx = new Float32Array(cw * ch);
          const iconBdy = new Float32Array(cw * ch);
          let iconMax = 0.0001;

          for (let y = 0; y < ch; y++) {
            for (let x = 0; x < cw; x++) {
              const i = y * cw + x;
              const px = ((x + 0.5) * w) / cw - hw;
              const py = ((y + 0.5) * h) / ch - hh;

              const qx = Math.abs(px) - (hw - r);
              const qy = Math.abs(py) - (hh - r);
              const ox = Math.max(qx, 0);
              const oy = Math.max(qy, 0);
              const len = Math.hypot(ox, oy);
              const d = r - (len + Math.min(Math.max(qx, qy), 0));

              insideA[i] = clamp(d / px1 + 0.5, 0, 1);
              if (d < -px1) continue;

              let nx;
              let ny;
              if (len > 0) {
                nx = (ox / len) * Math.sign(px);
                ny = (oy / len) * Math.sign(py);
              } else if (qx > qy) {
                nx = Math.sign(px);
                ny = 0;
              } else {
                nx = 0;
                ny = Math.sign(py);
              }

              if (d >= 0 && d < bezel) {
                const s = shiftFn(d);
                const vx = nx * s;
                const vy = ny * s;
                bgDx[i] = vx;
                bgDy[i] = vy;
                bgMax = Math.max(bgMax, Math.abs(vx), Math.abs(vy));
                softZone[i] = Math.pow(clamp(1 - d / Math.max(1, bezel), 0, 1), 1.45);
              }

              if (curlScale > 0.01 && d >= 0 && d < CURL_REACH + 2) {
                const [gx, gy] = curlRay(px, py, hw, hh, 0, 0, zoom, 6, curlScale);
                const [rx, ry] = curlRay(px, py, hw, hh, 1, dispersion, zoom, 6, curlScale);
                const [bx, by] = curlRay(px, py, hw, hh, -1, dispersion, zoom, 6, curlScale);
                iconGdx[i] = gx; iconGdy[i] = gy;
                iconRdx[i] = rx; iconRdy[i] = ry;
                iconBdx[i] = bx; iconBdy[i] = by;
                iconMax = Math.max(
                  iconMax,
                  Math.abs(gx), Math.abs(gy),
                  Math.abs(rx), Math.abs(ry),
                  Math.abs(bx), Math.abs(by)
                );
              }

              // Monochrome directional Fresnel specular rim (zero static rainbow stroke)
              const facing = -(nx + ny) * Math.SQRT1_2;
              const light = 0.16 + 0.84 * Math.pow(Math.abs(facing), 2.3) * (facing > 0 ? 1 : 0.56);
              const hair = Math.max(0.55, px1 * 0.72);
              const line = Math.exp(-(((d - hair) / hair) ** 2));
              const inner = Math.exp(-((d / (bezel * 0.38)) ** 2)) * 0.05;
              const edgeAA = clamp(d / px1 + 1, 0, 1);
              rimA[i] = clamp((line * 0.82 + inner) * light * edgeAA, 0, 1);
            }
          }

          const encodeField = (fx, fy, maxVal) => {
            const img = ctx.createImageData(cw, ch);
            fillPixels(img, 128, 128, 128, 255);
            for (let i = 0; i < cw * ch; i++) {
              if (fx[i] === 0 && fy[i] === 0) continue;
              const o = i * 4;
              img.data[o] = Math.round(127.5 + clamp(fx[i] / maxVal, -1, 1) * 127.5);
              img.data[o + 1] = Math.round(127.5 + clamp(fy[i] / maxVal, -1, 1) * 127.5);
            }
            ctx.putImageData(img, 0, 0);
            return canvas.toDataURL('image/png');
          };

          // Pass 1: achromatic center magnification map (strictly neutral 128 at outer boundary)
          const reach = Math.max(w, h) / 2;
          const zoomImg = ctx.createImageData(cw, ch);
          for (let y = 0; y < ch; y++) {
            for (let x = 0; x < cw; x++) {
              const o = (y * cw + x) * 4;
              const px = ((x + 0.5) * w) / cw - hw;
              const py = ((y + 0.5) * h) / ch - hh;
              const qx = Math.abs(px) - (hw - r);
              const qy = Math.abs(py) - (hh - r);
              const d = r - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0));
              const zFade = clamp((d - bezel * 0.25) / Math.max(1, bezel * 0.55), 0, 1);
              const smoothZ = zFade * zFade * (3 - 2 * zFade);
              zoomImg.data[o] = Math.round(127.5 - (px / reach) * 127.5 * smoothZ);
              zoomImg.data[o + 1] = Math.round(127.5 - (py / reach) * 127.5 * smoothZ);
              zoomImg.data[o + 2] = 128;
              zoomImg.data[o + 3] = 255;
            }
          }
          ctx.putImageData(zoomImg, 0, 0);
          const zoomMapUrl = canvas.toDataURL('image/png');

          const bgMapUrl = encodeField(bgDx, bgDy, bgMax);
          const iconGUrl = encodeField(iconGdx, iconGdy, iconMax);
          const iconRUrl = encodeField(iconRdx, iconRdy, iconMax);
          const iconBUrl = encodeField(iconBdx, iconBdy, iconMax);

          const maskImg = ctx.createImageData(cw, ch);
          fillPixels(maskImg, 255, 255, 255, 0);
          for (let i = 0; i < cw * ch; i++) maskImg.data[i * 4 + 3] = Math.round(insideA[i] * 255);
          ctx.putImageData(maskImg, 0, 0);
          const maskUrl = canvas.toDataURL('image/png');

          const softImg = ctx.createImageData(cw, ch);
          fillPixels(softImg, 255, 255, 255, 0);
          for (let i = 0; i < cw * ch; i++) softImg.data[i * 4 + 3] = Math.round(softZone[i] * 255);
          ctx.putImageData(softImg, 0, 0);
          const softUrl = canvas.toDataURL('image/png');

          const rimImg = ctx.createImageData(cw, ch);
          fillPixels(rimImg, 255, 255, 255, 0);
          for (let i = 0; i < cw * ch; i++) rimImg.data[i * 4 + 3] = Math.round(rimA[i] * 255);
          ctx.putImageData(rimImg, 0, 0);
          const rimUrl = canvas.toDataURL('image/png');

          const area = { x: 0, y: 0, width: w, height: h };

          // Filter 1: Live backdrop refraction strictly aligned to userSpaceOnUse [0..w, 0..h]
          // Eliminates top-left transparent-margin (0,0,0,0) displacement glitches on Android WebView / Adreno GPUs!
          const bgId = `feng-lg-bg-${++filterCounter}`;
          const bgFilter = svgEl('filter', {
            id: bgId,
            filterUnits: 'userSpaceOnUse',
            primitiveUnits: 'userSpaceOnUse',
            ...area,
            'color-interpolation-filters': 'sRGB'
          });
          bgFilter.append(
            svgEl('feImage', { href: zoomMapUrl, ...area, preserveAspectRatio: 'none', result: 'zoom-map' }),
            svgEl('feDisplacementMap', {
              in: 'SourceGraphic',
              in2: 'zoom-map',
              scale: (2 * reach * magnify).toFixed(3),
              xChannelSelector: 'R',
              yChannelSelector: 'G',
              result: 'magnified'
            }),
            svgEl('feImage', { href: bgMapUrl, ...area, preserveAspectRatio: 'none', result: 'bevel-map' })
          );
          const bgScale = bgMax * 2;
          const chSpecs = [
            ['r', 1 + spread, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'],
            ['g', 1,          '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'],
            ['b', 1 - spread, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0']
          ];
          for (const [name, factor, matrix] of chSpecs) {
            bgFilter.append(
              svgEl('feDisplacementMap', {
                in: 'magnified',
                in2: 'bevel-map',
                scale: (bgScale * factor).toFixed(3),
                xChannelSelector: 'R',
                yChannelSelector: 'G',
                result: `${name}-ray`
              }),
              svgEl('feColorMatrix', { in: `${name}-ray`, type: 'matrix', values: matrix, result: name })
            );
          }
          bgFilter.append(
            svgEl('feComposite', { in: 'r', in2: 'g', operator: 'arithmetic', k2: 1, k3: 1, result: 'rg' }),
            svgEl('feComposite', { in: 'rg', in2: 'b', operator: 'arithmetic', k2: 1, k3: 1, result: 'bent' }),
            svgEl('feGaussianBlur', { in: 'bent', stdDeviation: '0.75', result: 'bent-soft' }),
            svgEl('feImage', { href: softUrl, ...area, preserveAspectRatio: 'none', result: 'rim-zone' }),
            svgEl('feComposite', { in: 'bent-soft', in2: 'rim-zone', operator: 'in', result: 'rim-soft' }),
            svgEl('feComposite', { in: 'bent', in2: 'rim-zone', operator: 'out', result: 'core' }),
            svgEl('feComposite', { in: 'rim-soft', in2: 'core', operator: 'arithmetic', k2: 1, k3: 1, result: 'smoothed' }),
            svgEl('feImage', { href: maskUrl, ...area, preserveAspectRatio: 'none', result: 'shape' }),
            svgEl('feComposite', { in: 'smoothed', in2: 'shape', operator: 'in' })
          );
          defs.appendChild(bgFilter);

          // Filter 2: Lit active blue icon/label layer curl + delicate optical edge dispersion
          const litId = `feng-lg-lit-${++filterCounter}`;
          const litFilter = svgEl('filter', {
            id: litId,
            filterUnits: 'userSpaceOnUse',
            primitiveUnits: 'userSpaceOnUse',
            ...area,
            'color-interpolation-filters': 'sRGB'
          });
          const litScale = (iconMax * 2).toFixed(3);
          litFilter.append(
            svgEl('feImage', { href: iconGUrl, ...area, preserveAspectRatio: 'none', result: 'field-g' }),
            svgEl('feImage', { href: iconRUrl, ...area, preserveAspectRatio: 'none', result: 'field-r' }),
            svgEl('feImage', { href: iconBUrl, ...area, preserveAspectRatio: 'none', result: 'field-b' }),
            svgEl('feDisplacementMap', { in: 'SourceGraphic', in2: 'field-g', scale: litScale, xChannelSelector: 'R', yChannelSelector: 'G', result: 'g-ray' }),
            svgEl('feDisplacementMap', { in: 'SourceGraphic', in2: 'field-r', scale: litScale, xChannelSelector: 'R', yChannelSelector: 'G', result: 'r-ray' }),
            svgEl('feDisplacementMap', { in: 'SourceGraphic', in2: 'field-b', scale: litScale, xChannelSelector: 'R', yChannelSelector: 'G', result: 'b-ray' }),
            svgEl('feComposite', { in: 'r-ray', in2: 'g-ray', operator: 'out', result: 'r-edge' }),
            svgEl('feColorMatrix', { in: 'r-edge', type: 'matrix', values: '0.14 0 0 0 0.56  0 0.14 0 0 0.28  0 0 0.22 0 0.82  0 0 0 0.34 0', result: 'warm' }),
            svgEl('feComposite', { in: 'b-ray', in2: 'g-ray', operator: 'out', result: 'b-edge' }),
            svgEl('feColorMatrix', { in: 'b-edge', type: 'matrix', values: '0.10 0 0 0 0.10  0 0.22 0 0 0.84  0 0 0.22 0 0.88  0 0 0 0.36 0', result: 'cool' })
          );
          const litMerge = svgEl('feMerge', { result: 'curled' });
          litMerge.append(
            svgEl('feMergeNode', { in: 'warm' }),
            svgEl('feMergeNode', { in: 'cool' }),
            svgEl('feMergeNode', { in: 'g-ray' })
          );
          litFilter.append(
            litMerge,
            svgEl('feGaussianBlur', { in: 'curled', stdDeviation: '0.28', result: 'curled-soft' }),
            svgEl('feImage', { href: softUrl, ...area, preserveAspectRatio: 'none', result: 'lit-rim-zone' }),
            svgEl('feComposite', { in: 'curled-soft', in2: 'lit-rim-zone', operator: 'in', result: 'lit-rim-soft' }),
            svgEl('feComposite', { in: 'curled', in2: 'lit-rim-zone', operator: 'out', result: 'lit-core' }),
            svgEl('feComposite', { in: 'lit-rim-soft', in2: 'lit-core', operator: 'arithmetic', k2: 1, k3: 1, result: 'lit-final' }),
            svgEl('feImage', { href: maskUrl, ...area, preserveAspectRatio: 'none', result: 'lit-mask' }),
            svgEl('feComposite', { in: 'lit-final', in2: 'lit-mask', operator: 'in' })
          );
          defs.appendChild(litFilter);

          const baked = {
            w,
            h,
            bgId,
            litId,
            bgFilter: `url(#${bgId})`,
            litFilter: `url(#${litId})`,
            rimUrl: `url("${rimUrl}")`,
            maskUrl: `url("${maskUrl}")`
          };
          bakeCache.set(key, baked);
          return baked;
        }

        // Pure geometry solver for portrait horizontal, landscape vertical, and compact segmented pills
        function computeLensGeometry(opts) {
          const {
            railW,
            railH,
            railLeft = 0,
            railTop = 0,
            items,
            pos,
            lift,
            surge = 0,
            vertical = false,
            compact = false,
            viewportW = 390,
            viewportH = 844
          } = opts;
          const n = items.length;
          const idx = clamp(pos, 0, Math.max(0, n - 1));
          const lo = Math.floor(idx);
          const hi = Math.min(n - 1, lo + 1);
          const frac = idx - lo;
          const a = items[lo];
          const b = items[hi];

          const restW = a.w + (b.w - a.w) * frac;
          const restH = a.h + (b.h - a.h) * frac;
          const clampedLift = clamp(lift, 0, 1.15);
          const clampedSurge = clamp(surge, -0.08, 0.10);

          const wRatio = compact ? COMPACT_WIDTH_RATIO : LIFT_WIDTH_RATIO;
          const hRatio = compact ? COMPACT_HEIGHT_RATIO : LIFT_HEIGHT_RATIO;
          const zoomGain = compact ? (COMPACT_ZOOM - 1) : MAGNIFY_GAIN;

          const liftedW = vertical
            ? Math.round(railW * hRatio)
            : Math.round(restW * wRatio);
          const liftedH = vertical
            ? Math.round(restH * wRatio)
            : Math.round(railH * hRatio);

          const sxJelly = vertical ? 1 - clampedSurge * 0.62 : 1 + clampedSurge;
          const syJelly = vertical ? 1 + clampedSurge : 1 - clampedSurge * 0.62;

          const w = (restW + (liftedW - restW) * clampedLift) * sxJelly;
          const h = (restH + (liftedH - restH) * clampedLift) * syJelly;

          let cx = vertical ? railW * 0.5 : a.cx + (b.cx - a.cx) * frac;
          let cy = vertical ? a.cy + (b.cy - a.cy) * frac : railH * 0.5;

          if (vertical) {
            const maxLeft = viewportW - 2 - railLeft - w;
            const minLeft = 2 - railLeft;
            const clampedLeft = clamp(cx - w * 0.5, minLeft, maxLeft);
            cx = clampedLeft + w * 0.5;
            const maxTop = viewportH - 2 - railTop - h;
            const minTop = 2 - railTop;
            const clampedTop = clamp(cy - h * 0.5, minTop, maxTop);
            cy = clampedTop + h * 0.5;
          } else {
            const maxTop = viewportH - 2 - railTop - h;
            const minTop = 2 - railTop;
            const clampedTop = clamp(cy - h * 0.5, minTop, maxTop);
            cy = clampedTop + h * 0.5;
          }

          return {
            w,
            h,
            liftedW,
            liftedH,
            restW,
            restH,
            cx,
            cy,
            left: cx - w * 0.5,
            top: cy - h * 0.5,
            scale: 1 + zoomGain * clamp(clampedLift, 0, 1)
          };
        }

        function prefersReducedMotion() {
          try {
            return Boolean(
              typeof window !== 'undefined' &&
              typeof window.matchMedia === 'function' &&
              window.matchMedia('(prefers-reduced-motion: reduce)').matches
            );
          } catch {
            return false;
          }
        }

        const railInstances = new WeakMap();
        const activeInstances = new Set();

        function bindRail(config = {}) {
          const selector = config.selector || '.dock-nav-btn';
          const mode = config.mode === 'compact' ? 'compact' : 'main';
          const isCompact = mode === 'compact';
          const activeAttr = config.activeAttr || (isCompact ? '' : 'nav');

          let rail = config.rail || null;
          let buttons = rail && typeof rail.querySelectorAll === 'function'
            ? [...rail.querySelectorAll(selector)]
            : [...document.querySelectorAll(selector)];
          if (!buttons.length) return null;

          if (!rail) {
            if (!isCompact) {
              rail = (typeof document.getElementById === 'function' && document.getElementById('bottom-tab-dock-pill'))
                || (buttons[0].closest && buttons[0].closest('#bottom-tab-dock-pill'))
                || buttons[0].parentElement;
            } else {
              rail = (buttons[0].closest && buttons[0].closest('.dock-compact-rail, .liquid-pill'))
                || buttons[0].parentElement;
            }
          }
          if (!rail || typeof window === 'undefined' || !window.PointerEvent) return null;
          if (railInstances.has(rail)) return railInstances.get(rail);
          if (rail.dataset.glassSelectorBound === '1') return null;

          rail.dataset.glassSelectorBound = '1';
          rail.classList.add('glass-selector', 'dock-refractive-rail');
          if (isCompact) rail.classList.add('dock-compact-rail');

          const ensureChild = (cls, tag = 'div') => {
            const existing = rail.querySelector && rail.querySelector(`.${cls}`);
            if (existing) return existing;
            const node = document.createElement(tag);
            node.className = cls;
            if (typeof node.setAttribute === 'function') node.setAttribute('aria-hidden', 'true');
            rail.appendChild(node);
            return node;
          };

          const baseLayer = (rail.querySelector && rail.querySelector('.dock-base-layer')) || rail;
          ensureChild('dock-pill-surface');
          const restingPill = ensureChild('dock-resting-pill');
          const lensBackdrop = ensureChild('dock-lens-backdrop');
          const lensLitClip = ensureChild('dock-lens-lit-clip');
          let lensLitViewport = lensLitClip.querySelector && lensLitClip.querySelector('.dock-lens-lit-viewport');
          if (!lensLitViewport) {
            lensLitViewport = document.createElement('div');
            lensLitViewport.className = 'dock-lens-lit-viewport';
            lensLitClip.appendChild(lensLitViewport);
          }
          let lensLitTrack = lensLitViewport.querySelector && lensLitViewport.querySelector('.dock-lens-lit-track');
          if (!lensLitTrack) {
            lensLitTrack = document.createElement('div');
            lensLitTrack.className = 'dock-lens-lit-track';
            lensLitViewport.appendChild(lensLitTrack);
          }
          const lensRim = ensureChild('dock-lens-rim');

          // Explicitly lock high-DPI mask sizing so DPR > 1 (e.g. Samsung Z Flip3) never shifts/crops the mask!
          if (lensLitClip.style) {
            lensLitClip.style.maskSize = '100% 100%';
            lensLitClip.style.maskPosition = 'center';
            lensLitClip.style.maskRepeat = 'no-repeat';
            lensLitClip.style.webkitMaskSize = '100% 100%';
            lensLitClip.style.webkitMaskPosition = 'center';
            lensLitClip.style.webkitMaskRepeat = 'no-repeat';
          }

          // Populate active sky-blue mirror track inside the clipped lens layer
          lensLitTrack.innerHTML = '';
          const litItems = buttons.map((btn) => {
            const item = document.createElement('div');
            item.className = isCompact ? 'dock-lens-lit-item dock-lens-lit-compact' : 'dock-lens-lit-item';
            if (isCompact) {
              const compactSvg = btn.querySelector && btn.querySelector('svg');
              if (compactSvg && typeof compactSvg.cloneNode === 'function') {
                item.appendChild(compactSvg.cloneNode(true));
              }
              const s = document.createElement('span');
              s.className = 'dock-label';
              const lblEl = btn.querySelector && btn.querySelector('.dock-label');
              s.textContent = ((lblEl && lblEl.textContent) || btn.textContent || '').trim();
              item.appendChild(s);
            } else {
              const iconWrap = document.createElement('span');
              iconWrap.className = 'dock-icon-wrap';
              const solidSvg = btn.querySelector && (btn.querySelector('.dock-icon-solid') || btn.querySelector('svg'));
              if (solidSvg && typeof solidSvg.cloneNode === 'function') {
                iconWrap.appendChild(solidSvg.cloneNode(true));
              }
              item.appendChild(iconWrap);
              const lbl = btn.querySelector && (btn.querySelector('.dock-label') || btn.querySelector('span'));
              if (lbl && lbl.textContent) {
                const s = document.createElement('span');
                s.className = 'dock-label';
                s.textContent = lbl.textContent;
                item.appendChild(s);
              }
            }
            lensLitTrack.appendChild(item);
            return item;
          });

          const wRatio = isCompact ? COMPACT_WIDTH_RATIO : LIFT_WIDTH_RATIO;
          const hRatio = isCompact ? COMPACT_HEIGHT_RATIO : LIFT_HEIGHT_RATIO;
          const zoomTarget = isCompact ? COMPACT_ZOOM : MAGNIFY_ZOOM;
          const curlScale = isCompact ? 0.42 : 1.0;

          let layout = null;
          let optics = null;
          const detectActiveIndex = () => {
            const idx = buttons.findIndex((b) =>
              b.classList.contains('is-active-tab') || (isCompact && b.classList.contains('bg-white'))
            );
            return idx >= 0 ? idx : 0;
          };
          let activeIdx = detectActiveIndex();
          let initialIdx = activeIdx;
          let previewIdx = activeIdx;

          const axisSpring = createSpring(0, SPRINGS.snap);
          const liftSpring = createSpring(0, SPRINGS.rise);
          const restSpring = createSpring(1, SPRINGS.fade);
          const surgeSpring = createSpring(0, SPRINGS.surge);

          let pointerId = null;
          let originClient = 0;
          let grabOffset = 0;
          let moved = false;
          let ticked = false;
          let pressedAt = -Infinity;
          let releasedAt = -Infinity;
          let releaseHangSec = RELEASE_HANG_SEC;
          let leaving = false;
          let rafId = 0;
          let lastTs = 0;
          let smoothPace = 0;
          let prevAxis = null;
          let suppressClickUntil = 0;
          let isDarkTheme = true;
          let destroyed = false;

          const getActiveIndex = () => {
            const idx = buttons.findIndex((b) =>
              b.classList.contains('is-active-tab') || (isCompact && b.classList.contains('bg-white'))
            );
            return idx >= 0 ? idx : activeIdx;
          };

          const isCollapsedOrb = () => Boolean(
            !isCompact &&
            rail.id === 'bottom-tab-dock-pill' &&
            ((typeof state !== 'undefined' && state.dockCollapsed) ||
              Boolean(
                typeof document !== 'undefined' &&
                document.documentElement &&
                document.documentElement.classList &&
                typeof document.documentElement.classList.contains === 'function' &&
                document.documentElement.classList.contains('dock-collapsed')
              )) &&
            buttons.some((b) => !b.offsetWidth || !b.offsetHeight)
          );

          const syncThemeMode = () => {
            const isLight = Boolean(
              typeof document !== 'undefined' &&
              ((document.documentElement && document.documentElement.classList && typeof document.documentElement.classList.contains === 'function' && document.documentElement.classList.contains('light-theme')) ||
                (document.body && document.body.classList && typeof document.body.classList.contains === 'function' && document.body.classList.contains('light-theme')))
            );
            isDarkTheme = !isLight;
            rail.classList.toggle('dock-lens-light', isLight);
          };

          const applyEngineFilters = () => {
            const reduced = prefersReducedMotion();
            if (reduced) {
              rail.dataset.lensMode = 'reduced';
              lensBackdrop.style.backdropFilter = '';
              lensBackdrop.style.webkitBackdropFilter = '';
              lensLitViewport.style.filter = '';
              lensLitClip.style.maskImage = '';
              lensLitClip.style.webkitMaskImage = '';
              return;
            }
            const useChromium = Boolean(optics && canRefractBackdrop());
            const tears = filtersTearWhileMoving();
            rail.dataset.lensMode = useChromium ? 'chromium-svg' : 'fallback';
            if (useChromium && optics) {
              lensBackdrop.style.backdropFilter = `${optics.bgFilter} saturate(1.16) brightness(1.03)`;
              lensBackdrop.style.webkitBackdropFilter = '';
              lensLitViewport.style.filter = optics.litFilter;
              lensLitClip.style.maskImage = optics.maskUrl;
              lensLitClip.style.webkitMaskImage = optics.maskUrl;
              lensLitClip.style.maskSize = '100% 100%';
              lensLitClip.style.webkitMaskSize = '100% 100%';
            } else {
              lensBackdrop.style.backdropFilter = '';
              lensBackdrop.style.webkitBackdropFilter = '';
              lensLitViewport.style.filter = (optics && !tears) ? optics.litFilter : 'none';
              lensLitClip.style.maskImage = '';
              lensLitClip.style.webkitMaskImage = '';
            }
          };

          const measureLayout = () => {
            if (destroyed || isCollapsedOrb()) return null;
            const r = rail.getBoundingClientRect();
            if (!r || !r.width || !r.height) return null;
            const bLayerRect = baseLayer && baseLayer !== rail && typeof baseLayer.getBoundingClientRect === 'function'
              ? baseLayer.getBoundingClientRect()
              : r;
            const vertical = !isCompact && r.height > r.width * 1.15;
            const items = buttons.map((btn) => {
              const b = btn.getBoundingClientRect();
              return {
                left: b.left - r.left,
                top: b.top - r.top,
                w: b.width,
                h: b.height,
                cx: b.left - r.left + b.width * 0.5,
                cy: b.top - r.top + b.height * 0.5,
                clientCenter: vertical ? (b.top + b.height * 0.5) : (b.left + b.width * 0.5)
              };
            });
            if (items.some((it) => !it.w || !it.h)) return null;

            const restW = items[0].w;
            const restH = items[0].h;
            const maxItemW = Math.max(...items.map((it) => it.w));
            const maxItemH = Math.max(...items.map((it) => it.h));
            const liftedW = vertical
              ? Math.round(r.width * hRatio)
              : Math.round(maxItemW * wRatio);
            const liftedH = vertical
              ? Math.round(maxItemH * wRatio)
              : Math.round(r.height * hRatio);

            layout = {
              railLeft: r.left,
              railTop: r.top,
              railW: r.width,
              railH: r.height,
              baseOffX: bLayerRect.left - r.left,
              baseOffY: bLayerRect.top - r.top,
              vertical,
              restW,
              restH,
              liftedW,
              liftedH,
              minAxis: vertical ? items[0].cy : items[0].cx,
              maxAxis: vertical ? items[items.length - 1].cy : items[items.length - 1].cx,
              items
            };

            lensLitTrack.style.width = `${r.width}px`;
            lensLitTrack.style.height = `${r.height}px`;
            items.forEach((it, i) => {
              const el = litItems[i];
              if (!el) return;
              el.style.left = `${it.left}px`;
              el.style.top = `${it.top}px`;
              el.style.width = `${it.w}px`;
              el.style.height = `${it.h}px`;
            });

            optics = bakeLensOptics(liftedW, liftedH, {
              zoom: zoomTarget,
              dispersion: isCompact ? 0.78 : 0.92,
              curlScale,
              bezel: Math.max(6, Math.round(Math.min(liftedW, liftedH) * (isCompact ? 0.22 : 0.24))),
              thickness: Math.max(10, Math.round(Math.min(liftedW, liftedH) * (isCompact ? 0.28 : 0.32))),
              ior: 1.50
            });

            const boxW = optics ? optics.w : liftedW;
            const boxH = optics ? optics.h : liftedH;
            [lensBackdrop, lensLitClip, lensRim].forEach((el) => {
              el.style.width = `${boxW}px`;
              el.style.height = `${boxH}px`;
            });
            if (optics) lensRim.style.backgroundImage = optics.rimUrl;
            syncThemeMode();
            applyEngineFilters();

            if (pointerId == null && !leaving && liftSpring.value < 0.01) {
              activeIdx = getActiveIndex();
              const restAxis = vertical ? items[activeIdx].cy : items[activeIdx].cx;
              axisSpring.value = restAxis;
              axisSpring.target = restAxis;
              axisSpring.velocity = 0;
            }
            return layout;
          };

          const punchBaseCutout = (left, top, w, h, active) => {
            if (!baseLayer || !baseLayer.style) return;
            if (!active || !layout) {
              baseLayer.style.clipPath = '';
              baseLayer.style.webkitClipPath = '';
              return;
            }
            const x = left - layout.baseOffX;
            const y = top - layout.baseOffY;
            const rad = Math.min(w, h) * 0.5;
            const x1 = (x + rad).toFixed(2);
            const x2 = (x + w - rad).toFixed(2);
            const y1 = y.toFixed(2);
            const y2 = (y + h).toFixed(2);
            const rr = rad.toFixed(2);
            const hole = `M${x1} ${y1}H${x2}A${rr} ${rr} 0 0 1 ${x2} ${y2}H${x1}A${rr} ${rr} 0 0 1 ${x1} ${y1}Z`;
            const cp = `path(evenodd, "M-999 -999H9999V9999H-999Z${hole}")`;
            baseLayer.style.clipPath = cp;
            baseLayer.style.webkitClipPath = cp;
          };

          const nearestIndexFromAxis = (axisVal) => {
            if (!layout) return activeIdx;
            let best = 0;
            let bestDist = Infinity;
            for (let i = 0; i < layout.items.length; i++) {
              const c = layout.vertical ? layout.items[i].cy : layout.items[i].cx;
              const d = Math.abs(axisVal - c);
              if (d < bestDist) {
                bestDist = d;
                best = i;
              }
            }
            return best;
          };

          const posFromAxis = (axisVal) => {
            if (!layout || layout.items.length < 2) return 0;
            const span = layout.maxAxis - layout.minAxis;
            if (Math.abs(span) < 1e-4) return 0;
            return ((axisVal - layout.minAxis) / span) * (layout.items.length - 1);
          };

          const itemSizeAtAxis = (axisVal) => {
            if (!layout || !layout.items.length) return { w: 60, h: 32 };
            const pos = clamp(posFromAxis(axisVal), 0, layout.items.length - 1);
            const lo = Math.floor(pos);
            const hi = Math.min(layout.items.length - 1, lo + 1);
            const f = pos - lo;
            return {
              w: layout.items[lo].w + (layout.items[hi].w - layout.items[lo].w) * f,
              h: layout.items[lo].h + (layout.items[hi].h - layout.items[lo].h) * f
            };
          };

          const render = () => {
            if (destroyed || !layout) return;
            const collapsed = isCollapsedOrb();
            const reduced = prefersReducedMotion();
            const lift = reduced ? 0 : clamp(liftSpring.value, 0, 1.12);
            const rest = reduced ? 1 : clamp(restSpring.value, 0, 1);
            const surge = reduced ? 0 : clamp(surgeSpring.value, -0.08, 0.10);

            const boxW = optics ? optics.w : layout.liftedW;
            const boxH = optics ? optics.h : layout.liftedH;
            const baseItemSize = itemSizeAtAxis(axisSpring.value);
            const sxJelly = layout.vertical ? 1 - surge * 0.62 : 1 + surge;
            const syJelly = layout.vertical ? 1 + surge : 1 - surge * 0.62;

            const curW = (baseItemSize.w + (boxW - baseItemSize.w) * lift) * sxJelly;
            const curH = (baseItemSize.h + (boxH - baseItemSize.h) * lift) * syJelly;
            let cx = layout.vertical ? layout.railW * 0.5 : axisSpring.value;
            let cy = layout.vertical ? axisSpring.value : layout.railH * 0.5;

            if (layout.vertical) {
              const maxLeft = (window.innerWidth || 844) - 2 - layout.railLeft - curW;
              const minLeft = 2 - layout.railLeft;
              cx = clamp(cx - curW * 0.5, minLeft, maxLeft) + curW * 0.5;
            }
            const curLeft = cx - curW * 0.5;
            const curTop = cy - curH * 0.5;

            // Layer 2: Resting semi-transparent neutral pill (fades cleanly out when lifted)
            restingPill.style.width = `${curW.toFixed(2)}px`;
            restingPill.style.height = `${curH.toFixed(2)}px`;
            restingPill.style.transform = `translate3d(${curLeft.toFixed(2)}px, ${curTop.toFixed(2)}px, 0)`;
            restingPill.style.opacity = (!collapsed && rest > 0.005) ? rest.toFixed(3) : '0';

            const lensVisible = !collapsed && !reduced && (lift > 0.01 || rest < 0.99);
            rail.classList.toggle('dock-lens-active', lensVisible);

            if (!lensVisible) {
              lensBackdrop.style.opacity = '0';
              lensLitClip.style.opacity = '0';
              lensRim.style.opacity = '0';
              punchBaseCutout(0, 0, 0, 0, false);
              return;
            }

            const scaleX = curW / Math.max(1, boxW);
            const scaleY = curH / Math.max(1, boxH);
            const boxLeft = cx - boxW * 0.5;
            const boxTop = cy - boxH * 0.5;
            const lensTransform = `translate3d(${boxLeft.toFixed(2)}px, ${boxTop.toFixed(2)}px, 0) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
            const glassAlpha = clamp(lift / 0.16, 0, 1).toFixed(3);

            // Synchronized opacity handoff:
            // Lit blue layer immediately takes 1.0 opacity the instant baseLayer is punched,
            // preventing any background leak / icon dim blink / double-ghost during lift & settle!
            lensBackdrop.style.transform = lensTransform;
            lensBackdrop.style.opacity = glassAlpha;
            lensLitClip.style.transform = lensTransform;
            lensLitClip.style.opacity = '1';
            lensRim.style.transform = lensTransform;
            lensRim.style.opacity = glassAlpha;

            // Counter-scale lit viewport so optical zoom operates in exact CSS coordinates without rebaking SVG maps
            const zoom = 1 + (zoomTarget - 1) * clamp(lift, 0, 1);
            lensLitViewport.style.transform = `scale(${(1 / Math.max(0.01, scaleX)).toFixed(4)}, ${(1 / Math.max(0.01, scaleY)).toFixed(4)})`;
            const tx = boxW * 0.5 - cx * zoom;
            const ty = boxH * 0.5 - cy * zoom;
            lensLitTrack.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${zoom.toFixed(4)})`;

            punchBaseCutout(curLeft, curTop, curW, curH, true);
          };

          const tick = (now) => {
            rafId = 0;
            if (destroyed || (typeof document !== 'undefined' && document.hidden)) {
              lastTs = 0;
              return;
            }
            const dt = lastTs ? Math.min(0.04, (now - lastTs) / 1000) : 1 / 60;
            lastTs = now;

            // Separate release-time hold from press-time so short taps & long drags release with identical poise
            if (leaving) {
              const sinceRelease = (now - releasedAt) / 1000;
              const sincePress = (now - pressedAt) / 1000;
              if (sinceRelease >= releaseHangSec && sincePress >= (releaseHangSec > 0 ? MIN_TAP_LIFT_SEC : 0)) {
                leaving = false;
                tuneSpring(liftSpring, SPRINGS.fall);
                liftSpring.target = 0;
                tuneSpring(restSpring, SPRINGS.fade);
                restSpring.target = 1;
              }
            }

            const sAxis = stepSpring(axisSpring, dt);
            const sLift = stepSpring(liftSpring, dt);
            const sRest = stepSpring(restSpring, dt);

            const dx = prevAxis == null ? 0 : axisSpring.value - prevAxis;
            prevAxis = axisSpring.value;
            const speed = Math.abs(dx) / Math.max(0.004, dt);
            const alpha = 1 - Math.exp(-dt * 12);
            smoothPace += (speed - smoothPace) * alpha;
            surgeSpring.target = clamp(smoothPace / 1100, 0, isCompact ? 0.065 : 0.085) * (liftSpring.value > 0.15 ? 1 : 0);
            const sSurge = stepSpring(surgeSpring, dt);

            render();

            if (!(sAxis && sLift && sRest && sSurge) || pointerId != null || leaving) {
              rafId = requestAnimationFrame(tick);
            } else {
              lastTs = 0;
              prevAxis = null;
              rail.classList.remove('is-tracking', 'is-settling');
            }
          };

          const wake = () => {
            if (destroyed || (typeof document !== 'undefined' && document.hidden)) return;
            if (!rafId && typeof requestAnimationFrame === 'function') {
              lastTs = 0;
              rafId = requestAnimationFrame(tick);
            }
          };

          const clientToAxis = (clientCoord) => {
            if (!layout) return 0;
            const raw = clientCoord - (layout.vertical ? layout.railTop : layout.railLeft) - grabOffset;
            const bandDim = (layout.vertical ? layout.restH : layout.restW) * 0.35;
            if (raw < layout.minAxis) return layout.minAxis + rubberband(raw - layout.minAxis, bandDim, 0.55);
            if (raw > layout.maxAxis) return layout.maxAxis + rubberband(raw - layout.maxAxis, bandDim, 0.55);
            return raw;
          };

          const onPointerMove = (ev) => {
            if (ev.pointerId !== pointerId || !layout) return;
            const coord = layout.vertical ? ev.clientY : ev.clientX;
            if (!moved && Math.abs(coord - originClient) > 5) moved = true;
            if (!isCompact && moved && rail.id === 'bottom-tab-dock-pill' && typeof state !== 'undefined' && state.dockCollapsed) {
              state.dockCollapsed = false;
              if (typeof syncNativeDockState === 'function') syncNativeDockState();
            }
            const wanted = clientToAxis(coord);
            tuneSpring(axisSpring, SPRINGS.follow);
            axisSpring.target = wanted;

            const nearest = nearestIndexFromAxis(wanted);
            if (nearest !== previewIdx) {
              previewIdx = nearest;
              if (typeof triggerHaptic === 'function') triggerHaptic(ticked ? 6 : 10);
              ticked = true;
            }
            wake();
          };

          const finishGesture = (ev, cancelled) => {
            if (pointerId == null) return;
            if (ev && ev.pointerId != null && ev.pointerId !== pointerId) return;
            const activePid = pointerId;
            pointerId = null;

            window.removeEventListener('pointermove', onPointerMove, true);
            window.removeEventListener('pointerup', onPointerEnd, true);
            window.removeEventListener('pointercancel', onPointerEnd, true);
            try { rail.releasePointerCapture(activePid); } catch {}

            const isCancel = Boolean(cancelled || (ev && ev.type === 'pointercancel'));
            if (!isCancel && ev && layout) {
              const endCoord = layout.vertical ? ev.clientY : ev.clientX;
              if (typeof endCoord === 'number' && Number.isFinite(endCoord)) {
                axisSpring.target = clientToAxis(endCoord);
              }
            }
            const targetIdx = isCancel ? initialIdx : nearestIndexFromAxis(axisSpring.target);
            previewIdx = targetIdx;
            activeIdx = targetIdx;

            if (layout && layout.items[targetIdx]) {
              const targetAxis = layout.vertical ? layout.items[targetIdx].cy : layout.items[targetIdx].cx;
              tuneSpring(axisSpring, SPRINGS.snap);
              axisSpring.target = targetAxis;
            }

            releasedAt = performance.now();
            releaseHangSec = isCancel ? 0 : RELEASE_HANG_SEC;

            if (prefersReducedMotion()) {
              liftSpring.value = liftSpring.target = 0;
              restSpring.value = restSpring.target = 1;
              leaving = false;
              if (layout && layout.items[targetIdx]) {
                axisSpring.value = axisSpring.target;
                axisSpring.velocity = 0;
              }
              rail.classList.remove('is-tracking', 'is-settling');
              render();
            } else {
              rail.classList.add('is-settling');
              leaving = true;
              wake();
            }

            if (!isCancel) {
              suppressClickUntil = performance.now() + 400;
              if (!ticked && targetIdx !== initialIdx && typeof triggerHaptic === 'function') {
                triggerHaptic(8);
              }
              const targetBtn = buttons[targetIdx];
              if (typeof config.onCommit === 'function') {
                config.onCommit(targetBtn, targetIdx);
              } else if (targetBtn && typeof targetBtn.click === 'function') {
                targetBtn.click();
              }
            }
          };

          const onPointerEnd = (ev) => finishGesture(ev, ev && ev.type === 'pointercancel');

          const onPointerDown = (ev) => {
            if (destroyed || !ev.isPrimary || (ev.button != null && ev.button !== 0)) return;
            if (pointerId != null) return;

            const fromCollapsedPill = isCollapsedOrb();
            if (fromCollapsedPill && typeof state !== 'undefined') {
              state.dockCollapsed = false;
              if (typeof syncNativeDockState === 'function') syncNativeDockState();
            }

            if (!measureLayout() || !layout) return;

            initialIdx = getActiveIndex();
            activeIdx = initialIdx;
            originClient = layout.vertical ? ev.clientY : ev.clientX;
            const hitBtn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('button') : null;
            const hitIdx = hitBtn ? buttons.indexOf(hitBtn) : -1;

            let startAxis;
            if (fromCollapsedPill) {
              startAxis = layout.vertical ? layout.items[initialIdx].cy : layout.items[initialIdx].cx;
              grabOffset = 0;
              previewIdx = initialIdx;
            } else if (hitIdx >= 0) {
              startAxis = layout.vertical ? layout.items[hitIdx].cy : layout.items[hitIdx].cx;
              grabOffset = originClient - layout.items[hitIdx].clientCenter;
              previewIdx = hitIdx;
            } else {
              grabOffset = 0;
              startAxis = clientToAxis(originClient);
              previewIdx = nearestIndexFromAxis(startAxis);
            }

            pointerId = ev.pointerId;
            moved = false;
            ticked = false;
            leaving = false;
            pressedAt = performance.now();
            releasedAt = -Infinity;

            try { rail.setPointerCapture(ev.pointerId); } catch {}
            applyEngineFilters();

            axisSpring.value = startAxis;
            axisSpring.target = startAxis;
            axisSpring.velocity = 0;
            prevAxis = startAxis;

            const reduced = prefersReducedMotion();
            if (reduced) {
              liftSpring.value = liftSpring.target = 0;
              restSpring.value = restSpring.target = 1;
            } else {
              tuneSpring(liftSpring, SPRINGS.rise);
              liftSpring.target = 1;
              if (liftSpring.value < 0.08) stepSpring(liftSpring, 0.016);
              tuneSpring(restSpring, SPRINGS.fade);
              restSpring.target = 0;
              if (restSpring.value > 0.92) stepSpring(restSpring, 0.016);
            }

            rail.classList.remove('is-settling');
            rail.classList.add('is-tracking');
            render();

            window.addEventListener('pointermove', onPointerMove, true);
            window.addEventListener('pointerup', onPointerEnd, true);
            window.addEventListener('pointercancel', onPointerEnd, true);
            wake();
          };

          const onTouchStart = (ev) => {
            if (isCollapsedOrb()) return;
            ev.stopPropagation();
          };
          const onTouchMove = (ev) => {
            if (pointerId == null) return;
            ev.preventDefault();
            ev.stopPropagation();
          };
          const onClickCapture = (ev) => {
            if (!ev.isTrusted || ev.detail === 0) return;
            if (performance.now() < suppressClickUntil) {
              ev.preventDefault();
              ev.stopImmediatePropagation();
            }
          };

          rail.addEventListener('pointerdown', onPointerDown);
          rail.addEventListener('touchstart', onTouchStart, { passive: true });
          rail.addEventListener('touchmove', onTouchMove, { passive: false });
          rail.addEventListener('click', onClickCapture, true);

          const cancelActive = () => finishGesture(null, true);
          const onResize = () => {
            cancelActive();
            layout = null;
            if (typeof requestAnimationFrame === 'function') {
              requestAnimationFrame(() => {
                if (!destroyed && measureLayout()) render();
              });
            }
          };
          const onVisibilityChange = () => {
            if (typeof document !== 'undefined' && document.hidden) {
              cancelActive();
              if (rafId && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(rafId);
                rafId = 0;
              }
            }
          };
          window.addEventListener('blur', cancelActive);
          window.addEventListener('resize', onResize, { passive: true });
          document.addEventListener('visibilitychange', onVisibilityChange);

          let resizeObserver = null;
          if (typeof ResizeObserver === 'function') {
            resizeObserver = new ResizeObserver(() => {
              if (destroyed || pointerId != null || leaving) return;
              if (measureLayout()) render();
            });
            try { resizeObserver.observe(rail); } catch {}
          }

          const syncSelection = (activeVal) => {
            if (destroyed || pointerId != null) return;
            if (activeVal != null && activeAttr) {
              const idx = buttons.findIndex((b) => b.dataset && b.dataset[activeAttr] === activeVal);
              if (idx >= 0) {
                activeIdx = idx;
                initialIdx = idx;
                previewIdx = idx;
              }
            } else {
              activeIdx = getActiveIndex();
              initialIdx = activeIdx;
              previewIdx = activeIdx;
            }
            if (!leaving) {
              if (!layout || isCollapsedOrb()) {
                if (measureLayout()) render();
                else render();
              } else if (layout.items[activeIdx]) {
                const targetAxis = layout.vertical ? layout.items[activeIdx].cy : layout.items[activeIdx].cx;
                axisSpring.value = targetAxis;
                axisSpring.target = targetAxis;
                axisSpring.velocity = 0;
                render();
              }
            }
          };

          const handle = {
            rail,
            mode,
            syncSelection,
            remeasure: () => {
              syncThemeMode();
              if (!destroyed && measureLayout()) render();
            },
            syncTheme: () => {
              syncThemeMode();
              if (!destroyed && layout) render();
            },
            cancel: cancelActive,
            getMode: () => (rail.dataset.lensMode || (prefersReducedMotion() ? 'reduced' : (canRefractBackdrop() ? 'chromium-svg' : 'fallback'))),
            getState: () => ({
              pos: layout ? posFromAxis(axisSpring.value) : activeIdx,
              lift: liftSpring.value,
              rest: restSpring.value,
              surge: surgeSpring.value,
              previewIdx,
              activeIdx,
              isDarkTheme,
              active: pointerId != null,
              layout
            }),
            destroy: () => {
              if (destroyed) return;
              destroyed = true;
              cancelActive();
              rail.removeEventListener('pointerdown', onPointerDown);
              rail.removeEventListener('touchstart', onTouchStart);
              rail.removeEventListener('touchmove', onTouchMove);
              rail.removeEventListener('click', onClickCapture, true);
              window.removeEventListener('blur', cancelActive);
              window.removeEventListener('resize', onResize);
              document.removeEventListener('visibilitychange', onVisibilityChange);
              if (resizeObserver) resizeObserver.disconnect();
              if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
              punchBaseCutout(0, 0, 0, 0, false);
              rail.classList.remove('dock-lens-active', 'is-tracking', 'is-settling');
              delete rail.dataset.glassSelectorBound;
              railInstances.delete(rail);
              activeInstances.delete(handle);
            }
          };

          railInstances.set(rail, handle);
          activeInstances.add(handle);

          if (!isCompact) {
            window.__fengSyncDockLensSelection = (navKey) => handle.syncSelection(navKey);
            window.__fengDockLensDebug = {
              getMode: handle.getMode,
              getState: handle.getState,
              remeasure: handle.remeasure,
              getAllInstances: () => [...activeInstances]
            };
          }

          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              if (!destroyed && measureLayout()) render();
            });
          } else if (measureLayout()) {
            render();
          }

          return handle;
        }

        function bindDock(selector = '.dock-nav-btn') {
          return bindRail({ selector, mode: 'main', activeAttr: 'nav' });
        }

        function syncRail(railEl, activeVal) {
          if (!railEl) return;
          const inst = railInstances.get(railEl);
          if (inst) {
            inst.remeasure();
            inst.syncSelection(activeVal);
          }
        }

        function refreshTheme() {
          activeInstances.forEach((inst) => {
            if (inst && typeof inst.syncTheme === 'function') inst.syncTheme();
          });
        }

        return {
          LIFT_WIDTH_RATIO,
          LIFT_HEIGHT_RATIO,
          COMPACT_WIDTH_RATIO,
          COMPACT_HEIGHT_RATIO,
          MAGNIFY_ZOOM,
          MAGNIFY_GAIN,
          COMPACT_ZOOM,
          RELEASE_HANG_SEC,
          MIN_TAP_LIFT_SEC,
          SPRINGS,
          springFrom,
          createSpring,
          tuneSpring,
          stepSpring,
          rubberband,
          canRefractBackdrop,
          filtersTearWhileMoving,
          bevelProfile,
          curlPull,
          curlReach,
          curlRay,
          bakeLensOptics,
          computeLensGeometry,
          bindRail,
          bindDock,
          syncRail,
          refreshTheme
        };
      })();
