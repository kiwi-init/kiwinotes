import CoreGraphics
import Foundation

// Spec #1957, phase 2 (T2440): the dictation in the notch island, in the three forms harry left to the person (#2413).
// Clean room (harry #1987): built only from the behavior description of T1968, the videos of T1969 and the clean lab of
// phase 1. Nothing here comes from another project's code.
//
// Pure: what the island shows and what it asks of the shape (`IslandActivitySize`, the island's API from T2439), for each
// phase of the dictation, with and without a notch. The views only draw what this says, so `swift test` covers every case
// without a screen.

/// The three forms (Ajustes › A ilha): the person picks one.
public enum IslandDictationStyle: String, CaseIterable, Sendable {
    /// A: the island grows wings on both sides of the camera (the mic on the left, the waves on the right), and the
    /// live text drops below the camera.
    case wings
    /// B: the island keeps only its dot, which breathes, and a pill comes out of it, just below, with the waves and the
    /// text.
    case drop
    /// C: the middle widens beside the camera: the waves on one side, the last words on the other.
    case center

    public static let `default`: IslandDictationStyle = .wings
}

/// `config.set {island: {dictation}}`: the form the person picked, in the island's own settings object (T2439). It counts
/// from the next thing drawn; nothing restarts.
public struct IslandDictationChoice: Sendable, Equatable {
    public static let field = "dictation"
    public private(set) var style: IslandDictationStyle = .default

    public init() {}

    /// `config.set`'s `island`, checked before anything changes: absent is fine, anything but one of the three names isn't.
    public static func validate(_ island: Any?) -> String? {
        guard let fields = island as? [String: Any], let value = fields[field] else { return nil }
        guard let name = value as? String, IslandDictationStyle(rawValue: name) != nil else { return "invalid_value" }
        return nil
    }

    /// Takes the field, after `validate`. Without it, the choice stays as it was.
    public mutating func apply(_ island: Any?) {
        guard let fields = island as? [String: Any] else { return }
        if let name = fields[Self.field] as? String, let style = IslandDictationStyle(rawValue: name) { self.style = style }
    }
}

/// One thing drawn in a zone of the island (or in the drop).
public enum IslandDictationMark: Equatable, Sendable {
    /// The mic: green while listening, dim while the text is being made.
    case mic(active: Bool)
    /// The level bars (`IslandDictation.bars`).
    case waves
    /// The three dots of "processing".
    case dots
    /// The green ✓ of "done".
    case done
    /// The red sign of an error.
    case error
    /// The island's own dot: it breathes while listening (form B).
    case dot(active: Bool)
    /// The last words, one line, the head cut (form C, and the drop).
    case words(String, dim: Bool)
    /// "Pronto", in the drop.
    case doneLabel
}

/// What goes under the camera, in the wide island: the live text (two lines, the newest words in sight) or the message
/// of "done" or of an error.
public enum IslandDictationBelow: Equatable, Sendable {
    case live(String, dim: Bool)
    case message(String, error: Bool)
}

/// The pill of form B, outside the island, just below it.
public struct IslandDictationDrop: Equatable, Sendable {
    public var width: CGFloat
    public var marks: [IslandDictationMark]
    public static let height: CGFloat = 38
    /// The gap between the island and the drop.
    public static let gap: CGFloat = 8
    /// The margin inside the drop (spec #4418): the island's inner margin, from where the round end is at the height of a
    /// mark.
    public static var side: CGFloat {
        let r = height / 2, dy = IslandLayout.glyph / 2
        return (r - (r * r - dy * dy).squareRoot() + IslandLayout.inset).rounded(.up)
    }

    /// Where the drop goes in the island's window (origin top-left): centered on the camera, `gap` under the shape at
    /// rest. It is also where the island takes the hover and the click (`IslandScene.outsideFrame`).
    public func frame(under shape: IslandShape, screen: IslandScreen) -> CGRect {
        let r = IslandLayout.shapeRect(shape, screen: screen)
        return CGRect(x: (IslandLayout.window.width - width) / 2, y: r.maxY + Self.gap, width: width, height: Self.height)
    }
}

/// The island during a dictation: what it asks of the shape, and what each zone shows.
public struct IslandDictationLayout: Equatable {
    /// The wings, the room under the camera and the hover (T2439's API).
    public var size: IslandActivitySize
    /// Left and right of the camera. Without a notch, the island draws both in one pill, side by side.
    public var left: [IslandDictationMark] = []
    public var right: [IslandDictationMark] = []
    public var below: IslandDictationBelow?
    /// ✕ and ✓ under the pointer: only while listening. Otherwise the hover keeps what is under the camera, so it never
    /// opens the shortcuts in the middle of a dictation.
    public var controls = false
    public var drop: IslandDictationDrop?
}

/// The dictation as the island sees it. `Overlay` feeds it the same phases as the pill (`OverlayModel`).
public struct IslandDictationState: Equatable, Sendable {
    public private(set) var phase: OverlayPhase = .hidden
    public private(set) var live: String?
    /// The last live text, kept while the text is being made: the island shows it dimmed (T1969 videos). The pill model
    /// drops it on any change of phase; the island keeps its own copy, until the next dictation or the end.
    public private(set) var lastLive: String?
    public private(set) var message: String?
    /// "Mostrar o texto enquanto eu falo" (spec #71, T3098) for this dictation, fixed when it starts listening (a change
    /// counts from the next one). Off: no words, in any form; only the waves, and the island doesn't grow for text.
    public private(set) var showsLive = true

    public init() {}

    public var isVisible: Bool { phase != .hidden }

    /// `liveText`: the setting, read only when a dictation starts listening.
    public mutating func set(_ phase: OverlayPhase, message: String?, liveText: Bool = true) {
        switch phase {
        case .listening:
            if self.phase != .listening {
                lastLive = nil
                showsLive = liveText
            }
        case .processing:
            break
        case .hidden, .done, .error:
            lastLive = nil
        }
        if phase != .listening { live = nil }
        self.phase = phase
        self.message = phase == .done || phase == .error ? message : nil
    }

    public mutating func setLive(_ text: String?) {
        guard phase == .listening, showsLive else { return }
        let shown = text.flatMap { $0.isEmpty ? nil : $0 }
        live = shown
        if let shown { lastLive = shown }
    }
}

public enum IslandDictation {
    /// The width of a wing beside the camera: the widest mark (the thinking dots, 28 pt) with the island's inner margin
    /// (spec #4418).
    public static let wing: CGFloat = IslandLayout.wing(28)
    /// The wide island: at least this wide, and this much under the camera for the text.
    public static let wideWidth: CGFloat = 440
    public static let belowHeight: CGFloat = 48
    /// The live text's two lines (13 pt) start 4 pt under the camera; under them, at least this much to the bottom.
    public static let belowBottomGap: CGFloat = belowHeight - 4 - 32
    /// ✕ and ✓ under the camera, in the hover.
    public static let controls = CGSize(width: 300, height: 64)
    /// Without a notch: the floating pill's width in each form (the island's `pillActive` is its height).
    public static let wingsPillWidth: CGFloat = 132
    public static let centerPillWidth: CGFloat = 300
    /// The drop's widths: only marks, with text, done.
    public static let dropWidth: CGFloat = 150
    public static let dropTextWidth: CGFloat = 380
    public static let dropDoneWidth: CGFloat = 110
    /// How many level bars fit in a wing, and in the middle (form C) or in the drop.
    public static let wingBars = 5
    public static let wideBars = 7

    /// The island for `state` in `style`. `notch` is the camera's size (nil without one).
    public static func layout(_ state: IslandDictationState, style: IslandDictationStyle, notch: CGSize?) -> IslandDictationLayout {
        var l: IslandDictationLayout
        switch style {
        case .wings: l = wings(state, notch: notch)
        case .drop: l = drop(state, notch: notch)
        case .center: l = center(state, notch: notch)
        }
        // The hover: ✕ and ✓ while listening; otherwise the island stays as it is (the room under the camera, if any).
        l.controls = state.phase == .listening
        // The island adds the strip of the camera (or of the pill, without a notch) on top of this.
        if l.controls {
            // As wide as the text under the camera, if any: the island doesn't shrink under the pointer.
            l.size.hover = CGSize(width: max(controls.width, l.size.belowWidth), height: controls.height)
        } else {
            l.size.hover = CGSize(width: l.size.belowWidth, height: l.size.below)
        }
        return l
    }

    /// Where a dictation goes when it starts: the island only if it is in sight on this desktop. The island has no
    /// `fullScreenAuxiliary` (T2439), so over a full-screen app it stays "visible" but out of this desktop: there the
    /// dictation goes to today's pill, which does show over full screen (T2440 review, #2786). The same rule as the
    /// Kiwi's route (T2441).
    public static func goesToIsland(showing: Bool, onActiveSpace: Bool) -> Bool { showing && onActiveSpace }

    /// The `count` bars in the middle of `bars` (the newest level is in the middle, `OverlayModel.bars`), so a narrow
    /// zone keeps the part that moves the most.
    public static func bars(_ bars: [Float], count: Int) -> [Float] {
        guard count > 0, bars.count > count else { return bars }
        let start = (bars.count - count) / 2
        return Array(bars[start..<(start + count)])
    }

    // MARK: - The forms

    private static func wings(_ s: IslandDictationState, notch: CGSize?) -> IslandDictationLayout {
        let side = notch != nil ? wing : wingsPillWidth / 2
        var l = IslandDictationLayout(size: IslandActivitySize(left: side, right: side))
        switch s.phase {
        case .listening: (l.left, l.right) = ([.mic(active: true)], [.waves])
        case .processing: (l.left, l.right) = ([.mic(active: false)], [.dots])
        case .done: l.left = [.done]
        case .error: l.left = [.error]
        case .hidden: break
        }
        setBelow(&l, below(s))
        return l
    }

    private static func center(_ s: IslandDictationState, notch: CGSize?) -> IslandDictationLayout {
        // Without the live text (T3098), the middle has no words to make room for: the island stays as small as the
        // wings, with the mic on one side and the waves on the other.
        if !s.showsLive, s.phase == .listening || s.phase == .processing { return wings(s, notch: notch) }
        let side = notch.map { max(wing, (wideWidth - $0.width) / 2) } ?? centerPillWidth / 2
        var l = IslandDictationLayout(size: IslandActivitySize(left: side, right: side))
        let words: IslandDictationMark? = {
            switch s.phase {
            case .listening: return .words(s.live ?? "", dim: false)
            case .processing: return s.lastLive.map { .words($0, dim: true) }
            default: return nil
            }
        }()
        switch s.phase {
        case .listening: l.left = [.mic(active: true), .waves]
        case .processing: l.left = [.mic(active: false), .dots]
        case .done: l.left = [.done]
        case .error: l.left = [.error]
        case .hidden: break
        }
        l.right = words.map { [$0] } ?? []
        // The pill without a notch is one zone: the words take the place of the waves once there are words.
        if notch == nil, case .words(let text, _)? = words, !text.isEmpty { l.left.removeAll { $0 == .waves } }
        // The message (the clipboard note, an error) doesn't fit beside the camera: it goes under it.
        if s.message != nil || s.phase == .error { setBelow(&l, below(s)) }
        return l
    }

    private static func drop(_ s: IslandDictationState, notch: CGSize?) -> IslandDictationLayout {
        let active = s.phase == .listening
        // With a notch, only the dot's wing, on the right of the camera (the island's rest). Without one, the small pill.
        var l = notch != nil
            ? IslandDictationLayout(size: IslandActivitySize(left: 0, right: IslandLayout.dotWing))
            : IslandDictationLayout(size: IslandActivitySize(left: IslandLayout.pill.width / 2, right: IslandLayout.pill.width / 2))
        l.right = [.dot(active: active)]
        var marks: [IslandDictationMark]
        var width = dropWidth
        switch s.phase {
        case .listening:
            marks = [.waves]
            if let live = s.live { marks.append(.words(live, dim: false)); width = dropTextWidth }
        case .processing:
            marks = [.dots]
            if let last = s.lastLive { marks.append(.words(last, dim: true)); width = dropTextWidth }
        case .done:
            if let m = s.message { marks = [.done, .words(m, dim: false)]; width = dropTextWidth } else { marks = [.done, .doneLabel]; width = dropDoneWidth }
        case .error:
            marks = [.error, .words(s.message ?? "", dim: false)]
            width = dropTextWidth
        case .hidden:
            return l
        }
        l.drop = IslandDictationDrop(width: width, marks: marks)
        return l
    }

    // MARK: - Shared

    /// What goes under the camera, if anything.
    private static func below(_ s: IslandDictationState) -> IslandDictationBelow? {
        switch s.phase {
        case .listening: return s.live.map { .live($0, dim: false) }
        case .processing: return s.lastLive.map { .live($0, dim: true) }
        case .done: return s.message.map { .message($0, error: false) }
        case .error: return .message(s.message ?? "", error: true)
        case .hidden: return nil
        }
    }

    private static func setBelow(_ l: inout IslandDictationLayout, _ below: IslandDictationBelow?) {
        l.below = below
        guard below != nil else { return }
        l.size.below = belowHeight
        l.size.belowWidth = wideWidth
    }
}
