import AppKit
import XCTest
@testable import KiwiHelperCore

/// Issue #1: a field that behaves like the body of a note in the macOS Notes app. It is a real `NSTextView` (the
/// Notes body is one): rich text, smart copy and paste (smart delete takes the space next to a deleted word), the whole
/// note as the value with the title on the first line, read as a text area. No window and no screen: the view lives
/// only in this process, the paste comes from a private pasteboard (never the person's clipboard), and the reads are
/// the view's own text instead of Accessibility. The text replacement and the spelling fixes of the Mac stay off, so the
/// person's own settings never change a test.
final class NotesLikeField {
    let view = NSTextView(frame: NSRect(x: 0, y: 0, width: 480, height: 320))
    let element = 41

    init(note: String) {
        view.isRichText = true
        view.smartInsertDeleteEnabled = true
        view.isAutomaticQuoteSubstitutionEnabled = true
        view.isAutomaticDashSubstitutionEnabled = true
        view.isAutomaticTextReplacementEnabled = false
        view.isAutomaticSpellingCorrectionEnabled = false
        view.string = note
        view.setSelectedRange(NSRange(location: (note as NSString).length, length: 0))
    }

    var text: String { view.string }

    /// What the helper reads from the focused field (`Inserter.snapshot`).
    var snapshot: PasteSnapshot {
        let selection = view.selectedRange()
        return PasteSnapshot(element: element, role: "AXTextArea", value: view.string, characterCount: view.string.utf16.count,
                             caret: (selection.location, selection.length))
    }

    /// One read of the edit watch.
    var read: PasteEditWatcher.Read { .field(element: element, value: view.string) }

    /// The two characters before the caret, as `Inserter.textBeforeCaret` reads them from `AXValue`.
    var textBeforeCaret: String? { LeadingSpace.tail(of: view.string, caret: view.selectedRange().location) }

    /// Puts the caret right after the first `text`.
    func caret(after text: String) {
        let found = (view.string as NSString).range(of: text)
        view.setSelectedRange(NSRange(location: found.location + found.length, length: 0))
    }

    /// ⌘V, the way the text view reads the pasteboard on paste.
    func paste(_ text: String) {
        let board = NSPasteboard(name: NSPasteboard.Name("kiwi-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        board.clearContents()
        board.setString(text, forType: .string)
        XCTAssertTrue(view.readSelection(from: board))
    }

    /// A double-click on the last `word`: the text view picks the word around the click.
    func doubleClick(_ word: String) {
        let found = (view.string as NSString).range(of: word, options: .backwards)
        view.setSelectedRange(view.selectionRange(forProposedRange: NSRange(location: found.location + 1, length: 0),
                                                  granularity: .selectByWord))
        view.selectionGranularity = .selectByWord
    }

    /// Typing, one key at a time, over the selection.
    func type(_ text: String) {
        for key in text { view.insertText(String(key), replacementRange: view.selectedRange()) }
    }

    func deleteBackward() { view.deleteBackward(nil) }
}

final class NotesLikeFieldTests: XCTestCase {
    private let dictated = "o relatório foi para o clio."

    /// The dictation path of the helper in this field, up to the start of the edit watch: the leading space, the paste,
    /// the paste check and the start decision.
    private func dictate(_ text: String, into field: NotesLikeField, file: StaticString = #filePath, line: UInt = #line)
        -> (pasted: String, region: PastedRegion)? {
        let before = field.snapshot
        let pasted = LeadingSpace.needed(before: field.textBeforeCaret, text: text) ? " " + text : text
        field.paste(pasted)
        let verdict = PasteCheck.verify(before: before, pastedText: pasted, capture: { field.snapshot }, wait: { _ in true })
        guard case .confirmed = verdict else {
            XCTFail("paste not confirmed: \(verdict)", file: file, line: line)
            return nil
        }
        switch PasteEditStart.decide(before: before, now: field.snapshot, pasted: pasted) {
        case let .watch(region): return (pasted, region)
        case let .skip(why):
            XCTFail("not watched (\(why))", file: file, line: line)
            return nil
        }
    }

    /// The edit watch, one read every `PasteEditWatch.interval`, with the person's keys between the reads.
    private struct Clock {
        var watcher: PasteEditWatcher
        var now: TimeInterval = 0

        mutating func tick(_ field: NotesLikeField) -> PasteEditWatcher.Step {
            now += PasteEditWatch.interval
            return now < PasteEditWatch.window ? watcher.read(field.read, at: now) : watcher.end("window")
        }

        /// Reads until the watch ends, the person no longer typing.
        mutating func settle(_ field: NotesLikeField) -> PasteEditWatcher.Step {
            while true {
                let step = tick(field)
                if step != .wait { return step }
            }
        }
    }

    /// What the helper shows: the app's `learn.offer` (the app-side rules are in `learn-dictionary.test.ts`, with the
    /// same text) puts the card up.
    private func cardShows(from: String, to: String) -> LearnOffer? {
        let prompt = LearnPrompt(schedule: { _, _ in })
        guard let offer = LearnOffer.parse(["from": from, "to": to]) else { return nil }
        prompt.offer(offer)
        return prompt.current
    }

    /// The case of the issue: a note with a title and text, a dictation at its end, and the person fixes one word by
    /// double-clicking it and typing over it.
    func testCorrectionAtTheEndOfANoteShowsTheCard() throws {
        let field = NotesLikeField(note: "Pauta da semana\nPrimeiro item")
        let (pasted, region) = try XCTUnwrap(dictate(dictated, into: field))
        XCTAssertEqual(pasted, " " + dictated, "Kiwi adds the space after the text before the caret")
        XCTAssertEqual(field.text, "Pauta da semana\nPrimeiro item o relatório foi para o clio.")

        var clock = Clock(watcher: PasteEditWatcher(region: region, element: field.element, start: 0))
        XCTAssertEqual(clock.tick(field), .wait)
        field.doubleClick("clio")
        XCTAssertEqual(clock.tick(field), .wait)
        field.type("Kl")
        XCTAssertEqual(clock.tick(field), .wait)
        field.type("io")
        XCTAssertEqual(clock.settle(field), .report(" o relatório foi para o Klio."))
        XCTAssertLessThan(clock.now, PasteEditWatch.window)
        XCTAssertEqual(cardShows(from: "clio", to: "Klio"), LearnOffer(from: "clio", to: "Klio"))
    }

    /// In the middle of a note: the text after the dictation stays as it was, so the stretch is still found.
    func testCorrectionInTheMiddleOfANote() throws {
        let field = NotesLikeField(note: "Pauta da semana\nPrimeiro item\nSegundo item")
        field.caret(after: "Primeiro item")
        let (pasted, region) = try XCTUnwrap(dictate(dictated, into: field))
        XCTAssertEqual(field.text, "Pauta da semana\nPrimeiro item o relatório foi para o clio.\nSegundo item")

        var clock = Clock(watcher: PasteEditWatcher(region: region, element: field.element, start: 0))
        field.doubleClick("clio")
        field.type("Klio")
        XCTAssertEqual(clock.settle(field), .report(pasted.replacingOccurrences(of: "clio", with: "Klio")))
    }

    /// A new, empty note: the dictation is the title line, with no space in front.
    func testCorrectionInANewNote() throws {
        let field = NotesLikeField(note: "")
        let (pasted, region) = try XCTUnwrap(dictate(dictated, into: field))
        XCTAssertEqual(pasted, dictated)

        var clock = Clock(watcher: PasteEditWatcher(region: region, element: field.element, start: 0))
        field.doubleClick("clio")
        field.type("Klio")
        XCTAssertEqual(clock.settle(field), .report("o relatório foi para o Klio."))
    }

    /// Smart delete: deleting the double-clicked word also takes the space before it ("para o." while typing), and the
    /// person puts it back. The watch waits for the stretch to settle and reports the text as it ends.
    func testCorrectionWithSmartDeleteSettlesOnTheFinalText() throws {
        let field = NotesLikeField(note: "Pauta da semana\nPrimeiro item")
        let (_, region) = try XCTUnwrap(dictate(dictated, into: field))

        var clock = Clock(watcher: PasteEditWatcher(region: region, element: field.element, start: 0))
        field.doubleClick("clio")
        field.deleteBackward()
        XCTAssertEqual(field.text, "Pauta da semana\nPrimeiro item o relatório foi para o.")
        XCTAssertEqual(clock.tick(field), .wait)
        field.type(" Klio")
        XCTAssertEqual(clock.settle(field), .report(" o relatório foi para o Klio."))
    }
}
