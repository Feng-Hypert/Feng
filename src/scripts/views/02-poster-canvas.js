      // =========================================================================
      // INFINITE 2D OMNIDIRECTIONAL POSTER CANVAS ENGINE (Split-Clipped Around Spine)
      // =========================================================================
      const canvasScroll = {
        posX: 0,
        posY: 0,
        velX: 0,
        velY: 0,
        spineOffsetX: 0,
        rafId: 0,
        lastFrameTs: 0,
        dragging: false,
        startX: 0,
        startY: 0,
        lastX: 0,
        lastY: 0,
        totalDist: 0,
        scrubbed: false,
        samples: [],
        longPressTimer: null,
        longPressTriggered: false,
        longPressCard: null,
        flipping: false,
        lastGlowTs: 0,
        eventsBound: false
      };
      const canvasPosByTab = {
        songs: { x: 0, y: 0, spineX: 0 },
        albums: { x: 0, y: 0, spineX: 0 },
        artists: { x: 0, y: 0, spineX: 0 }
      };
      const canvas2D = {
        items: [], // { x, y, w, h, card }
        tileW: 0,
        tileH: 0,
        fields: {
          left: { pool: new Map(), freePool: [] },
          right: { pool: new Map(), freePool: [] }
        }
      };
      const canvasColorCache = new Map();
      let canvasColorSamplerCtx = null;

      function fnv1aHash(str) {
        let h = 2166136261 >>> 0;
        const s = String(str || '');
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619) >>> 0;
        }
        return h;
      }

      function sampleCoverVibrantRgb(coverUrl) {
        if (!coverUrl || coverUrl === DEFAULT_APP_COVER) return [56, 189, 248];
        if (canvasColorCache.has(coverUrl)) return canvasColorCache.get(coverUrl);
        const h = fnv1aHash(coverUrl);
        const fallback = [60 + (h % 140), 110 + ((h >> 8) % 120), 150 + ((h >> 16) % 100)];
        canvasColorCache.set(coverUrl, fallback);
        try {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            try {
              if (!canvasColorSamplerCtx) {
                const c = document.createElement('canvas');
                c.width = 8;
                c.height = 8;
                canvasColorSamplerCtx = c.getContext('2d', { willReadFrequently: true });
              }
              if (!canvasColorSamplerCtx) return;
              canvasColorSamplerCtx.drawImage(img, 0, 0, 8, 8);
              const data = canvasColorSamplerCtx.getImageData(0, 0, 8, 8).data;
              let rSum = 0, gSum = 0, bSum = 0, weightSum = 0;
              for (let i = 0; i < data.length; i += 4) {
                const r = data[i], g = data[i + 1], b = data[i + 2];
                const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
                const sat = mx > 0 ? (mx - mn) / mx : 0;
                const lum = (r + g + b) / 3;
                const w = (0.25 + sat * 2.2) * (lum > 24 && lum < 235 ? 1.2 : 0.35);
                rSum += r * w;
                gSum += g * w;
                bSum += b * w;
                weightSum += w;
              }
              if (weightSum > 0) {
                const rgb = [
                  Math.min(255, Math.max(48, Math.round((rSum / weightSum) * 1.15))),
                  Math.min(255, Math.max(48, Math.round((gSum / weightSum) * 1.15))),
                  Math.min(255, Math.max(58, Math.round((bSum / weightSum) * 1.15)))
                ];
                canvasColorCache.set(coverUrl, rgb);
              }
            } catch {}
          };
          img.src = coverUrl;
        } catch {}
        return fallback;
      }

      function stopCanvasInertia() {
        if (canvasScroll.rafId) {
          cancelAnimationFrame(canvasScroll.rafId);
          canvasScroll.rafId = 0;
        }
        canvasScroll.velX = 0;
        canvasScroll.velY = 0;
        canvasScroll.lastFrameTs = 0;
      }

      function getCanvasPlaylistCover(pl) {
        if (pl.cover) return pl.cover;
        const trackMap = new Map(state.tracks.map((t) => [t.id, getTrackDisplay(t)]));
        for (const id of pl.trackIds || []) {
          const t = trackMap.get(id);
          if (t && t.cover) return t.cover;
        }
        return DEFAULT_APP_COVER;
      }

      function buildCanvasBaseCards(tab) {
        // When browsing a specific playlist on the canvas, lay out all of its tracks as poster cards
        if (state.canvasPlaylistId) {
          const pl = findPlaylistById(state.canvasPlaylistId);
          if (pl) {
            const trackMap = new Map(state.tracks.map((t) => [t.id, getTrackDisplay(t)]));
            const plTracks = (pl.trackIds || []).map((id) => trackMap.get(id)).filter(Boolean);
            return plTracks.map((t) => ({
              kind: 'song',
              key: `pl:${pl.id}:song:${t.id}`,
              trackId: t.id,
              playlistId: pl.id,
              name: t.title,
              title: t.title,
              sub: t.artist || '未知歌手',
              cover: t.cover || DEFAULT_APP_COVER,
              isFav: false,
              trackIds: [t.id]
            }));
          }
          state.canvasPlaylistId = null;
        }

        // Follow list view sort mode, explicitly ignoring 'custom' (fall back to 'default')
        const runWithoutCustomSort = (modeKey, fn) => {
          const prev = state[modeKey];
          if (prev === 'custom') state[modeKey] = 'default';
          try { return fn(); } finally { state[modeKey] = prev; }
        };

        const favAlbumSet = new Set(state.favoriteAlbums || []);
        if (tab === 'albums') {
          return runWithoutCustomSort('albumSortMode', () => getSortedAlbums()).map((alb) => ({
            kind: 'album',
            key: `album:${alb.name}`,
            name: alb.name,
            title: alb.name,
            sub: `${alb.artist || '未知歌手'} · ${alb.tracks.length} 首`,
            cover: alb.cover || DEFAULT_APP_COVER,
            isFav: favAlbumSet.has(alb.name),
            trackIds: alb.tracks.map((t) => t.id)
          }));
        }
        if (tab === 'artists') {
          const allTracks = getActiveLibraryTracks().map(getTrackDisplay);
          const artistAlbumCounts = new Map();
          allTracks.forEach((t) => {
            const art = t.artist || '未知歌手';
            const alb = t.album || '';
            if (!artistAlbumCounts.has(art)) artistAlbumCounts.set(art, new Set());
            if (alb && alb !== '未知专辑') artistAlbumCounts.get(art).add(alb);
          });
          return runWithoutCustomSort('artistSortMode', () => getSortedArtists()).map((art) => {
            const albCount = artistAlbumCounts.get(art.name)?.size || 0;
            return {
              kind: 'artist',
              key: `artist:${art.name}`,
              name: art.name,
              title: art.name,
              sub: albCount > 0 ? `${art.tracks.length} 首 · ${albCount} 张专辑` : `${art.tracks.length} 首`,
              cover: art.cover || DEFAULT_APP_COVER,
              isFav: false,
              trackIds: art.tracks.map((t) => t.id)
            };
          });
        }
        // Songs tab: show actual individual SONGS (title + artist)
        const sortedTracks = runWithoutCustomSort('sortMode', () => getSortedTracks());
        return sortedTracks.map((t) => ({
          kind: 'song',
          key: `song:${t.id}`,
          trackId: t.id,
          name: t.title,
          title: t.title,
          sub: t.artist || '未知歌手',
          cover: t.cover || DEFAULT_APP_COVER,
          isFav: false,
          trackIds: [t.id]
        }));
      }

      function mixPlaylistsIntoCards(baseCards, tab) {
        const activePlaylists = getActivePlaylists();
        if (tab !== 'albums' || !activePlaylists.length || !baseCards.length) {
          return baseCards;
        }
        const out = [];
        let plCursor = 0;
        for (let i = 0; i < baseCards.length; i++) {
          out.push(baseCards[i]);
          if ((i + 1) % 7 === 0) {
            const pl = activePlaylists[plCursor % activePlaylists.length];
            plCursor++;
            const validIds = (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
            out.push({
              kind: 'playlist',
              key: `playlist:${pl.id}:${plCursor}`,
              hashKey: `playlist:${pl.id}`,
              playlistId: pl.id,
              name: pl.name,
              title: pl.name,
              sub: `歌单 · ${validIds.length} 首`,
              cover: getCanvasPlaylistCover(pl),
              isFav: false,
              trackIds: validIds
            });
          }
        }
        return out;
      }

      // Deterministic 2D Dense Bento Macro-Tile Packer (4px tight gap, randomized organic card sizes, zero holes)
      function build2DBentoTile(cards) {
        if (!cards.length) return { items: [], tileW: 0, tileH: 0 };
        const GAP = 0;
        const UNIT = window.innerWidth < 430 ? 92 : 108;
        const COLS = 16; // ~1472px mobile / ~1728px desktop: eliminates same-screen left/right repetition
        const targetRows = Math.max(12, Math.min(28, Math.ceil((cards.length * 2.1) / COLS)));
        const grid = Array.from({ length: targetRows }, () => new Uint8Array(COLS));

        const canPlace = (gx, gy, s) => {
          if (gx + s > COLS || gy + s > targetRows) return false;
          for (let y = gy; y < gy + s; y++) {
            for (let x = gx; x < gx + s; x++) {
              if (grid[y][x]) return false;
            }
          }
          return true;
        };
        const markPlaced = (gx, gy, s) => {
          for (let y = gy; y < gy + s; y++) {
            for (let x = gx; x < gx + s; x++) {
              grid[y][x] = 1;
            }
          }
        };

        // Pure 1:1 multi-scale square vinyl wall (1x1 compact, 2x2 medium hero, 3x3 showcase hero — zero awkward strips)
        const sizePalette = [2, 1, 2, 1, 3, 1, 2, 1, 1, 2];

        const items = [];
        let cardIdx = 0;
        for (let gy = 0; gy < targetRows; gy++) {
          for (let gx = 0; gx < COLS; gx++) {
            if (grid[gy][gx]) continue;
            const card = cards[cardIdx % cards.length];
            const h = fnv1aHash(`${card.hashKey || card.key}:${gx}:${gy}:${cardIdx}`);
            const preferred = sizePalette[h % sizePalette.length];
            const candidates = preferred === 3 ? [3, 2, 1] : (preferred === 2 ? [2, 1] : [1]);
            let chosen = 1;
            for (const s of candidates) {
              if (canPlace(gx, gy, s)) {
                chosen = s;
                break;
              }
            }
            markPlaced(gx, gy, chosen);
            const px = gx * (UNIT + GAP);
            const py = gy * (UNIT + GAP);
            const sizePx = chosen * UNIT + (chosen - 1) * GAP;
            items.push({ x: px, y: py, w: sizePx, h: sizePx, card });
            cardIdx++;
          }
        }
        return {
          items,
          tileW: COLS * (UNIT + GAP),
          tileH: targetRows * (UNIT + GAP)
        };
      }

      function isCanvasCardPlaying(card) {
        if (!card || !state.currentTrackId) return false;
        return Array.isArray(card.trackIds) && card.trackIds.includes(state.currentTrackId);
      }

      function createCanvasCardWrap() {
        const wrap = document.createElement('div');
        wrap.className = 'canvas-card-wrap';
        const cardEl = document.createElement('div');
        cardEl.className = 'canvas-card';
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = '';
        const scrim = document.createElement('div');
        scrim.className = 'canvas-card-scrim';
        const eq = document.createElement('div');
        eq.className = 'canvas-eq-badge';
        eq.innerHTML = '<i></i><i></i><i></i>';
        const meta = document.createElement('div');
        meta.className = 'canvas-card-meta';
        const title = document.createElement('div');
        title.className = 'canvas-card-title';
        const sub = document.createElement('div');
        sub.className = 'canvas-card-sub';
        meta.appendChild(title);
        meta.appendChild(sub);
        cardEl.appendChild(img);
        cardEl.appendChild(scrim);
        cardEl.appendChild(eq);
        cardEl.appendChild(meta);
        wrap.appendChild(cardEl);
        wrap._cardEl = cardEl;
        wrap._imgEl = img;
        wrap._titleEl = title;
        wrap._subEl = sub;
        return wrap;
      }

      function populateCanvasCardWrap(wrap, item) {
        const card = item.card;
        const cardEl = wrap._cardEl;
        cardEl._canvasCard = card;
        cardEl._canvasWrap = wrap;
        const isPlaying = isCanvasCardPlaying(card);
        const isLocated = Boolean(canvasSearchState.locatedKey && card.key === canvasSearchState.locatedKey);
        cardEl.className = 'canvas-card' + (card.isFav ? ' fav-gold-ring' : '') + (isPlaying ? ' canvas-card-playing' : '') + (isLocated ? ' canvas-card-located' : '');
        wrap.classList.toggle('is-playing-wrap', isPlaying);
        wrap.classList.toggle('is-located-wrap', isLocated);
        wrap.classList.remove('is-flipping');
        if (wrap._imgEl.getAttribute('src') !== card.cover) {
          wrap._imgEl.setAttribute('src', card.cover);
        }
        if (isLocated) applyCoverAuroraToCard(cardEl, card);
        wrap._titleEl.textContent = card.title || '';
        wrap._subEl.textContent = card.sub || '';
        wrap.style.width = `${item.w}px`;
        wrap.style.height = `${item.h}px`;
      }

      const canvasLayoutCache = {
        vw: 0,
        vh: 0,
        sw: 0,
        lastWinW: 0,
        lastWinH: 0,
        lastSpineLeft: -1,
        lastVw: -1
      };

      function refreshCanvasViewportMetrics() {
        const canvasEl = $('lib-canvas');
        const spineEl = $('canvas-spine');
        const winW = window.innerWidth || 390;
        const winH = window.innerHeight || 700;
        const vw = canvasEl?.clientWidth || winW;
        const vh = canvasEl?.clientHeight || winH;
        const sw = spineEl?.offsetWidth || (vw < 380 ? 48 : 56);
        canvasLayoutCache.vw = vw;
        canvasLayoutCache.vh = vh;
        canvasLayoutCache.sw = sw;
        canvasLayoutCache.lastWinW = winW;
        canvasLayoutCache.lastWinH = winH;
        canvasLayoutCache.lastSpineLeft = -1;
      }

      function getSpineLayoutGeometry() {
        const winW = window.innerWidth || 390;
        const winH = window.innerHeight || 700;
        if (!canvasLayoutCache.vw || !canvasLayoutCache.vh || winW !== canvasLayoutCache.lastWinW || winH !== canvasLayoutCache.lastWinH) {
          refreshCanvasViewportMetrics();
        }
        const vw = canvasLayoutCache.vw;
        if (state.canvasSpineCollapsed) {
          return { vw, sw: 0, spineLeft: 0, rightLeft: 0, rightW: vw, collapsed: true };
        }
        const sw = canvasLayoutCache.sw;
        const maxOff = Math.max(0, (vw - sw) * 0.5);
        canvasScroll.spineOffsetX = Math.max(-maxOff, Math.min(maxOff, canvasScroll.spineOffsetX));
        const spineLeft = Math.max(0, Math.min(vw - sw, Math.round((vw - sw) * 0.5 + canvasScroll.spineOffsetX)));
        const rightLeft = spineLeft + sw;
        const rightW = Math.max(0, vw - rightLeft);
        return { vw, sw, spineLeft, rightLeft, rightW, collapsed: false };
      }

      function applySplitSpineLayout() {
        const geom = getSpineLayoutGeometry();
        const stateKey = geom.collapsed ? -9999 : geom.spineLeft;
        if (stateKey === canvasLayoutCache.lastSpineLeft && geom.vw === canvasLayoutCache.lastVw) {
          return geom;
        }
        canvasLayoutCache.lastSpineLeft = stateKey;
        canvasLayoutCache.lastVw = geom.vw;
        const spineEl = $('canvas-spine');
        const unfoldBtn = $('btn-canvas-unfold-spine');
        const leftField = $('canvas-field-left');
        const rightField = $('canvas-field-right');
        if (spineEl) {
          spineEl.classList.toggle('is-collapsed', Boolean(geom.collapsed));
          if (!geom.collapsed) {
            spineEl.style.left = `${geom.spineLeft}px`;
            spineEl.style.borderLeftWidth = geom.spineLeft <= 0 ? '0px' : '1px';
            spineEl.style.borderRightWidth = geom.rightW <= 0 ? '0px' : '1px';
          }
        }
        if (unfoldBtn) {
          unfoldBtn.classList.toggle('is-visible', Boolean(geom.collapsed));
        }
        if (leftField) {
          leftField.style.left = '0px';
          leftField.style.width = `${Math.max(0, geom.spineLeft)}px`;
        }
        if (rightField) {
          rightField.style.left = `${geom.rightLeft}px`;
          rightField.style.width = `${geom.rightW}px`;
        }
        return geom;
      }

      function render2DFieldPool(side, fieldW, fieldH, offsetX, offsetY) {
        const worldEl = $(side === 'left' ? 'canvas-world-left' : 'canvas-world-right');
        const store = canvas2D.fields[side];
        if (!worldEl || !canvas2D.items.length || !canvas2D.tileW || !canvas2D.tileH || fieldW <= 2) {
          if (store) {
            store.pool.forEach((node) => { node.style.display = 'none'; store.freePool.push(node); });
            store.pool.clear();
          }
          return;
        }

        const tW = canvas2D.tileW;
        const tH = canvas2D.tileH;
        const pX = ((offsetX % tW) + tW) % tW;
        const pY = ((offsetY % tH) + tH) % tH;
        worldEl.style.transform = `translate3d(${-Math.round(pX)}px, ${-Math.round(pY)}px, 0)`;

        // Expand overscan to 55% of viewport size so fast inertial flings never flash blank edges
        const padX = Math.max(180, Math.round(canvasLayoutCache.vw * 0.55));
        const padY = Math.max(220, Math.round(fieldH * 0.55));
        const minX = pX - padX;
        const maxX = pX + fieldW + padX;
        const minY = pY - padY;
        const maxY = pY + fieldH + padY;

        const startTX = Math.floor(minX / tW);
        const endTX = Math.floor(maxX / tW);
        const startTY = Math.floor(minY / tH);
        const endTY = Math.floor(maxY / tH);

        const needed = [];
        const maxCards = fieldW > 420 ? 180 : 120;
        for (let ty = startTY; ty <= endTY && needed.length < maxCards; ty++) {
          const baseY = ty * tH;
          for (let tx = startTX; tx <= endTX && needed.length < maxCards; tx++) {
            const baseX = tx * tW;
            for (let i = 0; i < canvas2D.items.length && needed.length < maxCards; i++) {
              const it = canvas2D.items[i];
              const x0 = baseX + it.x;
              const y0 = baseY + it.y;
              if (x0 + it.w < minX || x0 > maxX || y0 + it.h < minY || y0 > maxY) continue;
              needed.push({ key: `${tx}:${ty}:${i}`, item: it, x: x0, y: y0 });
            }
          }
        }

        const neededSet = new Set(needed.map((n) => n.key));
        for (const [key, node] of store.pool.entries()) {
          if (!neededSet.has(key)) {
            node.style.display = 'none';
            store.pool.delete(key);
            store.freePool.push(node);
          }
        }

        for (const n of needed) {
          let wrap = store.pool.get(n.key);
          if (!wrap) {
            wrap = store.freePool.pop() || createCanvasCardWrap();
            if (!wrap.parentNode) worldEl.appendChild(wrap);
            wrap.style.display = 'block';
            populateCanvasCardWrap(wrap, n.item);
            store.pool.set(n.key, wrap);
          }
          wrap.style.transform = `translate3d(${Math.round(n.x)}px, ${Math.round(n.y)}px, 0)`;
        }
      }

      function updateSpineDynamicGlow() {}

      function paintCanvasFrame() {
        const canvasEl = $('lib-canvas');
        if (!canvasEl || canvasEl.classList.contains('hidden')) return;
        if (!canvas2D.items.length || !canvas2D.tileW || !canvas2D.tileH) return;

        const winW = window.innerWidth || 390;
        const winH = window.innerHeight || 700;
        if (!canvasLayoutCache.vw || !canvasLayoutCache.vh || winW !== canvasLayoutCache.lastWinW || winH !== canvasLayoutCache.lastWinH) {
          refreshCanvasViewportMetrics();
        }
        const vh = canvasLayoutCache.vh || winH;
        const tab = state.libTab || 'songs';
        canvasPosByTab[tab] = { x: canvasScroll.posX, y: canvasScroll.posY, spineX: canvasScroll.spineOffsetX };

        const geom = applySplitSpineLayout();
        // Independent left & right clipped worlds so the spine NEVER slices the same card across both sides
        render2DFieldPool('left', geom.spineLeft, vh, canvasScroll.posX, canvasScroll.posY);
        const rOffX = canvasScroll.posX + canvas2D.tileW * 0.5;
        const rOffY = canvasScroll.posY + canvas2D.tileH * 0.5;
        render2DFieldPool('right', geom.rightW, vh, rOffX, rOffY);
        updateSpineDynamicGlow(geom, false);
      }

      function syncCanvasSpineUI() {
        document.querySelectorAll('[data-canvas-tab]').forEach((btn) => {
          btn.classList.toggle('is-active', btn.dataset.canvasTab === state.libTab);
        });
        syncCanvasNowPlaying();
      }

      let lastTransportProgressPct = 0;
      function syncRimSvgPath(barId, trackId, glowId, fillId, tipId, pct) {
        const bar = $(barId);
        const track = $(trackId);
        const glow = $(glowId);
        const fill = $(fillId);
        const tip = $(tipId);
        if (!bar || !track || !fill) return;
        const w = bar.clientWidth;
        const h = bar.clientHeight;
        if (w < 60 || h < 20) return;
        const inset = 2;
        const r = Math.min(26, Math.floor(h / 2) - 1);
        const arcR = Math.max(4, r - inset);
        const d = `M ${inset},${r} A ${arcR},${arcR} 0 0 1 ${r},${inset} L ${w - r},${inset} A ${arcR},${arcR} 0 0 1 ${w - inset},${r}`;
        if (fill.dataset.pathD !== d) {
          fill.dataset.pathD = d;
          track.setAttribute('d', d);
          if (glow) glow.setAttribute('d', d);
          fill.setAttribute('d', d);
          const len = fill.getTotalLength();
          fill.dataset.totalLen = String(len);
          fill.style.strokeDasharray = `${len}`;
          if (glow) glow.style.strokeDasharray = `${len}`;
        }
        const len = parseFloat(fill.dataset.totalLen || '0');
        if (len <= 0) return;
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        const drawn = len * (clamped / 100);
        const offset = len - drawn;
        const visible = clamped > 0.2;
        fill.style.strokeDashoffset = `${offset}`;
        fill.style.opacity = visible ? '1' : '0';
        if (glow) {
          glow.style.strokeDashoffset = `${offset}`;
          glow.style.opacity = visible ? '0.68' : '0';
        }
        if (tip && typeof fill.getPointAtLength === 'function') {
          if (visible) {
            const pt = fill.getPointAtLength(Math.min(len, Math.max(0, drawn)));
            tip.setAttribute('cx', pt.x.toFixed(1));
            tip.setAttribute('cy', pt.y.toFixed(1));
            tip.style.opacity = '1';
          } else {
            tip.style.opacity = '0';
          }
        }
      }

      function syncCoverFlowDockRimBars(pct = lastTransportProgressPct) {
        syncRimSvgPath('cf-bottom-dock-inner', 'cf-dock-progress-track', 'cf-dock-progress-glow', 'cf-dock-progress-fill', 'cf-dock-progress-tip', pct);
      }

      function updateCoverFlowAudioArcUI(pct) {
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        const fill = $('cf-fan-audio-arc-fill');
        if (fill) fill.setAttribute('stroke-dashoffset', (100 - clamped).toFixed(2));
        const thumb = $('cf-fan-audio-arc-thumb');
        if (thumb) {
          const deg = -82 + (clamped / 100) * 74;
          const rad = (deg * Math.PI) / 180;
          thumb.setAttribute('cx', (47 * Math.cos(rad)).toFixed(2));
          thumb.setAttribute('cy', (72 + 47 * Math.sin(rad)).toFixed(2));
        }
        if (typeof syncRibbonInspectProgress === 'function' && typeof cfState !== 'undefined' && cfState.ribbonInspecting) {
          syncRibbonInspectProgress();
        }
      }

      function updateCoverFlowLibArcUI(pct) {
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        const fill = $('cf-fan-lib-arc-fill');
        if (fill) fill.setAttribute('stroke-dashoffset', (100 - clamped).toFixed(2));
        const thumb = $('cf-fan-lib-arc-thumb');
        if (thumb) {
          const deg = -98 - (clamped / 100) * 74;
          const rad = (deg * Math.PI) / 180;
          const x = 72 + 47 * Math.cos(rad);
          const y = 72 + 47 * Math.sin(rad);
          thumb.setAttribute('transform', `translate(${x.toFixed(2)}, ${y.toFixed(2)})`);
        }
      }

      function getCoverFlowArcWindowSpan(total) {
        const maxSteps = Math.max(1, (Number(total) || 1) - 1);
        if (maxSteps <= 60) return maxSteps;
        if (maxSteps <= 200) return Math.min(maxSteps, 80);
        if (maxSteps <= 600) return 100;
        if (maxSteps <= 1500) return Math.min(180, Math.round(maxSteps * 0.16));
        return Math.min(300, Math.round(maxSteps * 0.12));
      }

      function updateCanvasTransportProgress(pct) {
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        lastTransportProgressPct = clamped;
        const dashOffset = (100 - clamped).toFixed(2);
        const inLib = state.activeView === 'library';
        if (inLib && state.libViewMode === 'canvas') {
          const ring = $('canvas-transport-progress-ring');
          if (ring) {
            ring.setAttribute('stroke-dashoffset', dashOffset);
            ring.style.opacity = clamped > 0.05 ? '1' : '0';
          }
        }
        if (window.innerWidth > window.innerHeight && window.innerHeight <= 520) {
          const dockRing = $('dock-land-np-ring');
          if (dockRing) dockRing.setAttribute('stroke-dashoffset', dashOffset);
        }
        if (inLib && state.libViewMode === 'coverflow') {
          const cfFanRing = $('cf-fan-progress-arc');
          if (cfFanRing) cfFanRing.setAttribute('stroke-dashoffset', dashOffset);
          updateCoverFlowAudioArcUI(clamped);
          syncCoverFlowDockRimBars(clamped);
        }
      }

      function syncCanvasNowPlaying() {
        const coverImg = $('canvas-np-cover');
        if (coverImg) {
          const curRaw = state.currentTrackId ? state.tracks.find((t) => t.id === state.currentTrackId) : null;
          const disp = curRaw ? getTrackDisplay(curRaw) : null;
          const nextSrc = disp?.cover || DEFAULT_APP_COVER;
          if (coverImg.getAttribute('src') !== nextSrc) coverImg.setAttribute('src', nextSrc);
          coverImg.classList.toggle('opacity-45', !disp);
        }
        const isPlayingNow = Boolean(state.isPlaying);
        const npBtn = $('btn-canvas-np');
        if (npBtn) npBtn.classList.toggle('is-playing', Boolean(state.currentTrackId && isPlayingNow));
        const cPlayIcon = $('canvas-play-icon');
        const cPauseIcon = $('canvas-pause-icon');
        if (cPlayIcon && cPauseIcon) {
          cPlayIcon.classList.toggle('hidden', isPlayingNow);
          cPauseIcon.classList.toggle('hidden', !isPlayingNow);
        }
        const curT = audio?.currentTime || 0;
        const durT = audio?.duration || 0;
        updateCanvasTransportProgress(durT > 0 ? (curT / durT) * 100 : 0);
        ['left', 'right'].forEach((side) => {
          canvas2D.fields[side].pool.forEach((wrap) => {
            const cardEl = wrap._cardEl;
            if (!cardEl || !cardEl._canvasCard) return;
            const isPlaying = isCanvasCardPlaying(cardEl._canvasCard);
            cardEl.classList.toggle('canvas-card-playing', isPlaying);
            wrap.classList.toggle('is-playing-wrap', isPlaying);
          });
        });
      }

      async function playCanvasCardDirect(card) {
        if (!card || !card.trackIds || !card.trackIds.length) return;
        triggerHaptic(10);
        if (card.kind === 'song') {
          const pl = card.playlistId ? findPlaylistById(card.playlistId) : null;
          if (pl && (pl.trackIds || []).length) {
            setPlaybackQueue(pl.trackIds, { type: 'playlist', id: pl.id, label: pl.name || '歌单' }, { currentId: card.trackId });
          } else {
            setPlaybackQueue(getSortedTracks().map((t) => t.id), { type: 'library', id: '', label: '全部曲库' }, { currentId: card.trackId });
          }
          await loadTrack(card.trackId, true);
        } else {
          const ctxType = card.kind === 'playlist' ? 'playlist' : card.kind === 'album' ? 'album' : card.kind === 'artist' ? 'artist' : 'custom';
          const firstId = setPlaybackQueue(card.trackIds, { type: ctxType, id: card.playlistId || card.name || '', label: card.title || card.name || '' }, { currentId: card.trackIds[0] });
          await loadTrack(firstId || card.trackIds[0], true);
        }
        saveAppState();
        showToast(`正在播放：${card.title}`);
      }

      // Spine Honeycomb Iridescent ♪ Dot-Matrix (Top-to-Bottom Flow, matches EQ Studio)
      let spineDotRaf = 0;
      let spineDotPhase = 0;
      let spineDotLastTs = 0;

      function stopSpineDotLoop() {
        if (spineDotRaf) {
          cancelAnimationFrame(spineDotRaf);
          spineDotRaf = 0;
        }
        spineDotLastTs = 0;
      }

      function drawSpineHexagon(ctx, cx, cy, r) {
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const angle = (Math.PI / 3) * i - Math.PI / 2; // pointy-top honeycomb hexagon
          const vx = cx + r * Math.cos(angle);
          const vy = cy + r * Math.sin(angle);
          if (i === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
      }

      function drawSpineNote(ctx, cx, cy, r, color) {
        ctx.save();
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Tilted oval notehead
        ctx.beginPath();
        ctx.ellipse(cx - r * 0.13, cy + r * 0.22, r * 0.22, r * 0.15, -0.42, 0, Math.PI * 2);
        ctx.fill();

        // Stem + curved eighth-note flag
        const stemX = cx + r * 0.04;
        const stemTopY = cy - r * 0.34;
        ctx.lineWidth = Math.max(0.95, r * 0.135);
        ctx.beginPath();
        ctx.moveTo(stemX, cy + r * 0.18);
        ctx.lineTo(stemX, stemTopY);
        ctx.quadraticCurveTo(cx + r * 0.36, cy - r * 0.24, cx + r * 0.24, cy + r * 0.02);
        ctx.stroke();
        ctx.restore();
      }

      function drawSpineDotFrame(ts) {
        const canvasEl = $('lib-canvas');
        const spineEl = $('canvas-spine');
        const dotCanvas = $('canvas-spine-dots');
        if (
          document.hidden ||
          state.activeView !== 'library' ||
          state.libViewMode !== 'canvas' ||
          state.canvasSpineCollapsed ||
          (typeof isNowPlayingOpen === 'function' && isNowPlayingOpen()) ||
          !canvasEl ||
          canvasEl.classList.contains('hidden') ||
          !dotCanvas
        ) {
          stopSpineDotLoop();
          return;
        }
        if (!spineDotLastTs) spineDotLastTs = ts;
        const dt = Math.min(50, Math.max(1, ts - spineDotLastTs)) / 1000;
        spineDotLastTs = ts;
        spineDotPhase += dt;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssW = dotCanvas.clientWidth || 56;
        const cssH = dotCanvas.clientHeight || 680;
        const pxW = Math.max(1, Math.round(cssW * dpr));
        const pxH = Math.max(1, Math.round(cssH * dpr));
        if (dotCanvas.width !== pxW || dotCanvas.height !== pxH) {
          dotCanvas.width = pxW;
          dotCanvas.height = pxH;
        }
        const ctx = dotCanvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, pxW, pxH);

          // Full-bleed symmetric honeycomb (even=5, odd=6 edge-to-edge) tapering cleanly 4 -> 3 -> 2 -> 1 behind the fold button
          const artistsBtn = spineEl ? spineEl.querySelector('[data-canvas-tab="artists"]') : null;
          const foldEl = $('btn-canvas-fold-spine');
          const transportEl = $('canvas-spine-transport');
          const rawShoulderCssY = artistsBtn
            ? (artistsBtn.offsetTop + artistsBtn.offsetHeight + 2)
            : (cssH * 0.34);
          const lowerBoundEl = foldEl || transportEl;
          const maxTipCssY = lowerBoundEl ? Math.max(40, lowerBoundEl.offsetTop - 4) : (cssH * 0.50);
          const shoulderPxY = Math.max(1, Math.min(pxH, Math.round(rawShoulderCssY * dpr)));
          const maxTipPxY = Math.max(shoulderPxY, Math.round(maxTipCssY * dpr));

          const centerX = pxW * 0.5;
          const hexW = pxW / 5.0; // exact full-bleed width: 5 centered hexes on even rows, 6 interlocking hexes on odd rows
          const hexR = hexW / Math.sqrt(3);
          const rowStep = hexR * 1.5;
          const baseDrawR = hexR * 0.78; // crisp dark gap at rest, leaving headroom for wave enlargement

          // Ensure shoulderRow is EVEN (5 full hexes) and leaves room for all 4 taper rows (4 -> 3 -> 2 -> 1) above the centered star
          const maxAllowedTipY = Math.min(pxH, maxTipPxY);
          const maxRowBySpace = Math.max(4, Math.floor((maxAllowedTipY - hexR * 1.7) / rowStep));
          let shoulderRow = Math.min(
            Math.round((shoulderPxY - hexR * 0.7) / rowStep),
            Math.max(0, maxRowBySpace - 4)
          );
          if ((shoulderRow & 1) !== 0) shoulderRow = Math.max(0, shoulderRow - 1);
          const maxRow = shoulderRow + 4;
          const totalActivePxY = Math.max(1, Math.min(maxAllowedTipY, (maxRow + 1) * rowStep + hexR));

          // Smooth top-to-bottom flowing current waves across the active upper zone
          const sweepY = ((spineDotPhase * 0.42) % 1.52) - 0.26;
          const sweepY2 = (((spineDotPhase * 0.42) + 0.76) % 1.52) - 0.26;

          const baseCells = [];
          const liftedCells = [];

          for (let r = 0; r <= maxRow; r++) {
            const cy = r * rowStep + hexR * 0.7;
            if (cy + hexR > Math.min(pxH, maxTipPxY)) break;
            const ny = Math.max(0, Math.min(1, cy / totalActivePxY));
            const isOdd = ((r & 1) !== 0);

            // Above shoulder: even rows = 5, odd rows = 6 (fills both side edges completely with zero missing column!)
            // Below shoulder: +1 -> 4, +2 -> 3, +3 -> 2, +4 -> 1 (clean symmetric inverted triangle)
            let count = isOdd ? 6 : 5;
            if (r > shoulderRow) {
              count = 5 - (r - shoulderRow); // 4, 3, 2, 1
            }

            const d1 = (ny - sweepY) / 0.16;
            const d2 = (ny - sweepY2) / 0.20;
            const flowLift = Math.min(1, Math.exp(-0.5 * d1 * d1) + 0.45 * Math.exp(-0.5 * d2 * d2));

            // Center `count` hexagons strictly symmetrically around centerX
            const halfSpan = (count - 1) * 0.5;
            for (let i = 0; i < count; i++) {
              const cx = centerX + (i - halfSpan) * hexW;
              const cell = { cx, cy, ny, symDx: Math.abs(cx - centerX) / Math.max(1, pxW * 0.5), flowLift };
              if (flowLift > 0.22) liftedCells.push(cell);
              else baseCells.push(cell);
            }
          }

          const renderCell = (cell) => {
            const { cx, cy, ny, symDx, flowLift } = cell;
            // Wave-swept hexagons slightly scale up (up to +22%) while preserving clean separation
            const drawR = baseDrawR * (1 + flowLift * 0.22);

            // Restrained lower-brightness sky blue at rest, shifting to symmetric cyan-iridescent (青彩色) when swept
            const cyanShimmer = Math.sin(symDx * 4.8 + ny * 4.4 + spineDotPhase * 2.8) * 12;
            const hue = 200 - flowLift * 24 + flowLift * cyanShimmer;
            const sat = 82 + flowLift * 10;
            const light = 42 + flowLift * 14;
            const fillAlpha = Math.min(0.62, 0.25 + flowLift * 0.35);

            drawSpineHexagon(ctx, cx, cy, drawR);
            ctx.fillStyle = `hsla(${hue.toFixed(1)}, ${sat.toFixed(0)}%, ${light.toFixed(1)}%, ${fillAlpha.toFixed(3)})`;
            ctx.fill();

            ctx.strokeStyle = flowLift > 0.18
              ? `rgba(165, 243, 252, ${(0.12 + flowLift * 0.26).toFixed(3)})`
              : 'rgba(125, 211, 252, 0.10)';
            ctx.lineWidth = Math.max(0.6, (0.60 + flowLift * 0.28) * dpr);
            ctx.stroke();

            // Subtle interior musical note scaling smoothly with the hexagon
            const noteAlpha = Math.min(0.68, 0.20 + flowLift * 0.44);
            drawSpineNote(ctx, cx, cy, drawR, `rgba(255, 255, 255, ${noteAlpha.toFixed(3)})`);
          };

          for (let i = 0; i < baseCells.length; i++) renderCell(baseCells[i]);
          for (let i = 0; i < liftedCells.length; i++) renderCell(liftedCells[i]);
        }
        spineDotRaf = requestAnimationFrame(drawSpineDotFrame);
      }
      function startSpineDotLoop() {
        if (spineDotRaf) return;
        spineDotLastTs = 0;
        spineDotRaf = requestAnimationFrame(drawSpineDotFrame);
      }

      // Unified Floating Popup Sheet for ALL Canvas Secondary Views
      function openCanvasPopupSheet(mode, payload = null) {
        const headerEl = $('canvas-subview-header');
        const bodyEl = $('canvas-subview-body');
        if (!headerEl || !bodyEl) return;

        const closeBtnHtml = `<button type="button" class="btn-close-sheets fg-adaptive-orb sheet-close" aria-label="关闭"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg></button>`;

        const renderTrackRows = (tracks, queueIds) => {
          if (!tracks.length) {
            return `<div class="text-center text-xs text-white/45 py-10">暂无歌曲</div>`;
          }
          return tracks.map((t, idx) => {
            const isCur = t.id === state.currentTrackId;
            return `
              <div data-popup-track-id="${escapeHtml(t.id)}" class="canvas-popup-track flex items-center gap-3 p-2 rounded-2xl ${isCur ? 'bg-sky-500/[0.18] ring-1 ring-sky-400/50' : 'bg-white/[0.06] hover:bg-white/[0.12]'} cursor-pointer transition active:scale-[0.99]">
                <span class="w-5 text-center text-[11px] font-semibold ${isCur ? 'text-sky-300' : 'text-white/40'} tabular-nums shrink-0">${idx + 1}</span>
                <img src="${escapeHtml(sanitizeCoverUrl(t.cover || DEFAULT_APP_COVER))}" alt="" class="w-10 h-10 rounded-xl object-cover bg-white/10 shrink-0" />
                <div class="min-w-0 flex-1">
                  <div class="text-sm font-semibold truncate ${isCur ? 'text-sky-200' : 'text-white'}">${escapeHtml(t.title)}</div>
                  <div class="text-[11px] text-white/55 truncate">${escapeHtml(t.artist)}</div>
                </div>
                ${t.duration ? `<span class="text-[11px] text-white/40 tabular-nums shrink-0">${formatTime(t.duration)}</span>` : ''}
              </div>`;
          }).join('');
        };

        const bindTrackRows = (queueIds, queueCtx = null) => {
          bodyEl.querySelectorAll('.canvas-popup-track').forEach((row) => {
            on(row, 'click', async () => {
              const tid = row.dataset.popupTrackId;
              if (!tid) return;
              setPlaybackQueue(queueIds, queueCtx || { type: 'custom', id: '', label: '自定义队列' }, { currentId: tid });
              await loadTrack(tid, true);
              saveAppState();
              closeAllBottomSheets();
            });
          });
        };

        if (mode === 'album' || mode === 'artist') {
          const isAlbum = mode === 'album';
          const name = String(payload || '');
          const matched = state.tracks
            .map(getTrackDisplay)
            .filter((t) => (isAlbum ? (t.album || '未知专辑') === name : (t.artist || '未知歌手') === name));
          const cover = matched[0]?.cover || DEFAULT_APP_COVER;
          const favList = isAlbum ? state.favoriteAlbums : state.favoriteArtists;
          const isFav = (favList || []).includes(name);
          const ids = matched.map((t) => t.id);
          const popCtx = { type: isAlbum ? 'album' : 'artist', id: name, label: name };

          headerEl.innerHTML = `
            <div class="flex items-center gap-3 min-w-0 flex-1">
              <img src="${escapeHtml(sanitizeCoverUrl(cover))}" alt="" class="w-12 h-12 ${isAlbum ? 'rounded-2xl' : 'rounded-full'} object-cover border border-white/15 shrink-0" />
              <div class="min-w-0 flex-1">
                <h3 class="text-sm font-bold text-white truncate">${escapeHtml(name)}</h3>
                <p class="text-[11px] text-white/55 truncate">${isAlbum ? escapeHtml(matched[0]?.artist || '未知歌手') : '歌手'} · ${matched.length} 首</p>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button id="btn-cpop-fav" class="w-8 h-8 rounded-full flex items-center justify-center ${isFav ? 'bg-amber-400/20 text-amber-300' : 'bg-white/10 text-white/65'}" title="收藏">${buildStarIconSvg(isFav)}</button>
              <button id="btn-cpop-playall" class="px-3 py-1.5 rounded-full bg-sky-500/25 text-xs font-semibold text-sky-200">播放</button>
              <button id="btn-cpop-full" class="px-2.5 py-1.5 rounded-full bg-white/10 text-xs text-white/75">详情</button>
              ${closeBtnHtml}
            </div>`;
          bodyEl.innerHTML = renderTrackRows(matched, ids);
          bindTrackRows(ids, popCtx);
          on('btn-cpop-playall', async () => {
            if (!ids.length) return;
            setPlaybackQueue(ids, popCtx, { currentId: ids[0] });
            await loadTrack(ids[0], true);
            saveAppState();
            closeAllBottomSheets();
          });
          on('btn-cpop-fav', async () => {
            await toggleGroupFavorite(mode, name);
            openCanvasPopupSheet(mode, name);
          });
          on('btn-cpop-full', () => {
            closeAllBottomSheets();
            openGroupDetail(mode, name);
          });
        } else if (mode === 'playlist-detail') {
          const pl = findPlaylistById(payload);
          if (!pl) return;
          const trackMap = new Map(state.tracks.map((t) => [t.id, getTrackDisplay(t)]));
          const tracks = (pl.trackIds || []).map((id) => trackMap.get(id)).filter(Boolean);
          const ids = tracks.map((t) => t.id);
          const cover = getCanvasPlaylistCover(pl);
          const plCtx = { type: 'playlist', id: pl.id, label: pl.name || '歌单' };

          headerEl.innerHTML = `
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <button id="btn-cpop-back-pl" class="w-8 h-8 rounded-full bg-white/10 text-white/80 flex items-center justify-center shrink-0" title="返回歌单">←</button>
              <img src="${escapeHtml(sanitizeCoverUrl(cover))}" alt="" class="w-11 h-11 rounded-2xl object-cover border border-white/15 shrink-0" />
              <div class="min-w-0 flex-1">
                <h3 class="text-sm font-bold text-white truncate">${escapeHtml(pl.name)}</h3>
                <p class="text-[11px] text-white/55">歌单 · ${tracks.length} 首</p>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button id="btn-cpop-pl-playall" class="px-3 py-1.5 rounded-full bg-sky-500/25 text-xs font-semibold text-sky-200">播放</button>
              ${closeBtnHtml}
            </div>`;
          bodyEl.innerHTML = `<div class="space-y-2 pb-1">${renderTrackRows(tracks, ids)}</div>`;
          bindTrackRows(ids, plCtx);
          on('btn-cpop-back-pl', () => openCanvasPopupSheet('playlists'));
          on('btn-cpop-pl-playall', async () => {
            if (!ids.length) return;
            setPlaybackQueue(ids, plCtx, { currentId: ids[0] });
            await loadTrack(ids[0], true);
            saveAppState();
            closeAllBottomSheets();
          });
        } else if (mode === 'playlists') {
          const activePls = getActivePlaylists();
          const isCloudSrc = Boolean(hasOnlineSources() && state.musicSource && state.musicSource !== 'local');
          const plSheetTitle = isCloudSrc && typeof OnlineBridge.getPlaylistSheetTitle === 'function'
            ? OnlineBridge.getPlaylistSheetTitle()
            : '我的歌单';
          const showCfResetAll = state.libViewMode === 'coverflow' && Boolean(state.cfPlaylistId);
          headerEl.innerHTML = `
            <div>
              <h3 class="text-base font-bold text-white">${plSheetTitle}</h3>
              <p class="text-[11px] text-white/50">共 ${activePls.length} 个歌单</p>
            </div>
            <div class="flex items-center gap-2">
              ${showCfResetAll ? '<button id="btn-cpop-cf-all" class="px-3 py-1.5 rounded-full bg-white/[0.12] hover:bg-white/20 text-xs font-semibold text-white/90">全部曲库</button>' : ''}
              ${isCloudSrc ? '' : '<button id="btn-cpop-new-pl" class="px-3 py-1.5 rounded-full bg-sky-500/25 text-xs font-semibold text-sky-200">+ 新建</button>'}
              ${closeBtnHtml}
            </div>`;
          if (!activePls.length) {
            bodyEl.innerHTML = isCloudSrc
              ? `<div class="text-center text-xs text-white/45 py-10">暂无歌单，请先在设置中登录并同步</div>`
              : `<div class="text-center text-xs text-white/45 py-10">还没有歌单，点右上角「+ 新建」创建一个吧</div>`;
          } else {
            const plRowsHtml = activePls.map((pl) => {
              const cover = pl.cover || getCanvasPlaylistCover(pl);
              const loadedCnt = (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id)).length;
              const cnt = isCloudPlaylistObj(pl) && !pl._loaded ? (pl.kgCount || loadedCnt) : loadedCnt;
              const isSelectedCfPl = state.libViewMode === 'coverflow' && state.cfPlaylistId === pl.id;
              return `
                <div data-cpop-pl="${escapeHtml(pl.id)}" class="cpop-pl-row flex items-center gap-3 p-2.5 rounded-2xl ${isSelectedCfPl ? 'bg-sky-400/[0.18] border border-sky-300/35' : 'bg-white/[0.08] hover:bg-white/[0.14]'} cursor-pointer transition active:scale-[0.99]">
                  <img src="${escapeHtml(sanitizeCoverUrl(cover))}" onerror="this.onerror=null;this.src='./icon-512.png'" alt="" class="w-12 h-12 rounded-2xl object-cover bg-white/10 shrink-0" />
                  <div class="min-w-0 flex-1">
                    <div class="text-sm font-semibold text-white truncate">${escapeHtml(pl.name)}</div>
                    <div class="text-[11px] text-white/55 mt-0.5">${cnt} 首歌曲</div>
                  </div>
                  <span class="text-white/40 text-xs pr-1">›</span>
                </div>`;
            }).join('');
            bodyEl.innerHTML = `<div class="space-y-2 pb-1">${plRowsHtml}</div>`;
            bodyEl.querySelectorAll('.cpop-pl-row').forEach((row) => {
              on(row, 'click', async () => {
                const plId = row.dataset.cpopPl;
                if (!plId) return;
                const plObj = findPlaylistById(plId);
                closeAllBottomSheets();
                if (isCloudPlaylistObj(plObj) && !plObj._loaded && typeof OnlineBridge.ensurePlaylistLoaded === 'function') {
                  await OnlineBridge.ensurePlaylistLoaded(plObj);
                  if (!findPlaylistById(plObj.id)) return;
                }
                if (state.libViewMode === 'coverflow') {
                  state.cfPlaylistId = plId;
                  state.cfTab = 'songs';
                  if (typeof cfState !== 'undefined') cfState.lastSig = '';
                  if (typeof renderCoverFlow === 'function') renderCoverFlow();
                } else {
                  state.canvasPlaylistId = plId;
                  canvas2D.lastSig = '';
                  renderCanvas();
                }
              });
            });
          }
          if (showCfResetAll) {
            on('btn-cpop-cf-all', () => {
              closeAllBottomSheets();
              state.cfPlaylistId = null;
              if (typeof cfState !== 'undefined') cfState.lastSig = '';
              if (typeof renderCoverFlow === 'function') renderCoverFlow();
            });
          }
          if (!isCloudSrc) {
            on('btn-cpop-new-pl', () => {
              closeAllBottomSheets();
              openPlaylistNameModal('create', null);
            });
          }
        } else if (mode === 'stats') {
          const totalSecs = Math.max(0, Number(state.stats?.totalSeconds || 0));
          const totalMins = Math.floor(totalSecs / 60);
          const hours = Math.floor(totalMins / 60);
          const remMins = totalMins % 60;
          const totalPlays = Object.values(state.stats?.trackPlays || {}).reduce((a, b) => a + (Number(b) || 0), 0);
          const totalTracks = state.tracks.length;
          const heardCount = state.tracks.filter((t) => (Number(state.stats?.trackPlays?.[t.id]) || 0) > 0).length;
          const heardPct = totalTracks > 0 ? Math.round((heardCount / totalTracks) * 100) : 0;

          headerEl.innerHTML = `
            <div>
              <h3 class="text-base font-bold text-white">听歌足迹</h3>
              <p class="text-[11px] text-white/50">聆听概览</p>
            </div>
            <div class="flex items-center gap-2">
              <button id="btn-cpop-full-stats" class="px-3 py-1.5 rounded-full bg-white/10 text-xs text-sky-200">完整足迹</button>
              ${closeBtnHtml}
            </div>`;
          bodyEl.innerHTML = `
            <div class="grid grid-cols-12 gap-2.5 items-stretch pb-1">
              <div class="col-span-7 liquid-panel rounded-3xl p-4 flex flex-col justify-between min-h-[146px]">
                <div class="text-[11px] font-medium text-white/55">累计聆听时长</div>
                <div class="my-1">
                  <div class="flex items-baseline gap-1.5 flex-wrap">
                    <span class="stat-aurora-num font-extrabold tracking-tight tabular-nums leading-none" style="font-size:44px;">${totalMins}</span>
                    <span class="text-xs font-semibold text-white/65">分钟</span>
                  </div>
                </div>
                <div class="text-[11px] text-white/50 tabular-nums truncate">约 ${hours} 小时 ${remMins} 分</div>
              </div>
              <div class="col-span-5 flex flex-col gap-2.5">
                <div class="liquid-panel rounded-3xl p-3.5 flex-1 flex flex-col justify-between">
                  <div class="text-[11px] text-white/55">累计听歌次数</div>
                  <div class="flex items-baseline gap-1 mt-1">
                    <span class="stat-aurora-num font-extrabold tabular-nums leading-tight" style="font-size:22px;">${totalPlays}</span>
                    <span class="text-[11px] text-white/55">次</span>
                  </div>
                </div>
                <div class="liquid-panel rounded-3xl p-3.5 flex-1 flex flex-col justify-between">
                  <div class="flex items-center justify-between gap-1">
                    <span class="text-[11px] text-white/55">已听曲目</span>
                    <span class="text-[10px] text-white/45 tabular-nums">${heardPct}%</span>
                  </div>
                  <div class="stat-aurora-num text-base font-extrabold tabular-nums leading-tight mt-0.5 truncate">${heardCount}/${totalTracks}</div>
                  <div class="w-full h-1.5 rounded-full bg-white/10 overflow-hidden mt-1.5">
                    <div class="h-full rounded-full bg-gradient-to-r from-sky-300 via-indigo-300 to-pink-300 transition-all duration-500" style="width:${heardPct}%;"></div>
                  </div>
                </div>
              </div>
            </div>`;
          on('btn-cpop-full-stats', () => {
            closeAllBottomSheets();
            switchView('stats');
          });
        } else if (mode === 'diy') {
          const isCf = state.libViewMode === 'coverflow';
          headerEl.innerHTML = `
            <div>
              <h3 class="text-base font-bold text-white">快捷设置</h3>
              <p class="text-[11px] text-white/50">${isCf ? 'FENG MUSIC iPod 音乐流快捷控制' : 'FENG MUSIC 画布模式快捷控制'}</p>
            </div>
            <div class="flex items-center gap-2">
              <button id="btn-cpop-full-diy" class="px-3 py-1.5 rounded-full bg-white/10 text-xs text-sky-200">全部设置</button>
              ${closeBtnHtml}
            </div>`;
          bodyEl.innerHTML = `
            <button id="btn-cpop-eq" class="w-full py-3 px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-between text-left transition">
              <div>
                <div class="text-sm font-medium text-white">FENG EQ STUDIO</div>
                <div class="text-[11px] text-white/50">专业 5 段蜂窝点阵均衡器与官方调音曲线</div>
              </div>
              <span class="text-xs text-sky-300">打开 ›</span>
            </button>
            <button id="btn-cpop-import" class="w-full py-3 px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-between text-left transition">
              <div>
                <div class="text-sm font-medium text-white">导入 / 关联本地音乐</div>
                <div class="text-[11px] text-white/50">批量添加音频文件或关联本地文件夹</div>
              </div>
              <span class="text-xs text-sky-300">添加 ›</span>
            </button>
            <button id="btn-cpop-np-set" class="w-full py-3 px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-between text-left transition">
              <div>
                <div class="text-sm font-medium text-white">播放设置</div>
                <div class="text-[11px] text-white/50">定时关闭、倍速、歌词特效、画中画歌词</div>
              </div>
              <span class="text-xs text-sky-300">设置 ›</span>
            </button>`;
          on('btn-cpop-eq', () => {
            closeAllBottomSheets(true);
            const modal = $('eq-fullscreen-modal');
            if (modal) {
              modal.classList.remove('translate-y-full');
              applyAudioFxUI();
              startEqCurveLoop();
              syncNativeDockState();
            }
          });
          on('btn-cpop-import', () => {
            closeAllBottomSheets();
            openAddMusicSheet();
          });
          on('btn-cpop-np-set', () => {
            closeAllBottomSheets();
            openBottomSheet('sheet-np-settings');
          });
          on('btn-cpop-full-diy', () => {
            closeAllBottomSheets();
            switchView('diy');
          });
        } else if (mode === 'coverflow-hub') {
          headerEl.innerHTML = `
            <div>
              <h3 class="text-base font-bold text-white">iPod 音乐流 · 功能中心</h3>
              <p class="text-[11px] text-white/50">完整模式快捷导航与系统控制</p>
            </div>
            <div class="flex items-center gap-2">
              <button id="btn-cfhub-full-diy" class="px-3 py-1.5 rounded-full bg-white/10 text-xs text-sky-200">全部设置</button>
              ${closeBtnHtml}
            </div>`;
          bodyEl.innerHTML = `
            <div class="grid grid-cols-2 gap-2.5 pb-1">
              <button id="btn-cfhub-view" class="p-3.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-left space-y-1 transition active:scale-[0.98]">
                <div class="text-sm font-semibold text-white">视图与排序</div>
                <div class="text-[11px] text-white/50">列表 / 海报画布 / iPod 音乐流</div>
              </button>
              <button id="btn-cfhub-playlists" class="p-3.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-left space-y-1 transition active:scale-[0.98]">
                <div class="text-sm font-semibold text-white">歌单筛选</div>
                <div class="text-[11px] text-white/50">在音乐流中打开任意歌单</div>
              </button>
              <button id="btn-cfhub-stats" class="p-3.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-left space-y-1 transition active:scale-[0.98]">
                <div class="text-sm font-semibold text-white">听歌足迹</div>
                <div class="text-[11px] text-white/50">聆听时长与曲库统计</div>
              </button>
              <button id="btn-cfhub-eq" class="p-3.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-left space-y-1 transition active:scale-[0.98]">
                <div class="text-sm font-semibold text-sky-200">FENG EQ STUDIO</div>
                <div class="text-[11px] text-white/50">专业 5 段蜂窝均衡器</div>
              </button>
              <button id="btn-cfhub-import" class="p-3.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-left space-y-1 transition active:scale-[0.98]">
                <div class="text-sm font-semibold text-white">导入 / 关联音乐</div>
                <div class="text-[11px] text-white/50">添加本地歌曲或扫描目录</div>
              </button>
              <button id="btn-cfhub-np-set" class="p-3.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-left space-y-1 transition active:scale-[0.98]">
                <div class="text-sm font-semibold text-white">播放与外观设置</div>
                <div class="text-[11px] text-white/50">定时关闭、倍速、歌词动效</div>
              </button>
            </div>`;
          on('btn-cfhub-view', () => {
            closeAllBottomSheets(true);
            openSortSheet('library');
          });
          on('btn-cfhub-playlists', () => openCanvasPopupSheet('playlists'));
          on('btn-cfhub-stats', () => openCanvasPopupSheet('stats'));
          on('btn-cfhub-eq', () => {
            closeAllBottomSheets(true);
            const modal = $('eq-fullscreen-modal');
            if (modal) {
              modal.classList.remove('translate-y-full');
              applyAudioFxUI();
              startEqCurveLoop();
              syncNativeDockState();
            }
          });
          on('btn-cfhub-import', () => {
            closeAllBottomSheets();
            openAddMusicSheet();
          });
          on('btn-cfhub-np-set', () => {
            closeAllBottomSheets();
            openBottomSheet('sheet-np-settings');
          });
          on('btn-cfhub-full-diy', () => {
            closeAllBottomSheets();
            switchView('diy');
          });
        }

        headerEl.querySelectorAll('.btn-close-sheets').forEach((b) => on(b, 'click', closeAllBottomSheets));
        stopSpineDotLoop();
        openBottomSheet('sheet-canvas-subview');
      }

      const canvasSearchState = {
        open: false,
        query: '',
        matches: [],
        index: 0,
        locatedKey: null,
        panRafId: 0,
        debounceTimer: null
      };

      function getCanvasSearchTabConfig() {
        const tab = state.libTab || 'songs';
        if (tab === 'albums') return { kind: 'album', placeholder: '在专辑画布中定位专辑...' };
        if (tab === 'artists') return { kind: 'artist', placeholder: '在歌手画布中定位歌手...' };
        return { kind: 'song', placeholder: '在歌曲画布中定位歌曲...' };
      }

      function refreshCanvasLocatedHighlight() {
        ['left', 'right'].forEach((side) => {
          const store = canvas2D.fields[side];
          if (!store) return;
          store.pool.forEach((wrap) => {
            const cardEl = wrap._cardEl;
            const card = cardEl?._canvasCard;
            if (!cardEl || !card) return;
            const isLoc = Boolean(canvasSearchState.locatedKey && card.key === canvasSearchState.locatedKey);
            wrap.classList.toggle('is-located-wrap', isLoc);
            cardEl.classList.toggle('canvas-card-located', isLoc);
            if (isLoc) applyCoverAuroraToCard(cardEl, card);
          });
        });
      }

      const cardAuroraColorCache = new Map();
      function applyCoverAuroraToCard(cardEl, card) {
        if (!cardEl || !card) return;
        const cacheKey = card.cover || card.key;
        const applyPalette = ([c1, c2, c3]) => {
          cardEl.style.setProperty('--loc-c1', c1);
          cardEl.style.setProperty('--loc-c2', c2);
          cardEl.style.setProperty('--loc-c3', c3);
        };
        if (cardAuroraColorCache.has(cacheKey)) {
          applyPalette(cardAuroraColorCache.get(cacheKey));
          return;
        }
        // Fallback vivid harmonious trio hashed from card key so cross-origin images also get rich unique aurora
        let h = 2166136261;
        for (let i = 0; i < cacheKey.length; i++) h = Math.imul(h ^ cacheKey.charCodeAt(i), 16777619);
        const baseHue = Math.abs(h) % 360;
        const fallback = [
          `hsl(${baseHue}, 92%, 64%)`,
          `hsl(${(baseHue + 52) % 360}, 90%, 62%)`,
          `hsl(${(baseHue + 118) % 360}, 88%, 60%)`
        ];
        applyPalette(fallback);
        const imgEl = cardEl.querySelector('img');
        if (!imgEl || !imgEl.complete || !imgEl.naturalWidth) return;
        try {
          const cvs = document.createElement('canvas');
          cvs.width = 16; cvs.height = 16;
          const ctx = cvs.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(imgEl, 0, 0, 16, 16);
          const d = ctx.getImageData(0, 0, 16, 16).data;
          const buckets = [];
          for (let i = 0; i < d.length; i += 16) {
            const r = d[i], g = d[i + 1], b = d[i + 2];
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            const sat = max === 0 ? 0 : (max - min) / max;
            buckets.push({ r, g, b, score: sat * 2 + (max / 255) });
          }
          buckets.sort((a, b) => b.score - a.score);
          const boost = (c) => {
            const r = Math.min(255, Math.round(c.r * 1.18 + 24));
            const g = Math.min(255, Math.round(c.g * 1.18 + 24));
            const b = Math.min(255, Math.round(c.b * 1.18 + 24));
            return `rgb(${r}, ${g}, ${b})`;
          };
          const p1 = boost(buckets[0] || { r: 56, g: 189, b: 248 });
          const p2 = boost(buckets[Math.min(5, buckets.length - 1)] || { r: 168, g: 85, b: 247 });
          const p3 = boost(buckets[Math.min(12, buckets.length - 1)] || { r: 45, g: 212, b: 191 });
          const pal = [p1, p2, p3];
          cardAuroraColorCache.set(cacheKey, pal);
          applyPalette(pal);
        } catch {}
      }

      function stopCanvasSearchPan() {
        if (canvasSearchState.panRafId) {
          cancelAnimationFrame(canvasSearchState.panRafId);
          canvasSearchState.panRafId = 0;
        }
      }

      function panCanvasToItem(item) {
        if (!item || !canvas2D.tileW || !canvas2D.tileH) return;
        stopCanvasInertia();
        stopCanvasSearchPan();

        const canvasEl = $('lib-canvas');
        const vh = canvasEl?.clientHeight || window.innerHeight || 700;
        const geom = getSpineLayoutGeometry();
        // Center the target card in the wider visible field beside the spine, accounting for right-field independent offset
        const useRight = geom.rightW >= geom.spineLeft;
        const focusLocalX = useRight ? (geom.rightW * 0.5) : (geom.spineLeft * 0.5);
        const focusScreenY = vh * 0.46;

        const cardCenterX = item.x + item.w * 0.5;
        const cardCenterY = item.y + item.h * 0.5;
        const tW = canvas2D.tileW;
        const tH = canvas2D.tileH;

        const fieldShiftX = useRight ? (tW * 0.5) : 0;
        const fieldShiftY = useRight ? (tH * 0.5) : 0;
        const desiredModX = ((cardCenterX - focusLocalX - fieldShiftX) % tW + tW) % tW;
        const desiredModY = ((cardCenterY - focusScreenY - fieldShiftY) % tH + tH) % tH;
        const curModX = ((canvasScroll.posX % tW) + tW) % tW;
        const curModY = ((canvasScroll.posY % tH) + tH) % tH;

        let dx = desiredModX - curModX;
        if (dx > tW * 0.5) dx -= tW;
        if (dx < -tW * 0.5) dx += tW;

        let dy = desiredModY - curModY;
        if (dy > tH * 0.5) dy -= tH;
        if (dy < -tH * 0.5) dy += tH;

        const startX = canvasScroll.posX;
        const startY = canvasScroll.posY;
        const duration = 380;
        const startTs = performance.now();

        const step = (now) => {
          const p = Math.min(1, (now - startTs) / duration);
          const ease = 1 - Math.pow(1 - p, 3);
          canvasScroll.posX = startX + dx * ease;
          canvasScroll.posY = startY + dy * ease;
          paintCanvasFrame();
          refreshCanvasLocatedHighlight();
          if (p < 1) {
            canvasSearchState.panRafId = requestAnimationFrame(step);
          } else {
            canvasSearchState.panRafId = 0;
          }
        };
        canvasSearchState.panRafId = requestAnimationFrame(step);
      }

      function runCanvasScopedSearch(rawQuery, shouldPan = true) {
        const q = String(rawQuery || '').trim().toLowerCase();
        canvasSearchState.query = q;
        const statusEl = $('canvas-search-status');
        const nextBtn = $('btn-canvas-search-next');

        if (!q) {
          canvasSearchState.matches = [];
          canvasSearchState.index = 0;
          canvasSearchState.locatedKey = null;
          if (statusEl) { statusEl.textContent = ''; statusEl.classList.add('hidden'); }
          if (nextBtn) nextBtn.classList.add('hidden');
          refreshCanvasLocatedHighlight();
          return;
        }

        // Strict per-tab isolation: songs tab ONLY searches song cards, albums ONLY album cards, artists ONLY artist cards
        const { kind } = getCanvasSearchTabConfig();
        const seenKeys = new Set();
        const matches = [];
        for (let i = 0; i < canvas2D.items.length; i++) {
          const it = canvas2D.items[i];
          const card = it.card;
          if (!card || card.kind !== kind) continue;
          if (seenKeys.has(card.key)) continue;
          const titleStr = String(card.title || '').toLowerCase();
          const nameStr = String(card.name || '').toLowerCase();
          if (titleStr.includes(q) || nameStr.includes(q)) {
            seenKeys.add(card.key);
            matches.push(it);
          }
        }

        canvasSearchState.matches = matches;
        canvasSearchState.index = 0;

        if (!matches.length) {
          canvasSearchState.locatedKey = null;
          if (statusEl) {
            statusEl.textContent = '无匹配';
            statusEl.classList.remove('hidden');
          }
          if (nextBtn) nextBtn.classList.add('hidden');
          refreshCanvasLocatedHighlight();
          return;
        }

        const target = matches[0];
        canvasSearchState.locatedKey = target.card.key;
        if (statusEl) {
          statusEl.textContent = `1/${matches.length}`;
          statusEl.classList.remove('hidden');
        }
        if (nextBtn) nextBtn.classList.toggle('hidden', matches.length <= 1);
        refreshCanvasLocatedHighlight();
        if (shouldPan) panCanvasToItem(target);
      }

      function stepCanvasSearchMatch(delta = 1) {
        const list = canvasSearchState.matches;
        if (!list.length) return;
        canvasSearchState.index = (canvasSearchState.index + delta + list.length) % list.length;
        const target = list[canvasSearchState.index];
        canvasSearchState.locatedKey = target.card.key;
        const statusEl = $('canvas-search-status');
        if (statusEl) statusEl.textContent = `${canvasSearchState.index + 1}/${list.length}`;
        refreshCanvasLocatedHighlight();
        panCanvasToItem(target);
      }

      function syncCanvasSearchPlaceholder() {
        const input = $('canvas-search-input');
        if (!input) return;
        const { placeholder } = getCanvasSearchTabConfig();
        input.placeholder = placeholder;
        if (canvasSearchState.open && input.value.trim()) {
          runCanvasScopedSearch(input.value, false);
        } else {
          canvasSearchState.locatedKey = null;
          refreshCanvasLocatedHighlight();
        }
      }

      function openCanvasSearchCapsule() {
        const cap = $('canvas-search-capsule');
        const input = $('canvas-search-input');
        if (!cap || !input) return;
        canvasSearchState.open = true;
        syncCanvasSearchPlaceholder();
        cap.classList.add('is-open');
        setTimeout(() => { try { input.focus(); } catch {} }, 60);
      }

      function closeCanvasSearchCapsule() {
        const cap = $('canvas-search-capsule');
        const input = $('canvas-search-input');
        const statusEl = $('canvas-search-status');
        const nextBtn = $('btn-canvas-search-next');
        stopCanvasSearchPan();
        canvasSearchState.open = false;
        canvasSearchState.query = '';
        canvasSearchState.matches = [];
        canvasSearchState.index = 0;
        canvasSearchState.locatedKey = null;
        if (cap) cap.classList.remove('is-open');
        if (input) { input.value = ''; try { input.blur(); } catch {} }
        if (statusEl) { statusEl.textContent = ''; statusEl.classList.add('hidden'); }
        if (nextBtn) nextBtn.classList.add('hidden');
        refreshCanvasLocatedHighlight();
      }

      function toggleCanvasSearchCapsule() {
        if (canvasSearchState.open) closeCanvasSearchCapsule();
        else openCanvasSearchCapsule();
      }

      function openCanvasCardDetailWithFlip(cardEl, card) {
        if (!card || canvasScroll.flipping) return;
        stopCanvasInertia();
        canvasScroll.flipping = true;
        const wrap = cardEl?._canvasWrap;
        if (wrap) wrap.classList.add('is-flipping');
        if (cardEl) cardEl.classList.add('is-flipping');
        setTimeout(async () => {
          if (card.kind === 'song' && card.trackId) {
            if (card.playlistId) {
              const pl = findPlaylistById(card.playlistId);
              if (pl && (pl.trackIds || []).length) {
                setPlaybackQueue(pl.trackIds, { type: 'playlist', id: pl.id, label: pl.name || '歌单' }, { currentId: card.trackId });
              } else {
                setPlaybackQueue(getSortedTracks().map((t) => t.id), { type: 'library', id: '', label: '全部曲库' }, { currentId: card.trackId });
              }
            } else {
              setPlaybackQueue(getSortedTracks().map((t) => t.id), { type: 'library', id: '', label: '全部曲库' }, { currentId: card.trackId });
            }
            await loadTrack(card.trackId, true);
            saveAppState();
            openNowPlaying();
            setNowPlayingTab('lyrics');
          } else if (card.kind === 'album') {
            openCanvasPopupSheet('album', card.name);
          } else if (card.kind === 'artist') {
            openCanvasPopupSheet('artist', card.name);
          } else if (card.kind === 'playlist' && card.playlistId) {
            state.canvasPlaylistId = card.playlistId;
            canvas2D.lastSig = '';
            renderCanvas();
          }
          setTimeout(() => {
            if (wrap) wrap.classList.remove('is-flipping');
            if (cardEl) cardEl.classList.remove('is-flipping');
            canvasScroll.flipping = false;
          }, 120);
        }, 260);
      }

      function stepCanvasInertia(ts) {
        if (!canvasScroll.lastFrameTs) canvasScroll.lastFrameTs = ts;
        const dt = Math.min(48, Math.max(1, ts - canvasScroll.lastFrameTs));
        canvasScroll.lastFrameTs = ts;
        const stepX = (canvasScroll.velX * dt) / 1000;
        const stepY = (canvasScroll.velY * dt) / 1000;
        canvasScroll.posX += stepX;
        canvasScroll.posY += stepY;
        canvasScroll.spineOffsetX -= stepX / 3;

        const decay = Math.exp(-dt / 280);
        canvasScroll.velX *= decay;
        canvasScroll.velY *= decay;
        paintCanvasFrame();
        if (Math.hypot(canvasScroll.velX, canvasScroll.velY) < 40) {
          stopCanvasInertia();
          return;
        }
        canvasScroll.rafId = requestAnimationFrame(stepCanvasInertia);
      }

      function bindCanvasEventsOnce() {
        if (canvasScroll.eventsBound) return;
        canvasScroll.eventsBound = true;
        const fields = [$('canvas-field-left'), $('canvas-field-right')].filter(Boolean);

        const clearLongPress = () => {
          if (canvasScroll.longPressTimer) {
            clearTimeout(canvasScroll.longPressTimer);
            canvasScroll.longPressTimer = null;
          }
        };

        const beginPan = (clientX, clientY, target) => {
          stopCanvasInertia();
          stopCanvasSearchPan();
          canvasScroll.dragging = true;
          canvasScroll.startX = clientX;
          canvasScroll.startY = clientY;
          canvasScroll.lastX = clientX;
          canvasScroll.lastY = clientY;
          canvasScroll.totalDist = 0;
          canvasScroll.scrubbed = false;
          canvasScroll.longPressTriggered = false;
          canvasScroll.samples = [{ x: clientX, y: clientY, ts: performance.now() }];
          const cardEl = target && target.closest ? target.closest('.canvas-card') : null;
          canvasScroll.longPressCard = cardEl && cardEl._canvasCard ? cardEl._canvasCard : null;
          clearLongPress();
          if (canvasScroll.longPressCard) {
            const targetCard = canvasScroll.longPressCard;
            canvasScroll.longPressTimer = setTimeout(() => {
              canvasScroll.longPressTimer = null;
              if (canvasScroll.dragging && !canvasScroll.scrubbed && canvasScroll.totalDist <= 8) {
                canvasScroll.longPressTriggered = true;
                canvasScroll.scrubbed = true;
                if (targetCard.kind === 'album' || targetCard.kind === 'artist') {
                  suppressNextClickHaptic(420);
                  triggerHaptic(14);
                  openCanvasPopupSheet(targetCard.kind, targetCard.name);
                } else {
                  playCanvasCardDirect(targetCard);
                }
              }
            }, 450);
          }
        };

        const movePan = (clientX, clientY) => {
          if (!canvasScroll.dragging) return;
          const dxTotal = clientX - canvasScroll.startX;
          const dyTotal = clientY - canvasScroll.startY;
          canvasScroll.totalDist = Math.max(canvasScroll.totalDist, Math.hypot(dxTotal, dyTotal));
          if (canvasScroll.totalDist > 8) {
            canvasScroll.scrubbed = true;
            clearLongPress();
          }
          const dx = clientX - canvasScroll.lastX;
          const dy = clientY - canvasScroll.lastY;
          canvasScroll.lastX = clientX;
          canvasScroll.lastY = clientY;

          canvasScroll.posX -= dx;
          canvasScroll.posY -= dy;
          canvasScroll.spineOffsetX += dx / 3;

          const now = performance.now();
          canvasScroll.samples.push({ x: clientX, y: clientY, ts: now });
          while (canvasScroll.samples.length > 2 && now - canvasScroll.samples[0].ts > 80) {
            canvasScroll.samples.shift();
          }
          paintCanvasFrame();
        };

        const endPan = () => {
          clearLongPress();
          if (!canvasScroll.dragging) return;
          canvasScroll.dragging = false;
          if (canvasScroll.scrubbed && canvasScroll.samples.length >= 2) {
            const first = canvasScroll.samples[0];
            const last = canvasScroll.samples[canvasScroll.samples.length - 1];
            const dt = Math.max(8, last.ts - first.ts);
            const rawVx = (-(last.x - first.x) / dt) * 1000;
            const rawVy = (-(last.y - first.y) / dt) * 1000;
            const speed = Math.hypot(rawVx, rawVy);
            if (speed >= 40) {
              const scale = speed > 4000 ? 4000 / speed : 1;
              canvasScroll.velX = rawVx * scale;
              canvasScroll.velY = rawVy * scale;
              canvasScroll.lastFrameTs = 0;
              canvasScroll.rafId = requestAnimationFrame(stepCanvasInertia);
            }
          }
          setTimeout(() => { canvasScroll.scrubbed = false; }, 60);
        };

        fields.forEach((field) => {
          field.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            const t = e.touches[0];
            beginPan(t.clientX, t.clientY, e.target);
          }, { passive: true });

          field.addEventListener('touchmove', (e) => {
            if (!canvasScroll.dragging || e.touches.length !== 1) return;
            if (e.cancelable) e.preventDefault();
            const t = e.touches[0];
            movePan(t.clientX, t.clientY);
          }, { passive: false });

          field.addEventListener('touchend', endPan, { passive: true });
          field.addEventListener('touchcancel', endPan, { passive: true });

          field.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            beginPan(e.clientX, e.clientY, e.target);
          });

          field.addEventListener('wheel', (e) => {
            e.preventDefault();
            stopCanvasInertia();
            stopCanvasSearchPan();
            canvasScroll.posX += e.deltaX;
            canvasScroll.posY += e.deltaY;
            canvasScroll.spineOffsetX -= e.deltaX / 3;
            paintCanvasFrame();
          }, { passive: false });

          field.addEventListener('contextmenu', (e) => {
            e.preventDefault();
          });

          field.addEventListener('click', (e) => {
            if (canvasScroll.scrubbed || canvasScroll.longPressTriggered) {
              e.preventDefault();
              e.stopPropagation();
              return;
            }
            const cardEl = e.target.closest('.canvas-card');
            if (cardEl && cardEl._canvasCard) {
              openCanvasCardDetailWithFlip(cardEl, cardEl._canvasCard);
            }
          });
        });

        window.addEventListener('mousemove', (e) => {
          if (!canvasScroll.dragging) return;
          movePan(e.clientX, e.clientY);
        });
        window.addEventListener('mouseup', () => {
          if (canvasScroll.dragging) endPan();
        });

        document.querySelectorAll('[data-canvas-tab]').forEach((btn) => {
          on(btn, 'click', (e) => {
            e.stopPropagation();
            state.canvasPlaylistId = null;
            setLibraryTab(btn.dataset.canvasTab);
            syncCanvasSearchPlaceholder();
          });
        });
        on('btn-canvas-playlist-clear', (e) => {
          e.stopPropagation();
          state.canvasPlaylistId = null;
          canvas2D.lastSig = '';
          renderCanvas();
        });
        on('btn-canvas-fold-spine', (e) => {
          e.stopPropagation();
          const foldBtn = $('btn-canvas-fold-spine');
          if (foldBtn && foldBtn.classList.contains('is-dropping')) return;
          if (foldBtn) foldBtn.classList.add('is-dropping');
          setTimeout(() => {
            state.canvasSpineCollapsed = true;
            stopSpineDotLoop();
            canvasLayoutCache.lastSpineLeft = -1;
            paintCanvasFrame();
            if (foldBtn) foldBtn.classList.remove('is-dropping');
          }, 310);
        });
        on('btn-canvas-unfold-spine', (e) => {
          e.stopPropagation();
          const unfoldBtn = $('btn-canvas-unfold-spine');
          const edgeFlash = $('canvas-edge-tech-flash');
          if (unfoldBtn && unfoldBtn.classList.contains('is-unfolding')) return;
          if (unfoldBtn) unfoldBtn.classList.add('is-unfolding');
          setTimeout(() => {
            if (edgeFlash) {
              edgeFlash.classList.remove('is-flashing');
              void edgeFlash.offsetWidth;
              edgeFlash.classList.add('is-flashing');
            }
          }, 130);
          setTimeout(() => {
            state.canvasSpineCollapsed = false;
            canvasLayoutCache.lastSpineLeft = -1;
            paintCanvasFrame();
            startSpineDotLoop();
            if (unfoldBtn) unfoldBtn.classList.remove('is-unfolding');
          }, 340);
          setTimeout(() => {
            if (edgeFlash) edgeFlash.classList.remove('is-flashing');
          }, 760);
        });
        on('btn-canvas-fortune', (e) => {
          e.stopPropagation();
          const fBtn = $('btn-daily-fortune');
          if (fBtn) fBtn.click();
        });
        on('btn-canvas-playlists', (e) => {
          e.stopPropagation();
          openCanvasPopupSheet('playlists');
        });
        on('btn-canvas-diy', (e) => {
          e.stopPropagation();
          openCanvasPopupSheet('diy');
        });
        on('btn-canvas-search', (e) => {
          e.stopPropagation();
          toggleCanvasSearchCapsule();
        });
        on('btn-canvas-search-close', (e) => {
          e.stopPropagation();
          closeCanvasSearchCapsule();
        });
        on('btn-canvas-search-next', (e) => {
          e.stopPropagation();
          stepCanvasSearchMatch(1);
        });
        const canvasJumpIdxBtn = $('btn-canvas-jump-index');
        if (canvasJumpIdxBtn) {
          let lastCanvasJumpAt = 0;
          let canvasJumpTx = 0;
          let canvasJumpTy = 0;
          const fireCanvasJumpIdx = () => {
            const now = Date.now();
            if (now - lastCanvasJumpAt < 350) return;
            lastCanvasJumpAt = now;
            openCanvasIndexSheet();
          };
          canvasJumpIdxBtn.addEventListener('touchstart', (e) => {
            e.stopPropagation();
            const t = e.touches && e.touches[0];
            if (t) { canvasJumpTx = t.clientX; canvasJumpTy = t.clientY; }
          }, { passive: true });
          canvasJumpIdxBtn.addEventListener('touchend', (e) => {
            e.stopPropagation();
            const t = e.changedTouches && e.changedTouches[0];
            if (t && Math.hypot(t.clientX - canvasJumpTx, t.clientY - canvasJumpTy) > 16) return;
            if (e.cancelable) e.preventDefault();
            fireCanvasJumpIdx();
          }, { passive: false });
          canvasJumpIdxBtn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
          });
          canvasJumpIdxBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            fireCanvasJumpIdx();
          });
        }
        const cSearchInput = $('canvas-search-input');
        if (cSearchInput) {
          cSearchInput.addEventListener('input', () => {
            if (canvasSearchState.debounceTimer) clearTimeout(canvasSearchState.debounceTimer);
            canvasSearchState.debounceTimer = setTimeout(() => {
              runCanvasScopedSearch(cSearchInput.value, true);
            }, 120);
          });
          cSearchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (canvasSearchState.matches.length > 1) stepCanvasSearchMatch(1);
              else runCanvasScopedSearch(cSearchInput.value, true);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              closeCanvasSearchCapsule();
            }
          });
        }

        on('btn-canvas-prev', (e) => {
          e.stopPropagation();
          playPrev();
        });
        on('btn-canvas-playpause', (e) => {
          e.stopPropagation();
          togglePlayPause();
        });
        on('btn-canvas-next', (e) => {
          e.stopPropagation();
          playNext(true);
        });
        on('btn-canvas-np', (e) => {
          e.stopPropagation();
          if (state.currentTrackId) openNowPlaying();
          else showToast('当前暂无正在播放的歌曲');
        });
        on('btn-canvas-view-sort', (e) => {
          e.stopPropagation();
          closeCanvasSearchCapsule();
          const tab = state.libTab || 'songs';
          const ctx = !state.canvasPlaylistId && (tab === 'albums' || tab === 'artists') ? tab : 'library';
          openSortSheet(ctx);
        });

        const handleCanvasViewportChange = () => {
          refreshCanvasViewportMetrics();
          if (state.activeView === 'library' && state.libViewMode === 'canvas') {
            renderCanvas();
          }
        };
        window.addEventListener('resize', handleCanvasViewportChange);
        window.addEventListener('orientationchange', () => {
          setTimeout(handleCanvasViewportChange, 120);
          setTimeout(handleCanvasViewportChange, 320);
        });
        if (window.visualViewport) {
          window.visualViewport.addEventListener('resize', handleCanvasViewportChange);
        }
        const libCanvasEl = $('lib-canvas');
        if (libCanvasEl && typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(() => {
            if (state.activeView === 'library' && state.libViewMode === 'canvas' && !libCanvasEl.classList.contains('hidden')) {
              handleCanvasViewportChange();
            }
          });
          ro.observe(libCanvasEl);
        }
      }

      function renderCanvas() {
        const canvasEl = $('lib-canvas');
        const wl = $('canvas-world-left');
        const wr = $('canvas-world-right');
        if (!canvasEl || !wl || !wr) return;
        bindCanvasEventsOnce();
        syncCanvasSpineUI();

        const tab = state.libTab || 'songs';
        const plBanner = $('canvas-playlist-banner');
        const plBannerTitle = $('canvas-playlist-banner-title');
        if (plBanner && plBannerTitle) {
          const activePl = state.canvasPlaylistId ? (state.playlists || []).find((p) => p.id === state.canvasPlaylistId) : null;
          plBanner.classList.toggle('hidden', !activePl);
          if (activePl) plBannerTitle.textContent = `歌单 · ${activePl.name}`;
        }

        const emptyOverlay = $('canvas-empty-overlay');
        const baseCards = buildCanvasBaseCards(tab);
        if (!baseCards.length) {
          canvas2D.lastSig = '';
          wl.innerHTML = '';
          wr.innerHTML = '';
          canvas2D.items = [];
          canvas2D.tileW = 0;
          canvas2D.tileH = 0;
          ['left', 'right'].forEach((s) => {
            canvas2D.fields[s].pool.clear();
            canvas2D.fields[s].freePool = [];
          });
          if (emptyOverlay) emptyOverlay.classList.remove('hidden');
          return;
        }
        if (emptyOverlay) emptyOverlay.classList.add('hidden');

        const mixedCards = state.canvasPlaylistId ? baseCards : mixPlaylistsIntoCards(baseCards, tab);
        const unitBucket = window.innerWidth < 430 ? 92 : 108;
        const nextSig = `${tab}|${state.canvasPlaylistId || ''}|${unitBucket}|${mixedCards.map((c) => c.key).join(',')}`;
        if (canvas2D.lastSig === nextSig && canvas2D.items.length > 0) {
          // Zero-flicker fast path: card wall unchanged (e.g. play/pause/next song) — update highlights & frame only
          paintCanvasFrame();
          syncCanvasNowPlaying();
          if (!state.canvasSpineCollapsed) startSpineDotLoop();
          return;
        }
        canvas2D.lastSig = nextSig;

        wl.innerHTML = '';
        wr.innerHTML = '';
        ['left', 'right'].forEach((s) => {
          canvas2D.fields[s].pool.clear();
          canvas2D.fields[s].freePool = [];
        });

        const built = build2DBentoTile(mixedCards);
        canvas2D.items = built.items;
        canvas2D.tileW = built.tileW;
        canvas2D.tileH = built.tileH;

        const saved = canvasPosByTab[tab] || { x: 0, y: 0, spineX: 0 };
        canvasScroll.posX = built.tileW > 0 ? (((saved.x % built.tileW) + built.tileW) % built.tileW) : 0;
        canvasScroll.posY = built.tileH > 0 ? (((saved.y % built.tileH) + built.tileH) % built.tileH) : 0;
        // Keep canvasScroll.spineOffsetX unified across all 3 library tabs
        const geom = applySplitSpineLayout();
        paintCanvasFrame();
        updateSpineDynamicGlow(geom, true);
        startSpineDotLoop();
      }

