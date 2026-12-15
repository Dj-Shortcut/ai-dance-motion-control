#if os(macOS)
import XCTest
@testable import RIGStudio

final class MacDropTests: XCTestCase {
    @MainActor
    func testFinderPairInAnyOrderAndSingleFile() async throws {
        let photo = try LocalFile.sample("Portret", "jpg").url
        let movie = try LocalFile.sample("Beweging", "mp4").url
        let studio = Studio()
        await studio.importDrop([movie, photo])
        XCTAssertTrue(studio.canContinue)
        XCTAssertEqual(studio.duration, 8)
        let first = try XCTUnwrap(studio.input)
        XCTAssertFalse(first.samplePair)
        await studio.importDrop([photo])
        XCTAssertNotEqual(first.photo, studio.input?.photo)
        XCTAssertEqual(first.clip, studio.input?.clip)
        await studio.importDrop([photo, movie])
        XCTAssertNotEqual(first.clip, studio.input?.clip)
    }

    @MainActor
    func testInvalidDropCannotPartiallyReplaceSelection() async throws {
        let studio = Studio()
        await studio.useSamples()
        let input = try XCTUnwrap(studio.input)
        let invalid = FileManager.default.temporaryDirectory.appendingPathComponent("missing-rig.mp4")
        await studio.importDrop([input.photo, invalid])
        XCTAssertNotNil(studio.message)
        XCTAssertEqual(studio.input, input)
        XCTAssertThrowsError(try DroppedFiles([]))
        XCTAssertThrowsError(try DroppedFiles([input.photo, input.photo]))
        XCTAssertThrowsError(try DroppedFiles([input.clip.url, input.clip.url]))
        XCTAssertThrowsError(try DroppedFiles([input.clip.url, input.photo, input.clip.url]))
        XCTAssertThrowsError(try DroppedFiles([XCTUnwrap(URL(string: "https://example.invalid/a.mov"))]))
    }
}
#endif
