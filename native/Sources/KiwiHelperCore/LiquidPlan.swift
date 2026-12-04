import CoreGraphics
import Foundation

/// Spec #1942 (phase 2, T3021): the liquid glass of the meeting panel and the dictionary card as **one piece**, like
/// today's (harry #2995, #3004), whose outline the approved springs move from one shape to the next. This is the plan
/// of that outline (where it goes and with which spring); the helper draws it (`LiquidGlass`).

/// One step of the approved motion (the lab's `Estilo`, T1964 and T2030).
public enum LiquidStep: String, Equatable, Sendable {
    /// A piece that appears or grows: the drop that becomes the card.
    case surgir
    /// The band of the hover, growing out of the pill.
    case crescer
    /// A button pressed: quick, without bounce.
    case apertar
    /// A button let go: back with a bounce.
    case soltar
    /// A piece that closes or shrinks: the card into the pill, the pill into the dot.
    case fechar
    /// "Reduce motion": a short ease, straight to the new shape, without bounce.
    case esmaecer

    /// The spring (its duration and bounce), or nil for the ease of "Reduce motion".
    public var spring: (duration: Double, bounce: Double)? {
        switch self {
        case .surgir: return (0.55, 0.32)
        case .crescer: return (0.45, 0.22)
        case .apertar: return (0.22, 0)
        case .soltar: return (0.5, 0.45)
        case .fechar: return (0.42, 0.08)
        case .esmaecer: return nil
        }
    }

    /// How long the ease of "Reduce motion" takes.
    public static let easeDuration = 0.2

    /// `step`, or the ease with "Reduce motion".
    public static func step(_ step: LiquidStep, reduceMotion: Bool) -> LiquidStep {
        reduceMotion ? .esmaecer : step
    }

    /// The step from one size to the next: the band opening grows with `crescer`, a bigger piece with `surgir`, a
    /// smaller one with `fechar`.
    public static func reshape(from old: CGSize, to new: CGSize, band: Bool = false, reduceMotion: Bool) -> LiquidStep {
        let grows = new.width * new.height >= old.width * old.height
        if band && grows { return step(.crescer, reduceMotion: reduceMotion) }
        return step(grows ? .surgir : .fechar, reduceMotion: reduceMotion)
    }
}

/// The outline of the glass piece, in the panel's coordinates (top-left origin).
public struct LiquidShape: Equatable, Sendable {
    public var rect: CGRect
    /// The corner; more than half the height draws a capsule.
    public var radius: CGFloat

    public init(rect: CGRect, radius: CGFloat) {
        self.rect = rect
        self.radius = radius
    }

    public static let zero = LiquidShape(rect: .zero, radius: 0)

    /// The corner as drawn: never more than half the height (a capsule).
    public var corner: CGFloat { min(radius, rect.height / 2) }

    /// A round drop of `side` at the center of `rect`: where a piece starts and where it ends.
    public static func drop(at rect: CGRect, side: CGFloat) -> LiquidShape {
        LiquidShape(rect: CGRect(x: rect.midX - side / 2, y: rect.midY - side / 2, width: side, height: side), radius: side / 2)
    }
}

public enum LiquidPlan {
    /// The drop a piece comes out of and goes back into.
    public static let dropSide: CGFloat = 16
    /// The green ✓ a piece closes into after ✓ or "Adicionar".
    public static let doneSide: CGFloat = 40
    /// A capsule, whatever the height.
    public static let capsule = CGFloat.infinity

    /// The meeting panel's glass: around the card or the pill (with the band's room on hover), or the small icon when
    /// minimized (with the expand button inside it on hover). The same parts that take the click (`MeetingChrome`).
    public static func meeting(content: CGRect, chrome: MeetingChrome, pill: Bool, cardRadius: CGFloat) -> LiquidShape {
        if chrome.minimized {
            let box = MeetingChrome.box(content: content, minimized: true)
            let width = MeetingChrome.icon + (chrome.showsExpand ? MeetingChrome.iconExpand : 0)
            return LiquidShape(rect: CGRect(x: box.minX, y: box.minY, width: width, height: box.height), radius: capsule)
        }
        let band = chrome.showsBand ? MeetingChrome.bandWidth : 0
        let rect = CGRect(x: content.minX - band, y: content.minY, width: content.width + band, height: content.height)
        return LiquidShape(rect: rect, radius: pill ? capsule : cardRadius)
    }

    /// Where a piece goes when it leaves: back into a drop, or, after ✓ or "Adicionar", into the green ✓.
    public static func leaving(from shape: LiquidShape, done: Bool) -> LiquidShape {
        .drop(at: shape.rect, side: done ? doneSide : dropSide)
    }

    /// How long the window stays after the piece starts to leave: on the glass it closes first (and shows its ✓).
    /// Off the glass, today's 0.3 s.
    public static func orderOutDelay(glass: Bool, done: Bool) -> TimeInterval {
        glass ? (done ? 0.95 : 0.5) : 0.3
    }
}

/// The probe's windows (`--glass-probe --film`, T3021): one is only shown, and only filmed, while it is outside every
/// screen. Nothing of a test may reach anyone's screen (#2729).
public enum ProbeWindows {
    public static func offscreen(_ frame: CGRect, screens: [CGRect]) -> Bool {
        !screens.contains { $0.intersects(frame) }
    }
}

/// The probe's record of a piece's outline, frame by frame (`--film`, T3021): how far it went past the shape it was
/// going to. With "Reduce motion" the ease goes straight there and never passes it; the springs do, with their bounce.
public struct MotionTrace: Sendable {
    /// The most any side went past its new place, in points.
    public private(set) var overshoot: CGFloat = 0
    private var from: CGRect?
    private var target: CGRect?
    private var last: CGRect?

    public init() {}

    /// A new shape to go to: from where the outline is now, or there at once (`animated` false: the drop it comes out
    /// of).
    public mutating func aim(_ to: CGRect, animated: Bool) {
        from = animated ? (last ?? to) : to
        target = to
        if !animated { last = to }
    }

    /// The outline as drawn in one frame.
    public mutating func sample(_ rect: CGRect) {
        last = rect
        guard let from, let target else { return }
        let sides: [(CGRect) -> CGFloat] = [{ $0.minX }, { $0.minY }, { $0.maxX }, { $0.maxY }]
        for side in sides {
            let move = side(target) - side(from)
            // A side that barely moves has no direction to pass.
            guard abs(move) >= 1 else { continue }
            let past = (side(rect) - side(target)) * (move > 0 ? 1 : -1)
            overshoot = max(overshoot, past)
        }
    }
}
