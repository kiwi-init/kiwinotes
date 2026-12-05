import AppKit
import Darwin
import KiwiHelperCore
import SwiftUI

/// A prova do vidro ligado e desligado (spec #33, T1298), sem mic, sem atalho, sem diálogo e nada na tela de ninguém:
/// `kiwi-helper --glass-probe <pasta> --page <dist/catoverlay> [--shots] [--cpu <s>]`.
///
/// As superfícies de verdade (a pílula, o cartão do dicionário e o do Serviço, o painel da reunião e o balão do gato com
/// a página de verdade) em janelas fora de todas as telas, com uma janela de fundo logo atrás. Os prints são das duas janelas
/// juntas (só janelas do próprio processo: sem a permissão de Gravação de Tela).
///
/// `--shots`: em cada tema, as superfícies com o vidro; depois o "Reduzir transparência" ligado **com elas abertas**
/// (a regra injetada no `KiwiGlass` e o aviso de verdade do `NSWorkspace`, sem mexer no ajuste do Mac); de novo
/// desligado; e, abertas do zero, como no macOS 25. Em cada uma, sobre um fundo claro e um escuro, quanto o fundo passa
/// pela superfície (a transparência: o quanto o pixel muda de um fundo para o outro, sobre o quanto o fundo mudou).
/// Sem o vidro, a superfície é a de hoje: nada passa do 0,94 da pílula de hoje. O balão também confere que a página
/// saiu do vidro (`data-glass`) e que o vidro nativo sumiu. Uma linha JSON no fim; sai com 1 se algo falhar.
///
/// `--opens <n>` (T1965): a 1ª abertura do balão, `n` vezes, cada uma do zero (um `CatOverlay` novo, a página de
/// verdade), sem forçar o vidro: como no app, que carrega a página e só depois a mostra. Enquanto ela carrega, a língua e
/// a cor mudam. Cada abertura tem de sair com a página e o vidro nativo no vidro, e com a língua e a cor novas. A falha é intermitente (o `set({glass})` antes de a página existir), por isso várias.
///
/// `--film reuniao|cartao [--film-reduce-motion]` (T3021): a cena do vidro líquido quadro a quadro, nos três fundos
/// (`GlassFilm`). Sai com 1 se uma janela escapa para alguma tela.
///
/// `--cpu <s>`: a CPU do helper (o processo todo) e a da página do gato (o `WebContent` dela), com o vidro da regra de
/// agora (`KIWI_GLASS=off` desliga): cada cena por `s` segundos. Quem roda repete e tira a mediana.
@MainActor
enum GlassProbe {
    struct Options {
        var dir: String
        var page: String?
        var shots = false
        var cpu: Double = 0
        var opens = 0
        /// `--film` (T3021): a cena filmada quadro a quadro (`GlassFilm`), e `--film-reduce-motion` com o "Reduzir movimento".
        var film: GlassFilm.Scene?
        var reduceMotion = false
    }

    static func run(_ o: Options) async -> Int32 {
        let out = URL(fileURLWithPath: o.dir, isDirectory: true)
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        var result: [String: Any] = ["glassAtStart": KiwiGlass.on, "osMajor": ProcessInfo.processInfo.operatingSystemVersion.majorVersion]
        var ok = true
        if o.shots {
            if !KiwiGlass.on {
                result["shots"] = "pulado: o vidro já está desligado neste Mac (macOS < 26, Reduzir transparência ou KIWI_GLASS=off)" // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
                ok = false
            } else {
                var rows: [[String: Any]] = []
                ok = await shots(o, out, &rows) && ok
                result["shots"] = rows
            }
        }
        if o.opens > 0 {
            if !KiwiGlass.on {
                result["opens"] = "pulado: o vidro já está desligado neste Mac (macOS < 26, Reduzir transparência ou KIWI_GLASS=off)" // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
                ok = false
            } else {
                let (rows, passed) = await opens(o)
                result["opens"] = rows
                ok = passed && ok
            }
        }
        if let scene = o.film {
            if !KiwiGlass.on {
                result["film"] = "pulado: o vidro já está desligado neste Mac (macOS < 26, Reduzir transparência ou KIWI_GLASS=off)" // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
                ok = false
            } else {
                let film = await GlassFilm.run(scene, reduceMotion: o.reduceMotion, page: o.page, into: out)
                result["film"] = film
                ok = (film["ok"] as? Bool ?? false) && ok
            }
        }
        if o.cpu > 0 { result["cpu"] = await cpu(o) }
        result["ok"] = ok
        let data = (try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])) ?? Data("{}".utf8)
        print(String(decoding: data, as: UTF8.self))
        return ok ? 0 : 1
    }

    // MARK: - Os prints e a transparência

    /// O fundo de cada print. A foto é um papel de parede do próprio macOS (nada de quem usa o Mac).
    enum Backdrop: String, CaseIterable { case claro, escuro, foto }

    enum Condition: String {
        case vidro, reduzirAoVivo = "reduzir-ao-vivo", voltaAoVivo = "volta-ao-vivo", macos25
        var glass: Bool { self == .vidro || self == .voltaAoVivo }
    }

    private static func shots(_ o: Options, _ out: URL, _ rows: inout [[String: Any]]) async -> Bool {
        var ok = true
        let real = ProcessInfo.processInfo.operatingSystemVersion.majorVersion
        for dark in [false, true] {
            let theme = dark ? "escuro" : "claro"
            // As superfícies abertas com o vidro, e o "Reduzir transparência" ligado e desligado com elas abertas.
            var stage = await Stage.open(page: o.page, dark: dark)
            for condition in [Condition.vidro, .reduzirAoVivo, .voltaAoVivo] {
                if condition == .reduzirAoVivo { await notice(GlassRule(osMajor: real, reduceTransparency: true)) }
                if condition == .voltaAoVivo { await notice(nil) }
                ok = await shoot(stage, condition, theme, out, &rows) && ok
            }
            stage.close()
            // Abertas do zero num macOS antes do 26.
            await notice(GlassRule(osMajor: 25, reduceTransparency: false))
            stage = await Stage.open(page: o.page, dark: dark)
            ok = await shoot(stage, .macos25, theme, out, &rows) && ok
            stage.close()
            await notice(nil)
        }
        return ok
    }

    /// A paleta que o `--opens` troca durante o carregamento: nem a padrão nem a da URL.
    static let loadingColor = "ambar-solar"

    /// `--opens`: cada abertura do zero, alternando o tema; uma linha por abertura.
    private static func opens(_ o: Options) async -> (rows: [[String: Any]], ok: Bool) {
        var rows: [[String: Any]] = []
        var ok = true
        for i in 0..<o.opens {
            let dark = i % 2 == 1
            // A cor e a língua mudam enquanto a página carrega, como quando a pessoa troca nos Ajustes: a URL leva as de
            // antes, e só o que o helper manda quando a página fica pronta as corrige (T1965).
            let before = HelperLocale.code
            let lang = before == "en" ? "pt" : "en"
            let stage = await Stage.open(page: o.page, dark: dark, only: ["balao"]) { overlay in
                HelperLocale.set(lang)
                _ = overlay.color(Self.loadingColor)
            }
            var row: [String: Any] = ["abertura": i + 1, "tema": dark ? "escuro" : "claro"]
            if let cat = stage.cat {
                row.merge(await cat.surface.checks(true) ?? ["ok": false]) { a, _ in a }
                let page = (try? await cat.overlay.evaluate("return [window.kiwiOverlayStats.lang, window.kiwiOverlayStats.cor]")) as? [String]
                row["lingua"] = page?.first ?? NSNull()
                row["cor"] = page?.last ?? NSNull()
                if page != [lang, Self.loadingColor] { row["ok"] = false }
            } else {
                row["ok"] = false
                row["erro"] = "a página do gato não ficou pronta" // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
            }
            if row["ok"] as? Bool != true { ok = false }
            rows.append(row)
            stage.close()
            HelperLocale.set(before)
        }
        return (rows, ok)
    }

    /// A regra injetada (ou a do Mac, com `nil`) e o aviso de verdade do `NSWorkspace`, como quando a pessoa mexe no
    /// "Reduzir transparência".
    private static func notice(_ rule: GlassRule?) async {
        KiwiGlass.injected = rule
        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: NSWorkspace.shared)
        try? await Task.sleep(for: .milliseconds(900))
    }

    private static func shoot(_ stage: Stage, _ condition: Condition, _ theme: String, _ out: URL, _ rows: inout [[String: Any]]) async -> Bool {
        var ok = KiwiGlass.on == condition.glass
        if !ok { FileHandle.standardError.write(Data("glass-probe: \(condition.rawValue): KiwiGlass.on=\(KiwiGlass.on)\n".utf8)) }
        for surface in stage.surfaces {
            var images: [Backdrop: CGImage] = [:]
            for backdrop in Backdrop.allCases {
                surface.backdrop(backdrop)
                try? await Task.sleep(for: .milliseconds(250))
                guard let img = surface.capture() else { continue }
                images[backdrop] = img
                _ = try? writePNG(img, out.appendingPathComponent("\(surface.name)-\(theme)-\(condition.rawValue)-\(backdrop.rawValue).png"))
            }
            var row: [String: Any] = ["superficie": surface.name, "tema": theme, "condicao": condition.rawValue]
            let rect = await surface.rect()
            if let light = images[.claro], let darkImg = images[.escuro], let rect {
                let t = transparency(light, darkImg, rect: rect, pointsWide: surface.window.frame.width)
                row["transparencia"] = (t * 1000).rounded() / 1000
                // Hoje, a pílula é 0,94 opaca (0,06 do fundo passa); o vidro deixa passar bem mais.
                let fine = condition.glass ? t >= 0.12 : t <= 0.08
                row["ok"] = fine
                ok = ok && fine
            } else {
                row["ok"] = false
                row["erro"] = rect == nil ? "sem o retângulo da superfície" : "sem o print" // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
                ok = false
            }
            if let extra = await surface.checks(condition.glass) {
                row.merge(extra) { a, _ in a }
                if extra["ok"] as? Bool == false { row["ok"] = false; ok = false }
            }
            rows.append(row)
        }
        return ok
    }

    /// A mediana, no miolo da superfície, de quanto o pixel muda do fundo claro para o escuro, sobre o quanto o fundo
    /// mudou: 0 é opaco, 1 é vazio.
    private static func transparency(_ a: CGImage, _ b: CGImage, rect: CGRect, pointsWide: CGFloat) -> Double {
        let pa = Pixels(a), pb = Pixels(b)
        guard pa.w == pb.w, pa.h == pb.h else { return 1 }
        let scale = Double(pa.w) / Double(pointsWide)
        // O miolo: sem as pontas arredondadas e sem a borda.
        let inset = rect.insetBy(dx: min(rect.height / 2, 22) + 4, dy: 7)
        let r = CGRect(x: inset.minX * scale, y: inset.minY * scale, width: inset.width * scale, height: inset.height * scale)
        let span = Double(abs(Int(Backdrop.lightGray) - Int(Backdrop.darkGray)))
        var values: [Double] = []
        for y in stride(from: max(0, Int(r.minY)), to: min(pa.h, Int(r.maxY)), by: 2) {
            for x in stride(from: max(0, Int(r.minX)), to: min(pa.w, Int(r.maxX)), by: 2) {
                let i = (y * pa.w + x) * 4
                let d = (0..<3).map { abs(Int(pa.data[i + $0]) - Int(pb.data[i + $0])) }.max() ?? 0
                values.append(Double(d) / span)
            }
        }
        guard !values.isEmpty else { return 1 }
        return values.sorted()[values.count / 2]
    }

    // MARK: - A CPU

    private static func cpu(_ o: Options) async -> [String: Any] {
        var result: [String: Any] = ["glass": KiwiGlass.on]
        // Uma superfície por vez: a pílula sozinha, depois o balão sozinho (as outras paradas também gastam).
        let stage = await Stage.open(page: nil, dark: false, only: ["pilula"])
        stage.surfaces.forEach { $0.backdrop(.foto) }
        guard let pill = stage.pill else { stage.close(); return result }
        func measure(_ web: pid_t?) async -> [String: Double] {
            let h0 = selfCpu(), w0 = web.map(taskCpu) ?? 0, t0 = Date()
            try? await Task.sleep(for: .seconds(o.cpu))
            let dt = Date().timeIntervalSince(t0)
            var r = ["helper": ((selfCpu() - h0) / dt * 1000).rounded() / 10]
            if let web { r["pagina"] = ((taskCpu(web) - w0) / dt * 1000).rounded() / 10 }
            return r
        }
        // A pílula: parada (o ✓ na tela), ouvindo (as barras no ritmo do nível do mic, `AudioCapture.levelRate`), com o texto ao vivo e
        // processando (os pontinhos).
        pill.state.phase = .done
        try? await Task.sleep(for: .milliseconds(800))
        result["pilula-parada"] = await measure(nil)
        var model = OverlayModel()
        model.set(.listening, at: 0)
        pill.state.phase = .listening
        let levels: [Float] = [0.1, 0.5, 0.3, 0.8, 0.6, 1, 0.4, 0.2, 0.7]
        var tick = 0
        let timer = Timer.scheduledTimer(withTimeInterval: 1 / AudioCapture.levelRate, repeats: true) { _ in
            MainActor.assumeIsolated {
                tick += 1
                model.push(level: levels[tick % levels.count])
                pill.state.bars = model.bars
                if pill.state.live != nil, tick % 9 == 0 { pill.state.live = String(Self.liveText.prefix(10 + (tick / 9) % (Self.liveText.count - 10))) }
            }
        }
        try? await Task.sleep(for: .milliseconds(500))
        result["pilula-ouvindo"] = await measure(nil)
        pill.state.live = "Vamos"
        try? await Task.sleep(for: .milliseconds(500))
        result["pilula-texto-ao-vivo"] = await measure(nil)
        timer.invalidate()
        pill.state.live = nil
        pill.state.phase = .processing
        try? await Task.sleep(for: .milliseconds(500))
        result["pilula-processando"] = await measure(nil)
        // Como a pílula de verdade quando sai: a fase `hidden` (os pontinhos param) e a janela fora.
        pill.state.visible = false
        pill.state.phase = .hidden
        stage.close()

        // A reunião (T3021): gravando, parada (o relógio a cada segundo), e trocando sem parar entre o convite e a pílula
        // (a mola da moldura da peça única a cada troca, ~0,5 s cada).
        let meetingStage = await Stage.open(page: nil, dark: false, only: ["reuniao"])
        meetingStage.surfaces.forEach { $0.backdrop(.foto) }
        if let meeting = meetingStage.meeting {
            let app = MeetingApp(bundleId: "com.exemplo.reuniao", name: "Reunião") // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
            var seconds = 0
            let clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
                MainActor.assumeIsolated {
                    seconds += 1
                    meeting.elapsed = MeetingText.elapsed(Double(725 + seconds))
                }
            }
            try? await Task.sleep(for: .milliseconds(800))
            result["reuniao-parada"] = await measure(nil)
            var suggest = false
            let swap = Timer.scheduledTimer(withTimeInterval: 0.6, repeats: true) { _ in
                MainActor.assumeIsolated {
                    suggest.toggle()
                    meeting.panel = suggest ? .suggest(app) : .recording(app: app, since: 0, minePaused: false)
                }
            }
            try? await Task.sleep(for: .milliseconds(300))
            result["reuniao-trocando"] = await measure(nil)
            swap.invalidate()
            clock.invalidate()
        }
        meetingStage.close()

        // O cartão do dicionário (T3021): parado, e trocando sem parar entre a oferta e o pedido do Serviço (a mola da
        // moldura, que muda de altura).
        let learnStage = await Stage.open(page: nil, dark: false, only: ["dicionario"])
        learnStage.surfaces.forEach { $0.backdrop(.foto) }
        if let learn = learnStage.learn {
            try? await Task.sleep(for: .milliseconds(800))
            result["cartao-parado"] = await measure(nil)
            let swap = Timer.scheduledTimer(withTimeInterval: 0.6, repeats: true) { _ in
                MainActor.assumeIsolated {
                    learn.ask = learn.ask == nil ? LearnAsk(word: "Cilo", prefill: "SILO") : nil
                    learn.text = "SILO"
                }
            }
            try? await Task.sleep(for: .milliseconds(300))
            result["cartao-trocando"] = await measure(nil)
            swap.invalidate()
        }
        learnStage.close()

        // O balão: aberto e parado, e o "Ver mais" indo e voltando (a mola da altura, com a forma por quadro).
        let catStage = await Stage.open(page: o.page, dark: false, only: ["balao"])
        defer { catStage.close() }
        catStage.surfaces.forEach { $0.backdrop(.foto) }
        if let cat = catStage.cat {
            let web = cat.overlay.webProcess
            try? await Task.sleep(for: .milliseconds(800))
            result["balao-parado"] = await measure(web)
            _ = try? await cat.overlay.evaluate("""
                window.__moreLoop = setInterval(() => document.querySelector('#bubble-more')?.click(), 600)
                """)
            try? await Task.sleep(for: .milliseconds(300))
            result["balao-ver-mais"] = await measure(web)
            _ = try? await cat.overlay.evaluate("clearInterval(window.__moreLoop)")
            result["glassShownAtEnd"] = cat.overlay.glassShape != nil
        }
        return result
    }

    static let liveText = "e depois mandamos o rascunho para a Ana antes de sexta para ela ler com calma"

    private static func selfCpu() -> Double {
        var r = rusage()
        getrusage(RUSAGE_SELF, &r)
        return Double(r.ru_utime.tv_sec + r.ru_stime.tv_sec) + Double(r.ru_utime.tv_usec + r.ru_stime.tv_usec) / 1e6
    }

    /// O tempo de CPU de um processo nosso (o `WebContent` da página), em segundos.
    private static func taskCpu(_ pid: pid_t) -> Double {
        var info = proc_taskinfo()
        let size = Int32(MemoryLayout<proc_taskinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDTASKINFO, 0, &info, size) == size else { return 0 }
        var base = mach_timebase_info_data_t()
        mach_timebase_info(&base)
        let ticks = Double(info.pti_total_user + info.pti_total_system)
        return ticks * Double(base.numer) / Double(base.denom) / 1e9
    }

    private static func writePNG(_ image: CGImage, _ url: URL) throws {
        let rep = NSBitmapImageRep(cgImage: image)
        try rep.representation(using: .png, properties: [:])?.write(to: url)
    }
}

// MARK: - O palco: as superfícies fora da tela

/// Uma superfície no palco: a janela dela, a de fundo e como achar o retângulo dela (no topo à esquerda, em pontos).
@MainActor
final class ProbeSurface {
    let name: String
    let window: NSWindow
    let back: NSWindow
    private let backView = NSImageView()
    let rect: () async -> CGRect?
    let checks: (Bool) async -> [String: Any]?

    init(name: String, window: NSWindow, rect: @escaping () async -> CGRect?, checks: @escaping (Bool) async -> [String: Any]? = { _ in nil }) {
        self.name = name
        self.window = window
        self.rect = rect
        self.checks = checks
        back = ProbePanel.make(frame: window.frame, opaque: true)
        backView.imageScaling = .scaleAxesIndependently
        back.contentView = backView
        back.order(.below, relativeTo: window.windowNumber)
    }

    func backdrop(_ kind: GlassProbe.Backdrop) {
        backView.image = kind == .foto ? Self.photo : Self.flat(kind == .claro ? GlassProbe.Backdrop.lightGray : GlassProbe.Backdrop.darkGray)
        back.setFrame(window.frame, display: true)
        back.order(.below, relativeTo: window.windowNumber)
    }

    func capture() -> CGImage? { ProbeCapture.composite([window, back]) }

    func close() {
        back.orderOut(nil)
    }

    private static func flat(_ gray: UInt8) -> NSImage {
        let img = NSImage(size: NSSize(width: 8, height: 8))
        img.lockFocus()
        NSColor(white: CGFloat(gray) / 255, alpha: 1).setFill()
        NSRect(x: 0, y: 0, width: 8, height: 8).fill()
        img.unlockFocus()
        return img
    }

    /// Um papel de parede do próprio macOS; sem ele, um degradê.
    static let photo: NSImage = {
        let dir = URL(fileURLWithPath: "/System/Library/Desktop Pictures")
        let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
        for f in files.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) where ["heic", "jpg", "png"].contains(f.pathExtension.lowercased()) {
            if let img = NSImage(contentsOf: f) { return img }
        }
        let img = NSImage(size: NSSize(width: 400, height: 400))
        img.lockFocus()
        NSGradient(colors: [.systemTeal, .systemOrange, .systemPurple])?.draw(in: NSRect(x: 0, y: 0, width: 400, height: 400), angle: 35)
        img.unlockFocus()
        return img
    }()
}

extension GlassProbe.Backdrop {
    static let lightGray: UInt8 = 236
    static let darkGray: UInt8 = 28
}

@MainActor
final class Stage {
    var surfaces: [ProbeSurface] = []
    var pill: (state: OverlayViewState, window: NSWindow)?
    var meeting: MeetingViewState?
    var learn: LearnViewState?
    var cat: (overlay: CatOverlay, surface: ProbeSurface)?

    static func open(page: String?, dark: Bool, only: Set<String>? = nil, whileLoading: ((CatOverlay) -> Void)? = nil) async -> Stage {
        let want = { (name: String) in only?.contains(name) ?? true }
        let stage = Stage()
        let appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        var slot = 0
        func panel(_ size: CGSize) -> NSWindow {
            slot += 1
            let w = ProbePanel.make(frame: CGRect(origin: CGPoint(x: -30_000 + CGFloat(slot) * 1_000, y: -30_000), size: size), opaque: false)
            w.appearance = appearance
            return w
        }
        func host<V: View>(_ view: V, _ size: CGSize) -> NSWindow {
            let w = panel(size)
            let hosting = NSHostingView(rootView: view)
            hosting.frame = CGRect(origin: .zero, size: size)
            hosting.sizingOptions = []
            w.contentView = hosting
            w.alphaValue = 1
            w.orderFrontRegardless()
            return w
        }

        // A pílula ouvindo, com o texto ao vivo (os dois pedaços de vidro).
        if want("pilula") {
            let pillState = OverlayViewState()
            var model = OverlayModel()
            model.set(.listening, at: 0)
            [0.1, 0.5, 0.3, 0.8, 0.6, 1, 0.4].forEach { model.push(level: $0) }
            pillState.phase = .listening
            pillState.bars = model.bars
            pillState.live = "Vamos passar a reunião para" // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
            let pillWindow = host(OverlayView(state: pillState), Overlay.panelSize)
            pillState.visible = true
            stage.pill = (pillState, pillWindow)
            stage.surfaces.append(ProbeSurface(name: "pilula", window: pillWindow) { pillState.pillFrame })
        }

        // O cartão "Adicionar ao dicionário?".
        if want("dicionario") {
            let learn = LearnViewState()
            learn.offer = LearnOffer(from: "Cilo", to: "SILO")
            let learnWindow = host(LearnView(state: learn), LearnView.panelSize)
            learn.visible = true
            stage.learn = learn
            stage.surfaces.append(ProbeSurface(name: "dicionario", window: learnWindow) { learn.cardFrame })
        }

        // O cartão do Serviço (spec #71 B, #980): "Cilo →" e o campo, no vidro também.
        if want("servico") {
            let ask = LearnViewState()
            ask.ask = LearnAsk(word: "Cilo", prefill: "SILO")
            ask.text = "SILO"
            let askWindow = host(LearnView(state: ask), LearnView.panelSize)
            ask.visible = true
            stage.surfaces.append(ProbeSurface(name: "servico", window: askWindow) { ask.cardFrame })
        }

        // O painel da reunião gravando.
        if want("reuniao") {
            let meeting = MeetingViewState()
            meeting.panel = .recording(app: MeetingApp(bundleId: "com.exemplo.reuniao", name: "Reunião"), since: 0, minePaused: false) // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
            meeting.elapsed = "12:05"
            meeting.still = true
            let meetingWindow = host(MeetingView(state: meeting), MeetingView.panelSize)
            meeting.visible = true
            stage.meeting = meeting
            stage.surfaces.append(ProbeSurface(name: "reuniao", window: meetingWindow) { meeting.contentFrame })
        }

        // O balão do gato: o CatOverlay de verdade, com a página de verdade.
        if want("balao"), let page, let cat = await catBubble(page: page, appearance: appearance, whileLoading: whileLoading) {
            stage.cat = cat
            stage.surfaces.append(cat.surface)
        }
        try? await Task.sleep(for: .milliseconds(1200))
        return stage
    }

    private static func catBubble(page: String, appearance: NSAppearance?, whileLoading: ((CatOverlay) -> Void)?) async -> (overlay: CatOverlay, surface: ProbeSurface)? {
        let overlay = CatOverlay()
        overlay.log = { FileHandle.standardError.write(Data("glass-probe: \($0)\n".utf8)) }
        if let error = overlay.load(dir: page) {
            FileHandle.standardError.write(Data("glass-probe: a página do gato: \(error)\n".utf8)) // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
            return nil
        }
        // O que o app muda enquanto a página carrega (a cor, a língua): a URL já foi com o de antes.
        whileLoading?(overlay)
        var ready = false
        for _ in 0..<200 {
            if (try? await overlay.evaluate("return window.kiwiCatReady === true")) as? Bool == true { ready = true; break }
            try? await Task.sleep(for: .milliseconds(50))
        }
        guard ready, let window = overlay.probePanel else { return nil }
        window.appearance = appearance
        overlay.showOffscreen()
        let bubble = CatOverlayBubble.script(text: "Li as três receitas da pasta Cozinha. A do bolo de laranja leva 3 ovos e vai ao forno por 40 minutos.", error: false) // i18n-ok: sondagem fora da tela (spec #33), texto inventado que a pessoa nunca vê
        _ = try? await overlay.evaluate("window.kiwiOverlay.set({estado: 'pronto', visible: true, catHover: true, bubble: \(bubble)})")
        let surface = ProbeSurface(name: "balao", window: window, rect: {
            guard let r = (try? await overlay.evaluate("const r = document.querySelector('#bubble').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]")) as? [Double],
                  r.count == 4, r[2] > 0, r[3] > 0 else { return nil }
            return CGRect(x: r[0], y: r[1], width: r[2], height: r[3])
        }, checks: { glass in
            // A página fora do vidro (o balão de hoje) e o vidro nativo sumido, ou os dois no vidro.
            let page = (try? await overlay.evaluate("return document.body.dataset.glass === 'true'")) as? Bool ?? false
            let native = overlay.glassShape != nil
            return ["paginaNoVidro": page, "vidroNativo": native, "ok": page == glass && native == glass]
        })
        return (overlay, surface)
    }

    func close() {
        surfaces.forEach { $0.close() }
        for s in surfaces where s.name != "balao" {
            s.window.orderOut(nil)
            // Sem a view, nada dela segue animando na janela fora (a CPU da cena seguinte é só da seguinte).
            s.window.contentView = nil
        }
        cat?.overlay.unload()
    }
}

/// Uma janela que pode ficar fora de todas as telas.
final class ProbePanel: NSPanel {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }

    @MainActor
    static func make(frame: CGRect, opaque: Bool) -> ProbePanel {
        let w = ProbePanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        w.isOpaque = opaque
        w.backgroundColor = opaque ? .black : .clear
        w.hasShadow = false
        w.level = .floating
        w.ignoresMouseEvents = true
        w.isReleasedWhenClosed = false
        w.setFrame(frame, display: false)
        w.alphaValue = 1
        w.orderFrontRegardless()
        return w
    }
}

/// O print de janelas nossas, fora da tela. O `CGWindowListCreateImage…` saiu do SDK do Swift, mas as funções continuam
/// na CoreGraphics: pegas por `dlsym`. Janelas do próprio processo não pedem a permissão de Gravação de Tela.
enum ProbeCapture {
    private typealias Many = @convention(c) (CGRect, CFArray, UInt32) -> Unmanaged<CGImage>?
    private static let handle = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_NOW)
    private static let many: Many? = dlsym(handle, "CGWindowListCreateImageFromArray").map { unsafeBitCast($0, to: Many.self) }

    /// As janelas juntas, a primeira por cima. `kCGWindowImageBoundsIgnoreFraming` | `kCGWindowImageBestResolution`.
    @MainActor
    static func composite(_ windows: [NSWindow]) -> CGImage? {
        guard let many else { return nil }
        var ids: [UnsafeRawPointer?] = windows.map { UnsafeRawPointer(bitPattern: UInt($0.windowNumber)) }
        guard let array = CFArrayCreate(nil, &ids, ids.count, nil) else { return nil }
        return many(.null, array, 1 | 8)?.takeRetainedValue()
    }

    /// As janelas juntas, como o WindowServer as compõe, recortadas em `frame` (a janela de fundo, nas coordenadas do
    /// AppKit): o que passa de `frame` (o gato que sai de trás da ilha, T2441) fica de fora, e a imagem tem sempre o mesmo
    /// tamanho. Juntas, e não cada uma sozinha: o vidro só mostra o fundo quando é capturado com ele. Sozinho, ele sai
    /// cinza sobre qualquer fundo (lead #3651).
    @MainActor
    static func composite(_ windows: [NSWindow], in frame: CGRect) -> CGImage? {
        // Limites explícitos tão longe da tela (−30000) dão uma imagem vazia: captura-se a união das janelas, e o recorte
        // é aqui.
        guard let image = composite(windows) else { return nil }
        let union = windows.map(\.frame).reduce(CGRect.null) { $0.union($1) }
        guard !union.isNull, union.width > 0 else { return nil }
        let scale = CGFloat(image.width) / union.width
        let crop = CGRect(x: (frame.minX - union.minX) * scale, y: (union.maxY - frame.maxY) * scale,
                          width: frame.width * scale, height: frame.height * scale).integral
        return image.cropping(to: crop)
    }
}

/// Os pixels RGBA de um print.
struct Pixels {
    let w: Int, h: Int, data: [UInt8]
    init(_ img: CGImage) {
        w = img.width; h = img.height
        var buf = [UInt8](repeating: 0, count: w * h * 4)
        if let ctx = CGContext(data: &buf, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                               space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
            ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
        }
        data = buf
    }
}
