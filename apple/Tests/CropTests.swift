import XCTest
@testable import RIGStudio

final class CropTests: XCTestCase {
    private let geometry = CropGeometry(pixels: CGSize(width: 720, height: 1280))
    private let canvas = CGSize(width: 360, height: 640)

    func testTopLeftOriginAndFixedOppositeCorner() {
        let crop = geometry.drag(CropGeometry.full, from: .zero,
                                 by: CGSize(width: 90, height: 80), in: canvas)
        XCTAssertEqual(crop, CGRect(x: 0.25, y: 0.125, width: 0.75, height: 0.875))
        let smaller = geometry.drag(crop, from: CGPoint(x: 360, y: 640),
                                    by: CGSize(width: -90, height: -160), in: canvas)
        XCTAssertEqual(smaller, CGRect(x: 0.25, y: 0.125, width: 0.5, height: 0.625))
    }

    func testCornersCannotCrossAndPanningStaysInSource() {
        let tiny = geometry.drag(CropGeometry.full, from: CGPoint(x: 360, y: 0),
                                 by: CGSize(width: -500, height: 800), in: canvas)
        XCTAssertEqual(tiny.width, geometry.minimum.width, accuracy: 1e-8)
        XCTAssertEqual(tiny.height, geometry.minimum.height, accuracy: 1e-8)
        XCTAssertEqual(tiny.maxY, 1, accuracy: 1e-8)
        let moved = geometry.drag(tiny, from: CGPoint(x: 16, y: 624),
                                  by: CGSize(width: 540, height: -640), in: canvas)
        XCTAssertEqual(moved.size, tiny.size)
        XCTAssertEqual(moved.minY, 0)
        XCTAssertEqual(moved.maxX, 1, accuracy: 1e-8)
    }

    func testPresetUsesOrientedPixelsAndRetainsPositionWherePossible() throws {
        let full = CropGeometry.full
        XCTAssertEqual(geometry.preset(9.0 / 16, on: full), full)
        let square = try XCTUnwrap(geometry.preset(1, on: full))
        XCTAssertEqual(square.width, 1)
        XCTAssertEqual(square.height, 720.0 / 1280, accuracy: 1e-8)
        XCTAssertEqual(square.midY, 0.5)
        let low = CGRect(x: 0.3, y: 0.8, width: 0.4, height: 0.2)
        XCTAssertEqual(try XCTUnwrap(geometry.preset(1, on: low)).maxY, 1)
    }

    func testUnusableInitialCropFallsBackToWholeImage() {
        XCTAssertEqual(geometry.bounded(.zero), CropGeometry.full)
        XCTAssertEqual(geometry.bounded(.null), CropGeometry.full)
        XCTAssertEqual(geometry.bounded(CGRect(x: -1, y: -3, width: 2, height: 4)), CropGeometry.full)
    }
}
