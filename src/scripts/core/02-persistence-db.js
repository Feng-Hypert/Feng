      function toStorableTrackRecord(trk) {
        const copy = { ...trk };
        delete copy.blob;
        delete copy.objectUrl;
        delete copy._coverDataUrl;
        if (copy._rawCover && typeof copy.cover === 'string' && copy.cover.startsWith('data:')) {
          copy.cover = copy._rawCover;
        }
        return copy;
      }

      // =========================================================================
      // INDEXEDDB PERSISTENCE (Cached Singleton Connection)
      // =========================================================================
      const DB_NAME = 'FENG_MUSIC_DB';
      const DB_VERSION = 3;
      let _cachedDbPromise = null;

      function openDB() {
        if (_cachedDbPromise) return _cachedDbPromise;
        _cachedDbPromise = new Promise((resolve) => {
          try {
            if (typeof indexedDB === 'undefined') {
              _cachedDbPromise = null;
              return resolve(null);
            }
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
              const db = e.target.result;
              if (!db.objectStoreNames.contains('tracks')) {
                db.createObjectStore('tracks', { keyPath: 'id' });
              }
              if (!db.objectStoreNames.contains('kv')) {
                db.createObjectStore('kv', { keyPath: 'key' });
              }
              if (!db.objectStoreNames.contains('metaCache')) {
                db.createObjectStore('metaCache', { keyPath: 'key' });
              }
            };
            req.onsuccess = (e) => {
              const db = e.target.result;
              db.onversionchange = () => {
                try { db.close(); } catch {}
                _cachedDbPromise = null;
              };
              db.onclose = () => { _cachedDbPromise = null; };
              resolve(db);
            };
            req.onerror = () => { _cachedDbPromise = null; resolve(null); };
            req.onblocked = () => { _cachedDbPromise = null; resolve(null); };
          } catch {
            _cachedDbPromise = null;
            resolve(null);
          }
        });
        return _cachedDbPromise;
      }

      async function dbGetAll(storeName) {
        const db = await openDB();
        if (!db) return [];
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        });
      }

      async function dbGet(storeName, key) {
        const db = await openDB();
        if (!db) return null;
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).get(key);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
          } catch {
            resolve(null);
          }
        });
      }

      async function dbPut(storeName, value) {
        const db = await openDB();
        if (!db) return false;
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).put(value);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          } catch {
            resolve(false);
          }
        });
      }

      // Only a completed transaction counts as success, including synchronous put/delete errors.
      async function writeTransaction(stores, enqueue) {
        try {
          const db = await openDB();
          if (!db) return false;
          return await new Promise((resolve) => {
            const tx = db.transaction(stores, 'readwrite');
            tx.oncomplete = () => resolve(true);
            tx.onabort = () => resolve(false);
            try {
              enqueue(tx);
            } catch {
              try { tx.abort(); } catch { resolve(false); }
            }
          });
        } catch { return false; }
      }

      async function dbPutBatch(storeName, records) {
        if (!Array.isArray(records)) return false;
        return writeTransaction([storeName], tx => {
          const store = tx.objectStore(storeName);
          for (const rec of records) store.put(rec);
        });
      }

      async function dbDelete(storeName, key) {
        const db = await openDB();
        if (!db) return false;
        return new Promise((resolve) => {
          try {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).delete(key);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          } catch {
            resolve(false);
          }
        });
      }

      async function dbDeleteMany(storeName, keys) {
        if (!keys?.length) return true;
        return writeTransaction([storeName], tx => {
          const store = tx.objectStore(storeName);
          for (const k of keys) store.delete(k);
        });
      }

      let _saveAppStateTimer = null;
      let _saveAppStateResolvers = [];

      function buildAppStatePayload(model = state) {
        const queueIds = [...(model.queue || [])];
        const payload = {
          key: 'appState',
          playlists: model.playlists,
          stats: model.stats,
          lyricOffsets: model.lyricOffsets,
          customMeta: model.customMeta,
          customLyrics: model.customLyrics,
          lyricNotes: model.lyricNotes || {},
          pendingBackupManifest: model.pendingBackupManifest && typeof model.pendingBackupManifest === 'object' ? model.pendingBackupManifest : {},
          playMode: model.playMode,
          queue: queueIds,
          queueComplete: true,
          playbackRate: model.playbackRate || 1,
          queueContext: model.queueContext || { type: 'library', id: '', label: '全部曲库' },
          shuffleBag: [...(model.shuffleBag || [])],
          shuffleBagPlayed: [...(model.shuffleBagPlayed || [])],
          audioFx: model.audioFx,
          trackLoudness: model.trackLoudness,
          sortMode: model.sortMode,
          libViewMode: model.libViewMode,
          albumSortMode: model.albumSortMode,
          artistSortMode: model.artistSortMode,
          customTrackOrder: model.customTrackOrder,
          customAlbumOrder: model.customAlbumOrder,
          customArtistOrder: model.customArtistOrder,
          favoriteAlbums: model.favoriteAlbums,
          favoriteArtists: model.favoriteArtists,
          favoriteTrackIds: Array.isArray(model.favoriteTrackIds) ? model.favoriteTrackIds : [],
          lastTrackId: model.currentTrackId,
          playbackUpdatedAt: Date.now(),
          lastTime: model.currentTrackId === state.currentTrackId ? audio.currentTime || 0 : 0,
          diy: {
            homeDim: model.diy.homeDim,
            homeBlur: model.diy.homeBlur,
            playerBgMode: model.diy.playerBgMode,
            playerDim: model.diy.playerDim,
            playerBlur: model.diy.playerBlur,
            coverStyle: model.diy.coverStyle,
            autoAppleMotion: model.diy.autoAppleMotion !== false,
            spotifyCanvasApiUrl: String(model.diy.spotifyCanvasApiUrl || '').trim(),
              waveStyle: model.diy.waveStyle,
            playerEffect: model.diy.playerEffect,
            lyricStyle: model.diy.lyricStyle,
            lyricTransMode: model.diy.lyricTransMode || 'trans',
            lyricStagger: Boolean(model.diy.lyricStagger),
            lyric3d: Boolean(model.diy.lyric3d),
            islandLyrics: true,
            pipLyrics: Boolean(model.diy.pipLyrics),
            androidOverlayLyrics: Boolean(model.diy.androidOverlayLyrics),
            collapseDuplicates: Boolean(model.diy.collapseDuplicates),
            landscapeStageLyrics: model.diy.landscapeStageLyrics !== false,
            accentMode: (model.diy.accentMode === 'glass' || model.diy.accentMode === 'cover' || model.diy.accentMode === 'ice')
              ? model.diy.accentMode
              : (typeof model.diy.dynamicAccent === 'boolean' ? (model.diy.dynamicAccent ? 'cover' : 'ice') : 'glass'),
            themeMode: (model.diy.themeMode === 'light' || model.diy.themeMode === 'dark' || model.diy.themeMode === 'system')
              ? model.diy.themeMode
              : 'system',
            buttonHaptics: model.diy.buttonHaptics !== false,
            dynamicAccent: model.diy.accentMode === 'cover' || (!model.diy.accentMode && model.diy.dynamicAccent === true),
            orientationMode: model.diy.orientationMode || 'auto',
            lyricFontSize: model.diy.lyricFontSize,
            glassAlpha: model.diy.glassAlpha,
            songCardAlpha: model.diy.songCardAlpha,
            playlistLayout: model.diy.playlistLayout,
            playlistCardSize: model.diy.playlistCardSize,
            playlistCardShape: model.diy.playlistCardShape,
            cfWheelStyle: model.diy.cfWheelStyle || 'classic',
            cfWheelCustomTint: model.diy.cfWheelCustomTint !== false,
            cfWheelScrollBoost: Boolean(model.diy.cfWheelScrollBoost),
            cfRibbonPixelShimmer: model.diy.cfRibbonPixelShimmer !== false,
            cfLyricFx: model.diy.cfLyricFx || 'none',
            cfLandscapeCoverStyle: model.diy.cfLandscapeCoverStyle || 'coverflow',
            cfLiveMotionCover: model.diy.cfLiveMotionCover !== false,
            libLogoStyle: model.diy.libLogoStyle || 'classic',
            scanSubdir: model.diy.scanSubdir || ''
          }
        };
        if (hasOnlineSources() && typeof OnlineBridge.augmentAppStatePayload === 'function') {
          OnlineBridge.augmentAppStatePayload(payload, queueIds, model);
        }
        return payload;
      }

      // A delayed save must not overwrite a pending multi-store commit with the old snapshot.
      let libraryCommit = null;
      async function commitLibraryChange(enqueue, publish) {
        if (libraryCommit) return false;
        libraryCommit = writeTransaction(['tracks', 'kv'], enqueue);
        try {
          if (!(await libraryCommit)) return false;
          publish();
          return true;
        } finally {
          libraryCommit = null;
        }
      }

      async function flushSaveAppState() {
        if (libraryCommit) await libraryCommit;
        if (_saveAppStateTimer) {
          clearTimeout(_saveAppStateTimer);
          _saveAppStateTimer = null;
        }
        const resolvers = _saveAppStateResolvers.splice(0, _saveAppStateResolvers.length);
        let ok = false;
        try {
          ok = Boolean(await dbPut('kv', buildAppStatePayload()));
        } catch {
          ok = false;
        }
        for (const r of resolvers) { try { r(ok); } catch {} }
        return ok;
      }

      function saveAppState(immediate = false) {
        if (immediate) return flushSaveAppState();
        return new Promise((resolve) => {
          _saveAppStateResolvers.push(resolve);
          if (_saveAppStateTimer) clearTimeout(_saveAppStateTimer);
          _saveAppStateTimer = setTimeout(() => { flushSaveAppState(); }, 650);
        });
      }

      window.addEventListener('pagehide', () => { if (_saveAppStateTimer) flushSaveAppState(); });
      document.addEventListener('visibilitychange', () => { if (document.hidden && _saveAppStateTimer) flushSaveAppState(); });

