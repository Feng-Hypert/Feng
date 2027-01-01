      // =========================================================================
      // ANDROID USB EXCLUSIVE MODE UI & DIAGNOSTICS CONTROLLER (Shared Lab & Public)
      // =========================================================================
      const UsbExclusiveUI = (() => {
        const RATE_OPTIONS = [
          { value: 0, label: '自适应（推荐）' },
          { value: 44100, label: '44.1 kHz' },
          { value: 48000, label: '48 kHz' },
          { value: 88200, label: '88.2 kHz' },
          { value: 96000, label: '96 kHz' },
          { value: 176400, label: '176.4 kHz' },
          { value: 192000, label: '192 kHz' },
          { value: 352800, label: '352.8 kHz' },
          { value: 384000, label: '384 kHz' }
        ];

        const VOL_MODE_LABELS = {
          auto: '自动（优先硬件）',
          hardware: 'DAC 硬件音量',
          digital: '纯数字音量'
        };

        let lastInfo = null;
        let lastDiagInfo = null;
        let lastSigKey = '';
        let pendingRenderWhenVisible = false;
        let bound = false;
        let sliderSendTimer = null;
        let isDraggingVolume = false;
        let isDraggingBalance = false;
        let isDraggingFg = false;
        let isDraggingBg = false;
        let autoRequestedDeviceId = -1;
        let preMuteVolumeStep = 150;

        const isAndroidUsbCapable = () => Boolean(typeof window.FengAndroidBridge?.getPlaybackSnapshot === 'function');

        const sendConfig = (patch) => {
          if (typeof postNativeAudioMessage === 'function') {
            postNativeAudioMessage({ action: 'setUsbConfig', ...patch });
          }
        };

        const sendConfigDebounced = (patch) => {
          if (sliderSendTimer) clearTimeout(sliderSendTimer);
          sliderSendTimer = setTimeout(() => {
            sliderSendTimer = null;
            sendConfig(patch);
          }, 45);
        };

        const setSwitchVisual = (btn, checked) => {
          if (!btn) return;
          const on = Boolean(checked);
          btn.setAttribute('aria-checked', String(on));
          btn.classList.toggle('is-on', on);
        };

        const formatVolumeReadout = (step) => {
          const clamped = Math.max(0, Math.min(300, Number(step) || 0));
          const pct = Math.round((clamped * 100) / 300);
          if (clamped === 0) return '0% · 静音';
          const db = clamped >= 300 ? 0 : -((300 - clamped) * 0.2);
          return `${pct}% · ${db.toFixed(1)} dB`;
        };

        const formatBalanceReadout = (db) => {
          const val = Math.round((Number(db) || 0) * 2) / 2;
          if (Math.abs(val) < 0.05) return '居中 · 0.0 dB';
          return val < 0 ? `偏左 ${Math.abs(val).toFixed(1)} dB` : `偏右 ${val.toFixed(1)} dB`;
        };

        const syncRangeFill = (input) => {
          if (!input) return;
          const min = Number(input.min || 0);
          const max = Number(input.max || 100);
          const val = Number(input.value || 0);
          const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
          const box = typeof input.closest === 'function' ? input.closest('.fluid-slider-box') : null;
          if (box && typeof box.querySelector === 'function') {
            const fill = box.querySelector('.fluid-slider-fill');
            const thumb = box.querySelector('.fluid-slider-thumb');
            if (fill) {
              if (input.dataset && input.dataset.centered === '1') {
                fill.style.left = `${Math.min(50, pct).toFixed(2)}%`;
                fill.style.width = `${Math.abs(pct - 50).toFixed(2)}%`;
              } else {
                fill.style.left = '0%';
                fill.style.width = `${pct.toFixed(2)}%`;
              }
            }
            if (thumb) thumb.style.left = `${pct.toFixed(2)}%`;
          }
          input.style.setProperty('--usb-range-pct', pct.toFixed(1) + '%');
        };

        const renderSampleRateOptions = (info) => {
          const sel = $('sel-usb-sample-rate');
          if (!sel) return;
          const supported = new Set(Array.isArray(info?.supportedRates) ? info.supportedRates.map(Number) : []);
          const currentVal = Number(info?.outputSampleRate || 0);
          const sig = `${currentVal}|${[...supported].sort((a, b) => a - b).join(',')}`;
          if (sel.dataset.sig === sig) return;
          sel.dataset.sig = sig;
          sel.innerHTML = RATE_OPTIONS.map((opt) => {
            const mark = opt.value > 0 && supported.size > 0
              ? (supported.has(opt.value) ? ' · 支持' : ' · 重采样')
              : '';
            const selected = opt.value === currentVal ? ' selected' : '';
            return `<option value="${opt.value}"${selected}>${escapeHtml(opt.label + mark)}</option>`;
          }).join('');
        };

        const renderDiagnostics = (info) => {
          const diag = info?.diagnostics;
          const envEl = $('usb-diag-env');
          const epEl = $('usb-diag-endpoints');
          const cntEl = $('usb-diag-counters');
          const logEl = $('usb-diag-logs');
          if (!envEl || !epEl || !cntEl || !logEl) return;

          if (!diag) {
            envEl.innerHTML = '<div class="text-xs text-white/55">点击右上角刷新获取实时诊断数据…</div>';
            return;
          }

          envEl.innerHTML = `
            <div class="grid grid-cols-2 gap-2 text-xs">
              <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">机型 / 系统</div><div class="text-white font-medium mt-0.5 truncate">${escapeHtml(diag.deviceModel || '-')} · API ${escapeHtml(String(diag.androidApi || '-'))}</div></div>
              <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">USB Host / JNI</div><div class="text-white font-medium mt-0.5">${diag.usbHostSupported ? 'Host 支持' : '无 Host'} · ${diag.jniLoaded ? 'SO 已加载' : 'SO 缺失'}</div></div>
              <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">UAC 协议 / 控制接口</div><div class="text-white font-medium mt-0.5">${escapeHtml(diag.uacVersion || '未解析')} · AC #${diag.acInterface ?? -1}</div></div>
              <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">硬件音量 FeatureUnit</div><div class="text-white font-medium mt-0.5 truncate">${diag.featureUnitId >= 0 ? 'FU #' + diag.featureUnitId : '未声明'} · ${info.hwVolSupported ? '可控' : '数字'}</div></div>
            </div>
            ${diag.jniError ? `<div class="mt-2 text-[11px] text-rose-300 break-all">JNI Error: ${escapeHtml(diag.jniError)}</div>` : ''}
          `;

          const alts = Array.isArray(diag.altSettings) ? diag.altSettings : [];
          epEl.innerHTML = alts.length
            ? alts.map((a) => `
                <div class="bg-white/5 rounded-xl p-2.5 text-[11px] space-y-1">
                  <div class="flex items-center justify-between text-white font-semibold">
                    <span>IF #${a.ifNum} Alt ${a.alt} · ${escapeHtml(a.ep)} (${escapeHtml(a.sync)})</span>
                    <span class="text-sky-300">${a.bits}-bit / ${a.subslot}B · ${a.ch}ch</span>
                  </div>
                  <div class="text-white/55">MPS ${a.mps} B · Feedback ${escapeHtml(a.fbEp || '-')}</div>
                  <div class="text-white/60 break-all">采样率：${escapeHtml(a.rates || '[]')}</div>
                </div>
              `).join('')
            : '<div class="text-xs text-white/50">未检测到已授权的 USB Audio PCM 端点</div>';

          cntEl.innerHTML = `
            <div class="grid grid-cols-3 gap-2 text-center">
              <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">当前 / 最低水位</div><div class="text-xs font-bold text-white mt-0.5">${Number(info.bufferMs || 0)} / ${Number(info.minBufferMs) >= 0 ? info.minBufferMs : '-'} ms</div></div>
              <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">ISO 包 / XRUN</div><div class="text-xs font-bold text-white mt-0.5">${Number(info.isoPackets || 0)} / ${Number(info.xruns || 0)}</div></div>
              <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">反馈时钟 / 错误码</div><div class="text-xs font-bold text-white mt-0.5">${Number(info.feedbackRateHz || 0) || '-'} / ${Number(info.lastErrno || 0)}</div></div>
            </div>
          `;

          const logs = Array.isArray(diag.logs) ? diag.logs : [];
          logEl.textContent = logs.length ? logs.join('\n') : '暂无后台诊断日志';
        };

        const buildDiagnosticReportText = () => {
          const info = lastInfo || {};
          const payload = {
            app: 'FENG MUSIC',
            exportedAt: new Date().toISOString(),
            status: info.status || '',
            device: info.device || '',
            usbId: info.usbId || '',
            linkState: info.linkState || '',
            actualOutput: info.actualOutput || '',
            fallbackReason: info.fallbackReason || '',
            formatSummary: info.formatSummary || '',
            depthSummary: info.depthSummary || '',
            sourceSummary: info.sourceSummary || '',
            streamSummary: info.streamSummary || '',
            dacEndpointSummary: info.dacEndpointSummary || '',
            volume: {
              step: info.volumeStep,
              percent: info.volumePercent,
              db: info.volumeDb,
              mode: info.volumeMode,
              effectiveMode: info.effectiveVolumeMode,
              hwVolSupported: info.hwVolSupported,
              hwVolState: info.hwVolState,
              smoothHandover: info.smoothVolumeHandover
            },
            buffer: {
              currentMs: info.bufferMs,
              minMs: info.minBufferMs,
              targetMs: info.targetBufferMs,
              fgBufferMs: info.fgBufferMs,
              bgBufferMs: info.bgBufferMs,
              isoPackets: info.isoPackets,
              xruns: info.xruns,
              feedbackRateHz: info.feedbackRateHz,
              lastErrno: info.lastErrno
            },
            compat: {
              outputSampleRate: info.outputSampleRate,
              balanceDb: info.balanceDb,
              safeVolGuard: info.safeVolGuard,
              safeVolMaxStep: info.safeVolMaxStep,
              dacProfileMatched: info.dacProfileMatched,
              bitPerfect: info.bitPerfect,
              bitDepthCompat: info.bitDepthCompat,
              channelCompat: info.channelCompat,
              tpdfDither: info.tpdfDither,
              delayLinkSetup: info.delayLinkSetup,
              usbAttachEntry: info.usbAttachEntry
            },
            diagnostics: info.diagnostics || null
          };
          return JSON.stringify(payload, null, 2);
        };

        const copyDiagnosticReport = async (toastMsg = '已复制 USB 独占诊断报告') => {
          const text = buildDiagnosticReportText();
          try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
              await navigator.clipboard.writeText(text);
              showToast(toastMsg);
              return true;
            }
          } catch {}
          try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
            showToast(toastMsg);
            return true;
          } catch {
            showToast('复制失败，请进入后台诊断页查看日志');
            return false;
          }
        };

        const render = (info) => {
          if (!info || typeof info !== 'object') return;
          lastInfo = info;
          if (info.diagnostics) lastDiagInfo = info;
          if (!info.connected || info.authorized) {
            autoRequestedDeviceId = -1;
          }

          if (typeof document !== 'undefined' && document.hidden) {
            pendingRenderWhenVisible = true;
            return;
          }

          const activeView = typeof state !== 'undefined' ? state.activeView : '';
          const onSettingsRow = activeView === 'diy' || activeView === 'settings-playback' || activeView === 'usb-exclusive';
          const onUsbPage = activeView === 'usb-exclusive';
          const onDiagPage = activeView === 'usb-diagnostics';

          // 1. Settings entry card (only touch when visible on settings/USB views)
          if (onSettingsRow) {
            const settingsBox = $('android-usb-settings');
            if (settingsBox) settingsBox.classList.remove('hidden');
            const settingsStatus = $('usb-output-status');
            const nextStatus = info.status || '等待连接';
            if (settingsStatus && settingsStatus.textContent !== nextStatus) settingsStatus.textContent = nextStatus;
            const settingsDetail = $('usb-output-detail');
            if (settingsDetail) {
              const nextDetail = [info.device, info.linkState || info.detail].filter(Boolean).join(' · ');
              if (settingsDetail.textContent !== nextDetail) settingsDetail.textContent = nextDetail;
            }
          }

          if (!onUsbPage && !onDiagPage) {
            pendingRenderWhenVisible = true;
            return;
          }

          if (onDiagPage) {
            pendingRenderWhenVisible = false;
            if (info.diagnostics) {
              renderDiagnostics(info);
            } else if (lastDiagInfo && lastDiagInfo.diagnostics) {
              // Update only live counters without wiping diagnostic environment/endpoint cards with empty placeholders
              const cntEl = $('usb-diag-counters');
              if (cntEl) {
                cntEl.innerHTML = `
                  <div class="grid grid-cols-3 gap-2 text-center">
                    <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">当前 / 最低水位</div><div class="text-xs font-bold text-white mt-0.5">${Number(info.bufferMs || 0)} / ${Number(info.minBufferMs) >= 0 ? info.minBufferMs : '-'} ms</div></div>
                    <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">ISO 包 / XRUN</div><div class="text-xs font-bold text-white mt-0.5">${Number(info.isoPackets || 0)} / ${Number(info.xruns || 0)}</div></div>
                    <div class="bg-white/5 rounded-xl p-2.5"><div class="text-[10px] text-white/45">反馈时钟 / 错误码</div><div class="text-xs font-bold text-white mt-0.5">${Number(info.feedbackRateHz || 0) || '-'} / ${Number(info.lastErrno || 0)}</div></div>
                  </div>
                `;
              }
            }
            return;
          }

          pendingRenderWhenVisible = false;

          // 2. Hero Device Card
          const dot = $('usb-card-status-dot');
          const statusTxt = $('usb-card-status-text');
          const linkDot = $('usb-link-dot');
          const linkTxt = $('usb-link-state');
          const isGreen = Boolean(info.active && info.playing);
          const isBlue = Boolean(info.connected && info.authorized && !isGreen);
          const dotClass = isGreen ? 'bg-emerald-400' : isBlue ? 'bg-sky-400' : 'bg-amber-400';
          if (dot) dot.className = `w-2 h-2 rounded-full ${dotClass} shrink-0`;
          if (statusTxt) statusTxt.textContent = info.status || '等待连接';
          const compactSt = $('usb-compact-status');
          if (compactSt) compactSt.textContent = info.status || '等待连接';
          if (linkDot) linkDot.className = `w-1.5 h-1.5 rounded-full ${info.active ? 'bg-emerald-400' : 'bg-amber-400'} shrink-0`;
          if (linkTxt) linkTxt.textContent = info.linkState || '未接管';

          const bpPill = $('usb-bitperfect-pill');
          if (bpPill) {
            bpPill.classList.remove('is-standby', 'is-bitperfect', 'is-dsp');
            if (!info.active) {
              bpPill.classList.add('is-standby');
              bpPill.textContent = '待机';
            } else if (info.bitPerfect) {
              bpPill.classList.add('is-bitperfect');
              bpPill.textContent = 'BIT-PERFECT';
            } else {
              bpPill.classList.add('is-dsp');
              bpPill.textContent = 'DSP 精调';
            }
          }

          const profBadge = $('usb-dac-profile-badge');
          if (profBadge) profBadge.classList.toggle('hidden', !(info.connected && info.dacProfileMatched));
          const profDesc = $('usb-dac-profile-desc');
          if (profDesc) {
            const cnt = Number(info.dacProfileCount) || 0;
            profDesc.textContent = info.connected && info.dacProfileMatched
              ? `已自动应用本机专属档案（已记忆 ${cnt} 台 DAC）`
              : (cnt > 0 ? `已记忆 ${cnt} 台 DAC，按 VID:PID 自动切换配置` : '按 VID:PID 自动保存每台 DAC 专属音量与格式');
          }
          const safeNotice = $('usb-safe-guard-notice');
          if (safeNotice) safeNotice.classList.toggle('hidden', !info.safeVolTriggered);

          const chainSrc = $('usb-chain-src');
          const chainDsp = $('usb-chain-dsp');
          const nodeSrc = $('usb-node-src');
          const nodeDsp = $('usb-node-dsp');
          const nodeIso = $('usb-node-iso');
          const nodeDac = $('usb-node-dac');
          if (chainSrc) chainSrc.textContent = info.active ? (info.srcCodec || 'PCM') : '待机';
          if (chainDsp) chainDsp.textContent = !info.active ? '待机' : (info.bitPerfect ? '源码直通' : (info.bitPerfectReason ? info.bitPerfectReason.slice(0, 6) : '处理中'));
          [nodeSrc, nodeDsp, nodeIso, nodeDac].forEach((el) => {
            if (!el) return;
            el.classList.toggle('is-active', Boolean(info.active && !info.bitPerfect));
            el.classList.toggle('is-bp', Boolean(info.active && info.bitPerfect));
          });

          const fgMsNow = Number(info.fgBufferMs) || 200;
          const bgMsNow = Number(info.bgBufferMs) || 1500;
          const srNow = Number(info.outputSampleRate) || 0;
          $('usb-preset-hifi')?.classList.toggle('is-active', srNow === 0 && fgMsNow === 200 && bgMsNow === 1500 && (info.volumeMode || 'auto') === 'auto');
          $('usb-preset-lowlat')?.classList.toggle('is-active', fgMsNow <= 100 && bgMsNow <= 700);
          $('usb-preset-stable')?.classList.toggle('is-active', fgMsNow >= 280 && bgMsNow >= 2200);

          const devName = $('usb-device-name');
          if (devName) devName.textContent = info.connected ? (info.device || 'USB DAC') : '未识别 USB 设备';
          const devSub = $('usb-device-sub');
          if (devSub) devSub.textContent = info.deviceSubtitle || '连接 DAC 后显示设备信息';

          const authBtn = $('btn-usb-authorize');
          if (authBtn) authBtn.classList.toggle('hidden', !(info.connected && !info.authorized));

          const mFmt = $('usb-metric-format');
          const mDep = $('usb-metric-depth');
          const mId = $('usb-metric-id');
          if (mFmt) mFmt.textContent = info.formatSummary || '待协商';
          if (mDep) mDep.textContent = info.depthSummary || '待协商';
          if (mId) mId.textContent = info.usbId || '等待连接';

          // 3. Transfer Watermark Card
          const tState = $('usb-transfer-state');
          if (tState) tState.textContent = info.transferState || '待机';
          const bufMs = Math.max(0, Number(info.bufferMs) || 0);
          const targetMs = Math.max(50, Number(info.targetBufferMs) || 200);
          const maxScaleMs = Math.max(targetMs * 1.4, bufMs, 250);
          const bufEl = $('usb-buf-ms');
          if (bufEl) bufEl.textContent = `${bufMs} ms`;
          const isoEl = $('usb-iso-count');
          if (isoEl) isoEl.textContent = `ISO ${Number(info.isoPackets) || 0}`;
          const fillEl = $('usb-buf-fill');
          if (fillEl) fillEl.style.width = `${Math.min(100, (bufMs / maxScaleMs) * 100).toFixed(1)}%`;
          const targetMark = $('usb-buf-target-mark');
          if (targetMark) targetMark.style.left = `${Math.min(96, (targetMs / maxScaleMs) * 100).toFixed(1)}%`;
          const targetHint = $('usb-buf-target-hint');
          if (targetHint) {
            targetHint.textContent = info.active
              ? `目标 ${targetMs} ms · XRUN ${Number(info.xruns) || 0}`
              : '播放时建立目标水位';
          }
          const minEl = $('usb-buf-min');
          if (minEl) {
            minEl.textContent = Number(info.minBufferMs) >= 0 ? `最低 ${info.minBufferMs} ms` : '最低 -';
          }

          // 4. Amber Route Warning Banner
          const warnBanner = $('usb-warning-banner');
          const warnTxt = $('usb-warning-text');
          if (warnBanner) warnBanner.classList.toggle('hidden', !info.showWarningBanner);
          if (warnTxt) warnTxt.textContent = info.warningText || '当前播放未使用 USB 独占模式，实际输出为 AudioTrack';

          // 5. Master Toggle & Output Format
          setSwitchVisual($('chk-usb-master'), info.enabled);
          renderSampleRateOptions(info);
          const sigEl = $('usb-signal-path');
          if (sigEl) {
            const sigKey = (info.active && info.sourceSummary)
              ? `1|${info.sourceSummary}|${info.streamSummary || ''}|${info.dacEndpointSummary || ''}`
              : '0';
            if (sigKey !== lastSigKey) {
              lastSigKey = sigKey;
              if (info.active && info.sourceSummary) {
                sigEl.innerHTML = `
                  <div class="space-y-1 text-[11px] text-white/75">
                    <div><span class="text-white/45">源文件：</span>${escapeHtml(info.sourceSummary)}</div>
                    <div><span class="text-white/45">播放流：</span>${escapeHtml(info.streamSummary || info.sourceSummary)}</div>
                    <div><span class="text-white/45">DAC 端点：</span>${escapeHtml(info.dacEndpointSummary || '-')}</div>
                  </div>`;
              } else {
                sigEl.textContent = 'USB 独占播放开始后显示源文件、播放流和 DAC 端点';
              }
            }
          }

          // 6. Volume, Balance & Safe Ceiling Controls
          const volStep = Number.isFinite(Number(info.volumeStep)) ? Number(info.volumeStep) : 150;
          if (volStep > 0) preMuteVolumeStep = volStep;
          const volRng = $('rng-usb-volume');
          const volRead = $('usb-vol-readout');
          const muteBtn = $('btn-usb-vol-mute');
          if (muteBtn) muteBtn.classList.toggle('is-muted', volStep === 0);
          if (!isDraggingVolume && volRng) {
            volRng.value = String(volStep);
            syncRangeFill(volRng);
          }
          if (!isDraggingVolume && volRead) volRead.textContent = formatVolumeReadout(volStep);

          const balDb = Number.isFinite(Number(info.balanceDb)) ? Number(info.balanceDb) : 0;
          const balRng = $('rng-usb-balance');
          const balVal = $('usb-balance-val');
          const balReset = $('btn-usb-balance-reset');
          if (!isDraggingBalance && balRng) {
            balRng.value = String(balDb);
            syncRangeFill(balRng);
          }
          if (!isDraggingBalance && balVal) balVal.textContent = formatBalanceReadout(balDb);
          if (balReset) balReset.classList.toggle('hidden', Math.abs(balDb) < 0.05);

          setSwitchVisual($('chk-usb-safe-vol'), info.safeVolGuard !== false);
          const safeMaxSel = $('sel-usb-safe-max');
          if (safeMaxSel && Number.isFinite(Number(info.safeVolMaxStep))) {
            const vStr = String(info.safeVolMaxStep);
            if ([...safeMaxSel.options || []].some((o) => o.value === vStr)) safeMaxSel.value = vStr;
          }

          const volModeSel = $('sel-usb-vol-mode');
          if (volModeSel && info.volumeMode && volModeSel.value !== info.volumeMode) {
            volModeSel.value = info.volumeMode;
          }
          const hwVolEl = $('usb-hw-vol-state');
          if (hwVolEl) {
            const effTag = info.effectiveVolumeMode === 'hybrid' ? ' · 混合微调'
              : info.effectiveVolumeMode === 'hardware' ? ' · 硬件直控' : '';
            hwVolEl.textContent = (info.hwVolState || '播放开始后检测') + (info.hwVolSupported ? effTag : '');
          }
          setSwitchVisual($('chk-usb-vol-smooth'), info.smoothVolumeHandover !== false);

          // 7. Foreground / Background Buffer Sliders
          const fgMs = Number(info.fgBufferMs) || 200;
          const bgMs = Number(info.bgBufferMs) || 1500;
          const fgRng = $('rng-usb-fg-buf');
          const bgRng = $('rng-usb-bg-buf');
          if (!isDraggingFg && fgRng) {
            fgRng.value = String(fgMs);
            syncRangeFill(fgRng);
            const fgVal = $('usb-fg-buf-val');
            if (fgVal) fgVal.textContent = `${fgMs} ms`;
          }
          if (!isDraggingBg && bgRng) {
            bgRng.value = String(bgMs);
            syncRangeFill(bgRng);
            const bgVal = $('usb-bg-buf-val');
            if (bgVal) bgVal.textContent = `${bgMs} ms`;
          }

          // 8. Five Compatibility Toggles
          setSwitchVisual($('chk-usb-bit-compat'), info.bitDepthCompat !== false);
          setSwitchVisual($('chk-usb-ch-compat'), info.channelCompat !== false);
          setSwitchVisual($('chk-usb-tpdf'), Boolean(info.tpdfDither));
          setSwitchVisual($('chk-usb-delay-link'), Boolean(info.delayLinkSetup));
          setSwitchVisual($('chk-usb-attach-entry'), Boolean(info.usbAttachEntry));

          // 9. Diagnostics View (only when fresh diagnostics payload explicitly arrives)
          if (info.diagnostics) {
            renderDiagnostics(info);
          }
        };

        const openPage = () => {
          if (typeof switchView === 'function') {
            switchView('usb-exclusive');
            return;
          }
          onViewOpened();
        };

        const openDiagnosticsPage = () => {
          if (typeof switchView === 'function') {
            switchView('usb-diagnostics');
            return;
          }
          onDiagnosticsOpened();
        };

        const onViewOpened = () => {
          if (lastInfo) render(lastInfo);
          if (!isAndroidUsbCapable() || typeof postNativeAudioMessage !== 'function') return;
          if (lastInfo?.connected && !lastInfo?.authorized) {
            const devId = Number.isFinite(Number(lastInfo.deviceId)) ? Number(lastInfo.deviceId) : 0;
            if (autoRequestedDeviceId !== devId) {
              autoRequestedDeviceId = devId;
              postNativeAudioMessage({ action: 'refreshUsbDevices', requestPermission: true });
              return;
            }
          }
          postNativeAudioMessage({ action: 'queryUsbOutput' });
        };

        const onDiagnosticsOpened = () => {
          if (lastDiagInfo) renderDiagnostics(lastDiagInfo);
          if (isAndroidUsbCapable() && typeof postNativeAudioMessage === 'function') {
            postNativeAudioMessage({ action: 'queryUsbDiagnostics' });
          }
        };

        const init = () => {
          if (bound) return;
          bound = true;

          window.__fengUsbOutput = (info) => render(info);
          if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', () => {
              if (!document.hidden && pendingRenderWhenVisible && lastInfo) {
                pendingRenderWhenVisible = false;
                render(lastInfo);
              }
            });
          }

          if (!isAndroidUsbCapable()) return;

          const settingsBox = $('android-usb-settings');
          if (settingsBox) settingsBox.classList.remove('hidden');

          on('btn-usb-exclusive', openPage);
          on('btn-usb-back', () => switchView('settings-playback', true));
          on('btn-usb-back-compact', () => switchView('settings-playback', true));
          on('btn-usb-scroll-top', () => {
            const sc = $('usb-exclusive-scroll');
            if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' });
          });
          on('btn-usb-diag-back', () => switchView('usb-exclusive', true));

          const usbScrollEl = $('usb-exclusive-scroll');
          if (usbScrollEl) {
            let usbScrollRaf = false;
            usbScrollEl.addEventListener('scroll', () => {
              if (usbScrollRaf) return;
              usbScrollRaf = true;
              requestAnimationFrame(() => {
                usbScrollRaf = false;
                const view = $('view-usb-exclusive');
                if (!view) return;
                if (usbScrollEl.scrollTop > 44) view.classList.add('is-scrolled');
                else if (usbScrollEl.scrollTop < 18) view.classList.remove('is-scrolled');
              });
            }, { passive: true });
          }

          // FENG One-Tap Acoustic Scene Presets
          on('usb-preset-hifi', () => {
            sendConfig({ outputSampleRate: 0, volumeMode: 'auto', fgBufferMs: 200, bgBufferMs: 1500, bitDepthCompat: true, channelCompat: true });
            showToast('已应用「发烧直通」预设');
          });
          on('usb-preset-lowlat', () => {
            sendConfig({ fgBufferMs: 80, bgBufferMs: 600 });
            showToast('已应用「超低延迟」缓冲预设');
          });
          on('usb-preset-stable', () => {
            sendConfig({ fgBufferMs: 300, bgBufferMs: 2400 });
            showToast('已应用「后台稳态」缓冲预设');
          });

          // Fine 0.2 dB volume nudges & Mute/Unmute toggle
          const nudgeVolume = (delta) => {
            const cur = Number.isFinite(Number(lastInfo?.volumeStep)) ? Number(lastInfo.volumeStep) : Number($('rng-usb-volume')?.value || 150);
            const next = Math.max(0, Math.min(300, cur + delta));
            if (next > 0) preMuteVolumeStep = next;
            if ($('rng-usb-volume')) {
              $('rng-usb-volume').value = String(next);
              syncRangeFill($('rng-usb-volume'));
            }
            if ($('usb-vol-readout')) $('usb-vol-readout').textContent = formatVolumeReadout(next);
            sendConfig({ volumeStep: next });
          };
          on('btn-usb-vol-down', () => nudgeVolume(-1));
          on('btn-usb-vol-up', () => nudgeVolume(1));
          on('btn-usb-vol-mute', () => {
            const cur = Number.isFinite(Number(lastInfo?.volumeStep)) ? Number(lastInfo.volumeStep) : Number($('rng-usb-volume')?.value || 150);
            if (cur > 0) {
              preMuteVolumeStep = cur;
              sendConfig({ volumeStep: 0 });
              showToast('USB 独占输出已静音');
            } else {
              const restore = Math.max(15, Math.min(300, preMuteVolumeStep || 120));
              sendConfig({ volumeStep: restore });
              showToast('已恢复 USB 独占音量');
            }
          });

          // L/R Channel Balance slider & reset
          const balRng = $('rng-usb-balance');
          if (balRng) {
            syncRangeFill(balRng);
            balRng.addEventListener('pointerdown', () => { isDraggingBalance = true; });
            const endBal = () => { isDraggingBalance = false; };
            balRng.addEventListener('pointerup', endBal);
            balRng.addEventListener('pointercancel', endBal);
            balRng.addEventListener('input', (e) => {
              const v = Math.max(-6, Math.min(6, Math.round(Number(e.target.value) * 2) / 2));
              syncRangeFill(e.target);
              if ($('usb-balance-val')) $('usb-balance-val').textContent = formatBalanceReadout(v);
              $('btn-usb-balance-reset')?.classList.toggle('hidden', Math.abs(v) < 0.05);
              sendConfigDebounced({ balanceDb: v });
            });
            balRng.addEventListener('change', (e) => {
              isDraggingBalance = false;
              const v = Math.max(-6, Math.min(6, Math.round(Number(e.target.value) * 2) / 2));
              syncRangeFill(e.target);
              sendConfig({ balanceDb: v });
            });
          }
          on('btn-usb-balance-reset', () => {
            if ($('rng-usb-balance')) {
              $('rng-usb-balance').value = '0';
              syncRangeFill($('rng-usb-balance'));
            }
            if ($('usb-balance-val')) $('usb-balance-val').textContent = formatBalanceReadout(0);
            $('btn-usb-balance-reset')?.classList.add('hidden');
            sendConfig({ balanceDb: 0 });
            showToast('左右声道已归中');
          });

          // Safe Volume Ceiling & Per-DAC Profile Reset
          on('chk-usb-safe-vol', () => {
            const next = !(lastInfo ? lastInfo.safeVolGuard !== false : true);
            setSwitchVisual($('chk-usb-safe-vol'), next);
            sendConfig({ safeVolGuard: next });
            showToast(next ? '已开启接入安全音量保护' : '已关闭接入安全音量保护');
          });
          $('sel-usb-safe-max')?.addEventListener('change', (e) => {
            const step = Math.max(60, Math.min(300, Number(e.target.value) || 150));
            sendConfig({ safeVolMaxStep: step });
            showToast(`安全音量上限已设为 ${Math.round((step * 100) / 300)}%`);
          });
          on('btn-usb-forget-profile', () => {
            sendConfig({ forgetDacProfile: true });
            showToast('已清除当前 DAC 专属记忆档案');
          });

          on('btn-usb-refresh', () => {
            const btn = $('btn-usb-refresh');
            if (btn) {
              btn.classList.add('animate-spin');
              setTimeout(() => btn.classList.remove('animate-spin'), 600);
            }
            postNativeAudioMessage({ action: 'refreshUsbDevices', requestPermission: true });
          });

          on('btn-usb-authorize', () => {
            autoRequestedDeviceId = Number.isFinite(Number(lastInfo?.deviceId)) ? Number(lastInfo.deviceId) : 0;
            postNativeAudioMessage({ action: 'refreshUsbDevices', requestPermission: true });
            if (typeof showToast === 'function') showToast('正在请求 USB DAC 访问授权…');
          });

          on('chk-usb-master', () => {
            const curOn = Boolean(lastInfo?.enabled);
            if (!curOn) {
              const ok = window.confirm(
                '开启 USB 独占模式？\n\n开启后将通过用户态等时传输直连 USB DAC，绕过 Android 系统混音与媒体音量。\n请先确认「USB 专属高精度音量」处于安全档位（默认 50% / -30 dB）或调低耳放旋钮。'
              );
              if (!ok) return;
            }
            setSwitchVisual($('chk-usb-master'), !curOn);
            sendConfig({ enabled: !curOn });
          });

          $('sel-usb-sample-rate')?.addEventListener('change', (e) => {
            const sr = Math.max(0, Number(e.target.value) || 0);
            sendConfig({ outputSampleRate: sr });
            showToast(sr === 0 ? '输出采样率已设为自适应' : `输出采样率已设为 ${(sr / 1000).toFixed(sr % 1000 ? 1 : 0)} kHz`);
          });

          const volRng = $('rng-usb-volume');
          if (volRng) {
            syncRangeFill(volRng);
            volRng.addEventListener('pointerdown', () => { isDraggingVolume = true; });
            const endVolDrag = () => { isDraggingVolume = false; };
            volRng.addEventListener('pointerup', endVolDrag);
            volRng.addEventListener('pointercancel', endVolDrag);
            volRng.addEventListener('input', (e) => {
              const step = Math.max(0, Math.min(300, Number(e.target.value) || 0));
              syncRangeFill(e.target);
              const r = $('usb-vol-readout');
              if (r) r.textContent = formatVolumeReadout(step);
              sendConfigDebounced({ volumeStep: step });
            });
            volRng.addEventListener('change', (e) => {
              isDraggingVolume = false;
              const step = Math.max(0, Math.min(300, Number(e.target.value) || 0));
              sendConfig({ volumeStep: step });
            });
          }

          $('sel-usb-vol-mode')?.addEventListener('change', (e) => {
            const mode = e.target.value;
            sendConfig({ volumeMode: mode });
            showToast(`音量控制模式：${VOL_MODE_LABELS[mode] || mode}`);
          });

          on('chk-usb-vol-smooth', () => {
            const next = !(lastInfo ? lastInfo.smoothVolumeHandover !== false : true);
            setSwitchVisual($('chk-usb-vol-smooth'), next);
            sendConfig({ smoothVolumeHandover: next });
          });

          const fgRng = $('rng-usb-fg-buf');
          if (fgRng) {
            syncRangeFill(fgRng);
            fgRng.addEventListener('pointerdown', () => { isDraggingFg = true; });
            const endFg = () => { isDraggingFg = false; };
            fgRng.addEventListener('pointerup', endFg);
            fgRng.addEventListener('pointercancel', endFg);
            fgRng.addEventListener('input', (e) => {
              const ms = Math.max(50, Math.min(500, Number(e.target.value) || 200));
              syncRangeFill(e.target);
              const v = $('usb-fg-buf-val');
              if (v) v.textContent = `${ms} ms`;
              sendConfigDebounced({ fgBufferMs: ms });
            });
            fgRng.addEventListener('change', (e) => {
              isDraggingFg = false;
              sendConfig({ fgBufferMs: Math.max(50, Math.min(500, Number(e.target.value) || 200)) });
            });
          }

          const bgRng = $('rng-usb-bg-buf');
          if (bgRng) {
            syncRangeFill(bgRng);
            bgRng.addEventListener('pointerdown', () => { isDraggingBg = true; });
            const endBg = () => { isDraggingBg = false; };
            bgRng.addEventListener('pointerup', endBg);
            bgRng.addEventListener('pointercancel', endBg);
            bgRng.addEventListener('input', (e) => {
              const ms = Math.max(300, Math.min(3000, Number(e.target.value) || 1500));
              syncRangeFill(e.target);
              const v = $('usb-bg-buf-val');
              if (v) v.textContent = `${ms} ms`;
              sendConfigDebounced({ bgBufferMs: ms });
            });
            bgRng.addEventListener('change', (e) => {
              isDraggingBg = false;
              sendConfig({ bgBufferMs: Math.max(300, Math.min(3000, Number(e.target.value) || 1500)) });
            });
          }

          const bindToggle = (id, key, defaultVal) => {
            on(id, () => {
              const cur = lastInfo && key in lastInfo ? Boolean(lastInfo[key]) : defaultVal;
              const next = !cur;
              setSwitchVisual($(id), next);
              sendConfig({ [key]: next });
            });
          };
          bindToggle('chk-usb-bit-compat', 'bitDepthCompat', true);
          bindToggle('chk-usb-ch-compat', 'channelCompat', true);
          bindToggle('chk-usb-tpdf', 'tpdfDither', false);
          bindToggle('chk-usb-delay-link', 'delayLinkSetup', false);
          bindToggle('chk-usb-attach-entry', 'usbAttachEntry', false);

          on('btn-usb-open-diag', openDiagnosticsPage);
          on('btn-usb-diag-refresh', () => {
            postNativeAudioMessage({ action: 'queryUsbDiagnostics' });
            showToast('已刷新 USB 后台诊断数据');
          });
          on('btn-usb-diag-copy', () => copyDiagnosticReport('已复制完整 USB 诊断报告'));
          on('btn-usb-feedback', () => {
            postNativeAudioMessage({ action: 'queryUsbDiagnostics' });
            setTimeout(() => copyDiagnosticReport('已复制 USB 独占反馈诊断信息，可直接粘贴反馈'), 180);
          });

          postNativeAudioMessage({ action: 'queryUsbOutput' });
          document.addEventListener('visibilitychange', () => {
            if (!document.hidden) {
              postNativeAudioMessage({
                action: state.activeView === 'usb-diagnostics' ? 'queryUsbDiagnostics' : 'queryUsbOutput'
              });
            }
          });
        };

        return {
          init,
          openPage,
          openDiagnosticsPage,
          render,
          formatVolumeReadout,
          formatBalanceReadout,
          buildDiagnosticReportText,
          onViewOpened,
          onDiagnosticsOpened
        };
      })();
