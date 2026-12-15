import AVFoundation
import XCTest
@testable import RIGStudio

final class StudioTests: XCTestCase {
    @MainActor
    func testCropMustStillHave340PixelsAfterTheUprightDecodeLimit() async throws {
        let (photo, video) = try await Reader.samples()
        let studio = Studio()
        await studio.choose(.motion) { video }
        for size in [CGSize(width: 8064, height: 6048), CGSize(width: 6048, height: 8064)] {
            await studio.choose(.photo) {
                Media(file: photo.file, preview: photo.preview, seconds: 0, isSample: false, size: size, fps: 0)
            }
            // Enough pixels in the source, only 328 × 246 after decoding.
            studio.crop(CGRect(x: 0, y: 0, width: 0.08, height: 0.08), for: .photo)
            XCTAssertNotNil(studio.photoIssue)
            XCTAssertFalse(studio.canContinue)
            studio.crop(CGRect(x: 0, y: 0, width: 0.12, height: 0.12), for: .photo)
            XCTAssertNil(studio.photoIssue)
            XCTAssertTrue(studio.canContinue)
        }
        let square = CGSize(width: 8192, height: 8192)
        for side in [339, 340] {
            let fraction = CGFloat(side) / 4096
            let crop = CGRect(x: 0, y: 0, width: fraction, height: fraction)
            XCTAssertEqual(QuoteMedia.acceptsPhotoCrop(crop, source: square), side == 340)
        }
    }

    func testBundledMediaAndSelectedRangeArePlayable() async throws {
        let (photo, motion) = try await Reader.samples()
        XCTAssertEqual(photo.file.url, Bundle.main.url(forResource: "Portret", withExtension: "jpg"))
        XCTAssertEqual(motion.file.url, Bundle.main.url(forResource: "Beweging", withExtension: "mp4"))
        XCTAssertTrue(photo.isSample && motion.isSample)
        XCTAssertGreaterThanOrEqual(min(photo.preview.width, photo.preview.height), 340)
        XCTAssertGreaterThan(motion.preview.height, motion.preview.width)
        XCTAssertEqual(motion.seconds, 8, accuracy: 0.01)

        let edit = try await Clip(url: motion.file.url, start: 5, length: 3).asset()
        let duration = try await edit.load(.duration)
        let tracks = try await edit.loadTracks(withMediaType: .video)
        XCTAssertEqual(duration.seconds, 3, accuracy: 0.01)
        XCTAssertEqual(tracks.count, 1)
        let timeRange = try await XCTUnwrap(tracks.first).load(.timeRange)
        XCTAssertEqual(timeRange.start.seconds, 0, accuracy: 0.01)
    }

    func testRejectsWrongTypeEmptyAndDisguisedFiles() async throws {
        let portrait = try LocalFile.sample("Portret", "jpg")
        XCTAssertThrowsError(try LocalFile.copy(portrait.url, for: .motion)) {
            XCTAssertEqual($0 as? StudioError, .movie)
        }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        let photo = folder.appendingPathComponent("bad.jpg")
        let movie = folder.appendingPathComponent("bad.mp4")
        try Data().write(to: photo)
        XCTAssertThrowsError(try LocalFile.copy(photo, for: .photo)) {
            XCTAssertEqual($0 as? StudioError, .file)
        }
        try Data("unreadable".utf8).write(to: photo)
        try Data("#EXTM3U\n#EXT-X-VERSION:3".utf8).write(to: movie)
        for (url, slot, expected) in [(photo, Slot.photo, StudioError.photo), (movie, .motion, .movie)] {
            do {
                _ = try await Reader.read(url, slot)
                XCTFail("Accepted invalid media")
            } catch {
                XCTAssertEqual(error as? StudioError, expected)
            }
        }
    }

    func testOnlyTemporaryCopyIsRemoved() throws {
        let original = try LocalFile.sample("Beweging", "mp4").url
        var copy: LocalFile? = try LocalFile.copy(original, for: .motion)
        let imported = try XCTUnwrap(copy?.url)
        XCTAssertNotEqual(imported, original)
        XCTAssertTrue(FileManager.default.contentsEqual(atPath: original.path, andPath: imported.path))
        copy = nil
        XCTAssertFalse(FileManager.default.fileExists(atPath: imported.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: original.path))
    }

    func testQuoteBoundariesAndFixedCosts() throws {
        let photo = try LocalFile.sample("Portret", "jpg").url
        let movie = try LocalFile.sample("Beweging", "mp4").url
        func quote(_ quality: Quality, _ length: Int, start: Double = 0, duration: Double = 12) throws -> Quote {
            let input = Request(photo: photo, clip: Clip(url: movie, start: start, length: length),
                                quality: quality, samplePair: false)
            return try LocalServer().quote(for: input, duration: duration)
        }
        XCTAssertEqual(try quote(.standard, 3).cost, 1)
        XCTAssertEqual(try quote(.standard, 9, start: 3).cost, 1)
        XCTAssertEqual(try quote(.pro, 3).cost, 2)
        XCTAssertEqual(try quote(.pro, 10, start: 2).cost, 2)
        XCTAssertThrowsError(try quote(.standard, 10))
        XCTAssertThrowsError(try quote(.pro, 11))
        XCTAssertThrowsError(try quote(.standard, 2))
        XCTAssertThrowsError(try quote(.standard, 3, start: -1))
        XCTAssertThrowsError(try quote(.pro, 5, start: 3, duration: 7.99))
        XCTAssertThrowsError(try quote(.standard, 3, duration: .nan))
        XCTAssertThrowsError(try quote(.standard, 3, duration: .infinity))
    }

    @MainActor
    func testSelectionBackAndConsentInvalidation() async throws {
        let studio = Studio()
        XCTAssertFalse(studio.canContinue)
        studio.advance()
        XCTAssertEqual(studio.page, .start)
        await studio.useSamples()
        studio.advance()
        studio.configure(quality: .pro, start: 99, length: 1)
        XCTAssertEqual(studio.start, 5)
        XCTAssertEqual(studio.length, 3)
        let selection = try XCTUnwrap(studio.input)
        studio.advance()
        XCTAssertEqual(studio.quote?.cost, 2)
        XCTAssertFalse(studio.canContinue)
        studio.advance()
        XCTAssertEqual(studio.page, .confirm)
        studio.toggleConsent()
        XCTAssertTrue(studio.canContinue)
        studio.back()
        XCTAssertNil(studio.quote)
        XCTAssertFalse(studio.consent)
        studio.back()
        XCTAssertEqual(studio.input, selection)
        studio.advance()
        studio.configure(quality: .standard, start: -1, length: 12)
        XCTAssertEqual(studio.start, 0)
        XCTAssertEqual(studio.length, 8)
        studio.advance()
        XCTAssertEqual(studio.quote?.cost, 1)
        XCTAssertFalse(studio.canContinue)
    }

    @MainActor
    func testSampleSuccessAndRestart() async throws {
        let studio = Studio()
        await studio.useSamples()
        studio.advance()
        studio.configure(quality: .pro, start: 2, length: 4)
        studio.advance()
        studio.toggleConsent()
        studio.advance()
        XCTAssertEqual(studio.page, .processing)
        XCTAssertFalse(studio.canContinue)
        await studio.run()
        XCTAssertEqual(studio.page, .result)
        let output = try XCTUnwrap(studio.output)
        XCTAssertEqual(output.url, Bundle.main.url(forResource: "rig-voorbeeld-op-je-foto-v1", withExtension: "mp4"))
        XCTAssertEqual(output.start, 2)
        XCTAssertEqual(output.length, 4)
        studio.advance()
        XCTAssertEqual(studio.page, .start)
        XCTAssertNil(studio.photo)
        XCTAssertNil(studio.motion)
        XCTAssertNil(studio.output)
        XCTAssertNil(studio.quote)
        XCTAssertEqual(studio.quality, .standard)
        XCTAssertFalse(studio.consent)
        XCTAssertFalse(studio.canContinue)
    }

    @MainActor
    func testImportedMovieReplaysOwnSelectionAndFailedReplacementPreservesIt() async throws {
        let studio = Studio()
        let url = try LocalFile.sample("Beweging", "mp4").url
        await studio.choose(.motion) { try await Reader.read(url, .motion) }
        XCTAssertFalse(studio.canContinue)
        let image = try LocalFile.sample("Portret", "jpg").url
        await studio.choose(.photo) { try await Reader.read(image, .photo) }
        let selected = try XCTUnwrap(studio.input)
        XCTAssertFalse(selected.samplePair)
        XCTAssertNotEqual(selected.clip.url, url)
        await studio.choose(.motion) { throw StudioError.short }
        XCTAssertEqual(studio.message, StudioError.short.rawValue)
        XCTAssertEqual(studio.input, selected)
        studio.advance()
        studio.configure(start: 3, length: 4)
        studio.advance()
        studio.toggleConsent()
        studio.advance()
        await studio.run()
        XCTAssertEqual(studio.output, Clip(url: selected.clip.url, start: 3, length: 4))
        XCTAssertEqual(studio.page, .result)
    }

    @MainActor
    func testFailureRequiresNewConsentAndIgnoresDuplicateAndStaleResults() async throws {
        let service = InterruptedService()
        let studio = Studio(server: service)
        service.studio = studio
        await studio.useSamples()
        let input = try XCTUnwrap(studio.input)
        studio.advance()
        studio.advance()
        studio.toggleConsent()
        studio.advance()
        await studio.run()
        XCTAssertEqual(service.calls, 1)
        XCTAssertEqual(studio.page, .confirm)
        XCTAssertEqual(studio.message, StudioError.processing.rawValue)
        XCTAssertEqual(studio.input, input)
        XCTAssertFalse(studio.canContinue)
        await studio.run()
        XCTAssertEqual(service.calls, 1)
        studio.toggleConsent()
        studio.advance()
        await studio.run()
        XCTAssertEqual(service.calls, 2)
        XCTAssertEqual(studio.page, .choose)
        XCTAssertNil(studio.output)
        XCTAssertNil(studio.quote)
        XCTAssertNil(studio.message)
    }
}

// Re-enter run while the original request is suspended, then return after Back on retry.
@MainActor
private final class InterruptedService: StudioService {
    weak var studio: Studio?
    private(set) var calls = 0

    nonisolated func quote(for input: Request, duration: Double) throws -> Quote {
        try LocalServer().quote(for: input, duration: duration)
    }

    func process(_ quote: Quote) async throws -> Clip {
        calls += 1
        if calls == 1 {
            await studio?.run()
            throw StudioError.processing
        }
        studio?.back()
        return quote.input.clip
    }
}
