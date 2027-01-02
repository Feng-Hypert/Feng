import UIKit
import Capacitor
import MediaPlayer
import AVFoundation
import WebKit
import UniformTypeIdentifiers
import WidgetKit
import AVKit
import CoreMedia
import CoreVideo
import CoreText
import ImageIO
import Security

let fengURLScheme = Bundle.main.object(forInfoDictionaryKey: "FengURLScheme") as? String ?? "fengmusic"

// Native iOS Picture-in-Picture Floating Desktop Lyrics Bar (AVSampleBufferDisplayLayer, 24fps R->L smooth marquee)
@available(iOS 15.0, *)
final class FengPiPLyricsManager: NSObject, AVPictureInPictureControllerDelegate, AVPictureInPictureSampleBufferPlaybackDelegate {
    private let canvasW: Int = 720
    private let canvasH: Int = 88
    private let displayLayer = AVSampleBufferDisplayLayer()
    private let renderQueue = DispatchQueue(label: "com.feng.music.pip.render", qos: .userInteractive)
    private let rgbColorSpace = CGColorSpaceCreateDeviceRGB()
    private var pixelBufferPool: CVPixelBufferPool?
    private var hostView: UIView?
    private var pipController: AVPictureInPictureController?
    private var renderTimer: DispatchSourceTimer?
    private var pendingPauseWork: DispatchWorkItem?

    private var isEnabled: Bool = false
    private var isPlaying: Bool = false
    private var isPiPActive: Bool = false
    private var currentTitle: String = "FENG MUSIC"
    private var currentLyric: String = ""
    private var scrollX: CGFloat = 0
    private var holdFrames: Int = 0
    private var measuredLyricWidth: CGFloat = 0
    private var needsScroll: Bool = false
    private var lastRenderedKey: String = ""

    var onTogglePlay: ((Bool) -> Void)?

    func attach(to window: UIWindow?) {
        guard let win = window else { return }
        if hostView == nil {
            let v = UIView(frame: CGRect(x: 0, y: 0, width: 144, height: 18))
            v.alpha = 0.015
            v.isUserInteractionEnabled = false
            v.clipsToBounds = true
            displayLayer.frame = v.bounds
            displayLayer.videoGravity = .resizeAspect
            v.layer.addSublayer(displayLayer)
            win.addSubview(v)
            hostView = v
        } else if hostView?.superview !== win {
            hostView?.removeFromSuperview()
            if let v = hostView { win.addSubview(v) }
        }
        if pipController == nil, AVPictureInPictureController.isPictureInPictureSupported() {
            let source = AVPictureInPictureController.ContentSource(
                sampleBufferDisplayLayer: displayLayer,
                playbackDelegate: self
            )
            let ctrl = AVPictureInPictureController(contentSource: source)
            ctrl.delegate = self
            ctrl.requiresLinearPlayback = true
            ctrl.canStartPictureInPictureAutomaticallyFromInline = isEnabled
            pipController = ctrl
        }
    }

    func setEnabled(_ enabled: Bool, startNow: Bool = false, window: UIWindow? = nil) {
        isEnabled = enabled
        if enabled {
            attach(to: window)
            pipController?.canStartPictureInPictureAutomaticallyFromInline = true
            let playingSnap = isPlaying
            let pipSnap = isPiPActive
            let scrollSnap = needsScroll
            renderQueue.async { [weak self] in
                guard let self = self else { return }
                self.enqueueCurrentFrameOnRenderQueue(force: true)
                if pipSnap && playingSnap && scrollSnap {
                    self.startRenderLoopIfNeededOnRenderQueue()
                } else {
                    self.stopRenderLoopOnRenderQueue()
                }
            }
            if startNow, let ctrl = pipController, !ctrl.isPictureInPictureActive {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) { [weak self] in
                    guard let self = self, self.isEnabled else { return }
                    self.renderQueue.async { [weak self] in
                        self?.enqueueCurrentFrameOnRenderQueue(force: true)
                    }
                    if let c = self.pipController, c.isPictureInPicturePossible, !c.isPictureInPictureActive {
                        c.startPictureInPicture()
                    }
                }
            }
        } else {
            pipController?.canStartPictureInPictureAutomaticallyFromInline = false
            if let ctrl = pipController, ctrl.isPictureInPictureActive {
                ctrl.stopPictureInPicture()
            }
            renderQueue.async { [weak self] in
                self?.stopRenderLoopOnRenderQueue()
            }
        }
    }

    func updateTrackState(title: String, lyric: String, isPlaying: Bool) {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanLyric = lyric.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveLyric = cleanLyric.isEmpty ? (cleanTitle.isEmpty ? "FENG MUSIC" : cleanTitle) : cleanLyric
        let resolvedTitle = cleanTitle.isEmpty ? "FENG MUSIC" : cleanTitle
        let playChanged = (isPlaying != self.isPlaying)
        self.isPlaying = isPlaying
        if playChanged {
            pipController?.invalidatePlaybackState()
        }
        let enabledSnap = isEnabled
        let pipSnap = isPiPActive
        renderQueue.async { [weak self] in
            guard let self = self else { return }
            let lyricChanged = (effectiveLyric != self.currentLyric)
            self.currentTitle = resolvedTitle
            if lyricChanged {
                self.currentLyric = effectiveLyric
                self.scrollX = 0
                self.holdFrames = 14
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: UIFont.systemFont(ofSize: 34, weight: .semibold)
                ]
                self.measuredLyricWidth = (effectiveLyric as NSString).size(withAttributes: attrs).width
                self.needsScroll = self.measuredLyricWidth > CGFloat(self.canvasW - 56)
            }
            if enabledSnap || pipSnap {
                if lyricChanged || playChanged {
                    self.enqueueCurrentFrameOnRenderQueue(force: lyricChanged)
                }
                if pipSnap && isPlaying && self.needsScroll {
                    self.startRenderLoopIfNeededOnRenderQueue()
                } else {
                    self.stopRenderLoopOnRenderQueue()
                }
            }
        }
    }

    func stopAll() {
        isPlaying = false
        pipController?.invalidatePlaybackState()
        if let ctrl = pipController, ctrl.isPictureInPictureActive {
            ctrl.stopPictureInPicture()
        }
        renderQueue.async { [weak self] in
            self?.stopRenderLoopOnRenderQueue()
        }
    }

    private func startRenderLoopIfNeededOnRenderQueue() {
        guard renderTimer == nil else { return }
        let t = DispatchSource.makeTimerSource(queue: renderQueue)
        t.schedule(deadline: .now() + 0.042, repeating: 0.042, leeway: .milliseconds(8))
        t.setEventHandler { [weak self] in
            guard let self = self else { return }
            guard self.isEnabled || self.isPiPActive else {
                self.stopRenderLoopOnRenderQueue()
                return
            }
            if self.isPlaying && self.needsScroll {
                if self.holdFrames > 0 {
                    // Stationary hold phase: skip pixel buffer allocation & redraw completely
                    self.holdFrames -= 1
                    return
                }
                let loopSpan = self.measuredLyricWidth + 140.0
                self.scrollX += 2.6
                if self.scrollX >= loopSpan {
                    self.scrollX = 0
                    self.holdFrames = 10
                }
                self.enqueueCurrentFrameOnRenderQueue(force: false)
            }
        }
        t.resume()
        renderTimer = t
    }

    private func stopRenderLoopOnRenderQueue() {
        renderTimer?.cancel()
        renderTimer = nil
    }

    private func ensurePixelBufferPool() -> CVPixelBufferPool? {
        if let pool = pixelBufferPool { return pool }
        let poolAttrs: [CFString: Any] = [
            kCVPixelBufferPoolMinimumBufferCountKey: 3
        ]
        let pbAttrs: [CFString: Any] = [
            kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey: canvasW,
            kCVPixelBufferHeightKey: canvasH,
            kCVPixelBufferCGImageCompatibilityKey: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey: true,
            kCVPixelBufferIOSurfacePropertiesKey: NSDictionary()
        ]
        var created: CVPixelBufferPool?
        if CVPixelBufferPoolCreate(kCFAllocatorDefault, poolAttrs as CFDictionary, pbAttrs as CFDictionary, &created) == kCVReturnSuccess {
            pixelBufferPool = created
            return created
        }
        return nil
    }

    private func enqueueCurrentFrameOnRenderQueue(force: Bool = false) {
        let displayLyric = currentLyric.isEmpty ? currentTitle : currentLyric
        let scrollBucket = needsScroll ? Int((scrollX * 2.0).rounded()) : 0
        let frameKey = "\(displayLyric)|\(scrollBucket)|\(needsScroll ? 1 : 0)"
        if !force && frameKey == lastRenderedKey && displayLayer.status != .failed {
            return
        }
        guard let sample = makeSampleBuffer(displayLyric: displayLyric) else { return }
        lastRenderedKey = frameKey
        if displayLayer.status == .failed {
            displayLayer.flush()
        }
        displayLayer.enqueue(sample)
    }

    private func makeSampleBuffer(displayLyric: String) -> CMSampleBuffer? {
        var pixelBuffer: CVPixelBuffer?
        let status: CVReturn
        if let pool = ensurePixelBufferPool() {
            status = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pixelBuffer)
        } else {
            let attrs: [CFString: Any] = [
                kCVPixelBufferCGImageCompatibilityKey: true,
                kCVPixelBufferCGBitmapContextCompatibilityKey: true,
                kCVPixelBufferIOSurfacePropertiesKey: NSDictionary()
            ]
            status = CVPixelBufferCreate(
                kCFAllocatorDefault,
                canvasW,
                canvasH,
                kCVPixelFormatType_32BGRA,
                attrs as CFDictionary,
                &pixelBuffer
            )
        }
        guard status == kCVReturnSuccess, let pb = pixelBuffer else { return nil }

        CVPixelBufferLockBaseAddress(pb, [])
        if let baseAddr = CVPixelBufferGetBaseAddress(pb) {
            let bytesPerRow = CVPixelBufferGetBytesPerRow(pb)
            let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
            if let ctx = CGContext(
                data: baseAddr,
                width: canvasW,
                height: canvasH,
                bitsPerComponent: 8,
                bytesPerRow: bytesPerRow,
                space: rgbColorSpace,
                bitmapInfo: bitmapInfo
            ) {
                let w = CGFloat(canvasW)
                let h = CGFloat(canvasH)

                // Ultra-slim, low-glare dark-slate backdrop to minimize visual distraction
                ctx.setFillColor(red: 0.035, green: 0.045, blue: 0.068, alpha: 1.0)
                ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))

                let gradColors = [
                    UIColor(red: 0.22, green: 0.78, blue: 0.96, alpha: 0.10).cgColor,
                    UIColor(red: 0.035, green: 0.045, blue: 0.068, alpha: 0.0).cgColor
                ] as CFArray
                let gradLocs: [CGFloat] = [0.0, 1.0]
                if let grad = CGGradient(colorsSpace: rgbColorSpace, colors: gradColors, locations: gradLocs) {
                    ctx.drawRadialGradient(
                        grad,
                        startCenter: CGPoint(x: w * 0.5, y: h * 0.5),
                        startRadius: 6,
                        endCenter: CGPoint(x: w * 0.5, y: h * 0.5),
                        endRadius: w * 0.52,
                        options: []
                    )
                }

                // Pure CoreText rendering on background renderQueue (thread-safe, zero UIKit context stack)
                let ctFont = CTFontCreateUIFontForLanguage(.system, 34, nil) ?? CTFontCreateWithName("HelveticaNeue-Medium" as CFString, 34, nil)
                let fgColor = UIColor.white.withAlphaComponent(0.88).cgColor
                let attrStr = NSAttributedString(
                    string: displayLyric,
                    attributes: [
                        NSAttributedString.Key(kCTFontAttributeName as String): ctFont,
                        NSAttributedString.Key(kCTForegroundColorAttributeName as String): fgColor
                    ]
                )
                let ctLine = CTLineCreateWithAttributedString(attrStr)
                var ascent: CGFloat = 0
                var descent: CGFloat = 0
                let lineW = CGFloat(CTLineGetTypographicBounds(ctLine, &ascent, &descent, nil))
                let baselineY = (h - (ascent + descent)) * 0.5 + descent

                ctx.saveGState()
                ctx.clip(to: CGRect(x: 24, y: 12, width: w - 48, height: 64))
                ctx.setShadow(offset: CGSize(width: 0, height: -1), blur: 4, color: UIColor.black.withAlphaComponent(0.5).cgColor)
                ctx.textMatrix = .identity
                if !needsScroll {
                    let drawX = max(28, (w - lineW) * 0.5)
                    ctx.textPosition = CGPoint(x: drawX, y: baselineY)
                    CTLineDraw(ctLine, ctx)
                } else {
                    let loopSpan = max(measuredLyricWidth, lineW) + 140.0
                    let baseX = 28.0 - scrollX
                    ctx.textPosition = CGPoint(x: baseX, y: baselineY)
                    CTLineDraw(ctLine, ctx)
                    ctx.textPosition = CGPoint(x: baseX + loopSpan, y: baselineY)
                    CTLineDraw(ctLine, ctx)
                }
                ctx.restoreGState()
            }
        }
        CVPixelBufferUnlockBaseAddress(pb, [])

        var formatDesc: CMVideoFormatDescription?
        guard CMVideoFormatDescriptionCreateForImageBuffer(
            allocator: kCFAllocatorDefault,
            imageBuffer: pb,
            formatDescriptionOut: &formatDesc
        ) == OSStatus(0), let fmt = formatDesc else { return nil }

        var timing = CMSampleTimingInfo(
            duration: CMTime(value: 1, timescale: 24),
            presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()),
            decodeTimeStamp: .invalid
        )
        var sampleBuf: CMSampleBuffer?
        guard CMSampleBufferCreateReadyWithImageBuffer(
            allocator: kCFAllocatorDefault,
            imageBuffer: pb,
            formatDescription: fmt,
            sampleTiming: &timing,
            sampleBufferOut: &sampleBuf
        ) == OSStatus(0), let sb = sampleBuf else { return nil }

        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: true) {
            let dict = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
            CFDictionarySetValue(
                dict,
                Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
                Unmanaged.passUnretained(kCFBooleanTrue).toOpaque()
            )
        }
        return sb
    }

    // MARK: - AVPictureInPictureControllerDelegate
    func pictureInPictureControllerDidStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        pendingPauseWork?.cancel()
        pendingPauseWork = nil
        isPiPActive = true
        let playingSnap = isPlaying
        renderQueue.async { [weak self] in
            guard let self = self else { return }
            self.enqueueCurrentFrameOnRenderQueue(force: true)
            if playingSnap && self.needsScroll {
                self.startRenderLoopIfNeededOnRenderQueue()
            }
        }
    }

    func pictureInPictureControllerWillStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        // Tapping 'X' on PiP triggers setPlaying(false) — cancel pending pause so closing PiP never pauses music!
        pendingPauseWork?.cancel()
        pendingPauseWork = nil
    }

    func pictureInPictureControllerDidStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        pendingPauseWork?.cancel()
        pendingPauseWork = nil
        isPiPActive = false
        renderQueue.async { [weak self] in
            self?.stopRenderLoopOnRenderQueue()
        }
    }

    // MARK: - AVPictureInPictureSampleBufferPlaybackDelegate
    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, setPlaying playing: Bool) {
        pendingPauseWork?.cancel()
        pendingPauseWork = nil
        if playing {
            onTogglePlay?(true)
        } else {
            let work = DispatchWorkItem { [weak self] in
                guard let self = self else { return }
                self.pendingPauseWork = nil
                self.onTogglePlay?(false)
            }
            pendingPauseWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.22, execute: work)
        }
    }

    func pictureInPictureControllerTimeRangeForPlayback(_ pictureInPictureController: AVPictureInPictureController) -> CMTimeRange {
        return CMTimeRange(start: .zero, duration: .positiveInfinity)
    }

    func pictureInPictureControllerIsPlaybackPaused(_ pictureInPictureController: AVPictureInPictureController) -> Bool {
        return !isPlaying
    }

    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, didTransitionToRenderSize newRenderSize: CMVideoDimensions) {}

    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, skipByInterval skipInterval: CMTime, completion completionHandler: @escaping () -> Void) {
        completionHandler()
    }
}

private func finiteDouble(_ value: Any?, fallback: Double = 0.0, min lo: Double? = nil, max hi: Double? = nil) -> Double {
    let raw: Double
    if let d = value as? Double {
        raw = d
    } else if let n = value as? NSNumber {
        raw = n.doubleValue
    } else {
        raw = fallback
    }
    var out = raw.isFinite ? raw : fallback
    if let lo = lo, out < lo { out = lo }
    if let hi = hi, out > hi { out = hi }
    return out
}

private func safeRoundedInt(_ value: Double, fallback: Int = 0, min lo: Int = 0, max hi: Int = 1_000_000_000) -> Int {
    guard value.isFinite else { return fallback }
    let rounded = value.rounded()
    let effHi = min(hi, 1_000_000_000)
    let effLo = max(lo, -1_000_000_000)
    if rounded <= Double(effLo) { return effLo }
    if rounded >= Double(effHi) { return effHi }
    return Int(rounded)
}

private func safeFramePosition(_ seconds: Double, sampleRate: Double, maxFrame: AVAudioFramePosition) -> AVAudioFramePosition {
    guard seconds.isFinite, sampleRate.isFinite, sampleRate > 0, maxFrame >= 0 else { return 0 }
    let raw = seconds * sampleRate
    guard raw.isFinite, raw > 0 else { return 0 }
    if raw >= Double(Int64.max / 2) || raw >= Double(maxFrame) { return maxFrame }
    return min(maxFrame, max(0, AVAudioFramePosition(raw)))
}

private func jsStringLiteral(_ s: String) -> String {
    if let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
       let arrStr = String(data: data, encoding: .utf8),
       arrStr.count >= 2 {
        return String(arrStr.dropFirst().dropLast())
    }
    return "\"\""
}

// Native AVAudioEngine Dual-Deck Player with 5-Band EQ, Spatial Reverb, Overlapping Crossfade / Gapless, and Smooth Gain Ramp
final class FengAudioEnginePlayer {
    private let engine = AVAudioEngine()
    private let playerNode = AVAudioPlayerNode()
    private let playerNodeB = AVAudioPlayerNode()
    private let timePitch = AVAudioUnitTimePitch()
    private let timePitchB = AVAudioUnitTimePitch()
    private let crossfadeMixer = AVAudioMixerNode()
    private let eqNode = AVAudioUnitEQ(numberOfBands: 20)
    private let reverbNode = AVAudioUnitReverb()
    private var activeDeckIsB = false
    private var activePlayer: AVAudioPlayerNode { activeDeckIsB ? playerNodeB : playerNode }
    private var inactivePlayer: AVAudioPlayerNode { activeDeckIsB ? playerNode : playerNodeB }
    private var activePitch: AVAudioUnitTimePitch { activeDeckIsB ? timePitchB : timePitch }
    private var inactivePitch: AVAudioUnitTimePitch { activeDeckIsB ? timePitch : timePitchB }
    private var audioFile: AVAudioFile?
    private var currentFileURL: URL?
    private var armedNextFile: AVAudioFile?
    private var armedNextURL: URL?
    private var armedNextTrackId: String = ""
    private var armedNextFrames: AVAudioFramePosition = 0
    private var armedSmartOverlapSec: Double = 0.0
    private var armedSmartHeadTrimFrames: AVAudioFramePosition = 0
    private var armedStartTempoRatio: Float = 1.0
    private var isGaplessChained = false
    private var currentFormat: AVAudioFormat?
    private var sampleRate: Double = 44100.0
    private var totalFrames: AVAudioFramePosition = 0
    private var seekOffsetFrames: AVAudioFramePosition = 0
    private var scheduleGeneration: Int = 0
    private var isRunningPlay = false
    private var isConfigured = false
    private var currentRate: Float = 1.0
    private var targetVolume: Float = 1.0
    private var reverbPresetName: String = "off"
    private var transitionMode: String = "gapless"
    private var smartBeatMatchEnabled: Bool = true
    private var crossfadeEnabled = false
    private var crossfadeSecs: Double = 0.0
    private var isCrossfading = false
    private var crossfadeTimer: Timer?
    private var rampTimer: Timer?
    private var timeTimer: DispatchSourceTimer?
    private var energyMonitorDesired = false
    private var energyTapInstalled = false
    private var configChangeObserver: NSObjectProtocol?

    private final class EnergyTapState {
        var lastEmitAt: TimeInterval = 0
        var bassLp: Float = 0
        var lastRms: Float = -1
        var lastBass: Float = -1
    }

    var currentAudioSpec: [String: Any] = [:]
    var onTimeUpdate: ((Double, Double) -> Void)?
    var onEnded: (() -> Void)?
    var onGaplessTransition: ((String, Double, Bool, Double) -> Void)?
    var onCrossfadeCancelled: (() -> Void)?
    var onAudioEnergy: ((Float, Float) -> Void)?
    var onEngineStartFailed: (() -> Void)?

    deinit {
        if let obs = configChangeObserver {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    func setEnergyMonitoringEnabled(_ enabled: Bool) {
        energyMonitorDesired = enabled
        if enabled {
            installEnergyTapIfNeeded()
        } else {
            removeEnergyTapIfNeeded()
        }
    }

    private func installEnergyTapIfNeeded() {
        guard energyMonitorDesired, isConfigured, !energyTapInstalled, isRunningPlay, engine.isRunning else { return }
        let outFmt = engine.mainMixerNode.outputFormat(forBus: 0)
        guard outFmt.sampleRate > 0, outFmt.channelCount > 0 else { return }
        energyTapInstalled = true
        // Dedicated per-tap state accessed exclusively on the CoreAudio tap thread (eliminates main/audio data race)
        let tapState = EnergyTapState()
        engine.mainMixerNode.installTap(onBus: 0, bufferSize: 1024, format: nil) { [weak self] buffer, _ in
            guard let self = self else { return }
            let now = ProcessInfo.processInfo.systemUptime
            if now - tapState.lastEmitAt < 0.092 { return }
            guard let chData = buffer.floatChannelData else { return }
            let frames = Int(buffer.frameLength)
            guard frames > 0 else { return }
            let ptr = chData[0]
            let step = frames >= 256 ? 4 : 1
            var sumSq: Float = 0
            var bassSq: Float = 0
            var lp = tapState.bassLp
            var count = 0
            var i = 0
            while i < frames {
                let s = ptr[i]
                if s.isFinite {
                    sumSq += s * s
                    lp += 0.12 * (s - lp)
                    bassSq += lp * lp
                    count += 1
                }
                i += step
            }
            tapState.bassLp = lp.isFinite ? lp : 0
            guard count > 0 else { return }
            let rawRms = sqrt(sumSq / Float(count))
            let rawBass = sqrt(bassSq / Float(count))
            guard rawRms.isFinite && rawBass.isFinite else { return }
            let normRms = min(1.0, max(0.0, (rawRms - 0.015) * 3.2))
            let normBass = min(1.0, max(0.0, (rawBass - 0.012) * 3.8))
            if abs(normRms - tapState.lastRms) < 0.015 &&
               abs(normBass - tapState.lastBass) < 0.015 &&
               (now - tapState.lastEmitAt) < 0.35 {
                return
            }
            tapState.lastRms = normRms
            tapState.lastBass = normBass
            tapState.lastEmitAt = now
            DispatchQueue.main.async { [weak self] in
                guard let self = self, self.isRunningPlay, self.energyMonitorDesired else { return }
                self.onAudioEnergy?(normRms, normBass)
            }
        }
    }

    private func removeEnergyTapIfNeeded() {
        guard energyTapInstalled else { return }
        energyTapInstalled = false
        engine.mainMixerNode.removeTap(onBus: 0)
    }

    var duration: Double {
        guard sampleRate > 0, totalFrames > 0 else { return 0 }
        return Double(totalFrames) / sampleRate
    }

    var isPlaying: Bool {
        return isRunningPlay && activePlayer.isPlaying
    }

    var currentTime: Double {
        guard sampleRate > 0 else { return 0 }
        if isRunningPlay,
           let nodeTime = activePlayer.lastRenderTime,
           let playerTime = activePlayer.playerTime(forNodeTime: nodeTime) {
            let frames = seekOffsetFrames + playerTime.sampleTime
            let sec = Double(max(0, frames)) / sampleRate
            return min(duration > 0 ? duration : sec, sec)
        }
        return min(duration > 0 ? duration : 0, Double(max(0, seekOffsetFrames)) / sampleRate)
    }

    private func setupEngineIfNeeded() {
        guard !isConfigured else { return }
        isConfigured = true
        engine.attach(playerNode)
        engine.attach(playerNodeB)
        engine.attach(timePitch)
        engine.attach(timePitchB)
        engine.attach(crossfadeMixer)
        engine.attach(eqNode)
        engine.attach(reverbNode)

        let freqs: [Float] = [60, 230, 910, 3600, 14000]
        for i in 0..<5 {
            let band = eqNode.bands[i]
            band.frequency = freqs[i]
            band.bandwidth = 1.0
            band.gain = 0
            band.bypass = false
            if i == 0 {
                band.filterType = .lowShelf
            } else if i == 4 {
                band.filterType = .highShelf
            } else {
                band.filterType = .parametric
            }
        }
        for i in 5..<20 {
            let band = eqNode.bands[i]
            band.filterType = .parametric
            band.frequency = 1000
            band.bandwidth = 1.0
            band.gain = 0
            band.bypass = true
        }
        eqNode.bypass = true
        reverbNode.wetDryMix = 0
        reverbNode.bypass = true

        engine.connect(playerNode, to: timePitch, format: nil)
        engine.connect(timePitch, to: crossfadeMixer, format: nil)
        engine.connect(playerNodeB, to: timePitchB, format: nil)
        engine.connect(timePitchB, to: crossfadeMixer, format: nil)
        engine.connect(crossfadeMixer, to: eqNode, format: nil)
        engine.connect(eqNode, to: reverbNode, format: nil)
        engine.connect(reverbNode, to: engine.mainMixerNode, format: nil)

        if configChangeObserver == nil {
            configChangeObserver = NotificationCenter.default.addObserver(
                forName: .AVAudioEngineConfigurationChange,
                object: engine,
                queue: .main
            ) { [weak self] _ in
                self?.handleEngineConfigurationChange()
            }
        }
    }

    private func ensureEngineRunning() -> Bool {
        if engine.isRunning { return true }
        engine.prepare()
        do {
            try engine.start()
            return engine.isRunning
        } catch {
            return false
        }
    }

    private func handleEngineConfigurationChange() {
        guard isConfigured else { return }
        let wasPlaying = isRunningPlay
        let savedSec = currentTime
        cancelCrossfade()
        removeEnergyTapIfNeeded()
        timeTimer?.cancel()
        timeTimer = nil
        scheduleGeneration += 1
        playerNode.stop()
        playerNodeB.stop()
        isRunningPlay = false
        guard audioFile != nil, let fmt = currentFormat else { return }
        seekOffsetFrames = safeFramePosition(savedSec, sampleRate: sampleRate, maxFrame: max(0, totalFrames - 1))
        engine.disconnectNodeOutput(activePlayer)
        engine.disconnectNodeOutput(activePitch)
        engine.connect(activePlayer, to: activePitch, format: fmt)
        engine.connect(activePitch, to: crossfadeMixer, format: fmt)
        engine.prepare()
        if wasPlaying {
            if ensureEngineRunning(), scheduleFromOffset(autoPlay: true) {
                startTimeTimer()
                installEnergyTapIfNeeded()
            } else {
                onEngineStartFailed?()
            }
        }
    }

    private func buildAudioSpec(url: URL, file: AVAudioFile, fmt: AVAudioFormat) -> [String: Any] {
        let fileSettings = file.fileFormat.settings
        let extUpper = url.pathExtension.uppercased()
        let bitDepth = (fileSettings[AVLinearPCMBitDepthKey] as? Int) ?? (extUpper == "FLAC" || extUpper == "WAV" ? 16 : 0)
        var spec: [String: Any] = [
            "codec": extUpper.isEmpty ? "AUDIO" : extUpper,
            "sampleRate": Int(round(fmt.sampleRate)),
            "channels": Int(fmt.channelCount)
        ]
        if bitDepth > 0 { spec["bitDepth"] = bitDepth }
        let dur = fmt.sampleRate > 0 ? Double(file.length) / fmt.sampleRate : 0
        if let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
           let fileSize = attrs[.size] as? NSNumber,
           dur > 1.0 {
            let bps = Int(round((fileSize.doubleValue * 8.0) / dur))
            if bps > 0 { spec["bitrate"] = bps }
        }
        return spec
    }

    private func cancelCrossfade(notify: Bool = true) {
        let wasCrossfading = isCrossfading
        crossfadeTimer?.invalidate()
        crossfadeTimer = nil
        isCrossfading = false
        if isConfigured {
            inactivePlayer.stop()
            playerNode.volume = 1.0
            playerNodeB.volume = 1.0
            timePitch.pitch = 0.0
            timePitchB.pitch = 0.0
            timePitch.rate = currentRate
            timePitchB.rate = currentRate
        }
        if wasCrossfading && notify {
            onCrossfadeCancelled?()
        }
    }

    private func applySpatialReverb(_ preset: String) {
        let normalized = preset.isEmpty ? "off" : preset
        if normalized != reverbPresetName {
            reverbPresetName = normalized
            switch normalized {
            case "hall":
                reverbNode.loadFactoryPreset(.largeHall2)
            case "livehouse":
                reverbNode.loadFactoryPreset(.mediumChamber)
            case "vinyl_room":
                reverbNode.loadFactoryPreset(.smallRoom)
            case "midnight":
                reverbNode.loadFactoryPreset(.cathedral)
            default:
                break
            }
        }
        switch normalized {
        case "hall":
            reverbNode.wetDryMix = 28
            reverbNode.bypass = false
        case "livehouse":
            reverbNode.wetDryMix = 24
            reverbNode.bypass = false
        case "vinyl_room":
            reverbNode.wetDryMix = 18
            reverbNode.bypass = false
        case "midnight":
            reverbNode.wetDryMix = 34
            reverbNode.bypass = false
        default:
            reverbNode.wetDryMix = 0
            reverbNode.bypass = true
        }
    }

    func load(url: URL, resumeTime: Double, rate: Float, autoPlay: Bool) -> Bool {
        guard url.isFileURL else { return false }
        stop()
        setupEngineIfNeeded()
        do {
            let file = try AVAudioFile(forReading: url)
            let fmt = file.processingFormat
            guard fmt.sampleRate > 0, file.length > 0 else { return false }
            self.activeDeckIsB = false
            self.audioFile = file
            self.currentFileURL = url
            self.currentFormat = fmt
            self.sampleRate = fmt.sampleRate
            self.totalFrames = file.length
            self.currentRate = rate.isFinite ? max(0.25, min(2.0, rate)) : 1.0
            self.timePitch.rate = self.currentRate
            self.timePitchB.rate = self.currentRate
            self.playerNode.volume = 1.0
            self.playerNodeB.volume = 1.0
            self.seekOffsetFrames = safeFramePosition(resumeTime, sampleRate: fmt.sampleRate, maxFrame: max(0, file.length - 1))
            self.currentAudioSpec = buildAudioSpec(url: url, file: file, fmt: fmt)

            // Safely remove tap, pause & reconnect active deck into crossfadeMixer with file format
            removeEnergyTapIfNeeded()
            if engine.isRunning {
                engine.pause()
            }
            engine.disconnectNodeOutput(playerNode)
            engine.disconnectNodeOutput(timePitch)
            engine.connect(playerNode, to: timePitch, format: fmt)
            engine.connect(timePitch, to: crossfadeMixer, format: fmt)
            engine.prepare()
            if autoPlay {
                if ensureEngineRunning() && scheduleFromOffset(autoPlay: true) {
                    startTimeTimer()
                    installEnergyTapIfNeeded()
                } else {
                    scheduleFromOffset(autoPlay: false)
                }
            } else {
                scheduleFromOffset(autoPlay: false)
            }
            return true
        } catch {
            self.audioFile = nil
            self.currentFormat = nil
            return false
        }
    }

    private func resetArmedNextMetadata() {
        armedNextFile = nil
        armedNextURL = nil
        armedNextTrackId = ""
        armedNextFrames = 0
        armedSmartOverlapSec = 0.0
        armedSmartHeadTrimFrames = 0
        armedStartTempoRatio = 1.0
        isGaplessChained = false
    }

    private struct FileEdgeMetrics {
        let silenceSec: Double
        let rmsDb: Double
        let slopeDbPerSec: Double
        let bpm: Double
        let beatConfidence: Double
        let beatPhaseSec: Double
    }

    private func scanFileEdgeMetrics(url: URL, scanTail: Bool) -> FileEdgeMetrics? {
        guard url.isFileURL else { return nil }
        guard let scanFile = try? AVAudioFile(forReading: url) else { return nil }
        let fmt = scanFile.processingFormat
        let sr = fmt.sampleRate
        let total = scanFile.length
        guard sr > 0, total > 0 else { return nil }

        let windowSec: Double = scanTail ? 8.0 : 6.0
        let targetFrames = min(total, AVAudioFramePosition(sr * windowSec))
        guard targetFrames > 0 else { return nil }
        let startFrame: AVAudioFramePosition = scanTail ? max(0, total - targetFrames) : 0
        scanFile.framePosition = startFrame

        let frameLen = max(128, Int(round(sr * 0.05)))
        let hopLen = max(64, Int(round(sr * 0.01)))
        let chunkCap: AVAudioFrameCount = 4096
        guard let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: chunkCap) else { return nil }

        var frameRms: [Double] = []
        var accSq: Double = 0.0
        var accCount: Int = 0
        var hopEnv: [Double] = []
        var hopSq: Double = 0.0
        var hopCnt: Int = 0
        var remaining = targetFrames

        while remaining > 0 {
            let toRead = AVAudioFrameCount(min(AVAudioFramePosition(chunkCap), remaining))
            buf.frameLength = 0
            do {
                try scanFile.read(into: buf, frameCount: toRead)
            } catch {
                break
            }
            let got = Int(buf.frameLength)
            if got <= 0 { break }
            remaining -= AVAudioFramePosition(got)
            guard let ch0 = buf.floatChannelData?[0] else { continue }
            for i in 0..<got {
                let s = Double(ch0[i])
                let s2 = s * s
                accSq += s2
                accCount += 1
                if accCount >= frameLen {
                    frameRms.append(sqrt(accSq / Double(accCount)))
                    accSq = 0.0
                    accCount = 0
                }
                hopSq += s2
                hopCnt += 1
                if hopCnt >= hopLen {
                    hopEnv.append(sqrt(hopSq / Double(hopCnt)))
                    hopSq = 0.0
                    hopCnt = 0
                }
            }
        }
        if accCount > 0 {
            frameRms.append(sqrt(accSq / Double(accCount)))
        }
        guard !frameRms.isEmpty else { return nil }

        let silenceLin = pow(10.0, -42.0 / 20.0)
        let toDb: (Double) -> Double = { v in v > 1e-6 ? 20.0 * log10(v) : -96.0 }

        var silentCount = 0
        if scanTail {
            for v in frameRms.reversed() {
                if v < silenceLin { silentCount += 1 } else { break }
            }
        } else {
            for v in frameRms {
                if v < silenceLin { silentCount += 1 } else { break }
            }
        }
        let silenceSec = min(scanTail ? 10.0 : 6.0, Double(silentCount) * 0.05)

        let activeStart = scanTail ? max(0, max(1, frameRms.count - silentCount) - 80) : min(frameRms.count, silentCount)
        let activeEnd = scanTail ? max(1, frameRms.count - silentCount) : min(frameRms.count, activeStart + 80)
        var sumSq = 0.0
        var cnt = 0
        if activeEnd > activeStart {
            for idx in activeStart..<activeEnd {
                sumSq += frameRms[idx] * frameRms[idx]
                cnt += 1
            }
        }
        let rmsDb = toDb(sqrt(sumSq / Double(max(1, cnt))))

        var slope = 0.0
        if scanTail && cnt >= 8 {
            let half = cnt / 2
            var s1 = 0.0
            var s2 = 0.0
            for idx in activeStart..<(activeStart + half) { s1 += frameRms[idx] * frameRms[idx] }
            for idx in (activeStart + half)..<activeEnd { s2 += frameRms[idx] * frameRms[idx] }
            let db1 = toDb(sqrt(s1 / Double(max(1, half))))
            let db2 = toDb(sqrt(s2 / Double(max(1, cnt - half))))
            let dt = max(0.25, Double(half) * 0.05)
            slope = (db2 - db1) / dt
        }

        // S7-2 Onset-flux autocorrelation BPM & beat phase estimator (65..175 BPM)
        var estBpm = 0.0
        var estConf = 0.0
        var estPhase = 0.0
        let hN = hopEnv.count
        if hN >= 220 {
            var flux = [Double](repeating: 0.0, count: hN)
            var fluxSum = 0.0
            var fluxMax = 0.0
            for idx in 1..<hN {
                let d = hopEnv[idx] - hopEnv[idx - 1]
                let pos = d > 0.0 ? d : 0.0
                flux[idx] = pos
                fluxSum += pos
                if pos > fluxMax { fluxMax = pos }
            }
            let meanFlux = fluxSum / Double(hN)
            if fluxMax >= 0.004 && meanFlux > 1e-6 {
                for idx in 0..<hN { flux[idx] = max(0.0, flux[idx] - meanFlux * 0.85) }
                let lagMin = 34
                let lagMax = min(93, hN / 2 - 1)
                if lagMax > lagMin {
                    var bestLag = lagMin
                    var bestWeighted = 0.0
                    var bestRaw = 0.0
                    var rawSum = 0.0
                    var rawCnt = 0
                    for lag in lagMin...lagMax {
                        var acc = 0.0
                        let limit = hN - lag
                        for idx in 0..<limit { acc += flux[idx] * flux[idx + lag] }
                        let raw = acc / Double(max(1, limit))
                        rawSum += raw
                        rawCnt += 1
                        let candBpm = 6000.0 / Double(lag)
                        let prior = 0.88 + 0.12 * exp(-pow((candBpm - 118.0) / 42.0, 2.0))
                        let w = raw * prior
                        if w > bestWeighted {
                            bestWeighted = w
                            bestRaw = raw
                            bestLag = lag
                        }
                    }
                    let meanRaw = rawSum / Double(max(1, rawCnt))
                    let ratio = meanRaw > 1e-12 ? (bestRaw / meanRaw) : 0.0
                    estConf = max(0.0, min(1.0, (ratio - 1.35) / 2.2))
                    if estConf >= 0.15 {
                        estBpm = 6000.0 / Double(bestLag)
                        var bestPh = 0
                        var bestPhScore = -1.0
                        for ph in 0..<bestLag {
                            var sc = 0.0
                            var k = ph
                            while k < hN {
                                sc += flux[k]
                                k += bestLag
                            }
                            if sc > bestPhScore {
                                bestPhScore = sc
                                bestPh = ph
                            }
                        }
                        estPhase = Double(bestPh) * 0.01
                    }
                }
            }
        }
        return FileEdgeMetrics(silenceSec: silenceSec, rmsDb: rmsDb, slopeDbPerSec: slope, bpm: estBpm, beatConfidence: estConf, beatPhaseSec: estPhase)
    }

    func clearArmedNext() {
        let wasChained = isGaplessChained
        let wasRunning = isRunningPlay
        let wasPlaying = wasRunning && activePlayer.isPlaying
        var curFrames = seekOffsetFrames
        if wasChained, wasRunning,
           let nodeTime = activePlayer.lastRenderTime,
           let pt = activePlayer.playerTime(forNodeTime: nodeTime) {
            curFrames = min(max(0, seekOffsetFrames + pt.sampleTime), max(0, totalFrames - 1))
        }
        resetArmedNextMetadata()
        // Flush any already-queued AVAudioPlayerNode.scheduleFile(nextFile) buffer by rescheduling ONLY the current track
        if wasChained && wasRunning && audioFile != nil && curFrames < totalFrames {
            seekOffsetFrames = curFrames
            scheduleFromOffset(autoPlay: wasPlaying)
        }
    }

    private func handleSegmentCompleted(expectedGen myGen: Int) {
        guard scheduleGeneration == myGen, isRunningPlay else { return }
        if isGaplessChained, let nextF = armedNextFile, !armedNextTrackId.isEmpty {
            let transitionedId = armedNextTrackId
            let nextLen = armedNextFrames
            let nextURL = armedNextURL
            let nextFmt = nextF.processingFormat
            let prevTotal = totalFrames
            let prevSeek = seekOffsetFrames
            audioFile = nextF
            currentFileURL = nextURL
            currentFormat = nextFmt
            sampleRate = nextFmt.sampleRate
            totalFrames = nextLen
            // Exact sample-accurate offset shift across arbitrary consecutive gapless chains (A -> B -> C -> ...)
            seekOffsetFrames = prevSeek - prevTotal
            if let nu = nextURL {
                currentAudioSpec = buildAudioSpec(url: nu, file: nextF, fmt: nextFmt)
            }
            resetArmedNextMetadata()
            onGaplessTransition?(transitionedId, duration, false, 0.0)
            return
        }
        isRunningPlay = false
        seekOffsetFrames = totalFrames
        timeTimer?.cancel()
        timeTimer = nil
        onEnded?()
    }

    func armNextGapless(url: URL, trackId: String) {
        let wantChained = !(crossfadeEnabled && crossfadeSecs >= 0.5)
        if armedNextTrackId == trackId && armedNextURL == url && isGaplessChained == wantChained {
            return
        }
        clearArmedNext()
        guard url.isFileURL, !trackId.isEmpty, isRunningPlay, let curFmt = currentFormat else { return }
        do {
            let nextFile = try AVAudioFile(forReading: url)
            let nFmt = nextFile.processingFormat
            guard nextFile.length > 0 else { return }
            if crossfadeEnabled && crossfadeSecs >= 0.5 {
                // Dual-deck equal-power crossfade supports differing sample rates via crossfadeMixer
                armedNextFile = nextFile
                armedNextURL = url
                armedNextTrackId = trackId
                armedNextFrames = nextFile.length
                isGaplessChained = false
                if transitionMode == "smart" {
                    let outDur = duration
                    let inDur = nFmt.sampleRate > 0 ? Double(nextFile.length) / nFmt.sampleRate : 0.0
                    if outDur >= 20.0 && inDur >= 15.0,
                       let curURL = currentFileURL,
                       let tailM = scanFileEdgeMetrics(url: curURL, scanTail: true),
                       let headM = scanFileEdgeMetrics(url: url, scanTail: false) {
                        var overlap = 3.2
                        if tailM.silenceSec >= 2.0 { overlap += min(2.2, tailM.silenceSec * 0.65) }
                        else if tailM.silenceSec >= 0.8 { overlap += tailM.silenceSec * 0.45 }
                        if tailM.slopeDbPerSec < -2.2 { overlap += min(1.4, abs(tailM.slopeDbPerSec) * 0.25) }
                        if tailM.rmsDb < -22.0 { overlap += 0.85 }
                        else if tailM.rmsDb > -12.0 && headM.rmsDb > -12.0 { overlap -= 1.05 }
                        let delta = abs(tailM.rmsDb - headM.rmsDb)
                        if delta > 6.0 { overlap += min(1.1, (delta - 6.0) * 0.12) }
                        let durCap = min(outDur * 0.22, inDur * 0.22)
                        armedSmartOverlapSec = max(1.5, min(7.0, min(durCap, overlap)))
                        var trimSec = headM.silenceSec > 0.35 ? min(3.5, headM.silenceSec - 0.15) : 0.0
                        armedStartTempoRatio = 1.0
                        if smartBeatMatchEnabled && tailM.beatConfidence >= 0.28 && headM.beatConfidence >= 0.28 && tailM.bpm > 0 && headM.bpm > 0 {
                            var effInBpm = headM.bpm
                            for cand in [headM.bpm * 2.0, headM.bpm * 0.5] {
                                if cand >= 60.0 && cand <= 185.0 && abs(tailM.bpm / cand - 1.0) < abs(tailM.bpm / effInBpm - 1.0) {
                                    effInBpm = cand
                                }
                            }
                            let rawRatio = tailM.bpm / max(1.0, effInBpm)
                            if rawRatio.isFinite && abs(rawRatio - 1.0) <= 0.08 {
                                armedStartTempoRatio = Float(max(0.92, min(1.08, rawRatio)))
                                let inPeriod = 60.0 / effInBpm
                                let remPhase = (headM.beatPhaseSec - trimSec).truncatingRemainder(dividingBy: inPeriod)
                                let normPhase = remPhase < 0.0 ? remPhase + inPeriod : remPhase
                                let phaseAdj = max(0.0, min(0.45, normPhase))
                                trimSec = min(3.8, trimSec + phaseAdj)
                            }
                        }
                        armedSmartHeadTrimFrames = safeFramePosition(trimSec, sampleRate: nFmt.sampleRate, maxFrame: max(0, nextFile.length - 1))
                    } else if outDur >= 20.0 && inDur >= 15.0 {
                        armedSmartOverlapSec = 2.2
                        armedSmartHeadTrimFrames = 0
                        armedStartTempoRatio = 1.0
                    } else {
                        armedSmartOverlapSec = 0.0
                        armedSmartHeadTrimFrames = 0
                        armedStartTempoRatio = 1.0
                    }
                }
                return
            }
            // True 0ms AVAudioPlayerNode gapless chaining requires matching sampleRate & channelCount
            guard abs(nFmt.sampleRate - curFmt.sampleRate) < 1.0,
                  nFmt.channelCount == curFmt.channelCount else { return }
            armedNextFile = nextFile
            armedNextURL = url
            armedNextTrackId = trackId
            armedNextFrames = nextFile.length
            isGaplessChained = true
            let myGen = scheduleGeneration
            activePlayer.scheduleFile(nextFile, at: nil, completionCallbackType: .dataPlayedBack) { [weak self] _ in
                DispatchQueue.main.async {
                    self?.handleSegmentCompleted(expectedGen: myGen)
                }
            }
        } catch {}
    }

    private func beginOverlappingCrossfade(fadeDuration: Double) {
        guard !isCrossfading, let nextFile = armedNextFile, !armedNextTrackId.isEmpty else { return }
        let outPlayer = activePlayer
        let inPlayer = inactivePlayer
        let outPitch = activePitch
        let inPitch = inactivePitch
        let nextTid = armedNextTrackId
        let nextLen = armedNextFrames
        let nextURL = armedNextURL
        let headTrimFrames = max(0, min(max(0, nextLen - 1), armedSmartHeadTrimFrames))
        let startTempoRatio = armedStartTempoRatio
        let useTempoGlide = (transitionMode == "smart" && smartBeatMatchEnabled && abs(startTempoRatio - 1.0) > 0.002)
        let nextFmt = nextFile.processingFormat
        guard nextFmt.sampleRate > 0, nextLen > headTrimFrames else { return }

        isCrossfading = true
        resetArmedNextMetadata()

        inPlayer.stop()
        engine.disconnectNodeOutput(inPlayer)
        engine.disconnectNodeOutput(inPitch)
        engine.connect(inPlayer, to: inPitch, format: nextFmt)
        engine.connect(inPitch, to: crossfadeMixer, format: nextFmt)
        outPitch.pitch = 0.0
        inPitch.pitch = 0.0
        inPitch.rate = useTempoGlide ? max(0.25, min(2.0, currentRate * startTempoRatio)) : currentRate
        inPlayer.volume = 0.0

        guard ensureEngineRunning() else {
            inPlayer.stop()
            inPlayer.volume = 1.0
            outPlayer.volume = 1.0
            isCrossfading = false
            onEngineStartFailed?()
            return
        }

        scheduleGeneration += 1
        let myGen = scheduleGeneration
        let playFrames = max(1, nextLen - headTrimFrames)
        inPlayer.scheduleSegment(
            nextFile,
            startingFrame: headTrimFrames,
            frameCount: AVAudioFrameCount(min(playFrames, AVAudioFramePosition(UInt32.max))),
            at: nil,
            completionCallbackType: .dataPlayedBack
        ) { [weak self] _ in
            DispatchQueue.main.async {
                self?.handleSegmentCompleted(expectedGen: myGen)
            }
        }

        activeDeckIsB = !activeDeckIsB
        audioFile = nextFile
        currentFileURL = nextURL
        currentFormat = nextFmt
        sampleRate = nextFmt.sampleRate
        totalFrames = nextLen
        seekOffsetFrames = headTrimFrames
        if let nu = nextURL {
            currentAudioSpec = buildAudioSpec(url: nu, file: nextFile, fmt: nextFmt)
        }
        let safeFadeDur = fadeDuration.isFinite ? max(0.35, min(10.0, fadeDuration)) : 0.5
        inPlayer.play()
        isRunningPlay = true
        onGaplessTransition?(nextTid, duration, true, safeFadeDur)

        let steps = safeRoundedInt(safeFadeDur / 0.02, fallback: 25, min: 4, max: 500)
        var stepIdx = 0
        crossfadeTimer?.invalidate()
        let timer = Timer(timeInterval: 0.02, repeats: true) { [weak self] t in
            guard let self = self, self.isCrossfading else { t.invalidate(); return }
            stepIdx += 1
            let frac = min(1.0, Double(stepIdx) / Double(steps))
            outPlayer.volume = Float(cos(frac * Double.pi * 0.5))
            inPlayer.volume = Float(sin(frac * Double.pi * 0.5))
            if useTempoGlide {
                let s = frac * frac * (3.0 - 2.0 * frac)
                let inR = startTempoRatio + (1.0 - startTempoRatio) * Float(s)
                let outR: Float = 1.0 + ((1.0 / startTempoRatio) - 1.0) * Float(s * 0.35)
                inPitch.rate = max(0.25, min(2.0, self.currentRate * inR))
                outPitch.rate = max(0.25, min(2.0, self.currentRate * outR))
            }
            if stepIdx >= steps {
                t.invalidate()
                self.crossfadeTimer = nil
                outPlayer.stop()
                outPlayer.volume = 1.0
                inPlayer.volume = 1.0
                outPitch.rate = self.currentRate
                inPitch.rate = self.currentRate
                self.isCrossfading = false
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        crossfadeTimer = timer
    }

    @discardableResult
    private func scheduleFromOffset(autoPlay: Bool) -> Bool {
        guard let file = audioFile else { return false }
        resetArmedNextMetadata()
        scheduleGeneration += 1
        let myGen = scheduleGeneration
        activePlayer.stop()
        let remaining = max(0, totalFrames - seekOffsetFrames)
        guard remaining > 0 else {
            isRunningPlay = false
            return false
        }
        activePlayer.scheduleSegment(
            file,
            startingFrame: seekOffsetFrames,
            frameCount: AVAudioFrameCount(min(remaining, AVAudioFramePosition(UInt32.max))),
            at: nil,
            completionCallbackType: .dataPlayedBack
        ) { [weak self] _ in
            DispatchQueue.main.async {
                self?.handleSegmentCompleted(expectedGen: myGen)
            }
        }
        if autoPlay {
            guard ensureEngineRunning() else {
                isRunningPlay = false
                return false
            }
            activePlayer.play()
            isRunningPlay = true
            return true
        } else {
            isRunningPlay = false
            return true
        }
    }

    @discardableResult
    func play() -> Bool {
        guard audioFile != nil else { return false }
        if totalFrames > 0 && seekOffsetFrames >= totalFrames {
            seekOffsetFrames = 0
        }
        try? AVAudioSession.sharedInstance().setActive(true)
        guard ensureEngineRunning() else {
            isRunningPlay = false
            return false
        }
        if !isRunningPlay {
            guard scheduleFromOffset(autoPlay: true) else { return false }
        } else if !activePlayer.isPlaying {
            activePlayer.play()
        }
        startTimeTimer()
        installEnergyTapIfNeeded()
        return true
    }

    func pause() {
        guard audioFile != nil else { return }
        cancelCrossfade()
        removeEnergyTapIfNeeded()
        let curSec = currentTime
        seekOffsetFrames = safeFramePosition(curSec, sampleRate: sampleRate, maxFrame: max(0, totalFrames - 1))
        isRunningPlay = false
        scheduleGeneration += 1
        timeTimer?.cancel()
        timeTimer = nil
        activePlayer.pause()
        if isConfigured && engine.isRunning {
            engine.pause()
        }
    }

    func suspendEngine() {
        removeEnergyTapIfNeeded()
        timeTimer?.cancel()
        timeTimer = nil
        if isConfigured && engine.isRunning && !isPlaying {
            engine.pause()
        }
    }

    func seek(to seconds: Double) {
        guard audioFile != nil, sampleRate > 0, seconds.isFinite else { return }
        cancelCrossfade()
        let maxSeek = duration > 0.05 ? duration - 0.05 : max(0.0, duration)
        let clamped = max(0.0, duration > 0 ? min(maxSeek, seconds) : seconds)
        let wasPlaying = isPlaying
        seekOffsetFrames = safeFramePosition(clamped, sampleRate: sampleRate, maxFrame: max(0, totalFrames - 1))
        scheduleFromOffset(autoPlay: wasPlaying)
    }

    func setRate(_ rate: Float) {
        currentRate = rate.isFinite ? max(0.25, min(2.0, rate)) : 1.0
        timePitch.rate = currentRate
        timePitchB.rate = currentRate
    }

    func applyFx(eqEnabled: Bool, eqGains: [Float], loudnessGain: Float, fadeFactor: Float, rampSec: Double, reverbPreset: String = "off", fadeEnabled: Bool = false, fadeSecs: Double = 0.0, peqBands: [[String: Any]] = [], eqPreampGain: Float = 1.0, transitionMode: String = "gapless", smartBeatMatchEnabled: Bool = true) {
        setupEngineIfNeeded()
        eqNode.bypass = !eqEnabled
        for i in 0..<min(5, eqGains.count) {
            let g = eqGains[i].isFinite ? eqGains[i] : 0.0
            eqNode.bands[i].gain = eqEnabled ? max(-12.0, min(12.0, g)) : 0.0
            eqNode.bands[i].bypass = !eqEnabled
        }
        let maxFreq = Float(min(20000.0, max(8000.0, sampleRate * 0.45)))
        for idx in 0..<15 {
            let band = eqNode.bands[5 + idx]
            if eqEnabled && idx < peqBands.count {
                let item = peqBands[idx]
                let tStr = ((item["type"] as? String) ?? "PK").uppercased()
                let rawFreq = (item["freq"] as? NSNumber)?.doubleValue ?? 1000.0
                let rawGain = (item["gain"] as? NSNumber)?.doubleValue ?? 0.0
                let rawQ = (item["q"] as? NSNumber)?.doubleValue ?? 1.0
                let safeFreq = Float(max(20.0, min(Double(maxFreq), rawFreq.isFinite ? rawFreq : 1000.0)))
                let safeGain = Float(max(-24.0, min(12.0, rawGain.isFinite ? rawGain : 0.0)))
                let safeQ = max(0.1, min(20.0, rawQ.isFinite ? rawQ : 1.0))
                let bwOct = Float(max(0.05, min(5.0, (2.0 / log(2.0)) * asinh(1.0 / (2.0 * safeQ)))))
                if tStr == "LS" {
                    band.filterType = .lowShelf
                } else if tStr == "HS" {
                    band.filterType = .highShelf
                } else {
                    band.filterType = .parametric
                }
                band.frequency = safeFreq
                band.bandwidth = bwOct
                band.gain = safeGain
                band.bypass = abs(safeGain) < 0.001
            } else {
                band.gain = 0.0
                band.bypass = true
            }
        }
        applySpatialReverb(reverbPreset)
        self.transitionMode = transitionMode
        self.smartBeatMatchEnabled = smartBeatMatchEnabled
        crossfadeEnabled = fadeEnabled
        crossfadeSecs = fadeSecs.isFinite ? max(0.0, min(8.0, fadeSecs)) : 0.0
        let safeLoud = loudnessGain.isFinite ? max(0.0, min(2.0, loudnessGain)) : 1.0
        let safeFade = fadeFactor.isFinite ? max(0.0, min(1.0, fadeFactor)) : 1.0
        let safePreamp = (eqEnabled && eqPreampGain.isFinite) ? max(0.06, min(1.0, eqPreampGain)) : 1.0
        let newVol = max(0.0, min(2.0, safeLoud * safeFade * safePreamp))
        targetVolume = newVol
        rampTimer?.invalidate()
        rampTimer = nil
        let safeRamp = rampSec.isFinite ? max(0.0, min(10.0, rampSec)) : 0.0
        if safeRamp <= 0.04 {
            engine.mainMixerNode.outputVolume = newVol
        } else {
            let startVol = engine.mainMixerNode.outputVolume
            let steps = safeRoundedInt(safeRamp / 0.02, fallback: 2, min: 2, max: 500)
            var stepIdx = 0
            let timer = Timer(timeInterval: 0.02, repeats: true) { [weak self] t in
                guard let self = self else { t.invalidate(); return }
                stepIdx += 1
                let frac = min(1.0, Float(stepIdx) / Float(steps))
                self.engine.mainMixerNode.outputVolume = startVol + (newVol - startVol) * frac
                if stepIdx >= steps {
                    t.invalidate()
                    self.rampTimer = nil
                }
            }
            RunLoop.main.add(timer, forMode: .common)
            rampTimer = timer
        }
    }

    private func startTimeTimer() {
        timeTimer?.cancel()
        let t = DispatchSource.makeTimerSource(queue: .main)
        t.schedule(deadline: .now() + 0.25, repeating: 0.25, leeway: .milliseconds(80))
        t.setEventHandler { [weak self] in
            guard let self = self, self.audioFile != nil else { return }
            let cur = self.currentTime
            let dur = self.duration
            let effFade = self.transitionMode == "smart" ? self.armedSmartOverlapSec : self.crossfadeSecs
            if !self.isCrossfading && self.crossfadeEnabled && effFade >= 0.5 && self.isRunningPlay
                && self.armedNextFile != nil && !self.armedNextTrackId.isEmpty
                && dur > effFade * 2.0 + 1.5 && (dur - cur) <= effFade && (dur - cur) > 0.12 {
                self.beginOverlappingCrossfade(fadeDuration: max(0.35, min(effFade, dur - cur)))
                return
            }
            self.onTimeUpdate?(cur, dur)
        }
        t.resume()
        timeTimer = t
    }

    func stop() {
        cancelCrossfade()
        removeEnergyTapIfNeeded()
        resetArmedNextMetadata()
        scheduleGeneration += 1
        isRunningPlay = false
        timeTimer?.cancel()
        timeTimer = nil
        rampTimer?.invalidate()
        rampTimer = nil
        if isConfigured {
            playerNode.stop()
            playerNodeB.stop()
            playerNode.volume = 1.0
            playerNodeB.volume = 1.0
        }
        activeDeckIsB = false
        audioFile = nil
        currentFileURL = nil
        currentFormat = nil
        currentAudioSpec = [:]
        totalFrames = 0
        seekOffsetFrames = 0
    }
}

final class FengRemoteMediaBridge: NSObject, WKScriptMessageHandler, UITabBarDelegate, UIDocumentPickerDelegate {
    static let shared = FengRemoteMediaBridge()
    static var optionalBridgeNames: [String] = []
    static var optionalBridgeHandler: ((String, Any, FengRemoteMediaBridge) -> Bool)? = nil
    static var optionalURLHandler: ((URL) -> Bool)? = nil
    private var isConfigured = false
    private var isAttached = false
    weak var webView: WKWebView?

    // Keep strong reference to active picker & security-scoped folder URLs across app lifecycle
    private weak var activeFolderPicker: UIDocumentPickerViewController?
    private var isExportingDocument = false
    private var isPickingAudioFiles = false
    private var activeScopedURLs: [String: URL] = [:]
    private let scopedURLsLock = NSLock()
    private let bookmarkDefaultsKey = "feng_security_scoped_folder_bookmarks_v3"
    private var attachRetryCount = 0
    private var gaplessEnabled = true
    private var currentQualityBadge: String = "LOSSLESS"

    private var player: AVPlayer?
    private let enginePlayer = FengAudioEnginePlayer()
    private var useEnginePlayer = false
    private var fxEqEnabled = false
    private var fxEqGains: [Float] = [0, 0, 0, 0, 0]
    private var fxPeqBands: [[String: Any]] = []
    private var fxEqPreampGain: Float = 1.0
    private var fxReverbPreset: String = "off"
    private var fxTransitionMode: String = "gapless"
    private var fxSmartBeatMatchEnabled: Bool = true
    private var fxFadeEnabled = false
    private var fxFadeSecs: Double = 0.0
    private var fxLoudnessGain: Float = 1.0
    private var fxFadeFactor: Float = 1.0
    private var routePickerView: AVRoutePickerView?
    private var currentLyricLine: String = ""
    private var currentNextLyricLine: String = ""
    private var nativeLyrics: [(time: Double, text: String)] = []
    private var nativeLyricOffset: Double = 0
    private var activeNativeLyricIdx: Int = -1
    private var islandLyricsEnabled: Bool = true
    private var pipLyricsStorage: Any? = nil
    private var lastWidgetReloadAt: TimeInterval = 0
    private var lastWidgetReloadSig: String = ""
    private var lastWidgetNextSig: String = ""
    private var pendingWidgetReloadWork: DispatchWorkItem? = nil
    private var pendingEndedWidgetSyncWork: DispatchWorkItem? = nil
    private var idleReleaseWork: DispatchWorkItem? = nil
    private var energyMonitorRequested: Bool = false
    private var isAppForeground: Bool = true
    private var currentTrackId: String = ""
    // AVPlayer can already report zero rate by the time iOS delivers .began.
    private var playbackRequested = false
    private var interruptedTrackId: String?
    private var lastWidgetSample: TimeInterval = 0
    private var pendingWidgetSeek: (id: UUID, target: Double)?
    private var nextUpPayload: [String: Any]? = nil
    private var endedBgTask: UIBackgroundTaskIdentifier = .invalid

    @available(iOS 15.0, *)
    private var pipManager: FengPiPLyricsManager {
        if let existing = pipLyricsStorage as? FengPiPLyricsManager {
            return existing
        }
        let mgr = FengPiPLyricsManager()
        mgr.onTogglePlay = { [weak self] shouldPlay in
            guard let self = self else { return }
            DispatchQueue.main.async {
                let isPlayingNow = self.useEnginePlayer ? self.enginePlayer.isPlaying : ((self.player?.rate ?? 0) > 0)
                if shouldPlay != isPlayingNow {
                    self.executeWidgetCommand("toggle")
                }
            }
        }
        pipLyricsStorage = mgr
        return mgr
    }

    private func syncPiPLyrics() {
        if #available(iOS 15.0, *) {
            let isPlayingNow = useEnginePlayer ? enginePlayer.isPlaying : ((player?.rate ?? 0) > 0)
            pipManager.updateTrackState(
                title: currentTitle.isEmpty ? "FENG MUSIC" : currentTitle,
                lyric: currentLyricLine,
                isPlaying: isPlayingNow
            )
        }
    }

    private func setNativeLyrics(from rawList: [[String: Any]]?, offset: Double?) {
        if let off = offset, off.isFinite {
            nativeLyricOffset = off
        }
        var parsed: [(time: Double, text: String)] = []
        if let list = rawList {
            for item in list {
                let t = (item["t"] as? Double) ?? (item["time"] as? Double) ?? 0
                let txt = ((item["text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !txt.isEmpty {
                    parsed.append((time: t, text: txt))
                }
            }
        }
        parsed.sort { $0.time < $1.time }
        nativeLyrics = parsed
        activeNativeLyricIdx = -1
        let cur = useEnginePlayer ? enginePlayer.currentTime : (player.map { CMTimeGetSeconds($0.currentTime()) } ?? 0)
        updateNativeLyricForTime(cur.isFinite ? cur : 0, force: true)
    }

    private func updateNativeLyricForTime(_ elapsed: Double, force: Bool = false) {
        guard !nativeLyrics.isEmpty else {
            if force { syncPiPLyrics() }
            return
        }
        let effective = elapsed + nativeLyricOffset
        var idx = -1
        for i in 0..<nativeLyrics.count {
            if effective >= nativeLyrics[i].time {
                idx = i
            } else {
                break
            }
        }
        let targetIdx = idx >= 0 ? idx : 0
        if !force && targetIdx == activeNativeLyricIdx { return }
        activeNativeLyricIdx = targetIdx
        let nextLine = nativeLyrics[targetIdx].text
        let upcomingLine = (targetIdx + 1 < nativeLyrics.count) ? nativeLyrics[targetIdx + 1].text : ""
        if nextLine != currentLyricLine || upcomingLine != currentNextLyricLine || force {
            currentLyricLine = nextLine
            currentNextLyricLine = upcomingLine
            syncPiPLyrics()
            updateNowPlayingMetadataOnly()
        }
    }
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var failedObserver: NSObjectProtocol?
    private var didSendMeta = false
    private var didSendError = false
    private var pendingResumeTime: Double = 0
    private var currentDuration: Double = 0
    private var currentRate: Float = 1.0
    private var currentTitle: String = "FENG MUSIC"
    private var currentArtist: String = ""
    private var currentAlbum: String = ""
    private var currentArtwork: MPMediaItemArtwork?
    private var currentCoverImage: UIImage?
    private var currentAnimatedTrackId: String = ""
    private var currentAnimatedArtworkId: String = ""
    private var currentAnimatedUrl3x4: String = ""
    private var currentAnimatedUrl1x1: String = ""
    private var cachedAnimatedLocal3x4: URL?
    private var cachedAnimatedLocal1x1: URL?
    private var cachedAnimatedPreview3x4: UIImage?
    private var cachedAnimatedPreview1x1: UIImage?
    private var cachedAnimatedObj3x4: AnyObject?
    private var cachedAnimatedObj1x1: AnyObject?
    private var animatedTask3x4: URLSessionDownloadTask?
    private var animatedTask1x1: URLSessionDownloadTask?
    private var widgetDarwinRegistered = false
    private var widgetReloadWorkItem: DispatchWorkItem?
    private let widgetCoverQueue = DispatchQueue(label: "com.feng.widget.cover", qos: .utility)
    private let secretStoreQueue = DispatchQueue(label: "com.feng.music.keychain", qos: .userInitiated)
    private let bookmarkQueue = DispatchQueue(label: "com.feng.music.bookmarks", qos: .utility)
    private var lastDecodedCoverKey: String = ""
    private var lastWrittenCoverByPrefix: [String: ObjectIdentifier] = [:]
    private lazy var selectionHapticGenerator = UISelectionFeedbackGenerator()
    private lazy var lightHapticGenerator = UIImpactFeedbackGenerator(style: .light)
    private lazy var mediumHapticGenerator = UIImpactFeedbackGenerator(style: .medium)
    private lazy var heavyHapticGenerator = UIImpactFeedbackGenerator(style: .heavy)
    private lazy var notificationHapticGenerator = UINotificationFeedbackGenerator()
    private var pendingExportTempDir: URL?
    private var pendingOpenNowPlaying = false

    // Native iOS UITabBar Liquid Glass Dock + Collapsed Circle Pill
    private var nativeTabBar: UITabBar?
    private var collapsedPillView: UIView?
    private var collapsedPillBtn: UIButton?
    private var tabItems: [UITabBarItem] = []
    private let tabIds = ["library", "playlists", "stats", "diy"]
    private let tabSymbols = ["music.note", "rectangle.stack.fill", "chart.bar.fill", "gearshape.fill"]
    private var activeTabId = "library"
    private var isTabBarHidden = false
    private var isTabBarCollapsed = false

    private func configureLongFormAudioSession(activate: Bool = true) {
        let session = AVAudioSession.sharedInstance()
        if #available(iOS 13.0, *) {
            try? session.setCategory(.playback, mode: .default, policy: .longFormAudio, options: [])
        } else {
            try? session.setCategory(.playback, mode: .default, options: [])
        }
        if activate {
            try? session.setActive(true)
        }
    }

    func configureAudioAndCommands() {
        guard !isConfigured else { return }
        isConfigured = true
        ensureDefaultDocumentsFolder()
        configureLongFormAudioSession(activate: true)
        DispatchQueue.main.async {
            UIApplication.shared.beginReceivingRemoteControlEvents()
        }

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAudioInterruption(_:)),
            name: AVAudioSession.interruptionNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleRouteChange(_:)),
            name: AVAudioSession.routeChangeNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleMediaServicesWereReset(_:)),
            name: AVAudioSession.mediaServicesWereResetNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAppDidEnterBackground),
            name: UIApplication.didEnterBackgroundNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAppWillEnterForeground),
            name: UIApplication.willEnterForegroundNotification,
            object: nil
        )
        registerWidgetCommandObserver()

        let cmd = MPRemoteCommandCenter.shared()
        cmd.skipBackwardCommand.isEnabled = false
        cmd.skipForwardCommand.isEnabled = false
        cmd.previousTrackCommand.removeTarget(nil)
        cmd.nextTrackCommand.removeTarget(nil)
        cmd.playCommand.removeTarget(nil)
        cmd.pauseCommand.removeTarget(nil)
        cmd.togglePlayPauseCommand.removeTarget(nil)
        cmd.changePlaybackPositionCommand.removeTarget(nil)
        cmd.previousTrackCommand.isEnabled = true
        cmd.nextTrackCommand.isEnabled = true
        cmd.playCommand.isEnabled = true
        cmd.pauseCommand.isEnabled = true
        cmd.togglePlayPauseCommand.isEnabled = true
        cmd.changePlaybackPositionCommand.isEnabled = true

        cmd.previousTrackCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async {
                self?.interruptedTrackId = nil
                self?.webView?.evaluateJavaScript("window.__fengPrevTrack && window.__fengPrevTrack()", completionHandler: nil)
            }
            return .success
        }

        cmd.nextTrackCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async {
                self?.interruptedTrackId = nil
                self?.webView?.evaluateJavaScript("window.__fengNextTrack && window.__fengNextTrack()", completionHandler: nil)
            }
            return .success
        }

        cmd.playCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { self?.setPlaybackRequested(true) }
            return .success
        }

        cmd.pauseCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { self?.setPlaybackRequested(false) }
            return .success
        }

        cmd.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.executeWidgetCommand("toggle")
            return .success
        }

        cmd.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let self = self,
                  let posEvent = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            if self.useEnginePlayer {
                DispatchQueue.main.async {
                    self.enginePlayer.seek(to: posEvent.positionTime)
                    self.updateNowPlayingInfo(forceWidgetReload: true)
                    self.sendEvent("timeupdate", extra: ["currentTime": posEvent.positionTime, "duration": self.currentDuration])
                }
                return .success
            }
            guard let p = self.player else { return .commandFailed }
            let targetSec = posEvent.positionTime
            let seekID = UUID()
            self.pendingWidgetSeek = (seekID, targetSec)
            let target = CMTime(seconds: targetSec, preferredTimescale: 600)
            p.seek(to: target) { [weak self] finished in
                DispatchQueue.main.async {
                    guard let self = self, self.pendingWidgetSeek?.id == seekID else { return }
                    self.pendingWidgetSeek = nil
                    guard finished else { return }
                    self.updateNowPlayingInfo(forceWidgetReload: true)
                    self.sendEvent("timeupdate", extra: ["currentTime": targetSec, "duration": self.currentDuration])
                }
            }
            return .success
        }
    }

    private func setPlaybackRequested(_ play: Bool, notifyWeb: Bool = true) {
        interruptedTrackId = nil
        guard useEnginePlayer || player != nil else {
            playbackRequested = false
            return
        }
        if play {
            do {
                try AVAudioSession.sharedInstance().setActive(true)
            } catch {
                playbackRequested = false
                updateNowPlayingInfo()
                sendEvent("pause", extra: [:])
                return
            }
            if useEnginePlayer {
                guard enginePlayer.play() else {
                    playbackRequested = false
                    updateNowPlayingInfo()
                    if notifyWeb { sendEvent("pause", extra: [:]) }
                    return
                }
            } else if let p = player {
                let cur = CMTimeGetSeconds(p.currentTime())
                if currentDuration > 0 && cur.isFinite && cur >= currentDuration - 0.15 {
                    p.seek(to: .zero)
                }
                p.rate = currentRate
            }
        } else if useEnginePlayer {
            enginePlayer.pause()
        } else {
            player?.pause()
        }
        playbackRequested = play
        updateNowPlayingInfo()
        if notifyWeb { sendEvent(play ? "play" : "pause", extra: [:]) }
    }

    @objc private func handleAudioInterruption(_ notification: Notification) {
        guard let info = notification.userInfo,
              let typeVal = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeVal) else { return }
        let options = AVAudioSession.InterruptionOptions(rawValue: (info[AVAudioSessionInterruptionOptionKey] as? UInt) ?? 0)
        DispatchQueue.main.async {
            switch type {
            case .began:
                guard self.playbackRequested, !self.didSendError else { return }
                self.setPlaybackRequested(false)
                self.interruptedTrackId = self.currentTrackId
                self.idleReleaseWork?.cancel()
                self.idleReleaseWork = nil
            case .ended:
                let previous = self.interruptedTrackId
                self.interruptedTrackId = nil
                guard let trackId = previous, trackId == self.currentTrackId,
                      !self.didSendError, options.contains(.shouldResume) else {
                    self.scheduleIdleIslandReleaseIfPaused(isPlayingNow: self.useEnginePlayer ? self.enginePlayer.isPlaying : ((self.player?.rate ?? 0) > 0))
                    return
                }
                self.setPlaybackRequested(true)
            @unknown default: break
            }
        }
    }

    @objc private func handleMediaServicesWereReset(_ notification: Notification) {
        DispatchQueue.main.async {
            self.interruptedTrackId = nil
            self.configureLongFormAudioSession(activate: false)
            if self.useEnginePlayer {
                self.enginePlayer.stop()
            } else {
                self.player?.pause()
            }
            if self.playbackRequested {
                self.playbackRequested = false
                self.updateNowPlayingInfo(forceWidgetReload: true)
                self.sendEvent("pause", extra: [:])
            }
        }
    }

    @objc private func handleAppDidEnterBackground() {
        isAppForeground = false
        enginePlayer.setEnergyMonitoringEnabled(false)
    }

    @objc private func handleAppWillEnterForeground() {
        isAppForeground = true
        if let defaults = UserDefaults(suiteName: resolvedAppGroupID()) {
            defaults.removeObject(forKey: "widget_unansweredAt")
        }
        enginePlayer.setEnergyMonitoringEnabled(useEnginePlayer && energyMonitorRequested)
        flushPendingOpenNowPlaying()
        // Immediately sync latest native playback position back to WebKit on foreground return
        if useEnginePlayer {
            let cur = enginePlayer.currentTime
            if cur.isFinite {
                sendEvent("timeupdate", extra: ["currentTime": cur, "duration": currentDuration])
            }
        } else if let p = player {
            let cur = CMTimeGetSeconds(p.currentTime())
            if cur.isFinite {
                sendEvent("timeupdate", extra: ["currentTime": cur, "duration": currentDuration])
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in
            self?.webView?.evaluateJavaScript("window.__fengAppForegroundResume && window.__fengAppForegroundResume()", completionHandler: nil)
        }
    }

    @objc private func handleRouteChange(_ notification: Notification) {
        guard let info = notification.userInfo,
              let reasonVal = info[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: reasonVal) else { return }
        if reason == .oldDeviceUnavailable {
            DispatchQueue.main.async {
                self.interruptedTrackId = nil
                if self.playbackRequested { self.setPlaybackRequested(false) }
            }
        }
    }

    private func ensureDefaultDocumentsFolder() {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        let musicDir = docs.appendingPathComponent("Music", isDirectory: true)
        if !FileManager.default.fileExists(atPath: musicDir.path) {
            try? FileManager.default.createDirectory(at: musicDir, withIntermediateDirectories: true)
        }
        let keepFile = musicDir.appendingPathComponent(".keep")
        if !FileManager.default.fileExists(atPath: keepFile.path) {
            FileManager.default.createFile(atPath: keepFile.path, contents: Data("FENG MUSIC".utf8))
        }
    }

    private func findBridgeViewController(in controller: UIViewController?) -> CAPBridgeViewController? {
        guard let controller = controller else { return nil }
        if let bridge = controller as? CAPBridgeViewController { return bridge }
        if let presented = controller.presentedViewController,
           let found = findBridgeViewController(in: presented) { return found }
        if let nav = controller as? UINavigationController,
           let found = findBridgeViewController(in: nav.visibleViewController) { return found }
        if let tab = controller as? UITabBarController,
           let found = findBridgeViewController(in: tab.selectedViewController) { return found }
        for child in controller.children {
            if let found = findBridgeViewController(in: child) { return found }
        }
        return nil
    }

    func attach(window: UIWindow?) {
        let activeWin = window ?? UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow }) ?? UIApplication.shared.windows.first

        guard let bridgeVC = findBridgeViewController(in: activeWin?.rootViewController),
              let wv = bridgeVC.webView else {
            if attachRetryCount < 24 {
                attachRetryCount += 1
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
                    self?.attach(window: activeWin)
                }
            }
            return
        }
        attachRetryCount = 0

        if !isAttached {
            isAttached = true
            self.webView = wv
            wv.scrollView.showsVerticalScrollIndicator = false
            wv.scrollView.minimumZoomScale = 1.0
            wv.scrollView.maximumZoomScale = 1.0
            wv.scrollView.bouncesZoom = false
            wv.scrollView.pinchGestureRecognizer?.isEnabled = false
            wv.allowsLinkPreview = false
            NotificationCenter.default.addObserver(
                forName: UIResponder.keyboardWillHideNotification,
                object: nil,
                queue: .main
            ) { [weak wv] _ in
                guard let scroll = wv?.scrollView else { return }
                if abs(scroll.zoomScale - 1.0) > 0.001 {
                    scroll.setZoomScale(1.0, animated: false)
                }
                if scroll.contentOffset != .zero {
                    scroll.setContentOffset(.zero, animated: false)
                }
            }
            let ucc = wv.configuration.userContentController
            ucc.add(self, name: "fengMedia")
            ucc.add(self, name: "fengAudio")
            ucc.add(self, name: "fengDock")
            ucc.add(self, name: "fengHaptic")
            ucc.add(self, name: "fengFolder")
            ucc.add(self, name: "fengExport")
            ucc.add(self, name: "fengSecret")
            for extraName in FengRemoteMediaBridge.optionalBridgeNames {
                ucc.add(self, name: extraName)
            }
            let useNativeDock = supportsNativeLiquidGlassDock
            let bootScriptSource = useNativeDock
                ? "document.documentElement.classList.add('is-native-ios','has-native-ios26-dock');window.__fengNativeDockMode='ios26';"
                : "document.documentElement.classList.add('is-native-ios','is-legacy-ios-dock');window.__fengNativeDockMode='web-lens';"
            let bootScript = WKUserScript(
                source: bootScriptSource,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            )
            ucc.addUserScript(bootScript)
        }
        if supportsNativeLiquidGlassDock {
            wv.evaluateJavaScript("document.documentElement.classList.add('is-native-ios','has-native-ios26-dock'); document.documentElement.classList.remove('is-legacy-ios-dock'); window.__fengNativeDockMode='ios26'; var d = document.getElementById('bottom-tab-dock'); if(d) d.classList.add('hidden'); var b = document.getElementById('btn-pick-native-folder'); if(b) b.classList.remove('hidden');", completionHandler: nil)
            setupNativeTabBar(in: bridgeVC.view)
            if let tabBar = nativeTabBar {
                bridgeVC.view.bringSubviewToFront(tabBar)
            }
            if let pill = collapsedPillView {
                bridgeVC.view.bringSubviewToFront(pill)
            }
        } else {
            wv.evaluateJavaScript("document.documentElement.classList.add('is-native-ios','is-legacy-ios-dock'); document.documentElement.classList.remove('has-native-ios26-dock'); window.__fengNativeDockMode='web-lens'; var b = document.getElementById('btn-pick-native-folder'); if(b) b.classList.remove('hidden'); if(window.__fengRefreshDockLensMode) window.__fengRefreshDockLensMode();", completionHandler: nil)
        }
        if let defaults = UserDefaults(suiteName: resolvedAppGroupID()) {
            defaults.removeObject(forKey: "widget_unansweredAt")
        }
        if supportsNativeLiquidGlassDock {
            syncDockInsetToWeb()
        }
        pushBoundFoldersSummary()
        flushPendingOpenNowPlaying()
    }

    private var supportsNativeLiquidGlassDock: Bool {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            return true
        }
        #endif
        return false
    }

    private func syncDockInsetToWeb() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
            guard let tabBar = self.nativeTabBar, let wv = self.webView else { return }
            tabBar.layoutIfNeeded()
            let safeBottom = tabBar.superview?.safeAreaInsets.bottom ?? 0
            let barHeight = tabBar.bounds.height > 0 ? max(50, tabBar.bounds.height - safeBottom) : 56
            let insetPx = Int(round(barHeight + 22))
            wv.evaluateJavaScript("window.__fengSetDockInset && window.__fengSetDockInset(\(insetPx));", completionHandler: nil)
        }
    }

    private func setupNativeTabBar(in parentView: UIView) {
        guard nativeTabBar == nil else { return }

        let tabBar = UITabBar()
        tabBar.translatesAutoresizingMaskIntoConstraints = false
        tabBar.delegate = self
        tabBar.tintColor = UIColor(red: 0.22, green: 0.74, blue: 0.97, alpha: 1.0)
        tabBar.unselectedItemTintColor = UIColor.white.withAlphaComponent(0.75)

        let appearance = UITabBarAppearance()
        appearance.configureWithDefaultBackground()
        appearance.backgroundEffect = UIBlurEffect(style: .systemChromeMaterialDark)
        appearance.backgroundColor = UIColor(white: 0.08, alpha: 0.42)
        tabBar.standardAppearance = appearance
        if #available(iOS 15.0, *) {
            tabBar.scrollEdgeAppearance = appearance
        }

        let specs: [(title: String, symbol: String, selectedSymbol: String)] = [
            ("曲库", "music.note.list", "music.note.list"),
            ("歌单", "rectangle.stack", "rectangle.stack.fill"),
            ("足迹", "chart.bar", "chart.bar.fill"),
            ("设置", "gearshape", "gearshape.fill")
        ]

        tabItems.removeAll()
        for (idx, spec) in specs.enumerated() {
            let item = UITabBarItem(
                title: spec.title,
                image: UIImage(systemName: spec.symbol),
                selectedImage: UIImage(systemName: spec.selectedSymbol)
            )
            item.tag = idx
            tabItems.append(item)
        }
        tabBar.items = tabItems
        tabBar.selectedItem = tabItems.first

        let pill = UIView()
        pill.translatesAutoresizingMaskIntoConstraints = false
        pill.layer.cornerRadius = 27
        pill.layer.shadowColor = UIColor.black.cgColor
        pill.layer.shadowOpacity = 0.35
        pill.layer.shadowRadius = 14
        pill.layer.shadowOffset = CGSize(width: 0, height: 6)
        pill.alpha = 0
        pill.isUserInteractionEnabled = false

        let blur: UIVisualEffectView
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            let glass = UIGlassEffect(style: .regular)
            glass.isInteractive = true
            blur = UIVisualEffectView(effect: glass)
        } else {
            blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemChromeMaterialDark))
            blur.layer.borderWidth = 0.6
            blur.layer.borderColor = UIColor.white.withAlphaComponent(0.24).cgColor
        }
        #else
        blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemChromeMaterialDark))
        blur.layer.borderWidth = 0.6
        blur.layer.borderColor = UIColor.white.withAlphaComponent(0.24).cgColor
        #endif
        blur.translatesAutoresizingMaskIntoConstraints = false
        blur.layer.cornerRadius = 27
        blur.clipsToBounds = true

        let iconBtn = UIButton(type: .system)
        iconBtn.translatesAutoresizingMaskIntoConstraints = false
        iconBtn.setImage(UIImage(systemName: "music.note", withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .semibold)), for: .normal)
        iconBtn.tintColor = UIColor(red: 0.22, green: 0.74, blue: 0.97, alpha: 1.0)
        iconBtn.addTarget(self, action: #selector(handleCollapsedPillTap), for: .touchUpInside)
        self.collapsedPillBtn = iconBtn

        blur.contentView.addSubview(iconBtn)
        pill.addSubview(blur)

        parentView.addSubview(tabBar)
        parentView.addSubview(pill)

        NSLayoutConstraint.activate([
            tabBar.leadingAnchor.constraint(equalTo: parentView.leadingAnchor),
            tabBar.trailingAnchor.constraint(equalTo: parentView.trailingAnchor),
            tabBar.bottomAnchor.constraint(equalTo: parentView.bottomAnchor),

            pill.leadingAnchor.constraint(equalTo: parentView.leadingAnchor, constant: 16),
            pill.bottomAnchor.constraint(equalTo: parentView.safeAreaLayoutGuide.bottomAnchor, constant: -10),
            pill.widthAnchor.constraint(equalToConstant: 54),
            pill.heightAnchor.constraint(equalToConstant: 54),

            blur.topAnchor.constraint(equalTo: pill.topAnchor),
            blur.bottomAnchor.constraint(equalTo: pill.bottomAnchor),
            blur.leadingAnchor.constraint(equalTo: pill.leadingAnchor),
            blur.trailingAnchor.constraint(equalTo: pill.trailingAnchor),

            iconBtn.topAnchor.constraint(equalTo: blur.contentView.topAnchor),
            iconBtn.bottomAnchor.constraint(equalTo: blur.contentView.bottomAnchor),
            iconBtn.leadingAnchor.constraint(equalTo: blur.contentView.leadingAnchor),
            iconBtn.trailingAnchor.constraint(equalTo: blur.contentView.trailingAnchor)
        ])

        self.nativeTabBar = tabBar
        self.collapsedPillView = pill
    }

    private func applyNativeTheme(mode: String, isLight: Bool, statusBarLight: Bool) {
        DispatchQueue.main.async {
            if let win = self.webView?.window {
                if mode == "light" {
                    win.overrideUserInterfaceStyle = .light
                } else if mode == "dark" {
                    win.overrideUserInterfaceStyle = .dark
                } else {
                    win.overrideUserInterfaceStyle = .unspecified
                }
            }
            if let tabBar = self.nativeTabBar {
                let appearance = UITabBarAppearance()
                appearance.configureWithDefaultBackground()
                appearance.backgroundEffect = UIBlurEffect(style: isLight ? .systemChromeMaterialLight : .systemChromeMaterialDark)
                appearance.backgroundColor = isLight
                    ? UIColor(white: 0.96, alpha: 0.54)
                    : UIColor(white: 0.08, alpha: 0.42)
                tabBar.standardAppearance = appearance
                if #available(iOS 15.0, *) {
                    tabBar.scrollEdgeAppearance = appearance
                }
                tabBar.unselectedItemTintColor = isLight
                    ? UIColor(red: 0.12, green: 0.18, blue: 0.28, alpha: 0.72)
                    : UIColor.white.withAlphaComponent(0.75)
            }
            if let fengVC = self.findBridgeViewController(in: self.webView?.window?.rootViewController) as? FengBridgeViewController {
                fengVC.setFengStatusBarLightTheme(statusBarLight)
            }
        }
    }

    @objc private func handleCollapsedPillTap() {
        setDockVisibility(hidden: false, collapsed: false)
        let safeTab = tabIds.contains(activeTabId) ? activeTabId : (tabIds.first ?? "library")
        webView?.evaluateJavaScript("window.__fengSwitchTab && window.__fengSwitchTab(\(jsStringLiteral(safeTab)))", completionHandler: nil)
    }

    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        let idx = item.tag
        guard idx >= 0 && idx < tabIds.count else { return }
        let tabId = tabIds[idx]
        activeTabId = tabId
        updateCollapsedPillIcon()
        setDockVisibility(hidden: isTabBarHidden, collapsed: false)
        webView?.evaluateJavaScript("window.__fengSwitchTab && window.__fengSwitchTab(\(jsStringLiteral(tabId)))", completionHandler: nil)
    }

    private func updateCollapsedPillIcon() {
        let idx = tabIds.firstIndex(of: activeTabId) ?? 0
        let sym = idx < tabSymbols.count ? tabSymbols[idx] : "music.note"
        collapsedPillBtn?.setImage(
            UIImage(systemName: sym, withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .semibold)),
            for: .normal
        )
    }

    private func selectNativeTab(_ tabId: String) {
        guard tabIds.contains(tabId) else { return }
        activeTabId = tabId
        updateCollapsedPillIcon()
        if let idx = tabIds.firstIndex(of: tabId), idx < tabItems.count {
            nativeTabBar?.selectedItem = tabItems[idx]
        }
    }

    private func setDockVisibility(hidden: Bool, collapsed: Bool) {
        isTabBarHidden = hidden
        isTabBarCollapsed = collapsed
        DispatchQueue.main.async {
            guard let tabBar = self.nativeTabBar, let pill = self.collapsedPillView else { return }
            if let superview = tabBar.superview {
                superview.bringSubviewToFront(tabBar)
                superview.bringSubviewToFront(pill)
            }
            let showFullBar = !hidden && !collapsed
            let showCollapsedPill = !hidden && collapsed
            UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut]) {
                tabBar.alpha = showFullBar ? 1.0 : 0.0
                tabBar.transform = showFullBar ? .identity : CGAffineTransform(translationX: 0, y: 24)
                pill.alpha = showCollapsedPill ? 1.0 : 0.0
                pill.transform = showCollapsedPill ? .identity : CGAffineTransform(scaleX: 0.72, y: 0.72)
            }
            tabBar.isUserInteractionEnabled = showFullBar
            pill.isUserInteractionEnabled = showCollapsedPill
        }
    }

    // MARK: - Security-Scoped Bookmark Persistence & Folder Enumeration
    private func topMostViewController(from controller: UIViewController?) -> UIViewController? {
        guard let controller = controller else { return nil }
        if let presented = controller.presentedViewController {
            return topMostViewController(from: presented)
        }
        if let nav = controller as? UINavigationController,
           let visible = nav.visibleViewController {
            return topMostViewController(from: visible)
        }
        if let tab = controller as? UITabBarController,
           let selected = tab.selectedViewController {
            return topMostViewController(from: selected)
        }
        return controller
    }

    func topMostViewController() -> UIViewController? {
        // Prefer the exact window hosting this WKWebView. This avoids presenting
        // the document picker from an unrelated scene/window on iPad or multi-window iOS.
        let root = webView?.window?.rootViewController ?? UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow })?.rootViewController
        return topMostViewController(from: root)
    }

    func dispatchJSONToWeb(_ fnName: String, payload: Any, retryCount: Int = 0) {
        DispatchQueue.main.async {
            guard let wv = self.webView else { return }
            var argJS = "null"
            if let str = payload as? String {
                if let data = try? JSONSerialization.data(withJSONObject: [str], options: []),
                   let arrStr = String(data: data, encoding: .utf8),
                   arrStr.count >= 2 {
                    argJS = String(arrStr.dropFirst().dropLast())
                }
            } else if let b = payload as? Bool {
                argJS = b ? "true" : "false"
            } else if JSONSerialization.isValidJSONObject(payload),
                      let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
                      let jsonStr = String(data: data, encoding: .utf8) {
                argJS = jsonStr
            }
            let fnLit = jsStringLiteral(fnName)
            let script = "if (typeof window[\(fnLit)] === 'function') { window[\(fnLit)](\(argJS)); }"
            wv.evaluateJavaScript(script) { _, err in
                if err != nil && retryCount < 2 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                        self.dispatchJSONToWeb(fnName, payload: payload, retryCount: retryCount + 1)
                    }
                }
            }
        }
    }

    private func reportFolderPickerStatus(_ message: String) {
        dispatchJSONToWeb("__fengFolderPickerStatus", payload: message)
    }

    // Backup export: write JSON to temp file and present system Files export picker.
    private func handleSecretStoreMessage(_ body: [String: Any]) {
        let action = (body["action"] as? String) ?? ""
        let key = (body["key"] as? String) ?? ""
        let reqId = (body["reqId"] as? String) ?? ""
        let val = (body["value"] as? String) ?? ""
        let service = "com.feng.music.secrets"
        guard !key.isEmpty else {
            dispatchJSONToWeb("__fengSecretResult", payload: ["reqId": reqId, "ok": false, "value": ""])
            return
        }
        secretStoreQueue.async { [weak self] in
            guard let self = self else { return }
            let baseQuery: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: key
            ]
            if action == "set" {
                guard let data = val.data(using: .utf8) else {
                    self.dispatchJSONToWeb("__fengSecretResult", payload: ["reqId": reqId, "ok": false, "value": ""])
                    return
                }
                // Atomic update-first avoids losing the existing secret if Keychain write fails
                let updateAttrs: [String: Any] = [
                    kSecValueData as String: data,
                    kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
                ]
                var status = SecItemUpdate(baseQuery as CFDictionary, updateAttrs as CFDictionary)
                if status == errSecItemNotFound {
                    var addQuery = baseQuery
                    addQuery[kSecValueData as String] = data
                    addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
                    status = SecItemAdd(addQuery as CFDictionary, nil)
                }
                self.dispatchJSONToWeb("__fengSecretResult", payload: ["reqId": reqId, "ok": status == errSecSuccess, "value": ""])
            } else if action == "get" {
                var getQuery = baseQuery
                getQuery[kSecReturnData as String] = true
                getQuery[kSecMatchLimit as String] = kSecMatchLimitOne
                var item: CFTypeRef?
                let status = SecItemCopyMatching(getQuery as CFDictionary, &item)
                if status == errSecSuccess, let data = item as? Data, let str = String(data: data, encoding: .utf8) {
                    self.dispatchJSONToWeb("__fengSecretResult", payload: ["reqId": reqId, "ok": true, "value": str])
                } else {
                    self.dispatchJSONToWeb("__fengSecretResult", payload: ["reqId": reqId, "ok": false, "value": ""])
                }
            } else if action == "delete" {
                let status = SecItemDelete(baseQuery as CFDictionary)
                let ok = (status == errSecSuccess || status == errSecItemNotFound)
                self.dispatchJSONToWeb("__fengSecretResult", payload: ["reqId": reqId, "ok": ok, "value": ""])
            } else {
                self.dispatchJSONToWeb("__fengSecretResult", payload: ["reqId": reqId, "ok": false, "value": ""])
            }
        }
    }

    private func cleanupPendingExportTempDir() {
        if let dir = pendingExportTempDir {
            pendingExportTempDir = nil
            DispatchQueue.global(qos: .utility).async {
                try? FileManager.default.removeItem(at: dir)
            }
        }
    }

    private func exportDocument(filename: String, content: String) {
        let safeName = (filename as NSString).lastPathComponent
        let fileName = safeName.isEmpty ? "FENG-MUSIC-backup.json" : safeName
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("feng-export-\(UUID().uuidString)", isDirectory: true)
            let tmpURL = tmpDir.appendingPathComponent(fileName)
            do {
                try FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
                try content.write(to: tmpURL, atomically: true, encoding: .utf8)
            } catch {
                try? FileManager.default.removeItem(at: tmpDir)
                self.dispatchJSONToWeb("__fengExportResult", payload: "error")
                return
            }
            DispatchQueue.main.async {
                if let existing = self.activeFolderPicker, existing.presentingViewController == nil {
                    self.activeFolderPicker = nil
                }
                guard self.activeFolderPicker == nil else {
                    try? FileManager.default.removeItem(at: tmpDir)
                    self.dispatchJSONToWeb("__fengExportResult", payload: "error")
                    return
                }
                self.cleanupPendingExportTempDir()
                self.pendingExportTempDir = tmpDir
                guard let presenter = self.topMostViewController() else {
                    self.cleanupPendingExportTempDir()
                    self.dispatchJSONToWeb("__fengExportResult", payload: "error")
                    return
                }
                if #available(iOS 14.0, *) {
                    let picker = UIDocumentPickerViewController(forExporting: [tmpURL], asCopy: true)
                    picker.delegate = self
                    self.isExportingDocument = true
                    self.isPickingAudioFiles = false
                    self.activeFolderPicker = picker
                    presenter.present(picker, animated: true, completion: nil)
                } else {
                    let share = UIActivityViewController(activityItems: [tmpURL], applicationActivities: nil)
                    share.popoverPresentationController?.sourceView = presenter.view
                    share.completionWithItemsHandler = { [weak self] _, completed, _, error in
                        self?.cleanupPendingExportTempDir()
                        if error != nil {
                            self?.dispatchJSONToWeb("__fengExportResult", payload: "error")
                        } else {
                            self?.reportExportResult(completed)
                        }
                    }
                    presenter.present(share, animated: true, completion: nil)
                }
            }
        }
    }

    private func reportExportResult(_ ok: Bool) {
        dispatchJSONToWeb("__fengExportResult", payload: ok)
    }

    private func presentFolderPicker() {
        DispatchQueue.main.async {
            if let existing = self.activeFolderPicker, existing.presentingViewController == nil {
                self.activeFolderPicker = nil
            }
            guard self.activeFolderPicker == nil else {
                self.reportFolderPickerStatus("文件夹选择器已经打开")
                return
            }
            guard let presenter = self.topMostViewController(), presenter.viewIfLoaded?.window != nil else {
                self.reportFolderPickerStatus("无法定位当前页面，请退出后重新打开 FENG MUSIC")
                return
            }
            if #available(iOS 14.0, *) {
                // Never overwrite picker.presentationController?.delegate on UIDocumentPickerViewController,
                // which hijacks DOCRemoteViewController's internal dismissal handler on iOS 16-26.
                let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
                picker.allowsMultipleSelection = false
                picker.delegate = self
                picker.modalPresentationStyle = .overFullScreen
                self.isExportingDocument = false
                self.isPickingAudioFiles = false
                self.activeFolderPicker = picker
                presenter.present(picker, animated: true) { [weak self, weak picker] in
                    guard let self = self else { return }
                    if picker?.presentingViewController == nil {
                        self.activeFolderPicker = nil
                        self.reportFolderPickerStatus("文件夹选择器未能弹出，请重试")
                    }
                }
            } else {
                self.reportFolderPickerStatus("当前 iOS 版本不支持文件夹选择")
            }
        }
    }

    private func presentAudioFilesPicker() {
        DispatchQueue.main.async {
            if let existing = self.activeFolderPicker, existing.presentingViewController == nil {
                self.activeFolderPicker = nil
            }
            guard self.activeFolderPicker == nil else {
                self.reportFolderPickerStatus("文件选择器已经打开")
                return
            }
            guard let presenter = self.topMostViewController(), presenter.viewIfLoaded?.window != nil else {
                self.reportFolderPickerStatus("无法定位当前页面，请重试")
                return
            }
            if #available(iOS 14.0, *) {
                var types: [UTType] = [.audio, .mp3, .mpeg4Audio, .wav, .plainText]
                if let flac = UTType(filenameExtension: "flac") { types.append(flac) }
                if let lrc = UTType(filenameExtension: "lrc") { types.append(lrc) }
                let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
                picker.delegate = self
                picker.allowsMultipleSelection = true
                picker.shouldShowFileExtensions = true
                self.isExportingDocument = false
                self.isPickingAudioFiles = true
                self.activeFolderPicker = picker
                presenter.present(picker, animated: true) { [weak self, weak picker] in
                    guard let self = self else { return }
                    if picker?.presentingViewController == nil {
                        self.activeFolderPicker = nil
                        self.isPickingAudioFiles = false
                        self.reportFolderPickerStatus("文件选择器未能弹出，请重试")
                    }
                }
            } else {
                self.reportFolderPickerStatus("当前 iOS 版本不支持此导入方式")
            }
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        self.activeFolderPicker = nil
        if isExportingDocument {
            isExportingDocument = false
            cleanupPendingExportTempDir()
            reportExportResult(false)
            return
        }
        if isPickingAudioFiles {
            isPickingAudioFiles = false
            return
        }
        dispatchFolderPayloadToWeb(["cancelled": true])
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        self.activeFolderPicker = nil
        if controller.presentingViewController != nil {
            controller.dismiss(animated: true, completion: nil)
        }
        if isExportingDocument {
            isExportingDocument = false
            cleanupPendingExportTempDir()
            reportExportResult(true)
            return
        }
        if isPickingAudioFiles {
            isPickingAudioFiles = false
            handlePickedAudioFilesCopy(urls)
            return
        }

        guard let pickedURL = urls.first else {
            reportFolderPickerStatus("未获取到所选文件夹路径")
            return
        }

        let granted = pickedURL.startAccessingSecurityScopedResource()
        let canonicalKey = pickedURL.standardizedFileURL.path
        if granted {
            scopedURLsLock.lock()
            let prev = activeScopedURLs.removeValue(forKey: canonicalKey)
            activeScopedURLs[canonicalKey] = pickedURL
            scopedURLsLock.unlock()
            if let old = prev {
                old.stopAccessingSecurityScopedResource()
            }
        }

        if let bookmarkData = try? pickedURL.bookmarkData(
            options: .minimalBookmark,
            includingResourceValuesForKeys: nil,
            relativeTo: nil
        ) {
            var dict = UserDefaults.standard.dictionary(forKey: bookmarkDefaultsKey) as? [String: Data] ?? [:]
            dict[canonicalKey] = bookmarkData
            UserDefaults.standard.set(dict, forKey: bookmarkDefaultsKey)
        }

        pushBoundFoldersSummary()
        let folderName = pickedURL.lastPathComponent
        reportFolderPickerStatus("已选中「\(folderName)」，正在扫描音频...")

        DispatchQueue.global(qos: .userInitiated).async {
            let payload = self.enumerateFolderURL(pickedURL, folderName: folderName, silent: false, granted: granted)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                self.dispatchFolderPayloadToWeb(payload)
            }
        }
    }

    private func handlePickedAudioFilesCopy(_ urls: [URL]) {
        guard !urls.isEmpty else { return }
        reportFolderPickerStatus("正在将 \(urls.count) 个文件永久导入 FENG MUSIC...")
        DispatchQueue.global(qos: .userInitiated).async {
            guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
                self.dispatchNamedPayloadToWeb("__fengImportedNativeFiles", payload: ["count": 0, "error": "无法访问应用文稿目录"])
                return
            }
            let musicDir = docs.appendingPathComponent("Music", isDirectory: true)
            try? FileManager.default.createDirectory(at: musicDir, withIntermediateDirectories: true)

            let allowedExts: Set<String> = ["mp3", "flac", "m4a", "wav", "aac", "lrc"]
            var imported = 0
            var skippedOgg = 0

            for srcURL in urls {
                let ext = srcURL.pathExtension.lowercased()
                if ext == "ogg" {
                    skippedOgg += 1
                    continue
                }
                guard allowedExts.contains(ext) else { continue }
                let accessed = srcURL.startAccessingSecurityScopedResource()
                defer { if accessed { srcURL.stopAccessingSecurityScopedResource() } }
                var safeName = srcURL.lastPathComponent
                    .replacingOccurrences(of: "\\", with: "/")
                    .components(separatedBy: "/").last ?? srcURL.lastPathComponent
                safeName = safeName.replacingOccurrences(of: "..", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
                while safeName.hasPrefix(".") { safeName.removeFirst() }
                guard !safeName.isEmpty else { continue }
                var destURL = musicDir.appendingPathComponent(safeName)
                if FileManager.default.fileExists(atPath: destURL.path) {
                    let nsName = safeName as NSString
                    let extPart = nsName.pathExtension
                    let basePart = extPart.isEmpty ? safeName : nsName.deletingPathExtension
                    var copyIdx = 2
                    while FileManager.default.fileExists(atPath: destURL.path) && copyIdx < 10000 {
                        let candidate = extPart.isEmpty ? "\(basePart) (\(copyIdx))" : "\(basePart) (\(copyIdx)).\(extPart)"
                        destURL = musicDir.appendingPathComponent(candidate)
                        copyIdx += 1
                    }
                }
                do {
                    try FileManager.default.copyItem(at: srcURL, to: destURL)
                    imported += 1
                } catch {}
            }
            self.dispatchNamedPayloadToWeb("__fengImportedNativeFiles", payload: [
                "count": imported,
                "skippedOgg": skippedOgg
            ])
        }
    }

    func restoreSecurityScopedBookmarks() {
        bookmarkQueue.async { [weak self] in
            guard let self = self else { return }
            guard let dict = UserDefaults.standard.dictionary(forKey: self.bookmarkDefaultsKey) as? [String: Data],
                  !dict.isEmpty else { return }
            var updatedDict = dict
            var didModifyDict = false

            for (key, bmData) in dict {
                self.scopedURLsLock.lock()
                let already = self.activeScopedURLs[key] != nil
                self.scopedURLsLock.unlock()
                if already { continue }
                var isStale = false
                if let resolvedURL = try? URL(
                    resolvingBookmarkData: bmData,
                    options: [],
                    relativeTo: nil,
                    bookmarkDataIsStale: &isStale
                ) {
                    let canonicalPath = resolvedURL.standardizedFileURL.path
                    self.scopedURLsLock.lock()
                    let canonExists = self.activeScopedURLs[canonicalPath] != nil
                    self.scopedURLsLock.unlock()
                    if !canonExists {
                        if resolvedURL.startAccessingSecurityScopedResource() {
                            self.scopedURLsLock.lock()
                            if self.activeScopedURLs[canonicalPath] == nil {
                                self.activeScopedURLs[canonicalPath] = resolvedURL
                            } else {
                                resolvedURL.stopAccessingSecurityScopedResource()
                            }
                            self.scopedURLsLock.unlock()
                        }
                    }
                    if canonicalPath != key {
                        // Folder was renamed in Files app: migrate key so removal and subsequent resumes stay aligned
                        updatedDict.removeValue(forKey: key)
                        if let freshData = try? resolvedURL.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil) {
                            updatedDict[canonicalPath] = freshData
                        } else {
                            updatedDict[canonicalPath] = bmData
                        }
                        didModifyDict = true
                    } else if isStale,
                              let freshData = try? resolvedURL.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil) {
                        updatedDict[key] = freshData
                        didModifyDict = true
                    }
                }
            }
            if didModifyDict {
                UserDefaults.standard.set(updatedDict, forKey: self.bookmarkDefaultsKey)
            }
        }
    }

    private func rescanAllBookmarkedFolders(silent: Bool) {
        pushBoundFoldersSummary()
        scopedURLsLock.lock()
        let urls = Array(activeScopedURLs.values)
        scopedURLsLock.unlock()
        guard !urls.isEmpty else { return }
        DispatchQueue.global(qos: .userInitiated).async {
            for folderURL in urls {
                let payload = self.enumerateFolderURL(
                    folderURL,
                    folderName: folderURL.lastPathComponent,
                    silent: silent,
                    granted: true
                )
                self.dispatchFolderPayloadToWeb(payload)
            }
        }
    }

    private func parseYearString(_ raw: String) -> String {
        guard let regex = try? NSRegularExpression(pattern: "\\b(19\\d{2}|20\\d{2})\\b") else { return "" }
        let range = NSRange(raw.startIndex..., in: raw)
        if let m = regex.firstMatch(in: raw, range: range), let r = Range(m.range(at: 1), in: raw) {
            return String(raw[r])
        }
        return ""
    }

    private func extractTextMetadata(from asset: AVURLAsset) -> (title: String, artist: String, album: String, year: String) {
        var title = ""
        var artist = ""
        var album = ""
        var year = ""
        for item in asset.commonMetadata {
            guard let key = item.commonKey else { continue }
            let val = (item.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if val.isEmpty { continue }
            if key == .commonKeyTitle && title.isEmpty { title = val }
            else if key == .commonKeyArtist && artist.isEmpty { artist = val }
            else if key == .commonKeyAlbumName && album.isEmpty { album = val }
            else if key == .commonKeyCreationDate && year.isEmpty { year = parseYearString(val) }
        }
        if year.isEmpty {
            for item in asset.metadata {
                let keyStr = String(describing: item.key ?? "" as NSString).uppercased()
                if keyStr.contains("TYER") || keyStr.contains("TDRC") || keyStr.contains("DATE") || keyStr.contains("YEAR") || keyStr.contains("DAY") {
                    let val = (item.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                    let parsed = parseYearString(val)
                    if !parsed.isEmpty {
                        year = parsed
                        break
                    }
                }
            }
        }
        return (title, artist, album, year)
    }

    private func extractArtworkDataURL(from asset: AVURLAsset) -> String {
        for item in asset.commonMetadata where item.commonKey == .commonKeyArtwork {
            if let rawData = item.dataValue, let img = UIImage(data: rawData) {
                let maxDim: CGFloat = 360
                let maxSide = max(img.size.width, img.size.height)
                let scale = maxSide > maxDim ? (maxDim / maxSide) : 1.0
                let targetSize = CGSize(
                    width: max(1, round(img.size.width * scale)),
                    height: max(1, round(img.size.height * scale))
                )
                let format = UIGraphicsImageRendererFormat()
                format.scale = 1.0
                format.opaque = true
                let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
                let resized = renderer.image { _ in
                    img.draw(in: CGRect(origin: .zero, size: targetSize))
                }
                if let jpeg = resized.jpegData(compressionQuality: 0.78) {
                    return "data:image/jpeg;base64," + jpeg.base64EncodedString()
                }
            }
        }
        return ""
    }

    private func readTextWithFallbackEncoding(url: URL) -> String? {
        guard let data = try? Data(contentsOf: url), !data.isEmpty, data.count <= 262_144 else { return nil }
        if let utf8 = String(data: data, encoding: .utf8) { return utf8 }
        let gb18030 = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
        if let gb = String(data: data, encoding: gb18030) { return gb }
        if let u16 = String(data: data, encoding: .utf16) { return u16 }
        return nil
    }

    private func extractEmbeddedLyrics(from asset: AVURLAsset, url: URL) -> String {
        if let lyr = asset.lyrics?.trimmingCharacters(in: .whitespacesAndNewlines), !lyr.isEmpty {
            return lyr
        }
        for item in asset.metadata {
            let keyStr = String(describing: item.key ?? "" as NSString).uppercased()
            if keyStr.contains("USLT") || keyStr.contains("LYR") || keyStr.contains("LYRIC") {
                let val = (item.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !val.isEmpty { return val }
            }
        }
        // Lightweight FLAC Vorbis Comment lyrics extraction
        if url.pathExtension.lowercased() == "flac",
           let fh = try? FileHandle(forReadingFrom: url) {
            defer { try? fh.close() }
            let head: Data
            if #available(iOS 13.4, *) {
                head = (try? fh.read(upToCount: 512 * 1024)) ?? Data()
            } else {
                head = fh.readData(ofLength: 512 * 1024)
            }
            if head.count > 16,
               head[0] == 0x66, head[1] == 0x4C, head[2] == 0x61, head[3] == 0x43 {
                var pos = 4
                while pos <= head.count - 4 {
                    let hdr = head[pos]
                    let isLast = (hdr & 0x80) != 0
                    let bType = hdr & 0x7F
                    let bLen = (Int(head[pos + 1]) << 16) | (Int(head[pos + 2]) << 8) | Int(head[pos + 3])
                    pos += 4
                    if bLen < 0 || bLen > head.count - pos { break }
                    if bType == 4 && bLen >= 8 {
                        let vLen = Int(head[pos]) | (Int(head[pos + 1]) << 8) | (Int(head[pos + 2]) << 16) | (Int(head[pos + 3]) << 24)
                        if vLen >= 0 && vLen <= bLen - 4 {
                            var cPos = pos + 4 + vLen
                            if cPos <= pos + bLen - 4 {
                                let count = Int(head[cPos]) | (Int(head[cPos + 1]) << 8) | (Int(head[cPos + 2]) << 16) | (Int(head[cPos + 3]) << 24)
                                cPos += 4
                                for _ in 0..<min(max(0, count), 200) {
                                    if cPos > pos + bLen - 4 { break }
                                    let eLen = Int(head[cPos]) | (Int(head[cPos + 1]) << 8) | (Int(head[cPos + 2]) << 16) | (Int(head[cPos + 3]) << 24)
                                    cPos += 4
                                    if eLen < 0 || eLen > (pos + bLen) - cPos { break }
                                    let slice = head[cPos..<(cPos + eLen)]
                                    cPos += eLen
                                    if let entry = String(data: slice, encoding: .utf8),
                                       let eq = entry.firstIndex(of: "=") {
                                        let k = String(entry[..<eq]).uppercased()
                                        if k == "LYRICS" || k == "UNSYNCEDLYRICS" || k == "SYNCEDLYRICS" || k == "LRC" {
                                            let v = String(entry[entry.index(after: eq)...]).trimmingCharacters(in: .whitespacesAndNewlines)
                                            if !v.isEmpty { return v }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    pos += bLen
                    if isLast { break }
                }
            }
        }
        return ""
    }

    private func patchMetadataAndCoversInBackground(items: [(url: URL, uri: String, relKey: String)]) {
        guard !items.isEmpty else { return }
        DispatchQueue.global(qos: .utility).async {
            var batch: [[String: String]] = []
            for item in items {
                autoreleasepool {
                    let asset = AVURLAsset(url: item.url)
                    let meta = self.extractTextMetadata(from: asset)
                    let cover = self.extractArtworkDataURL(from: asset)
                    let embeddedLrc = self.extractEmbeddedLyrics(from: asset, url: item.url)
                    if !meta.title.isEmpty || !meta.artist.isEmpty || !meta.album.isEmpty || !meta.year.isEmpty || !cover.isEmpty || !embeddedLrc.isEmpty {
                        batch.append([
                            "relKey": item.relKey,
                            "uri": item.uri,
                            "title": meta.title,
                            "artist": meta.artist,
                            "album": meta.album,
                            "year": meta.year,
                            "cover": cover,
                            "lrc": embeddedLrc
                        ])
                    }
                }
                if batch.count >= 6 {
                    let chunk = batch
                    batch.removeAll()
                    self.dispatchNamedPayloadToWeb("__fengPatchTrackCovers", payload: ["items": chunk])
                }
            }
            if !batch.isEmpty {
                self.dispatchNamedPayloadToWeb("__fengPatchTrackCovers", payload: ["items": batch])
            }
        }
    }

    private func enumerateFolderURL(_ url: URL, folderName: String, silent: Bool, granted: Bool) -> [String: Any] {
        let audioExts: Set<String> = ["mp3", "flac", "m4a", "wav", "aac"]
        var lrcMap: [String: String] = [:]
        var audioItems: [(url: URL, name: String, uri: String, relKey: String, base: String)] = []
        var enumError = ""
        var icloudPlaceholderCount = 0

        let scanDirectory: (URL) -> Void = { targetURL in
            let rootPath = targetURL.standardizedFileURL.path
            if let enumerator = FileManager.default.enumerator(
                at: targetURL,
                includingPropertiesForKeys: [.isRegularFileKey, .isDirectoryKey],
                options: [],
                errorHandler: { _, err -> Bool in
                    if enumError.isEmpty {
                        enumError = err.localizedDescription
                    }
                    return true
                }
            ) {
                for case let fileURL as URL in enumerator {
                    let fileName = fileURL.lastPathComponent
                    if fileName.hasSuffix(".icloud") {
                        icloudPlaceholderCount += 1
                        continue
                    }
                    if fileName.hasPrefix(".") { continue }
                    let ext = fileURL.pathExtension.lowercased()
                    let base = fileURL.deletingPathExtension().lastPathComponent
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                        .lowercased()
                    if ext == "lrc" {
                        if let txt = self.readTextWithFallbackEncoding(url: fileURL) {
                            lrcMap[base] = txt
                        }
                    } else if audioExts.contains(ext) {
                        let fullPath = fileURL.standardizedFileURL.path
                        let relSuffix = fullPath.hasPrefix(rootPath)
                            ? String(fullPath.dropFirst(rootPath.count)).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                            : fileName
                        let relKey = "\(folderName)/\(relSuffix)"
                        audioItems.append((
                            url: fileURL,
                            name: fileName,
                            uri: fileURL.absoluteString,
                            relKey: relKey,
                            base: base
                        ))
                    }
                }
            }
        }

        // Use NSFileCoordinator so iOS File Provider & iCloud Drive folders grant read access cleanly.
        var coordError: NSError?
        var didCoordinate = false
        let coordinator = NSFileCoordinator()
        coordinator.coordinate(readingItemAt: url, options: [.withoutChanges], error: &coordError) { coordinatedURL in
            didCoordinate = true
            scanDirectory(coordinatedURL)
        }
        if !didCoordinate {
            if let ce = coordError, enumError.isEmpty {
                enumError = ce.localizedDescription
            }
            scanDirectory(url)
        }

        if audioItems.isEmpty && enumError.isEmpty {
            if icloudPlaceholderCount > 0 {
                enumError = "发现 \(icloudPlaceholderCount) 个未下载的 iCloud 云端文件，请先在「文件」App 点击下载"
            } else if !granted {
                enumError = "系统未授予该目录的跨应用读取权限（第三方网盘目录可能不支持，建议使用「单曲/歌词」永久入库）"
            }
        }

        // Return file list immediately (<50ms); extract ID3/FLAC/M4A metadata & covers asynchronously.
        let filesPayload: [[String: String]] = audioItems.map { item in
            [
                "name": item.name,
                "uri": item.uri,
                "relKey": item.relKey,
                "lrc": lrcMap[item.base] ?? ""
            ]
        }

        let bgTargets = audioItems.map { (url: $0.url, uri: $0.uri, relKey: $0.relKey) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            self.patchMetadataAndCoversInBackground(items: bgTargets)
        }

        return [
            "cancelled": false,
            "silent": silent,
            "granted": granted,
            "folderName": folderName,
            "error": enumError,
            "files": filesPayload
        ]
    }

    private func dispatchFolderPayloadToWeb(_ payload: [String: Any]) {
        dispatchJSONToWeb("__fengPickedFolderFiles", payload: payload)
    }

    private func dispatchNamedPayloadToWeb(_ fnName: String, payload: [String: Any]) {
        dispatchJSONToWeb(fnName, payload: payload)
    }

    // Bound-folder list for the settings UI. Keys are the standardized
    // folder paths used everywhere else in this bridge (v3 store).
    private func pushBoundFoldersSummary() {
        let dict = UserDefaults.standard.dictionary(forKey: bookmarkDefaultsKey) as? [String: Data] ?? [:]
        var folders: [[String: Any]] = []
        scopedURLsLock.lock()
        let activeKeys = Set(activeScopedURLs.keys)
        scopedURLsLock.unlock()
        for key in dict.keys.sorted() {
            let name = (key as NSString).lastPathComponent
            let active = activeKeys.contains(key)
            folders.append(["key": key, "name": name, "active": active])
        }
        dispatchNamedPayloadToWeb("__fengBoundFolders", payload: ["folders": folders])
    }

    private func removeBookmarkedFolder(key: String) {
        scopedURLsLock.lock()
        let removed = activeScopedURLs.removeValue(forKey: key)
        scopedURLsLock.unlock()
        if let u = removed {
            u.stopAccessingSecurityScopedResource()
        }
        var dict = UserDefaults.standard.dictionary(forKey: bookmarkDefaultsKey) as? [String: Data] ?? [:]
        dict.removeValue(forKey: key)
        UserDefaults.standard.set(dict, forKey: bookmarkDefaultsKey)
        pushBoundFoldersSummary()
    }

    private func sanitizeJSONValue(_ val: Any) -> Any {
        if let d = val as? Double { return d.isFinite ? d : 0.0 }
        if let f = val as? Float { return f.isFinite ? f : Float(0.0) }
        if let dict = val as? [String: Any] {
            var out: [String: Any] = [:]
            for (k, v) in dict { out[k] = sanitizeJSONValue(v) }
            return out
        }
        if let arr = val as? [Any] {
            return arr.map { sanitizeJSONValue($0) }
        }
        return val
    }

    private func sendEvent(_ type: String, extra: [String: Any]) {
        let safeExtra = sanitizeJSONValue(extra)
        var jsonStr = "{}"
        if JSONSerialization.isValidJSONObject(safeExtra),
           let data = try? JSONSerialization.data(withJSONObject: safeExtra, options: []),
           let s = String(data: data, encoding: .utf8) {
            jsonStr = s
        }
        let typeLit = jsStringLiteral(type)
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript("window.__fengNativeAudioEvent && window.__fengNativeAudioEvent(\(typeLit), \(jsonStr))", completionHandler: nil)
        }
    }

    private func resolvedAppGroupID() -> String {
        if let id = Bundle.main.object(forInfoDictionaryKey: "FengAppGroup") as? String, !id.isEmpty {
            return id
        }
        return "group.78G3Q25PQG.1iKc"
    }

    private func registerWidgetCommandObserver() {
        guard !widgetDarwinRegistered else { return }
        widgetDarwinRegistered = true
        let callback: CFNotificationCallback = { _, observer, name, _, _ in
            guard let observer = observer, let cfName = name else { return }
            let bridge = Unmanaged<FengRemoteMediaBridge>.fromOpaque(observer).takeUnretainedValue()
            guard let suffix = (cfName.rawValue as String).split(separator: ".").last else { return }
            DispatchQueue.main.async {
                let cmd = String(suffix)
                guard let defaults = UserDefaults(suiteName: bridge.resolvedAppGroupID()),
                      let request = defaults.dictionary(forKey: "widget_request_" + cmd),
                      let id = request["id"] as? String, let sent = request["sent"] as? Double,
                      (-2.0..<0.9).contains(Date().timeIntervalSince1970 - sent),
                      defaults.string(forKey: "widget_ack_" + cmd) != id else { return }
                bridge.executeWidgetCommand(cmd)
                defaults.set(id, forKey: "widget_ack_" + cmd)
                defaults.removeObject(forKey: "widget_unansweredAt")
            }
        }
        let observerPtr = Unmanaged.passUnretained(self).toOpaque()
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        let prefix = resolvedAppGroupID()
        for suffix in ["toggle", "next", "prev", "seekback", "seekfwd"] {
            CFNotificationCenterAddObserver(
                center,
                observerPtr,
                callback,
                "\(prefix).widget.\(suffix)" as CFString,
                nil,
                .deliverImmediately
            )
        }
    }

    func executeWidgetCommand(_ cmd: String) {
        let work = {
            if cmd == "toggle" {
                if self.useEnginePlayer || self.player != nil {
                    self.setPlaybackRequested(!self.playbackRequested)
                } else {
                    self.webView?.evaluateJavaScript("var b = document.getElementById('btn-mini-play'); if (b) b.click();", completionHandler: nil)
                }
            } else if cmd == "next" {
                self.interruptedTrackId = nil
                self.webView?.evaluateJavaScript("window.__fengNextTrack && window.__fengNextTrack()", completionHandler: nil)
            } else if cmd == "prev" {
                self.interruptedTrackId = nil
                self.webView?.evaluateJavaScript("window.__fengPrevTrack && window.__fengPrevTrack()", completionHandler: nil)
            } else if cmd == "seekback" || cmd == "seekfwd" {
                let delta: Double = (cmd == "seekfwd") ? 15.0 : -15.0
                let cur = self.useEnginePlayer ? self.enginePlayer.currentTime
                    : (self.pendingWidgetSeek?.target ?? self.player.map { CMTimeGetSeconds($0.currentTime()) } ?? 0)
                let target = max(0.0, min(max(0.0, self.currentDuration - 0.5), (cur.isFinite ? cur : 0.0) + delta))
                if self.useEnginePlayer {
                    self.enginePlayer.seek(to: target)
                    self.updateNowPlayingInfo(forceWidgetReload: true)
                    self.sendEvent("timeupdate", extra: ["currentTime": target, "duration": self.currentDuration])
                } else if let p = self.player {
                    // Accumulate taps while AVPlayer is seeking. An older completion
                    // must not overwrite the newest position or a different track.
                    let seekID = UUID()
                    self.pendingWidgetSeek = (seekID, target)
                    p.seek(to: CMTime(seconds: target, preferredTimescale: 600)) { [weak self] finished in
                        DispatchQueue.main.async {
                            guard let self = self, self.pendingWidgetSeek?.id == seekID else { return }
                            self.pendingWidgetSeek = nil
                            guard finished else { return }
                            self.updateNowPlayingInfo(forceWidgetReload: true)
                            self.sendEvent("timeupdate", extra: ["currentTime": target, "duration": self.currentDuration])
                        }
                    }
                }
            }
        }
        if Thread.isMainThread {
            work()
        } else {
            DispatchQueue.main.async(execute: work)
        }
    }

    func handleDeepLink(_ url: URL) {
        guard url.scheme?.lowercased() == fengURLScheme else { return }
        let host = (url.host ?? "nowplaying").lowercased()
        if host.isEmpty || host == "nowplaying" {
            pendingOpenNowPlaying = true
            flushPendingOpenNowPlaying()
        }
    }

    private func flushPendingOpenNowPlaying(attempt: Int = 0) {
        guard pendingOpenNowPlaying else { return }
        guard let wv = self.webView else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + (attempt == 0 ? 0.12 : 0.25)) { [weak self] in
            guard let self = self, self.pendingOpenNowPlaying else { return }
            wv.evaluateJavaScript(
                "(function(){ if (typeof window.__fengOpenNowPlaying === 'function') { window.__fengOpenNowPlaying(); return 'ok'; } return 'wait'; })()"
            ) { [weak self] result, _ in
                guard let self = self else { return }
                if let text = result as? String, text == "ok" {
                    self.pendingOpenNowPlaying = false
                } else if attempt < 20 {
                    self.flushPendingOpenNowPlaying(attempt: attempt + 1)
                }
            }
        }
    }

    private func triggerTargetedWidgetReloadNow(isTrackChange: Bool = false) {
        pendingWidgetReloadWork?.cancel()
        let fireReload: () -> Void = {
            var bgTask: UIBackgroundTaskIdentifier = .invalid
            bgTask = UIApplication.shared.beginBackgroundTask(withName: "FengWidgetReload") {
                if bgTask != .invalid {
                    UIApplication.shared.endBackgroundTask(bgTask)
                    bgTask = .invalid
                }
            }
            if #available(iOS 14.0, *) {
                WidgetCenter.shared.reloadTimelines(ofKind: "FengNowPlayingWidget")
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                if bgTask != .invalid {
                    UIApplication.shared.endBackgroundTask(bgTask)
                    bgTask = .invalid
                }
            }
        }
        // Fire immediately in background so track changes never miss bg task windows; coalesce rapid foreground bursts to preserve WidgetKit reload budget.
        if isTrackChange && !isAppForeground {
            pendingWidgetReloadWork = nil
            fireReload()
        } else {
            let work = DispatchWorkItem(block: fireReload)
            pendingWidgetReloadWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + (isTrackChange ? 0.18 : 0.14), execute: work)
        }
    }

    private func writeWidgetCoverImage(_ img: UIImage?, prefix: String, defaultsKey: String, fallbackName: String, defaults: UserDefaults, groupID: String, completion: (() -> Void)? = nil) {
        guard let containerURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID) else {
            completion?()
            return
        }
        widgetCoverQueue.async { [weak self] in
            let prevFile = defaults.string(forKey: defaultsKey)
            if let img = img {
                let imgId = ObjectIdentifier(img)
                if let prevWritten = self?.lastWrittenCoverByPrefix[prefix], prevWritten == imgId, prevFile != nil {
                    if let completion = completion {
                        DispatchQueue.main.async(execute: completion)
                    }
                    return
                }
                let maxDim: CGFloat = 240
                let maxSide = max(img.size.width, img.size.height)
                let scale = maxSide > maxDim ? (maxDim / maxSide) : 1.0
                let targetSize = CGSize(
                    width: max(1, round(img.size.width * scale)),
                    height: max(1, round(img.size.height * scale))
                )
                let format = UIGraphicsImageRendererFormat()
                format.scale = 1.0
                format.opaque = true
                let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
                let resized = renderer.image { _ in
                    img.draw(in: CGRect(origin: .zero, size: targetSize))
                }
                if let data = resized.jpegData(compressionQuality: 0.78) {
                    let newName = "\(prefix)_\(Int(Date().timeIntervalSince1970 * 1000)).jpg"
                    let newURL = containerURL.appendingPathComponent(newName)
                    if (try? data.write(to: newURL, options: .atomic)) != nil {
                        defaults.set(newName, forKey: defaultsKey)
                        self?.lastWrittenCoverByPrefix[prefix] = imgId
                        if let old = prevFile, old != newName {
                            try? FileManager.default.removeItem(at: containerURL.appendingPathComponent(old))
                        }
                    }
                }
            } else {
                self?.lastWrittenCoverByPrefix.removeValue(forKey: prefix)
                defaults.removeObject(forKey: defaultsKey)
                if let old = prevFile {
                    try? FileManager.default.removeItem(at: containerURL.appendingPathComponent(old))
                }
                try? FileManager.default.removeItem(at: containerURL.appendingPathComponent(fallbackName))
            }
            if let completion = completion {
                DispatchQueue.main.async(execute: completion)
            }
        }
    }

    private func decodeDownsampledImage(from coverStr: String, maxPixelSize: CGFloat) -> UIImage? {
        guard coverStr.hasPrefix("data:image"),
              let comma = coverStr.firstIndex(of: ",") else { return nil }
        let b64 = String(coverStr[coverStr.index(after: comma)...])
        guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else { return nil }
        let srcOpts = [kCGImageSourceShouldCache: false] as CFDictionary
        if let src = CGImageSourceCreateWithData(data as CFData, srcOpts) {
            let thumbOpts: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: false,
                kCGImageSourceThumbnailMaxPixelSize: maxPixelSize
            ]
            if let cgImg = CGImageSourceCreateThumbnailAtIndex(src, 0, thumbOpts as CFDictionary) {
                return UIImage(cgImage: cgImg)
            }
        }
        return UIImage(data: data)
    }

    private func decodeCoverUIImage(from coverStr: String) -> UIImage? {
        return decodeDownsampledImage(from: coverStr, maxPixelSize: 240)
    }

    private func syncWidgetNextUpToAppGroup(reloadTimelineIfPlaying: Bool = true) {
        let groupID = resolvedAppGroupID()
        guard let defaults = UserDefaults(suiteName: groupID) else { return }
        if let next = nextUpPayload,
           let nextTid = next["trackId"] as? String, !nextTid.isEmpty,
           let nextTitle = next["title"] as? String, !nextTitle.isEmpty {
            let forTid = (next["forTrackId"] as? String) ?? ""
            if forTid.isEmpty || currentTrackId.isEmpty || forTid == currentTrackId {
                let nextArtist = (next["artist"] as? String) ?? ""
                let nextAlbum = (next["album"] as? String) ?? ""
                let nextQuality = (next["qualityBadge"] as? String) ?? "LOSSLESS"
                let nextDur = finiteDouble(next["duration"], fallback: 0.0, min: 0.0, max: 86400.0)
                let boundForId = forTid.isEmpty ? currentTrackId : forTid
                let nextSig = "\(boundForId)|\(nextTid)|\(nextTitle)|\(safeRoundedInt(nextDur))"
                defaults.set(boundForId, forKey: "widget_next_forTrackId")
                defaults.set(nextTid, forKey: "widget_next_trackId")
                defaults.set(nextTitle, forKey: "widget_next_title")
                defaults.set(nextArtist, forKey: "widget_next_artist")
                defaults.set(nextAlbum, forKey: "widget_next_album")
                defaults.set(nextQuality.isEmpty ? "LOSSLESS" : nextQuality, forKey: "widget_next_qualityBadge")
                defaults.set(nextDur, forKey: "widget_next_duration")
                if nextSig != lastWidgetNextSig {
                    let nextCoverImg = decodeCoverUIImage(from: (next["cover"] as? String) ?? "")
                    lastWidgetNextSig = nextSig
                    let shouldReload = reloadTimelineIfPlaying && (useEnginePlayer ? enginePlayer.isPlaying : ((player?.rate ?? 0) > 0)) && currentDuration > 1.0
                    writeWidgetCoverImage(nextCoverImg, prefix: "widget_next_cover", defaultsKey: "widget_next_cover_file", fallbackName: "widget_next_cover.jpg", defaults: defaults, groupID: groupID) { [weak self] in
                        if shouldReload {
                            self?.triggerTargetedWidgetReloadNow(isTrackChange: false)
                        }
                    }
                }
                return
            }
        }
        if !lastWidgetNextSig.isEmpty || defaults.string(forKey: "widget_next_title") != nil {
            defaults.removeObject(forKey: "widget_next_forTrackId")
            defaults.removeObject(forKey: "widget_next_trackId")
            defaults.removeObject(forKey: "widget_next_title")
            defaults.removeObject(forKey: "widget_next_artist")
            defaults.removeObject(forKey: "widget_next_album")
            defaults.removeObject(forKey: "widget_next_qualityBadge")
            defaults.removeObject(forKey: "widget_next_duration")
            writeWidgetCoverImage(nil, prefix: "widget_next_cover", defaultsKey: "widget_next_cover_file", fallbackName: "widget_next_cover.jpg", defaults: defaults, groupID: groupID)
            lastWidgetNextSig = ""
        }
    }

    // Update the shared clock while playing without spending WidgetKit reload
    // budget on every player tick. Both players call this on the main queue.
    private func sampleWidgetClock(_ elapsed: Double) {
        let now = Date().timeIntervalSince1970
        guard playbackRequested, elapsed.isFinite, now - lastWidgetSample >= 12,
              let defaults = UserDefaults(suiteName: resolvedAppGroupID()) else { return }
        lastWidgetSample = now
        defaults.set(max(0, elapsed), forKey: "widget_elapsed")
        defaults.set(now, forKey: "widget_updatedAt")
        defaults.set(now, forKey: "widget_heartbeatAt")
        if currentDuration > elapsed {
            defaults.set(now + (currentDuration - elapsed) / Double(currentRate) + 0.6, forKey: "widget_expectedEndAt")
        }
    }

    private func syncWidgetState(saveCover: Bool = false, forceReload: Bool = false) {
        let groupID = resolvedAppGroupID()
        guard let defaults = UserDefaults(suiteName: groupID) else { return }
        let isPlaying = useEnginePlayer ? enginePlayer.isPlaying : ((player?.rate ?? 0) > 0)
        let rawElapsed = useEnginePlayer ? enginePlayer.currentTime : (player.map { CMTimeGetSeconds($0.currentTime()) } ?? 0)
        let safeElapsed = rawElapsed.isFinite && rawElapsed >= 0 ? rawElapsed : 0
        let rateVal = Double(max(currentRate, 0.25))
        let remaining = (isPlaying && currentDuration > safeElapsed + 1.0)
            ? ((currentDuration - safeElapsed) / rateVal)
            : 0
        let nowTs = Date().timeIntervalSince1970

        lastWidgetSample = nowTs
        defaults.removeObject(forKey: "widget_unansweredAt")
        defaults.set(currentTrackId, forKey: "widget_trackId")
        defaults.set(rateVal, forKey: "widget_rate")
        defaults.set(currentTitle, forKey: "widget_title")
        defaults.set(currentArtist, forKey: "widget_artist")
        defaults.set(currentAlbum, forKey: "widget_album")
        defaults.set(currentQualityBadge, forKey: "widget_qualityBadge")
        defaults.set(isPlaying, forKey: "widget_isPlaying")
        defaults.set(safeElapsed, forKey: "widget_elapsed")
        defaults.set(currentDuration, forKey: "widget_duration")
        defaults.set(nowTs, forKey: "widget_updatedAt")
        defaults.set(nowTs, forKey: "widget_heartbeatAt")
        syncPiPLyrics()
        if remaining > 0 {
            defaults.set(Date().timeIntervalSince1970 + remaining + 0.6, forKey: "widget_expectedEndAt")
        } else {
            defaults.removeObject(forKey: "widget_expectedEndAt")
        }

        let safeDuration = currentDuration.isFinite && currentDuration >= 0 ? currentDuration : 0.0
        let reloadSig = "\(currentTrackId)|\(rateVal)|\(currentTitle)|\(safeRoundedInt(safeDuration))|\(isPlaying ? 1 : 0)|\(safeRoundedInt(safeElapsed / 5.0))"
        let nowReload = Date().timeIntervalSince1970
        let shouldReload = saveCover || forceReload || reloadSig != lastWidgetReloadSig || (nowReload - lastWidgetReloadAt) >= 4.0
        if shouldReload {
            lastWidgetReloadSig = reloadSig
            lastWidgetReloadAt = nowReload
        }
        if saveCover {
            syncWidgetNextUpToAppGroup(reloadTimelineIfPlaying: false)
            writeWidgetCoverImage(currentCoverImage, prefix: "widget_cover", defaultsKey: "widget_cover_file", fallbackName: "widget_cover.jpg", defaults: defaults, groupID: groupID) { [weak self] in
                if shouldReload {
                    self?.triggerTargetedWidgetReloadNow(isTrackChange: true)
                }
            }
        } else if shouldReload {
            triggerTargetedWidgetReloadNow(isTrackChange: false)
        }
    }

    private func endPiPLyrics() {
        if #available(iOS 15.0, *) {
            pipManager.stopAll()
        }
    }

    private func updateNowPlayingMetadataOnly(overrideIsPlaying: Bool? = nil, overrideElapsed: Double? = nil) {
        let isPlayingNow = overrideIsPlaying ?? (useEnginePlayer ? enginePlayer.isPlaying : ((player?.rate ?? 0) > 0))
        let elapsedNow = overrideElapsed ?? (useEnginePlayer ? enginePlayer.currentTime : (player.map { CMTimeGetSeconds($0.currentTime()) } ?? 0))
        let showLyricInIsland = islandLyricsEnabled && isPlayingNow && !currentLyricLine.isEmpty
        let npTitle = showLyricInIsland ? currentLyricLine : currentTitle
        let npArtist = showLyricInIsland
            ? (currentArtist.isEmpty ? currentTitle : "\(currentTitle) · \(currentArtist)")
            : currentArtist
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: npTitle,
            MPMediaItemPropertyArtist: npArtist,
            MPMediaItemPropertyAlbumTitle: currentAlbum,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsedNow,
            MPMediaItemPropertyPlaybackDuration: currentDuration,
            MPNowPlayingInfoPropertyPlaybackRate: isPlayingNow ? Double(currentRate) : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: Double(currentRate),
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue
        ]
        if let art = currentArtwork {
            info[MPMediaItemPropertyArtwork] = art
        }
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), !currentAnimatedArtworkId.isEmpty {
            let supportedKeys = MPNowPlayingInfoCenter.supportedAnimatedArtworkKeys
            if supportedKeys.contains(MPNowPlayingInfoProperty1x1AnimatedArtwork),
               let obj1x1 = cachedAnimatedObj1x1 {
                info[MPNowPlayingInfoProperty1x1AnimatedArtwork] = obj1x1
            }
            if supportedKeys.contains(MPNowPlayingInfoProperty3x4AnimatedArtwork),
               let obj3x4 = cachedAnimatedObj3x4 {
                info[MPNowPlayingInfoProperty3x4AnimatedArtwork] = obj3x4
            }
        }
        #endif
        let center = MPNowPlayingInfoCenter.default()
        center.nowPlayingInfo = info
        if #available(iOS 13.0, *) {
            center.playbackState = isPlayingNow ? .playing : .paused
        }
        scheduleIdleIslandReleaseIfPaused(isPlayingNow: isPlayingNow)
    }

    private func scheduleIdleIslandReleaseIfPaused(isPlayingNow: Bool) {
        if isPlayingNow || interruptedTrackId != nil {
            idleReleaseWork?.cancel()
            idleReleaseWork = nil
            return
        }
        if idleReleaseWork != nil { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            self.idleReleaseWork = nil
            let stillPlaying = self.useEnginePlayer ? self.enginePlayer.isPlaying : ((self.player?.rate ?? 0) > 0)
            guard !stillPlaying, self.interruptedTrackId == nil else { return }
            self.enginePlayer.suspendEngine()
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            let center = MPNowPlayingInfoCenter.default()
            center.nowPlayingInfo = nil
            if #available(iOS 13.0, *) {
                center.playbackState = .stopped
            }
        }
        idleReleaseWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 45.0, execute: work)
    }

    private func updateNowPlayingInfo(saveCoverToWidget: Bool = false, forceWidgetReload: Bool = false) {
        updateNowPlayingMetadataOnly()
        syncWidgetState(saveCover: saveCoverToWidget, forceReload: forceWidgetReload)
    }

    private func cleanupPlayer() {
        pendingWidgetSeek = nil
        playbackRequested = false
        interruptedTrackId = nil
        if let obs = timeObserver, let p = player {
            p.removeTimeObserver(obs)
        }
        timeObserver = nil
        if let eObs = endObserver {
            NotificationCenter.default.removeObserver(eObs)
        }
        endObserver = nil
        if let fObs = failedObserver {
            NotificationCenter.default.removeObserver(fObs)
        }
        failedObserver = nil
        enginePlayer.stop()
        useEnginePlayer = false
        player?.pause()
        player = nil
    }

    private func decodeArtwork(from coverStr: String) -> MPMediaItemArtwork? {
        if coverStr.hasPrefix("data:image") {
            let sig = "\(coverStr.count):\(coverStr.prefix(64)):\(coverStr.suffix(24))"
            if sig == lastDecodedCoverKey, let cachedArt = currentArtwork {
                return cachedArt
            }
            if let img = decodeDownsampledImage(from: coverStr, maxPixelSize: 512) {
                lastDecodedCoverKey = sig
                self.currentCoverImage = img
                return MPMediaItemArtwork(boundsSize: img.size) { _ in img }
            }
        }
        lastDecodedCoverKey = ""
        if let img = UIImage(named: "AppIcon") ?? UIImage(contentsOfFile: Bundle.main.path(forResource: "icon-512", ofType: "png", inDirectory: "public") ?? "") {
            self.currentCoverImage = img
            return MPMediaItemArtwork(boundsSize: img.size) { _ in img }
        }
        self.currentCoverImage = nil
        return nil
    }

    private func beginEndedBackgroundTask() {
        if endedBgTask != .invalid {
            UIApplication.shared.endBackgroundTask(endedBgTask)
            endedBgTask = .invalid
        }
        endedBgTask = UIApplication.shared.beginBackgroundTask(withName: "FengTrackEndAdvance") { [weak self] in
            guard let self = self else { return }
            if self.endedBgTask != .invalid {
                UIApplication.shared.endBackgroundTask(self.endedBgTask)
                self.endedBgTask = .invalid
            }
        }
    }

    private func endEndedBackgroundTask() {
        if endedBgTask != .invalid {
            UIApplication.shared.endBackgroundTask(endedBgTask)
            endedBgTask = .invalid
        }
    }

    private func handleNativePlaybackEnded() {
        guard playbackRequested else { return }
        playbackRequested = false
        interruptedTrackId = nil
        beginEndedBackgroundTask()
        if let next = nextUpPayload,
           let nextTid = next["trackId"] as? String, !nextTid.isEmpty,
           let nextUrlStr = next["url"] as? String, !nextUrlStr.isEmpty, URL(string: nextUrlStr) != nil {
            let forTid = (next["forTrackId"] as? String) ?? ""
            let contextMatches = forTid.isEmpty || currentTrackId.isEmpty || forTid == currentTrackId
            if contextMatches {
                // Preserve nextUpPayload for single-track repeat (forTid == nextTid); consume for sequential/shuffle
                if forTid != nextTid {
                    nextUpPayload = nil
                }
                loadTrackFromPayload(next, isAutoAdvance: true)
                DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
                    self?.endEndedBackgroundTask()
                }
                return
            }
        }
        // Fallback when queue ended or no valid nextUp is pre-armed
        updateNowPlayingMetadataOnly()
        sendEvent("ended", extra: [:])
        pendingEndedWidgetSyncWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            let playingNow = self.useEnginePlayer ? self.enginePlayer.isPlaying : ((self.player?.rate ?? 0) > 0)
            if !playingNow {
                self.syncWidgetState(saveCover: false, forceReload: true)
            }
            self.endEndedBackgroundTask()
        }
        pendingEndedWidgetSyncWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 6.0, execute: work)
    }

    private func loadTrackFromPayload(_ body: [String: Any], isAutoAdvance: Bool) {
        guard let urlStr = body["url"] as? String,
              let rawUrl = URL(string: urlStr) else { return }
        pendingEndedWidgetSyncWork?.cancel()
        pendingEndedWidgetSyncWork = nil
        cleanupPlayer()
        let incomingTid = (body["trackId"] as? String) ?? ""
        currentTrackId = incomingTid
        if !isAutoAdvance,
           let pendingNext = nextUpPayload,
           let pendingFor = pendingNext["forTrackId"] as? String,
           !pendingFor.isEmpty, pendingFor != incomingTid {
            nextUpPayload = nil
        }
        currentTitle = (body["title"] as? String) ?? "FENG MUSIC"
        currentArtist = (body["artist"] as? String) ?? ""
        currentAlbum = (body["album"] as? String) ?? ""
        if let qBadge = body["qualityBadge"] as? String, !qBadge.isEmpty {
            currentQualityBadge = qBadge
        } else {
            currentQualityBadge = "LOSSLESS"
        }
        if let gp = body["gaplessEnabled"] as? Bool {
            gaplessEnabled = gp
        }
        currentRate = Float(finiteDouble(body["rate"], fallback: 1.0, min: 0.25, max: 2.0))
        pendingResumeTime = isAutoAdvance ? 0 : finiteDouble(body["resumeTime"], fallback: 0.0, min: 0.0, max: 86400.0)
        currentDuration = finiteDouble(body["duration"], fallback: 0.0, min: 0.0, max: 86400.0)
        didSendMeta = false
        didSendError = false
        currentArtwork = decodeArtwork(from: (body["cover"] as? String) ?? "")
        if incomingTid != currentAnimatedTrackId {
            clearAnimatedArtworkState()
        }

        if let eqOn = body["eqEnabled"] as? Bool { fxEqEnabled = eqOn }
        if let gains = body["eqGains"] as? [NSNumber], gains.count == 5 {
            fxEqGains = gains.map {
                let v = $0.floatValue
                return v.isFinite ? max(-12.0, min(12.0, v)) : 0.0
            }
        }
        if let peq = body["peqBands"] as? [[String: Any]] {
            fxPeqBands = Array(peq.prefix(15))
        }
        if body["eqPreampGain"] != nil {
            fxEqPreampGain = Float(finiteDouble(body["eqPreampGain"], fallback: 1.0, min: 0.06, max: 1.0))
        }
        if let rev = body["reverbPreset"] as? String { fxReverbPreset = rev }
        if let tm = body["transitionMode"] as? String { fxTransitionMode = tm }
        if let bm = body["smartBeatMatchEnabled"] as? Bool { fxSmartBeatMatchEnabled = bm }
        if let fOn = body["fadeEnabled"] as? Bool { fxFadeEnabled = fOn }
        if body["fadeSecs"] != nil { fxFadeSecs = finiteDouble(body["fadeSecs"], fallback: fxFadeSecs, min: 0.0, max: 8.0) }
        if body["loudnessGain"] != nil { fxLoudnessGain = Float(finiteDouble(body["loudnessGain"], fallback: Double(fxLoudnessGain), min: 0.25, max: 2.0)) }
        currentLyricLine = ""
        nativeLyrics = []
        activeNativeLyricIdx = -1
        configureLongFormAudioSession(activate: true)

        let incomingLyrics = body["lyrics"] as? [[String: Any]]
        let incomingOffset = body["lyricOffset"] as? Double
        islandLyricsEnabled = true
        if let pipPref = body["pipLyricsEnabled"] as? Bool {
            if #available(iOS 15.0, *) {
                pipManager.setEnabled(pipPref, startNow: false, window: self.webView?.window)
            }
        }
        let autoPlay = isAutoAdvance ? true : ((body["autoPlay"] as? Bool) ?? false)
        playbackRequested = autoPlay
        let url = rawUrl

        enginePlayer.onTimeUpdate = { [weak self] cur, dur in
            guard let self = self, self.useEnginePlayer else { return }
            self.sampleWidgetClock(cur)
            self.updateNativeLyricForTime(cur, force: false)
            if self.isAppForeground {
                self.sendEvent("timeupdate", extra: ["currentTime": cur, "duration": dur])
            }
        }
        enginePlayer.onAudioEnergy = { [weak self] rms, bass in
            guard let self = self, self.useEnginePlayer, self.isAppForeground, self.energyMonitorRequested else { return }
            let js = String(format: "window.__fengAudioEnergy && window.__fengAudioEnergy(%.3f,%.3f)", rms, bass)
            self.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
        enginePlayer.setEnergyMonitoringEnabled(energyMonitorRequested && isAppForeground)
        enginePlayer.onEnded = { [weak self] in
            guard let self = self, self.useEnginePlayer else { return }
            self.handleNativePlaybackEnded()
        }
        enginePlayer.onEngineStartFailed = { [weak self] in
            guard let self = self, self.useEnginePlayer else { return }
            self.playbackRequested = false
            self.updateNowPlayingInfo(forceWidgetReload: true)
            self.sendEvent("pause", extra: [:])
        }
        enginePlayer.onCrossfadeCancelled = { [weak self] in
            guard let self = self, self.useEnginePlayer else { return }
            self.sendEvent("transitionCancelled", extra: [:])
        }
        enginePlayer.onGaplessTransition = { [weak self] nextTid, nextDur, isXfade, xfadeDur in
            guard let self = self, self.useEnginePlayer else { return }
            if let next = self.nextUpPayload, (next["trackId"] as? String) == nextTid {
                self.interruptedTrackId = nil
                self.currentTrackId = nextTid
                self.currentTitle = (next["title"] as? String) ?? "FENG MUSIC"
                self.currentArtist = (next["artist"] as? String) ?? ""
                self.currentAlbum = (next["album"] as? String) ?? ""
                if let qb = next["qualityBadge"] as? String, !qb.isEmpty { self.currentQualityBadge = qb }
                self.currentArtwork = self.decodeArtwork(from: (next["cover"] as? String) ?? "")
                self.currentDuration = nextDur
                if nextTid != self.currentAnimatedTrackId {
                    self.clearAnimatedArtworkState()
                }
                let forTid = (next["forTrackId"] as? String) ?? ""
                if forTid != nextTid { self.nextUpPayload = nil }
                if let rawLyrics = next["lyrics"] as? [[String: Any]], !rawLyrics.isEmpty {
                    self.setNativeLyrics(from: rawLyrics, offset: next["lyricOffset"] as? Double)
                } else {
                    self.nativeLyrics = []
                    self.currentLyricLine = ""
                    self.syncPiPLyrics()
                }
                if !self.enginePlayer.currentAudioSpec.isEmpty {
                    var sp = self.enginePlayer.currentAudioSpec
                    sp["trackId"] = nextTid
                    self.sendEvent("audiospec", extra: sp)
                }
                self.updateNowPlayingInfo(saveCoverToWidget: true, forceWidgetReload: true)
                var extra: [String: Any] = [
                    "trackId": nextTid,
                    "duration": nextDur,
                    "gapless": !isXfade,
                    "crossfade": isXfade,
                    "engineMode": "avAudioEngine"
                ]
                if isXfade && xfadeDur > 0 {
                    extra["transitionDuration"] = xfadeDur
                    extra["transitionMode"] = self.fxTransitionMode == "smart" ? "smart" : "fixed"
                }
                if let tok = next["transitionToken"] as? NSNumber, tok.intValue > 0 {
                    extra["transitionToken"] = tok.intValue
                }
                if let rev = next["queueRevision"] as? NSNumber, rev.intValue > 0 {
                    extra["queueRevision"] = rev.intValue
                }
                self.sendEvent("autoAdvanced", extra: extra)
            }
        }
        if enginePlayer.load(url: url, resumeTime: pendingResumeTime, rate: currentRate, autoPlay: autoPlay) {
            useEnginePlayer = true
            let actuallyPlaying = autoPlay && enginePlayer.isPlaying
            playbackRequested = actuallyPlaying
            currentDuration = enginePlayer.duration
            didSendMeta = true
            enginePlayer.applyFx(
                eqEnabled: fxEqEnabled,
                eqGains: fxEqGains,
                loudnessGain: fxLoudnessGain,
                fadeFactor: fxFadeFactor,
                rampSec: 0.04,
                reverbPreset: fxReverbPreset,
                fadeEnabled: fxFadeEnabled,
                fadeSecs: fxFadeSecs,
                peqBands: fxPeqBands,
                eqPreampGain: fxEqPreampGain,
                transitionMode: fxTransitionMode,
                smartBeatMatchEnabled: fxSmartBeatMatchEnabled
            )
            if !enginePlayer.currentAudioSpec.isEmpty {
                var specPayload = enginePlayer.currentAudioSpec
                specPayload["trackId"] = incomingTid
                sendEvent("audiospec", extra: specPayload)
            }
            if let rawLyrics = incomingLyrics, !rawLyrics.isEmpty {
                setNativeLyrics(from: rawLyrics, offset: incomingOffset)
            } else {
                syncPiPLyrics()
            }
            if isAutoAdvance {
                updateNowPlayingInfo(saveCoverToWidget: true)
                sendEvent("autoAdvanced", extra: ["trackId": incomingTid, "duration": currentDuration, "isPlaying": actuallyPlaying, "engineMode": "avAudioEngine"])
            } else {
                sendEvent("loadedmetadata", extra: ["duration": currentDuration, "engineMode": "avAudioEngine"])
                updateNowPlayingInfo(saveCoverToWidget: true)
                if actuallyPlaying {
                    sendEvent("play", extra: ["engineMode": "avAudioEngine"])
                    sendEvent("playing", extra: ["engineMode": "avAudioEngine"])
                } else if autoPlay {
                    sendEvent("pause", extra: [:])
                }
            }
            return
        }
        if let rawLyrics = incomingLyrics, !rawLyrics.isEmpty {
            setNativeLyrics(from: rawLyrics, offset: incomingOffset)
        } else {
            syncPiPLyrics()
        }

        let item: AVPlayerItem
        if url.isFileURL {
            item = AVPlayerItem(url: url)
        } else {
            let lowerStr = url.absoluteString.lowercased()
            var hdrs: [String: String] = [
                "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"
            ]
            if lowerStr.contains("126.net") || lowerStr.contains("163.com") {
                hdrs["Referer"] = "https://music.163.com/"
            } else if lowerStr.contains("qq.com") {
                hdrs["Referer"] = "https://y.qq.com/"
            }
            let streamAsset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": hdrs])
            item = AVPlayerItem(asset: streamAsset)
        }
        let newPlayer = AVPlayer(playerItem: item)
        self.player = newPlayer

        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            guard let self = self, self.player?.currentItem === item else { return }
            self.handleNativePlaybackEnded()
        }

        failedObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] note in
            guard let self = self, self.player?.currentItem === item, !self.didSendError else { return }
            self.playbackRequested = false
            self.interruptedTrackId = nil
            self.didSendError = true
            let errMsg = (note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error)?.localizedDescription ?? "音频播放失败"
            self.updateNowPlayingInfo()
            self.sendEvent("error", extra: ["message": errMsg])
        }

        timeObserver = newPlayer.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main) { [weak self] cmTime in
            guard let self = self, self.player?.currentItem === item else { return }
            if !self.didSendError && item.status == .failed {
                self.playbackRequested = false
                self.interruptedTrackId = nil
                self.didSendError = true
                let errMsg = item.error?.localizedDescription ?? "无法解码该音频文件或授权已失效"
                self.updateNowPlayingInfo()
                self.sendEvent("error", extra: ["message": errMsg])
                return
            }
            let resolvedDur = self.resolveItemDuration(item)
            if !self.didSendMeta && item.status == .readyToPlay && resolvedDur > 0 {
                self.didSendMeta = true
                let durChanged = self.currentDuration <= 1.0 || abs(resolvedDur - self.currentDuration) >= 1.0
                self.currentDuration = resolvedDur
                if self.pendingResumeTime > 0 && self.pendingResumeTime < resolvedDur - 1 {
                    newPlayer.seek(to: CMTime(seconds: self.pendingResumeTime, preferredTimescale: 600)) { [weak self] _ in
                        DispatchQueue.main.async { self?.updateNowPlayingInfo(forceWidgetReload: true) }
                    }
                    self.pendingResumeTime = 0
                } else if durChanged {
                    self.updateNowPlayingInfo(saveCoverToWidget: false, forceWidgetReload: true)
                } else {
                    self.updateNowPlayingMetadataOnly()
                }
                self.sendEvent("loadedmetadata", extra: ["duration": resolvedDur, "engineMode": "avPlayer"])
            } else if resolvedDur > 1.0 && (self.currentDuration <= 1.0 || abs(resolvedDur - self.currentDuration) >= 2.0) {
                self.currentDuration = resolvedDur
                self.updateNowPlayingInfo(saveCoverToWidget: false, forceWidgetReload: true)
                self.sendEvent("loadedmetadata", extra: ["duration": resolvedDur, "engineMode": "avPlayer"])
            }
            let cur = CMTimeGetSeconds(cmTime)
            if cur.isFinite {
                self.sampleWidgetClock(cur)
                self.updateNativeLyricForTime(cur, force: false)
                if self.isAppForeground {
                    self.sendEvent("timeupdate", extra: ["currentTime": cur, "duration": self.currentDuration])
                }
            }
        }

        if autoPlay {
            newPlayer.play()
            newPlayer.rate = currentRate
            updateNowPlayingInfo(saveCoverToWidget: true)
            if isAutoAdvance {
                sendEvent("autoAdvanced", extra: ["trackId": incomingTid, "duration": currentDuration, "isPlaying": true, "engineMode": "avPlayer"])
            } else {
                sendEvent("play", extra: ["trackId": incomingTid, "engineMode": "avPlayer"])
            }
        } else {
            updateNowPlayingInfo(saveCoverToWidget: true)
            if isAutoAdvance {
                sendEvent("autoAdvanced", extra: ["trackId": incomingTid, "duration": currentDuration, "isPlaying": false, "engineMode": "avPlayer"])
            }
        }
    }

    private func resolveItemDuration(_ item: AVPlayerItem) -> Double {
        let d = CMTimeGetSeconds(item.duration)
        if d.isFinite && d > 1.0 { return d }
        if let lastRange = item.seekableTimeRanges.last?.timeRangeValue {
            let endSec = CMTimeGetSeconds(CMTimeRangeGetEnd(lastRange))
            if endSec.isFinite && endSec > 1.0 { return endSec }
        }
        let ad = CMTimeGetSeconds(item.asset.duration)
        if ad.isFinite && ad > 1.0 { return ad }
        return 0
    }

    private func canonicalAnimatedCacheKey(urlStr: String, artId: String, slotTag: String) -> String {
        var basePath = urlStr
        if var comps = URLComponents(string: urlStr) {
            comps.query = nil
            comps.fragment = nil
            if let stripped = comps.string, !stripped.isEmpty {
                basePath = stripped
            }
        }
        return "\(artId)|\(slotTag)|\(basePath)"
    }

    private func stableAnimatedHash(_ str: String) -> String {
        var h: UInt64 = 14695981039346656037
        for b in str.utf8 {
            h ^= UInt64(b)
            h = h &* 1099511628211
        }
        return String(format: "%016llx", h)
    }

    private func animatedArtworkCacheDir() -> URL? {
        guard let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
        let dir = base.appendingPathComponent("FengAnimatedArtwork", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func pruneAnimatedArtworkCacheIfNeeded(dir: URL, maxBytes: Int64 = 40 * 1024 * 1024) {
        DispatchQueue.global(qos: .utility).async {
            let fm = FileManager.default
            guard let files = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey], options: .skipsHiddenFiles) else { return }
            var items: [(url: URL, date: Date, size: Int64)] = []
            var total: Int64 = 0
            for f in files {
                let vals = try? f.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
                let sz = Int64(vals?.fileSize ?? 0)
                total += sz
                items.append((f, vals?.contentModificationDate ?? Date.distantPast, sz))
            }
            guard total > maxBytes else { return }
            items.sort { $0.date < $1.date }
            for it in items {
                if total <= maxBytes * 3 / 4 { break }
                try? fm.removeItem(at: it.url)
                total -= it.size
            }
        }
    }

    private func clearAnimatedArtworkState() {
        animatedTask3x4?.cancel()
        animatedTask3x4 = nil
        animatedTask1x1?.cancel()
        animatedTask1x1 = nil
        currentAnimatedTrackId = ""
        currentAnimatedArtworkId = ""
        currentAnimatedUrl3x4 = ""
        currentAnimatedUrl1x1 = ""
        cachedAnimatedLocal3x4 = nil
        cachedAnimatedLocal1x1 = nil
        cachedAnimatedPreview3x4 = nil
        cachedAnimatedPreview1x1 = nil
        cachedAnimatedObj3x4 = nil
        cachedAnimatedObj1x1 = nil
    }

    private func pushAnimatedArtworkStatusToWeb(_ statusText: String) {
        let lit = jsStringLiteral(statusText)
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript("window.__fengAnimatedArtworkStatus && window.__fengAnimatedArtworkStatus(\(lit));", completionHandler: nil)
        }
    }

    private func cropImageToExactAspect(_ source: UIImage, targetSize: CGSize, fallbackAspect: CGFloat) -> UIImage {
        let desiredAspect: CGFloat = (targetSize.width > 10 && targetSize.height > 10)
            ? (targetSize.width / targetSize.height)
            : fallbackAspect
        let srcW = source.size.width * source.scale
        let srcH = source.size.height * source.scale
        guard srcW > 0, srcH > 0 else { return source }
        let srcAspect = srcW / srcH
        let outW: CGFloat = targetSize.width > 10 ? min(targetSize.width, 1080) : (desiredAspect < 0.9 ? 750 : 900)
        let outH: CGFloat = round(outW / desiredAspect)
        let outSize = CGSize(width: outW, height: outH)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: outSize, format: format)
        return renderer.image { _ in
            var drawRect: CGRect
            if srcAspect > desiredAspect {
                let scaledW = outH * srcAspect
                drawRect = CGRect(x: (outW - scaledW) * 0.5, y: 0, width: scaledW, height: outH)
            } else {
                let scaledH = outW / srcAspect
                drawRect = CGRect(x: 0, y: (outH - scaledH) * 0.5, width: outW, height: scaledH)
            }
            source.draw(in: drawRect)
        }
    }

    private func prepareStandardAnimatedMp4(rawFile: URL, destFile: URL, completion: @escaping (URL?, CGFloat, UIImage?) -> Void) {
        let asset = AVURLAsset(url: rawFile)
        let finishWithFile: (URL) -> Void = { finalUrl in
            let finalAsset = AVURLAsset(url: finalUrl)
            var aspect: CGFloat = 0
            if let vTrack = finalAsset.tracks(withMediaType: .video).first {
                let sz = vTrack.naturalSize.applying(vTrack.preferredTransform)
                let w = abs(sz.width)
                let h = abs(sz.height)
                if w > 10 && h > 10 { aspect = w / h }
            }
            let gen = AVAssetImageGenerator(asset: finalAsset)
            gen.appliesPreferredTrackTransform = true
            gen.requestedTimeToleranceBefore = .zero
            gen.requestedTimeToleranceAfter = CMTime(seconds: 0.35, preferredTimescale: 600)
            var firstFrame: UIImage? = nil
            if let cgImg = try? gen.copyCGImage(at: .zero, actualTime: nil) {
                firstFrame = UIImage(cgImage: cgImg)
            }
            completion(finalUrl, aspect, firstFrame)
        }

        let fm = FileManager.default
        let tmpExport = destFile.deletingLastPathComponent().appendingPathComponent("\(UUID().uuidString)_remux.mp4")
        // Remux fragmented HLS fMP4 (mvex/moof) into a standard moov-at-front MP4 required by iOS 26 SpringBoard AVPlayerLayer
        if let exporter = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) {
            exporter.outputURL = tmpExport
            exporter.outputFileType = .mp4
            exporter.shouldOptimizeForNetworkUse = true
            exporter.exportAsynchronously {
                if exporter.status == .completed, fm.fileExists(atPath: tmpExport.path) {
                    if fm.fileExists(atPath: destFile.path) { try? fm.removeItem(at: destFile) }
                    do {
                        try fm.moveItem(at: tmpExport, to: destFile)
                        try? fm.removeItem(at: rawFile)
                        finishWithFile(destFile)
                        return
                    } catch {
                        try? fm.removeItem(at: tmpExport)
                    }
                } else {
                    try? fm.removeItem(at: tmpExport)
                }
                // Fallback: re-encode with VideoToolbox hardware encoder if passthrough failed on fMP4
                if let reenc = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetHighestQuality) {
                    let tmpRe = destFile.deletingLastPathComponent().appendingPathComponent("\(UUID().uuidString)_reenc.mp4")
                    reenc.outputURL = tmpRe
                    reenc.outputFileType = .mp4
                    reenc.shouldOptimizeForNetworkUse = true
                    reenc.exportAsynchronously {
                        if reenc.status == .completed, fm.fileExists(atPath: tmpRe.path) {
                            if fm.fileExists(atPath: destFile.path) { try? fm.removeItem(at: destFile) }
                            if (try? fm.moveItem(at: tmpRe, to: destFile)) != nil {
                                try? fm.removeItem(at: rawFile)
                                finishWithFile(destFile)
                                return
                            }
                        }
                        try? fm.removeItem(at: tmpRe)
                        // Last resort: move raw file if already playable standard mp4
                        if fm.fileExists(atPath: destFile.path) { try? fm.removeItem(at: destFile) }
                        if (try? fm.moveItem(at: rawFile, to: destFile)) != nil {
                            finishWithFile(destFile)
                        } else {
                            try? fm.removeItem(at: rawFile)
                            completion(nil, 0, nil)
                        }
                    }
                } else {
                    if fm.fileExists(atPath: destFile.path) { try? fm.removeItem(at: destFile) }
                    if (try? fm.moveItem(at: rawFile, to: destFile)) != nil {
                        finishWithFile(destFile)
                    } else {
                        try? fm.removeItem(at: rawFile)
                        completion(nil, 0, nil)
                    }
                }
            }
        } else {
            if fm.fileExists(atPath: destFile.path) { try? fm.removeItem(at: destFile) }
            if (try? fm.moveItem(at: rawFile, to: destFile)) != nil {
                finishWithFile(destFile)
            } else {
                try? fm.removeItem(at: rawFile)
                completion(nil, 0, nil)
            }
        }
    }

    private func rebuildCachedAnimatedArtworkObjects() {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), !currentAnimatedArtworkId.isEmpty {
            let animId = currentAnimatedArtworkId
            let supportedKeys = MPNowPlayingInfoCenter.supportedAnimatedArtworkKeys
            var readyTags: [String] = []
            if supportedKeys.contains(MPNowPlayingInfoProperty1x1AnimatedArtwork),
               let local1x1 = cachedAnimatedLocal1x1,
               FileManager.default.fileExists(atPath: local1x1.path) {
                let baseImg = cachedAnimatedPreview1x1 ?? currentCoverImage
                cachedAnimatedObj1x1 = MPMediaItemAnimatedArtwork(
                    artworkID: "\(animId)_1x1",
                    previewImageRequestHandler: { [weak self] size, completion in
                        let src = baseImg ?? self?.currentCoverImage
                        if let s = src, let cropped = self?.cropImageToExactAspect(s, targetSize: size, fallbackAspect: 1.0) {
                            completion(cropped)
                        } else {
                            completion(src)
                        }
                    },
                    videoAssetFileURLRequestHandler: { _, completion in
                        completion(local1x1)
                    }
                )
                readyTags.append("1:1")
            } else {
                cachedAnimatedObj1x1 = nil
            }
            if supportedKeys.contains(MPNowPlayingInfoProperty3x4AnimatedArtwork),
               let local3x4 = cachedAnimatedLocal3x4,
               FileManager.default.fileExists(atPath: local3x4.path) {
                let baseImg = cachedAnimatedPreview3x4 ?? currentCoverImage
                cachedAnimatedObj3x4 = MPMediaItemAnimatedArtwork(
                    artworkID: "\(animId)_3x4",
                    previewImageRequestHandler: { [weak self] size, completion in
                        let src = baseImg ?? self?.currentCoverImage
                        if let s = src, let cropped = self?.cropImageToExactAspect(s, targetSize: size, fallbackAspect: 0.75) {
                            completion(cropped)
                        } else {
                            completion(src)
                        }
                    },
                    videoAssetFileURLRequestHandler: { _, completion in
                        completion(local3x4)
                    }
                )
                readyTags.append("3:4")
            } else {
                cachedAnimatedObj3x4 = nil
            }
            if !readyTags.isEmpty {
                pushAnimatedArtworkStatusToWeb("锁屏已就绪(\(readyTags.joined(separator: "+")))")
            }
        }
        #endif
    }

    private func handleSetAnimatedArtwork(_ body: [String: Any]) {
        let incomingTid = (body["trackId"] as? String) ?? ""
        let artId = (body["artworkId"] as? String) ?? ""
        let u34 = (body["url3x4"] as? String) ?? ""
        let u11 = (body["url1x1"] as? String) ?? ""
        if incomingTid == currentAnimatedTrackId && artId == currentAnimatedArtworkId && u34 == currentAnimatedUrl3x4 && u11 == currentAnimatedUrl1x1 {
            return
        }
        clearAnimatedArtworkState()
        currentAnimatedTrackId = incomingTid
        if artId.isEmpty || (u34.isEmpty && u11.isEmpty) {
            if incomingTid.isEmpty || incomingTid == currentTrackId {
                updateNowPlayingMetadataOnly()
            }
            return
        }
        currentAnimatedArtworkId = artId
        currentAnimatedUrl3x4 = u34
        currentAnimatedUrl1x1 = u11

        guard let cacheDir = animatedArtworkCacheDir() else { return }
        let sameUrl = !u34.isEmpty && u34 == u11

        let applyPreparedVideo: (URL, CGFloat, UIImage?, Bool, Bool) -> Void = { [weak self] finalUrl, aspect, firstFrame, wantTall, wantSquare in
            DispatchQueue.main.async {
                guard let self = self, self.currentAnimatedArtworkId == artId else { return }
                // Match slots by verified video aspect ratio (include 9:16 = 0.5625 vertical clips for tall 3:4 slot)
                let isTallVideo = aspect >= 0.50 && aspect <= 0.86
                let isSquareVideo = aspect >= 0.87 && aspect <= 1.18
                if (wantTall && (isTallVideo || aspect == 0)) || (isTallVideo && !wantSquare) {
                    self.cachedAnimatedLocal3x4 = finalUrl
                    self.cachedAnimatedPreview3x4 = firstFrame
                }
                if (wantSquare && (isSquareVideo || aspect == 0)) || (isSquareVideo && !wantTall) {
                    self.cachedAnimatedLocal1x1 = finalUrl
                    self.cachedAnimatedPreview1x1 = firstFrame
                }
                self.rebuildCachedAnimatedArtworkObjects()
                if incomingTid.isEmpty || incomingTid == self.currentTrackId {
                    self.updateNowPlayingMetadataOnly()
                }
            }
        }

        func fetchSlot(urlStr: String, slotTag: String, setTall: Bool, setSquare: Bool) {
            guard !urlStr.isEmpty, let remote = URL(string: urlStr) else { return }
            // v2 suffix ensures old raw fragmented fMP4 cached files are cleanly remuxed;
            // strip volatile signature query tokens so re-signed CDN URLs hit existing cache
            let cacheKey = canonicalAnimatedCacheKey(urlStr: urlStr, artId: artId, slotTag: slotTag)
            let dest = cacheDir.appendingPathComponent("\(stableAnimatedHash(cacheKey))_v2.mp4")
            if FileManager.default.fileExists(atPath: dest.path) {
                DispatchQueue.global(qos: .userInitiated).async {
                    let a = AVURLAsset(url: dest)
                    var aspect: CGFloat = 0
                    if let vt = a.tracks(withMediaType: .video).first {
                        let sz = vt.naturalSize.applying(vt.preferredTransform)
                        let w = abs(sz.width); let h = abs(sz.height)
                        if w > 10 && h > 10 { aspect = w / h }
                    }
                    let gen = AVAssetImageGenerator(asset: a)
                    gen.appliesPreferredTrackTransform = true
                    let frame = (try? gen.copyCGImage(at: .zero, actualTime: nil)).map { UIImage(cgImage: $0) }
                    applyPreparedVideo(dest, aspect, frame, setTall, setSquare)
                }
                return
            }
            var req = URLRequest(url: remote)
            req.timeoutInterval = 20
            req.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148", forHTTPHeaderField: "User-Agent")
            let lowerUrl = urlStr.lowercased()
            if lowerUrl.contains("126.net") || lowerUrl.contains("163.com") {
                req.setValue("https://music.163.com/", forHTTPHeaderField: "Referer")
            } else if lowerUrl.contains("qq.com") || lowerUrl.contains("gtimg.cn") {
                req.setValue("https://y.qq.com/", forHTTPHeaderField: "Referer")
            } else if lowerUrl.contains("kugou.com") {
                req.setValue("https://www.kugou.com/", forHTTPHeaderField: "Referer")
            }
            let task = URLSession.shared.downloadTask(with: req) { [weak self] tmpUrl, resp, err in
                guard let self = self, err == nil, let tmpUrl = tmpUrl,
                      let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else { return }
                let fm = FileManager.default
                let rawMove = cacheDir.appendingPathComponent("\(UUID().uuidString)_raw.mp4")
                do {
                    try fm.moveItem(at: tmpUrl, to: rawMove)
                    self.prepareStandardAnimatedMp4(rawFile: rawMove, destFile: dest) { finalUrl, aspect, frame in
                        guard let finalUrl = finalUrl else {
                            try? fm.removeItem(at: rawMove)
                            return
                        }
                        self.pruneAnimatedArtworkCacheIfNeeded(dir: cacheDir)
                        applyPreparedVideo(finalUrl, aspect, frame, setTall, setSquare)
                    }
                } catch {
                    try? fm.removeItem(at: rawMove)
                }
            }
            if setTall { animatedTask3x4 = task } else { animatedTask1x1 = task }
            task.resume()
        }

        if sameUrl {
            fetchSlot(urlStr: u34, slotTag: "shared", setTall: true, setSquare: true)
        } else {
            if !u34.isEmpty { fetchSlot(urlStr: u34, slotTag: "3x4", setTall: true, setSquare: false) }
            if !u11.isEmpty { fetchSlot(urlStr: u11, slotTag: "1x1", setTall: false, setSquare: true) }
        }
    }

    private func isTrustedScriptMessage(_ message: WKScriptMessage) -> Bool {
        guard message.frameInfo.isMainFrame else { return false }
        let origin = message.frameInfo.securityOrigin
        let proto = origin.protocol.lowercased()
        let host = origin.host.lowercased()
        if proto == "capacitor" && host == "localhost" {
            return true
        }
        if let pageURL = (message.webView ?? self.webView)?.url,
           let pageScheme = pageURL.scheme?.lowercased(),
           let pageHost = pageURL.host?.lowercased(),
           (pageScheme == "capacitor" || pageScheme == "ionic" || pageScheme == "app"),
           proto == pageScheme && host == pageHost {
            return true
        }
        return false
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard isTrustedScriptMessage(message) else { return }
        if message.name == "fengHaptic" {
            guard message.frameInfo.isMainFrame, let kind = message.body as? String else { return }
            DispatchQueue.main.async { [weak self] in
                guard let self = self, UIApplication.shared.applicationState == .active else { return }
                switch kind {
                case "selection":
                    self.selectionHapticGenerator.selectionChanged()
                    self.selectionHapticGenerator.prepare()
                case "impact", "medium":
                    self.mediumHapticGenerator.impactOccurred()
                    self.mediumHapticGenerator.prepare()
                case "heavy":
                    self.heavyHapticGenerator.impactOccurred()
                    self.heavyHapticGenerator.prepare()
                case "success":
                    self.notificationHapticGenerator.notificationOccurred(.success)
                    self.notificationHapticGenerator.prepare()
                case "warning":
                    self.notificationHapticGenerator.notificationOccurred(.warning)
                    self.notificationHapticGenerator.prepare()
                default:
                    self.lightHapticGenerator.impactOccurred()
                    self.lightHapticGenerator.prepare()
                }
            }
            return
        }
        if message.name == "fengMedia" {
            DispatchQueue.main.async { [weak self] in
                self?.updateNowPlayingInfo()
            }
            return
        }

        if let handler = FengRemoteMediaBridge.optionalBridgeHandler, handler(message.name, message.body, self) {
            return
        }

        if message.name == "fengExport" {
            if let body = message.body as? [String: Any],
               let filename = body["filename"] as? String,
               let content = body["content"] as? String {
                exportDocument(filename: filename, content: content)
            }
            return
        }

        if message.name == "fengSecret" {
            if let body = message.body as? [String: Any] {
                handleSecretStoreMessage(body)
            }
            return
        }

        if message.name == "fengFolder" {
            if let body = message.body as? [String: Any],
               let action = body["action"] as? String {
                if action == "rescanBookmarks" {
                    let silent = (body["silent"] as? Bool) ?? true
                    rescanAllBookmarkedFolders(silent: silent)
                } else if action == "listBookmarks" {
                    pushBoundFoldersSummary()
                } else if action == "removeBookmark", let key = body["key"] as? String {
                    removeBookmarkedFolder(key: key)
                } else if action == "pickAudioFiles" {
                    presentAudioFilesPicker()
                } else {
                    presentFolderPicker()
                }
            } else {
                presentFolderPicker()
            }
            return
        }

        if message.name == "fengDock", let body = message.body as? [String: Any] {
            if let action = body["action"] as? String, action == "setTheme" {
                let mode = (body["mode"] as? String) ?? "system"
                let resolved = (body["resolved"] as? String) ?? "dark"
                let isLight = resolved == "light"
                let statusBarLight = (body["statusBarLight"] as? Bool) ?? isLight
                self.applyNativeTheme(mode: mode, isLight: isLight, statusBarLight: statusBarLight)
                return
            }
            if let action = body["action"] as? String, action == "setOrientation",
               let mode = body["mode"] as? String {
                DispatchQueue.main.async {
                    let mask: UIInterfaceOrientationMask
                    let targetOrient: UIInterfaceOrientation?
                    if mode == "portrait" {
                        mask = .portrait
                        targetOrient = .portrait
                    } else if mode == "landscape" {
                        mask = .landscape
                        targetOrient = .landscapeRight
                    } else {
                        mask = .allButUpsideDown
                        targetOrient = nil
                    }
                    AppDelegate.orientationLock = mask
                    if let scene = self.webView?.window?.windowScene {
                        if #available(iOS 16.0, *) {
                            self.webView?.window?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
                            let prefs = UIWindowScene.GeometryPreferences.iOS(interfaceOrientations: mask)
                            scene.requestGeometryUpdate(prefs) { _ in }
                        } else if let orient = targetOrient {
                            UIDevice.current.setValue(orient.rawValue, forKey: "orientation")
                            UIViewController.attemptRotationToDeviceOrientation()
                        }
                    }
                }
                return
            }
            if let tab = body["tab"] as? String {
                DispatchQueue.main.async { self.selectNativeTab(tab) }
            }
            let hidden = (body["hidden"] as? Bool) ?? isTabBarHidden
            let collapsed = (body["collapsed"] as? Bool) ?? isTabBarCollapsed
            setDockVisibility(hidden: hidden, collapsed: collapsed)
            if let hideStatusBar = body["hideStatusBar"] as? Bool {
                DispatchQueue.main.async {
                    if let fengVC = self.findBridgeViewController(in: self.webView?.window?.rootViewController) as? FengBridgeViewController {
                        fengVC.setFengStatusBarVisible(!hideStatusBar)
                    }
                }
            }
            return
        }

        guard message.name == "fengAudio",
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }

        if action == "setNextUp" {
            if let tid = body["trackId"] as? String, !tid.isEmpty,
               let urlStr = body["url"] as? String, !urlStr.isEmpty {
                nextUpPayload = body
                if (gaplessEnabled || (fxFadeEnabled && fxFadeSecs >= 0.5)) && useEnginePlayer,
                   let rawNextURL = URL(string: urlStr),
                   rawNextURL.isFileURL {
                    enginePlayer.armNextGapless(url: rawNextURL, trackId: tid)
                } else {
                    // Always clear any prior local-engine schedule when next track cannot be handled by AVAudioEngine (e.g. HTTPS stream)
                    enginePlayer.clearArmedNext()
                }
            } else {
                nextUpPayload = nil
                enginePlayer.clearArmedNext()
            }
            syncWidgetNextUpToAppGroup(reloadTimelineIfPlaying: true)
        } else if action == "load" {
            loadTrackFromPayload(body, isAutoAdvance: false)
            if endedBgTask != .invalid {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { [weak self] in
                    self?.endEndedBackgroundTask()
                }
            }
        } else if action == "play" {
            setPlaybackRequested(true, notifyWeb: false)
        } else if action == "pause" {
            setPlaybackRequested(false, notifyWeb: false)
        } else if action == "seek" {
            pendingWidgetSeek = nil
            let t = finiteDouble(body["time"], fallback: 0.0, min: 0.0, max: 86400.0)
            if useEnginePlayer {
                enginePlayer.seek(to: t)
                updateNowPlayingInfo()
            } else {
                player?.seek(to: CMTime(seconds: t, preferredTimescale: 600)) { [weak self] _ in
                    DispatchQueue.main.async { self?.updateNowPlayingInfo() }
                }
            }
        } else if action == "rate" {
            currentRate = Float(finiteDouble(body["rate"], fallback: 1.0, min: 0.25, max: 2.0))
            if useEnginePlayer {
                enginePlayer.setRate(currentRate)
            } else if (player?.rate ?? 0) != 0 {
                player?.rate = currentRate
            }
            updateNowPlayingInfo()
        } else if action == "setAudioFx" {
            if let eqOn = body["eqEnabled"] as? Bool { fxEqEnabled = eqOn }
            if let gains = body["eqGains"] as? [NSNumber], gains.count == 5 {
                fxEqGains = gains.map {
                    let v = $0.floatValue
                    return v.isFinite ? max(-12.0, min(12.0, v)) : 0.0
                }
            }
            if let peq = body["peqBands"] as? [[String: Any]] {
                fxPeqBands = Array(peq.prefix(15))
            }
            if body["eqPreampGain"] != nil {
                fxEqPreampGain = Float(finiteDouble(body["eqPreampGain"], fallback: 1.0, min: 0.06, max: 1.0))
            }
            if let rev = body["reverbPreset"] as? String { fxReverbPreset = rev }
            let prevFadeOn = fxFadeEnabled
            let prevFadeSecs = fxFadeSecs
            let prevGapless = gaplessEnabled
            let prevTxMode = fxTransitionMode
            let prevBm = fxSmartBeatMatchEnabled
            if let tm = body["transitionMode"] as? String { fxTransitionMode = tm }
            if let bm = body["smartBeatMatchEnabled"] as? Bool { fxSmartBeatMatchEnabled = bm }
            if let fOn = body["fadeEnabled"] as? Bool { fxFadeEnabled = fOn }
            if body["fadeSecs"] != nil { fxFadeSecs = finiteDouble(body["fadeSecs"], fallback: fxFadeSecs, min: 0.0, max: 8.0) }
            if body["loudnessGain"] != nil { fxLoudnessGain = Float(finiteDouble(body["loudnessGain"], fallback: Double(fxLoudnessGain), min: 0.25, max: 2.0)) }
            if body["fadeFactor"] != nil { fxFadeFactor = Float(finiteDouble(body["fadeFactor"], fallback: Double(fxFadeFactor), min: 0.0, max: 1.0)) }
            if let gp = body["gaplessEnabled"] as? Bool {
                gaplessEnabled = gp
                if !gp && !(fxFadeEnabled && fxFadeSecs >= 0.5) { enginePlayer.clearArmedNext() }
            }
            let ramp = finiteDouble(body["rampSec"], fallback: 0.08, min: 0.0, max: 10.0)
            if useEnginePlayer {
                enginePlayer.applyFx(
                    eqEnabled: fxEqEnabled,
                    eqGains: fxEqGains,
                    loudnessGain: fxLoudnessGain,
                    fadeFactor: fxFadeFactor,
                    rampSec: ramp,
                    reverbPreset: fxReverbPreset,
                    fadeEnabled: fxFadeEnabled,
                    fadeSecs: fxFadeSecs,
                    peqBands: fxPeqBands,
                    eqPreampGain: fxEqPreampGain,
                    transitionMode: fxTransitionMode,
                    smartBeatMatchEnabled: fxSmartBeatMatchEnabled
                )
                if (prevFadeOn != fxFadeEnabled || abs(prevFadeSecs - fxFadeSecs) > 0.05 || prevGapless != gaplessEnabled || prevTxMode != fxTransitionMode || prevBm != fxSmartBeatMatchEnabled),
                   let next = nextUpPayload,
                   let tid = next["trackId"] as? String, !tid.isEmpty,
                   let urlStr = next["url"] as? String, let rawNextURL = URL(string: urlStr) {
                    if gaplessEnabled || (fxFadeEnabled && fxFadeSecs >= 0.5) {
                        if rawNextURL.isFileURL {
                            enginePlayer.armNextGapless(url: rawNextURL, trackId: tid)
                        }
                    } else {
                        enginePlayer.clearArmedNext()
                    }
                }
            } else {
                player?.volume = max(0.0, min(1.0, fxLoudnessGain * fxFadeFactor))
            }
        } else if action == "openAudioRoutePicker" {
            DispatchQueue.main.async {
                self.configureLongFormAudioSession(activate: true)
                if let t = body["title"] as? String, !t.isEmpty {
                    if self.currentTitle.isEmpty || self.currentTitle == "FENG MUSIC" || MPNowPlayingInfoCenter.default().nowPlayingInfo == nil {
                        self.currentTitle = t
                        if let a = body["artist"] as? String { self.currentArtist = a }
                        if let al = body["album"] as? String { self.currentAlbum = al }
                        if let d = body["duration"] as? Double, d > 0 { self.currentDuration = d }
                        if self.currentArtwork == nil, let cov = body["cover"] as? String, !cov.isEmpty {
                            self.currentArtwork = self.decodeArtwork(from: cov)
                        }
                    }
                }
                let hintPlaying = body["isPlaying"] as? Bool
                let hintElapsed = body["currentTime"] as? Double
                if !self.currentTitle.isEmpty {
                    let nativePlaying = self.useEnginePlayer ? self.enginePlayer.isPlaying : ((self.player?.rate ?? 0) > 0)
                    let effPlaying = nativePlaying ? true : (hintPlaying ?? false)
                    let effElapsed = nativePlaying ? nil : hintElapsed
                    self.updateNowPlayingMetadataOnly(overrideIsPlaying: effPlaying, overrideElapsed: effElapsed)
                }
                let picker = self.routePickerView ?? AVRoutePickerView(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
                if #available(iOS 13.0, *) {
                    picker.prioritizesVideoDevices = false
                }
                picker.alpha = 0.01
                picker.isHidden = false
                picker.isUserInteractionEnabled = false
                if picker.superview == nil, let host = self.webView?.window?.rootViewController?.view ?? self.webView {
                    host.addSubview(picker)
                }
                self.routePickerView = picker
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    if let btn = picker.subviews.compactMap({ $0 as? UIButton }).first {
                        btn.sendActions(for: .touchUpInside)
                    }
                }
            }
        } else if action == "setLyrics" {
            setNativeLyrics(from: body["lyrics"] as? [[String: Any]], offset: body["offset"] as? Double)
        } else if action == "setIslandLyrics" {
            islandLyricsEnabled = true
            updateNowPlayingMetadataOnly()
        } else if action == "setPipLyrics" {
            let enabled = (body["enabled"] as? Bool) ?? false
            let startNow = (body["startNow"] as? Bool) ?? false
            if #available(iOS 15.0, *) {
                pipManager.setEnabled(enabled, startNow: startNow, window: self.webView?.window)
                syncPiPLyrics()
            }
        } else if action == "updateLyric" {
            if nativeLyrics.isEmpty {
                let line = (body["lyricLine"] as? String) ?? ""
                let nextL = (body["nextLyricLine"] as? String) ?? ""
                if line != currentLyricLine || nextL != currentNextLyricLine {
                    currentLyricLine = line
                    currentNextLyricLine = nextL
                    syncPiPLyrics()
                    updateNowPlayingMetadataOnly()
                }
            }
        } else if action == "setAnimatedArtwork" {
            handleSetAnimatedArtwork(body)
        } else if action == "setEnergyMonitor" {
            energyMonitorRequested = (body["enabled"] as? Bool) ?? false
            enginePlayer.setEnergyMonitoringEnabled(useEnginePlayer && energyMonitorRequested && isAppForeground)
        } else if action == "stop" {
            idleReleaseWork?.cancel()
            idleReleaseWork = nil
            clearAnimatedArtworkState()
            cleanupPlayer()
            nextUpPayload = nil
            currentCoverImage = nil
            currentArtwork = nil
            currentDuration = 0
            currentTitle = "FENG MUSIC"
            currentTrackId = ""
            currentArtist = ""
            currentAlbum = ""
            syncWidgetNextUpToAppGroup(reloadTimelineIfPlaying: false)
            syncWidgetState(saveCover: true, forceReload: true)
            endPiPLyrics()
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            let center = MPNowPlayingInfoCenter.default()
            center.nowPlayingInfo = nil
            if #available(iOS 13.0, *) {
                center.playbackState = .stopped
            }
        }
    }
}

@objc(FengBridgeViewController)
class FengBridgeViewController: CAPBridgeViewController {
    private var fengStatusBarHidden: Bool = false
    private var fengStatusBarLightTheme: Bool = false

    override var prefersStatusBarHidden: Bool {
        return fengStatusBarHidden
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        if #available(iOS 13.0, *) {
            return fengStatusBarLightTheme ? .darkContent : .lightContent
        }
        return fengStatusBarLightTheme ? .default : .lightContent
    }

    override var preferredStatusBarUpdateAnimation: UIStatusBarAnimation {
        return .fade
    }

    func pushFengSafeAreaInsetsToWeb() {
        DispatchQueue.main.async {
            let insets = self.view.safeAreaInsets
            let top = Int(round(max(0, insets.top)))
            let bottom = Int(round(max(0, insets.bottom)))
            let left = Int(round(max(0, insets.left)))
            let right = Int(round(max(0, insets.right)))
            let js = "window.__fengSetSystemInsets && window.__fengSetSystemInsets(\(top),\(bottom),\(left),\(right));"
            self.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        pushFengSafeAreaInsetsToWeb()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
            self?.pushFengSafeAreaInsetsToWeb()
        }
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        pushFengSafeAreaInsetsToWeb()
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in
            self?.pushFengSafeAreaInsetsToWeb()
        }
    }

    func setFengStatusBarVisible(_ visible: Bool) {
        let nextHidden = !visible
        if fengStatusBarHidden != nextHidden {
            fengStatusBarHidden = nextHidden
            UIView.animate(withDuration: 0.22) {
                self.setNeedsStatusBarAppearanceUpdate()
            }
        }
    }

    func setFengStatusBarLightTheme(_ isLight: Bool) {
        if fengStatusBarLightTheme != isLight {
            fengStatusBarLightTheme = isLight
            UIView.animate(withDuration: 0.20) {
                self.setNeedsStatusBarAppearanceUpdate()
            }
        }
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    static var orientationLock: UIInterfaceOrientationMask = .allButUpsideDown

    var window: UIWindow?

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        return AppDelegate.orientationLock
    }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        if let modClass = NSClassFromString("FengOptionalModules") as? NSObject.Type {
            _ = modClass.perform(Selector(("register")))
        }
        FengRemoteMediaBridge.shared.configureAudioAndCommands()
        FengRemoteMediaBridge.shared.restoreSecurityScopedBookmarks()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
            FengRemoteMediaBridge.shared.attach(window: self.window)
        }
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        FengRemoteMediaBridge.shared.restoreSecurityScopedBookmarks()
        FengRemoteMediaBridge.shared.attach(window: window)
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        if url.scheme?.lowercased() == fengURLScheme {
            if FengRemoteMediaBridge.optionalURLHandler?(url) == true {
                return true
            }
            FengRemoteMediaBridge.shared.handleDeepLink(url)
            return true
        }
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }
}
