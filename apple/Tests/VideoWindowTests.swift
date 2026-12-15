import AVFoundation
import XCTest
@testable import RIGStudio

final class VideoWindowTests: XCTestCase {
    // Give the picture and sound tracks independent lengths without shipping a new fixture.
    private func movie(in folder: URL, delay: Int64, videoSeconds: Int64 = 4,
                       audioSeconds: Int64 = 8) async throws -> URL {
        let sound = folder.appendingPathComponent("audio.caf")
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 8000, channels: 1))
        do {
            let audio = try AVAudioFile(forWriting: sound, settings: format.settings)
            let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 64000))
            buffer.frameLength = buffer.frameCapacity
            try XCTUnwrap(buffer.floatChannelData)[0].update(repeating: 0, count: Int(buffer.frameLength))
            try audio.write(from: buffer)
        }
        let source = AVURLAsset(url: try LocalFile.sample("Beweging", "mp4").url)
        let audio = AVURLAsset(url: sound)
        let edit = AVMutableComposition()
        for (asset, kind, seconds, offset) in [(source, AVMediaType.video, videoSeconds, delay), (audio, .audio, audioSeconds, 0)] {
            let tracks = try await asset.loadTracks(withMediaType: kind)
            let track = try XCTUnwrap(edit.addMutableTrack(withMediaType: kind, preferredTrackID: kCMPersistentTrackID_Invalid))
            let range = CMTimeRange(start: .zero, duration: CMTime(value: seconds, timescale: 1))
            try track.insertTimeRange(range, of: XCTUnwrap(tracks.first), at: CMTime(value: offset, timescale: 1))
        }
        let output = folder.appendingPathComponent("media.mov")
        let exporter = try XCTUnwrap(AVAssetExportSession(asset: edit, presetName: AVAssetExportPresetPassthrough))
        exporter.outputURL = output
        exporter.outputFileType = .mov
        await exporter.export()
        guard exporter.status == .completed else { throw exporter.error ?? StudioError.movie }
        return output
    }

    @MainActor
    func testOnlyPictureTimeCanBeSelectedAndPlayed() async throws {
        for delay: Int64 in [0, 1] {
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            defer { try? FileManager.default.removeItem(at: folder) }
            let url = try await movie(in: folder, delay: delay)
            let asset = AVURLAsset(url: url)
            let duration = try await asset.load(.duration)
            XCTAssertEqual(duration.seconds, 8, accuracy: 0.01)
            let motion = try await Reader.read(url, .motion)
            XCTAssertEqual(motion.seconds, 4, accuracy: 0.01)
            let studio = Studio()
            await studio.useSamples()
            await studio.choose(.motion) { motion }
            studio.advance()
            XCTAssertEqual(studio.maxLength, 4)
            XCTAssertEqual(studio.latestStart, 1)
            studio.configure(start: 7, length: 3)
            studio.advance()
            let chosen = try XCTUnwrap(studio.quote?.input.clip)
            XCTAssertEqual(chosen.start, 1)
            let edited = try await chosen.asset()
            let video = try await edited.loadTracks(withMediaType: .video)
            let span = try await XCTUnwrap(video.first).load(.timeRange)
            XCTAssertEqual(span.start.seconds, 0, accuracy: 0.01)
            XCTAssertEqual(span.duration.seconds, 3, accuracy: 0.01)
            let audio = try await edited.loadTracks(withMediaType: .audio)
            let segments = try await XCTUnwrap(audio.first).load(.segments)
            let segment = try XCTUnwrap(segments.first(where: { !$0.isEmpty }))
            XCTAssertEqual(segment.timeMapping.source.start.seconds, Double(delay) + 1, accuracy: 0.01)
            for start in [2.0, 5.0] {
                do {
                    _ = try await Clip(url: url, start: start, length: 3).asset()
                    XCTFail("Accepted a fragment with missing picture")
                } catch { XCTAssertEqual(error as? StudioError, .movie) }
            }
        }
    }

    func testQuoteIncludesAudioOnlyWhereTheSelectedFragmentHasSamples() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        let movie = try await movie(in: folder, delay: 0, videoSeconds: 8, audioSeconds: 3)
        let photo = try LocalFile.sample("Portret", "jpg")
        for (start, hasAudio) in [(4.0, false), (0.0, true)] {
            let input = Request(photo: photo.url, clip: Clip(url: movie, start: start, length: 3),
                                quality: .standard, samplePair: false)
            let prepared = try await QuoteMedia.prepare(input)
            let output = folder.appendingPathComponent("clip-\(start).mp4")
            try prepared.video.write(to: output)
            let asset = AVURLAsset(url: output)
            let audio = try await asset.loadTracks(withMediaType: .audio)
            let video = try await asset.loadTracks(withMediaType: .video)
            XCTAssertEqual(video.count, 1)
            XCTAssertEqual(audio.count, hasAudio ? 1 : 0)
        }
    }
}
