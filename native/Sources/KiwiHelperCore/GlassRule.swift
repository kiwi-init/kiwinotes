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
