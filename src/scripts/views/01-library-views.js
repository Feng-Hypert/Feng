      // =========================================================================
      // RENDER LIBRARY, ALBUMS, ARTISTS, PLAYLISTS & STATS
      // =========================================================================
      function ensureCustomTrackOrder() {
        const existingIds = state.tracks.map((t) => t.id);
        const existingSet = new Set(existingIds);
        const cleaned = (state.customTrackOrder || []).filter((id) => existingSet.has(id));
        const cleanedSet = new Set(cleaned);
        for (const id of existingIds) {
          if (!cleanedSet.has(id)) cleaned.push(id);
        }
        state.customTrackOrder = cleaned;
        return cleaned;
      }

      function isFavoriteTrack(trackId) {
        return Boolean(trackId && Array.isArray(state.favoriteTrackIds) && state.favoriteTrackIds.includes(trackId));
      }

      async function toggleFavoriteTrack(trackId) {
        if (!trackId) return false;
        if (!Array.isArray(state.favoriteTrackIds)) state.favoriteTrackIds = [];
        const idx = state.favoriteTrackIds.indexOf(trackId);
        let added = false;
        const raw = state.tracks.find((t) => t.id === trackId) || null;
        if (idx >= 0) {
          state.favoriteTrackIds.splice(idx, 1);
          showToast('已取消收藏');
        } else {
          state.favoriteTrackIds.unshift(trackId);
          added = true;
          showToast('已收藏歌曲');
        }
        if (hasOnlineSources() && typeof OnlineBridge.onFavoriteTrackChanged === 'function') {
          OnlineBridge.onFavoriteTrackChanged(trackId, added, raw);
        }
        await saveAppState();
        if (hasOnlineSources() && state.activeView === 'library' && state.musicSource === 'aggregate') {
          renderActiveLibraryTab();
        }
        return added;
      }

      const DUPE_VARIANT_KEEP_RE = /(?:^|[\s\-·,/|])(live|现场|演唱会|伴奏|inst\.?|instrumental|off\s*vocal|karaoke|remix|dj|acoustic|unplugged|纯音乐|钢琴|piano|cover|翻唱|合唱|duet|sped\s*up|slowed|8d|demo)(?:$|[\s\-·,/|版])/i;

      function normalizeDuplicateTrackKey(raw) {
        if (!raw) return '';
        const d = getTrackDisplay(raw);
        const normTitle = (s) => {
          const nfkc = String(s || '').normalize('NFKC');
          const stripped = nfkc.replace(/[\(\（\[\【]([^\)\）\]\】]*)[\)\）\]\】]/g, (full, inner) => {
            return DUPE_VARIANT_KEEP_RE.test(String(inner || '').trim()) ? ` ${inner} ` : ' ';
          });
          return (stripped.trim() ? stripped : nfkc)
            .toLowerCase()
            .replace(/[\s\u3000\-_·.,'"’‘!?！？，。、~～/\\()\[\]【】（）]+/g, '')
            .trim();
        };
        const normArtist = (s) => {
          const first = String(s || '')
            .normalize('NFKC')
            .split(/[\/、,&，]|(?:\s+feat\.?\s+)|(?:\s+ft\.?\s+)/i)[0];
          const stripped = first.replace(/[\(\（\[\【][^\)\）\]\】]*[\)\）\]\】]/g, ' ').trim();
          return (stripped || first)
            .toLowerCase()
            .replace(/[\s\u3000\-_·.,'"’‘!?！？，。、~～()\[\]【】（）]+/g, '')
            .trim();
        };
        const t = normTitle(d.title);
        const a = normArtist(d.artist);
        return t ? `${t}|${a}` : '';
      }

      function scoreTrackAudioQuality(raw) {
        if (!raw) return 0;
        let score = 0;
        const isLocal = !isCloudSourceTrack(raw);
        if (isLocal) score += 35;
        const nameLower = `${raw.fileName || ''} ${raw.nativePath || ''} ${raw.src || ''}`.toLowerCase();
        const spec = state.trackSpecs?.[raw.id] || {};
        const codec = String(spec.codec || '').toUpperCase();
        const badge = typeof getTrackQualityBadge === 'function' ? String(getTrackQualityBadge(raw) || '').toUpperCase() : '';
        if (/\.(flac|alac|wav|aiff|dsf|dff)(\?|$)/i.test(nameLower) || /FLAC|WAV|ALAC|HI-RES|HR|SQ|LOSSLESS/.test(codec + ' ' + badge)) {
          score += 50;
        } else if (raw._resolvedQuality === 'flac' || raw._resolvedQuality === 'hires' || (hasOnlineSources() && OnlineBridge.isTrackLosslessCapable && OnlineBridge.isTrackLosslessCapable(raw))) {
          score += 46;
        } else if (Number(spec.bitrate || 0) >= 300000 || /320|HQ|EXTREME/.test(badge) || (hasOnlineSources() && OnlineBridge.isTrackHqCapable && OnlineBridge.isTrackHqCapable(raw))) {
          score += 28;
        } else {
          score += 12;
        }
        if (Number(spec.sampleRate || 0) > 48000) score += 8;
        if (Number(spec.bitDepth || 0) >= 24) score += 8;
        const d = getTrackDisplay(raw);
        if (d.cover && d.cover !== DEFAULT_APP_COVER && !d.cover.endsWith('icon-512.png')) score += 4;
        if ((d.lrc || '').trim()) score += 3;
        return score;
      }

      function collapseDuplicateTrackVersions(tracks) {
        if (!Array.isArray(tracks) || tracks.length <= 1) return tracks || [];
        const bestByKey = new Map();
        const order = [];
        for (const trk of tracks) {
          const key = normalizeDuplicateTrackKey(trk);
          if (!key) {
            order.push({ key: null, track: trk });
            continue;
          }
          const sc = scoreTrackAudioQuality(trk);
          const prev = bestByKey.get(key);
          if (!prev) {
            const entry = { key, track: trk, score: sc };
            bestByKey.set(key, entry);
            order.push(entry);
          } else if (sc > prev.score) {
            prev.track = trk;
            prev.score = sc;
          }
        }
        return order.map((item) => item.track);
      }

      function getActiveLibraryTracks() {
        let baseList;
        if (hasOnlineSources() && typeof OnlineBridge.getActiveLibraryTracks === 'function') {
          baseList = OnlineBridge.getActiveLibraryTracks();
        } else {
          baseList = state.tracks.filter((t) => !isCloudSourceTrack(t));
        }
        if (state.diy?.collapseDuplicates && (!hasOnlineSources() || state.musicSource !== 'aggregate')) {
          return collapseDuplicateTrackVersions(baseList);
        }
        return baseList;
      }

      function getActivePlaylists() {
        if (hasOnlineSources() && typeof OnlineBridge.getActivePlaylists === 'function') {
          return OnlineBridge.getActivePlaylists();
        }
        return state.playlists || [];
      }

      function findPlaylistById(playlistId) {
        if (!playlistId) return null;
        const active = getActivePlaylists().find((p) => p.id === playlistId);
        if (active) return active;
        const local = (state.playlists || []).find((p) => p.id === playlistId);
        if (local) return local;
        if (hasOnlineSources() && typeof OnlineBridge.findCloudPlaylistById === 'function') {
          return OnlineBridge.findCloudPlaylistById(playlistId);
        }
        return null;
      }

      const _libZhCollator = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
        ? new Intl.Collator('zh-CN')
        : null;
      const _compareLibZh = (a, b) => (_libZhCollator ? _libZhCollator.compare(a, b) : String(a).localeCompare(String(b), 'zh-CN'));

      function getSortedTracks() {
        const list = getActiveLibraryTracks().map(getTrackDisplay);
        if (state.sortMode === 'title') {
          list.sort((a, b) => _compareLibZh(a.title || '', b.title || ''));
        } else if (state.sortMode === 'artist') {
          list.sort((a, b) => _compareLibZh(a.artist || '', b.artist || ''));
        } else if (state.sortMode === 'album') {
          list.sort((a, b) => _compareLibZh(a.album || '', b.album || ''));
        } else if (state.sortMode === 'custom' && (!hasOnlineSources() || state.musicSource !== 'aggregate')) {
          const order = ensureCustomTrackOrder();
          const rank = new Map(order.map((id, idx) => [id, idx]));
          list.sort((a, b) => (rank.get(a.id) ?? 999999) - (rank.get(b.id) ?? 999999));
        }
        return list;
      }

      function isCloudSourceTrack(t) {
        return Boolean(hasOnlineSources() && OnlineBridge.isCloudTrack && OnlineBridge.isCloudTrack(t));
      }

      function isCloudPlaylistObj(pl) {
        return Boolean(hasOnlineSources() && OnlineBridge.isCloudPlaylist && OnlineBridge.isCloudPlaylist(pl));
      }

      function getSortedPlaylistTracks(pl) {
        if (hasOnlineSources() && typeof OnlineBridge.hydratePlaylistTracks === 'function') {
          OnlineBridge.hydratePlaylistTracks([pl]);
        }
        const trackMap = new Map(state.tracks.map((t) => [t.id, t]));
        const valid = (pl?.trackIds || [])
          .map((id) => trackMap.get(id))
          .filter(Boolean)
          .map(getTrackDisplay);
        const mode = pl?.sortMode || 'default';
        if (mode === 'title') {
          valid.sort((a, b) => _compareLibZh(a.title || '', b.title || ''));
        } else if (mode === 'artist') {
          valid.sort((a, b) => _compareLibZh(a.artist || '', b.artist || ''));
        }
        return valid;
      }

      function syncSortButtonsUI() {
        const libSortBtn = $('btn-lib-sort');
        if (libSortBtn) {
          let active = state.sortMode !== 'default';
          if (state.libTab === 'albums') active = (state.albumSortMode || 'az') !== 'az';
          else if (state.libTab === 'artists') active = (state.artistSortMode || 'az') !== 'az';
          libSortBtn.classList.toggle('text-sky-300', active);
          libSortBtn.classList.toggle('text-white/90', !active);
        }
        const plSortBtn = $('btn-pl-sort');
        if (plSortBtn) {
          const pl = findPlaylistById(state.activePlaylistId);
          const active = Boolean(pl && (pl.sortMode || 'default') !== 'default');
          plSortBtn.classList.toggle('text-sky-300', active);
          plSortBtn.classList.toggle('text-white/90', !active);
        }
      }

      function openSortSheet(context = 'library') {
        const effContext = context === 'library' && state.libTab !== 'songs' ? state.libTab : context;
        state.sortSheetContext = effContext;
        const isGroupCtx = effContext === 'albums' || effContext === 'artists';
        const pl = effContext === 'playlist' ? findPlaylistById(state.activePlaylistId) : null;
        const groupMapToOpt = { az: 'default', za: 'title', count: 'artist', custom: 'custom' };
        const currentMode =
          effContext === 'playlist'
            ? (pl?.sortMode || 'default')
            : effContext === 'albums'
              ? (groupMapToOpt[state.albumSortMode || 'az'] || 'default')
              : effContext === 'artists'
                ? (groupMapToOpt[state.artistSortMode || 'az'] || 'default')
                : (state.sortMode || 'default');
        const titleEl = $('sort-sheet-title');
        if (titleEl) {
          titleEl.textContent =
            effContext === 'playlist' ? '歌单排序方式' :
            effContext === 'albums' ? '专辑排序方式' :
            effContext === 'artists' ? '歌手排序方式' : '曲库排序方式';
        }
        const labelMap = isGroupCtx
          ? { default: '首字母 (A-Z) · 收藏置顶', title: '首字母倒序 (Z-A)', artist: '按歌曲数最多', custom: '自定义排列' }
          : { default: '默认添加', title: '歌曲名称 (A-Z)', artist: '歌手名称 (A-Z)', album: '专辑名称 (A-Z)', custom: '自定义排列' };
        const hideCustomInCanvas = effContext !== 'playlist' && (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow');
        document.querySelectorAll('.sort-opt-btn').forEach((btn) => {
          const opt = btn.dataset.sortOpt;
          const hideAlbumOpt = opt === 'album' && (isGroupCtx || effContext === 'playlist');
          btn.classList.toggle('hidden', hideAlbumOpt || (opt === 'custom' && hideCustomInCanvas));
          const labelSpan = btn.querySelector('span.text-sm, div.text-sm');
          if (labelSpan && labelMap[opt]) labelSpan.textContent = labelMap[opt];
          const isCur = opt === currentMode;
          btn.classList.toggle('ring-1', isCur);
          btn.classList.toggle('ring-sky-400/60', isCur);
          btn.classList.toggle('bg-sky-500/15', isCur);
          btn.classList.toggle('bg-white/[0.08]', !isCur);
          const check = btn.querySelector('.sort-opt-check');
          if (check) check.classList.toggle('hidden', !isCur);
        });
        const viewGroup = $('sort-sheet-view-group');
        if (viewGroup) viewGroup.classList.toggle('hidden', effContext === 'playlist');
        document.querySelectorAll('.lib-view-opt-btn').forEach((btn) => {
          const isCur = btn.dataset.libView === (state.libViewMode || 'list');
          btn.classList.toggle('ring-1', isCur);
          btn.classList.toggle('ring-sky-400/60', isCur);
          btn.classList.toggle('bg-sky-500/15', isCur);
          btn.classList.toggle('bg-white/[0.08]', !isCur);
          const ck = btn.querySelector('.lib-view-opt-check');
          if (ck) ck.classList.toggle('hidden', !isCur);
        });
        openBottomSheet('sheet-sort-menu');
      }

      function wrapSongSwipeCard(trackId, innerHtml, deleteLabel = '确认删除', enabled = true) {
        if (!enabled) return innerHtml;
        const safeId = escapeHtml(trackId);
        return `
          <div data-swipe-song="${safeId}" class="pl-swipe-wrap song-swipe-wrap">
            <div class="pl-swipe-actions">
              <button type="button" data-song-swipe-cancel="${safeId}" class="btn-song-swipe-cancel px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-medium text-white">取消</button>
              <button type="button" data-song-swipe-delete="${safeId}" class="btn-song-swipe-delete px-3.5 py-1.5 rounded-full bg-rose-500 hover:bg-rose-400 text-xs font-semibold text-white shadow-lg">${escapeHtml(deleteLabel)}</button>
            </div>
            ${innerHtml}
          </div>`;
      }

      async function executeSongSwipeDelete(trackId, mode = 'library', container = null) {
        if (!trackId) return;
        if (mode === 'playlist') {
          const pl = container?._plRowOpts?.queueContext?.playlistRef || findPlaylistById(state.activePlaylistId);
          if (!pl) return;
          if (isCloudPlaylistObj(pl)) {
            showToast('在线平台歌单为只读镜像，请前往对应平台编辑');
            container?.querySelectorAll('.song-swipe-wrap.is-swiped').forEach((w) => w.classList.remove('is-swiped'));
            return;
          }
          pl.trackIds = (pl.trackIds || []).filter((id) => id !== trackId);
          if (hasOnlineSources() && typeof OnlineBridge.syncPlaylistSnapshots === 'function') {
            OnlineBridge.syncPlaylistSnapshots(pl);
          }
          await saveAppState();
          openPlaylistDetail(pl.id);
          showToast('已从歌单移除');
          return;
        }
        const raw = state.tracks.find((t) => t.id === trackId);
        if (!raw) return;
        if (!isCloudSourceTrack(raw)) {
          await handleDeleteTrackById(trackId);
          if (state.activeView === 'group-detail' && state.activeGroup) {
            openGroupDetail(state.activeGroup.type, state.activeGroup.name);
          }
          return;
        }
        if (isFavoriteTrack(trackId)) {
          await toggleFavoriteTrack(trackId);
          return;
        }
        container?.querySelectorAll('.song-swipe-wrap.is-swiped').forEach((w) => w.classList.remove('is-swiped'));
        showToast('在线平台同步曲目请前往对应平台取消喜欢');
      }

      function bindSongCardGestures(container, mode = 'library') {
        if (!container) return;
        container._songGestureMode = mode;
        if (container._songGesturesBound) return;
        container._songGesturesBound = true;

        let pressTimer = null;
        let startX = 0;
        let startY = 0;
        let activeWrap = null;
        let activeRowId = '';

        const clearPress = () => {
          if (pressTimer) {
            clearTimeout(pressTimer);
            pressTimer = null;
          }
        };

        const isEditingNow = () => {
          const curMode = container._songGestureMode || mode;
          if (curMode === 'playlist') return Boolean(state.plMultiSelectMode || state.plCustomEditing);
          return Boolean(state.multiSelectMode || state.libCustomEditing);
        };

        const triggerLongPress = (tid) => {
          if (!tid || isEditingNow()) return;
          container._suppressClickUntil = Date.now() + 380;
          suppressNextClickHaptic(420);
          triggerHaptic(14);
          const curMode = container._songGestureMode || mode;
          if (curMode === 'playlist') {
            enterPlaylistMultiSelectMode(tid);
          } else if (curMode === 'library' && state.activeView === 'library') {
            enterMultiSelectMode(tid);
          } else {
            openTrackActionSheet(tid);
          }
        };

        container.addEventListener('touchstart', (e) => {
          if (isEditingNow() || !e.touches || e.touches.length !== 1) return;
          if (e.target.closest('button') || e.target.closest('.agg-sources-drawer')) return;
          const row = e.target.closest('.song-row');
          if (!row || !container.contains(row)) return;
          const pt = e.touches[0];
          startX = pt.clientX;
          startY = pt.clientY;
          activeWrap = row.closest('.song-swipe-wrap');
          activeRowId = row.dataset.trackId || '';
          clearPress();
          if (activeRowId && !(activeWrap && activeWrap.classList.contains('is-swiped'))) {
            pressTimer = setTimeout(() => {
              pressTimer = null;
              triggerLongPress(activeRowId);
            }, 440);
          }
        }, { passive: true });

        container.addEventListener('touchmove', (e) => {
          if (!activeRowId || !e.touches || !e.touches[0]) return;
          const pt = e.touches[0];
          const dx = pt.clientX - startX;
          const dy = pt.clientY - startY;
          if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
            clearPress();
          }
          if (activeWrap && startX > 28 && !isEditingNow() && Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            container._suppressClickUntil = Date.now() + 260;
            if (dx < -42) {
              container.querySelectorAll('.song-swipe-wrap.is-swiped').forEach((w) => {
                if (w !== activeWrap) w.classList.remove('is-swiped');
              });
              activeWrap.classList.add('is-swiped');
            } else if (dx > 34) {
              activeWrap.classList.remove('is-swiped');
            }
          }
        }, { passive: true });

        container.addEventListener('touchend', () => {
          clearPress();
          activeWrap = null;
          activeRowId = '';
        }, { passive: true });
        container.addEventListener('touchcancel', () => {
          clearPress();
          activeWrap = null;
          activeRowId = '';
        }, { passive: true });

        // Desktop mouse long-press & right-click support
        container.addEventListener('mousedown', (e) => {
          if (e.button !== 0 || isEditingNow()) return;
          if (e.target.closest('button') || e.target.closest('.agg-sources-drawer')) return;
          const row = e.target.closest('.song-row');
          if (!row || !container.contains(row)) return;
          const tid = row.dataset.trackId || '';
          const wrap = row.closest('.song-swipe-wrap');
          if (!tid || (wrap && wrap.classList.contains('is-swiped'))) return;
          startX = e.clientX;
          startY = e.clientY;
          clearPress();
          pressTimer = setTimeout(() => {
            pressTimer = null;
            triggerLongPress(tid);
          }, 460);
        });
        container.addEventListener('mousemove', (e) => {
          if (pressTimer && (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10)) clearPress();
        });
        container.addEventListener('mouseup', clearPress);
        container.addEventListener('mouseleave', clearPress);

        // Delegated swipe cancel & confirm-delete clicks (capture phase so they run before row click)
        container.addEventListener('click', async (e) => {
          const cancelBtn = e.target.closest('.btn-song-swipe-cancel');
          if (cancelBtn && container.contains(cancelBtn)) {
            e.stopPropagation();
            cancelBtn.closest('.song-swipe-wrap')?.classList.remove('is-swiped');
            return;
          }
          const delBtn = e.target.closest('.btn-song-swipe-delete');
          if (delBtn && container.contains(delBtn)) {
            e.stopPropagation();
            const tid = delBtn.dataset.songSwipeDelete;
            await executeSongSwipeDelete(tid, container._songGestureMode || mode, container);
            return;
          }
        }, true);
      }

      function getListThumbCoverUrl(rawUrl) {
        const s = String(rawUrl || '').trim();
        if (!s || s.startsWith('data:') || s.startsWith('blob:') || s.startsWith('/') || s.startsWith('./')) return s || DEFAULT_APP_COVER;
        if (/music\.126\.net/i.test(s)) {
          if (/[?&]param=\d+y\d+/i.test(s)) return s.replace(/([?&]param=)\d+y\d+/i, '$1180y180');
          return s + (s.includes('?') ? '&' : '?') + 'param=180y180';
        }
        if (/y\.gtimg\.cn|y\.qq\.com/i.test(s)) {
          return s.replace(/T002R\d+x\d+/gi, 'T002R150x150').replace(/R(300|500|800|1000)x\1/gi, 'R150x150');
        }
        if (/kugou\.com|kgimg\.com/i.test(s)) {
          return s.replace(/\{size\}/gi, '150').replace(/\/(240|400|480|500|800)\//g, '/150/');
        }
        if (/mzstatic\.com/i.test(s)) {
          return s.replace(/\/\d+x\d+bb\./i, '/200x200bb.');
        }
        return s;
      }

      function patchLibraryActiveTrack() {
        const curId = state.currentTrackId || '';
        const isPlaying = Boolean(state.isPlaying);
        const containers = [$('library-list-container'), $('playlist-detail-tracks'), $('group-detail-list')];
        for (const container of containers) {
          if (!container) continue;
          // Clear previous active styling
          container.querySelectorAll('.is-cur-track-card').forEach((card) => {
            const isMatch = curId && (card.dataset.trackId === curId || (card.dataset.aggIds && card.dataset.aggIds.split('|').includes(curId)));
            if (isMatch) return;
            card.classList.remove('is-cur-track-card', 'ring-1', 'ring-sky-400/65', 'bg-sky-500/15');
            const titleEl = card.querySelector('.song-row-title');
            if (titleEl) {
              titleEl.classList.remove('text-sky-300');
              titleEl.classList.add('text-white');
            }
            const ov = card.querySelector('.active-playing-overlay');
            if (ov) ov.remove();
          });
          if (!curId) continue;
          // Apply active styling to matching row(s)
          const cards = container.querySelectorAll('.agg-lib-card, .song-row[data-track-id]');
          for (let i = 0; i < cards.length; i++) {
            const card = cards[i];
            if (card.classList.contains('agg-lib-main')) continue;
            const isMatch = card.dataset.trackId === curId || (card.dataset.aggIds && card.dataset.aggIds.split('|').includes(curId));
            if (!isMatch) continue;
            const isMulti = card.closest('#library-list-container') ? state.multiSelectMode : state.plMultiSelectMode;
            if (!isMulti) {
              card.classList.add('is-cur-track-card', 'ring-1', 'ring-sky-400/65', 'bg-sky-500/15');
            } else {
              card.classList.add('is-cur-track-card');
            }
            const titleEl = card.querySelector('.song-row-title');
            if (titleEl) {
              titleEl.classList.remove('text-white');
              titleEl.classList.add('text-sky-300');
            }
            if (!isMulti) {
              const coverBox = card.querySelector('.song-cover-box');
              if (coverBox) {
                let ov = coverBox.querySelector('.active-playing-overlay');
                if (!ov) {
                  ov = document.createElement('div');
                  ov.className = 'active-playing-overlay absolute inset-0 bg-black/45 flex items-center justify-center';
                  ov.innerHTML = `<span class="active-dot w-2.5 h-2.5 rounded-full bg-sky-400 ${isPlaying ? 'animate-ping' : ''}"></span>`;
                  coverBox.appendChild(ov);
                } else {
                  const dot = ov.querySelector('.active-dot');
                  if (dot) dot.classList.toggle('animate-ping', isPlaying);
                }
              }
            }
          }
        }
        if (typeof syncCoverFlowNowPlaying === 'function') syncCoverFlowNowPlaying();
      }

      function buildSongRowHtml(track, indexLabel = '', extraActionHtml = '', enableMultiSelect = false) {
        const isCurrent = track.id === state.currentTrackId;
        const isChecked = enableMultiSelect && state.selectedTrackIds.has(track.id);
        const safeId = escapeHtml(track.id);
        const safeCover = escapeHtml(sanitizeCoverUrl(getListThumbCoverUrl(track.cover || DEFAULT_APP_COVER)));
        const inner = `
          <div data-track-id="${safeId}" class="song-row song-card-glass rounded-2xl p-2.5 flex items-center justify-between gap-3 cursor-pointer transition hover:bg-white/15 ${isChecked ? 'ring-1 ring-sky-400 bg-sky-500/20' : isCurrent ? 'is-cur-track-card ring-1 ring-sky-400/65 bg-sky-500/15' : ''}">
            <div class="flex items-center gap-3 min-w-0 flex-1">
              ${
                enableMultiSelect
                  ? `<div class="ms-check-box w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 transition ${isChecked ? 'bg-sky-400 border-sky-400 text-zinc-950' : 'border-white/35 bg-white/5 text-transparent'}">
                      <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                    </div>`
                  : ''
              }
              <div class="song-cover-box relative w-12 h-12 rounded-xl overflow-hidden bg-white/10 shrink-0">
                <img src="${safeCover}" alt="" loading="lazy" decoding="async" class="w-full h-full object-cover" />
                ${
                  isCurrent && !enableMultiSelect
                    ? `<div class="active-playing-overlay absolute inset-0 bg-black/45 flex items-center justify-center">
                        <span class="active-dot w-2.5 h-2.5 rounded-full bg-sky-400 ${state.isPlaying ? 'animate-ping' : ''}"></span>
                      </div>`
                    : ''
                }
              </div>
              <div class="min-w-0 flex-1">
                <div class="song-row-title text-sm font-semibold truncate ${isCurrent ? 'text-sky-300' : 'text-white'}">${escapeHtml(track.title)}</div>
                <div class="text-xs text-white/55 truncate mt-0.5">${escapeHtml(track.artist)} · ${escapeHtml(track.album)}${(!track.isRemote && !track.isNativeDoc && !track.fileHandle && !track.blob && !sessionFileMap.has(track.id)) ? ' <span class="text-amber-300/90">· 待定位</span>' : ''}</div>
              </div>
            </div>
            ${
              enableMultiSelect
                ? ''
                : `<div class="flex items-center gap-1.5 shrink-0">
                    ${track.duration ? `<span class="text-[11px] text-white/40 tabular-nums hidden sm:inline mr-1">${formatTime(track.duration)}</span>` : ''}
                    ${extraActionHtml}
                    <button data-quick-add="${safeId}" class="btn-row-quick-add w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.18] flex items-center justify-center text-white/85" title="加入歌单">
                      <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14m7-7H5"/></svg>
                    </button>
                    <button data-more-track="${safeId}" class="btn-row-more w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.18] flex items-center justify-center text-white/85" title="更多操作">
                      <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
                    </button>
                  </div>`
            }
          </div>`;
        const delLabel = isCloudSourceTrack(track) && isFavoriteTrack(track.id) ? '取消收藏' : '确认删除';
        return wrapSongSwipeCard(track.id, inner, delLabel, !enableMultiSelect);
      }

      function getActiveGroupList() {
        return state.libTab === 'albums' ? getSortedAlbums() : state.libTab === 'artists' ? getSortedArtists() : [];
      }

      function getTrackIdsFromSelectedGroups() {
        const keys = state.selectedGroupKeys;
        if (!keys.size) return [];
        const isAlb = state.libTab === 'albums';
        return getActiveLibraryTracks()
          .map(getTrackDisplay)
          .filter((t) => keys.has(isAlb ? (t.album || '未知专辑') : (t.artist || '未知歌手')))
          .map((t) => t.id);
      }

      function renderActiveLibraryTab() {
        if (state.libViewMode === 'canvas' && !state.multiSelectMode && !state.libCustomEditing) {
          renderCanvas();
          return;
        }
        if (state.libViewMode === 'coverflow' && !state.multiSelectMode && !state.libCustomEditing) {
          if (typeof renderCoverFlow === 'function') renderCoverFlow();
          return;
        }
        if (state.libTab === 'albums') renderAlbums();
        else if (state.libTab === 'artists') renderArtists();
        else renderLibrary();
      }

      function syncMultiSelectBar(knownTotal) {
        const bar = $('library-multiselect-bar');
        const msBtn = $('btn-lib-multiselect');
        const orderBar = $('library-custom-order-bar');
        const libView = $('view-library');
        const libEditing = state.multiSelectMode || state.libCustomEditing;
        if (libView) {
          libView.classList.toggle('is-editing-bar', libEditing);
          if (libEditing) {
            libView.classList.remove('is-scrolled');
          } else {
            const activeScroller =
              state.libTab === 'albums'
                ? $('albums-grid')
                : state.libTab === 'artists'
                  ? $('artists-grid')
                  : $('library-list-container');
            libView.classList.toggle('is-scrolled', Boolean(activeScroller && activeScroller.scrollTop > 28));
          }
        }
        if (bar) bar.classList.toggle('hidden', !state.multiSelectMode);
        if (orderBar) orderBar.classList.toggle('hidden', !state.libCustomEditing || state.multiSelectMode);
        if (msBtn) {
          msBtn.classList.toggle('bg-sky-400', state.multiSelectMode);
          msBtn.classList.toggle('text-zinc-950', state.multiSelectMode);
          msBtn.classList.toggle('text-sky-200', !state.multiSelectMode);
        }
        if (!state.multiSelectMode) return;
        const countEl = $('ms-selected-count');
        const allBtn = $('btn-ms-select-all');
        if (state.libTab === 'albums' || state.libTab === 'artists') {
          const total = knownTotal ?? getActiveGroupList().length;
          const unit = state.libTab === 'albums' ? '张专辑' : '位歌手';
          if (countEl) countEl.textContent = `已选 ${state.selectedGroupKeys.size} ${unit}`;
          if (allBtn) {
            const allSelected = total > 0 && state.selectedGroupKeys.size === total;
            allBtn.textContent = allSelected ? '取消全选' : '全选';
          }
        } else {
          const activeTotal = knownTotal ?? getActiveLibraryTracks().length;
          if (countEl) countEl.textContent = `已选 ${state.selectedTrackIds.size} 首`;
          if (allBtn) {
            const allSelected = activeTotal > 0 && state.selectedTrackIds.size === activeTotal;
            allBtn.textContent = allSelected ? '取消全选' : '全选';
          }
        }
      }

      function enterMultiSelectMode(initialTrackId = null) {
        if (!getActiveLibraryTracks().length) {
          showToast('当前曲库为空，暂无可选项');
          return;
        }
        state.libCustomEditing = false;
        if (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow') {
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
        state.multiSelectMode = true;
        syncNativeDockState();
        state.selectedTrackIds.clear();
        state.selectedGroupKeys.clear();
        if (initialTrackId && state.libTab === 'songs') state.selectedTrackIds.add(initialTrackId);
        syncMultiSelectBar();
        renderActiveLibraryTab();
      }

      function exitMultiSelectMode(shouldRender = true) {
        state.multiSelectMode = false;
        syncNativeDockState();
        state.selectedTrackIds.clear();
        state.selectedGroupKeys.clear();
        state.msDeleteConfirm = false;
        const delBtn = $('btn-ms-delete');
        if (delBtn) delBtn.textContent = '删除';
        syncMultiSelectBar();
        if (shouldRender) renderActiveLibraryTab();
        state.dockCollapsed = false;
        enforceSingleVisibleView(state.activeView || 'library');
        syncCollapsibleHeaders();
        requestAnimationFrame(syncCollapsibleHeaders);
        syncNativeDockState();
      }

      function attachSongRowListeners(container, enableMultiSelect = false, customQueueIds = null, customQueueContext = null) {
        if (!container) return;
        container._songRowOpts = { enableMultiSelect, customQueueIds, customQueueContext };
        bindSongCardGestures(container, container.id === 'library-list-container' ? 'library' : 'group');
        if (container._songRowDelegated) return;
        container._songRowDelegated = true;
        container.addEventListener('click', (e) => {
          if (container._suppressClickUntil && Date.now() < container._suppressClickUntil) {
            e.preventDefault();
            return;
          }
          if (e.target.closest('.btn-song-swipe-cancel') || e.target.closest('.btn-song-swipe-delete')) return;
          const quickBtn = e.target.closest('.btn-row-quick-add');
          if (quickBtn && container.contains(quickBtn)) {
            e.stopPropagation();
            openPickPlaylistSheet(quickBtn.dataset.quickAdd);
            return;
          }
          const moreBtn = e.target.closest('.btn-row-more');
          if (moreBtn && container.contains(moreBtn)) {
            e.stopPropagation();
            openTrackActionSheet(moreBtn.dataset.moreTrack);
            return;
          }
          const swipeWrap = e.target.closest('.song-swipe-wrap');
          if (swipeWrap && swipeWrap.classList.contains('is-swiped')) {
            swipeWrap.classList.remove('is-swiped');
            return;
          }
          const row = e.target.closest('.song-row');
          if (!row || !container.contains(row) || e.target.closest('button')) return;
          const id = row.dataset.trackId;
          if (!id) return;
          const opts = container._songRowOpts || {};
          if (opts.enableMultiSelect) {
            const nowChecked = !state.selectedTrackIds.has(id);
            if (nowChecked) state.selectedTrackIds.add(id);
            else state.selectedTrackIds.delete(id);
            state.msDeleteConfirm = false;
            const delBtn = $('btn-ms-delete');
            if (delBtn) delBtn.textContent = '删除';
            syncMultiSelectBar();
            // O(1) in-place DOM checkbox update — avoids destroying & rebuilding the whole library!
            const cardEl = row.closest('.agg-lib-card') || row;
            cardEl.classList.toggle('ring-1', nowChecked);
            cardEl.classList.toggle('ring-sky-400', nowChecked);
            cardEl.classList.toggle('bg-sky-500/20', nowChecked);
            const chk = cardEl.querySelector('.ms-check-box');
            if (chk) {
              chk.classList.toggle('bg-sky-400', nowChecked);
              chk.classList.toggle('border-sky-400', nowChecked);
              chk.classList.toggle('text-zinc-950', nowChecked);
              chk.classList.toggle('border-white/35', !nowChecked);
              chk.classList.toggle('bg-white/5', !nowChecked);
              chk.classList.toggle('text-transparent', !nowChecked);
            }
            return;
          }
          const nextIds = Array.isArray(opts.customQueueIds) && opts.customQueueIds.length
            ? opts.customQueueIds
            : getSortedTracks().map((t) => t.id);
          const nextCtx = opts.customQueueContext || { type: 'library', id: '', label: '全部曲库' };
          setPlaybackQueue(nextIds, nextCtx, { currentId: id });
          loadTrack(id, true);
          saveAppState();
        });
      }

      // Crash-proof Append-Only Incremental Batch Renderer for #library-list-container
      // Avoids WKWebView spacer-resizing / innerHTML-teardown scroll crashes while keeping first-paint <4ms!
      const LIB_BATCH_INITIAL = 50;
      const LIB_BATCH_STEP = 60;
      const libVirtualState = {
        active: false,
        mode: 'std', // 'agg' | 'std'
        items: [],
        multiSelect: false,
        renderedCount: 0,
        expandedAggIdx: -1,
        rafId: 0,
        scrollIdleTimer: 0,
        bound: false,
        pruned: false,
        savedScrollTop: 0
      };

      function closeLibraryTopLeftFan() {
        const fan = $('lib-tl-fan');
        const trig = $('btn-lib-tl-menu');
        if (fan) fan.classList.remove('is-open');
        $('view-library')?.classList.remove('lib-fan-open');
        if (trig) trig.setAttribute('aria-expanded', 'false');
      }

      function locatePlayingInLibrary() {
        closeLibraryTopLeftFan();
        const tid = state.currentTrackId;
        if (!tid) return showToast('当前未在播放歌曲');
        const pulseEl = (el) => {
          if (!el) return;
          try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
          el.classList.remove('lib-located-pulse');
          void el.offsetWidth;
          el.classList.add('lib-located-pulse');
          setTimeout(() => el.classList.remove('lib-located-pulse'), 1650);
        };
        if (state.libTab === 'songs') {
          const container = $('library-list-container');
          if (!container) return;
          if (libVirtualState.active && Array.isArray(libVirtualState.items) && libVirtualState.items.length) {
            const isAgg = libVirtualState.mode === 'agg';
            const targetIdx = libVirtualState.items.findIndex((it) =>
              isAgg ? Array.isArray(it.trackIds) && it.trackIds.includes(tid) : it.id === tid
            );
            if (targetIdx < 0) {
              showToast('当前歌曲不在当前筛选列表中');
              return;
            }
            let guard = 0;
            while (libVirtualState.renderedCount <= targetIdx && guard < 120) {
              paintLibVirtualWindow(container, false);
              guard++;
            }
            const targetEl = isAgg
              ? container.querySelector(`.agg-lib-card[data-agg-idx="${targetIdx}"]`)
              : container.querySelector(`.song-row[data-track-id="${CSS.escape ? CSS.escape(tid) : tid.replace(/"/g, '\\"')}"]`);
            if (targetEl) {
              pulseEl(targetEl);
              return;
            }
          }
          const direct = container.querySelector('.is-cur-track-card');
          if (direct) {
            pulseEl(direct);
            return;
          }
          showToast('未在当前列表中找到正在播放的歌曲');
          return;
        }
        const raw = state.tracks.find((t) => t.id === tid);
        const disp = raw ? getTrackDisplay(raw) : null;
        if (!disp) return showToast('未找到当前歌曲信息');
        if (state.libTab === 'albums') {
          const grid = $('albums-grid');
          const alb = disp.album || '未知专辑';
          const card = grid ? Array.from(grid.querySelectorAll('.album-card[data-album-name]')).find((c) => c.dataset.albumName === alb) : null;
          if (card) { pulseEl(card); return; }
          showToast(`未在专辑列表中找到「${alb}」`);
          return;
        }
        if (state.libTab === 'artists') {
          const grid = $('artists-grid');
          const art = disp.artist || '未知歌手';
          const card = grid ? Array.from(grid.querySelectorAll('.artist-card[data-artist-name]')).find((c) => c.dataset.artistName === art) : null;
          if (card) { pulseEl(card); return; }
          showToast(`未在歌手列表中找到「${art}」`);
        }
      }

      function pruneOffscreenLibraryList() {
        const container = $('library-list-container');
        if (!container || !libVirtualState.active || libVirtualState.renderedCount <= 120) return;
        libVirtualState.savedScrollTop = container.scrollTop || 0;
        libVirtualState.pruned = true;
        libVirtualState.renderedCount = 0;
        container.innerHTML = '';
      }

      function markListScrolling() {
        if (!libVirtualState.scrollIdleTimer) document.body.classList.add('is-scrolling-list');
        else clearTimeout(libVirtualState.scrollIdleTimer);
        libVirtualState.scrollIdleTimer = setTimeout(() => {
          libVirtualState.scrollIdleTimer = 0;
          document.body.classList.remove('is-scrolling-list');
        }, 180);
      }

      function ensureLibVirtualScrollBound(container) {
        if (!container || libVirtualState.bound) return;
        libVirtualState.bound = true;
        container.addEventListener('scroll', () => {
          markListScrolling();

          if (!libVirtualState.active || libVirtualState.renderedCount >= libVirtualState.items.length) return;
          if (libVirtualState.rafId) return;
          libVirtualState.rafId = requestAnimationFrame(() => {
            libVirtualState.rafId = 0;
            if (!libVirtualState.active || libVirtualState.renderedCount >= libVirtualState.items.length) return;
            if (container.scrollTop + container.clientHeight >= container.scrollHeight - 720) {
              paintLibVirtualWindow(container, false);
            }
          });
        }, { passive: true });
      }

      function paintLibVirtualWindow(container, force = false) {
        if (!libVirtualState.active || !container) return;
        const items = libVirtualState.items;
        const total = items.length;
        if (!total) return;

        const isAgg = libVirtualState.mode === 'agg';
        const multi = libVirtualState.multiSelect;

        if (force) {
          let initialCount = LIB_BATCH_INITIAL;
          const restoreScrollTop = libVirtualState.pruned ? (libVirtualState.savedScrollTop || 0) : 0;
          if (libVirtualState.pruned) {
            libVirtualState.pruned = false;
            initialCount = Math.min(260, Math.max(LIB_BATCH_INITIAL, Math.ceil(restoreScrollTop / 68) + 25));
          }
          const initialEnd = Math.min(total, initialCount);
          const htmlParts = new Array(initialEnd);
          for (let i = 0; i < initialEnd; i++) {
            htmlParts[i] = isAgg && hasOnlineSources() && typeof OnlineBridge.buildAggregateRowHtml === 'function'
              ? OnlineBridge.buildAggregateRowHtml(items[i], i, multi, i === libVirtualState.expandedAggIdx)
              : buildSongRowHtml(items[i], i + 1, '', multi);
          }
          libVirtualState.renderedCount = initialEnd;
          container.innerHTML = htmlParts.join('');
          if (restoreScrollTop > 0) {
            requestAnimationFrame(() => { container.scrollTop = restoreScrollTop; });
          }
          return;
        }

        const startIdx = libVirtualState.renderedCount;
        if (startIdx >= total) return;
        const nextEnd = Math.min(total, startIdx + LIB_BATCH_STEP);
        const htmlParts = new Array(nextEnd - startIdx);
        for (let i = startIdx; i < nextEnd; i++) {
          htmlParts[i - startIdx] = isAgg && hasOnlineSources() && typeof OnlineBridge.buildAggregateRowHtml === 'function'
            ? OnlineBridge.buildAggregateRowHtml(items[i], i, multi, i === libVirtualState.expandedAggIdx)
            : buildSongRowHtml(items[i], i + 1, '', multi);
        }
        libVirtualState.renderedCount = nextEnd;
        container.insertAdjacentHTML('beforeend', htmlParts.join(''));
      }

      function getLibrarySourceLabel() {
        if (hasOnlineSources() && typeof OnlineBridge.getLibrarySourceLabel === 'function') {
          return OnlineBridge.getLibrarySourceLabel();
        }
        return '本地';
      }

      function renderLibrary() {
        updateSidebarBadges();
        const isCanvas = state.libViewMode === 'canvas' && !state.multiSelectMode && !state.libCustomEditing;
        const isCoverFlow = state.libViewMode === 'coverflow' && !state.multiSelectMode && !state.libCustomEditing;
        if (hasOnlineSources() && typeof OnlineBridge.syncAggregateSearchVisibility === 'function') {
          OnlineBridge.syncAggregateSearchVisibility(isCanvas || isCoverFlow);
        }
        if (hasOnlineSources() && typeof OnlineBridge.renderAggregateLibrary === 'function' && OnlineBridge.renderAggregateLibrary({ isCanvas, isCoverFlow })) {
          return;
        }

        const tracks = getSortedTracks();
        setLibrarySubtitle(getLibrarySourceLabel(), `共 ${tracks.length} 首歌曲`);
        if (isCanvas) {
          renderCanvas();
          return;
        }
        if (isCoverFlow) {
          if (typeof renderCoverFlow === 'function') renderCoverFlow();
          return;
        }
        const container = $('library-list-container');

        if (!tracks.length) {
          libVirtualState.active = false;
          libVirtualState.items = [];
          libVirtualState.expandedAggIdx = -1;
          if (state.multiSelectMode) exitMultiSelectMode(false);
          if (hasOnlineSources() && typeof OnlineBridge.renderCloudEmptyLibrary === 'function' && OnlineBridge.renderCloudEmptyLibrary(container)) {
            return;
          }
          container.innerHTML = `
            <div class="liquid-panel rounded-3xl p-8 text-center space-y-4 mt-4">
              <div class="w-16 h-16 rounded-3xl bg-gradient-to-br from-sky-400/25 to-indigo-500/25 border border-white/15 flex items-center justify-center mx-auto">
                <svg class="w-8 h-8 text-sky-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2z"/></svg>
              </div>
              <div class="space-y-1">
                <h3 class="text-base font-bold text-white">曲库空空如也</h3>
                <p class="text-xs text-white/55">支持选择整个音乐文件夹持久关联，或批量导入本地 MP3 / FLAC / M4A 与同名 .lrc 歌词</p>
              </div>
              <button id="btn-empty-import" class="px-5 py-2.5 rounded-full bg-white text-zinc-950 text-xs font-semibold shadow-lg active:scale-95 transition">添加我的音乐</button>
            </div>`;
          on('btn-empty-import', () => {
            openAddMusicSheet();
          });
          return;
        }

        syncMultiSelectBar(tracks.length);
        syncSortButtonsUI();
        const isReordering = state.libCustomEditing && state.sortMode === 'custom' && !state.multiSelectMode;
        if (!isReordering) {
          ensureLibVirtualScrollBound(container);
          libVirtualState.active = true;
          libVirtualState.mode = 'std';
          libVirtualState.items = tracks;
          libVirtualState.multiSelect = Boolean(state.multiSelectMode);
          libVirtualState.renderedCount = 0;
          libVirtualState.expandedAggIdx = -1;
          paintLibVirtualWindow(container, true);
          attachSongRowListeners(container, state.multiSelectMode);
          return;
        }
        libVirtualState.active = false;
        libVirtualState.items = [];
        const gripSvg = `<svg class="w-4 h-4 text-sky-300/80 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" d="M5 9h14M5 15h14"/></svg>`;
        container.innerHTML = `<div class="text-[11px] text-sky-200/80 px-2 pb-1 flex items-center justify-between"><span>按住右侧 ≡ 即可拖动排序</span><span class="text-white/45">松手自动保存</span></div>` + tracks
          .map((t, idx) => `
              <div data-track-id="${escapeHtml(t.id)}" class="song-row song-card-glass rounded-2xl p-2.5 flex items-center justify-between gap-3 transition select-none cursor-grab active:cursor-grabbing">
                <div class="flex items-center gap-3 min-w-0 flex-1 pointer-events-none">
                  <span class="reorder-idx w-5 text-center text-[11px] font-semibold text-white/45 tabular-nums shrink-0">${idx + 1}</span>
                  <img src="${escapeHtml(getListThumbCoverUrl(t.cover))}" loading="lazy" decoding="async" alt="" class="w-11 h-11 rounded-xl object-cover bg-white/10 shrink-0" />
                  <div class="min-w-0 flex-1">
                    <div class="text-sm font-semibold text-white truncate">${escapeHtml(t.title)}</div>
                    <div class="text-xs text-white/55 truncate mt-0.5">${escapeHtml(t.artist)}</div>
                  </div>
                </div>
                <div class="drag-handle flex items-center justify-center w-10 h-10 rounded-full bg-white/10 active:bg-sky-400/25 shrink-0 cursor-grab active:cursor-grabbing" style="touch-action:none;-webkit-user-select:none;user-select:none;" aria-label="按住拖动排序">${gripSvg}</div>
              </div>`)
          .join('');
        attachLongPressDragReorder({
          container,
          itemSelector: '.song-row[data-track-id]',
          getId: (el) => el.dataset.trackId,
          onCommit: async (newIds) => {
            state.customTrackOrder = newIds;
            await saveAppState();
            renderLibrary();
          }
        });
      }

      function attachLongPressDragReorder({ container, itemSelector, getId, onCommit }) {
        if (!container) return;
        let draggingEl = null;
        let lastX = 0;
        let lastY = 0;
        let moved = false;
        let autoScrollRaf = null;

        const stopAutoScroll = () => {
          if (autoScrollRaf) {
            cancelAnimationFrame(autoScrollRaf);
            autoScrollRaf = null;
          }
        };

        const runAutoScroll = () => {
          if (!draggingEl) {
            autoScrollRaf = null;
            return;
          }
          const rect = container.getBoundingClientRect();
          const edge = 76;
          let step = 0;
          if (lastY < rect.top + edge) {
            step = -Math.max(4, Math.round(((rect.top + edge - lastY) / edge) * 14));
          } else if (lastY > rect.bottom - edge) {
            step = Math.max(4, Math.round(((lastY - (rect.bottom - edge)) / edge) * 14));
          }
          if (step !== 0) container.scrollTop += step;
          autoScrollRaf = requestAnimationFrame(runAutoScroll);
        };

        const updateOrderIndices = () => {
          container.querySelectorAll(itemSelector).forEach((el, idx) => {
            const idxBadge = el.querySelector('.reorder-idx');
            if (idxBadge) idxBadge.textContent = String(idx + 1);
          });
        };

        const swapAtPoint = (x, y) => {
          if (!draggingEl) return;
          const prevPe = draggingEl.style.pointerEvents;
          draggingEl.style.pointerEvents = 'none';
          const target = document.elementFromPoint(x, y);
          draggingEl.style.pointerEvents = prevPe;
          const hit = target && target.closest ? target.closest(itemSelector) : null;
          if (!hit || hit === draggingEl || !container.contains(hit)) return;
          const items = [...container.querySelectorAll(itemSelector)];
          const dragIdx = items.indexOf(draggingEl);
          const hitIdx = items.indexOf(hit);
          if (dragIdx === -1 || hitIdx === -1) return;
          if (dragIdx < hitIdx) hit.after(draggingEl);
          else hit.before(draggingEl);
          moved = true;
          updateOrderIndices();
        };

        const onMove = (e) => {
          if (!draggingEl) return;
          const pt = e.touches && e.touches[0] ? e.touches[0] : e;
          if (!pt) return;
          if (e.cancelable) e.preventDefault();
          lastX = pt.clientX;
          lastY = pt.clientY;
          swapAtPoint(lastX, lastY);
        };

        const finishDrag = async (commit) => {
          window.removeEventListener('touchmove', onMove, { passive: false });
          window.removeEventListener('touchend', onEnd);
          window.removeEventListener('touchcancel', onCancel);
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onEnd);
          stopAutoScroll();
          if (!draggingEl) return;
          const el = draggingEl;
          draggingEl = null;
          el.style.transform = '';
          el.style.zIndex = '';
          el.style.boxShadow = '';
          el.style.opacity = '';
          el.style.pointerEvents = '';
          el.classList.remove('ring-2', 'ring-sky-400/80');
          if (commit && moved) {
            const newIds = [...container.querySelectorAll(itemSelector)].map(getId).filter(Boolean);
            await onCommit(newIds);
          }
        };

        const onEnd = () => { finishDrag(true); };
        const onCancel = () => { finishDrag(false); };

        const startDrag = (card, x, y) => {
          if (draggingEl) finishDrag(false);
          draggingEl = card;
          lastX = x;
          lastY = y;
          moved = false;
          card.style.zIndex = '40';
          card.style.opacity = '0.94';
          card.style.transform = 'scale(1.025)';
          card.style.boxShadow = '0 14px 36px rgba(56, 189, 248, 0.30)';
          card.classList.add('ring-2', 'ring-sky-400/80');
          suppressNextClickHaptic(420);
          triggerHaptic(12);
          window.addEventListener('touchmove', onMove, { passive: false });
          window.addEventListener('touchend', onEnd, { passive: true });
          window.addEventListener('touchcancel', onCancel, { passive: true });
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onEnd);
          if (!autoScrollRaf) autoScrollRaf = requestAnimationFrame(runAutoScroll);
        };

        container.querySelectorAll(itemSelector).forEach((card) => {
          const handle = card.querySelector('.drag-handle') || card;
          handle.addEventListener('contextmenu', (e) => e.preventDefault());
          handle.addEventListener('touchstart', (e) => {
            const pt = e.touches && e.touches[0];
            if (!pt) return;
            if (e.cancelable) e.preventDefault();
            startDrag(card, pt.clientX, pt.clientY);
          }, { passive: false });
          handle.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            startDrag(card, e.clientX, e.clientY);
          });
        });
      }

      const groupCollator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
      function compareAlphaAZ(a, b) {
        return groupCollator.compare(String(a || ''), String(b || ''));
      }

      function ensureCustomGroupOrder(type, names) {
        const key = type === 'album' ? 'customAlbumOrder' : 'customArtistOrder';
        const existing = new Set(names);
        const cleaned = (state[key] || []).filter((n) => existing.has(n));
        const inSet = new Set(cleaned);
        names.forEach((n) => {
          if (!inSet.has(n)) cleaned.push(n);
        });
        state[key] = cleaned;
        return cleaned;
      }

      function sortGroupItems(items, type) {
        const favSet = new Set(type === 'album' ? state.favoriteAlbums : state.favoriteArtists);
        const mode = type === 'album' ? (state.albumSortMode || 'az') : (state.artistSortMode || 'az');
        if (mode === 'custom') {
          const order = ensureCustomGroupOrder(type, items.map((x) => x.name));
          const rank = new Map(order.map((n, idx) => [n, idx]));
          return [...items].sort((a, b) => {
            const favDiff = (favSet.has(b.name) ? 1 : 0) - (favSet.has(a.name) ? 1 : 0);
            if (favDiff !== 0) return favDiff;
            return (rank.get(a.name) ?? 999999) - (rank.get(b.name) ?? 999999);
          });
        }
        return [...items].sort((a, b) => {
          const favDiff = (favSet.has(b.name) ? 1 : 0) - (favSet.has(a.name) ? 1 : 0);
          if (favDiff !== 0) return favDiff;
          if (mode === 'za') return compareAlphaAZ(b.name, a.name);
          if (mode === 'count') {
            const diff = b.tracks.length - a.tracks.length;
            return diff !== 0 ? diff : compareAlphaAZ(a.name, b.name);
          }
          return compareAlphaAZ(a.name, b.name);
        });
      }

      function getSortedAlbums() {
        const tracks = getActiveLibraryTracks().map(getTrackDisplay);
        const map = new Map();
        tracks.forEach((t) => {
          const key = t.album || '未知专辑';
          if (!map.has(key)) map.set(key, { name: key, artist: t.artist, cover: t.cover, tracks: [] });
          map.get(key).tracks.push(t);
        });
        return sortGroupItems([...map.values()], 'album');
      }

      function getSortedArtists() {
        const tracks = getActiveLibraryTracks().map(getTrackDisplay);
        const map = new Map();
        tracks.forEach((t) => {
          const key = t.artist || '未知歌手';
          if (!map.has(key)) map.set(key, { name: key, cover: t.cover, tracks: [] });
          map.get(key).tracks.push(t);
        });
        return sortGroupItems([...map.values()], 'artist');
      }

      async function toggleGroupFavorite(type, name) {
        const listKey = type === 'album' ? 'favoriteAlbums' : 'favoriteArtists';
        const list = state[listKey] || [];
        const idx = list.indexOf(name);
        if (idx >= 0) {
          list.splice(idx, 1);
          showToast(`已取消收藏「${name}」`);
        } else {
          list.unshift(name);
          showToast(`已收藏「${name}」并置顶`);
        }
        state[listKey] = list;
        await saveAppState();
        if (type === 'album') renderAlbums();
        else renderArtists();
      }

      async function moveCustomGroupItem(type, name, delta) {
        const list = type === 'album' ? getSortedAlbums() : getSortedArtists();
        const names = list.map((x) => x.name);
        const order = ensureCustomGroupOrder(type, names);
        const idx = order.indexOf(name);
        const targetIdx = idx + delta;
        if (idx === -1 || targetIdx < 0 || targetIdx >= order.length) return;
        const [item] = order.splice(idx, 1);
        order.splice(targetIdx, 0, item);
        if (type === 'album') state.customAlbumOrder = order;
        else state.customArtistOrder = order;
        await saveAppState();
        if (type === 'album') renderAlbums();
        else renderArtists();
      }

      function buildStarIconSvg(filled) {
        return filled
          ? '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z"/></svg>'
          : '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path stroke-linecap="round" stroke-linejoin="round" d="M12 2.8l2.85 5.77 6.37.93-4.61 4.49 1.09 6.35L12 17.34l-5.7 3 1.09-6.35L2.78 9.5l6.37-.93L12 2.8z"/></svg>';
      }

      // Keep the grid, scroll position and decoded covers intact when toggling a card.
      function bindGroupGrid(grid, type) {
        if (grid._groupClickBound) return;
        grid._groupClickBound = true;
        on(grid, 'click', (e) => {
          const card = e.target.closest('.' + type + '-card');
          if (!card || !grid.contains(card)) return;
          const name = card.dataset[type + 'Name'];
          if (e.target.closest('button')) {
            if (e.target.closest('.btn-fav-' + type)) {
              e.stopPropagation();
              toggleGroupFavorite(type, name);
            }
            return;
          }
          const check = card.querySelector('.group-selection-check');
          if (!check || !state.multiSelectMode) {
            if (!state.libCustomEditing) openGroupDetail(type, name);
            return;
          }
          const checked = !state.selectedGroupKeys.has(name);
          if (checked) state.selectedGroupKeys.add(name);
          else state.selectedGroupKeys.delete(name);
          const favorites = type === 'album' ? state.favoriteAlbums : state.favoriteArtists;
          card.classList.toggle('fav-gold-ring', !checked && favorites.includes(name));
          for (const cls of ['ring-2', 'ring-sky-400', 'bg-sky-500/20']) card.classList.toggle(cls, checked);
          for (const cls of ['bg-sky-400', 'border-sky-400', 'text-zinc-950']) check.classList.toggle(cls, checked);
          for (const cls of ['border-white/50', 'bg-black/45', 'text-transparent']) check.classList.toggle(cls, !checked);
          state.msDeleteConfirm = false;
          const delBtn = $('btn-ms-delete');
          if (delBtn) delBtn.textContent = '删除';
          syncMultiSelectBar(grid.childElementCount);
        });
      }

      function renderAlbums() {
        syncSortButtonsUI();
        const albums = getSortedAlbums();
        syncMultiSelectBar(albums.length);
        const favSet = new Set(state.favoriteAlbums);
        const isMs = state.multiSelectMode && state.libTab === 'albums';
        const isCustom = state.libCustomEditing && !isMs && state.libTab === 'albums';
        setLibrarySubtitle(getLibrarySourceLabel(), `共 ${albums.length} 张专辑`);
        const grid = $('albums-grid');
        if (!albums.length) {
          grid.innerHTML = `<div class="col-span-full text-center text-xs text-white/45 py-12">${state.musicSource && state.musicSource !== 'local' ? '暂无音乐' : '暂无专辑数据，请先导入音乐'}</div>`;
          return;
        }

        grid.innerHTML = albums
          .map((alb, idx) => {
            const isFav = favSet.has(alb.name);
            const isChecked = isMs && state.selectedGroupKeys.has(alb.name);
            return `
            <div data-album-name="${escapeHtml(alb.name)}" class="album-card relative clear-liquid-card rounded-3xl p-3 space-y-2.5 cursor-pointer active:scale-[0.98] transition ${isChecked ? 'ring-2 ring-sky-400 bg-sky-500/20' : isFav ? 'fav-gold-ring' : ''}">
              ${
                isMs
                  ? `<div class="group-selection-check absolute top-4 left-4 z-10 w-6 h-6 rounded-full border-2 flex items-center justify-center shadow transition ${isChecked ? 'bg-sky-400 border-sky-400 text-zinc-950' : 'border-white/50 bg-black/45 text-transparent'}">
                      <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                    </div>`
                  : ''
              }
              <div class="w-full aspect-square rounded-2xl overflow-hidden bg-white/10 shadow-md ${isFav ? 'fav-album-cover-wrap' : ''}">
                <img src="${escapeHtml(sanitizeCoverUrl(alb.cover))}" alt="" loading="lazy" decoding="async" class="w-full h-full object-cover" />
              </div>
              <div class="px-0.5 flex items-center justify-between gap-1.5">
                <div class="min-w-0 flex-1">
                  <div class="text-xs sm:text-sm font-bold text-white truncate">${escapeHtml(alb.name)}</div>
                  <div class="text-[11px] text-white/55 truncate mt-0.5">${escapeHtml(alb.artist)} · ${alb.tracks.length} 首</div>
                </div>
                ${
                  isCustom
                    ? `<div class="drag-handle w-9 h-9 rounded-full bg-white/[0.12] active:bg-sky-400/25 flex items-center justify-center shrink-0 cursor-grab active:cursor-grabbing" style="touch-action:none;-webkit-user-select:none;user-select:none;" title="按住拖动排序">
                        <svg class="w-4 h-4 text-sky-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" d="M5 9h14M5 15h14"/></svg>
                      </div>`
                    : !isMs
                      ? `<button data-fav-album="${escapeHtml(alb.name)}" class="btn-fav-album w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition active:scale-90 ${isFav ? 'text-amber-300 bg-amber-400/15' : 'text-white/35 hover:text-white/75 hover:bg-white/10'}" title="${isFav ? '取消收藏' : '收藏专辑'}" aria-label="收藏专辑">${buildStarIconSvg(isFav)}</button>`
                      : ''
                }
              </div>
            </div>`;
          })
          .join('');

        bindGroupGrid(grid, 'album');
        if (isCustom) {
          showToast('长按任意专辑卡片即可拖动排序');
          attachLongPressDragReorder({
            container: grid,
            itemSelector: '.album-card[data-album-name]',
            getId: (el) => el.dataset.albumName,
            onCommit: async (newOrder) => {
              state.customAlbumOrder = newOrder;
              await saveAppState();
              renderAlbums();
            }
          });
        }
      }

      function renderArtists() {
        syncSortButtonsUI();
        const artists = getSortedArtists();
        syncMultiSelectBar(artists.length);
        const favSet = new Set(state.favoriteArtists);
        const isMs = state.multiSelectMode && state.libTab === 'artists';
        const isCustom = state.libCustomEditing && !isMs && state.libTab === 'artists';
        setLibrarySubtitle(getLibrarySourceLabel(), `共 ${artists.length} 位歌手`);
        const grid = $('artists-grid');
        if (!artists.length) {
          grid.innerHTML = `<div class="col-span-full text-center text-xs text-white/45 py-12">${state.musicSource && state.musicSource !== 'local' ? '暂无音乐' : '暂无歌手数据，请先导入音乐'}</div>`;
          return;
        }

        grid.innerHTML = artists
          .map((art, idx) => {
            const isFav = favSet.has(art.name);
            const isChecked = isMs && state.selectedGroupKeys.has(art.name);
            return `
            <div data-artist-name="${escapeHtml(art.name)}" class="artist-card relative clear-liquid-card rounded-3xl p-3.5 text-center space-y-2.5 cursor-pointer active:scale-[0.98] transition ${isChecked ? 'ring-2 ring-sky-400 bg-sky-500/20' : isFav ? 'fav-gold-ring' : ''}">
              ${
                isMs
                  ? `<div class="group-selection-check absolute top-3 left-3 z-10 w-6 h-6 rounded-full border-2 flex items-center justify-center shadow transition ${isChecked ? 'bg-sky-400 border-sky-400 text-zinc-950' : 'border-white/50 bg-black/45 text-transparent'}">
                      <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                    </div>`
                  : ''
              }
              ${
                !isMs && !isCustom
                  ? `<button data-fav-artist="${escapeHtml(art.name)}" class="btn-fav-artist absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full flex items-center justify-center transition active:scale-90 ${isFav ? 'text-amber-300 bg-amber-400/15' : 'text-white/35 hover:text-white/75 hover:bg-white/10'}" title="${isFav ? '取消收藏' : '收藏歌手'}" aria-label="收藏歌手">${buildStarIconSvg(isFav)}</button>`
                  : ''
              }
              <img src="${escapeHtml(sanitizeCoverUrl(art.cover))}" alt="" loading="lazy" decoding="async" class="w-24 h-24 rounded-full object-cover mx-auto border-2 border-white/15 bg-white/10 shadow-lg" />
              <div>
                <div class="text-xs sm:text-sm font-bold text-white truncate">${escapeHtml(art.name)}</div>
                <div class="text-[11px] text-white/55 mt-0.5">${art.tracks.length} 首歌曲</div>
              </div>
              ${
                isCustom
                  ? `<div class="flex items-center justify-center pt-0.5">
                      <span class="drag-handle px-3 py-1 rounded-full bg-white/[0.12] active:bg-sky-400/25 text-[11px] text-sky-200 font-medium cursor-grab active:cursor-grabbing" style="touch-action:none;-webkit-user-select:none;user-select:none;">≡ 按住拖动</span>
                    </div>`
                  : ''
              }
            </div>`;
          })
          .join('');

        bindGroupGrid(grid, 'artist');
        if (isCustom) {
          showToast('长按任意歌手卡片即可拖动排序');
          attachLongPressDragReorder({
            container: grid,
            itemSelector: '.artist-card[data-artist-name]',
            getId: (el) => el.dataset.artistName,
            onCommit: async (newOrder) => {
              state.customArtistOrder = newOrder;
              await saveAppState();
              renderArtists();
            }
          });
        }
      }

