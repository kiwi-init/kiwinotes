import CoreGraphics
import XCTest
@testable import KiwiHelperCore

/// Spec #1957, phase 2 (T2440): the dictation in the island, in the three forms (harry #2413). Clean room.
final class IslandDictationTests: XCTestCase {
    private let notch = CGSize(width: 189, height: 32)
    /// A made-up 14" screen with the notch, and a monitor without one.
    private lazy var withNotch = IslandScreen(frame: CGRect(x: 0, y: 0, width: 1512, height: 982), notch: notch, menuBar: 32)
    private let noNotch = IslandScreen(frame: CGRect(x: 0, y: 0, width: 1920, height: 1080), notch: nil, menuBar: 24)

    private func state(_ phase: OverlayPhase, live: String? = nil, message: String? = nil) -> IslandDictationState {
        var s = IslandDictationState()
        s.set(.listening, message: nil)
        if let live { s.setLive(live) }
        if phase != .listening { s.set(phase, message: message) }
        return s
    }

    /// A dictation with "Mostrar o texto enquanto eu falo" off (T3098): the live text still arrives, as a bug would send it.
    private func stateOff(_ phase: OverlayPhase, live: String? = nil) -> IslandDictationState {
        var s = IslandDictationState()
        s.set(.listening, message: nil, liveText: false)
        if let live { s.setLive(live) }
        if phase != .listening { s.set(phase, message: nil) }
        return s
    }

    private func words(_ l: IslandDictationLayout) -> [String] {
        (l.left + l.right + (l.drop?.marks ?? [])).compactMap { if case .words(let t, _) = $0 { return t } else { return nil } }
    }

    private func layout(_ s: IslandDictationState, _ style: IslandDictationStyle, notch: Bool = true) -> IslandDictationLayout {
        IslandDictation.layout(s, style: style, notch: notch ? self.notch : nil)
    }

    /// The shape the island draws for it (T2439's pure layout).
    private func shape(_ l: IslandDictationLayout, notch: Bool = true, stage: IslandStage = .rest) -> IslandShape {
        IslandLayout.shape(notch ? withNotch : noNotch, stage: stage, activity: l.size)
    }

    private func island(_ json: String) throws -> Any? {
        try InboundMessage.decode(Data(#"{"type":"config.set","island":\#(json)}"#.utf8)).fields["island"]
    }

    // MARK: - The choice

    func testTheChoiceStartsOnWingsAndTakesTheThreeNames() throws {
        var c = IslandDictationChoice()
        XCTAssertEqual(c.style, .wings)
        for style in IslandDictationStyle.allCases {
            let f = try island(#"{"dictation":"\#(style.rawValue)"}"#)
            XCTAssertNil(IslandDictationChoice.validate(f))
            c.apply(f)
            XCTAssertEqual(c.style, style)
        }
    }

    func testAnUnknownChoiceIsRefusedAndAMissingOneKeepsIt() throws {
        var c = IslandDictationChoice()
        c.apply(try island(#"{"dictation":"center"}"#))
        XCTAssertEqual(IslandDictationChoice.validate(try island(#"{"dictation":"bolha"}"#)), "invalid_value")
        XCTAssertEqual(IslandDictationChoice.validate(try island(#"{"dictation":true}"#)), "invalid_value")
        XCTAssertNil(IslandDictationChoice.validate(try island(#"{"on":false}"#)))
        XCTAssertNil(IslandDictationChoice.validate(nil))
        c.apply(try island(#"{"on":false,"appearance":"glass"}"#))
        XCTAssertEqual(c.style, .center, "an island object without the field keeps the choice")
    }

    func testTheIslandSettingsLetTheFieldThrough() throws {
        // T2439 reads the same object: the dictation's field is not an error there.
        XCTAssertNotNil(IslandSettings.defaults.applying(try island(#"{"on":true,"dictation":"drop"}"#)))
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
        let l = layout(state(.listening), .wings)
        XCTAssertEqual(l.size.left, IslandDictation.wing)
        XCTAssertEqual(l.size.right, IslandDictation.wing)
        XCTAssertEqual(l.left, [.mic(active: true)])
        XCTAssertEqual(l.right, [.waves])
        XCTAssertNil(l.below)
        XCTAssertNil(l.drop)
        let s = shape(l)
        XCTAssertEqual(s.width, 189 + 2 * IslandDictation.wing)
        XCTAssertEqual(s.height, 32, "as tall as the notch: nothing below the camera")
        XCTAssertEqual(s.offsetX, 0, "centered on the camera")
        XCTAssertFalse(s.wide)
    }

    func testWingsLiveTextDropsBelowTheCamera() {
        let l = layout(state(.listening, live: "Vamos passar a reunião"), .wings)
        XCTAssertEqual(l.below, .live("Vamos passar a reunião", dim: false))
        let s = shape(l)
        XCTAssertTrue(s.wide)
        XCTAssertEqual(s.width, IslandDictation.wideWidth)
        XCTAssertEqual(s.height, 32 + IslandDictation.belowHeight)
    }

    func testWingsProcessingDimsTheTextAndShowsTheDots() {
        let l = layout(state(.processing, live: "Vamos"), .wings)
        XCTAssertEqual(l.left, [.mic(active: false)])
        XCTAssertEqual(l.right, [.dots])
        XCTAssertEqual(l.below, .live("Vamos", dim: true))
    }

    func testWingsDoneIsTheCheckAndShrinksBack() {
        let l = layout(state(.done, live: "Vamos"), .wings)
        XCTAssertEqual(l.left, [.done])
        XCTAssertNil(l.below, "no text left under the camera")
        XCTAssertFalse(shape(l).wide)
    }

    func testWingsWithoutANotchAreOnePill() {
        let l = layout(state(.listening), .wings, notch: false)
        XCTAssertEqual(l.left, [.mic(active: true)])
        XCTAssertEqual(l.right, [.waves])
        let s = shape(l, notch: false)
        XCTAssertEqual(s.width, IslandDictation.wingsPillWidth)
        XCTAssertEqual(s.height, IslandLayout.pillActive)
    }

    // MARK: - The hover

    func testTheHoverShowsCancelAndFinishOnlyWhileListening() {
        for style in IslandDictationStyle.allCases {
            let l = layout(state(.listening), style)
            XCTAssertTrue(l.controls, "\(style)")
            let open = shape(l, stage: .open)
            XCTAssertEqual(open.height, 32 + IslandDictation.controls.height, "\(style): the controls under the camera")
            XCTAssertGreaterThanOrEqual(open.width, IslandDictation.controls.width)
        }
    }

    func testTheHoverNeverOpensTheShortcutsMidDictation() {
        // Without `size.hover`, the island would open the 4 shortcuts (T2439). In every phase there is one.
        for style in IslandDictationStyle.allCases {
            for phase in [OverlayPhase.listening, .processing, .done, .error] {
                for n in [true, false] {
                    let l = layout(state(phase, live: "Vamos", message: "Sem microfone"), style, notch: n)
                    XCTAssertNotNil(l.size.hover, "\(style) \(phase) notch:\(n)")
                }
            }
        }
    }

    func testTheHoverDoesNotShrinkTheIslandWithTheLiveText() {
        let l = layout(state(.listening, live: "Vamos passar a reunião"), .wings)
        XCTAssertGreaterThanOrEqual(shape(l, stage: .open).width, shape(l).width)
    }

    func testOutsideListeningTheHoverKeepsTheIslandAsItIs() {
        let l = layout(state(.processing, live: "Vamos"), .wings)
        XCTAssertFalse(l.controls)
        let rest = shape(l), open = shape(l, stage: .open)
        XCTAssertEqual(open.height, rest.height, "the dimmed text stays; no shortcuts, no controls")
        let quiet = layout(state(.processing), .wings, notch: false)
        XCTAssertEqual(shape(quiet, notch: false, stage: .open).height, IslandLayout.pillActive, "the pill keeps its height")
    }

    // MARK: - B: the drop

    func testDropKeepsTheIslandAtItsDotAndPutsThePillOutside() {
        let l = layout(state(.listening), .drop)
        XCTAssertEqual(l.right, [.dot(active: true)])
        XCTAssertEqual(l.left, [])
        XCTAssertEqual(l.drop, IslandDictationDrop(width: IslandDictation.dropWidth, marks: [.waves]))
        let s = shape(l)
        // The dot's wing only, on the right of the camera: the island shows the dot while dictating (harry #3068).
        XCTAssertEqual(s.width, withNotch.notch!.width + IslandLayout.dotWing)
        XCTAssertTrue(s.visible)
        XCTAssertFalse(IslandLayout.shape(withNotch, stage: .rest, activity: nil).visible, "at rest, nothing")
    }

    func testTheDropSitsUnderTheShapeCenteredOnTheCamera() throws {
        let l = layout(state(.listening, live: "Vamos"), .drop)
        let drop = try XCTUnwrap(l.drop)
        let s = shape(l)
        let f = drop.frame(under: s, screen: withNotch)
        XCTAssertEqual(f.midX, IslandLayout.window.width / 2, "under the camera")
        XCTAssertEqual(f.minY, IslandLayout.shapeRect(s, screen: withNotch).maxY + IslandDictationDrop.gap)
        XCTAssertLessThanOrEqual(f.maxY, IslandLayout.window.height, "inside the island's window")
        let pill = drop.frame(under: shape(layout(state(.listening), .drop, notch: false), notch: false), screen: noNotch)
        XCTAssertGreaterThan(pill.minY, IslandLayout.spill + IslandLayout.pillDrop + IslandLayout.pill.height, "under the floating pill")
    }

    func testDropGrowsWithTheTextAndShrinksOnDone() {
        let live = layout(state(.listening, live: "Vamos"), .drop)
        XCTAssertEqual(live.drop?.width, IslandDictation.dropTextWidth)
        XCTAssertEqual(live.drop?.marks, [.waves, .words("Vamos", dim: false)])
        let processing = layout(state(.processing, live: "Vamos"), .drop)
        XCTAssertEqual(processing.drop?.marks, [.dots, .words("Vamos", dim: true)])
        XCTAssertEqual(processing.right, [.dot(active: false)], "the dot stops breathing")
        let done = layout(state(.done), .drop)
        XCTAssertEqual(done.drop, IslandDictationDrop(width: IslandDictation.dropDoneWidth, marks: [.done, .doneLabel]))
    }

    func testDropWithoutANotchIsTheSmallPill() {
        let l = layout(state(.listening), .drop, notch: false)
        XCTAssertEqual(shape(l, notch: false).width, IslandLayout.pill.width)
        XCTAssertNotNil(l.drop)
    }

    func testNothingOutsideOnceHidden() {
        var s = state(.listening)
        s.set(.hidden, message: nil)
        XCTAssertNil(layout(s, .drop).drop)
    }

    // MARK: - C: the middle

    func testCenterWidensBesideTheCameraWithTheLastWords() {
        let l = layout(state(.listening, live: "Vamos passar"), .center)
        XCTAssertEqual(l.left, [.mic(active: true), .waves])
        XCTAssertEqual(l.right, [.words("Vamos passar", dim: false)])
        XCTAssertNil(l.below)
        let s = shape(l)
        XCTAssertEqual(s.width, IslandDictation.wideWidth)
        XCTAssertEqual(s.height, 32, "one line, beside the camera")
        XCTAssertFalse(s.wide)
    }

    func testCenterProcessingDimsTheWords() {
        let p = layout(state(.processing, live: "Vamos"), .center)
        XCTAssertEqual(p.left, [.mic(active: false), .dots])
        XCTAssertEqual(p.right, [.words("Vamos", dim: true)])
    }

    func testCenterWithoutANotchTradesTheWavesForTheWords() {
        let quiet = layout(state(.listening), .center, notch: false)
        XCTAssertEqual(shape(quiet, notch: false).width, IslandDictation.centerPillWidth)
        XCTAssertTrue(quiet.left.contains(.waves))
        let talking = layout(state(.listening, live: "Vamos"), .center, notch: false)
        XCTAssertFalse(talking.left.contains(.waves))
        XCTAssertEqual(talking.right, [.words("Vamos", dim: false)])
    }

    // MARK: - Messages and errors, in every form

    func testAnErrorShowsItsMessageInEveryForm() {
        let s = state(.error, message: "Sem microfone")
        for style in [IslandDictationStyle.wings, .center] {
            for n in [true, false] {
                let l = layout(s, style, notch: n)
                XCTAssertEqual(l.below, .message("Sem microfone", error: true), "\(style) notch:\(n)")
                XCTAssertTrue(shape(l, notch: n).wide)
                XCTAssertTrue((l.left + l.right).contains(.error))
            }
        }
        XCTAssertEqual(layout(s, .drop).drop?.marks, [.error, .words("Sem microfone", dim: false)])
    }

    func testDoneWithANoteShowsIt() {
        let s = state(.done, message: "O texto também ficou no clipboard")
        XCTAssertEqual(layout(s, .wings).below, .message("O texto também ficou no clipboard", error: false))
        XCTAssertEqual(layout(s, .center).below, .message("O texto também ficou no clipboard", error: false))
        XCTAssertEqual(layout(s, .drop).drop?.marks, [.done, .words("O texto também ficou no clipboard", dim: false)])
    }

    /// Full screen (#2786): the island stays "showing" but out of this desktop; the dictation goes to the pill there.
    func testDictationGoesToTheIslandOnlyInSightOnThisDesktop() {
        XCTAssertTrue(IslandDictation.goesToIsland(showing: true, onActiveSpace: true))
        XCTAssertFalse(IslandDictation.goesToIsland(showing: true, onActiveSpace: false))
        XCTAssertFalse(IslandDictation.goesToIsland(showing: false, onActiveSpace: true))
        XCTAssertFalse(IslandDictation.goesToIsland(showing: false, onActiveSpace: false))
    }

    func testNoFormCoversTheCamera() {
        // A wider camera too (a made-up notch): the content zones never shrink to nothing beside it.
        for n in [notch, CGSize(width: 240, height: 38)] {
            let screen = IslandScreen(frame: CGRect(x: 0, y: 0, width: 1728, height: 1117), notch: n, menuBar: n.height)
            for style in IslandDictationStyle.allCases {
                for phase in [OverlayPhase.listening, .processing, .done, .error] {
                    let l = IslandDictation.layout(state(phase, live: "Vamos", message: "Sem microfone"), style: style, notch: n)
                    let s = IslandLayout.shape(screen, stage: .rest, activity: l.size)
                    let cam = IslandLayout.camera(s, screen: screen)
                    XCTAssertEqual(cam.width, n.width)
                    if !l.left.isEmpty { XCTAssertGreaterThanOrEqual(cam.left, IslandDictation.wing - 0.5, "\(style) \(phase) left") }
                    if !l.right.isEmpty {
                        XCTAssertGreaterThanOrEqual(s.width - cam.left - cam.width, IslandLayout.dotWing - 0.5, "\(style) \(phase) right")
                    }
                }
            }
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

    // MARK: - Without the live text (T3098, harry #3093)

    func testWithTheLiveTextOffNoFormShowsWordsOrGrowsForThem() {
        for style in IslandDictationStyle.allCases {
            for notch in [true, false] {
                for phase in [OverlayPhase.listening, .processing] {
                    let tag = "\(style) notch:\(notch) \(phase)"
                    let off = layout(stateOff(phase, live: "Vamos sair às oito"), style, notch: notch)
                    XCTAssertEqual(words(off), [], tag)
                    XCTAssertNil(off.below, tag)
                    XCTAssertEqual(off, layout(stateOff(phase), style, notch: notch), "the text changes nothing: \(tag)")
                    // Only the waves while listening.
                    if phase == .listening {
                        XCTAssertTrue((off.left + off.right + (off.drop?.marks ?? [])).contains(.waves), tag)
                    }
                    // On, the same dictation grows for the words (or keeps them in the same place, in form C).
                    let on = layout(state(phase, live: "Vamos sair às oito"), style, notch: notch)
                    XCTAssertFalse(words(on).isEmpty && on.below == nil, "on shows the words: \(tag)")
                    XCTAssertLessThanOrEqual(shape(off, notch: notch).width, shape(on, notch: notch).width, tag)
                }
            }
        }
        // Form C, off: as small as the wings, not the wide middle made for the words.
        XCTAssertEqual(layout(stateOff(.listening), .center).size, layout(stateOff(.listening), .wings).size)
        XCTAssertLessThan(shape(layout(stateOff(.listening), .center)).width, shape(layout(state(.listening), .center)).width)
    }

    func testTheSettingCountsFromTheNextDictation() {
        var s = IslandDictationState()
        s.set(.listening, message: nil, liveText: false)
        s.set(.listening, message: nil, liveText: true)
        s.setLive("Oi")
        XCTAssertNil(s.live, "the dictation going on keeps what it started with")
        s.set(.hidden, message: nil)
        s.set(.listening, message: nil, liveText: true)
        s.setLive("Oi")
        XCTAssertEqual(s.live, "Oi")
    }
}
