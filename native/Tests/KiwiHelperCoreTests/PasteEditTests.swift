import XCTest
@testable import KiwiHelperCore

final class PasteEditTests: XCTestCase {
    func testLocatesThePasteAndReadsTheCorrection() throws {
        let region = try XCTUnwrap(PastedRegion.locate(before: "Oi, ", after: "Oi, mandei para o Cilo.", pasted: "mandei para o Cilo."))
        XCTAssertEqual(region, PastedRegion(prefix: "Oi, ", pasted: "mandei para o Cilo.", suffix: ""))
        XCTAssertEqual(region.edited("Oi, mandei para o SILO."), "mandei para o SILO.")
        XCTAssertNil(region.edited("Oi, mandei para o Cilo."))
    }

    func testPasteInTheMiddleKeepsBothSides() throws {
        let region = try XCTUnwrap(PastedRegion.locate(before: "A  B", after: "A o Cilo B", pasted: "o Cilo"))
        XCTAssertEqual(region.prefix, "A ")
        XCTAssertEqual(region.suffix, " B")
        XCTAssertEqual(region.edited("A o SILO B"), "o SILO")
    }

    /// An edit outside the pasted stretch isn't about the dictation.
    func testEditAroundThePasteIsIgnored() throws {
        let region = try XCTUnwrap(PastedRegion.locate(before: "Oi, ", after: "Oi, o Cilo", pasted: "o Cilo"))
        XCTAssertNil(region.edited("Olá, o SILO"))
        XCTAssertNil(region.edited(""))
    }

    func testPasteThatDoesNotMatchIsNotLocated() {
        XCTAssertNil(PastedRegion.locate(before: "Oi", after: "Oi o Cilo", pasted: "outra coisa"))
        XCTAssertNil(PastedRegion.locate(before: "Oi", after: "Oi", pasted: "x"))
        XCTAssertNil(PastedRegion.locate(before: "", after: "", pasted: ""))
    }

    // Issue #1: why a paste isn't located, and how the watch ends, without text.

    func testWhyNotLocatedGivesTheReasonAndCounts() {
        // The field also gained a line break the paste didn't carry.
        XCTAssertEqual(PastedRegion.whyNotLocated(before: "Lista", after: "Lista o Cilo\n", pasted: " o Cilo"), "count(+8/7)")
        // The leading space Kiwi added was swallowed.
        XCTAssertEqual(PastedRegion.whyNotLocated(before: "Lista ", after: "Lista o Cilo", pasted: " o Cilo"), "count(+6/7)")
        XCTAssertEqual(PastedRegion.whyNotLocated(before: "Oi", after: "Oi o Cilo", pasted: "o Silo "), "moved")
        XCTAssertEqual(PastedRegion.whyNotLocated(before: "ab", after: "abxy", pasted: "cd"), "moved")
        // The paste is there, but the text after it changed too.
        XCTAssertEqual(PastedRegion.whyNotLocated(before: "abc", after: "abXbd", pasted: "Xb"), "around")
        XCTAssertEqual(PastedRegion.whyNotLocated(before: "", after: "", pasted: ""), "empty")
    }

    /// Issue #1: the start of the watch after a confirmed paste, and why it doesn't start.
    func testStartDecision() {
        let before = PasteSnapshot(element: 7, role: "AXTextArea", value: "Lista: ")
        func now(_ value: String?, element: Int = 7) -> PasteSnapshot { PasteSnapshot(element: element, role: "AXTextArea", value: value) }
        XCTAssertEqual(PasteEditStart.decide(before: before, now: now("Lista: o Cilo"), pasted: "o Cilo"),
                       .watch(PastedRegion(prefix: "Lista: ", pasted: "o Cilo", suffix: "")))
        XCTAssertEqual(PasteEditStart.decide(before: PasteSnapshot(element: 7, role: "AXTextArea"), now: now("x"), pasted: "x"),
                       .skip("unreadable_before"))
        XCTAssertEqual(PasteEditStart.decide(before: before, now: nil, pasted: "o Cilo"), .skip("focus_left"))
        XCTAssertEqual(PasteEditStart.decide(before: before, now: now("Lista: o Cilo", element: 8), pasted: "o Cilo"),
                       .skip("element_changed"))
        XCTAssertEqual(PasteEditStart.decide(before: before, now: now(nil), pasted: "o Cilo"), .skip("unreadable"))
        XCTAssertEqual(PasteEditStart.decide(before: before, now: now("Lista: o Cilo\n"), pasted: "o Cilo"), .skip("count(+7/6)"))
    }

    private let region = PastedRegion(prefix: "Lista: ", pasted: "o Cilo", suffix: "\nfim")
    private func field(_ value: String?, element: Int = 7) -> PasteEditWatcher.Read { .field(element: element, value: value) }

    /// Spec #71: each version that settles (0.3 s unchanged) is reported once, and the watch goes on.
    func testWatcherReportsEachVersionOnceItSettles() {
        var w = PasteEditWatcher(region: region, element: 7, start: 0)
        XCTAssertEqual(w.read(field("Lista: o Cilo\nfim"), at: 0.5), .wait)
        XCTAssertEqual(w.read(field("Lista: o S\nfim"), at: 0.75), .wait)
        XCTAssertEqual(w.read(field("Lista: o SILO\nfim"), at: 1), .wait)
        XCTAssertEqual(w.read(field("Lista: o SILO\nfim"), at: 1.25), .wait, "0.25 s still: not yet")
        XCTAssertEqual(w.read(field("Lista: o SILO\nfim"), at: 1.5), .report("o SILO"))
        XCTAssertEqual(w.read(field("Lista: o SILO\nfim"), at: 1.75), .wait, "the same version, only once")
        // A second correction of the same word.
        XCTAssertEqual(w.read(field("Lista: o Silo\nfim"), at: 2), .wait)
        XCTAssertEqual(w.read(field("Lista: o Silo\nfim"), at: 2.5), .report("o Silo"))
        XCTAssertEqual(w.reads, 8)
        XCTAssertEqual(w.changes, 3)
        XCTAssertEqual(w.reports, 2)
        XCTAssertEqual(w.end("window"), .stop("window"), "the last one was reported already")
    }

    /// A field whose element changes after the edit (the app rebuilt the view) ends the watch, and says so.
    func testWatcherSaysTheElementChanged() {
        var w = PasteEditWatcher(region: region, element: 7, start: 0)
        XCTAssertEqual(w.read(field("Lista: o SILO\nfim"), at: 0.7), .wait)
        XCTAssertEqual(w.read(field("Lista: o SILO\nfim", element: 8), at: 1.4), .stop("element_changed"))
        XCTAssertEqual(w.changes, 1)
    }

    /// Seen twice before the field changed hands (a message sent at once): the edit still goes out, then the watch ends.
    func testWatcherReportsAnEditSeenTwiceWhenTheFieldGoes() {
        var w = PasteEditWatcher(region: region, element: 7, start: 0)
        _ = w.read(field("Lista: o SILO\nfim"), at: 0.1)
        XCTAssertEqual(w.read(field("Lista: o SILO\nfim"), at: 0.2), .wait)
        XCTAssertEqual(w.read(.none, at: 0.3), .reportThenStop("o SILO", reason: "focus_left"))
        XCTAssertEqual(w.reports, 1)
    }

    /// The app changed the text around the paste on its own (here, the line after it).
    func testWatcherSaysTheTextAroundChanged() {
        var w = PasteEditWatcher(region: region, element: 7, start: 0)
        XCTAssertEqual(w.read(field("Lista: o SILO\nfim."), at: 0.7), .stop("around_changed"))
        XCTAssertEqual(w.changes, 0)
    }

    func testWatcherOtherEnds() {
        var w = PasteEditWatcher(region: region, element: 7, start: 0)
        XCTAssertEqual(w.read(field(nil), at: 0.7), .stop("unreadable"))
        w = PasteEditWatcher(region: region, element: 7, start: 0)
        XCTAssertEqual(w.read(field("Lista: \nfim"), at: 0.7), .stop("emptied"))
        w = PasteEditWatcher(region: region, element: 7, start: 0)
        XCTAssertEqual(w.read(field("Lista: o SILO\nfim"), at: 0.7, current: false), .stop("superseded"))
        w = PasteEditWatcher(region: region, element: 7, start: 0)
        _ = w.read(field("Lista: o Cilo\nfim"), at: 0.7)
        XCTAssertEqual(w.end("window"), .stop("window"))
        XCTAssertEqual(w.changes, 0)
    }

    /// Spec #71: the field is read at every tick only while the person types or the stretch just changed.
    func testWatcherReadsFastOnlyWhileSomethingHappens() {
        var w = PasteEditWatcher(region: region, element: 7, start: 0)
        XCTAssertFalse(w.wantsRead(at: 0.1, lastRead: 0, sinceInput: 5), "nothing happening: the old 0.7 s")
        XCTAssertTrue(w.wantsRead(at: 0.7, lastRead: 0, sinceInput: 5))
        XCTAssertTrue(w.wantsRead(at: 0.1, lastRead: 0, sinceInput: 0.5), "a key half a second ago")
        _ = w.read(field("Lista: o S\nfim"), at: 1)
        XCTAssertTrue(w.wantsRead(at: 1.5, lastRead: 1.4, sinceInput: 5), "the stretch changed a moment ago")
        XCTAssertFalse(w.wantsRead(at: 2.5, lastRead: 2.4, sinceInput: 5))
    }

    // MARK: the loop (spec #71), on a fake clock

    /// A fake field over time: `keys` are the field's value from each time on, each one a key.
    private final class FakeTime {
        var now: TimeInterval = 0
        let initial: String
        let keys: [(at: TimeInterval, value: String)]
        var reports: [(at: TimeInterval, edited: String)] = []
        var ended: String?
        init(initial: String, keys: [(at: TimeInterval, value: String)]) {
            self.initial = initial
            self.keys = keys
        }
        private var lastKey: (at: TimeInterval, value: String)? { keys.last { $0.at <= now + 1e-9 } }
        var value: String { lastKey?.value ?? initial }
        var sinceInput: TimeInterval { lastKey.map { now - $0.at } ?? .infinity }
        var lastKeyAt: TimeInterval { keys.map(\.at).max() ?? 0 }

        @discardableResult
        func run(_ region: PastedRegion) -> PasteEditWatcher {
            PasteEditWatcher.run(
                region: region, element: 7,
                clock: { self.now }, sleep: { self.now += $0 },
                read: { .field(element: 7, value: self.value) }, sinceInput: { self.sinceInput }, current: { true },
                report: { edited, _ in self.reports.append((self.now, edited)) },
                ended: { reason, _ in self.ended = reason })
        }
    }

    /// The case of the 2026.12.1 test: a pause in the middle of the correction. Before, the watch ended at the first
    /// report, with the half-typed word (which the app refuses: `different`); the finished word never got to the app.
    func testLoopAPauseMidCorrectionStillReportsTheFinishedWord() {
        let fake = FakeTime(initial: "Lista: o Cilo\nfim", keys: [
            (2, "Lista: o \nfim"), (2.2, "Lista: o S\nfim"), (2.4, "Lista: o SI\nfim"),
            // the person looks at the screen for a second
            (3.6, "Lista: o SIL\nfim"), (3.8, "Lista: o SILO\nfim"),
        ])
        let w = fake.run(region)
        XCTAssertEqual(fake.reports.map(\.edited), ["o SI", "o SILO"])
        XCTAssertEqual(fake.reports.last?.edited, "o SILO", "the finished word is the last report")
        XCTAssertEqual(fake.ended, "window")
        XCTAssertEqual(w.reports, 2)
    }

    /// Spec #71: the card less than 0.5 s after the last key.
    func testLoopReportsLessThanHalfASecondAfterTheLastKey() throws {
        for lastKey in stride(from: 1.0, through: 1.65, by: 0.05) {
            let fake = FakeTime(initial: "Lista: o Cilo\nfim", keys: [
                (lastKey - 0.6, "Lista: o S\nfim"), (lastKey - 0.4, "Lista: o SI\nfim"),
                (lastKey - 0.2, "Lista: o SIL\nfim"), (lastKey, "Lista: o SILO\nfim"),
            ])
            fake.run(region)
            let report = try XCTUnwrap(fake.reports.first { $0.edited == "o SILO" })
            XCTAssertLessThan(report.at - lastKey, 0.5, "last key at \(lastKey)")
        }
    }

    /// A second correction of the same word, seconds later, is reported too: the card changes to it.
    func testLoopASecondCorrectionIsReported() {
        let fake = FakeTime(initial: "Lista: o Cilo\nfim", keys: [
            (1, "Lista: o SILO\nfim"), (6, "Lista: o Silo\nfim"),
        ])
        fake.run(region)
        XCTAssertEqual(fake.reports.map(\.edited), ["o SILO", "o Silo"])
    }

    /// The cost: with nothing happening, the field is read at the old pace (every 0.7 s), not at every tick.
    func testLoopIdleReadsAtTheOldPace() {
        let fake = FakeTime(initial: "Lista: o Cilo\nfim", keys: [])
        let w = fake.run(region)
        XCTAssertEqual(fake.ended, "window")
        XCTAssertEqual(w.reads, Int(PasteEditWatch.window / PasteEditWatch.idleInterval), "20 s / 0.7 s, as before")
    }

    /// The person sends the message right after the fix (the field empties): the fix still goes out.
    func testLoopAFixSentAtOnceStillGoesOut() {
        let fake = FakeTime(initial: "Lista: o Cilo\nfim", keys: [(1, "Lista: o SILO\nfim"), (1.2, "Lista: \nfim")])
        fake.run(region)
        XCTAssertEqual(fake.reports.map(\.edited), ["o SILO"])
        XCTAssertEqual(fake.ended, "emptied")
    }
}
