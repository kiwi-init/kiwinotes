import AppKit
import KiwiHelperCore
import WebKit

/// O gato no overlay (spec #9810): uma janela do helper, igual à da pílula do ditado (`Overlay.swift`), com a página do
/// gato dentro. Por cima de tudo, em todos os Spaces e sobre apps em tela cheia, sem roubar o foco e deixando o clique
/// passar.
///
/// - `load` cria a janela fora da tela, já do tamanho certo (os símbolos medem o próprio tamanho ao nascer), e carrega a
///   página, que fica pronta e pausada. `unload` solta a página e o desenho.
/// - A página roda fechada: só os arquivos do app (o esquema `kiwi-cat://`, limitado à pasta, `CatPageScheme`), sem guardar dados
///   (`nonPersistent`), toda a rede bloqueada (uma regra de conteúdo) e nenhuma navegação depois do carregamento.
/// - `show` entra a partir da opacidade de agora (um pedido novo durante a saída não pisca); `hide` pausa o desenho
///   antes de a janela sumir, sem depender do aviso de página escondida.
/// - Com a pílula do ditado na tela, o gato espera (`CatOverlayGate`).
@MainActor
final class CatOverlay: NSObject, WKNavigationDelegate {
    /// Desligado no `--headless`: nada aparece na tela.
    var enabled = true
    var log: ((String) -> Void)?
    /** A página terminou o carregamento inicial (para o `--cat-probe`). */
    var onLoaded: (() -> Void)?
    /**
     A pessoa está com o balão (spec #13378): aberto no "ver mais" ou com o mouse em cima. O app segura a saída do gato
     enquanto ela lê.
     */
    var onHold: ((Bool) -> Void)?
    /// Clicou ou rolou no balão: a espera do gato recomeça (spec #13380).
    var onTouch: (() -> Void)?
    /// O × do balão ou da cabeça (spec #13380): o app tira o gato.
    var onClose: (() -> Void)?
    /// Clicou num caminho do balão (spec #17683): o app abre, depois de conferir na pasta.
    var onOpenPath: ((String) -> Void)?
    /// Clicou no [Ligar a pesquisa na web] do balão (spec #104, T235): o app liga o "Pesquisar na web".
    var onWebOn: (() -> Void)?
    /**
     A ilha no notch (spec #1957, parte C, T2441). Ligada e à vista, o gato vai para ela, na forma que a pessoa escolheu:
     a conversa dentro da ilha (`grow`: a janela do gato nem aparece) ou o gato saindo de baixo dela (`cat`). A forma vale
     do começo ao fim de cada aparição (`route`); sem a ilha, a janela de hoje, sem mudar nada.
     */
    weak var island: Island?
    private var route: IslandKiwiForm?
    /// A pasta e a posição da página carregada: a forma B carrega a página do gato pequeno, com o balão embaixo.
    private var loadedDir: String?
    private var loadedQuery: String?
    private var loadedPlacement: CatPlacement?
    private var reloadWhenHidden = false

    private var panel: CatOverlayPanel?
    private var web: WKWebView?
    /// O vidro atrás da página (spec #33, T539): só no macOS 26 ou mais novo. Sem ele, a janela tem só a página.
    private var glass: CatGlassContent?
    private var gate = CatOverlayGate()
    private var estado = "acordou"
    private var fadeMs: Double = 180
    /// A paleta do gato (o id, spec #14963): vai na URL do próximo `load` e à página aberta.
    private var cor: String?
    /// A posição e o tamanho (spec #12949): o tamanho da janela e a URL valem do próximo `load`; a posição, do próximo
    /// `present`.
    private var placement = CatPlacement()
    /// O balão (spec #12938), já como o argumento do script (`CatOverlayBubble`): vai junto quando o gato aparece e sai
    /// com ele.
    private var bubble = "null"
    /// Os caminhos dos links do balão de agora (spec #17683): só eles abrem.
    private var bubblePaths: [String] = []
    /// A página terminou o carregamento inicial: daí em diante, nenhuma navegação é aceita.
    private var pageLoaded = false
    /// A página avisou que o `window.kiwiOverlay` existe (T1965): só daí os scripts chegam a ela. O `didFinish` não
    /// serve: com o helper linkado no SDK 26, o WebKit o chama com o documento ainda `interactive`, antes do módulo da
    /// página rodar, e o vidro, a cor e a língua caíam no `window.kiwiOverlay?.` vazio.
    private var pageReady = false
    private var pendingLoad: URL?
    /// O balão na página (spec #13378), como ela o mede (a origem em cima, à esquerda), e se está aberto no "ver mais".
    private var bubbleRect: CGRect?
    private var bubbleOpen = false
    /// O × da cabeça na página (spec #13380), quando aparece, e o mouse sobre o gato.
    private var closeRect: CGRect?
    private var catHover = false
    /// Onde está o ponteiro. A sondagem da ilha (T2441) o simula, fora da tela.
    var pointer: () -> CGPoint = { NSEvent.mouseLocation }
    /// O mouse em cima do balão (spec #32534): a página o mostra enquanto o mouse está no gato ou nele.
    private var bubbleHover = false
    /// O botão do mouse no tique anterior: o clique fora com o "Ver mais" aberto é o que desce agora.
    private var mouseWasDown = false
    private var held = false
    private var mouseTimer: Timer?

    /// Toda a rede bloqueada, inclusive o WebSocket: a página só usa os arquivos do app. Uma regra por esquema: o
    /// WebKit não aceita `|` no `url-filter` (a lista inteira falha, e a página não carrega).
    private static let blockAll = """
    [{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},
     {"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}},
     {"trigger":{"url-filter":"^ftp://"},"action":{"type":"block"}}]
    """

    /// `query`: só o `--cat-probe` usa (`backend=webgl2|none`, para provar cada caminho do desenho).
    func load(dir: String, query: String? = nil) -> String? {
        guard enabled else { return nil }
        let folder = URL(fileURLWithPath: dir, isDirectory: true).standardizedFileURL
        let file = folder.appendingPathComponent("index.html")
        guard FileManager.default.fileExists(atPath: file.path) else { return "not_found" }
        var parts = URLComponents()
        parts.scheme = CatPageScheme.scheme
        parts.host = CatPageScheme.host
        parts.path = "/index.html"
        let placement = wantedPlacement
        loadedDir = dir
        loadedQuery = query
        loadedPlacement = placement
        reloadWhenHidden = false
        parts.query = [query, cor.map { "cor=\($0)" }, placement.query, CatOverlayLang.query(HelperLocale.code)].compactMap { $0 }.joined(separator: "&").nilIfEmpty
        guard let index = parts.url else { return "not_found" }
        if web != nil { unload() }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        // Os arquivos do app por um esquema próprio: pelo `file://`, o WebKit recusa os módulos ES (a origem nula).
        config.setURLSchemeHandler(CatPageScheme(root: folder), forURLScheme: CatPageScheme.scheme)
        let size = placement.size
        // O balão diz à janela onde está e se abriu (spec #13378): só esses números, nada mais vem da página.
        config.userContentController.add(CatPageMessages(self), name: CatPageMessages.name)
        let view = CatWebView(frame: CGRect(origin: .zero, size: size), configuration: config)
        view.navigationDelegate = self
        view.setValue(false, forKey: "drawsBackground")
        web = view
        let panel = makePanel(size: size)
        if #available(macOS 26, *) {
            let content = CatGlassContent(web: view, size: size) { [weak self] on in self?.script("window.kiwiOverlay?.set({glass: \(on)})") }
            panel.contentView = content
            glass = content
        } else {
            panel.contentView = view
        }
        self.panel = panel
        // A página só roda numa janela na frente: fora dela, o WebKit suspende o processo da página, e ela nem fica
        // pronta. A janela fica estacionada fora de todas as telas, transparente, e a página não se acha coberta.
        Self.keepRunningWhenCovered(view)
        park(panel)
        pageLoaded = false
        pageReady = false
        pendingLoad = index
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "kiwi-cat-overlay-no-network", encodedContentRuleList: Self.blockAll) { [weak self] list, error in
            MainActor.assumeIsolated {
                guard let self, let view = self.web, self.pendingLoad == index else { return }
                guard let list else {
                    // Sem a regra, a página não carrega: nunca roda com rede.
                    self.log?("cat overlay: rule list failed: \(error?.localizedDescription ?? "?")")
                    return
                }
                view.configuration.userContentController.add(list)
                view.load(URLRequest(url: index))
            }
        }
        return nil
    }

    func show(estado: String, fadeMs: Double) {
        self.estado = estado
        self.fadeMs = fadeMs
        if route == nil, !gate.shows {
            route = island?.kiwiRoute
            // A forma B precisa da página do gato pequeno; sem ela (os Ajustes acabaram de mudar), a janela de hoje.
            if route == .cat, loadedPlacement != .island { route = nil }
        }
        if let route { island?.kiwiShow(estado: estado) }
        if route == .grow { return }
        if gate.want(true) || gate.shows { present() }
    }

    func state(estado: String) {
        self.estado = estado
        if route != nil { island?.kiwiState(estado: estado) }
        if route == .grow { return }
        if gate.shows { script("window.kiwiOverlay?.set({estado: '\(Self.safe(estado))', visible: true})") }
    }

    /// A fala pelo Control (spec #9876): o nível do mic, para as ondas do `ouvindo`; nil tira as ondas.
    func voice(_ level: Double?) {
        guard gate.shows else { return }
        let value = level.map { String(format: "%.3f", min(max($0, 0), 1)) } ?? "null"
        script("window.kiwiOverlay?.set({voz: \(value)})")
    }

    /// A voz do gato (T26829): o nível do que ela tocou, para a boca do `falando`; nil volta ao estado de antes.
    func speech(_ level: Double?) {
        guard gate.shows else { return }
        let value = level.map { String(format: "%.3f", min(max($0, 0), 1)) } ?? "null"
        script("window.kiwiOverlay?.set({fala: \(value)})")
    }

    /// A posição e o tamanho do gato (spec #12949). Valem do próximo `load` (o app carrega de novo quando mudam); a
    /// janela continua sem pegar clique (`ignoresMouseEvents`, #504).
    func place(position: String?, scale: Double?) {
        placement = CatPlacement(position: CatPosition(setting: position), scale: scale ?? 1)
    }

    /// A paleta do gato (o id, spec #14963): fica para o próximo `load` e, com a página aberta, troca na hora. `false`:
    /// não é um id de paleta.
    func color(_ input: String) -> Bool {
        guard let id = CatOverlayColor.normalized(input) else { return false }
        cor = id
        script("window.kiwiOverlay?.set({cor: '\(id)'})")
        return true
    }

    /// A língua do app mudou (T29351): a página aberta troca o "Ver mais", a pergunta e os ×; a próxima já carrega nela.
    func localeChanged() {
        script(CatOverlayLang.script(HelperLocale.code))
    }

    /// O balão da resposta (spec #12938): `nil` tira. Com o gato esperando a pílula, ele aparece junto com o gato.
    func bubble(text: String?, error: Bool, ask: Bool = false, links: Any? = nil, summary: String? = nil, progress: Bool = false, heard: String? = nil, web: String? = nil) {
        let shown = CatOverlayBubble.links(links, textLength: text?.utf16.count ?? 0)
        bubblePaths = text == nil ? [] : shown.compactMap { $0["path"] as? String }
        if route == .grow {
            // A conversa da ilha leva as notas citadas (uma vez cada, na ordem) e a web, como o balão (revisão do T2441).
            var seen = Set<String>()
            let notes = shown.compactMap { d -> IslandKiwi.Link? in
                guard let t = d["text"] as? String, let p = d["path"] as? String, seen.insert(p).inserted else { return nil }
                return IslandKiwi.Link(text: t, path: p)
            }
            island?.kiwiBubble(text.map {
                IslandKiwi.Bubble(text: $0, error: error, ask: ask, progress: progress, heard: heard, links: notes,
                                  web: web.flatMap(IslandKiwi.Web.init(rawValue:)))
            })
            return
        }
        bubble = CatOverlayBubble.script(text: text, error: error, ask: ask, links: shown, summary: summary, progress: progress, heard: heard, web: web)
        if gate.shows { script("window.kiwiOverlay?.set({bubble: \(bubble)})") }
    }

    func hide(fadeMs: Double) {
        self.fadeMs = fadeMs
        if route != nil { island?.endKiwi() }
        if route == .grow {
            route = nil
            if reloadWhenHidden, let dir = loadedDir { _ = load(dir: dir, query: loadedQuery) }
            return
        }
        if gate.want(false) { dismiss() } else { route = nil }
    }

    /// A ilha ligou ou desligou, ou a forma do Kiwi mudou: a página do gato carrega de novo na posição certa (com o gato na
    /// tela, depois que ele sair).
    func islandChanged() {
        guard web != nil, let dir = loadedDir, loadedPlacement != wantedPlacement else { return }
        if gate.shows || route != nil { reloadWhenHidden = true } else { _ = load(dir: dir, query: loadedQuery) }
    }

    /// A posição da página: a do gato que sai da ilha, com ela ligada na forma B; senão a dos Ajustes.
    private var wantedPlacement: CatPlacement {
        guard let s = island?.settings, s.on, s.kiwi == .cat else { return placement }
        return .island
    }

    /// A posição da página que está carregada (a conta da janela tem de bater com a da página).
    private var active: CatPlacement { loadedPlacement ?? placement }

    func unload() {
        if route == .grow { island?.endKiwi() }
        route = nil
        _ = gate.want(false)
        bubble = "null"
        bubblePaths = []
        resetBubble()
        script("window.kiwiOverlay?.dispose()")
        panel?.orderOut(nil)
        parked = false
        web?.navigationDelegate = nil
        web?.configuration.userContentController.removeScriptMessageHandler(forName: CatPageMessages.name)
        web?.stopLoading()
        web = nil
        glass?.model.clear()
        glass = nil
        probeShown = false
        panel = nil
        pageLoaded = false
        pageReady = false
        pendingLoad = nil
    }

    /// A pílula do ditado entrou ou saiu: ela tem a vez.
    func setPillVisible(_ visible: Bool) {
        guard gate.pill(visible) else { return }
        if gate.shows { present() } else { dismiss() }
    }

    // MARK: - a janela

    /**
     A sondagem da ilha (T2441): o gato do probe só pode aparecer fora de todas as telas. Se a janela fosse cair numa tela
     de verdade (a ilha fora desta mesa, a ilha que parou no meio do pedido, ou um caminho novo), ela não vai, e a sondagem
     conta e falha. Quem decide é o lugar da janela, não a rota (revisão do T2441, #2850).
     */
    var refuseRealScreen: (() -> Void)?

    private func present() {
        guard enabled, let panel else { return }
        if parked {
            // Sai do estacionamento já transparente: nada pisca no lugar.
            panel.alphaValue = 0
            parked = false
        }
        // A janela já tem o espaço do balão aberto (spec #13378): o "ver mais" não mexe nela.
        let p = active
        let frame: CGRect
        if route == .cat, let island, let anchor = island.kiwiAnchor {
            frame = p.islandWindowFrame(visible: island.kiwiVisible, anchor: anchor)
        } else if p == .island {
            // A página do gato da ilha, com a ilha fora da vista (a tela cheia): no alto, no meio da tela.
            let v = targetVisibleFrame()
            frame = p.islandWindowFrame(visible: v, anchor: CGRect(x: v.midX - 1, y: v.maxY, width: 2, height: 0))
        } else {
            frame = p.windowFrame(visible: targetVisibleFrame())
        }
        // O gato sai de trás da ilha (a forma B): a janela nasce subida, com o corpo escondido, e desce.
        let slide = route == .cat && panel.alphaValue < 0.05 && !reducedMotion
        if let refuse = refuseRealScreen {
            let start = slide ? p.islandHiddenFrame(frame) : frame
            if NSScreen.screens.contains(where: { $0.frame.intersects(frame) || $0.frame.intersects(start) }) {
                refuse()
                return
            }
        }
        panel.setFrame(slide ? p.islandHiddenFrame(frame) : frame, display: false)
        let sala = Int(p.bubbleRoom(in: frame))
        // A largura do balão aberto (spec #17673): o espaço que a janela reservou para o lado.
        let largura = Int(p.openShellWidth(in: frame))
        script("window.kiwiOverlay?.set({estado: '\(Self.safe(estado))', visible: true, sala: \(sala), largura: \(largura), bubble: \(bubble)})")
        if !panel.isVisible { panel.orderFrontRegardless() }
        // O mouse sobre o gato mostra o × da cabeça, e só o balão e os × pegam o clique (spec #13378, #13380).
        trackMouse(true)
        if slide {
            move(panel, to: frame, alpha: 1, ms: Self.slideInMs, timing: CAMediaTimingFunction(controlPoints: 0.2, 1.3, 0.4, 1))
        } else {
            animate(panel, to: 1, ms: fadeMs)
        }
    }

    /// A descida do gato e a volta para dentro da ilha (a mola "surgir" e a "fechar", em curva).
    private static let slideInMs: Double = 450
    private static let slideOutMs: Double = 300
    private var reducedMotion: Bool {
        NSWorkspace.shared.accessibilityDisplayShouldReduceMotion || ProcessInfo.processInfo.environment["KIWI_REDUCE_MOTION"] == "1"
    }

    private func move(_ panel: NSPanel, to frame: CGRect, alpha: CGFloat, ms: Double, timing: CAMediaTimingFunction, done: (() -> Void)? = nil) {
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = ms / 1000
            ctx.timingFunction = timing
            panel.animator().setFrame(frame, display: true)
            panel.animator().alphaValue = alpha
        }, completionHandler: { MainActor.assumeIsolated { done?() } })
    }

    private func dismiss() {
        let fromIsland = route == .cat
        route = nil
        guard let panel, panel.isVisible, !parked else { return }
        // Pausa o desenho antes de a janela sumir; o balão sai com o gato.
        bubble = "null"
        bubblePaths = []
        resetBubble()
        script("window.kiwiOverlay?.set({visible: false, bubble: null})")
        let gone: () -> Void = { [weak self, weak panel] in
            guard let self, let panel, !self.gate.shows else { return }
            self.park(panel)
            // Os Ajustes da ilha mudaram com o gato na tela: a página nova, agora que ele saiu.
            if self.reloadWhenHidden, let dir = self.loadedDir { _ = self.load(dir: dir, query: self.loadedQuery) }
        }
        if fromIsland, !reducedMotion {
            // Volta para dentro da ilha.
            move(panel, to: active.islandHiddenFrame(panel.frame), alpha: 0, ms: Self.slideOutMs, timing: CAMediaTimingFunction(name: .easeIn), done: gone)
        } else {
            animate(panel, to: 0, ms: fadeMs, done: gone)
        }
    }

    // MARK: - o balão pega o clique (spec #13378)

    /// A página mediu o balão (`rect` nil é sem balão) e o × da cabeça. Com o gato na tela, a janela acompanha o mouse
    /// para pegar o clique só em cima deles (como o `LearnPanel`, #504).
    fileprivate func pageBubble(rect: CGRect?, open: Bool, close: CGRect?) {
        bubbleRect = rect
        bubbleOpen = rect != nil && open
        closeRect = close
        updateMouse()
    }

    /// A forma do balão para o vidro (spec #33, T539): a cada quadro em que ele muda; nil quando fecha. Só com o gato
    /// na tela (ou na janela fora da tela do `--cat-probe`): uma forma atrasada depois do `dismiss` não põe vidro sem
    /// balão (#674).
    fileprivate func pageGlass(_ shape: CatBubbleGlass?) {
        glass?.page(CatBubbleGlass.accepted(shape, showing: gate.shows || probeShown))
    }

    /// O vidro na tela agora, para o `--cat-probe`.
    var glassShape: CatBubbleGlass? { glass?.model.shown == true ? glass?.model.shape : nil }

    fileprivate func pageTouched() { if gate.shows { onTouch?() } }
    fileprivate func pageClosed() { if gate.shows { onClose?() } }
    fileprivate func pageLink(_ body: Any) {
        guard gate.shows, let url = CatOverlayBubble.link(body) else { return }
        NSWorkspace.shared.open(url)
        onTouch?()
    }

    fileprivate func pageWebOn() { if gate.shows { onWebOn?() } }

    /// Um clique numa nota citada na conversa da ilha (a forma A): o mesmo caminho do balão, só para uma nota mostrada.
    func islandOpenPath(_ path: String) {
        guard route == .grow, let path = CatOverlayBubble.openPath(path, shown: bubblePaths) else { return }
        onOpenPath?(path)
        onTouch?()
    }

    /// O [Ligar a pesquisa na web] da conversa da ilha: só quando ele está à vista.
    func islandWebOn() {
        guard route == .grow, island?.kiwi.kiwi.bubble?.web == .off else { return }
        onWebOn?()
    }

    fileprivate func pageOpenPath(_ body: Any) {
        guard gate.shows, let path = CatOverlayBubble.openPath(body, shown: bubblePaths) else { return }
        onOpenPath?(path)
        onTouch?()
    }

    private func resetBubble() {
        glass?.page(nil)
        bubbleRect = nil
        bubbleOpen = false
        closeRect = nil
        held = false
        bubbleHover = false
        mouseWasDown = false
        if catHover {
            catHover = false
            script("window.kiwiOverlay?.set({catHover: false})")
        }
        trackMouse(false)
    }

    private func trackMouse(_ on: Bool) {
        guard on else {
            mouseTimer?.invalidate()
            mouseTimer = nil
            panel?.ignoresMouseEvents = true
            return
        }
        guard mouseTimer == nil else { return }
        let timer = Timer(timeInterval: 1.0 / 30, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.updateMouse() }
        }
        RunLoop.main.add(timer, forMode: .common)
        mouseTimer = timer
    }

    private func updateMouse() {
        guard let panel, mouseTimer != nil else {
            setHeld(false)
            return
        }
        let mouse = pointer()
        let hover = CatOverlayBubble.catHover(panel: panel.frame, cat: active.catRect(in: panel.frame), close: closeRect, showing: catHover, mouse: mouse)
        if hover != catHover {
            catHover = hover
            if !hover { closeRect = nil }
            script("window.kiwiOverlay?.set({catHover: \(hover)})")
        }
        let overBubble = CatOverlayBubble.takesClick(panel: panel.frame, rect: bubbleRect, mouse: mouse)
        if overBubble != bubbleHover {
            bubbleHover = overBubble
            script("window.kiwiOverlay?.set({bubbleHover: \(overBubble)})")
        }
        // O "Ver mais" aberto fica até o ×, o Esc ou um clique fora (spec #32534). O clique fora passa ao app de trás,
        // e o helper só o vê pelo estado do botão, sem permissão.
        let down = NSEvent.pressedMouseButtons & 1 != 0
        if CatOverlayBubble.clickedOutside(open: bubbleOpen, pressed: down, wasPressed: mouseWasDown, overBubble: overBubble) {
            script("window.kiwiOverlay?.collapse()")
        }
        mouseWasDown = down
        let take = overBubble || (catHover && CatOverlayBubble.takesClick(panel: panel.frame, rect: closeRect, mouse: mouse))
        if panel.ignoresMouseEvents == take { panel.ignoresMouseEvents = !take }
        setHeld(CatOverlayBubble.holds(open: bubbleOpen, overBubble: overBubble, catHover: catHover, bubbleShown: bubbleRect != nil))
    }

    /// O Esc pode fechar o balão agora (spec #32534, #32777): o tap de atalhos só o engole nessa hora.
    var escapeArmed: Bool {
        gate.shows && mouseTimer != nil
            && CatOverlayBubble.escapeArmed(bubbleShown: bubbleRect != nil, catHover: catHover, overBubble: bubbleHover)
    }

    /// O Esc com o mouse no gato ou no balão: fecha o "Ver mais", ou o balão, como o × dele.
    func escape() {
        guard escapeArmed else { return }
        script("window.kiwiOverlay?.escape()")
    }

    private func setHeld(_ on: Bool) {
        guard on != held else { return }
        held = on
        onHold?(on)
    }

    /// Entre os pedidos: fora de todas as telas e transparente, mas na frente, para a página seguir pronta (pausada).
    private var parked = false
    private func park(_ panel: NSPanel) {
        panel.alphaValue = 0
        panel.setFrameOrigin(CGPoint(x: -20_000, y: -20_000))
        panel.orderFrontRegardless()
        parked = true
    }

    /// Fora da tela, a janela conta como coberta, e o WebKit pararia a página (como uma aba escondida).
    private static func keepRunningWhenCovered(_ web: WKWebView) {
        let selector = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
        guard web.responds(to: selector) else { return }
        typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
        unsafeBitCast(web.method(for: selector), to: Setter.self)(web, selector, false)
    }

    /// Anima a partir da opacidade de agora: uma volta no meio da saída não pisca. Com o Reduzir movimento, sem
    /// animação, nos mesmos tempos.
    private func animate(_ panel: NSPanel, to alpha: CGFloat, ms: Double, done: (() -> Void)? = nil) {
        let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if reduced || ms <= 0 {
            let apply = { panel.alphaValue = alpha; done?() }
            if ms > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000) { apply() } } else { apply() }
            return
        }
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = ms / 1000
            ctx.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            panel.animator().alphaValue = alpha
        }, completionHandler: { MainActor.assumeIsolated { done?() } })
    }

    /// A área útil da tela em que a pessoa trabalha: a da janela do app da frente (sem permissão nova: só os limites
    /// das janelas), senão a do mouse.
    private func targetVisibleFrame() -> CGRect {
        let screens = NSScreen.screens
        let frames = screens.map(\.frame)
        let index = CatOverlayLayout.screen(screens: frames, frontWindow: frontWindowFrame(), mouse: NSEvent.mouseLocation)
        return index.map { screens[$0].visibleFrame } ?? NSScreen.main?.visibleFrame ?? .zero
    }

    /// A maior janela do app da frente, em coordenadas do AppKit (origem embaixo à esquerda).
    private func frontWindowFrame() -> CGRect? {
        guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier,
              let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
        else { return nil }
        let top = NSScreen.screens.first?.frame.maxY ?? 0
        let rects = list.compactMap { info -> CGRect? in
            guard (info[kCGWindowOwnerPID as String] as? pid_t) == pid, (info[kCGWindowLayer as String] as? Int) == 0,
                  let b = info[kCGWindowBounds as String] as? [String: CGFloat],
                  let x = b["X"], let y = b["Y"], let w = b["Width"], let h = b["Height"] else { return nil }
            return CGRect(x: x, y: top - y - h, width: w, height: h)
        }
        return rects.max { $0.width * $0.height < $1.width * $1.height }
    }

    private func makePanel(size: CGSize) -> CatOverlayPanel {
        let panel = CatOverlayPanel(
            contentRect: CGRect(origin: CGPoint(x: -10_000, y: -10_000), size: size),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.animationBehavior = .none
        // O gato aparece na gravação de tela como o resto da tela (nada de esconder de quem grava a reunião).
        panel.sharingType = .readOnly
        return panel
    }

    private func script(_ js: String) {
        guard pageReady, let web else { return }
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    /// Só os nomes de estado conhecidos chegam ao script.
    private static func safe(_ estado: String) -> String {
        ["repouso", "acordou", "ouvindo", "thinking", "agindo", "pronto", "erro"].contains(estado) ? estado : "thinking"
    }

    // MARK: - o `--cat-probe` (a prova da página fechada e a medida, fora da tela)

    /// Roda um script na página e espera o resultado (uma Promise também).
    func evaluate(_ js: String) async throws -> Any? {
        guard let web else { return nil }
        return try await web.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
    }

    /// Põe a janela na frente, mas fora de todas as telas: o WebKit desenha como se o gato estivesse à vista, e nada
    /// aparece na tela de ninguém.
    func showOffscreen() {
        guard let panel else { return }
        panel.alphaValue = 1
        probeShown = true
    }

    /// `--glass-probe` (T1298): a janela, para o print fora da tela.
    var probePanel: NSWindow? { panel }

    /// O corpo do gato na tela, para a sondagem pôr o ponteiro em cima dele.
    var probeCatRect: CGRect? { panel.map { active.catRect(in: $0.frame) } }

    /// O processo `WebContent` da página, para a CPU do `--glass-probe`.
    var webProcess: pid_t? { (web?.value(forKey: "_webProcessIdentifier") as? NSNumber).map { pid_t($0.int32Value) } }

    /// A janela do `--cat-probe` está à vista, fora da tela.
    private var probeShown = false

    // MARK: - WKNavigationDelegate: só o carregamento inicial da própria página

    nonisolated func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        MainActor.assumeIsolated {
            let url = action.request.url
            let initial = !pageLoaded && url?.scheme == CatPageScheme.scheme && url?.host == CatPageScheme.host
                && url?.path == pendingLoad?.path
            decisionHandler(initial ? .allow : .cancel)
            if !initial { log?("cat overlay: navigation refused: \(url?.scheme ?? "?")") }
        }
    }

    nonisolated func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        MainActor.assumeIsolated { pageLoaded = true }
    }

    /// A página avisou que está pronta (T1965): o estado de agora vai a ela. Uma vez por `load`.
    fileprivate func pageIsReady() {
        guard web != nil, !pageReady else { return }
        pageReady = true
        // Pronta e pausada até o primeiro `show`.
        script("window.kiwiOverlay?.set({visible: false})")
        // Com o vidro, a página tira o fundo e o rabicho do balão e manda a forma (spec #33, T539).
        if glass != nil { script("window.kiwiOverlay?.set({glass: \(KiwiGlass.on)})") }
        // Uma paleta que chegou enquanto a página carregava (a URL leva a de antes).
        if let cor { script("window.kiwiOverlay?.set({cor: '\(cor)'})") }
        // E uma língua que mudou enquanto ela carregava (T29351).
        script(CatOverlayLang.script(HelperLocale.code))
        if gate.shows { present() }
        onLoaded?()
    }
}

/// A janela nunca vira a de teclado: o primeiro clique no balão ("ver mais") tem de valer (spec #13378).
final class CatWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// As mensagens da página (spec #13378): só o retângulo do balão e se ele está aberto. Fraco, para a página não segurar
/// o `CatOverlay` (o `WKUserContentController` segura quem recebe).
final class CatPageMessages: NSObject, WKScriptMessageHandler {
    static let name = "kiwiCat"
    private weak var overlay: CatOverlay?

    init(_ overlay: CatOverlay) { self.overlay = overlay }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let body = message.body as? [String: Any]
        // Uma mensagem por vez: um toque, o ×, um link, ou as medidas (o balão e o × da cabeça).
        // A página pronta (T1965): o `window.kiwiOverlay` existe, e o helper manda o estado de agora.
        if body?["ready"] as? Bool == true { return MainActor.assumeIsolated { overlay?.pageIsReady() } }
        if body?["touch"] as? Bool == true { return MainActor.assumeIsolated { overlay?.pageTouched() } }
        if body?["closed"] as? Bool == true { return MainActor.assumeIsolated { overlay?.pageClosed() } }
        // Um link do balão que a pessoa clicou (spec #17679): abre no app padrão, só http(s) e mailto.
        if let link = body?["link"] { return MainActor.assumeIsolated { overlay?.pageLink(link) } }
        // Um caminho da pasta (spec #17683): o `kiwi-file:` do balão, só se veio nos links dele; quem abre é o app.
        if let path = body?["openPath"] { return MainActor.assumeIsolated { overlay?.pageOpenPath(path) } }
        // O [Ligar a pesquisa na web] (spec #104, T235): só o clique; quem confere o balão e liga é o app.
        if body?["webOn"] as? Bool == true { return MainActor.assumeIsolated { overlay?.pageWebOn() } }
        // A forma do balão para o vidro (spec #33, T539), junto com as medidas ou sozinha: sozinha, as medidas ficam.
        if let body, body.keys.contains("glass") {
            let shape = CatBubbleGlass.parse(body["glass"])
            MainActor.assumeIsolated { overlay?.pageGlass(shape) }
            if !body.keys.contains("bubble") { return }
        }
        let rect = CatOverlayBubble.rect(body?["bubble"])
        let open = body?["open"] as? Bool ?? false
        let close = CatOverlayBubble.rect(body?["close"])
        MainActor.assumeIsolated { overlay?.pageBubble(rect: rect, open: open, close: close) }
    }
}

/// Nunca vira a janela principal nem a de teclado: o foco fica no app em que a pessoa digita.
final class CatOverlayPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
