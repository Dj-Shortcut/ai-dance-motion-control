import AuthenticationServices
import Foundation
import XCTest
import CoreTransferable
@testable import RIGStudio

// A private, per-session transport. Intercept every request, even an unexpected one.
// The synthetic bearer suffix selects the reply without any shared mutable state.
private final class AccountFixture: URLProtocol, @unchecked Sendable {
    static let base = "https://rig-api.shortcut-computerguy.workers.dev/api/native"
    static let user = "u-aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb"
    static let job = "12345678-9abc-4def-8123-456789abcdef"

    static func token(_ marker: Character) -> String {
        "rig_native_" + String(repeating: marker, count: 43)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, url.absoluteString.hasPrefix(Self.base + "/"),
              request.value(forHTTPHeaderField: "Cookie") == nil,
              request.value(forHTTPHeaderField: "Origin") == nil else {
            reject()
            return
        }
        let path = String(url.absoluteString.dropFirst(Self.base.count))
        let auth = request.value(forHTTPHeaderField: "Authorization")
        let expiry = Int64(Date().timeIntervalSince1970) * 1000 + 60_000
        if path == "/auth/exchange", request.httpMethod == "POST", auth == nil {
            reply(#"{"accessToken":"\#(Self.token("A"))","userId":"\#(Self.user)","expiresAt":\#(expiry),"currency":"EUR","tokenType":"Bearer","mode":"live"}"#)
            return
        }
        guard let marker = auth?.last, auth == "Bearer " + Self.token(marker) else {
            reject()
            return
        }
        if path == "/auth/logout", request.httpMethod == "POST" {
            reply(#"{"signedOut":true}"#)
            return
        }
        guard request.httpMethod == "GET" else { reject(); return }
        switch path {
        case "/session":
            if marker == "X" { reply("{}", 401); return }
            if marker == "H" { reply("{}", 200, "text/html"); return }
            let user = marker == "M" ? "u-" + Self.job : Self.user
            reply(#"{"userId":"\#(user)","currency":"EUR","mode":"live","balanceCents":749,"frozen":false}"#)
        case "/video-config?referencePair=1", "/video-config?promptEdit=1", "/video-config":
            if marker == "L", path != "/video-config" { reply("{}", 404); return }
            if marker == "C" || marker == "L" {
                reply(#"{"mode":"live","funding":"credits","currency":"EUR"}"#)
            } else {
                reply(#"{"mode":"live","funding":"owner-provider","providerCurrency":"USD"}"#)
            }
        case "/provider-balance":
            if marker == "B" { reply("{}", 503); return }
            if marker == "R" { reply("{}", 429); return }
            guard marker == "A" else { reject(); return }
            reply(#"{"availableUsdMicros":27469999,"fetchedAt":\#(expiry - 60_000),"expiresAt":\#(expiry),"currency":"USD"}"#)
        case "/generations/" + Self.job + "/video":
            guard marker == "A", let data = try? Data(contentsOf: LocalFile.sample("Beweging", "mp4").url),
                  let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil,
                    headerFields: ["Content-Type":"video/mp4","Content-Length":String(data.count)]) else {
                reject()
                return
            }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        case "/generations/recent":
            reply(#"{"job":{"id":"\#(Self.job)","state":"completed","videoPath":"/api/generations/\#(Self.job)/video"}}"#)
        default:
            reject()
        }
    }

    private func reject() {
        XCTFail("Unexpected RIG endpoint, method or headers")
        client?.urlProtocol(self, didFailWithError: URLError(.badURL))
    }

    private func reply(_ text: String, _ status: Int = 200, _ type: String = "application/json") {
        guard let url = request.url, let response = HTTPURLResponse(url: url, statusCode: status,
            httpVersion: nil, headerFields: ["Content-Type": type]) else { reject(); return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class AccountAPITests: XCTestCase {
    private let code = String(repeating: "_", count: 43)
    private let callback = "https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/native/callback"
    private let api: AccountAPI = {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AccountFixture.self]
        return AccountAPI(configuration: config)
    }()

    private func session(_ marker: Character, seconds: Int64 = 3600, mode: String = "live",
                         user: String = AccountFixture.user, currency: String = "EUR") -> NativeSession {
        NativeSession(accessToken: AccountFixture.token(marker), userId: user,
                      expiresAt: (Int64(Date().timeIntervalSince1970) + seconds) * 1000,
                      tokenType: "Bearer", mode: mode, currency: currency)
    }

    func testPasteSupportsURLAndTextFromBrowser() async throws {
        let login = NativeLogin()
        let raw = callback + "?code=" + code + "&state=" + login.state
        let url = try XCTUnwrap(URL(string: raw))
        for provider in [NSItemProvider(object: url as NSURL), NSItemProvider(object: raw as NSString)] {
            let item: ReturnLink = try await withCheckedThrowingContinuation { continuation in
                _ = provider.loadTransferable(type: ReturnLink.self) { continuation.resume(with: $0) }
            }
            XCTAssertNoThrow(try login.consumeLink(item.value))
        }
    }

    func testPKCEAndSinglePurposeExchangeRequest() throws {
        // RFC 7636, appendix B.
        XCTAssertEqual(NativeLogin.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
                       "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
        let login = NativeLogin()
        XCTAssertTrue(NativeLogin.validNonce(login.state))
        XCTAssertNotEqual(login.state, NativeLogin().state)
        let request = try login.consumeLink(" \(callback)?state=\(login.state)&code=\(code)\n")
        XCTAssertEqual(request.url?.absoluteString, AccountFixture.base + "/auth/exchange")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let fields = try JSONDecoder().decode([String:String].self, from: XCTUnwrap(request.httpBody))
        XCTAssertEqual(fields.keys.sorted(), ["code", "codeVerifier"])
        XCTAssertEqual(fields["code"], code)
        let verifier = try XCTUnwrap(fields["codeVerifier"])
        XCTAssertTrue(NativeLogin.validNonce(verifier))
        XCTAssertNotEqual(verifier, login.state)
        XCTAssertEqual(login.signIn.absoluteString,
            "https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/native/signin?flow=app-link-v1&challenge=\(NativeLogin.challenge(verifier))&state=\(login.state)")
    }

    func testRejectsForeignOrMalformedLinksAndStaleTransactions() {
        let login = NativeLogin()
        let suffix = "?code=\(code)&state=\(login.state)"
        let good = callback + suffix
        for bad in [
            good.replacingOccurrences(of: "https://", with: "http://"),
            good.replacingOccurrences(of: ".site/", with: ".site.example.org/"),
            good.replacingOccurrences(of: ".site/", with: ".site@other.invalid/"),
            good.replacingOccurrences(of: ".site/", with: ".site:443/"),
            callback + "/" + suffix, good + "#fragment", good + "&code=" + code, good + "&",
            good + "&state=" + login.state, callback + "?code=" + code,
            good.replacingOccurrences(of: login.state, with: NativeLogin().state),
            good.replacingOccurrences(of: code, with: String(code.dropLast())),
            good.replacingOccurrences(of: code, with: String(code.dropLast()) + "+")
        ] {
            XCTAssertThrowsError(try login.consumeLink(bad)) { XCTAssertEqual($0 as? AccountIssue, .invalidLink) }
        }
        for age in [-1.0, 901.0] {
            XCTAssertThrowsError(try login.consumeLink(good, now: login.created.addingTimeInterval(age))) {
                XCTAssertEqual($0 as? AccountIssue, .timedOut)
            }
        }
    }

    func testSessionFormatLifetimeAndAccountBinding() throws {
        let valid = session("A")
        try valid.validate()
        XCTAssertEqual(valid.reference, "RIG-AAAAAAAA-1111-2222-3333-BBBBBBBBBBBB")
        for invalid in [session("A", seconds: -1), session("A", seconds: 32 * 86400),
                        session("+"), session("A", mode: "test"), session("A", user: "u-invalid"),
                        session("A", currency: "USD")] {
            XCTAssertThrowsError(try invalid.validate()) { XCTAssertEqual($0 as? AccountIssue, .expired) }
        }
        let other = AccountInfo(userId: "u-" + AccountFixture.job, balanceCents: 500,
                                frozen: false, currency: "EUR", mode: "live")
        XCTAssertThrowsError(try other.check(valid)) { XCTAssertEqual($0 as? AccountIssue, .expired) }
    }

    func testOwnerLoginShowsFreshUSDAndLatestPlayableJob() async throws {
        let login = NativeLogin()
        let request = try login.consumeLink("\(callback)?code=\(code)&state=\(login.state)")
        let token = try await api.exchange(request)
        let info = try await api.info(token)
        let balance = try await api.balance(token, info: info)
        guard case let .owner(cents, until) = balance else { return XCTFail("Expected provider balance") }
        XCTAssertEqual(cents, 2746)
        XCTAssertGreaterThan(until, Date())
        let latest = try await api.recent(token)
        XCTAssertTrue(latest.single)
        XCTAssertEqual(latest.list.count, 1)
        XCTAssertTrue(try XCTUnwrap(latest.list.first).playable)
        try await api.revoke(token)
    }

    func testCustomerGetsWholeVideosIncludingLegacyConfig() async throws {
        for marker: Character in ["C", "L"] {
            let token = session(marker)
            let info = try await api.info(token)
            let balance = try await api.balance(token, info: info)
            XCTAssertEqual(balance, .credits(2))
        }
    }

    func testProviderFailureNeverFallsBackToCustomerBalance() async throws {
        let cases: [(Character, AccountIssue)] = [("B", .http(503)), ("R", .rateLimited)]
        for (marker, expected) in cases {
            let token = session(marker)
            let info = try await api.info(token)
            do {
                _ = try await api.balance(token, info: info)
                XCTFail("Displayed a balance despite a provider error")
            } catch { XCTAssertEqual(error as? AccountIssue, expected) }
        }
    }

    func testRejectsUnauthorizedMismatchedAndNonJSONReplies() async {
        let cases: [(Character, AccountIssue)] = [("X", .expired), ("M", .expired), ("H", .failed)]
        for (marker, expected) in cases {
            do {
                _ = try await api.info(session(marker))
                XCTFail("Accepted invalid session response")
            } catch { XCTAssertEqual(error as? AccountIssue, expected) }
        }
    }

    func testExpiredWrongCurrencyAndInvalidOwnerAmounts() {
        let now = Date(timeIntervalSince1970: 1000)
        for wallet in [
            OwnerBalance(availableUsdMicros: 10, fetchedAt: 940000, expiresAt: 1000000, currency: "USD"),
            OwnerBalance(availableUsdMicros: 10, fetchedAt: 990000, expiresAt: 1050001, currency: "USD"),
            OwnerBalance(availableUsdMicros: -1, fetchedAt: 990000, expiresAt: 1020000, currency: "USD"),
            OwnerBalance(availableUsdMicros: 10, fetchedAt: 990000, expiresAt: 1020000, currency: "EUR")
        ] {
            XCTAssertThrowsError(try wallet.checked(now: now)) { XCTAssertEqual($0 as? AccountIssue, .failed) }
        }
    }

    func testJobsRequireValidIDAndMatchingCompletedPath() throws {
        func recent(_ data: String) throws -> RecentJobs {
            try JSONDecoder().decode(RecentJobs.self, from: Data(data.utf8))
        }
        let id = AccountFixture.job
        let parsed = try AccountJob.parseID(" \(id.uppercased()) ")
        XCTAssertEqual(parsed.uuidString.lowercased(), id)
        XCTAssertTrue(try recent(#"{"job":{"id":"\#(id)","state":"completed"}}"#).list.first?.playable == true)
        XCTAssertTrue(try recent(#"{"job":{"id":"\#(id)","state":"completed","videoPath":"/api/native/generations/\#(id)/video"}}"#).list.first?.playable == true)
        XCTAssertThrowsError(try AccountJob.parseID(id + "/video"))
        XCTAssertTrue(try recent(#"{"job":null}"#).list.isEmpty)
        let failed = #"{"id":"\#(id)","state":"failed","failureCode":"provider_subject_not_detected","refundConfirmed":true}"#
        let one = try recent(#"{"job":\#(failed)}"#)
        XCTAssertEqual(one.list.first?.failureCode, "provider_subject_not_detected")
        XCTAssertEqual(one.list.first?.refundConfirmed, true)
        XCTAssertThrowsError(try recent(#"{"jobs":[\#(failed),\#(failed)]}"#))
        XCTAssertThrowsError(try recent("{}"))
        XCTAssertThrowsError(try recent(#"{"job":{"id":"bad","state":"completed"}}"#))
        for (state, path) in [("queued", "/api/generations/\(id)/video"),
                              ("completed", "/api/generations/" + UUID().uuidString.lowercased() + "/video"),
                              ("completed", "https://other.invalid/video")] {
            let jobs = try recent(#"{"generations":[{"id":"\#(id)","state":"\#(state)","videoPath":"\#(path)"}]}"#)
            XCTAssertFalse(jobs.single)
            XCTAssertFalse(try XCTUnwrap(jobs.list.first).playable)
        }
    }

    @MainActor
    func testOnlyLatestAttemptCanConnectAndSignOutClearsPrivateState() async throws {
        let model = AccountModel(api: api)
        func next() throws -> String {
            let start = try XCTUnwrap(model.begin())
            let query = URLComponents(url: start, resolvingAgainstBaseURL: false)?.queryItems
            let state = try XCTUnwrap(query?.first { $0.name == "state" }?.value)
            return callback + "?code=" + code + "&state=" + state
        }
        let old = try next()
        model.cancelLogin()
        let current = try next()
        await model.connect(link: old)
        XCTAssertEqual(model.issue, .invalidLink)
        XCTAssertTrue(model.pending)
        XCTAssertNil(model.reference)
        await model.connect(link: current)
        XCTAssertTrue(model.connected)
        XCTAssertFalse(model.pending)
        XCTAssertNil(model.issue)
        XCTAssertEqual(model.reference, "RIG-AAAAAAAA-1111-2222-3333-BBBBBBBBBBBB")
        XCTAssertTrue(model.recent?.list.first?.playable == true)
        XCTAssertNotNil(model.balance)
        XCTAssertNil(model.begin())
        model.watch(AccountFixture.job)
        for _ in 0..<600 where model.fetchingMovie {
            try await Task.sleep(for: .milliseconds(20))
        }
        let movieURL = try XCTUnwrap(model.movie?.url)
        XCTAssertTrue(FileManager.default.fileExists(atPath: movieURL.path))
        model.stopMovie()
        XCTAssertNil(model.movie)
        XCTAssertNil(model.movieID)
        model.watch("../../../wrong")
        XCTAssertEqual(model.issue, .invalidID)
        await model.refresh()
        XCTAssertNil(model.issue)
        await model.signOut()
        XCTAssertNil(model.balance)
        XCTAssertNil(model.reference)
        XCTAssertNil(model.recent)
        XCTAssertFalse(model.connected)
        await model.connect(link: current)
        XCTAssertFalse(model.connected)
        let another = try next()
        await model.connect(link: another)
        model.checkExpiry(now: Date().addingTimeInterval(3600))
        XCTAssertEqual(model.issue, .expired)
        XCTAssertNil(model.recent)
        XCTAssertNil(model.reference)
        XCTAssertNil(model.balance)
    }

    private func returnURL(for start: URL) throws -> URL {
        let query = URLComponents(url: start, resolvingAgainstBaseURL: false)?.queryItems
        let state = try XCTUnwrap(query?.first { $0.name == "state" }?.value)
        return try XCTUnwrap(URL(string: callback + "?code=" + code + "&state=" + state))
    }

    @MainActor
    func testHTTPSReturnLoadsOnlyTheMatchingAccountAndVideo() async throws {
        let model = AccountModel(api: api)
        let start = try XCTUnwrap(model.begin(automatic: true))
        XCTAssertTrue(model.waitingForBrowser)
        XCTAssertNil(model.begin())
        let url = try returnURL(for: start)
        XCTAssertEqual(url.host, NativeLogin.host)
        XCTAssertEqual(url.path, NativeLogin.callbackPath)
        await model.connect(link: url.absoluteString)
        XCTAssertFalse(model.connected, "Manual input cannot race the browser")
        await model.finishBrowser(for: start, callback: url)
        XCTAssertTrue(model.connected)
        XCTAssertFalse(model.waitingForBrowser)
        XCTAssertFalse(model.pending)
        XCTAssertEqual(model.reference, "RIG-AAAAAAAA-1111-2222-3333-BBBBBBBBBBBB")
        XCTAssertNotNil(model.balance)
        XCTAssertTrue(model.recent?.list.first?.playable == true)
        await model.signOut()
        await model.finishBrowser(for: start, callback: url)
        XCTAssertFalse(model.connected)
        XCTAssertNil(model.reference)
    }

    @MainActor
    func testRefusedDomainIsVisibleAndDoesNotLockOutManualSignIn() async throws {
        let model = AccountModel(api: api)
        let code = ASWebAuthenticationSessionError.Code.canceledLogin.rawValue
        let cancel = NSError(domain: ASWebAuthenticationSessionErrorDomain, code: code)
        let refusal = NSError(domain: cancel.domain, code: code,
                              userInfo: [NSLocalizedFailureReasonErrorKey: "Fixture association failure"])
        XCTAssertFalse(AccountModel.browserFailed(cancel))
        XCTAssertTrue(AccountModel.browserFailed(refusal))
        XCTAssertTrue(AccountModel.browserFailed(URLError(.cannotConnectToHost)))
        let start = try XCTUnwrap(model.begin(automatic: true))
        await model.finishBrowser(for: start, callback: nil, failed: AccountModel.browserFailed(refusal))
        XCTAssertEqual(model.issue, .browser)
        XCTAssertFalse(model.pending)
        XCTAssertFalse(model.connected)
        let manual = try XCTUnwrap(model.begin())
        XCTAssertNil(model.issue)
        await model.connect(link: try returnURL(for: manual).absoluteString)
        XCTAssertTrue(model.connected)
    }

    @MainActor
    func testCancelledBrowserCannotAffectRetryOrManualFallback() async throws {
        let model = AccountModel(api: api)
        let old = try XCTUnwrap(model.begin(automatic: true))
        await model.finishBrowser(for: old, callback: nil)
        XCTAssertNil(model.issue)
        XCTAssertFalse(model.pending)
        let start = try XCTUnwrap(model.begin(automatic: true))
        await model.finishBrowser(for: old, callback: nil, failed: true)
        await model.finishBrowser(for: old, callback: try returnURL(for: old))
        XCTAssertTrue(model.waitingForBrowser)
        XCTAssertNil(model.issue)
        await model.finishBrowser(for: start, callback: nil, failed: true)
        XCTAssertEqual(model.issue, .browser)
        XCTAssertFalse(model.waitingForBrowser)
        let manual = try XCTUnwrap(model.begin())
        await model.finishBrowser(for: start, callback: try returnURL(for: start))
        XCTAssertTrue(model.pending)
        await model.connect(link: try returnURL(for: manual).absoluteString)
        XCTAssertTrue(model.connected)
        XCTAssertNil(model.issue)
    }

    @MainActor
    func testDelayedBrowserLaunchErrorOnlyCancelsItsOwnManualLogin() throws {
        let model = AccountModel(api: api)
        let first = try XCTUnwrap(model.begin())
        model.cancelLogin()
        let automatic = try XCTUnwrap(model.begin(automatic: true))
        model.manualBrowserFailed(for: first)
        model.manualBrowserFailed(for: automatic)
        XCTAssertTrue(model.waitingForBrowser)
        XCTAssertNil(model.issue)
        model.cancelLogin()
        let latest = try XCTUnwrap(model.begin())
        model.manualBrowserFailed(for: first)
        XCTAssertTrue(model.pending)
        model.manualBrowserFailed(for: latest)
        XCTAssertFalse(model.pending)
        XCTAssertEqual(model.issue, .browser)
    }

    @MainActor
    func testBrowserRejectsWrongDomainStateAndExpiredRequestBeforeExchange() async throws {
        let model = AccountModel(api: api)
        let start = try XCTUnwrap(model.begin(automatic: true))
        let otherSite = try XCTUnwrap(URL(string: try returnURL(for: start).absoluteString
            .replacingOccurrences(of: NativeLogin.host, with: "invalid.example")))
        await model.finishBrowser(for: start, callback: otherSite)
        XCTAssertEqual(model.issue, .invalidReturn)
        XCTAssertFalse(model.pending)
        let next = try XCTUnwrap(model.begin(automatic: true))
        await model.finishBrowser(for: next, callback: try returnURL(for: start))
        XCTAssertEqual(model.issue, .invalidReturn)
        XCTAssertFalse(model.connected)
        let timed = try XCTUnwrap(model.begin(automatic: true))
        model.checkExpiry(now: Date().addingTimeInterval(901))
        await model.finishBrowser(for: timed, callback: try returnURL(for: timed))
        XCTAssertEqual(model.issue, .timedOut)
        XCTAssertFalse(model.pending)
        XCTAssertFalse(model.connected)
        XCTAssertFalse(model.waitingForBrowser)
    }

    @MainActor
    func testExpiredAttemptIsNotSent() {
        let model = AccountModel(api: api)
        XCTAssertNotNil(model.begin())
        model.checkExpiry(now: Date().addingTimeInterval(901))
        XCTAssertEqual(model.issue, .timedOut)
        XCTAssertFalse(model.pending)
        XCTAssertFalse(model.connected)
    }
}
