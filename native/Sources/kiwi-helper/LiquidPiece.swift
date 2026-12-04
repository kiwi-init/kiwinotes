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
    let shape: LiquidShape
    var fill: Color? = nil
    @ViewBuilder var mark: () -> Mark

    var body: some View {
        Color.clear
            .frame(width: shape.rect.width, height: shape.rect.height)
            .background(shape.shape.fill(fill ?? .clear))
            .glassEffect(.regular.interactive(), in: shape.shape)
            .overlay { mark() }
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
