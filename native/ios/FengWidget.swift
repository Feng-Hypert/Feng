import WidgetKit
import SwiftUI
import UIKit
import ImageIO
import AppIntents

private let fengURLScheme = Bundle.main.object(forInfoDictionaryKey: "FengURLScheme") as? String ?? "fengmusic"

private func fengWidgetGroupID() -> String {
    if let id = Bundle.main.object(forInfoDictionaryKey: "FengAppGroup") as? String, !id.isEmpty {
        return id
    }
    return "group.78G3Q25PQG.1iKc"
}

// Darwin notifications carry no payload. The request ID distinguishes a fresh
// delivery from a delayed notification, and only the app publishes playback state.
@MainActor
private func postDarwinWidgetCommand(_ suffix: String) async {
    let groupID = fengWidgetGroupID()
    guard let defaults = UserDefaults(suiteName: groupID) else { return }
    let token = UUID().uuidString
    let key = "widget_request_" + suffix
    // A second tap must not overwrite a request the app has yet to read.
    // Keep the check and write on the same actor, without suspending between them.
    let deadline = Date().addingTimeInterval(0.9)
    while let previous = defaults.dictionary(forKey: key),
          let previousID = previous["id"] as? String,
          let previousTime = previous["sent"] as? Double,
          Date().timeIntervalSince1970 - previousTime < 0.9,
          defaults.string(forKey: "widget_ack_" + suffix) != previousID {
        guard !Task.isCancelled, Date() < deadline else { return }
        try? await Task.sleep(nanoseconds: 25_000_000)
    }
    guard !Task.isCancelled else { return }
    let sent = Date().timeIntervalSince1970
    let request: [String: Any] = ["id": token, "sent": sent]
    defaults.set(request, forKey: key)
    defaults.synchronize()
    let name = CFNotificationName("\(groupID).widget.\(suffix)" as CFString)
    CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), name, nil, nil, true)
    for _ in 0..<10 {
        try? await Task.sleep(nanoseconds: 70_000_000)
        if Task.isCancelled || (defaults.dictionary(forKey: key)?["id"] as? String) != token { return }
        if defaults.string(forKey: "widget_ack_" + suffix) == token { return }
    }
    defaults.set(sent, forKey: "widget_unansweredAt")
    WidgetCenter.shared.reloadTimelines(ofKind: "FengNowPlayingWidget")
}

private func loadDownsampledWidgetImage(at url: URL, maxPixelSize: CGFloat = 240) -> UIImage? {
    let sourceOpts = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let src = CGImageSourceCreateWithURL(url as CFURL, sourceOpts) else { return nil }
    let thumbOpts: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: maxPixelSize
    ]
    guard let cgImg = CGImageSourceCreateThumbnailAtIndex(src, 0, thumbOpts as CFDictionary) else { return nil }
    return UIImage(cgImage: cgImg)
}

private func loadBundledAppIcon() -> UIImage? {
    if let path = Bundle.main.path(forResource: "widget-icon", ofType: "png") {
        return UIImage(contentsOfFile: path)
    }
    return nil
}

@available(iOS 17.0, *)
struct FengTogglePlayIntent: AppIntent {
    static var title: LocalizedStringResource = "播放/暂停"
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult {
        await postDarwinWidgetCommand("toggle")
        return .result()
    }
}

@available(iOS 17.0, *)
struct FengNextTrackIntent: AppIntent {
    static var title: LocalizedStringResource = "下一首"
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult {
        await postDarwinWidgetCommand("next")
        return .result()
    }
}

@available(iOS 17.0, *)
struct FengPrevTrackIntent: AppIntent {
    static var title: LocalizedStringResource = "上一首"
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult {
        await postDarwinWidgetCommand("prev")
        return .result()
    }
}

@available(iOS 17.0, *)
struct FengSeekBackIntent: AppIntent {
    static var title: LocalizedStringResource = "快退 15 秒"
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult {
        await postDarwinWidgetCommand("seekback")
        return .result()
    }
}

@available(iOS 17.0, *)
struct FengSeekForwardIntent: AppIntent {
    static var title: LocalizedStringResource = "快进 15 秒"
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult {
        await postDarwinWidgetCommand("seekfwd")
        return .result()
    }
}

private func formatWidgetSeconds(_ sec: Double) -> String {
    guard sec.isFinite && sec >= 0 else { return "0:00" }
    let total = Int(sec.rounded(.down))
    return String(format: "%d:%02d", total / 60, total % 60)
}

struct FengWidgetEntry: TimelineEntry {
    let date: Date
    let title: String
    let subtitle: String
    let qualityBadge: String
    let isPlaying: Bool
    let hasLiveSync: Bool
    let coverImage: UIImage?
    let elapsed: Double
    let duration: Double
    let updatedAt: Double
    let rate: Double
    let needsApp: Bool
}

struct FengWidgetProvider: TimelineProvider {
    private func loadEntry(for date: Date) -> FengWidgetEntry {
        let groupID = fengWidgetGroupID()
        let defaults = UserDefaults(suiteName: groupID)
        let syncedTitle = (defaults?.string(forKey: "widget_title") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let syncedArtist = (defaults?.string(forKey: "widget_artist") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let syncedAlbum = (defaults?.string(forKey: "widget_album") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let syncedQuality = (defaults?.string(forKey: "widget_qualityBadge") ?? "LOSSLESS").trimmingCharacters(in: .whitespacesAndNewlines)
        let now = date.timeIntervalSince1970
        let heartbeat = defaults?.double(forKey: "widget_heartbeatAt") ?? 0
        let unanswered = defaults?.double(forKey: "widget_unansweredAt") ?? 0
        let expectedEnd = defaults?.double(forKey: "widget_expectedEndAt") ?? 0
        let reportedPlaying = defaults?.bool(forKey: "widget_isPlaying") ?? false
        let expired = now - heartbeat > 60 || (expectedEnd > 0 && now >= expectedEnd + 1.5)
        let needsApp = unanswered > heartbeat || (reportedPlaying && expired)
        let isPlaying = reportedPlaying && !needsApp
        let savedRate = defaults?.double(forKey: "widget_rate") ?? 0
        let rate = savedRate > 0 ? min(2, max(0.25, savedRate)) : 1.0

        var cover: UIImage? = nil
        if let containerURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID) {
            let fileName = defaults?.string(forKey: "widget_cover_file") ?? "widget_cover.jpg"
            let primaryURL = containerURL.appendingPathComponent(fileName)
            let fallbackURL = containerURL.appendingPathComponent("widget_cover.jpg")
            cover = loadDownsampledWidgetImage(at: primaryURL) ?? loadDownsampledWidgetImage(at: fallbackURL)
        }

        let hasLive = !syncedTitle.isEmpty && syncedTitle != "FENG MUSIC"
        let sub: String
        if !syncedArtist.isEmpty && !syncedAlbum.isEmpty && syncedAlbum != "未知专辑" {
            sub = "\(syncedArtist) · \(syncedAlbum)"
        } else if !syncedArtist.isEmpty {
            sub = syncedArtist
        } else {
            sub = "FENG MUSIC"
        }

        let elapsedVal = defaults?.double(forKey: "widget_elapsed") ?? 0
        let durationVal = defaults?.double(forKey: "widget_duration") ?? 0
        let updatedAtVal = defaults?.double(forKey: "widget_updatedAt") ?? date.timeIntervalSince1970
        let delta = isPlaying && updatedAtVal > 0 ? max(0, now - updatedAtVal) * rate : 0
        let projected = max(0, elapsedVal + delta)
        return FengWidgetEntry(
            date: date,
            title: hasLive ? syncedTitle : "FENG MUSIC",
            subtitle: sub,
            qualityBadge: syncedQuality.isEmpty ? "LOSSLESS" : syncedQuality,
            isPlaying: isPlaying,
            hasLiveSync: hasLive,
            coverImage: cover ?? loadBundledAppIcon(),
            elapsed: durationVal > 0 ? min(durationVal, projected) : projected,
            duration: durationVal,
            updatedAt: now,
            rate: rate,
            needsApp: needsApp
        )
    }

    func placeholder(in context: Context) -> FengWidgetEntry {
        loadEntry(for: Date())
    }

    func getSnapshot(in context: Context, completion: @escaping (FengWidgetEntry) -> Void) {
        completion(loadEntry(for: Date()))
    }

    private func loadPredictiveNextEntry(
        for transitionDate: Date,
        rate: Double,
        currentTrackId: String,
        defaults: UserDefaults?,
        groupID: String,
        fallbackCover: UIImage?
    ) -> FengWidgetEntry? {
        guard !currentTrackId.isEmpty, let defaults = defaults else { return nil }
        let nextForId = (defaults.string(forKey: "widget_next_forTrackId") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !nextForId.isEmpty, nextForId == currentTrackId else { return nil }
        let nextTitle = (defaults.string(forKey: "widget_next_title") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !nextTitle.isEmpty, nextTitle != "FENG MUSIC" else { return nil }
        let nextArtist = (defaults.string(forKey: "widget_next_artist") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let nextAlbum = (defaults.string(forKey: "widget_next_album") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let nextQuality = (defaults.string(forKey: "widget_next_qualityBadge") ?? "LOSSLESS").trimmingCharacters(in: .whitespacesAndNewlines)
        let nextDur = max(0.0, defaults.double(forKey: "widget_next_duration"))

        var nextCover: UIImage? = nil
        if let containerURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID) {
            let fileName = defaults.string(forKey: "widget_next_cover_file") ?? "widget_next_cover.jpg"
            let primaryURL = containerURL.appendingPathComponent(fileName)
            let fallbackURL = containerURL.appendingPathComponent("widget_next_cover.jpg")
            nextCover = loadDownsampledWidgetImage(at: primaryURL) ?? loadDownsampledWidgetImage(at: fallbackURL)
        }

        let sub: String
        if !nextArtist.isEmpty && !nextAlbum.isEmpty && nextAlbum != "未知专辑" {
            sub = "\(nextArtist) · \(nextAlbum)"
        } else if !nextArtist.isEmpty {
            sub = nextArtist
        } else {
            sub = "FENG MUSIC"
        }

        return FengWidgetEntry(
            date: transitionDate,
            title: nextTitle,
            subtitle: sub,
            qualityBadge: nextQuality.isEmpty ? "LOSSLESS" : nextQuality,
            isPlaying: true,
            hasLiveSync: true,
            coverImage: nextCover ?? fallbackCover ?? loadBundledAppIcon(),
            elapsed: 0,
            duration: nextDur,
            updatedAt: transitionDate.timeIntervalSince1970,
            rate: rate,
            needsApp: false
        )
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<FengWidgetEntry>) -> Void) {
        let now = Date()
        let entry = loadEntry(for: now)
        let groupID = fengWidgetGroupID()
        let defaults = UserDefaults(suiteName: groupID)
        let expectedEndTs = defaults?.double(forKey: "widget_expectedEndAt") ?? 0
        let currentTrackId = (defaults?.string(forKey: "widget_trackId") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let defaultNext = Calendar.current.date(byAdding: .minute, value: 15, to: now) ?? now.addingTimeInterval(900)
        let nextRefresh: Date
        if entry.isPlaying && entry.duration > 1.0 && expectedEndTs > now.timeIntervalSince1970 - 1.0 {
            nextRefresh = min(defaultNext, Date(timeIntervalSince1970: max(now.timeIntervalSince1970 + 2.0, expectedEndTs + 2.5)))
        } else {
            nextRefresh = defaultNext
        }
        // SwiftUI timers tick at wall-clock speed. For other rates, use sampled
        // labels and a continuous progress interval scaled to the media rate.
        var entries = [entry]
        if entry.isPlaying && entry.rate != 1 && entry.duration > entry.elapsed {
            let span = min(nextRefresh.timeIntervalSince(now), (entry.duration - entry.elapsed) / entry.rate)
            // Cap sampled non-unit-rate entries to <=12 to stay well under WidgetKit's ~30 MB memory budget
            let step = max(30.0, ceil(span / 12.0))
            for offset in stride(from: step, to: span, by: step) {
                let stamp = now.addingTimeInterval(offset)
                entries.append(FengWidgetEntry(date: stamp, title: entry.title, subtitle: entry.subtitle,
                    qualityBadge: entry.qualityBadge, isPlaying: true, hasLiveSync: entry.hasLiveSync,
                    coverImage: entry.coverImage, elapsed: entry.elapsed + offset * entry.rate,
                    duration: entry.duration, updatedAt: stamp.timeIntervalSince1970, rate: entry.rate, needsApp: false))
            }
        }
        // Predictive transition entry: flips the widget cleanly to the pre-armed next track at track end
        // even if iOS throttles background WidgetCenter.reloadTimelines, and expires cleanly after next track ends.
        if entry.isPlaying && entry.duration > 1.0 && expectedEndTs > now.timeIntervalSince1970 + 0.5 {
            let transitionDate = Date(timeIntervalSince1970: expectedEndTs)
            if (entries.last?.date ?? now) < transitionDate,
               let nextEntry = loadPredictiveNextEntry(
                for: transitionDate,
                rate: entry.rate,
                currentTrackId: currentTrackId,
                defaults: defaults,
                groupID: groupID,
                fallbackCover: entry.coverImage
            ) {
                entries.append(nextEntry)
                if nextEntry.duration > 1.0 {
                    let nextEndDate = transitionDate.addingTimeInterval(nextEntry.duration / max(0.25, entry.rate) + 2.5)
                    entries.append(FengWidgetEntry(
                        date: nextEndDate,
                        title: nextEntry.title,
                        subtitle: nextEntry.subtitle,
                        qualityBadge: nextEntry.qualityBadge,
                        isPlaying: false,
                        hasLiveSync: nextEntry.hasLiveSync,
                        coverImage: nextEntry.coverImage,
                        elapsed: nextEntry.duration,
                        duration: nextEntry.duration,
                        updatedAt: nextEndDate.timeIntervalSince1970,
                        rate: nextEntry.rate,
                        needsApp: true
                    ))
                }
            }
        }
        completion(Timeline(entries: entries, policy: .after(nextRefresh)))
    }
}

// MARK: - Style 2 Album-Adaptive Liquid Glass + Dual-State Vinyl & Cyan Wave
private enum FengGlass {
    static let sky = Color(red: 0.28, green: 0.78, blue: 1.00)
    static let aqua = Color(red: 0.26, green: 0.90, blue: 0.85)
    static let deepNavy = Color(red: 0.04, green: 0.08, blue: 0.14)
    static let midOcean = Color(red: 0.08, green: 0.16, blue: 0.26)
}

struct AdaptiveWaveShape: Shape {
    let active: Bool

    func path(in rect: CGRect) -> Path {
        var p = Path()
        let w = rect.width
        let midY = rect.midY
        let amp = active ? rect.height * 0.44 : rect.height * 0.07
        p.move(to: CGPoint(x: 0, y: midY))
        p.addCurve(
            to: CGPoint(x: w * 0.20, y: midY - amp * 0.35),
            control1: CGPoint(x: w * 0.07, y: midY),
            control2: CGPoint(x: w * 0.13, y: midY - amp * 0.35)
        )
        p.addCurve(
            to: CGPoint(x: w * 0.36, y: midY - amp * 0.92),
            control1: CGPoint(x: w * 0.26, y: midY - amp * 0.35),
            control2: CGPoint(x: w * 0.30, y: midY - amp * 0.92)
        )
        p.addCurve(
            to: CGPoint(x: w * 0.50, y: midY + amp * 0.84),
            control1: CGPoint(x: w * 0.42, y: midY - amp * 0.92),
            control2: CGPoint(x: w * 0.44, y: midY + amp * 0.84)
        )
        p.addCurve(
            to: CGPoint(x: w * 0.66, y: midY - amp * 0.76),
            control1: CGPoint(x: w * 0.56, y: midY + amp * 0.84),
            control2: CGPoint(x: w * 0.60, y: midY - amp * 0.76)
        )
        p.addCurve(
            to: CGPoint(x: w * 0.82, y: midY + amp * 0.38),
            control1: CGPoint(x: w * 0.72, y: midY - amp * 0.76),
            control2: CGPoint(x: w * 0.76, y: midY + amp * 0.38)
        )
        p.addCurve(
            to: CGPoint(x: w, y: midY),
            control1: CGPoint(x: w * 0.90, y: midY + amp * 0.38),
            control2: CGPoint(x: w * 0.95, y: midY)
        )
        return p
    }
}

struct AlbumAdaptiveLiquidBackground: View {
    let coverImage: UIImage?
    let hasLiveSync: Bool
    let cornerRadius: CGFloat

    var body: some View {
        GeometryReader { geo in
            ZStack {
                LinearGradient(
                    colors: [FengGlass.deepNavy, FengGlass.midOcean, Color(red: 0.04, green: 0.08, blue: 0.16)],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )

                if hasLiveSync, let uiImage = coverImage {
                    Image(uiImage: uiImage)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: geo.size.width, height: geo.size.height)
                        .blur(radius: 18)
                        .scaleEffect(1.24)
                        .saturation(1.28)
                        .opacity(0.66)

                    LinearGradient(
                        colors: [Color.black.opacity(0.24), Color.black.opacity(0.46)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                } else {
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [FengGlass.aqua.opacity(0.32), FengGlass.sky.opacity(0.10), .clear],
                                center: .center,
                                startRadius: 2,
                                endRadius: geo.size.width * 0.48
                            )
                        )
                        .frame(width: geo.size.width * 0.85, height: geo.size.width * 0.85)
                        .offset(x: geo.size.width * 0.32, y: -geo.size.height * 0.42)
                        .blur(radius: 14)
                }

                // Top-left diagonal optical lens sheen
                LinearGradient(
                    colors: [Color.white.opacity(0.20), Color.white.opacity(0.03), .clear],
                    startPoint: .topLeading,
                    endPoint: .center
                )

                // Thick optical prism outer rim
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(
                        AngularGradient(
                            gradient: Gradient(colors: [
                                Color.white.opacity(0.86),
                                FengGlass.sky.opacity(0.65),
                                Color.white.opacity(0.32),
                                FengGlass.aqua.opacity(0.58),
                                Color.white.opacity(0.78),
                                Color.white.opacity(0.42),
                                Color.white.opacity(0.86)
                            ]),
                            center: .center
                        ),
                        lineWidth: 2.0
                    )
                    .padding(0.5)

                // Inner secondary glass refraction rim
                RoundedRectangle(cornerRadius: max(8, cornerRadius - 3), style: .continuous)
                    .strokeBorder(
                        LinearGradient(
                            colors: [Color.white.opacity(0.36), Color.white.opacity(0.08), FengGlass.sky.opacity(0.22)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ),
                        lineWidth: 1.0
                    )
                    .padding(3.5)

            }
        }
    }
}

struct PeekingVinylDisc: View {
    let diameter: CGFloat
    let active: Bool

    var body: some View {
        ZStack {
            Circle()
                .fill(
                    RadialGradient(
                        colors: [
                            Color(red: 0.16, green: 0.19, blue: 0.25),
                            Color(red: 0.05, green: 0.07, blue: 0.10),
                            Color(red: 0.11, green: 0.14, blue: 0.19)
                        ],
                        center: .center,
                        startRadius: diameter * 0.06,
                        endRadius: diameter * 0.52
                    )
                )

            Circle()
                .fill(
                    AngularGradient(
                        gradient: Gradient(colors: [
                            .clear,
                            Color.white.opacity(active ? 0.22 : 0.10),
                            .clear,
                            .clear,
                            FengGlass.aqua.opacity(active ? 0.20 : 0.08),
                            .clear
                        ]),
                        center: .center,
                        angle: .degrees(active ? -25 : -45)
                    )
                )

            ForEach([0.88, 0.78, 0.68, 0.58, 0.48], id: \.self) { ratio in
                Circle()
                    .stroke(Color.white.opacity(active ? 0.12 : 0.07), lineWidth: 0.6)
                    .frame(width: diameter * ratio, height: diameter * ratio)
            }

            Circle()
                .fill(Color.black.opacity(0.72))
                .frame(width: diameter * 0.24, height: diameter * 0.24)
                .overlay(Circle().stroke(Color.white.opacity(0.28), lineWidth: 0.8))

            Circle()
                .stroke(
                    LinearGradient(
                        colors: [Color.white.opacity(0.34), FengGlass.aqua.opacity(0.24), Color.black.opacity(0.45)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 1.0
                )
        }
        .frame(width: diameter, height: diameter)
        .shadow(color: Color.black.opacity(0.50), radius: 9, x: 4, y: 4)
    }
}

struct SuperellipseCoverView: View {
    let image: UIImage?
    let size: CGFloat
    let cornerRadius: CGFloat

    var body: some View {
        Group {
            if let uiImage = image {
                Image(uiImage: uiImage)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
            } else {
                ZStack {
                    LinearGradient(colors: [FengGlass.midOcean, FengGlass.deepNavy], startPoint: .topLeading, endPoint: .bottomTrailing)
                    Image(systemName: "music.note")
                        .font(.system(size: size * 0.42, weight: .bold))
                        .foregroundColor(FengGlass.sky)
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(
                    LinearGradient(
                        colors: [Color.white.opacity(0.88), Color.white.opacity(0.22), Color.white.opacity(0.52)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 1.4
                )
        )
        .shadow(color: Color.black.opacity(0.45), radius: 10, x: 0, y: 5)
    }
}

struct GlassCapsuleControlDock: View {
    let isPlaying: Bool

    var body: some View {
        if #available(iOS 17.0, *) {
            HStack(spacing: 10) {
                Button(intent: FengPrevTrackIntent()) {
                    Image(systemName: "backward.fill")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundColor(.white.opacity(0.92))
                        .frame(width: 32, height: 32)
                        .background(Color.white.opacity(0.14))
                        .clipShape(Circle())
                        .overlay(Circle().strokeBorder(Color.white.opacity(0.45), lineWidth: 0.9))
                }
                .buttonStyle(.plain)

                Button(intent: FengTogglePlayIntent()) {
                    Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundColor(Color(red: 0.06, green: 0.16, blue: 0.30))
                        .offset(x: isPlaying ? 0 : 1.0)
                        .frame(width: 40, height: 40)
                        .background(
                            RadialGradient(
                                colors: [Color.white, Color(red: 0.72, green: 0.91, blue: 1.0), FengGlass.sky],
                                center: .topLeading,
                                startRadius: 2,
                                endRadius: 30
                            )
                        )
                        .clipShape(Circle())
                        .overlay(Circle().strokeBorder(Color.white.opacity(0.95), lineWidth: 1.3))
                        .shadow(color: FengGlass.sky.opacity(isPlaying ? 0.70 : 0.35), radius: 8, x: 0, y: 2)
                }
                .buttonStyle(.plain)

                Button(intent: FengNextTrackIntent()) {
                    Image(systemName: "forward.fill")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundColor(.white.opacity(0.92))
                        .frame(width: 32, height: 32)
                        .background(Color.white.opacity(0.14))
                        .clipShape(Circle())
                        .overlay(Circle().strokeBorder(Color.white.opacity(0.45), lineWidth: 0.9))
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(
                Capsule()
                    .fill(
                        LinearGradient(
                            colors: [Color.white.opacity(0.20), Color.black.opacity(0.24)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
            )
            .overlay(
                Capsule()
                    .strokeBorder(
                        LinearGradient(
                            colors: [Color.white.opacity(0.70), Color.white.opacity(0.18), Color.white.opacity(0.45)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ),
                        lineWidth: 1.1
                    )
            )
            .shadow(color: Color.black.opacity(0.32), radius: 8, x: 0, y: 4)
        }
    }
}

struct FengWidgetEntryView: View {
    @Environment(\.widgetFamily) var family
    let entry: FengWidgetEntry

    var body: some View {
        Group {
            if family == .systemSmall {
                smallBody
            } else {
                mediumBody
            }
        }
        .widgetURL(URL(string: "\(fengURLScheme)://nowplaying"))
        .modifier(AlbumAdaptiveContainerBackground(
            coverImage: entry.coverImage,
            hasLiveSync: entry.hasLiveSync,
            cornerRadius: family == .systemSmall ? 22 : 24
        ))
    }

    private var smallBody: some View {
        VStack(spacing: 8) {
            HStack(alignment: .center) {
                ZStack(alignment: .leading) {
                    PeekingVinylDisc(diameter: 50, active: entry.isPlaying)
                        .offset(x: entry.isPlaying ? 18 : 8)
                    SuperellipseCoverView(image: entry.coverImage, size: 54, cornerRadius: 15)
                }
                .frame(width: 72, height: 56, alignment: .leading)

                Spacer(minLength: 4)

                ZStack {
                    Circle()
                        .fill(Color.white.opacity(entry.isPlaying ? 0.24 : 0.14))
                        .frame(width: 34, height: 34)
                        .overlay(Circle().strokeBorder(Color.white.opacity(0.55), lineWidth: 1))
                    Image(systemName: entry.isPlaying ? "waveform" : "music.note")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundColor(entry.isPlaying ? FengGlass.aqua : .white.opacity(0.85))
                }
            }

            Spacer(minLength: 2)

            Text(entry.needsApp ? "请打开 FENG MUSIC" : (entry.hasLiveSync ? entry.title : "FENG MUSIC"))
                .font(.system(size: 13.5, weight: .bold))
                .foregroundColor(.white)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .center)

            if #available(iOS 17.0, *) {
                HStack(spacing: 12) {
                    Button(intent: FengPrevTrackIntent()) {
                        Image(systemName: "backward.fill")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundColor(.white.opacity(0.92))
                    }
                    .buttonStyle(.plain)

                    Button(intent: FengTogglePlayIntent()) {
                        Image(systemName: entry.isPlaying ? "pause.fill" : "play.fill")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundColor(.white)
                    }
                    .buttonStyle(.plain)

                    Button(intent: FengNextTrackIntent()) {
                        Image(systemName: "forward.fill")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundColor(.white.opacity(0.92))
                    }
                    .buttonStyle(.plain)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 7)
                .background(Color.white.opacity(0.18))
                .clipShape(Capsule())
                .overlay(Capsule().strokeBorder(Color.white.opacity(0.50), lineWidth: 1))
            }
        }
        .padding(13)
    }

    private var mediumBody: some View {
        HStack(spacing: 8) {
            // Left Stage: Superellipse Cover + Dual-State Peeking Vinyl (extends when playing, tucks back when paused)
            ZStack(alignment: .leading) {
                PeekingVinylDisc(diameter: 106, active: entry.isPlaying)
                    .offset(x: entry.isPlaying ? 42 : 22)
                SuperellipseCoverView(image: entry.coverImage, size: 114, cornerRadius: 28)
            }
            .frame(width: 150, height: 118, alignment: .leading)

            // Right Stage: Dynamic Now Playing OR Idle Sunset Quote + Dual-State Cyan Wave + Floating Glass Capsule Dock
            VStack(alignment: .trailing, spacing: 5) {
                if entry.hasLiveSync {
                    HStack(spacing: 5) {
                        Circle()
                            .fill(entry.isPlaying ? FengGlass.aqua : Color.white.opacity(0.45))
                            .frame(width: 5, height: 5)
                        Text(entry.needsApp ? "请打开应用" : (entry.isPlaying ? entry.qualityBadge : "PAUSED"))
                            .font(.system(size: 9.5, weight: .bold, design: .rounded))
                            .tracking(0.8)
                            .foregroundColor(.white.opacity(0.88))
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Color.white.opacity(0.16))
                    .clipShape(Capsule())
                    .overlay(Capsule().strokeBorder(Color.white.opacity(0.40), lineWidth: 0.8))

                    Text(entry.title)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .trailing)

                    Text(entry.subtitle)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundColor(.white.opacity(0.76))
                        .lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                } else {
                    Text("All the promises I\nmade at sunset were\nas real as any other")
                        .font(.system(size: 12.5, weight: .regular, design: .serif))
                        .italic()
                        .multilineTextAlignment(.trailing)
                        .lineSpacing(1.2)
                        .minimumScaleFactor(0.82)
                        .foregroundColor(.white.opacity(0.95))
                        .shadow(color: FengGlass.sky.opacity(0.32), radius: 5, x: 0, y: 0)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }

                // Real-Time Progress Bar + Live Ticking Elapsed / Total Duration (tap left/right time to seek -15s/+15s on iOS 17+)
                Group {
                    if entry.hasLiveSync && entry.duration > 1.0 {
                        let start = Date(timeIntervalSince1970: max(0, entry.updatedAt - entry.elapsed / entry.rate))
                        let end = start.addingTimeInterval(entry.duration / entry.rate)
                        HStack(spacing: 5) {
                            if #available(iOS 17.0, *) {
                                Button(intent: FengSeekBackIntent()) {
                                    Group {
                                        if entry.isPlaying && entry.rate == 1, #available(iOS 16.0, *) {
                                            Text(timerInterval: start...end, countsDown: false)
                                                .foregroundColor(.white.opacity(0.82))
                                        } else {
                                            Text(formatWidgetSeconds(entry.elapsed))
                                                .foregroundColor(.white.opacity(0.68))
                                        }
                                    }
                                    .font(.system(size: 9.5, weight: .semibold, design: .rounded))
                                    .monospacedDigit()
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.72)
                                    .frame(width: 34, height: 22, alignment: .leading)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            } else {
                                Text(formatWidgetSeconds(entry.elapsed))
                                    .font(.system(size: 9.5, weight: .semibold, design: .rounded))
                                    .monospacedDigit()
                                    .lineLimit(1)
                                    .foregroundColor(.white.opacity(0.70))
                                    .frame(width: 34, alignment: .leading)
                            }

                            Group {
                                if entry.isPlaying, #available(iOS 16.0, *) {
                                    ProgressView(timerInterval: start...end, countsDown: false) {
                                        EmptyView()
                                    } currentValueLabel: {
                                        EmptyView()
                                    }
                                    .progressViewStyle(.linear)
                                    .tint(FengGlass.aqua)
                                } else {
                                    ProgressView(value: min(max(0, entry.elapsed), entry.duration), total: entry.duration)
                                        .progressViewStyle(.linear)
                                        .tint(Color.white.opacity(0.72))
                                }
                            }
                            .frame(maxWidth: .infinity)
                            .layoutPriority(1)

                            if #available(iOS 17.0, *) {
                                Button(intent: FengSeekForwardIntent()) {
                                    Text(formatWidgetSeconds(entry.duration))
                                        .font(.system(size: 9.5, weight: .semibold, design: .rounded))
                                        .monospacedDigit()
                                        .lineLimit(1)
                                        .minimumScaleFactor(0.72)
                                        .foregroundColor(.white.opacity(0.76))
                                        .frame(width: 34, height: 22, alignment: .trailing)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            } else {
                                Text(formatWidgetSeconds(entry.duration))
                                    .font(.system(size: 9.5, weight: .semibold, design: .rounded))
                                    .monospacedDigit()
                                    .lineLimit(1)
                                    .foregroundColor(.white.opacity(0.70))
                                    .frame(width: 34, alignment: .trailing)
                            }
                        }
                    } else {
                        Capsule()
                            .fill(Color.white.opacity(0.22))
                            .frame(height: 3)
                    }
                }
                .frame(height: 16)
                .padding(.horizontal, 1)

                GlassCapsuleControlDock(isPlaying: entry.isPlaying)
            }
            .frame(maxWidth: .infinity)
        }
        .padding(.horizontal, 13)
        .padding(.vertical, 12)
    }
}

struct AlbumAdaptiveContainerBackground: ViewModifier {
    let coverImage: UIImage?
    let hasLiveSync: Bool
    let cornerRadius: CGFloat

    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) {
            content.containerBackground(for: .widget) {
                AlbumAdaptiveLiquidBackground(
                    coverImage: coverImage,
                    hasLiveSync: hasLiveSync,
                    cornerRadius: cornerRadius
                )
            }
        } else {
            content.background(
                AlbumAdaptiveLiquidBackground(
                    coverImage: coverImage,
                    hasLiveSync: hasLiveSync,
                    cornerRadius: cornerRadius
                )
            )
        }
    }
}

@main
struct FengNowPlayingWidget: Widget {
    let kind: String = "FengNowPlayingWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: FengWidgetProvider()) { entry in
            FengWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("FENG MUSIC 流光黑胶")
        .description("封面流光自适应液态玻璃与黑胶唱片小组件，支持实时状态同步与桌面切歌。")
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}
