import CoreGraphics
import XCTest
@testable import RIGStudio

final class FaceCheckTests: XCTestCase {
    // Android's SwapFaceGateTest uses the same deterministic 96 × 120 patterns.
    func testFourNeighbourVariance() {
        let width = 96, height = 120
        func variance(_ pixel: (Int, Int) -> Int) -> Double {
            let gray = (0..<(width * height)).map { pixel($0 % width, $0 / width) }
            return FaceCheck.laplacianVariance(gray, width: width, height: height)
        }
        XCTAssertEqual(variance { _, _ in 128 }, 0)
        XCTAssertLessThan(variance { x, _ in 60 + x }, 40)
        XCTAssertGreaterThan(variance { x, y in (x / 4 + y / 4).isMultiple(of: 2) ? 40 : 200 }, 400)
        XCTAssertEqual(FaceCheck.laplacianVariance([0, 0, 0, 0], width: 2, height: 2), 0)
    }

    func testVisionCannotApproveAPlainWhitePhoto() async throws {
        let white = try sample(stripes: false)
        let verdict = await FaceCheck.verdict(white)
        XCTAssertEqual(verdict, .missing)
    }

    func testLargestFaceAndVisionCoordinates() throws {
        let image = try sample(stripes: true)
        let top = CGRect(x: 0, y: 0.5, width: 1, height: 0.5)
        let bottom = CGRect(x: 0, y: 0, width: 1, height: 0.5)
        let smallerTop = CGRect(x: 0, y: 0.5, width: 0.25, height: 0.5)
        let tiny = CGRect(x: 0, y: 0.5, width: 0.03, height: 0.5)
        XCTAssertEqual(FaceCheck.evaluate(image, boxes: []), .missing)
        XCTAssertEqual(FaceCheck.evaluate(image, boxes: [tiny]), .missing)
        XCTAssertEqual(FaceCheck.evaluate(image, boxes: [top]), .passed)
        XCTAssertEqual(FaceCheck.evaluate(image, boxes: [bottom, smallerTop]), .blurry)
        XCTAssertEqual(FaceCheck.evaluate(image, boxes: [smallerTop, bottom]), .blurry)
    }

    private func sample(stripes: Bool) throws -> CGImage {
        let bitmap = try XCTUnwrap(CGContext(data: nil, width: 384, height: 384, bitsPerComponent: 8,
            bytesPerRow: 384 * 4, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        bitmap.setFillColor(gray: 1, alpha: 1)
        bitmap.fill(CGRect(x: 0, y: 0, width: 384, height: 384))
        if stripes {
            bitmap.setFillColor(gray: 0, alpha: 1)
            for x in stride(from: 0, to: 384, by: 32) {
                bitmap.fill(CGRect(x: x, y: 192, width: 16, height: 192))
            }
        }
        return try XCTUnwrap(bitmap.makeImage())
    }
}
