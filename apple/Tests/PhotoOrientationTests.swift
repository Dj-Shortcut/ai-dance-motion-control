import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import RIGStudio

final class PhotoOrientationTests: XCTestCase {
    @MainActor
    func testCropUsesUprightFullSizeEvenWhenPreviewIsScaled() async throws {
        let context = try XCTUnwrap(CGContext(data: nil, width: 2048, height: 1024, bitsPerComponent: 8,
            bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        let image = try XCTUnwrap(context.makeImage())
        for orientation in [6, 1] {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".jpg")
            defer { try? FileManager.default.removeItem(at: url) }
            let destination = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil))
            CGImageDestinationAddImage(destination, image, [kCGImagePropertyOrientation: orientation] as CFDictionary)
            XCTAssertTrue(CGImageDestinationFinalize(destination))

            let photo = try await Reader.read(url, .photo)
            let portrait = orientation == 6
            XCTAssertEqual(photo.size, portrait ? CGSize(width: 1024, height: 2048) : CGSize(width: 2048, height: 1024))
            XCTAssertEqual(photo.preview.width, portrait ? 800 : 1600)
            XCTAssertEqual(photo.preview.height, portrait ? 1600 : 800)

            let studio = Studio()
            await studio.choose(.photo) { photo }
            // The central square would be rejected as a 4:1 crop if the axes were reversed.
            let square = portrait ? CGRect(x: 0, y: 0.25, width: 1, height: 0.5)
                                  : CGRect(x: 0.25, y: 0, width: 0.5, height: 1)
            studio.crop(square, for: .photo)
            XCTAssertEqual(studio.photoCrop, square)
            XCTAssertNil(studio.photoIssue)
        }
    }
}
