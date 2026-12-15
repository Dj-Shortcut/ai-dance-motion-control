import AVKit
import Foundation
import SwiftUI

/// A result belongs to one open account view. Neither the bearer token nor an
/// upstream URL is passed to the player. Drop the last reference to remove it.
final class AccountMovie: @unchecked Sendable {
    let url: URL
    fileprivate let asset: AVURLAsset
    private static let limit = 150 * 1024 * 1024

    private init(url: URL, asset: AVURLAsset) {
        self.url = url
        self.asset = asset
    }

    deinit { try? FileManager.default.removeItem(at: url) }

    static func fetch(_ request: URLRequest, session: URLSession) async throws -> AccountMovie {
        do {
            try Task.checkCancellation()
            guard request.httpMethod == "GET", request.url?.scheme == "https" else { throw AccountIssue.video }
            let (bytes, response) = try await session.bytes(for: request)
            defer { bytes.task.cancel() }
            guard let http = response as? HTTPURLResponse, http.url == request.url else { throw AccountIssue.video }
            if http.statusCode == 401 { throw AccountIssue.expired }
            let length = http.expectedContentLength
            guard http.statusCode == 200, http.mimeType?.lowercased() == "video/mp4",
                  length == -1 || (16...Int64(limit)).contains(length) else { throw AccountIssue.video }

            let url = FileManager.default.temporaryDirectory.appendingPathComponent("rig-watch-\(UUID().uuidString).mp4")
            try Data().write(to: url, options: .withoutOverwriting)
            var retained = false
            defer { if !retained { try? FileManager.default.removeItem(at: url) } }
            var permissions: [FileAttributeKey: Any] = [.posixPermissions: 0o600]
            #if os(iOS)
            permissions[.protectionKey] = FileProtectionType.complete
            #endif
            try FileManager.default.setAttributes(permissions, ofItemAtPath: url.path)
            try await write(bytes, length: length, to: url)
            try Task.checkCancellation()

            // Require a self-contained movie, never a playlist, alias or reference movie.
            let asset = AVURLAsset(url: url, options: [
                AVURLAssetOverrideMIMETypeKey: "video/mp4",
                AVURLAssetReferenceRestrictionsKey: NSNumber(value: AVAssetReferenceRestrictions.forbidAll.rawValue)
            ])
            let seconds = try await asset.load(.duration).seconds
            guard seconds.isFinite, seconds > 0, try await asset.load(.isPlayable),
                  try await asset.loadTracks(withMediaType: .video).first != nil else { throw AccountIssue.video }
            let frames = AVAssetImageGenerator(asset: asset)
            frames.maximumSize = CGSize(width: 128, height: 128)
            _ = try await frames.image(at: .zero)
            try Task.checkCancellation()
            retained = true
            return AccountMovie(url: url, asset: asset)
        } catch AccountIssue.expired {
            throw AccountIssue.expired
        } catch {
            if Task.isCancelled { throw CancellationError() }
            throw AccountIssue.video
        }
    }

    private static func write(_ bytes: URLSession.AsyncBytes, length: Int64, to file: URL) async throws {
        let handle = try FileHandle(forWritingTo: file)
        defer { try? handle.close() }
        var chunk = Data()
        chunk.reserveCapacity(64 * 1024)
        var count = 0
        for try await byte in bytes {
            guard count < limit else { throw AccountIssue.video }
            count += 1
            chunk.append(byte)
            if count == 12 && !chunk[4..<8].elementsEqual("ftyp".utf8) { throw AccountIssue.video }
            if chunk.count == 64 * 1024 {
                try Task.checkCancellation()
                try handle.write(contentsOf: chunk)
                chunk.removeAll(keepingCapacity: true)
            }
        }
        guard count >= 16, length == -1 || length == Int64(count) else { throw AccountIssue.video }
        if !chunk.isEmpty { try handle.write(contentsOf: chunk) }
    }
}

struct AccountMoviePlayer: View {
    let movie: AccountMovie
    @State private var player: AVPlayer?

    var body: some View {
        ZStack {
            Color.black
            if let player {
                #if os(macOS)
                MacPlayer(player: player)
                #else
                VideoPlayer(player: player)
                #endif
            }
        }
        .clipShape(.rect(cornerRadius: 16))
        .onChange(of: movie.url, initial: true) { _, _ in
            stop()
            let next = AVPlayer(playerItem: AVPlayerItem(asset: movie.asset))
            next.allowsExternalPlayback = false
            player = next
            next.play()
        }
        .onDisappear { stop() }
    }

    private func stop() {
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
    }
}
