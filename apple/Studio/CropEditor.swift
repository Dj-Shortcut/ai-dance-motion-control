import SwiftUI

/// Top-left origin in the complete, upright source. Resizing is always relative to
/// the original image, including when editing an existing crop for a second time.
struct CropGeometry {
    static let full = CGRect(x: 0, y: 0, width: 1, height: 1)
    let pixels: CGSize
    let minimum: CGSize

    init(pixels: CGSize) {
        self.pixels = pixels
        // Same grip limits as Android's NativeCropDialog.
        minimum = CGSize(width: min(0.30, max(0.04, 64 / pixels.width)),
                         height: min(0.30, max(0.04, 64 / pixels.height)))
    }

    func bounded(_ rect: CGRect) -> CGRect {
        guard rect.minX.isFinite, rect.minY.isFinite, rect.width.isFinite, rect.height.isFinite,
              !rect.isEmpty else { return Self.full }
        let width = min(1, max(minimum.width, rect.width))
        let height = min(1, max(minimum.height, rect.height))
        return CGRect(x: min(1 - width, max(0, rect.minX)), y: min(1 - height, max(0, rect.minY)),
                      width: width, height: height)
    }

    func centered(_ size: CGSize, on rect: CGRect) -> CGRect {
        bounded(CGRect(x: rect.midX - size.width / 2, y: rect.midY - size.height / 2,
                       width: size.width, height: size.height))
    }

    func preset(_ aspect: CGFloat, on rect: CGRect) -> CGRect? {
        let ratio = aspect * pixels.height / pixels.width
        let size = CGSize(width: min(1, ratio), height: min(1, 1 / ratio))
        guard size.width >= minimum.width, size.height >= minimum.height else { return nil }
        return centered(size, on: rect)
    }

    func drag(_ rect: CGRect, from point: CGPoint, by delta: CGSize, in size: CGSize) -> CGRect {
        guard size.width > 0, size.height > 0 else { return rect }
        let frame = rect.applying(CGAffineTransform(scaleX: size.width, y: size.height))
        let left = point.x < frame.midX
        let top = point.y < frame.midY
        let dx = delta.width / size.width, dy = delta.height / size.height
        let distance = hypot(point.x - (left ? frame.minX : frame.maxX),
                             point.y - (top ? frame.minY : frame.maxY))
        // Preserve a movable centre even when the selection is smaller than a finger.
        let grip = frame.contains(point) ? min(44, min(frame.width, frame.height) * 0.4) : 44
        guard distance <= grip else {
            return frame.contains(point) ? bounded(rect.offsetBy(dx: dx, dy: dy)) : rect
        }

        let x0 = left ? min(rect.maxX - minimum.width, max(0, rect.minX + dx)) : rect.minX
        let y0 = top ? min(rect.maxY - minimum.height, max(0, rect.minY + dy)) : rect.minY
        let x1 = left ? rect.maxX : max(rect.minX + minimum.width, min(1, rect.maxX + dx))
        let y1 = top ? rect.maxY : max(rect.minY + minimum.height, min(1, rect.maxY + dy))
        return bounded(CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0))
    }
}

struct CropEditor: View {
    private enum Adjustment { case zoom, width, height, x, y }

    private let image: CGImage
    private let geometry: CropGeometry
    private let onSave: (CGRect) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var crop: CGRect
    @State private var adjustment: Adjustment = .zoom
    @GestureState private var drag: DragGesture.Value? = nil

    init(media: Media, initial: CGRect, onSave: @escaping (CGRect) -> Void) {
        let image = media.preview
        let geometry = CropGeometry(pixels: CGSize(width: image.width, height: image.height))
        self.image = image
        self.geometry = geometry
        self.onSave = onSave
        _crop = State(initialValue: geometry.bounded(initial))
    }

    var body: some View {
        VStack(spacing: 12) {
            HStack {
                Text("Uitsnijden").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Annuleren") { dismiss() }
                    .buttonStyle(.plain).foregroundStyle(Ink.mint)
                    .keyboardShortcut(.cancelAction).frame(minHeight: 44)
            }
            GeometryReader { proxy in
                let wide = proxy.size.width > proxy.size.height * 1.4
                let layout = wide ? AnyLayout(HStackLayout(spacing: 16)) : AnyLayout(VStackLayout(spacing: 12))
                layout {
                    Image(decorative: image, scale: 1).resizable().scaledToFit()
                        .overlay { GeometryReader { canvas in selection(in: canvas.size) } }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .padding(4)
                        .background(Color.black, in: .rect(cornerRadius: 16))
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("Volledig bronbeeld")
                        .accessibilityIdentifier("cropCanvas")
                    ScrollView {
                        controls
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .frame(width: wide ? min(340, proxy.size.width * 0.50) : nil,
                           height: wide ? nil : min(146, proxy.size.height * 0.46))
                }
            }
            Button("Gebruik uitsnede") {
                onSave(crop)
                dismiss()
            }
            .buttonStyle(ActionStyle()).keyboardShortcut(.defaultAction)
            .accessibilityIdentifier("applyCrop")
        }
        .padding(18)
        #if os(macOS)
        .frame(width: 520, height: 620)
        #endif
        .background(Ink.base.ignoresSafeArea())
        .foregroundStyle(Ink.white)
        .tint(Ink.mint)
        .preferredColorScheme(.dark)
    }

    private func selection(in size: CGSize) -> some View {
        let rect = drag.map { geometry.drag(crop, from: $0.startLocation, by: $0.translation, in: size) } ?? crop
        return Canvas { context, bounds in
            let frame = rect.applying(CGAffineTransform(scaleX: bounds.width, y: bounds.height))
            var mask = Path(CGRect(origin: .zero, size: bounds))
            mask.addRect(frame)
            context.fill(mask, with: .color(.black.opacity(0.58)), style: FillStyle(eoFill: true))
            context.stroke(Path(frame), with: .color(.white), lineWidth: 1.5)
            let grip = min(19, min(frame.width, frame.height) * 0.35)
            var corners = Path()
            for x in [frame.minX, frame.maxX] {
                for y in [frame.minY, frame.maxY] {
                    corners.move(to: CGPoint(x: x + (x == frame.minX ? grip : -grip), y: y))
                    corners.addLine(to: CGPoint(x: x, y: y))
                    corners.addLine(to: CGPoint(x: x, y: y + (y == frame.minY ? grip : -grip)))
                }
            }
            context.stroke(corners, with: .color(Ink.mint), lineWidth: 4)
        }
        .contentShape(.rect)
        .gesture(DragGesture(minimumDistance: 1)
            .updating($drag) { value, state, _ in state = value }
            .onEnded { value in
                crop = geometry.drag(crop, from: value.startLocation, by: value.translation, in: size)
            })
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Sleep de hoeken of verplaats het kader.")
                .font(.subheadline).foregroundStyle(Ink.quiet).fixedSize(horizontal: false, vertical: true)
            HStack {
                Menu {
                    preset("1:1", aspect: 1)
                    preset("9:16", aspect: 9.0 / 16)
                    preset("16:9", aspect: 16.0 / 9)
                } label: { Label("Verhouding", systemImage: "aspectratio") }
                Spacer()
                Button("Herstellen") {
                    crop = CropGeometry.full
                    adjustment = .zoom
                }
                .buttonStyle(.plain).foregroundStyle(Ink.mint)
                .accessibilityIdentifier("resetCrop")
            }.frame(minHeight: 44)
            HStack(spacing: 10) {
                Picker("Bijstellen", selection: $adjustment) {
                    Text("Zoom").tag(Adjustment.zoom)
                    Text("Breedte").tag(Adjustment.width)
                    Text("Hoogte").tag(Adjustment.height)
                    Text("Horizontaal").tag(Adjustment.x)
                    Text("Verticaal").tag(Adjustment.y)
                }.labelsHidden().pickerStyle(.menu)
                let value = sliderValue
                Slider(value: value, in: sliderRange)
                    .accessibilityLabel(adjustmentName)
                    .disabled(!canAdjust)
                Text(value.wrappedValue.formatted(.percent.precision(.fractionLength(0))))
                    .font(.subheadline.monospacedDigit()).frame(minWidth: 46, alignment: .trailing)
            }.frame(minHeight: 44)
        }
    }

    @ViewBuilder private func preset(_ title: String, aspect: CGFloat) -> some View {
        if let rect = geometry.preset(aspect, on: crop) {
            Button(title) {
                crop = rect
                adjustment = .zoom
            }
        }
    }

    private var adjustmentName: Text {
        switch adjustment {
        case .zoom: Text("Zoom")
        case .width: Text("Breedte")
        case .height: Text("Hoogte")
        case .x: Text("Horizontaal")
        case .y: Text("Verticaal")
        }
    }

    private var sliderRange: ClosedRange<Double> {
        switch adjustment {
        case .width: Double(geometry.minimum.width)...1
        case .height: Double(geometry.minimum.height)...1
        default: 0...1
        }
    }

    private var canAdjust: Bool {
        switch adjustment {
        case .x: crop.width < 1
        case .y: crop.height < 1
        default: true
        }
    }

    private var sliderValue: Binding<Double> {
        let minimum = geometry.minimum
        // Zoom preserves the current aspect. Size and position can also be edited
        // independently with VoiceOver or a keyboard, without dragging the image.
        let longest = max(crop.width, crop.height)
        let unit = CGSize(width: crop.width / longest, height: crop.height / longest)
        let limit = max(minimum.width / unit.width, minimum.height / unit.height)
        return Binding(get: {
            let value: CGFloat
            switch adjustment {
            case .zoom: value = limit < 1 ? (1 - longest) / (1 - limit) : 0
            case .width: value = crop.width
            case .height: value = crop.height
            case .x: value = crop.width < 1 ? crop.minX / (1 - crop.width) : 0
            case .y: value = crop.height < 1 ? crop.minY / (1 - crop.height) : 0
            }
            return Double(min(1, max(0, value)))
        }, set: { value in
            let t = CGFloat(value)
            var size = crop.size
            switch adjustment {
            case .zoom:
                let scale = 1 - t * (1 - limit)
                size = CGSize(width: unit.width * scale, height: unit.height * scale)
            case .width: size.width = t
            case .height: size.height = t
            case .x: crop.origin.x = t * (1 - crop.width); return
            case .y: crop.origin.y = t * (1 - crop.height); return
            }
            crop = geometry.centered(size, on: crop)
        })
    }
}
