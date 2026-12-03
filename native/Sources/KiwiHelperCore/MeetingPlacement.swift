import CoreGraphics
import Foundation

/// Where the meeting panel goes (spec #70, T996): the place the person dragged it to and whether it was minimized,
/// remembered for the next meeting (D3). Pure rules, so `swift test` covers them; `MeetingPanel` reads the screens and
/// moves the window.
///
/// - The spot is relative: the screen it was on and how far across the free space of that screen's visible frame it
///   sat (0 is the left or bottom edge, 1 the right or top). The Dock growing, a resolution change or another screen
///   keep it in the same proportion.
/// - The screen it was on is gone (a monitor unplugged): the same proportion on the screen the panel shows up on.
/// - Never outside the visible area: the part of the window that can draw something (`MeetingPlacement.Insets`) stays
///   inside the visible frame, whatever the spot says.
public struct MeetingSpot: Codable, Equatable, Sendable {
    /// The screen's id (`NSScreenNumber`), as text.
    public var screen: String
    /// 0…1 across the free space of the visible frame, left to right.
    public var x: Double
    /// 0…1 across the free space of the visible frame, bottom to top.
    public var y: Double
    public var minimized: Bool

    public init(screen: String, x: Double, y: Double, minimized: Bool) {
        self.screen = screen
        self.x = x
        self.y = y
        self.minimized = minimized
    }
}

/// A screen, as the placement needs it (AppKit coordinates, origin bottom-left).
public struct MeetingScreen: Equatable, Sendable {
    public var id: String
    public var frame: CGRect
    /// The `visibleFrame`: without the menu bar and the Dock.
    public var visible: CGRect

    public init(id: String, frame: CGRect, visible: CGRect) {
        self.id = id
        self.frame = frame
        self.visible = visible
    }
}

public enum MeetingPlacement {
    /// The window's sides that never draw anything (transparent room for the band, the shadow and the card's growth):
    /// they may go past the visible frame. The rest must stay inside it.
    public struct Insets: Equatable, Sendable {
        public var left: CGFloat
        public var right: CGFloat
        public var bottom: CGFloat
        public var top: CGFloat

        public init(left: CGFloat = 0, right: CGFloat = 0, bottom: CGFloat = 0, top: CGFloat = 0) {
            self.left = left
            self.right = right
            self.bottom = bottom
            self.top = top
        }
    }

    /// The part of the window that can draw: the frame without the insets.
    static func box(_ frame: CGRect, _ insets: Insets) -> CGRect {
        CGRect(
            x: frame.minX + insets.left, y: frame.minY + insets.bottom,
            width: max(0, frame.width - insets.left - insets.right), height: max(0, frame.height - insets.bottom - insets.top)
        )
    }

    /// `frame` moved the least so that its drawing part is inside `visible`. A drawing part bigger than `visible` keeps
    /// its left and bottom edges inside.
    public static func clamp(_ frame: CGRect, visible: CGRect, insets: Insets) -> CGRect {
        let b = box(frame, insets)
        var dx: CGFloat = 0
        var dy: CGFloat = 0
        if b.maxX > visible.maxX { dx = visible.maxX - b.maxX }
        if b.minX + dx < visible.minX { dx = visible.minX - b.minX }
        if b.maxY > visible.maxY { dy = visible.maxY - b.maxY }
        if b.minY + dy < visible.minY { dy = visible.minY - b.minY }
        return frame.offsetBy(dx: dx.rounded(), dy: dy.rounded())
    }

    /// The free space for the drawing part on `visible`: where its bottom-left corner may go.
    static func free(_ visible: CGRect, size: CGSize, insets: Insets) -> CGRect {
        let w = max(0, size.width - insets.left - insets.right)
        let h = max(0, size.height - insets.bottom - insets.top)
        return CGRect(x: visible.minX, y: visible.minY, width: max(0, visible.width - w), height: max(0, visible.height - h))
    }

    /// The spot of a window at `frame` on `screen`, for the next meeting.
    public static func spot(of frame: CGRect, on screen: MeetingScreen, insets: Insets, minimized: Bool) -> MeetingSpot {
        let f = free(screen.visible, size: frame.size, insets: insets)
        let b = box(frame, insets)
        let x = f.width > 0 ? Double((b.minX - f.minX) / f.width) : 0.5
        let y = f.height > 0 ? Double((b.minY - f.minY) / f.height) : 0
        return MeetingSpot(screen: screen.id, x: min(max(x, 0), 1), y: min(max(y, 0), 1), minimized: minimized)
    }

    /// The screen for a remembered spot: the one it was on, if it's still there; else `current` (the mouse's).
    public static func screen(for spot: MeetingSpot?, screens: [MeetingScreen], current: MeetingScreen) -> MeetingScreen {
        guard let spot, let same = screens.first(where: { $0.id == spot.screen }) else { return current }
        return same
    }

    /// Where the window goes when a meeting panel shows up: the remembered spot on its screen (or on `current` when that
    /// screen is gone), clamped to the visible area. Without a spot, `standard` (today's place, at the bottom center),
    /// also clamped.
    public static func frame(spot: MeetingSpot?, screens: [MeetingScreen], current: MeetingScreen, size: CGSize, insets: Insets, standard: (MeetingScreen) -> CGRect) -> CGRect {
        let screen = screen(for: spot, screens: screens, current: current)
        guard let spot, spot.x.isFinite, spot.y.isFinite else {
            return clamp(standard(screen), visible: screen.visible, insets: insets)
        }
        let f = free(screen.visible, size: size, insets: insets)
        let x = f.minX + f.width * CGFloat(min(max(spot.x, 0), 1)) - insets.left
        let y = f.minY + f.height * CGFloat(min(max(spot.y, 0), 1)) - insets.bottom
        return clamp(CGRect(origin: CGPoint(x: x.rounded(), y: y.rounded()), size: size), visible: screen.visible, insets: insets)
    }

    /// A drag: the window where the drag started, moved by how far the mouse went, and clamped to the visible area of
    /// the screen under the mouse.
    public static func dragged(from start: CGRect, mouseStart: CGPoint, mouse: CGPoint, visible: CGRect, insets: Insets) -> CGRect {
        let moved = start.offsetBy(dx: (mouse.x - mouseStart.x).rounded(), dy: (mouse.y - mouseStart.y).rounded())
        return clamp(moved, visible: visible, insets: insets)
    }

    /// The spot as saved (JSON), and back. A broken or missing value is no spot.
    public static func encode(_ spot: MeetingSpot) -> Data? { try? JSONEncoder().encode(spot) }
    public static func decode(_ data: Data?) -> MeetingSpot? {
        guard let data, let spot = try? JSONDecoder().decode(MeetingSpot.self, from: data), spot.x.isFinite, spot.y.isFinite else { return nil }
        return spot
    }
}

/// The Kiwi color of each cat palette (`accentColor` in `app/src/shared/kiwicat-colors.ts`; a TS test checks the two
/// lists match). The minimized meeting icon uses it for a question (D4).
public enum KiwiPalette {
    public static let standard = "prisma-original"
    public static let accents: [String: UInt32] = [
        "prisma-original": 0xF472B6,
        "kiwi-neon": 0xA3E635,
        "ambar-solar": 0xFB7185,
        "soul-claro": 0xEC4899,
        "nevoa-violeta": 0xC084FC,
    ]

    /// The palette's Kiwi color; an unknown id is the standard palette's.
    public static func accent(_ id: String?) -> UInt32 {
        id.flatMap { accents[$0] } ?? accents[standard]!
    }
}

/// The meeting panel's frame around the content (spec #70, T996): the band with the grip and minimize that the hover
/// opens on the left, and the small icon when minimized (D4, in every state). The content of today never moves: the
/// band grows to its left, and the icon sits where the band would be.
public struct MeetingChrome: Equatable, Sendable {
    /// The band's width: the grip (⋮⋮), minimize (−) and a thin rule (the approved proposal, #230).
    public static let bandWidth: CGFloat = 66
    /// The minimized icon (a circle), and how much the expand button (⤢) adds to it on hover.
    public static let icon: CGFloat = 36
    public static let iconExpand: CGFloat = 32

    /// The mouse is over the panel's piece.
    public var hover = false
    public private(set) var minimized = false

    public init(minimized: Bool = false) {
        self.minimized = minimized
    }

    /// The band shows at full size, with the mouse over it.
    public var showsBand: Bool { hover && !minimized }
    /// The expand button shows on the icon, with the mouse over it.
    public var showsExpand: Bool { hover && minimized }

    public mutating func minimize() { minimized = true }
    public mutating func expand() { minimized = false }

    /// Where the content starts in a view `view` wide: centered, like today.
    public static func contentLeft(width: CGFloat, view: CGFloat) -> CGFloat { (view - width) / 2 }

    /// Where the piece (band + content, or the icon) starts: the band's room left of the content.
    public static func pieceLeft(contentLeft: CGFloat, band: CGFloat, minimized: Bool) -> CGFloat {
        contentLeft - (minimized ? bandWidth : band)
    }
}
