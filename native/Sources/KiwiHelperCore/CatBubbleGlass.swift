import CoreGraphics
import Foundation

/// The Kiwi bubble's glass (spec #33, part C, T539): the page draws the content and, every frame the bubble changes,
/// sends its shape in the `kiwiCat` message (`glass: {x, y, w, h, tail, outline, error}`, `glass: null` when it
/// closes). The native side draws the glass with that shape behind the transparent page.
///
/// Page points, origin at the top left, the same space as the glass view under the page (the web view fills the
/// panel). The tail is the SVG of `bubbleTail.ts` in the corner the page put it (`data-side` in `bubble.css`), so the
/// glass and the page's content stay one piece.
public struct CatBubbleGlass: Equatable, Sendable {
    /// The shell corner the tail comes out of (`TailSide` in `bubbleTail.ts`).
    public enum Tail: String, CaseIterable, Sendable {
        case bottomRight = "bottom-right"
        case bottomLeft = "bottom-left"
        case topRight = "top-right"
        case topLeft = "top-left"

        var right: Bool { self == .bottomRight || self == .topRight }
        var bottom: Bool { self == .bottomRight || self == .bottomLeft }

        /// The page's `TailSide`; a bare `"left"`/`"right"` is the bottom corner.
        public init?(page value: String) {
            switch value {
            case "right": self = .bottomRight
            case "left": self = .bottomLeft
            default: self.init(rawValue: value)
            }
        }
    }

    /// The shell, without the tail.
    public var rect: CGRect
    public var tail: Tail
    /// The outline: the Kiwi color of the current palette, `0xRRGGBB`. Nil: no outline.
    public var outline: UInt32?
    public var error: Bool

    /// The shell's corner radius (`border-radius: 22px` in `bubble.css`).
    public static let radius: CGFloat = 22
    /// The shell's border, inside which the page places the tail's SVG.
    static let border: CGFloat = 2
    /// The tail's SVG box (34 × 24).
    static let tailBox = CGSize(width: 34, height: 24)
    /// The largest shell the page can send: anything bigger is a broken message.
    static let maxSide: CGFloat = 4_000

    public init(rect: CGRect, tail: Tail = .bottomRight, outline: UInt32? = nil, error: Bool = false) {
        self.rect = rect
        self.tail = tail
        self.outline = outline
        self.error = error
    }

    /// The `glass` field of a page message. Nil for `null`, a missing field or a broken shape: no glass.
    public static func parse(_ value: Any?) -> CatBubbleGlass? {
        guard let dict = value as? [String: Any] else { return nil }
        func number(_ key: String) -> CGFloat? {
            guard let n = dict[key] as? NSNumber, n.doubleValue.isFinite else { return nil }
            return CGFloat(n.doubleValue)
        }
        guard let x = number("x"), let y = number("y"), let w = number("w"), let h = number("h"),
              w > 1, h > 1, w <= maxSide, h <= maxSide, abs(x) <= maxSide, abs(y) <= maxSide
        else { return nil }
        let tail = (dict["tail"] as? String).flatMap(Tail.init(page:)) ?? .bottomRight
        let outline = (dict["outline"] as? String).flatMap(color)
        let error = dict["error"] as? Bool ?? false
        return CatBubbleGlass(rect: CGRect(x: x, y: y, width: w, height: h), tail: tail, outline: outline, error: error)
    }

    /// The shape the glass takes, only while the cat is on screen (or on the probe's offscreen panel): a late message
    /// after the cat left must not put a glass back with no bubble (T539 review, #674).
    public static func accepted(_ shape: CatBubbleGlass?, showing: Bool) -> CatBubbleGlass? {
        showing ? shape : nil
    }

    /// `#rrggbb` (also `#rgb`) as `0xRRGGBB`.
    static func color(_ text: String) -> UInt32? {
        var hex = text.trimmingCharacters(in: .whitespaces)
        guard hex.hasPrefix("#") else { return nil }
        hex.removeFirst()
        if hex.count == 3 { hex = hex.map { "\($0)\($0)" }.joined() }
        guard hex.count == 6, hex.allSatisfy(\.isHexDigit) else { return nil }
        return UInt32(hex, radix: 16)
    }

    /// A point of the tail's SVG (34 × 24) in page points: the SVG sits against the inside of the border, in the
    /// tail's corner, and is mirrored like `bubble.css` does (`scaleX(-1)` on the left, `scaleY(-1)` on top).
    func tailPoint(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
        let b = Self.border, box = Self.tailBox
        let px = tail.right ? rect.maxX - b - box.width + x : rect.minX + b + box.width - x
        let py = tail.bottom ? rect.maxY - b + y : rect.minY + b - y
        return CGPoint(x: px, y: py)
    }

    /// The tip of the tail (`TAIL_TIP`: 7.5 in from the corner, 17.5 out).
    public var tip: CGPoint { tailPoint(28.5, 19.5) }

    /// The shell and the tail together, one shape (the glass is one piece). The tail is the SVG's arrow (T3020, harry
    /// #3001): straight sides from the base on the bottom edge (3 to 19 in the SVG) to a sharp tip, pushed into the shell
    /// so the union has no seam.
    public var path: CGPath {
        let body = CGPath(roundedRect: rect, cornerWidth: min(Self.radius, rect.height / 2, rect.width / 2),
                          cornerHeight: min(Self.radius, rect.height / 2, rect.width / 2), transform: nil)
        return body.union(tailPath(scale: 1))
    }

    /// The arrow alone, `scale` times its size around the middle of its base (1: as drawn; 0: nothing).
    func tailPath(scale: CGFloat) -> CGPath {
        let a = tailPoint(3, 1), b = tailPoint(19, 1)
        let mid = CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            let q = tailPoint(x, y)
            return CGPoint(x: mid.x + (q.x - mid.x) * scale, y: mid.y + (q.y - mid.y) * scale)
        }
        let t = CGMutablePath()
        t.move(to: p(3, -8))
        t.addLine(to: p(3, 1))
        t.addLine(to: p(28.5, 19.5))
        t.addLine(to: p(19, 1))
        t.addLine(to: p(19, -8))
        t.closeSubpath()
        return t
    }

    /// The drop the glass comes out of and goes back into (spec #1942, T3020): a circle this wide, at the tail's tip,
    /// against the cat.
    public static let drop: CGFloat = 22

    /**
     The glass on its way out of the cat and back (spec #1942, the approved proposal of T1964; T3020): `p` 0 is the drop
     at the tail's tip, 1 is the bubble (`path`, exactly). In between, the shell's frame and radius go from the drop to
     the bubble, and the arrow grows from its base in the second half, so it comes and goes with the shell. A spring's
     bounce takes `p` a little past 1, and the shell a little past its size.
     */
    /// The shell alone at `p` of the way (0: the drop at the tip; 1: `rect`).
    public func morphShell(_ p: CGFloat) -> CGRect {
        let d = Self.drop, c = tip
        func lerp(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * p }
        return CGRect(x: lerp(c.x - d / 2, rect.minX), y: lerp(c.y - d / 2, rect.minY),
                      width: max(1, lerp(d, rect.width)), height: max(1, lerp(d, rect.height)))
    }

    public func morph(_ p: CGFloat) -> CGPath {
        if abs(p - 1) < 0.001 { return path }
        let d = Self.drop
        func lerp(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * p }
        let r = morphShell(p)
        let radius = max(0, min(lerp(d / 2, Self.radius), r.width / 2, r.height / 2))
        let body = CGPath(roundedRect: r, cornerWidth: radius, cornerHeight: radius, transform: nil)
        let grow = min(1.2, max(0, (p - 0.5) / 0.5))
        guard grow > 0.01 else { return body }
        var shell = self
        shell.rect = r
        return body.union(shell.tailPath(scale: grow))
    }

    /// The outline drawn on the glass (spec #1942, harry #1952, T3020): none in the Kiwi's color, which didn't go with
    /// the glass. Only an error keeps a red outline, because a red tint hardly shows on the glass (T140).
    public var strokesOutline: Bool { error }

    /// Everything the glass covers: the shell and the tail.
    public var bounds: CGRect { path.boundingBoxOfPath }
}
