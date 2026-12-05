import CoreGraphics
import XCTest
@testable import KiwiHelperCore

/// Spec #1942 (phase 2, T3021): the meeting panel and the dictionary card as one glass piece, moved by the approved
/// springs.
final class LiquidPlanTests: XCTestCase {
    private let content = CGRect(x: 100, y: 22, width: 168, height: 40)

    func testTheApprovedSprings() {
        XCTAssertEqual(LiquidStep.surgir.spring?.duration, 0.55)
        XCTAssertEqual(LiquidStep.surgir.spring?.bounce, 0.32)
        XCTAssertEqual(LiquidStep.crescer.spring?.bounce, 0.22)
        XCTAssertEqual(LiquidStep.apertar.spring?.bounce, 0)
        XCTAssertEqual(LiquidStep.soltar.spring?.bounce, 0.45)
        XCTAssertEqual(LiquidStep.fechar.spring?.duration, 0.42)
        XCTAssertNil(LiquidStep.esmaecer.spring)
    }

    func testGrowingOpensAndShrinkingCloses() {
        let card = CGSize(width: 430, height: 56), pill = CGSize(width: 168, height: 40)
        XCTAssertEqual(LiquidStep.reshape(from: pill, to: card, reduceMotion: false), .surgir)
        XCTAssertEqual(LiquidStep.reshape(from: card, to: pill, reduceMotion: false), .fechar)
        XCTAssertEqual(LiquidStep.reshape(from: pill, to: CGSize(width: 234, height: 40), band: true, reduceMotion: false), .crescer)
        // The band closing is a shrink: it closes, it doesn't grow.
        XCTAssertEqual(LiquidStep.reshape(from: CGSize(width: 234, height: 40), to: pill, band: true, reduceMotion: false), .fechar)
    }

    func testReduceMotionIsAlwaysTheShortEase() {
        let card = CGSize(width: 430, height: 56), pill = CGSize(width: 168, height: 40)
        XCTAssertEqual(LiquidStep.reshape(from: pill, to: card, reduceMotion: true), .esmaecer)
        XCTAssertEqual(LiquidStep.reshape(from: card, to: pill, reduceMotion: true), .esmaecer)
        XCTAssertEqual(LiquidStep.reshape(from: pill, to: card, band: true, reduceMotion: true), .esmaecer)
        for step in [LiquidStep.surgir, .crescer, .apertar, .soltar, .fechar] {
            XCTAssertEqual(LiquidStep.step(step, reduceMotion: true), .esmaecer)
            XCTAssertEqual(LiquidStep.step(step, reduceMotion: false), step)
        }
        XCTAssertEqual(LiquidStep.easeDuration, 0.2)
    }

    /// The glass covers exactly what takes the click (`MeetingChrome.clickBox` without the slack), in every state:
    /// one piece, with the band and the expand inside it.
    func testTheMeetingGlassIsTheClickablePiece() {
        var chrome = MeetingChrome()
        for hover in [false, true] {
            for minimized in [false, true] {
                chrome = MeetingChrome(minimized: minimized)
                chrome.hover = hover
                let shape = LiquidPlan.meeting(content: content, chrome: chrome, pill: true, cardRadius: 18)
                XCTAssertEqual(shape.rect, MeetingChrome.clickBox(content: content, chrome: chrome, slack: 0), "hover \(hover), minimized \(minimized)")
            }
        }
    }

    func testTheCardKeepsItsCornerAndThePillIsACapsule() {
        let card = LiquidPlan.meeting(content: content, chrome: MeetingChrome(), pill: false, cardRadius: 18)
        XCTAssertEqual(card.corner, 18)
        let pill = LiquidPlan.meeting(content: content, chrome: MeetingChrome(), pill: true, cardRadius: 18)
        XCTAssertEqual(pill.corner, 20)
        let icon = LiquidPlan.meeting(content: content, chrome: MeetingChrome(minimized: true), pill: false, cardRadius: 18)
        XCTAssertEqual(icon.rect.size, CGSize(width: MeetingChrome.icon, height: MeetingChrome.icon))
        XCTAssertEqual(icon.corner, MeetingChrome.icon / 2)
    }

    func testItLeavesIntoADropOrTheGreenCheck() {
        let shape = LiquidShape(rect: content, radius: 18)
        let drop = LiquidPlan.leaving(from: shape, done: false)
        XCTAssertEqual(drop.rect.size, CGSize(width: LiquidPlan.dropSide, height: LiquidPlan.dropSide))
        XCTAssertEqual(drop.rect.midX, content.midX)
        XCTAssertEqual(drop.rect.midY, content.midY)
        XCTAssertEqual(drop.corner, LiquidPlan.dropSide / 2)
        let done = LiquidPlan.leaving(from: shape, done: true)
        XCTAssertEqual(done.rect.size, CGSize(width: LiquidPlan.doneSide, height: LiquidPlan.doneSide))
        XCTAssertEqual(done.rect.midX, content.midX)
    }

    /// Off the glass ("Reduce transparency", before macOS 26), the window goes like today.
    func testTheWindowWaitsForTheGlassToClose() {
        XCTAssertEqual(LiquidPlan.orderOutDelay(glass: false, done: false), 0.3)
        XCTAssertEqual(LiquidPlan.orderOutDelay(glass: false, done: true), 0.3)
        XCTAssertGreaterThan(LiquidPlan.orderOutDelay(glass: true, done: false), LiquidStep.fechar.spring!.duration)
        XCTAssertGreaterThan(LiquidPlan.orderOutDelay(glass: true, done: true), LiquidPlan.orderOutDelay(glass: true, done: false))
    }

    func testAProbeWindowOnAnyScreenIsCaught() {
        let screens = [CGRect(x: 0, y: 0, width: 1512, height: 982), CGRect(x: 1512, y: 0, width: 1920, height: 1080)]
        XCTAssertTrue(ProbeWindows.offscreen(CGRect(x: -30_000, y: -30_000, width: 612, height: 92), screens: screens))
        XCTAssertFalse(ProbeWindows.offscreen(CGRect(x: 0, y: 0, width: 612, height: 92), screens: screens))
        XCTAssertFalse(ProbeWindows.offscreen(CGRect(x: 2000, y: 500, width: 612, height: 92), screens: screens))
        // A corner over the edge is on the screen.
        XCTAssertFalse(ProbeWindows.offscreen(CGRect(x: -600, y: 10, width: 612, height: 92), screens: screens))
    }
}
