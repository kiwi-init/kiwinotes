import AppKit
import KiwiHelperCore
import SwiftUI

/// Spec #33 (T538): the liquid glass of the floating surfaces, on or off (`GlassRule`). Every surface reads `on` and,
/// when it is false, draws exactly what it drew before the glass. The glass itself only goes behind
/// `if #available(macOS 26, *)`. Changing "Reduce transparency" switches every surface at once, without a restart.
/// Main thread only.
final class KiwiGlass: ObservableObject {
    static let shared = KiwiGlass()

    /// The surfaces use the glass now.
    static var on: Bool { shared.on }

    @Published private(set) var on: Bool
    private var observer: NSObjectProtocol?

    private init() {
        on = Self.rule().on
        observer = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.refresh() }
    }

    private func refresh() {
        let now = Self.rule().on
        if now != on { on = now }
    }

    private static func rule() -> GlassRule {
        GlassRule(
            osMajor: ProcessInfo.processInfo.operatingSystemVersion.majorVersion,
            reduceTransparency: NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency,
            environment: ProcessInfo.processInfo.environment
        )
    }
}
