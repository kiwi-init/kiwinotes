import CoreGraphics
import XCTest
@testable import KiwiHelperCore

/// Spec #1957, phase 2 (T2440): the dictation in the island, in the three forms (harry #2413). Clean room.
final class IslandDictationTests: XCTestCase {
    private let notch = CGSize(width: 189, height: 32)

    private func state(_ phase: OverlayPhase, live: String? = nil, message: String? = nil, hovering: Bool = false) -> IslandDictationState {
        var s = IslandDictationState()
        s.set(.listening, message: nil)
        if let live { s.setLive(live) }
        if phase != .listening { s.set(phase, message: message) }
        s.hovering = hovering
        return s
    }

    private func fields(_ json: String) throws -> [String: Any] {
        try InboundMessage.decode(Data(#"{"type":"config.set",\#(json)}"#.utf8)).fields
    }

    // MARK: - The choice

    func testTheChoiceStartsOnWingsAndTakesTheThreeNames() throws {
        var c = IslandDictationChoice()
        XCTAssertEqual(c.style, .wings)
        for style in IslandDictationStyle.allCases {
            let f = try fields(#""islandDictation":"\#(style.rawValue)""#)
            XCTAssertNil(IslandDictationChoice.validate(f))
            c.apply(f)
            XCTAssertEqual(c.style, style)
        }
    }

    func testAnUnknownChoiceIsRefusedAndAMissingOneKeepsIt() throws {
        var c = IslandDictationChoice()
        c.apply(try fields(#""islandDictation":"center""#))
        XCTAssertEqual(IslandDictationChoice.validate(try fields(#""islandDictation":"bolha""#)), "invalid_value")
        XCTAssertEqual(IslandDictationChoice.validate(try fields(#""islandDictation":true"#)), "invalid_value")
        c.apply(try fields(#""liveText":false"#))
        XCTAssertEqual(c.style, .center, "a config.set without the field keeps the choice")
    }

    // MARK: - The state

    func testTheLastLiveTextStaysWhileProcessingAndGoesAtTheEnd() {
        var s = state(.listening, live: "Vamos passar")
        s.set(.processing, message: nil)
        XCTAssertNil(s.live)
        XCTAssertEqual(s.lastLive, "Vamos passar", "dimmed while the text is made")
        s.set(.done, message: nil)
        XCTAssertNil(s.lastLive)
        s.set(.listening, message: nil)
        XCTAssertNil(s.lastLive, "a new dictation starts empty")
    }

    func testALateLiveTextDoesNothingOutsideListening() {
        var s = state(.processing)
        s.setLive("tarde")
        XCTAssertNil(s.live)
        XCTAssertNil(s.lastLive)
    }

    func testTheMessageOnlyShowsOnDoneAndError() {
        var s = IslandDictationState()
        s.set(.processing, message: "nada")
        XCTAssertNil(s.message)
        s.set(.error, message: "Sem microfone")
        XCTAssertEqual(s.message, "Sem microfone")
    }

    // MARK: - A: the wings

    func testWingsListeningSitBesideTheCamera() {
        let l = IslandDictation.layout(state(.listening), style: .wings, notch: notch)
        XCTAssertEqual(l.width, 189 + 2 * IslandDictation.wing)
        XCTAssertEqual(l.height, 32, "as tall as the notch: nothing below the camera")
        XCTAssertFalse(l.wide)
        XCTAssertEqual(l.left, [.mic(active: true)])
        XCTAssertEqual(l.right, [.waves])
        XCTAssertNil(l.below)
        XCTAssertNil(l.drop)
    }

    func testWingsLiveTextDropsBelowTheCamera() {
        let l = IslandDictation.layout(state(.listening, live: "Vamos passar a reunião"), style: .wings, notch: notch)
        XCTAssertTrue(l.wide)
        XCTAssertEqual(l.width, IslandDictation.wideWidth)
        XCTAssertEqual(l.height, 32 + IslandDictation.belowHeight)
        XCTAssertEqual(l.below, .live("Vamos passar a reunião", dim: false))
    }

    func testWingsProcessingDimsTheTextAndShowsTheDots() {
        let l = IslandDictation.layout(state(.processing, live: "Vamos"), style: .wings, notch: notch)
        XCTAssertEqual(l.left, [.mic(active: false)])
        XCTAssertEqual(l.right, [.dots])
        XCTAssertEqual(l.below, .live("Vamos", dim: true))
    }

    func testWingsDoneIsTheCheckAndShrinksBack() {
        let l = IslandDictation.layout(state(.done, live: "Vamos"), style: .wings, notch: notch)
        XCTAssertEqual(l.left, [.done])
        XCTAssertFalse(l.wide, "no text left under the camera")
        XCTAssertEqual(l.width, 189 + 2 * IslandDictation.wing)
    }

    func testWingsHoverSwapsTheMarksForCancelAndFinish() {
        let l = IslandDictation.layout(state(.listening, hovering: true), style: .wings, notch: notch)
        XCTAssertEqual(l.left, [.cancel])
        XCTAssertEqual(l.right, [.finish])
        let p = IslandDictation.layout(state(.processing, hovering: true), style: .wings, notch: notch)
        XCTAssertFalse(p.left.contains(.cancel), "nothing to cancel once the text is being made")
    }

    func testWingsWithoutANotchAreOnePill() {
        let l = IslandDictation.layout(state(.listening), style: .wings, notch: nil)
        XCTAssertEqual(l.width, IslandDictation.wingsPillWidth)
        XCTAssertEqual(l.height, IslandDictation.pillHeight)
        XCTAssertEqual(l.left, [.mic(active: true), .waves])
        XCTAssertEqual(l.right, [], "no camera in the middle: one zone")
    }

    // MARK: - B: the drop

    func testDropKeepsTheIslandAtItsDotAndPutsThePillOutside() {
        let l = IslandDictation.layout(state(.listening), style: .drop, notch: notch)
        XCTAssertEqual(l.width, 189 + IslandDictation.dotWing)
        XCTAssertEqual(l.shift, IslandDictation.dotWing / 2, "the dot's wing is on the right")
        XCTAssertEqual(l.right, [.dot(active: true)])
        XCTAssertEqual(l.drop, IslandDictationDrop(width: IslandDictation.dropWidth, marks: [.waves]))
    }

    func testDropGrowsWithTheTextAndShrinksOnDone() {
        let live = IslandDictation.layout(state(.listening, live: "Vamos"), style: .drop, notch: notch)
        XCTAssertEqual(live.drop?.width, IslandDictation.dropTextWidth)
        XCTAssertEqual(live.drop?.marks, [.waves, .words("Vamos", dim: false)])
        let processing = IslandDictation.layout(state(.processing, live: "Vamos"), style: .drop, notch: notch)
        XCTAssertEqual(processing.drop?.marks, [.dots, .words("Vamos", dim: true)])
        XCTAssertEqual(processing.right, [.dot(active: false)], "the dot stops breathing")
        let done = IslandDictation.layout(state(.done), style: .drop, notch: notch)
        XCTAssertEqual(done.drop, IslandDictationDrop(width: IslandDictation.dropDoneWidth, marks: [.done, .doneLabel]))
    }

    func testDropHoverPutsCancelAndFinishOnThePill() {
        let l = IslandDictation.layout(state(.listening, hovering: true), style: .drop, notch: notch)
        XCTAssertEqual(l.drop?.marks.first, .cancel)
        XCTAssertEqual(l.drop?.marks.last, .finish)
    }

    func testDropWithoutANotchIsTheSmallPill() {
        let l = IslandDictation.layout(state(.listening), style: .drop, notch: nil)
        XCTAssertEqual(CGSize(width: l.width, height: l.height), IslandDictation.dotPill)
        XCTAssertEqual(l.left, [.dot(active: true)])
        XCTAssertNotNil(l.drop)
    }

    func testNothingOutsideOnceHidden() {
        var s = state(.listening)
        s.set(.hidden, message: nil)
        XCTAssertNil(IslandDictation.layout(s, style: .drop, notch: notch).drop)
    }

    // MARK: - C: the middle

    func testCenterWidensBesideTheCameraWithTheLastWords() {
        let l = IslandDictation.layout(state(.listening, live: "Vamos passar"), style: .center, notch: notch)
        XCTAssertEqual(l.width, IslandDictation.wideWidth)
        XCTAssertEqual(l.height, 32, "one line, beside the camera")
        XCTAssertFalse(l.wide)
        XCTAssertEqual(l.left, [.mic(active: true), .waves])
        XCTAssertEqual(l.right, [.words("Vamos passar", dim: false)])
        XCTAssertNil(l.below)
    }

    func testCenterProcessingAndHover() {
        let p = IslandDictation.layout(state(.processing, live: "Vamos"), style: .center, notch: notch)
        XCTAssertEqual(p.left, [.mic(active: false), .dots])
        XCTAssertEqual(p.right, [.words("Vamos", dim: true)])
        let h = IslandDictation.layout(state(.listening, hovering: true), style: .center, notch: notch)
        XCTAssertEqual(h.left.first, .cancel)
        XCTAssertEqual(h.right.last, .finish)
    }

    func testCenterWithoutANotchTradesTheWavesForTheWords() {
        let quiet = IslandDictation.layout(state(.listening), style: .center, notch: nil)
        XCTAssertEqual(quiet.width, IslandDictation.centerPillWidth)
        XCTAssertTrue(quiet.left.contains(.waves))
        let talking = IslandDictation.layout(state(.listening, live: "Vamos"), style: .center, notch: nil)
        XCTAssertFalse(talking.left.contains(.waves))
        XCTAssertEqual(talking.left.last, .words("Vamos", dim: false))
    }

    // MARK: - Messages and errors, in every form

    func testAnErrorShowsItsMessageInEveryForm() {
        let s = state(.error, message: "Sem microfone")
        for style in [IslandDictationStyle.wings, .center] {
            for n in [notch, nil] as [CGSize?] {
                let l = IslandDictation.layout(s, style: style, notch: n)
                XCTAssertEqual(l.below, .message("Sem microfone", error: true), "\(style) \(String(describing: n))")
                XCTAssertTrue(l.wide)
                XCTAssertTrue((l.left + l.right).contains(.error))
            }
        }
        let drop = IslandDictation.layout(s, style: .drop, notch: notch)
        XCTAssertEqual(drop.drop?.marks, [.error, .words("Sem microfone", dim: false)])
    }

    func testDoneWithANoteShowsIt() {
        let s = state(.done, message: "O texto também ficou no clipboard")
        XCTAssertEqual(IslandDictation.layout(s, style: .wings, notch: notch).below, .message("O texto também ficou no clipboard", error: false))
        XCTAssertEqual(IslandDictation.layout(s, style: .center, notch: notch).below, .message("O texto também ficou no clipboard", error: false))
        XCTAssertEqual(IslandDictation.layout(s, style: .drop, notch: notch).drop?.marks, [.done, .words("O texto também ficou no clipboard", dim: false)])
    }

    func testEveryFormFitsAWideNotchWithoutCoveringTheCamera() {
        // A wider camera (a made-up 16" with a wider notch): the wings never shrink under their size.
        let wide = CGSize(width: 240, height: 38)
        for style in IslandDictationStyle.allCases {
            let l = IslandDictation.layout(state(.listening), style: style, notch: wide)
            XCTAssertGreaterThanOrEqual(l.width, wide.width + (style == .drop ? IslandDictation.dotWing : 2 * IslandDictation.wing), "\(style)")
            XCTAssertGreaterThanOrEqual(l.height, wide.height)
        }
    }

    // MARK: - The bars

    func testANarrowZoneKeepsTheMiddleBars() {
        var m = OverlayModel()
        m.set(.listening, at: 0)
        [0.1, 0.9].forEach { m.push(level: $0) }
        let all = m.bars
        let five = IslandDictation.bars(all, count: IslandDictation.wingBars)
        XCTAssertEqual(five.count, 5)
        XCTAssertEqual(five[2], all[all.count / 2], "the newest level stays in the middle")
        XCTAssertEqual(IslandDictation.bars([0.5, 0.5], count: 5), [0.5, 0.5], "fewer than asked: all of them")
    }
}
