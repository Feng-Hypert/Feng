      // ==================== FULL-SCREEN LIQUID GLASS iPOD MUSIC FLOW v2.0 ENGINE ====================
      const cfState = {
        items: [],
        pos: 0,
        targetPos: 0,
        vel: 0,
        rafId: 0,
        lastTs: 0,
        lastIntIdx: -1,
        posByTab: { songs: 0, albums: 0, artists: 0, playlists: 0 },
        lastSig: '',
        eventsBound: false,
        pool: [],
        poolRadius: 6,
        stageDragging: false,
        stageMoved: false,
        stageStartX: 0,
        stageLastX: 0,
        stageSamples: [],
        wheelScrubbing: false,
        wheelMoved: false,
        wheelLastAngle: 0,
        wheelAccumDeg: 0,
        scrubberDragging: false,
        scrubHudTimer: 0,
        searchMatches: [],
        searchIdx: 0,
        searchTimer: 0,
        accentCache: new Map(),
        loadedThumbs: new Set(),
        imgReqSeq: 0,
        libArcDragging: false,
        lastBgCover: '',
        ribbonCruiseRaf: 0,
        ribbonCruiseLastTs: 0,
        ribbonCruiseResumeAt: 0,
        ribbonCruiseSpeed: 0,
        ribbonInspecting: false,
        ribbonInspectClosing: false,
        ribbonInspectAnimSeq: 0,
        ribbonInspectCloseTimer: 0,
        lastWasRibbon: false,
        ribbonInspectIdx: -1,
        ribbonInspectTrackId: '',
        ribbonInspectFlipped: false,
        ribbonInspectMotionUrl: '',
        ribbonInspectMotionFallback: '',
        ribbonInspectReqSeq: 0,
        ribbonInspectScrubbing: false,
        ribbonInspectLrcSeq: 0,
        ribbonInspectLrcTrackId: '',
        ribbonInspectLrcKey: '',
        ribbonInspectLrcLines: [],
        ribbonInspectLastActiveLrc: -1,
        ribbonInspectLrcUserScrollUntil: 0,
        groupFlipOpen: false,
        groupFlipClosing: false,
        groupFlipItem: null,
        groupFlipIdx: -1,
        groupFlipTimer: 0,
        groupFlipSourceEl: null,
        groupFlipBound: false
      };

      function isCoverFlowLandscape() {
        return window.innerWidth > window.innerHeight && window.innerHeight <= 520;
      }

      function isCoverFlowRibbonMode() {
        return isCoverFlowLandscape() && (state.diy.cfLandscapeCoverStyle || 'coverflow') === 'ribbon';
      }

      function cfNormalizeIdx(idx) {
        const total = cfState.items.length;
        if (!total) return 0;
        const r = Math.round(Number(idx) || 0);
        if (isCoverFlowRibbonMode() && total >= 4) {
          return ((r % total) + total) % total;
        }
        return Math.max(0, Math.min(total - 1, r));
      }

      function cfWrapRibbonPos(p) {
        const total = cfState.items.length;
        if (!total) return 0;
        if (isCoverFlowRibbonMode() && total >= 4) {
          return ((p % total) + total) % total;
        }
        return cfClampPos(p);
      }

      function bumpRibbonCruiseCooldown(ms = 3200) {
        cfState.ribbonCruiseResumeAt = performance.now() + ms;
        cfState.ribbonCruiseSpeed = 0;
      }

      function stopRibbonCruiseLoop() {
        if (cfState.ribbonCruiseRaf) {
          cancelAnimationFrame(cfState.ribbonCruiseRaf);
          cfState.ribbonCruiseRaf = 0;
        }
        cfState.ribbonCruiseLastTs = 0;
        cfState.ribbonCruiseSpeed = 0;
      }

      function snapCoverFlowCenterIfIdle(force = false) {
        if (!cfState.items.length) return;
        if (isCoverFlowRibbonMode()) return;
        if (!force && (cfState.stageDragging || cfState.wheelScrubbing || cfState.starDragging || cfState.libArcDragging || cfState.rafId)) return;
        const snapped = cfClampPos(Math.round(cfState.pos));
        if (Math.abs(cfState.pos - snapped) > 0.0005) {
          cfState.pos = snapped;
          cfState.targetPos = snapped;
        }
      }

      function stopCoverFlowAnim() {
        if (cfState.rafId) {
          cancelAnimationFrame(cfState.rafId);
          cfState.rafId = 0;
        }
        cfState.lastTs = 0;
        cfState.vel = 0;
        const cfEl = $('lib-coverflow');
        if (!cfEl || cfEl.classList.contains('hidden') || state.activeView !== 'library' || state.libViewMode !== 'coverflow') {
          stopRibbonCruiseLoop();
          if (typeof closeRibbonInspect === 'function' && cfState.ribbonInspecting) closeRibbonInspect(true);
          if (typeof closeCoverFlowGroupFlip === 'function' && cfState.groupFlipOpen) closeCoverFlowGroupFlip(true);
          if (typeof stopCoverFlowWheelFx === 'function') stopCoverFlowWheelFx();
          if (typeof stopCoverFlowLyricFx === 'function') stopCoverFlowLyricFx();
          if (typeof pauseCoverFlowMotionVideo === 'function') pauseCoverFlowMotionVideo(true);
        } else if (typeof syncCoverFlowMotionCover === 'function') {
          syncCoverFlowMotionCover();
        }
      }

      function cfHaptic(ms = 6) {
        triggerHaptic(ms);
      }

      function cfClampPos(p) {
        if (!cfState.items.length) return 0;
        return Math.max(0, Math.min(cfState.items.length - 1, p));
      }

      function cfRubberClampPos(p) {
        if (!cfState.items.length) return 0;
        const max = cfState.items.length - 1;
        if (p < 0) return p * 0.28;
        if (p > max) return max + (p - max) * 0.28;
        return p;
      }

      function getCoverFlowThumbUrl(url) {
        if (!url || typeof url !== 'string') return DEFAULT_APP_COVER;
        if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('./') || url.startsWith('/')) return url;
        let u = url;
        if (/y\.gtimg\.cn|y\.qq\.com/i.test(u)) {
          u = u.replace(/T002R\d+x\d+M000/i, 'T002R300x300M000');
        } else if (/music\.126\.net/i.test(u)) {
          u = /[?&]param=/i.test(u)
            ? u.replace(/([?&]param=)\d+y\d+/i, '$1320y320')
            : `${u}${u.includes('?') ? '&' : '?'}param=320y320`;
        } else if (/kugou\.com/i.test(u)) {
          u = u.replace(/\{size\}/gi, '400').replace(/\/stdmusic\/\d+\//i, '/stdmusic/400/');
        } else if (/mzstatic\.com/i.test(u)) {
          u = u.replace(/\/\d+x\d+bb\./i, '/360x360bb.');
        }
        return u;
      }

      function showCoverFlowScrubHud(text) {
        const hud = $('cf-scrub-hud');
        if (!hud) return;
        hud.textContent = text;
        hud.classList.add('is-visible');
        clearTimeout(cfState.scrubHudTimer);
        cfState.scrubHudTimer = setTimeout(() => {
          hud.classList.remove('is-visible');
        }, 720);
      }

      function getActiveCoverFlowTab() {
        const t = state.cfTab || state.libTab || 'songs';
        return ['songs', 'albums', 'artists', 'playlists'].includes(t) ? t : 'songs';
      }

      function buildCoverFlowItems(tab) {
        // 1. Active Playlist Filter inside iPod Music Flow (complete parity with Poster Canvas)
        if (state.cfPlaylistId) {
          const pl = findPlaylistById(state.cfPlaylistId);
          if (pl) {
            const trackMap = new Map(state.tracks.map((t) => [t.id, getTrackDisplay(t)]));
            const plTracks = (pl.trackIds || []).map((id) => trackMap.get(id)).filter(Boolean);
            const sharedPlIds = plTracks.map((t) => t.id);
            return plTracks.map((t) => ({
              kind: 'song',
              key: `cfpl:${pl.id}:${t.id}`,
              trackId: t.id,
              playlistId: pl.id,
              playlistName: pl.name || '歌单',
              name: t.title,
              title: t.title,
              sub: t.artist || '未知歌手',
              cover: t.cover || DEFAULT_APP_COVER,
              trackIds: [t.id],
              allQueueIds: sharedPlIds
            }));
          }
          state.cfPlaylistId = null;
        }

        // 2. Playlists Tab directly inside iPod Music Flow
        if (tab === 'playlists') {
          const pls = getActivePlaylists();
          return pls.map((pl) => {
            const loadedCnt = (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id)).length;
            const cnt = isCloudPlaylistObj(pl) && !pl._loaded ? (pl.kgCount || loadedCnt) : loadedCnt;
            return {
              kind: 'playlist',
              key: `pl:${pl.id}`,
              playlistId: pl.id,
              name: pl.name || '歌单',
              title: pl.name || '歌单',
              sub: `歌单 · ${cnt} 首歌曲`,
              badge: '歌单',
              cover: pl.cover || getCanvasPlaylistCover(pl),
              trackIds: (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id))
            };
          });
        }

        // 3. Optional merged multi-source library view (Lab variant)
        if (tab === 'songs' && hasOnlineSources() && typeof OnlineBridge.getAggregateGroups === 'function') {
          const groups = OnlineBridge.getAggregateGroups();
          if (Array.isArray(groups)) {
            const sharedQueueIds = groups.map((g) => g.primary.id);
            return groups.map((grp) => {
              const t = getTrackDisplay(grp.primary);
              return {
                kind: 'song',
                key: `agg:${t.id}`,
                trackId: t.id,
                name: t.title,
                title: t.title,
                sub: t.artist || '未知歌手',
                cover: t.cover || DEFAULT_APP_COVER,
                trackIds: [t.id],
                allQueueIds: sharedQueueIds
              };
            });
          }
        }

        // 4. Songs / Albums / Artists via shared sorted builders (without canvasPlaylistId interference)
        const prevPl = state.canvasPlaylistId;
        state.canvasPlaylistId = null;
        try {
          return buildCanvasBaseCards(tab).map((it) => {
            if (it.kind === 'album') return Object.assign({}, it, { badge: '专辑' });
            if (it.kind === 'artist') return Object.assign({}, it, { badge: '歌手' });
            return it;
          });
        } finally {
          state.canvasPlaylistId = prevPl;
        }
      }

      function ensureCoverFlowPool(targetRadius = 6) {
        const stage = $('cf-stage');
        if (!stage) return;
        const rad = Math.max(6, Math.min(12, Math.round(targetRadius) || 6));
        cfState.poolRadius = rad;
        const needed = rad * 2 + 1;
        if (cfState.pool.length === needed) return;
        stage.innerHTML = '';
        cfState.pool = [];
        for (let i = 0; i < needed; i++) {
          const card = document.createElement('div');
          card.className = 'cf-card';
          card.innerHTML = `
            <div class="cf-ribbon-bloom" aria-hidden="true"></div>
            <div class="cf-sleeve">
              <img src="./icon-512.png" alt="" loading="eager" decoding="async" />
              <div class="cf-sleeve-gloss"></div>
              <div class="cf-ribbon-spec-sheen cf-ribbon-spec-front" aria-hidden="true"></div>
              <div class="cf-sleeve-dim"></div>
              <div class="cf-card-kind-badge"></div>
            </div>
            <div class="cf-ribbon-back" aria-hidden="true">
              <img class="cf-ribbon-back-img" src="./icon-512.png" alt="" loading="eager" decoding="async" />
              <div class="cf-sleeve-gloss"></div>
              <div class="cf-ribbon-spec-sheen cf-ribbon-spec-back" aria-hidden="true"></div>
              <div class="cf-ribbon-back-dim"></div>
            </div>
            <div class="cf-reflection" aria-hidden="true">
              <img class="cf-refl-sharp" src="./icon-512.png" alt="" loading="eager" decoding="async" />
            </div>
          `;
          let lpTimer = 0;
          let lpTriggered = false;
          const clearLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; } };
          card.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) { clearLp(); return; }
            lpTriggered = false;
            if (isCoverFlowRibbonMode()) return;
            const idx = Number(card.dataset.cfIdx);
            if (!Number.isFinite(idx) || idx !== cfNormalizeIdx(cfState.pos)) return;
            clearLp();
            lpTimer = setTimeout(() => {
              if (cfState.stageMoved) return;
              lpTriggered = true;
              cfHaptic(14);
              openCoverFlowFocusedMore();
            }, 480);
          }, { passive: true });
          card.addEventListener('touchmove', clearLp, { passive: true });
          card.addEventListener('touchend', clearLp, { passive: true });
          card.addEventListener('touchcancel', clearLp, { passive: true });
          card.addEventListener('click', (e) => {
            if (cfState.stageMoved || lpTriggered) { lpTriggered = false; return; }
            e.stopPropagation();
            const idx = Number(card.dataset.cfIdx);
            if (!Number.isFinite(idx) || idx < 0 || idx >= cfState.items.length) return;
            if (isCoverFlowRibbonMode()) {
              if (Date.now() - (cfState.ribbonTapHandledAt || 0) < 420) return;
              cfState.ribbonTapHandledAt = Date.now();
              bumpRibbonCruiseCooldown(3600);
              openRibbonInspect(idx, card);
              return;
            }
            const focusedIdx = cfNormalizeIdx(cfState.pos);
            if (idx === focusedIdx) {
              activateCoverFlowFocusedItem();
            } else {
              animateCoverFlowTo(idx);
            }
          });
          stage.appendChild(card);
          cfState.pool.push({
            el: card,
            sleeveEl: card.querySelector('.cf-sleeve'),
            img: card.querySelector('.cf-sleeve img'),
            backImg: card.querySelector('.cf-ribbon-back-img'),
            backDimEl: card.querySelector('.cf-ribbon-back-dim'),
            reflImg: card.querySelector('.cf-reflection img.cf-refl-sharp'),
            dimEl: card.querySelector('.cf-sleeve-dim'),
            specFrontEl: card.querySelector('.cf-ribbon-spec-front'),
            specBackEl: card.querySelector('.cf-ribbon-spec-back'),
            bloomEl: card.querySelector('.cf-ribbon-bloom'),
            badgeEl: card.querySelector('.cf-card-kind-badge'),
            lastCover: '',
            lastItemIdx: -1,
            reqToken: 0,
            lastBadge: ''
          });
        }
      }

      function sampleCoverFlowAccent(coverUrl) {
        const cfEl = $('lib-coverflow');
        if (!cfEl || !coverUrl) return;
        const cached = cfState.accentCache.get(coverUrl);
        if (cached) {
          cfEl.style.setProperty('--cf-accent-1', cached[0]);
          cfEl.style.setProperty('--cf-accent-2', cached[1]);
          return;
        }
        if (cfState._accentTimer) clearTimeout(cfState._accentTimer);
        cfState._accentTimer = setTimeout(() => {
          cfState._accentTimer = 0;
          if (cfState.lastBgCover !== coverUrl) return;
          try {
            const img = new Image();
            if (/^https?:\/\//i.test(coverUrl)) img.crossOrigin = 'anonymous';
            img.onload = () => {
              try {
                const c = document.createElement('canvas');
                c.width = 16;
                c.height = 16;
                const ctx = c.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, 16, 16);
                const data = ctx.getImageData(0, 0, 16, 16).data;
                let r = 0, g = 0, b = 0, cnt = 0;
                for (let i = 0; i < data.length; i += 4) {
                  const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
                  if (lum > 24 && lum < 238) {
                    r += data[i]; g += data[i + 1]; b += data[i + 2]; cnt++;
                  }
                }
                if (cnt > 0) {
                  r = Math.min(255, Math.round((r / cnt) * 1.15));
                  g = Math.min(255, Math.round((g / cnt) * 1.15));
                  b = Math.min(255, Math.round((b / cnt) * 1.18));
                  const a1 = `rgba(${r}, ${g}, ${b}, 0.36)`;
                  const a2 = `rgba(${Math.round(r * 0.65 + 36)}, ${Math.round(g * 0.72 + 42)}, ${Math.min(255, Math.round(b * 0.85 + 52))}, 0.22)`;
                  if (cfState.accentCache.size >= 120) {
                    const oldest = cfState.accentCache.keys().next().value;
                    if (oldest !== undefined) cfState.accentCache.delete(oldest);
                  }
                  cfState.accentCache.set(coverUrl, [a1, a2]);
                  if (cfState.lastBgCover === coverUrl) {
                    cfEl.style.setProperty('--cf-accent-1', a1);
                    cfEl.style.setProperty('--cf-accent-2', a2);
                  }
                }
              } catch {}
            };
            img.onerror = () => {};
            img.src = getCoverFlowThumbUrl(coverUrl);
          } catch {}
        }, 160);
      }

      function isCoverFlowItemPlaying(item) {
        if (!item || !state.currentTrackId) return false;
        if (item.kind === 'song') return item.trackId === state.currentTrackId;
        return Array.isArray(item.trackIds) && item.trackIds.includes(state.currentTrackId);
      }

      let lastCfLiveLyricKey = '';

      // ==================== IPOD COVER FLOW DIY FX ENGINES ====================
      // 1) Portrait Click Wheel HD WebP Plates + Bespoke Dual-Layer Live Canvas Motion Engine
      const cfWheelLiveFx = {
        rafId: 0,
        lastTs: 0,
        lastDrawTs: 0,
        phase: 0,
        spinAccum: 0,
        scrollBoost: 0,
        activeStyle: '',
        poolsReady: false,
        soundwaveMotes: [],
        bhStreams: [],
        bhInfall: [],
        sdOrbiters: []
      };

      function ensureCoverFlowWheelLivePools() {
        if (cfWheelLiveFx.poolsReady) return;
        cfWheelLiveFx.poolsReady = true;
        // 1. Soundwave drifting micro-sparks
        for (let i = 0; i < 20; i++) {
          cfWheelLiveFx.soundwaveMotes.push({
            u: Math.random(),
            lane: (Math.random() - 0.5) * 2,
            speed: (0.045 + Math.random() * 0.065) * (Math.random() < 0.5 ? 1 : -1),
            r: 0.9 + Math.random() * 1.6,
            phase: Math.random() * Math.PI * 2
          });
        }
        // 2. Gargantua Black Hole front accretion plasma filaments + infalling gravitational stardust
        for (let i = 0; i < 16; i++) {
          const lane = (i / 15) * 2 - 1;
          cfWheelLiveFx.bhStreams.push({
            x: (Math.random() * 2 - 1) * 230,
            y: lane * 13.5 + (Math.random() - 0.5) * 3.5,
            speed: 54 + (1 - Math.abs(lane)) * 62 + Math.random() * 26,
            len: 34 + (1 - Math.abs(lane)) * 46 + Math.random() * 28,
            w: 1.0 + (1 - Math.abs(lane)) * 1.9 + Math.random() * 0.8,
            hot: Math.abs(lane) < 0.36 ? 1 : (Math.abs(lane) < 0.72 ? 0.55 : 0.25),
            phase: Math.random() * Math.PI * 2
          });
        }
        for (let i = 0; i < 26; i++) {
          cfWheelLiveFx.bhInfall.push({
            r: 96 + Math.random() * 108,
            theta: Math.random() * Math.PI * 2,
            vr: 8 + Math.random() * 12,
            size: 0.9 + Math.random() * 1.5,
            phase: Math.random() * Math.PI * 2
          });
        }
        // 3. Saturn Stardust 3D tilted multi-lane orbiting gems (true Z-sorted front/back rings)
        const sdColors = ['#7dd3fc', '#bae6fd', '#d8b4fe', '#c084fc', '#f9a8d4', '#ffffff'];
        for (let i = 0; i < 96; i++) {
          const lane = i % 3;
          const baseRx = lane === 0 ? 162 : (lane === 1 ? 182 : 202);
          const baseRy = lane === 0 ? 48 : (lane === 1 ? 57 : 66);
          cfWheelLiveFx.sdOrbiters.push({
            lane,
            theta: (i / 96) * Math.PI * 2 + (Math.random() - 0.5) * 0.28,
            speed: (0.28 + (2 - lane) * 0.08 + Math.random() * 0.09),
            rx: baseRx + (Math.random() - 0.5) * 14,
            ry: baseRy + (Math.random() - 0.5) * 7,
            jitterY: (Math.random() - 0.5) * 5.5,
            size: 0.95 + Math.random() * 1.85,
            color: sdColors[i % sdColors.length],
            isStar: i % 7 === 0,
            phase: Math.random() * Math.PI * 2
          });
        }
      }

      function impulseCoverFlowWheelBoost(degDelta) {
        if (!state.diy.cfWheelScrollBoost) return;
        const wStyle = state.diy.cfWheelStyle || 'classic';
        if (wStyle !== 'soundwave' && wStyle !== 'blackhole' && wStyle !== 'stardust') return;
        const step = Math.max(-18, Math.min(18, Number(degDelta) || 0));
        cfWheelLiveFx.scrollBoost = Math.max(-5.5, Math.min(5.5, cfWheelLiveFx.scrollBoost + step * 0.085));
      }

      function clearCoverFlowWheelCanvases() {
        ['cf-wheel-fx-canvas-bg', 'cf-wheel-fx-canvas-fg'].forEach((id) => {
          const cv = $(id);
          if (!cv) return;
          const ctx = cv.getContext('2d');
          if (ctx) ctx.clearRect(0, 0, cv.width, cv.height);
        });
      }

      function stopCoverFlowWheelFx() {
        if (cfWheelLiveFx.rafId) {
          cancelAnimationFrame(cfWheelLiveFx.rafId);
          cfWheelLiveFx.rafId = 0;
        }
        cfWheelLiveFx.lastTs = 0;
        cfWheelLiveFx.lastDrawTs = 0;
        cfWheelLiveFx.scrollBoost = 0;
        clearCoverFlowWheelCanvases();
        const cfEl = $('lib-coverflow');
        if (cfEl) cfEl.classList.add('cf-wheel-fx-paused');
      }

      function renderCoverFlowWheelLiveFrame(wStyle, dt, flowRate, bass, beat, boost, bgCtx, fgCtx, W, H) {
        bgCtx.clearRect(0, 0, W, H);
        fgCtx.clearRect(0, 0, W, H);
        const cx = W * 0.5;
        const cy = H * 0.5;
        const wheelR = 90;
        const playingAmt = state.isPlaying ? 1 : 0;
        const t = cfWheelLiveFx.phase;
        const spin = cfWheelLiveFx.spinAccum;

        if (wStyle === 'soundwave') {
          // 1. Concentric acoustic breath ripples expanding softly from wheel perimeter
          const ringGrad = bgCtx.createLinearGradient(cx - 190, cy, cx + 190, cy);
          ringGrad.addColorStop(0, 'rgba(244, 114, 182, 0.42)');
          ringGrad.addColorStop(0.5, 'rgba(196, 181, 253, 0.24)');
          ringGrad.addColorStop(1, 'rgba(56, 189, 248, 0.44)');
          for (let i = 0; i < 4; i++) {
            const prog = ((t * 0.22 + i * 0.25) % 1 + 1) % 1;
            const rr = wheelR + 4 + prog * 102;
            const env = Math.sin(prog * Math.PI);
            const alpha = env * (0.14 + playingAmt * 0.14 + beat * 0.22);
            bgCtx.save();
            bgCtx.globalAlpha = alpha;
            bgCtx.strokeStyle = ringGrad;
            bgCtx.lineWidth = 1.15 - prog * 0.45;
            bgCtx.beginPath();
            bgCtx.arc(cx, cy, rr, 0, Math.PI * 2);
            bgCtx.stroke();
            bgCtx.restore();
          }

          // 2. Five flowing pink <-> cyan silk harmonic soundwave ribbons across the stage
          const waveGrad = bgCtx.createLinearGradient(14, cy, W - 14, cy);
          waveGrad.addColorStop(0, 'rgba(244, 114, 182, 0)');
          waveGrad.addColorStop(0.16, 'rgba(244, 114, 182, 0.72)');
          waveGrad.addColorStop(0.42, 'rgba(216, 180, 254, 0.42)');
          waveGrad.addColorStop(0.60, 'rgba(125, 211, 252, 0.46)');
          waveGrad.addColorStop(0.84, 'rgba(56, 189, 248, 0.78)');
          waveGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');

          const ampScale = 0.56 + playingAmt * 0.44 + bass * 0.66;
          const wavePhase = t * 1.85 + spin * 1.65;
          for (let w = 0; w < 5; w++) {
            const lane = w - 2;
            const baseAmp = (14 + (2 - Math.abs(lane)) * 7.5) * ampScale;
            const freq1 = 2.6 + w * 0.55;
            const freq2 = 5.1 - w * 0.42;
            const dir = w % 2 === 0 ? 1 : -1;
            const yOff = lane * 7.5;
            bgCtx.save();
            bgCtx.beginPath();
            const steps = 64;
            for (let s = 0; s <= steps; s++) {
              const u = s / steps;
              const x = 10 + u * (W - 20);
              const env = Math.pow(Math.sin(u * Math.PI), 0.76);
              const y = cy + yOff * env
                + Math.sin(u * Math.PI * freq1 - wavePhase * dir + w * 1.15) * baseAmp * env
                + Math.sin(u * Math.PI * freq2 + wavePhase * 0.72 * dir + w * 0.8) * (baseAmp * 0.34) * env;
              if (s === 0) bgCtx.moveTo(x, y);
              else bgCtx.lineTo(x, y);
            }
            bgCtx.strokeStyle = waveGrad;
            bgCtx.globalAlpha = 0.20 + playingAmt * 0.14 + bass * 0.14;
            bgCtx.lineWidth = 4.6;
            bgCtx.lineCap = 'round';
            bgCtx.stroke();

            bgCtx.globalAlpha = 0.42 + playingAmt * 0.22 + beat * 0.18;
            bgCtx.lineWidth = 1.15;
            bgCtx.stroke();
            bgCtx.restore();
          }

          // 3. Soft dual-tone rim aura + drifting micro-sparks riding the waves
          const rimPulse = 0.18 + playingAmt * 0.12 + bass * 0.24 + 0.06 * Math.sin(t * 2.1);
          const lGlow = bgCtx.createRadialGradient(cx - wheelR * 0.92, cy, 4, cx - wheelR * 0.92, cy, 74);
          lGlow.addColorStop(0, `rgba(244, 114, 182, ${rimPulse.toFixed(3)})`);
          lGlow.addColorStop(1, 'rgba(244, 114, 182, 0)');
          bgCtx.fillStyle = lGlow;
          bgCtx.beginPath();
          bgCtx.arc(cx - wheelR * 0.92, cy, 74, 0, Math.PI * 2);
          bgCtx.fill();

          const rGlow = bgCtx.createRadialGradient(cx + wheelR * 0.92, cy, 4, cx + wheelR * 0.92, cy, 74);
          rGlow.addColorStop(0, `rgba(56, 189, 248, ${rimPulse.toFixed(3)})`);
          rGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
          bgCtx.fillStyle = rGlow;
          bgCtx.beginPath();
          bgCtx.arc(cx + wheelR * 0.92, cy, 74, 0, Math.PI * 2);
          bgCtx.fill();

          for (let i = 0; i < cfWheelLiveFx.soundwaveMotes.length; i++) {
            const m = cfWheelLiveFx.soundwaveMotes[i];
            m.u = (m.u + (m.speed * flowRate + boost * 0.03) * dt + 10) % 1;
            const x = 18 + m.u * (W - 36);
            const env = Math.sin(m.u * Math.PI);
            const y = cy + m.lane * 34 * env + Math.sin(m.u * Math.PI * 3.4 - wavePhase + m.phase) * 18 * env;
            const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 3.4 + m.phase));
            bgCtx.save();
            bgCtx.globalAlpha = env * tw * (0.48 + playingAmt * 0.32);
            bgCtx.fillStyle = m.u < 0.46 ? '#fbcfe8' : (m.u > 0.54 ? '#bae6fd' : '#e9d5ff');
            bgCtx.beginPath();
            bgCtx.arc(x, y, m.r, 0, Math.PI * 2);
            bgCtx.fill();
            bgCtx.restore();
          }
        } else if (wStyle === 'blackhole') {
          const bhCy = cy + 2;
          const tilt = -17.5 * (Math.PI / 180);
          const dirSpeed = flowRate + boost * 0.85;

          // Back layer: relativistic photon ring sweep + gravitational infalling stardust + lensed arch glow
          bgCtx.save();
          bgCtx.translate(cx, bhCy);

          // Subtle pulsing golden photon aura tightly hugging #cf-wheel
          const auraA = 0.16 + playingAmt * 0.12 + bass * 0.24 + 0.05 * Math.sin(t * 1.9);
          const phAura = bgCtx.createRadialGradient(0, 0, wheelR - 4, 0, 0, wheelR + 34);
          phAura.addColorStop(0, 'rgba(255, 250, 235, 0)');
          phAura.addColorStop(0.24, `rgba(255, 240, 205, ${(auraA * 1.25).toFixed(3)})`);
          phAura.addColorStop(0.58, `rgba(251, 146, 60, ${(auraA * 0.72).toFixed(3)})`);
          phAura.addColorStop(1, 'rgba(234, 88, 12, 0)');
          bgCtx.fillStyle = phAura;
          bgCtx.beginPath();
          bgCtx.arc(0, 0, wheelR + 34, 0, Math.PI * 2);
          bgCtx.fill();

          // Two relativistic grazing photon-ring crescents orbiting wheelR + 1.5
          const ringSpin = t * 0.52 + spin * 0.9;
          for (let k = 0; k < 2; k++) {
            const a0 = ringSpin + k * Math.PI;
            const span = 1.25 + beat * 0.35;
            bgCtx.save();
            bgCtx.strokeStyle = k === 0 ? 'rgba(255, 249, 235, 0.72)' : 'rgba(254, 215, 170, 0.48)';
            bgCtx.lineWidth = k === 0 ? 1.9 : 1.3;
            bgCtx.lineCap = 'round';
            bgCtx.shadowColor = '#fb923c';
            bgCtx.shadowBlur = 10;
            bgCtx.beginPath();
            bgCtx.arc(0, 0, wheelR + 1.5, a0, a0 + span);
            bgCtx.stroke();
            bgCtx.restore();
          }

          // Infalling warm amber gravitational dust motes spiraling into the event horizon
          for (let i = 0; i < cfWheelLiveFx.bhInfall.length; i++) {
            const d = cfWheelLiveFx.bhInfall[i];
            const radNorm = Math.max(0.15, (d.r - wheelR) / 110);
            d.r -= d.vr * Math.abs(flowRate) * (0.55 + (1 - radNorm) * 1.1) * dt;
            d.theta += (0.28 + (1 - radNorm) * 0.95) * (dirSpeed >= 0 ? 1 : -1) * Math.max(0.25, Math.abs(dirSpeed)) * dt;
            if (d.r <= wheelR + 2) {
              d.r = wheelR + 82 + Math.random() * 58;
              d.theta = Math.random() * Math.PI * 2;
            }
            const px = Math.cos(d.theta) * d.r;
            const py = Math.sin(d.theta) * d.r * 0.84;
            const edgeFade = Math.min(1, (d.r - wheelR) / 14) * Math.min(1, (wheelR + 138 - d.r) / 36);
            const tw = 0.5 + 0.5 * Math.sin(t * 5.2 + d.phase);
            bgCtx.save();
            bgCtx.globalAlpha = Math.max(0, edgeFade * tw * (0.55 + playingAmt * 0.32));
            bgCtx.fillStyle = d.r < wheelR + 26 ? '#fffbeb' : '#fdba74';
            bgCtx.beginPath();
            bgCtx.arc(px, py, d.size, 0, Math.PI * 2);
            bgCtx.fill();
            bgCtx.restore();
          }
          bgCtx.restore();

          // Front layer: Gargantua tilted incandescent accretion plasma ribbons flowing across lower-center wheel
          fgCtx.save();
          fgCtx.translate(cx, bhCy);
          fgCtx.rotate(tilt);

          // Soft ambient plasma band shimmer across the accretion plane
          const bandGrad = fgCtx.createLinearGradient(-235, 0, 235, 0);
          bandGrad.addColorStop(0, 'rgba(234, 88, 12, 0)');
          bandGrad.addColorStop(0.22, `rgba(251, 146, 60, ${(0.12 + bass * 0.14).toFixed(3)})`);
          bandGrad.addColorStop(0.46, `rgba(255, 245, 224, ${(0.22 + beat * 0.16).toFixed(3)})`);
          bandGrad.addColorStop(0.76, `rgba(249, 115, 22, ${(0.14 + bass * 0.12).toFixed(3)})`);
          bandGrad.addColorStop(1, 'rgba(234, 88, 12, 0)');
          fgCtx.fillStyle = bandGrad;
          fgCtx.beginPath();
          fgCtx.ellipse(0, 3, 232, 13 + bass * 4, 0, 0, Math.PI * 2);
          fgCtx.fill();

          // Streaming incandescent filaments sweeping continuously from left to right
          for (let i = 0; i < cfWheelLiveFx.bhStreams.length; i++) {
            const st = cfWheelLiveFx.bhStreams[i];
            st.x += st.speed * dirSpeed * dt;
            if (st.x > 248) st.x = -248;
            else if (st.x < -248) st.x = 248;
            const edgeFade = Math.max(0, 1 - Math.pow(Math.abs(st.x) / 238, 2.2));
            // Doppler beaming: approaching side (left/center) glows hotter white-gold
            const doppler = st.x < 35 ? 1.18 : 0.88;
            const shimmer = 0.68 + 0.32 * Math.sin(t * 3.8 + st.phase);
            const alpha = edgeFade * shimmer * doppler * (0.28 + playingAmt * 0.30 + bass * 0.22);
            if (alpha < 0.02) continue;
            const yNow = st.y + 3 + Math.sin(t * 2.2 + st.phase) * 1.4;
            const x0 = st.x - st.len * 0.5;
            const x1 = st.x + st.len * 0.5;
            const lg = fgCtx.createLinearGradient(x0, yNow, x1, yNow);
            const coreCol = st.hot > 0.75 ? 'rgba(255, 251, 235, 0.95)' : (st.hot > 0.4 ? 'rgba(254, 215, 170, 0.86)' : 'rgba(251, 146, 60, 0.76)');
            lg.addColorStop(0, 'rgba(251, 146, 60, 0)');
            lg.addColorStop(0.45, coreCol);
            lg.addColorStop(0.75, 'rgba(253, 186, 116, 0.65)');
            lg.addColorStop(1, 'rgba(234, 88, 12, 0)');
            fgCtx.save();
            fgCtx.globalAlpha = Math.min(0.92, alpha);
            fgCtx.strokeStyle = lg;
            fgCtx.lineWidth = st.w;
            fgCtx.lineCap = 'round';
            fgCtx.beginPath();
            fgCtx.moveTo(x0, yNow);
            fgCtx.quadraticCurveTo(st.x, yNow - 1.2, x1, yNow + 0.6);
            fgCtx.stroke();
            fgCtx.restore();
          }
          fgCtx.restore();
        } else if (wStyle === 'stardust') {
          const sdCy = cy - 4;
          const tilt = -16.5 * (Math.PI / 180);
          const orbitSpeed = flowRate + boost * 0.95;

          // 1. Liquid Prism breathing aurora refraction clouds behind #cf-wheel
          const auroraA = 0.13 + playingAmt * 0.08 + bass * 0.14;
          const prismClouds = [
            { a: t * 0.32, dist: 76, r: 108, col: `rgba(56, 189, 248, ${auroraA.toFixed(3)})` },
            { a: t * 0.32 + 2.1, dist: 80, r: 112, col: `rgba(168, 85, 247, ${auroraA.toFixed(3)})` },
            { a: t * 0.32 + 4.2, dist: 74, r: 104, col: `rgba(244, 114, 182, ${(auroraA * 0.88).toFixed(3)})` }
          ];
          for (let c = 0; c < prismClouds.length; c++) {
            const cl = prismClouds[c];
            const px = cx + Math.cos(cl.a) * cl.dist;
            const py = sdCy + Math.sin(cl.a) * cl.dist * 0.72;
            const g = bgCtx.createRadialGradient(px, py, 0, px, py, cl.r);
            g.addColorStop(0, cl.col);
            g.addColorStop(1, 'rgba(0, 0, 0, 0)');
            bgCtx.fillStyle = g;
            bgCtx.beginPath();
            bgCtx.arc(px, py, cl.r, 0, Math.PI * 2);
            bgCtx.fill();
          }

          // 2. Concentric tilted 3D Saturn orbital guide filaments (split cleanly into back-arc on bgCtx & front-arc on fgCtx)
          const lanes = [
            { rx: 162, ry: 48, col: 'rgba(125, 211, 252, 0.24)' },
            { rx: 182, ry: 57, col: 'rgba(196, 181, 253, 0.26)' },
            { rx: 202, ry: 66, col: 'rgba(244, 114, 182, 0.20)' }
          ];
          for (let l = 0; l < lanes.length; l++) {
            const ln = lanes[l];
            bgCtx.save();
            bgCtx.translate(cx, sdCy);
            bgCtx.rotate(tilt);
            bgCtx.strokeStyle = ln.col;
            bgCtx.globalAlpha = 0.42 + playingAmt * 0.22;
            bgCtx.lineWidth = 0.85;
            bgCtx.beginPath();
            bgCtx.ellipse(0, 0, ln.rx, ln.ry, 0, Math.PI, Math.PI * 2);
            bgCtx.stroke();
            bgCtx.restore();

            fgCtx.save();
            fgCtx.translate(cx, sdCy);
            fgCtx.rotate(tilt);
            fgCtx.strokeStyle = ln.col;
            fgCtx.globalAlpha = 0.56 + playingAmt * 0.28 + beat * 0.16;
            fgCtx.lineWidth = 1.05;
            fgCtx.beginPath();
            fgCtx.ellipse(0, 0, ln.rx, ln.ry, 0, 0, Math.PI);
            fgCtx.stroke();
            fgCtx.restore();
          }

          // 3. True Z-sorted 3D orbiting stardust particles (sin(theta) < 0 -> behind wheel, sin(theta) >= 0 -> over front of wheel!)
          const cosT = Math.cos(tilt);
          const sinT = Math.sin(tilt);
          for (let i = 0; i < cfWheelLiveFx.sdOrbiters.length; i++) {
            const o = cfWheelLiveFx.sdOrbiters[i];
            o.theta = (o.theta + o.speed * orbitSpeed * dt) % (Math.PI * 2);
            if (o.theta < 0) o.theta += Math.PI * 2;
            const depth = Math.sin(o.theta); // -1 back .. +1 front
            const lx = Math.cos(o.theta) * o.rx;
            const ly = depth * o.ry + o.jitterY;
            const px = cx + lx * cosT - ly * sinT;
            const py = sdCy + lx * sinT + ly * cosT;

            // Previous orbital point for delicate velocity arc tail
            const trailStep = 0.055 * (orbitSpeed >= 0 ? 1 : -1) * (0.7 + Math.min(2.2, Math.abs(orbitSpeed) * 0.45));
            const prevTheta = o.theta - trailStep;
            const plx = Math.cos(prevTheta) * o.rx;
            const ply = Math.sin(prevTheta) * o.ry + o.jitterY;
            const ppx = cx + plx * cosT - ply * sinT;
            const ppy = sdCy + plx * sinT + ply * cosT;

            const isFront = depth >= 0;
            const targetCtx = isFront ? fgCtx : bgCtx;
            const persp = 0.72 + (depth + 1) * 0.30;
            const tw = 0.46 + 0.54 * Math.abs(Math.sin(t * 3.8 + o.phase));
            const alpha = (isFront ? 0.76 : 0.42) * tw * (0.68 + playingAmt * 0.32 + beat * 0.14);
            const r = o.size * persp;

            targetCtx.save();
            targetCtx.globalAlpha = Math.min(0.96, alpha);
            // Tiny orbital comet arc
            targetCtx.strokeStyle = o.color;
            targetCtx.lineWidth = Math.max(0.65, r * 0.65);
            targetCtx.lineCap = 'round';
            targetCtx.beginPath();
            targetCtx.moveTo(ppx, ppy);
            targetCtx.lineTo(px, py);
            targetCtx.stroke();

            // Glowing stardust head
            targetCtx.fillStyle = o.color;
            targetCtx.beginPath();
            targetCtx.arc(px, py, r, 0, Math.PI * 2);
            targetCtx.fill();

            // Delicate 4-point cross sparkle on hero front-arc gems
            if (isFront && o.isStar && tw > 0.65) {
              const arm = r * 2.9;
              targetCtx.strokeStyle = 'rgba(255, 255, 255, 0.86)';
              targetCtx.lineWidth = 0.65;
              targetCtx.beginPath();
              targetCtx.moveTo(px - arm, py);
              targetCtx.lineTo(px + arm, py);
              targetCtx.moveTo(px, py - arm);
              targetCtx.lineTo(px, py + arm);
              targetCtx.stroke();
            }
            targetCtx.restore();
          }
        }
      }

      function startCoverFlowWheelLiveLoop(wStyle) {
        ensureCoverFlowWheelLivePools();
        cfWheelLiveFx.activeStyle = wStyle;
        if (cfWheelLiveFx.rafId) return;
        const bgCv = $('cf-wheel-fx-canvas-bg');
        const fgCv = $('cf-wheel-fx-canvas-fg');
        const cfEl = $('lib-coverflow');
        if (!bgCv || !fgCv || !cfEl) return;

        const W = 500;
        const H = 384;
        const dpr = Math.min(1.5, window.devicePixelRatio || 1);
        const needW = Math.round(W * dpr);
        const needH = Math.round(H * dpr);
        if (bgCv.width !== needW || bgCv.height !== needH) { bgCv.width = needW; bgCv.height = needH; }
        if (fgCv.width !== needW || fgCv.height !== needH) { fgCv.width = needW; fgCv.height = needH; }

        const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced) {
          const bCtx = bgCv.getContext('2d');
          const fCtx = fgCv.getContext('2d');
          if (bCtx && fCtx) {
            bCtx.save(); bCtx.scale(dpr, dpr);
            fCtx.save(); fCtx.scale(dpr, dpr);
            renderCoverFlowWheelLiveFrame(wStyle, 0.016, 0.25, 0, 0, 0, bCtx, fCtx, W, H);
            bCtx.restore(); fCtx.restore();
          }
          return;
        }

        const tick = (ts) => {
          const curStyle = state.diy.cfWheelStyle || 'classic';
          const isLand = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
          const root = $('lib-coverflow');
          if (
            isLand ||
            (curStyle !== 'soundwave' && curStyle !== 'blackhole' && curStyle !== 'stardust') ||
            !root ||
            root.classList.contains('hidden') ||
            state.activeView !== 'library' ||
            state.libViewMode !== 'coverflow' ||
            document.hidden ||
            isNowPlayingOpen()
          ) {
            stopCoverFlowWheelFx();
            return;
          }

          // Calm low-power ~24fps micro-breathing when paused; crisp ~45-60fps when playing or scroll-boosting
          const boostActive = Math.abs(cfWheelLiveFx.scrollBoost) > 0.04;
          const minInterval = (state.isPlaying || boostActive) ? 18 : 40;
          if (cfWheelLiveFx.lastDrawTs && ts - cfWheelLiveFx.lastDrawTs < minInterval) {
            cfWheelLiveFx.rafId = requestAnimationFrame(tick);
            return;
          }
          const dt = cfWheelLiveFx.lastTs ? Math.min(0.05, Math.max(0.008, (ts - cfWheelLiveFx.lastTs) / 1000)) : 0.016;
          cfWheelLiveFx.lastTs = ts;
          cfWheelLiveFx.lastDrawTs = ts;

          const bass = (state.isPlaying && typeof cfEnergyState !== 'undefined') ? (cfEnergyState.smoothBass || 0) : 0;
          const beat = (state.isPlaying && typeof cfEnergyState !== 'undefined') ? (cfEnergyState.smoothBeat || 0) : 0;
          const flowRate = state.isPlaying ? (1.0 + bass * 0.45) : 0.28;
          cfWheelLiveFx.scrollBoost *= Math.pow(0.06, dt);
          if (Math.abs(cfWheelLiveFx.scrollBoost) < 0.005) cfWheelLiveFx.scrollBoost = 0;
          cfWheelLiveFx.phase += dt * flowRate;
          cfWheelLiveFx.spinAccum += dt * cfWheelLiveFx.scrollBoost;

          const bCtx = bgCv.getContext('2d');
          const fCtx = fgCv.getContext('2d');
          if (bCtx && fCtx) {
            bCtx.save(); bCtx.scale(dpr, dpr);
            fCtx.save(); fCtx.scale(dpr, dpr);
            renderCoverFlowWheelLiveFrame(curStyle, dt, flowRate, bass, beat, cfWheelLiveFx.scrollBoost, bCtx, fCtx, W, H);
            bCtx.restore(); fCtx.restore();
          }
          cfWheelLiveFx.rafId = requestAnimationFrame(tick);
        };
        cfWheelLiveFx.rafId = requestAnimationFrame(tick);
      }

      let _cfCustomWheelDataUrl = '';
      let _cfCustomWheelLoaded = false;
      let _cfCustomWheelLoading = null;

      async function loadCustomWheelPlateOnce() {
        if (_cfCustomWheelLoaded) return _cfCustomWheelDataUrl;
        if (_cfCustomWheelLoading) return _cfCustomWheelLoading;
        _cfCustomWheelLoading = (async () => {
          try {
            const rec = await dbGet('kv', 'cf_custom_wheel_plate');
            if (rec && rec.value && typeof rec.value.dataUrl === 'string' && rec.value.dataUrl.startsWith('data:image/')) {
              _cfCustomWheelDataUrl = rec.value.dataUrl;
            }
          } catch {}
          _cfCustomWheelLoaded = true;
          _cfCustomWheelLoading = null;
          return _cfCustomWheelDataUrl;
        })();
        return _cfCustomWheelLoading;
      }

      function compressCustomWheelImageFile(file) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error('读取图片失败'));
          reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('无法解析该图片格式'));
            img.onload = () => {
              const maxDim = 800;
              let w = img.naturalWidth || img.width || 512;
              let h = img.naturalHeight || img.height || 512;
              if (w > maxDim || h > maxDim) {
                const ratio = Math.min(maxDim / w, maxDim / h);
                w = Math.max(64, Math.round(w * ratio));
                h = Math.max(64, Math.round(h * ratio));
              }
              const cv = document.createElement('canvas');
              cv.width = w;
              cv.height = h;
              const ctx = cv.getContext('2d');
              if (!ctx) return reject(new Error('Canvas 不可用'));
              ctx.clearRect(0, 0, w, h);
              ctx.drawImage(img, 0, 0, w, h);
              let out = '';
              try { out = cv.toDataURL('image/webp', 0.88); } catch {}
              if (!out || !out.startsWith('data:image/webp')) {
                out = cv.toDataURL('image/png');
              }
              resolve({ dataUrl: out, width: w, height: h });
            };
            img.src = String(reader.result || '');
          };
          reader.readAsDataURL(file);
        });
      }

      function syncCoverFlowDiyClasses() {
        const cfEl = $('lib-coverflow');
        if (!cfEl) return;
        const wStyle = state.diy.cfWheelStyle || 'classic';
        const lStyle = state.diy.cfLandscapeCoverStyle || 'coverflow';
        const hasCustomPlate = Boolean(wStyle === 'custom' && _cfCustomWheelDataUrl);
        cfEl.classList.toggle('cf-wheel-fx-active', wStyle !== 'classic' && (wStyle !== 'custom' || hasCustomPlate));
        cfEl.classList.toggle('cf-wheel-theme-soundwave', wStyle === 'soundwave');
        cfEl.classList.toggle('cf-wheel-theme-blackhole', wStyle === 'blackhole');
        cfEl.classList.toggle('cf-wheel-theme-stardust', wStyle === 'stardust');
        cfEl.classList.toggle('cf-wheel-theme-custom', hasCustomPlate);
        cfEl.classList.toggle('cf-wheel-custom-tint', hasCustomPlate && state.diy.cfWheelCustomTint !== false);
        cfEl.classList.toggle('cf-land-ribbon', lStyle === 'ribbon');
      }

      const CF_WHEEL_FX_ASSETS = {
        soundwave: 'data:image/webp;base64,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',
        blackhole: 'data:image/webp;base64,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',
        stardust: 'data:image/webp;base64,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'
      };

      function syncCoverFlowWheelFx() {
        const wStyle = state.diy.cfWheelStyle || 'classic';
        if (wStyle === 'custom' && !_cfCustomWheelLoaded) {
          loadCustomWheelPlateOnce().then(() => {
            syncCoverFlowWheelFx();
            if (typeof syncCoverFlowDiySheetUI === 'function') syncCoverFlowDiySheetUI();
          });
        }
        syncCoverFlowDiyClasses();
        const cfEl = $('lib-coverflow');
        const bgPlate = $('cf-wheel-fx-plate-bg');
        const fgPlate = $('cf-wheel-fx-plate-fg');
        const isLandscape = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
        const rawAsset = wStyle === 'custom' ? _cfCustomWheelDataUrl : (CF_WHEEL_FX_ASSETS[wStyle] || '');
        const assetSrc = (!isLandscape && rawAsset) ? rawAsset : '';
        const nextBgKey = assetSrc ? (wStyle === 'custom' ? `custom:${assetSrc.length}:${assetSrc.slice(-16)}` : wStyle) : '';
        if (bgPlate && bgPlate.dataset.fxKey !== nextBgKey) {
          bgPlate.dataset.fxKey = nextBgKey;
          if (assetSrc) bgPlate.setAttribute('src', assetSrc);
          else bgPlate.removeAttribute('src');
        }
        const nextFgKey = (assetSrc && (wStyle === 'blackhole' || wStyle === 'stardust')) ? wStyle : '';
        if (fgPlate && fgPlate.dataset.fxKey !== nextFgKey) {
          fgPlate.dataset.fxKey = nextFgKey;
          if (nextFgKey) fgPlate.setAttribute('src', assetSrc);
          else fgPlate.removeAttribute('src');
        }
        const shouldAnimate = Boolean(
          cfEl &&
          assetSrc &&
          !cfEl.classList.contains('hidden') &&
          state.activeView === 'library' &&
          state.libViewMode === 'coverflow' &&
          !document.hidden &&
          !isNowPlayingOpen()
        );
        if (cfEl) cfEl.classList.toggle('cf-wheel-fx-paused', !shouldAnimate);
        const hasLiveTheme = wStyle === 'soundwave' || wStyle === 'blackhole' || wStyle === 'stardust';
        if (shouldAnimate && hasLiveTheme) {
          startCoverFlowWheelLiveLoop(wStyle);
        } else {
          if (cfWheelLiveFx.rafId) {
            cancelAnimationFrame(cfWheelLiveFx.rafId);
            cfWheelLiveFx.rafId = 0;
          }
          cfWheelLiveFx.lastTs = 0;
          cfWheelLiveFx.lastDrawTs = 0;
          cfWheelLiveFx.scrollBoost = 0;
          clearCoverFlowWheelCanvases();
        }
        if (typeof syncCoverFlowEnergyLoop === 'function') syncCoverFlowEnergyLoop();
      }

      // 2) Top Live Lyric Exit Particle Engine: Falling Star (坠星) / Sakura (散华) / Frost (冰霜)
      const cfLyricFx = {
        rafId: 0,
        lastTs: 0,
        particles: [],
        floorY: 0,
        floorSig: '',
        floorDirty: true,
        resizeBound: false
      };

      function invalidateCoverFlowLyricFloorY() {
        cfLyricFx.floorDirty = true;
        cfLyricFx.floorSig = '';
      }

      function getCoverFlowLyricFloorY(cfEl, cssH) {
        const cfRectNow = cfEl.getBoundingClientRect();
        const isRibbon = cfEl.classList.contains('cf-land-ribbon');
        const stageEl = $('cf-stage-wrap');
        const stageRect = stageEl ? stageEl.getBoundingClientRect() : null;
        const metaBarEl = $('cf-meta-bar');
        const metaRect = metaBarEl ? metaBarEl.getBoundingClientRect() : null;
        const focusedCardEl = cfEl.querySelector('.cf-card.is-focused .cf-sleeve');
        const cardRect = focusedCardEl ? focusedCardEl.getBoundingClientRect() : null;
        const sig = `${Math.round(cfRectNow.height)}|${stageRect ? Math.round(stageRect.top - cfRectNow.top) : 0}|${stageRect ? Math.round(stageRect.height) : 0}|${cardRect && cardRect.height > 40 ? Math.round(cardRect.bottom - cfRectNow.top) : 0}|${metaRect ? Math.round(metaRect.top - cfRectNow.top) : 0}|${isRibbon ? 1 : 0}`;
        if (!cfLyricFx.floorDirty && cfLyricFx.floorY > 0 && cfLyricFx.floorSig === sig) {
          return cfLyricFx.floorY;
        }
        let floorY = cssH * 0.50;
        if (!isRibbon) {
          // Calibrate directly to the centered album cover's bottom mirror-horizon seam (where cover meets feathered reflection)
          if (cardRect && cardRect.height > 40) {
            floorY = Math.max(120, Math.min(cssH - 48, cardRect.bottom - cfRectNow.top));
          } else if (stageRect && stageRect.height > 60) {
            const cardPx = parseFloat(getComputedStyle(cfEl).getPropertyValue('--cf-card-size')) || Math.min(248, Math.max(184, cfRectNow.width * 0.52));
            floorY = Math.max(120, Math.min(cssH - 48, (stageRect.top - cfRectNow.top) + stageRect.height * 0.42 + cardPx * 0.5));
          } else if (metaRect && metaRect.height > 8) {
            floorY = Math.max(120, Math.min(cssH - 40, metaRect.top - cfRectNow.top - 8));
          }
        } else if (metaRect && metaRect.height > 8) {
          floorY = Math.max(120, Math.min(cssH - 40, metaRect.top - cfRectNow.top - 4));
        }
        cfLyricFx.floorY = floorY;
        cfLyricFx.floorSig = sig;
        cfLyricFx.floorDirty = false;
        return floorY;
      }

      function clearCoverFlowExitedWordClasses() {
        const lineEl = $('cf-live-lyric-line');
        if (!lineEl) return;
        lineEl.querySelectorAll('.stage-word.cf-word-exited').forEach((el) => el.classList.remove('cf-word-exited'));
      }

      function stopCoverFlowLyricFx() {
        if (cfLyricFx.rafId) {
          cancelAnimationFrame(cfLyricFx.rafId);
          cfLyricFx.rafId = 0;
        }
        cfLyricFx.lastTs = 0;
        cfLyricFx.particles = [];
        const c = $('cf-lyric-fx-canvas');
        if (c) {
          const ctx = c.getContext('2d');
          if (ctx) ctx.clearRect(0, 0, c.width, c.height);
        }
      }

      function drawFourPointStar(ctx, x, y, r, color, glowColor) {
        ctx.save();
        ctx.translate(x, y);
        ctx.fillStyle = color;
        if (glowColor) {
          ctx.shadowColor = glowColor;
          ctx.shadowBlur = r * 1.4;
        }
        const inner = r * 0.24;
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.quadraticCurveTo(inner, -inner, r, 0);
        ctx.quadraticCurveTo(inner, inner, 0, r);
        ctx.quadraticCurveTo(-inner, inner, -r, 0);
        ctx.quadraticCurveTo(-inner, -inner, 0, -r);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      function drawSakuraPetal(ctx, x, y, size, rot, tilt, depthTone = 1) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        const squeeze = 0.36 + 0.64 * Math.abs(Math.cos(tilt));
        ctx.scale(1, squeeze);
        const grad = ctx.createRadialGradient(0, -size * 0.24, 0.4, 0, size * 0.1, size * 1.05);
        if (depthTone >= 0.92) {
          grad.addColorStop(0, '#fff5f7');
          grad.addColorStop(0.52, '#fbcfe8');
          grad.addColorStop(1, '#f472b6');
        } else {
          grad.addColorStop(0, '#ffe4e6');
          grad.addColorStop(0.58, '#f9a8d4');
          grad.addColorStop(1, '#ec4899');
        }
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, size * 0.62);
        ctx.bezierCurveTo(-size * 0.88, size * 0.14, -size * 0.78, -size * 0.86, -size * 0.16, -size * 0.94);
        ctx.lineTo(0, -size * 0.62);
        ctx.lineTo(size * 0.16, -size * 0.94);
        ctx.bezierCurveTo(size * 0.78, -size * 0.86, size * 0.88, size * 0.14, 0, size * 0.62);
        ctx.closePath();
        ctx.fill();
        // Delicate specular petal sheen when tilted toward light
        const sheen = Math.abs(Math.sin(tilt));
        if (sheen > 0.55) {
          ctx.strokeStyle = `rgba(255, 245, 248, ${((sheen - 0.55) * 1.45).toFixed(2)})`;
          ctx.lineWidth = 0.65;
          ctx.stroke();
        }
        ctx.restore();
      }

      function drawSakuraBloom(ctx, x, y, size, rot) {
        ctx.save();
        ctx.translate(x, y);
        // Soft cherry-blossom ambient glow
        const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 1.65);
        halo.addColorStop(0, 'rgba(255, 241, 242, 0.46)');
        halo.addColorStop(0.52, 'rgba(244, 114, 182, 0.18)');
        halo.addColorStop(1, 'rgba(244, 114, 182, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(0, 0, size * 1.65, 0, Math.PI * 2);
        ctx.fill();

        ctx.rotate(rot);
        // Outer lush rose petal layer (5 petals)
        for (let i = 0; i < 5; i++) {
          ctx.save();
          ctx.rotate((i * Math.PI * 2) / 5);
          drawSakuraPetal(ctx, 0, -size * 0.54, size * 0.62, 0, 0.18, 0.85);
          ctx.restore();
        }
        // Inner offset pearl-white layered petals (double-blossom sakura)
        ctx.save();
        ctx.globalAlpha *= 0.88;
        ctx.rotate(Math.PI / 5);
        for (let i = 0; i < 5; i++) {
          ctx.save();
          ctx.rotate((i * Math.PI * 2) / 5);
          drawSakuraPetal(ctx, 0, -size * 0.36, size * 0.40, 0, 0.12, 1.0);
          ctx.restore();
        }
        ctx.restore();

        // Golden luminous stamen cluster
        ctx.fillStyle = '#fef08a';
        ctx.shadowColor = '#f472b6';
        ctx.shadowBlur = 6;
        ctx.beginPath();
        ctx.arc(0, 0, size * 0.13, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#fffbeb';
        for (let s = 0; s < 5; s++) {
          const sa = (s * Math.PI * 2) / 5 + 0.3;
          ctx.beginPath();
          ctx.arc(Math.cos(sa) * size * 0.22, Math.sin(sa) * size * 0.22, Math.max(0.8, size * 0.055), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      function drawSnowflakeCrystal(ctx, x, y, r, rot) {
        ctx.save();
        ctx.translate(x, y);
        // Soft freezing mist aura behind crystal
        const mist = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.75);
        mist.addColorStop(0, 'rgba(224, 242, 254, 0.42)');
        mist.addColorStop(0.5, 'rgba(125, 211, 252, 0.16)');
        mist.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = mist;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.75, 0, Math.PI * 2);
        ctx.fill();

        ctx.rotate(rot);
        ctx.strokeStyle = '#e0f2fe';
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 9;
        ctx.lineCap = 'round';
        // Central faceted hexagonal ice core
        ctx.fillStyle = 'rgba(224, 242, 254, 0.34)';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        for (let h = 0; h < 6; h++) {
          const a6 = (h * Math.PI) / 3;
          const hx = Math.cos(a6) * r * 0.28;
          const hy = Math.sin(a6) * r * 0.28;
          if (h === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        for (let i = 0; i < 6; i++) {
          ctx.save();
          ctx.rotate((i * Math.PI) / 3);
          ctx.lineWidth = 1.45;
          ctx.beginPath();
          ctx.moveTo(0, -r * 0.24);
          ctx.lineTo(0, -r);
          ctx.stroke();
          // Double chevron crystalline branches + diamond tip
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(0, -r * 0.46);
          ctx.lineTo(-r * 0.27, -r * 0.68);
          ctx.moveTo(0, -r * 0.46);
          ctx.lineTo(r * 0.27, -r * 0.68);
          ctx.moveTo(0, -r * 0.72);
          ctx.lineTo(-r * 0.18, -r * 0.89);
          ctx.moveTo(0, -r * 0.72);
          ctx.lineTo(r * 0.18, -r * 0.89);
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.moveTo(0, -r * 1.08);
          ctx.lineTo(r * 0.08, -r * 0.96);
          ctx.lineTo(0, -r * 0.86);
          ctx.lineTo(-r * 0.08, -r * 0.96);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.13, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      function drawGlassButterfly(ctx, x, y, size, heading, flapAngle, palette) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(heading + Math.PI * 0.5);
        const wingX = Math.max(0.16, Math.abs(Math.cos(flapAngle)));
        const tipLift = Math.sin(flapAngle) * size * 0.10;

        // Soft ethereal glass aura around butterfly
        const aura = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 1.45);
        aura.addColorStop(0, palette.aura);
        aura.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(0, 0, size * 1.45, 0, Math.PI * 2);
        ctx.fill();

        // Draw symmetric left & right translucent stained-glass wings with 3D foreshortening
        for (const side of [-1, 1]) {
          ctx.save();
          ctx.scale(side * wingX, 1);

          // Upper swept forewing
          const fg = ctx.createRadialGradient(size * 0.28, -size * 0.25, size * 0.06, size * 0.42, -size * 0.22, size * 1.15);
          fg.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
          fg.addColorStop(0.38, palette.inner);
          fg.addColorStop(0.78, palette.outer);
          fg.addColorStop(1, palette.edge);
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.moveTo(0, -size * 0.06);
          ctx.bezierCurveTo(size * 0.34, -size * 0.92 + tipLift, size * 1.14, -size * 0.88 + tipLift, size * 1.06, -size * 0.18 + tipLift * 0.5);
          ctx.bezierCurveTo(size * 0.94, size * 0.16, size * 0.42, size * 0.16, 0, size * 0.10);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = 'rgba(240, 249, 255, 0.78)';
          ctx.lineWidth = 0.75;
          ctx.stroke();

          // Lower scalloped hindwing
          const hg = ctx.createRadialGradient(size * 0.22, size * 0.28, size * 0.04, size * 0.32, size * 0.38, size * 0.82);
          hg.addColorStop(0, 'rgba(255, 255, 255, 0.86)');
          hg.addColorStop(0.45, palette.outer);
          hg.addColorStop(1, palette.edge);
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.moveTo(0, size * 0.08);
          ctx.bezierCurveTo(size * 0.46, size * 0.10, size * 0.78, size * 0.44, size * 0.54, size * 0.78);
          ctx.bezierCurveTo(size * 0.34, size * 0.92, size * 0.10, size * 0.62, 0, size * 0.36);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = 'rgba(224, 242, 254, 0.62)';
          ctx.lineWidth = 0.65;
          ctx.stroke();

          // Delicate translucent crystal wing vein highlight
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.56)';
          ctx.lineWidth = 0.55;
          ctx.beginPath();
          ctx.moveTo(size * 0.06, -size * 0.04);
          ctx.quadraticCurveTo(size * 0.46, -size * 0.34 + tipLift * 0.5, size * 0.84, -size * 0.46 + tipLift * 0.7);
          ctx.moveTo(size * 0.06, size * 0.16);
          ctx.quadraticCurveTo(size * 0.30, size * 0.36, size * 0.46, size * 0.60);
          ctx.stroke();

          ctx.restore();
        }

        // Luminous glass thorax & curved antennae
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.ellipse(0, size * 0.06, size * 0.065, size * 0.34, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.72)';
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(-size * 0.03, -size * 0.24);
        ctx.quadraticCurveTo(-size * 0.14, -size * 0.46, -size * 0.22, -size * 0.52);
        ctx.moveTo(size * 0.03, -size * 0.24);
        ctx.quadraticCurveTo(size * 0.14, -size * 0.46, size * 0.22, -size * 0.52);
        ctx.stroke();
        ctx.restore();
      }

      function startCoverFlowLyricFxLoop() {
        if (cfLyricFx.rafId) return;
        const canvas = $('cf-lyric-fx-canvas');
        const cfEl = $('lib-coverflow');
        if (!canvas || !cfEl) return;
        if (!cfLyricFx.resizeBound) {
          cfLyricFx.resizeBound = true;
          window.addEventListener('resize', invalidateCoverFlowLyricFloorY, { passive: true });
          window.addEventListener('orientationchange', invalidateCoverFlowLyricFloorY, { passive: true });
        }
        cfLyricFx.floorDirty = true;

        const step = (ts) => {
          if (!cfLyricFx.particles.length || document.hidden || cfEl.classList.contains('hidden')) {
            stopCoverFlowLyricFx();
            return;
          }
          const dt = cfLyricFx.lastTs ? Math.min(0.05, (ts - cfLyricFx.lastTs) / 1000) : 0.016;
          cfLyricFx.lastTs = ts;

          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const cssW = Math.max(300, Math.round(cfEl.clientWidth || window.innerWidth || 390));
          const cssH = Math.max(300, Math.round(cfEl.clientHeight || window.innerHeight || 700));
          const needW = Math.round(cssW * dpr);
          const needH = Math.round(cssH * dpr);
          if (canvas.width !== needW || canvas.height !== needH) {
            canvas.width = needW;
            canvas.height = needH;
            cfLyricFx.floorDirty = true;
          }
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, cssW, cssH);

          const nextAlive = [];
          const spawned = [];
          // Cached landing line for Falling Star: bottom of the centered cover / right above the song title
          const floorY = getCoverFlowLyricFloorY(cfEl, cssH);

          for (let i = 0; i < cfLyricFx.particles.length; i++) {
            const p = cfLyricFx.particles[i];
            p.age += dt;
            if (p.age < 0) {
              nextAlive.push(p);
              continue;
            }

            if (p.kind === 'falling_star') {
              // Phase 1 (0..0.18s): morph into 4-point star -> Phase 2: fall diagonally in a random direction -> Phase 3: vanish on impact and ignite a full-width junction-seam shimmer (no bottom star)
              p.vx += (p.driftAx || 0) * dt * 0.35;
              p.vy += 580 * dt;
              p.x += p.vx * dt;
              p.y += p.vy * dt;
              if (p.x < 14) {
                p.x = 14;
                p.vx = Math.abs(p.vx) * 0.55;
                p.driftAx = Math.abs(p.driftAx || 0) * 0.4;
              } else if (p.x > cssW - 14) {
                p.x = cssW - 14;
                p.vx = -Math.abs(p.vx) * 0.55;
                p.driftAx = -Math.abs(p.driftAx || 0) * 0.4;
              }
              const morph = Math.min(1, p.age / 0.18);
              if (morph < 1) {
                ctx.save();
                ctx.globalAlpha = 1 - morph;
                ctx.font = `800 ${p.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = '#e0f2fe';
                ctx.fillText(p.text, p.x, p.y);
                ctx.restore();
              }
              if (morph > 0.12) {
                const starA = Math.min(1, (morph - 0.12) / 0.45);
                const speed = Math.hypot(p.vx, p.vy) || 1;
                const nx = p.vx / speed;
                const ny = p.vy / speed;
                const tailLen = Math.min(78, Math.max(20, speed * 0.14));
                const tx = p.x - nx * tailLen;
                const ty = p.y - ny * tailLen;

                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = starA * 0.88;
                // Delicate translucent ice-blue comet veil
                const outerTg = ctx.createLinearGradient(p.x, p.y, tx, ty);
                outerTg.addColorStop(0, 'rgba(125, 211, 252, 0.56)');
                outerTg.addColorStop(0.45, 'rgba(56, 189, 248, 0.24)');
                outerTg.addColorStop(1, 'rgba(56, 189, 248, 0)');
                ctx.strokeStyle = outerTg;
                ctx.lineWidth = 3.1;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(tx, ty);
                ctx.stroke();

                // Hair-fine frost-white inner comet filament
                const innerTg = ctx.createLinearGradient(p.x, p.y, p.x - nx * tailLen * 0.62, p.y - ny * tailLen * 0.62);
                innerTg.addColorStop(0, 'rgba(240, 249, 255, 0.82)');
                innerTg.addColorStop(1, 'rgba(186, 230, 253, 0)');
                ctx.strokeStyle = innerTg;
                ctx.lineWidth = 1.15;
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(p.x - nx * tailLen * 0.62, p.y - ny * tailLen * 0.62);
                ctx.stroke();

                // Soft moonlit halo + delicate 4-point star head
                const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 9.5);
                halo.addColorStop(0, 'rgba(240, 249, 255, 0.74)');
                halo.addColorStop(0.42, 'rgba(125, 211, 252, 0.34)');
                halo.addColorStop(1, 'rgba(56, 189, 248, 0)');
                ctx.fillStyle = halo;
                ctx.beginPath();
                ctx.arc(p.x, p.y, 9.5, 0, Math.PI * 2);
                ctx.fill();

                drawFourPointStar(ctx, p.x, p.y, 6.2 + starA * 2.6, '#bae6fd', '#38bdf8');
                drawFourPointStar(ctx, p.x, p.y, 3.2, '#f0f9ff', null);
                ctx.restore();

                // Shed delicate trailing stardust motes while falling
                if (Math.random() < 0.34) {
                  spawned.push({
                    kind: 'star_spark',
                    x: p.x + (Math.random() - 0.5) * 4,
                    y: p.y - ny * (4 + Math.random() * 10),
                    vx: (Math.random() - 0.5) * 16,
                    vy: -8 - Math.random() * 14,
                    age: 0,
                    life: 0.28 + Math.random() * 0.16,
                    r: 1.0 + Math.random() * 1.1
                  });
                }
              }
              if (p.y >= floorY) {
                // Star vanishes cleanly upon hitting the cover-wheel seam; trigger refined, non-glaring moonlit ice-blue shimmer + stardust glints
                const hitX = Math.max(12, Math.min(cssW - 12, p.x));
                const activeFlashes = nextAlive.filter((q) => q.kind === 'floor_flash').length + spawned.filter((q) => q.kind === 'floor_flash').length;
                if (activeFlashes < 2) {
                  spawned.push({
                    kind: 'floor_flash',
                    x: hitX,
                    y: floorY,
                    age: 0,
                    life: 0.96,
                    phase: Math.random() * Math.PI * 2
                  });
                }
                // Spawn 7 ultra-fine twinkling stardust motes drifting gently along the full cover-wheel seam
                for (let g = 0; g < 7; g++) {
                  const spreadFrac = (g / 6) - 0.5;
                  const gx = Math.max(8, Math.min(cssW - 8, hitX + spreadFrac * cssW * (0.45 + Math.random() * 0.45) + (Math.random() - 0.5) * 26));
                  spawned.push({
                    kind: 'seam_glint',
                    x: gx,
                    y: floorY + (Math.random() - 0.5) * 5,
                    vx: (gx - hitX) * 0.08 + (Math.random() - 0.5) * 8,
                    vy: -3 - Math.random() * 9,
                    age: -Math.random() * 0.14,
                    life: 0.62 + Math.random() * 0.42,
                    r: 0.85 + Math.random() * 1.35,
                    phase: Math.random() * Math.PI * 2,
                    twinkleHz: 7 + Math.random() * 7
                  });
                }
              } else {
                nextAlive.push(p);
              }
            } else if (p.kind === 'floor_flash') {
              if (p.age < p.life) {
                const pr = p.age / p.life;
                const spreadEase = 1 - Math.pow(1 - Math.min(1, pr / 0.48), 3);
                const fadeIn = Math.min(1, pr / 0.2);
                const fadeOut = pr < 0.2 ? 1 : Math.pow(1 - (pr - 0.2) / 0.8, 1.65);
                const shimmer = 0.84 + 0.16 * Math.sin(p.age * 11 + (p.phase || 0));
                const alpha = Math.max(0, fadeIn * fadeOut * shimmer * 0.46);
                const reach = Math.max(p.x, cssW - p.x) + 12;
                const curSpan = 24 + spreadEase * reach;
                const x0 = Math.max(0, p.x - curSpan);
                const x1 = Math.min(cssW, p.x + curSpan);
                const impactRatio = x1 > x0 ? Math.max(0.08, Math.min(0.92, (p.x - x0) / (x1 - x0))) : 0.5;

                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = alpha;

                // 1. Delicate gossamer ice-blue mist ribbon along the cover-wheel seam (low-glare horizontal + vertical feather)
                const bandH = 11.5 * (1 - pr * 0.28);
                const mistV = ctx.createLinearGradient(0, p.y - bandH, 0, p.y + bandH);
                mistV.addColorStop(0, 'rgba(125, 211, 252, 0)');
                mistV.addColorStop(0.42, 'rgba(125, 211, 252, 0.14)');
                mistV.addColorStop(0.5, 'rgba(186, 230, 253, 0.30)');
                mistV.addColorStop(0.58, 'rgba(125, 211, 252, 0.14)');
                mistV.addColorStop(1, 'rgba(125, 211, 252, 0)');
                ctx.fillStyle = mistV;
                ctx.fillRect(x0, p.y - bandH, x1 - x0, bandH * 2);

                // 2. Hair-fine silk horizon filament (soft translucent frost-blue, zero blinding laser)
                const beamGrad = ctx.createLinearGradient(x0, p.y, x1, p.y);
                beamGrad.addColorStop(0, 'rgba(125, 211, 252, 0)');
                beamGrad.addColorStop(Math.max(0.05, impactRatio * 0.42), 'rgba(125, 211, 252, 0.34)');
                beamGrad.addColorStop(impactRatio, 'rgba(224, 242, 254, 0.72)');
                beamGrad.addColorStop(Math.min(0.95, impactRatio + (1 - impactRatio) * 0.58), 'rgba(125, 211, 252, 0.34)');
                beamGrad.addColorStop(1, 'rgba(125, 211, 252, 0)');
                ctx.strokeStyle = beamGrad;
                ctx.lineWidth = Math.max(0.65, 1.15 * (1 - pr * 0.35));
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(x0, p.y);
                ctx.lineTo(x1, p.y);
                ctx.stroke();

                // 3. Soft early impact halo & subtle traveling moonlit whisper ripples
                if (pr < 0.45) {
                  const hitFade = 1 - pr / 0.45;
                  const hitG = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 24 * (0.7 + pr));
                  hitG.addColorStop(0, `rgba(224, 242, 254, ${(0.42 * hitFade).toFixed(3)})`);
                  hitG.addColorStop(0.45, `rgba(125, 211, 252, ${(0.18 * hitFade).toFixed(3)})`);
                  hitG.addColorStop(1, 'rgba(56, 189, 248, 0)');
                  ctx.fillStyle = hitG;
                  ctx.beginPath();
                  ctx.ellipse(p.x, p.y, 24 * (0.7 + pr), 5.5, 0, 0, Math.PI * 2);
                  ctx.fill();
                }

                const waveDist = spreadEase * reach * 0.82;
                for (const dir of [-1, 1]) {
                  const wx = p.x + dir * waveDist;
                  if (wx > -20 && wx < cssW + 20) {
                    const wg = ctx.createRadialGradient(wx, p.y, 0, wx, p.y, 28);
                    wg.addColorStop(0, 'rgba(224, 242, 254, 0.34)');
                    wg.addColorStop(0.45, 'rgba(125, 211, 252, 0.16)');
                    wg.addColorStop(1, 'rgba(56, 189, 248, 0)');
                    ctx.fillStyle = wg;
                    ctx.beginPath();
                    ctx.ellipse(wx, p.y, 28, 4.2, 0, 0, Math.PI * 2);
                    ctx.fill();
                  }
                }
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'seam_glint') {
              if (p.age < p.life) {
                const pr = p.age / p.life;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.vx *= Math.pow(0.25, dt);
                p.vy *= Math.pow(0.35, dt);
                const env = pr < 0.2 ? (pr / 0.2) : Math.pow(1 - (pr - 0.2) / 0.8, 1.35);
                const tw = 0.45 + 0.55 * Math.pow(Math.max(0, Math.sin(p.age * p.twinkleHz + p.phase)), 2);
                const a = Math.max(0, env * tw * 0.68);
                if (a > 0.02) {
                  ctx.save();
                  ctx.globalCompositeOperation = 'screen';
                  ctx.globalAlpha = a;
                  const rg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3.2);
                  rg.addColorStop(0, 'rgba(240, 249, 255, 0.92)');
                  rg.addColorStop(0.42, 'rgba(125, 211, 252, 0.42)');
                  rg.addColorStop(1, 'rgba(56, 189, 248, 0)');
                  ctx.fillStyle = rg;
                  ctx.beginPath();
                  ctx.arc(p.x, p.y, p.r * 3.2, 0, Math.PI * 2);
                  ctx.fill();
                  if (p.r > 1.25 && tw > 0.72) {
                    const arm = p.r * 2.4;
                    ctx.strokeStyle = 'rgba(224, 242, 254, 0.62)';
                    ctx.lineWidth = 0.6;
                    ctx.beginPath();
                    ctx.moveTo(p.x - arm, p.y);
                    ctx.lineTo(p.x + arm, p.y);
                    ctx.moveTo(p.x, p.y - arm);
                    ctx.lineTo(p.x, p.y + arm);
                    ctx.stroke();
                  }
                  ctx.restore();
                }
                nextAlive.push(p);
              }
            } else if (p.kind === 'star_spark') {
              if (p.age < p.life) {
                p.vy += 160 * dt;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = (1 - p.age / p.life) * 0.65;
                drawFourPointStar(ctx, p.x, p.y, p.r, '#bae6fd', '#38bdf8');
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'sakura_bloom') {
              // Upgraded Sakura Fubuki: word softens into double-layered cherry blossom -> gentle breeze scatters 7 depth-layered 3D petals + golden pollen
              const holdEnd = 0.50;
              if (p.age < holdEnd) {
                const morph = Math.min(1, p.age / 0.18);
                const swayX = p.x + Math.sin(p.age * 4.0 + p.seed) * 3.8;
                const swayY = p.y + Math.cos(p.age * 3.1 + p.seed) * 2.2;
                if (morph < 1) {
                  ctx.save();
                  ctx.globalAlpha = 1 - morph;
                  ctx.font = `800 ${p.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.shadowColor = 'rgba(244, 114, 182, 0.75)';
                  ctx.shadowBlur = 10;
                  ctx.fillStyle = '#ffe4e6';
                  ctx.fillText(p.text, swayX, swayY);
                  ctx.restore();
                }
                const bloomScale = 0.70 + 0.30 * (1 - Math.pow(1 - morph, 2));
                ctx.save();
                ctx.globalAlpha = morph;
                drawSakuraBloom(ctx, swayX, swayY, 11.4 * bloomScale, p.rot + p.age * 0.75);
                ctx.restore();
                nextAlive.push(p);
              } else {
                const windDir = (p.seed % 2) > 1 ? 1 : -1;
                for (let k = 0; k < 7; k++) {
                  const depth = 0.62 + (k / 6) * 0.72;
                  const ang = (k / 7) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
                  const spd = (20 + Math.random() * 44) * depth;
                  spawned.push({
                    kind: 'sakura_petal',
                    x: p.x + Math.cos(ang) * 4,
                    y: p.y + Math.sin(ang) * 4,
                    vx: Math.cos(ang) * spd + windDir * (24 + Math.random() * 28) * depth,
                    vy: Math.sin(ang) * spd * 0.52 + 12 + Math.random() * 14,
                    windAx: windDir * (14 + Math.random() * 18) * depth,
                    rot: Math.random() * Math.PI * 2,
                    vrot: (Math.random() - 0.5) * 4.8,
                    tilt: Math.random() * Math.PI,
                    vtilt: 2.6 + Math.random() * 2.8,
                    seed: Math.random() * 6.28,
                    depth,
                    size: (4.4 + Math.random() * 3.8) * depth,
                    age: 0,
                    life: 1.55 + Math.random() * 0.75
                  });
                }
                for (let g = 0; g < 5; g++) {
                  const ang = Math.random() * Math.PI * 2;
                  const spd = 16 + Math.random() * 36;
                  spawned.push({
                    kind: 'sakura_pollen',
                    x: p.x + (Math.random() - 0.5) * 8,
                    y: p.y + (Math.random() - 0.5) * 6,
                    vx: Math.cos(ang) * spd + windDir * 14,
                    vy: Math.sin(ang) * spd * 0.7 - 4,
                    r: 1.1 + Math.random() * 1.4,
                    phase: Math.random() * Math.PI * 2,
                    age: 0,
                    life: 0.95 + Math.random() * 0.55
                  });
                }
              }
            } else if (p.kind === 'sakura_petal') {
              if (p.age < p.life) {
                p.vx += (p.windAx || 0) * dt * 0.45;
                p.vx *= (1 - 0.95 * dt);
                p.vy += (28 * (p.depth || 1)) * dt;
                p.vy = Math.min(p.vy, 72 * (p.depth || 1));
                p.x += (p.vx + Math.sin(p.age * 3.8 + p.seed) * 32 * (p.depth || 1)) * dt;
                p.y += (p.vy + Math.cos(p.age * 2.9 + p.seed) * 8) * dt;
                p.rot += p.vrot * dt;
                p.tilt += (p.vtilt || 3.4) * dt;
                const pr = p.age / p.life;
                const a = Math.max(0, (1 - Math.pow(pr, 1.45)) * (0.58 + 0.42 * Math.min(1, p.depth || 1)));
                ctx.save();
                ctx.globalAlpha = a;
                drawSakuraPetal(ctx, p.x, p.y, p.size, p.rot, p.tilt, p.depth || 1);
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'sakura_pollen') {
              if (p.age < p.life) {
                p.vx *= (1 - 1.1 * dt);
                p.vy += 12 * dt;
                p.x += (p.vx + Math.sin(p.age * 5.2 + p.phase) * 14) * dt;
                p.y += p.vy * dt;
                const tw = 0.45 + 0.55 * Math.sin(p.age * 13 + p.phase);
                const a = (1 - p.age / p.life) * tw * 0.78;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = Math.max(0, a);
                const pg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 2.6);
                pg.addColorStop(0, '#fffbeb');
                pg.addColorStop(0.45, '#fde68a');
                pg.addColorStop(1, 'rgba(244, 114, 182, 0)');
                ctx.fillStyle = pg;
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r * 2.6, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'frost_flake') {
              // Upgraded Glacial Crystal: frosty mist condenses -> dual-ring hexagonal shockwave -> 3D prism shards + ice needles + diamond glints
              const holdEnd = 0.50;
              if (p.age < holdEnd) {
                const morph = Math.min(1, p.age / 0.17);
                const glint = 0.86 + 0.14 * Math.sin(p.age * 14 + p.seed);
                if (morph < 1) {
                  ctx.save();
                  ctx.globalAlpha = 1 - morph;
                  ctx.font = `800 ${p.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.shadowColor = '#7dd3fc';
                  ctx.shadowBlur = 10;
                  ctx.fillStyle = '#e0f2fe';
                  ctx.fillText(p.text, p.x, p.y);
                  ctx.restore();
                }
                ctx.save();
                ctx.globalAlpha = morph * glint;
                drawSnowflakeCrystal(ctx, p.x, p.y, 12.6 * (0.72 + 0.28 * morph), p.rot + p.age * 0.65);
                ctx.restore();
                nextAlive.push(p);
              } else {
                spawned.push({ kind: 'frost_flash', x: p.x, y: p.y, rot: p.rot, age: 0, life: 0.34 });
                for (let k = 0; k < 10; k++) {
                  const ang = (k / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.32;
                  const spd = 62 + Math.random() * 116;
                  spawned.push({
                    kind: 'ice_shard',
                    x: p.x,
                    y: p.y,
                    vx: Math.cos(ang) * spd,
                    vy: Math.sin(ang) * spd - 16,
                    rot: ang,
                    vrot: (Math.random() - 0.5) * 10.5,
                    tilt: Math.random() * Math.PI * 2,
                    vtilt: 5.5 + Math.random() * 7.5,
                    size: 4.8 + Math.random() * 5.0,
                    shape: k % 3,
                    age: 0,
                    life: 0.90 + Math.random() * 0.44
                  });
                }
                for (let n = 0; n < 4; n++) {
                  const ang = (n / 4) * Math.PI * 2 + Math.random() * 0.7;
                  const spd = 90 + Math.random() * 88;
                  spawned.push({
                    kind: 'ice_needle',
                    x: p.x,
                    y: p.y,
                    vx: Math.cos(ang) * spd,
                    vy: Math.sin(ang) * spd - 10,
                    len: 10 + Math.random() * 9,
                    age: 0,
                    life: 0.52 + Math.random() * 0.24
                  });
                }
                for (let g = 0; g < 8; g++) {
                  const ang = Math.random() * Math.PI * 2;
                  const spd = 30 + Math.random() * 76;
                  spawned.push({
                    kind: 'ice_glint',
                    x: p.x + (Math.random() - 0.5) * 8,
                    y: p.y + (Math.random() - 0.5) * 8,
                    vx: Math.cos(ang) * spd,
                    vy: Math.sin(ang) * spd + 8,
                    phase: Math.random() * Math.PI * 2,
                    r: 1.6 + Math.random() * 2.2,
                    age: 0,
                    life: 0.58 + Math.random() * 0.36
                  });
                }
              }
            } else if (p.kind === 'frost_flash') {
              if (p.age < p.life) {
                const pr = p.age / p.life;
                const rad = 7 + (1 - Math.pow(1 - pr, 2.2)) * 30;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = (1 - pr) * 0.88;
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rot || 0);
                // Outer soft frost-mist shock ring
                ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
                ctx.lineWidth = 4.2 * (1 - pr);
                ctx.beginPath();
                ctx.arc(0, 0, rad * 1.15, 0, Math.PI * 2);
                ctx.stroke();
                // Crisp inner hexagonal crystalline wave
                ctx.strokeStyle = '#f0f9ff';
                ctx.lineWidth = 1.8 * (1 - pr);
                ctx.beginPath();
                for (let side = 0; side < 6; side++) {
                  const a6 = (side / 6) * Math.PI * 2;
                  const hx = Math.cos(a6) * rad;
                  const hy = Math.sin(a6) * rad;
                  if (side === 0) ctx.moveTo(hx, hy);
                  else ctx.lineTo(hx, hy);
                }
                ctx.closePath();
                ctx.stroke();
                // Inner icy core flash
                const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, rad * 0.72);
                cg.addColorStop(0, 'rgba(255, 255, 255, 0.90)');
                cg.addColorStop(0.48, 'rgba(125, 211, 252, 0.38)');
                cg.addColorStop(1, 'rgba(56, 189, 248, 0)');
                ctx.fillStyle = cg;
                ctx.beginPath();
                ctx.arc(0, 0, rad * 0.72, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'ice_shard') {
              if (p.age < p.life) {
                p.vx *= (1 - 1.55 * dt);
                p.vy += 205 * dt;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.rot += p.vrot * dt;
                p.tilt += p.vtilt * dt;
                const a = Math.max(0, 1 - Math.pow(p.age / p.life, 1.35));
                const cosT = Math.abs(Math.cos(p.tilt));
                const glint = 0.52 + 0.48 * cosT;
                const s = p.size;
                ctx.save();
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rot);
                ctx.scale(1, 0.40 + 0.60 * Math.abs(Math.sin(p.tilt)));
                ctx.globalAlpha = a;
                ctx.shadowColor = '#7dd3fc';
                ctx.shadowBlur = 7;

                const tipTop = -s * (p.shape === 0 ? 1.38 : 1.16);
                const tipBot = s * (p.shape === 1 ? 1.06 : 0.88);
                const wRight = s * (p.shape === 2 ? 0.58 : 0.46);
                const wLeft = -s * (p.shape === 0 ? 0.36 : 0.48);

                // Left sunlit frost facet
                ctx.fillStyle = `rgba(240, 249, 255, ${(0.82 + 0.18 * glint).toFixed(2)})`;
                ctx.beginPath();
                ctx.moveTo(0, tipTop);
                ctx.lineTo(0, tipBot);
                ctx.lineTo(wLeft, -s * 0.08);
                ctx.closePath();
                ctx.fill();

                // Right glacier-cyan prism facet
                ctx.fillStyle = `rgba(125, 211, 252, ${(0.60 + 0.32 * glint).toFixed(2)})`;
                ctx.beginPath();
                ctx.moveTo(0, tipTop);
                ctx.lineTo(wRight, s * 0.06);
                ctx.lineTo(0, tipBot);
                ctx.closePath();
                ctx.fill();

                // Crisp icy outline + specular center ridge
                ctx.strokeStyle = 'rgba(224, 242, 254, 0.94)';
                ctx.lineWidth = 0.85;
                ctx.beginPath();
                ctx.moveTo(0, tipTop);
                ctx.lineTo(wRight, s * 0.06);
                ctx.lineTo(0, tipBot);
                ctx.lineTo(wLeft, -s * 0.08);
                ctx.closePath();
                ctx.stroke();

                ctx.strokeStyle = `rgba(255, 255, 255, ${glint.toFixed(2)})`;
                ctx.lineWidth = 0.72;
                ctx.beginPath();
                ctx.moveTo(0, tipTop * 0.88);
                ctx.lineTo(0, tipBot * 0.82);
                ctx.stroke();
                ctx.restore();

                // Caustic sunlight ping when rotating crystal facet faces viewer
                if (cosT > 0.94 && a > 0.3) {
                  ctx.save();
                  ctx.globalCompositeOperation = 'screen';
                  ctx.globalAlpha = a * 0.72;
                  drawFourPointStar(ctx, p.x, p.y, s * 0.85, '#ffffff', '#7dd3fc');
                  ctx.restore();
                }
                nextAlive.push(p);
              }
            } else if (p.kind === 'ice_needle') {
              if (p.age < p.life) {
                p.vx *= (1 - 2.2 * dt);
                p.vy += 120 * dt;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                const ang = Math.atan2(p.vy, p.vx);
                const a = (1 - p.age / p.life) * 0.82;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = a;
                ctx.strokeStyle = '#e0f2fe';
                ctx.lineWidth = 1.15;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(p.x - Math.cos(ang) * p.len * 0.5, p.y - Math.sin(ang) * p.len * 0.5);
                ctx.lineTo(p.x + Math.cos(ang) * p.len * 0.5, p.y + Math.sin(ang) * p.len * 0.5);
                ctx.stroke();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'ice_glint') {
              if (p.age < p.life) {
                p.vx *= (1 - 1.2 * dt);
                p.vy += 86 * dt;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                const tw = 0.4 + 0.6 * Math.abs(Math.sin(p.age * 24 + p.phase));
                const a = (1 - p.age / p.life) * tw;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = a;
                drawFourPointStar(ctx, p.x, p.y, p.r, '#ffffff', '#7dd3fc');
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'ember_core') {
              // Upgraded Summer Fireflies: warm golden breath ignites -> releases 2-3 organic curling fireflies with luminous tails + warm ember sparks
              const holdEnd = 0.28;
              if (p.age < holdEnd) {
                const morph = Math.min(1, p.age / 0.16);
                const riseY = p.y - p.age * 16;
                const swayX = p.x + Math.sin(p.age * 5.2 + p.seed) * 3.4;
                if (morph < 1) {
                  ctx.save();
                  ctx.globalAlpha = 1 - morph;
                  ctx.font = `800 ${p.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.shadowColor = 'rgba(251, 191, 36, 0.72)';
                  ctx.shadowBlur = 10;
                  ctx.fillStyle = '#fef3c7';
                  ctx.fillText(p.text, swayX, riseY);
                  ctx.restore();
                }
                const pulse = 0.78 + 0.22 * Math.sin(p.age * 18 + p.seed);
                const r = (7.5 + morph * 4.5) * pulse;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = morph * pulse * 0.88;
                const eg = ctx.createRadialGradient(swayX, riseY, 0, swayX, riseY, r * 2.1);
                eg.addColorStop(0, 'rgba(255, 253, 240, 0.98)');
                eg.addColorStop(0.32, 'rgba(253, 224, 71, 0.76)');
                eg.addColorStop(0.66, 'rgba(251, 146, 60, 0.30)');
                eg.addColorStop(1, 'rgba(234, 88, 12, 0)');
                ctx.fillStyle = eg;
                ctx.beginPath();
                ctx.arc(swayX, riseY, r * 2.1, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                nextAlive.push(p);
              } else {
                const baseY = p.y - holdEnd * 16;
                const flyCount = (p.text && p.text.length >= 3) ? 3 : 2;
                for (let f = 0; f < flyCount; f++) {
                  const spread = (f - (flyCount - 1) * 0.5) * 14;
                  const initVx = (Math.random() - 0.5) * 44 + spread * 1.1;
                  const initVy = -(14 + Math.random() * 26);
                  spawned.push({
                    kind: 'firefly',
                    x: p.x + spread,
                    y: baseY + (Math.random() - 0.5) * 6,
                    vx: initVx,
                    vy: initVy,
                    seed: Math.random() * 6.28,
                    curlHz: 2.2 + Math.random() * 2.2,
                    pulseHz: 4.5 + Math.random() * 3.8,
                    r: 2.4 + Math.random() * 1.8,
                    trail: [],
                    age: 0,
                    life: 1.55 + Math.random() * 0.75
                  });
                }
                for (let k = 0; k < 5; k++) {
                  spawned.push({
                    kind: 'ember_mote',
                    x: p.x + (Math.random() - 0.5) * 18,
                    y: baseY + (Math.random() - 0.5) * 6,
                    vx: (Math.random() - 0.5) * 32,
                    vy: -(24 + Math.random() * 44),
                    seed: Math.random() * 6.28,
                    r: 1.2 + Math.random() * 1.6,
                    hue: k % 2 === 0 ? '#fde047' : '#fb923c',
                    age: 0,
                    life: 0.92 + Math.random() * 0.55
                  });
                }
              }
            } else if (p.kind === 'firefly') {
              if (p.age < p.life) {
                // Organic meandering breeze field so fireflies weave graceful arcs instead of straight lines
                const swirlX = Math.sin(p.age * p.curlHz + p.seed) * 46 + Math.cos(p.age * 1.45 - p.seed) * 20;
                const swirlY = Math.cos(p.age * (p.curlHz * 0.85) + p.seed) * 24 - 18;
                p.vx += (swirlX - p.vx) * Math.min(1, dt * 2.4);
                p.vy += (swirlY - p.vy) * Math.min(1, dt * 1.9);
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.trail.push({ x: p.x, y: p.y });
                if (p.trail.length > 8) p.trail.shift();

                const pr = p.age / p.life;
                const env = pr < 0.12 ? (pr / 0.12) : Math.pow(1 - (pr - 0.12) / 0.88, 1.35);
                const bioPulse = 0.34 + 0.66 * Math.pow(0.5 + 0.5 * Math.sin(p.age * p.pulseHz + p.seed), 1.45);
                const a = Math.max(0, env * bioPulse);

                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                // Silky warm-gold trailing filament behind firefly
                if (p.trail.length >= 2) {
                  for (let j = 1; j < p.trail.length; j++) {
                    const frac = j / (p.trail.length - 1);
                    ctx.strokeStyle = `rgba(253, 224, 71, ${(a * frac * 0.44).toFixed(3)})`;
                    ctx.lineWidth = Math.max(0.6, p.r * 0.72 * frac);
                    ctx.lineCap = 'round';
                    ctx.beginPath();
                    ctx.moveTo(p.trail[j - 1].x, p.trail[j - 1].y);
                    ctx.lineTo(p.trail[j].x, p.trail[j].y);
                    ctx.stroke();
                  }
                }
                // Warm amber outer bioluminescent aura + creamy white nucleus
                ctx.globalAlpha = a;
                const fg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3.6);
                fg.addColorStop(0, '#fffef2');
                fg.addColorStop(0.28, 'rgba(254, 240, 138, 0.90)');
                fg.addColorStop(0.62, 'rgba(251, 146, 60, 0.36)');
                fg.addColorStop(1, 'rgba(234, 88, 12, 0)');
                ctx.fillStyle = fg;
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r * 3.6, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'ember_mote') {
              if (p.age < p.life) {
                p.vx *= (1 - 0.95 * dt);
                p.vy -= 14 * dt;
                p.x += (p.vx + Math.sin(p.age * 5.2 + p.seed) * 20) * dt;
                p.y += p.vy * dt;
                const pr = p.age / p.life;
                const flicker = 0.45 + 0.55 * Math.abs(Math.sin(p.age * 16 + p.seed));
                const a = Math.max(0, (1 - Math.pow(pr, 1.35)) * flicker * 0.85);
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = a;
                const mg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 2.4);
                mg.addColorStop(0, '#ffffff');
                mg.addColorStop(0.4, p.hue);
                mg.addColorStop(1, 'rgba(249, 115, 22, 0)');
                ctx.fillStyle = mg;
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r * 2.4, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'ink_drop') {
              // Upgraded Xuan-Paper Celadon Ink: multi-lobe organic ink cloud + calligraphic smoke wisps + flying ink specks + moonlit ripples
              const life = 1.25;
              if (p.age < life) {
                const pr = p.age / life;
                const easeOut = 1 - Math.pow(1 - pr, 2.5);
                if (!p.ringsSpawned && p.age >= 0.06) {
                  p.ringsSpawned = true;
                  for (let k = 0; k < 2; k++) {
                    spawned.push({
                      kind: 'ink_ring',
                      x: p.x + (Math.random() - 0.5) * 6,
                      y: p.y + (Math.random() - 0.5) * 4,
                      maxR: 28 + k * 18 + Math.random() * 8,
                      rot: (Math.random() - 0.5) * 0.5,
                      age: -k * 0.14,
                      life: 1.05 + k * 0.20,
                      tint: k === 0 ? 'rgba(153, 246, 228, 0.44)' : 'rgba(224, 242, 254, 0.34)'
                    });
                  }
                  for (let w = 0; w < 3; w++) {
                    const dir = (w - 1) * 0.72 + (Math.random() - 0.5) * 0.4;
                    spawned.push({
                      kind: 'ink_wisp',
                      x: p.x + (Math.random() - 0.5) * 10,
                      y: p.y + (Math.random() - 0.5) * 5,
                      vx: Math.sin(dir) * (24 + Math.random() * 22),
                      vy: -(10 + Math.random() * 20),
                      seed: Math.random() * 6.28,
                      pts: [],
                      age: -w * 0.05,
                      life: 1.05 + Math.random() * 0.35
                    });
                  }
                  for (let sp = 0; sp < 5; sp++) {
                    const ang = Math.random() * Math.PI * 2;
                    const spd = 28 + Math.random() * 58;
                    spawned.push({
                      kind: 'ink_speck',
                      x: p.x + (Math.random() - 0.5) * 6,
                      y: p.y + (Math.random() - 0.5) * 6,
                      vx: Math.cos(ang) * spd,
                      vy: Math.sin(ang) * spd * 0.75 - 4,
                      r: 1.1 + Math.random() * 2.0,
                      age: 0,
                      life: 0.65 + Math.random() * 0.38
                    });
                  }
                }
                if (pr < 0.30) {
                  const tf = 1 - pr / 0.30;
                  ctx.save();
                  ctx.globalAlpha = tf * 0.92;
                  ctx.font = `800 ${p.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.fillStyle = '#ccfbf1';
                  ctx.fillText(p.text, p.x, p.y - pr * 5);
                  ctx.restore();
                }
                const alpha = Math.pow(1 - pr, 1.45) * 0.76;
                const lobes = p.lobes || [];
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                for (let lb = 0; lb < lobes.length; lb++) {
                  const l = lobes[lb];
                  const rad = (6.5 + easeOut * l.maxR);
                  const lx = p.x + l.ox * easeOut;
                  const ly = p.y + l.oy * easeOut - pr * 5;
                  ctx.save();
                  ctx.globalAlpha = alpha * l.weight;
                  const ig = ctx.createRadialGradient(lx, ly, rad * 0.06, lx, ly, rad);
                  ig.addColorStop(0, l.c0);
                  ig.addColorStop(0.48, l.c1);
                  ig.addColorStop(0.82, l.c2);
                  ig.addColorStop(1, 'rgba(153, 246, 228, 0)');
                  ctx.fillStyle = ig;
                  ctx.beginPath();
                  ctx.ellipse(lx, ly, rad * l.sx, rad * l.sy, l.rot, 0, Math.PI * 2);
                  ctx.fill();
                  ctx.restore();
                }
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'ink_wisp') {
              if (p.age < p.life) {
                p.vx *= (1 - 0.65 * dt);
                p.x += (p.vx + Math.sin(p.age * 3.4 + p.seed) * 18) * dt;
                p.y += (p.vy - 4 * dt) * dt;
                p.pts.push({ x: p.x, y: p.y });
                if (p.pts.length > 10) p.pts.shift();
                if (p.pts.length >= 2) {
                  const pr = p.age / p.life;
                  const a = Math.sin(Math.min(1, pr) * Math.PI) * 0.56;
                  ctx.save();
                  ctx.globalCompositeOperation = 'screen';
                  ctx.lineCap = 'round';
                  for (let j = 1; j < p.pts.length; j++) {
                    const frac = j / (p.pts.length - 1);
                    ctx.strokeStyle = `rgba(153, 246, 228, ${(a * frac * 0.85).toFixed(3)})`;
                    ctx.lineWidth = 1.0 + (1 - frac) * 4.4;
                    ctx.beginPath();
                    ctx.moveTo(p.pts[j - 1].x, p.pts[j - 1].y);
                    ctx.lineTo(p.pts[j].x, p.pts[j].y);
                    ctx.stroke();
                  }
                  ctx.restore();
                }
                nextAlive.push(p);
              }
            } else if (p.kind === 'ink_speck') {
              if (p.age < p.life) {
                p.vx *= (1 - 2.4 * dt);
                p.vy *= (1 - 2.0 * dt);
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                const a = (1 - p.age / p.life) * 0.72;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = a;
                ctx.fillStyle = '#99f6e4';
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'ink_ring') {
              if (p.age < p.life) {
                const pr = p.age / p.life;
                const ease = 1 - Math.pow(1 - pr, 2.7);
                const rad = 6 + ease * p.maxR;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = Math.max(0, (1 - pr) * 0.68);
                ctx.strokeStyle = p.tint;
                ctx.lineWidth = Math.max(0.5, 1.8 * (1 - pr));
                ctx.beginPath();
                ctx.ellipse(p.x, p.y, rad * 1.20, rad * 0.78, p.rot || 0, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'prism_split') {
              // Upgraded Optical Prism Dispersion: 3-channel diagonal RGB split + caustic white light ray -> iridescent thin-film crystal shards + rainbow bokeh
              const holdEnd = 0.28;
              if (p.age < holdEnd) {
                const pr = p.age / holdEnd;
                const shift = pr * 14.5;
                const dx = shift * 0.95;
                const dy = -shift * 0.31;
                const a = 1 - pr * 0.62;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.font = `800 ${p.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.globalAlpha = a * 0.86;
                ctx.fillStyle = '#38bdf8';
                ctx.fillText(p.text, p.x - dx, p.y - dy);
                ctx.fillStyle = '#e879f9';
                ctx.fillText(p.text, p.x + dx, p.y + dy);
                ctx.globalAlpha = (1 - pr * 0.85) * 0.94;
                ctx.fillStyle = '#fffbeb';
                ctx.fillText(p.text, p.x, p.y);
                ctx.restore();
                if (!p.raySpawned && pr > 0.25) {
                  p.raySpawned = true;
                  spawned.push({ kind: 'prism_ray', x: p.x, y: p.y, angle: -0.32 + (Math.random() - 0.5) * 0.22, age: 0, life: 0.36 });
                }
                nextAlive.push(p);
              } else {
                for (let k = 0; k < 8; k++) {
                  const ang = -0.5 + (k / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.30;
                  const spd = 46 + Math.random() * 92;
                  spawned.push({
                    kind: 'prism_shard',
                    x: p.x + (Math.random() - 0.5) * 14,
                    y: p.y + (Math.random() - 0.5) * 6,
                    vx: Math.cos(ang) * spd + 12,
                    vy: Math.sin(ang) * spd * 0.70 - 12,
                    rot: Math.random() * Math.PI * 2,
                    vrot: (Math.random() - 0.5) * 8.2,
                    size: 3.8 + Math.random() * 4.4,
                    baseHue: (k * 46 + Math.random() * 30) % 360,
                    phase: Math.random() * 6.28,
                    age: 0,
                    life: 0.84 + Math.random() * 0.44
                  });
                }
                for (let b = 0; b < 4; b++) {
                  const ang = Math.random() * Math.PI * 2;
                  const spd = 16 + Math.random() * 34;
                  spawned.push({
                    kind: 'prism_bokeh',
                    x: p.x + (Math.random() - 0.5) * 18,
                    y: p.y + (Math.random() - 0.5) * 10,
                    vx: Math.cos(ang) * spd,
                    vy: Math.sin(ang) * spd - 8,
                    r: 5.5 + Math.random() * 6.5,
                    hue: [196, 282, 330, 162][b % 4],
                    age: 0,
                    life: 0.82 + Math.random() * 0.42
                  });
                }
              }
            } else if (p.kind === 'prism_ray') {
              if (p.age < p.life) {
                const pr = p.age / p.life;
                const span = 18 + (1 - Math.pow(1 - pr, 2.4)) * 56;
                const a = Math.sin(pr * Math.PI) * 0.86;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = a;
                ctx.translate(p.x, p.y);
                ctx.rotate(p.angle);
                const rg = ctx.createLinearGradient(-span, 0, span, 0);
                rg.addColorStop(0, 'rgba(56, 189, 248, 0)');
                rg.addColorStop(0.28, 'rgba(56, 189, 248, 0.72)');
                rg.addColorStop(0.5, 'rgba(255, 255, 255, 0.98)');
                rg.addColorStop(0.72, 'rgba(232, 121, 249, 0.72)');
                rg.addColorStop(1, 'rgba(232, 121, 249, 0)');
                ctx.strokeStyle = rg;
                ctx.lineWidth = 2.1 * (1 - pr * 0.4);
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(-span, 0);
                ctx.lineTo(span, 0);
                ctx.stroke();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'prism_shard') {
              if (p.age < p.life) {
                p.vx *= (1 - 1.35 * dt);
                p.vy += 82 * dt;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.rot += p.vrot * dt;
                const pr = p.age / p.life;
                const tw = 0.56 + 0.44 * Math.abs(Math.sin(p.age * 18 + p.phase));
                const hueNow = (p.baseHue + p.rot * 65 + p.age * 110) % 360;
                const hueOpp = (hueNow + 52) % 360;
                const s = p.size;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = Math.max(0, (1 - Math.pow(pr, 1.3)) * tw);
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rot);
                // Dual-facet thin-film interference diamond
                ctx.fillStyle = `hsla(${hueNow.toFixed(0)}, 94%, 74%, 0.82)`;
                ctx.beginPath();
                ctx.moveTo(0, -s * 1.35);
                ctx.lineTo(0, s * 1.12);
                ctx.lineTo(-s * 0.62, 0);
                ctx.closePath();
                ctx.fill();
                ctx.fillStyle = `hsla(${hueOpp.toFixed(0)}, 96%, 80%, 0.76)`;
                ctx.beginPath();
                ctx.moveTo(0, -s * 1.35);
                ctx.lineTo(s * 0.62, 0);
                ctx.lineTo(0, s * 1.12);
                ctx.closePath();
                ctx.fill();
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
                ctx.lineWidth = 0.68;
                ctx.beginPath();
                ctx.moveTo(0, -s * 1.35);
                ctx.lineTo(s * 0.62, 0);
                ctx.lineTo(0, s * 1.12);
                ctx.lineTo(-s * 0.62, 0);
                ctx.closePath();
                ctx.stroke();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'prism_bokeh') {
              if (p.age < p.life) {
                p.vx *= (1 - 1.1 * dt);
                p.vy *= (1 - 0.9 * dt);
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                const pr = p.age / p.life;
                const a = Math.sin(pr * Math.PI) * 0.34;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = a;
                const bg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
                bg.addColorStop(0, `hsla(${p.hue}, 92%, 84%, 0.75)`);
                bg.addColorStop(0.7, `hsla(${(p.hue + 32) % 360}, 90%, 70%, 0.30)`);
                bg.addColorStop(1, `hsla(${p.hue}, 90%, 70%, 0)`);
                ctx.fillStyle = bg;
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                nextAlive.push(p);
              }
            } else if (p.kind === 'butterfly_morph') {
              // NEW #7: Glass Light Butterfly (琉璃光蝶) -> word dissolves into 1-2 translucent ice-blue / orchid crystal butterflies shedding luminous wing dust
              const holdEnd = 0.22;
              if (p.age < holdEnd) {
                const morph = Math.min(1, p.age / holdEnd);
                const liftY = p.y - morph * 8;
                ctx.save();
                ctx.globalAlpha = 1 - morph;
                ctx.font = `800 ${p.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.shadowColor = 'rgba(125, 211, 252, 0.85)';
                ctx.shadowBlur = 12;
                ctx.fillStyle = '#e0f2fe';
                ctx.fillText(p.text, p.x, liftY);
                ctx.restore();
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = Math.sin(morph * Math.PI) * 0.72;
                const mg = ctx.createRadialGradient(p.x, liftY, 0, p.x, liftY, 18 + morph * 12);
                mg.addColorStop(0, 'rgba(240, 249, 255, 0.92)');
                mg.addColorStop(0.45, 'rgba(167, 139, 250, 0.42)');
                mg.addColorStop(1, 'rgba(56, 189, 248, 0)');
                ctx.fillStyle = mg;
                ctx.beginPath();
                ctx.arc(p.x, liftY, 18 + morph * 12, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                nextAlive.push(p);
              } else {
                const palettes = [
                  { aura: 'rgba(125, 211, 252, 0.34)', inner: 'rgba(125, 211, 252, 0.78)', outer: 'rgba(167, 139, 250, 0.62)', edge: 'rgba(192, 132, 252, 0.24)', dust: '#bae6fd' },
                  { aura: 'rgba(196, 181, 253, 0.34)', inner: 'rgba(147, 197, 253, 0.76)', outer: 'rgba(240, 171, 252, 0.58)', edge: 'rgba(216, 180, 254, 0.22)', dust: '#f0abfc' }
                ];
                const count = (p.text && p.text.length >= 4) ? 2 : 1;
                const primaryDir = Math.random() < 0.5 ? -1 : 1;
                for (let b = 0; b < count; b++) {
                  const dirSign = b === 0 ? primaryDir : -primaryDir;
                  const pal = palettes[(b + (Math.random() < 0.5 ? 0 : 1)) % palettes.length];
                  spawned.push({
                    kind: 'glass_butterfly',
                    x: p.x + (b === 0 ? 0 : (Math.random() - 0.5) * 16),
                    y: p.y - 8 + (b === 0 ? 0 : (Math.random() - 0.5) * 6),
                    vx: dirSign * (28 + Math.random() * 40),
                    vy: -(22 + Math.random() * 28),
                    driftSign: dirSign,
                    size: b === 0 ? (10.5 + Math.random() * 2.8) : (7.8 + Math.random() * 2.0),
                    flap: Math.random() * Math.PI,
                    flapHz: 11.5 + Math.random() * 3.5,
                    seed: Math.random() * 6.28,
                    palette: pal,
                    age: 0,
                    life: 1.65 + Math.random() * 0.65
                  });
                }
              }
            } else if (p.kind === 'glass_butterfly') {
              if (p.age < p.life) {
                p.flap += p.flapHz * dt;
                const beatLift = Math.sin(p.flap) * 26;
                const targetVx = p.driftSign * (34 + 24 * Math.sin(p.age * 2.1 + p.seed));
                const targetVy = -18 + Math.cos(p.age * 2.8 + p.seed) * 28 - beatLift * 0.35;
                p.vx += (targetVx - p.vx) * Math.min(1, dt * 2.8);
                p.vy += (targetVy - p.vy) * Math.min(1, dt * 2.8);
                p.x += p.vx * dt;
                p.y += p.vy * dt;

                const heading = Math.atan2(p.vy, p.vx);
                const pr = p.age / p.life;
                const env = pr < 0.12 ? (pr / 0.12) : Math.pow(1 - (pr - 0.12) / 0.88, 1.35);
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = Math.max(0, env * 0.94);
                drawGlassButterfly(ctx, p.x, p.y, p.size * (0.86 + 0.14 * Math.min(1, pr * 4)), heading, p.flap, p.palette);
                ctx.restore();

                // Shed fine shimmering crystal wing-dust motes on wingbeats
                if (Math.random() < 0.42 && pr < 0.86) {
                  spawned.push({
                    kind: 'butterfly_dust',
                    x: p.x + (Math.random() - 0.5) * p.size * 1.1,
                    y: p.y + (Math.random() - 0.5) * p.size * 0.7,
                    vx: -p.vx * 0.18 + (Math.random() - 0.5) * 18,
                    vy: 8 + Math.random() * 18,
                    r: 0.9 + Math.random() * 1.5,
                    color: Math.random() < 0.5 ? p.palette.dust : '#ffffff',
                    phase: Math.random() * Math.PI * 2,
                    age: 0,
                    life: 0.58 + Math.random() * 0.42
                  });
                }
                nextAlive.push(p);
              }
            } else if (p.kind === 'butterfly_dust') {
              if (p.age < p.life) {
                p.vx *= (1 - 1.2 * dt);
                p.vy += 18 * dt;
                p.x += (p.vx + Math.sin(p.age * 5 + p.phase) * 10) * dt;
                p.y += p.vy * dt;
                const tw = 0.42 + 0.58 * Math.abs(Math.sin(p.age * 16 + p.phase));
                const a = (1 - p.age / p.life) * tw * 0.82;
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = Math.max(0, a);
                drawFourPointStar(ctx, p.x, p.y, p.r, p.color, '#7dd3fc');
                ctx.restore();
                nextAlive.push(p);
              }
            }
          }

          if (spawned.length) {
            for (let j = 0; j < spawned.length; j++) nextAlive.push(spawned[j]);
          }
          // Cap active particles safely (320) while prioritizing primary blooms/flakes/stars/embers/ink/prism over tiny motes
          const CF_MAX_PARTICLES = 320;
          if (nextAlive.length > CF_MAX_PARTICLES) {
            let excess = nextAlive.length - CF_MAX_PARTICLES;
            const pruned = [];
            for (let i = 0; i < nextAlive.length; i++) {
              const kind = nextAlive[i].kind;
              const isSecondaryMote =
                kind === 'ice_glint' ||
                kind === 'ice_needle' ||
                kind === 'star_spark' ||
                kind === 'sakura_pollen' ||
                kind === 'frost_flash' ||
                kind === 'floor_flash' ||
                kind === 'seam_glint' ||
                kind === 'ember_mote' ||
                kind === 'ink_ring' ||
                kind === 'ink_wisp' ||
                kind === 'ink_speck' ||
                kind === 'prism_ray' ||
                kind === 'prism_bokeh' ||
                kind === 'prism_shard' ||
                kind === 'butterfly_dust';
              if (excess > 0 && isSecondaryMote) {
                excess--;
                continue;
              }
              pruned.push(nextAlive[i]);
            }
            cfLyricFx.particles = pruned.length > CF_MAX_PARTICLES ? pruned.slice(pruned.length - CF_MAX_PARTICLES) : pruned;
          } else {
            cfLyricFx.particles = nextAlive;
          }
          ctx.restore();

          if (cfLyricFx.particles.length) {
            cfLyricFx.rafId = requestAnimationFrame(step);
          } else {
            cfLyricFx.rafId = 0;
            cfLyricFx.lastTs = 0;
          }
        };
        cfLyricFx.rafId = requestAnimationFrame(step);
      }

      const cfWordExitState = {
        lineKey: '',
        lineStart: 0,
        lineEnd: 0,
        lastTime: null,
        wordTimes: [],
        fired: []
      };

      const _cfSegmenters = {};
      function getCfSegmenter(lang) {
        if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') return null;
        if (!_cfSegmenters[lang]) {
          try { _cfSegmenters[lang] = new Intl.Segmenter(lang, { granularity: 'word' }); } catch { _cfSegmenters[lang] = null; }
        }
        return _cfSegmenters[lang];
      }

      // Smart multilingual tokenizer: Japanese (every word & standalone kana particle), Chinese words, Korean words, English/Latin words
      function tokenizeCoverFlowLyricSmart(text) {
        const clean = String(text || '').trim();
        if (!clean) return [];
        const hasKana = /[\u3040-\u309f\u30a0-\u30ff]/.test(clean);
        const hasHangul = /[\uac00-\ud7af]/.test(clean);
        const hasHan = /[\u4e00-\u9fff]/.test(clean);
        const lang = hasKana ? 'ja' : (hasHangul ? 'ko' : (hasHan ? 'zh-CN' : 'en'));

        const seg = getCfSegmenter(lang);
        if (seg) {
          const out = [];
          for (const part of seg.segment(clean)) {
            const s = part.segment.trim();
            if (!s) continue;
            if (part.isWordLike) {
              out.push(s);
            } else if (hasKana && /[\u3040-\u309f\u30a0-\u30ff]/.test(s)) {
              // Ensure standalone kana particles (は/が/を/に/の/て/で/と etc.) always count as individual triggerable instances
              out.push(s);
            } else if (out.length && /^[.,!?;:…~、。！？'"」』)）]+$/.test(s)) {
              // Attach trailing punctuation to the preceding word rather than creating an empty/punctuation-only particle
              out[out.length - 1] += s;
            }
          }
          if (out.length) return out;
        }

        // Fallback regex tokenizer when Intl.Segmenter is unavailable
        if (hasKana) {
          const m = clean.match(/[\u4e00-\u9fff]+[\u3040-\u309f]*|[\u30a0-\u30ffー]+|[\u3040-\u309f]|[A-Za-z0-9'’\-]+/g);
          if (m && m.length) return m;
        }
        if (hasHan) {
          const m = clean.match(/[\u4e00-\u9fff]{1,2}|[A-Za-z0-9'’\-]+/g);
          if (m && m.length) return m;
        }
        const fallback = clean.split(/\s+/).filter(Boolean);
        return fallback.length ? fallback : [clean];
      }

      const _cfLyricLangCache = new WeakMap();
      function _cfIsPureChineseLine(s) {
        const stripped = String(s || '').replace(/[\s\d.,!?;:'"()（）【】《》—\-~…·、。！？♪]+/g, '');
        return stripped.length > 0 && /[\u4e00-\u9fff]/.test(stripped) && !/[\u3040-\u309f\u30a0-\u30ff\uac00-\ud7afA-Za-z]/.test(stripped);
      }
      function _cfHasForeignScript(s) {
        return /[\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]|[A-Za-z]{2,}/.test(String(s || ''));
      }
      function _cfStripInlineTranslation(raw) {
        let s = String(raw || '').trim();
        if (s.includes('\n')) {
          s = s.split(/\r?\n/).map((part) => part.trim()).find(Boolean) || '';
        }
        if (/\s*[\/|｜]\s*/.test(s)) {
          const parts = s.split(/\s*[\/|｜]\s*/);
          if (parts.length >= 2 && _cfHasForeignScript(parts[0]) && _cfIsPureChineseLine(parts[1])) {
            s = parts[0].trim();
          }
        }
        if (_cfHasForeignScript(s)) {
          s = s.replace(/\s*[（(][\u4e00-\u9fff\s，。！？、…—\-]+[）)]\s*$/, '').trim();
        }
        return s;
      }
      function _cfIsForeignOriginalLine(raw) {
        const s = _cfStripInlineTranslation(raw);
        if (!s) return false;
        // Japanese (kana) or Korean (hangul) is unambiguously foreign even when kanji/hanja appear
        if (/[\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/.test(s)) return true;
        // Latin line counts as foreign original ONLY if it does NOT mix inline Chinese lyrics (e.g. "Baby 你别走")
        return /[A-Za-z]{2,}/.test(s) && !/[\u4e00-\u9fff]/.test(s);
      }
      function _cfIsMixedCnEnLine(raw) {
        const s = _cfStripInlineTranslation(raw);
        if (!s || /[\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/.test(s)) return false;
        return /[A-Za-z]{2,}/.test(s) && /[\u4e00-\u9fff]/.test(s);
      }
      function analyzeCoverFlowLyricsLang(lyrics) {
        if (!Array.isArray(lyrics) || !lyrics.length) return { isAlternatingBilingual: false };
        const cached = _cfLyricLangCache.get(lyrics);
        if (cached && cached.len === lyrics.length) return cached;

        const isMetaCredit = (s) => /^(作词|作曲|编曲|词|曲|演唱|制作人?|混音|录音|母带|和声|吉他|贝斯|鼓|弦乐|监制|发行|出品)\s*[:：]/.test(s);
        const samples = [];
        for (let i = 0; i < lyrics.length && samples.length < 48; i++) {
          const t = String(lyrics[i]?.text || '').trim();
          if (!t || isMetaCredit(t)) continue;
          samples.push({ idx: i, time: Number(lyrics[i]?.time || 0), text: t });
        }
        let foreignLines = 0;
        let pureCnLines = 0;
        let mixedCnEnLines = 0;
        let pairedTransCount = 0;
        let consecutiveCnPairs = 0;
        for (let i = 0; i < samples.length; i++) {
          const cur = samples[i];
          if (_cfIsForeignOriginalLine(cur.text)) {
            foreignLines++;
          } else if (_cfIsMixedCnEnLine(cur.text)) {
            // Skip line 0 title/artist credit like "Rush Over Me (奔向我) - 七头狮子"
            if (i > 0) mixedCnEnLines++;
          } else if (_cfIsPureChineseLine(cur.text)) {
            pureCnLines++;
            const prev = i > 0 ? samples[i - 1] : null;
            const next = i + 1 < samples.length ? samples[i + 1] : null;
            if (prev && _cfIsPureChineseLine(prev.text)) consecutiveCnPairs++;
            if (
              prev &&
              _cfIsForeignOriginalLine(prev.text) &&
              Math.abs(cur.time - prev.time) <= 2.5 &&
              (!next || _cfIsForeignOriginalLine(next.text))
            ) {
              pairedTransCount++;
            }
          }
        }
        const isAlternatingBilingual =
          foreignLines >= 4 &&
          pureCnLines >= 2 &&
          mixedCnEnLines === 0 &&
          consecutiveCnPairs <= 1 &&
          (pairedTransCount / pureCnLines) >= 0.75;
        const meta = { len: lyrics.length, isAlternatingBilingual };
        _cfLyricLangCache.set(lyrics, meta);
        return meta;
      }
      function isCoverFlowTranslationLine(lyrics, k) {
        if (!Array.isArray(lyrics) || k <= 0 || k >= lyrics.length) return false;
        const curText = String(lyrics[k]?.text || '').trim();
        if (!curText || !_cfIsPureChineseLine(curText)) return false;
        const curTime = Number(lyrics[k]?.time || 0);
        // 1. Same or near-identical timestamp (<= 0.65s) right after a foreign original line
        for (let back = k - 1; back >= Math.max(0, k - 2); back--) {
          const dt = Math.abs(curTime - Number(lyrics[back]?.time || 0));
          if (dt > 0.65) break;
          if (_cfIsForeignOriginalLine(lyrics[back]?.text)) return true;
        }
        // 2. Strict alternating foreign <-> Chinese translation track (zero mixed CN+EN C-pop lines)
        const meta = analyzeCoverFlowLyricsLang(lyrics);
        if (meta.isAlternatingBilingual) {
          const prevText = String(lyrics[k - 1]?.text || '').trim();
          const dtPrev = Math.abs(curTime - Number(lyrics[k - 1]?.time || 0));
          if (_cfIsForeignOriginalLine(prevText) && dtPrev <= 2.5) return true;
        }
        return false;
      }

      function stripCoverFlowLyricTranslation(rawText, lyrics, activeIdx) {
        let idx = activeIdx;
        const baseTime = Number(lyrics[idx]?.time || 0);
        // 1. Walk back across duplicate or near-identical timestamps (<= 0.65s) to pick the primary original line
        while (idx > 0 && Math.abs(Number(lyrics[idx - 1]?.time || 0) - baseTime) <= 0.65) {
          idx -= 1;
        }
        // 2. If still on a verified interleaved Chinese translation line, step back to its paired foreign original line
        if (isCoverFlowTranslationLine(lyrics, idx)) {
          for (let back = idx - 1; back >= Math.max(0, idx - 2); back--) {
            if (_cfIsForeignOriginalLine(lyrics[back]?.text)) {
              idx = back;
              break;
            }
          }
        }
        // 3. Strip multi-line, slash/pipe bilingual, or trailing parenthesized Chinese translations
        const text = _cfStripInlineTranslation(lyrics[idx]?.text);
        return { idx, text };
      }

      function pushCoverFlowLyricParticle(mode, seed, ageOffset = 0) {
        if (mode === 'falling_star') {
          const dirSign = Math.random() < 0.5 ? -1 : 1;
          const diagAng = (0.18 + Math.random() * 0.66) * dirSign; // random angled diagonal trajectory
          const initSpd = 90 + Math.random() * 125;
          cfLyricFx.particles.push({
            kind: 'falling_star',
            text: seed.text,
            x: seed.x,
            y: seed.y,
            vx: Math.sin(diagAng) * initSpd,
            vy: Math.cos(diagAng) * initSpd * 0.55 + 24,
            driftAx: Math.sin(diagAng) * (75 + Math.random() * 135),
            fontSize: seed.fontSize,
            age: ageOffset
          });
        } else if (mode === 'sakura') {
          cfLyricFx.particles.push({
            kind: 'sakura_bloom',
            text: seed.text,
            x: seed.x,
            y: seed.y,
            fontSize: seed.fontSize,
            rot: Math.random() * Math.PI * 2,
            seed: Math.random() * 6.28,
            age: ageOffset
          });
        } else if (mode === 'frost') {
          cfLyricFx.particles.push({
            kind: 'frost_flake',
            text: seed.text,
            x: seed.x,
            y: seed.y,
            fontSize: seed.fontSize,
            rot: Math.random() * Math.PI * 2,
            seed: Math.random() * 6.28,
            age: ageOffset
          });
        } else if (mode === 'ember') {
          cfLyricFx.particles.push({
            kind: 'ember_core',
            text: seed.text,
            x: seed.x,
            y: seed.y,
            fontSize: seed.fontSize,
            seed: Math.random() * 6.28,
            age: ageOffset
          });
        } else if (mode === 'ink') {
          const lobeTones = [
            ['rgba(56, 128, 152, 0.78)', 'rgba(94, 186, 198, 0.42)', 'rgba(186, 230, 253, 0.18)'],
            ['rgba(45, 108, 134, 0.72)', 'rgba(110, 212, 206, 0.38)', 'rgba(204, 251, 241, 0.16)'],
            ['rgba(71, 148, 174, 0.66)', 'rgba(153, 246, 228, 0.32)', 'rgba(224, 242, 254, 0.14)']
          ];
          const lobes = [];
          for (let l = 0; l < 5; l++) {
            const ang = (l / 5) * Math.PI * 2 + (Math.random() - 0.5) * 0.7;
            const dist = l === 0 ? 0 : (6 + Math.random() * 14);
            const tone = lobeTones[l % lobeTones.length];
            lobes.push({
              ox: Math.cos(ang) * dist,
              oy: Math.sin(ang) * dist * 0.72,
              maxR: l === 0 ? (28 + Math.random() * 8) : (18 + Math.random() * 14),
              sx: 0.92 + Math.random() * 0.45,
              sy: 0.68 + Math.random() * 0.36,
              rot: (Math.random() - 0.5) * 1.4,
              weight: l === 0 ? 0.92 : (0.55 + Math.random() * 0.32),
              c0: tone[0],
              c1: tone[1],
              c2: tone[2]
            });
          }
          cfLyricFx.particles.push({
            kind: 'ink_drop',
            text: seed.text,
            x: seed.x,
            y: seed.y,
            fontSize: seed.fontSize,
            rot: (Math.random() - 0.5) * 0.6,
            lobes,
            ringsSpawned: false,
            age: ageOffset
          });
        } else if (mode === 'prism') {
          cfLyricFx.particles.push({
            kind: 'prism_split',
            text: seed.text,
            x: seed.x,
            y: seed.y,
            fontSize: seed.fontSize,
            raySpawned: false,
            age: ageOffset
          });
        } else if (mode === 'butterfly') {
          cfLyricFx.particles.push({
            kind: 'butterfly_morph',
            text: seed.text,
            x: seed.x,
            y: seed.y,
            fontSize: seed.fontSize,
            age: ageOffset
          });
        }
      }

      function spawnCoverFlowWordElementFx(wordEl, mode, cfRect, baseFs) {
        if (!wordEl || !cfRect) return;
        const r = wordEl.getBoundingClientRect();
        const text = (wordEl.textContent || '').trim();
        const x = r.left - cfRect.left + r.width / 2;
        const y = r.top - cfRect.top + r.height / 2;
        if (!text || y <= 0 || y >= cfRect.height * 0.5) return;
        wordEl.classList.add('cf-word-exited');
        pushCoverFlowLyricParticle(mode, { text, x, y, fontSize: baseFs }, 0);
        startCoverFlowLyricFxLoop();
      }

      function syncCoverFlowWordExitFx(effectiveTime, isSeek = false) {
        const mode = state.diy.cfLyricFx || 'none';
        if (mode === 'none') {
          clearCoverFlowExitedWordClasses();
          cfWordExitState.lastTime = effectiveTime;
          return;
        }
        if (!cfWordExitState.wordTimes.length) {
          cfWordExitState.lastTime = effectiveTime;
          return;
        }
        const cfEl = $('lib-coverflow');
        const lineEl = $('cf-live-lyric-line');
        if (!cfEl || !lineEl) return;

        const prevTime = cfWordExitState.lastTime;
        const soughtBackward = prevTime !== null && effectiveTime < prevTime - 0.18;
        const jumpedForward = prevTime === null || isSeek || (effectiveTime - prevTime > 0.9);
        const wordEls = lineEl.querySelectorAll('.stage-word');
        if (!wordEls.length) {
          cfWordExitState.lastTime = effectiveTime;
          return;
        }

        // Always restore exited words when seeking backwards (even while paused)
        if (soughtBackward || isSeek) {
          for (let i = 0; i < cfWordExitState.wordTimes.length && i < wordEls.length; i++) {
            if (effectiveTime < cfWordExitState.wordTimes[i]) {
              cfWordExitState.fired[i] = false;
              wordEls[i].classList.remove('cf-word-exited');
            }
          }
        }

        cfWordExitState.lastTime = effectiveTime;
        if (!state.isPlaying || cfEl.classList.contains('hidden') || document.hidden || isNowPlayingOpen() || cfState.ribbonInspecting || cfState.ribbonInspectClosing) return;
        if (state.activeView !== 'library' || state.libViewMode !== 'coverflow') return;

        // Avoid exploding an entire sentence simultaneously after a forward seek or returning mid-line
        if (jumpedForward) {
          for (let i = 0; i < cfWordExitState.wordTimes.length && i < wordEls.length; i++) {
            if (effectiveTime >= cfWordExitState.wordTimes[i]) {
              cfWordExitState.fired[i] = true;
            }
          }
          return;
        }

        let cfRect = null;
        let baseFs = 17;
        for (let i = 0; i < cfWordExitState.wordTimes.length && i < wordEls.length; i++) {
          if (cfWordExitState.fired[i]) continue;
          if (effectiveTime >= cfWordExitState.wordTimes[i]) {
            if (!cfRect) {
              cfRect = cfEl.getBoundingClientRect();
              if (cfRect.width < 10 || cfRect.height < 10) return;
              baseFs = Math.max(12, Math.min(22, parseFloat(window.getComputedStyle(lineEl).fontSize) || 17));
            }
            cfWordExitState.fired[i] = true;
            spawnCoverFlowWordElementFx(wordEls[i], mode, cfRect, baseFs);
          }
        }
      }

      function triggerCoverFlowLyricFxFromDOM(modeOverride = '') {
        const mode = modeOverride || state.diy.cfLyricFx || 'none';
        if (mode === 'none' || cfState.ribbonInspecting || cfState.ribbonInspectClosing) return;
        const cfEl = $('lib-coverflow');
        const lineEl = $('cf-live-lyric-line');
        if (!cfEl || cfEl.classList.contains('hidden') || !lineEl) return;
        const cfRect = cfEl.getBoundingClientRect();
        if (cfRect.width < 10 || cfRect.height < 10) return;

        const wordEls = Array.from(lineEl.querySelectorAll('.stage-word'));
        let seeds = [];
        if (wordEls.length) {
          const baseFs = Math.max(12, Math.min(22, parseFloat(window.getComputedStyle(lineEl).fontSize) || 17));
          seeds = wordEls.slice(0, 32).map((el) => {
            const r = el.getBoundingClientRect();
            return {
              text: el.textContent || '',
              x: r.left - cfRect.left + r.width / 2,
              y: r.top - cfRect.top + r.height / 2,
              fontSize: baseFs
            };
          }).filter((s) => s.text && s.y > 0 && s.y < cfRect.height * 0.5);
        }
        // Fallback preview seeds when user clicks "Preview" while no lyric is currently showing
        if (!seeds.length && modeOverride) {
          const sampleWords = ['FENG', 'MUSIC', '✦', '旋律', '星光'];
          const startX = cfRect.width * 0.24;
          const stepX = (cfRect.width * 0.52) / Math.max(1, sampleWords.length - 1);
          const yPos = Math.min(72, cfRect.height * 0.14);
          seeds = sampleWords.map((w, idx) => ({
            text: w,
            x: startX + idx * stepX,
            y: yPos,
            fontSize: 18
          }));
        }
        if (!seeds.length) return;

        seeds.forEach((s, idx) => {
          const staggerDelay = -idx * (modeOverride ? 0.14 : 0.06);
          pushCoverFlowLyricParticle(mode, s, staggerDelay);
        });
        startCoverFlowLyricFxLoop();
      }

      function syncCoverFlowDiySheetUI() {
        const wStyle = state.diy.cfWheelStyle || 'classic';
        const lFx = state.diy.cfLyricFx || 'none';
        const landStyle = state.diy.cfLandscapeCoverStyle || 'coverflow';
        document.querySelectorAll('[data-cf-wheel-style]').forEach((btn) => {
          btn.classList.toggle('is-selected', btn.dataset.cfWheelStyle === wStyle);
        });
        document.querySelectorAll('[data-cf-lyric-fx]').forEach((btn) => {
          btn.classList.toggle('is-selected', btn.dataset.cfLyricFx === lFx);
        });
        document.querySelectorAll('[data-cf-land-style]').forEach((btn) => {
          btn.classList.toggle('is-selected', btn.dataset.cfLandStyle === landStyle);
        });
        const customPanel = $('cf-custom-wheel-panel');
        if (customPanel) customPanel.classList.toggle('hidden', wStyle !== 'custom');
        const customStatus = $('cf-wheel-custom-status');
        const clearBtn = $('btn-cf-wheel-clear');
        if (customStatus) {
          customStatus.textContent = _cfCustomWheelDataUrl
            ? `已载入自定义贴图（约 ${Math.max(1, Math.round((_cfCustomWheelDataUrl.length * 0.75) / 1024))} KB）`
            : '支持透明 PNG / WebP（自动缩放优化）';
        }
        if (clearBtn) clearBtn.classList.toggle('hidden', !_cfCustomWheelDataUrl);
        const tintBtn = $('btn-cf-wheel-tint-toggle');
        if (tintBtn) {
          const tintOn = state.diy.cfWheelCustomTint !== false;
          tintBtn.classList.toggle('bg-sky-400/25', tintOn);
          tintBtn.classList.toggle('border-sky-300/45', tintOn);
          tintBtn.classList.toggle('text-sky-100', tintOn);
          tintBtn.classList.toggle('bg-white/10', !tintOn);
          tintBtn.classList.toggle('border-white/15', !tintOn);
          tintBtn.classList.toggle('text-white/65', !tintOn);
        }
        const boostPill = $('cf-wheel-boost-pill');
        if (boostPill) {
          const boostOn = Boolean(state.diy.cfWheelScrollBoost);
          boostPill.textContent = boostOn ? '已开启' : '已关闭';
          boostPill.classList.toggle('bg-sky-400/25', boostOn);
          boostPill.classList.toggle('text-sky-200', boostOn);
          boostPill.classList.toggle('border-sky-300/45', boostOn);
          boostPill.classList.toggle('bg-white/10', !boostOn);
          boostPill.classList.toggle('text-white/50', !boostOn);
          boostPill.classList.toggle('border-white/15', !boostOn);
        }
        const liveMotionPill = $('cf-live-motion-pill');
        if (liveMotionPill) {
          const onMotion = state.diy.cfLiveMotionCover !== false;
          liveMotionPill.textContent = onMotion ? '已开启' : '已关闭';
          liveMotionPill.classList.toggle('bg-sky-400/25', onMotion);
          liveMotionPill.classList.toggle('text-sky-200', onMotion);
          liveMotionPill.classList.toggle('border-sky-300/45', onMotion);
          liveMotionPill.classList.toggle('bg-white/10', !onMotion);
          liveMotionPill.classList.toggle('text-white/50', !onMotion);
          liveMotionPill.classList.toggle('border-white/15', !onMotion);
        }
        const shimmerPill = $('cf-ribbon-shimmer-pill');
        if (shimmerPill) {
          const onShimmer = state.diy.cfRibbonPixelShimmer !== false;
          shimmerPill.textContent = onShimmer ? '已开启' : '已关闭';
          shimmerPill.classList.toggle('bg-sky-400/25', onShimmer);
          shimmerPill.classList.toggle('text-sky-200', onShimmer);
          shimmerPill.classList.toggle('border-sky-300/45', onShimmer);
          shimmerPill.classList.toggle('bg-white/10', !onShimmer);
          shimmerPill.classList.toggle('text-white/50', !onShimmer);
          shimmerPill.classList.toggle('border-white/15', !onShimmer);
        }
      }

      // 3) Large-Library Quick Jump Index (A-Z Chinese Pinyin via Intl.Collator / Decade / Source)
      const _cfZhCollator = (typeof Intl !== 'undefined' && typeof Intl.Collator === 'function')
        ? new Intl.Collator('zh-CN')
        : null;
      const _CF_PINYIN_ANCHORS = [
        ['A', '阿'], ['B', '芭'], ['C', '擦'], ['D', '搭'], ['E', '蛾'],
        ['F', '发'], ['G', '噶'], ['H', '哈'], ['J', '击'], ['K', '喀'],
        ['L', '拉'], ['M', '妈'], ['N', '拿'], ['O', '哦'], ['P', '啪'],
        ['Q', '期'], ['R', '然'], ['S', '撒'], ['T', '塌'], ['W', '挖'],
        ['X', '昔'], ['Y', '压'], ['Z', '匝']
      ];
      function getCoverFlowInitialBucket(label) {
        const s = String(label || '').trim().replace(/^[\s"'`「『（(【\[《〈·•\-_]+/, '');
        if (!s) return '#';
        const ch = Array.from(s)[0];
        if (/[A-Za-z]/.test(ch)) return ch.toUpperCase();
        if (/[\u4e00-\u9fff]/.test(ch) && _cfZhCollator) {
          for (let i = _CF_PINYIN_ANCHORS.length - 1; i >= 0; i--) {
            if (_cfZhCollator.compare(ch, _CF_PINYIN_ANCHORS[i][1]) >= 0) {
              return _CF_PINYIN_ANCHORS[i][0];
            }
          }
        }
        return '#';
      }
      function getCoverFlowItemMetaForIndex(item, trackById) {
        const tids = Array.isArray(item?.trackIds) && item.trackIds.length
          ? item.trackIds
          : (item?.trackId ? [item.trackId] : []);
        const trk = tids.length ? trackById.get(tids[0]) : null;
        let yearNum = 0;
        const parseYr = (raw) => {
          const ym = String(raw || '').trim().match(/(19\d{2}|20\d{2})/);
          return ym ? parseInt(ym[1], 10) : 0;
        };
        yearNum = parseYr(trk?.year || item?.year);
        if (!yearNum && tids.length > 1) {
          for (let k = 1; k < Math.min(tids.length, 16); k++) {
            const t2 = trackById.get(tids[k]);
            const y2 = parseYr(t2?.year);
            if (y2 >= 1950) { yearNum = y2; break; }
          }
        }
        let srcKey = 'local';
        let srcLabel = '本地曲库';
        if (trk && hasOnlineSources() && typeof OnlineBridge.getTrackIndexSourceMeta === 'function') {
          const sm = OnlineBridge.getTrackIndexSourceMeta(trk);
          if (sm) { srcKey = sm.srcKey; srcLabel = sm.srcLabel; }
        }
        return { yearNum, srcKey, srcLabel };
      }
      const cfIndexState = { mode: 'alpha', target: 'coverflow', eventsBound: false, lastKey: '', lastCursor: 0, yearHydrating: false, yearProgressText: '' };

      function getCanvasIndexableItems() {
        const { kind } = getCanvasSearchTabConfig();
        const seenKeys = new Set();
        const out = [];
        for (let i = 0; i < canvas2D.items.length; i++) {
          const it = canvas2D.items[i];
          const card = it?.card;
          if (!card || card.kind !== kind) continue;
          if (seenKeys.has(card.key)) continue;
          seenKeys.add(card.key);
          out.push({
            title: card.title || card.name || '',
            name: card.name || card.title || '',
            trackId: card.trackId || '',
            trackIds: Array.isArray(card.trackIds) ? card.trackIds : (card.trackId ? [card.trackId] : []),
            year: card.year || '',
            card,
            canvasItem: it
          });
        }
        return out;
      }

      function renderCoverFlowIndexSheet(mode = cfIndexState.mode, allowHydration = true) {
        cfIndexState.mode = ['alpha', 'year', 'source'].includes(mode) ? mode : 'alpha';
        document.querySelectorAll('[data-cf-idx-mode]').forEach((btn) => {
          btn.classList.toggle('is-active', btn.dataset.cfIdxMode === cfIndexState.mode);
        });
        const isCanvasTarget = cfIndexState.target === 'canvas';
        const items = isCanvasTarget ? getCanvasIndexableItems() : (cfState.items || []);
        const subEl = $('cf-index-sub');
        const bodyEl = $('cf-index-body');
        if (!bodyEl) return;
        const tabLabelMap = { songs: '歌曲', albums: '专辑', artists: '歌手', playlists: '歌单' };
        const activeTab = isCanvasTarget ? (state.libTab || 'songs') : getActiveCoverFlowTab();
        const tabName = tabLabelMap[activeTab] || '条目';
        if (subEl) {
          const extra = cfIndexState.mode === 'year' && cfIndexState.yearProgressText ? ` · ${cfIndexState.yearProgressText}` : '';
          subEl.textContent = `当前共 ${items.length} 项${tabName} · 重复点击同分组可循环跳至下一处${extra}`;
        }
        if (!items.length) {
          bodyEl.innerHTML = `<div class="text-center text-xs text-white/45 py-8">当前列表暂无可索引的${tabName}</div>`;
          bodyEl._cfGroups = new Map();
          bodyEl._cfIndexItems = [];
          return;
        }

        const trackById = new Map(state.tracks.map((t) => [t.id, t]));
        const groups = new Map();
        const pushBucket = (key, label, idx) => {
          if (!groups.has(key)) groups.set(key, { key, label, indices: [] });
          groups.get(key).indices.push(idx);
        };

        if (cfIndexState.mode === 'alpha') {
          const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'];
          for (let i = 0; i < items.length; i++) {
            const name = items[i]?.title || items[i]?.name || '';
            const b = getCoverFlowInitialBucket(name);
            pushBucket(b, b, i);
          }
          bodyEl.innerHTML = `<div class="grid grid-cols-7 gap-1.5 pt-1">${letters.map((lt) => {
            const g = groups.get(lt);
            const cnt = g ? g.indices.length : 0;
            return `<button type="button" class="cf-idx-chip" data-cf-jump-key="${lt}" ${cnt ? '' : 'disabled'}><span>${lt}</span><span class="cf-idx-cnt">${cnt || '·'}</span></button>`;
          }).join('')}</div>`;
        } else if (cfIndexState.mode === 'year') {
          const missingYearTracks = [];
          const seenMissing = new Set();
          for (let i = 0; i < items.length; i++) {
            const { yearNum } = getCoverFlowItemMetaForIndex(items[i], trackById);
            if (yearNum >= 1950) {
              const decade = Math.floor(yearNum / 10) * 10;
              pushBucket(`y_${decade}`, `${decade}s`, i);
            } else {
              pushBucket('y_unknown', '未知年代', i);
              const tid = items[i]?.trackId || (Array.isArray(items[i]?.trackIds) ? items[i].trackIds[0] : '');
              const trk = tid ? trackById.get(tid) : null;
              if (hasOnlineSources() && trk && !trk.year && !trk._yearChecked && (isCloudSourceTrack(trk) || trk.isRemote) && !seenMissing.has(trk.id)) {
                seenMissing.add(trk.id);
                missingYearTracks.push(trk);
              }
            }
          }
          const ordered = [...groups.values()].sort((a, b) => {
            if (a.key === 'y_unknown') return 1;
            if (b.key === 'y_unknown') return -1;
            return b.key.localeCompare(a.key);
          });
          const statusBanner = cfIndexState.yearHydrating && cfIndexState.yearProgressText
            ? `<div class="mb-2 px-3 py-1.5 rounded-xl bg-sky-400/[0.12] border border-sky-300/25 text-[11px] text-sky-200 flex items-center justify-between"><span>${escapeHtml(cfIndexState.yearProgressText)}</span><span class="opacity-65">自动缓存</span></div>`
            : '';
          bodyEl.innerHTML = `${statusBanner}<div class="grid grid-cols-3 gap-2 pt-1">${ordered.map((g) => `
            <button type="button" class="cf-idx-chip !min-h-[54px] px-3" data-cf-jump-key="${escapeHtml(g.key)}">
              <span>${escapeHtml(g.label)}</span>
              <span class="cf-idx-cnt">${g.indices.length} 项</span>
            </button>`).join('')}</div>`;
          if (allowHydration && hasOnlineSources() && missingYearTracks.length && !cfIndexState.yearHydrating && typeof OnlineBridge.hydrateMissingTrackYears === 'function') {
            cfIndexState.yearHydrating = true;
            cfIndexState.yearProgressText = `正在补全在线曲库年份 0/${missingYearTracks.length}...`;
            if (subEl) subEl.textContent = `当前共 ${items.length} 项${tabName} · ${cfIndexState.yearProgressText}`;
            let lastUiTick = 0;
            OnlineBridge.hydrateMissingTrackYears(missingYearTracks, (done, tot) => {
              cfIndexState.yearProgressText = `正在补全在线曲库年份 ${done}/${tot}...`;
              const now = Date.now();
              if (now - lastUiTick > 380 || done >= tot) {
                lastUiTick = now;
                const sheetEl = $('sheet-cf-index');
                if (sheetEl && !sheetEl.classList.contains('translate-y-[115%]') && cfIndexState.mode === 'year') {
                  renderCoverFlowIndexSheet('year', false);
                }
              }
            }).catch(() => {}).finally(() => {
              cfIndexState.yearHydrating = false;
              cfIndexState.yearProgressText = '';
              const sheetEl = $('sheet-cf-index');
              if (sheetEl && !sheetEl.classList.contains('translate-y-[115%]') && cfIndexState.mode === 'year') {
                renderCoverFlowIndexSheet('year', false);
              }
            });
          }
        } else {
          for (let i = 0; i < items.length; i++) {
            const { srcKey, srcLabel } = getCoverFlowItemMetaForIndex(items[i], trackById);
            pushBucket(`s_${srcKey}`, srcLabel, i);
          }
          const ordered = [...groups.values()].sort((a, b) => b.indices.length - a.indices.length);
          bodyEl.innerHTML = `<div class="grid grid-cols-2 gap-2 pt-1">${ordered.map((g) => `
            <button type="button" class="cf-idx-chip !min-h-[56px] !flex-row !justify-between px-4" data-cf-jump-key="${escapeHtml(g.key)}">
              <span class="text-xs font-semibold truncate">${escapeHtml(g.label)}</span>
              <span class="text-[11px] font-bold text-sky-300 tabular-nums shrink-0 ml-2">${g.indices.length}</span>
            </button>`).join('')}</div>`;
        }

        bodyEl._cfGroups = groups;
        bodyEl._cfIndexItems = items;
      }

      function bindQuickJumpIndexSheetOnce() {
        if (cfIndexState.eventsBound) return;
        cfIndexState.eventsBound = true;
        on('btn-cf-index-close', () => closeAllBottomSheets());
        document.querySelectorAll('[data-cf-idx-mode]').forEach((btn) => {
          btn.addEventListener('click', () => {
            cfIndexState.lastKey = '';
            cfIndexState.lastCursor = 0;
            renderCoverFlowIndexSheet(btn.dataset.cfIdxMode || 'alpha');
          });
        });
        const cfIdxBody = $('cf-index-body');
        if (cfIdxBody) {
          cfIdxBody.addEventListener('click', (e) => {
            const chip = e.target.closest('[data-cf-jump-key]');
            if (!chip || chip.disabled) return;
            const key = chip.dataset.cfJumpKey;
            const groups = cfIdxBody._cfGroups;
            const g = groups ? groups.get(key) : null;
            if (!g || !g.indices.length) return;
            const isCanvasTarget = cfIndexState.target === 'canvas';
            const fullKey = `${cfIndexState.target}:${cfIndexState.mode}:${key}`;
            let pickPos = 0;
            if (cfIndexState.lastKey === fullKey) {
              pickPos = (cfIndexState.lastCursor + 1) % g.indices.length;
            } else if (!isCanvasTarget) {
              const curIdx = Math.round(cfState.pos);
              const nextAhead = g.indices.findIndex((ix) => ix >= curIdx);
              pickPos = nextAhead >= 0 ? nextAhead : 0;
            }
            cfIndexState.lastKey = fullKey;
            cfIndexState.lastCursor = pickPos;
            const targetIdx = g.indices[pickPos];
            closeAllBottomSheets();
            if (isCanvasTarget) {
              const idxItems = cfIdxBody._cfIndexItems || [];
              const targetEntry = idxItems[targetIdx];
              if (targetEntry && targetEntry.card && targetEntry.canvasItem) {
                canvasSearchState.locatedKey = targetEntry.card.key;
                refreshCanvasLocatedHighlight();
                panCanvasToItem(targetEntry.canvasItem);
                showToast(`${g.label}（${pickPos + 1}/${g.indices.length}）· ${targetEntry.title || targetEntry.name || ''}`);
                cfHaptic(8);
              }
            } else {
              animateCoverFlowTo(targetIdx);
              const targetItem = cfState.items[targetIdx];
              showCoverFlowScrubHud(`${g.label}（${pickPos + 1}/${g.indices.length}）· ${targetItem?.title || targetItem?.name || ''}`);
              cfHaptic(8);
            }
          });
        }
      }

      function openCoverFlowIndexSheet(mode = '') {
        bindQuickJumpIndexSheetOnce();
        if (cfIndexState.target !== 'coverflow') {
          cfIndexState.target = 'coverflow';
          cfIndexState.lastKey = '';
          cfIndexState.lastCursor = 0;
        }
        closeCoverFlowSearch();
        closeCoverFlowRadialFans();
        renderCoverFlowIndexSheet(mode || cfIndexState.mode || 'alpha');
        openBottomSheet('sheet-cf-index');
      }

      function openCanvasIndexSheet(mode = '') {
        bindQuickJumpIndexSheetOnce();
        if (cfIndexState.target !== 'canvas') {
          cfIndexState.target = 'canvas';
          cfIndexState.lastKey = '';
          cfIndexState.lastCursor = 0;
        }
        const cap = $('canvas-search-capsule');
        const input = $('canvas-search-input');
        canvasSearchState.open = false;
        if (cap) cap.classList.remove('is-open');
        if (input) { try { input.blur(); } catch {} }
        if (!canvas2D.items.length) renderCanvas();
        renderCoverFlowIndexSheet(mode || cfIndexState.mode || 'alpha');
        openBottomSheet('sheet-cf-index');
      }

      function openCoverFlowDiySheet() {
        if ((state.diy.cfWheelStyle || 'classic') === 'custom' && !_cfCustomWheelLoaded) {
          loadCustomWheelPlateOnce().then(() => { syncCoverFlowDiySheetUI(); syncCoverFlowWheelFx(); });
        }
        syncCoverFlowDiySheetUI();
        openBottomSheet('sheet-cf-diy');
      }

      function updateCoverFlowLiveLyric(force = false) {
        const barEl = $('cf-live-lyric-bar');
        const lineEl = $('cf-live-lyric-line');
        if (!barEl || !lineEl) return;

        const hasTrack = Boolean(state.currentTrackId);
        const lyrics = hasTrack && Array.isArray(state.parsedLyrics) ? state.parsedLyrics : [];
        if (!lyrics.length) {
          barEl.classList.add('is-empty');
          if (lastCfLiveLyricKey !== '') {
            lastCfLiveLyricKey = '';
            lineEl.innerHTML = '';
            lineEl.classList.remove('is-long', 'is-xlong');
          }
          return;
        }

        const rawIdx = state.activeLyricIdx >= 0 ? Math.min(state.activeLyricIdx, lyrics.length - 1) : 0;
        const resolved = stripCoverFlowLyricTranslation(lyrics[rawIdx]?.text, lyrics, rawIdx);
        const idx = resolved.idx;
        const baseTime = Number(lyrics[idx]?.time || 0);
        const text = resolved.text;
        if (!text) {
          barEl.classList.add('is-empty');
          cfWordExitState.wordTimes = [];
          cfWordExitState.fired = [];
          return;
        }
        barEl.classList.remove('is-empty');

        const nextKey = `${state.currentTrackId}|${idx}|${text}`;
        if (!force && nextKey === lastCfLiveLyricKey) return;

        // Flush only any unfired trailing words on natural line advance (skip on big seek jumps)
        const cfRoot = $('lib-coverflow');
        const offsetNow = state.lyricOffsets[state.currentTrackId] || 0;
        const effectiveNow = (audio.currentTime || 0) + offsetNow;
        if (
          lastCfLiveLyricKey &&
          lastCfLiveLyricKey !== nextKey &&
          (state.diy.cfLyricFx || 'none') !== 'none' &&
          !cfState.ribbonInspecting &&
          !cfState.ribbonInspectClosing &&
          cfRoot &&
          !cfRoot.classList.contains('hidden') &&
          !document.hidden &&
          !isNowPlayingOpen() &&
          Math.abs(effectiveNow - cfWordExitState.lineEnd) <= 1.2
        ) {
          const prevWords = lineEl.querySelectorAll('.stage-word');
          const cfRect = cfRoot.getBoundingClientRect();
          const prevFs = Math.max(12, Math.min(22, parseFloat(window.getComputedStyle(lineEl).fontSize) || 17));
          for (let i = 0; i < prevWords.length; i++) {
            if (!cfWordExitState.fired[i]) {
              cfWordExitState.fired[i] = true;
              spawnCoverFlowWordElementFx(prevWords[i], state.diy.cfLyricFx, cfRect, prevFs);
            }
          }
        }
        lastCfLiveLyricKey = nextKey;

        // Auto-scale typography for long / 2-line lyrics so they never clip or touch the album cover
        const visualLen = Array.from(text).reduce((acc, ch) => acc + (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(ch) ? 1.65 : 1), 0);
        lineEl.classList.toggle('is-long', visualLen > 24 && visualLen <= 42);
        lineEl.classList.toggle('is-xlong', visualLen > 42);

        // Prefer real YRC/QRC/KRC/ELRC per-word timestamps when present; fall back gracefully to smart visual-length estimate
        const rawWords = Array.isArray(lyrics[idx]?.words) && lyrics[idx].words.length ? lyrics[idx].words : null;
        let groupedRealWords = null;
        if (rawWords) {
          const cleaned = rawWords
            .map((w) => ({ text: String(w.text || '').trim(), start: Number(w.start) || baseTime, end: Number(w.end) || (Number(w.start) || baseTime) + 0.12 }))
            .filter((w) => w.text);
          if (cleaned.length) {
            // Attach standalone trailing punctuation to preceding token
            const merged = [];
            for (const w of cleaned) {
              if (merged.length && /^[.,!?;:…~、。！？'"」』)）]+$/.test(w.text)) {
                merged[merged.length - 1].text += w.text;
                merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, w.end);
              } else {
                merged.push({ ...w });
              }
            }
            // Keep long lines crisp & GPU-safe by pairing adjacent single characters when > 20 timed units
            if (merged.length > 20) {
              const compact = [];
              for (let i = 0; i < merged.length; i++) {
                const cur = merged[i];
                const nxt = merged[i + 1];
                if (nxt && cur.text.length === 1 && nxt.text.length === 1 && /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(cur.text) && /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(nxt.text)) {
                  compact.push({ text: cur.text + nxt.text, start: cur.start, end: Math.max(cur.end, nxt.end) });
                  i++;
                } else {
                  compact.push(cur);
                }
              }
              groupedRealWords = compact;
            } else {
              groupedRealWords = merged;
            }
          }
        }

        const tokens = groupedRealWords ? groupedRealWords.map((w) => w.text) : tokenizeCoverFlowLyricSmart(text);
        const lastIdx = tokens.length - 1;
        lineEl.innerHTML = tokens.map((tok, i) => {
          const isEm = i === lastIdx || (tokens.length >= 4 && i === Math.floor(tokens.length * 0.6));
          const delay = Math.min(420, i * 68);
          const wy = (i % 2 === 0 ? -1.5 : 2.2);
          return `<span class="stage-word${isEm ? ' stage-word-em' : ''}" style="--wd:${delay}ms;--wy:${wy}px;">${escapeHtml(tok)}</span>`;
        }).join('');

        // Compute per-word exit timestamps across the lyric line duration (skipping duplicate/interleaved translation lines)
        let nextLineTime = 0;
        for (let k = idx + 1; k < lyrics.length; k++) {
          const tNext = Number(lyrics[k]?.time || 0);
          if (tNext <= baseTime + 0.15) continue;
          if (isCoverFlowTranslationLine(lyrics, k)) continue;
          nextLineTime = tNext;
          break;
        }
        const durFallback = Number.isFinite(audio?.duration) && audio.duration > baseTime ? Math.min(audio.duration, baseTime + 4.5) : baseTime + 4.5;
        const explicitEnd = Number(lyrics[idx]?.end || 0);
        const lineEnd = nextLineTime > baseTime ? nextLineTime : (explicitEnd > baseTime ? explicitEnd : durFallback);
        const lineDur = Math.max(0.85, Math.min(10.0, lineEnd - baseTime));
        cfWordExitState.lineKey = nextKey;
        cfWordExitState.lineStart = baseTime;
        cfWordExitState.lineEnd = lineEnd;
        cfWordExitState.lastTime = effectiveNow;
        cfWordExitState.hasRealTimings = Boolean(groupedRealWords);
        if (groupedRealWords) {
          cfWordExitState.wordTimes = groupedRealWords.map((w) => w.end);
        } else {
          const weights = tokens.map((tok) => Math.max(1, Array.from(tok).reduce((acc, ch) => acc + (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(ch) ? 1.6 : 1), 0)));
          const totalW = weights.reduce((a, b) => a + b, 0) || 1;
          let cumW = 0;
          const startRatio = 0.18;
          const spanRatio = 0.76;
          cfWordExitState.wordTimes = weights.map((w) => {
            cumW += w;
            return baseTime + lineDur * (startRatio + spanRatio * (cumW / totalW));
          });
        }
        // Silently pre-mark already elapsed words when entering/seeking mid-line so they don't burst all at once
        cfWordExitState.fired = cfWordExitState.wordTimes.map((wt) => effectiveNow >= wt + 0.15);
        if (typeof syncCoverFlowWordExitDriver === 'function') syncCoverFlowWordExitDriver();
        if (typeof syncRibbonInspectDynamicState === 'function' && cfState.ribbonInspecting) syncRibbonInspectDynamicState();
      }

      let _cfWordExitDriverRaf = 0;
      function syncCoverFlowWordExitDriver() {
        const cfEl = $('lib-coverflow');
        const mode = state.diy.cfLyricFx || 'none';
        const shouldRun = Boolean(
          mode !== 'none' &&
          state.isPlaying &&
          cfWordExitState.wordTimes.length &&
          !cfState.ribbonInspecting &&
          !cfState.ribbonInspectClosing &&
          cfEl &&
          !cfEl.classList.contains('hidden') &&
          state.activeView === 'library' &&
          state.libViewMode === 'coverflow' &&
          !document.hidden &&
          !isNowPlayingOpen()
        );
        if (!shouldRun) {
          if (_cfWordExitDriverRaf) {
            cancelAnimationFrame(_cfWordExitDriverRaf);
            _cfWordExitDriverRaf = 0;
          }
          return;
        }
        if (_cfWordExitDriverRaf) return;
        const tick = () => {
          const root = $('lib-coverflow');
          if (
            (state.diy.cfLyricFx || 'none') === 'none' ||
            !state.isPlaying ||
            !cfWordExitState.wordTimes.length ||
            cfState.ribbonInspecting ||
            cfState.ribbonInspectClosing ||
            !root ||
            root.classList.contains('hidden') ||
            state.activeView !== 'library' ||
            state.libViewMode !== 'coverflow' ||
            document.hidden ||
            isNowPlayingOpen()
          ) {
            _cfWordExitDriverRaf = 0;
            return;
          }
          const off = state.lyricOffsets[state.currentTrackId] || 0;
          syncCoverFlowWordExitFx(getPrecisePlaybackTime() + off, false);
          _cfWordExitDriverRaf = requestAnimationFrame(tick);
        };
        _cfWordExitDriverRaf = requestAnimationFrame(tick);
      }

      function closeCoverFlowRadialFans(exceptId = '') {
        ['cf-fan-topleft', 'cf-fan-left', 'cf-fan-right'].forEach((id) => {
          if (id === exceptId) return;
          const fan = $(id);
          if (!fan) return;
          fan.classList.remove('is-open');
          const trig = fan.querySelector('.cf-fan-trigger');
          if (trig) trig.setAttribute('aria-expanded', 'false');
        });
        if (typeof window.__fengSyncCoverFlowFanArcs === 'function') {
          window.__fengSyncCoverFlowFanArcs();
        }
      }

      function toggleCoverFlowRadialFan(fanId) {
        const fan = $(fanId);
        if (!fan) return;
        const willOpen = !fan.classList.contains('is-open');
        closeCoverFlowRadialFans(willOpen ? fanId : '');
        fan.classList.toggle('is-open', willOpen);
        const trig = fan.querySelector('.cf-fan-trigger');
        if (trig) trig.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        if (typeof window.__fengSyncCoverFlowFanArcs === 'function') {
          window.__fengSyncCoverFlowFanArcs();
        }
        cfHaptic(7);
      }

      function syncCoverFlowNowPlaying() {
        const cfEl = $('lib-coverflow');
        if (!cfEl || cfEl.classList.contains('hidden')) return;
        const playing = Boolean(state.isPlaying);
        const curRaw = state.currentTrackId ? state.tracks.find((t) => t.id === state.currentTrackId) : null;
        const curDisp = curRaw ? getTrackDisplay(curRaw) : null;

        // Sync Portrait Click Wheel plate tempo, Mini Now-Playing Pill & Landscape Radial Fan Playback Orb
        cfEl.classList.toggle('cf-is-playing', Boolean(curDisp && playing));
        const npPill = $('cf-now-pill');
        if (npPill) npPill.classList.toggle('is-playing', Boolean(curDisp && playing));
        const fanLeft = $('cf-fan-left');
        if (fanLeft) fanLeft.classList.toggle('is-playing', Boolean(curDisp && playing));
        const npCover = $('cf-np-cover');
        const fanCover = $('cf-fan-np-cover');
        const nextThumb = getCoverFlowThumbUrl(curDisp?.cover || DEFAULT_APP_COVER);
        if (npCover && npCover.getAttribute('src') !== nextThumb) npCover.setAttribute('src', nextThumb);
        if (fanCover && fanCover.getAttribute('src') !== nextThumb) fanCover.setAttribute('src', nextThumb);
        const npTitle = $('cf-np-title');
        const npArtist = $('cf-np-artist');
        if (npTitle) npTitle.textContent = curDisp ? curDisp.title : '未在播放';
        if (npArtist) npArtist.textContent = curDisp ? (curDisp.artist || 'FENG MUSIC') : '点此打开播放页';

        const toggleIconPair = (playId, pauseId) => {
          const p = $(playId);
          const pa = $(pauseId);
          if (p && pa) {
            p.classList.toggle('hidden', playing);
            pa.classList.toggle('hidden', !playing);
          }
        };
        if (typeof syncCoverFlowGroupFlipPlayingState === 'function' && cfState.groupFlipOpen) {
          syncCoverFlowGroupFlipPlayingState();
        }
        toggleIconPair('cf-center-play-icon', 'cf-center-pause-icon');
        toggleIconPair('cf-fan-play-icon', 'cf-fan-pause-icon');

        const locateBtn = $('btn-cf-tl-locate');
        if (locateBtn) {
          const hasPlayingInList = Boolean(state.currentTrackId && cfState.items.some((it) => isCoverFlowItemPlaying(it)));
          locateBtn.classList.toggle('is-active', hasPlayingInList);
        }

        cfState.pool.forEach((slot) => {
          const idx = Number(slot.el.dataset.cfIdx);
          const item = Number.isFinite(idx) ? cfState.items[idx] : null;
          const active = Boolean(playing && isCoverFlowItemPlaying(item));
          slot.el.classList.toggle('is-playing', active);
        });

        updateCoverFlowLiveLyric();
        if (isCoverFlowRibbonMode()) updateCoverFlowMeta(cfNormalizeIdx(cfState.pos));
        if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover();
        if (typeof syncRibbonInspectDynamicState === 'function' && cfState.ribbonInspecting) syncRibbonInspectDynamicState();
      }

      // 4) Single-Video Live Motion Cover Engine for Centered Playing Card in iPod Music Flow
      const cfMotionCoverState = {
        videoEl: null,
        mountedSlot: null,
        cacheTrackId: '',
        cacheUrl: '',
        cacheFallback: '',
        ownObjectUrl: '',
        reqSeq: 0,
        resolvingTrackId: ''
      };

      function getCoverFlowMotionVideo() {
        if (cfMotionCoverState.videoEl) return cfMotionCoverState.videoEl;
        const v = document.createElement('video');
        v.id = 'cf-live-motion-video';
        v.className = 'cf-sleeve-motion-video';
        v.muted = true;
        v.defaultMuted = true;
        v.playsInline = true;
        v.setAttribute('playsinline', '');
        v.setAttribute('webkit-playsinline', '');
        v.loop = true;
        v.preload = 'metadata';
        v.setAttribute('aria-hidden', 'true');
        cfMotionCoverState.videoEl = v;
        return v;
      }

      function pauseCoverFlowMotionVideo(releaseSrc = false) {
        const v = cfMotionCoverState.videoEl;
        if (!v) return;
        v.classList.remove('is-ready');
        try { if (!v.paused) v.pause(); } catch {}
        if (releaseSrc) {
          v.onloadeddata = null;
          v.onplaying = null;
          v.onerror = null;
          if (v.dataset.cfSrc) {
            v.dataset.cfSrc = '';
            v.removeAttribute('src');
            try { v.load(); } catch {}
          }
          if (v.parentNode) {
            try { v.parentNode.removeChild(v); } catch {}
          }
          cfMotionCoverState.mountedSlot = null;
        }
      }

      function findDeadCenterPlayingCoverFlowSlot() {
        if (!state.currentTrackId || !cfState.items.length || !cfState.pool.length) return null;
        for (let i = 0; i < cfState.pool.length; i++) {
          const slot = cfState.pool[i];
          if (!slot || !slot.el || slot.el.style.display === 'none') continue;
          const idx = Number(slot.el.dataset.cfIdx);
          if (!Number.isFinite(idx) || idx < 0 || idx >= cfState.items.length) continue;
          if (Math.abs(idx - cfState.pos) >= 0.14) continue;
          const item = cfState.items[idx];
          if (isCoverFlowItemPlaying(item)) return slot;
        }
        return null;
      }

      function mountAndPlayCoverFlowMotionVideo(slot, url, fallbackUrl = '') {
        if (!slot || !slot.sleeveEl || !url) {
          pauseCoverFlowMotionVideo(false);
          return;
        }
        const v = getCoverFlowMotionVideo();
        if (v.parentNode !== slot.sleeveEl) {
          slot.sleeveEl.insertBefore(v, slot.sleeveEl.children[1] || null);
          cfMotionCoverState.mountedSlot = slot;
        }
        if (v.dataset.cfSrc !== url) {
          v.classList.remove('is-ready');
          v.dataset.cfSrc = url;
          let fb = fallbackUrl || '';
          const markReady = () => {
            if (v.dataset.cfSrc !== url && v.dataset.cfSrc !== fb) return;
            if (!state.isPlaying || document.hidden || isNowPlayingOpen()) return;
            if (cfState.stageDragging || cfState.wheelScrubbing || cfState.starDragging) return;
            v.classList.add('is-ready');
          };
          v.onloadeddata = markReady;
          v.onplaying = markReady;
          v.onerror = () => {
            if (fb && v.dataset.cfSrc !== fb) {
              const nextFb = fb;
              fb = '';
              v.dataset.cfSrc = nextFb;
              v.src = nextFb;
              v.load();
              if (state.isPlaying) v.play().catch(() => {});
              return;
            }
            pauseCoverFlowMotionVideo(true);
          };
          v.src = url;
          v.load();
        } else if (v.readyState >= 2) {
          v.classList.add('is-ready');
        }
        if (v.paused) {
          v.play().catch(() => {});
        }
      }

      function syncCoverFlowMotionCover(forceResolve = false) {
        const cfEl = $('lib-coverflow');
        const enabled = state.diy.cfLiveMotionCover !== false;
        const cfActive = Boolean(
          enabled &&
          state.isPlaying &&
          state.currentTrackId &&
          cfEl &&
          !cfEl.classList.contains('hidden') &&
          state.activeView === 'library' &&
          state.libViewMode === 'coverflow' &&
          !isCoverFlowRibbonMode() &&
          !document.hidden &&
          !isNowPlayingOpen()
        );
        if (!cfActive) {
          pauseCoverFlowMotionVideo(!enabled || !state.currentTrackId || isNowPlayingOpen() || document.hidden);
          return;
        }
        if (cfState.stageDragging || cfState.wheelScrubbing || cfState.starDragging || Math.abs(cfState.vel || 0) >= 0.08) {
          pauseCoverFlowMotionVideo(false);
          return;
        }
        const targetSlot = findDeadCenterPlayingCoverFlowSlot();
        if (!targetSlot) {
          pauseCoverFlowMotionVideo(false);
          return;
        }

        const tid = state.currentTrackId;
        if (cfMotionCoverState.cacheTrackId && cfMotionCoverState.cacheTrackId !== tid) {
          pauseCoverFlowMotionVideo(true);
        }
        // 1. Fast reuse of already-resolved Motion Poster URL (prefer 1:1 square stream for Cover Flow sleeve)
        if (typeof motionPosterState !== 'undefined' && motionPosterState.activeTrackId === tid) {
          const sharedUrl = motionPosterState.activeSquareUrl || motionPosterState.activeVideoUrl || '';
          const sharedFb = motionPosterState.activeFallbackUrl || (motionPosterState.activeVideoUrl !== sharedUrl ? motionPosterState.activeVideoUrl : '') || '';
          if (sharedUrl) {
            cfMotionCoverState.cacheTrackId = tid;
            cfMotionCoverState.cacheUrl = sharedUrl;
            cfMotionCoverState.cacheFallback = sharedFb;
            mountAndPlayCoverFlowMotionVideo(targetSlot, sharedUrl, sharedFb);
            return;
          }
        }

        // 2. Reuse local Cover Flow resolved cache for current track
        if (!forceResolve && cfMotionCoverState.cacheTrackId === tid) {
          if (cfMotionCoverState.cacheUrl) {
            mountAndPlayCoverFlowMotionVideo(targetSlot, cfMotionCoverState.cacheUrl, cfMotionCoverState.cacheFallback);
          } else {
            pauseCoverFlowMotionVideo(false);
          }
          return;
        }

        // 3. Avoid overlapping async lookups for the same track
        if (cfMotionCoverState.resolvingTrackId === tid && !forceResolve) return;
        const seq = ++cfMotionCoverState.reqSeq;
        cfMotionCoverState.resolvingTrackId = tid;
        const rawTrack = state.tracks.find((t) => t.id === tid);
        const dispTrack = rawTrack ? getTrackDisplay(rawTrack) : null;
        if (!rawTrack) {
          cfMotionCoverState.resolvingTrackId = '';
          pauseCoverFlowMotionVideo(false);
          return;
        }

        (async () => {
          let resolvedUrl = '';
          let resolvedFb = '';
          try {
            // 3a. Local IndexedDB custom bound video (track / album)
            if (typeof getMotionCoverKeysForTrack === 'function') {
              const keys = getMotionCoverKeysForTrack(rawTrack, dispTrack);
              for (const cand of keys) {
                const rec = await dbGet('kv', cand.key);
                if (seq !== cfMotionCoverState.reqSeq) return;
                if (rec && rec.value && rec.value.blob && String(rec.value.mime || rec.value.blob.type || '').startsWith('video/')) {
                  if (cfMotionCoverState.ownObjectUrl) {
                    try { URL.revokeObjectURL(cfMotionCoverState.ownObjectUrl); } catch {}
                    cfMotionCoverState.ownObjectUrl = '';
                  }
                  const objUrl = URL.createObjectURL(rec.value.blob);
                  cfMotionCoverState.ownObjectUrl = objUrl;
                  resolvedUrl = objUrl;
                  break;
                }
              }
            }
            // 3b. Direct remote motion cover URL on track metadata
            if (!resolvedUrl) {
              const directUrl = rawTrack.motionCoverUrl || rawTrack.videoCoverUrl || '';
              if (directUrl && /\.(mp4|m3u8|webm|mov)(\?|$)/i.test(directUrl)) {
                resolvedUrl = directUrl;
              }
            }
            // 3c. Shared multi-platform official animated cover lookup (shares appleMotionState cache)
            if (!resolvedUrl && state.diy.autoAppleMotion !== false && typeof lookupMultiPlatformMotionCover === 'function') {
              const playback = await lookupMultiPlatformMotionCover(rawTrack, dispTrack);
              if (seq !== cfMotionCoverState.reqSeq) return;
              if (playback && (playback.mp4Square || playback.primaryUrl)) {
                resolvedUrl = playback.mp4Square || playback.primaryUrl;
                resolvedFb = playback.mp4Square && playback.primaryUrl && playback.mp4Square !== playback.primaryUrl
                  ? playback.primaryUrl
                  : (playback.fallbackUrl || '');
              }
            }
          } catch {}

          if (seq !== cfMotionCoverState.reqSeq) return;
          cfMotionCoverState.resolvingTrackId = '';
          if (state.currentTrackId !== tid) return;
          cfMotionCoverState.cacheTrackId = tid;
          cfMotionCoverState.cacheUrl = resolvedUrl;
          cfMotionCoverState.cacheFallback = resolvedFb;
          if (resolvedUrl) {
            const slotNow = findDeadCenterPlayingCoverFlowSlot();
            if (slotNow && state.diy.cfLiveMotionCover !== false && state.isPlaying && !document.hidden && !isNowPlayingOpen() && !cfState.stageDragging && !cfState.wheelScrubbing && !cfState.starDragging) {
              mountAndPlayCoverFlowMotionVideo(slotNow, resolvedUrl, resolvedFb);
            }
          } else {
            pauseCoverFlowMotionVideo(false);
          }
        })();
      }

      function updateCoverFlowWheelRing(pct) {
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        const arc = $('cf-wheel-progress-arc');
        if (arc) arc.setAttribute('stroke-dashoffset', (100 - clamped).toFixed(2));
        const star = $('cf-wheel-star-handle');
        if (star) {
          const deg = -90 + clamped * 3.6;
          const rad = (deg * Math.PI) / 180;
          const rPct = (113 / 240) * 100;
          const lx = 50 + rPct * Math.cos(rad);
          const ty = 50 + rPct * Math.sin(rad);
          star.style.left = `${lx.toFixed(3)}%`;
          star.style.top = `${ty.toFixed(3)}%`;
        }
        if (!cfState.libArcDragging && typeof updateCoverFlowLibArcUI === 'function') {
          updateCoverFlowLibArcUI(clamped);
        }
      }

      function updateCoverFlowMeta(focusedIdx) {
        const item = cfState.items[focusedIdx];
        const titleEl = $('cf-title');
        const subEl = $('cf-sub');
        const total = cfState.items.length;

        if (!item) {
          if (titleEl) titleEl.textContent = '暂无内容';
          if (subEl) subEl.textContent = '添加音乐或切换分类继续浏览';
          updateCoverFlowWheelRing(0);
          return;
        }

        const isRibbon = isCoverFlowRibbonMode();
        const curRaw = isRibbon && state.currentTrackId ? state.tracks.find((t) => t.id === state.currentTrackId) : null;
        const curDisp = curRaw ? getTrackDisplay(curRaw) : null;

        if (isRibbon && curDisp) {
          if (titleEl) titleEl.textContent = curDisp.title || '未知';
          if (subEl) subEl.textContent = curDisp.artist || 'FENG MUSIC';
        } else {
          if (titleEl) titleEl.textContent = item.title || item.name || '未知';
          if (subEl) subEl.textContent = item.sub || '';
        }

        const clampedPos = cfClampPos(cfState.pos);
        const pct = total > 1 ? (clampedPos / (total - 1)) * 100 : 100;
        updateCoverFlowWheelRing(pct);

        // In Ribbon mode, lock ambient aurora palette to the currently playing track (no abrupt color flashes while cruising!)
        const cover = (isRibbon && curDisp?.cover) ? curDisp.cover : (item.cover || DEFAULT_APP_COVER);
        if (cover !== cfState.lastBgCover) {
          cfState.lastBgCover = cover;
          sampleCoverFlowAccent(cover);
        }
      }

