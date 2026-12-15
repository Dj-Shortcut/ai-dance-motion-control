import CoreGraphics
import Vision
import CoreML

enum FaceVerdict: Equatable {
    case passed, missing, blurry, unavailable
}

/// Local preflight for “In de video” only. The caller passes the upright, cropped
/// photo, never a URL. Vision and Android's ML Kit can return different boxes.
enum FaceCheck {
    static func verdict(_ image: CGImage) async -> FaceVerdict {
        await inspect(image).verdict
    }

    struct Inspection {
        let verdict: FaceVerdict
        /// Top-left pixel coordinates inside the selected photo, never outside it.
        var region: CGRect? = nil
    }

    static func inspect(_ image: CGImage) async -> Inspection {
        guard !Task.isCancelled else { return Inspection(verdict: .unavailable) }
        let request = VNDetectFaceRectanglesRequest()
        do {
            #if targetEnvironment(simulator)
            // Core Simulator has no Neural Engine. Prefer supported CPU stages.
            request.revision = VNDetectFaceRectanglesRequestRevision2
            for (stage, devices) in try request.supportedComputeStageDevices {
                for device in devices {
                    if case .cpu = device { request.setComputeDevice(device, for: stage) }
                }
            }
            #endif
            try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
            guard !Task.isCancelled, let faces = request.results else { return Inspection(verdict: .unavailable) }
            return inspect(image, boxes: faces.map(\.boundingBox))
        } catch {
            #if DEBUG
            print("Local face check failed", (error as NSError).domain, (error as NSError).code)
            #endif
            // A detector failure must not be reported as a problem with the photo.
            return Inspection(verdict: .unavailable)
        }
    }

    /// Approximate ML Kit's 4% minimum relative face width and use the largest face.
    static func evaluate(_ image: CGImage, boxes: [CGRect]) -> FaceVerdict {
        inspect(image, boxes: boxes).verdict
    }

    static func inspect(_ image: CGImage, boxes: [CGRect]) -> Inspection {
        let eligible = boxes.filter { $0.width >= 0.04 && $0.height > 0 }
        guard let box = eligible.max(by: { $0.width * $0.height < $1.width * $1.height }) else {
            return Inspection(verdict: .missing)
        }
        // Vision's normalized origin is bottom left. CGImage crops from the top left.
        let w = CGFloat(image.width), h = CGFloat(image.height)
        let region = CGRect(x: box.minX * w, y: (1 - box.maxY) * h,
                            width: box.width * w, height: box.height * h)
            .integral.intersection(CGRect(x: 0, y: 0, width: w, height: h))
        guard !region.isEmpty, let face = image.cropping(to: region),
              let score = sharpness(face) else { return Inspection(verdict: .unavailable) }
        guard score >= 40 else { return Inspection(verdict: .blurry) }
        return Inspection(verdict: .passed, region: region)
    }

    // Same width cap, RGB luma weights and threshold as SwapFaceGate.kt (275f1c9).
    private static func sharpness(_ face: CGImage) -> Double? {
        let width = min(96, face.width)
        let height = max(1, Int((Double(face.height) * Double(width) / Double(face.width)).rounded()))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let bitmap = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                     bytesPerRow: width * 4, space: space,
                                     bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue |
                                        CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        bitmap.interpolationQuality = .low
        bitmap.draw(face, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let bytes = bitmap.data?.assumingMemoryBound(to: UInt8.self) else { return nil }
        var gray = [Int](repeating: 0, count: width * height)
        for i in gray.indices {
            let at = i * 4
            let red = Int(bytes[at]), green = Int(bytes[at + 1]), blue = Int(bytes[at + 2])
            gray[i] = (299 * red + 587 * green + 114 * blue) / 1000
        }
        return laplacianVariance(gray, width: width, height: height)
    }

    static func laplacianVariance(_ gray: [Int], width: Int, height: Int) -> Double {
        guard width >= 3, height >= 3, gray.count == width * height else { return 0 }
        var sum = 0.0, squares = 0.0
        for y in 1..<(height - 1) {
            for x in 1..<(width - 1) {
                let i = y * width + x
                let horizontal = gray[i - 1] + gray[i + 1]
                let vertical = gray[i - width] + gray[i + width]
                let value = Double(horizontal + vertical - 4 * gray[i])
                sum += value
                squares += value * value
            }
        }
        let count = Double((width - 2) * (height - 2))
        let mean = sum / count
        return squares / count - mean * mean
    }
}
