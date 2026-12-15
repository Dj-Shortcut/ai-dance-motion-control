import AuthenticationServices
import SwiftUI

// A browser may copy its hyperlink as public.url, plain text, or both.
// The user supplies the link via a standard secure field, system Paste, or a drop.
struct ReturnLink: Transferable {
    let value: String
    static var transferRepresentation: some TransferRepresentation {
        ProxyRepresentation(importing: { (url: URL) in ReturnLink(value: url.absoluteString) })
        ProxyRepresentation(importing: { (text: String) in ReturnLink(value: text) })
    }
}

struct AccountView: View {
    let account: AccountModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.webAuthenticationSession) private var webAuthentication
    @State private var browserTask: Task<Void, Never>?
    @Environment(\.locale) private var locale
    @Environment(\.scenePhase) private var phase
    @State private var older = ""
    @State private var lookup = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Label("Mijn RIG-account", systemImage: "person.crop.circle")
                    .font(.title3.bold())
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark.circle.fill").font(.title2)
                        .frame(minWidth: 42, minHeight: 44).contentShape(.rect)
                }
                .buttonStyle(.plain).foregroundStyle(Ink.quiet)
                .accessibilityLabel("Sluiten").accessibilityIdentifier("closeAccount")
            }.padding(.horizontal, 22).padding(.vertical, 10)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if !account.pending, !account.connected, let issue = account.issue {
                        warning(issue)
                    }
                    if account.movieID != nil {
                        movie
                    } else if account.connected {
                        dashboard
                    } else {
                        signIn
                    }
                    if account.connected, let issue = account.issue, issue != .invalidID, issue != .video {
                        warning(issue)
                    }
                    if account.busy {
                        ProgressView("Even geduld…").frame(maxWidth: .infinity)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(22)
            }
        }
        #if os(macOS)
        .frame(width: 472, height: 525)
        #endif
        .background(Ink.base.ignoresSafeArea())
        .foregroundStyle(Ink.white).tint(Ink.mint).preferredColorScheme(.dark)
        .font(.body)
        .onAppear {
            account.checkExpiry()
            if account.connected && !account.busy { Task { await account.refresh() } }
        }
        .onDisappear {
            account.stopMovie()
            if account.waitingForBrowser { cancelBrowser() }
        }
        .onChange(of: phase) { _, value in
            if value == .active { account.checkExpiry() }
        }
        .onChange(of: account.connected) { _, _ in older = ""; lookup = false }
        .onChange(of: account.issue) { _, issue in
            // Foregrounding can expire the login before the timer resumes.
            if issue == .timedOut {
                browserTask?.cancel()
                browserTask = nil
            }
        }
        .task(id: account.expires) {
            guard let date = account.expires else { return }
            do {
                try await Task.sleep(for: .seconds(max(0, date.timeIntervalSinceNow)))
                account.checkExpiry()
            } catch { }
        }
    }

    private func hint(_ key: LocalizedStringKey) -> some View {
        Text(key).font(.subheadline).foregroundStyle(Ink.quiet).fixedSize(horizontal: false, vertical: true)
    }

    private func warning(_ issue: AccountIssue) -> some View {
        let message: LocalizedStringKey = issue == .browser && automaticReturn
            ? "Aanmelden is niet gelukt. Probeer opnieuw of kies ‘Handmatig aanmelden met een link’."
            : issue.title
        return Label(message, systemImage: "exclamationmark.circle").font(.subheadline)
            .foregroundStyle(Color.orange).fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("accountIssue")
    }

    // Explicit opt-in only after provisioning webcredentials and verifying
    // the production domain. The local ad-hoc builds keep the manual route.
    private var automaticReturn: Bool {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-rig-test-return-form") { return false }
        #endif
        #if RIG_APPLE_HTTPS_LOGIN
        if #available(iOS 17.4, macOS 14.4, *) { return true }
        #endif
        return false
    }

    private func cancelBrowser() {
        browserTask?.cancel()
        browserTask = nil
        account.cancelLogin()
    }

    private func startLogin(automatic: Bool) {
        if automatic, #available(iOS 17.4, macOS 14.4, *) {
            guard let start = account.begin(automatic: true) else { return }
            browserTask = Task { @MainActor in
                do {
                    let url = try await webAuthentication.authenticate(
                        using: start, callback: .https(host: NativeLogin.host, path: NativeLogin.callbackPath),
                        preferredBrowserSession: .shared, additionalHeaderFields: [:])
                    guard !Task.isCancelled else { return }
                    await account.finishBrowser(for: start, callback: url)
                } catch {
                    guard !Task.isCancelled else { return }
                    await account.finishBrowser(for: start, callback: nil, failed: AccountModel.browserFailed(error))
                }
            }
        } else {
            guard let url = account.begin() else { return }
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-rig-test-return-form") { return }
            #endif
            openURL(url) { success in
                if !success { account.manualBrowserFailed(for: url) }
            }
        }
    }

    @ViewBuilder private var signIn: some View {
        if account.waitingForBrowser {
            ProgressView("Bevestig je aanmelding en kies ‘Open RIG’.")
            Button("Aanmelding annuleren") { cancelBrowser() }
                .buttonStyle(.plain).foregroundStyle(Ink.mint).frame(minHeight: 42)
        } else if account.pending {
            Text("Terug naar RIG").font(.title.bold())
            #if os(macOS)
            hint("Klik met rechts op ‘Open RIG’ en kopieer het linkadres. Plak het hieronder met ⌘V.")
            #else
            hint("Houd ‘Open RIG’ ingedrukt en kopieer de link. Houd daarna het veld hieronder ingedrukt en kies ‘Plak’.")
            #endif
            hint("Zie je ‘RIG is niet geopend’? Kopieer dan het volledige adres van die pagina. Je hoeft geen Android-instellingen te wijzigen.")
            ReturnLinkForm(account: account)
            Button("Aanmelding annuleren") { account.cancelLogin() }
                .buttonStyle(.plain).foregroundStyle(Ink.mint).frame(minHeight: 42)
        } else if !account.busy {
            VStack(alignment: .leading, spacing: 12) {
                Image(systemName: "play.rectangle.on.rectangle").font(.system(size: 35)).foregroundStyle(Ink.mint)
                Text("Je tegoed en video’s").font(.title.bold())
                #if os(macOS)
                hint("Controleer je RIG-account en ga verder in de browser op deze Mac.")
                #else
                hint("Gebruik je bestaande RIG-account om je tegoed en laatste opdracht te zien.")
                #endif
            }
            VStack(alignment: .leading, spacing: 10) {
                Label("Alleen bekijken", systemImage: "lock.fill").foregroundStyle(Ink.mint).font(.headline)
                hint("Je accountgegevens zijn echt. Nieuwe video’s blijven een lokale simulatie. Je verbruikt geen tegoed.")
            }.padding(17).frame(maxWidth: .infinity, alignment: .leading)
                .background(Ink.panel, in: .rect(cornerRadius: 16))
            Button("Inloggen bij RIG") {
                startLogin(automatic: automaticReturn)
            }.buttonStyle(ActionStyle()).accessibilityIdentifier("startAccount")
            if automaticReturn {
                hint("Bevestig je aanmelding en kies ‘Open RIG’.")
                Button("Handmatig aanmelden met een link") { startLogin(automatic: false) }
                    .buttonStyle(.plain).foregroundStyle(Ink.mint).frame(minHeight: 44)
            } else {
                hint("Kopieer na toestemming het linkadres van ‘Open RIG’ zonder de knop te openen. Plak het daarna in deze app.")
            }
        }
    }

    @ViewBuilder private var dashboard: some View {
        if let reference = account.reference {
            VStack(alignment: .leading, spacing: 9) {
                Label("Accountreferentie", systemImage: "checkmark.shield").foregroundStyle(Ink.mint)
                Text(verbatim: reference).font(.footnote.monospaced()).textSelection(.enabled).privacySensitive()
                if account.frozen { hint("Je account is beperkt.") }
            }
            if !account.busy {
                VStack(alignment: .leading, spacing: 8) {
                    switch account.balance {
                    case .credits(let count):
                        Text("RIG-tegoed").foregroundStyle(Ink.quiet)
                        if count == 1 { Text("1 video").font(.title.bold()) }
                        else { Text("\(count) video's").font(.title.bold()) }
                    case .owner(let cents, let until):
                        Text("Eigen Fal-saldo").foregroundStyle(Ink.quiet)
                        TimelineView(.explicit([Date(), until])) { context in
                            if context.date < until {
                                Text(verbatim: "US$ " + (Decimal(cents) / 100).formatted(.number.locale(locale).precision(.fractionLength(2))))
                                    .font(.title.bold()).monospacedDigit()
                            } else { hint("Vernieuw om je actuele saldo te zien.") }
                        }
                    case nil: hint("Je saldo is tijdelijk niet beschikbaar.")
                    }
                }
                .privacySensitive().padding(18).frame(maxWidth: .infinity, alignment: .leading)
                .background(Ink.panel, in: .rect(cornerRadius: 18))

                VStack(alignment: .leading, spacing: 11) {
                    Text("Mijn video’s").font(.title3.bold())
                    if let recent = account.recent {
                        if recent.list.isEmpty { hint("Nog geen opdrachten voor dit account.") }
                        else {
                            if recent.single { hint("RIG geeft automatisch alleen je laatste opdracht door.") }
                            ForEach(recent.list) { job in jobCard(job) }
                        }
                    } else { hint("Je laatste opdracht is tijdelijk niet beschikbaar.") }
                    DisclosureGroup("Andere video openen", isExpanded: $lookup) {
                        VStack(alignment: .leading, spacing: 10) {
                            hint("Gebruik het opdrachtnummer van een voltooide video op dit account.")
                            TextField("Opdrachtnummer", text: $older)
                                .autocorrectionDisabled().textFieldStyle(.roundedBorder)
                                .privacySensitive().accessibilityIdentifier("jobNumber")
                            Button("Video openen") { account.watch(older) }
                                .disabled(older.isEmpty).buttonStyle(.bordered)
                        }.padding(.top, 8)
                    }.padding(.vertical, 7)
                    if let issue = account.issue, issue == .invalidID || issue == .video { warning(issue) }
                }
            }
        }
        HStack {
            Button { Task { await account.refresh() } } label: {
                Label("Vernieuwen", systemImage: "arrow.clockwise")
            }.disabled(account.busy)
            Spacer()
            Button("Afmelden") { Task { await account.signOut() } }
        }.buttonStyle(.plain).foregroundStyle(Ink.mint).frame(minHeight: 44)
    }

    private func jobCard(_ job: AccountJob) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(job.title, systemImage: job.playable ? "play.circle.fill" : "film")
                .font(.headline).foregroundStyle(job.state == "failed" ? Color.orange : Ink.mint)
            Text(verbatim: job.id.uuidString.lowercased()).font(.footnote.monospaced())
                .textSelection(.enabled).foregroundStyle(Ink.quiet).privacySensitive()
            if job.state == "failed" {
                hint(job.failureKey)
                if job.refundConfirmed == true { hint("Je tegoed is teruggezet.") }
            }
            if job.playable {
                Button("Video afspelen") { account.watch(job.id.uuidString) }
                    .buttonStyle(ActionStyle())
            } else if job.state == "completed" {
                hint("Het videobestand is niet beschikbaar.")
            }
        }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.panel, in: .rect(cornerRadius: 16))
    }

    @ViewBuilder private var movie: some View {
        Button { account.stopMovie() } label: {
            Label("Mijn video’s", systemImage: "chevron.left")
        }.buttonStyle(.plain).foregroundStyle(Ink.mint).frame(minHeight: 38)
        if let movie = account.movie {
            AccountMoviePlayer(movie: movie).frame(height: 344).privacySensitive()
        } else {
            ProgressView("Video ophalen…").frame(maxWidth: .infinity)
            Button("Annuleren") { account.stopMovie() }
        }
    }
}

// Scoped to a single pending sign-in. Pasting never sends anything by itself.
private struct ReturnLinkForm: View {
    let account: AccountModel
    @State private var address = ""
    @State private var pasteFailed = false
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Plak de terugkeerlink", systemImage: "link").font(.headline)
                Spacer()
                PasteButton(payloadType: ReturnLink.self) { items in
                    fill(items.map(\.value))
                }
                .controlSize(.regular).tint(Ink.mint).foregroundStyle(Ink.base)
                .accessibilityIdentifier("pasteReturn")
            }
            HStack {
                SecureField("Link van ‘Open RIG’", text: $address)
                    .focused($focused)
                    .textFieldStyle(.plain)
                    .privacySensitive()
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textContentType(.URL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    #endif
                    .submitLabel(.go)
                    .onSubmit(submit)
                    .accessibilityIdentifier("returnAddress")
                if !address.isEmpty {
                    Button { address = ""; focused = true } label: {
                        Image(systemName: "xmark.circle.fill").frame(width: 38, height: 44)
                    }
                    .buttonStyle(.plain).accessibilityLabel("Link wissen")
                }
            }
            .padding(.horizontal, 12).frame(minHeight: 48)
            .background(Ink.base, in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(focused ? Ink.mint : Ink.quiet.opacity(0.7)).allowsHitTesting(false))
            #if os(macOS)
            .contentShape(.rect).onTapGesture { focused = true }
            #endif
            if address.isEmpty, pasteFailed || account.issue == .invalidLink {
                Label(AccountIssue.invalidLink.title, systemImage: "exclamationmark.circle")
                    .font(.subheadline).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("accountIssue")
            } else {
                Text("De link werkt één keer, vijf minuten lang. Deel hem met niemand.")
                    .font(.subheadline).foregroundStyle(Ink.quiet).fixedSize(horizontal: false, vertical: true)
            }
            Button("Aanmelding afronden", action: submit)
                .buttonStyle(ActionStyle()).disabled(address.isEmpty || account.busy)
                .accessibilityIdentifier("finishSignIn")
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.panel, in: .rect(cornerRadius: 18))
        #if os(macOS)
        .dropDestination(for: URL.self) { urls, _ in
            fill(urls.map(\.absoluteString))
            return !pasteFailed
        }
        #endif
        .onDisappear { address = "" }
    }

    private func fill(_ values: [String]) {
        guard values.count == 1, let value = values.first, !value.isEmpty, value.utf8.count < 512 else {
            address = ""
            pasteFailed = true
            return
        }
        pasteFailed = false
        address = value
        focused = false
    }

    private func submit() {
        guard !address.isEmpty, account.pending, !account.busy else { return }
        let input = address
        address = ""
        pasteFailed = false
        focused = false
        Task { await account.connect(link: input) }
    }
}

private extension AccountIssue {
    var title: LocalizedStringKey {
        switch self {
        case .browser: "De browser kon niet worden geopend."
        case .expired, .timedOut: "Je aanmelding is verlopen of niet meer geldig. Meld je opnieuw aan."
        case .invalidReturn: "RIG kon je aanmelding niet bevestigen. Meld je opnieuw aan."
        case .invalidLink: "Kopieer de link van ‘Open RIG’ uit deze aanmelding."
        case .invalidID: "Vul een geldig opdrachtnummer in."
        case .rateLimited: "Te veel aanvragen. Probeer het straks opnieuw."
        case .video: "Deze video is niet beschikbaar voor dit account of kon niet worden afgespeeld."
        case .signOut: "Lokaal afgemeld. De server kon het afmelden niet bevestigen."
        default: "RIG is tijdelijk niet bereikbaar. Probeer opnieuw."
        }
    }
}

private extension AccountJob {
    var title: LocalizedStringKey {
        switch state {
        case "completed": "Klaar"
        case "failed": "Mislukt"
        case "queued": "In de wachtrij"
        case "processing", "submitting": "In verwerking"
        case "canceled", "cancelled": "Geannuleerd"
        default: "Status nog onbekend"
        }
    }

    var failureKey: LocalizedStringKey {
        let code = failureCode ?? ""
        let key = "failure." + code
        guard code.utf8.count < 64, Bundle.main.localizedString(forKey: key, value: nil, table: nil) != key
        else { return "failure.provider_failed" }
        return LocalizedStringKey(key)
    }
}
