import SwiftUI

struct StudioView: View {
    @State private var studio = Studio()
    @State private var account = AccountModel()
    @State private var showAccount = false
    @State private var slot: Slot?
    @State private var editor: Slot?
    @State private var example: Quality?
    @AppStorage("rig.demo.language") private var language = "nl"
    @Environment(\.dynamicTypeSize) private var textSize

    @Environment(\.scenePhase) private var phase

    private var offered: [Quality] {
        account.connected ? account.config?.offered ?? [] : Quality.allCases
    }

    private func selectAvailable() {
        if !offered.contains(studio.quality), let first = offered.first {
            studio.configure(quality: first)
        }
    }

    private func back() {
        account.cancelPricing()
        studio.back()
        selectAvailable()
    }

    var body: some View {
        GeometryReader { bounds in
            let roomy = bounds.size.width >= 640
            #if os(macOS)
            let height = min(314.0, max(154, bounds.size.height * (studio.page == .start ? 0.236 : 0.30)))
            let gap = CGFloat(studio.page == .start ? 15 : 22)
            #else
            let height = min(roomy ? 314.0 : 268.0, max(168, bounds.size.height * 0.30))
            let gap: CGFloat = 22
            #endif
            VStack(spacing: 0) {
                header.padding(.vertical, 12)
                ScrollView {
                    VStack(alignment: .leading, spacing: gap) {
                        switch studio.page {
                        case .start: start(height)
                        case .choose: choose(height)
                        case .confirm: confirm(height)
                        case .processing: processing
                        case .result: result(min(max(300, bounds.size.height * 0.48), 495))
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 16)
                }
                .scrollBounceBehavior(.basedOnSize)
                .id(studio.page)
                footer
            }
            .padding(.horizontal, roomy ? 32 : 20)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .background(Ink.base.ignoresSafeArea())
        .foregroundStyle(Ink.white)
        .tint(Ink.mint)
        .preferredColorScheme(.dark)
        .onChange(of: account.reference) {
            if studio.page == .confirm { back() }
            selectAvailable()
        }
        .onChange(of: offered) { selectAvailable() }
        .onChange(of: phase) { if phase == .active { account.checkExpiry() } }
        .task(id: account.serverQuote?.expires) {
            guard let until = account.serverQuote?.expires else { return }
            try? await Task.sleep(for: .seconds(max(0, until.timeIntervalSinceNow)))
            if !Task.isCancelled { account.checkExpiry() }
        }
        .task(id: account.expires) {
            guard let until = account.expires else { return }
            try? await Task.sleep(for: .seconds(max(0, until.timeIntervalSinceNow)))
            if !Task.isCancelled { account.checkExpiry() }
        }
        .modifier(MediaPicker(studio: studio, slot: $slot))
        .sheet(item: $editor) { choice in
            if let media = choice == .photo ? studio.photo : studio.motion {
                CropEditor(media: media, initial: choice == .photo ? studio.photoCrop : studio.videoCrop) {
                    studio.crop($0, for: choice)
                }
            }
        }
        .sheet(item: $example) { mode in
            VStack(spacing: 16) {
                HStack {
                    Text(LocalizedStringKey(mode == .swap ? "In de video" : "Op je foto")).font(.headline)
                    Spacer()
                    Button("Sluiten") { example = nil }.foregroundStyle(Ink.mint)
                }
                if let url = Bundle.main.url(forResource: mode.example, withExtension: "mp4") {
                    ClipPlayer(clip: Clip(url: url, start: 0, length: 8))
                } else { Text(LocalizedStringKey(StudioError.sample.rawValue)) }
            }
            .padding(20)
            #if os(macOS)
            .frame(width: 440, height: 610)
            #endif
            .foregroundStyle(Ink.white).background(Ink.base).preferredColorScheme(.dark)
        }
        .sheet(isPresented: $showAccount) {
            AccountView(account: account)
                .environment(\.locale, Locale(identifier: language))
        }
        .environment(\.locale, Locale(identifier: language))
    }

    private var header: some View {
        VStack(spacing: 13) {
            HStack(spacing: 10) {
                if studio.page == .choose || studio.page == .confirm {
                    Button { back() } label: {
                        Label("Terug", systemImage: "chevron.left").font(.headline)
                            .frame(minHeight: 40).contentShape(.rect)
                    }.buttonStyle(.plain).accessibilityIdentifier("back")
                } else {
                    HStack(spacing: 0) {
                        Text("RIG")
                        Text(".").foregroundStyle(Ink.mint)
                    }.font(.system(size: 26, weight: .black)).frame(minHeight: 40)
                }
                Spacer()
                Menu {
                    Button("Nederlands") { language = "nl" }
                    Button("English") { language = "en" }
                    Button("Français") { language = "fr" }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "globe")
                        Text(verbatim: language.uppercased())
                    }.frame(minHeight: 40)
                }.fixedSize().accessibilityLabel("Taal").accessibilityIdentifier("language")
                Text(LocalizedStringKey(account.connected ? "quote.title" : "Lokale simulatie"))
                    .font(.subheadline.weight(.medium)).foregroundStyle(Ink.quiet)
                    .lineLimit(2).minimumScaleFactor(0.85)
                Button {
                    showAccount = true
                } label: {
                    ViewThatFits(in: .horizontal) {
                        Label("Account", systemImage: account.connected ? "person.crop.circle.fill" : "person.crop.circle")
                            .font(.subheadline.weight(.semibold)).fixedSize()
                        Image(systemName: account.connected ? "person.crop.circle.fill" : "person.crop.circle")
                            .font(.title3)
                    }
                    .frame(minWidth: 42, minHeight: 42).contentShape(.rect)
                }.buttonStyle(.plain).foregroundStyle(Ink.mint)
                    .accessibilityLabel("Account").accessibilityIdentifier("account")
                    .disabled(account.stage != nil || studio.page == .processing || studio.page == .result)
            }
            if studio.page != .result && studio.page != .processing {
                let step = studio.page == .start ? 1 : (studio.page == .choose ? 2 : 3)
                HStack(spacing: 7) {
                    ForEach(1...3, id: \.self) { i in
                        Capsule().fill(i <= step ? Ink.mint : .white.opacity(0.15)).frame(height: 4)
                    }
                }.accessibilityElement().accessibilityLabel("Stap \(step) van 3")
            }
        }
    }

    private func title(_ primary: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(LocalizedStringKey(primary)).font(.largeTitle.bold()).tracking(-0.7).accessibilityAddTraits(.isHeader)
            Text(LocalizedStringKey(detail)).font(.body).foregroundStyle(Ink.quiet).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func start(_ height: CGFloat) -> some View {
        Group {
            title("Zet je foto in beweging.", "Kies één foto en een video met de beweging die je wilt overnemen.")
            let layout = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(spacing: 12))
            layout {
                tile(.photo, studio.photo, height)
                tile(.motion, studio.motion, height)
            }.disabled(studio.loading)
            #if os(macOS)
            Label("Sleep een foto en een video naar dit venster.", systemImage: "square.and.arrow.down")
                .font(.subheadline).foregroundStyle(Ink.quiet)
            #endif
            if studio.loading {
                ProgressView("Bestanden controleren…").frame(maxWidth: .infinity)
            } else if studio.input != nil {
                Label("Tik op een bestand om het te vervangen.", systemImage: "checkmark.circle.fill")
                    .font(.subheadline).foregroundStyle(Ink.mint)
            } else {
                SampleButton { Task { await studio.useSamples() } }
            }
            VStack(alignment: .leading, spacing: 10) {
                Text("Voorbeelden").font(.headline)
                HStack(spacing: 10) {
                    forExample(.standard, "Op je foto")
                    forExample(.swap, "In de video")
                }
            }
        }
    }

    private func tile(_ kind: Slot, _ media: Media?, _ height: CGFloat) -> some View {
        VStack(spacing: 6) {
            MediaTile(slot: kind, media: media, crop: kind == .photo ? studio.photoCrop : studio.videoCrop,
                      height: height) { slot = kind }
            if media != nil {
                Button { editor = kind } label: {
                    Label("Bijsnijden", systemImage: "crop").font(.subheadline)
                        .frame(maxWidth: .infinity, minHeight: 40).contentShape(.rect)
                }.buttonStyle(.plain).foregroundStyle(Ink.mint).accessibilityIdentifier("crop-" + kind.rawValue)
            }
        }
    }

    private func forExample(_ mode: Quality, _ name: LocalizedStringKey) -> some View {
        Button { example = mode } label: {
            Label(name, systemImage: "play.circle.fill")
                .font(.subheadline.weight(.medium)).foregroundStyle(Ink.mint)
                .frame(maxWidth: .infinity, minHeight: 46)
                .background(Ink.panel, in: .rect(cornerRadius: 13))
        }.buttonStyle(.plain)
    }

    @ViewBuilder private func choose(_ height: CGFloat) -> some View {
        Text("Waar wil je de beweging?").font(.title.bold()).accessibilityAddTraits(.isHeader)
        let photos = offered.filter { $0 != .swap }
        if let first = photos.first, offered.contains(.swap) {
            Picker("Plaats", selection: Binding(get: { studio.quality == .swap },
                set: { studio.configure(quality: $0 ? .swap : (photos.contains(studio.photoQuality) ? studio.photoQuality : first)) })) {
                Text("Op je foto").tag(false)
                Text("In de video").tag(true)
            }.pickerStyle(.segmented).labelsHidden().accessibilityIdentifier("placement")
        } else if let only = offered.first {
            Text(LocalizedStringKey(only == .swap ? "In de video" : "Op je foto")).font(.headline)
        }
        if studio.quality == .swap {
            VStack(alignment: .leading, spacing: 8) {
                Text("Vervang de persoon in de video met je foto.").foregroundStyle(Ink.quiet)
                Group {
                    switch studio.face {
                    case .passed: Label("Gezicht goed zichtbaar", systemImage: "checkmark.circle.fill").foregroundStyle(Ink.mint)
                    case .missing: Text("Geen gezicht gevonden. Kies een foto met een duidelijk gezicht.").foregroundStyle(.red)
                    case .blurry: Text("Het gezicht is te onscherp. Kies een scherpere foto.").foregroundStyle(.red)
                    case .unavailable: Text("De gezichtscontrole is mislukt. Kies de foto opnieuw.").foregroundStyle(.red)
                    case nil: ProgressView("Gezicht controleren…")
                    }
                }
            }.font(.subheadline).task { await studio.checkFace() }
        }
        if let input = studio.input, let photo = studio.photo {
            PreviewPair(photo: photo, crop: studio.photoCrop, clip: input.clip, height: height)
        }
        VStack(alignment: .leading, spacing: 13) {
            if studio.maxLength > 3 {
                adjustment("Lengte", studio.length, 3...studio.maxLength) { studio.configure(length: $0) }
            } else { Text("Lengte  3 sec.") }
            if studio.latestStart > 0 {
                HStack(spacing: 16) {
                    Text("Begin").font(.subheadline).frame(minWidth: 52, alignment: .leading)
                    Slider(value: Binding(get: { studio.start }, set: { studio.configure(start: ($0 * 10).rounded() / 10) }),
                           in: 0...studio.latestStart, step: 0.1)
                        .accessibilityLabel("Begin")
                    Text("\(studio.start, specifier: "%.1f") s").monospacedDigit().foregroundStyle(Ink.mint).frame(minWidth: 46)
                }
            }
        }
        if studio.quality == .swap {
            if account.showsVideoCost(.swap) { Text("Kost 2 video's").font(.headline).foregroundStyle(Ink.mint) }
        } else {
            qualityChoices
        }
    }

    private var qualityChoices: some View {
        HStack(spacing: 10) {
            ForEach(offered.filter { $0 != .swap }, id: \.self) { quality in
                let selected = studio.quality == quality
                Button { studio.configure(quality: quality) } label: {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(LocalizedStringKey(quality.rawValue)).font(.headline)
                        if account.showsVideoCost(quality) {
                            Text(LocalizedStringKey(quality.price)).foregroundStyle(selected ? Ink.mint : Ink.quiet)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
                    .background(selected ? Ink.mint.opacity(0.10) : Ink.panel, in: .rect(cornerRadius: 16))
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(selected ? Ink.mint : .clear, lineWidth: 1.5))
                    .contentShape(.rect)
                }.buttonStyle(.plain)
                 .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
    }

    private func adjustment(_ name: String, _ value: Int, _ range: ClosedRange<Int>, change: @escaping (Int) -> Void) -> some View {
        HStack(spacing: 16) {
            Text(LocalizedStringKey(name)).font(.subheadline).frame(minWidth: 52, alignment: .leading)
            Slider(value: Binding(get: { Double(value) }, set: { change(Int($0.rounded())) }),
                   in: Double(range.lowerBound)...Double(range.upperBound), step: 1)
                .accessibilityLabel(LocalizedStringKey(name))
            Text("\(value) s").monospacedDigit().foregroundStyle(Ink.mint).frame(minWidth: 40)
        }
    }

    @ViewBuilder private func confirm(_ height: CGFloat) -> some View {
        if let input = studio.liveRequest, let photo = studio.photo {
            UploadReview(studio: studio, account: account, input: input, photo: photo, height: height)
        } else if let quote = studio.quote, let photo = studio.photo, !account.connected {
            VStack(alignment: .leading, spacing: 6) {
                Text("Klaar om te testen?").font(.title.bold())
                HStack {
                    if quote.input.quality != .swap { Text("Op je foto"); Text("·") }
                    Text(LocalizedStringKey(quote.input.quality.rawValue))
                    Text("· \(quote.input.clip.length) s")
                }.foregroundStyle(Ink.quiet)
            }
            PreviewPair(photo: photo, crop: studio.photoCrop, clip: quote.input.clip, height: height)
            HStack {
                Text("Simulatieprijs")
                Spacer()
                Text(LocalizedStringKey(quote.price)).foregroundStyle(Ink.mint)
            }.font(.title3.bold()).padding(16).background(Ink.panel, in: .rect(cornerRadius: 16))
            Button { studio.toggleConsent() } label: {
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: studio.consent ? "checkmark.square.fill" : "square")
                        .foregroundStyle(Ink.mint).font(.title2)
                    Text("Ik geef toestemming om deze bestanden lokaal te gebruiken voor de proef.")
                        .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                }.frame(maxWidth: .infinity, minHeight: 46, alignment: .leading).contentShape(.rect)
            }.buttonStyle(.plain).accessibilityIdentifier("consent")
                .accessibilityValue(Text(LocalizedStringKey(studio.consent ? "Aan" : "Uit")))
        }
    }

    private var processing: some View {
        VStack(spacing: 22) {
            ProgressView().controlSize(.large)
            Text("Lokale proef verwerken…").font(.title2.bold())
            Text("Je bestanden blijven op dit apparaat.").foregroundStyle(Ink.quiet)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity).padding(.top, 90)
        .task { await studio.run() }
    }

    @ViewBuilder private func result(_ height: CGFloat) -> some View {
        if let clip = studio.output {
            Text("Voorbeeld klaar").font(.largeTitle.bold()).accessibilityIdentifier("resultReady")
            ClipPlayer(clip: clip).frame(height: height)
            Text(LocalizedStringKey(studio.input?.samplePair == true
                 ? "Je ziet het bestaande RIG-voorbeeld bij de testbestanden. Er is geen nieuwe video gemaakt."
                 : "Je ziet je eigen videofragment. De proef heeft je foto niet verwerkt en geen video gemaakt."))
                .foregroundStyle(Ink.quiet)
        }
    }

    private var label: String {
        switch studio.page {
        case .start: return "Verder"
        case .choose: return account.connected ? "Verder" : "Bekijk de prijs"
        case .confirm: return "Start simulatie"
        case .processing: return "Annuleer"
        case .result: return "Nog eentje"
        }
    }

    private var block: String? {
        if account.issue == .expired { return "quote.login" }
        guard account.connected else { return nil }
        if account.frozen { return PricingIssue.frozen.key }
        if offered.isEmpty || (studio.page == .choose && !offered.contains(studio.quality)) {
            return PricingIssue.unavailable.key
        }
        return nil
    }

    private var footer: some View {
        VStack(spacing: 12) {
            if studio.page == .confirm, studio.liveRequest != nil {
                QuoteActions(studio: studio, account: account, back: back)
            } else {
                if let message = block ?? studio.message ?? studio.photoIssue ?? (studio.page == .choose ? studio.swapIssue : nil) {
                    Label(LocalizedStringKey(message), systemImage: "exclamationmark.triangle")
                        .font(.subheadline).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
                } else if studio.page != .processing {
                    Text(LocalizedStringKey(account.connected ? "quote.notice" : "Geen upload, generatie of kosten."))
                        .font(.footnote).foregroundStyle(Ink.quiet)
                }
                Button(LocalizedStringKey(label)) {
                    if studio.page == .processing { back() }
                    else if account.connected && studio.page == .choose { studio.reviewForUpload() }
                    else if !account.connected || studio.page == .start {
                        studio.advance()
                        selectAvailable()
                    }
                }
                .buttonStyle(ActionStyle())
                .disabled(account.busy || block != nil || (studio.page != .processing && !studio.canContinue))
                .accessibilityIdentifier("primaryAction")
            }
        }.padding(.vertical, 14)
    }
}
