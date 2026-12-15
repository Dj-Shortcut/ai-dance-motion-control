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
        guard !busy, let session else { return }
        stopMovie()
        let ticket = revision
        busy = true
        issue = nil
        reference = nil
        balance = nil
        recent = nil
        defer { if ticket == revision { busy = false } }
        do { try await load(session, ticket: ticket) }
        catch { failed(error, ticket: ticket) }
    }

    private func load(_ session: NativeSession, ticket: UUID) async throws {
        let info = try await api.info(session)
        guard ticket == revision else { return }
        reference = session.reference
        frozen = info.frozen
        // A wallet outage must not conceal the user's video, or vice versa.
        do {
            let result = try await api.balance(session, info: info)
            guard ticket == revision else { return }
            balance = result
        } catch AccountIssue.expired { throw AccountIssue.expired }
        catch { if ticket == revision { balance = nil } }
        guard ticket == revision else { return }
        do {
            let result = try await api.recent(session)
            guard ticket == revision else { return }
            recent = result
        } catch AccountIssue.expired { throw AccountIssue.expired }
        catch { if ticket == revision { recent = nil } }
        checkExpiry()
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
