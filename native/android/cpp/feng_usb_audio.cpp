#include <jni.h>
#include <android/log.h>
#include <linux/usbdevice_fs.h>
#include <sys/ioctl.h>
#include <sys/poll.h>
#include <sys/resource.h>
#include <pthread.h>
#include <unistd.h>
#include <errno.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <vector>

#define LOG_TAG "FengUsbNative"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

constexpr int kEncPcm16 = 2;
constexpr int kEncPcmFloat = 4;
constexpr int kEncPcm24Packed = 21;
constexpr int kEncPcm32 = 22;

constexpr uint32_t kDefaultRingBytes = 16u * 1024u * 1024u; // 16 MB power-of-two ring (supports 384kHz/32-bit/3s)
constexpr int kOutUrbCount = 8;
constexpr int kMaxPacketsPerUrb = 64;

struct XorShift64 {
    uint64_t s = 0x9e3779b97f4a7c15ULL;
    inline uint32_t next32() {
        uint64_t x = s;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        s = x;
        return static_cast<uint32_t>((x * 0x2545F4914F6CDD1DULL) >> 32);
    }
    // Triangular PDF dither in [-1.0, +1.0] LSB
    inline double nextTpdf() {
        constexpr double kScale = 1.0 / 4294967296.0;
        return static_cast<double>(next32()) * kScale - static_cast<double>(next32()) * kScale;
    }
};

struct SpscRingBuffer {
    std::vector<uint8_t> data;
    uint32_t mask = 0;
    std::atomic<uint32_t> writePos{0};
    std::atomic<uint32_t> readPos{0};

    explicit SpscRingBuffer(uint32_t powerOfTwoSize)
        : data(powerOfTwoSize, 0), mask(powerOfTwoSize - 1u) {}

    inline uint32_t capacity() const { return mask + 1u; }

    inline uint32_t availableRead() const {
        const uint32_t w = writePos.load(std::memory_order_acquire);
        const uint32_t r = readPos.load(std::memory_order_relaxed);
        return w - r;
    }

    inline uint32_t availableWrite() const {
        const uint32_t w = writePos.load(std::memory_order_relaxed);
        const uint32_t r = readPos.load(std::memory_order_acquire);
        return capacity() - (w - r);
    }

    inline void clear() {
        const uint32_t w = writePos.load(std::memory_order_acquire);
        readPos.store(w, std::memory_order_release);
    }

    uint32_t write(const uint8_t* src, uint32_t len) {
        const uint32_t freeBytes = availableWrite();
        const uint32_t toWrite = std::min(len, freeBytes);
        if (toWrite == 0) return 0;
        const uint32_t w = writePos.load(std::memory_order_relaxed);
        const uint32_t idx = w & mask;
        const uint32_t first = std::min(toWrite, capacity() - idx);
        std::memcpy(data.data() + idx, src, first);
        if (toWrite > first) {
            std::memcpy(data.data(), src + first, toWrite - first);
        }
        writePos.store(w + toWrite, std::memory_order_release);
        return toWrite;
    }

    uint32_t read(uint8_t* dst, uint32_t len) {
        const uint32_t avail = availableRead();
        const uint32_t toRead = std::min(len, avail);
        if (toRead == 0) return 0;
        const uint32_t r = readPos.load(std::memory_order_relaxed);
        const uint32_t idx = r & mask;
        const uint32_t first = std::min(toRead, capacity() - idx);
        std::memcpy(dst, data.data() + idx, first);
        if (toRead > first) {
            std::memcpy(dst + first, data.data(), toRead - first);
        }
        readPos.store(r + toRead, std::memory_order_release);
        return toRead;
    }
};

struct UrbSlot {
    struct usbdevfs_urb* urb = nullptr;
    std::vector<uint8_t> buf;
    bool inFlight = false;
    bool isFeedback = false;
    int numPackets = 0;

    ~UrbSlot() {
        if (urb) {
            std::free(urb);
            urb = nullptr;
        }
    }
};

struct FengUsbEngine {
    SpscRingBuffer ring{kDefaultRingBytes};

    // Active USB stream configuration
    int fd = -1;
    int outEpAddr = 0;
    int outMaxPacketSize = 0;
    int outSampleRate = 48000;
    int outChannels = 2;
    int outBitDepth = 24;
    int outSubslotBytes = 3; // 2, 3, or 4 bytes per sample
    int packetPeriodUs = 1000; // 1000 for FS (1ms), 125..1000 for HS microframes
    int feedbackEpAddr = 0;
    int feedbackMaxPacket = 4;
    bool highSpeed = false;

    // Resampler & DSP state (producer thread only)
    double resamplePhase = 0.0;
    std::vector<float> prevSample;
    std::vector<float> currSample;
    bool havePrev = false;
    std::vector<float> scratchIn;
    std::vector<uint8_t> scratchOut;
    XorShift64 rng;

    // Live atomic controls
    std::atomic<float> targetGain{1.0f};
    std::atomic<float> leftBalance{1.0f};
    std::atomic<float> rightBalance{1.0f};
    float smoothedGain = 1.0f;
    std::atomic<bool> tpdfEnabled{false};
    std::atomic<int> targetBufferMs{200};
    std::atomic<bool> paused{false};
    std::atomic<bool> eos{false};
    std::atomic<bool> running{false};
    std::atomic<bool> fatalError{false};
    std::atomic<int> lastErrno{0};

    // Real-time telemetry (written by ISO thread, read by Java)
    std::atomic<int64_t> isoPackets{0};
    std::atomic<int64_t> xruns{0};
    std::atomic<int64_t> playedFrames{0};
    std::atomic<int32_t> currentBufferMs{0};
    std::atomic<int32_t> minBufferMs{-1};
    std::atomic<int32_t> feedbackRateHz{0};

    // Threading
    pthread_t isoThread{};
    bool threadStarted = false;

    // Fractional packet frame accumulator & feedback servo (ISO thread)
    double effectiveRateHz = 48000.0;
    double framePhaseAcc = 0.0;
    bool primed = false;
    float rampEnv = 0.0f;

    inline int outFrameBytes() const {
        return std::max(1, outChannels * outSubslotBytes);
    }

    inline int32_t bytesToMs(uint32_t bytes) const {
        const double bytesPerSec = static_cast<double>(outSampleRate) * static_cast<double>(outFrameBytes());
        if (bytesPerSec <= 0.0) return 0;
        return static_cast<int32_t>(std::llround((static_cast<double>(bytes) * 1000.0) / bytesPerSec));
    }

    inline uint32_t msToBytes(int32_t ms) const {
        const double bytesPerSec = static_cast<double>(outSampleRate) * static_cast<double>(outFrameBytes());
        const uint32_t frameBytes = static_cast<uint32_t>(outFrameBytes());
        uint64_t raw = static_cast<uint64_t>(std::llround((bytesPerSec * std::max(0, ms)) / 1000.0));
        raw = (raw / frameBytes) * frameBytes;
        const uint32_t maxCap = ring.capacity() - frameBytes * 64u;
        return static_cast<uint32_t>(std::min<uint64_t>(raw, maxCap));
    }

    void resetProducerState() {
        resamplePhase = 0.0;
        havePrev = false;
        prevSample.assign(static_cast<size_t>(std::max(1, outChannels)), 0.0f);
        currSample.assign(static_cast<size_t>(std::max(1, outChannels)), 0.0f);
        smoothedGain = targetGain.load(std::memory_order_relaxed);
    }

    void decodeSourceToFloat(const uint8_t* src, int numFrames, int srcChannels, int srcEncoding, std::vector<float>& outFloat) {
        const int dstCh = outChannels;
        outFloat.resize(static_cast<size_t>(numFrames) * static_cast<size_t>(dstCh));

        auto readSample = [&](int frameIdx, int chIdx) -> float {
            const size_t sampleIdx = static_cast<size_t>(frameIdx) * static_cast<size_t>(srcChannels) + static_cast<size_t>(chIdx);
            switch (srcEncoding) {
                case kEncPcm16: {
                    const uint8_t* p = src + sampleIdx * 2u;
                    int16_t v = static_cast<int16_t>(static_cast<uint16_t>(p[0]) | (static_cast<uint16_t>(p[1]) << 8));
                    return static_cast<float>(v) * (1.0f / 32768.0f);
                }
                case kEncPcm24Packed: {
                    const uint8_t* p = src + sampleIdx * 3u;
                    int32_t v = static_cast<int32_t>(p[0]) |
                                (static_cast<int32_t>(p[1]) << 8) |
                                (static_cast<int32_t>(static_cast<int8_t>(p[2])) << 16);
                    return static_cast<float>(v) * (1.0f / 8388608.0f);
                }
                case kEncPcm32: {
                    const uint8_t* p = src + sampleIdx * 4u;
                    int32_t v = static_cast<int32_t>(
                        static_cast<uint32_t>(p[0]) |
                        (static_cast<uint32_t>(p[1]) << 8) |
                        (static_cast<uint32_t>(p[2]) << 16) |
                        (static_cast<uint32_t>(p[3]) << 24));
                    return static_cast<float>(static_cast<double>(v) * (1.0 / 2147483648.0));
                }
                case kEncPcmFloat: {
                    float v = 0.0f;
                    std::memcpy(&v, src + sampleIdx * 4u, sizeof(float));
                    if (!std::isfinite(v)) return 0.0f;
                    return std::clamp(v, -1.0f, 1.0f);
                }
                default:
                    return 0.0f;
            }
        };

        for (int f = 0; f < numFrames; ++f) {
            float* dst = outFloat.data() + static_cast<size_t>(f) * static_cast<size_t>(dstCh);
            if (srcChannels == dstCh) {
                for (int c = 0; c < dstCh; ++c) dst[c] = readSample(f, c);
            } else if (srcChannels == 1 && dstCh == 2) {
                const float m = readSample(f, 0);
                dst[0] = m;
                dst[1] = m;
            } else if (srcChannels >= 2 && dstCh == 1) {
                float acc = 0.0f;
                for (int c = 0; c < srcChannels; ++c) acc += readSample(f, c);
                dst[0] = acc / static_cast<float>(srcChannels);
            } else if (srcChannels > 2 && dstCh == 2) {
                // ITU-R downmix to stereo
                float l = readSample(f, 0);
                float r = readSample(f, 1);
                if (srcChannels >= 3) {
                    const float c = readSample(f, 2) * 0.70710678f;
                    l += c;
                    r += c;
                }
                if (srcChannels >= 5) {
                    const int sBase = (srcChannels >= 6) ? 4 : 3;
                    l += readSample(f, sBase) * 0.70710678f;
                    if (sBase + 1 < srcChannels) r += readSample(f, sBase + 1) * 0.70710678f;
                }
                dst[0] = std::clamp(l * 0.70710678f, -1.0f, 1.0f);
                dst[1] = std::clamp(r * 0.70710678f, -1.0f, 1.0f);
            } else {
                for (int c = 0; c < dstCh; ++c) {
                    dst[c] = (c < srcChannels) ? readSample(f, c) : 0.0f;
                }
            }
        }
    }

    inline void packSample(double val, bool applyTpdf, uint8_t* dst) {
        const double clamped = std::clamp(val, -1.0, 1.0);
        if (outSubslotBytes == 2) {
            double scaled = clamped * 32767.0;
            if (applyTpdf) scaled += rng.nextTpdf();
            const int32_t q = std::clamp<int32_t>(static_cast<int32_t>(std::llround(scaled)), -32768, 32767);
            dst[0] = static_cast<uint8_t>(q & 0xFF);
            dst[1] = static_cast<uint8_t>((q >> 8) & 0xFF);
        } else if (outSubslotBytes == 3) {
            const int32_t q = std::clamp<int32_t>(static_cast<int32_t>(std::llround(clamped * 8388607.0)), -8388608, 8388607);
            dst[0] = static_cast<uint8_t>(q & 0xFF);
            dst[1] = static_cast<uint8_t>((q >> 8) & 0xFF);
            dst[2] = static_cast<uint8_t>((q >> 16) & 0xFF);
        } else {
            if (outBitDepth <= 24) {
                // 24-bit left-justified in 32-bit slot (S24_32LE / standard UAC 4-byte 24-bit container)
                const int32_t q = std::clamp<int32_t>(static_cast<int32_t>(std::llround(clamped * 8388607.0)), -8388608, 8388607);
                const int32_t shifted = q << 8;
                dst[0] = static_cast<uint8_t>(shifted & 0xFF);
                dst[1] = static_cast<uint8_t>((shifted >> 8) & 0xFF);
                dst[2] = static_cast<uint8_t>((shifted >> 16) & 0xFF);
                dst[3] = static_cast<uint8_t>((shifted >> 24) & 0xFF);
            } else {
                const int64_t q = std::clamp<int64_t>(static_cast<int64_t>(std::llround(clamped * 2147483647.0)), -2147483648LL, 2147483647LL);
                const uint32_t u = static_cast<uint32_t>(static_cast<int32_t>(q));
                dst[0] = static_cast<uint8_t>(u & 0xFFu);
                dst[1] = static_cast<uint8_t>((u >> 8) & 0xFFu);
                dst[2] = static_cast<uint8_t>((u >> 16) & 0xFFu);
                dst[3] = static_cast<uint8_t>((u >> 24) & 0xFFu);
            }
        }
    }

    int writePcm(const uint8_t* src, int byteLen, int srcRate, int srcChannels, int srcEncoding) {
        if (!running.load(std::memory_order_acquire) || fatalError.load(std::memory_order_acquire)) {
            return -1;
        }
        const int srcSampleBytes = (srcEncoding == kEncPcm16) ? 2
                                 : (srcEncoding == kEncPcm24Packed) ? 3
                                 : (srcEncoding == kEncPcm32 || srcEncoding == kEncPcmFloat) ? 4
                                 : 0;
        if (srcSampleBytes == 0 || srcChannels <= 0 || srcRate <= 0) return -2;
        const int srcFrameBytes = srcSampleBytes * srcChannels;
        const int numInFrames = byteLen / srcFrameBytes;
        if (numInFrames <= 0) return 0;

        // Back-pressure against configured target buffer (plus small headroom so ISO thread never starves)
        const int targetMs = std::clamp(targetBufferMs.load(std::memory_order_relaxed), 50, 3000);
        const uint32_t maxBufferedBytes = msToBytes(targetMs + 120);
        if (ring.availableRead() >= maxBufferedBytes) {
            return 0;
        }

        const float goalGain = targetGain.load(std::memory_order_relaxed);
        const float balL = leftBalance.load(std::memory_order_relaxed);
        const float balR = rightBalance.load(std::memory_order_relaxed);
        const bool isBalanceCentered = (std::fabs(balL - 1.0f) < 1e-6f) && (std::fabs(balR - 1.0f) < 1e-6f);
        const bool isBitExactPass =
            (srcRate == outSampleRate) &&
            (srcChannels == outChannels) &&
            isBalanceCentered &&
            (std::fabs(goalGain - 1.0f) < 1e-6f) &&
            (std::fabs(smoothedGain - 1.0f) < 1e-6f) &&
            ((srcEncoding == kEncPcm16 && outSubslotBytes == 2) ||
             (srcEncoding == kEncPcm24Packed && outSubslotBytes == 3) ||
             (srcEncoding == kEncPcm32 && outSubslotBytes == 4 && outBitDepth == 32));

        if (isBitExactPass) {
            const uint32_t frameBytes = static_cast<uint32_t>(outFrameBytes());
            const uint32_t aligned = static_cast<uint32_t>(numInFrames) * frameBytes;
            const uint32_t availRead = ring.availableRead();
            const uint32_t targetRoom = maxBufferedBytes > availRead ? (maxBufferedBytes - availRead + frameBytes * 16u) : 0u;
            const uint32_t room = std::min(ring.availableWrite(), targetRoom);
            const uint32_t capped = (std::min(aligned, room) / frameBytes) * frameBytes;
            if (capped == 0) return 0;
            const uint32_t written = ring.write(src, capped);
            return static_cast<int>(written);
        }

        const int dstFrameBytes = outFrameBytes();
        const double rateRatio = static_cast<double>(outSampleRate) / static_cast<double>(srcRate);
        const uint32_t worstOutBytes = static_cast<uint32_t>(
            (static_cast<size_t>(std::ceil(static_cast<double>(numInFrames) * rateRatio)) + 16u) *
            static_cast<size_t>(dstFrameBytes));
        if (ring.availableWrite() < worstOutBytes) {
            return 0; // Back-pressure cleanly so the whole source chunk is converted atomically on retry
        }

        decodeSourceToFloat(src, numInFrames, srcChannels, srcEncoding, scratchIn);
        const int dstCh = outChannels;
        const bool wantTpdf = tpdfEnabled.load(std::memory_order_relaxed) && (outSubslotBytes == 2) &&
                              (srcEncoding != kEncPcm16 || !isBalanceCentered || std::fabs(goalGain - 1.0f) > 1e-5f || srcRate != outSampleRate);
        const float gainStep = 1.0f / std::max(1.0f, static_cast<float>(outSampleRate) * 0.010f); // 10ms smoothing

        if (srcRate == outSampleRate) {
            scratchOut.resize(static_cast<size_t>(numInFrames) * static_cast<size_t>(dstFrameBytes));
            for (int f = 0; f < numInFrames; ++f) {
                const float diff = goalGain - smoothedGain;
                if (std::fabs(diff) <= gainStep) smoothedGain = goalGain;
                else smoothedGain += (diff > 0.0f ? gainStep : -gainStep);

                const float* inFrame = scratchIn.data() + static_cast<size_t>(f) * static_cast<size_t>(dstCh);
                uint8_t* outFrame = scratchOut.data() + static_cast<size_t>(f) * static_cast<size_t>(dstFrameBytes);
                for (int c = 0; c < dstCh; ++c) {
                    const double chBal = (dstCh >= 2 && c == 0) ? static_cast<double>(balL)
                                       : (dstCh >= 2 && c == 1) ? static_cast<double>(balR) : 1.0;
                    packSample(static_cast<double>(inFrame[c]) * static_cast<double>(smoothedGain) * chBal,
                               wantTpdf, outFrame + c * outSubslotBytes);
                }
            }
            ring.write(scratchOut.data(), static_cast<uint32_t>(scratchOut.size()));
            return numInFrames * srcFrameBytes;
        }

        // Fractional linear interpolation resampler across chunk boundaries
        const double step = static_cast<double>(srcRate) / static_cast<double>(outSampleRate);
        const int estOutFrames = static_cast<int>(std::ceil(static_cast<double>(numInFrames) / step)) + 8;
        scratchOut.clear();
        scratchOut.reserve(static_cast<size_t>(estOutFrames) * static_cast<size_t>(dstFrameBytes));

        if (!havePrev) {
            prevSample.assign(static_cast<size_t>(dstCh), 0.0f);
            currSample.assign(static_cast<size_t>(dstCh), 0.0f);
            for (int c = 0; c < dstCh; ++c) prevSample[c] = scratchIn[c];
            havePrev = true;
            resamplePhase = 0.0;
        }

        int inIdx = 0;
        while (inIdx < numInFrames) {
            const float* nextFrame = scratchIn.data() + static_cast<size_t>(inIdx) * static_cast<size_t>(dstCh);
            while (resamplePhase < 1.0) {
                const float diff = goalGain - smoothedGain;
                if (std::fabs(diff) <= gainStep) smoothedGain = goalGain;
                else smoothedGain += (diff > 0.0f ? gainStep : -gainStep);

                const size_t base = scratchOut.size();
                scratchOut.resize(base + static_cast<size_t>(dstFrameBytes));
                uint8_t* outFrame = scratchOut.data() + base;
                const double t = resamplePhase;
                for (int c = 0; c < dstCh; ++c) {
                    const double interp = static_cast<double>(prevSample[c]) * (1.0 - t) +
                                          static_cast<double>(nextFrame[c]) * t;
                    const double chBal = (dstCh >= 2 && c == 0) ? static_cast<double>(balL)
                                       : (dstCh >= 2 && c == 1) ? static_cast<double>(balR) : 1.0;
                    packSample(interp * static_cast<double>(smoothedGain) * chBal, wantTpdf, outFrame + c * outSubslotBytes);
                }
                resamplePhase += step;
            }
            resamplePhase -= 1.0;
            for (int c = 0; c < dstCh; ++c) prevSample[c] = nextFrame[c];
            inIdx++;
        }

        if (!scratchOut.empty()) {
            ring.write(scratchOut.data(), static_cast<uint32_t>(scratchOut.size()));
        }
        return numInFrames * srcFrameBytes;
    }

    void fillOutUrb(UrbSlot& slot) {
        const int frameBytes = outFrameBytes();
        const int maxFramesPerPkt = std::max(1, outMaxPacketSize / frameBytes);
        const double packetsPerSec = 1000000.0 / static_cast<double>(std::max(125, packetPeriodUs));
        const double nominalFramesPerPkt = effectiveRateHz / packetsPerSec;

        const bool isPaused = paused.load(std::memory_order_acquire);
        const bool isEos = eos.load(std::memory_order_acquire);
        const uint32_t availNow = ring.availableRead();
        const int32_t curMs = bytesToMs(availNow);
        currentBufferMs.store(curMs, std::memory_order_relaxed);

        if (!primed && !isPaused) {
            const int primeMs = std::min(std::max(40, targetBufferMs.load(std::memory_order_relaxed) / 2), 120);
            if (curMs >= primeMs || (isEos && availNow > 0)) {
                primed = true;
                minBufferMs.store(curMs, std::memory_order_relaxed);
            }
        }
        if (primed && !isPaused && !isEos) {
            int32_t prevMin = minBufferMs.load(std::memory_order_relaxed);
            if (prevMin < 0 || curMs < prevMin) {
                minBufferMs.store(curMs, std::memory_order_relaxed);
            }
        }

        size_t offset = 0;
        int totalFrames = 0;
        for (int p = 0; p < slot.numPackets; ++p) {
            framePhaseAcc += nominalFramesPerPkt;
            int frames = static_cast<int>(std::floor(framePhaseAcc + 1e-9));
            framePhaseAcc -= static_cast<double>(frames);
            frames = std::clamp(frames, 1, maxFramesPerPkt);
            const uint32_t pktBytes = static_cast<uint32_t>(frames * frameBytes);

            uint8_t* dst = slot.buf.data() + offset;
            if (isPaused || !primed) {
                std::memset(dst, 0, pktBytes);
                rampEnv = 0.0f;
            } else {
                const uint32_t got = ring.read(dst, pktBytes);
                if (got < pktBytes) {
                    std::memset(dst + got, 0, pktBytes - got);
                    if (!isEos) {
                        xruns.fetch_add(1, std::memory_order_relaxed);
                        primed = false;
                        rampEnv = 0.0f;
                    }
                }
                if (got > 0) {
                    playedFrames.fetch_add(static_cast<int64_t>(got / static_cast<uint32_t>(frameBytes)), std::memory_order_relaxed);
                    // Apply tiny 4 ms soft fade-in after silence/unpause to suppress clicks across 16/24/32-bit
                    if (rampEnv < 1.0f) {
                        const int gotFrames = static_cast<int>(got / static_cast<uint32_t>(frameBytes));
                        const float step = 1.0f / std::max(1.0f, static_cast<float>(outSampleRate) * 0.004f);
                        for (int f = 0; f < gotFrames && rampEnv < 1.0f; ++f) {
                            rampEnv = std::min(1.0f, rampEnv + step);
                            for (int c = 0; c < outChannels; ++c) {
                                uint8_t* sp = dst + (f * outChannels + c) * outSubslotBytes;
                                if (outSubslotBytes == 2) {
                                    int16_t v = static_cast<int16_t>(static_cast<uint16_t>(sp[0]) | (static_cast<uint16_t>(sp[1]) << 8));
                                    int16_t scaled = static_cast<int16_t>(std::lrint(static_cast<float>(v) * rampEnv));
                                    sp[0] = static_cast<uint8_t>(scaled & 0xFF);
                                    sp[1] = static_cast<uint8_t>((scaled >> 8) & 0xFF);
                                } else if (outSubslotBytes == 3) {
                                    int32_t v = static_cast<int32_t>(sp[0]) |
                                                (static_cast<int32_t>(sp[1]) << 8) |
                                                (static_cast<int32_t>(static_cast<int8_t>(sp[2])) << 16);
                                    int32_t scaled = static_cast<int32_t>(std::lrint(static_cast<double>(v) * static_cast<double>(rampEnv)));
                                    sp[0] = static_cast<uint8_t>(scaled & 0xFF);
                                    sp[1] = static_cast<uint8_t>((scaled >> 8) & 0xFF);
                                    sp[2] = static_cast<uint8_t>((scaled >> 16) & 0xFF);
                                } else if (outSubslotBytes == 4) {
                                    int32_t v = static_cast<int32_t>(
                                        static_cast<uint32_t>(sp[0]) | (static_cast<uint32_t>(sp[1]) << 8) |
                                        (static_cast<uint32_t>(sp[2]) << 16) | (static_cast<uint32_t>(sp[3]) << 24));
                                    int32_t scaled = static_cast<int32_t>(std::llround(static_cast<double>(v) * static_cast<double>(rampEnv)));
                                    uint32_t u = static_cast<uint32_t>(scaled);
                                    sp[0] = static_cast<uint8_t>(u & 0xFFu);
                                    sp[1] = static_cast<uint8_t>((u >> 8) & 0xFFu);
                                    sp[2] = static_cast<uint8_t>((u >> 16) & 0xFFu);
                                    sp[3] = static_cast<uint8_t>((u >> 24) & 0xFFu);
                                }
                            }
                        }
                    }
                }
            }
            slot.urb->iso_frame_desc[p].length = pktBytes;
            slot.urb->iso_frame_desc[p].actual_length = 0;
            slot.urb->iso_frame_desc[p].status = 0;
            offset += pktBytes;
            totalFrames += frames;
        }
        (void)totalFrames;
        slot.urb->buffer_length = static_cast<int>(offset);
        slot.urb->actual_length = 0;
        slot.urb->status = 0;
    }

    void handleFeedbackUrb(const UrbSlot& slot) {
        if (slot.urb->iso_frame_desc[0].status != 0) return;
        const uint32_t len = slot.urb->iso_frame_desc[0].actual_length;
        const uint8_t* b = slot.buf.data();
        double measuredRate = 0.0;
        if (highSpeed && len >= 4) {
            const uint32_t raw = static_cast<uint32_t>(b[0]) |
                                 (static_cast<uint32_t>(b[1]) << 8) |
                                 (static_cast<uint32_t>(b[2]) << 16) |
                                 (static_cast<uint32_t>(b[3]) << 24);
            const double val1616 = static_cast<double>(raw) / 65536.0;
            const double candMicro = val1616 * 8000.0;
            const double candFrame = val1616 * 1000.0;
            const double nom = static_cast<double>(outSampleRate);
            if (candMicro >= nom * 0.97 && candMicro <= nom * 1.03) measuredRate = candMicro;
            else if (candFrame >= nom * 0.97 && candFrame <= nom * 1.03) measuredRate = candFrame;
        } else if (len >= 3) {
            const uint32_t raw = static_cast<uint32_t>(b[0]) |
                                 (static_cast<uint32_t>(b[1]) << 8) |
                                 (static_cast<uint32_t>(b[2]) << 16);
            const double val1014 = static_cast<double>(raw) / 16384.0;
            const double cand = val1014 * 1000.0;
            const double nom = static_cast<double>(outSampleRate);
            if (cand >= nom * 0.97 && cand <= nom * 1.03) measuredRate = cand;
        }
        if (measuredRate > 0.0) {
            effectiveRateHz = effectiveRateHz * 0.92 + measuredRate * 0.08;
            feedbackRateHz.store(static_cast<int32_t>(std::llround(effectiveRateHz)), std::memory_order_relaxed);
        }
    }

    static void* isoThreadEntry(void* arg) {
        auto* self = static_cast<FengUsbEngine*>(arg);
        self->runIsoLoop();
        return nullptr;
    }

    void runIsoLoop() {
        setpriority(PRIO_PROCESS, 0, -19);

        const int pktPerUrb = highSpeed
            ? std::clamp(8000 / std::max(125, packetPeriodUs), 8, kMaxPacketsPerUrb) // ~8ms per URB
            : 8; // 8ms on Full-Speed
        const size_t maxUrbBytes = static_cast<size_t>(pktPerUrb) * static_cast<size_t>(std::max(16, outMaxPacketSize));

        std::vector<UrbSlot> outSlots(kOutUrbCount);
        for (int i = 0; i < kOutUrbCount; ++i) {
            auto& s = outSlots[i];
            s.numPackets = pktPerUrb;
            s.buf.resize(maxUrbBytes, 0);
            s.urb = static_cast<struct usbdevfs_urb*>(
                std::calloc(1, sizeof(struct usbdevfs_urb) + static_cast<size_t>(pktPerUrb) * sizeof(struct usbdevfs_iso_packet_desc)));
            if (!s.urb) {
                fatalError.store(true, std::memory_order_release);
                lastErrno.store(ENOMEM, std::memory_order_release);
                return;
            }
            s.urb->type = USBDEVFS_URB_TYPE_ISO;
            s.urb->endpoint = static_cast<unsigned char>(outEpAddr & 0xFF);
            s.urb->flags = USBDEVFS_URB_ISO_ASAP;
            s.urb->buffer = s.buf.data();
            s.urb->number_of_packets = pktPerUrb;
            s.urb->usercontext = &s;
        }

        UrbSlot fbSlot;
        const bool useFeedback = (feedbackEpAddr != 0);
        if (useFeedback) {
            fbSlot.isFeedback = true;
            fbSlot.numPackets = 1;
            fbSlot.buf.resize(static_cast<size_t>(std::max(4, feedbackMaxPacket)), 0);
            fbSlot.urb = static_cast<struct usbdevfs_urb*>(
                std::calloc(1, sizeof(struct usbdevfs_urb) + sizeof(struct usbdevfs_iso_packet_desc)));
            if (fbSlot.urb) {
                fbSlot.urb->type = USBDEVFS_URB_TYPE_ISO;
                fbSlot.urb->endpoint = static_cast<unsigned char>((feedbackEpAddr & 0x7F) | 0x80);
                fbSlot.urb->flags = USBDEVFS_URB_ISO_ASAP;
                fbSlot.urb->buffer = fbSlot.buf.data();
                fbSlot.urb->buffer_length = static_cast<int>(fbSlot.buf.size());
                fbSlot.urb->number_of_packets = 1;
                fbSlot.urb->iso_frame_desc[0].length = static_cast<unsigned int>(fbSlot.buf.size());
                fbSlot.urb->usercontext = &fbSlot;
            }
        }

        auto submitSlot = [&](UrbSlot& slot) -> bool {
            if (!slot.isFeedback) {
                fillOutUrb(slot);
            } else {
                slot.urb->buffer_length = static_cast<int>(slot.buf.size());
                slot.urb->iso_frame_desc[0].length = static_cast<unsigned int>(slot.buf.size());
                slot.urb->iso_frame_desc[0].actual_length = 0;
                slot.urb->iso_frame_desc[0].status = 0;
                slot.urb->status = 0;
            }
            if (ioctl(fd, USBDEVFS_SUBMITURB, slot.urb) < 0) {
                const int err = errno;
                if (!slot.isFeedback) {
                    LOGE("USBDEVFS_SUBMITURB out failed errno=%d", err);
                    lastErrno.store(err, std::memory_order_release);
                    fatalError.store(true, std::memory_order_release);
                } else {
                    LOGW("Feedback URB submit ignored errno=%d", err);
                }
                return false;
            }
            slot.inFlight = true;
            return true;
        };

        // Prime initial URB ring
        for (int i = 0; i < kOutUrbCount; ++i) {
            if (!submitSlot(outSlots[i])) break;
        }
        if (useFeedback && fbSlot.urb && !fatalError.load(std::memory_order_acquire)) {
            submitSlot(fbSlot);
        }

        struct pollfd pfd{};
        pfd.fd = fd;
        pfd.events = POLLOUT;

        while (running.load(std::memory_order_acquire) && !fatalError.load(std::memory_order_acquire)) {
            const int pr = poll(&pfd, 1, 25);
            if (pr < 0) {
                if (errno == EINTR) continue;
                lastErrno.store(errno, std::memory_order_release);
                fatalError.store(true, std::memory_order_release);
                break;
            }
            if (pr == 0) {
                currentBufferMs.store(bytesToMs(ring.availableRead()), std::memory_order_relaxed);
                continue;
            }
            if ((pfd.revents & (POLLERR | POLLHUP | POLLNVAL)) != 0) {
                lastErrno.store(ENODEV, std::memory_order_release);
                fatalError.store(true, std::memory_order_release);
                break;
            }

            while (running.load(std::memory_order_acquire)) {
                struct usbdevfs_urb* reaped = nullptr;
                if (ioctl(fd, USBDEVFS_REAPURBNDELAY, &reaped) < 0) {
                    const int err = errno;
                    if (err == EAGAIN || err == EINTR) break;
                    LOGE("USBDEVFS_REAPURBNDELAY failed errno=%d", err);
                    lastErrno.store(err, std::memory_order_release);
                    fatalError.store(true, std::memory_order_release);
                    break;
                }
                if (!reaped || !reaped->usercontext) continue;
                auto* slot = static_cast<UrbSlot*>(reaped->usercontext);
                slot->inFlight = false;

                if (slot->isFeedback) {
                    handleFeedbackUrb(*slot);
                    if (running.load(std::memory_order_acquire) && !fatalError.load(std::memory_order_acquire)) {
                        submitSlot(*slot);
                    }
                } else {
                    if (reaped->status == -ENODEV || reaped->status == -ESHUTDOWN || reaped->status == -EPROTO) {
                        lastErrno.store(-reaped->status, std::memory_order_release);
                        fatalError.store(true, std::memory_order_release);
                        break;
                    }
                    isoPackets.fetch_add(slot->numPackets, std::memory_order_relaxed);
                    if (running.load(std::memory_order_acquire) && !fatalError.load(std::memory_order_acquire)) {
                        if (!submitSlot(*slot)) break;
                    }
                }
            }
        }

        // Discard and reap any remaining in-flight URBs safely before returning
        for (auto& s : outSlots) {
            if (s.inFlight && s.urb) ioctl(fd, USBDEVFS_DISCARDURB, s.urb);
        }
        if (fbSlot.inFlight && fbSlot.urb) ioctl(fd, USBDEVFS_DISCARDURB, fbSlot.urb);

        for (int spin = 0; spin < 32; ++spin) {
            bool anyLeft = fbSlot.inFlight;
            for (const auto& s : outSlots) anyLeft = anyLeft || s.inFlight;
            if (!anyLeft) break;
            struct usbdevfs_urb* reaped = nullptr;
            if (ioctl(fd, USBDEVFS_REAPURBNDELAY, &reaped) == 0 && reaped && reaped->usercontext) {
                static_cast<UrbSlot*>(reaped->usercontext)->inFlight = false;
                continue;
            }
            usleep(2000);
        }
        currentBufferMs.store(0, std::memory_order_relaxed);
    }

    bool start(int usbFd, int epAddr, int maxPkt, int rate, int channels, int bitDepth,
               int subslotBytes, int periodUs, int fbEpAddr, int fbMaxPkt, bool isHighSpeed) {
        stop();
        if (usbFd < 0 || epAddr <= 0 || maxPkt <= 0 || rate <= 0 || channels <= 0) return false;
        fd = usbFd;
        outEpAddr = epAddr;
        outMaxPacketSize = maxPkt;
        outSampleRate = rate;
        outChannels = channels;
        outBitDepth = bitDepth;
        outSubslotBytes = std::clamp(subslotBytes, 2, 4);
        packetPeriodUs = std::clamp(periodUs, 125, 1000);
        feedbackEpAddr = fbEpAddr;
        feedbackMaxPacket = std::clamp(fbMaxPkt, 3, 16);
        highSpeed = isHighSpeed;

        effectiveRateHz = static_cast<double>(rate);
        framePhaseAcc = 0.0;
        primed = false;
        rampEnv = 0.0f;
        ring.clear();
        resetProducerState();

        isoPackets.store(0, std::memory_order_relaxed);
        xruns.store(0, std::memory_order_relaxed);
        playedFrames.store(0, std::memory_order_relaxed);
        currentBufferMs.store(0, std::memory_order_relaxed);
        minBufferMs.store(-1, std::memory_order_relaxed);
        feedbackRateHz.store(rate, std::memory_order_relaxed);
        paused.store(false, std::memory_order_relaxed);
        eos.store(false, std::memory_order_relaxed);
        fatalError.store(false, std::memory_order_relaxed);
        lastErrno.store(0, std::memory_order_relaxed);
        running.store(true, std::memory_order_release);

        if (pthread_create(&isoThread, nullptr, &FengUsbEngine::isoThreadEntry, this) != 0) {
            running.store(false, std::memory_order_release);
            return false;
        }
        threadStarted = true;
        LOGI("Started USB ISO stream: ep=0x%02x mps=%d rate=%d ch=%d bits=%d/%dB period=%dus hs=%d fb=0x%02x",
             outEpAddr, outMaxPacketSize, outSampleRate, outChannels, outBitDepth, outSubslotBytes,
             packetPeriodUs, highSpeed ? 1 : 0, feedbackEpAddr);
        return true;
    }

    void stop() {
        running.store(false, std::memory_order_release);
        if (threadStarted) {
            pthread_join(isoThread, nullptr);
            threadStarted = false;
        }
        ring.clear();
        currentBufferMs.store(0, std::memory_order_relaxed);
    }
};

inline FengUsbEngine* fromHandle(jlong handle) {
    return reinterpret_cast<FengUsbEngine*>(static_cast<uintptr_t>(handle));
}

} // namespace

extern "C" {

JNIEXPORT jlong JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeCreate(JNIEnv*, jclass) {
    auto* eng = new FengUsbEngine();
    return static_cast<jlong>(reinterpret_cast<uintptr_t>(eng));
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeDestroy(JNIEnv*, jclass, jlong handle) {
    auto* eng = fromHandle(handle);
    if (!eng) return;
    eng->stop();
    delete eng;
}

JNIEXPORT jboolean JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeStart(
    JNIEnv*, jclass, jlong handle,
    jint usbFd, jint epAddr, jint maxPacketSize,
    jint sampleRate, jint channels, jint bitDepth, jint subslotBytes,
    jint packetPeriodUs, jint feedbackEpAddr, jint feedbackMaxPacket, jboolean highSpeed) {
    auto* eng = fromHandle(handle);
    if (!eng) return JNI_FALSE;
    return eng->start(usbFd, epAddr, maxPacketSize, sampleRate, channels, bitDepth,
                      subslotBytes, packetPeriodUs, feedbackEpAddr, feedbackMaxPacket,
                      highSpeed == JNI_TRUE) ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeStop(JNIEnv*, jclass, jlong handle) {
    auto* eng = fromHandle(handle);
    if (eng) eng->stop();
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeFlush(JNIEnv*, jclass, jlong handle) {
    auto* eng = fromHandle(handle);
    if (!eng) return;
    eng->ring.clear();
    eng->resetProducerState();
    eng->playedFrames.store(0, std::memory_order_relaxed);
    eng->eos.store(false, std::memory_order_release);
    eng->primed = false;
    eng->currentBufferMs.store(0, std::memory_order_relaxed);
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeSetPaused(JNIEnv*, jclass, jlong handle, jboolean paused) {
    auto* eng = fromHandle(handle);
    if (eng) eng->paused.store(paused == JNI_TRUE, std::memory_order_release);
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeMarkEos(JNIEnv*, jclass, jlong handle) {
    auto* eng = fromHandle(handle);
    if (eng) eng->eos.store(true, std::memory_order_release);
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeSetVolume(JNIEnv*, jclass, jlong handle, jfloat linearGain) {
    auto* eng = fromHandle(handle);
    if (eng) eng->targetGain.store(std::clamp(static_cast<float>(linearGain), 0.0f, 1.0f), std::memory_order_relaxed);
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeSetBalance(JNIEnv*, jclass, jlong handle, jfloat leftGain, jfloat rightGain) {
    auto* eng = fromHandle(handle);
    if (eng) {
        eng->leftBalance.store(std::clamp(static_cast<float>(leftGain), 0.0f, 1.0f), std::memory_order_relaxed);
        eng->rightBalance.store(std::clamp(static_cast<float>(rightGain), 0.0f, 1.0f), std::memory_order_relaxed);
    }
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeSetTargetBufferMs(JNIEnv*, jclass, jlong handle, jint ms) {
    auto* eng = fromHandle(handle);
    if (eng) eng->targetBufferMs.store(std::clamp(static_cast<int>(ms), 50, 3000), std::memory_order_relaxed);
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeSetTpdfDither(JNIEnv*, jclass, jlong handle, jboolean enabled) {
    auto* eng = fromHandle(handle);
    if (eng) eng->tpdfEnabled.store(enabled == JNI_TRUE, std::memory_order_relaxed);
}

JNIEXPORT jint JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeWritePcm(
    JNIEnv* env, jclass, jlong handle,
    jbyteArray pcmArray, jint offset, jint length,
    jint srcRate, jint srcChannels, jint srcEncoding) {
    auto* eng = fromHandle(handle);
    if (!eng || !pcmArray || length <= 0 || offset < 0) return 0;
    const jsize arrLen = env->GetArrayLength(pcmArray);
    if (offset + length > arrLen) return -2;
    jbyte* ptr = env->GetByteArrayElements(pcmArray, nullptr);
    if (!ptr) return -3;
    const int written = eng->writePcm(
        reinterpret_cast<const uint8_t*>(ptr + offset), length, srcRate, srcChannels, srcEncoding);
    env->ReleaseByteArrayElements(pcmArray, ptr, JNI_ABORT);
    return static_cast<jint>(written);
}

JNIEXPORT void JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeGetTelemetry(JNIEnv* env, jclass, jlong handle, jlongArray outArr) {
    if (!outArr || env->GetArrayLength(outArr) < 8) return;
    jlong vals[8] = {0, -1, 0, 0, 0, 0, 0, 0};
    auto* eng = fromHandle(handle);
    if (eng) {
        vals[0] = eng->currentBufferMs.load(std::memory_order_relaxed);
        vals[1] = eng->minBufferMs.load(std::memory_order_relaxed);
        vals[2] = eng->isoPackets.load(std::memory_order_relaxed);
        vals[3] = eng->xruns.load(std::memory_order_relaxed);
        vals[4] = eng->playedFrames.load(std::memory_order_relaxed);
        vals[5] = eng->fatalError.load(std::memory_order_acquire) ? 1 : 0;
        vals[6] = eng->lastErrno.load(std::memory_order_relaxed);
        vals[7] = eng->feedbackRateHz.load(std::memory_order_relaxed);
    }
    env->SetLongArrayRegion(outArr, 0, 8, vals);
}

} // extern "C"
