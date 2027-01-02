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
        let wdRevision = 0;
        let wdListRevision = 0;
        let wdListAbort = null;
        let wdDirty = false;
        let wdLoaded;
        function invalidateDavList() {
          wdListRevision++;
          if (wdListAbort) {
            try { wdListAbort.abort(); } catch {}
            wdListAbort = null;
          }
          $('wd-remote-list')?.replaceChildren();
        }
        function editDavTarget() {
          wdDirty = true;
          wdInputsLoaded = true;
          wdRevision++;
          invalidateDavList();
          updateWebDavBadge('待保存，自动备份暂停', false);
        }
        function checkDavRevision(revision) {
          if (wdDirty || revision !== wdRevision) throw new Error('WebDAV 配置已更改，请刷新目录');
        }
        function snapshotId() {
          const bytes = crypto.getRandomValues(new Uint8Array(8));
          return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
        }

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

        // Feature #7: Web Crypto AES-256-GCM + PBKDF2-SHA256 optional backup encryption (chunked base64 + compact JSON; A-2.21)
        function bytesToB64(u8) {
          const CHUNK = 8192;
          const parts = [];
          for (let i = 0; i < u8.length; i += CHUNK) {
            parts.push(String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + CHUNK))));
          }
          return btoa(parts.join(''));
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
          const plainStr = JSON.stringify(obj);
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
          });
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
          return 'Basic ' + bytesToB64(bytes);
        }

        function normalizeDirUrl(rawUrl) {
          let u = String(rawUrl || '').trim();
          if (!u) return '';
          if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
          try {
            const parsed = new URL(u);
            if (!parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) return '';
            u = parsed.href;
          } catch { return ''; }
          u = u.endsWith('/') ? u : (u + '/');
          if (/^http:\/\/dav\.jianguoyun\.com\//i.test(u)) {
            u = u.replace(/^http:\/\//i, 'https://');
          }
          if (/^https?:\/\/dav\.jianguoyun\.com\/dav\/$/i.test(u)) {
            u = u + 'FengMusic/';
          }
          return u;
        }

        function getEffectiveWdPass() {
          return sessionWdPass || wdCfg.pass || '';
        }

        function isPrivateLanHost(hostname) {
          let h = String(hostname || '').trim().toLowerCase();
          if (!h) return false;
          if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
          const zoneIdx = h.indexOf('%');
          if (zoneIdx > 0) h = h.slice(0, zoneIdx);
          if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.lan') ||
              h.endsWith('.home.arpa') || h.endsWith('.home') || h.endsWith('.internal') || h.endsWith('.intranet')) {
            return true;
          }
          if (!h.includes(':') && !h.includes('.') && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(h)) {
            return true;
          }
          const v4Mapped = h.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
          if (v4Mapped) h = v4Mapped[1];
          const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
          if (m) {
            const o = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
            if (o.some((n) => n < 0 || n > 255)) return false;
            const [a, b] = o;
            return a === 10 || a === 127 || (a === 192 && b === 168) ||
              (a === 172 && b >= 16 && b <= 31) ||
              (a === 169 && b === 254) ||
              (a === 100 && b >= 64 && b <= 127);
          }
          if (h.includes(':')) {
            if (/^f[cd][0-9a-f]{0,2}:/i.test(h)) return true;
            if (/^fe[89ab][0-9a-f]:/i.test(h)) return true;
          }
          return false;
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
          if (!scope.playlists && !scope.stats && !scope.lyrics && !scope.diy) {
            if (!scope.wallpapers || ![state.diy.homeBgUrl, state.diy.homeBgLandscapeUrl,
              state.diy.playerBgUrl, state.diy.playerBgLandscapeUrl].some(Boolean)) {
              throw new Error('请至少选择一项有内容的备份范围');
            }
          }
          const referencedIds = new Set();
          const addId = (id) => { if (id) referencedIds.add(id); };
          const addIdList = (arr) => { if (Array.isArray(arr)) arr.forEach(addId); };
          const addObjKeys = (obj) => { if (obj && typeof obj === 'object') Object.keys(obj).forEach(addId); };

          const backupObj = {
            app: 'FENG MUSIC',
            version: '__FENG_APP_VERSION__',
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
          if (scope.wallpapers && !scope.diy) {
            backupObj.diy = {};
            for (const key of ['homeBgUrl', 'homeBgLandscapeUrl', 'playerBgUrl', 'playerBgLandscapeUrl']) {
              if (state.diy[key]) backupObj.diy[key] = state.diy[key];
            }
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
          const modes = {
            sortMode: ['default', 'title', 'artist', 'album', 'custom'],
            albumSortMode: ['az', 'za', 'count', 'custom', 'name'],
            artistSortMode: ['az', 'za', 'count', 'custom', 'name'],
            libViewMode: ['list', 'canvas', 'coverflow'],
            playMode: ['loop', 'one', 'shuffle', 'sequence']
          };
          for (const [key, allowed] of Object.entries(modes)) {
            if (parsed[key] != null && !allowed.includes(parsed[key])) throw new Error('备份选项无效：' + key);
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
            // Normalize known legacy numeric strings before either restore mode uses them.
            const count = (value, integral = false) => {
              const n = typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
              if (!Number.isFinite(n) || n < 0 || (integral && !Number.isSafeInteger(n))) throw new Error('备份统计数值无效');
              return n;
            };
            const stats = parsed.stats;
            if ('totalPlays' in stats) stats.totalPlays = count(stats.totalPlays, true);
            if ('totalSeconds' in stats) stats.totalSeconds = count(stats.totalSeconds);
            for (const key of ['dailySeconds', 'nightSeconds', 'trackPlays']) {
              if (!(key in stats)) continue;
              if (!isPlainRecord(stats[key])) throw new Error('备份统计明细无效');
              for (const [id, value] of Object.entries(stats[key])) {
                if (!validId(id)) throw new Error('备份统计键无效');
                stats[key][id] = count(value, key === 'trackPlays');
              }
            }
            for (const rows of [stats.recentPlays, stats.playHistory]) {
              if (!Array.isArray(rows)) continue;
              for (const row of rows) {
                if (!isPlainRecord(row) || !validId(row.trackId)) throw new Error('备份播放记录曲目无效');
                const rawTs = row.at ?? row.playedAt ?? row.ts;
                let ts = 0;
                if (rawTs == null || rawTs === '') {
                  ts = 0;
                } else if (typeof rawTs === 'string' && !/^\d+(\.\d+)?$/.test(rawTs.trim())) {
                  const parsedMs = Date.parse(rawTs);
                  if (!Number.isFinite(parsedMs) || parsedMs < 0) throw new Error('备份时间戳无效');
                  ts = Math.floor(parsedMs);
                } else {
                  ts = count(rawTs, true);
                }
                if (ts > 8640000000000000) throw new Error('备份时间戳无效');
                row.at = ts;
              }
            }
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

          const safeBackupImgUrl = (raw) => {
            if (typeof sanitizeCoverUrl === 'function') return sanitizeCoverUrl(raw, '');
            const s = String(raw ?? '').trim();
            if (!s || /[\x00-\x20"'<>`\\]/.test(s)) return '';
            if (s.startsWith('./') || s.startsWith('/icon-512.png') || s.startsWith('icon-512.png')) return s;
            if (/^(?:https?|blob|capacitor|capacitor-file):\/\//i.test(s) || /^blob:https?:/i.test(s) || /^blob:capacitor:/i.test(s)) return s;
            if (/^data:image\/(?:png|jpe?g|webp|gif|bmp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(s)) return s;
            return '';
          };

          // Stage 1: Validate and compute EVERY next field into local staging variables (ZERO mutation to `state`!)
          let nextPlaylists = undefined;
          if (Array.isArray(parsed.playlists)) {
            const incomingPls = parsed.playlists.map((pl) => {
              if (!pl || typeof pl !== 'object') throw new Error('备份歌单条目损坏');
              const nextIds = [...new Set(pl.trackIds.map(remapTrackId))];
              if (hasOnlineSources() && typeof OnlineBridge.normalizeBackupPlaylist === 'function') {
                const normalizedPl = OnlineBridge.normalizeBackupPlaylist(pl, nextIds, remapTrackId);
                if (normalizedPl && 'cover' in normalizedPl) {
                  const safePlCover = safeBackupImgUrl(normalizedPl.cover);
                  if (safePlCover) normalizedPl.cover = safePlCover;
                  else delete normalizedPl.cover;
                }
                return normalizedPl;
              }
              const cleanPl = {
                id: pl.id,
                name: pl.name || '未命名歌单',
                trackIds: nextIds
              };
              const safePlCover = pl.cover ? safeBackupImgUrl(pl.cover) : '';
              if (safePlCover) cleanPl.cover = safePlCover;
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
              const mergedNights = { ...(state.stats.nightSeconds || {}) };
              for (const [d, sec] of Object.entries(inc.nightSeconds || {})) {
                mergedNights[d] = Math.max(Number(mergedNights[d] || 0), Number(sec || 0));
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
                nightSeconds: mergedNights,
                playHistory: mergedHist.slice(0, 2000),
                recentPlays: mergedHist.slice(0, 30)
              };
            } else {
              nextStats = { ...state.stats, nightSeconds: {}, ...inc };
            }
          }

          const nextLyricOffsets = parsed.lyricOffsets
            ? (isMerge ? { ...state.lyricOffsets, ...remapRecordMap(parsed.lyricOffsets) } : remapRecordMap(parsed.lyricOffsets))
            : undefined;
          const sanitizeCustomMetaMap = (rawMap) => {
            const remapped = remapRecordMap(rawMap);
            const clean = {};
            for (const [tid, entry] of Object.entries(remapped)) {
              if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
              const copy = { ...entry };
              if ('cover' in copy) {
                const safeCover = safeBackupImgUrl(copy.cover);
                if (safeCover) copy.cover = safeCover;
                else delete copy.cover;
              }
              clean[tid] = copy;
            }
            return clean;
          };
          const nextCustomMeta = parsed.customMeta
            ? (isMerge ? { ...state.customMeta, ...sanitizeCustomMetaMap(parsed.customMeta) } : sanitizeCustomMetaMap(parsed.customMeta))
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
            if (typeof normalizeAudioFxState === 'function') {
              nextAudioFx = normalizeAudioFxState(parsed.audioFx, state.audioFx, isMerge);
            } else {
              const incCustoms = Array.isArray(parsed.audioFx.customPresets)
                ? parsed.audioFx.customPresets.filter((p) => p && typeof p === 'object' && Array.isArray(p.gains) && p.gains.length === 5 && p.gains.every((v) => Number.isFinite(Number(v)))).map((p, idx) => ({ id: String(p.id || `eq_${idx}`), name: String(p.name || '自定义预设').slice(0, 32), gains: p.gains.map((v) => Math.max(-12, Math.min(12, Number(v)))) }))
                : undefined;
              const incPeq = Array.isArray(parsed.audioFx.peqBands)
                ? parsed.audioFx.peqBands.filter((b) => b && typeof b === 'object' && Number.isFinite(Number(b.freq)) && Number.isFinite(Number(b.gain))).slice(0, 15).map((b, idx) => ({
                    id: String(b.id || `peq_${idx + 1}`).slice(0, 32),
                    enabled: b.enabled !== false,
                    type: (b.type === 'LS' || b.type === 'HS') ? b.type : 'PK',
                    freq: Math.max(20, Math.min(20000, Number(b.freq))),
                    gain: Math.max(-24, Math.min(12, Number(b.gain))),
                    q: Math.max(0.1, Math.min(20, Number(b.q) || 1))
                  }))
                : undefined;
              const rawMode = String(parsed.audioFx.transitionMode || '');
              const validMode = (rawMode === 'off' || rawMode === 'gapless' || rawMode === 'fixed' || rawMode === 'smart')
                ? rawMode
                : (Boolean(parsed.audioFx.fadeEnabled) && Number(parsed.audioFx.fadeSecs) > 0
                    ? 'fixed'
                    : (parsed.audioFx.gaplessEnabled !== false ? 'gapless' : 'off'));
              const nextFx = {
                ...state.audioFx,
                eqVersion: 2,
                transitionMode: validMode,
                smartBeatMatchEnabled: Object.prototype.hasOwnProperty.call(parsed.audioFx, 'smartBeatMatchEnabled')
                  ? (parsed.audioFx.smartBeatMatchEnabled !== false)
                  : (state.audioFx?.smartBeatMatchEnabled !== false),
                fadeEnabled: Boolean(parsed.audioFx.fadeEnabled),
                fadeSecs: Number(parsed.audioFx.fadeSecs) > 0 ? Number(parsed.audioFx.fadeSecs) : state.audioFx.fadeSecs,
                eqEnabled: Boolean(parsed.audioFx.eqEnabled),
                eqPreset: parsed.audioFx.eqPreset || state.audioFx.eqPreset || 'flat',
                eqPreampDb: Number.isFinite(Number(parsed.audioFx.eqPreampDb)) ? Math.max(-24, Math.min(0, Number(parsed.audioFx.eqPreampDb))) : (Number(state.audioFx?.eqPreampDb) || 0),
                eqAutoHeadroom: Object.prototype.hasOwnProperty.call(parsed.audioFx, 'eqAutoHeadroom') ? (parsed.audioFx.eqAutoHeadroom !== false) : (state.audioFx?.eqAutoHeadroom !== false),
                eqCorrectionEnabled: Object.prototype.hasOwnProperty.call(parsed.audioFx, 'eqCorrectionEnabled') ? (parsed.audioFx.eqCorrectionEnabled !== false) : (state.audioFx?.eqCorrectionEnabled !== false),
                reverbPreset: REVERB_PRESETS[parsed.audioFx.reverbPreset] ? parsed.audioFx.reverbPreset : 'off',
                loudnessEnabled: parsed.audioFx.loudnessEnabled !== false,
                gaplessEnabled: parsed.audioFx.gaplessEnabled !== false,
                eqGains: Array.isArray(parsed.audioFx.eqGains) && parsed.audioFx.eqGains.length === 5
                  ? parsed.audioFx.eqGains.map((v) => Math.max(-12, Math.min(12, Number(v) || 0)))
                  : [0, 0, 0, 0, 0],
                ...(incPeq !== undefined ? { peqBands: incPeq } : {}),
                ...(incCustoms !== undefined ? { customPresets: isMerge ? [...(state.audioFx?.customPresets || []), ...incCustoms] : incCustoms } : {})
              };
              if (hasOnlineSources() && typeof OnlineBridge.restoreAudioFxExtra === 'function') {
                OnlineBridge.restoreAudioFxExtra(nextFx, parsed.audioFx);
              }
              nextAudioFx = nextFx;
            }
          }
          const nextTrackLoudness = parsed.trackLoudness && typeof parsed.trackLoudness === 'object'
            ? (isMerge ? { ...state.trackLoudness, ...remapRecordMap(parsed.trackLoudness) } : remapRecordMap(parsed.trackLoudness))
            : undefined;
          const nextPlaybackRate = (Number.isFinite(parsed.playbackRate) && parsed.playbackRate > 0) ? Math.min(2, parsed.playbackRate) : undefined;

          const wallpaperKvRecords = [];
          let nextDiy = undefined;
          if (parsed.diy && typeof parsed.diy === 'object') {
            const incomingDiy = { ...parsed.diy };
            if (incomingDiy.showWaves === false) incomingDiy.waveStyle = 'off';
            delete incomingDiy.showWaves;
            const bgPairs = [
              ['homeBgUrl', 'homeBgDataUrl'],
              ['homeBgLandscapeUrl', 'homeBgLandscapeDataUrl'],
              ['playerBgUrl', 'playerBgDataUrl'],
              ['playerBgLandscapeUrl', 'playerBgLandscapeDataUrl']
            ];
            for (const [field, kvKey] of bgPairs) {
              const safeBg = incomingDiy[field] ? safeBackupImgUrl(incomingDiy[field]) : '';
              if (safeBg) {
                incomingDiy[field] = safeBg;
                wallpaperKvRecords.push({ key: kvKey, value: safeBg });
              } else {
                delete incomingDiy[field];
              }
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
            if (incomingDiy.themeMode === 'system' || incomingDiy.themeMode === 'light' || incomingDiy.themeMode === 'dark') {
              nextDiy.themeMode = incomingDiy.themeMode;
            } else if (incomingDiy.theme === 'light' || incomingDiy.theme === 'dark' || incomingDiy.theme === 'system') {
              nextDiy.themeMode = incomingDiy.theme;
            } else {
              nextDiy.themeMode = (state.diy?.themeMode === 'light' || state.diy?.themeMode === 'dark' || state.diy?.themeMode === 'system')
                ? state.diy.themeMode
                : 'system';
            }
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
          if (nextDiy !== undefined) state.diy = { ...nextDiy, islandLyrics: true };
          state.pendingBackupManifest = nextPendingManifest;

          let persisted = false;
          const extraKvRecords = (stagedOnlineExtra && hasOnlineSources() && typeof OnlineBridge.getStagedBackupKvRecords === 'function')
            ? OnlineBridge.getStagedBackupKvRecords(stagedOnlineExtra)
            : [];
          const usedBatch = typeof dbPutBatch === 'function';
          try {
            const splitRecords = typeof buildAppStateKvRecords === 'function' ? buildAppStateKvRecords(state, { includeLegacy: false }) : [];
            const kvRecords = [...wallpaperKvRecords, buildAppStatePayload(), ...splitRecords, ...extraKvRecords];
            persisted = usedBatch
              ? await dbPutBatch('kv', kvRecords)
              : await saveAppState(true);
          } catch {
            persisted = false;
          }

          if (!persisted) {
            Object.assign(state, rollbackSnapshot);
            if (onlineRollback && typeof OnlineBridge.rollbackBackupExtra === 'function') {
              await Promise.resolve(OnlineBridge.rollbackBackupExtra(onlineRollback)).catch(() => {});
            }
            throw new Error('写入本地存储失败（存储空间可能不足）');
          }

          if (stagedOnlineExtra && typeof OnlineBridge.finalizeBackupExtra === 'function') {
            let finRes = { ok: true };
            try {
              finRes = await OnlineBridge.finalizeBackupExtra(stagedOnlineExtra, { idbCommitted: usedBatch, extraKvRecords });
            } catch (e) {
              finRes = { ok: false, error: e?.message || '个性化数据写入本地存储失败' };
            }
            if (finRes && finRes.ok === false) {
              Object.assign(state, rollbackSnapshot);
              if (onlineRollback && typeof OnlineBridge.rollbackBackupExtra === 'function') {
                await Promise.resolve(OnlineBridge.rollbackBackupExtra(onlineRollback)).catch(() => {});
              }
              try {
                if (typeof saveAppState === 'function') await saveAppState(true);
              } catch {}
              throw new Error(finRes.error || '个性化数据写入本地存储失败，已回滚本次恢复');
            }
          }
          if (nextPlaylists !== undefined && hasOnlineSources() && typeof OnlineBridge.hydratePlaylistTracks === 'function') {
            OnlineBridge.hydratePlaylistTracks(state.playlists);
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
            if (typeof syncRateSliderUI === 'function') syncRateSliderUI(nextPlaybackRate);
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
              : 'wd-auto-days-btn py-1.5 rounded-xl text-[11px] font-semibold bg-white/[0.08] text-white/75 hover:bg-white/15 transition';
          });
          const keep = Number(wdCfg.autoKeepCount ?? 10);
          document.querySelectorAll('.wd-auto-keep-btn').forEach((btn) => {
            const active = Number(btn.dataset.wdKeep || 0) === keep;
            btn.className = active
              ? 'wd-auto-keep-btn px-2 py-1 rounded-lg text-[10px] font-semibold bg-white text-zinc-950 transition'
              : 'wd-auto-keep-btn px-2 py-1 rounded-lg text-[10px] font-semibold bg-white/[0.08] text-white/70 transition';
          });
          if ($('chk-wd-auto-dated')) $('chk-wd-auto-dated').checked = wdCfg.autoDated !== false;
          if ($('chk-wd-require-enc')) $('chk-wd-require-enc').checked = Boolean(wdCfg.requireEncryption);
          if (!wdDirty && $('chk-wd-remember-pass')) $('chk-wd-remember-pass').checked = Boolean(wdCfg.rememberPass);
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
          return saved;
        }

        let wdInputsLoaded = false;

        async function loadWebDavConfig(syncInputs = false) {
          if (!wdLoaded) wdLoaded = readSavedDavConfig();
          await wdLoaded;
          if (syncInputs && !wdInputsLoaded) {
            if ($('wd-url')) $('wd-url').value = wdCfg.url || '';
            if ($('wd-user')) $('wd-user').value = wdCfg.user || '';
            if ($('wd-pass')) $('wd-pass').value = sessionWdPass;
            if ($('wd-filename')) $('wd-filename').value = wdCfg.filename;
            if (wdCfg.autoScope) applyScopeToCheckboxes(wdCfg.autoScope);
            wdInputsLoaded = true;
          }
        }

        async function readSavedDavConfig() {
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
          wdCfg.url = normalizeDirUrl(wdCfg.url);
          updateWebDavBadge(
            isLegacyAutoSchedule(wdCfg) ? '旧计划已暂停' : (wdCfg.url ? '已保存配置' : '未配置'),
            isLegacyAutoSchedule(wdCfg) ? false : Boolean(wdCfg.url)
          );
          syncAutoBackupUI();
        }

        async function saveWebDavConfigFromInputs() {
          await loadWebDavConfig(true);
          const nextUrl = normalizeDirUrl($('wd-url')?.value || '');
          if (!nextUrl) {
            showToast('请输入有效的 WebDAV 目录地址，账号密码请单独填写');
            return null;
          }
          const user = String($('wd-user')?.value || '').trim();
          if (wdCfg.url !== nextUrl || wdCfg.user !== user) {
            if (wdCfg.autoIntervalDays) showToast('目标已更换，请重新选择自动备份周期');
            wdCfg.autoIntervalDays = 0;
            wdCfg.lastAutoBackupAt = 0;
            wdCfg.lastUploadedFilename = '';
            wdCfg.allowLanHttp = false;
            invalidateDavList();
            wdRevision++;
          }
          const revision = wdRevision;
          const rememberPass = $('chk-wd-remember-pass') ? Boolean($('chk-wd-remember-pass').checked) : Boolean(wdCfg.rememberPass);
          const rawPass = String($('wd-pass')?.value || '');
          sessionWdPass = rawPass;
          wdCfg = {
            ...wdCfg, url: nextUrl, user, pass: '', rememberPass,
            filename: sanitizeFilename($('wd-filename')?.value),
            deviceTag: wdCfg.deviceTag || snapshotId()
          };
          if ($('wd-url')) $('wd-url').value = nextUrl;
          if ($('wd-filename')) $('wd-filename').value = wdCfg.filename;
          const saved = await persistWebDavConfig();
          if (!saved || revision !== wdRevision) return null;
          wdDirty = false;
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

        async function davRequest(method, url, { headers = {}, data = undefined, timeoutMs = 15000, silent = false, revision = wdRevision, signal = null } = {}) {
          checkDavRevision(revision);
          await assertWebDavTransportSafe(url, silent);
          checkDavRevision(revision);
          const reqHeaders = { ...headers };
          const effPass = getEffectiveWdPass();
          if (wdCfg.user || effPass) {
            reqHeaders['Authorization'] = encodeBasicAuth(wdCfg.user, effPass);
          }
          const upperMethod = String(method || 'GET').toUpperCase();
          if (typeof fengHttpRequest === 'function') {
            const res = await fengHttpRequest({
              method: upperMethod,
              url,
              headers: reqHeaders,
              data,
              responseType: 'text',
              timeoutMs,
              signal,
              retries: (upperMethod === 'GET' || upperMethod === 'PROPFIND' || upperMethod === 'HEAD') ? 1 : 0,
              allowHttp: true
            });
            checkDavRevision(revision);
            const text = typeof res.data === 'string' ? res.data : (res.data != null ? JSON.stringify(res.data) : '');
            return { status: Number(res.status || 0), text };
          }
          if (hasNativeHttp()) {
            const opts = { method: upperMethod, url, headers: reqHeaders, responseType: 'text', connectTimeout: timeoutMs, readTimeout: timeoutMs };
            if (data !== undefined) opts.data = data;
            const res = await window.Capacitor.Plugins.CapacitorHttp.request(opts);
            checkDavRevision(revision);
            const text = typeof res.data === 'string' ? res.data : (res.data != null ? JSON.stringify(res.data) : '');
            return { status: Number(res.status || 0), text };
          }
          const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const onAbort = ctrl && signal ? () => { try { ctrl.abort(); } catch {} } : null;
          if (onAbort && signal) {
            if (signal.aborted) onAbort();
            else signal.addEventListener('abort', onAbort, { once: true });
          }
          const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
          try {
            const resp = await fetch(url, {
              method: upperMethod,
              headers: reqHeaders,
              body: data !== undefined ? data : undefined,
              signal: ctrl ? ctrl.signal : undefined
            });
            const text = await resp.text();
            checkDavRevision(revision);
            return { status: resp.status, text };
          } finally {
            if (timer) clearTimeout(timer);
            if (onAbort && signal) signal.removeEventListener('abort', onAbort);
          }
        }

        function strongEtagHeader(etag) {
          const val = String(etag || '').trim();
          if (!val || /^W\//i.test(val)) return {};
          return { 'If-Match': val };
        }

        async function pruneOldAutoBackups(revision, uploadedName) {
          const keep = Number(wdCfg.autoKeepCount ?? 10);
          if (!Number.isInteger(keep) || keep <= 0 || !wdCfg.deviceTag) return;
          const base = wdCfg.url;
          const res = await davRequest('PROPFIND', base, { headers: { Depth: '1' }, revision, silent: true });
          if (res.status < 200 || res.status >= 300) throw new Error('无法读取快照目录');
          const mine = parsePropfindJsonFiles(res.text, base).filter(f =>
            /^FENG-MUSIC-auto-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-[a-f0-9]{16}-[a-f0-9]{16}\.json$/.test(f.name)
            && f.name.split('-').slice(-2)[0] === wdCfg.deviceTag);
          if (!mine.some(f => f.name === uploadedName)) return;
          for (const file of mine.filter(f => f.name !== uploadedName).slice(keep - 1)) {
            const headers = strongEtagHeader(file.etag);
            const result = await davRequest('DELETE', base + encodeURIComponent(file.name), { headers, revision, silent: true });
            if (result.status < 200 || result.status >= 300) throw new Error('无法清理旧快照');
          }
        }

        function parsePropfindJsonFiles(xmlText, baseDirUrl) {
          const items = [];
          const seen = new Set();
          try {
            const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
            const responses = Array.from(doc.getElementsByTagName('*')).filter((el) => (el.localName || '').toLowerCase() === 'response');
            const baseUrlObj = new URL(baseDirUrl);
            const baseHost = baseUrlObj.hostname.toLowerCase();
            const basePath = decodeURIComponent(baseUrlObj.pathname.replace(/\/+$/, ''));
            for (const resp of responses) {
              const findText = (tag) => {
                const el = Array.from(resp.getElementsByTagName('*')).find((n) => (n.localName || '').toLowerCase() === tag);
                return el ? (el.textContent || '').trim() : '';
              };
              const href = findText('href');
              if (!href) continue;
              let decodedName;
              try {
                const resource = new URL(href, baseDirUrl);
                const isRelativeHref = !/^[a-z][a-z0-9+.-]*:/i.test(href);
                const resHost = resource.hostname.toLowerCase();
                const allowedHost = isRelativeHref || resHost === baseHost || resHost === 'localhost' || resHost === '127.0.0.1';
                if (!allowedHost || resource.pathname.endsWith('/')) continue;
                const parts = resource.pathname.split('/');
                decodedName = decodeURIComponent(parts.pop());
                if (decodeURIComponent(parts.join('/')) !== basePath) continue;
              } catch { continue; }
              if (seen.has(decodedName) || !isFengBackupFilename(decodedName) || sanitizeFilename(decodedName) !== decodedName) continue;
              seen.add(decodedName);
              const size = Number(findText('getcontentlength') || 0);
              const modified = findText('getlastmodified') || '';
              items.push({ name: decodedName, size, modified, etag: findText('getetag') });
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
          return /^FENG-MUSIC-(?:(?:auto|backup)-)?\d{4}-\d{2}-\d{2}(?:_\d{2}-\d{2}(?:-\d{2}-(?:[a-f0-9]{16}-)?[a-f0-9]{16})?)?(?:\.enc)?\.json$/i.test(n);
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
          return Boolean(cfg?.url);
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
          const revision = wdRevision;
          if (!wdCfg.deviceTag) wdCfg.deviceTag = snapshotId();
          const now = new Date();
          const datePart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
          const timePart = [now.getHours(), now.getMinutes(), now.getSeconds()].map(n => String(n).padStart(2, '0')).join('-');
          const fname = dated
            ? 'FENG-MUSIC-' + (silent ? 'auto-' : '') + datePart + '_' + timePart + '-' + wdCfg.deviceTag + '-' + snapshotId() + '.json'
            : sanitizeFilename(wdCfg.filename);
          const targetUrl = wdCfg.url + encodeURIComponent(fname);
          if (!silent) showToast('正在上传备份到 WebDAV...');
          try {
            const jsonStr = await serializeMaybeEncryptedBackup(buildBackupPayload(effectiveScope));
            const putHeaders = { 'Content-Type': 'text/plain; charset=utf-8' };
            if (dated) putHeaders['If-None-Match'] = '*';
            let res = await davRequest('PUT', targetUrl, { headers: putHeaders, data: jsonStr, silent, revision });
            if (res.status === 404 || res.status === 409 || res.status === 403) {
              try {
                const uObj = new URL(wdCfg.url);
                const segs = uObj.pathname.split('/').filter(Boolean);
                let cur = uObj.origin + '/';
                for (let i = 0; i < segs.length; i++) {
                  cur += segs[i] + '/';
                  if (i >= 1) await davRequest('MKCOL', cur, { silent, revision }).catch(() => {});
                }
              } catch {
                await davRequest('MKCOL', wdCfg.url, { silent, revision }).catch(() => {});
              }
              res = await davRequest('PUT', targetUrl, { headers: putHeaders, data: jsonStr, silent, revision });
            }
            if (res.status >= 200 && res.status < 300) {
              checkDavRevision(revision);
              if (silent) wdCfg.lastAutoBackupAt = Date.now();
              wdCfg.lastUploadedFilename = fname;
              if (silent && encPass) wdCfg.requireEncryption = true;
              const recorded = await persistWebDavConfig();
              checkDavRevision(revision);
              syncAutoBackupUI();
              if (!recorded) {
                updateWebDavBadge('已上传，本地记录未保存', false);
                if (!silent) showToast('已上传，但本地备份记录未保存');
                return true;
              }
              updateWebDavBadge(silent ? '自动备份已同步' : '已同步', true);
              saveLastBackupNote(silent ? 'WebDAV 自动备份' : 'WebDAV 上传');
              if (dated && silent) {
                try { await pruneOldAutoBackups(revision, fname); }
                catch { updateWebDavBadge('已备份，快照清理未完成', false); }
              }
              if (!silent) {
                showToast(`已上传至 WebDAV：${fname}`);
                refreshRemoteList();
              }
              return true;
            } else {
              if (silent) updateWebDavBadge('自动备份失败 (' + res.status + ')', false);
              if (!silent) {
                updateWebDavBadge(`上传失败 (${res.status})`, false);
                showToast(`WebDAV 上传失败 (HTTP ${res.status})`);
              }
              return false;
            }
          } catch (e) {
            if (silent) updateWebDavBadge('自动备份异常', false);
            if (!silent) {
              updateWebDavBadge('上传异常', false);
              showToast(`WebDAV 上传异常：${e?.message || '请检查网络'}`);
            }
            return false;
          }
        }

        async function maybeRunAutoBackup() {
          if (autoBackupRunning || document.hidden) return;
          autoBackupRunning = true;
          try {
            await loadWebDavConfig();
            const days = Number(wdCfg.autoIntervalDays || 0);
            if (wdDirty || document.hidden || !days || !wdCfg.url) return;
            if (isLegacyAutoSchedule(wdCfg)) {
              wdCfg.legacyAutoPaused = true;
              updateWebDavBadge('旧计划已暂停', false);
              syncAutoBackupUI();
              return;
            }
            const intervalMs = days * 86400000;
            const last = Number(wdCfg.lastAutoBackupAt || 0);
            if (last && Date.now() - last < intervalMs) return;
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

        async function restoreFromWebDavFile(fname, revision) {
          if (wdDirty || revision !== wdRevision || !isFengBackupFilename(fname)) return;
          const cleanName = sanitizeFilename(fname || wdCfg.filename);
          const targetUrl = wdCfg.url + encodeURIComponent(cleanName);
          showToast(`正在从 WebDAV 拉取 ${cleanName}...`);
          try {
            const res = await davRequest('GET', targetUrl, { revision });
            if (res.status >= 200 && res.status < 300 && res.text) {
              const parsed = await parseMaybeEncryptedBackup(res.text);
              checkDavRevision(revision);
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

        async function deleteWebDavFile(file, revision) {
          const fname = file?.name;
          if (wdDirty || revision !== wdRevision || !isFengBackupFilename(fname) || sanitizeFilename(fname) !== fname) return;
          const targetUrl = wdCfg.url + encodeURIComponent(fname);
          if (!window.confirm('永久删除此云端文件？\n' + wdCfg.url + '\n' + fname)) return;
          try {
            const headers = strongEtagHeader(file.etag);
            const res = await davRequest('DELETE', targetUrl, { revision, headers });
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
          const revision = wdRevision;
          if (wdListAbort) {
            try { wdListAbort.abort(); } catch {}
            wdListAbort = null;
          }
          const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          wdListAbort = ctrl;
          const listing = ++wdListRevision;
          const current = () => !wdDirty && revision === wdRevision && listing === wdListRevision;
          box.innerHTML = '<div class="text-center py-3 text-[11px] text-white/45">正在读取 WebDAV 目录...</div>';
          try {
            const res = await davRequest('PROPFIND', wdCfg.url, { headers: { Depth: '1' }, signal: ctrl ? ctrl.signal : null });
            if (!current()) return;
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
            box.querySelectorAll('.btn-wd-row-restore').forEach((b, i) => {
              on(b, 'click', () => current() && restoreFromWebDavFile(files[i].name, revision));
            });
            box.querySelectorAll('.btn-wd-row-del').forEach((b, i) => {
              on(b, 'click', () => current() && deleteWebDavFile(files[i], revision));
            });
          } catch (e) {
            if (!current()) return;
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
              if (days > 0 && !(await saveWebDavConfigFromInputs())) return;
              if (days > 0) {
                try { buildBackupPayload(getScope()); } catch (e) { showToast(e.message); return; }
              }
              const previous = { ...wdCfg };
              wdCfg.autoIntervalDays = days;
              wdCfg.autoScope = getScope();
              wdCfg.autoPolicyVersion = AUTO_POLICY_VERSION;
              wdCfg.legacyAutoPaused = false;
              if (days > 0 && String($('bk-encrypt-pass')?.value || '').trim()) {
                wdCfg.requireEncryption = true;
              }
              if (!(await persistWebDavConfig())) {
                wdCfg = previous;
                syncAutoBackupUI();
                return;
              }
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
            if ($('chk-wd-remember-pass')?.checked) {
              editDavTarget();
              showToast('保存并测试后将使用系统安全存储');
              return;
            }
            wdCfg.rememberPass = false;
            await persistWebDavConfig();
            showToast('已关闭本地记住密码');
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
          let pendingExport = '';
          window.__fengExportResult = (result) => {
            const label = pendingExport;
            pendingExport = '';
            if (result === true || result === 'saved') {
              if (label) saveLastBackupNote(label);
              showToast('备份已保存到所选位置');
            } else {
              showToast(result === 'error' ? '保存失败，请检查存储空间和权限' : '已取消保存备份');
            }
          };
          on('btn-export-backup', async () => {
            if (pendingExport) return showToast('请先完成当前导出');
            let backupJson = '';
            try {
              backupJson = await serializeMaybeEncryptedBackup(buildBackupPayload());
            } catch (err) {
              showToast(`导出失败：${err?.message || '加密异常'}`);
              return;
            }
            const encrypted = Boolean(String($('bk-encrypt-pass')?.value || '').trim());
            const backupName = `FENG-MUSIC-backup-${new Date().toISOString().slice(0, 10)}${encrypted ? '.enc' : ''}.json`;
            const ios = window.webkit?.messageHandlers?.fengExport;
            const android = window.FengAndroidBridge;
            if (ios || typeof android?.exportBackup === 'function') {
              if (pendingExport) return;
              pendingExport = encrypted ? '本地加密导出' : '本地导出';
              try {
                if (ios) ios.postMessage({ filename: backupName, content: backupJson });
                else android.exportBackup(backupName, backupJson);
              } catch { window.__fengExportResult('error'); }
              return;
            }
            const blob = new Blob([backupJson], { type: 'application/json' });
            const dlUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = dlUrl;
            a.download = backupName;
            a.click();
            setTimeout(() => { try { URL.revokeObjectURL(dlUrl); } catch {} }, 10000);
            showToast(encrypted ? '已请求下载加密备份，请确认文件已保存' : '已请求下载备份，请确认文件已保存');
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
          for (const id of ['wd-url', 'wd-user', 'wd-pass', 'wd-filename']) {
            $(id)?.addEventListener('input', () => {
              if ((id === 'wd-url' || id === 'wd-user') && $('wd-pass')) $('wd-pass').value = '';
              editDavTarget();
            });
          }
          on('btn-wd-test', () => testWebDavConnection());
          on('btn-wd-upload', () => uploadToWebDav(false));
          on('btn-wd-upload-dated', () => uploadToWebDav(true));
          on('btn-wd-restore', async () => {
            if (!(await ensureWebDavReady())) return;
            const revision = wdRevision;
            const latest = await resolveLatestWebDavFilename();
            await restoreFromWebDavFile(latest, revision);
          });
          on('btn-wd-list', () => refreshRemoteList());
        }

        return {
          init,
          open,
          refreshStatsUI,
          getConfig: () => wdCfg,
          setConfig: (patch) => Object.assign(wdCfg, patch || {}),
          getSessionPassword: () => sessionWdPass,
          setSessionPassword: (val) => { sessionWdPass = String(val || ''); },
          normalizeDirUrl,
          getEffectiveWdPass,
          isPrivateLanHost,
          assertWebDavTransportSafe,
          sanitizeFilename,
          isFengBackupFilename,
          buildBackupPayload,
          validateBackupPayloadEnvelope,
          applyBackupPayload,
          loadWebDavConfig,
          persistWebDavConfig,
          saveWebDavConfigFromInputs,
          editDavTarget,
          parsePropfindJsonFiles,
          refreshRemoteList,
          uploadToWebDav,
          maybeRunAutoBackup,
          deleteWebDavFile,
          pruneOldAutoBackups
        };
      })();

