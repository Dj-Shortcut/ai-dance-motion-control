import AVFoundation
import Foundation
import ImageIO
import UniformTypeIdentifiers

enum Slot: String, Identifiable {
    case photo, motion
    var id: String { rawValue }
    var types: [UTType] {
        self == .photo ? [.jpeg, .png, .heic, .heif] : [.mpeg4Movie, .quickTimeMovie]
    }
    var title: String { self == .photo ? "Foto" : "Bewegingsvideo" }
}

enum StudioError: String, LocalizedError {
    case drop = "Sleep hier één foto en één video, of kies de bestanden apart."
    case sample = "Het voorbeeld ontbreekt. Kies zelf een foto en een video."
    case file = "Dit bestand kon niet worden geopend. Kies een lokaal bestand."
    case size = "Dit bestand is te groot voor de proef. Kies een foto tot 40 MB of een video tot 500 MB."
    case photo = "Kies een leesbare JPG-, PNG- of HEIC-foto van minstens 340 × 340 pixels."
    case movie = "Kies een afspeelbare MP4- of MOV-video."
    case short = "Je video is te kort. Kies een video van minstens 3 seconden."
    case quote = "Controleer je fragment en vraag de prijs opnieuw op."
    case processing = "De lokale proef is onderbroken. Je bestanden blijven gekozen. Probeer opnieuw."
    var errorDescription: String? { rawValue }
}

// A picker may revoke access as soon as its callback returns. Keep only a temporary,
// private copy. Never remove a user's original file or any file in the bundle.
final class LocalFile: Sendable {
    let url: URL
    private let owned: Bool
    private init(_ url: URL, owned: Bool) { self.url = url; self.owned = owned }
    deinit { if owned { try? FileManager.default.removeItem(at: url) } }

    static func sample(_ name: String, _ ext: String) throws -> LocalFile {
        guard let url = Bundle.main.url(forResource: name, withExtension: ext) else { throw StudioError.sample }
        return LocalFile(url, owned: false)
    }

    static func copy(_ source: URL, for slot: Slot) throws -> LocalFile {
        guard source.isFileURL else { throw StudioError.file }
        let access = source.startAccessingSecurityScopedResource()
        defer { if access { source.stopAccessingSecurityScopedResource() } }
        let attrs = try FileManager.default.attributesOfItem(atPath: source.path)
        guard attrs[.type] as? FileAttributeType == .typeRegular, let size = attrs[.size] as? Int, size > 0 else {
            throw StudioError.file
        }
        guard size <= (slot == .photo ? 40 : 500) * 1_000_000 else { throw StudioError.size }
        guard let type = UTType(filenameExtension: source.pathExtension), slot.types.contains(type) else {
            throw slot == .photo ? StudioError.photo : StudioError.movie
        }
        let path = FileManager.default.temporaryDirectory
            .appendingPathComponent("rig-import-" + UUID().uuidString)
            .appendingPathExtension(source.pathExtension)
        let file = LocalFile(path, owned: true)
        try FileManager.default.copyItem(at: source, to: path)
        return file
    }
}

struct Media {
    let file: LocalFile
    let preview: CGImage
    let seconds: Double
    let isSample: Bool
    let size: CGSize
    let fps: Float

    func cropped(_ rect: CGRect) -> CGImage? {
        guard rect != .wholeFrame else { return preview }
        return preview.cropping(to: rect.scaled(to: CGSize(width: preview.width, height: preview.height)).integral)
    }
}

extension CGRect {
    static let wholeFrame = CGRect(x: 0, y: 0, width: 1, height: 1)
    func scaled(to size: CGSize) -> CGRect {
        CGRect(x: minX * size.width, y: minY * size.height, width: width * size.width, height: height * size.height)
    }
}

enum Reader {
    static func samples() async throws -> (Media, Media) {
        let photo = try await inspect(.sample("Portret", "jpg"), .photo, sample: true)
        let movie = try await inspect(.sample("Beweging", "mp4"), .motion, sample: true)
        return (photo, movie)
    }

    static func read(_ source: URL, _ slot: Slot) async throws -> Media {
        try await inspect(.copy(source, for: slot), slot)
    }

    // Adapted from DanceForge's MediaPreparation without its AppKit, keys or provider.
    static func inspect(_ file: LocalFile, _ slot: Slot, sample: Bool = false) async throws -> Media {
        try Task.checkCancellation()
        if slot == .photo {
            let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 1600]
            guard let source = CGImageSourceCreateWithURL(file.url as CFURL, nil),
                  let identifier = CGImageSourceGetType(source), let type = UTType(identifier as String),
                  Slot.photo.types.contains(type),
                  let attrs = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  let w = attrs[kCGImagePropertyPixelWidth] as? Int, let h = attrs[kCGImagePropertyPixelHeight] as? Int,
                  min(w,h) >= 340, let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
            else { throw StudioError.photo }
            let rotated = (5...8).contains(attrs[kCGImagePropertyOrientation] as? Int ?? 1)
            return Media(file: file, preview: image, seconds: 0, isSample: sample,
                         size: rotated ? CGSize(width: h, height: w) : CGSize(width: w, height: h), fps: 0)
        }
        do {
            // Reject playlists or an HTML response renamed to .mp4 before AVFoundation opens it.
            let handle = try FileHandle(forReadingFrom: file.url)
            defer { try? handle.close() }
            guard let header = try handle.read(upToCount: 12), header.count == 12,
                  ["ftyp", "moov", "mdat", "wide", "free"].contains(String(decoding: header[4..<8], as: UTF8.self))
            else { throw StudioError.movie }
            let asset = AVURLAsset(url: file.url)
            guard try await asset.load(.isPlayable),
                  let track = try await asset.loadTracks(withMediaType: .video).first else { throw StudioError.movie }
            let window = try await videoWindow(in: asset, track: track)
            let duration = window.duration.seconds
            guard duration >= 3 else { throw StudioError.short }
            let size = try await track.load(.naturalSize)
            let rect = try await CGRect(origin: .zero, size: size).applying(track.load(.preferredTransform)).standardized
            guard rect.width >= 2, rect.height >= 2 else { throw StudioError.movie }
            let generator = AVAssetImageGenerator(asset: asset)
            generator.appliesPreferredTrackTransform = true
            generator.maximumSize = CGSize(width: 720, height: 900)
            let (poster, _) = try await generator.image(at: window.start + CMTime(value: 3, timescale: 10))
            return Media(file: file, preview: poster, seconds: duration, isSample: sample, size: rect.size, fps: try await track.load(.nominalFrameRate))
        } catch let error as StudioError { throw error }
        catch { throw StudioError.movie }
    }

    // The timeline starts at the first picture. A MOV edit list may include
    // empty time before or after it, even inside the video track's timeRange.
    static func videoWindow(in asset: AVAsset, track: AVAssetTrack) async throws -> CMTimeRange {
        let movie = CMTimeRange(start: .zero, duration: try await asset.load(.duration))
        let bounds = try await track.load(.timeRange)
        var window = CMTimeRangeGetIntersection(movie, otherRange: bounds)
        let segments = try await track.load(.segments)
        if !segments.isEmpty {
            guard let first = segments.firstIndex(where: { !$0.isEmpty }),
                  let last = segments.lastIndex(where: { !$0.isEmpty }),
                  !segments[first...last].contains(where: { $0.isEmpty })
            else { throw StudioError.movie }
            let pictures = CMTimeRange(start: segments[first].timeMapping.target.start,
                                       end: segments[last].timeMapping.target.end)
            window = CMTimeRangeGetIntersection(window, otherRange: pictures)
        }
        guard window.isValid, !window.isEmpty, window.start.isNumeric, window.duration.isNumeric
        else { throw StudioError.movie }
        return window
    }
}

struct Clip: Equatable {
    let url: URL
    let start: Double
    let length: Int
    var crop: CGRect = .wholeFrame

    @MainActor func playerItem() async throws -> AVPlayerItem {
        let composition = try await asset()
        let item = AVPlayerItem(asset: composition)
        guard crop != .wholeFrame else { return item }
        guard let track = try await composition.loadTracks(withMediaType: .video).first else { throw StudioError.movie }
        let transform = try await track.load(.preferredTransform)
        let size = try await track.load(.naturalSize)
        let bounds = CGRect(origin: .zero, size: size).applying(transform).standardized
        let box = crop.scaled(to: bounds.size).integral
        let offset = CGAffineTransform(translationX: -bounds.minX - box.minX, y: -bounds.minY - box.minY)
        let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: track)
        layer.setTransform(transform.concatenating(offset), at: .zero)
        let step = AVMutableVideoCompositionInstruction()
        step.timeRange = CMTimeRange(start: .zero, duration: try await composition.load(.duration))
        step.layerInstructions = [layer]
        let video = AVMutableVideoComposition()
        video.renderSize = box.size
        video.frameDuration = CMTime(value: 1, timescale: 30)
        video.instructions = [step]
        item.videoComposition = video
        return item
    }

    // A real, seekable local edit list. The player cannot reveal frames outside the selection.
    func asset() async throws -> AVComposition {
        guard url.isFileURL, start.isFinite, start >= 0, length > 0 else { throw StudioError.movie }
        let source = AVURLAsset(url: url)
        guard let video = try await source.loadTracks(withMediaType: .video).first else { throw StudioError.movie }
        let window = try await Reader.videoWindow(in: source, track: video)
        let range = CMTimeRange(start: window.start + CMTime(seconds: start, preferredTimescale: 600),
                                duration: CMTime(value: Int64(length), timescale: 1))
        guard CMTimeRangeContainsTimeRange(window, otherRange: range) else { throw StudioError.movie }
        let edit = AVMutableComposition()
        for kind in [AVMediaType.video, .audio] {
            guard let track = try await source.loadTracks(withMediaType: kind).first else {
                if kind == .video { throw StudioError.movie }
                continue
            }
            guard let target = edit.addMutableTrack(withMediaType: kind, preferredTrackID: kCMPersistentTrackID_Invalid)
            else { throw StudioError.movie }
            if kind == .video { target.preferredTransform = try await track.load(.preferredTransform) }
            let available = try await track.load(.timeRange)
            let part = CMTimeRangeGetIntersection(range, otherRange: available)
            if !part.isEmpty && part.isValid {
                try target.insertTimeRange(part, of: track, at: part.start - range.start)
            } else if kind == .video { throw StudioError.movie }
        }
        return edit
    }
}
