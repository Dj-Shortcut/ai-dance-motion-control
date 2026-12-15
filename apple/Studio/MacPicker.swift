#if os(macOS)
import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct DroppedFiles {
    private(set) var photo: URL?
    private(set) var movie: URL?

    init(_ urls: [URL]) throws {
        guard (1...2).contains(urls.count) else { throw StudioError.drop }
        for url in urls {
            guard url.isFileURL, let type = UTType(filenameExtension: url.pathExtension) else {
                throw StudioError.drop
            }
            if Slot.photo.types.contains(type), photo == nil { photo = url }
            else if Slot.motion.types.contains(type), movie == nil { movie = url }
            else { throw StudioError.drop }
        }
    }
}

struct MediaPicker: ViewModifier {
    let studio: Studio
    @Binding var slot: Slot?
    @Environment(\.locale) private var locale
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .onChange(of: slot) { _, choice in
                guard let choice else { return }
                slot = nil
                present(choice)
            }
            .overlay {
                if hovering && studio.page == .start {
                    RoundedRectangle(cornerRadius: 22)
                        .fill(Ink.mint.opacity(0.06))
                        .strokeBorder(Ink.mint, style: StrokeStyle(lineWidth: 2, dash: [8, 6]))
                        .padding(8).allowsHitTesting(false)
                }
            }
            .dropDestination(for: URL.self) { urls, _ in
                guard studio.page == .start, !studio.loading else { return false }
                guard (try? DroppedFiles(urls)) != nil else {
                    studio.message = StudioError.drop.rawValue
                    return false
                }
                Task { await studio.importDrop(urls) }
                return true
            } isTargeted: { hovering = $0 }
    }

    private func present(_ choice: Slot) {
        guard let window = NSApplication.shared.keyWindow else {
            studio.message = StudioError.file.rawValue
            return
        }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = choice.types
        panel.message = choice == .photo
            ? String(localized: "Kies een foto", locale: locale)
            : String(localized: "Kies een video", locale: locale)
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let url = panel.url else { return }
            Task { await studio.choose(choice) { try await Reader.read(url, choice) } }
        }
    }
}
#endif
