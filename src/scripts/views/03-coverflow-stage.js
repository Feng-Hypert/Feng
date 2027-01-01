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

          // Stop wheel animation loop when paused & not scroll-boosting (paint 1 static frame, zero idle CPU/GPU; A-2.12)
          const boostActive = Math.abs(cfWheelLiveFx.scrollBoost) > 0.04;
          const activeLoop = Boolean(state.isPlaying || boostActive);
          const minInterval = 33;
          if (activeLoop && cfWheelLiveFx.lastDrawTs && ts - cfWheelLiveFx.lastDrawTs < minInterval) {
            cfWheelLiveFx.rafId = requestAnimationFrame(tick);
            return;
          }
          const dt = cfWheelLiveFx.lastTs ? Math.min(0.05, Math.max(0.008, (ts - cfWheelLiveFx.lastTs) / 1000)) : 0.016;
          cfWheelLiveFx.lastTs = ts;
          cfWheelLiveFx.lastDrawTs = ts;

          const bass = (state.isPlaying && typeof cfEnergyState !== 'undefined') ? (cfEnergyState.smoothBass || 0) : 0;
          const beat = (state.isPlaying && typeof cfEnergyState !== 'undefined') ? (cfEnergyState.smoothBeat || 0) : 0;
          const flowRate = state.isPlaying ? (1.0 + bass * 0.45) : 0;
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
          if (!activeLoop) {
            stopCoverFlowWheelFx();
            return;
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
        soundwave: './assets/cf-wheel-soundwave.webp',
        blackhole: './assets/cf-wheel-blackhole.webp',
        stardust: './assets/cf-wheel-stardust.webp'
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

