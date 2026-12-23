      // =========================================================================
      // BIND ALL UI EVENTS
      // =========================================================================
      // Preview under the finger with 1:1 liquid-glass tracking, then activate once on release.
      function bindGlassSelector(selector) {
        const buttons = [...document.querySelectorAll(selector)];
        const rail = buttons[0]?.parentElement;
        if (!rail || !window.PointerEvent) return;
        const lens = document.createElement('i');
        lens.className = 'glass-selector-lens';
        lens.setAttribute('aria-hidden', 'true');
        rail.classList.add('glass-selector');
        rail.append(lens);
        let drag = null;
        let suppressClickUntil = 0;
        let releaseTimer = 0;
        let moveRaf = 0;
        let pendingCoord = null;

        const rubberClamp = (val, min, max, over = 6) => {
          if (val < min) {
            const d = min - val;
            return min - over * (1 - Math.exp(-d / (over * 2.2)));
          }
          if (val > max) {
            const d = val - max;
            return max + over * (1 - Math.exp(-d / (over * 2.2)));
          }
          return val;
        };

        const renderLensAt = (pos, isSettling = false) => {
          if (!drag) return;
          const { items, vertical } = drag;
          const first = items[0];
          const last = items[items.length - 1];
          const minC = first.center;
          const maxC = last.center;
          const clamped = isSettling
            ? Math.max(minC, Math.min(maxC, pos))
            : rubberClamp(pos, minC, maxC, 6);

          let bestIdx = 0;
          let bestDist = Infinity;
          for (let i = 0; i < items.length; i++) {
            const d = Math.abs(items[i].center - pos);
            if (d < bestDist) { bestDist = d; bestIdx = i; }
          }
          if (bestIdx !== drag.index) {
            if (drag.index >= 0) buttons[drag.index]?.classList.remove('glass-preview');
            buttons[bestIdx].classList.add('glass-preview');
            if (drag.index >= 0 && drag.moved) {
              triggerHaptic(4);
              drag.ticked = true;
            }
            drag.index = bestIdx;
          }

          // Smoothly interpolate lens dimension between neighboring buttons so unequal tabs align cleanly
          const spanPos = Math.max(minC, Math.min(maxC, pos));
          let lo = 0;
          for (let i = 0; i < items.length - 1; i++) {
            if (spanPos >= items[i].center) lo = i;
          }
          const hi = Math.min(items.length - 1, lo + 1);
          const span = Math.max(1, items[hi].center - items[lo].center);
          const t = hi === lo ? 0 : Math.max(0, Math.min(1, (spanPos - items[lo].center) / span));
          const curW = items[lo].w + (items[hi].w - items[lo].w) * t;
          const curH = items[lo].h + (items[hi].h - items[lo].h) * t;
          const curHalf = (vertical ? curH : curW) / 2;
          const firstHalf = (vertical ? first.h : first.w) / 2;
          const delta = (clamped - curHalf) - (minC - firstHalf);

          lens.style.width = curW.toFixed(1) + 'px';
          lens.style.height = curH.toFixed(1) + 'px';
          lens.style.transform = vertical
            ? `translate3d(0,${delta.toFixed(2)}px,0)`
            : `translate3d(${delta.toFixed(2)}px,0,0)`;
        };

        const flushMove = () => {
          moveRaf = 0;
          if (!drag || pendingCoord == null) return;
          const coord = pendingCoord;
          pendingCoord = null;
          const travel = Math.abs(coord - drag.origin);
          const moveThreshold = drag.fromPill ? 14 : 4;
          if (travel >= moveThreshold) drag.moved = true;
          if (drag.fromPill && !drag.moved) return;
          // Decay initial finger-grab offset smoothly over first 24px so movement begins on pixel 1 with zero jump
          const decay = Math.max(0, 1 - travel / 24);
          renderLensAt(coord - drag.grabOffset * decay, false);
        };

        const detachWinListeners = () => {
          window.removeEventListener('pointermove', onPointerMove, true);
          window.removeEventListener('pointerup', finish, true);
          window.removeEventListener('pointercancel', finish, true);
        };

        const finish = (ev) => {
          if (!drag) return;
          if (ev && ev.pointerId != null && ev.pointerId !== drag.id) return;
          if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; }
          detachWinListeners();
          const pid = drag.id;
          try {
            if (typeof rail.hasPointerCapture === 'function' && rail.hasPointerCapture(pid)) {
              rail.releasePointerCapture(pid);
            }
          } catch {}
          const commit = Boolean(ev && ev.type === 'pointerup');
          if (commit) {
            const rawCoord = (ev && Number.isFinite(drag.vertical ? ev.clientY : ev.clientX))
              ? (drag.vertical ? ev.clientY : ev.clientX)
              : pendingCoord;
            pendingCoord = null;
            if (rawCoord != null) {
              const travel = Math.abs(rawCoord - drag.origin);
              const moveThreshold = drag.fromPill ? 14 : 4;
              if (travel >= moveThreshold) drag.moved = true;
              if (drag.moved) {
                const decay = Math.max(0, 1 - travel / 24);
                renderLensAt(rawCoord - drag.grabOffset * decay, false);
              }
            }
          }
          const { index, items, fromPill, moved, ticked } = drag;
          const target = buttons[index] || buttons[0];
          rail.classList.remove('is-tracking');
          rail.classList.add('is-settling');
          renderLensAt(items[index >= 0 ? index : 0].center, true);
          if (target) target.classList.remove('glass-preview');
          drag = null;
          pendingCoord = null;
          clearTimeout(releaseTimer);
          releaseTimer = setTimeout(() => rail.classList.remove('is-settling'), 240);
          if (commit && target) {
            suppressClickUntil = performance.now() + 360;
            if (!ticked) triggerHaptic(6);
            if (moved && rail.id === 'bottom-tab-dock-pill' && state.dockCollapsed) {
              state.dockCollapsed = false;
              syncNativeDockState();
            }
            if (!fromPill || moved) target.click();
          } else {
            suppressClickUntil = performance.now() + 220;
          }
        };

        const onPointerMove = (ev) => {
          if (!drag || ev.pointerId !== drag.id) return;
          const list = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : null;
          const latest = list && list.length ? list[list.length - 1] : ev;
          pendingCoord = drag.vertical ? latest.clientY : latest.clientX;
          if (!moveRaf) moveRaf = requestAnimationFrame(flushMove);
        };

        rail.addEventListener('pointerdown', ev => {
          if (!ev.isPrimary || (ev.button != null && ev.button !== 0)) return;
          if (drag) finish(null);
          // In landscape the dock can be flagged collapsed while all tabs are still visible.
          const fromPill = rail.id === 'bottom-tab-dock-pill' && state.dockCollapsed &&
            buttons.some(button => !button.offsetWidth);
          if (fromPill) {
            state.dockCollapsed = false;
            syncNativeDockState();
          }
          if (buttons.some(b => !b.offsetWidth || !b.offsetHeight)) return;
          const first = buttons[0];
          const vertical = buttons.length > 1 && buttons[1].offsetTop > first.offsetTop + first.offsetHeight / 2;
          const items = buttons.map(btn => {
            const r = btn.getBoundingClientRect();
            return {
              center: vertical ? r.top + r.height / 2 : r.left + r.width / 2,
              w: btn.offsetWidth,
              h: btn.offsetHeight
            };
          });
          const origin = vertical ? ev.clientY : ev.clientX;
          const hitBtn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('button') : null;
          let startIdx = hitBtn ? buttons.indexOf(hitBtn) : -1;
          if (startIdx < 0) {
            // Landed on inner padding/gap of the pill -> resolve nearest button so zero touches are lost
            let bestDist = Infinity;
            for (let i = 0; i < items.length; i++) {
              const d = Math.abs(items[i].center - origin);
              if (d < bestDist) { bestDist = d; startIdx = i; }
            }
          }
          if (startIdx < 0) return;

          // Capture on rail when supported, but NEVER bail if WebKit declines; window listeners guarantee continuity
          try { rail.setPointerCapture(ev.pointerId); } catch {}
          clearTimeout(releaseTimer);
          rail.classList.remove('is-settling');
          Object.assign(lens.style, {
            left: first.offsetLeft + 'px',
            top: first.offsetTop + 'px',
            width: items[startIdx].w + 'px',
            height: items[startIdx].h + 'px'
          });
          drag = {
            id: ev.pointerId,
            vertical,
            items,
            origin,
            fromPill,
            grabOffset: fromPill ? 0 : origin - items[startIdx].center,
            moved: false,
            index: -1
          };
          pendingCoord = null;
          rail.classList.add('is-tracking');
          renderLensAt(items[startIdx].center, false);
          window.addEventListener('pointermove', onPointerMove, true);
          window.addEventListener('pointerup', finish, true);
          window.addEventListener('pointercancel', finish, true);
        });

        // Prevent parent pull-to-refresh / scroll containers from stealing diagonal drags on mobile WebViews
        rail.addEventListener('touchstart', ev => {
          if (buttons.some(b => !b.offsetWidth || !b.offsetHeight)) return;
          ev.stopPropagation();
        }, { passive: true });
        rail.addEventListener('touchmove', ev => {
          if (!drag) return;
          ev.preventDefault();
          ev.stopPropagation();
        }, { passive: false });

        rail.addEventListener('lostpointercapture', () => {
          // Do not abort drag on spurious WebKit capture loss while window pointerup/move are still live
        });
        window.addEventListener('blur', () => finish(null));
        window.addEventListener('resize', () => finish(null));
        document.addEventListener('visibilitychange', () => { if (document.hidden) finish(null); });
        rail.addEventListener('click', ev => {
          if (!ev.isTrusted || ev.detail === 0) return;
          if (performance.now() < suppressClickUntil) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
          }
        }, true);
      }

      function bindEvents() {
        bindGlassSelector('.lib-tab-btn');
        bindGlassSelector('.stats-tab-btn');
        bindGlassSelector('.dock-nav-btn');
        bindSheetGrips();
        // One delegated listener also covers dynamically rendered buttons. Glass gestures
        // commit via an untrusted click and supply their own feedback at selection time.
        document.addEventListener('click', ev => {
          if (!ev.isTrusted) return;
          if (performance.now() < suppressClickHapticUntil) return;
          const button = ev.target.closest?.('button, [role="button"], .queue-row, .song-row');
          if (!button || button.matches(':disabled, [aria-disabled="true"], .sheet-grip, #btn-diy-haptics')) return;
          if (ev.detail && button.closest('.glass-selector')) return;
          triggerHaptic();
        }, true);
        enforceNativeBridgeVisibility();
        document.querySelectorAll('.dock-nav-btn').forEach((btn) => {
          on(btn, 'click', () => {
            const isLandscapeSideDock = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
            if (state.dockCollapsed && !isLandscapeSideDock) {
              state.dockCollapsed = false;
              syncNativeDockState();
              return;
            }
            if (state.dockCollapsed && isLandscapeSideDock) {
              state.dockCollapsed = false;
              syncNativeDockState();
            }
            switchView(btn.dataset.nav);
          });
        });
        ['library-list-container', 'albums-grid', 'artists-grid', 'playlists-grid', 'stats-scroll-container', 'diy-scroll-container'].forEach((scrollId) => {
          const el = $(scrollId);
          if (!el) return;
          let lastScrollTop = 0;
          let touchStartY = 0;
          const isMainTabView = () => ['library', 'playlists', 'stats', 'diy'].includes(state.activeView);

          on(el, 'touchstart', (e) => {
            if (e.touches && e.touches[0]) {
              touchStartY = e.touches[0].clientY;
            }
          }, { passive: true });

          on(el, 'touchmove', (e) => {
            if (!isMainTabView() || !e.touches || !e.touches[0]) return;
            const dy = e.touches[0].clientY - touchStartY;
            if (dy < -28 && el.scrollTop > 10) {
              if (!state.dockCollapsed) {
                state.dockCollapsed = true;
                syncNativeDockState();
              }
            } else if (dy > 32) {
              if (state.dockCollapsed) {
                state.dockCollapsed = false;
                syncNativeDockState();
              }
            }
          }, { passive: true });

          let scrollRafPending = false;
          on(el, 'scroll', () => {
            if (scrollId !== 'library-list-container' || !libVirtualState.bound) markAndroidFastScrolling();
            if (scrollRafPending) return;
            scrollRafPending = true;
            requestAnimationFrame(() => {
              scrollRafPending = false;
              if (!isMainTabView()) return;
              const st = el.scrollTop;
              if (scrollId === 'library-list-container' || scrollId === 'albums-grid' || scrollId === 'artists-grid') {
                const libView = $('view-library');
                if (libView) {
                  const allowCollapse = !state.multiSelectMode && !state.libCustomEditing;
                  if (allowCollapse && st > 44) {
                    libView.classList.add('is-scrolled');
                  } else if (st < 18 || !allowCollapse) libView.classList.remove('is-scrolled');
                }
              } else if (scrollId === 'playlists-grid') {
                const plView = $('view-playlists');
                if (plView) {
                  if (st > 44) plView.classList.add('is-scrolled');
                  else if (st < 18) plView.classList.remove('is-scrolled');
                }
              } else if (scrollId === 'stats-scroll-container') {
                const statsView = $('view-stats');
                if (statsView) {
                  if (st > 44) statsView.classList.add('is-scrolled');
                  else if (st < 18) statsView.classList.remove('is-scrolled');
                }
              } else if (scrollId === 'diy-scroll-container') {
                const diyView = $('view-diy');
                if (diyView) {
                  if (st > 44) diyView.classList.add('is-scrolled');
                  else if (st < 18) diyView.classList.remove('is-scrolled');
                }
              }
              if (st <= 10) {
                if (state.dockCollapsed) {
                  state.dockCollapsed = false;
                  syncNativeDockState();
                }
              } else if (st - lastScrollTop > 16 && st > 28) {
                if (!state.dockCollapsed) {
                  state.dockCollapsed = true;
                  syncNativeDockState();
                }
              } else if (lastScrollTop - st > 18) {
                if (state.dockCollapsed) {
                  state.dockCollapsed = false;
                  syncNativeDockState();
                }
              }
              lastScrollTop = st;
            });
          }, { passive: true });
        });
          const grpScrollEl = $('group-detail-scroll');
          const grpViewEl = $('view-group-detail');
          if (grpScrollEl && grpViewEl) {
            let grpTicking = false;
            grpScrollEl.addEventListener('scroll', () => {
              if (grpTicking) return;
              grpTicking = true;
              requestAnimationFrame(() => {
                grpTicking = false;
                const st = grpScrollEl.scrollTop;
                if (st > 44) grpViewEl.classList.add('is-scrolled');
                else if (st < 18) grpViewEl.classList.remove('is-scrolled');
              });
            }, { passive: true });
          }
          on('btn-group-back-compact', () => $('btn-group-back')?.click());
          on('btn-group-scroll-top', () => {
            const el = $('group-detail-scroll');
            if (el) el.scrollTo({ top: 0, behavior: 'smooth' });
          });

          const searchScrollEl = $('search-results-container');
          const searchViewEl = $('view-search');
          if (searchScrollEl && searchViewEl) {
            let srchTicking = false;
            searchScrollEl.addEventListener('scroll', () => {
              if (srchTicking) return;
              srchTicking = true;
              requestAnimationFrame(() => {
                srchTicking = false;
                const st = searchScrollEl.scrollTop;
                if (st > 44) searchViewEl.classList.add('is-scrolled');
                else if (st < 18) searchViewEl.classList.remove('is-scrolled');
              });
            }, { passive: true });
          }
          on('btn-search-back-compact', () => $('btn-search-back')?.click());
          on('btn-search-scroll-top', () => {
            const el = $('search-results-container');
            if (el) el.scrollTo({ top: 0, behavior: 'smooth' });
          });
          on('search-input', 'input', () => {
            const lbl = $('search-compact-title');
            const val = ($('search-input')?.value || '').trim();
            if (lbl) lbl.textContent = val ? `搜索 · ${val}` : '搜索';
          });
          on('search-input', 'focus', () => {
            $('view-search')?.classList.remove('is-scrolled');
          });

        // Library Filter Tabs (全部 | 专辑 | 歌手) & Header Multi-Select
        document.querySelectorAll('.lib-tab-btn').forEach((btn) => {
          on(btn, 'click', () => {
            if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
            setLibraryTab(btn.dataset.libTab);
          });
        });
        on('btn-lib-multiselect', () => {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          if (state.multiSelectMode) {
            exitMultiSelectMode(true);
          } else {
            enterMultiSelectMode();
          }
        });
        on('btn-ms-select-all', () => {
          if (state.libTab === 'albums' || state.libTab === 'artists') {
            const items = getActiveGroupList();
            if (state.selectedGroupKeys.size === items.length) {
              state.selectedGroupKeys.clear();
            } else {
              items.forEach((x) => state.selectedGroupKeys.add(x.name));
            }
          } else {
            if (state.selectedTrackIds.size === state.tracks.length) {
              state.selectedTrackIds.clear();
            } else {
              state.tracks.forEach((t) => state.selectedTrackIds.add(t.id));
            }
          }
          state.msDeleteConfirm = false;
          const delBtn = $('btn-ms-delete');
          if (delBtn) delBtn.textContent = '删除';
          syncMultiSelectBar();
          renderActiveLibraryTab();
        });
        on('btn-ms-add-playlist', () => {
          const ids = state.libTab === 'songs' ? [...state.selectedTrackIds] : getTrackIdsFromSelectedGroups();
          if (!ids.length) return showToast(state.libTab === 'songs' ? '请先勾选歌曲' : '请先勾选专辑或歌手');
          openPickPlaylistSheet(ids);
        });
        on('btn-ms-delete', async () => {
          if (state.msDeleting) return;
          const ids = state.libTab === 'songs' ? [...state.selectedTrackIds] : getTrackIdsFromSelectedGroups();
          if (!ids.length) return showToast(state.libTab === 'songs' ? '请先勾选要删除的歌曲' : '请先勾选要删除的专辑或歌手');
          if (!state.msDeleteConfirm) {
            state.msDeleteConfirm = true;
            $('btn-ms-delete').textContent = `确认删(${ids.length}首)`;
            showToast(`再次点击「确认删(${ids.length}首)」将永久移除所选歌曲`);
            return;
          }
          state.msDeleting = true;
          try {
            const deletedCount = await handleBatchDeleteTracks(ids, true);
            exitMultiSelectMode(true);
            renderQueue();
            showToast(`已从曲库删除 ${deletedCount} 首歌曲`);
          } finally {
            state.msDeleting = false;
          }
        });
        on('btn-ms-cancel', () => exitMultiSelectMode(true));
        // iPhone Add Music Sheet Actions
        on('btn-ios-add-files', () => {
          closeAllBottomSheets();
          triggerMusicImport();
        });
        on('btn-ios-scan-docs', async () => {
          closeAllBottomSheets();
          if (isCapacitorNative()) {
            await scanNativeDocumentsFolder(true);
          } else {
            showToast('请将音乐放入「我的 iPhone → FENG MUSIC」并在 iOS App 内扫描');
          }
        });

        // Android Add Music Sheet Actions
        on('btn-android-bind-folder', () => {
          if (hasAndroidFolderBridge() || typeof window.showDirectoryPicker === 'function') {
            triggerFolderImportAction();
          } else {
            closeAllBottomSheets();
            showToast('请在安卓客户端中使用「关联文件夹」');
          }
        });

        // DIY Tools Entry
        on('btn-diy-backup', () => { if (typeof BackupSpace !== 'undefined') BackupSpace.open(); else switchView('backup'); });
        on('btn-diy-library-health', openLibraryHealthSheet);
        on('np-lyric-note-bubble', () => {
          const idx = parseInt($('np-lyric-note-bubble')?.dataset.lyricIdx || '-1', 10);
          openLyricNoteSheet(idx);
        });
        document.querySelectorAll('.lyric-note-mood-btn').forEach((btn) => {
          on(btn, 'click', () => {
            const m = btn.dataset.noteMood || '';
            lyricNoteEditorState.mood = lyricNoteEditorState.mood === m ? '' : m;
            syncLyricNoteMoodButtons();
          });
        });
        on('btn-lyric-note-save', async () => {
          const tid = lyricNoteEditorState.trackId || state.currentTrackId;
          const text = String($('lyric-note-input')?.value || '').trim();
          if (!tid) return;
          if (!text) {
            showToast('请输入批注内容，或点击删除');
            return;
          }
          if (!state.lyricNotes || typeof state.lyricNotes !== 'object') state.lyricNotes = {};
          if (!state.lyricNotes[tid]) state.lyricNotes[tid] = {};
          state.lyricNotes[tid][lyricNoteEditorState.lineKey] = {
            text,
            mood: lyricNoteEditorState.mood || '',
            time: lyricNoteEditorState.time,
            lyricText: lyricNoteEditorState.lyricText,
            updatedAt: Date.now()
          };
          await saveAppState();
          renderLyricsList();
          closeAllBottomSheets();
          showToast('歌词批注已保存');
        });
        on('btn-lyric-note-delete', async () => {
          const tid = lyricNoteEditorState.trackId || state.currentTrackId;
          if (tid && state.lyricNotes?.[tid]) {
            delete state.lyricNotes[tid][lyricNoteEditorState.lineKey];
            if (!Object.keys(state.lyricNotes[tid]).length) delete state.lyricNotes[tid];
          }
          await saveAppState();
          renderLyricsList();
          closeAllBottomSheets();
          showToast('已删除该条歌词批注');
        });
        const noteTrackList = $('lyric-note-track-list');
        if (noteTrackList) {
          on(noteTrackList, 'click', (e) => {
            const card = e.target.closest('[data-note-jump-time]');
            if (!card) return;
            const t = parseFloat(card.dataset.noteJumpTime);
            if (Number.isFinite(t)) {
              const offset = state.lyricOffsets[state.currentTrackId] || 0;
              audio.currentTime = Math.max(0, t - offset);
              syncActiveLyric(true);
              closeAllBottomSheets();
            }
          });
        }
        on('btn-health-rescan', () => {
          renderLibraryHealthSheet();
          showToast('曲库健康体检已刷新');
        });
        on('btn-health-collapse-toggle', async () => {
          state.diy.collapseDuplicates = !state.diy.collapseDuplicates;
          await saveAppState();
          renderLibraryHealthSheet();
          if (state.activeView === 'library') {
            if (state.libViewMode === 'coverflow' && typeof renderCoverFlow === 'function') renderCoverFlow();
            else if (state.libViewMode === 'canvas' && typeof renderCanvas === 'function') renderCanvas();
            else renderLibrary();
          }
          showToast(state.diy.collapseDuplicates ? '已开启同名多版本智能折叠（优先最高音质）' : '已关闭同名多版本折叠');
        });
        on('btn-health-stop', () => {
          if (libraryHealthState.running) {
            libraryHealthState.cancelToken++;
            libraryHealthState.running = false;
            showToast('已停止后台体检任务');
          }
        });
        const healthDupesList = $('health-dupes-list');
        if (healthDupesList) {
          on(healthDupesList, 'click', (e) => {
            const btn = e.target.closest('[data-health-play-id]');
            if (!btn) return;
            const tid = btn.dataset.healthPlayId;
            if (tid) {
              closeAllBottomSheets();
              loadTrack(tid, true);
            }
          });
        }
        on('btn-diy-add-ios', () => openAddMusicSheet('ios'));
        on('btn-diy-add-android', () => openAddMusicSheet('android'));

        on('relink-file-input', 'change', async (e) => {
          await relinkLocalFiles(e.target.files);
          e.target.value = '';
        });

        // File Import Input
        on('file-import-input', 'change', async (e) => {
          await handleFileImport(e.target.files);
          e.target.value = '';
        });

        // Library Header & Unified Action Bar
        const handleLibrarySearchEntry = () => {
          if (hasOnlineSources() && typeof OnlineBridge.handleLibrarySearchEntry === 'function' && OnlineBridge.handleLibrarySearchEntry()) {
            return;
          }
          openScopedSearch(null);
        };
        on('btn-open-search', handleLibrarySearchEntry);
        on('btn-open-search-compact', handleLibrarySearchEntry);
        on('btn-lib-logo-cycle', () => {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          cycleLibraryLogoStyle();
        });
        on('btn-pl-search-compact', () => openScopedSearch(null));
        on('btn-pl-detail-search-compact', () => openScopedSearch(state.activePlaylistId));
        on('btn-pl-detail-search', () => openScopedSearch(state.activePlaylistId));
        on('btn-pl-daily-fortune', () => openDailyFortuneModal(false, state.activePlaylistId));
        // Tab changes, editing and programmatic scrolling all update this class.
        const libraryHeader = $('view-library');
        const syncLibraryFan = () => {
          const compact = libraryHeader.classList.contains('is-scrolled');
          const slot = $(compact ? 'lib-fan-compact-slot' : 'lib-fan-expanded-slot');
          const fan = $('lib-tl-fan');
          if (fan.parentElement !== slot) {
            closeLibraryTopLeftFan();
            slot.appendChild(fan);
          }
        };
        new MutationObserver(syncLibraryFan).observe(libraryHeader, { attributes: true, attributeFilter: ['class'] });
        syncLibraryFan();
        on('btn-lib-scroll-top', () => {
          closeLibraryTopLeftFan();
          const targetId = state.libTab === 'albums' ? 'albums-grid' : state.libTab === 'artists' ? 'artists-grid' : 'library-list-container';
          const box = $(targetId);
          if (box) box.scrollTo({ top: 0, behavior: 'smooth' });
        });
        on('btn-pl-scroll-top', () => {
          const box = $('playlists-grid');
          if (box) box.scrollTo({ top: 0, behavior: 'smooth' });
        });
        on('btn-stats-scroll-top', () => {
          const sc = $('stats-scroll-container');
          if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' });
        });
        on('btn-diy-scroll-top', () => {
          const sc = $('diy-scroll-container');
          if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' });
        });
        on('btn-playlist-back-compact', () => {
          switchView('playlists');
        });
        function markAndroidFastScrolling() {
          if (document.documentElement.classList.contains('is-native-android') ||
              document.body.classList.contains('is-native-android')) markListScrolling();
        }

        const plDetailListEl = $('playlist-detail-tracks');
        if (plDetailListEl) {
          let plScrollRaf = false;
          on(plDetailListEl, 'scroll', () => {
            markAndroidFastScrolling();
            if (plScrollRaf) return;
            plScrollRaf = true;
            requestAnimationFrame(() => {
              plScrollRaf = false;
              const plDetailView = $('view-playlist-detail');
              if (!plDetailView) return;
              const allowCollapse = !state.plMultiSelectMode && !state.plCustomEditing;
              if (allowCollapse && plDetailListEl.scrollTop > 44) plDetailView.classList.add('is-scrolled');
              else if (plDetailListEl.scrollTop < 18 || !allowCollapse) plDetailView.classList.remove('is-scrolled');
            });
          }, { passive: true });
        }
        const groupDetailScrollEl = $('group-detail-scroll');
        if (groupDetailScrollEl) {
          on(groupDetailScrollEl, 'scroll', () => {
            markAndroidFastScrolling();
          }, { passive: true });
        }
        on('btn-lib-tl-menu', (e) => {
          e.stopPropagation();
          const fan = $('lib-tl-fan');
          const trig = $('btn-lib-tl-menu');
          if (!fan) return;
          const willOpen = !fan.classList.contains('is-open');
          if (typeof closeCoverFlowRadialFans === 'function') closeCoverFlowRadialFans();
          fan.classList.toggle('is-open', willOpen);
          libraryHeader.classList.toggle('lib-fan-open', willOpen);
          if (trig) trig.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        });
        on('btn-lib-locate', (e) => {
          e.stopPropagation();
          if (typeof locatePlayingInLibrary === 'function') locatePlayingInLibrary();
        });
        let _libFanDeferredControl = null;
        document.addEventListener('pointerdown', (e) => {
          const fan = $('lib-tl-fan');
          if (!fan || !fan.classList.contains('is-open')) {
            _libFanDeferredControl = null;
            return;
          }
          // These controls close the fan on click. Keep them still between press and release.
          const deferred = e.target && typeof e.target.closest === 'function'
            ? e.target.closest('#btn-lib-logo-cycle, .lib-tab-btn')
            : null;
          if (deferred) {
            _libFanDeferredControl = deferred;
            return;
          }
          _libFanDeferredControl = null;
          if (!fan.contains(e.target)) {
            if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          }
        }, true);
        const closeDeferredFanIfCancelled = (e) => {
          if (!_libFanDeferredControl) return;
          const ctl = _libFanDeferredControl;
          _libFanDeferredControl = null;
          if (e.type === 'pointercancel' || (e.target && !ctl.contains(e.target))) {
            if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          }
        };
        document.addEventListener('pointerup', closeDeferredFanIfCancelled, true);
        document.addEventListener('pointercancel', closeDeferredFanIfCancelled, true);
        on('btn-daily-fortune', () => {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          openDailyFortuneModal(false, null);
        });
        on('btn-lib-sort', () => {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          openSortSheet('library');
        });
        on('btn-pl-sort', () => openSortSheet('playlist'));
        on('btn-lib-order-done', () => {
          state.libCustomEditing = false;
          syncMultiSelectBar();
          renderActiveLibraryTab();
          showToast('已锁定自定义排列顺序');
        });
        on('btn-pl-order-done', () => {
          state.plCustomEditing = false;
          if (state.activePlaylistId) openPlaylistDetail(state.activePlaylistId);
          showToast('已锁定自定义歌单顺序');
        });
        document.querySelectorAll('.sort-opt-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const mode = btn.dataset.sortOpt || 'default';
            const modeNames = { default: '默认添加', title: '歌曲名称', artist: '歌手名称', album: '专辑名称', custom: '自定义排列' };
            if (state.sortSheetContext === 'playlist') {
              const pl = findPlaylistById(state.activePlaylistId);
              if (pl) {
                pl.sortMode = mode;
                state.plCustomEditing = mode === 'custom';
                await saveAppState();
                closeAllBottomSheets();
                openPlaylistDetail(pl.id);
                showToast(mode === 'custom' ? '已进入歌单自定义排列，点 ↑ ↓ 调整顺序' : `歌单已按「${modeNames[mode]}」排列`);
              }
            } else if (state.sortSheetContext === 'albums' || state.sortSheetContext === 'artists') {
              const optToGroup = { default: 'az', title: 'za', artist: 'count', custom: 'custom' };
              const groupNames = { az: '首字母 A-Z', za: '首字母 Z-A', count: '歌曲数最多', custom: '自定义排列' };
              const gMode = optToGroup[mode] || 'az';
              const isAlb = state.sortSheetContext === 'albums';
              if (isAlb) state.albumSortMode = gMode;
              else state.artistSortMode = gMode;
              state.libCustomEditing = gMode === 'custom';
              if (state.libCustomEditing && (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow')) {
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
              await saveAppState();
              closeAllBottomSheets();
              renderActiveLibraryTab();
              showToast(
                gMode === 'custom'
                  ? `已进入${isAlb ? '专辑' : '歌手'}自定义排列，点 ↑ ↓ 调整顺序`
                  : `${isAlb ? '专辑' : '歌手'}已按「${groupNames[gMode]}」排列`
              );
            } else {
              if (mode === 'custom' && hasOnlineSources() && state.musicSource === 'aggregate') {
                closeAllBottomSheets();
                showToast('聚合曲库不支持自定义拖拽排序，请切换至分源模式');
                return;
              }
              state.sortMode = mode;
              if (hasOnlineSources()) state.aggVisibleCount = 150;
              if (mode === 'custom') ensureCustomTrackOrder();
              state.libCustomEditing = mode === 'custom';
              if (state.libCustomEditing && (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow')) {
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
              await saveAppState();
              closeAllBottomSheets();
              renderLibrary();
              showToast(mode === 'custom' ? '已进入曲库自定义排列，点 ↑ ↓ 调整顺序' : `曲库已按「${modeNames[mode]}」排列`);
            }
          });
        });
        document.querySelectorAll('.stats-tab-btn').forEach((btn) => {
          on(btn, 'click', () => setStatsTab(btn.dataset.statsTab));
        });

        // Group Detail (Album / Artist)
        on('btn-group-back', () => {
          switchView(state.groupReturnView || 'library');
        });
        on('btn-group-play-all', async () => {
          if (!state.activeGroup) return;
          const matched = state.tracks
            .map(getTrackDisplay)
            .filter((t) => (state.activeGroup.type === 'album' ? t.album === state.activeGroup.name : t.artist === state.activeGroup.name));
          if (!matched.length) return;
          const firstId = setPlaybackQueue(
            matched.map((t) => t.id),
            { type: state.activeGroup.type === 'album' ? 'album' : 'artist', id: state.activeGroup.name, label: state.activeGroup.name },
            { currentId: matched[0].id }
          );
          await loadTrack(firstId, true);
          saveAppState();
        });

        // Playlists & Playlist Detail
        on('btn-new-playlist', () => openPlaylistNameModal('create', null));
        on('btn-playlist-back', () => {
          switchView('playlists');
        });
        on('btn-playlist-play-all', async () => {
          const pl = findPlaylistById(state.activePlaylistId);
          if (!pl) return;
          const validIds = (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
          if (!validIds.length) return showToast('歌单内暂无可播放歌曲');
          const firstId = setPlaybackQueue(validIds, { type: 'playlist', id: pl.id, label: pl.name || '歌单' }, { playMode: 'loop' });
          await loadTrack(firstId, true);
          saveAppState();
          showToast(`已顺序播放歌单「${pl.name}」`);
        });
        on('btn-playlist-shuffle-all', async () => {
          const pl = findPlaylistById(state.activePlaylistId);
          if (!pl) return;
          const validIds = (pl.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
          if (!validIds.length) return showToast('歌单内暂无可播放歌曲');
          const firstId = setPlaybackQueue(validIds, { type: 'playlist', id: pl.id, label: pl.name || '歌单' }, { startShuffled: true });
          await loadTrack(firstId, true);
          saveAppState();
          showToast(`随心漫步：${getTrackDisplay(state.tracks.find((t) => t.id === firstId))?.title || pl.name}`);
        });
        on('btn-playlist-multiselect', () => {
          if (state.plMultiSelectMode) {
            exitPlaylistMultiSelectMode(true);
          } else {
            enterPlaylistMultiSelectMode();
          }
        });
        on('btn-pl-ms-select-all', () => {
          const pl = findPlaylistById(state.activePlaylistId);
          const validIds = (pl?.trackIds || []).filter((id) => state.tracks.some((t) => t.id === id));
          if (state.plSelectedTrackIds.size === validIds.length) {
            state.plSelectedTrackIds.clear();
          } else {
            validIds.forEach((id) => state.plSelectedTrackIds.add(id));
          }
          openPlaylistDetail(state.activePlaylistId);
        });
        on('btn-pl-ms-add-playlist', () => {
          const ids = [...state.plSelectedTrackIds];
          if (!ids.length) return showToast('请先勾选歌曲');
          openPickPlaylistSheet(ids);
        });
        on('btn-pl-ms-remove', async () => {
          const pl = findPlaylistById(state.activePlaylistId);
          const ids = [...state.plSelectedTrackIds];
          if (!pl || !ids.length) return showToast('请先勾选要移出的歌曲');
          const removeSet = new Set(ids);
          pl.trackIds = (pl.trackIds || []).filter((id) => !removeSet.has(id));
          await saveAppState();
          exitPlaylistMultiSelectMode(true);
          showToast(`已从歌单移出 ${ids.length} 首歌曲`);
        });
        on('btn-pl-ms-cancel', () => exitPlaylistMultiSelectMode(true));
        on('btn-playlist-add-songs', () => {
          const pl = findPlaylistById(state.activePlaylistId);
          if (!pl) return;
          if (!state.tracks.length) return showToast('曲库为空，请先导入音乐');
          const list = $('select-songs-list');
          const existingSet = new Set(pl.trackIds || []);
          list.innerHTML = getSortedTracks()
            .map(
              (t) => `
              <label class="flex items-center gap-3 p-2.5 rounded-2xl hover:bg-white/10 active:bg-white/12 cursor-pointer transition">
                <input type="checkbox" value="${t.id}" ${existingSet.has(t.id) ? 'checked' : ''} class="sr-only peer" />
                <span class="glass-check-ring">
                  <svg class="w-3.5 h-3.5 transition-all duration-150" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                </span>
                <img src="${t.cover}" alt="" loading="lazy" decoding="async" class="w-10 h-10 rounded-xl object-cover bg-white/10 border border-white/15 shrink-0" />
                <div class="min-w-0 flex-1">
                  <div class="text-xs font-semibold text-white truncate">${escapeHtml(t.title)}</div>
                  <div class="text-[11px] text-white/55 truncate">${escapeHtml(t.artist)}</div>
                </div>
              </label>`
            )
            .join('');
          openCenteredModal('modal-select-songs');
        });
        on('btn-select-songs-cancel', closeAllBottomSheets);
        on('btn-select-songs-confirm', async () => {
          const pl = findPlaylistById(state.activePlaylistId);
          if (!pl) return;
          const checked = [...$('select-songs-list').querySelectorAll('input[type="checkbox"]:checked')].map((cb) => cb.value);
          pl.trackIds = checked;
          await saveAppState();
          closeAllBottomSheets();
          openPlaylistDetail(pl.id);
          showToast(`歌单已更新（共 ${checked.length} 首）`);
        });

        // Create / Rename Playlist Modal
        on('btn-playlist-name-close', closeAllBottomSheets);
        on('btn-playlist-name-cancel', closeAllBottomSheets);
        on('btn-playlist-name-submit', submitPlaylistNameModal);
        on('input-playlist-name', 'keydown', (e) => {
          if (e.key === 'Enter') submitPlaylistNameModal();
        });

        // Dedicated Search View
        on('btn-search-back', () => switchView(state.searchReturnView || 'library'));
        on('search-input', 'input', (e) => renderSearchResults(e.target.value));
        on('btn-search-clear', () => {
          $('search-input').value = '';
          renderSearchResults('');
          $('search-input').focus();
        });

        // Mini-Player Dock Controls
        on('mini-player-bar', (e) => {
          if (e.target.closest('button')) return;
          openNowPlaying();
        });
        on('btn-mini-play', (e) => {
          e.stopPropagation();
          togglePlayPause();
        });
        on('btn-mini-next', (e) => {
          e.stopPropagation();
          playNext(true);
        });
        on('btn-mini-queue', (e) => {
          e.stopPropagation();
          openBottomSheet('sheet-queue');
          renderQueue({ scrollToCurrent: true, force: true });
        });

        // Now Playing Modal Controls & Top-Left Liquid Glass 4-Action Fan Menu
        on('btn-np-tl-menu', (e) => {
          e.stopPropagation();
          const fan = $('np-tl-fan');
          const trig = $('btn-np-tl-menu');
          if (!fan) return;
          const nextOpen = !fan.classList.contains('is-open');
          fan.classList.toggle('is-open', nextOpen);
          if (trig) trig.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        });
        if (nowPlayingModal) {
          nowPlayingModal.addEventListener('click', (e) => {
            const fan = $('np-tl-fan');
            if (fan && fan.classList.contains('is-open') && !fan.contains(e.target)) {
              closeNpTopLeftFan();
            }
          });
        }
        on('btn-np-collapse', (e) => {
          e.stopPropagation();
          closeNpTopLeftFan();
          closeNowPlaying();
        });
        on('np-mini-lyric-box', () => {
          closeNpTopLeftFan();
          setNowPlayingTab('lyrics', 'from-right');
        });
        on('btn-np-settings', () => {
          closeNpTopLeftFan();
          openBottomSheet('sheet-np-settings');
        });
        on('btn-np-quick-playlist', () => {
          if (!state.currentTrackId) return showToast('当前未在播放歌曲');
          openPickPlaylistSheet(state.currentTrackId);
        });
        on('btn-np-play', togglePlayPause);
        on('btn-np-prev', playPrev);
        on('btn-np-next', () => playNext(true));
        on('btn-np-queue', () => {
          openBottomSheet('sheet-queue');
          renderQueue({ scrollToCurrent: true, force: true });
        });
        on('btn-np-mode', () => {
          const order = ['loop', 'one', 'shuffle'];
          const names = { loop: '列表循环', one: '单曲循环', shuffle: '随机循环' };
          state.playMode = order[(order.indexOf(state.playMode) + 1) % order.length];
          if (state.playMode === 'shuffle' && state.queue.length > 1) {
            // Fresh smart shuffle starting from current track so next tracks are immediately ready & artist-spaced
            const curId = state.currentTrackId;
            const prevArtist = curId ? getTrackArtistKey(curId) : '';
            state.shuffleBagPlayed = curId ? [curId] : [];
            state.shuffleBag = smartShuffleIds(state.queue.filter((id) => id !== curId), curId ? [curId] : [], prevArtist);
            state.shuffleBagSignature = state.queue.join(',');
          }
          updatePlayModeButton();
          renderQueue();
          saveAppState();
          showToast(`播放模式：${names[state.playMode]}`);
        });

        // Unified Now Playing Gesture Controller:
        // - Horizontal swipe anywhere in Now Playing switches Cover <-> Lyrics (replaces legacy prev/next swipe)
        // - Vertical swipe down on cover zone dismisses Now Playing
        let npSwipeStartX = 0;
        let npSwipeStartY = 0;
        let npSwipeStartTs = 0;
        let npSwipeAxis = '';
        let npSwipeInCoverZone = false;
        let npSwipeBlocked = false;

        const resetNpSwipeTransform = (animate = true) => {
          const panel = currentNpTabName === 'lyrics' ? $('np-panel-lyrics') : $('np-panel-cover');
          if (!panel) return;
          if (animate && panel.style.transform) {
            panel.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease';
            panel.style.transform = 'translate3d(0, 0, 0)';
            panel.style.opacity = '1';
            setTimeout(() => {
              panel.style.transition = '';
              panel.style.transform = '';
              panel.style.opacity = '';
            }, 230);
          } else {
            panel.style.transition = '';
            panel.style.transform = '';
            panel.style.opacity = '';
          }
        };

        on('now-playing-modal', 'touchstart', (e) => {
          if (!e.touches || e.touches.length !== 1) { npSwipeBlocked = true; return; }
          if (hasOpenSheetOrModal()) { npSwipeBlocked = true; return; }
          const target = e.target;
          if (target && target.closest && target.closest('#np-progress-wrap, input[type="range"]')) {
            npSwipeBlocked = true;
            return;
          }
          npSwipeBlocked = false;
          npSwipeAxis = '';
          npSwipeStartX = e.touches[0].clientX;
          npSwipeStartY = e.touches[0].clientY;
          npSwipeStartTs = performance.now();
          npSwipeInCoverZone = Boolean(target && target.closest && target.closest('#np-cover-swipe-zone'));
        }, { passive: true });

        on('now-playing-modal', 'touchmove', (e) => {
          if (npSwipeBlocked || !e.touches || e.touches.length !== 1) return;
          if (window._npVinylScratching) {
            npSwipeBlocked = true;
            resetNpSwipeTransform(false);
            return;
          }
          const dx = e.touches[0].clientX - npSwipeStartX;
          const dy = e.touches[0].clientY - npSwipeStartY;
          if (!npSwipeAxis) {
            if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
            if (Math.abs(dx) > Math.abs(dy) * 1.25) {
              npSwipeAxis = 'h';
            } else {
              npSwipeAxis = 'v';
              return;
            }
          }
          if (npSwipeAxis !== 'h') return;
          const isStageActive = document.documentElement.classList.contains('np-stage-active');
          if (isStageActive) return;
          const panel = currentNpTabName === 'lyrics' ? $('np-panel-lyrics') : $('np-panel-cover');
          if (!panel) return;
          // Valid direction: Cover swiping left (dx < 0) -> Lyrics; Lyrics swiping right (dx > 0) -> Cover
          const validDir = (currentNpTabName === 'cover' && dx < 0) || (currentNpTabName === 'lyrics' && dx > 0);
          const damp = validDir ? 0.34 : 0.12;
          const tx = Math.max(-108, Math.min(108, dx * damp));
          panel.style.transition = 'none';
          panel.style.transform = `translate3d(${tx.toFixed(1)}px, 0, 0)`;
          if (validDir) {
            panel.style.opacity = String(Math.max(0.55, 1 - Math.abs(tx) / 260));
          }
        }, { passive: true });

        on('now-playing-modal', 'touchend', (e) => {
          if (npSwipeBlocked || !e.changedTouches || !e.changedTouches.length) {
            npSwipeBlocked = false;
            npSwipeAxis = '';
            return;
          }
          const dx = e.changedTouches[0].clientX - npSwipeStartX;
          const dy = e.changedTouches[0].clientY - npSwipeStartY;
          const dt = Math.max(1, performance.now() - npSwipeStartTs);
          const wasAxis = npSwipeAxis;
          const inCoverZone = npSwipeInCoverZone;
          npSwipeAxis = '';
          npSwipeInCoverZone = false;

          if (window._npVinylScratching) {
            resetNpSwipeTransform(false);
            return;
          }

          if (wasAxis === 'h' || (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3)) {
            const fastFlick = dt < 240 && Math.abs(dx) > 30;
            if (currentNpTabName === 'cover' && (dx < -48 || (fastFlick && dx < 0))) {
              setNowPlayingTab('lyrics', 'from-right');
              return;
            }
            if (currentNpTabName === 'lyrics' && (dx > 48 || (fastFlick && dx > 0))) {
              setNowPlayingTab('cover', 'from-left');
              return;
            }
            resetNpSwipeTransform(true);
            return;
          }

          resetNpSwipeTransform(false);
          if (inCoverZone && currentNpTabName === 'cover' && dy > 95 && Math.abs(dy) > Math.abs(dx) * 1.25) {
            closeNowPlaying();
          }
        }, { passive: true });

        on('now-playing-modal', 'touchcancel', () => {
          npSwipeBlocked = false;
          npSwipeAxis = '';
          npSwipeInCoverZone = false;
          resetNpSwipeTransform(true);
        }, { passive: true });

        // Lyrics View Personalized Style Switcher (in Now Playing Settings Sheet)
        document.querySelectorAll('.lyric-style-opt-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.lyricStyle = btn.dataset.lyricStyle;
            applyLyricStyleUI();
            state.activeLyricIdx = -1;
            syncActiveLyric(true);
            await saveAppState();
            showToast(`歌词动效已切换为：${btn.textContent.trim()}`);
          });
        });

        on('btn-np-lyric-stagger', async () => {
          state.diy.lyricStagger = !state.diy.lyricStagger;
          applyLyricStyleUI();
          syncActiveLyric(true);
          await saveAppState();
          showToast(state.diy.lyricStagger ? '已开启歌词交错滚动' : '已关闭歌词交错滚动');
        });
        on('btn-np-lyric-3d', async () => {
          state.diy.lyric3d = !state.diy.lyric3d;
          applyLyricStyleUI();
          syncActiveLyric(true);
          await saveAppState();
          showToast(state.diy.lyric3d ? '已开启立体歌词效果' : '已关闭立体歌词效果');
        });
        on('btn-np-island-lyrics', async () => {
          if (!hasNativeAudioBridge()) {
            showToast('灵动岛实时歌词仅支持 iOS 客户端');
            return;
          }
          state.diy.islandLyrics = state.diy.islandLyrics === false;
          applyLyricStyleUI();
          await saveAppState();
          try {
            window.webkit.messageHandlers.fengAudio.postMessage({
              action: 'setIslandLyrics',
              enabled: state.diy.islandLyrics !== false
            });
          } catch {}
          showToast(state.diy.islandLyrics !== false ? '已开启系统灵动岛实时歌词' : '已关闭系统灵动岛实时歌词');
        });
        on('btn-np-pip-lyrics', async () => {
          if (!hasNativeAudioBridge()) {
            showToast('画中画悬浮歌词仅支持 iOS 客户端');
            return;
          }
          state.diy.pipLyrics = !state.diy.pipLyrics;
          applyLyricStyleUI();
          await saveAppState();
          try {
            window.webkit.messageHandlers.fengAudio.postMessage({
              action: 'setPipLyrics',
              enabled: Boolean(state.diy.pipLyrics),
              startNow: Boolean(state.diy.pipLyrics)
            });
          } catch {}
          showToast(state.diy.pipLyrics ? '已开启画中画悬浮歌词，返回桌面自动悬浮' : '已关闭画中画悬浮歌词');
        });
        on('btn-np-android-overlay-lyrics', async () => {
          if (!hasAndroidAudioBridge()) {
            showToast('桌面悬浮歌词仅支持 Android 客户端');
            return;
          }
          state.diy.androidOverlayLyrics = !state.diy.androidOverlayLyrics;
          applyLyricStyleUI();
          await saveAppState();
          postNativeAudioMessage({
            action: 'setAndroidOverlayLyrics',
            enabled: Boolean(state.diy.androidOverlayLyrics)
          });
          if (state.diy.androidOverlayLyrics) pushNativeLyricsToBridge();
          showToast(state.diy.androidOverlayLyrics ? '已开启 Android 桌面悬浮歌词（可拖动 / 双击关闭）' : '已关闭 Android 桌面悬浮歌词');
        });
        on('lyric-offset-slider', 'input', (e) => {
          const val = Math.round(parseFloat(e.target.value) * 10) / 10;
          syncLyricOffsetSliderUI(val);
          if (!state.currentTrackId) return;
          state.lyricOffsets[state.currentTrackId] = val;
          syncActiveLyric(true);
        });
        on('lyric-offset-slider', 'change', async (e) => {
          if (!state.currentTrackId) return;
          const val = Math.round(parseFloat(e.target.value) * 10) / 10;
          state.lyricOffsets[state.currentTrackId] = val;
          pushNativeLyricsToBridge();
          await saveAppState();
        });
        on('btn-lyric-offset-reset', async () => {
          syncLyricOffsetSliderUI(0);
          if (!state.currentTrackId) return;
          state.lyricOffsets[state.currentTrackId] = 0;
          pushNativeLyricsToBridge();
          syncActiveLyric(true);
          await saveAppState();
          showToast('歌词时间轴已重置为 0.0s');
        });
        on('btn-lyric-poster', (e) => {
          e.stopPropagation();
          closeNpTopLeftFan();
          generateLyricPoster(state.posterTheme);
        });

        // Manual scroll unblurs lyrics temporarily
        const lyricsContainer = $('lyrics-scroll-container');
        on(lyricsContainer, 'touchstart', () => {
          state.lyricsUserScrolling = true;
          lyricsContainer.classList.add('lyrics-unblurred');
          clearTimeout(state.lyricsScrollTimer);
        }, { passive: true });
        on(lyricsContainer, 'touchend', () => {
          clearTimeout(state.lyricsScrollTimer);
          state.lyricsScrollTimer = setTimeout(() => {
            state.lyricsUserScrolling = false;
            lyricsContainer.classList.remove('lyrics-unblurred');
          }, 3200);
        });

        // Progress Slider & Audio Time Events
        const progressSlider = $('np-progress-slider');
        const progressWrap = $('np-progress-wrap');
        const syncMiniRimPath = () => {
          const bar = $('mini-player-bar');
          const track = $('mini-progress-track');
          const glow = $('mini-progress-glow');
          const fill = $('mini-progress-fill');
          const tip = $('mini-progress-tip');
          if (!bar || !track || !fill) return;
          const w = bar.clientWidth;
          const h = bar.clientHeight;
          if (w < 60 || h < 20) return;
          const inset = 2;
          const r = Math.min(26, Math.floor(h / 2) - 1);
          const arcR = Math.max(4, r - inset);
          const d = `M ${inset},${r} A ${arcR},${arcR} 0 0 1 ${r},${inset} L ${w - r},${inset} A ${arcR},${arcR} 0 0 1 ${w - inset},${r}`;
          if (fill.getAttribute('d') === d && Number(fill.dataset.totalLen) > 0) return;
          track.setAttribute('d', d);
          if (glow) glow.setAttribute('d', d);
          fill.setAttribute('d', d);
          const len = fill.getTotalLength();
          fill.dataset.totalLen = String(len);
          fill.style.strokeDasharray = `${len}`;
          if (glow) glow.style.strokeDasharray = `${len}`;
          const curPct = parseFloat(fill.dataset.pct || '0');
          const drawn = len * (curPct / 100);
          const offset = len - drawn;
          const visible = curPct > 0.2;
          fill.style.strokeDashoffset = `${offset}`;
          if (glow) glow.style.strokeDashoffset = `${offset}`;
          if (tip && typeof fill.getPointAtLength === 'function') {
            if (visible && len > 0) {
              const pt = fill.getPointAtLength(Math.min(len, Math.max(0, drawn)));
              tip.setAttribute('cx', pt.x.toFixed(1));
              tip.setAttribute('cy', pt.y.toFixed(1));
              tip.style.opacity = '1';
            } else {
              tip.style.opacity = '0';
            }
          }
        };
        syncMiniRimPath();
        window.addEventListener('resize', syncMiniRimPath);
        window.addEventListener('orientationchange', () => {
          setTimeout(syncMiniRimPath, 140);
          setTimeout(syncMiniRimPath, 340);
        });
        if (typeof ResizeObserver === 'function' && $('mini-player-bar')) {
          new ResizeObserver(syncMiniRimPath).observe($('mini-player-bar'));
        }
        const miniWrapEl = $('mini-player-wrapper');
        // ResizeObserver already follows animated changes to the bar's dimensions.
        if (miniWrapEl && typeof ResizeObserver !== 'function') {
          let miniRimRaf = 0;
          const pumpMiniRim = () => {
            syncMiniRimPath();
            if (miniRimRaf) miniRimRaf = requestAnimationFrame(pumpMiniRim);
          };
          miniWrapEl.addEventListener('transitionstart', () => {
            if (!miniRimRaf) miniRimRaf = requestAnimationFrame(pumpMiniRim);
          });
          miniWrapEl.addEventListener('transitionend', () => {
            if (miniRimRaf) {
              cancelAnimationFrame(miniRimRaf);
              miniRimRaf = 0;
            }
            syncMiniRimPath();
          });
          miniWrapEl.addEventListener('transitioncancel', () => {
            if (miniRimRaf) {
              cancelAnimationFrame(miniRimRaf);
              miniRimRaf = 0;
            }
            syncMiniRimPath();
          });
        }

        const setProgressVisual = (pct, secText = null) => {
          const clamped = Math.max(0, Math.min(100, pct));
          const npOpen = isNowPlayingOpen();
          const stageOpen = document.documentElement.classList.contains('np-stage-active');
          const inCanvasOrCf = state.activeView === 'library' && (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow');
          const docEl = document.documentElement;
          const isLandscapeShort = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
          const miniHiddenByLandscapeCollapse = isLandscapeShort && docEl.classList.contains('dock-collapsed');
          const miniHiddenByOverlay = docEl.classList.contains('canvas-immersive') || docEl.classList.contains('multiselect-active');
          if (!npOpen && (inCanvasOrCf || miniHiddenByLandscapeCollapse)) {
            updateCanvasTransportProgress(clamped);
          }
          // Skip SVG path & getPointAtLength() layout work whenever the mini-player bar is hidden!
          const miniVisible = (!npOpen && !inCanvasOrCf && !miniHiddenByLandscapeCollapse && !miniHiddenByOverlay);
          if (miniVisible) {
            const miniFill = $('mini-progress-fill');
            const miniGlow = $('mini-progress-glow');
            const miniTip = $('mini-progress-tip');
            if (miniFill) {
              miniFill.dataset.pct = String(clamped);
              let len = parseFloat(miniFill.dataset.totalLen || '0');
              if (!len) {
                syncMiniRimPath();
                len = parseFloat(miniFill.dataset.totalLen || '0');
              }
              if (len > 0) {
                const drawn = len * (clamped / 100);
                const offset = len - drawn;
                const visible = clamped > 0.2;
                miniFill.style.strokeDasharray = `${len}`;
                miniFill.style.strokeDashoffset = `${offset}`;
                miniFill.style.opacity = visible ? '1' : '0';
                if (miniGlow) {
                  miniGlow.style.strokeDasharray = `${len}`;
                  miniGlow.style.strokeDashoffset = `${offset}`;
                  miniGlow.style.opacity = visible ? '0.62' : '0';
                }
                if (miniTip && typeof miniFill.getPointAtLength === 'function') {
                  if (visible) {
                    const pt = miniFill.getPointAtLength(Math.min(len, Math.max(0, drawn)));
                    miniTip.setAttribute('cx', pt.x.toFixed(1));
                    miniTip.setAttribute('cy', pt.y.toFixed(1));
                    miniTip.style.opacity = '1';
                  } else {
                    miniTip.style.opacity = '0';
                  }
                }
              }
            }
          }
          if (npOpen) {
            $('np-progress-fill').style.width = `${clamped}%`;
            $('np-progress-thumb').style.left = `${clamped}%`;
            $('np-seek-tooltip').style.left = `${clamped}%`;
            if (secText !== null && $('np-seek-tooltip').textContent !== secText) $('np-seek-tooltip').textContent = secText;
          }
          if (stageOpen) {
            const stFill = $('stage-progress-fill');
            const stThumb = $('stage-progress-thumb');
            const stTip = $('stage-seek-tooltip');
            if (stFill) stFill.style.width = `${clamped}%`;
            if (stThumb) stThumb.style.left = `${clamped}%`;
            if (stTip) {
              stTip.style.left = `${clamped}%`;
              if (secText !== null && stTip.textContent !== secText) stTip.textContent = secText;
            }
          }
        };
        window.__fengSyncProgressVisualNow = () => {
          const cur = audio.currentTime || 0;
          const dur = audio.duration || 0;
          const pct = dur > 0 ? (cur / dur) * 100 : 0;
          const curFmt = formatTime(cur);
          const durFmt = dur > 0 ? formatTime(dur) : ($('np-time-duration')?.textContent || '00:00');
          $('np-time-current').textContent = curFmt;
          if (dur > 0) $('np-time-duration').textContent = durFmt;
          const stCur = $('stage-time-current');
          if (stCur) stCur.textContent = curFmt;
          const stDur = $('stage-time-duration');
          if (stDur) stDur.textContent = durFmt;
          const sliderVal = dur > 0 ? Math.round(pct * 10) : 0;
          $('np-progress-slider').value = sliderVal;
          if ($('stage-progress-slider')) $('stage-progress-slider').value = sliderVal;
          setProgressVisual(pct, curFmt);
        };
        const stageProgressWrap = $('stage-progress-wrap');
        const stageProgressSlider = $('stage-progress-slider');
        const beginSeek = () => {
          state.isSeeking = true;
          if (progressWrap) progressWrap.classList.add('is-seeking');
          if (stageProgressWrap) stageProgressWrap.classList.add('is-seeking');
          if (typeof resetStageIdleTimer === 'function') resetStageIdleTimer();
        };
        const endSeek = () => {
          state.isSeeking = false;
          if (progressWrap) progressWrap.classList.remove('is-seeking');
          if (stageProgressWrap) stageProgressWrap.classList.remove('is-seeking');
          if (typeof resetStageIdleTimer === 'function') resetStageIdleTimer();
        };
        const handleSeekInput = (e) => {
          if (typeof resetStageIdleTimer === 'function') resetStageIdleTimer();
          const rawVal = Number(e.target.value);
          const pct = rawVal / 1000;
          if (progressSlider && e.target !== progressSlider) progressSlider.value = rawVal;
          if (stageProgressSlider && e.target !== stageProgressSlider) stageProgressSlider.value = rawVal;
          if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
            setProgressVisual(pct * 100, '00:00');
            return;
          }
          const targetSec = pct * audio.duration;
          const formatted = formatTime(targetSec);
          $('np-time-current').textContent = formatted;
          const stCur = $('stage-time-current');
          if (stCur) stCur.textContent = formatted;
          setProgressVisual(pct * 100, formatted);
          audio.currentTime = targetSec;
          syncActiveLyric(true);
        };

        [progressSlider, stageProgressSlider].forEach((sl) => {
          if (!sl) return;
          on(sl, 'pointerdown', beginSeek);
          on(sl, 'touchstart', beginSeek, { passive: true });
          on(sl, 'pointerup', endSeek);
          on(sl, 'touchend', endSeek);
          on(sl, 'pointercancel', endSeek);
          on(sl, 'change', endSeek);
          on(sl, 'input', handleSeekInput);
        });

        let lastStatTick = 0;
        let lastStatSaveTick = 0;
        let _lastCurFmt = '';
        let _lastDurFmt = '';
        audio.addEventListener('timeupdate', () => {
          const cur = audio.currentTime || 0;
          const dur = audio.duration || 0;
          const npOpen = isNowPlayingOpen();
          const stageOpen = document.documentElement.classList.contains('np-stage-active');
          if (stageOpen) {
            const durFmt = dur > 0 ? formatTime(dur) : ($('np-time-duration')?.textContent || '00:00');
            if (durFmt !== _lastDurFmt) {
              _lastDurFmt = durFmt;
              const stDur = $('stage-time-duration');
              if (stDur) stDur.textContent = durFmt;
            }
          }
          if (!state.isSeeking) {
            const curFmt = formatTime(cur);
            const timeChanged = curFmt !== _lastCurFmt;
            if (timeChanged) _lastCurFmt = curFmt;
            if (npOpen && timeChanged) $('np-time-current').textContent = curFmt;
            if (stageOpen && timeChanged) {
              const stCur = $('stage-time-current');
              if (stCur) stCur.textContent = curFmt;
            }
            if (dur > 0) {
              const pct = (cur / dur) * 100;
              const sliderVal = Math.round(pct * 10);
              setProgressVisual(pct, curFmt);
              if (npOpen) $('np-progress-slider').value = sliderVal;
              if (stageOpen && stageProgressSlider) stageProgressSlider.value = sliderVal;
            } else {
              setProgressVisual(0, '00:00');
              if (npOpen) $('np-progress-slider').value = 0;
              if (stageOpen && stageProgressSlider) stageProgressSlider.value = 0;
            }
          }
          syncActiveLyric(false);
          sampleTrackLoudness(cur, dur);
          syncAndroidWidgetState(false);
          if (
            !hasNativeAudioBridge() &&
            state.isPlaying &&
            state.audioFx.fadeEnabled &&
            state.audioFx.fadeSecs > 0 &&
            state.playMode !== 'one' &&
            state.queue.length > 1 &&
            !audioFxRuntime.fadeOutTriggered &&
            dur > state.audioFx.fadeSecs * 2 + 2 &&
            dur - cur <= state.audioFx.fadeSecs &&
            dur - cur > 0.1
          ) {
            audioFxRuntime.fadeOutTriggered = true;
            audioFxRuntime.crossFadeFactor = 0;
            applyMasterGain(Math.max(0.15, dur - cur));
          }

          const now = Date.now();
          if (state.isPlaying && now - lastStatTick >= 5000) {
            lastStatTick = now;
            state.stats.totalSeconds = (state.stats.totalSeconds || 0) + 5;
            if (!state.stats.dailySeconds || typeof state.stats.dailySeconds !== 'object') {
              state.stats.dailySeconds = {};
            }
            const dk = toLocalDateKey(now);
            state.stats.dailySeconds[dk] = (state.stats.dailySeconds[dk] || 0) + 5;
            if (now - lastStatSaveTick >= 15000) {
              lastStatSaveTick = now;
              saveAppState();
            }
          }
        });

        audio.addEventListener('ended', async () => {
          if (state.sleepStopAfterTrack) {
            state.sleepStopAfterTrack = false;
            state.isPlaying = false;
            $('sleep-timer-status').textContent = '未开启';
            $('np-sleep-badge').classList.add('hidden');
            updatePlayStateUI();
            showToast('本首已播完，睡眠定时已暂停播放');
            return;
          }
          await playNext(false);
        });

        audio.addEventListener('error', () => {
          if (hasNativeAudioBridge() || !state.currentTrackId || !audio.src) return;
          const curRaw = state.tracks.find((t) => t.id === state.currentTrackId);
          handlePlaybackFailure(curRaw);
        });

        audio.addEventListener('play', () => {
          state.isPlaying = true;
          if (audioFxRuntime.sleepFadeFactor < 1 && !state.sleepTimerEnd) {
            audioFxRuntime.sleepFadeFactor = 1;
            applyMasterGain(0.15);
          }
          updatePlayStateUI();
          if (!hasNativeAudioBridge() && !nativeAudioState.active && 'mediaSession' in navigator) {
            try { navigator.mediaSession.playbackState = 'playing'; } catch {}
            syncMediaSessionHandlers();
            syncMediaSessionPosition();
          }
        });
        audio.addEventListener('playing', () => {
          if (!hasNativeAudioBridge() && !nativeAudioState.active) {
            state.consecutivePlayFailures = 0;
          }
          state.isPlaying = true;
          updatePlayStateUI();
          if (!hasNativeAudioBridge() && !nativeAudioState.active && 'mediaSession' in navigator) {
            try { navigator.mediaSession.playbackState = 'playing'; } catch {}
            syncMediaSessionHandlers();
            syncMediaSessionPosition();
          }
        });
        audio.addEventListener('pause', () => {
          state.isPlaying = false;
          updatePlayStateUI();
          if (!hasNativeAudioBridge() && !nativeAudioState.active && 'mediaSession' in navigator) {
            try { navigator.mediaSession.playbackState = 'paused'; } catch {}
            syncMediaSessionPosition();
          }
        });
        audio.addEventListener('ended', () => {
          state.isPlaying = false;
          updatePlayStateUI();
          syncAndroidWidgetState();
        });

        // Now Playing Settings Sheet Controls
        document.querySelectorAll('.btn-close-sheets').forEach((btn) => {
          on(btn, 'click', closeAllBottomSheets);
        });
        document.querySelectorAll('.sleep-opt-btn').forEach((btn) => {
          on(btn, 'click', () => setSleepTimer(btn.dataset.sleep));
        });
        on('sleep-timer-slider', 'input', (e) => {
          const mins = parseInt(e.target.value, 10) || 0;
          syncSleepSliderVisual(mins);
          $('sleep-timer-status').textContent = mins > 0 ? `${mins} 分钟后停止` : '未开启';
        });
        on('sleep-timer-slider', 'change', (e) => {
          const mins = parseInt(e.target.value, 10) || 0;
          setSleepTimer(mins);
        });

        // Stepless Playback Speed (0.0x - 2.0x, default 1.0x)
        let pausedByZeroRate = false;
        const applySteplessPlaybackRate = (rawVal, showFeedback = false) => {
          const rate = Math.max(0, Math.min(2, Math.round(parseFloat(rawVal) * 20) / 20));
          state.playbackRate = rate;
          syncRateSliderUI(rate);
          if (rate <= 0.001) {
            if (state.isPlaying) {
              pausedByZeroRate = true;
              audio.pause();
            }
          } else {
            try { audio.playbackRate = Math.max(0.1, rate); } catch {}
            if (pausedByZeroRate && state.currentTrackId) {
              pausedByZeroRate = false;
              audio.play().catch(() => {});
            }
          }
          if (showFeedback) {
            showToast(rate <= 0.001 ? '倍速 0.00x（已暂停）' : `播放倍速已设为 ${rate.toFixed(2)}x`);
          }
        };
        syncRateSliderUI(state.playbackRate || 1);
        on('playback-rate-slider', 'input', (e) => applySteplessPlaybackRate(e.target.value, false));
        on('playback-rate-slider', 'change', (e) => applySteplessPlaybackRate(e.target.value, true));
        on('btn-rate-reset', () => applySteplessPlaybackRate(1, true));

        // Audio FX Controls (Overlapping Crossfade 0-8s, Spatial Reverb, 5-Band EQ, Loudness)
        applyAudioFxUI();
        on('btn-fx-fade-toggle', async () => {
          state.audioFx.fadeEnabled = !state.audioFx.fadeEnabled;
          if (state.audioFx.fadeEnabled && (!state.audioFx.fadeSecs || state.audioFx.fadeSecs <= 0)) {
            state.audioFx.fadeSecs = 2;
          }
          if (!state.audioFx.fadeEnabled) {
            audioFxRuntime.crossFadeFactor = 1;
            applyMasterGain(0.1);
          } else {
            syncNativeAudioFxToIos(0.06);
          }
          syncNativeNextUp();
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.fadeEnabled ? `已开启切歌淡入淡出 (${state.audioFx.fadeSecs}秒)` : '已关闭切歌淡入淡出');
        });
        document.querySelectorAll('.fx-fade-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const sec = Math.max(0, Math.min(8, Number(btn.dataset.fadeSec) || 0));
            state.audioFx.fadeSecs = sec;
            if (sec === 0) {
              state.audioFx.fadeEnabled = false;
              audioFxRuntime.crossFadeFactor = 1;
              applyMasterGain(0.1);
            } else {
              state.audioFx.fadeEnabled = true;
              syncNativeAudioFxToIos(0.06);
            }
            syncNativeNextUp();
            applyAudioFxUI();
            await saveAppState();
            showToast(sec === 0 ? '已关闭切歌淡入淡出' : `淡入淡出时长已设为 ${sec} 秒`);
          });
        });
        document.querySelectorAll('.fx-reverb-preset-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const preset = btn.dataset.reverbPreset || 'off';
            if (!REVERB_PRESETS[preset]) return;
            state.audioFx.reverbPreset = preset;
            ensureAudioContext();
            applySpatialReverb();
            applyAudioFxUI();
            await saveAppState();
            showToast(preset === 'off' ? '已关闭空间氛围混响' : `空间氛围：${REVERB_PRESETS[preset].label}`);
          });
        });
        on('btn-fx-eq-toggle', async () => {
          state.audioFx.eqEnabled = !state.audioFx.eqEnabled;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.eqEnabled ? '已开启五段均衡器' : '已关闭五段均衡器');
        });
        document.querySelectorAll('.fx-eq-preset-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const preset = btn.dataset.eqPreset || 'flat';
            state.audioFx.eqPreset = preset;
            if (EQ_PRESETS[preset]) {
              state.audioFx.eqGains = [...EQ_PRESETS[preset]];
            }
            if (preset !== 'flat') state.audioFx.eqEnabled = true;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
            await saveAppState();
          });
        });
        document.querySelectorAll('.eq-band-slider').forEach((sl) => {
          on(sl, 'input', (e) => {
            const idx = Number(sl.dataset.eqBand);
            const val = Math.round(parseFloat(e.target.value) * 2) / 2;
            state.audioFx.eqGains[idx] = val;
            state.audioFx.eqPreset = 'custom';
            state.audioFx.eqEnabled = true;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
          });
          on(sl, 'change', saveAppState);
        });
        on('btn-open-eq-view', () => {
          closeAllBottomSheets(true);
          const modal = $('eq-fullscreen-modal');
          if (modal) {
            modal.classList.remove('translate-y-full');
            applyAudioFxUI();
            startEqCurveLoop();
          }
        });

        on('btn-eq-ab-compare', () => {
          eqAbBypassActive = !eqAbBypassActive;
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          showToast(eqAbBypassActive ? 'A/B：已切换为原声直通' : 'A/B：已恢复均衡器效果');
        });
        const eqCanvas = $('eq-curve-canvas');
        if (eqCanvas) {
          const bandNormXs = EQ_BAND_NORM_XS;
          const updateCanvasBand = (clientX, clientY, pickBand) => {
            const rect = eqCanvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const nx = Math.max(0, Math.min(1, (clientX - rect.left - 14) / Math.max(1, rect.width - 28)));
            const ny = Math.max(0, Math.min(1, (clientY - rect.top - 14) / Math.max(1, rect.height - 28)));
            if (pickBand) {
              let best = 0, bestD = 99;
              bandNormXs.forEach((bx, idx) => {
                const d = Math.abs(nx - bx);
                if (d < bestD) { bestD = d; best = idx; }
              });
              eqDragBandIdx = best;
            }
            if (eqDragBandIdx < 0) return;
            const db = Math.round(((0.5 - ny) * 24) * 2) / 2;
            state.audioFx.eqGains[eqDragBandIdx] = Math.max(-12, Math.min(12, db));
            state.audioFx.eqPreset = 'custom';
            state.audioFx.eqEnabled = true;
            eqAbBypassActive = false;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
          };
          on(eqCanvas, 'pointerdown', (e) => {
            try { eqCanvas.setPointerCapture(e.pointerId); } catch {}
            updateCanvasBand(e.clientX, e.clientY, true);
          });
          on(eqCanvas, 'pointermove', (e) => {
            if (eqDragBandIdx >= 0) updateCanvasBand(e.clientX, e.clientY, false);
          });
          on(eqCanvas, 'pointerup', () => {
            if (eqDragBandIdx >= 0) {
              eqDragBandIdx = -1;
              drawEqResponseCurve();
              saveAppState();
            }
          });
          on(eqCanvas, 'pointercancel', () => {
            eqDragBandIdx = -1;
            drawEqResponseCurve();
          });
        }
        on('btn-eq-close', () => {
          const modal = $('eq-fullscreen-modal');
          if (modal) modal.classList.add('translate-y-full');
          state.dockCollapsed = false;
          syncNativeDockState();
        });
        on('btn-eq-reset-all', async () => {
          state.audioFx.eqGains = [0, 0, 0, 0, 0];
          state.audioFx.eqPreset = 'flat';
          ensureAudioContext();
          applyEqNodeGains();
          applyAudioFxUI();
          await saveAppState();
          showToast('已将五段均衡器全部归零');
        });
        document.querySelectorAll('.eq-band-row').forEach((row) => {
          let lastTapAt = 0;
          const resetBand = async () => {
            const idx = Number(row.dataset.eqBand);
            if (!Number.isInteger(idx) || idx < 0 || idx > 4) return;
            state.audioFx.eqGains[idx] = 0;
            state.audioFx.eqPreset = 'custom';
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
            await saveAppState();
            showToast('该频段已归零');
          };
          on(row, 'dblclick', resetBand);
          on(row, 'touchend', () => {
            const now = Date.now();
            if (now - lastTapAt < 280) {
              lastTapAt = 0;
              resetBand();
            } else {
              lastTapAt = now;
            }
          });
        });
        on('btn-eq-save-custom', () => {
          const row = $('eq-save-row');
          if (row) {
            row.classList.toggle('hidden');
            if (!row.classList.contains('hidden')) $('eq-custom-name-input')?.focus();
          }
        });
        on('btn-eq-save-confirm', async () => {
          const inp = $('eq-custom-name-input');
          const name = String(inp?.value || '').trim().slice(0, 24);
          if (!name) {
            showToast('请先输入预设名称');
            return;
          }
          if (!Array.isArray(state.audioFx.customPresets)) state.audioFx.customPresets = [];
          const id = `p_${Date.now().toString(36)}`;
          state.audioFx.customPresets.unshift({
            id,
            name,
            gains: (state.audioFx.eqGains || [0, 0, 0, 0, 0]).map((g) => Math.max(-12, Math.min(12, Number(g) || 0)))
          });
          state.audioFx.eqPreset = `user:${id}`;
          if (inp) inp.value = '';
          $('eq-save-row')?.classList.add('hidden');
          applyAudioFxUI();
          await saveAppState();
          showToast(`已保存预设「${name}」`);
        });
        on('btn-eq-toggle-io', () => {
          $('eq-io-panel')?.classList.toggle('hidden');
        });
        on('btn-eq-export-json', async () => {
          const payload = JSON.stringify({
            name: $('eq-current-preset-label')?.textContent || 'FENG EQ',
            gains: (state.audioFx.eqGains || [0, 0, 0, 0, 0]).map((g) => Number(g) || 0)
          });
          const ta = $('eq-io-textarea');
          if (ta) ta.value = payload;
          try {
            if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(payload);
            showToast('已导出 EQ 预设 JSON 并复制到剪贴板');
          } catch {
            showToast('已导出 EQ 预设 JSON，请手动复制');
          }
        });
        on('btn-eq-import-json', async () => {
          const raw = String($('eq-io-textarea')?.value || '').trim();
          if (!raw) {
            showToast('请先粘贴预设 JSON');
            return;
          }
          try {
            const parsed = JSON.parse(raw);
            const gains = Array.isArray(parsed) ? parsed : parsed?.gains;
            if (!Array.isArray(gains) || gains.length !== 5) {
              showToast('导入失败：需要包含 5 个频段增益值');
              return;
            }
            const cleanGains = gains.map((v) => Number(v));
            if (cleanGains.some((v) => !Number.isFinite(v) || v < -12 || v > 12)) {
              showToast('导入失败：所有增益值必须在 -12 到 +12 dB 之间');
              return;
            }
            const rounded = cleanGains.map((v) => Math.round(v * 2) / 2);
            const name = String(parsed?.name || '导入预设').trim().slice(0, 24) || '导入预设';
            if (!Array.isArray(state.audioFx.customPresets)) state.audioFx.customPresets = [];
            const id = `p_${Date.now().toString(36)}`;
            state.audioFx.customPresets.unshift({ id, name, gains: rounded });
            state.audioFx.eqGains = [...rounded];
            state.audioFx.eqPreset = `user:${id}`;
            state.audioFx.eqEnabled = true;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
            await saveAppState();
            showToast(`已导入预设「${name}」`);
          } catch {
            showToast('导入失败：JSON 格式无效');
          }
        });
        on('btn-fx-loudness-toggle', async () => {
          state.audioFx.loudnessEnabled = !state.audioFx.loudnessEnabled;
          audioFxRuntime.loudnessGain =
            state.audioFx.loudnessEnabled && state.currentTrackId && Number.isFinite(state.trackLoudness[state.currentTrackId])
              ? state.trackLoudness[state.currentTrackId]
              : 1;
          applyMasterGain(0.15);
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.loudnessEnabled ? '已开启响度均衡' : '已关闭响度均衡');
        });

        // Gapless playback, Auto cross-source fallback, Bilingual lyrics toggle, Offline LRU cache & View switcher (bound once!)
        on('btn-fx-gapless-toggle', async () => {
          state.audioFx.gaplessEnabled = state.audioFx.gaplessEnabled === false ? true : false;
          syncNativeAudioFxToIos(0.05);
          if (state.audioFx.gaplessEnabled) syncNativeNextUp();
          applyAudioFxUI();
          await saveAppState();
          showToast(state.audioFx.gaplessEnabled ? '已开启无缝播放（Gapless）' : '已关闭无缝播放');
        });
        on('btn-lyric-trans-toggle', async (e) => {
          e.stopPropagation();
          closeNpTopLeftFan();
          const hasTrans = state.parsedLyrics.some((x) => Boolean(x.trans));
          const hasRoma = state.parsedLyrics.some((x) => Boolean(x.roma));
          if (!hasTrans && !hasRoma) {
            showToast('当前歌曲暂无双语翻译或音译歌词');
            return;
          }
          const cur = state.diy.lyricTransMode || 'trans';
          if (cur === 'trans') state.diy.lyricTransMode = hasRoma ? 'roma' : 'off';
          else if (cur === 'roma') state.diy.lyricTransMode = 'off';
          else state.diy.lyricTransMode = hasTrans ? 'trans' : (hasRoma ? 'roma' : 'off');
          renderLyricsList();
          await saveAppState();
          const modeLabel = state.diy.lyricTransMode === 'off' ? '已关闭翻译' : (state.diy.lyricTransMode === 'roma' ? '已切换音译歌词' : '已开启翻译歌词');
          showToast(modeLabel);
        });
        document.querySelectorAll('.lib-view-opt-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const rawV = btn.dataset.libView;
            const nextView = rawV === 'canvas' ? 'canvas' : rawV === 'coverflow' ? 'coverflow' : 'list';
            if (state.libViewMode !== nextView) {
              if (state.libViewMode === 'canvas') {
                if (typeof closeCanvasSearchCapsule === 'function') closeCanvasSearchCapsule();
                state.canvasSpineCollapsed = false;
              } else if (state.libViewMode === 'coverflow') {
                if (typeof closeCoverFlowSearch === 'function') closeCoverFlowSearch();
                if (typeof closeCoverFlowRadialFans === 'function') closeCoverFlowRadialFans();
                if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
              }
              state.libViewMode = nextView;
              state.dockCollapsed = false;
              await saveAppState();
            }
            closeAllBottomSheets();
            setLibraryTab(state.libTab || 'songs');
            showToast(
              nextView === 'canvas' ? '已切换至无界海报画布' :
              nextView === 'coverflow' ? '已切换至 iPod 音乐流' : '已切换至列表视图'
            );
          });
        });

        // Playback Dynamic Visual Effects Options
        document.querySelectorAll('.effect-opt-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playerEffect = btn.dataset.effect;
            updatePlayerEffectButtons();
            await saveAppState();
            const label = btn.textContent.trim();
            showToast(state.diy.playerEffect === 'off' ? '已关闭播放动态特效' : `播放特效已切换为：${label}`);
          });
        });

        on('btn-settings-edit-meta', () => {
          if (!state.currentTrackId) return showToast('当前未在播放歌曲');
          openEditMetaModal(state.currentTrackId);
        });
        on('btn-settings-edit-lrc', () => {
          if (!state.currentTrackId) return showToast('当前未在播放歌曲');
          openEditLrcModal(state.currentTrackId);
        });

        // Track Action Sheet (··· Menu)
        on('btn-sheet-play-next', () => {
          const tid = state.actionTargetTrackId;
          if (!tid) return;
          if (tid === state.currentTrackId) {
            closeAllBottomSheets();
            showToast('该歌曲正在播放中');
            return;
          }
          state.queue = state.queue.filter((id) => id !== tid);
          const curIdx = state.queue.indexOf(state.currentTrackId);
          state.queue.splice(curIdx >= 0 ? curIdx + 1 : 0, 0, tid);
          if (state.playMode === 'shuffle') {
            syncShuffleBag(state.currentTrackId);
            state.shuffleBag = [tid, ...state.shuffleBag.filter((id) => id !== tid)];
            state.shuffleBagPlayed = state.shuffleBagPlayed.filter((id) => id !== tid);
            state.shuffleBagSignature = state.queue.join(',');
          }
          closeAllBottomSheets();
          saveAppState();
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          renderQueue();
          showToast('已加入下一首播放');
        });
        on('btn-sheet-toggle-fav', async () => {
          if (!state.actionTargetTrackId) return;
          await toggleFavoriteTrack(state.actionTargetTrackId);
          closeAllBottomSheets();
        });
        on('btn-sheet-add-playlist', () => {
          if (state.actionTargetTrackId) openPickPlaylistSheet(state.actionTargetTrackId);
        });
        on('btn-sheet-edit-meta', () => {
          if (state.actionTargetTrackId) openEditMetaModal(state.actionTargetTrackId);
        });
        on('btn-sheet-edit-lrc', () => {
          if (state.actionTargetTrackId) openEditLrcModal(state.actionTargetTrackId);
        });
        on('btn-sheet-rescan', async () => {
          const tid = state.actionTargetTrackId;
          closeAllBottomSheets();
          if (tid) await rescanTracksMetadata(tid);
        });
        on('btn-sheet-delete-track', async () => {
          const tid = state.actionTargetTrackId;
          if (!tid) return;
          if (state.deleteConfirmTrackId !== tid) {
            state.deleteConfirmTrackId = tid;
            $('btn-sheet-delete-label').textContent = '再次点击确认永久删除';
            clearTimeout(state.deleteConfirmTimer);
            state.deleteConfirmTimer = setTimeout(resetDeleteConfirm, 3500);
            return;
          }
          await handleDeleteTrackById(tid);
        });

        // Queue Clear & Pick Playlist New
        on('btn-queue-clear', () => {
          state.queue = state.currentTrackId ? [state.currentTrackId] : [];
          state.queueContext = { type: 'custom', id: '', label: '自定义队列' };
          state.shuffleBag = [];
          state.shuffleBagPlayed = state.currentTrackId ? [state.currentTrackId] : [];
          state.shuffleBagSignature = state.queue.join(',');
          saveAppState();
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          renderQueue();
          showToast('已清空其余待播列表');
        });
        on('btn-pick-playlist-new', () => {
          const ids = state.actionTargetTrackIds?.length ? state.actionTargetTrackIds : state.actionTargetTrackId;
          openPlaylistNameModal('create', ids);
        });

        // Edit Metadata & Cover Modal
        on('btn-edit-meta-cover', () => $('track-cover-input').click());
        on('track-cover-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            $('edit-meta-cover-preview').src = reader.result;
            $('edit-meta-cover-preview').dataset.pendingCover = reader.result;
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-edit-meta-cancel', closeAllBottomSheets);
        on('btn-edit-meta-save', async () => {
          const tid = state.actionTargetTrackId;
          if (!tid) return;
          const pendingCover = $('edit-meta-cover-preview').dataset.pendingCover;
          const existing = state.customMeta[tid] || {};
          state.customMeta[tid] = {
            title: $('input-meta-title').value.trim() || existing.title,
            artist: $('input-meta-artist').value.trim() || existing.artist,
            album: $('input-meta-album').value.trim() || existing.album,
            cover: pendingCover || existing.cover || ''
          };
          await saveAppState();
          closeAllBottomSheets();
          renderLibrary();
          if (state.currentTrackId === tid) {
            await loadTrack(tid, state.isPlaying, audio.currentTime || 0);
          }
          showToast('歌曲信息已保存');
        });

        // Edit LRC Modal
        on('btn-edit-lrc-cancel', closeAllBottomSheets);
        on('btn-edit-lrc-save', async () => {
          const tid = state.actionTargetTrackId || state.currentTrackId;
          if (!tid) return;
          const newLrc = $('textarea-edit-lrc').value;
          state.customLyrics[tid] = newLrc;
          const rawTrk = state.tracks.find((t) => t.id === tid);
          if (rawTrk) {
            rawTrk.lrc = newLrc;
            if (!rawTrk.isRemote && !isCloudSourceTrack(rawTrk)) await dbPut('tracks', toStorableTrackRecord(rawTrk));
          }
          await saveAppState();
          closeAllBottomSheets();
          if (state.currentTrackId === tid) {
            state.parsedLyrics = parseLrcText(newLrc);
            renderLyricsList();
          }
          showToast('LRC 歌词已保存');
        });

        // Poster Modal
        on('btn-poster-close', closeAllBottomSheets);
        document.querySelectorAll('.poster-theme-btn').forEach((btn) => {
          on(btn, 'click', () => generateLyricPoster(btn.dataset.posterTheme));
        });

        // Daily Fortune Modal
        on('btn-fortune-close', closeAllBottomSheets);
        on('btn-fortune-redraw', () => openDailyFortuneModal(true, state.fortuneScopePlaylistId));
        on('btn-fortune-add-pl', () => {
          if (state.fortuneTrackId) openPickPlaylistSheet(state.fortuneTrackId);
        });
        on('btn-fortune-play', async () => {
          const kind = state.fortuneKind || 'song';
          const tid = state.fortuneTrackId;
          const albName = state.fortuneAlbumName;
          const artName = state.fortuneArtistName;
          closeAllBottomSheets();
          if (kind === 'album' && albName) {
            openGroupDetail('album', albName);
          } else if (kind === 'artist' && artName) {
            openGroupDetail('artist', artName);
          } else if (tid) {
            await loadTrack(tid, true);
          }
        });

        // Backup & Guide Modal
        on('btn-copy-songs-json', () => {
          const text = $('songs-json-template').textContent;
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          showToast('已复制 songs.json 模板');
        });
        // =========================================================================
        // BACKUP SPACE (Scoped Local JSON + Merge/Overwrite Restore + WebDAV Sync)
        // =========================================================================
        const BackupSpace = (() => {
          const WD_KV_KEY = 'feng_webdav_cfg_v1';
          const WD_SECRET_KEY = 'webdav_pass_v1';
          const BK_META_LS = 'feng_backup_last_meta_v1';
          const AUTO_POLICY_VERSION = 2;
          const DEFAULT_BACKUP_SCOPE = { playlists: true, stats: true, lyrics: true, diy: true, wallpapers: true };
          let restoreMode = 'merge'; // 'merge' | 'overwrite'
          let wdCfg = {
            url: '',
            user: '',
            pass: '',
            filename: 'feng-music-backup.json',
            rememberPass: false,
            allowLanHttp: false,
            requireEncryption: false,
            autoScope: null,
            autoPolicyVersion: 0,
            legacyAutoPaused: false,
            autoIntervalDays: 0,
            autoDated: true,
            autoKeepCount: 10,
            lastAutoBackupAt: 0,
            lastUploadedFilename: ''
          };
          let sessionWdPass = '';
          let autoBackupRunning = false;

          function isLegacyAutoSchedule(cfg = wdCfg) {
            if (!cfg || !Number(cfg.autoIntervalDays || 0)) return false;
            return (
              Boolean(cfg.legacyAutoPaused) ||
              Number(cfg.autoPolicyVersion || 0) < AUTO_POLICY_VERSION ||
              !cfg.autoScope ||
              typeof cfg.autoScope !== 'object' ||
              typeof cfg.requireEncryption !== 'boolean'
            );
          }

          // Feature #7: Web Crypto AES-256-GCM + PBKDF2-SHA256 optional backup encryption
          function bytesToB64(u8) {
            let bin = '';
            for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
            return btoa(bin);
          }
          function b64ToBytes(b64) {
            const bin = atob(String(b64 || ''));
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
          }
          async function deriveAesKey(passphrase, saltBytes) {
            const subtle = window.crypto?.subtle;
            if (!subtle) throw new Error('当前环境不支持 Web Crypto 加密');
            const keyMat = await subtle.importKey('raw', new TextEncoder().encode(passphrase), { name: 'PBKDF2' }, false, ['deriveKey']);
            return await subtle.deriveKey(
              { name: 'PBKDF2', salt: saltBytes, iterations: 120000, hash: 'SHA-256' },
              keyMat,
              { name: 'AES-GCM', length: 256 },
              false,
              ['encrypt', 'decrypt']
            );
          }
          async function serializeMaybeEncryptedBackup(obj) {
            const pass = String($('bk-encrypt-pass')?.value || '').trim();
            const plainStr = JSON.stringify(obj, null, 2);
            if (!pass) return plainStr;
            const salt = window.crypto.getRandomValues(new Uint8Array(16));
            const iv = window.crypto.getRandomValues(new Uint8Array(12));
            const key = await deriveAesKey(pass, salt);
            const cipherBuf = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plainStr));
            return JSON.stringify({
              app: 'FENG MUSIC',
              encrypted: true,
              alg: 'AES-256-GCM',
              kdf: 'PBKDF2-SHA256-120000',
              salt: bytesToB64(salt),
              iv: bytesToB64(iv),
              ciphertext: bytesToB64(new Uint8Array(cipherBuf))
            }, null, 2);
          }
          async function parseMaybeEncryptedBackup(rawText) {
            const obj = JSON.parse(rawText);
            if (!obj || !obj.encrypted) return obj;
            let pass = String($('bk-encrypt-pass')?.value || '').trim();
            if (!pass) {
              pass = String(window.prompt('该备份已使用 AES-256-GCM 加密，请输入解密口令：') || '').trim();
            }
            if (!pass) throw new Error('已取消输入解密口令');
            try {
              const key = await deriveAesKey(pass, b64ToBytes(obj.salt));
              const plainBuf = await window.crypto.subtle.decrypt(
                { name: 'AES-GCM', iv: b64ToBytes(obj.iv) },
                key,
                b64ToBytes(obj.ciphertext)
              );
              return JSON.parse(new TextDecoder().decode(plainBuf));
            } catch {
              throw new Error('解密失败：口令不正确或文件已损坏');
            }
          }

          function hasNativeHttp() {
            return Boolean(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp);
          }

          function encodeBasicAuth(user, pass) {
            const raw = `${user || ''}:${pass || ''}`;
            const bytes = new TextEncoder().encode(raw);
            let bin = '';
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            return 'Basic ' + btoa(bin);
          }

          function normalizeDirUrl(rawUrl) {
            let u = String(rawUrl || '').trim();
            if (!u) return '';
            if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
            u = u.endsWith('/') ? u : (u + '/');
            if (/^https?:\/\/dav\.jianguoyun\.com\/dav\/$/i.test(u)) {
              u = u + 'FengMusic/';
            }
            return u;
          }

          function getEffectiveWdPass() {
            if (!wdCfg.rememberPass) {
              return sessionWdPass || String($('wd-pass')?.value || '');
            }
            return sessionWdPass || wdCfg.pass || String($('wd-pass')?.value || '');
          }

          function isPrivateLanHost(hostname) {
            const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
            if (!h) return false;
            if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home.arpa')) return true;
            const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
            if (!m) return false;
            const a = Number(m[1]), b = Number(m[2]);
            return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
          }

          async function assertWebDavTransportSafe(targetUrl, silent = false) {
            const uStr = String(targetUrl || '').trim();
            if (!/^http:\/\//i.test(uStr)) return;
            const hasCreds = Boolean(wdCfg.user || getEffectiveWdPass());
            if (!hasCreds) return;
            let host = '';
            try { host = new URL(uStr).hostname; } catch {}
            if (!isPrivateLanHost(host)) {
              throw new Error('公网 WebDAV 禁止通过明文 HTTP 发送账号密码，请改用 https://');
            }
            if (!wdCfg.allowLanHttp) {
              if (silent) {
                throw new Error('局域网明文 HTTP 尚未手动确认，已暂停自动备份');
              }
              const ok = typeof window.confirm === 'function'
                ? window.confirm('当前 WebDAV 地址使用局域网明文 HTTP 协议，账号密码将在局域网内明文传输。确认继续连接吗？')
                : false;
              if (!ok) throw new Error('已取消明文 HTTP 连接');
              wdCfg.allowLanHttp = true;
              await persistWebDavConfig();
            }
          }

          function sanitizeFilename(name) {
            const clean = String(name || '').trim().replace(/[\\/:*?"<>|]+/g, '_');
            if (!clean) return 'feng-music-backup.json';
            return clean.toLowerCase().endsWith('.json') ? clean : (clean + '.json');
          }

          function getScope() {
            return {
              playlists: $('chk-bk-playlists') ? Boolean($('chk-bk-playlists').checked) : true,
              stats: $('chk-bk-stats') ? Boolean($('chk-bk-stats').checked) : true,
              lyrics: $('chk-bk-lyrics') ? Boolean($('chk-bk-lyrics').checked) : true,
              diy: $('chk-bk-diy') ? Boolean($('chk-bk-diy').checked) : true,
              wallpapers: $('chk-backup-wallpapers') ? Boolean($('chk-backup-wallpapers').checked) : true
            };
          }

          function applyScopeToCheckboxes(scopeObj) {
            if (!scopeObj || typeof scopeObj !== 'object') return;
            if ($('chk-bk-playlists')) $('chk-bk-playlists').checked = Boolean(scopeObj.playlists);
            if ($('chk-bk-stats')) $('chk-bk-stats').checked = Boolean(scopeObj.stats);
            if ($('chk-bk-lyrics')) $('chk-bk-lyrics').checked = Boolean(scopeObj.lyrics);
            if ($('chk-bk-diy')) $('chk-bk-diy').checked = Boolean(scopeObj.diy);
            if ($('chk-backup-wallpapers')) $('chk-backup-wallpapers').checked = Boolean(scopeObj.wallpapers);
          }

          function saveLastBackupNote(label) {
            const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
            try { localStorage.setItem(BK_META_LS, `${label} · ${stamp}`); } catch {}
            const el = $('bk-last-time');
            if (el) el.textContent = `${label} · ${stamp}`;
          }

          function refreshStatsUI() {
            const pls = state.playlists || [];
            const historyLen = (state.stats?.playHistory || state.stats?.recentPlays || []).length;
            const totalPlays = Number(state.stats?.totalPlays || 0);
            const lrcCnt = Object.keys(state.customLyrics || {}).length + Object.keys(state.lyricOffsets || {}).length;
            const metaCnt = Object.keys(state.customMeta || {}).length;
            const favCnt = (state.favoriteAlbums || []).length + (state.favoriteArtists || []).length;
            const hasBg = Boolean(state.diy?.homeBgUrl || state.diy?.playerBgUrl);

            if ($('bk-stat-playlists')) {
              if (hasOnlineSources() && typeof OnlineBridge.formatBackupPlaylistStat === 'function') {
                $('bk-stat-playlists').textContent = OnlineBridge.formatBackupPlaylistStat(pls);
              } else {
                const plTrackTotal = pls.reduce((sum, pl) => sum + (Array.isArray(pl?.trackIds) ? pl.trackIds.length : 0), 0);
                $('bk-stat-playlists').textContent = `${pls.length} / ${plTrackTotal}`;
              }
            }
            if ($('bk-stat-stats')) $('bk-stat-stats').textContent = `${historyLen} / ${totalPlays}`;
            if ($('bk-stat-meta')) $('bk-stat-meta').textContent = `${lrcCnt} / ${metaCnt} / ${favCnt}`;
            if ($('bk-stat-diy')) $('bk-stat-diy').textContent = hasBg ? '含自定义壁纸' : '已配置';
            try {
              const last = localStorage.getItem(BK_META_LS);
              if (last && $('bk-last-time')) $('bk-last-time').textContent = last;
            } catch {}
          }

          function syncRestoreModeUI() {
            document.querySelectorAll('.bk-restore-mode-btn').forEach((btn) => {
              const active = btn.dataset.bkRestoreMode === restoreMode;
              btn.className = active
                ? 'bk-restore-mode-btn px-3 py-1 rounded-full text-[11px] font-semibold bg-white text-zinc-950 transition'
                : 'bk-restore-mode-btn px-3 py-1 rounded-full text-[11px] font-semibold text-white/70 hover:text-white transition';
            });
          }

          function buildBackupPayload(scopeOverride = null) {
            const scope = scopeOverride && typeof scopeOverride === 'object'
              ? { ...DEFAULT_BACKUP_SCOPE, ...scopeOverride }
              : getScope();
            const referencedIds = new Set();
            const addId = (id) => { if (id) referencedIds.add(id); };
            const addIdList = (arr) => { if (Array.isArray(arr)) arr.forEach(addId); };
            const addObjKeys = (obj) => { if (obj && typeof obj === 'object') Object.keys(obj).forEach(addId); };

            const backupObj = {
              app: 'FENG MUSIC',
              version: '1.2.0',
              schemaVersion: 2,
              exportedAt: new Date().toISOString(),
              scope,
              trackManifest: {}
            };
            if (scope.playlists) {
              if (hasOnlineSources() && typeof OnlineBridge.prepareBackupPlaylists === 'function') {
                OnlineBridge.prepareBackupPlaylists(backupObj);
              }
              backupObj.playlists = state.playlists || [];
              backupObj.sortMode = state.sortMode;
              backupObj.albumSortMode = state.albumSortMode;
              backupObj.artistSortMode = state.artistSortMode;
              backupObj.customTrackOrder = state.customTrackOrder;
              backupObj.customAlbumOrder = state.customAlbumOrder;
              backupObj.customArtistOrder = state.customArtistOrder;
              backupObj.favoriteAlbums = state.favoriteAlbums;
              backupObj.favoriteArtists = state.favoriteArtists;
              backupObj.favoriteTrackIds = state.favoriteTrackIds || [];
              for (const pl of (state.playlists || [])) {
                addIdList(pl?.trackIds);
                addIdList(pl?.customOrder);
              }
              addIdList(state.customTrackOrder);
              addIdList(state.favoriteTrackIds);
            }
            if (scope.stats) {
              backupObj.stats = state.stats;
              addObjKeys(state.stats?.trackPlays);
              if (Array.isArray(state.stats?.recentPlays)) state.stats.recentPlays.forEach((x) => addId(x?.trackId));
              if (Array.isArray(state.stats?.playHistory)) state.stats.playHistory.forEach((x) => addId(x?.trackId));
            }
            if (scope.lyrics) {
              backupObj.lyricOffsets = state.lyricOffsets;
              backupObj.customMeta = state.customMeta;
              backupObj.customLyrics = state.customLyrics;
              backupObj.lyricNotes = state.lyricNotes || {};
              addObjKeys(state.lyricOffsets);
              addObjKeys(state.customMeta);
              addObjKeys(state.customLyrics);
              addObjKeys(state.lyricNotes);
            }
            if (scope.diy) {
              backupObj.libViewMode = state.libViewMode;
              backupObj.playMode = state.playMode;
              backupObj.audioFx = state.audioFx;
              backupObj.playbackRate = state.playbackRate || 1;
              backupObj.diy = {
                ...state.diy,
                homeBgUrl: scope.wallpapers ? (state.diy.homeBgUrl || '') : '',
                homeBgLandscapeUrl: scope.wallpapers ? (state.diy.homeBgLandscapeUrl || '') : '',
                playerBgUrl: scope.wallpapers ? (state.diy.playerBgUrl || '') : '',
                playerBgLandscapeUrl: scope.wallpapers ? (state.diy.playerBgLandscapeUrl || '') : ''
              };
              // Only include per-track loudness & track manifest entries when track-level data is in scope (never leak titles/filenames in pure appearance exports)
              if (scope.playlists || scope.stats || scope.lyrics) {
                backupObj.trackLoudness = state.trackLoudness;
                addObjKeys(state.trackLoudness);
              }
            }

            if (referencedIds.size) {
              const trackById = new Map(state.tracks.map((t) => [t.id, t]));
              const pendingManifest = state.pendingBackupManifest && typeof state.pendingBackupManifest === 'object' ? state.pendingBackupManifest : {};
              for (const tid of referencedIds) {
                const trk = trackById.get(tid);
                if (trk) {
                  const disp = getTrackDisplay(trk);
                  backupObj.trackManifest[tid] = {
                    fileName: trk.fileName || '',
                    title: disp.title || '',
                    artist: disp.artist || '',
                    album: disp.album || ''
                  };
                } else if (pendingManifest[tid]) {
                  backupObj.trackManifest[tid] = { ...pendingManifest[tid] };
                }
              }
            }
            return backupObj;
          }

          function isPlainRecord(val) {
            return Boolean(val && typeof val === 'object' && !Array.isArray(val));
          }

          function validateBackupPayloadEnvelope(parsed) {
            if (!isPlainRecord(parsed)) throw new Error('备份格式无效');
            if ('app' in parsed && parsed.app !== undefined) {
              if (parsed.app !== 'FENG MUSIC') {
                throw new Error(`非 FENG MUSIC 备份文件（来源：${String(parsed.app)}），已拒绝恢复`);
              }
            } else {
              // Legacy v1 backups without app header: reject foreign metadata & require at least one known FENG MUSIC section
              if ('application' in parsed || 'bundleId' in parsed || 'generator' in parsed) {
                throw new Error('非 FENG MUSIC 备份文件，已拒绝恢复');
              }
              const knownKeys = [
                'playlists', 'stats', 'diy', 'audioFx', 'lyricOffsets', 'customMeta',
                'customLyrics', 'lyricNotes', 'favoriteTrackIds', 'favoriteAlbums',
                'favoriteArtists', 'customTrackOrder', 'customAlbumOrder', 'customArtistOrder',
                'trackManifest', 'trackLoudness', 'sortMode', 'libViewMode', 'playMode',
                'albumSortMode', 'artistSortMode', 'playbackRate'
              ];
              if (!knownKeys.some((k) => k in parsed)) {
                throw new Error('备份文件缺少有效的 FENG MUSIC 数据结构，已拒绝恢复');
              }
            }
            if ('schemaVersion' in parsed && parsed.schemaVersion !== undefined) {
              const sv = Number(parsed.schemaVersion);
              if (!Number.isFinite(sv) || sv < 1 || sv > 2) {
                throw new Error(`不支持的备份版本（schemaVersion=${String(parsed.schemaVersion)}）`);
              }
            }
            const arrayKeys = ['playlists', 'customAlbumOrder', 'customArtistOrder', 'favoriteAlbums', 'favoriteArtists'];
            for (const k of arrayKeys) {
              if (k in parsed && parsed[k] !== undefined && !Array.isArray(parsed[k])) {
                throw new Error(`备份字段 ${k} 格式无效`);
              }
            }
            const recordKeys = ['stats', 'lyricOffsets', 'customMeta', 'customLyrics', 'lyricNotes', 'audioFx', 'trackLoudness', 'diy', 'trackManifest'];
            for (const k of recordKeys) {
              if (k in parsed && parsed[k] !== undefined && !isPlainRecord(parsed[k])) {
                throw new Error(`备份字段 ${k} 格式无效`);
              }
            }
            const validId = id => typeof id === 'string' && id.trim().length > 0;
            const validIds = ids => Array.isArray(ids) && ids.every(validId);
            for (const key of ['favoriteTrackIds', 'customTrackOrder']) {
              if (parsed[key] != null && !validIds(parsed[key])) throw new Error('备份曲目 ID 格式无效');
            }
            for (const pl of (parsed.playlists || [])) {
              if (!isPlainRecord(pl) || !validId(pl.id)) throw new Error('备份歌单条目损坏');
              if (!validIds(pl.trackIds)) throw new Error('备份歌单曲目列表格式无效');
              if (pl.customOrder != null && !validIds(pl.customOrder)) throw new Error('备份歌单排序列表格式无效');
            }
            if (parsed.stats) {
              if ('recentPlays' in parsed.stats && parsed.stats.recentPlays !== undefined && !Array.isArray(parsed.stats.recentPlays)) {
                throw new Error('备份最近播放记录格式无效');
              }
              if ('playHistory' in parsed.stats && parsed.stats.playHistory !== undefined && !Array.isArray(parsed.stats.playHistory)) {
                throw new Error('备份播放历史记录格式无效');
              }
            }
            return true;
          }

          async function applyBackupPayload(parsed, mode = restoreMode) {
            validateBackupPayloadEnvelope(parsed);
            const isMerge = mode === 'merge';
            const manifest = isPlainRecord(parsed.trackManifest) ? parsed.trackManifest : {};
            const currentById = new Set(state.tracks.map((t) => t.id));
            const lookupIdx = createTrackLookupIndex(state.tracks);
            const protectedIds = (hasOnlineSources() && typeof OnlineBridge.collectBackupProtectedIds === 'function')
              ? OnlineBridge.collectBackupProtectedIds(parsed)
              : new Set();
            const remappedCache = new Map();
            const unresolvedIds = new Set();
            let remappedCount = 0;

            const remapTrackId = (oldId) => {
              if (!oldId) return oldId;
              if (currentById.has(oldId)) return oldId;
              if (protectedIds.has(oldId)) return oldId;
              if (remappedCache.has(oldId)) return remappedCache.get(oldId);
              const info = manifest[oldId];
              if (info && typeof info === 'object') {
                const match = findDuplicateTrack({
                  fileName: info.fileName || '',
                  title: info.title || '',
                  artist: info.artist || '',
                  album: info.album || '',
                  index: lookupIdx,
                  checkVariant: true,
                  strictAmbiguity: true
                });
                if (match) {
                  remappedCache.set(oldId, match.id);
                  remappedCount++;
                  return match.id;
                }
                unresolvedIds.add(oldId);
              }
              remappedCache.set(oldId, oldId);
              return oldId;
            };

            const remapRecordMap = (obj) => {
              if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
              const out = {};
              for (const [k, v] of Object.entries(obj)) {
                out[remapTrackId(k)] = v;
              }
              return out;
            };

            // Stage 1: Validate and compute EVERY next field into local staging variables (ZERO mutation to `state`!)
            let nextPlaylists = undefined;
            if (Array.isArray(parsed.playlists)) {
              const incomingPls = parsed.playlists.map((pl) => {
                if (!pl || typeof pl !== 'object') throw new Error('备份歌单条目损坏');
                const nextIds = [...new Set(pl.trackIds.map(remapTrackId))];
                if (hasOnlineSources() && typeof OnlineBridge.normalizeBackupPlaylist === 'function') {
                  return OnlineBridge.normalizeBackupPlaylist(pl, nextIds, remapTrackId);
                }
                const cleanPl = {
                  id: pl.id,
                  name: pl.name || '未命名歌单',
                  trackIds: nextIds
                };
                if (pl.cover) cleanPl.cover = pl.cover;
                if (pl.sortMode) cleanPl.sortMode = pl.sortMode;
                if (pl.createdAt) cleanPl.createdAt = pl.createdAt;
                if (Array.isArray(pl.customOrder)) cleanPl.customOrder = pl.customOrder.map(remapTrackId);
                return cleanPl;
              });
              if (isMerge) {
                const cloned = (state.playlists || []).map((p) => ({ ...p, trackIds: [...(p.trackIds || [])] }));
                const byId = new Map(cloned.map((p) => [p.id, p]));
                for (const inc of incomingPls) {
                  const exist = byId.get(inc.id);
                  if (exist) {
                    exist.trackIds = [...new Set([...(exist.trackIds || []), ...(inc.trackIds || [])])];
                    if (hasOnlineSources() && typeof OnlineBridge.mergeBackupPlaylistExtra === 'function') {
                      OnlineBridge.mergeBackupPlaylistExtra(exist, inc);
                    }
                  } else {
                    cloned.push(inc);
                    byId.set(inc.id, inc);
                  }
                }
                nextPlaylists = cloned;
              } else {
                nextPlaylists = incomingPls;
              }
            }

            let nextStats = undefined;
            if (parsed.stats && typeof parsed.stats === 'object') {
              const inc = { ...parsed.stats };
              if (inc.trackPlays) inc.trackPlays = remapRecordMap(inc.trackPlays);
              if (Array.isArray(inc.recentPlays)) {
                inc.recentPlays = inc.recentPlays.map((item) => {
                  if (!item || typeof item !== 'object') throw new Error('备份最近播放记录损坏');
                  return { ...item, trackId: remapTrackId(item.trackId) };
                });
              }
              if (Array.isArray(inc.playHistory)) {
                inc.playHistory = inc.playHistory.map((item) => {
                  if (!item || typeof item !== 'object') throw new Error('备份播放历史记录损坏');
                  return { ...item, trackId: remapTrackId(item.trackId) };
                });
              }
              if (isMerge) {
                const mergedPlays = { ...(state.stats.trackPlays || {}) };
                for (const [k, v] of Object.entries(inc.trackPlays || {})) {
                  mergedPlays[k] = Math.max(Number(mergedPlays[k] || 0), Number(v || 0));
                }
                const mergedDaily = { ...(state.stats.dailySeconds || {}) };
                for (const [d, sec] of Object.entries(inc.dailySeconds || {})) {
                  mergedDaily[d] = Math.max(Number(mergedDaily[d] || 0), Number(sec || 0));
                }
                const getTs = (x) => Number(x?.at || x?.playedAt || x?.ts || 0);
                const seenHist = new Set((state.stats.playHistory || []).map((x) => `${x.trackId}@${getTs(x)}`));
                const mergedHist = [...(state.stats.playHistory || [])];
                for (const item of (inc.playHistory || inc.recentPlays || [])) {
                  const ts = getTs(item);
                  const key = `${item.trackId}@${ts}`;
                  if (!seenHist.has(key)) {
                    mergedHist.push({ trackId: item.trackId, at: ts || Date.now() });
                    seenHist.add(key);
                  }
                }
                mergedHist.sort((a, b) => getTs(b) - getTs(a));
                nextStats = {
                  ...state.stats,
                  totalSeconds: Math.max(Number(state.stats.totalSeconds || 0), Number(inc.totalSeconds || 0)),
                  totalPlays: Math.max(Number(state.stats.totalPlays || 0), Number(inc.totalPlays || 0)),
                  trackPlays: mergedPlays,
                  dailySeconds: mergedDaily,
                  playHistory: mergedHist.slice(0, 2000),
                  recentPlays: mergedHist.slice(0, 30)
                };
              } else {
                nextStats = { ...state.stats, ...inc };
              }
            }

            const nextLyricOffsets = parsed.lyricOffsets
              ? (isMerge ? { ...state.lyricOffsets, ...remapRecordMap(parsed.lyricOffsets) } : remapRecordMap(parsed.lyricOffsets))
              : undefined;
            const nextCustomMeta = parsed.customMeta
              ? (isMerge ? { ...state.customMeta, ...remapRecordMap(parsed.customMeta) } : remapRecordMap(parsed.customMeta))
              : undefined;
            const nextCustomLyrics = parsed.customLyrics
              ? (isMerge ? { ...state.customLyrics, ...remapRecordMap(parsed.customLyrics) } : remapRecordMap(parsed.customLyrics))
              : undefined;
            const nextLyricNotes = parsed.lyricNotes && typeof parsed.lyricNotes === 'object'
              ? (isMerge ? { ...(state.lyricNotes || {}), ...remapRecordMap(parsed.lyricNotes) } : remapRecordMap(parsed.lyricNotes))
              : undefined;
            const nextSortMode = parsed.sortMode || undefined;
            const nextLibViewMode = (parsed.libViewMode === 'canvas' || parsed.libViewMode === 'coverflow' || parsed.libViewMode === 'list') ? parsed.libViewMode : undefined;
            const nextCustomTrackOrder = Array.isArray(parsed.customTrackOrder)
              ? (() => {
                  const r = [...new Set(parsed.customTrackOrder.map(remapTrackId))];
                  return isMerge ? [...new Set([...(state.customTrackOrder || []), ...r])] : r;
                })()
              : undefined;
            const nextAlbumSortMode = parsed.albumSortMode || undefined;
            const nextArtistSortMode = parsed.artistSortMode || undefined;
            const nextCustomAlbumOrder = Array.isArray(parsed.customAlbumOrder)
              ? (isMerge ? [...new Set([...(state.customAlbumOrder || []), ...parsed.customAlbumOrder])] : [...new Set(parsed.customAlbumOrder)])
              : undefined;
            const nextCustomArtistOrder = Array.isArray(parsed.customArtistOrder)
              ? (isMerge ? [...new Set([...(state.customArtistOrder || []), ...parsed.customArtistOrder])] : [...new Set(parsed.customArtistOrder)])
              : undefined;
            const nextFavoriteAlbums = Array.isArray(parsed.favoriteAlbums)
              ? (isMerge ? [...new Set([...(state.favoriteAlbums || []), ...parsed.favoriteAlbums])] : [...new Set(parsed.favoriteAlbums)])
              : undefined;
            const nextFavoriteArtists = Array.isArray(parsed.favoriteArtists)
              ? (isMerge ? [...new Set([...(state.favoriteArtists || []), ...parsed.favoriteArtists])] : [...new Set(parsed.favoriteArtists)])
              : undefined;
            const nextFavoriteTrackIds = Array.isArray(parsed.favoriteTrackIds)
              ? (() => {
                  const incFavIds = parsed.favoriteTrackIds.map(remapTrackId);
                  return isMerge ? [...new Set([...(state.favoriteTrackIds || []), ...incFavIds])] : [...new Set(incFavIds)];
                })()
              : undefined;
            const nextPlayMode = parsed.playMode || undefined;

            let nextAudioFx = undefined;
            if (parsed.audioFx && typeof parsed.audioFx === 'object') {
              const nextFx = {
                ...state.audioFx,
                fadeEnabled: Boolean(parsed.audioFx.fadeEnabled),
                fadeSecs: Number(parsed.audioFx.fadeSecs) > 0 ? Number(parsed.audioFx.fadeSecs) : state.audioFx.fadeSecs,
                eqEnabled: Boolean(parsed.audioFx.eqEnabled),
                eqPreset: parsed.audioFx.eqPreset || state.audioFx.eqPreset || 'flat',
                reverbPreset: REVERB_PRESETS[parsed.audioFx.reverbPreset] ? parsed.audioFx.reverbPreset : 'off',
                loudnessEnabled: parsed.audioFx.loudnessEnabled !== false,
                gaplessEnabled: parsed.audioFx.gaplessEnabled !== false,
                eqGains: Array.isArray(parsed.audioFx.eqGains) && parsed.audioFx.eqGains.length === 5
                  ? parsed.audioFx.eqGains.map((v) => Math.max(-12, Math.min(12, Number(v) || 0)))
                  : [0, 0, 0, 0, 0]
              };
              if (hasOnlineSources() && typeof OnlineBridge.restoreAudioFxExtra === 'function') {
                OnlineBridge.restoreAudioFxExtra(nextFx, parsed.audioFx);
              }
              nextAudioFx = nextFx;
            }
            const nextTrackLoudness = parsed.trackLoudness && typeof parsed.trackLoudness === 'object'
              ? (isMerge ? { ...state.trackLoudness, ...remapRecordMap(parsed.trackLoudness) } : remapRecordMap(parsed.trackLoudness))
              : undefined;
            const nextPlaybackRate = (Number.isFinite(parsed.playbackRate) && parsed.playbackRate > 0) ? parsed.playbackRate : undefined;

            const wallpaperKvRecords = [];
            let nextDiy = undefined;
            if (parsed.diy && typeof parsed.diy === 'object') {
              const incomingDiy = { ...parsed.diy };
              if (incomingDiy.showWaves === false) incomingDiy.waveStyle = 'off';
              delete incomingDiy.showWaves;
              if (incomingDiy.homeBgUrl) {
                wallpaperKvRecords.push({ key: 'homeBgDataUrl', value: incomingDiy.homeBgUrl });
              } else {
                delete incomingDiy.homeBgUrl;
              }
              if (incomingDiy.homeBgLandscapeUrl) {
                wallpaperKvRecords.push({ key: 'homeBgLandscapeDataUrl', value: incomingDiy.homeBgLandscapeUrl });
              } else {
                delete incomingDiy.homeBgLandscapeUrl;
              }
              if (incomingDiy.playerBgUrl) {
                wallpaperKvRecords.push({ key: 'playerBgDataUrl', value: incomingDiy.playerBgUrl });
              } else {
                delete incomingDiy.playerBgUrl;
              }
              if (incomingDiy.playerBgLandscapeUrl) {
                wallpaperKvRecords.push({ key: 'playerBgLandscapeDataUrl', value: incomingDiy.playerBgLandscapeUrl });
              } else {
                delete incomingDiy.playerBgLandscapeUrl;
              }
              nextDiy = { ...state.diy, ...incomingDiy };
              if (incomingDiy.accentMode === 'glass' || incomingDiy.accentMode === 'cover' || incomingDiy.accentMode === 'ice') {
                nextDiy.accentMode = incomingDiy.accentMode;
              } else if (typeof incomingDiy.dynamicAccent === 'boolean') {
                nextDiy.accentMode = incomingDiy.dynamicAccent ? 'cover' : 'ice';
              } else {
                const curMode = typeof getGlobalAccentMode === 'function'
                  ? getGlobalAccentMode(state.diy)
                  : ((state.diy?.accentMode === 'cover' || state.diy?.accentMode === 'ice') ? state.diy.accentMode : 'glass');
                nextDiy.accentMode = curMode;
              }
              nextDiy.dynamicAccent = nextDiy.accentMode === 'cover';
            }

            // Stage optional online backup state BEFORE commit so Lab & Public write everything in ONE atomic dbPutBatch!
            const stagedOnlineExtra = (hasOnlineSources() && typeof OnlineBridge.stageBackupExtra === 'function')
              ? OnlineBridge.stageBackupExtra(parsed, isMerge, remapTrackId)
              : null;

            // Preserve pendingBackupManifest entries that are STILL referenced by remaining playlists/stats/favorites/lyrics after partial or full restore!
            const effPlaylists = nextPlaylists !== undefined ? nextPlaylists : state.playlists;
            const effStats = nextStats !== undefined ? nextStats : state.stats;
            const effFavIds = nextFavoriteTrackIds !== undefined ? nextFavoriteTrackIds : state.favoriteTrackIds;
            const effCustomOrder = nextCustomTrackOrder !== undefined ? nextCustomTrackOrder : state.customTrackOrder;
            const effLyricOffsets = nextLyricOffsets !== undefined ? nextLyricOffsets : state.lyricOffsets;
            const effCustomMeta = nextCustomMeta !== undefined ? nextCustomMeta : state.customMeta;
            const effCustomLyrics = nextCustomLyrics !== undefined ? nextCustomLyrics : state.customLyrics;
            const effLyricNotes = nextLyricNotes !== undefined ? nextLyricNotes : state.lyricNotes;
            const effTrackLoudness = nextTrackLoudness !== undefined ? nextTrackLoudness : state.trackLoudness;
            const stillReferencedIds = new Set();
            for (const pl of (effPlaylists || [])) {
              for (const tid of (pl?.trackIds || [])) if (tid) stillReferencedIds.add(tid);
              for (const tid of (pl?.customOrder || [])) if (tid) stillReferencedIds.add(tid);
            }
            for (const tid of (effFavIds || [])) if (tid) stillReferencedIds.add(tid);
            for (const tid of (effCustomOrder || [])) if (tid) stillReferencedIds.add(tid);
            for (const k of Object.keys(effStats?.trackPlays || {})) if (k) stillReferencedIds.add(k);
            for (const it of (effStats?.recentPlays || [])) if (it?.trackId) stillReferencedIds.add(it.trackId);
            for (const it of (effStats?.playHistory || [])) if (it?.trackId) stillReferencedIds.add(it.trackId);
            for (const mapObj of [effLyricOffsets, effCustomMeta, effCustomLyrics, effLyricNotes, effTrackLoudness]) {
              for (const k of Object.keys(mapObj || {})) if (k) stillReferencedIds.add(k);
            }

            const nextPendingManifest = {};
            for (const [k, v] of Object.entries(state.pendingBackupManifest || {})) {
              if (k && v && typeof v === 'object' && stillReferencedIds.has(k) && !currentById.has(k)) {
                nextPendingManifest[k] = { ...v };
              }
            }
            for (const uid of unresolvedIds) {
              const info = manifest[uid];
              if (info && typeof info === 'object') {
                nextPendingManifest[uid] = {
                  fileName: info.fileName || '',
                  title: info.title || '',
                  artist: info.artist || '',
                  album: info.album || ''
                };
              }
            }

            // Stage 2: Snapshot prior state, apply staged fields, atomically persist to IndexedDB in ONE transaction, rollback on write failure
            const rollbackSnapshot = {
              playlists: state.playlists,
              stats: state.stats,
              lyricOffsets: state.lyricOffsets,
              customMeta: state.customMeta,
              customLyrics: state.customLyrics,
              lyricNotes: state.lyricNotes,
              sortMode: state.sortMode,
              libViewMode: state.libViewMode,
              customTrackOrder: state.customTrackOrder,
              albumSortMode: state.albumSortMode,
              artistSortMode: state.artistSortMode,
              customAlbumOrder: state.customAlbumOrder,
              customArtistOrder: state.customArtistOrder,
              favoriteAlbums: state.favoriteAlbums,
              favoriteArtists: state.favoriteArtists,
              favoriteTrackIds: state.favoriteTrackIds,
              playMode: state.playMode,
              audioFx: state.audioFx,
              trackLoudness: state.trackLoudness,
              playbackRate: state.playbackRate,
              diy: state.diy,
              pendingBackupManifest: state.pendingBackupManifest
            };
            const onlineRollback = (stagedOnlineExtra && typeof OnlineBridge.applyStagedBackupExtra === 'function')
              ? OnlineBridge.applyStagedBackupExtra(stagedOnlineExtra)
              : null;

            if (nextPlaylists !== undefined) state.playlists = nextPlaylists;
            if (nextStats !== undefined) state.stats = nextStats;
            if (nextLyricOffsets !== undefined) state.lyricOffsets = nextLyricOffsets;
            if (nextCustomMeta !== undefined) state.customMeta = nextCustomMeta;
            if (nextCustomLyrics !== undefined) state.customLyrics = nextCustomLyrics;
            if (nextLyricNotes !== undefined) state.lyricNotes = nextLyricNotes;
            if (nextSortMode !== undefined) state.sortMode = nextSortMode;
            if (nextLibViewMode !== undefined) state.libViewMode = nextLibViewMode;
            if (nextCustomTrackOrder !== undefined) state.customTrackOrder = nextCustomTrackOrder;
            if (nextAlbumSortMode !== undefined) state.albumSortMode = nextAlbumSortMode;
            if (nextArtistSortMode !== undefined) state.artistSortMode = nextArtistSortMode;
            if (nextCustomAlbumOrder !== undefined) state.customAlbumOrder = nextCustomAlbumOrder;
            if (nextCustomArtistOrder !== undefined) state.customArtistOrder = nextCustomArtistOrder;
            if (nextFavoriteAlbums !== undefined) state.favoriteAlbums = nextFavoriteAlbums;
            if (nextFavoriteArtists !== undefined) state.favoriteArtists = nextFavoriteArtists;
            if (nextFavoriteTrackIds !== undefined) state.favoriteTrackIds = nextFavoriteTrackIds;
            if (nextPlayMode !== undefined) state.playMode = nextPlayMode;
            if (nextAudioFx !== undefined) state.audioFx = nextAudioFx;
            if (nextTrackLoudness !== undefined) state.trackLoudness = nextTrackLoudness;
            if (nextPlaybackRate !== undefined) state.playbackRate = nextPlaybackRate;
            if (nextDiy !== undefined) state.diy = nextDiy;
            state.pendingBackupManifest = nextPendingManifest;

            let persisted = false;
            try {
              const kvRecords = [...wallpaperKvRecords, buildAppStatePayload()];
              persisted = typeof dbPutBatch === 'function'
                ? await dbPutBatch('kv', kvRecords)
                : await saveAppState(true);
            } catch {
              persisted = false;
            }

            if (!persisted) {
              Object.assign(state, rollbackSnapshot);
              if (onlineRollback && typeof OnlineBridge.rollbackBackupExtra === 'function') {
                OnlineBridge.rollbackBackupExtra(onlineRollback);
              }
              throw new Error('写入本地存储失败（存储空间可能不足）');
            }

            if (nextPlaylists !== undefined && hasOnlineSources() && typeof OnlineBridge.hydratePlaylistTracks === 'function') {
              OnlineBridge.hydratePlaylistTracks(state.playlists);
            }
            if (stagedOnlineExtra && typeof OnlineBridge.finalizeBackupExtra === 'function') {
              OnlineBridge.finalizeBackupExtra(stagedOnlineExtra);
            }
            if (nextPlayMode !== undefined && typeof updatePlayModeButton === 'function') {
              updatePlayModeButton();
            }
            if (nextAudioFx !== undefined) {
              if (typeof applyAudioFxUI === 'function') applyAudioFxUI();
              if (typeof applyEqNodeGains === 'function') applyEqNodeGains();
              if (typeof applySpatialReverb === 'function') applySpatialReverb();
            }
            if (nextPlaybackRate !== undefined) {
              audio.playbackRate = nextPlaybackRate;
            }
            applyDiySettings();
            renderLibrary();
            renderPlaylists();
            renderStats();
            refreshStatsUI();
            return remappedCount;
          }

          // ---------------- WebDAV HTTP Client (CapacitorHttp -> fetch fallback) ----------------
          function syncAutoBackupUI() {
            const days = Number(wdCfg.autoIntervalDays || 0);
            document.querySelectorAll('.wd-auto-days-btn').forEach((btn) => {
              const active = Number(btn.dataset.wdAutoDays || 0) === days;
              btn.className = active
                ? 'wd-auto-days-btn py-1.5 rounded-xl text-[11px] font-semibold bg-white text-zinc-950 transition'
                : 'wd-auto-days-btn py-1.5 rounded-xl text-[11px] font-semibold bg-white/8 text-white/75 hover:bg-white/15 transition';
            });
            const keep = Number(wdCfg.autoKeepCount ?? 10);
            document.querySelectorAll('.wd-auto-keep-btn').forEach((btn) => {
              const active = Number(btn.dataset.wdKeep || 0) === keep;
              btn.className = active
                ? 'wd-auto-keep-btn px-2 py-1 rounded-lg text-[10px] font-semibold bg-white text-zinc-950 transition'
                : 'wd-auto-keep-btn px-2 py-1 rounded-lg text-[10px] font-semibold bg-white/8 text-white/70 transition';
            });
            if ($('chk-wd-auto-dated')) $('chk-wd-auto-dated').checked = wdCfg.autoDated !== false;
            if ($('chk-wd-require-enc')) $('chk-wd-require-enc').checked = Boolean(wdCfg.requireEncryption);
            if ($('chk-wd-remember-pass')) $('chk-wd-remember-pass').checked = Boolean(wdCfg.rememberPass);
            const hint = $('wd-auto-next-hint');
            if (hint) {
              const hasEncPass = Boolean(String($('bk-encrypt-pass')?.value || '').trim());
              if (!days) {
                hint.textContent = '已关闭';
              } else if (!wdCfg.url) {
                hint.textContent = '请先填写 WebDAV 地址';
              } else if (isLegacyAutoSchedule(wdCfg)) {
                hint.textContent = '旧版计划已暂停（请重选周期并确认范围与加密）';
              } else if (wdCfg.requireEncryption && !hasEncPass) {
                hint.textContent = '已暂停（需输入加密口令）';
              } else if (wdCfg.lastAutoBackupAt) {
                const nextDt = new Date(wdCfg.lastAutoBackupAt + days * 86400000);
                const nextStr = `${nextDt.getFullYear()}-${String(nextDt.getMonth() + 1).padStart(2, '0')}-${String(nextDt.getDate()).padStart(2, '0')}`;
                hint.textContent = `下次预计 ${nextStr}`;
              } else {
                hint.textContent = `已开启 · 待首次自动备份`;
              }
            }
          }

          async function persistWebDavConfig() {
            const wantRemember = Boolean(wdCfg.rememberPass);
            const password = sessionWdPass || wdCfg.pass || '';
            const available = hasNativeSecretStore();
            const failed = wantRemember && (!available || (Boolean(password) && !(await nativeSecretSet(WD_SECRET_KEY, password))));
            if (failed) {
              sessionWdPass = password;
              wdCfg.rememberPass = false;
              if ($('chk-wd-remember-pass')) $('chk-wd-remember-pass').checked = false;
              showToast('安全存储不可用，WebDAV 密码仅在本次会话生效');
            }
            wdCfg.pass = '';
            if (available && (!wdCfg.rememberPass || !password)) await nativeSecretDelete(WD_SECRET_KEY);
            // Never let an unavailable bridge, a timeout or a failed migration write a password to IndexedDB.
            const saved = await dbPut('kv', { key: WD_KV_KEY, value: { ...wdCfg, pass: '' } });
            if (!saved) {
              // An aborted migration must not leave an old plaintext record behind.
              const old = await dbGet('kv', WD_KV_KEY).catch(() => null);
              if (old?.value?.pass) await dbDelete('kv', WD_KV_KEY);
              showToast('WebDAV 配置保存失败');
            }
            return saved && !failed;
          }

          let wdInputsLoaded = false;

          async function loadWebDavConfig(syncInputs = false) {
            let needPersistMigration = false;
            try {
              const rec = await dbGet('kv', WD_KV_KEY);
              if (rec && rec.value && typeof rec.value === 'object') {
                const rawCfg = rec.value;
                const hadLegacySchedule =
                  Number(rawCfg.autoIntervalDays || 0) > 0 &&
                  (Number(rawCfg.autoPolicyVersion || 0) < AUTO_POLICY_VERSION ||
                    !rawCfg.autoScope ||
                    typeof rawCfg.autoScope !== 'object' ||
                    typeof rawCfg.requireEncryption !== 'boolean');
                const rememberFlag = typeof rawCfg.rememberPass === 'boolean' ? rawCfg.rememberPass : false;
                wdCfg = {
                  ...wdCfg,
                  ...rawCfg,
                  rememberPass: rememberFlag,
                  autoPolicyVersion: hadLegacySchedule ? 1 : Number(rawCfg.autoPolicyVersion || 0),
                  legacyAutoPaused: hadLegacySchedule ? true : Boolean(rawCfg.legacyAutoPaused)
                };
                if (hadLegacySchedule && !rawCfg.legacyAutoPaused) {
                  needPersistMigration = true;
                }
                // Strip old plaintext even when the secure store cannot accept it.
                if (rawCfg.pass) {
                  if (rememberFlag && !sessionWdPass) sessionWdPass = rawCfg.pass;
                  wdCfg.pass = '';
                  needPersistMigration = true;
                } else if (rememberFlag && !sessionWdPass && hasNativeSecretStore()) {
                  sessionWdPass = await nativeSecretGet(WD_SECRET_KEY);
                }
              }
            } catch {}
            if (needPersistMigration) {
              await persistWebDavConfig();
            }
            if (wdCfg.autoScope && typeof wdCfg.autoScope === 'object') {
              applyScopeToCheckboxes(wdCfg.autoScope);
            }
            if (syncInputs) {
              const active = document.activeElement;
              const isEditingWd = active && ['wd-url', 'wd-user', 'wd-pass', 'wd-filename'].includes(active.id);
              if (!isEditingWd && !wdInputsLoaded) {
                if ($('wd-url')) $('wd-url').value = wdCfg.url || '';
                if ($('wd-user')) $('wd-user').value = wdCfg.user || '';
                if ($('wd-pass')) $('wd-pass').value = wdCfg.rememberPass ? (sessionWdPass || wdCfg.pass || '') : sessionWdPass;
                if ($('wd-filename')) $('wd-filename').value = wdCfg.filename || 'feng-music-backup.json';
                wdInputsLoaded = true;
              }
            }
            updateWebDavBadge(
              isLegacyAutoSchedule(wdCfg) ? '旧计划已暂停' : (wdCfg.url ? '已保存配置' : '未配置'),
              isLegacyAutoSchedule(wdCfg) ? false : Boolean(wdCfg.url)
            );
            syncAutoBackupUI();
          }

          async function saveWebDavConfigFromInputs() {
            const rememberPass = $('chk-wd-remember-pass') ? Boolean($('chk-wd-remember-pass').checked) : Boolean(wdCfg.rememberPass);
            const rawPass = String($('wd-pass')?.value || '');
            sessionWdPass = rawPass;
            const prevUrl = wdCfg.url;
            const nextUrl = normalizeDirUrl($('wd-url')?.value || '');
            wdCfg = {
              ...wdCfg,
              url: nextUrl,
              user: String($('wd-user')?.value || '').trim(),
              pass: rememberPass ? rawPass : '',
              rememberPass,
              allowLanHttp: prevUrl && prevUrl !== nextUrl ? false : Boolean(wdCfg.allowLanHttp),
              filename: sanitizeFilename($('wd-filename')?.value || 'feng-music-backup.json'),
              autoDated: $('chk-wd-auto-dated') ? Boolean($('chk-wd-auto-dated').checked) : (wdCfg.autoDated !== false),
              requireEncryption: $('chk-wd-require-enc') ? Boolean($('chk-wd-require-enc').checked) : Boolean(wdCfg.requireEncryption),
              autoScope: getScope()
            };
            if ($('wd-url')) $('wd-url').value = wdCfg.url;
            if ($('wd-filename')) $('wd-filename').value = wdCfg.filename;
            await persistWebDavConfig();
            syncAutoBackupUI();
            return wdCfg;
          }

          function updateWebDavBadge(text, ok = null) {
            const b = $('wd-status-badge');
            if (!b) return;
            b.textContent = text;
            b.className = ok === true
              ? 'px-2 py-0.5 rounded-full bg-emerald-500/20 text-[10px] font-medium text-emerald-200 shrink-0'
              : ok === false
              ? 'px-2 py-0.5 rounded-full bg-rose-500/20 text-[10px] font-medium text-rose-200 shrink-0'
              : 'px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-medium text-white/65 shrink-0';
          }

          async function davRequest(method, url, { headers = {}, data = undefined, timeoutMs = 15000, silent = false } = {}) {
            await assertWebDavTransportSafe(url, silent);
            const reqHeaders = { ...headers };
            const effPass = getEffectiveWdPass();
            if (wdCfg.user || effPass) {
              reqHeaders['Authorization'] = encodeBasicAuth(wdCfg.user, effPass);
            }
            if (hasNativeHttp()) {
              const opts = { method, url, headers: reqHeaders, responseType: 'text', connectTimeout: timeoutMs, readTimeout: timeoutMs };
              if (data !== undefined) opts.data = data;
              const res = await window.Capacitor.Plugins.CapacitorHttp.request(opts);
              const text = typeof res.data === 'string' ? res.data : (res.data != null ? JSON.stringify(res.data) : '');
              return { status: Number(res.status || 0), text };
            }
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
            try {
              const resp = await fetch(url, {
                method,
                headers: reqHeaders,
                body: data !== undefined ? data : undefined,
                signal: ctrl ? ctrl.signal : undefined
              });
              const text = await resp.text();
              return { status: resp.status, text };
            } finally {
              if (timer) clearTimeout(timer);
            }
          }

          async function pruneOldAutoBackups() {
            const keep = Number(wdCfg.autoKeepCount ?? 10);
            if (!keep || keep <= 0 || !wdCfg.url) return;
            try {
              const res = await davRequest('PROPFIND', wdCfg.url, { headers: { Depth: '1' } });
              if (res.status < 200 || res.status >= 300) return;
              const files = parsePropfindJsonFiles(res.text, wdCfg.url)
                .filter((f) => /^FENG-MUSIC-auto-\d{4}-\d{2}-\d{2}\.json$/i.test(f.name));
              if (files.length <= keep) return;
              const toDelete = files.slice(keep);
              for (const oldFile of toDelete) {
                await davRequest('DELETE', wdCfg.url + encodeURIComponent(oldFile.name)).catch(() => {});
              }
            } catch {}
          }

          function parsePropfindJsonFiles(xmlText, baseDirUrl) {
            const items = [];
            try {
              const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
              const responses = Array.from(doc.getElementsByTagName('*')).filter((el) => (el.localName || '').toLowerCase() === 'response');
              const basePath = new URL(baseDirUrl).pathname.replace(/\/+$/, '');
              for (const resp of responses) {
                const findText = (tag) => {
                  const el = Array.from(resp.getElementsByTagName('*')).find((n) => (n.localName || '').toLowerCase() === tag);
                  return el ? (el.textContent || '').trim() : '';
                };
                const href = findText('href');
                if (!href) continue;
                let decodedName = '';
                try {
                  const p = new URL(href, baseDirUrl).pathname.replace(/\/+$/, '');
                  if (p === basePath) continue;
                  decodedName = decodeURIComponent(p.split('/').pop() || '');
                } catch {
                  decodedName = decodeURIComponent(href.split('/').filter(Boolean).pop() || '');
                }
                if (!decodedName || !decodedName.toLowerCase().endsWith('.json')) continue;
                const size = Number(findText('getcontentlength') || 0);
                const modified = findText('getlastmodified') || '';
                items.push({ name: decodedName, size, modified });
              }
            } catch {}
            items.sort((a, b) => {
              const td = (Date.parse(b.modified) || 0) - (Date.parse(a.modified) || 0);
              if (td !== 0) return td;
              const dateKey = (n) => {
                const m = String(n || '').match(/(\d{4}-\d{2}-\d{2}(?:[_T]\d{2}-\d{2})?)/);
                return m ? m[1] : '';
              };
              return dateKey(b.name).localeCompare(dateKey(a.name));
            });
            return items;
          }

          function isFengBackupFilename(name) {
            const n = String(name || '').trim();
            if (!n || !n.toLowerCase().endsWith('.json')) return false;
            const configured = sanitizeFilename(wdCfg.filename);
            const lastUp = wdCfg.lastUploadedFilename ? sanitizeFilename(wdCfg.lastUploadedFilename) : '';
            if (n === configured || (lastUp && n === lastUp)) return true;
            if (/^FENG-MUSIC(?:-(?:auto|backup))?-[\w.-]+\.json$/i.test(n)) return true;
            if (/^feng-music-backup[\w.-]*\.json$/i.test(n)) return true;
            return false;
          }

          async function resolveLatestWebDavFilename() {
            const fallback = sanitizeFilename(wdCfg.lastUploadedFilename || wdCfg.filename);
            if (!wdCfg.url) return fallback;
            try {
              const res = await davRequest('PROPFIND', wdCfg.url, { headers: { Depth: '1' } });
              if (res.status >= 200 && res.status < 300 && res.text) {
                const files = parsePropfindJsonFiles(res.text, wdCfg.url).filter((f) => isFengBackupFilename(f.name));
                if (files.length && files[0].name) return files[0].name;
              }
            } catch {}
            return fallback;
          }

          function formatBytes(n) {
            if (!n || n <= 0) return '';
            if (n < 1024) return `${n} B`;
            if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
            return `${(n / (1024 * 1024)).toFixed(2)} MB`;
          }

          async function ensureWebDavReady() {
            const cfg = await saveWebDavConfigFromInputs();
            if (!cfg.url) {
              showToast('请先填写 WebDAV 服务器地址');
              return false;
            }
            return true;
          }

          async function testWebDavConnection() {
            if (!(await ensureWebDavReady())) return;
            updateWebDavBadge('连接中...', null);
            try {
              let res = await davRequest('PROPFIND', wdCfg.url, { headers: { Depth: '0' } });
              if (res.status === 404) {
                const mk = await davRequest('MKCOL', wdCfg.url);
                if (mk.status >= 200 && mk.status < 300) {
                  res = await davRequest('PROPFIND', wdCfg.url, { headers: { Depth: '0' } });
                }
              }
              if (res.status >= 200 && res.status < 300) {
                updateWebDavBadge('已连接', true);
                showToast('WebDAV 连接成功');
                refreshRemoteList();
              } else if (res.status === 401 || res.status === 403) {
                updateWebDavBadge(`鉴权失败 (${res.status})`, false);
                showToast(`WebDAV 账号或应用密码无效 (${res.status})`);
              } else {
                updateWebDavBadge(`失败 (${res.status || '网络'})`, false);
                showToast(`WebDAV 连接失败 (HTTP ${res.status || 'error'})`);
              }
            } catch (e) {
              updateWebDavBadge('连接异常', false);
              showToast(`WebDAV 连接异常：${e?.message || '请检查地址与网络'}`);
            }
          }

          async function uploadToWebDav(dated = false, silent = false) {
            if (!silent) {
              if (!(await ensureWebDavReady())) return false;
            } else if (!wdCfg.url) {
              return false;
            }
            if (silent && isLegacyAutoSchedule(wdCfg)) {
              updateWebDavBadge('旧计划已暂停', false);
              syncAutoBackupUI();
              return false;
            }
            const encPass = String($('bk-encrypt-pass')?.value || '').trim();
            if (wdCfg.requireEncryption && !encPass) {
              updateWebDavBadge('需加密口令', false);
              syncAutoBackupUI();
              if (!silent) showToast('已开启强制加密备份，请先填写加密口令');
              return false;
            }
            const effectiveScope = (silent && wdCfg.autoScope && typeof wdCfg.autoScope === 'object')
              ? { ...DEFAULT_BACKUP_SCOPE, ...wdCfg.autoScope }
              : getScope();
            const now = new Date();
            const datePart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            const timePart = `${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;
            const fname = dated
              ? (silent ? `FENG-MUSIC-auto-${datePart}.json` : `FENG-MUSIC-${datePart}_${timePart}.json`)
              : sanitizeFilename(wdCfg.filename);
            const targetUrl = wdCfg.url + encodeURIComponent(fname);
            if (!silent) showToast('正在上传备份到 WebDAV...');
            try {
              const jsonStr = await serializeMaybeEncryptedBackup(buildBackupPayload(effectiveScope));
              const putHeaders = { 'Content-Type': 'text/plain; charset=utf-8' };
              let res = await davRequest('PUT', targetUrl, { headers: putHeaders, data: jsonStr, silent });
              if (res.status === 404 || res.status === 409 || res.status === 403) {
                try {
                  const uObj = new URL(wdCfg.url);
                  const segs = uObj.pathname.split('/').filter(Boolean);
                  let cur = uObj.origin + '/';
                  for (let i = 0; i < segs.length; i++) {
                    cur += segs[i] + '/';
                    if (i >= 1) await davRequest('MKCOL', cur, { silent }).catch(() => {});
                  }
                } catch {
                  await davRequest('MKCOL', wdCfg.url, { silent }).catch(() => {});
                }
                res = await davRequest('PUT', targetUrl, { headers: putHeaders, data: jsonStr, silent });
              }
              if (res.status >= 200 && res.status < 300) {
                wdCfg.lastAutoBackupAt = Date.now();
                wdCfg.lastUploadedFilename = fname;
                wdCfg.autoScope = effectiveScope;
                if (encPass) wdCfg.requireEncryption = true;
                await persistWebDavConfig();
                syncAutoBackupUI();
                updateWebDavBadge(silent ? '自动备份已同步' : '已同步', true);
                saveLastBackupNote(silent ? 'WebDAV 自动备份' : 'WebDAV 上传');
                if (dated) {
                  pruneOldAutoBackups().catch(() => {});
                }
                if (!silent) {
                  showToast(`已上传至 WebDAV：${fname}`);
                  refreshRemoteList();
                }
                return true;
              } else {
                if (!silent) {
                  updateWebDavBadge(`上传失败 (${res.status})`, false);
                  showToast(`WebDAV 上传失败 (HTTP ${res.status})`);
                }
                return false;
              }
            } catch (e) {
              if (!silent) {
                updateWebDavBadge('上传异常', false);
                showToast(`WebDAV 上传异常：${e?.message || '请检查网络'}`);
              }
              return false;
            }
          }

          async function maybeRunAutoBackup() {
            if (autoBackupRunning || document.hidden) return;
            await loadWebDavConfig();
            const days = Number(wdCfg.autoIntervalDays || 0);
            if (!days || !wdCfg.url) return;
            if (isLegacyAutoSchedule(wdCfg)) {
              wdCfg.legacyAutoPaused = true;
              updateWebDavBadge('旧计划已暂停', false);
              syncAutoBackupUI();
              return;
            }
            const intervalMs = days * 86400000;
            const last = Number(wdCfg.lastAutoBackupAt || 0);
            if (last && Date.now() - last < intervalMs) return;
            autoBackupRunning = true;
            try {
              await uploadToWebDav(wdCfg.autoDated !== false, true);
            } finally {
              autoBackupRunning = false;
            }
          }

          function confirmOverwriteBackupIfNeeded(sourceLabel, parsed, mode) {
            if (mode !== 'overwrite' || typeof window.confirm !== 'function') return true;
            const curPlCount = (state.playlists || []).length;
            const incPlCount = Array.isArray(parsed?.playlists) ? parsed.playlists.length : null;
            const plDesc = incPlCount !== null ? `歌单：当前 ${curPlCount} 个 → 覆盖为 ${incPlCount} 个` : '歌单：保持不变';
            const sections = [];
            if (Array.isArray(parsed?.playlists)) sections.push('歌单');
            if (parsed?.stats) sections.push('统计');
            if (parsed?.customLyrics || parsed?.customMeta || parsed?.lyricOffsets || parsed?.lyricNotes) sections.push('歌词/元信息');
            if (parsed?.diy || parsed?.audioFx) sections.push('外观/音效');
            const summary = sections.length ? sections.join('、') : '配置项';
            return window.confirm(`即将使用「${sourceLabel}」执行完整覆盖恢复\n涵盖范围：${summary}\n${plDesc}\n\n确认覆盖当前本地数据吗？`);
          }

          async function restoreFromWebDavFile(fname) {
            if (!(await ensureWebDavReady())) return;
            const cleanName = sanitizeFilename(fname || wdCfg.filename);
            const targetUrl = wdCfg.url + encodeURIComponent(cleanName);
            showToast(`正在从 WebDAV 拉取 ${cleanName}...`);
            try {
              const res = await davRequest('GET', targetUrl);
              if (res.status >= 200 && res.status < 300 && res.text) {
                const parsed = await parseMaybeEncryptedBackup(res.text);
                validateBackupPayloadEnvelope(parsed);
                if (!confirmOverwriteBackupIfNeeded(cleanName, parsed, restoreMode)) {
                  showToast('已取消覆盖恢复');
                  return;
                }
                const remapped = await applyBackupPayload(parsed, restoreMode);
                updateWebDavBadge('已恢复', true);
                saveLastBackupNote('WebDAV 恢复');
                showToast(remapped > 0 ? `云端备份恢复成功（已智能关联 ${remapped} 首曲目）` : `已从 ${cleanName} 恢复备份`);
              } else {
                showToast(`未找到云端备份或拉取失败 (HTTP ${res.status})`);
              }
            } catch (e) {
              showToast(`WebDAV 恢复失败：${e?.message || '文件格式无效或网络异常'}`);
            }
          }

          async function deleteWebDavFile(fname) {
            if (!(await ensureWebDavReady())) return;
            const targetUrl = wdCfg.url + encodeURIComponent(fname);
            try {
              const res = await davRequest('DELETE', targetUrl);
              if (res.status >= 200 && res.status < 300) {
                showToast(`已删除云端备份：${fname}`);
                refreshRemoteList();
              } else {
                showToast(`删除失败 (HTTP ${res.status})`);
              }
            } catch {
              showToast('删除云端备份失败');
            }
          }

          async function refreshRemoteList() {
            const box = $('wd-remote-list');
            if (!box) return;
            if (!(await ensureWebDavReady())) return;
            box.innerHTML = '<div class="text-center py-3 text-[11px] text-white/45">正在读取 WebDAV 目录...</div>';
            try {
              const res = await davRequest('PROPFIND', wdCfg.url, { headers: { Depth: '1' } });
              if (res.status < 200 || res.status >= 300) {
                box.innerHTML = `<div class="text-center py-3 text-[11px] text-rose-200/80">读取目录失败 (HTTP ${res.status})</div>`;
                return;
              }
              const files = parsePropfindJsonFiles(res.text, wdCfg.url);
              if (!files.length) {
                box.innerHTML = '<div class="text-center py-3 text-[11px] text-white/45">当前目录暂无 JSON 备份文件</div>';
                return;
              }
              box.innerHTML = files.map((f) => {
                const meta = [formatBytes(f.size), f.modified ? new Date(f.modified).toLocaleString('zh-CN', { hour12: false }) : ''].filter(Boolean).join(' · ');
                return `
                  <div class="rounded-2xl bg-white/5 border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-medium text-white truncate">${escapeHtml(f.name)}</div>
                      <div class="text-[10px] text-white/45 truncate mt-0.5">${escapeHtml(meta || 'JSON 备份')}</div>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                      <button type="button" data-wd-restore="${escapeHtml(f.name)}" class="btn-wd-row-restore px-2.5 py-1 rounded-xl bg-sky-500/20 text-[11px] text-sky-200">恢复</button>
                      <button type="button" data-wd-del="${escapeHtml(f.name)}" class="btn-wd-row-del px-2 py-1 rounded-xl bg-rose-500/15 text-[11px] text-rose-200">删</button>
                    </div>
                  </div>`;
              }).join('');
              box.querySelectorAll('.btn-wd-row-restore').forEach((b) => {
                on(b, 'click', () => restoreFromWebDavFile(b.dataset.wdRestore));
              });
              box.querySelectorAll('.btn-wd-row-del').forEach((b) => {
                on(b, 'click', () => deleteWebDavFile(b.dataset.wdDel));
              });
            } catch (e) {
              box.innerHTML = `<div class="text-center py-3 text-[11px] text-rose-200/80">读取异常：${escapeHtml(e?.message || '请检查网络')}</div>`;
            }
          }

          function open() {
            refreshStatsUI();
            syncRestoreModeUI();
            loadWebDavConfig(true);
            const sc = $('backup-scroll-container');
            if (sc) sc.scrollTop = 0;
            $('view-backup')?.classList.remove('is-scrolled');
            switchView('backup');
          }

          function init() {
            on('btn-backup-back', () => switchView('diy'));
            on('btn-backup-back-compact', () => switchView('diy'));
            on('btn-backup-scroll-top', () => {
              const sc = $('backup-scroll-container');
              if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' });
            });
            const bkScroll = $('backup-scroll-container');
            if (bkScroll) {
              bkScroll.addEventListener('scroll', () => {
                $('view-backup')?.classList.toggle('is-scrolled', bkScroll.scrollTop > 44);
              }, { passive: true });
            }
            document.querySelectorAll('.wd-auto-days-btn').forEach((btn) => {
              on(btn, 'click', async () => {
                const days = Number(btn.dataset.wdAutoDays || 0);
                await saveWebDavConfigFromInputs();
                wdCfg.autoIntervalDays = days;
                wdCfg.autoScope = getScope();
                wdCfg.autoPolicyVersion = AUTO_POLICY_VERSION;
                wdCfg.legacyAutoPaused = false;
                if (days > 0 && String($('bk-encrypt-pass')?.value || '').trim()) {
                  wdCfg.requireEncryption = true;
                }
                await persistWebDavConfig();
                syncAutoBackupUI();
                if (days > 0) {
                  if (!wdCfg.url) {
                    showToast('已选择周期，请先填写并测试 WebDAV 地址');
                  } else {
                    const label = days === 1 ? '每天' : days === 3 ? '每 3 天' : '每周';
                    showToast(`已开启 WebDAV ${label}自动备份`);
                    maybeRunAutoBackup();
                  }
                } else {
                  showToast('已关闭 WebDAV 自动备份');
                }
              });
            });
            ['chk-bk-playlists', 'chk-bk-stats', 'chk-bk-lyrics', 'chk-bk-diy', 'chk-backup-wallpapers'].forEach((id) => {
              on(id, 'change', async () => {
                wdCfg.autoScope = getScope();
                await persistWebDavConfig();
              });
            });
            on('chk-wd-auto-dated', 'change', async () => {
              wdCfg.autoDated = Boolean($('chk-wd-auto-dated')?.checked);
              await persistWebDavConfig();
            });
            on('chk-wd-require-enc', 'change', async () => {
              wdCfg.requireEncryption = Boolean($('chk-wd-require-enc')?.checked);
              await persistWebDavConfig();
              syncAutoBackupUI();
            });
            on('chk-wd-remember-pass', 'change', async () => {
              const remember = Boolean($('chk-wd-remember-pass')?.checked);
              wdCfg.rememberPass = remember;
              const curPass = String($('wd-pass')?.value || '');
              sessionWdPass = curPass;
              wdCfg.pass = remember ? curPass : '';
              if (!(await persistWebDavConfig())) return;
              showToast(remember ? '已开启本地记住 WebDAV 密码' : '已关闭本地记住密码（仅本次会话生效）');
            });
            document.querySelectorAll('.wd-auto-keep-btn').forEach((btn) => {
              on(btn, 'click', async () => {
                wdCfg.autoKeepCount = Number(btn.dataset.wdKeep || 0);
                await persistWebDavConfig();
                syncAutoBackupUI();
                showToast(wdCfg.autoKeepCount > 0 ? `自动备份将保留最近 ${wdCfg.autoKeepCount} 份` : '自动备份快照数已设为不限');
              });
            });
            const encPassEl = $('bk-encrypt-pass');
            if (encPassEl) {
              const syncEncBadge = () => {
                const badge = $('bk-encrypt-badge');
                if (!badge) return;
                const hasPass = Boolean(String(encPassEl.value || '').trim());
                badge.textContent = hasPass ? '已启用 AES-256 加密' : '未加密';
                badge.className = hasPass
                  ? 'px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/20 text-emerald-200 border border-emerald-400/25'
                  : 'px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/10 text-white/60';
                syncAutoBackupUI();
              };
              encPassEl.addEventListener('input', syncEncBadge);
              syncEncBadge();
            }
            setTimeout(() => { maybeRunAutoBackup(); }, 4500);
            document.addEventListener('visibilitychange', () => {
              if (!document.hidden) setTimeout(() => { maybeRunAutoBackup(); }, 2000);
            });
            document.querySelectorAll('.bk-restore-mode-btn').forEach((btn) => {
              on(btn, 'click', () => {
                restoreMode = btn.dataset.bkRestoreMode || 'merge';
                syncRestoreModeUI();
              });
            });
            on('btn-export-backup', async () => {
              const scope = getScope();
              const backupObj = buildBackupPayload();
              let backupJson = '';
              try {
                backupJson = await serializeMaybeEncryptedBackup(backupObj);
              } catch (err) {
                showToast(`导出失败：${err?.message || '加密异常'}`);
                return;
              }
              const encrypted = Boolean(String($('bk-encrypt-pass')?.value || '').trim());
              const backupName = `FENG-MUSIC-backup-${new Date().toISOString().slice(0, 10)}${encrypted ? '.enc' : ''}.json`;
              saveLastBackupNote(encrypted ? '本地加密导出' : '本地导出');
              if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengExport) {
                try {
                  window.webkit.messageHandlers.fengExport.postMessage({ filename: backupName, content: backupJson });
                  return;
                } catch {}
              }
              const blob = new Blob([backupJson], { type: 'application/json' });
              const dlUrl = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = dlUrl;
              a.download = backupName;
              a.click();
              setTimeout(() => { try { URL.revokeObjectURL(dlUrl); } catch {} }, 10000);
              showToast(
                encrypted
                  ? '已导出 AES-256 加密 JSON 备份'
                  : (scope.wallpapers ? '已导出 JSON 备份（含壁纸与跨源快照）' : '已导出轻量 JSON 备份')
              );
            });
            on('btn-import-backup', () => $('backup-import-input').click());
            on('backup-import-input', 'change', async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const parsed = await parseMaybeEncryptedBackup(await file.text());
                validateBackupPayloadEnvelope(parsed);
                if (!confirmOverwriteBackupIfNeeded(file.name || '本地备份文件', parsed, restoreMode)) {
                  showToast('已取消覆盖恢复');
                  e.target.value = '';
                  return;
                }
                const remapped = await applyBackupPayload(parsed, restoreMode);
                saveLastBackupNote('本地恢复');
                showToast(remapped > 0 ? `备份恢复成功（已智能关联 ${remapped} 首跨重装曲目）` : '备份恢复成功');
              } catch (err) {
                showToast(err?.message || '备份文件格式无效');
              }
              e.target.value = '';
            });
            let wdDraftTimer = null;
            ['wd-url', 'wd-user', 'wd-pass', 'wd-filename'].forEach((id) => {
              const inp = $(id);
              if (!inp) return;
              const persistDraft = () => {
                wdInputsLoaded = true;
                const remember = $('chk-wd-remember-pass') ? Boolean($('chk-wd-remember-pass').checked) : Boolean(wdCfg.rememberPass);
                const rawPass = String($('wd-pass')?.value || '');
                sessionWdPass = rawPass;
                const nextUrl = String($('wd-url')?.value || '').trim();
                wdCfg = {
                  ...wdCfg,
                  url: nextUrl,
                  user: String($('wd-user')?.value || '').trim(),
                  pass: remember ? rawPass : '',
                  rememberPass: remember,
                  allowLanHttp: wdCfg.url && wdCfg.url !== nextUrl ? false : Boolean(wdCfg.allowLanHttp),
                  filename: String($('wd-filename')?.value || '').trim() || 'feng-music-backup.json'
                };
                if (wdDraftTimer) clearTimeout(wdDraftTimer);
                wdDraftTimer = setTimeout(() => { persistWebDavConfig(); }, 250);
              };
              inp.addEventListener('input', persistDraft);
              inp.addEventListener('change', persistDraft);
              inp.addEventListener('blur', () => {
                if (wdDraftTimer) { clearTimeout(wdDraftTimer); wdDraftTimer = null; }
                persistWebDavConfig();
              });
            });
            on('btn-wd-test', () => testWebDavConnection());
            on('btn-wd-upload', () => uploadToWebDav(false));
            on('btn-wd-upload-dated', () => uploadToWebDav(true));
            on('btn-wd-restore', async () => {
              if (!(await ensureWebDavReady())) return;
              const latest = await resolveLatestWebDavFilename();
              await restoreFromWebDavFile(latest);
            });
            on('btn-wd-list', () => refreshRemoteList());
          }

          init();
          return { open, refreshStatsUI };
        })();

        // Screen Orientation Lock Controls (Auto / Portrait / Landscape)
        document.querySelectorAll('.diy-orient-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            const mode = btn.dataset.orientMode || 'auto';
            state.diy.orientationMode = mode;
            applyNativeOrientationMode(mode, true);
            applyDiySettings();
            await saveAppState();
            const label = mode === 'portrait' ? '已锁定竖屏模式' : mode === 'landscape' ? '已锁定横屏模式' : '已切换为自动识别方向';
            showToast(label);
          });
        });

        // UI DIY Settings Controls (Dedicated Secondary Sub-Sheets for Home & Player Backgrounds)
        on('btn-open-home-bg-settings', () => openBottomSheet('sheet-home-bg-settings'));
        on('btn-open-player-bg-settings', () => openBottomSheet('sheet-player-bg-settings'));
        const applyGlobalAccentModeChoice = async (nextMode) => {
          const mode = (nextMode === 'cover' || nextMode === 'ice') ? nextMode : 'glass';
          state.diy.accentMode = mode;
          state.diy.dynamicAccent = mode === 'cover';
          applyDiySettings();
          await saveAppState();
          showToast(
            mode === 'glass'
              ? '已切换为液态玻璃风格'
              : mode === 'cover'
              ? '已开启全局封面动态染色'
              : '已切换为经典冰蓝高亮'
          );
        };
        on('btn-diy-haptics', () => {
          state.diy.buttonHaptics = state.diy.buttonHaptics === false;
          syncHapticsButton();
          triggerHaptic();
          saveAppState();
        });
        on('btn-diy-dynamic-accent', async () => {
          const cur = typeof getGlobalAccentMode === 'function' ? getGlobalAccentMode(state.diy) : 'glass';
          const next = cur === 'glass' ? 'cover' : cur === 'cover' ? 'ice' : 'glass';
          await applyGlobalAccentModeChoice(next);
        });
        document.querySelectorAll('.diy-accent-mode-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            await applyGlobalAccentModeChoice(btn.dataset.accentMode || 'glass');
          });
        });
        on('btn-diy-home-upload', () => $('bg-home-input').click());
        on('bg-home-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            state.diy.homeBgUrl = reader.result;
            await dbPut('kv', { key: 'homeBgDataUrl', value: reader.result });
            applyDiySettings();
            showToast('主页背景壁纸已更新');
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-diy-home-reset', async () => {
          state.diy.homeBgUrl = '';
          await dbDelete('kv', 'homeBgDataUrl');
          applyDiySettings();
          showToast('已恢复默认动态流光背景');
        });
        on('btn-diy-home-land-upload', () => $('bg-home-landscape-input').click());
        on('bg-home-landscape-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            state.diy.homeBgLandscapeUrl = reader.result;
            await dbPut('kv', { key: 'homeBgLandscapeDataUrl', value: reader.result });
            applyDiySettings();
            showToast('横屏主页壁纸已更新');
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-diy-home-land-reset', async () => {
          state.diy.homeBgLandscapeUrl = '';
          await dbDelete('kv', 'homeBgLandscapeDataUrl');
          applyDiySettings();
          showToast('已清除横屏主页壁纸');
        });
        on('diy-home-dim', 'input', (e) => {
          state.diy.homeDim = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-home-dim', 'change', saveAppState);
        on('diy-home-blur', 'input', (e) => {
          state.diy.homeBlur = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-home-blur', 'change', saveAppState);

        document.querySelectorAll('.diy-player-bg-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playerBgMode = btn.dataset.playerBg;
            applyDiySettings();
            await saveAppState();
          });
        });
        on('btn-diy-player-upload', () => $('bg-player-input').click());
        on('bg-player-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            state.diy.playerBgUrl = reader.result;
            state.diy.playerBgMode = 'custom';
            await dbPut('kv', { key: 'playerBgDataUrl', value: reader.result });
            await saveAppState();
            applyDiySettings();
            showToast('播放页自定义壁纸已更新');
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-diy-player-reset', async () => {
          state.diy.playerBgUrl = '';
          if (!state.diy.playerBgLandscapeUrl && state.diy.playerBgMode === 'custom') state.diy.playerBgMode = 'aurora';
          await dbDelete('kv', 'playerBgDataUrl');
          await saveAppState();
          applyDiySettings();
          showToast('已清除播放页竖屏图片');
        });
        on('btn-diy-player-land-upload', () => $('bg-player-landscape-input').click());
        on('bg-player-landscape-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            state.diy.playerBgLandscapeUrl = reader.result;
            state.diy.playerBgMode = 'custom';
            await dbPut('kv', { key: 'playerBgLandscapeDataUrl', value: reader.result });
            await saveAppState();
            applyDiySettings();
            showToast('横屏播放页壁纸已更新');
          };
          reader.readAsDataURL(file);
          e.target.value = '';
        });
        on('btn-diy-player-land-reset', async () => {
          state.diy.playerBgLandscapeUrl = '';
          if (!state.diy.playerBgUrl && state.diy.playerBgMode === 'custom') state.diy.playerBgMode = 'aurora';
          await dbDelete('kv', 'playerBgLandscapeDataUrl');
          await saveAppState();
          applyDiySettings();
          showToast('已清除横屏播放页壁纸');
        });

        // Landscape Stage Lyrics controls & settings toggle
        on('btn-np-stage-lyrics', async () => {
          state.diy.landscapeStageLyrics = !(state.diy.landscapeStageLyrics !== false);
          state.stageLyricsForceList = false;
          applyDiySettings();
          syncLandscapeStageMode();
          await saveAppState();
          showToast(state.diy.landscapeStageLyrics ? '已开启横屏巨幕单句歌词' : '已关闭横屏巨幕单句歌词');
        });
        on('dock-landscape-np', (e) => {
          e.stopPropagation();
          if (state.currentTrackId) openNowPlaying();
          else showToast('当前暂无正在播放的歌曲');
        });
        on('btn-stage-collapse', (e) => {
          e.stopPropagation();
          closeNowPlaying();
        });
        on('btn-stage-settings', (e) => {
          e.stopPropagation();
          resetStageIdleTimer();
          openBottomSheet('sheet-np-settings');
        });
        on('btn-stage-to-cover', (e) => {
          e.stopPropagation();
          setNowPlayingTab('cover');
        });
        on('btn-stage-to-list', (e) => {
          e.stopPropagation();
          state.stageLyricsManualOpen = false;
          state.stageLyricsForceList = true;
          syncLandscapeStageMode();
        });
        on('btn-lyrics-to-stage', (e) => {
          e.stopPropagation();
          closeNpTopLeftFan();
          if (currentNpTabName !== 'lyrics') setNowPlayingTab('lyrics');
          state.stageLyricsManualOpen = true;
          state.stageLyricsForceList = false;
          syncLandscapeStageMode();
        });
        on('btn-stage-prev', (e) => {
          e.stopPropagation();
          resetStageIdleTimer();
          playPrev();
        });
        on('btn-stage-play', (e) => {
          e.stopPropagation();
          resetStageIdleTimer();
          togglePlayPause();
        });
        on('btn-stage-next', (e) => {
          e.stopPropagation();
          resetStageIdleTimer();
          playNext(true);
        });
        const stageEl = $('np-landscape-stage');
        if (stageEl) {
          stageEl.addEventListener('pointerdown', () => resetStageIdleTimer(), { passive: true });
          stageEl.addEventListener('pointermove', () => resetStageIdleTimer(), { passive: true });
        }
        on('diy-player-dim', 'input', (e) => {
          state.diy.playerDim = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-player-dim', 'change', saveAppState);
        on('diy-player-blur', 'input', (e) => {
          state.diy.playerBlur = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-player-blur', 'change', saveAppState);

        document.querySelectorAll('.diy-cover-style-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.coverStyle = btn.dataset.coverStyle;
            if (state.diy.coverStyle === 'motion' && typeof requestMotionGyroPermissionIfNeeded === 'function') {
              requestMotionGyroPermissionIfNeeded();
            }
            applyDiySettings();
            await saveAppState();
          });
        });



        on('diy-lyric-size', 'input', (e) => {
          state.diy.lyricFontSize = Number(e.target.value);
          applyDiySettings();
        });
        on('diy-lyric-size', 'change', saveAppState);

        on('btn-scan-music-android', () => {
          if (hasAndroidFolderBridge()) {
            closeAllBottomSheets();
            triggerAndroidUnifiedScan();
          } else {
            closeAllBottomSheets();
            showToast('请在安卓客户端中使用「扫描音乐」');
          }
        });

        // Playlist Card Layout / Size / Shape Controls
        on('btn-playlist-layout-settings', () => {
          applyPlaylistLayoutUI();
          OnlineBridge.preparePlaylistRecovery?.();
          openBottomSheet('sheet-playlist-layout');
        });
        document.querySelectorAll('.pl-layout-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playlistLayout = btn.dataset.plLayout;
            renderPlaylists();
            await saveAppState();
          });
        });
        document.querySelectorAll('.pl-size-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playlistCardSize = btn.dataset.plSize;
            renderPlaylists();
            await saveAppState();
          });
        });
        document.querySelectorAll('.pl-shape-btn').forEach((btn) => {
          on(btn, 'click', async () => {
            state.diy.playlistCardShape = btn.dataset.plShape;
            renderPlaylists();
            await saveAppState();
          });
        });

        // Edit Playlist Name & Custom Cover Modal
        on('btn-edit-pl-cover', () => $('playlist-cover-input').click());
        on('playlist-cover-input', 'change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const url = URL.createObjectURL(file);
          const img = new Image();
          img.onload = () => {
            const maxDim = 360;
            let w = img.naturalWidth || 360;
            let h = img.naturalHeight || 360;
            if (w > maxDim || h > maxDim) {
              const ratio = Math.min(maxDim / w, maxDim / h);
              w = Math.round(w * ratio);
              h = Math.round(h * ratio);
            }
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            c.getContext('2d').drawImage(img, 0, 0, w, h);
            const dataUrl = c.toDataURL('image/jpeg', 0.8);
            URL.revokeObjectURL(url);
            $('edit-pl-cover-preview').src = dataUrl;
            $('edit-pl-cover-preview').dataset.pendingCover = dataUrl;
          };
          img.onerror = () => URL.revokeObjectURL(url);
          img.src = url;
          e.target.value = '';
        });
        on('btn-edit-pl-cover-reset', () => {
          $('edit-pl-cover-preview').src = DEFAULT_APP_COVER;
          $('edit-pl-cover-preview').dataset.pendingCover = '';
        });
        on('btn-edit-pl-cancel', closeAllBottomSheets);
        on('btn-edit-pl-delete', async () => {
          const plId = state.editingPlaylistId;
          const idx = state.playlists.findIndex((p) => p.id === plId);
          if (idx === -1) return;
          if (state.editPlDeleteConfirmId !== plId) {
            state.editPlDeleteConfirmId = plId;
            const lbl = $('btn-edit-pl-delete-label');
            if (lbl) lbl.textContent = '确认删除';
            showToast('再次点击右上角「确认删除」以移除该歌单');
            return;
          }
          const name = state.playlists[idx].name;
          state.playlists.splice(idx, 1);
          state.editPlDeleteConfirmId = null;
          await saveAppState();
          updateSidebarBadges();
          closeAllBottomSheets();
          if (state.activeView === 'playlist-detail' && state.activePlaylistId === plId) {
            switchView('playlists');
          } else {
            renderPlaylists();
          }
          showToast(`已删除歌单「${name}」`);
        });
        on('btn-edit-pl-save', async () => {
          const pl = state.playlists.find((p) => p.id === state.editingPlaylistId);
          if (!pl) return;
          const nextName = $('input-edit-pl-name').value.trim();
          if (!nextName) return showToast('请输入歌单名称');
          pl.name = nextName;
          const pendingCover = $('edit-pl-cover-preview').dataset.pendingCover;
          if (pendingCover) pl.cover = pendingCover;
          else delete pl.cover;
          await saveAppState();
          closeAllBottomSheets();
          renderPlaylists();
          showToast('歌单信息已更新');
        });

        // Global Backdrop & Centered Modal Outside-Click & Escape Key
        on(modalBackdrop, 'click', closeAllBottomSheets);
        [
          'modal-select-songs',
          'modal-playlist-name',
          'modal-edit-meta',
          'modal-edit-lrc',
          'modal-poster',
          'modal-backup-guide',
          'modal-fortune',
          'modal-edit-playlist'
        ].forEach((modalId) => {
          const modalEl = $(modalId);
          on(modalEl, 'click', (e) => {
            if (e.target === modalEl) closeAllBottomSheets();
          });
        });
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            closeAllBottomSheets();
          }
        });

        syncMediaSessionHandlers();
      }

      // =========================================================================
      // BOOTSTRAP APPLICATION
      // =========================================================================
      let lastViewportLandscape = null;
      let viewportSyncFrame = 0;
      function syncFullScreenViewport() {
        viewportSyncFrame = 0;
        const landscape = window.innerWidth > window.innerHeight;
        const isStandalone =
          window.navigator.standalone === true ||
          (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
        if (isStandalone && window.screen) {
          const isPortrait = window.innerHeight >= window.innerWidth;
          const physicalH = isPortrait
            ? Math.max(window.innerHeight, window.screen.height)
            : Math.max(window.innerHeight, window.screen.width);
          document.documentElement.style.setProperty('--app-full-height', `${physicalH}px`);
        } else {
          document.documentElement.style.setProperty('--app-full-height', `${window.innerHeight}px`);
        }
        // Only the portrait/landscape wallpaper choice depends on orientation.
        // Insets and keyboard resizes still refresh all viewport-dependent geometry.
        if (landscape !== lastViewportLandscape) {
          lastViewportLandscape = landscape;
          applyDiySettings();
        }
        if (typeof syncLandscapeStageMode === 'function') syncLandscapeStageMode();
        if (typeof syncNativeDockState === 'function') syncNativeDockState();
        if (typeof refreshCanvasViewportMetrics === 'function') {
          refreshCanvasViewportMetrics();
          if (state.activeView === 'library' && state.libViewMode === 'canvas' && typeof paintCanvasFrame === 'function') {
            paintCanvasFrame();
          }
        }
        if (state.activeView === 'library' && state.libViewMode === 'coverflow' && typeof paintCoverFlow === 'function') {
          paintCoverFlow();
        }
      }

      async function bootstrap() {
        syncFullScreenViewport();
        const scheduleViewportSync = () => {
          if (!viewportSyncFrame) viewportSyncFrame = requestAnimationFrame(syncFullScreenViewport);
        };
        window.addEventListener('resize', scheduleViewportSync);
        window.addEventListener('orientationchange', () => setTimeout(scheduleViewportSync, 120));

        const runningNative = isCapacitorNative() || hasNativeFolderPicker();
        if (!runningNative && 'serviceWorker' in navigator && /^https?:$/i.test(location.protocol)) {
          navigator.serviceWorker.register('/sw.js').catch(() => {});
        }

        $('mini-cover').src = DEFAULT_APP_COVER;
        $('np-cover-img-rounded').src = DEFAULT_APP_COVER;
        $('np-cover-img-vinyl').src = DEFAULT_APP_COVER;
        $('np-cover-img-disc').src = DEFAULT_APP_COVER;
        syncAmbientCoverGlow(DEFAULT_APP_COVER);

        bindEvents();
        if (hasOnlineSources() && typeof OnlineBridge.bindEvents === 'function') OnlineBridge.bindEvents();
        if (typeof bindMotionPosterEventsOnce === 'function') bindMotionPosterEventsOnce();
        initGlobalBackGesture();
        setupInteractiveCoverStage();
        initRhythmWaves();
        initPlayerParticles();

        let savedState = null;
        try {
          // Targeted kv reads avoid loading multi-10MB motion_cover_* video blobs into memory on cold start!
          const [rawStoredTracks, appStateRec, homeBgItem, homeBgLandItem, playerBgItem, playerBgLandItem] = await Promise.all([
            dbGetAll('tracks'),
            dbGet('kv', 'appState'),
            dbGet('kv', 'homeBgDataUrl'),
            dbGet('kv', 'homeBgLandscapeDataUrl'),
            dbGet('kv', 'playerBgDataUrl'),
            dbGet('kv', 'playerBgLandscapeDataUrl')
          ]);
          const storedTracks = [];
          for (const st of (rawStoredTracks || [])) {
            if (st && (st.isRemote || isCloudSourceTrack(st))) {
              if (st.id) dbDelete('tracks', st.id).catch(() => {});
              continue;
            }
            storedTracks.push(st);
          }

          savedState = appStateRec || null;
          if (savedState) {
            state.playlists = savedState.playlists || [];
            if (savedState.queueContext && typeof savedState.queueContext === 'object') {
              state.queueContext = {
                type: savedState.queueContext.type || 'library',
                id: savedState.queueContext.id || '',
                label: savedState.queueContext.label || ''
              };
            }
            state.stats = {
              totalSeconds: 0,
              totalPlays: 0,
              trackPlays: {},
              recentPlays: [],
              playHistory: [],
              dailySeconds: {},
              ...(savedState.stats || {})
            };
            if (!state.stats.playHistory.length && state.stats.recentPlays.length) {
              state.stats.playHistory = [...state.stats.recentPlays];
            }
            state.lyricOffsets = savedState.lyricOffsets || {};
            state.customMeta = savedState.customMeta || {};
            state.customLyrics = savedState.customLyrics || {};
            state.lyricNotes = (savedState.lyricNotes && typeof savedState.lyricNotes === 'object') ? savedState.lyricNotes : {};
            state.pendingBackupManifest = (savedState.pendingBackupManifest && typeof savedState.pendingBackupManifest === 'object') ? savedState.pendingBackupManifest : {};
            if (savedState.diy) {
              state.diy = { ...state.diy, ...savedState.diy };
              if (savedState.diy.accentMode === 'glass' || savedState.diy.accentMode === 'cover' || savedState.diy.accentMode === 'ice') {
                state.diy.accentMode = savedState.diy.accentMode;
              } else if (typeof savedState.diy.dynamicAccent === 'boolean') {
                state.diy.accentMode = savedState.diy.dynamicAccent ? 'cover' : 'ice';
              } else {
                state.diy.accentMode = 'glass';
              }
              state.diy.dynamicAccent = state.diy.accentMode === 'cover';
              if (savedState.diy.showWaves === false) state.diy.waveStyle = 'off';
              delete state.diy.showWaves;
            }
            if (savedState.playMode) state.playMode = savedState.playMode;
            if (savedState.audioFx && typeof savedState.audioFx === 'object') {
              const nextFx = {
                ...state.audioFx,
                fadeEnabled: Boolean(savedState.audioFx.fadeEnabled),
                fadeSecs: Number(savedState.audioFx.fadeSecs) > 0 ? Number(savedState.audioFx.fadeSecs) : state.audioFx.fadeSecs,
                eqEnabled: Boolean(savedState.audioFx.eqEnabled),
                eqPreset: savedState.audioFx.eqPreset || state.audioFx.eqPreset || 'flat',
                reverbPreset: REVERB_PRESETS[savedState.audioFx.reverbPreset] ? savedState.audioFx.reverbPreset : 'off',
                loudnessEnabled: savedState.audioFx.loudnessEnabled !== false,
                gaplessEnabled: savedState.audioFx.gaplessEnabled !== false,
                eqGains: Array.isArray(savedState.audioFx.eqGains) && savedState.audioFx.eqGains.length === 5
                  ? savedState.audioFx.eqGains.map((v) => Math.max(-12, Math.min(12, Number(v) || 0)))
                  : [0, 0, 0, 0, 0]
              };
              if (hasOnlineSources() && typeof OnlineBridge.restoreAudioFxExtra === 'function') {
                OnlineBridge.restoreAudioFxExtra(nextFx, savedState.audioFx);
              }
              state.audioFx = nextFx;
            }
            if (savedState.trackLoudness && typeof savedState.trackLoudness === 'object') {
              state.trackLoudness = savedState.trackLoudness;
            }
            if (savedState.sortMode) state.sortMode = savedState.sortMode;
            if (savedState.libViewMode === 'canvas' || savedState.libViewMode === 'coverflow' || savedState.libViewMode === 'list') state.libViewMode = savedState.libViewMode;
            if (savedState.albumSortMode) state.albumSortMode = savedState.albumSortMode;
            if (savedState.artistSortMode) state.artistSortMode = savedState.artistSortMode;
            if (Array.isArray(savedState.customTrackOrder)) state.customTrackOrder = savedState.customTrackOrder;
            if (Array.isArray(savedState.customAlbumOrder)) state.customAlbumOrder = savedState.customAlbumOrder;
            if (Array.isArray(savedState.customArtistOrder)) state.customArtistOrder = savedState.customArtistOrder;
            if (Array.isArray(savedState.favoriteAlbums)) state.favoriteAlbums = savedState.favoriteAlbums;
            if (Array.isArray(savedState.favoriteArtists)) state.favoriteArtists = savedState.favoriteArtists;
            if (Array.isArray(savedState.favoriteTrackIds)) state.favoriteTrackIds = savedState.favoriteTrackIds;
            if (hasOnlineSources() && typeof OnlineBridge.restoreSavedState === 'function') {
              OnlineBridge.restoreSavedState(savedState);
            }
          }

          if (homeBgItem?.value) state.diy.homeBgUrl = homeBgItem.value;
          if (homeBgLandItem?.value) state.diy.homeBgLandscapeUrl = homeBgLandItem.value;
          if (playerBgItem?.value) state.diy.playerBgUrl = playerBgItem.value;
          if (playerBgLandItem?.value) state.diy.playerBgLandscapeUrl = playerBgLandItem.value;

          if (storedTracks.length) {
            storedTracks.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
            const seenNativeKeys = new Set();
            for (const trk of storedTracks) {
              const dedupeKey = trk.isNativeDoc ? (trk.nativeUri || trk.nativePath || trk.fileName) : null;
              if (dedupeKey) {
                if (seenNativeKeys.has(dedupeKey)) {
                  await dbDelete('tracks', trk.id);
                  continue;
                }
                seenNativeKeys.add(dedupeKey);
              }
              state.tracks.push(trk);
            }
          }
        } catch {}

        if (!runningNative && /^https?:$/i.test(location.protocol)) {
          try {
            const resp = await fetch('./songs.json', { cache: 'no-cache' });
            if (resp.ok) {
              const remoteList = await resp.json();
              if (Array.isArray(remoteList)) {
                for (let i = 0; i < remoteList.length; i++) {
                  const item = remoteList[i];
                  if (!item || !item.src) continue;
                  let lrcText = '';
                  if (item.lrc) {
                    try {
                      const lr = await fetch(item.lrc);
                      if (lr.ok) lrcText = await lr.text();
                    } catch {}
                  }
                  state.tracks.push({
                    id: `remote_${i}_${item.title || 'song'}`,
                    title: item.title || '在线曲目',
                    artist: item.artist || '未知歌手',
                    album: item.album || '在线曲库',
                    cover: item.cover || DEFAULT_APP_COVER,
                    lrc: lrcText,
                    src: item.src,
                    isRemote: true,
                    addedAt: 0
                  });
                }
              }
            }
          } catch {}
        }

        try {
          if (isCapacitorNative()) {
            await scanNativeDocumentsFolder(false);
          }

          if (hasAndroidFolderBridge()) {
            try {
              const autoScanKey = 'feng_android_autoscan_v1';
              if (!localStorage.getItem(autoScanKey)) {
                localStorage.setItem(autoScanKey, '1');
                if (state.tracks.length === 0) {
                  triggerAndroidUnifiedScan();
                } else {
                  postFolderMessage({ action: 'rescanBookmarks', silent: true });
                }
              } else {
                postFolderMessage({ action: 'rescanBookmarks', silent: true });
              }
            } catch {}
          } else if (hasNativeFolderPicker()) {
            try {
              postFolderMessage({ action: 'rescanBookmarks', silent: true });
            } catch {}
          }
        } catch {}

        if (hasOnlineSources() && typeof OnlineBridge.init === 'function') {
          try { await OnlineBridge.init(); } catch {}
        } else {
          state.musicSource = 'local';
          state.libraryMode = 'local';
        }

        applyDiySettings();
        if (typeof applyAudioFxUI === 'function') applyAudioFxUI();

        // Restore persisted playback queue & shuffle state (so playlists/albums/cloud queues survive restarts!)
        const allValidTrackIds = new Set(state.tracks.map((t) => t.id));
        const restoredQueue = Array.isArray(savedState?.queue)
          ? [...new Set(savedState.queue.filter((id) => allValidTrackIds.has(id)))]
          : [];
        if (restoredQueue.length) {
          state.queue = restoredQueue;
          state.queueContext = savedState.queueContext && typeof savedState.queueContext === 'object'
            ? {
                type: savedState.queueContext.type || 'custom',
                id: savedState.queueContext.id || '',
                label: savedState.queueContext.label || ''
              }
            : { type: 'custom', id: '', label: '上次播放列表' };
          const rqSet = new Set(restoredQueue);
          state.shuffleBag = Array.isArray(savedState.shuffleBag)
            ? savedState.shuffleBag.filter((id) => rqSet.has(id))
            : [];
          state.shuffleBagPlayed = Array.isArray(savedState.shuffleBagPlayed)
            ? savedState.shuffleBagPlayed.filter((id) => rqSet.has(id))
            : [];
          state.shuffleBagSignature = restoredQueue.join(',');
        } else if (savedState?.queueContext?.type === 'playlist' && savedState.queueContext.id) {
          const savedPl = findPlaylistById(savedState.queueContext.id);
          const plValid = (savedPl?.trackIds || []).filter((id) => allValidTrackIds.has(id));
          if (plValid.length) {
            state.queue = plValid;
            state.queueContext = { type: 'playlist', id: savedPl.id, label: savedPl.name || savedState.queueContext.label || '歌单' };
          } else {
            state.queue = getSortedTracks().map((t) => t.id);
            state.queueContext = { type: 'library', id: '', label: '全部曲库' };
          }
        } else {
          state.queue = getSortedTracks().map((t) => t.id);
          state.queueContext = { type: 'library', id: '', label: '全部曲库' };
        }

        if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(savedState?.lastTrackId || state.queue[0]);
        }
        updatePlayModeButton();
        setLibraryTab(state.libTab || 'songs');
        if (state.libViewMode === 'canvas') {
          requestAnimationFrame(() => {
            refreshCanvasViewportMetrics();
            paintCanvasFrame();
          });
        } else if (state.libViewMode === 'coverflow' && typeof paintCoverFlow === 'function') {
          requestAnimationFrame(() => paintCoverFlow());
        }

        try {
          if (savedState?.lastTrackId && state.tracks.some((t) => t.id === savedState.lastTrackId)) {
            await loadTrack(savedState.lastTrackId, false, savedState.lastTime || 0);
          } else if (state.queue.length) {
            await loadTrack(state.queue[0], false, 0);
          } else if (state.tracks.length) {
            await loadTrack(state.tracks[0].id, false, 0);
          }
        } catch {}
      }


