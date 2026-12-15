import Foundation
import XCTest
@testable import RIGStudio

// Session-local interception of every URL, including any accidental job request.
// The only success path here is a read of the owner's quote, never its approval.
private final class QuoteFixture: URLProtocol, @unchecked Sendable {
    static func session(_ marker: Character) -> NativeSession {
        NativeSession(accessToken: "rig_native_" + String(repeating: marker, count: 43),
                      userId: "u-aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb",
                      expiresAt: Int64(Date().addingTimeInterval(600).timeIntervalSince1970 * 1000),
                      tokenType: "Bearer", mode: "live", currency: "EUR")
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let header = { (name: String) in self.request.value(forHTTPHeaderField: name) }
        let base = "https://rig-api.shortcut-computerguy.workers.dev/api/native"
        guard let url = request.url, request.httpMethod == "POST",
              let marker = header("Authorization")?.last,
              header("Authorization") == "Bearer " + Self.session(marker).accessToken,
              header("Cookie") == nil, header("Origin") == nil else { return reject() }
        switch url.absoluteString {
        case base + "/assets":
            guard let kind = header("X-Rig-Asset-Kind"), ["image", "video"].contains(kind) else { return reject() }
            let video = kind == "video"
            // SHA-256 vectors for the exact prepared bytes "hello" (video) and "abc" (image).
            let hash = video ? "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
                             : "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
            guard header("Content-Type") == (video ? "video/mp4" : "image/jpeg"),
                  header("Content-Length") == (video ? "5" : "3"),
                  header("X-Rig-Native-Body-Sha256") == hash,
                  header("X-Rig-Duration-Seconds") == (video ? "5" : nil),
                  header("X-Rig-Keep-Sound") == (video ? "true" : nil),
                  header("X-Rig-Start-Seconds") == nil else { return reject() }
            if marker == "X" { return reply(url, 401, "{}") }
            if marker == "B" { return reply(url, 409, #"{"code":"media_preparation_busy"}"#) }
            if marker == "H" { return reply(url, 201, "<html/>", type: "text/html") }
            if marker == "P" { return reply(url, 201, #"{"id":"photo","status":"processing","kind":"image"}"#) }
            guard marker == "O" || marker == "D" else { return reject() }
            if !video { return reply(url, 201, #"{"id":"photo","status":"ready","kind":"image"}"#) }
            let id = marker == "D" ? "photo" : "clip"
            reply(url, 201, #"{"id":"\#(id)","status":"ready","kind":"video","durationSeconds":4.94}"#)
        case base + "/generation-quotes":
            guard marker == "O", header("Content-Type") == "application/json",
                  header("X-Rig-Asset-Kind") == nil, header("X-Rig-Native-Body-Sha256") == nil else { return reject() }
            let expires = Int64(Date().addingTimeInterval(120).timeIntervalSince1970 * 1000)
            reply(url, 201, #"{"id":"q","quality":"photo-standard","durationSeconds":4.94,"billedSeconds":5,"expiresAt":\#(expires),"funding":"owner-provider","providerCurrency":"USD","providerEstimateUsdMicros":350001}"#)
        default: reject()
        }
    }

    private func reject() {
        XCTFail("Unexpected request, headers or endpoint in quote-only flow")
        client?.urlProtocol(self, didFailWithError: URLError(.badURL))
    }

    private func reply(_ url: URL, _ code: Int, _ text: String, type: String = "application/json") {
        guard let response = HTTPURLResponse(url: url, statusCode: code, httpVersion: nil,
                                             headerFields: ["Content-Type": type]) else { return reject() }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class ServerQuoteTests: XCTestCase {
    private let api: AccountAPI = {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [QuoteFixture.self]
        return AccountAPI(configuration: config)
    }()
    private let input = Request(photo: URL(fileURLWithPath: "/sample.jpg"),
                                clip: Clip(url: URL(fileURLWithPath: "/sample.mp4"), start: 0.3, length: 5),
                                quality: .standard, samplePair: false)
    private let media = QuoteMedia(photo: Data("abc".utf8), video: Data("hello".utf8), face: nil)
    private let now = Date(timeIntervalSince1970: 1000)

    private func config(owner: Bool = false, overrides: [String: Any] = [:]) throws -> VideoConfig {
        var item: [String: Any] = ["maxDurationSeconds": 9]
        var fields: [String: Any] = [
            "mode": "live", "enabled": true, "nativeSecurityReady": true,
            "qualities": ["photo-standard", "standard", "pro"], "funding": owner ? "owner-provider" : "credits"
        ]
        if owner { fields["providerCurrency"] = "USD" }
        else {
            fields["currency"] = "EUR"
            item["currency"] = "EUR"
            item["priceCents"] = 250
        }
        fields["fixedProducts"] = ["photo-standard": item]
        fields.merge(overrides) { _, value in value }
        return try JSONDecoder().decode(VideoConfig.self, from: JSONSerialization.data(withJSONObject: fields))
    }

    func testOnlyMatchingLiveEnabledProductsAreOffered() throws {
        XCTAssertEqual(try config().offered, [.standard])
        XCTAssertEqual(try config(owner: true).offered, [.standard])
        let invalid: [[String: Any]] = [
            ["enabled": false], ["mode": "test"], ["nativeSecurityReady": false], ["nativeSecurityReady": NSNull()],
            ["qualities": ["standard", "pro"]], ["fixedProducts": NSNull()], ["currency": "USD"],
            ["fixedProducts": ["photo-standard": ["priceCents": 500, "currency": "EUR", "maxDurationSeconds": 9]]],
            ["fixedProducts": ["photo-standard": ["priceCents": 250, "currency": "EUR", "maxDurationSeconds": 10]]]
        ]
        for change in invalid { XCTAssertTrue(try config(overrides: change).offered.isEmpty) }
    }

    func testRejectsFrozenUnderfundedAndUnsettledAccounts() throws {
        let customer = try config()
        let info = AccountInfo(userId: QuoteFixture.session("O").userId, balanceCents: 250,
                               frozen: false, currency: "EUR", mode: "live")
        func jobs(_ extra: String) throws -> RecentJobs {
            let text = #"{"job":{"id":"aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb",\#(extra)}}"#
            return try JSONDecoder().decode(RecentJobs.self, from: Data(text.utf8))
        }
        let settled = try jobs(#""state":"failed","refundConfirmed":true"#)
        try customer.check(.standard, info: info, jobs: settled)
        try customer.check(.standard, info: info, jobs: jobs(#""state":"failed","finalizationConfirmed":true"#))
        for state in ["queued", "failed", "unknown"] {
            XCTAssertThrowsError(try customer.check(.standard, info: info, jobs: jobs(#""state":"\#(state)""#))) {
                XCTAssertEqual($0 as? PricingIssue, .active)
            }
        }
        let frozen = AccountInfo(userId: info.userId, balanceCents: 250, frozen: true, currency: "EUR", mode: "live")
        let low = AccountInfo(userId: info.userId, balanceCents: 249, frozen: false, currency: "EUR", mode: "live")
        XCTAssertThrowsError(try customer.check(.standard, info: frozen, jobs: settled)) { XCTAssertEqual($0 as? PricingIssue, .frozen) }
        XCTAssertThrowsError(try customer.check(.standard, info: low, jobs: settled)) { XCTAssertEqual($0 as? PricingIssue, .insufficient) }
        XCTAssertThrowsError(try customer.check(.swap, info: info, jobs: settled)) { XCTAssertEqual($0 as? PricingIssue, .unavailable) }
        try config(owner: true).check(.standard, info: low, jobs: settled)
    }

    private func customerQuote(_ quality: Quality = .standard, changes: [String: Any] = [:]) throws -> ServerQuote {
        // The native credit response normally omits funding.
        var body: [String: Any] = [
            "id": "q", "durationSeconds": 4.94, "quality": quality.productID, "billedSeconds": 5,
            "expiresAt": 1060000, "currency": "EUR", "priceCents": quality == .standard ? 250 : 500
        ]
        if quality == .swap {
            body["transferPolicy"] = "fal-temporary-links-v1"
            body["transferConsentRequired"] = true
        }
        body.merge(changes) { _, value in value }
        return try ServerQuote(bytes: JSONSerialization.data(withJSONObject: body), quality: quality, measured: 4.94, now: now)
    }

    func testFixedCreditPricesAndExpiryBothOnReceiptAndAtDisplay() throws {
        let quote = try customerQuote()
        XCTAssertEqual(quote.price, .videos(1))
        XCTAssertEqual(try customerQuote(.pro).price, .videos(2))
        XCTAssertEqual(try customerQuote(.swap).price, .videos(2))
        try quote.validate(for: config(), now: now)
        XCTAssertThrowsError(try quote.validate(for: config(owner: true), now: now)) { XCTAssertEqual($0 as? PricingIssue, .changed) }
        XCTAssertThrowsError(try customerQuote(changes: ["expiresAt": 1000000])) { XCTAssertEqual($0 as? PricingIssue, .expired) }
        XCTAssertThrowsError(try quote.validate(for: config(), now: quote.expires)) { XCTAssertEqual($0 as? PricingIssue, .expired) }
    }

    func testRefreshRequiresTheSameProductEvenWhenTwoPricesMatch() throws {
        let photo = try customerQuote(.pro)
        let swap = try customerQuote(.swap)
        XCTAssertEqual(photo.price, swap.price)
        let swapOnly = try config(overrides: [
            "qualities": ["video-swap"],
            "fixedProducts": ["video-swap": ["priceCents": 500, "currency": "EUR", "maxDurationSeconds": 10]]
        ])
        try swap.validate(for: swapOnly, now: now)
        XCTAssertThrowsError(try photo.validate(for: swapOnly, now: now)) {
            XCTAssertEqual($0 as? PricingIssue, .unavailable)
        }
        XCTAssertThrowsError(try customerQuote().validate(for: config(overrides: ["enabled": false]), now: now))
    }

    func testRejectsWrongFundingProductDurationAndTransferPolicy() {
        let invalid: [[String: Any]] = [
            ["quality": "photo-pro"], ["durationSeconds": 5], ["billedSeconds": 6], ["priceCents": 251],
            ["funding": "owner-provider"], ["providerEstimateUsdMicros": 200000], ["currency": "USD"],
            ["transferPolicy": "fal-temporary-links-v1"], ["workflowVersion": "rig-workflow-v2"], ["id": "../q"]
        ]
        for change in invalid { XCTAssertThrowsError(try customerQuote(changes: change)) }
        XCTAssertThrowsError(try customerQuote(.swap, changes: ["transferPolicy": "unknown"]))
        XCTAssertThrowsError(try customerQuote(.swap, changes: ["transferConsentRequired": false]))
    }

    func testVerifiedDurationIncludesSpecialThreeSecondBoundary() {
        for (requested, measured) in [(3, 3.08), (3, 2.99), (3, 3.11), (8, 7.94), (8, 8.01), (8, 7.89)] {
            let clip = PreparedAsset(id: "clip", status: "ready", kind: "video", durationSeconds: measured)
            if measured == 3.08 || measured == 7.94 { XCTAssertNoThrow(try clip.validate(duration: requested)) }
            else { XCTAssertThrowsError(try clip.validate(duration: requested)) }
        }
    }

    func testOwnerUploadThroughNativeQuoteOnlyTransport() async throws {
        let quote = try await api.quote(QuoteFixture.session("O"), input: input, media: media)
        XCTAssertEqual(quote.price, .dollars(micros: 350001))
        try quote.validate(for: config(owner: true))
        XCTAssertThrowsError(try quote.validate(for: config())) { XCTAssertEqual($0 as? PricingIssue, .changed) }
    }

    func testTransportStopsOnDenialUnexpectedMediaOrDuplicateAsset() async {
        let cases: [(Character, PricingIssue)] = [("B", .busy), ("P", .failed), ("D", .changed)]
        for (marker, expected) in cases {
            do {
                _ = try await api.quote(QuoteFixture.session(marker), input: input, media: media)
                XCTFail("Quote accepted after asset rejection")
            } catch { XCTAssertEqual(error as? PricingIssue, expected) }
        }
        let other: [(Character, AccountIssue)] = [("X", .expired), ("H", .failed)]
        for (marker, expected) in other {
            do {
                _ = try await api.quote(QuoteFixture.session(marker), input: input, media: media)
                XCTFail("Invalid session or non-JSON response accepted")
            } catch { XCTAssertEqual(error as? AccountIssue, expected) }
        }
    }

    func testInvalidMediaOrExtraHeadersCannotReachTransport() async {
        let session = QuoteFixture.session("N")
        for bytes in [Data(), Data(repeating: 1, count: 16 * 1024 * 1024 + 1)] {
            do {
                _ = try await api.quote(session, input: input, media: QuoteMedia(photo: media.photo, video: bytes, face: nil))
                XCTFail("Invalid clip reached the network")
            } catch { XCTAssertEqual(error as? PricingIssue, .tooLarge) }
        }
        do {
            _ = try await api.pricePost(session, to: .image, data: media.photo, headers: ["Origin": "https://example.invalid"])
            XCTFail("Unexpected header accepted")
        } catch { XCTAssertEqual(error as? PricingIssue, .failed) }
    }

    func testPreparationFailuresIdentifyTheFileWithoutShowingPrivateText() {
        let detail = Data(#"{"error":"private URL, provider output"}"#.utf8)
        XCTAssertEqual(PricingIssue.response(status: 503, bytes: detail, endpoint: .image), .photoUpload)
        XCTAssertEqual(PricingIssue.response(status: 503, bytes: detail, endpoint: .video), .clipUpload)
        let timing = Data(#"{"error":"De tijdinformatie van de verwerkte video komt niet overeen."}"#.utf8)
        XCTAssertEqual(PricingIssue.response(status: 503, bytes: timing, endpoint: .video), .timing)
    }

    func testSafeDenialsDistinguishPreparationQuotasAndKnownVideoErrors() {
        let cases: [(Int, String, PricingIssue)] = [
            (429, #"{"error":"De daglimiet voor bestandsvoorbereiding is bereikt."}"#, .daily),
            (429, #"{"error":"De ruimte voor bestandsvoorbereiding bij je tegoed is opgebruikt."}"#, .allowance),
            (429, "{}", .limited), (402, "{}", .insufficient), (403, "{}", .frozen), (408, "{}", .timeout),
            (413, "{}", .tooLarge), (409, #"{"code":"generation_capacity"}"#, .capacity),
            (400, #"{"code":"provider_limit_exceeded"}"#, .capacity), (400, #"{"code":"fixed_duration"}"#, .clip),
            (400, #"{"code":"subject_rejected"}"#, .subject), (409, #"{"code":"quote_unavailable"}"#, .changed),
            (503, #"{"error":"private URL, provider output"}"#, .failed)
        ]
        for (status, body, expected) in cases {
            XCTAssertEqual(PricingIssue.response(status: status, bytes: Data(body.utf8), endpoint: .quote), expected)
        }
    }
}
