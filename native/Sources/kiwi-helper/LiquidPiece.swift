import KiwiHelperCore
import SwiftUI

// Spec #1942 (phase 2, T3021): the glass of a floating panel as **one piece**, like today's (harry #2995, #3004),
// whose outline the approved springs move from one shape to the next (`LiquidPlan`): the drop that grows into the card,
// the card that flows into the recording pill, the pill that closes into the dot. The panel's content lies on top of
// it, and is cut by the same outline while it moves (`LiquidOutline`), so it never shows outside the glass.
//
// It replaces the `glassEffectID` morph: one view whose frame and corner the spring animates is the same code on the
// screen and in the videos (the morph between two views didn't show off screen, #2209).

extension LiquidShape {
    var shape: RoundedRectangle { RoundedRectangle(cornerRadius: corner, style: .continuous) }
}

/// The glass of the piece, at `shape`. `fill` goes under the glass (the green of "done"); `mark` on top (its ✓).
@available(macOS 26, *)
struct LiquidGlass<Mark: View>: View {
    static var fade: Animation { .easeOut(duration: LiquidStep.easeDuration) }

    let shape: LiquidShape
    var fill: Color? = nil
    @ViewBuilder var mark: () -> Mark

    var body: some View {
        Color.clear
            .frame(width: shape.rect.width, height: shape.rect.height)
            // The green of "done" and its ✓ come in with a short fade, not in one frame (T3021, rodada 1); the outline
            // keeps its own spring.
            .background(shape.shape.fill(fill ?? .clear).animation(Self.fade, value: fill))
            .glassEffect(.regular.interactive(), in: shape.shape)
            .overlay { mark().animation(Self.fade, value: fill) }
            .offset(x: shape.rect.minX, y: shape.rect.minY)
            .allowsHitTesting(false)
    }
}

/// The outline that cuts the content, the same as the glass's.
struct LiquidOutline: View {
    let shape: LiquidShape

    var body: some View {
        shape.shape
            .frame(width: shape.rect.width, height: shape.rect.height)
            .offset(x: shape.rect.minX, y: shape.rect.minY)
    }
}

/// The probe's eye on the motion (`--glass-probe --film`, T3021): every drawn frame of a piece's outline and of a pressed
/// button, to check "Reduce motion" (no spring past the new shape, no button that grows). Nil in the app: nothing is
/// recorded.
enum LiquidTrace {
    /// A new outline for the piece `name`: animated, or there at once (`false`, the drop it comes out of).
    static var aim: ((_ name: String, _ to: CGRect, _ animated: Bool) -> Void)?
    /// The outline of the piece `name`, as drawn in this frame.
    static var outline: ((_ name: String, _ rect: CGRect) -> Void)?
    /// The scale of a pressed button, as drawn in this frame.
    static var press: ((CGFloat) -> Void)?
}

/// Hands each drawn frame of the outline to `LiquidTrace.outline`: a geometry effect that moves nothing, whose
/// animatable value is the in-between one, every frame.
struct LiquidTraced: GeometryEffect {
    let name: String
    var rect: CGRect

    var animatableData: CGRect.AnimatableData {
        get { rect.animatableData }
        set { rect.animatableData = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        LiquidTrace.outline?(name, rect)
        return ProjectionTransform()
    }
}

/// Hands each drawn frame of a button's scale to `LiquidTrace.press`.
struct LiquidPressTraced: GeometryEffect {
    var scale: CGFloat

    var animatableData: CGFloat {
        get { scale }
        set { scale = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        LiquidTrace.press?(scale)
        return ProjectionTransform()
    }
}
