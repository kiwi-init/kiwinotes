import CoreGraphics
import Foundation

/// Where the meeting panel goes (spec #70, T996): the place the person dragged it to and whether it was minimized,
/// remembered for the next meeting (D3). Pure rules, so `swift test` covers them; `MeetingPanel` reads the screens and
/// moves the window.
///
/// - The spot is relative: the screen it was on and where the window's center sat across that screen's visible frame
///   (0 is the left or bottom edge, 1 the right or top). The Dock growing, a resolution change or another screen keep
///   it in the same proportion.
/// - The screen it was on is gone (a monitor unplugged): the same proportion on the screen the panel shows up on.
/// - Never outside the visible area: the part of the window that can draw something (`MeetingPlacement.Insets`) stays
///   inside the visible frame, whatever the spot says.
public struct MeetingSpot: Codable, Equatable, Sendable {
    /// The screen's id (`NSScreenNumber`), as text.
    public var screen: String
    /// The window's center across the visible frame, left to right (0…1, a little past it when the window's
    /// transparent room hangs off the edge).
    public var x: Double
    /// The same, bottom to top.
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
        // Whole points, rounded toward the inside: a box on a half point never ends half a point off the screen.
        return frame.offsetBy(dx: dx < 0 ? dx.rounded(.down) : dx.rounded(.up), dy: dy < 0 ? dy.rounded(.down) : dy.rounded(.up))
    }

    /// The spot of a window at `frame` on `screen`, for the next meeting.
    public static func spot(of frame: CGRect, on screen: MeetingScreen, minimized: Bool) -> MeetingSpot {
        let v = screen.visible
        let x = v.width > 0 ? Double((frame.midX - v.minX) / v.width) : 0.5
        let y = v.height > 0 ? Double((frame.midY - v.minY) / v.height) : 0
        return MeetingSpot(screen: screen.id, x: x, y: y, minimized: minimized)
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
        let v = screen.visible
        let x = v.minX + v.width * CGFloat(min(max(spot.x, -1), 2)) - size.width / 2
        let y = v.minY + v.height * CGFloat(min(max(spot.y, -1), 2)) - size.height / 2
        return clamp(CGRect(origin: CGPoint(x: x.rounded(), y: y.rounded()), size: size), visible: v, insets: insets)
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

    /// The part that draws and takes the click, from the content's frame (top-left origin, as SwiftUI measures it):
    /// at full size the content and the band's room on its left, so the band never opens off the screen; minimized, the
    /// icon where the band starts, centered on the content's height, with room for the expand button.
    public static func box(content: CGRect, minimized: Bool) -> CGRect {
        if minimized {
            return CGRect(x: content.minX - bandWidth, y: (content.midY - icon / 2).rounded(), width: icon + iconExpand, height: icon)
        }
        return CGRect(x: content.minX - bandWidth, y: content.minY, width: content.width + bandWidth, height: content.height)
    }

    /// The part that takes the click and keeps the hover: only what's on screen (#12845; the app behind keeps the rest).
    /// Without hover the content, like before the band; with hover the content and the band; minimized the icon, and
    /// the expand next to it only with hover. With the mouse already over it, `slack` points around it keep the band (or
    /// the expand) from closing on its edge. The clamp keeps using `box`, so the band never opens off the screen.
    public static func clickBox(content: CGRect, chrome: MeetingChrome, slack: CGFloat = 6) -> CGRect {
        let full = box(content: content, minimized: chrome.minimized)
        let shown: CGRect
        if chrome.minimized {
            shown = CGRect(x: full.minX, y: full.minY, width: chrome.hover ? full.width : icon, height: full.height)
        } else {
            shown = chrome.hover ? full : content
        }
        return chrome.hover ? shown.insetBy(dx: -slack, dy: -slack) : shown
    }

    /// The window's sides around `box` (`box` in the view's top-left coordinates; the view sits `side` points into a
    /// window of `window` size): what the clamp may push past the visible area.
    public static func insets(box: CGRect, window: CGSize, side: CGFloat) -> MeetingPlacement.Insets {
        MeetingPlacement.Insets(
            left: max(0, side + box.minX), right: max(0, window.width - side - box.maxX),
            bottom: max(0, window.height - box.maxY), top: max(0, box.minY)
        )
    }
}
