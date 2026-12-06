import AppKit
import IOKit.ps
import KiwiHelperCore
import SwiftUI

/// A ilha do Kiwi no notch (spec #1957, fase 2, T2439). Sala limpa: escrita só a partir da descrição de comportamento do
/// T1968 e do lab `lab/ilha/` do T1969, por quem nunca viu o código de referência.
///
/// Um painel sem borda que não ativa o app, de tamanho fixo, centrado no alto da tela escolhida. Só a forma anima dentro
/// dele, e só ela pega o hover e o clique: o resto deixa passar para a barra de menus e o app da frente.
///
/// **Parada, nada roda:** o ponteiro chega pelos avisos do sistema (`NSEvent` global e local, só quando ele se mexe), a
/// bateria pelo aviso do IOKit, a data pelo aviso da virada do dia. O único relógio é o do hover (0,3 s, 0,1 s), e só
/// enquanto há um prazo. Fora isso, o tempo da gravação anda no próprio `Text(_:style: .timer)`.
///
/// Na tela cheia, onde a barra de menus some, a ilha não aparece (sem o `fullScreenAuxiliary`): só APIs públicas.
///
/// Tudo na thread principal.
@MainActor
final class Island {
    /// Um atalho apertado (o `Helper` faz a ação de hoje).
    var onShortcut: ((IslandShortcut) -> Void)?
    /// O Pausar e o Parar da gravação.
    var onPauseMine: (() -> Void)?
    var onStopRecording: (() -> Void)?
    /// A ilha apareceu ou saiu (ligada e desligada nos Ajustes).
    var onVisibleChange: ((Bool) -> Void)?
    /// O Kiwi (T2441): o pedido do campo, o fechar da conversa (o Esc, o clique fora, o mouse saindo), a pessoa com a resposta (o ponteiro na ilha) e a forma do gato
    /// trocada nos Ajustes (a página dele carrega de novo).
    var onKiwiAsk: ((String) -> Void)?
    var onKiwiClose: (() -> Void)?
    var onKiwiHold: ((Bool) -> Void)?
    var onKiwiFormChange: (() -> Void)?
    /// Um clique numa nota citada, e no [Ligar a pesquisa na web], na conversa da ilha (o `CatOverlay` confere e avisa o app).
    var onKiwiOpenPath: ((String) -> Void)?
    var onKiwiWebOn: (() -> Void)?

    let kiwi = IslandKiwiState()
    /// A conversa está na ilha (o campo, um pedido ou o gato de fora).
    private(set) var kiwiShown = false
    fileprivate func kiwiShownSet() { kiwiShown = true }
    var kiwiHeld = false
    var kiwiPending: Timer?
    /// O monitor do clique em outro app, só com o campo aberto (ele fecha o campo).
    private(set) var kiwiClickMonitor: Any?
    /// O monitor do clique em outro app com a resposta à vista (ele a fecha, spec #4418, parte 4).
    private(set) var kiwiAnswerClickMonitor: Any?
    /// Como o monitor do clique é ligado e desligado. A sondagem troca pelos de mentira: o clique de quem usa o Mac em
    /// outro app não fecha o campo da sondagem, e ela confere quando o monitor liga e desliga.
    var watchClicks: (@escaping @MainActor () -> Void) -> Any? = { fn in
        NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { _ in MainActor.assumeIsolated { fn() } }
    }
    var unwatchClicks: (Any) -> Void = { NSEvent.removeMonitor($0) }

    /// False no `--headless` (T1739): nada chega à tela.
    var enabled = true

    let state = IslandViewState()
    private(set) var settings = IslandSettings.defaults
    fileprivate var panel: IslandPanel?
    private var hover = IslandHover()
    private var monitors: [Any] = []
    private var observers: [NSObjectProtocol] = []
    private var deadline: Timer?
    private var batterySource: CFRunLoopSource?
    /// As atividades, a do topo por último.
    private var scenes: [IslandScene] = []
    private var recording: IslandRecording?
    private var savedTimer: Timer?
    /// A próxima gravação que começar é só o áudio do Mac (o atalho da ilha).
    var nextIsMacAudio = false
    /// Só para a sondagem fora da tela: a tela inventada, e o painel onde ela o põe.
    var fixedScreen: IslandScreen?
    var placeWindow: ((NSWindow, CGRect) -> Void)?
    /// O ponteiro, para a sondagem (o de verdade, fora dela).
    var pointer: () -> CGPoint = { NSEvent.mouseLocation }

    init() {
        kiwi.onSubmit = { [weak self] text in self?.submitKiwi(text) }
        kiwi.onCancel = { [weak self] in self?.cancelKiwiField() }
        kiwi.onOpenPath = { [weak self] path in self?.onKiwiOpenPath?(path) }
        kiwi.onWebOn = { [weak self] in self?.onKiwiWebOn?() }
        state.onShapeTap = { [weak self] in self?.click() }
        state.onShortcut = { [weak self] s in self?.shortcut(s) }
        state.onPress = { [weak self] id in self?.press(id) }
    }

    var isShowing: Bool { running && panel?.isVisible == true }
    var stage: IslandStage { hover.stage }
    var isOn: Bool { enabled && settings.on }

    // MARK: - Os Ajustes

    /// O `config.set {island}`. Ligada, a ilha aparece; desligada, sai, e a pílula e a janela do Kiwi seguem como hoje.
    func apply(_ next: IslandSettings) {
        let formChanged = next.on != settings.on || next.kiwi != settings.kiwi
        settings = next
        kiwi.form = next.kiwi
        if formChanged { onKiwiFormChange?() }
        refreshAppearance()
        if isOn, !running { start() }
        if !isOn, running { stop() }
    }

    /// A ilha está de pé. Só depois do primeiro `config.set {island}`: um app que não manda o campo nunca a vê, e uma ilha
    /// desligada nos Ajustes não pisca na abertura.
    private(set) var running = false

    /// A aparência que vale agora: o vidro sem o vidro do sistema (o "Reduzir transparência", o macOS antes do 26) é a preta.
    func refreshAppearance() {
        let rules = IslandAccessibility(reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion, glass: KiwiGlass.on)
        state.appearance = rules.appearance(settings.appearance)
        state.reduceMotion = rules.reduceMotion || ProcessInfo.processInfo.environment["KIWI_REDUCE_MOTION"] == "1"
    }

    // MARK: - A API das atividades (partes B e C)

    /// Põe uma atividade na ilha, ou troca a de mesmo id. A forma vai ao tamanho que ela pede, com a mola de crescer.
    func present(_ scene: IslandScene, animation: Animation = IslandStyle.crescer) {
        if let i = scenes.firstIndex(where: { $0.id == scene.id }) { scenes[i] = scene } else { scenes.append(scene) }
        publish(animation)
    }

    /// Tira a atividade; a forma volta ao repouso (ou à de baixo, se houver outra).
    func dismiss(id: String, animation: Animation = IslandStyle.fechar) {
        guard scenes.contains(where: { $0.id == id }) else { return }
        scenes.removeAll { $0.id == id }
        publish(animation)
    }

    /// Fecha o painel aberto, sem esperar o ponteiro sair (depois de um atalho, o ✓ do ditado).
    func closePanel() {
        hover.close(now: Self.now)
        publish(IslandStyle.contentOut)
        schedule()
    }

    // MARK: - A gravação, pelo detector das reuniões

    /// O detector diz a gravação de agora (`nil`: nenhuma). Quem começou não importa: a ilha, o atalho, o pop-up, o app.
    func meetingRecording(_ now: (since: TimeInterval, minePaused: Bool)?) {
        let t = Self.now
        if let now {
            if var r = recording, r.isRecording {
                r.setMinePaused(now.minePaused)
                recording = r
            } else {
                let kind: IslandRecording.Kind = nextIsMacAudio ? .macAudio : .meeting
                nextIsMacAudio = false
                recording = IslandRecording(kind: kind, since: now.since, minePaused: now.minePaused)
                savedTimer?.invalidate()
            }
        } else if var r = recording, r.isRecording {
            r.stop(now: t)
            recording = r
            // Os controles somem com a forma, e a ilha volta às asas com o "Salva", que fica 1,2 s.
            if hover.stage == .open { hover.collapse(inside: hits(pointer())) }
            schedule()
            savedTimer?.invalidate()
            savedTimer = Timer.scheduledTimer(withTimeInterval: IslandRecording.savedFor, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated { self?.savedGone() }
            }
        } else {
            return
        }
        state.recording = recording?.isRecording == true
        showRecording(animation: IslandStyle.surgir)
    }

    private func savedGone() {
        savedTimer = nil
        guard let r = recording, r.gone(now: Self.now + 0.01) else { return }
        recording = nil
        state.recording = false
        dismiss(id: IslandRecordingScene.id)
    }

    private func showRecording(animation: Animation) {
        guard let r = recording else { return }
        let scene = IslandRecordingScene.make(r, now: Self.now, notch: state.screen.hasNotch, state: state,
                                              onPause: { [weak self] in self?.onPauseMine?() },
                                              onStop: { [weak self] in self?.onStopRecording?() })
        present(scene, animation: animation)
    }

    // MARK: - Aparecer e sair

    private func start() {
        running = true
        let panel = self.panel ?? makePanel()
        self.panel = panel
        place()
        readBattery()
        readDate()
        watch()
        state.contentShown = false
        state.stage = .rest
        hover = IslandHover()
        publish(nil)
        panel.orderFrontRegardless() // aparece sem ativar o app nem pegar o teclado
        onVisibleChange?(true)
    }

    private func stop() {
        endKiwi()
        running = false
        unwatch()
        deadline?.invalidate()
        deadline = nil
        panel?.orderOut(nil)
        onVisibleChange?(false)
    }

    /// A tela e a janela de novo: no começo e a cada mudança de monitor (cada tela tem o seu notch).
    private func place() {
        guard let panel else { return }
        let screen: IslandScreen
        if let fixedScreen {
            screen = fixedScreen
        } else {
            let screens = NSScreen.screens
            let infos = screens.map(Self.info)
            // A escolhida é a do próprio Mac (a do notch); senão a principal, e assim por diante (T1968, seção 5).
            let chosen = infos.firstIndex(where: \.hasNotch)
            let main = NSScreen.main.flatMap { m in screens.firstIndex(of: m) }
            guard let i = IslandLayout.pickScreen(infos, chosen: chosen, main: main) else { return }
            screen = infos[i]
        }
        state.screen = screen
        let frame = IslandLayout.windowFrame(on: screen)
        if let placeWindow { placeWindow(panel, frame) } else { panel.setFrame(frame, display: false) }
        publish(nil)
    }

    static func info(_ s: NSScreen) -> IslandScreen {
        IslandScreen(frame: s.frame, visibleFrame: s.visibleFrame, safeTop: s.safeAreaInsets.top,
                     leftArea: s.auxiliaryTopLeftArea, rightArea: s.auxiliaryTopRightArea)
    }

    // MARK: - O ponteiro, o clique e os botões

    private static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    /// O ponteiro se mexeu: está na forma? Só ela pega o mouse; fora dela, a janela deixa passar.
    func pointerMoved() {
        guard running else { return }
        let inside = hits(pointer())
        panel?.ignoresMouseEvents = !inside
        if inside, !hover.inside {
            hover.enter(now: Self.now)
            publish(IslandStyle.surgir)
            kiwiPointer(inside: true)
        } else if !inside, hover.inside {
            hover.exit(now: Self.now)
            kiwiPointer(inside: false)
        }
        schedule()
    }

    private func hits(_ p: CGPoint) -> Bool {
        IslandLayout.hits(p, shape: state.shape, screen: state.screen, extra: scenes.last?.outsideFrame)
    }

    func click() {
        guard hover.stage != .open else { return }
        hover.click(now: Self.now)
        publish(IslandStyle.crescer)
        schedule()
    }

    private func press(_ id: String?) {
        withAnimation(IslandStyle.anim(id == nil ? IslandStyle.soltar : IslandStyle.apertar, reduceMotion: state.reduceMotion)) {
            state.pressed = id
        }
    }

    private func shortcut(_ s: IslandShortcut) {
        guard s.available(recording: recording?.isRecording == true) else { return }
        closePanel()
        if s == .macAudio { nextIsMacAudio = true }
        onShortcut?(s)
    }

    // MARK: - O relógio do hover

    /// Um timer só para o próximo prazo do hover; sem prazo, nenhum.
    private func schedule() {
        deadline?.invalidate()
        deadline = nil
        guard let at = hover.nextDeadline else { return }
        let timer = Timer(timeInterval: max(0.005, at - Self.now), repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.fire() }
        }
        RunLoop.main.add(timer, forMode: .common)
        deadline = timer
    }

    private func fire() {
        deadline = nil
        let before = (hover.stage, hover.contentShown)
        let inside = hits(pointer())
        if hover.tick(now: Self.now, inside: inside) {
            let anim: Animation
            switch (before, hover.stage, hover.contentShown) {
            case ((.peek, _), .open, _): anim = IslandStyle.crescer
            case ((.open, false), .open, true): anim = IslandStyle.content
            case ((.open, true), .open, false): anim = IslandStyle.contentOut
            default: anim = IslandStyle.fechar
            }
            panel?.ignoresMouseEvents = !hits(pointer())
            publish(anim)
        }
        schedule()
    }

    // MARK: - Publicar

    /// A forma e o conteúdo de agora, na view, com a mola dada (nil: sem animação).
    private func publish(_ animation: Animation?) {
        let top = scenes.last
        let shape = IslandLayout.shape(state.screen, stage: hover.stage, activity: top?.size)
        let apply = { [state, hover] in
            state.scene = top
            state.stage = hover.stage
            state.contentShown = hover.contentShown
            state.shape = shape
        }
        if let animation {
            withAnimation(IslandStyle.anim(animation, reduceMotion: state.reduceMotion), apply)
        } else {
            apply()
        }
    }

    // MARK: - Os avisos do sistema

    private func watch() {
        guard monitors.isEmpty else { return }
        if fixedScreen == nil {
            if let m = NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged], handler: { [weak self] _ in
                MainActor.assumeIsolated { self?.pointerMoved() }
            }) { monitors.append(m) }
            if let m = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .mouseExited], handler: { [weak self] e in
                MainActor.assumeIsolated { self?.pointerMoved() }
                return e
            }) { monitors.append(m) }
        }
        let center = NotificationCenter.default
        let ws = NSWorkspace.shared.notificationCenter
        observers = [
            center.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.place() }
            },
            center.addObserver(forName: .NSCalendarDayChanged, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.readDate() }
            },
            ws.addObserver(forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
                // O `KiwiGlass` lê o mesmo aviso; a ilha lê depois dele.
                DispatchQueue.main.async { MainActor.assumeIsolated { self?.refreshAppearance() } }
            },
        ]
        let context = Unmanaged.passUnretained(self).toOpaque()
        if let source = IOPSNotificationCreateRunLoopSource({ context in
            guard let context else { return }
            let island = Unmanaged<Island>.fromOpaque(context).takeUnretainedValue()
            MainActor.assumeIsolated { island.readBattery() }
        }, context)?.takeRetainedValue() {
            CFRunLoopAddSource(CFRunLoopGetMain(), source, .defaultMode)
            batterySource = source
        }
    }

    private func unwatch() {
        monitors.forEach(NSEvent.removeMonitor)
        monitors = []
        observers.forEach { NotificationCenter.default.removeObserver($0); NSWorkspace.shared.notificationCenter.removeObserver($0) }
        observers = []
        if let batterySource { CFRunLoopRemoveSource(CFRunLoopGetMain(), batterySource, .defaultMode) }
        batterySource = nil
    }

    /// A língua do app mudou: a data e os textos de novo.
    func localeChanged() {
        readDate()
        if recording != nil { showRecording(animation: IslandStyle.content) }
        if kiwiShown { showKiwi(IslandStyle.content) }
    }

    /// Só a sondagem fora da tela: valores inventados no lugar dos do Mac.
    var fakeInfo: (date: String, battery: IslandBattery?)?

    private func readDate() {
        if let fakeInfo { state.date = fakeInfo.date; return }
        state.date = IslandInfo.date(Date(), locale: HelperLocale.code)
    }

    private func readBattery() {
        if let fakeInfo { state.battery = fakeInfo.battery; return }
        guard let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),
              let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef] else { state.battery = nil; return }
        state.battery = list.lazy.compactMap { source in
            (IOPSGetPowerSourceDescription(info, source)?.takeUnretainedValue() as? [String: Any]).flatMap(IslandBattery.init(description:))
        }.first
    }

    // MARK: - Para a sondagem (`--island-probe`)

    var panelForProbe: NSWindow? { panel }
    /// Há um prazo do hover esperando (parada, não pode haver).
    var hasDeadline: Bool { deadline != nil }

    /// Um "saiu" como o que o macOS manda quando a forma muda debaixo do ponteiro parado.
    func pointerMovedFalseExit() {
        hover.exit(now: Self.now)
        schedule()
    }

    // MARK: - O painel

    private func makePanel() -> IslandPanel {
        let panel = IslandPanel(contentRect: CGRect(origin: .zero, size: IslandLayout.window),
                                styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false // a forma desenha a própria, só quando cresce
        panel.ignoresMouseEvents = true // até o ponteiro estar na forma
        panel.acceptsMouseMovedEvents = true
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        // Um pouco acima da barra de menus, para ficar por cima dela e do notch.
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)
        // Em todas as mesas, parada no Mission Control, fora do ⌘Tab. Sem `fullScreenAuxiliary`: na tela cheia, não aparece.
        panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        panel.isReleasedWhenClosed = false
        panel.animationBehavior = .none
        let host = IslandHostingView(rootView: IslandView(state: state))
        host.frame = CGRect(origin: .zero, size: IslandLayout.window)
        panel.contentView = host
        return panel
    }
}

// MARK: - O Kiwi (spec #1957, parte C, T2441)

extension Island {
    /// Quem mostra o Kiwi agora: a ilha, numa das formas, ou a janela do gato de hoje (nil). A ilha só pega quando está à
    /// vista nesta mesa (na tela cheia ela some) e sem o campo aberto (um pedido de rotina não toma o lugar dele).
    var kiwiRoute: IslandKiwiForm? {
        guard !kiwi.kiwi.field else { return nil }
        return IslandKiwiLayout.route(settings: settings, running: running, onActiveSpace: panel?.isOnActiveSpace ?? false)
    }

    /// O atalho Kiwi, com o agente pronto (o app manda o `island.kiwi {open}`): o campo na ilha. Só agora ela pega o teclado.
    func openKiwiField() {
        guard running else { return }
        kiwiPending?.invalidate()
        kiwiPending = nil
        kiwi.kiwi = IslandKiwi(field: true)
        kiwi.draft = ""
        showKiwi(IslandStyle.crescer)
        takeKeyboard(true)
    }

    /// O que o app diz quando o pedido do campo não saiu (o agente ocupado, por exemplo): a linha no lugar do pensando, e
    /// a ilha volta ao ponto depois do tempo de ler.
    func kiwiFieldError(_ text: String) {
        guard kiwiShown else { return }
        kiwiPending?.invalidate()
        kiwi.kiwi = IslandKiwi(question: kiwi.kiwi.question, mood: .error, bubble: .init(text: text, error: true))
        showKiwi(IslandStyle.crescer)
        kiwiPending = Timer.scheduledTimer(withTimeInterval: 2.2 + Double(text.count) / 18, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.endKiwi() }
        }
    }

    fileprivate func submitKiwi(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard kiwi.kiwi.field, !t.isEmpty else { return }
        takeKeyboard(false)
        kiwi.kiwi = IslandKiwi(question: t)
        kiwi.draft = ""
        showKiwi(kiwi.form == .grow ? IslandStyle.content : IslandStyle.fechar)
        onKiwiAsk?(t)
        // O app não mostrou nada (o agente não respondeu ao pedido): a ilha não fica esperando para sempre.
        kiwiPending = Timer.scheduledTimer(withTimeInterval: 12, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.endKiwi() }
        }
    }

    fileprivate func cancelKiwiField() {
        guard kiwi.kiwi.field else { return }
        endKiwi()
    }

    // MARK: O gato do app, levado à ilha (o `CatOverlay` manda)

    /// Um pedido começou (o `catOverlay.show`): o ponto e o andamento nas asas e, na forma A, a conversa embaixo.
    func kiwiShow(estado: String) {
        kiwiPending?.invalidate()
        kiwiPending = nil
        var k = kiwi.kiwi
        k.field = false
        k.mood = IslandKiwi.Mood(estado: estado)
        kiwi.kiwi = k
        showKiwi(kiwiShown ? IslandStyle.content : IslandStyle.surgir)
    }

    func kiwiState(estado: String) {
        guard kiwiShown else { return }
        let mood = IslandKiwi.Mood(estado: estado)
        guard mood != kiwi.kiwi.mood else { return }
        kiwi.kiwi.mood = mood
        showKiwi(IslandStyle.content)
    }

    /// O balão (a forma A): o andamento, a resposta, o erro ou a pergunta "Precisa de mais alguma coisa?". `nil` tira.
    func kiwiBubble(_ bubble: IslandKiwi.Bubble?) {
        guard kiwiShown, bubble != kiwi.kiwi.bubble else { return }
        kiwi.kiwi.bubble = bubble
        showKiwi(IslandStyle.crescer)
    }

    /// O gato saiu (o `catOverlay.hide`), ou a ilha desligou: a ilha volta ao ponto.
    func endKiwi() {
        kiwiPending?.invalidate()
        kiwiPending = nil
        takeKeyboard(false)
        watchAnswerClicks(false)
        if kiwiHeld {
            kiwiHeld = false
            onKiwiHold?(false)
        }
        guard kiwiShown else { return }
        kiwiShown = false
        // A cena que sai leva a foto dela (o pedido e a resposta continuam na saída); o modelo zera para o próximo.
        dismiss(id: IslandKiwiScene.id)
        kiwi.kiwi = IslandKiwi()
    }

    fileprivate func showKiwi(_ animation: Animation) {
        kiwiShownSet()
        present(IslandKiwiScene.make(kiwi, notch: state.screen.hasNotch, reduceMotion: state.reduceMotion), animation: animation)
        watchAnswerClicks(answerShown)
    }

    /// A pessoa está com a resposta (o ponteiro na conversa): o app segura a saída do Kiwi, como no balão do gato. O
    /// ponteiro que sai da ilha com a resposta à vista a fecha (spec #4418, parte 4, harry #4943).
    func kiwiPointer(inside: Bool) {
        if inside, kiwiShown, kiwi.form == .grow, kiwi.kiwi.bubble != nil, !kiwiHeld {
            kiwiHeld = true
            onKiwiHold?(true)
        } else if !inside {
            if kiwiHeld {
                kiwiHeld = false
                onKiwiHold?(false)
            }
            if answerShown { closeKiwi() }
        }
    }

    // MARK: Fechar sem o ✕ (spec #4418, parte 4, harry #4943)

    /// A resposta pronta na conversa da ilha: o clique fora e o mouse saindo a fecham.
    private var answerShown: Bool { IslandKiwiClose.answer(kiwi.kiwi, form: kiwi.form, shown: kiwiShown) }

    /// O Esc pode fechar a conversa agora: ela na ilha e o ponteiro nela. O tap de atalhos só engole o Esc nessa hora.
    var kiwiEscapeArmed: Bool {
        running && IslandKiwiClose.escape(kiwi.kiwi, form: kiwi.form, shown: kiwiShown, pointerInside: hover.inside)
    }

    /// O Esc com o ponteiro na conversa: fecha, como o ✕ fazia (no meio do pedido, o app o cancela).
    func kiwiEscape() {
        guard kiwiEscapeArmed else { return }
        closeKiwi()
    }

    /// O `catOverlay.close`: o app tira o Kiwi (o `catOverlay.hide` chega e o `endKiwi` volta a ilha ao ponto). O que o
    /// app ainda não mostrou (o erro do campo, a espera do pedido) a ilha mesma tira.
    private func closeKiwi() {
        watchAnswerClicks(false)
        onKiwiClose?()
        if kiwiPending != nil { endKiwi() }
    }

    /// O clique em outro app com a resposta à vista. O clique na própria ilha não chega aqui: o monitor global só vê os
    /// cliques que vão a outros apps.
    private func watchAnswerClicks(_ on: Bool) {
        if on, kiwiAnswerClickMonitor == nil {
            kiwiAnswerClickMonitor = watchClicks { [weak self] in
                guard let self, self.answerShown else { return }
                self.closeKiwi()
            }
        } else if !on, let m = kiwiAnswerClickMonitor {
            unwatchClicks(m)
            kiwiAnswerClickMonitor = nil
        }
    }

    /// O teclado, só com o campo aberto: o painel aceita ser a janela de teclado (`allowsKey`), e um clique em outro app
    /// fecha o campo. O estado é o mesmo na tela e fora dela; fora da tela (a sondagem), só o `makeKey()` não acontece,
    /// porque o painel tiraria o teclado do app da frente de quem usa o Mac.
    private func takeKeyboard(_ on: Bool) {
        guard let panel else { return }
        panel.allowsKey = on
        if on {
            panel.ignoresMouseEvents = false
            if fixedScreen == nil { panel.makeKey() }
            kiwi.focusTick += 1
            if kiwiClickMonitor == nil {
                kiwiClickMonitor = watchClicks { [weak self] in self?.cancelKiwiField() }
            }
        } else {
            if let m = kiwiClickMonitor { unwatchClicks(m) }
            kiwiClickMonitor = nil
            if panel.isKeyWindow { panel.resignKey() }
        }
    }

    /// Para a sondagem: o painel aceita o teclado agora?
    var allowsKeyboard: Bool { panel?.allowsKey ?? false }

    // MARK: De onde o gato sai (a forma B)

    /// A ilha nas asas do Kiwi, na tela (nas coordenadas de verdade da janela): o gato sai de baixo dela.
    var kiwiAnchor: CGRect? {
        guard running, panel != nil else { return nil }
        let shape = IslandLayout.shape(state.screen, stage: .rest, activity: IslandKiwiLayout.wings)
        return actual(IslandLayout.shapeOnScreen(shape, screen: state.screen))
    }

    /// A área útil da tela da ilha (para o espaço do balão do gato).
    var kiwiVisible: CGRect {
        let frame = state.screen.frame
        let visible = NSScreen.screens.first { $0.frame == frame }?.visibleFrame
            ?? CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: frame.height - state.screen.menuBar)
        return actual(visible)
    }

    /// Da tela da ilha à janela de verdade: iguais no app; na sondagem, a janela fica longe de todas as telas.
    private func actual(_ r: CGRect) -> CGRect {
        guard let panel else { return r }
        let logical = IslandLayout.windowFrame(on: state.screen)
        return r.offsetBy(dx: panel.frame.minX - logical.minX, dy: panel.frame.maxY - logical.maxY)
    }
}

final class IslandPanel: NSPanel {
    /// Só com o campo do Kiwi aberto a ilha pega o teclado (T1968, seção 5); fora dele, nunca.
    var allowsKey = false
    override var canBecomeKey: Bool { allowsKey }
    override var canBecomeMain: Bool { false }
    /// O AppKit afasta as janelas da barra de menus; a ilha fica em cima dela, de propósito.
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

/// O painel nunca é a janela de teclado: sem isso, o primeiro clique só "acordaria" a janela, e o botão pediria outro.
private final class IslandHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
