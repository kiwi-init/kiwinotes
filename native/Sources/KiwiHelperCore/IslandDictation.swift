import CoreGraphics
import Foundation

// Spec #1957, phase 2 (T2440): the dictation in the notch island, in the three forms harry left to the person (#2413).
// Clean room (harry #1987): built only from the behavior description of T1968, the videos of T1969 and the clean lab of
// phase 1. Nothing here comes from another project's code.
//
// Pure: what the island shows and how big it is, for each phase of the dictation, with and without a notch. The views
// (`IslandDictationView`) only draw what this says, so `swift test` covers every case without a screen.

/// The three forms (Ajustes › Ilha): the person picks one.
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

/// `config.set {islandDictation}`: the form the person picked. Like the other switches, a change counts from the next
/// thing drawn; nothing restarts.
public struct IslandDictationChoice: Sendable, Equatable {
    public static let field = "islandDictation"
    public private(set) var style: IslandDictationStyle = .default

    public init() {}

    /// Checked before anything changes: absent is fine, anything but one of the three names isn't.
    public static func validate(_ fields: [String: Any]) -> String? {
        guard let value = fields[field] else { return nil }
        guard let name = value as? String, IslandDictationStyle(rawValue: name) != nil else { return "invalid_value" }
        return nil
    }

    /// Takes the field, after `validate`. Without it, the choice stays as it was.
    public mutating func apply(_ fields: [String: Any]) {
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
    /// ✕ and ✓ under the pointer (the same actions as the pill's buttons).
    case cancel
    case finish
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
}

/// The island during a dictation: its size and what each zone shows.
public struct IslandDictationLayout: Equatable, Sendable {
    /// The island's shape, centered on the camera. `shift` moves it right (only the dot's wing, on the right).
    public var width: CGFloat
    public var height: CGFloat
    public var shift: CGFloat = 0
    /// Wide: the open corners and shoulders (T1968 §2), and the content under the camera.
    public var wide = false
    /// Left and right of the camera. Without a notch the pill has no camera in the middle: everything is in `left`, and
    /// `right` is empty.
    public var left: [IslandDictationMark] = []
    public var right: [IslandDictationMark] = []
    public var below: IslandDictationBelow?
    public var drop: IslandDictationDrop?
}

/// The dictation as the island sees it. `Overlay` feeds it the same phases as the pill (`OverlayModel`), plus whether the
/// pointer is over the island.
public struct IslandDictationState: Equatable, Sendable {
    public private(set) var phase: OverlayPhase = .hidden
    public private(set) var live: String?
    /// The last live text, kept while the text is being made: the island shows it dimmed (T1969 videos). The pill model
    /// drops it on any change of phase; the island keeps its own copy, until the next dictation or the end.
    public private(set) var lastLive: String?
    public private(set) var message: String?
    public var hovering = false

    public init() {}

    public var isVisible: Bool { phase != .hidden }

    public mutating func set(_ phase: OverlayPhase, message: String?) {
        switch phase {
        case .listening:
            if self.phase != .listening { lastLive = nil; live = nil }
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
        guard phase == .listening else { return }
        let shown = text.flatMap { $0.isEmpty ? nil : $0 }
        live = shown
        if let shown { lastLive = shown }
    }
}

public enum IslandDictation {
    /// The width of a wing beside the camera (T1968 §4: the notch height minus 12, plus room for a mark).
    public static let wing: CGFloat = 44
    /// The dot's wing, at rest and in form B.
    public static let dotWing: CGFloat = 26
    /// The wide island: at least this wide, and this much under the camera for the text.
    public static let wideWidth: CGFloat = 440
    public static let belowHeight: CGFloat = 40
    /// Without a notch: the floating pill's height, and its width in each form.
    public static let pillHeight: CGFloat = 30
    public static let dotPill = CGSize(width: 44, height: 22)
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
        switch style {
        case .wings: return wings(state, notch: notch)
        case .drop: return drop(state, notch: notch)
        case .center: return center(state, notch: notch)
        }
    }

    /// The `count` bars in the middle of `bars` (the newest level is in the middle, `OverlayModel.bars`), so a narrow
    /// zone keeps the part that moves the most.
    public static func bars(_ bars: [Float], count: Int) -> [Float] {
        guard count > 0, bars.count > count else { return bars }
        let start = (bars.count - count) / 2
        return Array(bars[start..<(start + count)])
    }

    // MARK: - The forms

    private static func wings(_ s: IslandDictationState, notch: CGSize?) -> IslandDictationLayout {
        let gap = notch?.width ?? 0
        let width = notch != nil ? gap + wing * 2 : wingsPillWidth
        let height = notch?.height ?? pillHeight
        var l = IslandDictationLayout(width: width, height: height)
        let (left, right) = marks(s)
        if notch != nil { (l.left, l.right) = (left, right) } else { l.left = left + right }
        l.below = below(s)
        if l.below != nil { widen(&l) }
        return l
    }

    private static func center(_ s: IslandDictationState, notch: CGSize?) -> IslandDictationLayout {
        let gap = notch?.width ?? 0
        let width = notch != nil ? max(gap + wing * 2, wideWidth) : centerPillWidth
        var l = IslandDictationLayout(width: width, height: notch?.height ?? pillHeight)
        let words: IslandDictationMark? = {
            switch s.phase {
            case .listening: return .words(s.live ?? "", dim: false)
            case .processing: return s.lastLive.map { .words($0, dim: true) }
            default: return nil
            }
        }()
        var left: [IslandDictationMark]
        var right: [IslandDictationMark] = words.map { [$0] } ?? []
        switch s.phase {
        case .listening: left = [.mic(active: true), .waves]
        case .processing: left = [.mic(active: false), .dots]
        case .done: left = [.done]
        case .error: left = [.error]
        case .hidden: left = []
        }
        if s.hovering, s.phase == .listening {
            left.insert(.cancel, at: 0)
            right.append(.finish)
        }
        if notch != nil {
            (l.left, l.right) = (left, right)
        } else {
            // The pill has one zone: the words take the place of the waves once there are words.
            if case .words(let text, _)? = words, !text.isEmpty { left.removeAll { $0 == .waves } }
            l.left = left + right
        }
        // The message (the clipboard note, an error) doesn't fit beside the camera: it goes under it.
        if s.message != nil, let b = below(s) { l.below = b; widen(&l) }
        return l
    }

    private static func drop(_ s: IslandDictationState, notch: CGSize?) -> IslandDictationLayout {
        var l: IslandDictationLayout
        let active = s.phase == .listening
        if let notch {
            l = IslandDictationLayout(width: notch.width + dotWing, height: notch.height, shift: dotWing / 2)
            l.right = [.dot(active: active)]
        } else {
            l = IslandDictationLayout(width: dotPill.width, height: dotPill.height)
            l.left = [.dot(active: active)]
        }
        guard s.phase != .hidden else { return l }
        var marks: [IslandDictationMark]
        var width = dropWidth
        switch s.phase {
        case .listening:
            marks = [.waves]
            if let live = s.live { marks.append(.words(live, dim: false)); width = dropTextWidth }
            if s.hovering { marks.insert(.cancel, at: 0); marks.append(.finish) }
        case .processing:
            marks = [.dots]
            if let last = s.lastLive { marks.append(.words(last, dim: true)); width = dropTextWidth }
        case .done:
            if let m = s.message { marks = [.done, .words(m, dim: false)]; width = dropTextWidth } else { marks = [.done, .doneLabel]; width = dropDoneWidth }
        case .error:
            marks = [.error, .words(s.message ?? "", dim: false)]
            width = dropTextWidth
        case .hidden:
            marks = []
        }
        l.drop = IslandDictationDrop(width: width, marks: marks)
        return l
    }

    // MARK: - Shared

    /// Forms A's marks beside the camera.
    private static func marks(_ s: IslandDictationState) -> ([IslandDictationMark], [IslandDictationMark]) {
        switch s.phase {
        case .listening: return s.hovering ? ([.cancel], [.finish]) : ([.mic(active: true)], [.waves])
        case .processing: return ([.mic(active: false)], [.dots])
        case .done: return ([.done], [])
        case .error: return ([.error], [])
        case .hidden: return ([], [])
        }
    }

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

    private static func widen(_ l: inout IslandDictationLayout) {
        l.width = max(l.width, wideWidth)
        l.height += belowHeight
        l.wide = true
    }
}
