import Foundation
import XCTest
@testable import RIGStudio

// Let the real app read, crop and encode the bundled pair. All HTTP is intercepted.
private final class UploadFlowFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let user = "u-aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb"
        let expiry = Int64(Date().addingTimeInterval(600).timeIntervalSince1970 * 1000)
        let token = "rig_native_" + String(repeating: "A", count: 43)
        let text: String
        var status = 200
        switch (request.httpMethod, url.path) {
        case ("POST", "/api/native/auth/exchange"):
            text = #"{"accessToken":"\#(token)","userId":"\#(user)","expiresAt":\#(expiry),"currency":"EUR","tokenType":"Bearer","mode":"live"}"#
        case ("GET", "/api/native/session"):
            text = #"{"userId":"\#(user)","currency":"EUR","mode":"live","balanceCents":500,"frozen":false}"#
        case ("GET", "/api/native/video-config"):
            text = """
            {"mode":"live","currency":"EUR","enabled":true,"nativeSecurityReady":true,"funding":"credits",
             "qualities":["photo-standard","photo-pro","video-swap"],"fixedProducts":{
             "photo-standard":{"priceCents":250,"currency":"EUR","maxDurationSeconds":9},
             "photo-pro":{"priceCents":500,"currency":"EUR","maxDurationSeconds":10},
             "video-swap":{"priceCents":500,"currency":"EUR","maxDurationSeconds":10}}}
            """
        case ("GET", "/api/native/generations/recent"):
            text = #"{"job":{"id":"aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb","state":"failed","failureCode":"provider_timeout","refundConfirmed":true}}"#
        case ("POST", "/api/native/assets"):
            status = 201
            let video = request.value(forHTTPHeaderField: "X-Rig-Asset-Kind") == "video"
            XCTAssertGreaterThan(Int(request.value(forHTTPHeaderField: "Content-Length") ?? "") ?? 0, 1000)
            XCTAssertEqual(request.value(forHTTPHeaderField: "X-Rig-Duration-Seconds"), video ? "8" : nil)
            text = video ? #"{"id":"vid","kind":"video","status":"ready","durationSeconds":7.95}"#
                         : #"{"id":"pic","kind":"image","status":"ready"}"#
        case ("POST", "/api/native/generation-quotes"):
            status = 201
            text = #"{"id":"q","priceCents":250,"currency":"EUR","quality":"photo-standard","durationSeconds":7.95,"billedSeconds":8,"expiresAt":\#(expiry-480000)}"#
        case ("POST", "/api/native/auth/logout"):
            text = #"{"signedOut":true}"#
        default:
            XCTFail("No other endpoint is allowed")
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        let http = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil,
                                   headerFields: ["Content-Type":"application/json"])!
        client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class UploadFlowTests: XCTestCase {
    @MainActor private func signedIn() async throws -> AccountModel {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [UploadFlowFixture.self]
        let account = AccountModel(api: AccountAPI(configuration: config))
        let start = try XCTUnwrap(account.begin())
        let query = URLComponents(url: start, resolvingAgainstBaseURL: false)?.queryItems
        let state = try XCTUnwrap(query?.first { $0.name == "state" }?.value)
        let code = String(repeating: "_", count: 43)
        await account.connect(link: "https://\(NativeLogin.host)\(NativeLogin.callbackPath)?code=\(code)&state=\(state)")
        XCTAssertEqual(account.config?.offered, [.standard, .pro, .swap])
        for quality in Quality.allCases { XCTAssertTrue(account.showsVideoCost(quality)) }
        return account
    }

    @MainActor func testRealSampleThroughLocalTransportStopsAtOnePrice() async throws {
        let account = try await signedIn()
        let previous = try XCTUnwrap(account.recent?.list.first)
        XCTAssertEqual(previous.failureCode, "provider_timeout")
        XCTAssertEqual(previous.refundConfirmed, true)
        XCTAssertTrue(previous.terminal)
        XCTAssertFalse(previous.playable)
        XCTAssertEqual(account.balance, .credits(2))
        let studio = Studio()
        await studio.useSamples()
        studio.advance()
        studio.reviewForUpload()
        XCTAssertEqual(studio.liveRequest?.clip.length, 8)
        XCTAssertNil(studio.quote)
        account.requestPrice(in: studio)
        XCTAssertNil(account.stage)
        studio.toggleConsent()
        studio.advance()
        XCTAssertEqual(studio.page, .confirm)
        account.requestPrice(in: studio)
        XCTAssertFalse(studio.consent)
        XCTAssertEqual(account.stage, .preparing)
        account.requestPrice(in: studio)
        let deadline = Date().addingTimeInterval(60)
        while account.stage != nil && Date() < deadline {
            try await Task.sleep(for: .milliseconds(50))
        }
        XCTAssertNil(account.pricingIssue)
        let quote = try XCTUnwrap(account.serverQuote)
        XCTAssertEqual(quote.price, .videos(1))
        XCTAssertEqual(account.balance, .credits(2))
        XCTAssertEqual(studio.page, .confirm)
        XCTAssertFalse(studio.canContinue)
        XCTAssertNil(studio.output)
        // Opening Account auto-refreshes even if the user only checks the balance.
        let reference = try XCTUnwrap(account.reference)
        await account.refresh()
        XCTAssertEqual(account.reference, reference)
        XCTAssertEqual(account.serverQuote, quote)
        XCTAssertNil(account.pricingIssue)
        XCTAssertNil(account.stage)
        XCTAssertFalse(studio.consent)
        account.checkExpiry(now: quote.expires)
        XCTAssertNil(account.serverQuote)
        XCTAssertEqual(account.pricingIssue, .expired)
        account.requestPrice(in: studio)
        XCTAssertNil(account.stage)
        studio.back()
        XCTAssertNil(studio.liveRequest)
    }

    @MainActor func testSignOutCancelsPendingPreparationAndDiscardsConsent() async throws {
        let account = try await signedIn()
        let studio = Studio()
        await studio.useSamples()
        studio.advance()
        studio.reviewForUpload()
        studio.toggleConsent()
        account.requestPrice(in: studio)
        await account.signOut()
        XCTAssertFalse(studio.consent)
        XCTAssertNil(account.serverQuote)
        XCTAssertNil(account.stage)
        XCTAssertNil(account.config)
        XCTAssertFalse(account.connected)
        XCTAssertTrue(account.showsVideoCost(.swap))
    }
}
