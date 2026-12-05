import CoreGraphics
import XCTest
@testable import KiwiHelperCore

/// Spec #33, part C (T539): the bubble's shape from the page message to the glass view, with the tail in each corner.
final class CatBubbleGlassTests: XCTestCase {
    private let shell = CGRect(x: 100, y: 50, width: 300, height: 120)

    // MARK: - the message

    func testParsesTheGlassField() {
        let glass = CatBubbleGlass.parse(["x": 100, "y": 50, "w": 300, "h": 120, "tail": "bottom-left", "outline": "#F472b6", "error": true])
        XCTAssertEqual(glass, CatBubbleGlass(rect: shell, tail: .bottomLeft, outline: 0xF472B6, error: true))
    }

    func testFractionalPoints() {
        let glass = CatBubbleGlass.parse(["x": 10.5, "y": 20.25, "w": 200.75, "h": 64.5])
        XCTAssertEqual(glass?.rect, CGRect(x: 10.5, y: 20.25, width: 200.75, height: 64.5))
    }

    func testNullOrMissingIsNoGlass() {
        XCTAssertNil(CatBubbleGlass.parse(nil))
        XCTAssertNil(CatBubbleGlass.parse(NSNull()))
        XCTAssertNil(CatBubbleGlass.parse("glass"))
        XCTAssertNil(CatBubbleGlass.parse(["x": 1, "y": 2, "w": 300]))
    }

    func testBrokenShapeIsNoGlass() {
        XCTAssertNil(CatBubbleGlass.parse(["x": 0, "y": 0, "w": 0, "h": 120]))
        XCTAssertNil(CatBubbleGlass.parse(["x": 0, "y": 0, "w": 300, "h": -4]))
        XCTAssertNil(CatBubbleGlass.parse(["x": Double.nan, "y": 0, "w": 300, "h": 120]))
        XCTAssertNil(CatBubbleGlass.parse(["x": 0, "y": 0, "w": Double.infinity, "h": 120]))
        XCTAssertNil(CatBubbleGlass.parse(["x": 0, "y": 0, "w": 90_000, "h": 120]))
        XCTAssertNil(CatBubbleGlass.parse(["x": "0", "y": 0, "w": 300, "h": 120]))
    }

    func testTailNames() {
        let names: [String: CatBubbleGlass.Tail] = [
            "bottom-right": .bottomRight, "bottom-left": .bottomLeft, "top-right": .topRight, "top-left": .topLeft,
            "right": .bottomRight, "left": .bottomLeft,
        ]
        for (name, tail) in names {
            XCTAssertEqual(CatBubbleGlass.parse(["x": 0, "y": 0, "w": 300, "h": 120, "tail": name])?.tail, tail, name)
        }
        // An unknown or missing side is the default corner, never a broken glass.
        XCTAssertEqual(CatBubbleGlass.parse(["x": 0, "y": 0, "w": 300, "h": 120, "tail": "middle"])?.tail, .bottomRight)
        XCTAssertEqual(CatBubbleGlass.parse(["x": 0, "y": 0, "w": 300, "h": 120])?.tail, .bottomRight)
    }

    func testOutlineColor() {
        XCTAssertEqual(CatBubbleGlass.color("#f472b6"), 0xF472B6)
        XCTAssertEqual(CatBubbleGlass.color("#fff"), 0xFFFFFF)
        XCTAssertNil(CatBubbleGlass.color("f472b6"))
        XCTAssertNil(CatBubbleGlass.color("#f472b"))
        XCTAssertNil(CatBubbleGlass.color("#gggggg"))
        XCTAssertNil(CatBubbleGlass.color("red"))
        // A bad color drops only the outline.
        let glass = CatBubbleGlass.parse(["x": 0, "y": 0, "w": 300, "h": 120, "outline": "url(x)"])
        XCTAssertNotNil(glass)
        XCTAssertNil(glass?.outline)
    }

    func testGlassOnlyWithTheCatShowing() {
        let shape = CatBubbleGlass(rect: shell)
        XCTAssertEqual(CatBubbleGlass.accepted(shape, showing: true), shape)
        // A late shape after the cat left: no glass without a bubble (#674).
        XCTAssertNil(CatBubbleGlass.accepted(shape, showing: false))
        XCTAssertNil(CatBubbleGlass.accepted(nil, showing: true))
    }

    // MARK: - the shape, page → window

    /// `TAIL_TIP` in `bubbleTail.ts`: 7.5 in from the shell corner, 17.5 out, mirrored per corner.
    /// No outline in the Kiwi's color (T3020): even with the page's color, only an error is stroked.
    func testOnlyTheErrorHasAnOutline() {
        let kiwi = CatBubbleGlass.parse(["x": 0, "y": 0, "w": 300, "h": 120, "outline": "#f472b6"])
        XCTAssertEqual(kiwi?.outline, 0xF472B6)
        XCTAssertEqual(kiwi?.strokesOutline, false)
        let error = CatBubbleGlass.parse(["x": 0, "y": 0, "w": 300, "h": 120, "outline": "#f472b6", "error": true])
        XCTAssertEqual(error?.strokesOutline, true)
    }

    func testTipInEachCorner() {
        let tips: [CatBubbleGlass.Tail: CGPoint] = [
            .bottomRight: CGPoint(x: shell.maxX - 7.5, y: shell.maxY + 17.5),
            .bottomLeft: CGPoint(x: shell.minX + 7.5, y: shell.maxY + 17.5),
            .topRight: CGPoint(x: shell.maxX - 7.5, y: shell.minY - 17.5),
            .topLeft: CGPoint(x: shell.minX + 7.5, y: shell.minY - 17.5),
        ]
        for (tail, tip) in tips {
            let glass = CatBubbleGlass(rect: shell, tail: tail)
            XCTAssertEqual(glass.tip.x, tip.x, accuracy: 0.001, "\(tail)")
            XCTAssertEqual(glass.tip.y, tip.y, accuracy: 0.001, "\(tail)")
        }
    }

    func testShapeIsTheShellAndTheTail() {
        for tail in CatBubbleGlass.Tail.allCases {
            let glass = CatBubbleGlass(rect: shell, tail: tail)
            let path = glass.path
            // The shell's middle, and the tail just inside the tip.
            XCTAssertTrue(path.contains(CGPoint(x: shell.midX, y: shell.midY)), "\(tail)")
            XCTAssertTrue(path.contains(glass.tailPoint(13, 6)), "\(tail)")
            XCTAssertTrue(path.contains(glass.tailPoint(26, 17)), "\(tail)")
            // The tail only grows the shape on its own side, and only by the tail.
            let bounds = glass.bounds
            XCTAssertEqual(bounds.minX, shell.minX, accuracy: 0.5, "\(tail)")
            XCTAssertEqual(bounds.maxX, shell.maxX, accuracy: 0.5, "\(tail)")
            if tail == .bottomRight || tail == .bottomLeft {
                XCTAssertEqual(bounds.minY, shell.minY, accuracy: 0.5, "\(tail)")
                XCTAssertEqual(bounds.maxY, glass.tip.y, accuracy: 0.5, "\(tail)")
            } else {
                XCTAssertEqual(bounds.minY, glass.tip.y, accuracy: 0.5, "\(tail)")
                XCTAssertEqual(bounds.maxY, shell.maxY, accuracy: 0.5, "\(tail)")
            }
        }
    }

    /// The arrow (T3020, harry #3001): straight sides. Just outside the middle of each side is outside the glass, just
    /// inside is in it. A curved side (the drop of before) bows out and takes the point outside.
    func testTheTailIsAnArrowWithStraightSides() {
        for tail in CatBubbleGlass.Tail.allCases {
            let glass = CatBubbleGlass(rect: CGRect(x: 40, y: 60, width: 280, height: 103), tail: tail)
            let path = glass.path
            let base = [glass.tailPoint(3, 1), glass.tailPoint(19, 1)], tip = glass.tip
            for b in base {
                let mid = CGPoint(x: (b.x + tip.x) / 2, y: (b.y + tip.y) / 2)
                // The normal of the side, toward the other base point (inside) and away from it (outside).
                let other = b == base[0] ? base[1] : base[0]
                var n = CGVector(dx: -(tip.y - b.y), dy: tip.x - b.x)
                let len = (n.dx * n.dx + n.dy * n.dy).squareRoot()
                n = CGVector(dx: n.dx / len, dy: n.dy / len)
                if (other.x - mid.x) * n.dx + (other.y - mid.y) * n.dy < 0 { n = CGVector(dx: -n.dx, dy: -n.dy) }
                XCTAssertTrue(path.contains(CGPoint(x: mid.x + n.dx * 1.2, y: mid.y + n.dy * 1.2)), "\(tail) inside")
                XCTAssertFalse(path.contains(CGPoint(x: mid.x - n.dx * 1.2, y: mid.y - n.dy * 1.2)), "\(tail) outside")
            }
        }
    }

    /// The glass comes out of the cat (T3020): a drop at the tip, then the shell grows to the bubble, the arrow with it.
    func testTheGlassGrowsFromADropAtTheTipToTheBubble() {
        for tail in CatBubbleGlass.Tail.allCases {
            let glass = CatBubbleGlass(rect: CGRect(x: 40, y: 60, width: 280, height: 103), tail: tail)
            let start = glass.morph(0).boundingBoxOfPath
            XCTAssertEqual(start.width, CatBubbleGlass.drop, accuracy: 0.5, "\(tail)")
            XCTAssertEqual(start.midX, glass.tip.x, accuracy: 0.5, "\(tail)")
            XCTAssertEqual(start.midY, glass.tip.y, accuracy: 0.5, "\(tail)")
            // Halfway: bigger than the drop, smaller than the bubble, and no arrow yet.
            let half = glass.morph(0.5).boundingBoxOfPath
            XCTAssertTrue(half.width > start.width && half.width < glass.rect.width, "\(tail)")
            // Halfway the glass is the shell alone: nothing sticks out of it.
            let shell = glass.morphShell(0.5)
            XCTAssertEqual(half.minX, shell.minX, accuracy: 0.5, "\(tail): the arrow comes in the second half")
            XCTAssertEqual(half.maxX, shell.maxX, accuracy: 0.5, "\(tail)")
            XCTAssertEqual(half.minY, shell.minY, accuracy: 0.5, "\(tail)")
            XCTAssertEqual(half.maxY, shell.maxY, accuracy: 0.5, "\(tail)")
            // At three quarters the arrow already sticks out of the shell, toward the cat.
            let q = glass.morph(0.75).boundingBoxOfPath, qs = glass.morphShell(0.75)
            XCTAssertTrue(q.height > qs.height + 3 || q.width > qs.width + 3, "\(tail): the arrow grows with the shell")
            // The end is the bubble, arrow and all.
            XCTAssertEqual(glass.morph(1), glass.path, "\(tail)")
            XCTAssertTrue(glass.morph(0.999).contains(glass.tailPoint(24, 14)), "\(tail)")
            // It grows the whole way.
            var last: CGFloat = 0
            for k in 0...10 {
                let area = glass.morph(CGFloat(k) / 10).boundingBoxOfPath
                XCTAssertGreaterThanOrEqual(area.width * area.height, last, "\(tail) at \(k)")
                last = area.width * area.height
            }
        }
    }

    func testNoTailInTheOtherCorners() {
        let glass = CatBubbleGlass(rect: shell, tail: .bottomRight)
        let path = glass.path
        XCTAssertFalse(path.contains(CGPoint(x: shell.minX + 7.5, y: shell.maxY + 10)))
        XCTAssertFalse(path.contains(CGPoint(x: shell.maxX - 7.5, y: shell.minY - 10)))
        // The rounded corners are cut, like `border-radius: 22px`.
        XCTAssertFalse(path.contains(CGPoint(x: shell.minX + 1, y: shell.minY + 1)))
    }

    func testSmallShellKeepsARoundShape() {
        // A one-line bubble shorter than two radii: the ends are half circles, not a broken path.
        let glass = CatBubbleGlass(rect: CGRect(x: 0, y: 0, width: 120, height: 30))
        XCTAssertTrue(glass.path.contains(CGPoint(x: 60, y: 15)))
        XCTAssertFalse(glass.path.contains(CGPoint(x: 1, y: 1)))
    }
}
