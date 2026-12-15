import AVFoundation
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import RIGStudio

final class QuoteMediaTests: XCTestCase {
    private func selection(start: Double = 5, length: Int = 3, quality: Quality = .standard,
                           crop: CGRect = .wholeFrame) throws -> Request {
        Request(photo: try LocalFile.sample("Portret", "jpg").url,
                clip: Clip(url: try LocalFile.sample("Beweging", "mp4").url,
                           start: start, length: length, crop: crop),
                quality: quality, samplePair: false, photoCrop: crop)
    }

    func testUprightSampleUsesRIGsPortraitPathWithoutEXIF() async throws {
        let pair = try await QuoteMedia.prepare(selection(start: 0, length: 8))
        let image = try XCTUnwrap(CGImageSourceCreateWithData(pair.photo as CFData, nil))
        let frame = try XCTUnwrap(CGImageSourceCreateImageAtIndex(image, 0, nil))
        XCTAssertEqual(frame.width, 456)
        XCTAssertEqual(frame.height, 816)
        let scan = try XCTUnwrap(pair.photo.range(of: Data([0xff, 0xda])))
        let header = pair.photo[..<scan.lowerBound]
        XCTAssertNil(header.range(of: Data([0xff, 0xe1])))
        XCTAssertNil(header.range(of: Data([0xff, 0xed])))
    }

    func testRealCroppedDerivativesWithThreeSecondBoundary() async throws {
        let crop = CGRect(x: 0, y: 0.25, width: 1, height: 0.5)
        let input = try selection(crop: crop)
        let result = try await QuoteMedia.prepare(input)
        XCTAssertNil(result.face)
        XCTAssertLessThanOrEqual(result.video.count, 16 * 1024 * 1024)
        XCTAssertLessThanOrEqual(result.photo.count, 16 * 1024 * 1024)
        XCTAssertNotEqual(result.photo, try Data(contentsOf: input.photo))
        let image = try XCTUnwrap(CGImageSourceCreateWithData(result.photo as CFData, nil))
        XCTAssertEqual(CGImageSourceGetType(image) as String?, UTType.jpeg.identifier)
        let attributes = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any])
        XCTAssertNil(attributes[kCGImagePropertyGPSDictionary])
        XCTAssertNil(attributes[kCGImagePropertyExifDictionary])
        XCTAssertNil(attributes[kCGImagePropertyIPTCDictionary])
        XCTAssertEqual(attributes[kCGImagePropertyPixelWidth] as? Int, 456)
        XCTAssertEqual(attributes[kCGImagePropertyPixelHeight] as? Int, 408)

        let url = FileManager.default.temporaryDirectory.appendingPathComponent("quote-test-\(UUID()).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        try result.video.write(to: url)
        let asset = AVURLAsset(url: url)
        let tracks = try await asset.load(.tracks)
        XCTAssertEqual(tracks.count, 1)
        let track = try XCTUnwrap(tracks.first)
        let dimensions = try await track.load(.naturalSize)
        XCTAssertEqual(dimensions, CGSize(width: 456, height: 408))
        let descriptions = try await track.load(.formatDescriptions)
        XCTAssertEqual(descriptions.first?.mediaSubType, .h264)
        let seconds = try await track.load(.timeRange).duration.seconds
        XCTAssertEqual(seconds, 94.0 / 30, accuracy: 0.005)
        let rate = try await track.load(.nominalFrameRate)
        XCTAssertEqual(rate, 30, accuracy: 0.01)
        let frame = AVAssetImageGenerator(asset: asset)
        frame.requestedTimeToleranceBefore = .zero
        frame.requestedTimeToleranceAfter = .zero
        let (last, _) = try await frame.image(at: CMTime(value: 93, timescale: 30))
        XCTAssertEqual(last.height, 408)
    }

    func testNoVideoUploadForInvalidRangeOrTooSmallCrop() async throws {
        for input in [try selection(length: 2), try selection(start: 5.1),
                      try selection(crop: CGRect(x: 0, y: 0, width: 0.5, height: 1)),
                      try selection(quality: .swap)] {
            do {
                _ = try await QuoteMedia.prepare(input)
                XCTFail("Accepted invalid selection")
            } catch {
                XCTAssertTrue(error is StudioError)
            }
        }
    }

    func testCloseUpStaysInsideChosenPhotoAndPreservesMinimumSize() throws {
        let pixels = CGSize(width: 1200, height: 1600)
        let preview = CGSize(width: 600, height: 800)
        let box = QuoteMedia.closeUp(CGRect(x: 570, y: 10, width: 30, height: 40),
                                     preview: preview, pixels: pixels)
        XCTAssertEqual(box, CGRect(x: 860, y: 0, width: 340, height: 340))
        let tall = QuoteMedia.closeUp(CGRect(x: 150, y: 500, width: 125, height: 200),
                                      preview: preview, pixels: pixels)
        XCTAssertEqual(tall.width, 880, accuracy: 1)
        XCTAssertEqual(tall.height, tall.width)
        XCTAssertTrue(CGRect(origin: .zero, size: pixels).contains(tall))
    }

    func testCancelledPreparationReturnsNoDerivatives() async throws {
        let input = try selection()
        let attempt = Task { try await QuoteMedia.prepare(input) }
        attempt.cancel()
        do {
            _ = try await attempt.value
            XCTFail("Cancelled preparation produced data")
        } catch {
            XCTAssertTrue(error is CancellationError)
        }
    }
}
