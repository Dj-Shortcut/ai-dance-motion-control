import SwiftUI

struct UploadReview: View {
    let studio: Studio
    let account: AccountModel
    let input: Request
    let photo: Media
    let height: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("quote.title").font(.title.bold()).accessibilityAddTraits(.isHeader)
            HStack {
                if input.quality != .swap { Text("Op je foto"); Text("·") }
                Text(LocalizedStringKey(input.quality.rawValue))
                Text("· \(input.clip.length) s")
            }.foregroundStyle(Ink.quiet)
        }
        PreviewPair(photo: photo, crop: input.photoCrop, clip: input.clip, height: min(height, 215))
        if account.serverQuote == nil && account.stage == nil {
            Button { studio.toggleConsent() } label: {
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: studio.consent ? "checkmark.square.fill" : "square")
                        .foregroundStyle(Ink.mint).font(.title2)
                    Text(LocalizedStringKey(input.quality == .swap ? "quote.faceConsent" : "quote.consent"))
                        .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                }.frame(maxWidth: .infinity, minHeight: 46, alignment: .leading).contentShape(.rect)
            }.buttonStyle(.plain).accessibilityIdentifier("uploadConsent")
                .accessibilityValue(Text(LocalizedStringKey(studio.consent ? "Aan" : "Uit")))
            Text(LocalizedStringKey(input.quality == .swap ? "quote.three" : "quote.two"))
                .font(.subheadline).foregroundStyle(Ink.quiet).fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct QuoteActions: View {
    let studio: Studio
    let account: AccountModel
    let back: () -> Void
    @Environment(\.locale) private var locale

    private func amount(_ price: ServerQuote.Price) -> Text {
        switch price {
        case .videos(let count):
            return Text(LocalizedStringKey(count == 1 ? "1 video" : "2 video's"))
        case .dollars(let micros):
            let amount = Decimal(micros) / 1_000_000
            let format = Decimal.FormatStyle.Currency(code: "USD", locale: locale)
                .precision(.fractionLength(2...6))
            return Text(verbatim: amount.formatted(format))
        }
    }

    var body: some View {
        if let result = account.serverQuote {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(LocalizedStringKey(account.config?.owner == true ? "quote.estimate" : "quote.price"))
                    Spacer()
                    amount(result.price).foregroundStyle(Ink.mint).accessibilityIdentifier("serverPrice")
                }.font(.title3.bold())
                HStack {
                    Text("quote.valid")
                    Text(result.expires, style: .time)
                }.font(.subheadline).foregroundStyle(Ink.quiet)
            }.padding(16).background(Ink.panel, in: .rect(cornerRadius: 16))
            Text("quote.notice").font(.footnote).foregroundStyle(Ink.quiet)
            Button("quote.edit", action: back).buttonStyle(ActionStyle())
        } else if let stage = account.stage {
            ProgressView(LocalizedStringKey(stage == .preparing ? "quote.preparing" : "quote.uploading"))
            Button("Annuleer", action: back).buttonStyle(ActionStyle())
        } else {
            if let error = account.pricingIssue {
                Label(LocalizedStringKey(error.key), systemImage: "exclamationmark.triangle")
                    .font(.subheadline).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
            } else {
                Text("quote.notice").font(.footnote).foregroundStyle(Ink.quiet)
            }
            Button("quote.action") { account.requestPrice(in: studio) }
                .buttonStyle(ActionStyle())
                .disabled(!studio.consent || account.busy || !account.connected || account.frozen ||
                          account.config?.offered.contains(studio.quality) != true)
                .accessibilityIdentifier("requestPrice")
        }
    }
}
