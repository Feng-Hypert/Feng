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
      // - Feng-Hypert/Liquid-Glass-Dock meniscus cap refraction, 4-corner join caustics,
      //   dynamic panel breathing & spring feel (https://github.com/Feng-Hypert/Liquid-Glass-Dock)
      // =========================================================================
      /*! Lens optics, masks and jelly adapted from liquid_glass_widgets 1.35.0
MIT License

Copyright (c) 2024–2026 Sebastian Degenaar

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
      */
      const InteractiveRefractiveGlassLens = (() => {
        const SVG_NS = 'http://www.w3.org/2000/svg';
        const LIFT_WIDTH_RATIO = 1.22;  // Main Dock lifted width ≈ 1.22x resting capsule width
        const LIFT_HEIGHT_RATIO = 1.13; // Main Dock lifted height ≈ 1.13x Dock height (overhangs outer edges)
        const MAGNIFY_ZOOM = 1.10;      // Main Dock center optical magnification (1.10x)
        const MAGNIFY_GAIN = 0.10;
        const COMPACT_WIDTH_RATIO = 1.16;
        const COMPACT_HEIGHT_RATIO = 1.10;
        const COMPACT_ZOOM = 1.06;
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
          dragTrail: springFrom(.185, 1),
          trail: springFrom(.66, .69),
          stretch: springFrom(.41, .85),
          relax: springFrom(.325, 1),
          flatten: springFrom(.35, 1),
          inflate: springFrom(.2, 1)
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

        function curlRay(px, py, hw, hh, zoom, room, curlScale = 1) {
          const r = Math.min(hw, hh);
          const field = (x, y) => {
            const vx = x - clamp(x, r - hw, hw - r);
            const vy = y - clamp(y, r - hh, hh - r);
            const l = Math.hypot(vx, vy);
            return l > 1e-4 ? [vx / l, vy / l, r - l] : [0, -1, r];
          };
          const [nx, ny, d] = field(px, py);
          if (d < 0) return [0, 0];
          const pull = d > 0 ? curlPull(d, 2 * r, curlScale) : 0;
          return [-nx * pull + nx * Math.abs(nx) * curlReach(d, px, pull, zoom, room) * curlScale, -ny * pull];
        }

        // ---------- Per-Shape SVG Optical Filter Baker (Strict userSpaceOnUse Alignment) ----------
        let svgDefs = null;
        let filterCounter = 0;
        const MAX_BAKE_CACHE = 16;
        const bakeCache = new Map();

        function evictOldestBake() {
          while (bakeCache.size >= MAX_BAKE_CACHE) {
            const oldestKey = bakeCache.keys().next().value;
            const oldest = bakeCache.get(oldestKey);
            bakeCache.delete(oldestKey);
            if (oldest && svgDefs) {
              if (oldest.bgId) {
                const n = svgDefs.querySelector && svgDefs.querySelector(`#${oldest.bgId}`);
                if (n && n.parentNode) n.parentNode.removeChild(n);
              }
              if (oldest.litId) {
                const n = svgDefs.querySelector && svgDefs.querySelector(`#${oldest.litId}`);
                if (n && n.parentNode) n.parentNode.removeChild(n);
              }
            }
          }
        }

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

        // One GPU surface for all rails. Only the selected-color layer is rasterized.
        // The live page remains in the compositor, displaced through the SVG backdrop map.
        const warpFragment = `
          precision highp float;
          uniform sampler2D track;
          uniform vec2 halfSize, center, scale, railSize, pixels;
          uniform float lift, zoom;
          uniform vec2 itemCenters[4];
          // Local coordinates undo the CSS jelly transform. Sample points reapply it.
          float distanceToEdge(vec2 p, out vec2 n) {
            float r = min(halfSize.x, halfSize.y);
            vec2 q = abs(p) - halfSize + r;
            vec2 corner = max(q, 0.);
            vec2 rim = length(corner) > 0. ? normalize(corner)
                       : (q.x > q.y ? vec2(1.,0.) : vec2(0.,1.));
            rim *= sign(p);
            vec2 oval = p / (halfSize * halfSize);
            n = length(oval) > .000001 ? normalize(rim + normalize(oval)) : rim;
            return length(corner) + min(max(q.x,q.y), 0.) - r;
          }
          vec4 sampleAt(vec2 p, float aa) {
            vec2 unused;
            float mask = clamp(.5 - distanceToEdge(p, unused) * aa, 0., 1.);
            vec2 pos = center + p * scale;
            // Magnify each tab about its own centre, never around the finger.
            vec2 pivot = itemCenters[0];
            for (int i=1; i<4; ++i) {
              if (distance(pos,itemCenters[i]) < distance(pos,pivot)) pivot = itemCenters[i];
            }
            vec2 uv = (pivot + (pos - pivot) / zoom) / railSize;
            return texture2D(track, clamp(uv,0.,1.)) * mask;
          }
          void main() {
            vec2 p = (gl_FragCoord.xy / pixels * 2. - 1.) * halfSize * vec2(1.,-1.);
            vec2 n;
            float sd = distanceToEdge(p,n);
            float aa = min(scale.x,scale.y) * pixels.x / (2.*halfSize.x);
            float d = max(-sd,0.);
            float coverage = clamp(.5 - sd*aa,0.,1.)
              * mix(1.,smoothstep(.65,2.,d),min(1.,17.5*lift/4.));
            if (coverage <= 0.) { gl_FragColor=vec4(0.); return; }
            float r = min(halfSize.x, halfSize.y);
            float edgeBand = min(11.2, r * 0.44);
            float curlAmp = min(17.5, r * 0.56);
            float t = max(0.,1.-d/edgeBand);
            // Don't sample a second copy of a glyph where the steep outer
            // meniscus turns back on itself. Continue the inner ray along its
            // tangent before that fold. The live backdrop keeps its full bend.
            float safeSlope = .80;
            float k = curlAmp*lift/.8198039;
            float limit = 1.0198039 / length(vec2(1., k / (edgeBand * safeSlope)));
            float u = min(t, limit);
            float bend = k * (1.0198039 - sqrt(1.04 - u*u));
            vec2 src = p - n * (bend + edgeBand * safeSlope * (t-u));
            // A single premultiplied RGBA sample keeps glyphs and their coverage together.
            gl_FragColor = sampleAt(src, aa) * coverage;
          }`;

        let warpGpu;
        function createWarpSurface() {
          const canvas = document.createElement('canvas');
          canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
          const gl = canvas.getContext('webgl', { alpha:true, premultipliedAlpha:true, depth:false, antialias:false });
          if (!gl) return null;
          const program = gl.createProgram();
          for (const [type, src] of [
            [gl.VERTEX_SHADER, 'attribute vec2 xy; void main(){gl_Position=vec4(xy,0.,1.);}'],
            [gl.FRAGMENT_SHADER, warpFragment]
          ]) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, src);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
            gl.deleteShader(shader);
          }
          gl.linkProgram(program);
          if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            gl.deleteProgram(program);
            return null;
          }
          gl.useProgram(program);
          const xy = gl.getAttribLocation(program, 'xy');
          gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW);
          gl.enableVertexAttribArray(xy);
          gl.vertexAttribPointer(xy, 2, gl.FLOAT, false, 0, 0);
          gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
          const loc = {};
          for (const name of ['center','lift','halfSize','scale','zoom','railSize','pixels','itemCenters[0]']) {
            loc[name] = gl.getUniformLocation(program, name);
          }
          let lastImage;
          canvas.addEventListener('webglcontextlost', () => {
            canvas.parentElement?.classList.remove('has-lens-warp');
            canvas.remove();
            warpGpu = undefined;
          });
          return (clip, image, layout, x, y, w, h, sx, sy, lift, zoom) => {
            if (gl.isContextLost()) return false;
            if (canvas.parentElement !== clip) {
              canvas.parentElement?.classList.remove('has-lens-warp');
              clip.appendChild(canvas);
            }
            if (lastImage !== image) {
              const density = Math.min(2, window.devicePixelRatio || 1);
              canvas.width = Math.ceil(w * density);
              canvas.height = Math.ceil(h * density);
              gl.viewport(0, 0, canvas.width, canvas.height);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
              gl.uniform2f(loc.pixels, canvas.width, canvas.height);
              gl.uniform2f(loc.railSize, layout.railW, layout.railH);
              gl.uniform2f(loc.halfSize, w / 2, h / 2);
              gl.uniform2fv(loc['itemCenters[0]'], layout.centers);
              lastImage = image;
            }
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.uniform2f(loc.center, x, y);
            gl.uniform2f(loc.scale, sx, sy);
            gl.uniform1f(loc.lift, lift);
            gl.uniform1f(loc.zoom, zoom);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            return true;
          };
        }

        // Compile a small same-origin texture only when tab geometry or theme changes.
        function createLitTexture(layout, litItems, dark, compact, ready) {
          const { railW:w, railH:h, items, vertical } = layout;
          const density = Math.min(2, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
          const color = dark ? '#36baf5' : getComputedStyle(litItems[0]).getPropertyValue('--fog-blue').trim() || '#08669f';
          const svg = svgEl('svg', { width: Math.ceil(w * density), height: Math.ceil(h * density),
            viewBox: '0 0 ' + w + ' ' + h, color, fill:color });
          litItems.forEach((item, i) => {
            const { cx, cy } = items[i];
            const icon = item.querySelector('svg')?.cloneNode(true);
            const label = item.querySelector('.dock-label');
            const font = label && getComputedStyle(label);
            const showLabel = !vertical && label && font.display !== 'none';
            const iconSize = compact ? 14 : vertical ? 19 : 22;
            const lblW = showLabel ? (label.offsetWidth || (label.textContent ? label.textContent.trim().length * parseFloat(font.fontSize || '12') : 0)) : 0;
            const shift = compact && icon && showLabel ? (lblW + 6) / 2 : 0;
            if (icon) {
              icon.setAttribute('x', cx - shift - iconSize / 2);
              icon.setAttribute('y', cy - iconSize / 2 - (!compact && showLabel ? 6.5 : 0));
              icon.setAttribute('width', iconSize);
              icon.setAttribute('height', iconSize);
              svg.appendChild(icon);
            }
            if (showLabel) {
              const text = svgEl('text', { x: cx + (shift ? (iconSize + 6) / 2 : 0),
                y: cy + (!compact && icon ? 12 : 0) + parseFloat(font.fontSize) * .36,
                'text-anchor':'middle', 'font-family':font.fontFamily, 'font-weight':font.fontWeight,
                'font-size':font.fontSize });
              text.textContent = label.textContent;
              svg.appendChild(text);
            }
          });
          const image = new Image();
          image.onload = () => ready(image);
          image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
        }

        const smoothstep = (a, b, v) => {
          const t = clamp((v - a) / Math.max(1e-5, b - a), 0, 1);
          return t * t * (3 - 2 * t);
        };

        function bakeLensOptics(width, height, opts = {}) {
          if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
          const w = Math.max(24, Math.round(width));
          const h = Math.max(20, Math.round(height));
          const r = Math.min(w, h) * 0.5;
          const zoom = opts.zoom ?? MAGNIFY_ZOOM;
          const curlScale = opts.curlScale ?? 1.0;
          const bezel = opts.bezel ?? Math.round(Math.min(w, h) * 0.24);
          const thickness = opts.thickness ?? Math.round(Math.min(w, h) * 0.32);
          const ior = opts.ior ?? 1.50;
          const includeLit = opts.includeLit !== false;
          const isDark = opts.isDark !== false;
          const isVertical = Boolean(opts.vertical);
          const density = Math.min(Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1), 2);
          const key = `${w}|${h}|${density.toFixed(2)}|${zoom.toFixed(3)}|${curlScale.toFixed(2)}|${bezel}|${thickness}|${ior.toFixed(2)}|${includeLit ? 1 : 0}|${isDark ? 1 : 0}|${isVertical ? 1 : 0}`;
          if (bakeCache.has(key)) {
            const hit = bakeCache.get(key);
            bakeCache.delete(key);
            bakeCache.set(key, hit);
            return hit;
          }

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
          const magnify = 1 - 1 / Math.max(0.5, zoom);
          // Meniscus optical field ported from Feng-Hypert/Liquid-Glass-Dock (setupLens/refract):
          // Combines edge-depth refraction (38/111.5), directional X/Y refraction (22/17 ratio),
          // top/bottom tangent-aligned meniscus cap arcs (21/111.5), and 4-corner glass-join caustics,
          // strictly clamped inside [px1, w-px1] x [px1, h-px1] so Skia/WebView never reads OOB pixels.
          const edgeDepth = clamp(r * (38 / 111.5), 6, r * 0.72);
          const capDepth = clamp(r * (42 / 111.5), 6, r * 0.78);
          const rimDepth = clamp(r * (3.8 / 111.5), 1.6, 3.6);
          const refractAlong = Math.min(r * (22 / 111.5), Math.max(bezel * 0.56, thickness * 0.48));
          const refractCross = Math.min(r * (17 / 111.5), Math.max(bezel * 0.44, thickness * 0.38));
          const capShiftMax = r * (21 / 111.5) * 0.78;

          const bgDx = new Float32Array(cw * ch);
          const bgDy = new Float32Array(cw * ch);
          const rimR = new Float32Array(cw * ch);
          const rimG = new Float32Array(cw * ch);
          const rimB = new Float32Array(cw * ch);
          const rimAlpha = new Float32Array(cw * ch);
          const insideA = new Float32Array(cw * ch);
          let bgMax = 0.0001;

          const iconDx = includeLit ? new Float32Array(cw * ch) : null;
          const iconDy = includeLit ? new Float32Array(cw * ch) : null;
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

              const clampedD = Math.max(0, d);
              const edge = clamp(1 - clampedD / edgeDepth, 0, 1);
              const bend = edge * edge;
              const zFade = clamp(clampedD / Math.max(1, edgeDepth * 0.72), 0, 1);
              const smoothZ = zFade * zFade * (3 - 2 * zFade);

              // Normalized axis coordinates (along-rail vs cross-rail) for Liquid-Glass-Dock cap & join optics
              const alongAbs = isVertical ? Math.abs(py) / hh : Math.abs(px) / hw;
              const crossAbs = isVertical ? Math.abs(px) / hw : Math.abs(py) / hh;
              const crossN = isVertical ? nx : ny;
              const cap = (1 - 0.60 * smoothstep(0.48, 0.89, alongAbs)) * smoothstep(0.48, 0.80, Math.abs(crossN));
              const join = smoothstep(0.38, 0.64, alongAbs) * smoothstep(0.62, 0.84, crossAbs);
              const capProfile = Math.pow(clamp(1 - clampedD / capDepth, 0, 1), 0.60);

              const rX = isVertical ? refractCross : refractAlong;
              const rY = isVertical ? refractAlong : refractCross;
              let rawDx = -px * magnify * smoothZ - nx * bend * rX;
              let rawDy = -py * magnify * smoothZ - ny * bend * rY;
              if (isVertical) {
                rawDx += nx * cap * capShiftMax * capProfile;
              } else {
                rawDy += ny * cap * capShiftMax * capProfile;
              }

              // Clamp strictly inside [px1, w-px1] x [px1, h-px1] (zero Skia/WebView OOB dark-block artifacts)
              const srcX = clamp(px + rawDx, -(hw - px1), hw - px1);
              const srcY = clamp(py + rawDy, -(hh - px1), hh - px1);
              bgDx[i] = srcX - px;
              bgDy[i] = srcY - py;
              bgMax = Math.max(bgMax, Math.abs(bgDx[i]), Math.abs(bgDy[i]));

              if (includeLit && curlScale > 0.01 && d >= 0 && d < CURL_REACH + 2) {
                const [dx, dy] = curlRay(px, py, hw, hh, zoom, 6, curlScale);
                iconDx[i] = dx;
                iconDy[i] = dy;
                iconMax = Math.max(iconMax, Math.abs(dx), Math.abs(dy));
              }

              // Liquid-Glass-Dock crystalline meniscus rim + specular shine + 4-corner join sheen (zero rainbow smear)
              const rim = clamp(1 - clampedD / rimDepth, 0, 1);
              const shine = Math.pow(Math.abs(ny * 0.92 + nx * 0.40), 6);
              const glint = clamp((rim * shine * 0.52 + edge * shine * 0.075 + join * (0.045 + 0.075 * rim)), 0, 0.78);
              const rimHair = smoothstep(0, 1, clamp(1 - clampedD / 1.35, 0, 1));
              const lipSpec = (rimHair * (0.28 + 0.46 * Math.abs(crossN)) + glint) * (isDark ? 1.0 : 0.86);
              // Top & bottom optical dark meniscus arc band (signature iOS 26 overhanging lip refraction)
              const meniscusDark = (
                (cap * Math.pow(edge, 1.45) * (isDark ? 0.34 : 0.11)) +
                (0.24 * rim * (1 - shine * 0.65) + 0.065 * edge * (1 - shine)) * (isDark ? 1.0 : 0.38)
              );
              const lightA = clamp(lipSpec * insideA[i], 0, 0.88);
              const darkA = clamp(meniscusDark * insideA[i], 0, isDark ? 0.54 : 0.18);
              const outA = lightA + (1 - lightA) * darkA;
              if (outA > 1e-4) {
                // Cool crystal highlight (#e5f7ff top/bottom, #ffffff core, subtle warm/ice balance at joins)
                const hiR = 232 + join * 16;
                const hiG = 248 + join * 7;
                const hiB = 255;
                const darkR = isDark ? 6 : 24;
                const darkG = isDark ? 10 : 42;
                const darkB = isDark ? 18 : 64;
                const wL = lightA / outA;
                const wD = 1 - wL;
                rimR[i] = hiR * wL + darkR * wD;
                rimG[i] = hiG * wL + darkG * wD;
                rimB[i] = hiB * wL + darkB * wD;
                rimAlpha[i] = outA;
              }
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

          const bgMapUrl = encodeField(bgDx, bgDy, bgMax);
          const iconUrl = includeLit ? encodeField(iconDx, iconDy, iconMax) : '';

          const maskImg = ctx.createImageData(cw, ch);
          fillPixels(maskImg, 255, 255, 255, 0);
          for (let i = 0; i < cw * ch; i++) maskImg.data[i * 4 + 3] = Math.round(insideA[i] * 255);
          ctx.putImageData(maskImg, 0, 0);
          const maskUrl = canvas.toDataURL('image/png');

          const rimImg = ctx.createImageData(cw, ch);
          fillPixels(rimImg, 255, 255, 255, 0);
          for (let i = 0; i < cw * ch; i++) {
            const a = rimAlpha[i];
            if (a <= 1e-4) continue;
            const o = i * 4;
            rimImg.data[o] = Math.round(clamp(rimR[i], 0, 255));
            rimImg.data[o + 1] = Math.round(clamp(rimG[i], 0, 255));
            rimImg.data[o + 2] = Math.round(clamp(rimB[i], 0, 255));
            rimImg.data[o + 3] = Math.round(clamp(a * 255, 0, 255));
          }
          ctx.putImageData(rimImg, 0, 0);
          const rimUrl = canvas.toDataURL('image/png');

          const area = { x: 0, y: 0, width: w, height: h };

          // Filter 1: Crisp single-pass live backdrop refraction strictly aligned to userSpaceOnUse [0..w, 0..h]
          // Zero Gaussian blur primitives so top/bottom overhanging edges stay razor-sharp with natural curved refraction.
          const bgId = `feng-lg-bg-${++filterCounter}`;
          const bgFilter = svgEl('filter', {
            id: bgId,
            filterUnits: 'userSpaceOnUse',
            primitiveUnits: 'userSpaceOnUse',
            ...area,
            'color-interpolation-filters': 'sRGB'
          });
          const bgScale = bgMax * 2;
          bgFilter.append(
            svgEl('feImage', { href: bgMapUrl, ...area, preserveAspectRatio: 'none', result: 'refract-map' }),
            svgEl('feDisplacementMap', {
              in: 'SourceGraphic',
              in2: 'refract-map',
              scale: bgScale.toFixed(3),
              xChannelSelector: 'R',
              yChannelSelector: 'G',
              result: 'bent'
            }),
            svgEl('feImage', { href: maskUrl, ...area, preserveAspectRatio: 'none', result: 'shape' }),
            svgEl('feComposite', { in: 'bent', in2: 'shape', operator: 'in' })
          );
          defs.appendChild(bgFilter);

          // Filter 2: Lit active blue icon/label layer curl (only baked when SVG fallback is needed)
          let litId = '';
          if (includeLit) {
            litId = `feng-lg-lit-${++filterCounter}`;
            const litFilter = svgEl('filter', {
              id: litId,
              filterUnits: 'userSpaceOnUse',
              primitiveUnits: 'userSpaceOnUse',
              ...area,
              'color-interpolation-filters': 'sRGB'
            });
            const litScale = (iconMax * 2).toFixed(3);
            litFilter.append(
              svgEl('feImage', { href: iconUrl, ...area, preserveAspectRatio: 'none', result: 'field' }),
              svgEl('feDisplacementMap', {
                in: 'SourceGraphic',
                in2: 'field',
                scale: litScale,
                xChannelSelector: 'R',
                yChannelSelector: 'G',
                result: 'curled'
              }),
              svgEl('feImage', { href: maskUrl, ...area, preserveAspectRatio: 'none', result: 'lit-mask' }),
              svgEl('feComposite', { in: 'curled', in2: 'lit-mask', operator: 'in' })
            );
            defs.appendChild(litFilter);
          }

          evictOldestBake();
          const baked = {
            w,
            h,
            bgId,
            litId,
            bgFilter: `url(#${bgId})`,
            litFilter: litId ? `url(#${litId})` : 'none',
            rimUrl: `url("${rimUrl}")`,
            maskUrl: `url("${maskUrl}")`
          };
          bakeCache.set(key, baked);
          return baked;
        }

        // Pure geometry solver for portrait horizontal, landscape vertical, and compact segmented pills
        function liftedSize(axis, cross, compact, vertical) {
          // The vertical music rail has smaller icon-only cells than the bottom Dock.
          const ratio = compact ? COMPACT_WIDTH_RATIO : LIFT_WIDTH_RATIO;
          const extra = clamp(axis * (ratio - 1) / 2, compact || vertical ? 4 : 7, compact ? 9 : 14);
          const amount = cross * ((compact ? COMPACT_HEIGHT_RATIO : LIFT_HEIGHT_RATIO) - 1) / 2 + 4;
          const over = compact ? clamp(amount, 4, 7) : clamp(amount, 7, 9);
          return [Math.round(axis + extra * 2), Math.round(cross - 8 + over * 2)];
        }

        function deformLens(lag, stretch, flatten, velocity, dragging, direction, compact) {
          let left = Math.min(0, stretch), right = Math.max(0, stretch);
          let cross = 1 - .55 * Math.abs(stretch) - flatten;
          if (dragging) {
            const drag = .12 * Math.tanh(Math.abs(lag) / .12);
            if (lag > 0) left -= drag;
            else right += drag;
            cross -= Math.max(1.65 * drag, (compact ? .06 : .08) * Math.tanh(velocity / 4));
          } else {
            const compression = clamp(-lag * direction, 0, .4);
            left += compression * (1 + direction * .95) / 2;
            right -= compression * (1 - direction * .95) / 2;
            cross *= 1 + 1.15 * compression;
          }
          return { axis: 1 + right - left, cross, offset: (right + left) / 2 };
        }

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

          const zoomGain = compact ? (COMPACT_ZOOM - 1) : MAGNIFY_GAIN;
          const [along, across] = liftedSize(vertical ? restH : restW, vertical ? railW : railH, compact, vertical);
          const liftedW = vertical ? across : along;
          const liftedH = vertical ? along : across;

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

        // =========================================================================
        // STRICT Feng-Hypert/Liquid-Glass-Dock CANVAS 2D REFRACTION ENGINE
        // Faithful port of web/LiquidDock.html (Dark) & web/DoubleDock.html (Light):
        //   - Capsule distance field (edgeDepth=38, refract X/Y=22/17, cap=21, join caustics)
        //   - Real per-pixel RGB chroma split + 5-tap directional shoulder softening
        //   - Exact 1/180s spring dynamics (freq 51/32, damp 1.75/1.51, lift k=1120/c=51)
        //   - Works identically across Chromium, Android WebView, Safari & iOS < 26 WKWebView
        // =========================================================================
        let _lgNotePath = null;
        let _lgGearPath = null;
        function ensureMainIconPaths() {
          if (_lgNotePath && _lgGearPath) return;
          if (typeof Path2D !== 'function') return;
          _lgNotePath = new Path2D('M10 -27 Q10 -30 13 -31 L32 -35 Q36 -36 36 -32 L36 -19 Q36 -16 33 -16 L16 -12 L16 23 C16 39 -6 41 -7 27 C-8 19 0 16 10 15 Z');
          _lgGearPath = new Path2D();
          for (let i = 0; i < 8; i++) {
            const a = (i * Math.PI) / 4;
            for (const [gx, gy] of [[-9, -28], [-6, -36], [6, -36], [9, -28]]) {
              _lgGearPath.lineTo(gx * Math.cos(a) - gy * Math.sin(a), gx * Math.sin(a) + gy * Math.cos(a));
            }
          }
          _lgGearPath.closePath();
        }

        function lgDrawMainIcon(g, i, fill) {
          ensureMainIconPaths();
          g.lineJoin = g.lineCap = 'round';
          const round = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
          const box = (x, y, w, h, r, solid = fill, line = 6) => {
            const n = solid ? 0 : line / 2;
            round(x + n, y + n, w - 2 * n, h - 2 * n, Math.max(0, r - n));
            if (solid) g.fill();
            else { g.lineWidth = line; g.stroke(); }
          };
          if (i === 0) {
            for (const y of [-22, -9, 4]) box(-36, y, 36, 5, 2.5, true);
            if (_lgNotePath) g.fill(_lgNotePath);
          } else if (i === 1) {
            for (let j = 0; j < 2; j++) {
              const bw = 44 + j * 14;
              round(-bw / 2, -38 + 10 * j, bw, 5, [5, 5, 0, 0]);
              g.fill();
            }
            box(-36, -18, 72, 57, 10);
          } else if (i === 2) {
            for (let j = 0; j < 3; j++) box(-45 + 32 * j, -14 - 10 * j, 26, 48 + 10 * j, 7);
          } else if (_lgGearPath) {
            g.lineWidth = 5.6;
            if (fill) {
              const solid = new Path2D(_lgGearPath);
              solid.moveTo(12.5, 0);
              solid.arc(0, 0, 12.5, 0, 2 * Math.PI);
              g.fill(solid, 'evenodd');
              g.lineWidth = 2;
              g.stroke(_lgGearPath);
            } else {
              g.stroke(_lgGearPath);
              g.beginPath();
              g.arc(0, 0, 10.8, 0, 2 * Math.PI);
              g.stroke();
            }
          }
        }

        function createLiquidCanvasEngine({ rail, buttons, isCompact, pillSurface, onAsyncRepaint }) {
          if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
          if (typeof window !== 'undefined' && window.__fengForceDockLensFallback) return null;
          const view = document.createElement('canvas');
          view.className = 'dock-liquid-canvas';
          view.setAttribute('aria-hidden', 'true');
          const ctx = typeof view.getContext === 'function' ? view.getContext('2d') : null;
          if (!ctx || typeof ctx.roundRect !== 'function' || typeof ctx.createImageData !== 'function' || typeof ctx.getImageData !== 'function') {
            return null;
          }
          rail.appendChild(view);
          rail.classList.add('has-liquid-canvas');

          const makeSurf = (w, h, read = false) => {
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(w));
            c.height = Math.max(1, Math.round(h));
            return c.getContext('2d', { willReadFrequently: read });
          };
          const capsulePath = (g, x, y, w, h) => {
            const r = Math.min(w, h) * 0.5;
            g.beginPath();
            g.roundRect(x - w * 0.5, y - h * 0.5, w, h, r);
          };
          const makeGrad = (g, x0, y0, x1, y1, stops) => {
            const a = g.createLinearGradient(x0, y0, x1, y1);
            for (const [t, col] of stops) a.addColorStop(t, col);
            return a;
          };
          const smooth = (a, b, v) => {
            const t = clamp((v - a) / Math.max(1e-5, b - a), 0, 1);
            return t * t * (3 - 2 * t);
          };

          let vertical = false;
          let isDark = true;
          let u = 0.32;
          let baseW = 1050;
          let baseH = 186;
          let padX = 72;
          let padY = 56;
          let W = 1194;
          let H = 298;
          let CX = W / 2;
          let CY = H / 2;
          let scale = 1;
          let sw = 1;
          let sh = 1;
          let centers = [];
          let itemWidths = [];
          let pitch = 254;
          let restAlong = 286;
          let liftedAlong = 347;
          let strip = 350;
          let flat = 63;
          let ready = false;
          let destroyed = false;

          let back = null;
          let frost = null;
          let source = null;
          let lens = null;
          let pixels = null;
          let maps = null;
          let sampleBuffer = null;
          let sampledLift = -1;
          let backdropDirty = true;
          let normalTiles = [];
          let activeTiles = [];
          let compactIconImgs = [];
          let compactIconKey = '';

          const parseAuroraRgb = () => {
            const fallbackDark = [[38, 128, 198], [94, 84, 178], [32, 166, 170]];
            const fallbackLight = [[198, 220, 240], [212, 226, 242], [190, 214, 236]];
            const out = isDark ? fallbackDark : fallbackLight;
            if (typeof cachedAuroraColors !== 'undefined' && cachedAuroraColors && typeof parseRgbTriplet === 'function') {
              const p1 = parseRgbTriplet(cachedAuroraColors.c1, null);
              const p2 = parseRgbTriplet(cachedAuroraColors.c2, null);
              const p3 = parseRgbTriplet(cachedAuroraColors.c3, null);
              if (p1 && p2 && p3) return [p1, p2, p3];
            }
            return out;
          };

          const paintBack = () => {
            if (!ready || sw < 2 || sh < 2) return;
            back = makeSurf(sw, sh, true);
            const g = back;
            const [c1, c2, c3] = parseAuroraRgb();
            if (isDark) {
              g.fillStyle = '#090c14';
              g.fillRect(0, 0, sw, sh);
              // Subtle curved aurora light bands inspired by LiquidDock.html paintTide + live cover palette
              const gr1 = g.createLinearGradient(0, 0, sw, sh);
              gr1.addColorStop(0, `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, 0.24)`);
              gr1.addColorStop(0.48, `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, 0.22)`);
              gr1.addColorStop(1, `rgba(${c3[0]}, ${c3[1]}, ${c3[2]}, 0.20)`);
              g.fillStyle = gr1;
              g.fillRect(0, 0, sw, sh);
              const band = g.createLinearGradient(0, sh * 0.14, sw * 0.9, sh * 0.88);
              band.addColorStop(0, 'rgba(255,255,255,0)');
              band.addColorStop(0.46, `rgba(${Math.min(255, c1[0] + 45)}, ${Math.min(255, c1[1] + 55)}, ${Math.min(255, c1[2] + 65)}, 0.18)`);
              band.addColorStop(0.56, 'rgba(6,8,14,0.34)');
              band.addColorStop(1, 'rgba(255,255,255,0)');
              g.fillStyle = band;
              g.fillRect(0, 0, sw, sh);
            } else {
              const grL = g.createLinearGradient(0, 0, sw, sh);
              grL.addColorStop(0, '#f4f8fc');
              grL.addColorStop(0.55, '#eaf1f8');
              grL.addColorStop(1, '#e1ebf5');
              g.fillStyle = grL;
              g.fillRect(0, 0, sw, sh);
            }

            // Sample real custom home wallpaper at exact object-fit:cover viewport alignment when active
            try {
              const bgLayer = typeof document.getElementById === 'function' ? document.getElementById('home-custom-bg-layer') : null;
              const bgImg = typeof document.getElementById === 'function' ? document.getElementById('home-custom-bg-img') : null;
              if (bgLayer && !bgLayer.classList.contains('hidden') && bgImg && bgImg.complete && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0) {
                const rect = view.getBoundingClientRect();
                if (rect && rect.width > 10 && rect.height > 10) {
                  const vw = window.innerWidth || 390;
                  const vh = window.innerHeight || 844;
                  const imgW = bgImg.naturalWidth;
                  const imgH = bgImg.naturalHeight;
                  const ratio = Math.max(vw / imgW, vh / imgH);
                  const dx = ((vw - imgW * ratio) / 2 - rect.left) * (sw / rect.width);
                  const dy = ((vh - imgH * ratio) / 2 - rect.top) * (sh / rect.height);
                  const dw = imgW * ratio * (sw / rect.width);
                  const dh = imgH * ratio * (sh / rect.height);
                  g.drawImage(bgImg, dx, dy, dw, dh);
                  const dimPct = (typeof state !== 'undefined' && state.diy && Number.isFinite(state.diy.homeDim)) ? state.diy.homeDim : 38;
                  if (isDark && dimPct > 0) {
                    g.fillStyle = `rgba(0, 0, 0, ${clamp(dimPct / 100, 0, 0.88)})`;
                    g.fillRect(0, 0, sw, sh);
                  } else if (!isDark) {
                    g.fillStyle = 'rgba(235, 243, 250, 0.42)';
                    g.fillRect(0, 0, sw, sh);
                  }
                  // Verify canvas is not tainted before keeping wallpaper pixels
                  g.getImageData(0, 0, 1, 1);
                }
              }
            } catch {
              // Tainted cross-origin wallpaper: redraw clean aurora fallback
              g.fillStyle = isDark ? '#090c14' : '#edf3f9';
              g.fillRect(0, 0, sw, sh);
            }

            // Downsampled frosted blur surface (exact LiquidDock.html 50x12 fast frost)
            frost = makeSurf(sw, sh);
            const fw = vertical ? 12 : 50;
            const fh = vertical ? 50 : 12;
            const tiny = makeSurf(fw, fh);
            tiny.drawImage(back.canvas, 0, 0, fw, fh);
            frost.imageSmoothingQuality = 'high';
            frost.drawImage(tiny.canvas, 0, 0, sw, sh);
            backdropDirty = false;
            sampledLift = -1;
          };

          const getInkColor = (active) => {
            if (active) {
              if (isDark) return '#36baf5';
              try {
                const v = getComputedStyle(rail).getPropertyValue('--fog-blue').trim();
                return v || '#08669f';
              } catch {
                return '#08669f';
              }
            }
            return isDark ? '#fdfcfe' : '#182436';
          };

          const buildTiles = () => {
            if (!ready) return;
            const tileW = vertical ? 174 : Math.max(180, Math.ceil(pitch * 1.15));
            const tileH = vertical ? Math.max(170, Math.ceil(pitch * 1.15)) : 220;
            const tw = Math.max(2, Math.ceil(tileW * scale));
            const th = Math.max(2, Math.ceil(tileH * scale));
            const makeTile = (idx, active) => {
              const g = makeSurf(tw, th);
              g.scale(scale, scale);
              g.translate(tileW * 0.5, tileH * 0.5);
              const ink = getInkColor(active);
              g.fillStyle = ink;
              g.strokeStyle = ink;
              g.textAlign = 'center';
              g.textBaseline = 'middle';

              if (!isCompact) {
                const btn = buttons[idx];
                const lblEl = btn && btn.querySelector ? btn.querySelector('.dock-label') : null;
                const name = ((lblEl && lblEl.textContent) || (btn && btn.textContent) || '').trim();
                if (vertical) {
                  g.save();
                  g.scale(0.92, 0.92);
                  lgDrawMainIcon(g, idx, active);
                  g.restore();
                } else {
                  g.save();
                  g.translate(0, -22);
                  lgDrawMainIcon(g, idx, active);
                  g.restore();
                  g.font = `${active ? '600' : '500'} 30px "PingFang SC","Noto Sans SC Medium","Microsoft YaHei UI",sans-serif`;
                  g.fillText(name, 0, 46);
                }
              } else {
                const btn = buttons[idx];
                const lblEl = btn && btn.querySelector ? btn.querySelector('.dock-label') : null;
                const name = ((lblEl && lblEl.textContent) || (btn && btn.textContent) || '').trim();
                let fontPx = 12;
                let fontFam = '"PingFang SC","Noto Sans SC Medium","Microsoft YaHei UI",sans-serif';
                try {
                  const cs = getComputedStyle(lblEl || btn);
                  const parsed = parseFloat(cs.fontSize);
                  if (Number.isFinite(parsed) && parsed > 6) fontPx = parsed;
                  if (cs.fontFamily) fontFam = cs.fontFamily;
                } catch {}
                const designFont = clamp(fontPx / u, 38, 76);
                g.font = `${active ? '600' : '500'} ${designFont.toFixed(1)}px ${fontFam}`;
                const iconEntry = compactIconImgs[idx];
                const iconImg = iconEntry ? (active ? iconEntry.active : iconEntry.normal) : null;
                const hasSvg = Boolean(btn && btn.querySelector && btn.querySelector('svg'));
                const iconSize = clamp(14.5 / u, 50, 82);
                const gap = clamp(6 / u, 16, 36);
                const textW = g.measureText(name).width;
                if (hasSvg && iconImg && iconImg.complete && iconImg.naturalWidth > 0) {
                  const totalW = iconSize + gap + textW;
                  const startX = -totalW * 0.5;
                  g.drawImage(iconImg, startX, -iconSize * 0.5, iconSize, iconSize);
                  g.fillText(name, startX + iconSize + gap + textW * 0.5, 2);
                } else {
                  g.fillText(name, 0, 2);
                }
              }
              return { canvas: g.canvas, w: tileW, h: tileH };
            };
            normalTiles = buttons.map((_, i) => makeTile(i, false));
            activeTiles = buttons.map((_, i) => makeTile(i, true));
            sampledLift = -1;
          };

          const ensureCompactIcons = () => {
            if (!isCompact || typeof Image === 'undefined' || typeof XMLSerializer === 'undefined') return;
            const key = `${isDark ? 'd' : 'l'}|${getInkColor(true)}|${buttons.length}`;
            if (key === compactIconKey && compactIconImgs.length === buttons.length) return;
            compactIconKey = key;
            const normalInk = getInkColor(false);
            const activeInk = getInkColor(true);
            compactIconImgs = buttons.map((btn) => {
              const svg = btn && btn.querySelector ? btn.querySelector('svg') : null;
              if (!svg) return null;
              const makeImg = (color) => {
                const clone = svg.cloneNode(true);
                clone.setAttribute('xmlns', SVG_NS);
                clone.setAttribute('width', '64');
                clone.setAttribute('height', '64');
                clone.setAttribute('color', color);
                clone.style.color = color;
                const raw = new XMLSerializer().serializeToString(clone).replace(/currentColor/g, color);
                const img = new Image();
                img.onload = () => {
                  if (destroyed || key !== compactIconKey) return;
                  buildTiles();
                  if (typeof onAsyncRepaint === 'function') onAsyncRepaint();
                };
                img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(raw);
                return img;
              };
              return { normal: makeImg(normalInk), active: makeImg(activeInk) };
            });
          };

          // Exact LiquidDock.html / DoubleDock.html setupLens():
          // Precomputes 8-float-per-pixel refraction + RGB chroma split + 4-corner join caustic lookup table
          const setupLens = () => {
            const lw = vertical ? Math.ceil(224 * scale) : Math.ceil(strip * scale);
            const lh = vertical ? Math.ceil(strip * scale) : Math.ceil(224 * scale);
            lens = makeSurf(lw, lh);
            pixels = lens.createImageData(lw, lh);
            maps = new Float32Array(lw * lh * 8);
            const ss = vertical ? (lh / strip) : (lw / strip);
            for (let j = 0, k = 0; j < lh; j++) {
              const py = (j + 0.5 - lh / 2) / ss;
              for (let i = 0; i < lw; i++, k += 8) {
                const px = (i + 0.5 - lw / 2) / ss;
                // Canonical capsule coordinates: uAxis along rail, vAxis across rail
                const uAxis = vertical ? py : px;
                const vAxis = vertical ? px : py;
                const du = uAxis - clamp(uAxis, -flat, flat);
                const rad = Math.hypot(du, vAxis) || 0.00001;
                const nu = du / rad;
                const nv = vAxis / rad;
                const depth = 111.5 - rad;
                if (depth < -0.7) continue;

                const edge = clamp(1 - depth / 38, 0, 1);
                const bend = edge * edge;
                const ax = Math.abs(uAxis) - flat + 63;
                const ay = Math.abs(vAxis);
                const cap = (1 - 0.6 * smooth(84, 155, ax)) * smooth(0.48, 0.80, Math.abs(nv));
                const join = smooth(66, 112, ax) * smooth(70, 91, ay);
                const chroma = (3.45 * bend + 0.45 * edge) * (1 - 0.74 * cap);
                const rim = clamp(1 - depth / 3.5, 0, 1);
                const shine = Math.pow(Math.abs(nv * 0.92 + nu * 0.4), 6);

                const mapU = uAxis - 22 * bend * nu;
                const mapV = vAxis - 17 * bend * nv + nv * cap * 21 * Math.pow(clamp(1 - depth / 42, 0, 1), 0.60);
                const dispU = nu * chroma;
                const dispV = nv * (chroma * (1 - join) - join * (1.9 + 0.55 * Math.sign(uAxis * vAxis)));

                maps[k] = vertical ? mapV : mapU;
                maps[k + 1] = vertical ? mapU : mapV;
                maps[k + 2] = vertical ? dispV : dispU;
                maps[k + 3] = vertical ? dispU : dispV;
                maps[k + 4] = clamp((depth + 0.42) * ss, 0, 1);
                if (isDark) {
                  maps[k + 5] = 1 - 0.36 * rim - 0.12 * edge;
                  maps[k + 6] = rim * shine * 111 + edge * shine * 10 + join * (7 + 9 * rim);
                } else {
                  maps[k + 5] = 1 - 0.024 * rim - 0.055 * Math.exp(-Math.pow((depth - 18) / 12, 2)) * (0.17 + 0.83 * smooth(-0.55, 0.6, -nv)) - 0.024 * bend;
                  maps[k + 6] = rim * shine * 14 + 3.2 * edge + join * 3;
                }
                maps[k + 7] = join;
              }
            }
          };

          // Exact LiquidDock.html bilinear channel sampler + 5-tap directional shoulder softening
          const channel = (buf, x, y, c) => {
            const ix = x | 0;
            const iy = y | 0;
            const fx = x - ix;
            const fy = y - iy;
            const o = ((iy * sw + ix) << 2) + c;
            const t = o + (sw << 2);
            const a = buf[o] + (buf[o + 4] - buf[o]) * fx;
            const b = buf[t] + (buf[t + 4] - buf[t]) * fx;
            return a + (b - a) * fy;
          };

          const shoulder = (buf, x, y, c, r) => {
            const center = channel(buf, x, y, c);
            if (r < 0.1) return center;
            if (vertical) {
              const x1 = clamp(x - r, 2, sw - 4), x2 = clamp(x + r, 2, sw - 4);
              const x3 = clamp(x - 2 * r, 2, sw - 4), x4 = clamp(x + 2 * r, 2, sw - 4);
              return center * 0.30 + (channel(buf, x1, y, c) + channel(buf, x2, y, c)) * 0.23
                + (channel(buf, x3, y, c) + channel(buf, x4, y, c)) * 0.12;
            }
            const y1 = clamp(y - r, 2, sh - 4), y2 = clamp(y + r, 2, sh - 4);
            const y3 = clamp(y - 2 * r, 2, sh - 4), y4 = clamp(y + 2 * r, 2, sh - 4);
            return center * 0.30 + (channel(buf, x, y1, c) + channel(buf, x, y2, c)) * 0.23
              + (channel(buf, x, y3, c) + channel(buf, x, y4, c)) * 0.12;
          };

          const refract = (cx, cy, w, h, strength) => {
            if (!sampleBuffer || !maps || !pixels) return;
            const buf = sampleBuffer;
            const out = pixels.data;
            const sx = scale * w / (vertical ? 224 : strip);
            const sy = scale * h / (vertical ? strip : 224);
            const ox = cx * scale;
            const oy = cy * scale;
            const minEdge = (vertical ? padY : padX) + restAlong * 0.52;
            const axisCenter = vertical ? cy : cx;
            const axisTotal = vertical ? H : W;
            const nearStart = clamp((axisCenter - minEdge) / 72, 0.12, 1);
            const nearEnd = clamp((axisTotal - axisCenter - minEdge) / 72, 0.12, 1);
            const maxX = Math.max(4, sw - 6);
            const maxY = Math.max(4, sh - 6);

            for (let k = 0, p = 0; k < maps.length; k += 8, p += 4) {
              const alpha = maps[k + 4];
              if (!alpha) {
                out[p + 3] = 0;
                continue;
              }
              const x = clamp(ox + maps[k] * sx, 4, maxX);
              const y = clamp(oy + maps[k + 1] * sy, 4, maxY);
              const axisMap = vertical ? maps[k + 1] : maps[k];
              const spread = scale * strength * (axisMap < 0 ? nearStart : nearEnd);
              const dx = maps[k + 2] * spread;
              const dy = maps[k + 3] * spread;
              const shade = maps[k + 5];
              const glint = maps[k + 6];
              const join = maps[k + 7];
              const soft = join * scale * (isDark ? 2.1 : 1.55) * strength;
              const rx = clamp(x - dx, 2, sw - 4), ry = clamp(y - dy, 2, sh - 4);
              const gx = clamp(x + dx * 0.25, 2, sw - 4), gy = clamp(y + dy * 0.25, 2, sh - 4);
              const bx = clamp(x + dx, 2, sw - 4), by = clamp(y + dy, 2, sh - 4);

              let cr = shoulder(buf, rx, ry, 0, soft) * shade + glint * 0.93;
              let cg = shoulder(buf, gx, gy, 1, soft) * shade + glint + join * 5;
              let cb = shoulder(buf, bx, by, 2, soft) * shade + glint * 1.05;
              if (!isDark && join > 0) {
                const glimmer = join * strength;
                cb -= glimmer * (axisMap < 0 ? 8 : 0);
                cr -= glimmer * (axisMap > 0 ? 7 : 0);
              }
              out[p] = clamp(cr, 0, 255);
              out[p + 1] = clamp(cg, 0, 255);
              out[p + 2] = clamp(cb, 0, 255);
              out[p + 3] = Math.round(255 * alpha);
            }
            lens.putImageData(pixels, 0, 0);
          };

          const drawPanel = (g, l, forSource) => {
            const extraAlong = isCompact ? 26 : 34;
            const pw = vertical ? (baseW + 9 * l) : (baseW + extraAlong * l);
            const ph = vertical ? (baseH + 28 * l) : (baseH + 9 * l);
            const x0 = CX - pw * 0.5;
            const y0 = CY - ph * 0.5;

            if (isDark) {
              g.save();
              capsulePath(g, CX, CY, pw, ph);
              if (forSource) {
                g.shadowColor = 'rgba(0,0,0,.65)';
                g.shadowBlur = 22 * scale;
                g.shadowOffsetY = 10 * scale;
                g.fillStyle = '#101016';
                g.fill();
                g.restore();
                g.save();
                capsulePath(g, CX, CY, pw, ph);
                g.clip();
                if (frost) {
                  g.globalAlpha = 0.57;
                  g.drawImage(frost.canvas, 0, 0, W, H);
                  g.globalAlpha = 1;
                }
                g.fillStyle = `rgba(156,150,157,${(0.225 + l * 0.15).toFixed(3)})`;
                g.fillRect(0, 0, W, H);
              } else {
                g.shadowColor = 'rgba(0,0,0,.50)';
                g.shadowBlur = 20 * scale;
                g.shadowOffsetY = 9 * scale;
                g.fillStyle = `rgba(16,16,22,${(0.42 + l * 0.06).toFixed(3)})`;
                g.fill();
                g.restore();
                g.save();
                capsulePath(g, CX, CY, pw, ph);
                g.clip();
                g.fillStyle = `rgba(156,150,157,${(0.155 + l * 0.115).toFixed(3)})`;
                g.fillRect(0, 0, W, H);
              }
              const sheen = vertical
                ? makeGrad(g, x0, 0, x0 + pw, 0, [[0, '#ffffff18'], [0.1, '#ffffff06'], [0.38, '#00000003'], [0.82, '#11111b11'], [0.97, '#ffffff07'], [1, '#ffffff1c']])
                : makeGrad(g, 0, y0, 0, y0 + ph, [[0, '#ffffff18'], [0.1, '#ffffff06'], [0.38, '#00000003'], [0.82, '#11111b11'], [0.97, '#ffffff07'], [1, '#ffffff1c']]);
              g.fillStyle = sheen;
              g.fillRect(0, 0, W, H);
              g.restore();

              capsulePath(g, CX, CY, pw, ph);
              g.lineWidth = 2.35;
              g.strokeStyle = vertical
                ? makeGrad(g, x0, 0, x0 + pw, 0, [[0, '#ffffff47'], [0.16, '#ffffff21'], [0.52, '#00000045'], [0.82, '#ffffff13'], [1, '#ffffff4d']])
                : makeGrad(g, 0, y0, 0, y0 + ph, [[0, '#ffffff47'], [0.16, '#ffffff21'], [0.52, '#00000045'], [0.82, '#ffffff13'], [1, '#ffffff4d']]);
              g.stroke();
              g.lineWidth = 1.25;
              capsulePath(g, CX, CY, pw + 3, ph + 3);
              g.strokeStyle = '#00000084';
              g.stroke();
            } else {
              // Exact DoubleDock.html light fog-blue glass panel
              g.save();
              capsulePath(g, CX, CY, pw, ph);
              g.shadowColor = 'rgba(33,63,102,.13)';
              g.shadowBlur = 22 * scale;
              g.shadowOffsetY = 9 * scale;
              if (forSource) {
                g.fillStyle = vertical
                  ? makeGrad(g, x0, 0, x0 + pw, 0, [[0, '#fdfeff'], [0.22, '#f8fbfe'], [0.8, '#f3f8fc'], [1, '#f9fbff']])
                  : makeGrad(g, 0, y0, 0, y0 + ph, [[0, '#fdfeff'], [0.22, '#f8fbfe'], [0.8, '#f3f8fc'], [1, '#f9fbff']]);
              } else {
                g.fillStyle = vertical
                  ? makeGrad(g, x0, 0, x0 + pw, 0, [[0, 'rgba(250,253,255,0.72)'], [0.3, 'rgba(241,247,252,0.60)'], [1, 'rgba(246,250,255,0.68)']])
                  : makeGrad(g, 0, y0, 0, y0 + ph, [[0, 'rgba(250,253,255,0.72)'], [0.3, 'rgba(241,247,252,0.60)'], [1, 'rgba(246,250,255,0.68)']]);
              }
              g.fill();
              g.shadowColor = 'transparent';
              g.lineWidth = 2.6;
              g.strokeStyle = vertical
                ? makeGrad(g, x0, 0, x0 + pw, 0, [[0, '#ffffff'], [0.48, '#59779759'], [0.85, '#7998b73d'], [1, '#ffffffec']])
                : makeGrad(g, 0, y0, 0, y0 + ph, [[0, '#ffffff'], [0.48, '#59779759'], [0.85, '#7998b73d'], [1, '#ffffffec']]);
              g.stroke();
              g.restore();
            }
          };

          const drawTiles = (g, tiles, ratio, size) => {
            const midAxis = vertical ? CY : CX;
            for (let i = 0; i < tiles.length; i++) {
              const tile = tiles[i];
              if (!tile) continue;
              const axis = midAxis + (centers[i] - midAxis) * ratio;
              const drawW = tile.w * size;
              const drawH = tile.h * size;
              const dx = vertical ? (CX - drawW * 0.5) : (axis - drawW * 0.5);
              const dy = vertical ? (axis - drawH * 0.5) : (CY - drawH * 0.5);
              g.drawImage(tile.canvas, dx, dy, drawW, drawH);
            }
          };

          const resize = (lay, darkFlag) => {
            if (destroyed || !lay || !lay.railW || !lay.railH) return false;
            vertical = Boolean(lay.vertical);
            isDark = Boolean(darkFlag);
            u = (vertical ? lay.railW : lay.railH) / 186;
            if (!Number.isFinite(u) || u <= 0.02) return false;

            const n = lay.items.length;
            if (!n) return false;

            if (vertical) {
              baseW = 186;
              baseH = lay.railH / u;
              padX = 56;
              padY = 72;
            } else {
              baseW = lay.railW / u;
              baseH = 186;
              padX = 72;
              padY = 56;
            }
            W = Math.round(baseW + padX * 2);
            H = Math.round(baseH + padY * 2);
            CX = W * 0.5;
            CY = H * 0.5;

            const cssW = W * u;
            const cssH = H * u;
            view.style.left = `${-(padX * u).toFixed(2)}px`;
            view.style.top = `${-(padY * u).toFixed(2)}px`;
            view.style.width = `${cssW.toFixed(2)}px`;
            view.style.height = `${cssH.toFixed(2)}px`;

            const dpr = Math.min(2.25, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
            const rawScale = (vertical ? (cssH * dpr / H) : (cssW * dpr / W)) * (isCompact ? 1.12 : 1.24);
            scale = clamp(rawScale, isCompact ? 0.34 : 0.64, isCompact ? 0.92 : 1.45);
            sw = view.width = Math.max(2, Math.round(W * scale));
            sh = view.height = Math.max(2, Math.round(H * scale));
            scale = vertical ? (sh / H) : (sw / W);

            centers = lay.items.map((it) => (vertical ? (padY + it.cy / u) : (padX + it.cx / u)));
            itemWidths = lay.items.map((it) => (vertical ? (it.h / u) : (it.w / u)));
            pitch = n > 1 ? (centers[n - 1] - centers[0]) / (n - 1) : (vertical ? baseH : baseW);

            if (isCompact) {
              const maxBtn = Math.max(...itemWidths);
              restAlong = clamp(maxBtn, 210, (baseW / n) * 1.06);
              liftedAlong = restAlong + 68;
            } else if (vertical) {
              restAlong = clamp(pitch * 1.12, 170, (baseH / n) * 1.14);
              liftedAlong = restAlong + 48;
            } else {
              restAlong = clamp(pitch * 1.126, 256, (baseW / n) * 1.15);
              liftedAlong = restAlong + 61;
            }
            strip = Math.max(228, Math.round(liftedAlong + 3));
            flat = Math.max(0, (strip - 224) * 0.5);

            source = makeSurf(sw, sh, true);
            ready = true;
            sampledLift = -1;
            ensureCompactIcons();
            paintBack();
            buildTiles();
            setupLens();
            return true;
          };

          const renderFrame = ({ pos, vel, lift, collapsed, reduced }) => {
            if (destroyed || !ready) return;
            if (collapsed) {
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.clearRect(0, 0, sw, sh);
              if (pillSurface && pillSurface.style && pillSurface.style.transform) {
                pillSurface.style.transform = '';
              }
              return;
            }

            const n = centers.length;
            const l = reduced ? 0 : clamp(lift, 0, 1);
            const full = reduced ? 0 : clamp(lift, 0, 1.13);
            const r = 0.970 + 0.030 * l;
            const midAxis = vertical ? CY : CX;
            const spreadRatio = r + (isCompact ? 0.015 : 0.025) * l;

            // Interpolate center & resting width smoothly across continuous fractional pos
            const clampedPos = clamp(pos, 0, Math.max(0, n - 1));
            const lo = Math.floor(clampedPos);
            const hi = Math.min(n - 1, lo + 1);
            const f = clampedPos - lo;
            const overPos = pos - clampedPos;
            const baseAxis = centers[lo] + (centers[hi] - centers[lo]) * f + overPos * pitch;
            const axis = midAxis + (baseAxis - midAxis) * spreadRatio;
            const curRestAlong = isCompact
              ? (itemWidths[lo] + (itemWidths[hi] - itemWidths[lo]) * f)
              : restAlong;

            const speed = clamp(Math.abs(vel) * 0.026, 0, 1);
            const growAlong = (liftedAlong - restAlong) * full + speed * 21 * l;
            const alongSize = curRestAlong + growAlong;
            const acrossSize = 162 + 60 * full - 7 * speed * l;

            const w = vertical ? acrossSize : alongSize;
            const h = vertical ? alongSize : acrossSize;
            const x = vertical ? (CX - l) : axis;
            const y = vertical ? axis : (CY - l);

            // Sync underlying .dock-pill-surface CSS backdrop-blur scale in lockstep with panel(g, l)
            if (pillSurface && pillSurface.style) {
              if (l > 0.004) {
                const extraAlong = isCompact ? 26 : 34;
                const psX = vertical ? ((baseW + 9 * l) / baseW) : ((baseW + extraAlong * l) / baseW);
                const psY = vertical ? ((baseH + 28 * l) / baseH) : ((baseH + 9 * l) / baseH);
                pillSurface.style.transform = `scale(${psX.toFixed(4)}, ${psY.toFixed(4)})`;
              } else if (pillSurface.style.transform) {
                pillSurface.style.transform = '';
              }
            }

            const activeZoom = 0.97 + (isCompact ? 0.148 : 0.218) * l;

            // Rebuild offscreen refraction source ONLY when lift or backdrop changes (zero per-frame readback while steady!)
            if (l > 0.002 && (Math.abs(sampledLift - l) > 0.0005 || backdropDirty)) {
              if (backdropDirty || !back) paintBack();
              source.setTransform(1, 0, 0, 1, 0, 0);
              source.drawImage(back.canvas, 0, 0);
              source.setTransform(scale, 0, 0, scale, 0, 0);
              drawPanel(source, l, true);
              drawTiles(source, activeTiles, r, activeZoom);
              sampleBuffer = source.getImageData(0, 0, sw, sh).data;
              sampledLift = l;
            }

            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            ctx.clearRect(0, 0, W, H);
            drawPanel(ctx, l, false);

            // Even-odd clip outside lens capsule -> draw normal outline icons
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, W, H);
            ctx.roundRect(x - w * 0.5 + 0.5, y - h * 0.5 + 0.5, Math.max(1, w - 1), Math.max(1, h - 1), Math.min(w, h) * 0.5);
            ctx.clip('evenodd');
            drawTiles(ctx, normalTiles, r, r);
            ctx.restore();

            // Lens capsule interior: resting neutral capsule (1 - l) + real pixel-refracted lens (l)
            ctx.save();
            capsulePath(ctx, x, y, w, h);
            if (l > 0.004) {
              if (isDark) {
                ctx.shadowColor = `rgba(0,0,0,${(0.35 * l).toFixed(3)})`;
                ctx.shadowBlur = 13 * scale;
                ctx.shadowOffsetY = 4 * scale;
                ctx.strokeStyle = `rgba(0,0,0,${(0.46 * l).toFixed(3)})`;
                ctx.lineWidth = 1.4;
                ctx.stroke();
              } else {
                ctx.shadowColor = `rgba(28,25,33,${(0.085 * l).toFixed(3)})`;
                ctx.shadowBlur = 22 * scale;
                ctx.shadowOffsetY = 16 * l * scale;
                ctx.fillStyle = '#f7faff';
                ctx.fill();
                ctx.shadowColor = 'transparent';
              }
            }
            ctx.clip();
            ctx.shadowColor = 'transparent';
            if (l < 1) {
              ctx.fillStyle = isDark
                ? `rgba(5,6,12,${(0.555 * (1 - l)).toFixed(3)})`
                : `rgba(98,130,162,${(0.135 * (1 - l)).toFixed(3)})`;
              ctx.fill();
              ctx.globalAlpha = 1 - l;
              drawTiles(ctx, activeTiles, r, activeZoom);
            }
            if (l > 0.002 && sampleBuffer) {
              refract(x, y, w, h, l);
              ctx.globalAlpha = l;
              ctx.drawImage(lens.canvas, x - w * 0.5, y - h * 0.5, w, h);
            }
            ctx.restore();

            // Exact LiquidDock.html / DoubleDock.html outer specular bevel rim stroke
            if (l > 0.005) {
              ctx.save();
              ctx.globalAlpha = l;
              if (isDark) {
                ctx.lineWidth = 1.6;
                capsulePath(ctx, x, y, w - 2, h - 2);
                ctx.strokeStyle = vertical
                  ? makeGrad(ctx, x - w * 0.5, 0, x + w * 0.5, 0, [[0, '#e4f6ff86'], [0.12, '#7478804f'], [0.35, '#00000077'], [0.76, '#00030f89'], [1, '#e7ffff79']])
                  : makeGrad(ctx, 0, y - h * 0.5, 0, y + h * 0.5, [[0, '#e4f6ff86'], [0.12, '#7478804f'], [0.35, '#00000077'], [0.76, '#00030f89'], [1, '#e7ffff79']]);
                ctx.stroke();
              } else {
                ctx.lineWidth = 1.65;
                capsulePath(ctx, x, y, w - 1, h - 1);
                ctx.strokeStyle = vertical
                  ? makeGrad(ctx, x - w * 0.5, 0, x + w * 0.5, 0, [[0, '#47445240'], [0.12, '#36323b32'], [0.5, '#39353f61'], [0.8, '#46414a45'], [1, '#3b36474a']])
                  : makeGrad(ctx, 0, y - h * 0.5, 0, y + h * 0.5, [[0, '#47445240'], [0.12, '#36323b32'], [0.5, '#39353f61'], [0.8, '#46414a45'], [1, '#3b36474a']]);
                ctx.stroke();
                capsulePath(ctx, x, y, w - 5, h - 5);
                ctx.lineWidth = 2.1;
                ctx.strokeStyle = vertical
                  ? makeGrad(ctx, x - w * 0.5, 0, x + w * 0.5, 0, [[0, '#ffffffee'], [0.3, '#ffffff25'], [0.72, '#ffffff20'], [1, '#ffffffdf']])
                  : makeGrad(ctx, 0, y - h * 0.5, 0, y + h * 0.5, [[0, '#ffffffee'], [0.3, '#ffffff25'], [0.72, '#ffffff20'], [1, '#ffffffdf']]);
                ctx.stroke();
              }
              ctx.restore();
            }
          };

          return {
            resize,
            renderFrame,
            syncTheme: (darkFlag) => {
              const next = Boolean(darkFlag);
              if (next === isDark && ready) return;
              isDark = next;
              if (!ready) return;
              ensureCompactIcons();
              paintBack();
              buildTiles();
              setupLens();
            },
            invalidateBackdrop: () => {
              backdropDirty = true;
              sampledLift = -1;
            },
            destroy: () => {
              destroyed = true;
              rail.classList.remove('has-liquid-canvas');
              if (view.parentNode) view.parentNode.removeChild(view);
            }
          };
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
          const pillSurface = ensureChild('dock-pill-surface');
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

          const zoomTarget = isCompact ? COMPACT_ZOOM : MAGNIFY_ZOOM;
          const curlScale = isCompact ? 0.42 : 1.0;

          let layout = null;
          let layoutDirty = true;
          let optics = null;
          let filtersAttached = false;
          let lastRestW = 0;
          let lastRestH = 0;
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
          const stretch = createSpring(0, SPRINGS.stretch);
          const flatten = createSpring(0, SPRINGS.flatten);
          const trail = createSpring(0, SPRINGS.trail);
          let direction = 1, travelAt = -Infinity;
          let lastCoord = 0, lastMoveTime = 0, velocity = 0;
          let expanded = false;
          // Exact LiquidDock.html spring state (used when Canvas 2D liquid refraction engine is active)
          let lgPos = activeIdx;
          let lgGoal = activeIdx;
          let lgLift = 0;
          let lgPressure = 0;
          let lgVel = 0;
          let lgLiftVel = 0;
          let lgPressPos = activeIdx;
          let lgStartPos = activeIdx;
          let lgEngine = null;
          let _asyncRepaintFn = null;
          lgEngine = createLiquidCanvasEngine({
            rail,
            buttons,
            isCompact,
            pillSurface,
            onAsyncRepaint: () => { if (typeof _asyncRepaintFn === 'function') _asyncRepaintFn(); }
          });

          const beginTravel = target => {
            const delta = target - axisSpring.value;
            if (Math.abs(delta) < 1 || prefersReducedMotion()) return;
            direction = Math.sign(delta);
            travelAt = performance.now();
            tuneSpring(stretch, SPRINGS.stretch);
            tuneSpring(flatten, SPRINGS.flatten);
            tuneSpring(trail, SPRINGS.trail);
            stretch.target = direction * .19;
            flatten.target = .04;
          };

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

          let textureKey = '', litImage = null;
          const syncThemeMode = () => {
            const isLight = Boolean(
              typeof document !== 'undefined' &&
              ((document.documentElement && document.documentElement.classList && typeof document.documentElement.classList.contains === 'function' && document.documentElement.classList.contains('light-theme')) ||
                (document.body && document.body.classList && typeof document.body.classList.contains === 'function' && document.body.classList.contains('light-theme')))
            );
            isDarkTheme = !isLight;
            rail.classList.toggle('dock-lens-light', isLight);
            if (lgEngine) {
              lgEngine.syncTheme(isDarkTheme);
              return;
            }
            if (!layout || prefersReducedMotion() || typeof Image === 'undefined' ||
                typeof WebGLRenderingContext === 'undefined' || window.__fengForceDockLensFallback) return;
            const key = [layout.railW, layout.railH, isLight, document.body?.classList?.contains?.("has-custom-home-bg"), ...layout.centers].join('/');
            if (key === textureKey) return;
            textureKey = key;
            litImage = null;
            createLitTexture(layout, litItems, isDarkTheme, isCompact, image => {
              if (key !== textureKey || destroyed) return;
              litImage = image;
              if (warpGpu === undefined && !prefersReducedMotion()) {
                try { warpGpu = createWarpSurface(); } catch { warpGpu = null; }
              }
              if (pointerId != null || leaving) wake();
            });
          };

          const ensureOpticsBaked = (requireLitFilter = false) => {
            if (!layout || prefersReducedMotion()) return null;
            const wantsLit = Boolean(requireLitFilter || !(litImage && warpGpu && !window.__fengForceDockLensFallback));
            if (optics && optics.w === Math.max(24, Math.round(layout.liftedW)) &&
                optics.h === Math.max(20, Math.round(layout.liftedH)) &&
                optics.isDark === isDarkTheme &&
                optics.isVertical === layout.vertical &&
                (!wantsLit || optics.litId)) {
              return optics;
            }
            optics = bakeLensOptics(layout.liftedW, layout.liftedH, {
              zoom: zoomTarget,
              curlScale,
              bezel: Math.max(6, Math.round(Math.min(layout.liftedW, layout.liftedH) * (isCompact ? 0.22 : 0.24))),
              thickness: Math.max(10, Math.round(Math.min(layout.liftedW, layout.liftedH) * (isCompact ? 0.28 : 0.32))),
              ior: 1.50,
              includeLit: wantsLit,
              isDark: isDarkTheme,
              vertical: layout.vertical
            });
            if (optics) {
              optics.isDark = isDarkTheme;
              optics.isVertical = layout.vertical;
            }
            const boxW = optics ? optics.w : layout.liftedW;
            const boxH = optics ? optics.h : layout.liftedH;
            [lensBackdrop, lensLitClip, lensRim].forEach((el) => {
              el.style.width = `${boxW}px`;
              el.style.height = `${boxH}px`;
            });
            if (optics) lensRim.style.backgroundImage = optics.rimUrl;
            return optics;
          };

          const detachEngineFilters = () => {
            if (!filtersAttached && !lensBackdrop.style.backdropFilter) return;
            filtersAttached = false;
            lensBackdrop.style.backdropFilter = 'none';
            lensBackdrop.style.webkitBackdropFilter = 'none';
            lensLitViewport.style.filter = 'none';
          };

          const applyEngineFilters = (requireLitFilter = false) => {
            const reduced = prefersReducedMotion();
            if (reduced) {
              rail.dataset.lensMode = 'reduced';
              detachEngineFilters();
              lensLitClip.style.maskImage = '';
              lensLitClip.style.webkitMaskImage = '';
              return;
            }
            ensureOpticsBaked(requireLitFilter);
            const useChromium = Boolean(optics && canRefractBackdrop());
            const tears = filtersTearWhileMoving();
            rail.dataset.lensMode = useChromium ? 'chromium-svg' : 'fallback';
            filtersAttached = true;
            if (useChromium && optics) {
              lensBackdrop.style.backdropFilter = `${optics.bgFilter} saturate(1.14) brightness(1.02)`;
              lensBackdrop.style.webkitBackdropFilter = '';
              lensLitViewport.style.filter = optics.litFilter || 'none';
              lensLitClip.style.maskImage = optics.maskUrl;
              lensLitClip.style.webkitMaskImage = optics.maskUrl;
              lensLitClip.style.maskSize = '100% 100%';
              lensLitClip.style.webkitMaskSize = '100% 100%';
            } else {
              lensBackdrop.style.backdropFilter = '';
              lensBackdrop.style.webkitBackdropFilter = '';
              lensLitViewport.style.filter = (optics && !tears && optics.litFilter) ? optics.litFilter : 'none';
              lensLitClip.style.maskImage = '';
              lensLitClip.style.webkitMaskImage = '';
            }
          };

          const measureLayout = (force = false) => {
            if (destroyed || isCollapsedOrb()) return null;
            if (!force && !layoutDirty && layout && Math.abs((rail.offsetWidth || 0) - layout.railW) < 1 && Math.abs((rail.offsetHeight || 0) - layout.railH) < 1) return layout;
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
            const [along, across] = liftedSize(vertical ? maxItemH : maxItemW, vertical ? r.width : r.height, isCompact, vertical);
            const liftedW = vertical ? across : along;
            const liftedH = vertical ? along : across;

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
            layoutDirty = false;

            layout.centers = new Float32Array(8);
            for (let i = 0; i < 4; i++) {
              const it = items[Math.min(i, items.length - 1)];
              layout.centers.set([it.cx, it.cy], 2*i);
            }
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

            // Keep base resting pill dimensions synchronized once per layout pass; animate via transform only.
            if (Math.abs(restW - lastRestW) > 0.25 || Math.abs(restH - lastRestH) > 0.25) {
              lastRestW = restW;
              lastRestH = restH;
              restingPill.style.width = `${restW.toFixed(2)}px`;
              restingPill.style.height = `${restH.toFixed(2)}px`;
              restingPill.style.transformOrigin = '0 0';
            }

            // Defer expensive PNG filter baking until first interaction unless the lens is already active.
            if (lgEngine) {
              rail.dataset.lensMode = prefersReducedMotion() ? 'reduced' : 'liquid-canvas';
              detachEngineFilters();
              syncThemeMode();
              lgEngine.resize(layout, isDarkTheme);
            } else {
              if (pointerId != null || leaving || liftSpring.value > 0.01) {
                ensureOpticsBaked(false);
                applyEngineFilters(false);
              } else {
                const boxW = optics ? optics.w : liftedW;
                const boxH = optics ? optics.h : liftedH;
                [lensBackdrop, lensLitClip, lensRim].forEach((el) => {
                  el.style.width = `${boxW}px`;
                  el.style.height = `${boxH}px`;
                });
                rail.dataset.lensMode = prefersReducedMotion() ? 'reduced' : (canRefractBackdrop() ? 'chromium-svg' : 'fallback');
                detachEngineFilters();
              }
              syncThemeMode();
            }

            if (pointerId == null && !leaving && liftSpring.value < 0.01 && lgLift < 0.01) {
              activeIdx = getActiveIndex();
              lgPos = lgGoal = activeIdx;
              lgVel = 0;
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
            const y1 = y.toFixed(2);
            const y2 = (y + h).toFixed(2);
            // Match the transformed capsule exactly, including a vertical spine.
            const rx = (w * Math.min(1, layout.liftedH / layout.liftedW) / 2).toFixed(2);
            const ry = (h * Math.min(1, layout.liftedW / layout.liftedH) / 2).toFixed(2);
            const right = (x+w).toFixed(2), leftEdge = x.toFixed(2);
            const arc = `A${rx} ${ry} 0 0 1`;
            const hole = `M${x+Number(rx)} ${y1}H${x+w-rx}${arc} ${right} ${y+Number(ry)}V${y+h-ry}${arc} ${x+w-rx} ${y2}H${x+Number(rx)}${arc} ${leftEdge} ${y+h-ry}V${y+Number(ry)}${arc} ${x+Number(rx)} ${y1}Z`;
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
            if (lgEngine) {
              const effLift = reduced ? 0 : clamp(lgLift, 0, 1.13);
              liftSpring.value = effLift;
              restSpring.value = 1 - clamp(effLift, 0, 1);
              const span = layout.maxAxis - layout.minAxis;
              axisSpring.value = layout.items.length > 1
                ? layout.minAxis + (lgPos / (layout.items.length - 1)) * span
                : layout.minAxis;
              rail.classList.toggle('dock-lens-active', !collapsed && !reduced && effLift > 0.01);
              rail.dataset.lensMode = reduced ? 'reduced' : 'liquid-canvas';
              lgEngine.renderFrame({ pos: lgPos, vel: lgVel, lift: lgLift, collapsed, reduced });
              return;
            }
            const lift = reduced ? 0 : clamp(liftSpring.value, 0, 1.12);
            const rest = reduced ? 1 : clamp(restSpring.value, 0, 1);
            const cell = Math.max(1, (layout.maxAxis - layout.minAxis) / (buttons.length - 1));
            const dragging = moved && pointerId != null;
            const jelly = deformLens((axisSpring.value - trail.value) / cell, stretch.value,
              flatten.value, smoothPace / cell, dragging, direction, isCompact);
            const factor = Math.min(1, lift);
            const along = 1 + (jelly.axis - 1) * factor;
            const across = 1 + (jelly.cross - 1) * factor;
            const center = axisSpring.value + jelly.offset * cell * factor;

            const boxW = optics ? optics.w : layout.liftedW;
            const boxH = optics ? optics.h : layout.liftedH;
            const baseItemSize = itemSizeAtAxis(axisSpring.value);
            const sxJelly = layout.vertical ? across : along;
            const syJelly = layout.vertical ? along : across;
            const curW = (baseItemSize.w + (boxW - baseItemSize.w) * lift) * sxJelly;
            const curH = (baseItemSize.h + (boxH - baseItemSize.h) * lift) * syJelly;
            let cx = layout.vertical ? layout.railW * 0.5 : center;
            let cy = layout.vertical ? center : layout.railH * 0.5;

            cx = clamp(cx, curW/2 - layout.railLeft + 1, (window.innerWidth || 390) - layout.railLeft - curW/2 - 1);
            cy = clamp(cy, curH/2 - layout.railTop + 1, (window.innerHeight || 844) - layout.railTop - curH/2 - 1);
            const curLeft = cx - curW * 0.5;
            const curTop = cy - curH * 0.5;

            // Layer 2: Resting semi-transparent neutral pill (transform-only sizing avoids per-frame layout thrash)
            const pillScaleX = curW / Math.max(1, lastRestW || curW);
            const pillScaleY = curH / Math.max(1, lastRestH || curH);
            restingPill.style.transform = `translate3d(${curLeft.toFixed(2)}px, ${curTop.toFixed(2)}px, 0) scale(${pillScaleX.toFixed(4)}, ${pillScaleY.toFixed(4)})`;
            restingPill.style.opacity = (!collapsed && rest > 0.005) ? rest.toFixed(3) : '0';

            const lensVisible = !collapsed && !reduced && (lift > 0.01 || rest < 0.99);
            rail.classList.toggle('dock-lens-active', lensVisible);

            // Liquid-Glass-Dock dynamic panel breathing: entire glass rail subtly swells & brightens under lift
            if (pillSurface && pillSurface.style) {
              if (!collapsed && !reduced && lift > 0.005) {
                const lClamped = Math.min(1.08, lift);
                const psX = layout.vertical ? (1 + (isCompact ? 0.024 : 0.042) * lClamped) : (1 + (isCompact ? 0.016 : 0.024) * lClamped);
                const psY = layout.vertical ? (1 + (isCompact ? 0.016 : 0.024) * lClamped) : (1 + (isCompact ? 0.028 : 0.044) * lClamped);
                pillSurface.style.transform = `scale(${psX.toFixed(4)}, ${psY.toFixed(4)})`;
              } else if (pillSurface.style.transform) {
                pillSurface.style.transform = '';
              }
            }

            if (!lensVisible) {
              lensBackdrop.style.opacity = '0';
              lensLitClip.style.opacity = '0';
              lensRim.style.opacity = '0';
              lensBackdrop.style.visibility = 'hidden';
              lensLitClip.style.visibility = 'hidden';
              lensRim.style.visibility = 'hidden';
              detachEngineFilters();
              lensLitClip.classList.remove('has-lens-warp');
              punchBaseCutout(0, 0, 0, 0, false);
              return;
            }

            if (!filtersAttached || !optics) applyEngineFilters(false);
            lensBackdrop.style.visibility = 'visible';
            lensLitClip.style.visibility = 'visible';
            lensRim.style.visibility = 'visible';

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
            let warped = false;
            if (litImage && warpGpu && !window.__fengForceDockLensFallback && (pointerId != null || !warpGpu.owner || warpGpu.owner === rail)) {
              try {
                warped = warpGpu(lensLitClip, litImage, layout, cx, cy, boxW, boxH,
                  scaleX, scaleY, Math.min(1, lift), zoom);
                if (warped) warpGpu.owner = rail;
              } catch { warpGpu = null; }
            }
            lensLitClip.classList.toggle('has-lens-warp', warped);
            if (!warped) {
              if (!optics || !optics.litId) applyEngineFilters(true);
              lensLitViewport.style.transform = `scale(${1 / scaleX}, ${1 / scaleY})`;
              lensLitTrack.style.transform = `translate3d(${boxW*.5 - cx}px, ${boxH*.5 - cy}px, 0)`;
              for (const item of litItems) item.style.transform = `scale(${zoom})`;
            }

            punchBaseCutout(curLeft, curTop, curW, curH, true);
          };

          _asyncRepaintFn = () => {
            if (!destroyed && layout) render();
          };

          const tick = (now) => {
            rafId = 0;
            if (destroyed || (typeof document !== 'undefined' && document.hidden)) {
              lastTs = 0;
              return;
            }
            const dt = lastTs ? Math.min(0.045, Math.max(0.001, (now - lastTs) / 1000)) : 1 / 60;
            lastTs = now;

            // Separate release-time hold from press-time so short taps & long drags release with identical poise
            if (leaving) {
              const sinceRelease = (now - releasedAt) / 1000;
              const sincePress = (now - pressedAt) / 1000;
              if (sinceRelease >= releaseHangSec && sincePress >= (releaseHangSec > 0 ? (lgEngine ? 0.08 : MIN_TAP_LIFT_SEC) : 0)) {
                leaving = false;
                lgPressure = 0;
                tuneSpring(liftSpring, SPRINGS.fall);
                liftSpring.target = 0;
                tuneSpring(restSpring, SPRINGS.fade);
                restSpring.target = 1;
              }
            }

            if (lgEngine) {
              // Exact LiquidDock.html 1/180s spring integrator (freq 51/32, damp 1.75/1.51, lift k=1120/c=51)
              const target = lgPressure;
              const freq = pointerId !== null ? 51 : 32;
              const damp = pointerId !== null ? 1.75 : 1.51;
              if (prefersReducedMotion()) {
                lgPos = lgGoal;
                lgLift = target;
                lgVel = lgLiftVel = 0;
              } else {
                let rem = dt;
                while (rem > 0) {
                  const d = Math.min(rem, 1 / 180);
                  rem -= d;
                  lgVel += (freq * freq * (lgGoal - lgPos) - freq * damp * lgVel) * d;
                  lgPos += lgVel * d;
                  lgLiftVel += (1120 * (target - lgLift) - 51 * lgLiftVel) * d;
                  lgLift += lgLiftVel * d;
                }
              }
              const idle = Math.abs(lgVel) + Math.abs(lgLiftVel) < 0.009
                && Math.abs(lgPos - lgGoal) + Math.abs(lgLift - target) < 0.001;
              if (idle) {
                lgPos = lgGoal;
                lgLift = target;
                lgVel = lgLiftVel = 0;
              }
              render();
              if (!idle || leaving) {
                rafId = requestAnimationFrame(tick);
              } else {
                lastTs = 0;
                if (pointerId == null) rail.classList.remove('is-tracking', 'is-settling');
              }
              return;
            }

            const sAxis = stepSpring(axisSpring, dt);
            const sLift = stepSpring(liftSpring, dt);
            const sRest = stepSpring(restSpring, dt);

            const dx = prevAxis == null ? 0 : axisSpring.value - prevAxis;
            prevAxis = axisSpring.value;
            const speed = Math.abs(dx) / Math.max(0.004, dt);
            const alpha = 1 - Math.exp(-dt * 12);
            smoothPace += (speed - smoothPace) * alpha;
            if (now - travelAt >= 120 && stretch.target) {
              tuneSpring(stretch, SPRINGS.relax);
              stretch.target = 0;
            }
            if (now - travelAt >= 280 && flatten.target) {
              tuneSpring(flatten, SPRINGS.inflate);
              flatten.target = 0;
            }
            const sStretch = stepSpring(stretch, dt);
            const sFlat = stepSpring(flatten, dt);
            const sTrail = stepSpring(trail, axisSpring.value, dt);
            render();

            // No idle animation loop while a stationary finger rests on the bar.
            if (!(sAxis && sLift && sRest && sStretch && sFlat && sTrail) || leaving ||
                flatten.target || stretch.target || (moved && smoothPace > 1)) {
              rafId = requestAnimationFrame(tick);
            } else {
              lastTs = 0;
              prevAxis = null;
              if (pointerId == null) rail.classList.remove('is-tracking', 'is-settling');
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
            const cell = Math.max(24, (layout.maxAxis - layout.minAxis) / Math.max(1, buttons.length - 1));
            // Smooth exponential grab-offset centering (from Liquid-Glass-Dock): zero jump on press, centers cleanly on drag
            const decayedOffset = grabOffset * Math.exp(-Math.abs(clientCoord - originClient) / (cell * 0.55));
            const raw = clientCoord - (layout.vertical ? layout.railTop : layout.railLeft) - decayedOffset;
            const clamped = clamp(raw, layout.minAxis, layout.maxAxis);
            const over = raw - clamped;
            const sway = 0.055 * cell * Math.tanh(over / Math.max(12, cell * 0.35));
            return clamped + sway;
          };

          const clientToFracPos = (clientCoord) => {
            if (!layout || layout.items.length < 2) return 0;
            const local = clientCoord - (layout.vertical ? layout.railTop : layout.railLeft);
            const span = Math.max(1, layout.maxAxis - layout.minAxis);
            return ((local - layout.minAxis) / span) * (layout.items.length - 1);
          };

          const onPointerMove = (ev) => {
            if (ev.pointerId !== pointerId || !layout) return;
            const coord = layout.vertical ? ev.clientY : ev.clientX;
            if (lgEngine) {
              const f = clientToFracPos(coord);
              const delta = f - lgPressPos;
              if (!moved && Math.abs(delta) < 0.045) return;
              moved = true;
              const elapsed = ev.timeStamp - lastMoveTime;
              if (elapsed > 0) velocity = (coord - lastCoord) * 1000 / elapsed;
              lastMoveTime = ev.timeStamp;
              lastCoord = coord;
              if (!isCompact && rail.id === 'bottom-tab-dock-pill' && typeof state !== 'undefined' && state.dockCollapsed) {
                state.dockCollapsed = false;
                if (typeof syncNativeDockState === 'function') syncNativeDockState();
              }
              const maxIdx = Math.max(0, buttons.length - 1);
              // Exact LiquidDock.html exponential grab centering + tanh edge rubberband
              const p = f + (lgStartPos - lgPressPos) * Math.exp(-Math.abs(delta) * 3);
              const clampedP = clamp(p, 0, maxIdx);
              lgGoal = clampedP + 0.055 * Math.tanh((p - clampedP) * 3);
              const nearest = clamp(Math.round(lgGoal), 0, maxIdx);
              if (nearest !== previewIdx) {
                previewIdx = nearest;
                if (typeof triggerHaptic === 'function') triggerHaptic(ticked ? 6 : 10);
                ticked = true;
              }
              wake();
              return;
            }
            if (!moved && Math.abs(coord - originClient) <= 5) return;
            if (!moved) {
              moved = true;
              tuneSpring(trail, SPRINGS.dragTrail);
              travelAt = -Infinity;
              stretch.target = flatten.target = 0;
            }
            const elapsed = ev.timeStamp - lastMoveTime;
            if (elapsed > 0) velocity = (coord - lastCoord) * 1000 / elapsed;
            lastMoveTime = ev.timeStamp;
            lastCoord = coord;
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
            if (lgEngine) {
              const maxIdx = Math.max(0, buttons.length - 1);
              if (!isCancel && moved && ev && layout) {
                const endCoord = layout.vertical ? ev.clientY : ev.clientX;
                if (typeof endCoord === 'number' && Number.isFinite(endCoord)) {
                  const f = clientToFracPos(endCoord);
                  const delta = f - lgPressPos;
                  const p = f + (lgStartPos - lgPressPos) * Math.exp(-Math.abs(delta) * 3);
                  const clampedP = clamp(p, 0, maxIdx);
                  lgGoal = clampedP + 0.055 * Math.tanh((p - clampedP) * 3);
                }
              }
              let targetIdx = isCancel || (expanded && !moved) ? initialIdx : clamp(Math.round(moved ? lgGoal : lgStartPos), 0, maxIdx);
              if (!isCancel && moved && ev && ev.timeStamp - lastMoveTime < 65 && layout) {
                const extent = layout.vertical ? layout.railH : layout.railW;
                if (Math.abs(velocity) > 0.55 * extent) {
                  targetIdx = clamp(targetIdx + Math.sign(velocity), 0, maxIdx);
                }
              }
              previewIdx = targetIdx;
              activeIdx = targetIdx;
              lgGoal = targetIdx;
              releasedAt = performance.now();
              releaseHangSec = isCancel ? 0 : clamp(Math.abs(targetIdx - lgPos) * 0.088, 0.018, 0.136);
              if (prefersReducedMotion()) {
                lgPos = lgGoal = targetIdx;
                lgLift = lgPressure = lgVel = lgLiftVel = 0;
                leaving = false;
                rail.classList.remove('is-tracking', 'is-settling');
                render();
              } else {
                rail.classList.add('is-settling');
                leaving = true;
                wake();
              }
              suppressClickUntil = performance.now() + 400;
              if (!isCancel) {
                if (!ticked && targetIdx !== initialIdx && typeof triggerHaptic === 'function') {
                  triggerHaptic(8);
                }
                if ((expanded && !moved) || (isCompact && targetIdx === initialIdx)) return;
                const targetBtn = buttons[targetIdx];
                if (typeof config.onCommit === 'function') {
                  config.onCommit(targetBtn, targetIdx);
                } else if (targetBtn && typeof targetBtn.click === 'function') {
                  targetBtn.click();
                }
              }
              return;
            }
            if (!isCancel && ev && layout) {
              const endCoord = layout.vertical ? ev.clientY : ev.clientX;
              if (typeof endCoord === 'number' && Number.isFinite(endCoord)) {
                axisSpring.target = clientToAxis(endCoord);
              }
            }
            let targetIdx = isCancel || (expanded && !moved) ? initialIdx : nearestIndexFromAxis(axisSpring.target);
            if (!isCancel && moved && ev && ev.timeStamp - lastMoveTime < 65) {
              const extent = layout.vertical ? layout.railH : layout.railW;
              if (Math.abs(velocity) > .5 * extent) {
                targetIdx = clamp(targetIdx + Math.sign(velocity), 0, buttons.length - 1);
              }
            }
            previewIdx = targetIdx;
            activeIdx = targetIdx;

            if (layout && layout.items[targetIdx]) {
              const targetAxis = layout.vertical ? layout.items[targetIdx].cy : layout.items[targetIdx].cx;
              if (moved && !isCancel) beginTravel(targetAxis);
              tuneSpring(axisSpring, SPRINGS.snap);
              axisSpring.target = targetAxis;
            }

            releasedAt = performance.now();
            const snapCell = layout ? Math.max(1, (layout.maxAxis - layout.minAxis) / Math.max(1, buttons.length - 1)) : 80;
            const distTabs = layout && layout.items[targetIdx]
              ? Math.abs((layout.vertical ? layout.items[targetIdx].cy : layout.items[targetIdx].cx) - axisSpring.value) / snapCell
              : 0;
            releaseHangSec = isCancel ? 0 : clamp(distTabs * 0.088, 0.026, 0.136);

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

            suppressClickUntil = performance.now() + 400;
            if (!isCancel) {
              if (!ticked && targetIdx !== initialIdx && typeof triggerHaptic === 'function') {
                triggerHaptic(8);
              }
              if ((expanded && !moved) || (isCompact && targetIdx === initialIdx)) return;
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
            if (pointerId != null) finishGesture(null, true);

            const fromCollapsedPill = isCollapsedOrb();
            expanded = fromCollapsedPill;
            if (fromCollapsedPill && typeof state !== 'undefined') {
              state.dockCollapsed = false;
              if (typeof syncNativeDockState === 'function') syncNativeDockState();
            }

            if (!measureLayout(true) || !layout) return;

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
            if (!lgEngine) applyEngineFilters();

            lastMoveTime = ev.timeStamp;
            velocity = 0;
            lastCoord = originClient;
            smoothPace = 0;

            if (lgEngine) {
              const maxIdx = Math.max(0, buttons.length - 1);
              lgPressPos = clientToFracPos(originClient);
              lgStartPos = fromCollapsedPill
                ? initialIdx
                : (hitIdx >= 0 ? hitIdx : clamp(Math.round(lgPressPos), 0, maxIdx));
              lgGoal = lgStartPos;
              lgPressure = prefersReducedMotion() ? 0 : 1;
              if (prefersReducedMotion()) {
                lgPos = lgStartPos;
                lgLift = 0;
                lgVel = lgLiftVel = 0;
              }
              rail.classList.remove('is-settling');
              rail.classList.add('is-tracking');
              render();
              window.addEventListener('pointermove', onPointerMove, true);
              window.addEventListener('pointerup', onPointerEnd, true);
              window.addEventListener('pointercancel', onPointerEnd, true);
              wake();
              return;
            }

            prevAxis = trail.value = trail.target = axisSpring.value;
            trail.velocity = 0;
            beginTravel(startAxis);
            tuneSpring(axisSpring, SPRINGS.snap);
            axisSpring.target = startAxis;

            const reduced = prefersReducedMotion();
            if (reduced) {
              axisSpring.value = startAxis;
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
            if (ev.touches && ev.touches.length > 1) finishGesture(null, true);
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

          const onLostCapture = ev => {
            if (ev.target === rail && ev.pointerId === pointerId) finishGesture(ev, true);
          };
          rail.addEventListener('lostpointercapture', onLostCapture);
          rail.addEventListener('pointerdown', onPointerDown);
          rail.addEventListener('touchstart', onTouchStart, { passive: true });
          rail.addEventListener('touchmove', onTouchMove, { passive: false });
          rail.addEventListener('click', onClickCapture, true);

          const cancelActive = () => finishGesture(null, true);
          const onResize = () => {
            cancelActive();
            layout = null;
            layoutDirty = true;
            if (typeof requestAnimationFrame === 'function') {
              requestAnimationFrame(() => {
                if (!destroyed && measureLayout(true)) render();
              });
            }
          };
          const onVisibilityChange = () => {
            if (typeof document !== 'undefined' && document.hidden) {
              cancelActive();
              leaving = false;
              lgPressure = 0;
              lgLift = 0;
              lgPos = lgGoal;
              lgVel = lgLiftVel = 0;
              liftSpring.value = liftSpring.target = 0;
              restSpring.value = restSpring.target = 1;
              axisSpring.value = axisSpring.target;
              rail.classList.remove('is-tracking', 'is-settling');
              render();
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
              layoutDirty = true;
              if (destroyed || pointerId != null || leaving) return;
              if (measureLayout(true)) render();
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
              lgGoal = activeIdx;
              if (!layout || isCollapsedOrb()) {
                lgPos = activeIdx;
                lgVel = 0;
                if (measureLayout()) render();
                else render();
              } else if (layout.items[activeIdx]) {
                lgPos = activeIdx;
                lgVel = 0;
                const targetAxis = layout.vertical ? layout.items[activeIdx].cy : layout.items[activeIdx].cx;
                axisSpring.value = targetAxis;
                axisSpring.target = targetAxis;
                axisSpring.velocity = 0;
                render();
              }
            } else if (layout && layout.items[activeIdx]) {
              lgGoal = activeIdx;
              const targetAxis = layout.vertical ? layout.items[activeIdx].cy : layout.items[activeIdx].cx;
              axisSpring.target = targetAxis;
              wake();
            }
          };

          const handle = {
            rail,
            mode,
            syncSelection,
            remeasure: (force = false) => {
              syncThemeMode();
              if (force) layoutDirty = true;
              if (!destroyed && measureLayout(force)) render();
            },
            syncTheme: () => {
              syncThemeMode();
              if (!destroyed && layout) render();
            },
            refreshBackdrop: () => {
              if (lgEngine) {
                lgEngine.invalidateBackdrop();
                if (!destroyed && layout) render();
              }
            },
            cancel: cancelActive,
            getMode: () => (rail.dataset.lensMode || (prefersReducedMotion() ? 'reduced' : (canRefractBackdrop() ? 'chromium-svg' : 'fallback'))),
            getState: () => ({
              pos: lgEngine ? lgPos : (layout ? posFromAxis(axisSpring.value) : activeIdx),
              lift: lgEngine ? lgLift : liftSpring.value,
              rest: lgEngine ? (1 - clamp(lgLift, 0, 1)) : restSpring.value,
              surge: stretch.value,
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
              if (lgEngine) lgEngine.destroy();
              if (warpGpu?.owner === rail) warpGpu.owner = null;
              lensLitClip.classList.remove('has-lens-warp');
              rail.removeEventListener('lostpointercapture', onLostCapture);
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
            inst.remeasure(false);
            inst.syncSelection(activeVal);
          }
        }

        function refreshTheme() {
          activeInstances.forEach((inst) => {
            if (inst && typeof inst.syncTheme === 'function') inst.syncTheme();
          });
        }

        function refreshBackdrop() {
          activeInstances.forEach((inst) => {
            if (inst && typeof inst.refreshBackdrop === 'function') inst.refreshBackdrop();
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
          refreshTheme,
          refreshBackdrop
        };
      })();
