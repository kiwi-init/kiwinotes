import KiwiHelperCore
import SwiftUI

/// Spec #1942 (phase 2): the springs of the approved liquid-glass proposal (the lab's `Estilo`, T1964 and T2030), for
/// the floating surfaces on the glass (`LiquidStep` has the values). With "Reduce motion", every one of them becomes a
/// short ease, without bounce.
enum LiquidMotion {
    /// A piece that appears or grows: the drop that becomes the card, the card that opens.
    static let surgir = animation(.surgir)
    /// A piece that grows a little more (the band of the hover).
    static let crescer = animation(.crescer)
    /// Pressing a button: quick, without bounce.
    static let apertar = animation(.apertar)
    /// Letting go of a button: back with a bounce.
    static let soltar = animation(.soltar)
    /// A piece that closes or shrinks: the card that becomes the pill, the pill that becomes the dot.
    static let fechar = animation(.fechar)
    /// "Reduce motion": the shape goes straight to the new one, in 0.2 s.
    static let esmaecer = animation(.esmaecer)

    /// Only `--glass-probe --film … --film-reduce-motion` sets it: the "Reduce motion" of the Mac can't be injected into
    /// SwiftUI's environment, so the glass pieces read this too (`reduced`).
    static var reduceInjected = false

    /// The Mac's "Reduce motion" (from the view's environment), or the probe's.
    static func reduced(_ environment: Bool) -> Bool { environment || reduceInjected }

    static func animation(_ step: LiquidStep) -> Animation {
        guard let spring = step.spring else { return .easeInOut(duration: LiquidStep.easeDuration) }
        return .spring(duration: spring.duration, bounce: spring.bounce)
    }

    /// The step's animation, or the short ease with "Reduce motion".
    static func anim(_ step: LiquidStep, reduceMotion: Bool) -> Animation {
        animation(LiquidStep.step(step, reduceMotion: reduced(reduceMotion)))
    }

    /// A piece's content giving way to the next one (the invitation to the pill) while the outline moves: in the time of
    /// the spring, or of the short ease with "Reduce motion" (T3021, rodada 1).
    static func crossfade(reduceMotion: Bool) -> Animation {
        .easeInOut(duration: reduced(reduceMotion) ? LiquidStep.easeDuration : 0.32)
    }

    /// `animation`, or the short ease with "Reduce motion" (the first version of this file, 747e1036).
    static func anim(_ animation: Animation, reduceMotion: Bool) -> Animation {
        reduced(reduceMotion) ? esmaecer : animation
    }

    /// Growing opens with `surgir`; shrinking closes with `fechar` (the first version of this file, 747e1036).
    static func reshape(from old: CGSize, to new: CGSize, reduceMotion: Bool) -> Animation {
        anim(LiquidStep.reshape(from: old, to: new, reduceMotion: false), reduceMotion: reduceMotion)
    }
}

/// The touch of the proposal on a button inside a glass piece: pressed, it grows a little and lights up; let go, it
/// comes back with a bounce. With "Reduce motion" it only lights up. Off the glass (`on` false) it is today's plain
/// button, with no effect.
struct LiquidPress: ButtonStyle {
    var on: Bool
    var shape: AnyShape = AnyShape(Capsule(style: .continuous))
    /// How much it grows while pressed (the dictation pill's circles use 1.12).
    var grow: CGFloat = 1.1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        let pressed = on && configuration.isPressed
        let still = LiquidMotion.reduced(reduceMotion)
        let scale = pressed && !still ? grow : 1
        configuration.label
            .overlay(shape.fill(.white.opacity(pressed ? 0.3 : 0)).blendMode(.plusLighter).allowsHitTesting(false))
            .scaleEffect(scale)
            .modifier(LiquidPressTraced(scale: scale))
            .animation(LiquidMotion.anim(pressed ? .apertar : .soltar, reduceMotion: reduceMotion), value: pressed)
    }
}
