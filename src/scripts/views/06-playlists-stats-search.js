      function openEditPlaylistModal(playlistId) {
        const pl = state.playlists.find((p) => p.id === playlistId);
        if (!pl) return;
        triggerHaptic?.('medium');
        state.editingPlaylistId = playlistId;
        const trackById = new Map(state.tracks.map((t) => [t.id, t]));
        const validTracks = (pl.trackIds || [])
          .map((id) => trackById.get(id))
          .filter(Boolean)
          .map(getTrackDisplay);
        const fallbackCover = pl.cover || validTracks[0]?.cover || DEFAULT_APP_COVER;
        $('edit-pl-cover-preview').src = fallbackCover;
        $('edit-pl-cover-preview').dataset.pendingCover = pl.cover || '';
        $('input-edit-pl-name').value = pl.name || '';
        state.editPlDeleteConfirmId = null;
        const delLbl = $('btn-edit-pl-delete-label');
        if (delLbl) delLbl.textContent = '删除歌单';
        openCenteredModal('modal-edit-playlist');
      }

      function applyPlaylistLayoutUI() {
        const layout = state.diy.playlistLayout || 'grid';
        const size = state.diy.playlistCardSize || 'md';
        const shape = state.diy.playlistCardShape || 'rounded';

        document.querySelectorAll('.pl-layout-btn').forEach((b) => {
          const active = b.dataset.plLayout === layout;
          b.classList.toggle('bg-white/20', active);
          b.classList.toggle('text-white', active);
          b.classList.toggle('bg-white/[0.08]', !active);
          b.classList.toggle('text-white/75', !active);
        });
        document.querySelectorAll('.pl-size-btn').forEach((b) => {
          const active = b.dataset.plSize === size;
          b.classList.toggle('bg-white/20', active);
          b.classList.toggle('text-white', active);
          b.classList.toggle('bg-white/[0.08]', !active);
          b.classList.toggle('text-white/75', !active);
        });
        document.querySelectorAll('.pl-shape-btn').forEach((b) => {
          const active = b.dataset.plShape === shape;
          b.classList.toggle('bg-white/20', active);
          b.classList.toggle('text-white', active);
          b.classList.toggle('bg-white/[0.08]', !active);
          b.classList.toggle('text-white/75', !active);
        });
      }

      function renderPlaylists() {
        updateSidebarBadges();
        applyPlaylistLayoutUI();
        const activePlaylists = getActivePlaylists();
        const isAggPl = hasOnlineSources() && state.musicSource === 'aggregate';
        const isKgSrc = Boolean(hasOnlineSources() && state.musicSource && state.musicSource !== 'local' && !isAggPl);
        const cloudSrcLabel = isKgSrc && typeof OnlineBridge.getSourceLabel === 'function'
          ? OnlineBridge.getSourceLabel(state.musicSource)
          : '';
        $('playlists-subtitle').textContent = isAggPl
          ? `聚合歌单 · 共 ${activePlaylists.length} 个歌单`
          : isKgSrc
            ? `${cloudSrcLabel}歌单 · 共 ${activePlaylists.length} 个歌单`
            : `共 ${activePlaylists.length} 个歌单`;
        const btnNewPl = $('btn-new-playlist');
        if (btnNewPl) btnNewPl.classList.toggle('hidden', isKgSrc);
        const grid = $('playlists-grid');

        const layout = state.diy.playlistLayout || 'grid';
        const size = state.diy.playlistCardSize || 'md';
        const shape = state.diy.playlistCardShape || 'rounded';

        const gridColsClass =
          layout === 'list'
            ? 'grid-cols-1 gap-2.5'
            : size === 'sm'
            ? 'grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5'
            : size === 'lg'
            ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4'
            : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5';

        grid.className = layout === 'list'
          ? 'pl-scroll-pad flex-1 overflow-y-auto no-scrollbar px-4 sm:px-6 pb-48 flex flex-col gap-2.5'
          : `pl-scroll-pad flex-1 overflow-y-auto no-scrollbar px-4 sm:px-6 pb-48 grid ${gridColsClass} content-start auto-rows-max`;

        const topSectionHtml = hasOnlineSources() && typeof OnlineBridge.buildPlaylistsTopSectionHtml === 'function'
          ? OnlineBridge.buildPlaylistsTopSectionHtml(layout)
          : '';

        if (!activePlaylists.length) {
          if (isKgSrc && typeof OnlineBridge.renderEmptyCloudPlaylists === 'function') {
            OnlineBridge.renderEmptyCloudPlaylists(grid, cloudSrcLabel);
            if (topSectionHtml) {
              grid.insertAdjacentHTML('afterbegin', topSectionHtml);
              if (typeof OnlineBridge.bindPlaylistsTopSection === 'function') OnlineBridge.bindPlaylistsTopSection(grid);
            }
            return;
          }
          grid.innerHTML = `${topSectionHtml}<div class="col-span-full liquid-panel rounded-3xl p-8 text-center space-y-3 mt-2">
              <p class="text-sm font-semibold text-white">还没有创建个人歌单</p>
              <p class="text-xs text-white/50">点击右上角「新建歌单」，整理你的专属听歌合集</p>
            </div>`;
          if (topSectionHtml && typeof OnlineBridge.bindPlaylistsTopSection === 'function') {
            OnlineBridge.bindPlaylistsTopSection(grid);
          }
          return;
        }

        const shapeClass = shape === 'square' ? 'rounded-none' : shape === 'circle' ? 'rounded-full' : 'rounded-2xl';
        const listImgSize = size === 'sm' ? 'w-12 h-12' : size === 'lg' ? 'w-20 h-20' : 'w-14 h-14';
        const gridBtnSize = size === 'sm' ? 'w-6 h-6' : 'w-8 h-8';
        const gridIconSize = size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5';

        const trackById = new Map(state.tracks.map((t) => [t.id, t]));
        grid.innerHTML = topSectionHtml + activePlaylists
          .map((pl) => {
            const validTracks = (pl.trackIds || [])
              .map((id) => trackById.get(id))
              .filter(Boolean)
              .map(getTrackDisplay);
            const covers = validTracks.slice(0, 4).map((t) => t.cover);

            const renderCover = (sizeCls) => {
              if (pl.cover) {
                return `<img src="${escapeHtml(sanitizeCoverUrl(pl.cover))}" onerror="this.onerror=null;this.src='./icon-512.png'" alt="" loading="lazy" decoding="async" class="${sizeCls} ${shapeClass} object-cover bg-white/10 shrink-0" />`;
              }
              if (covers.length >= 4 && shape !== 'circle') {
                return `<div class="${sizeCls} ${shapeClass} overflow-hidden grid grid-cols-2 grid-rows-2 gap-0.5 bg-white/10 shrink-0">
                  ${covers.map((c) => `<img src="${escapeHtml(sanitizeCoverUrl(c))}" alt="" loading="lazy" decoding="async" class="w-full h-full object-cover" />`).join('')}
                </div>`;
              }
              const singleCover = covers[0] || DEFAULT_APP_COVER;
              return `<img src="${escapeHtml(sanitizeCoverUrl(singleCover))}" alt="" loading="lazy" decoding="async" class="${sizeCls} ${shapeClass} object-cover bg-white/10 shrink-0" />`;
            };

            const isCloudPl = isCloudPlaylistObj(pl);
            const plBadgeHtml = hasOnlineSources() && typeof OnlineBridge.buildPlaylistBadgeHtml === 'function'
              ? OnlineBridge.buildPlaylistBadgeHtml(pl)
              : '';
            const trackCountNum = isCloudPl && !pl._loaded ? (pl.kgCount || validTracks.length) : validTracks.length;

            const wrapSwipe = (innerCard) => `
              <div data-swipe-pl="${escapeHtml(pl.id)}" class="pl-swipe-wrap${layout === 'list' ? ' is-list-swipe' : ''}">
                <div class="pl-swipe-actions">
                  <button data-swipe-cancel="${escapeHtml(pl.id)}" class="btn-pl-swipe-cancel px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-medium text-white whitespace-nowrap">取消</button>
                  <button data-swipe-delete="${escapeHtml(pl.id)}" class="btn-pl-swipe-delete px-3.5 py-1.5 rounded-full bg-rose-500 hover:bg-rose-400 text-xs font-semibold text-white shadow-lg whitespace-nowrap">${isCloudPl ? '从本机删除' : '确认删除'}</button>
                </div>
                ${innerCard}
              </div>`;

            if (layout === 'list') {
              return wrapSwipe(`
                <div data-playlist-id="${escapeHtml(pl.id)}" class="playlist-card liquid-panel rounded-3xl p-3 flex items-center justify-between gap-2.5 cursor-pointer active:scale-[0.985] transition select-none">
                  <div class="flex items-center gap-3 min-w-0 flex-1">
                    ${renderCover(listImgSize)}
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 min-w-0">
                        <div class="text-sm font-bold text-white truncate">${escapeHtml(pl.name)}</div>
                        ${plBadgeHtml}
                      </div>
                      <div class="text-xs text-white/55 mt-0.5 tabular-nums">${trackCountNum} 首歌曲</div>
                    </div>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <button data-pl-shuffle="${escapeHtml(pl.id)}" class="btn-pl-card-shuffle bg-white/10 border border-white/15 hover:bg-white/[0.18] w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white active:scale-90 transition" aria-label="随机播放">
                      <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
                    </button>
                    <button data-pl-play="${escapeHtml(pl.id)}" class="btn-pl-card-play bg-white/10 border border-white/15 hover:bg-white/[0.18] w-8 h-8 rounded-full flex items-center justify-center text-white hover:text-sky-200 active:scale-90 transition" aria-label="顺序播放">
                      <svg class="w-3.5 h-3.5 translate-x-[0.5px]" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                    </button>
                    <svg class="w-4 h-4 text-white/35 ml-0.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>
                  </div>
                </div>`);
            }

            if (size === 'sm') {
              return wrapSwipe(`
                <div data-playlist-id="${escapeHtml(pl.id)}" class="playlist-card liquid-panel rounded-3xl p-2 space-y-1.5 cursor-pointer active:scale-[0.98] transition select-none">
                  ${renderCover('w-full aspect-square')}
                  <div class="px-0.5 text-center">
                    <div class="text-[11px] font-bold text-white truncate">${escapeHtml(pl.name)}</div>
                    <div class="flex items-center justify-center gap-1 mt-0.5">${plBadgeHtml}<span class="text-[10px] text-white/55 whitespace-nowrap tabular-nums">${trackCountNum} 首</span></div>
                  </div>
                  <div class="flex items-center justify-center gap-1.5 pt-0.5">
                    <button data-pl-shuffle="${escapeHtml(pl.id)}" class="btn-pl-card-shuffle bg-white/10 border border-white/15 hover:bg-white/[0.18] w-6 h-6 rounded-full flex items-center justify-center text-white/85 hover:text-white active:scale-90 transition" aria-label="随机播放">
                      <svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
                    </button>
                    <button data-pl-play="${escapeHtml(pl.id)}" class="btn-pl-card-play bg-white/10 border border-white/15 hover:bg-white/[0.18] w-6 h-6 rounded-full flex items-center justify-center text-white hover:text-sky-200 active:scale-90 transition" aria-label="顺序播放">
                      <svg class="w-3 h-3 translate-x-[0.5px]" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                    </button>
                  </div>
                </div>`);
            }

            const mdBtnCls = size === 'lg' ? 'w-8 h-8' : 'w-7 h-7';
            const mdIconCls = size === 'lg' ? 'w-3.5 h-3.5' : 'w-3 h-3';
            return wrapSwipe(`
              <div data-playlist-id="${escapeHtml(pl.id)}" class="playlist-card liquid-panel rounded-[26px] p-2.5 space-y-2 cursor-pointer active:scale-[0.98] transition select-none">
                <div class="relative">${renderCover('w-full aspect-square shadow-md shadow-black/25')}</div>
                <div class="px-1 space-y-1.5">
                  <div class="${size === 'lg' ? 'text-sm' : 'text-[13px]'} font-bold text-white truncate leading-snug">${escapeHtml(pl.name)}</div>
                  <div class="flex items-center justify-between gap-1.5">
                    <div class="flex items-center gap-1.5 min-w-0">
                      ${plBadgeHtml}
                      <span class="text-[11px] text-white/60 whitespace-nowrap tabular-nums truncate">${trackCountNum} 首</span>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                      <button data-pl-shuffle="${escapeHtml(pl.id)}" class="btn-pl-card-shuffle bg-white/10 border border-white/15 hover:bg-white/[0.18] ${mdBtnCls} rounded-full flex items-center justify-center text-white/85 hover:text-white active:scale-90 transition" aria-label="随机播放">
                        <svg class="${mdIconCls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
                      </button>
                      <button data-pl-play="${escapeHtml(pl.id)}" class="btn-pl-card-play bg-white/10 border border-white/15 hover:bg-white/[0.18] ${mdBtnCls} rounded-full flex items-center justify-center text-white hover:text-sky-200 active:scale-90 transition" aria-label="顺序播放">
                        <svg class="${mdIconCls} translate-x-[0.5px]" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                      </button>
                    </div>
                  </div>
                </div>
              </div>`);
          })
          .join('');

        if (topSectionHtml && typeof OnlineBridge.bindPlaylistsTopSection === 'function') {
          OnlineBridge.bindPlaylistsTopSection(grid);
        }
        grid.querySelectorAll('.btn-pl-card-play').forEach((btn) => {
          on(btn, 'click', async (e) => {
            e.stopPropagation();
            const pl = findPlaylistById(btn.dataset.plPlay);
            if (!pl) return;
            if (isCloudPlaylistObj(pl) && !pl._loaded && typeof OnlineBridge.ensurePlaylistLoaded === 'function') {
              await OnlineBridge.ensurePlaylistLoaded(pl);
              if (!findPlaylistById(pl.id)) return;
            }
            const validIds = (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
            if (!validIds.length) return showToast('歌单内暂无可播放歌曲');
            const firstId = setPlaybackQueue(validIds, { type: 'playlist', id: pl.id, label: pl.name || '歌单' }, { playMode: 'loop' });
            await loadTrack(firstId, true);
            saveAppState();
            showToast(`顺序播放：${pl.name}`);
          });
        });

        grid.querySelectorAll('.btn-pl-card-shuffle').forEach((btn) => {
          on(btn, 'click', async (e) => {
            e.stopPropagation();
            const pl = findPlaylistById(btn.dataset.plShuffle);
            if (!pl) return;
            if (isCloudPlaylistObj(pl) && !pl._loaded && typeof OnlineBridge.ensurePlaylistLoaded === 'function') {
              await OnlineBridge.ensurePlaylistLoaded(pl);
              if (!findPlaylistById(pl.id)) return;
            }
            const validIds = (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
            if (!validIds.length) return showToast('歌单内暂无可播放歌曲');
            const firstId = setPlaybackQueue(validIds, { type: 'playlist', id: pl.id, label: pl.name || '歌单' }, { startShuffled: true });
            await loadTrack(firstId, true);
            saveAppState();
            showToast(`随机播放：${pl.name}`);
          });
        });

        const cloudRemovals = new Map();
        for (const pl of activePlaylists) {
          if (isCloudPlaylistObj(pl)) cloudRemovals.set(String(pl.id), OnlineBridge.prepareCloudPlaylistRemoval(pl));
        }
        grid.querySelectorAll('.playlist-card').forEach((card) => {
          const plId = card.dataset.playlistId;
          let pressTimer = null;
          let longPressed = false;
          let touchActive = false;
          let swipeAxis = '';
          let startX = 0;
          let startY = 0;
          let startTs = 0;
          let lastDx = 0;
          let lastDy = 0;
          let swipedJustNow = false;
          const wrapEl = card.closest('.pl-swipe-wrap');
          const actionsEl = wrapEl ? wrapEl.querySelector('.pl-swipe-actions') : null;

          const cancelPress = () => {
            clearTimeout(pressTimer);
            pressTimer = null;
          };

          const clearDragStyles = () => {
            card.style.transition = '';
            card.style.transform = '';
            card.style.opacity = '';
            if (actionsEl) {
              actionsEl.style.transition = '';
              actionsEl.style.opacity = '';
            }
          };

          on(card, 'touchstart', (e) => {
            if (!e.touches || e.touches.length !== 1 || e.target.closest('button')) {
              touchActive = false;
              return;
            }
            longPressed = false;
            touchActive = true;
            swipeAxis = '';
            lastDx = 0;
            lastDy = 0;
            const t = e.touches[0];
            startX = t.clientX;
            startY = t.clientY;
            startTs = performance.now();
            pressTimer = setTimeout(() => {
              longPressed = true;
              touchActive = false;
              if (card.isConnected) openEditPlaylistModal(plId);
            }, 480);
          }, { passive: true });

          on(card, 'touchmove', (e) => {
            if (!touchActive || !e.touches || e.touches.length !== 1) return;
            const t = e.touches[0];
            const dx = t.clientX - startX;
            const dy = t.clientY - startY;
            lastDx = dx;
            lastDy = dy;
            if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
              cancelPress();
            }
            if (!wrapEl) return;
            if (!swipeAxis) {
              if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
              if (Math.abs(dx) > Math.abs(dy) * 1.05) {
                swipeAxis = 'h';
              } else {
                swipeAxis = 'v';
                return;
              }
            }
            if (swipeAxis === 'h') {
              if (e.cancelable) e.preventDefault();
              swipedJustNow = true;
              const dragX = Math.max(-120, Math.min(24, dx));
              card.style.transition = 'none';
              card.style.transform = `translate3d(${dragX.toFixed(1)}px, 0, 0)`;
              if (dragX < 0) {
                const prog = Math.min(1, Math.abs(dragX) / 72);
                card.style.opacity = String((1 - prog * 0.45).toFixed(2));
                if (actionsEl) {
                  actionsEl.style.transition = 'none';
                  actionsEl.style.opacity = String(prog.toFixed(2));
                }
              }
            }
          }, { passive: false });

          const finishSwipe = (endX, endY) => {
            cancelPress();
            if (!touchActive) return;
            touchActive = false;
            const dx = Number.isFinite(endX) ? (endX - startX) : lastDx;
            const dy = Number.isFinite(endY) ? (endY - startY) : lastDy;
            const dt = Math.max(1, performance.now() - startTs);
            const wasH = swipeAxis === 'h';
            swipeAxis = '';
            clearDragStyles();

            if (wrapEl && (wasH || (Math.abs(dx) > 26 && Math.abs(dx) > Math.abs(dy) * 1.15))) {
              const fastLeftFlick = dt < 260 && dx < -22;
              if (dx < -34 || fastLeftFlick) {
                swipedJustNow = true;
                grid.querySelectorAll('.pl-swipe-wrap.is-swiped').forEach((w) => {
                  if (w !== wrapEl) w.classList.remove('is-swiped');
                });
                if (!wrapEl.classList.contains('is-swiped')) triggerHaptic?.('light');
                wrapEl.classList.add('is-swiped');
              } else if (dx > 24) {
                swipedJustNow = true;
                if (wrapEl.classList.contains('is-swiped')) triggerHaptic?.('selection');
                wrapEl.classList.remove('is-swiped');
              }
            }
            if (swipedJustNow) setTimeout(() => { swipedJustNow = false; }, 220);
          };

          on(card, 'touchend', (e) => {
            const t = e.changedTouches && e.changedTouches[0];
            finishSwipe(t ? t.clientX : NaN, t ? t.clientY : NaN);
          }, { passive: true });
          on(card, 'touchcancel', () => finishSwipe(NaN, NaN), { passive: true });

          on(card, 'mousedown', (e) => {
            if (e.button !== 0 || e.target.closest('button')) return;
            longPressed = false;
            pressTimer = setTimeout(() => {
              longPressed = true;
              if (card.isConnected) openEditPlaylistModal(plId);
            }, 480);
          });
          on(card, 'mouseup', cancelPress);
          on(card, 'mouseleave', cancelPress);

          on(card, 'contextmenu', (e) => {
            e.preventDefault();
            cancelPress();
            if (card.isConnected) openEditPlaylistModal(plId);
          });

          on(card, 'click', () => {
            if (longPressed || swipedJustNow) {
              longPressed = false;
              return;
            }
            if (wrapEl && wrapEl.classList.contains('is-swiped')) {
              wrapEl.classList.remove('is-swiped');
              return;
            }
            openPlaylistDetail(plId);
          });
        });

        grid.querySelectorAll('.btn-pl-swipe-cancel').forEach((btn) => {
          on(btn, 'click', (e) => {
            e.stopPropagation();
            const wrap = btn.closest('.pl-swipe-wrap');
            if (wrap) wrap.classList.remove('is-swiped');
          });
        });

        grid.querySelectorAll('.btn-pl-swipe-delete').forEach((btn) => {
          on(btn, 'click', async (e) => {
            e.stopPropagation();
            const targetId = btn.dataset.swipeDelete;
            const removeCloud = cloudRemovals.get(targetId);
            if (removeCloud) return removeCloud();
            const idx = state.playlists.findIndex((p) => p.id === targetId);
            if (idx === -1) return;
            const name = state.playlists[idx].name;
            state.playlists.splice(idx, 1);
            await saveAppState();
            updateSidebarBadges();
            renderPlaylists();
            showToast(`已删除歌单「${name}」`);
          });
        });
      }

      function openPlaylistDetail(playlistId, opts = {}) {
        const pl = findPlaylistById(playlistId);
        if (!pl) return;
        const skipAutoLoad = Boolean(opts && opts.skipAutoLoad);
        const enteringFresh = state.activeView !== 'playlist-detail' || state.activePlaylistId !== playlistId;
        if (enteringFresh && isCloudPlaylistObj(pl) && pl._loadState === 'error') {
          pl._loadState = 'idle';
          pl._loadError = '';
        }
        const shouldAutoLoad =
          isCloudPlaylistObj(pl) &&
          !skipAutoLoad &&
          !pl._loaded &&
          pl._loadState !== 'loading' &&
          pl._loadState !== 'error' &&
          typeof OnlineBridge.ensurePlaylistLoaded === 'function';
        if (shouldAutoLoad) {
          pl._loadState = 'loading';
          OnlineBridge.ensurePlaylistLoaded(pl).then(() => {
            if (state.activeView === 'playlist-detail' && state.activePlaylistId === pl.id) {
              openPlaylistDetail(pl.id, { skipAutoLoad: true });
            }
          }).catch(() => {
            pl._loadState = 'error';
            if (state.activeView === 'playlist-detail' && state.activePlaylistId === pl.id) {
              openPlaylistDetail(pl.id, { skipAutoLoad: true });
            }
          });
        }
        if (state.activePlaylistId !== playlistId) {
          if (state.plMultiSelectMode) {
            exitPlaylistMultiSelectMode(false);
          }
        }
        const isSwitchingPlaylist = state.activePlaylistId !== playlistId;
        if (isSwitchingPlaylist) {
          state.plCustomEditing = false;
        }
        state.activePlaylistId = playlistId;
        const validTracks = getSortedPlaylistTracks(pl);
        if (isSwitchingPlaylist) {
          const plListEl = $('playlist-detail-tracks');
          if (plListEl) plListEl.scrollTop = 0;
          const plDV = $('view-playlist-detail');
          if (plDV) plDV.classList.remove('is-scrolled');
        }

        $('detail-playlist-title').textContent = pl.name;
        const compactPlTitle = $('detail-playlist-title-compact');
        if (compactPlTitle) compactPlTitle.textContent = pl.name;
        const isUserCustomPl = !isCloudPlaylistObj(pl);
        const cloudCnt = isUserCustomPl ? validTracks.filter(isCloudSourceTrack).length : 0;
        const countText = cloudCnt > 0
          ? `共 ${validTracks.length} 首歌曲 · 含 ${cloudCnt} 首在线曲目`
          : `共 ${validTracks.length} 首歌曲`;
        const plBadge = hasOnlineSources() && typeof OnlineBridge.buildPlaylistBadgeHtml === 'function'
          ? OnlineBridge.buildPlaylistBadgeHtml(pl)
          : '';
        $('detail-playlist-count').innerHTML = `<span class="inline-flex items-center gap-1.5 align-middle">${plBadge}<span>${escapeHtml(countText)}</span></span>`;
        const container = $('playlist-detail-tracks');

        const plMsBtn = $('btn-playlist-multiselect');
        if (plMsBtn) plMsBtn.classList.toggle('hidden', validTracks.length === 0);
        const plSortBtn = $('btn-pl-sort');
        if (plSortBtn) plSortBtn.classList.toggle('hidden', validTracks.length === 0);
        syncSortButtonsUI();

        const isPlReordering = state.plCustomEditing && (pl.sortMode || 'default') === 'custom' && !state.plMultiSelectMode;
        const plOrderBar = $('playlist-custom-order-bar');
        if (plOrderBar) plOrderBar.classList.toggle('hidden', !isPlReordering || !validTracks.length);
        const plDVEdit = $('view-playlist-detail');
        if (plDVEdit) plDVEdit.classList.toggle('is-editing-bar', Boolean(validTracks.length && (state.plMultiSelectMode || isPlReordering)));

        if (!validTracks.length) {
          if (state.plMultiSelectMode) exitPlaylistMultiSelectMode(false);
          state.plCustomEditing = false;
          if (plOrderBar) plOrderBar.classList.add('hidden');
          if (!isUserCustomPl && pl._loadState === 'loading') {
            container.innerHTML = `<div class="liquid-panel rounded-3xl p-8 text-center text-xs text-white/60 mt-2">正在加载歌单曲目...</div>`;
          } else if (!isUserCustomPl && pl._loadState === 'error') {
            container.innerHTML = `<div class="liquid-panel rounded-3xl p-8 text-center space-y-3 mt-2">
              <div class="text-xs text-rose-200">${escapeHtml(pl._loadError || '歌单加载失败，请检查网络连接')}</div>
              <button type="button" id="btn-pl-cloud-retry" class="px-4 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-semibold text-white transition">重新加载</button>
            </div>`;
            on('btn-pl-cloud-retry', () => {
              pl._loadState = 'idle';
              pl._loadError = '';
              openPlaylistDetail(pl.id);
            });
          } else if (!isUserCustomPl) {
            container.innerHTML = `<div class="liquid-panel rounded-3xl p-8 text-center text-xs text-white/55 mt-2">该歌单内暂无歌曲</div>`;
          } else {
            container.innerHTML = `<div class="liquid-panel rounded-3xl p-8 text-center text-xs text-white/55 mt-2">歌单内暂无歌曲，点击上方「添加歌曲」从曲库选入</div>`;
          }
        } else if (isPlReordering) {
          syncPlaylistMultiSelectBar(validTracks.length);
          container.innerHTML = validTracks
            .map((t, idx) => `
              <div data-track-id="${escapeHtml(t.id)}" class="song-row song-card-glass rounded-2xl p-2.5 flex items-center justify-between gap-3 transition">
                <div class="flex items-center gap-3 min-w-0 flex-1">
                  <span class="w-5 text-center text-[11px] font-semibold text-white/45 tabular-nums shrink-0">${idx + 1}</span>
                  <img src="${escapeHtml(sanitizeCoverUrl(t.cover))}" alt="" class="w-11 h-11 rounded-xl object-cover bg-white/10 shrink-0" />
                  <div class="min-w-0 flex-1">
                    <div class="text-sm font-semibold text-white truncate">${escapeHtml(t.title)}</div>
                    <div class="text-xs text-white/55 truncate mt-0.5">${escapeHtml(t.artist)}</div>
                  </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button data-pl-move-up="${escapeHtml(t.id)}" ${idx === 0 ? 'disabled' : ''} class="btn-pl-move-up w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-25 flex items-center justify-center text-white text-xs" title="上移">↑</button>
                  <button data-pl-move-down="${escapeHtml(t.id)}" ${idx === validTracks.length - 1 ? 'disabled' : ''} class="btn-pl-move-down w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-25 flex items-center justify-center text-white text-xs" title="下移">↓</button>
                </div>
              </div>`)
            .join('');
          container.querySelectorAll('.btn-pl-move-up').forEach((btn) => {
            on(btn, 'click', async (e) => {
              e.stopPropagation();
              const ids = (pl.trackIds || []).filter((id) => state.tracks.some((tr) => tr.id === id));
              const i = ids.indexOf(btn.dataset.plMoveUp);
              if (i > 0) {
                [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
                pl.trackIds = ids;
                await saveAppState();
                openPlaylistDetail(pl.id);
              }
            });
          });
          container.querySelectorAll('.btn-pl-move-down').forEach((btn) => {
            on(btn, 'click', async (e) => {
              e.stopPropagation();
              const ids = (pl.trackIds || []).filter((id) => state.tracks.some((tr) => tr.id === id));
              const i = ids.indexOf(btn.dataset.plMoveDown);
              if (i >= 0 && i < ids.length - 1) {
                [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
                pl.trackIds = ids;
                await saveAppState();
                openPlaylistDetail(pl.id);
              }
            });
          });
        } else {
          syncPlaylistMultiSelectBar(validTracks.length);
          container.innerHTML = validTracks
            .map((t, idx) =>
              buildPlaylistSongRowHtml(
                t,
                idx + 1,
                '',
                state.plMultiSelectMode,
                isUserCustomPl
              )
            )
            .join('');
          attachPlaylistSongRowListeners(container, validTracks, state.plMultiSelectMode, {
            type: 'playlist',
            id: pl.id,
            label: pl.name || '歌单',
            playlistRef: pl
          });
        }
        switchView('playlist-detail');
      }

      function formatPlayedAt(ts) {
        if (!ts) return '';
        const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
        if (diffSec < 60) return '刚刚';
        if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
        const d = new Date(ts);
        return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      }

      const STATS_TAB_ORDER = ['overview', 'weekly', 'monthly'];

      function isCustomArtistArtworkUrl(url) {
        const clean = String(url || '').trim();
        if (!clean) return false;
        const normalized = clean.replace(/^\.\//, '').replace(/^\//, '').toLowerCase();
        const defNorm = String(DEFAULT_APP_COVER || './icon-512.png').replace(/^\.\//, '').replace(/^\//, '').toLowerCase();
        return normalized !== defNorm && normalized !== 'icon-512.png';
      }

      // Original medieval Bohemian astronomical woodcut/engraving SVG icons (gold leaf linework, zero external assets)
      function buildStatsAstronomicalSvg(slot = 'night') {
        const s = (slot === 'morning' || slot === 'afternoon' || slot === 'evening') ? slot : 'night';
        const gid = `stat-astro-gold-${s}`;
        const glowId = `stat-astro-glow-${s}`;
        const defs = `
          <defs>
            <linearGradient id="${gid}" x1="12%" y1="8%" x2="88%" y2="92%">
              <stop offset="0%" stop-color="#fff7d6"/>
              <stop offset="44%" stop-color="#f5cc6c"/>
              <stop offset="82%" stop-color="#c9892a"/>
              <stop offset="100%" stop-color="#fae19c"/>
            </linearGradient>
            <radialGradient id="${glowId}" cx="50%" cy="46%" r="48%">
              <stop offset="0%" stop-color="#fef3c7" stop-opacity="0.34"/>
              <stop offset="60%" stop-color="#f59e0b" stop-opacity="0.09"/>
              <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
            </radialGradient>
          </defs>`;
        const frameRing = `
          <circle cx="32" cy="32" r="28" fill="url(#${glowId})"/>
          <circle cx="32" cy="32" r="27" fill="none" stroke="url(#${gid})" stroke-width="0.95" stroke-opacity="0.52"/>
          <path d="M32 3.5V6.8M32 57.2V60.5M3.5 32H6.8M57.2 32H60.5" stroke="url(#${gid})" stroke-width="1.05" stroke-linecap="round" opacity="0.62"/>
          <circle cx="13.2" cy="13.2" r="0.9" fill="#fae19c" opacity="0.55"/>
          <circle cx="50.8" cy="13.2" r="0.9" fill="#fae19c" opacity="0.55"/>
          <circle cx="13.2" cy="50.8" r="0.9" fill="#fae19c" opacity="0.55"/>
          <circle cx="50.8" cy="50.8" r="0.9" fill="#fae19c" opacity="0.55"/>`;

        if (s === 'morning') {
          return `<svg class="stat-astro-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true" data-astro-icon="morning">${defs}${frameRing}
            <!-- Dawn Astrolabe Arc & Classical Rising Sun -->
            <path d="M12.5 41.5A19.5 19.5 0 0 1 51.5 41.5" stroke="url(#${gid})" stroke-width="0.85" stroke-dasharray="1.8 3" opacity="0.46"/>
            <!-- Alternating straight & sinuous medieval dawn rays -->
            <path d="M32 14.5L30.8 25.5L32 27.5L33.2 25.5Z" fill="url(#${gid})" opacity="0.94"/>
            <path d="M16.2 21.8L23.7 28.4L25.4 28.8L24.9 27.1Z" fill="url(#${gid})" opacity="0.9"/>
            <path d="M47.8 21.8L40.3 28.4L38.6 28.8L39.1 27.1Z" fill="url(#${gid})" opacity="0.9"/>
            <path d="M11.8 35.6L20.5 36.8L21.5 37.8L20.1 38.4Z" fill="url(#${gid})" opacity="0.86"/>
            <path d="M52.2 35.6L43.5 36.8L42.5 37.8L43.9 38.4Z" fill="url(#${gid})" opacity="0.86"/>
            <path d="M25.6 26.8C23.4 23.2 25.2 20.6 22.8 17.6" stroke="url(#${gid})" stroke-width="1.35" stroke-linecap="round"/>
            <path d="M38.4 26.8C40.6 23.2 38.8 20.6 41.2 17.6" stroke="url(#${gid})" stroke-width="1.35" stroke-linecap="round"/>
            <path d="M21.2 32.8C17.8 31.2 17.2 28.8 13.8 28.2" stroke="url(#${gid})" stroke-width="1.25" stroke-linecap="round"/>
            <path d="M42.8 32.8C46.2 31.2 46.8 28.8 50.2 28.2" stroke="url(#${gid})" stroke-width="1.25" stroke-linecap="round"/>
            <!-- Rising engraved half-sun disc -->
            <path d="M21.5 41.5A10.5 10.5 0 0 1 42.5 41.5Z" fill="rgba(250, 212, 114, 0.24)" stroke="url(#${gid})" stroke-width="1.5"/>
            <path d="M25.2 41.5A6.8 6.8 0 0 1 38.8 41.5" stroke="url(#${gid})" stroke-width="0.95" opacity="0.85"/>
            <circle cx="32" cy="39.5" r="1.5" fill="#fff7d6"/>
            <!-- Engraved horizon & scalloped morning cloud scrolls -->
            <path d="M9.5 41.5H54.5" stroke="url(#${gid})" stroke-width="1.4" stroke-linecap="round"/>
            <path d="M13 45.2Q17.5 42.2 22 45.2Q27 42.6 32 45.2Q37 42.6 42 45.2Q46.5 42.2 51 45.2" stroke="url(#${gid})" stroke-width="1.15" stroke-linecap="round" opacity="0.88"/>
            <path d="M19.5 49.5H44.5M25.5 53H38.5" stroke="url(#${gid})" stroke-width="0.95" stroke-linecap="round" opacity="0.58"/>
            <!-- Twin morning heraldic stars -->
            <path d="M17 15.2L17.9 17.6L20.3 18.5L17.9 19.4L17 21.8L16.1 19.4L13.7 18.5L16.1 17.6Z" fill="#fff7d6"/>
            <path d="M47 15.2L47.9 17.6L50.3 18.5L47.9 19.4L47 21.8L46.1 19.4L43.7 18.5L46.1 17.6Z" fill="#fff7d6"/>
          </svg>`;
        }

        if (s === 'afternoon') {
          return `<svg class="stat-astro-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true" data-astro-icon="afternoon">${defs}${frameRing}
            <!-- Medieval Sol in Splendour: 8 carved spear rays + 8 sinuous flame rays -->
            <g fill="url(#${gid})">
              <path d="M32 7.5L30.4 18.8L32 20.4L33.6 18.8Z"/>
              <path d="M32 56.5L30.4 45.2L32 43.6L33.6 45.2Z"/>
              <path d="M7.5 32L18.8 30.4L20.4 32L18.8 33.6Z"/>
              <path d="M56.5 32L45.2 30.4L43.6 32L45.2 33.6Z"/>
              <path d="M14.7 14.7L21.5 23.7L23.7 23.7L23.7 21.5Z"/>
              <path d="M49.3 14.7L40.3 21.5L40.3 23.7L42.5 23.7Z"/>
              <path d="M14.7 49.3L23.7 42.5L23.7 40.3L21.5 40.3Z"/>
              <path d="M49.3 49.3L42.5 40.3L40.3 40.3L40.3 42.5Z"/>
            </g>
            <g stroke="url(#${gid})" stroke-width="1.35" stroke-linecap="round" opacity="0.92">
              <path d="M27.2 20.4C25.2 16.8 27.6 14.2 25.4 10.8"/>
              <path d="M36.8 20.4C38.8 16.8 36.4 14.2 38.6 10.8"/>
              <path d="M43.6 27.2C47.2 25.2 49.8 27.6 53.2 25.4"/>
              <path d="M43.6 36.8C47.2 38.8 49.8 36.4 53.2 38.6"/>
              <path d="M36.8 43.6C38.8 47.2 36.4 49.8 38.6 53.2"/>
              <path d="M27.2 43.6C25.2 47.2 27.6 49.8 25.4 53.2"/>
              <path d="M20.4 36.8C16.8 38.8 14.2 36.4 10.8 38.6"/>
              <path d="M20.4 27.2C16.8 25.2 14.2 27.6 10.8 25.4"/>
            </g>
            <!-- Engraved double sun medallion & central solar rosette -->
            <circle cx="32" cy="32" r="11.2" fill="rgba(248, 206, 102, 0.24)" stroke="url(#${gid})" stroke-width="1.55"/>
            <circle cx="32" cy="32" r="7.8" fill="none" stroke="url(#${gid})" stroke-width="0.95" stroke-dasharray="2.1 1.6" opacity="0.88"/>
            <path d="M32 26.2L33.2 30.4L37.4 32L33.2 33.6L32 37.8L30.8 33.6L26.6 32L30.8 30.4Z" fill="#fff7d6" opacity="0.95"/>
            <circle cx="32" cy="32" r="1.7" fill="#c9892a"/>
          </svg>`;
        }

        if (s === 'evening') {
          return `<svg class="stat-astro-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true" data-astro-icon="evening">${defs}${frameRing}
            <!-- Twilight Astrolabe: Engraved Waxing Crescent + Setting Dusk Sun & Breeze Waves -->
            <circle cx="32" cy="32" r="22.5" stroke="url(#${gid})" stroke-width="0.8" stroke-dasharray="1.6 3.4" opacity="0.38"/>
            <!-- Sculpted medieval crescent in upper-left dusk sky -->
            <path d="M26.8 13.8A11.4 11.4 0 1 0 35.8 31.8A8.9 8.9 0 1 1 26.8 13.8Z" fill="url(#${gid})" stroke="#fff7d6" stroke-width="0.65" stroke-linejoin="round"/>
            <path d="M24.2 16.8A8.6 8.6 0 0 0 30.8 30.4" stroke="#8a4b12" stroke-width="0.85" stroke-linecap="round" opacity="0.58"/>
            <!-- Classical 8-point Vespers (Evening) Star -->
            <path d="M44.5 14.5L45.6 18.6L49.7 19.7L45.6 20.8L44.5 24.9L43.4 20.8L39.3 19.7L43.4 18.6Z" fill="#fff7d6"/>
            <path d="M41.8 17L47.2 22.4M47.2 17L41.8 22.4" stroke="url(#${gid})" stroke-width="0.85" stroke-linecap="round" opacity="0.8"/>
            <circle cx="51" cy="27.5" r="1.2" fill="#fae19c" opacity="0.85"/>
            <circle cx="36.2" cy="14.2" r="1.0" fill="#fff7d6" opacity="0.78"/>
            <!-- Setting twilight half-sun & delicate rays -->
            <path d="M36 30.6V34.2M29.4 33.4L31.6 35.8M42.6 33.4L40.4 35.8M25.6 38.4L28.6 39.6M46.4 38.4L43.4 39.6" stroke="url(#${gid})" stroke-width="1.15" stroke-linecap="round" opacity="0.86"/>
            <path d="M28.6 43A7.4 7.4 0 0 1 43.4 43Z" fill="rgba(251, 178, 92, 0.30)" stroke="url(#${gid})" stroke-width="1.4"/>
            <path d="M31.6 43A4.4 4.4 0 0 1 40.4 43" stroke="#fff7d6" stroke-width="0.85" opacity="0.75"/>
            <!-- Engraved sunset horizon & evening breeze wave lines -->
            <path d="M11 43H53" stroke="url(#${gid})" stroke-width="1.35" stroke-linecap="round"/>
            <path d="M15 47.2Q23.5 44.6 32 47.2T49 47.2" stroke="url(#${gid})" stroke-width="1.15" stroke-linecap="round" opacity="0.84"/>
            <path d="M21 51.4Q28.5 49.4 36 51.4T45.5 51.4" stroke="url(#${gid})" stroke-width="0.95" stroke-linecap="round" opacity="0.56"/>
          </svg>`;
        }

        return `<svg class="stat-astro-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true" data-astro-icon="night">${defs}${frameRing}
          <!-- Midnight Celestial Astrolabe: Engraved Crescent Moon & Star Chart -->
          <circle cx="32" cy="32" r="22.8" stroke="url(#${gid})" stroke-width="0.85" stroke-dasharray="2 3.2" opacity="0.40"/>
          <!-- Sculpted medieval woodcut crescent moon -->
          <path d="M35.2 14.2A17.6 17.6 0 1 0 46.8 44.2A13.6 13.6 0 1 1 35.2 14.2Z" fill="url(#${gid})" stroke="#fff7d6" stroke-width="0.7" stroke-linejoin="round"/>
          <!-- Delicate engraved inner bevel & lunar hatching -->
          <path d="M31.2 17.6A14.2 14.2 0 0 0 41.2 43.2" stroke="#7c4e18" stroke-width="0.95" stroke-linecap="round" opacity="0.55"/>
          <path d="M24.2 25.5A10.8 10.8 0 0 0 27.6 38.6" stroke="#fff7d6" stroke-width="0.8" stroke-linecap="round" stroke-dasharray="1.6 2.2" opacity="0.68"/>
          <!-- Primary 8-point medieval compass star inside lunar embrace -->
          <path d="M41.8 20.6L43.2 25.6L48.2 27L43.2 28.4L41.8 33.4L40.4 28.4L35.4 27L40.4 25.6Z" fill="#fff7d6"/>
          <path d="M38.5 23.7L45.1 30.3M45.1 23.7L38.5 30.3" stroke="url(#${gid})" stroke-width="0.95" stroke-linecap="round" opacity="0.86"/>
          <!-- Secondary 4-point heraldic stars & starlight stipples -->
          <path d="M49.5 15.2L50.3 17.5L52.6 18.3L50.3 19.1L49.5 21.4L48.7 19.1L46.4 18.3L48.7 17.5Z" fill="#fae19c"/>
          <path d="M47.8 35.4L48.5 37.3L50.4 38L48.5 38.7L47.8 40.6L47.1 38.7L45.2 38L47.1 37.3Z" fill="#fae19c" opacity="0.9"/>
          <circle cx="34.5" cy="36.2" r="1.2" fill="#fff7d6" opacity="0.82"/>
          <circle cx="52.4" cy="30.8" r="1.0" fill="#fae19c" opacity="0.72"/>
          <circle cx="24.5" cy="14.5" r="0.95" fill="#fff7d6" opacity="0.65"/>
        </svg>`;
      }

      function isReducedMotionPreferred() {
        return Boolean(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      }

      function animateNumericRoll(el, targetVal, opts = {}) {
        if (!el) return;
        const {
          decimals = 0,
          useGrouping = true,
          format = null,
          duration = 660,
          shouldAnimate = true
        } = opts;
        if (el._rollRaf) {
          cancelAnimationFrame(el._rollRaf);
          el._rollRaf = 0;
        }
        const safeTarget = Number.isFinite(Number(targetVal)) ? Number(targetVal) : 0;
        const renderVal = (v, isFinal) => {
          if (typeof format === 'function') {
            el.textContent = format(v, isFinal);
            return;
          }
          if (decimals > 0) {
            const raw = v.toFixed(decimals);
            el.textContent = isFinal ? raw.replace(/\.0+$/, '') : raw;
          } else {
            const rounded = Math.round(v);
            el.textContent = useGrouping ? rounded.toLocaleString('en-US') : String(rounded);
          }
        };
        if (!shouldAnimate || isReducedMotionPreferred() || safeTarget <= 0 || typeof requestAnimationFrame !== 'function') {
          renderVal(safeTarget, true);
          return;
        }
        const startTs = performance.now();
        renderVal(0, false);
        const step = (now) => {
          const t = Math.min(1, Math.max(0, (now - startTs) / duration));
          const eased = 1 - Math.pow(1 - t, 4);
          renderVal(safeTarget * eased, t >= 1);
          if (t < 1) {
            el._rollRaf = requestAnimationFrame(step);
          } else {
            el._rollRaf = 0;
          }
        };
        el._rollRaf = requestAnimationFrame(step);
      }

      function applyStatsMidnightCompanion(nowDate = new Date()) {
        const view = $('view-stats');
        const subEl = $('stats-subtitle');
        const hr = nowDate.getHours();
        const isMidnight = hr >= 23 || hr < 4;
        if (view) view.classList.toggle('is-midnight-companion', isMidnight);
        if (!subEl) return isMidnight;
        if (!isMidnight) {
          subEl.textContent = '记录每一次律动';
          return false;
        }
        // Tonight listening duration since 20:00 of the current night
        const nightStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate(), 20, 0, 0, 0);
        if (hr < 4) nightStart.setDate(nightStart.getDate() - 1);
        const startMs = nightStart.getTime();
        const endMs = nowDate.getTime();
        const rawHistory = (Array.isArray(state.stats.playHistory) && state.stats.playHistory.length)
          ? state.stats.playHistory
          : (state.stats.recentPlays || []);
        const trackById = new Map((state.tracks || []).map((t) => [t.id, t]));
        let tonightSec = 0;
        for (const ev of rawHistory) {
          if (!ev || ev.at < startMs || ev.at > endMs) continue;
          const trk = trackById.get(ev.trackId);
          const dur = Number(trk?.duration);
          tonightSec += (Number.isFinite(dur) && dur > 20 && dur < 3600) ? dur : 210;
        }
        const dkToday = toLocalDateKey(endMs);
        const recordedTodaySec = Number(state.stats.dailySeconds?.[dkToday] || 0);
        if (hr < 4 && recordedTodaySec > tonightSec) tonightSec = recordedTodaySec;
        const tonightMins = tonightSec > 0 ? Math.max(1, Math.round(tonightSec / 60)) : 0;
        subEl.textContent = tonightMins > 0
          ? `✦ 深夜陪伴 · 今晚已听 ${tonightMins} 分钟`
          : '✦ 深夜陪伴 · 夜深听歌';
        return true;
      }

      function ensureStatsInteractionsBound() {
        const scrollEl = $('stats-scroll-container');
        if (scrollEl && !scrollEl._statsSwipeBound) {
          scrollEl._statsSwipeBound = true;
          let active = false;
          let axis = '';
          let startX = 0;
          let startY = 0;
          let startTs = 0;
          let lastDx = 0;

          on(scrollEl, 'touchstart', (e) => {
            if (!e.touches || e.touches.length !== 1) return;
            if (e.target && e.target.closest && e.target.closest('input, textarea, select')) return;
            active = true;
            axis = '';
            lastDx = 0;
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            startTs = performance.now();
          }, { passive: true });

          on(scrollEl, 'touchmove', (e) => {
            if (!active || !e.touches || e.touches.length !== 1) return;
            const dx = e.touches[0].clientX - startX;
            const dy = e.touches[0].clientY - startY;
            lastDx = dx;
            if (!axis) {
              if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
              if (Math.abs(dx) > Math.abs(dy) * 1.25) {
                axis = 'h';
              } else {
                axis = 'v';
                active = false;
                return;
              }
            }
            if (axis === 'h') {
              if (e.cancelable) e.preventDefault();
            }
          }, { passive: false });

          const finishTabSwipe = () => {
            if (!active && axis !== 'h') return;
            const wasH = axis === 'h';
            const dx = lastDx;
            const dt = Math.max(1, performance.now() - startTs);
            active = false;
            axis = '';
            if (!wasH) return;
            const curTab = state.statsTab || 'overview';
            const curIdx = Math.max(0, STATS_TAB_ORDER.indexOf(curTab));
            const fastFlick = dt < 260 && Math.abs(dx) > 28;
            if ((dx < -48 || (fastFlick && dx < 0)) && curIdx < STATS_TAB_ORDER.length - 1) {
              setStatsTab(STATS_TAB_ORDER[curIdx + 1], { fromUser: true });
            } else if ((dx > 48 || (fastFlick && dx > 0)) && curIdx > 0) {
              setStatsTab(STATS_TAB_ORDER[curIdx - 1], { fromUser: true });
            }
          };
          on(scrollEl, 'touchend', finishTabSwipe, { passive: true });
          on(scrollEl, 'touchcancel', finishTabSwipe, { passive: true });
        }

        // Top 3 Bento Cards Jelly Press & Spring Rebound
        const ovPanel = $('stats-panel-overview');
        if (ovPanel && !ovPanel._jellyBound) {
          ovPanel._jellyBound = true;
          ovPanel.querySelectorAll('.stat-jelly-card').forEach((card) => {
            const releaseJelly = () => {
              if (!card.classList.contains('is-jelly-pressing')) return;
              card.classList.remove('is-jelly-pressing');
              card.style.removeProperty('--jx');
              card.style.removeProperty('--jy');
              if (isReducedMotionPreferred()) return;
              card.classList.remove('is-jelly-pop');
              void card.offsetWidth;
              card.classList.add('is-jelly-pop');
            };
            on(card, 'pointerdown', (e) => {
              if (e.button && e.button !== 0) return;
              const rect = card.getBoundingClientRect();
              const nx = rect.width ? ((e.clientX - rect.left) / rect.width - 0.5) * 2 : 0;
              const ny = rect.height ? ((e.clientY - rect.top) / rect.height - 0.5) * 2 : 0;
              card.style.setProperty('--jx', `${(nx * 2.5).toFixed(1)}px`);
              card.style.setProperty('--jy', `${(ny * 2.5).toFixed(1)}px`);
              card.classList.remove('is-jelly-pop');
              card.classList.add('is-jelly-pressing');
              if (typeof triggerHaptic === 'function') triggerHaptic('light');
            });
            on(card, 'pointerup', releaseJelly);
            on(card, 'pointercancel', releaseJelly);
            on(card, 'pointerleave', releaseJelly);
            on(card, 'animationend', (e) => {
              if (e.animationName === 'statJellyPop') card.classList.remove('is-jelly-pop');
            });
          });
        }
      }

      function replayStatsPanelSlide(panelEl, dir) {
        if (!panelEl || !dir || isReducedMotionPreferred()) return;
        panelEl.classList.remove('stats-slide-in-right', 'stats-slide-in-left');
        void panelEl.offsetWidth;
        panelEl.classList.add(dir > 0 ? 'stats-slide-in-right' : 'stats-slide-in-left');
      }

      function setStatsTab(tab, opts = {}) {
        const prevTab = state.statsTab || 'overview';
        const nextTab = STATS_TAB_ORDER.includes(tab) ? tab : 'overview';
        const prevIdx = Math.max(0, STATS_TAB_ORDER.indexOf(prevTab));
        const nextIdx = Math.max(0, STATS_TAB_ORDER.indexOf(nextTab));
        const dir = nextIdx - prevIdx;
        state.statsTab = nextTab;
        if (opts.fromUser && dir !== 0 && typeof triggerHaptic === 'function') {
          triggerHaptic('selection');
        }
        document.querySelectorAll('.stats-tab-btn').forEach((btn) => {
          const active = btn.dataset.statsTab === state.statsTab;
          btn.classList.toggle('is-active-tab', active);
          btn.classList.toggle('bg-white', active);
          btn.classList.toggle('text-zinc-950', active);
          btn.classList.toggle('text-white/75', !active);
          btn.classList.toggle('hover:text-white', !active);
        });
        if (typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.syncRail === 'function') {
          InteractiveRefractiveGlassLens.syncRail($('stats-filter-tabs'), state.statsTab);
        }
        const isOverview = state.statsTab === 'overview';
        const ov = $('stats-panel-overview');
        const rep = $('stats-panel-report');
        if (ov) ov.classList.toggle('hidden', !isOverview);
        if (rep) rep.classList.toggle('hidden', isOverview);
        if (isOverview) {
          replayStatsPanelSlide(ov, dir);
          renderStats({ animate: true });
        } else {
          replayStatsPanelSlide(rep, dir);
          renderPeriodReport(state.statsTab, { animate: true });
        }
      }

      // Deterministic Catmull-Rom to Cubic Bezier SVG path builder (zero randomness)
      function buildSmoothSplinePath(pts) {
        if (!Array.isArray(pts) || pts.length === 0) return '';
        if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
        let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[Math.max(0, i - 1)];
          const p1 = pts[i];
          const p2 = pts[i + 1];
          const p3 = pts[Math.min(pts.length - 1, i + 2)];
          const cp1x = p1.x + (p2.x - p0.x) / 6;
          const cp1y = p1.y + (p2.y - p0.y) / 6;
          const cp2x = p2.x - (p3.x - p1.x) / 6;
          const cp2y = p2.y - (p3.y - p1.y) / 6;
          d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
        }
        return d;
      }

      function classifyStarBucketState(bucket) {
        if (!bucket || bucket.missing === true) return 'missing';
        const mins = Number(bucket.minutes || 0);
        const plays = Number(bucket.plays || 0);
        return (mins > 0 || plays > 0) ? 'active' : 'zero';
      }

      // Weekly 7-Day Star Trail (七日星轨): strictly 7 chronological real days mapped to luminance & radius
      function buildWeeklyStarTrailSvg(dayBuckets, shouldAnimate = true) {
        const list = Array.isArray(dayBuckets) ? dayBuckets.slice(0, 7) : [];
        const maxMins = Math.max(0, ...list.map((b) => (classifyStarBucketState(b) === 'active' ? Number(b.minutes || 0) : 0)));
        const count = Math.max(1, list.length);
        const xStart = 24;
        const xEnd = 316;
        const pts = list.map((b, i) => {
          const t = count > 1 ? i / (count - 1) : 0.5;
          const st = classifyStarBucketState(b);
          const ratio = (st === 'active' && maxMins > 0) ? Math.min(1, Math.max(0.08, Number(b.minutes || 0) / maxMins)) : 0;
          const baseArcY = 58 - Math.sin(t * Math.PI) * 14;
          const y = st === 'active'
            ? Math.max(16, Math.min(64, baseArcY - Math.sqrt(ratio) * 23))
            : Math.min(66, baseArcY + 4);
          return {
            idx: i,
            x: xStart + t * (xEnd - xStart),
            y,
            state: st,
            ratio,
            isPeak: st === 'active' && maxMins > 0 && Number(b.minutes || 0) === maxMins,
            bucket: b
          };
        });
        const splineD = buildSmoothSplinePath(pts);
        const animCls = shouldAnimate && !isReducedMotionPreferred() ? ' is-constellation-anim' : '';
        const nodesMarkup = pts.map((p) => {
          const delay = 140 + p.idx * 68;
          const ariaTxt = p.state === 'missing'
            ? `${p.bucket.detailTitle || p.bucket.label} 数据缺失`
            : p.state === 'zero'
              ? `${p.bucket.detailTitle || p.bucket.label} 无听歌记录`
              : `${p.bucket.detailTitle || p.bucket.label} ${p.bucket.minutes} 分钟 ${p.bucket.plays} 次`;
          let starVisual = '';
          if (p.state === 'missing') {
            starVisual = `<circle class="stat-star-core" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.8" fill="none" stroke="rgba(199, 225, 240, 0.36)" stroke-width="1" stroke-dasharray="1.8 1.8"/>`;
          } else if (p.state === 'zero') {
            starVisual = `<circle class="stat-star-core" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="rgba(14, 24, 38, 0.56)" stroke="rgba(199, 225, 240, 0.46)" stroke-width="1.05"/>`;
          } else {
            const w = Math.sqrt(p.ratio);
            const rCore = (2.8 + w * 2.6).toFixed(2);
            const rHalo = (Number(rCore) * 2.75).toFixed(1);
            const haloOp = (0.20 + w * 0.24).toFixed(2);
            const flare = p.isPeak
              ? `<path class="stat-star-flare" d="M${p.x.toFixed(1)} ${(p.y - 12.5).toFixed(1)} L${(p.x + 1.3).toFixed(1)} ${(p.y - 1.3).toFixed(1)} L${(p.x + 12.5).toFixed(1)} ${p.y.toFixed(1)} L${(p.x + 1.3).toFixed(1)} ${(p.y + 1.3).toFixed(1)} L${p.x.toFixed(1)} ${(p.y + 12.5).toFixed(1)} L${(p.x - 1.3).toFixed(1)} ${(p.y + 1.3).toFixed(1)} L${(p.x - 12.5).toFixed(1)} ${p.y.toFixed(1)} L${(p.x - 1.3).toFixed(1)} ${(p.y - 1.3).toFixed(1)} Z" fill="url(#statStarFlareGrad)"/>`
              : '';
            starVisual = `
              <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${rHalo}" fill="url(#statStarHaloGrad)" opacity="${haloOp}"/>
              ${flare}
              <circle class="stat-star-core" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${rCore}" fill="url(#statStarCoreGrad)"/>`;
          }
          return `
            <g class="stat-star-node" role="button" tabindex="0" data-star-idx="${p.idx}" data-star-state="${p.state}" data-star-key="${escapeHtml(p.bucket.key || '')}" aria-pressed="false" aria-label="${escapeHtml(ariaTxt)}" style="--star-delay:${delay}ms;">
              <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="15" fill="transparent"/>
              <circle class="stat-star-sel-ring" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="9.5" fill="none" stroke="rgba(226, 245, 255, 0.78)" stroke-width="1"/>
              ${starVisual}
              <text class="stat-star-lbl" x="${p.x.toFixed(1)}" y="87">${escapeHtml(p.bucket.label || '')}</text>
            </g>`;
        }).join('');

        return `
          <svg id="stat-constellation-svg" class="stat-constellation-svg stat-star-trail-svg${animCls}" viewBox="0 0 340 96" fill="none" aria-label="七日星轨">
            <defs>
              <linearGradient id="statStarTrailGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#8dbbd1" stop-opacity="0.34"/>
                <stop offset="32%" stop-color="#c7e1f0" stop-opacity="0.82"/>
                <stop offset="68%" stop-color="#e8f6ff" stop-opacity="0.92"/>
                <stop offset="100%" stop-color="#a4cee8" stop-opacity="0.58"/>
              </linearGradient>
              <radialGradient id="statStarHaloGrad" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#e4f5ff" stop-opacity="0.95"/>
                <stop offset="48%" stop-color="#a4cee8" stop-opacity="0.36"/>
                <stop offset="100%" stop-color="#8dbbd1" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="statStarCoreGrad" cx="38%" cy="35%" r="65%">
                <stop offset="0%" stop-color="#ffffff"/>
                <stop offset="62%" stop-color="#d2ecfb"/>
                <stop offset="100%" stop-color="#8dbbd1"/>
              </radialGradient>
              <radialGradient id="statStarFlareGrad" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
                <stop offset="55%" stop-color="#c7e1f0" stop-opacity="0.55"/>
                <stop offset="100%" stop-color="#a4cee8" stop-opacity="0"/>
              </radialGradient>
            </defs>
            <!-- Faint celestial reference arc (no heavy chart grid) -->
            <path d="M 12 68 Q 170 40 328 68" stroke="rgba(199, 225, 240, 0.14)" stroke-width="0.75" stroke-dasharray="2.2 4.4"/>
            <!-- Soft starlight trail glow + crisp connecting spline -->
            ${splineD ? `<path class="stat-star-trail-path" d="${splineD}" stroke="#a4cee8" stroke-opacity="0.22" stroke-width="3.2" stroke-linecap="round" style="--arc-delay:60ms;"/>` : ''}
            ${splineD ? `<path class="stat-star-trail-path" d="${splineD}" stroke="url(#statStarTrailGrad)" stroke-width="1.15" stroke-linecap="round" style="--arc-delay:60ms;"/>` : ''}
            ${nodesMarkup}
          </svg>`;
      }

      // Monthly 30-Day Star Map (月度星图): deterministic reproducible 5-arc chronological constellation (1 node per valid date)
      function buildMonthlyStarMapSvg(dayBuckets, shouldAnimate = true) {
        const list = Array.isArray(dayBuckets) ? dayBuckets : [];
        const maxMins = Math.max(0, ...list.map((b) => (classifyStarBucketState(b) === 'active' ? Number(b.minutes || 0) : 0)));
        const colsPerArc = 6;
        const pts = list.map((b, i) => {
          const row = Math.floor(i / colsPerArc);
          const col = i % colsPerArc;
          const st = classifyStarBucketState(b);
          const ratio = (st === 'active' && maxMins > 0) ? Math.min(1, Math.max(0.08, Number(b.minutes || 0) / maxMins)) : 0;
          const rowStagger = (row % 2 === 1) ? 7 : 0;
          const x = 50 + col * 51 + rowStagger;
          const arcBow = Math.sin((col / (colsPerArc - 1)) * Math.PI) * 5.2;
          const durLift = st === 'active' ? Math.sqrt(ratio) * 3.8 : -1.0;
          const y = 18 + row * 23 - arcBow - durLift;
          return {
            idx: i,
            row,
            col,
            x,
            y,
            state: st,
            ratio,
            isPeak: st === 'active' && maxMins > 0 && Number(b.minutes || 0) === maxMins,
            bucket: b
          };
        });

        const totalRows = Math.ceil(pts.length / colsPerArc);
        const arcPaths = [];
        const anchorLabels = [];
        for (let r = 0; r < totalRows; r++) {
          const rowPts = pts.filter((p) => p.row === r);
          if (!rowPts.length) continue;
          const d = buildSmoothSplinePath(rowPts);
          if (d) {
            arcPaths.push(`<path class="stat-star-map-arc" d="${d}" stroke="url(#statMapArcGrad)" stroke-width="0.95" stroke-linecap="round" style="--arc-delay:${50 + r * 70}ms;"/>`);
          }
          const first = rowPts[0];
          const shortMd = first.bucket.shortMd || first.bucket.label || '';
          anchorLabels.push(`<text class="stat-star-anchor-lbl" x="8" y="${(first.y + 3).toFixed(1)}">${escapeHtml(shortMd)}</text>`);
          // Faint constellation bridge to next week arc
          if (r < totalRows - 1) {
            const nextFirst = pts.find((p) => p.row === r + 1);
            const last = rowPts[rowPts.length - 1];
            if (last && nextFirst) {
              arcPaths.push(`<line x1="${last.x.toFixed(1)}" y1="${last.y.toFixed(1)}" x2="${nextFirst.x.toFixed(1)}" y2="${nextFirst.y.toFixed(1)}" stroke="rgba(199, 225, 240, 0.10)" stroke-width="0.7" stroke-dasharray="2 4"/>`);
            }
          }
        }
        const lastPt = pts[pts.length - 1];
        if (lastPt && lastPt.bucket.shortMd) {
          anchorLabels.push(`<text class="stat-star-anchor-lbl" x="${Math.min(334, lastPt.x + 12).toFixed(1)}" y="${(lastPt.y + 12).toFixed(1)}" text-anchor="end">${escapeHtml(lastPt.bucket.shortMd)}</text>`);
        }

        const animCls = shouldAnimate && !isReducedMotionPreferred() ? ' is-constellation-anim' : '';
        const nodesMarkup = pts.map((p) => {
          const delay = 90 + p.idx * 18;
          const ariaTxt = p.state === 'missing'
            ? `${p.bucket.detailTitle || p.bucket.label} 数据缺失`
            : p.state === 'zero'
              ? `${p.bucket.detailTitle || p.bucket.label} 无听歌记录`
              : `${p.bucket.detailTitle || p.bucket.label} ${p.bucket.minutes} 分钟 ${p.bucket.plays} 次`;
          let starVisual = '';
          if (p.state === 'missing') {
            starVisual = `<circle class="stat-star-core" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.2" fill="none" stroke="rgba(199, 225, 240, 0.34)" stroke-width="0.9" stroke-dasharray="1.5 1.5"/>`;
          } else if (p.state === 'zero') {
            starVisual = `<circle class="stat-star-core" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.6" fill="rgba(14, 24, 38, 0.56)" stroke="rgba(199, 225, 240, 0.44)" stroke-width="0.95"/>`;
          } else {
            const w = Math.sqrt(p.ratio);
            const rCore = (2.1 + w * 2.3).toFixed(2);
            const rHalo = (Number(rCore) * 2.6).toFixed(1);
            const haloOp = (0.18 + w * 0.24).toFixed(2);
            const flare = p.isPeak
              ? `<path class="stat-star-flare" d="M${p.x.toFixed(1)} ${(p.y - 10).toFixed(1)} L${(p.x + 1.1).toFixed(1)} ${(p.y - 1.1).toFixed(1)} L${(p.x + 10).toFixed(1)} ${p.y.toFixed(1)} L${(p.x + 1.1).toFixed(1)} ${(p.y + 1.1).toFixed(1)} L${p.x.toFixed(1)} ${(p.y + 10).toFixed(1)} L${(p.x - 1.1).toFixed(1)} ${(p.y + 1.1).toFixed(1)} L${(p.x - 10).toFixed(1)} ${p.y.toFixed(1)} L${(p.x - 1.1).toFixed(1)} ${(p.y - 1.1).toFixed(1)} Z" fill="url(#statMapFlareGrad)"/>`
              : '';
            starVisual = `
              <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${rHalo}" fill="url(#statMapHaloGrad)" opacity="${haloOp}"/>
              ${flare}
              <circle class="stat-star-core" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${rCore}" fill="url(#statMapCoreGrad)"/>`;
          }
          return `
            <g class="stat-star-node" role="button" tabindex="0" data-star-idx="${p.idx}" data-star-state="${p.state}" data-star-key="${escapeHtml(p.bucket.key || '')}" aria-pressed="false" aria-label="${escapeHtml(ariaTxt)}" style="--star-delay:${delay}ms;">
              <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="11" fill="transparent"/>
              <circle class="stat-star-sel-ring" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="7.5" fill="none" stroke="rgba(226, 245, 255, 0.80)" stroke-width="0.95"/>
              ${starVisual}
            </g>`;
        }).join('');

        return `
          <svg id="stat-constellation-svg" class="stat-constellation-svg stat-star-map-svg${animCls}" viewBox="0 0 340 128" fill="none" aria-label="月度星图">
            <defs>
              <linearGradient id="statMapArcGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#8dbbd1" stop-opacity="0.26"/>
                <stop offset="48%" stop-color="#c7e1f0" stop-opacity="0.62"/>
                <stop offset="100%" stop-color="#a4cee8" stop-opacity="0.34"/>
              </linearGradient>
              <radialGradient id="statMapHaloGrad" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#e4f5ff" stop-opacity="0.95"/>
                <stop offset="50%" stop-color="#a4cee8" stop-opacity="0.34"/>
                <stop offset="100%" stop-color="#8dbbd1" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="statMapCoreGrad" cx="38%" cy="35%" r="65%">
                <stop offset="0%" stop-color="#ffffff"/>
                <stop offset="62%" stop-color="#d2ecfb"/>
                <stop offset="100%" stop-color="#8dbbd1"/>
              </radialGradient>
              <radialGradient id="statMapFlareGrad" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
                <stop offset="55%" stop-color="#c7e1f0" stop-opacity="0.52"/>
                <stop offset="100%" stop-color="#a4cee8" stop-opacity="0"/>
              </radialGradient>
            </defs>
            ${arcPaths.join('')}
            ${anchorLabels.join('')}
            ${nodesMarkup}
          </svg>`;
      }

      function renderPeriodReport(period = 'weekly', opts = {}) {
        ensureStatsInteractionsBound();
        applyStatsMidnightCompanion();
        const container = $('stats-panel-report');
        if (!container) return;
        const shouldAnimate = opts.animate !== false;
        const isWeekly = period === 'weekly';
        const days = isWeekly ? 7 : 30;
        const now = new Date();
        const endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
        const startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1), 0, 0, 0, 0);
        const startMs = startDate.getTime();
        const fmtMd = (d) => `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`;
        const rangeLabel = `${fmtMd(startDate)} - ${fmtMd(now)}`;

        const rawHistory = (Array.isArray(state.stats.playHistory) && state.stats.playHistory.length)
          ? state.stats.playHistory
          : (state.stats.recentPlays || []);
        const periodEvents = rawHistory.filter((ev) => ev && ev.at >= startMs && ev.at <= endDate.getTime());

        // Group events by local date key in a single O(N) pass for bar details
        const eventsByDay = new Map();
        for (const ev of periodEvents) {
          const dk = toLocalDateKey(ev.at);
          let arr = eventsByDay.get(dk);
          if (!arr) {
            arr = [];
            eventsByDay.set(dk, arr);
          }
          arr.push(ev);
        }

        const trackById = new Map((state.tracks || []).map((t) => [t.id, t]));
        const pickBucketTopTrack = (events) => {
          const counts = new Map();
          for (const ev of events) {
            if (!ev || !ev.trackId || !trackById.has(ev.trackId)) continue;
            counts.set(ev.trackId, (counts.get(ev.trackId) || 0) + 1);
          }
          let bestId = '';
          let bestCnt = 0;
          for (const [id, cnt] of counts.entries()) {
            if (cnt > bestCnt) {
              bestId = id;
              bestCnt = cnt;
            }
          }
          if (!bestId) return null;
          const disp = getTrackDisplay(trackById.get(bestId));
          return { id: disp.id, title: disp.title, artist: disp.artist, cover: disp.cover, count: bestCnt };
        };

        // Daily counts & seconds buckets
        const dailySecondsMap = state.stats.dailySeconds || {};
        const dayBuckets = [];
        let periodSec = 0;
        let activeDays = 0;
        const weekNames = ['日', '一', '二', '三', '四', '五', '六'];

        for (let i = 0; i < days; i++) {
          const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
          const dk = toLocalDateKey(d.getTime());
          const dayEvs = eventsByDay.get(dk) || [];
          const dayPlays = dayEvs.length;
          const daySec = dailySecondsMap[dk] || 0;
          periodSec += daySec;
          if (dayPlays > 0 || daySec > 0) activeDays++;
          const dayMins = daySec > 0
            ? Math.max(1, Math.round(daySec / 60))
            : (dayPlays > 0 ? Math.max(1, Math.round(dayPlays * 3.5)) : 0);
          dayBuckets.push({
            key: dk,
            label: isWeekly ? `周${weekNames[d.getDay()]}` : `${d.getDate()}`,
            shortMd: fmtMd(d),
            detailTitle: `${d.getMonth() + 1}月${d.getDate()}日 周${weekNames[d.getDay()]}`,
            plays: dayPlays,
            sec: daySec,
            minutes: dayMins,
            missing: false,
            events: dayEvs,
            topTrack: pickBucketTopTrack(dayEvs)
          });
        }

        // Estimate minutes if dailySeconds wasn't recorded yet (approx 3.5 min/play fallback)
        const periodMinutes = periodSec > 0
          ? Math.max(1, Math.round(periodSec / 60))
          : (periodEvents.length > 0 ? Math.round(periodEvents.length * 3.5) : 0);

        // Top tracks & Top artist & Time-of-day persona
        const trackCounts = new Map();
        const artistCounts = new Map();
        const slotCounts = { morning: 0, afternoon: 0, evening: 0, night: 0 };

        for (const ev of periodEvents) {
          const raw = trackById.get(ev.trackId);
          if (raw) {
            trackCounts.set(raw.id, (trackCounts.get(raw.id) || 0) + 1);
            const disp = getTrackDisplay(raw);
            if (disp.artist && disp.artist !== '未知歌手') {
              artistCounts.set(disp.artist, (artistCounts.get(disp.artist) || 0) + 1);
            }
          }
          const hr = new Date(ev.at).getHours();
          if (hr >= 6 && hr < 12) slotCounts.morning++;
          else if (hr >= 12 && hr < 18) slotCounts.afternoon++;
          else if (hr >= 18 && hr < 22) slotCounts.evening++;
          else slotCounts.night++;
        }

        const topTracks = [...trackCounts.entries()]
          .map(([id, count]) => ({ track: trackById.get(id), count }))
          .filter((item) => item.track)
          .sort((a, b) => b.count - a.count)
          .slice(0, 5);

        const topArtistEntry = [...artistCounts.entries()].sort((a, b) => b[1] - a[1])[0] || null;
        let topArtistTrack = null;
        let topArtistHeroCover = '';
        if (topArtistEntry) {
          const targetArtist = topArtistEntry[0];
          // Prefer the most-played track by this artist within the active report period that carries real artwork
          const artistPeriodEntries = [...trackCounts.entries()]
            .map(([id, count]) => ({ raw: trackById.get(id), count }))
            .filter((item) => item.raw)
            .sort((a, b) => b.count - a.count);
          for (const item of artistPeriodEntries) {
            const d = getTrackDisplay(item.raw);
            if (d.artist !== targetArtist) continue;
            if (!topArtistTrack) topArtistTrack = d;
            const safeUrl = sanitizeCoverUrl(d.cover, '');
            if (isCustomArtistArtworkUrl(safeUrl)) {
              topArtistTrack = d;
              topArtistHeroCover = safeUrl;
              break;
            }
          }
          if (!topArtistHeroCover) {
            for (const raw of (state.tracks || [])) {
              const d = getTrackDisplay(raw);
              if (d.artist !== targetArtist) continue;
              if (!topArtistTrack) topArtistTrack = d;
              const safeUrl = sanitizeCoverUrl(d.cover, '');
              if (isCustomArtistArtworkUrl(safeUrl)) {
                topArtistTrack = d;
                topArtistHeroCover = safeUrl;
                break;
              }
            }
          }
        }

        const peakSlot = periodEvents.length
          ? (Object.entries(slotCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'night')
          : 'night';
        const hasPeriodTheme = periodEvents.length > 0;
        const periodThemeAttr = hasPeriodTheme ? ` data-slot="${peakSlot}"` : ' data-slot="night"';
        const personaMap = {
          morning: { badge: '06:00–12:00', title: '清晨序曲派', desc: '偏爱在 06:00–12:00 用旋律唤醒一天' },
          afternoon: { badge: '12:00–18:00', title: '午后漫游者', desc: '12:00–18:00 是你最常沉浸音乐的时段' },
          evening: { badge: '18:00–22:00', title: '日落微风党', desc: '偏爱在 18:00–22:00 的暮色里循环最爱' },
          night: { badge: '22:00–06:00', title: '深夜循环家', desc: '22:00 之后的夜色里，耳机是你最安静的陪伴' }
        };
        const persona = personaMap[peakSlot];
        const personaIconSvg = buildStatsAstronomicalSvg(peakSlot);
        const favAvatarUrl = sanitizeCoverUrl(topArtistHeroCover || topArtistTrack?.cover || '', DEFAULT_APP_COVER);
        const hasFavHero = Boolean(topArtistEntry && topArtistHeroCover);

        // Bar chart buckets (7 daily bars for weekly, 10 3-day bars for monthly)
        const chartBars = isWeekly
          ? dayBuckets.map((b) => ({
              label: b.label,
              detailTitle: b.detailTitle,
              val: b.plays,
              minutes: b.minutes,
              topTrack: b.topTrack
            }))
          : Array.from({ length: 10 }, (_, idx) => {
              const slice = dayBuckets.slice(idx * 3, idx * 3 + 3);
              const sumPlays = slice.reduce((acc, b) => acc + b.plays, 0);
              const sumSec = slice.reduce((acc, b) => acc + b.sec, 0);
              const sumMins = sumSec > 0
                ? Math.max(1, Math.round(sumSec / 60))
                : (sumPlays > 0 ? Math.max(1, Math.round(sumPlays * 3.5)) : 0);
              const mergedEvs = slice.flatMap((b) => b.events || []);
              const firstTitle = slice[0]?.detailTitle?.split(' ')[0] || '';
              const lastTitle = slice[slice.length - 1]?.detailTitle?.split(' ')[0] || '';
              return {
                label: slice[0]?.label || '',
                detailTitle: firstTitle && lastTitle && firstTitle !== lastTitle ? `${firstTitle} – ${lastTitle}` : firstTitle,
                val: sumPlays,
                minutes: sumMins,
                topTrack: pickBucketTopTrack(mergedEvs)
              };
            });
        const maxBar = Math.max(1, ...chartBars.map((b) => b.val));
        const cardAnimCls = shouldAnimate ? 'stat-stagger-card' : '';
        const constellationSvg = isWeekly
          ? buildWeeklyStarTrailSvg(dayBuckets, shouldAnimate)
          : buildMonthlyStarMapSvg(dayBuckets, shouldAnimate);

        container.innerHTML = `
          <div data-period="${isWeekly ? 'weekly' : 'monthly'}" class="${cardAnimCls} stat-period-summary-card liquid-panel rounded-3xl p-4" style="--stat-delay:0ms;">
            <div class="stat-period-layout">
              <div class="stat-period-left">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <span class="stat-period-badge">${isWeekly ? '听歌周报' : '听歌月报'}</span>
                    <h2 class="text-base font-bold text-white mt-1.5">${isWeekly ? '近 7 天音乐足迹' : '近 30 天音乐足迹'}</h2>
                  </div>
                  <span class="text-[11px] text-sky-100/60 tabular-nums shrink-0 pt-0.5">${rangeLabel}</span>
                </div>

                <div class="stat-period-kpis">
                  <div class="stat-period-kpi">
                    <div class="text-[10px] text-sky-100/60">听歌次数</div>
                    <div class="text-lg font-bold text-white tabular-nums mt-0.5 whitespace-nowrap"><span id="report-kpi-plays">${periodEvents.length.toLocaleString('en-US')}</span> <span class="text-[10px] font-normal text-sky-100/60">次</span></div>
                  </div>
                  <div class="stat-period-kpi">
                    <div class="text-[10px] text-sky-100/60">聆听时长</div>
                    <div class="stat-period-mins-val text-lg font-bold tabular-nums mt-0.5 whitespace-nowrap"><span id="report-kpi-mins">${periodMinutes.toLocaleString('en-US')}</span> <span class="text-[10px] font-normal text-sky-100/60">分钟</span></div>
                  </div>
                  <div class="stat-period-kpi">
                    <div class="text-[10px] text-sky-100/60">陪伴天数</div>
                    <div class="stat-period-days-val text-lg font-bold tabular-nums mt-0.5 whitespace-nowrap"><span id="report-kpi-days">${activeDays}</span> <span class="text-[10px] font-normal text-sky-100/60">/ ${days}天</span></div>
                  </div>
                </div>
              </div>

              <div class="stat-constellation-stage">
                <div class="stat-constellation-caption">
                  <span class="text-[10px] font-medium text-sky-100/70 tracking-wide">${isWeekly ? '七日星轨' : '月度星图'}</span>
                  <span class="text-[10px] text-sky-100/45">轻点星点查看当日</span>
                </div>
                ${constellationSvg}
              </div>
            </div>

            <div id="stat-constellation-detail" class="stat-constellation-detail" aria-hidden="true">
              <div class="stat-constellation-detail-inner">
                <div id="stat-constellation-detail-body" class="stat-constellation-detail-card space-y-2"></div>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 items-stretch">
            <div data-slot="${peakSlot}" class="${cardAnimCls} stat-persona-card liquid-panel rounded-3xl p-4 flex items-center gap-3.5" style="--stat-delay:70ms;">
              <div class="stat-persona-icon-box w-12 h-12 rounded-2xl shrink-0">
                <span class="stat-persona-icon-float" aria-hidden="true">${personaIconSvg}</span>
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[10px] text-white/65">${isWeekly ? '本周' : '本月'}听歌画像</span>
                  <span class="px-1.5 py-0.5 rounded-full bg-white/10 text-[9.5px] font-medium text-white/80 tabular-nums shrink-0">${persona.badge}</span>
                </div>
                <div class="text-sm font-bold text-white mt-0.5">${periodEvents.length ? persona.title : '等待开启聆听'}</div>
                <div class="text-[11px] text-white/70 truncate mt-0.5">${periodEvents.length ? persona.desc : '播放几首歌后将自动生成你的时段画像'}</div>
              </div>
            </div>

            <div class="${cardAnimCls} stat-fav-artist-card${hasFavHero ? ' has-hero-cover' : ''} liquid-panel rounded-3xl p-4 flex items-center" style="--stat-delay:120ms;">
              ${
                hasFavHero
                  ? `<div class="stat-fav-hero-layer" aria-hidden="true">
                      <img src="${escapeHtml(topArtistHeroCover)}" alt="" loading="lazy" decoding="async" class="stat-fav-hero-img" onerror="var card=this.closest('.stat-fav-artist-card');if(card){card.classList.remove('has-hero-cover');var s=card.querySelector('.stat-fav-hero-scrim');if(s)s.remove();}var l=this.parentElement;if(l)l.remove();" />
                    </div>
                    <div class="stat-fav-hero-scrim" aria-hidden="true"></div>`
                  : ''
              }
              <div class="stat-fav-artist-content">
                <img src="${escapeHtml(favAvatarUrl)}" alt="" class="stat-fav-artist-avatar w-12 h-12 rounded-full object-cover bg-white/10 shrink-0" onerror="this.onerror=null;this.src='./icon-512.png'" />
                <div class="stat-fav-artist-meta min-w-0 flex-1">
                  <div class="text-[10px] text-white/65">${isWeekly ? '本周' : '本月'}最爱歌手</div>
                  <div class="text-sm font-bold text-white truncate mt-0.5">${topArtistEntry ? escapeHtml(topArtistEntry[0]) : '暂无数据'}</div>
                  <div class="text-[11px] text-sky-200 tabular-nums mt-0.5">${topArtistEntry ? `共聆听 ${topArtistEntry[1]} 次` : '继续探索你的本地曲库'}</div>
                </div>
              </div>
            </div>
          </div>

          <div class="${cardAnimCls} liquid-panel rounded-3xl p-4" style="--stat-delay:165ms;">
            <div class="flex items-center justify-between mb-2">
              <h3 class="text-sm font-semibold text-white">${isWeekly ? '每日听歌分布' : '近 30 天听歌趋势'}</h3>
              <span class="text-[11px] text-white/45">点击柱子查看当日详情</span>
            </div>
            <div id="stat-report-chart" class="h-32 flex items-end justify-between gap-1 pt-2">
              ${chartBars
                .map((b, idx) => {
                  const pct = b.val > 0 ? Math.max(14, Math.round((b.val / maxBar) * 100)) : 6;
                  return `
                    <button type="button" data-bar-idx="${idx}" class="stat-bar-col flex-1 h-full flex flex-col items-center justify-end gap-1.5" aria-pressed="false" aria-label="${escapeHtml(b.detailTitle || b.label)} ${b.val} 次">
                      <span class="stat-bar-val text-[9px] text-white/50 tabular-nums">${b.val > 0 ? b.val : ''}</span>
                      <div class="stat-chart-bar${shouldAnimate ? '' : ' is-grown'} w-full max-w-[26px] rounded-t-lg ${b.val > 0 ? 'bg-gradient-to-t from-sky-500/80 to-teal-300/90 shadow-md shadow-sky-500/20' : 'bg-white/10'}" style="height: ${pct}%; --bar-delay: ${idx * 36}ms;"></div>
                      <span class="stat-bar-lbl text-[10px] text-white/50 tabular-nums">${b.label}</span>
                    </button>`;
                })
                .join('')}
            </div>
            <div id="stat-day-detail-drawer" class="stat-day-detail-drawer" aria-hidden="true">
              <div class="stat-day-detail-inner">
                <div id="stat-day-detail-body" class="rounded-2xl bg-white/[0.07] border border-white/[0.12] p-3 space-y-2.5"></div>
              </div>
            </div>
          </div>

          <div class="${cardAnimCls} liquid-panel rounded-3xl p-4 space-y-2.5" style="--stat-delay:215ms;">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-semibold text-white">${isWeekly ? '本周' : '本月'}单曲循环 TOP 5</h3>
              <span class="text-[11px] text-white/45">点击播放</span>
            </div>
            ${
              topTracks.length
                ? topTracks
                    .map((item, idx) => {
                      const t = getTrackDisplay(item.track);
                      return `
                        <div data-report-track="${escapeHtml(t.id)}" class="${shouldAnimate ? 'stat-stagger-row ' : ''}report-track-row rounded-2xl p-2 hover:bg-white/10 flex items-center justify-between gap-3 cursor-pointer transition" style="--row-delay:${180 + idx * 34}ms;">
                          <div class="flex items-center gap-3 min-w-0 flex-1">
                            <span class="w-5 text-center text-xs font-bold tabular-nums ${idx === 0 ? 'text-amber-300' : 'text-white/55'}">${idx + 1}</span>
                            <img src="${escapeHtml(sanitizeCoverUrl(t.cover))}" alt="" class="w-10 h-10 rounded-xl object-cover bg-white/10 shrink-0" />
                            <div class="min-w-0 flex-1">
                              <div class="text-xs font-semibold text-white truncate">${escapeHtml(t.title)}</div>
                              <div class="text-[11px] text-white/50 truncate">${escapeHtml(t.artist)}</div>
                            </div>
                          </div>
                          <span class="text-xs font-semibold text-sky-300 tabular-nums shrink-0">${item.count} 次</span>
                        </div>`;
                    })
                    .join('')
                : `<div class="text-xs text-white/45 py-6 text-center">${isWeekly ? '本周' : '本月'}还没有播放记录，听几首歌再来查看报告吧</div>`
            }
          </div>`;

        if (shouldAnimate) {
          animateNumericRoll($('report-kpi-plays'), periodEvents.length, { duration: 600, shouldAnimate: true });
          animateNumericRoll($('report-kpi-mins'), periodMinutes, { duration: 660, shouldAnimate: true });
          animateNumericRoll($('report-kpi-days'), activeDays, { duration: 520, useGrouping: false, shouldAnimate: true });
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              container.querySelectorAll('.stat-chart-bar').forEach((bar) => bar.classList.add('is-grown'));
            });
          });
        }

        // Interactive constellation star selection & compact inline detail drawer
        let selectedStarIdx = -1;
        const starNodes = [...container.querySelectorAll('.stat-star-node')];
        const starDetailEl = $('stat-constellation-detail');
        const starDetailBodyEl = $('stat-constellation-detail-body');
        const renderStarDetail = (idx) => {
          const isSame = idx === selectedStarIdx;
          selectedStarIdx = isSame ? -1 : idx;
          if (typeof triggerHaptic === 'function') triggerHaptic('selection');
          starNodes.forEach((node, i) => {
            const isSel = i === selectedStarIdx;
            node.classList.toggle('is-star-selected', isSel);
            node.classList.toggle('is-star-dimmed', selectedStarIdx >= 0 && !isSel);
            node.setAttribute('aria-pressed', isSel ? 'true' : 'false');
          });
          if (!starDetailEl || !starDetailBodyEl) return;
          if (selectedStarIdx < 0) {
            starDetailEl.classList.remove('is-open');
            starDetailEl.setAttribute('aria-hidden', 'true');
            return;
          }
          const b = dayBuckets[selectedStarIdx];
          if (!b) return;
          const st = classifyStarBucketState(b);
          const summaryText = st === 'missing'
            ? '当日统计数据缺失'
            : st === 'zero'
              ? '当日无听歌记录'
              : `聆听 ${b.minutes} 分钟 · 共 ${b.plays} 次`;
          const fav = b.topTrack;
          starDetailBodyEl.innerHTML = `
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="text-xs font-bold text-white truncate">${escapeHtml(b.detailTitle || b.label)}</div>
                <div class="text-[11px] text-sky-100/80 tabular-nums mt-0.5">${escapeHtml(summaryText)}</div>
              </div>
              <button type="button" id="btn-stat-star-close" class="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[10.5px] text-white/75 shrink-0">收起</button>
            </div>
            ${
              fav
                ? `<div data-star-fav-track="${escapeHtml(fav.id)}" class="stat-star-fav-row rounded-xl bg-white/[0.06] hover:bg-white/[0.12] px-2.5 py-1.5 flex items-center justify-between gap-2.5 cursor-pointer transition">
                    <div class="flex items-center gap-2 min-w-0 flex-1">
                      <img src="${escapeHtml(sanitizeCoverUrl(fav.cover))}" alt="" class="w-8 h-8 rounded-lg object-cover bg-white/10 shrink-0" />
                      <div class="min-w-0 flex-1">
                        <div class="text-xs font-semibold text-white truncate">${escapeHtml(fav.title)}</div>
                        <div class="text-[10.5px] text-sky-100/60 truncate">${escapeHtml(fav.artist)}</div>
                      </div>
                    </div>
                    <span class="text-[10.5px] font-semibold text-sky-200 tabular-nums shrink-0">${fav.count} 次 ›</span>
                  </div>`
                : ''
            }`;
          const closeStarBtn = $('btn-stat-star-close');
          if (closeStarBtn) on(closeStarBtn, 'click', () => renderStarDetail(selectedStarIdx));
          const favStarRow = starDetailBodyEl.querySelector('.stat-star-fav-row');
          if (favStarRow) on(favStarRow, 'click', () => loadTrack(favStarRow.dataset.starFavTrack, true));
          starDetailEl.classList.add('is-open');
          starDetailEl.setAttribute('aria-hidden', 'false');
        };
        starNodes.forEach((node) => {
          on(node, 'click', () => renderStarDetail(Number(node.dataset.starIdx)));
          on(node, 'keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              renderStarDetail(Number(node.dataset.starIdx));
            }
          });
        });

        // Interactive bar selection & detail drawer
        let selectedBarIdx = -1;
        const barCols = [...container.querySelectorAll('.stat-bar-col')];
        const drawerEl = $('stat-day-detail-drawer');
        const detailBodyEl = $('stat-day-detail-body');
        const renderBarDetail = (idx) => {
          const isSame = idx === selectedBarIdx;
          selectedBarIdx = isSame ? -1 : idx;
          if (typeof triggerHaptic === 'function') triggerHaptic('selection');
          barCols.forEach((col, i) => {
            const isSel = i === selectedBarIdx;
            col.classList.toggle('is-bar-selected', isSel);
            col.classList.toggle('is-bar-dimmed', selectedBarIdx >= 0 && !isSel);
            col.setAttribute('aria-pressed', isSel ? 'true' : 'false');
          });
          if (!drawerEl || !detailBodyEl) return;
          if (selectedBarIdx < 0) {
            drawerEl.classList.remove('is-open');
            drawerEl.setAttribute('aria-hidden', 'true');
            return;
          }
          const bar = chartBars[selectedBarIdx];
          if (!bar) return;
          const fav = bar.topTrack;
          detailBodyEl.innerHTML = `
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="text-xs font-bold text-white truncate">${escapeHtml(bar.detailTitle || bar.label)}</div>
                <div class="text-[11px] text-sky-200/85 tabular-nums mt-0.5">${bar.val > 0 ? `聆听 ${bar.minutes} 分钟 · 共 ${bar.val} 次` : '这一天安静休息，暂无听歌记录'}</div>
              </div>
              <button type="button" id="btn-stat-day-close" class="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[10.5px] text-white/75 shrink-0">收起</button>
            </div>
            ${
              fav
                ? `<div data-day-fav-track="${escapeHtml(fav.id)}" class="stat-day-fav-row rounded-xl bg-white/[0.06] hover:bg-white/[0.12] px-2.5 py-2 flex items-center justify-between gap-2.5 cursor-pointer transition">
                    <div class="flex items-center gap-2.5 min-w-0 flex-1">
                      <img src="${escapeHtml(sanitizeCoverUrl(fav.cover))}" alt="" class="w-9 h-9 rounded-lg object-cover bg-white/10 shrink-0" />
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1.5">
                          <span class="px-1.5 py-0.5 rounded-md bg-amber-400/20 text-[9.5px] font-semibold text-amber-200 shrink-0">最爱</span>
                          <span class="text-xs font-semibold text-white truncate">${escapeHtml(fav.title)}</span>
                        </div>
                        <div class="text-[10.5px] text-white/55 truncate mt-0.5">${escapeHtml(fav.artist)}</div>
                      </div>
                    </div>
                    <span class="text-[11px] font-semibold text-sky-300 tabular-nums shrink-0">${fav.count} 次 ›</span>
                  </div>`
                : ''
            }`;
          const closeBtn = $('btn-stat-day-close');
          if (closeBtn) on(closeBtn, 'click', () => renderBarDetail(selectedBarIdx));
          const favRow = detailBodyEl.querySelector('.stat-day-fav-row');
          if (favRow) on(favRow, 'click', () => loadTrack(favRow.dataset.dayFavTrack, true));
          drawerEl.classList.add('is-open');
          drawerEl.setAttribute('aria-hidden', 'false');
          setTimeout(() => {
            if (drawerEl.classList.contains('is-open') && typeof drawerEl.scrollIntoView === 'function') {
              drawerEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
          }, 110);
        };
        barCols.forEach((col) => {
          on(col, 'click', () => renderBarDetail(Number(col.dataset.barIdx)));
        });

        container.querySelectorAll('.report-track-row').forEach((row) => {
          on(row, 'click', () => loadTrack(row.dataset.reportTrack, true));
        });
      }

      function renderStats(opts = {}) {
        ensureStatsInteractionsBound();
        applyStatsMidnightCompanion();
        const shouldAnimate = opts.animate === true;
        if (state.statsTab && state.statsTab !== 'overview') {
          renderPeriodReport(state.statsTab, { animate: shouldAnimate });
          return;
        }

        const ovPanel = $('stats-panel-overview');
        if (ovPanel && shouldAnimate && !isReducedMotionPreferred()) {
          ovPanel.querySelectorAll('.stat-card-enter-wrap').forEach((w) => {
            w.classList.remove('stat-stagger-card');
            void w.offsetWidth;
            w.classList.add('stat-stagger-card');
          });
        }

        const totalPlays = Number(state.stats.totalPlays || 0);
        const playsEl = $('stat-total-plays');
        const playsUnitEl = $('stat-total-plays-unit');
        if (playsEl) {
          if (totalPlays >= 10000) {
            const wanNum = totalPlays / 10000;
            const wanStr = wanNum.toFixed(1).replace(/\.0$/, '');
            if (playsUnitEl) playsUnitEl.textContent = '万次';
            playsEl.style.fontSize = wanStr.length >= 5 ? '18px' : '21px';
            animateNumericRoll(playsEl, wanNum, { decimals: 1, duration: 680, shouldAnimate });
          } else {
            const fmtPlays = totalPlays.toLocaleString('en-US');
            if (playsUnitEl) playsUnitEl.textContent = '次';
            playsEl.style.fontSize = fmtPlays.length >= 5 ? '19px' : '23px';
            animateNumericRoll(playsEl, totalPlays, { decimals: 0, useGrouping: true, duration: 680, shouldAnimate });
          }
        }

        const mins = Math.floor((state.stats.totalSeconds || 0) / 60);
        const minsEl = $('stat-total-minutes');
        const minsUnitEl = $('stat-total-minutes-unit');
        const minsSubEl = $('stat-total-minutes-sub');
        if (minsEl) {
          let mainNum = 0;
          let mainDecimals = 0;
          let mainStr = '0';
          let unitStr = '分钟';
          let subStr = '约 0 小时 0 分';
          if (mins < 1000) {
            mainNum = mins;
            mainDecimals = 0;
            mainStr = String(mins);
            unitStr = '分钟';
            const h = Math.floor(mins / 60);
            const m = mins % 60;
            subStr = `约 ${h} 小时 ${m} 分`;
          } else if (mins < 10000) {
            mainNum = Number((mins / 60).toFixed(1));
            mainDecimals = 1;
            mainStr = mainNum.toFixed(1).replace(/\.0$/, '');
            unitStr = '小时';
            subStr = `${mins.toLocaleString('en-US')} 分钟`;
          } else {
            const hrs = Math.round(mins / 60);
            mainNum = hrs;
            mainDecimals = 0;
            mainStr = hrs.toLocaleString('en-US');
            unitStr = '小时';
            const days = Math.max(1, Math.round(mins / 1440));
            subStr = `≈ ${days.toLocaleString('en-US')} 天`;
          }
          if (minsUnitEl) minsUnitEl.textContent = unitStr;
          if (minsSubEl) minsSubEl.textContent = subStr;
          minsEl.style.fontSize = mainStr.length <= 3 ? '46px' : mainStr.length <= 5 ? '40px' : '34px';
          animateNumericRoll(minsEl, mainNum, {
            decimals: mainDecimals,
            useGrouping: mainDecimals === 0,
            duration: 740,
            shouldAnimate
          });
        }

        const libIdSet = hasOnlineSources() && typeof OnlineBridge.getLibraryTrackIdSet === 'function'
          ? OnlineBridge.getLibraryTrackIdSet()
          : null;
        const libraryTracks = [];
        const librarySeenIds = new Set();
        for (const t of (state.tracks || [])) {
          if (!t || !t.id || librarySeenIds.has(t.id)) continue;
          if (libIdSet && !libIdSet.has(t.id)) continue;
          librarySeenIds.add(t.id);
          libraryTracks.push(t);
        }

        const playCounts = state.stats.trackPlays || {};
        const allLibraryEntries = libraryTracks
          .map((track) => ({ track, count: Math.max(0, Number(playCounts[track.id]) || 0) }))
          .sort((a, b) => (b.count - a.count) || ((Number(b.track.addedAt) || 0) - (Number(a.track.addedAt) || 0)));
        const listenedEntries = allLibraryEntries.filter((item) => item.count > 0);

        const uniqueCount = listenedEntries.length;
        const totalTracksCount = libraryTracks.length;
        const uniquePct = totalTracksCount > 0 ? Math.min(100, Math.round((uniqueCount / totalTracksCount) * 100)) : 0;
        const uniqueEl = $('stat-unique-tracks');
        if (uniqueEl) {
          const totalFmt = totalTracksCount.toLocaleString('en-US');
          animateNumericRoll(uniqueEl, uniqueCount, {
            duration: 640,
            shouldAnimate,
            format: (v) => `${Math.round(v).toLocaleString('en-US')}/${totalFmt}`
          });
        }
        const uniquePctEl = $('stat-unique-pct');
        if (uniquePctEl) {
          animateNumericRoll(uniquePctEl, uniquePct, {
            duration: 640,
            shouldAnimate,
            format: (v) => `${Math.round(v)}%`
          });
        }
        const uniqueBarEl = $('stat-unique-bar');
        if (uniqueBarEl) {
          if (shouldAnimate && !isReducedMotionPreferred()) {
            uniqueBarEl.style.transition = 'none';
            uniqueBarEl.style.width = '0%';
            void uniqueBarEl.offsetWidth;
            uniqueBarEl.style.transition = '';
            requestAnimationFrame(() => {
              uniqueBarEl.style.width = `${uniquePct}%`;
            });
          } else {
            uniqueBarEl.style.width = `${uniquePct}%`;
          }
        }
        // Hydrate cached pre-rendered transparent WebP atmospheric motif assets once
        if (typeof STAT_MOTIF_ASSETS === 'object' && STAT_MOTIF_ASSETS) {
          const motifPairs = [
            ['stat-motif-bf-field', STAT_MOTIF_ASSETS.butterflyField],
            ['stat-motif-bf-hero', STAT_MOTIF_ASSETS.butterflyHero],
            ['stat-motif-bf-accent', STAT_MOTIF_ASSETS.butterflyHero],
            ['stat-motif-compass-dial', STAT_MOTIF_ASSETS.compassDial],
            ['stat-motif-compass-needle', STAT_MOTIF_ASSETS.compassNeedle],
            ['stat-motif-hourglass', STAT_MOTIF_ASSETS.hourglass]
          ];
          for (const [elId, uri] of motifPairs) {
            const imgEl = $(elId);
            if (imgEl && uri && !imgEl.getAttribute('src')) {
              imgEl.src = uri;
            }
          }
        }
        // Subtle falling sand accent active only when 0 < uniquePct < 100 & reduced motion is off
        const hgStream = $('stat-hg-stream');
        const uniqueCard = document.querySelector('#stats-panel-overview .stat-overview-unique');
        const ratio = Math.max(0, Math.min(1, uniquePct / 100));
        if (uniqueCard) {
          uniqueCard.dataset.uniqueRatio = ratio.toFixed(2);
        }
        if (hgStream) {
          hgStream.classList.toggle('is-flowing', ratio > 0 && ratio < 1 && !isReducedMotionPreferred());
        }
        // Gentle single-entry damped compass needle settle on overview enter
        const playsCard = document.querySelector('#stats-panel-overview .stat-overview-plays');
        if (playsCard && shouldAnimate && !isReducedMotionPreferred()) {
          playsCard.classList.remove('is-motif-settled');
          void playsCard.offsetWidth;
          playsCard.classList.add('is-motif-settled');
        }
        // Pause overview motif animations automatically when scrolled out of the stats viewport
        if (typeof IntersectionObserver !== 'undefined' && !window._statOverviewVisObs) {
          const ovGrid = document.querySelector('#stats-panel-overview > .grid');
          const statsScroll = $('stats-scroll-container');
          if (ovGrid) {
            window._statOverviewVisObs = new IntersectionObserver((entries) => {
              const entry = entries && entries[0];
              const ovPanel = $('stats-panel-overview');
              if (ovPanel && entry) {
                ovPanel.classList.toggle('is-overview-offscreen', !entry.isIntersecting);
              }
            }, { root: statsScroll || null, threshold: 0.02 });
            window._statOverviewVisObs.observe(ovGrid);
          }
        }

        const expanded = Boolean(state.statsTopExpanded);
        const visibleLimit = Math.max(120, Number(state.statsTopVisibleLimit) || 120);
        const displayEntries = expanded
          ? allLibraryEntries.slice(0, visibleLimit)
          : listenedEntries.slice(0, 20);
        const maxCount = Math.max(1, listenedEntries[0]?.count || 1);
        const container = $('stat-top-tracks');
        const titleEl = $('stat-top-tracks-title');
        if (titleEl) {
          titleEl.textContent = expanded
            ? `曲库听歌次数 · 共 ${allLibraryEntries.length.toLocaleString('en-US')} 首`
            : '单曲循环榜 TOP 20';
        }

        if (!displayEntries.length) {
          container.innerHTML = `<div class="text-xs text-white/45 py-4 text-center">${expanded ? '当前曲库暂无歌曲' : '播放曲库歌曲后这里将自动记录听歌次数并生成单曲循环榜 TOP 20'}</div>`;
        } else {
          const animateRows = shouldAnimate && !isReducedMotionPreferred();
          container.innerHTML = displayEntries
            .map((item, idx) => {
              const t = getTrackDisplay(item.track);
              const played = item.count > 0;
              const pct = played ? Math.max(8, Math.round((item.count / maxCount) * 100)) : 0;
              const rankBadge =
                played && idx === 0
                  ? 'bg-amber-400/25 text-amber-300 border border-amber-300/35'
                  : played && idx === 1
                  ? 'bg-slate-300/20 text-slate-200 border border-slate-300/30'
                  : played && idx === 2
                  ? 'bg-orange-400/20 text-orange-300 border border-orange-300/30'
                  : 'text-white/50';
              const rowStagger = animateRows && idx < 12;
              return `
                <div data-stat-id="${escapeHtml(t.id)}" class="${rowStagger ? 'stat-stagger-row ' : ''}stat-track-row rounded-2xl p-2 hover:bg-white/10 flex items-center justify-between gap-3 cursor-pointer transition"${rowStagger ? ` style="--row-delay:${120 + idx * 24}ms;"` : ''}>
                  <div class="flex items-center gap-3 min-w-0 flex-1">
                    <span class="w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 tabular-nums ${rankBadge}">${idx + 1}</span>
                    <img src="${escapeHtml(sanitizeCoverUrl(t.cover))}" alt="" loading="lazy" decoding="async" class="w-10 h-10 rounded-xl object-cover shrink-0 bg-white/10" />
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-semibold text-white truncate">${escapeHtml(t.title)}</div>
                      <div class="text-[11px] text-white/50 truncate">${escapeHtml(t.artist)}</div>
                      <div class="w-full h-1 rounded-full bg-white/[0.08] mt-1.5 overflow-hidden">
                        <div class="stat-row-bar h-full rounded-full bg-gradient-to-r from-sky-400 to-indigo-400" data-target-pct="${pct}" style="width: ${animateRows && idx < 20 ? 0 : pct}%; transition: width 640ms cubic-bezier(0.16, 1, 0.3, 1) ${idx < 20 ? 200 + idx * 22 : 0}ms;"></div>
                      </div>
                    </div>
                  </div>
                  <span class="text-xs font-semibold ${played ? 'text-sky-300' : 'text-white/35'} tabular-nums shrink-0">${item.count} 次</span>
                </div>`;
            })
            .join('');

          if (animateRows) {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                container.querySelectorAll('.stat-row-bar').forEach((bar) => {
                  bar.style.width = `${bar.dataset.targetPct || 0}%`;
                });
              });
            });
          }

          container.querySelectorAll('.stat-track-row').forEach((row) => {
            on(row, 'click', () => loadTrack(row.dataset.statId, true));
          });
        }

        const expandWrap = $('stat-top-expand-wrap');
        const toggleBtn = $('btn-stat-top-toggle');
        const toggleLabel = $('stat-top-toggle-label');
        const toggleIcon = $('stat-top-toggle-icon');
        const moreBtn = $('btn-stat-top-more');
        const canExpand = allLibraryEntries.length > Math.min(20, listenedEntries.length);
        if (expandWrap) expandWrap.classList.toggle('hidden', !canExpand && !expanded);
        if (toggleBtn) {
          toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
          if (!toggleBtn._statsToggleBound) {
            toggleBtn._statsToggleBound = true;
            on(toggleBtn, 'click', () => {
              state.statsTopExpanded = !state.statsTopExpanded;
              if (!state.statsTopExpanded) state.statsTopVisibleLimit = 120;
              if (typeof triggerHaptic === 'function') triggerHaptic('light');
              renderStats({ animate: false });
            });
          }
        }
        if (toggleLabel) {
          toggleLabel.textContent = expanded
            ? '收起至 TOP 20'
            : `展开曲库听歌次数（共 ${allLibraryEntries.length.toLocaleString('en-US')} 首）`;
        }
        if (toggleIcon) {
          toggleIcon.style.transform = expanded ? 'rotate(180deg)' : '';
        }
        if (moreBtn) {
          const remaining = expanded ? Math.max(0, allLibraryEntries.length - displayEntries.length) : 0;
          moreBtn.classList.toggle('hidden', remaining <= 0);
          if (remaining > 0) {
            moreBtn.textContent = `继续加载更多（剩余 ${remaining.toLocaleString('en-US')} 首）`;
          }
          if (!moreBtn._statsMoreBound) {
            moreBtn._statsMoreBound = true;
            on(moreBtn, 'click', () => {
              state.statsTopVisibleLimit = (Number(state.statsTopVisibleLimit) || 120) + 120;
              if (typeof triggerHaptic === 'function') triggerHaptic('light');
              renderStats({ animate: false });
            });
          }
        }
      }

      // =========================================================================
      // DEDICATED SEARCH VIEW (Simultaneously searches Songs, Albums & Artists)
      // =========================================================================

      function buildPlaylistSongRowHtml(track, indexLabel = '', extraActionHtml = '', enableMultiSelect = false, showSourceBadge = false) {
        const isCurrent = track.id === state.currentTrackId;
        const isChecked = enableMultiSelect && state.plSelectedTrackIds.has(track.id);
        const safeId = escapeHtml(track.id);
        const safeCover = escapeHtml(sanitizeCoverUrl(track.cover || DEFAULT_APP_COVER));
        const inner = `
          <div data-track-id="${safeId}" class="song-row song-card-glass rounded-2xl p-2.5 flex items-center justify-between gap-3 cursor-pointer transition hover:bg-white/15 ${isChecked ? 'ring-1 ring-sky-400 bg-sky-500/20' : isCurrent ? 'ring-1 ring-sky-400/65 bg-sky-500/15' : ''}">
            <div class="flex items-center gap-3 min-w-0 flex-1">
              ${
                enableMultiSelect
                  ? `<div class="w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 transition ${isChecked ? 'bg-sky-400 border-sky-400 text-zinc-950' : 'border-white/35 bg-white/5 text-transparent'}">
                      <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                    </div>`
                  : ''
              }
              <div class="relative w-12 h-12 rounded-xl overflow-hidden bg-white/10 shrink-0">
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
                <div class="flex items-center gap-1.5 min-w-0">
                  <div class="text-sm font-semibold truncate ${isCurrent ? 'text-sky-300' : 'text-white'}">${escapeHtml(track.title)}</div>
                  ${showSourceBadge && hasOnlineSources() && typeof OnlineBridge.buildCloudSourceBadgeHtml === 'function' ? OnlineBridge.buildCloudSourceBadgeHtml(track) : ''}
                </div>
                <div class="text-xs text-white/55 truncate mt-0.5">${escapeHtml(track.artist)} · ${escapeHtml(track.album)}</div>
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
        return wrapSongSwipeCard(track.id, inner, '移出歌单', !enableMultiSelect);
      }

      function attachPlaylistSongRowListeners(container, validTracks, enableMultiSelect = false, queueContext = null) {
        if (!container) return;
        container._plRowOpts = { validTracks, enableMultiSelect, queueContext };
        bindSongCardGestures(container, 'playlist');
        if (container._plRowDelegated) return;
        container._plRowDelegated = true;
        container.addEventListener('click', async (e) => {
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
          const opts = container._plRowOpts || {};
          const tracksList = opts.validTracks || [];
          if (opts.enableMultiSelect) {
            if (state.plSelectedTrackIds.has(id)) {
              state.plSelectedTrackIds.delete(id);
            } else {
              state.plSelectedTrackIds.add(id);
            }
            syncPlaylistMultiSelectBar(tracksList.length);
            openPlaylistDetail(state.activePlaylistId);
            return;
          }
          const pl = findPlaylistById(state.activePlaylistId);
          const ctx = opts.queueContext
            ? { type: opts.queueContext.type, id: opts.queueContext.id, label: opts.queueContext.label }
            : (pl
                ? { type: 'playlist', id: pl.id, label: pl.name || '歌单' }
                : { type: 'custom', id: '', label: '歌单队列' });
          setPlaybackQueue(tracksList.map((t) => t.id), ctx, { currentId: id });
          loadTrack(id, true);
          saveAppState();
        });
      }

      function syncPlaylistMultiSelectBar(totalCount = 0) {
        const bar = $('playlist-multiselect-bar');
        const plQuick = $('playlist-quick-actions');
        const plMsBtn = $('btn-playlist-multiselect');
        const plDetailView = $('view-playlist-detail');
        const plEditing = state.plMultiSelectMode || state.plCustomEditing;
        if (plDetailView) {
          plDetailView.classList.toggle('is-editing-bar', plEditing);
          if (plEditing) plDetailView.classList.remove('is-scrolled');
        }
        if (bar) bar.classList.toggle('hidden', !state.plMultiSelectMode);
        if (plQuick) plQuick.classList.toggle('hidden', state.plMultiSelectMode);
        if (plMsBtn) {
          plMsBtn.classList.toggle('bg-sky-400', state.plMultiSelectMode);
          plMsBtn.classList.toggle('text-zinc-950', state.plMultiSelectMode);
          plMsBtn.classList.toggle('text-sky-200', !state.plMultiSelectMode);
        }
        const countEl = $('pl-ms-selected-count');
        if (countEl) countEl.textContent = `已选 ${state.plSelectedTrackIds.size} 首`;
        const allBtn = $('btn-pl-ms-select-all');
        if (allBtn) {
          const allSelected = totalCount > 0 && state.plSelectedTrackIds.size === totalCount;
          allBtn.textContent = allSelected ? '取消全选' : '全选';
        }
      }

      function enterPlaylistMultiSelectMode(initialTrackId = null) {
        const pl = findPlaylistById(state.activePlaylistId);
        const validIds = (pl?.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
        if (!validIds.length) {
          showToast('歌单内暂无可选歌曲');
          return;
        }
        state.plMultiSelectMode = true;
        syncNativeDockState();
        state.plSelectedTrackIds.clear();
        if (initialTrackId && validIds.includes(initialTrackId)) {
          state.plSelectedTrackIds.add(initialTrackId);
        }
        openPlaylistDetail(state.activePlaylistId);
      }

      function exitPlaylistMultiSelectMode(shouldRender = true) {
        state.plMultiSelectMode = false;
        syncNativeDockState();
        state.plSelectedTrackIds.clear();
        syncPlaylistMultiSelectBar(0);
        if (shouldRender && state.activePlaylistId) {
          openPlaylistDetail(state.activePlaylistId);
        } else {
          enforceSingleVisibleView(state.activeView || 'playlists');
          syncCollapsibleHeaders();
          requestAnimationFrame(syncCollapsibleHeaders);
        }
      }

      // =========================================================================
      // DEDICATED SEARCH VIEW (Simultaneously searches Songs, Albums & Artists)
      // =========================================================================
      function openScopedSearch(playlistId = null) {
        if (state.activeView !== 'search' && state.activeView !== 'group-detail') {
          state.searchReturnView = state.activeView || 'library';
        }
        state.searchScopePlaylistId = playlistId || null;
        const input = $('search-input');
        if (input) {
          input.value = '';
          if (state.searchScopePlaylistId) {
            const pl = findPlaylistById(state.searchScopePlaylistId);
            input.placeholder = pl ? `在歌单「${pl.name}」内搜索歌曲...` : '在当前歌单内搜索歌曲...';
          } else {
            input.placeholder = '同时搜索歌曲、专辑或歌手...';
          }
        }
        switchView('search');
      }

      function renderSearchResults(query) {
        const q = (query || '').trim().toLowerCase();
        $('btn-search-clear').classList.toggle('hidden', !q);
        const container = $('search-results-container');
        const scopedPl = state.searchScopePlaylistId
          ? findPlaylistById(state.searchScopePlaylistId)
          : null;

        if (!q) {
          container.innerHTML = scopedPl
            ? `<div class="text-center text-xs text-white/45 py-16">输入关键词，仅检索歌单「${escapeHtml(scopedPl.name)}」内的歌曲</div>`
            : `<div class="text-center text-xs text-white/45 py-16">输入关键词，即时检索曲库中的歌曲、专辑或歌手</div>`;
          return;
        }

        const all = scopedPl
          ? getSortedPlaylistTracks(scopedPl)
          : getActiveLibraryTracks().map(getTrackDisplay);
        const matchedTracks = all.filter(
          (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q) || t.album.toLowerCase().includes(q)
        );
        const matchedAlbums = [...new Set(all.filter((t) => t.album.toLowerCase().includes(q)).map((t) => t.album))];
        const matchedArtists = [...new Set(all.filter((t) => t.artist.toLowerCase().includes(q)).map((t) => t.artist))];

        if (!matchedTracks.length && !matchedAlbums.length && !matchedArtists.length) {
          if (!scopedPl && hasOnlineSources() && typeof OnlineBridge.renderEmptySearchJump === 'function') {
            OnlineBridge.renderEmptySearchJump(container, query);
            return;
          }
          container.innerHTML = `<div class="text-center text-xs text-white/45 py-16">未找到与“${escapeHtml(query)}”相关的内容</div>`;
          return;
        }

        if (state.searchLastQuery !== q) {
          state.searchLastQuery = q;
          state.searchExpandedArtists = false;
          state.searchExpandedAlbums = false;
        }

        let html = '';
        if (matchedArtists.length) {
          const expArt = state.searchExpandedArtists;
          html += `<div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <div class="text-xs font-semibold text-white/60">相关歌手 (${matchedArtists.length})</div>
              <button id="btn-search-toggle-artists" class="${expArt ? '' : 'hidden'} px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-medium text-sky-300 flex items-center gap-0.5 transition">${expArt ? '收起 ▴' : '展开 ▾'}</button>
            </div>
            <div id="search-artists-pills" class="flex flex-wrap gap-2 ${expArt ? '' : 'max-h-[76px] overflow-hidden'}">
              ${matchedArtists.map((a) => `<button data-search-artist="${escapeHtml(a)}" class="search-artist-pill liquid-pill px-3.5 py-2 rounded-full text-xs font-medium text-white max-w-full truncate whitespace-nowrap">${escapeHtml(a)}</button>`).join('')}
            </div>
          </div>`;
        }
        if (matchedAlbums.length) {
          const expAlb = state.searchExpandedAlbums;
          html += `<div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <div class="text-xs font-semibold text-white/60">相关专辑 (${matchedAlbums.length})</div>
              <button id="btn-search-toggle-albums" class="${expAlb ? '' : 'hidden'} px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-medium text-sky-300 flex items-center gap-0.5 transition">${expAlb ? '收起 ▴' : '展开 ▾'}</button>
            </div>
            <div id="search-albums-pills" class="flex flex-wrap gap-2 ${expAlb ? '' : 'max-h-[76px] overflow-hidden'}">
              ${matchedAlbums.map((al) => `<button data-search-album="${escapeHtml(al)}" class="search-album-pill liquid-pill px-3.5 py-2 rounded-full text-xs font-medium text-white max-w-full truncate whitespace-nowrap">${escapeHtml(al)}</button>`).join('')}
            </div>
          </div>`;
        }
        if (matchedTracks.length) {
          html += `<div class="space-y-2">
            <div class="text-xs font-semibold text-white/60">匹配歌曲 (${matchedTracks.length})</div>
            <div class="space-y-2">${matchedTracks.map((t, i) => buildSongRowHtml(t, i + 1)).join('')}</div>
          </div>`;
        }

        container.innerHTML = html;
        attachSongRowListeners(container);
        const artPills = $('search-artists-pills');
        const artToggle = $('btn-search-toggle-artists');
        if (artPills && artToggle) {
          if (state.searchExpandedArtists || artPills.scrollHeight > artPills.clientHeight + 2) {
            artToggle.classList.remove('hidden');
          }
          on(artToggle, 'click', () => {
            state.searchExpandedArtists = !state.searchExpandedArtists;
            renderSearchResults(query);
          });
        }
        const albPills = $('search-albums-pills');
        const albToggle = $('btn-search-toggle-albums');
        if (albPills && albToggle) {
          if (state.searchExpandedAlbums || albPills.scrollHeight > albPills.clientHeight + 2) {
            albToggle.classList.remove('hidden');
          }
          on(albToggle, 'click', () => {
            state.searchExpandedAlbums = !state.searchExpandedAlbums;
            renderSearchResults(query);
          });
        }
        container.querySelectorAll('.search-artist-pill').forEach((btn) => {
          on(btn, 'click', () => openGroupDetail('artist', btn.dataset.searchArtist));
        });
        container.querySelectorAll('.search-album-pill').forEach((btn) => {
          on(btn, 'click', () => openGroupDetail('album', btn.dataset.searchAlbum));
        });
      }

