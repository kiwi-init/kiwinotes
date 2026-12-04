import AppKit
import Darwin
import KiwiHelperCore
import SwiftUI

/// The dictation in the island, off screen (spec #1957, T2440): the scenes `ditado-asas`, `ditado-gota` and
/// `ditado-centro` of `--island-probe`, its checks and its CPU. No mic: the real `Overlay` gets made-up levels and a
/// made-up sentence, as the helper would feed it, and sends them to the real island of the probe (T2439). The pill never
/// opens: with the island on screen, nothing of the dictation goes anywhere else.
@MainActor
enum IslandDictationProbe {
    /// The sentence of the scenes, word by word (made up).
    static let sentence = ["Vamos", "Vamos passar", "Vamos passar a reunião", "Vamos passar a reunião para quinta"] // i18n-ok: frase inventada da sondagem

    /// One driver per rig, held by the rig's identity. A key by `ObjectIdentifier` is not enough: a rig that closed frees
    /// its address, the next one can get it, and it got the old driver, tied to the old island, which was no longer on
    /// screen, so the dictation went to the pill.
    private final class Entry {
        weak var rig: Rig?
        let driver: Driver
        init(_ rig: Rig, _ driver: Driver) { self.rig = rig; self.driver = driver }
    }
    private static var drivers: [Entry] = []

    /// What went wrong outside the checks (a scene whose dictation missed the island): the probe fails with it.
    static var failures: [String] = []

    static func driver(_ rig: Rig) -> Driver {
        drivers.removeAll { $0.rig == nil }
        if let e = drivers.first(where: { $0.rig === rig }) { return e.driver }
        let d = Driver(rig)
        drivers.append(Entry(rig, d))
        return d
    }

    static func style(_ scene: String) -> IslandDictationStyle? {
        switch scene.replacingOccurrences(of: "-sem-texto", with: "") {
        case "ditado-asas": .wings
        case "ditado-gota": .drop
        case "ditado-centro": .center
        default: nil
        }
    }

    /// The whole dictation: listening, the live text, ✕/✓ in the hover, ✓ pressed, processing, done, and back to the dot.
    /// `ditado-<forma>-sem-texto` (T3098): the same dictation with "Mostrar o texto enquanto eu falo" off. The words still
    /// arrive, as a bug would send them, and the island shows only the waves.
    static func script(_ scene: String) -> (Double, [IslandProbe.Step])? {
        guard let style = style(scene) else { return nil }
        let liveText = !scene.hasSuffix("-sem-texto")
        var steps: [IslandProbe.Step] = [Step(at: 0.4) { let d = driver($0); d.overlay.liveText = liveText; d.start(style) }]
        for (i, text) in sentence.enumerated() {
            steps.append(Step(at: 1.0 + Double(i) * 0.45) { driver($0).live(text) })
        }
        steps += [
            Step(at: 2.9) { $0.pointer(inside: true) },
            Step(at: 3.9) { $0.island.state.onPress("dictation.finish") },
            Step(at: 4.12) { $0.island.state.onPress(nil); driver($0).overlay.island.onFinish() },
            Step(at: 4.5) { $0.pointer(inside: false) },
            Step(at: 5.3) { driver($0).done() },
        ]
        return (6.9, steps)
    }

    typealias Step = IslandProbe.Step

    // MARK: - The checks

    static func checks() async -> (ok: Bool, rows: [[String: Any]]) {
        var rows: [[String: Any]] = []
        var ok = true
        func check(_ name: String, _ pass: Bool, _ detail: Any = "") {
            rows.append(["check": name, "ok": pass, "detail": detail])
            ok = ok && pass
        }
        for screenName in ["notch", "no-notch"] {
            let rig = await Rig.open(IslandProbe.screen(screenName), backdrop: "escuro", appearance: .black)
            let island = rig.island, d = driver(rig)
            let tag = screenName

            d.start(.wings)
            try? await Task.sleep(for: .milliseconds(150))
            check("\(tag).in-island", island.state.scene?.id == IslandDictationScene.id && d.overlay.inIsland)
            check("\(tag).pill-stays-closed", !d.overlay.pillOnScreen)
            let asked = d.overlay.island.layout(notch: rig.screen.notch).size
            check("\(tag).shape-as-asked", island.state.shape == IslandLayout.shape(rig.screen, stage: .rest, activity: asked))
            d.live(sentence[2])
            try? await Task.sleep(for: .milliseconds(150))
            check("\(tag).wings-live-text-below", island.state.shape.wide && island.state.scene?.below != nil)

            // The hover: ✕ and ✓, not the shortcuts.
            rig.pointer(inside: true)
            try? await Task.sleep(for: .milliseconds(450))
            check("\(tag).hover-cancel-finish", island.stage == .open && island.state.scene?.hover != nil, island.stage.rawValue)
            d.overlay.island.onFinish()
            try? await Task.sleep(for: .milliseconds(200))
            check("\(tag).finish-closes-panel", d.overlay.island.dictation.phase == .processing && island.stage != .open,
                  "\(d.overlay.island.dictation.phase) \(island.stage.rawValue)")
            rig.pointer(inside: false)
            try? await Task.sleep(for: .milliseconds(300))
            rig.pointer(inside: true)
            try? await Task.sleep(for: .milliseconds(450))
            check("\(tag).processing-hover-no-shortcuts", island.state.scene?.id == IslandDictationScene.id && island.state.scene?.hover != nil)
            rig.pointer(inside: false)
            d.done()
            try? await Task.sleep(for: .milliseconds(Int((OverlayModel.doneLinger + 0.6) * 1000)))
            check("\(tag).done-back-to-dot", island.state.scene == nil && !d.overlay.inIsland)
            check("\(tag).idle-no-timer", !island.hasDeadline)

            // An error, in each form.
            for style in IslandDictationStyle.allCases {
                d.start(style)
                d.error("Sem microfone") // i18n-ok: mensagem inventada da sondagem
                try? await Task.sleep(for: .milliseconds(150))
                let l = d.overlay.island.layout(notch: rig.screen.notch)
                let shown = style == .drop ? l.drop?.marks.contains(.error) == true : l.below == .message("Sem microfone", error: true) // i18n-ok: sondagem
                check("\(tag).\(style.rawValue).error-shown", shown && island.state.scene?.id == IslandDictationScene.id)
                try? await Task.sleep(for: .milliseconds(Int((OverlayModel.errorLinger + 0.4) * 1000)))
            }

            // B: the drop is outside the shape, in the window, and takes the hover and the click.
            d.start(.drop)
            try? await Task.sleep(for: .milliseconds(200))
            let frame = island.state.scene?.outsideFrame ?? .null
            check("\(tag).drop-outside-in-window", !frame.isNull && frame.minY >= IslandLayout.shapeRect(island.state.shape, screen: rig.screen).maxY
                  && frame.maxY <= IslandLayout.window.height, "\(frame)")
            let window = IslandLayout.windowFrame(on: rig.screen)
            rig.pointer(at: CGPoint(x: window.minX + frame.midX, y: window.maxY - frame.midY))
            check("\(tag).drop-takes-click", rig.panel?.ignoresMouseEvents == false)
            rig.pointer(inside: false)
            d.cancel()
            try? await Task.sleep(for: .milliseconds(500))
            check("\(tag).cancel-back-to-dot", island.state.scene == nil)

            // "Mostrar o texto enquanto eu falo" off (T3098, harry #3093): in every form, only the waves, and the island
            // doesn't grow for text, even if words arrive.
            d.overlay.liveText = false
            for style in IslandDictationStyle.allCases {
                d.start(style)
                for text in sentence { d.live(text) }
                try? await Task.sleep(for: .milliseconds(200))
                let l = d.overlay.island.layout(notch: rig.screen.notch)
                var bare = IslandDictationState()
                bare.set(.listening, message: nil, liveText: false)
                let expected = IslandLayout.shape(rig.screen, stage: .rest, activity: IslandDictation.layout(bare, style: style, notch: rig.screen.notch).size)
                let marks = l.left + l.right + (l.drop?.marks ?? [])
                let words = marks.contains { if case .words = $0 { return true } else { return false } }
                check("\(tag).\(style.rawValue).off-only-waves", d.overlay.island.dictation.live == nil && !words && l.below == nil
                      && marks.contains(.waves) && island.state.shape.width == expected.width && island.state.shape.height == expected.height,
                      "\(Int(island.state.shape.width))×\(Int(island.state.shape.height)) (\(Int(expected.width))×\(Int(expected.height)))")
                d.cancel()
                try? await Task.sleep(for: .milliseconds(400))
            }
            d.overlay.liveText = true

            // The choice counts from the next dictation, and a change mid-dictation redraws in the new form.
            d.start(.wings)
            d.overlay.applyIsland(["dictation": "center"])
            try? await Task.sleep(for: .milliseconds(150))
            check("\(tag).style-change-redraws", d.overlay.island.style == .center
                  && island.state.shape.width == IslandLayout.shape(rig.screen, stage: .rest, activity: d.overlay.island.layout(notch: rig.screen.notch).size).width)
            d.cancel()
            try? await Task.sleep(for: .milliseconds(300))

            // Full screen (T2440 review, #2786): the island out of this desktop. The dictation goes to today's pill, which
            // shows over a full-screen app (in the probe, off every screen), and the island stays at rest. Back on this
            // desktop, the next dictation goes to the island again.
            d.offSpace = true
            d.start(.wings)
            try? await Task.sleep(for: .milliseconds(150))
            check("\(tag).off-space-to-pill", !d.overlay.inIsland && d.overlay.pillOnScreen && island.state.scene == nil,
                  "inIsland=\(d.overlay.inIsland) pill=\(d.overlay.pillOnScreen)")
            d.cancel()
            d.offSpace = false
            try? await Task.sleep(for: .milliseconds(500))
            d.start(.wings)
            try? await Task.sleep(for: .milliseconds(150))
            check("\(tag).on-space-back-to-island", d.overlay.inIsland && island.state.scene?.id == IslandDictationScene.id)
            d.cancel()
            try? await Task.sleep(for: .milliseconds(300))

            // "Reduce motion", by what is seen: the drop's top edge, frame by frame, as it comes out. With the springs it
            // starts behind the island and slides down (the control proves the measure sees it); reduced, it only fades in
            // its place.
            let final = dropRest(rig).minY
            let springs = await dropTops(rig, d, reduceMotion: false)
            // It moves: it comes from behind the island and settles with the bounce of the spring.
            check("\(tag).drop-slides-control", (springs.max() ?? 0) - (springs.min() ?? 0) >= 4, springs.map { Int($0) })
            let reduced = await dropTops(rig, d, reduceMotion: true)
            check("\(tag).reduce-motion-drop-in-place", !reduced.isEmpty && reduced.allSatisfy { abs($0 - final) <= 2 }, reduced.map { Int($0) })
            rig.close()
        }
        return (ok, rows)
    }

    /// Where the drop sits at the end, under the island's shape for a dictation in form B (with the room it asks for).
    private static func dropRest(_ rig: Rig) -> CGRect {
        var s = IslandDictationState()
        s.set(.listening, message: nil)
        let l = IslandDictation.layout(s, style: .drop, notch: rig.screen.notch)
        let shape = IslandLayout.shape(rig.screen, stage: .rest, activity: l.size)
        return l.drop?.frame(under: shape, screen: rig.screen) ?? .null
    }

    /// The top edge of the drop, in points from the top of the window, in each frame of the first 0,6 s of a dictation in
    /// form B. Measured in a column of the pill's body, below the island: the first row at 60 % of the column's most
    /// opaque pixel (the shadow stays out, and a faint frame of the fade still counts).
    private static func dropTops(_ rig: Rig, _ d: Driver, reduceMotion: Bool) async -> [CGFloat] {
        if reduceMotion { setenv("KIWI_REDUCE_MOTION", "1", 1) } else { unsetenv("KIWI_REDUCE_MOTION") }
        rig.island.refreshAppearance()
        rig.pointer(inside: false)
        try? await Task.sleep(for: .milliseconds(300))
        guard let panel = rig.panel else { return [] }
        let below = dropRest(rig).minY - IslandDictationDrop.gap + 2
        d.start(.drop)
        var tops: [CGFloat] = []
        let start = Date()
        while Date().timeIntervalSince(start) < 0.6 {
            if let image = ProbeCapture.composite([panel]) {
                let px = Pixels(image)
                let scale = CGFloat(px.w) / IslandLayout.window.width
                // 50 pt left of the camera: the pill's body, clear of the waves in its middle (they show through it while
                // it fades in).
                let x = Int((IslandLayout.window.width / 2 - 50) * scale)
                // The edge is relative to how opaque the drop is in this frame: while it fades in, the shadow under its
                // body makes the middle more opaque than the edge, and a fixed cut would read the middle as the top.
                let rows = Int(below * scale)..<min(px.h, Int((below + 120) * scale))
                let alpha = rows.map { Int(px.data[($0 * px.w + x) * 4 + 3]) }
                if let peak = alpha.max(), peak >= 60, let i = alpha.firstIndex(where: { $0 * 10 >= peak * 6 }) {
                    tops.append((CGFloat(rows.lowerBound + i) / scale).rounded())
                }
            }
            try? await Task.sleep(for: .milliseconds(15))
        }
        d.cancel()
        unsetenv("KIWI_REDUCE_MOTION")
        rig.island.refreshAppearance()
        try? await Task.sleep(for: .milliseconds(500))
        return tops
    }

    // MARK: - The CPU

    /// The whole process while listening, in each form (the waves follow the levels, at the pace of `audio.level`), and
    /// right after, at rest.
    static func cpu(_ seconds: Double) async -> [String: Double] {
        var out: [String: Double] = [:]
        // Today's pill, the same way (the same levels and text), to compare: off screen, in a panel of its own.
        do {
            let state = OverlayViewState()
            state.visible = true
            state.phase = .listening
            state.live = sentence[3]
            let panel = ProbePanel.make(frame: CGRect(origin: CGPoint(x: -30_000, y: -29_000), size: Overlay.panelSize), opaque: false)
            panel.contentView = NSHostingView(rootView: OverlayView(state: state))
            var model = OverlayModel()
            model.set(.listening, at: 0)
            let t0 = ProcessInfo.processInfo.systemUptime
            let timer = Timer(timeInterval: 1.0 / 20, repeats: true) { _ in
                MainActor.assumeIsolated {
                    model.push(level: level(ProcessInfo.processInfo.systemUptime - t0))
                    state.bars = model.bars
                }
            }
            RunLoop.main.add(timer, forMode: .common)
            try? await Task.sleep(for: .seconds(1))
            out["pill-today-listening"] = await measure(seconds)
            timer.invalidate()
            panel.orderOut(nil)
            panel.contentView = nil
            try? await Task.sleep(for: .milliseconds(300))
        }
        for style in IslandDictationStyle.allCases {
            let rig = await Rig.open(IslandProbe.screen("notch"), backdrop: "escuro", appearance: .black)
            let d = driver(rig)
            d.start(style)
            d.live(sentence[3])
            try? await Task.sleep(for: .seconds(1))
            out["listening-\(style.rawValue)"] = await measure(seconds)
            d.cancel()
            try? await Task.sleep(for: .seconds(1))
            out["idle-after-\(style.rawValue)"] = await measure(seconds)
            rig.close()
            try? await Task.sleep(for: .milliseconds(300))
        }
        return out
    }

    private static func measure(_ seconds: Double) async -> Double {
        func used() -> Double {
            var r = rusage()
            getrusage(RUSAGE_SELF, &r)
            return Double(r.ru_utime.tv_sec + r.ru_stime.tv_sec) + Double(r.ru_utime.tv_usec + r.ru_stime.tv_usec) / 1e6
        }
        let c0 = used(), t0 = Date()
        try? await Task.sleep(for: .seconds(seconds))
        let pct = (used() - c0) / Date().timeIntervalSince(t0) * 100
        return (pct * 100).rounded() / 100
    }

    /// A made-up voice level at `t` seconds.
    nonisolated static func level(_ t: Double) -> Float {
        Float(0.25 + 0.6 * abs(sin(t * 6.3)) * (0.5 + 0.5 * abs(sin(t * 1.7))))
    }

    // MARK: - The driver

    /// The real `Overlay`, fed as the helper feeds it, with the island of the probe.
    @MainActor
    final class Driver {
        let overlay = Overlay()
        private let presenter = IslandDictationPresenter()
        private var levels: Timer?
        /// The island out of this desktop, as over a full-screen app (the panel at -30000 is always on it).
        var offSpace = false

        init(_ rig: Rig) {
            let island = rig.island, overlay = overlay, presenter = presenter
            // The checks and scenes show the live text, as with the setting on; the `-sem-texto` ones turn it off.
            overlay.liveText = true
            overlay.islandOn = { [weak self] in
                MainActor.assumeIsolated { island.dictationHere(onActiveSpace: self?.offSpace == true ? false : nil) }
            }
            overlay.onIslandChange = { MainActor.assumeIsolated { presenter.update(overlay.island, island: island) } }
            // As the helper does: ✓ stops and transcribes, ✕ throws it away.
            overlay.onFinish = { [weak self] in MainActor.assumeIsolated { self?.finish() } }
            overlay.onCancel = { [weak self] in MainActor.assumeIsolated { self?.cancel() } }
            // Never on a real screen, even if the dictation misses the island.
            overlay.placePanel = { $0.setFrame(CGRect(x: -30000, y: -30000, width: $0.frame.width, height: $0.frame.height), display: false) }
        }

        func start(_ style: IslandDictationStyle) {
            overlay.applyIsland(["dictation": style.rawValue])
            overlay.set(.listening)
            if !overlay.inIsland, !offSpace { IslandDictationProbe.failures.append("dictation-missed-island:\(style.rawValue)") }
            levels?.invalidate()
            let t0 = ProcessInfo.processInfo.systemUptime
            // A made-up voice, at about the pace of `audio.level`.
            let timer = Timer(timeInterval: 1.0 / 20, repeats: true) { [overlay] _ in
                overlay.push(level: IslandDictationProbe.level(ProcessInfo.processInfo.systemUptime - t0))
            }
            RunLoop.main.add(timer, forMode: .common)
            levels = timer
        }

        func live(_ text: String) { overlay.setLive(text) }

        func finish() {
            stopLevels()
            overlay.set(.processing)
        }

        func done() { overlay.set(.done) }

        func error(_ message: String) {
            stopLevels()
            overlay.set(.error, message: message)
        }

        func cancel() {
            stopLevels()
            overlay.set(.hidden)
        }

        private func stopLevels() {
            levels?.invalidate()
            levels = nil
        }
    }
}
