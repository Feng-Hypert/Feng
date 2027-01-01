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
      let _saveCheckpointTimer = null;
      let _lastSavedQueueRev = -1;
      let _lastSavedQueueSnap = null;
      let _lastSavedHashes = Object.create(null);

      function markQueueMutated() {
        state.queueRevision = (Number(state.queueRevision) || 0) + 1;
        if (typeof onQueueRevisionChanged === 'function') {
          try { onQueueRevisionChanged(state.queueRevision); } catch {}
        }
        return state.queueRevision;
      }

      function buildDiyPayload(model = state) {
        return {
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
        };
      }

      function buildPlaybackCheckpointRecord(model = state, now = Date.now()) {
        return {
          key: 'playbackCheckpoint',
          schemaVersion: 2,
          lastTrackId: model.currentTrackId || null,
          lastTime: model.currentTrackId === state.currentTrackId ? (Number(audio.currentTime) || 0) : 0,
          playbackUpdatedAt: now
        };
      }

      function buildSplitAppStateMap(model = state, { now = Date.now(), forceQueue = false } = {}) {
        const qRev = Number(model.queueRevision) || 1;
        const prefs = {
          key: 'appPrefs',
          schemaVersion: 2,
          updatedAt: now,
          lyricOffsets: model.lyricOffsets,
          customMeta: model.customMeta,
          lyricNotes: model.lyricNotes || {},
          pendingBackupManifest: model.pendingBackupManifest && typeof model.pendingBackupManifest === 'object' ? model.pendingBackupManifest : {},
          playMode: model.playMode,
          playbackRate: model.playbackRate || 1,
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
          diy: buildDiyPayload(model)
        };
        if (hasOnlineSources() && typeof OnlineBridge.augmentAppStatePayload === 'function') {
          const prefsOnline = {};
          OnlineBridge.augmentAppStatePayload(prefsOnline, [], model);
          for (const [k, v] of Object.entries(prefsOnline)) {
            if (v !== undefined) prefs[k] = v;
          }
        }
        const records = {
          playbackCheckpoint: buildPlaybackCheckpointRecord(model, now),
          appPrefs: prefs,
          playlistsState: { key: 'playlistsState', schemaVersion: 2, updatedAt: now, playlists: model.playlists },
          customLyricsState: { key: 'customLyricsState', schemaVersion: 2, updatedAt: now, customLyrics: model.customLyrics },
          statsState: { key: 'statsState', schemaVersion: 2, updatedAt: now, stats: model.stats },
          appStateSchema: { key: 'appStateSchema', version: 2, updatedAt: now }
        };
        if (forceQueue || model !== state || qRev !== _lastSavedQueueRev || !_lastSavedQueueSnap) {
          const queueIds = [...(model.queue || [])];
          const qRec = {
            key: 'queueState',
            schemaVersion: 2,
            updatedAt: now,
            queueRevision: qRev,
            queue: queueIds,
            queueComplete: true,
            queueContext: model.queueContext || { type: 'library', id: '', label: '全部曲库' },
            shuffleBag: [...(model.shuffleBag || [])],
            shuffleBagPlayed: [...(model.shuffleBagPlayed || [])]
          };
          if (hasOnlineSources() && typeof OnlineBridge.augmentAppStatePayload === 'function') {
            const qOnline = {};
            OnlineBridge.augmentAppStatePayload(qOnline, queueIds, model);
            for (const [k, v] of Object.entries(qOnline)) {
              if (v !== undefined && !(k in prefs)) qRec[k] = v;
            }
          }
          records.queueState = qRec;
        }
        return records;
      }

      function quickRecordFingerprint(rec) {
        if (!rec) return '';
        try {
          const { updatedAt, playbackUpdatedAt, ...rest } = rec;
          return JSON.stringify(rest);
        } catch {
          return String(Date.now());
        }
      }

      function buildAppStatePayload(model = state) {
        const queueIds = [...(model.queue || [])];
        const now = Date.now();
        const payload = {
          key: 'appState',
          schemaVersion: 2,
          updatedAt: now,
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
          queueRevision: Number(model.queueRevision) || 1,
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
          playbackUpdatedAt: now,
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

      function buildAppStateKvRecords(model = state, { includeLegacy = false } = {}) {
        const map = buildSplitAppStateMap(model, { forceQueue: true });
        const list = Object.values(map);
        if (includeLegacy) list.push(buildAppStatePayload(model));
        return list;
      }

      function writeAppStateToStore(kvStore, model = state) {
        const records = buildAppStateKvRecords(model, { includeLegacy: false });
        for (const rec of records) kvStore.put(rec);
        if (model === state) {
          _lastSavedQueueRev = Number(model.queueRevision) || 1;
          for (const rec of records) {
            if (rec.key !== 'appStateSchema') _lastSavedHashes[rec.key] = quickRecordFingerprint(rec);
          }
        }
      }

      async function loadAppStateFromKv() {
        const [legacyRec, schemaRec, ckptRec, prefsRec, plRec, lrcRec, statsRec, qRec, v1BackupRec] = await Promise.all([
          dbGet('kv', 'appState'),
          dbGet('kv', 'appStateSchema'),
          dbGet('kv', 'playbackCheckpoint'),
          dbGet('kv', 'appPrefs'),
          dbGet('kv', 'playlistsState'),
          dbGet('kv', 'customLyricsState'),
          dbGet('kv', 'statsState'),
          dbGet('kv', 'queueState'),
          dbGet('kv', 'appState_v1_backup')
        ]);

        const hasV2 = Boolean(schemaRec && Number(schemaRec.version) >= 2 && prefsRec);
        if (!hasV2 && !legacyRec) return null;

        if (!hasV2 && legacyRec) {
          const mergedLegacy = { ...legacyRec };
          if (ckptRec && (Number(ckptRec.playbackUpdatedAt) || 0) >= (Number(legacyRec.playbackUpdatedAt) || 0)) {
            mergedLegacy.lastTrackId = ckptRec.lastTrackId;
            mergedLegacy.lastTime = ckptRec.lastTime;
            mergedLegacy.playbackUpdatedAt = ckptRec.playbackUpdatedAt;
          }
          // Non-blocking idempotent one-time v1 -> v2 migration with immutable v1 backup snapshot
          setTimeout(() => {
            try {
              const now = Date.now();
              const migrateRecords = [];
              if (!v1BackupRec) {
                migrateRecords.push({ ...legacyRec, key: 'appState_v1_backup', backedUpAt: now });
              }
              const qIds = Array.isArray(mergedLegacy.queue) ? mergedLegacy.queue : [];
              const knownTopKeys = new Set([
                'key', 'schemaVersion', 'updatedAt', 'playbackUpdatedAt', 'lastTrackId', 'lastTime',
                'playlists', 'customLyrics', 'stats', 'queue', 'queueComplete', 'queueRevision',
                'queueContext', 'shuffleBag', 'shuffleBagPlayed', 'lyricOffsets', 'customMeta',
                'lyricNotes', 'pendingBackupManifest', 'playMode', 'playbackRate', 'audioFx',
                'trackLoudness', 'sortMode', 'libViewMode', 'albumSortMode', 'artistSortMode',
                'customTrackOrder', 'customAlbumOrder', 'customArtistOrder', 'favoriteAlbums',
                'favoriteArtists', 'favoriteTrackIds', 'diy'
              ]);
              const extraPrefs = {};
              for (const [ek, ev] of Object.entries(mergedLegacy)) {
                if (!knownTopKeys.has(ek) && ev !== undefined) extraPrefs[ek] = ev;
              }
              migrateRecords.push(
                { key: 'playbackCheckpoint', schemaVersion: 2, lastTrackId: mergedLegacy.lastTrackId || null, lastTime: Number(mergedLegacy.lastTime) || 0, playbackUpdatedAt: Number(mergedLegacy.playbackUpdatedAt) || now },
                { key: 'appPrefs', schemaVersion: 2, updatedAt: now, lyricOffsets: mergedLegacy.lyricOffsets || {}, customMeta: mergedLegacy.customMeta || {}, lyricNotes: mergedLegacy.lyricNotes || {}, pendingBackupManifest: mergedLegacy.pendingBackupManifest || {}, playMode: mergedLegacy.playMode, playbackRate: mergedLegacy.playbackRate, audioFx: mergedLegacy.audioFx, trackLoudness: mergedLegacy.trackLoudness, sortMode: mergedLegacy.sortMode, libViewMode: mergedLegacy.libViewMode, albumSortMode: mergedLegacy.albumSortMode, artistSortMode: mergedLegacy.artistSortMode, customTrackOrder: mergedLegacy.customTrackOrder, customAlbumOrder: mergedLegacy.customAlbumOrder, customArtistOrder: mergedLegacy.customArtistOrder, favoriteAlbums: mergedLegacy.favoriteAlbums, favoriteArtists: mergedLegacy.favoriteArtists, favoriteTrackIds: mergedLegacy.favoriteTrackIds, diy: mergedLegacy.diy, ...extraPrefs },
                { key: 'playlistsState', schemaVersion: 2, updatedAt: now, playlists: mergedLegacy.playlists || [] },
                { key: 'customLyricsState', schemaVersion: 2, updatedAt: now, customLyrics: mergedLegacy.customLyrics || {} },
                { key: 'statsState', schemaVersion: 2, updatedAt: now, stats: mergedLegacy.stats || {} },
                { key: 'queueState', schemaVersion: 2, updatedAt: now, queueRevision: Number(mergedLegacy.queueRevision) || 1, queue: qIds, queueComplete: mergedLegacy.queueComplete !== false, queueContext: mergedLegacy.queueContext, shuffleBag: mergedLegacy.shuffleBag || [], shuffleBagPlayed: mergedLegacy.shuffleBagPlayed || [] },
                { key: 'appStateSchema', version: 2, migratedAt: now }
              );
              dbPutBatch('kv', migrateRecords).catch(() => {});
            } catch {}
          }, 0);
          return mergedLegacy;
        }

        // Merge v2 split domains, safely preferring newer legacy record if written by an older path
        const legacyTs = Number(legacyRec?.updatedAt || legacyRec?.playbackUpdatedAt || 0);
        const pick = (splitRec, field, fallback) => {
          const splitTs = Number(splitRec?.updatedAt || 0);
          if (splitRec && splitRec[field] !== undefined && splitTs >= legacyTs) return splitRec[field];
          if (legacyRec && legacyRec[field] !== undefined) return legacyRec[field];
          return splitRec && splitRec[field] !== undefined ? splitRec[field] : fallback;
        };

        const merged = {
          ...(legacyRec || {}),
          ...((Number(prefsRec?.updatedAt || 0) >= legacyTs) ? prefsRec : {}),
          key: 'appState',
          playlists: pick(plRec, 'playlists', []),
          customLyrics: pick(lrcRec, 'customLyrics', {}),
          stats: pick(statsRec, 'stats', {}),
          queue: pick(qRec, 'queue', []),
          queueComplete: pick(qRec, 'queueComplete', true),
          queueRevision: Number(pick(qRec, 'queueRevision', 1)) || 1,
          queueContext: pick(qRec, 'queueContext', { type: 'library', id: '', label: '全部曲库' }),
          shuffleBag: pick(qRec, 'shuffleBag', []),
          shuffleBagPlayed: pick(qRec, 'shuffleBagPlayed', [])
        };
        if (qRec && typeof qRec === 'object') {
          const qCoreKeys = new Set(['key', 'schemaVersion', 'updatedAt', 'queueRevision', 'queue', 'queueComplete', 'queueContext', 'shuffleBag', 'shuffleBagPlayed']);
          const qTs = Number(qRec.updatedAt || 0);
          for (const [ek, ev] of Object.entries(qRec)) {
            if (!qCoreKeys.has(ek) && ev !== undefined && (qTs >= legacyTs || merged[ek] === undefined)) {
              merged[ek] = ev;
            }
          }
        }
        const ckptTs = Number(ckptRec?.playbackUpdatedAt || 0);
        const basePlaybackTs = Number(legacyRec?.playbackUpdatedAt || 0);
        if (ckptRec && ckptTs >= basePlaybackTs) {
          merged.lastTrackId = ckptRec.lastTrackId;
          merged.lastTime = ckptRec.lastTime;
          merged.playbackUpdatedAt = ckptTs;
        }
        state.queueRevision = merged.queueRevision || 1;
        return merged;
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

      async function savePlaybackCheckpoint(includeStats = true) {
        if (libraryCommit) await libraryCommit;
        if (_saveCheckpointTimer) {
          clearTimeout(_saveCheckpointTimer);
          _saveCheckpointTimer = null;
        }
        const now = Date.now();
        const ckpt = buildPlaybackCheckpointRecord(state, now);
        const toWrite = [ckpt];
        if (includeStats) {
          const statsRec = { key: 'statsState', schemaVersion: 2, updatedAt: now, stats: state.stats };
          const fp = quickRecordFingerprint(statsRec);
          if (fp !== _lastSavedHashes.statsState) {
            toWrite.push(statsRec);
            _lastSavedHashes.statsState = fp;
          }
        }
        try {
          return Boolean(await dbPutBatch('kv', toWrite));
        } catch {
          return false;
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
          const map = buildSplitAppStateMap(state, { forceQueue: false });
          const toWrite = [];
          for (const [k, rec] of Object.entries(map)) {
            if (k === 'appStateSchema') continue;
            if (k === 'playbackCheckpoint') {
              toWrite.push(rec);
              continue;
            }
            const fp = quickRecordFingerprint(rec);
            if (fp !== _lastSavedHashes[k]) {
              toWrite.push(rec);
              _lastSavedHashes[k] = fp;
              if (k === 'queueState') {
                _lastSavedQueueRev = Number(state.queueRevision) || 1;
                _lastSavedQueueSnap = rec;
              }
            }
          }
          if (!_lastSavedHashes._schemaCommitted) {
            toWrite.push(map.appStateSchema);
            _lastSavedHashes._schemaCommitted = '2';
          }
          ok = toWrite.length ? Boolean(await dbPutBatch('kv', toWrite)) : true;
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

      window.addEventListener('pagehide', () => {
        if (_saveAppStateTimer) flushSaveAppState();
        else if (state.currentTrackId) savePlaybackCheckpoint(true);
      });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          if (_saveAppStateTimer) flushSaveAppState();
          else if (state.currentTrackId && state.isPlaying) savePlaybackCheckpoint(true);
        }
      });

