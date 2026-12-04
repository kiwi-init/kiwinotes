import XCTest
@testable import KiwiHelperCore

/// Spec #70 (T996): the meeting panel drags, minimizes and remembers where it was (D3), never outside the visible area.
final class MeetingPlacementTests: XCTestCase {
    /// A 1440×900 screen with the menu bar (25) and a 70-point Dock at the bottom.
    let main = MeetingScreen(id: "1", frame: CGRect(x: 0, y: 0, width: 1440, height: 900), visible: CGRect(x: 0, y: 70, width: 1440, height: 805))
    /// A second screen to the right, 1920×1080, without a Dock.
    let side = MeetingScreen(id: "2", frame: CGRect(x: 1440, y: 0, width: 1920, height: 1080), visible: CGRect(x: 1440, y: 0, width: 1920, height: 1055))
    /// The window: 612×92, with 66 transparent on the right (the band's room) and 14 under the card (its shadow).
    let size = CGSize(width: 612, height: 92)
    let insets = MeetingPlacement.Insets(right: 66, bottom: 14)

    func standard(_ s: MeetingScreen) -> CGRect {
        CGRect(x: (s.frame.midX - 240 - 66).rounded(), y: s.visible.minY + 12 - 14, width: 612, height: 92)
    }

    func inside(_ frame: CGRect, _ visible: CGRect, file: StaticString = #filePath, line: UInt = #line) {
        let box = MeetingPlacement.box(frame, insets)
        XCTAssertGreaterThanOrEqual(box.minX, visible.minX, file: file, line: line)
        XCTAssertLessThanOrEqual(box.maxX, visible.maxX, file: file, line: line)
        XCTAssertGreaterThanOrEqual(box.minY, visible.minY, file: file, line: line)
        XCTAssertLessThanOrEqual(box.maxY, visible.maxY, file: file, line: line)
    }

    // MARK: Without a spot: today's place

    func testFirstMeetingGoesToTodaysPlace() {
        let f = MeetingPlacement.frame(spot: nil, screens: [main, side], current: main, size: size, insets: insets, standard: standard)
        XCTAssertEqual(f, standard(main))
        inside(f, main.visible)
    }

    // MARK: The drag

    func testDragMovesByTheMouse() {
        let start = standard(main)
        let f = MeetingPlacement.dragged(from: start, mouseStart: CGPoint(x: 700, y: 100), mouse: CGPoint(x: 500, y: 400), visible: main.visible, insets: insets)
        XCTAssertEqual(f.origin, CGPoint(x: start.minX - 200, y: start.minY + 300))
    }

    func testDragNeverLeavesTheVisibleArea() {
        let start = standard(main)
        let far: [CGPoint] = [CGPoint(x: -5_000, y: 100), CGPoint(x: 9_000, y: 100), CGPoint(x: 700, y: -3_000), CGPoint(x: 700, y: 8_000), CGPoint(x: -9_000, y: 9_000)]
        for mouse in far {
            let f = MeetingPlacement.dragged(from: start, mouseStart: CGPoint(x: 700, y: 100), mouse: mouse, visible: main.visible, insets: insets)
            inside(f, main.visible)
        }
        // Down into the Dock: it stops on the visible area's edge, the card's shadow may go over it.
        let low = MeetingPlacement.dragged(from: start, mouseStart: CGPoint(x: 700, y: 100), mouse: CGPoint(x: 700, y: 0), visible: main.visible, insets: insets)
        XCTAssertEqual(low.minY, main.visible.minY - 14)
        // To the right: the band's transparent room may go off the screen, the card may not.
        let right = MeetingPlacement.dragged(from: start, mouseStart: CGPoint(x: 700, y: 100), mouse: CGPoint(x: 9_000, y: 100), visible: main.visible, insets: insets)
        XCTAssertEqual(right.maxX, main.visible.maxX + 66)
    }

    func testClampKeepsAFrameAlreadyInside() {
        let f = CGRect(x: 300, y: 300, width: 612, height: 92)
        XCTAssertEqual(MeetingPlacement.clamp(f, visible: main.visible, insets: insets), f)
    }

    // MARK: The remembered spot (D3)

    func testSpotComesBackInTheSamePlace() {
        let dragged = CGRect(x: 120, y: 600, width: 612, height: 92)
        let spot = MeetingPlacement.spot(of: dragged, on: main, minimized: true)
        XCTAssertEqual(spot.screen, "1")
        XCTAssertTrue(spot.minimized)
        let back = MeetingPlacement.frame(spot: spot, screens: [main, side], current: side, size: size, insets: insets, standard: standard)
        XCTAssertEqual(back, dragged)
    }

    func testSpotSurvivesTheSaveAsJSON() {
        let spot = MeetingSpot(screen: "2", x: 0.25, y: 0.75, minimized: true)
        XCTAssertEqual(MeetingPlacement.decode(MeetingPlacement.encode(spot)), spot)
        XCTAssertNil(MeetingPlacement.decode(Data("{\"screen\":1}".utf8)))
        XCTAssertNil(MeetingPlacement.decode(nil))
    }

    func testSpotOnTheOtherScreenGoesBackThere() {
        let onSide = CGRect(x: 2_500, y: 900, width: 612, height: 92)
        let spot = MeetingPlacement.spot(of: onSide, on: side, minimized: false)
        // The mouse is on the main screen now: the panel still shows up on the screen it was left on.
        let back = MeetingPlacement.frame(spot: spot, screens: [main, side], current: main, size: size, insets: insets, standard: standard)
        XCTAssertEqual(back, onSide)
        inside(back, side.visible)
    }

    func testUnpluggedScreenFallsBackToTheCurrentOneInTheSameProportion() {
        // Top right of the side screen.
        let corner = MeetingPlacement.frame(spot: MeetingSpot(screen: "2", x: 1, y: 1, minimized: false), screens: [main, side], current: main, size: size, insets: insets, standard: standard)
        inside(corner, side.visible)
        // The side monitor is gone: top right of the main screen, inside its visible area.
        let spot = MeetingPlacement.spot(of: corner, on: side, minimized: false)
        let f = MeetingPlacement.frame(spot: spot, screens: [main], current: main, size: size, insets: insets, standard: standard)
        inside(f, main.visible)
        XCTAssertEqual(MeetingPlacement.box(f, insets).maxX, main.visible.maxX)
        XCTAssertEqual(MeetingPlacement.box(f, insets).maxY, main.visible.maxY)
    }

    func testDockGrowingKeepsThePanelInside() {
        let low = MeetingPlacement.spot(of: CGRect(x: 400, y: 56, width: 612, height: 92), on: main, minimized: false)
        // The Dock grew to 120: the panel goes up with it, never under it.
        let bigDock = MeetingScreen(id: "1", frame: main.frame, visible: CGRect(x: 0, y: 120, width: 1440, height: 755))
        let f = MeetingPlacement.frame(spot: low, screens: [bigDock], current: bigDock, size: size, insets: insets, standard: standard)
        inside(f, bigDock.visible)
        XCTAssertEqual(MeetingPlacement.box(f, insets).minY, bigDock.visible.minY)
    }

    func testBrokenSpotValuesStayInside() {
        for spot in [MeetingSpot(screen: "1", x: -4, y: 9, minimized: false), MeetingSpot(screen: "1", x: 2, y: -1, minimized: false)] {
            inside(MeetingPlacement.frame(spot: spot, screens: [main], current: main, size: size, insets: insets, standard: standard), main.visible)
        }
    }

    // MARK: Minimize, hover and expand

    func testHoverShowsTheBandOnlyAtFullSize() {
        var c = MeetingChrome()
        XCTAssertFalse(c.showsBand)
        c.hover = true
        XCTAssertTrue(c.showsBand)
        XCTAssertFalse(c.showsExpand)
        c.minimize()
        XCTAssertTrue(c.minimized)
        XCTAssertFalse(c.showsBand)
        XCTAssertTrue(c.showsExpand)
        c.hover = false
        XCTAssertFalse(c.showsExpand)
        c.expand()
        XCTAssertFalse(c.minimized)
    }

    func testBoxHoldsTheBandRoomAndTheIcon() {
        // The card, 429×56, centered in the 480×92 view above the 14 of shadow room.
        let card = CGRect(x: 25.5, y: 22, width: 429, height: 56)
        XCTAssertEqual(MeetingChrome.box(content: card, minimized: false), CGRect(x: 25.5 - 66, y: 22, width: 429 + 66, height: 56))
        // Minimized: the icon (36) where the band starts, on the card's middle, with room for the expand (32).
        XCTAssertEqual(MeetingChrome.box(content: card, minimized: true), CGRect(x: 25.5 - 66, y: 32, width: 68, height: 36))
    }

    func testClickBoxIsOnlyWhatIsOnScreen() {
        // Rodada 1 do T996: the band's room and the expand's room, empty, belong to the app behind (#12845).
        let pill = CGRect(x: 163, y: 38, width: 154, height: 40)
        var c = MeetingChrome()
        XCTAssertEqual(MeetingChrome.clickBox(content: pill, chrome: c), pill)
        c.hover = true
        XCTAssertEqual(MeetingChrome.clickBox(content: pill, chrome: c), CGRect(x: 163 - 66 - 6, y: 32, width: 154 + 66 + 12, height: 52))
        c = MeetingChrome(minimized: true)
        XCTAssertEqual(MeetingChrome.clickBox(content: pill, chrome: c), CGRect(x: 163 - 66, y: 40, width: 36, height: 36))
        c.hover = true
        XCTAssertEqual(MeetingChrome.clickBox(content: pill, chrome: c), CGRect(x: 163 - 66 - 6, y: 34, width: 68 + 12, height: 48))
        // A point in the band's room, left of the pill, with no hover: not ours.
        XCTAssertFalse(MeetingChrome.clickBox(content: pill, chrome: MeetingChrome()).contains(CGPoint(x: 130, y: 58)))
        // Minimized, the expand's room with no hover: not ours either.
        XCTAssertFalse(MeetingChrome.clickBox(content: pill, chrome: MeetingChrome(minimized: true)).contains(CGPoint(x: 163 - 66 + 50, y: 58)))
    }

    func testInsetsAroundTheBox() {
        // The view sits 66 into the 612-wide window.
        let box = CGRect(x: -40.5, y: 22, width: 495, height: 56)
        let i = MeetingChrome.insets(box: box, window: CGSize(width: 612, height: 92), side: 66)
        XCTAssertEqual(i, MeetingPlacement.Insets(left: 25.5, right: 91.5, bottom: 14, top: 22))
        // A minimized icon near the right edge of the screen: the window's empty right side may hang off it.
        let mini = MeetingChrome.insets(box: CGRect(x: -40.5, y: 32, width: 68, height: 36), window: CGSize(width: 612, height: 92), side: 66)
        let f = MeetingPlacement.clamp(CGRect(x: 1_400, y: 300, width: 612, height: 92), visible: main.visible, insets: mini)
        // On the edge, rounded to whole points toward the inside.
        XCTAssertLessThanOrEqual(MeetingPlacement.box(f, mini).maxX, main.visible.maxX)
        XCTAssertGreaterThan(MeetingPlacement.box(f, mini).maxX, main.visible.maxX - 1)
        XCTAssertEqual(f.minX, f.minX.rounded())
        XCTAssertGreaterThan(f.maxX, main.frame.maxX)
    }

    // MARK: The Kiwi color (D4)

    func testKiwiColorOfThePalette() {
        XCTAssertEqual(KiwiPalette.accent("kiwi-neon"), 0xA3E635)
        XCTAssertEqual(KiwiPalette.accent(nil), 0xF472B6)
        XCTAssertEqual(KiwiPalette.accent("não-existe"), 0xF472B6)
    }
}
