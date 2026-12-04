import AppKit
import Combine
import KiwiHelperCore
import SwiftUI

/// The Kiwi bubble's glass (spec #33, part C, T539; the hybrid path, D2): the liquid glass is native and sits behind
/// the transparent page; the page draws the text, the markdown and the buttons and sends the bubble's shape every
/// frame it changes (`CatBubbleGlass`).
///
/// - The native side has no spring of its own on the bubble's size: the page animates it ("Ver mais" grows together
///   with the glass, harry #514). The native side only animates the glass coming in and going out: out of a drop at
///   the tail's tip, against the cat, growing into the bubble with the arrow, and back into it (spec #1942, T3020).
/// - Only on macOS 26 or newer, with `KiwiGlass.on`. Otherwise the panel holds the web view alone, as before.
@MainActor
final class CatGlassModel: ObservableObject {
    /// The last shape the page sent. It stays while the glass goes out, so the exit keeps its shape.
    @Published private(set) var shape: CatBubbleGlass?
    @Published private(set) var shown = false

    /// The page's `glass` field: a shape shows it (or moves it, without animation); nil takes it out.
    ///
    /// The first shape goes in as the drop and comes out of it a frame or two later (T3020): a view that is born
    /// already shown has nothing to grow from.
    func set(_ glass: CatBubbleGlass?) {
        if let glass {
            let fresh = shape == nil
            if glass != shape { shape = glass }
            guard !shown else { return }
            if fresh {
                // Not `async`: it can run before SwiftUI draws the drop, and the two changes become one frame.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) { [weak self] in
                    guard let self, self.shape != nil, self.wanted else { return }
                    self.shown = true
                }
                wanted = true
            } else {
                shown = true
            }
        } else {
            wanted = false
            if shown { shown = false }
        }
    }

    /// A shape came and no nil after it: the glass is coming out of the drop.
    private var wanted = false

    /// No glass, at once (the cat left, the page unloaded or the glass turned off).
    func clear() {
        var t = Transaction()
        t.disablesAnimations = true
        withTransaction(t) {
            shown = false
            shape = nil
        }
        wanted = false
    }
}

/// The glass view under the page: the bubble's shape in page points (origin at the top left, like the web view).
@available(macOS 26, *)
struct CatGlassBackdrop: View {
    @ObservedObject var model: CatGlassModel

    /// The red of the error bubble (the outline marks it: the tint barely shows on the glass, T140).
    static let errorColor = Color(red: 1, green: 0x69 / 255, blue: 0x61 / 255)

    var body: some View {
        let reduce = Self.reduceMotion, shown = model.shown
        ZStack {
            if let glass = model.shape {
                // Out of the drop at the tip and back into it (the approved springs, `LiquidMotion`); with "Reduce
                // motion" the bubble only fades, at its size.
                let shape = CatGlassShape(glass: glass, progress: Self.progress(shown: shown, reduceMotion: reduce))
                Color.clear
                    .glassEffect(Self.glass(glass), in: shape)
                    .overlay(Self.outline(glass).map { shape.stroke($0, lineWidth: 1.5) })
                    .animation(Self.opacity(shown: shown, reduceMotion: reduce)) { $0.opacity(shown ? 1 : 0) }
            }
        }
        .animation(Self.motion(shown: shown, reduceMotion: reduce), value: shown)
        .allowsHitTesting(false)
    }

    /// How far out of the drop the glass is: 1 (the bubble) when shown, 0 (the drop) when not. With "Reduce motion",
    /// always the bubble.
    static func progress(shown: Bool, reduceMotion: Bool) -> CGFloat {
        shown || reduceMotion ? 1 : 0
    }

    /// The spring of the shape: `surgir` coming out, `fechar` going back.
    static func motion(shown: Bool, reduceMotion: Bool) -> Animation {
        LiquidMotion.anim(shown ? LiquidMotion.surgir : LiquidMotion.fechar, reduceMotion: reduceMotion)
    }

    /// The drop shows at once coming out; going back, it fades at the end of the way, into the cat.
    static func opacity(shown: Bool, reduceMotion: Bool) -> Animation {
        if reduceMotion { return LiquidMotion.esmaecer }
        return shown ? .easeOut(duration: 0.12) : .easeIn(duration: 0.2).delay(0.22)
    }

    static func glass(_ glass: CatBubbleGlass) -> Glass {
        glass.error ? .regular.tint(errorColor.opacity(0.18)) : .regular
    }

    /// The outline: only the red of an error (`CatBubbleGlass.strokesOutline`). The Kiwi color the page still sends
    /// is not drawn (spec #1942, T3020).
    static func outline(_ glass: CatBubbleGlass) -> Color? {
        glass.strokesOutline ? errorColor : nil
    }

    /// The Mac's "Reduce motion", or the one the `--film … --reduce-motion` probe injects (`LiquidMotion.reduceInjected`).
    static var reduceMotion: Bool { LiquidMotion.reduced(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion) }
}

/// The page's shape as a SwiftUI shape. Only the way out of the drop animates (`progress`); the bubble's own size,
/// the page animates.
struct CatGlassShape: Shape {
    let glass: CatBubbleGlass
    var progress: CGFloat = 1

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func path(in _: CGRect) -> Path { Path(glass.morph(progress)) }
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
