import AuthenticationServices
import Foundation
import Observation

/// An ad-hoc local build keeps credentials only in RAM. The demo never gets
/// the session. A replaced or closed account cannot publish late results.
@MainActor @Observable
final class AccountModel {
    private let api: AccountAPI
    private var login: NativeLogin?
    private var session: NativeSession?
    private var revision = UUID()
    enum PriceStage { case preparing, uploading }
    private var priceTask: Task<Void, Never>?
    private var priceID = UUID()
    private(set) var config: VideoConfig?
    private(set) var stage: PriceStage?
    private(set) var serverQuote: ServerQuote?
    private(set) var pricingIssue: PricingIssue?
    private var movieTask: Task<Void, Never>?
    private(set) var busy = false
    private(set) var waitingForBrowser = false
    private(set) var issue: AccountIssue?
    private(set) var balance: AccountBalance?
    private(set) var recent: RecentJobs?
    private(set) var reference: String?
    private(set) var frozen = false
    private(set) var movie: AccountMovie?
    private(set) var movieID: UUID?

    var pending: Bool { login != nil }
    var connected: Bool { session != nil }
    var expires: Date? { session?.expiry ?? login?.created.addingTimeInterval(900) }
    var fetchingMovie: Bool { movieTask != nil }

    func showsVideoCost(_ quality: Quality) -> Bool {
        !connected || (config?.customer == true && config?.offered.contains(quality) == true)
    }

    init(api: AccountAPI = AccountAPI()) { self.api = api }

    func begin(automatic: Bool = false) -> URL? {
        guard !busy, !connected, !pending else { return nil }
        issue = nil
        let attempt = NativeLogin()
        login = attempt
        waitingForBrowser = automatic
        return attempt.signIn
    }

    // A rejected association also arrives as canceledLogin. Apple supplies a failure
    // reason for that case. Never display or log the underlying request or error.
    static func browserFailed(_ error: Error) -> Bool {
        guard (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin else { return true }
        return (error as NSError).userInfo[NSLocalizedFailureReasonErrorKey] != nil
    }

    // A dismissed browser may finish after a retry. Neither its return URL nor
    // its cancellation may touch the new transaction.
    func finishBrowser(for start: URL, callback: URL?, failed: Bool = false) async {
        guard waitingForBrowser, login?.signIn == start else { return }
        guard !failed, let callback else {
            cancelLogin(browserFailed: failed)
            return
        }
        waitingForBrowser = false
        await connect(link: callback.absoluteString)
        if login?.signIn == start {
            // A rejected system callback must not silently switch to a paste form.
            login = nil
            issue = .invalidReturn
        }
    }

    func manualBrowserFailed(for start: URL) {
        guard !waitingForBrowser, login?.signIn == start else { return }
        cancelLogin(browserFailed: true)
    }

    func cancelLogin(browserFailed: Bool = false) {
        guard !connected, !busy else { return }
        login = nil
        waitingForBrowser = false
        issue = browserFailed ? .browser : nil
    }

    func connect(link: String) async {
        guard !busy, !waitingForBrowser, let login, !connected else { return }
        let request: URLRequest
        do {
            request = try login.consumeLink(link)
        } catch {
            if error as? AccountIssue == .timedOut { self.login = nil }
            issue = error as? AccountIssue ?? .invalidLink
            return
        }
        // One exchange per transaction. A lost response requires another sign-in.
        self.login = nil
        busy = true
        issue = nil
        let ticket = revision
        defer { if ticket == revision { busy = false } }
        do {
            let newSession = try await api.exchange(request)
            guard ticket == revision else {
                try? await api.revoke(newSession)
                return
            }
            session = newSession
            try await load(newSession, ticket: ticket)
        } catch { failed(error, ticket: ticket) }
    }

    func refresh() async {
        guard !busy, stage == nil, let session else { return }
        stopMovie()
        let ticket = revision
        busy = true
        issue = nil
        // Opening Account refreshes the same session. A transient nil reference
        // would send Studio back to step 2 and require another upload.
        balance = nil
        recent = nil
        defer { if ticket == revision { busy = false } }
        do { try await load(session, ticket: ticket) }
        catch {
            guard ticket == revision else { return }
            cancelPricing()
            config = nil
            reference = nil
            failed(error, ticket: ticket)
        }
    }

    private func load(_ session: NativeSession, ticket: UUID) async throws {
        // A refund can settle during refresh. Read the balance after the status
        // and only display either once the session's account has been verified.
        let jobs: RecentJobs?
        do { jobs = try await api.recent(session) }
        catch AccountIssue.expired { throw AccountIssue.expired }
        catch { jobs = nil }
        guard ticket == revision else { return }
        let info = try await api.info(session)
        guard ticket == revision else { return }
        reference = session.reference
        frozen = info.frozen
        recent = jobs
        // A wallet outage must not conceal the user's video, or vice versa.
        var currentConfig: VideoConfig?
        do {
            let settings = try await api.config(session)
            guard ticket == revision else { return }
            currentConfig = settings
            let result = try await api.balance(session, info: info, config: settings)
            guard ticket == revision else { return }
            balance = result
        } catch AccountIssue.expired { throw AccountIssue.expired }
        catch { if ticket == revision { balance = nil } }
        guard ticket == revision else { return }
        config = currentConfig
        checkExpiry()
        guard let serverQuote else { return }
        do {
            guard let config, let recent else { throw PricingIssue.unavailable }
            try serverQuote.validate(for: config)
            try config.check(serverQuote.quality, info: info, jobs: recent)
        } catch {
            cancelPricing()
            pricingIssue = error as? PricingIssue ?? .changed
        }
    }

    func cancelPricing() {
        priceID = UUID()
        priceTask?.cancel()
        priceTask = nil
        stage = nil
        serverQuote = nil
        pricingIssue = nil
    }

    func requestPrice(in studio: Studio) {
        guard !busy, stage == nil, serverQuote == nil, let session,
              session.reference == reference, let config, let input = studio.takeConsent() else { return }
        let id = UUID()
        priceID = id
        stage = .preparing
        pricingIssue = nil
        priceTask = Task {
            defer {
                if id == priceID { stage = nil; priceTask = nil }
            }
            do {
                try session.validate()
                let media = try await QuoteMedia.prepare(input)
                try Task.checkCancellation()
                // Validate the active account and product before spending any preparation allowance.
                let settings = try await api.config(session)
                let jobs = try await api.recent(session)
                let info = try await api.info(session)
                guard id == priceID, studio.liveRequest == input else { return }
                self.recent = jobs
                self.frozen = info.frozen
                self.config = settings
                guard settings.funding == config.funding else { throw PricingIssue.changed }
                if settings.customer { balance = .credits(info.balanceCents / 250) }
                try settings.check(input.quality, info: info, jobs: jobs)
                stage = .uploading
                let result = try await api.quote(session, input: input, media: media)
                guard id == priceID, studio.liveRequest == input else { return }
                if settings.customer {
                    let updated = try await api.info(session)
                    guard id == priceID, studio.liveRequest == input else { return }
                    frozen = updated.frozen
                    balance = .credits(updated.balanceCents / 250)
                    try settings.check(input.quality, info: updated, jobs: jobs)
                }
                try session.validate()
                try result.validate(for: settings)
                serverQuote = result
            } catch {
                guard id == priceID, !Task.isCancelled else { return }
                switch error {
                case AccountIssue.expired: clear(.expired)
                case AccountIssue.rateLimited: pricingIssue = .limited
                case let problem as PricingIssue: pricingIssue = problem
                case let problem as URLError: pricingIssue = problem.code == .timedOut ? .timeout : .network
                case StudioError.photo: pricingIssue = .photo
                case StudioError.movie: pricingIssue = .clip
                case StudioError.size: pricingIssue = .tooLarge
                default: pricingIssue = .failed
                }
            }
        }
    }

    func watch(_ number: String) {
        guard !busy, !fetchingMovie, let session, reference != nil else { return }
        stopMovie()
        guard let id = try? AccountJob.parseID(number) else { issue = .invalidID; return }
        let ticket = revision
        issue = nil
        movieID = id
        movieTask = Task {
            do {
                let video = try await api.movie(session, id: id)
                guard !Task.isCancelled, ticket == revision else { return }
                try session.validate()
                movie = video
            } catch {
                guard !Task.isCancelled, ticket == revision else { return }
                failed(error, ticket: ticket)
                movieID = nil
            }
            if ticket == revision { movieTask = nil }
        }
    }

    func stopMovie() {
        movieTask?.cancel()
        movieTask = nil
        movie = nil
        movieID = nil
        if issue == .invalidID || issue == .video { issue = nil }
    }

    func checkExpiry(now: Date = Date()) {
        if let expires, expires <= now { clear(connected ? .expired : .timedOut) }
        if let serverQuote, serverQuote.expires <= now {
            cancelPricing()
            pricingIssue = .expired
        }
    }

    private func failed(_ error: Error, ticket: UUID) {
        guard revision == ticket else { return }
        switch error as? AccountIssue {
        case .expired: clear(.expired)
        case .rateLimited: issue = .rateLimited
        case .video: issue = .video
        default: issue = .failed
        }
    }

    private func clear(_ problem: AccountIssue? = nil) {
        revision = UUID()
        cancelPricing()
        config = nil
        stopMovie()
        session = nil
        login = nil
        waitingForBrowser = false
        reference = nil
        frozen = false
        balance = nil
        recent = nil
        busy = false
        issue = problem
    }

    func signOut() async {
        guard let session else { return }
        clear()
        let ticket = revision
        busy = true
        defer { if revision == ticket { busy = false } }
        do { try await api.revoke(session) }
        catch AccountIssue.expired { }
        catch { if revision == ticket { issue = .signOut } }
    }
}
