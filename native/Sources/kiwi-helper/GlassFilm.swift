import AppKit
import KiwiHelperCore
import SwiftUI

/// O filme do vidro líquido (spec #1942, fase 2, T3021): `kiwi-helper --glass-probe <pasta> --film reuniao|cartao
/// [--reduce-motion]`. A view de verdade do app (o `MeetingView` ou o `LearnView`), numa janela fora de todas as telas,
/// com uma janela de fundo logo atrás, percorre a cena num roteiro de tempo, e cada quadro vira um PNG em
/// `<pasta>/<cena>[-reduzir]-<fundo>/`. Quem junta os quadros num vídeo é o `ffmpeg`, fora daqui.
///
/// - Os toques são cliques mandados direto à janela (`sendEvent`), sem mexer no cursor nem no foco: a janela nunca
///   vira a principal. Nada de mic, de diálogo, nem de colagem; as respostas dos botões não vão a lugar nenhum.
/// - **Nada na tela de ninguém:** antes de mostrar cada janela e antes de cada quadro, ela tem de estar fora de todas
///   as telas. Se uma escapa, a janela some na hora, nada mais é mostrado, e a sonda sai com 1 (`escapou`).
/// - `--reduce-motion`: o "Reduzir movimento" injetado (`LiquidMotion.reduceInjected`), sem mexer no ajuste do Mac.
@MainActor
enum GlassFilm {
    enum Scene: String, CaseIterable { case reuniao, cartao }

    /// Quadros por segundo.
    static let fps = 30.0
    /// O canto de onde partem as janelas, longe de qualquer tela.
    static let origin = CGPoint(x: -30_000, y: -30_000)

    static func run(_ scene: Scene, reduceMotion: Bool, into out: URL) async -> [String: Any] {
        LiquidMotion.reduceInjected = reduceMotion
        defer { LiquidMotion.reduceInjected = false }
        var result: [String: Any] = ["cena": scene.rawValue, "reduzirMovimento": reduceMotion]
        var ok = true
        var takes: [[String: Any]] = []
        for backdrop in GlassProbe.Backdrop.allCases {
            let name = "\(scene.rawValue)\(reduceMotion ? "-reduzir" : "")-\(backdrop.rawValue)"
            let dir = out.appendingPathComponent(name, isDirectory: true)
            try? FileManager.default.removeItem(at: dir)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var take: [String: Any] = ["fundo": backdrop.rawValue, "pasta": dir.path]
            switch await film(scene, backdrop: backdrop, into: dir) {
            case let .done(frames):
                take["quadros"] = frames
                take["ok"] = frames > 0
                if frames == 0 { ok = false }
            case let .escaped(window):
                take["ok"] = false
                take["escapou"] = window
                ok = false
            }
            takes.append(take)
            if take["escapou"] != nil { break }
        }
        result["takes"] = takes
        result["ok"] = ok
        return result
    }

    enum Outcome { case done(Int), escaped(String) }

    /// Uma janela da sonda que nunca vira a principal e aceita o primeiro clique.
    final class FilmPanel: NSPanel {
        override var canBecomeKey: Bool { false }
        override var canBecomeMain: Bool { false }
        override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
    }

    private final class FilmHost<Content: View>: NSHostingView<Content> {
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    }

    /// A janela está fora de todas as telas.
    static func offscreen(_ frame: CGRect) -> Bool {
        ProbeWindows.offscreen(frame, screens: NSScreen.screens.map(\.frame))
    }

    /// Uma janela fora da tela, ainda escondida: ela só se mostra depois de conferida (`show`).
    private static func window(_ frame: CGRect, opaque: Bool, appearance: NSAppearance?) -> FilmPanel {
        let w = FilmPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        w.isOpaque = opaque
        w.backgroundColor = opaque ? .black : .clear
        w.hasShadow = false
        w.level = .floating
        w.isReleasedWhenClosed = false
        w.animationBehavior = .none
        w.appearance = appearance
        return w
    }

    /// Mostra as janelas só se todas estão fora das telas. Senão, nenhuma aparece.
    private static func show(_ windows: [NSWindow]) -> String? {
        if let out = windows.first(where: { !offscreen($0.frame) }) { return "\(out.frame)" }
        windows.forEach { $0.orderFrontRegardless() }
        return nil
    }

    private static func film(_ scene: Scene, backdrop: GlassProbe.Backdrop, into dir: URL) async -> Outcome {
        let appearance = NSAppearance(named: backdrop == .escuro ? .darkAqua : .aqua)
        // A reunião na janela do app, com o espaço da faixa e do ícone dos lados (`MeetingWindow`).
        let size = scene == .reuniao ? MeetingWindow.size : LearnView.panelSize
        let frame = CGRect(origin: origin, size: size)
        let front = window(frame, opaque: false, appearance: appearance)
        let back = window(frame, opaque: true, appearance: appearance)
        let backView = NSImageView()
        backView.imageScaling = .scaleAxesIndependently
        backView.image = backdrop == .foto ? ProbeSurface.photo : GlassFilm.flat(backdrop == .escuro ? GlassProbe.Backdrop.darkGray : GlassProbe.Backdrop.lightGray)
        back.contentView = backView
        defer {
            front.orderOut(nil)
            back.orderOut(nil)
        }

        // A cena: o estado da view de verdade e os passos no tempo.
        var steps: [(t: Double, run: () -> Void)] = []
        switch scene {
        case .reuniao:
            let state = MeetingViewState()
            state.still = false
            front.contentView = host(MeetingWindowView(state: state), size)
            steps = meetingSteps(state, front)
        case .cartao:
            let state = LearnViewState()
            front.contentView = host(LearnView(state: state), size)
            steps = cardSteps(state, front)
        }
        if let escaped = show([back, front]) { return .escaped(escaped) }
        back.order(.below, relativeTo: front.windowNumber)
        try? await Task.sleep(for: .milliseconds(400))

        let length = (steps.map(\.t).max() ?? 0) + 1.2
        let start = Date()
        var next = 0
        var frames = 0
        steps.sort { $0.t < $1.t }
        while true {
            let t = Date().timeIntervalSince(start)
            if t > length { break }
            while next < steps.count, steps[next].t <= t {
                steps[next].run()
                next += 1
            }
            if !offscreen(front.frame) || !offscreen(back.frame) {
                front.orderOut(nil)
                back.orderOut(nil)
                return .escaped("\(front.frame)")
            }
            if let img = ProbeCapture.composite([front, back]) {
                let url = dir.appendingPathComponent(String(format: "%04d.png", frames))
                if let png = NSBitmapImageRep(cgImage: img).representation(using: .png, properties: [:]) {
                    try? png.write(to: url)
                    frames += 1
                }
            }
            let due = start.addingTimeInterval(Double(frames) / fps)
            let wait = due.timeIntervalSinceNow
            if wait > 0 { try? await Task.sleep(for: .milliseconds(Int(wait * 1000))) } else { await Task.yield() }
        }
        return .done(frames)
    }

    private static func host<V: View>(_ view: V, _ size: CGSize) -> NSView {
        let hosting = FilmHost(rootView: view)
        hosting.frame = CGRect(origin: .zero, size: size)
        hosting.sizingOptions = []
        return hosting
    }

    /// Um clique no ponto (nas coordenadas da view, a origem no topo à esquerda, `dx` pontos para dentro da janela):
    /// aperta em `t` e solta 0,15 s depois.
    private static func tap(_ window: NSWindow, at t: Double, dx: CGFloat = 0, _ point: @escaping () -> CGPoint?) -> [(t: Double, run: () -> Void)] {
        final class Spot { var p: CGPoint? }
        let spot = Spot()
        func send(_ type: NSEvent.EventType) {
            guard let p = spot.p else { return }
            let location = CGPoint(x: p.x + dx, y: window.frame.height - p.y)
            guard let event = NSEvent.mouseEvent(
                with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0
            ) else { return }
            window.sendEvent(event)
        }
        return [
            (t, { spot.p = point(); send(.leftMouseDown) }),
            (t + 0.15, { send(.leftMouseUp) }),
        ]
    }

    /// A reunião, como no T2030: o convite sai de uma gota, "Gravar" escorre para a pílula, a faixa do hover,
    /// minimizar e expandir, pausar e retomar o mic, e o ✓ que fecha num ✓ verde.
    private static func meetingSteps(_ state: MeetingViewState, _ w: NSWindow) -> [(t: Double, run: () -> Void)] {
        let app = MeetingApp(bundleId: "com.exemplo.reuniao", name: "Exemplo Meet") // i18n-ok: sonda fora da tela, texto inventado que a pessoa nunca vê
        let c = { state.contentFrame }
        var steps: [(t: Double, run: () -> Void)] = [
            (0.3, { state.panel = .suggest(app) }),
            (0.35, { state.visible = true }),
            (1.75, { state.panel = .recording(app: app, since: 0, minePaused: false) }),
            (2.9, { state.chrome.hover = true }),
            (4.0, { state.chrome.minimize(); state.chrome.hover = false }),
            (4.7, { state.chrome.hover = true }),
            (5.65, { state.chrome.expand(); state.chrome.hover = false }),
            (6.65, { state.panel = .recording(app: app, since: 0, minePaused: true) }),
            (7.55, { state.panel = .recording(app: app, since: 0, minePaused: false) }),
            (8.55, { state.done = true; state.visible = false }),
        ]
        for (i, t) in stride(from: 1.75, through: 8.5, by: 1.0).enumerated() {
            steps.append((t, { state.elapsed = MeetingText.elapsed(Double(i)) }))
        }
        // O botão principal, o minimizar da faixa, o expandir do ícone, o mic e o ✓.
        steps += tap(w, at: 1.4, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.maxX - 10 - 22, y: $0.midY) } }
        steps += tap(w, at: 3.65, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.minX - 22, y: $0.midY) } }
        steps += tap(w, at: 5.3, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.minX - MeetingChrome.bandWidth + MeetingChrome.icon + 13, y: $0.midY) } }
        steps += tap(w, at: 6.3, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.maxX - 58, y: $0.midY) } }
        steps += tap(w, at: 7.2, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.maxX - 58, y: $0.midY) } }
        steps += tap(w, at: 8.2, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.maxX - 20, y: $0.midY) } }
        return steps
    }

    /// O cartão, como no T2030: a oferta sai de uma gota e "Adicionar" fecha num ✓ verde; depois o pedido do Serviço,
    /// com as letras entrando no campo, e "Adicionar" de novo.
    private static func cardSteps(_ state: LearnViewState, _ w: NSWindow) -> [(t: Double, run: () -> Void)] {
        let c = { state.cardFrame }
        var steps: [(t: Double, run: () -> Void)] = [
            (0.3, { state.offer = LearnOffer(from: "Cilo", to: "SILO"); state.visible = true }),
            (2.05, { state.done = true; state.visible = false }),
            (3.2, { state.done = false; state.text = ""; state.ask = LearnAsk(word: "Cilo", prefill: ""); state.visible = true }),
            (6.45, { state.done = true; state.visible = false }),
        ]
        for (i, word) in ["S", "SI", "SIL", "SILO"].enumerated() {
            steps.append((3.9 + Double(i) * 0.3, { state.text = word }))
        }
        steps += tap(w, at: 1.7) { c().map { CGPoint(x: $0.maxX - 10 - 25, y: $0.midY) } }
        steps += tap(w, at: 6.1) { c().map { CGPoint(x: $0.maxX - 10 - 25, y: $0.midY) } }
        return steps
    }

    static func flat(_ gray: UInt8) -> NSImage {
        let img = NSImage(size: NSSize(width: 8, height: 8))
        img.lockFocus()
        NSColor(white: CGFloat(gray) / 255, alpha: 1).setFill()
        NSRect(x: 0, y: 0, width: 8, height: 8).fill()
        img.unlockFocus()
        return img
    }
}
