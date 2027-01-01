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

      async function restorePlaybackOnStartup(savedState) {
        // Get the current service position after asynchronous library and
        // provider startup. It may have advanced several tracks in the meantime.
        const snapshot = readAndroidPlayback(savedState);
        androidPlaybackInitializing = false;
        try {
          if (snapshot?.live) {
            adoptAndroidPlayback(snapshot);
          } else if (snapshot) {
            restoreAndroidQueue(snapshot);
            updatePlayModeButton();
            await loadTrack(snapshot.trackId, false, snapshot.currentTime, false, true);
          } else if (savedState?.lastTrackId && state.tracks.some((t) => t.id === savedState.lastTrackId)) {
            await loadTrack(savedState.lastTrackId, false, savedState.lastTime || 0, false, true);
          } else if (state.queue.length) {
            await loadTrack(state.queue[0], false, 0, false, true);
          } else if (state.tracks.length) {
            await loadTrack(state.tracks[0].id, false, 0, false, true);
          }
          if (!snapshot?.live) {
            const lateLive = readAndroidPlayback();
            if (lateLive?.live) adoptAndroidPlayback(lateLive, true);
          }
        } catch {} finally { androidWebReady(); }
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
          const worker = document.querySelector('link[rel="manifest"]')?.dataset.worker;
          if (worker) navigator.serviceWorker.register(worker).catch(err => console.warn('离线缓存注册失败', sanitizeSensitiveText(err?.message || err)));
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
        const isLandscapeStart = window.innerWidth > window.innerHeight;
        try {
          // Only read active-orientation wallpapers on critical cold-start path; defer opposite orientation (A-2.11)
          const [rawStoredTracks, appStateRec, activeHomeBgItem, activePlayerBgItem, fallbackHomeBgItem, fallbackPlayerBgItem] = await Promise.all([
            dbGetAll('tracks'),
            typeof loadAppStateFromKv === 'function' ? loadAppStateFromKv() : dbGet('kv', 'appState'),
            dbGet('kv', isLandscapeStart ? 'homeBgLandscapeDataUrl' : 'homeBgDataUrl'),
            dbGet('kv', isLandscapeStart ? 'playerBgLandscapeDataUrl' : 'playerBgDataUrl'),
            isLandscapeStart ? dbGet('kv', 'homeBgDataUrl') : Promise.resolve(null),
            isLandscapeStart ? dbGet('kv', 'playerBgDataUrl') : Promise.resolve(null)
          ]);
          const staleTrackIds = [];
          const storedTracks = [];
          for (const st of (rawStoredTracks || [])) {
            if (st && (st.isRemote || isCloudSourceTrack(st))) {
              if (st.id) staleTrackIds.push(st.id);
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
              state.diy.islandLyrics = true;
              if (savedState.diy.accentMode === 'glass' || savedState.diy.accentMode === 'cover' || savedState.diy.accentMode === 'ice') {
                state.diy.accentMode = savedState.diy.accentMode;
              } else if (typeof savedState.diy.dynamicAccent === 'boolean') {
                state.diy.accentMode = savedState.diy.dynamicAccent ? 'cover' : 'ice';
              } else {
                state.diy.accentMode = 'glass';
              }
              state.diy.dynamicAccent = state.diy.accentMode === 'cover';
              if (savedState.diy.themeMode === 'system' || savedState.diy.themeMode === 'light' || savedState.diy.themeMode === 'dark') {
                state.diy.themeMode = savedState.diy.themeMode;
              } else if (savedState.diy.theme === 'light' || savedState.diy.theme === 'dark' || savedState.diy.theme === 'system') {
                state.diy.themeMode = savedState.diy.theme;
              } else if (typeof savedState.diy.darkMode === 'boolean') {
                state.diy.themeMode = savedState.diy.darkMode ? 'dark' : 'light';
              } else {
                let migrated = 'system';
                try {
                  const cached = localStorage.getItem('feng_theme_mode') || localStorage.getItem('theme');
                  if (cached === 'light' || cached === 'dark' || cached === 'system') migrated = cached;
                } catch {}
                state.diy.themeMode = migrated;
              }
              if (savedState.diy.showWaves === false) state.diy.waveStyle = 'off';
              delete state.diy.showWaves;
            }
            if (savedState.playMode) state.playMode = savedState.playMode;
            if (Number.isFinite(savedState.playbackRate) && savedState.playbackRate > 0) {
              state.playbackRate = Math.min(2, savedState.playbackRate);
              syncRateSliderUI(state.playbackRate);
            }
            if (savedState.audioFx && typeof savedState.audioFx === 'object') {
              state.audioFx = typeof normalizeAudioFxState === 'function'
                ? normalizeAudioFxState(savedState.audioFx, state.audioFx, false)
                : { ...state.audioFx, ...savedState.audioFx };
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

          if (isLandscapeStart) {
            if (activeHomeBgItem?.value) state.diy.homeBgLandscapeUrl = activeHomeBgItem.value;
            if (fallbackHomeBgItem?.value) state.diy.homeBgUrl = fallbackHomeBgItem.value;
            if (activePlayerBgItem?.value) state.diy.playerBgLandscapeUrl = activePlayerBgItem.value;
            if (fallbackPlayerBgItem?.value) state.diy.playerBgUrl = fallbackPlayerBgItem.value;
          } else {
            if (activeHomeBgItem?.value) state.diy.homeBgUrl = activeHomeBgItem.value;
            if (activePlayerBgItem?.value) state.diy.playerBgUrl = activePlayerBgItem.value;
          }

          if (storedTracks.length) {
            storedTracks.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
            const seenNativeKeys = new Set();
            for (const trk of storedTracks) {
              const dedupeKey = trk.isNativeDoc ? (trk.nativeUri || trk.nativePath || trk.fileName) : null;
              if (dedupeKey) {
                if (seenNativeKeys.has(dedupeKey)) {
                  if (trk.id) staleTrackIds.push(trk.id);
                  continue;
                }
                seenNativeKeys.add(dedupeKey);
              }
              state.tracks.push(trk);
            }
          }
          if (staleTrackIds.length) {
            dbDeleteMany('tracks', staleTrackIds).catch(() => {});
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
        // Recover old capped snapshots only if their full prefix matches today's
        // source order. Never infer a custom order or expand a new 2,000-item queue.
        if (!savedState?.queueComplete && restoredQueue.length === 2000) {
          const context = savedState.queueContext;
          const source = context?.type === 'playlist'
            ? (findPlaylistById(context.id)?.trackIds || []).filter((id) => allValidTrackIds.has(id))
            : context?.type === 'library' ? getSortedTracks().map((t) => t.id) : [];
          if (source.length > restoredQueue.length && restoredQueue.every((id, i) => source[i] === id)) {
            for (const id of source.slice(restoredQueue.length)) restoredQueue.push(id);
          }
        }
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

        await restorePlaybackOnStartup(savedState);

        // Background non-blocking cold-start tail (A-2.11 / A-3.3):
        // 1) Defer opposite-orientation wallpapers; 2) fetch songs.json without blocking paint; 3) run native folder scans asynchronously
        setTimeout(() => {
          if (!isLandscapeStart) {
            Promise.all([dbGet('kv', 'homeBgLandscapeDataUrl'), dbGet('kv', 'playerBgLandscapeDataUrl')]).then(([hLand, pLand]) => {
              let changed = false;
              if (hLand?.value && !state.diy.homeBgLandscapeUrl) { state.diy.homeBgLandscapeUrl = hLand.value; changed = true; }
              if (pLand?.value && !state.diy.playerBgLandscapeUrl) { state.diy.playerBgLandscapeUrl = pLand.value; changed = true; }
              if (changed && window.innerWidth > window.innerHeight) applyDiySettings();
            }).catch(() => {});
          }

          if (!runningNative && /^https?:$/i.test(location.protocol)) {
            (async () => {
              try {
                const resp = await fetch('./songs.json', { cache: 'no-cache' });
                if (!resp.ok) return;
                const remoteList = await resp.json();
                if (!Array.isArray(remoteList) || !remoteList.length) return;
                const existingIds = new Set(state.tracks.map((t) => t.id));
                let added = 0;
                for (let i = 0; i < remoteList.length; i++) {
                  const item = remoteList[i];
                  if (!item || !item.src) continue;
                  const rid = `remote_${i}_${item.title || 'song'}`;
                  if (existingIds.has(rid)) continue;
                  let lrcText = '';
                  if (item.lrc) {
                    try {
                      const lr = await fetch(item.lrc);
                      if (lr.ok) lrcText = await lr.text();
                    } catch {}
                  }
                  state.tracks.push({
                    id: rid,
                    title: item.title || '在线曲目',
                    artist: item.artist || '未知歌手',
                    album: item.album || '在线曲库',
                    cover: item.cover || DEFAULT_APP_COVER,
                    lrc: lrcText,
                    src: item.src,
                    isRemote: true,
                    addedAt: 0
                  });
                  existingIds.add(rid);
                  added++;
                }
                if (added > 0) {
                  refreshLibraryQueueIfAppropriate();
                  if (state.activeView === 'library') renderLibrary();
                  if (!state.currentTrackId && state.queue.length) {
                    await loadTrack(state.queue[0], false, 0, false, true);
                  }
                }
              } catch {}
            })();
          }

          (async () => {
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
          })();
        }, 0);
      }


