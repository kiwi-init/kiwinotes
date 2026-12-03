import AppKit
import KiwiHelperCore
import SwiftUI

/// Spec #33 (T538): the liquid glass of the floating surfaces, on or off (`GlassRule`). Every surface reads `on` and,
/// when it is false, draws exactly what it drew before the glass. The glass itself only goes behind
/// `if #available(macOS 26, *)`. Changing "Reduce transparency" switches every surface at once, without a restart
/// (`GlassSwitch`, T1298). Main thread only.
enum KiwiGlass {
    static let shared = GlassSwitch(
        center: NSWorkspace.shared.notificationCenter,
        name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,
        rule: { injected ?? systemRule() }
    )

    /// The surfaces use the glass now.
    static var on: Bool { shared.on }

    /// Only `--glass-shots` (T1298) sets it: a macOS before 26 or "Reduce transparency" without touching the Mac's
    /// settings. It takes effect at the next notice, like the real one.
    static var injected: GlassRule?

    private static func systemRule() -> GlassRule {
        GlassRule(
            osMajor: ProcessInfo.processInfo.operatingSystemVersion.majorVersion,
            reduceTransparency: NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency,
            environment: ProcessInfo.processInfo.environment
        )
    }
}
