import XCTest
@testable import KiwiHelperCore

/// L22 (issue #4): when the live text decodes, which part, and what the pill shows.
final class LiveTextTests: XCTestCase {
    private let rate = 16_000.0
    private func n(_ seconds: Double) -> Int { Int(seconds * rate) }

    func testNothingBeforeTheFirstWords() {
        var live = LiveText(sampleRate: rate)
        XCTAssertNil(live.next(total: n(0.5), now: 0, busy: false), "half a second is half a syllable")
        let first = live.next(total: n(0.6), now: 0.1, busy: false)
        XCTAssertEqual(first?.window, 0..<n(0.6))
        XCTAssertEqual(first?.new, 0..<n(0.6), "the first time, everything is new")
    }

    func testOneDecodeAtATimeAndAtMostEveryInterval() {
        var live = LiveText(sampleRate: rate)
        XCTAssertEqual(live.interval, 1, "one decode a second: each costs the same CPU (review #37166)")
        XCTAssertNil(live.next(total: n(1), now: 0, busy: true), "a decode still running")
        XCTAssertNotNil(live.next(total: n(1), now: 0, busy: false))
        XCTAssertNil(live.next(total: n(1.9), now: 0.9, busy: false), "too soon")
        let second = live.next(total: n(2), now: 1, busy: false)
        XCTAssertEqual(second?.window, 0..<n(2))
        XCTAssertEqual(second?.new, n(1)..<n(2), "new: what came since the last one")
    }

    func testThePaceCanBeChangedToMeasure() {
        var live = LiveText(sampleRate: rate, interval: 0.5, window: 4)
        XCTAssertNotNil(live.next(total: n(1), now: 0, busy: false))
        XCTAssertNotNil(live.next(total: n(10), now: 0.5, busy: false))
        XCTAssertEqual(live.next(total: n(20), now: 1, busy: false)?.window, n(16)..<n(20))
        XCTAssertEqual(LiveText(interval: 0).interval, 0.1, "never a busy loop")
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
        XCTAssertEqual(live.next(total: total, now: 0, busy: false)?.window, (total - n(LiveText.defaultWindow))..<total)
    }

    /// Review #37166: a pause costs no decode.
    func testSilenceIsNotDecoded() {
        let silence = [Float](repeating: 0, count: n(1))
        let roomHiss = (0..<n(1)).map { Float(sin(Double($0))) * 0.002 }
        XCTAssertFalse(LiveText.shouldDecode(new: silence))
        XCTAssertFalse(LiveText.shouldDecode(new: roomHiss), "a quiet room's mic is not speech")
        XCTAssertFalse(LiveText.shouldDecode(new: [Float]()))
        var word = roomHiss
        for i in n(0.6)..<n(0.65) { word[i] = Float(sin(Double(i) * 0.3)) * 0.05 } // 50 ms of a quiet voice
        XCTAssertTrue(LiveText.shouldDecode(new: word), "one short sound is enough")
        XCTAssertTrue(LiveText.shouldDecode(new: [Float](repeating: 0.02, count: 100)), "a short tail with sound counts too")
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
