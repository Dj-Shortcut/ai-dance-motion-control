import Foundation
import Observation

enum Quality: String, CaseIterable, Identifiable {
    var id: String { rawValue }
    case standard = "Standaard", pro = "Pro", swap = "In de video"
    var example: String { self == .swap ? "rig-voorbeeld-in-de-video-v1" : "rig-voorbeeld-op-je-foto-v1" }
    var maxSeconds: Int { self == .standard ? 9 : 10 }
    var cost: Int { self == .standard ? 1 : 2 }
    var price: String { cost == 1 ? "1 video" : "\(cost) video's" }
}

struct Request: Equatable {
    let photo: URL
    let clip: Clip
    let quality: Quality
    let samplePair: Bool
    var photoCrop: CGRect = .wholeFrame
}

struct Quote: Equatable {
    let input: Request
    let cost: Int
    var price: String { cost == 1 ? "1 video" : "\(cost) video's" }
}

protocol StudioService: Sendable {
    func quote(for input: Request, duration: Double) throws -> Quote
    func process(_ quote: Quote) async throws -> Clip
}

// Deliberately offline. No endpoint, production session, credentials, balance or transactions.
struct LocalServer: StudioService {
    func quote(for input: Request, duration: Double) throws -> Quote {
        guard input.photo.isFileURL, input.clip.url.isFileURL, input.clip.start >= 0,
              (3...input.quality.maxSeconds).contains(input.clip.length),
              duration.isFinite, input.clip.start + Double(input.clip.length) <= duration
        else { throw StudioError.quote }
        return Quote(input: input, cost: input.quality.cost)
    }

    func process(_ quote: Quote) async throws -> Clip {
        try await Task.sleep(for: .milliseconds(1500))
        let clip = quote.input.clip
        let url = try quote.input.samplePair
            ? LocalFile.sample(quote.input.quality.example, "mp4").url : clip.url
        let output = quote.input.samplePair ? Clip(url: url, start: clip.start, length: clip.length) : clip
        _ = try await output.asset()
        return output
    }
}

@Observable @MainActor
final class Studio {
    enum Page { case start, choose, confirm, processing, result }
    private let server: any StudioService
    private(set) var page = Page.start
    private(set) var photo: Media?
    private(set) var motion: Media?
    private(set) var quality = Quality.standard
    private(set) var photoCrop: CGRect = .wholeFrame
    private(set) var videoCrop: CGRect = .wholeFrame
    private(set) var face: FaceVerdict?
    private(set) var photoQuality = Quality.standard
    private(set) var start = 0.0
    private(set) var length = 0
    private(set) var liveRequest: Request?
    private(set) var quote: Quote?
    private(set) var output: Clip?
    private(set) var loading = false
    private(set) var consent = false
    private var runningID: UUID?
    var message: String?

    init(server: any StudioService = LocalServer()) { self.server = server }

    var duration: Int { Int(motion?.seconds ?? 0) }
    var latestStart: Double { Double(max(0, durationMS - 3000) / 100) / 10 }
    private var durationMS: Int { Int(((motion?.seconds ?? 0) * 1000).rounded(.down)) }
    private var startMS: Int { Int((start * 1000).rounded()) }
    var maxLength: Int { min(quality.maxSeconds, max(0, durationMS - startMS) / 1000) }
    var input: Request? {
        guard let photo, let motion else { return nil }
        return Request(photo: photo.file.url,
                       clip: Clip(url: motion.file.url, start: start, length: length, crop: videoCrop),
                       quality: quality, samplePair: photo.isSample && motion.isSample && photoCrop == .wholeFrame && videoCrop == .wholeFrame,
                       photoCrop: photoCrop)
    }
    var canContinue: Bool {
        guard !loading else { return false }
        switch page {
        case .start: return input != nil && photoIssue == nil
        case .choose: return input != nil && photoIssue == nil && (quality != .swap || (swapIssue == nil && face == .passed))
        case .confirm: return consent && quote != nil && quote?.input == input
        case .processing: return false
        case .result: return output != nil
        }
    }

    var photoIssue: String? {
        guard let photo else { return nil }
        guard QuoteMedia.acceptsPhotoCrop(photoCrop, source: photo.size) else {
            return "Maak de uitsnede groter. Je foto moet minstens 340 × 340 pixels zijn en mag niet te smal zijn."
        }
        return nil
    }

    var swapIssue: String? {
        guard quality == .swap, let motion else { return nil }
        let size = videoCrop.scaled(to: motion.size).size
        if min(size.width, size.height) < 720 {
            return "Voor ‘In de video’ heb je minstens 720 × 720 pixels nodig. Kies een grotere video of ‘Op je foto’."
        }
        if motion.fps > 0 && !(23...60).contains(motion.fps) {
            return "Voor ‘In de video’ heb je 23 tot 60 beelden per seconde nodig."
        }
        return nil
    }

    func crop(_ rect: CGRect, for slot: Slot) {
        guard page == .start, !loading, CGRect.wholeFrame.contains(rect), !rect.isEmpty else { return }
        if slot == .photo {
            photoCrop = rect
            face = nil
        } else { videoCrop = rect }
        message = nil
    }

    func checkFace() async {
        guard page == .choose, quality == .swap, let photo, face == nil else { return }
        let previousCrop = photoCrop
        guard let image = photo.cropped(previousCrop) else { face = .unavailable; return }
        let verdict = await FaceCheck.verdict(image)
        guard !Task.isCancelled, self.photo?.file === photo.file, previousCrop == photoCrop else { return }
        face = verdict
    }

    func useSamples() async {
        await importing {
            let pair = try await Reader.samples()
            photo = pair.0
            photoCrop = .wholeFrame
            face = nil
            setVideo(pair.1)
        }
    }

    func choose(_ slot: Slot, read: () async throws -> Media) async {
        await importing {
            let media = try await read()
            if slot == .photo {
                photo = media
                photoCrop = .wholeFrame
                face = nil
            } else { setVideo(media) }
        }
    }

    #if os(macOS)
    func importDrop(_ urls: [URL]) async {
        await importing {
            let pair = try DroppedFiles(urls)
            // Validate both files before changing the current selection.
            var image: Media?
            var movie: Media?
            if let url = pair.photo { image = try await Reader.read(url, .photo) }
            if let url = pair.movie { movie = try await Reader.read(url, .motion) }
            if let image {
                photo = image
                photoCrop = .wholeFrame
                face = nil
            }
            if let movie { setVideo(movie) }
        }
    }
    #endif

    private func importing(_ action: () async throws -> Void) async {
        guard page == .start, !loading else { return }
        loading = true
        message = nil
        defer { loading = false }
        do { try await action() }
        catch is CancellationError {}
        catch { message = (error as? StudioError ?? .file).rawValue }
    }

    private func setVideo(_ media: Media) {
        motion = media
        videoCrop = .wholeFrame
        start = 0
        length = maxLength
    }

    func configure(quality value: Quality? = nil, start offset: Double? = nil, length seconds: Int? = nil) {
        guard page == .choose else { return }
        let wasFull = length == maxLength
        let endMS = startMS + length * 1000
        if let offset, offset.isFinite {
            start = (min(latestStart, max(0, offset)) * 10).rounded(.down) / 10
        }
        if let value {
            quality = value
            if value != .swap { photoQuality = value }
        }
        // Android 0.2.26 trimFragmentStart and refitFragment use tenths for the left edge.
        let suggested = wasFull && value != nil ? maxLength : (endMS - startMS) / 1000
        length = min(maxLength, max(3, seconds ?? suggested))
        message = nil
    }

    func back() {
        guard page == .choose || page == .confirm || page == .processing else { return }
        runningID = nil
        liveRequest = nil
        quote = nil
        consent = false
        message = nil
        page = page == .choose ? .start : .choose
    }

    // A real upload has its own confirmation. It can never enter LocalServer.process.
    func reviewForUpload() {
        guard page == .choose, canContinue, let input else { return }
        liveRequest = input
        quote = nil
        message = nil
        consent = false
        page = .confirm
    }

    func takeConsent() -> Request? {
        guard page == .confirm, consent, let liveRequest, input == liveRequest else { return nil }
        consent = false
        return liveRequest
    }

    func toggleConsent() { if page == .confirm { consent.toggle() } }

    func advance() {
        guard canContinue else { return }
        message = nil
        switch page {
        case .start: page = .choose
        case .choose:
            guard let input, let motion else { return }
            do {
                quote = try server.quote(for: input, duration: motion.seconds)
                consent = false
                page = .confirm
            } catch { message = StudioError.quote.rawValue }
        case .confirm:
            page = .processing
            consent = false
        case .processing: break
        case .result:
            output = nil
            quote = nil
            photo = nil
            motion = nil
            start = 0
            length = 0
            quality = .standard
            photoQuality = .standard
            photoCrop = .wholeFrame
            videoCrop = .wholeFrame
            face = nil
            page = .start
        }
    }

    // Owned by the processing screen. Discard a completion from a cancelled attempt.
    func run() async {
        guard page == .processing, let quote, runningID == nil else { return }
        let id = UUID()
        runningID = id
        defer { if runningID == id { runningID = nil } }
        do {
            let clip = try await server.process(quote)
            guard runningID == id, page == .processing else { return }
            try Task.checkCancellation()
            output = clip
            page = .result
        } catch {
            guard runningID == id else { return }
            message = StudioError.processing.rawValue
            page = .confirm
        }
    }
}
