import AppKit
import Darwin
import KiwiHelperCore
import SwiftUI

/// A ilha fora da tela (spec #1957, T2439), sem mic, sem atalho, sem diálogo e nada na tela de ninguém:
/// `kiwi-helper --island-probe <pasta> [--scenes abrir,gravacao] [--screens notch,no-notch] [--backdrops foto,claro,escuro]
/// [--appearances black,glass] [--reduce-motion] [--checks] [--cpu <s>]`.
///
/// A ilha de verdade (o `Island` e a `IslandView` do app) num painel longe de todas as telas, com uma tela inventada (a do
/// Mac, se ele tiver notch, ou a de um MacBook de 14"; e um monitor de 1920 × 1080 sem notch). Atrás dela, uma janela com
/// um fundo, uma barra de menus inventada e o notch desenhado (fora da tela não há câmera). O ponteiro é simulado: os
/// passos da cena dizem onde ele está, e a ilha o confere como confere o de verdade.
///
/// - Cenas: cada uma vira uma pasta de PNG a 30 quadros por segundo (`<pasta>/<cena>-<tela>-<fundo>-<aparência>/`), que o
///   `scripts/island-check.ts` junta em vídeo.
/// - `--checks`: os tempos do hover, o clique que passa fora da forma, o interruptor, o "Reduzir movimento" e o "Reduzir
///   transparência" (injetado, sem mexer no ajuste do Mac).
/// - `--cpu <s>`: a CPU do processo inteiro em cada cena parada, por `s` segundos.
///
/// Uma linha JSON no fim; sai com 1 se algo falhar.
@MainActor
enum IslandProbe {
    struct Options {
        var dir: String
        var scenes: [String] = []
        var screens = ["notch", "no-notch"]
        var backdrops = ["foto"]
        var appearances = ["black"]
        var reduceMotion = false
        var checks = false
        var cpu: Double = 0
    }

    static func run(_ o: Options) async -> Int32 {
        let out = URL(fileURLWithPath: o.dir, isDirectory: true)
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        HelperLocale.set("pt")
        var result: [String: Any] = ["glass": KiwiGlass.on, "osMajor": ProcessInfo.processInfo.operatingSystemVersion.majorVersion]
        var ok = true
        if o.reduceMotion { setenv("KIWI_REDUCE_MOTION", "1", 1) }
        var recorded: [[String: Any]] = []
        for scene in o.scenes {
            for screenName in o.screens {
                for appearance in o.appearances {
                    for backdrop in o.backdrops {
                        guard let steps = script(scene) else {
                            result["error"] = "cena desconhecida: \(scene)" // i18n-ok: sondagem fora da tela, a pessoa nunca vê
                            return finish(result, ok: false)
                        }
                        let rig = await Rig.open(screen(screenName), backdrop: backdrop, appearance: IslandAppearance(rawValue: appearance) ?? .black)
                        var name = "\(scene)-\(screenName)-\(backdrop)-\(appearance)"
                        if o.reduceMotion { name += "-reduce" }
                        let frames = await rig.record(steps, to: out.appendingPathComponent(name, isDirectory: true))
                        recorded.append(["name": name, "frames": frames])
                        ok = ok && frames > 0
                        rig.close()
                    }
                }
            }
        }
        if !recorded.isEmpty { result["scenes"] = recorded }
        if o.checks {
            let checks = await self.checks()
            result["checks"] = checks.rows
            ok = ok && checks.ok
        }
        if o.checks {
            // O ditado na ilha (T2440).
            let dictation = await IslandDictationProbe.checks()
            result["dictationChecks"] = dictation.rows
            ok = ok && dictation.ok
        }
        if o.cpu > 0 { result["cpu"] = await cpu(o.cpu) }
        if o.cpu > 0 { result["dictationCpu"] = await IslandDictationProbe.cpu(o.cpu) }
        if !IslandDictationProbe.failures.isEmpty {
            result["dictationFailures"] = IslandDictationProbe.failures
            ok = false
        }
        return finish(result, ok: ok)
    }

    private static func finish(_ result: [String: Any], ok: Bool) -> Int32 {
        var result = result
        result["ok"] = ok
        let data = (try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])) ?? Data("{}".utf8)
        print(String(decoding: data, as: UTF8.self))
        return ok ? 0 : 1
    }

    // MARK: - As telas inventadas

    /// A do Mac, se ele tiver notch; senão um MacBook de 14" (o notch de 189 + 4 × 32 pt). Sem notch, um monitor de 1080p.
    static func screen(_ name: String) -> IslandScreen {
        if name == "no-notch" {
            return IslandScreen(frame: CGRect(x: 0, y: 0, width: 1920, height: 1080), notch: nil, menuBar: 24)
        }
        if let s = NSScreen.screens.first(where: { $0.safeAreaInsets.top > 0 }) {
            var info = Island.info(s)
            info.frame.origin = .zero
            if info.notch != nil { return info }
        }
        return IslandScreen(frame: CGRect(x: 0, y: 0, width: 1512, height: 982), notch: CGSize(width: 193, height: 32), menuBar: 32)
    }

    // MARK: - As cenas

    struct Step {
        let at: Double
        let run: @MainActor (Rig) -> Void
    }

    /// A duração e os passos. Os valores são inventados (a data, a bateria, o tempo da gravação).
    static func script(_ scene: String) -> (Double, [Step])? {
        switch scene {
        case "abrir":
            return (4.8, [
                Step(at: 0.8) { $0.pointer(inside: true) },
                Step(at: 2.4) { $0.island.state.onPress("meeting") },
                Step(at: 2.62) { $0.island.state.onPress(nil) },
                Step(at: 3.4) { $0.pointer(inside: false) },
            ])
        case "clique":
            // O clique abre na hora, sem esperar os 0,3 s.
            return (3.2, [
                Step(at: 0.6) { $0.pointer(inside: true); $0.island.click() },
                Step(at: 2.0) { $0.pointer(inside: false) },
            ])
        case "gravacao":
            return (7.4, [
                Step(at: 0.5) { $0.recording(since: 725, paused: false) },
                Step(at: 1.8) { $0.pointer(inside: true) },
                Step(at: 2.9) { $0.island.state.onPress("pause") },
                Step(at: 3.1) { $0.island.state.onPress(nil); $0.recording(paused: true) },
                Step(at: 4.1) { $0.island.state.onPress("pause") },
                Step(at: 4.3) { $0.island.state.onPress(nil); $0.recording(paused: false) },
                Step(at: 5.2) { $0.island.state.onPress("stop") },
                Step(at: 5.42) { $0.island.state.onPress(nil); $0.stopRecording() },
            ])
        case "audio-do-mac":
            return (4.6, [
                Step(at: 0.5) { $0.island.nextIsMacAudio = true; $0.recording(since: 42, paused: true) },
                Step(at: 1.6) { $0.pointer(inside: true) },
                Step(at: 3.0) { $0.island.state.onPress("stop") },
                Step(at: 3.22) { $0.island.state.onPress(nil); $0.stopRecording() },
            ])
        default:
            // O ditado na ilha (T2440): `ditado-asas`, `ditado-gota`, `ditado-centro`.
            return IslandDictationProbe.script(scene)
        }
    }

    // MARK: - As conferências

    private static func checks() async -> (ok: Bool, rows: [[String: Any]]) {
        var rows: [[String: Any]] = []
        var ok = true
        func check(_ name: String, _ pass: Bool, _ detail: Any = "") {
            rows.append(["check": name, "ok": pass, "detail": detail])
            ok = ok && pass
        }
        let rig = await Rig.open(screen("notch"), backdrop: "escuro", appearance: .black)
        let island = rig.island

        // O repouso: só a forma pega o mouse; o resto da janela deixa passar.
        check("shows-when-on", island.isShowing)
        rig.pointer(at: CGPoint(x: rig.screen.frame.midX - 300, y: rig.screen.frame.maxY - 10))
        check("click-through-outside", rig.panel?.ignoresMouseEvents == true)
        check("rest-outside", island.stage == .rest)

        // O hover: o espiar na hora, a abertura aos 0,3 s.
        rig.pointer(inside: true)
        check("takes-click-inside", rig.panel?.ignoresMouseEvents == false)
        check("peek-at-once", island.stage == .peek, island.stage.rawValue)
        try? await Task.sleep(for: .milliseconds(200))
        check("not-open-at-0.2s", island.stage == .peek, island.stage.rawValue)
        try? await Task.sleep(for: .milliseconds(250))
        check("open-after-0.3s", island.stage == .open, island.stage.rawValue)
        check("content-shows", island.state.contentShown)

        // A forma aberta é maior: um ponto que era fora do repouso agora é dela.
        let below = CGPoint(x: rig.screen.frame.midX, y: rig.screen.frame.maxY - 120)
        rig.pointer(at: below)
        check("open-area-grows", rig.panel?.ignoresMouseEvents == false)

        // Sair: 0,1 s de espera; voltar nesse tempo não fecha.
        rig.pointer(at: CGPoint(x: rig.screen.frame.midX - 500, y: rig.screen.frame.maxY - 400))
        try? await Task.sleep(for: .milliseconds(50))
        rig.pointer(inside: true)
        try? await Task.sleep(for: .milliseconds(150))
        check("back-within-0.1s-stays", island.stage == .open, island.stage.rawValue)
        rig.pointer(at: CGPoint(x: rig.screen.frame.midX - 500, y: rig.screen.frame.maxY - 400))
        try? await Task.sleep(for: .milliseconds(400))
        check("closes-after-leaving", island.stage == .rest, island.stage.rawValue)
        check("click-through-after-close", rig.panel?.ignoresMouseEvents == true)

        // O "saiu" falso: a forma muda debaixo do ponteiro parado; a posição de verdade decide.
        rig.pointer(inside: true)
        island.click()
        try? await Task.sleep(for: .milliseconds(200))
        island.pointerMovedFalseExit()
        try? await Task.sleep(for: .milliseconds(300))
        check("false-exit-stays-open", island.stage == .open, island.stage.rawValue)
        rig.pointer(at: CGPoint(x: rig.screen.frame.midX - 500, y: rig.screen.frame.maxY - 400))
        try? await Task.sleep(for: .milliseconds(400))

        // Parada, nenhum relógio.
        check("still-no-timer", !island.hasDeadline)

        // A gravação: o hover mostra os controles dela, e os atalhos de gravar ficam apagados.
        rig.recording(since: 10, paused: false)
        try? await Task.sleep(for: .milliseconds(100))
        check("recording-in-wings", island.state.scene?.id == IslandRecordingScene.id)
        check("recording-disables-record-shortcuts", island.state.recording)
        rig.stopRecording()
        try? await Task.sleep(for: .milliseconds(1500))
        check("saved-back-to-dot", island.state.scene == nil)

        // O "Reduzir transparência": o vidro vira a preta, na hora, com a ilha aberta.
        island.apply(IslandSettings(on: true, appearance: .glass))
        let glassAtStart = island.state.appearance
        let real = ProcessInfo.processInfo.operatingSystemVersion.majorVersion
        KiwiGlass.injected = GlassRule(osMajor: real, reduceTransparency: true)
        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: NSWorkspace.shared)
        try? await Task.sleep(for: .milliseconds(300))
        check("reduce-transparency-glass-to-black", island.state.appearance == .black,
              "\(glassAtStart.rawValue) → \(island.state.appearance.rawValue)")
        KiwiGlass.injected = nil
        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: NSWorkspace.shared)
        try? await Task.sleep(for: .milliseconds(300))
        check("glass-back", island.state.appearance == (KiwiGlass.on ? .glass : .black), island.state.appearance.rawValue)

        // O "Reduzir movimento", pelo que se vê (revisão do T2439, #2569): a abertura medida nos quadros de verdade. Numa
        // linha abaixo do notch, a forma só tem a largura da aberta (ela aparece num esmaecer), nunca uma no meio. O
        // controle, com as molas, prova que a medida vê o crescer.
        // A largura aberta na linha é a do corpo, sem os ombros de cima: a que as molas alcançam no fim.
        let springs = await openingWidths(rig, reduceMotion: false)
        let open = springs.suffix(3).sorted().dropFirst().first ?? 0
        check("springs-grow-control", open > 300 && springs.contains { $0 > 40 && $0 < open - 40 }, springs.map { Int($0) })
        let reduced = await openingWidths(rig, reduceMotion: true)
        check("reduce-motion-no-growth", open > 300 && !reduced.isEmpty && reduced.allSatisfy { abs($0 - open) <= 8 }, reduced.map { Int($0) })

        // O interruptor: desligada, a ilha sai; ligada, volta.
        island.apply(IslandSettings(on: false, appearance: .black))
        check("off-hides", !island.isShowing)
        island.apply(IslandSettings(on: true, appearance: .black))
        check("on-again-shows", island.isShowing)
        rig.close()
        return (ok, rows)
    }

    /// A largura da forma, em pontos, numa linha 30 pt abaixo do notch, a cada quadro dos primeiros 0,6 s depois do clique
    /// que abre. Só os pixels quase opacos contam (a sombra fica de fora); 0 é sem forma na linha.
    private static func openingWidths(_ rig: Rig, reduceMotion: Bool) async -> [CGFloat] {
        if reduceMotion { setenv("KIWI_REDUCE_MOTION", "1", 1) } else { unsetenv("KIWI_REDUCE_MOTION") }
        rig.island.refreshAppearance()
        rig.pointer(inside: false)
        try? await Task.sleep(for: .milliseconds(700))
        guard let panel = rig.panel else { return [] }
        rig.pointer(inside: true)
        rig.island.click()
        var widths: [CGFloat] = []
        let start = Date()
        while Date().timeIntervalSince(start) < 0.6 {
            if let image = ProbeCapture.composite([panel]) {
                let px = Pixels(image)
                let scale = CGFloat(px.w) / IslandLayout.window.width
                let y = Int(((rig.screen.notch?.height ?? IslandLayout.pillActive) + IslandLayout.spill + 30) * scale)
                var first = -1, last = -1
                for x in 0..<px.w where px.data[(y * px.w + x) * 4 + 3] > 230 {
                    if first < 0 { first = x }
                    last = x
                }
                let w = first < 0 ? 0 : CGFloat(last - first + 1) / scale
                if w > 0 { widths.append(w.rounded()) }
            }
            try? await Task.sleep(for: .milliseconds(15))
        }
        rig.pointer(inside: false)
        unsetenv("KIWI_REDUCE_MOTION")
        rig.island.refreshAppearance()
        try? await Task.sleep(for: .milliseconds(700))
        return widths
    }

    // MARK: - A CPU

    private static func cpu(_ seconds: Double) async -> [String: Double] {
        var out: [String: Double] = [:]
        let scenes: [(String, String, @MainActor (Rig) -> Void)] = [
            ("repouso, com notch", "notch", { _ in }),
            ("repouso, sem notch", "no-notch", { _ in }),
            ("aberta, parada", "notch", { $0.pointer(inside: true); $0.island.click() }),
            ("gravando", "notch", { $0.recording(since: 0, paused: false) }),
        ]
        for (name, screenName, prepare) in scenes {
            let rig = await Rig.open(screen(screenName), backdrop: "escuro", appearance: .black)
            prepare(rig)
            try? await Task.sleep(for: .seconds(1.5))
            let c0 = selfCpu(), t0 = Date()
            try? await Task.sleep(for: .seconds(seconds))
            let pct = (selfCpu() - c0) / Date().timeIntervalSince(t0) * 100
            out[name] = (pct * 100).rounded() / 100
            rig.close()
            try? await Task.sleep(for: .milliseconds(300))
        }
        return out
    }

    private static func selfCpu() -> Double {
        var r = rusage()
        getrusage(RUSAGE_SELF, &r)
        return Double(r.ru_utime.tv_sec + r.ru_stime.tv_sec) + Double(r.ru_utime.tv_usec + r.ru_stime.tv_usec) / 1e6
    }
}

// MARK: - O palco

/// A ilha, a janela de fundo e o ponteiro simulado.
@MainActor
final class IslandProbeRig {
    let island = Island()
    let screen: IslandScreen
    private let back: NSWindow
    private var simulated = CGPoint(x: -1, y: -1)
    private var since: TimeInterval = 0
    private static let origin = CGPoint(x: -30_000, y: -30_000)

    var panel: NSWindow? { island.panelForProbe }

    private init(screen: IslandScreen, back: NSWindow) {
        self.screen = screen
        self.back = back
    }

    static func open(_ screen: IslandScreen, backdrop: String, appearance: IslandAppearance) async -> IslandProbeRig {
        let frame = CGRect(origin: origin, size: IslandLayout.window)
        let back = ProbePanel.make(frame: frame, opaque: true)
        let host = NSHostingView(rootView: IslandProbeBackdrop(screen: screen, backdrop: backdrop))
        host.frame = CGRect(origin: .zero, size: IslandLayout.window)
        host.sizingOptions = []
        back.contentView = host
        let rig = IslandProbeRig(screen: screen, back: back)
        let island = rig.island
        island.fixedScreen = screen
        island.fakeInfo = (date: IslandInfo.date(Date(timeIntervalSince1970: 1_796_400_000), locale: "pt", timeZone: TimeZone(identifier: "UTC")!),
                           battery: IslandBattery(percent: 82, charging: false))
        island.pointer = { [weak rig] in rig?.simulated ?? .zero }
        island.placeWindow = { window, _ in
            window.setFrame(CGRect(origin: origin, size: IslandLayout.window), display: false)
        }
        island.apply(IslandSettings(on: true, appearance: appearance))
        if let panel = island.panelForProbe {
            back.order(.below, relativeTo: panel.windowNumber)
        }
        try? await Task.sleep(for: .milliseconds(500))
        return rig
    }

    /// O ponteiro no meio da forma de agora, ou longe dela.
    func pointer(inside: Bool) {
        if inside {
            let r = IslandLayout.shapeOnScreen(island.state.shape, screen: screen)
            pointer(at: CGPoint(x: r.midX, y: r.maxY - 12))
        } else {
            pointer(at: CGPoint(x: screen.frame.midX - 480, y: screen.frame.maxY - 420))
        }
    }

    func pointer(at p: CGPoint) {
        simulated = p
        island.pointerMoved()
    }

    func recording(since seconds: TimeInterval? = nil, paused: Bool) {
        if let seconds { since = ProcessInfo.processInfo.systemUptime - seconds }
        island.meetingRecording((since: since, minePaused: paused))
    }

    func stopRecording() { island.meetingRecording(nil) }

    /// Grava a cena a 30 quadros por segundo, em PNG.
    func record(_ steps: (Double, [IslandProbe.Step]), to dir: URL) async -> Int {
        try? FileManager.default.removeItem(at: dir)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let (duration, list) = steps
        var pending = list.sorted { $0.at < $1.at }
        let start = ProcessInfo.processInfo.systemUptime
        var n = 0
        let queue = DispatchQueue(label: "island.probe.png")
        let group = DispatchGroup()
        while true {
            let t = ProcessInfo.processInfo.systemUptime - start
            if t > duration { break }
            while let first = pending.first, first.at <= t {
                pending.removeFirst()
                first.run(self)
            }
            guard let panel, let image = ProbeCapture.composite([panel, back]) else { break }
            let url = dir.appendingPathComponent(String(format: "%04d.png", n))
            group.enter()
            queue.async {
                let rep = NSBitmapImageRep(cgImage: image)
                try? rep.representation(using: .png, properties: [:])?.write(to: url)
                group.leave()
            }
            n += 1
            let next = start + Double(n) / 30
            let wait = next - ProcessInfo.processInfo.systemUptime
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
        }
        await withCheckedContinuation { c in group.notify(queue: .main) { c.resume() } }
        return n
    }

    func close() {
        island.apply(IslandSettings(on: false, appearance: .black))
        back.orderOut(nil)
        back.contentView = nil
    }
}

typealias Rig = IslandProbeRig

/// O fundo de uma cena: a foto do próprio macOS (ou um cinza), uma barra de menus inventada e, com notch, o notch desenhado
/// (fora da tela não há câmera). Nada de quem usa o Mac.
private struct IslandProbeBackdrop: View {
    let screen: IslandScreen
    let backdrop: String

    var body: some View {
        let dark = backdrop != "claro"
        let bar = screen.menuBar
        ZStack(alignment: .top) {
            switch backdrop {
            case "claro": Color(white: 0.93)
            case "escuro": Color(white: 0.11)
            default:
                Image(nsImage: ProbeSurface.photo).resizable().aspectRatio(contentMode: .fill)
                    .frame(width: IslandLayout.window.width, height: IslandLayout.window.height).clipped()
            }
            // A janela começa 4 pt acima do alto da tela.
            VStack(spacing: 0) {
                Color.clear.frame(height: IslandLayout.spill)
                HStack(spacing: 18) {
                    Text("Ver").fontWeight(.semibold) // i18n-ok: barra de menus inventada da sondagem
                    Text("Janela") // i18n-ok: barra de menus inventada da sondagem
                    Text("Ajuda") // i18n-ok: barra de menus inventada da sondagem
                    Spacer()
                    Image(systemName: "wifi")
                    Image(systemName: "magnifyingglass")
                    Text("10:30") // i18n-ok: relógio inventado da sondagem
                }
                .font(.system(size: 13))
                .foregroundStyle(dark ? .white : .black)
                .padding(.horizontal, 16)
                .frame(height: bar)
                .background(.ultraThinMaterial)
                .environment(\.colorScheme, dark ? .dark : .light)
                Spacer()
            }
            if let n = screen.notch {
                // O notch desenhado: os cantos de baixo arredondados, encostado no alto da tela.
                UnevenRoundedRectangle(bottomLeadingRadius: 10, bottomTrailingRadius: 10)
                    .fill(.black)
                    .frame(width: n.width - 4, height: n.height + IslandLayout.spill)
            }
        }
        .frame(width: IslandLayout.window.width, height: IslandLayout.window.height)
        .clipped()
    }
}
