import CoreGraphics
import XCTest
@testable import KiwiHelperCore

/// Spec #1942 (T3020): the Kiwi bubble and the dictation pill come out of a drop and go back into it; with "Reduce
/// motion" (harry #3012), they fade in place.
final class LiquidDropTests: XCTestCase {
    func testOutOfTheDropAndBack() {
        XCTAssertEqual(LiquidDrop.progress(shown: true, reduceMotion: false), 1)
        XCTAssertEqual(LiquidDrop.progress(shown: false, reduceMotion: false), 0, "hidden, the drop")
        XCTAssertEqual(LiquidDrop.step(shown: true, reduceMotion: false), .surgir)
        XCTAssertEqual(LiquidDrop.step(shown: false, reduceMotion: false), .fechar)
    }

    func testReduceMotionFadesInPlace() {
        XCTAssertEqual(LiquidDrop.progress(shown: false, reduceMotion: true), 1, "no drop: the piece at its size")
        XCTAssertEqual(LiquidDrop.step(shown: true, reduceMotion: true), .esmaecer)
        XCTAssertEqual(LiquidDrop.step(shown: false, reduceMotion: true), .esmaecer)
        XCTAssertNil(LiquidDrop.step(shown: true, reduceMotion: true).spring, "no bounce")
        let fade = LiquidDrop.fade(shown: false, reduceMotion: true)
        XCTAssertEqual(fade.duration, 0.2)
        XCTAssertEqual(fade.delay, 0)
        for phase in OverlayPhase.allCases {
            XCTAssertEqual(LiquidDrop.pillPhase(phase, reduceMotion: true), .esmaecer, "\(phase)")
        }
    }

    func testTheDropShowsAtOnceAndFadesAtTheEnd() {
        let out = LiquidDrop.fade(shown: true, reduceMotion: false)
        XCTAssertEqual(out.delay, 0)
        XCTAssertLessThanOrEqual(out.duration, 0.1)
        let back = LiquidDrop.fade(shown: false, reduceMotion: false)
        XCTAssertGreaterThan(back.delay, 0, "it fades only at the end of the way back")
        XCTAssertLessThanOrEqual(back.delay + back.duration, LiquidStep.fechar.spring!.duration, "and is gone when the spring ends")
    }

    func testThePillClosesOnTheCheck() {
        XCTAssertEqual(LiquidDrop.pillPhase(.done, reduceMotion: false), .fechar)
        XCTAssertEqual(LiquidDrop.pillPhase(.processing, reduceMotion: false), .fechar)
        XCTAssertEqual(LiquidDrop.pillPhase(.error, reduceMotion: false), .crescer)
        XCTAssertEqual(LiquidDrop.pillPhase(.listening, reduceMotion: false), .crescer)
    }

    /// The film's check: with "Reduce motion", only the piece's width (fading); without it, the small widths of the drop.
    func testTheFilmsWidths() {
        let fade = [0, 0, 270, 280, 280, 278, 26, 9, 0]
        let drop = [0, 16, 60, 180, 290, 280, 280, 120, 16, 0]
        let eased = [0, 94, 138, 198, 266, 312, 328, 328]
        XCTAssertTrue(LiquidDrop.widthsFit(fade, reduceMotion: true))
        XCTAssertFalse(LiquidDrop.widthsFit(drop, reduceMotion: true), "a drop with Reduce motion on")
        XCTAssertFalse(LiquidDrop.widthsFit(eased, reduceMotion: true), "a size that eases with Reduce motion on")
        XCTAssertTrue(LiquidDrop.widthsFit(drop, reduceMotion: false))
        XCTAssertFalse(LiquidDrop.widthsFit(fade, reduceMotion: false), "no drop without Reduce motion")
        XCTAssertFalse(LiquidDrop.widthsFit([0, 0], reduceMotion: true), "nothing showed")
    }
}
