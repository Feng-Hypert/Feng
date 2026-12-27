      // =========================================================================
      // §14 METADATA FETCH ENGINE (MusicBrainz + Cover Art Archive + Wikipedia)
      // - Read-only display layer; never auto-mutates user file tags or customMeta.
      // - Stored in IndexedDB `metaCache` (excluded from JSON backups).
      // =========================================================================
      const META_CACHE_MISS_TTL_MS = 7 * 24 * 3600 * 1000;
      let mbQueueTail = Promise.resolve();
      let mbLastRequestAt = 0;

      function mbEnqueue(taskFn) {
        const run = async () => {
          const waitMs = Math.max(0, 1050 - (Date.now() - mbLastRequestAt));
          if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
          mbLastRequestAt = Date.now();
          return await taskFn();
        };
        const next = mbQueueTail.then(run, run);
        mbQueueTail = next.catch(() => {});
        return next;
      }

      function normalizeMetaQuery(str) {
        return String(str || '')
          .replace(/[\(\[【（][^\)\]】）]*(remaster|deluxe|edition|explicit|bonus|version|live|ost|soundtrack|single|ep|flac|hi-res|clean|disc\s*\d+)[^\)\]】）]*[\)\]】）]/gi, ' ')
          .replace(/[\(\[【（][^\)\]】）]*[\)\]】）]/g, ' ')
          .replace(/\b(feat\.?|ft\.?|featuring)\b.*$/i, ' ')
          .replace(/[-–—]\s*(single|ep|remaster(ed)?|deluxe|live)\b.*$/i, ' ')
          .replace(/[\u2018\u2019'`".,!?;:·•/\\|+~]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
      }

      function metaNameSimilarity(a, b) {
        const na = normalizeMetaQuery(a);
        const nb = normalizeMetaQuery(b);
        if (!na || !nb) return 0;
        if (na === nb) return 1;
        if (na.includes(nb) || nb.includes(na)) {
          const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
          return ratio >= 0.55 ? 0.82 + ratio * 0.15 : ratio;
        }
        const sa = new Set(na.split(' ').filter(Boolean));
        const sb = new Set(nb.split(' ').filter(Boolean));
        if (!sa.size || !sb.size) return 0;
        let inter = 0;
        for (const w of sa) if (sb.has(w)) inter++;
        return (2 * inter) / (sa.size + sb.size);
      }

      function escapeMbLucene(str) {
        return String(str || '').replace(/([+\-!(){}\[\]^"~*?:\\/])/g, '\\$1').trim();
      }

      async function fetchJsonWithTimeout(url, timeoutMs = 8000, signal = null) {
        try {
          const resp = await fengHttpRequest({
            method: 'GET',
            url: String(url),
            headers: {
              Accept: 'application/json',
              'User-Agent': 'FENG-MUSIC/__FENG_APP_VERSION__ (https://github.com/Feng-Hypert/Feng)'
            },
            timeoutMs: Number(timeoutMs) || 8000,
            signal,
            retries: 1,
            shouldEncodeUrlParams: false,
            requireHttps: true
          });
          const status = Number(resp?.status || 0);
          if (status < 200 || status >= 300) return { ok: false, status, data: null };
          const data = typeof resp.data === 'string' ? safeJsonParse(resp.data, null) : resp.data;
          return { ok: data !== null, status, data };
        } catch (err) {
          return { ok: false, status: 0, error: sanitizeSensitiveText(err?.message || err), data: null };
        }
      }

      async function fetchAlbumMetadata(albumName, artistName, forceRefresh = false) {
        const normAlbum = normalizeMetaQuery(albumName);
        const isUnknownArtist = !artistName || artistName === '未知歌手' || artistName === '群星' || artistName === 'Various Artists';
        const normArtist = isUnknownArtist ? '' : normalizeMetaQuery(artistName);
        const cacheKey = `album:${normArtist}|${normAlbum}`;

        if (!forceRefresh) {
          const cached = await dbGet('metaCache', cacheKey);
          if (cached) {
            if (cached.found || (Date.now() - (cached.fetchedAt || 0) < META_CACHE_MISS_TTL_MS)) {
              return cached;
            }
          }
        }

        if (!normAlbum || albumName === '未知专辑') {
          return { key: cacheKey, type: 'album', found: false, fetchedAt: Date.now() };
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const cached = await dbGet('metaCache', cacheKey);
          return cached || { key: cacheKey, type: 'album', found: false, offline: true, fetchedAt: Date.now() };
        }

        const qParts = [`release:"${escapeMbLucene(normAlbum)}"`];
        if (normArtist) qParts.push(`artist:"${escapeMbLucene(normArtist)}"`);
        const searchUrl = `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(qParts.join(' AND '))}&fmt=json&limit=6`;
        const searchRes = await mbEnqueue(() => fetchJsonWithTimeout(searchUrl, 8500));
        if (!searchRes.ok) {
          // Network or CORS error: do not overwrite valid cache
          const fallback = await dbGet('metaCache', cacheKey);
          return fallback || { key: cacheKey, type: 'album', found: false, networkError: true, fetchedAt: Date.now() };
        }

        const releases = Array.isArray(searchRes.data?.releases) ? searchRes.data.releases : [];
        let best = null;
        for (const rel of releases) {
          const mbScore = Number(rel.score || 0);
          if (mbScore < 80) continue;
          const titleSim = metaNameSimilarity(rel.title, albumName);
          const relArtist = (rel['artist-credit'] || []).map((a) => a.name || a.artist?.name || '').join(' ');
          const artistSim = normArtist ? metaNameSimilarity(relArtist, artistName) : 1;
          if (titleSim >= 0.65 && artistSim >= 0.6) {
            const combined = mbScore * 0.5 + titleSim * 30 + artistSim * 20;
            if (!best || combined > best.combined) {
              best = { rel, combined };
            }
          }
        }

        if (!best) {
          const miss = { key: cacheKey, type: 'album', found: false, fetchedAt: Date.now() };
          await dbPut('metaCache', miss);
          return miss;
        }

        const mbid = best.rel.id;
        const detailUrl = `https://musicbrainz.org/ws/2/release/${encodeURIComponent(mbid)}?inc=labels+recordings+genres+tags&fmt=json`;
        const detailRes = await mbEnqueue(() => fetchJsonWithTimeout(detailUrl, 8500));
        const d = detailRes.ok && detailRes.data ? detailRes.data : best.rel;

        const labelNames = [...new Set((d['label-info'] || []).map((li) => li.label?.name).filter(Boolean))];
        const genreNames = [...new Set([
          ...(d.genres || []).map((g) => g.name),
          ...(d.tags || []).filter((t) => (t.count || 0) >= 1).map((t) => t.name)
        ].filter(Boolean))].slice(0, 4);

        const tracklist = [];
        for (const medium of (d.media || [])) {
          for (const tr of (medium.tracks || [])) {
            tracklist.push({
              num: tr.number || String(tracklist.length + 1),
              title: tr.title || tr.recording?.title || '',
              lengthMs: Number(tr.length || tr.recording?.length || 0)
            });
          }
        }

        const hasFrontArt = Boolean(d['cover-art-archive']?.front || best.rel['cover-art-archive']?.front);
        const record = {
          key: cacheKey,
          type: 'album',
          found: true,
          mbid,
          title: d.title || best.rel.title || albumName,
          releaseDate: d.date || best.rel.date || '',
          country: d.country || best.rel.country || '',
          label: labelNames.join(' / '),
          genres: genreNames,
          tracklist: tracklist.slice(0, 60),
          caaCoverUrl: hasFrontArt ? `https://coverartarchive.org/release/${encodeURIComponent(mbid)}/front-500` : '',
          fetchedAt: Date.now()
        };
        await dbPut('metaCache', record);
        return record;
      }

      async function fetchWikiSummaryFromExactTitle(lang, pageTitle) {
        if (!lang || !pageTitle) return null;
        const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pageTitle)}`;
        const res = await fetchJsonWithTimeout(url, 6500);
        const page = res.ok ? res.data : null;
        if (!page || page.type === 'disambiguation' || !page.extract) return null;
        return {
          lang,
          title: page.title || pageTitle,
          bio: String(page.extract || '').trim(),
          photoUrl: page.thumbnail?.source || page.originalimage?.source || ''
        };
      }

      async function fetchWikiFromMusicBrainzRelations(relations) {
        if (!Array.isArray(relations) || !relations.length) return null;
        let zhTitle = '';
        let enTitle = '';
        let wikidataId = '';

        for (const rel of relations) {
          const targetUrl = String(rel?.url?.resource || '');
          if (!targetUrl) continue;
          const wikiMatch = targetUrl.match(/^https?:\/\/([a-z-]+)\.wikipedia\.org\/wiki\/(.+)$/i);
          if (wikiMatch) {
            const lang = wikiMatch[1].toLowerCase();
            const title = decodeURIComponent(wikiMatch[2].split('#')[0]).replace(/_/g, ' ');
            if (lang === 'zh' && !zhTitle) zhTitle = title;
            else if (lang === 'en' && !enTitle) enTitle = title;
            continue;
          }
          const wdMatch = targetUrl.match(/wikidata\.org\/(?:wiki|entity)\/(Q\d+)/i);
          if (wdMatch && !wikidataId) {
            wikidataId = wdMatch[1].toUpperCase();
          }
        }

        // If Wikidata link exists and zhwiki not yet known, resolve zhwiki/enwiki sitelinks
        if (wikidataId && (!zhTitle || !enTitle)) {
          const wdUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(wikidataId)}&props=sitelinks&sitefilter=zhwiki|enwiki&format=json&origin=*`;
          const wdRes = await fetchJsonWithTimeout(wdUrl, 6500);
          const sitelinks = wdRes.ok ? wdRes.data?.entities?.[wikidataId]?.sitelinks : null;
          if (sitelinks?.zhwiki?.title && !zhTitle) zhTitle = sitelinks.zhwiki.title;
          if (sitelinks?.enwiki?.title && !enTitle) enTitle = sitelinks.enwiki.title;
        }

        if (zhTitle) {
          const zh = await fetchWikiSummaryFromExactTitle('zh', zhTitle);
          if (zh) return zh;
        }
        if (enTitle) {
          const en = await fetchWikiSummaryFromExactTitle('en', enTitle);
          if (en) return en;
        }
        return null;
      }

      async function fetchArtistMetadata(artistName, forceRefresh = false) {
        const normArtist = normalizeMetaQuery(artistName);
        // v2 cache key invalidates any legacy raw-search Wikipedia mismatches (e.g. Aviva plc)
        const cacheKey = `artist2:${normArtist}`;

        if (!forceRefresh) {
          const cached = await dbGet('metaCache', cacheKey);
          if (cached) {
            if (cached.found || (Date.now() - (cached.fetchedAt || 0) < META_CACHE_MISS_TTL_MS)) {
              return cached;
            }
          }
        }

        if (!normArtist || artistName === '未知歌手' || artistName === '群星' || artistName === 'Various Artists') {
          return { key: cacheKey, type: 'artist', found: false, fetchedAt: Date.now() };
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const cached = await dbGet('metaCache', cacheKey);
          return cached || { key: cacheKey, type: 'artist', found: false, offline: true, fetchedAt: Date.now() };
        }

        // 1. MusicBrainz artist search (strictly no direct Wikipedia name search)
        const mbUrl = `https://musicbrainz.org/ws/2/artist/?query=${encodeURIComponent(`artist:"${escapeMbLucene(normArtist)}"`)}&fmt=json&limit=5`;
        const mbRes = await mbEnqueue(() => fetchJsonWithTimeout(mbUrl, 8500));
        let mbArtist = null;
        if (mbRes.ok && Array.isArray(mbRes.data?.artists)) {
          for (const a of mbRes.data.artists) {
            const score = Number(a.score || 0);
            if (score < 85) continue;
            const sim = Math.max(
              metaNameSimilarity(a.name, artistName),
              metaNameSimilarity(a['sort-name'], artistName),
              ...(a.aliases || []).map((al) => metaNameSimilarity(al.name, artistName))
            );
            if (sim >= 0.72) {
              mbArtist = a;
              break;
            }
          }
        }

        if (!mbArtist) {
          if (!mbRes.ok) {
            const fallback = await dbGet('metaCache', cacheKey);
            return fallback || { key: cacheKey, type: 'artist', found: false, networkError: true, fetchedAt: Date.now() };
          }
          const miss = { key: cacheKey, type: 'artist', found: false, fetchedAt: Date.now() };
          await dbPut('metaCache', miss);
          return miss;
        }

        // 2. Fetch MusicBrainz artist detail with url-rels to resolve exact Wikipedia/Wikidata link
        const detailUrl = `https://musicbrainz.org/ws/2/artist/${encodeURIComponent(mbArtist.id)}?inc=url-rels+tags+genres&fmt=json`;
        const detailRes = await mbEnqueue(() => fetchJsonWithTimeout(detailUrl, 8500));
        const d = detailRes.ok && detailRes.data ? detailRes.data : mbArtist;
        const wiki = await fetchWikiFromMusicBrainzRelations(d.relations || []);

        const lifeBegin = d?.['life-span']?.begin ? String(d['life-span'].begin).slice(0, 4) : '';
        const lifeEnd = d?.['life-span']?.end ? String(d['life-span'].end).slice(0, 4) : '';
        const activeYears = lifeBegin ? `${lifeBegin}${lifeEnd ? `–${lifeEnd}` : '–至今'}` : '';
        const area = d?.area?.name || d?.['begin-area']?.name || '';
        const tags = [...new Set([
          ...(d?.genres || []).map((g) => g.name),
          ...(d?.tags || []).filter((t) => (t.count || 0) >= 1).map((t) => t.name)
        ].filter(Boolean))].slice(0, 4);

        const record = {
          key: cacheKey,
          type: 'artist',
          found: true,
          mbid: d?.id || mbArtist.id || '',
          name: d?.name || artistName,
          area,
          activeYears,
          tags,
          bio: wiki?.bio || '',
          photoUrl: wiki?.photoUrl || '',
          wikiLang: wiki?.lang || '',
          fetchedAt: Date.now()
        };
        await dbPut('metaCache', record);
        return record;
      }

      async function fetchRemoteImageDataUrl(imgUrl) {
        if (!imgUrl || !/^https?:\/\//i.test(imgUrl)) return '';
        try {
          const resp = await fengHttpRequest({
            method: 'GET',
            url: String(imgUrl),
            responseType: 'blob',
            timeoutMs: 8000,
            retries: 1,
            allowHttp: true
          });
          if (resp && resp.status >= 200 && resp.status < 300 && typeof resp.data === 'string' && resp.data.length > 32) {
            const hdrs = resp.headers || {};
            const ctKey = Object.keys(hdrs).find((k) => k.toLowerCase() === 'content-type');
            const mime = (ctKey && String(hdrs[ctKey]).split(';')[0].trim()) || 'image/jpeg';
            return resp.data.startsWith('data:') ? resp.data : `data:${mime};base64,${resp.data}`;
          }
        } catch {}
        return '';
      }

      async function applyCaaCoverToAlbum(albumName, matchedTracks, caaCoverUrl) {
        if (!caaCoverUrl || !matchedTracks.length) return;
        showToast('正在获取封面...');
        let coverValue = caaCoverUrl;
        try {
          const fetched = await fetchRemoteImageDataUrl(caaCoverUrl);
          if (fetched && fetched.startsWith('data:')) coverValue = fetched;
        } catch {}
        for (const t of matchedTracks) {
          if (!state.customMeta[t.id]) state.customMeta[t.id] = {};
          state.customMeta[t.id].cover = coverValue;
        }
        await saveAppState();
        renderAlbums();
        renderLibrary();
        if (state.activeGroup?.type === 'album' && state.activeGroup?.name === albumName) {
          openGroupDetail('album', albumName);
        }
        showToast('已将此封面应用到当前专辑');
      }

      function renderAlbumMetaCardContent(container, albumName, artistName, matchedTracks, hasLocalCover, meta) {
        if (!container) return;
        const refreshBtnHtml = `<button id="btn-album-meta-refresh" class="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[11px] text-white/80 transition active:scale-95">刷新资料</button>`;
        if (!meta || !meta.found) {
          container.innerHTML = `
            <div class="clear-liquid-card rounded-2xl p-3.5 flex items-center justify-between gap-3">
              <div class="text-xs text-white/50">${meta?.offline ? '离线状态，暂无缓存资料' : '未找到资料'}</div>
              ${refreshBtnHtml}
            </div>`;
        } else {
          const infoItems = [];
          if (meta.releaseDate) infoItems.push(`<span class="px-2 py-0.5 rounded-full bg-white/10 text-[11px] text-white/85 tabular-nums">发行：${escapeHtml(meta.releaseDate)}</span>`);
          if (meta.label) infoItems.push(`<span class="px-2 py-0.5 rounded-full bg-white/10 text-[11px] text-white/85">厂牌：${escapeHtml(meta.label)}</span>`);
          if (meta.genres && meta.genres.length) infoItems.push(`<span class="px-2 py-0.5 rounded-full bg-sky-400/15 border border-sky-300/25 text-[11px] text-sky-200">${escapeHtml(meta.genres.join(' · '))}</span>`);

          const caaOfferHtml = (!hasLocalCover && meta.caaCoverUrl) ? `
            <div class="mt-3 pt-3 border-t border-white/10 flex items-center justify-between gap-3">
              <div class="flex items-center gap-2.5 min-w-0">
                <img src="${escapeHtml(meta.caaCoverUrl)}" alt="" loading="lazy" decoding="async" class="w-10 h-10 rounded-lg object-cover border border-white/15 shrink-0" />
                <div class="min-w-0">
                  <div class="text-xs font-medium text-white/90 truncate">发现 Cover Art Archive 专辑封面</div>
                  <div class="text-[11px] text-white/50">仅在你确认后应用，不修改音频文件</div>
                </div>
              </div>
              <button id="btn-album-apply-caa" class="px-3 py-1.5 rounded-full bg-sky-400/25 hover:bg-sky-400/35 border border-sky-300/35 text-[11px] font-semibold text-white shrink-0 active:scale-95 transition">使用此封面</button>
            </div>` : '';

          const localNormTitles = matchedTracks.map((t) => normalizeMetaQuery(t.title));
          const tracklistHtml = (meta.tracklist && meta.tracklist.length) ? `
            <details class="mt-3 pt-2.5 border-t border-white/10">
              <summary class="text-xs font-medium text-white/75 cursor-pointer select-none flex items-center justify-between">
                <span>官方曲目表对照（共 ${meta.tracklist.length} 首）</span>
                <span class="text-[11px] text-white/45">展开查看</span>
              </summary>
              <div class="mt-2 space-y-1 max-h-56 overflow-y-auto no-scrollbar">
                ${meta.tracklist.map((tr) => {
                  const hasLocal = localNormTitles.some((lt) => metaNameSimilarity(lt, tr.title) >= 0.72);
                  return `
                    <div class="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-lg ${hasLocal ? 'text-white/85 bg-white/5' : 'text-white/35'}">
                      <div class="flex items-center gap-2 min-w-0">
                        <span class="w-5 text-[10px] tabular-nums text-white/40 shrink-0">${escapeHtml(tr.num)}</span>
                        <span class="truncate">${escapeHtml(tr.title)}</span>
                      </div>
                      <span class="text-[10px] shrink-0 ${hasLocal ? 'text-emerald-300/90' : 'text-white/35'}">${hasLocal ? '已拥有' : '本地缺失'}</span>
                    </div>`;
                }).join('')}
              </div>
            </details>` : '';

          container.innerHTML = `
            <div class="clear-liquid-card rounded-2xl p-3.5 text-left">
              <div class="flex items-center justify-between gap-2 mb-2">
                <span class="text-xs font-semibold text-white/85">专辑资料 · MusicBrainz</span>
                ${refreshBtnHtml}
              </div>
              <div class="flex flex-wrap gap-1.5">
                ${infoItems.length ? infoItems.join('') : '<span class="text-xs text-white/50">暂无更多发行信息</span>'}
              </div>
              ${caaOfferHtml}
              ${tracklistHtml}
            </div>`;
        }

        const refreshBtn = $('btn-album-meta-refresh');
        if (refreshBtn) {
          on(refreshBtn, 'click', async () => {
            refreshBtn.textContent = '刷新中...';
            refreshBtn.disabled = true;
            const fresh = await fetchAlbumMetadata(albumName, artistName, true);
            if (state.activeGroup?.type === 'album' && state.activeGroup?.name === albumName) {
              renderAlbumMetaCardContent(container, albumName, artistName, matchedTracks, hasLocalCover, fresh);
            }
          });
        }
        const applyCaaBtn = $('btn-album-apply-caa');
        if (applyCaaBtn && meta?.caaCoverUrl) {
          on(applyCaaBtn, 'click', () => applyCaaCoverToAlbum(albumName, matchedTracks, meta.caaCoverUrl));
        }
      }

      function renderArtistMetaIntoPage(artistName, meta) {
        const bioBox = $('artist-meta-bio-box');
        const factsEl = $('artist-meta-facts');
        const avatarWrap = $('artist-hero-avatar');
        const refreshBtnHtml = `<button id="btn-artist-meta-refresh" class="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[11px] text-white/80 transition active:scale-95 shrink-0">刷新资料</button>`;

        if (factsEl) {
          if (meta?.found) {
            const parts = [meta.area, meta.activeYears, ...(meta.tags || []).slice(0, 2)].filter(Boolean);
            factsEl.textContent = parts.join(' · ');
            factsEl.classList.toggle('hidden', !parts.length);
          } else {
            factsEl.textContent = '';
            factsEl.classList.add('hidden');
          }
        }

        if (avatarWrap && meta?.found && meta.photoUrl) {
          avatarWrap.innerHTML = `<img src="${escapeHtml(meta.photoUrl)}" alt="${escapeHtml(artistName)}" class="w-full h-full object-cover" />`;
        }

        if (bioBox) {
          if (!meta || !meta.found || (!meta.bio && !meta.area && !meta.activeYears)) {
            bioBox.innerHTML = `
              <div class="flex items-center justify-between gap-3">
                <span class="text-xs text-white/50">${meta?.offline ? '离线状态，暂无缓存资料' : '未找到资料'}</span>
                ${refreshBtnHtml}
              </div>`;
          } else {
            const bioText = meta.bio || '暂无详细简介';
            const isLong = bioText.length > 90;
            bioBox.innerHTML = `
              <div class="flex items-center justify-between gap-2 mb-1.5">
                <span class="text-xs font-semibold text-white/85">歌手简介</span>
                ${refreshBtnHtml}
              </div>
              <p id="artist-bio-text" class="text-xs text-white/75 leading-relaxed ${isLong ? 'line-clamp-3' : ''}">${escapeHtml(bioText)}</p>
              ${isLong ? `<button id="btn-artist-bio-toggle" class="mt-1.5 text-[11px] font-medium text-sky-300 hover:text-sky-200">展开全部</button>` : ''}`;

            const toggleBtn = $('btn-artist-bio-toggle');
            const bioP = $('artist-bio-text');
            if (toggleBtn && bioP) {
              on(toggleBtn, 'click', () => {
                const expanded = !bioP.classList.contains('line-clamp-3');
                bioP.classList.toggle('line-clamp-3', expanded);
                toggleBtn.textContent = expanded ? '展开全部' : '收起简介';
              });
            }
          }

          const refBtn = $('btn-artist-meta-refresh');
          if (refBtn) {
            on(refBtn, 'click', async () => {
              refBtn.textContent = '刷新中...';
              refBtn.disabled = true;
              const fresh = await fetchArtistMetadata(artistName, true);
              if (state.activeGroup?.type === 'artist' && state.activeGroup?.name === artistName) {
                renderArtistMetaIntoPage(artistName, fresh);
              }
            });
          }
        }
      }

      function openGroupDetail(type, name) {
        state.activeGroup = { type, name };
        const matched = getActiveLibraryTracks()
          .map(getTrackDisplay)
          .filter((t) => (type === 'album' ? t.album === name : t.artist === name));

        const isAlbum = type === 'album';
        const headerText = $('group-header-text');
        const headerPlayBtn = $('btn-group-play-all');
        const hero = $('album-jewel-hero');

        state.groupDetailRenderToken = (state.groupDetailRenderToken || 0) + 1;
        const renderToken = state.groupDetailRenderToken;
        if (headerText) headerText.classList.toggle('hidden', true);
        if (headerPlayBtn) headerPlayBtn.classList.toggle('hidden', true);

        $('group-detail-title').textContent = name;
        const compactGrpTitle = $('group-detail-title-compact');
        if (compactGrpTitle) compactGrpTitle.textContent = name;
        const grpView = $('view-group-detail');
        const grpScroll = $('group-detail-scroll');
        if (grpView) grpView.classList.remove('is-scrolled');
        if (grpScroll) grpScroll.scrollTop = 0;
        $('group-detail-subtitle').textContent = `${isAlbum ? '专辑' : '歌手'} · 共 ${matched.length} 首歌曲`;

        if (isAlbum && hero) {
          const cover = matched[0]?.cover || DEFAULT_APP_COVER;
          const artist = matched[0]?.artist || '未知歌手';
          const totalSec = matched.reduce((acc, t) => acc + (Number(t.duration) || 0), 0);
          const totalDurLabel = totalSec > 0 ? ` · ${formatTime(totalSec)}` : '';
          const totalDurShort = totalSec > 0 ? formatTime(totalSec) : '未知';
          const albumPlaying = Boolean(state.isPlaying && matched.some((t) => t.id === state.currentTrackId));
          const yearMatches = matched
            .map((t) => extractFourDigitYear(t.year))
            .filter(Boolean);
          const albumYear = yearMatches[0] || '';
          const albumYearDisplay = albumYear || '未知';
          const exts = [...new Set(matched.map((t) => {
            const m = String(t.fileName || t.src || '').match(/\.([a-z0-9]{2,5})(?:\?|$)/i);
            return m ? m[1].toUpperCase() : '';
          }).filter(Boolean))];
          const formatBadge = exts.length ? exts.slice(0, 2).join(' / ') : 'AUDIO';

          hero.classList.remove('hidden');
          hero.innerHTML = `
            <div class="flex flex-col items-center text-center space-y-4">
              <div class="cd-jewel-stage">
                <div id="album-cd-case" class="cd-jewel-case ${(state.favoriteAlbums || []).includes(name) ? 'fav-cd-case' : ''}" title="点击打开 / 合上专辑盒">
                  <div class="cd-jewel-tray">
                    <div class="cd-jewel-spine"></div>
                    <div class="cd-jewel-disc-well">
                      <div id="album-cd-disc" class="cd-jewel-disc ${albumPlaying ? 'spin-disc' : 'spin-disc spin-paused'}">
                        <img src="${escapeHtml(sanitizeCoverUrl(cover))}" alt="" class="cd-jewel-disc-art pointer-events-none" />
                        <div class="cd-jewel-disc-hub pointer-events-none"></div>
                      </div>
                      <div id="album-cd-hud" class="absolute z-30 px-3 py-1 rounded-full liquid-dock text-[11px] font-semibold text-white tabular-nums opacity-0 scale-90 pointer-events-none transition-all duration-150">00:00</div>
                    </div>
                  </div>
                  <div class="cd-jewel-lid">
                    <div class="cd-jewel-lid-front">
                      <div class="cd-jewel-spine"></div>
                      <img src="${escapeHtml(sanitizeCoverUrl(cover))}" alt="" class="flex-1 w-full h-full object-cover" />
                      <div class="cd-jewel-lid-glare"></div>
                      ${(state.favoriteAlbums || []).includes(name) ? '<div class="absolute top-2 right-2 z-20 w-6 h-6 rounded-full bg-black/45 backdrop-blur-md border border-amber-300/50 text-amber-300 text-xs shadow flex items-center justify-center pointer-events-none" aria-label="已收藏">★</div>' : ''}
                    </div>
                    <div class="cd-jewel-lid-back">
                      <div class="w-full space-y-2 text-left px-1">
                        <div>
                          <div class="text-[11px] font-bold text-white leading-snug line-clamp-2">${escapeHtml(name)}</div>
                          <div class="text-[10px] text-white/60 truncate mt-0.5">${escapeHtml(artist)}</div>
                        </div>
                        <div class="h-px bg-white/15 w-full"></div>
                        <div class="space-y-1 text-[10px]">
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-white/45">年份</span>
                            <span id="album-lid-year-val" class="text-white/90 font-medium tabular-nums">${escapeHtml(albumYearDisplay)}</span>
                          </div>
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-white/45">曲目</span>
                            <span class="text-white/90 font-medium tabular-nums">${matched.length} 首</span>
                          </div>
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-white/45">总时长</span>
                            <span class="text-white/90 font-medium tabular-nums">${escapeHtml(totalDurShort)}</span>
                          </div>
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-white/45">格式</span>
                            <span class="text-sky-300 font-semibold">${escapeHtml(formatBadge)}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="space-y-1 px-2 max-w-full">
                <h2 class="text-xl sm:text-2xl font-bold text-white tracking-tight leading-snug">${escapeHtml(name)}</h2>
                <p class="text-sm text-white/60">${escapeHtml(artist)}</p>
                <p id="album-hero-year-val" class="text-xs text-white/45 tabular-nums ${albumYear ? '' : 'hidden'}">${escapeHtml(albumYear)}</p>
              </div>
              <div class="grid grid-cols-2 gap-3 w-full max-w-sm">
                <button id="btn-album-play" class="py-3 px-4 rounded-full bg-sky-400/25 hover:bg-sky-400/35 border border-sky-300/35 text-sm font-semibold text-white flex items-center justify-center gap-2 active:scale-95 transition">
                  <svg class="w-4 h-4 text-white" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                  <span>播放</span>
                </button>
                <button id="btn-album-shuffle" class="py-3 px-4 rounded-full bg-sky-400/25 hover:bg-sky-400/35 border border-sky-300/35 text-sm font-semibold text-white flex items-center justify-center gap-2 active:scale-95 transition">
                  <svg class="w-4 h-4 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
                  <span>随机</span>
                </button>
              </div>
              <div id="album-meta-card" class="w-full pt-1">
                <div class="clear-liquid-card rounded-2xl p-3.5 text-left text-xs text-white/50">正在查询专辑资料...</div>
              </div>
              <div class="w-full flex items-center justify-between pt-2 border-t border-white/10 text-xs">
                <span class="font-semibold text-white/90">光盘 1</span>
                <span class="text-white/50 tabular-nums">${matched.length} 首歌曲${totalDurLabel}</span>
              </div>
            </div>`;

          const cdCase = $('album-cd-case');
          const cdDisc = $('album-cd-disc');
          const cdHud = $('album-cd-hud');

          // Extract album cover palette directly onto CD tray aurora CSS variables
          if (cdCase && cover && cover !== DEFAULT_APP_COVER) {
            const trayImg = new Image();
            trayImg.crossOrigin = 'anonymous';
            trayImg.onload = () => {
              try {
                const c = document.createElement('canvas');
                c.width = 20; c.height = 20;
                const ctx = c.getContext('2d');
                ctx.drawImage(trayImg, 0, 0, 20, 20);
                const data = ctx.getImageData(0, 0, 20, 20).data;
                const pts = [];
                for (let i = 0; i < data.length; i += 16) {
                  const r = data[i], g = data[i + 1], b = data[i + 2];
                  const max = Math.max(r, g, b), min = Math.min(r, g, b);
                  const sat = max === 0 ? 0 : (max - min) / max;
                  const lum = (r + g + b) / 3;
                  if (lum > 30 && lum < 235) pts.push({ r, g, b, score: sat * 2.2 + (1 - Math.abs(lum - 140) / 140) });
                }
                pts.sort((a, b) => b.score - a.score);
                if (pts.length >= 3) {
                  const rgba = (s, a) => `rgba(${Math.min(255, Math.round(s.r * 1.15))}, ${Math.min(255, Math.round(s.g * 1.15))}, ${Math.min(255, Math.round(s.b * 1.15))}, ${a})`;
                  cdCase.style.setProperty('--cd-tray-1', rgba(pts[0], 0.56));
                  cdCase.style.setProperty('--cd-tray-2', rgba(pts[Math.floor(pts.length / 3)], 0.50));
                  cdCase.style.setProperty('--cd-tray-3', rgba(pts[Math.floor((pts.length * 2) / 3)], 0.44));
                }
              } catch {}
            };
            trayImg.src = cover;
          }

          const playCurrentAlbum = async () => {
            if (!matched.length) return;
            const firstId = setPlaybackQueue(matched.map((t) => t.id), { type: 'album', id: name, label: name }, { playMode: 'loop' });
            await loadTrack(firstId, true);
            if (cdDisc) cdDisc.classList.remove('spin-paused');
            saveAppState();
          };

          let cdLastAngle = null;
          let cdStartX = 0;
          let cdStartY = 0;
          let cdStartTime = 0;
          let cdMaxDist = 0;
          let cdScrubbed = false;
          let cdActivePointer = false;
          let cdHudTimer = null;

          const getCdAngle = (cx, cy) => {
            const rect = cdDisc.getBoundingClientRect();
            return (Math.atan2(cy - (rect.top + rect.height / 2), cx - (rect.left + rect.width / 2)) * 180) / Math.PI;
          };

          const flashCdHud = (text) => {
            if (!cdHud) return;
            cdHud.textContent = text;
            cdHud.classList.remove('opacity-0', 'scale-90');
            cdHud.classList.add('opacity-100', 'scale-100');
            clearTimeout(cdHudTimer);
            cdHudTimer = setTimeout(() => {
              cdHud.classList.remove('opacity-100', 'scale-100');
              cdHud.classList.add('opacity-0', 'scale-90');
            }, 850);
          };

          const toggleAlbumDiscPlay = async () => {
            if (!matched.length) return;
            const isThisAlbumCurrent = matched.some((t) => t.id === state.currentTrackId);
            if (isThisAlbumCurrent) {
              await togglePlayPause();
            } else {
              await playCurrentAlbum();
            }
            if (cdDisc) cdDisc.classList.toggle('spin-paused', !state.isPlaying);
            flashCdHud(state.isPlaying ? '▶ 播放中' : '❚❚ 已暂停');
          };

          const beginCdGesture = (cx, cy) => {
            if (!cdCase.classList.contains('is-open')) return;
            cdActivePointer = true;
            cdStartX = cx;
            cdStartY = cy;
            cdStartTime = Date.now();
            cdMaxDist = 0;
            cdScrubbed = false;
            cdLastAngle = getCdAngle(cx, cy);
          };

          const moveCdGesture = (cx, cy) => {
            if (!cdActivePointer || !cdCase.classList.contains('is-open') || cdLastAngle === null) return;
            cdMaxDist = Math.max(cdMaxDist, Math.hypot(cx - cdStartX, cy - cdStartY));
            const curAngle = getCdAngle(cx, cy);
            let delta = curAngle - cdLastAngle;
            if (delta > 180) delta -= 360;
            if (delta < -180) delta += 360;
            if (Math.abs(delta) > 3.5 && cdMaxDist >= 8) {
              cdScrubbed = true;
              if (Number.isFinite(audio.duration) && audio.duration > 0) {
                const seekDelta = (delta / 360) * 24;
                audio.currentTime = Math.max(0, Math.min(audio.duration, (audio.currentTime || 0) + seekDelta));
                flashCdHud(`${seekDelta >= 0 ? '⏩' : '⏪'} ${formatTime(audio.currentTime)}`);
              } else {
                flashCdHud('轻触光盘开始播放');
              }
              cdLastAngle = curAngle;
            }
          };

          let cdLastTapHandledAt = 0;

          const endCdGesture = async () => {
            if (!cdActivePointer) return;
            const elapsed = Date.now() - cdStartTime;
            const wasScrubbed = cdScrubbed;
            const isCleanTap = !wasScrubbed && cdMaxDist < 14 && elapsed < 450;
            cdActivePointer = false;
            cdLastAngle = null;
            if (isCleanTap && cdCase.classList.contains('is-open')) {
              cdLastTapHandledAt = Date.now();
              await toggleAlbumDiscPlay();
            }
            if (wasScrubbed) {
              setTimeout(() => { cdScrubbed = false; }, 180);
            }
          };

          if (cdDisc) {
            on(cdDisc, 'pointerdown', (e) => {
              if (!cdCase.classList.contains('is-open')) return;
              if (e.pointerType === 'mouse' && e.button !== 0) return;
              e.stopPropagation();
              try { cdDisc.setPointerCapture(e.pointerId); } catch {}
              beginCdGesture(e.clientX, e.clientY);
            });
            on(cdDisc, 'pointermove', (e) => {
              if (!cdActivePointer) return;
              e.stopPropagation();
              moveCdGesture(e.clientX, e.clientY);
            });
            on(cdDisc, 'pointerup', (e) => {
              if (!cdActivePointer) return;
              e.stopPropagation();
              try { cdDisc.releasePointerCapture(e.pointerId); } catch {}
              endCdGesture();
            });
            on(cdDisc, 'pointercancel', () => {
              cdActivePointer = false;
              cdLastAngle = null;
            });
            on(cdDisc, 'click', (e) => {
              if (!cdCase.classList.contains('is-open')) return;
              e.stopPropagation();
              if (!cdScrubbed && Date.now() - cdLastTapHandledAt > 420) {
                cdLastTapHandledAt = Date.now();
                toggleAlbumDiscPlay();
              }
            });
          }

          on(cdCase, 'click', (e) => {
            if (cdCase.classList.contains('is-open') && e.target.closest('#album-cd-disc')) {
              return;
            }
            cdCase.classList.toggle('is-open');
          });

          on('btn-album-play', () => playCurrentAlbum());

          if (!albumYear && matched.length) {
            (async () => {
              for (const t of matched.slice(0, 3)) {
                const rawT = state.tracks.find((x) => x.id === t.id);
                if (!rawT || rawT.isRemote || isCloudSourceTrack(rawT)) continue;
                try {
                  let probed = null;
                  if (rawT.isNativeDoc && (rawT.nativeUri || rawT.nativePath)) {
                    const url = await resolveNativeDocUrl(rawT.nativePath || '', rawT.nativeUri || '');
                    if (url) {
                      const resp = await fetch(url, { headers: { Range: 'bytes=0-1048575' } });
                      if (resp.ok || resp.status === 206) {
                        probed = await extractEmbeddedMetadata(await resp.arrayBuffer(), rawT.fileName || rawT.title || '');
                      }
                    }
                  } else {
                    const file = await resolveTrackFile(rawT, false);
                    if (file) probed = await readMetadataFromFile(file);
                  }
                  const foundYear = extractFourDigitYear(probed?.year);
                  if (foundYear) {
                    rawT.year = foundYear;
                    await dbPut('tracks', toStorableTrackRecord(rawT));
                    const lidYr = $('album-lid-year-val');
                    const heroYr = $('album-hero-year-val');
                    if (lidYr) lidYr.textContent = foundYear;
                    if (heroYr) {
                      heroYr.textContent = foundYear;
                      heroYr.classList.remove('hidden');
                    }
                    break;
                  }
                } catch {}
              }
              if (hasOnlineSources() && typeof OnlineBridge.hydrateAlbumTrackYears === 'function') {
                try {
                  const hitYr = await OnlineBridge.hydrateAlbumTrackYears(matched, () => renderToken === state.groupDetailRenderToken);
                  if (hitYr && renderToken === state.groupDetailRenderToken) {
                    const lidYr = $('album-lid-year-val');
                    const heroYr = $('album-hero-year-val');
                    if (lidYr) lidYr.textContent = hitYr;
                    if (heroYr) {
                      heroYr.textContent = hitYr;
                      heroYr.classList.remove('hidden');
                    }
                  }
                } catch {}
              }
            })();
          }

          on('btn-album-shuffle', async () => {
            if (!matched.length) return;
            const firstId = setPlaybackQueue(matched.map((t) => t.id), { type: 'album', id: name, label: name }, { startShuffled: true });
            await loadTrack(firstId, true);
            if (cdDisc) cdDisc.classList.remove('spin-paused');
            saveAppState();
          });

          // §14 Lazy-load album metadata (MusicBrainz + optional CAA cover)
          const hasLocalCover = matched.some((t) => {
            const raw = state.tracks.find((x) => x.id === t.id);
            const cm = state.customMeta[t.id] || {};
            const c = cm.cover || raw?.cover || '';
            return Boolean(c && c !== DEFAULT_APP_COVER);
          });
          (async () => {
            const meta = await fetchAlbumMetadata(name, artist, false);
            if (renderToken !== state.groupDetailRenderToken) return;
            const metaCard = $('album-meta-card');
            if (metaCard) renderAlbumMetaCardContent(metaCard, name, artist, matched, hasLocalCover, meta);
          })();
        } else if (hero) {
          // §15 Full Artist Detail Page
          const albumMap = new Map();
          for (const t of matched) {
            const aName = t.album || '未知专辑';
            if (!albumMap.has(aName)) {
              albumMap.set(aName, { name: aName, cover: t.cover || DEFAULT_APP_COVER, tracks: [] });
            }
            const entry = albumMap.get(aName);
            entry.tracks.push(t);
            if (entry.cover === DEFAULT_APP_COVER && t.cover && t.cover !== DEFAULT_APP_COVER) {
              entry.cover = t.cover;
            }
          }
          const artistAlbums = Array.from(albumMap.values());
          const totalPlays = matched.reduce((acc, t) => acc + (Number(state.stats?.trackPlays?.[t.id]) || 0), 0);
          const isFavArtist = (state.favoriteArtists || []).includes(name);
          const favAlbumSet = new Set(state.favoriteAlbums || []);

          const uniqueCovers = [...new Set(artistAlbums.map((a) => a.cover).filter((c) => c && c !== DEFAULT_APP_COVER))];
          let avatarInnerHtml = '';
          if (uniqueCovers.length >= 4) {
            avatarInnerHtml = `<div class="w-full h-full grid grid-cols-2 grid-rows-2">${uniqueCovers.slice(0, 4).map((c) => `<img src="${escapeHtml(sanitizeCoverUrl(c))}" alt="" class="w-full h-full object-cover" />`).join('')}</div>`;
          } else if (uniqueCovers.length >= 1) {
            avatarInnerHtml = `<img src="${escapeHtml(sanitizeCoverUrl(uniqueCovers[0]))}" alt="" class="w-full h-full object-cover" />`;
          } else {
            const initial = escapeHtml((name || '?').trim().slice(0, 1).toUpperCase());
            avatarInnerHtml = `<div class="w-full h-full bg-gradient-to-br from-sky-400/40 via-indigo-400/35 to-fuchsia-400/35 flex items-center justify-center text-3xl font-bold text-white/90">${initial}</div>`;
          }

          const topTracks = [...matched]
            .map((t) => ({ track: t, plays: Number(state.stats?.trackPlays?.[t.id]) || 0 }))
            .sort((a, b) => b.plays - a.plays)
            .slice(0, 10);
          const hasAnyPlayStats = topTracks.some((x) => x.plays > 0);

          const albumsStripHtml = artistAlbums.length ? `
            <div class="w-full text-left space-y-2.5">
              <div class="flex items-center justify-between">
                <h3 class="text-sm font-semibold text-white/90">专辑（${artistAlbums.length}）</h3>
              </div>
              <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                ${artistAlbums.map((alb) => `
                  <div class="artist-detail-album-card clear-liquid-card rounded-2xl p-2.5 cursor-pointer transition hover:bg-white/15 active:scale-[0.98] ${favAlbumSet.has(alb.name) ? 'fav-gold-ring' : ''}" data-open-album="${escapeHtml(alb.name)}">
                    <div class="aspect-square rounded-xl overflow-hidden bg-black/30 mb-2 border border-white/10">
                      <img src="${escapeHtml(sanitizeCoverUrl(alb.cover))}" alt="" loading="lazy" decoding="async" class="w-full h-full object-cover" />
                    </div>
                    <div class="text-xs font-semibold text-white truncate">${escapeHtml(alb.name)}</div>
                    <div class="text-[11px] text-white/50 tabular-nums">${alb.tracks.length} 首歌曲</div>
                  </div>
                `).join('')}
              </div>
            </div>` : '';

          const topTracksHtml = hasAnyPlayStats ? `
            <div class="w-full text-left space-y-2">
              <div class="flex items-center justify-between">
                <h3 class="text-sm font-semibold text-white/90">热门曲目（前 ${topTracks.filter((x) => x.plays > 0).length}）</h3>
                <span class="text-[11px] text-white/45">按播放次数排序</span>
              </div>
              <div class="space-y-1.5">
                ${topTracks.filter((x) => x.plays > 0).map((item, idx) => `
                  <button class="artist-top-track-row w-full song-card-glass rounded-xl px-3 py-2 flex items-center gap-3 text-left hover:bg-white/15 active:scale-[0.99] transition" data-top-track-id="${escapeHtml(item.track.id)}">
                    <span class="w-5 text-center text-xs font-bold tabular-nums ${idx < 3 ? 'text-amber-300' : 'text-white/45'}">${idx + 1}</span>
                    <img src="${escapeHtml(sanitizeCoverUrl(item.track.cover))}" alt="" loading="lazy" decoding="async" class="w-9 h-9 rounded-lg object-cover border border-white/10 shrink-0" />
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-semibold text-white truncate">${escapeHtml(item.track.title)}</div>
                      <div class="text-[11px] text-white/50 truncate">${escapeHtml(item.track.album)}</div>
                    </div>
                    <span class="text-[11px] text-sky-300/90 tabular-nums shrink-0">${item.plays} 次</span>
                  </button>
                `).join('')}
              </div>
            </div>` : '';

          hero.classList.remove('hidden');
          hero.innerHTML = `
            <div class="flex flex-col items-center text-center space-y-4">
              <div id="artist-hero-avatar" class="w-28 h-28 sm:w-32 sm:h-32 rounded-full overflow-hidden border-2 border-white/20 shadow-2xl ${isFavArtist ? 'fav-gold-ring' : ''}">
                ${avatarInnerHtml}
              </div>
              <div class="space-y-1 px-2 max-w-full">
                <h2 class="text-2xl font-bold text-white tracking-tight leading-snug">${escapeHtml(name)}</h2>
                <p id="artist-meta-facts" class="text-xs text-white/55 hidden"></p>
                <div class="flex items-center justify-center flex-wrap gap-2 pt-1 text-[11px] text-white/65 tabular-nums">
                  <span class="px-2.5 py-0.5 rounded-full bg-white/10">${artistAlbums.length} 张专辑</span>
                  <span class="px-2.5 py-0.5 rounded-full bg-white/10">${matched.length} 首歌曲</span>
                  <span class="px-2.5 py-0.5 rounded-full bg-white/10">累计播放 ${totalPlays} 次</span>
                </div>
              </div>
              <div class="flex items-center justify-center gap-3 w-full max-w-sm">
                <button id="btn-artist-play-all" class="flex-1 py-3 px-4 rounded-full bg-sky-400/25 hover:bg-sky-400/35 border border-sky-300/35 text-sm font-semibold text-white flex items-center justify-center gap-2 active:scale-95 transition">
                  <svg class="w-4 h-4 text-white" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                  <span>播放全部</span>
                </button>
                <button id="btn-artist-shuffle" class="flex-1 py-3 px-4 rounded-full bg-sky-400/25 hover:bg-sky-400/35 border border-sky-300/35 text-sm font-semibold text-white flex items-center justify-center gap-2 active:scale-95 transition">
                  <svg class="w-4 h-4 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
                  <span>随机播放</span>
                </button>
                <button id="btn-artist-fav-toggle" class="w-12 h-12 rounded-full liquid-pill flex items-center justify-center shrink-0 active:scale-95 transition ${isFavArtist ? 'text-amber-300 fav-gold-ring' : 'text-white/75'}" title="${isFavArtist ? '取消收藏歌手' : '收藏歌手'}" aria-label="收藏歌手">
                  ${buildStarIconSvg(isFavArtist)}
                </button>
              </div>
              <div id="artist-meta-bio-box" class="w-full clear-liquid-card rounded-2xl p-3.5 text-left">
                <span class="text-xs text-white/50">正在查询歌手资料...</span>
              </div>
              ${albumsStripHtml}
              ${topTracksHtml}
              <div class="w-full flex items-center justify-between pt-2 border-t border-white/10 text-xs">
                <span class="font-semibold text-white/90">全部歌曲</span>
                <span class="text-white/50 tabular-nums">${matched.length} 首</span>
              </div>
            </div>`;

          on('btn-artist-play-all', async () => {
            if (!matched.length) return;
            const firstId = setPlaybackQueue(matched.map((t) => t.id), { type: 'artist', id: name, label: name }, { playMode: 'loop' });
            await loadTrack(firstId, true);
            saveAppState();
          });
          on('btn-artist-shuffle', async () => {
            if (!matched.length) return;
            const firstId = setPlaybackQueue(matched.map((t) => t.id), { type: 'artist', id: name, label: name }, { startShuffled: true });
            await loadTrack(firstId, true);
            saveAppState();
          });
          on('btn-artist-fav-toggle', async () => {
            await toggleGroupFavorite('artist', name);
            const nowFav = (state.favoriteArtists || []).includes(name);
            const favBtn = $('btn-artist-fav-toggle');
            const avatarEl = $('artist-hero-avatar');
            if (favBtn) {
              favBtn.innerHTML = buildStarIconSvg(nowFav);
              favBtn.classList.toggle('text-amber-300', nowFav);
              favBtn.classList.toggle('text-white/75', !nowFav);
              favBtn.classList.toggle('fav-gold-ring', nowFav);
            }
            if (avatarEl) {
              avatarEl.classList.toggle('fav-gold-ring', nowFav);
            }
          });
          hero.querySelectorAll('.artist-detail-album-card').forEach((card) => {
            on(card, 'click', () => {
              const albName = card.dataset.openAlbum;
              if (albName) openGroupDetail('album', albName);
            });
          });
          hero.querySelectorAll('.artist-top-track-row').forEach((row) => {
            on(row, 'click', async () => {
              const tid = row.dataset.topTrackId;
              if (!tid) return;
              setPlaybackQueue(topTracks.map((x) => x.track.id), { type: 'artist', id: name, label: `${name} · 热门` }, { currentId: tid });
              await loadTrack(tid, true);
              saveAppState();
            });
          });

          // §14 Lazy-load artist metadata (MusicBrainz + Wikipedia)
          (async () => {
            const meta = await fetchArtistMetadata(name, false);
            if (renderToken !== state.groupDetailRenderToken) return;
            renderArtistMetaIntoPage(name, meta);
          })();
        }

        const list = $('group-detail-list');
        list.innerHTML = matched.map((t, i) => buildSongRowHtml(t, i + 1)).join('');
        attachSongRowListeners(
          list,
          false,
          matched.map((t) => t.id),
          { type: type === 'album' ? 'album' : 'artist', id: name, label: name }
        );
        const scrollBox = $('group-detail-scroll');
        if (scrollBox) scrollBox.scrollTop = 0;
        switchView('group-detail');
      }

