      // =========================================================================
      // ADD MUSIC SHEET & IMPORT / RE-SCAN EMBEDDED METADATA
      // =========================================================================
      function detectAddMusicPlatform() {
        if (hasAndroidFolderBridge()) return 'android';
        if (hasIosFolderBridge() || hasNativeDockBridge()) return 'ios';
        const ua = navigator.userAgent || '';
        if (/Android/i.test(ua)) return 'android';
        if (/iP(hone|ad|od)/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
        return 'ios';
      }

      function openAddMusicSheet(forcePlatform = null) {
        const target = forcePlatform || detectAddMusicPlatform();
        openBottomSheet(target === 'android' ? 'sheet-add-music-android' : 'sheet-add-music-ios');
      }

      async function triggerFolderImportAction() {
        closeAllBottomSheets();
        if (hasNativeFolderPicker()) {
          try {
            postFolderMessage({ action: 'pickFolder' });
          } catch {}
          return;
        }
        if (typeof window.showDirectoryPicker === 'function') {
          try {
            const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
            const entries = [];
            const walkWebDir = async (dh, depth = 0) => {
              if (depth > 4) return;
              for await (const [, handle] of dh.entries()) {
                if (handle.kind === 'directory') {
                  await walkWebDir(handle, depth + 1);
                } else if (handle.kind === 'file') {
                  const file = await handle.getFile();
                  entries.push({ file, fileHandle: handle });
                }
              }
            };
            await walkWebDir(dirHandle, 0);
            if (entries.length) await handleFileImport(entries);
            else showToast('所选文件夹内未发现音频文件');
          } catch (err) {
            if (!err || err.name !== 'AbortError') showToast('无法读取所选文件夹');
          }
          return;
        }
        $('file-import-input').click();
      }

      async function triggerMusicImport() {
        if (hasNativeFolderPicker()) {
          try {
            postFolderMessage({ action: 'pickAudioFiles' });
          } catch {}
          return;
        }
        if (typeof window.showOpenFilePicker === 'function') {
          try {
            const handles = await window.showOpenFilePicker({
              multiple: true,
              types: [
                {
                  description: '音频与 LRC 歌词',
                  accept: {
                    'audio/*': ['.mp3', '.flac', '.m4a', '.wav', '.ogg', '.aac'],
                    'text/plain': ['.lrc']
                  }
                }
              ]
            });
            if (!handles || !handles.length) return;
            const entries = [];
            for (const handle of handles) {
              try {
                const file = await handle.getFile();
                entries.push({ file, fileHandle: handle });
              } catch {}
            }
            if (entries.length) await handleFileImport(entries);
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }
        $('file-import-input').click();
      }

      // File inputs have no durable handle. Keep a bounded-memory content ID so a
      // later import can be verified without reading (or retaining) the old audio.
      const localFileDigests = new WeakMap();
      async function localFileDigest(file) {
        if (localFileDigests.has(file)) return localFileDigests.get(file);
        if (!globalThis.crypto?.subtle) return '';
        const chunk = 2 * 1024 * 1024;
        try {
          const parts = new Uint8Array(Math.ceil(file.size / chunk) * 32);
          for (let pos = 0; pos < file.size; pos += chunk) {
            const end = Math.min(pos + chunk, file.size);
            const bytes = await file.slice(pos, end).arrayBuffer();
            if (bytes.byteLength !== end - pos) return '';
            const hash = await crypto.subtle.digest('SHA-256', bytes);
            parts.set(new Uint8Array(hash), (pos / chunk) * 32);
          }
          const root = await crypto.subtle.digest('SHA-256', parts);
          const id = 'sha256-2m:' + Array.from(new Uint8Array(root), b => b.toString(16).padStart(2, '0')).join('');
          localFileDigests.set(file, id);
          return id;
        } catch { return ''; }
      }

      const _pendingBgDigestQueue = [];
      let _bgDigestRunning = false;
      function scheduleBackgroundContentDigest(trackRecord, file) {
        if (!trackRecord || !file || trackRecord.contentDigest || !globalThis.crypto?.subtle) return;
        _pendingBgDigestQueue.push({ trackRecord, file });
        if (_bgDigestRunning) return;
        _bgDigestRunning = true;
        const drain = async () => {
          try {
            while (_pendingBgDigestQueue.length) {
              const job = _pendingBgDigestQueue.shift();
              if (!job || !job.trackRecord || job.trackRecord.contentDigest) continue;
              if (!state.tracks.some((t) => t.id === job.trackRecord.id)) continue;
              const digest = await localFileDigest(job.file);
              if (digest && state.tracks.some((t) => t.id === job.trackRecord.id) && !job.trackRecord.contentDigest) {
                job.trackRecord.contentDigest = digest;
                job.trackRecord.contentDigestPending = false;
                await dbPut('tracks', toStorableTrackRecord(job.trackRecord));
              }
              await new Promise((r) => setTimeout(r, 40));
            }
          } finally {
            _bgDigestRunning = false;
          }
        };
        setTimeout(drain, 120);
      }

      // A browser may expose two unrelated files with exactly the same name, size
      // and relative path. Compare bytes only for candidates, in bounded chunks.
      async function matchesLocalFile(track, file, probe, handle, manual = false) {
        if (track.isNativeDoc || track.isRemote || (track.fileSize !== file.size && !(manual && !track.fileSize))) return false;
        if (track.importProbe && probe && track.importProbe !== probe) return false;
        let previous = sessionFileMap.get(track.id) || track.blob;
        if (previous === file) return true;
        if (handle && track.fileHandle && file.lastModified === track.lastModified) {
          try { if (await handle.isSameEntry(track.fileHandle)) return true; } catch {}
        }
        if (track.contentDigest) {
          if (track.contentDigest.startsWith('full:') && probe && file.size <= 256 * 1024) {
            return track.contentDigest === 'full:' + probe;
          }
          const digest = await localFileDigest(file);
          if (digest) return digest === track.contentDigest;
        }
        if (!previous && track.fileHandle) {
          try { previous = await track.fileHandle.getFile(); } catch {}
        }
        if (!previous || typeof previous.slice !== 'function') {
          const isPendingDigest = Boolean(track.contentDigestPending);
          // Pending background digest interrupted by reload: NEVER weak-match during import/batch relink.
          // Only allow rescue if the user explicitly clicked this exact broken track to relink it.
          if (isPendingDigest) {
            return Boolean(
              manual === 'explicit' &&
              !track.contentDigest &&
              (!track.importProbe || (probe && probe === track.importProbe))
            );
          }
          // Only an explicit, unambiguous manual relink may use a legacy partial probe.
          if (manual && !track.contentDigest && (!track.importProbe || (probe && probe === track.importProbe))) return true;
          if (file.size <= 256 * 1024 && probe && probe === track.importProbe) return true;
          // Legacy pre-contentDigest or revoked-handle track: require exact size + mtime + header SHA-256 probe.
          return Boolean(
            !track.contentDigest &&
            probe && track.importProbe && probe === track.importProbe &&
            file.lastModified && track.lastModified && file.lastModified === track.lastModified
          );
        }
        if (previous.size !== file.size) return false;
        try {
          const compareSlice = async (start, end) => {
            const [a, b] = await Promise.all([previous, file].map(f => f.slice(start, end).arrayBuffer()));
            const x = new Uint8Array(a), y = new Uint8Array(b);
            if (x.length !== end - start || y.length !== end - start) return false;
            for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
            return true;
          };
          // Samples reject mismatches quickly, but only checking every gap can prove equality.
          const sample = 256 * 1024;
          const last = file.size - sample;
          const offsets = file.size > 4 * 1024 * 1024
            ? [0, Math.floor(last / 3), Math.floor(2 * last / 3), last] : [];
          for (const start of offsets) {
            if (!(await compareSlice(start, start + sample))) return false;
          }
          const chunk = 1024 * 1024;
          let pos = 0;
          for (const end of [...offsets, file.size]) {
            for (; pos < end; pos += chunk) {
              if (!(await compareSlice(pos, Math.min(pos + chunk, end)))) return false;
            }
            pos = end + sample;
          }
          return true;
        } catch { return false; }
      }

      async function handleFileImport(fileListOrEntries) {
        const rawItems = [...(fileListOrEntries || [])];
        if (!rawItems.length) return;

        const entries = rawItems.map((item) =>
          item && item.file ? item : { file: item, fileHandle: null }
        );

        const audioEntries = [];
        const lrcByDirBase = new Map();
        const lrcMap = new Map();
        const lrcBaseCount = new Map();

        let skippedOggOnIos = 0;
        const isIosEnv = hasNativeAudioBridge() || /iP(hone|ad|od)/i.test(navigator.userAgent || '');
        for (const entry of entries) {
          const f = entry.file;
          if (!f) continue;
          const lower = f.name.toLowerCase();
          if (lower.endsWith('.lrc')) {
            const base = f.name.replace(/\.lrc$/i, '').trim().toLowerCase();
            const relP = String(f.webkitRelativePath || '').replace(/\\/g, '/');
            const slashIdx = relP.lastIndexOf('/');
            const dirPrefix = slashIdx >= 0 ? relP.slice(0, slashIdx).toLowerCase() : '';
            try {
              const buf = await f.arrayBuffer();
              const text = decodeTagBytes(new Uint8Array(buf), 0);
              lrcByDirBase.set(`${dirPrefix}/${base}`, text);
              lrcBaseCount.set(base, (lrcBaseCount.get(base) || 0) + 1);
              if (!lrcMap.has(base)) lrcMap.set(base, text);
            } catch {}
          } else if (isIosEnv && lower.endsWith('.ogg')) {
            skippedOggOnIos++;
          } else if (f.type.startsWith('audio/') || /\.(mp3|flac|m4a|wav|ogg|aac)$/i.test(lower)) {
            audioEntries.push(entry);
          }
        }
        if (skippedOggOnIos > 0) {
          showToast(`已跳过 ${skippedOggOnIos} 个 .ogg 文件（iOS 原生解码不支持 OGG，建议转为 FLAC/M4A/MP3）`);
        }

        let failedImports = 0;
        let matchedExistingLrcCount = 0;
        for (const [baseName, lrcText] of lrcMap.entries()) {
          if (lrcBaseCount.get(baseName) > 1) continue;
          const existing = state.tracks.find(
            (t) => t.title.toLowerCase() === baseName || (t.fileName && t.fileName.replace(/\.[^/.]+$/, '').toLowerCase() === baseName)
          );
          if (existing) {
            if (!existing.isRemote && !isCloudSourceTrack(existing) &&
                !(await dbPut('tracks', toStorableTrackRecord({ ...existing, lrc: lrcText })))) {
              failedImports++;
              continue;
            }
            existing.lrc = lrcText;
            matchedExistingLrcCount++;
          }
        }

        if (!audioEntries.length) {
          if (failedImports) return showToast('有 ' + failedImports + ' 份歌词未能保存');
          if (matchedExistingLrcCount > 0) {
            if (state.currentTrackId) {
              const cur = getTrackDisplay(state.tracks.find((t) => t.id === state.currentTrackId));
              state.parsedLyrics = parseLrcText(cur.lrc, cur.tlyric, cur.romalrc, cur.ylrc);
              renderLyricsList();
            }
            showToast(`已为 ${matchedExistingLrcCount} 首歌曲匹配外挂 LRC 歌词`);
          } else {
            showToast('请选择音频文件（MP3 / FLAC / M4A）或同名 .lrc 歌词');
          }
          return;
        }

        showToast(`正在原位解析 ${audioEntries.length} 首歌曲的封面与歌词...`);
        let importedCount = 0;
        let skippedDupCount = 0;
        const trackIdx = createTrackLookupIndex(state.tracks);
        const relinkCandidates = [];
        const pendingBatch = [];
        const IMPORT_BATCH_SIZE = 32;
        let lastYieldAt = performance.now();

        const flushImportBatch = async () => {
          if (!pendingBatch.length) return;
          const items = pendingBatch.splice(0, pendingBatch.length);
          const records = items.map((it) => toStorableTrackRecord(it.record));
          const ok = await dbPutBatch('tracks', records);
          if (ok) {
            for (const it of items) it.commit();
            return;
          }
          // Fallback to per-item save if a single record rejects
          for (let i = 0; i < items.length; i++) {
            if (await dbPut('tracks', records[i])) {
              items[i].commit();
            } else {
              failedImports++;
            }
          }
        };

        for (const entry of audioEntries) {
          const file = entry.file;
          try {
            const relKey = String(file.webkitRelativePath || '').replace(/\\/g, '/').trim();
            const fileSize = Number(file.size || 0);
            const lastModified = Number(file.lastModified || 0);
            const meta = await readMetadataFromFile(file);
            const candidates = trackIdx.byBaseFileName.get(file.name.toLowerCase()) || [];
            let existing = null;
            for (const candidate of candidates) {
              if (candidate.relKey && relKey && candidate.relKey !== relKey) continue;
              if (await matchesLocalFile(candidate, file, meta.importProbe, entry.fileHandle)) {
                existing = candidate;
                break;
              }
            }
            if (existing) {
              const draft = { ...existing };
              const needsDigest = !draft.contentDigest || draft.contentDigest.startsWith('full:');
              const willQueueBg = needsDigest && fileSize > 8 * 1024 * 1024 && Boolean(globalThis.crypto?.subtle);
              if (entry.fileHandle || draft.lastModified !== lastModified || (needsDigest && fileSize <= 8 * 1024 * 1024) || (willQueueBg && !draft.contentDigestPending)) {
                if (needsDigest && fileSize <= 8 * 1024 * 1024) {
                  draft.contentDigest = await localFileDigest(file);
                  draft.contentDigestPending = false;
                } else if (willQueueBg) {
                  if (draft.contentDigest && draft.contentDigest.startsWith('full:')) draft.contentDigest = '';
                  draft.contentDigestPending = true;
                }
                if (entry.fileHandle) draft.fileHandle = entry.fileHandle;
                draft.lastModified = lastModified;
                const refExisting = existing;
                pendingBatch.push({
                  record: draft,
                  commit: () => {
                    Object.assign(refExisting, draft);
                    sessionFileMap.set(refExisting.id, file);
                    if (willQueueBg) scheduleBackgroundContentDigest(refExisting, file);
                    relinkCandidates.push(refExisting);
                    skippedDupCount++;
                  }
                });
              } else {
                sessionFileMap.set(existing.id, file);
                if (willQueueBg) scheduleBackgroundContentDigest(existing, file);
                relinkCandidates.push(existing);
                skippedDupCount++;
              }
              if (pendingBatch.length >= IMPORT_BATCH_SIZE) await flushImportBatch();
              if (performance.now() - lastYieldAt >= 16) {
                await new Promise((r) => setTimeout(r, 0));
                lastYieldAt = performance.now();
              }
              continue;
            }
            const baseName = file.name.replace(/\.[^/.]+$/, '').trim().toLowerCase();
            const slashIdx = relKey.lastIndexOf('/');
            const dirPrefix = slashIdx >= 0 ? relKey.slice(0, slashIdx).toLowerCase() : '';
            const externalLrc =
              lrcByDirBase.get(`${dirPrefix}/${baseName}`) ||
              (lrcBaseCount.get(baseName) === 1 ? (lrcMap.get(baseName) || '') : '');
            const id = `trk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

            const inlineDigest = fileSize <= 8 * 1024 * 1024 ? await localFileDigest(file) : '';
            const willHashBg = !inlineDigest && fileSize > 8 * 1024 * 1024 && Boolean(globalThis.crypto?.subtle);
            const trackRecord = {
              id,
              relKey: relKey || '',
              fileName: file.name,
              fileSize,
              lastModified,
              fileHandle: entry.fileHandle || null,
              importProbe: meta.importProbe || '',
              contentDigest: inlineDigest,
              contentDigestPending: willHashBg,
              title: meta.title,
              artist: meta.artist,
              album: meta.album,
              year: meta.year || '',
              cover: meta.cover || DEFAULT_APP_COVER,
              hasEmbeddedCover: Boolean(meta.cover),
              lrc: externalLrc || meta.lrc || '',
              audioSpec: meta.audioSpec || null,
              duration: 0,
              addedAt: Date.now()
            };

            trackIdx.add(trackRecord);
            pendingBatch.push({
              record: trackRecord,
              commit: () => {
                sessionFileMap.set(id, file);
                state.tracks.unshift(trackRecord);
                relinkCandidates.push(trackRecord);
                if (willHashBg) scheduleBackgroundContentDigest(trackRecord, file);
                importedCount++;
              }
            });
            if (pendingBatch.length >= IMPORT_BATCH_SIZE) await flushImportBatch();
            if (performance.now() - lastYieldAt >= 16) {
              await new Promise((r) => setTimeout(r, 0));
              lastYieldAt = performance.now();
            }
          } catch { failedImports++; }
        }
        await flushImportBatch();

        const relinkedCount = await reconcilePendingBackupManifest(relinkCandidates);
        refreshLibraryQueueIfAppropriate();
        renderLibrary();
        if (!state.currentTrackId && state.queue.length) {
          await loadTrack(state.queue[0], false);
        } else if (!state.currentTrackId && state.tracks.length) {
          await loadTrack(state.tracks[0].id, false);
        } else if (state.currentTrackId) {
          const cur = getTrackDisplay(state.tracks.find((t) => t.id === state.currentTrackId));
          if (cur) {
            state.parsedLyrics = parseLrcText(cur.lrc, cur.tlyric, cur.romalrc, cur.ylrc);
            renderLyricsList();
          }
        }
        const relinkSuffix = relinkedCount > 0 ? `，已恢复关联 ${relinkedCount} 首备份曲目` : '';
        if (failedImports) return showToast('已导入 ' + importedCount + ' 首，' + failedImports + ' 首未保存，请检查存储空间');
        showToast(skippedDupCount > 0 ? `导入 ${importedCount} 首，已跳过 ${skippedDupCount} 首重复歌曲${relinkSuffix}` : `原位导入成功（${importedCount} 首，零音频体积占用${relinkSuffix}）`);
      }

      async function relinkLocalFiles(fileList) {
        const files = [...(fileList || [])];
        const pendingId = state.pendingRelinkTrackId;
        const intent = state.relinkIntent;
        state.pendingRelinkTrackId = null;
        if (!files.length) return;
        // One selection can repair only one binding. Match the stored probe
        // before considering a manual fallback for an older, unambiguous entry.
        const byName = new Map();
        for (const trk of state.tracks) {
          if (trk.isRemote || isCloudSourceTrack(trk) || trk.isNativeDoc) continue;
          const nameKey = String(trk.fileName || '').toLowerCase();
          if (!nameKey) continue;
          if (!byName.has(nameKey)) byName.set(nameKey, []);
          byName.get(nameKey).push(trk);
        }
        const isSingleFilePick = files.length === 1;
        const selectedNameSizeCounts = new Map();
        for (const file of files) {
          const nsKey = `${String(file.name || '').toLowerCase()}\0${file.size}`;
          selectedNameSizeCounts.set(nsKey, (selectedNameSizeCounts.get(nsKey) || 0) + 1);
        }
        let matchedCount = 0;
        let writeFailures = 0;
        for (const file of files) {
          const nameKey = String(file.name || '').toLowerCase();
          const candidates = (byName.get(nameKey) || []).filter(t => !t.fileSize || t.fileSize === file.size);
          if (!candidates.length) continue;
          let probe = '';
          try {
            probe = typeof computeFileImportProbe === 'function'
              ? await computeFileImportProbe(file)
              : (await readMetadataFromFile(file)).importProbe;
          } catch { continue; }
          const sameNameSizeCount = selectedNameSizeCounts.get(`${nameKey}\0${file.size}`) || 1;
          const explicitTarget = (isSingleFilePick && pendingId)
            ? candidates.find(t => t.id === pendingId)
            : null;
          let matches = [];
          for (const candidate of candidates) {
            const hasStrongIdentity = Boolean(candidate.contentDigest || sessionFileMap.get(candidate.id) || candidate.fileHandle);
            if (!hasStrongIdentity && sameNameSizeCount > 1) continue;
            if (explicitTarget && candidate !== explicitTarget && !hasStrongIdentity) continue;
            if (await matchesLocalFile(candidate, file, probe, null, false)) matches.push(candidate);
          }
          if (!matches.length && isSingleFilePick) {
            if (explicitTarget) {
              if (await matchesLocalFile(explicitTarget, file, probe, null, 'explicit')) {
                matches = [explicitTarget];
              }
            } else if (candidates.length === 1) {
              if (await matchesLocalFile(candidates[0], file, probe, null, true)) {
                matches = [candidates[0]];
              }
            }
          }
          if (matches.length > 1) matches = matches.filter(t => t.lastModified === file.lastModified);
          if (matches.length !== 1) continue;
          const trk = matches[0];
          const draft = { ...trk };
          draft.fileSize = file.size;
          draft.lastModified = file.lastModified;
          draft.importProbe = probe;
          if (file.size <= 8 * 1024 * 1024) {
            draft.contentDigest = await localFileDigest(file) || draft.contentDigest || '';
            draft.contentDigestPending = false;
          } else {
            const hasCanonical = Boolean(draft.contentDigest && !draft.contentDigest.startsWith('full:'));
            draft.contentDigest = hasCanonical ? draft.contentDigest : '';
            draft.contentDigestPending = !hasCanonical && Boolean(globalThis.crypto?.subtle);
          }
          if (!(await dbPut('tracks', toStorableTrackRecord(draft)))) {
            writeFailures++;
            continue;
          }
          Object.assign(trk, draft);
          sessionFileMap.set(trk.id, file);
          byName.set(nameKey, byName.get(nameKey).filter(t => t !== trk));
          if (trk.contentDigestPending) {
            scheduleBackgroundContentDigest(trk, file);
          }
          matchedCount++;
        }
        renderLibrary();
        if (writeFailures) return showToast('已关联 ' + matchedCount + ' 首，' + writeFailures + ' 首未保存');
        if (matchedCount > 0) {
          showToast(`已关联 ${matchedCount} 个原音频文件`);
          if (pendingId && intent && state.relinkIntent === intent && intent.seq === loadSeq &&
              intent.epoch === playbackQueueEpoch && sessionFileMap.has(pendingId)) {
            await loadTrack(pendingId, true);
          }
        } else {
          showToast('未找到唯一匹配的原音频文件');
        }
      }

      async function rescanTracksMetadata(targetTrackId = null) {
        const targets = targetTrackId
          ? state.tracks.filter((t) => t.id === targetTrackId)
          : state.tracks.filter((t) => !t.isRemote && !isCloudSourceTrack(t));

        if (!targets.length) {
          showToast('当前没有可重新解析的本地音频文件');
          return;
        }

        showToast(`正在重新识别 ${targets.length} 首歌曲的内嵌封面与歌词...`);
        let updatedCount = 0;
        let writeFailures = 0;
        const rescanBatch = [];
        const RESCAN_BATCH_SIZE = 32;
        let lastRescanYield = performance.now();
        const flushRescanBatch = async () => {
          if (!rescanBatch.length) return;
          const items = rescanBatch.splice(0, rescanBatch.length);
          const records = items.map((it) => toStorableTrackRecord(it.draft));
          if (await dbPutBatch('tracks', records)) {
            for (const it of items) {
              Object.assign(it.trk, it.draft);
              updatedCount++;
            }
          } else {
            for (let i = 0; i < items.length; i++) {
              if (await dbPut('tracks', records[i])) {
                Object.assign(items[i].trk, items[i].draft);
                updatedCount++;
              } else {
                writeFailures++;
              }
            }
          }
        };

        for (const trk of targets) {
          try {
            let meta = null;
            if (trk.isNativeDoc && (trk.nativeUri || trk.nativePath)) {
              const url = await resolveNativeDocUrl(trk.nativePath || '', trk.nativeUri || '');
              if (url) {
                const resp = await fetch(url, { headers: { Range: 'bytes=0-2097151' } });
                if (resp.ok || resp.status === 206) {
                  const buf = await resp.arrayBuffer();
                  const sliceBuf = buf.byteLength > 3 * 1024 * 1024 ? buf.slice(0, 3 * 1024 * 1024) : buf;
                  meta = await extractEmbeddedMetadata(sliceBuf, trk.fileName || trk.title || '');
                }
              }
            } else {
              const file = await resolveTrackFile(trk, true);
              if (file) {
                meta = await readMetadataFromFile(file);
              }
            }
            if (!meta) continue;
            const draft = { ...trk };
            if (meta.cover) {
              draft.cover = meta.cover;
              draft.hasEmbeddedCover = true;
            }
            if (meta.lrc) draft.lrc = meta.lrc;
            const baseFallback = (draft.fileName || '').replace(/\.[^/.]+$/, '').trim();
            if (meta.title && (!draft.title || draft.title === '未知曲目' || draft.title === baseFallback)) draft.title = meta.title;
            if (meta.artist && (!draft.artist || draft.artist === '未知歌手')) draft.artist = meta.artist;
            if (meta.album && (!draft.album || draft.album === '未知专辑')) draft.album = meta.album;
            if (meta.year) draft.year = meta.year;

            rescanBatch.push({ trk, draft });
            if (rescanBatch.length >= RESCAN_BATCH_SIZE) await flushRescanBatch();
            if (performance.now() - lastRescanYield >= 16) {
              await new Promise((r) => setTimeout(r, 0));
              lastRescanYield = performance.now();
            }
          } catch {}
        }
        await flushRescanBatch();
        if (updatedCount > 0 && hasOnlineSources()) OnlineBridge.invalidateLibraryGroups();

        renderLibrary();
        if (state.currentTrackId) {
          const cur = getTrackDisplay(state.tracks.find((t) => t.id === state.currentTrackId));
          if (cur) {
            $('mini-cover').src = cur.cover;
            $('np-cover-img-rounded').src = cur.cover;
            $('np-cover-img-vinyl').src = cur.cover;
            $('np-cover-img-disc').src = cur.cover;
            syncAmbientCoverGlow(cur.cover);
            updateAuroraColorsFromCover(cur.cover);
            state.parsedLyrics = parseLrcText(cur.lrc, cur.tlyric, cur.romalrc, cur.ylrc);
            renderLyricsList();
          }
        }
        if (writeFailures) return showToast('更新 ' + updatedCount + ' 首，' + writeFailures + ' 首未保存');
        showToast(`重新识别完成（已更新 ${updatedCount} 首）`);
      }

      // =========================================================================
      // SLEEP TIMER
      // =========================================================================
      function syncSleepSliderVisual(mins) {
        const clamped = Math.max(0, Math.min(120, Number(mins) || 0));
        const pct = (clamped / 120) * 100;
        const sl = $('sleep-timer-slider');
        if (sl) sl.value = String(clamped);
        const fill = $('sleep-slider-fill');
        const thumb = $('sleep-slider-thumb');
        if (fill) fill.style.width = `${pct}%`;
        if (thumb) thumb.style.left = `${pct}%`;
      }

      function syncRateSliderUI(rate) {
        const clamped = Math.max(0, Math.min(2, Math.round((Number(rate) || 0) * 20) / 20));
        const pct = (clamped / 2) * 100;
        const sl = $('playback-rate-slider');
        if (sl) sl.value = String(clamped);
        const fill = $('rate-slider-fill');
        const thumb = $('rate-slider-thumb');
        if (fill) fill.style.width = `${pct}%`;
        if (thumb) thumb.style.left = `${pct}%`;
        const status = $('playback-rate-status');
        if (status) status.textContent = clamped <= 0.001 ? '0.00x (暂停)' : `${clamped.toFixed(2)}x`;
        const trRateBtn = $('btn-np-tr-rate');
        if (trRateBtn) trRateBtn.classList.toggle('is-trans-active', Math.abs(clamped - 1) > 0.01);
      }

      function syncLyricOffsetSliderUI(offsetSec) {
        const clamped = Math.max(-10, Math.min(10, Math.round((Number(offsetSec) || 0) * 10) / 10));
        const pct = ((clamped + 10) / 20) * 100;
        const sl = $('lyric-offset-slider');
        if (sl) sl.value = String(clamped);
        const fill = $('lyric-offset-fill');
        const thumb = $('lyric-offset-thumb');
        if (fill) {
          if (clamped >= 0) {
            fill.style.left = '50%';
            fill.style.width = `${(clamped / 10) * 50}%`;
          } else {
            const w = (-clamped / 10) * 50;
            fill.style.left = `${50 - w}%`;
            fill.style.width = `${w}%`;
          }
        }
        if (thumb) thumb.style.left = `${pct}%`;
        const badge = $('lyric-offset-badge');
        if (badge) badge.textContent = `${clamped > 0 ? '+' : ''}${clamped.toFixed(1)}s`;
      }

      function setSleepTimer(val, silent = false, originalDeadline = 0) {
        clearInterval(state.sleepIntervalId);
        if (audioFxRuntime.sleepFadeFactor !== 1) {
          audioFxRuntime.sleepFadeFactor = 1;
          applyMasterGain(0.1);
        }
        const timed = val !== 'track' && val !== '0' && val !== 0;
        const mins = Math.max(1, Math.min(120, parseInt(val, 10) || 1));
        state.sleepTimerEnd = timed ? (originalDeadline || Date.now() + mins * 60 * 1000) : null;
        state.sleepStopAfterTrack = false;
        if (!originalDeadline && hasAndroidPlaybackService()) {
          postNativeAudioMessage({ action: 'setSleepDeadline', deadline: state.sleepTimerEnd || 0 });
        }

        document.querySelectorAll('.sleep-opt-btn').forEach((btn) => {
          const active = btn.dataset.sleep === String(val);
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/[0.08]', !active);
          btn.classList.toggle('text-white/75', !active);
        });

        const badge = $('np-sleep-badge');
        const trSleepBtn = $('btn-np-tr-sleep');
        if (val === '0' || val === 0) {
          syncSleepSliderVisual(0);
          $('sleep-timer-status').textContent = '未开启';
          badge.classList.add('hidden');
          if (trSleepBtn) trSleepBtn.classList.remove('is-trans-active');
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          if (!silent) showToast('定时关闭已取消');
          return;
        }

        if (val === 'track') {
          syncSleepSliderVisual(0);
          state.sleepStopAfterTrack = true;
          $('sleep-timer-status').textContent = '播完当前歌曲后停止';
          badge.textContent = '1首';
          badge.classList.remove('hidden');
          if (trSleepBtn) trSleepBtn.classList.add('is-trans-active');
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          if (!silent) showToast('将在播完当前歌曲后暂停');
          return;
        }
        if (trSleepBtn) trSleepBtn.classList.add('is-trans-active');

        syncSleepSliderVisual(mins);
        if (!originalDeadline && hasAndroidPlaybackService()) syncNativeNextUp();
        badge.classList.remove('hidden');

        audioFxRuntime.sleepFadeFactor = 1;
        if (!originalDeadline) applyMasterGain(0.1);
        const updateCountdown = () => {
          const remain = Math.max(0, state.sleepTimerEnd - Date.now());
          if (remain <= 20000 && remain > 0 && !hasNativeAudioBridge()) {
            audioFxRuntime.sleepFadeFactor = Math.max(0, remain / 20000);
            applyMasterGain(0.95);
          }
          if (remain <= 0) {
            clearInterval(state.sleepIntervalId);
            state.sleepTimerEnd = null;
            audio.pause();
            state.isPlaying = false;
            audioFxRuntime.sleepFadeFactor = 1;
            applyMasterGain(0.05);
            updatePlayStateUI();
            syncSleepSliderVisual(0);
            $('sleep-timer-status').textContent = '未开启';
            badge.classList.add('hidden');
            showToast('定时结束，已暂停播放');
            return;
          }
          const m = Math.floor(remain / 60000);
          const s = Math.floor((remain % 60000) / 1000);
          const str = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
          $('sleep-timer-status').textContent = `剩余 ${str}`;
          badge.textContent = `${m + 1}m`;
        };

        updateCountdown();
        state.sleepIntervalId = setInterval(updateCountdown, 1000);
        if (!silent) showToast(`已开启 ${mins} 分钟定时关闭`);
      }

      // =========================================================================
      // #9 LIBRARY HEALTH CHECK, BATCH METADATA REPAIR & DUPLICATE FOLDING ENGINE
      // =========================================================================
      const libraryHealthState = {
        running: false,
        cancelToken: 0,
        scope: 'local', // 'local' | 'online' (online only active when remote sources exist)
        lastReport: null
      };

      function isTrackMissingCover(raw) {
        const d = getTrackDisplay(raw);
        const c = String(d.cover || '').trim();
        return !c || c === DEFAULT_APP_COVER || c.endsWith('/icon-512.png') || c === './icon-512.png' || c === 'icon-512.png';
      }

      function isTrackMissingLyrics(raw) {
        const d = getTrackDisplay(raw);
        return !String(d.lrc || '').trim();
      }

      function isTrackExternalSource(raw) {
        return Boolean(raw && (raw.isRemote || isCloudSourceTrack(raw)));
      }

      function getTrackSourceTagLabel(raw) {
        if (!raw) return '未知';
        if (hasOnlineSources() && typeof OnlineBridge.getTrackSourceTagLabel === 'function') {
          return OnlineBridge.getTrackSourceTagLabel(raw);
        }
        return '本地';
      }

      function buildDuplicateGroups(list) {
        const groups = new Map();
        for (const trk of list) {
          const key = normalizeDuplicateTrackKey(trk);
          if (!key) continue;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(trk);
        }
        const duplicateGroups = [];
        for (const [key, items] of groups.entries()) {
          if (items.length > 1) {
            const ranked = [...items].sort((a, b) => scoreTrackAudioQuality(b) - scoreTrackAudioQuality(a));
            duplicateGroups.push({ key, best: ranked[0], items: ranked });
          }
        }
        duplicateGroups.sort((a, b) => b.items.length - a.items.length);
        return duplicateGroups;
      }

      function analyzeLibraryHealth(scopeOverride = null) {
        const tracks = Array.isArray(state.tracks) ? state.tracks : [];
        const localTracks = [];
        const remoteTracks = [];
        for (const trk of tracks) {
          if (isTrackExternalSource(trk)) remoteTracks.push(trk);
          else localTracks.push(trk);
        }

        const localMissingCover = [];
        const localMissingLyrics = [];
        for (const trk of localTracks) {
          if (isTrackMissingCover(trk)) localMissingCover.push(trk);
          if (isTrackMissingLyrics(trk)) localMissingLyrics.push(trk);
        }
        const localDupes = buildDuplicateGroups(localTracks);
        let localScore = 100;
        if (localTracks.length > 0) {
          const coverPenalty = Math.min(35, (localMissingCover.length / localTracks.length) * 42);
          const lrcPenalty = Math.min(35, (localMissingLyrics.length / localTracks.length) * 42);
          const dupePenalty = Math.min(20, (localDupes.length / Math.max(1, localTracks.length)) * 45);
          localScore = Math.max(10, Math.round(100 - coverPenalty - lrcPenalty - dupePenalty));
        }
        const localReport = {
          scope: 'local',
          total: localTracks.length,
          missingCover: localMissingCover,
          missingLyrics: localMissingLyrics,
          duplicateGroups: localDupes,
          score: localScore
        };

        // Third-party / remote tracks fetch lyrics dynamically on playback; never penalize them for missing local .lrc files
        const remoteMissingCover = [];
        let remoteGrayCount = 0;
        let remoteCachedLyrics = 0;
        for (const trk of remoteTracks) {
          if (isTrackMissingCover(trk)) remoteMissingCover.push(trk);
          if (!isTrackMissingLyrics(trk)) remoteCachedLyrics++;
          if (trk._healthGrayState === 'unavailable' || trk._healthGrayState === 'preview') remoteGrayCount++;
        }
        const allDupes = buildDuplicateGroups(tracks);
        const remoteDupes = allDupes.filter((g) => g.items.some((x) => isTrackExternalSource(x)));
        let remoteScore = 100;
        if (remoteTracks.length > 0) {
          const coverPenalty = Math.min(35, (remoteMissingCover.length / remoteTracks.length) * 42);
          const grayPenalty = Math.min(40, (remoteGrayCount / remoteTracks.length) * 60);
          const dupePenalty = Math.min(15, (remoteDupes.length / Math.max(1, remoteTracks.length)) * 35);
          remoteScore = Math.max(10, Math.round(100 - coverPenalty - grayPenalty - dupePenalty));
        }
        const onlineReport = {
          scope: 'online',
          total: remoteTracks.length,
          missingCover: remoteMissingCover,
          missingLyrics: [],
          cachedLyricsCount: remoteCachedLyrics,
          grayCount: remoteGrayCount,
          duplicateGroups: remoteDupes,
          score: remoteScore
        };

        const allowOnline = Boolean(hasOnlineSources());
        const resolvedScope = allowOnline && (scopeOverride === 'online' || (!scopeOverride && libraryHealthState.scope === 'online'))
          ? 'online'
          : 'local';
        const active = resolvedScope === 'online' ? onlineReport : localReport;

        let overallScore = 100;
        if (localTracks.length > 0 && (!allowOnline || remoteTracks.length === 0)) {
          overallScore = localScore;
        } else if (allowOnline && remoteTracks.length > 0 && localTracks.length === 0) {
          overallScore = remoteScore;
        } else if (allowOnline && localTracks.length > 0 && remoteTracks.length > 0) {
          overallScore = Math.round(
            (localScore * localTracks.length + remoteScore * remoteTracks.length) / (localTracks.length + remoteTracks.length)
          );
        }

        const report = {
          ...active,
          scope: resolvedScope,
          local: localReport,
          online: onlineReport,
          overallScore
        };
        libraryHealthState.lastReport = report;
        return report;
      }

      function setLibraryHealthScope(nextScope) {
        libraryHealthState.scope = (hasOnlineSources() && nextScope === 'online') ? 'online' : 'local';
        renderLibraryHealthSheet();
      }

      function appendHealthLog(line) {
        const box = $('health-log-box');
        if (!box) return;
        const row = document.createElement('div');
        row.textContent = line;
        box.appendChild(row);
        while (box.children.length > 40) box.removeChild(box.firstChild);
        box.scrollTop = box.scrollHeight;
      }

      function setHealthProgress(visible, label = '', pct = 0) {
        const wrap = $('health-progress-wrap');
        if (wrap) wrap.classList.toggle('hidden', !visible);
        if ($('health-progress-label')) $('health-progress-label').textContent = label;
        const p = Math.max(0, Math.min(100, Math.round(pct)));
        if ($('health-progress-pct')) $('health-progress-pct').textContent = `${p}%`;
        if ($('health-progress-bar')) $('health-progress-bar').style.width = `${p}%`;
      }

      function renderLibraryHealthSheet() {
        const report = analyzeLibraryHealth();
        const isOnlineScope = report.scope === 'online';

        if ($('health-tab-count-local')) $('health-tab-count-local').textContent = String(report.local.total);
        if ($('health-tab-count-online')) $('health-tab-count-online').textContent = String(report.online.total);
        document.querySelectorAll('.health-scope-tab-btn').forEach((btn) => {
          const active = btn.dataset.healthScope === report.scope;
          btn.classList.toggle('is-active-tab', active);
          btn.classList.toggle('text-white/75', !active);
          btn.classList.toggle('hover:text-white', !active);
        });

        if ($('health-sheet-sub')) {
          $('health-sheet-sub').textContent = isOnlineScope
            ? '第三方平台曲库体检 · 封面完整性、可播状态与跨源多版本'
            : '本地曲库完整度诊断 · 缺封面/缺本地歌词统计 · 同名多版本优选';
        }
        if ($('health-score-num')) $('health-score-num').textContent = report.total > 0 ? String(report.score) : '—';
        if ($('health-score-label')) $('health-score-label').textContent = isOnlineScope ? '平台健康分' : '本地健康分';
        if ($('health-score-bar')) $('health-score-bar').style.width = `${report.total > 0 ? report.score : 100}%`;
        if ($('health-stat-total')) {
          $('health-stat-total').textContent = isOnlineScope
            ? `共 ${report.total} 首第三方曲目`
            : `共 ${report.total} 首本地曲目`;
        }
        if ($('health-stat-missing-cover')) $('health-stat-missing-cover').textContent = String(report.missingCover.length);
        if ($('health-stat-missing-lrc')) {
          const lrcEl = $('health-stat-missing-lrc');
          if (isOnlineScope) {
            lrcEl.textContent = '按需获取';
            lrcEl.className = 'text-xs font-bold text-emerald-300 leading-5';
          } else {
            lrcEl.textContent = String(report.missingLyrics.length);
            lrcEl.className = 'text-sm font-bold text-sky-200 tabular-nums';
          }
        }
        if ($('health-stat-lrc-label')) {
          $('health-stat-lrc-label').textContent = isOnlineScope ? '云端歌词(免本地)' : '缺本地歌词';
        }
        if ($('health-stat-dupes')) $('health-stat-dupes').textContent = `${report.duplicateGroups.length} 组`;
        if ($('health-stat-dupes-label')) $('health-stat-dupes-label').textContent = isOnlineScope ? '跨源多版本' : '同名多版本';

        const scopeNoteEl = $('health-scope-note');
        if (scopeNoteEl) {
          if (isOnlineScope) {
            scopeNoteEl.textContent = '第三方平台歌词存于云端，播放时自动获取，本身不存于本地设备，不计入缺歌词扣分。';
            scopeNoteEl.classList.remove('hidden');
          } else if (hasOnlineSources() && report.local.total === 0 && report.online.total > 0) {
            scopeNoteEl.textContent = '当前尚未导入本地音乐，可切换上方「第三方平台」查看平台曲库体检。';
            scopeNoteEl.classList.remove('hidden');
          } else {
            scopeNoteEl.classList.add('hidden');
          }
        }

        if ($('health-actions-local')) $('health-actions-local').classList.toggle('hidden', isOnlineScope);
        if ($('health-actions-online')) $('health-actions-online').classList.toggle('hidden', !isOnlineScope);

        const badge = $('diy-health-badge');
        if (badge) badge.textContent = `${report.overallScore} 分 ›`;

        const colBtn = $('btn-health-collapse-toggle');
        if (colBtn) {
          const on = Boolean(state.diy?.collapseDuplicates);
          colBtn.classList.toggle('bg-sky-500', on);
          colBtn.classList.toggle('justify-end', on);
          colBtn.classList.toggle('bg-white/15', !on);
          colBtn.classList.toggle('justify-start', !on);
        }

        const dupesEl = $('health-dupes-list');
        if (!dupesEl) return;
        if (!report.duplicateGroups.length) {
          dupesEl.innerHTML = `<div class="rounded-2xl bg-white/[0.04] border border-white/[0.08] px-3.5 py-3 text-xs text-white/45 text-center">${isOnlineScope ? '未发现跨平台或同名多版本重复曲目' : '未发现本地同名多版本重复曲目'}</div>`;
          return;
        }
        dupesEl.innerHTML = report.duplicateGroups.slice(0, 24).map((g) => {
          const bestDisp = getTrackDisplay(g.best);
          const bestQ = typeof getTrackQualityBadge === 'function' ? getTrackQualityBadge(g.best) : 'HQ';
          const others = g.items.slice(1).map((o) => {
            const q = typeof getTrackQualityBadge === 'function' ? getTrackQualityBadge(o) : 'STD';
            return `${getTrackSourceTagLabel(o)}·${q}`;
          }).join(' / ');
          return `
            <div class="rounded-2xl bg-white/[0.05] border border-white/10 px-3 py-2.5 flex items-center justify-between gap-2.5">
              <div class="min-w-0 flex-1">
                <div class="text-xs font-semibold text-white truncate">${escapeHtml(bestDisp.title)}</div>
                <div class="text-[10.5px] text-white/50 truncate">${escapeHtml(bestDisp.artist)} · 优选: <span class="text-emerald-300">${escapeHtml(getTrackSourceTagLabel(g.best))}·${escapeHtml(bestQ)}</span></div>
                <div class="text-[10px] text-white/40 truncate">已折叠版本: ${escapeHtml(others)}</div>
              </div>
              <button type="button" data-health-play-id="${escapeHtml(g.best.id)}" class="px-2.5 py-1 rounded-full bg-white/[0.12] hover:bg-white/20 text-[10.5px] font-semibold text-sky-200 shrink-0">播优选</button>
            </div>`;
        }).join('');
      }

      function openLibraryHealthSheet() {
        if (hasOnlineSources()) {
          const tracks = Array.isArray(state.tracks) ? state.tracks : [];
          const hasLocal = tracks.some((t) => !isTrackExternalSource(t));
          const hasRemote = tracks.some((t) => isTrackExternalSource(t));
          if (!hasLocal && hasRemote) {
            libraryHealthState.scope = 'online';
          } else if (state.musicSource === 'local' && hasLocal) {
            libraryHealthState.scope = 'local';
          } else if (state.musicSource && state.musicSource !== 'local' && hasRemote) {
            libraryHealthState.scope = 'online';
          } else {
            libraryHealthState.scope = 'local';
          }
        } else {
          libraryHealthState.scope = 'local';
        }
        renderLibraryHealthSheet();
        openBottomSheet('sheet-library-health');
      }

      // =========================================================================
      // #11 LYRIC ANNOTATIONS / SINGLE-TRACK LISTENING DIARY ENGINE
      // =========================================================================
      const lyricNoteEditorState = {
        trackId: null,
        lineKey: '',
        lyricIdx: -1,
        lyricText: '',
        time: 0,
        mood: ''
      };

      function getLyricNoteKey(item) {
        if (!item) return '0';
        const t = Number(item.time);
        if (Number.isFinite(t)) return String(Math.round(t * 10));
        return String(item.text || '').slice(0, 24);
      }

      function getTrackLyricNote(trackId, item) {
        if (!trackId || !item || !state.lyricNotes || !state.lyricNotes[trackId]) return null;
        return state.lyricNotes[trackId][getLyricNoteKey(item)] || null;
      }

      function getAllNotesForTrack(trackId) {
        if (!trackId || !state.lyricNotes || !state.lyricNotes[trackId]) return [];
        return Object.entries(state.lyricNotes[trackId])
          .map(([k, v]) => ({ key: k, ...v }))
          .filter((x) => x && x.text)
          .sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
      }

      function syncFloatingLyricNoteBubble(item, lyricIdx = -1) {
        const bubble = $('np-lyric-note-bubble');
        if (!bubble) return;
        const npOpen = isNowPlayingOpen();
        const note = (npOpen && item && state.currentTrackId) ? getTrackLyricNote(state.currentTrackId, item) : null;
        if (!note || !note.text) {
          bubble.classList.remove('is-visible');
          return;
        }
        bubble.dataset.lyricIdx = String(lyricIdx >= 0 ? lyricIdx : (state.activeLyricIdx >= 0 ? state.activeLyricIdx : 0));
        const moodEl = $('np-lyric-note-mood');
        if (moodEl) {
          moodEl.textContent = note.mood || '';
          moodEl.classList.toggle('hidden', !note.mood);
        }
        if ($('np-lyric-note-text')) $('np-lyric-note-text').textContent = note.text;
        bubble.classList.add('is-visible');
      }

      function syncLyricNoteMoodButtons() {
        document.querySelectorAll('.lyric-note-mood-btn').forEach((btn) => {
          const active = btn.dataset.noteMood === lyricNoteEditorState.mood;
          btn.classList.toggle('bg-sky-400/30', active);
          btn.classList.toggle('border-sky-300/60', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/10', !active);
          btn.classList.toggle('text-white/75', !active);
        });
      }

      function renderTrackLyricNotesList(trackId) {
        const listEl = $('lyric-note-track-list');
        if (!listEl) return;
        const notes = getAllNotesForTrack(trackId);
        if (!notes.length) {
          listEl.innerHTML = '<div class="text-xs text-white/40 text-center py-3">这首歌还没有批注，长按任意歌词行即可记录心情</div>';
          return;
        }
        listEl.innerHTML = notes.map((n) => `
          <div data-note-jump-time="${Number(n.time) || 0}" data-note-key="${escapeHtml(n.key)}" class="rounded-2xl bg-white/[0.06] border border-white/10 px-3 py-2 cursor-pointer hover:bg-white/10 transition">
            <div class="flex items-center justify-between gap-2 text-[10.5px] text-white/50">
              <span class="truncate">${escapeHtml(n.lyricText || '')}</span>
              <span class="shrink-0 font-mono text-sky-200">${formatTime(Number(n.time) || 0)}${n.mood ? ' · ' + escapeHtml(n.mood) : ''}</span>
            </div>
            <div class="text-xs text-white/[0.92] mt-1">${escapeHtml(n.text)}</div>
          </div>`).join('');
      }

      function openLyricNoteSheet(lyricIdx = -1) {
        if (!state.currentTrackId) {
          showToast('请先播放一首歌曲');
          return;
        }
        const idx = lyricIdx >= 0 ? lyricIdx : (state.activeLyricIdx >= 0 ? state.activeLyricIdx : 0);
        const item = state.parsedLyrics[idx] || { time: audio.currentTime || 0, text: getTrackDisplay(state.tracks.find((t) => t.id === state.currentTrackId))?.title || '单曲批注' };
        const key = getLyricNoteKey(item);
        const existing = getTrackLyricNote(state.currentTrackId, item);
        lyricNoteEditorState.trackId = state.currentTrackId;
        lyricNoteEditorState.lineKey = key;
        lyricNoteEditorState.lyricIdx = idx;
        lyricNoteEditorState.lyricText = item.text || '';
        lyricNoteEditorState.time = Number(item.time) || 0;
        lyricNoteEditorState.mood = existing?.mood || '';

        if ($('lyric-note-quote')) $('lyric-note-quote').textContent = item.text || '单曲批注';
        if ($('lyric-note-input')) $('lyric-note-input').value = existing?.text || '';
        if ($('btn-lyric-note-delete')) $('btn-lyric-note-delete').classList.toggle('hidden', !existing);
        syncLyricNoteMoodButtons();
        renderTrackLyricNotesList(state.currentTrackId);
        openBottomSheet('sheet-lyric-note');
      }

