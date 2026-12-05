import AppKit
import KiwiHelperCore
import SwiftUI

/// O filme do vidro líquido (spec #1942, fase 2, T3021): `kiwi-helper --glass-probe <pasta> --film reuniao|cartao|pilula|balao
/// [--film-reduce-motion]`. A view de verdade do app (o `MeetingView`, o `LearnView` ou a pílula do ditado; o balão é a
/// página do gato de verdade, com o `--page`, T3020), numa janela fora de todas as telas,
/// com uma janela de fundo logo atrás, percorre a cena num roteiro de tempo, e cada quadro vira um PNG em
/// `<pasta>/<cena>[-reduzir]-<fundo>/`. Quem junta os quadros num vídeo é o `ffmpeg`, fora daqui.
///
/// - Os toques são cliques mandados direto à janela (`sendEvent`), sem mexer no cursor nem no foco: a janela nunca
///   vira a principal. Nada de mic, de diálogo, nem de colagem; as respostas dos botões não vão a lugar nenhum.
/// - **Nada na tela de ninguém:** antes de mostrar cada janela e antes de cada quadro, ela tem de estar fora de todas
///   as telas. Se uma escapa, a janela some na hora, nada mais é mostrado, e a sonda sai com 1 (`escapou`).
/// - `--film-reduce-motion`: o "Reduzir movimento" injetado (`LiquidMotion.reduceInjected`), sem mexer no ajuste do Mac.
/// - **A lógica é a dos painéis** (rodada 1): o `MeetingPanel` e o `LearnPanel` de verdade, sem a janela deles
///   (`windowless`); o filme só mostra a view numa janela sua. O ✓, o minimizar, o expandir, o mic e o relógio passam
///   por eles.
/// - **O que ele confere**, além de gravar (rodada 1):
///   - o movimento, quadro a quadro (`LiquidTrace`): com o "Reduzir movimento", a moldura nunca passa da forma nova e o
///     botão não cresce; sem ele, a mola passa e o botão cresce (senão, a conferência não estaria vendo nada);
///   - o ✓ verde (`checks`): o cartão seguinte, mostrado logo depois do "Adicionar", e a pílula que fica depois do ✓
///     não saem verdes; o último cartão e a pílula que sai, sim.
@MainActor
enum GlassFilm {
    enum Scene: String, CaseIterable { case reuniao, cartao, pilula, balao }

    /// Quadros por segundo.
    static let fps = 30.0
    /// O canto de onde partem as janelas, longe de qualquer tela.
    static let origin = CGPoint(x: -30_000, y: -30_000)

    static func run(_ scene: Scene, reduceMotion: Bool, page: String? = nil, into out: URL) async -> [String: Any] {
        LiquidMotion.reduceInjected = reduceMotion
        defer { LiquidMotion.reduceInjected = false }
        var result: [String: Any] = ["cena": scene.rawValue, "reduzirMovimento": reduceMotion]
        let checked = checks()
        result["conferencias"] = checked
        var ok = checked.allSatisfy { $0["ok"] as? Bool == true }
        var takes: [[String: Any]] = []
        for backdrop in GlassProbe.Backdrop.allCases {
            let name = "\(scene.rawValue)\(reduceMotion ? "-reduzir" : "")-\(backdrop.rawValue)"
            let dir = out.appendingPathComponent(name, isDirectory: true)
            try? FileManager.default.removeItem(at: dir)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var take: [String: Any] = ["fundo": backdrop.rawValue, "pasta": dir.path]
            // O movimento, quadro a quadro.
            var trace = MotionTrace()
            var outlines = 0
            var press: CGFloat = 1
            LiquidTrace.aim = { _, rect, animated in trace.aim(rect, animated: animated) }
            LiquidTrace.outline = { _, rect in
                trace.sample(rect)
                outlines += 1
            }
            LiquidTrace.press = { press = max(press, $0) }
            var checks: [String: Bool] = [:]
            let outcome = await film(scene, backdrop: backdrop, page: page, checks: &checks, into: dir)
            LiquidTrace.aim = nil
            LiquidTrace.outline = nil
            LiquidTrace.press = nil
            switch outcome {
            case let .done(frames):
                take["quadros"] = frames
                if scene == .reuniao || scene == .cartao {
                    let passed = (trace.overshoot * 10).rounded() / 10
                    let grew = (press * 1000).rounded() / 1000
                    take["movimento"] = ["passou": passed, "toque": grew, "molduras": outlines]
                    // Com o Reduzir, nada passa da forma nem cresce; sem ele, a mola passa e o toque cresce.
                    let motion = reduceMotion ? passed <= 0.5 && grew <= 1.001 : passed > 1 && grew > 1.05
                    take["ok"] = frames > 0 && outlines > 0 && motion
                } else {
                    // A pílula e o balão (T3020): a largura da peça nos PNGs e, no balão, o clique no gato que fecha.
                    if !checks.isEmpty { take["confere"] = checks }
                    take["ok"] = frames > 0 && !checks.values.contains(false)
                }
                if take["ok"] as? Bool != true { ok = false }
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

    private static func film(_ scene: Scene, backdrop: GlassProbe.Backdrop, page: String?, checks: inout [String: Bool], into dir: URL) async -> Outcome {
        let appearance = NSAppearance(named: backdrop == .escuro ? .darkAqua : .aqua)
        // O balão (T3020): a janela é a do próprio overlay do gato, com a página de verdade.
        var bubble: CatOverlay?
        if scene == .balao {
            guard let page, let overlay = await catOverlay(page: page, appearance: appearance) else { return .done(0) }
            // A janela do gato fora da tela, antes de qualquer coisa à vista; senão, nada aparece e a sonda sai com 1.
            if let p = overlay.probePanel, !offscreen(p.frame) {
                overlay.unload()
                return .escaped("\(p.frame)")
            }
            bubble = overlay
        }
        defer { bubble?.unload() }
        // A reunião na janela do app, com o espaço da faixa e do ícone dos lados (`MeetingWindow`).
        let size: CGSize = switch scene {
        case .reuniao: MeetingWindow.size
        case .cartao: LearnView.panelSize
        case .pilula: Overlay.panelSize
        case .balao: bubble?.probePanel?.frame.size ?? .zero
        }
        let frame = CGRect(origin: bubble?.probePanel?.frame.origin ?? origin, size: size)
        let front: NSWindow = bubble?.probePanel ?? window(frame, opaque: false, appearance: appearance)
        let back = window(frame, opaque: true, appearance: appearance)
        let backView = NSImageView()
        backView.imageScaling = .scaleAxesIndependently
        backView.image = backdrop == .foto ? ProbeSurface.photo : GlassFilm.flat(backdrop == .escuro ? GlassProbe.Backdrop.darkGray : GlassProbe.Backdrop.lightGray)
        back.contentView = backView
        defer {
            front.orderOut(nil)
            back.orderOut(nil)
        }

        // A cena: o painel de verdade, sem a janela dele, e os passos no tempo.
        var steps: [(t: Double, run: () -> Void)] = []
        var end: () -> Void = {}
        switch scene {
        case .reuniao:
            let panel = meetingPanel()
            front.contentView = host(MeetingWindowView(state: panel.viewState), size)
            steps = meetingSteps(panel, front)
            end = { panel.show(.hidden) }
        case .cartao:
            let panel = learnPanel()
            front.contentView = host(LearnView(state: panel.viewState), size)
            steps = cardSteps(panel, front)
            end = { panel.show(nil) }
        case .pilula:
            let state = OverlayViewState()
            front.contentView = host(OverlayView(state: state), size)
            steps = pillSteps(state, front)
        case .balao:
            guard let bubble else { return .done(0) }
            steps = bubbleSteps(bubble)
        }
        defer { end() }
        if let escaped = show([back, front]) { return .escaped(escaped) }
        back.order(.below, relativeTo: front.windowNumber)
        try? await Task.sleep(for: .milliseconds(400))
        // O fundo já desenhado antes de o relógio começar: duas capturas iguais em seguida, até 2 s. A foto às vezes
        // chegava uns quadros depois, e o começo do take dava um salto que não é do app (T3694).
        var previous: Data?
        for _ in 0..<40 {
            guard let img = ProbeCapture.composite([front, back]), let data = img.dataProvider?.data as Data? else { break }
            if data == previous { break }
            previous = data
            try? await Task.sleep(for: .milliseconds(50))
        }

        let length = (steps.map(\.t).max() ?? 0) + 1.2
        // O caminho de entrada e de saída (T3020): a largura da peça em cada quadro, contra o primeiro (só o fundo).
        let windows = motionWindows(scene)
        // Medido depois, dos PNGs: medir no laço atrasa a captura (o balão caía para ~7 quadros por segundo).
        var measured: [(window: Int, t: Double, frame: Int)] = []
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
                if let w = windows.firstIndex(where: { $0.contains(t) }) { measured.append((w, t, frames)) }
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
        // Só nos fundos lisos: na foto, o vidro sobre as cores não se separa do fundo, e a largura não se lê (a foto
        // passou com a gota no Reduzir movimento). A foto fica para os vídeos.
        if !windows.isEmpty, backdrop != .foto, let base = png(dir, 0) {
            var widths: [[Int]] = Array(repeating: [], count: windows.count)
            var times: [[Int]] = Array(repeating: [], count: windows.count)
            for m in measured {
                guard let img = png(dir, m.frame) else { continue }
                widths[m.window].append(changedWidth(img, base, upTo: scene == .balao ? 0.62 : 1))
                times[m.window].append(Int((m.t * 1000).rounded()))
            }
            // Reduzir movimento: só esmaece, no tamanho; sem ele, a peça passa pelas larguras pequenas da gota.
            checks["movimento"] = widths.allSatisfy { LiquidDrop.widthsFit($0, reduceMotion: LiquidMotion.reduceInjected) }
            FileHandle.standardError.write(Data("glass-film: larguras \(widths)\nglass-film: ms \(times)\n".utf8))
        }
        if let bubble {
            // O clique no gato mandou fechar (`{closed: true}`), como o × fazia (harry #3014, lead #3126).
            checks["cliqueNoGatoFecha"] = bubbleClosed
            bubbleClosed = false
        }
        return .done(frames)
    }

    /// As janelas de tempo das entradas e saídas de cada cena (T3020), para medir a largura da peça quadro a quadro.
    /// A reunião e o cartão (T3021) não medem.
    private static func motionWindows(_ scene: Scene) -> [ClosedRange<Double>] {
        switch scene {
        case .pilula: [0.25...1.3, 4.85...5.8, 5.85...6.8, 9.35...10.6]
        case .balao: [0.45...2.1, 4.75...5.85, 5.86...7.35, 7.36...8.6]
        case .reuniao, .cartao: []
        }
    }

    private static func png(_ dir: URL, _ frame: Int) -> CGImage? {
        let url = dir.appendingPathComponent(String(format: "%04d.png", frame))
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        return CGImageSourceCreateImageAtIndex(source, 0, nil)
    }

    /// A largura, em pixels, do que mudou contra o fundo (`base`), até `upTo` da largura (o balão para antes do gato,
    /// que se mexe sozinho).
    static func changedWidth(_ image: CGImage, _ base: CGImage, upTo: CGFloat) -> Int {
        guard image.width == base.width, image.height == base.height, let a = rgba(image), let b = rgba(base) else { return 0 }
        let w = image.width, h = image.height, limit = Int(CGFloat(w) * upTo)
        var minX = Int.max, maxX = -1
        for y in stride(from: 0, to: h, by: 2) {
            for x in 0..<limit {
                let i = (y * w + x) * 4
                let d = abs(Int(a[i]) - Int(b[i])) + abs(Int(a[i + 1]) - Int(b[i + 1])) + abs(Int(a[i + 2]) - Int(b[i + 2]))
                if d > 30 { minX = min(minX, x); maxX = max(maxX, x) }
            }
        }
        return maxX < 0 ? 0 : maxX - minX + 1
    }

    private static func rgba(_ image: CGImage) -> [UInt8]? {
        var data = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let ok = data.withUnsafeMutableBytes { raw -> Bool in
            guard let ctx = CGContext(data: raw.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8,
                                      bytesPerRow: image.width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
            return true
        }
        return ok ? data : nil
    }

    /// O helper recebeu o `{closed: true}` da página no filme do balão.
    private static var bubbleClosed = false

    /// A página do gato de verdade, carregada e pronta, com a janela fora da tela (como o `--glass-probe` faz).
    private static func catOverlay(page: String, appearance: NSAppearance?) async -> CatOverlay? {
        let overlay = CatOverlay()
        overlay.log = { FileHandle.standardError.write(Data("glass-film: \($0)\n".utf8)) }
        if let error = overlay.load(dir: page) {
            FileHandle.standardError.write(Data("glass-film: a página do gato: \(error)\n".utf8)) // i18n-ok: sonda fora da tela, texto que a pessoa nunca vê
            return nil
        }
        for _ in 0..<200 {
            if (try? await overlay.evaluate("return window.kiwiCatReady === true")) as? Bool == true {
                guard let window = overlay.probePanel else { return nil }
                window.appearance = appearance
                return overlay
            }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return nil
    }

    /// A pílula do ditado (T3020, harry #2995): sai de uma gota, as ondas, o toque no ✕ e no ✓, fecha nas reticências e
    /// no ✓ verde, e volta à gota. Depois, o texto ao vivo (desligado de fábrica, #3093) como a peça de cima.
    private static func pillSteps(_ state: OverlayViewState, _ w: NSWindow) -> [(t: Double, run: () -> Void)] {
        var model = OverlayModel()
        model.set(.listening, at: 0)
        let f = { state.pillFrame }
        var steps: [(t: Double, run: () -> Void)] = [
            (0.3, { state.phase = .listening; state.visible = true }),
            (3.0, { state.phase = .processing }),
            (3.9, { state.phase = .done }),
            (4.9, { state.visible = false }),
            (5.9, { state.phase = .listening; state.live = nil; state.visible = true }),
            (6.9, { state.live = "Vamos passar a reunião" }), // i18n-ok: sonda fora da tela, texto inventado que a pessoa nunca vê
            (7.4, { state.live = "Vamos passar a reunião para quinta" }), // i18n-ok: sonda fora da tela, texto inventado que a pessoa nunca vê
            (8.4, { state.phase = .done; state.live = nil }),
            (9.4, { state.visible = false }),
        ]
        // As ondas, 20 vezes por segundo, enquanto ouve.
        let levels: [Float] = [0.1, 0.5, 0.3, 0.8, 0.6, 1, 0.4, 0.7, 0.2, 0.9]
        for (i, t) in stride(from: 0.3, through: 8.3, by: 0.05).enumerated() {
            let level = levels[i % levels.count]
            steps.append((t, { model.push(level: level); state.bars = model.bars }))
        }
        // O toque: o ✕ e o ✓ apertados (as ações não vão a lugar nenhum).
        steps += tap(w, at: 1.4) { f().map { CGPoint(x: $0.minX + 6 + 14, y: $0.midY) } }
        steps += tap(w, at: 2.3) { f().map { CGPoint(x: $0.maxX - 6 - 14, y: $0.midY) } }
        return steps
    }

    /// O balão do Kiwi (T3020, lead #3214): o vidro nasce da gota na ponta do bico, com o bico junto, o "Ver mais" e o
    /// "Ver menos", o mouse sai e o balão volta à gota, o mouse volta, e o clique no gato fecha tudo.
    private static func bubbleSteps(_ overlay: CatOverlay) -> [(t: Double, run: () -> Void)] {
        let text = CatOverlayBubble.script(text: "Li as três receitas da pasta Cozinha. A do bolo de laranja leva 3 ovos e vai ao forno por 40 minutos, e a de pão de queijo pede polvilho azedo, queijo meia cura e leite morno. Quer que eu monte a lista de compras para as duas?", error: false) // i18n-ok: sonda fora da tela, texto inventado que a pessoa nunca vê
        func js(_ s: String) { Task { @MainActor in _ = try? await overlay.evaluate(s) } }
        return [
            (0.0, {
                overlay.showOffscreen()
                // O `{closed: true}` da página chega ao helper: o film faz o que o app faz, o gato e o balão saem.
                overlay.onClose = {
                    bubbleClosed = true
                    js("window.kiwiOverlay.set({visible: false, bubble: null})")
                }
                js("window.kiwiOverlay.set({estado: 'pronto', visible: true, bubble: null})")
            }),
            (0.5, { js("window.kiwiOverlay.set({catHover: true, bubble: \(text)})") }),
            (2.2, { js("document.getElementById('bubble-more').click()") }),
            (3.6, { js("document.getElementById('bubble-more').click()") }),
            (4.8, { js("window.kiwiOverlay.set({catHover: false})") }),
            (5.9, { js("window.kiwiOverlay.set({catHover: true})") }),
            // O clique no gato, com o mouse nele (o helper só deixa o clique chegar assim).
            (7.4, { js("document.getElementById('cat').click()") }),
        ]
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

    /// O painel da reunião de verdade, sem janela, e sem ler nem gravar o lugar guardado.
    private static func meetingPanel() -> MeetingPanel {
        let panel = MeetingPanel()
        panel.windowless = true
        panel.loadSpot = { nil }
        panel.saveSpot = { _ in }
        panel.viewState.still = false
        return panel
    }

    /// O cartão do dicionário de verdade, sem janela.
    private static func learnPanel() -> LearnPanel {
        let panel = LearnPanel()
        panel.windowless = true
        return panel
    }

    private static let app = MeetingApp(bundleId: "com.exemplo.reuniao", name: "Exemplo Meet") // i18n-ok: sonda fora da tela, texto inventado que a pessoa nunca vê

    /// A reunião, como no T2030: o convite sai de uma gota, "Gravar" escorre para a pílula, a faixa do hover,
    /// minimizar e expandir, pausar e retomar o mic, e o ✓ que fecha num ✓ verde. O "Gravar" não grava nada: a pílula
    /// chega quando a gravação "começa", 0,2 s depois; o mic e o ✓ voltam ao painel como o detector faria.
    private static func meetingSteps(_ panel: MeetingPanel, _ w: NSWindow) -> [(t: Double, run: () -> Void)] {
        let state = panel.viewState
        final class Meeting { var since: TimeInterval = 0; var paused = false }
        let meeting = Meeting()
        func recording() -> MeetingDetector.Panel { .recording(app: app, since: meeting.since, minePaused: meeting.paused) }
        panel.onTogglePause = {
            meeting.paused.toggle()
            panel.show(recording())
        }
        panel.onStop = { panel.show(.hidden) }
        let c = { state.contentFrame }
        var steps: [(t: Double, run: () -> Void)] = [
            (0.3, { panel.show(.suggest(app)) }),
            (1.75, {
                meeting.since = ProcessInfo.processInfo.systemUptime
                panel.show(recording())
            }),
            (2.9, { state.chrome.hover = true }),
            (4.2, { state.chrome.hover = false }),
            (4.7, { state.chrome.hover = true }),
            (5.85, { state.chrome.hover = false }),
        ]
        // O botão principal, o minimizar da faixa, o expandir do ícone, o mic duas vezes e o ✓.
        steps += tap(w, at: 1.4, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.maxX - 10 - 22, y: $0.midY) } }
        steps += tap(w, at: 3.65, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.minX - 22, y: $0.midY) } }
        steps += tap(w, at: 5.3, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.minX - MeetingChrome.bandWidth + MeetingChrome.icon + 13, y: $0.midY) } }
        steps += tap(w, at: 6.3, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.maxX - 58, y: $0.midY) } }
        steps += tap(w, at: 7.2, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.maxX - 58, y: $0.midY) } }
        steps += tap(w, at: 8.2, dx: MeetingWindow.side) { c().map { CGPoint(x: $0.maxX - 20, y: $0.midY) } }
        return steps
    }

    /// O cartão, como no T2030: a oferta sai de uma gota e "Adicionar" fecha num ✓ verde; depois o pedido do Serviço,
    /// com as letras entrando no campo, e "Adicionar" de novo. A fila está vazia: cada "Adicionar" fecha o cartão.
    private static func cardSteps(_ panel: LearnPanel, _ w: NSWindow) -> [(t: Double, run: () -> Void)] {
        let state = panel.viewState
        panel.onAnswer = { _ in panel.show(nil) }
        panel.onAsk = { _ in panel.show(nil) }
        let c = { state.cardFrame }
        var steps: [(t: Double, run: () -> Void)] = [
            (0.3, { panel.show(.offer(LearnOffer(from: "Cilo", to: "SILO"))) }),
            (3.2, { panel.show(.ask(LearnAsk(word: "Cilo", prefill: ""))) }),
        ]
        for (i, word) in ["S", "SI", "SIL", "SILO"].enumerated() {
            steps.append((3.9 + Double(i) * 0.3, { state.text = word }))
        }
        steps += tap(w, at: 1.7) { c().map { CGPoint(x: $0.maxX - 10 - 25, y: $0.midY) } }
        steps += tap(w, at: 6.1) { c().map { CGPoint(x: $0.maxX - 10 - 25, y: $0.midY) } }
        return steps
    }

    /// O ✓ verde pelos painéis de verdade (rodada 1), sem janela nem quadro: o que aparece logo depois de um ✓ ou de um
    /// "Adicionar", no mesmo painel, não sai verde; o que sai, sim.
    static func checks() -> [[String: Any]] {
        var out: [[String: Any]] = []
        func check(_ name: String, _ ok: Bool, _ detail: String) {
            out.append(["nome": name, "ok": ok, "detalhe": detail])
        }

        // O cartão: "Adicionar" com o pedido do Serviço na fila, que aparece no mesmo painel; depois, o último.
        let learn = learnPanel()
        let card = learn.viewState
        learn.onAnswer = { _ in learn.show(.ask(LearnAsk(word: "Cilo", prefill: ""))) }
        learn.onAsk = { _ in learn.show(nil) }
        learn.show(.offer(LearnOffer(from: "Cilo", to: "SILO")))
        card.onAnswer(.add)
        check("cartao-seguinte-sem-verde", card.visible && card.ask != nil && !card.done,
              "visível \(card.visible), pedido \(card.ask != nil), verde \(card.done)") // i18n-ok: sonda fora da tela, saída de diagnóstico que a pessoa nunca vê
        card.onAsk(.add("SILO"))
        check("cartao-ultimo-verde", !card.visible && card.done, "visível \(card.visible), verde \(card.done)") // i18n-ok: sonda fora da tela, saída de diagnóstico que a pessoa nunca vê

        // A reunião: o ✓ com a pílula que fica (o parar que falhou) e o ✓ que fecha.
        let meeting = meetingPanel()
        let pill = meeting.viewState
        let recording = MeetingDetector.Panel.recording(app: app, since: ProcessInfo.processInfo.systemUptime, minePaused: false)
        meeting.onStop = { meeting.show(recording) }
        meeting.show(recording)
        pill.onStop()
        check("reuniao-pilula-fica-sem-verde", pill.visible && !pill.done, "visível \(pill.visible), verde \(pill.done)") // i18n-ok: sonda fora da tela, saída de diagnóstico que a pessoa nunca vê
        meeting.onStop = { meeting.show(.hidden) }
        pill.onStop()
        check("reuniao-fim-verde", !pill.visible && pill.done, "visível \(pill.visible), verde \(pill.done)") // i18n-ok: sonda fora da tela, saída de diagnóstico que a pessoa nunca vê
        return out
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
