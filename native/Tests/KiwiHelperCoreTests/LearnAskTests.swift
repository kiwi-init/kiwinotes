import Foundation
import XCTest
@testable import KiwiHelperCore

/// Spec #71 B (T601): the Service's card, with a fake clock.
final class LearnAskTests: XCTestCase {
    private var timers: [(TimeInterval, () -> Void)] = []
    private var answers: [(LearnAsk, LearnAskAnswer)] = []
    private var shown: [LearnAsk?] = []

    private func prompt() -> LearnAskPrompt {
        let p = LearnAskPrompt { [unowned self] delay, run in timers.append((delay, run)) }
        p.onAnswer = { [unowned self] in answers.append(($0, $1)) }
        p.onChange = { [unowned self] in shown.append($0) }
        return p
    }

    private let cilo = LearnAsk(word: "Cilo", prefill: "Silo")
    private let kube = LearnAsk(word: "cube control", prefill: "cube control")

    func testAddGivesTheTypedWordOnce() {
        let p = prompt()
        p.ask(cilo)
        XCTAssertEqual(shown, [cilo])
        XCTAssertTrue(p.answer(.add("  SILO ")))
        XCTAssertEqual(answers.map(\.1), [.add("SILO")])
        XCTAssertNil(p.current)
        XCTAssertEqual(shown.last, .some(nil))
        // Only once.
        XCTAssertFalse(p.answer(.notNow))
        XCTAssertEqual(answers.count, 1)
    }

    func testEmptyOrMultiLineAddKeepsTheCard() {
        let p = prompt()
        p.ask(cilo)
        XCTAssertFalse(p.answer(.add("   ")))
        XCTAssertFalse(p.answer(.add("SILO\nSILO")))
        XCTAssertEqual(p.current, cilo)
        XCTAssertTrue(answers.isEmpty)
    }

    func testEscapeGivesNothing() {
        let p = prompt()
        p.ask(cilo)
        p.answer(.notNow)
        XCTAssertEqual(answers.map(\.1), [.notNow])
    }

    func testTimeoutExpiresUnderTheServiceCap() {
        let p = prompt()
        p.ask(cilo)
        XCTAssertEqual(timers.count, 1)
        XCTAssertEqual(timers[0].0, ServiceLearn.cardTimeout)
        timers[0].1()
        XCTAssertEqual(answers.map(\.1), [.expired])
        XCTAssertNil(p.current)
    }

    func testAnOldTimerDoesNotCloseANewerCard() {
        let p = prompt()
        p.ask(cilo)
        p.answer(.notNow)
        p.ask(kube)
        timers[0].1()
        XCTAssertEqual(p.current, kube)
        XCTAssertEqual(answers.map(\.1), [.notNow])
    }

    func testANewerRequestExpiresTheOldOne() {
        let p = prompt()
        p.ask(cilo)
        p.ask(kube)
        XCTAssertEqual(answers.map(\.0), [cilo])
        XCTAssertEqual(answers.map(\.1), [.expired])
        XCTAssertEqual(p.current, kube)
    }

    func testDictationExpiresIt() {
        let p = prompt()
        p.ask(cilo)
        p.dictationStarted()
        XCTAssertEqual(answers.map(\.1), [.expired])
        p.dictationStarted()
        XCTAssertEqual(answers.count, 1)
    }

    // MARK: - which card, and the keyboard (lead #652: one test for each path)

    func testTheDictationCardNeverTakesTheKeyboard() {
        let card = LearnCard.showing(offer: LearnOffer(from: "Cilo", to: "SILO"), ask: nil)
        XCTAssertEqual(card, .offer(LearnOffer(from: "Cilo", to: "SILO")))
        XCTAssertEqual(card?.takesKeyboard, false)
    }

    func testTheServiceCardTakesTheKeyboard() {
        let card = LearnCard.showing(offer: nil, ask: cilo)
        XCTAssertEqual(card, .ask(cilo))
        XCTAssertEqual(card?.takesKeyboard, true)
    }

    func testTheServiceCardWinsOverAnOffer() {
        XCTAssertEqual(LearnCard.showing(offer: LearnOffer(from: "Cilo", to: "SILO"), ask: kube), .ask(kube))
        XCTAssertNil(LearnCard.showing(offer: nil, ask: nil))
    }
}
