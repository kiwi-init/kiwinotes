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

    private static var drivers: [ObjectIdentifier: Driver] = [:]

    static func driver(_ rig: Rig) -> Driver {
        if let d = drivers[ObjectIdentifier(rig)] { return d }
        let d = Driver(rig)
        drivers[ObjectIdentifier(rig)] = d
        return d
    }

    static func style(_ scene: String) -> IslandDictationStyle? {
        switch scene {
        case "ditado-asas": .wings
        case "ditado-gota": .drop
        case "ditado-centro": .center
        default: nil
        }
    }

    /// The whole dictation: listening, the live text, ✕/✓ in the hover, ✓ pressed, processing, done, and back to the dot.
    static func script(_ scene: String) -> (Double, [IslandProbe.Step])? {
        guard let style = style(scene) else { return nil }
        var steps: [IslandProbe.Step] = [Step(at: 0.4) { driver($0).start(style) }]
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
            let tag = screenName == "notch" ? "com notch" : "sem notch" // i18n-ok: sondagem fora da tela

            d.start(.wings)
            try? await Task.sleep(for: .milliseconds(150))
            check("\(tag): o ditado vai para a ilha", island.state.scene?.id == IslandDictationScene.id && d.overlay.inIsland)
            check("\(tag): a pílula não abre", !d.overlay.pillOnScreen)
            let asked = d.overlay.island.layout(notch: rig.screen.notch).size
            check("\(tag): a forma é a que o ditado pede", island.state.shape == IslandLayout.shape(rig.screen, stage: .rest, activity: asked))
            d.live(sentence[2])
            try? await Task.sleep(for: .milliseconds(150))
            check("\(tag): asas: o texto ao vivo desce abaixo da câmera", island.state.shape.wide && island.state.scene?.below != nil)

            // The hover: ✕ and ✓, not the shortcuts.
            rig.pointer(inside: true)
            try? await Task.sleep(for: .milliseconds(450))
            check("\(tag): no hover, o ✕ e o ✓", island.stage == .open && island.state.scene?.hover != nil, island.stage.rawValue)
            d.overlay.island.onFinish()
            try? await Task.sleep(for: .milliseconds(200))
            check("\(tag): o ✓ termina e fecha o painel", d.overlay.island.dictation.phase == .processing && island.stage != .open,
                  "\(d.overlay.island.dictation.phase) \(island.stage.rawValue)")
            rig.pointer(inside: false)
            try? await Task.sleep(for: .milliseconds(300))
            rig.pointer(inside: true)
            try? await Task.sleep(for: .milliseconds(450))
            check("\(tag): processando, o hover não abre os atalhos", island.state.scene?.id == IslandDictationScene.id && island.state.scene?.hover != nil)
            rig.pointer(inside: false)
            d.done()
            try? await Task.sleep(for: .milliseconds(Int((OverlayModel.doneLinger + 0.6) * 1000)))
            check("\(tag): depois do pronto, volta ao ponto", island.state.scene == nil && !d.overlay.inIsland)
            check("\(tag): parada, sem relógio", !island.hasDeadline)

            // An error, in each form.
            for style in IslandDictationStyle.allCases {
                d.start(style)
                d.error("Sem microfone") // i18n-ok: mensagem inventada da sondagem
                try? await Task.sleep(for: .milliseconds(150))
                let l = d.overlay.island.layout(notch: rig.screen.notch)
                let shown = style == .drop ? l.drop?.marks.contains(.error) == true : l.below == .message("Sem microfone", error: true) // i18n-ok: sondagem
                check("\(tag): \(style.rawValue): o erro aparece", shown && island.state.scene?.id == IslandDictationScene.id)
                try? await Task.sleep(for: .milliseconds(Int((OverlayModel.errorLinger + 0.4) * 1000)))
            }

            // B: the drop is outside the shape, in the window, and takes the hover and the click.
            d.start(.drop)
            try? await Task.sleep(for: .milliseconds(200))
            let frame = island.state.scene?.outsideFrame ?? .null
            check("\(tag): gota: fora da forma, dentro da janela", !frame.isNull && frame.minY >= IslandLayout.shapeRect(island.state.shape, screen: rig.screen).maxY
                  && frame.maxY <= IslandLayout.window.height, "\(frame)")
            let window = IslandLayout.windowFrame(on: rig.screen)
            rig.pointer(at: CGPoint(x: window.minX + frame.midX, y: window.maxY - frame.midY))
            check("\(tag): gota: pega o clique", rig.panel?.ignoresMouseEvents == false)
            rig.pointer(inside: false)
            d.cancel()
            try? await Task.sleep(for: .milliseconds(500))
            check("\(tag): o ✕ cancela e a ilha volta ao ponto", island.state.scene == nil)

            // The choice counts from the next dictation, and a change mid-dictation redraws in the new form.
            d.start(.wings)
            d.overlay.applyIsland(["dictation": "center"])
            try? await Task.sleep(for: .milliseconds(150))
            check("\(tag): trocar a forma no meio redesenha", d.overlay.island.style == .center
                  && island.state.shape.width == IslandLayout.shape(rig.screen, stage: .rest, activity: d.overlay.island.layout(notch: rig.screen.notch).size).width)
            d.cancel()
            try? await Task.sleep(for: .milliseconds(300))
            rig.close()
        }
        return (ok, rows)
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
            out["ouvindo, a pílula de hoje"] = await measure(seconds)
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
            out["ouvindo, \(style.rawValue)"] = await measure(seconds)
            d.cancel()
            try? await Task.sleep(for: .seconds(1))
            out["depois, parada, \(style.rawValue)"] = await measure(seconds)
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

        init(_ rig: Rig) {
            let island = rig.island, overlay = overlay, presenter = presenter
            overlay.islandOn = { MainActor.assumeIsolated { island.isShowing } }
            overlay.onIslandChange = { MainActor.assumeIsolated { presenter.update(overlay.island, island: island) } }
            // As the helper does: ✓ stops and transcribes, ✕ throws it away.
            overlay.onFinish = { [weak self] in MainActor.assumeIsolated { self?.finish() } }
            overlay.onCancel = { [weak self] in MainActor.assumeIsolated { self?.cancel() } }
        }

        func start(_ style: IslandDictationStyle) {
            overlay.applyIsland(["dictation": style.rawValue])
            overlay.set(.listening)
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
