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
/// - `--margins`: no lugar dos quadros, a margem interna de cada estado parado das cenas (spec #4418): a menor distância do
///   texto e dos ícones até a borda da forma, e da gota.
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
        /// A página do gato (`dist/catoverlay`): a cena "kiwi-gato" e as conferências da forma B (T2441).
        var catPage: String?
        /// Mede as margens no lugar de gravar os quadros (spec #4418).
        var margins = false
    }

    static func run(_ o: Options) async -> Int32 {
        let out = URL(fileURLWithPath: o.dir, isDirectory: true)
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        HelperLocale.set("pt")
        var result: [String: Any] = ["glass": KiwiGlass.on, "osMajor": ProcessInfo.processInfo.operatingSystemVersion.majorVersion]
        var ok = true
        if o.reduceMotion { setenv("KIWI_REDUCE_MOTION", "1", 1) }
        var recorded: [[String: Any]] = []
        var margins: [[String: Any]] = []
        for scene in o.scenes {
            for screenName in o.screens {
                for appearance in o.appearances {
                    for backdrop in o.backdrops {
                        guard let steps = script(scene) else {
                            result["error"] = "cena desconhecida: \(scene)" // i18n-ok: sondagem fora da tela, a pessoa nunca vê
                            return finish(result, ok: false)
                        }
                        // O Kiwi (T2441): a forma da cena, e a janela mais alta, para a conversa e o gato caberem.
                        let kiwi: IslandKiwiForm = scene == "kiwi-gato" ? .cat : .grow
                        if kiwi == .cat, o.catPage == nil {
                            result["error"] = "kiwi-gato precisa do --cat-page" // i18n-ok: sondagem fora da tela, a pessoa nunca vê
                            return finish(result, ok: false)
                        }
                        let tall = scene.hasPrefix("kiwi")
                        let rig = await Rig.open(screen(screenName), backdrop: backdrop, appearance: IslandAppearance(rawValue: appearance) ?? .black,
                                                 kiwi: kiwi, catPage: kiwi == .cat ? o.catPage : nil, height: tall ? Rig.tallHeight : IslandLayout.window.height)
                        if kiwi == .cat, rig.cat == nil {
                            result["error"] = "a página do gato não carregou" // i18n-ok: sondagem fora da tela, a pessoa nunca vê
                            return finish(result, ok: false)
                        }
                        var name = "\(scene)-\(screenName)-\(backdrop)-\(appearance)"
                        if o.reduceMotion { name += "-reduce" }
                        if o.margins {
                            let m = await rig.margins(steps)
                            margins.append(["name": name] .merging(m.summary) { a, _ in a })
                            ok = ok && m.ok
                            rig.close()
                            continue
                        }
                        let frames = await rig.record(steps, to: out.appendingPathComponent(name, isDirectory: true))
                        recorded.append(["name": name, "frames": frames])
                        ok = ok && frames > 0
                        rig.close()
                    }
                }
            }
        }
        if !recorded.isEmpty { result["scenes"] = recorded }
        if !margins.isEmpty { result["margins"] = margins }
        if o.checks {
            let checks = await self.checks()
            let kiwi = await kiwiChecks(catPage: o.catPage)
            let rest = await restChecks()
            result["checks"] = checks.rows + kiwi.rows + rest.rows
            ok = ok && checks.ok && kiwi.ok && rest.ok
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

    /// Quantas vezes o gato do probe iria a uma tela de verdade (e não foi): qualquer uma faz a sondagem falhar.
    static var catOnRealScreen = 0

    private static func finish(_ result: [String: Any], ok: Bool) -> Int32 {
        var result = result
        if catOnRealScreen > 0 { result["catOnRealScreen"] = catOnRealScreen }
        let ok = ok && catOnRealScreen == 0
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
            // Até o fim: depois do "Salva", a ilha some de novo (T3070).
            return (8.6, [
                Step(at: 0.5) { $0.recording(since: 725, paused: false) },
                Step(at: 1.8) { $0.pointer(inside: true) },
                Step(at: 2.9) { $0.island.state.onPress("pause") },
                Step(at: 3.1) { $0.island.state.onPress(nil); $0.recording(paused: true) },
                Step(at: 4.1) { $0.island.state.onPress("pause") },
                Step(at: 4.3) { $0.island.state.onPress(nil); $0.recording(paused: false) },
                Step(at: 5.2) { $0.island.state.onPress("stop") },
                Step(at: 5.42) { $0.island.state.onPress(nil); $0.stopRecording() },
                Step(at: 6.0) { $0.pointer(inside: false) },
            ])
        case "audio-do-mac":
            return (4.6, [
                Step(at: 0.5) { $0.island.nextIsMacAudio = true; $0.recording(since: 42, paused: true) },
                Step(at: 1.6) { $0.pointer(inside: true) },
                Step(at: 3.0) { $0.island.state.onPress("stop") },
                Step(at: 3.22) { $0.island.state.onPress(nil); $0.stopRecording() },
            ])
        case "kiwi-cresce", "kiwi-gato":
            // O atalho Kiwi, o campo, o pedido, o pensando, o andamento, a resposta e a saída. Os comandos do gato vão pelo
            // `CatOverlay` de verdade, como o app os manda; ele leva à ilha.
            let question = "Quanto tempo o bolo de laranja fica no forno?" // i18n-ok: exemplo inventado da sondagem
            var steps = [
                Step(at: 0.6) { $0.pointer(inside: true) },
                Step(at: 1.5) { $0.island.state.onPress("kiwi") },
                Step(at: 1.72) { $0.island.state.onPress(nil); $0.island.state.onShortcut(.kiwi); $0.island.openKiwiField() },
            ]
            for i in 1...16 {
                let n = question.count * i / 16
                steps.append(Step(at: 2.0 + Double(i) * 0.07) { $0.island.kiwi.draft = String(question.prefix(n)) })
            }
            steps += [
                Step(at: 3.4) { $0.island.kiwi.onSubmit($0.island.kiwi.draft) },
                Step(at: 3.6) { $0.pointer(inside: false) },
                Step(at: 3.75) { $0.catShow("acordou") },
                Step(at: 4.0) { $0.catState("thinking") },
                Step(at: 5.0) { $0.catState("agindo"); $0.catBubble(Self.kiwiProgress, progress: true, heard: "“\(question)”") },
                // Na forma A, a nota citada e o [Ligar a pesquisa na web] embaixo da resposta (revisão do T2441, #2850).
                Step(at: 6.6) {
                    $0.catState("pronto")
                    if scene == "kiwi-cresce" {
                        $0.catBubble(Self.kiwiAnswer, notes: [("Bolo de laranja", "Receitas/Bolo de laranja.md")], web: "off") // i18n-ok: exemplo inventado
                    } else {
                        $0.catBubble(Self.kiwiAnswer)
                    }
                },
                Step(at: 8.4) { $0.pointer(inside: true) },
                Step(at: 9.4) { $0.pointer(inside: false) },
                Step(at: 9.9) { $0.catHide() },
            ]
            if scene == "kiwi-gato" {
                // Na forma B, a resposta fica no balão do gato, que aparece com o ponteiro em cima dele.
                steps.removeAll { $0.at == 8.4 || $0.at == 9.4 }
                steps += [
                    Step(at: 5.4) { $0.pointerOnCat() },
                    Step(at: 6.2) { $0.pointer(inside: false) },
                    Step(at: 7.2) { $0.pointerOnCat() },
                    Step(at: 9.4) { $0.pointer(inside: false) },
                ]
                steps.sort { $0.at < $1.at }
            }
            return (11.2, steps)
        default:
            // O ditado na ilha (T2440): `ditado-asas`, `ditado-gota`, `ditado-centro`.
            return IslandDictationProbe.script(scene)
        }
    }

    /// O andamento e a resposta inventados das cenas do Kiwi.
    static let kiwiProgress = "Lendo 3 notas da pasta Receitas" // i18n-ok: exemplo inventado da sondagem
    static let kiwiAnswer = "Uns **40 minutos** a 180 °C, pela sua nota *Bolo de laranja*. Espete um palito no meio: se sair seco, está pronto." // i18n-ok: exemplo inventado da sondagem

    // MARK: - As conferências

    /**
     O repouso sem nada à vista (harry #3068, T3070): sem ponto e sem asa, nenhum pixel da ilha fora do notch (sem notch,
     nenhum pixel). O hover no notch (sem notch, na faixa invisível do alto) espia e abre; ao lado do notch, onde ficava a
     asa, o clique passa para o ícone da barra (#2614). O ponto vem com a gravação, o ditado e o Kiwi, e vai embora com eles.
     */
    private static func restChecks() async -> (ok: Bool, rows: [[String: Any]]) {
        var rows: [[String: Any]] = []
        var ok = true
        func check(_ name: String, _ pass: Bool, _ detail: Any = "") {
            rows.append(["check": name, "ok": pass, "detail": detail])
            ok = ok && pass
        }
        for screenName in ["notch", "no-notch"] {
            let rig = await Rig.open(screen(screenName), backdrop: "escuro", appearance: .black)
            let island = rig.island, tag = "rest.\(screenName)"
            let top = rig.screen.frame.maxY, mid = rig.screen.frame.midX
            let ink0 = rig.inkOutsideNotch()
            check("\(tag).nothing-outside-notch", ink0 == 0 && !island.state.shape.visible, ink0)

            // Ao lado: com notch, onde ficava a asa do ponto (o ícone da barra); sem notch, logo fora da faixa.
            let beside = rig.screen.notch.map { mid + $0.width / 2 + 13 } ?? mid + IslandLayout.pill.width / 2 + 12
            rig.pointer(at: CGPoint(x: beside, y: top - 6))
            check("\(tag).beside-passes-through", rig.panel?.ignoresMouseEvents == true && island.stage == .rest, island.stage.rawValue)

            // O hover no notch (sem notch, encostado no alto da tela, na faixa invisível).
            rig.pointer(at: CGPoint(x: mid, y: rig.screen.hasNotch ? top - 10 : top))
            check("\(tag).hover-peeks", island.stage == .peek && island.state.shape.visible, island.stage.rawValue)
            try? await Task.sleep(for: .milliseconds(450))
            check("\(tag).hover-opens", island.stage == .open, island.stage.rawValue)
            rig.pointer(inside: false)
            try? await Task.sleep(for: .milliseconds(1100))
            let closed = rig.inkOutsideNotch()
            check("\(tag).closed-nothing-again", island.stage == .rest && closed == 0, "\(island.stage.rawValue) \(closed)")

            // O ponto, só com algo acontecendo; quando acaba, some de novo.
            func comesAndGoes(_ name: String, start: () -> Void, end: () -> Void, linger: Int) async {
                start()
                try? await Task.sleep(for: .milliseconds(700))
                let on = rig.inkOutsideNotch()
                end()
                try? await Task.sleep(for: .milliseconds(linger))
                let off = rig.inkOutsideNotch()
                check("\(tag).\(name)-dot-comes-and-goes", on > 40 && off == 0 && !island.state.shape.visible, "\(on) → \(off)")
            }
            await comesAndGoes("recording", start: { rig.recording(since: 10, paused: false) }, end: { rig.stopRecording() }, linger: 2600)
            await comesAndGoes("paused", start: { rig.recording(since: 10, paused: true) }, end: { rig.stopRecording() }, linger: 2600)
            let d = IslandDictationProbe.driver(rig)
            await comesAndGoes("dictation", start: { d.start(.drop) }, end: { d.cancel() }, linger: 1100)
            await comesAndGoes("kiwi", start: { island.kiwiShow(estado: "thinking") }, end: { island.endKiwi() }, linger: 1100)
            rig.close()
        }
        return (ok, rows)
    }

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

        // O vidro mostra o fundo nos quadros (lead #3651): capturado sem a janela de fundo, ele sai do mesmo cinza sobre
        // qualquer fundo. Sobre o claro e o escuro, o meio da ilha aberta, como a cena o grava, tem de sair diferente.
        if KiwiGlass.on {
            var levels: [String: Double] = [:]
            for backdrop in ["claro", "escuro"] {
                let g = await Rig.open(screen("no-notch"), backdrop: backdrop, appearance: .glass)
                g.pointer(inside: true)
                g.island.click()
                try? await Task.sleep(for: .milliseconds(900))
                levels[backdrop] = g.glassLevel() ?? -1
                g.close()
            }
            let light = levels["claro"] ?? -1, dark = levels["escuro"] ?? -1
            check("glass-shows-backdrop", light >= 0 && dark >= 0 && light - dark > 20, ["claro": Int(light), "escuro": Int(dark)])
        } else {
            check("glass-shows-backdrop", true, "pulado: sem vidro neste Mac")
        }

        // O "Reduzir movimento", pelo que se vê (revisão do T2439, #2569): a abertura medida nos quadros de verdade. Numa
        // linha abaixo do notch, a forma só tem a largura da aberta (ela aparece num esmaecer), nunca uma no meio. O
        // controle, com as molas, prova que a medida vê o crescer.
        // A largura aberta na linha é a do corpo, sem os ombros de cima: a que as molas alcançam no fim.
        // Cada abertura se compara com a largura parada dela mesma, depois de assentar (T2441: o fim do controle, cortado
        // aos 0,6 s numa máquina carregada, ainda podia estar no quique).
        let springs = await openingWidths(rig, reduceMotion: false)
        check("springs-grow-control", springs.settled > 300 && springs.widths.contains { $0 > 40 && $0 < springs.settled - 40 },
              ["settled": Int(springs.settled), "widths": springs.widths.map { Int($0) }])
        let reduced = await openingWidths(rig, reduceMotion: true)
        check("reduce-motion-no-growth", reduced.settled > 300 && !reduced.widths.isEmpty && reduced.widths.allSatisfy { abs($0 - reduced.settled) <= 8 },
              ["settled": Int(reduced.settled), "widths": reduced.widths.map { Int($0) }])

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
    /// A largura da forma na linha `notch + spill + 30` em cada quadro dos 0,6 s depois do clique que abre, e a largura
    /// parada no fim (`settled`, 0,5 s depois). Um quadro no meio do esmaecer não conta: nele a forma nova, meio
    /// transparente, passa da borda medida (onde ela cobre a antiga, o alfa somado já passa do limite), e a forma parece
    /// mais estreita sem ter crescido. Só conta o quadro de borda nítida (logo fora dela, só a sombra), que é o que uma forma
    /// crescendo de verdade mostra.
    private static func openingWidths(_ rig: Rig, reduceMotion: Bool) async -> (widths: [CGFloat], settled: CGFloat) {
        if reduceMotion { setenv("KIWI_REDUCE_MOTION", "1", 1) } else { unsetenv("KIWI_REDUCE_MOTION") }
        rig.island.refreshAppearance()
        rig.pointer(inside: false)
        try? await Task.sleep(for: .milliseconds(700))
        guard let panel = rig.panel else { return ([], 0) }
        func width() -> CGFloat? {
            guard let image = ProbeCapture.composite([panel]) else { return nil }
            let px = Pixels(image)
            let scale = CGFloat(px.w) / IslandLayout.window.width
            let y = Int(((rig.screen.notch?.height ?? IslandLayout.pillActive) + IslandLayout.spill + 30) * scale)
            let alpha = { (x: Int) -> UInt8 in x < 0 || x >= px.w ? 0 : px.data[(y * px.w + x) * 4 + 3] }
            var first = -1, last = -1
            for x in 0..<px.w where alpha(x) > 230 {
                if first < 0 { first = x }
                last = x
            }
            guard first >= 0 else { return nil }
            let gap = Int((4 * scale).rounded())
            // A sombra da ilha dá até ~50 logo fora da borda; a forma nova ainda esmaecendo, perto do limite de 230.
            guard alpha(first - gap) < 100, alpha(last + gap) < 100 else { return nil }
            return (CGFloat(last - first + 1) / scale).rounded()
        }
        // O clique de verdade vem depois do espiar: em repouso a forma não aparece (T3070), e é o hover que a mostra.
        rig.pointer(inside: true)
        try? await Task.sleep(for: .milliseconds(150))
        rig.island.click()
        var widths: [CGFloat] = []
        let start = Date()
        while Date().timeIntervalSince(start) < 0.6 {
            if let w = width() { widths.append(w) }
            try? await Task.sleep(for: .milliseconds(15))
        }
        try? await Task.sleep(for: .milliseconds(500))
        let settled = width() ?? 0
        rig.pointer(inside: false)
        unsetenv("KIWI_REDUCE_MOTION")
        rig.island.refreshAppearance()
        try? await Task.sleep(for: .milliseconds(700))
        return (widths, settled)
    }

    // MARK: - O Kiwi (T2441)

    /// O Kiwi na ilha: quem mostra o gato, o campo e o teclado, a conversa que cresce, a pessoa com a resposta, a saída e,
    /// com a página do gato, a forma B (o gato saindo de trás da ilha e voltando).
    private static func kiwiChecks(catPage: String?) async -> (ok: Bool, rows: [[String: Any]]) {
        var rows: [[String: Any]] = []
        var ok = true
        func check(_ name: String, _ pass: Bool, _ detail: Any = "") {
            rows.append(["check": name, "ok": pass, "detail": detail])
            ok = ok && pass
        }
        let rig = await Rig.open(screen("notch"), backdrop: "escuro", appearance: .black, height: Rig.tallHeight)
        let island = rig.island
        var asked: [String] = []
        var holds: [Bool] = []
        island.onKiwiAsk = { asked.append($0) }
        island.onKiwiHold = { holds.append($0) }
        var closes = 0
        island.onKiwiClose = { closes += 1 }
        check("kiwi-route-grow", island.kiwiRoute == .grow, island.kiwiRoute?.rawValue ?? "nil")

        // O teclado (revisão do T2441, #2850): o campo aberto aceita o teclado e liga o monitor do clique; cada saída
        // desliga os dois. Fora da tela, só o `makeKey()` não acontece.
        func keyboard(_ open: Bool) -> Bool {
            island.allowsKeyboard == open && (island.kiwiClickMonitor != nil) == open && (rig.clickOutside != nil) == open
        }
        let exits: [(String, @MainActor () -> Void)] = [
            ("send", { island.kiwi.onSubmit("Oi") }), // i18n-ok: exemplo inventado da sondagem
            ("esc", { island.kiwi.onCancel() }),
            ("click-outside", { rig.clickOutside?() }),
            ("end", { island.endKiwi() }),
            ("island-off", { island.apply(IslandSettings(on: false, appearance: .black, kiwi: .grow)) }),
        ]
        for (name, exit) in exits {
            island.openKiwiField()
            let opened = keyboard(true)
            exit()
            try? await Task.sleep(for: .milliseconds(50))
            check("kiwi-keyboard-\(name)", opened && keyboard(false) && !island.kiwi.kiwi.field,
                  "aberto \(opened), depois allowsKey \(island.allowsKeyboard), monitor \(island.kiwiClickMonitor != nil)")
            island.endKiwi()
            if !island.running {
                island.apply(IslandSettings(on: true, appearance: .black, kiwi: .grow))
                try? await Task.sleep(for: .milliseconds(400))
            }
        }
        asked.removeAll()
        try? await Task.sleep(for: .milliseconds(300))

        // O campo: cresce na ilha, e o hover não troca a conversa pelos atalhos. Fora da tela, nunca pega o teclado.
        island.openKiwiField()
        try? await Task.sleep(for: .milliseconds(400))
        let fieldShape = island.state.shape
        check("kiwi-field-opens", island.state.scene?.id == IslandKiwiScene.id && fieldShape.height > 60, Int(fieldShape.height))
        check("kiwi-field-keeps-on-hover", island.state.scene?.keepsBelowOnHover == true)
        check("kiwi-no-keyboard-offscreen", rig.panel?.isKeyWindow == false)
        check("kiwi-field-holds-the-route", island.kiwiRoute == nil, "um pedido de rotina não toma o lugar do campo") // i18n-ok: o detalhe da conferência da sondagem

        // Enviar: o pedido vai ao app, e a ilha mostra o pedido e o pensando.
        island.kiwi.draft = "  Quanto tempo o bolo fica no forno?  " // i18n-ok: exemplo inventado da sondagem
        island.kiwi.onSubmit(island.kiwi.draft)
        check("kiwi-submit-asks-the-app", asked == ["Quanto tempo o bolo fica no forno?"], asked)
        check("kiwi-question-shows", island.kiwi.kiwi.question != nil && !island.kiwi.kiwi.field)

        // O gato do app (os `catOverlay.*`) vai para a ilha: a janela dele não aparece.
        rig.catShow("acordou")
        rig.catState("thinking")
        try? await Task.sleep(for: .milliseconds(300))
        let thinking = island.state.shape.height
        check("kiwi-grow-routes-to-island", island.kiwiShown && rig.cat?.probePanel?.isVisible != true)
        // Sem o ✕ (spec #4418, parte 4, harry #4943): a linha do pedido tem o texto à esquerda e nada no canto direito,
        // onde o ✕ ficava (20 pt antes da margem).
        if let below = island.state.scene?.below {
            let pad = IslandKiwiLayout.padding(notch: true), row = CGRect(x: 0, y: 8, width: IslandKiwiLayout.width, height: IslandKiwiLayout.line)
            let text = ink(below, in: CGRect(x: pad, y: row.minY, width: 80, height: row.height))
            let corner = ink(below, in: CGRect(x: row.maxX - pad - 30, y: row.minY, width: 32, height: row.height))
            check("kiwi-no-close-button", (text ?? 0) > 50 && corner == 0, "texto \(text ?? -1) px, canto \(corner ?? -1) px")
        } else {
            check("kiwi-no-close-button", false, "sem a conversa")
        }
        rig.catState("pronto")
        rig.catBubble(kiwiAnswer + " " + kiwiAnswer + " " + kiwiAnswer)
        try? await Task.sleep(for: .milliseconds(500))
        let answered = island.state.shape.height
        check("kiwi-answer-grows-down", answered > thinking + 20, "\(Int(thinking)) → \(Int(answered))")
        check("kiwi-mood-done", island.kiwi.kiwi.mood == .done)

        // As notas citadas e a web na conversa (revisão do T2441, #2850): uma vez cada nota, o clique abre só uma nota
        // mostrada, pelo mesmo `catOverlay.openPath`, e o [Ligar a pesquisa na web] só com ele à vista.
        var opened: [String] = []
        var webs = 0
        rig.cat?.onOpenPath = { opened.append($0) }
        rig.cat?.onWebOn = { webs += 1 }
        let note = "Receitas/Bolo de laranja.md" // i18n-ok: exemplo inventado da sondagem
        rig.catBubble(kiwiAnswer, notes: [("Bolo de laranja", note), ("Bolo de laranja", note)], web: "off") // i18n-ok: exemplo inventado
        try? await Task.sleep(for: .milliseconds(400))
        let withActions = island.state.shape.height
        let b = island.kiwi.kiwi.bubble
        check("kiwi-notes-and-web-shown", b?.links == [IslandKiwi.Link(text: "Bolo de laranja", path: note)] && b?.web == .off, // i18n-ok: exemplo
              "\(b?.links.count ?? -1) notas, web \(b?.web?.rawValue ?? "nil")")
        island.kiwi.onOpenPath(note)
        island.kiwi.onOpenPath("Outra pasta/Outra nota.md") // i18n-ok: exemplo inventado da sondagem
        island.kiwi.onWebOn()
        check("kiwi-note-opens-only-shown", opened == [note], opened)
        check("kiwi-web-on", webs == 1, webs)
        rig.catBubble(kiwiAnswer, web: "on")
        try? await Task.sleep(for: .milliseconds(300))
        island.kiwi.onWebOn()
        island.kiwi.onOpenPath(note)
        check("kiwi-web-on-only-once", webs == 1 && opened == [note] && island.kiwi.kiwi.bubble?.web == .on, "\(webs) \(opened.count)")
        rig.catBubble(kiwiAnswer)
        try? await Task.sleep(for: .milliseconds(400))
        check("kiwi-actions-row-grows", withActions > island.state.shape.height + 10, "\(Int(withActions)) > \(Int(island.state.shape.height))")
        check("kiwi-fits-the-window", 4 + answered < IslandLayout.window.height - 10, Int(answered))

        // A pessoa com a resposta: o app segura a saída enquanto o ponteiro está na conversa.
        rig.pointer(inside: true)
        try? await Task.sleep(for: .milliseconds(100))
        let escArmed = island.kiwiEscapeArmed
        rig.pointer(inside: false)
        try? await Task.sleep(for: .milliseconds(100))
        check("kiwi-hold-while-reading", holds == [true, false], holds)

        // Fechar sem o ✕ (spec #4418, parte 4, harry #4943): cada jeito manda o `catOverlay.close` (o `onKiwiClose`), e
        // a ilha não sai sozinha, porque quem a tira é o app. O mouse saindo, que acabou de acontecer, é o primeiro.
        check("kiwi-close-mouse-leaves", closes == 1, closes)
        closes = 0
        check("kiwi-close-esc-only-on-island", escArmed && !island.kiwiEscapeArmed, "dentro \(escArmed), fora \(island.kiwiEscapeArmed)")
        island.kiwiEscape()
        check("kiwi-close-esc-off-island-nothing", closes == 0, closes)
        rig.pointer(inside: true)
        try? await Task.sleep(for: .milliseconds(100))
        island.kiwiEscape()
        check("kiwi-close-esc", closes == 1, closes)
        // O clique fora: o monitor liga com a resposta; o clique o desliga (a resposta já pediu para sair).
        rig.pointer(inside: false)
        try? await Task.sleep(for: .milliseconds(100))
        closes = 0
        // Uma resposta nova (na sondagem não há app para tirar a de antes) liga o monitor de novo.
        rig.catBubble(kiwiAnswer + " " + kiwiAnswer)
        try? await Task.sleep(for: .milliseconds(200))
        let watching = rig.clickOutside != nil
        rig.clickOutside?()
        check("kiwi-close-click-outside", watching && closes == 1 && rig.clickOutside == nil, "monitor \(watching), \(closes)")
        // No andamento, sair da ilha ou clicar em outro app não cancela o pedido; o Esc com o ponteiro nela, sim (como o ✕).
        closes = 0
        rig.catState("agindo")
        rig.catBubble(kiwiProgress, progress: true)
        try? await Task.sleep(for: .milliseconds(200))
        let progressWatch = rig.clickOutside != nil
        rig.pointer(inside: true)
        try? await Task.sleep(for: .milliseconds(100))
        rig.pointer(inside: false)
        try? await Task.sleep(for: .milliseconds(100))
        check("kiwi-progress-not-closed", !progressWatch && closes == 0, "monitor \(progressWatch), \(closes)")
        rig.pointer(inside: true)
        try? await Task.sleep(for: .milliseconds(100))
        island.kiwiEscape()
        check("kiwi-progress-esc-cancels", closes == 1, closes)
        rig.pointer(inside: false)
        try? await Task.sleep(for: .milliseconds(100))
        rig.catState("pronto")
        rig.catBubble(kiwiAnswer)
        try? await Task.sleep(for: .milliseconds(300))
        closes = 0

        // A saída: a ilha volta ao ponto, e a resposta sai junto com a forma, sem virar o "Pensando…" no caminho (revisão
        // do T2441, #2850). A conversa que sai é a foto da cena: desenhada antes e depois de o modelo zerar, é a mesma.
        if let below = island.state.scene?.below {
            func render() -> Data? {
                let r = ImageRenderer(content: below.frame(width: IslandKiwiLayout.width, height: 220).environment(\.colorScheme, .dark))
                r.scale = 2
                return r.cgImage.flatMap { NSBitmapImageRep(cgImage: $0).representation(using: .png, properties: [:]) }
            }
            let shown = render()
            let model = island.kiwi.kiwi
            island.kiwi.kiwi = IslandKiwi()
            let leaving = render()
            island.kiwi.kiwi = model
            check("kiwi-exit-keeps-answer", shown != nil && shown == leaving, "\(shown?.count ?? 0) bytes, igual \(shown == leaving)")
        } else {
            check("kiwi-exit-keeps-answer", false, "sem a conversa")
        }
        rig.catHide()
        try? await Task.sleep(for: .milliseconds(600))
        check("kiwi-hide-back-to-dot", island.state.scene == nil && !island.kiwiShown)
        check("kiwi-hide-stops-closing", rig.clickOutside == nil && !island.kiwiEscapeArmed && closes == 0,
              "monitor \(rig.clickOutside != nil), esc \(island.kiwiEscapeArmed), \(closes)")

        // Desligada nos Ajustes: o gato volta para a janela de hoje.
        island.apply(IslandSettings(on: false, appearance: .black, kiwi: .grow))
        check("kiwi-off-window-as-today", island.kiwiRoute == nil)
        rig.close()

        // A forma B, com a página do gato.
        guard let catPage else { return (ok, rows) }
        for reduce in [false, true] {
            if reduce { setenv("KIWI_REDUCE_MOTION", "1", 1) }
            let rig = await Rig.open(screen("notch"), backdrop: "escuro", appearance: .black, kiwi: .cat, catPage: catPage, height: Rig.tallHeight)
            let suffix = reduce ? "-reduce" : ""
            guard let cat = rig.cat, let anchor = rig.island.kiwiAnchor else {
                check("kiwi-cat-page-loads\(suffix)", false)
                rig.close()
                continue
            }
            check("kiwi-route-cat\(suffix)", rig.island.kiwiRoute == .cat)
            let final = CatPlacement.island.islandWindowFrame(visible: rig.island.kiwiVisible, anchor: anchor)
            rig.catShow("acordou")
            try? await Task.sleep(for: .milliseconds(40))
            let start = cat.probePanel?.frame ?? .zero
            if reduce {
                check("kiwi-cat-reduce-motion-no-slide", start == final, "\(start) \(final)")
            } else {
                check("kiwi-cat-starts-behind-the-island", start.minY > final.minY + 20, "\(Int(start.minY - final.minY)) pt acima")
            }
            try? await Task.sleep(for: .milliseconds(700))
            let shown = cat.probePanel?.frame ?? .zero
            check("kiwi-cat-under-the-island\(suffix)", shown == final && (cat.probePanel?.alphaValue ?? 0) > 0.99,
                  "\(shown) \(final)")
            check("kiwi-cat-wings\(suffix)", rig.island.state.scene?.id == IslandKiwiScene.id
                  && rig.island.state.scene?.size == IslandKiwiLayout.wings)
            rig.catHide()
            try? await Task.sleep(for: .milliseconds(700))
            check("kiwi-cat-back-inside\(suffix)", (cat.probePanel?.alphaValue ?? 1) < 0.01 && rig.island.state.scene == nil)
            rig.close()
            unsetenv("KIWI_REDUCE_MOTION")
        }
        return (ok, rows)
    }

    /// Os pixels de tinta (alfa ≥ 100) num retângulo da conversa desenhada (em pt, origem em cima, à esquerda).
    private static func ink(_ view: AnyView, in rect: CGRect) -> Int? {
        let r = ImageRenderer(content: view.frame(width: IslandKiwiLayout.width, height: 220).environment(\.colorScheme, .dark))
        r.scale = 2
        guard let cg = r.cgImage else { return nil }
        let w = cg.width, h = cg.height
        var data = [UInt8](repeating: 0, count: w * h * 4)
        let drawn = data.withUnsafeMutableBytes { buf -> Bool in
            guard let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { return false }
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard drawn else { return nil }
        var n = 0
        for y in max(0, Int(rect.minY * 2))..<min(h, Int(rect.maxY * 2)) {
            for x in max(0, Int(rect.minX * 2))..<min(w, Int(rect.maxX * 2)) where data[(y * w + x) * 4 + 3] >= 100 { n += 1 }
        }
        return n
    }

    // MARK: - A CPU

    private static func cpu(_ seconds: Double) async -> [String: Double] {
        var out: [String: Double] = [:]
        let scenes: [(String, String, @MainActor (Rig) -> Void)] = [
            ("repouso, com notch", "notch", { _ in }),
            ("repouso, sem notch", "no-notch", { _ in }),
            ("aberta, parada", "notch", { $0.pointer(inside: true); $0.island.click() }),
            ("gravando", "notch", { $0.recording(since: 0, paused: false) }),
            // O Kiwi pronto, com a resposta na ilha e o ponteiro longe: nada anima (T2441).
            ("kiwi, resposta parada", "notch", { r in
                r.island.openKiwiField()
                r.island.kiwi.onSubmit("Oi") // i18n-ok: exemplo inventado da sondagem
                r.catShow("pronto")
                r.catBubble(kiwiAnswer)
            }),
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
    /// O gato do app, quando a cena tem a página dele (a forma B); na forma A, sem página: ele só leva à ilha.
    private(set) var cat: CatOverlay?
    /// A janela das cenas do Kiwi: mais alta, para a conversa e o gato caberem.
    static let tallHeight: CGFloat = 460
    private let back: NSWindow
    private(set) var simulated = CGPoint(x: -1, y: -1)
    private var since: TimeInterval = 0
    private static let origin = CGPoint(x: -30_000, y: -30_000)

    var panel: NSWindow? { island.panelForProbe }

    private init(screen: IslandScreen, back: NSWindow) {
        self.screen = screen
        self.back = back
    }

    static func open(_ screen: IslandScreen, backdrop: String, appearance: IslandAppearance, kiwi: IslandKiwiForm = .grow,
                     catPage: String? = nil, height: CGFloat = IslandLayout.window.height) async -> IslandProbeRig {
        // O alto da janela de fundo encosta no alto da ilha; a mais alta desce.
        let size = CGSize(width: IslandLayout.window.width, height: height)
        let frame = CGRect(x: origin.x, y: origin.y + IslandLayout.window.height - height, width: size.width, height: size.height)
        let back = ProbePanel.make(frame: frame, opaque: true)
        let host = NSHostingView(rootView: IslandProbeBackdrop(screen: screen, backdrop: backdrop, height: height))
        host.frame = CGRect(origin: .zero, size: size)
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
        island.apply(IslandSettings(on: true, appearance: appearance, kiwi: kiwi))
        if let panel = island.panelForProbe {
            back.order(.below, relativeTo: panel.windowNumber)
        }
        // O gato do app, ligado à ilha como no Helper. Na forma B, com a página do gato pequeno.
        // O monitor do clique de mentira: o clique de quem usa o Mac não fecha o campo da sondagem (T2441, #2850).
        island.watchClicks = { [weak rig] fn in
            rig?.clickOutside = fn
            return NSObject()
        }
        island.unwatchClicks = { [weak rig] _ in rig?.clickOutside = nil }
        let cat = CatOverlay()
        cat.island = island
        island.onKiwiOpenPath = { [weak cat] path in cat?.islandOpenPath(path) }
        island.onKiwiWebOn = { [weak cat] in cat?.islandWebOn() }
        // Nunca na tela de verdade (o probe roda com a pessoa usando o Mac): sem a ilha, o gato não aparece, e a sondagem falha.
        cat.refuseRealScreen = { IslandProbe.catOnRealScreen += 1 }
        cat.pointer = { [weak rig] in rig?.simulated ?? .zero }
        island.onKiwiFormChange = { [weak cat] in cat?.islandChanged() }
        rig.cat = cat
        if let catPage {
            let loaded = AsyncStream<Void> { c in cat.onLoaded = { c.yield(); c.finish() } }
            var ready = false
            if cat.load(dir: catPage) == nil {
                for await _ in loaded { break }
                for _ in 0..<300 where !ready {
                    ready = (try? await cat.evaluate("return window.kiwiOverlayStats?.ready === true")) as? Bool == true
                    if !ready { try? await Task.sleep(for: .milliseconds(50)) }
                }
            }
            if !ready { rig.cat = nil }
        }
        try? await Task.sleep(for: .milliseconds(500))
        return rig
    }

    /// O cinza médio (0–255) de uma faixa no meio da ilha aberta, entre a data e os botões, no quadro como a cena o grava.
    func glassLevel() -> Double? {
        guard let panel, let image = ProbeCapture.composite([panel, back], in: back.frame) else { return nil }
        let px = Pixels(image)
        let scale = CGFloat(px.w) / back.frame.width
        let x0 = Int(((back.frame.width / 2 - 120) * scale).rounded()), x1 = Int(((back.frame.width / 2 + 120) * scale).rounded())
        let y0 = Int((40 * scale).rounded()), y1 = min(px.h, Int((52 * scale).rounded()))
        var sum = 0.0, n = 0.0
        for y in y0..<y1 {
            for x in x0..<min(x1, px.w) {
                let i = (y * px.w + x) * 4
                sum += Double(px.data[i]) + Double(px.data[i + 1]) + Double(px.data[i + 2])
                n += 3
            }
        }
        return n > 0 ? sum / n : nil
    }

    /// Quantos pixels da ilha (sem o fundo) ficam fora do notch desenhado; sem notch, todos. -1: a captura falhou.
    func inkOutsideNotch() -> Int {
        guard let panel, let image = ProbeCapture.composite([panel]) else { return -1 }
        let px = Pixels(image)
        let scale = CGFloat(px.w) / IslandLayout.window.width
        // O notch do fundo: `notch.width - 4` de largura, do alto da janela até a altura dele mais o `spill`.
        let notch = screen.notch.map { n -> (Int, Int, Int) in
            let w = n.width - 4
            return (Int(((IslandLayout.window.width - w) / 2 * scale).rounded()), Int(((IslandLayout.window.width + w) / 2 * scale).rounded()),
                    Int(((n.height + IslandLayout.spill) * scale).rounded()))
        }
        var ink = 0
        for y in 0..<px.h {
            for x in 0..<px.w where px.data[(y * px.w + x) * 4 + 3] > 16 {
                if let (x0, x1, y1) = notch, x >= x0, x < x1, y < y1 { continue }
                ink += 1
            }
        }
        return ink
    }

    /// O clique em outro app, como o monitor de mentira o recebeu (nil: o monitor está desligado).
    var clickOutside: (@MainActor () -> Void)?

    // Os comandos do gato, como o app os manda (`catOverlay.*`).
    func catShow(_ estado: String) { cat?.show(estado: estado, fadeMs: 180) }
    func catState(_ estado: String) { cat?.state(estado: estado) }
    func catBubble(_ text: String?, progress: Bool = false, heard: String? = nil, notes: [(String, String)] = [], web: String? = nil) {
        // As notas citadas, como o app as manda: o trecho do texto (`from`/`to`, em UTF-16) e o caminho relativo.
        let utf16 = Array((text ?? "").utf16)
        let links: [[String: Any]] = notes.map { note in
            let needle = Array(note.0.utf16)
            let from = utf16.indices.first { utf16[$0...].starts(with: needle) } ?? 0
            return ["text": note.0, "path": note.1, "kind": "note", "from": from, "to": from + needle.count]
        }
        cat?.bubble(text: text, error: false, links: links.isEmpty ? nil : links, progress: progress, heard: heard, web: web)
    }
    func catHide() { cat?.hide(fadeMs: 160) }

    /// O ponteiro em cima do gato: o balão dele aparece (o balão no mouse, spec #32534).
    func pointerOnCat() {
        guard let r = cat?.probeCatRect else { return }
        pointer(at: CGPoint(x: r.midX, y: r.midY))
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

    /**
     As margens da cena (spec #4418, harry #4409): roda os passos e, em cada estado parado (a forma igual há 0,6 s e nenhum
     passo há 0,3 s), captura a ilha sozinha e mede a menor distância do conteúdo claro até a borda da forma, linha por
     linha (`IslandMargin`); com a gota do ditado, a dela também. Sozinho, o vidro sai cinza e sem fundo (#3651), o que aqui
     ajuda: a forma fica opaca e escura, e o texto, claro. O brilho da borda do vidro (1,5 pt) não conta como conteúdo.
     */
    func margins(_ steps: (Double, [IslandProbe.Step])) async -> (ok: Bool, summary: [String: Any]) {
        let (duration, list) = steps
        var pending = list.sorted { $0.at < $1.at }
        let start = ProcessInfo.processInfo.systemUptime
        var shape = island.state.shape
        var shapeAt = 0.0, stepAt = 0.0
        var seen = Set<String>()
        var samples: [[String: Any]] = []
        var minLeft = CGFloat.infinity, minRight = CGFloat.infinity
        let floor = IslandLayout.inset - 1
        while true {
            let t = ProcessInfo.processInfo.systemUptime - start
            // Depois do último passo, mais um pouco: o estado final também se mede.
            if t > duration + 0.7 { break }
            while let first = pending.first, first.at <= t {
                pending.removeFirst()
                first.run(self)
                stepAt = t
            }
            if island.state.shape != shape { shape = island.state.shape; shapeAt = t }
            let scene = island.state.scene
            let key = "\(island.stage.rawValue) \(Int(shape.width))×\(Int(shape.height)) \(scene?.id ?? "-") \(scene?.version ?? 0) \(island.state.contentShown)"
            if shape.visible, t - shapeAt >= 0.6, t - stepAt >= 0.3, !seen.contains(key) {
                seen.insert(key)
                for (part, m) in margin() {
                    minLeft = min(minLeft, m.left)
                    minRight = min(minRight, m.right)
                    samples.append(["state": key, "part": part, "left": Double(m.left), "right": Double(m.right)])
                }
            }
            try? await Task.sleep(for: .milliseconds(40))
        }
        let ok = !samples.isEmpty && minLeft >= floor && minRight >= floor
        var summary: [String: Any] = ["ok": ok, "samples": samples.count]
        if !samples.isEmpty { summary["left"] = Double(minLeft); summary["right"] = Double(minRight) }
        // Só os estados abaixo do piso, para achar onde.
        let low = samples.filter { ($0["left"] as? Double ?? 99) < floor || ($0["right"] as? Double ?? 99) < floor }
        if !low.isEmpty { summary["low"] = low }
        return (ok, summary)
    }

    /// As margens, em pt, da forma de agora e, com a gota do ditado, da gota.
    func margin() -> [(String, (left: CGFloat, right: CGFloat))] {
        guard let panel, let image = ProbeCapture.composite([panel]) else { return [] }
        let px = Pixels(image)
        let scale = CGFloat(px.w) / IslandLayout.window.width
        let rim = island.state.appearance == .glass ? Int((1.5 * scale).rounded()) : 0
        var parts: [(String, CGRect)] = [("ilha", IslandLayout.shapeRect(island.state.shape, screen: screen))]
        if let scene = island.state.scene, scene.id == IslandDictationScene.id, let drop = scene.outsideFrame {
            parts.append(("gota", drop))
        }
        return parts.compactMap { part, r in
            guard let m = IslandMargin.measure(px.data, width: px.w, height: px.h,
                                               x0: Int((r.minX * scale).rounded(.down)), y0: Int((r.minY * scale).rounded(.down)),
                                               x1: Int((r.maxX * scale).rounded(.up)), y1: Int((r.maxY * scale).rounded(.up)),
                                               rim: rim) else { return nil }
            let round = { (v: Int) in (CGFloat(v) / scale * 2).rounded(.down) / 2 }
            return (part, (round(m.left), round(m.right)))
        }
    }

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
            // A ilha por cima do gato, e os dois por cima do fundo, recortados na janela de fundo.
            // O gato só entra no quadro quando está à vista: capturar o painel escondido (a página parada) às vezes trava.
            let near = cat?.probePanel.flatMap { $0.isVisible && $0.alphaValue > 0.001 && $0.frame.intersects(back.frame) ? $0 : nil }
            let windows = [panel].compactMap { $0 } + (near.map { [$0] } ?? []) + [back]
            guard panel != nil else { break }
            // Uma captura que falha (o gato no meio de uma troca de janela) tenta de novo uma vez, sem o gato.
            guard let image = ProbeCapture.composite(windows, in: back.frame)
                    ?? ProbeCapture.composite([panel].compactMap { $0 } + [back], in: back.frame) else {
                FileHandle.standardError.write(Data("island-probe: sem quadro \(n) (\(windows.count) janelas)\n".utf8))
                break
            }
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
        cat?.unload()
        cat = nil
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
    var height = IslandLayout.window.height

    var body: some View {
        let dark = backdrop != "claro"
        let bar = screen.menuBar
        ZStack(alignment: .top) {
            switch backdrop {
            case "claro": Color(white: 0.93)
            case "escuro": Color(white: 0.11)
            default:
                Image(nsImage: ProbeSurface.photo).resizable().aspectRatio(contentMode: .fill)
                    .frame(width: IslandLayout.window.width, height: height).clipped()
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
        .frame(width: IslandLayout.window.width, height: height)
        .clipped()
    }
}
