import Foundation

/// Spec #71, part 1: whether the pill (and the island, T3098) shows the text while the person speaks. The app's setting
/// ("Mostrar o texto enquanto eu falo", off by default since harry #3093) comes in `config.set {liveText}`; `KIWI_LIVE_TEXT=off` still forces it off, for the
/// CPU measurements. Off, there is no `LiveText` session: no timer and no decode during the dictation, and the pill shows
/// no text. A change counts from the next dictation: the one going on keeps what it started with.
public struct LiveTextSwitch: Sendable, Equatable {
    /// `KIWI_LIVE_TEXT=off` in the helper's environment: off, whatever the setting says.
    public let forcedOff: Bool
    /// The app's setting. Off until the app says otherwise (harry #3093).
    public private(set) var setting = false

    public init(environment: [String: String] = ProcessInfo.processInfo.environment) {
        forcedOff = environment["KIWI_LIVE_TEXT"] == "off"
    }

    public var isOn: Bool { setting && !forcedOff }

    /// `config.set`'s `liveText`, checked before anything changes: absent is fine, anything but a boolean isn't.
    public static func validate(_ fields: [String: Any]) -> String? {
        if let value = fields["liveText"], !(value is Bool) { return "invalid_value" }
        return nil
    }

    /// Takes `config.set`'s `liveText`, after `validate`. Without the field, the setting stays as it was.
    public mutating func apply(_ fields: [String: Any]) {
        if let on = fields["liveText"] as? Bool { setting = on }
    }

    /// The live text of a dictation that starts now, or nil when the switch is off: then nothing decodes until it ends.
    public func session(sampleRate: Double, interval: TimeInterval, window: TimeInterval) -> LiveText? {
        isOn ? LiveText(sampleRate: sampleRate, interval: interval, window: window) : nil
    }
}
