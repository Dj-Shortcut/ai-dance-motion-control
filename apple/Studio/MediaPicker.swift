import SwiftUI
import PhotosUI

#if os(iOS)
struct PickerTransfer: Transferable {
    let file: LocalFile
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .image) { item in
            try PickerTransfer(file: .copy(item.file, for: .photo))
        }
        FileRepresentation(importedContentType: .movie) { item in
            try PickerTransfer(file: .copy(item.file, for: .motion))
        }
    }
}

struct MediaPicker: ViewModifier {
    let studio: Studio
    @Binding var slot: Slot?
    @State private var current = Slot.photo
    @State private var photos = false
    @State private var files = false
    @State private var item: PhotosPickerItem?

    func body(content: Content) -> some View {
        content
            .confirmationDialog(LocalizedStringKey(slot?.title ?? "Bestand"), isPresented: Binding(
                get: { slot != nil }, set: { if !$0 { slot = nil } }
            )) {
                if let choice = slot {
                    Button("Fotobibliotheek") { current = choice; photos = true }
                    Button("Bestanden") { current = choice; files = true }
                }
            }
            .photosPicker(isPresented: $photos, selection: $item, matching: current == .photo ? .images : .videos)
            .onChange(of: item) { _, picked in
                guard let picked else { return }
                item = nil
                Task { [current] in
                    await studio.choose(current) {
                        guard let transfer = try await picked.loadTransferable(type: PickerTransfer.self)
                        else { throw StudioError.file }
                        return try await Reader.inspect(transfer.file, current)
                    }
                }
            }
            .fileImporter(isPresented: $files, allowedContentTypes: current.types) { result in
                if case .success(let url) = result {
                    Task { [current] in await studio.choose(current) { try await Reader.read(url, current) } }
                } else if case .failure(let error) = result, (error as? CocoaError)?.code != .userCancelled {
                    studio.message = StudioError.file.rawValue
                }
            }
    }
}
#endif
