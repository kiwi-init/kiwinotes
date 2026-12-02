import XCTest
@testable import KiwiHelperCore

/// L22 (issue #4): when the live text decodes, which part, and what the pill shows.
final class LiveTextTests: XCTestCase {
    private let rate = 16_000.0
    private func n(_ seconds: Double) -> Int { Int(seconds * rate) }

    func testNothingBeforeTheFirstWords() {
        var live = LiveText(sampleRate: rate)
        XCTAssertNil(live.next(total: n(0.5), now: 0, busy: false), "half a second is half a syllable")
        XCTAssertEqual(live.next(total: n(0.6), now: 0.1, busy: false), 0..<n(0.6))
    }

    func testOneDecodeAtATimeAndAtMostEveryInterval() {
        var live = LiveText(sampleRate: rate)
        XCTAssertNil(live.next(total: n(1), now: 0, busy: true), "a decode still running")
        XCTAssertNotNil(live.next(total: n(1), now: 0, busy: false))
        XCTAssertNil(live.next(total: n(1.5), now: 0.4, busy: false), "too soon")
        XCTAssertEqual(live.next(total: n(1.5), now: 0.5, busy: false), 0..<n(1.5))
    }

    func testNeedsNewAudio() {
        var live = LiveText(sampleRate: rate)
        XCTAssertNotNil(live.next(total: n(1), now: 0, busy: false))
        XCTAssertNil(live.next(total: n(1.2), now: 2, busy: false), "0.2 s new is not worth a decode")
        XCTAssertNotNil(live.next(total: n(1.3), now: 2, busy: false))
    }

    func testDecodesOnlyTheEnd() {
        var live = LiveText(sampleRate: rate)
        let total = n(30)
        XCTAssertEqual(live.next(total: total, now: 0, busy: false), (total - n(LiveText.window))..<total,
                       "a long dictation costs the same as an 8 s one")
    }

    func testCutWindowLosesItsFirstWord() {
        var live = LiveText(sampleRate: rate)
        XCTAssertEqual(live.decoded("ão vamos ao parque", cut: true), "vamos ao parque", "the window may start mid-word")
        XCTAssertEqual(live.decoded("Vamos ao parque amanhã", cut: false), "Vamos ao parque amanhã", "the start of the recording is whole")
        XCTAssertEqual(LiveText.clean("ok", cut: true), "ok", "one word alone stays")
    }

    func testSilenceAndRepeatsChangeNothing() {
        var live = LiveText(sampleRate: rate)
        XCTAssertEqual(live.decoded("Bom dia", cut: false), "Bom dia")
        XCTAssertNil(live.decoded("  ", cut: false), "a pause keeps the words on screen")
        XCTAssertEqual(live.text, "Bom dia")
        XCTAssertNil(live.decoded("Bom  dia", cut: false), "same words, nothing to send")
    }

    func testLongTextKeepsTheEndFromAWordStart() {
        let words = (1...60).map { "palavra\($0)" }.joined(separator: " ")
        let shown = LiveText.clean(words, cut: false)
        XCTAssertLessThanOrEqual(shown.count, LiveText.maxLength)
        XCTAssertTrue(shown.hasSuffix("palavra60"))
        XCTAssertTrue(shown.hasPrefix("palavra"), "never half a word at the start: \(shown)")
    }
}
