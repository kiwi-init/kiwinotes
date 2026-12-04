import Combine
import Foundation

/// Spec #33 (T538): when the floating surfaces of the helper (the pill, the meeting panel, the dictionary card, the
/// bubble) use the liquid glass of macOS 26. Off, each one keeps exactly the look it has today (harry #519, D3 a).
///
/// - On macOS 26 or newer only: the glass APIs don't exist before it, and the helper still runs from macOS 14.
/// - Off while "Reduce transparency" is on in the Accessibility settings: the system turns its own glass opaque then.
/// - `KIWI_GLASS=off` turns it off, to compare with today's look (the prints of the spec) or if the glass misbehaves.
public struct GlassRule: Equatable {
    /// The first macOS with the liquid glass.
    public static let firstMajor = 26

    public var osMajor: Int
    public var reduceTransparency: Bool
    public var forcedOff: Bool

    public init(osMajor: Int, reduceTransparency: Bool, forcedOff: Bool = false) {
        self.osMajor = osMajor
        self.reduceTransparency = reduceTransparency
        self.forcedOff = forcedOff
    }

    /// The rule from the environment of the helper: `KIWI_GLASS=off` forces it off.
    public init(osMajor: Int, reduceTransparency: Bool, environment: [String: String]) {
        self.init(osMajor: osMajor, reduceTransparency: reduceTransparency, forcedOff: environment["KIWI_GLASS"] == "off")
    }

    public var on: Bool { osMajor >= Self.firstMajor && !reduceTransparency && !forcedOff }
}

/// The glass on or off now (spec #33, T1298): the rule read again each time `name` is posted on `center`. In the helper
/// it is the "Reduce transparency" notice of `NSWorkspace`, so every surface switches while the app is open (D4: no
/// switch of our own, the Kiwi follows the Mac). `on` only publishes when it changes.
public final class GlassSwitch: ObservableObject {
    @Published public private(set) var on: Bool
    private let rule: () -> GlassRule
    private let center: NotificationCenter
    private var observer: NSObjectProtocol?

    public init(center: NotificationCenter, name: Notification.Name, queue: OperationQueue? = .main, rule: @escaping () -> GlassRule) {
        self.rule = rule
        self.center = center
        on = rule().on
        observer = center.addObserver(forName: name, object: nil, queue: queue) { [weak self] _ in self?.refresh() }
    }

    deinit {
        if let observer { center.removeObserver(observer) }
    }

    /// Reads the rule again.
    public func refresh() {
        let now = rule().on
        if now != on { on = now }
    }
}
