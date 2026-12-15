import CryptoKit
import Foundation

enum AccountIssue: Error, Equatable {
    case invalidLink, invalidReturn, timedOut, expired, failed, rateLimited, video, invalidID, signOut, browser
    case http(Int)
}

struct NativeLogin {
    static let host = "rig-motion-studio.shortcutcomputerguy.chatgpt.site"
    static let callbackPath = "/native/callback"
    private static let site = "https://" + host
    static let callback = site + callbackPath
    private let verifier: String
    let state: String
    let created: Date

    private static func base64URL(_ bytes: Data) -> String {
        bytes.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private static func nonce() -> String {
        var rng = SystemRandomNumberGenerator()
        return base64URL(Data((0..<32).map { _ in UInt8.random(in: .min ... .max, using: &rng) }))
    }

    init(now: Date = Date()) {
        created = now
        verifier = Self.nonce()
        state = Self.nonce()
    }

    static func challenge(_ verifier: String) -> String {
        base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    var signIn: URL {
        URL(string: Self.site + "/native/signin?flow=app-link-v1&challenge=" + Self.challenge(verifier) + "&state=" + state)!
    }

    static func validNonce(_ text: String) -> Bool {
        text.utf8.count == 43 && text.utf8.allSatisfy {
            (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95
        }
    }

    // Match the exact, fixed callback emitted by native-sites-login.mjs. Never open
    // this URL, log it or treat anything else from the pasteboard as a credential.
    func consumeLink(_ raw: String, now: Date = Date()) throws -> URLRequest {
        guard (0...900).contains(now.timeIntervalSince(created)) else { throw AccountIssue.timedOut }
        guard raw.utf8.count < 512 else { throw AccountIssue.invalidLink }
        let link = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let prefix = Self.callback + "?"
        guard link.hasPrefix(prefix) else { throw AccountIssue.invalidLink }
        let pair = link.dropFirst(prefix.count).split(separator: "&", omittingEmptySubsequences: false)
        guard pair.count == 2, pair.contains(Substring("state=" + state)),
              let value = pair.first(where: { $0.hasPrefix("code=") }) else { throw AccountIssue.invalidLink }
        let code = String(value.dropFirst(5))
        guard Self.validNonce(code) else { throw AccountIssue.invalidLink }
        return try AccountAPI.exchangeRequest(code: code, verifier: verifier)
    }
}

struct NativeSession: Decodable, Sendable {
    let accessToken: String
    let userId: String
    let expiresAt: Int64
    let tokenType: String
    let mode: String
    let currency: String

    var expiry: Date { Date(timeIntervalSince1970: Double(expiresAt) / 1000) }
    var reference: String { "RIG-" + userId.dropFirst(2).uppercased() }

    func validate(now: Date = Date()) throws {
        guard accessToken.hasPrefix("rig_native_"),
              NativeLogin.validNonce(String(accessToken.dropFirst("rig_native_".count))),
              userId.hasPrefix("u-"), let id = UUID(uuidString: String(userId.dropFirst(2))),
              userId == "u-" + id.uuidString.lowercased(),
              tokenType == "Bearer", mode == "live", currency == "EUR",
              expiry > now, expiry.timeIntervalSince(now) <= 31 * 86400 else { throw AccountIssue.expired }
    }
}

struct AccountInfo: Decodable {
    let userId: String
    let balanceCents: Int64
    let frozen: Bool
    let currency: String
    let mode: String

    func check(_ session: NativeSession) throws {
        guard userId == session.userId, mode == "live", currency == "EUR" else { throw AccountIssue.expired }
    }
}

enum AccountBalance: Equatable {
    case credits(Int64)
    case owner(usdCents: Int64, until: Date)
}

struct OwnerBalance: Decodable {
    let availableUsdMicros: Int64
    let fetchedAt: Int64
    let expiresAt: Int64
    let currency: String

    func checked(now: Date = Date()) throws -> AccountBalance {
        let ms = Int64(now.timeIntervalSince1970 * 1000)
        guard currency == "USD", (0...1_000_000_000_000_000).contains(availableUsdMicros),
              fetchedAt > 0, fetchedAt <= ms + 5000, expiresAt > ms, expiresAt > fetchedAt,
              expiresAt - fetchedAt <= 60_000 else { throw AccountIssue.failed }
        return .owner(usdCents: availableUsdMicros / 10_000, until: Date(timeIntervalSince1970: Double(expiresAt) / 1000))
    }
}

struct AccountJob: Decodable, Identifiable {
    let id: UUID
    let state: String
    let videoPath: String?
    let failureCode: String?
    let refundConfirmed: Bool?
    let finalizationConfirmed: Bool?
    var terminal: Bool {
        state == "completed" || state == "canceled" || state == "cancelled" ||
        (state == "failed" && (refundConfirmed == true || finalizationConfirmed == true))
    }
    var playable: Bool {
        guard state == "completed" else { return false }
        let suffix = "/generations/" + id.uuidString.lowercased() + "/video"
        return videoPath == nil || videoPath == "/api" + suffix || videoPath == "/api/native" + suffix
    }

    static func parseID(_ input: String) throws -> UUID {
        let raw = input.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard let id = UUID(uuidString: raw), raw == id.uuidString.lowercased() else { throw AccountIssue.invalidID }
        return id
    }
}

struct RecentJobs: Decodable {
    let list: [AccountJob]
    let single: Bool
    private enum CodingKeys: String, CodingKey { case job, jobs, generations }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        if box.contains(.jobs) || box.contains(.generations) {
            single = false
            list = try box.decode([AccountJob].self, forKey: box.contains(.jobs) ? .jobs : .generations)
        } else {
            guard box.contains(.job) else { throw AccountIssue.failed }
            single = true
            list = try box.decodeIfPresent(AccountJob.self, forKey: .job).map { [$0] } ?? []
        }
        guard Set(list.map(\.id)).count == list.count else { throw AccountIssue.failed }
    }
}

final class NoAccountRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

final class AccountAPI: Sendable {
    // The only new writes are prepared assets and price requests. No job creation or payment.
    private static let base = "https://rig-api.shortcut-computerguy.workers.dev/api/native"
    private let transport: URLSession

    init(configuration: URLSessionConfiguration = .ephemeral) {
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 25
        configuration.timeoutIntervalForResource = 180
        transport = URLSession(configuration: configuration, delegate: NoAccountRedirects(), delegateQueue: nil)
    }

    deinit { transport.invalidateAndCancel() }

    fileprivate static func exchangeRequest(code: String, verifier: String) throws -> URLRequest {
        var request = URLRequest(url: URL(string: base + "/auth/exchange")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["code":code, "codeVerifier":verifier])
        return request
    }

    private func authorized(_ session: NativeSession, _ path: String) throws -> URLRequest {
        try session.validate()
        var request = URLRequest(url: URL(string: Self.base + path)!)
        request.setValue("Bearer " + session.accessToken, forHTTPHeaderField: "Authorization")
        return request
    }

    private func json<T: Decodable>(_ request: URLRequest) async throws -> T {
        let bytes = try await responseBody(request)
        return try JSONDecoder().decode(T.self, from: bytes)
    }

    func pricePost(_ session: NativeSession, to endpoint: PriceEndpoint, data: Data,
                   headers: [String: String]) async throws -> Data {
        try Task.checkCancellation()
        var request = try authorized(session, endpoint == .quote ? "/generation-quotes" : "/assets")
        request.httpMethod = "POST"
        request.timeoutInterval = endpoint == .quote ? 45 : 150
        for (name, value) in headers {
            guard ["Content-Type", "X-Rig-Asset-Kind", "X-Rig-Native-Body-Sha256", "X-Rig-Duration-Seconds",
                   "X-Rig-Keep-Sound"].contains(name) else { throw PricingIssue.failed }
            request.setValue(value, forHTTPHeaderField: name)
        }
        request.httpBody = data
        request.setValue(String(data.count), forHTTPHeaderField: "Content-Length")
        return try await responseBody(request, price: endpoint)
    }

    private func responseBody(_ request: URLRequest, price: PriceEndpoint? = nil) async throws -> Data {
        try Task.checkCancellation()
        let (bytes, response) = try await transport.bytes(for: request)
        defer { bytes.task.cancel() }
        guard let http = response as? HTTPURLResponse, http.url == request.url else { throw AccountIssue.failed }
        if http.statusCode == 401 { throw AccountIssue.expired }
        if price == nil {
            if http.statusCode == 429 { throw AccountIssue.rateLimited }
            guard http.statusCode == 200 else { throw AccountIssue.http(http.statusCode) }
        }
        guard http.mimeType == "application/json", http.expectedContentLength <= 512 * 1024 else { throw AccountIssue.failed }
        var body = Data()
        for try await byte in bytes {
            guard body.count < 512 * 1024 else { throw AccountIssue.failed }
            body.append(byte)
        }
        try Task.checkCancellation()
        if let price, http.statusCode != 201 {
            throw PricingIssue.response(status: http.statusCode, bytes: body, endpoint: price)
        }
        return body
    }

    func exchange(_ request: URLRequest) async throws -> NativeSession {
        guard request.url?.absoluteString == Self.base + "/auth/exchange",
              request.httpMethod == "POST" else { throw AccountIssue.invalidLink }
        let session: NativeSession = try await json(request)
        try session.validate()
        return session
    }

    func info(_ session: NativeSession) async throws -> AccountInfo {
        let info: AccountInfo = try await json(authorized(session, "/session"))
        try info.check(session)
        return info
    }

    func config(_ session: NativeSession) async throws -> VideoConfig {
        // /session alone reports the EUR ledger even for an owner.
        for path in ["/video-config?referencePair=1", "/video-config?promptEdit=1", "/video-config"] {
            do {
                let config: VideoConfig = try await json(authorized(session, path))
                guard config.mode == "live", config.owner || config.customer else { throw AccountIssue.failed }
                return config
            } catch AccountIssue.http(let status) where status == 400 || status == 404 {
                continue
            }
        }
        throw AccountIssue.failed
    }

    func balance(_ session: NativeSession, info: AccountInfo) async throws -> AccountBalance {
        try info.check(session)
        return try await balance(session, info: info, config: config(session))
    }

    func balance(_ session: NativeSession, info: AccountInfo, config: VideoConfig) async throws -> AccountBalance {
        try info.check(session)
        if config.customer && info.balanceCents >= 0 { return .credits(info.balanceCents / 250) }
        guard config.owner else { throw AccountIssue.failed }
        let wallet: OwnerBalance = try await json(authorized(session, "/provider-balance"))
        return try wallet.checked()
    }

    func recent(_ session: NativeSession) async throws -> RecentJobs {
        try await json(authorized(session, "/generations/recent"))
    }

    func movie(_ session: NativeSession, id: UUID) async throws -> AccountMovie {
        let request = try authorized(session, "/generations/" + id.uuidString.lowercased() + "/video")
        return try await AccountMovie.fetch(request, session: transport)
    }

    func revoke(_ session: NativeSession) async throws {
        struct Reply: Decodable { let signedOut: Bool }
        var request = try authorized(session, "/auth/logout")
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data("{}".utf8)
        let reply: Reply = try await json(request)
        guard reply.signedOut else { throw AccountIssue.signOut }
    }
}
