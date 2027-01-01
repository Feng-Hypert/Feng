      // =========================================================================
      // INTERACTIVE RHYTHM WAVE VISUALIZER & WEB AUDIO AMBIENT MIXER
      // =========================================================================
      let audioCtx = null;
      let analyserNode = null;
      let analyserData = null;
      let timeDomainData = null;
      let eqNodes = [];
      let masterGainNode = null;
      let reverbNode = null;
      let reverbSourceNode = null;
      let reverbDryGain = null;
      let reverbWetGain = null;
      let reverbConnected = false;
      let currentWebReverbPreset = 'off';
      let audioCtxSuspendTimer = null;
      const REVERB_IR_CACHE_MAX = 4;
      const reverbIrCache = new Map();

      const REVERB_PRESETS = {
        off: { label: '关闭', wet: 0, dry: 1.0, sec: 0, decay: 1, lp: 18000 },
        hall: { label: '音乐大厅', wet: 0.34, dry: 0.88, sec: 2.3, decay: 2.7, lp: 6800 },
        livehouse: { label: 'Livehouse', wet: 0.28, dry: 0.92, sec: 1.35, decay: 2.4, lp: 5400 },
        vinyl_room: { label: '黑胶暖房', wet: 0.22, dry: 0.95, sec: 0.78, decay: 3.1, lp: 3400 },
        midnight: { label: '深夜小窝', wet: 0.40, dry: 0.84, sec: 3.0, decay: 2.2, lp: 4200 }
      };

      const EQ_BAND_CONFIG = [
        { type: 'lowshelf', freq: 60, q: 1 },
        { type: 'peaking', freq: 230, q: 1 },
        { type: 'peaking', freq: 910, q: 1 },
        { type: 'peaking', freq: 3600, q: 1 },
        { type: 'highshelf', freq: 14000, q: 1 }
      ];
      const EQ_PRESETS = {
        flat: [0, 0, 0, 0, 0],
        harman: [4.5, 1.0, -0.5, 2.5, 1.5],
        bass: [6, 4, 0, 0, 1],
        vocal: [-2, 1, 4, 3, 1],
        electronic: [5, 2, -1, 3, 5],
        jbl: [5.5, 2.0, -1.0, 2.0, 3.0],
        sennheiser: [1.5, 0.5, 1.5, 2.5, 2.0],
        bose: [4.0, 2.5, 0.5, 1.0, -1.0]
      };
      const EQ_PRESET_LABELS = {
        flat: '平坦参考',
        harman: '哈曼目标曲线',
        bass: '低音增强',
        vocal: '人声清透',
        electronic: '电子律动',
        jbl: 'JBL 风格',
        sennheiser: '森海塞尔风格',
        bose: 'Bose 风格',
        custom: '自定义'
      };

      const audioFxRuntime = {
        loudnessGain: 1,
        crossFadeFactor: 1,
        sleepFadeFactor: 1,
        eqHeadroomGain: 1,
        fadeOutTriggered: false,
        pendingManualFade: false,
        loudnessTrackId: null,
        loudnessSumSq: 0,
        loudnessSamples: 0
      };

      function sanitizeCustomEqPresets(rawList) {
        if (!Array.isArray(rawList)) return [];
        const out = [];
        const seenIds = new Set();
        for (let i = 0; i < rawList.length; i++) {
          const item = rawList[i];
          if (!item || typeof item !== 'object') continue;
          if (!Array.isArray(item.gains) || item.gains.length !== 5) continue;
          const gains = item.gains.map((v) => Number(v));
          if (!gains.every((v) => Number.isFinite(v) && v >= -12 && v <= 12)) continue;
          let id = String(item.id || `eq_${Date.now()}_${i}`).trim().slice(0, 64);
          if (!id || seenIds.has(id)) id = `${id || 'eq'}_${i}`;
          seenIds.add(id);
          const name = String(item.name || '自定义预设').trim().slice(0, 32) || '自定义预设';
          out.push({ id, name, gains });
        }
        return out;
      }

      function normalizeAudioFxState(incoming, fallback = state.audioFx, isMerge = false) {
        const base = fallback && typeof fallback === 'object' ? fallback : {};
        const inc = incoming && typeof incoming === 'object' ? incoming : {};
        const baseCustoms = sanitizeCustomEqPresets(base.customPresets);
        const incHasCustoms = Object.prototype.hasOwnProperty.call(inc, 'customPresets');
        const incCustoms = incHasCustoms ? sanitizeCustomEqPresets(inc.customPresets) : [];
        let mergedCustoms;
        let presetId = inc.eqPreset || base.eqPreset || 'flat';

        if (!incHasCustoms) {
          mergedCustoms = baseCustoms;
        } else if (!isMerge) {
          mergedCustoms = incCustoms;
        } else {
          mergedCustoms = [...baseCustoms];
          const byId = new Map(mergedCustoms.map((p) => [p.id, p]));
          const gainsSig = (arr) => arr.map((g) => Number(g).toFixed(2)).join(',');
          for (const cp of incCustoms) {
            const existing = byId.get(cp.id);
            if (!existing) {
              mergedCustoms.push(cp);
              byId.set(cp.id, cp);
            } else if (gainsSig(existing.gains) === gainsSig(cp.gains) && existing.name === cp.name) {
              continue;
            } else {
              let nextId = `${cp.id}_imp`;
              let idx = 2;
              while (byId.has(nextId)) nextId = `${cp.id}_imp${idx++}`;
              const renamed = { id: nextId, name: cp.name, gains: [...cp.gains] };
              mergedCustoms.push(renamed);
              byId.set(nextId, renamed);
              if (presetId === `user:${cp.id}`) presetId = `user:${nextId}`;
            }
          }
        }

        const eqGains = Array.isArray(inc.eqGains) && inc.eqGains.length === 5 && inc.eqGains.every((v) => Number.isFinite(Number(v)))
          ? inc.eqGains.map((v) => Math.max(-12, Math.min(12, Number(v))))
          : (Array.isArray(base.eqGains) && base.eqGains.length === 5 ? [...base.eqGains] : [0, 0, 0, 0, 0]);

        if (String(presetId || '').startsWith('user:')) {
          const cid = presetId.slice(5);
          if (!mergedCustoms.some((p) => p.id === cid)) {
            if (eqGains.some((g) => Math.abs(g) > 1e-4)) {
              const recId = cid || `recovered_${Date.now()}`;
              mergedCustoms = [...mergedCustoms, { id: recId, name: '由当前参数恢复', gains: [...eqGains] }];
              presetId = `user:${recId}`;
            } else {
              presetId = 'custom';
            }
          }
        }

        const nextFx = {
          ...base,
          fadeEnabled: Object.prototype.hasOwnProperty.call(inc, 'fadeEnabled') ? Boolean(inc.fadeEnabled) : Boolean(base.fadeEnabled),
          fadeSecs: Number(inc.fadeSecs) > 0 ? Math.min(8, Number(inc.fadeSecs)) : (Number(base.fadeSecs) > 0 ? Number(base.fadeSecs) : 2),
          eqEnabled: Object.prototype.hasOwnProperty.call(inc, 'eqEnabled') ? Boolean(inc.eqEnabled) : Boolean(base.eqEnabled),
          eqPreset: presetId,
          reverbPreset: REVERB_PRESETS[inc.reverbPreset] ? inc.reverbPreset : (REVERB_PRESETS[base.reverbPreset] ? base.reverbPreset : 'off'),
          loudnessEnabled: Object.prototype.hasOwnProperty.call(inc, 'loudnessEnabled') ? (inc.loudnessEnabled !== false) : (base.loudnessEnabled !== false),
          gaplessEnabled: Object.prototype.hasOwnProperty.call(inc, 'gaplessEnabled') ? (inc.gaplessEnabled !== false) : (base.gaplessEnabled !== false),
          eqGains,
          customPresets: mergedCustoms
        };
        if (typeof hasOnlineSources === 'function' && hasOnlineSources() && typeof OnlineBridge !== 'undefined' && typeof OnlineBridge.restoreAudioFxExtra === 'function') {
          OnlineBridge.restoreAudioFxExtra(nextFx, inc);
        }
        return nextFx;
      }

      // Compute exact cascaded RBJ 2nd-order biquad magnitude response peak across 20 Hz - 20 kHz
      function computeEqCascadePeakDb(gains, sampleRate = 48000) {
        const gArr = Array.isArray(gains) && gains.length === 5
          ? gains.map((v) => Math.max(-12, Math.min(12, Number(v) || 0)))
          : [0, 0, 0, 0, 0];
        if (gArr.every((g) => Math.abs(g) < 1e-4)) return { peakDb: 0, headroomDb: 0 };
        const fs = Math.max(22050, Number(sampleRate) || 48000);
        const sections = [];
        for (let i = 0; i < 5; i++) {
          const dB = gArr[i];
          if (Math.abs(dB) < 1e-4) continue;
          const cfg = EQ_BAND_CONFIG[i];
          const fc = Math.min(fs * 0.45, cfg.freq);
          const A = Math.pow(10, dB / 40);
          const w0 = (2 * Math.PI * fc) / fs;
          const cosW0 = Math.cos(w0);
          const sinW0 = Math.sin(w0);
          let b0, b1, b2, a0, a1, a2;
          if (cfg.type === 'lowshelf') {
            const alpha = (sinW0 / 2) * Math.sqrt(2);
            const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
            b0 = A * ((A + 1) - (A - 1) * cosW0 + twoSqrtAAlpha);
            b1 = 2 * A * ((A - 1) - (A + 1) * cosW0);
            b2 = A * ((A + 1) - (A - 1) * cosW0 - twoSqrtAAlpha);
            a0 = (A + 1) + (A - 1) * cosW0 + twoSqrtAAlpha;
            a1 = -2 * ((A - 1) + (A + 1) * cosW0);
            a2 = (A + 1) + (A - 1) * cosW0 - twoSqrtAAlpha;
          } else if (cfg.type === 'highshelf') {
            const alpha = (sinW0 / 2) * Math.sqrt(2);
            const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
            b0 = A * ((A + 1) + (A - 1) * cosW0 + twoSqrtAAlpha);
            b1 = -2 * A * ((A - 1) + (A + 1) * cosW0);
            b2 = A * ((A + 1) + (A - 1) * cosW0 - twoSqrtAAlpha);
            a0 = (A + 1) - (A - 1) * cosW0 + twoSqrtAAlpha;
            a1 = 2 * ((A - 1) - (A + 1) * cosW0);
            a2 = (A + 1) - (A - 1) * cosW0 - twoSqrtAAlpha;
          } else {
            const Q = Math.max(0.1, Number(cfg.q) || 1);
            const alpha = sinW0 / (2 * Q);
            b0 = 1 + alpha * A;
            b1 = -2 * cosW0;
            b2 = 1 - alpha * A;
            a0 = 1 + alpha / A;
            a1 = -2 * cosW0;
            a2 = 1 - alpha / A;
          }
          sections.push([b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]);
        }
        let maxDb = -Infinity;
        const nPts = 64;
        const fMin = 20;
        const fMax = Math.min(20000, fs * 0.45);
        const ratio = fMax / fMin;
        for (let k = 0; k < nPts; k++) {
          const f = fMin * Math.pow(ratio, k / (nPts - 1));
          const w = (2 * Math.PI * f) / fs;
          const cosW = Math.cos(w);
          const sinW = Math.sin(w);
          const cos2W = 2 * cosW * cosW - 1;
          const sin2W = 2 * sinW * cosW;
          let magSqTotal = 1;
          for (let s = 0; s < sections.length; s++) {
            const [b0, b1, b2, a1, a2] = sections[s];
            const nr = b0 + b1 * cosW + b2 * cos2W;
            const ni = -(b1 * sinW + b2 * sin2W);
            const dr = 1 + a1 * cosW + a2 * cos2W;
            const di = -(a1 * sinW + a2 * sin2W);
            const denom = dr * dr + di * di;
            if (denom > 1e-18) magSqTotal *= (nr * nr + ni * ni) / denom;
          }
          const db = 10 * Math.log10(Math.max(1e-12, magSqTotal));
          if (db > maxDb) maxDb = db;
        }
        const peakDb = Number.isFinite(maxDb) ? maxDb : 0;
        return { peakDb, headroomDb: peakDb > 0 ? peakDb : 0 };
      }

      function getEqRuntimeStatus() {
        const fx = state.audioFx || {};
        if (!fx.eqEnabled) {
          return { applied: false, approximate: false, label: '已关闭', detail: '' };
        }
        if (eqAbBypassActive) {
          return { applied: false, approximate: false, label: '仅旁路 EQ', detail: 'A/B 原声直通中（仅旁路 EQ，保留混响与响度）' };
        }
        const usbActive = Boolean(
          nativeAudioState.usbExclusive ||
          (typeof UsbExclusiveUI !== 'undefined' && UsbExclusiveUI && typeof UsbExclusiveUI.getLastStatus === 'function' && UsbExclusiveUI.getLastStatus()?.active)
        );
        if (usbActive) {
          return { applied: false, approximate: false, label: 'USB 独占 · 已旁路', detail: 'USB 独占直出中，数字 EQ 自动旁路以保持原输出' };
        }
        if (hasAndroidAudioBridge()) {
          return { applied: true, approximate: true, label: 'Android · 频段近似', detail: 'Android 系统 Equalizer 按设备硬件频段近似映射' };
        }
        if (typeof hasIosAudioBridge === 'function' && hasIosAudioBridge()) {
          const curTrack = Array.isArray(state.tracks) ? state.tracks.find((t) => t.id === state.currentTrackId) : null;
          const em = String(nativeAudioState.engineMode || '').toLowerCase();
          const isRemoteStream = em === 'avplayer' ||
            (em !== 'engine' && em !== 'avaudioengine' && Boolean(curTrack && (curTrack.isRemote || (typeof isCloudSourceTrack === 'function' && isCloudSourceTrack(curTrack)))));
          if (isRemoteStream) {
            return { applied: false, approximate: false, label: 'iOS 流媒体 · 仅编辑', detail: 'iOS 在线流走 AVPlayer，当前 EQ 仅编辑与保存' };
          }
          return { applied: true, approximate: false, label: 'iOS 本地 · 已生效', detail: '' };
        }
        if (typeof activeWebAudioEl !== 'undefined' && typeof streamAudio !== 'undefined' && activeWebAudioEl === streamAudio) {
          return { applied: false, approximate: false, label: '跨源流 · 已旁路', detail: '跨源音频直出（CORS），EQ 暂不作用于此流' };
        }
        return { applied: true, approximate: false, label: 'Web · 已生效', detail: '' };
      }

      function syncNativeAudioFxToIos(rampSec = 0.08) {
        if (!hasNativeAudioBridge()) return;
        const fx = state.audioFx || {};
        const fade = Math.min(audioFxRuntime.crossFadeFactor, audioFxRuntime.sleepFadeFactor);
        const loud = fx.loudnessEnabled ? (audioFxRuntime.loudnessGain || 1) : 1;
        postNativeAudioMessage({
          action: 'setAudioFx',
          eqEnabled: Boolean(fx.eqEnabled) && !eqAbBypassActive,
          eqGains: (fx.eqGains || [0, 0, 0, 0, 0]).map((g) => Math.max(-12, Math.min(12, Number(g) || 0))),
          reverbPreset: String(fx.reverbPreset || 'off'),
          fadeEnabled: Boolean(fx.fadeEnabled),
          fadeSecs: Math.max(0, Math.min(8, Number(fx.fadeSecs) || 0)),
          gaplessEnabled: fx.gaplessEnabled !== false,
          loudnessGain: Math.max(0.25, Math.min(2.0, Number(loud) || 1)),
          fadeFactor: Math.max(0, Math.min(1, Number(fade))),
          rampSec: Math.max(0.02, Number(rampSec) || 0.08)
        });
      }

      function applyMasterGain(rampSec = 0.05) {
        if (hasNativeAudioBridge()) {
          syncNativeAudioFxToIos(rampSec);
          return;
        }
        if (!masterGainNode || !audioCtx) return;
        rawAudio.volume = 1;
        const fade = Math.min(audioFxRuntime.crossFadeFactor, audioFxRuntime.sleepFadeFactor);
        const loud = state.audioFx?.loudnessEnabled ? (audioFxRuntime.loudnessGain || 1) : 1;
        const headroom = (state.audioFx?.eqEnabled && !eqAbBypassActive) ? (audioFxRuntime.eqHeadroomGain || 1) : 1;
        const target = Math.max(0, Math.min(2.0, loud * fade * headroom));
        const now = audioCtx.currentTime;
        try {
          masterGainNode.gain.cancelScheduledValues(now);
          masterGainNode.gain.setValueAtTime(masterGainNode.gain.value, now);
          if (rampSec <= 0.015) {
            masterGainNode.gain.setValueAtTime(target, now);
          } else {
            masterGainNode.gain.linearRampToValueAtTime(target, now + rampSec);
          }
        } catch {
          masterGainNode.gain.value = target;
        }
      }

      let eqAbBypassActive = false;

      function applyEqNodeGains() {
        const enabled = Boolean(state.audioFx.eqEnabled) && !eqAbBypassActive;
        const gains = state.audioFx.eqGains || [0, 0, 0, 0, 0];
        const sr = audioCtx ? (audioCtx.sampleRate || 48000) : 48000;
        const { headroomDb } = enabled ? computeEqCascadePeakDb(gains, sr) : { headroomDb: 0 };
        audioFxRuntime.eqHeadroomGain = headroomDb > 0.25 ? Math.pow(10, -Math.min(18, headroomDb) / 20) : 1;
        if (hasNativeAudioBridge()) {
          syncNativeAudioFxToIos(0.06);
          return;
        }
        if (enabled && !audioCtx) ensureAudioContext();
        if (!eqNodes.length) return;
        const now = audioCtx ? audioCtx.currentTime : 0;
        eqNodes.forEach((node, i) => {
          const val = enabled ? Math.max(-12, Math.min(12, Number(gains[i]) || 0)) : 0;
          try {
            node.gain.cancelScheduledValues(now);
            node.gain.setTargetAtTime(val, now, 0.015);
          } catch {
            node.gain.value = val;
          }
        });
        applyMasterGain(0.04);
      }

      function getCachedImpulseResponse(ctx, presetKey, cfg) {
        const sr = ctx.sampleRate || 44100;
        const cacheKey = `${sr}:${presetKey}`;
        if (reverbIrCache.has(cacheKey)) {
          const hit = reverbIrCache.get(cacheKey);
          reverbIrCache.delete(cacheKey);
          reverbIrCache.set(cacheKey, hit);
          return hit;
        }
        const buf = createSyntheticImpulseResponse(ctx, cfg.sec, cfg.decay, cfg.lp);
        reverbIrCache.set(cacheKey, buf);
        while (reverbIrCache.size > REVERB_IR_CACHE_MAX) {
          const oldestKey = reverbIrCache.keys().next().value;
          reverbIrCache.delete(oldestKey);
        }
        return buf;
      }

      function applySpatialReverb() {
        const presetKey = REVERB_PRESETS[state.audioFx?.reverbPreset] ? state.audioFx.reverbPreset : 'off';
        if (hasNativeAudioBridge()) {
          syncNativeAudioFxToIos(0.06);
          return;
        }
        if (presetKey !== 'off' && !audioCtx) ensureAudioContext();
        if (!audioCtx || !reverbNode || !reverbDryGain || !reverbWetGain || !reverbSourceNode) return;
        const cfg = REVERB_PRESETS[presetKey] || REVERB_PRESETS.off;
        const now = audioCtx.currentTime;
        if (presetKey === 'off') {
          try {
            reverbDryGain.gain.cancelScheduledValues(now);
            reverbWetGain.gain.cancelScheduledValues(now);
            reverbDryGain.gain.setTargetAtTime(1.0, now, 0.02);
            reverbWetGain.gain.setTargetAtTime(0, now, 0.02);
          } catch {
            reverbDryGain.gain.value = 1.0;
            reverbWetGain.gain.value = 0;
          }
          if (reverbConnected) {
            try { reverbSourceNode.disconnect(reverbNode); } catch {}
            try { reverbNode.disconnect(); } catch {}
            try { reverbNode.buffer = null; } catch {}
            reverbConnected = false;
          }
          currentWebReverbPreset = 'off';
          return;
        }
        if (!reverbConnected) {
          try {
            reverbSourceNode.connect(reverbNode);
            reverbNode.connect(reverbWetGain);
            reverbConnected = true;
          } catch {}
        }
        if (currentWebReverbPreset !== presetKey || !reverbNode.buffer) {
          try {
            reverbNode.buffer = getCachedImpulseResponse(audioCtx, presetKey, cfg);
          } catch {}
        }
        currentWebReverbPreset = presetKey;
        try {
          reverbDryGain.gain.cancelScheduledValues(now);
          reverbWetGain.gain.cancelScheduledValues(now);
          reverbDryGain.gain.setTargetAtTime(cfg.dry, now, 0.03);
          reverbWetGain.gain.setTargetAtTime(cfg.wet, now, 0.03);
        } catch {
          reverbDryGain.gain.value = cfg.dry;
          reverbWetGain.gain.value = cfg.wet;
        }
      }

      function resetLoudnessAccumulator(trackId) {
        audioFxRuntime.loudnessTrackId = trackId || null;
        audioFxRuntime.loudnessSumSq = 0;
        audioFxRuntime.loudnessSamples = 0;
      }

      function createSyntheticImpulseResponse(ctx, durationSec, decay, lpFreq) {
        const sr = ctx.sampleRate || 44100;
        const length = Math.max(1024, Math.min(sr * 4, Math.floor(sr * Math.max(0.2, durationSec))));
        const impulse = ctx.createBuffer(2, length, sr);
        const dt = 1 / sr;
        const rc = 1 / (2 * Math.PI * Math.max(800, lpFreq || 6000));
        const alpha = dt / (rc + dt);
        for (let ch = 0; ch < 2; ch++) {
          const data = impulse.getChannelData(ch);
          let lp = 0;
          let seed = (ch + 1) * 19381;
          for (let i = 0; i < length; i++) {
            seed = (seed * 16807) % 2147483647;
            const white = (seed / 1073741823.5) - 1;
            lp += alpha * (white - lp);
            const env = Math.pow(1 - i / length, decay);
            const preDelay = i < Math.floor(sr * 0.012) ? (i / Math.max(1, sr * 0.012)) * 0.35 : 1;
            data[i] = lp * env * preDelay;
          }
        }
        return impulse;
      }

      function sampleTrackLoudness(cur, dur) {
        if (!state.audioFx?.loudnessEnabled) return;
        if (hasNativeAudioBridge() || !analyserNode || !timeDomainData || !state.isPlaying) return;
        if (!state.currentTrackId || audioFxRuntime.loudnessTrackId !== state.currentTrackId) return;
        if (state.trackLoudness && Number.isFinite(state.trackLoudness[state.currentTrackId])) return;
        if (!Number.isFinite(dur) || dur < 16 || cur < 5 || cur > dur - 5) return;
        analyserNode.getByteTimeDomainData(timeDomainData);
        let sum = 0;
        for (let i = 0; i < timeDomainData.length; i++) {
          const v = (timeDomainData[i] - 128) / 128;
          sum += v * v;
        }
        const rmsSq = sum / timeDomainData.length;
        if (rmsSq > 0.00005) {
          audioFxRuntime.loudnessSumSq += rmsSq;
          audioFxRuntime.loudnessSamples++;
        }
      }

      function finalizeLoudnessMeasurement(trackId) {
        if (!trackId || audioFxRuntime.loudnessTrackId !== trackId) return;
        if (audioFxRuntime.loudnessSamples < 10) return;
        const avgRms = Math.sqrt(audioFxRuntime.loudnessSumSq / audioFxRuntime.loudnessSamples);
        if (!Number.isFinite(avgRms) || avgRms <= 0.001) return;
        const measuredDb = 20 * Math.log10(avgRms);
        const targetDb = -16;
        const corrDb = Math.max(-6, Math.min(6, targetDb - measuredDb));
        const gain = Number(Math.pow(10, corrDb / 20).toFixed(3));
        state.trackLoudness[trackId] = gain;
        resetLoudnessAccumulator(null);
        saveAppState();
      }

      function applyAudioFxUI() {
        const isNativeIos = hasNativeAudioBridge();
        const notice = $('np-audiofx-ios-notice');
        const controls = $('np-audiofx-controls');
        // iOS native AVAudioEngine FX is now supported — keep controls crisp & hide legacy notice
        if (notice) notice.classList.add('hidden');
        const eqViewNotice = $('eq-view-ios-notice');
        if (eqViewNotice) eqViewNotice.classList.add('hidden');
        if (controls) {
          controls.classList.remove('opacity-70', 'opacity-45', 'pointer-events-none');
        }

        const fx = state.audioFx;
        const fadeBtn = $('btn-fx-fade-toggle');
        if (fadeBtn) {
          fadeBtn.classList.toggle('bg-sky-500', fx.fadeEnabled);
          fadeBtn.classList.toggle('justify-end', fx.fadeEnabled);
          fadeBtn.classList.toggle('bg-white/15', !fx.fadeEnabled);
          fadeBtn.classList.toggle('justify-start', !fx.fadeEnabled);
        }
        document.querySelectorAll('.fx-fade-btn').forEach((btn) => {
          const active = Number(btn.dataset.fadeSec) === Number(fx.fadeSecs);
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/[0.08]', !active);
          btn.classList.toggle('text-white/75', !active);
        });

        const eqBtn = $('btn-fx-eq-toggle');
        if (eqBtn) {
          eqBtn.classList.toggle('bg-sky-500', fx.eqEnabled);
          eqBtn.classList.toggle('justify-end', fx.eqEnabled);
          eqBtn.classList.toggle('bg-white/15', !fx.eqEnabled);
          eqBtn.classList.toggle('justify-start', !fx.eqEnabled);
        }
        document.querySelectorAll('.fx-eq-preset-btn').forEach((btn) => {
          const active = btn.dataset.eqPreset === fx.eqPreset;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/[0.08]', !active);
          btn.classList.toggle('text-white/75', !active);
        });
        const gains = fx.eqGains || [0, 0, 0, 0, 0];
        for (let i = 0; i < 5; i++) {
          const val = Math.max(-12, Math.min(12, Number(gains[i]) || 0));
          const sl = $(`eq-slider-${i}`);
          const fill = $(`eq-fill-${i}`);
          const thumb = $(`eq-thumb-${i}`);
          const lbl = $(`eq-val-${i}`);
          if (sl) sl.value = String(val);
          if (lbl) lbl.textContent = `${val > 0 ? '+' : ''}${val.toFixed(1)}`;
          const pct = ((val + 12) / 24) * 100;
          if (thumb) thumb.style.bottom = `${pct}%`;
          if (fill) {
            if (val >= 0) {
              fill.style.bottom = '50%';
              fill.style.height = `${(val / 12) * 50}%`;
            } else {
              const h = (-val / 12) * 50;
              fill.style.bottom = `${50 - h}%`;
              fill.style.height = `${h}%`;
            }
          }
        }
        const sr = audioCtx ? (audioCtx.sampleRate || 48000) : 48000;
        const { peakDb, headroomDb } = computeEqCascadePeakDb(gains, sr);
        const headroomEl = $('eq-headroom-val');
        if (headroomEl) {
          headroomEl.textContent = headroomDb > 0.05
            ? `PEAK ${peakDb > 0 ? '+' : ''}${peakDb.toFixed(1)} dB · −${headroomDb.toFixed(1)}`
            : `PEAK ${peakDb > 0 ? '+' : ''}${peakDb.toFixed(1)} dB`;
        }
        const abBtn = $('btn-eq-ab-compare');
        if (abBtn) {
          abBtn.classList.toggle('bg-amber-400/25', eqAbBypassActive);
          abBtn.classList.toggle('border-amber-300/50', eqAbBypassActive);
          abBtn.classList.toggle('text-amber-200', eqAbBypassActive);
          abBtn.textContent = eqAbBypassActive ? '仅旁路 EQ' : 'A/B 对比';
        }

        const loudBtn = $('btn-fx-loudness-toggle');
        if (loudBtn) {
          loudBtn.classList.toggle('bg-sky-500', fx.loudnessEnabled);
          loudBtn.classList.toggle('justify-end', fx.loudnessEnabled);
          loudBtn.classList.toggle('bg-white/15', !fx.loudnessEnabled);
          loudBtn.classList.toggle('justify-start', !fx.loudnessEnabled);
        }
        const gaplessOn = fx.gaplessEnabled !== false;
        const gapBtn = $('btn-fx-gapless-toggle');
        if (gapBtn) {
          gapBtn.classList.toggle('bg-sky-500', gaplessOn);
          gapBtn.classList.toggle('justify-end', gaplessOn);
          gapBtn.classList.toggle('bg-white/15', !gaplessOn);
          gapBtn.classList.toggle('justify-start', !gaplessOn);
        }
        if (hasOnlineSources() && typeof OnlineBridge.syncAudioFxUI === 'function') {
          OnlineBridge.syncAudioFxUI(fx);
        }

        // Sync EQ & spatial reverb entry badges, master status label, custom presets & response curve
        const revKey = REVERB_PRESETS[fx.reverbPreset] ? fx.reverbPreset : 'off';
        const revLabel = (REVERB_PRESETS[revKey] || REVERB_PRESETS.off).label;
        document.querySelectorAll('.fx-reverb-preset-btn').forEach((btn) => {
          const active = btn.dataset.reverbPreset === revKey;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('border-sky-300/45', active);
          btn.classList.toggle('bg-white/[0.06]', !active);
          btn.classList.toggle('text-white/75', !active);
        });
        const eqRevLbl = $('eq-reverb-status-lbl');
        if (eqRevLbl) eqRevLbl.textContent = revLabel;

        let activeLabel = EQ_PRESET_LABELS[fx.eqPreset] || '自定义';
        if (String(fx.eqPreset || '').startsWith('user:')) {
          const cid = fx.eqPreset.slice(5);
          const cp = (fx.customPresets || []).find((p) => p.id === cid);
          activeLabel = cp ? cp.name : '自定义';
        }
        const eqBadgeText = (fx.eqEnabled && revKey !== 'off')
          ? `${activeLabel} · ${revLabel}`
          : fx.eqEnabled
            ? activeLabel
            : revKey !== 'off'
              ? revLabel
              : '已关闭';
        const entryBadge = $('np-eq-entry-badge');
        if (entryBadge) entryBadge.textContent = eqBadgeText;
        const trEqBtn = $('btn-np-tr-eq');
        if (trEqBtn) trEqBtn.classList.toggle('is-trans-active', Boolean(fx.eqEnabled || revKey !== 'off'));
        const settingsEqBadge = $('settings-eq-entry-badge');
        if (settingsEqBadge) settingsEqBadge.textContent = eqBadgeText;
        const playbackSummary = $('diy-playback-summary');
        if (playbackSummary) {
          const tags = [];
          if (fx.eqEnabled) tags.push('EQ');
          else if (revKey !== 'off') tags.push(revLabel);
          if (fx.gaplessEnabled !== false) tags.push('无缝');
          if (fx.fadeEnabled && Number(fx.fadeSec || 0) > 0) tags.push(`淡入${fx.fadeSec}s`);
          if (fx.loudnessEnabled !== false) tags.push('响度');
          playbackSummary.textContent = tags.length ? tags.slice(0, 2).join(' · ') : '默认直出';
        }
        const eqPresetLbl = $('eq-current-preset-label');
        if (eqPresetLbl) eqPresetLbl.textContent = fx.eqEnabled ? activeLabel : `${activeLabel}（未启用）`;
        const eqRuntime = getEqRuntimeStatus();
        const eqMasterLbl = $('eq-master-status-lbl');
        if (eqMasterLbl) {
          eqMasterLbl.textContent = eqRuntime.label;
          eqMasterLbl.classList.toggle('text-emerald-200/80', eqRuntime.applied && !eqRuntime.approximate);
          eqMasterLbl.classList.toggle('text-amber-300/90', !eqRuntime.applied && fx.eqEnabled || eqRuntime.approximate);
          eqMasterLbl.classList.toggle('text-white/50', !fx.eqEnabled);
        }
        if (eqViewNotice) {
          if (eqRuntime.detail) {
            eqViewNotice.textContent = eqRuntime.detail;
            eqViewNotice.classList.remove('hidden');
          } else {
            eqViewNotice.classList.add('hidden');
          }
        }
        renderCustomEqPresets();
        drawEqResponseCurve();
      }

      let eqCurveRafId = null;
      let eqDragBandIdx = -1;
      let eqHoloPhase = 0;
      const EQ_BAND_NORM_XS = [0.08, 0.29, 0.50, 0.71, 0.92];

      function computeEqSplineTangents(gains) {
        const xs = EQ_BAND_NORM_XS;
        const ys = gains;
        const d = [
          (ys[1] - ys[0]) / (xs[1] - xs[0]),
          (ys[2] - ys[1]) / (xs[2] - xs[1]),
          (ys[3] - ys[2]) / (xs[3] - xs[2]),
          (ys[4] - ys[3]) / (xs[4] - xs[3])
        ];
        const m = [d[0], 0, 0, 0, d[3]];
        for (let i = 1; i < 4; i++) {
          m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) * 0.5;
        }
        for (let i = 0; i < 4; i++) {
          if (Math.abs(d[i]) < 1e-6) {
            m[i] = 0;
            m[i + 1] = 0;
          } else {
            const a = m[i] / d[i];
            const b = m[i + 1] / d[i];
            const s = a * a + b * b;
            if (s > 9) {
              const tau = 3 / Math.sqrt(s);
              m[i] = tau * a * d[i];
              m[i + 1] = tau * b * d[i];
            }
          }
        }
        return m;
      }

      // Exact Fritsch-Carlson monotonic cubic Hermite spline (accepts precomputed tangents m)
      function evalEqCurveAtNormX(t, gains, precomputedM = null) {
        const xs = EQ_BAND_NORM_XS;
        const ys = gains;
        if (t <= xs[0]) return ys[0];
        if (t >= xs[4]) return ys[4];
        const m = precomputedM || computeEqSplineTangents(ys);
        let seg = 0;
        for (let i = 0; i < 4; i++) {
          if (t >= xs[i] && t <= xs[i + 1]) {
            seg = i;
            break;
          }
        }
        const h = xs[seg + 1] - xs[seg];
        const u = (t - xs[seg]) / h;
        const u2 = u * u;
        const u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1;
        const h10 = u3 - 2 * u2 + u;
        const h01 = -2 * u3 + 3 * u2;
        const h11 = u3 - u2;
        return Math.max(-12, Math.min(12, h00 * ys[seg] + h10 * h * m[seg] + h01 * ys[seg + 1] + h11 * h * m[seg + 1]));
      }

      function holoDotColor(nx, shimmerShift, alpha) {
        // Reference-faithful vibrant acoustic spectrum:
        // Teal/Mint (60Hz) -> Fresh Lime (230Hz) -> Warm Gold (910Hz) -> Sunset Coral-Orange (3.6kHz) -> Rose Pink (14kHz)
        const stops = [
          [45, 212, 191],  // vibrant teal-mint
          [148, 226, 72],  // fresh lime green
          [250, 204, 21],  // warm golden yellow
          [251, 146, 60],  // warm sunset orange
          [244, 114, 182]  // vibrant rose pink
        ];
        const p = Math.max(0, Math.min(0.999, nx + shimmerShift)) * (stops.length - 1);
        const idx = Math.floor(p);
        const f = p - idx;
        const c1 = stops[idx];
        const c2 = stops[Math.min(stops.length - 1, idx + 1)];
        const r = Math.round(c1[0] + (c2[0] - c1[0]) * f);
        const g = Math.round(c1[1] + (c2[1] - c1[1]) * f);
        const b = Math.round(c1[2] + (c2[2] - c1[2]) * f);
        return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
      }

      // Draw a razor-sharp knocked-out ♪ music note glyph centered inside each circle (font-independent vector path)
      function drawKnockoutNoteGlyph(ctx, cx, cy, dotR, alpha) {
        if (dotR < 2.6 || alpha <= 0.04) return;
        const s = dotR * 0.56; // glyph scale relative to circle radius
        ctx.save();
        ctx.translate(cx, cy);
        ctx.fillStyle = `rgba(7, 8, 10, ${alpha.toFixed(3)})`;
        ctx.strokeStyle = `rgba(7, 8, 10, ${alpha.toFixed(3)})`;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Tilted oval notehead (bottom-left of center)
        ctx.beginPath();
        ctx.ellipse(-s * 0.22, s * 0.44, s * 0.36, s * 0.27, -0.35, 0, Math.PI * 2);
        ctx.fill();

        // Crisp vertical stem
        ctx.lineWidth = Math.max(1.0, s * 0.24);
        ctx.beginPath();
        ctx.moveTo(s * 0.08, s * 0.36);
        ctx.lineTo(s * 0.08, -s * 0.68);
        ctx.stroke();

        // Curved eighth-note flag
        ctx.beginPath();
        ctx.moveTo(s * 0.08, -s * 0.68);
        ctx.bezierCurveTo(s * 0.68, -s * 0.56, s * 0.72, -s * 0.06, s * 0.36, s * 0.14);
        ctx.stroke();

        ctx.restore();
      }

      function drawEqResponseCurve() {
        const canvas = $('eq-curve-canvas');
        if (!canvas) return;
        const parent = canvas.parentElement;
        const cssW = canvas.clientWidth || (parent ? parent.clientWidth : 0);
        const cssH = canvas.clientHeight || (parent ? parent.clientHeight : 0);
        if (!cssW || !cssH) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(cssW * dpr);
        const h = Math.round(cssH * dpr);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);

        eqHoloPhase += 0.018;
        const activeEq = Boolean(state.audioFx.eqEnabled) && !eqAbBypassActive;
        const padX = 14 * dpr;
        const padY = 14 * dpr;
        const plotW = w - padX * 2;
        const plotH = h - padY * 2;
        const midY = padY + plotH / 2;

        // Pure matte obsidian studio backdrop
        ctx.fillStyle = '#07080a';
        ctx.fillRect(0, 0, w, h);

        // Live spectrum normalized bins (if playing)
        let hasLiveSpec = false;
        if (analyserNode && analyserData && state.isPlaying) {
          analyserNode.getByteFrequencyData(analyserData);
          hasLiveSpec = true;
        }

        const rawGains = (state.audioFx.eqGains || [0, 0, 0, 0, 0]).map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
        const effGains = activeEq ? rawGains : [0, 0, 0, 0, 0];
        const rawTangents = computeEqSplineTangents(rawGains);
        const effTangents = activeEq ? rawTangents : [0, 0, 0, 0, 0];

        // 1. Staggered Hexagonal (Honeycomb) Dot-Matrix Ribbon Hugging the EQ Curve, with Crisp ♪ Inside Each Dot
        const cols = 27;
        const rows = 14;
        const cellW = plotW / (cols - 0.5);
        const cellH = plotH / (rows - 1);
        const maxDotR = Math.min(cellW, cellH / 0.866) * 0.46;
        const sweepPos = ((eqHoloPhase * 0.26) % 1.50) - 0.25;

        for (let r = 0; r < rows; r++) {
          const ny = r / (rows - 1);
          const py = padY + ny * plotH;
          const isOddRow = (r % 2) === 1;
          const rowCols = isOddRow ? cols - 1 : cols;
          const rowOffsetX = isOddRow ? cellW * 0.5 : 0;
          for (let c = 0; c < rowCols; c++) {
            const px = padX + rowOffsetX + c * cellW;
            const nx = Math.max(0, Math.min(1, (px - padX) / Math.max(1, plotW)));

            const curveDb = evalEqCurveAtNormX(nx, effGains, effTangents);
            const curveY = midY - (curveDb / 12) * (plotH / 2);

            // Smooth Gaussian ribbon tightly hugging the EQ curve (large circles on curve -> tapering cleanly to pinpoints)
            const distNorm = Math.abs(py - curveY) / (plotH * 0.23);
            const gaussNear = Math.exp(-0.5 * distNorm * distNorm);

            // Real-time audio spectrum gentle breathing lift
            let specLift = 0;
            if (hasLiveSpec) {
              const binIdx = Math.min(analyserData.length - 1, Math.floor(Math.pow(nx, 1.45) * Math.min(44, analyserData.length - 1)));
              const amp = analyserData[binIdx] / 255;
              specLift = amp * gaussNear * 0.22;
            }

            // Clearly visible silky flowing current gliding along the curve (tuned for mobile high-DPI screens)
            const dSweepX = (nx - sweepPos) / 0.16;
            const sweepHead = Math.exp(-0.5 * dSweepX * dSweepX);
            const flowLift = sweepHead * Math.pow(gaussNear, 0.72);

            const sizeFactor = Math.min(1.18, 0.10 + Math.pow(gaussNear, 0.85) * 0.78 + specLift + flowLift * 0.34);
            const radius = Math.max(0.85 * dpr, maxDotR * sizeFactor);

            const shimmerShift = flowLift * 0.11;
            const alpha = activeEq
              ? Math.min(1.0, 0.07 + Math.pow(gaussNear, 0.82) * 0.66 + flowLift * 0.36)
              : Math.min(0.40, 0.05 + Math.pow(gaussNear, 0.9) * 0.24 + flowLift * 0.12);

            // Dot circle
            ctx.beginPath();
            ctx.arc(px, py, radius, 0, Math.PI * 2);
            ctx.fillStyle = holoDotColor(nx, shimmerShift, alpha);
            ctx.fill();

            // Crisp knocked-out ♪ glyph inside every dot large enough to resolve cleanly
            const glyphAlpha = Math.max(0, Math.min(0.86, (radius / dpr - 2.4) / 2.2)) * (activeEq ? 0.88 : 0.45);
            if (glyphAlpha > 0.06) {
              drawKnockoutNoteGlyph(ctx, px, py, radius, glyphAlpha);
            }
          }
        }

        // 2. Crisp Pure White Exact Monotonic Spline EQ Curve
        ctx.save();
        ctx.globalAlpha = activeEq ? 0.95 : 0.42;
        ctx.beginPath();
        const steps = 120;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const db = evalEqCurveAtNormX(t, rawGains, rawTangents);
          const x = padX + t * plotW;
          const y = midY - (db / 12) * (plotH / 2);
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
        ctx.lineWidth = 1.6 * dpr;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 4 * dpr;
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Visible luminous wave crest gliding smoothly along the curve
        if (activeEq) {
          const crestStart = Math.max(0, sweepPos - 0.15);
          const crestEnd = Math.min(1, sweepPos + 0.15);
          if (crestEnd > crestStart) {
            const crestGrad = ctx.createLinearGradient(padX + crestStart * plotW, 0, padX + crestEnd * plotW, 0);
            crestGrad.addColorStop(0, 'rgba(255,255,255,0)');
            crestGrad.addColorStop(0.5, 'rgba(255,255,255,0.96)');
            crestGrad.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.beginPath();
            for (let cs = 0; cs <= 32; cs++) {
              const t = crestStart + (cs / 32) * (crestEnd - crestStart);
              const db = evalEqCurveAtNormX(t, rawGains, rawTangents);
              const cx = padX + t * plotW;
              const cy = midY - (db / 12) * (plotH / 2);
              if (cs === 0) ctx.moveTo(cx, cy);
              else ctx.lineTo(cx, cy);
            }
            ctx.strokeStyle = crestGrad;
            ctx.lineWidth = 3.0 * dpr;
            ctx.shadowColor = holoDotColor(Math.max(0, Math.min(1, sweepPos)), 0, 0.65);
            ctx.shadowBlur = 9 * dpr;
            ctx.stroke();
            ctx.shadowBlur = 0;
          }
        }

        // 3. Precision 5-Band Control Nodes (Obsidian core + crisp white ring, 100% locked on curve)
        EQ_BAND_NORM_XS.forEach((nx, i) => {
          const x = padX + nx * plotW;
          const y = midY - (rawGains[i] / 12) * (plotH / 2);
          const isDragging = eqDragBandIdx === i;

          if (isDragging) {
            ctx.beginPath();
            ctx.arc(x, y, 12 * dpr, 0, Math.PI * 2);
            ctx.fillStyle = holoDotColor(nx, 0, 0.24);
            ctx.fill();
          }

          ctx.beginPath();
          ctx.arc(x, y, (isDragging ? 6.8 : 5.2) * dpr, 0, Math.PI * 2);
          ctx.fillStyle = '#07080a';
          ctx.fill();
          ctx.lineWidth = 2.0 * dpr;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        });
        ctx.restore();
      }

      let _eqCurveLastDrawAt = 0;
      function stopEqCurveLoop() {
        if (eqCurveRafId) {
          cancelAnimationFrame(eqCurveRafId);
          eqCurveRafId = null;
        }
      }

      function startEqCurveLoop() {
        const modal = $('eq-fullscreen-modal');
        if (document.hidden || !modal || modal.classList.contains('translate-y-full')) {
          stopEqCurveLoop();
          return;
        }
        const activeEq = Boolean(state.audioFx?.eqEnabled) && !eqAbBypassActive;
        // When paused or EQ bypassed, paint one crisp static frame and stop looping (A-2.12)
        if (!state.isPlaying || !activeEq) {
          stopEqCurveLoop();
          drawEqResponseCurve();
          return;
        }
        if (eqCurveRafId) return;
        const loop = (ts) => {
          const m = $('eq-fullscreen-modal');
          const eqOn = Boolean(state.audioFx?.eqEnabled) && !eqAbBypassActive;
          if (document.hidden || !m || m.classList.contains('translate-y-full') || !state.isPlaying || !eqOn) {
            eqCurveRafId = null;
            return;
          }
          if (!ts || ts - _eqCurveLastDrawAt >= 33) {
            _eqCurveLastDrawAt = ts || performance.now();
            drawEqResponseCurve();
          }
          eqCurveRafId = requestAnimationFrame(loop);
        };
        eqCurveRafId = requestAnimationFrame(loop);
      }

      function renderCustomEqPresets() {
        const listEl = $('eq-custom-presets-list');
        if (!listEl) return;
        const customs = Array.isArray(state.audioFx.customPresets) ? state.audioFx.customPresets : [];
        if (!customs.length) {
          listEl.innerHTML = '<div class="text-[11px] text-white/40 py-1">暂无自定义预设，调好频段后可点击「存为预设」保存</div>';
          return;
        }
        listEl.innerHTML = customs.map((cp) => {
          const active = state.audioFx.eqPreset === `user:${cp.id}`;
          return `
            <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl ${active ? 'bg-sky-400/20 border border-sky-300/35' : 'bg-white/[0.06] border border-white/10'}">
              <button data-custom-eq-apply="${escapeHtml(cp.id)}" class="btn-custom-eq-apply flex-1 text-left min-w-0">
                <div class="text-xs font-medium text-white truncate">${escapeHtml(cp.name)}</div>
                <div class="text-[10px] text-white/45 tabular-nums truncate">${(cp.gains || []).map((g) => `${g > 0 ? '+' : ''}${g}`).join(' / ')} dB</div>
              </button>
              <div class="flex items-center gap-1 shrink-0">
                <button data-custom-eq-rename="${escapeHtml(cp.id)}" class="btn-custom-eq-rename w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/[0.18] text-[11px] text-white/75" title="重命名">✎</button>
                <button data-custom-eq-del="${escapeHtml(cp.id)}" class="btn-custom-eq-del w-7 h-7 rounded-full bg-white/[0.08] hover:bg-rose-500/30 text-xs text-white/75" title="删除">×</button>
              </div>
            </div>`;
        }).join('');

        listEl.querySelectorAll('.btn-custom-eq-apply').forEach((btn) => {
          on(btn, 'click', async () => {
            const cp = (state.audioFx.customPresets || []).find((p) => p.id === btn.dataset.customEqApply);
            if (!cp || !Array.isArray(cp.gains) || cp.gains.length !== 5) return;
            state.audioFx.eqPreset = `user:${cp.id}`;
            state.audioFx.eqGains = cp.gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
            state.audioFx.eqEnabled = true;
            ensureAudioContext();
            applyEqNodeGains();
            applyAudioFxUI();
            await saveAppState();
          });
        });
        listEl.querySelectorAll('.btn-custom-eq-rename').forEach((btn) => {
          on(btn, 'click', async () => {
            const cp = (state.audioFx.customPresets || []).find((p) => p.id === btn.dataset.customEqRename);
            if (!cp) return;
            const nextName = window.prompt('重命名预设：', cp.name);
            if (!nextName || !nextName.trim()) return;
            cp.name = nextName.trim().slice(0, 24);
            applyAudioFxUI();
            await saveAppState();
          });
        });
        listEl.querySelectorAll('.btn-custom-eq-del').forEach((btn) => {
          on(btn, 'click', async () => {
            const id = btn.dataset.customEqDel;
            state.audioFx.customPresets = (state.audioFx.customPresets || []).filter((p) => p.id !== id);
            if (state.audioFx.eqPreset === `user:${id}`) state.audioFx.eqPreset = 'custom';
            applyAudioFxUI();
            await saveAppState();
            showToast('已删除自定义预设');
          });
        });
      }

      function needsWebAudioGraph() {
        if (hasNativeAudioBridge()) return false;
        const fx = state.audioFx || {};
        const eqOn = Boolean(fx.eqEnabled) && !eqAbBypassActive;
        const revOn = Boolean(fx.reverbPreset && fx.reverbPreset !== 'off' && REVERB_PRESETS[fx.reverbPreset]);
        const loudOn = Boolean(fx.loudnessEnabled);
        const fadeOn = Boolean(fx.fadeEnabled && Number(fx.fadeSecs) > 0);
        const waveOn = (state.diy?.waveStyle || 'bars') !== 'off';
        return eqOn || revOn || loudOn || fadeOn || waveOn;
      }

      function cancelAudioContextSuspend() {
        if (audioCtxSuspendTimer) {
          clearTimeout(audioCtxSuspendTimer);
          audioCtxSuspendTimer = null;
        }
      }

      function scheduleAudioContextSuspend(delayMs = 3000) {
        cancelAudioContextSuspend();
        if (hasNativeAudioBridge() || !audioCtx || state.isPlaying) return;
        audioCtxSuspendTimer = setTimeout(() => {
          audioCtxSuspendTimer = null;
          if (!state.isPlaying && audioCtx && audioCtx.state === 'running') {
            audioCtx.suspend().catch(() => {});
          }
        }, Math.max(250, delayMs));
      }

      function ensureAudioContext(forceCreate = false) {
        if (hasNativeAudioBridge()) return null;
        cancelAudioContextSuspend();
        if (!audioCtx && !forceCreate && !needsWebAudioGraph()) return null;
        if (!audioCtx) {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (Ctx) audioCtx = new Ctx();
        }
        if (audioCtx && audioCtx.state === 'suspended' && (state.isPlaying || forceCreate)) {
          audioCtx.resume().catch(() => {});
        }
        if (audioCtx && !audioCtx.__fengStateGuardAttached) {
          audioCtx.__fengStateGuardAttached = true;
          audioCtx.onstatechange = () => {
            if (state.isPlaying && !hasNativeAudioBridge() && audioCtx && audioCtx.state === 'suspended') {
              audioCtx.resume().catch(() => {});
            }
          };
          document.addEventListener('visibilitychange', () => {
            if (state.isPlaying && !hasNativeAudioBridge() && audioCtx && audioCtx.state === 'suspended') {
              audioCtx.resume().catch(() => {});
            }
          });
        }
        if (audioCtx && !analyserNode) {
          try {
            rawAudio.volume = 1;
            const srcNode = audioCtx.createMediaElementSource(rawAudio);
            eqNodes = EQ_BAND_CONFIG.map((cfg) => {
              const f = audioCtx.createBiquadFilter();
              f.type = cfg.type;
              f.frequency.value = cfg.freq;
              f.Q.value = cfg.q;
              f.gain.value = 0;
              return f;
            });
            analyserNode = audioCtx.createAnalyser();
            analyserNode.fftSize = 256;
            analyserData = new Uint8Array(analyserNode.frequencyBinCount);
            timeDomainData = new Uint8Array(analyserNode.fftSize);
            masterGainNode = audioCtx.createGain();
            masterGainNode.gain.value = 1;

            let prev = srcNode;
            for (const f of eqNodes) {
              prev.connect(f);
              prev = f;
            }
            reverbSourceNode = prev;
            reverbDryGain = audioCtx.createGain();
            reverbDryGain.gain.value = 1;
            reverbWetGain = audioCtx.createGain();
            reverbWetGain.gain.value = 0;
            reverbNode = audioCtx.createConvolver();
            reverbNode.normalize = true;
            reverbConnected = false;
            prev.connect(reverbDryGain);
            reverbDryGain.connect(analyserNode);
            reverbWetGain.connect(analyserNode);
            analyserNode.connect(masterGainNode);
            masterGainNode.connect(audioCtx.destination);
            applyEqNodeGains();
            applySpatialReverb();
            applyMasterGain(0.01);
          } catch {}
        }
        return audioCtx;
      }

      let _rhythmWaveRaf = 0;
      let _rhythmWaveTick = null;
      let _particleRaf = 0;
      let _particleTick = null;

      function syncVisualizerLoops() {
        if (typeof syncMotionPosterLiveLoop === 'function') syncMotionPosterLiveLoop();
        if (typeof syncActiveLyricWordSweepLoop === 'function') syncActiveLyricWordSweepLoop();
        if (typeof syncCoverFlowWordExitDriver === 'function') syncCoverFlowWordExitDriver();
        if (typeof syncCoverFlowEnergyLoop === 'function') syncCoverFlowEnergyLoop();
        if (typeof syncCoverFlowMotionCover === 'function') syncCoverFlowMotionCover();
        const isPageVisible = !document.hidden;
        const isNpOpen = Boolean(nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
        const isAudioActive = Boolean(state.isPlaying);
        const wantWave = isPageVisible && isNpOpen && currentNpTabName !== 'lyrics' && isAudioActive && (state.diy.waveStyle || 'bars') !== 'off';
        const wantParticles = isPageVisible && isNpOpen && isAudioActive && (state.diy.playerEffect || 'off') !== 'off';

        if (wantWave && _rhythmWaveTick) {
          if (!_rhythmWaveRaf) _rhythmWaveRaf = requestAnimationFrame(_rhythmWaveTick);
        } else if (_rhythmWaveRaf) {
          cancelAnimationFrame(_rhythmWaveRaf);
          _rhythmWaveRaf = 0;
        }

        if (wantParticles && _particleTick) {
          if (!_particleRaf) _particleRaf = requestAnimationFrame(_particleTick);
        } else if (_particleRaf) {
          cancelAnimationFrame(_particleRaf);
          _particleRaf = 0;
        }

        // Sync Stage Lyrics wave loop, EQ response curve loop, and Canvas spine honeycomb loop on visibility / NP transitions
        if (isPageVisible && document.documentElement.classList.contains('np-stage-active')) {
          startStageWaveLoop();
        } else if (stageWaveRaf) {
          stopStageWaveLoop();
        }
        const eqMod = $('eq-fullscreen-modal');
        if (isPageVisible && eqMod && !eqMod.classList.contains('translate-y-full')) {
          startEqCurveLoop();
        } else if (eqCurveRafId) {
          cancelAnimationFrame(eqCurveRafId);
          eqCurveRafId = null;
        }
        if (isPageVisible && !isNpOpen && state.activeView === 'library' && state.libViewMode === 'canvas' && !state.canvasSpineCollapsed) {
          if (typeof startSpineDotLoop === 'function') startSpineDotLoop();
        } else if (typeof stopSpineDotLoop === 'function') {
          stopSpineDotLoop();
        }
      }

      document.addEventListener('visibilitychange', () => { syncVisualizerLoops(); });

      function initRhythmWaves() {
        const container = $('np-rhythm-waves');
        const barCount = 24;
        container.innerHTML = Array.from({ length: barCount })
          .map((_, i) => `<span data-bar-idx="${i}" class="rhythm-bar rounded-full bg-white/75" style="width:3px;height:22px;transform-origin:center bottom;transform:scaleY(0.18);opacity:0.45;will-change:transform,opacity;"></span>`)
          .join('');

        const cachedBars = Array.from(container.querySelectorAll('.rhythm-bar'));
        let phase = 0;
        let lastWaveTs = 0;
        const tick = (now = 0) => {
          _rhythmWaveRaf = 0;
          const waveActive = Boolean(state.isPlaying);
          if (document.hidden || !waveActive || (state.diy.waveStyle || 'bars') === 'off' || currentNpTabName === 'lyrics' || nowPlayingModal.classList.contains('translate-y-full')) {
            return;
          }
          _rhythmWaveRaf = requestAnimationFrame(tick);
          if (now - lastWaveTs < 48) return;
          lastWaveTs = now;
          const bars = cachedBars;
          if (!bars.length) return;

          let hasLiveFreq = false;
          if (analyserNode && analyserData && state.isPlaying && !hasNativeAudioBridge()) {
            analyserNode.getByteFrequencyData(analyserData);
            for (let k = 0; k < analyserData.length; k++) {
              if (analyserData[k] > 4) { hasLiveFreq = true; break; }
            }
          }

          phase += 0.14;
          const style = state.diy.waveStyle || 'bars';

          for (let i = 0; i < bars.length; i++) {
            const bar = bars[i];
            let level = 0.16;
            if (hasLiveFreq) {
              level = Math.max(0.16, analyserData[i % analyserData.length] / 255);
            } else {
              const centerDist = Math.abs(i - barCount / 2) / (barCount / 2);
              const envelope = 1 - centerDist * 0.55;
              level = Math.max(0.16, (0.45 + 0.45 * Math.sin(phase + i * 0.55) * Math.cos(phase * 0.7 - i * 0.3)) * envelope);
            }

            if (style === 'bars') {
              bar.style.transform = `scaleY(${(0.18 + level * 0.82).toFixed(2)})`;
              bar.style.opacity = (0.4 + level * 0.6).toFixed(2);
            } else if (style === 'wave') {
              const s = Math.abs(Math.sin(phase * 1.4 + i * 0.42));
              bar.style.transform = `scaleY(${(0.22 + s * 0.78).toFixed(2)})`;
              bar.style.opacity = '0.85';
            } else {
              const centerDist = Math.abs(i - barCount / 2);
              const pulse = Math.max(0, 1 - centerDist / (6 + Math.sin(phase * 2) * 5));
              bar.style.transform = `scaleY(${(0.18 + pulse * 0.82).toFixed(2)})`;
              bar.style.opacity = (0.3 + pulse * 0.7).toFixed(2);
            }
          }
        };
        _rhythmWaveTick = tick;
        syncVisualizerLoops();
      }

      function updatePlayerEffectButtons() {
        const mode = state.diy.playerEffect || 'off';
        const labels = {
          sparks: '星星之火',
          snow: '冬日飘雪',
          fireflies: '流光萤火',
          petals: '夜樱花瓣',
          off: '关闭'
        };
        const statusEl = $('player-effect-status');
        if (statusEl) statusEl.textContent = labels[mode] || '关闭';
        document.querySelectorAll('.effect-opt-btn').forEach((btn) => {
          const active = btn.dataset.effect === mode;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/[0.08]', !active);
          btn.classList.toggle('text-white/75', !active);
        });
        const canvas = $('np-particles-canvas');
        if (canvas) {
          const visible = Boolean(state.isPlaying) && mode !== 'off';
          canvas.classList.toggle('opacity-100', visible);
          canvas.classList.toggle('opacity-0', !visible);
        }
        syncVisualizerLoops();
      }

      function initPlayerParticles() {
        const canvas = $('np-particles-canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        let width = 0;
        let height = 0;
        let dpr = 1;
        let activeEffect = state.diy.playerEffect || 'off';
        const particles = [];

        const resizeCanvas = () => {
          dpr = Math.min(window.devicePixelRatio || 1, 1.5);
          width = canvas.clientWidth || window.innerWidth;
          height = canvas.clientHeight || window.innerHeight;
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };

        const drawSnowflakeCrystal = (x, y, radius, angle) => {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(angle);
          ctx.strokeStyle = 'rgba(240, 249, 255, 0.92)';
          ctx.lineWidth = Math.max(0.9, radius * 0.16);
          ctx.lineCap = 'round';
          for (let k = 0; k < 6; k++) {
            ctx.rotate(Math.PI / 3);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(0, -radius);
            ctx.moveTo(0, -radius * 0.55);
            ctx.lineTo(-radius * 0.28, -radius * 0.78);
            ctx.moveTo(0, -radius * 0.55);
            ctx.lineTo(radius * 0.28, -radius * 0.78);
            ctx.stroke();
          }
          ctx.restore();
        };

        const createParticle = (mode, randomY = false) => {
          const w = width || window.innerWidth;
          const h = height || window.innerHeight;
          if (mode === 'sparks') {
            const isBokeh = Math.random() < 0.24;
            return {
              x: Math.random() * w,
              y: randomY ? Math.random() * h : h + 15 + Math.random() * 50,
              vx: (Math.random() - 0.5) * 0.75,
              vy: isBokeh ? -(0.45 + Math.random() * 0.7) : -(1.1 + Math.random() * 1.9),
              size: isBokeh ? 3.2 + Math.random() * 3.4 : 1.0 + Math.random() * 1.8,
              alpha: isBokeh ? 0.26 + Math.random() * 0.28 : 0.6 + Math.random() * 0.4,
              isBokeh,
              phase: Math.random() * Math.PI * 2,
              swayAmp: 0.25 + Math.random() * 0.55,
              hue: Math.random() < 0.78 ? 22 + Math.random() * 26 : 192 + Math.random() * 22
            };
          }
          if (mode === 'snow') {
            const isCrystal = Math.random() < 0.32;
            return {
              x: Math.random() * w,
              y: randomY ? Math.random() * h : -20 - Math.random() * 50,
              vx: (Math.random() - 0.5) * 0.4,
              vy: isCrystal ? 0.65 + Math.random() * 0.85 : 0.45 + Math.random() * 1.15,
              size: isCrystal ? 4.2 + Math.random() * 3.8 : 1.6 + Math.random() * 3.2,
              alpha: isCrystal ? 0.55 + Math.random() * 0.35 : 0.25 + Math.random() * 0.45,
              isCrystal,
              angle: Math.random() * Math.PI * 2,
              spin: (Math.random() - 0.5) * 0.025,
              phase: Math.random() * Math.PI * 2
            };
          }
          if (mode === 'petals') {
            return {
              x: Math.random() * w,
              y: randomY ? Math.random() * h : -24 - Math.random() * 50,
              vx: 0.45 + Math.random() * 0.75,
              vy: 0.85 + Math.random() * 1.15,
              size: 4.5 + Math.random() * 4.5,
              alpha: 0.45 + Math.random() * 0.4,
              angle: Math.random() * Math.PI * 2,
              spin: (Math.random() - 0.5) * 0.035,
              flip: Math.random() * Math.PI * 2,
              phase: Math.random() * Math.PI * 2
            };
          }
          return {
            x: Math.random() * w,
            y: Math.random() * h,
            vx: (Math.random() - 0.5) * 0.5,
            vy: (Math.random() - 0.5) * 0.45,
            size: 1.8 + Math.random() * 2.6,
            alpha: 0.35 + Math.random() * 0.65,
            phase: Math.random() * Math.PI * 2,
            hue: Math.random() < 0.55 ? 188 : 158
          };
        };

        const resetParticles = (mode) => {
          particles.length = 0;
          const count = mode === 'snow' ? 38 : mode === 'sparks' ? 36 : mode === 'petals' ? 24 : 26;
          for (let i = 0; i < count; i++) {
            particles.push(createParticle(mode, true));
          }
        };

        resizeCanvas();
        resetParticles(activeEffect);
        window.addEventListener('resize', resizeCanvas);

        let lastFxTs = 0;
        const renderFrame = (now = 0) => {
          _particleRaf = 0;
          if (document.hidden || nowPlayingModal.classList.contains('translate-y-full')) return;
          const mode = state.diy.playerEffect || 'off';
          if (mode !== activeEffect) {
            activeEffect = mode;
            resetParticles(mode);
          }
          if (mode === 'off' || !state.isPlaying) {
            return;
          }
          _particleRaf = requestAnimationFrame(renderFrame);
          if (now - lastFxTs < 33) return;
          lastFxTs = now;
          if (!width || !height) resizeCanvas();
          ctx.clearRect(0, 0, width, height);

          for (let i = 0; i < particles.length; i++) {
            const p = particles[i];
            p.phase += 0.032;

            if (mode === 'sparks') {
              const driftX = p.vx + Math.sin(p.phase * 1.2) * p.swayAmp;
              p.x += driftX;
              p.y += p.vy;
              const lifeAlpha = p.alpha * Math.max(0, Math.min(1, p.y / (height * 0.85)));
              const flicker = 0.72 + 0.28 * Math.sin(p.phase * 3.8);
              const finalAlpha = lifeAlpha * flicker;

              ctx.save();
              ctx.globalAlpha = finalAlpha;
              if (!p.isBokeh) {
                ctx.strokeStyle = `hsla(${p.hue}, 98%, 70%, ${finalAlpha * 0.65})`;
                ctx.lineWidth = p.size * 0.9;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(p.x - driftX * 4.5, p.y - p.vy * 5.2);
                ctx.stroke();
              }
              const glowR = p.size * (p.isBokeh ? 3.8 : 3.0);
              const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowR);
              grad.addColorStop(0, '#ffffff');
              grad.addColorStop(0.32, `hsla(${p.hue}, 98%, 68%, 0.92)`);
              grad.addColorStop(1, `hsla(${p.hue}, 98%, 55%, 0)`);
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(p.x, p.y, glowR, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();

              if (p.y < -25 || p.x < -30 || p.x > width + 30) {
                particles[i] = createParticle('sparks', false);
              }
            } else if (mode === 'snow') {
              p.x += p.vx + Math.sin(p.phase * 0.75) * 0.48;
              p.y += p.vy;
              p.angle += p.spin;
              ctx.save();
              ctx.globalAlpha = p.alpha;
              if (p.isCrystal) {
                drawSnowflakeCrystal(p.x, p.y, p.size, p.angle);
              } else {
                const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 2.1);
                grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
                grad.addColorStop(0.55, 'rgba(224, 242, 254, 0.45)');
                grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.size * 2.1, 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.restore();
              if (p.y > height + 25 || p.x < -25 || p.x > width + 25) {
                particles[i] = createParticle('snow', false);
              }
            } else if (mode === 'petals') {
              p.x += p.vx + Math.sin(p.phase * 0.9) * 0.55;
              p.y += p.vy;
              p.angle += p.spin;
              p.flip += 0.045;
              const scaleY = 0.45 + 0.55 * Math.abs(Math.cos(p.flip));
              ctx.save();
              ctx.translate(p.x, p.y);
              ctx.rotate(p.angle);
              ctx.scale(1, scaleY);
              ctx.globalAlpha = p.alpha;
              const grad = ctx.createLinearGradient(-p.size, -p.size, p.size, p.size);
              grad.addColorStop(0, 'rgba(255, 241, 242, 0.95)');
              grad.addColorStop(1, 'rgba(249, 168, 212, 0.75)');
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.moveTo(0, -p.size * 0.5);
              ctx.bezierCurveTo(p.size * 0.85, -p.size, p.size, p.size * 0.4, 0, p.size);
              ctx.bezierCurveTo(-p.size, p.size * 0.4, -p.size * 0.85, -p.size, 0, -p.size * 0.5);
              ctx.fill();
              ctx.restore();
              if (p.y > height + 25 || p.x > width + 30) {
                particles[i] = createParticle('petals', false);
                particles[i].x = Math.random() * width * 0.85;
              }
            } else {
              const dx = p.vx + Math.cos(p.phase * 0.7) * 0.36;
              const dy = p.vy + Math.sin(p.phase * 0.95) * 0.36;
              p.x += dx;
              p.y += dy;
              if (p.x < 0) p.x = width;
              if (p.x > width) p.x = 0;
              if (p.y < 0) p.y = height;
              if (p.y > height) p.y = 0;
              const pulse = 0.4 + 0.6 * Math.sin(p.phase * 1.65);
              ctx.save();
              ctx.globalAlpha = p.alpha * pulse;
              ctx.strokeStyle = `hsla(${p.hue}, 92%, 75%, 0.45)`;
              ctx.lineWidth = p.size * 0.7;
              ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(p.x, p.y);
              ctx.lineTo(p.x - dx * 7, p.y - dy * 7);
              ctx.stroke();
              const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 3.8);
              grad.addColorStop(0, '#ffffff');
              grad.addColorStop(0.38, `hsla(${p.hue}, 92%, 72%, 0.88)`);
              grad.addColorStop(1, `hsla(${p.hue}, 92%, 60%, 0)`);
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(p.x, p.y, p.size * 3.8, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }
        };
        _particleTick = renderFrame;
        updatePlayerEffectButtons();
      }

      // =========================================================================
      // APPLE MUSIC INTERACTIVE 3D COVER STAGE & SCRUBBING
      // =========================================================================
      function setupInteractiveCoverStage() {
        const stage = $('np-cover-3d-stage');
        const card = $('np-cover-3d-card');
        const glint = $('np-cover-glint');
        const hud = $('np-tap-hud');
        const hudText = $('np-tap-hud-text');
        const particles = $('np-tap-particles');

        let lastAngle = null;
        let isScratching = false;
        let gestureStartX = 0;
        let gestureStartY = 0;
        let lastTapTime = 0;
        let lastTouchEndMs = 0;
        let singleTapTimer = null;

        const getAngleFromCenter = (cx, cy) => {
          const rect = stage.getBoundingClientRect();
          const mx = rect.left + rect.width / 2;
          const my = rect.top + rect.height / 2;
          return (Math.atan2(cy - my, cx - mx) * 180) / Math.PI;
        };

        const apply3DTilt = (cx, cy) => {
          const rect = stage.getBoundingClientRect();
          const nx = Math.max(-1, Math.min(1, ((cx - rect.left) / rect.width - 0.5) * 2));
          const ny = Math.max(-1, Math.min(1, ((cy - rect.top) / rect.height - 0.5) * 2));
          card.style.transform = `rotateY(${(nx * 11).toFixed(2)}deg) rotateX(${(-ny * 11).toFixed(2)}deg) scale(1.02)`;
          glint.style.opacity = '1';
          glint.style.background = `radial-gradient(circle at ${Math.round((nx + 1) * 50)}% ${Math.round((ny + 1) * 50)}%, rgba(255,255,255,0.34) 0%, rgba(255,255,255,0.06) 38%, transparent 72%)`;
        };

        const reset3DTilt = () => {
          card.style.transform = 'rotateY(0deg) rotateX(0deg) scale(1)';
          glint.style.opacity = '0';
        };

        const flashCoverHud = (text) => {
          hudText.textContent = text;
          hud.classList.remove('opacity-0', 'scale-90');
          hud.classList.add('opacity-100', 'scale-100');
          clearTimeout(flashCoverHud._tid);
          flashCoverHud._tid = setTimeout(() => {
            hud.classList.remove('opacity-100', 'scale-100');
            hud.classList.add('opacity-0', 'scale-90');
          }, 780);
        };

        const spawnTapEffects = (cx, cy) => {
          const rect = stage.getBoundingClientRect();
          const x = cx - rect.left;
          const y = cy - rect.top;

          const ripple = document.createElement('span');
          ripple.className = 'tap-ripple-particle';
          ripple.style.left = `${x}px`;
          ripple.style.top = `${y}px`;
          particles.appendChild(ripple);
          setTimeout(() => ripple.remove(), 750);

          const notes = ['♪', '♫', '♬'];
          const note = document.createElement('span');
          note.className = 'tap-note-particle text-base font-bold text-white drop-shadow';
          note.textContent = notes[Math.floor(Math.random() * notes.length)];
          note.style.left = `${x}px`;
          note.style.top = `${y}px`;
          particles.appendChild(note);
          setTimeout(() => note.remove(), 900);
        };

        on(stage, 'mousemove', (e) => apply3DTilt(e.clientX, e.clientY));
        on(stage, 'mouseleave', reset3DTilt);

        on(stage, 'touchstart', (e) => {
          const t = e.touches[0];
          gestureStartX = t.clientX;
          gestureStartY = t.clientY;
          isScratching = false;
          window._npVinylScratching = false;
          if (state.diy.coverStyle === 'vinyl' || state.diy.coverStyle === 'disc') {
            lastAngle = getAngleFromCenter(t.clientX, t.clientY);
          }
          apply3DTilt(t.clientX, t.clientY);
        }, { passive: true });

        on(stage, 'touchmove', (e) => {
          const t = e.touches[0];
          apply3DTilt(t.clientX, t.clientY);

          if ((state.diy.coverStyle === 'vinyl' || state.diy.coverStyle === 'disc') && lastAngle !== null && Number.isFinite(audio.duration)) {
            const curAngle = getAngleFromCenter(t.clientX, t.clientY);
            let delta = curAngle - lastAngle;
            if (delta > 180) delta -= 360;
            if (delta < -180) delta += 360;
            if (Math.abs(delta) > 3) {
              isScratching = true;
              window._npVinylScratching = true;
              const seekDelta = (delta / 360) * 18;
              audio.currentTime = Math.max(0, Math.min(audio.duration, (audio.currentTime || 0) + seekDelta));
              flashCoverHud(`${seekDelta >= 0 ? '⏩' : '⏪'} ${formatTime(audio.currentTime)}`);
            }
            lastAngle = curAngle;
          }
        }, { passive: true });

        on(stage, 'touchend', (e) => {
          lastTouchEndMs = Date.now();
          reset3DTilt();
          const touch = e.changedTouches[0];
          const dx = touch.clientX - gestureStartX;
          const dy = touch.clientY - gestureStartY;

          if (isScratching) {
            isScratching = false;
            window._npVinylScratching = false;
            lastAngle = null;
            return;
          }

          if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
            const now = Date.now();
            if (now - lastTapTime < 280) {
              clearTimeout(singleTapTimer);
              lastTapTime = 0;
              togglePlayPause().then(() => {
                flashCoverHud(state.isPlaying ? '▶ 正在播放' : '❚❚ 已暂停');
              });
            } else {
              lastTapTime = now;
              singleTapTimer = setTimeout(() => {
                spawnTapEffects(touch.clientX, touch.clientY);
              }, 240);
            }
          }
        });

        on(stage, 'click', (e) => {
          if (Date.now() - lastTouchEndMs < 500) return;
          if (e.detail === 1) {
            spawnTapEffects(e.clientX, e.clientY);
          } else if (e.detail === 2) {
            togglePlayPause().then(() => {
              flashCoverHud(state.isPlaying ? '▶ 正在播放' : '❚❚ 已暂停');
            });
          }
        });

        on('np-rhythm-waves', () => {
          const order = ['bars', 'wave', 'pulse', 'off'];
          const names = { bars: '律动光条', wave: '流体声波', pulse: '极简脉冲', off: '关闭' };
          const curIdx = order.indexOf(state.diy.waveStyle || 'bars');
          const next = order[(curIdx + 1) % order.length];
          state.diy.waveStyle = next;
          if (next === 'off') window._showWaveOffHintPending = true;
          applyDiySettings();
          saveAppState();
          showToast(`律动波纹已切换为：${names[next]}`);
        });
      }

