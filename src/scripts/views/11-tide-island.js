      // Tide Island V5. Only this view owns the canvases, textures and input handlers.
      let disposeAboutTide = null;
      function syncAboutTide(open) {
        document.documentElement.classList.toggle('about-tide-open', open);
        disposeAboutTide?.();
        disposeAboutTide = open ? mountAboutTide() : null;
      }

      function mountAboutTide() {
        const view = $('view-settings-about'), logo = $('about-tide-logo');
        const events = new AbortController(), options = {signal: events.signal};
        function node(parent, tag, className) {
          const el = document.createElement(tag);
          if (className) el.className = className;
          parent.appendChild(el);
          return el;
        }
        const phone = node(view, 'span', 'about-tide');
        phone.setAttribute('aria-hidden', 'true');
        const island = node(phone, 'span', 'about-tide-island');
        const peek = node(island, 'canvas'), eco = node(island, 'canvas'), trace = node(island, 'canvas');
        const beach = node(island, 'span', 'about-tide-beach'), hint = node(island, 'span', 'about-tide-hint');
        const scene = document.createElement('canvas'), sea = node(phone, 'canvas'), spray = node(phone, 'canvas');
        const ctx = scene.getContext('2d'), dust = spray.getContext('2d');
        const atlas = new Image(), art = new Image();
        const W = 944;
        let H, cx, cy, far, light, shoreX, shoreWidth, rowHeight;
        let disposed = false, decoded = false, prepared = false, pending = false;
        let workTimer = 0, work = null;
        sea.hidden = spray.hidden = eco.hidden = trace.hidden = beach.hidden = true;
        const PI = Math.PI, TAU = 2 * PI, clamp = x => Math.max(0, Math.min(1, x)), smooth = (a, b, x) => {
          let t = clamp((x - a) / (b - a));
          return t * t * (3 - 2 * t)
        };
        function rng(seed) { return () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296) }
        // Tileable material. RG = two independent turbulent fields. B = cellular foam.
        // A = high frequency aeration. No image assets or network.
        const N = 512, tile = new Uint8Array(N * N * 4);
        function* bake() {
          const rand = rng(7689), f = new Float32Array(N * N), ids = new Int32Array(N), weights = new Float32Array(N);
          for (let channel = 0; channel < 2; channel++) {
            f.fill(0);
            for (let n = 8, a = 1; n <= 512; n *= 2, a *= .61) {
              yield;
              let field = Float32Array.from({length: n * n}, () => rand() - .5);
              for (let x = 0; x < N; x++) {
                let q = x * n / N;
                ids[x] = q;
                weights[x] = smooth(0, 1, q - ids[x])
              }
              for (let y = 0; y < N; y++) {
                let i = ids[y] * n, j = (i + n) % (n * n), v = weights[y];
                for (let x = 0; x < N; x++) {
                  let l = ids[x], r = (l + 1) % n, u = weights[x];
                  f[y * N + x] += a *
                      ((1 - v) * (field[i + l] * (1 - u) + field[i + r] * u) +
                       v * (field[j + l] * (1 - u) + field[j + r] * u))
                }
              }
            }
            for (let k = 0; k < N * N; k++) tile[k * 4 + channel] = 255 * clamp(.5 + f[k] * .56)
          }
          const n = 23, centers = Float32Array.from({length: n * n * 3}, () => rand());
          for (let y = 0; y < N; y++) {
            if (!(y % 16)) yield;
            for (let x = 0; x < N; x++) {
              let k = 4 * (N * y + x), u = x * n / N, v = y * n / N, d1 = 9, d2 = 9;
              for (let i = (u | 0) - 1; i <= (u | 0) + 1; i++)
                for (let j = (v | 0) - 1; j <= (v | 0) + 1; j++) {
                  let h = 3 * ((i + n) % n + (j + n) % n * n), dx = u - i - .12 - .76 * centers[h],
                      dy = v - j - .12 - .76 * centers[h + 1], d = (dx * dx + dy * dy) * (.75 + .6 * centers[h + 2]);
                  if (d < d1) {
                    d2 = d1;
                    d1 = d
                  } else if (d < d2)
                    d2 = d
                }
              tile[k + 2] = Math.round(255 * Math.exp(-6.8 * (Math.sqrt(d2) - Math.sqrt(d1))));
              tile[k + 3] = rand() * 256
            }
          }
        }
        const vs = `#version 300 es
            in vec2 vertex;
            void main(){gl_Position=vec4(vertex,0.,1.);}`;
        const fs = `#version 300 es
            precision highp float;
            uniform sampler2D page,mat;
            uniform vec2 viewport,screen,center;
            uniform float radius,clockSec,day;
            out vec4 frag;
            vec4 grain(vec2 p){return textureLod(mat,p/512.,0.);}
            float sat(float a){return clamp(a,0.,1.);}
            float band(float a,float b,float x){return 1.-smoothstep(a,b,x);}
            void main(){
             vec2 uv=vec2(gl_FragCoord.x/viewport.x,1.-gl_FragCoord.y/viewport.y);
             vec2 p=uv*screen-center;
             float r=max(1.,length(p)),t=clockSec,R=radius;
             vec2 d=p/r;
             float birth=smoothstep(.112,.21,t);
             float end=band(1.76,2.62,t);
             float gather=sin(3.141593*sat(t/.16))*band(20.,170.,r);
             if(r>R+356. || r<R-1240. || t>2.62){frag=vec4(0.);return;}
             float a=atan(d.y,d.x);
             float run=min(R*.28,159.);
             float bend=run*(.47*sin(3.*a+1.37+t*.96)+.35*sin(5.*a-.38-t*.98)+.21*sin(9.*a+2.2+t*1.18)+.14*sin(14.*a-1.9+t*1.5)+.08*sin(24.*a+.6-t*1.43));
             // The two-dimensional sampling domain expands and drifts with the water.
             vec2 radial=d*(r-R*.28);
             vec2 q=mix(p,radial,.83)+vec2(39.,-30.)*t;
             // A moving angular chart keeps the foam anchored as the circumference grows.
             float theta=atan(d.x,d.y);
             float turn=smoothstep(2.33,3.07,abs(theta));
             vec2 local=vec2(theta*(110.+.34*R),r-R*.83);
             vec2 local2=vec2(a*(110.+.34*R),r-R*.83);
             vec2 drift=vec2(t*26.,t*31.);
             vec4 eddy=mix(grain(local*.49+drift),grain(local2*.49+drift),turn);
             vec4 curl=mix(grain(local*1.24+(eddy.rg-.5)*32.-t*22.),grain(local2*1.24+(eddy.rg-.5)*32.-t*22.),turn);
             vec2 warped=(p-d*R*.31)*.84+(eddy.rg-.5)*48.+(curl.gr-.5)*13.;
             vec4 chop=grain(warped*3.02+t*vec2(-30.,28.));
             vec4 fizz=grain((warped+(chop.gr-.5)*4.)*6.8+vec2(29.,15.)*t);
             float power=smoothstep(0.,170.,R);
             float front=R+bend+power*((eddy.r-.5)*146.+(curl.g-.5)*57.+(chop.r-.5)*23.+(fizz.r-.5)*8.);
             float depth=front-r;
             float breadth=min(479.,R*.735)*(1.+.19*sin(a*4.-t)+.46*(eddy.g-.5));
             float z=depth/max(15.,breadth);
             float air=sat(.50+1.04*(eddy.g-.5)+.82*(curl.r-.5)+.24*sin(a*8.+t*2.));
             float breakW=(.11+.39*air)*min(1.,290./max(breadth,1.));
             float surf=band(-.01,breakW+.05,z)*smoothstep(-.065,.033,z);
             float thick=smoothstep(-.018,.138,z)*band(.16,1.18,z);
             float tail=band(.25,1.31,z);
             float mask=smoothstep(-.037,.023,z)*tail;
             // Bright breaker, translucent azure face, then a thinning sheet.
             vec2 flow=p-d*R*.18;
             vec4 stream=grain((flow+(eddy.gr-.5)*41.)*.86);
             vec4 skin=grain((flow+(stream.rg-.5)*17.+(chop.rg-.5)*3.)*3.6);
             float folds=(stream.r-.5)*.67+(eddy.g-.5)*.51+(skin.g-.5)*.22+(chop.g-.5)*.17;
             float peak=exp(-pow(abs(z-.125)*8.,2.));
             float roll=exp(-pow(abs(z-.133-.045*(curl.g-.5))*14.,2.));
             float h=(roll*.16+peak*.24+thick*(.67+.51*folds)+mask*(.10*(curl.r-.5)+.025*(fizz.g-.5)));
             vec2 slope=vec2(dFdx(h),-dFdy(h))*viewport/screen;
             vec3 norm=normalize(vec3(slope*21.,1.));
             float shine=pow(sat(dot(norm,normalize(vec3(-.34,-.46,.83)))),13.);
             float sun=dot(norm,normalize(vec3(-.4,-.7,.63)));
             float ridge=pow(1.-norm.z,2.);
             vec2 offset=mask*(norm.xy*24.+d*(peak*19.+thick*13.)+(stream.gr-.5)*13.)*power;
             vec2 src=clamp(uv+(offset*birth*end-d*gather*9.)/screen,vec2(.001),vec2(.999));
             // Refract the real icon and island. Elsewhere the live app remains the background.
             vec4 under=texture(page,src);
             vec3 base=under.rgb;
             float value=sat(.54+1.14*folds+.22*(sun-.48)+.22*peak-.2*thick-.14*surf);
             vec3 water=mix(vec3(.082,.37,.579),vec3(.423,.763,.939),smoothstep(.0,.57,value));
             water=mix(water,vec3(.763,.927,.979),smoothstep(.53,1.,value));
             water+=vec3(.22,.21,.20)*shine+ridge*vec3(.095,.1,.11);
             water*=1.-.17*surf-.22*roll*(1.-air);
             water=mix(water,vec3(.64,.882,.975),.31*peak*sat(.5+sun));
             water*=1.-day*.055;
             float transmission=sat(mask*(.54+.29*thick+.12*peak+.15*folds)+.08*surf);
             vec3 seaCol=mix(base,water,transmission)+mask*shine*vec3(.11,.12,.12);
             // Vary both the size and the connectivity of the foam cells.
             vec4 lace=grain((warped+(chop.rg-.5)*3.+(curl.rg-.5)*6.)*1.24+t*17.);
             vec4 smallCell=grain((q+(curl.gr-.5)*8.+(chop.rg-.5)*4.)*4.75-t*12.);
             float bubbles=lace.b*.66+smallCell.b*.36+fizz.b*.13;
             float agitation=(curl.r-.5)*.48+(chop.g-.5)*.60+(fizz.g-.5)*.48+(fizz.a-.5)*.26;
             float sheet=surf*(.49+.66*air)+agitation+.51*bubbles;
             float froth=smoothstep(.49,1.02,sheet)*band(.18,.53,z);
             float backLace=smoothstep(.48,.92,bubbles+.42*agitation+.51*folds+.11*air)*mask*band(.21,.83,z);
             float remnant=band(.42,1.75,z)*smoothstep(.26,.75,z)*smoothstep(.54,.93,agitation+bubbles*.64+air*.29);
             float fleck=smoothstep(.36,.76,agitation+.24*air+.35*bubbles)*band(.02,.30,-z)*band(.05,.33,z);
             float foam=max(max(froth,backLace*.78),max(remnant*.75,fleck));
             float reach=band(.005,.075+.12*air,-z);
             foam*=reach;
             vec3 foamCol=mix(vec3(.66,.80,.87),vec3(1.,1.,.993),sat(.53+.46*(chop.g-.5)+.39*(fizz.a-.5)+.22*sun+.17*surf));
             seaCol=mix(seaCol,foamCol,sat(foam*1.07));
             float fade=power*.7+.3;
             float coverage=smoothstep(0.,.18,max(gather,max(mask,foam)))*end;
             float mixWater=birth*end*fade;
             float opacity=mix(under.a,1.,mixWater*mix(transmission,1.,sat(foam*1.07)));
             vec3 color=mix(base*under.a,seaCol-(1.-under.a)*base*(1.-transmission)*(1.-sat(foam*1.07)),mixWater);
             frag=vec4(color/max(.001,opacity),coverage*opacity);
            }`;
        let gl, prog, L = {}, gpu = false, software = false, tex = [];
        function init() {
          try {
            gl = sea.getContext(
                'webgl2',
                {antialias: false, alpha: true, premultipliedAlpha: false, depth: false, preserveDrawingBuffer: true});
            if (!gl) return false;
            let info = gl.getExtension('WEBGL_debug_renderer_info');
            software = !!info && /swiftshader|llvmpipe|software/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
            function compile(type, src) {
              let s = gl.createShader(type);
              gl.shaderSource(s, src);
              gl.compileShader(s);
              if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
              return s
            }
            prog = gl.createProgram();
            gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
            gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog));
            gl.useProgram(prog);
            let v = gl.createBuffer(), attr = gl.getAttribLocation(prog, 'vertex');
            gl.bindBuffer(gl.ARRAY_BUFFER, v);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(attr);
            gl.vertexAttribPointer(attr, 2, gl.FLOAT, false, 0, 0);
            for (let key of ['page', 'mat', 'viewport', 'screen', 'center', 'radius', 'clockSec', 'day'])
              L[key] = gl.getUniformLocation(prog, key);
            for (let i = 0; i < 2; i++) {
              gl.activeTexture(gl.TEXTURE0 + i);
              tex[i] = gl.createTexture();
              gl.bindTexture(gl.TEXTURE_2D, tex[i]);
              for (let j of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, j, gl.LINEAR);
              for (let j of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
                gl.texParameteri(gl.TEXTURE_2D, j, i ? gl.REPEAT : gl.CLAMP_TO_EDGE)
            }
            gl.uniform1i(L.page, 0);
            gl.uniform1i(L.mat, 1);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, tile);
            return true
          } catch (err) {
            console.warn('Canvas fallback', err);
            return false
          }
        }
        function frameGL(t, R) {
          gl.viewport(0, 0, sea.width, sea.height);
          gl.uniform2f(L.viewport, sea.width, sea.height);
          gl.uniform2f(L.screen, W, H);
          gl.uniform2f(L.center, cx, cy);
          gl.uniform1f(L.radius, R);
          gl.uniform1f(L.clockSec, t);
          gl.uniform1f(L.day, +light);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        function bend(a, t, R) {
          return Math.min(R * .28, 159) *
              (.47 * Math.sin(3 * a + 1.37 + t * .96) + .35 * Math.sin(5 * a - .38 - t * .98) +
               .21 * Math.sin(9 * a + 2.2 + t * 1.18) + .14 * Math.sin(14 * a - 1.9 + t * 1.5) +
               .08 * Math.sin(24 * a + .6 - t * 1.43))
        }
        const rand = rng(43181), drops = [];
        for (let i = 0; i < 135; i++) {
          let a = rand() * TAU, height = rand() ** 2 * 140 + 30, phase = rand();
          for (let j = 0; j < 36; j++)
            drops.push([
              a + (rand() - .5) * .155, height * (.2 + rand() * .83), phase + rand() * .32, rand() ** 5 * 2.9 + .45,
              rand() - .5
            ])
        }
        function droplets(t, R) {
          let alpha = smooth(.12, .31, t) * (1 - smooth(1.65, 2.39, t));
          let c = dust;
          c.setTransform(spray.width / W, 0, 0, spray.height / H, 0, 0);
          c.clearRect(0, 0, W, H);
          if (alpha < .01) return;
          c.fillStyle = '#f3fcff';
          const lite = (software || !gpu || quality < .75);
          for (let idx = 0; idx < drops.length; idx += lite ? 3 : 1) {
            let [a, h, p, size, drift] = drops[idx];
            let age = (p + t * 1.63) % 1, f = Math.sin(PI * age), theta = a + drift * age * .07;
            let rr = R + bend(theta, t, R) + f * h * Math.min(1, R / 255) - 28 - age ** 3 * 110;
            let x = cx + Math.cos(theta) * rr, y = cy + Math.sin(theta) * rr + age * age * 53;
            if (x < 0 || y < 0 || x > W || y > H) continue;
            c.globalAlpha = f * alpha * (.5 + .46 * size / 4.4);
            c.beginPath();
            c.ellipse(x, y, size * (1 + 1.04 * (1 - age)), size, theta + drift, 0, TAU);
            c.fill()
          }
          c.globalAlpha = 1
        }
        const driftSeed = rng(940);
        const pearls = Array.from({length: 1400}, () => [driftSeed(), driftSeed(), driftSeed(), driftSeed()]);
        function trail(t, R) {
          const c = dust;
          c.fillStyle = '#d8f5ff';
          for (let idx = 0; idx < pearls.length; idx += (software || !gpu || quality < .75) ? 3 : 1) {
            let [u, v, phase, b] = pearls[idx];
            let x = W * u - cx, y = H * v - cy, dist = Math.max(1, Math.hypot(x, y)),
                age = t - .115 - dist * 1.535 / (far + 87);
            if (age < .14 || age > 1.06) continue;
            let amp = smooth(.14, .34, age) * (1 - smooth(.36, .72 + phase * .34, age)) * (1 - smooth(2.06, 2.5, t));
            let dx = x / dist, dy = y / dist;
            let a = phase * TAU + age * 5;
            let size = .38 + 2.5 * b ** 3;
            c.globalAlpha = amp * (.2 + .49 * b);
            let xx = x + cx + dx * (age * 62) + Math.cos(a) * 8,
                yy = y + cy + dy * (age * 58) + age * age * 30 + Math.sin(a) * 6;
            c.beginPath();
            c.arc(xx, yy, size, 0, TAU);
            c.fill();
            if (phase > .72) {
              c.globalAlpha *= .7;
              c.beginPath();
              c.arc(xx + 7 * b, yy + 6 * phase, size * .56, 0, TAU);
              c.fill()
            }
          }
          c.globalAlpha = 1
        }
        const cpu = document.createElement('canvas');
        cpu.hidden = true;
        sea.after(cpu);
        const g = cpu.getContext('2d', {alpha: true, willReadFrequently: true});
        let pixels, buffer, geo;
        function prepareCPU() {
          cpu.width = 304;
          cpu.height = Math.round(cpu.width * H / W);
          let w = cpu.width, h = cpu.height;
          g.drawImage(scene, 0, 0, w, h);
          pixels = g.getImageData(0, 0, w, h).data;
          buffer = g.createImageData(w, h);
          geo = new Float32Array(w * h * 4);
          for (let k = 0; k < w * h; k++) {
            let x = (k % w + .5) * W / w - cx, y = ((k / w | 0) + .5) * H / h - cy, r = Math.max(1, Math.hypot(x, y));
            geo.set([r, Math.atan2(y, x), x / r, y / r], k * 4)
          }
        }
        function sample(x, y) { return (((x | 0) & 511) + (((y | 0) & 511) << 9)) * 4 }
        function frameCPU(t, R) {
          let w = cpu.width, h = cpu.height, out = buffer.data;
          out.fill(0);
          let ring = new Float32Array(1024);
          for (let i = 0; i < 1024; i++) ring[i] = bend(i / 1024 * TAU - PI, t, R);
          for (let k = 0; k < out.length; k += 4) {
            let r = geo[k];
            if (r > R + 295 || r < R - 841) continue;
            let a = geo[k + 1], dx = geo[k + 2], dy = geo[k + 3], u = dx * (r - R * .23) + t * 39,
                v = dy * (r - R * .23) - 30 * t;
            let l = sample(.51 * u + 42, .51 * v + 42), n = tile[l] / 255 - .5, m = tile[l + 1] / 255 - .5;
            let j = sample(1.24 * u + n * 37 - t * 22, 1.24 * v + m * 37 - t * 22),
                z = (R + ring[(a / TAU * 1024 + 512) & 1023] +
                     smooth(0, 170, R) * (146 * n + (tile[j + 1] / 255 - .5) * 57) - r) /
                Math.max(15, Math.min(R * .735, 479) * (1 + m * .46 + .19 * Math.sin(4 * a - t)));
            if (z < -.11 || z > 1.42) continue;
            let q = sample(2.1 * (u + 42 * n), 2.1 * (v + 42 * m)), noise = tile[q + 1] / 255 - .5,
                lace = tile[q + 2] / 255, f = tile[j] / 255 - .5;
            let cover = smooth(-.045, .035, z) * (1 - smooth(.17, 1.27, z)),
                gain = smooth(0, .2, t) * (1 - smooth(1.76, 2.62, t));
            let foam =
                smooth(
                    .35, .85,
                    .86 * (1 - smooth(.0, .27, z)) * smooth(-.08, .03, z) + .7 * lace + .66 * noise + .5 * f + .24 * m) *
                smooth(-.11, .0, z) * (1 - smooth(.18, 1.09, z));
            let off = cover * gain * 5,
                x = Math.max(0, Math.min(w - 1, Math.round((k >> 2) % w + off * (dx + noise * 2.8)))),
                y = Math.max(0, Math.min(h - 1, Math.round(((k >> 2) / w | 0) + off * (dy + f * 2.6))));
            out[k + 3] = 255 * gain * smooth(0, .22, Math.max(cover, foam));
            let ix = 4 * (y * w + x), val = (noise + m + f * .6) * 76, b = .78 * cover * gain;
            let alpha = pixels[ix + 3] / 255, opacity = 1 - (1 - alpha) * (1 - b) * (1 - foam * gain);
            out[k + 3] *= opacity;
            for (let c = 0; c < 3; c++) {
              let col = alpha * pixels[ix + c] * (1 - b) + b * ([96, 182, 219][c] + val);
              out[k + c] = (col + (245 + c * 4 - col) * foam * gain) / Math.max(.001, opacity)
            }
          }
          g.putImageData(buffer, 0, 0)
        }
        let playing = false, raf = 0, last = 0, sec = 0, bad = 0, quality = 1;
        const reduced = matchMedia('(prefers-reduced-motion: reduce)');
        function radiusAt(t) {
          let u = Math.max(0, (t - .115) / 1.535);
          return (far + 32) * (u * .90 + .10 * u * u) + Math.max(0, t - 1.65) * 135
        }
        // Island art coordinates stay invariant across aspect ratios. Only the editable band is dynamic.
        const A = 1254, T = 441, B = 836, D = B - T, down = 5, gw = Math.ceil(A / down), gh = D / down;
        function canvas(w, h) {
          let a = document.createElement('canvas');
          a.width = w;
          a.height = h;
          return a
        }
        const sand = canvas(A, D), sandCtx = sand.getContext('2d'), tr = trace.getContext('2d');
        const alphaMap = canvas(gw, gh), moisture = canvas(gw, gh), clipCanvas = canvas(A, D);
        const mc = alphaMap.getContext('2d'), wc = moisture.getContext('2d'), ma = mc.createImageData(gw, gh),
              wa = wc.createImageData(gw, gh);
        const layer = canvas(W, 1), layerCtx = layer.getContext('2d'), cpuLayer = canvas(304, 1);
        // Trace the jungle floor in the 1536 x 1024 original; leave the entire lower edge open.
        const summerLine = [
          [0, 693],    [23, 685],   [39, 675],   [84, 667],   [100, 659],  [145, 644],  [176, 641],   [199, 627],
          [230, 620],  [291, 613],  [331, 605],  [369, 600],  [398, 602],  [421, 587],  [460, 582],   [468, 573],
          [505, 577],  [549, 590],  [576, 584],  [606, 594],  [641, 583],  [660, 568],  [693, 573],   [732, 567],
          [762, 566],  [788, 558],  [812, 564],  [843, 559],  [863, 571],  [901, 584],  [941, 584],   [955, 579],
          [985, 582],  [1020, 578], [1060, 586], [1113, 595], [1140, 605], [1171, 608], [1195, 617],  [1236, 615],
          [1285, 630], [1327, 640], [1377, 662], [1416, 668], [1479, 675], [1536, 690], [1536, 1024], [0, 1024]
        ].map(([x, y]) => [x * A / 1536, y * B / 1024]);
        const outlines = [
          [
            [0, 400],   [41, 389],  [73, 382],  [96, 378],  [129, 361], [162, 354], [198, 349], [232, 344], [248, 336],
            [294, 336], [331, 342], [370, 342], [400, 334], [460, 332], [480, 333], [520, 341], [563, 339], [602, 343],
            [631, 344], [659, 348], [682, 358], [715, 362], [739, 369], [773, 380], [812, 388], [848, 400], [887, 406]
          ],
          null,
          [
            [0, 429],   [39, 425],  [69, 410],  [108, 397], [140, 384], [168, 368], [208, 357], [251, 347], [285, 348],
            [313, 343], [354, 347], [394, 338], [420, 335], [463, 330], [495, 338], [533, 350], [569, 351], [610, 356],
            [642, 359], [678, 367], [728, 378], [766, 392], [804, 409], [846, 424], [887, 430]
          ],
          [
            [0, 418],   [40, 410],  [72, 410],  [104, 402], [153, 374], [187, 363], [218, 361], [264, 352],
            [321, 355], [371, 348], [396, 341], [432, 338], [472, 338], [501, 351], [556, 350], [600, 354],
            [646, 361], [681, 373], [712, 377], [744, 389], [798, 400], [841, 413], [887, 425]
          ]
        ];
        const clip = clipCanvas.getContext('2d', {willReadFrequently: true});
        let valid;
        let season = -1, revealed = false, opening = false;
        function choose(random = Math.random) { return Math.floor(random() * 4) }
        function selectSeason() {
          if (season !== -1) return;
          season = choose();
          const points = season === 1 ?
              summerLine :
              outlines[season].concat([[887, 588], [0, 588]]).map(([x, y]) => [x * A / 887, y * B / 588]);
          const boundary = new Path2D();
          points.forEach(([x, y], i) => boundary[i ? 'lineTo' : 'moveTo'](x, y));
          boundary.closePath();
          beach.style.clipPath =
              'polygon(' + points.map(([x, y]) => x / A * 100 + '% ' + y / B * 100 + '%').join(',') + ')';
          clip.clearRect(0, 0, A, D);
          clip.save();
          clip.translate(0, -T);
          clip.fill(boundary);
          clip.restore();
          valid = clip.getImageData(0, 0, A, D).data;
          buildCoast();
          prepareFeather();
          updateBounds();
          beach.setAttribute('aria-label', season === 3 ? '在雪地写画，轻触标志冲刷' : '在沙地写画，轻触标志冲刷');
          hint.textContent = season === 3 ? '在雪上留下你的痕迹' : '在沙上留下你的痕迹';
        }
        function skyFall(t) {
          const count = season === 3 ? 37 : season === 0 ? 16 : 11;
          for (let k = 0; k < count; k++) {
            const a = hash(k + 67), z = hash(k + 84), speed = season === 3 ? .115 : .15;
            let f = (hash(212 + k) + t * speed * (.67 + .79 * z)) % 1;
            let x = 65 + (A - 130) * a + 36 * Math.sin(5 * f + a * 25) + f * (season === 3 ? 9 : 37);
            let y = 345 * f + 6;
            ec.save();
            ec.globalAlpha = smooth(0, .14, f) * (1 - smooth(.74, 1, f)) * (.5 + .49 * z);
            ec.translate(x, y);
            ec.rotate(k + 2 * Math.sin(f * 6 + a * 3) + 2.7 * f);
            let sc = .52 + .55 * z;
            ec.scale(sc, sc);
            if (season === 3) {
              ec.fillStyle = '#f4fcff';
              ec.shadowColor = '#d9f3ff';
              ec.shadowBlur = 2;
              ec.beginPath();
              ec.arc(0, 0, 1.4 + z * 3.2, 0, TAU);
              ec.fill()
            } else {
              ec.scale(.45 + .55 * Math.abs(Math.cos(t * 2 + z * 22)), 1);
              if (season === 0) {
                ec.fillStyle = z > .5 ? '#ffe6f3' : '#ff9cb9';
                ec.fill(new Path2D('M0 8C-15 -2 -7 -13 0 -7C8 -14 12 0 0 8'));
                ec.fillStyle = '#fff5ef';
                ec.fill(new Path2D('M0 8Q-5 -9 2 -5Q6 0 0 8'))
              } else {
                ec.fillStyle = ['#ffa124', '#ffda68', '#d64516'][k % 3];
                ec.fill(new Path2D(
                    'M0 -14L3 -5 9 -8 7 -2 14 -3 9 3 10 6 1 7 0 15 -1 7 -11 6 -9 3 -14 -4 -6 -2 -8 -8 -3 -5Z'));
                ec.strokeStyle = '#ffd189';
                ec.lineWidth = 1;
                ec.stroke(new Path2D('M0 9L0 -8 M0 4L7 0 M0 4L-7 -1'))
              }
            }
            ec.restore()
          }
        }
        const engraving = sandCtx.createImageData(A, D), strength = new Uint8Array(A * D);
        const scaleY = () => rowHeight / B, shoreY = () => H - rowHeight;
        const bandY = () => Math.round(shoreY() + T * scaleY()),
              bandH = () => Math.round(shoreY() + B * scaleY()) - bandY();
        let active = null, prev = null, marked = false, changed = false, ready = false, hidden = false;
        let firstHit, lastHit, arrivals = new Float32Array(gw * gh);
        let hintTimer = 0, ecoTimer = 0, ecoFrame = 0, ecoTime = 0, ecoLast = 0;
        const ec = eco.getContext('2d');
        trace.width = A;
        trace.height = D;
        eco.width = A;
        eco.height = 360;
        const coast = canvas(1536, 1024);
        function buildCoast() {
          const g = coast.getContext('2d');
          if (season === 1)
            g.drawImage(art, 0, 0, 1536, 1024);
          else
            g.drawImage(atlas, 0, [1, 0, 593, 1185][season], 887, 588, 0, 0, 1536, 1024);
          const band = g.getImageData(0, 0, 1536, 296), v = band.data;
          for (let y = 0; y < 296; y++)
            for (let x = 0; x < 1536; x++) {
              const i = 4 * (y * 1536 + x);
              const blue = season === 3 ? smooth(8, 48, v[i + 2] - v[i]) * (1 - smooth(140, 198, v[i])) :
                                          smooth(-10, 9, v[i + 2] - v[i + 1]) * smooth(4, 43, v[i + 2] - v[i]);
              const fade = smooth(
                  3, 232 + 15 * Math.sin(x * .015) + 10 * Math.sin(.004 * x),
                  y + (11 * Math.sin(x * .011) + 5 * Math.cos(x * .024)) * smooth(5, 70, y));
              // The ocean fades independently, with opaque palms and rocks from the skyline onward.
              const edge = (season !== 1 ? 1 - smooth(140, 320, x) : 0);
              const leaf = season === 3 ? smooth(16, 95 + 55 * edge, y) : smooth(45, 92 + 65 * edge, y);
              const seaMix = 1 - leaf * (1 - blue);
              if (season === 3) {
                const tint = .52 * seaMix;
                v[i] = v[i] * (1 - tint) + tint * 130;
                v[i + 1] = v[i + 1] * (1 - tint) + tint * 202;
                v[i + 2] = v[i + 2] * (1 - tint) + tint * 233
              }
              v[i + 3] = Math.round(255 * (1 - seaMix * (1 - fade)))
            }
          g.putImageData(band, 0, 0)
        }
        function animal(x, y, s, t) {
          ec.save();
          ec.translate(x, y - 83);
          ec.rotate(.15 + .24 * Math.sin(t * 3));
          ec.scale(s, s);
          ec.lineWidth = 1.25;
          ec.lineCap = 'round';
          ec.strokeStyle = '#061c25';
          for (let sign of [-1, 1]) {
            ec.save();
            ec.scale(sign * (.21 + .79 * Math.abs(Math.cos(12 * t))), 1);
            let grad = ec.createLinearGradient(0, 0, 19, -7);
            grad.addColorStop(0, '#123d72');
            grad.addColorStop(.45, '#15baff');
            grad.addColorStop(.78, '#63e8fc');
            grad.addColorStop(1, '#187dc3');
            ec.fillStyle = grad;
            let wing = new Path2D('M0 0 Q3 -12 17 -14 C21 -14 19 -6 15 -2 Q11 1 9 1 C17 4 10 14 5 11 Q1 10 0 0Z');
            ec.fill(wing);
            ec.stroke(wing);
            ec.fillStyle = '#effffb';
            ec.beginPath();
            ec.arc(15, -10, 1.5, 0, TAU);
            ec.fill();
            ec.lineWidth = .65;
            ec.stroke(new Path2D('M1 0L14 -8M1 1L8 6M0 -4Q1 -10 4 -11'));
            ec.restore()
          }
          ec.fillStyle = '#092032';
          ec.beginPath();
          ec.ellipse(0, 1, 1.5, 8, 0, 0, TAU);
          ec.fill();
          ec.restore()
        }
        function nature(t) {
          ec.clearRect(0, 0, A, 360);
          if (!revealed) return;
          if (season !== 1) {
            skyFall(t);
            return
          }
          let a = t * .56, x = 333 + 127 * Math.sin(a) + 18 * Math.sin(3 * a),
              y = 323 + 53 * Math.cos(a * 2) + 10 * Math.sin(5 * a);
          // One butterfly slips behind the near palm, another flies over the right canopy.
          ec.save();
          ec.beginPath();
          ec.rect(0, 0, A, 360);
          ec.moveTo(58, 302);
          ec.lineTo(145, 217);
          ec.lineTo(194, 207);
          ec.lineTo(267, 196);
          ec.lineTo(219, 219);
          ec.lineTo(302, 224);
          ec.lineTo(219, 237);
          ec.lineTo(298, 274);
          ec.lineTo(218, 247);
          ec.lineTo(231, 340);
          ec.lineTo(164, 360);
          ec.closePath();
          ec.clip('evenodd');
          animal(x, y, .97, t);
          ec.restore();
          animal(873 + 136 * Math.cos(a * .81), 271 + 47 * Math.sin(a * 2.5) + 11 * Math.cos(a * 4), .73, t + .9)
        }
        function sleepEco() {
          clearTimeout(ecoTimer);
          cancelAnimationFrame(ecoFrame);
          ecoTimer = ecoFrame = ecoLast = 0
        }
        function startEco() {
          sleepEco();
          if (!revealed || !ready || playing || hidden || document.hidden || reduced.matches) return;
          const step = ms => {
            if (!revealed || playing || hidden || document.hidden || reduced.matches) return;
            if (ecoLast) ecoTime += Math.min(.09, (ms - ecoLast) / 1000);
            ecoLast = ms;
            nature(ecoTime);
            ecoTimer = setTimeout(() => {ecoFrame = requestAnimationFrame(step)}, 31)
          };
          ecoFrame = requestAnimationFrame(step)
        }
        function dismiss() {
          clearTimeout(hintTimer);
          hint.classList.remove('visible')
        }
        function project(e) {
          let rect = beach.getBoundingClientRect();
          return {
            x: (e.clientX - rect.left) * A / rect.width, y: (e.clientY - rect.top) * B / rect.height - T, ms: e.timeStamp,
                pressure: e.pressure || .5
          }
        }
        function inside(x, y) {
          return x >= 0 && x < A && y >= 0 && y < D && valid[((y | 0) * A + (x | 0)) * 4 + 3] === 255
        }
        function hash(i) {
          i = Math.imul(i ^ i >>> 16, 0x7feb352d);
          i = Math.imul(i ^ i >>> 15, 0x846ca68b);
          return ((i ^ i >>> 16) >>> 0) / 4294967296
        }
        // A union of short tapered capsules. The height texture is fixed-size and history-free.
        function carve(p, q, radius) {
          let vx = q.x - p.x, vy = q.y - p.y, dist2 = vx * vx + vy * vy;
          let x0 = Math.max(0, Math.floor(Math.min(p.x, q.x) - 19)),
              x1 = Math.min(A - 1, Math.ceil(Math.max(p.x, q.x) + 19));
          let y0 = Math.max(0, Math.floor(Math.min(p.y, q.y) - 19)),
              y1 = Math.min(D - 1, Math.ceil(Math.max(p.y, q.y) + 19));
          if (x0 > x1 || y0 > y1) return;
          for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
              let k = y * A + x;
              if (valid[4 * k + 3] !== 255) continue;
              let u = dist2 ? clamp(((x - p.x) * vx + (y - p.y) * vy) / dist2) : 0;
              let xx = x - p.x - u * vx, yy = y - p.y - u * vy, d = Math.sqrt(xx * xx + yy * yy),
                  r = (p.r || radius) * (1 - u) + radius * u;
              let n = hash(k), s = (d + (n - .5) * 1.7 + .44 * Math.sin(x * .46 + y * .23)) / r;
              let v = Math.round(255 * clamp(1 - s / 1.49));
              if (v <= strength[k]) continue;
              strength[k] = v;
              marked = true;
              let lit = d > .1 ? (.46 * xx + .89 * yy) / d : 0, lip = Math.exp(-((s - .93) ** 2) / .036),
                  pit = 1 - smooth(.22, .91, s);
              let shade = pit * (.69 - .21 * lit) + .34 * smooth(1, 1.3, s) * Math.max(0, lit);
              let highlight = lip * (.52 - .31 * lit) + .34 * Math.max(0, lit) * Math.exp(-((s - .55) ** 2) / .054);
              let grain = hash(k + 46431);
              let a = Math.max(shade, highlight) * (1 - smooth(1.14, 1.48, s));
              if (s > 1.05 && n < .09) a += .28 * grain;
              let data = engraving.data, i = 4 * k;
              if (season === 3) {
                if (highlight > shade) {
                  data[i] = 250;
                  data[i + 1] = 254;
                  data[i + 2] = 255
                } else {
                  data[i] = 34 + 40 * grain;
                  data[i + 1] = 73 + 42 * grain;
                  data[i + 2] = 116 + 39 * grain
                }
              } else if (highlight > shade) {
                data[i] = 255;
                data[i + 1] = 239 + 14 * n;
                data[i + 2] = 189 + 25 * grain
              } else {
                data[i] = 98 + 53 * grain;
                data[i + 1] = 56 + 53 * grain;
                data[i + 2] = 25 + 40 * grain
              }
              data[i + 3] = 255 * clamp(a * (.79 + .35 * n))
            }
          sandCtx.putImageData(engraving, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
          tr.putImageData(engraving, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1)
        }
        function stroke(q) {
          let p = prev || q, len = Math.hypot(q.x - p.x, q.y - p.y);
          const velocity = len / Math.max(1, q.ms - p.ms);
          let r = clamp(q.pressure) * 5 + 8.6 - 2.2 * smooth(.4, 4, velocity);
          q.r = prev?.r ? prev.r * .63 + r * .37 : r;
          if ((p.x < -20 && q.x < -20) || (p.y < -20 && q.y < -20) || (p.x > A + 20 && q.x > A + 20) ||
              (p.y > D + 20 && q.y > D + 20)) {
            prev = q;
            return
          }
          let steps = Math.max(1, Math.min(96, Math.ceil(len / 35))), last = p;
          for (let i = 1; i <= steps; i++) {
            let k = i / steps,
                b = {x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, r: (p.r || q.r) * (1 - k) + q.r * k};
            carve(last, b, b.r);
            last = b
          }
          prev = q
        }
        function release() {
          let id = active;
          active = prev = null;
          if (id !== null && beach.hasPointerCapture(id)) beach.releasePointerCapture(id)
        }
        beach.onpointerdown = e => {
          if (!revealed || playing || active !== null || !e.isPrimary || e.button !== 0) return;
          let q = project(e);
          if (!inside(q.x, q.y)) return;
          dismiss();
          e.preventDefault();
          try {
            beach.setPointerCapture(e.pointerId)
          } catch {
            return
          }
          active = e.pointerId;
          stroke(q)
        };
        beach.onpointermove = e => {
          if (active !== e.pointerId || playing) return;
          e.preventDefault();
          let batch = e.getCoalescedEvents?.();
          for (let ev of batch?.length ? batch : [e]) stroke(project(ev))
        };
        beach.onpointerup = e => {
          if (e.pointerId === active) {
            let q = project(e);
            if (Math.hypot(q.x - prev.x, q.y - prev.y) > 1) stroke(q);
            release()
          }
        };
        beach.onlostpointercapture = beach.onpointercancel = e => {
          if (e.pointerId === active) release()
        };
        beach.oncontextmenu = e => e.preventDefault();
        // Match textureLod with linear filtering and repeat; compare the exact V2 front against the beach.
        // All beach directions use the near angular chart (abs(theta) < 2.33).
        function grain(x, y, ch = 0) {
          x -= .5;
          y -= .5;
          let i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
          const l = (i & 511) * 4 + ch, r = ((i + 1) & 511) * 4 + ch, a = (j & 511) * 2048, b = ((j + 1) & 511) * 2048;
          return ((tile[a + l] * (1 - u) + tile[a + r] * u) * (1 - v) + (tile[b + l] * (1 - u) + tile[b + r] * u) * v) /
              255 -
              .5
        }
        function atFront(x, y, r, a, theta, t) {
          let R = radiusAt(t), s = R + bend(a, t, R) - r;
          if (Math.abs(s) > 119) return s;
          let dx = x / r, dy = y / r;
          if (!gpu) {
            let u = dx * (r - R * .23) + t * 39, v = dy * (r - R * .23) - t * 30;
            let l = sample(.51 * u + 42, .51 * v + 42), n = tile[l] / 255 - .5, m = tile[l + 1] / 255 - .5;
            let j = sample(1.24 * u + n * 37 - t * 22, 1.24 * v + m * 37 - t * 22);
            return s + 146 * n + (tile[j + 1] / 255 - .5) * 57
          }
          let u = theta * (110 + .34 * R), v = r - R * .83, ox = u * .49 + 26 * t, oy = v * .49 + 31 * t;
          let er = grain(ox, oy), eg = grain(ox, oy, 1), jx = u * 1.24 + er * 32 - t * 22,
              jy = v * 1.24 + eg * 32 - t * 22;
          let cr = grain(jx, jy), cg = grain(jx, jy, 1);
          let wx = (x - dx * R * .31) * .84 + er * 48 + cg * 13, wy = (y - dy * R * .31) * .84 + eg * 48 + cr * 13;
          let bx = wx * 3.02 - 30 * t, by = wy * 3.02 + 28 * t, br = grain(bx, by), bg = grain(bx, by, 1);
          let fizz = grain((wx + bg * 4) * 6.8 + 29 * t, (wy + br * 4) * 6.8 + 15 * t);
          return s + er * 146 + cg * 57 + br * 23 + fizz * 8
        }
        // Taper only the wet tint at the tideline. Drawing coverage keeps the exact hard exclusions.
        const feather = new Float32Array(gw * gh);
        function prepareFeather() {
          for (let j = 0; j < gh; j++)
            for (let i = 0; i < gw; i++) {
              let x = (i + .5) * down, y = (j + .5) * down, d = 52;
              for (let r = 4; r < 52; r += 5) {
                if (!inside(x - r, y) || !inside(x + r, y) || !inside(x, y - r) || !inside(x, y + r) ||
                    !inside(x - r * .71, y - r * .71) || !inside(x - r * .71, y + r * .71) ||
                    !inside(x + r * .71, y - r * .71) || !inside(x + r * .71, y + r * .71)) {
                  d = r;
                  break
                }
              }
              feather[j * gw + i] = smooth(2, 44, d)
            }
        }
        const coverRows = Math.ceil(B / down), frontTime = new Float32Array(gw * coverRows);
        const layoutKey = () => [H, cx, cy, shoreWidth, rowHeight, gpu].join(':');
        let forLayout = '';
        function updateBounds() {
          firstHit = 10;
          lastHit = 0;
          arrivals.fill(-1);
          for (let j = 0; j < gh; j++)
            for (let i = 0; i < gw; i++) {
              const u = (i + .5) * down, v = (j + .5) * down, k = j * gw + i;
              if (!inside(u, v) && !inside(u + 4, v + 4) && !inside(u - 4, v - 4) && !inside(u - 4, v + 4) &&
                  !inside(u + 4, v - 4))
                continue;
              let t = frontTime[(coverRows - gh + j) * gw + i];
              arrivals[k] = t;
              firstHit = Math.min(firstHit, t);
              lastHit = Math.max(lastHit, t)
            }
        }
        function* mapArrival() {
          const key = layoutKey();
          if (forLayout === key) return;
          for (let j = 0; j < coverRows; j++) {
            yield;
            for (let i = 0; i < gw; i++) {
              let u = (i + .5) * down, v = B - (coverRows - j - .5) * down, k = j * gw + i;
              let x = shoreX + u * shoreWidth / A - cx, y = shoreY() + v * scaleY() - cy;
              let r = Math.hypot(x, y), a = Math.atan2(y, x), theta = Math.atan2(x, y);
              let t = .115 + 1.535 * (Math.sqrt(.81 + .4 * Math.max(0, r - 324) / (far + 32)) - .9) / .2;
              while (t < 2.3 && atFront(x, y, r, a, theta, t) < 0) t += 1 / 60;
              let lo = t - 1 / 60, hi = t;
              for (let m = 0; m < 4; m++) {
                let mid = (lo + hi) * .5;
                if (atFront(x, y, r, a, theta, mid) >= 0)
                  hi = mid;
                else
                  lo = mid
              }
              frontTime[k] = hi
            }
          }
          forLayout = key;
          if (season >= 0) updateBounds()
        }
        function erase() {
          marked = false;
          strength.fill(0);
          engraving.data.fill(0);
          sandCtx.clearRect(0, 0, A, D);
          tr.clearRect(0, 0, A, D);
          changed = false
        }
        function restore() {
          tr.clearRect(0, 0, A, D);
          if (marked) tr.drawImage(sand, 0, 0);
          changed = false;
        }
        function wet(t) {
          if (t < firstHit) {
            if (changed) restore();
            return
          }
          if (t > lastHit + .82) {
            if (changed || marked) tr.clearRect(0, 0, A, D);
            changed = true;
            return
          }
          changed = true;
          for (let k = 0; k < arrivals.length; k++) {
            let i = 4 * k, hit = arrivals[k], age = t - hit;
            if (hit < 0) {
              ma.data[i + 3] = wa.data[i + 3] = 0;
              continue
            }
            let a = 1 - smooth(.018, .215 + hash(k) * .063, age);
            ma.data[i + 3] = 255 * a;
            let damp = smooth(0, .105, age) * (1 - smooth(.26, .79, age));
            let grit = smooth(.01, .09, age) * (1 - smooth(.12, .24, age)) * hash(k + 17);
            wa.data[i] = season === 3 ? 75 : 105 + grit * 41;
            wa.data[i + 1] = season === 3 ? 127 : 68 + grit * 40;
            wa.data[i + 2] = season === 3 ? 161 : 38 + grit * 18;
            wa.data[i + 3] = (62 + 8 * hash(k)) * damp * feather[k]
          }
          mc.putImageData(ma, 0, 0);
          wc.putImageData(wa, 0, 0);
          tr.clearRect(0, 0, A, D);
          if (marked) {
            tr.drawImage(sand, 0, 0);
            tr.globalCompositeOperation = 'destination-in';
            tr.drawImage(alphaMap, 0, 0, A, D)
          }
          tr.globalCompositeOperation = 'source-over';
          tr.drawImage(moisture, 0, 0, A, D);
          tr.globalCompositeOperation = 'destination-in';
          tr.drawImage(clipCanvas, 0, 0);
          tr.globalCompositeOperation = 'source-over'
        }
        function patch(src, y, h) {
          if (gpu) {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, tex[0]);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGBA, gl.UNSIGNED_BYTE, src)
          } else {
            let row = Math.round(y * cpu.height / H),
                count = Math.min(cpu.height - row, Math.round((y + h) * cpu.height / H) - row);
            if (cpuLayer.height !== count) cpuLayer.height = count;
            let c = cpuLayer.getContext('2d', {willReadFrequently: true});
            c.clearRect(0, 0, cpu.width, count);
            c.drawImage(src, 0, 0, cpu.width, count);
            pixels.set(c.getImageData(0, 0, cpu.width, count).data, 4 * row * cpu.width)
          }
        }
        function uploadSand() {
          let y = bandY(), h = bandH();
          layerCtx.clearRect(0, 0, W, h);
          layerCtx.drawImage(scene, 0, y, W, h, 0, 0, W, h);
          layerCtx.drawImage(trace, shoreX, 0, shoreWidth, h);
          patch(layer, y, h)
        }
        function freezeEco() {
          sleepEco();
          let y = Math.round(shoreY() + 83 * scaleY()), h = Math.round(360 * scaleY());
          let top = canvas(W, h), c = top.getContext('2d');
          c.drawImage(scene, 0, y, W, h, 0, 0, W, h);
          c.drawImage(eco, shoreX, 0, shoreWidth, h);
          patch(top, y, h)
        }
        // The wave opens a moving window into a single foreground, on first contact only.
        const revealMask = canvas(gw, coverRows), rm = revealMask.getContext('2d'),
              maskPixels = rm.createImageData(gw, coverRows);
        const pc = peek.getContext('2d'), strip = canvas(W, 1), stripCtx = strip.getContext('2d');
        let revealFraction = 0;
        function revealAt(t, quiet = false) {
          const alpha = maskPixels.data;
          let total = 0;
          if (!quiet && t < .12) return;
          if (revealFraction === 1 && !quiet) return;
          for (let i = 0; i < frontTime.length; i++) {
            let a = quiet ? smooth(0, .34, t) : smooth(.028, .265, t - frontTime[i]);
            alpha[i * 4 + 3] = a * 255;
            total += a
          }
          revealFraction = total / frontTime.length;
          if (!total) return;
          rm.putImageData(maskPixels, 0, 0);
          pc.clearRect(0, 0, A, B);
          pc.drawImage(coast, 0, 0, A, B);
          pc.globalCompositeOperation = 'destination-in';
          pc.drawImage(revealMask, 0, coverRows - B / down, A / down, B / down, 0, 0, A, B);
          pc.globalCompositeOperation = 'source-over';
          if (!quiet) {
            stripCtx.clearRect(0, 0, W, rowHeight);
            stripCtx.drawImage(peek, shoreX, 0, shoreWidth, rowHeight);
            patch(strip, H - rowHeight, rowHeight);
          }
        }
        function draw(t) {
          sec = t;
          let R = radiusAt(t);
          if (opening)
            revealAt(t);
          else {
            let before = changed;
            wet(t);
            if ((t >= firstHit && t <= lastHit + .84) || before !== changed) uploadSand()
          }
          if (t <= 0 || t >= 2.62) {
            sea.hidden = spray.hidden = cpu.hidden = true;
            return
          }
          sea.hidden = !gpu;
          cpu.hidden = gpu;
          spray.hidden = false;
          if (gpu)
            frameGL(t, R);
          else
            frameCPU(t, R);
          droplets(t, R);
          trail(t, R)
        }
        function enableIsland() {
          eco.hidden = trace.hidden = beach.hidden = false;
          phone.classList.toggle('winter', season === 3);
          view.classList.add('tide-landed');
          logo.setAttribute('aria-label', '轻触音乐标志，冲刷痕迹');
          nature(ecoTime);
        }
        function stop(reset = true) {
          let commit = playing;
          cancelAnimationFrame(raf);
          raf = 0;
          playing = false;
          last = 0;
          release();
          phone.classList.remove('busy');
          sea.hidden = spray.hidden = cpu.hidden = true;
          if (commit)
            erase();
          else if (changed)
            restore();
          if (opening) {
            if (revealFraction < 1) revealAt(3, true);
            revealed = true;
            opening = false;
            enableIsland();
            if (!hidden && !document.hidden) {
              hint.classList.add('visible');
              hintTimer = setTimeout(dismiss, 2600)
            }
          }
          if (reset) sec = 0;
          startEco()
        }
        function tick(ms) {
          if (!playing) return;
          let dt = last ? Math.max(0, ms - last) : 0;
          last = ms;
          if (reduced.matches) {
            sec = Math.min(.34, sec + dt / 1000);
            if (opening)
              revealAt(sec, true);
            else {
              tr.clearRect(0, 0, A, D);
              tr.globalAlpha = 1 - smooth(0, .34, sec);
              tr.drawImage(sand, 0, 0);
              tr.globalAlpha = 1
            }
            if (sec >= .34) {
              stop();
              return
            }
          } else {
            if (gpu && dt > 34 && sec < 1.4 && ++bad >= 3 && quality > (software ? .92 : .56)) {
              quality *= .76;
              sizeGL();
              bad = 0
            }
            draw(Math.min(2.8, sec + dt / 1000));
            if (sec >= 2.8) {
              stop(false);
              return
            }
          }
          raf = requestAnimationFrame(tick)
        }
        function sizeGL() {
          let width = Math.round(
              Math.min(
                  software ? 384 : W, Math.max(phone.clientWidth * devicePixelRatio, 610), Math.sqrt(1800000 * W / H)) *
              quality);
          if (sea.width === width && sea.height === Math.round(width * H / W)) return;
          sea.width = width;
          sea.height = Math.round(width * H / W)
        }
        function textureScene() {
          if (gpu) {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, tex[0]);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scene)
          } else
            prepareCPU()
        }

        // Keep all motion in the same coordinate system, including after rotation or a safe-area change.
        function measure() {
          const box = phone.getBoundingClientRect(), mark = logo.getBoundingClientRect();
          if (!box.width || !box.height) return false;
          H = Math.max(1, Math.round(W * box.height / box.width));
          cx = Math.round(W * (mark.left + mark.width / 2 - box.left) / box.width);
          cy = Math.round(H * (mark.top + mark.height / 2 - box.top) / box.height);
          far = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy));
          shoreWidth = Math.round(W * island.clientWidth / phone.clientWidth);
          shoreX = W - shoreWidth;
          rowHeight = Math.max(1, Math.round(H * island.clientHeight / phone.clientHeight));
          light = document.documentElement.classList.contains('light-theme');
          return true;
        }

        function prepareScene() {
          scene.width = W;
          scene.height = H;
          const image = logo.querySelector('img');
          const side = logo.clientWidth * W / phone.clientWidth;
          if (image.naturalWidth) {
            ctx.save();
            ctx.beginPath();
            if (ctx.roundRect)
              ctx.roundRect(cx - side / 2, cy - side / 2, side, side, side * .26);
            else
              ctx.rect(cx - side / 2, cy - side / 2, side, side);
            ctx.clip();
            ctx.drawImage(image, cx - side / 2, cy - side / 2, side, side);
            ctx.restore();
          }
          if (revealed) ctx.drawImage(peek, shoreX, H - rowHeight, shoreWidth, rowHeight);
          layer.height = bandH();
          strip.height = rowHeight;
          if (gpu) sizeGL();
          textureScene();
          spray.width = gpu ? Math.max(460, sea.width) : 430;
          spray.height = Math.round(spray.width * H / W);
        }

        // Slice the original material bake and wave-front lookup into short tasks. No audio callbacks.
        function* prepare() {
          if (!reduced.matches) {
            if (!prepared) {
              yield* bake();
              gpu = init();
              prepared = true;
            }
            if (!measure()) return;
            yield* mapArrival();
          }
        }
        function pump() {
          clearTimeout(workTimer);
          if (disposed || hidden || document.hidden || !work) return;
          const until = performance.now() + 6;
          do {
            if (work.next().done) {
              work = null;
              ready = true;
              if (pending) play();
              else startEco();
              return;
            }
          } while (performance.now() < until);
          workTimer = setTimeout(pump, 0);
        }
        function schedule() {
          if (!decoded || disposed || hidden || document.hidden || !phone.clientWidth) return;
          ready = false;
          work = prepare();
          pump();
        }
        function play() {
          if (playing || disposed || hidden || document.hidden) return;
          if (!ready) {
            pending = true;
            return
          }
          if (!measure()) return;
          if (!reduced.matches && forLayout !== layoutKey()) {
            pending = true;
            schedule();
            return;
          }
          pending = false;
          release();
          dismiss();
          sleepEco();
          playing = true;
          sec = 0;
          bad = 0;
          last = 0;
          phone.classList.add('busy');
          if (!revealed) {
            selectSeason();
            opening = true;
            revealFraction = 0
          }
          if (!reduced.matches) {
            prepareScene();
            if (!opening) {
              freezeEco();
              uploadSand()
            }
          }
          raf = requestAnimationFrame(tick);
        }
        function resize() {
          if (disposed || hidden) return;
          if (playing) stop();
          release();
          schedule();
        }
        function suspend() {
          hidden = true;
          pending = false;
          dismiss();
          stop();
          sleepEco();
          clearTimeout(workTimer);
        }
        function dispose() {
          if (disposed) return;
          disposed = true;
          hidden = true;
          events.abort();
          observer.disconnect();
          clearTimeout(workTimer);
          work = null;
          cancelAnimationFrame(raf);
          dismiss();
          sleepEco();
          release();
          if (gl) {
            for (const texture of tex) gl.deleteTexture(texture);
            if (prog) gl.deleteProgram(prog);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
          }
          for (const el
                   of [scene, strip, peek, trace, eco, sea, cpu, spray, coast, sand, layer, cpuLayer, alphaMap, moisture,
                       clipCanvas, revealMask]) {
            el.width = el.height = 0;
          }
          phone.remove();
          view.classList.remove('tide-landed');
          logo.setAttribute('aria-label', '轻触音乐标志');
        }
        peek.width = A;
        peek.height = B;
        eco.style.top = 83 / B * 100 + '%';
        eco.style.height = 360 / B * 100 + '%';
        trace.style.top = T / B * 100 + '%';
        trace.style.height = D / B * 100 + '%';
        // WebViews can suppress the synthetic click immediately after a fast finger stroke.
        let touch = null, lastTap = -Infinity;
        logo.addEventListener('pointerdown', e => {
          if (e.isPrimary && e.pointerType === 'touch') touch = e;
        }, options);
        logo.addEventListener('pointercancel', () => {touch = null}, options);
        logo.addEventListener('pointerup', e => {
          if (touch?.pointerId !== e.pointerId) return;
          const start = touch;
          touch = null;
          if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 10) return;
          lastTap = performance.now();
          play();
        }, options);
        logo.addEventListener('click', e => {
          if (!e.detail || performance.now() - lastTap > 500) play();
        }, options);
        const observer = new ResizeObserver(resize);
        observer.observe(phone);
        observer.observe(island);
        sea.addEventListener('webglcontextlost', e => {
          e.preventDefault();
          gpu = false;
          resize();
        }, options);
        sea.addEventListener('webglcontextrestored', () => {
          gpu = init();
          resize()
        }, options);
        window.addEventListener('blur', release, options);
        document.addEventListener('visibilitychange', () => {
          if (document.hidden)
            suspend();
          else {
            hidden = false;
            schedule();
          }
        }, options);
        window.addEventListener('pagehide', dispose, options);
        reduced.addEventListener('change', resize, options);
        atlas.src = './assets/tide-atlas.webp';
        art.src = './assets/tide-summer.webp';
        Promise.all([art.decode(), atlas.decode()])
            .then(() => {
              if (disposed) return;
              decoded = true;
              schedule();
            })
            .catch(error => {
              if (disposed) return;
              console.warn('Tide Island unavailable', error);
              dispose();
              if (pending) showToast('海岛素材加载失败，请重新进入关于页');
            });
        return dispose;
      }

      window.addEventListener('pageshow', event => {
        if (event.persisted && state.activeView === 'settings-about') syncAboutTide(true);
      });
