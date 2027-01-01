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
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <new>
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

constexpr uint32_t kMinRingBytes = 1u * 1024u * 1024u;       // 1 MB floor
constexpr uint32_t kDefaultRingBytes = 16u * 1024u * 1024u;  // 16 MB cap (supports 384kHz/32-bit/3s+)
constexpr int kOutUrbCount = 8;
constexpr int kMaxPacketsPerUrb = 64;

inline uint32_t computeDynamicRingBytes(int rate, int frameBytes) {
    const uint64_t bytesPerSec = static_cast<uint64_t>(std::max(8000, rate)) *
                                 static_cast<uint64_t>(std::max(1, frameBytes));
    // Hold >= 4.0 seconds of audio so 3000ms background buffer + headroom always fits without starving
    const uint64_t desired = bytesPerSec * 4ULL;
    if (desired >= kDefaultRingBytes) return kDefaultRingBytes;
    uint32_t pow2 = kMinRingBytes;
    while (pow2 < kDefaultRingBytes && static_cast<uint64_t>(pow2) < desired) {
        pow2 <<= 1;
    }
    return std::clamp(pow2, kMinRingBytes, kDefaultRingBytes);
}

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
    std::unique_ptr<uint8_t[]> data;
    uint32_t cap = 0;
    uint32_t mask = 0;
    std::atomic<uint32_t> writePos{0};
    std::atomic<uint32_t> readPos{0};

    SpscRingBuffer() = default;

    bool allocate(uint32_t powerOfTwoSize) {
        if (powerOfTwoSize < 4096u || (powerOfTwoSize & (powerOfTwoSize - 1u)) != 0u) return false;
        // Reuse existing buffer across consecutive tracks if capacity fits within [desired, 2*desired]
        if (!data || cap < powerOfTwoSize || cap > (powerOfTwoSize << 1)) {
            std::unique_ptr<uint8_t[]> next(new (std::nothrow) uint8_t[powerOfTwoSize]);
            if (!next) {
                release();
                return false;
            }
            data = std::move(next);
            cap = powerOfTwoSize;
            mask = powerOfTwoSize - 1u;
        }
        writePos.store(0, std::memory_order_relaxed);
        readPos.store(0, std::memory_order_release);
        return true;
    }

    void release() {
        data.reset();
        cap = 0;
        mask = 0;
        writePos.store(0, std::memory_order_relaxed);
        readPos.store(0, std::memory_order_release);
    }

    inline uint32_t capacity() const { return cap; }

    inline uint32_t availableRead() const {
        if (!data || cap == 0u) return 0u;
        const uint32_t w = writePos.load(std::memory_order_acquire);
        const uint32_t r = readPos.load(std::memory_order_relaxed);
        return w - r;
    }

    inline uint32_t availableWrite() const {
        if (!data || cap == 0u) return 0u;
        const uint32_t w = writePos.load(std::memory_order_relaxed);
        const uint32_t r = readPos.load(std::memory_order_acquire);
        return cap - (w - r);
    }

    inline void clear() {
        const uint32_t w = writePos.load(std::memory_order_acquire);
        readPos.store(w, std::memory_order_release);
    }

    uint32_t write(const uint8_t* src, uint32_t len) {
        if (!data || cap == 0u) return 0u;
        const uint32_t freeBytes = availableWrite();
        const uint32_t toWrite = std::min(len, freeBytes);
        if (toWrite == 0) return 0;
        const uint32_t w = writePos.load(std::memory_order_relaxed);
        const uint32_t idx = w & mask;
        const uint32_t first = std::min(toWrite, cap - idx);
        std::memcpy(data.get() + idx, src, first);
        if (toWrite > first) {
            std::memcpy(data.get(), src + first, toWrite - first);
        }
        writePos.store(w + toWrite, std::memory_order_release);
        return toWrite;
    }

    uint32_t read(uint8_t* dst, uint32_t len) {
        if (!data || cap == 0u) return 0u;
        const uint32_t avail = availableRead();
        const uint32_t toRead = std::min(len, avail);
        if (toRead == 0) return 0;
        const uint32_t r = readPos.load(std::memory_order_relaxed);
        const uint32_t idx = r & mask;
        const uint32_t first = std::min(toRead, cap - idx);
        std::memcpy(dst, data.get() + idx, first);
        if (toRead > first) {
            std::memcpy(dst + first, data.get(), toRead - first);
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
    uint64_t sessionTag = 0;

    UrbSlot() = default;
    UrbSlot(const UrbSlot&) = delete;
    UrbSlot& operator=(const UrbSlot&) = delete;

    ~UrbSlot() {
        if (urb) {
            std::free(urb);
            urb = nullptr;
        }
    }
};

struct FengUsbEngine {
    SpscRingBuffer ring;
    std::mutex lifecycleMutex;
    std::mutex producerMutex;

    // Active USB stream configuration (protected by lifecycleMutex)
    int ownedFd = -1;
    uint64_t activeSessionTag = 0;
    std::vector<std::unique_ptr<UrbSlot>> orphanedUrbs;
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

    // Resampler & DSP state (producer thread only, protected by producerMutex)
    double resamplePhase = 0.0;
    std::vector<float> prevSample;
    std::vector<float> currSample;
    bool havePrev = false;
    std::vector<float> scratchIn;
    std::vector<uint8_t> scratchOut;
    XorShift64 rng;

    // Live atomic controls
    // Gain is applied on dequeue, so even buffered PCM obeys the current DAC guard.
    std::atomic<float> targetGain{0.0f};
    std::atomic<uint32_t> completedOutUrbs{0};
    XorShift64 outputRng;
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

    // Consumer-owned flush handshake (avoids cross-thread SPSC ring mutation)
    std::atomic<uint32_t> flushReqSeq{0};
    std::atomic<uint32_t> flushAckSeq{0};
    std::atomic<bool> flushing{false};

    // Real-time telemetry (written by ISO thread, read by Java)
    std::atomic<int64_t> isoPackets{0};
    std::atomic<int64_t> xruns{0};
    std::atomic<int64_t> playedFrames{0};
    std::atomic<int32_t> currentBufferMs{0};
    std::atomic<int32_t> minBufferMs{-1};
    std::atomic<int32_t> feedbackRateHz{0};

    // Threading (protected by lifecycleMutex)
    pthread_t isoThread{};
    bool threadStarted = false;

    // Fractional packet frame accumulator & feedback servo (ISO thread)
    double effectiveRateHz = 48000.0;
    double framePhaseAcc = 0.0;
    std::atomic<bool> primed{false};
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
        const uint32_t capBytes = ring.capacity();
        const uint32_t reserve = frameBytes * 64u;
        if (capBytes <= reserve) return 0u;
        const uint32_t maxCap = capBytes - reserve;
        return static_cast<uint32_t>(std::min<uint64_t>(raw, maxCap));
    }

    void resetProducerState() {
        resamplePhase = 0.0;
        havePrev = false;
        prevSample.assign(static_cast<size_t>(std::max(1, outChannels)), 0.0f);
        currSample.assign(static_cast<size_t>(std::max(1, outChannels)), 0.0f);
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
                    const uint32_t raw24 = static_cast<uint32_t>(p[0]) |
                                           (static_cast<uint32_t>(p[1]) << 8) |
                                           (static_cast<uint32_t>(p[2]) << 16);
                    const int32_t v = (raw24 & 0x800000u)
                        ? static_cast<int32_t>(raw24 | 0xFF000000u)
                        : static_cast<int32_t>(raw24);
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

    template <int SubslotBytes, bool LeftJustify24, bool ApplyTpdf>
    inline void packSampleSpec(double val, uint8_t* dst) {
        const double clamped = std::clamp(val, -1.0, 1.0);
        if constexpr (SubslotBytes == 2) {
            double scaled = clamped * 32767.0;
            if constexpr (ApplyTpdf) scaled += rng.nextTpdf();
            const int32_t q = std::clamp<int32_t>(static_cast<int32_t>(std::llround(scaled)), -32768, 32767);
            dst[0] = static_cast<uint8_t>(q & 0xFF);
            dst[1] = static_cast<uint8_t>((q >> 8) & 0xFF);
        } else if constexpr (SubslotBytes == 3) {
            const int32_t q = std::clamp<int32_t>(static_cast<int32_t>(std::llround(clamped * 8388607.0)), -8388608, 8388607);
            dst[0] = static_cast<uint8_t>(q & 0xFF);
            dst[1] = static_cast<uint8_t>((q >> 8) & 0xFF);
            dst[2] = static_cast<uint8_t>((q >> 16) & 0xFF);
        } else if constexpr (LeftJustify24) {
            const int32_t q = std::clamp<int32_t>(static_cast<int32_t>(std::llround(clamped * 8388607.0)), -8388608, 8388607);
            const uint32_t shifted = static_cast<uint32_t>(q) << 8;
            dst[0] = static_cast<uint8_t>(shifted & 0xFFu);
            dst[1] = static_cast<uint8_t>((shifted >> 8) & 0xFFu);
            dst[2] = static_cast<uint8_t>((shifted >> 16) & 0xFFu);
            dst[3] = static_cast<uint8_t>((shifted >> 24) & 0xFFu);
        } else {
            const int64_t q = std::clamp<int64_t>(static_cast<int64_t>(std::llround(clamped * 2147483647.0)), -2147483648LL, 2147483647LL);
            const uint32_t u = static_cast<uint32_t>(static_cast<int32_t>(q));
            dst[0] = static_cast<uint8_t>(u & 0xFFu);
            dst[1] = static_cast<uint8_t>((u >> 8) & 0xFFu);
            dst[2] = static_cast<uint8_t>((u >> 16) & 0xFFu);
            dst[3] = static_cast<uint8_t>((u >> 24) & 0xFFu);
        }
    }

    template <int SubslotBytes, bool LeftJustify24, bool ApplyTpdf>
    void packSameRateBlock(const float* inData, int numFrames, int dstCh, double balL, double balR, uint8_t* outData) {
        const size_t dstFrameBytes = static_cast<size_t>(dstCh) * static_cast<size_t>(SubslotBytes);
        if (dstCh == 2) {
            for (int f = 0; f < numFrames; ++f) {
                const float* inFrame = inData + static_cast<size_t>(f) * 2u;
                uint8_t* outFrame = outData + static_cast<size_t>(f) * dstFrameBytes;
                packSampleSpec<SubslotBytes, LeftJustify24, ApplyTpdf>(static_cast<double>(inFrame[0]) * balL, outFrame);
                packSampleSpec<SubslotBytes, LeftJustify24, ApplyTpdf>(static_cast<double>(inFrame[1]) * balR, outFrame + SubslotBytes);
            }
            return;
        }
        for (int f = 0; f < numFrames; ++f) {
            const float* inFrame = inData + static_cast<size_t>(f) * static_cast<size_t>(dstCh);
            uint8_t* outFrame = outData + static_cast<size_t>(f) * dstFrameBytes;
            for (int c = 0; c < dstCh; ++c) {
                const double chBal = (dstCh >= 2 && c == 0) ? balL
                                   : (dstCh >= 2 && c == 1) ? balR : 1.0;
                packSampleSpec<SubslotBytes, LeftJustify24, ApplyTpdf>(
                    static_cast<double>(inFrame[c]) * chBal,
                    outFrame + static_cast<size_t>(c) * static_cast<size_t>(SubslotBytes));
            }
        }
    }

    template <int SubslotBytes, bool LeftJustify24, bool ApplyTpdf>
    size_t resampleAndPackBlock(const float* inData, int chunkInFrames, int dstCh,
                                double step, double balL, double balR) {
        const size_t dstFrameBytes = static_cast<size_t>(dstCh) * static_cast<size_t>(SubslotBytes);
        const size_t estOutFrames = static_cast<size_t>(std::ceil(static_cast<double>(chunkInFrames) / step)) + 16u;
        const size_t minBufBytes = estOutFrames * dstFrameBytes;
        if (scratchOut.size() < minBufBytes) {
            scratchOut.resize(minBufBytes);
        }

        size_t outOff = 0;
        size_t bufCap = scratchOut.size();
        uint8_t* outBase = scratchOut.data();

        for (int inIdx = 0; inIdx < chunkInFrames; ++inIdx) {
            const float* nextFrame = inData + static_cast<size_t>(inIdx) * static_cast<size_t>(dstCh);
            while (resamplePhase < 1.0) {
                if (outOff + dstFrameBytes > bufCap) {
                    bufCap = std::max(bufCap * 2u, outOff + dstFrameBytes * 16u);
                    scratchOut.resize(bufCap);
                    outBase = scratchOut.data();
                }
                uint8_t* outFrame = outBase + outOff;
                const double t = resamplePhase;
                const double invT = 1.0 - t;
                if (dstCh == 2) {
                    const double interpL = static_cast<double>(prevSample[0]) * invT + static_cast<double>(nextFrame[0]) * t;
                    const double interpR = static_cast<double>(prevSample[1]) * invT + static_cast<double>(nextFrame[1]) * t;
                    packSampleSpec<SubslotBytes, LeftJustify24, ApplyTpdf>(interpL * balL, outFrame);
                    packSampleSpec<SubslotBytes, LeftJustify24, ApplyTpdf>(interpR * balR, outFrame + SubslotBytes);
                } else {
                    for (int c = 0; c < dstCh; ++c) {
                        const double interp = static_cast<double>(prevSample[c]) * invT +
                                              static_cast<double>(nextFrame[c]) * t;
                        const double chBal = (dstCh >= 2 && c == 0) ? balL
                                           : (dstCh >= 2 && c == 1) ? balR : 1.0;
                        packSampleSpec<SubslotBytes, LeftJustify24, ApplyTpdf>(
                            interp * chBal,
                            outFrame + static_cast<size_t>(c) * static_cast<size_t>(SubslotBytes));
                    }
                }
                outOff += dstFrameBytes;
                resamplePhase += step;
            }
            resamplePhase -= 1.0;
            for (int c = 0; c < dstCh; ++c) prevSample[c] = nextFrame[c];
        }
        return outOff;
    }

    int writePcm(const uint8_t* src, int byteLen, int srcRate, int srcChannels, int srcEncoding) {
        std::lock_guard<std::mutex> lock(producerMutex);
        if (!running.load(std::memory_order_acquire) || fatalError.load(std::memory_order_acquire)) {
            return -1;
        }
        if (flushing.load(std::memory_order_acquire) ||
            flushReqSeq.load(std::memory_order_acquire) != flushAckSeq.load(std::memory_order_acquire)) {
            return 0;
        }
        const int srcSampleBytes = (srcEncoding == kEncPcm16) ? 2
                                 : (srcEncoding == kEncPcm24Packed) ? 3
                                 : (srcEncoding == kEncPcm32 || srcEncoding == kEncPcmFloat) ? 4
                                 : 0;
        if (srcSampleBytes == 0 || srcChannels <= 0 || srcChannels > 32 || srcRate <= 0 || srcRate > 1536000) return -2;
        const int srcFrameBytes = srcSampleBytes * srcChannels;
        const int numInFrames = byteLen / srcFrameBytes;
        if (numInFrames <= 0) return 0;

        // Back-pressure against configured target buffer (plus small headroom so ISO thread never starves)
        const int targetMs = std::clamp(targetBufferMs.load(std::memory_order_relaxed), 50, 3000);
        const uint32_t maxBufferedBytes = msToBytes(targetMs + 120);
        if (ring.availableRead() >= maxBufferedBytes) {
            return 0;
        }

        const float balL = leftBalance.load(std::memory_order_relaxed);
        const float balR = rightBalance.load(std::memory_order_relaxed);
        const bool isBalanceCentered = (std::fabs(balL - 1.0f) < 1e-6f) && (std::fabs(balR - 1.0f) < 1e-6f);
        const bool isBitExactPass =
            (srcRate == outSampleRate) &&
            (srcChannels == outChannels) &&
            isBalanceCentered &&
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
        const uint32_t availWrite = ring.availableWrite();
        const uint32_t safetyPadBytes = 16u * static_cast<uint32_t>(dstFrameBytes);
        if (availWrite <= safetyPadBytes) {
            return 0;
        }
        const uint32_t maxOutFrames = (availWrite - safetyPadBytes) / static_cast<uint32_t>(dstFrameBytes);
        if (maxOutFrames == 0) {
            return 0;
        }

        // Lossless integer bit-widening fast path (16->24P, 16->32C/32, 24P->32C/32):
        // zero float decode, zero rounding, exact MSB alignment.
        const bool canIntWiden =
            (srcRate == outSampleRate) &&
            (srcChannels == outChannels) &&
            isBalanceCentered &&
            ((srcEncoding == kEncPcm16 && (outSubslotBytes == 3 || outSubslotBytes == 4)) ||
             (srcEncoding == kEncPcm24Packed && outSubslotBytes == 4));
        if (canIntWiden) {
            const int chunkFrames = std::min<int>(numInFrames, static_cast<int>(std::min<uint32_t>(maxOutFrames, 65536u)));
            if (chunkFrames <= 0) return 0;
            const size_t totalSamples = static_cast<size_t>(chunkFrames) * static_cast<size_t>(outChannels);
            const size_t outBytes = static_cast<size_t>(chunkFrames) * static_cast<size_t>(dstFrameBytes);
            if (scratchOut.size() < outBytes) scratchOut.resize(outBytes);
            uint8_t* dst = scratchOut.data();
            if (srcEncoding == kEncPcm16 && outSubslotBytes == 3) {
                for (size_t i = 0; i < totalSamples; ++i) {
                    const uint8_t* s = src + i * 2u;
                    uint8_t* d = dst + i * 3u;
                    d[0] = 0u;
                    d[1] = s[0];
                    d[2] = s[1];
                }
            } else if (srcEncoding == kEncPcm16 && outSubslotBytes == 4) {
                for (size_t i = 0; i < totalSamples; ++i) {
                    const uint8_t* s = src + i * 2u;
                    uint8_t* d = dst + i * 4u;
                    d[0] = 0u;
                    d[1] = 0u;
                    d[2] = s[0];
                    d[3] = s[1];
                }
            } else {
                // 24-bit packed LE -> 32-bit container (MSB left-justified)
                for (size_t i = 0; i < totalSamples; ++i) {
                    const uint8_t* s = src + i * 3u;
                    uint8_t* d = dst + i * 4u;
                    d[0] = 0u;
                    d[1] = s[0];
                    d[2] = s[1];
                    d[3] = s[2];
                }
            }
            ring.write(dst, static_cast<uint32_t>(outBytes));
            return chunkFrames * srcFrameBytes;
        }

        const double rateRatio = static_cast<double>(outSampleRate) / static_cast<double>(srcRate);
        // Dynamically split oversized input chunks so upsampling never deadlocks against ring capacity
        const double maxInByOut = std::floor(static_cast<double>(maxOutFrames) / std::max(1e-6, rateRatio));
        const int chunkInFrames = std::min<int>(
            numInFrames,
            static_cast<int>(std::min<double>(maxInByOut, 65536.0)));
        if (chunkInFrames <= 0) {
            return 0;
        }

        decodeSourceToFloat(src, chunkInFrames, srcChannels, srcEncoding, scratchIn);
        const int dstCh = outChannels;
        const bool wantTpdf = tpdfEnabled.load(std::memory_order_relaxed) && (outSubslotBytes == 2) &&
                              (srcEncoding != kEncPcm16 || !isBalanceCentered || srcRate != outSampleRate);
        const bool leftJust24 = (outSubslotBytes == 4 && outBitDepth <= 24);
        const double dBalL = static_cast<double>(balL);
        const double dBalR = static_cast<double>(balR);

        if (srcRate == outSampleRate) {
            const size_t outBytes = static_cast<size_t>(chunkInFrames) * static_cast<size_t>(dstFrameBytes);
            if (scratchOut.size() < outBytes) scratchOut.resize(outBytes);
            uint8_t* dst = scratchOut.data();
            if (outSubslotBytes == 2) {
                if (wantTpdf) packSameRateBlock<2, false, true>(scratchIn.data(), chunkInFrames, dstCh, dBalL, dBalR, dst);
                else          packSameRateBlock<2, false, false>(scratchIn.data(), chunkInFrames, dstCh, dBalL, dBalR, dst);
            } else if (outSubslotBytes == 3) {
                packSameRateBlock<3, false, false>(scratchIn.data(), chunkInFrames, dstCh, dBalL, dBalR, dst);
            } else if (leftJust24) {
                packSameRateBlock<4, true, false>(scratchIn.data(), chunkInFrames, dstCh, dBalL, dBalR, dst);
            } else {
                packSameRateBlock<4, false, false>(scratchIn.data(), chunkInFrames, dstCh, dBalL, dBalR, dst);
            }
            ring.write(dst, static_cast<uint32_t>(outBytes));
            return chunkInFrames * srcFrameBytes;
        }

        // Fractional linear interpolation resampler across chunk boundaries (pre-allocated scratchOut, hoisted format dispatch)
        const double step = static_cast<double>(srcRate) / static_cast<double>(outSampleRate);
        if (!havePrev) {
            prevSample.assign(static_cast<size_t>(dstCh), 0.0f);
            currSample.assign(static_cast<size_t>(dstCh), 0.0f);
            for (int c = 0; c < dstCh; ++c) prevSample[c] = scratchIn[c];
            havePrev = true;
            resamplePhase = 0.0;
        }

        size_t writtenOutBytes = 0;
        if (outSubslotBytes == 2) {
            if (wantTpdf) writtenOutBytes = resampleAndPackBlock<2, false, true>(scratchIn.data(), chunkInFrames, dstCh, step, dBalL, dBalR);
            else          writtenOutBytes = resampleAndPackBlock<2, false, false>(scratchIn.data(), chunkInFrames, dstCh, step, dBalL, dBalR);
        } else if (outSubslotBytes == 3) {
            writtenOutBytes = resampleAndPackBlock<3, false, false>(scratchIn.data(), chunkInFrames, dstCh, step, dBalL, dBalR);
        } else if (leftJust24) {
            writtenOutBytes = resampleAndPackBlock<4, true, false>(scratchIn.data(), chunkInFrames, dstCh, step, dBalL, dBalR);
        } else {
            writtenOutBytes = resampleAndPackBlock<4, false, false>(scratchIn.data(), chunkInFrames, dstCh, step, dBalL, dBalR);
        }

        if (writtenOutBytes > 0) {
            ring.write(scratchOut.data(), static_cast<uint32_t>(writtenOutBytes));
        }
        return chunkInFrames * srcFrameBytes;
    }

    void handlePendingFlushOnIsoThread() {
        const uint32_t req = flushReqSeq.load(std::memory_order_acquire);
        if (req != flushAckSeq.load(std::memory_order_relaxed)) {
            ring.clear();
            playedFrames.store(0, std::memory_order_relaxed);
            primed.store(false, std::memory_order_release);
            rampEnv = 0.0f;
            currentBufferMs.store(0, std::memory_order_relaxed);
            minBufferMs.store(-1, std::memory_order_relaxed);
            flushAckSeq.store(req, std::memory_order_release);
        }
    }

    void fillOutUrb(UrbSlot& slot) {
        handlePendingFlushOnIsoThread();

        const int frameBytes = outFrameBytes();
        const int maxFramesPerPkt = std::max(1, outMaxPacketSize / frameBytes);
        const double packetsPerSec = 1000000.0 / static_cast<double>(std::max(125, packetPeriodUs));
        const double nominalFramesPerPkt = effectiveRateHz / packetsPerSec;

        const bool isPaused = paused.load(std::memory_order_acquire) || flushing.load(std::memory_order_acquire);
        const bool isEos = eos.load(std::memory_order_acquire);
        const uint32_t availNow = ring.availableRead();
        const int32_t curMs = bytesToMs(availNow);
        currentBufferMs.store(curMs, std::memory_order_relaxed);

        bool isPrimed = primed.load(std::memory_order_acquire);
        if (!isPrimed && !isPaused) {
            const int primeMs = std::min(std::max(40, targetBufferMs.load(std::memory_order_relaxed) / 2), 120);
            if (curMs >= primeMs || (isEos && availNow > 0)) {
                isPrimed = true;
                primed.store(true, std::memory_order_release);
                minBufferMs.store(curMs, std::memory_order_relaxed);
            }
        }
        if (isPrimed && !isPaused && !isEos) {
            int32_t prevMin = minBufferMs.load(std::memory_order_relaxed);
            if (prevMin < 0 || curMs < prevMin) {
                minBufferMs.store(curMs, std::memory_order_relaxed);
            }
        }

        size_t offset = 0;
        for (int p = 0; p < slot.numPackets; ++p) {
            framePhaseAcc += nominalFramesPerPkt;
            int frames = static_cast<int>(std::floor(framePhaseAcc + 1e-9));
            frames = std::clamp(frames, 1, maxFramesPerPkt);
            framePhaseAcc = std::clamp(framePhaseAcc - static_cast<double>(frames), -2.0, 2.0);
            uint32_t pktBytes = static_cast<uint32_t>(frames * frameBytes);
            if (offset + pktBytes > slot.buf.size()) {
                const size_t rem = (offset < slot.buf.size()) ? (slot.buf.size() - offset) : 0u;
                pktBytes = static_cast<uint32_t>((rem / static_cast<size_t>(frameBytes)) * static_cast<size_t>(frameBytes));
                if (pktBytes == 0) {
                    slot.urb->iso_frame_desc[p].length = 0;
                    slot.urb->iso_frame_desc[p].actual_length = 0;
                    slot.urb->iso_frame_desc[p].status = 0;
                    continue;
                }
            }

            uint8_t* dst = slot.buf.data() + offset;
            if (isPaused || !isPrimed) {
                std::memset(dst, 0, pktBytes);
                rampEnv = 0.0f;
            } else {
                const uint32_t got = ring.read(dst, pktBytes);
                if (got < pktBytes) {
                    std::memset(dst + got, 0, pktBytes - got);
                    if (!isEos) {
                        xruns.fetch_add(1, std::memory_order_relaxed);
                        isPrimed = false;
                        primed.store(false, std::memory_order_release);
                        rampEnv = 0.0f;
                    }
                }
                if (got > 0) {
                    playedFrames.fetch_add(static_cast<int64_t>(got / static_cast<uint32_t>(frameBytes)), std::memory_order_relaxed);
                    // Attenuate immediately. Ramp up over 10 ms only after hardware confirmation.
                    const float goal = targetGain.load(std::memory_order_acquire);
                    smoothedGain = std::min(smoothedGain, goal);
                    if (rampEnv < 1.0f || smoothedGain < 1.0f) {
                        const int gotFrames = static_cast<int>(got / static_cast<uint32_t>(frameBytes));
                        const float step = 1.0f / std::max(1.0f, static_cast<float>(outSampleRate) * 0.004f);
                        const float rise = step * 0.4f;
                        const bool dither = tpdfEnabled.load(std::memory_order_relaxed);
                        for (int f = 0; f < gotFrames; ++f) {
                            rampEnv = std::min(1.0f, rampEnv + step);
                            smoothedGain = std::min(goal, smoothedGain + rise);
                            const double gain = static_cast<double>(rampEnv) * smoothedGain;
                            if (gain == 1.0) break; // remaining samples are bit-exact
                            for (int c = 0; c < outChannels; ++c) {
                                uint8_t* sp = dst + (f * outChannels + c) * outSubslotBytes;
                                if (outSubslotBytes == 2) {
                                    int16_t v = static_cast<int16_t>(static_cast<uint16_t>(sp[0]) | (static_cast<uint16_t>(sp[1]) << 8));
                                    const double noise = dither && gain > 0 ? outputRng.nextTpdf() : 0.0;
                                    const int scaled = std::clamp<int>(static_cast<int>(std::lrint(v * gain + noise)), -32768, 32767);
                                    sp[0] = static_cast<uint8_t>(scaled & 0xFF);
                                    sp[1] = static_cast<uint8_t>((scaled >> 8) & 0xFF);
                                } else if (outSubslotBytes == 3) {
                                    const uint32_t raw24 = static_cast<uint32_t>(sp[0]) |
                                                           (static_cast<uint32_t>(sp[1]) << 8) |
                                                           (static_cast<uint32_t>(sp[2]) << 16);
                                    const int32_t v = (raw24 & 0x800000u)
                                        ? static_cast<int32_t>(raw24 | 0xFF000000u)
                                        : static_cast<int32_t>(raw24);
                                    int32_t scaled = static_cast<int32_t>(std::lrint(static_cast<double>(v) * gain));
                                    sp[0] = static_cast<uint8_t>(scaled & 0xFF);
                                    sp[1] = static_cast<uint8_t>((scaled >> 8) & 0xFF);
                                    sp[2] = static_cast<uint8_t>((scaled >> 16) & 0xFF);
                                } else if (outSubslotBytes == 4) {
                                    int32_t v = static_cast<int32_t>(
                                        static_cast<uint32_t>(sp[0]) | (static_cast<uint32_t>(sp[1]) << 8) |
                                        (static_cast<uint32_t>(sp[2]) << 16) | (static_cast<uint32_t>(sp[3]) << 24));
                                    int32_t scaled = static_cast<int32_t>(std::llround(static_cast<double>(v) * gain));
                                    uint32_t u = static_cast<uint32_t>(scaled);
                                    if (outBitDepth <= 24) u &= 0xffffff00u;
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
        }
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

        const int usbFd = ownedFd;
        const uint64_t myTag = activeSessionTag;
        if (usbFd < 0) {
            fatalError.store(true, std::memory_order_release);
            lastErrno.store(EBADF, std::memory_order_release);
            return;
        }

        const int pktPerUrb = highSpeed
            ? std::clamp(8000 / std::max(125, packetPeriodUs), 8, kMaxPacketsPerUrb) // ~8ms per URB
            : 8; // 8ms on Full-Speed
        const size_t maxUrbBytes = static_cast<size_t>(pktPerUrb) * static_cast<size_t>(std::max(16, outMaxPacketSize));

        std::vector<std::unique_ptr<UrbSlot>> outSlots;
        outSlots.reserve(kOutUrbCount);
        for (int i = 0; i < kOutUrbCount; ++i) {
            auto s = std::make_unique<UrbSlot>();
            s->numPackets = pktPerUrb;
            s->sessionTag = myTag;
            s->buf.resize(maxUrbBytes, 0);
            s->urb = static_cast<struct usbdevfs_urb*>(
                std::calloc(1, sizeof(struct usbdevfs_urb) + static_cast<size_t>(pktPerUrb) * sizeof(struct usbdevfs_iso_packet_desc)));
            if (!s->urb) {
                fatalError.store(true, std::memory_order_release);
                lastErrno.store(ENOMEM, std::memory_order_release);
                return;
            }
            s->urb->type = USBDEVFS_URB_TYPE_ISO;
            s->urb->endpoint = static_cast<unsigned char>(outEpAddr & 0xFF);
            s->urb->flags = USBDEVFS_URB_ISO_ASAP;
            s->urb->buffer = s->buf.data();
            s->urb->number_of_packets = pktPerUrb;
            s->urb->usercontext = s.get();
            outSlots.push_back(std::move(s));
        }

        std::unique_ptr<UrbSlot> fbSlot;
        const bool useFeedback = (feedbackEpAddr != 0);
        if (useFeedback) {
            fbSlot = std::make_unique<UrbSlot>();
            fbSlot->isFeedback = true;
            fbSlot->numPackets = 1;
            fbSlot->sessionTag = myTag;
            fbSlot->buf.resize(static_cast<size_t>(std::max(4, feedbackMaxPacket)), 0);
            fbSlot->urb = static_cast<struct usbdevfs_urb*>(
                std::calloc(1, sizeof(struct usbdevfs_urb) + sizeof(struct usbdevfs_iso_packet_desc)));
            if (fbSlot->urb) {
                fbSlot->urb->type = USBDEVFS_URB_TYPE_ISO;
                fbSlot->urb->endpoint = static_cast<unsigned char>((feedbackEpAddr & 0x7F) | 0x80);
                fbSlot->urb->flags = USBDEVFS_URB_ISO_ASAP;
                fbSlot->urb->buffer = fbSlot->buf.data();
                fbSlot->urb->buffer_length = static_cast<int>(fbSlot->buf.size());
                fbSlot->urb->number_of_packets = 1;
                fbSlot->urb->iso_frame_desc[0].length = static_cast<unsigned int>(fbSlot->buf.size());
                fbSlot->urb->usercontext = fbSlot.get();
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
            if (ioctl(usbFd, USBDEVFS_SUBMITURB, slot.urb) < 0) {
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
        for (auto& s : outSlots) {
            if (!submitSlot(*s)) break;
        }
        if (useFeedback && fbSlot && fbSlot->urb && !fatalError.load(std::memory_order_acquire)) {
            submitSlot(*fbSlot);
        }

        struct pollfd pfd{};
        pfd.fd = usbFd;
        pfd.events = POLLOUT;

        while (running.load(std::memory_order_acquire) && !fatalError.load(std::memory_order_acquire)) {
            handlePendingFlushOnIsoThread();
            const int pr = poll(&pfd, 1, 10);
            handlePendingFlushOnIsoThread();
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
                if (ioctl(usbFd, USBDEVFS_REAPURBNDELAY, &reaped) < 0) {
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
                if (slot->sessionTag != myTag) {
                    // Safely retired an orphaned URB from a prior stream without touching active state
                    continue;
                }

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
                    completedOutUrbs.fetch_add(1, std::memory_order_release);
                    isoPackets.fetch_add(slot->numPackets, std::memory_order_relaxed);
                    if (running.load(std::memory_order_acquire) && !fatalError.load(std::memory_order_acquire)) {
                        if (!submitSlot(*slot)) break;
                    }
                }
            }
        }

        // Discard and reap any remaining in-flight URBs safely before returning
        for (auto& s : outSlots) {
            if (s && s->inFlight && s->urb) ioctl(usbFd, USBDEVFS_DISCARDURB, s->urb);
        }
        if (fbSlot && fbSlot->inFlight && fbSlot->urb) {
            ioctl(usbFd, USBDEVFS_DISCARDURB, fbSlot->urb);
        }

        auto hasInFlight = [&]() -> bool {
            if (fbSlot && fbSlot->inFlight) return true;
            for (const auto& s : outSlots) {
                if (s && s->inFlight) return true;
            }
            return false;
        };

        const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(600);
        bool deviceGone = false;
        while (hasInFlight() && !deviceGone) {
            while (true) {
                struct usbdevfs_urb* reaped = nullptr;
                if (ioctl(usbFd, USBDEVFS_REAPURBNDELAY, &reaped) == 0) {
                    if (reaped && reaped->usercontext) {
                        static_cast<UrbSlot*>(reaped->usercontext)->inFlight = false;
                    }
                    continue;
                }
                const int err = errno;
                if (err == EINTR) continue;
                if (err == EAGAIN) break;
                if (err == ENODEV || err == ENXIO || err == EBADF) {
                    deviceGone = true;
                }
                break;
            }
            if (!hasInFlight() || deviceGone) break;
            const auto now = std::chrono::steady_clock::now();
            if (now >= deadline) break;
            const int64_t rem = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count();
            const int waitMs = static_cast<int>(std::clamp<int64_t>(rem, 1, 25));
            const int pr = poll(&pfd, 1, waitMs);
            if (pr < 0 && errno != EINTR) break;
            if (pr > 0 && (pfd.revents & (POLLERR | POLLHUP | POLLNVAL)) != 0) {
                deviceGone = true;
            }
        }

        // Keep any unreaped URBs alive until reaped later or the underlying USB device fd is closed
        for (auto& s : outSlots) {
            if (s && s->inFlight) {
                LOGW("Retaining unreaped OUT URB to prevent kernel DMA UAF");
                orphanedUrbs.push_back(std::move(s));
            }
        }
        if (fbSlot && fbSlot->inFlight) {
            LOGW("Retaining unreaped feedback URB to prevent kernel DMA UAF");
            orphanedUrbs.push_back(std::move(fbSlot));
        }

        handlePendingFlushOnIsoThread();
        currentBufferMs.store(0, std::memory_order_relaxed);
    }

    void pruneRetiredOrphansLocked() {
        orphanedUrbs.erase(
            std::remove_if(orphanedUrbs.begin(), orphanedUrbs.end(),
                [](const std::unique_ptr<UrbSlot>& s) { return !s || !s->inFlight; }),
            orphanedUrbs.end());
    }

    void stopLocked(bool releaseBuffers = true) {
        running.store(false, std::memory_order_release);
        if (threadStarted) {
            pthread_join(isoThread, nullptr);
            threadStarted = false;
        }
        if (ownedFd >= 0) {
            close(ownedFd);
            ownedFd = -1;
        }
        pruneRetiredOrphansLocked();
        {
            std::lock_guard<std::mutex> prodLock(producerMutex);
            if (releaseBuffers) {
                ring.release();
                std::vector<float>().swap(scratchIn);
                std::vector<uint8_t>().swap(scratchOut);
            } else {
                ring.clear();
            }
            resetProducerState();
            primed.store(false, std::memory_order_release);
            flushing.store(false, std::memory_order_release);
            flushAckSeq.store(flushReqSeq.load(std::memory_order_acquire), std::memory_order_release);
        }
        currentBufferMs.store(0, std::memory_order_relaxed);
    }

    bool start(int usbFd, int epAddr, int maxPkt, int rate, int channels, int bitDepth,
               int subslotBytes, int periodUs, int fbEpAddr, int fbMaxPkt, bool isHighSpeed) {
        std::lock_guard<std::mutex> lock(lifecycleMutex);
        // Keep ring & scratch allocations across consecutive tracks when restarting stream
        stopLocked(false);
        if (usbFd < 0 || epAddr <= 0 || (epAddr & 0x80) != 0 || (epAddr & 0x0F) == 0) return false;
        if (channels < 1 || channels > 32) return false;
        if (subslotBytes < 2 || subslotBytes > 4) return false;
        if (bitDepth < 8 || bitDepth > 32 || bitDepth > subslotBytes * 8) return false;
        if (rate < 8000 || rate > 1536000) return false;
        const int frameBytes = channels * subslotBytes;
        if (maxPkt < frameBytes || maxPkt > 65536) return false;

        const int dupFd = dup(usbFd);
        if (dupFd < 0) {
            lastErrno.store(errno, std::memory_order_release);
            return false;
        }
        ownedFd = dupFd;
        activeSessionTag++;
        outEpAddr = epAddr;
        outMaxPacketSize = maxPkt;
        outSampleRate = rate;
        outChannels = channels;
        outBitDepth = bitDepth;
        outSubslotBytes = subslotBytes;
        packetPeriodUs = std::clamp(periodUs, 125, 1000);
        feedbackEpAddr = fbEpAddr;
        feedbackMaxPacket = std::clamp(fbMaxPkt, 3, 16);
        highSpeed = isHighSpeed;

        effectiveRateHz = static_cast<double>(rate);
        framePhaseAcc = 0.0;
        primed.store(false, std::memory_order_release);
        rampEnv = 0.0f;
        smoothedGain = targetGain.load(std::memory_order_acquire);
        const uint32_t desiredRingBytes = computeDynamicRingBytes(rate, frameBytes);
        {
            std::lock_guard<std::mutex> prodLock(producerMutex);
            if (!ring.allocate(desiredRingBytes)) {
                close(ownedFd);
                ownedFd = -1;
                lastErrno.store(ENOMEM, std::memory_order_release);
                return false;
            }
            resetProducerState();
            flushReqSeq.store(0, std::memory_order_relaxed);
            flushAckSeq.store(0, std::memory_order_relaxed);
            flushing.store(false, std::memory_order_release);
        }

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
            close(ownedFd);
            ownedFd = -1;
            std::lock_guard<std::mutex> prodLock(producerMutex);
            ring.release();
            return false;
        }
        threadStarted = true;
        LOGI("Started USB ISO stream: ep=0x%02x mps=%d rate=%d ch=%d bits=%d/%dB period=%dus hs=%d fb=0x%02x",
             outEpAddr, outMaxPacketSize, outSampleRate, outChannels, outBitDepth, outSubslotBytes,
             packetPeriodUs, highSpeed ? 1 : 0, feedbackEpAddr);
        return true;
    }

    void stop() {
        std::lock_guard<std::mutex> lock(lifecycleMutex);
        stopLocked(true);
    }

    void flush() {
        std::lock_guard<std::mutex> lock(producerMutex);
        resetProducerState();
        eos.store(false, std::memory_order_release);
        playedFrames.store(0, std::memory_order_relaxed);
        primed.store(false, std::memory_order_release);
        currentBufferMs.store(0, std::memory_order_relaxed);
        flushing.store(true, std::memory_order_release);
        const uint32_t targetSeq = flushReqSeq.fetch_add(1, std::memory_order_acq_rel) + 1u;
        if (running.load(std::memory_order_acquire) && !fatalError.load(std::memory_order_acquire)) {
            const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(80);
            while (flushAckSeq.load(std::memory_order_acquire) != targetSeq &&
                   running.load(std::memory_order_acquire) &&
                   !fatalError.load(std::memory_order_acquire)) {
                if (std::chrono::steady_clock::now() >= deadline) break;
                usleep(1000);
            }
        }
        if (flushAckSeq.load(std::memory_order_acquire) != targetSeq &&
            (!running.load(std::memory_order_acquire) || fatalError.load(std::memory_order_acquire))) {
            ring.clear();
            flushAckSeq.store(targetSeq, std::memory_order_release);
        }
        flushing.store(false, std::memory_order_release);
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
    if (eng) eng->flush();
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
    if (eng) eng->targetGain.store(std::clamp(static_cast<float>(linearGain), 0.0f, 1.0f), std::memory_order_release);
}

// Called only on the USB control worker before restoring unity hardware gain.
// Wait out all submitted packets plus one possibly being filled. Never wait on the ISO thread.
JNIEXPORT jboolean JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeAwaitVolumeDrain(JNIEnv*, jclass, jlong handle) {
    auto* eng = fromHandle(handle);
    if (!eng) return JNI_FALSE;
    const uint32_t start = eng->completedOutUrbs.load(std::memory_order_acquire);
    for (int i = 0; i < 200; ++i) {
        if (!eng->running.load(std::memory_order_acquire) ||
            eng->completedOutUrbs.load(std::memory_order_acquire) - start > kOutUrbCount) return JNI_TRUE;
        usleep(1000);
    }
    return JNI_FALSE;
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
    if (offset > arrLen || length > arrLen - offset) return -2;
    jbyte* ptr = env->GetByteArrayElements(pcmArray, nullptr);
    if (!ptr) return -3;
    const int written = eng->writePcm(
        reinterpret_cast<const uint8_t*>(ptr + offset), length, srcRate, srcChannels, srcEncoding);
    env->ReleaseByteArrayElements(pcmArray, ptr, JNI_ABORT);
    return static_cast<jint>(written);
}

JNIEXPORT jint JNICALL
Java_com_feng_usbaudio_FengUsbNative_nativeWritePcmDirect(
    JNIEnv* env, jclass, jlong handle,
    jobject directBuf, jint offset, jint length,
    jint srcRate, jint srcChannels, jint srcEncoding) {
    auto* eng = fromHandle(handle);
    if (!eng || !directBuf || length <= 0 || offset < 0) return 0;
    void* rawPtr = env->GetDirectBufferAddress(directBuf);
    const jlong cap = env->GetDirectBufferCapacity(directBuf);
    if (!rawPtr || cap <= 0) return -3;
    if (static_cast<jlong>(offset) > cap || static_cast<jlong>(length) > cap - static_cast<jlong>(offset)) return -2;
    const int written = eng->writePcm(
        reinterpret_cast<const uint8_t*>(rawPtr) + offset, length, srcRate, srcChannels, srcEncoding);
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
