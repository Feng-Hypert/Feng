      // =========================================================================
      // INTERACTIVE REFRACTIVE GLASS LENS (Android & iOS < 26 Dock Navigation)
      // Ported from FENG READ v0.4.0 optical meniscus shader + spring physics.
      // =========================================================================
      const InteractiveRefractiveGlassLens = (() => {
        const SPRING_MASS = 1;
        const SPRING_STIFFNESS = 440;
        const SPRING_DAMPING = 31;
        const PAD_CSS = 36;
        const SHADOW_PAD_CSS = 18;
        const MAGNIFY_GAIN = 0.14;

        const VERT_SRC = [
          'attribute vec2 aLocal;',
          'uniform vec4 uQuadNdc;',
          'varying vec2 vLocal;',
          'void main() {',
          '  vLocal = aLocal;',
          '  float x = mix(uQuadNdc.x, uQuadNdc.z, aLocal.x);',
          '  float y = mix(uQuadNdc.y, uQuadNdc.w, aLocal.y);',
          '  gl_Position = vec4(x, y, 0.0, 1.0);',
          '}'
        ].join('\n');

        // Faithful WebGL ES 1.00 port of FENG-READ shaders/dock.frag
        const FRAG_SRC = [
          'precision highp float;',
          'varying vec2 vLocal;',
          'uniform vec2 uQuadSize;',
          'uniform vec2 uSize;',
          'uniform vec2 uLensCenter;',
          'uniform vec2 uSceneSize;',
          'uniform float uLift;',
          'uniform float uTilt;',
          'uniform float uDark;',
          'uniform float uVertical;',
          'uniform sampler2D uScene;',
          '',
          'vec3 sampleScene(vec2 p) {',
          '  vec2 scenePx = uLensCenter + p;',
          '  vec2 uv = clamp(scenePx / uSceneSize, vec2(0.001), vec2(0.999));',
          '  return texture2D(uScene, uv).rgb;',
          '}',
          '',
          'void main() {',
          '  vec2 p = (vLocal - vec2(0.5)) * uQuadSize;',
          '  float radius = min(uSize.x, uSize.y) * 0.5;',
          '  vec2 axis = max(uSize * 0.5 - vec2(radius), vec2(0.0));',
          '  vec2 radial = p - clamp(p, -axis, axis);',
          '  float radialLen = length(radial);',
          '  vec2 normal = radial / max(0.01, radialLen);',
          '  float depth = radius - radialLen;',
          '',
          '  float vis = smoothstep(0.0, 0.05, uLift);',
          '  if (vis <= 0.001) {',
          '    gl_FragColor = vec4(0.0);',
          '    return;',
          '  }',
          '',
          '  if (depth <= 0.0) {',
          '    vec2 shShift = uVertical > 0.5',
          '      ? vec2(mix(4.0, 6.0, uDark) * uLift, 2.0 * uLift)',
          '      : vec2(0.0, mix(5.5, 7.0, uDark) * uLift);',
          '    vec2 pSh = p - shShift;',
          '    vec2 radSh = pSh - clamp(pSh, -axis, axis);',
          '    float distSh = max(0.0, length(radSh) - max(1.0, radius - 1.0));',
          '    float blurSigma = mix(5.8, 7.8, uDark);',
          '    float softSh = exp(-(distSh * distSh) / (2.0 * blurSigma * blurSigma));',
          '    float contact = exp(-(-depth * -depth) / 4.2);',
          '    float shAlpha = vis * uLift * (softSh * mix(0.14, 0.34, uDark) + contact * mix(0.07, 0.16, uDark));',
          '    vec3 shCol = mix(vec3(0.08, 0.18, 0.27), vec3(0.0, 0.02, 0.05), uDark);',
          '    gl_FragColor = vec4(shCol * shAlpha, shAlpha);',
          '    return;',
          '  }',
          '',
          '  float rim = 1.0 - smoothstep(0.0, radius * 0.36, depth);',
          '  // Convex centre (1.14x), curved meniscus refraction, rim-only RGB dispersion.',
          '  vec2 ray = p / (1.0 + 0.14 * uLift) - normal * (rim * radius * 0.16 * uLift);',
          '  vec2 shift = normal * (0.95 * rim * uLift);',
          '  vec3 rgb = vec3(',
          '    sampleScene(ray - shift).r,',
          '    sampleScene(ray).g,',
          '    sampleScene(ray + shift).b',
          '  );',
          '',
          '  vec2 light = uVertical > 0.5',
          '    ? normalize(vec2(-1.0, -0.64 + 1.1 * uTilt))',
          '    : normalize(vec2(-0.64 + 1.1 * uTilt, -1.0));',
          '  float spec = pow(abs(dot(normal, light)), 5.0);',
          '  float edge = 1.0 - smoothstep(0.0, 2.25, depth);',
          '  float caustic = exp(-0.31 * pow(abs(depth - 3.8), 2.0));',
          '',
          '  // Crystal-clear convex dome: slight optical clarity boost in center, dark meniscus strictly at rim',
          '  float domeSheen = smoothstep(0.0, radius * 0.75, depth) * (0.5 - 0.5 * clamp(p.y / max(1.0, uSize.y * 0.5), -1.0, 1.0));',
          '  rgb *= 1.0 - uLift * (0.16 * rim + 0.09 * caustic) * (1.0 - uDark * 0.42);',
          '  rgb = mix(rgb, vec3(0.94, 0.98, 1.0), uLift * (0.09 * domeSheen + 0.055 * (1.0 - rim) * uDark));',
          '  rgb = mix(rgb, vec3(1.0), uLift * (edge * (0.38 + 0.62 * spec) + caustic * spec * 0.24));',
          '',
          '  float edgeAA = smoothstep(0.0, 1.25, depth);',
          '  float outA = edgeAA * vis;',
          '  gl_FragColor = vec4(rgb * outA, outA);',
          '}'
        ].join('\n');

        function createSpring(initial = 0) {
          return { value: initial, velocity: 0 };
        }

        // Exact analytical damped harmonic oscillator for (mass=1, stiffness=440, damping=31)
        function stepSpring(spring, target, dtSec, opts = null) {
          const mass = (opts && opts.mass) || SPRING_MASS;
          const k = (opts && opts.stiffness) || SPRING_STIFFNESS;
          const c = (opts && opts.damping) || SPRING_DAMPING;
          // Closed-form analytical step is unconditionally stable; allow up to 250ms to stay wall-clock accurate under rAF throttling
          const dt = Math.max(0.001, Math.min(0.25, Number(dtSec) || 0.016));
          const x0 = spring.value - target;
          const v0 = spring.velocity;
          if (Math.abs(x0) < 0.002 && Math.abs(v0) < 0.02) {
            spring.value = target;
            spring.velocity = 0;
            return true;
          }
          const gamma = c / (2 * mass);
          const omega0Sq = k / mass;
          const disc = omega0Sq - gamma * gamma;
          let x;
          let v;
          if (disc > 1e-6) {
            const wd = Math.sqrt(disc);
            const decay = Math.exp(-gamma * dt);
            const cosT = Math.cos(wd * dt);
            const sinT = Math.sin(wd * dt);
            const A = x0;
            const B = (v0 + gamma * x0) / wd;
            x = decay * (A * cosT + B * sinT);
            v = decay * ((B * wd - A * gamma) * cosT - (A * wd + B * gamma) * sinT);
          } else if (disc < -1e-6) {
            const s = Math.sqrt(-disc);
            const r1 = -gamma + s;
            const r2 = -gamma - s;
            const c2 = (v0 - r1 * x0) / (r2 - r1);
            const c1 = x0 - c2;
            const e1 = Math.exp(r1 * dt);
            const e2 = Math.exp(r2 * dt);
            x = c1 * e1 + c2 * e2;
            v = c1 * r1 * e1 + c2 * r2 * e2;
          } else {
            const decay = Math.exp(-gamma * dt);
            const A = x0;
            const B = v0 + gamma * x0;
            x = decay * (A + B * dt);
            v = decay * (B - gamma * (A + B * dt));
          }
          if (Math.abs(x) < 0.002 && Math.abs(v) < 0.02) {
            spring.value = target;
            spring.velocity = 0;
            return true;
          }
          spring.value = target + x;
          spring.velocity = v;
          return false;
        }

        function computeLensGeometry(params) {
          const {
            railW,
            railH,
            railLeft = 0,
            railTop = 0,
            items,
            pos,
            lift,
            vertical,
            compact,
            viewportW = 10000,
            viewportH = 10000
          } = params;
          const count = items.length;
          const amount = Math.max(0, Math.min(1.05, Number(lift) || 0));
          const clampedPos = Math.max(-0.06, Math.min(count - 1 + 0.06, Number(pos) || 0));
          const first = items[0];
          const last = items[count - 1];
          const step = count > 1
            ? ((vertical ? (last.cy - first.cy) : (last.cx - first.cx)) / (count - 1))
            : 0;
          const spanPos = Math.max(0, Math.min(count - 1, clampedPos));
          const lo = Math.min(count - 1, Math.floor(spanPos));
          const hi = Math.min(count - 1, lo + 1);
          const frac = hi === lo ? 0 : (spanPos - lo);
          const baseW = items[lo].w + (items[hi].w - items[lo].w) * frac;
          const baseH = items[lo].h + (items[hi].h - items[lo].h) * frac;

          const expandX = vertical ? (compact ? 20 : 22) : 18;
          const expandY = vertical ? 18 : (compact ? 19 : 26);
          const w = baseW + amount * expandX;
          const h = baseH + amount * expandY;

          let cx = vertical ? (railW * 0.5 - amount * 1.8) : (first.cx + clampedPos * step);
          let cy = vertical ? (first.cy + clampedPos * step) : (railH * 0.5 - amount * 1.8);

          // Keep capsule safely inside physical screen bounds while freely overflowing Dock bounds
          const margin = 2;
          if (Number.isFinite(viewportW) && viewportW > w + margin * 2) {
            const minCx = margin - railLeft + w * 0.5;
            const maxCx = viewportW - margin - railLeft - w * 0.5;
            cx = Math.max(minCx, Math.min(maxCx, cx));
          }
          if (Number.isFinite(viewportH) && viewportH > h + margin * 2) {
            const minCy = margin - railTop + h * 0.5;
            const maxCy = viewportH - margin - railTop - h * 0.5;
            cy = Math.max(minCy, Math.min(maxCy, cy));
          }

          const mid = (count - 1) * 0.5;
          const tilt = mid > 0 ? Math.max(-1.08, Math.min(1.08, (clampedPos - mid) / mid)) : 0;

          return {
            w,
            h,
            cx,
            cy,
            left: cx - w * 0.5,
            top: cy - h * 0.5,
            amount,
            pos: clampedPos,
            tilt,
            scale: 1 + MAGNIFY_GAIN * amount,
            selected: Math.max(0, Math.min(count - 1, Math.round(clampedPos)))
          };
        }

        function prefersReducedMotion() {
          try {
            return Boolean(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
          } catch {
            return false;
          }
        }

        function prefersLightScheme() {
          try {
            return Boolean(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches);
          } catch {
            return false;
          }
        }

        function resolveTargetDpr() {
          const raw = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
          const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
          const mem = (typeof navigator !== 'undefined' && navigator.deviceMemory) || 4;
          const cap = (cores <= 4 || mem <= 3) ? 1.65 : 2.25;
          return Math.max(1, Math.min(raw, cap));
        }

        function roundRectPath(ctx, x, y, w, h, r) {
          const radius = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
          ctx.beginPath();
          ctx.moveTo(x + radius, y);
          ctx.lineTo(x + w - radius, y);
          ctx.arcTo(x + w, y, x + w, y + radius, radius);
          ctx.lineTo(x + w, y + h - radius);
          ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
          ctx.lineTo(x + radius, y + h);
          ctx.arcTo(x, y + h, x, y + h - radius, radius);
          ctx.lineTo(x, y + radius);
          ctx.arcTo(x, y, x + radius, y, radius);
          ctx.closePath();
        }

        function parseSvgShapes(svgEl) {
          if (!svgEl) return { viewBox: [0, 0, 24, 24], shapes: [] };
          const vb = String(svgEl.getAttribute('viewBox') || '0 0 24 24').trim().split(/[\s,]+/).map(Number);
          const viewBox = vb.length === 4 && vb.every(Number.isFinite) ? vb : [0, 0, 24, 24];
          const shapes = [];
          svgEl.querySelectorAll('path, circle, rect, line').forEach((node) => {
            const tag = node.tagName.toLowerCase();
            if (tag === 'path') {
              const d = node.getAttribute('d');
              if (d) shapes.push({ tag: 'path', d, path2d: typeof Path2D === 'function' ? new Path2D(d) : null });
            } else if (tag === 'circle') {
              shapes.push({
                tag: 'circle',
                cx: Number(node.getAttribute('cx')) || 0,
                cy: Number(node.getAttribute('cy')) || 0,
                r: Number(node.getAttribute('r')) || 0
              });
            } else if (tag === 'rect') {
              shapes.push({
                tag: 'rect',
                x: Number(node.getAttribute('x')) || 0,
                y: Number(node.getAttribute('y')) || 0,
                w: Number(node.getAttribute('width')) || 0,
                h: Number(node.getAttribute('height')) || 0,
                rx: Number(node.getAttribute('rx')) || 0
              });
            } else if (tag === 'line') {
              shapes.push({
                tag: 'line',
                x1: Number(node.getAttribute('x1')) || 0,
                y1: Number(node.getAttribute('y1')) || 0,
                x2: Number(node.getAttribute('x2')) || 0,
                y2: Number(node.getAttribute('y2')) || 0
              });
            }
          });
          return {
            viewBox,
            strokeWidth: Number(svgEl.getAttribute('stroke-width')) || 2,
            shapes
          };
        }

        function paintLocalBackground(ctx, originX, originY, patchW, patchH) {
          const vw = Math.max(1, window.innerWidth || 390);
          const vh = Math.max(1, window.innerHeight || 844);
          const rootStyle = getComputedStyle(document.documentElement);
          const shellEl = document.querySelector('.full-bleed-bg');
          const shellBg = shellEl ? getComputedStyle(shellEl).backgroundColor : '';
          const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : '';
          const htmlBg = rootStyle.backgroundColor || '';
          const isOpaqueColor = (c) => Boolean(c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent');
          const lightScheme = prefersLightScheme();
          const bgLayer = document.getElementById('home-custom-bg-layer');
          const bgImg = document.getElementById('home-custom-bg-img');
          const bgLayerVisible = Boolean(
            bgLayer &&
            !bgLayer.classList.contains('hidden') &&
            getComputedStyle(bgLayer).display !== 'none' &&
            getComputedStyle(bgLayer).visibility !== 'hidden'
          );
          const hasCustomWallpaper = Boolean(bgLayerVisible && bgImg && bgImg.complete && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0);
          const baseBg = (lightScheme && !hasCustomWallpaper)
            ? '#e6f0fa'
            : (isOpaqueColor(shellBg) ? shellBg : (isOpaqueColor(bodyBg) ? bodyBg : (isOpaqueColor(htmlBg) ? htmlBg : '#090b10')));
          ctx.fillStyle = baseBg;
          ctx.fillRect(0, 0, patchW, patchH);

          // 1) Custom wallpaper local slice (zero full-screen readback)
          let drewCustomImg = false;
          if (hasCustomWallpaper) {
            try {
              const shellRect = bgLayer.getBoundingClientRect();
              const boxW = Math.max(1, shellRect.width || vw + 80);
              const boxH = Math.max(1, shellRect.height || vh + 120);
              const boxLeft = Number.isFinite(shellRect.left) ? shellRect.left : -40;
              const boxTop = Number.isFinite(shellRect.top) ? shellRect.top : -40;
              const imgW = bgImg.naturalWidth;
              const imgH = bgImg.naturalHeight;
              // Match object-fit: cover + scale(1.25)
              const coverScale = Math.max(boxW / imgW, boxH / imgH) * 1.25;
              const drawnW = imgW * coverScale;
              const drawnH = imgH * coverScale;
              const drawnLeft = boxLeft + (boxW - drawnW) * 0.5;
              const drawnTop = boxTop + (boxH - drawnH) * 0.5;
              const sx = (originX - drawnLeft) / coverScale;
              const sy = (originY - drawnTop) / coverScale;
              const sw = patchW / coverScale;
              const sh = patchH / coverScale;
              ctx.drawImage(bgImg, sx, sy, sw, sh, 0, 0, patchW, patchH);
              drewCustomImg = true;
              const dimEl = document.getElementById('home-custom-bg-dim');
              if (dimEl) {
                const dimBg = getComputedStyle(dimEl).backgroundColor;
                if (dimBg && dimBg !== 'rgba(0, 0, 0, 0)' && dimBg !== 'transparent') {
                  ctx.fillStyle = dimBg;
                  ctx.fillRect(0, 0, patchW, patchH);
                }
              }
            } catch {
              drewCustomImg = false;
            }
          }

          // 2) Ambient aurora orbs local slice when no custom wallpaper is active
          if (!drewCustomImg && !lightScheme) {
            const a1 = rootStyle.getPropertyValue('--aurora-1').trim() || '#38bdf8';
            const a2 = rootStyle.getPropertyValue('--aurora-2').trim() || '#818cf8';
            const a3 = rootStyle.getPropertyValue('--aurora-3').trim() || '#2dd4bf';
            const orbs = [
              { cx: -128 + Math.min(vw * 1.1, 680) * 0.5, cy: -128 + Math.min(vw * 1.1, 680) * 0.5, r: Math.min(vw * 1.1, 680) * 0.5, color: a1, alpha: 0.40 },
              { cx: vw + 128 - Math.min(vw * 1.05, 640) * 0.5, cy: vh * 0.25 + Math.min(vw * 1.05, 640) * 0.5, r: Math.min(vw * 1.05, 640) * 0.5, color: a2, alpha: 0.35 },
              { cx: vw / 6 + Math.min(vw * 1.15, 700) * 0.5, cy: vh + 128 - Math.min(vw * 1.15, 700) * 0.5, r: Math.min(vw * 1.15, 700) * 0.5, color: a3, alpha: 0.30 }
            ];
            for (let i = 0; i < orbs.length; i++) {
              const o = orbs[i];
              const lx = o.cx - originX;
              const ly = o.cy - originY;
              ctx.save();
              ctx.globalAlpha = o.alpha;
              const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, Math.max(10, o.r * 0.72));
              g.addColorStop(0, o.color);
              g.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.fillStyle = g;
              ctx.fillRect(0, 0, patchW, patchH);
              ctx.restore();
            }
          }

          // Subtle depth vignette (skip dark vignette on pure light scheme without custom wallpaper)
          if (!lightScheme || drewCustomImg) {
            const vig = ctx.createLinearGradient(0, -originY, 0, vh - originY);
            vig.addColorStop(0, 'rgba(0,0,0,0.12)');
            vig.addColorStop(0.65, 'rgba(0,0,0,0)');
            vig.addColorStop(1, 'rgba(0,0,0,0.16)');
            ctx.fillStyle = vig;
            ctx.fillRect(0, 0, patchW, patchH);
          }
        }

        function measurePatchDarkness(bgCanvas) {
          try {
            const probe = document.createElement('canvas');
            probe.width = 8;
            probe.height = 4;
            const pctx = probe.getContext('2d');
            if (!pctx) return !prefersLightScheme();
            pctx.drawImage(bgCanvas, 0, 0, 8, 4);
            const data = pctx.getImageData(0, 0, 8, 4).data;
            let sum = 0;
            const count = data.length / 4;
            for (let i = 0; i < data.length; i += 4) {
              sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
            }
            const luma = sum / Math.max(1, count);
            if (prefersLightScheme() && luma > 0.48) return false;
            return luma < 0.60;
          } catch {
            return !prefersLightScheme();
          }
        }

        function paintFrostedDockBase(dockCtx, bgCanvas, pad, railW, railH, isDark, isAndroid) {
          const totalW = railW + pad * 2;
          const totalH = railH + pad * 2;
          dockCtx.clearRect(0, 0, totalW, totalH);
          dockCtx.drawImage(bgCanvas, 0, 0, totalW, totalH);

          // Fast cross-platform frosted blur inside the Dock stadium only (works on Safari/WKWebView & Android)
          dockCtx.save();
          roundRectPath(dockCtx, pad, pad, railW, railH, Math.min(railW, railH) * 0.5);
          dockCtx.clip();

          const downW = Math.max(12, Math.round(railW / 6));
          const downH = Math.max(12, Math.round(railH / 6));
          const scratch = document.createElement('canvas');
          scratch.width = downW;
          scratch.height = downH;
          const sctx = scratch.getContext('2d');
          if (sctx) {
            sctx.imageSmoothingEnabled = true;
            sctx.imageSmoothingQuality = 'high';
            const sx = (pad / totalW) * bgCanvas.width;
            const sy = (pad / totalH) * bgCanvas.height;
            const sw = (railW / totalW) * bgCanvas.width;
            const sh = (railH / totalH) * bgCanvas.height;
            sctx.drawImage(bgCanvas, sx, sy, sw, sh, 0, 0, downW, downH);
            dockCtx.imageSmoothingEnabled = true;
            dockCtx.imageSmoothingQuality = 'high';
            dockCtx.drawImage(scratch, 0, 0, downW, downH, pad, pad, railW, railH);
          }

          // Dock translucent liquid glass tint calibrated to match live backdrop-filter brightness
          const g = dockCtx.createLinearGradient(pad, pad, pad, pad + railH);
          if (isAndroid && isDark) {
            g.addColorStop(0, 'rgba(54, 66, 86, 0.56)');
            g.addColorStop(0.5, 'rgba(34, 42, 58, 0.52)');
            g.addColorStop(1, 'rgba(42, 52, 70, 0.56)');
          } else if (isDark) {
            g.addColorStop(0, 'rgba(255, 255, 255, 0.30)');
            g.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)');
            g.addColorStop(1, 'rgba(255, 255, 255, 0.23)');
          } else {
            g.addColorStop(0, 'rgba(255, 255, 255, 0.78)');
            g.addColorStop(0.5, 'rgba(246, 250, 255, 0.62)');
            g.addColorStop(1, 'rgba(236, 245, 254, 0.68)');
          }
          dockCtx.fillStyle = g;
          dockCtx.fillRect(pad, pad, railW, railH);

          // Top inner crystal rim sheen
          const sheen = dockCtx.createLinearGradient(pad, pad, pad, pad + railH);
          sheen.addColorStop(0, isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.55)');
          sheen.addColorStop(0.24, 'rgba(255, 255, 255, 0)');
          sheen.addColorStop(0.84, 'rgba(255, 255, 255, 0)');
          sheen.addColorStop(1, isDark ? 'rgba(130, 206, 255, 0.14)' : 'rgba(138, 200, 245, 0.14)');
          dockCtx.fillStyle = sheen;
          dockCtx.fillRect(pad, pad, railW, railH);
          dockCtx.restore();

          // Crisp 1.1px Dock capsule edge (visibly refracted when lens crosses Dock boundary)
          dockCtx.save();
          roundRectPath(dockCtx, pad + 0.55, pad + 0.55, railW - 1.1, railH - 1.1, Math.min(railW, railH) * 0.5);
          dockCtx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.42)' : 'rgba(255, 255, 255, 0.90)';
          dockCtx.lineWidth = 1.1;
          dockCtx.stroke();
          dockCtx.restore();
        }

        function paintDockItems(sceneCtx, dockBaseCanvas, pad, railW, railH, items, previewIdx, isDark) {
          const totalW = railW + pad * 2;
          const totalH = railH + pad * 2;
          sceneCtx.clearRect(0, 0, totalW, totalH);
          sceneCtx.drawImage(dockBaseCanvas, 0, 0, totalW, totalH);

          const activeColor = isDark ? '#54b4f5' : '#0077c9';
          const idleIconColor = isDark ? 'rgba(255, 255, 255, 0.92)' : 'rgba(28, 38, 52, 0.88)';
          const idleLabelColor = isDark ? 'rgba(255, 255, 255, 0.78)' : 'rgba(40, 51, 64, 0.84)';

          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const isSelected = i === previewIdx;
            const iconColor = isSelected ? activeColor : idleIconColor;
            const labelColor = isSelected ? activeColor : idleLabelColor;

            // Draw exact vector icon
            if (item.svgRect && item.iconSpec && item.iconSpec.shapes.length) {
              const r = item.svgRect;
              const [vx, vy, vw, vh] = item.iconSpec.viewBox;
              const sx = r.w / Math.max(1, vw);
              const sy = r.h / Math.max(1, vh);
              sceneCtx.save();
              sceneCtx.translate(pad + r.left - vx * sx, pad + r.top - vy * sy);
              sceneCtx.scale(sx, sy);
              sceneCtx.strokeStyle = iconColor;
              sceneCtx.lineWidth = item.iconSpec.strokeWidth || 2;
              sceneCtx.lineCap = 'round';
              sceneCtx.lineJoin = 'round';
              if (isSelected) {
                sceneCtx.shadowColor = isDark ? 'rgba(84, 180, 245, 0.48)' : 'rgba(0, 119, 201, 0.24)';
                sceneCtx.shadowBlur = 5;
              }
              for (let s = 0; s < item.iconSpec.shapes.length; s++) {
                const sh = item.iconSpec.shapes[s];
                if (sh.tag === 'path' && sh.path2d) {
                  sceneCtx.stroke(sh.path2d);
                } else if (sh.tag === 'circle') {
                  sceneCtx.beginPath();
                  sceneCtx.arc(sh.cx, sh.cy, sh.r, 0, Math.PI * 2);
                  sceneCtx.stroke();
                } else if (sh.tag === 'rect') {
                  roundRectPath(sceneCtx, sh.x, sh.y, sh.w, sh.h, sh.rx || 0);
                  sceneCtx.stroke();
                } else if (sh.tag === 'line') {
                  sceneCtx.beginPath();
                  sceneCtx.moveTo(sh.x1, sh.y1);
                  sceneCtx.lineTo(sh.x2, sh.y2);
                  sceneCtx.stroke();
                }
              }
              sceneCtx.restore();
            }

            // Draw exact label text (portrait only; automatically omitted when hidden in landscape)
            if (item.label && item.labelRect && item.labelRect.w > 0 && item.labelRect.h > 0) {
              const lr = item.labelRect;
              sceneCtx.save();
              sceneCtx.fillStyle = labelColor;
              sceneCtx.font = `${isSelected ? '700' : '500'} ${lr.fontSize} ${lr.fontFamily}`;
              sceneCtx.textAlign = 'center';
              sceneCtx.textBaseline = 'middle';
              if (isSelected && isDark) {
                sceneCtx.shadowColor = 'rgba(84, 180, 245, 0.34)';
                sceneCtx.shadowBlur = 6;
              }
              sceneCtx.fillText(item.label, pad + lr.cx, pad + lr.cy + 0.5);
              sceneCtx.restore();
            }
          }
        }

        function createWebGLRenderer(canvas) {
          const opts = {
            alpha: true,
            antialias: false,
            depth: false,
            stencil: false,
            premultipliedAlpha: true,
            preserveDrawingBuffer: true,
            powerPreference: 'high-performance'
          };
          const gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
          if (!gl) return null;

          const compile = (type, src) => {
            const sh = gl.createShader(type);
            if (!sh) return null;
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
              gl.deleteShader(sh);
              return null;
            }
            return sh;
          };

          const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
          const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
          if (!vs || !fs) {
            if (vs) gl.deleteShader(vs);
            if (fs) gl.deleteShader(fs);
            return null;
          }

          const prog = gl.createProgram();
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.linkProgram(prog);
          gl.deleteShader(vs);
          gl.deleteShader(fs);
          if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            gl.deleteProgram(prog);
            return null;
          }

          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
            0, 0,
            1, 0,
            0, 1,
            1, 1
          ]), gl.STATIC_DRAW);

          const tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

          const aLocal = gl.getAttribLocation(prog, 'aLocal');
          const loc = {
            uQuadNdc: gl.getUniformLocation(prog, 'uQuadNdc'),
            uQuadSize: gl.getUniformLocation(prog, 'uQuadSize'),
            uSize: gl.getUniformLocation(prog, 'uSize'),
            uLensCenter: gl.getUniformLocation(prog, 'uLensCenter'),
            uSceneSize: gl.getUniformLocation(prog, 'uSceneSize'),
            uLift: gl.getUniformLocation(prog, 'uLift'),
            uTilt: gl.getUniformLocation(prog, 'uTilt'),
            uDark: gl.getUniformLocation(prog, 'uDark'),
            uVertical: gl.getUniformLocation(prog, 'uVertical'),
            uScene: gl.getUniformLocation(prog, 'uScene')
          };

          let lost = false;
          canvas.addEventListener('webglcontextlost', (ev) => {
            ev.preventDefault();
            lost = true;
          }, false);

          return {
            isLost: () => lost || gl.isContextLost(),
            uploadScene(sceneCanvas) {
              if (lost || gl.isContextLost()) return false;
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
              gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sceneCanvas);
              return true;
            },
            clear() {
              if (lost || gl.isContextLost()) return;
              gl.viewport(0, 0, canvas.width, canvas.height);
              gl.clearColor(0, 0, 0, 0);
              gl.clear(gl.COLOR_BUFFER_BIT);
            },
            draw(geom, canvasCssW, canvasCssH, pad, isDark, vertical) {
              if (lost || gl.isContextLost()) return false;
              gl.viewport(0, 0, canvas.width, canvas.height);
              gl.clearColor(0, 0, 0, 0);
              gl.clear(gl.COLOR_BUFFER_BIT);
              if (geom.amount <= 0.004) return true;

              const qCx = pad + geom.cx;
              const qCy = pad + geom.cy;
              const qW = geom.w + SHADOW_PAD_CSS * 2;
              const qH = geom.h + SHADOW_PAD_CSS * 2;
              const qLeft = qCx - qW * 0.5;
              const qTop = qCy - qH * 0.5;

              const ndcL = (qLeft / canvasCssW) * 2 - 1;
              const ndcR = ((qLeft + qW) / canvasCssW) * 2 - 1;
              const ndcT = 1 - (qTop / canvasCssH) * 2;
              const ndcB = 1 - ((qTop + qH) / canvasCssH) * 2;

              gl.useProgram(prog);
              gl.bindBuffer(gl.ARRAY_BUFFER, buf);
              gl.enableVertexAttribArray(aLocal);
              gl.vertexAttribPointer(aLocal, 2, gl.FLOAT, false, 0, 0);

              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.uniform1i(loc.uScene, 0);

              gl.uniform4f(loc.uQuadNdc, ndcL, ndcT, ndcR, ndcB);
              gl.uniform2f(loc.uQuadSize, qW, qH);
              gl.uniform2f(loc.uSize, geom.w, geom.h);
              gl.uniform2f(loc.uLensCenter, qCx, qCy);
              gl.uniform2f(loc.uSceneSize, canvasCssW, canvasCssH);
              gl.uniform1f(loc.uLift, geom.amount);
              gl.uniform1f(loc.uTilt, geom.tilt);
              gl.uniform1f(loc.uDark, isDark ? 1.0 : 0.0);
              gl.uniform1f(loc.uVertical, vertical ? 1.0 : 0.0);

              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
              return true;
            },
            destroy() {
              try {
                gl.deleteTexture(tex);
                gl.deleteBuffer(buf);
                gl.deleteProgram(prog);
              } catch {}
            }
          };
        }

        function bindDock(selector = '.dock-nav-btn') {
          const buttons = [...document.querySelectorAll(selector)];
          const rail = buttons[0]?.parentElement;
          if (!rail || !window.PointerEvent || rail.dataset.glassSelectorBound === '1') return null;
          rail.dataset.glassSelectorBound = '1';
          rail.classList.add('glass-selector', 'dock-refractive-rail');

          // Mount dedicated non-clipping overlay stage inside rail
          const stage = document.createElement('div');
          stage.className = 'dock-refractive-stage';
          stage.setAttribute('aria-hidden', 'true');

          const glCanvas = document.createElement('canvas');
          glCanvas.className = 'dock-refractive-canvas';
          stage.appendChild(glCanvas);

          // Non-shader fallback magnifier viewport (cloned icons magnified 1.14x + dynamic specular + translucent glass)
          const fbLens = document.createElement('div');
          fbLens.className = 'dock-refractive-fallback';
          const fbTrack = document.createElement('div');
          fbTrack.className = 'dock-refractive-fallback-track';
          const fbItems = buttons.map((btn) => {
            const clone = document.createElement('div');
            clone.className = 'dock-refractive-fallback-item';
            const svg = btn.querySelector('svg');
            if (svg) clone.appendChild(svg.cloneNode(true));
            const sp = btn.querySelector('span');
            if (sp) {
              const labelClone = document.createElement('span');
              labelClone.textContent = sp.textContent;
              labelClone.className = sp.className;
              clone.appendChild(labelClone);
            }
            fbTrack.appendChild(clone);
            return clone;
          });
          const fbRim = document.createElement('div');
          fbRim.className = 'dock-refractive-fallback-rim';
          fbLens.appendChild(fbTrack);
          fbLens.appendChild(fbRim);
          stage.appendChild(fbLens);
          rail.appendChild(stage);

          const iconSpecs = buttons.map((btn) => parseSvgShapes(btn.querySelector('svg')));

          let glRenderer = null;
          let useFallback = Boolean(window.__fengForceDockLensFallback);
          if (!useFallback) {
            try {
              glRenderer = createWebGLRenderer(glCanvas);
            } catch {
              glRenderer = null;
            }
            if (!glRenderer) useFallback = true;
          }

          // Reusable tiny offscreen canvases for local texture patch (never screen-sized)
          const bgCanvas = document.createElement('canvas');
          const dockBaseCanvas = document.createElement('canvas');
          const sceneCanvas = document.createElement('canvas');

          const getActiveIndex = () => {
            const idx = buttons.findIndex((b) => b.classList.contains('is-active-tab'));
            return idx >= 0 ? idx : 0;
          };

          const posSpring = createSpring(getActiveIndex());
          const liftSpring = createSpring(0);
          let posTarget = posSpring.value;
          let liftTarget = 0;

          let pointerId = null;
          let initialIdx = getActiveIndex();
          let previewIdx = initialIdx;
          let lastUploadedPreviewIdx = -1;
          let suppressClickUntil = 0;
          let rafId = 0;
          let pumpTimer = 0;
          let lastTs = 0;
          let slowFrameStreak = 0;
          let moved = false;
          let ticked = false;
          let fromCollapsedPill = false;
          let originClient = 0;
          let grabOffset = 0;
          let layout = null;
          let isDarkTheme = !prefersLightScheme();
          let textureReady = false;

          const measureLayout = () => {
            if (buttons.some((b) => !b.offsetWidth || !b.offsetHeight)) return null;
            const rRect = rail.getBoundingClientRect();
            if (rRect.width < 20 || rRect.height < 20) return null;
            const firstRect = buttons[0].getBoundingClientRect();
            const secondRect = buttons.length > 1 ? buttons[1].getBoundingClientRect() : firstRect;
            const vertical = buttons.length > 1 && secondRect.top > firstRect.top + firstRect.height * 0.5;
            const items = buttons.map((btn, i) => {
              const br = btn.getBoundingClientRect();
              const svg = btn.querySelector('svg');
              const sr = svg ? svg.getBoundingClientRect() : null;
              const sp = btn.querySelector('span');
              const lr = sp ? sp.getBoundingClientRect() : null;
              const spCs = sp ? getComputedStyle(sp) : null;
              return {
                left: br.left - rRect.left,
                top: br.top - rRect.top,
                w: br.width,
                h: br.height,
                cx: br.left - rRect.left + br.width * 0.5,
                cy: br.top - rRect.top + br.height * 0.5,
                clientCenter: vertical ? (br.top + br.height * 0.5) : (br.left + br.width * 0.5),
                svgRect: sr && sr.width > 0 ? {
                  left: sr.left - rRect.left,
                  top: sr.top - rRect.top,
                  w: sr.width,
                  h: sr.height
                } : null,
                label: sp ? sp.textContent.trim() : '',
                labelRect: lr && lr.width > 0 && lr.height > 0 ? {
                  cx: lr.left - rRect.left + lr.width * 0.5,
                  cy: lr.top - rRect.top + lr.height * 0.5,
                  w: lr.width,
                  h: lr.height,
                  fontSize: (spCs && spCs.fontSize) || '10px',
                  fontFamily: (spCs && spCs.fontFamily) || 'sans-serif'
                } : null,
                iconSpec: iconSpecs[i]
              };
            });
            const compact = window.innerHeight < 520 || window.innerWidth < 350;
            return {
              railLeft: rRect.left,
              railTop: rRect.top,
              railW: rRect.width,
              railH: rRect.height,
              vertical,
              compact,
              items
            };
          };

          const positionFromClient = (clientCoord) => {
            if (!layout) return initialIdx;
            const { items } = layout;
            const count = items.length;
            if (count <= 1) return 0;
            const firstC = items[0].clientCenter;
            const lastC = items[count - 1].clientCenter;
            const span = Math.max(1, lastC - firstC);
            const raw = ((clientCoord - firstC) / span) * (count - 1);
            if (raw < 0) return -0.06 * (1 - Math.exp(raw * 3.5));
            if (raw > count - 1) return (count - 1) + 0.06 * (1 - Math.exp(-(raw - (count - 1)) * 3.5));
            return raw;
          };

          const prepareLocalTextures = () => {
            if (!layout) return;
            const dpr = resolveTargetDpr();
            const cssW = Math.ceil(layout.railW + PAD_CSS * 2);
            const cssH = Math.ceil(layout.railH + PAD_CSS * 2);
            const pixW = Math.max(2, Math.round(cssW * dpr));
            const pixH = Math.max(2, Math.round(cssH * dpr));

            // Resize small offscreen canvases only when geometry changes
            if (bgCanvas.width !== pixW || bgCanvas.height !== pixH) {
              bgCanvas.width = pixW;
              bgCanvas.height = pixH;
              dockBaseCanvas.width = pixW;
              dockBaseCanvas.height = pixH;
              sceneCanvas.width = pixW;
              sceneCanvas.height = pixH;
            }

            const bgCtx = bgCanvas.getContext('2d');
            const dockCtx = dockBaseCanvas.getContext('2d');
            if (!bgCtx || !dockCtx) {
              useFallback = true;
              return;
            }
            bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            paintLocalBackground(bgCtx, layout.railLeft - PAD_CSS, layout.railTop - PAD_CSS, cssW, cssH);
            isDarkTheme = measurePatchDarkness(bgCanvas);
            rail.classList.toggle('dock-lens-light', !isDarkTheme);

            const isAndroid = Boolean(document.body && document.body.classList.contains('is-native-android'));
            dockCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            paintFrostedDockBase(dockCtx, bgCanvas, PAD_CSS, layout.railW, layout.railH, isDarkTheme, isAndroid);

            if (!useFallback && glRenderer && !glRenderer.isLost()) {
              if (glCanvas.width !== pixW || glCanvas.height !== pixH) {
                glCanvas.width = pixW;
                glCanvas.height = pixH;
              }
              glCanvas.style.left = `${-PAD_CSS}px`;
              glCanvas.style.top = `${-PAD_CSS}px`;
              glCanvas.style.width = `${cssW}px`;
              glCanvas.style.height = `${cssH}px`;
            }

            // Position cloned fallback items to match live button rects exactly
            fbTrack.style.width = `${layout.railW}px`;
            fbTrack.style.height = `${layout.railH}px`;
            for (let i = 0; i < layout.items.length; i++) {
              const it = layout.items[i];
              const el = fbItems[i];
              el.style.left = `${it.left}px`;
              el.style.top = `${it.top}px`;
              el.style.width = `${it.w}px`;
              el.style.height = `${it.h}px`;
            }

            lastUploadedPreviewIdx = -1;
            textureReady = true;
          };

          const syncSceneForPreview = (idx) => {
            if (!layout || !textureReady || idx === lastUploadedPreviewIdx) return;
            lastUploadedPreviewIdx = idx;
            for (let i = 0; i < fbItems.length; i++) {
              fbItems[i].classList.toggle('is-active-preview', i === idx);
            }
            if (useFallback || !glRenderer || glRenderer.isLost()) return;
            const dpr = sceneCanvas.width / Math.max(1, Math.ceil(layout.railW + PAD_CSS * 2));
            const sctx = sceneCanvas.getContext('2d');
            if (!sctx) return;
            sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            paintDockItems(sctx, dockBaseCanvas, PAD_CSS, layout.railW, layout.railH, layout.items, idx, isDarkTheme);
            if (!glRenderer.uploadScene(sceneCanvas)) {
              useFallback = true;
            }
          };

          const applyPreviewClasses = (idx) => {
            for (let i = 0; i < buttons.length; i++) {
              buttons[i].classList.toggle('glass-preview', i === idx);
            }
          };

          const stopTimers = () => {
            if (rafId) {
              cancelAnimationFrame(rafId);
              rafId = 0;
            }
            if (pumpTimer) {
              clearTimeout(pumpTimer);
              pumpTimer = 0;
            }
          };

          const clearVisualState = () => {
            stopTimers();
            rail.classList.remove('is-tracking', 'is-settling', 'dock-lens-active');
            rail.removeAttribute('data-lens-mode');
            rail.style.removeProperty('--dock-lens-lift');
            buttons.forEach((b) => {
              b.classList.remove('glass-preview');
              b.style.removeProperty('--lens-cover');
            });
            if (glRenderer && !glRenderer.isLost()) glRenderer.clear();
            glCanvas.style.opacity = '0';
            fbLens.style.opacity = '0';
            fbLens.style.display = 'none';
            textureReady = false;
            lastUploadedPreviewIdx = -1;
          };

          const renderFrame = (geom) => {
            const activeFallback = Boolean(useFallback || window.__fengForceDockLensFallback || !glRenderer || glRenderer.isLost());
            const reduced = prefersReducedMotion();
            rail.dataset.lensMode = reduced ? 'reduced' : (activeFallback ? 'fallback' : 'webgl');
            rail.style.setProperty('--dock-lens-lift', geom.amount.toFixed(3));

            if (reduced || geom.amount <= 0.004) {
              if (glRenderer && !glRenderer.isLost()) glRenderer.clear();
              glCanvas.style.opacity = '0';
              fbLens.style.opacity = '0';
              fbLens.style.display = 'none';
              return;
            }

            if (geom.selected !== previewIdx) {
              previewIdx = geom.selected;
              applyPreviewClasses(previewIdx);
              if (pointerId != null && moved && typeof triggerHaptic === 'function') {
                triggerHaptic(4);
                ticked = true;
              }
            }
            syncSceneForPreview(previewIdx);

            if (!activeFallback) {
              fbLens.style.opacity = '0';
              fbLens.style.display = 'none';
              buttons.forEach((b) => b.style.removeProperty('--lens-cover'));
              glCanvas.style.opacity = '1';
              const cssW = Math.ceil(layout.railW + PAD_CSS * 2);
              const cssH = Math.ceil(layout.railH + PAD_CSS * 2);
              const drawStart = performance.now();
              const ok = glRenderer.draw(geom, cssW, cssH, PAD_CSS, isDarkTheme, layout.vertical);
              const drawMs = performance.now() - drawStart;
              if (!ok) {
                useFallback = true;
              } else {
                if (pointerId != null && drawMs > 30) {
                  slowFrameStreak += 1;
                  if (slowFrameStreak >= 8) useFallback = true;
                } else if (drawMs < 18) {
                  slowFrameStreak = 0;
                }
                return;
              }
            }

            // Smooth non-shader Fallback: live 1.14x optical magnifier + position-driven specular + frosted glass
            glCanvas.style.opacity = '0';
            fbLens.style.display = 'block';
            fbLens.style.opacity = String(Math.min(1, geom.amount * 16));
            fbLens.style.width = `${geom.w.toFixed(2)}px`;
            fbLens.style.height = `${geom.h.toFixed(2)}px`;
            fbLens.style.transform = `translate3d(${geom.left.toFixed(2)}px, ${geom.top.toFixed(2)}px, 0)`;
            fbLens.style.setProperty('--lens-lift', geom.amount.toFixed(3));
            fbLens.style.setProperty('--lens-tilt', geom.tilt.toFixed(3));
            const lightAngle = layout.vertical
              ? (250 + geom.tilt * 36)
              : (162 + geom.tilt * 38);
            fbLens.style.setProperty('--lens-light-angle', `${lightAngle.toFixed(1)}deg`);
            // Magnify underlying track 1.14x anchored exactly at lens center
            const scale = geom.scale;
            const tx = geom.w * 0.5 - geom.cx * scale;
            const ty = geom.h * 0.5 - geom.cy * scale;
            fbTrack.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
            // Fade underlying unmagnified DOM button smoothly inside fallback lens to prevent double-vision ghosting
            const lensHalf = (layout.vertical ? geom.h : geom.w) * 0.5;
            const lensCenterAxis = layout.vertical ? geom.cy : geom.cx;
            for (let i = 0; i < layout.items.length; i++) {
              const itemC = layout.vertical ? layout.items[i].cy : layout.items[i].cx;
              const dist = Math.abs(itemC - lensCenterAxis);
              const cover = Math.max(0, Math.min(1, 1 - (dist - lensHalf * 0.48) / Math.max(12, lensHalf * 0.45))) * Math.min(1, geom.amount * 3);
              buttons[i].style.setProperty('--lens-cover', cover.toFixed(3));
            }
          };

          const tick = () => {
            rafId = 0;
            if (pumpTimer) {
              clearTimeout(pumpTimer);
              pumpTimer = 0;
            }
            if (!layout) {
              clearVisualState();
              return;
            }
            const now = performance.now();
            const dtMs = lastTs ? Math.max(1, now - lastTs) : 16.6;
            lastTs = now;
            const dtSec = Math.max(0.001, Math.min(0.25, dtMs / 1000));

            const reduced = prefersReducedMotion();
            let liftSettled = true;
            let posSettled = true;
            if (reduced) {
              liftSpring.value = 0;
              liftSpring.velocity = 0;
              if (pointerId == null) {
                posSpring.value = posTarget;
                posSpring.velocity = 0;
              }
            } else {
              liftSettled = stepSpring(liftSpring, liftTarget, dtSec);
              if (pointerId == null) {
                posSettled = stepSpring(posSpring, posTarget, dtSec);
              } else {
                posSettled = false;
              }
            }

            const geom = computeLensGeometry({
              railW: layout.railW,
              railH: layout.railH,
              railLeft: layout.railLeft,
              railTop: layout.railTop,
              items: layout.items,
              pos: posSpring.value,
              lift: reduced ? 0 : liftSpring.value,
              vertical: layout.vertical,
              compact: layout.compact,
              viewportW: window.innerWidth,
              viewportH: window.innerHeight
            });

            renderFrame(geom);

            if (pointerId != null || !liftSettled || !posSettled) {
              rafId = requestAnimationFrame(tick);
              // Keep spring wall-clock responsive even if host browser throttles idle rAF
              if (!liftSettled || !posSettled) {
                pumpTimer = setTimeout(() => {
                  pumpTimer = 0;
                  if (rafId) {
                    cancelAnimationFrame(rafId);
                    rafId = 0;
                    tick();
                  }
                }, 48);
              }
            } else {
              lastTs = 0;
              clearVisualState();
            }
          };

          const ensureLoop = () => {
            if (!rafId) {
              lastTs = performance.now();
              rafId = requestAnimationFrame(tick);
              if (!pumpTimer) {
                pumpTimer = setTimeout(() => {
                  pumpTimer = 0;
                  if (rafId) {
                    cancelAnimationFrame(rafId);
                    rafId = 0;
                    tick();
                  }
                }, 48);
              }
            }
          };

          const detachWindowListeners = () => {
            window.removeEventListener('pointermove', onPointerMove, true);
            window.removeEventListener('pointerup', onPointerEnd, true);
            window.removeEventListener('pointercancel', onPointerEnd, true);
          };

          const finishGesture = (ev, forceCancel = false) => {
            if (pointerId == null) return;
            if (ev && ev.pointerId != null && ev.pointerId !== pointerId) return;
            const activePid = pointerId;
            pointerId = null;
            detachWindowListeners();
            try {
              if (typeof rail.hasPointerCapture === 'function' && rail.hasPointerCapture(activePid)) {
                rail.releasePointerCapture(activePid);
              }
            } catch {}

            const commit = Boolean(!forceCancel && ev && ev.type === 'pointerup');
            if (commit && layout) {
              const coord = layout.vertical ? ev.clientY : ev.clientX;
              if (Number.isFinite(coord)) {
                const travel = Math.abs(coord - originClient);
                if (travel >= (fromCollapsedPill ? 14 : 4)) moved = true;
                if (!fromCollapsedPill || moved) {
                  const decay = Math.max(0, 1 - travel / 24);
                  posSpring.value = positionFromClient(coord - grabOffset * decay);
                }
              }
            }

            const count = buttons.length;
            const selectedIdx = commit
              ? Math.max(0, Math.min(count - 1, Math.round(posSpring.value)))
              : initialIdx;

            posTarget = selectedIdx;
            liftTarget = 0;
            rail.classList.remove('is-tracking');
            rail.classList.add('is-settling');
            previewIdx = selectedIdx;
            applyPreviewClasses(selectedIdx);

            const targetBtn = buttons[selectedIdx] || buttons[0];
            if (commit && targetBtn) {
              suppressClickUntil = performance.now() + 380;
              if (!ticked && typeof triggerHaptic === 'function') triggerHaptic(6);
              if (moved && rail.id === 'bottom-tab-dock-pill' && typeof state !== 'undefined' && state.dockCollapsed) {
                state.dockCollapsed = false;
                if (typeof syncNativeDockState === 'function') syncNativeDockState();
              }
              if (!fromCollapsedPill || moved) {
                targetBtn.click();
              }
            } else {
              suppressClickUntil = performance.now() + 240;
            }

            if (prefersReducedMotion()) {
              posSpring.value = posTarget;
              posSpring.velocity = 0;
              liftSpring.value = 0;
              liftSpring.velocity = 0;
              clearVisualState();
            } else {
              ensureLoop();
            }
          };

          const onPointerMove = (ev) => {
            if (pointerId == null || ev.pointerId !== pointerId || !layout) return;
            const list = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : null;
            const latest = list && list.length ? list[list.length - 1] : ev;
            const coord = layout.vertical ? latest.clientY : latest.clientX;
            if (!Number.isFinite(coord)) return;
            const travel = Math.abs(coord - originClient);
            if (travel >= (fromCollapsedPill ? 14 : 4)) moved = true;
            if (fromCollapsedPill && !moved) return;
            const decay = Math.max(0, 1 - travel / 24);
            posSpring.value = positionFromClient(coord - grabOffset * decay);
            posSpring.velocity = 0;
            ensureLoop();
          };

          const onPointerEnd = (ev) => finishGesture(ev, false);

          rail.addEventListener('pointerdown', (ev) => {
            if (!ev.isPrimary || (ev.button != null && ev.button !== 0)) return;
            if (pointerId != null) finishGesture(null, true);

            // Handle portrait collapsed single-orb Dock cleanly
            fromCollapsedPill = Boolean(
              rail.id === 'bottom-tab-dock-pill' &&
              typeof state !== 'undefined' &&
              state.dockCollapsed &&
              buttons.some((b) => !b.offsetWidth)
            );
            if (fromCollapsedPill) {
              state.dockCollapsed = false;
              if (typeof syncNativeDockState === 'function') syncNativeDockState();
            }

            layout = measureLayout();
            if (!layout) return;

            initialIdx = getActiveIndex();
            originClient = layout.vertical ? ev.clientY : ev.clientX;
            const hitBtn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('button') : null;
            const hitIdx = hitBtn ? buttons.indexOf(hitBtn) : -1;
            let startPos;
            if (fromCollapsedPill) {
              startPos = initialIdx;
              grabOffset = 0;
            } else if (hitIdx >= 0) {
              startPos = hitIdx;
              grabOffset = originClient - layout.items[hitIdx].clientCenter;
            } else {
              startPos = positionFromClient(originClient);
              grabOffset = 0;
            }

            pointerId = ev.pointerId;
            moved = false;
            ticked = false;
            slowFrameStreak = 0;
            useFallback = Boolean(window.__fengForceDockLensFallback || !glRenderer || glRenderer.isLost());

            try { rail.setPointerCapture(ev.pointerId); } catch {}
            prepareLocalTextures();

            posSpring.value = startPos;
            posSpring.velocity = 0;
            posTarget = startPos;
            previewIdx = Math.max(0, Math.min(buttons.length - 1, Math.round(startPos)));
            applyPreviewClasses(previewIdx);
            syncSceneForPreview(previewIdx);

            const reduced = prefersReducedMotion();
            liftTarget = reduced ? 0 : 1;
            if (reduced) {
              liftSpring.value = 0;
              liftSpring.velocity = 0;
            } else if (liftSpring.value < 0.08) {
              // Immediate initial spring step so press-and-hold renders on frame 0 with zero delay
              stepSpring(liftSpring, 1, 0.016);
            }

            rail.classList.remove('is-settling');
            rail.classList.add('is-tracking', 'dock-lens-active');

            // Render initial frame synchronously so press-and-hold never waits on idle rAF
            renderFrame(computeLensGeometry({
              railW: layout.railW,
              railH: layout.railH,
              railLeft: layout.railLeft,
              railTop: layout.railTop,
              items: layout.items,
              pos: posSpring.value,
              lift: reduced ? 0 : liftSpring.value,
              vertical: layout.vertical,
              compact: layout.compact,
              viewportW: window.innerWidth,
              viewportH: window.innerHeight
            }));

            window.addEventListener('pointermove', onPointerMove, true);
            window.addEventListener('pointerup', onPointerEnd, true);
            window.addEventListener('pointercancel', onPointerEnd, true);
            ensureLoop();
          });

          // Guard against parent scroll/pull-to-refresh stealing drags on mobile WebViews
          rail.addEventListener('touchstart', (ev) => {
            if (buttons.some((b) => !b.offsetWidth || !b.offsetHeight)) return;
            ev.stopPropagation();
          }, { passive: true });
          rail.addEventListener('touchmove', (ev) => {
            if (pointerId == null) return;
            ev.preventDefault();
            ev.stopPropagation();
          }, { passive: false });

          rail.addEventListener('click', (ev) => {
            if (!ev.isTrusted || ev.detail === 0) return;
            if (performance.now() < suppressClickUntil) {
              ev.preventDefault();
              ev.stopImmediatePropagation();
            }
          }, true);

          const cancelActive = () => finishGesture(null, true);
          window.addEventListener('blur', cancelActive);
          window.addEventListener('resize', () => {
            cancelActive();
            layout = null;
          }, { passive: true });
          document.addEventListener('visibilitychange', () => {
            if (document.hidden) cancelActive();
          });

          window.__fengSyncDockLensSelection = (navKey) => {
            if (pointerId != null) return;
            const idx = buttons.findIndex((b) => b.dataset.nav === navKey);
            if (idx >= 0) {
              posSpring.value = idx;
              posSpring.velocity = 0;
              posTarget = idx;
              initialIdx = idx;
              previewIdx = idx;
            }
          };

          window.__fengDockLensDebug = {
            getMode: () => (prefersReducedMotion() ? 'reduced' : (useFallback || window.__fengForceDockLensFallback || !glRenderer || glRenderer.isLost() ? 'fallback' : 'webgl')),
            getState: () => ({
              pos: posSpring.value,
              lift: liftSpring.value,
              previewIdx,
              isDarkTheme,
              active: pointerId != null,
              layout
            })
          };

          return {
            cancel: cancelActive,
            destroy: () => {
              cancelActive();
              if (glRenderer) glRenderer.destroy();
              stage.remove();
            }
          };
        }

        return {
          SPRING_MASS,
          SPRING_STIFFNESS,
          SPRING_DAMPING,
          MAGNIFY_GAIN,
          VERT_SRC,
          FRAG_SRC,
          createSpring,
          stepSpring,
          computeLensGeometry,
          bindDock
        };
      })();
