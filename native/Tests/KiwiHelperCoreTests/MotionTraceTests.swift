import CoreGraphics
import KiwiHelperCore
import XCTest

/// T3021, rodada 1: the probe's check of "Reduce motion" (`--film --film-reduce-motion`): the outline never goes past its
/// new shape; with the springs, it does.
final class MotionTraceTests: XCTestCase {
    private let drop = CGRect(x: 92, y: 42, width: 16, height: 16)
    private let card = CGRect(x: 0, y: 22, width: 200, height: 56)

    func testAnEaseStraightToTheShapeNeverPassesIt() {
        var trace = MotionTrace()
        trace.aim(drop, animated: false)
        trace.sample(drop)
        trace.aim(card, animated: true)
        for t in stride(from: 0.0, through: 1.0, by: 0.1) {
            trace.sample(Self.lerp(drop, card, t * t * (3 - 2 * t)))
        }
        XCTAssertEqual(trace.overshoot, 0, accuracy: 0.01)
    }

    func testASpringThatBouncesPastTheShapeIsCaught() {
        var trace = MotionTrace()
        trace.aim(drop, animated: false)
        trace.aim(card, animated: true)
        for t in [0.0, 0.5, 1.08, 0.97, 1.0] { trace.sample(Self.lerp(drop, card, t)) }
        // 8 % past a move of 92 points on the left and right sides.
        XCTAssertEqual(trace.overshoot, 0.08 * 92, accuracy: 0.01)
    }

    func testTheDropItComesOutOfIsNoOvershoot() {
        // The card, then (no animation) the drop of the next piece far from it, then the ease to the next card.
        var trace = MotionTrace()
        trace.aim(card, animated: true)
        trace.sample(card)
        let next = card.offsetBy(dx: 0, dy: 10)
        let nextDrop = CGRect(x: next.midX - 8, y: next.midY - 8, width: 16, height: 16)
        trace.aim(nextDrop, animated: false)
        trace.sample(nextDrop)
        trace.aim(next, animated: true)
        trace.sample(Self.lerp(nextDrop, next, 0.5))
        trace.sample(next)
        XCTAssertEqual(trace.overshoot, 0, accuracy: 0.01)
    }

    func testAShrinkThatGoesTooSmallIsCaught() {
        var trace = MotionTrace()
        trace.aim(card, animated: false)
        let pill = CGRect(x: 50, y: 38, width: 100, height: 40)
        trace.aim(pill, animated: true)
        trace.sample(Self.lerp(card, pill, 1.05))
        XCTAssertGreaterThan(trace.overshoot, 2)
    }

    private static func lerp(_ a: CGRect, _ b: CGRect, _ t: Double) -> CGRect {
        let t = CGFloat(t)
        return CGRect(
            x: a.minX + (b.minX - a.minX) * t, y: a.minY + (b.minY - a.minY) * t,
            width: a.width + (b.width - a.width) * t, height: a.height + (b.height - a.height) * t
        )
    }
}
