import AVKit
import ImageIO
import SwiftUI

enum Ink {
    static let base = Color(red: 0.063, green: 0.078, blue: 0.086)
    static let panel = Color(red: 0.11, green: 0.133, blue: 0.146)
    static let white = Color(red: 0.94, green: 0.965, blue: 0.954)
    static let quiet = Color(red: 0.69, green: 0.735, blue: 0.724)
    static let mint = Color(red: 0.56, green: 0.89, blue: 0.72)
}

struct ActionStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(enabled ? Ink.base : Ink.quiet)
            .frame(maxWidth: .infinity, minHeight: 55)
            .background(enabled ? Ink.mint : Color.white.opacity(0.10), in: .rect(cornerRadius: 16))
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

struct MediaTile: View {
    let slot: Slot
    let media: Media?
    var crop: CGRect = .wholeFrame
    let height: CGFloat
    let action: () -> Void
    var photo: Bool { slot == .photo }
    var color: Color { photo ? Ink.mint : Color(red: 0.78, green: 0.74, blue: 1) }

    var body: some View {
        Button(action: action) {
            ZStack {
                if let media {
                    Color.black.opacity(0.3)
                    Image(decorative: media.cropped(crop) ?? media.preview, scale: 1)
                        .resizable().scaledToFit()
                    VStack {
                        HStack {
                            Spacer()
                            Image(systemName: "arrow.triangle.2.circlepath")
                                .font(.subheadline.bold()).padding(9)
                                .background(.black.opacity(0.62), in: Circle())
                        }
                        Spacer()
                    }.padding(10)
                } else {
                    LinearGradient(colors: [color.opacity(0.15), Ink.panel], startPoint: .topLeading, endPoint: .bottomTrailing)
                    VStack(spacing: 17) {
                        Image(systemName: photo ? "photo.on.rectangle.angled" : "video.fill")
                            .font(.system(size: 33, weight: .medium)).foregroundStyle(color)
                            .accessibilityHidden(true)
                        Text(LocalizedStringKey(photo ? "Kies foto" : "Kies video")).font(.headline)
                    }
                    VStack {
                        HStack {
                            Spacer()
                            Image(systemName: "plus").font(.callout.weight(.medium))
                                .padding(7).background(.white.opacity(0.09), in: Circle())
                        }
                        Spacer()
                    }.padding(12)
                }
            }
            .frame(maxWidth: .infinity).frame(height: height)
            .clipShape(.rect(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(color.opacity(0.22)))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(LocalizedStringKey((media == nil ? "Kies " : "Vervang ") + (photo ? "foto" : "video")))
        .accessibilityIdentifier(slot.rawValue)
    }
}

#if os(macOS)
// Use AppKit directly. The SwiftUI VideoPlayer bridge can abort while resolving
// _AVKit_SwiftUI metadata on the M1 test machine.
private struct MacPlayer: NSViewRepresentable {
    let player: AVPlayer

    func makeNSView(context: Context) -> AVPlayerView {
        let view = AVPlayerView()
        view.controlsStyle = .inline
        view.videoGravity = .resizeAspect
        view.player = player
        return view
    }

    func updateNSView(_ view: AVPlayerView, context: Context) {
        if view.player !== player { view.player = player }
    }

    static func dismantleNSView(_ view: AVPlayerView, coordinator: ()) {
        view.player?.pause()
        view.player = nil
    }
}
#endif

struct ClipPlayer: View {
    let clip: Clip
    @State private var player: AVPlayer?
    @State private var error = false
    @State private var attempt = 0

    var body: some View {
        ZStack {
            Color.black
            if error {
                VStack(spacing: 10) {
                    Text("Afspelen mislukt.").foregroundStyle(Ink.quiet)
                    Button("Probeer opnieuw") { attempt += 1 }.foregroundStyle(Ink.mint)
                }
            } else if let player {
                #if os(macOS)
                MacPlayer(player: player)
                #else
                VideoPlayer(player: player)
                #endif
            } else {
                ProgressView()
            }
        }
        .clipShape(.rect(cornerRadius: 16))
        .task(id: clip) { await prepare() }
        .task(id: attempt) { if attempt > 0 { await prepare() } }
        .onDisappear { player?.pause() }
    }

    private func prepare() async {
        player?.pause()
        player = nil
        error = false
        do {
            let item = try await clip.playerItem()
            guard !Task.isCancelled else { return }
            player = AVPlayer(playerItem: item)
        } catch { if !Task.isCancelled { self.error = true } }
    }
}

struct PreviewPair: View {
    let photo: Media
    var crop: CGRect = .wholeFrame
    let clip: Clip
    let height: CGFloat
    var body: some View {
        HStack(spacing: 10) {
            ZStack {
                Color.black
                Image(decorative: photo.cropped(crop) ?? photo.preview, scale: 1).resizable().scaledToFit()
            }
            .frame(maxWidth: .infinity)
            .clipShape(.rect(cornerRadius: 16))
            .accessibilityLabel("Foto")
            ClipPlayer(clip: clip).frame(maxWidth: .infinity)
        }.frame(height: height)
    }
}

struct SampleButton: View {
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 16) {
                if let url = Bundle.main.url(forResource: "Portret", withExtension: "jpg"),
                   let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                   let image = CGImageSourceCreateImageAtIndex(source, 0, nil) {
                    Image(decorative: image, scale: 1)
                    .resizable().scaledToFill().frame(width: 50, height: 62)
                    .clipShape(.rect(cornerRadius: 10))
                    .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 5) {
                    Text("Gebruik testbestanden").font(.headline)
                    Text("Dans • 8 sec.").font(.subheadline).foregroundStyle(Ink.quiet)
                }
                Spacer(minLength: 0)
                Image(systemName: "play.circle").font(.title2).foregroundStyle(Ink.mint)
            }.padding(12).background(Ink.panel, in: .rect(cornerRadius: 17)).contentShape(.rect)
        }.buttonStyle(.plain).accessibilityIdentifier("loadSample")
    }
}
