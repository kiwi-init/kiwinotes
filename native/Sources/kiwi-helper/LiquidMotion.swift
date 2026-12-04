import SwiftUI

/// Spec #1942 (phase 2): the springs of the approved liquid-glass proposal (the lab's `Estilo`, T1964 and T2030), for
/// the floating surfaces on the glass. With "Reduce motion", every one of them becomes a short ease, without bounce.
enum LiquidMotion {
    /// A piece that appears or grows: the drop that becomes the card, the card that opens.
    static let surgir = Animation.spring(duration: 0.55, bounce: 0.32)
    /// A piece that grows a little more (the band of the hover).
    static let crescer = Animation.spring(duration: 0.45, bounce: 0.22)
    /// Pressing a button: quick, without bounce.
    static let apertar = Animation.spring(duration: 0.22, bounce: 0)
    /// Letting go of a button: back with a bounce.
    static let soltar = Animation.spring(duration: 0.5, bounce: 0.45)
    /// A piece that closes or shrinks: the card that becomes the pill, the pill that becomes the dot.
    static let fechar = Animation.spring(duration: 0.42, bounce: 0.08)
    /// "Reduce motion": the shape goes straight to the new one, in 0.2 s.
    static let esmaecer = Animation.easeInOut(duration: 0.2)

    /// `animation`, or the short ease with "Reduce motion".
    static func anim(_ animation: Animation, reduceMotion: Bool) -> Animation {
        reduceMotion ? esmaecer : animation
    }

    /// Growing opens with `surgir`; shrinking closes with `fechar`.
    static func reshape(from old: CGSize, to new: CGSize, reduceMotion: Bool) -> Animation {
        anim(new.width * new.height >= old.width * old.height ? surgir : fechar, reduceMotion: reduceMotion)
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
        configuration.label
            .overlay(shape.fill(.white.opacity(pressed ? 0.3 : 0)).blendMode(.plusLighter).allowsHitTesting(false))
            .scaleEffect(pressed && !reduceMotion ? grow : 1)
            .animation(LiquidMotion.anim(pressed ? LiquidMotion.apertar : LiquidMotion.soltar, reduceMotion: reduceMotion), value: pressed)
    }
}
