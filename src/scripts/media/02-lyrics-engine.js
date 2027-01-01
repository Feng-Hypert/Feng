      // =========================================================================
      // ACOUSTIC SPEC BADGE & LRC SYNCED LYRICS PARSER (BILINGUAL + ZERO-REFLOW)
      // =========================================================================
      function safeJsonParse(raw, fallback = null) {
        if (raw == null) return fallback;
        if (typeof raw !== 'string') return raw;
        try { return JSON.parse(raw); } catch { return fallback; }
      }

      function getTrackQualityBadge(track) {
        if (!track) return 'AUDIO';
        const spec = state.trackSpecs[track.id] || track.audioSpec || null;
        if (spec) {
          const sr = Number(spec.sampleRate || 0);
          const bd = Number(spec.bitDepth || 0);
          const codec = String(spec.codec || '').toUpperCase();
          if ((codec === 'FLAC' || codec === 'WAV' || codec === 'ALAC') && (bd >= 24 || sr > 48000)) return 'HI-RES';
          if (codec === 'FLAC' || codec === 'WAV' || codec === 'ALAC') return 'LOSSLESS';
          if (Number(spec.bitrate || 0) >= 280000) return 'HQ 320K';
          if (codec) return codec;
        }
        const resolvedBr = Number(track._resolvedBr || 0);
        if (resolvedBr > 0) {
          if (resolvedBr >= 1000) return 'HI-RES';
          if (resolvedBr >= 700) return 'LOSSLESS';
          if (resolvedBr >= 280) return 'HQ';
          return 'STD';
        }
        const q = String(track._resolvedQuality || '').toLowerCase();
        if (q === 'hires' || q === 'jymaster' || q === 'sky') return 'HI-RES';
        if (q === 'flac' || q === 'lossless' || q === 'sq') return 'LOSSLESS';
        if (q === '320' || q === 'exhigh' || q === 'hq') return 'HQ 320K';
        const fn = String(track.fileName || track.nativePath || track.src || '').toLowerCase();
        if (fn.endsWith('.flac') || fn.endsWith('.wav')) return 'LOSSLESS';
        if (fn.endsWith('.m4a') || fn.endsWith('.aac')) return 'AAC';
        if (fn.endsWith('.mp3')) return 'MP3';
        return 'AUDIO';
      }

      // Unified word-level lyric parser: NetEase YRC / KuGou KRC / QQ QRC (decrypted) / Enhanced LRC (<mm:ss.xx>)
      function parseWordLyrics(rawStr) {
        if (!rawStr || typeof rawStr !== 'string') return [];
        let src = rawStr;
        // Unwrap optional QQ QRC XML container (<Lyric_1 LyricContent="...">)
        const xmlMatch = src.match(/LyricContent\s*=\s*"([^"]+)"/i);
        if (xmlMatch && xmlMatch[1]) {
          src = xmlMatch[1]
            .replace(/&apos;/gi, "'")
            .replace(/&quot;/gi, '"')
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&amp;/gi, '&')
            .replace(/&#10;/g, '\n')
            .replace(/&#13;/g, '');
        }
        const lines = src.split(/\r?\n/);
        const out = [];

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || line.startsWith('{')) continue;

          // Format 1/2/3: [lineStartMs,lineDurMs]body
          const headerM = line.match(/^\[(\d+),(\d+)\](.*)$/);
          if (headerM) {
            const lineStartMs = parseInt(headerM[1], 10);
            const lineDurMs = parseInt(headerM[2], 10);
            const body = headerM[3] || '';
            if (!body.trim()) continue;
            const words = [];

            // 1a. KuGou KRC: <offsetMs,durMs,0>word
            if (/<\d+,\d+,\d+>/.test(body)) {
              const reKrc = /<(\d+),(\d+),\d+>([^<]*)/g;
              let wm;
              while ((wm = reKrc.exec(body)) !== null) {
                const seg = wm[3];
                if (!seg) continue;
                const ws = (lineStartMs + parseInt(wm[1], 10)) / 1000;
                const wd = Math.max(0.03, parseInt(wm[2], 10) / 1000);
                words.push({ text: seg, start: ws, end: ws + wd });
              }
            }
            // 1b. NetEase YRC: (absStartMs,durMs,0)word
            else if (/^\(\d+,\d+,\d+\)/.test(body.trim()) || /\(\d+,\d+,\d+\)[^(]+/.test(body)) {
              const reYrc = /\((\d+),(\d+),\d+\)([^(]*)/g;
              let wm;
              while ((wm = reYrc.exec(body)) !== null) {
                const seg = wm[3];
                if (!seg) continue;
                const ws = parseInt(wm[1], 10) / 1000;
                const wd = Math.max(0.03, parseInt(wm[2], 10) / 1000);
                words.push({ text: seg, start: ws, end: ws + wd });
              }
            }
            // 1c. QQ QRC: word(absStartMs,durMs)
            else if (/\(\d+,\d+\)/.test(body)) {
              const reQrc = /([^(]*?)\((\d+),(\d+)\)/g;
              let wm;
              while ((wm = reQrc.exec(body)) !== null) {
                const seg = wm[1];
                if (!seg) continue;
                const ws = parseInt(wm[2], 10) / 1000;
                const wd = Math.max(0.03, parseInt(wm[3], 10) / 1000);
                words.push({ text: seg, start: ws, end: ws + wd });
              }
            }

            if (words.length) {
              const fullText = words.map((w) => w.text).join('').trim();
              if (fullText && !/^\/+$/.test(fullText)) {
                out.push({
                  time: lineStartMs / 1000,
                  end: (lineStartMs + Math.max(200, lineDurMs)) / 1000,
                  text: fullText,
                  words
                });
              }
            }
            continue;
          }

          // Format 4: Enhanced LRC [mm:ss.xx]<mm:ss.xx>word<mm:ss.xx>word
          const elrcHead = line.match(/^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\](.*)$/);
          if (elrcHead && /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(elrcHead[4])) {
            const lineStart = parseInt(elrcHead[1], 10) * 60 + parseInt(elrcHead[2], 10) + parseInt((elrcHead[3] || '0').padEnd(3, '0').slice(0, 3), 10) / 1000;
            const body = elrcHead[4];
            const tagRe = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)/g;
            const rawTokens = [];
            const firstTagIdx = body.search(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/);
            if (firstTagIdx > 0) {
              const leadingText = body.slice(0, firstTagIdx).replace(/^\s+/, '');
              if (leadingText) rawTokens.push({ start: lineStart, text: leadingText });
            }
            let tm;
            while ((tm = tagRe.exec(body)) !== null) {
              const ts = parseInt(tm[1], 10) * 60 + parseInt(tm[2], 10) + parseInt((tm[3] || '0').padEnd(3, '0').slice(0, 3), 10) / 1000;
              rawTokens.push({ start: ts, text: tm[4] || '' });
            }
            const words = [];
            for (let i = 0; i < rawTokens.length; i++) {
              const cur = rawTokens[i];
              if (!cur.text) continue;
              const nextStart = i + 1 < rawTokens.length ? rawTokens[i + 1].start : (cur.start + 0.35);
              words.push({ text: cur.text, start: cur.start, end: Math.max(cur.start + 0.04, nextStart) });
            }
            if (words.length) {
              const fullText = words.map((w) => w.text).join('').trim();
              if (fullText && !/^\/+$/.test(fullText)) {
                out.push({
                  time: lineStart,
                  end: words[words.length - 1].end,
                  text: fullText,
                  words
                });
              }
            }
          }
        }
        out.sort((a, b) => a.time - b.time);
        return out;
      }

      function parseLrcSingle(lrcStr) {
        if (!lrcStr || typeof lrcStr !== 'string') return [];
        const lines = lrcStr.split(/\r?\n/);
        const entries = [];
        const timeRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
        const elrcInlineRe = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;

        for (const rawLine of lines) {
          const matches = [...rawLine.matchAll(timeRegex)];
          if (!matches.length) continue;
          const bodyAfterTags = rawLine.replace(timeRegex, '').trim();
          if (!bodyAfterTags) continue;
          const hasInlineElrc = elrcInlineRe.test(bodyAfterTags);
          elrcInlineRe.lastIndex = 0;
          const text = hasInlineElrc ? bodyAfterTags.replace(elrcInlineRe, '').trim() : bodyAfterTags;
          if (!text || /^\/+$/.test(text)) continue;

          let inlineWords = null;
          if (hasInlineElrc && matches.length === 1) {
            const parsedOne = parseWordLyrics(rawLine);
            if (parsedOne.length && parsedOne[0].words && parsedOne[0].words.length) {
              inlineWords = parsedOne[0].words;
            }
          }

          for (const m of matches) {
            const min = parseInt(m[1], 10);
            const sec = parseInt(m[2], 10);
            // Fix 1-digit fractional seconds ([01:12.5] -> 0.500s instead of 0.05s)
            const msRaw = (m[3] || '0').padEnd(3, '0').slice(0, 3);
            const frac = parseInt(msRaw, 10) / 1000;
            const entry = { time: min * 60 + sec + frac, text };
            if (inlineWords) {
              entry.words = inlineWords;
              entry.end = inlineWords[inlineWords.length - 1].end;
            }
            entries.push(entry);
          }
        }
        entries.sort((a, b) => a.time - b.time);
        return entries;
      }

      const LRC_PARSE_CACHE_MAX = 32;
      const lrcParseCache = new Map();

      function parseLrcText(lrcStr, transLrcStr = '', romaLrcStr = '', yrcStr = '') {
        if (!lrcStr && !yrcStr) return [];
        const hasCache = typeof lrcParseCache !== 'undefined' && lrcParseCache instanceof Map;
        let cacheKey = '';
        if (hasCache) {
          const sig = (s) => (!s || typeof s !== 'string') ? '0' : `${s.length}:${s.slice(0, 32)}:${s.slice(-24)}`;
          cacheKey = `${sig(lrcStr)}|${sig(transLrcStr)}|${sig(romaLrcStr)}|${sig(yrcStr)}`;
          if (lrcParseCache.has(cacheKey)) {
            const hit = lrcParseCache.get(cacheKey);
            lrcParseCache.delete(cacheKey);
            lrcParseCache.set(cacheKey, hit);
            return hit;
          }
        }
        let primary = parseLrcSingle(lrcStr);
        const wordLines = yrcStr ? parseWordLyrics(yrcStr) : [];
        if (!primary.length && wordLines.length) {
          primary = wordLines.map((w) => ({ time: w.time, end: w.end, text: w.text, words: w.words }));
        } else if (!primary.length && lrcStr && /^\[\d+,\d+\]/m.test(lrcStr)) {
          // Support direct KRC/YRC/QRC pasted or imported as .lrc
          const directWords = parseWordLyrics(lrcStr);
          if (directWords.length) primary = directWords;
        } else if (primary.length && wordLines.length) {
          // Linear two-pointer windowed matching of word-level timings onto time-ordered primary lines
          const normKey = (s) => String(s || '').toLowerCase().replace(/[\s.,!?;:'"()（）【】—\-~…、。！？]+/g, '');
          const wordNorms = wordLines.map((wl) => normKey(wl.text));
          const usedWordIdx = new Set();
          let wStart = 0;
          for (const item of primary) {
            if (item.words && item.words.length) continue;
            const itemNorm = normKey(item.text);
            if (!itemNorm) continue;
            while (wStart < wordLines.length && wordLines[wStart].time < item.time - 0.65) wStart++;
            let bestIdx = -1;
            let bestScore = Infinity;
            for (let wi = wStart; wi < wordLines.length; wi++) {
              const wl = wordLines[wi];
              if (wl.time > item.time + 0.65) break;
              if (usedWordIdx.has(wi)) continue;
              if (itemNorm !== wordNorms[wi]) continue;
              const diff = Math.abs(wl.time - item.time);
              if (diff < bestScore) {
                bestScore = diff;
                bestIdx = wi;
              }
            }
            if (bestIdx >= 0) {
              usedWordIdx.add(bestIdx);
              const wl = wordLines[bestIdx];
              item.words = wl.words;
              item.end = wl.end;
            }
          }
        }
        if (!primary.length) return [];
        const transList = transLrcStr ? parseLrcSingle(transLrcStr) : [];
        const romaList = romaLrcStr ? parseLrcSingle(romaLrcStr) : [];
        // O(N + M) two-pointer merge for time-sorted sub-lyric tracks (A-2.15)
        const attachSub = (targetList, field) => {
          if (!targetList.length) return;
          let cursor = 0;
          const nTarget = targetList.length;
          for (const item of primary) {
            const t = item.time;
            while (cursor < nTarget && targetList[cursor].time < t - 0.45) cursor++;
            let best = null;
            let bestDiff = 0.45;
            for (let j = cursor; j < nTarget; j++) {
              const cand = targetList[j];
              if (cand.time > t + 0.45) break;
              const diff = Math.abs(cand.time - t);
              if (diff <= bestDiff) {
                bestDiff = diff;
                best = cand.text;
              }
            }
            if (best && best !== item.text) item[field] = best;
          }
        };
        attachSub(transList, 'trans');
        attachSub(romaList, 'roma');
        if (hasCache) {
          const maxCap = (typeof LRC_PARSE_CACHE_MAX === 'number' && LRC_PARSE_CACHE_MAX > 0) ? LRC_PARSE_CACHE_MAX : 32;
          lrcParseCache.set(cacheKey, primary);
          while (lrcParseCache.size > maxCap) {
            const oldest = lrcParseCache.keys().next().value;
            lrcParseCache.delete(oldest);
          }
        }
        return primary;
      }

      function getTrackDisplay(rawTrack) {
        if (!rawTrack) return null;
        const cm = state.customMeta[rawTrack.id] || {};
        const customLrc = state.customLyrics[rawTrack.id];
        return {
          ...rawTrack,
          title: cm.title || rawTrack.title || '未知曲目',
          artist: cm.artist || rawTrack.artist || '未知歌手',
          album: cm.album || rawTrack.album || '未知专辑',
          cover: cm.cover || rawTrack._coverDataUrl || rawTrack.cover || DEFAULT_APP_COVER,
          lrc: customLrc !== undefined ? customLrc : rawTrack.lrc || '',
          tlyric: customLrc !== undefined ? '' : (rawTrack.tlyric || ''),
          romalrc: customLrc !== undefined ? '' : (rawTrack.romalrc || ''),
          ylrc: customLrc !== undefined ? '' : (rawTrack.ylrc || '')
        };
      }

      function buildBounceCharsHtml(text) {
        const chars = Array.from(String(text || ''));
        return chars
          .map((ch, idx) => {
            const delay = Math.min(idx * 34, 950);
            const displayChar = ch === ' ' ? '&nbsp;' : escapeHtml(ch);
            return `<span class="lyric-char" style="--char-delay:${delay}ms;">${displayChar}</span>`;
          })
          .join('');
      }

      function applyLyricStyleUI() {
        let style = state.diy.lyricStyle || 'focus';
        if (!['focus', 'karaoke', 'neon', 'bounce'].includes(style)) style = 'focus';
        const labels = {
          focus: '✨ 景深聚焦',
          karaoke: '🌈 流光渐变',
          neon: '💫 霓虹脉冲',
          bounce: '⌨️ 逐字弹跳'
        };
        const shortNames = {
          focus: '景深聚焦',
          karaoke: '流光渐变',
          neon: '霓虹脉冲',
          bounce: '逐字弹跳'
        };
        const styleStatusEl = $('np-lyric-style-status');
        if (styleStatusEl) styleStatusEl.textContent = shortNames[style] || '景深聚焦';

        const staggerOn = Boolean(state.diy.lyricStagger);
        const spatial3dOn = Boolean(state.diy.lyric3d);
        const container = $('lyrics-scroll-container');
        if (container) {
          container.classList.remove('lyrics-style-focus', 'lyrics-style-karaoke', 'lyrics-style-neon', 'lyrics-style-bounce');
          container.classList.add(`lyrics-style-${style}`);
          container.classList.toggle('lyrics-opt-stagger', staggerOn);
          container.classList.toggle('lyrics-opt-3d', spatial3dOn);
        }

        const staggerBtn = $('btn-np-lyric-stagger');
        if (staggerBtn) {
          staggerBtn.classList.toggle('bg-sky-500', staggerOn);
          staggerBtn.classList.toggle('justify-end', staggerOn);
          staggerBtn.classList.toggle('bg-white/15', !staggerOn);
          staggerBtn.classList.toggle('justify-start', !staggerOn);
        }
        const l3dBtn = $('btn-np-lyric-3d');
        if (l3dBtn) {
          l3dBtn.classList.toggle('bg-sky-500', spatial3dOn);
          l3dBtn.classList.toggle('justify-end', spatial3dOn);
          l3dBtn.classList.toggle('bg-white/15', !spatial3dOn);
          l3dBtn.classList.toggle('justify-start', !spatial3dOn);
        }
        state.diy.islandLyrics = true;
        const pipRow = $('row-np-pip-lyrics');
        if (pipRow) {
          pipRow.classList.toggle('hidden', !hasIosAudioBridge());
        }
        const pipBtn = $('btn-np-pip-lyrics');
        if (pipBtn) {
          const onPip = Boolean(state.diy.pipLyrics);
          pipBtn.classList.toggle('bg-sky-500', onPip);
          pipBtn.classList.toggle('justify-end', onPip);
          pipBtn.classList.toggle('bg-white/15', !onPip);
          pipBtn.classList.toggle('justify-start', !onPip);
        }
        const andOvRow = $('row-np-android-overlay-lyrics');
        if (andOvRow) {
          andOvRow.classList.toggle('hidden', !hasAndroidAudioBridge());
        }
        const andOvBtn = $('btn-np-android-overlay-lyrics');
        if (andOvBtn) {
          const onAndOv = Boolean(state.diy.androidOverlayLyrics);
          andOvBtn.classList.toggle('bg-sky-500', onAndOv);
          andOvBtn.classList.toggle('justify-end', onAndOv);
          andOvBtn.classList.toggle('bg-white/15', !onAndOv);
          andOvBtn.classList.toggle('justify-start', !onAndOv);
        }
        const lyricsSummaryEl = $('diy-lyrics-summary');
        if (lyricsSummaryEl) {
          const parts = [`${state.diy.lyricFontSize || 21}px`];
          if (state.diy.landscapeStageLyrics !== false) parts.push('巨幕');
          if ((hasIosAudioBridge() && state.diy.pipLyrics) || (hasAndroidAudioBridge() && state.diy.androidOverlayLyrics)) parts.push('悬浮');
          lyricsSummaryEl.textContent = parts.join(' · ');
        }

        document.querySelectorAll('.lyric-style-opt-btn').forEach((btn) => {
          const active = btn.dataset.lyricStyle === style;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/[0.08]', !active);
          btn.classList.toggle('text-white/75', !active);
        });
      }

      function getLyricSubText(item) {
        if (!item) return '';
        const mode = state.diy.lyricTransMode || 'trans';
        if (mode === 'off') return '';
        if (mode === 'roma') return item.roma || item.trans || '';
        return item.trans || item.roma || '';
      }

      function syncLyricTransToggleUI() {
        const btn = $('btn-lyric-trans-toggle');
        if (!btn) return;
        const hasTrans = state.parsedLyrics.some((x) => Boolean(x.trans));
        const hasRoma = state.parsedLyrics.some((x) => Boolean(x.roma));
        btn.classList.remove('hidden');
        if (!hasTrans && !hasRoma) {
          btn.textContent = '译';
          btn.classList.add('is-disabled', 'is-trans-off');
          btn.classList.remove('is-trans-active');
          return;
        }
        btn.classList.remove('is-disabled');
        const mode = state.diy.lyricTransMode || 'trans';
        if (mode === 'off') {
          btn.textContent = '译';
          btn.classList.remove('is-trans-active');
          btn.classList.add('is-trans-off');
        } else if (mode === 'roma' && hasRoma) {
          btn.textContent = '音';
          btn.classList.add('is-trans-active');
          btn.classList.remove('is-trans-off');
        } else {
          btn.textContent = hasTrans ? '译' : '音';
          btn.classList.add('is-trans-active');
          btn.classList.remove('is-trans-off');
        }
      }

      function buildWordSyncHtml(words) {
        return words.map((w) => {
          const safe = escapeHtml(w.text).replace(/ {2,}/g, (m) => '&nbsp;'.repeat(m.length));
          return `<span class="lyric-w" data-ws="${w.start.toFixed(3)}" data-we="${w.end.toFixed(3)}" style="--wp:0;">${safe}</span>`;
        }).join('');
      }

      function buildLyricInnerHtml(item) {
        const main = '<span class="lyric-main">' + escapeHtml(item.text) + '</span>';
        const sub = getLyricSubText(item);
        return sub ? main + '<span class="lyric-sub-line">' + escapeHtml(sub) + '</span>' : main;
      }

      let _npWordSweepRaf = 0;
      let _npWordSweepEls = [];
      let _npWordSweepLineIdx = -1;

      let _npWordSweepLastAt = 0;
      function paintActiveLyricWordSweep(effectiveTime) {
        if (!_npWordSweepEls.length) return;
        const curStyle = state.diy.lyricStyle || 'focus';
        const writeWpVar = curStyle === 'focus';
        for (let i = 0; i < _npWordSweepEls.length; i++) {
          const el = _npWordSweepEls[i];
          const ws = el._ws;
          const we = el._we;
          const rawP = effectiveTime <= ws ? 0 : effectiveTime >= we ? 1 : (effectiveTime - ws) / Math.max(0.025, we - ws);
          const p = writeWpVar ? Math.round(rawP * 50) / 50 : (rawP >= 0.99 ? 1 : rawP > 0.08 ? 0.5 : 0);
          if (el._lastProgress === p) continue;
          el._lastProgress = p;
          if (writeWpVar) el.style.setProperty('--wp', p.toFixed(2));
          el.classList.toggle('is-lit', p > 0.08 && p < 0.99);
          el.classList.toggle('is-done', p >= 0.99);
        }
      }

      function lyricStyleUsesWordSync(style = state.diy.lyricStyle || 'focus') {
        return style === 'focus' || style === 'neon';
      }

      function syncActiveLyricWordSweepLoop() {
        const isNpOpen = Boolean(nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
        const curItem = state.activeLyricIdx >= 0 ? state.parsedLyrics[state.activeLyricIdx] : null;
        const hasWords = Boolean(curItem && Array.isArray(curItem.words) && curItem.words.length && lyricStyleUsesWordSync());
        const listVisible = !document.hidden && isNpOpen && currentNpTabName === 'lyrics' &&
          !document.documentElement.classList.contains('np-stage-active');
        $('lyrics-scroll-container')?.classList.toggle('lyrics-motion-paused', !listVisible || !state.isPlaying);
        const shouldRun = listVisible && state.isPlaying && hasWords && _npWordSweepEls.length;
        if (!shouldRun) {
          if (_npWordSweepRaf) {
            cancelAnimationFrame(_npWordSweepRaf);
            _npWordSweepRaf = 0;
          }
          if (listVisible && hasWords && _npWordSweepEls.length) {
            const offset = state.lyricOffsets[state.currentTrackId] || 0;
            paintActiveLyricWordSweep(getPrecisePlaybackTime() + offset);
          }
          return;
        }
        if (_npWordSweepRaf) return;
        const tick = (ts) => {
          const openNow = Boolean(nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
          if (document.hidden || document.documentElement.classList.contains('np-stage-active') || !openNow || currentNpTabName !== 'lyrics' || !state.isPlaying || !_npWordSweepEls.length) {
            _npWordSweepRaf = 0;
            return;
          }
          if (!ts || ts - _npWordSweepLastAt >= 24) {
            _npWordSweepLastAt = ts || performance.now();
            const offset = state.lyricOffsets[state.currentTrackId] || 0;
            paintActiveLyricWordSweep(getPrecisePlaybackTime() + offset);
          }
          _npWordSweepRaf = requestAnimationFrame(tick);
        };
        _npWordSweepRaf = requestAnimationFrame(tick);
      }

      let cachedLyricLineEls = [];
      let lastLyricPaintedRange = { min: 0, max: -1 };

      function renderLyricsList(skipNativePush = false) {
        const container = $('lyrics-scroll-container');
        // The old nodes and their animation frames belong to the previous rendering.
        if (lyricScrollAnimRaf) cancelAnimationFrame(lyricScrollAnimRaf);
        lyricScrollAnimRaf = 0;
        if (_npWordSweepRaf) cancelAnimationFrame(_npWordSweepRaf);
        _npWordSweepRaf = 0;
        _npWordSweepEls = [];
        _npWordSweepLineIdx = -1;
        applyLyricStyleUI();
        syncLyricTransToggleUI();
        const rawTrack = state.tracks.find((t) => t.id === state.currentTrackId);
        const displayTrack = rawTrack ? getTrackDisplay(rawTrack) : null;

        if (!state.parsedLyrics.length) {
          cachedLyricLineEls = [];
          lastLyricPaintedRange = { min: 0, max: -1 };
          const rawPlain = (displayTrack?.lrc || '').trim();
          if (rawPlain) {
            const plainLines = rawPlain
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean);
            container.innerHTML = `
              <div class="space-y-4 py-6">
                <div class="inline-block px-3 py-1 rounded-full bg-white/10 text-[11px] text-white/60">纯文本歌词（无时间轴）</div>
                ${plainLines.map((line) => `<p class="text-base sm:text-lg font-semibold text-white/85 leading-relaxed">${escapeHtml(line)}</p>`).join('')}
              </div>`;
            $('np-mini-lyric-1').textContent = plainLines[0] || '纯文本歌词';
            $('np-mini-lyric-2').textContent = plainLines[1] || '轻触查看完整歌词';
            state.activeLyricIdx = -1;
            if (!skipNativePush) pushNativeLyricsToBridge();
            if (typeof updateCoverFlowLiveLyric === 'function') updateCoverFlowLiveLyric(true);
            return;
          }

          container.innerHTML = `
            <div class="text-center py-12 space-y-3">
              <p class="text-base font-medium text-white/60">暂无同步歌词</p>
              <p class="text-xs text-white/40">可导入同名 .lrc 文件，或点击右上角设置中的「编辑 LRC 歌词」添加</p>
            </div>`;
          $('np-mini-lyric-1').textContent = '暂无同步歌词';
          $('np-mini-lyric-2').textContent = '左滑或轻触查看滚动歌词';
          state.activeLyricIdx = -1;
          if (!skipNativePush) pushNativeLyricsToBridge();
          if (typeof updateCoverFlowLiveLyric === 'function') updateCoverFlowLiveLyric(true);
          return;
        }

        container.innerHTML = state.parsedLyrics
          .map((item, idx) => {
            const note = typeof getTrackLyricNote === 'function' ? getTrackLyricNote(state.currentTrackId, item) : null;
            const noteTag = note ? `<span class="lyric-note-pill-tag">✎${note.mood ? ' ' + escapeHtml(note.mood) : ''}</span>` : '';
            return `<div data-lyric-idx="${idx}" data-lyric-time="${item.time}" class="lyric-line lyric-far font-bold leading-snug cursor-pointer py-1${note ? ' has-lyric-note' : ''}">${buildLyricInnerHtml(item)}${noteTag}</div>`;
          })
          .join('');

        cachedLyricLineEls = Array.from(container.querySelectorAll('.lyric-line'));
        lastLyricPaintedRange = { min: 0, max: -1 };

        // Event delegation on container (tap to seek, 500ms long-press to open #11 Lyric Note diary)
        if (!container.__fengDelegatedClick) {
          container.__fengDelegatedClick = true;
          let lpTimer = 0;
          let lpFired = false;
          let lpStartX = 0;
          let lpStartY = 0;
          container.addEventListener('pointerdown', (e) => {
            const lineEl = e.target.closest('.lyric-line');
            if (!lineEl) return;
            lpFired = false;
            lpStartX = e.clientX;
            lpStartY = e.clientY;
            const idx = parseInt(lineEl.dataset.lyricIdx, 10);
            if (lpTimer) clearTimeout(lpTimer);
            lpTimer = window.setTimeout(() => {
              lpTimer = 0;
              lpFired = true;
              if (Number.isFinite(idx) && typeof openLyricNoteSheet === 'function') {
                openLyricNoteSheet(idx);
              }
            }, 500);
          });
          container.addEventListener('pointermove', (e) => {
            if (!lpTimer) return;
            if (Math.hypot(e.clientX - lpStartX, e.clientY - lpStartY) > 10) {
              clearTimeout(lpTimer);
              lpTimer = 0;
            }
          });
          const cancelLp = () => {
            if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
          };
          container.addEventListener('pointerup', cancelLp);
          container.addEventListener('pointercancel', cancelLp);
          container.addEventListener('click', (e) => {
            if (lpFired) {
              lpFired = false;
              return;
            }
            const lineEl = e.target.closest('.lyric-line');
            if (!lineEl) return;
            const targetTime = parseFloat(lineEl.dataset.lyricTime);
            const offset = state.lyricOffsets[state.currentTrackId] || 0;
            if (Number.isFinite(targetTime)) {
              audio.currentTime = Math.max(0, targetTime - offset);
              state.lyricsUserScrolling = false;
              container.classList.remove('lyrics-unblurred');
              syncActiveLyric(true);
            }
          });
        }

        state.activeLyricIdx = -1;
        if (!skipNativePush) pushNativeLyricsToBridge();
        syncActiveLyric(true);
      }

      function pushNativeLyricsToBridge() {
        if (!hasNativeAudioBridge() || androidPlaybackInitializing || isUnlistedAndroidSession()) return;
        postNativeAudioMessage({
          action: 'setLyrics',
          forTrackId: state.currentTrackId || '',
          lyrics: (state.parsedLyrics || []).map((item) => ({ t: Number(item.time) || 0, text: String(item.text || '') })),
          offset: Number(state.lyricOffsets[state.currentTrackId] || 0)
        });
      }

      let lyricScrollAnimRaf = 0;

      // Deterministic offsetTop-based smooth lyric scroll (100% immune to CSS transform feedback loops!)
      function smoothScrollLyricsToLine(container, lineEl, immediate = false) {
        if (!container || !lineEl) return;
        if (lyricScrollAnimRaf) {
          cancelAnimationFrame(lyricScrollAnimRaf);
          lyricScrollAnimRaf = 0;
        }
        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
        const targetTop = Math.max(0, Math.min(maxTop, lineEl.offsetTop - container.clientHeight * 0.5 + lineEl.offsetHeight * 0.5));
        if (immediate || Math.abs(container.scrollTop - targetTop) < 1.5) {
          container.scrollTop = targetTop;
          return;
        }
        const startTop = container.scrollTop;
        const delta = targetTop - startTop;
        const duration = Math.max(300, Math.min(540, 320 + Math.abs(delta) * 0.35));
        const t0 = performance.now();
        const step = (ts) => {
          if (state.lyricsUserScrolling) {
            lyricScrollAnimRaf = 0;
            return;
          }
          const p = Math.min(1, (ts - t0) / duration);
          // Quintic ease-out: silky glide with zero overshoot or jitter
          const ease = 1 - Math.pow(1 - p, 4);
          container.scrollTop = startTop + delta * ease;
          if (p < 1) {
            lyricScrollAnimRaf = requestAnimationFrame(step);
          } else {
            lyricScrollAnimRaf = 0;
          }
        };
        lyricScrollAnimRaf = requestAnimationFrame(step);
      }

      function syncActiveLyric(forceScroll = false) {
        if (!state.parsedLyrics.length) return;
        const offset = state.lyricOffsets[state.currentTrackId] || 0;
        const effectiveTime = (audio.currentTime || 0) + offset;

        // Parsed lines are time-ordered. For equal timestamps use the last matching line.
        let lo = 0, hi = state.parsedLyrics.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (state.parsedLyrics[mid].time <= effectiveTime) lo = mid + 1;
          else hi = mid;
        }
        const activeIdx = lo - 1;
        const showLines = currentNpTabName === 'lyrics' && isNowPlayingOpen() && !document.documentElement.classList.contains('np-stage-active');

        if (typeof syncCoverFlowWordExitFx === 'function') syncCoverFlowWordExitFx(effectiveTime, Boolean(forceScroll));
        if (activeIdx === state.activeLyricIdx && !forceScroll) {
          if (showLines && _npWordSweepEls.length && !_npWordSweepRaf) paintActiveLyricWordSweep(effectiveTime);
          return;
        }
        const prevIdx = state.activeLyricIdx;
        state.activeLyricIdx = activeIdx;
        if (typeof updateLandscapeStageLyric === 'function') updateLandscapeStageLyric();
        if (typeof updateCoverFlowLiveLyric === 'function') updateCoverFlowLiveLyric();

        const curItem = activeIdx >= 0 ? state.parsedLyrics[activeIdx] : state.parsedLyrics[0];
        const nextItem = activeIdx >= 0 ? state.parsedLyrics[activeIdx + 1] : state.parsedLyrics[1];
        if (typeof syncFloatingLyricNoteBubble === 'function') syncFloatingLyricNoteBubble(activeIdx >= 0 ? curItem : null, activeIdx);
        const curLine = curItem?.text || '';
        const curSub = getLyricSubText(curItem);
        const nextLine = curSub || nextItem?.text || (activeIdx >= 0 ? '— ♪ —' : '左滑或轻触查看滚动歌词');
        $('np-mini-lyric-1').textContent = curLine;
        $('np-mini-lyric-2').textContent = nextLine;
        if (hasNativeAudioBridge() && curLine) {
          postNativeAudioMessage({
            action: 'updateLyric',
            forTrackId: state.currentTrackId || '',
            lyricLine: curLine,
            nextLyricLine: nextLine || ''
          });
        }

        // Keep the mini card, native lyrics and notes current, but paint the list only on its tab.
        if (!showLines) return;
        const curStyle = state.diy.lyricStyle || 'focus';
        const isBounceMode = curStyle === 'bounce';
        const useWordSyncForStyle = lyricStyleUsesWordSync(curStyle);
        const container = $('lyrics-scroll-container');
        const lineEls = cachedLyricLineEls.length ? cachedLyricLineEls : Array.from(container.querySelectorAll('.lyric-line'));
        if (!lineEls.length) return;
        const staggerOn = Boolean(state.diy.lyricStagger);
        const moveDir = activeIdx >= prevIdx ? 1 : -1;

        // Windowed update: only touch lines within active/prev visibility radius (eliminates O(N) style thrash)
        const baseCenter = activeIdx >= 0 ? activeIdx : 0;
        const newMin = Math.max(0, baseCenter - 7);
        const newMax = Math.min(lineEls.length - 1, baseCenter + 7);
        // A seek can jump thousands of lines. Visit the old and new neighborhoods only.
        const previous = lastLyricPaintedRange;
        lastLyricPaintedRange = { min: newMin, max: newMax };
        const first = previous.max < 0 ? newMin : Math.min(newMin, previous.min);
        const last = Math.max(previous.max, newMax);
        for (let idx = first; idx <= last; idx++) {
          if (idx > previous.max && idx < newMin) idx = newMin;
          else if (idx > newMax && idx < previous.min) idx = previous.min;
          const el = lineEls[idx];
          if (!el) continue;
          const rel = activeIdx >= 0 ? idx - activeIdx : idx;
          const dist = Math.abs(rel);

          if (staggerOn) {
            // Active line arrives immediately (0ms); neighboring lines ripple monotonically (capped at 180ms so fast verses never lag or twitch)
            const waveStep = rel === 0 ? 0 : (moveDir >= 0 ? (rel > 0 ? rel : Math.min(2, dist)) : (rel < 0 ? dist : Math.min(2, rel)));
            const delayMs = Math.min(180, waveStep * 36);
            const staggerY = rel < 0 ? Math.max(-7, rel * 2.5) : rel === 0 ? 0 : Math.min(14, rel * 3.5);
            el.style.setProperty('--lyric-stagger-delay', `${delayMs}ms`);
            el.style.setProperty('--lyric-stagger-y', `${staggerY.toFixed(1)}px`);
          } else {
            el.style.setProperty('--lyric-stagger-delay', '0ms');
            el.style.setProperty('--lyric-stagger-y', '0px');
          }

          if (state.diy.lyric3d) {
            const rx = Math.max(-34, Math.min(34, -rel * 11.5));
            const tz = dist === 0 ? 46 : dist === 1 ? -18 : dist === 2 ? -50 : -Math.min(96, 54 + (dist - 2) * 18);
            const sc = dist === 0 ? 1.06 : dist === 1 ? 0.965 : dist === 2 ? 0.915 : 0.86;
            const op = dist === 0 ? 1 : dist === 1 ? 0.58 : dist === 2 ? 0.34 : 0.16;
            const bl = dist === 0 ? 0 : dist === 1 ? 0.35 : dist === 2 ? 0.95 : 1.65;
            el.style.setProperty('--lyric-3d-rx', `${rx}deg`);
            el.style.setProperty('--lyric-3d-tz', `${tz}px`);
            el.style.setProperty('--lyric-3d-sc', String(sc));
            el.style.setProperty('--lyric-3d-op', String(op));
            el.style.setProperty('--lyric-3d-blur', `${bl}px`);
          }

          el.classList.toggle('lyric-active', idx === activeIdx);
          el.classList.toggle('lyric-near', idx !== activeIdx && dist <= 2);
          el.classList.toggle('lyric-far', dist > 2);
          const item = state.parsedLyrics[idx];
          const mainEl = el.querySelector('.lyric-main');
          if (idx === activeIdx) {
            const hasWordTimings = Boolean(useWordSyncForStyle && Array.isArray(item?.words) && item.words.length);
            el.classList.toggle('has-word-sync', hasWordTimings);
            if (isBounceMode && (prevIdx !== activeIdx || forceScroll || !el.querySelector('.lyric-char'))) {
              if (mainEl) mainEl.innerHTML = buildBounceCharsHtml(item.text);
              else el.innerHTML = buildLyricInnerHtml(item);
              _npWordSweepEls = [];
              _npWordSweepLineIdx = -1;
            } else if (hasWordTimings && (prevIdx !== activeIdx || forceScroll || _npWordSweepLineIdx !== activeIdx || !el.querySelector('.lyric-w'))) {
              if (mainEl) mainEl.innerHTML = buildWordSyncHtml(item.words);
              _npWordSweepLineIdx = activeIdx;
              _npWordSweepEls = Array.from(el.querySelectorAll('.lyric-w')).map((sp) => {
                sp._ws = parseFloat(sp.dataset.ws) || 0;
                sp._we = parseFloat(sp.dataset.we) || (sp._ws + 0.15);
                return sp;
              });
              paintActiveLyricWordSweep(effectiveTime);
            } else if (!isBounceMode && !hasWordTimings) {
              if (el.querySelector('.lyric-char') || el.querySelector('.lyric-w')) {
                if (mainEl) mainEl.textContent = item.text;
                else el.innerHTML = buildLyricInnerHtml(item);
              }
              _npWordSweepEls = [];
              _npWordSweepLineIdx = -1;
            }
          } else {
            el.classList.toggle('has-word-sync', false);
            if (el.querySelector('.lyric-char') || el.querySelector('.lyric-w')) {
              if (mainEl) mainEl.textContent = item.text;
              else el.innerHTML = buildLyricInnerHtml(item);
            }
          }
        }
        if (activeIdx < 0) {
          _npWordSweepEls = [];
          _npWordSweepLineIdx = -1;
        }
        syncActiveLyricWordSweepLoop();

        if (activeIdx >= 0 && lineEls[activeIdx] && (!state.lyricsUserScrolling || forceScroll)) {
          const targetLineEl = lineEls[activeIdx];
          const imm = Boolean(forceScroll);
          // Defer layout reads (scrollHeight / offsetTop) to rAF after style writes to prevent forced synchronous reflow (A-2.15)
          if (lyricScrollAnimRaf) cancelAnimationFrame(lyricScrollAnimRaf);
          lyricScrollAnimRaf = requestAnimationFrame(() => {
            lyricScrollAnimRaf = 0;
            if (!state.lyricsUserScrolling || imm) {
              smoothScrollLyricsToLine(container, targetLineEl, imm);
            }
          });
        }
      }

