import XCTest
import AVFoundation
@testable import RIGStudio

final class AlphaTests: XCTestCase {
    func testAlphaAndBundledExamples() async throws {
        XCTAssertEqual(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String, "0.2.26")
        XCTAssertEqual(Bundle.main.infoDictionary?["CFBundleVersion"] as? String, "28")
        for mode in [Quality.standard, .swap] {
            let video = try LocalFile.sample(mode.example, "mp4")
            let example = try await Reader.inspect(video, .motion)
            XCTAssertEqual(example.seconds, 8, accuracy: 0.02)
            let generator = AVAssetImageGenerator(asset: AVURLAsset(url: video.url))
            let (last, _) = try await generator.image(at: CMTime(seconds: 7, preferredTimescale: 600))
            XCTAssertGreaterThan(last.height, 100)
        }
    }

    @MainActor
    func testSwapCannotBypassMediaChecks() async throws {
        let studio = Studio()
        await studio.useSamples()
        studio.advance()
        studio.configure(quality: .pro)
        studio.configure(quality: .swap)
        XCTAssertEqual(studio.quality.cost, 2)
        XCTAssertEqual(studio.maxLength, 8)
        XCTAssertFalse(studio.canContinue)
        XCTAssertNotNil(studio.swapIssue)
        await studio.checkFace()
        XCTAssertNotNil(studio.face)
        XCTAssertFalse(studio.canContinue)
        studio.advance()
        XCTAssertEqual(studio.page, .choose)
        studio.back()
        studio.crop(CGRect(x: 0, y: 0, width: 0.5, height: 1), for: .photo)
        XCTAssertNil(studio.face)
        XCTAssertFalse(studio.canContinue)
        XCTAssertNotNil(studio.photoIssue)
        studio.crop(.wholeFrame, for: .photo)
        XCTAssertTrue(studio.canContinue)
        studio.advance()
        studio.configure(quality: studio.photoQuality)
        XCTAssertEqual(studio.quality, .pro)
        XCTAssertNil(studio.swapIssue)
        XCTAssertTrue(studio.canContinue)
    }

    @MainActor
    func testRealCropAndTimeRangeReachThePlayer() async throws {
        let studio = Studio()
        await studio.useSamples()
        let box = CGRect(x: 0, y: 0.25, width: 1, height: 0.5)
        studio.crop(box, for: .motion)
        studio.advance()
        studio.configure(start: 2, length: 5)
        studio.advance()
        let quote = try XCTUnwrap(studio.quote)
        XCTAssertFalse(quote.input.samplePair)
        XCTAssertEqual(quote.input.clip.crop, box)
        let item = try await quote.input.clip.playerItem()
        let composition = try XCTUnwrap(item.videoComposition)
        let size = try XCTUnwrap(studio.motion?.size)
        XCTAssertEqual(composition.renderSize.height, size.height / 2, accuracy: 1)
        let duration = try await item.asset.load(.duration)
        XCTAssertEqual(duration.seconds, 5, accuracy: 0.01)
        let frames = AVAssetImageGenerator(asset: item.asset)
        frames.videoComposition = composition
        let (frame, _) = try await frames.image(at: CMTime(seconds: 1, preferredTimescale: 600))
        XCTAssertEqual(CGFloat(frame.height), composition.renderSize.height, accuracy: 1)
    }

    @MainActor
    func testStartUsesTenthsAndPreservesWholeSeconds() async throws {
        let studio = Studio()
        await studio.useSamples()
        studio.advance()
        studio.configure(start: 1.49)
        XCTAssertEqual(studio.start, 1.4, accuracy: 0.001)
        XCTAssertEqual(studio.length, 6)
        studio.configure(length: 5)
        studio.configure(quality: .pro)
        XCTAssertEqual(studio.length, 5)
        studio.advance()
        XCTAssertEqual(studio.quote?.input.clip.start, 1.4)
        XCTAssertEqual(studio.quote?.input.clip.length, 5)
    }

    func testLanguageResources() throws {
        var dictionaries: [[String: String]] = []
        for lang in ["nl", "en", "fr"] {
            let path = try XCTUnwrap(Bundle.main.url(forResource: "Localizable", withExtension: "strings",
                                                    subdirectory: nil, localization: lang))
            let dict = try PropertyListSerialization.propertyList(from: Data(contentsOf: path), format: nil)
            dictionaries.append(try XCTUnwrap(dict as? [String: String]))
        }
        for table in dictionaries {
            XCTAssertEqual(Set(table.keys), Set(dictionaries[0].keys))
            XCTAssertFalse(table.values.contains(""))
        }
        XCTAssertEqual(Set(dictionaries.compactMap { $0["Kies foto"] }).count, 3)
    }
}
