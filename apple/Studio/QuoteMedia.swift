import AVFoundation
import ImageIO
import UniformTypeIdentifiers

/// Prepare all derivatives before sending the first byte to RIG. Never upload
/// an original, an AVPlayer edit list or a URL supplied by the file picker.
struct QuoteMedia: Sendable {
    let photo: Data
    let video: Data
    let face: Data?
    private static let limit = 16 * 1024 * 1024
    private static let photoDecodeLimit = 4096

    // Both Studio and export use upright pixels. ImageIO limits the full
    // source BEFORE cropping, so an 8% crop of a 48 MP photo can be too small.
    static func acceptsPhotoCrop(_ crop: CGRect, source: CGSize) -> Bool {
        guard CGRect.wholeFrame.contains(crop), !crop.isEmpty,
              source.width.isFinite, source.height.isFinite,
              min(source.width, source.height) >= 340 else { return false }
        let scale = min(1, CGFloat(photoDecodeLimit) / max(source.width, source.height))
        let bounded = CGSize(width: floor(source.width * scale), height: floor(source.height * scale))
        let box = crop.scaled(to: bounded).integral
        let original = crop.scaled(to: source).integral
        return min(box.width, box.height) >= 340 && (0.4...2.5).contains(original.width / original.height)
    }

    static func prepare(_ input: Request) async throws -> QuoteMedia {
        try Task.checkCancellation()
        let clip = input.clip
        guard input.photo.isFileURL, clip.url.isFileURL,
              CGRect.wholeFrame.contains(input.photoCrop), !input.photoCrop.isEmpty,
              CGRect.wholeFrame.contains(clip.crop), !clip.crop.isEmpty,
              (3...input.quality.maxSeconds).contains(clip.length), (0...3600).contains(clip.start)
        else { throw StudioError.quote }
        let swap = input.quality == .swap
        let pictures = try await images(input, swap: swap)
        try Task.checkCancellation()
        do {
            let video = try await movie(clip, swap: swap)
            try Task.checkCancellation()
            return QuoteMedia(photo: pictures.full, video: video, face: pictures.closeUp)
        } catch {
            try Task.checkCancellation()
            throw StudioError.movie
        }
    }

    private static func images(_ input: Request, swap: Bool) async throws -> (full: Data, closeUp: Data?) {
        guard let source = CGImageSourceCreateWithURL(input.photo as CFURL, nil),
              let id = CGImageSourceGetType(source), let type = UTType(id as String), Slot.photo.types.contains(type),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int,
              w >= 340, h >= 340 else { throw StudioError.photo }
        let rotated = (5...8).contains(props[kCGImagePropertyOrientation] as? Int ?? 1)
        let size = CGSize(width: rotated ? h : w, height: rotated ? w : h)
        guard acceptsPhotoCrop(input.photoCrop, source: size) else { throw StudioError.photo }

        // Decode upright, matching Reader's preview. Bound memory even for very
        // large sources. Do not copy GPS, EXIF, profiles or thumbnails from input.
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: photoDecodeLimit]
        guard let upright = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let selected = upright.cropping(to: input.photoCrop.scaled(
                to: CGSize(width: upright.width, height: upright.height)).integral),
              min(selected.width, selected.height) >= 340
        else { throw StudioError.photo }
        let full = try jpeg(selected)
        guard swap else { return (full, nil) }

        let preview = try render(selected, maxSide: 1600)
        let inspection = await FaceCheck.inspect(preview)
        try Task.checkCancellation()
        let pixels = CGSize(width: selected.width, height: selected.height)
        guard inspection.verdict == .passed, let face = inspection.region,
              let close = selected.cropping(to: closeUp(face, preview: CGSize(width: preview.width, height: preview.height),
                                                       pixels: pixels)) else { throw StudioError.photo }
        return (full, try jpeg(close))
    }

    /// Same framing as Android swapCloseUp, restricted to the approved crop.
    static func closeUp(_ face: CGRect, preview: CGSize, pixels: CGSize) -> CGRect {
        let scale = pixels.width / preview.width
        let side = min(pixels.width, pixels.height, max(340, ceil(max(face.width, face.height) * scale * 2.2)))
        let x = min(pixels.width - side, max(0, floor(face.midX * scale - side / 2)))
        let y = min(pixels.height - side, max(0, floor(face.midY * pixels.height / preview.height - side * 0.45)))
        return CGRect(x: x, y: y, width: side, height: side)
    }

    private static func render(_ image: CGImage, maxSide: CGFloat) throws -> CGImage {
        let size = CGSize(width: image.width, height: image.height)
        let scale = min(1, maxSide / max(size.width, size.height))
        let w = Int(floor(size.width * scale)), h = Int(floor(size.height * scale))
        let width = max(w, Int(ceil(CGFloat(h) / 2.5)))
        let height = max(h, Int(ceil(CGFloat(w) / 2.5)))
        guard min(width, height) >= 340, let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                  space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw StudioError.photo }
        let target = CGRect(x: 0, y: 0, width: width, height: height)
        ctx.setFillColor(gray: 1, alpha: 1)
        ctx.fill(target)
        ctx.interpolationQuality = .high
        ctx.draw(image, in: target)
        guard let result = ctx.makeImage() else { throw StudioError.photo }
        return result
    }

    private static func jpeg(_ image: CGImage) throws -> Data {
        let data = NSMutableData()
        let image = try render(image, maxSide: 2048)
        guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw StudioError.photo }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.94] as CFDictionary)
        guard CGImageDestinationFinalize(destination), (1...limit).contains(data.length) else { throw StudioError.photo }
        return try uprightJPEG(data as Data)
    }

    // ImageIO creates a fresh APP1 even for pixels without source metadata.
    // RIG interprets any APP1 as a possible EXIF rotation and can reframe a
    // portrait. Drop metadata only from our own upright, single-scan JPEG.
    private static func uprightJPEG(_ input: Data) throws -> Data {
        guard input.starts(with: [0xff, 0xd8]), input.suffix(2).elementsEqual([0xff, 0xd9]) else { throw StudioError.photo }
        var cursor = 2
        var jpeg = Data(input.prefix(2))
        while cursor + 4 <= input.count, input[cursor] == 0xff {
            let marker = input[cursor + 1]
            if marker == 0xda {
                jpeg.append(input[cursor...])
                return jpeg
            }
            let count = Int(input[cursor + 2]) * 256 + Int(input[cursor + 3])
            let end = cursor + 2 + count
            guard count >= 2, end <= input.count else { throw StudioError.photo }
            if marker != 0xe1 && marker != 0xed {
                jpeg.append(input[cursor..<end])
            }
            cursor = end
        }
        throw StudioError.photo
    }

    private static func movie(_ clip: Clip, swap: Bool) async throws -> Data {
        // Use the player's bounded composition rather than relying on a
        // container-level edit of the full file, which can retain prior GOPs.
        let source = AVURLAsset(url: clip.url)
        let end = clip.start + Double(clip.length)
        guard try await source.load(.duration).seconds >= end,
              let original = try await source.loadTracks(withMediaType: .video).first else { throw StudioError.movie }
        let fps = try await original.load(.nominalFrameRate)
        guard swap ? (23...60).contains(fps) : fps >= 20 else { throw StudioError.movie }

        let selection = try await clip.asset()
        let asset = selection
        guard let track = try await asset.loadTracks(withMediaType: .video).first else { throw StudioError.movie }
        let span = try await track.load(.timeRange)
        let duration = CMTime(value: Int64(clip.length), timescale: 1)
        guard abs(span.start.seconds) < 0.05, abs(span.end.seconds - duration.seconds) < 0.05
        else { throw StudioError.movie }
        // A composition may have an audio track but no samples in this clip.
        // Use the same decision for both AAC encoding and output verification.
        let sourceAudio: AVAssetTrack?
        if let audio = try await asset.loadTracks(withMediaType: .audio).first,
           try await audio.load(.segments).contains(where: { !$0.isEmpty && $0.timeMapping.target.duration > .zero }) {
            sourceAudio = audio
        } else {
            sourceAudio = nil
        }
        let transform = try await track.load(.preferredTransform)
        let bounds = try await CGRect(origin: .zero, size: track.load(.naturalSize)).applying(transform).standardized
        let box = clip.crop.scaled(to: bounds.size).integral.offsetBy(dx: bounds.minX, dy: bounds.minY)
        let minimum: CGFloat = swap ? 720 : 340
        guard min(box.width, box.height) >= minimum else { throw StudioError.movie }
        let scale = min(1, 1280 / max(box.width, box.height))
        let output = CGSize(width: max(minimum, floor(box.width * scale / 2) * 2),
                            height: max(minimum, floor(box.height * scale / 2) * 2))
        let fit = min(output.width / box.width, output.height / box.height)
        let move = CGAffineTransform(a: fit, b: 0, c: 0, d: fit,
                                     tx: output.width / 2 - box.midX * fit,
                                     ty: output.height / 2 - box.midY * fit)
        let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: track)
        layer.setCropRectangle(box.applying(transform.inverted()).standardized, at: .zero)
        layer.setTransform(transform.concatenating(move), at: .zero)
        let frame = CMTime(value: 1, timescale: 30)
        let step = AVMutableVideoCompositionInstruction()
        step.timeRange = CMTimeRange(start: .zero, duration: try await asset.load(.duration))
        step.layerInstructions = [layer]
        let video = AVMutableVideoComposition()
        video.renderSize = output
        video.frameDuration = frame
        video.instructions = [step]
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("rig-quote-\(UUID()).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        let reader = try AVAssetReader(asset: asset)
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        let frames = AVAssetReaderVideoCompositionOutput(videoTracks: [track],
            videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
        frames.videoComposition = video
        frames.alwaysCopiesSampleData = false
        let image = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: Int(output.width), AVVideoHeightKey: Int(output.height),
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 3_000_000, AVVideoAllowFrameReorderingKey: false]])
        let buffers = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: image, sourcePixelBufferAttributes: nil)
        guard reader.canAdd(frames), writer.canAdd(image) else { throw StudioError.movie }
        reader.add(frames)
        writer.add(image)

        var samples: AVAssetReaderTrackOutput?
        var sound: AVAssetWriterInput?
        if let sourceAudio {
            let pcm = AVAssetReaderTrackOutput(track: sourceAudio, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM])
            let aac = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 128_000])
            guard reader.canAdd(pcm), writer.canAdd(aac) else { throw StudioError.movie }
            reader.add(pcm)
            writer.add(aac)
            samples = pcm
            sound = aac
        }

        try Task.checkCancellation()
        defer {
            if reader.status == .reading { reader.cancelReading() }
            if writer.status == .writing { writer.cancelWriting() }
        }
        guard writer.startWriting(), reader.startReading() else { throw StudioError.movie }
        writer.startSession(atSourceTime: .zero)
        var frameNumber = 0, audioFinished = sound == nil
        let selectedCount = clip.length * 30
        // RIG requests 3.08s for a 3s selection. Hold the last selected frame
        // rather than include any audio or video outside the selected interval.
        let totalCount = selectedCount + (clip.length == 3 ? 4 : 0)
        var last: CVPixelBuffer?
        var next = frames.copyNextSampleBuffer()
        let deadline = ContinuousClock.now.advanced(by: .seconds(120))
        // Interleave bounded reads, applying backpressure to both tracks.
        while frameNumber < totalCount || !audioFinished {
            try Task.checkCancellation()
            guard ContinuousClock.now < deadline, writer.status == .writing,
                  reader.status != .failed else { throw StudioError.movie }
            var progressed = false
            if frameNumber < totalCount && image.isReadyForMoreMediaData {
                let time = CMTime(value: Int64(frameNumber), timescale: 30)
                // Frame duration is a maximum rate. Respect actual timestamps,
                // including a 24 fps original, without speeding up playback.
                while frameNumber < selectedCount, let sample = next,
                      last == nil || sample.presentationTimeStamp <= time {
                    last = sample.imageBuffer
                    next = frames.copyNextSampleBuffer()
                }
                guard next != nil || frameNumber >= selectedCount - 3 else { throw StudioError.movie }
                guard let last, buffers.append(last, withPresentationTime: time) else { throw StudioError.movie }
                frameNumber += 1
                if frameNumber == totalCount { image.markAsFinished() }
                progressed = true
            }
            if !audioFinished, let sound, let samples, sound.isReadyForMoreMediaData {
                if let sample = samples.copyNextSampleBuffer() {
                    guard sound.append(sample) else { throw StudioError.movie }
                } else {
                    audioFinished = true
                    sound.markAsFinished()
                }
                progressed = true
            }
            if !progressed { try await Task.sleep(for: .milliseconds(4)) }
        }
        guard reader.status != .failed else { throw StudioError.movie }
        let total = CMTime(value: Int64(totalCount), timescale: 30)
        writer.endSession(atSourceTime: total)
        await writer.finishWriting()
        try Task.checkCancellation()
        guard writer.status == .completed else { throw StudioError.movie }
        return try await verifiedMovie(url, size: output, duration: total.seconds, audio: sourceAudio != nil)
    }

    private static func verifiedMovie(_ url: URL, size: CGSize, duration: Double, audio: Bool) async throws -> Data {
        let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
        let asset = AVURLAsset(url: url)
        guard let bytes = attrs[.size] as? Int, (1...limit).contains(bytes),
              try await asset.load(.isPlayable), try await asset.load(.tracks).count == (audio ? 2 : 1),
              let track = try await asset.loadTracks(withMediaType: .video).first,
              try await track.load(.formatDescriptions).first?.mediaSubType == .h264,
              try await track.load(.naturalSize) == size,
              try await track.load(.preferredTransform).isIdentity,
              try await (29.8...30.2).contains(track.load(.nominalFrameRate)),
              try await abs(track.load(.timeRange).duration.seconds - duration) < 0.05
        else { throw StudioError.movie }
        if audio {
            guard let sound = try await asset.loadTracks(withMediaType: .audio).first,
                  try await sound.load(.formatDescriptions).first?.mediaSubType == .mpeg4AAC
            else { throw StudioError.movie }
        }
        return try Data(contentsOf: url)
    }
}
