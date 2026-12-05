import CoreGraphics

/// A glass piece that comes out of a drop and goes back into it (spec #1942, T3020): the Kiwi bubble, out of the tail's
/// tip against the cat, and the dictation pill, out of a drop at the bottom of the screen. With "Reduce motion" (harry
/// #3012) it doesn't come out of anything: it fades in place, at its size.
public enum LiquidDrop {
    /// How far out of the drop: 1 is the piece, 0 the drop. With "Reduce motion", always the piece.
    public static func progress(shown: Bool, reduceMotion: Bool) -> CGFloat {
        shown || reduceMotion ? 1 : 0
    }

    /// The way out with `surgir`, the way back with `fechar`; with "Reduce motion", the short ease.
    public static func step(shown: Bool, reduceMotion: Bool) -> LiquidStep {
        LiquidStep.step(shown ? .surgir : .fechar, reduceMotion: reduceMotion)
    }

    /// The fade of the piece itself: the drop shows at once on the way out, and on the way back it fades only at the
    /// end, into the cat or the screen's edge. With "Reduce motion", the whole way is the fade.
    public static func fade(shown: Bool, reduceMotion: Bool) -> (duration: Double, delay: Double) {
        if reduceMotion { return (LiquidStep.easeDuration, 0) }
        return shown ? (0.1, 0) : (0.16, 0.22)
    }

    /// The dictation pill changing phase: it closes on the dots and on the ✓ with `fechar`, and grows again (a message,
    /// an error, listening) with `crescer`.
    public static func pillPhase(_ phase: OverlayPhase, reduceMotion: Bool) -> LiquidStep {
        LiquidStep.step(phase == .done || phase == .processing ? .fechar : .crescer, reduceMotion: reduceMotion)
    }

    /// A film frame by frame (`--glass-probe --film`): the width of the piece in each frame of a way in or out, and the
    /// frames in between (narrower than `tolerance` of the widest). A fade has at most `fadingFrames` of them, the faint
    /// edge of its last frames; the drop, or a size that eases, has more (5 or more, at 30 per second). With "Reduce
    /// motion", the way has to be a fade; without it, the drop.
    public static func widthsFit(_ widths: [Int], reduceMotion: Bool, tolerance: Double = 0.85, fadingFrames: Int = 2) -> Bool {
        let seen = widths.filter { $0 > 0 }
        guard let full = seen.max(), full > 0 else { return false }
        let between = seen.filter { Double($0) < tolerance * Double(full) }.count
        return reduceMotion ? between <= fadingFrames : between > fadingFrames
    }
}
