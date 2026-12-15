import CryptoKit
import Foundation

extension Quality {
    var productID: String {
        switch self {
        case .standard: "photo-standard"
        case .pro: "photo-pro"
        case .swap: "video-swap"
        }
    }
}

struct VideoConfig: Decodable, Equatable {
    struct Product: Decodable, Equatable {
        let maxDurationSeconds: Int
        let priceCents: Int?
        let currency: String?
    }
    let mode: String
    let funding: String
    let providerCurrency: String?
    let currency: String?
    let enabled: Bool?
    let nativeSecurityReady: Bool?
    let qualities: [String]?
    let fixedProducts: [String: Product]?

    var owner: Bool { funding == "owner-provider" && providerCurrency == "USD" }
    var customer: Bool { funding == "credits" && currency == "EUR" }

    // A legacy config can still show the balance and existing movies.
    var offered: [Quality] {
        guard mode == "live", enabled == true, nativeSecurityReady == true else { return [] }
        return Quality.allCases.filter { quality in
            guard qualities?.contains(quality.productID) == true, let item = fixedProducts?[quality.productID],
                  item.maxDurationSeconds == quality.maxSeconds else { return false }
            if owner { return item.priceCents == nil && item.currency == nil }
            return customer && item.priceCents == quality.cost * 250 && item.currency == "EUR"
        }
    }

    func check(_ quality: Quality, info: AccountInfo, jobs: RecentJobs) throws {
        guard !info.frozen else { throw PricingIssue.frozen }
        guard offered.contains(quality) else { throw PricingIssue.unavailable }
        guard !customer || info.balanceCents >= quality.cost * 250 else { throw PricingIssue.insufficient }
        guard jobs.list.allSatisfy({ $0.terminal }) else { throw PricingIssue.active }
    }
}

enum PricingIssue: String, Error {
    case unavailable, frozen, insufficient, active, tooLarge, photo, clip, busy, timeout
    case daily, allowance, limited, capacity, subject, changed, expired, failed, network
    case photoUpload, clipUpload, timing, frameRate, storage, mediaUnavailable, imageRejected

    var key: String { "quote." + rawValue }

    static func response(status: Int, bytes: Data, endpoint: PriceEndpoint) -> Self {
        struct Message: Decodable { let code: String?; let error: String? }
        let info = try? JSONDecoder().decode(Message.self, from: bytes)
        switch info?.code {
        case "media_preparation_busy": return .busy
        case "generation_capacity", "provider_limit_exceeded": return .capacity
        case "subject_rejected": return .subject
        case "quote_unavailable": return .changed
        case "fixed_duration": return .clip
        default: break
        }
        switch status {
        case 402: return .insufficient
        case 403: return .frozen
        case 408, 504: return .timeout
        case 413: return .tooLarge
        case 429:
            if info?.error?.hasPrefix("De daglimiet voor bestandsvoorbereiding") == true { return .daily }
            if info?.error?.hasPrefix("De ruimte voor bestandsvoorbereiding bij je tegoed") == true { return .allowance }
            return .limited
        case 503 where endpoint != .quote:
            // Map only known preparation failures. Never display raw server or provider text.
            let message = info?.error ?? ""
            if message.hasPrefix("Het beeld kon niet worden voorbereid") { return .imageRejected }
            if message.hasPrefix("De verbinding met de privé-mediadienst") ||
                message.hasPrefix("Het antwoord van de privé-mediadienst") ||
                message.hasPrefix("Bestandsvoorbereiding is tijdelijk") { return .mediaUnavailable }
            if message.hasPrefix("De verwerking duurde te lang") { return .timeout }
            if message.hasPrefix("Dit bestand is te groot") { return .tooLarge }
            if message.hasPrefix("Het voorbereide bestand kon niet veilig") { return .storage }
            if message.hasPrefix("De beeldsnelheid") { return .frameRate }
            if message.hasPrefix("De tijdinformatie") || message.hasPrefix("De duur van de verwerkte video")
                || message.hasPrefix("De verwerkte video is korter") || message.hasPrefix("De verwerkte video is langer") {
                return .timing
            }
            return endpoint == .video ? .clipUpload : .photoUpload
        case 400 where endpoint == .video: return .clip
        case 400 where endpoint == .image: return .photo
        default: return .failed
        }
    }
}

enum PriceEndpoint { case image, video, quote }

private func validRigID(_ value: String) -> Bool {
    (1...100).contains(value.utf8.count) && value.utf8.allSatisfy {
        (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95
    }
}

struct PreparedAsset: Decodable {
    let id: String
    let status: String
    let kind: String
    let durationSeconds: Double?

    func validate(duration: Int?) throws {
        guard validRigID(id), status == "ready" else { throw PricingIssue.failed }
        guard let duration else {
            guard kind == "image", durationSeconds == nil else { throw PricingIssue.photo }
            return
        }
        // The server trims just below a whole second for billing, except at its 3 s minimum.
        let minDuration = max(3, Double(duration) - 0.1)
        let maxDuration = duration == 3 ? 3.1 : Double(duration)
        guard kind == "video", let durationSeconds, (minDuration...maxDuration).contains(durationSeconds)
        else { throw PricingIssue.clip }
    }
}

// This type intentionally cannot be used to approve or start a generation.
struct ServerQuote: Equatable {
    enum Price: Equatable { case videos(Int), dollars(micros: Int64) }
    let quality: Quality
    let price: Price
    let expires: Date

    private struct Reply: Decodable {
        let id, quality: String
        let durationSeconds: Double
        let billedSeconds: Int
        let expiresAt: Int64
        let funding, currency, providerCurrency, transferPolicy, workflowVersion: String?
        let transferConsentRequired: Bool?
        let priceCents: Int?
        let providerEstimateUsdMicros: Int64?
    }

    init(bytes: Data, quality: Quality, measured: Double, now: Date = Date()) throws {
        let value = try JSONDecoder().decode(Reply.self, from: bytes)
        self.quality = quality
        guard validRigID(value.id), value.quality == quality.productID, value.workflowVersion == nil,
              (3...Double(quality.maxSeconds)).contains(measured), value.durationSeconds == measured,
              value.billedSeconds == Int(ceil(measured)) else { throw PricingIssue.changed }
        if quality == .swap {
            guard value.transferPolicy == AccountAPI.swapPolicy, value.transferConsentRequired == true
            else { throw PricingIssue.changed }
        } else if value.transferPolicy != nil || value.transferConsentRequired == true {
            throw PricingIssue.changed
        }
        expires = Date(timeIntervalSince1970: Double(value.expiresAt) / 1000)
        guard expires > now else { throw PricingIssue.expired }
        if value.funding == "owner-provider" {
            guard value.priceCents == nil, value.currency == nil, value.providerCurrency == "USD",
                  let micros = value.providerEstimateUsdMicros, (1...1_000_000_000_000_000).contains(micros)
            else { throw PricingIssue.changed }
            price = .dollars(micros: micros)
        } else {
            guard value.funding == nil || value.funding == "credits", value.currency == "EUR",
                  value.providerCurrency == nil, value.providerEstimateUsdMicros == nil,
                  let cents = value.priceCents, cents == quality.cost * 250 else { throw PricingIssue.changed }
            price = .videos(cents / 250)
        }
    }

    func validate(for config: VideoConfig, now: Date = Date()) throws {
        guard expires > now else { throw PricingIssue.expired }
        switch price {
        case .dollars where config.owner, .videos where config.customer: break
        default: throw PricingIssue.changed
        }
        guard config.offered.contains(quality) else { throw PricingIssue.unavailable }
    }
}

extension AccountAPI {
    fileprivate static let swapPolicy = "fal-temporary-links-v1"
    private static let motionPrompt = "Laat de persoon op mijn foto de bewegingen uit de video natuurlijk nadoen. Behoud het uiterlijk van mijn foto."

    private func upload(_ session: NativeSession, data: Data, duration: Int? = nil) async throws -> PreparedAsset {
        let kind = duration == nil ? "image" : "video"
        var headers = ["Content-Type": duration == nil ? "image/jpeg" : "video/mp4",
                       "X-Rig-Asset-Kind": kind,
                       "X-Rig-Native-Body-Sha256": SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()]
        if let duration {
            headers["X-Rig-Duration-Seconds"] = String(duration)
            headers["X-Rig-Keep-Sound"] = "true"
        }
        let bytes = try await pricePost(session, to: duration == nil ? .image : .video, data: data, headers: headers)
        let asset = try JSONDecoder().decode(PreparedAsset.self, from: bytes)
        try asset.validate(duration: duration)
        return asset
    }

    func quote(_ session: NativeSession, input: Request, media: QuoteMedia) async throws -> ServerQuote {
        let swap = input.quality == .swap
        guard (media.face != nil) == swap, (3...input.quality.maxSeconds).contains(input.clip.length)
        else { throw PricingIssue.changed }
        for item in [media.photo, media.video, media.face].compactMap({ $0 }) {
            guard (1...16 * 1024 * 1024).contains(item.count) else { throw PricingIssue.tooLarge }
        }
        // Each attempt counts toward preparation limits. Never retry a write here.
        let photo = try await upload(session, data: media.photo)
        let clip = try await upload(session, data: media.video, duration: input.clip.length)
        guard photo.id != clip.id, let measured = clip.durationSeconds else { throw PricingIssue.changed }
        var body: [String: Any] = [
            "imageId": photo.id, "videoId": clip.id, "faceId": NSNull(), "angleIds": [String](),
            "quality": input.quality.productID, "keepSound": true, "prompt": swap ? "" : Self.motionPrompt
        ]
        if let face = media.face {
            let close = try await upload(session, data: face)
            guard close.id != photo.id && close.id != clip.id else { throw PricingIssue.changed }
            body["faceId"] = close.id
            body["transferPolicy"] = Self.swapPolicy
        } else {
            body["steadyCamera"] = false
        }
        let bytes = try await pricePost(session, to: .quote, data: JSONSerialization.data(withJSONObject: body),
                                        headers: ["Content-Type": "application/json"])
        return try ServerQuote(bytes: bytes, quality: input.quality, measured: measured)
    }
}
