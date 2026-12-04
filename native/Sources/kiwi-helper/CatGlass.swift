import AppKit
import Combine
import KiwiHelperCore
import SwiftUI

/// The Kiwi bubble's glass (spec #33, part C, T539; the hybrid path, D2): the liquid glass is native and sits behind
/// the transparent page; the page draws the text, the markdown and the buttons and sends the bubble's shape every
/// frame it changes (`CatBubbleGlass`).
///
/// - The native side has no spring of its own on the shape: the page animates the size ("Ver mais" grows together
///   with the glass, harry #514). The native side only animates the glass coming in and going out.
/// - Only on macOS 26 or newer, with `KiwiGlass.on`. Otherwise the panel holds the web view alone, as before.
@MainActor
final class CatGlassModel: ObservableObject {
    /// The last shape the page sent. It stays while the glass goes out, so the exit keeps its shape.
    @Published private(set) var shape: CatBubbleGlass?
    @Published private(set) var shown = false

    /// The page's `glass` field: a shape shows it (or moves it, without animation); nil takes it out.
    func set(_ glass: CatBubbleGlass?) {
        if let glass {
            if glass != shape { shape = glass }
            if !shown { shown = true }
        } else if shown {
            shown = false
        }
    }

    /// No glass, at once (the cat left, the page unloaded or the glass turned off).
    func clear() {
        var t = Transaction()
        t.disablesAnimations = true
        withTransaction(t) {
            shown = false
            shape = nil
        }
    }
}

/// The glass view under the page: the bubble's shape in page points (origin at the top left, like the web view).
@available(macOS 26, *)
struct CatGlassBackdrop: View {
    @ObservedObject var model: CatGlassModel

    /// The red of the error bubble (the outline marks it: the tint barely shows on the glass, T140).
    static let errorColor = Color(red: 1, green: 0x69 / 255, blue: 0x61 / 255)

    var body: some View {
        GeometryReader { geo in
            if let glass = model.shape {
                let shape = CatGlassShape(glass: glass)
                Color.clear
                    .glassEffect(Self.glass(glass), in: shape)
                    .overlay(Self.outline(glass).map { shape.stroke($0, lineWidth: 1.5) })
                    // The glass comes out of the tail's tip, like the page's bubble.
                    .opacity(model.shown ? 1 : 0)
                    .scaleEffect(model.shown || Self.reduceMotion ? 1 : 0.9, anchor: Self.anchor(glass.tip, in: geo.size))
            }
        }
        .animation(Self.reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.75), value: model.shown)
        .allowsHitTesting(false)
    }

    static func glass(_ glass: CatBubbleGlass) -> Glass {
        glass.error ? .regular.tint(errorColor.opacity(0.18)) : .regular
    }

    /// A thin outline in the Kiwi color (harry #514); red on an error. None when the page sent no color.
    static func outline(_ glass: CatBubbleGlass) -> Color? {
        if glass.error { return errorColor }
        guard let rgb = glass.outline else { return nil }
        return Color(red: Double(rgb >> 16 & 0xFF) / 255, green: Double(rgb >> 8 & 0xFF) / 255, blue: Double(rgb & 0xFF) / 255).opacity(0.9)
    }

    static func anchor(_ point: CGPoint, in size: CGSize) -> UnitPoint {
        guard size.width > 0, size.height > 0 else { return .center }
        return UnitPoint(x: point.x / size.width, y: point.y / size.height)
    }

    static var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
}

/// The page's shape as a SwiftUI shape. Not animatable on purpose: the page animates it.
struct CatGlassShape: Shape {
    let glass: CatBubbleGlass

    func path(in _: CGRect) -> Path { Path(glass.path) }
}

/// The overlay panel's content on macOS 26: the glass under the page. The web view stays on top and takes every
/// click, as before.
@MainActor
final class CatGlassContent: NSView {
    let model = CatGlassModel()
    private var onChange: AnyCancellable?

    init(web: NSView, size: CGSize, glassChanged: @escaping (Bool) -> Void) {
        super.init(frame: CGRect(origin: .zero, size: size))
        autoresizesSubviews = true
        if #available(macOS 26, *) {
            let host = NSHostingView(rootView: CatGlassBackdrop(model: model))
            host.frame = bounds
            host.autoresizingMask = [.width, .height]
            // The hosting view never sizes the window.
            host.sizingOptions = []
            addSubview(host)
        }
        web.frame = bounds
        web.autoresizingMask = [.width, .height]
        addSubview(web)
        // "Reduce transparency" turned on (or off): the glass goes at once, and the page goes back to its own background.
        onChange = KiwiGlass.shared.$on.dropFirst().removeDuplicates().sink { [weak self] on in
            MainActor.assumeIsolated {
                if !on { self?.model.clear() }
                glassChanged(on)
            }
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// The page's `glass` field. Ignored with the glass off: the page draws its own background then.
    func page(_ glass: CatBubbleGlass?) {
        guard KiwiGlass.on else { return model.clear() }
        model.set(glass)
    }
}
