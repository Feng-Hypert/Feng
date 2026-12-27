import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Pure-Java USB Audio Class 1.0 & 2.0 descriptor parser, format negotiator, and 300-step 0.2 dB volume calculator.
 * Intentionally free of Android runtime imports so it can be unit-tested directly on JDK 17 in CI.
 */
final class FengUsbDescriptorParser {
    static final int[] STANDARD_RATES = { 44100, 48000, 88200, 96000, 176400, 192000, 352800, 384000 };
    static final int MAX_VOLUME_STEP = 300;
    static final double STEP_DB = 0.2;

    static final class FeatureUnit {
        int unitId;
        int sourceId;
        int acInterfaceNumber;
        boolean hasMasterMute;
        boolean hasMasterVolume;
        boolean hasChannelMute;
        boolean hasChannelVolume;
        int channelCount;

        boolean supportsVolume() {
            return hasMasterVolume || hasChannelVolume;
        }
    }

    static final class AltSetting {
        int interfaceNumber;
        int altSetting;
        int terminalLink;
        boolean isPcm;
        int channels;
        int subslotBytes;
        int bitDepth;
        int outEpAddr;
        int outMaxPacketSize;
        int outInterval;
        int syncType; // 0=none, 1=async, 2=adaptive, 3=sync
        boolean uac1SamplingFreqCtrl;
        int feedbackEpAddr;
        int feedbackMaxPacketSize;
        int feedbackInterval;
        boolean continuousRates;
        int minRate;
        int maxRate;
        final List<Integer> discreteRates = new ArrayList<>();

        boolean supportsRate(int rate, int[] uac2ClockRates) {
            if (rate <= 0) return false;
            if (!discreteRates.isEmpty()) return discreteRates.contains(rate);
            if (continuousRates && minRate > 0 && maxRate >= minRate) {
                return rate >= minRate && rate <= maxRate;
            }
            if (uac2ClockRates != null && uac2ClockRates.length > 0) {
                for (int r : uac2ClockRates) {
                    if (r == rate) return true;
                }
                return false;
            }
            return false;
        }

        List<Integer> collectRates(int[] uac2ClockRates) {
            Set<Integer> out = new LinkedHashSet<>();
            if (!discreteRates.isEmpty()) {
                out.addAll(discreteRates);
            } else if (continuousRates && minRate > 0 && maxRate >= minRate) {
                for (int r : STANDARD_RATES) {
                    if (r >= minRate && r <= maxRate) out.add(r);
                }
                if (out.isEmpty()) {
                    out.add(minRate);
                    if (maxRate != minRate) out.add(maxRate);
                }
            } else if (uac2ClockRates != null && uac2ClockRates.length > 0) {
                for (int r : uac2ClockRates) {
                    if (r > 0) out.add(r);
                }
            }
            List<Integer> list = new ArrayList<>(out);
            Collections.sort(list);
            return list;
        }

        String syncLabel() {
            if (syncType == 1) return "ASYNC";
            if (syncType == 2) return "ADAPTIVE";
            if (syncType == 3) return "SYNC";
            return "NONE";
        }
    }

    static final class ParsedDevice {
        int uacVersion; // 0x0100 or 0x0200
        int acInterfaceNumber = -1;
        int primaryClockId = -1;
        final List<Integer> clockSourceIds = new ArrayList<>();
        final List<FeatureUnit> featureUnits = new ArrayList<>();
        final List<AltSetting> playbackAlts = new ArrayList<>();
        FeatureUnit playbackFeatureUnit;
        final Map<Integer, Integer> terminalClockMap = new HashMap<>();

        boolean isUac2() { return uacVersion >= 0x0200; }

        String uacLabel() {
            if (uacVersion >= 0x0200) return "UAC 2.0";
            if (uacVersion >= 0x0100) return "UAC 1.0";
            return "USB Audio";
        }

        List<Integer> allSupportedRates(int[] uac2ClockRates) {
            Set<Integer> rates = new LinkedHashSet<>();
            for (AltSetting alt : playbackAlts) {
                rates.addAll(alt.collectRates(uac2ClockRates));
            }
            List<Integer> sorted = new ArrayList<>(rates);
            Collections.sort(sorted);
            return sorted;
        }

        int resolveClockId(AltSetting alt) {
            if (alt != null && terminalClockMap.containsKey(alt.terminalLink)) {
                int cid = terminalClockMap.get(alt.terminalLink);
                if (cid > 0) return cid;
            }
            if (primaryClockId > 0) return primaryClockId;
            return clockSourceIds.isEmpty() ? -1 : clockSourceIds.get(0);
        }
    }

    static final class NegotiatedFormat {
        boolean ok;
        String reason = "";
        AltSetting alt;
        int sampleRate;
        int bitDepth;
        int subslotBytes;
        int channels;
        int packetPeriodUs;
        boolean highSpeed;
        boolean tpdfRecommended;
    }

    static final class VolumeSplit {
        int step;
        int percent;
        double targetDb;
        double hwDb;
        int hwQ88;
        boolean hwMute;
        double digitalDb;
        float digitalLinear;
        String effectiveMode; // "hardware" | "digital" | "hybrid"
    }

    private FengUsbDescriptorParser() {}

    private static int u8(byte[] d, int off) {
        return off >= 0 && off < d.length ? (d[off] & 0xFF) : 0;
    }

    private static int u16(byte[] d, int off) {
        return u8(d, off) | (u8(d, off + 1) << 8);
    }

    private static int u24(byte[] d, int off) {
        return u8(d, off) | (u8(d, off + 1) << 8) | (u8(d, off + 2) << 16);
    }

    private static long u32(byte[] d, int off) {
        return ((long) u8(d, off)) |
               (((long) u8(d, off + 1)) << 8) |
               (((long) u8(d, off + 2)) << 16) |
               (((long) u8(d, off + 3)) << 24);
    }

    static ParsedDevice parse(byte[] raw) {
        if (raw == null || raw.length < 4) return new ParsedDevice();

        // Isolate multi-configuration descriptors (e.g. dual UAC 1.0 + UAC 2.0 DACs) so interfaces & units never mix
        List<int[]> configRanges = new ArrayList<>();
        int scan = 0;
        while (scan + 2 <= raw.length) {
            int len = u8(raw, scan);
            int type = u8(raw, scan + 1);
            if (len < 2 || scan + len > raw.length) break;
            if (type == 0x02 && len >= 9) { // CONFIGURATION
                int totalLen = u16(raw, scan + 2);
                int cfgEnd = (totalLen >= len && scan + totalLen <= raw.length) ? (scan + totalLen) : raw.length;
                configRanges.add(new int[] { scan + len, cfgEnd });
                scan = cfgEnd;
                continue;
            }
            scan += len;
        }
        if (configRanges.isEmpty()) {
            return parseRange(raw, 0, raw.length);
        }
        ParsedDevice best = null;
        for (int[] range : configRanges) {
            ParsedDevice cand = parseRange(raw, range[0], range[1]);
            if (cand.playbackAlts.isEmpty()) continue;
            if (best == null || (cand.isUac2() && !best.isUac2())) {
                best = cand;
            }
        }
        return best != null ? best : parseRange(raw, configRanges.get(0)[0], configRanges.get(0)[1]);
    }

    private static ParsedDevice parseRange(byte[] raw, int startOff, int endOff) {
        ParsedDevice dev = new ParsedDevice();
        if (raw == null || startOff < 0 || endOff > raw.length || endOff - startOff < 2) return dev;

        int curIfClass = -1;
        int curIfSubClass = -1;
        int curIfProtocol = 0;
        int curIfNum = -1;
        int curAltNum = 0;
        AltSetting currentAlt = null;

        Map<Integer, Integer> outputTermSource = new HashMap<>();
        List<Integer> playbackOutputTermIds = new ArrayList<>();
        Map<Integer, Integer> inputTermType = new HashMap<>();
        Map<Integer, Integer> clockSelectorFirstPin = new HashMap<>();

        int off = startOff;
        while (off + 2 <= endOff) {
            int len = u8(raw, off);
            int type = u8(raw, off + 1);
            if (len < 2 || off + len > endOff) break;

            if (type == 0x04 && len >= 9) { // INTERFACE
                if (currentAlt != null && currentAlt.isPcm && currentAlt.outEpAddr > 0 && currentAlt.channels > 0 && currentAlt.subslotBytes > 0) {
                    dev.playbackAlts.add(currentAlt);
                }
                currentAlt = null;
                curIfNum = u8(raw, off + 2);
                curAltNum = u8(raw, off + 3);
                curIfClass = u8(raw, off + 5);
                curIfSubClass = u8(raw, off + 6);
                curIfProtocol = u8(raw, off + 7);
                if (curIfClass == 0x01 && curIfSubClass == 0x01) {
                    if (dev.acInterfaceNumber < 0) dev.acInterfaceNumber = curIfNum;
                    if (curIfProtocol == 0x20 && dev.uacVersion < 0x0200) dev.uacVersion = 0x0200;
                } else if (curIfClass == 0x01 && curIfSubClass == 0x02 && curAltNum > 0) {
                    currentAlt = new AltSetting();
                    currentAlt.interfaceNumber = curIfNum;
                    currentAlt.altSetting = curAltNum;
                }
            } else if (type == 0x24 && curIfClass == 0x01 && len >= 3) { // CS_INTERFACE
                int subtype = u8(raw, off + 2);
                if (curIfSubClass == 0x01) { // AudioControl
                    if (subtype == 0x01 && len >= 5) { // HEADER
                        int bcd = u16(raw, off + 3);
                        if (bcd > dev.uacVersion) dev.uacVersion = bcd;
                    } else if (subtype == 0x0A && len >= 8) { // UAC2 CLOCK_SOURCE
                        int cid = u8(raw, off + 3);
                        if (!dev.clockSourceIds.contains(cid)) dev.clockSourceIds.add(cid);
                        if (dev.primaryClockId < 0) dev.primaryClockId = cid;
                    } else if (subtype == 0x0B && len >= 6) { // UAC2 CLOCK_SELECTOR
                        int selId = u8(raw, off + 3);
                        int nrPins = u8(raw, off + 4);
                        if (nrPins >= 1 && len >= 6) clockSelectorFirstPin.put(selId, u8(raw, off + 5));
                    } else if (subtype == 0x02 && len >= 8) { // INPUT_TERMINAL
                        int tid = u8(raw, off + 3);
                        int tType = u16(raw, off + 4);
                        inputTermType.put(tid, tType);
                        if (dev.isUac2() && len >= 8) {
                            int clk = u8(raw, off + 7);
                            if (clk > 0) dev.terminalClockMap.put(tid, clk);
                        }
                    } else if (subtype == 0x03 && len >= 8) { // OUTPUT_TERMINAL
                        int tid = u8(raw, off + 3);
                        int tType = u16(raw, off + 4);
                        int srcId = u8(raw, off + 7);
                        outputTermSource.put(tid, srcId);
                        if (tType >= 0x0300 && tType < 0x0400) playbackOutputTermIds.add(tid);
                        if (dev.isUac2() && len >= 9) {
                            int clk = u8(raw, off + 8);
                            if (clk > 0) dev.terminalClockMap.put(tid, clk);
                        }
                    } else if (subtype == 0x06 && len >= 7) { // FEATURE_UNIT
                        FeatureUnit fu = new FeatureUnit();
                        fu.unitId = u8(raw, off + 3);
                        fu.sourceId = u8(raw, off + 4);
                        fu.acInterfaceNumber = curIfNum;
                        if (dev.isUac2()) {
                            // UAC2: bmaControls[i] are 4 bytes each starting at off + 5, trailing iFeature is 1 byte
                            int ctrlCount = Math.max(0, (len - 6) / 4);
                            fu.channelCount = Math.max(0, ctrlCount - 1);
                            if (ctrlCount >= 1) {
                                long master = u32(raw, off + 5);
                                fu.hasMasterMute = (master & 0x03L) == 0x03L;
                                fu.hasMasterVolume = ((master >> 2) & 0x03L) == 0x03L;
                            }
                            for (int ch = 1; ch < ctrlCount; ch++) {
                                long chCtrl = u32(raw, off + 5 + ch * 4);
                                if ((chCtrl & 0x03L) == 0x03L) fu.hasChannelMute = true;
                                if (((chCtrl >> 2) & 0x03L) == 0x03L) fu.hasChannelVolume = true;
                            }
                        } else {
                            // UAC1: bControlSize at off + 5, bmaControls[i] starting at off + 6, trailing iFeature is 1 byte
                            int cSize = u8(raw, off + 5);
                            if (cSize >= 1 && cSize <= 4 && len >= 6 + cSize) {
                                int ctrlCount = Math.max(0, (len - 7) / cSize);
                                fu.channelCount = Math.max(0, ctrlCount - 1);
                                if (ctrlCount >= 1) {
                                    int master = u8(raw, off + 6);
                                    fu.hasMasterMute = (master & 0x01) != 0;
                                    fu.hasMasterVolume = (master & 0x02) != 0;
                                }
                                for (int ch = 1; ch < ctrlCount; ch++) {
                                    int chCtrl = u8(raw, off + 6 + ch * cSize);
                                    if ((chCtrl & 0x01) != 0) fu.hasChannelMute = true;
                                    if ((chCtrl & 0x02) != 0) fu.hasChannelVolume = true;
                                }
                            }
                        }
                        dev.featureUnits.add(fu);
                    }
                } else if (curIfSubClass == 0x02 && currentAlt != null) { // AudioStreaming
                    if (subtype == 0x01) { // AS_GENERAL
                        if (dev.isUac2() && len >= 16) {
                            currentAlt.terminalLink = u8(raw, off + 3);
                            int fmtType = u8(raw, off + 5);
                            long bmFormats = u32(raw, off + 6);
                            currentAlt.isPcm = (fmtType == 1) && ((bmFormats & 0x01L) != 0L);
                            currentAlt.channels = u8(raw, off + 10);
                        } else if (!dev.isUac2() && len >= 7) {
                            currentAlt.terminalLink = u8(raw, off + 3);
                            int fmtTag = u16(raw, off + 5);
                            currentAlt.isPcm = (fmtTag == 0x0001);
                        }
                    } else if (subtype == 0x02 && len >= 6) { // FORMAT_TYPE
                        int fmtType = u8(raw, off + 3);
                        if (fmtType == 1) { // FORMAT_TYPE_I
                            if (dev.isUac2() && len >= 6) {
                                currentAlt.subslotBytes = u8(raw, off + 4);
                                currentAlt.bitDepth = u8(raw, off + 5);
                            } else if (!dev.isUac2() && len >= 11) {
                                currentAlt.channels = u8(raw, off + 4);
                                currentAlt.subslotBytes = u8(raw, off + 5);
                                currentAlt.bitDepth = u8(raw, off + 6);
                                int samType = u8(raw, off + 7);
                                if (samType == 0 && len >= 14) {
                                    currentAlt.continuousRates = true;
                                    currentAlt.minRate = u24(raw, off + 8);
                                    currentAlt.maxRate = u24(raw, off + 11);
                                } else if (samType > 0) {
                                    for (int i = 0; i < samType && off + 8 + i * 3 + 3 <= off + len; i++) {
                                        int sr = u24(raw, off + 8 + i * 3);
                                        if (sr > 0 && !currentAlt.discreteRates.contains(sr)) {
                                            currentAlt.discreteRates.add(sr);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            } else if (type == 0x05 && curIfClass == 0x01 && curIfSubClass == 0x02 && currentAlt != null && len >= 7) { // ENDPOINT
                int epAddr = u8(raw, off + 2);
                int attr = u8(raw, off + 3);
                int rawMps = u16(raw, off + 4);
                int interval = u8(raw, off + 6);
                int xferType = attr & 0x03;
                if (xferType == 0x01) { // Isochronous
                    boolean isIn = (epAddr & 0x80) != 0;
                    int decodedMps = (rawMps & 0x07FF) * (1 + ((rawMps >> 11) & 0x03));
                    if (!isIn) {
                        currentAlt.outEpAddr = epAddr;
                        currentAlt.outMaxPacketSize = decodedMps;
                        currentAlt.outInterval = interval;
                        currentAlt.syncType = (attr >> 2) & 0x03;
                    } else {
                        int usage = (attr >> 4) & 0x03;
                        if (usage == 1 || usage == 2 || currentAlt.feedbackEpAddr == 0) {
                            currentAlt.feedbackEpAddr = epAddr;
                            currentAlt.feedbackMaxPacketSize = decodedMps;
                            currentAlt.feedbackInterval = interval;
                        }
                    }
                }
            } else if (type == 0x25 && curIfClass == 0x01 && curIfSubClass == 0x02 && currentAlt != null && len >= 4) { // CS_ENDPOINT
                if (u8(raw, off + 2) == 0x01) {
                    currentAlt.uac1SamplingFreqCtrl = (u8(raw, off + 3) & 0x01) != 0;
                }
            }
            off += len;
        }

        if (currentAlt != null && currentAlt.isPcm && currentAlt.outEpAddr > 0 && currentAlt.channels > 0 && currentAlt.subslotBytes > 0) {
            dev.playbackAlts.add(currentAlt);
        }

        // Resolve UAC2 Clock Selectors -> underlying Clock Source IDs
        for (Map.Entry<Integer, Integer> entry : new ArrayList<>(dev.terminalClockMap.entrySet())) {
            int cid = entry.getValue();
            if (!dev.clockSourceIds.contains(cid) && clockSelectorFirstPin.containsKey(cid)) {
                dev.terminalClockMap.put(entry.getKey(), clockSelectorFirstPin.get(cid));
            }
        }

        // Prefer Feature Unit connected directly to a playback Output Terminal (Headphones/Speaker/Line Out)
        for (int outId : playbackOutputTermIds) {
            Integer srcId = outputTermSource.get(outId);
            if (srcId == null) continue;
            for (FeatureUnit fu : dev.featureUnits) {
                if (fu.unitId == srcId && fu.supportsVolume()) {
                    dev.playbackFeatureUnit = fu;
                    break;
                }
            }
            if (dev.playbackFeatureUnit != null) break;
        }
        // Fallback: Feature Unit fed by a USB Streaming Input Terminal (0x0101)
        if (dev.playbackFeatureUnit == null) {
            for (FeatureUnit fu : dev.featureUnits) {
                Integer inType = inputTermType.get(fu.sourceId);
                if (inType != null && inType == 0x0101 && fu.supportsVolume()) {
                    dev.playbackFeatureUnit = fu;
                    break;
                }
            }
        }
        if (dev.playbackFeatureUnit == null) {
            for (FeatureUnit fu : dev.featureUnits) {
                if (fu.supportsVolume()) {
                    dev.playbackFeatureUnit = fu;
                    break;
                }
            }
        }
        return dev;
    }

    static int[] parseUac2ClockRanges(byte[] rangeBuf) {
        if (rangeBuf == null || rangeBuf.length < 2) return new int[0];
        int numSubRanges = u16(rangeBuf, 0);
        Set<Integer> rates = new LinkedHashSet<>();
        int off = 2;
        for (int i = 0; i < numSubRanges && off + 12 <= rangeBuf.length; i++, off += 12) {
            long minR = u32(rangeBuf, off);
            long maxR = u32(rangeBuf, off + 4);
            long resR = u32(rangeBuf, off + 8);
            if (minR <= 0 || maxR < minR || maxR > 1536000) continue;
            if (minR == maxR || resR == 0) {
                rates.add((int) minR);
            } else {
                for (int std : STANDARD_RATES) {
                    if (std >= minR && std <= maxR && ((std - minR) % resR == 0)) {
                        rates.add(std);
                    }
                }
                rates.add((int) minR);
                rates.add((int) maxR);
            }
        }
        int[] out = new int[rates.size()];
        int idx = 0;
        for (int r : rates) out[idx++] = r;
        Arrays.sort(out);
        return out;
    }

    static int pickTargetSampleRate(List<Integer> available, int sourceRate, int preferredRate) {
        if (available == null || available.isEmpty()) return 0;
        if (preferredRate > 0) {
            if (available.contains(preferredRate)) return preferredRate;
            int best = available.get(0);
            int bestDiff = Math.abs(best - preferredRate);
            for (int r : available) {
                int diff = Math.abs(r - preferredRate);
                if (diff < bestDiff) {
                    best = r;
                    bestDiff = diff;
                }
            }
            return best;
        }
        // Adaptive mode: exact match first, then same clock family (44.1k vs 48k), then nearest >= sourceRate
        if (sourceRate > 0 && available.contains(sourceRate)) return sourceRate;
        boolean src441Family = sourceRate > 0 && (sourceRate % 11025 == 0);
        int bestFamily = 0;
        for (int r : available) {
            boolean r441 = (r % 11025 == 0);
            if (r441 == src441Family && r >= sourceRate && r <= 192000) {
                if (bestFamily == 0 || r < bestFamily) bestFamily = r;
            }
        }
        if (bestFamily > 0) return bestFamily;
        for (int r : available) {
            if (r >= sourceRate && r <= 192000) return r;
        }
        int best = available.get(0);
        for (int r : available) {
            if (r <= 192000 && r > best) best = r;
        }
        return best;
    }

    static NegotiatedFormat negotiate(
            ParsedDevice dev, int srcRate, int srcBitDepth, int srcChannels,
            int preferredRate, boolean bitDepthCompat, boolean channelCompat, int[] uac2ClockRates) {
        NegotiatedFormat res = new NegotiatedFormat();
        if (dev == null || dev.playbackAlts.isEmpty()) {
            res.reason = "未在 USB 设备描述符中找到 PCM 音频输出端点";
            return res;
        }
        int wantBits = srcBitDepth > 0 ? srcBitDepth : 16;
        int wantCh = srcChannels > 0 ? srcChannels : 2;
        int wantRate = srcRate > 0 ? srcRate : 48000;

        AltSetting bestAlt = null;
        int bestRate = 0;
        int bestScore = Integer.MIN_VALUE;

        for (AltSetting alt : dev.playbackAlts) {
            if (alt.channels < 1 || alt.channels > 32) continue;
            if (alt.subslotBytes < 2 || alt.subslotBytes > 4) continue;
            if (alt.bitDepth < 8 || alt.bitDepth > 32 || alt.bitDepth > alt.subslotBytes * 8) continue;
            if (alt.outEpAddr <= 0 || (alt.outEpAddr & 0x80) != 0) continue;
            int frameBytes = alt.channels * alt.subslotBytes;
            if (alt.outMaxPacketSize < frameBytes || alt.outMaxPacketSize > 65536) continue;
            if (alt.channels != wantCh && !channelCompat) continue;
            if (alt.bitDepth != wantBits && !bitDepthCompat) continue;
            List<Integer> rates = alt.collectRates(uac2ClockRates);
            if (rates.isEmpty()) continue;
            int chosenRate = pickTargetSampleRate(rates, wantRate, preferredRate);
            if (chosenRate <= 0) continue;

            // Validate maxPacketSize can carry chosenRate * channels * subslotBytes
            boolean hs = dev.isUac2() || alt.outMaxPacketSize > 1023;
            int periodUs = hs ? (125 << Math.max(0, Math.min(3, Math.max(1, alt.outInterval) - 1))) : 1000;
            double pktsPerSec = 1000000.0 / periodUs;
            int neededMps = (int) Math.ceil((chosenRate / pktsPerSec) + 2.0) * alt.channels * alt.subslotBytes;
            if (alt.outMaxPacketSize > 0 && neededMps > alt.outMaxPacketSize + alt.channels * alt.subslotBytes * 2) {
                continue;
            }

            int score = 0;
            if (preferredRate > 0 && chosenRate == preferredRate) score += 1000;
            else if (preferredRate == 0 && chosenRate == wantRate) score += 1000;
            else if (chosenRate >= wantRate) score += 400;

            if (alt.channels == wantCh) score += 500;
            else if (alt.channels == 2) score += 200;

            if (alt.bitDepth == wantBits) score += 400;
            else if (alt.bitDepth > wantBits) score += 320 - (alt.bitDepth - wantBits); // lossless zero-pad beats down-convert
            else score += 100 + alt.bitDepth;

            if (alt.feedbackEpAddr > 0) score += 60; // prefer async feedback endpoint
            if (alt.syncType == 1) score += 30;

            if (score > bestScore) {
                bestScore = score;
                bestAlt = alt;
                bestRate = chosenRate;
            }
        }

        if (bestAlt == null) {
            if (!bitDepthCompat) res.reason = "DAC 不支持当前音源位深（" + wantBits + "-bit），可开启「位深兼容」";
            else if (!channelCompat) res.reason = "DAC 不支持当前声道数（" + wantCh + "ch），可开启「声道兼容」";
            else res.reason = "未找到与当前音源兼容的 DAC 等时传输配置";
            return res;
        }

        boolean hs = dev.isUac2() || bestAlt.outMaxPacketSize > 1023;
        int periodUs = hs ? (125 << Math.max(0, Math.min(3, Math.max(1, bestAlt.outInterval) - 1))) : 1000;

        res.ok = true;
        res.alt = bestAlt;
        res.sampleRate = bestRate;
        res.bitDepth = bestAlt.bitDepth;
        res.subslotBytes = bestAlt.subslotBytes;
        res.channels = bestAlt.channels;
        res.packetPeriodUs = periodUs;
        res.highSpeed = hs;
        res.tpdfRecommended = wantBits > 16 && bestAlt.bitDepth <= 16;
        return res;
    }

    static double stepToDb(int step) {
        int clamped = Math.max(0, Math.min(MAX_VOLUME_STEP, step));
        return -((MAX_VOLUME_STEP - clamped) * STEP_DB);
    }

    static float dbToLinear(double db) {
        if (db <= -59.99) return 0.0f;
        return (float) Math.min(1.0, Math.max(0.0, Math.pow(10.0, db / 20.0)));
    }

    static int dbToQ88(double db) {
        return (int) Math.round(db * 256.0);
    }

    static double q88ToDb(int rawSigned16) {
        return rawSigned16 / 256.0;
    }

    /**
     * Maps the 300-step (0.2 dB/step) USB exclusive volume onto DAC hardware volume and/or digital DSP gain,
     * preserving continuous perceived loudness when smoothHandover is enabled.
     */
    static VolumeSplit computeVolumeSplit(
            int step, String mode, boolean smoothHandover,
            boolean hwSupported, double hwMinDb, double hwMaxDb, double hwResDb) {
        VolumeSplit out = new VolumeSplit();
        int clamped = Math.max(0, Math.min(MAX_VOLUME_STEP, step));
        out.step = clamped;
        out.percent = (int) Math.round((clamped * 100.0) / MAX_VOLUME_STEP);
        out.targetDb = stepToDb(clamped);

        String normMode = "hardware".equals(mode) || "digital".equals(mode) ? mode : "auto";
        boolean useHw = hwSupported && hwMaxDb > hwMinDb && !"digital".equals(normMode);

        if (clamped == 0) {
            out.hwMute = useHw;
            out.hwDb = useHw ? hwMinDb : Math.min(0.0, hwMaxDb);
            out.hwQ88 = dbToQ88(out.hwDb);
            out.digitalDb = -60.0;
            out.digitalLinear = 0.0f;
            out.effectiveMode = useHw ? "hardware" : "digital";
            return out;
        }

        if (!useHw) {
            // Digital mode: hold DAC hardware volume at 0 dB (or max if < 0 dB) and apply full attenuation in DSP
            out.hwMute = false;
            out.hwDb = hwSupported ? Math.min(0.0, hwMaxDb) : 0.0;
            out.hwQ88 = dbToQ88(out.hwDb);
            out.digitalDb = out.targetDb;
            out.digitalLinear = dbToLinear(out.digitalDb);
            out.effectiveMode = "digital";
            return out;
        }

        // Hardware or hybrid mode: quantize targetDb to DAC's supported [hwMinDb, min(0, hwMaxDb)] range & resolution
        double ceilingDb = Math.min(0.0, hwMaxDb);
        double clampedHw = Math.max(hwMinDb, Math.min(ceilingDb, out.targetDb));
        double quantizedHw = clampedHw;
        if (hwResDb > 0.01) {
            double stepsFromMin = Math.ceil((clampedHw - hwMinDb) / hwResDb);
            quantizedHw = Math.min(ceilingDb, hwMinDb + stepsFromMin * hwResDb);
        }
        out.hwMute = false;
        out.hwDb = quantizedHw;
        out.hwQ88 = dbToQ88(quantizedHw);

        double residualDb = out.targetDb - quantizedHw; // <= 0 dB when ceiling >= target
        if (smoothHandover && Math.abs(residualDb) > 0.02) {
            out.digitalDb = Math.min(0.0, residualDb);
            out.digitalLinear = dbToLinear(out.digitalDb);
            out.effectiveMode = "hybrid";
        } else {
            out.digitalDb = 0.0;
            out.digitalLinear = 1.0f;
            out.effectiveMode = "hardware";
        }
        return out;
    }

    static String formatRateLabel(int hz) {
        if (hz <= 0) return "待协商";
        if (hz % 1000 == 0) return (hz / 1000) + " kHz";
        return String.format(Locale.US, "%.1f kHz", hz / 1000.0);
    }
}
